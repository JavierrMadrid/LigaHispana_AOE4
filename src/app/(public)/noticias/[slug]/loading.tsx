/**
 * Esqueleto de una noticia.
 *
 * Misma forma que el artículo —vuelta a Noticias, fecha, titular, entradilla,
 * rail con el archivo y cuerpo— con la caja de la casa, para que la lectura no
 * dé un salto al llegar el texto.
 */
export default function Loading() {
  return (
    <div
      className="league-doc news-skeleton news-skeleton-article"
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">Cargando la noticia</span>

      <span aria-hidden="true" className="news-skeleton-back" />

      <div aria-hidden="true" className="news-skeleton-head league-page-intro">
        <span className="news-skeleton-date" />
        <span className="news-skeleton-title" />
        <span className="news-skeleton-line" />
      </div>

      <div className="league-doc-body">
        <div aria-hidden="true" className="league-doc-rail news-skeleton-rail">
          {[0, 1, 2, 3, 4].map((row) => (
            <span key={row} />
          ))}
        </div>

        <div
          aria-hidden="true"
          className="league-doc-reading news-skeleton-body"
        >
          {[0, 1, 2, 3, 4, 5].map((line) => (
            <span key={line} className="news-skeleton-line" />
          ))}
        </div>
      </div>
    </div>
  );
}
