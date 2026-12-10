import "server-only";

import { PlayerStatus } from "@/generated/prisma/enums";
import { db, holdDatabaseUntil } from "@/lib/db";
import { postChannelMessage } from "@/lib/discord/channel";
import { getDiscordConfig } from "@/lib/discord/env";
import { createDiscordHttpClient } from "@/lib/discord/http";
import { DEFAULT_EDITION_CONFIG, readEditionConfig } from "@/lib/edition";
import { readCloudflareContext } from "@/lib/runtime-env";
import { readPublicOrigin } from "@/lib/site-url";

/**
 * El aviso de **inscripción aceptada** (issue 263).
 *
 * Cuando una persona pasa a `APPROVED`, el canal de avisos recibe **un** mensaje que la
 * presenta y publica el listado de participantes inscritos. No es el aviso de una
 * actuación administrativa ni deja rastro en `AdminAction`: es una noticia del torneo,
 * y por eso vive en su propio módulo y con su propio prefijo de log.
 *
 * ## Cuándo sale, y cuándo no
 *
 * Solo al **entrar** en `APPROVED`: un alta que nace aprobada, una aprobación desde el
 * panel, la aprobación sin verificación del superadministrador y la confirmación por el
 * botón del privado. **No** avisa al deshacer un rechazo, al revertir una expulsión ni
 * al editar una ficha ya aprobada, y repetir la aprobación no duplica el mensaje: quien
 * llama comprueba que el estado anterior no era ya `APPROVED`, y el despacho va
 * **después** del commit, así que la lista que se publica ya incluye a la persona.
 *
 * ## Best-effort, después del commit y sin bloquear
 *
 * `dispatchParticipantApprovedNotice()` sigue el patrón de `dispatchAdminActNotice()`:
 * en el Worker la promesa se apunta a `ctx.waitUntil()` para que el envío termine sin
 * que el administrador espere, y fuera se deja correr. Un fallo de Discord —o de la
 * base al leer el listado— queda en el log con el prefijo `[participant-notice]` y
 * **no** cambia el resultado de la aprobación. Sin token o sin canal no se envía nada y
 * tampoco es un error: la aprobación se aplica igual.
 *
 * ## Sin menciones
 *
 * El nombre de la persona y de la edición los escribe alguien, y en Discord una arroba
 * menciona. El mensaje se manda con `suppressMentions: true` y este módulo no interpreta
 * el texto: lo que se escriba en un nombre sale literal, sin pingear a nadie.
 */

/** El límite de caracteres de un mensaje de Discord, el mismo de `standings-report.ts`. */
export const PARTICIPANT_NOTICE_LIMIT = 2000;

/** Un participante aprobado: lo justo para nombrarlo en el listado. */
export type ParticipantNoticeApproved = {
  name: string;
  profileId: number;
};

/** Lo que necesita el constructor puro del mensaje. */
export type ParticipantNoticeInput = {
  editionName: string;
  /** Quien acaba de entrar en el torneo. */
  playerName: string;
  /** Todos los aprobados **después** del cambio, con el nuevo incluido. */
  approved: readonly ParticipantNoticeApproved[];
  /** Origen público (`https://laligahispana.es`) o `null` para ir sin enlace. */
  origin: string | null;
};

/** Prefijo de todo lo que registra este módulo. */
const LOG_PREFIX = "[participant-notice]";

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : `Error desconocido: ${String(error)}`;
}

/**
 * El texto del aviso, **puro** y sin red.
 *
 * El listado se corta por nombres si no cabe: se quitan los últimos hasta que el
 * mensaje entra en `PARTICIPANT_NOTICE_LIMIT` y se cierra con «y N más», contando los
 * que no se han nombrado. El total que anuncia la cabecera **no** cambia: dice cuántos
 * participantes hay, no cuántos caben. Discord rechaza con 400 lo que pasa de 2000, así
 * que un texto que ni con el listado vacío cupiera (un nombre de edición o de jugador
 * desmedido) se recorta al límite en última instancia: nunca sale uno más largo.
 */
export function participantApprovedNotice(input: ParticipantNoticeInput): string {
  const cabecera =
    `${input.editionName}: nueva inscripción aceptada.\n\n` +
    `**${input.playerName}** se ha inscrito y ya está dentro del torneo.\n\n`;
  const enlace = input.origin === null ? "" : `\n\n${input.origin}/`;

  const total = input.approved.length;
  const nombres = input.approved.map((approved) => approved.name);
  const etiqueta = `Participantes inscritos (${total}): `;

  // Longitud de los `k` primeros nombres ya unidos con ", ": deja saber cuántos caben
  // sin volver a componer la cadena en cada intento.
  const longitud: number[] = [0];

  for (let i = 0; i < nombres.length; i += 1) {
    longitud.push(longitud[i] + nombres[i].length + (i === 0 ? 0 : 2));
  }

  const sobrantes = (mostrados: number): number => total - mostrados;

  let mostrados = total;

  while (mostrados > 0) {
    const longitudResto = sobrantes(mostrados) === 0 ? 0 : ` y ${sobrantes(mostrados)} más`.length;
    const cabe = cabecera.length + etiqueta.length + longitud[mostrados] + longitudResto + enlace.length;

    if (cabe <= PARTICIPANT_NOTICE_LIMIT) {
      break;
    }

    mostrados -= 1;
  }

  const listado = nombres.slice(0, mostrados).join(", ");
  const resto = sobrantes(mostrados);
  const cola =
    resto === 0 ? "" : listado === "" ? `${resto} más` : ` y ${resto} más`;
  const texto = `${cabecera}${etiqueta}${listado}${cola}${enlace}`;

  return texto.length <= PARTICIPANT_NOTICE_LIMIT
    ? texto
    : `${texto.slice(0, PARTICIPANT_NOTICE_LIMIT - 1)}…`;
}

/** Lo que hay que avisar de una inscripción aceptada. */
export type ParticipantApprovedNoticeRequest = {
  playerName: string;
  /** Solo para el log: no cambia el mensaje. */
  playerId?: string;
};

/**
 * El listado de aprobados, en el orden en que se enseña.
 *
 * Primero por `registeredAt` ascendente —quien se inscribió antes va delante— y, dentro
 * del mismo instante y para las filas antiguas sin fecha, por nombre. `registeredAt` es
 * `null` en las altas anteriores a la columna: van al final (`nulls: "last"`, que es
 * además el orden por defecto de Postgres en `ASC`) para que la lista empiece por los
 * inscritos de esta edición.
 */
async function readApprovedParticipants(): Promise<ParticipantNoticeApproved[]> {
  return db.player.findMany({
    where: { status: PlayerStatus.APPROVED },
    select: { name: true, profileId: true },
    orderBy: [{ registeredAt: { sort: "asc", nulls: "last" } }, { name: "asc" }],
  });
}

/**
 * Compone y manda el aviso. **Nunca lanza.**
 *
 * El nombre de la edición degrada al de por defecto si `readEditionConfig()` falla, y
 * el aviso sin token o sin canal no hace ninguna lectura de más: la comprobación va
 * antes de tocar la base.
 */
export async function sendParticipantApprovedNotice(
  request: ParticipantApprovedNoticeRequest,
): Promise<void> {
  try {
    const config = getDiscordConfig();

    if (config.botToken === null || config.announceChannelId === null) {
      return;
    }

    const editionName = await readEditionConfig()
      .then((edition) => edition.name)
      .catch(() => DEFAULT_EDITION_CONFIG.name);
    const approved = await readApprovedParticipants();
    const content = participantApprovedNotice({
      editionName,
      playerName: request.playerName,
      approved,
      origin: readPublicOrigin(),
    });

    const client = createDiscordHttpClient(config);

    await postChannelMessage(
      client,
      { ...config, botToken: config.botToken },
      content,
      { suppressMentions: true },
    );

    console.info(
      `${LOG_PREFIX} Aviso de inscripción aceptada enviado: ${request.playerName}${
        request.playerId === undefined ? "" : ` (${request.playerId})`
      }.`,
    );
  } catch (error) {
    console.error(
      `${LOG_PREFIX} No se ha podido avisar de la inscripción de ${request.playerName}: ${toErrorMessage(error)}`,
    );
  }
}

/**
 * Lanza el aviso **sin bloquear** la aprobación.
 *
 * En el Worker se apunta a `ctx.waitUntil()`, que es lo que hace que el envío termine
 * sin que el administrador espere. Fuera del Worker (desarrollo, verificación con
 * datos) se deja correr; el aviso nunca lanza, así que no hay promesa que rechazar sin
 * dueño.
 */
export function dispatchParticipantApprovedNotice(
  request: ParticipantApprovedNoticeRequest,
): void {
  // El envío lee la base (la edición y el listado de aprobados) **después** de
  // responder: va como *hold* para que el cierre del cliente no se lo lleve por
  // delante (ver `holdDatabaseUntil()` en `db.ts`).
  const promise = holdDatabaseUntil(
    sendParticipantApprovedNotice(request).catch((error) => {
      console.error(`${LOG_PREFIX} Fallo inesperado al avisar: ${toErrorMessage(error)}`);
    }),
  );

  const ctx = readCloudflareContext()?.ctx;

  if (ctx !== undefined) {
    ctx.waitUntil(promise);

    return;
  }

  void promise;
}
