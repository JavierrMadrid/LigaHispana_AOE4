import { describe, expect, it } from "vitest";

import {
  advanceStreamCoverage,
  advanceStreamCoverageBatch,
  closeStreamCoverage,
  emptyStreamCoverage,
  streamCoverageExcludes,
  streamEvidenceFailsGameSignal,
  type StreamCoverageInput,
} from "@/lib/streams/coverage";
import { readMatchStreamEvidence, type StreamCoverage, type StreamEvidenceSample } from "@/lib/streams/evidence";

const START = new Date("2026-10-05T18:00:00.000Z");

function at(minutesFromStart: number): string {
  return new Date(START.getTime() + minutesFromStart * 60_000).toISOString();
}

function sample(
  minutesFromStart: number,
  live: boolean,
  platform: StreamEvidenceSample["platform"] = "twitch",
  startedAt?: string | null,
): StreamEvidenceSample {
  return {
    at: at(minutesFromStart),
    platform,
    live,
    gameName: live ? "Age of Empires IV" : null,
    title: null,
    startedAt: startedAt ?? null,
    status: live ? "live_aoe4" : "offline",
  };
}

function finishedAfter(minutes: number): StreamCoverageInput {
  return {
    startedAt: START,
    finishedAt: new Date(START.getTime() + minutes * 60_000),
    marginMs: 10 * 60_000,
  };
}

/** Pasa las muestras por el acumulador, como hace la captura. */
function accumulated(
  samples: readonly StreamEvidenceSample[],
): StreamCoverage {
  let coverage: StreamCoverage | null = null;

  for (const item of samples) {
    coverage = advanceStreamCoverage(coverage, item, START);
  }

  return coverage ?? emptyStreamCoverage(START);
}

describe("emptyStreamCoverage", () => {
  it("empieza con el cursor en el inicio, sin muestras y sin directo", () => {
    const coverage = emptyStreamCoverage(START);

    expect(coverage.samples).toBe(0);
    expect(coverage.sawLive).toBe(false);
    expect(coverage.sawGameSignal).toBe(false);
    expect(coverage.uncoveredMs).toBe(0);
    expect(coverage.cursor).toBe(START.toISOString());
  });
});

describe("advanceStreamCoverage + streamCoverageExcludes", () => {
  it("directo desde antes del inicio hasta el final cuenta", () => {
    const coverage = closeStreamCoverage(
      accumulated([sample(-5, true, "twitch", at(-60)), sample(25, true)]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(0);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(false);
  });

  it("el primer directo 12 minutos después del inicio excluye con margen de 10", () => {
    // Primera muestra en directo sin `startedAt`: lo anterior se cuenta como
    // descubierto, porque la plataforma no declara cuándo empezó la sesión.
    const coverage = closeStreamCoverage(
      accumulated([sample(12, true)]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(12 * 60_000);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(true);
  });

  it("el `startedAt` de la sesión declarado antes del inicio cubre el arranque", () => {
    const coverage = closeStreamCoverage(
      accumulated([sample(12, true, "twitch", at(-1))]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(0);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(false);
  });

  it("una caída de 3 minutos entre dos directos cuenta", () => {
    const coverage = closeStreamCoverage(
      accumulated([
        sample(0, true, "twitch", at(0)),
        sample(10, false),
        sample(13, true),
        sample(28, true),
      ]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(3 * 60_000);
    expect(coverage.longestGapMs).toBe(3 * 60_000);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(false);
  });

  it("una caída de 30 minutos entre dos directos excluye", () => {
    const coverage = closeStreamCoverage(
      accumulated([
        sample(0, true, "twitch", at(0)),
        sample(5, false),
        sample(35, true),
      ]),
      new Date(at(40)),
    );

    expect(coverage.uncoveredMs).toBe(30 * 60_000);
    expect(streamCoverageExcludes(coverage, finishedAfter(40))).toBe(true);
  });

  it("dos caídas de 6 minutos suman y excluyen: manda el tiempo total, no el hueco mayor", () => {
    const coverage = closeStreamCoverage(
      accumulated([
        sample(0, true, "twitch", at(0)),
        sample(5, false),
        sample(11, true),
        sample(15, false),
        sample(21, true),
        sample(28, true),
      ]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(12 * 60_000);
    expect(coverage.longestGapMs).toBe(6 * 60_000);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(true);
  });

  it("un hueco exactamente igual al margen no excluye (la regla es «más que el margen»)", () => {
    const coverage = closeStreamCoverage(
      accumulated([sample(0, true, "twitch", at(0)), sample(10, false), sample(20, true)]),
      new Date(at(25)),
    );

    expect(coverage.uncoveredMs).toBe(10 * 60_000);
    expect(streamCoverageExcludes(coverage, finishedAfter(25))).toBe(false);
  });

  it("solo muestras offline excluyen", () => {
    const coverage = closeStreamCoverage(
      accumulated([sample(5, false), sample(15, false)]),
      new Date(at(20)),
    );

    expect(coverage.sawLive).toBe(false);
    expect(streamCoverageExcludes(coverage, finishedAfter(20))).toBe(true);
  });

  it("sin muestras no se decide", () => {
    expect(streamCoverageExcludes(null, finishedAfter(30))).toBeNull();
    expect(streamCoverageExcludes(emptyStreamCoverage(START), finishedAfter(30))).toBeNull();
  });

  it("partida en curso no se decide", () => {
    const coverage = accumulated([sample(5, false)]);

    expect(
      streamCoverageExcludes(coverage, {
        startedAt: START,
        finishedAt: null,
        marginMs: 10 * 60_000,
      }),
    ).toBeNull();
  });

  it("con Twitch offline y Kick en directo a la vez la unión manda: está cubierto", () => {
    const coverage = closeStreamCoverage(
      accumulated([
        sample(0, true, "twitch", at(0)),
        sample(5, false, "twitch"),
        sample(5, true, "kick"),
        sample(25, true, "kick"),
      ]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(0);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(false);
  });

  it("una partida más corta que el margen y sin directo excluye (nunca se vio en directo)", () => {
    const coverage = closeStreamCoverage(
      accumulated([sample(2, false)]),
      new Date(at(5)),
    );

    expect(coverage.sawLive).toBe(false);
    expect(streamCoverageExcludes(coverage, finishedAfter(5))).toBe(true);
  });

  it("finishedAt anterior a startedAt no se decide", () => {
    const coverage = accumulated([sample(2, false)]);

    expect(
      streamCoverageExcludes(coverage, {
        startedAt: START,
        finishedAt: new Date(START.getTime() - 60_000),
        marginMs: 10 * 60_000,
      }),
    ).toBeNull();
  });

  it("una muestra repetida o anterior al cursor se ignora sin romper el acumulado", () => {
    const before = accumulated([sample(5, false)]);

    const repeated = advanceStreamCoverage(before, sample(5, false), START);
    const earlier = advanceStreamCoverage(repeated, sample(2, false), START);

    expect(earlier.uncoveredMs).toBe(before.uncoveredMs);
    expect(earlier.samples).toBe(before.samples);
    expect(earlier.cursor).toBe(before.cursor);
  });

  it("acota el tiempo descubierto y el hueco mayor a la duración de la partida", () => {
    // La muestra de las 45 llega cuando la fila todavía figura en curso, pero la
    // partida terminó a los 30: el tiempo posterior no puede decidir la exclusión.
    const open = accumulated([
      sample(0, true, "twitch", at(0)),
      sample(10, false),
      sample(45, false),
    ]);
    const closedCoverage = closeStreamCoverage(open, new Date(at(30)), START);

    expect(closedCoverage.uncoveredMs).toBe(30 * 60_000);
    expect(closedCoverage.longestGapMs).toBe(30 * 60_000);
    expect(streamCoverageExcludes(closedCoverage, finishedAfter(30))).toBe(true);
  });

  it("el cursor queda acotado a la duración: cerrar dos veces no suma dos veces el mismo tramo", () => {
    const open = accumulated([sample(0, true, "twitch", at(0)), sample(10, false)]);
    const closed = closeStreamCoverage(open, new Date(at(20)));
    const closedAgain = closeStreamCoverage(closed, new Date(at(20)));

    expect(closed.uncoveredMs).toBe(10 * 60_000);
    expect(closedAgain.uncoveredMs).toBe(closed.uncoveredMs);
    expect(closed.cursor).toBe(at(20));
  });
});


/** Pasa lotes del mismo instante por el acumulador, como hace la captura. */
function accumulatedBatches(
  batches: readonly (readonly StreamEvidenceSample[])[],
): StreamCoverage {
  let coverage: StreamCoverage | null = null;

  for (const batch of batches) {
    coverage = advanceStreamCoverageBatch(coverage, batch, START);
  }

  return coverage ?? emptyStreamCoverage(START);
}

describe("advanceStreamCoverageBatch", () => {
  it("el startedAt de una muestra posterior cierra el hueco en ese instante, no en la muestra", () => {
    // Offline a los 2 minutos, en directo desde los 3 pero detectado a los 12:
    // el tiempo sin directo son 3 minutos, no 12.
    const coverage = closeStreamCoverage(
      accumulated([sample(2, false), sample(12, true, "twitch", at(3))]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(3 * 60_000);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(false);
  });

  it("un lote con Twitch apagado y YouTube en directo desde antes no abre hueco", () => {
    // Las muestras de una pasada comparten instante: si Twitch sale apagado y
    // YouTube ya emitía, el tramo no es un hueco, se procesen en el orden que
    // se procesen.
    const twitch = sample(12, false, "twitch");
    const youtube = sample(12, true, "youtube", at(-10));

    const coverage = closeStreamCoverage(
      accumulatedBatches([[twitch, youtube]]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(0);
    expect(streamCoverageExcludes(coverage, finishedAfter(30))).toBe(false);

    const reversed = closeStreamCoverage(
      accumulatedBatches([[youtube, twitch]]),
      new Date(at(30)),
    );

    expect(reversed.uncoveredMs).toBe(0);
  });

  it("procesa por grupos de instante y no deja que el orden de plataformas decida", () => {
    const coverage = closeStreamCoverage(
      accumulatedBatches([
        [sample(0, true, "twitch", at(0)), sample(0, false, "kick")],
        [sample(10, false, "twitch"), sample(10, true, "youtube", at(-5))],
        [sample(25, true, "twitch")],
      ]),
      new Date(at(30)),
    );

    expect(coverage.uncoveredMs).toBe(0);
    expect(coverage.sawLive).toBe(true);
  });

  it("sin directo en el lote sí suma el tramo completo", () => {
    const coverage = closeStreamCoverage(
      accumulatedBatches([
        [sample(0, true, "twitch", at(0))],
        [sample(5, false, "twitch"), sample(5, false, "youtube")],
        [sample(20, true, "twitch")],
      ]),
      new Date(at(25)),
    );

    expect(coverage.uncoveredMs).toBe(15 * 60_000);
    expect(streamCoverageExcludes(coverage, finishedAfter(25))).toBe(true);
  });
});

describe("streamEvidenceFailsGameSignal", () => {
  function liveSample(
    platform: StreamEvidenceSample["platform"],
    status: StreamEvidenceSample["status"],
  ): StreamEvidenceSample {
    return {
      at: at(5),
      platform,
      live: status !== "offline",
      gameName: status === "live_aoe4" ? "Age of Empires IV" : null,
      title: null,
      startedAt: null,
      status,
    };
  }

  it("sin muestras no decide", () => {
    expect(streamEvidenceFailsGameSignal([])).toBe(false);
  });

  it("un directo en otro juego en Twitch/Kick falla aunque el canal esté encendido", () => {
    expect(
      streamEvidenceFailsGameSignal([
        liveSample("twitch", "live_other"),
        liveSample("kick", "offline"),
      ]),
    ).toBe(true);
  });

  it("basta una muestra live_aoe4 en cualquier plataforma", () => {
    expect(
      streamEvidenceFailsGameSignal([
        liveSample("twitch", "live_other"),
        liveSample("kick", "live_aoe4"),
      ]),
    ).toBe(false);
  });

  it("un directo de YouTube sin título de AoE4 no falla: YouTube basta estar en directo", () => {
    expect(streamEvidenceFailsGameSignal([liveSample("youtube", "live_other")])).toBe(false);
  });

  it("YouTube apagado no rescata un Twitch en otro juego", () => {
    expect(
      streamEvidenceFailsGameSignal([
        liveSample("twitch", "live_other"),
        liveSample("youtube", "offline"),
      ]),
    ).toBe(true);
  });
});


describe("señal del juego acumulada en la cobertura", () => {
  function signalSample(
    platform: StreamEvidenceSample["platform"],
    status: StreamEvidenceSample["status"],
    minutes: number,
  ): StreamEvidenceSample {
    return {
      at: at(minutes),
      platform,
      live: status !== "offline",
      gameName: status === "live_aoe4" ? "Age of Empires IV" : null,
      title: null,
      startedAt: null,
      status,
    };
  }

  it("marca la señal con una muestra live_aoe4", () => {
    const coverage = accumulated([sample(5, true, "twitch")]);

    expect(coverage.sawGameSignal).toBe(true);
  });

  it("marca la señal con un YouTube en directo aunque su título no mencione AoE4", () => {
    const coverage = accumulated([signalSample("youtube", "live_other", 5)]);

    expect(coverage.sawLive).toBe(true);
    expect(coverage.sawGameSignal).toBe(true);
  });

  it("no marca la señal con Twitch o Kick en directo en otro juego", () => {
    const coverage = accumulated([
      signalSample("twitch", "live_other", 5),
      signalSample("kick", "live_other", 5),
    ]);

    expect(coverage.sawLive).toBe(true);
    expect(coverage.sawGameSignal).toBe(false);
  });

  it("la señal persiste aunque las muestras guardadas se recorten", () => {
    // La cobertura se acumula y sobrevive al tope de 24 muestras: la de YouTube
    // se cae del array, pero la señal ya está contabilizada.
    let coverage: StreamCoverage | null = advanceStreamCoverageBatch(
      null,
      [signalSample("youtube", "live_other", 1)],
      START,
    );

    for (let minute = 2; minute <= 40; minute += 1) {
      coverage = advanceStreamCoverageBatch(
        coverage,
        [signalSample("twitch", "offline", minute)],
        START,
      );
    }

    expect(coverage.sawGameSignal).toBe(true);
    expect(coverage.sawLive).toBe(true);
    expect(coverage.samples).toBe(40);
  });

  it("una cobertura guardada sin el campo se lee igual y la señal queda sin decidir", () => {
    const legacy = {
      status: "live_aoe4",
      lastCheckedAt: at(5),
      samples: [
        {
          at: at(5),
          platform: "twitch",
          live: true,
          gameName: "Age of Empires IV",
          title: null,
          startedAt: null,
          status: "live_aoe4",
        },
      ],
      coverage: {
        cursor: at(5),
        uncoveredMs: 0,
        longestGapMs: 0,
        live: { twitch: true, youtube: false, kick: false },
        sawLive: true,
        samples: 5,
      },
    };

    const evidence = readMatchStreamEvidence(legacy);

    expect(evidence?.coverage).not.toBeNull();
    expect(evidence?.coverage?.sawLive).toBe(true);
    expect(evidence?.coverage?.sawGameSignal).toBeUndefined();
  });
});
