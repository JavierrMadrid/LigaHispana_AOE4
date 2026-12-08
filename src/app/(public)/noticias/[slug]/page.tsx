import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import { NewsArchiveIndex } from "@/components/news-archive-index";
import { NewsDate } from "@/components/news-date";
import { renderNewsBody } from "@/lib/news";
import { getPublishedPostPublic, listPublishedPostsPublic } from "@/lib/public-news";

export const dynamic = "force-dynamic";

type NewsPostPageProps = {
  params: Promise<{ slug: string }>;
};

/**
 * Una noticia publicada (issue 229), con la identidad de la portada.
 *
 * El cuerpo se pinta con renderNewsBody(), que escapa todo y solo reconoce un
 * repertorio corto de marcas: el HTML que llega a dangerouslySetInnerHTML lo ha
 * construido el propio proyecto, no el texto guardado. Los estilos de ese
 * repertorio viven en `news.css`, bajo `.news-body`.
 *
 * Un borrador o una dirección que no existe dan el mismo 404: la web pública no tiene
 * que revelar qué está a medio escribir.
 */
export default async function NewsPostPage({ params }: NewsPostPageProps) {
  const { slug } = await params;

  // El archivo viaja con la noticia para el rail: es el mismo índice que el
  // listado, con la entrada que se está leyendo marcada. Si el archivo no se
  // puede leer, la noticia se lee igual, sin rail.
  const [post, posts] = await Promise.all([
    getPublishedPostPublic(slug).catch(() => null),
    listPublishedPostsPublic().catch(() => []),
  ]);

  if (post === null) {
    notFound();
  }

  return (
    <article className="league-doc">
      <Link href="/noticias" className="news-back">
        <ArrowLeft size={14} aria-hidden="true" />
        Noticias
      </Link>

      <header className="news-article-head league-page-intro">
        <NewsDate publishedAt={post.publishedAt} />
        <h1>{post.title}</h1>
        {post.summary !== null ? (
          <p className="news-article-summary">{post.summary}</p>
        ) : null}
      </header>

      <div className="league-doc-body">
        <div className="league-doc-rail">
          <NewsArchiveIndex posts={posts} currentSlug={post.slug} />
        </div>

        <div className="league-doc-reading">
          <div
            className="news-body"
            dangerouslySetInnerHTML={{ __html: renderNewsBody(post.body) }}
          />

          <footer className="news-article-foot">
            <Link href="/noticias" className="news-back">
              <ArrowLeft size={14} aria-hidden="true" />
              Volver a Noticias
            </Link>
          </footer>
        </div>
      </div>
    </article>
  );
}

/** El título de la pestaña es el de la noticia; si no existe, el de la sección. */
export async function generateMetadata({ params }: NewsPostPageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = await getPublishedPostPublic(slug).catch(() => null);

  if (post === null) {
    return { title: "Noticias" };
  }

  return {
    title: post.title,
    description: post.summary ?? undefined,
  };
}
