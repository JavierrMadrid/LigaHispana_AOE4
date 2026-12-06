"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Superficie de tabla del panel.
 *
 * Una sola: filete superior e inferior, cabecera pegada al techo del contenedor
 * cuando hay desplazamiento vertical y degradados en los bordes cuando la tabla
 * no cabe a lo ancho. El aviso de deslizar solo aparece si de verdad hay algo
 * fuera de la vista: una tabla que cabe no anuncia un gesto que no hace nada.
 *
 * Los degradados usan el color de fondo de la casa, así que no son una capa
 * decorativa encima de la tabla: son el borde de la superficie.
 */
export function TableScroller({
  children,
  frame = true,
}: {
  children: ReactNode;
  /** `false` cuando la tabla ya vive dentro de una tarjeta que pone el marco. */
  frame?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState({ scrollable: false, atStart: true, atEnd: true });

  useEffect(() => {
    const element = ref.current;

    if (element === null) {
      return;
    }

    function update() {
      if (element === null) {
        return;
      }

      const max = element.scrollWidth - element.clientWidth;
      setHint({
        scrollable: max > 1,
        atStart: element.scrollLeft <= 1,
        atEnd: element.scrollLeft >= max - 1,
      });
    }

    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);

    return () => {
      element.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);

  return (
    <div>
      <div className={`relative ${frame ? "border-y border-line" : ""}`}>
        <div
          ref={ref}
          className="overflow-x-auto overscroll-x-contain lg:max-h-[70vh] lg:overflow-y-auto"
        >
          {children}
        </div>
        {hint.scrollable && !hint.atStart ? (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r to-transparent lg:hidden ${frame ? "from-background" : "from-surface"}`}
          />
        ) : null}
        {hint.scrollable && !hint.atEnd ? (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l to-transparent lg:hidden ${frame ? "from-background" : "from-surface"}`}
          />
        ) : null}
      </div>
      {hint.scrollable ? (
        <p className={`mt-2 text-xs text-muted lg:hidden ${frame ? "" : "px-3 pb-2"}`}>
          Desliza la tabla para ver todas las columnas.
        </p>
      ) : null}
    </div>
  );
}
