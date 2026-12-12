import type { MatchResult } from "@/generated/prisma/enums";
import type { ObjectFacts } from "@/lib/aoe4world/summary-objects";
import { isSacredWinReason } from "@/lib/objects";

/**
 * La **evaluación de una desventaja** contra una partida (issue 284).
 *
 * El cumplimiento de un objeto es automático: el worker lee los hechos del summary
 * (`src/lib/aoe4world/summary-objects.ts`) y esta función decide si la partida
 * respeta la desventaja. Es pura —sin base, sin red, sin reloj— y devuelve tres
 * valores, no dos:
 *
 * | Resultado | Qué significa |
 * |---|---|
 * | `true` | La partida **cumple** la desventaja: el objeto se puede cerrar con ella |
 * | `false` | La partida **incumple**: no la cierra, y el worker mira la siguiente |
 * | `null` | No hay **datos suficientes**: ni cumple ni incumple, y el worker se detiene |
 *
 * **Solo las victorias cumplen.** Una desventaja se juega para ganarla: una derrota
 * no cierra ninguna, se cumpla o no la condición sobre el resumen, y se devuelve
 * `false` (la partida sí se pudo evaluar, simplemente no cumple) sin leer siquiera
 * los hechos. Por eso una derrota sin resumen ya no detiene el recorrido: no puede
 * cumplir nada, así que el worker sigue con la siguiente. Una partida **en curso**
 * (`result` a `null`) no decide nada y sigue devolviendo `null`.
 *
 * El tercer valor es la parte importante. "No se pudo leer el summary" no es "no hizo
 * dos centros urbanos": dar por cumplida una desventaja con un dato ausente cerraría
 * el objeto sobre una partida que quizá la incumplía, y esa partida y las siguientes
 * volverían a puntuar sin merecerlo. Ante la duda, el objeto sigue pendiente y lo
 * revisa el admin.
 *
 * Las reglas están en [`docs/OBJETOS.md`](../docs/OBJETOS.md#cumplimiento-automático)
 * y solo usan las columnas de la partida (`result`, `durationSeconds`, `winReason`)
 * o los hechos del summary; nada de lo que ya está en una columna se vuelve a
 * deducir del `buildOrder`.
 */

/** Lo que la partida aporta por sí misma, sin summary. */
export type PenaltyMatchFacts = {
  /** `Match.result`; `null` = la partida sigue en curso. */
  result: MatchResult | null;
  /** `Match.durationSeconds`; `null` = no se conoce. */
  durationSeconds: number | null;
  /** `Match.winReason`, tal cual lo publicó el summary. */
  winReason: string | null;
};

/** Segundos a partir de los cuales una victoria cumple `victoria-minuto-25`. */
export const LATE_VICTORY_SECONDS = 25 * 60;

/** Ventana en la que una unidad de combate incumple `sin-militares-5min`. */
const NO_MILITARY_FROM_SECONDS = 1;
const NO_MILITARY_TO_SECONDS = 5 * 60;

/**
 * Los centros urbanos con los que empieza una partida. Uno, siempre: por eso
 * `townCentersBuilt` no lleva el del segundo 0 y el recuento parte de aquí.
 */
const STARTING_TOWN_CENTERS = 1;

/**
 * ¿La partida respeta la desventaja? `null` si no hay datos suficientes.
 *
 * Los ids son los de `OBJECT_CATALOG` (`src/lib/objects.ts`) más los retirados
 * `sin-fuerte-toda-la-partida` y `sin-guarecer-reliquias`, que **no se evalúan**: no
 * se sortean y un premio histórico que los llevara no puede cerrarse solo con un
 * criterio que ya no es una regla del torneo, así que los cierra el admin.
 */
export function penaltySatisfied(
  penaltyId: string,
  facts: ObjectFacts | null,
  match: PenaltyMatchFacts,
): boolean | null {
  // Solo se cumple ganando. Una partida en curso no decide; una derrota no cumple
  // ninguna desventaja y no hace falta leer los hechos para saberlo.
  if (match.result === null) {
    return null;
  }

  if (match.result !== "WIN") {
    return false;
  }

  switch (penaltyId) {
    case "sin-recoger-reliquias":
      return facts === null || facts.relicPickups === null
        ? null
        : facts.relicPickups.length === 0;

    case "sin-unidades-monasterio":
      return facts === null || facts.monasteryUnitsFinished === null
        ? null
        : facts.monasteryUnitsFinished.length === 0;

    case "sin-victoria-sagrada":
      return satisfiesNoSacredVictory(match);

    case "sin-2tc":
      return facts === null ||
        facts.townCentersBuilt === null ||
        facts.townCentersDestroyed === null
        ? null
        : !hadTwoTownCentersAtOnce(facts.townCentersBuilt, facts.townCentersDestroyed);

    case "sin-militares-5min":
      return facts === null || facts.combatUnitsFinished === null
        ? null
        : !facts.combatUnitsFinished.some(
            (seconds) =>
              seconds >= NO_MILITARY_FROM_SECONDS && seconds <= NO_MILITARY_TO_SECONDS,
          );

    case "sin-barcos-pesqueros":
      return facts === null || facts.fishingBoatsFinished === null
        ? null
        : facts.fishingBoatsFinished.length === 0;

    case "sin-fuertes":
      return facts === null || facts.keepsBuilt === null ? null : facts.keepsBuilt.length === 0;

    case "sin-murallas":
      return facts === null || facts.wallsBuilt === null ? null : facts.wallsBuilt.length === 0;

    case "victoria-minuto-25":
      return satisfiesLateVictory(match);

    default:
      // `sin-fuerte-toda-la-partida` y `sin-guarecer-reliquias` (retirados) y
      // cualquier id desconocido: no hay regla con la que decidir, así que el objeto
      // lo cierra el admin.
      return null;
  }
}

/** El veredicto de una partida frente a la desventaja, tal y como lo enseña el panel. */
export type ObjectPenaltyVerdict = "cumple" | "no-cumple" | "sin-datos";

/** El veredicto y su explicación corta, ya redactada en español para la UI. */
export type ObjectPenaltyVerdictView = {
  verdict: ObjectPenaltyVerdict;
  /** Texto corto que el panel enseña junto a la partida. */
  reason: string;
};

/**
 * El veredicto de una partida frente a la desventaja, para el panel.
 *
 * Es `penaltySatisfied()` con la explicación ya resuelta: el panel no tiene que
 * volver a interpretar los tres valores ni el motivo de un `false`. Una **derrota**
 * es `no-cumple` aunque el resumen sea limpio —solo se cumple ganando— y una partida
 * **en curso** es `sin-datos` con su propio motivo. El cierre manual no lo usa: el
 * admin puede cerrar cualquier partida posterior a `heldSince`, la cumpla o no.
 */
export function penaltyVerdict(
  penaltyId: string,
  facts: ObjectFacts | null,
  match: PenaltyMatchFacts,
): ObjectPenaltyVerdictView {
  const satisfied = penaltySatisfied(penaltyId, facts, match);

  if (satisfied === true) {
    return { verdict: "cumple", reason: "Cumple la desventaja" };
  }

  if (satisfied === null) {
    return {
      verdict: "sin-datos",
      reason:
        match.result === null
          ? "La partida sigue en curso"
          : "Sin datos suficientes en el resumen",
    };
  }

  return {
    verdict: "no-cumple",
    reason:
      match.result === "WIN" ? "No cumple la desventaja" : "Es una derrota: no la cumple",
  };
}

/**
 * `sin-victoria-sagrada`: la victoria no fue sagrada ni religiosa.
 *
 * Solo llega aquí una victoria (`penaltySatisfied()` ya descartó lo demás). Sin
 * `winReason` no decide: el payload pudo no traerlo y no se puede afirmar que la
 * victoria fuera normal.
 */
function satisfiesNoSacredVictory(match: PenaltyMatchFacts): boolean | null {
  if (match.winReason === null) {
    return null;
  }

  return !isSacredWinReason(match.winReason);
}

/**
 * `victoria-minuto-25`: victoria y al menos 25 minutos de partida.
 *
 * Solo llega aquí una victoria. Con una duración desconocida no se puede decidir.
 */
function satisfiesLateVictory(match: PenaltyMatchFacts): boolean | null {
  if (match.durationSeconds === null) {
    return null;
  }

  return match.durationSeconds >= LATE_VICTORY_SECONDS;
}

/**
 * Una partida candidata a cerrar la desventaja, ya con los hechos leídos.
 *
 * Es la forma que `autoFulfillObjectAwards()` (`object-awards.ts`) entrega a
 * `scanPenaltyMatches()`: la base la llena y la decisión —cumple, incumple, se
 * para— es pura y se prueba sin base de datos.
 */
export type PenaltyCandidate = {
  /** `Match.id` de la partida. */
  matchId: string;
  /** `Match.summaryObjectFacts` ya validado; `null` = no hay datos. */
  facts: ObjectFacts | null;
  match: PenaltyMatchFacts;
};

/**
 * Qué partida cierra la desventaja, si alguna.
 *
 * | Resultado | Qué significa |
 * |---|---|
 * | `fulfilled` | Esa partida cumple: el objeto se cierra con ella |
 * | `stopped` | Esa partida **no tiene datos**: se para y no se miran las posteriores |
 * | `pending` | Ninguna cumple todavía, pero todas las que se han podido leer incumplen |
 */
export type PenaltyScan =
  | { kind: "fulfilled"; matchId: string }
  | { kind: "stopped"; matchId: string }
  | { kind: "pending" };

/**
 * Recorre las partidas **en orden** (la más antigua primero) y decide con cuál se
 * cierra la desventaja o por qué se para.
 *
 * La parada es la parte importante: una partida sin datos podría cumplir la
 * desventaja, y cerrar el objeto con una posterior dejaría aquella —y las de en
 * medio— excluidas para siempre sin motivo. Por eso un `null` **corta** el recorrido
 * en vez de saltarse la partida.
 */
export function scanPenaltyMatches(
  penaltyId: string,
  candidates: readonly PenaltyCandidate[],
): PenaltyScan {
  for (const candidate of candidates) {
    const verdict = penaltySatisfied(penaltyId, candidate.facts, candidate.match);

    if (verdict === null) {
      return { kind: "stopped", matchId: candidate.matchId };
    }

    if (verdict) {
      return { kind: "fulfilled", matchId: candidate.matchId };
    }
  }

  return { kind: "pending" };
}

/**
 * ¿Hubo dos centros urbanos **activos a la vez** en algún instante?
 *
 * Se parte de uno (el del arranque) y se aplican los hechos en orden: cada
 * construcción suma y cada destrucción resta. El recuento no baja de cero —un
 * `destroyed` sin su `constructed` no puede dejar el número en negativo— y, en el
 * mismo segundo, la destrucción se aplica **antes** que la construcción: un centro
 * urbano que se derriba y se vuelve a levantar en el mismo instante no es "dos a la
 * vez", y así no se acusa a quien reconstruye.
 *
 * Reconstruir tras una destrucción **cumple** la desventaja (nunca hay dos activos);
 * levantar el segundo con el primero en pie, no.
 */
function hadTwoTownCentersAtOnce(built: readonly number[], destroyed: readonly number[]): boolean {
  const events = [
    ...built.map((at) => ({ at, delta: 1 })),
    ...destroyed.map((at) => ({ at, delta: -1 })),
  ].sort((a, b) => a.at - b.at || a.delta - b.delta);

  let active = STARTING_TOWN_CENTERS;

  for (const event of events) {
    active = Math.max(0, active + event.delta);

    if (active >= 2) {
      return true;
    }
  }

  return false;
}
