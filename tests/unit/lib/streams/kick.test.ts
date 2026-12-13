import { describe, expect, it } from "vitest";

import { readKickStreamDetails } from "@/lib/streams/kick";

/**
 * La lectura de la respuesta **no documentada** de Kick, que alimenta la muestra de
 * evidencia. Lo que se fija es que un payload raro se degrade a "no se sabe" y que la
 * categoría, el título y el inicio de la sesión se lean cuando están, sin inventarlos
 * cuando no.
 */

describe("readKickStreamDetails", () => {
  it("lee la categoría, el título y el inicio de la sesión del livestream", () => {
    expect(
      readKickStreamDetails({
        livestream: {
          is_live: true,
          session_title: "  Ranked 1v1  ",
          started_at: "2026-10-05T18:00:00Z",
          categories: [{ name: "Age of Empires IV" }],
        },
      }),
    ).toEqual({
      live: true,
      gameName: "Age of Empires IV",
      title: "Ranked 1v1",
      startedAt: "2026-10-05T18:00:00Z",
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
      startedAt: null,
    });
  });

  it("un inicio de sesión ilegible no se inventa", () => {
    expect(
      readKickStreamDetails({
        livestream: { is_live: true, started_at: "ayer por la tarde" },
      }),
    ).toEqual({
      live: true,
      gameName: null,
      title: null,
      startedAt: null,
    });
  });

  it("un canal apagado no tiene categoría actual", () => {
    expect(
      readKickStreamDetails({ livestream: { is_live: false, categories: [{ name: "X" }] } }),
    ).toEqual({ live: false, gameName: null, title: null, startedAt: null });
  });

  it("un payload raro es \"no se sabe\", nunca un no-directo", () => {
    expect(readKickStreamDetails(null)).toEqual({
      live: null,
      gameName: null,
      title: null,
      startedAt: null,
    });
    expect(readKickStreamDetails({})).toEqual({
      live: null,
      gameName: null,
      title: null,
      startedAt: null,
    });
    expect(readKickStreamDetails({ livestream: "texto" })).toEqual({
      live: null,
      gameName: null,
      title: null,
      startedAt: null,
    });
  });
});
