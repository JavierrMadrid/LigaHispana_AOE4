import type { TwitchStreamCard, TwitchStreamsRead } from "@/lib/streams/twitch";

/**
 * Una entrada de la portada agrupada por participante.
 *
 * Cada plataforma se reduce a su canal y su señal de directo porque es todo lo que
 * hace falta para decidir si el participante entra y con qué enlaces: el estado de
 * las tres plataformas lo escribe el worker en la base (el de Twitch, solo si hay
 * credenciales; si no, lo dejó la ladder).
 *
 * **Con la consulta `ok`, Helix es autoritativo para Twitch**: hay directo si hay
 * tarjeta, y el flag de la fila no puede mantener a alguien en la lista cuando la
 * API demuestra que su canal no emite. El flag solo manda cuando la consulta está
 * `unavailable`, que es cuando no hay nada que comprobar y la ladder es el respaldo.
 */
export type LiveParticipant = {
  profileId: number;
  name: string;
  profileUrl: string;
  twitch: { channel: string; live: boolean } | null;
  youtube: { channel: string; live: boolean } | null;
  kick: { channel: string; live: boolean } | null;
};

export type LiveStreamEntry = {
  profileId: number;
  name: string;
  profileUrl: string;
  /** Tarjeta de Twitch si está vivo en Twitch; `null` si no emite ahí o si la API no trajo datos. */
  twitch: TwitchStreamCard | null;
  /** Plataformas vivas, en orden fijo twitch, youtube, kick. */
  platforms: Array<"twitch" | "youtube" | "kick">;
  /** Canal canónico de cada plataforma viva; `null` si esa plataforma no está viva. */
  channels: { twitch: string | null; youtube: string | null; kick: string | null };
  /** Espectadores de Twitch; `null` cuando no hay dato. */
  viewerCount: number | null;
};

const PLATFORM_ORDER = ["twitch", "youtube", "kick"] as const;
const DEFAULT_LIMIT = 5;

function compareEntries(left: LiveStreamEntry, right: LiveStreamEntry): number {
  if (left.viewerCount !== right.viewerCount) {
    if (left.viewerCount === null) return 1;
    if (right.viewerCount === null) return -1;
    return right.viewerCount - left.viewerCount;
  }
  // Misma audiencia (o ambas desconocidas): el perfil cierra el desempate para que el
  // resultado no dependa del orden en que llegaron los participantes.
  return left.name.localeCompare(right.name, "es") || left.profileId - right.profileId;
}

/**
 * Une a los participantes en directo en una sola entrada por jugador.
 *
 * Un participante que hace multi-streaming salía dos veces en la portada: en las
 * tarjetas de Twitch y en los enlaces de YouTube/Kick. La vista necesita una lista
 * única, de ahí esta función pura: no lee nada, no filtra la audiencia y no toca las
 * entradas de origen, solo agrupa, ordena y recorta.
 */
export function mergeLiveStreams(
  participants: readonly LiveParticipant[],
  twitch: TwitchStreamsRead,
  limit: number = DEFAULT_LIMIT,
): LiveStreamEntry[] {
  // Las tarjetas de Twitch ya llegan ordenadas por audiencia: con dos logins del mismo
  // jugador se conserva la primera, que es la más vista.
  //
  // Con `unavailable` no son prueba de directo: pueden venir del respaldo de la
  // liga (sin credenciales) o de una consulta que falló, y ahí lo único que vale es
  // la señal que ya había en la fila.
  const cards = new Map<number, TwitchStreamCard>();
  if (twitch.status === "ok") {
    for (const card of twitch.streams) {
      if (!cards.has(card.profileId)) cards.set(card.profileId, card);
    }
  }

  const seen = new Set<number>();
  const entries: LiveStreamEntry[] = [];
  for (const participant of participants) {
    if (seen.has(participant.profileId)) continue;
    seen.add(participant.profileId);
    // Una tarjeta de Helix prueba que el canal está emitiendo aunque la columna diga
    // `false` (la ladder solo conoce el vínculo del perfil de AoE4World). Si la fila
    // no tiene canal de Twitch, la tarjeta se ignora: no hay enlace que enseñar.
    const card = participant.twitch === null ? null : (cards.get(participant.profileId) ?? null);
    // Con `ok` no basta con que la fila diga `true`: Helix ya ha respondido y, si no
    // trajo tarjeta, el canal no emite. Con `unavailable` se conserva la ladder.
    const twitchLive =
      participant.twitch === null
        ? false
        : twitch.status === "ok"
          ? card !== null
          : participant.twitch.live;
    const platforms = PLATFORM_ORDER.filter((platform) =>
      platform === "twitch" ? twitchLive : participant[platform]?.live === true,
    );
    if (platforms.length === 0) continue;
    // El canal se copia solo de las plataformas vivas: así la vista enlaza sin volver
    // a cruzar la fila de clasificación y un canal apagado no se cuela por descuido.
    const channels = {
      twitch: twitchLive ? (participant.twitch?.channel ?? null) : null,
      youtube: participant.youtube?.live ? participant.youtube.channel : null,
      kick: participant.kick?.live ? participant.kick.channel : null,
    };
    entries.push({
      profileId: participant.profileId,
      name: participant.name,
      profileUrl: participant.profileUrl,
      twitch: card,
      platforms: [...platforms],
      channels,
      viewerCount: card?.viewerCount ?? null,
    });
  }

  entries.sort(compareEntries);
  return entries.slice(0, Math.max(0, limit));
}

/** Lo mínimo que necesita la tabla para corregir la columna de Twitch. */
export type TwitchLiveRow = {
  profileId: number;
  twitchChannel: string | null;
  twitchIsLive: boolean;
};

/**
 * Corrige el flag de Twitch de las filas de la clasificación con lo que acaba de
 * responder Helix.
 *
 * La tabla y el filtro «En directo» leen el flag guardado, que hasta ahora solo se
 * añadía a `true` con las tarjetas: un canal que dejaba de emitir seguía marcado
 * hasta la siguiente pasada del worker (hasta 10 min). Con `status === "ok"` Helix
 * es la prueba, así que una tarjeta pone `true` y la ausencia de tarjeta en una fila
 * **con canal** pone `false`. Las filas sin canal de Twitch no se tocan, y con
 * `unavailable` se devuelve todo como estaba: no se puede afirmar nada.
 *
 * Es pura y devuelve las mismas filas (misma referencia) cuando no hay nada que
 * cambiar, para que no se pague una copia por un resultado que no cambia.
 */
export function applyTwitchLiveStatus<T extends TwitchLiveRow>(
  rows: readonly T[],
  twitch: TwitchStreamsRead,
): T[] {
  if (twitch.status !== "ok") {
    return [...rows];
  }

  const live = new Set(twitch.streams.map((stream) => stream.profileId));

  return rows.map((row) => {
    if (row.twitchChannel === null) {
      return row;
    }

    const isLive = live.has(row.profileId);

    return row.twitchIsLive === isLive ? row : { ...row, twitchIsLive: isLive };
  });
}
