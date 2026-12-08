"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";

/**
 * Beacon de Cloudflare Web Analytics, solo para la audiencia.
 *
 * Se monta desde el layout raíz —el mismo en todas las ramas, para que las fusiones no
 * lo toquen— y descarta por ruta el panel, la autenticación y el overlay: sus páginas
 * no son audiencia del torneo. Es cliente porque la exclusión depende de la ruta, y el
 * layout de servidor no la conoce.
 *
 * El **configurador** `/overlay` también queda fuera: es una herramienta para
 * streamers, no una página de audiencia, y no se indexa. La comprobación de ruta basta
 * para una carga directa; una navegación de cliente hacia él desde una página pública
 * ya con el beacon cargado puede registrar esa vista, así que los enlaces públicos al
 * configurador deben abrirse en pestaña nueva.
 *
 * `spa: true` es obligatorio con el App Router: la navegación ocurre en cliente y, sin
 * él, solo se contaría la primera carga. `afterInteractive` lo deja fuera del primer
 * render, que es lo que un beacon de analítica debe hacer.
 *
 * Sin token no se pinta el script: `next dev` y los Previews quedan limpios sin
 * configuración extra. El token llega como prop desde el layout, que es el único que
 * lee la build variable: `process.env.NEXT_PUBLIC_*` no se consulta en cliente.
 */
const EXCLUDED_PREFIXES = [
  "/admin",
  "/login",
  "/auth",
  "/sin-acceso",
  "/overlay",
] as const;

export function WebAnalytics({ token }: { token: string }) {
  const pathname = usePathname();
  const excluded = EXCLUDED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (token === "" || excluded) {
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
