import { isRecord } from "@/lib/json";
import { readInteger } from "./summary-anomalies";

/**
 * Los **hechos del *summary*** que necesitan las desventajas de objeto (issue 284).
 *
 * ## Qué problema resuelve
 *
 * Siete de las nueve desventajas que se sortean se cumplen o se incumplen dentro de la
 * partida: si se recogió una reliquia, si se creó una unidad de monasterio, si hubo
 * dos centros urbanos a la vez, si se construyó un fuerte o una muralla… Las otras dos
 * (`sin-victoria-sagrada` y `victoria-minuto-25`) se deciden con columnas que ya
 * existen en `Match` (`winReason`, `durationSeconds` y `result`). Lo que se guarda
 * aquí no es el payload: es la **evidencia compacta** (`Match.summaryObjectFacts`),
 * versionada, con los instantes que necesitan las reglas.
 *
 * ## Módulo puro
 *
 * No importa `server-only`, ni `summary.ts` (que arrastra el cliente HTTP y la
 * fixture del mock) ni `env.ts`: lo usan el lector del payload y el worker, y el
 * evaluador puro de las reglas se prueba con hechos sintéticos. La única dependencia
 * es `@/lib/json` y `readInteger()` de `summary-anomalies.ts`, el mismo criterio de
 * lectura numérica que el resto de la frontera.
 *
 * ## `null` no es cero
 *
 * Un dato que no se puede leer es `null` y quien lo use decide. Aquí es
 * especialmente importante: "no creó unidades de monasterio" y "no se pudo leer el
 * `buildOrder`" no son lo mismo, y confundirlos daría una desventaja por cumplida en
 * una partida de la que no sabemos nada. Si `buildOrder` no es una lista, las listas
 * salen a `null` (nunca vacías); si `actions` falta, las recogidas salen a `null`.
 *
 * ## Los `pbgid` y por qué son conjuntos
 *
 * Un `pbgid` identifica una **variación** concreta (una civilización, una edad, una
 * variante de DLC), no un tipo genérico: el centro urbano tiene 25 y el fuerte 19.
 * Las listas están contrastadas contra `github.com/aoe4world/data` el 2026-12-11
 * (`buildings/unified/*.json`, `buildings/all.json` y `units/unified/*.json`, campo
 * `variations[].pbgid`). Un DLC que añada variantes nuevas deja sus ids fuera hasta que
 * se actualicen, y eso solo puede **infravalorar** el incumplimiento: ningún id de aquí
 * es de otra unidad ni de otro edificio.
 *
 * | Conjunto | Qué entra | Fuente |
 * |---|---|---|
 * | `TOWN_CENTER_PBGIDS` | Todas las variaciones del centro urbano | `buildings/unified/town-center.json` |
 * | `KEEP_PBGIDS` | Todas las variaciones del **fuerte genérico** | `buildings/unified/keep.json` |
 * | `WALL_PBGIDS` | Palizadas, puertas, muros de piedra y torres de muralla de todos los civs, sin landmarks | `buildings/all.json` (filtrado por `baseId`) |
 * | `FISHING_BOAT_PBGIDS` | Todas las variaciones del barco pesquero | `units/unified/fishing-boat.json` |
 * | `MONASTERY_UNIT_PBGIDS` | Monjes producidos por un edificio religioso | `units/unified/*.json` |
 * | `COMBAT_UNIT_PBGIDS` | Militares de tierra o agua, sin exploradores, monjes ni apoyo | `units/unified/*.json` |
 *
 * **Fuerte es el Keep genérico**: quedan fuera el *outpost*, las murallas y los
 * landmarks únicos (el `tughlaqabad_fort` de Delhi, por ejemplo), que en el juego son
 * otra cosa aunque cumplan una función defensiva.
 *
 * **Murallas**: los cinco `baseId` de `buildings/all.json` que son muralla o
 * palizada —`palisade`, `palisade-gate`, `stone-wall`, `stone-wall-gate` y
 * `stone-wall-tower`—, todas sus variantes de civilización y **sin** las que son
 * `landmark`. Son 112 `pbgid`. La Great Wall Gatehouse china y el acueducto de los
 * mongoles no entran: son landmarks con clase propia, no secciones de muralla.
 *
 * **Unidades de monasterio**: las variaciones con clase `monk` cuyo `producedBy`
 * incluya un **edificio religioso**: `monastery`, `mosque`, `prayer-tent`,
 * `dome-of-the-faith`, `grand-winery`, `buddhist-temple`, `shinto-shrine` o
 * `shaolin-monastery`. Son 27 y cubren, además del monje, el prelado, el monje
 * guerrero, el *kirkman* y el monje de Shaolin, al **erudito** (producido por la
 * mezquita y la Cúpula de la Fe), los **imanes** (mezquita y Cúpula), los **chamanes**
 * (tienda de oración), el **sacerdote sintoísta** (santuario sintoísta), el
 * **derviche** (mezquita), el **monje ikko-ikki** (templo budista) y el **monje
 * budista** (templo budista).
 *
 * **Unidades de combate**: las que el dato marca como `military` y además
 * `land_military` o `naval_military`, con tres exclusiones:
 *
 * - exploradores (clase `scout`: el explorador, el explorador guerrero, el del
 *   hipódromo y el khan mongol, que repone gratis desde el inicio);
 * - monjes y prelados (clase `monk`) **salvo** los de combate (`combat_monk`: el
 *   monje guerrero, el caballero hospitalario y el monje guerrero del kanato);
 * - apoyo (clases `worker`, `trade_cart`, `healer_elephant` y `mehter_ott`): la
 *   economía, el comercio, la sanación y el oficial de apoyo no son ejército.
 *
 * Los barcos de demolición y de fuego **sí** cuentan: son militares de agua que se
 * construyen para pelear, aunque su clase incluya `non_aggressive`.
 */

/**
 * Versión de la forma de `ObjectFacts`.
 *
 * La 2 añade `wallsBuilt` y cambia `relicDeposits` por `relicPickups`. El lector de lo
 * guardado (`readObjectFacts()`) **tolera la 1** para no invalidar las listas que ya
 * había: de una fila v1 solo se pierden los dos hechos nuevos.
 */
export const OBJECT_FACTS_VERSION = 2;

/**
 * Los hechos de una partida que leen las desventajas de objeto.
 *
 * Todos los instantes son **segundos desde el inicio de la partida** y están
 * ordenados de menor a mayor. Las listas guardan **un instante por unidad o
 * edificio** y nunca incluyen el segundo 0: lo que existe en el arranque (la unidad
 * inicial, el centro urbano de salida) no se ha creado durante la partida.
 */
export type ObjectFacts = {
  /** Versión de esta forma; la valida `readObjectFacts()`. */
  version: number;
  /** Centros urbanos **construidos** después del segundo 0, de menor a mayor. */
  townCentersBuilt: number[] | null;
  /** Centros urbanos destruidos, de menor a mayor. */
  townCentersDestroyed: number[] | null;
  /** Fuertes (Keep genérico) construidos. */
  keepsBuilt: number[] | null;
  /** Unidades de monasterio terminadas después del segundo 0. */
  monasteryUnitsFinished: number[] | null;
  /** Barcos pesqueros terminados después del segundo 0. */
  fishingBoatsFinished: number[] | null;
  /** Unidades de combate terminadas después del segundo 0. */
  combatUnitsFinished: number[] | null;
  /**
   * Instantes de las recogidas de reliquia (`pickupRelic` en `actions`). Los
   * depósitos (`*DepositRelic*`) no cuentan: lo que la desventaja prohíbe es recoger.
   * En una fila v1 este hecho no existe y sale a `null`.
   */
  relicPickups: number[] | null;
  /** Murallas y palizadas construidas después del segundo 0. En v1, `null`. */
  wallsBuilt: number[] | null;
};

/** Un conjunto de `pbgid` a partir de una lista separada por espacios. */
function pbgidSet(values: string): ReadonlySet<number> {
  return new Set(values.trim().split(/\s+/).map(Number));
}

/** Las 25 variaciones del centro urbano (`town-center.json`). */
export const TOWN_CENTER_PBGIDS: ReadonlySet<number> = new Set([
  129271, 137295, 178551, 178553, 178559, 188691, 188762, 199641, 2034617, 2104747,
  2233879, 2952677, 3039906, 3209472, 3485290, 4105278, 5000014, 5000199, 6034931,
  6190005, 7057070, 7327647, 7379151, 9000945, 9004074,
]);

/** Las 19 variaciones del fuerte genérico (`keep.json`). */
export const KEEP_PBGIDS: ReadonlySet<number> = new Set([
  132678, 133437, 134923, 135794, 144648, 166243, 199622, 500027, 2034590, 2104735,
  2675396, 2779506, 4015152, 4116936, 4571464, 7159776, 8086882, 9000929, 9004041,
]);

/**
 * Las 112 variaciones de muralla y palizada (`buildings/all.json`): los `baseId`
 * `palisade`, `palisade-gate`, `stone-wall`, `stone-wall-gate` y
 * `stone-wall-tower`, todas sus variantes de civilización y sin las `landmark`.
 */
export const WALL_PBGIDS: ReadonlySet<number> = new Set([
  132682, 132683, 132684, 132686, 132687, 133439, 133441, 133442, 134925, 134926, 134927,
  134929, 134930, 135796, 135797, 135798, 135800, 135801, 144654, 144656, 144657, 144659,
  144660, 166246, 166247, 166248, 166251, 166252, 199625, 199626, 199627, 199629, 199630,
  2034593, 2034594, 2034596, 2034599, 2034601, 2128948, 2164399, 2194705, 2287614, 2370186,
  2460499, 2552578, 2586732, 2626542, 2730992, 2739989, 2784311, 2867809, 2986701, 3027485,
  3174473, 3254210, 3329586, 3456144, 3695373, 3708972, 4253235, 4446420, 4820930, 4836399,
  4964555, 5000030, 5000031, 5000032, 5000033, 5000035, 5000217, 5000218, 5000219, 5000221,
  5000222, 5396352, 5397326, 5400246, 5472991, 5545497, 5833938, 5958789, 5960907, 5976475,
  6030286, 6602206, 7342620, 7374098, 7401281, 7498415, 7593884, 7870299, 7914115, 8021511,
  8362025, 8566071, 8681855, 8819555, 8889006, 8903393, 8953901, 9000922, 9000923, 9000924,
  9000926, 9000927, 9001776, 9001777, 9004044, 9004045, 9004046, 9004048, 9004049,
]);

/** Los 23 barcos pesqueros (`fishing-boat.json`). */
export const FISHING_BOAT_PBGIDS: ReadonlySet<number> = new Set([
  193111, 193116, 193121, 193126, 193131, 193141, 199728, 2046449, 2206733, 2389375,
  2553220, 3615217, 5000130, 6306556, 6326214, 6565065, 6922142, 7003469, 7082985,
  8626667, 8999919, 9001025, 9003935,
]);

/**
 * Las 27 variaciones de monje producidas por un edificio religioso: monasterio,
 * mezquita, tienda de oración, Cúpula de la Fe, gran bodega, templo budista, santuario
 * sintoísta o monasterio de Shaolin. Incluye erudito, imanes, chamanes, sacerdote
 * sintoísta, derviche, monje ikko-ikki y monje budista, no solo los del monasterio.
 */
export const MONASTERY_UNIT_PBGIDS: ReadonlySet<number> = new Set([
  132286, 133469, 136056, 136918, 137169, 142042, 166408, 200107, 2046445, 2059001, 2124341,
  2127467, 2528652, 2874147, 3346193, 4457354, 5000097, 5210201, 5709822, 5982677, 6782850,
  6891673, 7704205, 8610159, 8999946, 9001021, 9003931,
]);

/** Las 896 variaciones de unidad de combate. Ver el criterio en el docblock. */
export const COMBAT_UNIT_PBGIDS: ReadonlySet<number> = pbgidSet(`
  128524 129569 129570 129575 129582 129583 129597 129598 129609 129610 129619 129634
  129666 129667 129969 129971 129972 130773 132231 132269 132270 132271 132273 132274
  132276 132277 132278 132279 132280 132282 132283 132284 132290 132291 132292 132299
  132301 132303 132305 132307 133147 133340 133452 133453 133454 133455 133456 133457
  133458 133459 133460 133461 133462 133463 133465 133466 133467 133469 133473 133481
  133483 133485 133487 133489 133493 133494 133509 134700 134713 134714 134715 134717
  134719 134720 134721 134722 134724 134725 134726 134727 134728 134729 134735 134743
  134745 134747 134749 134751 135953 136040 136041 136042 136043 136044 136045 136046
  136047 136048 136049 136050 136051 136052 136053 136054 136061 136069 136071 136073
  136075 136090 136091 136168 136239 136247 136250 136251 136254 136255 136261 136941
  137526 137529 137549 137553 137554 137559 137560 137561 137562 137564 137565 137567
  137568 137569 137570 137574 142047 143708 143710 143712 143714 156312 156313 156416
  163621 163623 165170 165175 166389 166390 166391 166392 166394 166395 166397 166398
  166399 166400 166401 166402 166403 166404 166405 166406 166407 166410 166411 166417
  166419 166421 166423 166611 166629 166630 166631 168040 168401 171143 193109 193110
  193112 193114 193115 193117 193119 193120 193122 193124 193125 193127 193129 193130
  193132 193134 193137 193139 193140 193142 193929 193930 193931 193932 199706 199707
  199708 199711 199712 199713 199714 199715 199716 199717 199719 199720 199721 199722
  199723 199725 199726 199727 199736 199738 199740 199742 199743 199745 199999 200000
  200001 200051 200052 206825 206827 206828 500060 500064 1905982 1907351 2033751 2033846
  2033847 2034340 2034654 2046427 2046428 2046429 2046432 2046433 2046435 2046436 2046437
  2046438 2046440 2046441 2046442 2046443 2046444 2046446 2046447 2046448 2046454 2046458
  2046460 2046462 2046464 2046465 2046467 2056917 2058832 2059265 2059654 2059655 2059656
  2062104 2062105 2062109 2071545 2101341 2101917 2102829 2104155 2104156 2104157 2104158
  2104159 2104164 2104165 2104166 2104167 2104168 2104169 2104170 2104171 2104172 2104173
  2104174 2104175 2104176 2104177 2104178 2104181 2104183 2104184 2104190 2104191 2104192
  2104194 2104195 2104196 2104689 2104796 2104797 2104798 2104799 2104832 2106325 2108168
  2108169 2108170 2108171 2108172 2108173 2108174 2108175 2108176 2108177 2117332 2117335
  2120982 2121101 2121102 2121967 2121968 2121972 2121980 2122350 2122464 2122538 2124175
  2124176 2124177 2124339 2127061 2127064 2127199 2127200 2127201 2129716 2136262 2136265
  2136358 2136359 2136360 2136361 2136769 2136770 2136771 2136775 2136776 2136777 2136950
  2136951 2136952 2136963 2136964 2136965 2136966 2138270 2138873 2138874 2140594 2140764
  2143512 2143534 2143628 2143629 2143640 2143642 2143835 2143836 2145221 2145222 2145246
  2145247 2146020 2146044 2151449 2158373 2190555 2191193 2229104 2233442 2265911 2271023
  2272343 2280488 2284776 2299118 2304555 2314729 2319209 2320449 2350796 2356081 2356678
  2367445 2447323 2522875 2539420 2555054 2571933 2574905 2589711 2616092 2618732 2670797
  2678898 2681511 2687089 2691843 2693967 2705913 2738475 2748913 2751274 2775102 2810898
  2824028 2848165 2851821 2862844 2890619 2899278 2927304 2946683 2947175 2953369 2955885
  2959907 2965169 2986328 2991967 2998550 3021599 3047260 3056530 3058724 3084582 3096230
  3117628 3179988 3241548 3255471 3260271 3280142 3280750 3298418 3300311 3302284 3350950
  3372074 3407191 3407399 3411385 3416523 3427645 3443807 3449388 3451455 3485012 3508858
  3524307 3555959 3577856 3581644 3600109 3600511 3602537 3610285 3673961 3677103 3681048
  3688536 3692953 3726284 3735944 3737428 3802575 3834129 3838492 3845616 3891093 3961697
  3978599 3991877 3993669 4028254 4042720 4075376 4097251 4109073 4122988 4128483 4137773
  4147332 4159607 4173222 4205569 4220886 4252958 4272248 4322760 4326724 4372996 4458259
  4489795 4491915 4502609 4524503 4526942 4618916 4625630 4626069 4630172 4649570 4656796
  4667268 4667917 4708845 4750147 4774695 4797287 4820556 4830033 4832700 4841125 4841179
  4856887 4857694 4878059 4961531 5000059 5000061 5000065 5000067 5000070 5000076 5000077
  5000078 5000079 5000080 5000081 5000087 5000088 5000089 5000092 5000093 5000107 5000108
  5000109 5000111 5000113 5000115 5000127 5000128 5000129 5000133 5000283 5000284 5013470
  5028115 5031957 5037877 5053861 5064057 5069738 5076870 5117293 5140347 5166019 5167713
  5174785 5206708 5216335 5254985 5308342 5340402 5398230 5400180 5421112 5450004 5516069
  5551219 5598691 5634655 5669457 5676717 5678117 5700234 5703101 5730234 5747762 5825703
  5853796 5864359 5977911 5995641 6017151 6019071 6027069 6111940 6119866 6131332 6151739
  6182386 6195268 6201479 6249668 6279242 6285016 6289546 6291367 6293137 6399512 6423577
  6458746 6464861 6474220 6588234 6590831 6609794 6642514 6684475 6749113 6754252 6759637
  6769486 6770961 6779031 6779101 6816972 6832042 6903464 6911610 6924057 6940417 6946920
  7052164 7075678 7079241 7079577 7123292 7144073 7148051 7157228 7161837 7167331 7203317
  7207297 7226937 7244753 7276370 7301063 7313360 7319578 7393169 7408284 7436149 7457014
  7478510 7541634 7555077 7576152 7576265 7585237 7605490 7608893 7613348 7618580 7621527
  7628156 7635493 7687757 7693534 7701549 7702892 7704105 7735570 7771100 7775331 7784420
  7844054 7879044 7892137 7917906 7949762 7965830 8044486 8111470 8136891 8137971 8162420
  8185573 8279765 8329353 8377303 8388470 8390959 8427199 8432239 8461993 8469447 8486447
  8506616 8552218 8642669 8681000 8686565 8693055 8731241 8743649 8752136 8922530 8953580
  8972526 8987181 8999866 8999869 8999870 8999895 8999896 8999897 8999898 8999899 8999902
  8999903 8999906 8999907 8999908 8999909 8999910 8999912 8999913 8999918 8999920 8999922
  8999924 8999927 8999928 8999930 8999931 8999932 8999933 8999934 8999935 8999936 8999939
  8999940 8999941 8999942 8999943 8999944 8999945 8999947 8999948 8999949 8999950 8999951
  8999980 9000100 9000102 9000104 9000337 9000338 9000339 9000340 9000341 9000342 9000343
  9000344 9000522 9000523 9000524 9000990 9001003 9001004 9001005 9001006 9001008 9001009
  9001011 9001012 9001013 9001014 9001016 9001017 9001018 9001019 9001020 9001022 9001023
  9001024 9001030 9001037 9001039 9001041 9001043 9001044 9001046 9001048 9001189 9001190
  9001191 9001223 9001225 9001233 9001235 9001239 9001240 9001261 9001278 9001279 9001369
  9001372 9001736 9001958 9002002 9002140 9002143 9002144 9002145 9002531 9003230 9003231
  9003232 9003589 9003836 9003837 9003838 9003839 9003840 9003842 9003911 9003913 9003914
  9003921 9003928 9003929 9003932 9003933 9003934 9003939 9003940 9003949 9003952 9003955
  9003958 9003960 9003963 9003965 9003967 9003968 9003969 9004017 9004104 9004160 9004164
  9004165 9004188 9004189 9004190 9004191 9004192 9004207 9004208 9004244 9004734 9004747
  9004749 9004775 9004776 9005959 9005960 9005964 9005966 9005968 9005970 9005987 9006761
  9006762 9006763 9006798 9006799 9006848 9006867 9008223
`);

/* -------------------------------------------------------------------------- */
/* Lectura del payload                                                         */
/* -------------------------------------------------------------------------- */

/** Si un `pbgid` es de edificio; el resto de conjuntos son de unidades. */
function isBuildingPbgid(pbgid: number): boolean {
  return TOWN_CENTER_PBGIDS.has(pbgid) || KEEP_PBGIDS.has(pbgid) || WALL_PBGIDS.has(pbgid);
}

/**
 * El tipo de una entrada de `buildOrder`, en minúsculas.
 *
 * El payload real los manda capitalizados (`"Unit"`, `"Building"`, `"Upgrade"`,
 * `"Age"`). Solo `unit` y `building` deciden qué listas se leen; el resto (`upgrade`,
 * `age`) no es ni una unidad ni un edificio y se ignora. `null` = el campo no está o
 * no es texto, y entonces manda el conjunto de `pbgid` al que pertenece la entrada.
 */
function readObjectType(value: unknown): "unit" | "building" | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toLowerCase();

  return normalized === "unit" || normalized === "building" ? normalized : null;
}

/** Los instantes legibles de una lista del payload, sin ceros y ordenados. */
function readMarks(value: unknown): number[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const marks: number[] = [];

  for (const entry of value) {
    const seconds = readInteger(entry);

    // El segundo 0 es lo que ya existía al empezar: la unidad inicial, el centro
    // urbano de salida. No se creó durante la partida y no puede contar.
    if (seconds !== null && seconds > 0) {
      marks.push(seconds);
    }
  }

  return marks.sort((a, b) => a - b);
}

/**
 * Cuándo se **levantó** un edificio, con un solo instante por entrada.
 *
 * `constructed` es el instante en que se empezó y `finished` el que se terminó; una
 * misma entrada trae los dos, así que sumarlos contaría el mismo edificio dos veces.
 * Se prefiere `constructed` y se cae a `finished` cuando no trae ningún instante
 * posterior al arranque.
 */
function builtMarks(entry: Record<string, unknown>, kind: "unit" | "building"): number[] {
  if (kind === "unit") {
    return readMarks(entry.finished) ?? [];
  }

  const constructed = readMarks(entry.constructed);

  if (constructed !== null && constructed.length > 0) {
    return constructed;
  }

  return readMarks(entry.finished) ?? [];
}

/**
 * Las recogidas de reliquia de `actions`, o `null` si no hay `actions`.
 *
 * La clave se compara por **igualdad** sin mayúsculas, no por inclusión: `pickupRelic`
 * y nada más. Los depósitos (`*DepositRelic*`) no se leen nunca; depositar ya no
 * incumple. Si la clave falta o está vacía, la lista es vacía: el jugador no recogió
 * ninguna, que es distinto de no saberlo.
 */
function readRelicPickups(entry: Record<string, unknown>): number[] | null {
  if (!isRecord(entry.actions)) {
    return null;
  }

  const pickups: number[] = [];

  for (const [key, value] of Object.entries(entry.actions)) {
    if (key.toLowerCase() !== "pickuprelic" || !Array.isArray(value)) {
      continue;
    }

    for (const mark of value) {
      const seconds = readInteger(mark);

      if (seconds !== null && seconds >= 0) {
        pickups.push(seconds);
      }
    }
  }

  return pickups.sort((a, b) => a - b);
}

/**
 * Lee los hechos de objeto de un summary. `null` si no hay nada que leer: el payload
 * no es un objeto, no trae `players` o no aparece ese jugador.
 *
 * Cada lista es independiente: un `buildOrder` ilegible deja las suyas a `null` sin
 * arrastrar a las recogidas, que salen de `actions`.
 */
export function parseGameSummaryObjectFacts(
  value: unknown,
  profileId: number,
): ObjectFacts | null {
  if (!isRecord(value) || !Array.isArray(value.players)) {
    return null;
  }

  const entry = value.players.find(
    (candidate) => isRecord(candidate) && readInteger(candidate.profileId) === profileId,
  );

  if (entry === undefined || !isRecord(entry)) {
    return null;
  }

  const relicPickups = readRelicPickups(entry);
  const buildOrder = Array.isArray(entry.buildOrder) ? entry.buildOrder : null;

  if (buildOrder === null) {
    return {
      version: OBJECT_FACTS_VERSION,
      townCentersBuilt: null,
      townCentersDestroyed: null,
      keepsBuilt: null,
      monasteryUnitsFinished: null,
      fishingBoatsFinished: null,
      combatUnitsFinished: null,
      relicPickups,
      wallsBuilt: null,
    };
  }

  const townCentersBuilt: number[] = [];
  const townCentersDestroyed: number[] = [];
  const keepsBuilt: number[] = [];
  const wallsBuilt: number[] = [];
  const monasteryUnitsFinished: number[] = [];
  const fishingBoatsFinished: number[] = [];
  const combatUnitsFinished: number[] = [];

  for (const item of buildOrder) {
    if (!isRecord(item)) {
      continue;
    }

    const pbgid = readInteger(item.pbgid);

    if (pbgid === null) {
      continue;
    }

    const type = readObjectType(item.type);
    // El tipo del payload manda cuando lo trae; si falta, lo dice el conjunto.
    const kind = type ?? (isBuildingPbgid(pbgid) ? "building" : "unit");

    if (TOWN_CENTER_PBGIDS.has(pbgid)) {
      townCentersBuilt.push(...builtMarks(item, kind));
      townCentersDestroyed.push(...(readMarks(item.destroyed) ?? []));
    } else if (KEEP_PBGIDS.has(pbgid)) {
      keepsBuilt.push(...builtMarks(item, kind));
    } else if (WALL_PBGIDS.has(pbgid)) {
      // Lo prohibido es construir: se lee `constructed` y da igual que la muralla
      // se destruya después, así que `destroyed` no entra en ninguna cuenta.
      wallsBuilt.push(...(readMarks(item.constructed) ?? []));
    } else if (MONASTERY_UNIT_PBGIDS.has(pbgid)) {
      monasteryUnitsFinished.push(...builtMarks(item, kind));
    } else if (FISHING_BOAT_PBGIDS.has(pbgid)) {
      fishingBoatsFinished.push(...builtMarks(item, kind));
    } else if (COMBAT_UNIT_PBGIDS.has(pbgid)) {
      combatUnitsFinished.push(...builtMarks(item, kind));
    }
  }

  const sorted = (marks: number[]) => marks.sort((a, b) => a - b);

  return {
    version: OBJECT_FACTS_VERSION,
    townCentersBuilt: sorted(townCentersBuilt),
    townCentersDestroyed: sorted(townCentersDestroyed),
    keepsBuilt: sorted(keepsBuilt),
    monasteryUnitsFinished: sorted(monasteryUnitsFinished),
    fishingBoatsFinished: sorted(fishingBoatsFinished),
    combatUnitsFinished: sorted(combatUnitsFinished),
    relicPickups,
    wallsBuilt: sorted(wallsBuilt),
  };
}

/* -------------------------------------------------------------------------- */
/* Lectura de lo guardado                                                      */
/* -------------------------------------------------------------------------- */

/** Una lista de instantes válida, `null` si el valor es `null`; `undefined` si no. */
function readStoredMarks(value: unknown): number[] | null | undefined {
  if (value === null) {
    return null;
  }

  if (!Array.isArray(value)) {
    return undefined;
  }

  const marks: number[] = [];

  for (const entry of value) {
    const seconds = readInteger(entry);

    // Un solo instante ilegible invalida la lista entera: media lista de hechos es
    // peor que ninguna, porque quien evalúa creería haberla visto completa.
    if (seconds === null || seconds < 0) {
      return undefined;
    }

    marks.push(seconds);
  }

  return marks;
}

/** Las seis listas que comparten la v1 y la v2. */
const STORED_SHARED_KEYS = [
  "townCentersBuilt",
  "townCentersDestroyed",
  "keepsBuilt",
  "monasteryUnitsFinished",
  "fishingBoatsFinished",
  "combatUnitsFinished",
] as const;

/**
 * Valida el JSON que hay en `Match.summaryObjectFacts`.
 *
 * Es la frontera de lo guardado: lo escribe el worker con la forma de `ObjectFacts`,
 * pero quien evalúa **no se fía** de que siga intacto (una fila de una versión
 * anterior, un `update` a mano). Si la forma no es exacta o la versión no es la que
 * entiende este código, devuelve `null`, que significa "no hay datos" y deja la
 * desventaja pendiente para que la revise el admin: ante la duda no se da por
 * cumplida.
 *
 * **Tolera la v1** para no invalidar las listas ya guardadas al pasar la forma a la v2.
 * De una fila v1 se conservan las seis listas compartidas y los dos hechos nuevos
 * salen a `null`: `relicPickups` porque la v1 guardaba depósitos, no recogidas, y
 * `wallsBuilt` porque no existía. Ninguno se puede deducir, y `null` es "no hay
 * datos", no "cero". En la v2 la forma sigue siendo estricta: un instante ilegible
 * invalida el conjunto entero.
 */
export function readObjectFacts(value: unknown): ObjectFacts | null {
  if (!isRecord(value)) {
    return null;
  }

  const version = readInteger(value.version);

  if (version !== 1 && version !== OBJECT_FACTS_VERSION) {
    return null;
  }

  const facts: Record<string, number[] | null> = {};

  for (const key of STORED_SHARED_KEYS) {
    const marks = readStoredMarks(value[key]);

    if (marks === undefined) {
      return null;
    }

    facts[key] = marks;
  }

  const shared = {
    townCentersBuilt: facts.townCentersBuilt ?? null,
    townCentersDestroyed: facts.townCentersDestroyed ?? null,
    keepsBuilt: facts.keepsBuilt ?? null,
    monasteryUnitsFinished: facts.monasteryUnitsFinished ?? null,
    fishingBoatsFinished: facts.fishingBoatsFinished ?? null,
    combatUnitsFinished: facts.combatUnitsFinished ?? null,
  };

  if (version === 1) {
    return { version, ...shared, relicPickups: null, wallsBuilt: null };
  }

  for (const key of ["relicPickups", "wallsBuilt"] as const) {
    const marks = readStoredMarks(value[key]);

    if (marks === undefined) {
      return null;
    }

    facts[key] = marks;
  }

  return {
    version,
    ...shared,
    relicPickups: facts.relicPickups ?? null,
    wallsBuilt: facts.wallsBuilt ?? null,
  };
}
