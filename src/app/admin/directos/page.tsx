import type { Metadata } from "next";
import Link from "next/link";
import { ActionFeedbackProvider } from "@/components/action-feedback";
import { AdminPageHeader } from "@/components/admin/page-header";
import { TableScroller } from "@/components/admin/table";
import {
  PLATFORM_COLORS,
  PLATFORM_ICONS,
  PLATFORM_LABELS,
  type ChannelPlatform,
} from "@/components/channel-links";
import { EmptyState } from "@/components/empty-state";
import { PageSizeSelect } from "@/components/page-size-select";
import { Pagination } from "@/components/pagination";
import {
  getAdminMatchStreams,
  readMatchStreamFilter,
  type AdminMatchStreamFilter,
  type AdminMatchStreamRow,
} from "@/lib/admin";
import { requireAdmin } from "@/lib/auth";
import { DEFAULT_EDITION_CONFIG, readEditionConfig } from "@/lib/edition";
import { aoe4WorldGameUrl, aoe4WorldProfileUrl, formatAbsoluteTime } from "@/lib/format";
import { StreamVerifyForm } from "./stream-verify-form";

export const metadata: Metadata = {
  title: { absolute: "Directos · Admin" },
};

/** Un valor de `searchParams` reducido a texto. */
function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const FILTERS = [
  { id: "missing", label: "Sin evidencia" },
  { id: "unchecked", label: "Sin comprobar" },
  { id: "excluded", label: "Excluidas" },
  { id: "verified", label: "Verificadas" },
  { id: "all", label: "Todas" },
] as const satisfies readonly { id: AdminMatchStreamFilter; label: string }[];

const RESULT_LABELS = { WIN: "Victoria", LOSS: "Derrota" } as const;

/**
 * Revisión de la evidencia de directo (issue 261).
 *
 * La pantalla existe para cerrar el único hueco que deja la comprobación
 * automática: una partida en la que se miró el canal y no se le vio emitiendo con
 * Age of Empires IV. Esas partidas (`streamVerified = false`) son la cola por
 * defecto; las "sin comprobar" (`null`) se pueden consultar pero **no** son un
 * problema, y las verificadas dejan ver el VOD que puso el admin.
 *
 * El tri-estado se explica en una banda antes de la lista porque es la clave de
 * lectura de toda la pantalla: "sin comprobar" y "sin evidencia" no son lo mismo y
 * confundirlos convertiría un hueco de datos en una acusación.
 *
 * El orden y la paginación son los del resto del panel, y el filtro viaja en la URL
 * para que el enlace se pueda compartir. La verificación manual la hace cada fila
 * con `verifyMatchStream`; el servidor valida el enlace, deja rastro reversible y
 * revalida, y aquí solo se refresca la lista al volver.
 */
export default async function AdminStreamsPage({
  searchParams,
}: PageProps<"/admin/directos">) {
  await requireAdmin();

  const params = await searchParams;
  const requested = single(params.filter);
  // Sin filtro en la URL se abre la cola de revisión, que es el trabajo del día;
  // "all" solo cuando se pide expresamente.
  const filter: AdminMatchStreamFilter =
    requested === undefined ? "missing" : readMatchStreamFilter(requested);
  const pageSize = single(params.pageSize);

  const streams = await getAdminMatchStreams({
    filter,
    page: single(params.page),
    pageSize,
  });

  const page = streams.status === "ok" ? streams.data : null;

  // El margen que se compara con la cobertura sale de la edición. Si no se puede
  // leer, se usa el valor por defecto: el listado ya avisa de un fallo de base con
  // su estado vacío, y la ficha no puede quedarse sin el dato.
  const marginMinutes = await readEditionConfig()
    .then((edition) => edition.streamCoverageMarginMinutes)
    .catch(() => DEFAULT_EDITION_CONFIG.streamCoverageMarginMinutes);

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title="Directos"
        description="Evidencia de emisión de las partidas y revisión manual de las que se comprobaron sin ella. Una partida cuyo canal estuvo sin emitir más que el margen deja de puntuar; verificar el VOD la devuelve al torneo."
      />

      <StreamStatesLegend />

      {/* El proveedor envuelve también el estado vacío: si la última fila de la cola
          se verifica y desaparece, el aviso de éxito tiene que seguir leyéndose. */}
      <ActionFeedbackProvider>
        {page === null ? (
          <EmptyState
            variant="flat"
            title="No se han podido leer las partidas"
            body="La base de datos no ha respondido. Vuelve a intentarlo en unos minutos; el listado no se muestra vacío a propósito, porque eso haría creer que no hay nada que revisar."
          />
        ) : (
          <div className="flex flex-col gap-4">
            <FilterLinks active={filter} pageSize={pageSize} />

            {page.rows.length === 0 ? (
              <EmptyState
                variant="flat"
                title={emptyTitle(filter)}
                body={emptyBody(filter)}
                action={
                  filter === "missing" ? (
                    <Link href="/admin/directos?filter=all">Ver todas las partidas</Link>
                  ) : (
                    <Link href="/admin/directos">Volver a la cola de revisión</Link>
                  )
                }
              />
            ) : (
              <>
                <TableScroller>
                  <table className="admin-table">
                    <caption className="sr-only">
                      Partidas de la edición con su evidencia de emisión: fecha,
                      jugador y rival, resultado, muestras automáticas, estado y
                      revisión manual con VOD. Por debajo de la pantalla grande la
                      fecha y la evidencia se leen bajo la partida.
                    </caption>
                    <thead className="text-muted">
                      <tr>
                        <th
                          scope="col"
                          className="hidden w-40 px-3 py-2 font-medium md:table-cell"
                        >
                          Fecha
                        </th>
                        <th scope="col" className="bg-surface px-3 py-2 font-medium">
                          Partida
                        </th>
                        <th
                          scope="col"
                          className="hidden px-3 py-2 font-medium lg:table-cell"
                        >
                          Evidencia automática
                        </th>
                        <th scope="col" className="bg-surface px-3 py-2 font-medium">
                          Estado
                        </th>
                        <th scope="col" className="bg-surface px-3 py-2 font-medium">
                          Revisión
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {page.rows.map((row) => (
                        <StreamRow key={row.matchId} row={row} marginMinutes={marginMinutes} />
                      ))}
                    </tbody>
                  </table>
                </TableScroller>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <PageSizeSelect />
                  <Pagination
                    page={page.page}
                    pageCount={page.pageCount}
                    shown={page.rows.length}
                    total={page.total}
                    basePath="/admin/directos"
                    query={{ filter, pageSize }}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </ActionFeedbackProvider>
    </div>
  );
}

/**
 * La clave de lectura: los tres valores de `streamVerified` y la exclusión por
 * falta de directo (issue 294), cada uno con su consecuencia. Va como banda
 * cerrada por filetes, igual que el resumen de participantes, porque es
 * información de la pantalla y no un aviso emergente.
 */
function StreamStatesLegend() {
  return (
    <section aria-label="Cómo se lee el estado de emisión" className="border-y border-line py-4">
      <dl className="grid gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-4">
        <div>
          <dt>
            <StreamStateBadge state={null} />
          </dt>
          <dd className="mt-1.5 max-w-[38ch] text-xs leading-relaxed text-muted">
            No se llegó a mirar el canal: no había, la partida cayó entre dos
            muestreos o la plataforma no respondió. Sin ninguna muestra la partida
            no se excluye y no genera aviso.
          </dd>
        </div>
        <div>
          <dt>
            <StreamStateBadge state={false} />
          </dt>
          <dd className="mt-1.5 max-w-[38ch] text-xs leading-relaxed text-muted">
            Se miró durante la partida y no estaba emitiendo con Age of Empires IV.
            Es la cola de revisión: sin ninguna muestra en directo, o sin ninguna
            muestra con Age of Empires IV en Twitch o Kick, la partida queda
            excluida y no puntúa. En YouTube basta con estar en directo, aunque sea
            con otro juego.
          </dd>
        </div>
        <div>
          <dt>
            <StreamStateBadge state={true} />
          </dt>
          <dd className="mt-1.5 max-w-[38ch] text-xs leading-relaxed text-muted">
            Hubo una muestra válida o el admin revisó el VOD. Una muestra prueba que
            el canal estaba emitiendo, no que se viera la partida concreta.
          </dd>
        </div>
        <div>
          <StreamStateBadge state={null} excluded />
          <dd className="mt-1.5 max-w-[38ch] text-xs leading-relaxed text-muted">
            El canal estuvo sin emitir dentro de la partida más que el margen,
            nunca se le vio en directo, o en Twitch o Kick se emitió otro juego sin
            ninguna muestra con Age of Empires IV. No puntúa ni da objetivos;
            verificar el VOD la devuelve al torneo.
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** Enlaces de filtro; la página vuelve a 1 al cambiar de filtro. */
function FilterLinks({
  active,
  pageSize,
}: {
  active: AdminMatchStreamFilter;
  pageSize: string | undefined;
}) {
  function href(filter: AdminMatchStreamFilter): string {
    const params = new URLSearchParams({ filter });

    if (pageSize !== undefined) {
      params.set("pageSize", pageSize);
    }

    return `/admin/directos?${params.toString()}`;
  }

  return (
    <nav aria-label="Filtros de partidas">
      <ul className="flex flex-wrap items-center gap-2">
        {FILTERS.map((filter) => {
          const isActive = filter.id === active;

          return (
            <li key={filter.id}>
              <Link
                href={href(filter.id)}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex h-10 items-center rounded-full border px-3 text-xs font-semibold transition-colors ${
                  isActive
                    ? "border-accent/50 bg-accent/10 text-accent"
                    : "border-line bg-surface text-muted hover:bg-surface-raised hover:text-foreground"
                }`}
              >
                {filter.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function StreamRow({ row, marginMinutes }: { row: AdminMatchStreamRow; marginMinutes: number }) {
  const playerUrl = aoe4WorldProfileUrl(row.playerProfileId);
  const opponentUrl =
    row.opponentProfileId === null ? null : aoe4WorldProfileUrl(row.opponentProfileId);
  const gameUrl = aoe4WorldGameUrl(row.playerProfileId, row.gameId);

  return (
    <tr>
      <td className="hidden whitespace-nowrap px-3 py-2 align-top text-muted md:table-cell">
        <time
          dateTime={row.startedAt.toISOString()}
          title={formatAbsoluteTime(row.startedAt)}
          className="tabular-nums"
        >
          {formatAbsoluteTime(row.startedAt)}
        </time>
      </td>

      <td className="px-3 py-2 align-top">
        <div className="mb-1 text-xs text-muted md:hidden">
          <time dateTime={row.startedAt.toISOString()} className="tabular-nums">
            {formatAbsoluteTime(row.startedAt)}
          </time>
        </div>

        <div className="flex max-w-[22rem] flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <a
            href={playerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-foreground underline-offset-4 transition-colors hover:text-accent hover:underline"
          >
            {row.playerName}
          </a>
          <span className="text-xs text-muted">contra</span>
          {row.opponentName === null ? (
            <span className="text-foreground">rival desconocido</span>
          ) : opponentUrl === null ? (
            <span className="text-foreground">{row.opponentName}</span>
          ) : (
            <a
              href={opponentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline-offset-4 transition-colors hover:text-accent hover:underline"
            >
              {row.opponentName}
            </a>
          )}
          {row.result === null ? null : (
            <span className={`text-xs font-medium ${row.result === "WIN" ? "text-win" : "text-loss"}`}>
              {RESULT_LABELS[row.result]}
            </span>
          )}
        </div>

        <a
          href={gameUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-0.5 inline-block text-xs text-muted underline-offset-4 transition-colors hover:text-accent hover:underline"
        >
          Partida {row.gameId}
        </a>

        <div className="mt-2 lg:hidden">
          <EvidenceSummary evidence={row.streamEvidence} marginMinutes={marginMinutes} />
        </div>
      </td>

      <td className="hidden px-3 py-2 align-top lg:table-cell">
        <EvidenceSummary evidence={row.streamEvidence} marginMinutes={marginMinutes} />
      </td>

      <td className="px-3 py-2 align-top">
        <StreamStateBadge state={row.streamVerified} excluded={row.streamExcludedAt !== null} />
        {row.streamExcludedAt === null ? null : (
          <span className="mt-1 block max-w-[38ch] text-xs leading-relaxed text-muted">
            No cuenta ni da objetivos. Verificar el VOD la devuelve al torneo.
          </span>
        )}
        {row.streamManualUrl === null ? null : (
          <a
            href={row.streamManualUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 block w-fit text-xs text-accent underline underline-offset-4 transition-colors hover:text-accent-strong"
          >
            VOD
            {row.streamManualAt === null
              ? ""
              : ` · ${formatAbsoluteTime(row.streamManualAt)}`}
          </a>
        )}
      </td>

      <td className="px-3 py-2 align-top">
        <StreamVerifyForm
          matchId={row.matchId}
          gameId={row.gameId}
          playerName={row.playerName}
          verified={row.streamVerified === true}
          currentVodUrl={row.streamManualUrl}
        />
      </td>
    </tr>
  );
}

/** El tri-estado en una píldora; el color refuerza el rótulo, no lo sustituye. */
function StreamStateBadge({ state, excluded = false }: { state: boolean | null; excluded?: boolean }) {
  const value = excluded
    ? { label: "Excluida", style: "border-loss/40 text-loss" }
    : state === true
      ? { label: "Verificada", style: "border-win/40 text-win" }
      : state === false
        ? { label: "Sin evidencia", style: "border-loss/40 text-loss" }
        : { label: "Sin comprobar", style: "border-line-strong text-muted" };

  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${value.style}`}
    >
      {value.label}
    </span>
  );
}

const EVIDENCE_STATUS = {
  live_aoe4: { label: "En directo con AoE IV", style: "text-win" },
  live_other: { label: "En directo, otro juego", style: "text-accent" },
  offline: { label: "Canal sin directo", style: "text-loss" },
  unknown: { label: "Sin muestras", style: "text-muted" },
} as const;

/**
 * Lo que dejó la comprobación automática: plataformas observadas, la señal de
 * juego o título de la última muestra y cuántas hubo. La cobertura se enseña con
 * el margen que la decide, para que la fila se pueda leer sin abrir la edición;
 * el detalle completo está en la partida, no aquí.
 */
function EvidenceSummary({
  evidence,
  marginMinutes,
}: {
  evidence: AdminMatchStreamRow["streamEvidence"];
  marginMinutes: number;
}) {
  if (evidence === null) {
    return <span className="text-xs text-muted">Sin muestras</span>;
  }

  const status = EVIDENCE_STATUS[evidence.status];
  const platforms = [...new Set(evidence.samples.map((sample) => sample.platform))];
  // Las muestras pueden venir recortadas y con las live_aoe4 conservadas fuera de
  // orden: la "última" se elige por instante, no por posición en el array.
  const last =
    [...evidence.samples].sort((a, b) => a.at.localeCompare(b.at)).at(-1) ?? null;
  const game = last === null ? null : (last.gameName ?? last.title);

  return (
    <div className="flex max-w-[22rem] flex-col gap-0.5 text-xs">
      <span className={`flex items-center gap-1.5 font-medium ${status.style}`}>
        <PlatformMarks platforms={platforms} />
        {status.label}
      </span>

      {game === null ? null : (
        <span className="truncate text-muted" title={game}>
          {game}
        </span>
      )}

      <span className="text-muted">
        {platforms.length > 0
          ? `${platforms.map((platform) => PLATFORM_LABELS[platform]).join(" · ")} · `
          : ""}
        {evidence.samples.length === 1 ? "1 muestra" : `${evidence.samples.length} muestras`}
        {evidence.lastCheckedAt === null
          ? ""
          : ` · última ${formatAbsoluteTime(new Date(evidence.lastCheckedAt))}`}
      </span>

      {evidence.coverage === null ? null : (
        <span className="text-muted">
          Sin directo: {formatCoverageMinutes(evidence.coverage.uncoveredMs)} · hueco
          mayor: {formatCoverageMinutes(evidence.coverage.longestGapMs)} · margen vigente:{" "}
          {marginMinutes} min
        </span>
      )}
    </div>
  );
}

/** Minutos de cobertura, sin decimales cuando es entero. */
function formatCoverageMinutes(ms: number): string {
  const minutes = ms / 60_000;
  const rounded = Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);

  return `${rounded} min`;
}

/** Glifos de las plataformas observadas, decorativos: el estado va en texto. */
function PlatformMarks({ platforms }: { platforms: ChannelPlatform[] }) {
  if (platforms.length === 0) {
    return null;
  }

  return (
    <span aria-hidden="true" className="flex shrink-0 items-center gap-0.5">
      {platforms.map((platform) => {
        const Icon = PLATFORM_ICONS[platform];

        return (
          <Icon
            key={platform}
            className={`size-3.5 ${PLATFORM_COLORS[platform]}`}
          />
        );
      })}
    </span>
  );
}

function emptyTitle(filter: AdminMatchStreamFilter): string {
  switch (filter) {
    case "excluded":
      return "No hay partidas excluidas";
    case "missing":
      return "No hay partidas sin evidencia";
    case "unchecked":
      return "No hay partidas sin comprobar";
    case "verified":
      return "Todavía no hay partidas verificadas";
    case "all":
      return "No hay partidas terminadas en esta edición";
  }
}

function emptyBody(filter: AdminMatchStreamFilter): string {
  switch (filter) {
    case "excluded":
      return "Ninguna partida está excluida por falta de directo en esta edición. Las excluidas aparecen aquí con el tiempo sin emitir y el hueco mayor.";
    case "missing":
      return "La cola de revisión está vacía: todas las partidas comprobadas tienen evidencia de emisión o una revisión manual. Las que se comprueben sin evidencia aparecerán aquí.";
    case "unchecked":
      return "Todas las partidas se han comprobado, o no hubo ninguna que cayera entre dos muestreos. Este estado no genera aviso.";
    case "verified":
      return "Ninguna partida tiene aún evidencia automática válida ni revisión manual. La verificación se resuelve al terminar la partida.";
    case "all":
      return "No hay partidas terminadas de participantes aprobados dentro de la ventana del torneo. Cuando se jueguen, aparecerán aquí con su evidencia.";
  }
}
