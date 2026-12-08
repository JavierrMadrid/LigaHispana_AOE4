import "server-only";

import { getPublishedPost, listPublishedPosts, type NewsPost } from "@/lib/news-store";
import { createTtlCache, DEFAULT_TTL_MS } from "@/lib/ttl-cache";

/**
 * Las noticias tal y como las leen las páginas públicas: con una caché de 30 s.
 *
 * ## Por qué no se cachea `news-store.ts`
 *
 * Porque el panel de noticias (`/admin/noticias`) usa las mismas dos lecturas y
 * tiene que ver el resultado de publicar o editar **en el acto**. Meter la caché
 * en `news-store.ts` haría que el panel leyera datos de hasta 30 s antes justo
 * después de escribir, que es el mismo error que ya se descartó para la caché de
 * consultas de Hyperdrive.
 *
 * Así que `news-store.ts` se queda como está y esto es una capa fina encima, solo
 * para las páginas públicas. Misma caché y misma ventana que `src/lib/public.ts`:
 * 30 s, por debajo de la cadencia del sync (1-3 min), en memoria del *isolate* (no
 * es una caché de borde; ver el docblock de `src/lib/ttl-cache.ts`).
 *
 * ## Qué pasa con un fallo
 *
 * Estas funciones **lanzan**, igual que las de `news-store.ts`; las páginas ya lo
 * tratan con `.catch(() => null)` / `.catch(() => [])`. La caché borra la entrada
 * en cuanto la promesa rechaza, así que una caída no se queda pegada: la siguiente
 * petición vuelve a intentarlo.
 *
 * El TTL del listado y el de una noticia son **independientes**: publicar o editar
 * puede hacer que el listado enlace a una noticia ya cambiada (o al revés) durante
 * 30 s como mucho.
 */

/** La misma ventana que las lecturas de `src/lib/public.ts`: 30 s. */
const publicNewsCache = createTtlCache({ ttlMs: DEFAULT_TTL_MS });

/**
 * Las noticias publicadas, para `/noticias` y el índice lateral de una noticia.
 *
 * Cacheada 30 s: es la lectura que comparten la lista y el archivo del rail, así
 * que dentro de una petición y de la ventana se hace una sola consulta.
 */
export function listPublishedPostsPublic(): Promise<NewsPost[]> {
  return publicNewsCache.read("public/news/list", () => listPublishedPosts());
}

/**
 * Una noticia publicada por su dirección, para `/noticias/[slug]`.
 *
 * La clave lleva el `slug` porque cada noticia es una lectura distinta. `null`
 * (no existe o es un borrador) se cachea igual: la siguiente petición no vuelve a
 * preguntar hasta que pase la ventana, y publicar un borrador tarda como mucho
 * esos 30 s en verse.
 *
 * `generateMetadata` y el render piden la misma noticia en la misma petición; la
 * caché los deja en una sola consulta.
 */
export function getPublishedPostPublic(slug: string): Promise<NewsPost | null> {
  return publicNewsCache.read(`public/news/post:${slug}`, () => getPublishedPost(slug));
}
