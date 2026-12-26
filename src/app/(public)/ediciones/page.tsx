import type { Metadata } from "next";
import Link from "next/link";
import { WarningCircle } from "@phosphor-icons/react/dist/ssr/WarningCircle";
import { EmptyState } from "@/components/empty-state";
import { formatShortMadridDate } from "@/lib/format";
import {
  listEditionSnapshots,
  type EditionSnapshotSummary,
} from "@/lib/public";

export const metadata: Metadata = {
  title: "Ediciones pasadas",
  description:
    "El archivo de la Liga Hispana de Age of Empires IV: la clasificación final de cada edición ya cerrada, congelada tal como la publicó la web en el momento del cierre.",
};

// El archivo cambia cuando se cierra una edición, sin desplegar: una página
// generada en el build se quedaría con la lista de entonces. Se lee en cada
// petición, como `/historial`.
export const dynamic = "force-dynamic";

/**
 * El archivo público de ediciones pasadas (issue 321): la clasificación final
 * de cada edición cerrada, congelada en el instante del cierre.
 *
 * Cada entrada enlaza a su ficha (`/ediciones/<id>`), que es la foto congelada
 * y no se actualiza. La lista viene ordenada del read (`windowFrom`
 * descendente), así que la edición más reciente es la primera.
 *
 * La página resuelve los tres estados de la lectura, igual que `/historial`:
 * degradada, vacía y con filas. Degradada no es vacía: `data` es `null`
 * porque la base no ha respondido, y decir "no hay ediciones" cuando lo que
 * pasa es que no se han podido leer sería una afirmación falsa.
 *
 * Las fechas se pintan condicionadas, como la portada:
 * `formatShortMadridDate()` devuelve `string | null` (solo incluye el año si
 * difiere del actual) y si devuelve `null` esa fecha no se pinta.
 */
export default async function EditionsArchivePage() {
  const read = await listEditionSnapshots();
  // La misma referencia de "ahora" para todas las fechas de la página, igual
  // que la portada: el año se compara contra este instante.
  const now = new Date();

  return (
    <>
      <header className="league-page-intro">
        <h1>Ediciones pasadas</h1>
        <p>
          La clasificación final de cada edición cerrada, congelada tal como la
          publicó la web en el momento del cierre.
        </p>
      </header>

      {read.status === "degraded" ? (
        <EmptyState
          variant="flat"
          icon={<WarningCircle size={18} aria-hidden="true" />}
          title="No se ha podido leer el archivo de ediciones"
          body="La base de datos no ha respondido, así que no se sabe qué ediciones hay archivadas. No es lo mismo que no haber ninguna. Vuelve a cargar la página en unos minutos."
          action={
            <Link href="/" className="text-accent">
              Volver a la clasificación
            </Link>
          }
        />
      ) : read.data.length === 0 ? (
        <EmptyState
          variant="flat"
          title="Todavía no hay ediciones archivadas"
          body="Cuando se cierre la primera edición, su clasificación final quedará congelada aquí."
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {read.data.map((edition) => (
            <EditionCard key={edition.id} edition={edition} now={now} />
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * La tarjeta de una edición archivada: nombre, ventana y fecha de captura.
 *
 * Toda la tarjeta es el enlace a la ficha; las fechas van condicionadas (si
 * `formatShortMadridDate()` devuelve `null`, ese dato no se pinta) y con
 * `<time dateTime>` para que el instante legible por máquinas no dependa del
 * texto visible.
 */
function EditionCard({
  edition,
  now,
}: {
  edition: EditionSnapshotSummary;
  now: Date;
}) {
  const from = formatShortMadridDate(edition.windowFrom, now);
  const to = formatShortMadridDate(edition.windowTo, now);
  const capturedAt = formatShortMadridDate(edition.capturedAt, now);

  return (
    <li>
      <Link
        href={`/ediciones/${edition.id}`}
        className="block h-full rounded-lg border border-line bg-surface p-5 transition-colors hover:border-line-strong hover:bg-surface-raised"
      >
        <h2 className="text-[17px] font-semibold leading-snug text-foreground">
          {edition.name}
        </h2>
        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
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
                <time dateTime={edition.capturedAt.toISOString()}>{capturedAt}</time>
              </dd>
            </div>
          ) : null}
        </dl>
      </Link>
    </li>
  );
}
