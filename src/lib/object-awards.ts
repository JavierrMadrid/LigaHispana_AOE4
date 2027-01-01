import "server-only";

import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import {
  ObjectKind,
  type ObjectNoticeKind,
  type ObjectNoticeStatus,
} from "@/generated/prisma/enums";
import type { LadderCutoffsTable } from "@/lib/alerts/division-cutoffs";
import { readDivisionCutoffs } from "@/lib/alerts/settings";
import { db } from "@/lib/db";
import { uniqueViolationOn } from "@/lib/db-errors";
import { readEditionConfig, type EditionConfigClient } from "@/lib/edition";
import { aoe4WorldGameUrl, aoe4WorldProfileUrl } from "@/lib/format";
import {
  diagnoseThrowBlock,
  isManualGrantKind,
  isSurrenderWinReason,
  MANUAL_GRANT_KINDS,
  OBJECT_CATALOG,
  objectDay,
  objectLost,
  objectOrigin,
  objectPenaltyText,
  pickDailyAwards,
  pickPenalty,
  reconcileAwardWinners,
  removePendingAwardDays,
  returnDuplicateKindText,
  returnWouldDuplicateKind,
  throwReturnProbability,
  type AwardMatch,
  type KindApplication,
  type ManualGrantKind,
  type ObjectThrowRecord,
} from "@/lib/objects";
import { penaltyVerdict, scanPenaltyMatches } from "@/lib/object-penalties";
import { getAoe4WorldConfig } from "@/lib/aoe4world/env";
import { readObjectFacts } from "@/lib/aoe4world/summary-objects";
import { countsAsRanked, editionEnded, rankedMatchSql } from "@/lib/ranked-match";
import { readRuleset, type ScoringRuleset } from "@/lib/scoring";

/**
 * La **persistencia y las operaciones** de los objetos utilizables de la issue
 * 134. Las reglas puras viven en `src/lib/objects.ts` y la mecánica completa en
 * `docs/OBJETOS.md`; este módulo es el que las conecta con la base y con el
 * worker.
 *
 * ## Ganar no activa la desventaja
 *
 * Un premio nace con `holderId = winnerId` y `heldSince = null`: el ganador lo tiene en
 * su poder para lanzarlo y sus partidas puntúan con normalidad. La **desventaja activa**
 * (`heldSince != null`, `exitedAt = null`) aparece cuando se lanza el objeto al objetivo
 * (o cuando una devolución se queda en un lanzador que no la tenía activa). Solo esa
 * ventana bloquea partidas, se puede cumplir y se evalúa en el cumplimiento automático.
 *
 * ## Una sola ventana por objeto
 *
 * `ObjectAward.heldSince` / `exitedAt` describen **la ventana activa actual**, no un
 * histórico. Al lanzar sin devolución, si el portador anterior tenía desventaja activa
 * se marcan sus partidas hasta el lanzamiento y la fila se reabre con el objetivo en
 * `now`; si era el ganador sin lanzar, no se marca ninguna partida suya. No hay tabla
 * de tramos, así que la fila no puede guardar el cierre de la anterior: su rastro queda
 * en las partidas que ya se marcaron y en el `ObjectThrow`; `exitedAt` vuelve a `null`
 * para que la ventana nueva esté viva.
 *
 * La consecuencia es la limitación conocida del POC: una partida que llega a la
 * base **después** de que la ventana se haya cerrado ya no se excluye, porque
 * `applyObjectBlocks()` solo recorre las ventanas activas.
 *
 * ## Qué escribe cada operación
 *
 * | Operación | Qué hace |
 * |---|---|
 * | `isObjectsModeEnabled()` | Lee `edition.config.objectsEnabled`: la puerta de todo lo demás |
 * | `syncDailyObjectAwards()` | Crea los premios que faltan (uno por tipo, día UTC y jugador) con el portador y la desventaja sorteados, sin desventaja activa; espera si el jugador y día tienen victorias con el resumen pendiente y reconcilia `winnerMatchId` si aparece una victoria anterior |
 * | `revokeObjectAwardsFromStreamExcluded()` | Borra los premios que nunca se lanzaron si su partida ganadora quedó excluida por falta de directo, y marca para revisión manual los que ya se lanzaron |
 * | `grantObjectAwardManually()` | Alta manual excepcional por rendición: crea un premio de Reliquia o Monumento sobre una partida ganada por `Surrender`, sin desventaja activa |
 * | `applyObjectBlocks()` | Marca `Match.excludedByAwardId` en las partidas del portador que caen dentro de una desventaja activa |
 * | `autoFulfillObjectAwards()` | Cierra solo, con los hechos del summary, el premio con desventaja activa cuya primera partida posterior cumple la desventaja |
 * | `disableObjectsMode()` | Cierra los premios abiertos y desbloquea todas las partidas marcadas: el efecto de apagar el modo |
 * | `throwObject()` | Anota el lanzamiento; si no se devuelve, mueve la ventana al objetivo, y si se devuelve, activa la desventaja del lanzador si aún no la tenía |
 * | `fulfillObject()` | Da la desventaja activa por cumplida sobre una partida y desbloquea esa y las posteriores |
 * | `listObjectAwardsForAdmin()` | Devuelve los premios recientes con todo lo que la UI necesita para pintarlos |
 * | `listAwardMatchesForAdmin()` | Las partidas del portador que pueden cumplir la desventaja |
 * | `listObjectThrowTargetsForAdmin()` | Los aprobados a los que se puede lanzar, con su puesto |
 * | `listManualGrantCandidatesForAdmin()` | Las partidas ganadas por rendición que admiten alta manual, con la disponibilidad de cada tipo ese día para su jugador |
 *
 * ## El modo es configurable, y la puerta está aquí
 *
 * El modo de objetos se enciende por edición (`Setting["edition.config"].objectsEnabled`,
 * apagado por defecto) y solo lo cambia el superadministrador. Las cuatro operaciones
 * que crean o mueven estado lo comprueban **en el servicio** y no solo en la UI: el
 * worker, una consola y una Server Action llegan aquí sin pasar por una pantalla.
 * `listObjectAwardsForAdmin()` no se filtra: el panel sigue enseñando el histórico
 * aunque el modo esté apagado.
 *
 * ## El azar
 *
 * Las funciones reciben `random` inyectable y, por defecto, usan `Math.random()`:
 * ni el sorteo de la desventaja ni la tirada de la devolución son un secreto, y
 * evitar `node:crypto` deja el módulo sin dependencias que no estén garantizadas
 * en el runtime de los Workers. Los tests inyectan una tirada fija.
 */

/**
 * Cliente que necesitan estas operaciones: `db` o una transacción. Incluye
 * `$transaction` porque `throwObject()` y `fulfillObject()` escriben la marca del
 * objeto y su partida en la misma unidad.
 */
export type ObjectAwardsClient = Pick<
  PrismaClient,
  | "$queryRaw"
  | "$transaction"
  | "objectAward"
  | "objectThrow"
  | "match"
  | "player"
  | "playerScore"
  | "setting"
>;

/** Opciones comunes: el cliente y el reloj se inyectan en los tests. */
export type ObjectAwardsOptions = {
  client?: ObjectAwardsClient;
};

/** El resultado de una pasada de otorgamiento. */
export type SyncDailyObjectAwardsResult = {
  /** Premios creados de verdad (los que ya existían no cuentan). */
  created: number;
  /** Premios existentes corregidos para apuntar a su victoria más temprana. */
  updated: number;
  /** Las filas creadas, ya con el portador y la desventaja. */
  awards: Prisma.ObjectAwardModel[];
};

/* -------------------------------------------------------------------------- */
/* El interruptor de la edición                                                */
/* -------------------------------------------------------------------------- */

/**
 * ¿Está encendido el modo de objetos en la edición activa?
 *
 * Sale de `Setting["edition.config"].objectsEnabled`, que es **apagado por defecto** y
 * solo cambia el superadministrador (`saveEditionConfig`). La consulta la hace el
 * propio servicio y no solo la UI porque estas operaciones también se llaman desde el
 * worker, desde una consola de servidor y desde una Server Action: esconder el botón
 * no impide que una pasada antigua o una llamada directa creen premios o bloqueen
 * partidas en una edición que tiene el modo apagado.
 *
 * Un fallo de la base se propaga, como en `readEditionConfig()`: "no hay nada
 * configurado" es el valor por defecto, pero "no se ha podido leer" no.
 */
export async function isObjectsModeEnabled(client: EditionConfigClient = db): Promise<boolean> {
  const config = await readEditionConfig(client);

  return config.objectsEnabled;
}

export type SyncDailyObjectAwardsOptions = ObjectAwardsOptions & {
  /** Ruleset activo; si no viene se lee de `Setting`. */
  ruleset?: ScoringRuleset;
  /**
   * Reloj de la pasada. Solo descarta partidas con `startedAt` en el futuro (un
   * desajuste de reloj o una fila de prueba): el día sale siempre del `startedAt` de
   * la partida, no de este instante; el premio nace sin desventaja activa.
   */
  now?: Date;
  /** Tirada en `[0, 1)` para `pickPenalty()`. Por defecto, `Math.random`. */
  random?: () => number;
  /**
   * Ventana de revisión de resúmenes en horas; una victoria sin resumen concluyente
   * solo retiene el premio mientras siga dentro de ella. Por defecto, la config de
   * AoE4World (`AOE4WORLD_SUMMARY_REVIEW_WINDOW_HOURS`).
   */
  summaryReviewWindowHours?: number;
};

/** Una fila candidata tal y como la devuelve la consulta cruda. */
type AwardCandidateRow = {
  id: string;
  gameId: string;
  playerId: string;
  startedAtMs: number;
  winReason: string | null;
  durationSeconds: number | null;
};

/**
 * Las partidas que pueden otorgar un objeto, en una sola consulta.
 *
 * Es el mismo patrón que `objectiveRowsQuery()` de `objectives.ts`: la regla de
 * qué es clasificatoria sale de `rankedMatchSql()` —con la fila de `Player`
 * delante, porque abarca a todos los jugadores— y aquí solo se añade lo propio de
 * los objetos: la partida está ganada y tiene un motivo de victoria. La condición
 * de equipos de esa regla necesita los cortes, que se pasan desde fuera.
 *
 * El orden incluye `p."id"` como último desempate. En una partida por equipos todos
 * los ganadores comparten `gameId` y `startedAt`, así que sin él el ganador del
 * objeto dependería del plan de la consulta; con él, el primero por id de jugador,
 * que es estable entre pasadas.
 */
function awardCandidatesQuery(
  ruleset: ScoringRuleset,
  cutoffs: LadderCutoffsTable | null,
): Prisma.Sql {
  return Prisma.sql`
    select m."id" as "id",
           m."gameId" as "gameId",
           p."id" as "playerId",
           (extract(epoch from m."startedAt" at time zone 'UTC') * 1000)::double precision as "startedAtMs",
           m."winReason" as "winReason",
           m."durationSeconds" as "durationSeconds"
    from "Match" m
    join "Player" p on p."id" = m."playerId"
    where p."status" = 'APPROVED'
      and m."result" = 'WIN'
      and m."winReason" is not null
      and ${rankedMatchSql(Prisma.sql`m`, Prisma.sql`p`, ruleset.modes, ruleset.window, cutoffs)}
    order by m."startedAt", m."gameId", p."id"
  `;
}

/** Un jugador y día UTC que retienen su premio por una victoria sin resumen. */
type AwardPendingRow = {
  playerId: string;
  dayMs: number;
};

/**
 * Los jugadores y días UTC que tienen alguna victoria con el resumen todavía
 * pendiente de revisar.
 *
 * Solo cuentan las victorias que el worker de resúmenes puede seguir intentando:
 * `summaryCheckedAt` a `null` y partida terminada dentro de la ventana de revisión.
 * Pasada esa ventana la victoria ya no se va a reintentar, así que deja de retener
 * el premio y se elige con las candidatas conocidas. Una respuesta 404 concluyente
 * también escribe `summaryCheckedAt`, así que no retiene. El jugador con el
 * historial cerrado (`historyPublic = false`) no publica summaries y tampoco retiene,
 * igual que en `summaryCandidateQuery()` de `sync-summaries.ts`.
 */
function pendingAwardDaysQuery(
  ruleset: ScoringRuleset,
  cutoffs: LadderCutoffsTable | null,
  now: Date,
  reviewWindowHours: number,
): Prisma.Sql {
  const review = now.getTime() - reviewWindowHours * 3_600_000;
  const reviewTimestamp = new Date(review).toISOString().replace("T", " ").replace("Z", "");

  return Prisma.sql`
    select distinct p."id" as "playerId",
           (extract(epoch from date_trunc('day', m."startedAt")) * 1000)::double precision as "dayMs"
    from "Match" m
    join "Player" p on p."id" = m."playerId"
    where p."status" = 'APPROVED'
      and m."result" = 'WIN'
      and m."summaryCheckedAt" is null
      and m."finishedAt" is not null
      and m."finishedAt" >= ${reviewTimestamp}::timestamp
      and p."historyPublic" is distinct from false
      and ${rankedMatchSql(Prisma.sql`m`, Prisma.sql`p`, ruleset.modes, ruleset.window, cutoffs)}
  `;
}

/**
 * Crea los premios de objeto que faltan: uno por tipo, día UTC y jugador.
 *
 * Las partidas candidatas salen de una sola consulta filtrada por la regla única
 * de clasificatorias de la edición, y la selección de la primera victoria del día
 * **de cada jugador** la hace `pickDailyAwards()`. Los triples
 * `(kind, day, winnerId)` que ya existen se excluyen antes de proponerlos, y además
 * la inserción usa `skipDuplicates` sobre `@@unique([kind, day, winnerId])`: si dos
 * pasadas coinciden, la segunda no crea nada y el resultado sigue siendo correcto.
 * Por la misma razón la pasada es **retroactiva**: recorre toda la ventana de la
 * edición y crea los premios que falten de partidas ya jugadas sin tocar los que ya
 * existen.
 *
 * `winReason` solo existe cuando se ha guardado el resumen de la partida y los
 * resúmenes se piden de más nuevos a más viejos, así que la primera victoria con
 * resumen conocido puede no ser la más temprana. El premio de un jugador y día UTC
 * **espera** mientras alguna de sus victorias tenga el resumen pendiente de revisar
 * (`pendingAwardDaysQuery()`): cuando los resúmenes están resueltos o pasa la ventana
 * de revisión, `pickDailyAwards()` elige la victoria más temprana entre todas las
 * candidatas conocidas. Además, si un premio ya creado apunta a una victoria posterior
 * porque su resumen llegó tarde, `reconcileAwardWinners()` corrige solo su
 * `winnerMatchId` a la más temprana (sin tocar portador, desventaja ni lanzamientos).
 * Las lecturas de candidatas, pendientes y premios existentes van en una sola
 * transacción `RepeatableRead`: un resumen no puede confirmarse entre ellas y dejar el
 * premio elegido con una foto incoherente.
 *
 * Devuelve cuántos premios se han creado y reconciliado, y las filas creadas. Un
 * fallo de lectura o de escritura se propaga: el worker lo recoge y sigue con la
 * pasada.
 */
export async function syncDailyObjectAwards(
  options: SyncDailyObjectAwardsOptions = {},
): Promise<SyncDailyObjectAwardsResult> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const random = options.random ?? Math.random;

  // El modo apagado no crea premios: se comprueba antes de leer el ruleset y las
  // partidas, así que una edición sin objetos no gasta la consulta cruda.
  if (!(await isObjectsModeEnabled(client))) {
    return { created: 0, updated: 0, awards: [] };
  }

  const ruleset = options.ruleset ?? (await readRuleset(client));

  if (ruleset.modes.length === 0) {
    return { created: 0, updated: 0, awards: [] };
  }

  const cutoffs = await readDivisionCutoffs(client);
  const reviewWindowHours =
    options.summaryReviewWindowHours ?? getAoe4WorldConfig().summaryReviewWindowHours;
  const { rows, pendingRows, existing, winnerMatches } = await client.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<AwardCandidateRow[]>(
        awardCandidatesQuery(ruleset, cutoffs),
      );
      const pendingRows = await tx.$queryRaw<AwardPendingRow[]>(
        pendingAwardDaysQuery(ruleset, cutoffs, now, reviewWindowHours),
      );
      const existing = await tx.objectAward.findMany({
        select: { id: true, kind: true, day: true, winnerId: true, winnerMatchId: true },
      });
      const winnerMatchIds = [...new Set(existing.map((award) => award.winnerMatchId))];
      const winnerMatches =
        winnerMatchIds.length === 0
          ? []
          : await tx.match.findMany({
              where: { id: { in: winnerMatchIds } },
              select: { id: true, gameId: true, playerId: true, startedAt: true },
            });

      return { rows, pendingRows, existing, winnerMatches };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  const candidates: AwardMatch[] = rows
    .filter((row) => row.startedAtMs <= now.getTime())
    .map((row) => ({
      id: row.id,
      gameId: row.gameId,
      playerId: row.playerId,
      startedAt: new Date(row.startedAtMs),
      winReason: row.winReason,
      durationSeconds: row.durationSeconds,
    }));
  const pending = pendingRows.map((row) => ({
    playerId: row.playerId,
    day: new Date(row.dayMs),
  }));
  const planned = pickDailyAwards(removePendingAwardDays(candidates, pending), {
    taken: existing,
  });
  const winnerMatchesById = new Map(
    winnerMatches.map((match) => [
      match.id,
      {
        gameId: match.gameId,
        playerId: match.playerId,
        startedAt: match.startedAt,
      },
    ]),
  );
  const corrections = reconcileAwardWinners(
    candidates,
    existing.map((award) => ({
      ...award,
      winnerMatch: winnerMatchesById.get(award.winnerMatchId) ?? null,
    })),
  );

  const awards =
    planned.length === 0
      ? []
      : await client.objectAward.createManyAndReturn({
          data: planned.map((award) => ({
            kind: award.kind,
            day: award.day,
            penaltyId: pickPenalty(award.kind, random).id,
            winnerId: award.winnerId,
            winnerMatchId: award.winnerMatchId,
            holderId: award.winnerId,
            // Ganar no aplica la desventaja: queda en su mano para lanzarlo.
            heldSince: null,
          })),
          skipDuplicates: true,
        });

  for (const correction of corrections) {
    await client.objectAward.update({
      where: { id: correction.awardId },
      data: { winnerMatchId: correction.winnerMatchId },
    });
  }

  return { created: awards.length, updated: corrections.length, awards };
}

/** Lo que ha cambiado una pasada de revocación por falta de directo. */
export type RevokeObjectAwardsFromStreamExcludedResult = {
  /** Premios eliminados: no se habían lanzado, así que no había nada que deshacer. */
  revoked: number;
  /** `ObjectAward.id` que se dejan como están y necesitan revisión manual del admin. */
  flagged: string[];
};

/**
 * Revoca los premios de objeto que se otorgaron sobre una partida **excluida por
 * falta de directo** (`Match.streamExcludedAt` informado).
 *
 * ## El agujero que tapa
 *
 * El worker resuelve la evidencia de directo antes de otorgar premios, pero el
 * orden solo cierra la carrera: la exclusión también se puede marcar por caminos
 * que no pasan por esa pasada (el panel) y una pasada a medias puede dejar el
 * premio escrito y la exclusión sin escribir. Recorrer aquí las partidas ya
 * excluidas es lo que hace que el estado se corrija solo en la pasada siguiente,
 * sin tocar a mano los datos.
 *
 * ## Qué se borra y qué no
 *
 * - **Sin `ObjectThrow` y sin `heldSince`**: el premio nunca se lanzó y nunca
 *   bloqueó partidas, así que se elimina. El `Cascade` de la base se lleva sus
 *   filas dependientes (`ObjectThrow`, `ObjectDraft`, `ObjectNotice`); al no haber
 *   lanzamientos no hay desventaja activa que deshacer ni partidas que desbloquear.
 *   `heldSince` solo se sella al lanzar o al devolver, así que un premio con
 *   `heldSince` informado y sin lanzamientos es un estado inconsistente.
 * - **Con algún `ObjectThrow`**: ya cambió el estado de otro jugador y borrarlo
 *   dejaría sus partidas marcadas sin la fila que lo explica. No se toca: se
 *   devuelve en `flagged` para que el admin decida.
 * - **Con `heldSince` informado y sin lanzamientos** (inconsistente): por el mismo
 *   motivo puede tener partidas marcadas con `excludedByAwardId`, así que tampoco se
 *   borra a ciegas y va a `flagged`.
 * - **Con `exitedAt` informado** (ya cerrado): no bloquea nada y se queda fuera de
 *   la consulta.
 *
 * La búsqueda va por **ids de partida** porque `ObjectAward.winnerMatchId` es un
 * `String` sin clave foránea. Es idempotente: lo que se revoca desaparece, y lo
 * marcado se vuelve a marcar en la siguiente pasada hasta que el admin lo resuelva.
 *
 * Devuelve lo revocado y lo marcado. Un fallo de lectura o de escritura se propaga:
 * el worker lo recoge y sigue con la pasada.
 */
export async function revokeObjectAwardsFromStreamExcluded(
  options: ObjectAwardsOptions = {},
): Promise<RevokeObjectAwardsFromStreamExcludedResult> {
  const client = options.client ?? db;

  // La misma puerta que el resto del módulo: con el modo apagado no se borra nada,
  // porque la exclusión es un efecto del modo y no una propiedad de las filas.
  if (!(await isObjectsModeEnabled(client))) {
    return { revoked: 0, flagged: [] };
  }

  const excluded = await client.match.findMany({
    where: { streamExcludedAt: { not: null } },
    select: { id: true },
  });

  if (excluded.length === 0) {
    return { revoked: 0, flagged: [] };
  }

  const awards = await client.objectAward.findMany({
    where: {
      // `winnerMatchId` no tiene FK: se busca por los ids de las partidas excluidas.
      winnerMatchId: { in: excluded.map((match) => match.id) },
      // Un premio cerrado ya no afecta a nada y no se toca.
      exitedAt: null,
    },
    select: {
      id: true,
      heldSince: true,
      throws: { select: { id: true } },
    },
  });

  const flagged: string[] = [];
  let revoked = 0;

  for (const award of awards) {
    // Lanzado: el borrado se llevaría por delante el rastro del lanzamiento y de las
    // partidas que ese lanzamiento marcó. Lo revisa el admin.
    if (award.throws.length > 0) {
      flagged.push(award.id);
      continue;
    }

    // Sin lanzamientos, `heldSince` informado es un estado inconsistente que puede
    // tener partidas marcadas: tampoco se borra a ciegas.
    if (award.heldSince !== null) {
      flagged.push(award.id);
      continue;
    }

    await client.objectAward.delete({ where: { id: award.id } });
    revoked += 1;
  }

  return { revoked, flagged };
}

export type GrantObjectAwardManuallyInput = {
  /** Solo `RELIQUIA` o `MONUMENTO`: `MONEDA` no admite alta manual. */
  kind: ObjectKind;
  /** `Match.id` de la victoria ganada por rendición. */
  matchId: string;
};

export type GrantObjectAwardManuallyOptions = {
  client?: ObjectAwardsClient;
  /** Tirada en `[0, 1)` para `pickPenalty()`. Por defecto, `Math.random`. */
  random?: () => number;
  /** Reloj que descarta partidas todavía no empezadas. Por defecto, ahora. */
  now?: Date;
};

/**
 * Alta manual excepcional de un objeto por **rendición del rival**.
 *
 * Es la única vía por la que una `"Surrender"` da objeto, y solo para `RELIQUIA` y
 * `MONUMENTO`: el admin revisa el VOD y decide si el rival se rindió a 3 minutos o
 * menos de la victoria sagrada o a 5 minutos o menos de la maravilla. El tiempo no
 * se valida aquí porque el resumen de AoE4World no trae ese estado; lo que sí se
 * valida es que la partida exista, sea de un aprobado, sea una victoria por rendición
 * y sea clasificatoria de la edición actual (con `countsAsRanked()` y el ruleset
 * vigente). Si la edición exige retransmisión (`streamingRequired`), también se exige
 * que la partida no tenga el directo marcado como no verificado.
 *
 * Deriva todo de la partida: `day` es la medianoche UTC de `startedAt` y el ganador
 * es el jugador de la fila. El premio nace como cualquier otro, con `holderId =
 * winnerId` y `heldSince = null`: ganar no aplica la desventaja, que empieza cuando el
 * ganador lanza el objeto o cuando se le devuelve. Respeta la unicidad
 * `(kind, day, winnerId)` con una lectura previa y con el `P2002` de la carrera:
 * otro jugador sí puede recibir ese mismo tipo ese día UTC.
 */
export async function grantObjectAwardManually(
  input: GrantObjectAwardManuallyInput,
  options: GrantObjectAwardManuallyOptions = {},
): Promise<Prisma.ObjectAwardModel> {
  const client = options.client ?? db;
  const random = options.random ?? Math.random;
  const now = options.now ?? new Date();
  const { kind, matchId } = input;

  // Una sola lectura de la configuración: la puerta del modo de objetos y la
  // exigencia de retransmisión salen del mismo documento.
  const config = await readEditionConfig(client);

  if (!config.objectsEnabled) {
    throw new Error("El modo de objetos está desactivado en esta edición.");
  }

  if (!isManualGrantKind(kind)) {
    throw new Error(
      kind === ObjectKind.MONEDA
        ? "La Moneda del Rey falsificada no se puede otorgar a mano: la excepción por rendición solo existe para la Reliquia pagana y el Monumento."
        : "Solo se pueden otorgar a mano la Reliquia pagana y el Monumento.",
    );
  }

  const match = await client.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      playerId: true,
      result: true,
      winReason: true,
      startedAt: true,
      finishedAt: true,
      mode: true,
      revertedAt: true,
      excludedByAwardId: true,
      streamExcludedAt: true,
      streamVerified: true,
      rawJson: true,
      player: {
        select: { status: true, profileId: true, registeredAt: true },
      },
    },
  });

  if (match === null) {
    throw new Error("La partida no existe.");
  }

  if (match.player.status !== "APPROVED") {
    throw new Error("El jugador de la partida no está aprobado.");
  }

  if (match.result !== "WIN") {
    throw new Error("La partida no es una victoria del jugador.");
  }

  if (!isSurrenderWinReason(match.winReason)) {
    throw new Error(
      "La partida no se ganó por rendición: la excepción manual solo se aplica a victorias por rendición del rival.",
    );
  }

  if (match.startedAt.getTime() > now.getTime()) {
    throw new Error("La partida todavía no ha empezado: no se puede otorgar el objeto.");
  }

  const [ruleset, cutoffs] = await Promise.all([
    readRuleset(client),
    readDivisionCutoffs(client),
  ]);

  const countsAsCurrentEdition =
    ruleset.modes.length > 0 &&
    match.mode !== null &&
    ruleset.modes.includes(match.mode) &&
    countsAsRanked(
      {
        mode: match.mode,
        result: match.result,
        startedAt: match.startedAt,
        finishedAt: match.finishedAt,
        revertedAt: match.revertedAt,
        excludedByAwardId: match.excludedByAwardId,
        streamExcludedAt: match.streamExcludedAt,
        rawJson: match.rawJson,
      },
      ruleset.window,
      match.player.registeredAt,
      { profileId: match.player.profileId, cutoffs },
    );

  if (!countsAsCurrentEdition) {
    throw new Error("La partida no es clasificatoria de la edición actual.");
  }

  // Solo bloquea con la retransmisión exigida: un `streamVerified === false` de una
  // edición anterior no debe impedir el alta si la edición actual no pide directo.
  if (config.streamingRequired && match.streamVerified === false) {
    throw new Error(
      "La partida no tiene evidencia de directo verificada y esta edición exige retransmisión: no se puede otorgar el objeto.",
    );
  }

  const day = objectDay(match.startedAt);
  const winnerId = match.playerId;
  const duplicateMessage = `Ese jugador ya tiene «${OBJECT_CATALOG[kind].name}» ese día UTC: solo puede tener un objeto de cada tipo por día.`;

  const existing = await client.objectAward.findUnique({
    where: { kind_day_winnerId: { kind, day, winnerId } },
    select: { id: true },
  });

  if (existing !== null) {
    throw new Error(duplicateMessage);
  }

  try {
    return await client.objectAward.create({
      data: {
        kind,
        day,
        penaltyId: pickPenalty(kind, random).id,
        winnerId,
        winnerMatchId: match.id,
        holderId: match.playerId,
        heldSince: null,
      },
    });
  } catch (error) {
    // Carrera entre dos altas del mismo (tipo, día, jugador): el índice único decide
    // y se responde con el mismo mensaje que la lectura previa.
    if (
      uniqueViolationOn(error, "kind") ||
      uniqueViolationOn(error, "day") ||
      uniqueViolationOn(error, "winnerId")
    ) {
      throw new Error(duplicateMessage);
    }

    throw error;
  }
}

/** Disponibilidad de un tipo de objeto para el día UTC y el jugador de una partida candidata. */
export type ManualGrantAvailability = {
  /** `true` si ese jugador todavía no tiene premio de ese tipo ese día UTC. */
  available: boolean;
  /** `ObjectAward.id` del premio que ya tiene ese jugador ese tipo y día, o `null`. */
  existingAwardId: string | null;
};

/** Disponibilidad de los dos tipos que admiten alta manual, indexada por `kind`. */
export type ManualGrantCandidateAvailability = {
  [kind in ManualGrantKind]: ManualGrantAvailability;
};

/**
 * Una partida ganada por rendición que el panel ofrece para el alta manual.
 *
 * El formulario manda `matchId` y `kind`. `availability` dice, para cada tipo que
 * admite la excepción, si ese jugador tiene libre su día UTC o ya tiene un premio de
 * ese tipo ese día: el panel debe ofrecer solo los tipos disponibles y puede
 * deshabilitar los ocupados. Otro jugador sí puede recibir ese mismo tipo ese día.
 */
export type ManualGrantCandidateView = {
  /** `Match.id`: es lo que viaja a `grantObjectAwardManually()`. */
  matchId: string;
  gameId: string;
  playerId: string;
  playerName: string;
  profileId: number;
  /** Enlace al perfil en AoE4World, ya montado. */
  profileUrl: string;
  /** Enlace a la partida en AoE4World, ya montado. */
  matchUrl: string;
  startedAt: Date;
  /** Medianoche UTC del día de la partida: parte de la clave de unicidad del premio. */
  day: Date;
  availability: ManualGrantCandidateAvailability;
};

/** Una fila cruda de la consulta de candidatas al alta manual. */
type ManualGrantCandidateRow = {
  id: string;
  gameId: string;
  playerId: string;
  profileId: number;
  playerName: string;
  startedAtMs: number;
  winReason: string | null;
};

/**
 * Las victorias por rendición que pueden recibir un alta manual, en una consulta.
 *
 * Reutiliza `rankedMatchSql()` —la misma regla que puntúa y que usa
 * `awardCandidatesQuery()`— con la fila de `Player` delante, y añade solo lo propio
 * de la excepción: jugador aprobado, victoria y `winReason` informado. El motivo de
 * rendición se filtra en memoria con `isSurrenderWinReason()` para compartir el
 * mismo criterio tolerante del servicio.
 */
function manualGrantCandidatesQuery(
  ruleset: ScoringRuleset,
  cutoffs: LadderCutoffsTable | null,
): Prisma.Sql {
  return Prisma.sql`
    select m."id" as "id",
           m."gameId" as "gameId",
           p."id" as "playerId",
           p."profileId" as "profileId",
           p."name" as "playerName",
           (extract(epoch from m."startedAt" at time zone 'UTC') * 1000)::double precision as "startedAtMs",
           m."winReason" as "winReason"
    from "Match" m
    join "Player" p on p."id" = m."playerId"
    where p."status" = 'APPROVED'
      and m."result" = 'WIN'
      and m."winReason" is not null
      and ${rankedMatchSql(Prisma.sql`m`, Prisma.sql`p`, ruleset.modes, ruleset.window, cutoffs)}
    order by m."startedAt" desc, m."gameId" desc, p."id" desc
  `;
}

export type ListManualGrantCandidatesOptions = ObjectAwardsOptions & {
  /** Reloj que descarta partidas todavía no empezadas. Por defecto, ahora. */
  now?: Date;
};

/**
 * Las partidas que el panel ofrece para el **alta manual por rendición**.
 *
 * Son las victorias de jugadores aprobados con motivo de rendición
 * (`isSurrenderWinReason()`) que son clasificatorias de la edición actual según
 * `rankedMatchSql()`: misma ventana, modos, corte de inscripción y equipos
 * equilibrados. Van ordenadas de más reciente a más antigua. Para cada una se adjunta
 * la disponibilidad de `RELIQUIA` y `MONUMENTO` ese día UTC para su jugador;
 * `MONEDA` no se lista porque no admite la excepción.
 *
 * Si el ruleset no tiene modos, devuelve vacío sin lanzar. Un fallo de la base se
 * propaga.
 */
export async function listManualGrantCandidatesForAdmin(
  options: ListManualGrantCandidatesOptions = {},
): Promise<ManualGrantCandidateView[]> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const ruleset = await readRuleset(client);

  if (ruleset.modes.length === 0) {
    return [];
  }

  const cutoffs = await readDivisionCutoffs(client);
  const rows = await client.$queryRaw<ManualGrantCandidateRow[]>(
    manualGrantCandidatesQuery(ruleset, cutoffs),
  );

  const candidates = rows
    .filter((row) => row.startedAtMs <= now.getTime() && isSurrenderWinReason(row.winReason))
    .map((row) => {
      const startedAt = new Date(row.startedAtMs);
      const day = objectDay(startedAt);

      return { row, startedAt, day };
    });

  if (candidates.length === 0) {
    return [];
  }

  const daysByKey = new Map<number, Date>();

  for (const candidate of candidates) {
    daysByKey.set(candidate.day.getTime(), candidate.day);
  }

  const existing = await client.objectAward.findMany({
    where: {
      kind: { in: [...MANUAL_GRANT_KINDS] },
      day: { in: [...daysByKey.values()] },
    },
    select: { id: true, kind: true, day: true, winnerId: true },
  });

  const takenByKey = new Map<string, string>();

  for (const award of existing) {
    takenByKey.set(
      `${award.kind}:${award.day.getTime()}:${award.winnerId}`,
      award.id,
    );
  }

  const availabilityFor = (
    kind: ManualGrantKind,
    day: Date,
    winnerId: string,
  ): ManualGrantAvailability => {
    const existingAwardId =
      takenByKey.get(`${kind}:${day.getTime()}:${winnerId}`) ?? null;

    return { available: existingAwardId === null, existingAwardId };
  };

  return candidates.map(({ row, startedAt, day }) => ({
    matchId: row.id,
    gameId: row.gameId,
    playerId: row.playerId,
    playerName: row.playerName,
    profileId: row.profileId,
    profileUrl: aoe4WorldProfileUrl(row.profileId),
    matchUrl: aoe4WorldGameUrl(row.profileId, row.gameId),
    startedAt,
    day,
    availability: {
      [ObjectKind.RELIQUIA]: availabilityFor(ObjectKind.RELIQUIA, day, row.playerId),
      [ObjectKind.MONUMENTO]: availabilityFor(ObjectKind.MONUMENTO, day, row.playerId),
    },
  }));
}

/** Una ventana con desventaja activa, ya sin los campos nulos que no pueden serlo. */
type OpenWindow = {
  id: string;
  holderId: string;
  heldSince: Date;
};

/**
 * El `updateMany` que marca las partidas de una ventana.
 *
 * Va en su propia función porque `throwObject()` tiene que ejecutar exactamente
 * esta marca **antes** de mover la ventana, y la quiere en la misma transacción
 * que el lanzamiento. Solo toca las partidas que aún no tienen marca
 * (`excludedByAwardId: null`), así que es idempotente y nunca pisa la exclusión de
 * otro objeto.
 */
function blockWindowUpdate(
  client: Pick<PrismaClient, "match">,
  award: OpenWindow,
): Prisma.PrismaPromise<Prisma.BatchPayload> {
  return client.match.updateMany({
    where: {
      playerId: award.holderId,
      excludedByAwardId: null,
      startedAt: { gt: award.heldSince },
    },
    data: { excludedByAwardId: award.id },
  });
}

/**
 * Marca las partidas que caen dentro de cada **desventaja activa**.
 *
 * Es la materialización de `isMatchBlocked()` sobre la base: las partidas del
 * portador con `startedAt > heldSince` quedan con `excludedByAwardId` y el motor
 * las lee con `paysVictoryPoints()`: siguen contando para los objetivos,
 * `wins`, `matches`, `streak` y los desempates, pero no cobran los puntos de
 * victoria ni el bono de evento. El borde de `heldSince` es estricto —la partida
 * que estaba en juego cuando llegó la desventaja cuenta—, y por eso el filtro empieza
 * en `gt`; el borde de `exitedAt` lo resuelve `fulfillObject()`, que cierra la ventana
 * y desbloquea a partir de la partida que cumple.
 *
 * Solo recorre premios con **desventaja activa** (`heldSince` no nulo y `exitedAt` a
 * `null`): un objeto ganado sin lanzar no marca ninguna partida. Una ventana cerrada ya
 * no bloquea nada. De ahí la limitación conocida y documentada: una partida que llega
 * a la base después de cerrar la ventana no se quema.
 *
 * Es idempotente: solo marca las que tienen `excludedByAwardId` a `null`, así que
 * dos pasadas seguidas no cambian nada y la segunda devuelve 0. Devuelve cuántas
 * partidas ha marcado de nuevo, que es lo que el worker usa para forzar el
 * recálculo.
 */
export async function applyObjectBlocks(options: ObjectAwardsOptions = {}): Promise<number> {
  const client = options.client ?? db;

  // Con el modo apagado no se marca ninguna partida: la exclusión es un efecto del
  // modo, no una propiedad de las filas que ya existan.
  if (!(await isObjectsModeEnabled(client))) {
    return 0;
  }

  const awards = await client.objectAward.findMany({
    where: { holderId: { not: null }, heldSince: { not: null }, exitedAt: null },
    select: { id: true, holderId: true, heldSince: true },
  });

  const open: OpenWindow[] = awards.flatMap((award) =>
    award.holderId === null || award.heldSince === null
      ? []
      : [{ id: award.id, holderId: award.holderId, heldSince: award.heldSince }],
  );

  let blocked = 0;

  for (const award of open) {
    const result = await blockWindowUpdate(client, award);
    blocked += result.count;
  }

  return blocked;
}

export type DisableObjectsModeOptions = ObjectAwardsOptions & {
  /** Instante con el que se cierran los premios pendientes. Por defecto, ahora. */
  now?: Date;
};

/** Lo que ha cambiado el apagado del modo. */
export type DisableObjectsModeResult = {
  /** Premios abiertos que se han cerrado (incluidos los ganados sin lanzar). */
  closed: number;
  /** Partidas que se han desbloqueado. */
  unblocked: number;
};

/**
 * Apaga el modo de objetos **de verdad**: cierra los premios abiertos y desbloquea
 * todas las partidas marcadas.
 *
 * Lo llama `saveEditionConfig` cuando el interruptor queda apagado, **fuera** de la
 * transacción que guarda la configuración: el cambio ya está escrito y esto es su
 * efecto. No hay congelación ni reanudación: los premios se cierran con `exitedAt` en
 * `now` y ninguna partida vuelve a quedar excluida, porque `applyObjectBlocks()` no
 * marca nada con el modo apagado. Volver a encenderlo no reabre nada: empieza limpio.
 *
 * Es idempotente: con los premios ya cerrados y las partidas ya desbloqueadas, las dos
 * escrituras no cambian ninguna fila y devuelve ceros. **No borra el histórico**: los
 * premios y sus lanzamientos siguen ahí y el panel los sigue enseñando. Un premio
 * ganado sin lanzar también se cierra: al reencender el modo se empieza limpio.
 */
export async function disableObjectsMode(
  options: DisableObjectsModeOptions = {},
): Promise<DisableObjectsModeResult> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();

  // En una transacción, para que no quede un estado intermedio con los premios
  // cerrados y las partidas todavía bloqueadas, que el worker ya no desbloquearía.
  const [awards, matches] = await client.$transaction([
    client.objectAward.updateMany({
      where: { exitedAt: null },
      data: { exitedAt: now },
    }),
    client.match.updateMany({
      where: { excludedByAwardId: { not: null } },
      data: { excludedByAwardId: null },
    }),
  ]);

  return { closed: awards.count, unblocked: matches.count };
}

/** Un lanzamiento tal y como lo necesitan las reglas: destino, fecha y devolución. */
export type ObjectThrowRow = ObjectThrowRecord & { returned: boolean };

/** Lo que decide si un jugador puede recibir un objeto: sus lanzamientos y su tipo. */
export type ObjectThrowBlockers = {
  /** Todos los lanzamientos del objeto, para `objectLost()` y la regla Y. */
  throws: ObjectThrowRow[];
  /**
   * Desventajas activas del mismo tipo que ya tiene abiertas. Un objeto ganado sin
   * lanzar no entra: no bloquea recibir una desventaja del mismo tipo.
   */
  applications: KindApplication[];
};

/**
 * Todo lo que bloquea a un destino o al lanzador para **este** objeto, en dos
 * consultas.
 *
 * Es la lectura que comparten `throwObject()` y el autocompletado del comando: la
 * definición de "quién puede recibirlo" tiene que ser una sola, o el desplegable
 * ofrecería nombres que el lanzamiento rechaza. No decide nada: devuelve los datos y
 * las reglas puras (`diagnoseThrowBlock()`, que apoya en `sameTargetBlocked()` y
 * `sameKindBlocked()`) son las que filtran y explican el motivo.
 *
 * La regla del mismo tipo es de **una desventaja activa a la vez** (issue 318):
 * solo bloquea una desventaja activa del mismo tipo en el objetivo o, si se lanza un
 * objeto sin estrenar, en el lanzador al que una devolución se la aplicaría.
 */
export async function readObjectThrowBlockers(
  client: Pick<PrismaClient, "objectAward" | "objectThrow">,
  award: { id: string; kind: ObjectKind },
  now: Date,
): Promise<ObjectThrowBlockers> {
  void now;
  const [throws, openSameKind] = await Promise.all([
    client.objectThrow.findMany({
      where: { awardId: award.id },
      select: { fromId: true, toId: true, at: true, returned: true },
    }),
    client.objectAward.findMany({
      where: { kind: award.kind, exitedAt: null, holderId: { not: null } },
      select: { kind: true, holderId: true, heldSince: true, day: true },
    }),
  ]);

  return {
    throws: throws.map((item) => ({
      toId: item.toId,
      at: item.at,
      returned: item.returned,
    })),
    applications: [
      ...openSameKind.flatMap((item) =>
        item.holderId === null
          ? []
          : [
              {
                kind: item.kind,
                holderId: item.holderId,
                // Un premio ganado sin lanzar no tiene heldSince y no bloquea; su day
                // queda solo como respaldo de fecha.
                at: item.heldSince ?? item.day,
                pending: true,
                disadvantageActive: item.heldSince !== null,
              },
            ],
      ),
    ],
  };
}

/**
 * Los bloqueos de lanzamiento de varios premios abiertos para el panel, leídos con
 * la misma `readObjectThrowBlockers()` que el backend y el bot.
 *
 * No se puede reutilizar la lista de `listObjectAwardsForAdmin()`: solo trae los
 * últimos 14 días y una desventaja activa sobre un premio anterior sigue bloqueando el
 * destino.
 */
export async function readObjectThrowBlockersForAdmin(
  options: ObjectAwardsOptions & {
    awards: ReadonlyArray<{ id: string; kind: ObjectKind }>;
    now?: Date;
  },
): Promise<Map<string, ObjectThrowBlockers>> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const entries = await Promise.all(
    options.awards.map(async (award) => {
      const blockers = await readObjectThrowBlockers(client, award, now);
      return [award.id, blockers] as const;
    }),
  );

  return new Map(entries);
}

export type ThrowObjectOptions = ObjectAwardsOptions & {  awardId: string;
  /** `Player.id` del objetivo del lanzamiento. */
  toId: string;
  now?: Date;
  /** Tirada en `[0, 1)`; por defecto, `Math.random`. */
  random?: () => number;
};

export type ThrowObjectResult = {
  /** `true` = se devolvió: la desventaja se queda en el lanzador y el objeto se pierde. */
  returned: boolean;
  /** Probabilidad de devolución que se aplicó, ya degradada si faltaban puestos. */
  probability: number;
  /** La tirada que se consumió, tal cual se guarda en `ObjectThrow.roll`. */
  roll: number;
  /** `Player.id` del portador después del lanzamiento. */
  holderId: string;
};

/**
 * Toma un cerrojo consultivo de transacción en Postgres para serializar los
 * lanzamientos que afectan al mismo premio o al mismo `(tipo, jugador)`.
 *
 * `hashtext()` convierte la clave en el `int4` que espera
 * `pg_advisory_xact_lock()`. El `::text` no es cosmético: la función devuelve `void`
 * y Prisma no sabe deserializar ese tipo. Se toma dentro de la transacción, así que
 * se libera sola al confirmar o deshacer.
 */
async function lockObjectThrow(
  client: Pick<PrismaClient, "$queryRaw">,
  key: string,
): Promise<void> {
  await client.$queryRaw`select pg_advisory_xact_lock(hashtext(${`object-throw:${key}`}))::text`;
}

/**
 * Lanza un objeto a otro jugador.
 *
 * Valida, en este orden: que el modo de objetos esté encendido, que la edición no haya
 * terminado (`editionEnded(ruleset.window, now)`: acabada la edición no se lanzan
 * objetos), que el premio exista, que tenga portador y siga abierto, que el
 * objetivo no sea el portador, que el objeto no se haya **perdido** en un lanzamiento
 * anterior (se devolvió), que ese objetivo no haya recibido ya el objeto hoy (regla Y) y
 * que el objetivo no tenga ya una desventaja activa de ese tipo (issue 318: un objeto
 * ganado sin lanzar del mismo tipo no bloquea; sí una desventaja activa, aunque la
 * desventaja sea distinta). Si el objeto se lanza sin desventaja activa, también se
 * rechaza cuando una devolución aplicaría una segunda desventaja del mismo tipo al
 * lanzador. Se puede lanzar tanto un objeto ganado sin lanzar (`heldSince = null`)
 * como uno con desventaja activa. Los errores son `Error` con el texto en español que
 * el panel enseñará tal cual.
 *
 * La probabilidad sale del puesto de los dos en `PlayerScore` del ruleset vigente.
 * Si falta la fila de alguno (un alta recién aprobada, un recálculo a medias) se
 * degrada a 0,01 con `throwReturnProbability()`: el lanzamiento no se bloquea por
 * un dato administrativo y el objeto viaja al objetivo salvo una tirada mínima.
 *
 * Si **no** se devuelve, marca las partidas de la ventana anterior **solo si el
 * lanzador tenía desventaja activa** (`heldSince != null`) y mueve el portador dejando
 * la ventana nueva abierta en el instante del lanzamiento, todo en la misma transacción
 * que el `ObjectThrow`. Si era el ganador sin lanzar, sus partidas no se marcan. Si
 * **se devuelve**, el objeto **se pierde**: el portador sigue siendo el lanzador, se
 * anota el lanzamiento con `returned = true` y, si el lanzador no tenía desventaja
 * activa (`heldSince = null`), se sella `heldSince = now` para que empiece a contar en
 * ese instante; si ya tenía una, se conserva. No se puede relanzar nunca (issue 224).
 *
 * Las comprobaciones y las escrituras van en la misma transacción interactiva, con
 * cerrojos consultivos de Postgres (`pg_advisory_xact_lock`) por premio y por
 * `(tipo, jugador)` de los dos afectados, tomados en orden determinista. Así dos
 * lanzamientos simultáneos del mismo tipo no pueden pasar los dos la comprobación
 * de desventaja activa y dejar dos desventajas activas en la misma persona: el
 * segundo espera al primero y vuelve a leer el estado ya confirmado.
 */
export async function throwObject(options: ThrowObjectOptions): Promise<ThrowObjectResult> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const random = options.random ?? Math.random;
  const { awardId, toId } = options;

  if (!(await isObjectsModeEnabled(client))) {
    throw new Error("El modo de objetos está desactivado en esta edición.");
  }

  const ruleset = await readRuleset(client);

  if (editionEnded(ruleset.window, now)) {
    throw new Error("La edición ya ha terminado: no se pueden lanzar objetos.");
  }

  const award = await client.objectAward.findUnique({ where: { id: awardId } });

  if (award === null) {
    throw new Error("El objeto no existe.");
  }

  if (award.holderId === null) {
    throw new Error("El objeto no tiene portador.");
  }

  if (award.exitedAt !== null) {
    throw new Error("El objeto ya no está pendiente.");
  }

  if (toId === award.holderId) {
    throw new Error("El objeto no se puede lanzar a quien ya lo tiene.");
  }

  const target = await client.player.findUnique({
    where: { id: toId },
    select: { id: true, name: true },
  });

  if (target === null) {
    throw new Error("El jugador de destino no existe.");
  }


  return client.$transaction(async (tx) => {
    // Primero el premio: fija el portador actual aunque otro lanzamiento del mismo
    // objeto haya podido moverlo entre la lectura previa y la transacción.
    await lockObjectThrow(tx, `award:${awardId}`);

    const current = await tx.objectAward.findUnique({ where: { id: awardId } });

    if (current === null) {
      throw new Error("El objeto no existe.");
    }

    const holderId = current.holderId;

    if (holderId === null) {
      throw new Error("El objeto no tiene portador.");
    }

    if (current.exitedAt !== null) {
      throw new Error("El objeto ya no está pendiente.");
    }

    if (toId === holderId) {
      throw new Error("El objeto no se puede lanzar a quien ya lo tiene.");
    }

    // El lanzador puede recibir una devolución y el objetivo el objeto: los dos
    // entran en el cerrojo del tipo, en orden fijo para no cruzarse con otro
    // lanzamiento que toque a los mismos jugadores.
    const kindLocks = [
      `kind:${current.kind}:${holderId}`,
      `kind:${current.kind}:${toId}`,
    ].sort();

    for (const key of kindLocks) {
      await lockObjectThrow(tx, key);
    }

    const { throws, applications } = await readObjectThrowBlockers(tx, current, now);

    if (objectLost(throws)) {
      throw new Error(
        "El objeto se perdió al devolverse el lanzamiento: la desventaja sigue pendiente y ya no se puede volver a lanzar.",
      );
    }

    // Regla Y y regla del mismo tipo (issue 318): como mucho una desventaja activa
    // de cada tipo por persona. Un objeto ganado sin lanzar no bloquea. El
    // diagnóstico distingue el motivo para que el bot lo explique.
    const block = diagnoseThrowBlock({
      kind: current.kind,
      throws,
      applications,
      toId,
      day: now,
      targetName: target.name,
    });

    if (block !== null) {
      throw new Error(block.text);
    }

    if (
      returnWouldDuplicateKind(
        applications,
        current.kind,
        holderId,
        current.heldSince !== null,
      )
    ) {
      throw new Error(returnDuplicateKindText(current.kind));
    }

    const [throwerScore, targetScore, totalPlayers] = await Promise.all([
      tx.playerScore.findUnique({
        where: { playerId_ruleSetVersion: { playerId: holderId, ruleSetVersion: ruleset.version } },
        select: { rank: true },
      }),
      tx.playerScore.findUnique({
        where: { playerId_ruleSetVersion: { playerId: toId, ruleSetVersion: ruleset.version } },
        select: { rank: true },
      }),
      tx.playerScore.count({ where: { ruleSetVersion: ruleset.version } }),
    ]);

    const probability = throwReturnProbability({
      throwerRank: throwerScore?.rank ?? null,
      targetRank: targetScore?.rank ?? null,
      totalPlayers,
    });
    const roll = random();
    const returned = roll < probability;

    if (returned) {
      // Ganado sin lanzar: la devolución le impone la desventaja desde ahora; si ya
      // tenía desventaja activa, conserva su heldSince y la ventana no se toca.
      await tx.objectThrow.create({
        data: { awardId, fromId: holderId, toId, at: now, roll, returned: true },
      });

      if (current.heldSince === null) {
        await tx.objectAward.update({
          where: { id: awardId },
          data: { heldSince: now },
        });
      }
    } else {
      const createThrow = () =>
        tx.objectThrow.create({
          data: { awardId, fromId: holderId, toId, at: now, roll, returned: false },
        });
      const moveWindow = () =>
        tx.objectAward.update({
          where: { id: awardId },
          // La fila guarda **una** ventana, así que la anterior no se puede cerrar
          // aquí sin cerrar también la nueva: su rastro queda en las partidas ya
          // marcadas y en el `ObjectThrow` que acaba de crearse, y `exitedAt` vuelve
          // a `null` para que el objetivo quede con la desventaja activa. Con
          // `exitedAt = now` la ventana nueva nacería vacía.
          data: { exitedAt: null, holderId: toId, heldSince: now },
        });

      if (current.heldSince === null) {
        // El lanzador era el ganador sin lanzar: no tenía ventana que marcar.
        await createThrow();
        await moveWindow();
      } else {
        await blockWindowUpdate(tx, {
          id: current.id,
          holderId,
          heldSince: current.heldSince,
        });
        await createThrow();
        await moveWindow();
      }
    }

    return {
      returned,
      probability,
      roll,
      holderId: returned ? holderId : toId,
    };
  });
}

export type FulfillObjectOptions = ObjectAwardsOptions & {
  awardId: string;
  /** `Match.id` de la partida con la que se da la desventaja por cumplida. */
  matchId: string;
};

/**
 * Da la desventaja **activa** por **cumplida** sobre una partida concreta.
 *
 * Valida que el premio siga abierto y tenga desventaja activa (`heldSince != null`: un
 * objeto ganado sin lanzar no se puede cumplir), que la partida sea del portador y que
 * haya empezado **después** de `heldSince` (una partida que ya estaba en marcha cuando
 * llegó la desventaja no puede cumplirla). Cierra la ventana en el `startedAt` de esa
 * partida y desbloquea las que tuvieran **ese** `excludedByAwardId` y empezaran en
 * o después de ese instante: la partida que cumple la desventaja vuelve a cobrar
 * los puntos de victoria, y las anteriores siguen sin cobrarlos (aunque ya contaban
 * para el resto de objetivos y para `wins`/`matches`/`streak`).
 *
 * Devuelve la fila del premio ya actualizada.
 */
export async function fulfillObject(
  options: FulfillObjectOptions,
): Promise<Prisma.ObjectAwardModel> {
  const client = options.client ?? db;
  const { awardId, matchId } = options;

  if (!(await isObjectsModeEnabled(client))) {
    throw new Error("El modo de objetos está desactivado en esta edición.");
  }

  const award = await client.objectAward.findUnique({ where: { id: awardId } });

  if (award === null) {
    throw new Error("El objeto no existe.");
  }

  if (award.holderId === null) {
    throw new Error("El objeto no tiene portador.");
  }

  if (award.exitedAt !== null) {
    throw new Error("El objeto ya no está pendiente.");
  }

  if (award.heldSince === null) {
    throw new Error(
      "El objeto no tiene una desventaja pendiente: lo tiene en su poder el ganador sin lanzar y sus partidas puntúan con normalidad.",
    );
  }

  const match = await client.match.findUnique({ where: { id: matchId } });

  if (match === null) {
    throw new Error("La partida no existe.");
  }

  if (match.playerId !== award.holderId) {
    throw new Error("La partida no es del portador del objeto.");
  }

  if (match.startedAt.getTime() <= award.heldSince.getTime()) {
    throw new Error("La partida empezó antes de que el portador recibiera el objeto.");
  }

  const [, updated] = await client.$transaction([
    client.match.updateMany({
      where: {
        playerId: award.holderId,
        excludedByAwardId: award.id,
        startedAt: { gte: match.startedAt },
      },
      data: { excludedByAwardId: null },
    }),
    client.objectAward.update({
      where: { id: awardId },
      data: { exitedAt: match.startedAt, satisfiedByMatchId: matchId },
    }),
  ]);

  return updated;
}

/* -------------------------------------------------------------------------- */
/* Cumplimiento automático                                                     */
/* -------------------------------------------------------------------------- */

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : `Error desconocido: ${String(error)}`;
}

/** Lo que ha dejado una pasada de cumplimiento automático. */
export type AutoFulfillObjectAwardsResult = {
  /** Premios con desventaja activa revisados en esta pasada. */
  checked: number;
  /** Premios cerrados automáticamente. */
  fulfilled: number;
  /** `ObjectAward.id` de los cerrados, para poder avisarlos al canal. */
  fulfilledAwardIds: string[];
  /**
   * Premios que se han quedado como estaban porque una partida **no tenía datos
   * suficientes** (sin summary, `buildOrder` ilegible o una regla que no se puede
   * decidir con esa partida). No es un fallo: es la parada de seguridad.
   */
  awaitingData: number;
  /** Lo que no se ha podido hacer, en texto legible para el rastro. */
  warnings: string[];
};

/**
 * Cierra solo los objetos cuya desventaja se ha cumplido, **con los hechos del
 * summary** (issue 284).
 *
 * ## La regla
 *
 * Solo se consideran premios con **desventaja activa** (`heldSince != null`, `exitedAt =
 * null`): un premio ganado sin lanzar no tiene partidas marcadas ni nada que cumplir.
 * Por cada uno se leen las partidas del portador que el propio premio tiene excluidas
 * (`excludedByAwardId = award.id`, `startedAt > heldSince`, de la más antigua a la más
 * nueva) y la decisión la toma `scanPenaltyMatches()`
 * (`object-penalties.ts`), que es pura y se prueba sin base. La **primera que cumple**
 * la desventaja cierra el objeto con `fulfillObject()`: esa partida y las siguientes
 * vuelven a cobrar los puntos de victoria. **Solo las victorias cumplen**: una derrota
 * se salta sin leer el resumen. Si una partida **incumple**, se sigue con la siguiente.
 *
 * ## La parada
 *
 * Si una partida **no tiene datos suficientes** —`summaryObjectFacts` a `null`, un
 * JSON ilegible o una regla que no se puede decidir— la pasada **se detiene en ese
 * premio** y no mira las partidas posteriores. Una partida anterior sin summary
 * podría cumplir la desventaja, y cerrar el objeto sobre una posterior dejaría la
 * anterior (y las de en medio) excluidas para siempre sin motivo. El objeto se queda
 * pendiente y lo cierra el admin a mano.
 *
 * ## Races y modo apagado
 *
 * Se relee el estado en cada pasada y `fulfillObject()` vuelve a validar el modo, que
 * el premio siga pendiente, que la partida sea del portador y que empiece después de
 * `heldSince`: si algo cambió entre la lectura y la escritura, lanza y aquí solo se
 * apunta un aviso. Un fallo en un premio no impide cerrar los demás, y con el modo
 * apagado no se lee nada.
 *
 * La llama el worker **después** de `applyObjectBlocks()` y antes de decidir si
 * recalcula, en la misma pasada que rellena los summaries.
 */
export async function autoFulfillObjectAwards(
  options: ObjectAwardsOptions = {},
): Promise<AutoFulfillObjectAwardsResult> {
  const client = options.client ?? db;
  const result: AutoFulfillObjectAwardsResult = {
    checked: 0,
    fulfilled: 0,
    fulfilledAwardIds: [],
    awaitingData: 0,
    warnings: [],
  };

  if (!(await isObjectsModeEnabled(client))) {
    return result;
  }

  const awards = await client.objectAward.findMany({
    where: { holderId: { not: null }, heldSince: { not: null }, exitedAt: null },
    select: { id: true, holderId: true, heldSince: true, penaltyId: true },
    orderBy: { heldSince: "asc" },
  });

  for (const award of awards) {
    if (award.holderId === null || award.heldSince === null) {
      continue;
    }

    result.checked += 1;

    try {
      const matches = await client.match.findMany({
        where: {
          playerId: award.holderId,
          excludedByAwardId: award.id,
          // Estricto, como `isMatchBlocked()` y `fulfillObject()`: una partida ya
          // empezada cuando llegó el objeto no lo puede cumplir.
          startedAt: { gt: award.heldSince },
        },
        orderBy: [{ startedAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          result: true,
          durationSeconds: true,
          winReason: true,
          summaryObjectFacts: true,
        },
      });

      // La decisión es pura (`scanPenaltyMatches()`): recorre en orden y se para en la
      // primera partida sin datos, para no cerrar sobre una posterior.
      const scan = scanPenaltyMatches(
        award.penaltyId,
        matches.map((match) => ({
          matchId: match.id,
          facts: readObjectFacts(match.summaryObjectFacts),
          match: {
            result: match.result,
            durationSeconds: match.durationSeconds,
            winReason: match.winReason,
          },
        })),
      );

      if (scan.kind === "stopped") {
        result.awaitingData += 1;
      } else if (scan.kind === "fulfilled") {
        await fulfillObject({ awardId: award.id, matchId: scan.matchId, client });
        result.fulfilled += 1;
        result.fulfilledAwardIds.push(award.id);
      }
    } catch (error) {
      result.warnings.push(
        `objeto ${award.id}: no se ha podido cerrar automáticamente (${toErrorMessage(error)})`,
      );
    }
  }

  return result;
}

/** Un jugador de la vista del panel: el nombre y el perfil ya resueltos. */
export type ObjectAwardPlayerView = {
  playerId: string;
  profileId: number | null;
  name: string | null;
  avatarUrl: string | null;
  /** Enlace al perfil en AoE4World; `null` si el jugador ya no existe. */
  profileUrl: string | null;
  /** `Player.discordUserId`: la cuenta vinculada por OAuth, o `null`. */
  discordUserId: string | null;
  /** `Player.discordUsername`: el `@usuario` sin arroba, o `null`. */
  discordUsername: string | null;
};

/**
 * El último privado de un objeto, tal y como lo enseña el panel.
 *
 * `status` distingue "salió" de "no hay cuenta" y de "falló": son tres cosas
 * distintas y la tercera se puede reintentar. `discordUserId` es la cuenta a la que
 * se intentó mandar, ya resuelta, y `reason` el motivo cuando no salió.
 */
export type ObjectAwardNoticeView = {
  kind: ObjectNoticeKind;
  status: ObjectNoticeStatus;
  discordUserId: string | null;
  messageId: string | null;
  reason: string | null;
  attemptedAt: Date;
};

/** Un lanzamiento tal y como lo pinta el panel. */
export type ObjectThrowView = {
  id: string;
  from: ObjectAwardPlayerView;
  to: ObjectAwardPlayerView;
  at: Date;
  roll: number;
  returned: boolean;
};

/** Un premio con todo lo que la UI necesita, sin lógica que resolver. */
export type ObjectAwardAdminView = {
  id: string;
  kind: ObjectKind;
  /** Nombre del catálogo (`Reliquia pagana`, `Moneda del Rey falsificada`…). */
  kindName: string;
  /** Con qué victoria se obtiene, en una línea. */
  obtainedBy: string;
  day: Date;
  /** La desventaja resuelta contra el catálogo. `text` es `null` si el id no está. */
  penalty: { id: string; text: string | null };
  winner: ObjectAwardPlayerView;
  holder: ObjectAwardPlayerView | null;
  heldSince: Date | null;
  exitedAt: Date | null;
  /**
   * Origen para el portador actual: `won` si lo tiene quien lo ganó (sin lanzar o
   * devuelto) y `received` si es otra persona a la que se lo lanzaron.
   */
  origin: "won" | "received";
  /** `true` si el premio sigue abierto (`exitedAt` a `null`), tenga o no desventaja activa. */
  pending: boolean;
  /**
   * `true` si tiene la **desventaja activa** (`heldSince` informado y `exitedAt` a
   * `null`): es lo único que bloquea partidas y se puede cumplir. Un premio ganado sin
   * lanzar tiene `heldSince = null` y `disadvantageActive = false`.
   */
  disadvantageActive: boolean;
  /** `true` si se puede lanzar: premio abierto, con portador y sin devolución previa. */
  canThrow: boolean;
  /** `true` si se puede dar por cumplida: desventaja activa. */
  canFulfill: boolean;
  /**
   * `true` si el objeto **se perdió** al devolverse un lanzamiento: la desventaja
   * sigue pendiente, pero el objeto ya no está en ninguna mano y no se puede volver a
   * lanzar. El panel tiene que ocultar el formulario de lanzamiento en ese caso.
   */
  lost: boolean;
  /** La partida que dio la desventaja por cumplida, si la hay. */
  satisfiedBy: {
    matchId: string;
    gameId: string;
    startedAt: Date;
    result: string | null;
  } | null;
  /** Lanzamientos del objeto, del más antiguo al más reciente. */
  throws: ObjectThrowView[];
  /**
   * El último privado que se intentó mandar al **portador actual**, o `null` si no
   * consta ninguno (un objeto anterior a esta funcionalidad). Lo elige el servicio:
   * el aviso del premio, el del lanzamiento recibido o el del resultado.
   */
  holderNotice: ObjectAwardNoticeView | null;
};

/** Ventana de la lista del panel: los últimos 14 días de objetos. */
const ADMIN_WINDOW_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Un jugador sin fila en `Player` (borrado): la vista queda con lo que se sabe. */
function missingPlayer(playerId: string): ObjectAwardPlayerView {
  return {
    playerId,
    profileId: null,
    name: null,
    avatarUrl: null,
    profileUrl: null,
    discordUserId: null,
    discordUsername: null,
  };
}

/**
 * Los premios de los últimos 14 días, con nombre y perfil del ganador y del
 * portador, la desventaja resuelta y sus lanzamientos.
 *
 * Es una función de **lectura para el panel**: no decide nada, devuelve los datos
 * ya cruzados para que la UI no tenga que resolver ids contra el catálogo ni
 * recorrer relaciones. Las claves que no encuentran fila (un jugador borrado) se
 * devuelven con los datos de perfil a `null`; un `penaltyId` que ya no está en el
 * catálogo se devuelve con `text: null` para que el panel enseñe el id en vez de
 * inventarse una redacción.
 */
export async function listObjectAwardsForAdmin(
  options: ObjectAwardsOptions = {},
): Promise<ObjectAwardAdminView[]> {
  const client = options.client ?? db;
  const since = objectDay(new Date(Date.now() - ADMIN_WINDOW_DAYS * DAY_MS));

  const awards = await client.objectAward.findMany({
    where: { day: { gte: since } },
    orderBy: [{ day: "desc" }, { kind: "asc" }],
    include: {
      throws: { orderBy: { at: "asc" } },
      notices: { orderBy: { attemptedAt: "desc" } },
    },
  });

  const playerIds = new Set<string>();

  for (const award of awards) {
    playerIds.add(award.winnerId);

    if (award.holderId !== null) {
      playerIds.add(award.holderId);
    }

    for (const item of award.throws) {
      playerIds.add(item.fromId);
      playerIds.add(item.toId);
    }
  }

  const matchIds = awards.flatMap((award) =>
    award.satisfiedByMatchId === null ? [] : [award.satisfiedByMatchId],
  );

  const [players, matches] = await Promise.all([
    playerIds.size === 0
      ? Promise.resolve([])
      : client.player.findMany({
          where: { id: { in: [...playerIds] } },
          select: {
            id: true,
            profileId: true,
            name: true,
            avatarUrl: true,
            discordUserId: true,
            discordUsername: true,
          },
        }),
    matchIds.length === 0
      ? Promise.resolve([])
      : client.match.findMany({
          where: { id: { in: matchIds } },
          select: { id: true, gameId: true, startedAt: true, result: true },
        }),
  ]);

  const playersById = new Map(players.map((player) => [player.id, player]));
  const matchesById = new Map(matches.map((match) => [match.id, match]));

  const view = (playerId: string): ObjectAwardPlayerView => {
    const player = playersById.get(playerId);

    return player === undefined
      ? missingPlayer(playerId)
      : {
          playerId: player.id,
          profileId: player.profileId,
          name: player.name,
          avatarUrl: player.avatarUrl,
          profileUrl: aoe4WorldProfileUrl(player.profileId),
          discordUserId: player.discordUserId,
          discordUsername: player.discordUsername,
        };
  };

  return awards.map((award) => {
    const definition = OBJECT_CATALOG[award.kind];
    const satisfiedBy =
      award.satisfiedByMatchId === null
        ? null
        : (matchesById.get(award.satisfiedByMatchId) ?? null);
    const lost = objectLost(award.throws);
    const disadvantageActive = award.heldSince !== null && award.exitedAt === null;

    return {
      id: award.id,
      kind: award.kind,
      kindName: definition.name,
      obtainedBy: definition.obtainedBy,
      day: award.day,
      penalty: { id: award.penaltyId, text: objectPenaltyText(award.kind, award.penaltyId) },
      winner: view(award.winnerId),
      holder: award.holderId === null ? null : view(award.holderId),
      origin: objectOrigin(award.winnerId, award.holderId),
      heldSince: award.heldSince,
      exitedAt: award.exitedAt,
      pending: award.exitedAt === null,
      disadvantageActive,
      canThrow: award.exitedAt === null && award.holderId !== null && !lost,
      canFulfill: disadvantageActive,
      lost,
      satisfiedBy:
        satisfiedBy === null
          ? null
          : {
              matchId: satisfiedBy.id,
              gameId: satisfiedBy.gameId,
              startedAt: satisfiedBy.startedAt,
              result: satisfiedBy.result,
            },
      // El último aviso **del portador actual**: después de un lanzamiento aceptado
      // ese es el del objetivo, y si se devolvió, el del resultado al lanzador.
      holderNotice:
        award.holderId === null
          ? null
          : (award.notices.find((notice) => notice.playerId === award.holderId) ?? null),
      throws: award.throws.map((item) => ({
        id: item.id,
        from: view(item.fromId),
        to: view(item.toId),
        at: item.at,
        roll: item.roll,
        returned: item.returned,
      })),
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Datos para las acciones del panel                                           */
/* -------------------------------------------------------------------------- */

/** Una partida del portador que el admin puede marcar como desventaja cumplida. */
export type ObjectAwardMatchView = {
  /** `Match.id`, que es lo que se manda a `fulfillObject()`. */
  matchId: string;
  gameId: string;
  startedAt: Date;
  /** `null` mientras la partida sigue en curso. */
  result: string | null;
  opponentName: string | null;
  map: string | null;
  /** Puntos que aporta hoy la partida; 0 si el objeto la tiene excluida. */
  points: number;
  /**
   * Objeto que excluye la partida, o `null` si cuenta. Cuando vale algo, el panel
   * puede marcarla como ya bloqueada; si es el premio que se está mirando, es una
   * partida que el objeto está quemando.
   */
  excludedByAwardId: string | null;
  /**
   * Cómo queda la partida frente a la desventaja del premio, calculado con
   * `penaltySatisfied()` y los mismos hechos que lee el worker: `cumple`,
   * `no-cumple` o `sin-datos`.
   */
  verdict: "cumple" | "no-cumple" | "sin-datos";
  /** Explicación corta del veredicto, ya redactada para enseñarla en el panel. */
  verdictReason: string;
};

/**
 * Las partidas del **portador actual** de un objeto que podrían cumplir su
 * desventaja: las que empezaron después de `heldSince`.
 *
 * Es la lista que el panel enseña para elegir. La condición es la misma que valida
 * `fulfillObject()` (`startedAt > heldSince`, estricta), así que todo lo que sale aquí
 * se puede marcar; el orden es el de la partida más reciente primero, que es la que
 * el admin suele estar mirando.
 *
 * Cada partida llega con su **veredicto** frente a la desventaja del premio
 * (`penaltyVerdict()`, la misma lectura de hechos que hace el worker): el panel puede
 * avisar de cuál la cumple antes de que el admin elija. El veredicto **no filtra**: el
 * cierre manual acepta cualquier partida posterior a `heldSince`, la cumpla o no, que
 * es el respaldo.
 *
 * Si el premio no existe, no tiene portador o no tiene `heldSince` (un objeto ganado
 * sin lanzar todavía no tiene desventaja activa), devuelve una lista vacía **sin
 * lanzar**: no es un fallo, es un objeto que todavía no se puede cumplir. Un fallo de
 * la base sí se propaga.
 */
export async function listAwardMatchesForAdmin(
  options: ObjectAwardsOptions & { awardId: string },
): Promise<ObjectAwardMatchView[]> {
  const client = options.client ?? db;

  const award = await client.objectAward.findUnique({
    where: { id: options.awardId },
    select: { holderId: true, heldSince: true, penaltyId: true },
  });

  if (award === null || award.holderId === null || award.heldSince === null) {
    return [];
  }

  const matches = await client.match.findMany({
    where: {
      playerId: award.holderId,
      startedAt: { gt: award.heldSince },
    },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      gameId: true,
      startedAt: true,
      result: true,
      durationSeconds: true,
      winReason: true,
      summaryObjectFacts: true,
      opponentName: true,
      map: true,
      points: true,
      excludedByAwardId: true,
    },
  });

  return matches.map((match) => {
    const verdict = penaltyVerdict(award.penaltyId, readObjectFacts(match.summaryObjectFacts), {
      result: match.result,
      durationSeconds: match.durationSeconds,
      winReason: match.winReason,
    });

    return {
      matchId: match.id,
      gameId: match.gameId,
      startedAt: match.startedAt,
      result: match.result,
      opponentName: match.opponentName,
      map: match.map,
      points: match.points,
      excludedByAwardId: match.excludedByAwardId,
      verdict: verdict.verdict,
      verdictReason: verdict.reason,
    };
  });
}

/** Un jugador aprobado al que se puede lanzar un objeto, con su puesto si lo tiene. */
export type ObjectThrowTargetView = {
  /** `Player.id`: es lo que viaja como `toId`. */
  playerId: string;
  profileId: number;
  name: string;
  /** Enlace al perfil en AoE4World, ya montado. */
  profileUrl: string;
  /**
   * Puesto en la clasificación del ruleset vigente (1 = primero), o `null` si el
   * jugador todavía no tiene fila de `PlayerScore`.
   */
  rank: number | null;
};

/**
 * Orden del desplegable de lanzamiento: por puesto y, quien no tiene puesto, al final.
 *
 * Dentro del mismo puesto desempata el nombre y después el `profileId`, para que el
 * orden no dependa del plan de la consulta. Es una función pura para poder probarla sin
 * base de datos.
 */
export function compareObjectThrowTargets(
  a: Pick<ObjectThrowTargetView, "rank" | "name" | "profileId">,
  b: Pick<ObjectThrowTargetView, "rank" | "name" | "profileId">,
): number {
  const rankA = a.rank ?? Number.MAX_SAFE_INTEGER;
  const rankB = b.rank ?? Number.MAX_SAFE_INTEGER;

  if (rankA !== rankB) {
    return rankA - rankB;
  }

  if (a.name !== b.name) {
    return a.name < b.name ? -1 : 1;
  }

  return a.profileId - b.profileId;
}

/**
 * Los jugadores **aprobados** a los que se puede lanzar un objeto, ordenados por puesto.
 *
 * El puesto sale de `PlayerScore` del ruleset vigente, el mismo que lee
 * `throwObject()` para calcular la probabilidad de devolución: si un jugador todavía no
 * tiene fila sale con `rank: null` y el desplegable lo deja al final, que es lo que el
 * cálculo degrada a 0,01.
 *
 * No reutiliza `getAdminParticipants()` porque aquella lectura no trae el puesto y
 * devuelve todos los estados; esta pantalla solo lanza a aprobados.
 */
export async function listObjectThrowTargetsForAdmin(
  options: ObjectAwardsOptions = {},
): Promise<ObjectThrowTargetView[]> {
  const client = options.client ?? db;
  const ruleset = await readRuleset(client);

  const players = await client.player.findMany({
    where: { status: "APPROVED" },
    select: {
      id: true,
      profileId: true,
      name: true,
      scores: {
        where: { ruleSetVersion: ruleset.version },
        select: { rank: true },
      },
    },
  });

  return players
    .map((player) => ({
      playerId: player.id,
      profileId: player.profileId,
      name: player.name,
      profileUrl: aoe4WorldProfileUrl(player.profileId),
      rank: player.scores[0]?.rank ?? null,
    }))
    .sort(compareObjectThrowTargets);
}
