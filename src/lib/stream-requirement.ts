import { hasStreamChannel, type StreamChannels } from "@/lib/alerts/rules";

/**
 * La **puerta de entrada del modo streamers** (issue 261), en un solo sitio.
 *
 * Cuando `Setting["edition.config"].streamingRequired` está activo, la inscripción
 * pública y el alta/aprobación del panel exigen al menos un canal de directo. La
 * regla es la misma que ya usaba la alerta `NO_STREAM_CHANNEL`
 * (`hasStreamChannel()` en `src/lib/alerts/rules.ts`), y los textos viven aquí para
 * que el formulario, la acción pública y las acciones del panel no puedan explicarlo
 * de tres maneras distintas.
 *
 * ## Qué cuenta como canal en cada puerta
 *
 * - **Inscripción pública**: los tres que se escriben en el formulario
 *   (`twitchChannel`, `youtubeChannel`, `kickChannel`). Un valor escrito que no es
 *   un canal ya lo rechaza el parser de su campo; aquí solo se pregunta si queda
 *   alguno.
 * - **Alta de admin**: los mismos tres; el alta no tiene `twitchUrl`.
 * - **Aprobación**: los tres más `Player.twitchUrl`, que es el canal que publica
 *   AoE4World en el perfil y el respaldo documentado de Twitch. Una ficha antigua
 *   puede tener solo ese y no haber pasado nunca por el formulario nuevo.
 *
 * Es puro: no importa `db` ni `server-only`. La acción que lo usa tiene que haber
 * leído la edición antes; esto no lee `Setting`.
 */

/** Texto del rechazo en la inscripción pública. */
export const STREAM_CHANNEL_REQUIRED_REGISTRATION_MESSAGE =
  "Para inscribirte en esta edición hay que declarar al menos un canal de Twitch, YouTube o Kick: la retransmisión es obligatoria.";

/** El mismo requisito, junto a los tres campos de canal del formulario. */
export const STREAM_CHANNEL_REQUIRED_FIELD_ERROR =
  "Indica al menos un canal de Twitch, YouTube o Kick: en esta edición la retransmisión es obligatoria.";

/** Ayuda del grupo de canales cuando la edición exige uno. */
export const STREAM_CHANNEL_REQUIRED_FIELD_HELP =
  "Al menos un canal es obligatorio en esta edición. La organización comprueba la emisión durante las partidas de la liga.";

/** Texto del rechazo en el alta manual del panel. */
export const STREAM_CHANNEL_REQUIRED_CREATE_MESSAGE =
  "En esta edición la retransmisión es obligatoria: hay que indicar al menos un canal de Twitch, YouTube o Kick.";

/**
 * Texto del rechazo al aprobar a alguien sin canal.
 *
 * Nombra al jugador porque quien lo lee está en su ficha y necesita saber a quién no
 * se ha aprobado; el resto del mensaje es el mismo requisito.
 */
export function streamChannelRequiredApprovalMessage(name: string): string {
  return `No se puede aprobar a ${name}: en esta edición la retransmisión es obligatoria y su ficha no tiene ningún canal de Twitch, YouTube o Kick.`;
}

/** ¿La edición exige canal? Acepta lo justo para no atarse al tipo completo. */
export function requiresStreamChannel(edition: { streamingRequired: boolean }): boolean {
  return edition.streamingRequired === true;
}

/**
 * ¿La ficha declara algún canal?
 *
 * Es `hasStreamChannel()` con el nombre de la puerta. Se conserva el nombre antiguo
 * porque la alerta `NO_STREAM_CHANNEL` y su test ya lo usan, y duplicar la condición
 * sería la forma más rápida de que la puerta y la alerta discreparan.
 */
export function hasDeclaredStreamChannel(fields: StreamChannels): boolean {
  return hasStreamChannel(fields);
}
