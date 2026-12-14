import { describe, expect, it } from "vitest";

import {
  STREAM_EVIDENCE_MAX_SAMPLES,
  appendStreamEvidenceSample,
  classifyStreamSample,
  hasLiveAoe4Evidence,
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
 * Lo que se prueba aquí es lo que decide si una partida queda verificada: basta con
 * que el canal esté en directo, sin exigir categoría ni título; también la ventana en
 * la que una muestra vale, la compatibilidad con muestras históricas `live_other` y el
 * tri-estado que se escribe en `Match.streamVerified`. Todo con muestras sintéticas:
 * sin red, sin base y sin relojes reales.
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

describe("classifyStreamSample", () => {
  it("basta con estar en directo: no exige categoría ni título", () => {
    expect(
      classifyStreamSample({
        platform: "twitch",
        live: true,
        gameName: "Grand Theft Auto VI",
        title: "lo que sea",
      }),
    ).toBe("live_aoe4");

    expect(
      classifyStreamSample({
        platform: "kick",
        live: true,
        gameName: null,
        title: null,
      }),
    ).toBe("live_aoe4");

    expect(
      classifyStreamSample({
        platform: "youtube",
        live: true,
        gameName: "Gaming",
        title: "charla sin el nombre del juego",
      }),
    ).toBe("live_aoe4");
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
  it("cualquier muestra en directo da live_aoe4, aunque sea histórica live_other", () => {
    expect(
      streamEvidenceStatus([
        muestra({ status: "offline", live: false }),
        muestra({ status: "live_other" }),
        muestra(),
      ]),
    ).toBe("live_aoe4");
    expect(streamEvidenceStatus([muestra({ status: "live_other", live: true })])).toBe(
      "live_aoe4",
    );
  });

  it("solo sin ninguna muestra en directo queda offline o unknown", () => {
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

  it("una muestra histórica live_other con live: true cuenta como directo", () => {
    const historica: MatchStreamEvidence = {
      status: "live_other",
      lastCheckedAt: "2026-10-05T18:03:00.000Z",
      samples: [muestra({ status: "live_other", live: true, gameName: "Grand Theft Auto VI" })],
      coverage: null,
    };

    expect(hasLiveAoe4Evidence(historica, ventana)).toBe(true);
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

  it("true con cualquier muestra en directo y false si se miró y no la hubo", () => {
    expect(
      resolveStreamVerified({ status: "live_aoe4", lastCheckedAt: null, samples: [muestra()], coverage: null }, fin),
    ).toBe(true);
    // Evidencia histórica: live_other con live: true es un directo válido.
    expect(
      resolveStreamVerified(
        { status: "live_other", lastCheckedAt: null, samples: [muestra({ status: "live_other", live: true })], coverage: null },
        fin,
      ),
    ).toBe(true);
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

  it("al pasar del tope descarta primero las muestras sin directo", () => {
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

  it("normaliza a live_aoe4 una muestra histórica live_other con live: true", () => {
    const evidence = readMatchStreamEvidence({
      status: "live_other",
      lastCheckedAt: "2026-10-05T18:03:00.000Z",
      samples: [
        {
          at: "2026-10-05T18:03:00.000Z",
          platform: "twitch",
          live: true,
          gameName: "Grand Theft Auto VI",
          title: "stream",
          status: "live_other",
        },
      ],
      coverage: {
        cursor: "2026-10-05T18:20:00.000Z",
        uncoveredMs: 0,
        longestGapMs: 0,
        live: { twitch: true, youtube: false, kick: false },
        sawLive: true,
        sawGameSignal: false,
        samples: 5,
      },
    });

    expect(evidence?.status).toBe("live_aoe4");
    expect(evidence?.samples[0]?.status).toBe("live_aoe4");
    expect(evidence?.coverage?.sawLive).toBe(true);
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
