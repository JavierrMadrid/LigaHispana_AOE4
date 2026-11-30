"use client";

import { useActionState, useState } from "react";
import type { AdminActionResult } from "@/app/admin/actions";
import { ActionFeedbackProvider } from "@/components/action-feedback";
import { ConfirmAction } from "@/components/confirm-action";
import { EmptyState } from "@/components/empty-state";
import { SectionCard } from "@/components/admin/section";
import { TableScroller } from "@/components/admin/table";
import { StatusPill } from "@/components/admin/status-pill";
import type { AdminSummary } from "@/lib/admin-users";
import { formatAbsoluteTime } from "@/lib/format";
import { deactivateAdmin, inviteAdmin, reactivateAdmin } from "./actions";
import { StatusLine, TextField } from "./fields";

const initialState: AdminActionResult = { status: "idle", message: null };

/**
 * Gestión de las cuentas del panel.
 *
 * Tres operaciones, todas de superadministrador: invitar por correo, dar de baja
 * y reactivar. La lista llega ya resuelta del servidor; si esa lectura falló,
 * `admins` es `null` y se dice en su sitio en vez de pintar una lista vacía, que
 * se leería como "no hay ninguno".
 *
 * La baja **desactiva** —no borra— y por eso el mismo listado ofrece reactivar:
 * las dos caras del mismo estado. La explicación de qué pasa al dar de baja vive
 * en el diálogo que lo confirma, que es donde se decide, y no en la cabecera de la
 * pantalla.
 */
export function AdminsPanel({ admins }: { admins: AdminSummary[] | null }) {
  return (
    <div className="flex flex-col gap-6">
      <InviteForm />

      {admins === null ? (
        <EmptyState
          variant="flat"
          title="No se ha podido leer la lista de administradores"
          body="La base de datos no ha respondido. Vuelve a intentarlo en unos minutos."
        />
      ) : admins.length === 0 ? (
        <EmptyState
          variant="flat"
          title="Todavía no hay administradores"
          body="Invita por correo a la primera persona administradora. La cuenta de superadministración no aparece aquí: vive en la configuración del despliegue, no en esta lista."
        />
      ) : (
        <section aria-labelledby="cuentas-acceso" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2
              id="cuentas-acceso"
              className="font-sans text-[1.1875rem] font-[650] leading-[1.3] text-foreground"
            >
              Cuentas con acceso
            </h2>
            <p className="text-sm tabular-nums text-muted">
              {admins.filter((admin) => admin.active).length} de {admins.length} activas
            </p>
          </div>

          <ActionFeedbackProvider>
            <AdminsTable admins={admins} />
          </ActionFeedbackProvider>
        </section>
      )}
    </div>
  );
}

/** Invitación de un correo nuevo al panel. */
function InviteForm() {
  const [state, formAction, pending] = useActionState(inviteAdmin, initialState);
  const [email, setEmail] = useState("");

  return (
    <form action={formAction}>
      <SectionCard
        level={2}
        title="Invitar a una persona"
        footer={
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={pending}
              className="h-11 rounded-sm bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? "Invitando…" : "Invitar"}
            </button>
            <StatusLine state={state} pending={pending} />
          </div>
        }
      >
        <div className="max-w-md">
          <TextField
            name="email"
            label="Correo"
            type="email"
            placeholder="nombre@correo.com"
            value={email}
            onChange={setEmail}
            hint="Recibirá un enlace para fijar su contraseña; si ya tiene cuenta, entra con la suya."
            required
          />
        </div>
      </SectionCard>
    </form>
  );
}

/**
 * Listado de cuentas con su estado y su acción.
 *
 * En pantalla estrecha la fecha de alta cede: la tabla se desplaza en horizontal
 * como el resto de tablas del panel. Lo que no puede faltar —el correo, el
 * estado y el botón— se queda siempre; en pantalla estrecha el estado baja a la
 * celda del correo, junto a la fecha de alta, en vez de empujar el botón fuera
 * de la vista. La tabla es una superficie con filetes, no una caja dentro del
 * formulario.
 */
function AdminsTable({ admins }: { admins: AdminSummary[] }) {
  return (
    <TableScroller>
      <table className="admin-table">
        <caption className="sr-only">
          Administradores del panel: correo, estado, quién los añadió y cuándo, y
          las acciones para dar de baja o reactivar.
        </caption>
        <thead className="text-muted">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Correo
            </th>
            <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">
              Estado
            </th>
            <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">
              Alta
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Acciones
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {admins.map((admin) => (
            <tr key={admin.id}>
              <td className="px-3 py-2 align-top">
                <span className="break-all text-foreground">{admin.email}</span>
                {admin.addedByEmail !== null ? (
                  <span className="mt-0.5 block text-xs text-muted">
                    Añadido por {admin.addedByEmail}
                  </span>
                ) : null}
                <span className="mt-1 block sm:hidden">
                  <StatusPill active={admin.active}>
                    {admin.active ? "Activo" : "De baja"}
                  </StatusPill>
                </span>
                <span className="mt-0.5 block text-xs text-muted md:hidden">
                  Alta el{" "}
                  <time dateTime={admin.createdAt.toISOString()}>
                    {formatAbsoluteTime(admin.createdAt)}
                  </time>
                </span>
              </td>

              <td className="hidden px-3 py-2 align-top sm:table-cell">
                <StatusPill active={admin.active}>
                  {admin.active ? "Activo" : "De baja"}
                </StatusPill>
                {!admin.active && admin.deactivatedAt !== null ? (
                  <span className="mt-1 block text-xs text-muted">
                    de baja el{" "}
                    <time dateTime={admin.deactivatedAt.toISOString()}>
                      {formatAbsoluteTime(admin.deactivatedAt)}
                    </time>
                  </span>
                ) : null}
              </td>

              <td className="hidden whitespace-nowrap px-3 py-2 align-top text-muted md:table-cell">
                <time dateTime={admin.createdAt.toISOString()} className="tabular-nums">
                  {formatAbsoluteTime(admin.createdAt)}
                </time>
              </td>

              <td className="px-3 py-2 text-right align-top">
                {admin.active ? (
                  <ConfirmAction
                    action={deactivateAdmin}
                    fields={{ adminId: admin.id }}
                    title="Dar de baja al administrador"
                    body={
                      <>
                        Se retirará el acceso al panel a {admin.email}. La cuenta no se
                        borra: queda de baja y se puede reactivar cuando haga falta.
                      </>
                    }
                    triggerLabel="Dar de baja"
                    triggerClassName="h-11 whitespace-nowrap rounded-sm border border-loss/40 px-3 text-xs text-loss transition-colors hover:bg-loss/10"
                    confirmLabel="Dar de baja"
                    confirmPendingLabel="Aplicando…"
                    confirmClassName="bg-loss text-accent-ink hover:brightness-110"
                  />
                ) : (
                  <ConfirmAction
                    action={reactivateAdmin}
                    fields={{ adminId: admin.id }}
                    title="Reactivar al administrador"
                    body={
                      <>
                        Se devolverá el acceso al panel a {admin.email}. Podrá entrar de
                        nuevo con su cuenta de siempre.
                      </>
                    }
                    triggerLabel="Reactivar"
                    triggerClassName="h-11 whitespace-nowrap rounded-sm border border-line-strong px-3 text-xs text-foreground transition-colors hover:border-accent/60 hover:text-accent"
                    confirmLabel="Reactivar"
                    confirmPendingLabel="Aplicando…"
                    confirmClassName="bg-accent text-accent-ink hover:bg-accent-strong"
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroller>
  );
}
