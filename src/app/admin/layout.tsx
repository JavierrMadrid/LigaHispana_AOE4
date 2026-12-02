import Image from "next/image";
import Link from "next/link";
import { AdminTabs } from "@/app/admin/admin-tabs";
import { getAdminAccess, requireAdmin } from "@/lib/auth";
import { logout } from "@/app/login/actions";
import "./admin.css";

export default async function AdminLayout({
  children,
}: LayoutProps<"/admin">) {
  const user = await requireAdmin();
  // El acceso ya está resuelto y memoizado por requireAdmin(); aquí solo se lee
  // para decidir si la pestaña de administración se pinta.
  const access = await getAdminAccess();

  return (
    <div className="admin-shell">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-30 focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink"
      >
        Saltar al contenido
      </a>

      {/* Una sola fila: marca, correo y salida. En móvil el correo baja a una
          línea de 11px dentro del propio bloque de marca, así que la cabecera
          sigue midiendo una fila y la navegación no se corta. */}
      <header className="relative border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-[100rem] items-center gap-4 px-4 py-2.5 md:py-3">
          <Link
            href="/admin"
            className="inline-flex min-w-0 items-center gap-2.5 transition-colors hover:text-accent-strong"
          >
            {/* El emblema es decorativo: el nombre accesible del enlace lo da el
                wordmark, que ya está a la vista. */}
            <Image
              src="/imagenes/marca/emblema-256.png"
              alt=""
              width={40}
              height={40}
              className="size-8 shrink-0"
            />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate font-display text-[15px] font-semibold">
                Liga Hispana · Admin
              </span>
              <span
                className="truncate text-[11px] text-muted md:hidden"
                title={user.email}
              >
                {user.email}
              </span>
            </span>
          </Link>

          <div className="ml-auto flex min-w-0 items-center gap-3 text-sm text-muted">
            {/* El correo puede ser largo y no tiene por qué partirse: en móvil no
                se repite aquí (ya va bajo la marca) y en escritorio se recorta y
                se lee entero en el atributo de título. */}
            <span
              className="hidden max-w-[16rem] truncate md:inline"
              title={user.email}
            >
              {user.email}
            </span>
            <form action={logout}>
              <button
                type="submit"
                className="h-11 rounded-sm border border-line px-3 transition-colors hover:border-line-strong hover:text-foreground"
              >
                Salir
              </button>
            </form>
          </div>
        </div>

        {/* Las secciones van en su propia fila: con los nombres completos no
            caben junto a la marca y el cierre de sesión. La de administración
            solo aparece para el superadministrador. */}
        <div className="mx-auto w-full max-w-[100rem] px-4">
          <AdminTabs showAdministration={access === "superadmin"} />
        </div>
      </header>

      {/* Cabecera y contenido comparten el mismo ancho máximo para caer en el
          mismo eje. El tope lo marca el listado de participantes: tiene nueve
          columnas y con un ancho menor se salía del contenedor. En pantallas
          estrechas manda el desplazamiento horizontal del propio table, y este
          relleno inferior deja libre la esquina que ocupa BackToTop. */}
      <main
        id="contenido"
        className="mx-auto w-full max-w-[100rem] flex-1 px-4 pt-6 pb-20 md:pt-8"
      >
        {children}
      </main>
    </div>
  );
}
