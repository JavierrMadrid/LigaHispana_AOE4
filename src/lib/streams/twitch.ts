import "server-only";

import { readRuntimeEnv } from "@/lib/runtime-env";
import {
  createTwitchStreamReader,
  type TwitchLeagueParticipant,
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

function credentials(): { clientId: string; clientSecret: string } | null {
  const clientId = readRuntimeEnv("TWITCH_CLIENT_ID")?.trim();
  const clientSecret = readRuntimeEnv("TWITCH_CLIENT_SECRET")?.trim();

  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function getLeagueTwitchStreams(rows: readonly TwitchLeagueParticipant[]): Promise<TwitchStreamsRead> {
  return read(rows, credentials(), AbortSignal.timeout(3000));
}

/**
 * La misma consulta de Helix, para la **evidencia por partida** (issue 261).
 *
 * Pide por los canales de los participantes que tienen una partida en curso, no por
 * los que la ladder marca en directo, y reutiliza el OAuth de la portada. Sin
 * credenciales devuelve `unavailable` sin salir a la red.
 */
export function getTwitchStreamDetails(logins: readonly string[]): Promise<TwitchStreamDetailsRead> {
  return read.readDetails(logins, credentials(), AbortSignal.timeout(3000));
}
