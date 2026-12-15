# Puntuación

Cómo se reparten los puntos de la Liga Hispana AoE4. Es el reflejo de la página `/puntuacion`. Las
normas del torneo están en [`docs/REGLAS.md`](./REGLAS.md) y los objetivos adicionales, con sus
puntos, en [`docs/OBJETIVOS.md`](./OBJETIVOS.md).

## Qué cuenta como partida clasificatoria

Una partida puntúa si cumple **todo** esto:

- **Modo**: pertenece a la ladder *ranked*, 1v1 (`rm_solo`) o por equipos (`rm_team`). El
  identificador se normaliza en código (`rm_1v1` → `rm_solo`, `rm_2v2`/`rm_3v3`/`rm_4v4` →
  `rm_team`); la lista de familias que cuentan la da el ruleset, no el esquema.
- **Resuelta**: `result` (`WIN`/`LOSS`) y `finishedAt` informados. Una partida en curso no puntúa
  nunca, ni a favor ni en contra.
- **Dentro de la ventana** del torneo (ver abajo).
- **Posterior al corte de inscripción** del jugador (ver abajo).
- **No anulada por una actuación de la organización**: la marca es reversible y la partida sigue en el
  histórico.
- **No excluida por falta de directo** (issue 294, solo con la retransmisión obligatoria): si el
  tiempo total sin emitir dentro de la partida supera el margen configurado o si nunca se le vio en
  directo (no se exige categoría ni título), la partida queda marcada y no puntúa ni da victorias ni
  objetivos. Sin ninguna muestra nunca se excluye. El margen que se aplica es el vigente cuando la
  partida se resuelve: cambiarlo no reevalúa las ya resueltas. Verificar el VOD a mano la devuelve al
  torneo.
- **Equipo equilibrado** (solo partidas por equipos): ninguna pareja del mismo equipo está a
  **6 o más pasos de subdivisión** de distancia (ver abajo).
- El jugador está `APPROVED`.

El filtro de partida es **uno solo**: vive en `src/lib/ranked-match.ts` y decide las victorias por
partida, el agregado de la clasificación **y** los objetivos. Así no se puede ganar un objetivo con
partidas que no puntúan. El estado `APPROVED` lo aplica cada consulta que publica. El worker guarda
**todo** el histórico: el filtro se aplica al puntuar, no al importar.

### La desventaja de un objeto no saca la partida de la clasificación

Mientras un participante tiene la **desventaja activa** de un objeto (recibido al lanzarlo o devuelto),
**sus victorias no suman los 2 puntos del objetivo Victorias ni el bono de eventos**, pero la partida
**sí es clasificatoria** y cuenta para el resto de objetivos, para `wins`, `matches`, `streak` y los
desempates. Un objeto ganado y sin lanzar no aplica desventaja: sus victorias cobran con normalidad.
La ventana se cierra con la primera **victoria** que cumple la desventaja según su resumen —una
derrota no cumple ninguna—, y desde esa partida vuelve a cobrar los puntos de victoria (ver
[`OBJETOS.md`](./OBJETOS.md#exclusión-de-partidas)).

La marca (`Match.excludedByAwardId`) **no** está en la regla de partida clasificatoria: se consulta
aparte, solo para el objetivo `Victorias` y el bono de eventos (`paysVictoryPoints()` /
`victoryPointsSql()` en `src/lib/ranked-match.ts`).

Ese módulo tiene tres formas —`countsAsRanked()` fila a fila, `rankedMatchWhere()` como filtro de
Prisma y `rankedMatchSql()` como predicado SQL—, pero la condición de equipo solo cabe en **dos**:
necesita el JSON de la partida y los cortes de subdivisión, y un `where` de Prisma no lee ni un `Json`
ni un `Setting`. Quien lo usa filtra después en memoria con la misma función, así que las partidas
que puntúan son las mismas en las tres.

### La condición de equipo

En una partida **por equipos** (2v2, 3v3 y 4v4), se evalúa **todo el equipo entre sí** con el
`rating` de team ranked (`rawJson.teams[].player.rating`) traducido a **subdivisión** con los cortes
de `Setting["alerts.divisionCutoffs"]`. La distancia máxima permitida entre dos miembros cualesquiera
del mismo equipo es de **5 pasos de subdivisión**; si hay una pareja con **6 o más pasos** (dos
divisiones completas o más), la partida **no cuenta para ningún miembro de ese equipo**. El equipo
rival se evalúa de forma independiente.

Los pasos se cuentan sobre el índice de `SUBDIVISION_RANK_LEVELS`, así que el **subrango I/II/III
cuenta**: Platino 1 con Diamante 3 son 5 pasos (cuenta); Platino 1 con Conquistador 1 son 6 (no
cuenta); Platino 2 con Conquistador 1 son 5 (cuenta); Conquistador 1 con Oro 3 son 7 (no cuenta).

- La exclusión es **de todo el equipo**: aunque la pareja desequilibrada no incluya al jugador
  consultado, la partida no le da ni puntos, ni victorias, ni partidas, ni objetivos a ningún
  miembro de ese equipo. Cada equipo se evalúa por separado, así que el rival puede contar aunque el
  otro no.
- Los miembros **sin rating numérico no entran en el cálculo**; si con los ratings conocidos no se
  puede formar una pareja, la partida cuenta.
- La condición **degrada hacia "cuenta"**: si no se puede leer el payload, el jugador no aparece en
  ningún equipo, faltan ratings o no hay cortes de subdivisión cacheados, la partida **cuenta**. No
  se puede demostrar la infracción con un dato que no existe. Cuando faltan los cortes, el rastro
  del recálculo (`Setting["scoring.lastRun"]`) lo dice.
- Los cortes rating → subdivisión se derivan a mano con `npm run alerts:cutoffs` y se cachean en
  `Setting["alerts.divisionCutoffs"]`. Sin ellos la comprobación no se aplica (ver arriba), así que
  conviene derivarlos antes de que el torneo empiece a puntuar en serio.
- Estas partidas **no salen en el historial**: no son una ganancia y no hay puntos que anular. El
  historial del panel enseña las mismas ganancias que el público.

### La ventana

Es un intervalo `[from, to)` sobre `Match.startedAt` (cuándo se jugó, no cuándo se publicó el
resultado), en instantes ISO-8601 UTC. `from` es obligatorio y `to` es opcional: con `to: null` la
ventana queda abierta y permite fijar el fin más tarde sin tocar código. Vive en el ruleset y se
cambia sin desplegar. La página `/puntuacion` muestra el periodo con las fechas reales; si la lectura
de la base falla, cae al texto genérico y no inventa fechas.

La página `/puntuacion` lee además el **ruleset activo** para las demás cifras: los puntos por victoria
y los **objetivos activos**, de los que salen el recuento y el total que reparten (con el catálogo por
defecto, 122 y 3.292 puntos). No hay cifras escritas a mano en el copy. Con la base caída la banda de
resumen no se pinta y los párrafos caen a su forma genérica, en vez de enseñar los números de la
edición anterior.

El **total nominal** del catálogo es de **3.292 puntos**: cada objetivo de premio fijo contado una
vez, `imparable` a su tope de 14 y cada `maestro-<civ>` a su máximo de 5. `victorias` queda fuera
porque no reparte un premio fijo, sino `pointsPerWin` por victoria y sin tope. El criterio está en
`hasFixedPrize()`; el desglose, en [`OBJETIVOS.md`](./OBJETIVOS.md#total-de-puntos).

En la subpestaña `Fechas` (`/admin/administracion/fechas`, acción `saveTournamentWindow`) la ventana
se escribe como **fecha y hora local de Europe/Madrid** (`datetime-local`), que es la zona con la que
la organización lee el torneo; el servidor la interpreta en Madrid y guarda el instante **ISO-8601
UTC**. El campo sigue aceptando un ISO con zona escrito a mano. `parseMadridLocalInstant()` /
`formatMadridLocalInstant()` (`src/lib/ranked-match.ts`) hacen la conversión: en las horas del cambio
de hora, la ambigua de octubre se resuelve con la segunda ocurrencia (invierno) y la inexistente de
marzo, con el instante justo después del salto. En esa misma subpestaña vive la **fecha de cierre de
inscripciones** (`setRegistrationClosesAt`): las dos son la configuración temporal de la edición, no
reglas de puntuación.

### El corte de inscripción

`corte(jugador) = max(window.from, Player.registeredAt)`. La ventana es global, pero el corte es de
cada participante: a quien se da de alta a mitad de torneo no le cuentan las partidas que jugó antes de
entrar. `registeredAt` es la fecha del envío del alta (no la de la aprobación) y no se toca al aprobar.
`null` = cuenta desde `window.from`.

## Puntos por partida

| Hecho | Puntos |
|---|---|
| Victoria clasificatoria | `pointsPerWin` del ruleset (hoy **2**) |
| Victoria con una desventaja de objeto activa | 0 (cuenta para todo lo demás; ver arriba) |
| Derrota clasificatoria | 0 (cuenta para las partidas jugadas y los ratios, no para la suma) |
| Partida en curso, abandonada, anulada o de equipo desequilibrado | 0 |

- Se guarda partida a partida en `Match.points`, así que el punto base por victoria es auditable; el
  bono de un evento puntual no vive ahí (ver [Eventos puntuales](#eventos-puntuales)).
- **Sin ponderación por formato**: una victoria en 2v2 vale lo mismo que en 1v1. El ruleset admite un
  `pointsByMode` si algún día hiciera falta.

## Cómo se cobra una victoria

Cada victoria clasificatoria se cobra como el objetivo **`victorias`**: un logro repetible, sin tope, que
paga `ruleset.pointsPerWin` por victoria. `pointsPerWin` es la **única fuente** de lo que vale una
victoria —un `objectives["victorias"]` guardado en `Setting` se ignora—, así que no puede haber dos
cifras distintas de lo mismo.

La excepción es una victoria con la desventaja de un objeto **activa** (recibido o devuelto; no por
ganar el objeto): esa victoria es clasificatoria y cuenta para todo lo demás, pero no paga
`pointsPerWin` ni el bono de eventos (ver arriba).

Con eso, **todo punto base de un jugador sale de sus objetivos**: `PlayerScore.total` es la suma de
los objetivos de esa fila más el bono de los eventos puntuales (ver abajo). `Match.points` y
`byMode[*].points` se conservan como **auditoría** (y para `/admin/historial`), pero no se suman
aparte: hacerlo contaría dos veces las victorias.

## Permanentes y temporales

En la portada se presentan como **Acumulados** y **Por liderato**, respectivamente; el reparto y las reglas son los mismos.

La clasificación publica el total partido en dos columnas, y las dos suman **siempre** el total
(`PlayerScore.total`):

| Columna | Qué la compone |
|---|---|
| **Permanentes** | Los **logros** ya conseguidos (`kind: "achievement"`), que se cobran al cumplirlos y no se pierden. Las victorias están aquí, porque son el objetivo `victorias`, y también el **bono de los eventos puntuales**. |
| **Temporales** | Las **competiciones** (`kind: "competition"`), que se deciden al cierre y pueden cambiar de dueño. |

El motor guarda, por objetivo cobrado, su importe real y sus repeticiones (`breakdown.objectives.awards`),
así que el total es exacto. Para repartirlo entre las dos columnas, las competiciones suman su precio de
catálogo —su precio es fijo— recortado al total de objetivos; los logros, incluidos `imparable`
(1 punto por día, con tope) y `victorias` (paga por victoria), son **el resto** hasta el total de la
fila. El bono de eventos tampoco es una competición, así que cae también en permanentes. La diferencia
entre competición y logro está en [`OBJETIVOS.md`](./OBJETIVOS.md).

## Eventos puntuales

Un **evento** es una ventana de tiempo dentro de la edición durante la que cada victoria clasificatoria
paga un extra. No es un objetivo ni una competición: es un multiplicador sobre el punto base.

- **Solo victorias que cobren.** El multiplicador no toca derrotas, objetivos ni partidas que no
  cuentan, ni una victoria con la desventaja de un objeto activa (esa cuenta para los objetivos pero
  no cobra el bono). La partida es la misma que puntúa para todo lo demás: modo del ruleset, resuelta,
  dentro de la ventana, después del corte de inscripción, no anulada, equipo equilibrado y jugador
  aprobado.
- **Se cuenta por `Match.startedAt`**, en `[from, to)`: una victoria que empieza justo en `to` ya no
  cobra el evento.
- **Fórmula por jugador y evento:** `victorias dentro del evento × pointsPerWin × (multiplier - 1)`.
  El punto base (`pointsPerWin`) ya se cobra por el objetivo `victorias`, así que el evento añade
  únicamente la diferencia del multiplicador (`x2` = un punto base más por victoria).
- **`Match.points` no cambia**: sigue siendo el punto base por victoria. El bono se guarda aparte en
  `PlayerScore.breakdown.events` (`points` y `awards` por evento) y `PlayerScore.total` lo suma al total
  de objetivos.
- **Permanente.** Una vez jugada la ventana, el bono se queda en el total: no cambia de dueño al cierre
  como una competición. En la clasificación pública cae en la columna de **permanentes**.
- **Elegibilidad de Discord.** Si el evento la exige (`discordRequired`), solo cobran quienes estaban en
  el servidor al empezar; a quien se aprueba con el evento en marcha se le comprueba al aprobarse. La
  comprobación se congela en `Setting["edition.events.state"]`: a quien ya se comprobó no se le vuelve a
  preguntar y nadie pierde la elegibilidad. **Sin snapshot no hay bono** para ese evento. La comprobación
  y los avisos del bot no son parte del motor de puntuación.
- **Configuración.** Los eventos viven en `Setting["edition.events"]`, se crean y editan **antes** de
  `window.from`, caen dentro de la ventana del torneo, no se solapan y cumplen `to > from`. El detalle de
  las claves está en [`MODELO-DATOS.md`](./MODELO-DATOS.md).
- **Cómo se publica el bono.** El desglose de la clasificación (`StandingRow.eventBonus`) y la ficha del
  jugador (`ParticipantObjectives.eventBonus`) lo enseñan como bloque aparte: `total` y `awards`, uno por
  evento con su nombre, victorias, multiplicador y puntos (`eventId`, `name`, `wins`, `points`,
  `multiplier`). El objetivo `victorias` sigue mostrando solo su punto base (`pointsPerWin × victorias`),
  así que la cuenta cuadra sumando los puntos de los objetivos y el bono (`PlayerScore.total =
  objectives.points + events.points`). Si el evento ya no está en `Setting["edition.events"]`, se publica un
  nombre de respaldo
  (`Evento x<multiplicador>`). Ni `/objetivos` ni el historial de puntos lo enseñan: su bono solo se suma al
  total de la clasificación (ver [Forma del desglose](#forma-del-desglose)).

## Desempates de la clasificación

La clasificación se ordena por esta cadena, el primero por delante del siguiente:

| Criterio | Sentido |
|---|---|
| **Total** de puntos | Descendente |
| **Tasa de victorias** (victorias entre partidas jugadas) | Descendente |
| **Partidas ganadas** | Descendente |
| **Partidas jugadas** | Descendente |

La tasa se compara con producto cruzado, sin coma flotante, para que el orden sea exacto. Si dos
personas coinciden en los cuatro, **comparten puesto**: ranking de competición (1, 2, 2, 4, con el hueco
del puesto compartido). `profileId` ascendente solo fija el orden de presentación dentro del puesto
compartido, no decide el puesto. Si hay premios, el puesto compartido se reparte a partes iguales entre
quienes lo comparten. El **premio base** de la edición se anuncia en esta sección de `/puntuacion`
(importe y nota de `Setting["edition.config"]`); la campaña de donaciones, cuando está publicada, se
suma a él (ver [`REGLAS.md`](./REGLAS.md)). (El desempate **dentro de un objetivo** es otro:
ver [`OBJETIVOS.md`](./OBJETIVOS.md).)

Aparecen **todos los jugadores aprobados**: quien todavía no haya cerrado ninguna clasificatoria figura
con 0 puntos y 0 partidas, así que queda detrás de cualquiera que haya jugado alguna (y, entre ellos,
comparten el último puesto). Un jugador no aprobado no figura.

## El ruleset

El ruleset activo vive en `Setting`, clave **`scoring.ruleset`**:

```json
{
  "version": 4,
  "label": "2 puntos por victoria clasificatoria más 122 objetivos: 31 competiciones y 91 logros",
  "modes": ["rm_solo", "rm_team"],
  "window": { "from": "2026-09-15T00:00:00.000Z", "to": "2026-10-15T00:00:00.000Z" },
  "pointsPerWin": 2,
  "countRandomizedCivs": false,
  "objectives": { "loco-por-ganar": 25, "bienhadado": 100, "rey-1v1": 90 },
  "disabledObjectives": []
}
```

- **La versión la fija el código** (`RULESET_VERSION` en `src/lib/scoring.ts`, hoy **4**): cambiar un
  número no exige despliegue, cambiar la estructura sí.
- **Un documento de la versión anterior se migra**, no se descarta: un documento v3 se lee entero y
  `disabledObjectives` queda vacío (catálogo completo activo); `ensureRuleset()` publica una vez el
  documento migrado para que la migración no se repita en cada lectura. Una versión **desconocida o
  futura** se descarta con aviso: el motor usa los valores por defecto **sin pisar lo guardado**.
- **`disabledObjectives`** es la lista de objetivos **apagados** (ids del catálogo). Uno apagado no se
  computa, no se publica en `/objetivos`, no reparte puntos y sus eventos de `ObjectiveEvent` se borran
  en la siguiente reconciliación. Un id que no exista o repetido se avisa y se ignora, sin tumbar el
  resto del documento. Ver [`OBJETIVOS.md`](./OBJETIVOS.md).
- **`window` no se reescribe al guardar.** Si falta, se usa la del documento por defecto; si es
  inservible, se descarta con aviso. `from` tiene que ser un instante con zona, `to` puede ser `null`,
  y `to <= from` se rechaza entero. El panel convierte antes la fecha y hora local de Madrid a UTC
  (ver [La ventana](#la-ventana)), así que lo guardado siempre cumple esto.
- **La etiqueta (`label`) la calcula el código** (`ruleLabel()`), no el documento: sale de
  `pointsPerWin` y de los objetivos **activos** ("2 puntos por victoria clasificatoria más 121 objetivos:
  30 competiciones y 91 logros" con un objetivo apagado). El `label` guardado se ignora y
  `ensureRuleset` corrige la copia de la tabla.
- **`objectives["victorias"]` se ignora** por el motor: lo que vale una victoria lo dice `pointsPerWin`
  (ver [Cómo se cobra una victoria](#cómo-se-cobra-una-victoria)). El panel no deja editarlo.
- Cada recálculo escribe `PlayerScore` solo en la versión activa; las versiones anteriores se quedan
  como histórico. El rastro de la última pasada va en `Setting["scoring.lastRun"]`.

**Quién lo cambia.** El ruleset lo publica el **superadministrador** desde el panel de administración,
con una acción para cada cosa:

| Qué se toca | Acción | Dónde |
|---|---|---|
| Las fechas: `window.from` y `window.to` | `saveTournamentWindow` | Subpestaña `Fechas` (`/admin/administracion/fechas`) |
| Las reglas: familias de ladder, puntos por victoria, civ aleatoria, puntos de objetivos y objetivos desactivados | `saveScoringRuleset` | Subpestaña `Puntuación` (`/admin/administracion/puntuacion`) |

Las dos validan antes de escribir y dejan el rastro en `AdminAction` (`CONFIG_CHANGED`). Un cambio
que mueva puntos —la ventana, las familias, los puntos por victoria, la civ aleatoria, los puntos de
objetivos u objetivos desactivados— recalcula la clasificación al guardar; si el recálculo falla, las
reglas quedan guardadas y el aviso lo dice (la clasificación se pone al día en la siguiente pasada).
`saveScoringRuleset` **rechaza** los campos `windowFrom` y `windowTo` en lugar de ignorarlos: las
fechas no se editan en Puntuación. El detalle operativo está en
[`OPERACION.md`](./OPERACION.md#configurar-la-edición).

**Mientras la edición está en marcha, las reglas y el inicio quedan congelados.** Desde `window.from`
(`editionStarted()`) y hasta `window.to` (`editionEnded()`), quedan congelados la fecha de inicio, las
familias de ladder, los puntos por victoria, el recuento de civs aleatorias, los puntos de objetivos y
los objetivos desactivados: cambiarlos reescribiría una clasificación que ya está publicada. En ese
tramo lo único que se puede fijar o cambiar es `window.to`, que es cómo se cierra la edición, y se
hace desde `Fechas` con `saveTournamentWindow`. El bloqueo está en el servidor:
`saveScoringRuleset` se niega a guardar ninguna regla y `saveTournamentWindow` rechaza la fecha de
inicio y cualquier campo congelado que llegue en el formulario. Las pantallas esconden los campos
bloqueados y solo dejan fijar el fin.

**Cuando la edición ya ha terminado, el inicio se puede mover para empezar la siguiente.** Pasado
`window.to` (`editionEnded()`), el torneo ya no reparte puntos y `Fechas` vuelve a admitir las dos
fechas. Mover el inicio **empieza una edición nueva**: se exige la confirmación `confirmNewEdition`, la
clasificación se recalcula contra la ventana nueva y la edición anterior deja de mostrarse en la web,
aunque sus partidas y sus historiales siguen guardados. Mover solo el fin no pide confirmación. Con el
inicio nuevo en el futuro la ventana vuelve a estar sin empezar, así que las reglas de `Puntuación`
vuelven a ser editables.

**La edición nueva no hereda participantes.** En la misma transacción que escribe la ventana, todos los
`APPROVED` y `PENDING` quedan `INACTIVE`: no puntúan en la edición nueva (el motor solo publica
`APPROVED`) y conservan sus datos. Para entrar hay que **reinscribirse** por `/participar` y ser
aprobado; la reinscripción desde `INACTIVE` reescribe `registeredAt`, así que el corte de partidas de
la edición nueva es ese envío y no cuenta nada de lo jugado antes. Queda el rastro
`PLAYERS_DEACTIVATED` con los recuentos en `/admin/acciones`.

### Forma del desglose

`PlayerScore.breakdown`: las dos familias y el bloque de eventos, con ceros si no aplican. Una fila escrita
antes de que existieran los eventos no trae `events`.

```json
{
  "ruleSetVersion": 4,
  "rule": "2 puntos por victoria clasificatoria más 122 objetivos: 31 competiciones y 91 logros",
  "byMode": {
    "rm_solo": { "wins": 3, "points": 6, "matches": 5 },
    "rm_team": { "wins": 1, "points": 2, "matches": 2 }
  },
  "objectives": {
    "points": 283,
    "earned": ["victorias", "loco-por-ganar", "rey-1v1"],
    "awards": {
      "victorias": { "points": 168, "count": 84 },
      "loco-por-ganar": { "points": 25, "count": 1 },
      "rey-1v1": { "points": 90, "count": 1 }
    }
  },
  "events": {
    "points": 0,
    "awards": {}
  }
}
```

- `objectives.points` es el total de los objetivos de la fila; el del jugador es eso más `events.points`
  (ver [Eventos puntuales](#eventos-puntuales)). En `objectives.awards`, `victorias` guarda solo el
  **punto base** de sus victorias; el bono de eventos va entero en `events` y se publica como bloque aparte
  en la clasificación y en la ficha del jugador (ver [Eventos puntuales](#eventos-puntuales)).
- `awards` guarda, por id cobrado, el **importe real** y las **repeticiones** (`count`), que es lo que
  permite publicar `2 x Imparable +2` sin rehacer la cuenta desde el catálogo. Va aparte de `earned` (los
  ids, en orden) y **falta** en las filas escritas antes de que existiera: quien lo lea cae al precio de
  catálogo y a una repetición.
- `events` es opcional en las filas anteriores a los eventos; `events.awards` va por `EditionEvent.id` con
  `wins`, `points` y `multiplier`. Un `events` ausente o mal formado se publica como bono 0 y lista vacía.
- `byMode` y `Match.points` son **auditoría** y no se suman al total.

## Ejemplo

Jugador con 140 clasificatorias y 84 victorias (60 %):

- Objetivos: las 84 victorias del objetivo `victorias` (84 × 2 = **168 puntos**) más 185 puntos de los
  demás objetivos.
- Total: **353 puntos**, sin haber jugado ningún evento puntual.

Los objetivos rompen empates y premian el estilo; con 2 puntos por victoria, completarlos pesa más que
sumar victorias en el total de un jugador fuerte.
