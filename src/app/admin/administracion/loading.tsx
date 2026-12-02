/**
 * Esqueleto de carga de la sección de administración.
 *
 * Es uno solo para todas las subpestañas: el titular de la sección y la
 * navegación ya los pinta el layout —que no se suspende—, así que aquí solo se
 * reserva el cuerpo de la pantalla: bloques de formulario, con las mismas cajas
 * de `surface`/`line`, para que el contenido no salte al llegar los datos.
 */
export default function Loading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex animate-pulse flex-col gap-6 motion-reduce:animate-none"
    >
      <span className="sr-only">Cargando la administración</span>

      {[0, 1].map((block) => (
        <div key={block} aria-hidden="true" className="flex flex-col gap-3">
          <span className="h-16 rounded-md border border-line bg-surface" />
          <span className="h-16 rounded-md border border-line bg-surface" />
        </div>
      ))}
    </div>
  );
}
