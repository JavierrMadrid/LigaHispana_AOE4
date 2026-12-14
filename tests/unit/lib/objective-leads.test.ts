import { describe, expect, it } from "vitest";

import { ObjectiveLeadKind } from "@/generated/prisma/enums";
import type { ObjectiveAwarded, ObjectiveMatchRow } from "@/lib/objectives";
import {
  OBJECTIVE_LEAD_HISTORY_VERSION,
  OBJECTIVE_LEAD_RANK,
  createObjectiveLeadHistoryMark,
  currentLeadHolders,
  leadChanges,
  leadHolders,
  objectiveLeadHistoryNeedsRebuild,
  readObjectiveLeadHistoryMark,
  rebuildObjectiveLeadEvents,
  type LeadEventRow,
} from "@/lib/objective-leads";
import { DEFAULT_RULESET } from "@/lib/scoring";

/**
 * El registro de poseedores de competiciones: la parte pura del log `ObjectiveLeadEvent`.
 *
 * Lo que decide **qué hay que anotar** —deducir el poseedor del estado ya anotado
 * (`leadHolders()`) y compararlo con el que acaba de calcular el motor (`leadChanges()`)—
 * son funciones puras, así que se comprueban aquí sin base de datos. Lo único que toca la
 * base es `reconcileObjectiveLeadEvents()`, que es una lectura del registro de la edición y
 * una escritura de la diferencia: eso es Prisma y sale en `npm run verify:sync`.
 *
 * Los dos casos que no se pueden ver aquí y que sí importan: que la lectura venga filtrada
 * por la edición activa (`editionFrom`) y que las dos filas de un cambio se escriban con el
 * mismo `at`. Los dos son de la reconciliación, no de las funciones puras.
 */

/** Ids reales del catálogo: `rey-1v1` y `loco-por-ganar` son competiciones y `imparable`, un logro. */
const REY = "rey-1v1";
const LOCO = "loco-por-ganar";
const LOGRO = "imparable";

/** Un cambio anotado en el registro, con lo mínimo que leen las funciones puras. */
function fila(
  objectiveId: string,
  playerId: string,
  kind: ObjectiveLeadKind,
  at: string,
): LeadEventRow {
  return { objectiveId, playerId, kind, at: new Date(at) };
}

const T1 = "2026-09-01T10:00:00.000Z";
const T2 = "2026-09-02T10:00:00.000Z";
const T3 = "2026-09-03T10:00:00.000Z";

describe("ObjectiveLeadKind", () => {
  it("se declara LOST antes que GAINED, que es el orden que aplica Postgres", () => {
    // Las dos filas de un cambio comparten instante, así que el orden de declaración es el
    // que decide cuál sale delante en un `orderBy` de `kind` con el mismo `dir` que el
    // resto (la ganancia, en descendente). Si alguien reordena el enum, esto lo dice.
    expect(Object.values(ObjectiveLeadKind)).toEqual(["LOST", "GAINED"]);
  });

  it("OBJECTIVE_LEAD_RANK dice lo mismo que la declaración del enum", () => {
    expect(OBJECTIVE_LEAD_RANK[ObjectiveLeadKind.GAINED]).toBeGreaterThan(
      OBJECTIVE_LEAD_RANK[ObjectiveLeadKind.LOST],
    );
    expect(Object.values(ObjectiveLeadKind)).toEqual(
      Object.entries(OBJECTIVE_LEAD_RANK)
        .sort(([, a], [, b]) => a - b)
        .map(([kind]) => kind),
    );
  });
});

describe("leadHolders", () => {
  it("sin filas no inventa poseedores", () => {
    expect([...leadHolders([])]).toEqual([]);
  });

  it("una competición con una sola ganancia la posee quien ganó", () => {
    expect(leadHolders([fila(REY, "p1", ObjectiveLeadKind.GAINED, T1)])).toEqual(
      new Map([[REY, "p1"]]),
    );
  });

  it("una ganancia seguida de una pérdida deja la competición sin poseedor", () => {
    const holders = leadHolders([
      fila(REY, "p1", ObjectiveLeadKind.GAINED, T1),
      fila(REY, "p1", ObjectiveLeadKind.LOST, T2),
    ]);

    expect(holders.get(REY)).toBeNull();
  });

  it("un cambio de poseedor deja al nuevo, no al anterior", () => {
    const holders = leadHolders([
      fila(REY, "p1", ObjectiveLeadKind.GAINED, T1),
      fila(REY, "p1", ObjectiveLeadKind.LOST, T2),
      fila(REY, "p2", ObjectiveLeadKind.GAINED, T2),
    ]);

    expect(holders.get(REY)).toBe("p2");
  });

  it("a igual instante, la ganancia es el estado que queda", () => {
    // Las dos filas de un cambio comparten `at`: el desempate por `kind` decide.
    const holders = leadHolders([
      fila(REY, "p1", ObjectiveLeadKind.LOST, T1),
      fila(REY, "p2", ObjectiveLeadKind.GAINED, T1),
    ]);

    expect(holders.get(REY)).toBe("p2");
  });

  it("no depende del orden en que lleguen las filas", () => {
    const filas = [
      fila(REY, "p1", ObjectiveLeadKind.GAINED, T1),
      fila(REY, "p1", ObjectiveLeadKind.LOST, T2),
      fila(REY, "p2", ObjectiveLeadKind.GAINED, T2),
      fila(LOCO, "p3", ObjectiveLeadKind.GAINED, T2),
      fila(LOCO, "p4", ObjectiveLeadKind.GAINED, T1),
    ];
    const esperado = new Map([
      [REY, "p2"],
      [LOCO, "p3"],
    ]);

    expect(leadHolders(filas)).toEqual(esperado);
    expect(leadHolders([...filas].reverse())).toEqual(esperado);
    expect(leadHolders([filas[2], filas[0], filas[4], filas[1], filas[3]])).toEqual(esperado);
  });
});

describe("currentLeadHolders", () => {
  it("solo se queda con las competiciones del catálogo", () => {
    const awarded: ObjectiveAwarded[] = [
      { id: REY, playerId: "p1" },
      { id: LOGRO, playerId: "p2" },
      { id: LOCO, playerId: "p3" },
    ];

    expect(currentLeadHolders(awarded)).toEqual(
      new Map([
        [REY, "p1"],
        [LOCO, "p3"],
      ]),
    );
  });

  it("un id que no está en el catálogo no entra", () => {
    expect(currentLeadHolders([{ id: "objetivo-inventado", playerId: "p1" }])).toEqual(new Map());
  });

  it("sin objetivos cobrados no hay poseedores", () => {
    expect(currentLeadHolders([])).toEqual(new Map());
  });
});

describe("leadChanges", () => {
  it("una competición sin estado previo y con poseedor se siembra con una ganancia", () => {
    expect(leadChanges(new Map(), new Map([[REY, "p1"]]))).toEqual([
      { objectiveId: REY, kind: ObjectiveLeadKind.GAINED, playerId: "p1" },
    ]);
  });

  it("un cambio de poseedor anota la pérdida y la ganancia, en ese orden", () => {
    expect(leadChanges(new Map([[REY, "p1"]]), new Map([[REY, "p2"]]))).toEqual([
      { objectiveId: REY, kind: ObjectiveLeadKind.LOST, playerId: "p1" },
      { objectiveId: REY, kind: ObjectiveLeadKind.GAINED, playerId: "p2" },
    ]);
  });

  it("un poseedor que desaparece deja una pérdida", () => {
    expect(leadChanges(new Map([[REY, "p1"]]), new Map())).toEqual([
      { objectiveId: REY, kind: ObjectiveLeadKind.LOST, playerId: "p1" },
    ]);
  });

  it("una competición sin poseedor en los dos lados no anota nada", () => {
    expect(leadChanges(new Map([[REY, null]]), new Map())).toEqual([]);
  });

  it("una competición que ya estaba vacía y ahora tiene poseedor se siembra", () => {
    expect(leadChanges(new Map([[REY, null]]), new Map([[REY, "p1"]]))).toEqual([
      { objectiveId: REY, kind: ObjectiveLeadKind.GAINED, playerId: "p1" },
    ]);
  });

  it("mismo poseedor en los dos lados: no hay nada que anotar (idempotencia)", () => {
    const estado = new Map([
      [REY, "p1"],
      [LOCO, "p2"],
    ]);

    expect(leadChanges(estado, new Map(estado))).toEqual([]);
  });

  it("con varias competiciones, los cambios salen en orden de id", () => {
    // El orden es determinista (por `objectiveId`) y no decide nada de lo que se lee, pero
    // la escritura no puede depender del orden del mapa.
    const cambios = leadChanges(
      new Map([
        [REY, "p1"],
        [LOCO, "p3"],
      ]),
      new Map([
        [LOCO, "p4"],
        [REY, "p2"],
      ]),
    );

    expect(cambios).toEqual([
      { objectiveId: LOCO, kind: ObjectiveLeadKind.LOST, playerId: "p3" },
      { objectiveId: LOCO, kind: ObjectiveLeadKind.GAINED, playerId: "p4" },
      { objectiveId: REY, kind: ObjectiveLeadKind.LOST, playerId: "p1" },
      { objectiveId: REY, kind: ObjectiveLeadKind.GAINED, playerId: "p2" },
    ]);
  });

  it("una competición que no cambia no aparece aunque otras sí", () => {
    const cambios = leadChanges(
      new Map([
        [REY, "p1"],
        [LOCO, "p3"],
      ]),
      new Map([
        [REY, "p1"],
        [LOCO, "p4"],
      ]),
    );

    expect(cambios).toEqual([
      { objectiveId: LOCO, kind: ObjectiveLeadKind.LOST, playerId: "p3" },
      { objectiveId: LOCO, kind: ObjectiveLeadKind.GAINED, playerId: "p4" },
    ]);
  });

  it("un jugador que pierde el liderazgo y lo recupera deja las cuatro filas", () => {
    // Es el ciclo que la issue pide poder leer en el historial: ganó, perdió y volvió a
    // ganar. La pérdida y la recuperación se anotan como dos cambios distintos, con su
    // instante, y la segunda ganancia no se funde con la primera.
    const anotadas: LeadEventRow[] = [fila(REY, "p1", ObjectiveLeadKind.GAINED, T1)];

    const perdido = leadChanges(leadHolders(anotadas), new Map([[REY, "p2"]]));

    expect(perdido).toEqual([
      { objectiveId: REY, kind: ObjectiveLeadKind.LOST, playerId: "p1" },
      { objectiveId: REY, kind: ObjectiveLeadKind.GAINED, playerId: "p2" },
    ]);

    for (const cambio of perdido) {
      anotadas.push(fila(cambio.objectiveId, cambio.playerId, cambio.kind, T2));
    }

    const recuperado = leadChanges(leadHolders(anotadas), new Map([[REY, "p1"]]));

    expect(recuperado).toEqual([
      { objectiveId: REY, kind: ObjectiveLeadKind.LOST, playerId: "p2" },
      { objectiveId: REY, kind: ObjectiveLeadKind.GAINED, playerId: "p1" },
    ]);

    for (const cambio of recuperado) {
      anotadas.push(fila(cambio.objectiveId, cambio.playerId, cambio.kind, T3));
    }

    expect(leadHolders(anotadas).get(REY)).toBe("p1");
    expect(leadChanges(leadHolders(anotadas), new Map([[REY, "p1"]]))).toEqual([]);
  });

  it("la reconciliación es idempotente: aplicar los cambios y volver a comparar no anota nada", () => {
    // Reproduce el ciclo completo de una pasada: el estado anotado se deduce del registro y
    // la lista que sale es la que se anexa. Una segunda pasada con el mismo cómputo tiene que
    // quedarse en blanco, que es lo que sostiene que el worker de 5 minutos no escriba.
    const anotadas: LeadEventRow[] = [fila(REY, "p1", ObjectiveLeadKind.GAINED, T1)];
    const actuales = new Map([
      [REY, "p2"],
      [LOCO, "p3"],
    ]);

    const cambios = leadChanges(leadHolders(anotadas), actuales);

    expect(cambios).toHaveLength(3);

    // Se anexan con el mismo instante las tres, como hace la reconciliación.
    for (const cambio of cambios) {
      anotadas.push(fila(cambio.objectiveId, cambio.playerId, cambio.kind, T2));
    }

    expect(leadChanges(leadHolders(anotadas), actuales)).toEqual([]);
  });
});

/** Fila mínima de partida clasificatoria para la reconstrucción del historial. */
function leadRow(
  player: { playerId: string; profileId: number; name: string },
  gameId: string,
  finishedAtMs: number,
  civ: string,
): ObjectiveMatchRow {
  return {
    ...player,
    avatarUrl: null,
    rankLevel: null,
    mode: "rm_solo",
    result: "WIN",
    civ,
    civRandomized: false,
    map: "Gorge",
    durationSeconds: 1_200,
    apm: 150,
    feudalAgeSeconds: 300,
    castleAgeSeconds: 600,
    imperialAgeSeconds: 1_200,
    villagersLost: 0,
    gildedVillagersLost: 0,
    mountedVillagersLost: 0,
    gameId,
    leaderboard: "rm_1v1",
    kind: "rm_1v1",
    startedAtMs: finishedAtMs - 300_000,
    finishedAtMs,
    paysVictoryPoints: true,
  };
}

describe("rebuildObjectiveLeadEvents", () => {
  const START = Date.parse("2026-09-15T10:00:00.000Z");
  const KURO = { playerId: "kuro", profileId: 2, name: "Kuro" };
  const JAYCE = { playerId: "jayce", profileId: 1, name: "Mr_Jayce TTV" };

  it("sin partidas no inventa eventos", () => {
    expect(rebuildObjectiveLeadEvents([], DEFAULT_RULESET, [])).toEqual({
      events: [],
      matches: 0,
      players: 0,
    });
  });

  it("con el desempate nuevo, Kuro conserva masterizando-japanese cuando Mr_Jayce empata después con más victorias totales", () => {
    // Kuro llega a 2 victorias con japoneses antes; Mr_Jayce empata después y tiene
    // más victorias totales (7 frente a 6). Con la cadena vieja, el empate en la
    // métrica cambiaba el poseedor y el historial anotaba un LOST/GAINED falso.
    const rows = [
      leadRow(KURO, "g1", START + 1_000, "japanese"),
      leadRow(JAYCE, "g2", START + 2_000, "japanese"),
      ...[3_000, 4_000, 5_000, 6_000, 7_000].map((offset, index) =>
        leadRow(JAYCE, `g-j${index}`, START + offset, "french"),
      ),
      ...[8_000, 9_000, 10_000, 11_000].map((offset, index) =>
        leadRow(KURO, `g-k${index}`, START + offset, "french"),
      ),
      leadRow(KURO, "g-kuro-2", START + 12_000, "japanese"),
      leadRow(JAYCE, "g-jayce-2", START + 13_000, "japanese"),
    ];

    const rebuilt = rebuildObjectiveLeadEvents(rows, DEFAULT_RULESET, []);
    const japanese = rebuilt.events.filter(
      (event) => event.objectiveId === "masterizando-japanese",
    );

    expect(japanese).toEqual([
      {
        objectiveId: "masterizando-japanese",
        playerId: "kuro",
        kind: ObjectiveLeadKind.GAINED,
        at: new Date(START + 1_000),
        editionFrom: new Date(DEFAULT_RULESET.window.from),
      },
    ]);
    expect(rebuilt.matches).toBe(rows.length);
    expect(rebuilt.players).toBe(2);
    // La reconstrucción no depende del orden de las filas de entrada.
    expect(rebuildObjectiveLeadEvents([...rows].reverse(), DEFAULT_RULESET, []).events).toEqual(
      rebuilt.events,
    );
  });
});

describe("versión y marca del historial de liderazgos", () => {
  const editionFrom = new Date("2026-09-15T00:00:00.000Z");

  it("sin marca, con otra versión o con otra edición hay que reconstruir", () => {
    expect(objectiveLeadHistoryNeedsRebuild(null, editionFrom)).toBe(true);
    expect(
      objectiveLeadHistoryNeedsRebuild(
        {
          version: OBJECTIVE_LEAD_HISTORY_VERSION - 1,
          editionFrom: editionFrom.toISOString(),
        },
        editionFrom,
      ),
    ).toBe(true);
    expect(
      objectiveLeadHistoryNeedsRebuild(
        {
          version: OBJECTIVE_LEAD_HISTORY_VERSION,
          editionFrom: "2026-08-01T00:00:00.000Z",
        },
        editionFrom,
      ),
    ).toBe(true);
  });

  it("con la marca de la versión y la edición activas no reconstruye", () => {
    const mark = createObjectiveLeadHistoryMark(editionFrom);

    expect(mark).toEqual({
      version: OBJECTIVE_LEAD_HISTORY_VERSION,
      editionFrom: editionFrom.toISOString(),
    });
    expect(readObjectiveLeadHistoryMark(mark)).toEqual(mark);
    expect(objectiveLeadHistoryNeedsRebuild(mark, editionFrom)).toBe(false);
  });

  it("una marca corrupta se trata como ausente", () => {
    expect(readObjectiveLeadHistoryMark(null)).toBeNull();
    expect(readObjectiveLeadHistoryMark("1")).toBeNull();
    expect(
      readObjectiveLeadHistoryMark({ version: "1", editionFrom: editionFrom.toISOString() }),
    ).toBeNull();
    expect(
      readObjectiveLeadHistoryMark({ version: 1.5, editionFrom: editionFrom.toISOString() }),
    ).toBeNull();
    expect(readObjectiveLeadHistoryMark({ version: 1 })).toBeNull();
  });
});
