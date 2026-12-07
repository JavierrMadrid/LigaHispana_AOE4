import { describe, expect, it } from "vitest";

import {
  PARTICIPANT_NOTICE_LIMIT,
  participantApprovedNotice,
  type ParticipantNoticeApproved,
} from "@/lib/participant-notice";

/**
 * El texto del aviso de inscripción aceptada.
 *
 * Lo que se fija aquí es el contrato del mensaje: la plantilla, que el nuevo
 * participante aparece en la lista, que un listado largo se corta con «y N más» sin
 * pasar del límite de Discord, que sin dominio no hay enlace y que un `@` escrito en un
 * nombre sale literal (quien prohíbe las menciones es el envío, con
 * `suppressMentions`). Todo es puro: ni base de datos ni red.
 */

const EDICION = "Liga Hispana AoE IV";

function aprobados(nombres: readonly string[]): ParticipantNoticeApproved[] {
  return nombres.map((name, index) => ({ name, profileId: 1000 + index }));
}

describe("participantApprovedNotice", () => {
  it("sale con la plantilla acordada y el enlace al origen", () => {
    expect(
      participantApprovedNotice({
        editionName: EDICION,
        playerName: "Vortix",
        approved: aprobados(["BeastWizard", "Vortix"]),
        origin: "https://laligahispana.es",
      }),
    ).toBe(
      "Liga Hispana AoE IV: nueva inscripción aceptada.\n\n" +
        "**Vortix** se ha inscrito y ya está dentro del torneo.\n\n" +
        "Participantes inscritos (2): BeastWizard, Vortix\n\n" +
        "https://laligahispana.es/",
    );
  });

  it("incluye al nuevo participante en el listado y respeta el orden recibido", () => {
    const texto = participantApprovedNotice({
      editionName: EDICION,
      playerName: "Vortix",
      approved: aprobados(["BeastWizard", "Vortix", "Zorro"]),
      origin: null,
    });

    expect(texto).toContain("Participantes inscritos (3): BeastWizard, Vortix, Zorro");
    expect(texto).toContain("**Vortix** se ha inscrito y ya está dentro del torneo.");
  });

  it("con un solo aprobado no inventa separadores", () => {
    expect(
      participantApprovedNotice({
        editionName: EDICION,
        playerName: "Vortix",
        approved: aprobados(["Vortix"]),
        origin: null,
      }),
    ).toBe(
      "Liga Hispana AoE IV: nueva inscripción aceptada.\n\n" +
        "**Vortix** se ha inscrito y ya está dentro del torneo.\n\n" +
        "Participantes inscritos (1): Vortix",
    );
  });

  it("sin origen no hay enlace ni línea vacía al final", () => {
    const texto = participantApprovedNotice({
      editionName: EDICION,
      playerName: "Vortix",
      approved: aprobados(["Vortix"]),
      origin: null,
    });

    expect(texto).not.toContain("http");
    expect(texto.endsWith("Vortix")).toBe(true);
  });

  it("corta por nombres con «y N más» y no pasa del límite", () => {
    const nombres = Array.from({ length: 400 }, (_, index) => `Jugador numero ${index}`);
    const texto = participantApprovedNotice({
      editionName: EDICION,
      playerName: "Vortix",
      approved: aprobados(["Vortix", ...nombres]),
      origin: null,
    });

    expect(texto.length).toBeLessThanOrEqual(PARTICIPANT_NOTICE_LIMIT);
    // El total de la cabecera es el real, no el que cabe.
    expect(texto).toContain("Participantes inscritos (401): ");
    // El nuevo participante va el primero y se queda aunque se recorte la cola.
    expect(texto).toContain("Participantes inscritos (401): Vortix, ");
    expect(texto).toMatch(/ y \d+ más$/);
    expect(texto).not.toContain("Jugador numero 399");
  });

  it("cuenta bien los que no caben", () => {
    const nombres = Array.from({ length: 400 }, () => "NombreLargoDeParticipante");
    const texto = participantApprovedNotice({
      editionName: EDICION,
      playerName: "Vortix",
      approved: aprobados(["Vortix", ...nombres]),
      origin: null,
    });
    const listado = (texto.split("): ")[1] ?? "").replace(/ y \d+ más$/, "");
    const nombrados = listado.split(", ").length;
    const anunciados = Number(/y (\d+) más$/.exec(texto)?.[1] ?? "0");

    expect(nombrados + anunciados).toBe(401);
  });

  it("nunca pasa del límite aunque el nombre del jugador sea enorme", () => {
    const texto = participantApprovedNotice({
      editionName: EDICION,
      playerName: "X".repeat(PARTICIPANT_NOTICE_LIMIT + 100),
      approved: aprobados(["Vortix"]),
      origin: "https://laligahispana.es",
    });

    expect(texto.length).toBeLessThanOrEqual(PARTICIPANT_NOTICE_LIMIT);
  });

  it("un nombre con arroba sale literal: el constructor no menciona nada", () => {
    const texto = participantApprovedNotice({
      editionName: EDICION,
      playerName: "@everyone",
      approved: aprobados(["@everyone", "Vortix"]),
      origin: null,
    });

    // El texto lleva la arroba tal cual; quien impide la mención es el envío
    // (`suppressMentions: true`), no una limpieza del nombre.
    expect(texto).toContain("**@everyone** se ha inscrito");
    expect(texto).toContain("Participantes inscritos (2): @everyone, Vortix");
  });
});
