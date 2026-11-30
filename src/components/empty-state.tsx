import type { ReactNode } from "react";

type EmptyStateProps = {
  title: string;
  body: ReactNode;
  action?: ReactNode;
  /**
   * `panel` es la caja de siempre —admin y pantallas heredadas—; `flat` es el
   * bloque público: sin superficie, alineado a la izquierda y con una acción de
   * texto.
   */
  variant?: "panel" | "flat";
  /** Icono pequeño opcional de la variante plana, en línea con el titular. */
  icon?: ReactNode;
  /** Id del titular, para quien envuelve el bloque con `aria-labelledby`. */
  headingId?: string;
};

/**
 * Estado vacío de una pantalla.
 *
 * No es un texto suelto: es un bloque que explica qué falta y por qué, y siempre
 * ofrece el siguiente paso. En las páginas de datos "no hay nada" suele ser la
 * primera impresión, no un error.
 *
 * `panel` conserva la caja del panel: el admin y las pantallas que ya no son de
 * la casa la usan como contenedor independiente. `flat` es la forma pública:
 * un bloque alineado a la izquierda, sin borde, radio, relleno ni alto mínimo,
 * donde la elevación la declara el espacio y la acción es un enlace de texto
 * subrayado. Comparte la jerarquía del documento informativo —titular funcional
 * en Inter y frase de 15 px— para que un vacío no parezca una tarjeta de otro
 * sitio.
 *
 * También cubre el caso en que la base de datos no responde: es el mismo bloque,
 * pero con un texto que distingue "no hay datos" de "no se han podido leer", que
 * para quien mira la página son cosas distintas.
 */
export function EmptyState({
  title,
  body,
  action,
  variant = "panel",
  icon,
  headingId,
}: EmptyStateProps) {
  if (variant === "flat") {
    return (
      <div className="max-w-[72ch]">
        <div className="flex items-start gap-2.5">
          {icon ? (
            <span className="mt-[3px] shrink-0 text-muted">{icon}</span>
          ) : null}
          <h2
            id={headingId}
            className="font-sans text-[19px] font-[650] leading-[1.3] tracking-[-0.01em] text-balance text-foreground"
          >
            {title}
          </h2>
        </div>
        <div className="mt-2 max-w-[62ch] text-[15px] leading-[1.7] text-muted">
          {body}
        </div>
        {action ? (
          <div className="mt-4 text-[15px] [&_a]:underline [&_a]:underline-offset-4 [&_a]:transition-colors">
            {action}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-line bg-surface p-8 sm:p-10">
      <h2 className="font-display text-lg font-semibold text-foreground">{title}</h2>
      <div className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">{body}</div>
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}
