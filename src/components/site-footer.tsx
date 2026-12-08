import Image from "next/image";
import Link from "next/link";
import { CreditsBlock } from "@/components/credits-block";
import { SPONSOR_NAME, SponsorLogo } from "@/components/sponsor";

type SiteFooterProps = {
  /**
   * Nombre de la edición activa (`EditionConfig.name`), o `null` si la
   * configuración no se ha podido leer: en ese caso el pie se queda con el nombre
   * de la casa en vez de inventarse uno.
   */
  name: string | null;
  /** Emblema de la edición (`branding.emblemUrl`), o `null` para el de la casa. */
  emblemUrl: string | null;
};

export function SiteFooter({ name, emblemUrl }: SiteFooterProps) {
  return (
    <footer className="thread-top relative border-t border-line bg-surface/40">
      {/* Todo el pie cuelga de una sola cuadrícula de tres pistas iguales: la
          marca —con sus créditos debajo—, el patrocinador en la pista central y
          los enlaces en la derecha. Lo que se alinea en vertical es la rejilla,
          no cada bloque por su cuenta. */}
      <div className="mx-auto w-full max-w-[80rem] px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-10 py-10 lg:grid-cols-3 lg:items-center lg:gap-8">
          <div className="max-w-sm">
            <div className="flex items-center gap-3">
              {/* Decorativo: el nombre completo va justo al lado como texto. El
                  emblema del pie se queda un escalón por debajo del de la
                  cabecera; la caja intrínseca coincide con el tamaño pintado
                  para que el candidato 2x del `srcset` no se amplíe.
                  Con emblema de la edición se pinta ese, `unoptimized` porque la
                  URL puede ser externa y no está declarada en
                  `images.remotePatterns` (el porqué, en la cabecera pública). */}
              {emblemUrl !== null ? (
                <Image
                  src={emblemUrl}
                  alt=""
                  width={44}
                  height={44}
                  unoptimized
                  className="size-11 shrink-0"
                />
              ) : (
                <Image
                  src="/imagenes/marca/emblema-128.png"
                  alt=""
                  width={44}
                  height={44}
                  className="size-11 shrink-0"
                />
              )}
              <p className="font-display text-lg font-semibold text-foreground">
                {name ?? "Liga Hispana de Age of Empires IV"}
              </p>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Competición no oficial organizada por y para la comunidad hispanohablante de Age of Empires IV.
            </p>
            {/* Los créditos cuelgan de la marca, no de una franja propia: quien
                firma el pie es la liga y debajo va quién la levanta. */}
            <CreditsBlock className="mt-6" />
          </div>

          {/* Insignia del patrocinador, centrada en su pista: el rótulo encima,
              el escudo grande presidiendo y la firma debajo. El rótulo va en
              gris porque el oro se reserva a los créditos y al hilo de la
              página; quien pesa aquí es el escudo.
              El `-mb-4` cancela el margen transparente que el PNG trae de
              fábrica por abajo, para que el nombre quede pegado a la insignia. */}
          <div className="flex flex-col items-center gap-1 lg:justify-self-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
              Patrocinadores:
            </p>
            <SponsorLogo size={96} className="-mb-4" />
            <p className="font-display text-base font-semibold text-foreground">
              {SPONSOR_NAME}
            </p>
          </div>

          {/* Solo los enlaces que no están en la navegación: el overlay y el
              acceso de la organización. Las secciones —reglas, puntuación,
              noticias— se leen en la cabecera y el pie no las repite. */}
          <nav aria-label="Enlaces del pie" className="lg:justify-self-end">
            <ul className="flex flex-wrap gap-x-5 lg:flex-col lg:items-end">
              <li>
                <Link
                  href="/participar"
                  className="inline-flex min-h-11 items-center text-xs text-muted transition-colors hover:text-accent"
                >
                  Inscríbete
                </Link>
              </li>
              <li>
                <Link
                  href="/noticias"
                  className="inline-flex min-h-11 items-center text-xs text-muted transition-colors hover:text-accent"
                >
                  Noticias
                </Link>
              </li>
              <li>
                {/* El configurador queda fuera de la analítica: en pestaña nueva, el
                    beacon ya cargado no registra la vista. */}
                <Link
                  target="_blank"
                  rel="noopener noreferrer"
                  href="/overlay"
                  className="inline-flex min-h-11 items-center text-xs text-muted transition-colors hover:text-accent"
                >
                  Overlay para streamers
                </Link>
              </li>
              <li>
                <Link
                  href="/login"
                  className="inline-flex min-h-11 items-center text-xs text-muted transition-colors hover:text-accent"
                >
                  Acceso de la organización
                </Link>
              </li>
            </ul>
          </nav>
        </div>

        {/* El relleno inferior deja libre la esquina que ocupa `BackToTop`. */}
        <div className="mt-8 border-t border-line pb-20 pt-6">
          <p className="max-w-[70ch] text-xs leading-relaxed text-muted">
            Perfiles y resultados de partidas obtenidos de AoE4World. La
            clasificación se recalcula cada pocos minutos a medida que la API publica
            los resultados.
          </p>
        </div>
      </div>
    </footer>
  );
}
