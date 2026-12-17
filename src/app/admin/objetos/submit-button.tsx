"use client";

import { useFormStatus } from "react-dom";

/**
 * Botón de envío de los formularios de objetos.
 *
 * `useFormStatus` solo lee el estado del `<form>` desde un componente que esté
 * dentro de él. La variante discreta es el reenvío del privado, que va en la
 * línea de estado del aviso.
 */
export function SubmitButton({
  idleLabel,
  pendingLabel,
  variant = "primary",
}: {
  idleLabel: string;
  pendingLabel: string;
  variant?: "primary" | "ghost";
}) {
  const { pending } = useFormStatus();
  const className =
    variant === "ghost"
      ? "inline-flex min-h-6 items-center rounded-sm px-1 text-xs text-muted underline underline-offset-4 transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
      : "inline-flex h-11 shrink-0 items-center justify-center rounded-sm bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60";

  return (
    <button type="submit" disabled={pending} className={className}>
      {pending ? pendingLabel : idleLabel}
    </button>
  );
}
