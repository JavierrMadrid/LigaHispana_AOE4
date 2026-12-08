import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "@phosphor-icons/react/dist/ssr/ArrowUpRight";
import { WarningCircle } from "@phosphor-icons/react/dist/ssr/WarningCircle";
import { NewsArchiveIndex } from "@/components/news-archive-index";
import { NewsDate } from "@/components/news-date";
import { newsExcerpt } from "@/lib/news";
import { type NewsPost } from "@/lib/news-store";
import { listPublishedPostsPublic } from "@/lib/public-news";

export const metadata: Metadata = {
  title: "Noticias",
  description:
    "Las noticias de la Liga Hispana de Age of Empires IV: avisos de la organización sobre ediciones, calendario y normas.",
};

// Las noticias se publican sin desplegar, desde el panel: una página generada en el
// build seguiría enseñando la lista anterior. Se lee en cada petición, como las
// páginas que dependen de Setting, con los 30 s de caché del Worker que pone
// `listPublishedPostsPublic()` (el panel lee sin esa caché).
export const dynamic = "force-dynamic";

/**
 * Listado público de noticias (issue 229), con la identidad de la portada.
 *
 * Solo salen las publicadas. La última se lee destacada —es la que la organización
 * acaba de anunciar— y las anteriores, en un archivo separado por filetes; no hay
 * imágenes ni datos inventados, porque la noticia es texto y fecha.
 *
 * Un fallo de la base no se pinta como "no hay noticias": se dice que no se han
 * podido leer, que es lo que la persona necesita saber para volver más tarde en vez
 * de marcharse creyendo que no hay nada.
 */
export default async function NewsPage() {
  const posts = await listPublishedPostsPublic().catch(() => null);

  if (posts === null) {
    return (
      <div className="league-doc">
        <NewsHeading />
        <section className="news-state" aria-labelledby="news-error-title">
          <WarningCircle size={28} aria-hidden="true" />
          <h2 id="news-error-title">No se han podido leer las noticias</h2>
          <p>La base de datos no ha respondido. Vuelve a intentarlo en unos minutos.</p>
        </section>
      </div>
    );
  }

  if (posts.length === 0) {
    return (
      <div className="league-doc">
        <NewsHeading />
        <section className="news-state" aria-labelledby="news-empty-title">
          <h2 id="news-empty-title">Todavía no hay ninguna noticia publicada</h2>
          <p>Cuando la organización publique el primer aviso, aparecerá aquí.</p>
        </section>
      </div>
    );
  }

  const [lead, ...earlier] = posts;

  return (
    <div className="league-doc">
      <NewsHeading />

      <div className="league-doc-body">
        <div className="league-doc-rail">
          <NewsArchiveIndex posts={posts} currentSlug={lead.slug} />
        </div>

        <div className="league-doc-reading">
          <article className="news-lead league-doc-section">
            <div className="news-lead-body">
              <NewsDate publishedAt={lead.publishedAt} />
              <h2>
                <Link href={`/noticias/${lead.slug}`}>{lead.title}</Link>
              </h2>
              <p>{newsExcerpt(lead.summary, lead.body)}</p>
              <span className="news-more">
                Leer la noticia
                <ArrowUpRight size={14} aria-hidden="true" />
              </span>
            </div>
          </article>

          {earlier.length > 0 ? (
            <section
              className="news-archive league-doc-section"
              aria-labelledby="news-archive-title"
            >
              <h2 id="news-archive-title" className="league-doc-heading">
                Noticias anteriores
              </h2>
              <ul className="news-list">
                {earlier.map((post) => (
                  <li key={post.id}>
                    <NewsItem post={post} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** El título y la entradilla de la sección; común a la lista y a sus dos estados. */
function NewsHeading() {
  return (
    <header className="news-heading league-page-intro">
      <h1>Noticias</h1>
      <p>Los avisos de la organización sobre la liga: ediciones, calendario y normas.</p>
    </header>
  );
}

/**
 * Una noticia del archivo: fecha, titular y entradilla.
 *
 * Sin «Leer la noticia»: en la lista se repite en cada fila y sobra. El titular
 * es el enlace y su pseudo-elemento lo estira hasta la fila entera —un blanco
 * cómodo en móvil—, de modo que el nombre accesible es el titular y no la fecha
 * con la entradilla: un nombre que no contuviera el texto visible incumpliría
 * 2.5.3 y, si lo contuviera, anunciaría tres frases por fila.
 */
function NewsItem({ post }: { post: NewsPost }) {
  return (
    <article className="news-item">
      <NewsDate publishedAt={post.publishedAt} />
      <h3>
        <Link href={`/noticias/${post.slug}`}>{post.title}</Link>
      </h3>
      <p>{newsExcerpt(post.summary, post.body)}</p>
    </article>
  );
}
