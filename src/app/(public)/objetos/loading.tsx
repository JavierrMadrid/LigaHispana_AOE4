export default function Loading() {
  return (
    <div className="objects-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Cargando los objetos</span>

      <div aria-hidden="true" className="objects-skeleton-intro">
        <span className="objects-skeleton-title" />
        <span className="objects-skeleton-lead" />
      </div>

      <div aria-hidden="true" className="objects-skeleton-layout">
        <div className="objects-skeleton-context">
          <span className="objects-skeleton-help" />
          <span className="objects-skeleton-tabs" />
          <span className="objects-skeleton-legend" />
        </div>

        <div className="objects-skeleton-main">
          <div className="objects-skeleton-toolbar" />

          <div className="objects-skeleton-list">
            {[0, 1, 2, 3, 4, 5, 6].map((row) => (
              <div key={row} className="objects-skeleton-row" />
            ))}
          </div>

          <div className="objects-skeleton-footer">
            <span />
            <span />
          </div>
        </div>
      </div>
    </div>
  );
}
