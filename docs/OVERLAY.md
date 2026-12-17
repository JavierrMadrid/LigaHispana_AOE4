# Overlay del directo

Tarjeta para superponer al juego mientras se retransmite el torneo. Se abre en una fuente de
navegador de OBS y se actualiza sola: no hay escenas ni temas. La posición, el tamaño, las secciones
y las animaciones se eligen en `/overlay` y viajan en la URL del overlay.

## URLs

| Ruta | Qué es |
|---|---|
| `/overlay` | El configurador: elige un participante, ajusta la tarjeta, previsualiza y copia la URL. |
| `/overlay/<profileId>` | La tarjeta del directo de ese participante. `profileId` es el identificador de AoE4World. |

La ruta del overlay no lleva cabecera, pie ni scroll, y su documento es **transparente**: está pensada
para grabarse encima del juego, no para abrirse como una página normal.

El configurador tiene dos piezas: el selector de participantes a la izquierda y la vista previa a la
derecha, sobre un lienzo 16:9 con la tarjeta colocada como quedará en OBS. Debajo van la URL con sus
acciones —copiar y abrir—, las pruebas de cada animación y la configuración de la tarjeta junto a los
pasos para añadirla a OBS. En el teléfono el lienzo crece de alto lo justo para que la tarjeta se vea
entera.

## Configuración

La configuración viaja en la URL del overlay. El configurador de `/overlay` solo añade los parámetros
que no están en el defecto, así que la URL de una tarjeta sin cambios sigue siendo la corta; los
demás se pueden escribir a mano para OBS. Un valor desconocido cae al defecto en vez de romper.

| Parámetro | Valores | Defecto |
|---|---|---|
| `posicion` | `tr`, `tl`, `br`, `bl` | `tr` |
| `tamano` | `compacto`, `normal`, `grande` | `normal` |
| `secciones` | `ambas`, `ranking`, `objetivos` | `ambas` |
| `animaciones` | `0` desactiva; `1` o `true` activan | activas |

- **Posición**: la esquina donde se ancla la tarjeta. Por defecto, arriba a la derecha.
- **Tamaño**: escala la tarjeta sin cambiar su ancho base; la esquina de anclaje no se mueve.
- **Secciones**: `ranking` oculta los últimos objetivos, `objetivos` oculta la clasificación y
  `ambas` enseña las dos.
- **Animaciones**: desactivadas, la tarjeta no sustituye la vista fija (clasificación u objetivos) por
  los eventos y deja de avanzar la cola.

## Qué muestra

| Vista | Contenido |
|---|---|
| Ranking | El puesto, el nombre y los puntos del jugador y de sus vecinos: uno por arriba y otro por abajo; en un extremo, los dos del lado disponible. Junto al alias van los iconos de **todos** sus objetos activos, antes de los puntos: en rojo si la desventaja está activa (recibida o devuelta) y en verde si está pendiente de lanzar; el origen (`ganado` o `recibido`, que publica la API) permite distinguir si lo ganó o se lo lanzaron. Los objetos ganados pendientes de lanzar del mismo tipo y la misma desventaja se agrupan en un solo icono con un contador `×2`, `×3`…; los del mismo tipo con desventajas distintas salen en iconos separados. Las desventajas activas salen una a una. Si hay muchos iconos envuelven en varias líneas y la fila crece de alto. El texto accesible del icono describe el papel, el origen, la desventaja concreta y, en un grupo, el contador. Sin objetos la fila no cambia y el nombre sigue truncando. La fila propia va con filete y sombreado. |
| Últimos objetivos | Hasta tres hitos recientes (solo `cumplido` y `progresado`, sin repetir objetivo) y **vigentes**: reflejan el estado actual del jugador, así que cuando una racha se rompe y su progreso vuelve a cero el hito viejo desaparece hasta que vuelva a avanzar. Los cumplidos llevan un tick; el progreso numérico (`2/3`, `8/8`) se mantiene en ambos casos. No hay etiquetas de «Cumplido» ni «Progreso». |
| Animación | Cada evento que cobra (o deja de cobrar) tiene dos pasos: la ficha del objetivo y su recompensa. La ficha lleva icono, tick, nombre y descripción; las metas añaden el progreso (`3/3`) y los lideratos, «1º» («2º» si se pierde). La recompensa cambia la ventana a «Recompensa:» con lo que da el evento (+2 por una victoria, el premio de una meta); en un liderato avisa de que son temporales. Un liderato perdido cambia el tick por una X roja y la recompensa por «Pérdida:» con el importe en negativo y en rojo. El avance parcial de una meta no interrumpe. Con las dos secciones el cuerpo reserva 13 rem, así que la ventana no cambia de tamaño entre pasos; con una sola, la tarjeta se ajusta a su contenido y solo crece mientras dura el evento. |
| Animación de objeto | Recibir, lanzar o que se lo devuelvan también se anima en dos pasos. La ficha lleva el antetítulo del sentido («Has recibido», «Has lanzado», «Se ha devuelto»), el glifo del objeto, su nombre, «Desventaja: …» (se omite si el catálogo ya no la conoce) y la línea del contrario («De Vortix», «Se aplica a Vortix», «Iba para Vortix»; «Premio del día» en un recibido sin contrario). La consecuencia cierra con una frase: las partidas no puntúan hasta cumplirla, ya no lo tiene y vuelven a puntuar, o la desventaja se queda y el objeto se pierde. Comparte la ventana de 13 rem y el mismo comportamiento al crecer con una sola sección. |

Los objetivos se celebran según su reparto: los **directos** (`victorias`, `imparable`, los
`maestro-<civ>`) en cada avance, porque cobran por unidad; las **metas** (`imbatible`,
`lider-<civ>`, las hazañas) al completarlas; y los **lideratos** (las competiciones) al ponerse
primero o al dejar de estarlo.

Los objetos se animan con los tres eventos que publica [`/api/v0/objetos`](./API-OVERLAY.md#objetos)
para el jugador retransmitido: que lo recibe (se lo lanzan o gana el premio del día), que lo lanza y
se aplica al rival, y que lo lanza y se le devuelve. Comparten la cola con los objetivos y se
reproducen en orden cronológico, con los mismos tiempos: 4 s de ficha y 3 s de consecuencia. El feed
se pide en cada sondeo, en paralelo con la clasificación, y es tolerante a fallo: si no responde, no
hay eventos nuevos y nada más de la tarjeta cambia.

En el configurador, «Probar puntos», «Probar meta», «Probar 1º» y «Probar pérdida» reproducen cada
animación de objetivo, y «Probar objeto recibido», «Probar objeto lanzado» y «Probar objeto devuelto»
las de objeto (cada una con un objeto distinto, para ver los tres glifos); ninguna cambia nada del
torneo.

La primera carga **no anima**: siembra el estado —objetivos y objetos— y solo anima lo que llegue
después. Las animaciones salen en el primer sondeo que ve un evento nuevo, es decir, hasta 30 s
después de la pasada del sincronizador que lo anotó (una cada 1-3 minutos). La marca de la tarjeta
es el emblema y el nombre de la edición activa; si la configuración no se puede leer, usa el emblema
y el oro de la casa.

## Añadirlo en OBS

1. Añade una fuente de **Navegador** a la escena.
2. Pega la URL de `/overlay/<profileId>` con la configuración que hayas elegido.
3. Ajusta el tamaño de la fuente al del overlay (tabla de abajo).
4. No añadas fondo: la página ya es transparente.
5. Activa «Refrescar el navegador cuando la escena se active».
6. La tarjeta se actualiza sola cada 30 segundos.

| Tamaño | Resolución de la fuente |
|---|---|
| Compacto | 360 × 320 |
| Normal | 400 × 360 |
| Grande | 460 × 400 |

Si el overlay va a pantalla completa, usa **1920 × 1080**.

Por defecto la tarjeta se ancla arriba a la derecha; `posicion` la lleva a cualquiera de las cuatro
esquinas. En OBS se puede mover o recortar como cualquier fuente.

## Actualización

| Aspecto | Comportamiento |
|---|---|
| Sondeo | Cada **30 s** contra `/api/v0`; cada respuesta de `/clasificacion` sustituye el mapa de objetivos por la foto actual completa. |
| Recálculo del torneo | Al final de cada pasada del sincronizador que trae algo nuevo (una cada **1-3 min**); pedir más a menudo no adelanta el dato. |
| Pestaña oculta | El sondeo se pausa y se reanuda al volver a la escena. |
| Primera carga | Se siembra sin animar. |
| Catálogo y participantes | Se refrescan cada 20 sondeos (≈ 10 min), no en cada uno. |
| Fallo de red | Reintento con espera creciente (30, 60 y 120 s) conservando los últimos datos. |
| Feed de objetos | Se pide en cada sondeo, en paralelo con la clasificación. Si falla, no hay eventos de objeto nuevos y el resto de la tarjeta no cambia. |

## Pendiente de revisar

- **Participante aprobado con el overlay ya abierto**: si se aprueba a alguien mientras el overlay
  está abierto, su fila puede aparecer con el `profileId` en lugar del alias (y sin bandera ni avatar)
  hasta el siguiente refresco de participantes (hasta ~10 min), porque el ranking cae al id cuando no
  está en el mapa. Recargar el overlay lo resuelve. Revisar cómo refrescar los participantes al
  detectar en la clasificación un id que no está en el mapa, para no tener que recargar.

## Estados y errores

| Estado | Qué se ve |
|---|---|
| Cargando | La marca y un aviso discreto. |
| `not-found` | El identificador no corresponde a un participante aprobado. |
| `unavailable` | La clasificación no responde; hay botón «Reintentar». |
| Reconectando | El subtítulo de la cabecera lo indica; los datos siguen a la vista. |
| Identificador inválido | La URL no tiene forma de `profileId`; la tarjeta lo explica. |

El contrato de datos está en [`API-OVERLAY.md`](./API-OVERLAY.md) y
[`openapi-overlay.yaml`](./openapi-overlay.yaml).
