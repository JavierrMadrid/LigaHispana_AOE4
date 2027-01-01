import { describe, expect, it } from "vitest";

import {
  AUTOCOMPLETE_MAX_CHOICES,
  OBJECT_COMMAND_DEFINITION,
  OBJECT_COMMAND_NAME,
  OBJECT_DRAFT_TTL_MINUTES,
  OBJECT_OPTION,
  TARGET_OPTION,
  awardChoices,
  awardUnavailableText,
  commandThrowBlockText,
  draftCancelledText,
  draftConfirmationComponents,
  draftConfirmationText,
  draftFailureText,
  draftResultText,
  editionEndedText,
  holderNoticeText,
  missingObjectText,
  missingTargetText,
  noLosableAwardsText,
  noticeKindToResend,
  objectDraftCustomId,
  parseObjectDraftCustomId,
  resolveObjectDraftClick,
  resultNoticeText,
  staleDraftText,
  targetChoices,
  targetNoticeText,
  targetUnavailableText,
} from "@/lib/discord/object-command";
import { objectDay } from "@/lib/objects";

/**
 * El comando `/lanzar-objeto` en lo que no toca base ni red (issue 284): la
 * definición que se registra, los `custom_id` de los botones, la tabla de decisión de
 * una pulsación, las opciones de autocompletado y los textos.
 *
 * Las fechas van en UTC explícito para que el día del torneo no dependa del huso de
 * la máquina que ejecuta los tests.
 */

const TOKEN = "0f3b8c4e-1d2a-4f5b-9c8d-7e6f5a4b3c2d";
const AHORA = new Date("2026-12-10T12:00:00.000Z");

describe("la definición del comando", () => {
  it("es un comando de chat con las dos opciones obligatorias y autocompletadas", () => {
    expect(OBJECT_COMMAND_DEFINITION.name).toBe(OBJECT_COMMAND_NAME);
    expect(OBJECT_COMMAND_DEFINITION.description.length).toBeGreaterThan(0);
    expect(OBJECT_COMMAND_DEFINITION.options).toHaveLength(2);

    for (const option of OBJECT_COMMAND_DEFINITION.options) {
      expect(option.required).toBe(true);
      expect(option.autocomplete).toBe(true);
      expect(option.type).toBe(3);
    }

    expect(OBJECT_COMMAND_DEFINITION.options.map((option) => option.name)).toEqual([
      OBJECT_OPTION,
      TARGET_OPTION,
    ]);
  });

  it("se puede usar en el servidor y en el privado del bot", () => {
    // Sin el contexto 1 (bot DM) el comando no aparecería donde se pide usarlo.
    expect([...OBJECT_COMMAND_DEFINITION.contexts]).toEqual([0, 1, 2]);
    expect(OBJECT_COMMAND_DEFINITION.dm_permission).toBe(true);
    expect([...OBJECT_COMMAND_DEFINITION.integration_types]).toEqual([0]);
  });

  it("la caducidad del borrador es corta", () => {
    expect(OBJECT_DRAFT_TTL_MINUTES).toBeLessThanOrEqual(30);
    expect(OBJECT_DRAFT_TTL_MINUTES).toBeGreaterThan(0);
  });
});

describe("los custom_id de los botones", () => {
  it("los compone y los vuelve a leer", () => {
    expect(objectDraftCustomId("confirm", TOKEN)).toBe(`po:c:${TOKEN}`);
    expect(objectDraftCustomId("cancel", TOKEN)).toBe(`po:x:${TOKEN}`);
    expect(parseObjectDraftCustomId(`po:c:${TOKEN}`)).toEqual({ action: "confirm", token: TOKEN });
    expect(parseObjectDraftCustomId(`po:x:${TOKEN}`)).toEqual({ action: "cancel", token: TOKEN });
  });

  it("no confunde los botones de la verificación con los del objeto", () => {
    expect(parseObjectDraftCustomId(`pv:c:${TOKEN}`)).toBeNull();
    expect(parseObjectDraftCustomId("po:z:" + TOKEN)).toBeNull();
    expect(parseObjectDraftCustomId("")).toBeNull();
  });

  it("descarta un token con una forma rara antes de llegar a la base", () => {
    expect(parseObjectDraftCustomId("po:c:corto")).toBeNull();
    expect(parseObjectDraftCustomId(`po:c:${"x".repeat(65)}`)).toBeNull();
    expect(parseObjectDraftCustomId("po:c:con espacios y símbolos!")).toBeNull();
  });

  it("los dos botones llevan sus estilos y su texto", () => {
    const [row] = draftConfirmationComponents(TOKEN);

    expect(row?.type).toBe(1);
    expect(row?.components.map((button) => button.label)).toEqual([
      "Confirmar lanzamiento",
      "Cancelar",
    ]);
    expect(row?.components.map((button) => button.style)).toEqual([3, 4]);
    expect(row?.components.map((button) => button.custom_id)).toEqual([
      `po:c:${TOKEN}`,
      `po:x:${TOKEN}`,
    ]);
  });
});

describe("resolveObjectDraftClick", () => {
  const vivo = {
    tokenMatches: true,
    senderMatches: true,
    resolvedAt: null,
    expiresAt: new Date(AHORA.getTime() + 60_000),
    now: AHORA,
  };

  it("deja pasar al portador con un borrador vivo", () => {
    expect(resolveObjectDraftClick({ ...vivo, action: "confirm" })).toBe("confirm");
    expect(resolveObjectDraftClick({ ...vivo, action: "cancel" })).toBe("cancel");
  });

  it("no deja pasar a otra cuenta: el botón es de quien pidió el lanzamiento", () => {
    expect(resolveObjectDraftClick({ ...vivo, action: "confirm", senderMatches: false })).toBe(
      "stale",
    );
  });

  it("un token que no encuentra fila tampoco vale", () => {
    expect(resolveObjectDraftClick({ ...vivo, action: "confirm", tokenMatches: false })).toBe(
      "stale",
    );
  });

  it("un borrador ya resuelto no se puede volver a pulsar", () => {
    expect(
      resolveObjectDraftClick({ ...vivo, action: "confirm", resolvedAt: AHORA }),
    ).toBe("stale");
  });

  it("un borrador caducado no vale, y el borde es el instante de caducidad", () => {
    expect(
      resolveObjectDraftClick({ ...vivo, action: "confirm", expiresAt: AHORA }),
    ).toBe("stale");
    expect(
      resolveObjectDraftClick({
        ...vivo,
        action: "confirm",
        expiresAt: new Date(AHORA.getTime() + 1),
      }),
    ).toBe("confirm");
  });
});

describe("commandThrowBlockText", () => {
  const aplicado = (holderId: string) => ({
    kind: "MONEDA" as const,
    holderId,
    at: new Date("2026-12-08T10:00:00.000Z"),
    pending: true,
    disadvantageActive: true,
  });

  const base = {
    kind: "MONEDA" as const,
    throws: [],
    applications: [aplicado("lanzador")],
    toId: "objetivo",
    day: AHORA,
    targetName: "Objetivo",
    throwerId: "lanzador",
    currentAwardActive: false,
  };

  it("rechaza lanzar un objeto sin estrenar si una devolución duplicaría la desventaja del lanzador", () => {
    expect(commandThrowBlockText(base)).toBe(
      "No puedes lanzar «Moneda del Rey falsificada»: ya tienes aplicado un objeto de ese tipo y una devolución te aplicaría una segunda desventaja.",
    );
  });

  it("deja pasar el lanzamiento si el objeto ya estaba activo o no hay desventaja activa del mismo tipo en el lanzador", () => {
    expect(commandThrowBlockText({ ...base, currentAwardActive: true })).toBeNull();
    expect(commandThrowBlockText({ ...base, applications: [] })).toBeNull();
  });

  it("prioriza el bloqueo del objetivo sobre el del lanzador", () => {
    expect(
      commandThrowBlockText({
        ...base,
        applications: [aplicado("lanzador"), aplicado("objetivo")],
      }),
    ).toBe(
      "No puedes lanzarle «Moneda del Rey falsificada» a Objetivo: ya tiene una desventaja activa de ese tipo.",
    );
  });
});

describe("awardChoices", () => {
  const premios = [
    { awardId: "a3", kind: "MONUMENTO" as const, penaltyId: "sin-fuertes" },
    { awardId: "a1", kind: "RELIQUIA" as const, penaltyId: "sin-recoger-reliquias" },
    { awardId: "a2", kind: "MONEDA" as const, penaltyId: "sin-2tc" },
  ];

  it("enseña el objeto y su desventaja, y viaja el id del premio", () => {
    expect(awardChoices(premios, null)[0]).toEqual({
      name: "Reliquia pagana — No se pueden recoger reliquias.",
      value: "a1",
    });
  });

  it("se ordena por el catálogo, no por el orden de la consulta", () => {
    expect(awardChoices(premios, null).map((choice) => choice.value)).toEqual(["a1", "a2", "a3"]);
  });

  it("filtra por el texto escrito, sin acentos ni mayúsculas", () => {
    expect(awardChoices(premios, "MONUMENTO").map((choice) => choice.value)).toEqual(["a3"]);
    expect(awardChoices(premios, "fortaleza")).toEqual([]);
    expect(awardChoices(premios, "reliquias").map((choice) => choice.value)).toEqual(["a1"]);
  });

  it("sin premios, sin opciones", () => {
    expect(awardChoices([], null)).toEqual([]);
  });

  it("desambigua dos premios con el mismo tipo y desventaja con el día UTC", () => {
    const copias = [
      {
        awardId: "a1",
        kind: "MONEDA" as const,
        penaltyId: "sin-2tc",
        day: new Date("2026-12-09T00:00:00.000Z"),
      },
      {
        awardId: "a2",
        kind: "MONEDA" as const,
        penaltyId: "sin-2tc",
        day: new Date("2026-12-10T00:00:00.000Z"),
      },
    ];

    expect(awardChoices(copias, null)).toEqual([
      {
        name: "Moneda del Rey falsificada — No se puede hacer 2TC. · 2026-12-09",
        value: "a1",
      },
      {
        name: "Moneda del Rey falsificada — No se puede hacer 2TC. · 2026-12-10",
        value: "a2",
      },
    ]);
  });

  it("si el día coincide o falta, desempata con un prefijo estable del id", () => {
    const copias = [
      {
        awardId: "0f3b8c4e-aaaa",
        kind: "MONEDA" as const,
        penaltyId: "sin-2tc",
        day: new Date("2026-12-10T00:00:00.000Z"),
      },
      {
        awardId: "9a7c6b5d-bbbb",
        kind: "MONEDA" as const,
        penaltyId: "sin-2tc",
        day: new Date("2026-12-10T00:00:00.000Z"),
      },
      {
        awardId: "11223344-cccc",
        kind: "MONEDA" as const,
        penaltyId: "sin-2tc",
      },
    ];

    expect(awardChoices(copias, null).map((choice) => choice.name)).toEqual([
      "Moneda del Rey falsificada — No se puede hacer 2TC. · 0f3b8c4e",
      "Moneda del Rey falsificada — No se puede hacer 2TC. · 11223344",
      "Moneda del Rey falsificada — No se puede hacer 2TC. · 9a7c6b5d",
    ]);
  });

  it("distingue varios objetos de distinto tipo y del mismo tipo con distinta desventaja", () => {
    const varios = [
      { awardId: "a1", kind: "MONEDA" as const, penaltyId: "sin-2tc" },
      { awardId: "a2", kind: "MONEDA" as const, penaltyId: "sin-barcos-pesqueros" },
      { awardId: "a3", kind: "MONUMENTO" as const, penaltyId: "sin-fuertes" },
    ];

    const nombres = awardChoices(varios, null).map((choice) => choice.name);

    expect(nombres).toEqual([
      "Moneda del Rey falsificada — No se puede hacer 2TC.",
      "Moneda del Rey falsificada — No se pueden crear barcos pesqueros.",
      "Monumento — No se pueden construir fuertes.",
    ]);
  });

  it("lista todos los premios abiertos, aunque haya más de 3 lanzables", () => {
    const varios = [
      {
        awardId: "m1",
        kind: "MONEDA" as const,
        penaltyId: "sin-2tc",
        day: new Date("2026-12-08T00:00:00.000Z"),
      },
      {
        awardId: "m2",
        kind: "MONEDA" as const,
        penaltyId: "sin-barcos-pesqueros",
        day: new Date("2026-12-09T00:00:00.000Z"),
      },
      {
        awardId: "m3",
        kind: "MONEDA" as const,
        penaltyId: "sin-2tc",
        day: new Date("2026-12-10T00:00:00.000Z"),
      },
      { awardId: "r1", kind: "RELIQUIA" as const, penaltyId: "sin-recoger-reliquias" },
      { awardId: "o1", kind: "MONUMENTO" as const, penaltyId: "sin-fuertes" },
    ];

    expect(awardChoices(varios, null).map((choice) => choice.value)).toEqual([
      "r1",
      "m1",
      "m2",
      "m3",
      "o1",
    ]);
  });

  it("recorta a 25 opciones, el máximo que acepta Discord", () => {
    const kinds = [
      { kind: "RELIQUIA" as const, penaltyId: "sin-recoger-reliquias" },
      { kind: "MONEDA" as const, penaltyId: "sin-2tc" },
      { kind: "MONUMENTO" as const, penaltyId: "sin-fuertes" },
    ];
    const muchos = Array.from({ length: 40 }, (_, index) => ({
      awardId: `p${String(index).padStart(2, "0")}`,
      ...kinds[index % kinds.length],
    }));

    expect(awardChoices(muchos, null)).toHaveLength(25);
  });
});

describe("targetChoices", () => {
  const jugadores = [
    { playerId: "p1", name: "Sin puesto", rank: null },
    { playerId: "p2", name: "Zeta", rank: 4 },
    { playerId: "p3", name: "Alfa", rank: 2 },
    { playerId: "p4", name: "Beta", rank: 2 },
  ];

  const sinBloqueos = { kind: "MONEDA" as const, throws: [], applications: [], day: AHORA };

  it("el portador no se puede elegir a sí mismo", () => {
    expect(
      targetChoices({
        holderId: "p3",
        candidates: jugadores,
        query: null,
        blockers: sinBloqueos,
      }).map((choice) => choice.value),
    ).toEqual(["p4", "p2", "p1"].filter((id) => id !== "p3"));
  });

  it("ordena por puesto y deja al final a quien no tiene fila de clasificación", () => {
    const opciones = targetChoices({
      holderId: "p9",
      candidates: jugadores,
      query: null,
      blockers: sinBloqueos,
    });

    expect(opciones.map((choice) => choice.name)).toEqual([
      "Alfa · #2",
      "Beta · #2",
      "Zeta · #4",
      "Sin puesto · sin clasificar",
    ]);
  });

  it("filtra por el nombre escrito, sin acentos", () => {
    expect(
      targetChoices({
        holderId: "p9",
        candidates: [{ playerId: "p5", name: "Begoña", rank: 1 }],
        query: "begona",
        blockers: sinBloqueos,
      }),
    ).toHaveLength(1);
  });

  it("anota y deja al final a quien ya recibió este objeto hoy", () => {
    const conLanzamiento = {
      ...sinBloqueos,
      throws: [{ toId: "p2", at: new Date("2026-12-10T10:00:00.000Z"), returned: false }],
    };
    const opciones = targetChoices({
      holderId: "p9",
      candidates: jugadores,
      query: null,
      blockers: conLanzamiento,
    });

    expect(opciones.map((choice) => choice.value)).toEqual(["p3", "p4", "p1", "p2"]);
    expect(opciones.find((choice) => choice.value === "p2")?.name).toBe(
      "Zeta · #4 — no puede: ya le lanzaste este objeto hoy",
    );
  });

  it("el mismo objeto lanzado ayer ya no bloquea a nadie", () => {
    const ayer = {
      ...sinBloqueos,
      throws: [{ toId: "p2", at: new Date("2026-12-09T10:00:00.000Z"), returned: false }],
    };

    expect(
      targetChoices({
        holderId: "p9",
        candidates: jugadores,
        query: null,
        blockers: ayer,
      }),
    ).toHaveLength(jugadores.length);
  });

  it("anota a quien ya tiene una desventaja activa del mismo tipo", () => {
    // Issue 318: como mucho una desventaja activa del mismo tipo por persona.
    const aplicaciones = {
      ...sinBloqueos,
      applications: [
        {
          kind: "MONEDA" as const,
          holderId: "p4",
          at: new Date("2026-12-08T10:00:00.000Z"),
          pending: true,
          disadvantageActive: true,
        },
      ],
    };
    const opciones = targetChoices({
      holderId: "p9",
      candidates: jugadores,
      query: null,
      blockers: aplicaciones,
    });

    expect(opciones.map((choice) => choice.value)).toEqual(["p3", "p2", "p1", "p4"]);
    expect(opciones.find((choice) => choice.value === "p4")?.name).toBe(
      "Beta · #2 — no puede: ya tiene una desventaja activa de este tipo",
    );
  });

  it("no anota a quien solo tiene un objeto del mismo tipo ganado sin lanzar", () => {
    const soloLanzable = {
      ...sinBloqueos,
      applications: [
        {
          kind: "MONEDA" as const,
          holderId: "p4",
          at: new Date("2026-12-10T10:00:00.000Z"),
          pending: true,
          disadvantageActive: false,
        },
      ],
    };
    const opciones = targetChoices({
      holderId: "p9",
      candidates: jugadores,
      query: null,
      blockers: soloLanzable,
    });

    expect(opciones.find((choice) => choice.value === "p4")?.name).toBe("Beta · #2");
  });

  it("no anota a quien ya cumplió otro objeto del mismo tipo", () => {
    const recibidoHoy = {
      ...sinBloqueos,
      applications: [
        {
          kind: "MONEDA" as const,
          holderId: "p1",
          at: AHORA,
          pending: false,
          disadvantageActive: false,
        },
      ],
    };
    const opciones = targetChoices({
      holderId: "p9",
      candidates: jugadores,
      query: null,
      blockers: recibidoHoy,
    });

    expect(opciones.find((choice) => choice.value === "p1")?.name).toBe(
      "Sin puesto · sin clasificar",
    );
  });

  it("sin objeto elegido no aplica bloqueos, pero sigue quitando al portador", () => {
    expect(
      targetChoices({
        holderId: "p3",
        candidates: jugadores,
        query: null,
        blockers: null,
      }).map((choice) => choice.value),
    ).toEqual(["p4", "p2", "p1"]);
  });

  it("recorta el nombre antes del sufijo para no perder el motivo", () => {
    const largos = [
      { playerId: "p1", name: "Nombre muy largo ".repeat(8), rank: 3 },
    ];
    const opciones = targetChoices({
      holderId: "p9",
      candidates: largos,
      query: null,
      blockers: {
        ...sinBloqueos,
        throws: [{ toId: "p1", at: AHORA }],
      },
    });

    expect(opciones[0]?.name.length).toBeLessThanOrEqual(100);
    expect(opciones[0]?.name.endsWith(" — no puede: ya le lanzaste este objeto hoy")).toBe(true);
  });

  it("los bloqueados no empujan fuera del tope a los disponibles", () => {
    const muchos = Array.from({ length: 30 }, (_, index) => ({
      playerId: `p${index}`,
      name: `Jugador ${index}`,
      rank: index + 1,
    }));
    const bloqueados = {
      ...sinBloqueos,
      applications: Array.from({ length: 30 }, (_, index) => ({
        kind: "MONEDA" as const,
        holderId: `p${index}`,
        at: new Date("2026-12-08T10:00:00.000Z"),
        pending: true,
        disadvantageActive: true,
      })),
    };
    const soloUnLibre = muchos.map((candidate, index) => ({
      ...candidate,
      playerId: index === 29 ? "libre" : candidate.playerId,
    }));
    const opciones = targetChoices({
      holderId: "holder",
      candidates: soloUnLibre,
      query: null,
      blockers: {
        ...bloqueados,
        applications: bloqueados.applications.slice(0, 29),
      },
    });

    expect(opciones).toHaveLength(AUTOCOMPLETE_MAX_CHOICES);
    expect(opciones.some((choice) => choice.value === "libre")).toBe(true);
  });

  it("no devuelve más de 25", () => {
    const muchos = Array.from({ length: 40 }, (_, index) => ({
      playerId: `p${index}`,
      name: `Jugador ${index}`,
      rank: index + 1,
    }));

    expect(
      targetChoices({
        holderId: "holder",
        candidates: muchos,
        query: null,
        blockers: sinBloqueos,
      }),
    ).toHaveLength(AUTOCOMPLETE_MAX_CHOICES);
  });

  it("usa el día UTC del torneo para decidir si fue hoy", () => {
    // Un lanzamiento a las 23:50 UTC de ayer no es de hoy aunque en Madrid ya sea
    // mañana: la regla es del día UTC.
    const throws = [
      { toId: "p2", at: new Date("2026-12-09T23:50:00.000Z"), returned: false },
    ];

    expect(objectDay(throws[0]!.at).getTime()).toBe(objectDay(AHORA).getTime() - 24 * 3_600_000);
    expect(
      targetChoices({
        holderId: "p9",
        candidates: jugadores,
        query: null,
        blockers: { ...sinBloqueos, throws },
      }),
    ).toHaveLength(jugadores.length);
  });
});

describe("textos", () => {
  it("la confirmación dice el objeto, la desventaja, el objetivo y que es definitivo", () => {
    const texto = draftConfirmationText({
      kind: "MONUMENTO",
      penaltyId: "sin-fuertes",
      fromName: "Alguien",
      toName: "BeastWizard",
      expiresInMinutes: OBJECT_DRAFT_TTL_MINUTES,
    });

    expect(texto).toContain("«Monumento»");
    expect(texto).toContain("**BeastWizard**");
    expect(texto).toContain("Desventaja: No se pueden construir fuertes.");
    expect(texto).toContain("definitivo");
    expect(texto).toContain("puede devolverse");
    expect(texto).toContain("**BeastWizard** tiene que cumplir la desventaja");
    expect(texto).toContain("si se devuelve, la desventaja se queda contigo");
    expect(texto).toContain(`${OBJECT_DRAFT_TTL_MINUTES} minutos`);
    // La probabilidad no se enseña antes de elegir: es una decisión de producto.
    expect(texto.toLowerCase()).not.toContain("probabilidad");
  });

  it("el resultado del lanzamiento distingue devuelto de aceptado", () => {
    const devuelto = draftResultText({
      kind: "MONEDA",
      returned: true,
      fromName: "Alguien",
      toName: "BeastWizard",
    });
    const aceptado = draftResultText({
      kind: "MONEDA",
      returned: false,
      fromName: "Alguien",
      toName: "BeastWizard",
    });

    expect(devuelto).toContain("devuelto");
    expect(devuelto).toContain("se pierde");
    expect(devuelto).toContain("No se puede volver a lanzar");
    expect(aceptado).toContain("**BeastWizard**");
    expect(aceptado).toContain("tiene que cumplir la desventaja");
    expect(aceptado).not.toContain("se pierde");
    expect(aceptado).not.toContain("pasa a manos");
  });

  it("el privado del premio dice la desventaja y cómo lanzarlo", () => {
    const texto = holderNoticeText({ kind: "RELIQUIA", penaltyId: "sin-unidades-monasterio" });

    expect(texto).toContain("Has ganado «Reliquia pagana»");
    expect(texto).toContain("No se pueden crear unidades del monasterio.");
    expect(texto).toContain("/lanzar-objeto");
    expect(texto).toContain("no aplica la desventaja");
    expect(texto).toContain("puntúan con normalidad");
    expect(texto).not.toContain("no puntúan");
    expect(texto).toContain("Si el lanzamiento se devuelve");
  });

  it("el privado del objetivo avisa de la partida en juego y de la siguiente", () => {
    const texto = targetNoticeText({
      kind: "MONUMENTO",
      penaltyId: "victoria-minuto-25",
      fromName: "Alguien",
    });

    expect(texto).toContain("**Alguien** te ha lanzado «Monumento»");
    expect(texto).toContain("Debes ganar la partida a partir del minuto 25.");
    expect(texto).toContain("ya tengas en juego no se ve afectada");
    expect(texto).toContain("la siguiente que empiece, sí");
    expect(texto).toContain("/lanzar-objeto");
  });

  it("el privado del resultado habla al lanzador, no al objetivo", () => {
    const devuelto = resultNoticeText({ kind: "MONEDA", returned: true, toName: "BeastWizard" });
    const aceptado = resultNoticeText({ kind: "MONEDA", returned: false, toName: "BeastWizard" });

    expect(devuelto).toContain("Tu lanzamiento");
    expect(devuelto).toContain("La desventaja se queda contigo");
    expect(aceptado).toContain("Has lanzado");
    expect(aceptado).toContain("**BeastWizard** tiene que cumplir la desventaja.");
    expect(aceptado).not.toContain("vuelves a puntuar");
  });

  it("el fallo del lanzamiento llega con el motivo tal cual y deja reintentar", () => {
    // Es el texto que se edita cuando `throwObject()` rechaza: el motivo lo escribe
    // el servicio en español y aquí no se reescribe.
    const objetoPerdido = draftFailureText(
      "El objeto se perdió al devolverse el lanzamiento: la desventaja sigue pendiente y ya no se puede volver a lanzar.",
    );
    const objetivoInvalido = draftFailureText(
      "No puedes lanzarle «Moneda del Rey falsificada» a Ana: ya tiene una desventaja activa de ese tipo.",
    );

    expect(objetoPerdido).toContain("ya no se puede volver a lanzar");
    expect(objetivoInvalido).toContain("ya tiene una desventaja activa de ese tipo");
    for (const texto of [objetoPerdido, objetivoInvalido]) {
      expect(texto).toContain("No se ha lanzado nada");
      expect(texto).toContain("El objeto sigue como estaba");
      expect(texto).toContain("/lanzar-objeto");
    }
  });

  it("el reenvío elige el tipo de aviso sin cruzarlos", () => {
    // La fila guardada manda: es el aviso que se mandó de verdad.
    expect(noticeKindToResend({ recorded: "TARGET", lastThrow: { returned: true } })).toBe("TARGET");
    expect(noticeKindToResend({ recorded: "RESULT", lastThrow: null })).toBe("RESULT");

    // Sin fila (un objeto anterior a la issue 284), se deduce del último lanzamiento.
    expect(noticeKindToResend({ recorded: null, lastThrow: null })).toBe("HOLDER");
    expect(noticeKindToResend({ recorded: null, lastThrow: { returned: true } })).toBe("RESULT");
    expect(noticeKindToResend({ recorded: null, lastThrow: { returned: false } })).toBe("TARGET");
  });

  it("con la edición terminada dice que no se pueden lanzar objetos", () => {
    const texto = editionEndedText();

    expect(texto).toContain("La edición ya ha terminado");
    expect(texto).toContain("no se pueden lanzar objetos");
    expect(texto).toContain("quedan como estaban");
  });

  it("los textos de estado son claros y no hablan de ids", () => {
    for (const texto of [
      editionEndedText(),
      noLosableAwardsText(),
      staleDraftText(),
      draftCancelledText(),
      awardUnavailableText(),
      missingObjectText(),
      missingTargetText(),
      targetUnavailableText(),
      draftFailureText("el objeto ya no está pendiente."),
    ]) {
      expect(texto.length).toBeGreaterThan(10);
      expect(texto).not.toMatch(/[a-z0-9]{20,}/i);
    }
  });

  it("si falta la opción objeto lo pide y recuerda registrar el comando", () => {
    const texto = missingObjectText();

    expect(texto).toContain("Falta elegir el objeto");
    expect(texto).toContain("objeto");
    expect(texto).toContain("npm run discord:commands");
    expect(missingTargetText()).toContain("Falta elegir el objetivo");
  });

  it("el fallo con el motivo nuevo del lanzamiento se muestra tal cual", () => {
    const texto = draftFailureText(
      "No puedes lanzarle «Moneda del Rey falsificada» a Ana: ya tiene una desventaja activa de ese tipo.",
    );

    expect(texto).toContain(
      "No puedes lanzarle «Moneda del Rey falsificada» a Ana: ya tiene una desventaja activa de ese tipo.",
    );
    expect(texto).toContain("puedes reintentarlo con los botones");
  });
});
