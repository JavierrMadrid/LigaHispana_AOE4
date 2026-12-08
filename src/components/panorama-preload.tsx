/**
 * El panorama de la portada es el fondo de `#contenido` y el elemento LCP de las
 * páginas públicas, pero llega como `background-image` en la hoja de la casa: el
 * navegador no lo descubre hasta tener ese CSS descargado y aplicado, y para
 * entonces ya ha gastado el primer tramo del presupuesto de carga.
 *
 * React lo iza al `<head>` del HTML inicial por ser un `<link rel="preload">`, así
 * que el navegador lo descubre al parsear la cabecera y la descarga arranca sin
 * esperar a aplicar el CSS. Comprobado en la respuesta del servidor: el enlace sale
 * en el `<head>`, no tras la hidratación. `ReactDOM.preload` habría sido la otra
 * vía, pero en esta versión no emite el enlace durante el renderizado de servidor:
 * solo lo inyecta el cliente al hidratar, que es justo lo que hay que evitar.
 *
 * Vive en el layout público y no en el raíz porque el panel y el acceso de la
 * organización no pintan ese fondo. No hay variante móvil: el panorama es un
 * único fichero de 1920×320 y generar un recorte nuevo es trabajo de assets, no
 * de esta precarga.
 */
export function PanoramaPreload() {
  return (
    <link
      rel="preload"
      as="image"
      href="/imagenes/portada/aoe4-hre-panorama.webp"
      fetchPriority="high"
    />
  );
}
