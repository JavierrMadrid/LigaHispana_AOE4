import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import { WarningCircle } from "@phosphor-icons/react/dist/ssr/WarningCircle";
import { EmptyState } from "@/components/empty-state";
import { formatShortMadridDate } from "@/lib/format";
import { getEditionSnapshot } from "@/lib/public";

// La ficha se lee de la base en cada petición (`getEditionSnapshot` no cachea),
// así que sin esto la página se generaría en el `next build` y la clasificación
// archivada se quedaría congelada en la foto del despliegue.
export const dynamic = "force-dynamic";

/**
 * La misma lectura para `generateMetadata` y para el render de la petición.
 *
 * La página lee la edición dos veces dentro de la misma petición —una para el
 * título de la pestaña y otra para pintar—; el memo de `cache()` de React vive
 * lo que vive la petición y nunca entre peticiones, así que la lectura sigue
 * siendo fresca y no se duplica el viaje a la base. Es el mismo patrón que
 * `getParticipantObjectives` en `/detalle-jugador/[profileId]`.
 */
const readSnapshot = cache((id: string) => getEditionSnapshot(id));

/**
 * Metadatos de respaldo cuando la edición no existe o no se ha podido leer:
 * un título genérico suficiente, sin inventar el nombre de una edición que la
 * página pueda no llegar a pintar.
 */
const GENERIC_METADATA: Metadata = {
  title: "Edición archivada",
  description:
    "La clasificación final archivada de una edición de la Liga Hispana de Age of Empires IV.",
};

/**
 * El título de la pestaña es el nombre archivado de la edición; si la lectura
 * degrada o la edición no existe, el genérico de arriba. Va en `generateMetadata`
 * y no en `metadata` estática, que daría el mismo título a todas las ediciones.
 */
export async function generateMetadata({
  params,
}: PageProps<"/ediciones/[id]">): Promise<Metadata> {
  const { id } = await params;
  const read = await readSnapshot(id);

  if (read.status !== "ok" || read.data === null) {
    return GENERIC_METADATA;
  }

  const { name } = read.data;

  return {
    title: `${name} — Edición archivada`,
    description: `La clasificación final de ${name}, congelada tal como la publicó la Liga Hispana de Age of Empires IV al cerrar la edición.`,
  };
}

/**
 * La ficha de una edición archivada (issue 321): la clasificación final
 * congelada en el instante del cierre, tal como la publicó la web.
 *
 * Es **solo la clasificación final, sin detalle**: la tabla tiene exactamente
 * cuatro columnas (Puesto, Jugador, Puntos, V/D) y no enlaza a ninguna ficha de
 * jugador —ni elo, ni objetivos, ni canales, ni racha—. Lo que se archiva es lo
 * que la clasificación pública mostraba en la captura: nombre y puntos.
 *
 * Los tres desenlaces de la lectura se distinguen a propósito: "no existe"
 * (`ok` con `data: null`) es un 404; "no se ha podido leer" (`degraded`) es un
 * aviso, porque decir que una edición no existe cuando lo que pasa es que la
 * base no responde sería una afirmación falsa.
 */
export default async function EditionSnapshotPage({
  params,
}: PageProps<"/ediciones/[id]">) {
  const { id } = await params;
  const read = await readSnapshot(id);

  if (read.status === "degraded") {
    return (
      <>
        <header className="league-page-intro">
          <h1>Edición archivada</h1>
        </header>
        <EmptyState
          variant="flat"
          icon={<WarningCircle size={18} aria-hidden="true" />}
          title="No se ha podido leer la edición archivada"
          body="La base de datos no ha respondido, así que no se sabe si esta edición existe ni qué clasificación guardó. No es lo mismo que no existir. Vuelve a cargar la página en unos minutos."
          action={
            <Link href="/ediciones" className="text-accent">
              Volver al archivo de ediciones
            </Link>
          }
        />
      </>
    );
  }

  if (read.data === null) {
    notFound();
  }

  const edition = read.data;
  // La misma referencia de "ahora" para todas las fechas de la página, igual
  // que la portada: el año se compara contra este instante.
  const now = new Date();
  const from = formatShortMadridDate(edition.windowFrom, now);
  const to = formatShortMadridDate(edition.windowTo, now);
  const capturedAt = formatShortMadridDate(edition.capturedAt, now);

  return (
    <article>
      <Link
        href="/ediciones"
        className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-accent"
      >
        <ArrowLeft size={14} aria-hidden="true" />
        Ediciones pasadas
      </Link>

      <header className="league-page-intro">
        <h1>{edition.name}</h1>
        <p>
          Clasificación final archivada de esta edición, congelada tal como la
          publicó la web en el momento del cierre. No se actualiza.
        </p>
        {from !== null || to !== null || capturedAt !== null ? (
          <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">
            {from !== null || to !== null ? (
              <div>
                <dt className="text-xs text-muted">Ventana</dt>
                <dd className="text-foreground">
                  {from !== null ? (
                    <time dateTime={edition.windowFrom.toISOString()}>{from}</time>
                  ) : null}
                  {from !== null && to !== null ? (
                    <span aria-hidden="true"> → </span>
                  ) : null}
                  {to !== null ? (
                    <time dateTime={edition.windowTo.toISOString()}>{to}</time>
                  ) : null}
                </dd>
              </div>
            ) : null}
            {capturedAt !== null ? (
              <div>
                <dt className="text-xs text-muted">Capturada</dt>
                <dd className="text-foreground">
                  <time dateTime={edition.capturedAt.toISOString()}>
                    {capturedAt}
                  </time>
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </header>

      {edition.rows.length === 0 ? (
        <EmptyState
          variant="flat"
          title="Esta edición se archivó sin clasificación"
          body="La foto se congeló sin ninguna fila que publicar, así que no hay puestos que enseñar."
        />
      ) : (
        <>
          <div className="overflow-x-auto overscroll-x-contain rounded-lg border border-line">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">
                Clasificación final archivada de {edition.name}: puesto, jugador,
                puntos y victorias/derrotas.
              </caption>
              <thead className="bg-surface">
                <tr className="text-left text-xs font-medium text-muted">
                  <th scope="col" className="px-3 py-3 sm:px-4">
                    Puesto
                  </th>
                  <th scope="col" className="px-3 py-3 sm:px-4">
                    Jugador
                  </th>
                  <th scope="col" className="px-3 py-3 text-right sm:px-4">
                    Puntos
                  </th>
                  <th scope="col" className="px-3 py-3 text-right sm:px-4">
                    V/D
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {edition.rows.map((row) => (
                  <tr key={row.profileId}>
                    <td className="px-3 py-3 text-muted sm:px-4">{row.rank}</td>
                    <th
                      scope="row"
                      className="px-3 py-3 text-left font-medium text-foreground sm:px-4"
                    >
                      {row.name}
                    </th>
                    <td className="px-3 py-3 text-right text-foreground sm:px-4">
                      {row.points}
                    </td>
                    <td className="px-3 py-3 text-right text-muted sm:px-4">
                      {row.wins}/{row.matches - row.wins}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-sm text-muted">
            V/D: victorias y derrotas clasificatorias de la edición.
          </p>
        </>
      )}
    </article>
  );
}
