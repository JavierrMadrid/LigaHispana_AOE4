/**
 * Esqueleto de carga de la pestaña de objetivos.
 *
 * La pestaña es dinámica y lee la base en cada petición, así que entre la
 * navegación y los datos hay un hueco. El marco —migas, identidad, cifras y
 * pestañas— no se repite aquí: lo reserva su propio esqueleto (ver `layout.tsx`),
 * y esto solo cubre lo que va debajo, con la misma forma plana que luego ocupa el
 * contenido: la entradilla del mejor objetivo, el índice de secciones y los
 * bloques. Así no salta el diseño al llegar los datos.
 */
export default function Loading() {
  return (
    <div className="participant-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Cargando los objetivos del participante</span>

      <span aria-hidden="true" className="participant-skeleton-bar participant-skeleton-note" />
      <span aria-hidden="true" className="participant-skeleton-index" />

      {[0, 1].map((section) => (
        <div key={section} aria-hidden="true" className="participant-skeleton-section">
          <span className="participant-skeleton-head" />
          <div className="participant-skeleton-grid">
            {[0, 1, 2].map((card) => (
              <span key={card} className="participant-skeleton-card" />
            ))}
          </div>
        </div>
      ))}

      <div aria-hidden="true" className="participant-skeleton-section">
        <span className="participant-skeleton-head" />
        <div className="participant-skeleton-grid">
          {[0, 1, 2].map((chip) => (
            <span key={chip} className="participant-skeleton-chip" />
          ))}
        </div>
      </div>
    </div>
  );
}
