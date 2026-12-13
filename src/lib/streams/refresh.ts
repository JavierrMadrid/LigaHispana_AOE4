import "server-only";

import { db } from "@/lib/db";
import {
  normalizeKickChannel,
  normalizeYoutubeChannel,
  resolveTwitchChannel,
} from "@/lib/stream-channels";
import { getStreamsConfig, isYoutubeConfigured, type StreamsConfig } from "./env";
import { createStreamsHttpClient, StreamsError, type StreamsHttpClient } from "./http";
import { getKickStreamDetails } from "./kick";
import { getTwitchLiveStatus } from "./twitch";
import { getYoutubeChannelDetails } from "./youtube";

/**
 * Refresco del estado de directo de Twitch, YouTube y Kick para los participantes
 * que tienen canal, como mucho una vez cada `STREAMS_MIN_INTERVAL_MINUTES` (10).
 *
 * El sync de partidas puede correr cada 1-3 minutos, pero este paso tiene su propio
 * reloj: YouTube cobra cuota por llamada y repetirlo en cada pasada agotaría el fondo
 * diario. La marca vive en `Setting["streams.lastRun"]` y la decide
 * `src/lib/streams/cadence.ts`.
 *
 * ## Por qué va en el worker y no en el DAL ni en la web
 *
 * El despliegue es un Worker de Cloudflare en el plan **Free**: 10 ms de CPU por
 * invocación y del orden de 500 ms por pasada del sincronizador (README, "El límite
 * de CPU del plan Free"). Preguntar a dos plataformas externas **en cada visita a la
 * web** sería una petición saliente por lectura de página, con el riesgo de que la
 * cuota de la API de YouTube se la gaste un visitante y de que un corte de cualquiera
 * de las dos tire una pantalla que hoy no depende de ninguna API externa. La
 * detección vive aquí, una vez por pasada, para los participantes **aprobados** que
 * tengan canal, con un presupuesto acotado.
 *
 * Lo que hace el DAL es leer lo que este módulo ya escribió.
 *
 * ## Twitch va aquí desde que hay credenciales
 *
 * La ladder de AoE4World solo conoce el Twitch que el jugador vinculó a su perfil:
 * quien emite en un canal declarado en el panel sin vincularlo allí sale apagado.
 * Con `TWITCH_CLIENT_ID`/`TWITCH_CLIENT_SECRET` la fuente de verdad es Helix sobre
 * el **canal resuelto** (`twitchChannel ?? twitchUrl`), y este worker pasa a ser el
 * dueño de `twitchIsLive`; sin credenciales no hay nada que preguntar y la ladder
 * sigue escribiendo el campo como respaldo (ver `aoe4world/ladder.ts`).
 *
 * ## Fallar aquí no puede tumbar la pasada
 *
 * Ni por plataforma ni por canal: cada comprobación va en su propio `try`, un
 * `fatal` (una clave inválida, un `403` de Cloudflare) aparta el resto de esa
 * plataforma sin tragarse el error, y lo que no se ha podido comprobar **no se
 * escribe**. Un `false` escrito por un fallo publicaría "no está en directo", que es
 * una afirmación que no se sabe; el estado anterior se conserva y el motivo sale en
 * `warnings`, que el sincronizador escribe en `streamsError`.
 *
 * ## Solo se escribe lo que cambia
 *
 * Una pasada sin novedades (lo normal: 288 al día) no toca ni una fila de `Player`.
 * Es el mismo criterio que `recomputeScores()` con los puntos de `Match`, y por el
 * mismo motivo: `updatedAt` es información que la interfaz y el historial leen, y
 * una tabla que se reescribe entera cada cinco minutos no dice nada.
 */

/** Una fila de `Player` tal y como la necesita el refresco. */
export type StreamCandidate = {
  id: string;
  profileId: number;
  name: string;
  /** Canal de Twitch **resuelto** (`twitchChannel` declarado o `twitchUrl` de AoE4World). */
  twitchChannel: string | null;
  twitchIsLive: boolean;
  youtubeChannel: string | null;
  youtubeIsLive: boolean;
  kickChannel: string | null;
  kickIsLive: boolean;
};

/**
 * El detalle de una comprobación, para la **evidencia por partida** (issue 261).
 *
 * Se publica desde aquí porque es el único sitio que ya habla con YouTube y Kick, y
 * así la captura de evidencia **no repite** esas peticiones: reutiliza lo que esta
 * pasada acaba de preguntar. `live` nunca es `null`: si no se pudo saber, no hay
 * entrada.
 */
export type StreamCheckDetail = {
  profileId: number;
  platform: "youtube" | "kick";
  channel: string;
  live: boolean;
  /** Categoría de Kick; YouTube no publica una, así que va `null`. */
  gameName: string | null;
  /** Título de la emisión de YouTube; en Kick va el título del directo. */
  title: string | null;
  /** Inicio de la sesión si la plataforma lo publica; `null` si no. */
  startedAt: string | null;
};

export type StreamRefreshResult = {
  /** Participantes con al menos un canal, después de normalizar los que son válidos. */
  candidates: number;
  /** Participantes con un canal de Twitch resuelto. */
  twitchCandidates: number;
  /** De los anteriores, cuántos están en directo en Twitch. */
  twitchLive: number;
  /**
   * `true` si el lote de Twitch no se pudo comprobar: en ese caso no se ha escrito
   * ningún `twitchIsLive` en esta pasada y el estado anterior se conserva.
   */
  twitchUnavailable: boolean;
  /** Comprobaciones realmente hechas (una por plataforma y canal), sin contar Twitch. */
  checks: number;
  /** Canales de YouTube y Kick comprobados que estaban en directo. */
  live: number;
  /** Comprobaciones que no se han podido hacer (error de red, de cuota o de estado). */
  failures: number;
  /** Filas de `Player` escritas: solo las que han cambiado de valor. */
  updated: number;
  /** Canales que no se han comprobado: por el tope, por un error *fatal* o por el plazo. */
  skipped: number;
  /** Por qué no se ha comprobado algo, en texto legible. */
  warnings: string[];
  /** `true` si no hay `YOUTUBE_API_KEY` y la detección de YouTube está apagada. */
  youtubeDisabled: boolean;
  /**
   * Una entrada por comprobación que llegó a un valor (`true`/`false`), para que la
   * captura de evidencia clasifique la muestra sin volver a pedir nada.
   */
  details: StreamCheckDetail[];
  durationMs: number;
};

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : `Error desconocido: ${String(error)}`;
}

/**
 * Participantes aprobados con canal, ya normalizados.
 *
 * La normalización va aquí y no solo en el DAL porque esta lista decide a quién se
 * va a preguntar: preguntar por un canal que no existe es gastar cuota para nada.
 * `youtubeChannel`/`kickChannel` llegan de la columna, que solo se rellena por un
 * parser o por un alta, así que en el caso normal ya vienen limpios.
 *
 * El `OR` incluye las dos columnas de Twitch a propósito: un participante que
 * solo tiene canal de Twitch también es candidato, y filtrar después únicamente
 * por YouTube/Kick lo dejaría fuera sin que nada lo dijera.
 */
async function readCandidates(profileIds: number[] | undefined): Promise<StreamCandidate[]> {
  const rows = await db.player.findMany({
    where: {
      status: "APPROVED",
      OR: [
        { twitchChannel: { not: null } },
        { twitchUrl: { not: null } },
        { youtubeChannel: { not: null } },
        { kickChannel: { not: null } },
      ],
      ...(profileIds === undefined ? {} : { profileId: { in: profileIds } }),
    },
    select: {
      id: true,
      profileId: true,
      name: true,
      twitchChannel: true,
      twitchUrl: true,
      twitchIsLive: true,
      youtubeChannel: true,
      youtubeIsLive: true,
      kickChannel: true,
      kickIsLive: true,
    },
    orderBy: { profileId: "asc" },
  });

  return rows.map((row) => ({
    id: row.id,
    profileId: row.profileId,
    name: row.name,
    twitchChannel: resolveTwitchChannel(row.twitchChannel, row.twitchUrl)?.channel ?? null,
    twitchIsLive: row.twitchIsLive,
    youtubeChannel: normalizeYoutubeChannel(row.youtubeChannel),
    youtubeIsLive: row.youtubeIsLive,
    kickChannel: normalizeKickChannel(row.kickChannel),
    kickIsLive: row.kickIsLive,
  }));
}

/**
 * Qué hay que escribir de una fila, o `null` si no ha cambiado nada.
 *
 * Se compara con lo que **ya estaba** en la fila leída, no con un estado anterior
 * de la pasada: las dos comprobaciones de una misma fila son independientes y el
 * valor guardado es la referencia.
 */
function diffPlayer(
  candidate: StreamCandidate,
  twitch: boolean | null,
  youtube: boolean | null,
  kick: boolean | null,
): { twitchIsLive?: boolean; youtubeIsLive?: boolean; kickIsLive?: boolean } | null {
  const data: { twitchIsLive?: boolean; youtubeIsLive?: boolean; kickIsLive?: boolean } = {};

  if (twitch !== null && twitch !== candidate.twitchIsLive) {
    data.twitchIsLive = twitch;
  }

  if (youtube !== null && youtube !== candidate.youtubeIsLive) {
    data.youtubeIsLive = youtube;
  }

  if (kick !== null && kick !== candidate.kickIsLive) {
    data.kickIsLive = kick;
  }

  return Object.keys(data).length === 0 ? null : data;
}

/**
 * Refresca el estado de directo y escribe solo lo que ha cambiado.
 *
 * ## El tope por pasada
 *
 * `maxChecksPerRun` es el presupuesto duro, y hay un detalle que importa: se
 * cuentan **comprobaciones** (una plataforma sobre un canal), no participantes. Al
 * llegar al tope, los participantes que quedan se dejan para la siguiente pasada y
 * salen como omitidos en `skipped`; con el torneo actual (decenas de participantes,
 * pocos con canal) el tope no muerde, y si algún día muerde está documentado en
 * `env.ts` y se ajusta por entorno sin desplegar. **Twitch no entra en ese tope**:
 * es un lote de hasta 100 logins por llamada, no una comprobación por canal.
 *
 * **Sin participantes con canal no se sale a la red ni se lee nada de `Setting`**: es
 * la respuesta a "una pasada sin nada que hacer no debe gastarse presupuesto", y por
 * eso la comprobación es la primera, antes de crear el cliente HTTP.
 *
 * ## Lo que no se comprueba
 *
 * Tres motivos, y los tres cuentan como omitido en vez de como fallo: que se haya
 * alcanzado el tope, que la plataforma ya se haya apartado en esta pasada por un
 * error que no mejora con reintentos (una clave inválida, un `403` de Cloudflare), o
 * que el plazo global de la pasada se haya agotado. Por eso `checks + skipped` cuadra
 * con los canales que había, salvo cuando el tope recorta a mitad de un participante.
 *
 * ## Cancelación
 *
 * `signal` es el plazo global de la pasada (`AOE4WORLD_SYNC_DEADLINE_MS`). Si se
 * agota a mitad, lo ya comprobado **se escribe** —tirar el trabajo hecho sería
 * repetirlo todo en la siguiente pasada— y lo que queda sin mirar sale como omitido.
 */
export async function refreshStreamLiveStatus(
  options: {
    /** Limita el refresco a estos `profileId` (por defecto, todos los aprobados). */
    profileIds?: number[];
    /** Plazo global de la pasada. */
    signal?: AbortSignal;
    /** Inyecta un cliente alternativo (verificaciones con datos de ejemplo). */
    http?: StreamsHttpClient;
    config?: StreamsConfig;
  } = {},
): Promise<StreamRefreshResult> {
  const startedAtMs = Date.now();
  const config = options.config ?? getStreamsConfig();
  const youtubeEnabled = isYoutubeConfigured(config);

  const result: StreamRefreshResult = {
    candidates: 0,
    twitchCandidates: 0,
    twitchLive: 0,
    twitchUnavailable: false,
    checks: 0,
    live: 0,
    failures: 0,
    updated: 0,
    skipped: 0,
    warnings: [],
    youtubeDisabled: !youtubeEnabled,
    details: [],
    durationMs: 0,
  };

  const candidates = (await readCandidates(options.profileIds)).filter(
    (candidate) =>
      candidate.twitchChannel !== null ||
      candidate.youtubeChannel !== null ||
      candidate.kickChannel !== null,
  );

  result.candidates = candidates.length;

  // Sin nadie con canal no hay nada que hacer: ni una petición, ni una escritura,
  // ni una lectura de la caché de `channelId`. Es el caso de un torneo sin canales
  // de YouTube o Kick, y es el que hace que este módulo no cueste nada por defecto.
  if (candidates.length === 0) {
    result.durationMs = Date.now() - startedAtMs;

    return result;
  }

  if (!youtubeEnabled) {
    result.warnings.push(
      "Sin YOUTUBE_API_KEY no se comprueba el directo de YouTube: los canales quedan como están (false).",
    );
  }

  // Twitch va **en un solo lote** y antes del bucle: Helix acepta 100 logins por
  // llamada, así que no es una comprobación por canal y no se cuenta contra
  // `maxChecksPerRun` (ese tope mide peticiones a YouTube/Kick). Si el lote falla,
  // no se escribe nada: el estado que dejó la pasada anterior se conserva.
  const twitchLogins = candidates.flatMap((candidate) =>
    candidate.twitchChannel === null ? [] : [candidate.twitchChannel],
  );
  let twitchLive: Map<string, boolean> | null = null;

  if (twitchLogins.length > 0) {
    result.twitchCandidates = twitchLogins.length;
    const twitch = await getTwitchLiveStatus(twitchLogins, options.signal);

    if (twitch.status === "ok") {
      twitchLive = twitch.live;
      result.twitchLive = [...twitch.live.values()].filter(Boolean).length;
    } else {
      result.twitchUnavailable = true;
      result.warnings.push(
        "Twitch no ha podido comprobar el directo: se conserva el estado anterior de los canales.",
      );
    }
  }

  const http = options.http ?? createStreamsHttpClient(config);
  const now = new Date();

  // Un `fatal` aparta el resto de la plataforma en esta pasada: repetir las mismas
  // llamadas con una clave inválida o contra un `403` de Cloudflare solo gastaría el
  // presupuesto del tope y llenaría el log de lo mismo.
  let youtubeAbandoned: string | null = null;
  let kickAbandoned: string | null = null;

  for (const candidate of candidates) {
    // `null` = no comprobado (sin lote de Twitch o falló), y entonces no se toca.
    const twitch =
      candidate.twitchChannel === null || twitchLive === null
        ? null
        : (twitchLive.get(candidate.twitchChannel) ?? false);
    let youtube: boolean | null = null;
    let kick: boolean | null = null;
    let youtubeDetail: StreamCheckDetail | null = null;
    let kickDetail: StreamCheckDetail | null = null;

    // El tope solo frena YouTube y Kick: el lote de Twitch ya se hizo y su estado se
    // escribe igual, haya presupuesto o no. Un participante que solo tiene canal de
    // Twitch no consume tope porque no hay nada más que comprobarle.
    const overBudget = result.checks >= config.maxChecksPerRun;
    const hasPlatformCheck = candidate.youtubeChannel !== null || candidate.kickChannel !== null;

    if (overBudget && hasPlatformCheck) {
      result.skipped += 1;
    } else {
      // Cada plataforma se mira por su cuenta, y con el mismo criterio: si ya se sabe
      // que va a fallar (plazo agotado) o que se ha apartado, no se intenta. Lo que no
      // se comprueba cuenta como omitido, para que `checks + skipped` cuadre con los
      // canales que había y el resumen no dé una cifra que no es.
      if (candidate.youtubeChannel !== null && !youtubeEnabled) {
        result.skipped += 1;
      } else if (candidate.youtubeChannel !== null && youtubeAbandoned !== null) {
        result.skipped += 1;
      } else if (candidate.youtubeChannel !== null) {
        if (options.signal?.aborted === true) {
          result.skipped += 1;
        } else {
          result.checks += 1;

          try {
            const detalle = await getYoutubeChannelDetails(
              candidate.youtubeChannel,
              http,
              config,
              { signal: options.signal },
              now,
            );

            if (detalle !== null) {
              youtube = detalle.live;
              youtubeDetail = {
                profileId: candidate.profileId,
                platform: "youtube",
                channel: candidate.youtubeChannel,
                live: detalle.live,
                gameName: null,
                title: detalle.title,
                startedAt: detalle.startedAt,
              };
            }
          } catch (error) {
            result.failures += 1;
            result.warnings.push(`YouTube de ${candidate.name}: ${toErrorMessage(error)}`);

            if (error instanceof StreamsError && error.fatal) {
              youtubeAbandoned = toErrorMessage(error);
              result.warnings.push(
                `YouTube se deja de comprobar en esta pasada: ${youtubeAbandoned}`,
              );
            }
          }
        }
      }

      if (candidate.kickChannel !== null && kickAbandoned === null) {
        if (options.signal?.aborted === true) {
          result.skipped += 1;
        } else {
          result.checks += 1;

          try {
            const detalle = await getKickStreamDetails(candidate.kickChannel, http, config, {
              signal: options.signal,
            });

            if (detalle.live !== null) {
              kick = detalle.live;
              kickDetail = {
                profileId: candidate.profileId,
                platform: "kick",
                channel: candidate.kickChannel,
                live: detalle.live,
                gameName: detalle.gameName,
                title: detalle.title,
                startedAt: detalle.startedAt,
              };
            }
          } catch (error) {
            result.failures += 1;
            result.warnings.push(`Kick de ${candidate.name}: ${toErrorMessage(error)}`);

            if (error instanceof StreamsError && error.fatal) {
              kickAbandoned = toErrorMessage(error);
              result.warnings.push(`Kick se deja de comprobar en esta pasada: ${kickAbandoned}`);
            }
          }
        }
      } else if (candidate.kickChannel !== null) {
        result.skipped += 1;
      }
    }

    if (youtube === true || kick === true) {
      result.live += (youtube === true ? 1 : 0) + (kick === true ? 1 : 0);
    }

    // El detalle se publica aunque el valor no cambie en `Player`: la evidencia
    // necesita saber qué se vio en esta pasada, no solo si el icono cambió.
    if (youtubeDetail !== null) {
      result.details.push(youtubeDetail);
    }

    if (kickDetail !== null) {
      result.details.push(kickDetail);
    }

    const data = diffPlayer(candidate, twitch, youtube, kick);

    if (data === null) {
      continue;
    }

    try {
      await db.player.update({ where: { id: candidate.id }, data });
      result.updated += 1;
    } catch (error) {
      // Una escritura fallida es un fallo más del resumen, no una excepción: el
      // estado que se ha comprobado se pierde, pero la pasada sigue y la próxima
      // vuelve a intentarlo.
      result.failures += 1;
      result.warnings.push(
        `No se ha podido guardar el estado de directo de ${candidate.name}: ${toErrorMessage(error)}`,
      );
    }
  }

  result.durationMs = Date.now() - startedAtMs;

  return result;
}

/**
 * La línea que va al rastro del sincronizador (`streamsError`), o `null` si no hay
 * nada que decir.
 *
 * `null` cuando no había nadie con canal o cuando todo fue bien: el rastro existe
 * para que se vea un problema, y repetir "todo bien" 288 veces al día es ruido que
 * esconde el único caso que importa.
 *
 * Lo que **no** son fallos también se escriben aquí, y el caso de referencia es la
 * falta de `YOUTUBE_API_KEY`: es permanente, así que si no sale en el rastro no hay
 * ningún sitio donde se vea que la detección de YouTube lleva apagada desde el día
 * que se puso en marcha. Y no por eso el rastro marca el sincronizador como roto:
 * `writeSyncRunTrace()` no mira `streamsError` para mover `lastSuccessAt`, igual que
 * hace con `alertsError`, porque no saber si alguien está emitiendo no ha parado ni
 * una partida.
 */
export function describeStreamRefresh(result: StreamRefreshResult): string | null {
  if (result.candidates === 0) {
    return null;
  }

  if (result.failures === 0 && result.skipped === 0 && result.warnings.length === 0) {
    return null;
  }

  // Las cifras de YouTube/Kick solo salen si hubo alguna comprobación: un torneo
  // con únicamente canales de Twitch no tiene "0 comprobaciones", tiene un lote de
  // Twitch, y decir lo primero sonaría a que no se ha mirado nada.
  const partes = [
    `${result.candidates} con canal`,
    result.twitchCandidates === 0 ? null : `${result.twitchCandidates} de Twitch`,
    result.checks === 0 ? null : `${result.checks} comprobaciones de YouTube/Kick`,
    result.live === 0 ? null : `${result.live} en directo en YouTube/Kick`,
    result.twitchLive === 0 ? null : `${result.twitchLive} en directo en Twitch`,
    result.failures === 0 ? null : `${result.failures} fallo(s)`,
    result.skipped === 0 ? null : `${result.skipped} sin comprobar`,
  ].filter((parte): parte is string => parte !== null);

  return [`Directos (Twitch/YouTube/Kick): ${partes.join(", ")}.`, ...result.warnings].join(" ");
}
