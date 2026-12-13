import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { PlayerStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { readEditionConfig } from "@/lib/edition";
import { countsWithinWindow } from "@/lib/ranked-match";
import { normalizeKickChannel, normalizeTwitchChannel, normalizeYoutubeChannel } from "@/lib/stream-channels";
import { hasStreamChannel } from "@/lib/alerts/rules";
import type { StreamCheckDetail } from "./refresh";
import { getTwitchStreamDetails } from "./twitch";
import {
  advanceStreamCoverageBatch,
  closeStreamCoverage,
  streamCoverageExcludes,
  streamEvidenceFailsGameSignal,
} from "./coverage";
import {
  appendStreamEvidenceSample,
  classifyStreamSample,
  readMatchStreamEvidence,
  resolveStreamVerified,
  type MatchStreamEvidence,
  type StreamEvidenceSample,
} from "./evidence";

/**
 * Captura de la **evidencia de directo por partida** (issue 261).
 *
 * El worker de sincronización ya sabe qué partidas están en curso (`finishedAt: null`
 * dentro de la ventana de 60 minutos de AoE4World) y ya pregunta a YouTube y Kick cada
 * diez minutos. Este módulo añade lo que faltaba:
 *
 * 1. **Muestras** durante la partida: por cada partida en curso de un aprobado con
 *    canal, una muestra por plataforma comprobable. Twitch se pregunta **en cada
 *    pasada** (Helix por lotes, sin gastar cuota de YouTube) y YouTube/Kick reutilizan
 *    el resultado de `refreshStreamLiveStatus()`, que ya corre con su propio reloj de
 *    10 minutos y su tope de comprobaciones.
 * 2. **Resolución** al terminar: una partida que se muestreó queda `true` si alguna
 *    muestra la vio en directo **con Age of Empires IV** y `false` si se miró y no; una
 *    partida sin muestras se queda `null` ("sin comprobar"), que es lo que el esquema
 *    significa y lo que evita marcar en rojo todo el histórico anterior a la función.
 *
 * ## Lo que NO hace
 *
 * No toca puntos, clasificación ni objetivos. No sobrescribe una verificación manual
 * (`streamManualAt`) ni una fila que el admin ya revisó. No gasta Helix si no hay
 * partidas en curso o no hay credenciales, y no aumenta la cadencia de YouTube/Kick:
 * solo usa lo que la pasada ya preguntó.
 *
 * Un fallo de este paso va a `streamEvidenceError` del rastro y **no** mueve
 * `lastSuccessAt`: no poder comprobar un directo no ha parado ninguna partida.
 */

export type MatchStreamEvidenceResult = {
  /** Partidas en curso que se han considerado para muestrear. */
  ongoing: number;
  /** Muestras escritas en `Match.streamEvidence` en esta pasada. */
  samples: number;
  /** Canales de Twitch pedidos a Helix (0 si no había credenciales ni partidas). */
  twitchChecked: number;
  /** Partidas finalizadas a las que esta pasada ha puesto `streamVerified`. */
  resolved: number;
  /** De las resueltas, las que han quedado verificadas. */
  verified: number;
  /** De las resueltas, las que se comprobaron y no tenían evidencia válida. */
  withoutEvidence: number;
  /** De las resueltas, las excluidas por falta de directo (issue 294). */
  excluded: number;
  warnings: string[];
};

type PlayerChannels = {
  id: string;
  profileId: number;
  name: string;
  twitchChannel: string | null;
  youtubeChannel: string | null;
  kickChannel: string | null;
  twitchUrl: string | null;
};

type OngoingMatch = {
  id: string;
  gameId: string;
  playerId: string;
  startedAt: Date;
  streamManualAt: Date | null;
  streamEvidence: unknown;
  player: PlayerChannels;
};

function toInputJson(value: MatchStreamEvidence): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : `Error desconocido: ${String(error)}`;
}

/** El login de Twitch de un jugador, con `twitchUrl` como respaldo (como la alerta). */
function twitchLogin(player: PlayerChannels): string | null {
  return normalizeTwitchChannel(player.twitchChannel) ?? normalizeTwitchChannel(player.twitchUrl);
}

/** Agrupa las comprobaciones de YouTube/Kick que ya hizo el refresco. */
function detailsByProfile(details: readonly StreamCheckDetail[]): Map<string, StreamCheckDetail> {
  const byProfile = new Map<string, StreamCheckDetail>();

  for (const detail of details) {
    byProfile.set(`${detail.profileId}:${detail.platform}`, detail);
  }

  return byProfile;
}

/**
 * Ejecuta la captura de evidencia de una pasada.
 *
 * `details` son las comprobaciones de YouTube y Kick de esta pasada, cuando el
 * refresco tocaba; vacío o ausente cuando no tocaba, y entonces solo se muestrea
 * Twitch (que tiene su propio presupuesto y no depende del reloj de 10 minutos).
 * `window` es la ventana del ruleset de puntuación, que decide qué partidas
 * finalizadas entran en el corte de inscripción.
 */
export async function captureMatchStreamEvidence(options: {
  window: { from: string; to: string | null };
  details?: readonly StreamCheckDetail[];
  signal?: AbortSignal;
  now?: Date;
}): Promise<MatchStreamEvidenceResult> {
  const now = options.now ?? new Date();
  const result: MatchStreamEvidenceResult = {
    ongoing: 0,
    samples: 0,
    twitchChecked: 0,
    resolved: 0,
    verified: 0,
    withoutEvidence: 0,
    excluded: 0,
    warnings: [],
  };

  const ongoing = (await db.match.findMany({
    where: { finishedAt: null, player: { status: PlayerStatus.APPROVED } },
    select: {
      id: true,
      gameId: true,
      playerId: true,
      startedAt: true,
      streamManualAt: true,
      streamEvidence: true,
      player: {
        select: {
          id: true,
          profileId: true,
          name: true,
          twitchChannel: true,
          youtubeChannel: true,
          kickChannel: true,
          twitchUrl: true,
        },
      },
    },
    orderBy: { startedAt: "asc" },
  })) as OngoingMatch[];

  result.ongoing = ongoing.length;

  // Sin partidas en curso no se muestrea ni se pregunta a ninguna API, pero **sí** se
  // resuelven las terminadas: una partida que acaba de terminar no tiene ya
  // `finishedAt = null`, y su evidencia tiene que quedar resuelta en esta misma pasada.
  const byProfile = detailsByProfile(options.details ?? []);
  const logins = new Map<string, string>();

  for (const match of ongoing) {
    const login = twitchLogin(match.player);

    if (login !== null) {
      logins.set(match.id, login);
    }
  }

  // Twitch, una petición por lote de hasta 100 logins y **sin gastar** Helix si no
  // hay canal o credenciales. La respuesta es "no se sabe" si la API falla, y entonces
  // no se escribe ninguna muestra de Twitch (un fallo no puede parecer un apagado).
  let twitchDetails = new Map<
    string,
    { live: boolean; gameName: string | null; title: string | null; startedAt: string | null }
  >();

  if (logins.size > 0) {
    result.twitchChecked = logins.size;

    try {
      const lectura = await getTwitchStreamDetails([...logins.values()]);
      const credentialsMissing = lectura.status === "unavailable";

      if (credentialsMissing) {
        result.warnings.push(
          "No se ha podido consultar el directo de Twitch para la evidencia de las partidas en curso.",
        );
      } else {
        twitchDetails = new Map(
          lectura.details.map((detail) => [
            detail.login,
            {
              live: detail.live,
              gameName: detail.gameName,
              title: detail.title,
              startedAt: detail.startedAt,
            },
          ]),
        );
      }
    } catch (error) {
      result.warnings.push(
        `No se ha podido consultar el directo de Twitch para la evidencia: ${toErrorMessage(error)}`,
      );
    }
  }

  const at = now.toISOString();

  for (const match of ongoing) {
    // Una fila que el admin ya revisó a mano no se pisa: su VOD manda.
    if (match.streamManualAt !== null) {
      continue;
    }

    const samples: StreamEvidenceSample[] = [];
    const player = match.player;

    const login = logins.get(match.id);

    if (login !== undefined) {
      const detail = twitchDetails.get(login);

      if (detail !== undefined) {
        samples.push({
          at,
          platform: "twitch",
          live: detail.live,
          gameName: detail.gameName,
          title: detail.title,
          startedAt: detail.startedAt,
          status: classifyStreamSample({
            platform: "twitch",
            live: detail.live,
            gameName: detail.gameName,
            title: detail.title,
          }),
        });
      }
    }

    if (normalizeYoutubeChannel(player.youtubeChannel) !== null) {
      const detail = byProfile.get(`${player.profileId}:youtube`);

      if (detail !== undefined) {
        samples.push({
          at,
          platform: "youtube",
          live: detail.live,
          gameName: null,
          title: detail.title,
          startedAt: detail.startedAt,
          status: classifyStreamSample({
            platform: "youtube",
            live: detail.live,
            gameName: null,
            title: detail.title,
          }),
        });
      }
    }

    if (normalizeKickChannel(player.kickChannel) !== null) {
      const detail = byProfile.get(`${player.profileId}:kick`);

      if (detail !== undefined) {
        samples.push({
          at,
          platform: "kick",
          live: detail.live,
          gameName: detail.gameName,
          title: detail.title,
          startedAt: detail.startedAt,
          status: classifyStreamSample({
            platform: "kick",
            live: detail.live,
            gameName: detail.gameName,
            title: detail.title,
          }),
        });
      }
    }

    if (samples.length === 0) {
      continue;
    }

    let evidence = readMatchStreamEvidence(match.streamEvidence);

    // La cobertura se acumula por intervalos a medida que llegan las muestras
    // (issue 294): el array guardado se acota a 24 y perdería el total en
    // partidas largas. Las de esta pasada comparten `at` y van en un solo lote:
    // el orden Twitch → YouTube → Kick no puede convertir un tramo cubierto en
    // un hueco.
    let coverage = evidence?.coverage ?? null;

    coverage = advanceStreamCoverageBatch(coverage, samples, match.startedAt);

    for (const sample of samples) {
      evidence = appendStreamEvidenceSample(evidence, sample);
    }

    if (evidence === null) {
      continue;
    }

    evidence = { ...evidence, coverage };

    try {
      await db.match.update({
        where: { id: match.id },
        data: { streamEvidence: toInputJson(evidence) },
      });
      result.samples += samples.length;
    } catch (error) {
      result.warnings.push(
        `No se ha podido guardar la evidencia de la partida ${match.gameId}: ${toErrorMessage(error)}`,
      );
    }
  }

  // Resolución de las partidas terminadas. Solo las que tienen muestras: una fila sin
  // evidencia es "sin comprobar" (`null`) y no puede convertirse en `false`, que es
  // una afirmación. Esto también evita marcar de golpe todo el histórico anterior a
  // la función en la primera pasada.
  const windowFrom = new Date(options.window.from);
  const windowTo =
    options.window.to === null ? null : new Date(options.window.to);

  // El margen sale de la configuración de la edición, una vez por pasada. Si
  // el documento no se puede leer, la captura falla como hasta ahora y no
  // escribe nada: no se excluye a ciegas.
  const edition = await readEditionConfig();
  const marginMs = edition.streamCoverageMarginMinutes * 60_000;

  const finished = await db.match.findMany({
    where: {
      finishedAt: { not: null },
      streamVerified: null,
      streamManualAt: null,
      startedAt: { gte: windowFrom },
      streamEvidence: { not: Prisma.DbNull },
      player: { status: PlayerStatus.APPROVED },
    },
    select: {
      id: true,
      gameId: true,
      startedAt: true,
      finishedAt: true,
      streamEvidence: true,
      player: {
        select: {
          registeredAt: true,
          twitchChannel: true,
          youtubeChannel: true,
          kickChannel: true,
          twitchUrl: true,
        },
      },
    },
    orderBy: { finishedAt: "asc" },
  });

  for (const match of finished) {
    const player = match.player;

    if (!hasStreamChannel(player)) {
      continue;
    }

    if (
      !countsWithinWindow(match.startedAt, options.window, player.registeredAt) ||
      (windowTo !== null && match.finishedAt !== null && match.finishedAt > windowTo)
    ) {
      continue;
    }

    const evidence = readMatchStreamEvidence(match.streamEvidence);
    const value = resolveStreamVerified(evidence, match.finishedAt);

    if (value === null) {
      continue;
    }

    // La cobertura se cierra con el fin de la partida (issue 294). Una fila
    // ya resuelta antes del despliegue no tiene `coverage` y no se toca: la
    // resolución no reabre filas con `streamVerified` informado.
    const finishedAt = match.finishedAt;
    const coverage = evidence?.coverage ?? null;
    const closed =
      coverage === null || finishedAt === null
        ? coverage
        : closeStreamCoverage(coverage, finishedAt, match.startedAt);

    // Dos motivos independientes excluyen la partida: el total sin directo
    // supera el margen, o las muestras nunca vieron la señal del juego. La
    // señal sale del acumulado de la cobertura cuando existe, porque el array
    // de muestras se recorta y puede haber perdido un directo de YouTube; sin
    // el campo (cobertura antigua o ilegible) se decide con las muestras.
    const signalFailed =
      closed === null || closed.sawGameSignal === undefined
        ? evidence !== null && streamEvidenceFailsGameSignal(evidence.samples)
        : !closed.sawGameSignal;

    const excluded =
      finishedAt !== null &&
      (streamCoverageExcludes(closed, {
        startedAt: match.startedAt,
        finishedAt,
        marginMs,
      }) === true ||
        signalFailed);

    try {
      const data: {
        streamVerified: boolean;
        streamEvidence?: Prisma.InputJsonObject;
        streamExcludedAt?: Date | null;
      } = { streamVerified: value };

      if (evidence !== null && closed !== null) {
        data.streamEvidence = toInputJson({
          ...evidence,
          coverage: closed,
        } as MatchStreamEvidence);
      }

      if (finishedAt !== null) {
        data.streamExcludedAt = excluded ? now : null;
      }

      const updated = await db.match.updateMany({
        where: { id: match.id, streamVerified: null, streamManualAt: null },
        data,
      });

      if (updated.count === 0) {
        continue;
      }

      result.resolved += 1;

      if (value) {
        result.verified += 1;
      } else {
        result.withoutEvidence += 1;
      }

      if (excluded === true) {
        result.excluded += 1;
      }
    } catch (error) {
      result.warnings.push(
        `No se ha podido resolver la evidencia de la partida ${match.gameId}: ${toErrorMessage(error)}`,
      );
    }
  }

  return result;
}

/**
 * Quita todas las marcas de exclusión por falta de directo (issue 294).
 *
 * Es el efecto de apagar el modo streamers: la clasificación vuelve a ser
 * como si la regla no hubiera existido. Devuelve cuántas filas limpió, para
 * que quien llama sepa si tiene que recalcular.
 */
export async function clearStreamExclusions(): Promise<number> {
  const cleared = await db.match.updateMany({
    where: { streamExcludedAt: { not: null } },
    data: { streamExcludedAt: null },
  });

  return cleared.count;
}
