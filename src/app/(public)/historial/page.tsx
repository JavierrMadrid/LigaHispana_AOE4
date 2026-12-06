import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "@phosphor-icons/react/dist/ssr/ArrowUpRight";
import { WarningCircle } from "@phosphor-icons/react/dist/ssr/WarningCircle";
import { EmptyState } from "@/components/empty-state";
import { HistoryTabs } from "@/components/history-tabs";
import { PageSizeSelect } from "@/components/page-size-select";
import { Pagination } from "@/components/pagination";
import { HistoryFilters } from "@/components/history-filters";
import { PointHistoryList } from "@/components/point-history-row";
import { getPointHistory, getStandings } from "@/lib/public";

export const metadata: Metadata = {
  title: "Historial de puntos",
  description:
    "Las ganancias de puntos de la Liga Hispana de Age of Empires IV: cada victoria clasificatoria, cada logro cumplido y cada cambio de poseedor de las competiciones, de lo más reciente a lo más antiguo, con filtros por participante y por fechas.",
};

// El feed se lee de la base en cada petición (`getPointHistory` no cachea), así que
// sin esto la página se generaría en el `next build` y el historial se quedaría
// congelado en la foto del despliegue.
export const dynamic = "force-dynamic";

/** Un valor de `searchParams` reducido a texto; el vacío (`?from=`) es ausencia. */
function single(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;

  return raw === undefined || raw === "" ? undefined : raw;
}

/**
 * El historial público de ganancias de puntos: victorias clasificatorias, logros
 * cumplidos y cambios de poseedor de las competiciones en un solo feed, de lo más
 * reciente a lo más antiguo, filtrable por participante y por rango de fechas y
 * paginado en el servidor.
 *
 * Es la cara pública del historial del panel (`/admin/historial`) y se lee con el
 * armazón de la portada, igual que su feed hermano `/objetos`: la introducción
 * arriba con la escala común de la casa y, debajo, un carril de 192 px con el
 * selector «Puntos / Objetos» y el enlace a la puntuación, y el feed a la derecha.
 * La tabla del panel no se copia porque con siete columnas solo cabría desplazando
 * en horizontal, así que la fila es una tarjeta de dos columnas que en móvil se
 * apila. Tampoco se copia su alcance: aquí solo entran las **ganancias** —las
 * partidas de cero puntos no son una ganancia y no salen— y solo de participantes
 * aprobados, la misma regla que la clasificación.
 *
 * La página resuelve los tres estados de la lectura: degradada, vacía y con filas.
 * Degradada no es vacía: `data` es `null` porque la base no ha respondido, y decir
 * "no hay ganancias" cuando lo que pasa es que no se han podido leer sería una
 * afirmación falsa.
 */
export default async function PointHistoryPage({ searchParams }: PageProps<"/historial">) {
  const params = await searchParams;

  // Las dos lecturas son independientes: el feed que se lista y el censo que
  // alimenta el filtro de participante. Van en paralelo.
  const [historyRead, standingsRead] = await Promise.all([
    getPointHistory(params),
    getStandings(),
  ]);

  // El filtro usa `Player.profileId`, el id público del participante —el mismo del
  // detalle del jugador—, no el id interno del panel. Sin clasificación legible
  // no hay lista de opciones: el desplegable se queda en "Todos los participantes" en
  // vez de inventar nombres.
  const players =
    standingsRead.status === "ok"
      ? standingsRead.data.rows.map((row) => ({ id: String(row.profileId), name: row.name }))
      : [];

  // Los filtros viajan con la paginación; `page` lo pone `Pagination`.
  const query = {
    jugador: single(params.jugador),
    from: single(params.from),
    to: single(params.to),
    pageSize: single(params.pageSize),
  };
  const hasFilters =
    query.jugador !== undefined || query.from !== undefined || query.to !== undefined;

  return (
    <>
      <header className="league-page-intro">
        <h1>Historial de puntos</h1>
        <p>
          Las ganancias de puntos del torneo, de lo más reciente a lo más antiguo:
          cada victoria clasificatoria, cada logro cumplido y cada cambio de poseedor
          de las competiciones. El bono de los eventos puntuales se suma al total de la
          clasificación y no se lista aquí. Los logros se resuelven en caliente y se
          apuntan cuando termina el torneo; los cambios de poseedor salen en cuanto la
          sincronización los detecta. Las reglas y las cifras del sistema están en{" "}
          <Link
            href="/puntuacion"
            className="text-accent underline underline-offset-4 hover:text-accent-strong"
          >
            Puntuación
          </Link>
          .
        </p>
      </header>

      <div className="history-layout">
        <aside className="history-context" aria-label="Guía del historial">
          <HistoryTabs variant="home" />

          <div className="history-guide">
            <Link href="/puntuacion">
              Cómo se puntúa
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </aside>

        <div className="history-main">
          {historyRead.status === "degraded" ? (
            <EmptyState
              variant="flat"
              icon={<WarningCircle size={18} aria-hidden="true" />}
              title="No se han podido cargar las ganancias"
              body="La base de datos no ha respondido, así que no se sabe qué se ha sumado. No es lo mismo que no haber sumado nada. Vuelve a cargar la página en unos minutos."
              action={
                <nav className="history-actions">
                  <Link href="/" className="text-accent">
                    Volver a la clasificación
                  </Link>
                  <Link href="/puntuacion" className="text-muted hover:text-accent-strong">
                    Ver cómo se puntúa
                  </Link>
                </nav>
              }
            />
          ) : (
            <div className="history-feed">
              <div className="history-filters">
                <HistoryFilters basePath="/historial" players={players} />
              </div>

              {historyRead.data.rows.length === 0 ? (
                <EmptyState
                  variant="flat"
                  title={
                    hasFilters
                      ? "Ninguna ganancia coincide con los filtros"
                      : "Todavía no hay ganancias de puntos"
                  }
                  body={
                    hasFilters
                      ? "Prueba con otro participante o amplía el rango de fechas. El filtro incluye el día final completo."
                      : "Aquí aparecerán las victorias clasificatorias, los logros cumplidos y los cambios de poseedor de las competiciones, de lo más reciente a lo más antiguo. Las victorias y los cambios de poseedor salen en cuanto la sincronización los registra; los logros se apuntan cuando termina el torneo."
                  }
                />
              ) : (
                <>
                  <div className="history-list">
                    <PointHistoryList rows={historyRead.data.rows} />
                  </div>

                  <div className="history-footer">
                    <PageSizeSelect label="Ganancias por página" />
                    <Pagination
                      page={historyRead.data.page}
                      pageCount={historyRead.data.pageCount}
                      shown={historyRead.data.rows.length}
                      total={historyRead.data.total}
                      basePath="/historial"
                      query={query}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
