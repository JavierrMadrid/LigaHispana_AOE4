import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { logout } from "@/app/login/actions";
import { AccessPanel, AccessShell } from "@/components/access-shell";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: { absolute: "Sin acceso · Liga Hispana AoE4" },
};

/**
 * A dónde va quien tiene sesión pero no acceso al panel.
 *
 * Existe porque `/admin` ya no basta con estar autenticado: `requireAdmin()` exige
 * además una fila activa de `Admin` (o ser el superadministrador). Un usuario sin
 * acceso **no** puede ir a `/login` —el Proxy lo devolvería a `/admin` porque sigue
 * teniendo sesión— así que esta página es su destino, y por eso está fuera del
 * `matcher` del Proxy y no llama a `requireAdmin()`.
 *
 * Comparte el lenguaje del acceso —la misma tarjeta del login, con el emblema, el
 * mismo tamaño y los mismos controles— porque es la otra cara del mismo momento:
 * quien llega aquí acaba de intentar entrar. Explica la situación, enseña con qué
 * cuenta se ha entrado y ofrece las dos salidas que tienen sentido: cerrar sesión
 * para probar con otra cuenta, o volver a la web.
 */
export default async function SinAccesoPage() {
  const user = await getCurrentUser();

  return (
    <AccessShell>
      <AccessPanel>
        <Image
          src="/imagenes/marca/emblema-256.png"
          alt="Emblema de la Liga Hispana de Age of Empires IV"
          width={56}
          height={56}
          className="access-emblem"
        />

        <h1>Sin acceso al panel</h1>

        <div>
          <p className="access-lead">
            Has iniciado sesión, pero esta cuenta no tiene permiso para el panel de
            administración. Pide a la organización que te añada.
          </p>

          {user?.email ? (
            <p className="access-lead">
              Has entrado como{" "}
              <span className="break-all text-foreground">{user.email}</span>.
            </p>
          ) : null}
        </div>

        <div className="access-actions">
          <form action={logout}>
            <button type="submit" className="w-full">
              Cerrar sesión
            </button>
          </form>

          <Link href="/" className="access-secondary">
            Volver a la web
          </Link>
        </div>
      </AccessPanel>
    </AccessShell>
  );
}
