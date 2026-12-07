import { describe, expect, it } from "vitest";

import { readKickStreamDetails } from "@/lib/streams/kick";

/**
 * La lectura de la respuesta **no documentada** de Kick, que alimenta la muestra de
 * evidencia. Lo que se fija es que un payload raro se degrade a "no se sabe" y que la
 * categoría y el título se lean cuando están, sin inventarlos cuando no.
 */

describe("readKickStreamDetails", () => {
  it("lee la categoría y el título del livestream", () => {
    expect(
      readKickStreamDetails({
        livestream: {
          is_live: true,
          session_title: "  Ranked 1v1  ",
          categories: [{ name: "Age of Empires IV" }],
        },
      }),
    ).toEqual({
      live: true,
      gameName: "Age of Empires IV",
      title: "Ranked 1v1",
    });
  });

  it("acepta la categoría en su forma antigua y en la raíz", () => {
    expect(
      readKickStreamDetails({
        is_live: true,
        livestream: { category: { name: "Age of Empires IV" } },
      }),
    ).toEqual({
      live: true,
      gameName: "Age of Empires IV",
      title: null,
    });
  });

  it("un canal apagado no tiene categoría actual", () => {
    expect(
      readKickStreamDetails({ livestream: { is_live: false, categories: [{ name: "X" }] } }),
    ).toEqual({ live: false, gameName: null, title: null });
  });

  it("un payload raro es \"no se sabe\", nunca un no-directo", () => {
    expect(readKickStreamDetails(null)).toEqual({ live: null, gameName: null, title: null });
    expect(readKickStreamDetails({})).toEqual({ live: null, gameName: null, title: null });
    expect(readKickStreamDetails({ livestream: "texto" })).toEqual({
      live: null,
      gameName: null,
      title: null,
    });
  });
});
