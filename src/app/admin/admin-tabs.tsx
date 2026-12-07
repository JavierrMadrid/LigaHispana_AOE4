"use client";

import { Fragment } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

type AdminTab = {
  href: string;
  label: string;
  /** /admin es la pestaña raíz: solo coincide por igualdad exacta. */
  exact?: boolean;
};

const TABS: readonly AdminTab[] = [
  { href: "/admin", label: "Participantes", exact: true },
  { href: "/admin/historial", label: "Historial de puntos" },
  { href: "/admin/directos", label: "Directos" },
  { href: "/admin/alertas", label: "Alertas" },
  { href: "/admin/actuaciones", label: "Actuaciones" },
  { href: "/admin/objetos", label: "Objetos" },
  { href: "/admin/acciones", label: "Historial de acciones" },
];

/**
 * Pestaña de administración, reservada al superadministrador.
 *
 * Va aparte de TABS porque su visibilidad no es fija: un admin regular no la
 * ve —no puede entrar— y el servidor decide eso, no la ruta activa.
 */
const ADMINISTRATION_TAB: AdminTab = {
  href: "/admin/administracion",
  label: "Administración",
};

/**
 * La redacción de noticias (issue 229), también solo para el superadministrador: la
 * acción que guarda llama a requireSuperadmin(), así que la pestaña no se ofrece a
 * quien no puede usarla.
 */
const NEWS_TAB: AdminTab = { href: "/admin/noticias", label: "Noticias" };

function isActive(tab: AdminTab, pathname: string): boolean {
  return tab.exact === true ? pathname === tab.href : pathname.startsWith(tab.href);
}

/**
 * Navegación de las secciones del panel.
 *
 * Es cliente porque leer la ruta activa necesita usePathname; el resto del
 * layout sigue en servidor. /admin es una pestaña más (Participantes), así que
 * su coincidencia es exacta.
 *
 * Desde lg es una fila de pestañas sobre el filete de la cabecera; por debajo,
 * donde siete rótulos no caben sin cortarse, se pliega en el desplegable nativo
 * de details que ya usa el documento informativo. El resumen nombra la sección
 * actual, así que saber dónde estás no depende de abrirlo, y funciona con
 * teclado sin JavaScript propio.
 *
 * La administración se separa con un filete del resto de pestañas porque no es
 * una pantalla más del día a día: es la configuración del torneo, y solo la ve el
 * superadministrador. La activa se marca con el filete de oro y el color del
 * texto; el fondo tenue que llevaba antes competía con las tarjetas.
 */
export function AdminTabs({ showAdministration }: { showAdministration: boolean }) {
  const pathname = usePathname();
  const tabs = showAdministration ? [...TABS, NEWS_TAB, ADMINISTRATION_TAB] : TABS;
  const separatorAt = tabs.length - 2;
  const current = tabs.find((tab) => isActive(tab, pathname)) ?? tabs[0];

  return (
    <>
      <nav aria-label="Secciones del panel" className="hidden lg:block">
        <ul className="flex items-center gap-0.5 xl:gap-1">
          {tabs.map((tab, index) => {
            const active = isActive(tab, pathname);
            const separated = showAdministration && index === separatorAt;

            return (
              <Fragment key={tab.href}>
                {separated ? (
                  <li
                    aria-hidden="true"
                    className="mx-2 h-5 w-px shrink-0 bg-line"
                  />
                ) : null}
                <li>
                  <Link
                    href={tab.href}
                    aria-current={active ? "page" : undefined}
                    className={`-mb-px block whitespace-nowrap border-b-2 px-2 py-2.5 text-sm transition-colors xl:px-3 ${
                      active
                        ? "border-accent font-semibold text-accent"
                        : "border-transparent text-muted hover:border-line-strong hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </Link>
                </li>
              </Fragment>
            );
          })}
        </ul>
      </nav>

      <nav aria-label="Secciones del panel" className="lg:hidden">
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 border-t border-line py-2.5 text-sm [&::-webkit-details-marker]:hidden">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted">Sección</span>{" "}
              <span className="truncate font-medium text-foreground">
                {current.label}
              </span>
            </span>
            <svg
              viewBox="0 0 12 12"
              aria-hidden="true"
              className="size-3 shrink-0 text-muted transition-transform motion-reduce:transition-none group-open:rotate-180"
            >
              <path
                d="M2.5 4.5 6 8l3.5-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </summary>
          <ul className="flex flex-col border-t border-line py-1">
            {tabs.map((tab) => {
              const active = isActive(tab, pathname);

              return (
                <li key={tab.href}>
                  <Link
                    href={tab.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 items-center border-l-2 px-3 text-sm transition-colors ${
                      active
                        ? "border-accent font-medium text-accent"
                        : "border-transparent text-muted hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </details>
      </nav>
    </>
  );
}
