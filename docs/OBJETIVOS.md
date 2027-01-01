# Objetivos

Los **122 objetivos** del torneo, que reparten puntuación extra sobre la clasificación. Es el catálogo
funcional: qué mide cada uno, cuántos puntos da y **quién lo cobra**. La puntuación base está en
[`docs/PUNTUACION.md`](./PUNTUACION.md); aquí solo están los objetivos. El catálogo es el del código,
pero el ruleset puede **desactivar** objetivos de una edición a otra (ver
[Desactivar un objetivo](#desactivar-un-objetivo)).

## Competición y logro

Hay **dos formas de cobrar**, y es la diferencia de fondo de este catálogo:

- **Competición** (`competition`): *winner-takes-all*. Lo cobra **una sola persona**, la que va
  primera. Un único poseedor.
- **Logro** (`achievement`): lo cobra **todo el que cumple la condición**. Puede ser binario (se
  cumple o no), con tope (`imparable`: 1 punto por día, hasta la duración de la ventana del torneo),
  **por unidad** (`maestro-<civ>`: 1 punto por victoria, hasta 5) o **sin tope** (`victorias`: paga
  los puntos por victoria de la regla activa por cada victoria). **No hay poseedor único.**

Se resuelven sobre las mismas partidas que puntúan, así que el corte de inscripción de cada jugador
también les aplica: un alta a mitad de torneo no puede ganar un objetivo con partidas anteriores. Una
victoria con la desventaja de un objeto **activa** (recibido o devuelto; no por ganar el objeto) cuenta
para **todos los objetivos menos `victorias`** (ver [Objetos](#los-objetos-no-son-objetivos)). El catálogo está en código
(`src/lib/objectives.ts`) y la web lo lee con `getObjectives()`.

En la clasificación, los puntos de un logro se publican como **permanentes** y los de una competición
como **temporales** (puede cambiar de dueño hasta el cierre): ver [`PUNTUACION.md`](./PUNTUACION.md).

## Grupos

| Grupo | Competiciones | Logros | Objetivos |
|---|---|---|---|
| Actividad | 1 | 2 | 3 |
| Racha | 1 | 2 | 3 |
| Hazañas | 0 | 9 | 9 |
| Formatos | 4 | 0 | 4 |
| Civilizaciones | 25 | 78 | 103 |
| **Total** | **31** | **91** | **122** |

## Competiciones (winner-takes-all, un poseedor)

| Objetivo | Puntos | Métrica | Condición |
|---|---|---|---|
| Bienhadado | 100 | racha | La racha de victorias seguidas más larga. |
| Loco por ganar | 25 | partidas | Quien más partidas clasificatorias ha jugado. Sin mínimo. |
| Dominador `<civ>` (×25) | 75 | victorias | Quien más victorias tiene con esa civilización. Sin mínimo. |
| Rey del 1v1 / 2v2 / 3v3 / 4v4 | 90 | victorias | Quien más victorias tiene en ese formato. |

- El `id` de `masterizando-*` es el de AoE4World de la civilización (`masterizando-japanese`), que es
  lo que guarda `Match.civ`. El catálogo con los nombres en español es `src/lib/civs.ts`.
- El formato sale del `kind` de la partida (p. ej. `rm_2v2`) y, si no está, del `leaderboard`; una
  partida cuyo formato no se pueda determinar no entra en ningún `rey-*`.
- Las partidas con civilización **aleatoria** quedan fuera de los objetivos de civilización (no de los
  demás). El interruptor es `countRandomizedCivs` del ruleset.
- En caso de empate lo cobra quien alcanzó esa cifra antes (desempate 2, ver
  [Desempates](#desempates-dentro-de-un-objetivo)); la tarjeta lo dice en su descripción.

## Logros (cobra quien cumple)

| Objetivo | Puntos | Condición |
|---|---|---|
| Imparable | 1 por día, tope = días de la ventana | Al menos una partida clasificatoria cada **día natural** (Europe/Madrid). |
| Victorias | `pointsPerWin` por victoria, sin tope | Cada victoria clasificatoria. Es el objetivo que paga las victorias del torneo. |
| Imbatible | 32 | Conseguir una racha de 5 victorias seguidas. |
| Ansioso | 6 | Encadenar 3 partidas clasificatorias seguidas con 120 APM o más. |
| Tira y afloja | 24 | Completar los dos retos de abajo: Agresor (partidas cortas) y Estratega (partidas largas). Es la cabeza de sus dos subobjetivos. |
| Agresor | 24 | Ganar al menos 3 partidas de menos de 10 minutos. |
| Estratega | 24 | Ganar al menos 3 partidas de más de 20 minutos. |
| Avance relámpago | 9 | Completar los tres avances relámpago (Feudal, Castillos e Imperial). Es la cabeza de los tres subobjetivos de abajo. |
| Avance relámpago: Feudal | 3 | Llegar a la Edad Feudal antes de 4 minutos en una partida clasificatoria. |
| Avance relámpago: Castillos | 6 | Llegar a la Edad de los Castillos antes de 9 minutos en una partida clasificatoria. |
| Avance relámpago: Imperial | 9 | Llegar a la Edad Imperial antes de 16 minutos en una partida clasificatoria. |
| Defensor del pueblo | 12 | Terminar una partida de 15 minutos o más perdiendo menos de 3 aldeanos, menos de 2 aldeanos dorados y ningún aldeano montado. |
| Por tierra y agua | 41 | Jugar al menos 3 partidas en **cada** mapa del pool activo. |
| Polifacético | 134 | Ganar al menos 3 partidas con **cada una** de las 25 civilizaciones. |
| Líder `<civ>` (×25) | 9 | Ganar al menos 3 partidas con esa civilización. |
| Jugón | 69 | Jugar al menos 3 partidas con **cada una** de las 25 civilizaciones. |
| Acólito `<civ>` (×25) | 5 | Jugar al menos 3 partidas con esa civilización. |
| Maestro de todas las civilizaciones | 50 | Ganar al menos 5 partidas con **cada una** de las 25 civilizaciones. |
| Maestro `<civ>` (×25) | 1 por victoria, tope 5 | Cada victoria con esa civilización; el `points` de la tarjeta (5) es el máximo. |

- `victorias` **no tiene premio propio**: cada victoria vale lo que diga `pointsPerWin` del ruleset (hoy
  2). Es la única fuente de lo que vale una victoria, así que un `objectives["victorias"]` retocado en
  `Setting` se ignora. Su `points` en el catálogo (2) es documental.
- **`imparable` se adapta a la duración del torneo**: paga 1 punto por día natural jugado con un tope
  igual al número de días de la **ventana del torneo** (`ruleset.window`, redondeado al día más
  cercano). Una edición de 7 días tiene tope 7 y reparte como mucho 7 puntos; una de 14, tope 14. El
  `objectives["imparable"]` guardado en `Setting` se ignora, igual que el de `victorias`, porque el
  tope siempre sale de la ventana (el 14 del catálogo es solo el respaldo cuando la ventana está
  abierta o no se puede leer).
- Los importes son enteros porque `PlayerScore.total` es entero y el panel solo admite enteros: 41 y 5
  son los valores redondeados de 40,5 y 4,5; 134 y 69 son los importes pactados para el extra por
  totalidad de Polifacético y Jugón.
- En `agresor`/`estratega` las partidas sin duración quedan fuera. Umbrales: `< 600 s` y `> 1200 s`.
- **`ansioso`, los tres `avance-relampago-*` y `defensor-del-pueblo`** salen del **resumen de partida**
  (APM, tiempos de edad y pérdidas), que vive en el sitio de AoE4World —no en su API— y el worker pide
  aparte y guarda en `Match`. Una partida
  **sin resumen** (`apm` nulo) no cumple ninguna hazaña, aunque guarde ceros y edades de un resumen vacío
  antiguo, y **corta** la racha de `ansioso`: un umbral sobre un dato que no existe no se puede afirmar. `ansioso` publica su racha actual (métrica `racha-partidas`, la de
  partidas seguidas por APM) y los tres `avance-relampago-*` y `defensor-del-pueblo` el recuento de
  partidas que consiguen la hazaña (métrica `partidas`): ese recuento es su valor de ranking, con umbral 1.
  La cabeza `avance-relampago` no mira partidas, sino cuántos de esos tres subobjetivos están completos
  (métrica `subobjetivos`). Cómo se consigue, en
  [`OPERACION.md`](./OPERACION.md#resumen-de-partida).
- **Rachas progresivas (`imbatible` y `ansioso`):** mientras el logro no está conseguido, el valor del
  ranking y del progreso es la **racha actual** del jugador (victorias seguidas en `imbatible`; partidas
  seguidas con APM ≥ 120 en `ansioso`). Al romperse (una derrota, APM bajo o partida sin resumen) baja a 0
  y vuelve a empezar desde la racha actual. Una vez alcanzado el umbral (5 victorias o 3 partidas), el
  premio fijo se conserva aunque después se rompa la racha y el valor queda en el umbral para mostrar el
  logro como conseguido. `bienhadado` no cambia: sigue siendo la racha de victorias más larga del torneo.
- En `imparable` el valor del ranking es el número real de días; los puntos van con el tope de la
  ventana (7 en una edición de 7 días). Las **repeticiones** que publica la web también son los días
  reales ("20 x Imparable +7" con una ventana de 7 días).
- Las partidas con civilización aleatoria no cuentan para los objetivos de civilización.
- En la familia **Maestro** el subobjetivo cobra **por unidad**: 1 punto por victoria con esa
  civilización, hasta 5. El padre es un **bonus extra**, no el total de la familia: paga 50 solo cuando
  las 25 civilizaciones tienen al menos 5 victorias. La familia reparte 25 × 5 + 50 = 175 puntos
  nominales. Los hijos se modelan con `pointsPerUnit` en el catálogo.

### Familias

`polifacético` es la cabeza de los 25 `lider-<civ>`, `jugón` lo es de los 25 `acolito-<civ>` y
`maestro` de los 25 `maestro-<civ>`: son los logros globales de cada familia de civilización. Se
modelan con un campo `parent` en la definición (la cabeza tiene `parent: null`; cada hijo apunta a su
cabeza) y la interfaz los agrupa en un bloque. En `/objetivos` el bloque es **una sola tarjeta**: la
cabeza arriba, un filete con la línea de contexto (`Cada civilización · 25 subobjetivos`) y debajo
sus subobjetivos sin caja propia, como fichas separadas por filete dentro del riel. La tarjeta
explica el reparto del conjunto —lo que da cada subobjetivo y lo que suma completarlos todos con el
global— a partir de sus `points` y del número de hijos. En los hijos con `pointsPerUnit` el `points` es el **premio máximo**, así que la tarjeta no lo
anuncia como premio cerrado: la placa de cada subobjetivo enseña el pago por unidad (`+1 · puntos por
victoria`) y la nota de la cabeza dice cuánto paga cada victoria y hasta cuánto, además del extra por
completar la familia («Cada civilización: 1 punto por victoria, hasta 5 (Maestro). Completar las 25:
+50 extra»).

Una familia no tiene por qué ser de civilizaciones: las **familias de hazañas** agrupan objetivos del
grupo Hazañas. Hay dos hoy:

- **`avance-relampago`** agrupa las tres hazañas `avance-relampago-feudal`, `-castillos` e
  `-imperial`, que siguen cobrándose por separado (3, 6 y 9 puntos) y suman **9 más** cuando un
  jugador completa las tres.
- **`tira-y-afloja`** agrupa `agresor` (partidas cortas) y `estratega` (partidas largas), que siguen
  cobrándose por separado (24 cada uno) y suman **24 más** cuando un jugador completa los dos.

La cabeza de una familia de hazañas cobra, por tanto, un extra por totalidad: paga una vez por
jugador y solo con todos los hijos cumplidos, igual que el bonus de `maestro` con las 25
civilizaciones. Su métrica es `subobjetivos` (cuántos hijos lleva completados, de 0 al número de
hijos) y no es una competición: cada jugador que cierra la familia cobra el extra. En `/objetivos` el
bloque es la misma tarjeta única: la cabeza, un filete con `Subobjetivos · N` y, debajo, sus hijos en
filas cerradas por filete —sin riel ni filtro de banderas, que no hay civilización que filtrar—, con
la nota de la cabeza diciendo lo que suma completarlos. En la ficha de un participante, la cabeza y sus hijos se leen como objetivos
individuales, en las secciones de siempre: tampoco allí hay carrusel.

La tarjeta de la cabeza de una familia de **civilización** añade además el detalle por civilización:
la **lista más corta de las dos**
—las hechas o las que quedan— con la bandera de cada una y la cifra en partidas (Jugón) o victorias
(Polifacético y Maestro). La ventana volteable la lista entera, en el resumen frontal y en la cara de
clasificación. En la ficha de un participante la cabeza sigue en las secciones y sus hijos van en un
carrusel por familia, **dentro de "Al alcance"** y tras sus tarjetas individuales, ordenados de mayor
a menor porcentaje de consecución. La placa de puntos de esa ficha enseña lo **cobrado** y, mientras
el jugador no haya ganado ninguna, el precio de la próxima victoria (1 · puntos por victoria): el
máximo nunca se lee como si estuviera en su haber.

Los 25 `masterizando-<civ>` no forman familia —no tienen cabeza que los agrupe—, pero en `/objetivos`
se leen igual: la misma superficie con el titular «Dominación» y su frase como encabezado, la línea
`Cada civilización · 25 competiciones` y un riel con el mismo filtro de banderas y la misma
navegación, con cada ficha abriendo la clasificación de esa civilización.

## Desactivar un objetivo

El ruleset (`Setting["scoring.ruleset"].disabledObjectives`) puede apagar objetivos del catálogo, uno a
uno y por su `id`. Un objetivo apagado:

- **no se computa**: `computeObjectives()` se salta su definición antes de calcular candidatos;
- **no se publica**: no aparece en `/objetivos`, ni en la ficha de un participante, ni en el snapshot
  (`Setting["scoring.objectives"]`, que se reescribe porque cambia su huella);
- **no reparte puntos**: nadie lo cobra, así que el total de la clasificación sale de los **activos**;
- **pierde sus eventos**: `ObjectiveEvent` (logros) es un espejo de lo que se cobra hoy, así que la
  reconciliación borra las filas del objetivo apagado; y si era una **competición**, su poseedor
  desaparece del cómputo y el registro de liderazgos (`ObjectiveLeadEvent`) anota una `LOST` para el
  que la tenía.

Apagar la **cabeza** de una familia (`polifacetico`, `jugon`, `maestro`, `avance-relampago`,
`tira-y-afloja`) no apaga a sus hijos: la familia es una agrupación de la interfaz, no una
dependencia, y cada objetivo se apaga por su id. Un id que no exista en el catálogo o repetido se
avisa y se ignora.

La etiqueta de la regla se recalcula con los objetivos activos, así que la web no anuncia objetivos que
ya no existen. Lo cambia el superadministrador desde el panel; el detalle, en
[`OPERACION.md`](./OPERACION.md#configurar-la-edición).

Apagar un objetivo **solo se puede antes de que empiece la edición**: desde `window.from`, el ruleset
está congelado (`saveScoringRuleset` rechaza cualquier cambio de reglas) porque un objetivo apagado
retiraría puntos que la clasificación ya está publicando. Mientras la edición está en marcha, lo único
editable de las fechas es el fin de la ventana, y se hace en la subpestaña `Fechas`. Cuando la edición
termina (`window.to` ya pasó), mover el inicio desde `Fechas` permite preparar la siguiente y, con el
inicio nuevo en el futuro, el ruleset vuelve a estar editable.

## Pool de mapas

`por-tierra-y-agua` usa los mapas de `Setting["scoring.mapPool"]`: una lista de nombres **exactamente**
como los publica AoE4World en `Match.map` (`"Dry Arabia"`). El worker la refresca **una vez al día**
desde el pool activo de AoE4World (el homepage, no la API), y la organización puede reescribirla a mano.
Si la clave no existe o no es válida, se usa el valor por defecto de `src/lib/map-pool.ts`, que son los
9 mapas reales de la rotación en curso. El detalle del refresco está en
[`docs/OPERACION.md`](./OPERACION.md#pool-de-mapas).

El avance del jugador en este objetivo se publica **por mapa**: los mapas del pool que le faltan y
cuántas partidas le faltan en cada uno (`missing`, 1..3), sin los ya completados y sin el umbral. En la
ficha se lee "Faltan 7 mapas · 1 × X, 2 × Y, 3 × Z"; el campo es `mapGaps` (ver el contrato de
`ObjectiveContender` / `ParticipantObjective`).

## Desempates dentro de un objetivo

Cadena lineal y estable, para **competiciones** (decide el poseedor) y para ordenar el ranking de un
logro (que no decide puntos: todos los que cumplen cobran):

1. La **métrica** del objetivo, descendente.
2. **Antigüedad**: quién alcanzó antes el valor que sostiene el empate.
3. **Victorias totales** clasificatorias, descendente.
4. **`profileId`**, ascendente (único, así que el empate siempre se rompe).

## Calendario

- **Todos** los objetivos se resuelven en caliente: se recalculan con los datos de ahora mismo y su
  poseedor o sus beneficiarios pueden cambiar de una jornada a otra. Ningún objetivo se cierra al
  completarse.
- El registro de **logros** (`ObjectiveEvent`) solo se escribe **cuando la ventana del torneo ya ha
  terminado**, con `achievedAt` = el fin de la ventana. Con la ventana abierta no se registra nada.
  Hay un evento por objetivo y jugador, porque un logro tiene varios beneficiarios.
- Los cambios de poseedor de una **competición** (`ObjectiveLeadEvent`) se registran **en vivo**, en
  cada recálculo: cada vez que una competición cambia de manos se anotan dos filas con el mismo
  instante —`LOST` para el que la suelta y `GAINED` para el que la agarra—, y la primera vez que se
  ve un poseedor se siembra con una sola `GAINED`. Es lo que permite contar en `/historial` "ahora
  lidera" y "ya no lidera" durante el torneo. Una competición que no cambia de dueño no escribe nada.
- La secuencia de `ObjectiveLeadEvent` se reconstruye automáticamente al cambiar las reglas o el
  desempate: `recomputeScores()` compara la marca `Setting["scoring.objectiveLeadHistory"]`
  (`OBJECTIVE_LEAD_HISTORY_VERSION` más la edición activa) y, si no está al día, borra y reescribe
  las filas de la edición desde las partidas contadas, con el `finishedAt` de la partida que cambió el
  poseedor, dentro de su misma transacción. Con la marca al día, los cambios nuevos se anexan en vivo.
- `npm run backfill:objective-leads` sigue siendo la herramienta manual para reconstruir la edición
  (también tras activar el registro en una edición ya jugada): usa la misma reconstrucción pura, es
  idempotente, toma el cerrojo del recálculo y `-- --dry-run` lo enseña sin escribir.

## Total de puntos

El total en juego **no es un número cerrado**: un logro lo cobra
cada participante que lo cumple, así que su reparto se multiplica por el número de beneficiarios.
`imparable` reparte puntos variables por jugador. La **suma nominal** del catálogo —cada objetivo de
premio fijo contado una vez, con `imparable` a su tope de días de la ventana y cada `maestro-<civ>` a su
premio máximo de 5— es de **3.278 puntos fijos más los días del torneo**: **3.285** con una ventana de
7 días y **3.292** con una de 14. Es la cifra que resume la banda de `/puntuacion`. `victorias` **queda
fuera** de esa suma, porque no reparte un premio fijo sino `pointsPerWin` por victoria y sin tope:
contarlo una vez diría que el catálogo reparte una cifra que no reparte. El criterio está en código
(`hasFixedPrize()`), y en una tarjeta ya resuelta se lee en `kind === "achievement" && target === null`.
Los puntos por objetivo, uno a uno, están en las tablas de arriba y en `OBJECTIVE_POINTS`.

## Los objetos no son objetivos

Los **objetos utilizables** (la carga que se gana con ciertas victorias y reparte una desventaja) no
forman parte de este catálogo: no se poseen, no se cobran, no reparten puntos y no aparecen en
`/objetivos`. Su efecto es el contrario: mientras un participante porta una desventaja pendiente, sus
**victorias no pagan el objetivo `victorias`** (ni el bono de eventos), pero la partida **sí cuenta**
para el resto de objetivos, para `wins`, `matches`, `streak` y los desempates. La desventaja se cumple
solo ganando, y la primera victoria que la respeta vuelve a pagar. El detalle está en
[`OBJETOS.md`](./OBJETOS.md).

## El bono de eventos no es un objetivo

Los **eventos puntuales** (una ventana con multiplicador) no forman parte de este catálogo: no se
poseen, no se cobran y no aparecen en `/objetivos`; su bono se suma aparte en
`PlayerScore.breakdown.events`, no altera `victorias` ni `Match.points` y no entra en la suma
nominal ni en los desempates. En la clasificación y en la ficha del jugador se publica como bloque aparte
del de objetivos, y la ficha cuadra su total sumando los objetivos cobrados y el bono. La regla está en
[`PUNTUACION.md`](./PUNTUACION.md#eventos-puntuales).

## Las cifras de la ficha de un participante

«Puntos totales» de la cabecera suma `earnedPoints` de **todos** los objetivos, incluidos los
parciales por unidad (un `maestro-<civ>` con 1–4 victorias suma lo cobrado, aunque todavía no esté
conseguido), más `eventBonus.total`. Así coincide con el total de la clasificación (volátiles más
permanentes). «Objetivos en posesión» sigue contando solo los `achieved`.

«Objetivos que lideras», en el resumen de la ficha, cuenta los objetivos del catálogo entero que el
jugador tiene en el puesto 1 —también los hijos de familia— y las competiciones que posee, no solo los
objetivos individuales que aún no ha conseguido.
