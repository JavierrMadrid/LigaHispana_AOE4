import { describe, expect, it } from "vitest";

import type { ObjectiveLeadKind } from "@/generated/prisma/enums";
import {
  PUBLIC_CACHE_TTL_MS,
  comparePointHistory,
  earnedEventBonus,
  earnedObjectives,
  isCacheablePublicRead,
  objectiveLookup,
  participantFigures,
  participantObjective,
  presentParticipantObjectives,
  presentStandings,
  readPointHistoryFilters,
  readProfileIdFilter,
  resolvePlayerStreams,
  resolveStandingsVersion,
  splitStandingPoints,
  type ObjectiveKind,
  type ObjectiveOption,
  type ParticipantIdentity,
  type PlayerStreamSource,
  type PointHistoryRow,
  type StandingObjective,
  type StandingPoints,
  type StandingSource,
} from "@/lib/public";
import { DEFAULT_RULESET } from "@/lib/scoring";

/**
 * La decisión de qué versión de reglas publica la clasificación.
 *
 * `getStandings()` consulta primero la versión **activa** y, solo si sale vacía,
 * la **anterior más alta** que tenga filas: `PlayerScore` está particionada por
 * `ruleSetVersion` y cada recálculo escribe solo la activa, así que una preview
 * contra una base donde todavía no ha corrido el motor vería cero filas y la web
 * diría "0 participantes", que es falso.
 *
 * La decisión es una función pura y aquí se comprueban sus tres desenlaces sin
 * base de datos. Lo que **no** se puede probar aquí es la consulta en sí —cuál es
 * la "anterior más alta con filas" y que las filas publicadas sean todas de una
 * única versión—: eso es Prisma y sale en `npm run verify:sync`.
 */

/** Versión activa y anterior; los valores solo tienen que ser distintos y ordenados. */
const ACTIVA = 4;
const ANTERIOR = 3;

describe("resolveStandingsVersion", () => {
  it("caso A: la activa tiene filas, se publica tal cual y sin aviso", () => {
    expect(resolveStandingsVersion(ACTIVA, 8, ANTERIOR)).toEqual({
      ruleSetVersion: ACTIVA,
      pendingRuleSetVersion: null,
    });
  });

  it("caso A: con filas en la activa no importa que no haya ninguna anterior", () => {
    expect(resolveStandingsVersion(ACTIVA, 1, null)).toEqual({
      ruleSetVersion: ACTIVA,
      pendingRuleSetVersion: null,
    });
  });

  it("caso B: la activa está vacía y se publica la anterior, con la activa como pendiente", () => {
    expect(resolveStandingsVersion(ACTIVA, 0, ANTERIOR)).toEqual({
      ruleSetVersion: ANTERIOR,
      pendingRuleSetVersion: ACTIVA,
    });
  });

  it("caso C: sin filas en la activa ni en ninguna anterior, vacío y sin aviso", () => {
    expect(resolveStandingsVersion(ACTIVA, 0, null)).toEqual({
      ruleSetVersion: ACTIVA,
      pendingRuleSetVersion: null,
    });
  });

  it("nunca mezcla versiones: una sola fila en la activa gana a toda la anterior", () => {
    const decidido = resolveStandingsVersion(ACTIVA, 1, ANTERIOR);

    expect(decidido.ruleSetVersion).toBe(ACTIVA);
    expect(decidido.pendingRuleSetVersion).toBeNull();
  });

  it("el aviso de versión pendiente solo aparece cuando las filas no son de la activa", () => {
    const activa = resolveStandingsVersion(ACTIVA, 3, null);
    const respaldo = resolveStandingsVersion(ACTIVA, 0, ANTERIOR);
    const vacio = resolveStandingsVersion(ACTIVA, 0, null);

    expect(activa.pendingRuleSetVersion).toBeNull();
    expect(respaldo.pendingRuleSetVersion).toBe(ACTIVA);
    expect(respaldo.ruleSetVersion).not.toBe(ACTIVA);
    expect(vacio.pendingRuleSetVersion).toBeNull();
  });
});

/**
 * La resolución del canal canónico de directo de un jugador.
 *
 * Es lo que comparten `getStandings()` y `getLiveMatches()`: si estas dos pantallas
 * no resolvieran el canal igual, una misma persona podría salir con canal en la
 * clasificación y sin él en `/partidas`. La parte pura —de dónde sale cada canal y
 * con qué se queda— se comprueba aquí sin base de datos; que la consulta traiga las
 * columnas es Prisma y sale en `npm run verify:sync`.
 */

/** Un jugador sin ningún canal: la base sobre la que cada caso pone lo suyo. */
function jugador(overrides: Partial<PlayerStreamSource>): PlayerStreamSource {
  return {
    twitchChannel: null,
    twitchUrl: null,
    twitchIsLive: false,
    youtubeChannel: null,
    youtubeIsLive: false,
    kickChannel: null,
    kickIsLive: false,
    ...overrides,
  };
}

describe("resolvePlayerStreams", () => {
  it("un jugador sin canales no inventa ninguno", () => {
    expect(resolvePlayerStreams(jugador({}))).toEqual({
      twitchChannel: null,
      twitchIsLive: false,
      youtubeChannel: null,
      youtubeIsLive: false,
      kickChannel: null,
      kickIsLive: false,
    });
  });

  it("el canal del panel manda sobre el del perfil", () => {
    const streams = resolvePlayerStreams(
      jugador({ twitchChannel: "DelPanel", twitchUrl: "twitch.tv/del-perfil" }),
    );

    expect(streams.twitchChannel).toBe("delpanel");
  });

  it("sin canal de panel, se cae al `twitchUrl` del perfil, y vale tanto nombre como URL", () => {
    expect(resolvePlayerStreams(jugador({ twitchUrl: "twitch.tv/alfa" })).twitchChannel).toBe(
      "alfa",
    );
    expect(resolvePlayerStreams(jugador({ twitchUrl: "beta" })).twitchChannel).toBe("beta");
  });

  it("un canal de panel inválido no tapa el del perfil, porque son dos intentos", () => {
    // "a" no llega al mínimo de 3 del patrón, así que no es canal y se recurre al
    // `twitchUrl`, que sí lo es: rendirse con el primero dejaría sin enlace a quien
    // tiene los dos escritos.
    expect(
      resolvePlayerStreams(jugador({ twitchChannel: "a", twitchUrl: "twitch.tv/alfa" }))
        .twitchChannel,
    ).toBe("alfa");
  });

  it("si ninguno de los dos es un canal, Twitch sale `null`", () => {
    expect(
      resolvePlayerStreams(jugador({ twitchChannel: "", twitchUrl: "twitch.tv/x" })).twitchChannel,
    ).toBeNull();
    expect(resolvePlayerStreams(jugador({ twitchChannel: "a" })).twitchChannel).toBeNull();
  });

  it("YouTube y Kick no tienen respaldo, solo se normalizan", () => {
    const streams = resolvePlayerStreams(
      jugador({
        youtubeChannel: "YouTube.com/@Alfa",
        kickChannel: "kick.com/Beta",
      }),
    );

    expect(streams.youtubeChannel).toBe("alfa");
    expect(streams.kickChannel).toBe("beta");
  });

  it("un canal de YouTube vacío o legacy no es un canal", () => {
    expect(resolvePlayerStreams(jugador({ youtubeChannel: "  " })).youtubeChannel).toBeNull();
    expect(
      resolvePlayerStreams(jugador({ youtubeChannel: "https://youtube.com/c/alfa" }))
        .youtubeChannel,
    ).toBeNull();
  });

  it("los tres estados de directo pasan tal cual, sin tocarlos", () => {
    // `false` es también el estado degradado sin clave de API, así que el valor no
    // se interpreta aquí: solo se copia.
    const streams = resolvePlayerStreams(
      jugador({ twitchIsLive: true, youtubeIsLive: false, kickIsLive: true }),
    );

    expect(streams.twitchIsLive).toBe(true);
    expect(streams.youtubeIsLive).toBe(false);
    expect(streams.kickIsLive).toBe(true);
  });
});

/**
 * El reparto de `points` en las dos columnas de la clasificación.
 *
 * Todo punto de un jugador sale de sus objetivos —las victorias también, como el
 * objetivo `victorias`—, así que el reparto es el de la **forma de cobro**. De los
 * dos tipos de objetivo, el que se calcula en positivo es la **competición**, porque
 * su precio es fijo en el catálogo y el motor cobra exactamente ese precio; los
 * **logros** son el resto, porque `imparable` reparte puntos por día y `victorias`
 * por victorias y su precio de catálogo no es lo que se cobró. El reparto se
 * reconstruye desde el desglose guardado (`breakdown.objectives`) y el catálogo
 * activo, así que cualquiera de los dos puede venir de otra versión de las reglas.
 *
 * Aquí se comprueba la parte pura —`splitStandingPoints`, `earnedObjectives` y
 * `participantObjective`— sin base de datos. Lo que **no** se puede probar aquí es de
 * dónde salen esos datos (`PlayerScore`) ni que `presentStandings` los use: eso es
 * Prisma.
 */

/** Un objetivo del catálogo con lo que decide el reparto: su forma de cobro y sus puntos. */
function objetivo(id: string, kind: ObjectiveKind, points: number): StandingObjective {
  return {
    id,
    label: id,
    // El grupo y la métrica no entran en el reparto; van con valores válidos
    // para que el tipo cuadre.
    group: kind === "achievement" ? "hazanas" : "formato",
    kind,
    description: `${id}, en una frase`,
    metric: "victorias",
    points,
    count: 1,
  };
}

/** Suma de las dos columnas: es la identidad que tiene que cumplirse siempre. */
function suma(reparto: StandingPoints): number {
  return reparto.pointsByAchievements + reparto.pointsByCompetitions;
}

describe("splitStandingPoints", () => {
  /** Objetivos: 200 de una competición y 50 de un logro; el total de la fila es 250. */
  const catalogo = new Map<string, StandingObjective>([
    ["rey-1v1", objetivo("rey-1v1", "competition", 200)],
    ["loco-por-ganar", objetivo("loco-por-ganar", "achievement", 50)],
  ]);
  const TOTAL = 250;

  it("caso normal: reparte los objetivos por tipo y las dos columnas suman el total", () => {
    const reparto = splitStandingPoints(
      TOTAL,
      { objectives: { points: 250, earned: ["rey-1v1", "loco-por-ganar"] } },
      catalogo,
    );

    expect(reparto).toEqual({
      pointsByAchievements: 50,
      pointsByCompetitions: 200,
    });
    expect(suma(reparto)).toBe(TOTAL);
  });

  it("imparable por debajo del tope: el logro es el resto, no su precio de catálogo", () => {
    // `imparable` cobra 1 punto por día con tope de 14 y el catálogo solo publica el
    // tope. Esta fila cobró 5 días: sumando precios la columna de permanentes diría
    // 14 y se llevaría 9 puntos de la de temporales.
    const conImparable = new Map<string, StandingObjective>([
      ["imparable", objetivo("imparable", "achievement", 14)],
      ["rey-1v1", objetivo("rey-1v1", "competition", 200)],
    ]);

    const reparto = splitStandingPoints(
      205,
      { objectives: { points: 205, earned: ["imparable", "rey-1v1"] } },
      conImparable,
    );

    expect(reparto.pointsByAchievements).toBe(5);
    expect(reparto.pointsByCompetitions).toBe(200);
    expect(suma(reparto)).toBe(205);
  });

  it("el bono de eventos cae en permanentes y las dos columnas siguen sumando el total", () => {
    // Fila con 250 de objetivos (200 de competición) y 12 de bono de eventos: el
    // total es 262 y el bono no es una competición, así que se queda del lado de los
    // logros. El recorte de competiciones se hace contra los objetivos, no contra el
    // total, así que el bono no puede colarse en la columna temporal.
    const reparto = splitStandingPoints(
      262,
      {
        objectives: { points: 250, earned: ["rey-1v1", "loco-por-ganar"] },
        events: { points: 12, awards: { clasico: { points: 12, wins: 3, multiplier: 3 } } },
      },
      catalogo,
    );

    expect(reparto).toEqual({
      pointsByAchievements: 62,
      pointsByCompetitions: 200,
    });
    expect(suma(reparto)).toBe(262);
  });

  it("el sobrante del total que no es de competiciones cae en logros", () => {
    // Fila de un ruleset en el que `rey-1v1` valía 250 y ahora vale 200: la
    // competición se cobra a precio de catálogo y los 50 de diferencia no se pueden
    // atribuir a nada más, así que quedan del lado de los logros.
    const reparto = splitStandingPoints(
      TOTAL,
      { objectives: { points: 250, earned: ["rey-1v1"] } },
      catalogo,
    );

    expect(reparto.pointsByCompetitions).toBe(200);
    expect(reparto.pointsByAchievements).toBe(50);
    expect(suma(reparto)).toBe(TOTAL);
  });

  it("un objetivo repetido en el earned no suma dos veces", () => {
    const reparto = splitStandingPoints(
      TOTAL,
      { objectives: { points: 250, earned: ["rey-1v1", "rey-1v1", "loco-por-ganar"] } },
      catalogo,
    );

    expect(reparto.pointsByCompetitions).toBe(200);
    expect(reparto.pointsByAchievements).toBe(50);
    expect(suma(reparto)).toBe(TOTAL);
  });

  it("desglose ausente o mal formado: no hay competiciones y todo el total va a logros", () => {
    const rotos = [undefined, null, {}, { objectives: null }, { objectives: "lo que sea" }];

    for (const breakdown of rotos) {
      const reparto = splitStandingPoints(TOTAL, breakdown, catalogo);

      expect(reparto).toEqual({
        pointsByAchievements: TOTAL,
        pointsByCompetitions: 0,
      });
      expect(suma(reparto)).toBe(TOTAL);
    }
  });

  it("puntos de objetivos legibles con el earned ilegible: no hay nada que atribuir", () => {
    const reparto = splitStandingPoints(
      TOTAL,
      { objectives: { points: 250, earned: "rey-1v1" } },
      catalogo,
    );

    expect(reparto.pointsByCompetitions).toBe(0);
    expect(reparto.pointsByAchievements).toBe(TOTAL);
    expect(suma(reparto)).toBe(TOTAL);
  });

  it("competiciones a precio de catálogo por encima del total guardado: se recortan al total y la suma sigue cuadrando", () => {
    // Fila de una versión anterior del ruleset: guarda 20 puntos de objetivos
    // cuando la competición vale 200 con los precios de ahora.
    const reparto = splitStandingPoints(
      120,
      { objectives: { points: 20, earned: ["rey-1v1"] } },
      catalogo,
    );

    expect(reparto.pointsByCompetitions).toBe(20);
    expect(reparto.pointsByAchievements).toBe(100);
    expect(suma(reparto)).toBe(120);
  });

  it("con `awards`, la competición se cobra por lo que se cobró y no por el precio de ahora", () => {
    // Fila escrita cuando `rey-1v1` valía 250: el catálogo ya dice 200, pero lo
    // cobrado fue 250 y el desglose lo trae.
    const reparto = splitStandingPoints(
      265,
      {
        objectives: {
          points: 265,
          earned: ["rey-1v1", "loco-por-ganar"],
          awards: { "rey-1v1": { points: 250, count: 1 }, "loco-por-ganar": { points: 15, count: 1 } },
        },
      },
      catalogo,
    );

    expect(reparto.pointsByCompetitions).toBe(250);
    expect(reparto.pointsByAchievements).toBe(15);
    expect(suma(reparto)).toBe(265);
  });

  it("ids desconocidos en el earned: no se atribuyen a competiciones y quedan del lado de los logros", () => {
    const reparto = splitStandingPoints(
      TOTAL,
      { objectives: { points: 150, earned: ["loco-por-ganar", "objetivo-que-ya-no-existe"] } },
      catalogo,
    );

    expect(reparto.pointsByCompetitions).toBe(0);
    expect(reparto.pointsByAchievements).toBe(TOTAL);
    expect(suma(reparto)).toBe(TOTAL);
  });

  it("sin objetivos poseídos: el total entero va a la columna de logros", () => {
    const reparto = splitStandingPoints(TOTAL, { objectives: { points: 0, earned: [] } }, catalogo);

    expect(reparto).toEqual({
      pointsByAchievements: TOTAL,
      pointsByCompetitions: 0,
    });
    expect(suma(reparto)).toBe(TOTAL);
  });
});

/**
 * Los objetivos que publica una fila de la clasificación, con **lo que cobró**.
 *
 * El importe y las repeticiones salen de `awards`; sin él, del precio del catálogo y
 * una repetición. Es lo que hace que una fila con tres días de `imparable` publique
 * 3 puntos (`3 x Imparable`) y no el tope de 14.
 */
describe("earnedObjectives", () => {
  const catalogo = new Map<string, StandingObjective>([
    ["rey-1v1", objetivo("rey-1v1", "competition", 200)],
    ["imparable", objetivo("imparable", "achievement", 14)],
  ]);

  it("lee el importe real y las repeticiones del desglose nuevo", () => {
    const publicados = earnedObjectives(
      {
        objectives: {
          points: 203,
          earned: ["imparable", "rey-1v1"],
          awards: { imparable: { points: 3, count: 3 }, "rey-1v1": { points: 200, count: 1 } },
        },
      },
      catalogo,
    );

    expect(publicados).toEqual([
      { ...catalogo.get("rey-1v1"), points: 200, count: 1 },
      { ...catalogo.get("imparable"), points: 3, count: 3 },
    ]);
  });

  it("una fila legada sin `awards` cae al precio de catálogo y a una repetición", () => {
    const publicados = earnedObjectives(
      { objectives: { points: 14, earned: ["imparable"] } },
      catalogo,
    );

    expect(publicados).toEqual([catalogo.get("imparable")]);
  });

  it("respeta el orden del catálogo aunque el earned venga en otro", () => {
    const publicados = earnedObjectives(
      { objectives: { points: 214, earned: ["imparable", "rey-1v1"] } },
      catalogo,
    );

    expect(publicados.map((item) => item.id)).toEqual(["rey-1v1", "imparable"]);
  });

  it("un desglose ilegible no publica ningún objetivo", () => {
    expect(earnedObjectives(null, catalogo)).toEqual([]);
    expect(earnedObjectives({ objectives: { points: 10, earned: 7 } }, catalogo)).toEqual([]);
  });
});

/**
 * El bono de los eventos puntuales, leído de `breakdown.events`.
 *
 * Se publica como bloque aparte del de objetivos porque `victorias` sigue
 * mostrando solo su punto base: el total de la fila es objetivos más bono. Aquí
 * se comprueba la parte pura —el parser y las dos proyecciones que lo rellenan—
 * sin base de datos.
 */

/** Una configuración mínima de eventos, con solo lo que lee el parser. */
const EVENTO_X3 = { id: "copa-x3", name: "Copa x3" };

/** El ejemplo del desglose: 3 victorias en x3 = 6 base y 12 de bono; total 742. */
const DESGLOSE_CON_BONO = {
  objectives: {
    points: 730,
    earned: ["victorias"],
    awards: { victorias: { points: 6, count: 3 } },
  },
  events: {
    points: 12,
    awards: { "copa-x3": { wins: 3, points: 12, multiplier: 3 } },
  },
};

describe("earnedEventBonus", () => {
  it("lee el bono válido, resuelve el nombre y conserva el multiplicador y las victorias", () => {
    expect(earnedEventBonus(DESGLOSE_CON_BONO, [EVENTO_X3])).toEqual({
      total: 12,
      awards: [
        {
          eventId: "copa-x3",
          name: "Copa x3",
          wins: 3,
          points: 12,
          multiplier: 3,
        },
      ],
    });
  });

  it("ordena por el calendario de eventos y deja los retirados al final con respaldo en español", () => {
    const configurados = [
      { id: "primero", name: "Primero" },
      { id: "segundo", name: "Segundo" },
    ];

    const bono = earnedEventBonus(
      {
        events: {
          points: 30,
          awards: {
            segundo: { wins: 1, points: 10, multiplier: 2 },
            retirado: { wins: 1, points: 6, multiplier: 4 },
            primero: { wins: 2, points: 14, multiplier: 2 },
          },
        },
      },
      configurados,
    );

    expect(bono.total).toBe(30);
    expect(bono.awards.map((award) => award.eventId)).toEqual(["primero", "segundo", "retirado"]);
    expect(bono.awards[2]).toEqual({
      eventId: "retirado",
      name: "Evento x4",
      wins: 1,
      points: 6,
      multiplier: 4,
    });
  });

  it("tolera un events ausente o mal formado como total 0 y lista vacía", () => {
    const rotos = [
      undefined,
      null,
      {},
      { objectives: { points: 10 } },
      { events: null },
      { events: "lo que sea" },
      { events: { points: "12", awards: {} } },
      { events: { points: 12, awards: [] } },
      { events: { points: -1, awards: {} } },
    ];

    for (const breakdown of rotos) {
      expect(earnedEventBonus(breakdown, [EVENTO_X3])).toEqual({ total: 0, awards: [] });
    }
  });

  it("descarta premios con campos inservibles sin tumbar los válidos ni el total", () => {
    const bono = earnedEventBonus(
      {
        events: {
          points: 12,
          awards: {
            "copa-x3": { wins: 3, points: 12, multiplier: 3 },
            roto: null,
            "sin-victorias": { points: 4, multiplier: 2 },
            "multiplicador-invalido": { wins: 1, points: 2, multiplier: 1 },
          },
        },
      },
      [EVENTO_X3],
    );

    expect(bono).toEqual({
      total: 12,
      awards: [
        {
          eventId: "copa-x3",
          name: "Copa x3",
          wins: 3,
          points: 12,
          multiplier: 3,
        },
      ],
    });
  });
});

/**
 * Una fila sintética de `PlayerScore` para probar la proyección de la clasificación.
 *
 * `player` cambia solo las columnas de la ficha que mira cada test; el resto se
 * queda en el jugador sin clasificar de siempre (`elo: null`, sin rango), que es el
 * caso de partida. Las dos columnas de la temporada ranked anterior van a `null`
 * por defecto porque eso es lo que lee la web de casi todas las filas: el worker
 * todavía no ha pasado por ese jugador.
 */
function standingSource(
  breakdown: unknown,
  total: number,
  player: Partial<StandingSource["player"]> = {},
): StandingSource {
  return {
    rank: 1,
    total,
    wins: 3,
    matches: 5,
    streak: 3,
    breakdown: breakdown as StandingSource["breakdown"],
    player: {
      id: "jugador-7",
      profileId: 7,
      name: "Siete",
      aoe4WorldName: null,
      country: null,
      twitchChannel: null,
      twitchUrl: null,
      twitchIsLive: false,
      youtubeChannel: null,
      youtubeIsLive: false,
      kickChannel: null,
      kickIsLive: false,
      elo: null,
      previousElo: null,
      previousSeason: null,
      rankLevel: null,
      avatarUrl: null,
      ...player,
    },
  };
}

describe("presentStandings: bono de eventos", () => {
  it("rellena eventBonus y mantiene victorias en su punto base y las columnas cuadrando con el total", () => {
    const [row] = presentStandings(
      [standingSource(DESGLOSE_CON_BONO, 742)],
      DEFAULT_RULESET,
      new Set(),
      new Map(),
      [EVENTO_X3],
    );

    expect(row.points).toBe(742);
    expect(row.eventBonus).toEqual({
      total: 12,
      awards: [
        {
          eventId: "copa-x3",
          name: "Copa x3",
          wins: 3,
          points: 12,
          multiplier: 3,
        },
      ],
    });
    expect(row.objectives.find((objective) => objective.id === "victorias")).toMatchObject({
      points: 6,
      count: 3,
    });
    expect(row.pointsByAchievements + row.pointsByCompetitions).toBe(row.points);

    const directo = splitStandingPoints(742, DESGLOSE_CON_BONO, objectiveLookup(DEFAULT_RULESET));

    expect(directo.pointsByAchievements).toBe(row.pointsByAchievements);
    expect(directo.pointsByCompetitions).toBe(row.pointsByCompetitions);
    expect(DESGLOSE_CON_BONO.objectives.points + row.eventBonus.total).toBe(row.points);
  });

  it("sin bono publicado o sin eventos configurados, eventBonus es cero y vacío", () => {
    const [row] = presentStandings(
      [
        standingSource(
          { objectives: { points: 730, earned: ["victorias"] } },
          730,
        ),
      ],
      DEFAULT_RULESET,
      new Set(),
      new Map(),
    );

    expect(row.points).toBe(730);
    expect(row.eventBonus).toEqual({ total: 0, awards: [] });
  });
});

/**
 * El elo de la temporada ranked anterior en la fila publicada (issue #297).
 *
 * La clasificación de la portada pinta el elo de la temporada anterior cuando el
 * jugador todavía no tiene elo de la actual, así que las dos columnas
 * (`Player.previousElo` y `Player.previousSeason`) tienen que llegar a la fila
 * publicada. Aquí se comprueba la parte pura —la proyección de
 * `presentStandings()`—, y es un passthrough como `elo` y `rankLevel`: esta capa
 * **no** decide cuándo se pinta el valor, solo lo publica, así que con elo actual
 * y sin él los dos campos salen igual.
 *
 * Lo que **no** se puede probar aquí es que la consulta pida las columnas
 * (`STANDING_SELECT` no se exporta y no hay base de datos en un test puro) ni que
 * `Player.previousSeasonCheckedAt` —estado interno del worker, que gobierna el
 * reintento— se quede fuera de la lectura: lo único comprobable en esta capa es
 * que no se publique en la fila de salida.
 */
describe("presentStandings: elo de la temporada anterior", () => {
  /** El caso de la issue: sin elo de la temporada actual y con el de la anterior. */
  const SIN_ELO_ACTUAL = { elo: null, previousElo: 2056, previousSeason: 14 };

  it("proyecta `previousElo` y `previousSeason` cuando el jugador no tiene elo actual", () => {
    const [row] = presentStandings(
      [standingSource({ objectives: { points: 0, earned: [] } }, 0, SIN_ELO_ACTUAL)],
      DEFAULT_RULESET,
      new Set(),
      new Map(),
    );

    expect(row.elo).toBeNull();
    expect(row.previousElo).toBe(2056);
    expect(row.previousSeason).toBe(14);
  });

  it("con elo actual los dos campos se proyectan igual: si se pintan o no lo decide la UI", () => {
    const [row] = presentStandings(
      [
        standingSource({ objectives: { points: 0, earned: [] } }, 0, {
          elo: 1180,
          previousElo: 2056,
          previousSeason: 14,
        }),
      ],
      DEFAULT_RULESET,
      new Set(),
      new Map(),
    );

    expect(row.elo).toBe(1180);
    expect(row.previousElo).toBe(2056);
    expect(row.previousSeason).toBe(14);
  });

  it("sin datos de la temporada anterior publica `null` en los dos campos, no `undefined`", () => {
    // Un jugador por el que el worker todavía no ha pasado: la UI tiene que poder
    // distinguir "no hay dato" (`null`) de un campo que se ha quedado sin copiar.
    const [row] = presentStandings(
      [standingSource({ objectives: { points: 0, earned: [] } }, 70)],
      DEFAULT_RULESET,
      new Set(),
      new Map(),
    );

    expect(row.previousElo).toBeNull();
    expect(row.previousSeason).toBeNull();
  });

  it("los dos campos van por su lado: una temporada sin elo no inventa el elo", () => {
    const [row] = presentStandings(
      [
        standingSource({ objectives: { points: 0, earned: [] } }, 70, {
          previousElo: null,
          previousSeason: 14,
        }),
      ],
      DEFAULT_RULESET,
      new Set(),
      new Map(),
    );

    expect(row.previousElo).toBeNull();
    expect(row.previousSeason).toBe(14);
  });

  it("no publica `previousSeasonCheckedAt`: es estado interno del worker, no de la vista", () => {
    const [row] = presentStandings(
      [standingSource({ objectives: { points: 0, earned: [] } }, 0, SIN_ELO_ACTUAL)],
      DEFAULT_RULESET,
      new Set(),
      new Map(),
    );

    expect(row).not.toHaveProperty("previousSeasonCheckedAt");
  });
});

/** Una identidad mínima para probar la proyección de la ficha del participante. */
const IDENTIDAD: ParticipantIdentity = {
  profileId: 7,
  name: "Siete",
  avatarUrl: null,
  profileUrl: "https://aoe4world.com/players/7",
  division: null,
  rankLevel: null,
};

/** Una opción de logro ya cobrada por el jugador 7, con lo que cobró. */
function opcionCobrada(id: string, points: number, count = 1): ObjectiveOption {
  return {
    id,
    group: "hazanas",
    kind: "achievement",
    label: id,
    description: `${id}, en una frase`,
    metric: "victorias",
    points,
    parent: null,
    holder: null,
    ranking: [],
    beneficiaries: [
      {
        profileId: 7,
        name: "Siete",
        avatarUrl: null,
        profileUrl: null,
        points,
        count,
      },
    ],
    target: null,
  };
}

describe("presentParticipantObjectives: bono de eventos", () => {
  it("rellena eventBonus y deja que objetivos cobrados más bono cuadren con el total de la clasificación", () => {
    const eventBonus = earnedEventBonus(DESGLOSE_CON_BONO, [EVENTO_X3]);
    const data = presentParticipantObjectives(
      IDENTIDAD,
      {
        mapPool: ["Dry Arabia"],
        options: [
          opcionCobrada("victorias", 6, 3),
          opcionCobrada("objetivo-extra", 724),
        ],
      },
      eventBonus,
    );

    expect(data.eventBonus).toEqual(eventBonus);
    expect(data.options.find((option) => option.id === "victorias")).toMatchObject({
      points: 6,
      count: 3,
      achieved: true,
    });

    const objetivosCobrados = data.options
      .filter((option) => option.achieved)
      .reduce((sum, option) => sum + option.points, 0);

    expect(objetivosCobrados).toBe(DESGLOSE_CON_BONO.objectives.points);
    expect(objetivosCobrados + data.eventBonus.total).toBe(742);
  });

  it("sin bono, eventBonus es cero y lista vacía", () => {
    const data = presentParticipantObjectives(IDENTIDAD, { mapPool: [], options: [] });

    expect(data.eventBonus).toEqual({ total: 0, awards: [] });
  });

  it("Puntos totales suma el maestro parcial y no el precio de lo que aún no se cobra", () => {
    const eventBonus = earnedEventBonus(DESGLOSE_CON_BONO, [EVENTO_X3]);
    const maestro = (
      id: string,
      value: number,
      beneficiario: { points: number; count: number } | null,
    ): ObjectiveOption => ({
      id,
      group: "civilizacion",
      kind: "achievement",
      label: id,
      description: "1 punto por victoria hasta 5",
      metric: "victorias",
      points: 5,
      pointsPerUnit: 1,
      parent: "maestro",
      holder: null,
      ranking:
        value === 0
          ? []
          : [
              {
                profileId: 7,
                name: "Siete",
                avatarUrl: null,
                profileUrl: null,
                value,
                matches: value + 2,
                eligible: true,
              },
            ],
      beneficiaries:
        beneficiario === null
          ? []
          : [
              {
                profileId: 7,
                name: "Siete",
                avatarUrl: null,
                profileUrl: null,
                points: beneficiario.points,
                count: beneficiario.count,
              },
            ],
      target: { unit: "victorias", value: 5 },
    });
    const data = presentParticipantObjectives(
      IDENTIDAD,
      {
        mapPool: [],
        options: [
          opcionCobrada("victorias", 6, 3),
          maestro("maestro-french", 2, { points: 2, count: 2 }),
          maestro("maestro-german", 0, null),
        ],
      },
      eventBonus,
    );
    const figures = participantFigures(data.options, data.eventBonus);
    const cobrado = data.options.reduce((total, option) => total + option.earnedPoints, 0);

    expect(data.options.find((option) => option.id === "maestro-french")).toMatchObject({
      achieved: false,
      points: 2,
      earnedPoints: 2,
    });
    expect(data.options.find((option) => option.id === "maestro-german")).toMatchObject({
      achieved: false,
      points: 1,
      earnedPoints: 0,
    });
    expect(cobrado).toBe(8);
    expect(figures.points).toBe(cobrado + data.eventBonus.total);
    expect(figures.points).toBe(20);
  });
});

/**
 * La proyección del ranking de un objetivo sobre un participante.
 *
 * `points` y `count` tienen que ser **lo que cobra ese jugador**, no el precio de la
 * tarjeta: en un logro repetible (`victorias`) el importe es `pointsPerWin × victorias`
 * y en `por-tierra-y-agua` el avance por mapa viaja masticado en `mapGaps`.
 */
describe("participantObjective", () => {
  /** Una opción mínima: solo lo que lee la proyección. */
  function opcion(overrides: Partial<ObjectiveOption> = {}): ObjectiveOption {
    return {
      id: "victorias",
      group: "actividad",
      kind: "achievement",
      label: "Victorias",
      description: "Cada victoria paga los puntos de la regla activa.",
      metric: "victorias",
      points: 2,
      parent: null,
      holder: null,
      ranking: [],
      beneficiaries: [],
      target: null,
      ...overrides,
    };
  }

  it("un logro repetible publica lo cobrado y las repeticiones del beneficiario", () => {
    const proyectado = participantObjective(
      opcion({
        ranking: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            value: 12,
            matches: 20,
            eligible: true,
          },
        ],
        beneficiaries: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            points: 24,
            count: 12,
          },
        ],
      }),
      7,
    );

    expect(proyectado.points).toBe(24);
    expect(proyectado.count).toBe(12);
    expect(proyectado.achieved).toBe(true);
    expect(proyectado.value).toBe(12);
  });

  it("en un objetivo que cobra por unidad, cobrar no es haberlo conseguido", () => {
    const base = {
      id: "maestro-french",
      group: "civilizacion" as const,
      metric: "victorias" as const,
      points: 5,
      pointsPerUnit: 1,
      parent: "maestro",
      target: { unit: "victorias" as const, value: 5 },
    };

    const sinCobrar = participantObjective(opcion({ ...base }), 7);

    // Sin victorias publica el precio de **cada** unidad, no el máximo de la tarjeta.
    expect(sinCobrar.points).toBe(1);
    expect(sinCobrar.pointsPerUnit).toBe(1);
    expect(sinCobrar.achieved).toBe(false);
    expect(sinCobrar.count).toBe(1);

    const parcial = participantObjective(
      opcion({
        ...base,
        ranking: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            value: 2,
            matches: 4,
            eligible: true,
          },
        ],
        beneficiaries: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            points: 2,
            count: 2,
          },
        ],
      }),
      7,
    );

    expect(parcial.achieved).toBe(false);
    expect(parcial.points).toBe(2);
    expect(parcial.pointsPerUnit).toBe(1);
    expect(parcial.count).toBe(2);

    const completo = participantObjective(
      opcion({
        ...base,
        ranking: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            value: 5,
            matches: 7,
            eligible: true,
          },
        ],
        beneficiaries: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            points: 5,
            count: 5,
          },
        ],
      }),
      7,
    );

    expect(completo.achieved).toBe(true);
    expect(completo.points).toBe(5);
    expect(completo.pointsPerUnit).toBe(1);
  });

  it("en una competición solo hay puntos cobrados si el jugador la posee", () => {
    const holder = {
      profileId: 7,
      name: "Siete",
      avatarUrl: null,
      profileUrl: null,
      value: 12,
      matches: 20,
      eligible: true,
    };
    const base = {
      id: "rey-1v1",
      group: "formato" as const,
      kind: "competition" as const,
      metric: "victorias" as const,
      points: 90,
      target: null,
    };

    const poseida = participantObjective(
      opcion({ ...base, holder, ranking: [holder] }),
      7,
    );
    expect(poseida.achieved).toBe(true);
    expect(poseida.points).toBe(90);
    expect(poseida.earnedPoints).toBe(90);

    const ajena = participantObjective(
      opcion({
        ...base,
        holder: { ...holder, profileId: 8, name: "Ocho" },
        ranking: [{ ...holder, profileId: 8, name: "Ocho" }],
      }),
      7,
    );
    expect(ajena.achieved).toBe(false);
    expect(ajena.points).toBe(90);
    expect(ajena.earnedPoints).toBe(0);
  });

  it("un objetivo normal no publica `pointsPerUnit`", () => {
    const proyectado = participantObjective(
      opcion({
        ranking: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            value: 2,
            matches: 4,
            eligible: true,
          },
        ],
        beneficiaries: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            points: 4,
            count: 2,
          },
        ],
      }),
      7,
    );

    expect(proyectado).not.toHaveProperty("pointsPerUnit");
  });

  it("sin cobrarlo publica el precio del objetivo y una repetición", () => {
    const proyectado = participantObjective(opcion(), 7);

    expect(proyectado.points).toBe(2);
    expect(proyectado.count).toBe(1);
    expect(proyectado.achieved).toBe(false);
    expect(proyectado.value).toBe(0);
  });

  it("el avance por mapa de `por-tierra-y-agua` sale del contendiente", () => {
    const mapGaps = [
      { map: "Gorge", missing: 1 },
      { map: "Dry Arabia", missing: 3 },
    ];
    const proyectado = participantObjective(
      opcion({
        id: "por-tierra-y-agua",
        metric: "mapas",
        target: { unit: "mapas", value: 2 },
        ranking: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            value: 1,
            matches: 4,
            eligible: false,
            mapGaps,
          },
        ],
      }),
      7,
    );

    expect(proyectado.mapGaps).toEqual(mapGaps);
  });

  it("en el resto de objetivos no hay mapas que publicar", () => {
    const proyectado = participantObjective(
      opcion({
        kind: "competition",
        ranking: [
          {
            profileId: 7,
            name: "Siete",
            avatarUrl: null,
            profileUrl: null,
            value: 9,
            matches: 9,
            eligible: true,
          },
        ],
      }),
      7,
    );

    expect(proyectado.mapGaps).toBeNull();
  });
});

/**
 * El historial público de ganancias de puntos.
 *
 * Lo que se comprueba aquí es lo puro: los filtros de la URL y el orden del feed mezclado,
 * que es de lo que depende que dos páginas consecutivas no repitan ni pierdan filas. Que las
 * consultas traigan cada clase ya ordenada como el comparador, y que el `where` deje fuera
 * lo que no es una ganancia, es Prisma y sale en `npm run verify:sync`.
 */

/** Una victoria del feed, con lo mínimo que necesita el comparador. */
function victoria({
  gameId,
  profileId = 7,
  fecha = T1,
  points = 2,
  revertedAt = null,
}: {
  gameId: string;
  profileId?: number;
  fecha?: string;
  points?: number;
  revertedAt?: Date | null;
}): PointHistoryRow {
  return {
    id: `match:${gameId}:${profileId}`,
    startedAt: new Date(fecha),
    playerName: `Jugador ${profileId}`,
    playerProfileId: profileId,
    points,
    objective: null,
    gameId,
    opponentName: null,
    mode: "rm_solo",
    leaderboard: "rm_solo",
    map: null,
    teamSize: "1vs1",
    revertedAt,
  };
}

/** Un objetivo cumplido del feed, con lo mínimo que necesita el comparador. */
function hito({
  objetivo,
  profileId = 7,
  fecha = T1,
}: {
  objetivo: string;
  profileId?: number;
  fecha?: string;
}): PointHistoryRow {
  return {
    id: `objective:${objetivo}:${profileId}`,
    startedAt: new Date(fecha),
    playerName: `Jugador ${profileId}`,
    playerProfileId: profileId,
    points: 40,
    objective: {
      id: objetivo,
      label: objetivo,
      group: "actividad",
      metric: "partidas",
      points: 40,
      count: 1,
      // Un logro no se posee.
      lead: null,
    },
    gameId: null,
    opponentName: null,
    mode: null,
    leaderboard: null,
    map: null,
    teamSize: null,
    revertedAt: null,
  };
}

/** Un cambio de poseedor del feed: la `GAINED` o la `LOST` de una competición. */
function liderazgo({
  objetivo,
  lead,
  profileId = 7,
  fecha = T1,
  points = 240,
}: {
  objetivo: string;
  lead: ObjectiveLeadKind;
  profileId?: number;
  fecha?: string;
  points?: number;
}): PointHistoryRow {
  return {
    id: `lead:${objetivo}:${lead}:${profileId}:${new Date(fecha).getTime()}`,
    startedAt: new Date(fecha),
    playerName: `Jugador ${profileId}`,
    playerProfileId: profileId,
    points,
    objective: {
      id: objetivo,
      label: objetivo,
      group: "formato",
      metric: "victorias",
      points,
      count: 1,
      lead,
    },
    gameId: null,
    opponentName: null,
    mode: null,
    leaderboard: null,
    map: null,
    teamSize: null,
    revertedAt: null,
  };
}

const T1 = "2026-09-01T10:00:00.000Z";
const T2 = "2026-09-02T10:00:00.000Z";

describe("comparePointHistory", () => {
  it("ordena de lo más reciente a lo más antiguo", () => {
    expect(comparePointHistory(victoria({ gameId: "1", fecha: T2 }), victoria({ gameId: "2" }))).toBeLessThan(0);
    expect(comparePointHistory(victoria({ gameId: "1" }), victoria({ gameId: "2", fecha: T2 }))).toBeGreaterThan(0);
  });

  it("a igual instante, la victoria va antes que el objetivo", () => {
    expect(comparePointHistory(victoria({ gameId: "1" }), hito({ objetivo: "imparable" }))).toBeLessThan(0);
    expect(comparePointHistory(hito({ objetivo: "imparable" }), victoria({ gameId: "1" }))).toBeGreaterThan(0);
  });

  it("a igual instante, la victoria va antes que un cambio de poseedor", () => {
    expect(
      comparePointHistory(victoria({ gameId: "1" }), liderazgo({ objetivo: "rey-1v1", lead: "GAINED" })),
    ).toBeLessThan(0);
  });

  it("dos victorias del mismo instante desempatan por `gameId`", () => {
    expect(comparePointHistory(victoria({ gameId: "9000002" }), victoria({ gameId: "9000001" }))).toBeLessThan(0);
  });

  it("la misma partida para dos jugadores desempata por `profileId`", () => {
    // El caso que obliga al desempate a mirar al jugador: un 2v2 con dos participantes de la
    // liga deja dos filas del mismo `gameId` y el mismo instante.
    expect(
      comparePointHistory(
        victoria({ gameId: "9000001", profileId: 8 }),
        victoria({ gameId: "9000001", profileId: 7 }),
      ),
    ).toBeLessThan(0);
  });

  it("dos beneficiarios del mismo objetivo desempatan por `profileId`", () => {
    // El día del cierre del torneo todos los eventos comparten instante: es el caso real.
    expect(
      comparePointHistory(
        hito({ objetivo: "imparable", profileId: 8 }),
        hito({ objetivo: "imparable", profileId: 7 }),
      ),
    ).toBeLessThan(0);
  });

  it("las dos filas de un cambio salen con la ganancia delante", () => {
    // Las dos comparten objetivo e instante y solo las separa el `lead`: es el desempate que
    // impide que una página repita una y pierda la otra.
    const ganancia = liderazgo({ objetivo: "rey-1v1", lead: "GAINED", profileId: 7 });
    const perdida = liderazgo({ objetivo: "rey-1v1", lead: "LOST", profileId: 8 });

    expect(comparePointHistory(ganancia, perdida)).toBeLessThan(0);
    expect(comparePointHistory(perdida, ganancia)).toBeGreaterThan(0);
  });

  it("el orden de las dos filas de un cambio no depende del jugador, sino del signo", () => {
    // Aunque el que gana tenga un `profileId` mayor que el que pierde, la ganancia va delante.
    const ganancia = liderazgo({ objetivo: "rey-1v1", lead: "GAINED", profileId: 9 });
    const perdida = liderazgo({ objetivo: "rey-1v1", lead: "LOST", profileId: 1 });

    expect(comparePointHistory(ganancia, perdida)).toBeLessThan(0);
  });

  it("es un orden total: ninguna pareja de filas distintas empata", () => {
    const filas = [
      victoria({ gameId: "9000001" }),
      victoria({ gameId: "9000001", profileId: 8 }),
      victoria({ gameId: "9000002" }),
      victoria({ gameId: "9000002", fecha: T2 }),
      hito({ objetivo: "imparable" }),
      hito({ objetivo: "imparable", profileId: 8 }),
      hito({ objetivo: "victorias", fecha: T2 }),
      liderazgo({ objetivo: "rey-1v1", lead: "GAINED", profileId: 7 }),
      liderazgo({ objetivo: "rey-1v1", lead: "LOST", profileId: 8 }),
      liderazgo({ objetivo: "rey-2v2", lead: "GAINED", fecha: T2 }),
    ];

    for (const a of filas) {
      for (const b of filas) {
        if (a.id === b.id) {
          continue;
        }

        expect(comparePointHistory(a, b)).not.toBe(0);
        expect(comparePointHistory(a, b)).toBe(-comparePointHistory(b, a));
      }
    }
  });

  it("la marca de revert no cambia el sitio de la fila: solo dice que no cuenta", () => {
    const revertida = victoria({ gameId: "9000002", points: 0, revertedAt: new Date(T2) });

    expect(comparePointHistory(revertida, victoria({ gameId: "9000001" }))).toBeLessThan(0);
  });
});

describe("readProfileIdFilter", () => {
  it("admite un `profileId` de AoE4World", () => {
    expect(readProfileIdFilter("21050396")).toBe(21050396);
    expect(readProfileIdFilter(" 21050396 ")).toBe(21050396);
    expect(readProfileIdFilter(["21050396", "7"])).toBe(21050396);
  });

  it("lo que no es un perfil es ausencia de filtro, no un filtro sin resultados", () => {
    expect(readProfileIdFilter("noSoyUnNumero")).toBeNull();
    expect(readProfileIdFilter("12.5")).toBeNull();
    expect(readProfileIdFilter("-5")).toBeNull();
    expect(readProfileIdFilter("0")).toBeNull();
    expect(readProfileIdFilter("021050396")).toBeNull();
    expect(readProfileIdFilter("")).toBeNull();
    expect(readProfileIdFilter(undefined)).toBeNull();
  });
});

describe("readPointHistoryFilters", () => {
  it("sin parámetros no hay ningún filtro", () => {
    expect(readPointHistoryFilters({})).toEqual({ profileId: null, rango: {} });
  });

  it("el jugador y las fechas se combinan, con los mismos bordes que el panel", () => {
    const filtros = readPointHistoryFilters({
      jugador: "21050396",
      from: "2026-09-01",
      to: "2026-09-30",
    });

    expect(filtros.profileId).toBe(21050396);
    expect(filtros.rango.gte?.toISOString()).toBe("2026-09-01T00:00:00.000Z");
    expect(filtros.rango.lt?.toISOString()).toBe("2026-10-01T00:00:00.000Z");
  });

  it("un jugador que no se entiende se comporta como si no se hubiera filtrado", () => {
    const filtros = readPointHistoryFilters({ jugador: "inventado", from: "2026-09-01" });

    expect(filtros.profileId).toBeNull();
    expect(filtros.rango.gte?.toISOString()).toBe("2026-09-01T00:00:00.000Z");
  });
});

/**
 * Qué se guarda en la caché de 30 s del Worker.
 *
 * La regla es una sola y es pura: se cachea lo que se ha podido leer. Un
 * `degraded` es una caída de la base, y guardarlo alargaría el aviso de error 30 s
 * después de que la base ya esté bien. La ventana se publica como constante para
 * que la documentación y la prueba no puedan contar cosas distintas.
 */
describe("isCacheablePublicRead", () => {
  it("cachea la lectura buena y no el fallo", () => {
    expect(isCacheablePublicRead({ status: "ok", data: [] })).toBe(true);
    expect(isCacheablePublicRead({ status: "ok", data: null })).toBe(true);
    expect(isCacheablePublicRead({ status: "degraded", data: null })).toBe(false);
  });

  it("la ventana de la caché pública son 30 s, por debajo del sync", () => {
    expect(PUBLIC_CACHE_TTL_MS).toBe(30_000);
  });
});

describe("objectiveLookup: puntos y descripción efectivos", () => {
  const ventana7Dias = {
    from: "2026-12-14T17:00:00.000Z",
    to: "2026-12-21T17:00:00.000Z",
  };

  it("imparable lleva el tope de días de la ventana, no el 14 del respaldo", () => {
    const ruleset = { ...DEFAULT_RULESET, window: ventana7Dias };
    const imparable = objectiveLookup(ruleset).get("imparable");

    expect(imparable?.points).toBe(7);
    expect(imparable?.description).toContain("hasta 7.");
  });

  it("ignora un override guardado de imparable", () => {
    const ruleset = {
      ...DEFAULT_RULESET,
      window: ventana7Dias,
      objectives: { ...DEFAULT_RULESET.objectives, imparable: 99 },
    };
    const imparable = objectiveLookup(ruleset).get("imparable");

    expect(imparable?.points).toBe(7);
    expect(imparable?.description).toContain("hasta 7.");
  });
});
