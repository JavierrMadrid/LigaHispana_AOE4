import type { MetadataRoute } from "next";
import { readSiteUrl } from "@/lib/site-url";

/**
 * `robots.txt` del sitio.
 *
 * Se permite todo lo público y se cierran las rutas que no aportan nada a un
 * buscador: el panel y su autenticación, las rutas de API, la pantalla de acceso y
 * el overlay al completo. `/overlay` es el configurador para streamers y `/overlay/`
 * la tarjeta que se graba en OBS: ninguna de las dos es una página de audiencia, así
 * que también queda fuera de la analítica.
 *
 * `/overlay` sin barra final cierra el configurador y, como prefijo, también la
 * tarjeta y sus parámetros. El sitemap sale de `readSiteUrl()`, que es la única fuente
 * del dominio; con `localhost` en desarrollo el fichero se genera igual y no rompe el
 * build, pero solo apunta al sitio real cuando la build define `NEXT_PUBLIC_SITE_URL`.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api/", "/auth/", "/login", "/sin-acceso", "/overlay"],
    },
    sitemap: new URL("/sitemap.xml", readSiteUrl()).toString(),
  };
}
