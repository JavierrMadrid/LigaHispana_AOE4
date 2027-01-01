import { describe, expect, it } from "vitest";

import { ObjectKind } from "@/generated/prisma/enums";
import {
  applyObjectBlocks,
  autoFulfillObjectAwards,
  compareObjectThrowTargets,
  fulfillObject,
  grantObjectAwardManually,
  readObjectThrowBlockersForAdmin,
  revokeObjectAwardsFromStreamExcluded,
  syncDailyObjectAwards,
  throwObject,
  type ObjectAwardsClient,
} from "@/lib/object-awards";
import { DEFAULT_RULESET } from "@/lib/scoring";

/**
 * El orden del desplegable de lanzamiento.
 *
 * Es la única parte de `object-awards.ts` que se puede probar sin base: el resto son
 * consultas y transacciones. Lo que se fija es el criterio que la UI hereda: puesto
 * ascendente, quien no tiene puesto al final y, dentro del empate, nombre y perfil.
 */

function target(rank: number | null, name: string, profileId: number) {
  return { rank, name, profileId };
}

describe("compareObjectThrowTargets", () => {
  it("ordena por puesto y deja al final a quien no tiene fila de clasificación", () => {
    const desordenados = [
      target(null, "Sin puesto", 9),
      target(2, "Zeta", 3),
      target(1, "Beta", 2),
      target(1, "Alfa", 5),
      target(1, "Alfa", 4),
    ];

    expect([...desordenados].sort(compareObjectThrowTargets)).toEqual([
      target(1, "Alfa", 4),
      target(1, "Alfa", 5),
      target(1, "Beta", 2),
      target(2, "Zeta", 3),
      target(null, "Sin puesto", 9),
    ]);
  });

  it("no depende del orden de entrada en los empates", () => {
    const a = target(3, "Mismo", 7);
    const b = target(3, "Mismo", 8);

    expect(compareObjectThrowTargets(a, b)).toBeLessThan(0);
    expect(compareObjectThrowTargets(b, a)).toBeGreaterThan(0);
    expect(compareObjectThrowTargets(a, a)).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Semántica de la desventaja al lanzar, con un cliente falso                  */
/* -------------------------------------------------------------------------- */

const NOW = new Date("2026-12-10T12:00:00.000Z");
const OLD = new Date("2026-12-09T10:00:00.000Z");
const LATER = new Date("2026-12-10T12:01:00.000Z");
const TEST_WINDOW = { from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" };

type FakeAward = {
  id: string;
  kind: ObjectKind;
  day: Date;
  penaltyId: string;
  winnerId: string;
  winnerMatchId: string;
  holderId: string | null;
  heldSince: Date | null;
  exitedAt: Date | null;
  satisfiedByMatchId: string | null;
  createdAt: Date;
  throws: FakeThrow[];
  notices: unknown[];
};

type FakeThrow = {
  id: string;
  awardId: string;
  fromId: string;
  toId: string;
  at: Date;
  roll: number;
  returned: boolean;
};

type FakeMatch = {
  id: string;
  gameId: string;
  playerId: string;
  startedAt: Date;
  excludedByAwardId: string | null;
  result: string;
  durationSeconds: number | null;
  winReason: string | null;
  summaryObjectFacts: unknown;
};

function makeAward(overrides: Partial<FakeAward> = {}): FakeAward {
  return {
    id: "award-1",
    kind: ObjectKind.MONEDA,
    day: new Date("2026-12-09T00:00:00.000Z"),
    penaltyId: "sin-2tc",
    winnerId: "ganador",
    winnerMatchId: "m-win",
    holderId: "ganador",
    heldSince: null,
    exitedAt: null,
    satisfiedByMatchId: null,
    createdAt: OLD,
    throws: [],
    notices: [],
    ...overrides,
  };
}

function makeMatch(overrides: Partial<FakeMatch> & { id: string; playerId: string; startedAt: Date }): FakeMatch {
  return {
    gameId: overrides.id,
    excludedByAwardId: null,
    result: "WIN",
    durationSeconds: 900,
    winReason: "Conquest",
    summaryObjectFacts: null,
    ...overrides,
  };
}

function fakeClient(input: {
  award: FakeAward;
  otherAwards?: FakeAward[];
  matches?: FakeMatch[];
  players?: string[];
  throws?: FakeThrow[];
  onQueryRaw?: (key: string, awards: FakeAward[]) => void;
  rulesetWindow?: { from: string; to: string | null };
}) {
  const awards = [input.award, ...(input.otherAwards ?? [])];
  const matches = (input.matches ?? []).map((match) => ({ ...match }));
  const throws = (input.throws ?? []).map((row) => ({ ...row }));
  const players = new Set(input.players ?? ["ganador", "objetivo", "portador"]);
  let throwSequence = throws.length;

  const cloneAward = (award: FakeAward) => ({ ...award, throws: [...award.throws] });

  const client = {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        where.key === "edition.config"
          ? { key: where.key, value: { version: 1, objectsEnabled: true } }
          : where.key === "scoring.ruleset"
            ? {
                key: where.key,
                value: {
                  version: DEFAULT_RULESET.version,
                  window: input.rulesetWindow ?? TEST_WINDOW,
                },
              }
            : null,
    },
    objectAward: {
      findUnique: async ({ where }: { where: { id?: string } }) => {
        const award = awards.find((item) => item.id === where.id);
        return award === undefined ? null : cloneAward(award);
      },
      findMany: async (args?: {
        where?: Record<string, unknown>;
        orderBy?: Record<string, unknown>;
      }) => {
        const where = args?.where ?? {};
        let found = awards.filter((award) => {
          if (where.kind !== undefined && award.kind !== where.kind) return false;
          if (where.exitedAt === null && award.exitedAt !== null) return false;
          if (
            where.heldSince !== undefined &&
            (where.heldSince as { not?: null }).not === null &&
            award.heldSince === null
          ) {
            return false;
          }
          if (
            where.holderId !== undefined &&
            (where.holderId as { not?: null }).not === null &&
            award.holderId === null
          ) {
            return false;
          }
          if (typeof where.holderId === "string" && award.holderId !== where.holderId) return false;
          return true;
        });
        if (args?.orderBy?.heldSince === "asc") {
          found = [...found].sort(
            (a, b) => (a.heldSince?.getTime() ?? 0) - (b.heldSince?.getTime() ?? 0),
          );
        }
        return found.map(cloneAward);
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<FakeAward> }) => {
        const award = awards.find((item) => item.id === where.id);
        if (award === undefined) throw new Error("award not found");
        Object.assign(award, data);
        return cloneAward(award);
      },
    },
    objectThrow: {
      findMany: async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        if (typeof where.awardId === "string") {
          return throws
            .filter((row) => row.awardId === where.awardId)
            .map((row) => ({
              fromId: row.fromId,
              toId: row.toId,
              at: row.at,
              returned: row.returned,
            }));
        }
        const awardWhere = where.award as { kind?: ObjectKind } | undefined;
        if (awardWhere?.kind !== undefined) {
          const minAt = (where.at as { gte?: Date } | undefined)?.gte;
          return throws
            .filter((row) => {
              const award = awards.find((item) => item.id === row.awardId);
              if (award?.kind !== awardWhere.kind) return false;
              if (where.returned === false && row.returned) return false;
              if (minAt !== undefined && row.at.getTime() < minAt.getTime()) return false;
              return true;
            })
            .map((row) => ({
              fromId: row.fromId,
              toId: row.toId,
              at: row.at,
              returned: row.returned,
              award: {
                kind: awards.find((item) => item.id === row.awardId)?.kind,
              },
            }));
        }
        return [];
      },
      create: async ({ data }: { data: Omit<FakeThrow, "id"> }) => {
        throwSequence += 1;
        const row: FakeThrow = { id: `throw-${throwSequence}`, ...data };
        throws.push(row);
        return { ...row };
      },
    },
    match: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const match = matches.find((item) => item.id === where.id);
        return match === undefined ? null : { ...match };
      },
      findMany: async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        return matches
          .filter((match) => {
            if (typeof where.playerId === "string" && match.playerId !== where.playerId) {
              return false;
            }
            if (where.excludedByAwardId === null && match.excludedByAwardId !== null) {
              return false;
            }
            if (
              typeof where.excludedByAwardId === "string" &&
              match.excludedByAwardId !== where.excludedByAwardId
            ) {
              return false;
            }
            const startedAt = where.startedAt as { gt?: Date; gte?: Date } | undefined;
            if (startedAt?.gt && match.startedAt.getTime() <= startedAt.gt.getTime()) {
              return false;
            }
            if (startedAt?.gte && match.startedAt.getTime() < startedAt.gte.getTime()) {
              return false;
            }
            return true;
          })
          .map((match) => ({ ...match }));
      },
      updateMany: async (args: {
        where: Record<string, unknown>;
        data: { excludedByAwardId: string | null };
      }) => {
        const where = args.where;
        let count = 0;
        for (const match of matches) {
          if (typeof where.playerId === "string" && match.playerId !== where.playerId) continue;
          if (where.excludedByAwardId === null && match.excludedByAwardId !== null) continue;
          const startedAt = where.startedAt as { gt?: Date; gte?: Date } | undefined;
          if (startedAt?.gt && match.startedAt.getTime() <= startedAt.gt.getTime()) continue;
          if (startedAt?.gte && match.startedAt.getTime() < startedAt.gte.getTime()) continue;
          match.excludedByAwardId = args.data.excludedByAwardId;
          count += 1;
        }
        return { count };
      },
    },
    player: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        players.has(where.id) ? { id: where.id, name: where.id } : null,
    },
    playerScore: {
      findUnique: async () => null,
      count: async () => 0,
    },
    $queryRaw: async (_strings: unknown, ...values: unknown[]) => {
      const key = typeof values[0] === "string" ? values[0] : "";
      input.onQueryRaw?.(key, awards);
      return [];
    },
    $transaction: async (
      operations:
        | Promise<unknown>[]
        | ((tx: unknown) => Promise<unknown>),
    ) =>
      Array.isArray(operations)
        ? Promise.all(operations)
        : operations(client),
  };

  return {
    state: { awards, matches, throws },
    client: client as unknown as ObjectAwardsClient,
  };
}

describe("readObjectThrowBlockersForAdmin", () => {
  it("incluye desventajas activas aunque el premio sea anterior a la ventana del historial", async () => {
    const activeOld = makeAward({
      id: "award-old-active",
      day: new Date("2026-11-01T00:00:00.000Z"),
      winnerId: "ganador",
      holderId: "objetivo",
      heldSince: new Date("2026-11-01T10:00:00.000Z"),
    });
    const closedOld = makeAward({
      id: "award-old-closed",
      day: new Date("2026-11-02T00:00:00.000Z"),
      winnerId: "ganador",
      holderId: "objetivo",
      heldSince: new Date("2026-11-02T10:00:00.000Z"),
      exitedAt: new Date("2026-11-03T10:00:00.000Z"),
    });
    const { client } = fakeClient({
      award: makeAward(),
      otherAwards: [activeOld, closedOld],
    });

    const blockers = await readObjectThrowBlockersForAdmin({
      client,
      awards: [{ id: "award-1", kind: ObjectKind.MONEDA }],
      now: NOW,
    });

    expect(blockers.get("award-1")?.applications).toEqual(
      expect.arrayContaining([
        {
          kind: ObjectKind.MONEDA,
          holderId: "objetivo",
          at: new Date("2026-11-01T10:00:00.000Z"),
          pending: true,
          disadvantageActive: true,
        },
      ]),
    );
  });
});

describe("throwObject: edición terminada", () => {
  const endedWindow = { from: "2026-11-01T00:00:00.000Z", to: "2026-12-10T00:00:00.000Z" };

  it("rechaza el lanzamiento si la edición ya terminó y no escribe nada", async () => {
    const { client, state } = fakeClient({ award: makeAward(), rulesetWindow: endedWindow });

    await expect(
      throwObject({
        client,
        awardId: "award-1",
        toId: "objetivo",
        now: NOW,
        random: () => 0.5,
      }),
    ).rejects.toThrow(/La edición ya ha terminado: no se pueden lanzar objetos/);

    expect(state.throws).toHaveLength(0);
    expect(state.awards[0]?.holderId).toBe("ganador");
    expect(state.awards[0]?.heldSince).toBeNull();
    expect(state.awards[0]?.exitedAt).toBeNull();
  });

  it("en el instante window.to ya está terminada (fin inclusivo)", async () => {
    const { client } = fakeClient({ award: makeAward(), rulesetWindow: endedWindow });

    await expect(
      throwObject({
        client,
        awardId: "award-1",
        toId: "objetivo",
        now: new Date(endedWindow.to),
        random: () => 0.5,
      }),
    ).rejects.toThrow(/edición ya ha terminado/);
  });

  it("un instante anterior a window.to sigue permitiendo lanzar", async () => {
    const { client, state } = fakeClient({ award: makeAward(), rulesetWindow: endedWindow });

    const result = await throwObject({
      client,
      awardId: "award-1",
      toId: "objetivo",
      now: new Date("2026-12-09T23:59:59.999Z"),
      random: () => 0.5,
    });

    expect(result.holderId).toBe("objetivo");
    expect(state.throws).toHaveLength(1);
  });
});

describe("throwObject y la nueva semántica de la desventaja", () => {
  it("permite lanzar a quien ya tiene un objeto del mismo tipo ganado sin lanzar", async () => {
    const { client, state } = fakeClient({
      award: makeAward(),
      otherAwards: [
        makeAward({
          id: "award-2",
          day: new Date("2026-12-08T00:00:00.000Z"),
          winnerId: "objetivo",
          holderId: "objetivo",
          heldSince: null,
        }),
      ],
    });

    const result = await throwObject({
      client,
      awardId: "award-1",
      toId: "objetivo",
      now: NOW,
      random: () => 0.5,
    });

    expect(result.returned).toBe(false);
    expect(state.awards[0]?.holderId).toBe("objetivo");
    expect(state.awards[0]?.heldSince).toEqual(NOW);
  });

  it("bloquea lanzar un objeto sin estrenar si una devolución aplicaría una segunda desventaja del mismo tipo al lanzador", async () => {
    const { client, state } = fakeClient({
      award: makeAward({ holderId: "ganador" }),
      otherAwards: [
        makeAward({
          id: "award-2",
          winnerId: "otro",
          holderId: "ganador",
          heldSince: OLD,
        }),
      ],
    });

    await expect(
      throwObject({
        client,
        awardId: "award-1",
        toId: "objetivo",
        now: NOW,
        random: () => 0.01,
      }),
    ).rejects.toThrow(/ya tienes aplicado un objeto de ese tipo/);
    expect(state.throws).toHaveLength(0);
  });

  it("rechaza el lanzamiento si otro lanzamiento deja una desventaja activa del mismo tipo en el objetivo antes de escribir", async () => {
    let injectado = false;
    const { client, state } = fakeClient({
      award: makeAward(),
      onQueryRaw: (key, awards) => {
        if (!injectado && key.includes("MONEDA")) {
          injectado = true;
          awards.push(
            makeAward({
              id: "award-carrera",
              winnerId: "otro",
              holderId: "objetivo",
              heldSince: OLD,
            }),
          );
        }
      },
    });

    await expect(
      throwObject({
        client,
        awardId: "award-1",
        toId: "objetivo",
        now: NOW,
        random: () => 0.5,
      }),
    ).rejects.toThrow(
      "No puedes lanzarle «Moneda del Rey falsificada» a objetivo: ya tiene una desventaja activa de ese tipo.",
    );
    expect(state.throws).toHaveLength(0);
    expect(state.awards.find((award) => award.id === "award-1")?.heldSince).toBeNull();
  });

  it("rechaza la devolución si otro lanzamiento deja una desventaja activa del mismo tipo en el lanzador antes de escribir", async () => {
    let injectado = false;
    const { client, state } = fakeClient({
      award: makeAward({ holderId: "ganador" }),
      onQueryRaw: (key, awards) => {
        if (!injectado && key.includes("MONEDA")) {
          injectado = true;
          awards.push(
            makeAward({
              id: "award-carrera",
              winnerId: "otro",
              holderId: "ganador",
              heldSince: OLD,
            }),
          );
        }
      },
    });

    await expect(
      throwObject({
        client,
        awardId: "award-1",
        toId: "objetivo",
        now: NOW,
        random: () => 0,
      }),
    ).rejects.toThrow(/ya tienes aplicado un objeto de ese tipo/);
    expect(state.throws).toHaveLength(0);
    expect(state.awards.find((award) => award.id === "award-1")?.heldSince).toBeNull();
  });

  it("bloquea el lanzamiento si el objetivo ya tiene una desventaja activa del mismo tipo", async () => {
    const { client } = fakeClient({
      award: makeAward(),
      otherAwards: [
        makeAward({
          id: "award-2",
          winnerId: "otro",
          holderId: "objetivo",
          heldSince: OLD,
        }),
      ],
    });

    await expect(
      throwObject({
        client,
        awardId: "award-1",
        toId: "objetivo",
        now: NOW,
        random: () => 0.5,
      }),
    ).rejects.toThrow(/desventaja activa de ese tipo/);
  });

  it("un premio ganado sin lanzar no bloquea partidas y al lanzarlo sin devolución activa al receptor", async () => {
    const { client, state } = fakeClient({
      award: makeAward(),
      matches: [
        makeMatch({
          id: "m-ganador",
          playerId: "ganador",
          startedAt: new Date("2026-12-10T11:00:00.000Z"),
        }),
        makeMatch({
          id: "m-objetivo-antes",
          playerId: "objetivo",
          startedAt: new Date("2026-12-10T11:30:00.000Z"),
        }),
        makeMatch({
          id: "m-objetivo-despues",
          playerId: "objetivo",
          startedAt: LATER,
        }),
      ],
    });

    expect(await applyObjectBlocks({ client })).toBe(0);
    expect(state.matches.every((match) => match.excludedByAwardId === null)).toBe(true);

    const result = await throwObject({
      client,
      awardId: "award-1",
      toId: "objetivo",
      now: NOW,
      random: () => 0.5,
    });

    expect(result.returned).toBe(false);
    expect(result.holderId).toBe("objetivo");
    expect(state.awards[0]?.holderId).toBe("objetivo");
    expect(state.awards[0]?.heldSince).toEqual(NOW);
    expect(state.awards[0]?.exitedAt).toBeNull();
    expect(state.throws).toHaveLength(1);
    expect(state.throws[0]?.returned).toBe(false);
    // El ganador nunca tuvo desventaja activa: ninguna de sus partidas queda marcada.
    expect(
      state.matches.find((match) => match.id === "m-ganador")?.excludedByAwardId,
    ).toBeNull();

    // La desventaja del receptor empieza en el instante del lanzamiento.
    expect(await applyObjectBlocks({ client })).toBe(1);
    expect(
      state.matches.find((match) => match.id === "m-objetivo-antes")?.excludedByAwardId,
    ).toBeNull();
    expect(
      state.matches.find((match) => match.id === "m-objetivo-despues")?.excludedByAwardId,
    ).toBe("award-1");
  });

  it("si el lanzador ya tenía desventaja activa, al lanzar sin devolución se marcan sus partidas", async () => {
    const { client, state } = fakeClient({
      award: makeAward({ holderId: "portador", heldSince: OLD }),
      matches: [
        makeMatch({
          id: "m-portador-antes",
          playerId: "portador",
          startedAt: new Date("2026-12-09T09:00:00.000Z"),
        }),
        makeMatch({
          id: "m-portador-ventana",
          playerId: "portador",
          startedAt: new Date("2026-12-09T12:00:00.000Z"),
        }),
      ],
    });

    await throwObject({
      client,
      awardId: "award-1",
      toId: "objetivo",
      now: NOW,
      random: () => 0.5,
    });

    expect(state.awards[0]?.holderId).toBe("objetivo");
    expect(state.awards[0]?.heldSince).toEqual(NOW);
    expect(
      state.matches.find((match) => match.id === "m-portador-antes")?.excludedByAwardId,
    ).toBeNull();
    expect(
      state.matches.find((match) => match.id === "m-portador-ventana")?.excludedByAwardId,
    ).toBe("award-1");
  });

  it("una devolución a un ganador sin desventaja activa fija heldSince en ahora y pierde el objeto", async () => {
    const { client, state } = fakeClient({
      award: makeAward(),
      matches: [
        makeMatch({
          id: "m-ganador-justo",
          playerId: "ganador",
          startedAt: NOW,
        }),
        makeMatch({
          id: "m-ganador-despues",
          playerId: "ganador",
          startedAt: LATER,
        }),
      ],
    });

    const result = await throwObject({
      client,
      awardId: "award-1",
      toId: "objetivo",
      now: NOW,
      random: () => 0,
    });

    expect(result.returned).toBe(true);
    expect(result.holderId).toBe("ganador");
    expect(state.awards[0]?.holderId).toBe("ganador");
    expect(state.awards[0]?.heldSince).toEqual(NOW);
    expect(state.throws[0]?.returned).toBe(true);

    expect(await applyObjectBlocks({ client })).toBe(1);
    expect(
      state.matches.find((match) => match.id === "m-ganador-justo")?.excludedByAwardId,
    ).toBeNull();
    expect(
      state.matches.find((match) => match.id === "m-ganador-despues")?.excludedByAwardId,
    ).toBe("award-1");

    await expect(
      throwObject({
        client,
        awardId: "award-1",
        toId: "objetivo",
        now: LATER,
        random: () => 0.5,
      }),
    ).rejects.toThrow(/se perdió/);
  });

  it("una devolución a quien ya tenía desventaja activa conserva su heldSince", async () => {
    const { client, state } = fakeClient({
      award: makeAward({ holderId: "portador", heldSince: OLD }),
    });

    const result = await throwObject({
      client,
      awardId: "award-1",
      toId: "objetivo",
      now: NOW,
      random: () => 0,
    });

    expect(result.returned).toBe(true);
    expect(state.awards[0]?.holderId).toBe("portador");
    expect(state.awards[0]?.heldSince).toEqual(OLD);
  });

  it("fulfillObject rechaza un objeto ganado sin lanzar y cierra una desventaja activa", async () => {
    const sinDesventaja = fakeClient({
      award: makeAward(),
      matches: [
        makeMatch({
          id: "m-1",
          playerId: "ganador",
          startedAt: LATER,
        }),
      ],
    });

    await expect(
      fulfillObject({ client: sinDesventaja.client, awardId: "award-1", matchId: "m-1" }),
    ).rejects.toThrow(/sin lanzar/);

    const activa = fakeClient({
      award: makeAward({ holderId: "portador", heldSince: OLD }),
      matches: [
        makeMatch({
          id: "m-1",
          playerId: "portador",
          startedAt: new Date("2026-12-09T12:00:00.000Z"),
          excludedByAwardId: "award-1",
        }),
        makeMatch({
          id: "m-2",
          playerId: "portador",
          startedAt: new Date("2026-12-09T13:00:00.000Z"),
          excludedByAwardId: "award-1",
        }),
      ],
    });

    const updated = await fulfillObject({
      client: activa.client,
      awardId: "award-1",
      matchId: "m-1",
    });

    expect(updated.exitedAt).toEqual(new Date("2026-12-09T12:00:00.000Z"));
    expect(updated.satisfiedByMatchId).toBe("m-1");
    expect(
      activa.state.matches.find((match) => match.id === "m-1")?.excludedByAwardId,
    ).toBeNull();
    expect(
      activa.state.matches.find((match) => match.id === "m-2")?.excludedByAwardId,
    ).toBeNull();
  });

  it("autoFulfillObjectAwards ignora los premios ganados sin lanzar", async () => {
    const { client } = fakeClient({
      award: makeAward(),
      matches: [
        makeMatch({
          id: "m-1",
          playerId: "ganador",
          startedAt: LATER,
        }),
      ],
    });

    const result = await autoFulfillObjectAwards({ client });

    expect(result.checked).toBe(0);
    expect(result.fulfilled).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Revocación de premios sobre partidas excluidas por falta de directo         */
/* -------------------------------------------------------------------------- */

type RevocationMatch = FakeMatch & { streamExcludedAt: Date | null };

function makeRevocationMatch(
  overrides: Partial<RevocationMatch> & { id: string; playerId: string; startedAt: Date },
): RevocationMatch {
  return {
    gameId: overrides.id,
    excludedByAwardId: null,
    result: "WIN",
    durationSeconds: 900,
    winReason: "Conquest",
    summaryObjectFacts: null,
    streamExcludedAt: null,
    ...overrides,
  };
}

/**
 * Cliente falso para la revocación: como el archivo no tiene factoria que soporte
 * `streamExcludedAt` ni `delete`, este cliente registers los borrados en
 * `state.deletedAwards` y deja consultar los lanzamientos de cada premio por id.
 */
function fakeRevocationClient(input: {
  awards: FakeAward[];
  matches?: RevocationMatch[];
  throws?: FakeThrow[];
  objectsEnabled?: boolean;
}) {
  const awards = input.awards.map((award) => ({ ...award }));
  const matches = (input.matches ?? []).map((match) => ({ ...match }));
  const throws = (input.throws ?? []).map((row) => ({ ...row }));
  const deletedAwards: string[] = [];
  const objectsEnabled = input.objectsEnabled ?? true;

  const cloneAward = (award: FakeAward) => ({
    ...award,
    throws: throws.filter((row) => row.awardId === award.id).map((row) => ({ ...row })),
  });

  const client = {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        where.key === "edition.config"
          ? { key: where.key, value: { version: 1, objectsEnabled } }
          : null,
    },
    match: {
      findMany: async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        const streamExcludedAt = where.streamExcludedAt as { not?: unknown } | null | undefined;
        return matches
          .filter((match) => {
            if (streamExcludedAt === undefined) return true;
            if (streamExcludedAt === null) return match.streamExcludedAt === null;
            if (
              streamExcludedAt !== null &&
              typeof streamExcludedAt === "object" &&
              streamExcludedAt.not === null
            ) {
              return match.streamExcludedAt !== null;
            }
            return true;
          })
          .map((match) => ({ ...match }));
      },
    },
    objectAward: {
      findMany: async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        const winnerMatchId = where.winnerMatchId as string | { in: string[] } | undefined;
        const exitedAt = where.exitedAt as unknown;
        let found = awards;
        if (typeof winnerMatchId === "string") {
          found = found.filter((award) => award.winnerMatchId === winnerMatchId);
        } else if (
          winnerMatchId !== undefined &&
          winnerMatchId !== null &&
          Array.isArray(winnerMatchId.in)
        ) {
          found = found.filter((award) => winnerMatchId.in.includes(award.winnerMatchId));
        }
        // `exitedAt: null` es el filtro de "solo abiertos" de la revocación: los
        // premios ya cerrados no entran en la consulta.
        if (exitedAt === null) {
          found = found.filter((award) => award.exitedAt === null);
        }
        return found.map(cloneAward);
      },
      findUnique: async ({ where }: { where: { id?: string } }) => {
        const award = awards.find((item) => item.id === where.id);
        return award === undefined ? null : cloneAward(award);
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const index = awards.findIndex((item) => item.id === where.id);
        if (index === -1) throw new Error("award not found");
        const [removed] = awards.splice(index, 1);
        deletedAwards.push(removed.id);
        return cloneAward(removed);
      },
    },
    objectThrow: {
      findMany: async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        const awardId = where.awardId as string | { in: string[] } | undefined;
        if (typeof awardId === "string") {
          return throws.filter((row) => row.awardId === awardId).map((row) => ({ ...row }));
        }
        if (awardId !== undefined && awardId !== null && Array.isArray(awardId.in)) {
          return throws.filter((row) => awardId.in.includes(row.awardId)).map((row) => ({ ...row }));
        }
        return [];
      },
      findFirst: async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        if (typeof where.awardId === "string") {
          const row = throws.find((item) => item.awardId === where.awardId);
          return row === undefined ? null : { ...row };
        }
        return null;
      },
      count: async (args?: { where?: Record<string, unknown> }) => {
        const where = args?.where ?? {};
        if (typeof where.awardId === "string") {
          return throws.filter((row) => row.awardId === where.awardId).length;
        }
        return throws.length;
      },
    },
    $transaction: async (
      operations: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>),
    ) =>
      Array.isArray(operations)
        ? Promise.all(operations)
        : operations(client),
  };

  return {
    state: { awards, matches, throws, deletedAwards },
    client: client as unknown as ObjectAwardsClient,
  };
}

describe("revokeObjectAwardsFromStreamExcluded", () => {
  it("elimina el premio sin lanzamientos sobre una partida excluida y lo cuenta como revocado", async () => {
    const { client, state } = fakeRevocationClient({
      awards: [makeAward({ winnerMatchId: "m-excluida" })],
      matches: [
        makeRevocationMatch({
          id: "m-excluida",
          playerId: "ganador",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
      ],
    });

    const result = await revokeObjectAwardsFromStreamExcluded({ client });

    expect(result).toEqual({ revoked: 1, flagged: [] });
    expect(state.deletedAwards).toEqual(["award-1"]);
    expect(state.awards.find((award) => award.id === "award-1")).toBeUndefined();
  });

  it("no elimina el premio con lanzamientos sobre una partida excluida y lo marca para revision", async () => {
    const { client, state } = fakeRevocationClient({
      awards: [makeAward({ winnerMatchId: "m-excluida" })],
      matches: [
        makeRevocationMatch({
          id: "m-excluida",
          playerId: "ganador",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
      ],
      throws: [
        {
          id: "throw-1",
          awardId: "award-1",
          fromId: "ganador",
          toId: "objetivo",
          at: OLD,
          roll: 0.5,
          returned: false,
        },
      ],
    });

    const result = await revokeObjectAwardsFromStreamExcluded({ client });

    expect(result).toEqual({ revoked: 0, flagged: ["award-1"] });
    expect(state.deletedAwards).toEqual([]);
    expect(state.awards.find((award) => award.id === "award-1")).toBeDefined();
  });

  it("no elimina el premio inconsistente con heldSince informado y sin lanzamientos", async () => {
    const { client, state } = fakeRevocationClient({
      awards: [makeAward({ winnerMatchId: "m-excluida", heldSince: OLD })],
      matches: [
        makeRevocationMatch({
          id: "m-excluida",
          playerId: "ganador",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
      ],
    });

    const result = await revokeObjectAwardsFromStreamExcluded({ client });

    expect(result).toEqual({ revoked: 0, flagged: ["award-1"] });
    expect(state.deletedAwards).toEqual([]);
    expect(state.awards.find((award) => award.id === "award-1")).toBeDefined();
  });

  it("no toca el premio cuya partida ganadora no esta excluida", async () => {
    const { client, state } = fakeRevocationClient({
      awards: [makeAward({ winnerMatchId: "m-normal" })],
      matches: [
        makeRevocationMatch({
          id: "m-normal",
          playerId: "ganador",
          startedAt: OLD,
        }),
        makeRevocationMatch({
          id: "m-excluida-otro",
          playerId: "objetivo",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
      ],
    });

    const result = await revokeObjectAwardsFromStreamExcluded({ client });

    expect(result).toEqual({ revoked: 0, flagged: [] });
    expect(state.deletedAwards).toEqual([]);
    expect(state.awards.find((award) => award.id === "award-1")).toBeDefined();
  });

  it("no toca el premio ya cerrado sobre una partida excluida", async () => {
    const { client, state } = fakeRevocationClient({
      awards: [makeAward({ winnerMatchId: "m-excluida", exitedAt: OLD })],
      matches: [
        makeRevocationMatch({
          id: "m-excluida",
          playerId: "ganador",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
      ],
    });

    const result = await revokeObjectAwardsFromStreamExcluded({ client });

    expect(result).toEqual({ revoked: 0, flagged: [] });
    expect(state.deletedAwards).toEqual([]);
    expect(state.awards.find((award) => award.id === "award-1")).toBeDefined();
  });

  it("con el modo de objetos apagado no hace nada y devuelve ceros", async () => {
    const { client, state } = fakeRevocationClient({
      awards: [makeAward({ winnerMatchId: "m-excluida" })],
      matches: [
        makeRevocationMatch({
          id: "m-excluida",
          playerId: "ganador",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
      ],
      objectsEnabled: false,
    });

    const result = await revokeObjectAwardsFromStreamExcluded({ client });

    expect(result).toEqual({ revoked: 0, flagged: [] });
    expect(state.deletedAwards).toEqual([]);
  });

  it("revoca y marca en una sola pasada cuando hay premios mezclados", async () => {
    const { client, state } = fakeRevocationClient({
      awards: [
        makeAward({ id: "award-revocable", winnerMatchId: "m-excluida-1" }),
        makeAward({ id: "award-lanzado", winnerMatchId: "m-excluida-1" }),
        makeAward({ id: "award-inconsistente", winnerMatchId: "m-excluida-2", heldSince: OLD }),
        makeAward({ id: "award-cerrado", winnerMatchId: "m-excluida-2", exitedAt: OLD }),
        makeAward({ id: "award-fuera", winnerMatchId: "m-normal" }),
      ],
      matches: [
        makeRevocationMatch({
          id: "m-excluida-1",
          playerId: "ganador",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
        makeRevocationMatch({
          id: "m-excluida-2",
          playerId: "objetivo",
          startedAt: OLD,
          streamExcludedAt: OLD,
        }),
        makeRevocationMatch({
          id: "m-normal",
          playerId: "portador",
          startedAt: OLD,
        }),
      ],
      throws: [
        {
          id: "throw-1",
          awardId: "award-lanzado",
          fromId: "ganador",
          toId: "objetivo",
          at: OLD,
          roll: 0.5,
          returned: false,
        },
      ],
    });

    const result = await revokeObjectAwardsFromStreamExcluded({ client });

    expect(result.revoked).toBe(1);
    expect(result.flagged).toHaveLength(2);
    expect(result.flagged).toEqual(
      expect.arrayContaining(["award-lanzado", "award-inconsistente"]),
    );
    expect(state.deletedAwards).toEqual(["award-revocable"]);
    expect(state.awards.find((award) => award.id === "award-lanzado")).toBeDefined();
    expect(state.awards.find((award) => award.id === "award-inconsistente")).toBeDefined();
    expect(state.awards.find((award) => award.id === "award-cerrado")).toBeDefined();
    expect(state.awards.find((award) => award.id === "award-fuera")).toBeDefined();
  });
});

/* -------------------------------------------------------------------------- */
/* Alta manual por rendición: protección por falta de directo (Tarea 3)         */
/* -------------------------------------------------------------------------- */

/**
 * Reloj posterior a la partida de ejemplo: `grantObjectAwardManually()` rechaza
 * partidas todavía no empezadas, y la ventana del ruleset por defecto (que el
 * cliente falso deja leer de `Setting`, devolviendo `null` para la clave
 * `scoring.ruleset`) va del 2026-09-15 al 2026-10-15.
 */
const MANUAL_NOW = new Date("2026-10-01T12:00:00.000Z");

/**
 * Partida ganada por rendición y clasificatoria por lo demás: jugador aprobado,
 * victoria, motivo de rendición, dentro de la ventana del ruleset por defecto,
 * sin revertir ni excluir. `streamVerified` es lo que varía por test.
 */
type ManualGrantMatch = {
  id: string;
  gameId: string;
  playerId: string;
  mode: string;
  result: string;
  winReason: string;
  startedAt: Date;
  finishedAt: Date;
  revertedAt: Date | null;
  excludedByAwardId: string | null;
  streamExcludedAt: Date | null;
  streamVerified: boolean | null;
  rawJson: unknown;
};

function makeManualGrantMatch(overrides: Partial<ManualGrantMatch> = {}): ManualGrantMatch {
  return {
    id: "m-rendicion",
    gameId: "game-rendicion",
    playerId: "ganador",
    mode: "rm_solo",
    result: "WIN",
    winReason: "Surrender",
    startedAt: new Date("2026-10-01T10:00:00.000Z"),
    finishedAt: new Date("2026-10-01T10:45:00.000Z"),
    revertedAt: null,
    excludedByAwardId: null,
    streamExcludedAt: null,
    streamVerified: true,
    rawJson: null,
    ...overrides,
  };
}

/**
 * Cliente falso para el alta manual, siguiendo el patrón de los clientes de
 * arriba: `setting.findUnique` simula `Setting["edition.config"]` con
 * `objectsEnabled` y `streamingRequired` (el mismo mecanismo con el que
 * `readEditionConfig()` lee la configuración); las demás claves de `Setting`
 * devuelven `null`, así que el ruleset y los cortes salen de sus valores por
 * defecto. La partida se devuelve con su jugador aprobado anidado, y los
 * premios creados se registran en `state.createdAwards`.
 */
function fakeManualGrantClient(input: {
  matches?: ManualGrantMatch[];
  objectsEnabled?: boolean;
  streamingRequired?: boolean;
}) {
  const matches = (input.matches ?? [makeManualGrantMatch()]).map((match) => ({ ...match }));
  const createdAwards: Array<Record<string, unknown>> = [];

  const client = {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) => {
        if (where.key === "edition.config") {
          return {
            key: where.key,
            value: {
              version: 1,
              objectsEnabled: input.objectsEnabled ?? true,
              streamingRequired: input.streamingRequired ?? false,
            },
          };
        }
        return null;
      },
    },
    match: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const match = matches.find((item) => item.id === where.id);
        if (match === undefined) return null;
        return {
          ...match,
          player: {
            status: "APPROVED",
            profileId: 1234,
            registeredAt: new Date("2026-09-01T00:00:00.000Z"),
          },
        };
      },
    },
    objectAward: {
      findUnique: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `award-creado-${createdAwards.length + 1}`, ...data };
        createdAwards.push(row);
        return row;
      },
    },
  };

  return {
    state: { matches, createdAwards },
    client: client as unknown as ObjectAwardsClient,
  };
}

describe("grantObjectAwardManually", () => {
  it("rechaza la partida sin evidencia de directo verificada cuando la edición exige retransmisión, con el mensaje exacto y sin crear el premio", async () => {
    const { client, state } = fakeManualGrantClient({
      streamingRequired: true,
      matches: [makeManualGrantMatch({ streamVerified: false })],
    });

    const error = await grantObjectAwardManually(
      { kind: ObjectKind.RELIQUIA, matchId: "m-rendicion" },
      { client, now: MANUAL_NOW, random: () => 0.5 },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "La partida no tiene evidencia de directo verificada y esta edición exige retransmisión: no se puede otorgar el objeto.",
    );
    expect(state.createdAwards).toHaveLength(0);
  });

  it("con la retransmisión no exigida, una partida vieja con streamVerified false no bloquea el alta", async () => {
    const { client, state } = fakeManualGrantClient({
      streamingRequired: false,
      matches: [makeManualGrantMatch({ streamVerified: false })],
    });

    const award = await grantObjectAwardManually(
      { kind: ObjectKind.RELIQUIA, matchId: "m-rendicion" },
      { client, now: MANUAL_NOW, random: () => 0.5 },
    );

    expect(award.winnerMatchId).toBe("m-rendicion");
    expect(award.winnerId).toBe("ganador");
    expect(state.createdAwards).toHaveLength(1);
  });

  it("con retransmisión exigida, una partida sin comprobar (streamVerified null) sigue el flujo normal", async () => {
    const { client, state } = fakeManualGrantClient({
      streamingRequired: true,
      matches: [makeManualGrantMatch({ streamVerified: null })],
    });

    const award = await grantObjectAwardManually(
      { kind: ObjectKind.MONUMENTO, matchId: "m-rendicion" },
      { client, now: MANUAL_NOW, random: () => 0.5 },
    );

    expect(award.winnerMatchId).toBe("m-rendicion");
    expect(state.createdAwards).toHaveLength(1);
  });

  it("con retransmisión exigida, una partida con el directo verificado sigue el flujo normal", async () => {
    const { client, state } = fakeManualGrantClient({
      streamingRequired: true,
      matches: [makeManualGrantMatch({ streamVerified: true })],
    });

    const award = await grantObjectAwardManually(
      { kind: ObjectKind.RELIQUIA, matchId: "m-rendicion" },
      { client, now: MANUAL_NOW, random: () => 0.5 },
    );

    expect(award.winnerMatchId).toBe("m-rendicion");
    expect(state.createdAwards).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/* Premio del día: reconciliación y consulta de pendientes                     */
/* -------------------------------------------------------------------------- */

type SyncCandidateRow = {
  id: string;
  gameId: string;
  playerId: string;
  startedAtMs: number;
  winReason: string | null;
  durationSeconds: number | null;
};

type SyncWinnerMatchRow = {
  id: string;
  gameId: string;
  playerId: string;
  startedAt: Date;
};

function rawQueryText(query: unknown): string {
  return Object.getOwnPropertyNames(query as object)
    .map((key) => {
      const value = (query as Record<string, unknown>)[key];
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return value.map((item) => String(item)).join(" ");
      return JSON.stringify(value);
    })
    .join(" ");
}

function fakeSyncDailyClient(input: {
  candidateRows?: SyncCandidateRow[];
  pendingRows?: Array<{ playerId: string; dayMs: number }>;
  awards?: FakeAward[];
  winnerMatches?: SyncWinnerMatchRow[];
  objectsEnabled?: boolean;
} = {}) {
  const awards = (input.awards ?? []).map((award) => ({ ...award }));
  const winnerMatches = (input.winnerMatches ?? []).map((match) => ({ ...match }));
  const created: Array<Record<string, unknown>> = [];
  const updates: Array<{ where: { id: string }; data: { winnerMatchId: string } }> = [];
  const rawQueries: unknown[] = [];
  const transactionOptions: unknown[] = [];

  const client = {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        where.key === "edition.config"
          ? {
              key: where.key,
              value: { version: 1, objectsEnabled: input.objectsEnabled ?? true },
            }
          : null,
    },
    $queryRaw: async (query: unknown) => {
      rawQueries.push(query);
      return rawQueryText(query).includes("summaryCheckedAt")
        ? (input.pendingRows ?? [])
        : (input.candidateRows ?? []);
    },
    $transaction: async (
      callback: (tx: unknown) => Promise<unknown>,
      options?: { isolationLevel?: string },
    ) => {
      transactionOptions.push(options);
      return callback(client);
    },
    objectAward: {
      findMany: async () =>
        awards.map((award) => ({
          id: award.id,
          kind: award.kind,
          day: award.day,
          winnerId: award.winnerId,
          winnerMatchId: award.winnerMatchId,
        })),
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { winnerMatchId: string };
      }) => {
        updates.push({ where, data });
        const award = awards.find((item) => item.id === where.id);
        if (award === undefined) throw new Error("award not found");
        Object.assign(award, data);
        return { ...award };
      },
      createManyAndReturn: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        const rows = data.map((item, index) => {
          const row = { id: `created-${created.length + index + 1}`, ...item };
          created.push(row);
          return row;
        });
        return rows;
      },
    },
    match: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        winnerMatches
          .filter((match) => where.id.in.includes(match.id))
          .map((match) => ({ ...match })),
    },
  };

  return {
    state: { awards, created, updates, rawQueries, transactionOptions },
    client: client as unknown as ObjectAwardsClient,
  };
}

describe("syncDailyObjectAwards", () => {
  it("reconcilia a la victoria más temprana cuando el resumen llega tarde y solo toca winnerMatchId", async () => {
    const award = makeAward({
      id: "award-moneda",
      kind: ObjectKind.MONEDA,
      day: new Date("2026-12-21T00:00:00.000Z"),
      winnerId: "mr-jayse",
      winnerMatchId: "m-tarde",
      holderId: "objetivo",
      penaltyId: "sin-barcos-pesqueros",
      heldSince: OLD,
    });
    const { client, state } = fakeSyncDailyClient({
      awards: [award],
      candidateRows: [
        {
          id: "m-tarde",
          gameId: "266251808",
          playerId: "mr-jayse",
          startedAtMs: Date.parse("2026-12-21T14:39:15.000Z"),
          winReason: "Elimination",
          durationSeconds: 1236,
        },
        {
          id: "m-primera",
          gameId: "266246604",
          playerId: "mr-jayse",
          startedAtMs: Date.parse("2026-12-21T14:03:54.000Z"),
          winReason: "Elimination",
          durationSeconds: 861,
        },
        {
          id: "m-rendicion",
          gameId: "266249045",
          playerId: "mr-jayse",
          startedAtMs: Date.parse("2026-12-21T14:19:52.000Z"),
          winReason: "Surrender",
          durationSeconds: 1088,
        },
      ],
      winnerMatches: [
        {
          id: "m-tarde",
          gameId: "266251808",
          playerId: "mr-jayse",
          startedAt: new Date("2026-12-21T14:39:15.000Z"),
        },
      ],
    });

    const result = await syncDailyObjectAwards({
      client,
      now: new Date("2026-12-22T00:00:00.000Z"),
      random: () => 0.5,
    });

    expect(result).toEqual({ created: 0, updated: 1, awards: [] });
    expect(state.updates).toEqual([
      { where: { id: "award-moneda" }, data: { winnerMatchId: "m-primera" } },
    ]);
    expect(state.awards[0]?.winnerMatchId).toBe("m-primera");
    expect(state.awards[0]?.holderId).toBe("objetivo");
    expect(state.awards[0]?.penaltyId).toBe("sin-barcos-pesqueros");
    expect(state.awards[0]?.heldSince).toEqual(OLD);
    expect(state.transactionOptions).toEqual([
      { isolationLevel: "RepeatableRead" },
    ]);
    expect(state.rawQueries).toHaveLength(2);
    expect(rawQueryText(state.rawQueries[1])).toContain("historyPublic");
    expect(rawQueryText(state.rawQueries[1])).toContain("is distinct from false");
  });

  it("no pisa un alta manual cuando la partida actual es anterior que la candidata", async () => {
    const award = makeAward({
      id: "award-manual",
      kind: ObjectKind.RELIQUIA,
      day: new Date("2026-12-21T00:00:00.000Z"),
      winnerId: "ana",
      winnerMatchId: "m-rendicion",
    });
    const { client, state } = fakeSyncDailyClient({
      awards: [award],
      candidateRows: [
        {
          id: "m-sagrada",
          gameId: "2",
          playerId: "ana",
          startedAtMs: Date.parse("2026-12-21T12:00:00.000Z"),
          winReason: "Sacred Victory",
          durationSeconds: 900,
        },
      ],
      winnerMatches: [
        {
          id: "m-rendicion",
          gameId: "1",
          playerId: "ana",
          startedAt: new Date("2026-12-21T09:00:00.000Z"),
        },
      ],
    });

    const result = await syncDailyObjectAwards({
      client,
      now: new Date("2026-12-22T00:00:00.000Z"),
      random: () => 0.5,
    });

    expect(result).toEqual({ created: 0, updated: 0, awards: [] });
    expect(state.updates).toEqual([]);
    expect(state.awards[0]?.winnerMatchId).toBe("m-rendicion");
  });
});
