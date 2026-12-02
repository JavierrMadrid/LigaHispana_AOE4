/**
 * Esqueleto de carga del historial de puntos.
 *
 * La página es `force-dynamic` y relee la base en cada petición, así que entre la
 * navegación y los datos hay un hueco. Se reserva la forma real —introducción,
 * carril con el selector, barra de filtros, lista de ganancias y paginación— con
 * las mismas cajas de `surface`/`line`, para que el feed no salte al llegar los
 * datos.
 */
export default function Loading() {
  return (
    <div className="history-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Cargando el historial de puntos</span>

      <div aria-hidden="true" className="history-skeleton-intro">
        <span className="history-skeleton-title" />
        <span className="history-skeleton-lead" />
        <span className="history-skeleton-lead" />
      </div>

      <div aria-hidden="true" className="history-skeleton-layout">
        <div className="history-skeleton-context">
          <span className="history-skeleton-tabs" />
          <span className="history-skeleton-guide" />
        </div>

        <div className="history-skeleton-main">
          <div className="history-skeleton-toolbar" />

          <div className="history-skeleton-list">
            {[0, 1, 2, 3, 4, 5, 6].map((row) => (
              <div key={row} className="history-skeleton-row" />
            ))}
          </div>

          <div className="history-skeleton-footer">
            <span />
            <span />
          </div>
        </div>
      </div>
    </div>
  );
}
