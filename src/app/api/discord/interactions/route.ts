import { NextResponse } from "next/server";

import { holdDatabaseUntil } from "@/lib/db";
import { getDiscordConfig, isDiscordVerificationConfigured } from "@/lib/discord/env";
import {
  DISCORD_SIGNATURE_HEADER,
  DISCORD_TIMESTAMP_HEADER,
  autocompleteResponse,
  deferredUpdateResponse,
  ephemeralComponentsResponse,
  ephemeralResponse,
  parseDiscordInteraction,
  pongResponse,
  updateMessageResponse,
  verifyDiscordSignature,
} from "@/lib/discord/interactions";
import {
  handleObjectAutocomplete,
  handleObjectCommand,
  handleObjectDraftClick,
} from "@/lib/discord/object-command-service";
import { OBJECT_COMMAND_NAME, parseObjectDraftCustomId } from "@/lib/discord/object-command";
import {
  parseVerificationCustomId,
  verificationStaleText,
} from "@/lib/discord/verification";
import { handleVerificationClick } from "@/lib/discord/verification-resolve";
import { readCloudflareContext } from "@/lib/runtime-env";

/**
 * Endpoint de interacciones de Discord: los botones del privado de verificación, el
 * comando `/lanzar-objeto` y sus dos botones.
 *
 * ## Público, y por eso lo primero es la firma
 *
 * Esta ruta no tiene sesión ni `requireAdmin()`: la llama Discord, no una persona, y
 * su autenticación es la firma Ed25519 de la cabecera. Se verifica con la clave
 * pública (`DISCORD_PUBLIC_KEY`) **y el cuerpo crudo** antes de mirar nada más; lo
 * que no firma la aplicación no llega a tocar la base.
 *
 * ## Qué contesta, y por qué esos códigos
 *
 * | Situación | Respuesta |
 * |---|---|
 * | Falta configuración (clave pública, client id o bot) | `503` |
 * | Firma ausente, ilegible, vieja o inválida | `401` |
 * | Cuerpo que no es JSON, no es objeto o no trae `type` | `400` |
 * | `application_id` distinto del `DISCORD_CLIENT_ID` | `401` |
 * | `PING` | `200` con `{ "type": 1 }` |
 * | Autocompletado de `/lanzar-objeto` | `200` con `{ "type": 8 }` y hasta 25 opciones |
 * | `/lanzar-objeto` | `200` efímero con la confirmación y sus dos botones |
 * | Botón de confirmar | `200` con `{ "type": 6 }` y el mensaje se edita después |
 * | Botón de cancelar, o borrador que ya no vale | `200` con `{ "type": 7 }` |
 * | Botón de verificación resuelto | `200` con `{ "type": 7 }` |
 * | Componente ajeno | `200` con un mensaje efímero |
 *
 * Los tres primeros son los que documenta Discord; los de componente no pueden ser
 * un error HTTP, porque Discord reintenta y el botón se queda girando. La ruta está
 * fuera del `matcher` del Proxy (`src/proxy.ts` solo cubre `/admin` y `/login`), así
 * que no pasa por la sesión de Supabase.
 *
 * ## El lanzamiento se contesta antes de hacerlo
 *
 * El botón de confirmar lanza el objeto, marca la ventana, recalcula la clasificación
 * y manda dos privados: no cabe en los tres segundos que Discord da para responder.
 * Por eso se contesta `type 6` (diferida) y el trabajo se apunta a `ctx.waitUntil()`;
 * el resultado se escribe con el webhook de la interacción desde el propio servicio.
 * Sin `ctx` (desarrollo, pruebas) se deja correr la promesa.
 *
 * ## El cuerpo se lee una vez, como texto
 *
 * La firma es sobre los bytes exactos, así que se lee `request.text()` y se pasa ese
 * mismo texto a la verificación y al parseo. Cualquier reserialización invalidaría
 * la firma.
 */

function jsonError(status: number, error: string): NextResponse {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: Request): Promise<NextResponse> {
  const config = getDiscordConfig();

  if (!isDiscordVerificationConfigured(config)) {
    return jsonError(503, "La verificación de altas no está configurada.");
  }

  const body = await request.text();

  const firma = await verifyDiscordSignature({
    publicKey: config.publicKey,
    signature: request.headers.get(DISCORD_SIGNATURE_HEADER),
    timestamp: request.headers.get(DISCORD_TIMESTAMP_HEADER),
    body,
    now: new Date(),
  });

  if (firma !== "ok") {
    // El motivo concreto se queda en el log: quien llama no es una persona y una
    // firma inválida no puede recibir detalles de por qué no vale.
    console.warn(`[discord-interactions] Firma rechazada: ${firma}.`);

    return jsonError(401, "Firma inválida.");
  }

  const parsed = parseDiscordInteraction(body);

  if (!parsed.ok) {
    return jsonError(400, "Interacción mal formada.");
  }

  const interaction = parsed.interaction;

  // Una firma válida con el `application_id` de otra aplicación no puede tocar
  // nuestras filas: es la comprobación que ata la petición a **este** bot.
  if (interaction.applicationId !== config.clientId) {
    console.warn("[discord-interactions] Interacción de otra aplicación.");

    return jsonError(401, "Aplicación desconocida.");
  }

  if (interaction.kind === "ping") {
    return NextResponse.json(pongResponse());
  }

  if (interaction.kind === "unsupported") {
    return NextResponse.json(
      ephemeralResponse("Esta interacción no está disponible en el torneo."),
    );
  }

  if (interaction.kind === "autocomplete") {
    if (interaction.name !== OBJECT_COMMAND_NAME) {
      return NextResponse.json(autocompleteResponse([]));
    }

    const choices = await handleObjectAutocomplete({
      userId: interaction.userId,
      focused: interaction.focused,
      value: interaction.value,
      options: interaction.options,
    });

    return NextResponse.json(autocompleteResponse(choices));
  }

  if (interaction.kind === "command") {
    if (interaction.name !== OBJECT_COMMAND_NAME) {
      return NextResponse.json(ephemeralResponse("Este comando no está disponible en el torneo."));
    }

    const reply = await handleObjectCommand({
      userId: interaction.userId,
      options: interaction.options,
    });

    return NextResponse.json(
      reply.components === undefined
        ? ephemeralResponse(reply.text)
        : ephemeralComponentsResponse(reply.text, reply.components),
    );
  }

  // Componentes: primero los del privado de verificación y después los del borrador
  // de lanzamiento. Los `custom_id` no se solapan (`pv:` y `po:`).
  const verificacion = parseVerificationCustomId(interaction.customId);

  if (verificacion !== null) {
    const resultado = await handleVerificationClick({
      decision: verificacion.decision,
      token: verificacion.token,
      userId: interaction.userId,
    });

    return NextResponse.json(updateMessageResponse(resultado.text));
  }

  if (parseObjectDraftCustomId(interaction.customId) === null) {
    return NextResponse.json(ephemeralResponse(verificationStaleText()));
  }

  const result = await handleObjectDraftClick({
    customId: interaction.customId,
    userId: interaction.userId,
    applicationId: interaction.applicationId,
    interactionToken: interaction.token,
  });

  if (result.kind === "immediate") {
    return NextResponse.json(updateMessageResponse(result.text));
  }

  // El lanzamiento se hace **después** de contestar: es lo único que cabe en los tres
  // segundos de Discord y lo que permite editar el mensaje con el resultado. El
  // trabajo se registra como *hold* **antes** de programarlo: el cierre del cliente de
  // la base (`after()` de `db.ts`) espera a ese trabajo antes de cerrar el pool, o
  // `$disconnect()` lo dejaría sin conexión entre dos consultas.
  const trabajo = holdDatabaseUntil(
    result.run().catch((error) => {
      console.error(
        "[discord-interactions] Fallo inesperado al confirmar el lanzamiento:",
        error instanceof Error ? error.message : String(error),
      );
    }),
  );

  const ctx = readCloudflareContext()?.ctx;

  if (ctx !== undefined) {
    ctx.waitUntil(trabajo);
  } else {
    void trabajo;
  }

  return NextResponse.json(deferredUpdateResponse());
}
