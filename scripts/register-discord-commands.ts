import "./load-env.mjs";

import { getDiscordConfig } from "@/lib/discord/env";
import { OBJECT_COMMAND_DEFINITION } from "@/lib/discord/object-command";

/**
 * Registrar los comandos globales del bot en Discord.
 *
 *   npm run discord:commands
 *
 * ## Qué hace
 *
 * `PUT /applications/{id}/commands` con la lista **completa** de comandos del
 * proyecto. Es una sobrescritura: lo que no esté en la lista desaparece del bot, y
 * por eso la lista vive en el código (`OBJECT_COMMAND_DEFINITION`) y no en el portal
 * de Discord —así el comando se revisa en el mismo diff que lo cambia—.
 *
 * ## Los globales tardan en propagarse
 *
 * Un comando global puede tardar **hasta una hora** en aparecer en los clientes. Para
 * probar sin esperar, el portal permite registrarlo en un servidor concreto; este
 * script no lo hace porque el comando tiene que estar también en el privado del bot,
 * y ahí solo existen los globales.
 *
 * ## El scope `applications.commands`
 *
 * El bot tiene que estar **invitado** con ese scope o Discord fila el comando y no lo
 * muestra nunca. Se arregla re-invitando al bot con la URL de OAuth que incluye
 * `scope=bot applications.commands`; la invitación se cambia en el portal y no toca
 * esta lista. Está en `docs/OPERACION.md`.
 *
 * ## Lo que no se imprime
 *
 * Ni el token ni la URL con credenciales: por la salida solo salen los nombres
 * registrados o el motivo del fallo. Es el mismo criterio que el cliente HTTP de
 * Discord (`src/lib/discord/http.ts`).
 */

const COMMANDS = [OBJECT_COMMAND_DEFINITION];

async function main(): Promise<void> {
  const config = getDiscordConfig();

  if (config.clientId === null || config.botToken === null) {
    throw new Error(
      "Faltan DISCORD_CLIENT_ID o DISCORD_BOT_TOKEN: sin los dos no se pueden registrar los comandos.",
    );
  }

  const url = `${config.apiBase}/applications/${config.clientId}/commands`;

  const response = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bot ${config.botToken}`,
      "Content-Type": "application/json",
      "User-Agent": config.userAgent,
    },
    body: JSON.stringify(COMMANDS),
    cache: "no-store",
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");

    throw new Error(
      `Discord respondió ${response.status} al registrar los comandos${
        detail === "" ? "" : `: ${detail.slice(0, 300)}`
      }`,
    );
  }

  const registered: unknown = await response.json().catch(() => null);
  const names = Array.isArray(registered)
    ? registered
        .map((command) =>
          typeof command === "object" && command !== null && "name" in command
            ? String((command as { name: unknown }).name)
            : null,
        )
        .filter((name): name is string => name !== null)
    : [];

  console.log(
    `Comandos globales registrados: ${names.length === 0 ? "(Discord no devolvió la lista)" : names.join(", ")}.`,
  );
  console.log("Los globales pueden tardar hasta una hora en propagarse a los clientes.");
}

main().catch((error: unknown) => {
  console.error(
    `No se han podido registrar los comandos: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
