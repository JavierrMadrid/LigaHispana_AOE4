import {
  DocIndexAside,
  DocIndexDisclosure,
  type DocIndexItem,
} from "@/components/section-index";
import type { NewsPost } from "@/lib/news-store";

/**
 * El rail de las noticias: el archivo publicado, con la fecha y el titular de
 * cada entrada.
 *
 * En las páginas que se leen, el índice de la izquierda es el mismo sitio que en
 * `/reglas` y `/puntuacion`, pero lo que se recorre no son secciones de un
 * documento sino las noticias: es lo único que /noticias tiene para orientar a
 * quien llega. Por eso reutiliza la forma del índice de documento —la columna fija
 * a partir de `lg` y el desplegable nativo por debajo— y no inventa secciones que
 * una noticia no tiene.
 *
 * La fecha va en el formato corto de Madrid («18 nov 2026»): en 208px una fecha
 * larga ocupa tres renglones y el rail deja de leerse de un vistazo.
 */
const railDate = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/Madrid",
});

export function NewsArchiveIndex({
  posts,
  currentSlug,
}: {
  posts: readonly NewsPost[];
  /** La noticia que se está leyendo; en el listado, la destacada. */
  currentSlug: string | null;
}) {
  if (posts.length === 0) {
    return null;
  }

  const items: DocIndexItem[] = posts.map((post) => ({
    href: `/noticias/${post.slug}`,
    label: post.title,
    meta: post.publishedAt === null ? undefined : railDate.format(post.publishedAt),
    current: post.slug === currentSlug,
  }));

  return (
    <>
      <DocIndexDisclosure
        label="Noticias"
        ariaLabel="Noticias publicadas"
        items={items}
        currentValue="true"
      />
      <DocIndexAside
        label="Noticias"
        ariaLabel="Noticias publicadas"
        items={items}
        currentValue="true"
      />
    </>
  );
}
