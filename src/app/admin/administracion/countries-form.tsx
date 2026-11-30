"use client";

import { useActionState, useEffect, useState } from "react";
import type { AdminActionResult } from "@/app/admin/actions";
import { SectionCard } from "@/components/admin/section";
import { saveCountries } from "./actions";
import { StatusLine } from "./fields";

const initialState: AdminActionResult = { status: "idle", message: null };

type CountriesFormProps = {
  /** El catálogo completo del torneo; la lista no se puede ampliar sin tocar código. */
  catalog: string[];
  /** Los países admitidos ahora mismo. */
  selected: string[];
};

/**
 * Países admitidos en la inscripción.
 *
 * Las casillas son el catálogo entero y lo que se publica es lo que quede
 * marcado. Al guardar, la acción lo devuelve **en el orden del catálogo**, no en
 * el de las casillas, así que el orden con el que se enseña la lista en la
 * inscripción no depende de cómo se haya pulsado aquí.
 *
 * El catálogo no se puede ampliar desde esta pantalla: cada país necesita su
 * código ISO de AoE4World para poder resolver el de un perfil, y eso vive en el
 * código. La tarjeta lo dice para que nadie busque un "añadir país" que no existe.
 *
 * Las casillas son **controladas**: lo que se marca vive en el estado, no en el DOM. Y
 * por eso hace falta el efecto de abajo, que vuelve a adoptar la lista del servidor
 * cuando este contesta a un guardado.
 */
export function CountriesForm({ catalog, selected }: CountriesFormProps) {
  const [state, formAction, pending] = useActionState(saveCountries, initialState);
  const [countries, setCountries] = useState<string[]>(selected);

  // React resetea los campos cuando una Server Action termina: las casillas vuelven al
  // valor con el que se montaron y, como el estado del cliente no cambia, ningún render
  // las devuelve a su sitio —hasta recargar se ve la lista anterior a lo que se acaba
  // de guardar—. Adoptar lo que manda el servidor es ese render: el estado no deriva de
  // otro estado, es el mismo dato del servidor, y por eso se silencia la regla.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reaplica al DOM la lista que el servidor acaba de guardar
    setCountries(selected);
  }, [selected]);

  function toggle(country: string) {
    setCountries((current) =>
      current.includes(country)
        ? current.filter((item) => item !== country)
        : [...current, country],
    );
  }

  return (
    <form action={formAction}>
      <SectionCard
        level={2}
        title="Países admitidos"
        description="Solo se puede elegir un país de esta lista; deja al menos uno marcado."
        footer={
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={pending}
              className="h-11 rounded-sm bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? "Guardando…" : "Guardar los países"}
            </button>
            <StatusLine state={state} pending={pending} />
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
          {catalog.map((country) => (
            <label key={country} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="countries"
                value={country}
                checked={countries.includes(country)}
                onChange={() => toggle(country)}
                className="size-4 shrink-0 rounded border-line bg-background accent-accent"
              />
              <span className="text-foreground">{country}</span>
            </label>
          ))}
        </div>
      </SectionCard>
    </form>
  );
}
