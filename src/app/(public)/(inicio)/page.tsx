import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { LiveDot } from "@/components/live-dot";
import { HomeLiveStreams } from "@/components/home-live-streams";
import {
  fallbackLeagueTwitchStreams,
  getLeagueTwitchStreams,
} from "@/lib/streams/twitch";
import {
  applyTwitchLiveStatus,
  mergeLiveStreams,
  type LiveParticipant,
} from "@/lib/streams/live";
import { HomeStandings, HomeReload } from "@/components/home-standings";
import { LiveRefresh } from "@/components/live-refresh";
import { TournamentCountdown } from "@/components/tournament-countdown";
import Loading from "./loading";
import { createHomeStressRows } from "@/lib/home-preview";
import {
  getLastSyncFinishedAt,
  getLiveMatches,
  getStandings,
  getTournamentWindow,
} from "@/lib/public";
import { formatShortMadridDate } from "@/lib/format";

export const metadata: Metadata = {
  title: "Clasificación general",
  description:
    "Posiciones de la Liga Hispana de Age of Empires IV ordenadas por puntos: puntos por victorias clasificatorias, logros y objetivos competitivos.",
};
export const dynamic = "force-dynamic";

export default async function StandingsPage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string }>;
}) {
  const params = await searchParams;
  const preview =
    process.env.NODE_ENV === "development" ? params.preview : undefined;
  if (preview === "loading") return <Loading />;
  const stress = preview === "stress";
  const mocked =
    stress ||
    preview === "empty" ||
    preview === "live" ||
    preview === "unavailable";
  const [standings, liveMatches, tournamentWindow, lastSync] = mocked
    ? ([
        {
          status: "ok",
          data: { rows: [], ruleSetVersion: 0, pendingRuleSetVersion: null },
        },
        { status: "ok", data: [] },
        { status: "degraded", data: null },
        { status: "degraded", data: null },
      ] as const)
    : await Promise.all([
        getStandings(),
        getLiveMatches(),
        getTournamentWindow(),
        getLastSyncFinishedAt(),
      ]);
  const now = new Date().toISOString();
  const nowMs = new Date(now).getTime();
  const statusWindow =
    mocked && preview !== "unavailable"
      ? {
          from: new Date(nowMs - 24 * 60 * 60_000).toISOString(),
          to: new Date(
            nowMs + (9 * 24 * 60 + 7 * 60 + 22) * 60_000,
          ).toISOString(),
        }
      : tournamentWindow.status === "ok"
        ? tournamentWindow.data
        : null;
  const statusUpdatedAt =
    mocked && preview !== "unavailable"
      ? new Date(nowMs - 2 * 60_000).toISOString()
      : lastSync.status === "ok"
        ? lastSync.data
        : null;
  const degraded =
    (!mocked &&
      (standings.status === "degraded" || liveMatches.status === "degraded")) ||
    preview === "unavailable";
  const rows = stress
    ? createHomeStressRows()
    : preview === "live"
      ? createHomeStressRows().slice(0, 12)
      : preview === "empty" || preview === "unavailable"
        ? []
        : [...(standings.data?.rows ?? [])];
  const pendingRuleSetVersion = mocked
    ? null
    : (standings.data?.pendingRuleSetVersion ?? null);
  const liveGames =
    stress || preview === "live" ? 3 : (liveMatches.data?.length ?? 0);
  const twitchRead = degraded
    ? { status: "unavailable" as const, streams: [] }
    : mocked
      ? fallbackLeagueTwitchStreams(rows)
      : await getLeagueTwitchStreams(rows);
  // Helix es más fresco que el worker de directos (cada 10 min) y, con la consulta
  // `ok`, autoritativo: una tarjeta marca el directo y su ausencia en una fila con
  // canal lo desmarca, para que la tabla y el filtro se corrijan en esta carga.
  const displayRows = applyTwitchLiveStatus(rows, twitchRead);
  const liveParticipants: LiveParticipant[] = displayRows.map((row) => ({
    profileId: row.profileId,
    name: row.name,
    profileUrl: row.profileUrl,
    twitch: row.twitchChannel
      ? { channel: row.twitchChannel, live: row.twitchIsLive }
      : null,
    youtube: row.youtubeChannel
      ? { channel: row.youtubeChannel, live: row.youtubeIsLive }
      : null,
    kick: row.kickChannel
      ? { channel: row.kickChannel, live: row.kickIsLive }
      : null,
  }));
  const liveStreams = mergeLiveStreams(liveParticipants, twitchRead);
  const phase = !statusWindow
    ? null
    : nowMs < new Date(statusWindow.from).getTime()
      ? "Próximamente"
      : statusWindow.to && nowMs >= new Date(statusWindow.to).getTime()
        ? "Liga finalizada"
        : "Liga en marcha";
  const nowDate = new Date(now);
  const startsAt = statusWindow
    ? formatShortMadridDate(statusWindow.from, nowDate)
    : null;
  const endsAt =
    statusWindow !== null && statusWindow.to !== null
      ? formatShortMadridDate(statusWindow.to, nowDate)
      : null;

  return (
    <div className="home-layout">
      <section className="home-overview" aria-labelledby="home-title">
        <div className="home-identity-art">
          <Image
            src="/imagenes/portada/escudo-liga-hispana.webp"
            alt=""
            width={960}
            height={804}
            preload
            sizes="(min-width: 1440px) 176px, (min-width: 1100px) 96px, 64px"
            className="home-hero-emblem"
          />
          <div className="home-hero-copy">
            <h1 id="home-title">Liga Hispana</h1>
            <p>Age of Empires IV</p>
          </div>
        </div>
        {phase ? <p className="home-tournament-phase">{phase}</p> : null}
        <div className="home-tournament-status">
          {statusWindow ? (
            <TournamentCountdown
              from={statusWindow.from}
              to={statusWindow.to}
              serverNow={now}
            />
          ) : null}
          {!degraded || statusWindow ? (
            <dl className="home-status-facts">
              {!degraded ? (
                <div>
                  <dt>Participantes</dt>
                  <dd>{rows.length.toLocaleString("es-ES")}</dd>
                </div>
              ) : null}
              {statusWindow && startsAt ? (
                <div>
                  <dt>Inicio</dt>
                  <dd>
                    <time dateTime={statusWindow.from}>{startsAt}</time>
                  </dd>
                </div>
              ) : null}
              {statusWindow ? (
                <div>
                  <dt>Cierre</dt>
                  <dd>
                    {statusWindow.to && endsAt ? (
                      <time dateTime={statusWindow.to}>{endsAt}</time>
                    ) : (
                      "Sin cierre"
                    )}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          <LiveRefresh
            showStatus
            dataUpdatedAt={statusUpdatedAt}
            className="home-status-updated"
          />
          <nav className="home-status-links" aria-label="Más de la liga">
            <Link href="/puntuacion" target="_blank" rel="noopener noreferrer">
              Puntuación
            </Link>
            <Link href="/objetivos" target="_blank" rel="noopener noreferrer">
              Objetivos
            </Link>
            <Link href="/ediciones">
              Ediciones pasadas
            </Link>
          </nav>
        </div>
      </section>
      {degraded ? (
        <section className="home-error" role="status">
          <h2>La clasificación no está disponible</h2>
          <p>
            No se ha podido leer la clasificación ni las partidas en juego.
            Vuelve a cargar la página en unos minutos para consultar las
            posiciones.
          </p>
          <HomeReload />
        </section>
      ) : (
        <HomeStandings
          rows={displayRows}
          pendingRuleSetVersion={pendingRuleSetVersion}
        />
      )}
      <aside className="home-activity" aria-label="Actividad del torneo">
        <section
          className="home-live-games"
          aria-labelledby="home-games-heading"
        >
          <h2 id="home-games-heading">Partidas en juego</h2>
          {degraded ? (
            <p>Actividad no disponible</p>
          ) : liveGames > 0 ? (
            <p className="home-game-count">
              <LiveDot />
              <strong>
                {liveGames}{" "}
                {liveGames === 1 ? "partida en juego" : "partidas en juego"}{" "}
                ahora
              </strong>
            </p>
          ) : (
            <p>No hay partidas en juego ahora.</p>
          )}
          <Link href="/partidas" target="_blank" rel="noopener noreferrer">
            Ver partidas
          </Link>
        </section>
        <HomeLiveStreams
          entries={liveStreams}
          preview={mocked}
          unavailable={degraded || twitchRead.status === "unavailable"}
        />
      </aside>
    </div>
  );
}
