import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { logDatabaseFailure } from "@/lib/db-errors";
import { isRecord } from "@/lib/json";
import {
  MAP_POOL_KEY,
  MAP_POOL_SYNC_KEY,
  parseMapPool,
  parseMapPoolSync,
  type MapPoolSyncState,
} from "@/lib/map-pool";
import {
  MATCHERINO_DONATIONS_KEY,
  parseMatcherinoDonations,
  type MatcherinoDonations,
} from "@/lib/donations";
import {
  parseRegistrationClosesAt,
  parseRegistrationOpen,
  resolveRegistrationState,
  REGISTRATION_CLOSES_AT_KEY,
  REGISTRATION_OPEN_KEY,
  type RegistrationState,
} from "@/lib/registration-open";

/**
 * Lectura y escritura de la tabla `Setting`.
 *
 * `Setting` es la configuración del torneo y también la memoria del worker: hasta
 * qué fecha se le pidió a la API por cada jugador. Se centraliza aquí porque F3
 * (ventana de clasificatorias, reglas) va a usar las mismas claves.
 *
 * Claves que introduce F2:
 * - `aoe4world.sync.player.<profileId>`: cursor de sincronización de un jugador.
 *
 * Clave que introduce F3:
 * - `scoring.lastRun`: rastro de la última pasada del motor de puntuación.
 *
 * Clave que introduce el arreglo del sync invisible:
 * - `sync.lastRun`: rastro de la última pasada del sincronizador, con sus fallos.
 *
 * Clave que introduce el cursor global de F2:
 * - `sync.gamesCursor`: `updated_since` de la siguiente pasada y contadores del
 *   detector de atascos del relleno.
 *
 * Clave que introduce el cierre manual de inscripciones:
 * - `registration.open`: booleano; si falta o no es legible, el plazo está cerrado.
 *
 * Clave que introduce la fecha de cierre de inscripciones (issue 56):
 * - `registration.closesAt`: instante ISO-8601 UTC, o ausente para no tener fecha.
 *   El plazo se cierra solo cuando pasa; el interruptor sigue pudiendo cerrar antes.
 *
 * Clave que introduce el banner de donaciones:
 * - `donations.matcherino`: campaña de Matcherino (si está activa y su URL); apagada
 *   y sin URL si falta o no es legible.
 *
 * Clave que introduce el catálogo de objetivos nuevo:
 * - `scoring.mapPool`: lista de mapas del objetivo `por-tierra-y-agua`.
 *
 * Clave que introduce el refresco del pool desde AoE4World:
 * - `scoring.mapPoolSync`: cuándo se escribió el pool y qué metadatos publicó AoE4World.
 *
 * Clave que introduce la cadencia del estado de directo:
 * - `streams.lastRun`: cuándo se comprobó por última vez YouTube/Kick, para que ese
 *   paso no siga el ritmo del sync de partidas (1-3 min) y no agote la cuota.
 */

/** Cuántos `gameId` de partidas abandonadas se guardan como rastro. */
export const ABANDONED_AUDIT_LIMIT = 20;

export const PLAYER_SYNC_KEY_PREFIX = "aoe4world.sync.player.";

/**
 * Rastro de la última pasada del motor (ver `docs/MODELO-DATOS.md`, "Claves de Setting").
 *
 * Es una fila que se sobrescribe, no un histórico: `ScoreSnapshot` sigue diferido
 * porque con una sola versión de reglas activa no hay delta que conservar, y lo que
 * hace falta para responder "¿cuándo se calculó esto y sobre cuántas partidas?" es
 * una línea. La hora la da la propia columna `Setting.updatedAt`, que se escribe en
 * la misma transacción que el recálculo.
 */
export const SCORING_LAST_RUN_KEY = "scoring.lastRun";

export function playerSyncKey(profileId: number): string {
  return `${PLAYER_SYNC_KEY_PREFIX}${profileId}`;
}

export type PlayerSyncState = {
  /** Último `started_at` visto en el último backfill; queda como auditoría. */
  since: string;
  /** Último `started_at` visto tal cual en el último backfill. */
  maxStartedAt: string;
  /** Cuándo se hizo esta sincronización. */
  lastSyncedAt: string;
  /**
   * Rastro de la regla "una partida abandonada nunca cuenta": cuántas se han
   * descartado y cuáles, para que el borrado no sea silencioso. No puntúa
   * nada; solo deja constancia de lo que el worker eliminó y por qué.
   */
  abandonedCount: number;
  abandonedGameIds: string[];
  lastAbandonedAt: string | null;
};

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === "string");
}

function readPlayerSyncStateValue(value: unknown): PlayerSyncState | null {
  if (!isRecord(value)) {
    return null;
  }

  const { since, maxStartedAt, lastSyncedAt } = value;

  if (typeof since !== "string" || typeof maxStartedAt !== "string") {
    return null;
  }

  const abandonedCount =
    typeof value.abandonedCount === "number" && Number.isInteger(value.abandonedCount)
      ? value.abandonedCount
      : 0;

  return {
    since,
    maxStartedAt,
    lastSyncedAt: typeof lastSyncedAt === "string" ? lastSyncedAt : since,
    abandonedCount: Math.max(abandonedCount, 0),
    abandonedGameIds: readStringArray(value.abandonedGameIds).slice(0, ABANDONED_AUDIT_LIMIT),
    lastAbandonedAt: typeof value.lastAbandonedAt === "string" ? value.lastAbandonedAt : null,
  };
}

export async function readPlayerSyncState(profileId: number): Promise<PlayerSyncState | null> {
  const setting = await db.setting.findUnique({ where: { key: playerSyncKey(profileId) } });

  return setting === null ? null : readPlayerSyncStateValue(setting.value);
}

/** Rastro de abandonos, del más reciente al más antiguo y acotado. */
export function mergeAbandonedAudit(
  previous: PlayerSyncState | null,
  addedGameIds: string[],
  nowIso: string,
): Pick<PlayerSyncState, "abandonedCount" | "abandonedGameIds" | "lastAbandonedAt"> {
  if (addedGameIds.length === 0) {
    return {
      abandonedCount: previous?.abandonedCount ?? 0,
      abandonedGameIds: previous?.abandonedGameIds ?? [],
      lastAbandonedAt: previous?.lastAbandonedAt ?? null,
    };
  }

  return {
    abandonedCount: (previous?.abandonedCount ?? 0) + addedGameIds.length,
    abandonedGameIds: [...addedGameIds, ...(previous?.abandonedGameIds ?? [])].slice(
      0,
      ABANDONED_AUDIT_LIMIT,
    ),
    lastAbandonedAt: nowIso,
  };
}

export async function writePlayerSyncState(
  profileId: number,
  state: PlayerSyncState,
): Promise<void> {
  const key = playerSyncKey(profileId);

  await db.setting.upsert({
    where: { key },
    create: { key, value: state },
    update: { value: state },
  });
}

/**
 * Borra el cursor de sincronización de un jugador.
 *
 * Existe porque el cursor es la **memoria** del worker sobre un jugador y no cuelga
 * de él por una FK: borrar el `Player` no lo toca. Un cursor huérfano es un fallo
 * silencioso, porque al volver a dar de alta el mismo perfil el worker cree que ya
 * tiene el histórico y solo pide partidas desde esa fecha: importa cero y el
 * recién aprobado no aparece en la clasificación nunca.
 *
 * Acepta el cliente porque quien la llama lo hace **dentro** de la transacción que
 * borra al jugador: o se van los dos o no se va ninguno, y no puede quedar un
 * cursor describiendo a alguien que ya no está. Es idempotente: borrar un cursor
 * que no existe no es un error.
 */
export async function deletePlayerSyncState(
  profileId: number,
  client: SettingWriter = db,
): Promise<void> {
  await client.setting.deleteMany({ where: { key: playerSyncKey(profileId) } });
}

/** Cliente con la única tabla que necesita escribir (`db` o una `tx`). */
export type SettingWriter = Pick<Prisma.TransactionClient, "setting">;

/**
 * Escribe el rastro de la última pasada del motor.
 *
 * Acepta el cliente porque el motor lo llama **dentro** de su transacción: así el
 * rastro se confirma a la vez que la clasificación, y nunca queda describiendo un
 * recálculo que se ha escrito a medias o que ha abortado.
 */
export async function writeScoringLastRun(
  value: Prisma.InputJsonObject,
  client: SettingWriter = db,
): Promise<void> {
  await client.setting.upsert({
    where: { key: SCORING_LAST_RUN_KEY },
    create: { key: SCORING_LAST_RUN_KEY, value },
    update: { value },
  });
}

/** Lo poco que necesita el worker para decidir si toca recalcular. */
export type ScoringLastRunState = {
  /** `RULESET_VERSION` con la que se calculó esa clasificación. */
  ruleSetVersion: number;
  /** `SCORING_CACHE_VERSION` del motor que la calculó. */
  cacheVersion: number;
  /**
   * Jugadores con fila en la clasificación al terminar ese recálculo, que con la
   * regla actual son **todos los aprobados**. Es lo que permite al worker notar
   * que el roster cambió (alta, aprobado o rechazo) sin que nadie haya jugado:
   * aprobar y rechazar no recalculan en su propia petición a propósito (ver
   * `setPlayerStatus()`), así que el aviso tiene que llegar por aquí.
   */
  playersRanked: number;
};

/**
 * Las tres cifras del último recálculo, o `null` si no se pueden leer.
 *
 * Solo devuelve un objeto si están **todas**: un rastro escrito antes de que
 * existiera `cacheVersion` o `playersRanked` (o un valor corrupto) tiene que
 * tratarse como "no hay rastro", porque el worker decide con esto si puede
 * saltarse el recálculo y la respuesta segura es recalcular. No se usa
 * `readCount()` a propósito: convierte un campo ausente en 0 y eso es
 * indistinguible de un valor 0 legítimo.
 */
export function readScoringLastRunValue(value: unknown): ScoringLastRunState | null {
  if (!isRecord(value)) {
    return null;
  }

  const { ruleSetVersion, cacheVersion, playersRanked } = value;

  if (
    typeof ruleSetVersion !== "number" ||
    !Number.isInteger(ruleSetVersion) ||
    typeof cacheVersion !== "number" ||
    !Number.isInteger(cacheVersion) ||
    typeof playersRanked !== "number" ||
    !Number.isInteger(playersRanked)
  ) {
    return null;
  }

  return { ruleSetVersion, cacheVersion, playersRanked };
}

/**
 * Rastro del último recálculo tal como está en la base, o `null` si falta o no
 * es legible. Un fallo de la base sí se propaga: quien lo llama lo trata como
 * "no hay rastro" y recalcula, que es la salida segura.
 */
export async function readScoringLastRun(): Promise<ScoringLastRunState | null> {
  const setting = await db.setting.findUnique({ where: { key: SCORING_LAST_RUN_KEY } });

  return setting === null ? null : readScoringLastRunValue(setting.value);
}

/* -------------------------------------------------------------------------- */
/* Pool de mapas del objetivo `por-tierra-y-agua`                             */
/* -------------------------------------------------------------------------- */

/**
 * Pool de mapas activo.
 *
 * Lee `Setting["scoring.mapPool"]` y aplica el parser puro de
 * `src/lib/map-pool.ts`, que cae al pool por defecto cuando la clave no existe o
 * no es válida. Igual que el resto de configuraciones, un valor guardado inútil
 * no puede dejar un objetivo sin resolver: `parseMapPool` devuelve siempre una
 * lista con al menos un mapa.
 *
 * La clave la escribe `refreshMapPool()` (worker) con el pool que lee del homepage
 * de AoE4World, y la puede reescribir la organización a mano. La lectura no cambia.
 */
export async function readMapPool(): Promise<string[]> {
  const setting = await db.setting.findUnique({ where: { key: MAP_POOL_KEY } });

  return parseMapPool(setting?.value);
}

/**
 * Contabilidad del último refresco del pool (fecha y metadatos de AoE4World).
 *
 * `null` significa "nunca se ha refrescado" o "el valor no es legible", que son el
 * mismo caso para `mapPoolRefreshDue`: toca refrescar.
 */
export async function readMapPoolSync(): Promise<MapPoolSyncState | null> {
  const setting = await db.setting.findUnique({ where: { key: MAP_POOL_SYNC_KEY } });

  return setting === null ? null : parseMapPoolSync(setting.value);
}

/**
 * Publica el pool y su contabilidad.
 *
 * Las dos claves van en la misma transacción: `scoring.mapPool` es lo que lee el
 * motor y `scoring.mapPoolSync` lo que decide cuándo volver a refrescar, y no puede
 * quedar la lista nueva con una fecha vieja (se reescribiría en cada pasada) ni la
 * fecha nueva con la lista vieja (no se refrescaría hasta mañana).
 */
export async function writeMapPool(state: MapPoolSyncState): Promise<void> {
  const value = state as unknown as Prisma.InputJsonObject;

  await db.$transaction([
    db.setting.upsert({
      where: { key: MAP_POOL_KEY },
      create: { key: MAP_POOL_KEY, value: state.maps },
      update: { value: state.maps },
    }),
    db.setting.upsert({
      where: { key: MAP_POOL_SYNC_KEY },
      create: { key: MAP_POOL_SYNC_KEY, value },
      update: { value },
    }),
  ]);
}

/* -------------------------------------------------------------------------- */
/* Rastro del sincronizador                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Cuándo se espera una pasada del sincronizador para poder llamarla "al día".
 *
 * El cron **primario** es el de Supabase: dispara cada minuto y el candado deja una
 * pasada cada 1-3, así que 5 minutos ya son un aviso (dos o tres ventanas perdidas),
 * no una simple lentitud. El valor está pensado para detectar el caso que importa:
 * que el job de `pg_cron` no esté disparando y el único que llame sea el workflow de
 * GitHub cada 10 minutos. Con 20 minutos ese fallo no se veía: la pasada de GitHub
 * entraba siempre dentro del margen y la portada solo avanzaba de diez en diez.
 *
 * Medir en contra también: si dos pasadas seguidas se paran por un 429 de AoE4World,
 * la última está "al día" dentro de la ventana y por eso hace falta además
 * `lastSuccessAt`, que sí detecta esa racha.
 */
export const SYNC_STALE_MINUTES = 5;

/** Cuántos fallos por jugador se guardan. El resto va en el conteo. */
export const SYNC_FAILURES_LIMIT = 20;

/** Cuántos errores de lote se guardan en el rastro. */
export const GAMES_BATCH_ERRORS_LIMIT = 5;

/** Clave de `Setting` con el cursor global de partidas. */
export const SYNC_GAMES_CURSOR_KEY = "sync.gamesCursor";

/** De dónde salió la semilla del cursor global. */
export type GamesCursorSeedSource = "sync.lastRun.finishedAt" | "catch-up";

/**
 * Estado persistido del cursor global, en campos planos.
 *
 * `updatedAt` es el `updated_since` que se pedirá en la siguiente pasada. Los
 * contadores de atasco viven aquí y no en el rastro porque el rastro es una fila
 * que se sobrescribe y no permitiría medir una racha.
 */
export type GamesCursorState = {
  /** `updated_since` de la siguiente pasada. */
  updatedAt: string;
  /** Cuándo se sembró. */
  seededAt: string;
  /** De dónde salió la semilla, para poder verlo en el rastro. */
  seededFrom: GamesCursorSeedSource;
  /** Pasadas seguidas con algún lote sin terminar su ventana. */
  bulkIncompleteStreak: number;
  /**
   * Baseline de `backfillPending`: la última medición distinta de la cola, suba o
   * baje (el nombre de la clave se conserva por compatibilidad). 0 mientras no se
   * haya medido ningún valor.
   */
  pendingBestCount: number;
  /** Cuándo se midió ese baseline; `null` = nunca se ha medido ninguno. */
  pendingBestAt: string | null;
};

/**
 * Rastro de la última pasada del sincronizador.
 *
 * Es lo que convierte un fallo silencioso en algo visible. Antes, el error de un
 * jugador solo llegaba a `console.error` —los logs del Worker—, y como el cron
 * dispara por HTTP y descarta la respuesta, nadie se enteraba: la web seguía
 * sirviendo la clasificación vieja y parecía que todo iba bien. Con esta fila el
 * panel puede decir qué pasó y cuándo fue la última vez que salió bien.
 *
 * Es una fila que se sobrescribe, no un histórico, igual que `scoring.lastRun`: para
 * diagnosticar «¿está roto ahora?» basta la última pasada y suplural de fallos. Si
 * algún día hace falta la serie, es un `ScoreSnapshot`/log de pasadas, no un
 * `Setting` más grande.
 */
export type SyncRunTrace = {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  playersTotal: number;
  playersOk: number;
  playersFailed: number;
  playersCancelled: number;
  /**
   * Partidas que **entran a contar para el torneo** en la pasada, no filas
   * insertadas: es la suma de `SyncPlayerResult.matchesCounted`. Cuenta las que se
   * importan ya resueltas y cumplen la regla, más las que estaban en curso y han
   * quedado resueltas cumpliéndola. Ver `docs/OPERACION.md`.
   */
  newMatches: number;
  updatedMatches: number;
  resolvedByRefetch: number;
  abandonedMatches: number;
  skippedGames: number;
  liveMatches: number;
  apiRequests: number;
  apiRetries: number;
  rateLimitResponses: number;
  rateLimitPausesMs: number;
  /** Fallo del snapshot de ladder; no tumba la pasada, pero deja el elo viejo. */
  ladderError: string | null;
  /** Por qué no se pudo recalcular la clasificación, si no se pudo. */
  scoringError: string | null;
  /**
   * `true` cuando la pasada se ha saltado el recálculo porque no había nada que
   * lo justificara (`shouldRecomputeScores()`). No es un fallo: la clasificación
   * publicada sigue siendo la de la última pasada que sí lo hizo.
   */
  scoringSkipped: boolean;
  /**
   * Por qué no se pudieron evaluar las alertas de comportamiento, si no se pudo.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`: las alertas son
   * información sobre un comportamiento a vigilar, no salud del sincronizador. Que
   * el motor de alertas falle no significa que las partidas no se estén trayendo,
   * y un rastro que mezclara las dos cosas daría "el torneo lleva roto desde las
   * 10:00" por un fallo que no ha parado nada.
   */
  alertsError: string | null;
  /**
   * Por qué no se pudo comprobar el historial de partidas en el juego, o qué hubo que
   * avisar aunque no fuera un fallo.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`, por el mismo motivo que
   * `alertsError`: que no se sepa si un participante tiene el historial de partidas
   * abierto **no ha parado ni una partida**. Las que sí se han sincronizado están
   * guardadas y la clasificación está recalculada; lo que falta es poder decir que ese
   * jugador podría tener el historial cerrado, que es un aviso para la organización, no
   * salud del sincronizador.
   *
   * Y con el texto aunque no haya fallo, porque es el único sitio donde se ve que el
   * sondeo está corriendo (y cuántos players quedaron para la siguiente pasada por el
   * tope), igual que el aviso de `YOUTUBE_API_KEY` en `streamsError`.
   */
  historyError: string | null;
  /**
   * Por qué no se pudo comprobar la pertenencia al servidor de Discord de los
   * participantes, o qué hubo que avisar aunque no fuera un fallo.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`, por el mismo motivo que
   * `alertsError`: que no se sepa si alguien sigue en el servidor de Discord **no ha
   * parado ni una partida**. Lo que falta es poder avisar a la organización de que
   * una cuenta se ha ido del servidor, que es un aviso para ella, no salud del
   * sincronizador.
   *
   * Y con el texto aunque no haya fallo, porque es el único sitio donde se ve que la
   * comprobación está corriendo, cuántos participantes quedaron para la siguiente pasada
   * por el tope, **con cuántos miembros salió la lista de miembros del servidor** —y si
   * se ha podido leer o no— y, si faltan las credenciales, que la comprobación **no se
   * está haciendo**, igual que el aviso de `YOUTUBE_API_KEY` en `streamsError`.
   */
  discordError: string | null;
  /**
   * Por qué no se pudo mandar un mensaje del bot al canal de avisos, o qué hubo que
   * avisar aunque no fuera un fallo. Cubre los **hitos de la edición** y el **informe
   * diario de clasificación**.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`, por el mismo motivo que
   * `discordError`: no haber podido avisar al canal **no ha parado ni una partida**.
   * Y con el texto aunque no haya fallo, porque es el único sitio donde se ve que sin
   * `DISCORD_BOT_TOKEN` o sin `DISCORD_ANNOUNCE_CHANNEL_ID` los avisos están apagados
   * (y que el aviso queda pendiente, no perdido).
   *
   * Ver `src/lib/edition-announcements.ts` y `src/lib/standings-report.ts`.
   */
  announceError: string | null;
  /**
   * Por qué no se pudo comprobar el estado de directo de YouTube o de Kick, si no se
   * pudo.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`, y por la misma razón que
   * `alertsError`: no saber si alguien está emitiendo **no ha parado ni una
   * partida**. Las partidas están sincronizadas, la clasificación está recalculada y
   * el cron va bien; lo único que falta es un icono. Un rastro que mezclara las dos
   * cosas diría "el torneo lleva roto desde las 10:00" por un 429 de una API de
   * terceros, que es justo la confusión que `lastSuccessAt` existe para evitar.
   *
   * Es también el sitio donde se ve que **no hay `YOUTUBE_API_KEY`**: en ese caso
   * hay texto de aviso aunque no haya fallo, y sigue sin mover el marcador.
   */
  streamsError: string | null;
  /**
   * Por qué no se pudo capturar la **evidencia de directo por partida**, si no se
   * pudo (issue 261). Igual que `streamsError`, **no** mueve `lastSuccessAt`: no
   * poder comprobar un directo no ha parado ninguna partida.
   */
  streamEvidenceError: string | null;
  /** Partidas en curso que se consideraron para muestrear la evidencia. */
  streamEvidenceChecked: number;
  /** Muestras de directo escritas en `Match.streamEvidence` en la pasada. */
  streamEvidenceSamples: number;
  /** Partidas terminadas que quedaron verificadas en la pasada. */
  streamEvidenceVerified: number;
  /** Partidas terminadas que se comprobaron y quedaron sin evidencia. */
  streamEvidenceWithout: number;
  /** Partidas excluidas por falta de directo en la pasada (issue 294). */
  streamEvidenceExcluded: number;
  /**
   * Por qué no se pudo refrescar el pool de mapas del objetivo `por-tierra-y-agua`
   * desde el homepage de AoE4World, si no se pudo.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`, igual que `streamsError`:
   * que no se haya podido refrescar el pool **no ha parado ni una partida**; el motor
   * sigue con el último pool bueno (o el de por defecto). El parseo del homepage es
   * frágil por definición, así que este campo es donde se ve que AoE4World cambió el
   * formato antes de que nadie se diera cuenta por el objetivo.
   */
  mapPoolError: string | null;
  /**
   * Por qué no se pudieron rellenar las métricas del summary de unas partidas, o qué
   * hubo que avisar aunque no fuera un fallo.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`, igual que
   * `mapPoolError`: no haber podido leer el summary de unas partidas solo deja sin
   * datos a los cinco objetivos que los usan; las partidas están sincronizadas y la
   * clasificación recalculada. Mezclarlo diría "el torneo lleva roto desde las
   * 10:00" por un 5xx del sitio de AoE4World.
   *
   * Y con el texto aunque no haya fallo, porque es el único sitio donde se ve que el
   * relleno avanza (cuántas partidas quedaron para la siguiente pasada por el
   * presupuesto), igual que el aviso de `YOUTUBE_API_KEY` en `streamsError`.
   */
  summariesError: string | null;
  /**
   * Por qué no se pudieron actualizar los objetos utilizables (crear el premio del
   * día o marcar las partidas del portador), o `null` si fue bien.
   *
   * Va en el rastro pero **no** cuenta para `lastSuccessAt`, por el mismo motivo que
   * `summariesError`: un fallo de los objetos deja la clasificación sin la exclusión
   * de ese día, pero las partidas se han sincronizado y la clasificación se ha
   * recalculado con lo que había. El paso se reintenta en la pasada siguiente.
   */
  objectsError: string | null;
  /** Páginas leídas del endpoint masivo en la pasada. */
  gamesPagesRead: number;
  /** Lotes que agotaron su presupuesto de páginas con la ventana abierta. */
  gamesBatchesIncomplete: number;
  /** Lotes que fallaron enteros (5xx, 429 agotado, red). */
  gamesBatchesFailed: number;
  /** Jugadores que quedaron encolados para el relleno. */
  gamesPlayersQueuedForBackfill: number;
  /** Errores de lote, acotados a `GAMES_BATCH_ERRORS_LIMIT`. */
  gamesBatchErrors: GamesBatchError[];
  /** `updated_since` que dejó la pasada, o `null` si no hay cursor. */
  gamesCursor: string | null;
  /** `true` si el cursor global avanzó en esta pasada. */
  gamesCursorAdvanced: boolean;
  /** `true` si esta pasada sembró el cursor (no existía). */
  gamesCursorSeeded: boolean;
  /** Jugadores a los que el relleno tocó en esta pasada. */
  backfillPlayers: number;
  /** Páginas leídas por el relleno de la ventana. */
  backfillPagesRead: number;
  /** Jugadores aprobados con la ventana todavía incompleta al terminar. */
  backfillPending: number;
  /** Aviso de la API (`filters._important_notice_`), si lo mandó. */
  apiNotice: string | null;
  /** Jugadores que no se pudieron sincronizar, con su motivo. */
  failures: SyncRunFailure[];
  /**
   * `finishedAt` de la última pasada que salió **entera**: sin jugadores fallidos,
   * sin ladder roto y sin error de puntuación. Se arrastra desde la anterior, así
   * que una racha de pasadas rotas no borra el dato de cuándo things iban bien.
   */
  lastSuccessAt: string | null;
};

/** Un jugador que la pasada no pudo sincronizar. */
export type SyncRunFailure = {
  profileId: number;
  name: string;
  status: string;
  error: string;
};

/** Un lote del masivo que falló entero, con su rango de ids. */
export type GamesBatchError = {
  /** Número de lote, 1-based, en el orden de `groupProfileIds`. */
  batch: number;
  firstProfileId: number;
  lastProfileId: number;
  error: string;
};

export const SYNC_LAST_RUN_KEY = "sync.lastRun";

function readCount(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) ? Math.max(value, 0) : 0;
}

function readText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Solo un `true` literal es `true`: un `"true"` o un `1` no lo son. */
function readFlag(value: unknown): boolean {
  return value === true;
}

/**
 * Estado del cursor global, tolerante campo a campo.
 *
 * `null` cuando faltan las dos fechas o no se pueden leer: sin ellas no hay
 * `updated_since` que usar, y el llamador lo interpreta como "no hay fila" y
 * vuelve a sembrar. Una fila vieja con solo la semilla sale con los contadores a
 * cero, que es el estado sano.
 */
export function parseGamesCursorValue(value: unknown): GamesCursorState | null {
  if (!isRecord(value)) {
    return null;
  }

  const updatedAt = readText(value["updatedAt"]);
  const seededAt = readText(value["seededAt"]);

  if (
    updatedAt === null ||
    seededAt === null ||
    Number.isNaN(Date.parse(updatedAt)) ||
    Number.isNaN(Date.parse(seededAt))
  ) {
    return null;
  }

  return {
    updatedAt,
    seededAt,
    seededFrom:
      value["seededFrom"] === "sync.lastRun.finishedAt" ? "sync.lastRun.finishedAt" : "catch-up",
    bulkIncompleteStreak: readCount(value["bulkIncompleteStreak"]),
    pendingBestCount: readCount(value["pendingBestCount"]),
    pendingBestAt: readText(value["pendingBestAt"]),
  };
}

/** Cursor global guardado, o `null` si no existe o no se puede leer. */
export async function readGamesCursor(): Promise<GamesCursorState | null> {
  const setting = await db.setting.findUnique({ where: { key: SYNC_GAMES_CURSOR_KEY } });

  return setting === null ? null : parseGamesCursorValue(setting.value);
}

/** Escribe el cursor global. Idempotente: repetir el mismo estado no cambia nada. */
export async function writeGamesCursor(
  state: GamesCursorState,
  client: SettingWriter = db,
): Promise<void> {
  const value = state as unknown as Prisma.InputJsonObject;

  await client.setting.upsert({
    where: { key: SYNC_GAMES_CURSOR_KEY },
    create: { key: SYNC_GAMES_CURSOR_KEY, value },
    update: { value },
  });
}

/**
 * Errores de lote del rastro, tolerantes y acotados.
 *
 * Un item sin los cuatro campos exigibles se descarta: un error de lote sin
 * número o sin rango no se puede ni pintar ni reconstruir.
 */
export function readGamesBatchErrors(value: unknown): GamesBatchError[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter(isRecord)
    .filter(
      (item): item is Record<string, unknown> & {
        batch: number;
        firstProfileId: number;
        lastProfileId: number;
        error: string;
      } =>
        typeof item["batch"] === "number" &&
        typeof item["firstProfileId"] === "number" &&
        typeof item["lastProfileId"] === "number" &&
        typeof item["error"] === "string",
    )
    .map((item) => ({
      batch: item.batch,
      firstProfileId: item.firstProfileId,
      lastProfileId: item.lastProfileId,
      error: item.error,
    }))
    .slice(0, GAMES_BATCH_ERRORS_LIMIT);
}

function readFailures(value: unknown): SyncRunFailure[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter(isRecord)
    .filter(
      (item): item is SyncRunFailure =>
        typeof item["profileId"] === "number" && typeof item["error"] === "string",
    )
    .map((item) => ({
      profileId: item["profileId"],
      name: typeof item["name"] === "string" ? item["name"] : `#${item["profileId"]}`,
      status: typeof item["status"] === "string" ? item["status"] : "failed",
      error: item["error"],
    }))
    .slice(0, SYNC_FAILURES_LIMIT);
}

export function readSyncRunTraceValue(value: unknown): SyncRunTrace | null {
  if (!isRecord(value)) {
    return null;
  }

  const startedAt = readText(value["startedAt"]);
  const finishedAt = readText(value["finishedAt"]);

  // Sin esas dos no hay nada que decir: el rastro sirve para saber *cuándo* pasó.
  if (startedAt === null || finishedAt === null) {
    return null;
  }

  return {
    startedAt,
    finishedAt,
    durationMs: readCount(value["durationMs"]),
    playersTotal: readCount(value["playersTotal"]),
    playersOk: readCount(value["playersOk"]),
    playersFailed: readCount(value["playersFailed"]),
    playersCancelled: readCount(value["playersCancelled"]),
    newMatches: readCount(value["newMatches"]),
    updatedMatches: readCount(value["updatedMatches"]),
    resolvedByRefetch: readCount(value["resolvedByRefetch"]),
    abandonedMatches: readCount(value["abandonedMatches"]),
    skippedGames: readCount(value["skippedGames"]),
    liveMatches: readCount(value["liveMatches"]),
    apiRequests: readCount(value["apiRequests"]),
    apiRetries: readCount(value["apiRetries"]),
    rateLimitResponses: readCount(value["rateLimitResponses"]),
    rateLimitPausesMs: readCount(value["rateLimitPausesMs"]),
    ladderError: readText(value["ladderError"]),
    scoringError: readText(value["scoringError"]),
    scoringSkipped: readFlag(value["scoringSkipped"]),
    alertsError: readText(value["alertsError"]),
    historyError: readText(value["historyError"]),
    discordError: readText(value["discordError"]),
    announceError: readText(value["announceError"]),
    streamsError: readText(value["streamsError"]),
    streamEvidenceError: readText(value["streamEvidenceError"]),
    streamEvidenceChecked: readCount(value["streamEvidenceChecked"]),
    streamEvidenceSamples: readCount(value["streamEvidenceSamples"]),
    streamEvidenceVerified: readCount(value["streamEvidenceVerified"]),
    streamEvidenceWithout: readCount(value["streamEvidenceWithout"]),
    streamEvidenceExcluded: readCount(value["streamEvidenceExcluded"]),
    mapPoolError: readText(value["mapPoolError"]),
    summariesError: readText(value["summariesError"]),
    objectsError: readText(value["objectsError"]),
    gamesPagesRead: readCount(value["gamesPagesRead"]),
    gamesBatchesIncomplete: readCount(value["gamesBatchesIncomplete"]),
    gamesBatchesFailed: readCount(value["gamesBatchesFailed"]),
    gamesPlayersQueuedForBackfill: readCount(value["gamesPlayersQueuedForBackfill"]),
    gamesBatchErrors: readGamesBatchErrors(value["gamesBatchErrors"]),
    gamesCursor: readText(value["gamesCursor"]),
    gamesCursorAdvanced: readFlag(value["gamesCursorAdvanced"]),
    gamesCursorSeeded: readFlag(value["gamesCursorSeeded"]),
    backfillPlayers: readCount(value["backfillPlayers"]),
    backfillPagesRead: readCount(value["backfillPagesRead"]),
    backfillPending: readCount(value["backfillPending"]),
    apiNotice: readText(value["apiNotice"]),
    failures: readFailures(value["failures"]),
    lastSuccessAt: readText(value["lastSuccessAt"]),
  };
}

export async function readSyncRunTrace(): Promise<SyncRunTrace | null> {
  const setting = await db.setting.findUnique({ where: { key: SYNC_LAST_RUN_KEY } });

  return setting === null ? null : readSyncRunTraceValue(setting.value);
}

/* -------------------------------------------------------------------------- */
/* Estado de directo (YouTube/Kick)                                            */
/* -------------------------------------------------------------------------- */

/**
 * Cuándo se comprobó por última vez el estado de directo.
 *
 * No es un rastro de diagnóstico como `sync.lastRun`: es la memoria que separa la
 * cadencia del sync (1-3 min) de la de las plataformas de vídeo. YouTube cobra la
 * cuota por llamada y repetir las comprobaciones en cada pasada agotaría el fondo
 * diario; con esta marca el paso se ejecuta como mucho cada
 * `STREAMS_MIN_INTERVAL_MINUTES` (ver `src/lib/streams/cadence.ts`).
 */
export const STREAMS_LAST_RUN_KEY = "streams.lastRun";

/**
 * La última comprobación de directo, o `null` si no hay o no se entiende.
 *
 * Un valor ilegible se trata como "nunca": la comprobación se repite y la marca se
 * reescribe. Es lo que evita que un documento roto deje los directos congelados.
 */
export async function readStreamsLastRun(): Promise<Date | null> {
  try {
    const setting = await db.setting.findUnique({ where: { key: STREAMS_LAST_RUN_KEY } });

    if (setting === null || typeof setting.value !== "string") {
      return null;
    }

    const at = new Date(setting.value);

    return Number.isFinite(at.getTime()) ? at : null;
  } catch (error) {
    logDatabaseFailure("settings/streams.lastRun", error);

    return null;
  }
}

/**
 * Deja constancia de la comprobación de directo que acaba de terminar.
 *
 * **Nunca lanza**: un fallo al guardar la marca solo hace que la comprobación se
 * repita en la siguiente pasada; no puede tumbar un sync que ya ha hecho su trabajo.
 */
export async function writeStreamsLastRun(
  now: Date,
  client: SettingWriter = db,
): Promise<void> {
  try {
    await client.setting.upsert({
      where: { key: STREAMS_LAST_RUN_KEY },
      create: { key: STREAMS_LAST_RUN_KEY, value: now.toISOString() },
      update: { value: now.toISOString() },
    });
  } catch (error) {
    logDatabaseFailure("settings/streams.lastRun/escribir", error);
  }
}

/**
 * Escribe el rastro de la pasada que acaba de terminar.
 *
 * **Nunca lanza.** Escribir el rastro no puede tumbar la sincronización: sería
 * absurdo que un fallo al guardar el diagnóstico dejara el torneo sin
 * sincronizar. Quien llama lo envuelve igualmente, pero la garantía está aquí
 * porque este módulo es el que conoce el tipo.
 *
 * `previous` solo se usa para arrastrar `lastSuccessAt`: si esta pasada sale bien,
 * el marcador se actualiza a su `finishedAt`; si sale mal, se conserva el de la
 * última vez que salió bien, que es justo el dato que dice cuánto lleva roto.
 */
export async function writeSyncRunTrace(
  trace: Omit<SyncRunTrace, "lastSuccessAt">,
  previous: SyncRunTrace | null = null,
): Promise<void> {
  const salioBien =
    trace.playersFailed === 0 &&
    trace.playersCancelled === 0 &&
    trace.ladderError === null &&
    trace.scoringError === null;
  // `alertsError` no se mira aquí a propósito: el marcador de "cuándo funcionó por
  // última vez" responde a «¿desde cuándo está roto el sincronizador?», y un fallo
  // del motor de alertas no ha parado ni una partida. Meterlo haría que el panel
  // dijera que el torneo lleva horas roto cuando lo que se ha caído es un informe.
  // Lo mismo con `streamsError`: no saber si un canal está emitiendo tampoco para
  // nada del torneo, y con `historyError`: no saber si un participante tiene el
  // historial de partidas abierto tampoco. Y con `discordError`: no saber si la cuenta
  // de alguien sigue en el servidor de Discord tampoco, y además la falta de
  // `DISCORD_BOT_TOKEN` o `DISCORD_GUILD_ID` es permanente, así que si contara un
  // torneo entero con la comprobación apagada se publicaría como sincronizador roto.
  // Y con `mapPoolError`: no poder refrescar el pool solo deja el objetivo con el
  // último valor bueno, y el formato del homepage puede cambiar cualquier día sin
  // que eso sea un fallo del sincronizador. Y con `summariesError`: no poder leer el
  // summary de unas partidas solo deja sin datos a los objetivos que lo usan, y el
  // sitio de AoE4World puede devolver 404 o 5xx cualquier día sin que eso signifique
  // que el torneo esté roto. Y con `announceError`: no poder avisar del
  // comienzo o el final del torneo en Discord tampoco ha parado nada, y la falta de
  // `DISCORD_ANNOUNCE_CHANNEL_ID` es tan permanente como la de `DISCORD_BOT_TOKEN`, así
  // que si contara, una edición entera sin canal se publicaría como sincronizador roto.
  // Y con `objectsError`: no crear el premio del día o no marcar sus partidas deja
  // la clasificación sin una desventaja, pero no ha parado ninguna partida; el paso
  // se reintenta en la pasada siguiente.

  const value = {
    ...trace,
    failures: trace.failures.slice(0, SYNC_FAILURES_LIMIT),
    gamesBatchErrors: trace.gamesBatchErrors.slice(0, GAMES_BATCH_ERRORS_LIMIT),
    lastSuccessAt: salioBien ? trace.finishedAt : (previous?.lastSuccessAt ?? null),
  } as Prisma.InputJsonObject;

  await db.setting.upsert({
    where: { key: SYNC_LAST_RUN_KEY },
    create: { key: SYNC_LAST_RUN_KEY, value },
    update: { value },
  });
}

/**
 * ¿La última pasada es tan vieja que ya no cuenta como «al día»?
 *
 * `null` cuando no hay rastro ninguno, que es un caso aparte: no es una pasada
 * vieja, es que nunca se ha escrito una, y quien llama lo dice con sus palabras.
 */
export function isSyncTraceStale(trace: SyncRunTrace | null, now: Date = new Date()): boolean {
  if (trace === null) {
    return false;
  }

  const finished = Date.parse(trace.finishedAt);

  if (Number.isNaN(finished)) {
    return true;
  }

  return now.getTime() - finished > SYNC_STALE_MINUTES * 60_000;
}

/* -------------------------------------------------------------------------- */
/* Plazo de inscripción                                                        */
/* -------------------------------------------------------------------------- */

/**
 * El estado efectivo del plazo de inscripción ahora mismo.
 *
 * Lee las **dos** claves de una sola consulta (`findMany` por `key in`) y deja
 * que `resolveRegistrationState()` decida: abiertas ⇔ interruptor encendido **y**
 * (sin fecha o `now < closesAt`). Es el único sitio donde se combinan, para que
 * la acción pública, el alta de admin, el formulario y el bot no tengan cada uno
 * su idea de "abierta o cerrada".
 *
 * Se usa `findMany` y no dos `findUnique` para no pagar dos viajes a la base por
 * un dato que se lee en cada envío; con la tabla `Setting` (unas pocas filas) el
 * `in` sobre la pk sale igual de barato.
 *
 * Un **fallo de la base sí se propaga**, como en `readCountries()`: "no hay nada
 * publicado" tiene su valor por defecto y "no se ha podido leer" no, y quien
 * comprueba un envío tiene que poder distinguir la segunda para no validar contra
 * un estado inventado.
 */
export async function readRegistrationState(): Promise<RegistrationState> {
  const settings = await db.setting.findMany({
    where: { key: { in: [REGISTRATION_OPEN_KEY, REGISTRATION_CLOSES_AT_KEY] } },
    select: { key: true, value: true },
  });

  const byKey = new Map(settings.map((setting) => [setting.key, setting.value]));

  return resolveRegistrationState({
    open: parseRegistrationOpen(byKey.get(REGISTRATION_OPEN_KEY)),
    closesAt: parseRegistrationClosesAt(byKey.get(REGISTRATION_CLOSES_AT_KEY)),
    now: new Date(),
  });
}

/**
 * ¿Se puede inscribir ahora mismo?
 *
 * Es el estado efectivo, no el interruptor: con la fecha de cierre pasada
 * devuelve `false` aunque el interruptor siga encendido. Lo llaman los sitios que
 * solo necesitan el sí o el no —el formulario público, el alta de admin y las
 * páginas que pintan el aviso—; quien tenga que decir **por qué** está cerrado
 * (para elegir el texto al rechazar) usa `readRegistrationState()`.
 *
 * Aplica el parser puro de `src/lib/registration-open.ts`, que cae al valor por
 * defecto (cerrada) cuando la clave no existe o el valor no es un booleano. Un
 * **fallo de la base sí se propaga**, como en `readRegistrationState()`.
 */
export async function readRegistrationOpen(): Promise<boolean> {
  return (await readRegistrationState()).open;
}

/**
 * Publica el interruptor manual del plazo. La usa el interruptor del panel.
 *
 * El `upsert` la hace idempotente: repetir el mismo valor no cambia nada salvo
 * `Setting.updatedAt`.
 *
 * Acepta el cliente porque la acción la llama **dentro** de la transacción que
 * escribe su rastro: el cambio de plazo y la fila de `AdminAction` (`CONFIG_CHANGED`)
 * se confirman juntos, y no puede quedar un cambio sin su línea en el historial.
 */
export async function writeRegistrationOpen(
  open: boolean,
  client: SettingWriter = db,
): Promise<void> {
  await client.setting.upsert({
    where: { key: REGISTRATION_OPEN_KEY },
    create: { key: REGISTRATION_OPEN_KEY, value: open },
    update: { value: open },
  });
}

/**
 * Publica la **fecha de cierre** de las inscripciones, o la quita.
 *
 * `closesAt` es un instante ISO-8601 UTC ya normalizado por
 * `normalizeRegistrationClosesAt()`, o `null` para dejar el plazo sin fecha.
 *
 * **Quitar la fecha borra la fila**, no la deja a `null`: una clave ausente y una
 * clave con un valor que no se entiende son lo mismo para el parser, y borrar es
 * lo que hace idempotente "quitar la fecha" sobre una fila que quizá no existía.
 *
 * Acepta el cliente porque la acción la llama **dentro** de la transacción de su
 * rastro, igual que `writeRegistrationOpen()`.
 */
export async function writeRegistrationClosesAt(
  closesAt: string | null,
  client: SettingWriter = db,
): Promise<void> {
  if (closesAt === null) {
    await client.setting.deleteMany({ where: { key: REGISTRATION_CLOSES_AT_KEY } });

    return;
  }

  await client.setting.upsert({
    where: { key: REGISTRATION_CLOSES_AT_KEY },
    create: { key: REGISTRATION_CLOSES_AT_KEY, value: closesAt },
    update: { value: closesAt },
  });
}

/* -------------------------------------------------------------------------- */
/* Campaña de donaciones                                                       */
/* -------------------------------------------------------------------------- */

/**
 * La campaña de donaciones publicada, o la de por defecto si no hay nada legible.
 *
 * Aplica el parser puro de `src/lib/donations.ts`, que cae al valor por defecto
 * (apagada, sin URL) cuando la clave no existe o su valor no tiene la forma
 * esperada. Un **fallo de la base sí se propaga**, como en `readRegistrationOpen()`:
 * "no hay campaña publicada" tiene su valor por defecto y "no se ha podido leer" no,
 * y quien pinta el banner tiene que poder distinguir la segunda.
 */
export async function readMatcherinoDonations(): Promise<MatcherinoDonations> {
  const setting = await db.setting.findUnique({ where: { key: MATCHERINO_DONATIONS_KEY } });

  return parseMatcherinoDonations(setting?.value);
}

/**
 * Publica la campaña de donaciones. La usa el formulario del panel.
 *
 * El `upsert` la hace idempotente: repetir el mismo valor no cambia nada salvo
 * `Setting.updatedAt`. Se escribe el objeto entero (activación y URL juntos) porque
 * el formulario del panel es una foto completa de la campaña, igual que la edición
 * de un jugador.
 *
 * Acepta el cliente porque la acción la llama **dentro** de la transacción que
 * escribe su rastro: la campaña y la fila de `AdminAction` (`CONFIG_CHANGED`) se
 * confirman juntas, y no puede quedar un cambio sin su línea en el historial.
 */
export async function writeMatcherinoDonations(
  value: MatcherinoDonations,
  client: SettingWriter = db,
): Promise<void> {
  await client.setting.upsert({
    where: { key: MATCHERINO_DONATIONS_KEY },
    create: { key: MATCHERINO_DONATIONS_KEY, value },
    update: { value },
  });
}
