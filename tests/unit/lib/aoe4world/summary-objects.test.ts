import { describe, expect, it } from "vitest";

import { mockGameSummaryPayload } from "@/lib/aoe4world/mock/summary";
import {
  COMBAT_UNIT_PBGIDS,
  FISHING_BOAT_PBGIDS,
  KEEP_PBGIDS,
  MONASTERY_UNIT_PBGIDS,
  OBJECT_FACTS_VERSION,
  TOWN_CENTER_PBGIDS,
  WALL_PBGIDS,
  parseGameSummaryObjectFacts,
  readObjectFacts,
  type ObjectFacts,
} from "@/lib/aoe4world/summary-objects";

/**
 * Los hechos del summary que leen las desventajas de objeto (issue 284).
 *
 * La fixture sigue la forma real del payload con `camelize=true`: `gameId`,
 * `duration`, `winReason`, `players[]` con `result` y `actions`, y `buildOrder` con
 * `type` capitalizado, `pbgid`, `icon`, `constructed`, `finished` y `destroyed`. Los
 * `pbgid` son variaciones reales de `github.com/aoe4world/data`; el último test
 * comprueba que la fixture del mock sigue reconociéndolos.
 */

const PROFILE = 21_050_396;

/** Un `pbgid` de cada conjunto, con su variación real. */
const TC = 188_762; // centro urbano inglés
const KEEP = 166_243; // fuerte inglés
const MONK = 166_408; // monje inglés
const FISHING_BOAT = 193_116; // barco pesquero inglés
const LONGBOWMAN = 166_389; // arquero largo inglés: combate
const SCOUT = 166_412; // explorador inglés: **no** combate
const VILLAGER = 129_272; // aldeano: ninguna de las dos cosas
const OUTPOST = 166_244; // torre de vigilancia inglesa: no es un fuerte
const TUGHLAQABAD_FORT = 7_346_646; // landmark único de Delhi: no es un fuerte
const PALISADE = 166_246; // palizada inglesa: muralla
const PALISADE_GATE = 166_247; // puerta de palizada inglesa
const STONE_WALL = 166_251; // muro de piedra inglés
const STONE_WALL_GATE = 166_252; // puerta de piedra inglesa
const STONE_WALL_TOWER = 166_248; // torre de muralla inglesa
const GREAT_WALL_GATEHOUSE = 145_549; // landmark chino: **no** es una muralla del conjunto
const AQUEDUCT = 2_101_236; // acueducto mongol: **no** es una muralla del conjunto
const OTHER_BUILDING = 127_490; // un edificio cualquiera, fuera de los conjuntos

type Entry = Record<string, unknown>;

/** Una entrada de `buildOrder` con la forma real (tipo capitalizado e `icon`). */
function entry(pbgid: number, type: string, fields: Entry = {}): Entry {
  return {
    id: `entrada-${pbgid}`,
    pbgid,
    type,
    icon: `https://data.aoe4world.com/images/${pbgid}.png`,
    ...fields,
  };
}

/** Un payload real: un jugador, sus acciones y su orden de construcción. */
function payload(buildOrder: Entry[], actions: unknown = {}): unknown {
  return {
    gameId: 253_759_716,
    duration: 1_832,
    winReason: "Conquest",
    players: [
      {
        profileId: PROFILE,
        name: "Jugador",
        civilization: "english",
        team: 1,
        apm: 137,
        result: "win",
        actions,
        buildOrder,
        resources: { timestamps: [0, 20, 40], military: [13, 13, 15] },
      },
    ],
  };
}

describe("parseGameSummaryObjectFacts", () => {
  it("lee los edificios y las unidades de cada conjunto, con sus instantes", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        // El del arranque: no se construyó durante la partida.
        entry(TC, "Building", { constructed: [0], finished: [0], destroyed: [1_400] }),
        // El segundo centro urbano, construido a los 400 y terminado a los 520.
        entry(TC, "Building", { constructed: [400], finished: [520] }),
        entry(KEEP, "Building", { constructed: [720], finished: [860] }),
        entry(MONK, "Unit", { finished: [610] }),
        entry(FISHING_BOAT, "Unit", { finished: [330] }),
        entry(LONGBOWMAN, "Unit", { finished: [120, 240] }),
        entry(SCOUT, "Unit", { finished: [0] }),
        entry(VILLAGER, "Unit", { finished: [21] }),
      ]),
      PROFILE,
    );

    expect(facts).toEqual({
      version: OBJECT_FACTS_VERSION,
      // Un solo instante por edificio: `constructed` manda sobre `finished`.
      townCentersBuilt: [400],
      townCentersDestroyed: [1_400],
      keepsBuilt: [720],
      monasteryUnitsFinished: [610],
      fishingBoatsFinished: [330],
      combatUnitsFinished: [120, 240],
      relicPickups: [],
      wallsBuilt: [],
    });
  });

  it("el centro urbano y las unidades iniciales (`finished: [0]`) no cuentan como creados", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        entry(TC, "Building", { constructed: [0], finished: [0] }),
        entry(KEEP, "Building", { constructed: [0], finished: [0] }),
        entry(MONK, "Unit", { finished: [0] }),
        entry(FISHING_BOAT, "Unit", { finished: [0] }),
        entry(LONGBOWMAN, "Unit", { finished: [0] }),
      ]),
      PROFILE,
    );

    expect(facts).toMatchObject({
      townCentersBuilt: [],
      keepsBuilt: [],
      monasteryUnitsFinished: [],
      fishingBoatsFinished: [],
      combatUnitsFinished: [],
    });
  });

  it("un edificio con `constructed` y `finished` cuenta una sola vez", () => {
    // Sumar los dos instantes diría que hay dos centros urbanos donde hay uno, y la
    // regla de `sin-2tc` acusaría a cualquier partida con un segundo centro urbano.
    const facts = parseGameSummaryObjectFacts(
      payload([entry(TC, "Building", { constructed: [400], finished: [520] })]),
      PROFILE,
    );

    expect(facts?.townCentersBuilt).toEqual([400]);
  });

  it("si `constructed` no trae nada posterior al arranque, vale `finished`", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([entry(TC, "Building", { constructed: [0], finished: [520] })]),
      PROFILE,
    );

    expect(facts?.townCentersBuilt).toEqual([520]);
  });

  it("cuenta las recogidas de reliquia e ignora los depósitos", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([], { pickupRelic: [700], depositRelic: [941], depositRelicAgain: [1_100] }),
      PROFILE,
    );

    expect(facts?.relicPickups).toEqual([700]);
  });

  it("la clave se compara por igualdad sin mayúsculas, no por inclusión", () => {
    expect(
      parseGameSummaryObjectFacts(payload([], { PickupRelic: [700] }), PROFILE)?.relicPickups,
    ).toEqual([700]);
    // Ni el plural ni una clave con más texto son la recogida.
    expect(
      parseGameSummaryObjectFacts(payload([], { pickupRelics: [700] }), PROFILE)?.relicPickups,
    ).toEqual([]);
    expect(
      parseGameSummaryObjectFacts(payload([], { relicsPickup: [700] }), PROFILE)?.relicPickups,
    ).toEqual([]);
  });

  it("una clave `pickupRelic` vacía es un dato: no se recogió ninguna", () => {
    expect(
      parseGameSummaryObjectFacts(payload([], { pickupRelic: [] }), PROFILE)?.relicPickups,
    ).toEqual([]);
  });

  it("sin `actions`, las recogidas son `null`; con `actions` y sin la clave, cero", () => {
    expect(parseGameSummaryObjectFacts(payload([]), PROFILE)?.relicPickups).toEqual([]);

    const sinActions = parseGameSummaryObjectFacts(
      {
        players: [{ profileId: PROFILE, buildOrder: [] }],
      },
      PROFILE,
    );

    expect(sinActions?.relicPickups).toBeNull();
  });

  it("sin `buildOrder` las listas son `null`, no listas vacías, y las recogidas se leen igual", () => {
    const facts = parseGameSummaryObjectFacts(
      { players: [{ profileId: PROFILE, actions: { pickupRelic: [900] } }] },
      PROFILE,
    );

    expect(facts).toEqual({
      version: OBJECT_FACTS_VERSION,
      townCentersBuilt: null,
      townCentersDestroyed: null,
      keepsBuilt: null,
      monasteryUnitsFinished: null,
      fishingBoatsFinished: null,
      combatUnitsFinished: null,
      relicPickups: [900],
      wallsBuilt: null,
    });
  });

  it("el erudito, un imam y un chamán cuentan como unidades de monasterio", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        entry(136_056, "Unit", { finished: [410] }), // erudito
        entry(200_107, "Unit", { finished: [520] }), // imam abasí
        entry(137_169, "Unit", { finished: [630] }), // chamán mongol
      ]),
      PROFILE,
    );

    expect(facts?.monasteryUnitsFinished).toEqual([410, 520, 630]);
  });

  it("lee las murallas y palizadas construidas, y no los landmarks ni el acueducto", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        entry(PALISADE, "Building", { constructed: [380], finished: [400] }),
        // Se destruye después: construir ya incumplió, el derribo no borra el hecho.
        entry(PALISADE_GATE, "Building", { constructed: [410], finished: [430], destroyed: [900] }),
        entry(STONE_WALL, "Building", { constructed: [500], finished: [560] }),
        entry(STONE_WALL_GATE, "Building", { constructed: [600], finished: [650] }),
        entry(STONE_WALL_TOWER, "Building", { constructed: [700], finished: [760] }),
        entry(GREAT_WALL_GATEHOUSE, "Building", { constructed: [800], finished: [900] }),
        entry(AQUEDUCT, "Building", { constructed: [820], finished: [900] }),
      ]),
      PROFILE,
    );

    expect(facts?.wallsBuilt).toEqual([380, 410, 500, 600, 700]);
    expect(WALL_PBGIDS.size).toBe(112);
  });

  it("un `buildOrder` vacío sí es un dato: listas vacías", () => {
    expect(parseGameSummaryObjectFacts(payload([]), PROFILE)).toMatchObject({
      townCentersBuilt: [],
      keepsBuilt: [],
      combatUnitsFinished: [],
    });
  });

  it("normaliza el `type` del payload y acepta el que ya viene en minúsculas", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        entry(TC, "building", { constructed: [300] }),
        entry(KEEP, "Building", { constructed: [720] }),
      ]),
      PROFILE,
    );

    expect(facts).toMatchObject({ townCentersBuilt: [300], keepsBuilt: [720] });
  });

  it("si el `type` falta, manda el conjunto al que pertenece el `pbgid`", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        { pbgid: TC, constructed: [300], finished: [420] },
        { pbgid: LONGBOWMAN, finished: [200] },
      ]),
      PROFILE,
    );

    expect(facts).toMatchObject({
      townCentersBuilt: [300],
      combatUnitsFinished: [200],
    });
  });

  it("un `type` que no es unidad ni edificio no impide leer el `pbgid` de su conjunto", () => {
    // `upgrade` y `age` no son ni una cosa ni la otra: el payload real trae esas
    // entradas, y sus `pbgid` no están en ningún conjunto. Lo que decide es el
    // `pbgid`; el `type` solo dice qué listas se leen.
    const facts = parseGameSummaryObjectFacts(
      payload([
        entry(TC, "Upgrade", { constructed: [300] }),
        entry(LONGBOWMAN, "Age", { finished: [200] }),
      ]),
      PROFILE,
    );

    expect(facts).toMatchObject({
      townCentersBuilt: [300],
      combatUnitsFinished: [200],
    });
  });

  it("el fuerte es el Keep genérico: ni la torre de vigilancia ni el landmark cuentan", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        entry(OUTPOST, "Building", { constructed: [400], finished: [500] }),
        entry(TUGHLAQABAD_FORT, "Building", { constructed: [600], finished: [700] }),
        entry(KEEP, "Building", { constructed: [720], finished: [860] }),
      ]),
      PROFILE,
    );

    expect(facts?.keepsBuilt).toEqual([720]);
    expect(KEEP_PBGIDS.size).toBe(19);
  });

  it("lee las cadenas numéricas, como el resto de la frontera de confianza", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([entry(TC, "Building", { constructed: ["400"], finished: ["520"] }), entry(KEEP, "Building", { constructed: ["720"] })]),
      PROFILE,
    );

    expect(facts).toMatchObject({ townCentersBuilt: [400], keepsBuilt: [720] });
  });

  it("ignora los `pbgid` que no son de ningún conjunto", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([
        entry(VILLAGER, "Unit", { finished: [21] }),
        entry(OTHER_BUILDING, "Building", { constructed: [720] }),
      ]),
      PROFILE,
    );

    expect(facts).toMatchObject({
      keepsBuilt: [],
      monasteryUnitsFinished: [],
      fishingBoatsFinished: [],
      combatUnitsFinished: [],
    });
  });

  it("si el jugador no está en el payload o no tiene la forma, no hay hechos", () => {
    expect(parseGameSummaryObjectFacts(payload([]), 7_328_774)).toBeNull();
    expect(parseGameSummaryObjectFacts(null, PROFILE)).toBeNull();
    expect(parseGameSummaryObjectFacts("lo que sea", PROFILE)).toBeNull();
    expect(parseGameSummaryObjectFacts({ players: "no es una lista" }, PROFILE)).toBeNull();
    expect(parseGameSummaryObjectFacts({}, PROFILE)).toBeNull();
  });
});

describe("readObjectFacts", () => {
  it("lo que se escribe se puede volver a leer", () => {
    const facts = parseGameSummaryObjectFacts(
      payload([entry(TC, "Building", { constructed: [400] }), entry(MONK, "Unit", { finished: [610] })], {
        pickupRelic: [900],
      }),
      PROFILE,
    );

    expect(readObjectFacts(facts)).toEqual(facts);
  });

  it("acepta listas a `null`: cada dato es independiente", () => {
    const parcial: ObjectFacts = {
      version: OBJECT_FACTS_VERSION,
      townCentersBuilt: null,
      townCentersDestroyed: [900],
      keepsBuilt: null,
      monasteryUnitsFinished: null,
      fishingBoatsFinished: null,
      combatUnitsFinished: null,
      relicPickups: null,
      wallsBuilt: null,
    };

    expect(readObjectFacts(parcial)).toEqual(parcial);
  });

  it("acepta una fila v1 y deja los hechos nuevos a `null`", () => {
    // La v1 guardaba los depósitos, no las recogidas, y no tenía murallas: de ella no
    // se pueden deducir. El resto de listas se conserva tal cual.
    const v1 = {
      version: 1,
      townCentersBuilt: [400],
      townCentersDestroyed: [900],
      keepsBuilt: [720],
      monasteryUnitsFinished: [610],
      fishingBoatsFinished: [],
      combatUnitsFinished: [120, 240],
      relicDeposits: [941],
    };

    expect(readObjectFacts(v1)).toEqual({
      version: 1,
      townCentersBuilt: [400],
      townCentersDestroyed: [900],
      keepsBuilt: [720],
      monasteryUnitsFinished: [610],
      fishingBoatsFinished: [],
      combatUnitsFinished: [120, 240],
      relicPickups: null,
      wallsBuilt: null,
    });
  });

  it("una versión distinta no se interpreta", () => {
    expect(
      readObjectFacts({
        version: OBJECT_FACTS_VERSION + 1,
        townCentersBuilt: [],
        townCentersDestroyed: [],
        keepsBuilt: [],
        monasteryUnitsFinished: [],
        fishingBoatsFinished: [],
        combatUnitsFinished: [],
        relicPickups: [],
        wallsBuilt: [],
      }),
    ).toBeNull();
  });

  it("rechaza lo que no tiene la forma exacta", () => {
    const valido = {
      version: OBJECT_FACTS_VERSION,
      townCentersBuilt: [],
      townCentersDestroyed: [],
      keepsBuilt: [],
      monasteryUnitsFinished: [],
      fishingBoatsFinished: [],
      combatUnitsFinished: [],
      relicPickups: [],
      wallsBuilt: [],
    };

    expect(readObjectFacts(null)).toBeNull();
    expect(readObjectFacts({ ...valido, version: undefined })).toBeNull();
    // Un instante ilegible invalida la lista entera: media lista de hechos es peor
    // que ninguna.
    expect(readObjectFacts({ ...valido, combatUnitsFinished: [120, "doscientos"] })).toBeNull();
    expect(readObjectFacts({ ...valido, keepsBuilt: [720, -1] })).toBeNull();
    expect(readObjectFacts({ ...valido, relicPickups: "900" })).toBeNull();
    expect(readObjectFacts({ ...valido, wallsBuilt: [380, "trescientos"] })).toBeNull();
    expect(readObjectFacts({ ...valido, wallsBuilt: undefined })).toBeNull();
    expect(readObjectFacts({ ...valido, fishingBoatsFinished: undefined })).toBeNull();
  });
});

describe("la fixture del mock", () => {
  it("ejercita los seis conjuntos y los dos sentidos de cada regla", () => {
    // Guarda contra la deriva: si un `pbgid` de `mock/summary.ts` dejara de estar en
    // su conjunto, o la simulación pintara siempre las reglas cumplidas, esta prueba
    // lo diría. Recorre partidas sintéticas y se queda con lo que ve.
    const vistos = {
      centrosUrbanos: 0,
      centrosUrbanosDerribados: 0,
      fuertes: 0,
      murallas: 0,
      monjes: 0,
      barcos: 0,
      militaresCincoMinutos: 0,
      recogidas: 0,
      sinDatos: 0,
    };

    for (let gameId = 1; gameId <= 60; gameId += 1) {
      const payloadMock = mockGameSummaryPayload(PROFILE, String(gameId));
      const facts = parseGameSummaryObjectFacts(payloadMock, PROFILE);

      expect(facts).not.toBeNull();

      if (facts === null) {
        continue;
      }

      // Lo que se guarda se puede volver a leer.
      expect(readObjectFacts(facts)).toEqual(facts);

      if (facts.townCentersBuilt === null) {
        vistos.sinDatos += 1;
        continue;
      }

      vistos.centrosUrbanos += facts.townCentersBuilt.length;
      vistos.centrosUrbanosDerribados += facts.townCentersDestroyed?.length ?? 0;
      vistos.fuertes += facts.keepsBuilt?.length ?? 0;
      vistos.murallas += facts.wallsBuilt?.length ?? 0;
      vistos.monjes += facts.monasteryUnitsFinished?.length ?? 0;
      vistos.barcos += facts.fishingBoatsFinished?.length ?? 0;
      vistos.recogidas += facts.relicPickups?.length ?? 0;
      vistos.militaresCincoMinutos += (facts.combatUnitsFinished ?? []).filter(
        (seconds) => seconds >= 1 && seconds <= 300,
      ).length;
    }

    // El centro urbano inicial no se cuenta nunca como construido, pero el segundo sí
    // aparece en algunas partidas.
    expect(vistos.centrosUrbanos).toBeGreaterThan(0);
    expect(vistos.centrosUrbanosDerribados).toBeGreaterThan(0);
    expect(vistos.fuertes).toBeGreaterThan(0);
    expect(vistos.murallas).toBeGreaterThan(0);
    expect(vistos.monjes).toBeGreaterThan(0);
    expect(vistos.barcos).toBeGreaterThan(0);
    expect(vistos.recogidas).toBeGreaterThan(0);
    expect(vistos.militaresCincoMinutos).toBeGreaterThan(0);
    expect(vistos.sinDatos).toBe(0);
  });

  it("los `pbgid` de la fixture están en su conjunto", () => {
    // Los mismos cuatro ids que usa `mock/summary.ts`. Si cambiaras la fixture, este
    // test te dice cuál se ha quedado fuera de la lista.
    expect(TOWN_CENTER_PBGIDS.has(188_762)).toBe(true);
    expect(KEEP_PBGIDS.has(166_243)).toBe(true);
    expect(WALL_PBGIDS.has(166_246)).toBe(true);
    expect(MONASTERY_UNIT_PBGIDS.has(166_408)).toBe(true);
    expect(FISHING_BOAT_PBGIDS.has(193_116)).toBe(true);
    expect(COMBAT_UNIT_PBGIDS.has(166_389)).toBe(true);
    // Y el explorador no es una unidad de combate.
    expect(COMBAT_UNIT_PBGIDS.has(166_412)).toBe(false);
  });

  it("el criterio de unidad de combate deja fuera exploradores, monjes y apoyo", () => {
    // Explorador y khan: `scout`.
    expect(COMBAT_UNIT_PBGIDS.has(SCOUT)).toBe(false);
    // Monje y prelado: `monk` sin `combat_monk`.
    expect(COMBAT_UNIT_PBGIDS.has(MONK)).toBe(false);
    expect(COMBAT_UNIT_PBGIDS.has(136_918)).toBe(false); // prelado del Sacro Imperio
    // El monje guerrero es de combate **y** de monasterio: las dos cosas a la vez.
    expect(COMBAT_UNIT_PBGIDS.has(133_469)).toBe(true);
    expect(MONASTERY_UNIT_PBGIDS.has(133_469)).toBe(true);
    // Un barco pesquero es trabajador, no militar.
    expect(COMBAT_UNIT_PBGIDS.has(FISHING_BOAT)).toBe(false);
    expect(FISHING_BOAT_PBGIDS.has(FISHING_BOAT)).toBe(true);
  });

  it("los conjuntos no se pisan entre sí", () => {    for (const pbgid of TOWN_CENTER_PBGIDS) {
      expect(KEEP_PBGIDS.has(pbgid)).toBe(false);
      expect(WALL_PBGIDS.has(pbgid)).toBe(false);
    }

    for (const pbgid of FISHING_BOAT_PBGIDS) {
      expect(COMBAT_UNIT_PBGIDS.has(pbgid)).toBe(false);
      expect(MONASTERY_UNIT_PBGIDS.has(pbgid)).toBe(false);
    }

    for (const pbgid of KEEP_PBGIDS) {
      expect(COMBAT_UNIT_PBGIDS.has(pbgid)).toBe(false);
      expect(WALL_PBGIDS.has(pbgid)).toBe(false);
    }

    for (const pbgid of WALL_PBGIDS) {
      expect(COMBAT_UNIT_PBGIDS.has(pbgid)).toBe(false);
      expect(MONASTERY_UNIT_PBGIDS.has(pbgid)).toBe(false);
      expect(FISHING_BOAT_PBGIDS.has(pbgid)).toBe(false);
    }
  });

  it("las unidades religiosas nuevas también son de monasterio", () => {
    // Erudito, un imam y un chamán: no los produce un `monastery`, pero sí una
    // mezquita, una tienda de oración o una Cúpula de la Fe.
    expect(MONASTERY_UNIT_PBGIDS.has(136_056)).toBe(true); // erudito
    expect(MONASTERY_UNIT_PBGIDS.has(200_107)).toBe(true); // imam abasí
    expect(MONASTERY_UNIT_PBGIDS.has(137_169)).toBe(true); // chamán mongol
    expect(MONASTERY_UNIT_PBGIDS.size).toBe(27);
  });
});
