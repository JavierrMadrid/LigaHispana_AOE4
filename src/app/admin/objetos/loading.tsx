/**
 * Esqueleto de carga de la operación de objetos.
 *
 * Reserva la forma real —cabecera, objetos abiertos, alta manual e historial—
 * con las mismas cajas de `surface`/`line`.
 */
export default function Loading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex animate-pulse flex-col gap-6 motion-reduce:animate-none"
    >
      <span className="sr-only">Cargando los objetos</span>

      <div aria-hidden="true" className="flex flex-col gap-2">
        <span className="h-8 w-36 rounded bg-surface-raised" />
        <span className="h-4 w-64 rounded bg-surface-raised" />
      </div>

      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <span className="h-6 w-40 rounded bg-surface-raised" />
          <span className="h-4 w-20 rounded bg-surface-raised" />
        </div>
        {[0, 1].map((card) => (
          <div
            key={card}
            className="flex flex-col gap-3 rounded-md border border-line bg-surface px-4 py-3"
          >
            <div className="flex items-center gap-2">
              <span className="h-5 w-40 rounded bg-surface-raised" />
              <span className="h-5 w-20 rounded-full bg-surface-raised" />
              <span className="h-5 w-24 rounded-full bg-surface-raised" />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[0, 1, 2].map((cell) => (
                <div key={cell} className="flex flex-col gap-1.5">
                  <span className="h-3 w-16 rounded bg-surface-raised" />
                  <span className="h-4 w-full rounded bg-surface-raised" />
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 border-t border-line pt-3">
              <span className="h-4 w-20 rounded bg-surface-raised" />
              <span className="h-4 w-32 rounded bg-surface-raised" />
              <span className="h-4 w-16 rounded bg-surface-raised" />
            </div>
          </div>
        ))}
      </div>

      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <span className="h-6 w-52 rounded bg-surface-raised" />
          <span className="h-4 w-28 rounded bg-surface-raised" />
        </div>
        <div className="rounded-md border border-line bg-surface p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <span className="h-11 w-full rounded-sm bg-surface-raised" />
            <span className="h-11 w-full rounded-sm bg-surface-raised" />
          </div>
          <span className="mt-3 block h-11 w-32 rounded-sm bg-surface-raised" />
        </div>
      </div>

      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <span className="h-6 w-28 rounded bg-surface-raised" />
          <span className="h-4 w-28 rounded bg-surface-raised" />
        </div>
        <div className="overflow-hidden rounded-md border border-line">
          <div className="h-11 border-b border-line bg-surface" />
          <div className="divide-y divide-line">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-12" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
