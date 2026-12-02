"use client";

import { useActionState } from "react";
import { setPassword, type SetPasswordState } from "./actions";

const initialState: SetPasswordState = { error: null };

/**
 * Formulario de la alta de contraseña. La tarjeta, el emblema y el titular los
 * pone la página; aquí solo queda el formulario y sus estados.
 *
 * No hay variante de ventana que compartir, así que el panel vive en la página y
 * no en un componente aparte como en `/login`.
 */
export function SetPasswordForm() {
  const [state, formAction, pending] = useActionState(setPassword, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <label>
        <span>Contraseña</span>
        {/* `data-autofocus`: si algún día se abre como ventana, `Modal` lleva el
            foco aquí en lugar de al aspa de cierre. En la página propia no hace nada. */}
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          data-autofocus
        />
      </label>

      <label>
        <span>Repite la contraseña</span>
        <input
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
        />
      </label>

      {state.error ? (
        <p role="alert" className="access-error">
          {state.error}
        </p>
      ) : null}

      <button type="submit" disabled={pending}>
        {pending ? "Guardando…" : "Guardar contraseña"}
      </button>
    </form>
  );
}
