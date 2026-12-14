# Portada · Liga Hispana AoE IV

La clasificación es la tarea principal: ver quién lidera y con cuántos puntos al entrar. La información secundaria se consulta en los laterales o al desplegar un jugador.

| Elemento                     | Regla                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| Ámbito                       | `/`, `/partidas`, `/objetivos`, `/reglas`, `/puntuacion`, `/participar`, `/objetos`, `/noticias`, `/historial`, el configurador del overlay (`/overlay`) y la ficha de participante (`/detalle-jugador/<id>` y su historial), incluida cabecera y pie; el acceso (`/login`, alta de contraseña y `/sin-acceso`) comparte tinta, oro y tipografía, sin cabecera ni pie |
| Fondo / panel / borde        | Tinta `#090F1A` / azul heráldico `#122039` / metal azulado `#2B405D`                        |
| Texto principal / secundario | `#EDF1F8` / `#B6C3D6`                                                                       |
| Acento                       | Oro `#D6B568` para inscripción, selección, foco y primer puesto; rojo para emisión          |
| Tipografía                   | Cinzel para identidad; Inter para tablas, controles y títulos funcionales; cifras tabulares |
| Espaciado                    | Base 4–8px; laterales separados 24px; conjunto de ancho máximo 1360px                       |
| Radios                       | Tabla y paneles 6px; controles 4px                                                          |
| Iconos                       | Phosphor Icons, peso regular; `/ssr` en servidor; assets oficiales de marcas y divisiones   |
| Modo                         | Operate: resultados visibles desde el primer render, sin entradas animadas de filas         |

## Introducción de página

Vale para las diez rutas de la casa (`/`, `/partidas`, `/objetivos`, `/puntuacion`, `/reglas`, `/participar`, `/objetos`, `/noticias`, `/historial` y `/overlay`). La portada no la usa: su titular es la identidad del torneo y conserva su escala propia. La ficha de participante tampoco: su identidad —el nombre del jugador— encabeza la ficha.

- Una sola escala, declarada en `.league-home` como tokens (`--page-title-size`, `--page-title-leading`, `--page-lead-size`, `--page-lead-measure`) y consumida por cada sección. Ninguna sección declara su propio cuerpo de titular.
- Titular: Cinzel 600 a `clamp(1.75rem, 1.15rem + 1.35vw, 2.25rem)` —36px desde 1440px, 28px en móvil—, interlineado 1,16, interletraje -0,01em y `text-wrap: balance`.
- Entradilla: Inter de 15px, interlineado 1,7, color secundario y medida máxima de 65ch. Ni más ancha ni más estrecha que eso: si una frase no cabe, se acorta; no se inventa copy.
- Separación: 10px entre titular y entradilla; 28px entre la introducción y el contenido (20px en móvil). Cuando hay un segundo párrafo —los enlaces de apoyo de `/participar`— lo separa un filete, no otra superficie.
- La introducción vive **encima** de la rejilla de la sección, a todo el ancho útil. El carril lateral —192px en la portada, 208px en el documento informativo— se reserva al índice, los recuentos, la leyenda y los enlaces: no lleva prosa, porque a esa anchura cualquier párrafo cae a dos o tres palabras por línea.

## Documento informativo

Una sola forma para las páginas que se leen: `/reglas`, `/puntuacion`, `/noticias` y una noticia suelta (`/noticias/<slug>`). La portada, el catálogo de objetivos, el formulario de inscripción, los feeds de objetos y de puntos, las partidas y la ficha de participante conservan su composición propia.

- Introducción común: el `h1` y la entradilla de «Introducción de página», a la izquierda del documento.
- Rejilla de 1040px de ancho máximo, centrada: carril de 208px a la izquierda y columna de lectura a la derecha, con 32px entre las dos. El índice va a la izquierda; no hay columna de índice a la derecha en ninguna de las cuatro.
- Carril: «En esta página» con las secciones reales del documento y `aria-current` en la que se está leyendo. En `/noticias` y en la noticia suelta el carril es el archivo: fecha corta de Madrid y titular de cada noticia publicada, con `aria-current` en la que se está leyendo (en el listado, la destacada).
- Por debajo de 1024px el carril se pliega en el desplegable nativo de siempre, con el mismo rótulo —«En esta página», o «Noticias» en la gaceta— y la misma lista.
- Superficie de lectura única: tinta plana, sin tarjeta, de 72ch como máximo, Inter de 15px e interlineado 1,8. Los bloques se separan con un filete de 1px y 32px de aire (28px en móvil). Los enlaces del texto van subrayados.
- Titular de sección: `h2` en Inter 19px/1,3, peso 650, con el icono de la sección a su izquierda cuando lo tiene, sin caja ni filete propios. Es el mismo en las cuatro páginas y también en los `h2` del cuerpo de una noticia; el `h3` es Inter de 16px. Las cifras y los iconos que acompañan a un titular son tipografía, no una placa.
- Lo que cada página añade dentro de la lectura: el reglamento, sus secciones normativas; la puntuación, el resumen de cifras arriba —una banda cerrada por un filete superior y otro inferior, con las tres columnas separadas por filetes verticales de filete a filete, que abre la lectura— y las notas al margen con filete, y el total partido en dos filas de datos —permanentes y temporales— cerradas por filete, con una nota de una línea; la gaceta, la destacada abierta sobre la tinta, cerrada por un filete cuando no tiene archivo debajo, y el archivo en filas separadas por filetes.

## Composición y densidad

- Evita tarjetas dentro de tarjetas en todo el sitio. Usa una sola superficie por bloque y organiza su contenido con títulos, espaciado, filas o separadores. Reserva el tratamiento de tarjeta para bloques independientes. Las cifras y los iconos que acompañan a un titular son tipografía, no una placa: sin filete ni relleno propios.

- Desde 1440px: marcador del torneo a la izquierda (192px, 439px de alto), clasificación central y actividad a la derecha (208px). Identidad con escudo transparente; panorama adaptado del Sacro Imperio Romano debajo de la navegación y detrás del comienzo del contenido, sin duplicarlo dentro de la identidad.
- De 1100 a 1439px: el marcador pasa a banda compacta sobre la tabla —identidad a la izquierda con el escudo a 96px, fase y datos a la derecha, cerrada por un filete— y el contador se encoge a tres celdas de 18px. Actividad a la derecha.
- Por debajo de 1100px: una columna; identidad y fase en la primera fila, contador, calendario y enlaces apilados, después la clasificación y la actividad. El orden del DOM mantiene primero la tabla y después los enlaces de apoyo.
- Móvil: escudo de 64px y fase al otro lado de la identidad; contador a todo el ancho (22px) y calendario en tres columnas, sobre la tabla. El refresco de datos se monta una sola vez.
- Tabla continua de fondo neutro y separadores finos. Filas de 44px en escritorio y 52px en móvil; altura uniforme con independencia de emisión o podio.
- Columnas: puesto, jugador, puntos totales, V / D, Elo y expansión. Victorias y derrotas permanecen visibles en móvil, con etiqueta accesible completa. Reutilizan los colores del detalle: victorias verdes y derrotas rojas si son mayores que cero; separador y cero neutros. En móvil Elo pasa al detalle. Nombre de 15px en escritorio; puntos de 19px. Puestos planos con color discreto para los tres primeros.
- Sin avatares, banderas de fondo, placas de puesto, halo del puntero ni observadores que oculten filas. La bandera pequeña junto al nombre se conserva.
- Identidad de una línea: nombre truncable con nombre completo accesible, bandera, iconos de los objetos activos —rojo si porta una desventaja, tono secundario si puede lanzarlo—, punto de partida y canales que emiten. Alias y canales registrados completos en el detalle. Sin objetos no aparece hueco ni marcador.
- Elo: emblema de 22×26px junto a la cifra; sin nombre de división visible. Una clasificación ausente se muestra con `—`.
- Actividad: «Partidas en juego» primero, seguido de «En directo» con hasta cinco participantes que emiten ahora, una entrada por jugador y ordenados de más a menos espectadores de Twitch, con los desconocidos al final. Todas las entradas comparten la misma estructura: un bloque media de 16:9, el nombre del jugador, la audiencia de Twitch cuando hay dato real y los iconos de sus plataformas vivas. Si la audiencia es desconocida se omite su texto, sin mensaje ni cero inventado, y el hueco de esa línea se conserva para que el ritmo no cambie. No depende de los filtros de tabla.
- El bloque media es el enlace principal de la entrada y apunta a su plataforma prioritaria —Twitch, después Kick y YouTube—. Con Twitch enseña la miniatura; sin Twitch, el mismo panel de reserva con el glifo de la plataforma viva y el rótulo «En directo», nunca una captura falsa. Un multi-streamer ocupa una sola entrada y el resto de canales vivos siguen como icono-enlace con etiqueta accesible que nombra al jugador y la plataforma. Los vacíos y fallos de actividad se distinguen de una cifra cero confirmada.
- Las miniaturas se cargan bajo demanda en el navegador, sin tokens ni sondeo adicional; si fallan conservan una reserva, el nombre y el enlace. La previsualización de desarrollo usa arte local y no consulta canales ficticios.
- Sin flechas decorativas en enlaces ni botones: la flecha no codifica nada —hay enlaces a pestaña nueva sin ella y enlaces internos con ella—, así que se retira de todo el sitio. Solo se conservan las flechas con función: ordenación de la tabla (ArrowUp/ArrowDown), selector de posición del overlay (ArrowUpLeft/ArrowUpRight), el SVG de «volver arriba» y el CaretDown de los desplegables.
- Enlaces: el subrayado distingue un enlace en prosa del texto que lo rodea (WCAG 1.4.1) y la raya sigue ahí al pasar el puntero y al recibir el foco. La navegación, las tarjetas, los botones y las filas enlazadas no se subrayan. El reset del enlace vive en `@layer base`: sin capa ganaría a las utilidades de Tailwind y borraría el subrayado, que es justo lo que pasaba.
- Pie: misma rejilla y eje que el contenido (1360px, 1224px por debajo de 1440, 32px de relleno lateral; 12px en móvil). Marca y resumen a la izquierda, enlaces agrupados en dos columnas a la derecha, con 44px de alto y subrayado al pasar el puntero y al enfocar. El patrocinador cierra como línea discreta —banderín de 36px y «Con el apoyo de RealTeam»— separado por un filete. En móvil, una columna en orden marca → resumen → enlaces → patrocinador, separados por filetes y con aire inferior para que la barra fija no tape el último enlace.
- Objetivo de revisión, con zoom 100%, filtros cerrados y filas plegadas: al menos ocho filas a 1440×900, seis a 1366×768 y cuatro a 390×844.

## Filtros y navegación de resultados

- Una barra compacta: «Clasificación», búsqueda de jugador/alias/canal y botón «Filtros» con número de filtros activos. Sin barra de orden permanente.
- Escritorio: panel anclado de 320px en la capa superior nativa (`popover`), sin desplazar la tabla. Móvil: `dialog` modal inferior con foco protegido, fondo inerte y bloqueo de scroll; botón «Ver resultados» para cerrar.
- Un solo contenido y estado para ambas presentaciones: selección múltiple de divisiones con emblemas, «En partida», «En directo», orden y dirección. Cambios inmediatos; combinar actividad aplica AND.
- Escape, cierre y clic exterior cierran y devuelven foco al disparador. Escape de la lista de divisiones cierra solo esa lista. Flechas, Inicio/Fin y tabulador conservan su navegación.
- Chips extraíbles solo con filtros activos, además de «Limpiar». «Restablecer vista» borra búsqueda y filtros, vuelve a puesto ascendente y página 1; se activa ante cualquier cambio de la vista inicial. «Limpiar» en los chips conserva búsqueda y orden. El vacío filtrado permite limpiar búsqueda y filtros juntos.
- Cabeceras ordenables: puesto, jugador, puntos y Elo. Nuevos criterios numéricos comienzan descendentes; puesto y nombre, ascendentes. Valores nulos al final. Panel y cabeceras comparten estado. Las divisiones seleccionadas se combinan con OR entre sí y con AND respecto a actividad y búsqueda; cuentan como un único filtro.
- Filtrar, buscar y ordenar opera sobre toda la colección antes de paginar y vuelve a página 1. Páginas de 25, rango anunciado y navegación al pie. Las primeras 25 filas son legibles en HTML sin JavaScript.

## Navegación principal

- Siete destinos en este orden: Clasificación, Partidas en juego, Objetivos, Puntuación, Reglas, Objetos y Noticias. Las tres formas del rótulo —`label`, `tabLabel` y `homeLabel`— salen de `PUBLIC_NAVIGATION`, que también fija el orden.
- Desde 768px la navegación vive en la cabecera, sin desplazamiento horizontal. De 768 a 1099px ocupa una fila propia bajo la marca y las acciones (cabecera de 113px); desde 1100px comparte fila con ellas en una sola línea de 72px, con el cuerpo a 12px y 500px de ancho hasta 1200px, y a 13px y 586px desde 1201px.
- El historial de puntos no tiene destino propio y marca «Puntuación», de donde cuelga; la ficha de un participante marca «Clasificación», que es la tabla de la que sale. La barra de móvil aplica la misma correspondencia.
- Por debajo de 768px la nav sale de la cabecera y la sustituye la barra del pie. La que no toca se oculta con `display: none`, no con `sr-only`: cabecera y barra nunca conviven en el árbol accesible. Cada una lleva su propio `aria-label` —«Navegación principal» y «Secciones»— y ambas comparten `isSection` para marcar el destino activo con `aria-current="page"`.
- Cabecera compacta por debajo de 768px: una sola fila de 56px con la marca completa y «Inscríbete», sin el bloque de dos filas que gastaba la nav. El banderín del patrocinador solo cuelga desde `lg`, así que no tapa esa fila.
- Barra del pie: icono Phosphor de 20px y `tabLabel` a 11px, sobre tinta opaca y con filete superior. El destino activo suma al color de acento un filete de 2px en el borde superior; el objetivo táctil mide 52px de alto (54px en dos filas). Una fila de 53px desde 380px; por debajo, dos filas —cuatro y tres— de 109px, sin recortar ningún rótulo ni esconder destinos tras un desplazamiento.
- La barra reserva su franja: relleno inferior del contenido, relleno inferior del pie con el aire de la barra, `scroll-padding-bottom` en la raíz (80px, 136px en dos filas) y «Volver arriba» elevado por encima (`4.5rem`, `7.5rem` por debajo de 380px).

## Detalles y puntuación

- El botón de expansión anuncia jugador y estado con `aria-expanded` y `aria-controls`.
- Marcador del torneo, columna izquierda de la portada: un solo rail sin prosa, sin tarjetas y sin sombras, de 192px. De arriba abajo, identidad (escudo de 176px, «Liga Hispana» en Cinzel de 24px y «Age of Empires IV» de 13px), fase en oro —«Próximamente», «Liga en marcha», «Liga finalizada»— a 10px/650 con interletraje de 0,18em y filete superior, contador de tres celdas (días, horas, min: cifras tabulares de 28px, etiquetas de 9px, filetes arriba, abajo y entre celdas) con su nota de 10px («para que empiece» / «para que termine el torneo»), calendario en filas con aire —Participantes, Inicio y Cierre— con el rótulo a 10px en versalitas y el valor a 12px/500 alineado a la derecha, «Actualizado a las …» a 10px y, cerrando con un filete, «Puntuación» y «Objetivos» de 12px y 32px de alto, con subrayado al pasar el puntero y al enfocar. No explica cómo se puntúa: eso vive en la página de puntuación.
- Estados del marcador: sin contador (torneo terminado o ventana abierta ya arrancada) quedan la fase, el calendario y los enlaces; sin fecha de cierre la fila dice «Sin cierre»; sin lectura de la ventana no se pinta ninguna fila de fecha; con la clasificación degradada no se pinta la de participantes. La columna nunca inventa un dato para rellenar el hueco.
- Fechas del marcador: día y mes abreviado en Madrid («14 dic»), con el año solo cuando no es el año en curso.
- Detalle: Acumulados, Por liderato, partidas, victorias/derrotas, racha, Elo en móvil, alias, canales y tarjetas existentes de objetivos.
- Acumulados = `pointsByAchievements` (victorias, logros y bonos de eventos); Por liderato = `pointsByCompetitions` (objetivos competitivos actuales). Ambos son autoritativos de la clasificación v1.0, sin reconstruirlos en UI. La fila cerrada muestra solo el total. Nunca renombrar el antiguo reparto victorias/objetivos como si fuera esta división.
- La lectura usa `Standings.rows` y conserva el aviso de `pendingRuleSetVersion` cuando los puntos publicados siguen calculados con reglas anteriores.
- Objetivos de v1.0: descripción y tipo provienen de cada fila; `objectiveTitle` conserva repeticiones y `points` muestra lo cobrado. Pulsar abre bajo demanda la clasificación con `ObjectiveRankingDialog` y su tarjeta grande; carga y fallo tienen estados accesibles, sin respuestas tardías que reabran un diálogo cerrado.
- Tarjetas de objetivos: toda la superficie activa la ayuda y cambia fondo en 200ms al pasar o enfocar. `HomeObjectiveHelpProvider` admite una sola ayuda activa, con 160ms de margen para mover el puntero al tooltip. Foco, toque y Escape disponibles.
- Movimiento reducido: sin animación decorativa ni transición de hover; expansión inmediata. Canales en directo conservan el color de su plataforma y ayuda accesible.

## Estados y continuidad

- Esqueleto compacto, vacío, fallo y clasificación usan la misma composición responsive.
- Estado vacío público: bloque alineado a la izquierda, sin borde, radio, relleno ni alto mínimo; titular funcional en Inter de 19px, frase de 15px con 62ch de medida y, cuando la hay, una acción de texto subrayada. El icono es opcional y pequeño, en línea con el titular; se usa para distinguir un fallo de lectura, no para decorar un vacío. La elevación la declara el espacio, no una tarjeta.
- Avatar de jugador: mismo marco en toda la web, cuadrado o redondo según el contexto. Sin retrato se pintan las iniciales; también cuando la URL es una de las reservas de AoE4World o el navegador no puede cargarla. Nunca se enseña el icono roto del navegador.
- Previews solo en desarrollo: `loading`, `empty`, `unavailable`, `live` y `stress`; no leen ni escriben clasificación en base de datos. `stress` contiene 1500 jugadores deterministas y primeras filas con actividad variada.
- Fuera de previews no se inventan participantes, partidas, objetivos ni horas de sincronización. Una lectura fallida muestra recuperación y actividad no disponible.
- Sin nuevos premios, campañas ni anuncios inventados. Se conservan los banners de eventos y donaciones, el estandarte y crédito del patrocinador y la configuración de edición (nombre, emblema y acento), también en la portada.
- El menú principal navega en la misma pestaña. Los demás enlaces de cabecera y pie abren otra pestaña; el salto al contenido permanece en la página. Marca de cabecera: «La Liga Hispana».
- Inscripción mantiene su acabado dorado; navegación textual con subrayado de estado. La navegación sticky recupera su fondo azul opaco, sin imagen.
- El panorama aparece en una franja de 220px inmediatamente debajo de la navegación, a todo el ancho y detrás de la parte superior del contenido (160px en móvil). Dos velos de tinta lo funden, y los dos son opacos donde hay texto: uno vertical que oscurece la franja hacia abajo y acaba en tinta sólida al final, y otro horizontal que baña de tinta el tercio izquierdo —donde vive la introducción de página— y deja la ilustración a la vista en el resto. La medida del velo horizontal va en píxeles (700px sólidos, fundido hasta 1020px), porque la introducción empieza siempre a la misma distancia del borde; en móvil manda el vertical, más denso, con la franja como fondo de tinta y paisaje.
- El contenido empieza a 64px bajo la navegación en escritorio (+40px frente a la vista compacta) y 36px en móvil (+24px), dejando una banda ilustrada visible. La imagen no intercepta eventos ni se fija al scroll; el resto de la página es tinta sólida y la tabla permanece opaca.
- Contraste verificado sobre el píxel más claro que queda bajo cada zona de texto, a 1440 y a 390: el titular nunca baja de 6,3:1 y la entradilla de 6,4:1 (mínimo exigido, 4,5:1).

## Assets y criterio

- Escudo: `public/imagenes/portada/escudo-liga-hispana.webp`, WebP transparente 960×804px, extraído con ImageGen del material facilitado. Los textos son HTML.
- Panorama superior del contenido: `public/imagenes/portada/aoe4-hre-panorama.webp`, WebP 1920×320px (~211KB), sin transparencias, texto ni degradados integrados. Adaptación con ImageGen del [arte oficial del Sacro Imperio Romano](https://cdn.ageofempires.com/aoe/wp-content/uploads/2021/08/bg-age4-civ-hre-splash-right-desk.webp), referencia propiedad de Microsoft / World's Edge; no es el original oficial. Composición: paisaje completo, caballero y estandarte rojo a la derecha, en formato panorámico bajo. Exportado desde el generado 2172×724 con recorte vertical 90–452 y reducción a 1920×320. Se precarga desde el layout público (`PanoramaPreload`, un `<link rel="preload">` que React iza al `<head>`): es el elemento LCP y, al pintarse como `background-image`, sin la precarga no se descubría hasta tener el CSS aplicado.
- `frontend-design`: jerarquía y tipografía de competición. `impeccable` en modo Operate: reducir ruido, conservar funciones mediante detalle y verificar estados/responsive. El encargo explícito prevalece sobre patrones cinematográficos de las skills.

## Partidas en juego (`/partidas`)

- Comparte cabecera, pie, panorama y configuración de edición con la portada; la navegación marca «Partidas». Su CSS está limitado a `.league-matches`; la clasificación conserva su composición.
- Introducción de página arriba; orientación y recuentos compactos en el carril izquierdo —sin prosa—; panel principal con búsqueda, filtros y dos tarjetas por fila. Por debajo de 1100px, los recuentos pasan a una fila bajo la introducción; en móvil, una tarjeta por fila y equipos apilados.
- La ficha es una sola superficie en columna, de alto mínimo 300px (360px en móvil): mapa y banda de datos arriba, alineación anclada justo debajo y pie al ras: el aire de una fila estirada se queda antes del pie, no repartido alrededor del contenido. La rejilla estira cada ficha al alto de su fila, así que un 1v1 no encoge al lado de un 4v4 y un formato con más filas de jugadores crece junto a las de su fila. El esqueleto de carga reserva ese mismo alto.
- Mapa e imagen reconocible encabezan la ficha; formato y duración acompañan la alineación. Civilización, bandera, división del torneo y canales comprobados permanecen junto a cada jugador.
- «En directo» cuenta partidas con retransmisión; «Total» cuenta jugadores distintos de la liga en juego. Los nombres accesibles explicitan ambas medidas.
- Si hay Twitch confirmado, la ficha intenta cargar una miniatura pública desde el navegador al acercarse a la pantalla. Conserva el mapa ante fallo o redirección; la miniatura legible enlaza a Twitch en otra pestaña. Las previsualizaciones usan imágenes locales y no consultan canales ficticios.
- Dos equipos conocidos se muestran enfrentados: dos columnas de idéntico ancho (1fr), el «vs» en oro entre ellas y en mayúsculas de 12px. Los dos bandos comparten con el «vs» las mismas dos filas —rótulos arriba, jugadores debajo—, de modo que el «vs» se mide contra la fila de jugadores y no contra el bloque entero; con un solo jugador por bando se alinea además con la línea del nombre. En móvil, los bandos se apilan y el «vs» pasa a filete con la palabra en el centro. FFA y equipos desconocidos usan la alineación plana, sin inventar bandos. Mapa, nombre, civilización o perfil ausentes tienen una alternativa honesta.
- Formato, varias divisiones y emisión se combinan con AND; las divisiones seleccionadas se combinan con OR. La división debe aparecer en algún participante de la liga; el directo puede pertenecer a cualquiera de la partida.
- Buscar por jugador/canal/mapa, ordenar y filtrar se aplica a toda la colección antes de paginar en grupos de 12. Los cambios vuelven a página 1. Refresco conserva el estado local.
- Solo aparecen canales comprobados en directo. El pie de una ficha existe únicamente si ofrece el visor multi-stream; no añade mensajes repetidos sin acción.
- Enlaces de las fichas y acciones de contenido en pestaña nueva. Foco visible, selector nativo y divisiones con checkbox; Escape y clic exterior cierran el panel. Sin entradas decorativas de tarjetas; movimiento reducido estático.
- Vacío real, fallo y sin resultados usan el bloque compacto público, no una tarjeta centrada: mismo titular, misma frase y la acción como enlace subrayado. La carga conserva la estructura de fichas. Previews de desarrollo: ver [OPERACION.md](docs/OPERACION.md#previews-de-partidas).

## Catálogo de objetivos

- `/objetivos` comparte navegación y paleta con la portada, sin escudo decorativo ni hero. Introducción de página arriba; índice lateral en escritorio —solo botones y recuentos—; controles compactos y rejilla de una columna en móvil.
- Búsqueda por nombre, descripción o civilización combinada con grupo y clase. Buscar un hijo conserva su cabeza como contexto; las reglas de familia siempre usan el catálogo completo, independientemente del filtro.
- El contador indica coincidencias con los filtros y el total del catálogo, nunca objetivos alcanzados. Sin resumen de contadores duplicado. Las tarjetas y clasificaciones de objetivos omiten las iniciales de reserva cuando no hay avatar.
- Una familia —el logro global y sus subobjetivos— es **una sola superficie** azul tinta con filete de 1px y radio de 6px, sin sombra y sin halo: la cabeza arriba (emblema, título, cifra, nota de cómo puntúa la familia y la acción), un filete y una línea de contexto («Cada civilización · 25 subobjetivos», «Subobjetivos · 3») que anuncia que lo de abajo cuelga de ella, y debajo los hijos **sin caja propia**: fichas separadas por filete vertical, en el riel de civilizaciones, o filas cerradas por filete, en las familias de hazañas. El hover sube el fondo de la ficha y tiñe su título; el foco dibuja el anillo hacia dentro para que el recorte del riel no se lo coma.
- El riel conserva filtro de banderas, flechas, rueda, teclado y salto por civilización, con 36px de bandera en escritorio y 44px en móvil: por debajo de 600px las banderas pasan a una sola fila desplazable para que la familia no crezca a lo alto. Masterizando repite la misma superficie y el mismo riel sin cabeza propia, con su titular y su frase como encabezado.
- Las tarjetas sueltas del catálogo y las ventanas volteables conservan puntos, clasificación y progreso: tarjeta con halo dorado local discreto, foco visible y movimiento reducido.
- Presentación optativa `catalog` y CSS bajo `.league-objectives`: no modifica el detalle de participante. Carga, vacío, búsqueda sin resultados, fallo y participantes no disponibles son estados distintos. El catálogo vacío y la búsqueda sin resultados usan el bloque compacto público, con la acción como enlace de texto. Previews de desarrollo en `docs/OPERACION.md`.

## Objetos (`/objetos`)

- Comparte navegación, panorama y pie de portada; ámbito exclusivo `.league-objects`. Introducción de página arriba y la rejilla de las otras secciones: carril de 192px con el resumen, el acceso a la explicación, el selector, la leyenda y el enlace de puntuación; el feed a la derecha.
- «Cómo funcionan los objetos» y «Cómo se puntúa» son enlaces de apoyo con icono, sin caja: el primero abre la mecánica en una ventana modal, el segundo lleva a la puntuación. La explicación no cabe en el carril y no se convierte en prosa lateral.
- «Puntos / Objetos» es un selector de dos opciones sobre un filete inferior, sin caja contenedora. La activa se marca con el filete de oro; sigue siendo un enlace de ruta con `aria-current`.
- «Cómo se lee» y sus definiciones son texto: título, término y descripción, separados por espacio. El vacío y el fallo usan el bloque compacto público, con las acciones como enlaces subrayados.

## Historial de puntos (`/historial`)

- Comparte navegación, panorama y pie de portada; ámbito exclusivo `.league-history`. Es el feed hermano de `/objetos` y usa su misma rejilla, no el rail del documento informativo: es un listado con filtros, no una página que se lee de principio a fin.
- Introducción de página arriba —titular y entradilla con la escala común— y, debajo, carril de 192 px con el selector «Puntos / Objetos» sobre un filete y el enlace de apoyo «Cómo se puntúa»; el feed va a la derecha.
- Filtros de participante y rango de fechas en la barra de la casa, con controles de 44 px y foco dorado. La lista es un tablero de `#101d30` con el filete de cada ganancia; la frase del objetivo o del liderazgo se tiñe y la cifra de puntos va en Inter tabular y oro. El tamaño de página y la paginación cierran al pie.
- Vacío, sin coincidencias y base caída usan el bloque plano público con las acciones como enlaces subrayados; la carga reserva la forma real —introducción, carril, filtros, filas y pie— con movimiento reducido estático.

## Ficha de participante (`/detalle-jugador/<id>`)

- Comparte navegación, panorama y pie; ámbito exclusivo `.league-participant`. La cabecera marca la ruta como propia de la casa también en la pestaña de historial.
- La identidad no es una tarjeta: avatar, nombre en Cinzel, emblema de liga y perfil, y debajo una banda de tres cifras cerrada por filetes, con las columnas separadas por un filete vertical. Las cifras van en Inter tabular; el oro se reserva a los puntos totales (objetivos cobrados más bono de eventos). El atajo al overlay vive sobre la tinta, después de la identidad, no sobre el panorama.
- Dos vistas como dos rutas —Objetivos e Historial de puntos— con el control segmentado de la casa y `aria-current` en la activa. Las migas son dos niveles: Clasificación y el jugador.
- Objetivos: lectura plana con titulares funcionales en Inter de 19 px, secciones separadas por filete y sin placa alrededor del bloque. El índice horizontal «En esta página» conserva sus anclas. Las tarjetas son las del catálogo; la cifra de puntos es tipografía y no una placa. El resumen final es una banda de cifras, no una tarjeta.
- Historial: el mismo feed de `/historial` leído para un solo jugador, sin selector de participante y con el filtro de fechas. Comparte con él filtros, filas, paginación y estados.
- La ficha resuelve sus estados con la misma forma: esqueleto sin tarjetas, vacío público y base caída con salidas a la clasificación y a los objetivos.

## Overlay (`/overlay`)

- Comparte navegación, panorama y pie; ámbito exclusivo `.league-overlay` (`src/components/overlay-page.css`). No es un destino de la navegación: ninguna sección se marca como activa. El overlay que se graba en OBS (`/overlay/<id>`) vive fuera de este armazón y no cambia.
- Introducción de página con la escala común y, debajo, un taller de dos piezas: carril de 272 px con el selector —recuento, búsqueda de 44 px y lista de participantes con avatar, nombre, bandera y puntos— y el lienzo de OBS a la derecha, separados por un filete vertical.
- La fila activa se marca con el filete de oro a la izquierda, el nombre en oro y un tick; no hay placa ni fondo de tarjeta. La lista no se come la pantalla: alto máximo con desplazamiento interno (20 rem en móvil y tableta, 58 vh o 32 rem en escritorio) y debajo de 1100 px se reparte en columnas en vez de estirar cada fila.
- Vista previa: escenario 16:9 sobre tinta con una trama de puntos, sin fondos de captura ni marco de navegador. Dentro va la tarjeta real en su iframe, transparente, así que posición y tamaño se aplican al instante y las pruebas le llegan por `postMessage`. Por debajo de 640 px el lienzo crece hasta 21 rem: a 390 px de ancho, un 16:9 de 206 px no contiene una tarjeta de 263. La cabecera del bloque dice «Vista previa» y de quién es la tarjeta.
- Acciones: el campo con la URL absoluta y, a su lado, «Copiar URL» como acción principal en oro y «Abrir en una pestaña nueva» como secundaria, las dos de 44 px. El copiado confirma en el propio botón («Copiado» durante 2 s) y, sin permiso de portapapeles, selecciona el texto para copiarlo a mano.
- Pruebas agrupadas por tipo —Puntos, Meta y Objetos—, con los mismos rótulos que antes y la pérdida en rojo. Se desactivan sin participante, sin animaciones o mientras la vista previa no ha cargado; la comprobación de carga mira también el documento del iframe al montar, porque si carga antes de hidratar el evento no llega.
- Banda de ajustes cerrada por filetes: posición (rejilla 2 × 2), tamaño, qué mostrar y animaciones, separadas por filetes verticales en escritorio y por filetes horizontales al apilarse. Cierra con los pasos para añadir la fuente de navegador a OBS y el tamaño que toca según el ajuste.
- Móvil: selector, vista previa, URL, pruebas y ajustes apilados, controles de 44 px y sin desplazamiento horizontal. Vacío, base caída y carga usan la misma composición: el bloque plano público y un esqueleto con la forma real —introducción, carril, lienzo y banda— con movimiento reducido estático.
- La tarjeta que se graba en OBS conserva su composición y suma los objetos activos: el ranking enseña el icono de cada uno entre el alias y los puntos, en rojo si es una desventaja y en tono secundario si se puede lanzar. El alias sigue truncando y los puntos no se mueven.

## Acceso (`/login`, `/login/establecer-contrasena` y `/sin-acceso`)

- Estas rutas quedan fuera del armazón: no llevan navegación ni pie. Comparten la tinta, el azul heráldico, el oro y la tipografía de la casa, y presentan una tarjeta mínima centrada de 384 px con el emblema y el titular en Cinzel.
- Controles de 44 px y radio 4 px, etiquetas visibles, foco dorado visible, error en rojo y estado pendiente conservado. Las acciones de `/sin-acceso` se reparten en dos y se apilan en móvil.
- El panel es el mismo que abre la ventana interceptada dentro de la web pública: allí la capa y los tokens ya vienen del armazón, así que el contenido no se duplica ni diverge.

## Reglamento (`/reglas`)

- Modo Read con el documento informativo común: introducción de la casa, índice a la izquierda y lectura plana a 72ch. Sin escudo ni hero añadido.
- Índice lateral sticky desde 1024px, con sección activa y anclas existentes; en pantallas menores, índice desplegable nativo antes del documento. Foco visible y anclas separadas de la cabecera sticky.
- Calendario en filas dentro de la columna de lectura, con separadores y multiplicador destacado. Los estados vacíos y de indisponibilidad se muestran en línea.
- Estilos bajo `.league-rules`; navegación, panorama y pie compartidos sin modificar otras rutas.

## Inscripción (`/participar`)

- Comparte navegación, panorama y pie de portada; ámbito exclusivo `.league-participate`. Una sola columna centrada: la introducción —una sola frase: qué cuenta y que la organización revisa— encabeza el formulario con la medida común y debajo va el formulario, de 688px.
- Sin bloque de requisitos: cada condición se lee junto al campo que la exige, en su ayuda. El historial público y la vuelta con el mismo Profile ID van en la ayuda del Profile ID, con el enlace al reglamento; la obligación de declarar al menos un canal —y de que la organización comprueba la emisión— va bajo la leyenda del grupo de canales, que ya dice si es obligatorio u opcional. Los campos obligatorios los marca la leyenda, no una lista en prosa.
- Discord y los grupos de campos se separan con espacio y líneas, sin paneles anidados. Controles de 44px, etiqueta visible, ayuda y error enlazados con `aria-describedby` sin duplicar identificadores; estados OAuth, captcha, pendiente, éxito y cierre conservados.
- El cierre aparece antes de los campos y mantiene el identificador accesible del envío desactivado. Acciones y validación de servidor sin cambios.

## Noticias (`/noticias`)

- Comparte navegación, panorama y pie de portada; ámbito exclusivo `.league-news`. La cabecera marca «Noticias» también en las noticias sueltas (`/noticias/<slug>`).
- Modo Read con el documento informativo común: la introducción de la casa y, en el carril izquierdo, el archivo de noticias. La última publicada ocupa la primera posición del documento sin superficie propia —fecha, titular, entradilla y «Leer la noticia» sobre la tinta, con el pie cerrado por un filete cuando es el último bloque— y las anteriores van en un archivo separado por filetes, con fecha, titular y entradilla. Sin imágenes ni datos que la noticia no traiga.
- El hover de la destacada no pinta la superficie: cambia el titular y el color de «Leer la noticia», como el de una fila del archivo.
- El titular es el enlace de cada noticia, con su nombre accesible, y un pseudo-elemento lo estira hasta el borde de la tarjeta o de la fila: el blanco sigue siendo el bloque entero sin que la fecha y la entradilla entren en el nombre (2.5.3). El foco se dibuja sobre el titular.
- Fecha en el huso de Madrid con un filete de oro. El cuerpo del Markdown —párrafos, `h2`/`h3`, listas, citas, código y enlaces— se viste con la lectura común: 72 caracteres, Inter de 15px e interlineado 1,8; los `h2` llevan el mismo titular de sección y su filete; los enlaces van en oro con subrayado.
- La noticia suelta abre con vuelta a Noticias, titular y entradilla, y cierra con la misma vuelta; su lectura va en la columna derecha, con el archivo en el carril y la entrada leída marcada. Vacío y lectura fallida son estados distintos del mismo bloque compacto —icono, titular y una frase, alineados a la izquierda, sin tarjeta ni alto mínimo—; la carga usa un esqueleto con la forma real —introducción, carril y lectura— y movimiento reducido estático. El esqueleto de la noticia reserva además una pantalla de alto: el artículo siempre es más largo que el pliegue, y así el pie, que llega con el armazón, nace por debajo de la ventana y no se desplaza al entrar el texto. El listado no lo reserva, porque su contenido real puede ser más corto que una pantalla y bajar el pie sería peor que el salto.

## Admin (`/admin`)

El panel es la misma casa en modo Operate: no es un producto aparte. Vive en `src/app/admin/admin.css`, que redeclara dentro de `.admin-shell` los mismos tokens de la cara pública —tinta, azul heráldico, metal, oro, marfil y texto secundario— y deja `globals.css` intacto.

- **Ámbito**: `/admin` y sus pestañas (participantes, historial de puntos, alertas, actuaciones, objetos, historial de acciones, noticias) y la sección de administración. La web pública no hereda nada de este archivo.
- **Tipografía**: Geist en todo el panel, incluidas cifras y controles. Cinzel solo para la marca de la cabecera. El admin no carga Inter.
- **Armazón**: una sola fila de cabecera —marca, correo y Salir— y una fila de secciones debajo, con filete de oro en la activa, `aria-current` y un separador antes de Noticias/Administración. Desde 1024px las siete secciones caben en la fila; por debajo, la cabecera sigue en una fila y las secciones se pliegan en un desplegable nativo (`details`) cuyo resumen nombra la sección actual. No hay filas cortadas ni desplazamiento horizontal de navegación.
- **Eje y formas**: el contenido mantiene el ancho máximo de 1600px y 16px de relleno lateral. Paneles a 6px, controles a 4px, sin sombras. La elevación la declaran el filete y el espacio, como en la casa.
- **Jerarquía**: titular de página a 30px Geist 650 con interlineado 1,15, descripción a 15px con 68 caracteres, titular de sección a 19px 650 y cuerpo de tabla a 13px. Las cifras son tabulares.
- **Banda de cifras**: el resumen del torneo y el estado del sincronizador comparten una sola banda cerrada por filetes superior e inferior, con filete vertical entre las dos columnas desde 1024px y apilada por debajo. La única cifra que se destaca en oro es la que pide actuar (pendientes).
- **Filtros**: barra plana, sin tarjeta, cerrada por un filete inferior, con etiquetas de 12px encima de controles de 44px alineados en una fila (o en columna en móvil).
- **Tablas**: una sola superficie con filete superior e inferior, sin caja; cabecera pegada al techo del contenedor cuando la tabla desplaza en vertical desde 1024px, filas de 44px mínimo, hover tenue, cifras tabulares y `caption`/`scope`/`aria-sort` conservados. Las acciones de fila miden 44px de alto. En móvil la tabla desplaza en horizontal solo dentro de su contenedor, con degradado en el borde y el aviso «Desliza la tabla» únicamente cuando de verdad hay columnas fuera de la vista.
- **Bloques**: `SectionCard` conserva la tarjeta solo para formularios y paneles independientes; dentro, lo que agrupa es el titular y el filete, nunca otra caja. El relleno es de 16px para ganar densidad.
- **Avisos**: `Callout` es una línea compacta con icono y filete lateral de 1px, sin caja a sangre. El aviso de Discord va bajo el titular, no por encima, y no pesa más que el `h1`.
- **Estados vacíos y fallos**: siempre `EmptyState variant="flat"`, alineado a la izquierda, con la acción como enlace de texto.
- **Administración**: el `h1` de la sección es «Administración» y el submenú izquierdo nombra cada pantalla; las subpáginas no repiten su nombre en un `h2`. Su primer bloque es ya el formulario o el panel, con sus propios titulares de sección.
- **Submenú de Administración**: desde 1024px es un carril de 208px a la izquierda, con las pantallas agrupadas por lo que configuran —Torneo, Participación, Comunicación y Acceso—, el grupo rotulado en 12px sobre sus opciones y la activa con `aria-current` y filete de oro; cada opción mide 44px de alto. Por debajo se pliega en el desplegable nativo de `details`, cuyo resumen nombra el grupo y la pantalla actual, así que saber dónde estás no depende de abrirlo. Sin desplazamiento horizontal ni filas cortadas.
- **Formularios de Administración**: un solo guardado por bloque, en el pie de su `SectionCard` o en una fila cerrada por filete al final del formulario; botones de 44px, resultado en `role="status"` siempre presente y `PendingButton` mientras la acción viaja. Los interruptores son filas cerradas por filete dentro de la tarjeta; las casillas van en su rejilla. Ni unos ni otras se meten en otra caja. Las fechas nativas (`datetime-local`) conservan su control y solo cambian de forma.
- **Cuentas del panel**: la lista de administradores es una tabla a sangre bajo un titular de sección y su recuento; en pantalla estrecha el estado y la fecha de alta bajan a la celda del correo para que la acción no quede fuera de la vista.
- **Documento y detalle**: las pantallas de detalle (actuación, alta de actuación) comparten el mismo eje, banda de datos con filetes y avisos compactos; los formularios van a una columna cuando no hay ancho.
- **Accesibilidad**: foco visible de oro en todo el panel, controles con etiqueta real, secciones con `aria-current`, cabeceras de tabla con `scope`, y contraste AA sobre tinta y azul heráldico.
