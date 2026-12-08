"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * El selector local de los dos historiales públicos.
 *
 * `/historial` (puntos) y `/objetos` (objetos) son los dos feeds hermanos del
 * torneo. Se cambia de uno a otro con esta barra, que vive solo en `/historial`:
 * `/objetos` ya tiene su propia entrada —la sexta— en la navegación principal.
 *
 * Cada opción es un enlace de ruta, no estado local: se puede recargar, compartir
 * y alcanzar con el teclado, y el navegador anuncia la activa con `aria-current`.
 * La coincidencia es exacta porque ninguna de las dos rutas tiene subrutas.
 *
 * Los filtros viajan con el cambio de pestaña: las dos rutas usan los mismos
 * parámetros (`jugador`, `from`, `to`, `pageSize`), así que cambiar de feed no
 * obliga a volver a escribirlos. `page` se queda fuera a propósito: la página 5 de
 * un feed no significa lo mismo en el otro.
 *
 * El cromo es el carril de la casa —el rótulo encima y el filete—, el mismo que
 * usaban los dos historiales antes de que `/objetos` se quedara sin selector.
 */
const TABS: readonly { href: string; label: string }[] = [
  { href: "/historial", label: "Puntos" },
  { href: "/objetos", label: "Objetos" },
];

/** Los filtros que se conservan al cambiar de pestaña, en el orden de la barra. */
const CARRIED_PARAMS = ["jugador", "from", "to", "pageSize"] as const;

export function HistoryTabs() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const carried = new URLSearchParams();

  for (const key of CARRIED_PARAMS) {
    const value = searchParams.get(key);

    if (value !== null && value !== "") {
      carried.set(key, value);
    }
  }

  const carriedQuery = carried.toString();
  const tabs = TABS.map((tab) => ({
    ...tab,
    active: pathname === tab.href,
    href: carriedQuery === "" ? tab.href : `${tab.href}?${carriedQuery}`,
  }));

  return (
    <div className="objects-tabs">
      <span className="objects-tabs-label">Historial</span>
      <nav aria-label="Vistas del historial">
        <ul>
          {tabs.map((tab) => (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={tab.active ? "page" : undefined}
              >
                {tab.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
