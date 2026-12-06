"use client";

import { useState, type ReactNode } from "react";
import type { ObjectiveOption } from "@/lib/public";
import { BorderGlow } from "@/components/border-glow";
import { ObjectiveFlipDialog } from "@/components/objective-flip-dialog";
import { ObjectiveIcon } from "@/components/objective-icon";
import { ObjectiveSummary, PrizePlate } from "@/components/objective-card";
import { ObjectiveFeatureSummary } from "@/components/objective-feature-summary";
import {
  ObjectiveStandings,
  type ObjectiveStandingPlayer,
} from "@/components/objective-standings";

type ObjectiveDialogCardProps = {
  catalog?: boolean;
  option: ObjectiveOption;
  /** Clasificación del torneo para el check; `null` si no se ha podido leer. */
  standings: ObjectiveStandingPlayer[] | null;
  /** Pool de mapas activo, solo para `por-tierra-y-agua`. */
  mapPool?: readonly string[];
  /** Texto de la acción ("Ver clasificación" / "Ver completados"). */
  actionLabel?: string;
  /**
   * Alto de la tarjeta cerrada, en clases de Tailwind. Por defecto ocupa el alto
   * de su fila (`h-full`): en la rejilla, la fila la fija la tarjeta más alta y
   * las demás se estiran a su altura; en el riel, la fija la más alta del carril.
   * Así no queda hueco muerto bajo el pie de las tarjetas cortas.
   */
  heightClass?: string;
  /** Participante a resaltar al abrir la clasificación (ficha de jugador). */
  highlightProfileId?: number | null;
  /** Aclaración extra de la tarjeta cerrada (cómo puntúa una familia). */
  note?: ReactNode;
  /**
   * `card` pinta el cromo propio (fondo, filete, radio y `BorderGlow`) de una
   * tarjeta suelta. `embedded` lo quita: sin caja, sin halo y sin radio, para
   * vivir dentro de la superficie de una familia sin ser una tarjeta dentro de
   * otra. Conserva el botón que abre la clasificación, el foco, la cifra y el
   * progreso; el hover lo resuelve la fila (ver `.objective-embedded` en
   * `objectives.css`).
   */
  variant?: "card" | "embedded";
  /** Nivel del título; `h4` en los subobjetivos de una familia. */
  titleAs?: "h3" | "h4";
};

/**
 * Tarjeta de objetivo que abre su clasificación en una tarjeta volteable.
 *
 * Cerrada es un resumen del objetivo; al pulsarla se abre la ventana con la
 * clasificación —la cara posterior, igual que la ventana anterior— y un giro
 * (clic, teclado o arrastre) descubre el resumen front. El `Modal` de dentro
 * sigue resolviendo foco, `Esc`, clic en el fondo y bloqueo del scroll. La
 * tarjeta cerrada es un botón invisible que cubre el resumen: así se puede pulsar
 * en cualquier punto y el orden de tabulación tiene un único destino.
 */
export function ObjectiveDialogCard({
  option,
  standings,
  mapPool = [],
  actionLabel = "Ver clasificación",
  heightClass = "h-full",
  highlightProfileId = null,
  note,
  variant = "card",
  titleAs = "h3",
  catalog = false,
}: ObjectiveDialogCardProps) {
  const [open, setOpen] = useState(false);

  const summary = (
    <ObjectiveSummary
      option={option}
      mapPool={mapPool}
      actionLabel={actionLabel}
      note={note}
      titleAs={titleAs}
    />
  );
  /* El botón cubre la superficie entera del objetivo y deja un único destino de
     tabulación. Va dentro del cromo (o de la fila embebida) para que el halo y
     el hover sigan recibiendo el puntero. */
  const trigger = (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-label={`${actionLabel}: ${option.label}`}
      className="absolute inset-0 z-10 rounded-lg"
    />
  );

  return (
    <>
      {variant === "embedded" ? (
        <div
          className={["objective-embedded relative", heightClass]
            .filter(Boolean)
            .join(" ")}
        >
          {summary}
          {trigger}
        </div>
      ) : (
        <BorderGlow
          className={`${heightClass}${catalog ? " catalog-objective-card" : ""}`}
          {...(catalog ? { backgroundColor: "#122039", borderRadius: 6, glowRadius: 6, fillOpacity: 0.16, glowIntensity: 0.45 } : {})}
        >
          {summary}
          {trigger}
        </BorderGlow>
      )}

      {open ? (
        <ObjectiveFlipDialog
          onClose={() => setOpen(false)}
          ariaLabel={`Clasificación de ${option.label}`}
          cardLabel={option.label}
          closeLabel="Cerrar la clasificación"
          front={
            // La X de cerrar va dentro de la cara, en su esquina superior derecha
            // (`ObjectiveFlipDialog`), así que el resumen le reserva el aire de arriba
            // en vez de meterse debajo.
            <div className="h-full overflow-y-auto">
              <ObjectiveFeatureSummary
                option={option}
                mapPool={mapPool}
                actionLabel={actionLabel}
                note={note}
              />
            </div>
          }
          back={
            <div className="flex h-full flex-col">
              {/* `pt-14`/`sm:pt-16` le dejan sitio a la X de la cara, que vive en la
                  esquina superior derecha de la tarjeta. El relleno lateral va como
                  margen para que la línea de debajo no cruce el marco de la tarjeta. */}
              <header className="mx-6 flex items-start gap-4 border-b border-line pt-14 pb-6 sm:mx-8 sm:pt-16 sm:pb-8">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-md border border-line bg-surface-raised">
                  <ObjectiveIcon option={option} className="size-7 shrink-0" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-display text-lg font-semibold leading-snug text-foreground sm:text-xl">
                    {option.label}
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{option.description}</p>
                </div>
                <PrizePlate option={option} />
              </header>

              <div className="min-h-0 flex-1 overflow-y-auto">
                <ObjectiveStandings
                  option={option}
                  players={standings}
                  highlightProfileId={highlightProfileId}
                />
              </div>
            </div>
          }
        />
      ) : null}
    </>
  );
}
