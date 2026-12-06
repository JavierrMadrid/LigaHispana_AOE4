import type { ReactNode } from "react";
import { Info } from "@phosphor-icons/react/dist/ssr/Info";
import { LockSimple } from "@phosphor-icons/react/dist/ssr/LockSimple";
import { Warning } from "@phosphor-icons/react/dist/ssr/Warning";

export type CalloutTone = "info" | "warning" | "locked";

const TONE = {
  info: { icon: Info, rule: "border-line-strong", iconClass: "text-muted", title: "text-foreground" },
  warning: {
    icon: Warning,
    rule: "border-danger/60",
    iconClass: "text-danger-soft",
    title: "text-danger-soft",
  },
  locked: {
    icon: LockSimple,
    rule: "border-accent/50",
    iconClass: "text-accent",
    title: "text-foreground",
  },
} as const;

type CalloutProps = {
  tone?: CalloutTone;
  /** Titular corto del aviso; el cuerpo ya explica el motivo y el siguiente paso. */
  title?: string;
  className?: string;
  children: ReactNode;
};

/**
 * Aviso en línea: un estado que hay que leer antes de tocar nada.
 *
 * Es un filete lateral de 1px con su icono, no una caja a sangre. Dentro de una
 * página ya hay superficies suficientes —la banda de cifras, el formulario, la
 * tabla— y un aviso rojo de borde a borde pesaba más que el titular de la
 * pantalla, que es lo primero que hay que leer. Los tres tonos son los mismos de
 * antes: info para el contexto, warning para lo que hay que corregir y locked
 * para lo que el sistema no deja cambiar.
 */
export function Callout({ tone = "info", title, className, children }: CalloutProps) {
  const { icon: Icon, rule, iconClass, title: titleClass } = TONE[tone];

  return (
    <div
      className={`flex gap-3 border-l pl-3 text-sm leading-relaxed text-muted ${rule} ${className ?? ""}`}
    >
      <Icon
        size={16}
        weight="regular"
        aria-hidden="true"
        className={`mt-0.5 shrink-0 ${iconClass}`}
      />
      <div className="min-w-0">
        {title !== undefined ? (
          <p className={`text-[13px] font-semibold ${titleClass}`}>{title}</p>
        ) : null}
        <div className={`text-[13px] ${title !== undefined ? "mt-0.5" : ""}`}>
          {children}
        </div>
      </div>
    </div>
  );
}
