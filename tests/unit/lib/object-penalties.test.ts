import { describe, expect, it } from "vitest";

import { OBJECT_FACTS_VERSION, type ObjectFacts } from "@/lib/aoe4world/summary-objects";
import {
  LATE_VICTORY_SECONDS,
  penaltySatisfied,
  penaltyVerdict,
  scanPenaltyMatches,
  type PenaltyCandidate,
  type PenaltyMatchFacts,
} from "@/lib/object-penalties";

/**
 * La evaluación de las desventajas de objeto (issue 284).
 *
 * Matriz de las nueve desventajas —las ocho que se sortean y la retirada— con un
 * caso que cumple y otro que incumple, más los bordes que importan: unidades
 * iniciales, dos centros urbanos solapados frente a una reconstrucción, el depósito
 * frente a la recogida, el explorador frente a la unidad de combate y el minuto 25.
 * Todo puro: ni base, ni red, ni reloj.
 */

/** Unos hechos sin nada: la partida más "limpia" posible. */
function facts(overrides: Partial<ObjectFacts> = {}): ObjectFacts {
  return {
    version: OBJECT_FACTS_VERSION,
    townCentersBuilt: [],
    townCentersDestroyed: [],
    keepsBuilt: [],
    monasteryUnitsFinished: [],
    fishingBoatsFinished: [],
    combatUnitsFinished: [],
    relicPickups: [],
    wallsBuilt: [],
    ...overrides,
  };
}

/** Una partida ganada normal, larga y sin motivo religioso. */
function match(overrides: Partial<PenaltyMatchFacts> = {}): PenaltyMatchFacts {
  return { result: "WIN", durationSeconds: 2_400, winReason: "Conquest", ...overrides };
}

describe("sin-recoger-reliquias", () => {
  it("cumple si no se recogió ninguna reliquia", () => {
    expect(penaltySatisfied("sin-recoger-reliquias", facts(), match())).toBe(true);
  });

  it("incumple si se recogió una", () => {
    expect(penaltySatisfied("sin-recoger-reliquias", facts({ relicPickups: [700] }), match())).toBe(
      false,
    );
  });

  it("sin datos de `actions` no decide", () => {
    expect(
      penaltySatisfied("sin-recoger-reliquias", facts({ relicPickups: null }), match()),
    ).toBeNull();
    expect(penaltySatisfied("sin-recoger-reliquias", null, match())).toBeNull();
  });

  it("el id viejo de guarecer no se evalúa: lo cierra el admin", () => {
    expect(penaltySatisfied("sin-guarecer-reliquias", facts(), match())).toBeNull();
  });
});

describe("sin-unidades-monasterio", () => {
  it("cumple sin unidades de monasterio terminadas", () => {
    expect(penaltySatisfied("sin-unidades-monasterio", facts(), match())).toBe(true);
  });

  it("incumple con una unidad de monasterio", () => {
    expect(
      penaltySatisfied("sin-unidades-monasterio", facts({ monasteryUnitsFinished: [610] }), match()),
    ).toBe(false);
  });

  it("sin la lista no decide", () => {
    expect(
      penaltySatisfied("sin-unidades-monasterio", facts({ monasteryUnitsFinished: null }), match()),
    ).toBeNull();
  });
});

describe("sin-victoria-sagrada", () => {
  it("cumple una victoria que no fue sagrada", () => {
    expect(penaltySatisfied("sin-victoria-sagrada", facts(), match())).toBe(true);
  });

  it("incumple una victoria sagrada o religiosa, con sus variantes", () => {
    for (const winReason of ["Sacred Victory", "Religious Victory", "Victoria sagrada"]) {
      expect(penaltySatisfied("sin-victoria-sagrada", facts(), match({ winReason }))).toBe(false);
    }
  });

  it("una derrota no cumple: solo se cumple ganando", () => {
    expect(
      penaltySatisfied("sin-victoria-sagrada", facts(), match({ result: "LOSS", winReason: null })),
    ).toBe(false);
  });

  it("sin motivo o sin resultado no decide", () => {
    expect(penaltySatisfied("sin-victoria-sagrada", facts(), match({ winReason: null }))).toBeNull();
    expect(
      penaltySatisfied("sin-victoria-sagrada", facts(), match({ result: null, winReason: null })),
    ).toBeNull();
  });

  it("no depende de los hechos del summary", () => {
    expect(penaltySatisfied("sin-victoria-sagrada", null, match())).toBe(true);
  });
});

describe("sin-2tc", () => {
  it("cumple con el centro urbano inicial y nada más", () => {
    expect(penaltySatisfied("sin-2tc", facts(), match())).toBe(true);
  });

  it("incumple con dos centros urbanos solapados", () => {
    // El inicial existe desde el segundo 0; el segundo se levanta a los 400.
    expect(
      penaltySatisfied("sin-2tc", facts({ townCentersBuilt: [400], townCentersDestroyed: [900] }), match()),
    ).toBe(false);
  });

  it("cumple si el segundo se levanta después de derribar el primero", () => {
    // Reconstrucción: nunca hay dos a la vez.
    expect(
      penaltySatisfied(
        "sin-2tc",
        facts({ townCentersBuilt: [1_200], townCentersDestroyed: [900] }),
        match(),
      ),
    ).toBe(true);
  });

  it("cumple si se derriba el inicial y no se levanta otro", () => {
    expect(
      penaltySatisfied("sin-2tc", facts({ townCentersDestroyed: [900] }), match()),
    ).toBe(true);
  });

  it("una destrucción sin su construcción no deja el recuento en negativo", () => {
    // Datos raros: dos destrucciones y ninguna construcción. No puede inventar un
    // tercer centro urbano al reconstruir después.
    expect(
      penaltySatisfied(
        "sin-2tc",
        facts({ townCentersBuilt: [1_500], townCentersDestroyed: [600, 800] }),
        match(),
      ),
    ).toBe(true);
  });

  it("derribar y reconstruir en el mismo segundo no son dos a la vez", () => {
    expect(
      penaltySatisfied(
        "sin-2tc",
        facts({ townCentersBuilt: [900], townCentersDestroyed: [900] }),
        match(),
      ),
    ).toBe(true);
  });

  it("sin las dos listas no decide", () => {
    expect(penaltySatisfied("sin-2tc", facts({ townCentersBuilt: null }), match())).toBeNull();
    expect(penaltySatisfied("sin-2tc", facts({ townCentersDestroyed: null }), match())).toBeNull();
    expect(penaltySatisfied("sin-2tc", null, match())).toBeNull();
  });
});

describe("sin-militares-5min", () => {
  it("cumple si no se creó ninguna unidad de combate en los cinco primeros minutos", () => {
    expect(
      penaltySatisfied("sin-militares-5min", facts({ combatUnitsFinished: [480] }), match()),
    ).toBe(true);
  });

  it("incumple si la unidad terminó dentro de la ventana", () => {
    expect(
      penaltySatisfied("sin-militares-5min", facts({ combatUnitsFinished: [120] }), match()),
    ).toBe(false);
    // Los dos bordes de la ventana: 1 y 300 segundos.
    expect(
      penaltySatisfied("sin-militares-5min", facts({ combatUnitsFinished: [1] }), match()),
    ).toBe(false);
    expect(
      penaltySatisfied("sin-militares-5min", facts({ combatUnitsFinished: [300] }), match()),
    ).toBe(false);
    // Y justo después ya cumple.
    expect(
      penaltySatisfied("sin-militares-5min", facts({ combatUnitsFinished: [301] }), match()),
    ).toBe(true);
  });

  it("sin la lista no decide", () => {
    expect(
      penaltySatisfied("sin-militares-5min", facts({ combatUnitsFinished: null }), match()),
    ).toBeNull();
  });
});

describe("sin-barcos-pesqueros", () => {
  it("cumple sin barcos pesqueros", () => {
    expect(penaltySatisfied("sin-barcos-pesqueros", facts(), match())).toBe(true);
  });

  it("incumple con uno", () => {
    expect(
      penaltySatisfied("sin-barcos-pesqueros", facts({ fishingBoatsFinished: [330] }), match()),
    ).toBe(false);
  });

  it("sin la lista no decide", () => {
    expect(
      penaltySatisfied("sin-barcos-pesqueros", facts({ fishingBoatsFinished: null }), match()),
    ).toBeNull();
  });
});

describe("sin-fuertes", () => {
  it("cumple sin fuertes", () => {
    expect(penaltySatisfied("sin-fuertes", facts(), match())).toBe(true);
  });

  it("incumple con un fuerte, en cualquier momento de la partida", () => {
    expect(penaltySatisfied("sin-fuertes", facts({ keepsBuilt: [720] }), match())).toBe(false);
    expect(
      penaltySatisfied("sin-fuertes", facts({ keepsBuilt: [2_200] }), match({ result: "LOSS" })),
    ).toBe(false);
  });

  it("sin la lista no decide", () => {
    expect(penaltySatisfied("sin-fuertes", facts({ keepsBuilt: null }), match())).toBeNull();
  });
});

describe("sin-murallas", () => {
  it("cumple sin murallas", () => {
    expect(penaltySatisfied("sin-murallas", facts(), match())).toBe(true);
  });

  it("incumple con palizada, muro de piedra, sus puertas o una torre de muralla", () => {
    for (const wallsBuilt of [[380], [500], [410], [600], [700]]) {
      expect(penaltySatisfied("sin-murallas", facts({ wallsBuilt }), match())).toBe(false);
    }
  });

  it("una muralla destruida sigue incumpliendo: lo prohibido es construirla", () => {
    // `wallsBuilt` guarda el `constructed`; el derribo no está en los hechos y no
    // puede borrar lo que ya pasó.
    expect(penaltySatisfied("sin-murallas", facts({ wallsBuilt: [380] }), match())).toBe(false);
  });

  it("sin `buildOrder` no decide", () => {
    expect(penaltySatisfied("sin-murallas", facts({ wallsBuilt: null }), match())).toBeNull();
  });

  it("un landmark de muralla o un acueducto no cuentan", () => {
    // La Great Wall Gatehouse y el acueducto no están en el conjunto: sus partidas
    // llegan con `wallsBuilt` vacío.
    expect(penaltySatisfied("sin-murallas", facts({ wallsBuilt: [] }), match())).toBe(true);
  });
});

describe("victoria-minuto-25", () => {
  it("cumple una victoria de 25 minutos o más", () => {
    expect(
      penaltySatisfied("victoria-minuto-25", facts(), match({ durationSeconds: LATE_VICTORY_SECONDS })),
    ).toBe(true);
    expect(
      penaltySatisfied("victoria-minuto-25", facts(), match({ durationSeconds: 3_600 })),
    ).toBe(true);
  });

  it("incumple una victoria antes del minuto 25", () => {
    expect(
      penaltySatisfied(
        "victoria-minuto-25",
        facts(),
        match({ durationSeconds: LATE_VICTORY_SECONDS - 1 }),
      ),
    ).toBe(false);
  });

  it("una derrota la incumple aunque dure más de 25 minutos", () => {
    expect(
      penaltySatisfied(
        "victoria-minuto-25",
        facts(),
        match({ result: "LOSS", durationSeconds: 3_600 }),
      ),
    ).toBe(false);
  });

  it("sin duración o sin resultado no decide", () => {
    expect(
      penaltySatisfied("victoria-minuto-25", facts(), match({ durationSeconds: null })),
    ).toBeNull();
    expect(
      penaltySatisfied("victoria-minuto-25", facts(), match({ result: null, durationSeconds: null })),
    ).toBeNull();
  });

  it("no depende de los hechos del summary", () => {
    expect(penaltySatisfied("victoria-minuto-25", null, match())).toBe(true);
  });
});

describe("scanPenaltyMatches", () => {
  /** Una candidata con unos hechos y un resultado de partida. */
  function candidate(
    matchId: string,
    overrides: { facts?: ObjectFacts | null; match?: Partial<PenaltyMatchFacts> } = {},
  ): PenaltyCandidate {
    return {
      matchId,
      facts: overrides.facts === undefined ? facts() : overrides.facts,
      match: { ...match(), ...(overrides.match ?? {}) },
    };
  }

  it("cierra con la primera partida que cumple y no mira las siguientes", () => {
    const scan = scanPenaltyMatches("sin-fuertes", [
      candidate("m1"),
      candidate("m2", { facts: facts({ keepsBuilt: [720] }) }),
    ]);

    expect(scan).toEqual({ kind: "fulfilled", matchId: "m1" });
  });

  it("se salta las que incumplen y cierra con la siguiente que cumple", () => {
    const scan = scanPenaltyMatches("sin-fuertes", [
      candidate("m1", { facts: facts({ keepsBuilt: [720] }) }),
      candidate("m2"),
      candidate("m3"),
    ]);

    expect(scan).toEqual({ kind: "fulfilled", matchId: "m2" });
  });

  it("si todas incumplen, el premio sigue pendiente", () => {
    const scan = scanPenaltyMatches("sin-fuertes", [
      candidate("m1", { facts: facts({ keepsBuilt: [720] }) }),
      candidate("m2", { facts: facts({ keepsBuilt: [900] }) }),
    ]);

    expect(scan).toEqual({ kind: "pending" });
  });

  it("sin partidas, pendiente: todavía no hay nada que cerrar", () => {
    expect(scanPenaltyMatches("sin-fuertes", [])).toEqual({ kind: "pending" });
  });

  it("una partida sin hechos detiene la evaluación y no cierra sobre una posterior", () => {
    // La posterior cumple, pero la anterior no se pudo leer: si se cerrara con la
    // posterior, la anterior (y las de en medio) quedarían excluidas para siempre.
    const scan = scanPenaltyMatches("sin-fuertes", [
      candidate("m1", { facts: null }),
      candidate("m2"),
    ]);

    expect(scan).toEqual({ kind: "stopped", matchId: "m1" });
  });

  it("una partida con el `buildOrder` ilegible también detiene", () => {
    // Los hechos existen, pero la lista que decide la regla es `null`: es lo mismo
    // que no tenerlos, y no se puede dar la desventaja por cumplida.
    const scan = scanPenaltyMatches("sin-fuertes", [
      candidate("m1", { facts: facts({ keepsBuilt: null }) }),
      candidate("m2"),
    ]);

    expect(scan).toEqual({ kind: "stopped", matchId: "m1" });
  });

  it("una desventaja retirada detiene en la primera partida: no hay regla con la que decidir", () => {
    expect(scanPenaltyMatches("sin-fuerte-toda-la-partida", [candidate("m1")])).toEqual({
      kind: "stopped",
      matchId: "m1",
    });
  });

  it("una partida en curso detiene: no se puede decidir con ella", () => {
    const scan = scanPenaltyMatches("victoria-minuto-25", [
      candidate("m1", { match: { result: null, durationSeconds: null } }),
      candidate("m2"),
    ]);

    expect(scan).toEqual({ kind: "stopped", matchId: "m1" });
  });

  it("una derrota no detiene aunque no haya resumen: no puede cumplir", () => {
    // Antes una partida sin datos cortaba el recorrido. Una derrota ya no: la
    // desventaja solo se cumple ganando, así que el worker sigue con la siguiente.
    const scan = scanPenaltyMatches("sin-fuertes", [
      candidate("m1", { facts: null, match: { result: "LOSS" } }),
      candidate("m2"),
    ]);

    expect(scan).toEqual({ kind: "fulfilled", matchId: "m2" });
  });
});

describe("penaltyVerdict", () => {
  it("una victoria que respeta la desventaja cumple", () => {
    expect(penaltyVerdict("sin-fuertes", facts(), match())).toEqual({
      verdict: "cumple",
      reason: "Cumple la desventaja",
    });
  });

  it("una victoria que no la respeta no cumple", () => {
    expect(penaltyVerdict("sin-fuertes", facts({ keepsBuilt: [720] }), match())).toEqual({
      verdict: "no-cumple",
      reason: "No cumple la desventaja",
    });
  });

  it("sin resumen no hay datos", () => {
    expect(penaltyVerdict("sin-fuertes", null, match())).toEqual({
      verdict: "sin-datos",
      reason: "Sin datos suficientes en el resumen",
    });
  });

  it("una derrota no cumple aunque el resumen sea limpio", () => {
    expect(penaltyVerdict("sin-fuertes", facts(), match({ result: "LOSS" }))).toEqual({
      verdict: "no-cumple",
      reason: "Es una derrota: no la cumple",
    });
  });

  it("una partida en curso no decide", () => {
    expect(penaltyVerdict("sin-fuertes", facts(), match({ result: null }))).toEqual({
      verdict: "sin-datos",
      reason: "La partida sigue en curso",
    });
  });
});

describe("el resto", () => {
  it("la desventaja retirada no se evalúa, aunque el histórico la lleve", () => {
    expect(penaltySatisfied("sin-fuerte-toda-la-partida", facts(), match())).toBeNull();
  });

  it("un id que no es del catálogo tampoco se inventa", () => {
    expect(penaltySatisfied("desventaja-que-no-existe", facts(), match())).toBeNull();
  });

  it("una derrota no cumple ninguna desventaja, ni siquiera con los hechos limpios", () => {
    const derrota = match({ result: "LOSS", winReason: "Conquest" });

    for (const id of [
      "sin-recoger-reliquias",
      "sin-unidades-monasterio",
      "sin-victoria-sagrada",
      "sin-2tc",
      "sin-militares-5min",
      "sin-barcos-pesqueros",
      "sin-fuertes",
      "sin-murallas",
      "victoria-minuto-25",
    ]) {
      expect(penaltySatisfied(id, facts(), derrota), id).toBe(false);
    }
  });
});
