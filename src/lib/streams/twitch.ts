import "server-only";

import { readRuntimeEnv } from "@/lib/runtime-env";
import {
  createTwitchStreamReader,
  type TwitchCredentials,
  type TwitchLeagueParticipant,
  type TwitchLiveStatus,
  type TwitchStreamDetailsRead,
  type TwitchStreamsRead,
} from "./twitch-data";

export { fallbackLeagueTwitchStreams } from "./twitch-data";
export type {
  TwitchStreamCard,
  TwitchStreamDetail,
  TwitchStreamDetailsRead,
  TwitchStreamsRead,
} from "./twitch-data";

const read = createTwitchStreamReader({
  now: Date.now,
  request: async (url, init) => {
    // `redirect: "error"` exige el flag `fetch_redirect_error` del Worker (wrangler.jsonc).
    // Sin él, workerd rechaza la opción y el lector cae al respaldo de la ladder.
    const response = await fetch(url, { ...init, cache: "no-store", redirect: "error" });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status, body: null };
    }
    const body = await response.text();
    if (body.length > 256_000) throw new Error("Respuesta de Twitch demasiado grande.");
    return { status: response.status, body: JSON.parse(body) as unknown };
  },
});

function twitchCredentials(): TwitchCredentials | null {
  const clientId = readRuntimeEnv("TWITCH_CLIENT_ID")?.trim();
  const clientSecret = readRuntimeEnv("TWITCH_CLIENT_SECRET")?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/**
 * ¿Hay credenciales de Twitch?
 *
 * Lo deciden los dos secretos y no una clave suelta: con una sola no se puede
 * pedir el token de aplicación. Sirve para que la ladder sepa si el worker de
 * directos es el dueño de `twitchIsLive` o si ella sigue siendo el respaldo.
 */
export function hasTwitchCredentials(): boolean {
  return twitchCredentials() !== null;
}

export function getLeagueTwitchStreams(rows: readonly TwitchLeagueParticipant[]): Promise<TwitchStreamsRead> {
  return read(rows, twitchCredentials(), AbortSignal.timeout(3000));
}

/**
 * Estado de directo de los logins dados, para el worker.
 *
 * Una llamada por lote de 100, con el mismo OAuth cacheado de las tarjetas y un
 * plazo de 3 s que se combina con el de la pasada cuando lo hay: si el worker
 * cancela, no se queda esperando a Twitch. Sin credenciales devuelve
 * `unavailable` sin salir a la red.
 */
export function getTwitchLiveStatus(
  logins: readonly string[],
  signal?: AbortSignal,
): Promise<TwitchLiveStatus> {
  const timeout = AbortSignal.timeout(3000);
  return read.readLive(
    logins,
    twitchCredentials(),
    signal === undefined ? timeout : AbortSignal.any([timeout, signal]),
  );
}

/**
 * La misma consulta de Helix, para la **evidencia por partida** (issue 261).
 *
 * Pide por los canales de los participantes que tienen una partida en curso, no por
 * los que la ladder marca en directo, y reutiliza el OAuth de la portada. Sin
 * credenciales devuelve `unavailable` sin salir a la red.
 */
export function getTwitchStreamDetails(logins: readonly string[]): Promise<TwitchStreamDetailsRead> {
  return read.readDetails(logins, twitchCredentials(), AbortSignal.timeout(3000));
}
