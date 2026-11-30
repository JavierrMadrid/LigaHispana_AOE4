/**
 * Esqueleto de carga de la pestaña de historial.
 *
 * El feed se relee de la base en cada petición, así que entre la navegación y los
 * datos hay un hueco. El marco —migas, identidad, cifras y pestañas— lo reserva su
 * propio esqueleto (ver `layout.tsx`); esto reserva lo que va debajo: la
 * entradilla, la barra de fechas, la lista y la paginación, con la forma real para
 * que el feed no salte al llegar los datos.
 */
export default function Loading() {
  return (
    <div className="participant-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Cargando el historial de puntos del participante</span>

      <span aria-hidden="true" className="participant-skeleton-bar participant-skeleton-note" />

      <div aria-hidden="true" className="participant-skeleton-toolbar" />

      <div aria-hidden="true" className="participant-skeleton-feed">
        {[0, 1, 2, 3, 4, 5, 6].map((row) => (
          <div key={row} className="participant-skeleton-row" />
        ))}
      </div>

      <div aria-hidden="true" className="participant-skeleton-footer">
        <span />
        <span />
      </div>
    </div>
  );
}
