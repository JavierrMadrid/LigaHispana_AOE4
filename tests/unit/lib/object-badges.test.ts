import { describe, expect, it } from "vitest";

import { ObjectKind } from "@/generated/prisma/enums";
import { objectBadges, type ObjectBadgeSource } from "@/lib/object-badges";

/**
 * El icono de objeto de una fila de la clasificación (issue 243).
 *
 * Se fija el mapeo `ObjectAward` → badge sin base de datos: qué papel tiene el
 * portador (`throwable` mientras no lo haya lanzado, `disadvantage` en cuanto lo
 * porta para cumplirlo), qué filas no se publican (las ya cerradas y las que no
 * tienen portador) y cómo se resuelven varios objetos del mismo jugador.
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
  it("el ganador que todavía no lo ha lanzado lo tiene para tirar", () => {
    expect(objectBadges([award()])).toEqual([
      { kind: ObjectKind.MONEDA, role: "throwable", penaltyId: "sin-2tc" },
    ]);
  });

  it("el que lo recibe lo porta como desventaja", () => {
    expect(objectBadges([award({ holderId: "objetivo" })])).toEqual([
      { kind: ObjectKind.MONEDA, role: "disadvantage", penaltyId: "sin-2tc" },
    ]);
  });

  it("un lanzamiento devuelto deja al lanzador con la desventaja y sin poder relanzar", () => {
    expect(objectBadges([award({ thrown: true })])).toEqual([
      { kind: ObjectKind.MONEDA, role: "disadvantage", penaltyId: "sin-2tc" },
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
      { kind: ObjectKind.RELIQUIA, role: "disadvantage", penaltyId: "sin-victoria-sagrada" },
      { kind: ObjectKind.MONUMENTO, role: "disadvantage", penaltyId: "sin-fuertes" },
    ]);
  });

  it("conserva una desventaja sin asignar como `null`", () => {
    expect(objectBadges([award({ penaltyId: null })])).toEqual([
      { kind: ObjectKind.MONEDA, role: "throwable", penaltyId: null },
    ]);
  });

  it("dos premios del mismo tipo no duplican el badge y manda la desventaja", () => {
    const desventaja = {
      kind: ObjectKind.MONEDA,
      role: "disadvantage" as const,
      penaltyId: "sin-barcos-pesqueros",
    };

    // El mismo par en los dos órdenes: la deduplicación no depende de cuál llegue
    // antes, que es lo que cambiaría el plan de la consulta.
    expect(
      objectBadges([
        award(),
        award({ thrown: true, penaltyId: "sin-barcos-pesqueros" }),
      ]),
    ).toEqual([desventaja]);

    expect(
      objectBadges([
        award({ thrown: true, penaltyId: "sin-barcos-pesqueros" }),
        award(),
      ]),
    ).toEqual([desventaja]);
  });
});
