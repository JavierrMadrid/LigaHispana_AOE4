import { formatRelativeTime } from "@/lib/format";
import type { SyncRunTrace } from "@/lib/settings";

/**
 * La frase del estado del sincronizador, en un solo sitio.
 *
 * Vive aparte de `admin.ts` (que es la capa de lectura y arrastra `server-only` y
 * el cliente de Prisma) porque es una función **pura** de texto y así se prueba sin
 * base de datos ni red.
 *
 * ## Dos relojes que no son el mismo
 *
 * El rastro que se lee aquí es una **foto de la última pasada**: cuántos jugadores
 * había entonces y cuántas partidas aparecieron. El relleno, en cambio, es un
 * contador **vivo** de la base —aprobados con la ventana a medias— y se mueve solo
 * con aprobar a alguien. Mezclarlos producía el mensaje imposible «0 de 0 … Relleno
 * atascado: 2»: la pasada se hizo sin aprobados y el relleno ya contaba a los dos
 * recién aprobados. De ahí que `approvedPlayers` y `backfillPending` entren como
 * contexto y no se deriven del rastro.
 */

/**
 * Lo que el titular necesita del rastro.
 *
 * Es un `Pick` y no el rastro entero para que quien lo alimente no tenga que
 * fabricar una fila completa y para que los tests no repitan 50 campos.
 */
export type SyncHeadlineTrace = Pick<
  SyncRunTrace,
  | "finishedAt"
  | "playersTotal"
  | "playersOk"
  | "playersFailed"
  | "playersCancelled"
  | "newMatches"
  | "gamesBatchesIncomplete"
  | "ladderError"
  | "scoringError"
>;

/** El estado **vivo** de la base que acompaña al rastro. */
export type SyncHeadlineContext = {
  /** La última pasada es más vieja que `SYNC_STALE_MINUTES`. */
  stale: boolean;
  /** Aprobados con la ventana del torneo incompleta, ahora mismo. */
  backfillPending: number;
  /** Participantes en `APPROVED`, ahora mismo. */
  approvedPlayers: number;
};

/** "1 participante" / "3 participantes". */
function contar(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** Enumera con comas y "y" delante del último: "a, b y c". */
function enumerar(partes: string[]): string {
  if (partes.length <= 1) {
    return partes.join("");
  }

  return `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

/**
 * El titular.
 *
 * El orden de los casos no es arbitrario: primero los dos en los que no hay nada
 * que mirar (nunca ha corrido y no ha corrido hace rato), después los de "no hay
 * nadie a quien sincronizar" —que explican el "0 de 0" en vez de enseñarlo— y solo
 * entonces la pasada, con el relleno contado aparte y con los dos sufijos (uno del
 * relleno de participantes y otro de los lotes de partidas) para no volver a
 * mezclar las dos cosas en una frase genérica.
 */
export function syncHeadline(
  trace: SyncHeadlineTrace | null,
  { stale, backfillPending, approvedPlayers }: SyncHeadlineContext,
): string {
  if (trace === null) {
    return "Todavía no se ha ejecutado ninguna sincronización.";
  }

  if (stale) {
    const esperando =
      approvedPlayers > 0
        ? ` Hay ${contar(approvedPlayers, "participante aprobado", "participantes aprobados")} esperando.`
        : "";

    return `La última sincronización fue ${formatRelativeTime(new Date(trace.finishedAt))} y no ha vuelto a ejecutarse. Puede que esté parada.${esperando}`;
  }

  if (approvedPlayers === 0) {
    return "Todavía no hay participantes aprobados, así que no hay nada que sincronizar.";
  }

  // La pasada anterior a la primera aprobación. Sin este caso se leería "0 de 0"
  // justo cuando el panel ya cuenta a alguien.
  if (trace.playersTotal === 0) {
    return `La última sincronización se hizo antes de que hubiera participantes aprobados. Ahora hay ${approvedPlayers}; la próxima pasada ${approvedPlayers === 1 ? "lo incluirá" : "los incluirá"}.`;
  }

  // Los sufijos solo acompañan a una pasada que sí ocurrió: en los estados
  // anteriores no hay pasada que calificar.
  const relleno =
    backfillPending > 0
      ? ` ${backfillPending === 1 ? "Queda" : "Quedan"} ${contar(backfillPending, "participante", "participantes")} por terminar de cargar su historial; no hace falta hacer nada.`
      : "";
  const lotes =
    trace.gamesBatchesIncomplete > 0
      ? " La última pasada no terminó de revisar todas las partidas; se completará en la siguiente."
      : "";

  const fallidos = trace.playersFailed + trace.playersCancelled;

  if (fallidos > 0 || trace.ladderError !== null || trace.scoringError !== null) {
    const motivos: string[] = [];

    if (fallidos > 0) {
      motivos.push(
        `${fallidos} de ${trace.playersTotal} participantes ${fallidos === 1 ? "no se pudo" : "no se pudieron"} sincronizar`,
      );
    }

    if (trace.ladderError !== null) {
      motivos.push("no se pudo refrescar la ladder");
    }

    if (trace.scoringError !== null) {
      motivos.push("no se pudo recalcular la clasificación");
    }

    return `La última sincronización salió a medias: ${enumerar(motivos)}.${relleno}${lotes}`;
  }

  const revisados =
    trace.playersOk < trace.playersTotal
      ? `${trace.playersOk} de ${trace.playersTotal} participantes`
      : contar(trace.playersOk, "participante", "participantes");
  const encontradas =
    trace.newMatches === 0
      ? "no encontró partidas nuevas"
      : trace.newMatches === 1
        ? "encontró 1 partida nueva"
        : `encontró ${trace.newMatches} partidas nuevas`;

  return `La última sincronización revisó ${revisados} y ${encontradas}.${relleno}${lotes}`;
}
