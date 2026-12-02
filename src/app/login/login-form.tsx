"use client";

import { useActionState } from "react";
import { login, type LoginState } from "./actions";

const initialState: LoginState = { error: null };

/** El formulario de acceso. La tarjeta y el titular los pone `LoginPanel`. */
export function LoginForm() {
  const [state, formAction, pending] = useActionState(login, initialState);

  return (
    <form action={formAction}>
      <label>
        <span>Email</span>
        {/* `data-autofocus`: al abrirse como ventana, `Modal` lleva el foco aquí
            en lugar de al aspa de cierre. En la página propia no hace nada. */}
        <input
          name="email"
          type="email"
          autoComplete="email"
          required
          data-autofocus
        />
      </label>

      <label>
        <span>Contraseña</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </label>

      {state.error ? (
        <p role="alert" className="access-error">
          {state.error}
        </p>
      ) : null}

      <button type="submit" disabled={pending}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}
