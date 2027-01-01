import { describe, expect, it } from "vitest";

import { ObjectKind } from "@/generated/prisma/enums";
import {
  diagnoseThrowBlock,
  filterLosableAwardsByActiveKind,
  MANUAL_GRANT_KINDS,
  OBJECT_CATALOG,
  OBJECT_KINDS,
  isManualGrantKind,
  isMatchBlocked,
  isSacredWinReason,
  isSurrenderWinReason,
  objectBadgeDescription,
  objectDay,
  objectKindForWinReason,
  objectLost,
  objectOrigin,
  objectPenaltyText,
  objectsModeActivationBlocked,
  pickDailyAwards,
  pickPenalty,
  reconcileAwardWinners,
  removePendingAwardDays,
  returnProbability,
  returnWouldDuplicateKind,
  sameKindBlocked,
  sameTargetBlocked,
  throwReturnProbability,
  type AwardMatch,
} from "@/lib/objects";

/**
 * Los objetos utilizables.
 *
 * Todo lo que se prueba aquí es puro: las fechas y el azar entran por parámetro y
 * no hay base de datos, red ni reloj. Los casos están escritos con fechas UTC
 * explícitas para que el día UTC no dependa del huso de la máquina que ejecuta los
 * tests.
 */

function at(iso: string): Date {
  return new Date(iso);
}

describe("objectsModeActivationBlocked", () => {
  it("rechaza encender el modo con la edición ya empezada", () => {
    expect(
      objectsModeActivationBlocked({ actual: false, next: true, editionStarted: true }),
    ).toBe(true);
  });

  it("deja encenderlo antes de que la edición empiece", () => {
    expect(
      objectsModeActivationBlocked({ actual: false, next: true, editionStarted: false }),
    ).toBe(false);
  });

  it("nunca bloquea apagarlo, ni reescribir el valor que ya hay", () => {
    expect(
      objectsModeActivationBlocked({ actual: true, next: false, editionStarted: true }),
    ).toBe(false);
    expect(
      objectsModeActivationBlocked({ actual: true, next: true, editionStarted: true }),
    ).toBe(false);
    expect(
      objectsModeActivationBlocked({ actual: false, next: false, editionStarted: true }),
    ).toBe(false);
  });
});

describe("sameKindBlocked", () => {
  const aplicado = (
    kind: ObjectKind,
    holderId: string,
    iso: string,
    pending: boolean,
    disadvantageActive = pending,
  ) => ({ kind, holderId, at: at(iso), pending, disadvantageActive });

  it("bloquea si el objetivo ya tiene una desventaja activa del mismo tipo, aunque sea de otro día", () => {
    const aplicados = [aplicado(ObjectKind.RELIQUIA, "ana", "2026-11-03T22:00:00.000Z", true)];

    expect(sameKindBlocked(aplicados, ObjectKind.RELIQUIA, "ana")).toBe(true);
  });

  it("no bloquea si el objetivo solo tiene un objeto del mismo tipo ganado sin lanzar, aunque sea del mismo día", () => {
    const aplicados = [
      aplicado(
        ObjectKind.RELIQUIA,
        "ana",
        "2026-11-04T09:00:00.000Z",
        true,
        false,
      ),
    ];

    expect(sameKindBlocked(aplicados, ObjectKind.RELIQUIA, "ana")).toBe(false);
  });

  it("no bloquea si el objeto recibido ya no tiene desventaja activa, aunque sea de hoy", () => {
    const aplicados = [aplicado(ObjectKind.MONEDA, "ana", "2026-11-04T09:00:00.000Z", false)];

    expect(sameKindBlocked(aplicados, ObjectKind.MONEDA, "ana")).toBe(false);
  });

  it("no bloquea si el objeto recibido es de otro día o de otro tipo", () => {
    const aplicados = [
      aplicado(ObjectKind.MONEDA, "ana", "2026-11-03T09:00:00.000Z", false),
      aplicado(ObjectKind.RELIQUIA, "ana", "2026-11-04T09:00:00.000Z", false),
    ];

    expect(sameKindBlocked(aplicados, ObjectKind.MONEDA, "ana")).toBe(false);
  });

  it("no bloquea a otro jugador ni cuenta lo que tiene otro tipo en su poder", () => {
    const aplicados = [aplicado(ObjectKind.RELIQUIA, "bea", "2026-11-04T09:00:00.000Z", true)];

    expect(sameKindBlocked(aplicados, ObjectKind.RELIQUIA, "ana")).toBe(false);
  });
});

describe("filterLosableAwardsByActiveKind", () => {
  const award = (kind: ObjectKind, heldSince: Date | null) => ({ kind, heldSince });

  it("oculta los objetos sin estrenar de un tipo que el portador ya tiene como desventaja activa", () => {
    const awards = [
      award(ObjectKind.MONEDA, null),
      award(ObjectKind.MONEDA, at("2026-11-03T09:00:00.000Z")),
      award(ObjectKind.RELIQUIA, null),
    ];

    expect(filterLosableAwardsByActiveKind(awards)).toEqual([awards[1], awards[2]]);
  });

  it("conserva los activos y los que no son del tipo bloqueado, y no muta la entrada", () => {
    const awards = [
      award(ObjectKind.MONEDA, null),
      award(ObjectKind.MONEDA, at("2026-11-03T09:00:00.000Z")),
      award(ObjectKind.MONUMENTO, at("2026-11-03T09:00:00.000Z")),
      award(ObjectKind.RELIQUIA, null),
    ];

    expect(filterLosableAwardsByActiveKind(awards)).toEqual([
      awards[1],
      awards[2],
      awards[3],
    ]);
    expect(awards).toHaveLength(4);
  });

  it("sin desventaja activa del mismo tipo no oculta nada", () => {
    const awards = [
      award(ObjectKind.MONEDA, null),
      award(ObjectKind.RELIQUIA, null),
    ];

    expect(filterLosableAwardsByActiveKind(awards)).toEqual(awards);
  });
});

describe("returnWouldDuplicateKind", () => {
  const aplicado = (
    kind: ObjectKind,
    holderId: string,
    iso: string,
    pending: boolean,
    disadvantageActive = pending,
  ) => ({ kind, holderId, at: at(iso), pending, disadvantageActive });

  it("bloquea si un objeto sin lanzar puede devolverse a quien ya tiene una desventaja activa del mismo tipo", () => {
    const aplicados = [
      aplicado(ObjectKind.MONEDA, "ana", "2026-11-03T09:00:00.000Z", true),
    ];

    expect(
      returnWouldDuplicateKind(aplicados, ObjectKind.MONEDA, "ana", false),
    ).toBe(true);
  });

  it("no bloquea si el objeto ya estaba activo o si no hay aplicaciones activas", () => {
    const aplicados = [
      aplicado(ObjectKind.MONEDA, "ana", "2026-11-03T09:00:00.000Z", true),
      aplicado(ObjectKind.RELIQUIA, "ana", "2026-11-03T09:00:00.000Z", true),
    ];

    expect(
      returnWouldDuplicateKind(aplicados, ObjectKind.MONEDA, "ana", true),
    ).toBe(false);
    expect(
      returnWouldDuplicateKind(aplicados, ObjectKind.RELIQUIA, "bea", false),
    ).toBe(false);
    expect(
      returnWouldDuplicateKind([], ObjectKind.MONEDA, "ana", false),
    ).toBe(false);
  });
});

describe("diagnoseThrowBlock", () => {
  const day = at("2026-11-04T12:00:00.000Z");
  const aplicado = (
    kind: ObjectKind,
    holderId: string,
    iso: string,
    pending: boolean,
    disadvantageActive = pending,
  ) => ({ kind, holderId, at: at(iso), pending, disadvantageActive });

  it("sin bloqueos devuelve null", () => {
    expect(
      diagnoseThrowBlock({
        kind: ObjectKind.MONEDA,
        throws: [],
        applications: [],
        toId: "ana",
        day,
        targetName: "Ana",
      }),
    ).toBeNull();
  });

  it("explica que ya le lanzaste este mismo objeto hoy", () => {
    const block = diagnoseThrowBlock({
      kind: ObjectKind.MONEDA,
      throws: [{ toId: "ana", at: at("2026-11-04T09:00:00.000Z") }],
      applications: [],
      toId: "ana",
      day,
      targetName: "Ana",
    });

    expect(block?.reason).toBe("same-object-today");
    expect(block?.text).toBe(
      "No puedes lanzarle «Moneda del Rey falsificada» a Ana: ya le lanzaste este mismo objeto hoy.",
    );
  });

  it("explica que ya tiene una desventaja activa de este tipo, aunque sea de otro día", () => {
    const block = diagnoseThrowBlock({
      kind: ObjectKind.MONEDA,
      throws: [],
      applications: [
        aplicado(ObjectKind.MONEDA, "ana", "2026-10-30T09:00:00.000Z", true),
      ],
      toId: "ana",
      day,
      targetName: "Ana",
    });

    expect(block?.reason).toBe("same-kind-active");
    expect(block?.text).toBe(
      "No puedes lanzarle «Moneda del Rey falsificada» a Ana: ya tiene una desventaja activa de ese tipo.",
    );
  });

  it("no bloquea si solo tiene un objeto de este tipo ganado sin lanzar", () => {
    expect(
      diagnoseThrowBlock({
        kind: ObjectKind.MONEDA,
        throws: [],
        applications: [
          aplicado(
            ObjectKind.MONEDA,
            "ana",
            "2026-11-04T09:00:00.000Z",
            true,
            false,
          ),
        ],
        toId: "ana",
        day,
        targetName: "Ana",
      }),
    ).toBeNull();
  });

  it("no bloquea si el objeto recibido ya no tiene desventaja activa", () => {
    expect(
      diagnoseThrowBlock({
        kind: ObjectKind.MONEDA,
        throws: [],
        applications: [aplicado(ObjectKind.MONEDA, "ana", "2026-11-04T08:00:00.000Z", false)],
        toId: "ana",
        day,
        targetName: "Ana",
      }),
    ).toBeNull();
  });

  it("prioriza el mismo objeto cuando coincide con una desventaja activa del mismo tipo", () => {
    const block = diagnoseThrowBlock({
      kind: ObjectKind.MONEDA,
      throws: [{ toId: "ana", at: at("2026-11-04T09:00:00.000Z") }],
      applications: [aplicado(ObjectKind.MONEDA, "ana", "2026-11-03T09:00:00.000Z", true)],
      toId: "ana",
      day,
      targetName: "Ana",
    });

    expect(block?.reason).toBe("same-object-today");
  });

  it("no bloquea por otro jugador, otro tipo o un objeto recibido otro día", () => {
    expect(
      diagnoseThrowBlock({
        kind: ObjectKind.MONEDA,
        throws: [{ toId: "bea", at: at("2026-11-04T09:00:00.000Z") }],
        applications: [
          aplicado(ObjectKind.MONEDA, "bea", "2026-11-04T09:00:00.000Z", true),
          aplicado(ObjectKind.RELIQUIA, "ana", "2026-11-04T09:00:00.000Z", true),
          aplicado(ObjectKind.MONEDA, "ana", "2026-11-03T09:00:00.000Z", false),
        ],
        toId: "ana",
        day,
        targetName: "Ana",
      }),
    ).toBeNull();
  });

  it("sin nombre del receptor usa una referencia genérica", () => {
    const block = diagnoseThrowBlock({
      kind: ObjectKind.MONUMENTO,
      throws: [{ toId: "ana", at: at("2026-11-04T09:00:00.000Z") }],
      applications: [],
      toId: "ana",
      day,
    });

    expect(block?.text).toContain("a ese jugador:");
  });
});

function match(overrides: Partial<AwardMatch> & { id: string }): AwardMatch {
  return {
    gameId: overrides.id,
    playerId: `p-${overrides.id}`,
    startedAt: at("2026-11-04T10:00:00.000Z"),
    winReason: "Conquest",
    durationSeconds: null,
    ...overrides,
  };
}

describe("objectDay", () => {
  it("lleva cualquier instante del día a la medianoche UTC", () => {
    expect(objectDay(at("2026-11-04T00:00:00.000Z")).toISOString()).toBe(
      "2026-11-04T00:00:00.000Z",
    );
    expect(objectDay(at("2026-11-04T23:59:59.999Z")).toISOString()).toBe(
      "2026-11-04T00:00:00.000Z",
    );
    // El borde superior ya es el día siguiente, no el anterior.
    expect(objectDay(at("2026-11-05T00:00:00.000Z")).toISOString()).toBe(
      "2026-11-05T00:00:00.000Z",
    );
  });

  it("usa el día UTC, no el del huso horario del proceso", () => {
    // 01:30 del día 5 en +02:00 son las 23:30 UTC del día 4.
    expect(objectDay(at("2026-11-05T01:30:00+02:00")).toISOString()).toBe(
      "2026-11-04T00:00:00.000Z",
    );
    // 23:30 del día 4 en -02:00 son las 01:30 UTC del día 5.
    expect(objectDay(at("2026-11-04T23:30:00-02:00")).toISOString()).toBe(
      "2026-11-05T00:00:00.000Z",
    );
  });

  it("no muta la fecha de entrada", () => {
    const input = at("2026-11-04T23:59:00.000Z");

    objectDay(input);

    expect(input.toISOString()).toBe("2026-11-04T23:59:00.000Z");
  });
});

describe("objectKindForWinReason", () => {
  it("mapea los motivos confirmados y los probables sin distinguir mayúsculas", () => {
    expect(objectKindForWinReason("Conquest")).toBe(ObjectKind.MONEDA);
    expect(objectKindForWinReason("conquest")).toBe(ObjectKind.MONEDA);
    expect(objectKindForWinReason("Conquista")).toBe(ObjectKind.MONEDA);
    expect(objectKindForWinReason("Elimination")).toBe(ObjectKind.MONEDA);

    expect(objectKindForWinReason("Sacred Victory")).toBe(ObjectKind.RELIQUIA);
    expect(objectKindForWinReason("SACRED VICTORY")).toBe(ObjectKind.RELIQUIA);
    expect(objectKindForWinReason("Religious Victory")).toBe(ObjectKind.RELIQUIA);
    expect(objectKindForWinReason("Victoria sagrada")).toBe(ObjectKind.RELIQUIA);

    expect(objectKindForWinReason("Wonder")).toBe(ObjectKind.MONUMENTO);
    expect(objectKindForWinReason("Maravilla")).toBe(ObjectKind.MONUMENTO);
  });

  it("tolera espacios de sobra alrededor del literal", () => {
    expect(objectKindForWinReason("  Sacred Victory  ")).toBe(ObjectKind.RELIQUIA);
  });

  it("lo que no mapea no da objeto: ni SURRENDER, ni desconocidos, ni null", () => {
    expect(objectKindForWinReason("Surrender")).toBeNull();
    expect(objectKindForWinReason("Military Victory")).toBeNull();
    expect(objectKindForWinReason("")).toBeNull();
    expect(objectKindForWinReason("   ")).toBeNull();
    expect(objectKindForWinReason(null)).toBeNull();
  });

  it("una rendición no da objeto, dure lo que dure", () => {
    // La regla de la retirada temprana se retiró: el resumen no permite saber cuánto
    // faltaba para la victoria sagrada o la maravilla. La duración ya no decide.
    expect(objectKindForWinReason("Surrender", 120)).toBeNull();
    expect(objectKindForWinReason("Surrender", 300)).toBeNull();
    expect(objectKindForWinReason("Resign", 240)).toBeNull();
    expect(objectKindForWinReason("retirada", 120)).toBeNull();
  });

  it("una rendición no crea premio en el día", () => {
    const awards = pickDailyAwards([
      match({ id: "m-retirada", playerId: "rapido", winReason: "Surrender", durationSeconds: 90 }),
    ]);

    expect(awards).toEqual([]);
  });
});

describe("removePendingAwardDays", () => {
  it("retiene las partidas de un jugador y día con una victoria pendiente de resumen", () => {
    const partidas = [
      match({ id: "ana-21", playerId: "ana", startedAt: at("2026-12-21T14:03:54.000Z") }),
      match({ id: "ana-22", playerId: "ana", startedAt: at("2026-12-22T10:00:00.000Z") }),
      match({ id: "bea-21", playerId: "bea", startedAt: at("2026-12-21T14:39:15.000Z") }),
    ];

    const settled = removePendingAwardDays(partidas, [
      { playerId: "ana", day: at("2026-12-21T00:00:00.000Z") },
    ]);

    expect(settled.map((item) => item.id)).toEqual(["ana-22", "bea-21"]);
  });

  it("normaliza el día UTC de la partida y del pendiente", () => {
    const partida = match({
      id: "m",
      playerId: "ana",
      startedAt: at("2026-12-21T23:30:00.000Z"),
    });

    expect(
      removePendingAwardDays([partida], [
        { playerId: "ana", day: at("2026-12-21T15:00:00.000Z") },
      ]),
    ).toEqual([]);
    expect(
      removePendingAwardDays([partida], [
        { playerId: "ana", day: at("2026-12-22T00:00:00.000Z") },
      ]),
    ).toHaveLength(1);
    expect(
      removePendingAwardDays([partida], [
        { playerId: "bea", day: at("2026-12-21T00:00:00.000Z") },
      ]),
    ).toHaveLength(1);
  });

  it("sin pendientes devuelve las candidatas intactas", () => {
    const partidas = [match({ id: "m-1" }), match({ id: "m-2" })];

    expect(removePendingAwardDays(partidas, [])).toEqual(partidas);
  });
});

describe("reconcileAwardWinners", () => {
  it("reasigna el premio a la victoria anterior cuando su resumen llega tarde", () => {
    // Caso Mr_Jayse del 21-dic: la primera victoria (266246604) llega después que
    // la tercera (266251808), que es la que creó el premio. La rendición intermedia
    // no da Moneda.
    const partidas = [
      match({
        id: "m-tarde",
        gameId: "266251808",
        playerId: "mr-jayse",
        winReason: "Elimination",
        startedAt: at("2026-12-21T14:39:15.000Z"),
      }),
      match({
        id: "m-primera",
        gameId: "266246604",
        playerId: "mr-jayse",
        winReason: "Elimination",
        startedAt: at("2026-12-21T14:03:54.000Z"),
      }),
      match({
        id: "m-rendicion",
        gameId: "266249045",
        playerId: "mr-jayse",
        winReason: "Surrender",
        startedAt: at("2026-12-21T14:19:52.000Z"),
      }),
    ];
    const premio = {
      id: "award-moneda",
      kind: ObjectKind.MONEDA,
      day: at("2026-12-21T00:00:00.000Z"),
      winnerId: "mr-jayse",
      winnerMatchId: "m-tarde",
      winnerMatch: {
        gameId: "266251808",
        playerId: "mr-jayse",
        startedAt: at("2026-12-21T14:39:15.000Z"),
      },
    };
    const expected = [
      {
        awardId: "award-moneda",
        kind: ObjectKind.MONEDA,
        day: at("2026-12-21T00:00:00.000Z"),
        winnerId: "mr-jayse",
        winnerMatchId: "m-primera",
        previousWinnerMatchId: "m-tarde",
      },
    ];

    expect(reconcileAwardWinners(partidas, [premio])).toEqual(expected);
    expect(reconcileAwardWinners([...partidas].reverse(), [premio])).toEqual(expected);
  });

  it("usa los metadatos de la partida actual si no se pasan aparte", () => {
    const partidas = [
      match({
        id: "m-primera",
        gameId: "1",
        playerId: "ana",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
      match({
        id: "m-tarde",
        gameId: "2",
        playerId: "ana",
        startedAt: at("2026-11-04T18:00:00.000Z"),
      }),
    ];

    const corrections = reconcileAwardWinners(partidas, [
      {
        id: "award-1",
        kind: ObjectKind.MONEDA,
        day: at("2026-11-04T00:00:00.000Z"),
        winnerId: "ana",
        winnerMatchId: "m-tarde",
      },
    ]);

    expect(corrections.map((correction) => correction.winnerMatchId)).toEqual(["m-primera"]);
  });

  it("no corrige un premio que ya apunta a la victoria más temprana", () => {
    const partidas = [
      match({
        id: "m-primera",
        playerId: "ana",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
      match({
        id: "m-tarde",
        playerId: "ana",
        startedAt: at("2026-11-04T18:00:00.000Z"),
      }),
    ];

    expect(
      reconcileAwardWinners(partidas, [
        {
          id: "award-1",
          kind: ObjectKind.MONEDA,
          day: at("2026-11-04T00:00:00.000Z"),
          winnerId: "ana",
          winnerMatchId: "m-primera",
          winnerMatch: {
            gameId: "m-primera",
            playerId: "ana",
            startedAt: at("2026-11-04T09:00:00.000Z"),
          },
        },
      ]),
    ).toEqual([]);
  });

  it("no corrige si no hay candidata anterior: la partida actual ya va antes", () => {
    const partidas = [
      match({
        id: "m-tarde",
        gameId: "2",
        playerId: "ana",
        startedAt: at("2026-11-04T18:00:00.000Z"),
      }),
    ];

    expect(
      reconcileAwardWinners(partidas, [
        {
          id: "award-1",
          kind: ObjectKind.MONEDA,
          day: at("2026-11-04T00:00:00.000Z"),
          winnerId: "ana",
          winnerMatchId: "m-antes",
          winnerMatch: {
            gameId: "1",
            playerId: "ana",
            startedAt: at("2026-11-04T09:00:00.000Z"),
          },
        },
      ]),
    ).toEqual([]);
  });

  it("no toca un alta manual por rendición si no hay candidata anterior o la actual es anterior", () => {
    const partidas = [
      match({
        id: "m-rendicion",
        gameId: "1",
        playerId: "ana",
        winReason: "Surrender",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
      match({
        id: "m-sagrada",
        gameId: "2",
        playerId: "ana",
        winReason: "Sacred Victory",
        startedAt: at("2026-11-04T12:00:00.000Z"),
      }),
    ];

    expect(
      reconcileAwardWinners(partidas, [
        {
          id: "award-manual",
          kind: ObjectKind.RELIQUIA,
          day: at("2026-11-04T00:00:00.000Z"),
          winnerId: "ana",
          winnerMatchId: "m-rendicion",
          winnerMatch: {
            gameId: "1",
            playerId: "ana",
            startedAt: at("2026-11-04T09:00:00.000Z"),
          },
        },
      ]),
    ).toEqual([]);
  });

  it("solo corrige si la candidata es estrictamente anterior aunque la partida actual no sea candidata", () => {
    const partidas = [
      match({
        id: "m-sagrada",
        gameId: "2",
        playerId: "ana",
        winReason: "Sacred Victory",
        startedAt: at("2026-11-04T18:00:00.000Z"),
      }),
    ];
    const premio = {
      id: "award-manual",
      kind: ObjectKind.RELIQUIA,
      day: at("2026-11-04T00:00:00.000Z"),
      winnerId: "ana",
      winnerMatchId: "m-rendicion",
      winnerMatch: {
        gameId: "1",
        playerId: "ana",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      },
    };

    expect(reconcileAwardWinners(partidas, [premio])).toEqual([]);

    const anterior = match({
      id: "m-sagrada-antes",
      gameId: "0",
      playerId: "ana",
      winReason: "Sacred Victory",
      startedAt: at("2026-11-04T08:00:00.000Z"),
    });

    expect(
      reconcileAwardWinners([...partidas, anterior], [premio]).map(
        (correction) => correction.winnerMatchId,
      ),
    ).toEqual(["m-sagrada-antes"]);
  });

  it("no corrige si cambia el día UTC, el tipo o el jugador", () => {
    const partidas = [
      match({
        id: "m-otro-dia",
        gameId: "1",
        playerId: "ana",
        winReason: "Conquest",
        startedAt: at("2026-11-03T09:00:00.000Z"),
      }),
      match({
        id: "m-otro-tipo",
        gameId: "2",
        playerId: "ana",
        winReason: "Sacred Victory",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
      match({
        id: "m-otro-jugador",
        gameId: "3",
        playerId: "bea",
        winReason: "Conquest",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
    ];

    expect(
      reconcileAwardWinners(partidas, [
        {
          id: "award-1",
          kind: ObjectKind.MONEDA,
          day: at("2026-11-04T00:00:00.000Z"),
          winnerId: "ana",
          winnerMatchId: "m-actual",
          winnerMatch: {
            gameId: "9",
            playerId: "ana",
            startedAt: at("2026-11-04T18:00:00.000Z"),
          },
        },
      ]),
    ).toEqual([]);
  });

  it("a igualdad de inicio desempata por gameId", () => {
    const mismaHora = at("2026-11-04T09:00:00.000Z");
    const partidas = [
      match({ id: "m-b", gameId: "9002", playerId: "ana", startedAt: mismaHora }),
      match({ id: "m-a", gameId: "9001", playerId: "ana", startedAt: mismaHora }),
    ];

    const corrections = reconcileAwardWinners(partidas, [
      {
        id: "award-1",
        kind: ObjectKind.MONEDA,
        day: at("2026-11-04T00:00:00.000Z"),
        winnerId: "ana",
        winnerMatchId: "m-b",
      },
    ]);

    expect(corrections.map((correction) => correction.winnerMatchId)).toEqual(["m-a"]);
  });

  it("no corrige si no conoce la partida actual", () => {
    const partidas = [
      match({
        id: "m-primera",
        gameId: "1",
        playerId: "ana",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
    ];

    expect(
      reconcileAwardWinners(partidas, [
        {
          id: "award-1",
          kind: ObjectKind.MONEDA,
          day: at("2026-11-04T00:00:00.000Z"),
          winnerId: "ana",
          winnerMatchId: "m-desconocida",
        },
      ]),
    ).toEqual([]);
  });
});

describe("isSurrenderWinReason", () => {
  it("reconoce la rendición en inglés y en español sin distinguir mayúsculas ni acentos", () => {
    for (const reason of [
      "Surrender",
      "surrender",
      "  SURRENDER  ",
      "Rendición",
      "rendicion",
      "RENDICIÓN",
    ]) {
      expect(isSurrenderWinReason(reason)).toBe(true);
    }
  });

  it("no la confunde con otros motivos, y null no es rendición", () => {
    for (const reason of ["Conquest", "Wonder", "Sacred Victory", "Military Victory", "", "   "]) {
      expect(isSurrenderWinReason(reason)).toBe(false);
    }

    expect(isSurrenderWinReason(null)).toBe(false);
  });
});

describe("isManualGrantKind", () => {
  it("solo admite Reliquia y Monumento; la Moneda no se ve afectada", () => {
    expect([...MANUAL_GRANT_KINDS]).toEqual([ObjectKind.RELIQUIA, ObjectKind.MONUMENTO]);
    expect(isManualGrantKind(ObjectKind.RELIQUIA)).toBe(true);
    expect(isManualGrantKind(ObjectKind.MONUMENTO)).toBe(true);
    expect(isManualGrantKind(ObjectKind.MONEDA)).toBe(false);
  });
});

describe("isSacredWinReason", () => {
  it("reconoce la victoria sagrada en sus variantes", () => {
    for (const reason of ["Sacred Victory", "Religious Victory", "VICTORIA SAGRADA", " sagrada "]) {
      expect(isSacredWinReason(reason)).toBe(true);
    }
  });

  it("no la confunde con otros motivos, y `null` no es sagrado", () => {
    expect(isSacredWinReason("Conquest")).toBe(false);
    expect(isSacredWinReason("Wonder")).toBe(false);
    expect(isSacredWinReason("Surrender")).toBe(false);
    expect(isSacredWinReason(null)).toBe(false);
  });
});

describe("pickDailyAwards", () => {
  it("de cada tipo, día y jugador gana la partida más temprana", () => {
    const awards = pickDailyAwards([
      match({
        id: "m-tarde",
        playerId: "ana",
        startedAt: at("2026-11-04T18:00:00.000Z"),
      }),
      match({
        id: "m-primera",
        playerId: "ana",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
      match({
        id: "m-media",
        playerId: "ana",
        startedAt: at("2026-11-04T12:00:00.000Z"),
      }),
    ]);

    expect(awards).toEqual([
      {
        kind: ObjectKind.MONEDA,
        day: at("2026-11-04T00:00:00.000Z"),
        winnerId: "ana",
        winnerMatchId: "m-primera",
      },
    ]);
  });

  it("dos jugadores distintos del mismo día y tipo ganan dos premios, cada uno con su primera victoria", () => {
    const awards = pickDailyAwards([
      match({
        id: "ana-tarde",
        playerId: "ana",
        startedAt: at("2026-11-04T18:00:00.000Z"),
      }),
      match({
        id: "bea-unica",
        playerId: "bea",
        startedAt: at("2026-11-04T12:00:00.000Z"),
      }),
      match({
        id: "ana-primera",
        playerId: "ana",
        startedAt: at("2026-11-04T09:00:00.000Z"),
      }),
    ]);

    expect(awards).toEqual([
      {
        kind: ObjectKind.MONEDA,
        day: at("2026-11-04T00:00:00.000Z"),
        winnerId: "ana",
        winnerMatchId: "ana-primera",
      },
      {
        kind: ObjectKind.MONEDA,
        day: at("2026-11-04T00:00:00.000Z"),
        winnerId: "bea",
        winnerMatchId: "bea-unica",
      },
    ]);
  });

  it("un jugador con dos victorias del mismo tipo el mismo día solo cobra la primera", () => {
    const awards = pickDailyAwards([
      match({
        id: "m-1",
        playerId: "ana",
        startedAt: at("2026-11-04T08:00:00.000Z"),
      }),
      match({
        id: "m-2",
        playerId: "ana",
        startedAt: at("2026-11-04T20:00:00.000Z"),
        gameId: "otro",
      }),
    ]);

    expect(awards).toHaveLength(1);
    expect(awards[0]?.winnerMatchId).toBe("m-1");
  });

  it("el mismo jugador con tipos distintos el mismo día cobra un premio por tipo", () => {
    const awards = pickDailyAwards([
      match({
        id: "maravilla",
        playerId: "ana",
        winReason: "Wonder",
        startedAt: at("2026-11-04T12:00:00.000Z"),
      }),
      match({
        id: "conquista",
        playerId: "ana",
        winReason: "Conquest",
        startedAt: at("2026-11-04T10:00:00.000Z"),
      }),
      match({
        id: "sagrada",
        playerId: "ana",
        winReason: "Sacred Victory",
        startedAt: at("2026-11-04T08:00:00.000Z"),
      }),
    ]);

    expect(awards.map((award) => award.kind)).toEqual([
      ObjectKind.RELIQUIA,
      ObjectKind.MONEDA,
      ObjectKind.MONUMENTO,
    ]);
    expect(awards.map((award) => award.winnerMatchId)).toEqual([
      "sagrada",
      "conquista",
      "maravilla",
    ]);
  });

  it("con el mismo instante desempata por gameId, y no por el orden de entrada", () => {
    const mismaHora = at("2026-11-04T09:00:00.000Z");
    const partidas = [
      match({ id: "m-b", gameId: "9002", playerId: "ana", startedAt: mismaHora }),
      match({ id: "m-a", gameId: "9001", playerId: "ana", startedAt: mismaHora }),
    ];

    expect(pickDailyAwards(partidas)[0]?.winnerMatchId).toBe("m-a");
    expect(pickDailyAwards([...partidas].reverse())[0]?.winnerMatchId).toBe("m-a");
  });

  it("días distintos generan un objeto por día para el mismo jugador", () => {
    const awards = pickDailyAwards([
      match({
        id: "dia-4",
        playerId: "ana",
        startedAt: at("2026-11-04T10:00:00.000Z"),
      }),
      match({
        id: "dia-5",
        playerId: "ana",
        startedAt: at("2026-11-05T00:00:00.000Z"),
      }),
    ]);

    expect(awards.map((award) => award.day.toISOString())).toEqual([
      "2026-11-04T00:00:00.000Z",
      "2026-11-05T00:00:00.000Z",
    ]);
  });

  it("ordena la salida de forma determinista por día, catálogo, jugador y partida", () => {
    const partidas = [
      match({
        id: "5",
        gameId: "g5",
        playerId: "bea",
        winReason: "Wonder",
        startedAt: at("2026-11-05T10:00:00.000Z"),
      }),
      match({
        id: "4",
        gameId: "g4",
        playerId: "ana",
        winReason: "Wonder",
        startedAt: at("2026-11-05T09:00:00.000Z"),
      }),
      match({
        id: "3",
        gameId: "g3",
        playerId: "ana",
        winReason: "Sacred Victory",
        startedAt: at("2026-11-04T12:00:00.000Z"),
      }),
      match({
        id: "2",
        gameId: "g2",
        playerId: "bea",
        winReason: "Conquest",
        startedAt: at("2026-11-04T11:00:00.000Z"),
      }),
      match({
        id: "1",
        gameId: "g1",
        playerId: "ana",
        winReason: "Conquest",
        startedAt: at("2026-11-04T10:00:00.000Z"),
      }),
    ];

    const expected = [
      ["2026-11-04T00:00:00.000Z", ObjectKind.RELIQUIA, "ana", "3"],
      ["2026-11-04T00:00:00.000Z", ObjectKind.MONEDA, "ana", "1"],
      ["2026-11-04T00:00:00.000Z", ObjectKind.MONEDA, "bea", "2"],
      ["2026-11-05T00:00:00.000Z", ObjectKind.MONUMENTO, "ana", "4"],
      ["2026-11-05T00:00:00.000Z", ObjectKind.MONUMENTO, "bea", "5"],
    ];

    for (const input of [partidas, [...partidas].reverse()]) {
      expect(
        pickDailyAwards(input).map((award) => [
          award.day.toISOString(),
          award.kind,
          award.winnerId,
          award.winnerMatchId,
        ]),
      ).toEqual(expected);
    }
  });

  it("no genera nada si el motivo no mapea", () => {
    const awards = pickDailyAwards([
      match({ id: "rendicion", winReason: "Surrender" }),
      match({ id: "sin-motivo", winReason: null }),
      match({ id: "raro", winReason: "Military Victory" }),
    ]);

    expect(awards).toEqual([]);
  });

  it("el premio diario no fija heldSince: ganar no activa la desventaja", () => {
    const [award] = pickDailyAwards([
      match({ id: "m", playerId: "ana", startedAt: at("2026-11-04T09:00:00.000Z") }),
    ]);

    expect(award).toBeDefined();
    expect(award).not.toHaveProperty("heldSince");
  });

  it("no propone un (tipo, día, jugador) que ya existe, pero sí el de otro jugador del mismo tipo y día", () => {
    const awards = pickDailyAwards(
      [
        match({
          id: "ana",
          playerId: "ana",
          startedAt: at("2026-11-04T10:00:00.000Z"),
        }),
        match({
          id: "bea",
          playerId: "bea",
          startedAt: at("2026-11-04T11:00:00.000Z"),
        }),
      ],
      {
        taken: [
          // Una hora cualquiera del mismo día: se normaliza a medianoche antes de comparar.
          { kind: ObjectKind.MONEDA, day: at("2026-11-04T17:45:00.000Z"), winnerId: "ana" },
        ],
      },
    );

    expect(awards.map((award) => award.winnerId)).toEqual(["bea"]);
  });

  it("un premio existente de otro día no bloquea el mismo (tipo, jugador)", () => {
    const awards = pickDailyAwards(
      [match({ id: "ana", playerId: "ana", startedAt: at("2026-11-04T10:00:00.000Z") })],
      {
        taken: [
          { kind: ObjectKind.MONEDA, day: at("2026-11-03T00:00:00.000Z"), winnerId: "ana" },
        ],
      },
    );

    expect(awards.map((award) => award.winnerId)).toEqual(["ana"]);
  });
});

describe("returnProbability", () => {
  it("reparte la diferencia de puestos entre el total de jugadores", () => {
    // 6 - 1 = 5, entre 10 jugadores: 0,5.
    expect(returnProbability({ targetRank: 6, throwerRank: 1, totalPlayers: 10 })).toBe(0.5);
  });

  it("la resta va target menos thrower: lanzar a alguien peor devuelve más", () => {
    const aPeor = returnProbability({ targetRank: 10, throwerRank: 1, totalPlayers: 10 });
    const aMejor = returnProbability({ targetRank: 1, throwerRank: 10, totalPlayers: 10 });

    expect(aPeor).toBe(0.9);
    expect(aMejor).toBe(0.01);
    expect(aMejor).toBeLessThan(aPeor);
  });

  it("acota a [0,01, 0,99]", () => {
    expect(returnProbability({ targetRank: 100, throwerRank: 1, totalPlayers: 10 })).toBe(0.99);
    expect(returnProbability({ targetRank: 1, throwerRank: 1, totalPlayers: 10 })).toBe(0.01);
    expect(returnProbability({ targetRank: 2, throwerRank: 1, totalPlayers: 100 })).toBe(0.01);
  });

  it("con menos de un jugador no hay proporción y devuelve el mínimo", () => {
    expect(returnProbability({ targetRank: 3, throwerRank: 1, totalPlayers: 0 })).toBe(0.01);
    expect(returnProbability({ targetRank: 3, throwerRank: 1, totalPlayers: -4 })).toBe(0.01);
  });
});

describe("throwReturnProbability", () => {
  it("con los dos puestos es la misma probabilidad de `returnProbability`", () => {
    expect(throwReturnProbability({ targetRank: 6, throwerRank: 1, totalPlayers: 10 })).toBe(0.5);
  });

  it("si falta uno de los puestos degrada al mínimo, no lanza", () => {
    // Un alta recién aprobada puede no tener aún fila en `PlayerScore`; el
    // lanzamiento no se bloquea por eso.
    expect(
      throwReturnProbability({ targetRank: null, throwerRank: 1, totalPlayers: 10 }),
    ).toBe(0.01);
    expect(
      throwReturnProbability({ targetRank: 3, throwerRank: null, totalPlayers: 10 }),
    ).toBe(0.01);
  });

  it("con menos de un clasificado también devuelve el mínimo", () => {
    expect(throwReturnProbability({ targetRank: 3, throwerRank: 1, totalPlayers: 0 })).toBe(0.01);
  });
});

describe("pickPenalty", () => {
  it("con draw 0 da la primera y con draw casi 1 la última", () => {
    for (const kind of OBJECT_KINDS) {
      const { penalties } = OBJECT_CATALOG[kind];

      expect(pickPenalty(kind, () => 0)).toBe(penalties[0]);
      expect(pickPenalty(kind, () => 0.999)).toBe(penalties[penalties.length - 1]);
      // Un draw de 1 se acota en vez de devolver `undefined`.
      expect(pickPenalty(kind, () => 1)).toBe(penalties[penalties.length - 1]);
    }
  });

  it("reparte el rango en partes iguales", () => {
    const ids = [0, 0.34, 0.67].map((draw) => pickPenalty(ObjectKind.MONEDA, () => draw).id);

    expect(ids).toEqual(["sin-2tc", "sin-militares-5min", "sin-barcos-pesqueros"]);
  });

  it("el monumento sortea entre tres: el fuerte de toda la partida se retiró", () => {
    // `sin-fuerte-toda-la-partida` duplicaba `sin-fuertes`.
    const ids = new Set<string>();

    for (let draw = 0; draw < 1; draw += 0.01) {
      ids.add(pickPenalty(ObjectKind.MONUMENTO, () => draw).id);
    }

    expect([...ids].sort()).toEqual(["sin-fuertes", "sin-murallas", "victoria-minuto-25"]);
    expect(ids.has("sin-fuerte-toda-la-partida")).toBe(false);
  });

  it("consume el azar una sola vez", () => {
    let calls = 0;

    pickPenalty(ObjectKind.RELIQUIA, () => {
      calls += 1;

      return 0.5;
    });

    expect(calls).toBe(1);
  });

  it("el catálogo: tres objetos, nueve desventajas y nueve ids únicos", () => {
    const ids = new Set<string>();

    expect(OBJECT_KINDS).toHaveLength(3);

    for (const kind of OBJECT_KINDS) {
      const definition = OBJECT_CATALOG[kind];

      expect(definition.kind).toBe(kind);
      expect(definition.name.length).toBeGreaterThan(0);
      expect(definition.obtainedBy.length).toBeGreaterThan(0);
      expect(definition.penalties.length).toBeGreaterThanOrEqual(2);

      for (const penalty of definition.penalties) {
        expect(ids.has(penalty.id)).toBe(false);
        expect(penalty.text.length).toBeGreaterThan(0);
        ids.add(penalty.id);
      }
    }

    expect(ids.size).toBe(9);
    expect(ids.has("sin-fuerte-toda-la-partida")).toBe(false);
    // El id viejo de las reliquias tampoco se sortea: se renombró a recoger.
    expect(ids.has("sin-guarecer-reliquias")).toBe(false);
    expect(ids.has("sin-recoger-reliquias")).toBe(true);
  });

  it("el catálogo anuncia los motivos que aplica el mapeo, sin la retirada", () => {
    // El texto se pinta en el panel y en el modal de /objetos: tiene que decir lo
    // mismo que `objectKindForWinReason()`. La rendición ya no reparte objeto.
    expect(OBJECT_CATALOG[ObjectKind.RELIQUIA].obtainedBy).toBe("victoria sagrada o religiosa");
    expect(OBJECT_CATALOG[ObjectKind.MONEDA].obtainedBy).toBe("conquista o eliminación");
    expect(OBJECT_CATALOG[ObjectKind.MONUMENTO].obtainedBy).toBe("victoria por maravilla");

    for (const kind of OBJECT_KINDS) {
      expect(OBJECT_CATALOG[kind].obtainedBy.toLowerCase()).not.toContain("retirada");
      expect(OBJECT_CATALOG[kind].obtainedBy.toLowerCase()).not.toContain("rendici");
      expect(OBJECT_CATALOG[kind].obtainedBy.toLowerCase()).not.toContain("minutos");
    }
  });
});

describe("objectPenaltyText", () => {
  it("resuelve el texto de una desventaja vigente", () => {
    expect(objectPenaltyText(ObjectKind.MONUMENTO, "sin-fuertes")).toBe(
      "No se pueden construir fuertes.",
    );
  });

  it("una desventaja retirada sigue teniendo texto, para el histórico", () => {
    // Los premios anteriores a la issue 284 llevan este id: el panel, el historial y
    // la API del overlay tienen que poder seguir pintando su redacción.
    expect(objectPenaltyText(ObjectKind.MONUMENTO, "sin-fuerte-toda-la-partida")).toBe(
      "No se puede construir un fuerte en toda la partida.",
    );
  });

  it("el id viejo de las reliquias resuelve su texto aunque ya no se sortee", () => {
    expect(objectPenaltyText(ObjectKind.RELIQUIA, "sin-guarecer-reliquias")).toBe(
      "No se pueden guarecer reliquias.",
    );
  });

  it("un id que no está en ningún sitio devuelve null, no se inventa el texto", () => {
    expect(objectPenaltyText(ObjectKind.MONUMENTO, "ya-no-existe")).toBeNull();
    expect(objectPenaltyText(ObjectKind.MONEDA, "sin-fuertes")).toBeNull();
  });
});

describe("isMatchBlocked", () => {
  const heldSince = at("2026-11-04T10:00:00.000Z");

  it("antes de llegar el objeto, o justo cuando llega, la partida no se bloquea", () => {
    expect(isMatchBlocked(at("2026-11-04T09:59:59.999Z"), { heldSince, exitedAt: null })).toBe(
      false,
    );
    // La comparación es estricta: una partida empezada al mismo instante ya estaba
    // en marcha cuando llegó el objeto.
    expect(isMatchBlocked(heldSince, { heldSince, exitedAt: null })).toBe(false);
  });

  it("pendiente y con la partida empezada después, sí", () => {
    expect(isMatchBlocked(at("2026-11-04T10:00:00.001Z"), { heldSince, exitedAt: null })).toBe(
      true,
    );
    expect(isMatchBlocked(at("2026-11-06T10:00:00.000Z"), { heldSince, exitedAt: null })).toBe(
      true,
    );
  });

  it("con exitedAt solo se bloquea el tramo abierto, y el borde no", () => {
    const exitedAt = at("2026-11-05T00:00:00.000Z");

    expect(isMatchBlocked(at("2026-11-04T23:59:59.999Z"), { heldSince, exitedAt })).toBe(true);
    // La partida que cumple la desventaja sella `exitedAt` en su `startedAt`: cuenta.
    expect(isMatchBlocked(exitedAt, { heldSince, exitedAt })).toBe(false);
    expect(isMatchBlocked(at("2026-11-05T10:00:00.000Z"), { heldSince, exitedAt })).toBe(false);
  });

  it("un objeto ganado sin lanzar (sin desventaja activa) no bloquea sus partidas", () => {
    expect(
      isMatchBlocked(at("2026-11-06T10:00:00.000Z"), { heldSince: null, exitedAt: null }),
    ).toBe(false);
  });

  it("vale con una fila de dominio, no hace falta el tipo de Prisma", () => {
    const award = {
      id: "award-1",
      kind: ObjectKind.MONEDA,
      winnerId: "p-1",
      heldSince,
      exitedAt: null,
    };

    expect(isMatchBlocked(at("2026-11-04T11:00:00.000Z"), award)).toBe(true);
  });
});

describe("sameTargetBlocked", () => {
  const day = at("2026-11-04T12:00:00.000Z");

  it("el mismo objetivo el mismo día UTC ya está bloqueado", () => {
    const throws = [{ toId: "p-2", at: at("2026-11-04T08:00:00.000Z") }];

    expect(sameTargetBlocked(throws, "p-2", day)).toBe(true);
  });

  it("otro objetivo, otro día o ningún lanzamiento: no bloquea", () => {
    const throws = [{ toId: "p-2", at: at("2026-11-04T08:00:00.000Z") }];

    expect(sameTargetBlocked(throws, "p-3", day)).toBe(false);
    expect(sameTargetBlocked(throws, "p-2", at("2026-11-05T12:00:00.000Z"))).toBe(false);
    expect(sameTargetBlocked([], "p-2", day)).toBe(false);
  });

  it("el borde de medianoche separa los días", () => {
    const ultimoSegundo = [{ toId: "p-2", at: at("2026-11-04T23:59:59.999Z") }];

    expect(sameTargetBlocked(ultimoSegundo, "p-2", at("2026-11-04T00:00:00.000Z"))).toBe(true);
    expect(sameTargetBlocked(ultimoSegundo, "p-2", at("2026-11-05T00:00:00.000Z"))).toBe(false);
  });
});

describe("objectOrigin", () => {
  it("distingue el objeto ganado del recibido y trata al devuelto como ganado", () => {
    expect(objectOrigin("ana", "ana")).toBe("won");
    expect(objectOrigin("ana", "bea")).toBe("received");
    expect(objectOrigin("ana", null)).toBe("won");
  });
});

describe("objectBadgeDescription", () => {
  const penalty = "No se puede hacer 2TC.";

  it("describe un objeto lanzable pendiente de lanzar", () => {
    expect(
      objectBadgeDescription({
        name: "Moneda del Rey falsificada",
        role: "throwable",
        origin: "won",
        penaltyText: penalty,
      }),
    ).toBe(
      "Moneda del Rey falsificada: tienes 1 objeto de este tipo pendiente de lanzar. Al participante que se lo lances deberá cumplir la desventaja indicada: No se puede hacer 2TC.",
    );
  });

  it("describe un lanzable agrupado con contador y la desventaja del grupo", () => {
    expect(
      objectBadgeDescription({
        name: "Moneda del Rey falsificada",
        role: "throwable",
        origin: "won",
        penaltyText: penalty,
        count: 2,
      }),
    ).toBe(
      "Moneda del Rey falsificada: tienes 2 objetos de este tipo pendientes de lanzar. Al participante que se los lances deberá cumplir la desventaja indicada: No se puede hacer 2TC.",
    );
  });

  it("describe un lanzable agrupado con count 3", () => {
    expect(
      objectBadgeDescription({
        name: "Reliquia pagana",
        role: "throwable",
        origin: "won",
        penaltyText: "No se pueden recoger reliquias.",
        count: 3,
      }),
    ).toBe(
      "Reliquia pagana: tienes 3 objetos de este tipo pendientes de lanzar. Al participante que se los lances deberá cumplir la desventaja indicada: No se pueden recoger reliquias.",
    );
  });

  it("describe una desventaja por lanzamiento devuelto", () => {
    expect(
      objectBadgeDescription({
        name: "Moneda del Rey falsificada",
        role: "disadvantage",
        origin: "won",
        penaltyText: penalty,
      }),
    ).toBe(
      "Moneda del Rey falsificada: Desventaja recibida al lanzar el objeto a un participante y rebotar. Se debe cumplir: No se puede hacer 2TC.",
    );
  });

  it("describe una desventaja por objeto recibido", () => {
    expect(
      objectBadgeDescription({
        name: "Moneda del Rey falsificada",
        role: "disadvantage",
        origin: "received",
        penaltyText: penalty,
      }),
    ).toBe(
      "Moneda del Rey falsificada: desventaja recibida de un lanzamiento. Se debe cumplir: No se puede hacer 2TC.",
    );
  });

  it("avisa cuando la desventaja no tiene texto disponible", () => {
    const expectedText = "Desventaja no disponible en el catálogo actual.";

    expect(
      objectBadgeDescription({
        name: "Reliquia pagana",
        role: "disadvantage",
        origin: "received",
        penaltyText: null,
      }),
    ).toBe(
      `Reliquia pagana: desventaja recibida de un lanzamiento. Se debe cumplir: ${expectedText}`,
    );

    expect(
      objectBadgeDescription({
        name: "Reliquia pagana",
        role: "throwable",
        origin: "won",
        penaltyText: "   ",
      }),
    ).toBe(
      `Reliquia pagana: tienes 1 objeto de este tipo pendiente de lanzar. Al participante que se lo lances deberá cumplir la desventaja indicada: ${expectedText}`,
    );
  });
});

describe("objectLost", () => {
  it("sin lanzamientos no se ha perdido", () => {
    expect(objectLost([])).toBe(false);
  });

  it("un lanzamiento que no se devolvió deja el objeto en juego", () => {
    expect(objectLost([{ returned: false }])).toBe(false);
  });

  it("un lanzamiento devuelto pierde el objeto para siempre (issue 224)", () => {
    // La desventaja se aplicó al propio lanzador: si el objeto volviera a su mano se
    // podría lanzar otra vez y la desventaja se duplicaría.
    expect(objectLost([{ returned: true }])).toBe(true);
    expect(objectLost([{ returned: false }, { returned: true }])).toBe(true);
  });
});
