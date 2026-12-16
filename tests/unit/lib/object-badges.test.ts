import { describe, expect, it } from "vitest";

import { ObjectKind } from "@/generated/prisma/enums";
import { objectBadges, type ObjectBadgeSource } from "@/lib/object-badges";

/**
 * El icono de objeto de una fila de la clasificación (issue 243).
 *
 * Se fija el mapeo `ObjectAward` → badge sin base de datos: qué papel tiene el
 * portador (`throwable` mientras lo tenga ganado sin lanzar, `disadvantage` en cuanto
 * tenga una desventaja activa), el origen (`won` si lo tiene quien lo ganó,
 * `received` si se lo lanzaron), qué filas no se publican (las ya cerradas y las que
 * no tienen portador) y cómo se resuelven varios objetos del mismo jugador: salen
 * todos los activos, sin deduplicar por tipo y papel ni aplicar tope, en el orden
 * del catálogo y, dentro de cada tipo, primero la desventaja y después el lanzable.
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

  it("conserva dos premios del mismo tipo y papel, con sus dos badges", () => {
    const badges = objectBadges([
      award({ penaltyId: "sin-2tc" }),
      award({ penaltyId: "sin-barcos-pesqueros" }),
    ]);

    expect(badges).toEqual([
      {
        kind: ObjectKind.MONEDA,
        role: "throwable",
        origin: "won",
        penaltyId: "sin-2tc",
      },
      {
        kind: ObjectKind.MONEDA,
        role: "throwable",
        origin: "won",
        penaltyId: "sin-barcos-pesqueros",
      },
    ]);
  });

  it("dos MONEDA throwable de días distintos producen dos badges en orden de entrada", () => {
    const badges = objectBadges([
      award({ penaltyId: "sin-2tc" }),
      award({ penaltyId: "sin-militares-5min" }),
    ]);

    expect(badges).toHaveLength(2);
    expect(badges.map(({ penaltyId }) => penaltyId)).toEqual([
      "sin-2tc",
      "sin-militares-5min",
    ]);
  });

  it("muestra todos los activos aunque sean más de 6, con el orden del catálogo", () => {
    const awards: ObjectBadgeSource[] = [
      award({ kind: ObjectKind.MONUMENTO, penaltyId: "sin-fuertes" }),
      award({ kind: ObjectKind.MONEDA, penaltyId: "sin-2tc" }),
      award({ kind: ObjectKind.RELIQUIA, penaltyId: "sin-recoger-reliquias" }),
      award({ kind: ObjectKind.MONUMENTO, penaltyId: "sin-murallas", thrown: true }),
      award({ kind: ObjectKind.MONEDA, penaltyId: "sin-barcos-pesqueros" }),
      award({
        kind: ObjectKind.RELIQUIA,
        penaltyId: "sin-unidades-monasterio",
        thrown: true,
      }),
      award({
        kind: ObjectKind.MONEDA,
        penaltyId: "sin-militares-5min",
        thrown: true,
      }),
      award({ kind: ObjectKind.RELIQUIA, penaltyId: "sin-victoria-sagrada" }),
      award({ kind: ObjectKind.MONUMENTO, penaltyId: "victoria-minuto-25" }),
      award({ kind: ObjectKind.MONEDA, penaltyId: "sin-2tc" }),
    ];

    const badges = objectBadges(awards);

    expect(badges).toHaveLength(10);
    expect(badges.map(({ kind, role, penaltyId }) => `${kind}-${role}-${penaltyId}`)).toEqual([
      `${ObjectKind.RELIQUIA}-disadvantage-sin-unidades-monasterio`,
      `${ObjectKind.RELIQUIA}-throwable-sin-recoger-reliquias`,
      `${ObjectKind.RELIQUIA}-throwable-sin-victoria-sagrada`,
      `${ObjectKind.MONEDA}-disadvantage-sin-militares-5min`,
      `${ObjectKind.MONEDA}-throwable-sin-2tc`,
      `${ObjectKind.MONEDA}-throwable-sin-barcos-pesqueros`,
      `${ObjectKind.MONEDA}-throwable-sin-2tc`,
      `${ObjectKind.MONUMENTO}-disadvantage-sin-murallas`,
      `${ObjectKind.MONUMENTO}-throwable-sin-fuertes`,
      `${ObjectKind.MONUMENTO}-throwable-victoria-minuto-25`,
    ]);
  });
});
