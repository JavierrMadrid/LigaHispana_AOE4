import "./load-env.mjs";

import { syncApprovedPlayers } from "@/lib/aoe4world/sync";

/**
 * Lanzar la sincronización desde la terminal, sin levantar el servidor.
 *
 *   npm run sync            # todos los jugadores aprobados
 *   npm run sync -- 123 456 # solo esos profileId
 *
 * El cron de producción apunta a `POST /api/cron/sync`; esto es para depurar en
 * local y para entornos donde Scheduled Tasks del sistema sea más cómodo.
 */

function readProfileIds(argv: string[]): number[] | undefined {
  const ids = argv
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0);

  return ids.length === 0 ? undefined : ids;
}

async function main(): Promise<void> {
  const profileIds = readProfileIds(process.argv.slice(2));
  const summary = await syncApprovedPlayers(profileIds === undefined ? {} : { profileIds });

  console.log("");
  console.log("--- Sincronización AoE4World ---");
  console.log(
    `Jugadores: ${summary.playersOk} ok / ${summary.playersFailed} con errores / ${summary.playersCancelled} cancelados`,
  );
  console.log(
    `Partidas al torneo: ${summary.newMatches} (actualizadas: ${summary.updatedMatches})`,
  );
  console.log(
    `Resueltas por refetch: ${summary.resolvedByRefetch} | abandonadas y borradas: ${summary.abandonedMatches}`,
  );
  console.log(`Partidas en directo detectadas: ${summary.liveMatches}`);
  console.log(`Partidas descartadas: ${summary.skippedGames}`);
  console.log(
    summary.scoringSkipped
      ? "Clasificación: sin cambios desde el último recálculo, no se recalcula"
      : summary.scoring === null
        ? "Clasificación: no recalculada"
        : `Clasificación: ${summary.scoring.playersRanked} jugadores, ${summary.scoring.matchesUpdated} partidas con puntos actualizados (${summary.scoring.durationMs} ms)`,
  );
  if (summary.scoringError !== null) {
    console.log(`Clasificación: ERROR — ${summary.scoringError}`);
  }
  console.log(
    `Objetos: ${summary.objects?.created ?? 0} premio(s) nuevo(s), ` +
      `${summary.objects?.updated ?? 0} reasignado(s), ` +
      `${summary.objectsBlocked} partida(s) excluida(s), ` +
      `${summary.objectsFulfilled} desventaja(s) cumplida(s)` +
      (summary.objectsError === null ? "" : ` — ERROR: ${summary.objectsError}`),
  );
  console.log(
    `Ladder: ${summary.ladder.batches} llamada(s), ${summary.ladder.playersUpdated} jugador(es) actualizados, ` +
      `${summary.ladder.playersMissing} ausentes de la respuesta` +
      (summary.ladder.error === null ? "" : ` — ERROR: ${summary.ladder.error}`),
  );
  console.log(
    `Llamadas a la API: ${summary.apiRequests} (reintentos: ${summary.apiRetries}, pausas por rate limit: ${summary.rateLimitPausesMs} ms)`,
  );
  console.log(
    `Masivo: ${summary.gamesPagesRead} página(s), ${summary.gamesBatchesIncomplete} lote(s) incompletos, ` +
      `${summary.gamesBatchesFailed} fallido(s); ${summary.gamesPlayersQueuedForBackfill} jugador(es) encolados.`,
  );
  console.log(
    `Relleno: ${summary.backfillPlayers} jugador(es), ${summary.backfillPagesRead} página(s), ` +
      `${summary.backfillPending} pendiente(s).`,
  );
  console.log(
    `Cursor global: ${summary.gamesCursor ?? "sin cursor"}` +
      `${summary.gamesCursorAdvanced ? " (avanzado)" : ""}` +
      `${summary.gamesCursorSeeded ? " (sembrado)" : ""}`,
  );
  if (summary.apiNotice !== null) {
    console.log(`Aviso de AoE4World: ${summary.apiNotice}`);
  }
  console.log(`Duración: ${summary.durationMs} ms`);
  console.log("");

  for (const player of summary.players) {
    const detail = [
      `${player.gamesSeen} partidas`,
      `${player.matchesInserted} insertadas, ${player.matchesCounted} al torneo`,
      player.matchesUpdated > 0 ? `${player.matchesUpdated} actualizadas` : null,
      player.matchesResolvedByRefetch > 0
        ? `${player.matchesResolvedByRefetch} resueltas por refetch`
        : null,
      player.matchesAbandoned > 0 ? `${player.matchesAbandoned} abandonadas` : null,
      player.matchesSkipped > 0 ? `${player.matchesSkipped} descartadas` : null,
      player.windowComplete
        ? "ventana completa"
        : `histórico por traer (página ${player.backfillPage})`,
    ]
      .filter((value): value is string => value !== null)
      .join(", ");

    console.log(
      player.status === "ok"
        ? `- ${player.profileId} ${player.name}: ${detail}`
        : `- ${player.profileId} ${player.name}: ${player.status.toUpperCase()} — ${player.error ?? ""}`,
    );
  }

  process.exitCode = summary.playersFailed > 0 ? 1 : 0;
}

void main();
