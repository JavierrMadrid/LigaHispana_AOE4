/**
 * Dato de una ficha: la cifra tabular y su rótulo debajo.
 *
 * Lo montan la cabecera del participante y el resumen de objetivos de su ficha
 * —dos bloques de la misma pantalla—, así que vive una sola vez.
 *
 * La cifra va en Inter, como el resto de números de la casa, y sin placa: la
 * separación y el filete del bloque la declaran, no una caja. El oro se reserva
 * a la cifra que titula el bloque.
 *
 * El marcado va en el orden que pide una lista de descripción (`dt` y después
 * `dd`) y la cifra sube con `flex-col-reverse`: el vuelco es visual, no del
 * documento, así que un lector de pantalla lee "Puntos de objetivos: 42" en vez
 * de una cifra suelta antes de saber de qué es.
 */
export function StatFigure({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  /** El oro para la cifra que es el titular del bloque; neutro en el resto. */
  accent?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-xs leading-snug text-muted">{label}</dt>
      <dd
        className={`text-[22px] font-semibold leading-none tracking-[-0.01em] tabular-nums ${
          accent ? "text-accent" : "text-foreground"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
