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
 * Reenvío del último privado del portador. El resultado va a la banda del
 * panel porque el formulario solo es un botón discreto junto al estado.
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
      className="inline-flex"
    >
      <input type="hidden" name="awardId" value={awardId} />
      <SubmitButton
        variant="ghost"
        idleLabel="Reenviar"
        pendingLabel="Reenviando…"
      />
    </form>
  );
}
