"use client";

import { useActionState, useId } from "react";
import { useActionFeedback } from "@/components/action-feedback";
import { throwObjectAction } from "./actions";
import { INITIAL_THROW_OBJECT_STATE, type ObjectActionState } from "./state";
import { SubmitButton } from "./submit-button";

/** Un destino del desplegable: el id que viaja y lo que se lee. */
export type ThrowTargetOption = {
  playerId: string;
  name: string;
  /** Puesto en la clasificación; `null` si todavía no tiene fila. */
  rank: number | null;
};

type ThrowFormProps = {
  awardId: string;
  objectName: string;
  holderName: string;
  /** Destinos que hoy no están bloqueados, ya ordenados por puesto. */
  targets: ThrowTargetOption[];
  /** Nombres que no pueden recibirlo: ya lo recibieron, ya recibieron uno del tipo hoy o ya tienen una desventaja activa de ese tipo. */
  blockedNames: string[];
};

/**
 * Lanzamiento en nombre del portador, como respaldo de `/lanzar-objeto`.
 * El error se queda bajo el botón; el éxito va a la banda del panel porque al
 * revalidar la tarjeta puede cambiar de estado o desaparecer.
 */
export function ThrowForm({
  awardId,
  objectName,
  holderName,
  targets,
  blockedNames,
}: ThrowFormProps) {
  const report = useActionFeedback();
  const [state, formAction] = useActionState(runAction, INITIAL_THROW_OBJECT_STATE);
  const selectId = useId();

  async function runAction(
    previous: ObjectActionState,
    formData: FormData,
  ): Promise<ObjectActionState> {
    const result = await throwObjectAction(previous, formData);

    if (result.ok && result.message !== "") {
      report({ tone: "success", message: result.message });
    }

    return result;
  }

  return (
    <form
      action={formAction}
      aria-label={`Lanzar ${objectName} en nombre de ${holderName}`}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="awardId" value={awardId} />

      <label htmlFor={selectId} className="text-xs text-muted">
        Destino
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={selectId}
          name="toId"
          defaultValue=""
          required
          className="h-11 min-w-0 flex-1 rounded-sm border border-line bg-background px-3 text-sm text-foreground"
        >
          <option value="" disabled>
            Elige un jugador
          </option>
          {targets.map((target) => (
            <option key={target.playerId} value={target.playerId}>
              {target.rank === null
                ? `Sin puesto · ${target.name}`
                : `${target.rank}.º · ${target.name}`}
            </option>
          ))}
        </select>
        <SubmitButton idleLabel="Lanzar" pendingLabel="Lanzando…" />
      </div>

      {blockedNames.length > 0 ? (
        <p className="text-xs text-muted">
          No disponibles: {blockedNames.join(", ")}.
        </p>
      ) : null}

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
