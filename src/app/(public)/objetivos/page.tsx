import type { Metadata } from "next";
import Link from "next/link";
import { WarningCircle } from "@phosphor-icons/react/dist/ssr/WarningCircle";
import { EmptyState } from "@/components/empty-state";
import {
  ObjectivesBrowser,
  ObjectivesReload,
} from "@/components/objectives-browser";
import {
  getObjectives,
  getStandings,
  OBJECTIVE_GROUP_LABELS,
} from "@/lib/public";
import Loading from "./loading";

export const metadata: Metadata = {
  title: "Objetivos",
  description:
    "Los objetivos especiales de la Liga Hispana de Age of Empires IV: cuánta puntuación reparte cada uno y quién lo cobra ahora mismo.",
};
export const dynamic = "force-dynamic";

export default async function ObjectivesPage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string | string[] }>;
}) {
  const params = await searchParams;
  const tools =
    process.env.NODE_ENV === "development"
      ? await import("@/lib/objectives-preview")
      : null;
  const preview = tools?.parseObjectivesPreview(params.preview) ?? null;
  if (preview === "loading") return <Loading />;
  const fixture =
    preview && preview !== "unavailable" && tools
      ? tools.createObjectivesPreview(new Date(), preview)
      : null;
  const [read, standingsRead] = preview
    ? [null, null]
    : await Promise.all([getObjectives(), getStandings()]);
  const objectives =
    fixture?.objectives ?? (read?.status === "ok" ? read.data : null);
  const standings = fixture
    ? fixture.standings
    : standingsRead?.status === "ok" && standingsRead.data
    ? standingsRead.data.rows.map((row) => ({
        profileId: row.profileId,
        name: row.name,
        avatarUrl: row.avatarUrl,
        profileUrl: row.profileUrl,
      }))
    : null;

  if (objectives === null)
    return (
      <>
        <header className="league-page-intro">
          <h1>Objetivos</h1>
        </header>
        <div className="catalog-layout">
          <aside className="catalog-context" aria-label="Enlaces de apoyo">
            <div className="catalog-guide">
              <Link href="/puntuacion" target="_blank" rel="noopener noreferrer">
                Cómo se puntúa
              </Link>
            </div>
          </aside>
          <section aria-labelledby="catalog-error-heading">
            <EmptyState
              variant="flat"
              headingId="catalog-error-heading"
              icon={<WarningCircle size={18} aria-hidden="true" />}
              title="No se han podido cargar los objetivos"
              body="No podemos consultar los objetivos ni quién los cobra ahora mismo. Vuelve a intentarlo en unos minutos."
              action={<ObjectivesReload />}
            />
          </section>
        </div>
      </>
    );
  return (
    <>
      <ObjectivesBrowser
        options={objectives.options}
        groupLabels={OBJECTIVE_GROUP_LABELS}
        standings={standings}
        mapPool={objectives.mapPool}
      />
      <section
        aria-labelledby="objetivos-objetos-heading"
        className="mt-8 border-t border-line pt-4 lg:pl-[216px]"
      >
        <h2
          id="objetivos-objetos-heading"
          className="text-sm font-semibold text-foreground"
        >
          Los objetos no son objetivos
        </h2>
        <p className="mt-1 max-w-[72ch] text-sm text-muted">
          Un objeto es la carga que se gana con ciertas victorias y reparte una
          desventaja: no se cobra ni reparte puntos, así que no aparece en este
          catálogo. Mientras un participante la tiene pendiente, sus victorias no
          pagan el objetivo Victorias ni el bono de eventos, pero sus partidas sí
          cuentan para estos objetivos. La desventaja se cumple solo ganando.{" "}
          <Link href="/reglas#objetos">Reglas de los objetos</Link>.
        </p>
      </section>
    </>
  );
}
