import type { ReactNode } from "react";
import type {
  ObjectiveContender,
  ObjectiveMapGap,
  ObjectiveOption,
} from "@/lib/public";
import { ObjectiveIcon } from "@/components/objective-icon";
import { PlayerAvatar } from "@/components/player-avatar";
import {
  completedContenders,
  formatMapPool,
  hasNoCap,
  prizeLabel,
  prizeUnitLabel,
} from "@/lib/objective-format";

/**
 * Tarjeta de un objetivo especial.
 *
 * Se lee como un cartel del premio: arriba el emblema, el nombre y la regla en
 * una frase, con los puntos en juego en una placa a la derecha; debajo, el
 * estado (poseedor único en una competición, cuántos lo han conseguido en un
 * logro, cuántos ya suman en uno sin tope) y la puerta a la clasificación. La
 * lista entera de participantes no vive aquí: se enseña en la ventana que abre la
 * tarjeta (`ObjectiveDialogCard`).
 *
 * Es presentacional: quien la coloca decide el alto y el cromo —el `BorderGlow`
 * de la tarjeta suelta o la superficie de la familia, sin caja propia— y le pone
 * encima el botón que abre la clasificación.
 */

/** Id estable de `por-tierra-y-agua`, que lista el pool de mapas. */
export const POR_TIERRA_ID = "por-tierra-y-agua";

type ObjectiveSummaryProps = {
  option: ObjectiveOption;
  /** Pool de mapas activo, solo para explicar `por-tierra-y-agua`. */
  mapPool?: readonly string[];
  /** Texto de la acción que abre la clasificación ("Ver clasificación", "Ver completados"). */
  actionLabel?: string;
  /**
   * Aclaración de cómo puntúa el conjunto, cuando la tarjeta es la cabeza de una
   * familia (ver `ObjectiveFamilySection`). Sin ella, la tarjeta solo lleva lo
   * del objetivo.
   */
  note?: ReactNode;
  /**
   * Nivel del título. `h3` cuando el objetivo es una tarjeta suelta del grupo y
   * `h4` cuando es subobjetivo de una familia: la cabeza ya es el `h3` que lo
   * agrupa, y el lector de pantalla no debe oír a los hijos como hermanos suyos.
   */
  titleAs?: "h3" | "h4";
};

export function ObjectiveSummary({
  option,
  mapPool = [],
  actionLabel = "Ver clasificación",
  note,
  titleAs: Title = "h3",
}: ObjectiveSummaryProps) {
  return (
    <div className="objective-summary flex h-full flex-col p-4">
      <div className="flex items-center gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-md border border-line bg-surface-raised">
          <ObjectiveIcon option={option} className="size-6 shrink-0" />
        </span>
        <Title className="min-w-0 flex-1 font-display text-base font-semibold leading-snug text-foreground">
          {option.label}
        </Title>
        <PrizePlate option={option} />
      </div>

      <p className="objective-summary-description mt-2 text-sm leading-relaxed text-muted">
        {option.description}
      </p>

      {note !== undefined ? (
        <p className="objective-summary-note mt-2 text-xs leading-relaxed text-muted">
          {note}
        </p>
      ) : null}

      {option.metric === "mapas" && mapPool.length > 0 ? <MapPool maps={mapPool} /> : null}

      <div className="objective-summary-foot mt-auto flex items-end justify-between gap-4 border-t border-line pt-3">
        <ObjectiveStatus option={option} />
        {/* El icono y el texto acompañan al botón invisible que cubre la tarjeta
            (ver `ObjectiveDialogCard`); el `pointer-events-none` deja que el clic
            lo recoja ese botón. */}
        <span className="objective-summary-action pointer-events-none inline-flex shrink-0 items-center gap-1 text-sm font-medium text-accent">
          {actionLabel}
          <Chevron />
        </span>
      </div>
    </div>
  );
}

/**
 * El estado del objetivo: quién lo posee, cuánta gente ha llegado al umbral, o —en un
 * logro sin tope— cuánta gente ya cobra.
 */
export function ObjectiveStatus({ option }: { option: ObjectiveOption }) {
  // Un logro sin tope no se "consigue": se cobra con cada unidad de su métrica, y
  // lo que interesa saber es cuánta gente ya suma. Decir "N jugadores lo han
  // conseguido" sería falso (lo están cobrando todos, hoy y mañana).
  if (hasNoCap(option)) {
    return (
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Sin tope</p>
        <p className="mt-1 truncate text-sm text-foreground">
          {option.beneficiaries.length === 0
            ? "Todavía nadie"
            : option.beneficiaries.length === 1
              ? "1 jugador ya cobra"
              : `${option.beneficiaries.length} jugadores ya cobran`}
        </p>
      </div>
    );
  }

  // En los demás, «conseguido» es llegar al umbral, no cobrar algo: `imparable` paga
  // desde el primer día y con tres de catorce no lo ha conseguido nadie todavía.
  const completed = completedContenders(option);

  return (
    <div className="min-w-0">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">
        {option.kind === "achievement" ? "Lo han conseguido" : "Poseedor"}
      </p>
      {option.kind === "achievement" ? (
        <p className="mt-1 truncate text-sm text-foreground">
          {completed === 0
            ? "Todavía nadie"
            : completed === 1
              ? "1 jugador"
              : `${completed} jugadores`}
        </p>
      ) : option.holder === null ? (
        <p className="mt-1 truncate text-sm text-muted">Sin poseedor todavía</p>
      ) : (
        <div className="mt-1 flex items-center gap-2">
          {option.holder.avatarUrl ? (
            <PlayerAvatar
              name={option.holder.name}
              avatarUrl={option.holder.avatarUrl}
              className="size-6 shrink-0 text-xs"
            />
          ) : null}
          {/* Sin enlace a propósito: la tarjeta cerrada entera es un botón que
              abre la clasificación, y un enlace por debajo quedaría tapado. El
              perfil se alcanza desde la lista que aparece al voltear. */}
          <span className="truncate text-sm font-medium text-foreground">
            {option.holder.name}
          </span>
        </div>
      )}
    </div>
  );
}

/** Los mapas del pool activo, en el objetivo que exige jugar en cada uno. */
export function MapPool({ maps }: { maps: readonly string[] }) {
  return (
    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted">
      <span className="font-medium text-foreground/90">
        {maps.length === 1 ? "1 mapa" : `${maps.length} mapas`}
      </span>
      {" · "}
      {formatMapPool(maps)}
    </p>
  );
}

/**
 * Lo que le falta a un jugador en `por-tierra-y-agua`: los mapas del pool que no
 * tiene y cuántas partidas le faltan en cada uno, de menos a más.
 *
 * Es la cara **personal** del pool (la de la ficha del jugador): la tarjeta de
 * `/objetivos` lista el pool entero, y aquí lo que se lee es la distancia que le
 * queda. Los mapas ya completados no salen —no hay nada que decir de ellos— y el
 * número de cada uno es lo que le falta, no lo que lleva.
 */
export function MapGaps({ gaps }: { gaps: readonly ObjectiveMapGap[] }) {
  if (gaps.length === 0) {
    return (
      <p className="mt-2 line-clamp-2 text-xs leading-relaxed">
        <span className="font-medium text-foreground/90">Pool completo</span>
        <span className="text-muted"> · los tienes todos</span>
      </p>
    );
  }

  return (
    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted">
      <span className="font-medium text-foreground/90">
        {gaps.length === 1 ? "Falta 1 mapa" : `Faltan ${gaps.length} mapas`}
      </span>
      {" · "}
      {gapList(gaps)}
    </p>
  );
}

/** La lista de huecos, en el mismo registro que `formatMapPool`: coma y un espacio. */
function gapList(gaps: readonly ObjectiveMapGap[]): string {
  return gaps.map((gap) => `${gap.missing} × ${gap.map}`).join(", ");
}

/**
 * La placa del premio: los puntos que reparte el objetivo, a la derecha.
 *
 * La cifra es el **pago por unidad** cuando el objetivo cobra así (`pointsPerUnit`,
 * los `maestro-<civ>`): su `points` es el máximo, y leerlo como premio cerrado diría
 * que reparte 5 de golpe cuando paga 1 por victoria. El máximo no se pierde: lo dicen
 * la barra de avance (`2/5`) y la nota de la familia.
 */
export function PrizePlate({ option }: { option: ObjectiveOption }) {
  const figure = option.pointsPerUnit ?? option.points;
  const perUnit = option.pointsPerUnit !== undefined;

  // Cifra y etiqueta, sin caja propia: la placa era una tarjeta dentro de la
  // tarjeta. El oro y el cuerpo de la cifra ya la separan del resto.
  return (
    <span className="shrink-0 text-right">
      <span
        className={`block font-display font-semibold leading-none tabular-nums text-accent ${
          perUnit ? "text-lg" : "text-xl"
        }`}
      >
        +{figure}
      </span>
      {/* En un objetivo sin tope o que cobra por unidad la cifra no es un total y
          el pie lo dice; el `max-w` mantiene la placa estrecha también con el pie
          de dos renglones, para que no se coma el ancho del título en la tarjeta.
          Los objetivos por unidad usan un pie más corto (`por victoria`) y una
          placa más pequeña: el `+1` ya lleva la cifra y el título necesita el ancho. */}
      <span
        className={
          perUnit
            ? "mt-0.5 block max-w-[4.5rem] text-[10px] font-medium uppercase leading-tight tracking-normal text-muted"
            : "mt-1 block max-w-[7rem] text-xs font-medium uppercase leading-tight tracking-wide text-muted"
        }
      >
        {perUnit ? prizeUnitLabel(option.metric) : prizeLabel(option)}
      </span>
    </span>
  );
}

/**
 * Nombre de un contendiente, enlazado a su perfil de AoE4World cuando la API
 * publicó un id. Sin él se queda en texto, que es más honesto que un enlace
 * roto.
 */
export function ContenderName({
  contender,
  className,
}: {
  contender: ObjectiveContender;
  className: string;
}) {
  if (contender.profileUrl === null) {
    return <span className={`block ${className}`}>{contender.name}</span>;
  }

  return (
    <a
      href={contender.profileUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`block underline-offset-4 transition-colors hover:text-accent hover:underline ${className}`}
    >
      {contender.name}
      <span className="sr-only"> en AoE4World (se abre en una pestaña nueva)</span>
    </a>
  );
}

/** Por qué el objetivo todavía no lo cobra nadie, con el matiz de cada familia. */
export function emptyMessage(option: ObjectiveOption): string {
  if (hasNoCap(option)) {
    return "Todavía nadie ha ganado una partida clasificatoria.";
  }

  if (option.kind === "achievement") {
    return "Todavía nadie ha completado este logro.";
  }

  switch (option.group) {
    case "civilizacion":
      return "Nadie ha ganado todavía con una civilización fija.";
    case "formato":
      return "Nadie ha ganado todavía en este formato.";
    case "racha":
      return "Nadie ha encadenado todavía una victoria clasificatoria.";
    default:
      return "Todavía no hay partidas clasificatorias jugadas.";
  }
}

/** Por qué un aspirante no cobra todavía el objetivo. */
export function ineligibleTag(option: ObjectiveOption): string {
  return option.kind === "achievement" ? "en camino" : "no disputa";
}

function Chevron() {
  return (
    <svg
      viewBox="0 0 12 12"
      aria-hidden="true"
      className="size-3 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4.5 2.5 8 6l-3.5 3.5" />
    </svg>
  );
}
