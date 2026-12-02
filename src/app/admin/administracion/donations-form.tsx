"use client";

import { useActionState, useState } from "react";
import type { MatcherinoDonations } from "@/lib/public";
import { setMatcherinoDonations, type AdminActionResult } from "@/app/admin/actions";
import { SectionCard } from "@/components/admin/section";
import { StatusPill } from "@/components/admin/status-pill";
import { StatusLine, TextField } from "./fields";
import { SwitchField } from "./switch-field";

const initialState: AdminActionResult = { status: "idle", message: null };

/**
 * Control de la campaña de donaciones del torneo.
 *
 * Es la cara visible de `Setting["donations.matcherino"]`: el mismo par
 * (activación + URL) que lee el layout público para pintar el banner. Aquí no
 * decide nada; solo publica el estado y ofrece el cambio, como `RegistrationSwitch`
 * con el plazo de inscripción. Vive en la subpestaña **Donaciones** de
 * Administración.
 *
 * ## El formulario es una foto completa
 *
 * Manda **siempre** los dos campos, también el apagado: `enabled` va en el campo
 * oculto de `SwitchField`, porque el contrato de `setMatcherinoDonations` lee
 * `"true"`/`"false"` y un campo ausente cuenta como apagado —el estado seguro—.
 * El interruptor visible solo mueve el estado del cliente.
 *
 * ## Por qué el interruptor y la URL son controlados
 *
 * Porque un envío con error no debe borrar lo escrito: el mensaje del servidor
 * ("esa dirección no vale") se lee junto al valor que hay que corregir, no sobre un
 * campo vacío. El estado del cliente arranca con lo que trae el servidor y no se
 * sincroniza sola tras un acierto (React conserva la instancia), pero tras un
 * acierto lo que se ve ya coincide con lo guardado.
 *
 * El resultado lo pinta `StatusLine`, que siempre está en el DOM: si apareciera y
 * desapareciera, un lector de pantalla no anunciaría el cambio. El color distingue
 * el fallo (`--loss`) del acierto (`--muted`): el oro es para liga y estructura, no
 * para confirmaciones.
 */
export function DonationsForm({ donations }: { donations: MatcherinoDonations }) {
  const [state, formAction, pending] = useActionState(setMatcherinoDonations, initialState);
  const [enabled, setEnabled] = useState(donations.enabled);
  const [url, setUrl] = useState(donations.url);

  return (
    <form action={formAction}>
      <SectionCard
        level={2}
        title="Banner de donaciones"
        actions={<StatusPill active={enabled}>{enabled ? "Publicado" : "Oculto"}</StatusPill>}
        footer={
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={pending}
              className="h-11 rounded-sm bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? "Guardando…" : "Guardar"}
            </button>
            <StatusLine state={state} pending={pending} />
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <SwitchField
            name="enabled"
            label="Publicar el banner en la web"
            hint={
              enabled
                ? "Se muestra en la parte superior de todas las páginas públicas."
                : "No se muestra en ninguna página pública."
            }
            checked={enabled}
            onChange={setEnabled}
          />

          <div className="border-t border-line pt-4">
            <TextField
              name="url"
              label="Dirección de la campaña"
              type="url"
              value={url}
              onChange={setUrl}
              placeholder="https://matcherino.com/..."
              hint="Empieza por http:// o https://; se guarda aunque el banner esté oculto."
            />
          </div>
        </div>
      </SectionCard>
    </form>
  );
}
