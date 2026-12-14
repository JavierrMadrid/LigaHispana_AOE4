"use client";

import { useActionState, useId, useState } from "react";
import { useActionFeedback } from "@/components/action-feedback";
import type { ManualGrantKind } from "@/lib/objects";
import { grantObjectAwardAction } from "./actions";
import { INITIAL_GRANT_OBJECT_STATE, type ObjectActionState } from "./state";
import { SubmitButton } from "./submit-button";

/** Una partida ganada por rendición, ya resuelta a texto plano en el servidor. */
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
 * Alta manual de una Reliquia o un Monumento sobre una victoria por rendición.
 * El objeto elegido filtra las partidas elegibles: las que ya tienen ese tipo
 * ese día se ven deshabilitadas en el desplegable.
 */
export function GrantForm({ kinds, candidates }: GrantFormProps) {
  const report = useActionFeedback();
  const [state, formAction] = useActionState(runAction, INITIAL_GRANT_OBJECT_STATE);
  const kindId = useId();
  const matchIdFieldId = useId();

  const initialKind =
    kinds.find(({ kind }) =>
      candidates.some((candidate) => candidate.availability[kind]),
    )?.kind ?? kinds[0].kind;
  const [kind, setKind] = useState<ManualGrantKind>(initialKind);
  const [selectedMatchId, setSelectedMatchId] = useState("");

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
      className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4"
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={kindId} className="text-xs text-muted">
            Objeto
          </label>
          <select
            id={kindId}
            name="kind"
            value={kind}
            required
            onChange={(event) => {
              setKind(event.target.value as ManualGrantKind);
              setSelectedMatchId("");
            }}
            className="h-11 w-full rounded-sm border border-line bg-background px-3 text-sm text-foreground"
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
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={matchIdFieldId} className="text-xs text-muted">
            Partida por rendición
          </label>
          {available.length === 0 ? (
            <select
              id={matchIdFieldId}
              disabled
              defaultValue=""
              className="h-11 w-full rounded-sm border border-line bg-background px-3 text-sm text-foreground disabled:opacity-60"
            >
              <option value="">Sin partidas libres para este objeto</option>
            </select>
          ) : (
            <select
              id={matchIdFieldId}
              name="matchId"
              value={selected ? selected.matchId : ""}
              required
              onChange={(event) => setSelectedMatchId(event.target.value)}
              className="h-11 w-full rounded-sm border border-line bg-background px-3 text-sm text-foreground"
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
                    {free ? "" : " · ya tiene este objeto ese día"}
                  </option>
                );
              })}
            </select>
          )}
        </div>
      </div>

      {selected !== null ? (
        <p className="text-xs leading-relaxed text-muted">
          Partida de <span className="text-foreground">{selected.playerName}</span>{" "}
          · <time>{selected.startedAtLabel}</time> · día UTC{" "}
          <span className="text-foreground">{selected.dayLabel}</span>
          {" · "}
          <a
            href={selected.matchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline underline-offset-4 transition-colors hover:text-accent"
          >
            Ver partida
          </a>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {available.length > 0 ? (
          <SubmitButton idleLabel="Otorgar a mano" pendingLabel="Otorgando…" />
        ) : null}
        <p
          role="status"
          aria-live="polite"
          className={`text-sm leading-relaxed ${state.ok ? "text-muted" : "text-loss"}`}
        >
          {state.ok ? "" : state.message}
        </p>
      </div>
    </form>
  );
}
