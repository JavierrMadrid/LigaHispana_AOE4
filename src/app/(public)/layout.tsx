import Image from "next/image";
import { Inter } from "next/font/google";
import { HomeShell } from "@/components/home-shell";
import Link from "next/link";
import { AdminAccess } from "@/components/admin-access";
import { DonationBanner } from "@/components/donation-banner";
import { accentTheme } from "@/components/edition-theme";
import { EventBanner } from "@/components/event-banner";
import { ParticipateCta } from "@/components/participate-cta";
import { SiteFooter } from "@/components/site-footer";
import { SiteNav, SiteTabBar } from "@/components/site-nav";
import { SponsorBanner } from "@/components/sponsor-banner";
import { SPONSOR_NAME, SponsorLogo } from "@/components/sponsor";
import { WebAnalytics } from "@/components/web-analytics";
import {
  getEditionConfig,
  getEditionEvents,
  getMatcherinoDonations,
} from "@/lib/public";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-home-inter",
  display: "swap",
});

/**
 * Token del beacon de Cloudflare Web Analytics: build variable **pública** —viaja en
 * el HTML, no es un secreto—, así que se lee con el nombre literal; Next solo sustituye
 * `process.env.NEXT_PUBLIC_*` cuando el acceso es estático. Vacío deja el beacon sin
 * pintar (ver `WebAnalytics`).
 */
const cfAnalyticsToken =
  process.env.NEXT_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN?.trim() ?? "";

export default async function PublicLayout({
  children,
  modal,
}: {
  children: React.ReactNode;
  modal: React.ReactNode;
}) {
  // Tres lecturas ligeras de `Setting`, las tres envueltas en `cache()` por si otra
  // pieza de la misma petición las necesita. Con la base caída llega `"degraded"`:
  // ni el banner del evento ni el de donaciones se pintan, porque un aviso de base
  // caída en todas las páginas públicas sería ruido y "no hay evento" o "no hay
  // campaña" dejan la misma página; y la marca de la edición no se aplica, así que
  // el sitio se queda con su nombre, su emblema y su oro en vez de inventarse los de
  // la edición.
  const [donationsRead, editionRead, eventsRead] = await Promise.all([
    getMatcherinoDonations(),
    getEditionConfig(),
    getEditionEvents(),
  ]);

  const edition = editionRead.status === "ok" ? editionRead.data : null;
  const editionName = edition?.name ?? null;
  const editionEmblem = edition?.branding.emblemUrl ?? null;
  // El color de la edición se aplica como variables CSS en el subárbol público
  // (cabecera, contenido, pie y ventana modal, que cuelga de aquí). El panel de
  // administración vive fuera de este layout y no se retinta.
  const accentStyle = accentTheme(edition?.branding.accentColor ?? null);

  const legacy = (
    // El relleno inferior deja libre la franja que ocupa `SiteTabBar` en móvil:
    // la barra es fija y, sin él, taparía el último tramo del pie. Mide 53 px en
    // una fila y 109 px cuando los siete destinos se reparten en dos (por debajo
    // de 380), y el relleno los cubre con 3 px de sobra en los dos casos. Desde
    // `md` la barra no existe y el relleno sobra.
    <div
      style={accentStyle}
      className="flex min-h-full flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] max-[379px]:pb-[calc(7rem+env(safe-area-inset-bottom))] md:pb-0"
    >
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-30 focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink"
      >
        Saltar al contenido
      </a>

      {/* Los dos banners van antes de la cabecera y **fuera de su `sticky`**, en el
          flujo normal: así la cabecera (`sticky top-0 z-20`) se pega al borde
          superior al desplazar y los avisos, que ya han subido, no quedan debajo ni
          la tapan. Debajo de la cabecera se leerían a medias durante el
          desplazamiento. El del evento va primero —un multiplicador en curso cambia
          lo que paga cada victoria ahora mismo— y el de donaciones después. Los dos
          se pintan solo cuando su lectura fue `"ok"`; cada componente decide después
          si le queda algo que decir: sin evento activo o sin campaña, devuelve
          `null`. */}
      {eventsRead.status === "ok" ? (
        <EventBanner events={eventsRead.data} />
      ) : null}

      {donationsRead.status === "ok" ? (
        <DonationBanner donations={donationsRead.data} />
      ) : null}

      <header className="thread-bottom relative sticky top-0 z-20 border-b border-line bg-background/95 backdrop-blur">
        {/* La cabecera es más ancha que `main` (`max-w-[80rem]`) a propósito: así el
            emblema y las acciones sobresalen de la columna donde empieza y acaba
            el contenido.
            La fila única (marca, navegación centrada y acciones, las tres al mismo
            alto) se enciende cuando la ventana alcanza el ancho máximo del
            contenedor (`86rem`, 1376 px, el `min-[1376px]` de la rejilla): es el
            primer punto en el que las tres celdas caben sin tocarse, y no por el
            ancho en sí sino porque ahí la nav baja a 13 px. La cuenta, con los siete
            rótulos ya compactados en esa fila: la celda de la nav mide 573 (549 de
            lista —554 con el destino activo en negrita— más el relleno), la marca
            234 (48 del emblema, 12 del hueco y 174 del wordmark) y la celda de
            acciones 338 (129 de la inscripción, 106 del acceso, 8 de separación y
            los 96 px que le reserva al estandarte). Las dos columnas laterales se
            reparten lo que queda por igual —es lo que mantiene la nav en el centro
            de la página—: (1328 − 573 − 32) / 2 = 362 px para cada una, así que la
            marca entra con 128 de sobra y las acciones con 24. El hueco entre las
            tres celdas es el de `sm` (16 px); el `gap-x-6` no se puede reponer con
            una variante arbitraria, porque Tailwind emite `min-[…]` antes que los
            puntos de corte con nombre y ganaría la regla de `sm`.
            Por debajo de ese ancho la nav no comparte fila. Con el cuerpo de 15 px
            la lista mide 616, su celda 640 y los laterales bajan a 328, por debajo
            de los 338 que piden las acciones: la cuenta pediría 1348 px de contenido
            y a 1280 —el `xl` que se usaba antes— hay 1232, así que faltan 116 y las
            acciones pisarían la nav. Marca y acciones ocupan la primera fila y la
            navegación baja a la segunda, a ancho completo y centrada en ella
            —el centrado lo detalla `SiteNav`—. Ahí sí hay sitio por ancho: a 768 la
            celda mide 710 y la lista pide 616. En móvil y tableta pequeña (`< md`)
            esa segunda fila desaparece: en 375 px de ventana la fila da 343 para
            esos mismos 616, así que los siete destinos bajan a `SiteTabBar`, la
            barra fija del pie, y la cabecera se queda en una sola fila compacta.
            El estandarte del patrocinador conserva su reserva ancha (`lg:pr-24`) en
            todos los tramos, así que la holgura entre los controles y el paño no baja
            de los 28 px que deja mientras la ventana no llega al máximo del
            contenedor, y crece por encima: 44 a 1440, 68 a 1536 y 164 a 1920.
            En la celda de la derecha viven las dos acciones de la barra —la
            inscripción y el acceso de la organización—. Son cromo: cada una tiene
            su alto propio, su radio de control y ningún protagónico, para no
            competir con el contenido. La jerarquía la declara el color y no la
            forma: el oro se queda para la inscripción y el acceso se pinta con un
            filete neutro (el porqué, en su componente). El contenedor las centra
            con `items-center` y las separa con el `gap-2` de entre controles; en la
            fila única la celda se estira para que el centrado sea el de la fila, y
            desde `lg` le reserva el ancho al estandarte del patrocinador, que cuelga
            por fuera para no tapar ningún control (los números, en su componente).
            De la cabecera cuelga, además, el estandarte del patrocinador: entra
            desde el borde superior de la ventana (por eso se le ve cortado arriba),
            remata por debajo de la barra y va anclado y fuera de la rejilla, así
            que no ocupa columna ni mueve la navegación. */}
        <div className="mx-auto grid w-full max-w-[86rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 sm:gap-x-4 sm:px-6 sm:py-3 min-[1376px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] min-[1376px]:gap-y-0">
          <Link
            href="/"
            className="col-start-1 row-start-1 inline-flex min-w-0 items-center gap-2 transition-colors hover:text-accent sm:gap-3"
          >
            {/* El emblema es decorativo: el nombre accesible del enlace lo da el
                wordmark, que ya está a la vista y es texto real. El wordmark va
                en un solo color heredado para que sea una unidad clicable, sin
                que una parte parezca una etiqueta aparte. `width`/`height` van
                al tamaño pintado: de ahí salen los candidatos 1x y 2x del
                `srcset`, y así el doble tampoco se amplía.
                Con emblema de la edición se pinta ese; si no, el de la casa. Va
                `unoptimized` porque la URL la escribe la organización y puede ser
                externa: optimizarla exigiría declarar su host en
                `images.remotePatterns` (`next.config.ts`), y el emblema es un
                fichero pequeño que no gana nada con el optimizador. */}
            {editionEmblem !== null ? (
              <Image
                src={editionEmblem}
                alt=""
                width={48}
                height={48}
                priority
                unoptimized
                className="size-10 shrink-0 sm:size-12"
              />
            ) : (
              <Image
                src="/imagenes/marca/emblema-256.png"
                alt=""
                width={48}
                height={48}
                priority
                className="size-10 shrink-0 sm:size-12"
              />
            )}
            {/* El wordmark cede antes que la fila: si los laterales no caben, se
                recorta con puntos suspensivos antes que empujar la navegación fuera
                de su columna. Es lo que pasa en un móvil muy estrecho y, en la fila
                única, con los nombres de edición más largos que el de la casa (que
                pide 174 px y tiene columna de 362). */}
            <span className="min-w-0 truncate font-display text-sm font-semibold sm:text-base">
              {editionName ?? "Liga Hispana AoE IV"}
            </span>
          </Link>

          <div className="col-start-2 row-start-1 flex items-center gap-2 justify-self-end lg:pr-24 min-[1376px]:col-start-3 min-[1376px]:self-stretch">
            <ParticipateCta />
            <AdminAccess />
          </div>

          {/* `min-w-0`: sin él, el ancho mínimo de la lista de navegación (con
              enlaces que no se parten) empujaría la rejilla y abriría scroll de
              página en lugar de desplazarse solo la barra.
              Por debajo de `md` no se pinta: en un móvil los siete rótulos piden 616
              px y la fila da 343 a 375, así que ahí navega `SiteTabBar`. La fila
              queda vacía y la rejilla se cierra en una sola altura.
              De `min-[1376px]` en adelante la fila es la única de la cabecera: la
              celda pasa a la columna central (`w-auto`, que es la anchura de la
              lista) y marca y acciones se reparten los dos laterales; ahí `SiteNav`
              compacta sus rótulos para dejar hueco a las dos celdas. */}
          <div className="col-span-2 row-start-2 hidden min-w-0 w-full md:block min-[1376px]:col-span-1 min-[1376px]:col-start-2 min-[1376px]:row-start-1 min-[1376px]:w-auto">
            <SiteNav />
          </div>
        </div>

        {/* La pieza que cuelga de la cabecera, después de la rejilla y fuera de
            ella: no ocupa columna ni desplaza nada. Se esconde en móvil, donde no
            hay sitio para ella. */}
        <SponsorBanner />
      </header>

      {/* El aire de arriba es más corto que el de abajo a propósito: el primer
          bloque público (la banda de la portada) tiene que quedar pegado a la
          cabecera, y el pie ya respira con su propio relleno. */}
      <main
        id="contenido"
        className="mx-auto w-full max-w-[80rem] flex-1 px-4 pb-10 pt-6 sm:px-6 sm:pb-14 sm:pt-8"
      >
        {children}
      </main>

      <SiteFooter name={editionName} emblemUrl={editionEmblem} />

      {/* La navegación de móvil vive fuera de la cabecera: es una capa fija al
          pie de la ventana, así que no entra en el flujo ni desplaza el
          contenido. Solo se pinta por debajo de `sm`, donde la nav de la
          cabecera no cabe. */}
      <SiteTabBar />

      {/* El slot `@modal` aloja la ventana de acceso interceptada. Va después
          del contenido porque es una capa, pero el `<dialog>` con `showModal()`
          se pinta en el top layer y queda por encima igual. Cerrado no ocupa
          nada: un `<dialog>` sin abrir es `display: none`. */}
      {modal}
    </div>
  );
  return (
    <>
      <WebAnalytics token={cfAnalyticsToken} />
      <HomeShell
        legacy={legacy}
        modal={modal}
        fonts={inter.variable}
        accentStyle={accentStyle}
        editionName={editionName}
        editionEmblem={editionEmblem}
        sponsorBanner={<SponsorBanner />}
        sponsorCredit={
          <div className="home-sponsor-credit">
            <SponsorLogo size={72} />
            <span>Con el apoyo de {SPONSOR_NAME}</span>
          </div>
        }
        banner={
          <>
            {eventsRead.status === "ok" ? (
              <EventBanner events={eventsRead.data} />
            ) : null}
            {donationsRead.status === "ok" ? (
              <DonationBanner donations={donationsRead.data} />
            ) : null}
          </>
        }
      >
        {children}
      </HomeShell>
    </>
  );
}
