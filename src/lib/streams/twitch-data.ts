import { normalizeTwitchChannel } from "@/lib/stream-channels";

export type TwitchLeagueParticipant = {
  profileId: number;
  name: string;
  twitchChannel: string | null;
  twitchIsLive: boolean;
};

export type TwitchStreamCard = {
  profileId: number;
  playerName: string;
  login: string;
  displayName: string;
  thumbnailUrl: string;
  channelUrl: string;
  viewerCount: number | null;
};

export type TwitchStreamsRead = {
  status: "ok" | "unavailable";
  streams: TwitchStreamCard[];
};

/**
 * Lo que sabe el worker del directo de Twitch: `ok` con un `true`/`false` por
 * login pedido, o `unavailable` sin nada escrito si no se pudo comprobar.
 */
export type TwitchLiveStatus = {
  status: "ok" | "unavailable";
  live: Map<string, boolean>;
};

export type TwitchCredentials = { clientId: string; clientSecret: string };
type TwitchStream = Pick<TwitchStreamCard, "login" | "displayName" | "thumbnailUrl" | "viewerCount">;
type Candidate = TwitchLeagueParticipant & { login: string };
type HttpResult = { status: number; body: unknown };
type Request = (url: string, init: RequestInit) => Promise<HttpResult>;

const MAX_CARDS = 5;
const MAX_CHANNELS = 100;
const CACHE_MS = 60_000;
const VALIDATE_INTERVAL_MS = 55 * 60_000;
const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const VALIDATE_URL = "https://id.twitch.tv/oauth2/validate";
const STREAMS_URL = "https://api.twitch.tv/helix/streams";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Todos los canales válidos, sin mirar `twitchIsLive`.
 *
 * El estado de la base **no** decide a quién se pregunta: Helix es la fuente de
 * verdad y un canal marcado como apagado puede estar emitiendo ahora mismo (la
 * ladder de AoE4World no tiene por qué saberlo). Se deduplica por login porque
 * dos filas pueden apuntar al mismo canal y se acota a 100, el máximo de
 * `user_login` por consulta.
 */
function candidates(rows: readonly TwitchLeagueParticipant[]): Candidate[] {
  const channels = new Map<string, Candidate>();
  for (const row of rows) {
    const login = normalizeTwitchChannel(row.twitchChannel);
    if (login === null || channels.has(login)) continue;
    channels.set(login, { ...row, login });
    if (channels.size === MAX_CHANNELS) break;
  }
  return [...channels.values()];
}

/**
 * Los que la base marca en directo, para el respaldo sin credenciales.
 *
 * Sin Helix no hay forma de comprobar nada, así que la portada solo puede repetir
 * la señal que dejó la ladder. Filtrar aquí, y no en `candidates()`, es lo que
 * permite que con credenciales se pregunte por todos.
 */
function liveCandidates(rows: readonly TwitchLeagueParticipant[]): Candidate[] {
  return candidates(rows).filter((row) => row.twitchIsLive);
}

function thumbnail(login: string): string {
  return `https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-640x360.jpg`;
}

function apiThumbnail(value: unknown, login: string): string {
  if (typeof value !== "string") return thumbnail(login);
  try {
    const url = new URL(value.replaceAll("{width}", "640").replaceAll("{height}", "360"));
    if (url.protocol === "https:" && url.hostname === "static-cdn.jtvnw.net" &&
      !url.username && !url.password && !url.port && url.pathname.startsWith("/previews-ttv/")) {
      return url.toString();
    }
  } catch { /* Una miniatura inválida no debe ocultar un canal confirmado. */ }
  return thumbnail(login);
}

export function fallbackLeagueTwitchStreams(rows: readonly TwitchLeagueParticipant[]): TwitchStreamsRead {
  const streams = liveCandidates(rows).slice(0, MAX_CARDS).map((row): TwitchStreamCard => ({
    profileId: row.profileId,
    playerName: row.name,
    login: row.login,
    displayName: row.login,
    thumbnailUrl: thumbnail(row.login),
    channelUrl: `https://www.twitch.tv/${row.login}`,
    viewerCount: null,
  }));
  return { status: streams.length ? "unavailable" : "ok", streams };
}

/** Un campo ausente no equivale a cero espectadores; un envelope roto tampoco es una lista vacía. */
export function parseTwitchStreams(payload: unknown): TwitchStream[] | null {
  if (!isRecord(payload) || !Array.isArray(payload.data) || payload.data.length > MAX_CHANNELS) return null;
  const streams = new Map<string, TwitchStream>();
  for (const entry of payload.data) {
    if (!isRecord(entry) || typeof entry.type !== "string") return null;
    if (entry.type !== "live") continue;
    if (typeof entry.user_login !== "string" || !/^[a-z0-9_]{3,25}$/i.test(entry.user_login)) return null;
    const login = entry.user_login.toLowerCase();
    if (streams.has(login)) continue;
    streams.set(login, {
      login,
      displayName: typeof entry.user_name === "string" && entry.user_name.trim()
        ? entry.user_name.trim().slice(0, 100) : login,
      thumbnailUrl: apiThumbnail(entry.thumbnail_url, login),
      viewerCount: typeof entry.viewer_count === "number" && Number.isSafeInteger(entry.viewer_count) && entry.viewer_count >= 0
        ? entry.viewer_count : null,
    });
  }
  return [...streams.values()];
}

function cards(streams: readonly TwitchStream[], roster: readonly Candidate[]): TwitchStreamCard[] {
  const byLogin = new Map(roster.map((row) => [row.login, row]));
  return streams.flatMap((stream): TwitchStreamCard[] => {
    const row = byLogin.get(stream.login);
    return row ? [{ ...stream, profileId: row.profileId, playerName: row.name,
      channelUrl: `https://www.twitch.tv/${stream.login}` }] : [];
  }).sort((left, right) => (right.viewerCount ?? -1) - (left.viewerCount ?? -1) || left.login.localeCompare(right.login))
    .slice(0, MAX_CARDS);
}

type Token = { value: string; expiresAt: number; validateAfter: number };
type CacheEntry = { expiresAt: number; streams: TwitchStream[] | null };
type Scope = { token: Token | null; results: Map<string, CacheEntry> };

function expiresIn(payload: unknown): number | null {
  return isRecord(payload) && typeof payload.expires_in === "number" &&
    Number.isSafeInteger(payload.expires_in) && payload.expires_in > 30 ? payload.expires_in : null;
}

/** Dependencias explícitas para probar caducidad y errores sin red, entorno ni relojes reales. */
export function createTwitchStreamReader({ request, now }: { request: Request; now: () => number }) {
  // Solo valores resueltos: compartir promesas de fetch entre invocaciones rompe el aislamiento de workerd.
  const scopes = new Map<string, Scope>();

  async function validate(token: Token, credentials: TwitchCredentials, signal?: AbortSignal): Promise<Token | null> {
    const response = await request(VALIDATE_URL, { headers: { Authorization: `OAuth ${token.value}` }, signal });
    if (response.status === 401) return null;
    const seconds = expiresIn(response.body);
    if (response.status !== 200 || !isRecord(response.body) || response.body.client_id !== credentials.clientId || seconds === null) {
      throw new Error("Validación de Twitch no disponible.");
    }
    return { value: token.value, expiresAt: now() + (seconds - 30) * 1000,
      validateAfter: now() + VALIDATE_INTERVAL_MS };
  }

  async function tokenFor(scope: Scope, credentials: TwitchCredentials, signal?: AbortSignal): Promise<string> {
    if (scope.token && scope.token.expiresAt > now()) {
      if (scope.token.validateAfter > now()) return scope.token.value;
      scope.token = await validate(scope.token, credentials, signal);
      if (scope.token) return scope.token.value;
    }
    scope.token = null;
    const response = await request(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: credentials.clientId, client_secret: credentials.clientSecret, grant_type: "client_credentials" }).toString(),
      signal,
    });
    const seconds = expiresIn(response.body);
    if (response.status !== 200 || !isRecord(response.body) || seconds === null ||
      typeof response.body.access_token !== "string" || !/^[\w-]{1,2048}$/.test(response.body.access_token) ||
      response.body.token_type !== "bearer") throw new Error("Autorización de Twitch no disponible.");
    scope.token = await validate({ value: response.body.access_token,
      expiresAt: now() + (seconds - 30) * 1000, validateAfter: 0 }, credentials, signal);
    if (!scope.token) throw new Error("Autorización de Twitch no disponible.");
    return scope.token.value;
  }

  /** El token y la caché de tarjetas de unas credenciales concretas. */
  function scopeFor(credentials: TwitchCredentials): Scope {
    const credentialKey = JSON.stringify([credentials.clientId, credentials.clientSecret]);
    let scope = scopes.get(credentialKey);
    if (!scope) {
      if (scopes.size >= 2) scopes.delete(scopes.keys().next().value!);
      scope = { token: null, results: new Map() };
      scopes.set(credentialKey, scope);
    }
    return scope;
  }

  /**
   * Un lote de hasta 100 logins contra Helix Get Streams, o `null` si la
   * respuesta no se entiende (cuota, error de red, envelope roto).
   *
   * Se comparte entre `read()` y `readLive()` para que las dos usen el mismo OAuth
   * y la misma renovación de un único `401`; lo que **no** comparten es la caché de
   * tarjetas, porque el worker necesita el estado de todos cada diez minutos y no
   * la audiencia de los cinco primeros.
   */
  async function fetchStreams(
    scope: Scope, credentials: TwitchCredentials, logins: readonly string[], signal?: AbortSignal,
  ): Promise<TwitchStream[] | null> {
    const url = new URL(STREAMS_URL);
    url.searchParams.set("type", "live");
    url.searchParams.set("first", "100");
    for (const login of [...logins].sort()) url.searchParams.append("user_login", login);
    const fetch = async () => request(url.toString(), {
      headers: { Authorization: `Bearer ${await tokenFor(scope, credentials, signal)}`, "Client-Id": credentials.clientId }, signal,
    });
    let response = await fetch();
    if (response.status === 401) {
      scope.token = null;
      response = await fetch();
    }
    return response.status === 200 ? parseTwitchStreams(response.body) : null;
  }

  async function read(
    rows: readonly TwitchLeagueParticipant[], credentials: TwitchCredentials | null, signal?: AbortSignal,
  ): Promise<TwitchStreamsRead> {
    const roster = candidates(rows);
    if (!roster.length || credentials === null) return fallbackLeagueTwitchStreams(rows);
    const scope = scopeFor(credentials);
    const key = roster.map((row) => row.login).sort().join(",");
    const cached = scope.results.get(key);
    if (cached && cached.expiresAt > now()) {
      return cached.streams === null ? fallbackLeagueTwitchStreams(rows) : { status: "ok", streams: cards(cached.streams, roster) };
    }

    let streams: TwitchStream[] | null = null;
    try {
      streams = await fetchStreams(scope, credentials, roster.map((row) => row.login), signal);
    } catch { /* Un fallo remoto conserva la señal conocida de la liga, nunca inventa espectadores. */ }

    if (scope.results.size >= 20) scope.results.delete(scope.results.keys().next().value!);
    scope.results.set(key, { expiresAt: now() + CACHE_MS, streams });
    return streams === null ? fallbackLeagueTwitchStreams(rows) : { status: "ok", streams: cards(streams, roster) };
  }

  /**
   * Estado en lote para el worker: qué logins están emitiendo ahora mismo.
   *
   * Es una llamada por lote de 100, no por canal, y por eso no compite con
   * `MAX_CHECKS_PER_RUN`: contar canales de Twitch contra un presupuesto pensado
   * para peticiones dejaría fuera a media liga sin ahorrar ninguna llamada. No usa
   * la caché de tarjetas: el worker corre cada diez minutos y lo que necesita es
   * la foto del momento, no la audiencia de la portada.
   *
   * Solo hay dos resultados y no se escribe nada si el lote falla: `unavailable`
   * con el mapa vacío. Devolver `false` para lo que no se ha podido comprobar
   * publicaría "no está en directo", que es una afirmación que no se sabe.
   */
  async function readLive(
    logins: readonly string[], credentials: TwitchCredentials | null, signal?: AbortSignal,
  ): Promise<TwitchLiveStatus> {
    const normalized = [...new Set(
      logins.map((login) => normalizeTwitchChannel(login)).filter((login): login is string => login !== null),
    )];
    if (normalized.length === 0) return { status: "ok", live: new Map() };
    if (credentials === null) return { status: "unavailable", live: new Map() };

    const scope = scopeFor(credentials);
    const live = new Map<string, boolean>();

    try {
      for (let start = 0; start < normalized.length; start += MAX_CHANNELS) {
        const batch = normalized.slice(start, start + MAX_CHANNELS);
        const streams = await fetchStreams(scope, credentials, batch, signal);
        if (streams === null) return { status: "unavailable", live: new Map() };
        const online = new Set(streams.map((stream) => stream.login));
        for (const login of batch) live.set(login, online.has(login));
      }
    } catch {
      return { status: "unavailable", live: new Map() };
    }

    return { status: "ok", live };
  }

  return Object.assign(read, { readLive });
}
