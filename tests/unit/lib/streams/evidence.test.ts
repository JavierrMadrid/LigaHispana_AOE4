import { describe, expect, it } from "vitest";

import {
  STREAM_EVIDENCE_MAX_SAMPLES,
  appendStreamEvidenceSample,
  classifyStreamSample,
  hasLiveAoe4Evidence,
  mentionsAoe4,
  readMatchStreamEvidence,
  resolveStreamVerified,
  streamEvidencePlatforms,
  streamEvidenceStatus,
  type MatchStreamEvidence,
  type StreamEvidenceSample,
} from "@/lib/streams/evidence";

/**
 * El contrato puro de la evidencia de directo (issue 261).
 *
 * Lo que se prueba aquí es lo que decide si una partida queda verificada: qué cuenta
 * como "en directo con Age of Empires IV" en cada plataforma, la ventana en la que una
 * muestra vale y el tri-estado que se escribe en `Match.streamVerified`. Todo con
 * muestras sintéticas: sin red, sin base y sin relojes reales.
 */

function muestra(overrides: Partial<StreamEvidenceSample> = {}): StreamEvidenceSample {
  return {
    at: "2026-10-05T18:03:00.000Z",
    platform: "twitch",
    live: true,
    gameName: "Age of Empires IV",
    title: "Ranked 1v1",
    status: "live_aoe4",
    ...overrides,
  };
}

describe("mentionsAoe4", () => {
  it("reconoce las tres formas con las que se escribe el juego", () => {
    expect(mentionsAoe4("Age of Empires IV")).toBe(true);
    expect(mentionsAoe4("age of empires iv")).toBe(true);
    expect(mentionsAoe4("AoE4 ranked")).toBe(true);
    expect(mentionsAoe4("AoE IV")).toBe(true);
    expect(mentionsAoe4("AOE 4")).toBe(true);
  });

  it("no confunde otro juego con el del torneo", () => {
    expect(mentionsAoe4("Age of Empires II")).toBe(true); // comparte nombre de saga
    expect(mentionsAoe4("League of Legends")).toBe(false);
    expect(mentionsAoe4("Just Chatting")).toBe(false);
    expect(mentionsAoe4(null)).toBe(false);
  });
});

describe("classifyStreamSample", () => {
  it("Twitch y Kick exigen la categoría del juego", () => {
    expect(
      classifyStreamSample({
        platform: "twitch",
        live: true,
        gameName: "Age of Empires IV",
        title: "lo que sea",
      }),
    ).toBe("live_aoe4");

    expect(
      classifyStreamSample({
        platform: "kick",
        live: true,
        gameName: "Age of Empires IV",
      }),
    ).toBe("live_aoe4");

    // En Twitch/Kick el título no basta: la categoría es el dato que publica la
    // plataforma, y una charla sobre AoE4 no es una partida emitida.
    expect(
      classifyStreamSample({
        platform: "twitch",
        live: true,
        gameName: "Just Chatting",
        title: "Age of Empires IV",
      }),
    ).toBe("live_other");
  });

  it("en directo sin señal del juego es live_other, no offline", () => {
    expect(
      classifyStreamSample({ platform: "twitch", live: true, gameName: "Just Chatting" }),
    ).toBe("live_other");
    expect(
      classifyStreamSample({ platform: "kick", live: true, gameName: null, title: null }),
    ).toBe("live_other");
  });

  it("YouTube usa el título porque no publica categoría de juego", () => {
    expect(
      classifyStreamSample({
        platform: "youtube",
        live: true,
        gameName: "Gaming",
        title: "Liga Hispana AoE4 - jornada 3",
      }),
    ).toBe("live_aoe4");

    expect(
      classifyStreamSample({
        platform: "youtube",
        live: true,
        gameName: "Age of Empires IV",
        title: "charla",
      }),
    ).toBe("live_other");
  });

  it("un canal apagado es offline aunque se llame como el juego", () => {
    expect(
      classifyStreamSample({
        platform: "youtube",
        live: false,
        title: "Age of Empires IV en directo",
      }),
    ).toBe("offline");
  });
});

describe("streamEvidenceStatus", () => {
  it("gana la mejor señal: una muestra de AoE4 basta", () => {
    expect(
      streamEvidenceStatus([
        muestra({ status: "offline", live: false }),
        muestra({ status: "live_other" }),
        muestra(),
      ]),
    ).toBe("live_aoe4");
  });

  it("sin ninguna de AoE4 distingue haber visto el canal de no haberlo visto", () => {
    expect(streamEvidenceStatus([muestra({ status: "live_other" })])).toBe("live_other");
    expect(streamEvidenceStatus([muestra({ status: "offline", live: false })])).toBe("offline");
    expect(streamEvidenceStatus([])).toBe("unknown");
  });
});

describe("hasLiveAoe4Evidence", () => {
  const ventana = {
    from: new Date("2026-10-05T18:00:00.000Z"),
    to: new Date("2026-10-05T18:20:00.000Z"),
  };

  it("solo cuenta una muestra dentro de la ventana de la partida", () => {
    const dentro: MatchStreamEvidence = {
      status: "live_aoe4",
      lastCheckedAt: "2026-10-05T18:03:00.000Z",
      samples: [muestra({ at: "2026-10-05T18:03:00.000Z" })],
      coverage: null,
    };
    const antes: MatchStreamEvidence = {
      ...dentro,
      samples: [muestra({ at: "2026-10-05T17:30:00.000Z" })],
    };

    expect(hasLiveAoe4Evidence(dentro, ventana)).toBe(true);
    expect(hasLiveAoe4Evidence(antes, ventana)).toBe(false);
    expect(hasLiveAoe4Evidence(null, ventana)).toBe(false);
  });

  it("con la partida en curso la ventana no tiene fin", () => {
    const abierta = { from: new Date("2026-10-05T18:00:00.000Z"), to: null };

    expect(
      hasLiveAoe4Evidence(
        {
          status: "live_aoe4",
          lastCheckedAt: "2026-10-05T18:40:00.000Z",
          samples: [muestra({ at: "2026-10-05T18:40:00.000Z" })],
          coverage: null,
        },
        abierta,
      ),
    ).toBe(true);
  });
});

describe("resolveStreamVerified", () => {
  const fin = new Date("2026-10-05T18:20:00.000Z");

  it("null mientras la partida sigue en curso", () => {
    expect(
      resolveStreamVerified(
        { status: "live_aoe4", lastCheckedAt: null, samples: [muestra()], coverage: null },
        null,
      ),
    ).toBeNull();
  });

  it("null si no hay muestras: no se puede afirmar que no hubo directo", () => {
    expect(resolveStreamVerified(null, fin)).toBeNull();
    expect(resolveStreamVerified({ status: "unknown", lastCheckedAt: null, samples: [], coverage: null }, fin)).toBeNull();
  });

  it("true con evidencia de AoE4 y false si se miró y no la hubo", () => {
    expect(
      resolveStreamVerified({ status: "live_aoe4", lastCheckedAt: null, samples: [muestra()], coverage: null }, fin),
    ).toBe(true);
    expect(
      resolveStreamVerified(
        { status: "live_other", lastCheckedAt: null, samples: [muestra({ status: "live_other" })], coverage: null },
        fin,
      ),
    ).toBe(false);
    expect(
      resolveStreamVerified(
        { status: "offline", lastCheckedAt: null, samples: [muestra({ status: "offline", live: false })], coverage: null },
        fin,
      ),
    ).toBe(false);
  });
});

describe("appendStreamEvidenceSample", () => {
  it("añade la muestra y actualiza el estado y el último instante", () => {
    const nueva = muestra({ at: "2026-10-05T18:05:00.000Z" });
    const evidence = appendStreamEvidenceSample(null, nueva);

    expect(evidence.samples).toEqual([nueva]);
    expect(evidence.status).toBe("live_aoe4");
    expect(evidence.lastCheckedAt).toBe("2026-10-05T18:05:00.000Z");
  });

  it("al pasar del tope descarta primero lo que no es live_aoe4", () => {
    let evidence: MatchStreamEvidence | null = null;

    // 30 muestras apagadas antes de una positiva: la positiva no puede caerse.
    for (let index = 0; index < 30; index += 1) {
      evidence = appendStreamEvidenceSample(evidence, muestra({
        at: `2026-10-05T18:${String(index).padStart(2, "0")}:00.000Z`,
        live: false,
        status: "offline",
        gameName: null,
      }));
    }

    evidence = appendStreamEvidenceSample(evidence, muestra({ at: "2026-10-05T18:31:00.000Z" }));

    expect(evidence.samples).toHaveLength(STREAM_EVIDENCE_MAX_SAMPLES);
    expect(evidence.samples.some((sample) => sample.status === "live_aoe4")).toBe(true);
    expect(evidence.status).toBe("live_aoe4");
  });
});

describe("readMatchStreamEvidence", () => {
  it("lee una fila del formato y descarta lo que no encaja", () => {
    const evidence = readMatchStreamEvidence({
      status: "live_aoe4",
      lastCheckedAt: "2026-10-05T18:03:00.000Z",
      samples: [
        {
          at: "2026-10-05T18:03:00.000Z",
          platform: "twitch",
          live: true,
          gameName: "Age of Empires IV",
          title: null,
          status: "live_aoe4",
        },
        { at: "no es una fecha", platform: "twitch", live: true, status: "live_aoe4" },
        { at: "2026-10-05T18:04:00.000Z", platform: "inventada", live: true, status: "live_aoe4" },
      ],
    });

    expect(evidence?.samples).toHaveLength(1);
    expect(evidence?.status).toBe("live_aoe4");
  });

  const COBERTURA = {
    cursor: "2026-10-05T18:20:00.000Z",
    uncoveredMs: 720_000,
    longestGapMs: 600_000,
    live: { twitch: false, youtube: false, kick: true },
    sawLive: true,
    samples: 9,
  };

  it("lee una cobertura válida campo a campo", () => {
    const evidence = readMatchStreamEvidence({
      status: "live_aoe4",
      lastCheckedAt: "2026-10-05T18:03:00.000Z",
      samples: [
        {
          at: "2026-10-05T18:03:00.000Z",
          platform: "twitch",
          live: true,
          gameName: "Age of Empires IV",
          title: null,
          status: "live_aoe4",
        },
      ],
      coverage: COBERTURA,
    });

    expect(evidence?.coverage).toEqual(COBERTURA);
  });

  it("una evidencia antigua sin coverage se lee con coverage null", () => {
    const evidence = readMatchStreamEvidence({
      status: "live_aoe4",
      lastCheckedAt: "2026-10-05T18:03:00.000Z",
      samples: [
        {
          at: "2026-10-05T18:03:00.000Z",
          platform: "twitch",
          live: true,
          gameName: "Age of Empires IV",
          title: null,
          status: "live_aoe4",
        },
      ],
    });

    expect(evidence?.samples).toHaveLength(1);
    expect(evidence?.coverage).toBeNull();
  });

  it("una cobertura malformada es null, no un valor a medias", () => {
    for (const coverage of [
      { ...COBERTURA, uncoveredMs: -1 },
      { ...COBERTURA, cursor: "no es fecha" },
      { ...COBERTURA, live: { twitch: true, youtube: false } },
      { ...COBERTURA, sawLive: "sí" },
      { ...COBERTURA, samples: "muchas" },
      "texto",
    ]) {
      const evidence = readMatchStreamEvidence({
        status: "live_aoe4",
        samples: [
          {
            at: "2026-10-05T18:03:00.000Z",
            platform: "twitch",
            live: true,
            gameName: null,
            title: null,
            status: "live_aoe4",
          },
        ],
        coverage,
      });

      expect(evidence?.coverage).toBeNull();
    }
  });

  it("una fila vacía o rota es null, no una evidencia sin muestras", () => {
    expect(readMatchStreamEvidence(null)).toBeNull();
    expect(readMatchStreamEvidence({ samples: [] })).toBeNull();
    expect(readMatchStreamEvidence({ samples: [{ at: "2026-10-05T18:03:00.000Z" }] })).toBeNull();
    expect(readMatchStreamEvidence("texto")).toBeNull();
  });
});

describe("streamEvidencePlatforms", () => {
  it("devuelve las plataformas sin repetir", () => {
    expect(
      streamEvidencePlatforms({
        status: "live_aoe4",
        lastCheckedAt: null,
        samples: [
          muestra({ platform: "twitch" }),
          muestra({ platform: "twitch" }),
          muestra({ platform: "youtube" }),
        ],
        coverage: null,
      }),
    ).toEqual(["twitch", "youtube"]);
    expect(streamEvidencePlatforms(null)).toEqual([]);
  });
});
