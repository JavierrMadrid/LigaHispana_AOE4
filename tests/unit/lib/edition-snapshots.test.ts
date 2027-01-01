import { describe, expect, it } from "vitest";

import {
  buildSnapshotRows,
  editionSnapshotToCapture,
  parseSnapshotRows,
  resolvePublishedRuleSetVersion,
  type SnapshotRow,
  type SnapshotSourceRow,
} from "@/lib/edition-snapshots";
import { RULESET_VERSION } from "@/lib/scoring";

/**
 * Los constructores puros del archivo de ediciones, en lo que se puede comprobar
 * sin base de datos.
 *
 * `captureEditionSnapshot()` es una lectura y un `upsert` de Prisma, así que aquí
 * no se ejecuta: su red de seguridad son `npm run lint` y `npm run build`. Lo que
 * sí es puro son las tres piezas que decide la captura y la lectura:
 *
 * - `buildSnapshotRows()` es el documento que se congela: si mapea mal, la
 *   clasificación archivada miente para siempre (la fuente se borra en el
 *   siguiente recálculo).
 * - `parseSnapshotRows()` es la lectura tolerante del documento `Json`: una fila
 *   corrupta se descarta sola, no deja la página en blanco.
 * - `resolvePublishedRuleSetVersion()` es la versión que se congela cuando la
 *   activa todavía no tiene filas: la misma decisión que publica `getStandings()`.
 */

/** Fila sintética del select mínimo de `PlayerScore` + `Player`, como la lee la captura. */
function sourceRow(overrides: Partial<SnapshotSourceRow> = {}): SnapshotSourceRow {
  return {
    rank: 1,
    total: 100,
    wins: 5,
    matches: 9,
    player: { profileId: 7, name: "Siete" },
    ...overrides,
  };
}

/** Fila congelada esperada para la fila sintética anterior. */
function snapshotRow(overrides: Partial<SnapshotRow> = {}): SnapshotRow {
  return {
    rank: 1,
    profileId: 7,
    name: "Siete",
    points: 100,
    wins: 5,
    matches: 9,
    ...overrides,
  };
}

/**
 * Documento válido de dos filas, en el orden en que debe quedar congelado.
 *
 * Se escribe como lo que acaba en la columna `Json`: el mismo documento de ida y
 * vuelta por `JSON` que la captura serializa y la lectura vuelve a encontrar.
 */
const DOCUMENTO: SnapshotRow[] = [
  {
    rank: 1,
    profileId: 7,
    name: "Siete",
    points: 412,
    wins: 7,
    matches: 11,
  },
  {
    rank: 2,
    profileId: 21,
    name: "Veintiuno",
    points: 380,
    wins: 6,
    matches: 11,
  },
];

describe("buildSnapshotRows", () => {
  it("mapea total a points y el resto de campos de la fila", () => {
    const filas = buildSnapshotRows([
      sourceRow({
        rank: 3,
        total: 412,
        wins: 7,
        matches: 11,
        player: { profileId: 21, name: "Veintiuno" },
      }),
    ]);

    expect(filas).toEqual([
      {
        rank: 3,
        profileId: 21,
        name: "Veintiuno",
        points: 412,
        wins: 7,
        matches: 11,
      },
    ]);
  });

  it("no confunde points con wins ni con matches", () => {
    const [fila] = buildSnapshotRows([
      sourceRow({ total: 900, wins: 1, matches: 2 }),
    ]);

    expect(fila?.points).toBe(900);
    expect(fila?.wins).toBe(1);
    expect(fila?.matches).toBe(2);
  });

  it("un total de 0 se congela como 0 y no se pierde", () => {
    const [fila] = buildSnapshotRows([sourceRow({ total: 0, wins: 0, matches: 4 })]);

    expect(fila).toEqual(snapshotRow({ points: 0, wins: 0, matches: 4 }));
  });

  it("ordena por rank ascendente aunque las filas lleguen desordenadas", () => {
    const filas = buildSnapshotRows([
      sourceRow({ rank: 4, player: { profileId: 4, name: "Cuatro" } }),
      sourceRow({ rank: 1, player: { profileId: 9, name: "Nueve" } }),
      sourceRow({ rank: 2, player: { profileId: 5, name: "Cinco" } }),
    ]);

    expect(filas.map((fila) => fila.rank)).toEqual([1, 2, 4]);
    expect(filas.map((fila) => fila.profileId)).toEqual([9, 5, 4]);
  });

  it("con el mismo rank desempata por profileId ascendente", () => {
    const filas = buildSnapshotRows([
      // Empate en el puesto 1, y el de `profileId` mayor entra primero: si el
      // desempate no existiera, el orden sería el de la consulta y podría bailar
      // entre lecturas.
      sourceRow({ rank: 1, player: { profileId: 30, name: "Treinta" } }),
      sourceRow({ rank: 1, player: { profileId: 12, name: "Doce" } }),
      sourceRow({ rank: 2, player: { profileId: 3, name: "Tres" } }),
    ]);

    expect(filas.map((fila) => fila.rank)).toEqual([1, 1, 2]);
    expect(filas.map((fila) => fila.profileId)).toEqual([12, 30, 3]);
  });

  it("ordena por rank antes que por profileId: un puesto peor no adelanta", () => {
    const filas = buildSnapshotRows([
      sourceRow({ rank: 2, player: { profileId: 1, name: "Uno" } }),
      sourceRow({ rank: 1, player: { profileId: 99, name: "Noventa y nueve" } }),
    ]);

    expect(filas.map((fila) => fila.profileId)).toEqual([99, 1]);
  });

  it("con un array vacío devuelve una lista vacía", () => {
    expect(buildSnapshotRows([])).toEqual([]);
  });
});

describe("parseSnapshotRows", () => {
  it("hace ida y vuelta de un documento válido sin tocar las filas", () => {
    expect(parseSnapshotRows(DOCUMENTO)).toEqual(DOCUMENTO);
  });

  it("hace ida y vuelta del documento tal y como sale de la columna Json", () => {
    const guardado: unknown = JSON.parse(JSON.stringify(DOCUMENTO));

    expect(parseSnapshotRows(guardado)).toEqual(DOCUMENTO);
  });

  it("respeta el orden del documento: no reordena lo que ya está congelado", () => {
    const desordenado: SnapshotRow[] = [DOCUMENTO[1]!, DOCUMENTO[0]!];

    expect(parseSnapshotRows(desordenado)).toEqual(desordenado);
  });

  it("filtra las entradas que no son objetos con los seis campos esperados", () => {
    const documento = [
      snapshotRow({ rank: 1, profileId: 7 }),
      // Sin `points`.
      { rank: 2, profileId: 8, name: "Ocho", wins: 1, matches: 2 },
      // `rank` no entero.
      snapshotRow({ rank: 1.5, profileId: 9, name: "Nueve" }),
      // `points` como texto.
      { ...snapshotRow({ profileId: 10, name: "Diez" }), points: "412" },
      // `name` numérica.
      { ...snapshotRow({ profileId: 11, name: "Once" }), name: 42 },
      // `wins` como texto.
      { ...snapshotRow({ profileId: 12, name: "Doce" }), wins: "3" },
      // `matches` no entero.
      snapshotRow({ profileId: 13, name: "Trece", matches: 2.5 }),
      // `name` vacía.
      snapshotRow({ profileId: 14, name: "" }),
      // `name` de solo espacios.
      snapshotRow({ profileId: 15, name: "   " }),
      snapshotRow({ profileId: 16, name: "Dieciséis" }),
    ];

    expect(parseSnapshotRows(documento)).toEqual([
      snapshotRow({ rank: 1, profileId: 7 }),
      snapshotRow({ profileId: 16, name: "Dieciséis" }),
    ]);
  });

  it("filtra entradas sueltas que no son objetos y las deja fuera sin lanzar", () => {
    const documento = [
      null,
      "no es una fila",
      42,
      [snapshotRow({ profileId: 40, name: "Cuarenta" })],
      snapshotRow({ rank: 3, profileId: 41, name: "Cuarenta y uno" }),
    ];

    expect(parseSnapshotRows(documento)).toEqual([
      snapshotRow({ rank: 3, profileId: 41, name: "Cuarenta y uno" }),
    ]);
  });

  it("admite un nombre con espacios alrededor: solo se exige que no quede vacío al recortar", () => {
    const filas = parseSnapshotRows([
      snapshotRow({ profileId: 50, name: "  Cincuenta  " }),
    ]);

    expect(filas).toHaveLength(1);
    expect(filas[0]?.profileId).toBe(50);
  });

  it("devuelve una lista vacía ante un documento que no es un array", () => {
    const noArrays: unknown[] = [
      null,
      undefined,
      // Objeto suelto: lo que dejaría un `rows` mal escrito.
      { rows: DOCUMENTO },
      // Una sola fila sin envolverla en un array.
      DOCUMENTO[0],
      "no es un documento",
      42,
      true,
    ];

    for (const valor of noArrays) {
      expect(parseSnapshotRows(valor)).toEqual([]);
    }
  });

  it("devuelve una lista vacía ante un array vacío", () => {
    expect(parseSnapshotRows([])).toEqual([]);
  });

  it("un documento entero de filas corruptas se queda en una lista vacía", () => {
    expect(
      parseSnapshotRows([
        { rank: "1", profileId: 7, name: "Siete", points: 412, wins: 7, matches: 11 },
        { rank: 1, profileId: "7", name: "Siete", points: 412, wins: 7, matches: 11 },
        { rank: 1, profileId: 7, name: "Siete" },
      ]),
    ).toEqual([]);
  });
});

describe("editionSnapshotToCapture", () => {
  const PUBLICADA = {
    from: "2026-09-15T00:00:00.000Z",
    to: "2026-10-15T00:00:00.000Z",
  };
  const DESPUES = new Date("2026-10-20T00:00:00.000Z");
  const NUEVO_INICIO = "2026-11-01T00:00:00.000Z";

  it("sin ventana publicada no archiva edición fantasma", () => {
    expect(editionSnapshotToCapture(null, NUEVO_INICIO, DESPUES)).toBeNull();
  });

  it("una edición abierta no termina y no se archiva", () => {
    expect(
      editionSnapshotToCapture({ ...PUBLICADA, to: null }, NUEVO_INICIO, DESPUES),
    ).toBeNull();
  });

  it("antes del fin de la edición no se archiva", () => {
    expect(
      editionSnapshotToCapture(
        PUBLICADA,
        NUEVO_INICIO,
        new Date("2026-10-14T23:59:59.000Z"),
      ),
    ).toBeNull();
  });

  it("el mismo inicio no empieza una edición nueva", () => {
    expect(editionSnapshotToCapture(PUBLICADA, PUBLICADA.from, DESPUES)).toBeNull();
  });

  it("con la edición terminada y otro inicio archiva la ventana saliente", () => {
    expect(editionSnapshotToCapture(PUBLICADA, NUEVO_INICIO, DESPUES)).toEqual({
      windowFrom: new Date(PUBLICADA.from),
      windowTo: new Date(PUBLICADA.to),
    });
  });

  it("el instante exacto del fin ya cuenta como terminado", () => {
    expect(
      editionSnapshotToCapture(PUBLICADA, NUEVO_INICIO, new Date(PUBLICADA.to)),
    ).toEqual({
      windowFrom: new Date(PUBLICADA.from),
      windowTo: new Date(PUBLICADA.to),
    });
  });
});

describe("resolvePublishedRuleSetVersion", () => {
  /** Versión anterior con filas; solo tiene que ser distinta de la activa. */
  const ANTERIOR = 3;

  it("con filas en la versión activa publica la activa aunque haya una anterior", () => {
    expect(resolvePublishedRuleSetVersion(true, ANTERIOR)).toBe(RULESET_VERSION);
  });

  it("con filas en la versión activa y ninguna anterior publica la activa", () => {
    expect(resolvePublishedRuleSetVersion(true, null)).toBe(RULESET_VERSION);
  });

  it("sin filas en la activa publica la anterior más alta con filas", () => {
    expect(resolvePublishedRuleSetVersion(false, ANTERIOR)).toBe(ANTERIOR);
  });

  it("sin filas en la activa ni en ninguna anterior publica la activa", () => {
    expect(resolvePublishedRuleSetVersion(false, null)).toBe(RULESET_VERSION);
  });
});
