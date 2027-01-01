import { describe, expect, it } from "vitest";

import {
  ANSIOSO_ID,
  AVANCE_RELAMPAGO_ID,
  DEFENDER_ID,
  FAST_CASTLE_ID,
  FAST_FEUDAL_ID,
  FAST_IMPERIAL_ID,
  IMPARABLE_FALLBACK_DAYS,
  IMPARABLE_ID,
  JUGON_ID,
  OBJECTIVES_SNAPSHOT_VERSION,
  OBJECTIVE_COUNT,
  OBJECTIVE_DEFINITIONS,
  OBJECTIVE_POINTS,
  POLIFACETICO_ID,
  POR_TIERRA_ID,
  TIRA_Y_AFLOJA_ID,
  VICTORIAS_ID,
  emptyObjectiveAggregate,
  apmRunStreak,
  applyObjectiveMatch,
  computeObjectives,
  currentTournamentStreak,
  hasFixedPrize,
  imparableDays,
  matchAchievements,
  objectiveRepeatable,
  objectiveStanding,
  objectivesSnapshotFingerprint,
  readObjectivesSnapshotValue,
  type ObjectiveContender,
  type ObjectiveMatchRow,
  type ObjectiveOption,
  type ObjectiveView,
  type PlayerAggregate,
} from "@/lib/objectives";
import { CIVILIZATIONS, CIVILIZATION_IDS } from "@/lib/civs";
import { DEFAULT_RULESET, RULESET_VERSION } from "@/lib/scoring";

/** Una fila de partida con lo mínimo que leen el agregado y los objetivos. */
function matchRow(overrides: Partial<ObjectiveMatchRow> = {}): ObjectiveMatchRow {
  return {
    playerId: "p1",
    profileId: 1,
    name: "Jugador 1",
    avatarUrl: null,
    rankLevel: null,
    mode: "rm_solo",
    result: "WIN",
    civ: "french",
    civRandomized: false,
    map: "Dry Arabia",
    durationSeconds: 1_200,
    apm: 180,
    feudalAgeSeconds: 270,
    castleAgeSeconds: 650,
    imperialAgeSeconds: 1_100,
    villagersLost: 8,
    gildedVillagersLost: 0,
    mountedVillagersLost: 0,
    gameId: "g1",
    leaderboard: "rm_1v1",
    kind: "rm_1v1",
    startedAtMs: 1_000,
    finishedAtMs: 2_000,
    paysVictoryPoints: true,
    ...overrides,
  };
}

/**
 * El motor de objetivos en lo que se puede comprobar sin base de datos.
 *
 * `computeObjectives` es puro: recibe los agregados por jugador (que en el motor
 * salen de `loadObjectivePlayers`) y devuelve el reparto. Aquí se construyen esos
 * agregados a mano, así que se puede comprobar el reparto de los **logros** (que
 * cobra todo el que cumple), el tope de `imparable` y los umbrales de los
 * subobjetivos sin tocar Postgres.
 */

/** Registro de civilización de un jugador, con lo mínimo que leen los objetivos. */
function civ(matches: number, wins: number, lastWinAt = 0) {
  return { matches, wins, lastWinAt };
}

/** Agregado mínimo: todo a cero salvo lo que diga el caso. */
function aggregate(profileId: number, overrides: Partial<PlayerAggregate> = {}): PlayerAggregate {
  return {
    playerId: `p${profileId}`,
    profileId,
    name: `Jugador ${profileId}`,
    avatarUrl: null,
    rankLevel: null,
    matches: 0,
    wins: 0,
    lastMatchAt: 0,
    lastWinAt: 0,
    rewardedWins: 0,
    rewardedLastWinAt: 0,
    streak: 0,
    streakEndsAt: 0,
    currentStreak: null,
    shortWins: 0,
    longWins: 0,
    apmStreak: 0,
    apmStreakEndsAt: 0,
    currentApmStreak: 0,
    fastFeudal: 0,
    fastCastle: 0,
    fastImperial: 0,
    defenderMatches: 0,
    playedDays: new Set(),
    byFormat: new Map(),
    byCiv: new Map(),
    byMap: new Map(),
    ...overrides,
  };
}

function optionById(options: ObjectiveOption[], id: string): ObjectiveOption {
  const option = options.find((candidate) => candidate.id === id);

  if (option === undefined) {
    throw new Error(`No existe el objetivo ${id}`);
  }

  return option;
}

function playerIds(profileIds: { profileId: number }[]): number[] {
  return profileIds.map((item) => item.profileId).sort((a, b) => a - b);
}

/** Filas mínimas para la racha actual: solo cuenta el `result`. */
function results(...values: string[]): { result: string }[] {
  return values.map((result) => ({ result }));
}

describe("currentTournamentStreak", () => {
  it("sin partidas devuelve null (no 0)", () => {
    expect(currentTournamentStreak([])).toBeNull();
  });

  it("una victoria es +1", () => {
    expect(currentTournamentStreak(results("WIN"))).toBe(1);
  });

  it("una victoria seguida de una derrota es -1", () => {
    expect(currentTournamentStreak(results("WIN", "LOSS"))).toBe(-1);
  });

  it("una derrota y dos victorias es +2 (mira el tramo final)", () => {
    expect(currentTournamentStreak(results("LOSS", "WIN", "WIN"))).toBe(2);
  });

  it("dos derrotas seguidas es -2", () => {
    expect(currentTournamentStreak(results("LOSS", "LOSS"))).toBe(-2);
  });
});

describe("una victoria con la desventaja de objeto pendiente", () => {
  it("cuenta para matches, wins y racha, pero no como victoria que cobra", () => {
    const aggregate = emptyObjectiveAggregate({
      playerId: "p1",
      profileId: 1,
      name: "Jugador 1",
      avatarUrl: null,
      rankLevel: null,
    });
    const rows = [
      matchRow({ gameId: "g1", finishedAtMs: 1_000 }),
      matchRow({ gameId: "g2", finishedAtMs: 2_000, paysVictoryPoints: false }),
      matchRow({ gameId: "g3", finishedAtMs: 3_000 }),
    ];

    for (const row of rows) {
      applyObjectiveMatch(aggregate, row, DEFAULT_RULESET);
    }

    expect(aggregate.matches).toBe(3);
    expect(aggregate.wins).toBe(3);
    expect(aggregate.rewardedWins).toBe(2);
    expect(currentTournamentStreak(rows)).toBe(3);
  });
});

describe("objetivos de logro: los cobra todo el que cumple", () => {
  it("un lider-<civ> reparte entre todos los que llegan al umbral de victorias", () => {
    const players = [
      aggregate(1, { byCiv: new Map([["french", civ(3, 3)]]) }),
      aggregate(2, { byCiv: new Map([["french", civ(5, 4)]]) }),
      // Con 2 victorias no llega al umbral de 3: aparece en el ranking, no cobra.
      aggregate(3, { byCiv: new Map([["french", civ(4, 2)]]) }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);

    const lider = optionById(options, "lider-french");

    expect(lider.kind).toBe("achievement");
    expect(lider.holder).toBeNull();
    expect(lider.target).toEqual({ unit: "victorias", value: 3 });
    expect(playerIds(lider.beneficiaries)).toEqual([1, 2]);
    expect(lider.beneficiaries.every((b) => b.points === lider.points)).toBe(true);

    // Los tres están en el ranking (tienen victorias con la civ), pero solo los
    // dos que cumplen salen marcados como elegibles.
    expect(lider.ranking.length).toBe(3);
    expect(lider.ranking.filter((c) => c.eligible).length).toBe(2);

    expect(pointsByPlayer.get("p1")?.earned).toContain("lider-french");
    expect(pointsByPlayer.get("p2")?.earned).toContain("lider-french");
    expect(pointsByPlayer.get("p3")?.earned ?? []).not.toContain("lider-french");
  });

  it("acolito-<civ> exige partidas jugadas, no victorias", () => {
    const players = [
      aggregate(1, { byCiv: new Map([["english", civ(3, 0)]]) }),
      aggregate(2, { byCiv: new Map([["english", civ(2, 2)]]) }),
    ];

    const { options } = computeObjectives(players, DEFAULT_RULESET, []);
    const acolito = optionById(options, "acolito-english");

    expect(acolito.target).toEqual({ unit: "partidas", value: 3 });
    expect(playerIds(acolito.beneficiaries)).toEqual([1]);
    expect(acolito.ranking.find((c) => c.profileId === 2)?.eligible).toBe(false);
  });

  it("agresor e imbatible usan sus umbrales propios", () => {
    const players = [
      aggregate(1, { shortWins: 3, streak: 5 }),
      aggregate(2, { shortWins: 2, streak: 4 }),
    ];

    const { options } = computeObjectives(players, DEFAULT_RULESET, []);

    expect(playerIds(optionById(options, "agresor").beneficiaries)).toEqual([1]);
    expect(playerIds(optionById(options, "imbatible").beneficiaries)).toEqual([1]);
  });

  it("polifacetico y jugon son las cabezas de sus familias", () => {
    const players = [aggregate(1, { byCiv: new Map([["french", civ(3, 3)]]) })];
    const { options } = computeObjectives(players, DEFAULT_RULESET, []);

    expect(optionById(options, POLIFACETICO_ID).parent).toBeNull();
    expect(optionById(options, JUGON_ID).parent).toBeNull();
    expect(optionById(options, "lider-french").parent).toBe(POLIFACETICO_ID);
    expect(optionById(options, "acolito-french").parent).toBe(JUGON_ID);
  });

  it("a igualdad de métrica, la antigüedad decide antes que las victorias totales", () => {
    // Caso de masterizando-japanese: los dos llegan a 2 victorias con japoneses,
    // pero el segundo en alcanzarlas tiene más victorias totales.
    const players = [
      aggregate(1, {
        wins: 7,
        byCiv: new Map([["japanese", civ(4, 2, 2_000)]]),
      }),
      aggregate(2, {
        wins: 6,
        byCiv: new Map([["japanese", civ(4, 2, 1_000)]]),
      }),
    ];

    const masterizando = optionById(
      computeObjectives(players, DEFAULT_RULESET, []).options,
      "masterizando-japanese",
    );

    expect(masterizando.holder?.profileId).toBe(2);
    expect(masterizando.ranking.map((contender) => contender.profileId)).toEqual([2, 1]);
  });

  it("si métrica y antigüedad empatan, deciden las victorias totales", () => {
    const players = [
      aggregate(1, {
        wins: 5,
        byCiv: new Map([["japanese", civ(3, 2, 1_000)]]),
      }),
      aggregate(2, {
        wins: 7,
        byCiv: new Map([["japanese", civ(3, 2, 1_000)]]),
      }),
    ];

    const masterizando = optionById(
      computeObjectives(players, DEFAULT_RULESET, []).options,
      "masterizando-japanese",
    );

    expect(masterizando.holder?.profileId).toBe(2);
    expect(masterizando.ranking.map((contender) => contender.profileId)).toEqual([2, 1]);
  });

  it("si métrica, antigüedad y victorias totales empatan, manda el profileId", () => {
    const players = [
      aggregate(3, {
        wins: 7,
        byCiv: new Map([["japanese", civ(4, 2, 1_000)]]),
      }),
      aggregate(2, {
        wins: 7,
        byCiv: new Map([["japanese", civ(4, 2, 1_000)]]),
      }),
      aggregate(1, {
        wins: 7,
        byCiv: new Map([["japanese", civ(4, 2, 1_000)]]),
      }),
    ];

    const masterizando = optionById(
      computeObjectives(players, DEFAULT_RULESET, []).options,
      "masterizando-japanese",
    );

    expect(masterizando.holder?.profileId).toBe(1);
    expect(masterizando.ranking.map((contender) => contender.profileId)).toEqual([1, 2, 3]);
  });

  it("una competición sigue teniendo un único poseedor", () => {
    const players = [
      aggregate(1, { byCiv: new Map([["french", civ(3, 3)]]) }),
      aggregate(2, { byCiv: new Map([["french", civ(5, 4)]]) }),
    ];

    const { options } = computeObjectives(players, DEFAULT_RULESET, []);
    const masterizando = optionById(options, "masterizando-french");

    expect(masterizando.kind).toBe("competition");
    expect(masterizando.holder?.profileId).toBe(2);
    expect(masterizando.beneficiaries).toEqual([]);
    expect(masterizando.target).toBeNull();
  });
});

describe("objetivos desactivados: no se computan, no se publican y no dan puntos", () => {
  /**
   * Un ruleset con objetivos apagados.
   *
   * Se arma a mano y no con `mergeRuleset()` porque lo que se prueba aquí es el
   * **cómputo**, no la validación del documento: `computeObjectives` solo mira
   * `disabledObjectives` y los puntos, no la etiqueta.
   */
  function conDesactivados(...ids: string[]): typeof DEFAULT_RULESET {
    return { ...DEFAULT_RULESET, disabledObjectives: ids };
  }

  it("un objetivo desactivado no sale en las opciones ni reparte puntos", () => {
    const players = [aggregate(1, { byCiv: new Map([["french", civ(3, 3)]]) })];

    const { options, pointsByPlayer, awarded, holders } = computeObjectives(
      players,
      conDesactivados("lider-french"),
      [],
    );

    expect(options.some((option) => option.id === "lider-french")).toBe(false);
    expect(pointsByPlayer.get("p1")?.earned ?? []).not.toContain("lider-french");
    expect(awarded.some((entry) => entry.id === "lider-french")).toBe(false);

    // Y lo que **no** se apaga sigue igual: la hermana del mismo registro de civ, la
    // cabeza de la familia y la competición.
    expect(optionById(options, "acolito-french").beneficiaries.map((b) => b.profileId)).toEqual([1]);
    expect(optionById(options, POLIFACETICO_ID)).toBeDefined();
    expect(optionById(options, "masterizando-french").holder?.profileId).toBe(1);
    // Los objetivos que quedan activos siguen contando como "cobrados".
    expect(holders).toBeGreaterThan(0);
  });

  it("una competición desactivada no se lleva los puntos de nadie", () => {
    const players = [
      aggregate(1, { matches: 10, lastMatchAt: 100 }),
      aggregate(2, { matches: 5, lastMatchAt: 200 }),
    ];

    const activo = computeObjectives(players, DEFAULT_RULESET, []);
    const apagado = computeObjectives(players, conDesactivados("loco-por-ganar"), []);

    // Con el objetivo activo lo cobra el que más partidas jugó…
    expect(activo.pointsByPlayer.get("p1")?.earned).toContain("loco-por-ganar");
    // …y apagado no lo cobra nadie, ni siquiera aparece en las opciones.
    expect(apagado.pointsByPlayer.get("p1")?.earned ?? []).not.toContain("loco-por-ganar");
    expect(apagado.options.some((option) => option.id === "loco-por-ganar")).toBe(false);
  });

  it("apagar la cabeza de una familia no apaga a sus hijos", () => {
    // Es la decisión del documento: la familia es una agrupación de la interfaz, no
    // una dependencia, así que cada objetivo se apaga por su id.
    const players = [aggregate(1, { byCiv: new Map([["french", civ(3, 3)]]) })];

    const { options } = computeObjectives(players, conDesactivados(POLIFACETICO_ID), []);

    expect(options.some((option) => option.id === POLIFACETICO_ID)).toBe(false);
    expect(optionById(options, "lider-french").parent).toBe(POLIFACETICO_ID);
    expect(optionById(options, "lider-french").beneficiaries.map((b) => b.profileId)).toEqual([1]);
  });

  it("con el catálogo entero apagado no queda ninguna opción ni ningún punto", () => {
    const players = [
      aggregate(1, { matches: 5, wins: 3, byCiv: new Map([["french", civ(3, 3)]]) }),
    ];

    const { options, pointsByPlayer, awarded } = computeObjectives(
      players,
      conDesactivados(...Object.keys(OBJECTIVE_POINTS)),
      [],
    );

    expect(options).toEqual([]);
    expect(awarded).toEqual([]);
    expect(pointsByPlayer.size).toBe(0);
  });
});

describe("imparableDays: la duración de la ventana es el tope de imparable", () => {
  it("cuenta los días exactos de la ventana", () => {
    expect(
      imparableDays({
        from: "2026-12-14T17:00:00.000Z",
        to: "2026-12-21T17:00:00.000Z",
      }),
    ).toBe(7);
  });

  it("redondea al día más cercano y nunca baja de 1", () => {
    // 6 días y 20 h redondea a 7; 6 días y 10 h, a 6.
    expect(
      imparableDays({
        from: "2026-12-14T00:00:00.000Z",
        to: "2026-12-20T20:00:00.000Z",
      }),
    ).toBe(7);
    expect(
      imparableDays({
        from: "2026-12-14T00:00:00.000Z",
        to: "2026-12-20T10:00:00.000Z",
      }),
    ).toBe(6);
    expect(
      imparableDays({
        from: "2026-12-14T00:00:00.000Z",
        to: "2026-12-14T06:00:00.000Z",
      }),
    ).toBe(1);
  });

  it("una ventana abierta o ilegible cae al respaldo de 14 días", () => {
    expect(imparableDays({ from: "2026-12-14T17:00:00.000Z", to: null })).toBe(
      IMPARABLE_FALLBACK_DAYS,
    );
    expect(
      imparableDays({ from: "no-es-fecha", to: "2026-12-21T17:00:00.000Z" }),
    ).toBe(IMPARABLE_FALLBACK_DAYS);
    expect(
      imparableDays({
        from: "2026-12-21T17:00:00.000Z",
        to: "2026-12-14T17:00:00.000Z",
      }),
    ).toBe(IMPARABLE_FALLBACK_DAYS);
  });
});

describe("imparable: 1 punto por día natural, con tope de la ventana", () => {
  const ventana7Dias = {
    from: "2026-12-14T17:00:00.000Z",
    to: "2026-12-21T17:00:00.000Z",
  };
  const ruleset7Dias = { ...DEFAULT_RULESET, window: ventana7Dias };

  function days(count: number): Set<string> {
    return new Set(Array.from({ length: count }, (_, index) => `2026-09-${index + 1}`));
  }

  it("cobra un punto por día con el tope de días de la ventana", () => {
    const players = [
      aggregate(1, { playedDays: days(20), matches: 20 }),
      aggregate(2, { playedDays: days(3), matches: 3 }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, ruleset7Dias, []);
    const imparable = optionById(options, IMPARABLE_ID);

    expect(imparable.points).toBe(7);
    expect(imparable.target).toEqual({ unit: "dias", value: 7 });
    expect(imparable.description).toContain("hasta 7.");
    // El valor del ranking es el número real de días (sin tope)…
    expect(imparable.ranking.find((c) => c.profileId === 1)?.value).toBe(20);
    // …y los puntos que cobra cada uno van con el tope de la ventana.
    expect(imparable.beneficiaries.find((b) => b.profileId === 1)?.points).toBe(7);
    expect(imparable.beneficiaries.find((b) => b.profileId === 2)?.points).toBe(3);
    expect(pointsByPlayer.get("p1")?.awards[IMPARABLE_ID]).toEqual({ points: 7, count: 20 });
  });

  it("las repeticiones son los días reales, sin el tope de los puntos", () => {
    // Es lo que permite pintar "20 x Imparable +7": se cobran 7 puntos, pero el
    // objetivo se ha conseguido 20 veces.
    const players = [aggregate(1, { playedDays: days(20), matches: 20 })];
    const { options } = computeObjectives(players, ruleset7Dias, []);

    expect(optionById(options, IMPARABLE_ID).beneficiaries[0]).toMatchObject({
      points: 7,
      count: 20,
    });
  });

  it("ignora un override guardado de imparable: manda la ventana", () => {
    const rulesetConOverride = {
      ...ruleset7Dias,
      objectives: { ...OBJECTIVE_POINTS, [IMPARABLE_ID]: 99 },
    };
    const players = [aggregate(1, { playedDays: days(20), matches: 20 })];

    const { options, pointsByPlayer } = computeObjectives(players, rulesetConOverride, []);
    const imparable = optionById(options, IMPARABLE_ID);

    expect(imparable.points).toBe(7);
    expect(imparable.target).toEqual({ unit: "dias", value: 7 });
    expect(imparable.description).toContain("hasta 7.");
    expect(imparable.beneficiaries[0]?.points).toBe(7);
    expect(pointsByPlayer.get("p1")?.awards[IMPARABLE_ID]?.points).toBe(7);
  });

  it("con la ventana abierta usa el respaldo de 14 días", () => {
    const abierta = { ...DEFAULT_RULESET, window: { ...ventana7Dias, to: null } };
    const players = [aggregate(1, { playedDays: days(20), matches: 20 })];

    const { options } = computeObjectives(players, abierta, []);
    const imparable = optionById(options, IMPARABLE_ID);

    expect(imparable.points).toBe(IMPARABLE_FALLBACK_DAYS);
    expect(imparable.target).toEqual({ unit: "dias", value: IMPARABLE_FALLBACK_DAYS });
    expect(imparable.beneficiaries[0]?.points).toBe(IMPARABLE_FALLBACK_DAYS);
  });
});

describe("victorias: puntos por victoria, sin tope", () => {
  it("paga pointsPerWin por cada victoria y anota las victorias como repeticiones", () => {
    const players = [
      aggregate(1, { wins: 4, rewardedWins: 4, matches: 9, lastWinAt: 500, rewardedLastWinAt: 500 }),
      aggregate(2, { wins: 1, rewardedWins: 1, matches: 2, lastWinAt: 200, rewardedLastWinAt: 200 }),
      // Sin victorias no disputa el objetivo: no entra ni en el ranking.
      aggregate(3, { wins: 0, matches: 3 }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);
    const victorias = optionById(options, VICTORIAS_ID);

    expect(victorias.kind).toBe("achievement");
    expect(victorias.holder).toBeNull();
    // Sin umbral: el objetivo se repite con cada victoria y no se completa.
    expect(victorias.target).toBeNull();
    expect(playerIds(victorias.beneficiaries)).toEqual([1, 2]);
    expect(victorias.beneficiaries[0]).toMatchObject({ points: 8, count: 4 });
    expect(victorias.beneficiaries[1]).toMatchObject({ points: 2, count: 1 });

    expect(pointsByPlayer.get("p1")?.awards[VICTORIAS_ID]).toEqual({ points: 8, count: 4 });
    expect(pointsByPlayer.get("p3")?.earned ?? []).not.toContain(VICTORIAS_ID);
  });

  it("el importe sale de `pointsPerWin`, no de un punto guardado para el objetivo", () => {
    // Es la fuente única: un `objectives["victorias"]` retocado se ignora.
    const ruleset = { ...DEFAULT_RULESET, pointsPerWin: 5, objectives: { ...OBJECTIVE_POINTS, [VICTORIAS_ID]: 99 } };
    const players = [
      aggregate(1, { wins: 3, rewardedWins: 3, matches: 3, lastWinAt: 100, rewardedLastWinAt: 100 }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, ruleset, []);

    expect(optionById(options, VICTORIAS_ID).points).toBe(5);
    expect(optionById(options, VICTORIAS_ID).beneficiaries[0]?.points).toBe(15);
    expect(pointsByPlayer.get("p1")?.awards[VICTORIAS_ID]).toEqual({ points: 15, count: 3 });
  });

  it("el ranking son todos los que han ganado algo, ordenados por victorias", () => {
    const players = [
      aggregate(1, { wins: 1, rewardedWins: 1, matches: 5 }),
      aggregate(2, { wins: 6, rewardedWins: 6, matches: 9 }),
      aggregate(3, { wins: 0, matches: 2 }),
    ];

    const { options } = computeObjectives(players, DEFAULT_RULESET, []);
    const victorias = optionById(options, VICTORIAS_ID);

    expect(playerIds(victorias.ranking)).toEqual([1, 2]);
    expect(victorias.ranking[0].profileId).toBe(2);
    expect(victorias.ranking.every((contender) => contender.eligible)).toBe(true);
  });

  it("una victoria con la desventaja pendiente no paga, pero cuenta para el resto de objetivos", () => {
    // Tres victorias, una jugada con el objeto pendiente: wins, matches y los
    // objetivos de civilización las cuentan todas; victorias solo paga dos.
    const players = [
      aggregate(1, {
        wins: 3,
        rewardedWins: 2,
        matches: 4,
        lastWinAt: 900,
        rewardedLastWinAt: 700,
        byCiv: new Map([["french", civ(4, 3, 900)]]),
      }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);

    expect(optionById(options, VICTORIAS_ID).beneficiaries[0]).toMatchObject({
      points: 4,
      count: 2,
    });
    expect(pointsByPlayer.get("p1")?.awards[VICTORIAS_ID]).toEqual({ points: 4, count: 2 });

    // La partida excluida sí cuenta para el resto: partidas jugadas y victorias.
    expect(optionById(options, "loco-por-ganar").ranking[0].value).toBe(4);
    expect(optionById(options, "lider-french").ranking[0]).toMatchObject({
      value: 3,
      eligible: true,
    });
  });
});

/** Una definición del catálogo por id; falla si el catálogo cambia de ids. */
function definition(id: string) {
  const found = OBJECTIVE_DEFINITIONS.find((item) => item.id === id);

  if (found === undefined) {
    throw new Error(`No existe el objetivo ${id}`);
  }

  return found;
}

describe("familia Maestro: el subobjetivo cobra por unidad y el padre es un bonus", () => {
  const HIJO = "maestro-french";
  const PADRE = "maestro";

  it("con 2 victorias paga 2 puntos (1 por victoria)", () => {
    const players = [aggregate(1, { byCiv: new Map([["french", civ(4, 2, 100)]]) })];
    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);

    expect(pointsByPlayer.get("p1")?.awards[HIJO]).toEqual({ points: 2, count: 2 });
    expect(optionById(options, HIJO).beneficiaries[0]).toMatchObject({ points: 2, count: 2 });
  });

  it("con 5 victorias cobra el tope y con 7 no pasa de 5", () => {
    for (const wins of [5, 7]) {
      const players = [aggregate(1, { byCiv: new Map([["french", civ(9, wins, 100)]]) })];
      const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);

      expect(pointsByPlayer.get("p1")?.awards[HIJO]?.points, `con ${wins} victorias`).toBe(5);
      // La repetición sigue siendo el número real de victorias; lo cobrado, el tope.
      expect(pointsByPlayer.get("p1")?.awards[HIJO]?.count, `con ${wins} victorias`).toBe(wins);
      expect(optionById(options, HIJO).beneficiaries[0]?.points).toBe(5);
      // El premio de la tarjeta es el máximo, y la suma nominal lo cuenta una vez.
      expect(optionById(options, HIJO).points).toBe(5);
    }
  });

  it("el padre solo paga cuando las 25 civilizaciones llegan a 5 victorias", () => {
    const veinticuatro = new Map(
      CIVILIZATION_IDS.map((id) => [id, id === "french" ? civ(4, 4, 1) : civ(5, 5, 1)]),
    );
    const parcial = computeObjectives(
      [aggregate(1, { byCiv: veinticuatro })],
      DEFAULT_RULESET,
      [],
    );

    expect(optionById(parcial.options, PADRE).beneficiaries).toEqual([]);
    expect(optionById(parcial.options, PADRE).ranking[0]).toMatchObject({ value: 24, eligible: false });
    expect(parcial.pointsByPlayer.get("p1")?.earned ?? []).not.toContain(PADRE);

    const completo = new Map(CIVILIZATION_IDS.map((id) => [id, civ(5, 5, 1)]));
    const cerrado = computeObjectives([aggregate(1, { byCiv: completo })], DEFAULT_RULESET, []);

    expect(cerrado.pointsByPlayer.get("p1")?.awards[PADRE]).toEqual({ points: 50, count: 1 });
    expect(optionById(cerrado.options, PADRE).ranking[0]).toMatchObject({ value: 25, eligible: true });
  });

  it("el hijo se repite y declara sus puntos por unidad; el padre no se repite", () => {
    expect(objectiveRepeatable(HIJO)).toBe(true);
    expect(objectiveRepeatable(PADRE)).toBe(false);
    expect(definition(HIJO).pointsPerUnit).toBe(1);
    expect(definition(HIJO).points).toBe(5);
    expect(definition(PADRE).pointsPerUnit).toBeUndefined();
  });

  it("los dos tienen premio fijo, así que entran en la suma nominal", () => {
    expect(hasFixedPrize(definition(HIJO))).toBe(true);
    expect(hasFixedPrize(definition(PADRE))).toBe(true);
  });
});

describe("familia Avance relámpago: el padre paga el extra con los tres avances", () => {
  const PADRE = AVANCE_RELAMPAGO_ID;

  it("el padre existe, no tiene cabeza y agrupa a los tres avances", () => {
    const head = definition(PADRE);

    expect(head.parent).toBeNull();
    expect(head.group).toBe("hazanas");
    expect(head.metric).toBe("subobjetivos");
    expect(head.target).toBe(3);

    for (const id of [FAST_FEUDAL_ID, FAST_CASTLE_ID, FAST_IMPERIAL_ID]) {
      expect(definition(id).parent, id).toBe(PADRE);
    }
  });

  it("con dos de los tres avances no cobra el padre", () => {
    const players = [aggregate(1, { fastFeudal: 1, fastCastle: 1, fastImperial: 0 })];
    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);
    const padre = optionById(options, PADRE);

    expect(padre.beneficiaries).toEqual([]);
    expect(padre.ranking[0]).toMatchObject({ value: 2, eligible: false });
    expect(pointsByPlayer.get("p1")?.earned ?? []).not.toContain(PADRE);
  });

  it("con los tres cobra 9 una sola vez y queda completado", () => {
    const players = [aggregate(1, { fastFeudal: 1, fastCastle: 2, fastImperial: 1 })];
    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);

    expect(pointsByPlayer.get("p1")?.awards[PADRE]).toEqual({ points: 9, count: 1 });
    expect(optionById(options, PADRE).beneficiaries).toHaveLength(1);
    expect(optionById(options, PADRE).ranking[0]).toMatchObject({ value: 3, eligible: true });
  });

  it("el padre no se repite y reparte un premio fijo", () => {
    expect(objectiveRepeatable(PADRE)).toBe(false);
    expect(hasFixedPrize(definition(PADRE))).toBe(true);
  });
});

describe("familia Tira y afloja: el padre paga el extra con los dos retos", () => {
  const PADRE = TIRA_Y_AFLOJA_ID;

  it("el padre existe, no tiene cabeza y agrupa a Agresor y Estratega", () => {
    const head = definition(PADRE);

    expect(head.parent).toBeNull();
    expect(head.group).toBe("hazanas");
    expect(head.metric).toBe("subobjetivos");
    expect(head.target).toBe(2);

    for (const id of ["agresor", "estratega"]) {
      expect(definition(id).parent, id).toBe(PADRE);
    }
  });

  it("con solo uno de los dos hijos no cobra el padre", () => {
    const players = [aggregate(1, { shortWins: 3, longWins: 1 })];
    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);
    const padre = optionById(options, PADRE);

    expect(padre.beneficiaries).toEqual([]);
    expect(padre.ranking[0]).toMatchObject({ value: 1, eligible: false });
    expect(pointsByPlayer.get("p1")?.earned ?? []).not.toContain(PADRE);
  });

  it("con los dos cobra 24 una sola vez y queda completado", () => {
    const players = [aggregate(1, { shortWins: 3, longWins: 4 })];
    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);

    expect(pointsByPlayer.get("p1")?.awards[PADRE]).toEqual({ points: 24, count: 1 });
    expect(optionById(options, PADRE).beneficiaries).toHaveLength(1);
    expect(optionById(options, PADRE).ranking[0]).toMatchObject({ value: 2, eligible: true });
  });

  it("el padre no se repite y reparte un premio fijo", () => {
    expect(objectiveRepeatable(PADRE)).toBe(false);
    expect(hasFixedPrize(definition(PADRE))).toBe(true);
  });
});

describe("hasFixedPrize: qué cuenta la suma nominal", () => {
  it("todo el catálogo reparte un premio fijo menos el objetivo de victorias", () => {
    const sinPremio = OBJECTIVE_DEFINITIONS.filter((item) => !hasFixedPrize(item));

    expect(sinPremio.map((item) => item.id)).toEqual([VICTORIAS_ID]);
  });

  it("los objetivos con tope sí cuentan, incluido `por-tierra-y-agua`", () => {
    // Su tope es el tamaño del pool y solo se conoce al calcular, pero el premio es
    // fijo: no crece con las partidas.
    expect(hasFixedPrize(definition(POR_TIERRA_ID))).toBe(true);
    expect(hasFixedPrize(definition(IMPARABLE_ID))).toBe(true);
    expect(hasFixedPrize(definition("rey-1v1"))).toBe(true);
    expect(hasFixedPrize(definition(VICTORIAS_ID))).toBe(false);
  });

  it("la suma nominal es la base fija de 3.278 más los días de la ventana", () => {
    // Es la cifra de `docs/OBJETIVOS.md`: `victorias` queda fuera porque reparte por
    // victoria y sin tope, e `imparable` no suma su respaldo de 14 sino los días de la
    // ventana. Con la ventana por defecto de 30 días son 3.308.
    const baseSinImparable = OBJECTIVE_DEFINITIONS.filter(
      (item) => hasFixedPrize(item) && item.id !== IMPARABLE_ID,
    ).reduce((sum, item) => sum + item.points, 0);

    expect(baseSinImparable).toBe(3278);
    expect(baseSinImparable + imparableDays(DEFAULT_RULESET.window)).toBe(3308);
  });
});

describe("objectiveRepeatable: qué objetivos se cobran más de una vez", () => {
  it("solo `victorias` e `imparable` se repiten", () => {
    expect(objectiveRepeatable(VICTORIAS_ID)).toBe(true);
    expect(objectiveRepeatable(IMPARABLE_ID)).toBe(true);
  });

  it("ni las competiciones ni los logros de una sola vez se repiten", () => {
    expect(objectiveRepeatable("loco-por-ganar")).toBe(false);
    expect(objectiveRepeatable("lider-japanese")).toBe(false);
    expect(objectiveRepeatable(POR_TIERRA_ID)).toBe(false);
  });

  it("un id desconocido no se repite", () => {
    expect(objectiveRepeatable("objetivo-que-no-existe")).toBe(false);
  });
});

describe("por tierra y agua: cubre cada mapa del pool", () => {
  it("solo se completa cuando todos los mapas del pool llegan al mínimo", () => {
    const completo = aggregate(1, {
      byMap: new Map([
        ["Gorge", 3],
        ["Dry Arabia", 3],
      ]),
    });
    const parcial = aggregate(2, {
      byMap: new Map([
        ["Gorge", 3],
        ["Dry Arabia", 1],
      ]),
    });

    const { options } = computeObjectives([completo, parcial], DEFAULT_RULESET, [
      "Gorge",
      "Dry Arabia",
    ]);
    const objetivo = optionById(options, "por-tierra-y-agua");

    expect(objetivo.target).toEqual({ unit: "mapas", value: 2 });
    expect(playerIds(objetivo.beneficiaries)).toEqual([1]);
    expect(objetivo.ranking.find((c) => c.profileId === 2)?.value).toBe(1);
  });

  it("publica los mapas que faltan, con las partidas que faltan en cada uno", () => {
    // `missing` es 1..3 y los mapas completos no aparecen; el umbral por mapa no se
    // publica porque el dato ya va masticado. El jugador tiene `Gorge` completo, que
    // es lo que le mete en el ranking del objetivo.
    const jugador = aggregate(2, {
      byMap: new Map([
        ["Gorge", 3],
        ["Dry Arabia", 2],
        ["Baltic", 1],
        ["Atacama", 0],
      ]),
    });

    const { options } = computeObjectives([jugador], DEFAULT_RULESET, [
      "Gorge",
      "Dry Arabia",
      "Baltic",
      "Atacama",
      "Nagari",
    ]);
    const contender = optionById(options, "por-tierra-y-agua").ranking[0];

    expect(contender.mapGaps).toEqual([
      { map: "Dry Arabia", missing: 1 },
      { map: "Baltic", missing: 2 },
      // `Atacama` y `Nagari` empatan a 3 faltantes: el orden del pool los deja en el
      // mismo orden en que están en el pool.
      { map: "Atacama", missing: 3 },
      { map: "Nagari", missing: 3 },
    ]);
  });

  it("los objetivos que no son de mapas no publican avance por mapa", () => {
    const jugador = aggregate(1, {
      wins: 3,
      rewardedWins: 3,
      matches: 4,
      byCiv: new Map([["french", civ(3, 3)]]),
    });
    const { options } = computeObjectives([jugador], DEFAULT_RULESET, ["Gorge"]);

    expect(optionById(options, VICTORIAS_ID).ranking[0].mapGaps).toBeUndefined();
    expect(optionById(options, "lider-french").ranking[0].mapGaps).toBeUndefined();
    expect(optionById(options, "masterizando-french").holder?.mapGaps).toBeUndefined();
  });
});

describe("objetivos de racha actual", () => {
  it("imbatible muestra la racha actual: con 4 victorias y una derrota, el avance baja a 0", () => {
    const players = [
      // Mejor racha histórica 4, pero la última partida se perdió.
      aggregate(1, { streak: 4, currentStreak: -1, matches: 5, wins: 4 }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);
    const imbatible = optionById(options, "imbatible");
    const contender = imbatible.ranking.find((c) => c.profileId === 1);

    expect(contender?.value).toBe(0);
    expect(contender?.eligible).toBe(false);
    expect(imbatible.beneficiaries).toEqual([]);
    expect(pointsByPlayer.get("p1")?.earned ?? []).not.toContain("imbatible");
  });

  it("imbatible refleja la racha actual 2 aunque la mejor histórica sea 4", () => {
    const players = [
      aggregate(1, { streak: 4, currentStreak: 2, matches: 7, wins: 5 }),
    ];

    const { options } = computeObjectives(players, DEFAULT_RULESET, []);
    const imbatible = optionById(options, "imbatible");
    const contender = imbatible.ranking.find((c) => c.profileId === 1);

    expect(contender?.value).toBe(2);
    expect(contender?.eligible).toBe(false);
    expect(imbatible.beneficiaries).toEqual([]);
  });

  it("imbatible conserva el premio conseguido a 5 aunque después se rompa la racha", () => {
    const players = [
      aggregate(1, {
        streak: 5,
        streakEndsAt: 900,
        currentStreak: -2,
        matches: 8,
        wins: 5,
      }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);
    const imbatible = optionById(options, "imbatible");
    const contender = imbatible.ranking.find((c) => c.profileId === 1);

    expect(playerIds(imbatible.beneficiaries)).toEqual([1]);
    expect(contender?.value).toBe(5);
    expect(contender?.eligible).toBe(true);
    expect(pointsByPlayer.get("p1")?.awards.imbatible).toEqual({ points: 32, count: 1 });
  });

  it("bienhadado sigue usando la racha más larga del torneo", () => {
    const players = [
      aggregate(1, { streak: 4, currentStreak: -1, matches: 5, wins: 4 }),
    ];

    const { options } = computeObjectives(players, DEFAULT_RULESET, []);
    const bienhadado = optionById(options, "bienhadado");

    expect(bienhadado.holder?.profileId).toBe(1);
    expect(bienhadado.holder?.value).toBe(4);
  });

  it("ansioso usa la racha actual de APM y conserva el premio tras romperla", () => {
    const players = [
      // Ya conseguido con racha de 3: la última partida rompió la racha, pero cobra.
      aggregate(1, { apmStreak: 3, apmStreakEndsAt: 500, currentApmStreak: 0, matches: 6, wins: 2 }),
      // Con 2 seguidas aparece en el ranking pero no cobra.
      aggregate(2, { apmStreak: 2, apmStreakEndsAt: 400, currentApmStreak: 2, matches: 5, wins: 4 }),
      // Mejor racha 2 pero actual 0: se muestra a 0 sin cobrar.
      aggregate(3, { apmStreak: 2, apmStreakEndsAt: 600, currentApmStreak: 0, matches: 7, wins: 3 }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);

    const ansioso = optionById(options, ANSIOSO_ID);

    expect(ansioso.kind).toBe("achievement");
    expect(ansioso.group).toBe("racha");
    expect(ansioso.target).toEqual({ unit: "racha-partidas", value: 3 });
    expect(ansioso.points).toBe(6);
    expect(playerIds(ansioso.beneficiaries)).toEqual([1]);
    expect(ansioso.ranking.find((c) => c.profileId === 1)?.value).toBe(3);
    expect(ansioso.ranking.find((c) => c.profileId === 2)?.value).toBe(2);
    expect(ansioso.ranking.find((c) => c.profileId === 2)?.eligible).toBe(false);
    expect(ansioso.ranking.find((c) => c.profileId === 3)?.value).toBe(0);
    expect(ansioso.ranking.find((c) => c.profileId === 3)?.eligible).toBe(false);
    expect(pointsByPlayer.get("p1")?.awards[ANSIOSO_ID]).toEqual({ points: 6, count: 1 });
    expect(pointsByPlayer.get("p3")?.earned ?? []).not.toContain(ANSIOSO_ID);
  });
});

describe("los objetivos del summary", () => {

  it("los tres avance-relampago-* se cobran con una sola partida", () => {
    const players = [
      aggregate(1, { fastFeudal: 2, fastCastle: 1, fastImperial: 0, matches: 6 }),
      aggregate(2, { fastFeudal: 0, fastCastle: 0, fastImperial: 0, matches: 3 }),
    ];

    const { options } = computeObjectives(players, DEFAULT_RULESET, []);

    const esperado = [
      [FAST_FEUDAL_ID, 3, 2],
      [FAST_CASTLE_ID, 6, 1],
    ] as const;

    for (const [id, points, value] of esperado) {
      const option = optionById(options, id);

      expect(option.group, id).toBe("hazanas");
      expect(option.target, id).toEqual({ unit: "partidas", value: 1 });
      expect(option.points, id).toBe(points);
      expect(option.ranking.find((c) => c.profileId === 1)?.value, id).toBe(value);
      expect(playerIds(option.beneficiaries), id).toEqual([1]);
    }

    // Sin imperial rápido, el objetivo existe pero no lo cobra nadie.
    const imperial = optionById(options, FAST_IMPERIAL_ID);
    expect(imperial.points).toBe(9);
    expect(imperial.beneficiaries).toEqual([]);
    expect(imperial.ranking).toEqual([]);
  });

  it("defensor-del-pueblo se cobra con una partida larga con pocas bajas", () => {
    const players = [
      aggregate(1, { defenderMatches: 1, matches: 4 }),
      aggregate(2, { defenderMatches: 0, matches: 4 }),
    ];

    const { options, pointsByPlayer } = computeObjectives(players, DEFAULT_RULESET, []);
    const defensor = optionById(options, DEFENDER_ID);

    expect(defensor.group).toBe("hazanas");
    expect(defensor.target).toEqual({ unit: "partidas", value: 1 });
    expect(defensor.points).toBe(12);
    expect(playerIds(defensor.beneficiaries)).toEqual([1]);
    expect(pointsByPlayer.get("p2")?.earned ?? []).not.toContain(DEFENDER_ID);
  });
});

describe("apmRunStreak", () => {
  function games(...apms: (number | null)[]): { apm: number | null; finishedAtMs: number }[] {
    return apms.map((apm, index) => ({ apm, finishedAtMs: (index + 1) * 100 }));
  }

  it("sin partidas devuelve racha 0", () => {
    expect(apmRunStreak([])).toEqual({ streak: 0, endsAt: 0, current: 0 });
  });

  it("tres partidas seguidas por encima del umbral son una racha de 3", () => {
    expect(apmRunStreak(games(120, 130, 200))).toEqual({
      streak: 3,
      endsAt: 300,
      current: 3,
    });
  });

  it("se queda con la racha más larga para el premio y la última para el avance", () => {
    expect(apmRunStreak(games(150, 150, 150, 90, 150))).toEqual({
      streak: 3,
      endsAt: 300,
      current: 1,
    });
  });

  it("una partida sin summary rompe la racha: no se sabe si cumplía", () => {
    // Las tres primeras van seguidas por encima del umbral, pero la cuarta no tiene
    // summary: encadenarlas sería inventarse el APM de esa partida.
    expect(apmRunStreak(games(150, 150, null, 150, 150))).toEqual({
      streak: 2,
      endsAt: 200,
      current: 2,
    });
  });

  it("una partida con APM bajo o sin summary al final deja la racha actual a 0", () => {
    expect(apmRunStreak(games(150, 150, 150, 90))).toEqual({
      streak: 3,
      endsAt: 300,
      current: 0,
    });
    expect(apmRunStreak(games(150, 150, 150, null))).toEqual({
      streak: 3,
      endsAt: 300,
      current: 0,
    });
  });

  it("justo por debajo del umbral no cuenta", () => {
    expect(apmRunStreak(games(150, 119, 150))).toEqual({
      streak: 1,
      endsAt: 100,
      current: 1,
    });
  });
});

describe("matchAchievements", () => {
  /** Una fila con los ocho campos que mira la función; solo `apm` viene informado. */
  function row(overrides: Partial<Parameters<typeof matchAchievements>[0]> = {}) {
    return {
      apm: 120,
      durationSeconds: null,
      feudalAgeSeconds: null,
      castleAgeSeconds: null,
      imperialAgeSeconds: null,
      villagersLost: null,
      gildedVillagersLost: null,
      mountedVillagersLost: null,
      ...overrides,
    };
  }

  it("una partida sin summary no cumple ninguna hazaña", () => {
    expect(matchAchievements(row({ apm: null }))).toEqual({
      fastFeudal: false,
      fastCastle: false,
      fastImperial: false,
      defender: false,
    });
  });

  it("con `apm` nulo no cumple ninguna hazaña aunque tenga contadores y edades", () => {
    // Un resumen vacío antiguo pudo guardar ceros y edades; sin `apm` no hay resumen
    // y no puede conceder `defensor-del-pueblo` ni las llegadas rápidas.
    expect(
      matchAchievements(
        row({
          apm: null,
          durationSeconds: 1200,
          feudalAgeSeconds: 100,
          castleAgeSeconds: 300,
          imperialAgeSeconds: 900,
          villagersLost: 0,
          gildedVillagersLost: 0,
          mountedVillagersLost: 0,
        }),
      ),
    ).toEqual({
      fastFeudal: false,
      fastCastle: false,
      fastImperial: false,
      defender: false,
    });
  });

  it("las edades se comparan en estricto: 4, 9 y 16 minutos son el límite", () => {
    expect(matchAchievements(row({ feudalAgeSeconds: 239 })).fastFeudal).toBe(true);
    expect(matchAchievements(row({ feudalAgeSeconds: 240 })).fastFeudal).toBe(false);
    expect(matchAchievements(row({ castleAgeSeconds: 539 })).fastCastle).toBe(true);
    expect(matchAchievements(row({ castleAgeSeconds: 540 })).fastCastle).toBe(false);
    expect(matchAchievements(row({ imperialAgeSeconds: 959 })).fastImperial).toBe(true);
    expect(matchAchievements(row({ imperialAgeSeconds: 960 })).fastImperial).toBe(false);
  });

  it("defensor exige partida de 15 minutos o más y las tres cuentas por debajo del tope", () => {
    const defensiva = row({
      durationSeconds: 900,
      villagersLost: 2,
      gildedVillagersLost: 1,
      mountedVillagersLost: 0,
    });

    expect(matchAchievements(defensiva).defender).toBe(true);
    // Cada condición por separado lo tumba.
    expect(matchAchievements({ ...defensiva, durationSeconds: 899 }).defender).toBe(false);
    expect(matchAchievements({ ...defensiva, villagersLost: 3 }).defender).toBe(false);
    expect(matchAchievements({ ...defensiva, gildedVillagersLost: 2 }).defender).toBe(false);
    expect(matchAchievements({ ...defensiva, mountedVillagersLost: 1 }).defender).toBe(false);
    // Y una pérdida sin leer no se puede dar por buena.
    expect(matchAchievements({ ...defensiva, mountedVillagersLost: null }).defender).toBe(false);
  });
});

describe("objectiveStanding", () => {
  function contender(profileId: number, value: number): ObjectiveContender {
    return {
      profileId,
      name: `Jugador ${profileId}`,
      avatarUrl: null,
      profileUrl: `https://aoe4world.com/players/${profileId}`,
      value,
      matches: value,
      eligible: true,
      detail: null,
    };
  }

  const ranking = [contender(1, 50), contender(2, 40), contender(3, 30)];

  it("el líder está en la posición 1 y a distancia 0", () => {
    expect(objectiveStanding(ranking, 1)).toEqual({ position: 1, distance: 0 });
  });

  it("un participante intermedio tiene su puesto y la diferencia con el líder", () => {
    expect(objectiveStanding(ranking, 3)).toEqual({ position: 3, distance: 20 });
  });

  it("fuera del ranking no se inventa ni posición ni distancia", () => {
    expect(objectiveStanding(ranking, 99)).toEqual({ position: null, distance: null });
  });

  it("un ranking vacío no da posición a nadie", () => {
    expect(objectiveStanding([], 1)).toEqual({ position: null, distance: null });
  });
});

describe("catálogo de puntos", () => {
  it("las cabezas de familia de civilización llevan el importe del extra por totalidad", () => {
    // Importes explícitos de la propuesta de la organización (issue 211): no son
    // redondeos de la hoja y no dependen del número de civilizaciones.
    expect(OBJECTIVE_POINTS[POLIFACETICO_ID]).toBe(134);
    expect(OBJECTIVE_POINTS[JUGON_ID]).toBe(69);
  });

  it("cada objetivo tiene puntos positivos y una única definición", () => {
    for (const [id, points] of Object.entries(OBJECTIVE_POINTS)) {
      expect(points, `puntos de ${id}`).toBeGreaterThan(0);
    }
  });

  it("el catálogo tiene 122 objetivos", () => {
    expect(OBJECTIVE_COUNT).toBe(OBJECTIVE_DEFINITIONS.length);
    expect(OBJECTIVE_COUNT).toBe(122);
  });

  it("incluye las civilizaciones del DLC y sus familias cuentan 25", () => {
    const ids = new Set(OBJECTIVE_DEFINITIONS.map((item) => item.id));

    for (const id of ["masterizando-scots", "lider-vikings", "acolito-scots"]) {
      expect(ids.has(id), id).toBe(true);
    }

    for (const id of [POLIFACETICO_ID, JUGON_ID]) {
      expect(OBJECTIVE_DEFINITIONS.find((item) => item.id === id)?.target, id).toBe(25);
    }
  });

  it("las competiciones dicen en su descripción cómo se desempata", () => {
    // Es el desempate 2 de `docs/OBJETIVOS.md`, y va en la tarjeta porque decide
    // quién cobra.
    const conDesempate = ["loco-por-ganar", "bienhadado", "rey-1v1", "masterizando-japanese"];

    for (const id of conDesempate) {
      expect(OBJECTIVE_DEFINITIONS.find((item) => item.id === id)?.description, id).toContain(
        "En caso de empate, lo cobra quien alcanzó esa cifra antes.",
      );
    }
  });
});

describe("nombres visibles de las familias de civilización", () => {
  /** Definición del catálogo por id: cada familia de civilización trae una por civ. */
  function definition(id: string) {
    return OBJECTIVE_DEFINITIONS.find((item) => item.id === id);
  }

  it("los 25 masterizando-<civ> se llaman «Dominador <civ>»", () => {
    // Solo cambia el nombre visible: el id queda persistido en los puntos ya
    // publicados, así que se sigue construyendo con el id de la civilización.
    const dominadores = OBJECTIVE_DEFINITIONS.filter((item) =>
      item.id.startsWith("masterizando-"),
    );

    expect(dominadores).toHaveLength(CIVILIZATIONS.length);
    expect(dominadores).toHaveLength(25);

    for (const civ of CIVILIZATIONS) {
      const item = definition(`masterizando-${civ.id}`);

      expect(item, `masterizando-${civ.id}`).toBeDefined();
      expect(item?.label, `masterizando-${civ.id}`).toBe(`Dominador ${civ.name}`);
    }
  });

  it("ningún label del catálogo dice «Masterizando»", () => {
    const conNombreViejo = OBJECTIVE_DEFINITIONS.filter((item) =>
      item.label.includes("Masterizando"),
    );

    expect(conNombreViejo.map((item) => item.id)).toEqual([]);
  });

  it("la familia maestro conserva «Maestro <civ>» y «Maestro de todas las civilizaciones»", () => {
    expect(definition("maestro")?.label).toBe("Maestro de todas las civilizaciones");

    for (const civ of CIVILIZATIONS) {
      const item = definition(`maestro-${civ.id}`);

      expect(item, `maestro-${civ.id}`).toBeDefined();
      expect(item?.label, `maestro-${civ.id}`).toBe(`Maestro ${civ.name}`);
    }
  });

  it("el nombre de un masterizando-<civ> no se confunde con el de su maestro-<civ>", () => {
    for (const civ of CIVILIZATIONS) {
      const dominador = definition(`masterizando-${civ.id}`)?.label;
      const maestro = definition(`maestro-${civ.id}`)?.label;

      expect(dominador, `masterizando-${civ.id}`).not.toBe(maestro);
      expect(dominador?.startsWith("Maestro"), `masterizando-${civ.id}`).toBe(false);
    }
  });
});

describe("snapshot de la vista de objetivos", () => {
  /** Documento guardado mínimo y válido: `ObjectiveView` más la marca de forma. */
  function snapshot(overrides: Record<string, unknown> = {}) {
    return {
      snapshotVersion: OBJECTIVES_SNAPSHOT_VERSION,
      fingerprint: "00000000",
      ruleSetVersion: RULESET_VERSION,
      rule: "regla",
      pointsPerWin: 2,
      window: { from: "2026-09-15T00:00:00.000Z", to: null },
      mapPool: ["Gorge"],
      options: [{ id: "loco-por-ganar", ranking: [], beneficiaries: [] }],
      ...overrides,
    };
  }

  it("un documento válido se devuelve como vista", () => {
    const view = readObjectivesSnapshotValue(snapshot(), RULESET_VERSION);

    expect(view).not.toBeNull();
    expect(view?.ruleSetVersion).toBe(RULESET_VERSION);
    expect(view?.mapPool).toEqual(["Gorge"]);
    expect(view?.options.map((option) => option.id)).toEqual(["loco-por-ganar"]);
  });

  it("sin la marca de forma o con otra se cae al cómputo en vivo", () => {
    expect(
      readObjectivesSnapshotValue(
        snapshot({ snapshotVersion: OBJECTIVES_SNAPSHOT_VERSION + 1 }),
        RULESET_VERSION,
      ),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: undefined }), RULESET_VERSION),
    ).toBeNull();
  });

  it("un snapshot de la forma anterior no vale: la vista cambió de forma", () => {
    // La v2 añadió `count` a los beneficiarios y `mapGaps` al contendiente de
    // `por-tierra-y-agua`, la v3 el catálogo de 88 objetivos (los cinco del
    // summary), la v4 el de 94 (Vikingos y Escoceses), la v5 el de 120 con el
    // campo `pointsPerUnit` (familia `maestro`) y la v6 el de 122 con las familias
    // de hazañas `avance-relampago` y `tira-y-afloja`; la v7 cambió el valor de la
    // racha actual en `imbatible` y `ansioso`, la v8 el orden de la cadena de
    // desempate y la v9 el tope de `imparable` dependiente de la ventana: un documento
    // viejo se rechaza y la vista se recalcula en vivo, que es lo que evita publicar
    // un reparto o un ranking desfasados. La v10 tampoco cambia la forma, pero invalida
    // la anterior porque el nombre visible de los `masterizando-*` pasa a «Dominador
    // <civ>»: un documento v9 guardado conservaría el nombre viejo y se sirve el
    // cómputo en vivo con el nuevo.
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 1 }), RULESET_VERSION),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 2 }), RULESET_VERSION),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 3 }), RULESET_VERSION),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 4 }), RULESET_VERSION),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 5 }), RULESET_VERSION),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 6 }), RULESET_VERSION),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 7 }), RULESET_VERSION),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 8 }), RULESET_VERSION),
    ).toBeNull();
    // La v9 se guardó con el nombre viejo de los `masterizando-*`: se rechaza aunque
    // la forma sea idéntica, para no seguir sirviendo «Masterizando …» desde la caché.
    expect(
      readObjectivesSnapshotValue(snapshot({ snapshotVersion: 9 }), RULESET_VERSION),
    ).toBeNull();
    expect(OBJECTIVES_SNAPSHOT_VERSION).toBe(10);
  });

  it("un snapshot de otra versión de las reglas no vale", () => {
    expect(
      readObjectivesSnapshotValue(snapshot({ ruleSetVersion: RULESET_VERSION - 1 }), RULESET_VERSION),
    ).toBeNull();
  });

  it("rechaza lo que no es un objeto", () => {
    expect(readObjectivesSnapshotValue(null, RULESET_VERSION)).toBeNull();
    expect(readObjectivesSnapshotValue("vista", RULESET_VERSION)).toBeNull();
    expect(readObjectivesSnapshotValue([], RULESET_VERSION)).toBeNull();
  });

  it("rechaza unas opciones que no son lista o una ventana ilegible", () => {
    expect(readObjectivesSnapshotValue(snapshot({ options: {} }), RULESET_VERSION)).toBeNull();
    expect(readObjectivesSnapshotValue(snapshot({ window: { to: null } }), RULESET_VERSION)).toBeNull();
  });

  it("rechaza una opción sin id, ranking o beneficiarios", () => {
    expect(
      readObjectivesSnapshotValue(
        snapshot({ options: [{ ranking: [], beneficiaries: [] }] }),
        RULESET_VERSION,
      ),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(
        snapshot({ options: [{ id: "x", beneficiaries: [] }] }),
        RULESET_VERSION,
      ),
    ).toBeNull();
    expect(
      readObjectivesSnapshotValue(snapshot({ options: [{ id: "x", ranking: [] }] }), RULESET_VERSION),
    ).toBeNull();
  });

  it("no valida de más: un campo desconocido no invalida el snapshot", () => {
    expect(
      readObjectivesSnapshotValue(snapshot({ extra: "lo que sea" }), RULESET_VERSION),
    ).not.toBeNull();
  });
});

describe("objectivesSnapshotFingerprint", () => {
  function view(overrides: Partial<ObjectiveView> = {}): ObjectiveView {
    return {
      ruleSetVersion: RULESET_VERSION,
      rule: "regla",
      pointsPerWin: 2,
      window: { from: "2026-09-15T00:00:00.000Z", to: null },
      mapPool: ["Gorge"],
      options: [],
      ...overrides,
    };
  }

  it("es estable para la misma vista", () => {
    expect(objectivesSnapshotFingerprint(view())).toBe(objectivesSnapshotFingerprint(view()));
  });

  it("cambia cuando cambia cualquier parte de la vista", () => {
    const base = objectivesSnapshotFingerprint(view());

    expect(objectivesSnapshotFingerprint(view({ pointsPerWin: 3 }))).not.toBe(base);
    expect(objectivesSnapshotFingerprint(view({ mapPool: ["Gorge", "Dry Arabia"] }))).not.toBe(base);
    expect(
      objectivesSnapshotFingerprint(view({ window: { from: "2026-09-16T00:00:00.000Z", to: null } })),
    ).not.toBe(base);
    // Desactivar un objetivo quita su opción de la vista, y el snapshot tiene que
    // reescribirse: si la huella no cambiara, la web seguiría publicando un objetivo
    // apagado hasta el siguiente recálculo con novedades.
    expect(
      objectivesSnapshotFingerprint(
        view({
          options: [
            {
              id: "loco-por-ganar",
              group: "actividad",
              kind: "competition",
              label: "Loco por ganar",
              description: "…",
              metric: "partidas",
              points: 25,
              parent: null,
              holder: null,
              ranking: [],
              beneficiaries: [],
              target: null,
            },
          ],
        }),
      ),
    ).not.toBe(base);
  });
});
