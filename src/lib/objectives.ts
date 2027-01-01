import "server-only";

import { Prisma } from "@/generated/prisma/client";
import type { LadderCutoffsTable } from "@/lib/alerts/division-cutoffs";
import { CIVILIZATIONS, CIVILIZATION_IDS } from "@/lib/civs";
import { aoe4WorldProfileUrl } from "@/lib/format";
import { isRecord } from "@/lib/json";
import { rankedMatchSql, victoryPointsSql, type ScoringWindow } from "@/lib/ranked-match";
import type { ScoringRuleset } from "@/lib/scoring";

/**
 * Los objetivos del torneo de `docs/OBJETIVOS.md`.
 *
 * Hay **dos formas de cobrar** un objetivo, y es la diferencia de fondo de este
 * catálogo:
 *
 * - **Competición** (`kind: "competition"`): *winner-takes-all*, un único
 *   poseedor, el que va primero en su métrica. Es el modelo de siempre.
 * - **Logro** (`kind: "achievement"`): lo cobra **todo el que cumple la
 *   condición**. Puede ser binario (se cumple o no), con tope (p. ej. `imparable`,
 *   con puntos por día hasta la duración del torneo), **por unidad** (`maestro-<civ>`:
 *   1 punto por victoria con tope 5) o **sin tope** (`victorias`, que paga los
 *   puntos por victoria de la regla activa por cada victoria). No tiene poseedor único.
 *
 * Ojo con la suma nominal: **no todos los `points` del catálogo son un premio
 * fijo**. `victorias` reparte por unidad y sin tope, así que su `points` (2) es
 * documental y queda fuera de la cifra que resume `/puntuacion` (ver
 * `hasFixedPrize`). El tope de `imparable` tampoco es fijo: sale de los días de
 * `ruleset.window` (ver `imparableDays`).
 *
 * Este módulo no decide nada por su cuenta: recibe las partidas clasificatorias
 * ya cargadas, el ruleset activo y el pool de mapas, y devuelve qué objetivos
 * posee cada jugador. La lectura de la base (y la escritura de la clasificación)
 * vive en `scoring.ts`, que es quien importa de aquí, así el grafo de módulos no
 * se enrolla sobre sí mismo.
 */

/** Grupos de objetivos, en el orden en que se presentan. */
export type ObjectiveGroup = "actividad" | "racha" | "hazanas" | "formato" | "civilizacion";

/** Forma de cobrar: un solo poseedor o todo el que cumple. */
export type ObjectiveKind = "competition" | "achievement";

/** Métrica que decide el progreso o el poseedor (ver `docs/OBJETIVOS.md`). */
export type ObjectiveMetric =
  | "partidas"
  | "victorias"
  | "racha"
  | "racha-partidas"
  | "dias"
  | "civilizaciones"
  | "mapas"
  | "subobjetivos";

export type ObjectiveDefinition = {
  id: string;
  group: ObjectiveGroup;
  kind: ObjectiveKind;
  label: string;
  /**
   * Una frase corta con la regla, para la tarjeta y el modal del objetivo.
   *
   * Se escribe aquí y no en la interfaz porque es la **regla**: si el copy viviera
   * en el componente, cada tarjeta podría acabar contando una cosa distinta de la
   * que el motor aplica. Los umbrales de los logros son fijos y están en el
   * catálogo (`target`), así que la frase puede decirlos sin quedarse mintiendo.
   */
  description: string;
  metric: ObjectiveMetric;
  /**
   * Puntos por defecto; el ruleset activo puede sobrescribirlos por id.
   *
   * Hay dos excepciones que no se resuelven con el override guardado:
   * `victorias` paga `ruleset.pointsPerWin` por victoria y `imparable` paga un
   * punto por día con el tope de días de `ruleset.window`. En `imparable` este
   * campo es solo el respaldo de las 14 jornadas para ventanas abiertas o
   * ilegibles; el valor efectivo sale de `effectiveObjectivePoints()`.
   *
   * En un objetivo con `pointsPerUnit` este campo es el **premio máximo** (lo que se
   * cobra al llegar a `target`), no lo que paga cada unidad.
   */
  points: number;
  /**
   * Puntos que paga **cada unidad** de la métrica, con tope en `target`.
   *
   * Es la forma de cobro de los `maestro-<civ>`: 1 punto por victoria hasta 5. Sin
   * este campo, un logro cobra su `points` una sola vez al completarse. `points`
   * sigue siendo el premio máximo y es lo que cuenta la suma nominal del catálogo.
   */
  pointsPerUnit?: number;
  /**
   * Id del objetivo **cabeza de familia** (el logro global que agrupa a sus
   * hijos), o `null` si es independiente. `polifacetico` es cabeza de los
   * `lider-<civ>`, `jugon` lo es de los `acolito-<civ>`, `maestro` de los
   * `maestro-<civ>`, `avance-relampago` de los tres `avance-relampago-*` y
   * `tira-y-afloja` de `agresor` y `estratega`; la interfaz los agrupa en una
   * tarjeta a partir de este campo.
   */
  parent: string | null;
  /**
   * Umbral del logro, para la barra de avance de la interfaz; `null` en las
   * competiciones y en `por-tierra-y-agua`, cuyo umbral es el tamaño del pool
   * activo y por tanto solo se conoce en tiempo de cálculo. En `imparable` es el
   * respaldo de 14 días: el umbral efectivo son los días de `ruleset.window`.
   */
  target: number | null;
};

/**
 * Detalle extra de un contendiente, cuando el objetivo lo tiene. Hoy no lo usa
 * ninguno, pero el campo se mantiene para que la interfaz pueda añadir contexto
 * (la civilización de un `masterizando-*`, por ejemplo) sin cambiar el contrato.
 */
export type ObjectiveDetail = { id: string; label: string };

/**
 * Un jugador en la lista de un objetivo. `value` es lo que hay que pintar
 * (partidas, victorias, racha, días…), `matches` el número de partidas del que
 * sale, y `eligible` significa:
 *
 * - en una **competición**, que cumple lo mínimo para poder poseerla;
 * - en un **logro**, que **ya lo ha completado** (es el check de la interfaz).
 */
export type ObjectiveContender = {
  profileId: number;
  name: string;
  avatarUrl: string | null;
  /** Enlace al perfil en AoE4World, con el mismo criterio que `StandingRow`. */
  profileUrl: string | null;
  value: number;
  matches: number;
  eligible: boolean;
  /** Detalle del objetivo; `null` cuando no aporta nada (ver `ObjectiveDetail`). */
  detail?: ObjectiveDetail | null;
  /**
   * Avance **por mapa**, solo en `por-tierra-y-agua`: los mapas del pool que al
   * jugador le faltan por completar y cuántas partidas le faltan en cada uno.
   *
   * Es opcional y solo se publica donde aplica: el resto de objetivos no tiene
   * mapas, y meter un `null` en cada contendiente de cada objetivo engordaría el
   * snapshot de `Setting` sin decir nada. `null` explícito no llega: cuando no hay
   * mapas el campo simplemente no está.
   *
   * `missing` es 1..3 (el umbral por mapa no se publica, el dato ya viene masticado
   * como "cuántas partidas le faltan") y los mapas completos no aparecen. El orden es
   * de menos a más `missing` y, a igualdad, el del pool.
   */
  mapGaps?: ObjectiveMapGap[] | null;
};

/** Un mapa del pool en el que a un jugador le faltan partidas (`ObjectiveContender.mapGaps`). */
export type ObjectiveMapGap = {
  /** Nombre del mapa, tal cual está en el pool (`Match.map`). */
  map: string;
  /** Partidas que le faltan para completarlo: 1..3. */
  missing: number;
};

/**
 * Un beneficiario de un logro: quien lo ha completado, cuántos puntos cobra y
 * cuántas veces lo ha conseguido.
 *
 * `points` es variable en `imparable` (1 por día, con tope), en `victorias`
 * (`pointsPerWin` por victoria, sin tope) y en los objetivos con `pointsPerUnit`
 * (puntos por victoria con tope); en el resto de logros coincide con los puntos de la
 * tarjeta. `count` es lo que permite pintar "2 x Imparable": los días en
 * `imparable`, las victorias en `victorias` y en los objetivos con `pointsPerUnit`, y
 * `1` en los objetivos que no se repiten.
 */
export type ObjectiveBeneficiary = {
  profileId: number;
  name: string;
  avatarUrl: string | null;
  profileUrl: string | null;
  points: number;
  /** Repeticiones: días, victorias o 1 (ver `ObjectiveBeneficiary`). */
  count: number;
};

/** Umbral de un logro: en qué unidad y cuánto hace falta para completarlo. */
export type ObjectiveTarget = {
  unit: ObjectiveMetric;
  value: number;
};

export type ObjectiveOption = {
  id: string;
  group: ObjectiveGroup;
  kind: ObjectiveKind;
  label: string;
  /**
   * La regla en una frase, tal cual está en el catálogo (`ObjectiveDefinition`); en
   * `imparable` lleva el tope efectivo de días de la ventana.
   */
  description: string;
  metric: ObjectiveMetric;
  /**
   * Puntos que otorga poseerlo, ya con los overrides del ruleset aplicado.
   *
   * En `victorias` es el precio **por victoria** (`ruleset.pointsPerWin`), porque el
   * objetivo se repite: los puntos de un beneficiario son `points × count`. En
   * `imparable` es el tope efectivo: los días de `ruleset.window`.
   *
   * En los objetivos con `pointsPerUnit` es el **premio máximo**, el mismo que publica
   * la tarjeta; lo cobrado va en `beneficiaries` (ver `ObjectiveDefinition.points`).
   */
  points: number;
  /**
   * Puntos por unidad de los objetivos que cobran así (`ObjectiveDefinition.pointsPerUnit`).
   *
   * Opcional y ausente en el resto: así el snapshot guardado no engorda con un `null`
   * por cada objetivo que no cobra por unidad.
   */
  pointsPerUnit?: number;
  /** Cabeza de familia del objetivo (`ObjectiveDefinition.parent`). */
  parent: string | null;
  /**
   * Poseedor único; `null` si nadie cumple. **Solo en competiciones**: en un logro
   * es siempre `null`, porque lo cobra cualquiera que cumpla (ver
   * `beneficiaries`).
   */
  holder: ObjectiveContender | null;
  /**
   * **Todos** los contendientes, ordenados por la cadena de desempate.
   *
   * Va entero, sin acotar: quien pinta decide cuánto enseña y con qué paginación.
   * No se rellena con jugadores a cero: solo entra quien tiene al menos una partida
   * dentro del objetivo. El poseedor **no** se pone el primero: aparece donde le
   * deja su métrica y lo marca `holder`.
   */
  ranking: ObjectiveContender[];
  /**
   * Quién ha completado un **logro**, con sus puntos. Vacío en las competiciones.
   * Es la lista que pinta el check de "conseguido" en la ficha de un participante
   * y el reparto de puntos.
   */
  beneficiaries: ObjectiveBeneficiary[];
  /**
   * Umbral del logro, listo para una barra de avance; `null` en las
   * competiciones.
   */
  target: ObjectiveTarget | null;
};

export type ObjectiveView = {
  ruleSetVersion: number;
  /** Etiqueta de la regla activa, la misma que guarda el desglose. */
  rule: string;
  /** Puntos por victoria clasificatoria del ruleset activo. */
  pointsPerWin: number;
  /**
   * Ventana del torneo (`[from, to)` sobre `Match.startedAt`), tal cual está en el
   * ruleset activo: instantes ISO-8601 UTC, `to` a `null` si está abierta por la
   * derecha.
   */
  window: ScoringWindow;
  /**
   * Pool de mapas activo, el mismo que resuelve `por-tierra-y-agua`. Se publica
   * para que la interfaz pueda listar los mapas del objetivo sin volver a leer
   * `Setting`.
   */
  mapPool: string[];
  /**
   * En orden estable: por grupo (`actividad` → `civilizacion`) y, dentro de cada
   * uno, por el orden de la lista (las cabezas de familia antes que sus hijos,
   * civilizaciones por `id`).
   */
  options: ObjectiveOption[];
};

/* -------------------------------------------------------------------------- */
/* Snapshot de la vista en `Setting`                                           */
/* -------------------------------------------------------------------------- */

/**
 * Versión de la **forma** del snapshot de `Setting["scoring.objectives"]`.
 *
 * Sube cuando cambia la forma de `ObjectiveView` y también cuando un documento
 * guardado dejaría de ser cierto aunque su forma siga siendo válida: un catálogo con
 * objetivos nuevos, por ejemplo, que un snapshot anterior no lleva. Un documento con
 * otra marca se rechaza y la vista se recalcula en vivo, que es lo que permite
 * desplegar una vista nueva sin que el primer lector interprete mal un documento
 * guardado antes.
 *
 * La v3 es el segundo caso: la forma de `ObjectiveView` no cambia, pero el catálogo
 * pasa de 83 a 88 objetivos (los cinco del *summary*), así que un snapshot v2 —que
 * no los tiene— se rechaza en vez de publicarse sin ellos. La v4 vuelve a ser el
 * mismo caso: el catálogo pasa de 88 a 94 con Vikingos y Escoceses, y un snapshot v3
 * no lleva sus objetivos. La v5 es la del catálogo de la prueba de concepto de
 * objetivos con subobjetivos (120 objetivos, familia `maestro`) y la del campo
 * `pointsPerUnit`, que un snapshot v4 no lleva. La v6 es la del catálogo de 122
 * objetivos con las familias de hazañas (`avance-relampago` y `tira-y-afloja`), que
 * un snapshot v5 no lleva. La v7 no cambia la forma, pero invalida los snapshots
 * anteriores porque `imbatible` y `ansioso` pasan a publicar la racha actual como
 * progreso mientras no están conseguidos; un snapshot v6 guardaba la racha más larga
 * y mostraría el valor viejo hasta el siguiente recálculo. La v8 tampoco cambia
 * la forma, pero invalida los snapshots anteriores porque cambia la cadena de
 * desempate de los objetivos: la antigüedad pasa por delante de las victorias
 * totales y un snapshot v7 conservaba el ranking con el orden viejo. La v9 tampoco
 * cambia la forma, pero invalida los snapshots anteriores porque el tope de
 * `imparable` pasa a depender de la ventana del torneo: un snapshot v8 conservaba
 * sus puntos y su descripción con el tope fijo de 14. La v10 tampoco cambia la
 * forma, pero invalida los snapshots anteriores porque el nombre visible de los
 * `masterizando-*` pasa de «Masterizando <civ>» a «Dominador <civ>»: un snapshot
 * v9 conservaría el label antiguo.
 */
export const OBJECTIVES_SNAPSHOT_VERSION = 10;

/**
 * La vista de objetivos tal y como se guarda: `ObjectiveView` más la marca de forma
 * y la huella de contenido.
 *
 * La escribe `recomputeScores()` en su transacción, y de ahí que las páginas puedan
 * leerla en vez de barrer todas las clasificatorias y recomputar el catálogo en JS
 * en cada visita (ver `docs/OPERACION.md`, "El límite de CPU del plan Free").
 */
export type ObjectivesSnapshot = ObjectiveView & {
  snapshotVersion: number;
  fingerprint: string;
};

/**
 * Huella de contenido de una vista, para decidir si hay que reescribir el snapshot.
 *
 * FNV-1a de 32 bits en JS puro: `node:crypto` no está garantizado en el runtime de
 * los Workers y aquí no hace falta resistencia a colisiones —que dos vistas
 * distintas compartan huella solo significa saltarse una reescritura, que se
 * recupera en la siguiente pasada—. El hash va sobre la **serialización canónica
 * que producimos aquí** (un objeto con el orden de campos fijo), nunca sobre lo que
 * devuelve Postgres: `jsonb` normaliza el orden de las claves, así que comparar el
 * JSON guardado con el nuevo daría siempre distinto. La marca de forma entra en el
 * hash para que subir `OBJECTIVES_SNAPSHOT_VERSION` fuerce una reescritura.
 */
export function objectivesSnapshotFingerprint(view: ObjectiveView): string {
  const canonical = JSON.stringify({
    snapshotVersion: OBJECTIVES_SNAPSHOT_VERSION,
    ruleSetVersion: view.ruleSetVersion,
    rule: view.rule,
    pointsPerWin: view.pointsPerWin,
    window: view.window,
    mapPool: view.mapPool,
    options: view.options,
  });
  let hash = 0x811c9dc5;

  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Valida el documento guardado en `Setting["scoring.objectives"]`.
 *
 * Puro y deliberadamente **poco estricto**: corre en cada visita, así que solo
 * comprueba lo que hace falta para no mentir —la marca de forma, la versión de las
 * reglas (un bump invalida el snapshot) y que cada opción traiga `id`, `ranking` y
 * `beneficiaries`— y deja pasar el resto sin recorrerlo a fondo. Devuelve `null` si
 * algo no cuadra; quien llama cae entonces al cómputo en vivo.
 *
 * La versión de reglas esperada llega **como argumento** y no se importa de
 * `scoring.ts` a propósito: `scoring.ts` ya importa este módulo, y traer aquí un
 * valor suyo cerraría un ciclo entre los dos (ver el docblock del módulo).
 */
export function readObjectivesSnapshotValue(
  value: unknown,
  ruleSetVersion: number,
): ObjectiveView | null {
  if (!isRecord(value)) {
    return null;
  }

  if (value.snapshotVersion !== OBJECTIVES_SNAPSHOT_VERSION) {
    return null;
  }

  if (value.ruleSetVersion !== ruleSetVersion) {
    return null;
  }

  const { rule, pointsPerWin, window, mapPool, options } = value;

  if (typeof rule !== "string" || typeof pointsPerWin !== "number") {
    return null;
  }

  if (!isRecord(window) || typeof window.from !== "string") {
    return null;
  }

  if (window.to !== null && typeof window.to !== "string") {
    return null;
  }

  if (!Array.isArray(mapPool) || !Array.isArray(options)) {
    return null;
  }

  // Solo la forma mínima de cada opción: validar el ranking y los beneficiarios
  // entero costaría tanto como recomputarlos, que es justo lo que se evita.
  for (const option of options) {
    if (
      !isRecord(option) ||
      typeof option.id !== "string" ||
      !Array.isArray(option.ranking) ||
      !Array.isArray(option.beneficiaries)
    ) {
      return null;
    }
  }

  return {
    ruleSetVersion,
    rule,
    pointsPerWin,
    window: { from: window.from, to: window.to },
    mapPool: mapPool.filter((item): item is string => typeof item === "string"),
    options: options as ObjectiveOption[],
  };
}

export type ObjectiveGroupLabel = Record<ObjectiveGroup, string>;

/** Rótulos de grupo para la interfaz; el orden es el de `ObjectiveGroup`. */
export const OBJECTIVE_GROUP_LABELS: ObjectiveGroupLabel = {
  actividad: "Actividad",
  racha: "Racha",
  hazanas: "Hazañas",
  formato: "Formatos",
  civilizacion: "Civilizaciones",
};

/** Formatos de partida que reconocen los objetivos `rey-*`. */
export const FORMAT_IDS = ["1v1", "2v2", "3v3", "4v4"] as const;

export type FormatId = (typeof FORMAT_IDS)[number];

/** Puntos de un `rey-*`, los mismos para los cuatro formatos. */
const REY_POINTS = 90;

/** Puntos de un `masterizando-<civ>`. */
const MASTERIZANDO_POINTS = 75;

/** Puntos de un `lider-<civ>`. */
const LIDER_POINTS = 9;

/**
 * Puntos de un `acolito-<civ>`. La hoja de la organización dice 4,5 y se redondea al
 * entero normal porque `PlayerScore.total` es `Int` y el panel solo admite enteros.
 */
const ACOLITO_POINTS = 5;

/**
 * Familia `maestro`: un subobjetivo por civilización que paga **por unidad** —
 * `MAESTRO_POINTS_PER_WIN` por victoria hasta `MAESTRO_WINS_PER_CIV`— y un bonus
 * global (`MAESTRO_BONUS`) cuando las 25 civilizaciones están completas.
 *
 * Es la prueba de concepto de objetivos con subobjetivos que cobran por unidad: el
 * `points` del hijo es el premio máximo (5), no lo que paga de una vez.
 */
const MAESTRO_WINS_PER_CIV = 5;
const MAESTRO_POINTS_PER_WIN = 1;
const MAESTRO_BONUS = 50;
/** Prefijo de los hijos. La cabeza se llama `maestro` a secas: no lleva guion. */
const MAESTRO_CHILD_PREFIX = "maestro-";

/** Ids de familia y de los logros globales. */
export const POLIFACETICO_ID = "polifacetico";
export const JUGON_ID = "jugon";
export const MAESTRO_ID = "maestro";
export const IMPARABLE_ID = "imparable";
export const POR_TIERRA_ID = "por-tierra-y-agua";
export const VICTORIAS_ID = "victorias";
export const ANSIOSO_ID = "ansioso";
export const TIRA_Y_AFLOJA_ID = "tira-y-afloja";
export const AVANCE_RELAMPAGO_ID = "avance-relampago";
export const FAST_FEUDAL_ID = "avance-relampago-feudal";
export const FAST_CASTLE_ID = "avance-relampago-castillos";
export const FAST_IMPERIAL_ID = "avance-relampago-imperial";
export const DEFENDER_ID = "defensor-del-pueblo";

/**
 * Frase de desempate de las **competiciones**: es el desempate 2 de
 * `docs/OBJETIVOS.md` dicho en una línea para la tarjeta.
 *
 * Se escribe aquí y no en cada descripción porque es la misma regla para todas
 * (`loco-por-ganar`, `bienhadado`, los `rey-*` y los `masterizando-*`) y porque es
 * la interfaz la que la enseña: una copia por objetivo acabaría diciendo cosas
 * distintas del mismo desempate.
 */
const TIE_BREAK = "En caso de empate, lo cobra quien alcanzó esa cifra antes.";

/**
 * Umbrales de los logros. Son **fijos** (están en `docs/OBJETIVOS.md`), a
 * diferencia de los mínimos configurables que tenía el catálogo anterior: por eso
 * viven como constantes y no en `Setting`.
 */
const WINS_PER_CIV = 3;
const MATCHES_PER_CIV = 3;
const MATCHES_PER_MAP = 3;
const IMBATIBLE_STREAK = 5;
/**
 * Respaldo del tope de `imparable` para una ventana abierta (`to: null`) o
 * ilegible: no es el valor de una edición, sino el que evita quedarse sin tope
 * cuando no se puede medir la duración del torneo. El tope efectivo es
 * `imparableDays(ruleset.window)`.
 */
export const IMPARABLE_FALLBACK_DAYS = 14;
/** Duración de una partida corta (`agresor`) y larga (`estratega`), en segundos. */
const SHORT_MATCH_SECONDS = 600;
const LONG_MATCH_SECONDS = 1200;

/**
 * Umbrales de los objetivos que se cobran con el **summary** de la partida.
 *
 * Salen de `Match.apm`, `Match.feudalAgeSeconds` (y compañía) y de los aldeanos
 * perdidos, que los rellena `src/lib/aoe4world/summary.ts`: la partida no los trae
 * en el listado, así que hasta que ese paso no ha corrido estas constantes no
 * tienen con qué cumplirse. Están aquí y no en `Setting` por lo mismo que el resto
 * de umbrales: son fijos y están en `docs/OBJETIVOS.md`.
 */
const APM_THRESHOLD = 120;
const ANSIOSO_STREAK = 3;
/** Segundos de los tres `avance-relampago-*`: 4, 9 y 16 minutos. */
const FAST_FEUDAL_SECONDS = 240;
const FAST_CASTLE_SECONDS = 540;
const FAST_IMPERIAL_SECONDS = 960;
/** Partidas que hay que cumplir para cobrar una hazaña: una basta. */
const HAZANA_MATCHES = 1;
/**
 * Subobjetivos de la familia `avance-relampago`: los tres avances (Feudal,
 * Castillos e Imperial). El padre paga el extra cuando están los tres.
 */
const AVANCE_RELAMPAGO_STEPS = 3;
/**
 * Subobjetivos de la familia `tira-y-afloja`: las partidas cortas (`agresor`) y
 * largas (`estratega`). El padre paga el extra cuando están los dos.
 */
const TIRA_Y_AFLOJA_STEPS = 2;
/** Umbrales de `defensor-del-pueblo`: partida larga y bajas de aldeanos. */
const DEFENDER_MATCH_SECONDS = 900;
const DEFENDER_VILLAGERS_LOST = 3;
const DEFENDER_GILDED_LOST = 2;
const DEFENDER_MOUNTED_LOST = 1;

/**
 * Los objetivos en orden de presentación.
 *
 * El `id` es estable y forma parte de la configuración guardada en `Setting`
 * (`scoring.ruleset.objectives`) y del desglose de `PlayerScore`: renombrarlo deja
 * huérfanos los puntos ya publicados.
 *
 * Dentro del grupo `civilizacion` el orden respeta la jerarquía: primero las 25
 * `masterizando-<civ>` (competiciones), después la cabeza `polifacetico` seguida
 * de sus 25 `lider-<civ>`, luego `jugon` seguida de sus 25 `acolito-<civ>` y, al
 * final, la familia de la prueba de concepto: la cabeza `maestro` seguida de sus 25
 * `maestro-<civ>`. Las otras familias del catálogo son de hazañas: `avance-relampago`
 * va antes de sus tres hijos (`avance-relampago-feudal`, `-castillos` e
 * `-imperial`) y `tira-y-afloja` antes de `agresor` y `estratega`.
 */
export const OBJECTIVE_DEFINITIONS: readonly ObjectiveDefinition[] = [
  {
    id: "loco-por-ganar",
    group: "actividad",
    kind: "competition",
    label: "Loco por ganar",
    description: `El jugador con más partidas clasificatorias jugadas en el torneo. ${TIE_BREAK}`,
    metric: "partidas",
    points: 25,
    parent: null,
    target: null,
  },
  {
    id: IMPARABLE_ID,
    group: "actividad",
    kind: "achievement",
    label: "Imparable",
    description:
      "Juega al menos una partida clasificatoria cada día natural: 1 punto por día, hasta la duración del torneo.",
    metric: "dias",
    // Respaldo; el valor efectivo sale de `effectiveObjectivePoints()` y de la ventana.
    points: IMPARABLE_FALLBACK_DAYS,
    parent: null,
    target: IMPARABLE_FALLBACK_DAYS,
  },
  /**
   * El objetivo de ganar partidas.
   *
   * Es el único objetivo **sin tope**: paga los puntos por victoria de la regla
   * activa por cada victoria clasificatoria, así que su `points` (2) es solo
   * documental y el valor real es **siempre** `ruleset.pointsPerWin`. El motor lee
   * la fuente única —`ruleset.pointsPerWin`— e **ignora** un
   * `ruleset.objectives["victorias"]` si alguien llegara a guardarlo, que es lo que
   * impide tener dos verdades sobre lo que vale una victoria.
   *
   * Por eso tampoco entra en la **suma nominal** del catálogo (ver
   * `hasFixedPrize`): su reparto dependería de cuántas victorias sume el torneo.
   */
  {
    id: VICTORIAS_ID,
    group: "actividad",
    kind: "achievement",
    label: "Victorias",
    description:
      "Cada victoria clasificatoria paga los puntos por victoria de la regla activa, sin tope.",
    metric: "victorias",
    points: 2,
    parent: null,
    // Sin tope: el objetivo se repite con cada victoria y no se completa nunca.
    target: null,
  },
  {
    id: "bienhadado",
    group: "racha",
    kind: "competition",
    label: "Bienhadado",
    description: `La racha de victorias seguidas más larga del torneo. ${TIE_BREAK}`,
    metric: "racha",
    points: 100,
    parent: null,
    target: null,
  },
  {
    id: "imbatible",
    group: "racha",
    kind: "achievement",
    label: "Imbatible",
    description: `Encadena una racha de ${IMBATIBLE_STREAK} victorias seguidas.`,
    metric: "racha",
    points: 32,
    parent: null,
    target: IMBATIBLE_STREAK,
  },
  {
    id: ANSIOSO_ID,
    group: "racha",
    kind: "achievement",
    label: "Ansioso",
    description: `Encadena una racha de ${ANSIOSO_STREAK} partidas clasificatorias seguidas con ${APM_THRESHOLD} APM o más.`,
    // Racha de **partidas** por encima del umbral de APM, no de victorias: la
    // métrica `racha` la reservan las rachas de victorias (`bienhadado`,
    // `imbatible`), y las unidades de la interfaz no pueden mentir aquí.
    metric: "racha-partidas",
    points: 6,
    parent: null,
    target: ANSIOSO_STREAK,
  },
  {
    id: TIRA_Y_AFLOJA_ID,
    group: "hazanas",
    kind: "achievement",
    label: "Tira y afloja",
    description: `Se completa al ganar ${WINS_PER_CIV} partidas de menos de ${SHORT_MATCH_SECONDS / 60} minutos (Agresor) y ${WINS_PER_CIV} partidas de más de ${LONG_MATCH_SECONDS / 60} minutos (Estratega).`,
    metric: "subobjetivos",
    points: 24,
    parent: null,
    target: TIRA_Y_AFLOJA_STEPS,
  },
  {
    id: "agresor",
    group: "hazanas",
    kind: "achievement",
    label: "Agresor",
    description: `Gana al menos ${WINS_PER_CIV} partidas de menos de 10 minutos.`,
    metric: "victorias",
    points: 24,
    parent: TIRA_Y_AFLOJA_ID,
    target: WINS_PER_CIV,
  },
  {
    id: "estratega",
    group: "hazanas",
    kind: "achievement",
    label: "Estratega",
    description: `Gana al menos ${WINS_PER_CIV} partidas de más de 20 minutos.`,
    metric: "victorias",
    points: 24,
    parent: TIRA_Y_AFLOJA_ID,
    target: WINS_PER_CIV,
  },
  {
    id: AVANCE_RELAMPAGO_ID,
    group: "hazanas",
    kind: "achievement",
    label: "Avance relámpago",
    description:
      "Se completa al lograr los tres avances relámpago: Feudal, Castillos e Imperial.",
    metric: "subobjetivos",
    points: 9,
    parent: null,
    target: AVANCE_RELAMPAGO_STEPS,
  },
  {
    id: FAST_FEUDAL_ID,
    group: "hazanas",
    kind: "achievement",
    label: "Avance relámpago: Feudal",
    description: `Llega a la Edad Feudal antes de ${FAST_FEUDAL_SECONDS / 60} minutos en una partida clasificatoria.`,
    metric: "partidas",
    points: 3,
    parent: AVANCE_RELAMPAGO_ID,
    target: HAZANA_MATCHES,
  },
  {
    id: FAST_CASTLE_ID,
    group: "hazanas",
    kind: "achievement",
    label: "Avance relámpago: Castillos",
    description: `Llega a la Edad de los Castillos antes de ${FAST_CASTLE_SECONDS / 60} minutos en una partida clasificatoria.`,
    metric: "partidas",
    points: 6,
    parent: AVANCE_RELAMPAGO_ID,
    target: HAZANA_MATCHES,
  },
  {
    id: FAST_IMPERIAL_ID,
    group: "hazanas",
    kind: "achievement",
    label: "Avance relámpago: Imperial",
    description: `Llega a la Edad Imperial antes de ${FAST_IMPERIAL_SECONDS / 60} minutos en una partida clasificatoria.`,
    metric: "partidas",
    points: 9,
    parent: AVANCE_RELAMPAGO_ID,
    target: HAZANA_MATCHES,
  },
  {
    id: DEFENDER_ID,
    group: "hazanas",
    kind: "achievement",
    label: "Defensor del pueblo",
    description: `Termina una partida de ${DEFENDER_MATCH_SECONDS / 60} minutos o más perdiendo menos de ${DEFENDER_VILLAGERS_LOST} aldeanos, menos de ${DEFENDER_GILDED_LOST} aldeanos dorados y ningún aldeano montado.`,
    metric: "partidas",
    points: 12,
    parent: null,
    target: HAZANA_MATCHES,
  },
  {
    id: POR_TIERRA_ID,
    group: "hazanas",
    kind: "achievement",
    label: "Por tierra y agua",
    description: `Juega al menos ${MATCHES_PER_MAP} partidas en cada mapa del pool activo.`,
    metric: "mapas",
    // 40,5 en la hoja de la organización: entero porque `PlayerScore.total` es `Int`.
    points: 41,
    parent: null,
    // El umbral es el tamaño del pool activo, que solo se conoce al calcular.
    target: null,
  },
  ...FORMAT_IDS.map((format) => ({
    id: `rey-${format}`,
    group: "formato" as const,
    kind: "competition" as const,
    label: `Rey del ${format}`,
    description: `El jugador con más victorias jugando en formato ${format}. ${TIE_BREAK}`,
    metric: "victorias" as const,
    points: REY_POINTS,
    parent: null,
    target: null,
  })),
  ...CIVILIZATIONS.map((civ) => ({
    id: `masterizando-${civ.id}`,
    group: "civilizacion" as const,
    kind: "competition" as const,
    label: `Dominador ${civ.name}`,
    description: `El jugador con más victorias con ${civ.name}. ${TIE_BREAK}`,
    metric: "victorias" as const,
    points: MASTERIZANDO_POINTS,
    parent: null,
    target: null,
  })),
  {
    id: POLIFACETICO_ID,
    group: "civilizacion",
    kind: "achievement",
    label: "Polifacético",
    description: `Gana al menos ${WINS_PER_CIV} partidas con cada una de las ${CIVILIZATIONS.length} civilizaciones.`,
    metric: "civilizaciones",
    // Importe de la propuesta de la organización para el extra por totalidad: no
    // sale de redondear el decimal de la hoja, sino que es la cifra pactada para la
    // familia.
    points: 134,
    parent: null,
    target: CIVILIZATION_IDS.length,
  },
  ...CIVILIZATIONS.map((civ) => ({
    id: `lider-${civ.id}`,
    group: "civilizacion" as const,
    kind: "achievement" as const,
    label: `Líder ${civ.name}`,
    description: `Gana al menos ${WINS_PER_CIV} partidas con ${civ.name}.`,
    metric: "victorias" as const,
    points: LIDER_POINTS,
    parent: POLIFACETICO_ID,
    target: WINS_PER_CIV,
  })),
  {
    id: JUGON_ID,
    group: "civilizacion",
    kind: "achievement",
    label: "Jugón",
    description: `Juega al menos ${MATCHES_PER_CIV} partidas con cada una de las ${CIVILIZATIONS.length} civilizaciones.`,
    metric: "civilizaciones",
    // Importe de la propuesta de la organización para el extra por totalidad: no
    // sale de redondear el decimal de la hoja, sino que es la cifra pactada para la
    // familia.
    points: 69,
    parent: null,
    target: CIVILIZATION_IDS.length,
  },
  ...CIVILIZATIONS.map((civ) => ({
    id: `acolito-${civ.id}`,
    group: "civilizacion" as const,
    kind: "achievement" as const,
    label: `Acólito ${civ.name}`,
    description: `Juega al menos ${MATCHES_PER_CIV} partidas con ${civ.name}.`,
    metric: "partidas" as const,
    points: ACOLITO_POINTS,
    parent: JUGON_ID,
    target: MATCHES_PER_CIV,
  })),
  /**
   * Prueba de concepto de objetivos con subobjetivos que cobran por unidad.
   *
   * El padre no paga hasta que **todas** las civilizaciones llegan a
   * `MAESTRO_WINS_PER_CIV`; los hijos pagan `MAESTRO_POINTS_PER_WIN` por victoria
   * desde la primera, con tope de `MAESTRO_WINS_PER_CIV`. El total nominal de la
   * familia es 25 × 5 + 50 = 175.
   */
  {
    id: MAESTRO_ID,
    group: "civilizacion",
    kind: "achievement",
    label: "Maestro de todas las civilizaciones",
    description: `Gana al menos ${MAESTRO_WINS_PER_CIV} partidas con cada una de las ${CIVILIZATIONS.length} civilizaciones: cada victoria con una civilización paga ${MAESTRO_POINTS_PER_WIN} punto hasta ${MAESTRO_WINS_PER_CIV}, y completar las ${CIVILIZATIONS.length} suma ${MAESTRO_BONUS}.`,
    metric: "civilizaciones",
    points: MAESTRO_BONUS,
    parent: null,
    target: CIVILIZATION_IDS.length,
  },
  ...CIVILIZATIONS.map((civ) => ({
    id: `${MAESTRO_CHILD_PREFIX}${civ.id}`,
    group: "civilizacion" as const,
    kind: "achievement" as const,
    label: `Maestro ${civ.name}`,
    description: `Cada victoria con ${civ.name} paga ${MAESTRO_POINTS_PER_WIN} punto, hasta ${MAESTRO_WINS_PER_CIV}.`,
    metric: "victorias" as const,
    points: MAESTRO_WINS_PER_CIV * MAESTRO_POINTS_PER_WIN,
    pointsPerUnit: MAESTRO_POINTS_PER_WIN,
    parent: MAESTRO_ID,
    target: MAESTRO_WINS_PER_CIV,
  })),
];

/** Total de objetivos del catálogo. */
export const OBJECTIVE_COUNT = OBJECTIVE_DEFINITIONS.length;

/**
 * Los ids del catálogo.
 *
 * Lo usan los historiales para filtrar en la consulta las filas cuyo `objectiveId` ya no
 * existe en el catálogo —solo puede pasar si alguien insertó a mano—, de modo que el
 * recuento que decide la ventana y las filas que se publican cuenten lo mismo.
 */
export const OBJECTIVE_IDS: readonly string[] = OBJECTIVE_DEFINITIONS.map(
  (definition) => definition.id,
);

/**
 * ¿El objetivo reparte un **premio fijo**, de los que cuenta la suma nominal de
 * `docs/OBJETIVOS.md`?
 *
 * Solo `victorias` no lo es: paga `ruleset.pointsPerWin` por cada victoria y no
 * tiene tope, así que sumar su `points` del catálogo diría que el torneo reparte una
 * cifra que no reparte. Los demás logros sí tienen un tope (`imparable`, un punto
 * por día hasta la duración de la ventana; `por-tierra-y-agua`, uno por mapa) y las
 * competiciones, un único premio.
 *
 * `por-tierra-y-agua` se reconoce por su id y no por `target` porque su tope es el
 * tamaño del pool activo y solo se conoce al calcular. En una `ObjectiveOption` ya
 * resuelta el mismo criterio se lee en `kind === "achievement" && target === null`.
 */
export function hasFixedPrize(definition: ObjectiveDefinition): boolean {
  return (
    definition.kind === "competition" ||
    definition.target !== null ||
    definition.id === POR_TIERRA_ID
  );
}

/** Puntos por defecto de cada objetivo, indexados por id. */
export const OBJECTIVE_POINTS: Record<string, number> = Object.fromEntries(
  OBJECTIVE_DEFINITIONS.map((definition) => [definition.id, definition.points]),
);

const MS_PER_DAY = 86_400_000;

/**
 * Duración en días naturales de la ventana del torneo, que es el tope de
 * `imparable`: un punto por cada día natural jugado, con el torneo como máximo.
 *
 * Redondea al entero más cercano porque una ventana puede empezar y acabar a
 * cualquier hora y lo que cuenta es el número de días de torneo; nunca baja de 1.
 * Una ventana abierta (`to: null`), con fechas ilegibles o con `to <= from` cae
 * al respaldo de `IMPARABLE_FALLBACK_DAYS`, que evita un tope imposible de calcular.
 */
export function imparableDays(window: { from: string; to: string | null }): number {
  if (window.to === null) {
    return IMPARABLE_FALLBACK_DAYS;
  }

  const from = Date.parse(window.from);
  const to = Date.parse(window.to);

  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    return IMPARABLE_FALLBACK_DAYS;
  }

  return Math.max(1, Math.round((to - from) / MS_PER_DAY));
}

/**
 * Puntos efectivos de un objetivo con las reglas activas.
 *
 * Es la fuente única que usan el motor, el panel y los lectores públicos. Dos
 * objetivos ignoran su override guardado en `ruleset.objectives`:
 * - `victorias` paga `ruleset.pointsPerWin` por victoria;
 * - `imparable` paga un punto por día con el tope de días de `ruleset.window`.
 *
 * El resto usa el override del ruleset si existe y, si no, el valor del catálogo.
 */
export function effectiveObjectivePoints(
  definition: ObjectiveDefinition,
  ruleset: ScoringRuleset,
): number {
  if (definition.id === VICTORIAS_ID) {
    return ruleset.pointsPerWin;
  }

  if (definition.id === IMPARABLE_ID) {
    return imparableDays(ruleset.window);
  }

  return ruleset.objectives[definition.id] ?? definition.points;
}

/**
 * Descripción efectiva de un objetivo con las reglas activas.
 *
 * Solo `imparable` depende de la ventana: su tope de días se escribe en la frase
 * para no anunciar un número fijo que no sea el del torneo. El resto devuelve la
 * descripción del catálogo tal cual.
 */
export function objectiveDescription(
  definition: ObjectiveDefinition,
  ruleset: ScoringRuleset,
): string {
  if (definition.id === IMPARABLE_ID) {
    return `Juega al menos una partida clasificatoria cada día natural: 1 punto por día, hasta ${imparableDays(ruleset.window)}.`;
  }

  return definition.description;
}

/**
 * Las definiciones del catálogo indexadas por id.
 *
 * Es un `Map` a nivel de módulo (el catálogo es una constante del código) y tiene
 * que ir **después** de `OBJECTIVE_DEFINITIONS`: se construye al cargar el módulo.
 * Lo usan las preguntas que llegan con un id y no con la definición delante
 * (`objectiveRepeatable`).
 */
const DEFINITIONS_BY_ID: ReadonlyMap<string, ObjectiveDefinition> = new Map(
  OBJECTIVE_DEFINITIONS.map((definition) => [definition.id, definition]),
);

/**
 * La forma de cobrar de cada id del catálogo, indexada por id.
 *
 * Es un `Map` a nivel de módulo (el catálogo es una constante del código) y tiene
 * que ir **después** de `OBJECTIVE_DEFINITIONS`: se construye al cargar el módulo.
 */
const KINDS_BY_ID: ReadonlyMap<string, ObjectiveKind> = new Map(
  OBJECTIVE_DEFINITIONS.map((definition) => [definition.id, definition.kind]),
);

/**
 * La forma de cobrar de un id del catálogo: competición, logro, o `null` si el id
 * no está en el catálogo.
 *
 * Se pregunta **por id** y no por definición porque quien pregunta lo tiene por id:
 * el motor reparte los objetivos cobrados como `ObjectiveAwarded` (id y jugador, sin
 * la definición delante), y los dos registros que se reparten ese `awarded` —el
 * espejo de logros (`ObjectiveEvent`) y el registro de poseedores de competiciones
 * (`ObjectiveLeadEvent`)— tienen que decidir cuál les toca sin volver a recorrer el
 * catálogo.
 *
 * Un id que no está en el catálogo (solo puede venir de una fila escrita a mano) no
 * pertenece a ninguno de los dos y no se anota en ninguno.
 */
export function objectiveKind(id: string): ObjectiveKind | null {
  return KINDS_BY_ID.get(id) ?? null;
}

/**
 * ¿El objetivo se puede cobrar más de una vez por el mismo jugador?
 *
 * Hoy `victorias` (una por victoria), `imparable` (una por día) y los que cobran
 * **por unidad** (`pointsPerUnit`, como los `maestro-<civ>`). El resto de logros se
 * cobran una vez y las competiciones las posee un único jugador.
 */
export function objectiveRepeatable(id: string): boolean {
  if (id === VICTORIAS_ID || id === IMPARABLE_ID) {
    return true;
  }

  return DEFINITIONS_BY_ID.get(id)?.pointsPerUnit !== undefined;
}

/**
 * Lo que un jugador cobra por **un** objetivo: importe real y repeticiones.
 *
 * Va junto al id y no en una lista aparte porque las dos cosas definen la misma
 * fila del resumen (`2 x Imparable +2`), y separarlas obligaría a cruzar dos listas
 * en cada lector.
 */
export type ObjectiveAwardEntry = {
  /** Puntos cobrados de verdad, ya con el tope o el precio por unidad aplicado. */
  points: number;
  /** Veces que se ha conseguido: días, victorias o `1` si no se repite. */
  count: number;
};

export type ObjectiveAward = {
  /** Puntos que suma el jugador por objetivos. */
  points: number;
  /** Ids de los objetivos que posee o ha completado, en orden de presentación. */
  earned: string[];
  /**
   * El importe real y las repeticiones de cada id de `earned`, indexado por id.
   *
   * `earned` da los ids en orden; aquí está lo que hay que pintar de cada uno. Se
   * guarda en el desglose de `PlayerScore` para que la clasificación publicada no
   * tenga que reconstruir lo que cobró `imparable` (1 por día, con el tope de la
   * ventana) a partir del precio del catálogo, que es solo el respaldo.
   */
  awards: Record<string, ObjectiveAwardEntry>;
};

/**
 * Un objetivo cobrado por un jugador, visto desde el motor.
 *
 * Va en `awarded` y no en `ObjectiveOption` a propósito: es lo que consumen los dos
 * registros del historial —el espejo de logros (`ObjectiveEvent`, escrito por
 * `reconcileObjectiveEvents()`) y el log de poseedores de competiciones
 * (`ObjectiveLeadEvent`, escrito por `reconcileObjectiveLeadEvents()`), los dos en
 * `scoring.ts`— y `/objetivos` no tiene por qué enterarse de que existen esas
 * tablas. En una competición hay una entrada; en un logro, una por beneficiario.
 */
export type ObjectiveAwarded = {
  /** Id estable del objetivo (`loco-por-ganar`, `lider-japanese`…). */
  id: string;
  /** `Player.id` de quien lo cobra. */
  playerId: string;
};

export type ObjectivesComputation = {
  options: ObjectiveOption[];
  /** Solo aparece quien cobra al menos un objetivo. */
  pointsByPlayer: Map<string, ObjectiveAward>;
  /** Cuántos objetivos tienen al menos un beneficiario hoy. */
  holders: number;
  /** Un objetivo cobrado por jugador; alimenta el registro de hitos. */
  awarded: ObjectiveAwarded[];
};

/** Cliente con la única consulta que necesita este módulo (`db` o una `tx`). */
export type ObjectiveQueryClient = Pick<Prisma.TransactionClient, "$queryRaw">;

export type ObjectiveMatchRow = {
  playerId: string;
  profileId: number;
  name: string;
  avatarUrl: string | null;
  rankLevel: string | null;
  mode: string | null;
  result: string;
  civ: string | null;
  civRandomized: boolean;
  map: string | null;
  durationSeconds: number | null;
  /**
   * Métricas del summary de la partida (`src/lib/aoe4world/summary.ts`). `null`
   * significa "**no hay summary**", no cero: una partida sin summary no puede
   * contar como una sin aldeanos perdidos ni romper una racha por APM bajo.
   * `apm` es la marca de que hay summary.
   */
  apm: number | null;
  feudalAgeSeconds: number | null;
  castleAgeSeconds: number | null;
  imperialAgeSeconds: number | null;
  villagersLost: number | null;
  gildedVillagersLost: number | null;
  mountedVillagersLost: number | null;
  gameId: string;
  leaderboard: string;
  kind: string | null;
  /**
   * ¿La victoria paga los `pointsPerWin` del objetivo `Victorias` y el bono de un
   * evento? Es `paysVictoryPoints()` de `ranked-match.ts`: `false` en una partida
   * que el portador de un objeto pendiente jugó con la desventaja sin cumplir. La
   * partida **cuenta igual** para el resto de objetivos, `matches`, `streak` y los
   * desempates; solo no cobra la victoria.
   */
  paysVictoryPoints: boolean;
  /**
   * `Match.startedAt` en milisegundos.
   *
   * Lo usan los eventos puntuales, que cuentan por **cuándo empezó** la partida (el
   * mismo criterio que la ventana del torneo) y no por cuándo terminó. Viaja como
   * número por el mismo motivo que `finishedAtMs`: evita discutir con la zona
   * horaria de la sesión al cruzar tiempos.
   */
  startedAtMs: number;
  finishedAtMs: number;
};

/**
 * Partidas clasificatorias de los jugadores aprobados, con lo que hace falta
 * para los objetivos, en una sola sentencia.
 *
 * Qué es una partida clasificatoria **no** se decide aquí: sale de
 * `rankedMatchSql()`, el mismo predicado que aplica el `UPDATE` de `Match.points`
 * y el agregado de la clasificación (`src/lib/ranked-match.ts`). Así los
 * objetivos cuentan exactamente las mismas partidas que las victorias, incluido el
 * **corte de inscripción**, el final de la ventana, la marca de revertida y la
 * condición de compañeros de las partidas de equipo. Los cortes rating →
 * subdivisión que esa última necesita los recibe **como argumento**: este módulo no
 * lee `Setting` (los lee `scoring.ts`, una vez por pasada, igual que el ruleset).
 *
 * Cada fila dice además si **paga la victoria** (`paysVictoryPoints`), que es
 * `victoryPointsSql()` de `ranked-match.ts`: una partida del portador de una
 * desventaja pendiente viene con `false`. No se filtra aquí: el resto de objetivos
 * la cuenta y solo el objetivo `victorias` (y el bono de eventos, en
 * `scoring.ts`) la deja fuera.
 *
 * `map` y `durationSeconds` entran porque los necesitan `por-tierra-y-agua`,
 * `agresor` y `estratega`; antes no se leían. Las columnas del **summary** (`apm`
 * y compañía) entran porque son la única fuente de `ansioso`, los tres
 * `avance-relampago-*` y `defensor-del-pueblo`: las rellena
 * `src/lib/sync-summaries.ts` y sin ellas valen `null` (partida sin summary), que
 * estos objetivos tratan como "no lo sé" y no como cero. Los `finishedAt` viajan
 * como milisegundos: es un número, no una fecha, y evita discutir con la zona
 * horaria de la sesión al cruzar los tiempos. `at time zone 'UTC'` hace falta
 * porque Prisma guarda los `DateTime` como timestamp sin zona interpretado en UTC.
 */
function objectiveRowsQuery(ruleset: ScoringRuleset, cutoffs: LadderCutoffsTable | null): Prisma.Sql {
  return Prisma.sql`
    select p."id" as "playerId",
           p."profileId" as "profileId",
           p."name" as "name",
           p."avatarUrl" as "avatarUrl",
           p."rankLevel" as "rankLevel",
           m."mode" as "mode",
           m."result"::text as "result",
           m."civ" as "civ",
           m."civRandomized" as "civRandomized",
           m."map" as "map",
           m."durationSeconds" as "durationSeconds",
           m."apm" as "apm",
           m."feudalAgeSeconds" as "feudalAgeSeconds",
           m."castleAgeSeconds" as "castleAgeSeconds",
           m."imperialAgeSeconds" as "imperialAgeSeconds",
           m."villagersLost" as "villagersLost",
           m."gildedVillagersLost" as "gildedVillagersLost",
           m."mountedVillagersLost" as "mountedVillagersLost",
           m."gameId" as "gameId",
           m."leaderboard" as "leaderboard",
           m."rawJson" ->> 'kind' as "kind",
           (${victoryPointsSql(Prisma.sql`m`)}) as "paysVictoryPoints",
           (extract(epoch from m."startedAt" at time zone 'UTC') * 1000)::double precision as "startedAtMs",
           (extract(epoch from m."finishedAt" at time zone 'UTC') * 1000)::double precision as "finishedAtMs"
    from "Match" m
    join "Player" p on p."id" = m."playerId"
    where p."status" = 'APPROVED'
      and ${rankedMatchSql(Prisma.sql`m`, Prisma.sql`p`, ruleset.modes, ruleset.window, cutoffs)}
    order by p."id", m."finishedAt", m."gameId"
  `;
}

export type PlayerMeta = {
  playerId: string;
  profileId: number;
  name: string;
  avatarUrl: string | null;
  rankLevel: string | null;
};

type CivRecord = {
  matches: number;
  wins: number;
  /** Última victoria con esta civ, para el desempate 2. */
  lastWinAt: number;
};

type FormatRecord = {
  matches: number;
  wins: number;
  lastWinAt: number;
};

export type PlayerAggregate = {
  playerId: string;
  profileId: number;
  name: string;
  avatarUrl: string | null;
  rankLevel: string | null;
  matches: number;
  wins: number;
  lastMatchAt: number;
  lastWinAt: number;
  /**
   * Victorias que **pagan los puntos de victoria**: las mismas que `wins` menos las
   * que el portador jugó con una desventaja de objeto pendiente
   * (`paysVictoryPoints`). Solo lo lee el objetivo `victorias`: el resto de
   * objetivos —`rey-*`, `masterizando-*`, `agresor`, `estratega`, `lider-*`,
   * `maestro-*` y compañía— usan `wins` y cuentan también las excluidas.
   */
  rewardedWins: number;
  /** Cuándo se logró la última victoria que **paga**; desempate del objetivo `victorias`. */
  rewardedLastWinAt: number;
  /** Victorias seguidas más larga y cuándo terminó. */
  streak: number;
  streakEndsAt: number;
  /**
   * Racha **actual** del torneo, firmada (positiva = victorias seguidas,
   * negativa = derrotas), o `null` sin ninguna clasificatoria. Es distinta de
   * `streak` (la más larga del torneo): ver `currentTournamentStreak`. La columna
   * "Racha" de la clasificación y el avance de `imbatible` salen de aquí.
   */
  currentStreak: number | null;
  /** Victorias cortas (`< 10 min`) y largas (`> 20 min`). */
  shortWins: number;
  longWins: number;
  /**
   * Racha **más larga** de partidas clasificatorias seguidas con `APM_THRESHOLD`
   * o más, y cuándo terminó esa racha (para el desempate 2). Una partida sin
   * summary **rompe** la racha: no se sabe si cumplía el umbral, así que no puede
   * contarse como parte de ella. Es lo que decide si `ansioso` está conseguido.
   */
  apmStreak: number;
  apmStreakEndsAt: number;
  /**
   * Racha **actual** de partidas seguidas con `APM_THRESHOLD` o más al final del
   * recorrido cronológico: 0 si la última partida bajó del umbral o no tenía
   * summary. Es el avance de `ansioso` mientras no está conseguido.
   */
  currentApmStreak: number;
  /**
   * Las cuatro hazañas del summary: partidas clasificatorias en las que se llegó a
   * cada edad por debajo del umbral y partidas largas con pocas pérdidas de
   * aldeanos (`defensor-del-pueblo`). Una partida sin summary no cumple ninguna.
   */
  fastFeudal: number;
  fastCastle: number;
  fastImperial: number;
  defenderMatches: number;
  /** Días naturales (Europe/Madrid) con al menos una partida clasificatoria. */
  playedDays: Set<string>;
  byFormat: Map<FormatId, FormatRecord>;
  byCiv: Map<string, CivRecord>;
  /** Partidas clasificatorias por mapa (`Match.map` tal cual). */
  byMap: Map<string, number>;
};

/** Los ids del catálogo en `Set`, para el recuento de civilizaciones dominadas. */
const CATALOG_CIVS: ReadonlySet<string> = new Set(CIVILIZATION_IDS);

/**
 * El día natural de un instante en la zona del torneo.
 *
 * `Europe/Madrid` es la zona que la organización usa para leer el torneo (la misma
 * que `src/lib/alerts/report.ts` para fechas de informe): lo que decide `imparable`
 * es "el día" del calendario de la liga, no el día UTC, que cambiaría de frontera
 * a las 2 de la madrugada local. El formato `en-CA` da `YYYY-MM-DD`, que ordena
 * alfabéticamente igual que cronológicamente.
 */
const MADRID_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function naturalDay(ms: number): string {
  return MADRID_DAY.format(ms);
}

/**
 * El tamaño de la partida, si se puede determinar.
 *
 * `mode` no sirve para esto (`rm_team` colapsa 2v2, 3v3 y 4v4): el tamaño solo
 * está en el `kind` del payload (`rm_2v2`) o, de reserva, en el `leaderboard`.
 * Si no aparece ninguno de los dos, la partida puntúa en todo lo demás pero no
 * entra en ningún `rey-*`.
 */
function resolveFormat(row: ObjectiveMatchRow): FormatId | null {
  for (const candidate of [row.kind, row.leaderboard]) {
    if (candidate === null) {
      continue;
    }

    const match = /^rm_(\d)v(\d)$/.exec(candidate);

    if (match === null || match[1] !== match[2]) {
      continue;
    }

    const format = `${match[1]}v${match[2]}`;

    if ((FORMAT_IDS as readonly string[]).includes(format)) {
      return format as FormatId;
    }
  }

  return null;
}

export function emptyObjectiveAggregate(meta: PlayerMeta): PlayerAggregate {
  return {
    playerId: meta.playerId,
    profileId: meta.profileId,
    name: meta.name,
    avatarUrl: meta.avatarUrl,
    rankLevel: meta.rankLevel,
    matches: 0,
    wins: 0,
    lastMatchAt: 0,
    lastWinAt: 0,
    rewardedWins: 0,
    rewardedLastWinAt: 0,
    streak: 0,
    streakEndsAt: 0,
    currentStreak: null,
    shortWins: 0,
    longWins: 0,
    apmStreak: 0,
    apmStreakEndsAt: 0,
    currentApmStreak: 0,
    fastFeudal: 0,
    fastCastle: 0,
    fastImperial: 0,
    defenderMatches: 0,
    playedDays: new Set(),
    byFormat: new Map(),
    byCiv: new Map(),
    byMap: new Map(),
  };
}

/**
 * Racha **actual** del torneo, firmada, a partir de las partidas ya ordenadas
 * cronológicamente (`finishedAt`, desempate `gameId`).
 *
 * Positiva = victorias seguidas, negativa = derrotas seguidas, `null` sin
 * ninguna partida. Mira solo el tramo que **termina en la última partida**, así
 * que es distinta de `PlayerAggregate.streak`, que es la racha de victorias
 * **más larga** del torneo (decisiva en `bienhadado` y para conservar el premio
 * de `imbatible`). Es la que publica la columna "Racha" de la clasificación y el
 * avance actual de `imbatible`.
 *
 * Es pura y se prueba aparte (`tests/unit/lib/objectives.test.ts`); la usa
 * `loadObjectivePlayers` sobre las filas ya ordenadas.
 */
export function currentTournamentStreak(rows: readonly { result: string }[]): number | null {
  let sign = 0;
  let length = 0;

  for (const row of rows) {
    const won = row.result === "WIN";

    if (won ? sign === 1 : sign === -1) {
      length += 1;
    } else {
      sign = won ? 1 : -1;
      length = 1;
    }
  }

  return sign === 0 ? null : sign * length;
}

/**
 * Racha **más larga** y racha **actual** de partidas seguidas con `APM_THRESHOLD`
 * o más, y cuándo terminó la más larga, a partir de las partidas ya ordenadas
 * cronológicamente.
 *
 * Una partida **sin summary** (`apm === null`) corta la racha: no se sabe si
 * cumplía el umbral, así que darla por buena o por mala sería inventarse el dato.
 * `current` es la racha del tramo que termina en la última partida: 0 si la última
 * partida rompió la racha (APM bajo o sin summary).
 *
 * Es pura y se prueba aparte, igual que `currentTournamentStreak`, y la aplica
 * `loadObjectivePlayers` sobre las filas ya ordenadas: la racha es lo único que
 * depende del orden, y dejarla en el barrido privado la haría incomprobable.
 */
export function apmRunStreak(
  rows: readonly { apm: number | null; finishedAtMs: number }[],
): { streak: number; endsAt: number; current: number } {
  let run = 0;
  let best = 0;
  let endsAt = 0;

  for (const row of rows) {
    if (row.apm !== null && row.apm >= APM_THRESHOLD) {
      run += 1;

      if (run > best) {
        best = run;
        endsAt = row.finishedAtMs;
      }
    } else {
      run = 0;
    }
  }

  return { streak: best, endsAt, current: run };
}

/** Las hazañas del summary que cumple una partida, una a una. */
export type MatchAchievements = {
  fastFeudal: boolean;
  fastCastle: boolean;
  fastImperial: boolean;
  defender: boolean;
};

/**
 * Qué hazañas del summary cumple **una** partida.
 *
 * Pura y por fila, y por eso se prueba sola: las cuatro condiciones llevan umbral
 * y todas tienen que decir "no" cuando el dato no está, que es el caso de una
 * partida sin summary. `null` nunca cumple: un umbral sobre un dato que no existe
 * no se puede afirmar. Todas exigen `apm !== null`: una fila con `apm` nulo no
 * tiene summary, aunque conserve ceros de un resumen vacío antiguo.
 *
 * `defender` exige las **tres** pérdidas leídas a la vez: con una sola a `null` no
 * se puede decir que se defendiera el pueblo.
 */
export function matchAchievements(
  row: Pick<
    ObjectiveMatchRow,
    | "apm"
    | "durationSeconds"
    | "feudalAgeSeconds"
    | "castleAgeSeconds"
    | "imperialAgeSeconds"
    | "villagersLost"
    | "gildedVillagersLost"
    | "mountedVillagersLost"
  >,
): MatchAchievements {
  const hasSummary = row.apm !== null;

  return {
    fastFeudal:
      hasSummary && row.feudalAgeSeconds !== null && row.feudalAgeSeconds < FAST_FEUDAL_SECONDS,
    fastCastle:
      hasSummary && row.castleAgeSeconds !== null && row.castleAgeSeconds < FAST_CASTLE_SECONDS,
    fastImperial:
      hasSummary &&
      row.imperialAgeSeconds !== null &&
      row.imperialAgeSeconds < FAST_IMPERIAL_SECONDS,
    defender:
      hasSummary &&
      row.durationSeconds !== null &&
      row.durationSeconds >= DEFENDER_MATCH_SECONDS &&
      row.villagersLost !== null &&
      row.villagersLost < DEFENDER_VILLAGERS_LOST &&
      row.gildedVillagersLost !== null &&
      row.gildedVillagersLost < DEFENDER_GILDED_LOST &&
      row.mountedVillagersLost !== null &&
      row.mountedVillagersLost < DEFENDER_MOUNTED_LOST,
  };
}

/**
 * Agrega las partidas de un jugador ya ordenadas por `finishedAt`.
 *
 * La racha de victorias se calcula aquí, en el mismo barrido: es el único cálculo
 * que depende del orden, y hacerlo en el cliente de la consulta obligaría a guardar
 * la partida entera en memoria. Los días (`imparable`), las partidas cortas y largas
 * (`agresor`/`estratega`), los mapas (`por-tierra-y-agua`) y las cuatro hazañas del
 * summary salen del mismo recorrido. La racha de APM (`ansioso`) es la otra que
 * depende del orden y se calcula aparte, con `apmRunStreak()`, para que sea
 * comprobable sin base de datos.
 *
 * ## Lo que una partida sin summary no puede decir
 *
 * Los cinco objetivos que salen del summary cuentan con los datos presentes: una
 * partida sin él no cumple ninguna hazaña (ver `matchAchievements()`) y corta la
 * racha de APM. Es el mismo criterio que el `null` de `historyPublic`: lo que no se
 * ha podido leer no se escribe.
 */
export function applyObjectiveMatch(
  aggregate: PlayerAggregate,
  row: ObjectiveMatchRow,
  ruleset: ScoringRuleset,
): void {
  const won = row.result === "WIN";

  aggregate.matches += 1;
  aggregate.lastMatchAt = row.finishedAtMs;
  aggregate.playedDays.add(naturalDay(row.finishedAtMs));

  if (won) {
    aggregate.wins += 1;
    aggregate.lastWinAt = row.finishedAtMs;

    // La victoria cuenta para todo; solo el objetivo `victorias` mira si además
    // paga. Es la única diferencia entre `wins` y `rewardedWins`.
    if (row.paysVictoryPoints) {
      aggregate.rewardedWins += 1;
      aggregate.rewardedLastWinAt = row.finishedAtMs;
    }

    if (row.durationSeconds !== null) {
      if (row.durationSeconds < SHORT_MATCH_SECONDS) {
        aggregate.shortWins += 1;
      } else if (row.durationSeconds > LONG_MATCH_SECONDS) {
        aggregate.longWins += 1;
      }
    }
  }

  const achievements = matchAchievements(row);

  if (achievements.fastFeudal) {
    aggregate.fastFeudal += 1;
  }

  if (achievements.fastCastle) {
    aggregate.fastCastle += 1;
  }

  if (achievements.fastImperial) {
    aggregate.fastImperial += 1;
  }

  if (achievements.defender) {
    aggregate.defenderMatches += 1;
  }

  const format = resolveFormat(row);

  if (format !== null) {
    const record = aggregate.byFormat.get(format) ?? { matches: 0, wins: 0, lastWinAt: 0 };
    record.matches += 1;

    if (won) {
      record.wins += 1;
      record.lastWinAt = row.finishedAtMs;
    }

    aggregate.byFormat.set(format, record);
  }

  if (row.map !== null) {
    aggregate.byMap.set(row.map, (aggregate.byMap.get(row.map) ?? 0) + 1);
  }

  // Las partidas con civ aleatoria no dicen nada de la civilización de nadie: se
  // excluyen de todos los objetivos de civilización. No afectan a los demás.
  if (row.civ === null || (!ruleset.countRandomizedCivs && row.civRandomized)) {
    return;
  }

  const civ = aggregate.byCiv.get(row.civ) ?? { matches: 0, wins: 0, lastWinAt: 0 };

  civ.matches += 1;

  if (won) {
    civ.wins += 1;
    civ.lastWinAt = row.finishedAtMs;
  }

  aggregate.byCiv.set(row.civ, civ);
}

/**
 * Agrega las partidas de un jugador **en orden cronológico** y cierra la racha
 * más larga de victorias.
 *
 * La racha vive fuera de `applyObjectiveMatch()` a propósito: es la única parte que
 * depende del orden y del estado anterior, y el backfill de liderazgos la mantiene a
 * mano con su propio contador, sin duplicar el resto de la agregación.
 */
function aggregatePlayer(
  aggregate: PlayerAggregate,
  rows: ObjectiveMatchRow[],
  ruleset: ScoringRuleset,
): void {
  let run = 0;

  for (const row of rows) {
    applyObjectiveMatch(aggregate, row, ruleset);

    if (row.result === "WIN") {
      run += 1;

      if (run > aggregate.streak) {
        aggregate.streak = run;
        aggregate.streakEndsAt = row.finishedAtMs;
      }
    } else {
      run = 0;
    }
  }
}

/**
 * Partidas clasificatorias → agregados por jugador, listos para los objetivos.
 *
 * Una sola consulta y ninguna por fila: 1300 partidas hoy y decenas de miles en el
 * peor caso, todo cabe en el mismo barrido. Los `cutoffs` son los de la condición
 * de equipos del predicado y los pasa quien llama (el motor de puntos los ha leído
 * de `Setting` una sola vez por pasada).
 */
export async function loadObjectiveMatchRows(
  client: ObjectiveQueryClient,
  ruleset: ScoringRuleset,
  cutoffs: LadderCutoffsTable | null,
): Promise<ObjectiveMatchRow[]> {
  if (ruleset.modes.length === 0) {
    return [];
  }

  return client.$queryRaw<ObjectiveMatchRow[]>(objectiveRowsQuery(ruleset, cutoffs));
}

/**
 * Lo que devuelve `loadObjectiveData()`: las filas clasificatorias y sus agregados.
 *
 * Se piden juntos porque salen del mismo barrido: los agregados alimentan el
 * catálogo de objetivos y las filas alimentan los eventos puntuales, que cuentan
 * victorias por **partida** y no por agregado.
 */
export type ObjectiveData = {
  /** Los agregados por jugador, listos para el catálogo de objetivos. */
  players: PlayerAggregate[];
  /** Las filas clasificatorias de las que salen, ordenadas como las lee el motor. */
  rows: ObjectiveMatchRow[];
};

/** Agrupa las filas por jugador y las convierte en agregados. */
function aggregateObjectivePlayers(
  rows: readonly ObjectiveMatchRow[],
  ruleset: ScoringRuleset,
): PlayerAggregate[] {
  const byPlayer = new Map<string, { meta: PlayerMeta; rows: ObjectiveMatchRow[] }>();

  for (const row of rows) {
    const entry = byPlayer.get(row.playerId);

    if (entry !== undefined) {
      entry.rows.push(row);
      continue;
    }

    byPlayer.set(row.playerId, {
      meta: {
        playerId: row.playerId,
        profileId: row.profileId,
        name: row.name,
        avatarUrl: row.avatarUrl,
        rankLevel: row.rankLevel,
      },
      rows: [row],
    });
  }

  const players: PlayerAggregate[] = [];

  for (const { meta, rows: playerRows } of byPlayer.values()) {
    // La consulta ya ordena, pero el orden sostiene la racha: no se deja en manos
    // del planificador.
    const ordered = [...playerRows].sort(
      (a, b) =>
        a.finishedAtMs - b.finishedAtMs ||
        (a.gameId < b.gameId ? -1 : a.gameId > b.gameId ? 1 : 0),
    );

    const aggregate = emptyObjectiveAggregate(meta);
    aggregatePlayer(aggregate, ordered, ruleset);
    // La racha actual y la de APM salen del mismo orden cronológico; se calculan
    // aparte para que las partes puras sean comprobables por sí solas.
    aggregate.currentStreak = currentTournamentStreak(ordered);

    const apm = apmRunStreak(ordered);
    aggregate.apmStreak = apm.streak;
    aggregate.apmStreakEndsAt = apm.endsAt;
    aggregate.currentApmStreak = apm.current;

    players.push(aggregate);
  }

  players.sort((a, b) => a.profileId - b.profileId);

  return players;
}

/**
 * Las partidas clasificatorias y sus agregados, en una sola consulta.
 *
 * `recomputeScores()` usa las dos partes: los agregados para los objetivos y las
 * filas para el bono de los eventos puntuales. `loadObjectivePlayers()` se queda
 * como el atajo de quien solo necesita lo primero (`loadObjectiveView`).
 */
export async function loadObjectiveData(
  client: ObjectiveQueryClient,
  ruleset: ScoringRuleset,
  cutoffs: LadderCutoffsTable | null,
): Promise<ObjectiveData> {
  const rows = await loadObjectiveMatchRows(client, ruleset, cutoffs);

  return { players: aggregateObjectivePlayers(rows, ruleset), rows };
}

export async function loadObjectivePlayers(
  client: ObjectiveQueryClient,
  ruleset: ScoringRuleset,
  cutoffs: LadderCutoffsTable | null,
): Promise<PlayerAggregate[]> {
  const { players } = await loadObjectiveData(client, ruleset, cutoffs);

  return players;
}

/* -------------------------------------------------------------------------- */
/* Cálculo                                                                    */
/* -------------------------------------------------------------------------- */

type ObjectiveCandidate = {
  player: PlayerAggregate;
  metric: ObjectiveMetric;
  /** Valor de la métrica (partidas, victorias, racha, días…). */
  value: number;
  /** Partidas de las que sale `value`. */
  matches: number;
  /** Cumple la condición: posee la competición o completa el logro. */
  eligible: boolean;
  /** Cuándo se alcanzó `value`, para el desempate 2. */
  achievedAt: number;
  detail: ObjectiveDetail | null;
  /** Avance por mapa, solo en `por-tierra-y-agua` (ver `ObjectiveContender.mapGaps`). */
  mapGaps: ObjectiveMapGap[] | null;
};

function candidate(
  player: PlayerAggregate,
  metric: ObjectiveMetric,
  value: number,
  matches: number,
  eligible: boolean,
  achievedAt: number,
  detail: ObjectiveDetail | null = null,
  mapGaps: ObjectiveMapGap[] | null = null,
): ObjectiveCandidate {
  return { player, metric, value, matches, eligible, achievedAt, detail, mapGaps };
}

/**
 * Cadena de desempate: métrica, antigüedad, victorias totales y `profileId`.
 *
 * Todas las métricas del catálogo son cantidades enteras, así que la comparación
 * es una resta; el desempate termina en `profileId`, que es único.
 */
function compareCandidates(a: ObjectiveCandidate, b: ObjectiveCandidate): number {
  if (a.value !== b.value) {
    return b.value - a.value;
  }

  if (a.achievedAt !== b.achievedAt) {
    return a.achievedAt - b.achievedAt;
  }

  if (a.player.wins !== b.player.wins) {
    return b.player.wins - a.player.wins;
  }

  return a.player.profileId - b.player.profileId;
}

function toContender(value: ObjectiveCandidate): ObjectiveContender {
  return {
    profileId: value.player.profileId,
    name: value.player.name,
    avatarUrl: value.player.avatarUrl,
    profileUrl: aoe4WorldProfileUrl(value.player.profileId),
    value: value.value,
    matches: value.matches,
    eligible: value.eligible,
    detail: value.detail,
    // Solo donde aplica: en el snapshot de `Setting` hay un contendiente por
    // objetivo y jugador, y un `null` por contender engordaría el documento sin
    // decir nada.
    ...(value.mapGaps === null ? {} : { mapGaps: value.mapGaps }),
  };
}

export type ObjectiveStanding = {
  /** Posición 1-based entre los aspirantes; `null` fuera del ranking. */
  position: number | null;
  /** Distancia al líder en la unidad de la métrica; `null` fuera del ranking. */
  distance: number | null;
};

/**
 * Posición y distancia al primero de un participante dentro del ranking de un
 * objetivo.
 *
 * `position` es 1-based (`1` es el líder) y `distance` son las unidades enteras
 * que le faltan. Los dos son `null` cuando el participante **no aparece** en el
 * ranking: `ObjectiveOption.ranking` solo lleva a quien tiene al menos una partida
 * dentro del objetivo, así que su ausencia significa "no disputa este objetivo
 * ahora mismo", no "va último".
 *
 * Es puro: solo depende del ranking ya ordenado que publica `computeObjectives`.
 */
export function objectiveStanding(
  ranking: readonly ObjectiveContender[],
  profileId: number,
): ObjectiveStanding {
  const index = ranking.findIndex((contender) => contender.profileId === profileId);

  if (index === -1 || ranking.length === 0) {
    return { position: null, distance: null };
  }

  return {
    position: index + 1,
    distance: ranking[0].value - ranking[index].value,
  };
}

/**
 * Cuántas civilizaciones del catálogo cumplen una condición sobre su registro.
 *
 * `byCiv` no se limita al catálogo: guarda la civ que venga en la partida, que
 * puede ser de un DLC que el catálogo todavía no conoce. Para los objetivos
 * globales solo cuentan las del catálogo, y por eso el filtro es explícito.
 */
function countCivs(
  byCiv: ReadonlyMap<string, CivRecord>,
  predicate: (record: CivRecord) => boolean,
): number {
  let count = 0;

  for (const civId of CATALOG_CIVS) {
    const record = byCiv.get(civId);

    if (record !== undefined && predicate(record)) {
      count += 1;
    }
  }

  return count;
}

/** Cuántos mapas del pool llevan al menos `MATCHES_PER_MAP` partidas. */
function countPoolMaps(byMap: ReadonlyMap<string, number>, mapPool: readonly string[]): number {
  let count = 0;

  for (const map of mapPool) {
    if ((byMap.get(map) ?? 0) >= MATCHES_PER_MAP) {
      count += 1;
    }
  }

  return count;
}

/**
 * Los mapas del pool que a un jugador le faltan, con las partidas que le faltan en
 * cada uno (`missing`, 1..3). Los completos no aparecen.
 *
 * Ordenado de menos a más `missing` y, a igualdad, en el orden del pool: el `sort`
 * de `Array` es estable desde ES2019, así que basta con recorrer el pool en orden y
 * pedir el orden por `missing`. El umbral (`MATCHES_PER_MAP`) no se publica: el dato
 * ya va masticado como "cuántas partidas le faltan".
 */
function mapGapsFor(
  byMap: ReadonlyMap<string, number>,
  mapPool: readonly string[],
): ObjectiveMapGap[] {
  const gaps: ObjectiveMapGap[] = [];

  for (const map of mapPool) {
    const missing = MATCHES_PER_MAP - (byMap.get(map) ?? 0);

    if (missing > 0) {
      gaps.push({ map, missing });
    }
  }

  return gaps.sort((a, b) => a.missing - b.missing);
}

function candidatesFor(
  definition: ObjectiveDefinition,
  players: readonly PlayerAggregate[],
  mapPool: readonly string[],
): ObjectiveCandidate[] {
  if (definition.id === "loco-por-ganar") {
    return players
      .filter((player) => player.matches >= 1)
      .map((player) =>
        candidate(player, "partidas", player.matches, player.matches, true, player.lastMatchAt),
      );
  }

  if (definition.id === IMPARABLE_ID) {
    return players
      .filter((player) => player.playedDays.size >= 1)
      .map((player) =>
        candidate(player, "dias", player.playedDays.size, player.matches, true, player.lastMatchAt),
      );
  }

  if (definition.id === VICTORIAS_ID) {
    // El ranking son todos los que han ganado algo **que cobre**, que es exactamente
    // quien cobra: el objetivo no tiene umbral, se repite con cada victoria que paga.
    // Una victoria con la desventaja pendiente no entra aquí —aunque sí en `wins`,
    // en `matches` y en el resto de objetivos—.
    return players
      .filter((player) => player.rewardedWins >= 1)
      .map((player) =>
        candidate(
          player,
          "victorias",
          player.rewardedWins,
          player.matches,
          true,
          player.rewardedLastWinAt,
        ),
      );
  }

  if (definition.id === "bienhadado") {
    return players
      .filter((player) => player.streak >= 1)
      .map((player) =>
        candidate(player, "racha", player.streak, player.matches, true, player.streakEndsAt),
      );
  }

  if (definition.id === "imbatible") {
    // El premio se decide por la racha más larga (una vez conseguido no se pierde),
    // pero mientras no está conseguido el valor/ranking es la racha actual: al
    // perder, vuelve a 0. Conseguido, el valor queda en el umbral para que la
    // tarjeta siga mostrando "Conseguido" y el avance completo.
    return players.flatMap((player) => {
      const achieved = player.streak >= IMBATIBLE_STREAK;
      const currentWins =
        player.currentStreak !== null && player.currentStreak > 0
          ? player.currentStreak
          : 0;

      if (player.streak < 1 && currentWins < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "racha",
          achieved ? IMBATIBLE_STREAK : currentWins,
          player.matches,
          achieved,
          achieved ? player.streakEndsAt : player.lastWinAt,
        ),
      ];
    });
  }

  if (definition.id === ANSIOSO_ID) {
    // Igual que `imbatible` con la racha de APM y sin mirar el resultado: la racha
    // más larga decide si se cobra (y no se pierde), y la racha actual es el valor
    // mientras no está conseguido. Una partida con APM bajo o sin summary la pone a 0.
    return players.flatMap((player) => {
      if (player.apmStreak < 1 && player.currentApmStreak < 1) {
        return [];
      }

      const achieved = player.apmStreak >= ANSIOSO_STREAK;

      return [
        candidate(
          player,
          "racha",
          achieved ? ANSIOSO_STREAK : player.currentApmStreak,
          player.matches,
          achieved,
          achieved ? player.apmStreakEndsAt : player.lastMatchAt,
        ),
      ];
    });
  }

  if (
    definition.id === FAST_FEUDAL_ID ||
    definition.id === FAST_CASTLE_ID ||
    definition.id === FAST_IMPERIAL_ID
  ) {
    const field =
      definition.id === FAST_FEUDAL_ID
        ? "fastFeudal"
        : definition.id === FAST_CASTLE_ID
          ? "fastCastle"
          : "fastImperial";

    return players.flatMap((player) => {
      const value = player[field];

      if (value < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "partidas",
          value,
          player.matches,
          value >= HAZANA_MATCHES,
          // El umbral es una sola partida, así que el desempate 2 no llega a
          // aplicarse: cualquier fecha sirve y se usa la de la última partida.
          player.lastMatchAt,
        ),
      ];
    });
  }

  if (definition.id === DEFENDER_ID) {
    return players.flatMap((player) => {
      const value = player.defenderMatches;

      if (value < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "partidas",
          value,
          player.matches,
          value >= HAZANA_MATCHES,
          player.lastMatchAt,
        ),
      ];
    });
  }

  if (definition.id === "agresor" || definition.id === "estratega") {
    const field = definition.id === "agresor" ? "shortWins" : "longWins";

    return players.flatMap((player) => {
      const value = player[field];

      if (value < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "victorias",
          value,
          player.matches,
          value >= WINS_PER_CIV,
          player.lastWinAt,
        ),
      ];
    });
  }

  if (definition.id === POR_TIERRA_ID) {
    return players.flatMap((player) => {
      const covered = countPoolMaps(player.byMap, mapPool);

      if (covered < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "mapas",
          covered,
          player.matches,
          mapPool.length > 0 && covered === mapPool.length,
          player.lastMatchAt,
          null,
          mapGapsFor(player.byMap, mapPool),
        ),
      ];
    });
  }

  if (definition.group === "formato") {
    const format = definition.id.slice("rey-".length) as FormatId;

    return players.flatMap((player) => {
      const record = player.byFormat.get(format);

      if (record === undefined || record.matches < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "victorias",
          record.wins,
          record.matches,
          record.wins >= 1,
          record.lastWinAt,
        ),
      ];
    });
  }

  if (definition.id === POLIFACETICO_ID || definition.id === JUGON_ID) {
    const wins = definition.id === POLIFACETICO_ID;

    return players.flatMap((player) => {
      const value = wins
        ? countCivs(player.byCiv, (record) => record.wins >= WINS_PER_CIV)
        : countCivs(player.byCiv, (record) => record.matches >= MATCHES_PER_CIV);

      if (value < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "civilizaciones",
          value,
          player.matches,
          value === CIVILIZATION_IDS.length,
          player.lastWinAt,
        ),
      ];
    });
  }

  if (definition.id === MAESTRO_ID) {
    // El padre solo cuenta civilizaciones **completas** y no es `eligible` hasta que
    // están las 25: el bonus se cobra al cerrar la familia, no al empezarla.
    return players.flatMap((player) => {
      const value = countCivs(player.byCiv, (record) => record.wins >= MAESTRO_WINS_PER_CIV);

      if (value < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "civilizaciones",
          value,
          player.matches,
          value === CIVILIZATION_IDS.length,
          player.lastWinAt,
        ),
      ];
    });
  }

  if (definition.id === AVANCE_RELAMPAGO_ID) {
    // El valor es cuántos de los tres avances están completos; el extra se cobra
    // solo con los tres, igual que el bonus de `maestro`. No es una competición:
    // cada jugador que cierra la familia cobra sus puntos una vez.
    return players.flatMap((player) => {
      const value =
        (player.fastFeudal >= HAZANA_MATCHES ? 1 : 0) +
        (player.fastCastle >= HAZANA_MATCHES ? 1 : 0) +
        (player.fastImperial >= HAZANA_MATCHES ? 1 : 0);

      if (value < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "subobjetivos",
          value,
          player.matches,
          value === AVANCE_RELAMPAGO_STEPS,
          player.lastMatchAt,
        ),
      ];
    });
  }

  if (definition.id === TIRA_Y_AFLOJA_ID) {
    // El valor es cuántos de los dos hijos están completos (`agresor` y
    // `estratega`); el extra se cobra solo con los dos.
    return players.flatMap((player) => {
      const value =
        (player.shortWins >= WINS_PER_CIV ? 1 : 0) +
        (player.longWins >= WINS_PER_CIV ? 1 : 0);

      if (value < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "subobjetivos",
          value,
          player.matches,
          value === TIRA_Y_AFLOJA_STEPS,
          player.lastWinAt,
        ),
      ];
    });
  }

  // Civilizaciones: `masterizando-<civ>` (competición), `lider-<civ>`,
  // `acolito-<civ>` y `maestro-<civ>` (logros). Los cuatro comparten el registro
  // por civ.
  const isMasterizando = definition.id.startsWith("masterizando-");
  const isLider = definition.id.startsWith("lider-");
  const isMaestro = definition.id.startsWith(MAESTRO_CHILD_PREFIX);
  const civ = isMasterizando
    ? definition.id.slice("masterizando-".length)
    : isLider
      ? definition.id.slice("lider-".length)
      : isMaestro
        ? definition.id.slice(MAESTRO_CHILD_PREFIX.length)
        : definition.id.slice("acolito-".length);

  return players.flatMap((player) => {
    const record = player.byCiv.get(civ);

    if (record === undefined) {
      return [];
    }

    if (isMasterizando || isMaestro) {
      if (record.wins < 1) {
        return [];
      }

      // El logro cobra desde la primera victoria (por unidad); el `target` marca
      // cuándo está completo, no cuándo empieza a pagar.
      return [
        candidate(player, "victorias", record.wins, record.matches, true, record.lastWinAt),
      ];
    }

    if (isLider) {
      if (record.wins < 1) {
        return [];
      }

      return [
        candidate(
          player,
          "victorias",
          record.wins,
          record.matches,
          record.wins >= WINS_PER_CIV,
          record.lastWinAt,
        ),
      ];
    }

    if (record.matches < 1) {
      return [];
    }

    return [
      candidate(
        player,
        "partidas",
        record.matches,
        record.matches,
        record.matches >= MATCHES_PER_CIV,
        record.lastWinAt,
      ),
    ];
  });
}

/** El umbral de un logro, listo para la barra de avance de la interfaz. */
function targetFor(
  definition: ObjectiveDefinition,
  mapPool: readonly string[],
  ruleset: ScoringRuleset,
): ObjectiveTarget | null {
  if (definition.kind === "competition") {
    return null;
  }

  // `victorias` no se completa nunca: se repite con cada victoria y no tiene tope,
  // así que no hay barra de avance que pintar. Es la única excepción del tipo
  // "sin umbral", y por eso `target: null` en la opción ya identifica el objetivo.
  if (definition.id === VICTORIAS_ID) {
    return null;
  }

  return {
    unit: definition.metric,
    value:
      definition.id === POR_TIERRA_ID
        ? mapPool.length
        : definition.id === IMPARABLE_ID
          ? imparableDays(ruleset.window)
          : (definition.target ?? 0),
  };
}

/**
 * Lo que cobra un beneficiario por un logro.
 *
 * Los cuatro repartos en un solo sitio: un objetivo con `pointsPerUnit` paga por
 * unidad con tope en su `target`; `victorias` paga `ruleset.pointsPerWin` por victoria
 * sin tope; `imparable` paga 1 por día con el tope efectivo de la ventana; y el
 * resto cobra el premio de la tarjeta una sola vez.
 *
 * Se usa en los dos sitios que publican el mismo dato —el desglose del jugador
 * (`addAward`) y la lista de `beneficiaries` de la opción— para que no puedan decir
 * cifras distintas.
 */
function achievementPrize(
  definition: ObjectiveDefinition,
  value: number,
  points: number,
  pointsPerWin: number,
): number {
  if (definition.pointsPerUnit !== undefined) {
    return Math.min(value, definition.target ?? 0) * definition.pointsPerUnit;
  }

  if (definition.id === VICTORIAS_ID) {
    return value * pointsPerWin;
  }

  if (definition.id === IMPARABLE_ID) {
    return Math.min(value, points);
  }

  return points;
}

/**
 * Resuelve el catálogo contra las reglas activas y el pool de mapas.
 *
 * Devuelve los puntos por jugador, que es lo que suma el motor a la clasificación:
 * en una competición solo el poseedor recibe sus puntos; en un logro, cada
 * beneficiario los suyos, con dos repartos variables —`imparable` los da por día,
 * con tope, y `victorias` paga `ruleset.pointsPerWin` por victoria, sin tope—. Un
 * objetivo sin nadie que lo cumpla no reparte nada.
 *
 * Los objetivos **desactivados** (`ruleset.disabledObjectives`) se saltan antes de
 * calcular nada: no entran en `options` (así no se publican ni entran en el
 * snapshot), no reparten puntos y no aparecen en `awarded`, que es lo que hace que
 * `reconcileObjectiveEvents()` borre sus eventos y que
 * `reconcileObjectiveLeadEvents()` anote la pérdida de su poseedor.
 */
export function computeObjectives(
  players: readonly PlayerAggregate[],
  ruleset: ScoringRuleset,
  mapPool: readonly string[],
): ObjectivesComputation {
  const options: ObjectiveOption[] = [];
  const pointsByPlayer = new Map<string, ObjectiveAward>();
  const awarded: ObjectiveAwarded[] = [];
  const desactivados = new Set(ruleset.disabledObjectives);
  let holders = 0;

  const addAward = (playerId: string, id: string, points: number, count: number): void => {
    const award = pointsByPlayer.get(playerId) ?? { points: 0, earned: [], awards: {} };

    award.points += points;
    award.earned.push(id);
    award.awards[id] = { points, count };
    pointsByPlayer.set(playerId, award);
  };

  for (const definition of OBJECTIVE_DEFINITIONS) {
    // Un objetivo desactivado no existe para el motor, y por eso se salta antes de
    // calcular sus candidatos: tampoco es un ranking que se publique.
    if (desactivados.has(definition.id)) {
      continue;
    }

    const sorted = candidatesFor(definition, players, mapPool).sort(compareCandidates);
    // Los puntos efectivos resuelven las dos excepciones (`victorias` y
    // `imparable`), para que un override guardado de esos ids no abra una segunda
    // verdad sobre lo que se cobra.
    const points = effectiveObjectivePoints(definition, ruleset);
    const description = objectiveDescription(definition, ruleset);

    if (definition.kind === "competition") {
      const holder = sorted[0];
      const winner = holder !== undefined && holder.eligible ? holder : null;

      if (winner !== null) {
        addAward(winner.player.playerId, definition.id, points, 1);
        awarded.push({ id: definition.id, playerId: winner.player.playerId });
        holders += 1;
      }

      options.push({
        id: definition.id,
        group: definition.group,
        kind: definition.kind,
        label: definition.label,
        description,
        metric: definition.metric,
        points,
        parent: definition.parent,
        holder: winner === null ? null : toContender(winner),
        ranking: sorted.map(toContender),
        beneficiaries: [],
        target: null,
      });

      continue;
    }

    const beneficiaries = sorted.filter((value) => value.eligible);

    for (const beneficiary of beneficiaries) {
      const earned = achievementPrize(
        definition,
        beneficiary.value,
        points,
        ruleset.pointsPerWin,
      );
      const count = objectiveRepeatable(definition.id) ? beneficiary.value : 1;

      addAward(beneficiary.player.playerId, definition.id, earned, count);
      awarded.push({ id: definition.id, playerId: beneficiary.player.playerId });
    }

    if (beneficiaries.length > 0) {
      holders += 1;
    }

    options.push({
      id: definition.id,
      group: definition.group,
      kind: definition.kind,
      label: definition.label,
      description,
      metric: definition.metric,
      points,
      parent: definition.parent,
      holder: null,
      ranking: sorted.map(toContender),
      beneficiaries: beneficiaries.map((value) => ({
        profileId: value.player.profileId,
        name: value.player.name,
        avatarUrl: value.player.avatarUrl,
        profileUrl: aoe4WorldProfileUrl(value.player.profileId),
        points: achievementPrize(definition, value.value, points, ruleset.pointsPerWin),
        count: objectiveRepeatable(definition.id) ? value.value : 1,
      })),
      ...(definition.pointsPerUnit === undefined
        ? {}
        : { pointsPerUnit: definition.pointsPerUnit }),
      target: targetFor(definition, mapPool, ruleset),
    });
  }

  return { options, pointsByPlayer, holders, awarded };
}
