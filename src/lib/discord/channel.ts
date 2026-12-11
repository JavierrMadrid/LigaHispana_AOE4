import "server-only";

import type { DiscordConfig } from "./env";
import type { DiscordHttpClient } from "./http";

/**
 * El envío de un mensaje al canal de avisos, que es la única llamada a Discord de
 * todos los avisos del torneo.
 *
 * Vive aquí y no en `edition-announcements.ts` —de donde se sigue exportando, para no
 * romper a sus llamadores— porque ahora lo usan **dos** módulos de avisos: los hitos de
 * la edición y los avisos de los eventos puntuales
 * (`edition-event-announcements.ts`). Si la petición viviera en el primero, los dos
 * módulos se importarían en círculo; con ella aquí, cada uno importa la petición y
 * nadie importa al otro.
 *
 * El `content` va como JSON y nunca lleva el token: el cliente ya deja el token en la
 * cabecera y no lo escribe en ningún mensaje de error.
 *
 * Todo mensaje al canal sale con el flag `SUPPRESS_EMBEDS` (issue 282): sin él,
 * Discord genera una tarjeta automática por cada URL del texto —el enlace a la web
 * del informe diario, el de una inscripción aceptada o el de una actuación— y esa
 * tarjeta ocupa el canal entero para decir lo que el texto ya dice. El enlace sigue
 * siendo clicable; lo que se quita es su vista previa.
 */

/** Bit de `flags` que suprime la tarjeta automática de los enlaces del texto. */
export const DISCORD_MESSAGE_FLAG_SUPPRESS_EMBEDS = 4;

/**
 * Con qué menciones sale un mensaje.
 *
 * `mentionRoleIds` no solo autoriza el ping: además pone `allowed_mentions` con
 * `parse: []`, porque sin eso Discord resuelve **cualquier** mención del texto, y un
 * mensaje de recordatorio no puede acabar pingueando a todo el servidor por una
 * arroba que se colara. El texto que menciona a un rol lo escribe quien llama
 * (`<@&id>`), aquí solo se autoriza cuál.
 *
 * `suppressMentions` es para los mensajes que **no** tienen que pingear a nadie pero
 * llevan texto que no escribe este código —el nombre de un evento, por ejemplo—: sin
 * él, un `@everyone` escrito en el panel pingearía al servidor entero. Pone el mismo
 * `allowed_mentions` con la lista de roles vacía.
 */
export type ChannelMessageOptions = {
  /** Roles que el mensaje puede mencionar. Vacío = ninguna mención especial. */
  mentionRoleIds?: readonly string[];
  /** Prohíbe toda mención en el texto, aunque el mensaje no mencione a ningún rol. */
  suppressMentions?: boolean;
  /**
   * Canal al que va el mensaje. Por defecto, el de avisos (`announceChannelId`); los
   * objetos utilizables tienen el suyo (`DISCORD_OBJECTS_CHANNEL_ID`, issue 228).
   */
  channelId?: string;
};

/**
 * Manda un mensaje al canal de avisos.
 *
 * Es la única llamada de los avisos, y por eso no hay un cliente propio: reutiliza el
 * de `discord/http.ts`, que ya sabe de la base de la API, del `User-Agent` y del
 * timeout, y que **no reintenta** —una pasada del worker cada cinco minutos es un
 * reintento mucho mejor que tres seguidos dentro de la misma invocación—.
 */
export async function postChannelMessage(
  client: DiscordHttpClient,
  config: DiscordConfig & { botToken: string },
  content: string,
  options: ChannelMessageOptions = {},
): Promise<void> {
  const channelId = options.channelId ?? config.announceChannelId;

  if (channelId === null) {
    throw new Error("No hay ningún canal de Discord configurado para este aviso.");
  }

  const json: Record<string, unknown> = {
    content,
    flags: DISCORD_MESSAGE_FLAG_SUPPRESS_EMBEDS,
  };
  const roles = options.mentionRoleIds ?? [];

  if (options.suppressMentions === true || roles.length > 0) {
    json.allowed_mentions = { parse: [], roles: [...roles] };
  }

  await client.request("POST", `/channels/${channelId}/messages`, {
    authorization: `Bot ${config.botToken}`,
    json,
  });
}
