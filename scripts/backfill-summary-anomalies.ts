import "./load-env.mjs";

import { Prisma } from "@/generated/prisma/client";
import { getAoe4WorldConfig } from "@/lib/aoe4world/env";
import { fetchGameSummary } from "@/lib/aoe4world/summary";
import {
  SUMMARY_ANOMALIES_VERSION,
  type SummaryAnomalies,
} from "@/lib/aoe4world/summary-anomalies";
import { db } from "@/lib/db";

/**
 * Rellena `Match.summaryAnomalies` con la evidencia versionada (versión 2) en las
 * partidas que ya tienen resumen pero guardan la forma antigua o ninguna.
 *
 *   npm run backfill:summary-anomalies
 *   npm run backfill:summary-anomalies -- --dry-run
 *
 * Solo toca `summaryAnomalies`: ni las métricas ni `summaryCheckedAt` ni el resto
 * de columnas del summary se modifican. Una respuesta 404, un fallo o un summary
 * sin evidencia legible no sobrescriben nada. Es idempotente porque la consulta
 * solo selecciona filas cuya versión no es la actual y solo se escribe la versión
 * actual.
 *
 * Usa la misma configuración y el mismo ritmo que el worker
 * (`getAoe4WorldConfig()`, con `summaryMinIntervalMs` entre peticiones). Un 429
 * corta la ejecución para no insistir contra la API.
 */

type CandidateRow = {
  playerId: string;
  gameId: string;
  profileId: number;
  finishedAt: Date | null;
};

function candidateQuery(): Prisma.Sql {
  return Prisma.sql`
    select m."playerId" as "playerId",
           m."gameId" as "gameId",
           p."profileId" as "profileId",
           m."finishedAt" as "finishedAt"
    from "Match" m
    join "Player" p on p."id" = m."playerId"
    where m."apm" is not null
      and (m."summaryAnomalies" ->> 'version') is distinct from ${String(SUMMARY_ANOMALIES_VERSION)}
    order by m."finishedAt" asc nulls last,
             m."gameId" asc,
             m."playerId" asc
  `;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const config = getAoe4WorldConfig();

  if (config.mock) {
    console.warn(
      "[backfill:summary-anomalies] Aviso: AOE4WORLD_MOCK está activo; se usan fixtures locales y no datos reales.",
    );
  }

  const rows = await db.$queryRaw<CandidateRow[]>(candidateQuery());

  let updated = 0;
  let failed = 0;
  let skipped = 0;

  if (rows.length === 0) {
    console.log(
      "[backfill:summary-anomalies] candidatas: 0, actualizadas: 0, fallidas: 0, omitidas: 0.",
    );
    return;
  }

  for (const [index, row] of rows.entries()) {
    if (index > 0) {
      await sleep(config.summaryMinIntervalMs);
    }

    const outcome = await fetchGameSummary(row.profileId, row.gameId, {
      apiBase: config.apiBase,
      userAgent: config.userAgent,
      timeoutMs: config.timeoutMs,
      mock: config.mock,
    });

    if (outcome.kind === "failure") {
      failed += 1;
      console.warn(
        `[backfill:summary-anomalies] partida ${row.gameId} (perfil ${row.profileId}): ${outcome.reason}`,
      );

      if (outcome.throttled) {
        const pendientes = rows.length - index - 1;
        skipped += pendientes;
        console.warn(
          `[backfill:summary-anomalies] AoE4World pidió bajar el ritmo (429): se corta la ejecución y quedan ${pendientes} candidatas para otra pasada.`,
        );
        break;
      }

      continue;
    }

    if (outcome.kind === "none") {
      skipped += 1;
      console.warn(
        `[backfill:summary-anomalies] partida ${row.gameId} (perfil ${row.profileId}): sin summary (404); no se sobrescribe.`,
      );
      continue;
    }

    const anomalies: SummaryAnomalies | null = outcome.anomalies;

    if (anomalies === null || anomalies.version !== SUMMARY_ANOMALIES_VERSION) {
      skipped += 1;
      console.warn(
        `[backfill:summary-anomalies] partida ${row.gameId} (perfil ${row.profileId}): summary sin evidencia legible; no se sobrescribe.`,
      );
      continue;
    }

    if (dryRun) {
      updated += 1;
      continue;
    }

    try {
      await db.match.update({
        where: { playerId_gameId: { playerId: row.playerId, gameId: row.gameId } },
        data: {
          summaryAnomalies: anomalies as unknown as Prisma.InputJsonValue,
        },
      });
      updated += 1;
    } catch (error) {
      failed += 1;
      console.warn(
        `[backfill:summary-anomalies] partida ${row.gameId} (perfil ${row.profileId}): no se ha podido guardar (${errorMessage(error)}).`,
      );
    }
  }

  const actualizadas = dryRun ? 0 : updated;
  const detalleDryRun = dryRun ? ` (se actualizarían ${updated})` : "";

  console.log(
    `[backfill:summary-anomalies] candidatas: ${rows.length}, actualizadas: ${actualizadas}${detalleDryRun}, fallidas: ${failed}, omitidas: ${skipped}.`,
  );

  if (dryRun) {
    console.log("[backfill:summary-anomalies] --dry-run: no se ha escrito nada.");
  }
}

main().catch((error: unknown) => {
  console.error("[backfill:summary-anomalies] ha fallado:", error);
  process.exitCode = 1;
});
