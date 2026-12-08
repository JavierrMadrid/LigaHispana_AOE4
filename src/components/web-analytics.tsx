"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";

/**
 * Beacon de Cloudflare Web Analytics, solo en las páginas públicas.
 *
 * Se monta desde el layout público y no desde el raíz a propósito: así no cuentan
 * `/admin`, `/login`, `/auth` ni la tarjeta de OBS, y las estadísticas miden audiencia
 * real. Es cliente porque la exclusión depende de la ruta, y el layout de servidor no
 * la conoce.
 *
 * El **configurador** `/overlay` también queda fuera: es una herramienta para
 * streamers, no una página de audiencia, y no se indexa. La comprobación de ruta basta
 * para una carga directa; las salidas desde una página pública hacia él se abren en
 * pestaña nueva (`target="_blank"`), porque el modo SPA del beacon vive en el
 * documento y registraría la vista aunque este componente se desmonte.
 *
 * `spa: true` es obligatorio con el App Router: la navegación ocurre en cliente y, sin
 * él, solo se contaría la primera carga. `afterInteractive` lo deja fuera del primer
 * render, que es lo que un beacon de analítica debe hacer.
 *
 * Sin token no se pinta el script: `next dev` y los Previews quedan limpios sin
 * configuración extra. El token llega como prop desde el layout, que es el único que
 * lee la build variable: `process.env.NEXT_PUBLIC_*` no se consulta en cliente.
 */
export function WebAnalytics({ token }: { token: string }) {
  const pathname = usePathname();

  if (token === "" || pathname === "/overlay" || pathname.startsWith("/overlay/")) {
    return null;
  }

  return (
    <Script
      src="https://static.cloudflareinsights.com/beacon.min.js"
      strategy="afterInteractive"
      data-cf-beacon={JSON.stringify({ token, spa: true })}
    />
  );
}
