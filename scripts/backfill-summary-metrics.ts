import "./load-env.mjs";

import { Prisma } from "@/generated/prisma/client";
import { getAoe4WorldConfig } from "@/lib/aoe4world/env";
import {
  fetchGameSummary,
  isSummaryMissingConclusive,
  SUMMARY_METRICS_VERSION,
  summaryClearedMetricFields,
  summaryMetricFields,
} from "@/lib/aoe4world/summary";
import { db } from "@/lib/db";

/**
 * Recalcula las métricas del resumen (`apm`, edades, aldeanos perdidos y
 * `winReason`) y las evidencias legibles en las partidas guardadas con una versión
 * anterior del parser o con un resumen vacío antiguo.
 *
 *   npm run backfill:summary-metrics
 *   npm run backfill:summary-metrics -- --dry-run
 *
 * Se ejecuta tras subir `SUMMARY_METRICS_VERSION` (por ejemplo, al añadir un
 * `pbgid` a `VILLAGER_PBGIDS`) para corregir el histórico que queda fuera de la
 * ventana de revisión del worker. También recupera los resúmenes vacíos antiguos
 * que se guardaron como revisados con `apm` nulo y ceros o `winReason`: si el
 * resumen actual es válido los reescribe, y si un 404 concluyente confirma que no
 * hay resumen limpia las métricas obsoletas para que la fila salga de la cola.
 *
 * No toca las marcas de control (`summaryCheckedAt` ni `summaryLastAttemptAt`): solo
 * reescribe métricas, motivo, evidencias legibles y la versión, o limpia las
 * métricas obsoletas en un 404 concluyente. Una respuesta 404 reciente, un fallo o
 * un 200 sin `apm` no sobrescriben nada. Es idempotente porque la consulta solo
 * selecciona filas con versión antigua o resumen vacío antiguo y la escritura deja
 * la fila fuera de esa condición.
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
    where (
      (
        m."apm" is not null
        and (
          m."summaryMetricsVersion" is null
          or m."summaryMetricsVersion" < ${SUMMARY_METRICS_VERSION}
        )
      )
      or (
        m."apm" is null
        and m."summaryCheckedAt" is not null
        and (
          m."winReason" is not null
          or m."summaryAnomalies" is not null
          or m."summaryObjectFacts" is not null
          or m."feudalAgeSeconds" is not null
          or m."castleAgeSeconds" is not null
          or m."imperialAgeSeconds" is not null
          or m."villagersLost" is not null
          or m."gildedVillagersLost" is not null
          or m."mountedVillagersLost" is not null
        )
      )
    )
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

function clearedData(): Prisma.MatchUpdateInput {
  return {
    ...summaryClearedMetricFields(),
    // `DbNull` y no `null`: en una columna `Json?` de Prisma, `null` es "déjalo
    // como está" y `DbNull` es "escríbelo nulo en la base".
    summaryAnomalies: Prisma.DbNull,
    summaryObjectFacts: Prisma.DbNull,
  };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const config = getAoe4WorldConfig();
  const now = new Date();

  if (config.mock) {
    console.warn(
      "[backfill:summary-metrics] Aviso: AOE4WORLD_MOCK está activo; se usan fixtures locales y no datos reales.",
    );
  }

  const rows = await db.$queryRaw<CandidateRow[]>(candidateQuery());

  let updated = 0;
  let failed = 0;
  let skipped = 0;

  if (rows.length === 0) {
    console.log(
      "[backfill:summary-metrics] candidatas: 0, actualizadas: 0, fallidas: 0, omitidas: 0.",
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
        `[backfill:summary-metrics] partida ${row.gameId} (perfil ${row.profileId}): ${outcome.reason}`,
      );

      if (outcome.throttled) {
        const pendientes = rows.length - index - 1;
        skipped += pendientes;
        console.warn(
          `[backfill:summary-metrics] AoE4World pidió bajar el ritmo (429): se corta la ejecución y quedan ${pendientes} candidatas para otra pasada.`,
        );
        break;
      }

      continue;
    }

    const where = {
      playerId_gameId: { playerId: row.playerId, gameId: row.gameId },
    };

    if (outcome.kind === "none") {
      if (row.finishedAt === null || !isSummaryMissingConclusive(row.finishedAt, now)) {
        skipped += 1;
        console.warn(
          `[backfill:summary-metrics] partida ${row.gameId} (perfil ${row.profileId}): 404 no concluyente; no se sobrescribe.`,
        );
        continue;
      }

      if (dryRun) {
        updated += 1;
        continue;
      }

      try {
        await db.match.update({ where, data: clearedData() });
        updated += 1;
      } catch (error) {
        failed += 1;
        console.warn(
          `[backfill:summary-metrics] partida ${row.gameId} (perfil ${row.profileId}): no se ha podido limpiar (${errorMessage(error)}).`,
        );
      }

      continue;
    }

    if (dryRun) {
      updated += 1;
      continue;
    }

    const data: Prisma.MatchUpdateInput = {
      ...summaryMetricFields(outcome.metrics),
      // Si la evidencia no se pudo leer, se conserva la que hubiera: el objetivo
      // del backfill son las métricas y no perder evidencia previa.
      ...(outcome.anomalies === null
        ? {}
        : { summaryAnomalies: outcome.anomalies as unknown as Prisma.InputJsonValue }),
      ...(outcome.objectFacts === null
        ? {}
        : { summaryObjectFacts: outcome.objectFacts as unknown as Prisma.InputJsonValue }),
    };

    try {
      await db.match.update({ where, data });
      updated += 1;
    } catch (error) {
      failed += 1;
      console.warn(
        `[backfill:summary-metrics] partida ${row.gameId} (perfil ${row.profileId}): no se ha podido guardar (${errorMessage(error)}).`,
      );
    }
  }

  const actualizadas = dryRun ? 0 : updated;
  const detalleDryRun = dryRun ? ` (se actualizarían ${updated})` : "";

  console.log(
    `[backfill:summary-metrics] candidatas: ${rows.length}, actualizadas: ${actualizadas}${detalleDryRun}, fallidas: ${failed}, omitidas: ${skipped}.`,
  );

  if (dryRun) {
    console.log("[backfill:summary-metrics] --dry-run: no se ha escrito nada.");
  }
}

main().catch((error: unknown) => {
  console.error("[backfill:summary-metrics] ha fallado:", error);
  process.exitCode = 1;
});
