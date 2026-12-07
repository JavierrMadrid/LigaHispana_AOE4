"use client";

import { useActionState, useId } from "react";
import { verifyMatchStream, type AdminActionResult } from "@/app/admin/actions";
import { useActionFeedback } from "@/components/action-feedback";

const initialState: AdminActionResult = { status: "idle", message: null };

/**
 * Verificación manual de una partida: pegar el VOD y marcarla como emitida.
 *
 * El servidor (`verifyMatchStream`) valida que el enlace sea http(s), escribe
 * `streamVerified`, el VOD y la fecha, y deja la acción registrada y reversible. Esta
 * pieza solo lleva el formulario de la fila: el error se queda pegado al campo que lo
 * provocó y el éxito viaja a la banda del listado, que sobrevive a que la fila
 * desaparezca del filtro. No se refresca la ruta a mano: desde Next.js 16 la respuesta
 * de la Server Action ya trae la ruta actual re-renderizada, como en `ConfirmAction`.
 *
 * El campo se rellena con el VOD actual cuando la partida ya tiene una revisión
 * manual, para corregir el enlace sin buscarlo otra vez. Una verificación automática
 * no trae URL: el formulario queda vacío y el botón dice "Añadir VOD".
 */
export function StreamVerifyForm({
  matchId,
  gameId,
  playerName,
  verified,
  currentVodUrl,
}: {
  matchId: string;
  gameId: string;
  playerName: string;
  /** Ya está verificada (automática o a mano): cambia el rótulo del botón. */
  verified: boolean;
  currentVodUrl: string | null;
}) {
  const report = useActionFeedback();
  const inputId = useId();
  const [state, formAction, pending] = useActionState(runAction, initialState);

  async function runAction(
    _previous: AdminActionResult,
    formData: FormData,
  ): Promise<AdminActionResult> {
    const result = await verifyMatchStream(formData);

    // El éxito se anuncia en la banda antes de devolverlo: la fila puede dejar de
    // existir en el filtro actual y el mensaje tiene que sobrevivir a eso.
    if (result.status === "success" && result.message !== null) {
      report({ tone: "success", message: result.message });
    }

    return result;
  }

  const actionLabel = verified
    ? currentVodUrl === null
      ? "Añadir VOD"
      : "Actualizar VOD"
    : "Marcar emitida";

  return (
    <form action={formAction} className="flex min-w-[15rem] max-w-[22rem] flex-col gap-1.5">
      <input type="hidden" name="matchId" value={matchId} />

      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <label htmlFor={inputId} className="sr-only">
            Enlace del VOD de la partida {gameId} de {playerName}
          </label>
          <input
            id={inputId}
            name="vodUrl"
            type="url"
            inputMode="url"
            required
            defaultValue={currentVodUrl ?? ""}
            placeholder="https://www.twitch.tv/videos/…"
            aria-invalid={state.status === "error" ? true : undefined}
            aria-describedby={
              state.status === "error" ? `${inputId}-error` : undefined
            }
            className="h-9 w-full rounded-sm border border-line bg-background px-2 text-xs text-foreground transition-colors placeholder:text-muted focus:border-accent-strong"
          />
        </div>

        <button
          type="submit"
          disabled={pending}
          className="inline-flex h-9 shrink-0 items-center rounded-sm border border-line-strong bg-surface px-2.5 text-xs font-semibold text-foreground transition-colors hover:border-accent/60 hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? "Guardando…" : actionLabel}
        </button>
      </div>

      {state.status === "error" && state.message !== null ? (
        <p
          id={`${inputId}-error`}
          role="alert"
          className="text-xs leading-relaxed text-danger"
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
