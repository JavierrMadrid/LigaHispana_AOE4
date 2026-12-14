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
  /** Nombres que hoy no pueden recibirlo: ya lo recibieron o ya tienen uno del tipo. */
  blockedNames: string[];
};

/**
 * Formulario de lanzamiento de un objeto.
 *
 * Es el **respaldo** del comando `/lanzar-objeto` de Discord (issue 284): el
 * camino normal es que el portador lo lance desde allí, y esta vía existe para
 * cuando no puede —sin cuenta, privados cerrados— o para corregir. Hace el mismo
 * trabajo y deja el mismo estado, privados incluidos.
 *
 * El fallo de la Server Action se pinta **tal cual llega** bajo el botón, y el
 * éxito se publica en la banda del panel: al revalidar, un lanzamiento devuelto deja
 * el objeto perdido y la tarjeta cambia este formulario por su explicación, así que
 * el mensaje del servicio necesita un sitio que sobreviva al refresco. La página
 * decide qué se ofrece; aquí solo queda elegir destino y enviar.
 *
 * El destino va ordenado por puesto y quien no tiene fila queda al final; el
 * desplegable lo muestra para que se vea de un vistazo a quién se lanza.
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
  const hintId = `${selectId}-hint`;

  /**
   * El éxito se publica en la banda del panel y no solo bajo el botón: tras un
   * lanzamiento la ruta se revalida, y si la tirada se devuelve el formulario se
   * sustituye por la explicación de la regla. Sin la banda, el mensaje del
   * servicio desaparecería con él. El error se queda aquí, al lado del botón.
   */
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
      aria-label={`Lanzar ${objectName} en nombre de ${holderName} (respaldo)`}
      className="mt-3 flex flex-col gap-3"
    >
      <input type="hidden" name="awardId" value={awardId} />

      <p className="max-w-[60ch] text-xs leading-relaxed text-muted">
        Respaldo del comando <span className="text-foreground">/lanzar-objeto</span> de
        Discord: deja el mismo estado y manda los mismos privados.
      </p>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={selectId} className="text-sm text-muted">
          Jugador de destino
        </label>
        <select
          id={selectId}
          name="toId"
          defaultValue=""
          required
          aria-describedby={hintId}
          className="h-11 w-full rounded-sm border border-line bg-background px-3 text-foreground"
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
        <p id={hintId} className="max-w-[60ch] text-xs leading-relaxed text-muted">
          Si el lanzamiento sale adelante, la desventaja la cumple el destino. La
          tirada decide si se devuelve: cuanto peor clasificado esté el destino
          respecto a {holderName}, más probable es que el objeto vuelva. Si vuelve, la
          desventaja la cumple {holderName} y el objeto se pierde: no se puede volver
          a lanzar.
        </p>
      </div>

      {blockedNames.length > 0 ? (
        <p className="max-w-[60ch] text-xs leading-relaxed text-muted">
          Fuera del reparto: {blockedNames.join(", ")}. Ya lo recibieron hoy o ya
          tienen un objeto de este tipo.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SubmitButton idleLabel="Lanzar" pendingLabel="Lanzando…" />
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
    </form>
  );
}
