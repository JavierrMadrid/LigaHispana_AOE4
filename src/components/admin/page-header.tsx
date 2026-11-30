import type { ReactNode } from "react";

type AdminPageHeaderProps = {
  title: string;
  /** Una frase: qué se configura aquí. No repite lo que ya dice el titular. */
  description?: ReactNode;
  /** `1` en una pestaña del panel; `2` bajo el `h1` de Administración. */
  level?: 1 | 2;
  /** Acciones de la pantalla, alineadas con el titular. */
  actions?: ReactNode;
};

/**
 * Cabecera de una pantalla del panel.
 *
 * Titular y frase van siempre con la misma escala y la misma separación: 30px
 * Geist 650 para la página y 19px para una sección, con la frase a 15px y 68
 * caracteres. Antes cada pestaña los escribía a mano y el panel acabó con dos
 * tamaños de titular y cinco anchos de párrafo para lo mismo.
 */
export function AdminPageHeader({
  title,
  description,
  level = 1,
  actions,
}: AdminPageHeaderProps) {
  const Heading = level === 1 ? "h1" : "h2";

  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <Heading
          className={
            level === 1
              ? "font-sans text-[1.875rem] font-[650] leading-[1.15] tracking-[-0.015em] text-balance text-foreground"
              : "font-sans text-[1.1875rem] font-[650] leading-[1.3] text-foreground"
          }
        >
          {title}
        </Heading>
        {description !== undefined ? (
          <p
            className={
              level === 1
                ? "mt-2 max-w-[68ch] text-[15px] leading-[1.65] text-muted"
                : "mt-1 max-w-[68ch] text-sm leading-relaxed text-muted"
            }
          >
            {description}
          </p>
        ) : null}
      </div>

      {actions !== undefined ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 self-start">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
