"use client";

import { useActionState, useId } from "react";
import { useActionFeedback } from "@/components/action-feedback";
import { fulfillObjectAction } from "./actions";
import { INITIAL_FULFILL_OBJECT_STATE, type ObjectActionState } from "./state";
import { SubmitButton } from "./submit-button";

/** Una partida del portador, con su etiqueta ya montada en el servidor. */
export type FulfillMatchOption = {
  matchId: string;
  /** Fecha, rival, mapa, resultado, si cuenta y el veredicto, ya compuestos. */
  label: string;
  /** Cómo queda la partida frente a la desventaja del premio. */
  verdict: "cumple" | "no-cumple" | "sin-datos";
  /** Explicación corta del veredicto, ya redactada en el servidor. */
  verdictReason: string;
};

type FulfillFormProps = {
  awardId: string;
  objectName: string;
  matches: FulfillMatchOption[];
};

/**
 * Cierre manual de la desventaja sobre una partida concreta, como corrección
 * del cumplimiento automático. El éxito va a la banda del panel porque al
 * revalidar la tarjeta deja de estar pendiente.
 */
export function FulfillForm({ awardId, objectName, matches }: FulfillFormProps) {
  const report = useActionFeedback();
  const [state, formAction] = useActionState(runAction, INITIAL_FULFILL_OBJECT_STATE);
  const selectId = useId();

  async function runAction(
    previous: ObjectActionState,
    formData: FormData,
  ): Promise<ObjectActionState> {
    const result = await fulfillObjectAction(previous, formData);

    if (result.ok && result.message !== "") {
      report({ tone: "success", message: result.message });
    }

    return result;
  }

  return (
    <form
      action={formAction}
      aria-label={`Dar por cumplida la desventaja de ${objectName}`}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="awardId" value={awardId} />

      <label htmlFor={selectId} className="text-xs text-muted">
        Partida
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={selectId}
          name="matchId"
          defaultValue=""
          required
          className="h-11 min-w-0 flex-1 rounded-sm border border-line bg-background px-3 text-sm text-foreground"
        >
          <option value="" disabled>
            Elige la partida
          </option>
          {matches.map((match) => (
            <option
              key={match.matchId}
              value={match.matchId}
              data-verdict={match.verdict}
            >
              {match.label}
            </option>
          ))}
        </select>
        <SubmitButton idleLabel="Dar por cumplida" pendingLabel="Guardando…" />
      </div>

      <p
        role="status"
        aria-live="polite"
        className={`text-sm leading-relaxed ${state.ok ? "text-muted" : "text-loss"}`}
      >
        {state.ok ? "" : state.message}
      </p>
    </form>
  );
}
