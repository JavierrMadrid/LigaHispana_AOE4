/**
 * Contrato del autocompletado de perfiles de `/participar`.
 *
 * La ruta `GET /api/participar/autocomplete` es la única que sale a AoE4World.
 * Este módulo no hace red ni toca la base: valida la consulta y traduce la
 * respuesta de la API al contrato que pinta la UI. Vive aparte para que el
 * formulario importe los tipos sin arrastrar el cliente HTTP (que es
 * `server-only`) y para poder probar la normalización sin red.
 */

import type { Aoe4WorldPlayer } from "@/lib/aoe4world/types";

/**
 * Mínimo de la consulta. Es también el mínimo que exige el endpoint de
 * autocompletado de AoE4World: por debajo no hay nada que preguntar y cada
 * pulsación gastaría una petición de la cuota.
 */
export const AUTOCOMPLETE_MIN_QUERY_LENGTH = 3;

/**
 * Tope de la consulta. Un nombre de jugador no llega ni de lejos, pero acota lo
 * que se manda a un tercero y lo que entra en la clave de caché.
 */
export const AUTOCOMPLETE_MAX_QUERY_LENGTH = 40;

/** Perfiles que se piden a la API y que como máximo devuelve la ruta. */
export const AUTOCOMPLETE_LIMIT = 10;

/** Una opción de la lista: solo lo que necesita la UI para elegir. */
export type ParticiparPlayer = {
  /** `Player.profileId`, el que viaja después en la inscripción. */
  profileId: number;
  name: string;
  /** ISO 3166-1 alfa-2 en minúsculas (`"es"`), o `null` si el perfil no lo dice. */
  country: string | null;
  /**
   * Rótulo canónico del país de la lista del torneo (`"España"`), o `null`. Lo
   * calcula el servidor con `countryLabelFromIso()`; la UI solo lo pinta y lo
   * preselecciona si está en la lista viva que ya recibe.
   */
  countryLabel: string | null;
  /** URL absoluta del avatar, o `null` si no hay uno real. */
  avatarUrl: string | null;
};

/** Cuerpo de una respuesta correcta. */
export type ParticiparAutocompleteResponse = {
  players: ParticiparPlayer[];
};

const AOE4WORLD_ORIGIN = "https://aoe4world.com";

/**
 * Nombre del avatar de relleno de AoE4World. No es una imagen del jugador, así
 * que para la lista es lo mismo que no tener avatar.
 */
const MISSING_AVATAR = "missing_avatar";

/**
 * Recorta y valida la consulta. Devuelve `null` cuando no merece una petición:
 * vacía, demasiado corta o demasiado larga.
 */
export function normalizeAutocompleteQuery(
  value: string | null | undefined,
): string | null {
  const query = (value ?? "").trim();

  return query.length >= AUTOCOMPLETE_MIN_QUERY_LENGTH &&
    query.length <= AUTOCOMPLETE_MAX_QUERY_LENGTH
    ? query
    : null;
}

/** La API manda ISO-2 en minúsculas; cualquier otra cosa no se pinta como país. */
function normalizeCountry(value: string | null): string | null {
  const country = value?.trim().toLowerCase() ?? "";

  return /^[a-z]{2}$/.test(country) ? country : null;
}

/**
 * Deja una URL de avatar utilizable en la web: absoluta y por HTTPS.
 *
 * La API puede mandar `//aoe4world.com/...`, una ruta relativa o una URL
 * completa, y también el avatar de relleno, que no identifica a nadie.
 */
function normalizeAvatarUrl(player: Aoe4WorldPlayer): string | null {
  // `full` es el más grande, así que se prefiere por nitidez; `medium` y `small`
  // solo entran si el perfil no trae los otros.
  const raw = player.avatars.full ?? player.avatars.medium ?? player.avatars.small;
  const value = raw?.trim() ?? "";

  if (value === "" || value.toLowerCase().includes(MISSING_AVATAR)) {
    return null;
  }

  if (value.startsWith("//")) {
    return `https:${value}`;
  }

  if (value.startsWith("/")) {
    return `${AOE4WORLD_ORIGIN}${value}`;
  }

  try {
    const url = new URL(value);

    // HTTPS y no HTTP: la lista se pinta en una página HTTPS y una imagen HTTP
    // la bloquearía el navegador.
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Traduce la lista de la API al contrato de la ruta: descarta entradas sin
 * `profileId` o sin nombre, deduplica por `profileId` y normaliza país y avatar.
 *
 * El rótulo del país se resuelve con `labelForCountry`, que quien llama pasa
 * desde el servidor (`countryLabelFromIso`): así este módulo sigue sin depender
 * de nada `server-only` y la UI puede importar sus tipos y constantes.
 *
 * Se corta al máximo pedido después de deduplicar, para que un duplicado no
 * deje la lista más corta que el límite.
 */
export function toParticipants(
  players: readonly Aoe4WorldPlayer[],
  labelForCountry: (iso: string | null) => string | null,
): ParticiparPlayer[] {
  const seen = new Set<number>();
  const options: ParticiparPlayer[] = [];

  for (const player of players) {
    if (!Number.isInteger(player.profileId) || player.profileId <= 0) {
      continue;
    }

    const name = player.name.trim();

    if (name === "" || seen.has(player.profileId)) {
      continue;
    }

    seen.add(player.profileId);

    const country = normalizeCountry(player.country);

    options.push({
      profileId: player.profileId,
      name,
      country,
      countryLabel: labelForCountry(country),
      avatarUrl: normalizeAvatarUrl(player),
    });

    if (options.length >= AUTOCOMPLETE_LIMIT) {
      break;
    }
  }

  return options;
}
