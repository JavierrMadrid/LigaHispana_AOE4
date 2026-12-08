import { describe, expect, it } from "vitest";

import { syncHeadline, type SyncHeadlineTrace } from "@/lib/sync-headline";

/**
 * El titular del estado del sincronizador.
 *
 * Lo que se fija aquí son las dos confusiones que lo rompieron: la foto de la
 * última pasada dicha como si fuera el estado de ahora ("0 de 0" con aprobados) y
 * el relleno contado como si fuera un atasco. Es puro: ni base de datos ni red.
 */

const RASTRO: SyncHeadlineTrace = {
  finishedAt: "2026-10-21T11:50:00.000Z",
  playersTotal: 5,
  playersOk: 5,
  playersFailed: 0,
  playersCancelled: 0,
  newMatches: 3,
  gamesBatchesIncomplete: 0,
  ladderError: null,
  scoringError: null,
};

function rastro(overrides: Partial<SyncHeadlineTrace> = {}): SyncHeadlineTrace {
  return { ...RASTRO, ...overrides };
}

const CONTEXTO = { stale: false, backfillPending: 0, approvedPlayers: 5 };

describe("syncHeadline", () => {
  it("sin rastro dice que nunca se ha ejecutado", () => {
    expect(syncHeadline(null, CONTEXTO)).toBe(
      "Todavía no se ha ejecutado ninguna sincronización.",
    );
  });

  it("una sincronización parada avisa y cuenta a quién espera", () => {
    const haceDosHoras = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

    expect(
      syncHeadline(rastro({ finishedAt: haceDosHoras }), {
        stale: true,
        backfillPending: 0,
        approvedPlayers: 2,
      }),
    ).toBe(
      "La última sincronización fue hace 2 h y no ha vuelto a ejecutarse. Puede que esté parada. Hay 2 participantes aprobados esperando.",
    );
  });

  it("parada sin aprobados no promete a nadie esperando", () => {
    const headline = syncHeadline(rastro(), {
      stale: true,
      backfillPending: 0,
      approvedPlayers: 0,
    });

    expect(headline).toContain("Puede que esté parada.");
    expect(headline).not.toContain("esperando");
  });

  it("sin aprobados no hay nada que sincronizar, y no se enseña un 0 de 0", () => {
    const headline = syncHeadline(rastro(), {
      stale: false,
      backfillPending: 0,
      approvedPlayers: 0,
    });

    expect(headline).toBe(
      "Todavía no hay participantes aprobados, así que no hay nada que sincronizar.",
    );
  });

  it("una pasada anterior a las aprobaciones explica el cero y anuncia la siguiente", () => {
    expect(
      syncHeadline(rastro({ playersTotal: 0, playersOk: 0, newMatches: 0 }), {
        stale: false,
        backfillPending: 2,
        approvedPlayers: 2,
      }),
    ).toBe(
      "La última sincronización se hizo antes de que hubiera participantes aprobados. Ahora hay 2; la próxima pasada los incluirá.",
    );
  });

  it("con un solo aprobado concuerda en singular", () => {
    expect(
      syncHeadline(rastro({ playersTotal: 0, playersOk: 0, newMatches: 0 }), {
        stale: false,
        backfillPending: 1,
        approvedPlayers: 1,
      }),
    ).toContain("Ahora hay 1; la próxima pasada lo incluirá.");
  });

  it("una pasada a medias enumera lo que falló, en llano", () => {
    expect(
      syncHeadline(
        rastro({
          playersTotal: 5,
          playersOk: 3,
          playersFailed: 2,
          ladderError: "429",
          scoringError: "timeout",
        }),
        CONTEXTO,
      ),
    ).toBe(
      "La última sincronización salió a medias: 2 de 5 participantes no se pudieron sincronizar, no se pudo refrescar la ladder y no se pudo recalcular la clasificación.",
    );
  });

  it("los cancelados cuentan como fallidos y la frase concuerda", () => {
    expect(
      syncHeadline(rastro({ playersCancelled: 1 }), CONTEXTO),
    ).toContain("1 de 5 participantes no se pudo sincronizar");
  });

  it("una pasada correcta dice a quién revisó y qué encontró", () => {
    expect(syncHeadline(rastro(), CONTEXTO)).toBe(
      "La última sincronización revisó 5 participantes y encontró 3 partidas nuevas.",
    );
    expect(syncHeadline(rastro({ newMatches: 0 }), CONTEXTO)).toBe(
      "La última sincronización revisó 5 participantes y no encontró partidas nuevas.",
    );
    expect(syncHeadline(rastro({ newMatches: 1 }), CONTEXTO)).toBe(
      "La última sincronización revisó 5 participantes y encontró 1 partida nueva.",
    );
  });

  it("si no se revisaron todos, lo dice como X de Y", () => {
    expect(
      syncHeadline(rastro({ playersOk: 3, playersTotal: 5 }), CONTEXTO),
    ).toBe(
      "La última sincronización revisó 3 de 5 participantes y encontró 3 partidas nuevas.",
    );
  });

  it("el relleno pendiente se cuenta aparte y sin llamarlo atasco", () => {
    const headline = syncHeadline(rastro(), {
      stale: false,
      backfillPending: 2,
      approvedPlayers: 5,
    });

    expect(headline).toBe(
      "La última sincronización revisó 5 participantes y encontró 3 partidas nuevas. Quedan 2 participantes por terminar de cargar su historial; no hace falta hacer nada.",
    );
    expect(headline).not.toContain("atascado");
  });

  it("un pendiente suelto concuerda en singular", () => {
    expect(
      syncHeadline(rastro(), { stale: false, backfillPending: 1, approvedPlayers: 5 }),
    ).toContain("Queda 1 participante por terminar de cargar su historial");
  });

  it("los lotes sin terminar tienen su propia frase, no el relleno genérico", () => {
    expect(
      syncHeadline(rastro({ gamesBatchesIncomplete: 2 }), CONTEXTO),
    ).toBe(
      "La última sincronización revisó 5 participantes y encontró 3 partidas nuevas. La última pasada no terminó de revisar todas las partidas; se completará en la siguiente.",
    );
  });

  it("las dos cosas a la vez no se mezclan", () => {
    const headline = syncHeadline(rastro({ gamesBatchesIncomplete: 1 }), {
      stale: false,
      backfillPending: 3,
      approvedPlayers: 5,
    });

    expect(headline).toContain(
      "Quedan 3 participantes por terminar de cargar su historial; no hace falta hacer nada.",
    );
    expect(headline).toContain(
      "no terminó de revisar todas las partidas; se completará en la siguiente.",
    );
    expect(headline).not.toContain("El relleno de la ventana sigue en curso");
  });
});
