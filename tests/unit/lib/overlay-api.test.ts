import { describe, expect, it } from "vitest";

import { ObjectKind } from "@/generated/prisma/enums";
import {
  OBJECTIVE_DEFINITIONS,
  type ObjectiveDefinition,
} from "@/lib/objectives";
import {
  OVERLAY_EVENTS_DEFAULT_LIMIT,
  OVERLAY_EVENTS_MAX_LIMIT,
  OVERLAY_OBJECTS_DEFAULT_LIMIT,
  overlayError,
  overlayEventoObjetivo,
  overlayEventoObjetivoListado,
  overlayEventosClasificacion,
  overlayEventosObjetivos,
  overlayEventosPositivos,
  overlayJson,
  overlayNeighborhood,
  overlayObjectives,
  overlayObjetoEventos,
  overlayObjetosActivos,
  overlayObjetivosConEstado,
  overlayParticipants,
  overlayPreflight,
  overlayStanding,
  readOverlayDesde,
  readOverlayLimit,
  readOverlayProfileId,
  type OverlayClasificacion,
  type OverlayEventoObjetivo,
  type OverlayObjetivo,
  type OverlayObjectiveStateSource,
  type OverlayObjectAwardSource,
  type OverlayObjectOpponent,
  type OverlayObjectThrowSource,
  type OverlayProgressEventSource,
  type OverlayStandingSource,
} from "@/lib/overlay-api";
import { objectiveLookup } from "@/lib/public";
import { DEFAULT_RULESET, type ScoringRuleset } from "@/lib/scoring";

/**
 * La API del overlay, en lo que se puede comprobar sin base de datos: los parsers
 * de los parámetros, los mapeadores del contrato y la forma de las respuestas.
 *
 * Los lectores (`loadOverlayParticipants`, `loadOverlayObjectives`,
 * `loadOverlayClassification`, `loadOverlayEvents`, `loadOverlayObjectEvents`) no
 * se prueban aquí: necesitan base de datos, y los comprueba la API en marcha. Lo
 * que sí se prueba es todo lo que hay entre la consulta y el JSON, que es donde se
 * decide qué se publica.
 */

const ORIGEN = "https://liga.example";

/** Una definición del catálogo por id; falla si el catálogo cambia de ids. */
function definicion(id: string): ObjectiveDefinition {
  const found = OBJECTIVE_DEFINITIONS.find((item) => item.id === id);

  if (found === undefined) {
    throw new Error(`El catálogo no tiene el objetivo ${id}`);
  }

  return found;
}

const SUBCONJUNTO = [
  "loco-por-ganar",
  "victorias",
  "imparable",
  "por-tierra-y-agua",
  "rey-1v1",
  "lider-japanese",
  "masterizando-japanese",
  "maestro-french",
].map(definicion);

/** Los objetivos publicados, indexados por id, para no recorrer el array. */
function porId(objetivos: readonly OverlayObjetivo[]): Map<string, OverlayObjetivo> {
  return new Map(objetivos.map((objetivo) => [objetivo.id, objetivo]));
}

describe("readOverlayProfileId", () => {
  it("sin parámetro, ausente", () => {
    expect(readOverlayProfileId(null)).toEqual({ status: "absent" });
  });

  it("acepta un entero positivo", () => {
    expect(readOverlayProfileId("12345")).toEqual({ status: "ok", value: 12345 });
  });

  it("rechaza vacío, cero, ceros a la izquierda y texto", () => {
    expect(readOverlayProfileId("")).toEqual({ status: "invalid" });
    expect(readOverlayProfileId("0")).toEqual({ status: "invalid" });
    expect(readOverlayProfileId("007")).toEqual({ status: "invalid" });
    expect(readOverlayProfileId("abc")).toEqual({ status: "invalid" });
  });

  it("rechaza más de diez dígitos", () => {
    expect(readOverlayProfileId("12345678901")).toEqual({ status: "invalid" });
  });
});

describe("readOverlayDesde", () => {
  it("sin parámetro, ausente", () => {
    expect(readOverlayDesde(null)).toEqual({ status: "absent" });
  });

  it("acepta ISO 8601 con Z", () => {
    expect(readOverlayDesde("2026-10-24T14:30:00Z")).toEqual({
      status: "ok",
      value: new Date("2026-10-24T14:30:00Z"),
    });
  });

  it("acepta milisegundos", () => {
    expect(readOverlayDesde("2026-10-24T14:30:00.250Z")).toEqual({
      status: "ok",
      value: new Date("2026-10-24T14:30:00.250Z"),
    });
  });

  it("acepta una fracción de segundo más larga que los milisegundos", () => {
    expect(readOverlayDesde("2026-10-24T14:30:00.1234Z")).toEqual({
      status: "ok",
      value: new Date("2026-10-24T14:30:00.1234Z"),
    });
  });

  it("acepta un offset explícito", () => {
    expect(readOverlayDesde("2026-10-24T14:30:00+02:00")).toEqual({
      status: "ok",
      value: new Date("2026-10-24T14:30:00+02:00"),
    });
  });

  it("rechaza una fecha sin hora", () => {
    expect(readOverlayDesde("2026-10-24")).toEqual({ status: "invalid" });
  });

  it("rechaza una fecha sin zona", () => {
    expect(readOverlayDesde("2026-10-24T14:30:00")).toEqual({ status: "invalid" });
  });

  it("rechaza un mes o un día imposibles", () => {
    expect(readOverlayDesde("2026-13-24T14:30:00Z")).toEqual({ status: "invalid" });
    expect(readOverlayDesde("2026-02-30T14:30:00Z")).toEqual({ status: "invalid" });
  });

  it("rechaza basura", () => {
    expect(readOverlayDesde("ayer")).toEqual({ status: "invalid" });
    expect(readOverlayDesde("")).toEqual({ status: "invalid" });
  });
});

describe("readOverlayLimit", () => {
  it("sin parámetro, ausente (el lector aplica el valor por defecto)", () => {
    expect(readOverlayLimit(null)).toEqual({ status: "absent" });
    expect(OVERLAY_EVENTS_DEFAULT_LIMIT).toBe(3);
  });

  it("acepta los enteros de 1 a 20", () => {
    expect(readOverlayLimit("1")).toEqual({ status: "ok", value: 1 });
    expect(readOverlayLimit("3")).toEqual({ status: "ok", value: 3 });
    expect(readOverlayLimit("20")).toEqual({ status: "ok", value: 20 });
    expect(OVERLAY_EVENTS_MAX_LIMIT).toBe(20);
  });

  it("rechaza fuera de rango, ceros a la izquierda, decimales y texto", () => {
    expect(readOverlayLimit("0")).toEqual({ status: "invalid" });
    expect(readOverlayLimit("21")).toEqual({ status: "invalid" });
    expect(readOverlayLimit("01")).toEqual({ status: "invalid" });
    expect(readOverlayLimit("1.5")).toEqual({ status: "invalid" });
    expect(readOverlayLimit("muchos")).toEqual({ status: "invalid" });
    expect(readOverlayLimit("")).toEqual({ status: "invalid" });
  });
});

describe("overlayParticipants", () => {
  it("mapea el identificador a cadena y resuelve alias, país y avatar", () => {
    expect(
      overlayParticipants([
        {
          profileId: 42,
          name: "Kaiserklein",
          country: "Alemania",
          avatarUrl: "https://cdn.example/kai.png",
        },
      ]),
    ).toEqual([
      {
        id: "42",
        alias: "Kaiserklein",
        pais: "Alemania",
        avatar_url: "https://cdn.example/kai.png",
      },
    ]);
  });

  it("país y avatar ausentes viajan como null", () => {
    expect(
      overlayParticipants([{ profileId: 42, name: "Kaiserklein", country: null, avatarUrl: null }])[0],
    ).toMatchObject({ pais: null, avatar_url: null });
  });

  it("conserva el orden de las filas y admite la lista vacía", () => {
    expect(overlayParticipants([])).toEqual([]);
    expect(
      overlayParticipants([
        { profileId: 2, name: "B", country: null, avatarUrl: null },
        { profileId: 1, name: "A", country: null, avatarUrl: null },
      ]),
    ).toEqual([
      { id: "2", alias: "B", pais: null, avatar_url: null },
      { id: "1", alias: "A", pais: null, avatar_url: null },
    ]);
  });
});

describe("overlayObjectives", () => {
  const objetivos = porId(overlayObjectives(SUBCONJUNTO, DEFAULT_RULESET, 9, ORIGEN));

  it("publica el orden del catálogo", () => {
    expect(overlayObjectives(SUBCONJUNTO, DEFAULT_RULESET, 9, ORIGEN).map((o) => o.id)).toEqual(
      SUBCONJUNTO.map((item) => item.id),
    );
  });

  it("publica la métrica de cada definición", () => {
    expect(objetivos.get("loco-por-ganar")?.metrica).toBe("partidas");
    expect(objetivos.get("victorias")?.metrica).toBe("victorias");
    expect(objetivos.get("imparable")?.metrica).toBe("dias");
    expect(objetivos.get("lider-japanese")?.metrica).toBe("victorias");
  });

  it("loco-por-ganar: competición con premio fijo y sin icono", () => {
    expect(objetivos.get("loco-por-ganar")).toMatchObject({
      puntos: 25,
      puntos_por_unidad: null,
      volatil: true,
      repetible: false,
      max_progreso: null,
      icono_url: "",
    });
  });

  it("victorias: paga los puntos por victoria de la regla y no tiene tope", () => {
    expect(objetivos.get("victorias")).toMatchObject({
      puntos: DEFAULT_RULESET.pointsPerWin,
      puntos_por_unidad: DEFAULT_RULESET.pointsPerWin,
      volatil: false,
      repetible: true,
      max_progreso: null,
      icono_url: "",
    });
  });

  it("imparable: logro repetible con el tope de días de la ventana", () => {
    // `DEFAULT_RULESET` tiene una ventana de 30 días (2026-09-15 a 2026-10-15).
    expect(objetivos.get("imparable")).toMatchObject({
      puntos: 30,
      puntos_por_unidad: 1,
      volatil: false,
      repetible: true,
      max_progreso: 30,
      icono_url: "",
    });
    expect(objetivos.get("imparable")?.descripcion).toContain("hasta 30.");
  });

  it("por-tierra-y-agua: el tope es el tamaño del pool activo", () => {
    expect(objetivos.get("por-tierra-y-agua")).toMatchObject({
      max_progreso: 9,
      icono_url: "",
    });
  });

  it("rey-1v1: competición de formato sin tope ni icono", () => {
    expect(objetivos.get("rey-1v1")).toMatchObject({
      volatil: true,
      max_progreso: null,
      icono_url: "",
    });
  });

  it("lider-japanese: logro de civilización con el icono de la civ", () => {
    const lider = objetivos.get("lider-japanese");

    expect(lider).toMatchObject({ volatil: false, repetible: false, max_progreso: 3 });
    expect(lider?.icono_url).toBe(`${ORIGEN}/imagenes/civilizaciones/Japanese_AoE4.webp`);
  });

  it("masterizando-japanese: competición de civilización, también con icono", () => {
    const masterizando = objetivos.get("masterizando-japanese");

    expect(masterizando).toMatchObject({ volatil: true, repetible: false, max_progreso: null });
    expect(masterizando?.icono_url).toBe(
      `${ORIGEN}/imagenes/civilizaciones/Japanese_AoE4.webp`,
    );
  });

  it("maestro-french: logro de civilización que cobra por victoria con tope 5", () => {
    const maestro = objetivos.get("maestro-french");

    expect(maestro).toMatchObject({
      puntos: 5,
      volatil: false,
      repetible: true,
      max_progreso: 5,
    });
    expect(maestro?.icono_url).toBe(`${ORIGEN}/imagenes/civilizaciones/French_AoE4.webp`);
  });

  it("normaliza el origen sin doblar la barra", () => {
    const [lider] = overlayObjectives(
      [definicion("lider-japanese")],
      DEFAULT_RULESET,
      9,
      `${ORIGEN}/`,
    );

    expect(lider?.icono_url).toBe(`${ORIGEN}/imagenes/civilizaciones/Japanese_AoE4.webp`);
  });

  it("salta los objetivos desactivados por la regla", () => {
    const regla: ScoringRuleset = { ...DEFAULT_RULESET, disabledObjectives: ["imparable"] };
    const ids = overlayObjectives(SUBCONJUNTO, regla, 9, ORIGEN).map((objetivo) => objetivo.id);

    expect(ids).not.toContain("imparable");
    expect(ids).toContain("victorias");
  });

  it("aplica el override de puntos de la regla", () => {
    const regla: ScoringRuleset = {
      ...DEFAULT_RULESET,
      objectives: { ...DEFAULT_RULESET.objectives, "loco-por-ganar": 50 },
    };

    expect(
      porId(overlayObjectives(SUBCONJUNTO, regla, 9, ORIGEN)).get("loco-por-ganar")?.puntos,
    ).toBe(50);
  });

  it("ignora un override guardado de imparable: manda la ventana", () => {
    const regla: ScoringRuleset = {
      ...DEFAULT_RULESET,
      objectives: { ...DEFAULT_RULESET.objectives, imparable: 99 },
    };

    expect(porId(overlayObjectives(SUBCONJUNTO, regla, 9, ORIGEN)).get("imparable")?.puntos).toBe(
      30,
    );
  });
});

/** Un evento de progreso tal y como lo devuelve la consulta. */
function evento(
  objectiveId: string,
  kind: OverlayProgressEventSource["kind"],
  at: string,
  values: Partial<Pick<OverlayProgressEventSource, "ownValue" | "otherValue" | "repetition">> = {},
): OverlayProgressEventSource {
  return {
    objectiveId,
    kind,
    at: new Date(at),
    ownValue: values.ownValue ?? 0,
    otherValue: values.otherValue ?? null,
    repetition: values.repetition ?? null,
  };
}

/** Una fila de la clasificación, con lo mínimo para que sea válida. */
function clasificacion(id: string, posicion: number): OverlayClasificacion {
  return {
    id,
    posicion,
    partidas: 0,
    puntos: { volatiles: 0, permanentes: 0 },
    rango: null,
    victorias: 0,
    derrotas: 0,
    racha: null,
    eventos_objetivos: {},
    objetos: [],
  };
}

describe("overlayEventoObjetivo", () => {
  it("CUMPLIDO: tipo cumplido, ISO con zona y sin opcionales", () => {
    const eventoMapeado = overlayEventoObjetivo(
      evento("imparable", "CUMPLIDO", "2026-10-24T14:30:00Z", { ownValue: 14 }),
    );

    expect(eventoMapeado).toEqual({
      tipo: "cumplido",
      fechahora: "2026-10-24T14:30:00.000Z",
      progreso: { propio: 14 },
    });
  });

  it("PROGRESADO conserva la repetición", () => {
    const eventoMapeado = overlayEventoObjetivo(
      evento("victorias", "PROGRESADO", "2026-10-24T14:30:00Z", {
        ownValue: 7,
        repetition: 7,
      }),
    );

    expect(eventoMapeado).toEqual({
      tipo: "progresado",
      fechahora: "2026-10-24T14:30:00.000Z",
      progreso: { propio: 7 },
      repeticion: 7,
    });
  });

  it("PERDIDO añade el valor del nuevo poseedor y no inventa repetición", () => {
    const eventoMapeado = overlayEventoObjetivo(
      evento("loco-por-ganar", "PERDIDO", "2026-10-24T14:30:00Z", {
        ownValue: 8,
        otherValue: 11,
      }),
    );

    expect(eventoMapeado).toEqual({
      tipo: "perdido",
      fechahora: "2026-10-24T14:30:00.000Z",
      progreso: { propio: 8, ajeno: 11 },
    });
    expect(eventoMapeado).not.toHaveProperty("repeticion");
  });
});

describe("overlayEventoObjetivoListado", () => {
  it("añade el id del objetivo al evento mapeado", () => {
    expect(
      overlayEventoObjetivoListado(
        evento("victorias", "PROGRESADO", "2026-10-24T14:30:00Z", {
          ownValue: 6,
          repetition: 6,
        }),
      ),
    ).toEqual({
      objetivo_id: "victorias",
      tipo: "progresado",
      fechahora: "2026-10-24T14:30:00.000Z",
      progreso: { propio: 6 },
      repeticion: 6,
    });
  });

  it("un PERDIDO conserva la forma del mapa", () => {
    expect(
      overlayEventoObjetivoListado(
        evento("loco-por-ganar", "PERDIDO", "2026-10-24T14:30:00Z", {
          ownValue: 0,
          otherValue: 29,
        }),
      ),
    ).toEqual({
      objetivo_id: "loco-por-ganar",
      tipo: "perdido",
      fechahora: "2026-10-24T14:30:00.000Z",
      progreso: { propio: 0, ajeno: 29 },
    });
  });
});

/** Una fila de `ObjectiveProgressState` tal y como la devuelve la consulta. */
function estado(
  objectiveId: string,
  value: number,
  overrides: Partial<Omit<OverlayObjectiveStateSource, "objectiveId" | "value">> = {},
): OverlayObjectiveStateSource {
  return {
    objectiveId,
    value,
    completed: false,
    repetition: null,
    updatedAt: new Date("2026-10-24T12:00:00Z"),
    ...overrides,
  };
}

describe("overlayEventosObjetivos", () => {
  const ACTIVOS = new Set(["victorias", "imparable", "loco-por-ganar"]);

  it("se queda con el evento más reciente de cada objetivo si coincide con su estado", () => {
    const mapa = overlayEventosObjetivos(
      [
        evento("victorias", "PROGRESADO", "2026-10-20T10:00:00Z", {
          ownValue: 3,
          repetition: 3,
        }),
        evento("victorias", "PROGRESADO", "2026-10-24T10:00:00Z", {
          ownValue: 5,
          repetition: 5,
        }),
      ],
      ACTIVOS,
      [estado("victorias", 5, { repetition: 5 })],
    );

    expect(mapa.victorias).toEqual({
      tipo: "progresado",
      fechahora: "2026-10-24T10:00:00.000Z",
      progreso: { propio: 5 },
      repeticion: 5,
    });
  });

  it("descarta los objetivos que no están activos, también sus estados", () => {
    const mapa = overlayEventosObjetivos(
      [evento("rey-1v1", "CUMPLIDO", "2026-10-24T10:00:00Z", { ownValue: 1 })],
      ACTIVOS,
      [estado("rey-1v1", 1, { completed: true })],
    );

    expect(mapa).toEqual({});
  });

  it("ordena por instante aunque lleguen desordenados", () => {
    const mapa = overlayEventosObjetivos(
      [
        evento("victorias", "PROGRESADO", "2026-10-24T10:00:00Z", {
          ownValue: 5,
          repetition: 5,
        }),
        evento("victorias", "PROGRESADO", "2026-10-20T10:00:00Z", {
          ownValue: 3,
          repetition: 3,
        }),
        evento("imparable", "CUMPLIDO", "2026-10-22T10:00:00Z", { ownValue: 14 }),
      ],
      ACTIVOS,
      [
        estado("victorias", 5, { repetition: 5 }),
        estado("imparable", 14, { completed: true, repetition: 14 }),
      ],
    );

    expect(mapa.victorias).toMatchObject({ progreso: { propio: 5 } });
    expect(mapa.imparable).toMatchObject({ tipo: "cumplido", progreso: { propio: 14 } });
  });

  it("sin eventos ni estados, mapa vacío", () => {
    expect(overlayEventosObjetivos([], ACTIVOS, [])).toEqual({});
  });

  it("sin estado actual, el positivo histórico desaparece (racha rota)", () => {
    const mapa = overlayEventosObjetivos(
      [
        evento("imparable", "PROGRESADO", "2026-10-24T10:00:00Z", {
          ownValue: 4,
          repetition: 4,
        }),
      ],
      ACTIVOS,
      [],
    );

    expect(mapa).toEqual({});
  });

  it("sin estado actual, el perdido de una competición se conserva", () => {
    const mapa = overlayEventosObjetivos(
      [
        evento("loco-por-ganar", "PERDIDO", "2026-10-24T10:00:00Z", {
          ownValue: 0,
          otherValue: 29,
        }),
      ],
      ACTIVOS,
      [],
    );

    expect(mapa["loco-por-ganar"]).toEqual({
      tipo: "perdido",
      fechahora: "2026-10-24T10:00:00.000Z",
      progreso: { propio: 0, ajeno: 29 },
    });
  });

  it("con estado más bajo, publica el valor actual con la fecha del último evento", () => {
    const mapa = overlayEventosObjetivos(
      [
        evento("imparable", "PROGRESADO", "2026-10-24T10:00:00Z", {
          ownValue: 4,
          repetition: 4,
        }),
      ],
      ACTIVOS,
      [estado("imparable", 2, { updatedAt: new Date("2026-10-25T10:00:00Z") })],
    );

    expect(mapa.imparable).toEqual({
      tipo: "progresado",
      fechahora: "2026-10-24T10:00:00.000Z",
      progreso: { propio: 2 },
    });
  });

  it("un cumplido histórico con estado no completado se publica como avance actual", () => {
    const mapa = overlayEventosObjetivos(
      [evento("imparable", "CUMPLIDO", "2026-10-24T10:00:00Z", { ownValue: 14 })],
      ACTIVOS,
      [estado("imparable", 3)],
    );

    expect(mapa.imparable).toEqual({
      tipo: "progresado",
      fechahora: "2026-10-24T10:00:00.000Z",
      progreso: { propio: 3 },
    });
  });

  it("un estado sin evento previo publica sus valores con updatedAt", () => {
    const mapa = overlayEventosObjetivos(
      [],
      ACTIVOS,
      [
        estado("victorias", 3, {
          repetition: 3,
          updatedAt: new Date("2026-10-24T12:00:00Z"),
        }),
      ],
    );

    expect(mapa.victorias).toEqual({
      tipo: "progresado",
      fechahora: "2026-10-24T12:00:00.000Z",
      progreso: { propio: 3 },
      repeticion: 3,
    });
  });

  it("un perdido con estado no completado conserva el ajeno y el tipo", () => {
    const mapa = overlayEventosObjetivos(
      [
        evento("loco-por-ganar", "PERDIDO", "2026-10-24T10:00:00Z", {
          ownValue: 0,
          otherValue: 29,
        }),
      ],
      ACTIVOS,
      [estado("loco-por-ganar", 4)],
    );

    expect(mapa["loco-por-ganar"]).toEqual({
      tipo: "perdido",
      fechahora: "2026-10-24T10:00:00.000Z",
      progreso: { propio: 4, ajeno: 29 },
    });
  });

  it("un estado completado que no coincide publica un cumplido con el valor actual", () => {
    const mapa = overlayEventosObjetivos(
      [evento("imparable", "PROGRESADO", "2026-10-24T10:00:00Z", { ownValue: 10 })],
      ACTIVOS,
      [estado("imparable", 14, { completed: true, repetition: 20 })],
    );

    expect(mapa.imparable).toEqual({
      tipo: "cumplido",
      fechahora: "2026-10-24T10:00:00.000Z",
      progreso: { propio: 14 },
      repeticion: 20,
    });
  });
});

describe("overlayEventosClasificacion", () => {
  const ACTIVOS = new Set(["victorias", "imparable"]);

  it("desde no recorta: devuelve siempre la foto actual completa", () => {
    const events = [
      evento("victorias", "PROGRESADO", "2026-10-20T10:00:00Z", {
        ownValue: 3,
        repetition: 3,
      }),
      evento("imparable", "PROGRESADO", "2026-10-24T10:00:00Z", {
        ownValue: 4,
        repetition: 4,
      }),
    ];
    const states = [
      estado("victorias", 3, { repetition: 3 }),
      estado("imparable", 2),
    ];

    const mapa = overlayEventosClasificacion(
      events,
      ACTIVOS,
      states,
      new Date("2026-10-24T23:00:00Z"),
    );

    expect(mapa.victorias).toMatchObject({ progreso: { propio: 3 } });
    expect(mapa.imparable).toEqual({
      tipo: "progresado",
      fechahora: "2026-10-24T10:00:00.000Z",
      progreso: { propio: 2 },
    });
  });
});

describe("overlayObjetivosConEstado y overlayEventosPositivos", () => {
  const ACTIVOS = new Set(["victorias", "imparable", "loco-por-ganar"]);

  it("solo deja pasar objetivos activos con estado actual", () => {
    expect(
      [...overlayObjetivosConEstado(ACTIVOS, [{ objectiveId: "victorias" }, { objectiveId: "rey-1v1" }])],
    ).toEqual(["victorias"]);
  });

  it("el feed de /eventos filtra el objetivo reseteado, ordena y recorta", () => {
    const events = [
      evento("victorias", "PROGRESADO", "2026-10-20T10:00:00Z", {
        ownValue: 3,
        repetition: 3,
      }),
      evento("imparable", "PROGRESADO", "2026-10-24T10:00:00Z", {
        ownValue: 4,
        repetition: 4,
      }),
      evento("victorias", "PROGRESADO", "2026-10-25T10:00:00Z", {
        ownValue: 5,
        repetition: 5,
      }),
    ];
    const vigentes = new Set(["victorias"]);

    expect(overlayEventosPositivos(events, vigentes, 3).map((item) => item.objetivo_id)).toEqual([
      "victorias",
      "victorias",
    ]);
    expect(overlayEventosPositivos(events, vigentes, 1).map((item) => item.fechahora)).toEqual([
      "2026-10-25T10:00:00.000Z",
    ]);
  });
});

/** Un premio del día tal y como lo devuelve la consulta. */
function premio(
  id: string,
  createdAt: string,
  overrides: Partial<Pick<OverlayObjectAwardSource, "kind" | "penaltyId">> = {},
): OverlayObjectAwardSource {
  return {
    id,
    kind: ObjectKind.MONEDA,
    penaltyId: "sin-militares-5min",
    createdAt: new Date(createdAt),
    ...overrides,
  };
}

/** Un lanzamiento tal y como lo devuelve la consulta. */
function lanzamiento(
  id: string,
  fromId: string,
  toId: string,
  at: string,
  returned: boolean,
  overrides: Partial<Pick<OverlayObjectThrowSource, "award">> = {},
): OverlayObjectThrowSource {
  return {
    id,
    fromId,
    toId,
    at: new Date(at),
    returned,
    award: { kind: ObjectKind.MONEDA, penaltyId: "sin-militares-5min" },
    ...overrides,
  };
}

/** Los contrarios resueltos, por `Player.id`. */
const CONTRARIOS = new Map<string, OverlayObjectOpponent>([
  ["p-vortix", { id: "p-vortix", name: "Vortix", country: "España" }],
  ["p-sinnombre", { id: "p-sinnombre", name: "Sin pais", country: null }],
]);

const JUGADOR = "p-jugador";

describe("overlayObjetoEventos", () => {
  it("un premio del día es un recibido fechado por el alta y sin contrario", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [premio("a1", "2026-11-20T08:05:00Z")],
      [],
      CONTRARIOS,
    );

    expect(evento).toEqual({
      id: "award:a1",
      tipo: "recibido",
      fechahora: "2026-11-20T08:05:00.000Z",
      objeto: { id: "moneda", nombre: "Moneda del Rey falsificada" },
      desventaja: "No se pueden construir unidades militares los 5 primeros minutos.",
      contrario: null,
    });
  });

  it("un lanzamiento que le llegó es un recibido con el lanzador de contrario", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [],
      [lanzamiento("t1", "p-vortix", JUGADOR, "2026-11-20T09:00:00Z", false)],
      CONTRARIOS,
    );

    expect(evento).toMatchObject({
      id: "throw:t1",
      tipo: "recibido",
      fechahora: "2026-11-20T09:00:00.000Z",
      contrario: { alias: "Vortix", pais: "España" },
    });
  });

  it("un lanzamiento del jugador que no se devuelve es un lanzado con el objetivo", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [],
      [lanzamiento("t2", JUGADOR, "p-vortix", "2026-11-20T09:10:00Z", false)],
      CONTRARIOS,
    );

    expect(evento).toMatchObject({
      id: "throw:t2",
      tipo: "lanzado",
      contrario: { alias: "Vortix", pais: "España" },
    });
  });

  it("un lanzamiento del jugador devuelto es un devuelto con el objetivo", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [],
      [lanzamiento("t3", JUGADOR, "p-vortix", "2026-11-20T09:12:00Z", true)],
      CONTRARIOS,
    );

    expect(evento).toMatchObject({
      id: "throw:t3",
      tipo: "devuelto",
      contrario: { alias: "Vortix", pais: "España" },
    });
  });

  it("un lanzamiento que le llegó y se devolvió no se publica", () => {
    expect(
      overlayObjetoEventos(
        JUGADOR,
        [],
        [lanzamiento("t4", "p-vortix", JUGADOR, "2026-11-20T09:00:00Z", true)],
        CONTRARIOS,
      ),
    ).toEqual([]);
  });

  it("ordena de más antiguo a más reciente y desempata por id", () => {
    const eventos = overlayObjetoEventos(
      JUGADOR,
      [premio("b", "2026-11-20T09:00:00Z"), premio("a", "2026-11-20T09:00:00Z")],
      [lanzamiento("t1", JUGADOR, "p-vortix", "2026-11-19T22:00:00Z", false)],
      CONTRARIOS,
    );

    expect(eventos.map((evento) => evento.id)).toEqual([
      "throw:t1",
      "award:a",
      "award:b",
    ]);
  });

  it("una desventaja que ya no está en el catálogo viaja como cadena vacía", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [premio("a1", "2026-11-20T08:05:00Z", { penaltyId: "ya-no-existe" })],
      [],
      CONTRARIOS,
    );

    expect(evento?.desventaja).toBe("");
  });

  it("resuelve el objeto de cada tipo con el nombre del catálogo", () => {
    const eventos = overlayObjetoEventos(
      JUGADOR,
      [
        premio("a1", "2026-11-18T08:00:00Z", {
          kind: ObjectKind.RELIQUIA,
          penaltyId: "sin-recoger-reliquias",
        }),
        premio("a2", "2026-11-19T08:00:00Z", {
          kind: ObjectKind.MONUMENTO,
          penaltyId: "sin-fuertes",
        }),
      ],
      [],
      CONTRARIOS,
    );

    expect(eventos.map((evento) => evento.objeto)).toEqual([
      { id: "reliquia", nombre: "Reliquia pagana" },
      { id: "monumento", nombre: "Monumento" },
    ]);
    expect(eventos.map((evento) => evento.desventaja)).toEqual([
      "No se pueden recoger reliquias.",
      "No se pueden construir fuertes.",
    ]);
  });

  it("sin fila del contrario el evento se publica igual, con contrario nulo", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [],
      [lanzamiento("t1", "p-borrado", JUGADOR, "2026-11-20T09:00:00Z", false)],
      CONTRARIOS,
    );

    expect(evento).toMatchObject({ tipo: "recibido", contrario: null });
  });

  it("publica país nulo sin inventarlo", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [],
      [lanzamiento("t1", JUGADOR, "p-sinnombre", "2026-11-20T09:00:00Z", false)],
      CONTRARIOS,
    );

    expect(evento?.contrario).toEqual({ alias: "Sin pais", pais: null });
  });

  it("no publica la tirada, la probabilidad ni datos de contacto", () => {
    const [evento] = overlayObjetoEventos(
      JUGADOR,
      [premio("a1", "2026-11-20T08:05:00Z")],
      [],
      CONTRARIOS,
    );

    expect(Object.keys(evento ?? {}).sort()).toEqual([
      "contrario",
      "desventaja",
      "fechahora",
      "id",
      "objeto",
      "tipo",
    ]);
    expect(evento).not.toHaveProperty("roll");
    expect(evento).not.toHaveProperty("probability");
  });

  it("sin filas, lista vacía", () => {
    expect(overlayObjetoEventos(JUGADOR, [], [], CONTRARIOS)).toEqual([]);
  });

  it("el límite por defecto del feed es 10", () => {
    expect(OVERLAY_OBJECTS_DEFAULT_LIMIT).toBe(10);
  });
});

describe("overlayStanding", () => {
  const lookup = objectiveLookup(DEFAULT_RULESET);

  function fila(overrides: Partial<OverlayStandingSource> = {}): OverlayStandingSource {
    return {
      rank: 4,
      total: 150,
      wins: 6,
      matches: 8,
      streak: -2,
      breakdown: { objectives: { points: 100, earned: ["loco-por-ganar"] } },
      player: { id: "player-1", profileId: 42, elo: 1273, rankLevel: "silver_1" },
      ...overrides,
    };
  }

  it("reparte el total entre volátiles y permanentes con el desglose de la fila", () => {
    // `loco-por-ganar` es una competición de 25 puntos y el total de la fila es 150,
    // así que los otros 125 son de logros: el reparto es el de la web.
    expect(overlayStanding(fila(), lookup, {}).puntos).toEqual({
      volatiles: 25,
      permanentes: 125,
    });
  });

  it("publica la fila con el identificador como cadena y las derrotas por resta", () => {
    const filaMapeada = overlayStanding(fila(), lookup, {});

    expect(filaMapeada).toMatchObject({
      id: "42",
      posicion: 4,
      partidas: 8,
      victorias: 6,
      derrotas: 2,
    });
  });

  it("resuelve la ladder a liga y subdivisión", () => {
    expect(overlayStanding(fila(), lookup, {}).rango).toEqual({
      puntos: 1273,
      liga: "plata",
      division: 1,
    });
  });

  it("sin ELO no hay rango", () => {
    const sinElo = fila({
      player: { id: "player-1", profileId: 42, elo: null, rankLevel: "silver_1" },
    });

    expect(overlayStanding(sinElo, lookup, {}).rango).toBeNull();
  });

  it("sin `rankLevel` no hay rango", () => {
    const sinLadder = fila({
      player: { id: "player-1", profileId: 42, elo: 1273, rankLevel: null },
    });

    expect(overlayStanding(sinLadder, lookup, {}).rango).toBeNull();
  });

  it("un `rankLevel` sin subdivisión no inventa el número", () => {
    const sinSubrango = fila({
      player: { id: "player-1", profileId: 42, elo: 1273, rankLevel: "gold" },
    });

    expect(overlayStanding(sinSubrango, lookup, {}).rango).toBeNull();
  });

  it("conserva la racha firmada y el `null` sin partidas", () => {
    expect(overlayStanding(fila(), lookup, {}).racha).toBe(-2);
    expect(overlayStanding(fila({ streak: null }), lookup, {}).racha).toBeNull();
  });

  it("pasa el mapa de eventos tal cual", () => {
    const eventos: Record<string, OverlayEventoObjetivo> = {
      imparable: {
        tipo: "cumplido",
        fechahora: "2026-10-24T14:30:00.000Z",
        progreso: { propio: 14 },
      },
    };

    expect(overlayStanding(fila(), lookup, eventos).eventos_objetivos).toBe(eventos);
  });

  it("traduce los objetos activos a la forma pública de `objetos` con el texto de la desventaja", () => {
    const objects = [
      { kind: ObjectKind.MONEDA, role: "throwable" as const, origin: "won" as const, penaltyId: "sin-2tc" },
      { kind: ObjectKind.RELIQUIA, role: "disadvantage" as const, origin: "received" as const, penaltyId: null },
    ];

    expect(overlayStanding(fila(), lookup, {}, objects).objetos).toEqual([
      { objeto: "moneda", rol: "lanzable", origen: "ganado", desventaja: "No se puede hacer 2TC." },
      { objeto: "reliquia", rol: "desventaja", origen: "recibido", desventaja: "" },
    ]);
  });

  it("sin objetos activos publica una lista vacía", () => {
    expect(overlayStanding(fila(), lookup, {}).objetos).toEqual([]);
  });
});

describe("overlayObjetosActivos", () => {
  it("conserva un lanzable y una desventaja del mismo objeto", () => {
    const objetos = overlayObjetosActivos([
      { kind: ObjectKind.MONEDA, role: "disadvantage", origin: "received", penaltyId: "sin-2tc" },
      { kind: ObjectKind.MONEDA, role: "throwable", origin: "won", penaltyId: "sin-militares-5min" },
    ]);

    expect(objetos.map((item) => [item.objeto, item.rol])).toEqual([
      ["moneda", "desventaja"],
      ["moneda", "lanzable"],
    ]);
  });

  it("conserva el orden del catálogo y publica el texto, no el id", () => {
    const objetos = overlayObjetosActivos([
      { kind: ObjectKind.RELIQUIA, role: "disadvantage", origin: "received", penaltyId: "sin-victoria-sagrada" },
      { kind: ObjectKind.MONUMENTO, role: "throwable", origin: "won", penaltyId: "victoria-minuto-25" },
    ]);

    expect(objetos).toEqual([
      {
        objeto: "reliquia",
        rol: "desventaja",
        origen: "recibido",
        desventaja: "No se puede ganar por victoria sagrada.",
      },
      {
        objeto: "monumento",
        rol: "lanzable",
        origen: "ganado",
        desventaja: "Debes ganar la partida a partir del minuto 25.",
      },
    ]);
    // Ni el id de la desventaja ni ningún otro campo del premio salen al contrato.
    expect(Object.keys(objetos[0] ?? {}).sort()).toEqual([
      "desventaja",
      "objeto",
      "origen",
      "rol",
    ]);
  });

  it("un premio sin desventaja o con un id retirado publica cadena vacía", () => {
    expect(
      overlayObjetosActivos([
        { kind: ObjectKind.MONEDA, role: "throwable", origin: "won", penaltyId: null },
        { kind: ObjectKind.MONEDA, role: "disadvantage", origin: "received", penaltyId: "desventaja-retirada" },
      ]),
    ).toEqual([
      { objeto: "moneda", rol: "lanzable", origen: "ganado", desventaja: "" },
      { objeto: "moneda", rol: "desventaja", origen: "recibido", desventaja: "" },
    ]);
  });

  it("distingue el origen ganado o recibido con independencia del papel", () => {
    expect(
      overlayObjetosActivos([
        { kind: ObjectKind.RELIQUIA, role: "disadvantage", origin: "won", penaltyId: "sin-victoria-sagrada" },
        { kind: ObjectKind.MONUMENTO, role: "disadvantage", origin: "received", penaltyId: "sin-fuertes" },
        { kind: ObjectKind.MONEDA, role: "throwable", origin: "won", penaltyId: "sin-2tc" },
      ]).map((objeto) => objeto.origen),
    ).toEqual(["ganado", "recibido", "ganado"]);
  });
});

describe("overlayNeighborhood", () => {
  const pedido = clasificacion("pedido", 1);
  const primero = clasificacion("primero", 1);
  const segundo = clasificacion("segundo", 2);
  const tercero = clasificacion("tercero", 3);

  it("sin nadie por delante, el participante y los dos siguientes", () => {
    expect(overlayNeighborhood(pedido, [], [segundo, tercero]).map((fila) => fila.id)).toEqual([
      "pedido",
      "segundo",
      "tercero",
    ]);
  });

  it("sin nadie por detrás, los dos anteriores y el participante, en orden de posición", () => {
    // `above` llega de más cercano a más lejano, así que el recorte se invierte para
    // publicar de la posición menor a la mayor.
    expect(overlayNeighborhood(pedido, [primero, segundo], []).map((fila) => fila.id)).toEqual([
      "segundo",
      "primero",
      "pedido",
    ]);
  });

  it("con los dos lados, solo el inmediato de cada uno", () => {
    expect(
      overlayNeighborhood(pedido, [primero, segundo], [tercero, clasificacion("cuarto", 4)]).map(
        (fila) => fila.id,
      ),
    ).toEqual(["primero", "pedido", "tercero"]);
  });

  it("solo el participante si no hay vecinos", () => {
    expect(overlayNeighborhood(pedido, [], [])).toEqual([pedido]);
  });
});

describe("overlayJson", () => {
  it("responde 200 con CORS abierto, sin caché y cuerpo JSON", async () => {
    const response = overlayJson([{ id: "42", alias: "Kaiserklein" }]);

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("Accept, Content-Type");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual([{ id: "42", alias: "Kaiserklein" }]);
  });
});

describe("overlayError", () => {
  it("responde con el estado y el cuerpo de error", async () => {
    const response = overlayError("parametro_invalido", "El identificador no es válido.", 400);

    expect(response.status).toBe(400);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    await expect(response.json()).resolves.toEqual({
      codigo: "parametro_invalido",
      mensaje: "El identificador no es válido.",
    });
  });
});

describe("overlayPreflight", () => {
  it("responde 204 sin cuerpo y con las mismas cabeceras", async () => {
    const response = overlayPreflight();

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.text()).resolves.toBe("");
  });
});
