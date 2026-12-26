import type { MetadataRoute } from "next";
import { readSiteUrl } from "@/lib/site-url";

/**
 * Las páginas públicas estables del sitio, en el orden en que se leen.
 *
 * Quedan fuera las que no son destino de búsqueda (el panel, `/overlay`,
 * `/sin-acceso`) y las dinámicas —la ficha de un jugador y una noticia suelta—: el
 * rastreador las descubre por los enlaces que ya hay en la clasificación y en el
 * listado de noticias. Incluirlas exigiría una consulta a la base en el build de la
 * ruta, y solo para repetir lo que el sitio ya enlaza.
 */
const PUBLIC_PAGES = [
  "/",
  "/partidas",
  "/objetivos",
  "/puntuacion",
  "/historial",
  "/objetos",
  "/reglas",
  "/participar",
  "/noticias",
  "/ediciones",
] as const;

/**
 * `sitemap.xml` del sitio.
 *
 * Sin `lastModified`: no hay fecha de modificación fiable por página y una fecha
 * inventada es peor que ninguna. Las URLs son absolutas desde `readSiteUrl()`, la
 * única fuente del dominio; en desarrollo caen a `localhost`, que es lo que necesita
 * el build, y en producción salen del dominio real.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = readSiteUrl();

  return PUBLIC_PAGES.map((path) => ({
    url: new URL(path, siteUrl).toString(),
  }));
}
