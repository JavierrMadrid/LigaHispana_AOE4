"use client";

import { useActionState } from "react";
import { useActionFeedback } from "@/components/action-feedback";
import { resendObjectNoticeAction } from "./actions";
import { INITIAL_RESEND_OBJECT_STATE, type ObjectActionState } from "./state";
import { SubmitButton } from "./submit-button";

type ResendFormProps = {
  awardId: string;
  objectName: string;
  /** El portador actual, que es el destinatario del aviso. */
  holderName: string;
};

/**
 * Reenvío del último privado del portador (issue 284).
 *
 * Es el respaldo de los avisos: cuando el premio o el lanzamiento no llegaron
 * —sin cuenta vinculada, privados cerrados, un fallo de Discord—, el panel puede
 * volver a mandarlo y el servicio elige qué aviso toca. No toca puntos, así que
 * la tarjeta no cambia de estado salvo el del propio aviso.
 *
 * El resultado va a la banda del panel, éxito o error: es el mismo canal que usan
 * los otros formularios y el que queda a la vista cuando la tarjeta se reordena
 * al revalidar.
 */
export function ResendForm({ awardId, objectName, holderName }: ResendFormProps) {
  const report = useActionFeedback();
  const [, formAction] = useActionState(runAction, INITIAL_RESEND_OBJECT_STATE);

  async function runAction(
    previous: ObjectActionState,
    formData: FormData,
  ): Promise<ObjectActionState> {
    const result = await resendObjectNoticeAction(previous, formData);

    if (result.message !== "") {
      report({ tone: result.ok ? "success" : "error", message: result.message });
    }

    return result;
  }

  return (
    <form
      action={formAction}
      aria-label={`Reenviar el privado de ${objectName} a ${holderName}`}
      className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <input type="hidden" name="awardId" value={awardId} />

      <SubmitButton idleLabel="Reenviar privado" pendingLabel="Reenviando…" />
      <p className="max-w-[60ch] text-xs leading-relaxed text-muted">
        Manda otra vez su último aviso. Si no tiene cuenta de Discord, no sale hasta que
        la vincule.
      </p>
    </form>
  );
}
