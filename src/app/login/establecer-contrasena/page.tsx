import type { Metadata } from "next";
import Image from "next/image";
import { AccessPanel, AccessShell } from "@/components/access-shell";
import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = {
  // `absolute` evita que la plantilla del layout raíz ("%s · Liga Hispana AoE4")
  // se aplique dos veces.
  title: { absolute: "Establecer contraseña · Liga Hispana AoE4" },
};

/**
 * Página de alta de contraseña, la que sigue a `/auth/confirm` tras verificar
 * el enlace de invitación.
 *
 * No comprueba la sesión ni redirige: quien llega aquí viene con sesión recién
 * emitida por el enlace, así que expulsarlo a `/admin` sería justo lo contrario
 * de lo que pide. Si no hay sesión, la propia acción devuelve al login.
 */
export default function SetPasswordPage() {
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
        <h1>Establece tu contraseña</h1>
        <p className="access-lead">
          Último paso tras aceptar la invitación: eliges la contraseña con la que
          entrarás al panel.
        </p>

        <SetPasswordForm />
      </AccessPanel>
    </AccessShell>
  );
}
