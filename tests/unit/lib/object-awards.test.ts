import { describe, expect, it } from "vitest";

import { ObjectKind } from "@/generated/prisma/enums";
import {
  applyObjectBlocks,
  autoFulfillObjectAwards,
  compareObjectThrowTargets,
  fulfillObject,
  readObjectThrowBlockersForAdmin,
  throwObject,
  type ObjectAwardsClient,
} from "@/lib/object-awards";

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
              toId: row.toId,
              at: row.at,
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
  it("incluye desventajas activas y lanzamientos de hoy aunque el premio sea anterior a la ventana del historial", async () => {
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
      throws: [
        {
          id: "throw-old",
          awardId: "award-old-closed",
          fromId: "objetivo",
          toId: "tercero",
          at: new Date("2026-12-10T09:00:00.000Z"),
          roll: 0.5,
          returned: false,
        },
      ],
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
        {
          kind: ObjectKind.MONEDA,
          holderId: "tercero",
          at: new Date("2026-12-10T09:00:00.000Z"),
          pending: false,
          disadvantageActive: false,
        },
      ]),
    );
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
