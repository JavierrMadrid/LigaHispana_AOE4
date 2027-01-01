import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { CaretDown } from "@phosphor-icons/react/dist/ssr/CaretDown";
import { AdminPageHeader } from "@/components/admin/page-header";
import { Callout } from "@/components/admin/callout";
import { TableScroller } from "@/components/admin/table";
import { ActionFeedbackProvider } from "@/components/action-feedback";
import { EmptyState } from "@/components/empty-state";
import { requireAdmin } from "@/lib/auth";
import { logDatabaseFailure } from "@/lib/db-errors";
import {
  aoe4WorldGameUrl,
  formatAbsoluteTime,
  formatRelativeTime,
  formatUtcDay,
} from "@/lib/format";
import {
  isObjectsModeEnabled,
  listAwardMatchesForAdmin,
  listManualGrantCandidatesForAdmin,
  listObjectAwardsForAdmin,
  listObjectThrowTargetsForAdmin,
  type ManualGrantCandidateView,
  type ObjectAwardAdminView,
  type ObjectAwardMatchView,
  type ObjectAwardNoticeView,
  type ObjectAwardPlayerView,
  type ObjectThrowBlockers,
  type ObjectThrowTargetView,
  readObjectThrowBlockersForAdmin,
} from "@/lib/object-awards";
import {
  MANUAL_GRANT_KINDS,
  OBJECT_CATALOG,
  returnWouldDuplicateKind,
  sameKindBlocked,
  sameTargetBlocked,
} from "@/lib/objects";
import { editionEnded } from "@/lib/ranked-match";
import { readRuleset } from "@/lib/scoring";
import { FulfillForm, type FulfillMatchOption } from "./fulfill-form";
import { GrantForm, type GrantCandidateOption, type GrantKindOption } from "./grant-form";
import { ResendForm } from "./resend-form";
import { ThrowForm, type ThrowTargetOption } from "./throw-form";

export const metadata: Metadata = {
  title: { absolute: "Objetos · Admin" },
};

/**
 * Respaldo manual de los objetos de la edición.
 *
 * Las acciones son las de `./actions.ts`: el lanzamiento normal llega por el
 * comando de Discord y el cumplimiento lo detecta el resumen de la partida; el
 * panel ofrece las correcciones y el alta manual por rendición. Con el modo
 * apagado solo queda el historial. Una lectura fallida se pinta como error, no
 * como una lista vacía.
 */
export default async function AdminObjectsPage() {
  await requireAdmin();

  const now = new Date();
  const [data, grantCandidates] = await Promise.all([
    readObjects(now),
    readGrantCandidates(),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <AdminPageHeader
          title="Objetos"
          description="Respaldo manual de los objetos de la edición y su historial."
        />

        {data !== null && !data.objectsEnabled ? (
          <Callout tone="locked" title="Modo de objetos desactivado">
            Esta edición solo conserva el historial. Se activa en{" "}
            <Link
              href="/admin/administracion/edicion"
              className="text-foreground underline underline-offset-4 transition-colors hover:text-accent"
            >
              Administración → Edición
            </Link>
            .
          </Callout>
        ) : null}

        {data !== null && data.objectsEnabled && data.editionEnded ? (
          <Callout tone="locked" title="Edición terminada">
            La edición ya ha terminado: no se pueden lanzar objetos. Los objetos abiertos
            y el historial se conservan; el cumplimiento manual sigue disponible.
          </Callout>
        ) : null}
      </div>

      <ActionFeedbackProvider>
        {data === null ? (
          <EmptyState
            variant="flat"
            title="No se han podido leer los objetos"
            body="La base de datos no ha respondido. Vuelve a intentarlo en unos minutos."
          />
        ) : (
          <>
            {data.objectsEnabled ? (
              <>
                <OpenObjectsSection
                  awards={data.awards}
                  targets={data.targets}
                  matchesByAward={data.matchesByAward}
                  blockersByAward={data.blockersByAward}
                  now={now}
                  editionEnded={data.editionEnded}
                />
                <ManualGrantSection candidates={grantCandidates} />
              </>
            ) : null}
            <HistorySection awards={data.awards} />
          </>
        )}
      </ActionFeedbackProvider>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Lectura                                                                    */
/* -------------------------------------------------------------------------- */

type ObjectsRead = {
  awards: ObjectAwardAdminView[];
  targets: ObjectThrowTargetView[];
  /** Partidas del portador por premio; solo se piden para los abiertos. */
  matchesByAward: Map<string, ObjectAwardMatchView[]>;
  /** Bloqueos de lanzamiento por premio; se leen sin la ventana del historial. */
  blockersByAward: Map<string, ObjectThrowBlockers>;
  objectsEnabled: boolean;
  /** La ventana del ruleset ya terminó: no se ofrecen lanzamientos. */
  editionEnded: boolean;
};

/**
 * Las lecturas del panel y la puerta del modo, juntas. Un fallo de cualquiera
 * degrada la página entera para no enseñar una lista vacía que parezca real.
 */
async function readObjects(now: Date): Promise<ObjectsRead | null> {
  try {
    const [awards, targets, objectsEnabled, ruleset] = await Promise.all([
      listObjectAwardsForAdmin(),
      listObjectThrowTargetsForAdmin(),
      isObjectsModeEnabled(),
      readRuleset(),
    ]);
    const finished = editionEnded(ruleset.window, now);
    const openIds = awards.filter((award) => award.pending).map((award) => award.id);
    const throwable = finished
      ? []
      : awards
          .filter((award) => award.canThrow)
          .map((award) => ({ id: award.id, kind: award.kind }));
    const [matchLists, blockersByAward] = await Promise.all([
      Promise.all(openIds.map((awardId) => listAwardMatchesForAdmin({ awardId }))),
      readObjectThrowBlockersForAdmin({ awards: throwable, now }),
    ]);

    return {
      awards,
      targets,
      objectsEnabled,
      editionEnded: finished,
      matchesByAward: new Map(
        openIds.map((awardId, index) => [awardId, matchLists[index]]),
      ),
      blockersByAward,
    };
  } catch (error) {
    logDatabaseFailure("admin/objetos", error);

    return null;
  }
}

/**
 * Las partidas ganadas por rendición que admiten el alta manual. Se lee aparte
 * para que un fallo aquí no deje sin datos a los objetos abiertos ni al historial.
 */
async function readGrantCandidates(): Promise<ManualGrantCandidateView[] | null> {
  try {
    return await listManualGrantCandidatesForAdmin();
  } catch (error) {
    logDatabaseFailure("admin/objetos/alta-manual", error);

    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Objetos abiertos                                                           */
/* -------------------------------------------------------------------------- */

function OpenObjectsSection({
  awards,
  targets,
  matchesByAward,
  blockersByAward,
  now,
  editionEnded: finished,
}: {
  awards: ObjectAwardAdminView[];
  targets: ObjectThrowTargetView[];
  matchesByAward: Map<string, ObjectAwardMatchView[]>;
  blockersByAward: Map<string, ObjectThrowBlockers>;
  now: Date;
  editionEnded: boolean;
}) {
  const open = awards.filter((award) => award.pending);

  return (
    <section aria-labelledby="objetos-abiertos" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2
          id="objetos-abiertos"
          className="font-sans text-[1.1875rem] font-[650] leading-[1.3] text-foreground"
        >
          Objetos abiertos
        </h2>
        <p className="text-sm text-muted tabular-nums">
          {open.length === 1 ? "1 objeto" : `${open.length} objetos`}
        </p>
      </div>

      {open.length === 0 ? (
        <p className="text-sm text-muted">No hay objetos abiertos.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {open.map((award) => (
            <OpenAwardCard
              key={award.id}
              award={award}
              blockers={blockersByAward.get(award.id) ?? { throws: [], applications: [] }}
              targets={targets}
              matches={matchesByAward.get(award.id) ?? []}
              now={now}
              editionEnded={finished}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Una tarjeta compacta de objeto abierto. Las acciones van plegadas en
 * `<details>` y solo se ofrecen cuando pueden funcionar.
 */
function OpenAwardCard({
  award,
  blockers,
  targets,
  matches,
  now,
  editionEnded: finished,
}: {
  award: ObjectAwardAdminView;
  /** Bloqueos leídos con la misma regla que el backend, sin la ventana del historial. */
  blockers: ObjectThrowBlockers;
  targets: ObjectThrowTargetView[];
  matches: ObjectAwardMatchView[];
  now: Date;
  editionEnded: boolean;
}) {
  const holder = award.holder;
  const penalty = award.penalty.text ?? award.penalty.id;
  const canThrowNow = award.canThrow && !finished;

  const available: ThrowTargetOption[] = [];
  const blockedNames: string[] = [];

  if (holder !== null && canThrowNow) {
    for (const target of targets) {
      if (target.playerId === holder.playerId) {
        continue;
      }

      if (
        sameTargetBlocked(blockers.throws, target.playerId, now) ||
        sameKindBlocked(blockers.applications, award.kind, target.playerId)
      ) {
        blockedNames.push(target.name);
      } else {
        available.push({
          playerId: target.playerId,
          name: target.name,
          rank: target.rank,
        });
      }
    }
  }

  const matchOptions: FulfillMatchOption[] = matches.map((match) => ({
    matchId: match.matchId,
    label: fulfillMatchLabel(match, award.id),
    verdict: match.verdict,
    verdictReason: match.verdictReason,
  }));

  const stateLabel = award.lost
    ? "Objeto perdido"
    : award.disadvantageActive
      ? "Desventaja activa"
      : "Sin lanzar";
  const stateTone =
    award.lost || award.disadvantageActive
      ? "border-loss/40 text-loss"
      : "border-line-strong text-muted";

  const returnBlocked =
    canThrowNow &&
    holder !== null &&
    returnWouldDuplicateKind(
      blockers.applications,
      award.kind,
      holder.playerId,
      award.disadvantageActive,
    );
  const canThrowForm =
    canThrowNow && holder !== null && available.length > 0 && !returnBlocked;
  const canThrowBlocked =
    canThrowNow && holder !== null && (available.length === 0 || returnBlocked);
  const canFulfillForm = award.canFulfill && matchOptions.length > 0;

  return (
    <li className="rounded-md border border-line bg-surface">
      <div className="flex flex-col gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-base font-semibold text-foreground">
            {award.kindName}
          </h3>
          <span className="rounded-full border border-line-strong px-2 py-0.5 text-xs font-medium text-muted">
            {award.origin === "won" ? "Ganado" : "Recibido"}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 text-xs font-medium ${stateTone}`}
          >
            {stateLabel}
          </span>
          <span className="ml-auto whitespace-nowrap text-xs text-muted">
            Día{" "}
            <time dateTime={award.day.toISOString()} title={formatAbsoluteTime(award.day)}>
              {formatUtcDay(award.day)}
            </time>{" "}
            (UTC)
          </span>
        </div>

        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">Portador</dt>
            <dd className="mt-0.5 text-sm">
              {holder === null ? (
                <span className="text-muted">Sin portador</span>
              ) : (
                <PlayerLink player={holder} />
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Desventaja</dt>
            <dd className="mt-0.5 max-w-[42ch] text-sm text-foreground">
              {penalty}
            </dd>
          </div>
          <div>
            {award.disadvantageActive ? (
              <>
                <dt className="text-xs text-muted">Desventaja desde</dt>
                <dd className="mt-0.5 text-sm text-foreground">
                  {award.heldSince === null ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <time
                      dateTime={award.heldSince.toISOString()}
                      title={formatAbsoluteTime(award.heldSince)}
                    >
                      {formatRelativeTime(award.heldSince, now)}
                    </time>
                  )}
                </dd>
              </>
            ) : (
              <>
                <dt className="text-xs text-muted">Estado</dt>
                <dd className="mt-0.5 text-sm text-foreground">
                  {award.lost
                    ? "Objeto perdido"
                    : "Sin lanzar; no bloquea partidas"}
                </dd>
              </>
            )}
          </div>
        </dl>

        <NoticeLine award={award} now={now} />

        {canThrowForm || canThrowBlocked || canFulfillForm ? (
          <div className="flex flex-col gap-2 border-t border-line pt-3">
            {canThrowForm ? (
              <ActionDisclosure label="Lanzar">
                <ThrowForm
                  awardId={award.id}
                  objectName={award.kindName}
                  holderName={playerName(holder)}
                  targets={available}
                  blockedNames={blockedNames}
                />
              </ActionDisclosure>
            ) : canThrowBlocked ? (
              <p
                className="text-xs text-muted"
                title={blockedNames.length > 0 ? blockedNames.join(", ") : undefined}
              >
                {returnBlocked
                  ? "El portador ya tiene una desventaja activa de este tipo."
                  : "Sin destinos disponibles."}
              </p>
            ) : null}

            {canFulfillForm ? (
              <ActionDisclosure label="Dar por cumplida">
                <FulfillForm
                  awardId={award.id}
                  objectName={award.kindName}
                  matches={matchOptions}
                />
              </ActionDisclosure>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** Desplegable nativo de una acción manual, cerrado por defecto. */
function ActionDisclosure({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <details className="group">
      <summary className="inline-flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-sm border border-line px-3 text-xs font-medium text-muted transition-colors hover:border-line-strong hover:text-foreground [&::-webkit-details-marker]:hidden">
        <CaretDown
          size={14}
          aria-hidden="true"
          className="transition-transform group-open:rotate-180"
        />
        {label}
      </summary>
      <div className="mt-3 max-w-xl">{children}</div>
    </details>
  );
}

/* -------------------------------------------------------------------------- */
/* Privado del portador                                                       */
/* -------------------------------------------------------------------------- */

const NOTICE_STATUS_STYLES: Record<ObjectAwardNoticeView["status"], string> = {
  SENT: "border-win/40 text-win",
  NO_ACCOUNT: "border-accent/40 text-accent",
  FAILED: "border-loss/40 text-loss",
};

const NOTICE_STATUS_LABELS: Record<ObjectAwardNoticeView["status"], string> = {
  SENT: "Enviado",
  NO_ACCOUNT: "Sin cuenta de Discord",
  FAILED: "Falló el envío",
};

const NOTICE_KIND_LABELS: Record<ObjectAwardNoticeView["kind"], string> = {
  HOLDER: "Premio",
  TARGET: "Lanzamiento recibido",
  RESULT: "Resultado del lanzamiento",
};

/**
 * Estado del último privado del portador y reenvío discreto en la misma línea.
 * El servicio guarda solo el último aviso de cada portador; sin ninguno se dice
 * que no consta en vez de fingir un envío.
 */
function NoticeLine({ award, now }: { award: ObjectAwardAdminView; now: Date }) {
  const holder = award.holder;
  const notice = award.holderNotice;
  const statusLabel =
    notice === null
      ? "Sin aviso"
      : notice.status === "NO_ACCOUNT"
        ? holder !== null && holder.discordUsername !== null
          ? "Cuenta sin vincular"
          : NOTICE_STATUS_LABELS.NO_ACCOUNT
        : NOTICE_STATUS_LABELS[notice.status];

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-3 text-xs text-muted">
      <span>Privado:</span>
      <span
        className={`rounded-full border px-2 py-0.5 font-medium ${
          notice === null
            ? "border-line-strong text-muted"
            : NOTICE_STATUS_STYLES[notice.status]
        }`}
      >
        {statusLabel}
      </span>
      {notice !== null ? (
        <span>
          {NOTICE_KIND_LABELS[notice.kind]} ·{" "}
          <time
            dateTime={notice.attemptedAt.toISOString()}
            title={formatAbsoluteTime(notice.attemptedAt)}
          >
            {formatRelativeTime(notice.attemptedAt, now)}
          </time>
          {notice.status === "FAILED" && notice.reason !== null
            ? ` · ${notice.reason}`
            : ""}
        </span>
      ) : null}
      {holder !== null ? (
        <span>
          Discord:{" "}
          <DiscordAccount
            username={holder.discordUsername}
            userId={holder.discordUserId}
          />
        </span>
      ) : null}
      {holder !== null && award.pending ? (
        <ResendForm
          awardId={award.id}
          objectName={award.kindName}
          holderName={playerName(holder)}
        />
      ) : null}
    </div>
  );
}

/** La cuenta de Discord del portador: `@usuario`, su id como respaldo, o nada. */
function DiscordAccount({
  username,
  userId,
}: {
  username: string | null;
  userId: string | null;
}) {
  if (username !== null) {
    return <span className="break-all text-foreground">@{username}</span>;
  }

  if (userId !== null) {
    return <span className="break-all text-foreground">{userId}</span>;
  }

  return <span>sin cuenta</span>;
}

/* -------------------------------------------------------------------------- */
/* Alta manual por rendición                                                  */
/* -------------------------------------------------------------------------- */

const GRANT_KINDS: readonly GrantKindOption[] = MANUAL_GRANT_KINDS.map((kind) => ({
  kind,
  label: OBJECT_CATALOG[kind].name,
}));

function ManualGrantSection({
  candidates,
}: {
  candidates: ManualGrantCandidateView[] | null;
}) {
  const options: GrantCandidateOption[] =
    candidates === null
      ? []
      : candidates.map((candidate) => ({
          matchId: candidate.matchId,
          playerName: candidate.playerName,
          startedAtLabel: formatAbsoluteTime(candidate.startedAt),
          dayLabel: formatUtcDay(candidate.day),
          matchUrl: candidate.matchUrl,
          availability: {
            RELIQUIA: candidate.availability.RELIQUIA.available,
            MONUMENTO: candidate.availability.MONUMENTO.available,
          },
        }));

  return (
    <section aria-labelledby="objetos-alta-manual" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2
          id="objetos-alta-manual"
          className="font-sans text-[1.1875rem] font-[650] leading-[1.3] text-foreground"
        >
          Alta manual por rendición
        </h2>
        <p className="text-sm text-muted tabular-nums">
          {candidates === null
            ? "Sin lectura"
            : candidates.length === 1
              ? "1 partida candidata"
              : `${candidates.length} partidas candidatas`}
        </p>
      </div>
      <p className="max-w-[68ch] text-sm leading-relaxed text-muted">
        Solo Reliquia pagana y Monumento, tras revisar el VOD de la rendición. La
        Moneda no admite esta excepción.
      </p>

      {candidates === null ? (
        <Callout tone="warning" title="No se han podido leer las partidas candidatas">
          Vuelve a intentarlo en unos minutos.
        </Callout>
      ) : options.length === 0 ? (
        <p className="text-sm text-muted">No hay victorias por rendición candidatas.</p>
      ) : (
        <GrantForm kinds={GRANT_KINDS} candidates={options} />
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Historial                                                                  */
/* -------------------------------------------------------------------------- */

function HistorySection({ awards }: { awards: ObjectAwardAdminView[] }) {
  const resolved = awards.filter((award) => !award.pending);

  return (
    <section aria-labelledby="objetos-historial" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2
          id="objetos-historial"
          className="font-sans text-[1.1875rem] font-[650] leading-[1.3] text-foreground"
        >
          Historial
        </h2>
        <p className="text-sm text-muted tabular-nums">
          {resolved.length === 1
            ? "1 objeto cerrado"
            : `${resolved.length} objetos cerrados`}
        </p>
      </div>

      {resolved.length === 0 ? (
        <p className="text-sm text-muted">Todavía no hay objetos cerrados.</p>
      ) : (
        <TableScroller>
          <table className="admin-table">
            <caption className="sr-only">
              Objetos cerrados: día UTC, objeto, desventaja, portador y resultado.
              Cuando la desventaja se cumplió, el resultado enlaza a la partida con
              la que se cerró.
            </caption>
            <thead className="text-muted">
              <tr>
                <th
                  scope="col"
                  className="hidden whitespace-nowrap px-3 py-2 font-medium md:table-cell"
                >
                  Día (UTC)
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Objeto
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 font-medium lg:table-cell"
                >
                  Desventaja
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Portador
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Resultado
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {resolved.map((award) => (
                <ResolvedAwardRow key={award.id} award={award} />
              ))}
            </tbody>
          </table>
        </TableScroller>
      )}
    </section>
  );
}

function ResolvedAwardRow({ award }: { award: ObjectAwardAdminView }) {
  const holder = award.holder;
  const satisfiedBy = award.satisfiedBy;
  const penalty = award.penalty.text ?? award.penalty.id;
  const gameUrl =
    holder !== null && holder.profileId !== null && satisfiedBy !== null
      ? aoe4WorldGameUrl(holder.profileId, satisfiedBy.gameId)
      : null;

  return (
    <tr>
      <td className="hidden whitespace-nowrap px-3 py-2 align-top text-muted md:table-cell">
        <time dateTime={award.day.toISOString()} title={formatAbsoluteTime(award.day)}>
          {HISTORY_DAY.format(award.day)}
        </time>
      </td>

      <td className="px-3 py-2 align-top">
        <span className="block font-medium text-foreground">{award.kindName}</span>
        <span className="mt-0.5 block text-xs text-muted">
          Ganado por {playerName(award.winner)}
        </span>
        <span className="mt-0.5 block text-xs text-muted md:hidden">
          <time dateTime={award.day.toISOString()} title={formatAbsoluteTime(award.day)}>
            {formatUtcDay(award.day)}
          </time>
        </span>
        <span className="mt-0.5 block max-w-[40ch] text-xs leading-relaxed text-muted lg:hidden">
          {penalty}
        </span>
      </td>

      <td className="hidden max-w-[26rem] px-3 py-2 align-top text-muted lg:table-cell">
        {penalty}
      </td>

      <td className="px-3 py-2 align-top">
        {holder === null ? (
          <span className="text-muted">Sin portador</span>
        ) : (
          <PlayerLink player={holder} />
        )}
      </td>

      <td className="px-3 py-2 align-top">
        <div className="flex flex-wrap items-center gap-1.5">
          {satisfiedBy === null ? (
            <span className="inline-block whitespace-nowrap rounded-full border border-line-strong px-2 py-0.5 text-xs font-medium text-muted">
              Retirada
            </span>
          ) : (
            <span className="inline-block whitespace-nowrap rounded-full border border-win/40 px-2 py-0.5 text-xs font-medium text-win">
              Cumplida
            </span>
          )}
          {award.lost ? (
            <span
              title="Se devolvió un lanzamiento y el objeto no volvió a su mano."
              className="inline-block whitespace-nowrap rounded-full border border-loss/40 px-2 py-0.5 text-xs font-medium text-loss"
            >
              Devuelto
            </span>
          ) : null}
        </div>
        {satisfiedBy !== null ? (
          <span className="mt-1 block text-xs text-muted">
            <time
              dateTime={satisfiedBy.startedAt.toISOString()}
              title={formatAbsoluteTime(satisfiedBy.startedAt)}
            >
              {formatAbsoluteTime(satisfiedBy.startedAt)}
            </time>
            {gameUrl === null ? null : (
              <>
                {" · "}
                <a
                  href={gameUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-4 transition-colors hover:text-accent hover:underline"
                >
                  Ver partida
                </a>
              </>
            )}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

/* -------------------------------------------------------------------------- */
/* Piezas compartidas                                                         */
/* -------------------------------------------------------------------------- */

const HISTORY_DAY = new Intl.DateTimeFormat("es-ES", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const MATCH_RESULT_LABELS: Record<string, string> = {
  WIN: "Victoria",
  LOSS: "Derrota",
};

/** El resultado de una partida del portador, tal y como se lee en el desplegable. */
function resultLabel(result: string | null): string {
  if (result === null) {
    return "En curso";
  }

  return MATCH_RESULT_LABELS[result] ?? result;
}

/**
 * La etiqueta de una opción del desplegable de cumplimiento: fecha, rival, mapa,
 * resultado, si cuenta y el veredicto frente a la desventaja.
 */
function fulfillMatchLabel(match: ObjectAwardMatchView, awardId: string): string {
  const parts = [
    formatAbsoluteTime(match.startedAt),
    match.opponentName === null ? "Rival desconocido" : `contra ${match.opponentName}`,
  ];

  if (match.map !== null) {
    parts.push(match.map);
  }

  parts.push(resultLabel(match.result));

  parts.push(
    match.excludedByAwardId === null
      ? "Cuenta"
      : match.excludedByAwardId === awardId
        ? "Excluida por este objeto"
        : "Excluida por otro objeto",
  );

  parts.push(match.verdictReason);

  return parts.join(" · ");
}

/** El nombre visible de un jugador que puede faltar de la base. */
function playerName(player: ObjectAwardPlayerView): string {
  return player.name ?? "Sin nombre";
}

/** Nombre del jugador enlazado a su perfil de AoE4World, si sigue existiendo. */
function PlayerLink({ player }: { player: ObjectAwardPlayerView }) {
  const name = playerName(player);

  if (player.profileUrl === null) {
    return <span className="text-foreground">{name}</span>;
  }

  return (
    <a
      href={player.profileUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="text-foreground underline-offset-4 transition-colors hover:text-accent hover:underline"
    >
      {name}
    </a>
  );
}
