import { describe, expect, it } from "vitest";

import { ObjectKind } from "@/generated/prisma/enums";
import { objectBadges, type ObjectBadgeSource } from "@/lib/object-badges";
import {
  limitObjectBadges,
  MAX_OBJECT_BADGES,
  MAX_OBJECT_BADGES_PER_ROLE,
} from "@/lib/objects";

/**
 * El icono de objeto de una fila de la clasificación (issue 243).
 *
 * Se fija el mapeo `ObjectAward` → badge sin base de datos: qué papel tiene el
 * portador (`throwable` mientras lo tenga ganado sin lanzar, `disadvantage` en cuanto
 * tenga una desventaja activa), el origen (`won` si lo tiene quien lo ganó,
 * `received` si se lo lanzaron), qué filas no se publican (las ya cerradas y las que
 * no tienen portador) y cómo se resuelven varios objetos del mismo jugador.
 *
 * La devolución es el caso que se escapa de una comparación de ids: el lanzamiento
 * devuelto deja al ganador como portador, pero el objeto ya no se puede lanzar.
 */

function award(overrides: Partial<ObjectBadgeSource> = {}): ObjectBadgeSource {
  return {
    kind: ObjectKind.MONEDA,
    penaltyId: "sin-2tc",
    winnerId: "ganador",
    holderId: "ganador",
    exitedAt: null,
    thrown: false,
    ...overrides,
  };
}

describe("objectBadges", () => {
  it("el ganador que todavía no lo ha lanzado lo tiene para tirar, con origen ganado", () => {
    expect(objectBadges([award()])).toEqual([
      { kind: ObjectKind.MONEDA, role: "throwable", origin: "won", penaltyId: "sin-2tc" },
    ]);
  });

  it("el que lo recibe lo porta como desventaja, con origen recibido", () => {
    expect(objectBadges([award({ holderId: "objetivo" })])).toEqual([
      { kind: ObjectKind.MONEDA, role: "disadvantage", origin: "received", penaltyId: "sin-2tc" },
    ]);
  });

  it("un lanzamiento devuelto deja al lanzador con la desventaja, sin poder relanzar y con origen ganado", () => {
    expect(objectBadges([award({ thrown: true })])).toEqual([
      { kind: ObjectKind.MONEDA, role: "disadvantage", origin: "won", penaltyId: "sin-2tc" },
    ]);
  });

  it("un objeto ya cumplido o retirado no se publica", () => {
    expect(objectBadges([award({ exitedAt: new Date("2026-11-20T09:00:00Z") })])).toEqual([]);
  });

  it("un premio sin portador no se atribuye a nadie", () => {
    expect(objectBadges([award({ holderId: null })])).toEqual([]);
  });

  it("con dos objetos activos devuelve los dos, en el orden del catálogo", () => {
    const badges = objectBadges([
      award({
        kind: ObjectKind.MONUMENTO,
        penaltyId: "sin-fuertes",
        holderId: "objetivo",
      }),
      award({ kind: ObjectKind.RELIQUIA, penaltyId: "sin-victoria-sagrada", thrown: true }),
    ]);

    expect(badges).toEqual([
      {
        kind: ObjectKind.RELIQUIA,
        role: "disadvantage",
        origin: "won",
        penaltyId: "sin-victoria-sagrada",
      },
      {
        kind: ObjectKind.MONUMENTO,
        role: "disadvantage",
        origin: "received",
        penaltyId: "sin-fuertes",
      },
    ]);
  });

  it("conserva una desventaja sin asignar como `null`", () => {
    expect(objectBadges([award({ penaltyId: null })])).toEqual([
      { kind: ObjectKind.MONEDA, role: "throwable", origin: "won", penaltyId: null },
    ]);
  });

  it("conserva el lanzable y la desventaja del mismo tipo, con la desventaja primero", () => {
    const desventaja = {
      kind: ObjectKind.MONEDA,
      role: "disadvantage" as const,
      origin: "won" as const,
      penaltyId: "sin-barcos-pesqueros",
    };
    const lanzable = {
      kind: ObjectKind.MONEDA,
      role: "throwable" as const,
      origin: "won" as const,
      penaltyId: "sin-barcos-pesqueros",
    };

    // El orden de entrada no cambia el resultado: siempre desventaja y después lanzable.
    expect(
      objectBadges([
        award({ penaltyId: "sin-barcos-pesqueros" }),
        award({ thrown: true, penaltyId: "sin-barcos-pesqueros" }),
      ]),
    ).toEqual([desventaja, lanzable]);

    expect(
      objectBadges([
        award({ thrown: true, penaltyId: "sin-barcos-pesqueros" }),
        award({ penaltyId: "sin-barcos-pesqueros" }),
      ]),
    ).toEqual([desventaja, lanzable]);
  });

  it("dos premios del mismo tipo y papel no duplican el badge", () => {
    const badges = objectBadges([
      award(),
      award({ penaltyId: "sin-barcos-pesqueros" }),
    ]);

    expect(badges).toHaveLength(1);
    expect(badges[0]?.role).toBe("throwable");
  });

  it("admite como máximo 6 badges: 3 lanzables y 3 desventajas", () => {
    const catalog = [
      { kind: ObjectKind.RELIQUIA, penaltyId: "sin-recoger-reliquias" },
      { kind: ObjectKind.MONEDA, penaltyId: "sin-2tc" },
      { kind: ObjectKind.MONUMENTO, penaltyId: "sin-fuertes" },
    ] as const;
    const awards: ObjectBadgeSource[] = [];

    for (const { kind, penaltyId } of catalog) {
      awards.push(award({ kind, penaltyId }));
      awards.push(award({ kind, penaltyId, winnerId: "otro", holderId: "ganador" }));
      // Repetidos del mismo tipo y papel: no suman iconos.
      awards.push(award({ kind, penaltyId }));
      awards.push(award({ kind, penaltyId, winnerId: "otro", holderId: "ganador" }));
    }

    const badges = objectBadges(awards);

    expect(badges).toHaveLength(MAX_OBJECT_BADGES);
    expect(badges).toHaveLength(6);
    expect(badges.filter(({ role }) => role === "throwable")).toHaveLength(3);
    expect(badges.filter(({ role }) => role === "disadvantage")).toHaveLength(3);
    expect(badges.map(({ kind, role }) => `${kind}-${role}`)).toEqual([
      `${ObjectKind.RELIQUIA}-disadvantage`,
      `${ObjectKind.RELIQUIA}-throwable`,
      `${ObjectKind.MONEDA}-disadvantage`,
      `${ObjectKind.MONEDA}-throwable`,
      `${ObjectKind.MONUMENTO}-disadvantage`,
      `${ObjectKind.MONUMENTO}-throwable`,
    ]);
  });

  it("limitObjectBadges conserva como máximo 3 de cada papel, sin cambiar el orden", () => {
    const badges = [
      { id: "t1", role: "throwable" as const },
      { id: "d1", role: "disadvantage" as const },
      { id: "t2", role: "throwable" as const },
      { id: "t3", role: "throwable" as const },
      { id: "d2", role: "disadvantage" as const },
      { id: "t4", role: "throwable" as const },
      { id: "d3", role: "disadvantage" as const },
      { id: "d4", role: "disadvantage" as const },
    ];

    expect(MAX_OBJECT_BADGES_PER_ROLE).toBe(3);
    expect(MAX_OBJECT_BADGES).toBe(6);
    expect(limitObjectBadges(badges, (badge) => badge.role).map(({ id }) => id)).toEqual([
      "t1", "d1", "t2", "t3", "d2", "d3",
    ]);
  });
});
