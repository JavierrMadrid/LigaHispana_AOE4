"use client";

import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { BookOpen } from "@phosphor-icons/react/dist/csr/BookOpen";
import { Jar } from "@phosphor-icons/react/dist/csr/Jar";
import { Medal } from "@phosphor-icons/react/dist/csr/Medal";
import { Newspaper } from "@phosphor-icons/react/dist/csr/Newspaper";
import { Sword } from "@phosphor-icons/react/dist/csr/Sword";
import { Target } from "@phosphor-icons/react/dist/csr/Target";
import { Trophy } from "@phosphor-icons/react/dist/csr/Trophy";
import { PUBLIC_NAVIGATION } from "@/lib/public-navigation";
import { HomeObjectiveHelpProvider } from "@/components/home-objective-help";
import "./home.css";
import "./matches.css";
import "./objectives.css";
import "./rules.css";
import "./participate.css";
import "./objects.css";
import "./news.css";
import "./history.css";
import "./participant.css";
import "./overlay-page.css";

/**
 * Las rutas que se leen con el armazón de la portada y el modificador que tiñe
 * cada una. Una ruta que no esté aquí usa el cromo heredado (`legacy`): la
 * cabecera y el pie de las páginas que no son secciones de la casa. Las páginas
 * que cuelgan de una sección —una noticia suelta, la ficha de un participante—
 * heredan su clase (ver `homeShellClass`).
 *
 * La portada no lleva modificador —es la casa misma— y por eso su valor es
 * vacío; las demás se anuncian con su clase para que su hoja de estilos pueda
 * pintar solo lo suyo.
 */
const HOME_SHELL_CLASS: Record<string, string> = {
  "/": "",
  "/partidas": "league-matches",
  "/objetivos": "league-objectives",
  "/puntuacion": "league-scoring",
  "/reglas": "league-rules",
  "/participar": "league-participate",
  "/objetos": "league-objects",
  "/noticias": "league-news",
  "/historial": "league-history",
  // El configurador del overlay no es un destino de la navegación: no marca
  // ningún apartado como activo. El overlay que se graba en OBS vive fuera del
  // armazón (`/overlay/<id>` no es esta ruta).
  "/overlay": "league-overlay",
  // La ficha de un participante no es una ruta exacta: cualquier
  // `/detalle-jugador/<id>` y su pestaña de historial heredan esta clase.
  "/detalle-jugador": "league-participant",
};

/**
 * Si el destino está activo en esa ruta o en las que cuelgan de ella.
 *
 * La comparación exacta no bastaba en cuanto una sección tiene página propia por
 * elemento: al leer `/noticias/<slug>`, la cabecera sigue estando en Noticias, y
 * con `===` no marcaba nada.
 *
 * Dos rutas no tienen destino propio y se leen dentro de su sección: el historial
 * de puntos cuelga de Puntuación y la ficha de un participante, de la
 * clasificación. Sin esto, las dos quedarían sin destino activo en la cabecera y
 * en la barra de móvil. La portada solo lo está en sí misma.
 */
function isSection(href: string, pathname: string): boolean {
  if (href === "/") {
    return pathname === "/" || pathname.startsWith("/detalle-jugador/");
  }

  if (href === "/puntuacion") {
    return pathname === "/puntuacion" || pathname === "/historial";
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * El icono de cada destino en la barra inferior. Es el mismo repertorio que el
 * resto de la casa: el trofeo para la clasificación, la espada para las
 * partidas, la diana para los objetivos, la medalla para la puntuación, el libro
 * abierto para las reglas, la vasija de la reliquia para los objetos y la gaceta
 * para las noticias. Todos son decorativos: el nombre accesible lo da el rótulo
 * del enlace.
 */
const TAB_ICONS = {
  standings: Trophy,
  matches: Sword,
  objectives: Target,
  scoring: Medal,
  rules: BookOpen,
  objects: Jar,
  news: Newspaper,
} as const;

/**
 * La sección de la casa a la que pertenece una ruta, o `undefined` si usa el
 * cromo heredado. Las páginas propias de una sección —una noticia suelta, la
 * ficha de un participante y su pestaña de historial— heredan la clase de su
 * sección.
 */
function homeShellClass(pathname: string): string | undefined {
  const direct = HOME_SHELL_CLASS[pathname];

  if (direct !== undefined) {
    return direct;
  }

  if (pathname.startsWith("/noticias/") || pathname.startsWith("/detalle-jugador/")) {
    const section = pathname.startsWith("/noticias/") ? "/noticias" : "/detalle-jugador";

    return HOME_SHELL_CLASS[section];
  }

  return undefined;
}

export function HomeShell({
  legacy,
  children,
  modal,
  banner,
  fonts,
  accentStyle,
  editionName,
  editionEmblem,
  sponsorBanner,
  sponsorCredit,
}: {
  legacy: ReactNode;
  children: ReactNode;
  modal: ReactNode;
  banner: ReactNode;
  fonts: string;
  accentStyle?: CSSProperties;
  editionName: string | null;
  editionEmblem: string | null;
  sponsorBanner: ReactNode;
  sponsorCredit: ReactNode;
}) {
  const pathname = usePathname();
  const isScoring = pathname === "/puntuacion";
  const shellClass = homeShellClass(pathname);

  if (shellClass === undefined) return legacy;

  return (
    <div
      className={`league-home ${shellClass} ${fonts}`}
      style={accentStyle}
    >
      <a href="#contenido" className="home-skip">
        Saltar al contenido
      </a>
      {banner}
      <header className="home-header">
        <div className="home-header-inner">
          <Link
            target="_blank"
            rel="noopener noreferrer"
            href="/"
            className="home-brand"
          >
            <Image
              src={editionEmblem ?? "/imagenes/marca/emblema-256.png"}
              width={48}
              height={48}
              alt=""
              priority
              unoptimized={editionEmblem !== null}
            />
            <span>{editionName ?? "La Liga Hispana"}</span>
          </Link>
          <nav aria-label="Navegación principal" className="home-nav">
            {PUBLIC_NAVIGATION.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isSection(item.href, pathname) ? "page" : undefined}
              >
                {"homeLabel" in item ? item.homeLabel : item.label}
              </Link>
            ))}
          </nav>
          <div className="home-header-actions">
            <Link
              target="_blank"
              rel="noopener noreferrer"
              className="home-primary home-signup-gold"
              href="/participar"
            >
              Inscríbete
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
        {sponsorBanner}
      </header>
      <nav aria-label="Secciones" className="home-tabbar">
        <ul>
          {PUBLIC_NAVIGATION.map((item) => {
            const Icon = TAB_ICONS[item.id];

            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isSection(item.href, pathname) ? "page" : undefined}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span>{item.tabLabel}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <main id="contenido" className="home-content">
        <HomeObjectiveHelpProvider>{children}</HomeObjectiveHelpProvider>
      </main>
      <footer className="home-footer">
        <div className="home-footer-inner">
          <div className="home-footer-about">
            <Link
              target="_blank"
              rel="noopener noreferrer"
              href="/"
              className="home-footer-brand"
            >
              {editionName ?? "Liga Hispana AoE IV"}
            </Link>
            <div className="home-footer-summary">
              <p>Una competición de la comunidad hispanohablante.</p>
              <p>Competición no oficial. Perfiles y resultados de AoE4World.</p>
            </div>
          </div>
          <nav aria-label="Enlaces del pie" className="home-footer-links">
            <Link target="_blank" rel="noopener noreferrer" href="/reglas">
              Reglas del torneo
            </Link>
            <Link target="_blank" rel="noopener noreferrer" href="/puntuacion">
              Cómo se puntúa
            </Link>
            {isScoring ? (
              <>
                <Link target="_blank" rel="noopener noreferrer" href="/noticias">
                  Noticias
                </Link>
                <Link target="_blank" rel="noopener noreferrer" href="/overlay">
                  Overlay para streamers
                </Link>
              </>
            ) : null}
            <Link target="_blank" rel="noopener noreferrer" href="/login">
              Acceso de la organización
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </nav>
          <div className="home-footer-sponsor">{sponsorCredit}</div>
        </div>
      </footer>
      {modal}
    </div>
  );
}
