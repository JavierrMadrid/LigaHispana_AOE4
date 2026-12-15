/**
 * Divisiones de la ladder.
 *
 * Estaban en `src/lib/public.ts`, que es la capa de lectura de las páginas
 * públicas; ahora también las usa la clasificación y `public.ts` solo las
 * reexporta, para no romper a la UI que ya las importaba de ahí.
 *
 * `rankLevel` llega de AoE4World como string libre (`"gold_2"`, `"bronze_1"`),
 * así que la correspondencia vive **aquí**, en datos: la UI y el motor solo
 * reciben el `DivisionId` ya resuelto y esta lista para pintar los botones de
 * filtro. Los prefijos son los que usa la API y se comparan antes del guion, de
 * forma que cualquier tier (`gold_1`, `gold_2`, `gold_3`) cae en la misma
 * división.
 */

export type DivisionId = "bronce" | "plata" | "oro" | "platino" | "diamante" | "conquistador";

export type Division = {
  id: DivisionId;
  /** Etiqueta tal y como se escribe en español. */
  label: string;
  /** Prefijo de `rank_level` en AoE4World (`"gold_2"` → `"gold"`). */
  rankLevelPrefix: string;
};

/** En el orden en que las pinta la interfaz y en el del grupo `division`. */
export const DIVISIONS: Division[] = [
  { id: "bronce", label: "Bronce", rankLevelPrefix: "bronze" },
  { id: "plata", label: "Plata", rankLevelPrefix: "silver" },
  { id: "oro", label: "Oro", rankLevelPrefix: "gold" },
  { id: "platino", label: "Platino", rankLevelPrefix: "platinum" },
  { id: "diamante", label: "Diamante", rankLevelPrefix: "diamond" },
  { id: "conquistador", label: "Conquistador", rankLevelPrefix: "conqueror" },
];

/**
 * División de una ladder, o `null` si no está clasificado (`rankLevel` vacío)
 * o si el string no corresponde a ninguna división conocida.
 */
export function divisionFromRankLevel(rankLevel: string | null): DivisionId | null {
  if (rankLevel === null) {
    return null;
  }

  const normalized = rankLevel.trim().toLowerCase();

  if (normalized === "") {
    return null;
  }

  for (const division of DIVISIONS) {
    const prefix = division.rankLevelPrefix;

    if (normalized === prefix || normalized.startsWith(`${prefix}_`)) {
      return division.id;
    }
  }

  return null;
}

/**
 * Las 18 subdivisiones, **de la más fuerte a la más débil**.
 *
 * El orden real de AoE4World va del 3 al 1 dentro de cada división y de
 * conquistador a bronce entre divisiones, y es el que hace falta para contar
 * pasos de subdivisión: desde `gold_3`, tres pasos abajo es `silver_3` o
 * inferior; desde `gold_1`, tres pasos abajo es `silver_1` o inferior (los dos
 * ejemplos están verificados con el cliente).
 *
 * Se escribe **entero y a mano**, y no se deduce de `DIVISIONS`, porque el paso
 * interno de cada división (3 → 2 → 1) es del `rank_level` de AoE4World y no
 * está en ningún otro sitio del proyecto: `DIVISIONS` solo sabe los seis
 * prefijos. Derivar el orden de una lista de prefijos sería inventar el dato.
 *
 * Comparar subdivisiones es legítimo porque son **globales**: el motor de
 * puntuación traduce el rating de cada miembro del equipo a la misma escala de 18
 * subdivisiones con los cortes de `Setting["alerts.divisionCutoffs"]`, y lo único
 * que cambia entre ladders es **dónde cae el corte de rating** de cada subdivisión.
 */
export const SUBDIVISION_RANK_LEVELS = [
  "conqueror_3",
  "conqueror_2",
  "conqueror_1",
  "diamond_3",
  "diamond_2",
  "diamond_1",
  "platinum_3",
  "platinum_2",
  "platinum_1",
  "gold_3",
  "gold_2",
  "gold_1",
  "silver_3",
  "silver_2",
  "silver_1",
  "bronze_3",
  "bronze_2",
  "bronze_1",
] as const;

export type SubdivisionRankLevel = (typeof SUBDIVISION_RANK_LEVELS)[number];

/** Posición de una subdivisión en el orden fuerte → débil, o `null` si no se reconoce. */
export function subdivisionIndex(rankLevel: string | null): number | null {
  if (rankLevel === null) {
    return null;
  }

  const normalized = rankLevel.trim().toLowerCase();
  const found = (SUBDIVISION_RANK_LEVELS as readonly string[]).indexOf(normalized);

  return found === -1 ? null : found;
}

/**
 * Cuántas subdivisiones tiene cada división (`conqueror_3`, `conqueror_2`,
 * `conqueror_1`).
 *
 * Se **deriva** de las dos listas y no se escribe a mano: si mañana el catálogo
 * cambia de tres subrangos por división, el escalón lo sigue (`divisions.ts` es el
 * único sitio donde vive el orden del catálogo). Con las listas de hoy son 18 / 6.
 * La condición de equipos no usa esta constante para comparar: cuenta pasos de
 * subdivisión (incluido el subrango).
 */
export const SUBDIVISIONS_PER_DIVISION = SUBDIVISION_RANK_LEVELS.length / DIVISIONS.length;

/**
 * El **escalón** (la división, sin subrango) de una subdivisión del catálogo.
 *
 * Recibe el índice de `subdivisionIndex()` o el que devuelve
 * `subdivisionForRating()`, y devuelve `0` para conquistador … `5` para bronce,
 * que es el orden del catálogo fuerte → débil de `SUBDIVISION_RANK_LEVELS` (y el
 * contrario del de `DIVISIONS`, que va de bronce a conquistador). Agrupa por
 * división sin subrango (`gold_3` y `gold_1` comparten escalón); la condición de
 * equipos de `src/lib/ranked-match.ts` ya no compara escalones, sino pasos de
 * subdivisión (índice de `SUBDIVISION_RANK_LEVELS`), porque el subrango cuenta.
 */
export function divisionTier(index: number): number {
  return Math.floor(index / SUBDIVISIONS_PER_DIVISION);
}

/**
 * Número de subdivisión de un `rank_level` (`gold_2` → 2), o `null` si no lo
 * tiene o no está en el catálogo. El número es el que publica la API del overlay
 * como `rango.division` (1..3).
 *
 * Se resuelve contra `SUBDIVISION_RANK_LEVELS` y no parseando el sufijo, para que
 * la respuesta sea la misma que la del resto del catálogo: `gold`, `gold_4` y
 * `gold_0` no están en la lista y devuelven `null` en vez de un 4 o un 0 que no
 * existen. El catálogo va de la subdivisión más fuerte a la más débil dentro de
 * cada división (3 → 2 → 1), así que el número es el complemento del resto.
 */
export function subdivisionNumber(rankLevel: string | null): number | null {
  const index = subdivisionIndex(rankLevel);

  if (index === null) {
    return null;
  }

  return SUBDIVISIONS_PER_DIVISION - (index % SUBDIVISIONS_PER_DIVISION);
}
