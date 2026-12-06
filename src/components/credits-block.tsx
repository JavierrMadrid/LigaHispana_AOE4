import { CREDITS } from "@/components/credits";

/**
 * Créditos en bloques: rótulo pequeño en mayúsculas y, debajo, los nombres.
 *
 * Una sola columna de tres filas, pensada para colgar bajo la marca del pie. El
 * rótulo toma el oro de la casa —el mismo tratamiento de las entradillas del
 * sitio— y los nombres van en marfil. Sin filetes propios: cada grupo se separa
 * del siguiente por el aire, no por una línea.
 */
export function CreditsBlock({ className }: { className?: string }) {
  return (
    <dl className={`grid gap-y-6 ${className ?? ""}`}>
      {CREDITS.map((group) => (
        <div key={group.label} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">
            {group.label}
          </dt>
          <dd className="mt-1.5 text-[13px] font-medium leading-snug text-pretty text-foreground">
            {group.names}
          </dd>
        </div>
      ))}
    </dl>
  );
}
