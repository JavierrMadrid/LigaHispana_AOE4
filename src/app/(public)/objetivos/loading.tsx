export default function Loading() {
  return (
    <div className="catalog-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Cargando los objetivos</span>
      <div aria-hidden="true" className="catalog-skeleton-intro">
        <span className="catalog-skeleton-title" />
        <span className="catalog-skeleton-lead" />
      </div>
      <div aria-hidden="true" className="catalog-skeleton-layout">
        <div className="catalog-skeleton-index">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <span key={index} />
          ))}
        </div>
        <div>
          <div className="catalog-skeleton-toolbar" />
          <div className="catalog-grid">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div key={index} className="catalog-skeleton-card" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
