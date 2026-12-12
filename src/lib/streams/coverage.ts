/**
 * Cobertura de directo **dentro de una partida** (issue 294).
 *
 * Módulo **puro**: sin `server-only`, sin base de datos, sin red y sin reloj
 * propio, igual que `evidence.ts`. Recibe las muestras que la captura ya
 * recogió y mantiene un acumulador por intervalos: cuánto tiempo de la partida
 * estuvo sin ninguna plataforma en directo.
 *
 * ## Por qué un acumulador y no un cálculo sobre `samples`
 *
 * El array de muestras se acota a 24 y perdería el cálculo en partidas largas.
 * Por eso `coverage` se acumula lote a lote en `Match.streamEvidence` y al
 * terminar la partida solo hay que cerrarlo y comparar con el margen.
 *
 * ## La regla
 *
 * Con `streamingRequired` activo, una partida terminada de un aprobado **con
 * canal** deja de ser clasificatoria si el canal estuvo sin emitir dentro de
 * la partida más tiempo que el margen, si no hubo ninguna muestra en
 * directo, o si nunca hubo **señal de Age of Empires IV**. Sin muestras no se
 * decide nada (`null`): no se puede afirmar nada de una partida que no se
 * miró. "Online" es cualquier plataforma con `live: true`, sin exigir
 * categoría, porque la cobertura mide minutos sin emisión; la señal del juego
 * se exige aparte con `streamEvidenceFailsGameSignal()`, que en Twitch y Kick
 * pide la categoría y en YouTube se conforma con estar en directo (su título es
 * una señal débil y la revisión real es el VOD).
 */

import type { StreamCoverage, StreamEvidencePlatform, StreamEvidenceSample } from "./evidence";

export type StreamCoverageInput = {
  /** `Match.startedAt`. */
  startedAt: Date;
  /** `Match.finishedAt`; `null` = todavía en curso. */
  finishedAt: Date | null;
  /** Margen ya en milisegundos. */
  marginMs: number;
};

const PLATFORMS: readonly StreamEvidencePlatform[] = ["twitch", "youtube", "kick"];

/** Una cobertura vacía, con el cursor en el inicio de la partida. */
export function emptyStreamCoverage(startedAt: Date): StreamCoverage {
  return {
    cursor: startedAt.toISOString(),
    uncoveredMs: 0,
    longestGapMs: 0,
    live: { twitch: false, youtube: false, kick: false },
    sawLive: false,
    sawGameSignal: false,
    samples: 0,
  };
}

function clone(coverage: StreamCoverage): StreamCoverage {
  return { ...coverage, live: { ...coverage.live } };
}

function isOnline(coverage: StreamCoverage): boolean {
  return PLATFORMS.some((platform) => coverage.live[platform]);
}

/** Suma un tramo descubierto y actualiza el hueco continuo más largo. */
function uncover(coverage: StreamCoverage, fromMs: number, toMs: number): void {
  const delta = toMs - fromMs;

  if (delta <= 0) {
    return;
  }

  coverage.uncoveredMs += delta;
  coverage.longestGapMs = Math.max(coverage.longestGapMs, delta);
}

/**
 * Avanza la cobertura con un **lote de muestras del mismo instante**.
 *
 * Una pasada muestrea Twitch, YouTube y Kick con el mismo `at`, y el orden en
 * que se escriben no puede cambiar el resultado: si Twitch sale apagado y
 * YouTube ya estaba en directo, el tramo no es un hueco. Por eso el lote se
 * procesa **atómicamente**: primero se calcula la unión resultante y el
 * `startedAt` más temprano de las muestras en directo, y solo después se
 * suma el tramo descubierto.
 *
 * Cada grupo de muestras con el mismo instante cierra el tramo `[cursor, at)`
 * con el estado **anterior** (la unión de las plataformas conocidas). La
 * primera muestra es la única que mira hacia atrás, y solo cuando la
 * plataforma declara cuándo empezó la sesión (`startedAt` válido y no
 * posterior a la muestra): el tramo cubierto empieza en
 * `max(startedAt, inicio de la partida)`. En cualquier transición, si la
 * unión estaba sin directo y una muestra en directo declara un `startedAt`
 * dentro del tramo, el tiempo descubierto termina ahí y no en `at`: el
 * streamer llevaba emitiendo desde antes de que se le muestreara.
 *
 * Una muestra repetida o anterior al cursor no rompe ni suma: en el mismo
 * instante solo se actualiza el estado de su plataforma, sin mover el cursor
 * ni el tiempo descubierto.
 *
 * Las muestras pueden llegar desordenadas; se ordenan por `at` (estable) antes
 * de agrupar, para que el acumulador no dependa del orden de las plataformas.
 */
export function advanceStreamCoverageBatch(
  coverage: StreamCoverage | null,
  samples: readonly StreamEvidenceSample[],
  startedAt: Date,
): StreamCoverage {
  const next = coverage === null ? emptyStreamCoverage(startedAt) : clone(coverage);
  const matchStartMs = startedAt.getTime();

  if (!Number.isFinite(matchStartMs) || samples.length === 0) {
    return next;
  }

  // Orden estable por instante: dos muestras del mismo `at` conservan su orden
  // de llegada, que es el que decide el último estado de cada plataforma.
  const ordered = samples
    .map((sample, index) => ({ sample, index, atMs: Date.parse(sample.at) }))
    .filter((entry) => !Number.isNaN(entry.atMs))
    .sort((a, b) => a.atMs - b.atMs || a.index - b.index);

  for (let i = 0; i < ordered.length; ) {
    const atMs = ordered[i].atMs;
    const group: StreamEvidenceSample[] = [];

    while (i < ordered.length && ordered[i].atMs === atMs) {
      group.push(ordered[i].sample);
      i += 1;
    }

    // El estado de cada plataforma dentro del grupo: gana su última muestra.
    const groupLive = new Map<StreamEvidencePlatform, boolean>();

    for (const sample of group) {
      groupLive.set(sample.platform, sample.live);
    }

    const anyLive = group.some((sample) => sample.live);
    const gameSignal = group.some(isGameSignalSample);

    if (next.samples === 0) {
      // Primera muestra: el tramo anterior solo se cubre si una muestra en
      // directo declara desde cuándo emite.
      const declared = earliestSessionStart(group, Number.NEGATIVE_INFINITY, atMs);

      if (anyLive && declared !== null) {
        uncover(next, matchStartMs, Math.max(declared, matchStartMs));
      } else {
        uncover(next, matchStartMs, atMs);
      }

      applyGroupState(next, groupLive, anyLive, gameSignal);
      next.samples += group.length;
      next.cursor = new Date(Math.max(atMs, matchStartMs)).toISOString();

      continue;
    }

    const cursorMs = Date.parse(next.cursor);

    if (atMs < cursorMs) {
      continue;
    }

    if (atMs === cursorMs) {
      applyGroupState(next, groupLive, anyLive, gameSignal);

      continue;
    }

    if (!isOnline(next)) {
      // El tramo descubierto termina en el `startedAt` declarado si lo hay:
      // la unión estaba apagada, pero una plataforma llevaba emitiendo desde
      // antes de la muestra.
      const declared = earliestSessionStart(group, cursorMs, atMs);

      uncover(next, cursorMs, declared === null ? atMs : Math.max(declared, cursorMs));
    }

    applyGroupState(next, groupLive, anyLive, gameSignal);
    next.samples += group.length;
    next.cursor = new Date(atMs).toISOString();
  }

  return next;
}

/**
 * Avanza la cobertura con **una** muestra nueva.
 *
 * Es `advanceStreamCoverageBatch()` con un solo elemento, y se mantiene para
 * los llamantes que no trabajan por lotes y para los tests del caso simple.
 */
export function advanceStreamCoverage(
  coverage: StreamCoverage | null,
  sample: StreamEvidenceSample,
  startedAt: Date,
): StreamCoverage {
  return advanceStreamCoverageBatch(coverage, [sample], startedAt);
}

/** Aplica al acumulador el estado resultante de un lote del mismo instante. */
function applyGroupState(
  coverage: StreamCoverage,
  groupLive: Map<StreamEvidencePlatform, boolean>,
  anyLive: boolean,
  gameSignal: boolean,
): void {
  for (const [platform, live] of groupLive) {
    coverage.live[platform] = live;
  }

  coverage.sawLive = coverage.sawLive || anyLive;
  coverage.sawGameSignal = (coverage.sawGameSignal ?? false) || gameSignal;
}

/**
 * ¿Esta muestra aporta señal del juego? `live_aoe4` en cualquier plataforma, o
 * un directo de YouTube, donde el título es una señal débil y basta con estar
 * emitiendo. Se acumula en `StreamCoverage.sawGameSignal` para que el recorte
 * del array de muestras no la pierda.
 */
function isGameSignalSample(sample: StreamEvidenceSample): boolean {
  return sample.status === "live_aoe4" || (sample.platform === "youtube" && sample.live);
}

/**
 * El `startedAt` más temprano de las muestras **en directo** del grupo que cae
 * dentro de `(afterMs, atMs]`; `null` si ninguna lo declara.
 *
 * Es lo que convierte una muestra tomada más tarde en la prueba de que el canal
 * ya emitía antes, y solo dentro del tramo que se está cerrando: un
 * `startedAt` anterior al cursor no puede reabrir tiempo ya contabilizado.
 */
function earliestSessionStart(
  group: readonly StreamEvidenceSample[],
  afterMs: number,
  atMs: number,
): number | null {
  let earliest: number | null = null;

  for (const sample of group) {
    if (!sample.live || typeof sample.startedAt !== "string") {
      continue;
    }

    const sessionStart = Date.parse(sample.startedAt);

    if (
      Number.isFinite(sessionStart) &&
      sessionStart > afterMs &&
      sessionStart <= atMs &&
      (earliest === null || sessionStart < earliest)
    ) {
      earliest = sessionStart;
    }
  }

  return earliest;
}

/**
 * Cierra la cobertura al terminar la partida: el tramo `[cursor, finishedAt)`
 * cuenta con el último estado conocido.
 *
 * Si se pasa `startedAt`, el total se acota a la duración de la partida. Es la red
 * de seguridad para una muestra que llegó después de `finishedAt` mientras la fila
 * seguía en curso: ese tiempo es posterior a la partida y no puede decidir la
 * exclusión.
 */
export function closeStreamCoverage(
  coverage: StreamCoverage,
  finishedAt: Date,
  startedAt?: Date,
): StreamCoverage {
  const next = clone(coverage);
  const finishedMs = finishedAt.getTime();
  const cursorMs = Date.parse(next.cursor);

  if (Number.isFinite(finishedMs) && !Number.isNaN(cursorMs) && finishedMs > cursorMs) {
    if (!isOnline(next)) {
      uncover(next, cursorMs, finishedMs);
    }

    next.cursor = finishedAt.toISOString();
  }

  const durationMs =
    startedAt === undefined ? Number.NaN : finishedMs - startedAt.getTime();

  if (Number.isFinite(durationMs) && durationMs >= 0) {
    next.uncoveredMs = Math.min(next.uncoveredMs, durationMs);
    next.longestGapMs = Math.min(next.longestGapMs, durationMs);
  }

  return next;
}

/**
 * ¿Las muestras demuestran que el canal **no estaba con el juego** del torneo?
 *
 * Es la segunda mitad de la regla de la issue 294, y se decide sobre las
 * muestras guardadas. La resolución usa primero `StreamCoverage.sawGameSignal`,
 * que no sufre el recorte del array; esta función es el respaldo para
 * coberturas antiguas o ilegibles. Una partida con muestras se excluye si
 * **nunca** hubo señal válida:
 *
 * - `live_aoe4` en cualquier plataforma: en Twitch y Kick es la categoría; en
 *   YouTube, el título.
 * - Una muestra **en directo de YouTube**, aunque su título no mencione el
 *   juego: YouTube no publica categoría y su título es una señal débil; estar
 *   emitiendo ya no se puede contradecir con nada mejor. Twitch y Kick, en
 *   cambio, sí publican la categoría, así que un directo en otro juego no
 *   cuenta aunque el canal estuviera encendido todo el rato.
 *
 * Sin muestras devuelve `false` (no decide): no se puede afirmar nada de lo
 * que no se miró.
 */
export function streamEvidenceFailsGameSignal(
  samples: readonly StreamEvidenceSample[],
): boolean {
  if (samples.length === 0) {
    return false;
  }

  return !samples.some(
    (sample) =>
      sample.status === "live_aoe4" || (sample.platform === "youtube" && sample.live),
  );
}

/**
 * ¿Excluye la cobertura esta partida?
 *
 * `null` = no se puede decidir (sin muestras, partida en curso o ventana
 * rota); `true` = excluir; `false` = cuenta.
 */
export function streamCoverageExcludes(
  coverage: StreamCoverage | null,
  input: StreamCoverageInput,
): boolean | null {
  if (input.finishedAt === null || coverage === null || coverage.samples === 0) {
    return null;
  }

  const startedMs = input.startedAt.getTime();
  const finishedMs = input.finishedAt.getTime();

  if (
    !Number.isFinite(startedMs) ||
    !Number.isFinite(finishedMs) ||
    !Number.isFinite(input.marginMs) ||
    finishedMs <= startedMs
  ) {
    return null;
  }

  if (!coverage.sawLive) {
    return true;
  }

  // Nunca más que la partida: una muestra posterior al final puede haber sumado
  // tiempo de fuera, y el margen se compara con lo que pasó dentro.
  const uncoveredMs = Math.min(coverage.uncoveredMs, finishedMs - startedMs);

  return uncoveredMs > input.marginMs;
}
