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
 * Por eso `coverage` se acumula muestra a muestra en `Match.streamEvidence`
 * y al terminar la partida solo hay que cerrarlo y comparar con el margen.
 *
 * ## La regla
 *
 * Con `streamingRequired` activo, una partida terminada de un aprobado **con
 * canal** deja de ser clasificatoria si el canal estuvo sin emitir dentro de
 * la partida más tiempo que el margen, o si no hubo ninguna muestra en
 * directo. Sin muestras no se decide nada (`null`): no se puede afirmar nada
 * de una partida que no se miró. "Online" es cualquier plataforma con
 * `live: true`, **sin exigir categoría**: la categoría de AoE4 sigue siendo
 * la señal de `streamVerified`, no la de esta cobertura.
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
 * Avanza la cobertura con una muestra nueva.
 *
 * Cada muestra cierra el tramo `[cursor, at)` con el estado **anterior** (la
 * unión de las plataformas conocidas). La primera muestra es la única que
 * mira hacia atrás, y solo cuando la plataforma declara cuándo empezó la
 * sesión (`startedAt` válido y no posterior a la muestra): el tramo cubierto
 * empieza en `max(startedAt, inicio de la partida)`. Twitch y YouTube lo
 * publican; Kick, cuando lo trae. Sin esa declaración, lo anterior a la
 * primera muestra cuenta como descubierto.
 *
 * Una muestra repetida o anterior al cursor no rompe ni suma: en el mismo
 * instante solo se actualiza el estado de su plataforma (en una pasada se
 * muestrea Twitch, YouTube y Kick con el mismo `at`), sin mover el cursor ni
 * el tiempo descubierto.
 */
export function advanceStreamCoverage(
  coverage: StreamCoverage | null,
  sample: StreamEvidenceSample,
  startedAt: Date,
): StreamCoverage {
  const next = clone(coverage ?? emptyStreamCoverage(startedAt));
  const matchStartMs = startedAt.getTime();
  const atMs = Date.parse(sample.at);

  if (!Number.isFinite(matchStartMs) || Number.isNaN(atMs)) {
    return next;
  }

  const cursorMs = Date.parse(next.cursor);

  if (next.samples === 0) {
    if (sample.live) {
      const sessionStart =
        typeof sample.startedAt === "string" ? Date.parse(sample.startedAt) : Number.NaN;

      if (Number.isFinite(sessionStart) && sessionStart <= atMs) {
        uncover(next, matchStartMs, Math.max(sessionStart, matchStartMs));
      } else {
        uncover(next, matchStartMs, atMs);
      }

      next.sawLive = true;
    } else {
      uncover(next, matchStartMs, atMs);
    }

    next.live[sample.platform] = sample.live;
    next.samples += 1;
    next.cursor = new Date(Math.max(atMs, matchStartMs)).toISOString();

    return next;
  }

  if (atMs < cursorMs) {
    return next;
  }

  if (atMs === cursorMs) {
    next.live[sample.platform] = sample.live;
    next.sawLive = next.sawLive || sample.live;

    return next;
  }

  if (!isOnline(next)) {
    uncover(next, cursorMs, atMs);
  }

  next.live[sample.platform] = sample.live;
  next.sawLive = next.sawLive || sample.live;
  next.samples += 1;
  next.cursor = new Date(atMs).toISOString();

  return next;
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
