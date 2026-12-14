"use client";

import { useActionState, useId, useState } from "react";
import { useActionFeedback } from "@/components/action-feedback";
import type { ManualGrantKind } from "@/lib/objects";
import { grantObjectAwardAction } from "./actions";
import { INITIAL_GRANT_OBJECT_STATE, type ObjectActionState } from "./state";
import { SubmitButton } from "./submit-button";

/**
 * Una partida ganada por rendición, ya resuelta a texto plano en el servidor.
 *
 * Las fechas viajan formateadas y la disponibilidad como un booleano por tipo:
 * el formulario no necesita el `Date` ni los ids de los premios que ya ocupan el
 * día, solo si el alta de cada tipo puede hacerse sobre esa partida.
 */
export type GrantCandidateOption = {
  matchId: string;
  playerName: string;
  /** Fecha y hora de la partida, ya formateada. */
  startedAtLabel: string;
  /** Día UTC del premio, ya formateado. */
  dayLabel: string;
  /** Enlace a la partida en AoE4World. */
  matchUrl: string;
  /** `true` si ese jugador no tiene ese tipo en el día UTC de la partida. */
  availability: Record<ManualGrantKind, boolean>;
};

/** Los dos tipos que admiten la excepción, con su nombre de catálogo. */
export type GrantKindOption = {
  kind: ManualGrantKind;
  label: string;
};

type GrantFormProps = {
  kinds: readonly GrantKindOption[];
  candidates: GrantCandidateOption[];
};

/**
 * Alta manual de una Reliquia pagana o un Monumento sobre una victoria por
 * rendición.
 *
 * Es la excepción revisada a mano: el tiempo que faltaba para la victoria sagrada
 * o la maravilla no viene en el resumen de AoE4World, así que lo decide un admin
 * tras revisar el VOD y el formulario solo manda `kind` y `matchId` a
 * `grantObjectAwardAction`. La página decide qué partidas ofrecer; aquí se elige
 * el objeto y la partida.
 *
 * El objeto elegido filtra qué partidas son elegibles: las cuyo jugador ya tiene
 * ese tipo en su día UTC se ven en el desplegable deshabilitadas y explicadas, en
 * lugar de desaparecer sin más. Como en los demás formularios del panel, el error
 * se queda bajo el botón y el éxito va a la banda, que sobrevive al refresco en
 * el que la partida deja de estar disponible.
 */
export function GrantForm({ kinds, candidates }: GrantFormProps) {
  const report = useActionFeedback();
  const [state, formAction] = useActionState(runAction, INITIAL_GRANT_OBJECT_STATE);
  const kindId = useId();
  const kindHintId = `${kindId}-hint`;
  const matchIdFieldId = useId();
  const matchHintId = `${matchIdFieldId}-hint`;

  const initialKind =
    kinds.find(({ kind }) => candidates.some((candidate) => candidate.availability[kind]))?.kind ??
    kinds[0].kind;
  const [kind, setKind] = useState<ManualGrantKind>(initialKind);
  const [selectedMatchId, setSelectedMatchId] = useState("");

  const kindLabel = kinds.find((option) => option.kind === kind)?.label ?? kind;
  const available = candidates.filter((candidate) => candidate.availability[kind]);
  const selected =
    available.find((candidate) => candidate.matchId === selectedMatchId) ?? null;

  async function runAction(
    previous: ObjectActionState,
    formData: FormData,
  ): Promise<ObjectActionState> {
    const result = await grantObjectAwardAction(previous, formData);

    if (result.ok) {
      setSelectedMatchId("");

      if (result.message !== "") {
        report({ tone: "success", message: result.message });
      }
    }

    return result;
  }

  return (
    <form
      action={formAction}
      aria-label="Alta manual de un objeto por rendición"
      className="flex flex-col gap-4 rounded-md border border-line bg-surface px-4 py-4"
    >
      <p className="max-w-[70ch] text-xs leading-relaxed text-muted">
        Revisa el VOD antes de otorgarlo: el tiempo no se valida solo. El alta crea
        el objeto de ese tipo para ese jugador en el día UTC de la partida, le sortea
        una desventaja sin aplicarla todavía, avisa en Discord y recalcula la
        clasificación.
      </p>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={kindId} className="text-sm text-muted">
            Objeto
          </label>
          <select
            id={kindId}
            name="kind"
            value={kind}
            required
            aria-describedby={kindHintId}
            onChange={(event) => {
              setKind(event.target.value as ManualGrantKind);
              setSelectedMatchId("");
            }}
            className="h-11 w-full rounded-sm border border-line bg-background px-3 text-foreground"
          >
            {kinds.map((option) => {
              const free = candidates.filter(
                (candidate) => candidate.availability[option.kind],
              ).length;

              return (
                <option key={option.kind} value={option.kind}>
                  {free === 0
                    ? `${option.label} · sin partida libre`
                    : `${option.label} · ${free === 1 ? "1 partida libre" : `${free} partidas libres`}`}
                </option>
              );
            })}
          </select>
          <p id={kindHintId} className="max-w-[60ch] text-xs leading-relaxed text-muted">
            Solo la Reliquia pagana y el Monumento admiten la excepción por rendición;
            la Moneda del Rey falsificada no se puede otorgar a mano.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={matchIdFieldId} className="text-sm text-muted">
            Partida ganada por rendición
          </label>
          {available.length === 0 ? (
            <>
              <select
                id={matchIdFieldId}
                disabled
                defaultValue=""
                aria-describedby={matchHintId}
                className="h-11 w-full rounded-sm border border-line bg-background px-3 text-foreground disabled:opacity-60"
              >
                <option value="">Ningún jugador de las candidatas tiene {kindLabel} libre ese día</option>
              </select>
              <p id={matchHintId} className="max-w-[60ch] text-xs leading-relaxed text-muted">
                Los jugadores de todas las partidas candidatas ya tienen este objeto en
                su día UTC.
              </p>
            </>
          ) : (
            <>
              <select
                id={matchIdFieldId}
                name="matchId"
                value={selected ? selected.matchId : ""}
                required
                aria-describedby={matchHintId}
                onChange={(event) => setSelectedMatchId(event.target.value)}
                className="h-11 w-full rounded-sm border border-line bg-background px-3 text-foreground"
              >
                <option value="" disabled>
                  Elige la partida
                </option>
                {candidates.map((candidate) => {
                  const free = candidate.availability[kind];

                  return (
                    <option
                      key={candidate.matchId}
                      value={candidate.matchId}
                      disabled={!free}
                    >
                      {candidate.startedAtLabel} · {candidate.playerName}
                      {free ? "" : " · ese jugador ya tiene este objeto ese día"}
                    </option>
                  );
                })}
              </select>
              <p id={matchHintId} className="max-w-[60ch] text-xs leading-relaxed text-muted">
                Solo salen victorias por rendición de jugadores aprobados que cuentan
                para la edición. Las partidas cuyo jugador ya tiene este objeto ese día
                UTC quedan deshabilitadas: cada jugador puede ganar como mucho uno de
                cada tipo por día.
              </p>
            </>
          )}
        </div>
      </div>

      {selected !== null ? (
        <p className="text-xs leading-relaxed text-muted">
          Partida de{" "}
          <span className="text-foreground">{selected.playerName}</span> ·{" "}
          <time>{selected.startedAtLabel}</time> · día UTC{" "}
          <span className="text-foreground">{selected.dayLabel}</span>
          {" · "}
          <a
            href={selected.matchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline underline-offset-4 transition-colors hover:text-accent"
          >
            Ver partida en AoE4World
          </a>
        </p>
      ) : null}

      {available.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <SubmitButton idleLabel="Otorgar a mano" pendingLabel="Otorgando…" />
          <p
            role="status"
            aria-live="polite"
            className={`max-w-[60ch] text-sm leading-relaxed ${
              state.ok ? "text-muted" : "text-loss"
            }`}
          >
            {state.ok ? "" : state.message}
          </p>
        </div>
      ) : (
        <p
          role="status"
          aria-live="polite"
          className="max-w-[60ch] text-sm leading-relaxed text-loss"
        >
          {state.ok ? "" : state.message}
        </p>
      )}
    </form>
  );
}
