import type { StandingEventBonusAward } from "@/lib/public";

/**
 * Premios del bono de eventos, uno por ficha estática.
 *
 * Es la pieza compartida por el desplegable de la clasificación y la pestaña de
 * objetivos de la ficha: el bono no es un objetivo y no abre ninguna ventana, así
 * que se pinta como ficha de texto y no como botón. El tinte dorado lo separa de
 * los chips de objetivos, que van sobre `surface-raised`, sin alterar el lenguaje
 * de fichas de la casa.
 */
export function EventBonusAwards({
  awards,
}: {
  awards: readonly StandingEventBonusAward[];
}) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {awards.map((award) => (
        <li
          key={award.eventId}
          className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-xs"
        >
          <span className="font-medium text-foreground">{award.name}</span>
          <span aria-hidden="true" className="text-muted">
            ·
          </span>
          <span className="tabular-nums text-muted">x{award.multiplier}</span>
          <span aria-hidden="true" className="text-muted">
            ·
          </span>
          <span className="tabular-nums text-muted">
            {award.wins === 1 ? "1 victoria" : `${award.wins} victorias`}
          </span>
          <span aria-hidden="true" className="text-muted">
            ·
          </span>
          <span className="font-semibold tabular-nums text-accent">
            +{award.points}
          </span>
        </li>
      ))}
    </ul>
  );
}
