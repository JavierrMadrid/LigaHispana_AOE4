export default function Loading() {
  return (
    <div className="matches-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Cargando las partidas en juego</span>
      <div aria-hidden="true" className="matches-skeleton-intro">
        <span className="matches-skeleton-title" />
        <span className="matches-skeleton-lead" />
      </div>
      <div aria-hidden="true" className="matches-layout">
        <aside className="matches-context">
          <div className="matches-skeleton-band" />
        </aside>
        <div>
          <div className="matches-skeleton-band" />
          <div className="matches-grid">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="matches-skeleton-card" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
