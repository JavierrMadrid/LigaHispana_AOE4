"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type AdministrationTab = {
  href: string;
  label: string;
  /** `/admin/administracion` es la subpestaña raíz: solo coincide por igualdad exacta. */
  exact?: boolean;
};

type AdministrationGroup = {
  label: string;
  tabs: readonly AdministrationTab[];
};

/**
 * Las subpestañas, agrupadas por lo que se configura en cada una.
 *
 * El orden de los grupos va de lo que se toca antes a lo que se toca después:
 * la edición y sus plazos, quién participa, lo que se publica y, al final, quién
 * entra al panel. Antes eran ocho píldoras en fila, sin más orden que el de
 * llegada, y no decían a qué grupo pertenecía cada pantalla.
 */
const GROUPS: readonly AdministrationGroup[] = [
  {
    label: "Torneo",
    tabs: [
      { href: "/admin/administracion/edicion", label: "Edición" },
      { href: "/admin/administracion/fechas", label: "Fechas" },
      { href: "/admin/administracion/puntuacion", label: "Puntuación" },
      { href: "/admin/administracion/eventos", label: "Eventos" },
    ],
  },
  {
    label: "Participación",
    tabs: [{ href: "/admin/administracion/inscripciones", label: "Inscripciones" }],
  },
  {
    label: "Comunicación",
    tabs: [
      { href: "/admin/administracion/donaciones", label: "Donaciones" },
      { href: "/admin/administracion/avisos", label: "Avisos" },
    ],
  },
  {
    label: "Acceso",
    tabs: [{ href: "/admin/administracion", label: "Administradores", exact: true }],
  },
];

const TABS = GROUPS.flatMap((group) => group.tabs);

function isActive(tab: AdministrationTab, pathname: string): boolean {
  return tab.exact === true ? pathname === tab.href : pathname.startsWith(tab.href);
}

/** Una opción del submenú, con el filete de oro cuando es la pantalla actual. */
function TabLink({
  tab,
  pathname,
}: {
  tab: AdministrationTab;
  pathname: string;
}) {
  const active = isActive(tab, pathname);

  return (
    <Link
      href={tab.href}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-11 items-center border-l-2 pl-2.5 text-sm transition-colors ${
        active
          ? "border-accent font-medium text-accent"
          : "border-transparent text-muted hover:border-line-strong hover:text-foreground"
      }`}
    >
      {tab.label}
    </Link>
  );
}

/**
 * Navegación de las subpestañas de Administración.
 *
 * Es **subordinada** a la barra de pestañas del panel: donde esa usa un
 * subrayado pegado al filete de la cabecera, esta es una columna con el grupo
 * rotulado encima de sus opciones. La activa se marca con el oro de la casa, el
 * mismo con el que la barra dice en qué pestaña estás.
 *
 * A partir de `lg` es una columna fija que acompaña a la página. En móvil no
 * cabe —ocho opciones a 320 px partirían el layout o pedirían desplazamiento
 * horizontal—, así que se pliega en el desplegable nativo de `details` que ya
 * usa la navegación de secciones: el resumen nombra el grupo y la pantalla
 * actual, así que saber dónde estás no depende de abrirlo, y se abre con
 * teclado y con toque sin JavaScript propio.
 */
export function AdministrationTabs() {
  const pathname = usePathname();

  const active = TABS.find((tab) => isActive(tab, pathname));
  const activeGroup = GROUPS.find((group) => group.tabs.some((tab) => tab === active));

  return (
    <nav
      aria-label="Subsecciones de administración"
      className="lg:sticky lg:top-6 lg:self-start"
    >
      <details className="group lg:hidden">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 border-y border-line py-2.5 [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-xs text-muted">
              {activeGroup?.label ?? "Sección"}
            </span>{" "}
            <span className="min-w-0 font-medium text-foreground">
              {active?.label ?? "Administración"}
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

        <div className="border-b border-line py-3">
          <ul className="flex flex-col gap-4">
            {GROUPS.map((group) => (
              <li key={group.label}>
                <p className="px-2 text-xs text-muted">{group.label}</p>

                <ul className="mt-1 flex flex-col gap-0.5">
                  {group.tabs.map((tab) => (
                    <li key={tab.href}>
                      <TabLink tab={tab} pathname={pathname} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      </details>

      <ul className="hidden flex-col gap-6 lg:flex">
        {GROUPS.map((group) => (
          <li key={group.label}>
            <p className="px-2 text-xs text-muted">{group.label}</p>

            <ul className="mt-1.5 flex flex-col gap-0.5">
              {group.tabs.map((tab) => (
                <li key={tab.href}>
                  <TabLink tab={tab} pathname={pathname} />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}
