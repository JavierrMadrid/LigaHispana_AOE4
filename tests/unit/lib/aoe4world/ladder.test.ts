import { describe, expect, it } from "vitest";

import * as ladder from "@/lib/aoe4world/ladder";
import type { Aoe4WorldLeaderboardEntry } from "@/lib/aoe4world/types";

/**
 * Las costuras **puras** del módulo de la ladder.
 *
 * `syncLadderSnapshot()` no se prueba aquí: escribe en `Player` y eso lo cubre la
 * verificación contra una base real, no un test unitario. Lo que sí se fija en
 * este fichero es todo lo que el worker decide **sin** tocar la base:
 *
 * - `ladderPlayerChanged()`, la lista cerrada de metadatos que disparan el
 *   recálculo de objetivos (nombre oficial, avatar y división). Todo lo demás que
 *   trae la misma entrada —elo, racha, partidas, Twitch— se escribe en cada pasada
 *   y no puede contar, o el recálculo no se saltaría nunca.
 * - `previousSeasonTarget()`, `previousSeasonConsultDue()` y
 *   `nextPreviousSeasonState()`, las reglas que gobiernan el paso de elo de la
 *   temporada anterior: a qué temporada se pregunta, a quién se le pregunta en
 *   esta pasada y qué estado se escribe con la respuesta. La segunda es la
 *   **referencia semántica** del filtro SQL que usa el worker; el `OR` de Prisma
 *   tiene que decir lo mismo que esta función, caso por caso, y estos tests son la
 *   lista de casos.
 *
 * El módulo se importa **completo** (`import * as ladder`) a propósito: mientras
 * el paso de temporada anterior no esté implementado, las funciones no existen y
 * estos tests fallan por aserción (`toBeTypeOf`) o por `TypeError` al invocarlas,
 * nunca por no poder resolver un import con nombre.
 */

/** El jugador guardado, con los tres metadatos que se comparan. */
const GUARDADO = {
  aoe4WorldName: "Ana",
  avatarUrl: "https://cdn.example/ana.png",
  rankLevel: "gold_1",
};

/** La entrada que devolvería la ladder para ese jugador. */
const ENTRADA: Aoe4WorldLeaderboardEntry = {
  profileId: 9_000_001,
  name: "Ana",
  country: "es",
  rating: 1_500,
  rank: 10,
  rankLevel: "gold_1",
  streak: 2,
  gamesCount: 40,
  winsCount: 22,
  lossesCount: 18,
  twitchUrl: null,
  twitchIsLive: false,
  avatars: { small: null, medium: null, full: "https://cdn.example/ana.png" },
  lastGameAt: null,
};

describe("ladderPlayerChanged", () => {
  it("sin cambios en nombre, avatar ni división no hay cambio", () => {
    expect(ladder.ladderPlayerChanged(GUARDADO, ENTRADA)).toBe(false);
  });

  it("un nombre distinto es un cambio", () => {
    expect(ladder.ladderPlayerChanged(GUARDADO, { ...ENTRADA, name: "Ana María" })).toBe(true);
  });

  it("un nombre vacío no es un cambio: la ladder no pisa el que había", () => {
    expect(ladder.ladderPlayerChanged(GUARDADO, { ...ENTRADA, name: "" })).toBe(false);
    expect(ladder.ladderPlayerChanged(GUARDADO, { ...ENTRADA, name: "   " })).toBe(false);
  });

  it("un nombre vacío tampoco cambia a quien no tenía nombre", () => {
    expect(
      ladder.ladderPlayerChanged({ ...GUARDADO, aoe4WorldName: null }, { ...ENTRADA, name: "" }),
    ).toBe(false);
  });

  it("un avatar nuevo y distinto es un cambio", () => {
    expect(
      ladder.ladderPlayerChanged(GUARDADO, {
        ...ENTRADA,
        avatars: { small: null, medium: null, full: "https://cdn.example/ana-2.png" },
      }),
    ).toBe(true);
  });

  it("un avatar nulo no es un cambio: no borra el que había", () => {
    expect(
      ladder.ladderPlayerChanged(GUARDADO, {
        ...ENTRADA,
        avatars: { small: null, medium: null, full: null },
      }),
    ).toBe(false);
  });

  it("un avatar nuevo para quien no tenía uno es un cambio", () => {
    expect(
      ladder.ladderPlayerChanged({ ...GUARDADO, avatarUrl: null }, ENTRADA),
    ).toBe(true);
  });

  it("una división distinta es un cambio", () => {
    expect(ladder.ladderPlayerChanged(GUARDADO, { ...ENTRADA, rankLevel: "platinum_3" })).toBe(true);
  });

  it("quedarse sin división también es un cambio", () => {
    expect(ladder.ladderPlayerChanged(GUARDADO, { ...ENTRADA, rankLevel: null })).toBe(true);
  });

  it("solo elo, racha, partidas o Twitch distintos no es un cambio", () => {
    // Todo lo que puede cambiar en una entrada sin tocar nombre, avatar ni
    // división: si alguno de estos contara, el recálculo no se saltaría nunca.
    const conRuido: Aoe4WorldLeaderboardEntry = {
      ...ENTRADA,
      rating: 1_900,
      streak: -3,
      gamesCount: 41,
      winsCount: 22,
      lossesCount: 19,
      twitchUrl: "https://twitch.tv/ana",
      twitchIsLive: true,
      lastGameAt: new Date("2026-10-21T10:00:00.000Z"),
    };

    expect(ladder.ladderPlayerChanged(GUARDADO, conRuido)).toBe(false);
  });
});

/**
 * Lo que el worker tiene que poder tomar del módulo para el paso de la temporada
 * anterior. Se comprueba **primero** que los tres símbolos existen: si faltan, el
 * rojo es una aserción que dice qué falta, y no un `TypeError` a mitad de un caso.
 */
describe("exports del paso de temporada anterior", () => {
  it("exporta previousSeasonTarget", () => {
    expect(ladder.previousSeasonTarget).toBeTypeOf("function");
  });

  it("exporta previousSeasonConsultDue", () => {
    expect(ladder.previousSeasonConsultDue).toBeTypeOf("function");
  });

  it("exporta nextPreviousSeasonState", () => {
    expect(ladder.nextPreviousSeasonState).toBeTypeOf("function");
  });

  it("exporta PREVIOUS_SEASON_RETRY_TTL_MS y vale 24 h", () => {
    // 24 h es el valor justificado en el plan: la rating de una temporada pasada
    // es historia congelada, así que el reintento solo absorbe respuestas
    // parciales transitorias y acota el volumen a un intento por jugador al día.
    expect(ladder.PREVIOUS_SEASON_RETRY_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe("previousSeasonTarget", () => {
  it("sin temporada actual no hay temporada anterior que consultar", () => {
    expect(ladder.previousSeasonTarget(null)).toBeNull();
  });

  it("la temporada 1 es el suelo: no tiene anterior", () => {
    expect(ladder.previousSeasonTarget(1)).toBeNull();
  });

  it("una temporada no positiva tampoco tiene anterior", () => {
    expect(ladder.previousSeasonTarget(0)).toBeNull();
    expect(ladder.previousSeasonTarget(-3)).toBeNull();
  });

  it("la temporada 2 apunta a la 1", () => {
    expect(ladder.previousSeasonTarget(2)).toBe(1);
  });

  it("la temporada actual medida (15) apunta a la 14", () => {
    expect(ladder.previousSeasonTarget(15)).toBe(14);
  });

  it("cualquier otra temporada apunta a la inmediatamente anterior", () => {
    expect(ladder.previousSeasonTarget(14)).toBe(13);
    expect(ladder.previousSeasonTarget(3)).toBe(2);
  });
});

/** Lo único que `previousSeasonConsultDue` necesita del aprobado guardado. */
type JugadorConsultable = {
  elo: number | null;
  previousSeason: number | null;
  previousSeasonCheckedAt: Date | null;
};

/** La temporada que se consulta: la anterior a la actual (15 → 14). */
const OBJETIVO = 14;

/** Instante fijo de la pasada; todos los sellos se derivan de él, sin reloj real. */
const AHORA = new Date("2026-12-26T12:00:00.000Z");

/**
 * TTL de trabajo del test (6 h), distinto a propósito del real: la función
 * recibe el TTL por parámetro, así que los casos se leen sin repetir «24 h» en
 * cada sello. El valor real de la constante se fija en su propio test.
 */
const TTL = 6 * 60 * 60 * 1000;

/** Sello de un intento ocurrido `ms` milisegundos antes de `AHORA`. */
function selloHace(ms: number): Date {
  return new Date(AHORA.getTime() - ms);
}

/** Aprobado sin elo actual al que nunca se le preguntó por una temporada anterior. */
const SIN_HISTORIAL: JugadorConsultable = {
  elo: null,
  previousSeason: null,
  previousSeasonCheckedAt: null,
};

describe("previousSeasonConsultDue", () => {
  it("no consulta a quien tiene elo actual, aunque nunca se haya intentado", () => {
    expect(
      ladder.previousSeasonConsultDue({ ...SIN_HISTORIAL, elo: 1_500 }, OBJETIVO, AHORA, TTL),
    ).toBe(false);
  });

  it("no consulta a quien tiene elo actual aunque el objetivo guardado esté caducado", () => {
    // El elo actual manda sobre todo lo demás: es el único motivo para consultar
    // el histórico, y quien ya lo tiene no necesita el de la temporada anterior.
    expect(
      ladder.previousSeasonConsultDue(
        { elo: 1_500, previousSeason: OBJETIVO - 1, previousSeasonCheckedAt: selloHace(TTL * 10) },
        OBJETIVO,
        AHORA,
        TTL,
      ),
    ).toBe(false);
  });

  it("consulta a quien nunca se intentó este objetivo", () => {
    expect(ladder.previousSeasonConsultDue(SIN_HISTORIAL, OBJETIVO, AHORA, TTL)).toBe(true);
  });

  it("consulta aunque el sello sea de hace un instante si el objetivo guardado es otro", () => {
    // Cambio de temporada: lo guardado es la season anterior a la anterior, así
    // que se vuelve a preguntar **de inmediato**, sin esperar al TTL. Si no, el
    // histórico nuevo tardaría un día en aparecer en la portada.
    expect(
      ladder.previousSeasonConsultDue(
        { elo: null, previousSeason: OBJETIVO - 1, previousSeasonCheckedAt: AHORA },
        OBJETIVO,
        AHORA,
        TTL,
      ),
    ).toBe(true);
  });

  it("consulta si el objetivo ya era el mismo pero no hay sello de intento", () => {
    expect(
      ladder.previousSeasonConsultDue(
        { elo: null, previousSeason: OBJETIVO, previousSeasonCheckedAt: null },
        OBJETIVO,
        AHORA,
        TTL,
      ),
    ).toBe(true);
  });

  it("consulta si el sello del mismo objetivo está fuera del TTL", () => {
    expect(
      ladder.previousSeasonConsultDue(
        { elo: null, previousSeason: OBJETIVO, previousSeasonCheckedAt: selloHace(TTL + 1) },
        OBJETIVO,
        AHORA,
        TTL,
      ),
    ).toBe(true);
  });

  it("no consulta si el intento del mismo objetivo es reciente (dentro del TTL)", () => {
    expect(
      ladder.previousSeasonConsultDue(
        { elo: null, previousSeason: OBJETIVO, previousSeasonCheckedAt: selloHace(TTL - 1) },
        OBJETIVO,
        AHORA,
        TTL,
      ),
    ).toBe(false);
  });

  it("en el borde exacto del TTL no consulta: la comparación es estricta", () => {
    // `checkedAt < now - ttl` es `<`, no `<=`: justo en el límite todavía cuenta
    // como intento reciente. Es el caso que el `OR` de Prisma tiene que replicar
    // con `lt`, no con `lte`.
    expect(
      ladder.previousSeasonConsultDue(
        { elo: null, previousSeason: OBJETIVO, previousSeasonCheckedAt: selloHace(TTL) },
        OBJETIVO,
        AHORA,
        TTL,
      ),
    ).toBe(false);
  });

  it("un sello posterior a AHORA tampoco fuerza la consulta", () => {
    expect(
      ladder.previousSeasonConsultDue(
        {
          elo: null,
          previousSeason: OBJETIVO,
          previousSeasonCheckedAt: new Date(AHORA.getTime() + 60_000),
        },
        OBJETIVO,
        AHORA,
        TTL,
      ),
    ).toBe(false);
  });

  it("con TTL cero solo consulta si el sello es estrictamente anterior a AHORA", () => {
    expect(
      ladder.previousSeasonConsultDue(
        { elo: null, previousSeason: OBJETIVO, previousSeasonCheckedAt: AHORA },
        OBJETIVO,
        AHORA,
        0,
      ),
    ).toBe(false);
    expect(
      ladder.previousSeasonConsultDue(
        { elo: null, previousSeason: OBJETIVO, previousSeasonCheckedAt: selloHace(1) },
        OBJETIVO,
        AHORA,
        0,
      ),
    ).toBe(true);
  });
});

/**
 * Qué estado guarda un intento del paso de temporada anterior.
 *
 * El sello de intento se renueva siempre, aparezca o no el jugador en la
 * respuesta. Lo que no puede pasar es que una respuesta parcial transitoria
 * borre un `previousElo` bueno de la misma temporada objetivo; y tampoco que un
 * rating de otra temporada quede etiquetado con la temporada nueva.
 */
describe("nextPreviousSeasonState", () => {
  const ESTADO_DE_OTRA_TEMPORADA = { previousElo: 1_950, previousSeason: OBJETIVO - 1 };
  const ESTADO_DE_LA_MISMA = { previousElo: 2_056, previousSeason: OBJETIVO };

  it("si el jugador aparece, guarda su rating con la temporada objetivo", () => {
    expect(
      ladder.nextPreviousSeasonState(
        ESTADO_DE_OTRA_TEMPORADA,
        { rating: 2_100 },
        OBJETIVO,
        AHORA,
      ),
    ).toEqual({
      previousElo: 2_100,
      previousSeason: OBJETIVO,
      previousSeasonCheckedAt: AHORA,
    });
  });

  it("si aparece con rating null, guarda null (la temporada no tiene datos)", () => {
    expect(
      ladder.nextPreviousSeasonState(ESTADO_DE_LA_MISMA, { rating: null }, OBJETIVO, AHORA),
    ).toEqual({
      previousElo: null,
      previousSeason: OBJETIVO,
      previousSeasonCheckedAt: AHORA,
    });
  });

  it("si falta en la respuesta y lo guardado es de la misma temporada, conserva su elo", () => {
    expect(
      ladder.nextPreviousSeasonState(ESTADO_DE_LA_MISMA, undefined, OBJETIVO, AHORA),
    ).toEqual({
      previousElo: 2_056,
      previousSeason: OBJETIVO,
      previousSeasonCheckedAt: AHORA,
    });
  });

  it("si falta y lo guardado es de otra temporada, no etiqueta el elo viejo con la nueva", () => {
    expect(
      ladder.nextPreviousSeasonState(ESTADO_DE_OTRA_TEMPORADA, undefined, OBJETIVO, AHORA),
    ).toEqual({
      previousElo: null,
      previousSeason: OBJETIVO,
      previousSeasonCheckedAt: AHORA,
    });
  });

  it("si falta y nunca se había consultado, guarda null con el sello de intento", () => {
    expect(
      ladder.nextPreviousSeasonState(
        { previousElo: null, previousSeason: null },
        undefined,
        OBJETIVO,
        AHORA,
      ),
    ).toEqual({
      previousElo: null,
      previousSeason: OBJETIVO,
      previousSeasonCheckedAt: AHORA,
    });
  });

  it("si falta y lo guardado tiene temporada null pero un elo, lo limpia", () => {
    expect(
      ladder.nextPreviousSeasonState(
        { previousElo: 1_800, previousSeason: null },
        undefined,
        OBJETIVO,
        AHORA,
      ),
    ).toEqual({
      previousElo: null,
      previousSeason: OBJETIVO,
      previousSeasonCheckedAt: AHORA,
    });
  });
});
