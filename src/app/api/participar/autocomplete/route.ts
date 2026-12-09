import type { NextRequest } from "next/server";

import { createAoe4WorldClient } from "@/lib/aoe4world/client";
import { Aoe4WorldError, Aoe4WorldRateLimitError } from "@/lib/aoe4world/http";
import { DEFAULT_LEADERBOARD } from "@/lib/aoe4world/types";
import { countryLabelFromIso } from "@/lib/countries";
import { isRecord } from "@/lib/json";
import {
  AUTOCOMPLETE_LIMIT,
  normalizeAutocompleteQuery,
  toParticipants,
  type ParticiparAutocompleteResponse,
  type ParticiparPlayer,
} from "@/lib/participar/autocomplete";

/**
 * `GET /api/participar/autocomplete?q=...` — busca perfiles de AoE4World por
 * nombre para el formulario de `/participar`.
 *
 * La lista pública ya no pide el Profile ID de memoria: se busca el nombre y se
 * elige el perfil, y lo que viaja en la inscripción es el `profile_id`
 * canónico. El camino manual (escribir el número) lo resuelve la UI; esta ruta
 * solo busca.
 *
 * Es una ruta interna: no entra en `/api/v0`, que es la API pública del overlay,
 * ni toca la base de datos. No lleva sesión, así que la protección es la propia
 * consulta (mínimo de 3 caracteres) y la caché.
 */

/**
 * Vida de una búsqueda cacheada. Cinco minutos cubren de sobra el tiempo que
 * alguien pasa escribiendo un nombre y evitan repetir la misma consulta a
 * AoE4World, que es lo que de verdad protege su cuota.
 */
const CACHE_TTL_MS = 5 * 60 * 1_000;

/**
 * Origen ficticio de la clave de caché. No se resuelve ni se pide: la Cache API
 * solo lo usa como identificador de la entrada.
 */
const CACHE_KEY_ORIGIN = "https://participar-autocomplete.internal";

/**
 * Presupuesto de una búsqueda interactiva. El cliente HTTP reintenta hasta 3
 * veces con un timeout de 15 s cada una; sin este tope, una caja de búsqueda
 * podría quedarse casi un minuto esperando. Agotado el plazo, la ruta responde
 * 502 y la UI ofrece el camino manual.
 */
const AUTOCOMPLETE_TIMEOUT_MS = 8_000;

type CachedPlayers = {
  savedAt: number;
  players: ParticiparPlayer[];
};

/**
 * Cloudflare expone la Cache API en `caches.default`, que el tipo `CacheStorage`
 * del DOM no declara. En `next dev` (Node) no existe: allí no se cachea y cada
 * petición va directa a AoE4World.
 */
function readWorkersCache(): Cache | null {
  const storage = (globalThis as unknown as { caches?: { default?: Cache } }).caches;

  return storage?.default ?? null;
}

function cacheKey(query: string): Request {
  const url = new URL(CACHE_KEY_ORIGIN);

  url.searchParams.set("leaderboard", DEFAULT_LEADERBOARD);
  url.searchParams.set("q", query.toLowerCase());

  return new Request(url.toString());
}

/**
 * Se cachea el resultado ya normalizado, no la respuesta de la API: así lo que
 * se sirve desde caché no puede haber cambiado de forma y la clave es la misma
 * que la consulta.
 *
 * Se guarda `savedAt` además del `Cache-Control` porque la Cache API decide su
 * TTL con sus propias reglas; comprobando la marca, la ventana de cinco minutos
 * es exacta aunque el runtime guarde la entrada más tiempo.
 */
async function readCachedPlayers(query: string): Promise<ParticiparPlayer[] | null> {
  const cache = readWorkersCache();

  if (cache === null) {
    return null;
  }

  try {
    const response = await cache.match(cacheKey(query));

    if (response === undefined) {
      return null;
    }

    const payload: unknown = await response.json();

    if (
      !isRecord(payload) ||
      typeof payload.savedAt !== "number" ||
      !Array.isArray(payload.players) ||
      Date.now() - payload.savedAt >= CACHE_TTL_MS
    ) {
      return null;
    }

    return payload.players as ParticiparPlayer[];
  } catch {
    // La caché es una optimización: si falla, se pregunta a la API.
    return null;
  }
}

async function writeCachedPlayers(
  query: string,
  players: ParticiparPlayer[],
): Promise<void> {
  const cache = readWorkersCache();

  if (cache === null) {
    return;
  }

  const payload: CachedPlayers = { savedAt: Date.now(), players };

  try {
    await cache.put(
      cacheKey(query),
      new Response(JSON.stringify(payload), {
        headers: {
          "Content-Type": "application/json",
          // Sin `max-age`, la Cache API puede descartar la respuesta; el control
          // exacto de la ventana lo lleva `savedAt`.
          "Cache-Control": `max-age=${CACHE_TTL_MS / 1_000}`,
        },
      }),
    );
  } catch {
    // Igual que al leer: un fallo al guardar no puede tumbar la búsqueda.
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // La caché de esta ruta es la Cache API; el navegador no debe guardarse la
      // lista de nombres de un tercero.
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Registra el fallo sin la consulta ni datos del perfil: el tipo de error basta
 * para saber si fue la red, un 429 o una respuesta ilegible.
 */
function logAutocompleteFailure(error: unknown): void {
  let kind: string;

  if (error instanceof Aoe4WorldRateLimitError) {
    kind = "rate limit";
  } else if (error instanceof Aoe4WorldError) {
    kind = error.status === null ? "error de AoE4World" : `error de AoE4World (${error.status})`;
  } else if (error instanceof Error) {
    kind = error.name;
  } else {
    kind = "error desconocido";
  }

  console.warn(`[participar] autocomplete no disponible: ${kind}`);
}

export async function GET(request: NextRequest): Promise<Response> {
  const query = normalizeAutocompleteQuery(request.nextUrl.searchParams.get("q"));

  // Corta antes de salir a la red: una consulta vacía o demasiado corta no es un
  // error de la API, es una pulsación más del formulario.
  if (query === null) {
    return jsonResponse({ players: [] } satisfies ParticiparAutocompleteResponse);
  }

  const cached = await readCachedPlayers(query);

  if (cached !== null) {
    return jsonResponse({ players: cached } satisfies ParticiparAutocompleteResponse);
  }

  let players: ParticiparPlayer[];

  try {
    const client = createAoe4WorldClient();
    const result = await client.autocompletePlayers(
      DEFAULT_LEADERBOARD,
      query,
      AUTOCOMPLETE_LIMIT,
      { signal: AbortSignal.timeout(AUTOCOMPLETE_TIMEOUT_MS) },
    );

    players = toParticipants(result.players, countryLabelFromIso);
  } catch (error) {
    logAutocompleteFailure(error);

    return jsonResponse({ error: "unavailable" }, 502);
  }

  await writeCachedPlayers(query, players);

  return jsonResponse({ players } satisfies ParticiparAutocompleteResponse);
}
