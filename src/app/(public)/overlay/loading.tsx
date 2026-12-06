/**
 * Esqueleto del configurador del overlay.
 *
 * Reserva la composición real —introducción, carril de participantes, lienzo
 * 16:9 con su URL de pruebas y la banda de ajustes— con las mismas cajas de
 * `surface`/`line`, para que la pantalla no salte al llegar la clasificación.
 */
export default function Loading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex animate-pulse flex-col motion-reduce:animate-none"
    >
      <span className="sr-only">Cargando el configurador del overlay</span>

      <div aria-hidden="true">
        <div className="mb-7 grid max-w-[520px] gap-3">
          <span className="h-9 w-40 rounded bg-surface-raised" />
          <span className="h-3.5 w-full rounded bg-surface-raised" />
          <span className="h-3.5 w-3/4 rounded bg-surface-raised" />
        </div>

        <div className="grid items-start gap-6 min-[1100px]:grid-cols-[272px_minmax(0,1fr)] min-[1100px]:gap-7">
          <div className="flex flex-col gap-3 border-b border-line pb-5 min-[1100px]:border-b-0 min-[1100px]:border-r min-[1100px]:pb-0 min-[1100px]:pr-7">
            <div className="flex items-baseline justify-between gap-3">
              <span className="h-4 w-28 rounded bg-surface-raised" />
              <span className="h-3 w-16 rounded bg-surface-raised" />
            </div>
            <span className="h-10 rounded bg-surface-raised" />
            <span className="h-11 rounded bg-surface-raised" />
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <span key={row} className="h-11 rounded bg-surface-raised" />
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <span className="h-4 w-24 rounded bg-surface-raised" />
            <span className="aspect-video w-full rounded-md border border-line bg-surface-raised" />
            <span className="h-11 rounded bg-surface-raised" />
            <span className="h-28 rounded bg-surface-raised" />
          </div>
        </div>

        <div className="mt-10 h-44 border-y border-line" />
      </div>
    </div>
  );
}
