# Objetos utilizables

Un **objeto** es una carga que se gana con una victoria del día y se guarda para
lanzarlo; la **desventaja** la cumple quien lo recibe al lanzarlo hasta que la cumple.
Está conectado a la puntuación,
al worker y al bot. El panel tiene la página **`/admin/objetos`** como
respaldo para lanzar, cerrar y otorgar a mano la excepción por rendición; el camino
normal es el comando `/lanzar-objeto` de Discord. Aquí están las reglas y el alcance, el
catálogo y las funciones puras en [`src/lib/objects.ts`](../src/lib/objects.ts), la
evaluación de las desventajas en
[`src/lib/object-penalties.ts`](../src/lib/object-penalties.ts), la persistencia y
las operaciones en [`src/lib/object-awards.ts`](../src/lib/object-awards.ts), los
hechos del resumen en
[`src/lib/aoe4world/summary-objects.ts`](../src/lib/aoe4world/summary-objects.ts), las
acciones del panel en
[`src/app/admin/objetos/actions.ts`](../src/app/admin/objetos/actions.ts), los avisos
en [`src/lib/object-announcements.ts`](../src/lib/object-announcements.ts), el feed
público en [`src/lib/object-history.ts`](../src/lib/object-history.ts) y las
tablas en [`MODELO-DATOS.md`](./MODELO-DATOS.md#objectaward).

## Qué es

Un objeto es una **carga** que viaja entre participantes y que no se puede rechazar.
Se otorga como mucho una vez al día UTC por tipo y persona. **Ganarlo no aplica la
desventaja**: el ganador lo tiene en su poder para lanzarlo y, mientras no lo lance,
sus partidas puntúan con normalidad. La desventaja se aplica **al receptor cuando el
objeto se lanza**: desde ese momento sus victorias **no suman los 2 puntos del objetivo
Victorias ni el bono de eventos**, aunque la partida **sí cuenta** para el resto de
objetivos, `wins`, `matches`, `streak` y los desempates (ver
[Exclusión de partidas](#exclusión-de-partidas)). La desventaja se cumple sola: con
la primera **victoria** posterior que la respete, que el worker detecta en el resumen
de la partida (ver [Cumplimiento automático](#cumplimiento-automático)). Una derrota
no cumple ninguna. El admin conserva el cumplimiento manual como respaldo.

## Modo configurable

El modo de objetos es un **ajuste de edición**, no del ruleset de puntos: vive en
`Setting["edition.config"].objectsEnabled`, junto a `streamingRequired` (ver
[`MODELO-DATOS.md`](./MODELO-DATOS.md)).

| Aspecto | Cómo funciona |
|---|---|
| Por defecto | **Apagado**. Una edición sin configurar no crea premios ni bloquea partidas |
| Quién lo cambia | **Solo el superadministrador**, desde Administración → Edición (`saveEditionConfig`) |
| Cuándo se enciende | **Solo antes de que empiece la edición** (`window.from` del ruleset). Con la edición en curso el guardado se rechaza (`objectsModeActivationBlocked()`); el interruptor se enseña bloqueado con el motivo |
| Al apagarlo | Efecto inmediato: `disableObjectsMode()` cierra los premios abiertos (incluidos los ganados sin lanzar) con `exitedAt` = ahora y desbloquea **todas** las partidas marcadas (`excludedByAwardId` = `null`); si había partidas bloqueadas, se recalcula la clasificación. No se congela ni se reanuda nada |
| Al encenderlo | **Sin efectos retroactivos**: empieza limpio, sin premios ni bloqueos anteriores. Un objeto que ya estaba cerrado no se reabre |
| Mientras está apagado | El worker no crea premios (`syncDailyObjectAwards()` devuelve vacío) ni marca partidas (`applyObjectBlocks()` devuelve 0); lanzar, cumplir y el alta manual responden con error. El panel enseña un aviso y no ofrece esos formularios; el histórico se sigue viendo |
| Con la edición terminada | `window.to` ya pasado (`editionEnded()`): **no se pueden lanzar objetos**. `throwObject()` rechaza el lanzamiento y el comando `/lanzar-objeto` contesta con el motivo; el panel enseña un aviso y oculta el formulario de lanzamiento. Los objetos abiertos se conservan, sin corrección de datos, y el cumplimiento manual sigue disponible |
| Histórico | Se conserva: apagar no borra premios, lanzamientos ni partidas; solo levanta la exclusión |

La comprobación vive en [`src/lib/object-awards.ts`](../src/lib/object-awards.ts), no
solo en la interfaz, porque al servicio también llegan el worker, una consola de
servidor y las Server Actions.

## Los tres objetos

| `kind` | Nombre | Se obtiene con la primera victoria del día UTC del jugador por... |
|---|---|---|
| `RELIQUIA` | Reliquia pagana | victoria sagrada o religiosa |
| `MONEDA` | Moneda del Rey falsificada | conquista (incluida la eliminación) |
| `MONUMENTO` | Monumento | victoria por maravilla |

### Desventajas

| Objeto | `penaltyId` | Texto |
|---|---|---|
| Reliquia pagana | `sin-recoger-reliquias` | No se pueden recoger reliquias. |
| Reliquia pagana | `sin-unidades-monasterio` | No se pueden crear unidades del monasterio. |
| Reliquia pagana | `sin-victoria-sagrada` | No se puede ganar por victoria sagrada. |
| Moneda del Rey falsificada | `sin-2tc` | No se puede hacer 2TC. |
| Moneda del Rey falsificada | `sin-militares-5min` | No se pueden construir unidades militares los 5 primeros minutos. |
| Moneda del Rey falsificada | `sin-barcos-pesqueros` | No se pueden crear barcos pesqueros. |
| Monumento | `sin-fuertes` | No se pueden construir fuertes. |
| Monumento | `victoria-minuto-25` | Debes ganar la partida a partir del minuto 25. |
| Monumento | `sin-murallas` | No se pueden construir murallas ni palizadas. |

Cada objeto sortea **una** de sus desventajas con `pickPenalty()`: tres en la reliquia,
tres en la moneda y tres en el monumento (nueve en total). En la base se guarda su
**id** (`ObjectAward.penaltyId`), no el texto: el texto vive en el catálogo y una
redacción nueva no reescribe el histórico.

**Dos desventajas retiradas o renombradas.** `sin-fuerte-toda-la-partida` («No se
puede construir un fuerte en toda la partida») **no se sortea**: duplicaba
`sin-fuertes`, porque la misma construcción incumplía las dos. Y
`sin-guarecer-reliquias` («No se pueden guarecer reliquias») se **renombró** a
`sin-recoger-reliquias`: la regla pasó de prohibir los depósitos a prohibir las
recogidas. No se migran los datos. Los premios anteriores que llevan cualquiera de los
dos ids se siguen leyendo: su texto vive en `RETIRED_PENALTY_TEXTS` y lo resuelve
`objectPenaltyText()`, la única función que traduce un `penaltyId` a texto (la usan el
panel, el historial público, la API del overlay y los avisos del bot). Su evaluación
no existe: un premio histórico con esos ids solo se puede cerrar a mano.

## Cómo se obtienen

- **Día UTC y persona.** El día de un objeto es la **medianoche UTC** de la partida
  que lo otorga (`objectDay()`). Se guarda normalizado para que
  `@@unique([kind, day, winnerId])` impida dos objetos del mismo tipo, día y persona,
  sea cual sea la hora a la que corra el proceso que los cree. El dueño para la
  unicidad es `winnerId`; `holderId` cambia con los lanzamientos.
- **Primera partida del día de cada jugador.** De todas las victorias de un tipo de
  un jugador en un día gana la **más temprana** por `startedAt`; si dos empiezan al
  mismo instante, desempata el `gameId` menor y después el `playerId` (`pickDailyAwards()`).
  No es "la primera que se sincroniza", que dependería del orden de las peticiones:
  mientras quede alguna victoria de ese jugador y día con el resumen pendiente de
  revisar, el premio espera; cuando los resúmenes están resueltos (o pasa la ventana
  de revisión) se elige entre todas las candidatas conocidas
  (`removePendingAwardDays()`). Si un premio ya creado apunta a una victoria posterior
  y llega tarde el resumen de una anterior, la siguiente pasada corrige su
  `winnerMatchId` con `reconcileAwardWinners()`, sin tocar portador, desventaja ni
  lanzamientos. Varias personas pueden ganar el mismo tipo el mismo día UTC, cada una
  con su primera victoria.
- **Motivo de la victoria.** El tipo sale de `Match.winReason` (`objectKindForWinReason()`),
  que se compara por tokens, sin distinguir mayúsculas ni acentos:

| Tokens | Objeto |
|---|---|
| `religious`, `sacred`, `sagrad` | `RELIQUIA` |
| `conquest`, `conquista`, `elimination` | `MONEDA` |
| `wonder`, `maravilla` | `MONUMENTO` |

  El mapeo es deliberadamente **tolerante**: los literales de la victoria sagrada y la
  maravilla no están confirmados (sí los de `"Surrender"`, `"Conquest"` y
  `"Elimination"`). Un motivo desconocido o `null` no crea nada.
- **La rendición no da objeto automáticamente.** Una `"Surrender"` no reparte
  reliquia ni monumento por la vía del worker: el resumen no trae el estado de la
  victoria sagrada ni el de la maravilla, así que no se puede saber cuánto faltaba
  para completarlas. La **excepción manual** (`grantObjectAwardManually()`) solo
  admite **RELIQUIA** y **MONUMENTO**: si el rival se rinde con 5 minutos o menos
  para la maravilla o 3 minutos o menos para la victoria sagrada, el jugador lo pide
  por el canal del evento en Discord o por privado y un admin revisa el VOD (que debe
  seguir disponible en la plataforma de streaming) antes de entregarlo a mano. El
  tiempo no se valida automáticamente y **MONEDA no se ve afectada**. El alta
  manual también es por persona y día UTC: otro jugador puede recibir ese mismo tipo
  ese día.
- **Un objeto por tipo, día y persona.** Un jugador no recibe dos objetos del mismo
  tipo el mismo día UTC: lo sostiene el índice único `(kind, day, winnerId)`. Varias
  personas pueden ganar el mismo tipo el mismo día, cada una con su primera victoria.
- **El premio nace sin desventaja activa.** Se crea con `holderId = winnerId` y
  `heldSince = null`, `exitedAt = null` y sin lanzamientos: el ganador puede lanzarlo y
  sus partidas nunca se marcan por haberlo ganado.
- **Retroactivo.** Al aplicar la regla, la siguiente pasada del worker recorre toda la
  ventana de la edición y crea los premios que falten de partidas ya jugadas. Los
  existentes no se duplican (su clave `(kind, day, winnerId)` ya está en `taken`); solo
  se corrige su `winnerMatchId` si aparece una candidata estrictamente anterior.
- **Solo partidas no excluidas por falta de directo.** Las candidatas salen de
  `rankedMatchSql()`, la misma regla que puntúa, que ya descarta las partidas con
  `streamExcludedAt` informado: cuando la edición exige retransmisión
  (`streamingRequired`), una partida que se quedó sin directo no otorga objeto. La
  evidencia de directo se resuelve **en la misma pasada y antes** de otorgar (ver
  [El orden del worker y la parada](#el-orden-del-worker-y-la-parada)), así que una
  partida que esta pasada queda excluida tampoco da premio.

## Lanzamiento y devolución

- El portador **lanza el objeto desde Discord** con el comando `/lanzar-objeto`, en el
  servidor o en el privado del bot. Elige el objeto y el objetivo con
  autocompletado, el bot le pide confirmación y el lanzamiento es **definitivo**. Se
  puede lanzar tanto un objeto ganado sin lanzar (sin desventaja activa) como uno que
  ya tenga desventaja activa. El panel conserva el mismo lanzamiento como **respaldo**
  (portador sin Discord, privados cerrados, correcciones).
- **Solo con la edición en curso.** Si la edición ya ha terminado (`editionEnded()` con
  `window.to`), `throwObject()` rechaza el lanzamiento con el motivo en español, el
  comando contesta que no se pueden lanzar objetos y el panel oculta el formulario. No
  se cierran ni borran los objetos pendientes de la edición terminada.
- Cada **lanzamiento** se juega una sola vez: la tirada no se repite. O el objeto viaja al
  objetivo —que puede volver a lanzarlo— o se devuelve y se pierde.
- **Probabilidad de devolución** (`returnProbability()`), con el puesto en la
  clasificación (`1` = primero) y el total de jugadores clasificados:

  ```text
  probabilidad = min(0,99, max(0,01, (puestoObjetivo - puestoLanzador) / totalJugadores))
  ```

  Lanzar a alguien **peor clasificado** (un puesto mayor) sube la probabilidad de que
  se devuelva; lanzar a alguien mejor la deja en el suelo. Nunca es `0` ni `1`: la
  tirada siempre existe. Con menos de un jugador clasificado no hay proporción que
  calcular, y si falta el puesto de alguno de los dos, la probabilidad es `0,01`.
- Si **se devuelve**, la tirada sale mal: la desventaja se queda en el propio lanzador
  y el objeto **se pierde**. No vuelve a su mano y no se puede volver a lanzar nunca,
  ni ese día ni los siguientes (`objectLost()`): si se quedara con él, se relanzaría y
  la desventaja se duplicaría. Si el lanzador no tenía desventaja activa
  (`heldSince = null`), la desventaja empieza en el instante de la devolución
  (`heldSince = now`); si ya tenía una (reasignación), conserva su `heldSince`. Sigue
  pendiente y se cumple sobre una partida posterior del portador como cualquier otro
  premio, o a mano si el resumen no basta.
- Si **no se devuelve**, el objetivo pasa a ser el portador con la desventaja activa
  desde el instante del lanzamiento (`heldSince = now`, `exitedAt = null`). Si el
  lanzador ya tenía desventaja activa, sus partidas de la ventana anterior quedan
  marcadas; si era el ganador sin lanzar, no se marca ninguna partida suya (ver
  [Estados de la ventana](#estados-de-la-ventana)).
- Cada lanzamiento deja una fila en `ObjectThrow` con la tirada (`roll`) y si se
  devolvió (`returned`). Es **append-only**: cuenta lo que pasó, aunque el objeto
  cambie de manos después.
- **Regla Y:** un mismo objetivo no puede recibir el mismo objeto dos veces en el
  mismo día UTC (`sameTargetBlocked()`). Cuenta cualquier lanzamiento anotado, se
  devolviera o no: lo que evita es insistir sobre la misma persona; que el objeto siga
  en juego lo controla `objectLost()`.
- **Una desventaja activa de cada tipo a la vez** (issue 318): en cualquier momento
  dado una persona no puede tener aplicado como desventaja más de un objeto del mismo
  tipo, aunque la desventaja sea distinta. Se bloquea el lanzamiento si el objetivo ya
  tiene una **desventaja activa** de ese tipo (premio abierto con `heldSince`
  informado, aunque sea de otro día; `sameKindBlocked()`). Un objeto ganado sin lanzar
  (`heldSince` a `null`) **no se ha aplicado y no bloquea**: un participante puede tener
  a la vez un objeto ganado sin lanzar de un tipo y recibir la desventaja de otro objeto
  del mismo tipo. Un objeto ya cumplido o de otro tipo tampoco bloquea. Si el objeto
  que se lanza no estaba activo y una devolución aplicaría una segunda desventaja del
  mismo tipo al lanzador, el lanzamiento se rechaza antes de la tirada
  (`returnWouldDuplicateKind()`).

## Persistencia y worker

Las operaciones con base de datos viven en
[`src/lib/object-awards.ts`](../src/lib/object-awards.ts); las reglas puras siguen
en [`src/lib/objects.ts`](../src/lib/objects.ts).

| Operación | Qué hace | Quién la llama |
|---|---|---|
| `isObjectsModeEnabled()` | Lee `edition.config.objectsEnabled`; es la puerta de las operaciones que escriben | Servicio, en cada operación |
| `revokeObjectAwardsFromStreamExcluded()` | Revoca los premios otorgados sobre partidas excluidas por falta de directo (`streamExcludedAt` informado): **elimina** los que nunca se lanzaron (sin `ObjectThrow` y con `heldSince` a `null`) y devuelve en `flagged` los que ya se lanzaron o tienen `heldSince` sin lanzamientos, para revisión manual. Con el modo apagado no hace nada y devuelve vacío | Worker, en cada pasada, con la evidencia de directo y antes de crear premios; y `npm run revoke:stream-excluded-objects` para la limpieza puntual |
| `syncDailyObjectAwards()` | Lee las partidas que puntúan de toda la ventana de la edición y crea los premios que faltan (uno por tipo, día UTC y jugador, con el portador, la desventaja sorteada y `heldSince = null`). Si un jugador y día tienen alguna victoria con el resumen pendiente de revisar, su premio espera hasta que se resuelvan o pase la ventana. Si un premio existente apunta a una victoria posterior, corrige solo su `winnerMatchId` a la candidata más temprana. Con el modo apagado devuelve vacío | Worker, en cada pasada |
| `grantObjectAwardManually()` | Alta manual excepcional por rendición: crea un premio de `RELIQUIA` o `MONUMENTO` sobre una partida ganada por `Surrender`, con `holderId = winnerId` y `heldSince = null` (sin desventaja activa). Rechaza el modo apagado, `MONEDA`, partidas no elegibles y el `(kind, day, winnerId)` ya otorgado | Panel, vía `grantObjectAwardAction()` |
| `listManualGrantCandidatesForAdmin()` | Las victorias por rendición de aprobados que son clasificatorias de la edición actual, ordenadas de más reciente a más antigua, con la disponibilidad de `RELIQUIA` y `MONUMENTO` ese día UTC para su jugador | Panel (lectura de la página) |
| `applyObjectBlocks()` | Marca `Match.excludedByAwardId` en las partidas del portador que caen en una **desventaja activa** (`heldSince` informado y `exitedAt` a `null`); un premio ganado sin lanzar no marca ninguna. Con el modo apagado devuelve 0 | Worker, en cada pasada |
| `autoFulfillObjectAwards()` | Cierra solo el premio con **desventaja activa** cuya primera partida posterior cumple la desventaja, con los hechos del resumen; un premio ganado sin lanzar no se revisa. Con el modo apagado no lee nada | Worker, en cada pasada, después de `applyObjectBlocks()` |
| `disableObjectsMode()` | Cierra los premios abiertos (incluidos los ganados sin lanzar) y desbloquea todas las partidas marcadas: el efecto de apagar el modo | `saveEditionConfig`, fuera de la transacción |
| `throwObject()` | Valida el lanzamiento, anota `ObjectThrow` y mueve la ventana si no se devuelve (marcando antes solo la ventana activa del lanzador, si la tenía). Si se devuelve, el objeto se pierde y `heldSince` se fija en `now` si el lanzador no tenía desventaja activa. Rechaza el lanzamiento si el objetivo ya tiene una desventaja activa de ese tipo o si una devolución aplicaría una segunda desventaja del mismo tipo al lanzador. Con el modo apagado o la edición terminada lanza un error | Comando `/lanzar-objeto` y `throwObjectAction()` del panel |
| `readObjectThrowBlockers()` | Los lanzamientos del objeto y las desventajas activas del mismo tipo: la lectura que comparten el lanzamiento, el autocompletado y el panel | `throwObject()`, el comando y `readObjectThrowBlockersForAdmin()` |
| `readObjectThrowBlockersForAdmin()` | Los bloqueos de cada premio abierto con la misma lectura que `readObjectThrowBlockers()`, sin la ventana de 14 días del historial | Panel (lectura de la página) |
| `fulfillObject()` | Da la desventaja **activa** por cumplida sobre una partida y desbloquea esa y las posteriores; rechaza un premio ganado sin lanzar (`heldSince = null`). Con el modo apagado lanza un error | `autoFulfillObjectAwards()` y, como respaldo, el panel vía `fulfillObjectAction()` |
| `listObjectAwardsForAdmin()` | Devuelve los premios de los últimos 14 días con nombres, perfiles, desventaja y lanzamientos ya resueltos. No se filtra por el modo: el histórico se sigue viendo | Panel (lectura de la página) |
| `listAwardMatchesForAdmin()` | Las partidas del portador actual posteriores a `heldSince`, con su `excludedByAwardId`, para elegir la que cumple la desventaja; devuelve vacío si el premio no tiene desventaja activa | Panel (lectura de la página) |
| `listObjectThrowTargetsForAdmin()` | Los aprobados con nombre, perfil y puesto en la clasificación vigente, ordenados por puesto | Panel (lectura de la página) |

- **Una sola ventana por objeto.** `ObjectAward.heldSince` y `exitedAt` describen la
  ventana **activa actual**, no un histórico de tramos. Un premio ganado sin lanzar no
  tiene ventana (`heldSince = null`). Al lanzar sin devolución, si el lanzador tenía
  ventana activa se consolidan sus partidas ya marcadas y la fila se reabre con el
  objetivo en `now` (por eso `exitedAt` vuelve a `null`); si era el ganador sin lanzar,
  no se marca ninguna partida suya. Al devolverse, si el lanzador no tenía desventaja
  activa se fija `heldSince = now` y si ya la tenía se conserva: el objeto se pierde y
  ya no se puede relanzar.
- **El premio del día.** `syncDailyObjectAwards()` hace **una** consulta cruda sobre
  `Match` unida a `Player` con `rankedMatchSql()` —la misma regla que puntúa y la
  ventana completa de la edición— más `result = 'WIN'` y `winReason` informado. Los
  triples `(kind, day, winnerId)` ya existentes se excluyen antes de proponerlos
  (`pickDailyAwards()`) y la inserción usa
  `createManyAndReturn({ skipDuplicates: true })` sobre
  `@@unique([kind, day, winnerId])`: dos pasadas simultáneas no crean el mismo premio
  dos veces. Como `winReason` solo existe cuando se ha guardado el resumen de la
  partida y los resúmenes se piden de más nuevos a más viejos, la primera victoria
  con resumen conocido puede no ser la más temprana. Por eso la pasada consulta
  aparte las victorias de ese jugador y día UTC que siguen con `summaryCheckedAt` a
  `null` dentro de la ventana de revisión (`pendingAwardDaysQuery()`, con el mismo
  filtro `historyPublic is distinct from false` que `summaryCandidateQuery()`): mientras
  exista alguna, el premio de ese jugador y día **no se crea**
  (`removePendingAwardDays()`). Cuando todas tienen respuesta concluyente o pasa la
  ventana, `pickDailyAwards()` elige la victoria más temprana por `startedAt` (y, a
  igualdad, `gameId` y `playerId` menores) y el premio nace correcto. Si el premio ya
  existía y llega tarde el resumen de una victoria anterior, `reconcileAwardWinners()`
  corrige solo `winnerMatchId` cuando la candidata es estrictamente anterior a la
  partida actual; el portador, la desventaja y los lanzamientos no se tocan, y un alta
  manual sin candidata anterior (o con partida actual anterior) se queda como está. Las
  lecturas de candidatas, pendientes y premios existentes van en la misma transacción
  `RepeatableRead`, para que un resumen no se confirme entre ellas y la elección salga
  de una foto coherente.
- **La desventaja** se sortea con `pickPenalty()` en el momento de crear el premio y
  se guarda su id (`penaltyId`), no el texto. El azar entra por parámetro
  (`random`); por defecto es `Math.random()`, porque no es un secreto y evita
  depender de `node:crypto` en el runtime de los Workers.
- **Los bloqueos son idempotentes.** `applyObjectBlocks()` solo recorre desventajas
  activas (`heldSince IS NOT NULL` y `exitedAt IS NULL`) y solo marca partidas con
  `excludedByAwardId` a `null`; dos pasadas seguidas dejan el mismo estado. Devuelve
  cuántas ha marcado. Un premio ganado sin lanzar nunca se marca.
- **El lanzamiento** consolida la ventana activa del lanzador (si la tenía) **antes**
  de moverla y anota el `ObjectThrow` en la misma transacción. La probabilidad sale de
  `PlayerScore.rank` del ruleset vigente; si falta la fila de alguno de los dos, se
  degrada a `0,01` con `throwReturnProbability()` y el lanzamiento no se bloquea.
- **La pasada del worker** resuelve primero la **evidencia de directo**
  (`captureMatchStreamEvidence()`, solo con `streamingRequired`), revoca después los
  premios sobre partidas excluidas y ejecuta los tres pasos de siempre **después** del
  resumen de partida y **antes** de decidir si recalcula: crear premios, reconciliar su
  victoria más temprana, marcar ventanas y cerrar las desventajas cumplidas. Cada paso va en su `try`/`catch`: un
  fallo no tumba la pasada, se avisa por `console.warn` y queda en `objectsError` del
  resumen y del rastro. Si se creó algún premio, se **revocó** alguno, se marcó alguna
  partida o se cerró algún objeto, la pasada **fuerza el recálculo** de la
  clasificación (`shouldRecomputeScores()`). Con el modo apagado, los tres pasos no
  hacen nada (y la revocación tampoco): el servicio lo comprueba antes de consultar
  partidas y devuelve vacío.
- **La revocación es idempotente.** `revokeObjectAwardsFromStreamExcluded()` solo
  mira partidas con `streamExcludedAt` informado y premios con `exitedAt` a `null`: lo
  revocado desaparece y lo marcado se vuelve a marcar en cada pasada hasta que el
  admin lo resuelva. Busca por `winnerMatchId in (...)` porque ese campo no tiene
  clave foránea; al borrar el premio, el `Cascade` se lleva sus `ObjectThrow`,
  `ObjectDraft` y `ObjectNotice`, y como no hay lanzamientos no queda ninguna partida
  marcada que desbloquear. Un premio **ya lanzado** no se toca: borrarlo dejaría
  partidas con `excludedByAwardId` sin la fila que lo explica; se queda para que el
  admin decida desde `/admin/objetos`.

### Estados de la ventana

| Estado | `holderId` | `heldSince` | `exitedAt` | `satisfiedByMatchId` |
|---|---|---|---|---|
| Ganado sin lanzar (inactivo) | `winnerId` | `null` | `null` | `null` |
| Desventaja activa (recibido o movido) | objetivo del lanzamiento | instante del lanzamiento | `null` | `null` |
| Devuelto, ganador sin desventaja previa | lanzador (`winnerId`) | instante de la devolución | `null` | `null` |
| Devuelto, lanzador con desventaja activa | lanzador | el que ya tenía | `null` | `null` |
| Cumplido | portador | cuando empezó la desventaja | `startedAt` de la partida que cumple | esa partida |
| Cerrado sin cumplir (apagar modo) | portador | el que tuviera | `now` | `null` |

Solo la **desventaja activa** (`heldSince` informado y `exitedAt` a `null`) bloquea
partidas, se puede cumplir y entra en el cumplimiento automático. Un objeto **ganado
sin lanzar** tiene `heldSince = null`: no bloquea, no se auto-cumple y se puede lanzar.

La fila guarda **una** ventana, así que al moverla no cabe el cierre de la anterior:
su rastro queda en las partidas que ya se marcaron (`Match.excludedByAwardId`) y en
el `ObjectThrow` que anotó el lanzamiento. Por eso `exitedAt` vuelve a `null` al
cambiar de portador, que es lo que deja la desventaja nueva activa. Una devolución
fija `heldSince = now` si el lanzador no tenía desventaja activa, o conserva el que
ya tenía, y consume el objeto: no vuelve a su mano y no se puede relanzar.

## Cumplimiento automático

El cumplimiento de la desventaja es **automático con el resumen de la partida**.
El worker ya pide ese resumen para las métricas de los objetivos, así que
no hay peticiones nuevas: lo que se guarda es una **evidencia compacta y versionada**
de lo que pasó dentro (`Match.summaryObjectFacts`, forma en
[`MODELO-DATOS.md`](./MODELO-DATOS.md#match)).

### Las reglas

Las evalúa `penaltySatisfied()` (`src/lib/object-penalties.ts`), que es pura y
devuelve `true` (cumple), `false` (incumple) o `null` (**no hay datos**: ni cumple ni
incumple). **Solo una victoria puede cumplir**: en una derrota devuelve `false` sin
mirar los hechos, aunque la condición se cumpliera.

| `penaltyId` | Cumple si… | Sale de |
|---|---|---|
| `sin-recoger-reliquias` | no hay ninguna recogida de reliquia (`pickupRelic`); los depósitos (`*DepositRelic*`) no cuentan | `actions` |
| `sin-unidades-monasterio` | no se terminó ninguna unidad de monasterio después del segundo 0 | `buildOrder` |
| `sin-victoria-sagrada` | ganó con un motivo que no es sagrado ni religioso | `result`, `winReason` |
| `sin-2tc` | en ningún instante hubo dos centros urbanos activos: 1 en el segundo 0, y se aplican construcciones y destrucciones en orden | `buildOrder` |
| `sin-militares-5min` | no se terminó ninguna unidad de combate entre 1 y 300 segundos | `buildOrder` |
| `sin-barcos-pesqueros` | no se terminó ningún barco pesquero | `buildOrder` |
| `sin-fuertes` | no se construyó ningún fuerte (Keep genérico) en toda la partida | `buildOrder` |
| `sin-murallas` | no se construyó ninguna muralla ni palizada; que luego se derribe no importa | `buildOrder` |
| `victoria-minuto-25` | ganó y la partida duró **1500 segundos o más** | `result`, `durationSeconds` |
| `sin-fuerte-toda-la-partida`, `sin-guarecer-reliquias` | **no se evalúan**: retiradas (ver [Desventajas](#desventajas)) | — |

- Solo cuentan las partidas del portador y **solo las victorias cumplen**: una
  derrota no cierra ninguna desventaja, se respete o no la condición. Una derrota sin
  resumen, por eso, ya no detiene el recorrido: no puede cumplir nada.
- Un centro urbano **reconstruido tras derribar el anterior** cumple `sin-2tc`; dos
  solapados no. En el mismo segundo, la destrucción se aplica antes que la
  construcción.
- Lo que ya está en una columna (`result`, `durationSeconds`, `winReason`) **no se
  deduce** del `buildOrder`: son dos fuentes y la de la columna manda.

### La forma de los hechos

`Match.summaryObjectFacts` es un JSON versionado (`version: 2`) con los instantes en
segundos desde el inicio, ordenados y **sin el segundo 0**: lo que existe en el
arranque (la unidad inicial, el centro urbano de salida) no se creó en la partida.

```jsonc
{
  "version": 2,
  "townCentersBuilt": [400],        // sin el del segundo 0, uno por edificio
  "townCentersDestroyed": [900],
  "keepsBuilt": [720],
  "monasteryUnitsFinished": [610],
  "fishingBoatsFinished": [],
  "combatUnitsFinished": [120, 240],
  "relicPickups": [700],
  "wallsBuilt": [380]
}
```

- **`null` no es cero.** Una lista a `null` es "no se pudo leer": si el `buildOrder`
  no se puede leer, sus siete listas salen a `null` (nunca vacías); si falta `actions`,
  las recogidas salen a `null`. La columna entera a `null` es "no hay resumen".
- **Tolerancia con la v1.** `readObjectFacts()` acepta la forma anterior para no
  invalidar lo guardado: de una fila v1 conserva las seis listas compartidas y deja
  `relicPickups` y `wallsBuilt` a `null`, porque la v1 guardaba depósitos y no tenía
  murallas. En la v2 la lectura es estricta: un instante ilegible invalida el conjunto.
- **Qué es un fuerte**: el **Keep genérico**, con sus 19 variaciones. Quedan fuera el
  *outpost*, las murallas y los landmarks únicos (el `tughlaqabad_fort` de Delhi, por
  ejemplo).
- **Qué es una muralla**: los cinco `baseId` de `buildings/all.json` —`palisade`,
  `palisade-gate`, `stone-wall`, `stone-wall-gate` y `stone-wall-tower`—, con todas
  sus variantes de civilización y sin las `landmark`: 112 `pbgid`. La Great Wall
  Gatehouse y el acueducto mongol no entran.
- **Qué es una unidad de monasterio**: la variación con clase `monk` cuyo
  `producedBy` incluye un edificio religioso (`monastery`, `mosque`, `prayer-tent`,
  `dome-of-the-faith`, `grand-winery`, `buddhist-temple`, `shinto-shrine` o
  `shaolin-monastery`): 27 `pbgid`, del monje y el prelado al erudito, los imanes, los
  chamanes, el sacerdote sintoísta, el derviche, el monje ikko-ikki y el monje budista.
- **Qué es una unidad de combate**: militar de tierra o agua, sin exploradores
  (`scout`: explorador, explorador guerrero, el del hipódromo y el khan), sin monjes
  ni prelados (salvo los de combate: monje guerrero, caballero hospitalario y monje
  guerrero del kanato) y sin apoyo (economía, comercio, sanación y el oficial de
  apoyo). Los barcos de demolición y de fuego sí cuentan.
- Los conjuntos de `pbgid` se mantienen a mano desde `github.com/aoe4world/data`,
  como el de aldeanos de `summary-anomalies.ts`: un DLC que añada variantes dejará sus
  ids fuera hasta que se actualicen, y eso solo puede **infravalorar** el
  incumplimiento.

### El orden del worker y la parada

1. Se resuelve la **evidencia de directo** de la pasada
   (`captureMatchStreamEvidence()`), que puede marcar `streamExcludedAt` en partidas
   de esta misma pasada. Solo se ejecuta con `edition.streamingRequired`.
2. Se **revocan** los premios sobre partidas excluidas
   (`revokeObjectAwardsFromStreamExcluded()`): los nunca lanzados se borran y los ya
   lanzados quedan marcados para el admin. Va antes de crear premios nuevos y en la
   misma guarda de la retransmisión obligatoria.
3. Se crean los premios que falten (`syncDailyObjectAwards()`) y se avisan.
4. Se marcan las partidas de las ventanas abiertas (`applyObjectBlocks()`).
5. Se cierra lo que se haya cumplido con el resumen (`autoFulfillObjectAwards()`).
6. Se decide si toca recalcular: si se creó algún premio, se revocó alguno, se marcó
   alguna partida o se cerró algún objeto, sí.

`autoFulfillObjectAwards()` recorre los premios con **desventaja activa**
(`heldSince` informado, `exitedAt` a `null`) y, en cada uno, las partidas que ese
premio tiene marcadas (`excludedByAwardId`, `startedAt > heldSince`), **de la más
antigua a la más nueva**. Un premio ganado sin lanzar no se revisa:

| Partida | Qué hace |
|---|---|
| Cumple (`true`) | Cierra el objeto con esa partida (`fulfillObject()`) y deja de mirar |
| Incumple (`false`) | Sigue con la siguiente |
| **Sin datos** (`null`) | **Se detiene** y no mira las posteriores |

- La parada es la parte fina: una partida anterior **sin resumen** podría cumplir la
  desventaja, y cerrar el objeto sobre una posterior dejaría la anterior (y las de en
  medio) excluidas para siempre sin motivo. El objeto se queda pendiente y lo revisa
  el admin. Un 404 de una partida recién terminada no es definitivo: el worker lo
  reintenta pasado el margen de publicación (ver [`OPERACION.md`](./OPERACION.md#resumen-de-partida)).
- Es idempotente y tolerante a carreras: el modo puede apagarse, el premio puede dejar
  de estar pendiente o el portador puede cambiar entre la lectura y la escritura;
  `fulfillObject()` lo vuelve a validar y un fallo en un premio no impide cerrar los
  demás.
- La regla de exclusión no cambia: la ventana sigue siendo `startedAt > heldSince`, así
  que una partida **ya en juego** cuando llega la desventaja no la cumple; la
  siguiente que empiece, sí.
- El worker **prioriza los summaries de los portadores** en la cola del resumen (ver
  [`OPERACION.md`](./OPERACION.md#resumen-de-partida)): sin el de su partida no se
  puede cerrar el objeto, y mientras siga abierto sus victorias no cobran los puntos de victoria.

### El respaldo manual del admin

El panel conserva el cumplimiento manual (`fulfillObjectAction`) para los casos en
que el automático no puede decidir: una partida sin resumen, un `buildOrder` ilegible,
un resumen que llega tarde o un premio histórico con la desventaja retirada. Marca la
partida a mano con el mismo efecto (la partida cuenta y las anteriores no), y su aviso
sale al canal como el del automático.

### Alta manual por rendición

Es la **única excepción** a que una rendición no dé objeto. Solo se aplica a **Reliquia
pagana** (`RELIQUIA`) y **Monumento** (`MONUMENTO`); la **Moneda** no se puede
otorgar a mano. El admin revisa el VOD (que debe seguir disponible en la plataforma de
streaming) y, si el rival se rindió con **5 minutos o menos** para completar la
maravilla o **3 minutos o menos** para la victoria sagrada, lo entrega desde
`/admin/objetos` (`grantObjectAwardAction`, con `kind` y `matchId`).

- **Qué exige el servicio** (`grantObjectAwardManually()`): modo de objetos encendido,
  tipo `RELIQUIA` o `MONUMENTO`, partida existente de un jugador aprobado, victoria
  (`result = WIN`) con motivo de rendición (`isSurrenderWinReason()`) y que la
  partida sea clasificatoria de la edición actual (la misma ventana, modos, corte de
  inscripción y equipos equilibrados que el worker, vía `rankedMatchSql()` y
  `countsAsRanked()`). Si la edición exige retransmisión (`streamingRequired`),
  además la partida no puede tener el directo marcado como **no verificado**
  (`streamVerified === false`): el alta se rechaza con el motivo en español. Con la
  retransmisión apagada, un `streamVerified` falso de una edición anterior no bloquea.
  Los fallos lanzan `Error` con el texto en español ya redactado.
- **Derivación**: `day = objectDay(startedAt)`, `winnerId` y `holderId` = el
  jugador de la partida, `winnerMatchId = Match.id`, `heldSince = null` y la desventaja
  se sortea con `pickPenalty()`. Ganar no aplica la desventaja: la propia victoria y
  las siguientes puntúan con normalidad hasta que el ganador lance el objeto.
- **Unicidad y carrera**: no se crea si ya existe un `ObjectAward` para
  `(kind, day, winnerId)`; si dos altas coinciden, el `P2002` de
  `@@unique([kind, day, winnerId])` se traduce en el mismo error en español. Otro
  jugador sí puede recibir ese mismo tipo ese día.
- **Efectos**: la acción llama a `applyObjectBlocks()` (el premio nuevo no marca
  ninguna partida mientras no se lance), recalcula (`recomputeScores()`), manda el
  aviso de premio nuevo (`announceNewObjectAwards()`)
  y el privado al portador (`notifyNewObjectHolders()`), tolera fallos de Discord y
  revalida `/admin/objetos`, `/` y el layout `/(public)`, como el resto de acciones.
- **Candidatas del panel**: `listManualGrantCandidatesForAdmin()` devuelve las
  victorias por rendición de aprobados que son clasificatorias de la edición actual,
  de más reciente a más antigua, con `matchId`, `gameId`, jugador (`playerId`,
  `playerName`, `profileId`, `profileUrl`), `matchUrl`, `startedAt`, `day` y
  `availability` para `RELIQUIA` y `MONUMENTO` (`{ available, existingAwardId }`),
  calculada para el jugador de la partida y su día UTC. La vista lleva esa
  disponibilidad para que el formulario solo ofrezca los tipos libres; `MONEDA` no se
  lista.

## Operación

### Lanzar con `/lanzar-objeto`

El comando, sus botones y sus textos se definen en
[`src/lib/discord/object-command.ts`](../src/lib/discord/object-command.ts) (puro) y la
base y las respuestas en
[`src/lib/discord/object-command-service.ts`](../src/lib/discord/object-command-service.ts).
El endpoint es el de siempre, `POST /api/discord/interactions`.

1. **`/lanzar-objeto`** con dos opciones obligatorias y autocompletadas:
   - `objeto`: los premios **abiertos y no perdidos** del portador —ganados sin lanzar
     o con desventaja activa—, con tipo y desventaja (`Tipo — desventaja`). Lista
     todos los premios lanzables del portador, hasta el máximo de 25 opciones de
     Discord. Si dos premios comparten rótulo se añade el día UTC
     (` · AAAA-MM-DD`) o, si coincide o falta, los primeros 8 caracteres del id del premio.
   - `objetivo`: los aprobados, sin el propio portador; muestra nombre y puesto
     (`Nombre · #3` o `Nombre · sin clasificar`). Quien no puede recibir el objeto
     **sigue apareciendo al final con el motivo** (`— no puede: ya tiene una desventaja
     activa de este tipo` o `— ya le lanzaste este objeto hoy`) en vez de ocultarse.
2. Antes de crear el borrador se comprueban los bloqueos del receptor con
   `readObjectThrowBlockers()` y `diagnoseThrowBlock()`: si ya recibió este mismo objeto
   hoy o ya tiene una desventaja activa de este tipo, el bot contesta **en el acto**
   con el motivo exacto y sin crear `ObjectDraft`. También rechaza el lanzamiento si una devolución aplicaría una
   segunda desventaja del mismo tipo al lanzador. Si falta elegir `objeto` u
   `objetivo`, el bot lo dice y, si no aparece la opción `objeto` porque el comando está
   registrado con una versión antigua, recuerda registrarlo con `npm run discord:commands`.
3. Si pasa las validaciones, el bot contesta **en efímero** con el objeto, la
   desventaja, el objetivo y el aviso de que el lanzamiento es definitivo y puede
   devolverse: si no se devuelve, el objetivo tiene que cumplir la desventaja; si se
   devuelve, se queda en el lanzador y el objeto se pierde. Dos botones: «Confirmar
   lanzamiento» (`po:c:<token>`) y «Cancelar» (`po:x:<token>`).
4. El botón de **confirmar** reclama el borrador con una escritura condicional —dos
   pulsaciones no lanzan dos veces— y ejecuta, en este orden: `throwObject()`,
   `applyObjectBlocks()` (marca la desventaja activa del receptor, o la del lanzador
   si la devolución le acaba de empezar), `recomputeScores()`,
   invalidación de la caché pública, aviso al canal, privados y edición del mensaje.
   Discord recibe `type 6` (diferida) y el resultado llega por el webhook de la
   interacción, porque todo eso no cabe en los tres segundos del límite.
5. El botón de **cancelar** resuelve el borrador y deja el mensaje con «Lanzamiento
   cancelado».

- **El borrador** (`ObjectDraft`) vive **15 minutos** y guarda el premio, el portador,
  el objetivo y la cuenta que lo pidió. Caduca o se resuelve, y solo esa cuenta puede
  pulsar sus botones. El `token` no se expone nunca.
- **Si el lanzamiento falla** (una regla, el objeto perdido, el modo apagado) el
  mensaje dice el motivo exacto que devuelve `throwObject()` —incluido el bloqueo
  concreto del receptor— y el borrador **vuelve a quedar vivo** para reintentar: no se
  lanza nada y el objeto sigue como estaba.
- **La partida en juego no se toca**: la ventana es `startedAt > heldSince`, así que
  la que ya estaba en curso cuando se lanzó no se excluye y la siguiente que empiece
  sí. El panel y el overlay lo enseñan en el sondeo siguiente (ver
  [Frescura](#frescura)).

### Lanzar, cumplir y otorgar desde el panel

Las acciones viven en
[`src/app/admin/objetos/actions.ts`](../src/app/admin/objetos/actions.ts) y las sirve
la página `/admin/objetos`. Las cuatro exigen `requireAdmin()`.

| Acción | Campos (`FormData`) | Qué hace |
|---|---|---|
| `throwObjectAction` | `awardId`, `toId` | **Respaldo** del comando: llama a `throwObject()` (acepta un objeto ganado sin lanzar o con desventaja activa), marca las ventanas, manda los mismos privados que el comando y devuelve el resultado con la probabilidad aplicada |
| `fulfillObjectAction` | `awardId`, `matchId` | Llama a `fulfillObject()` y da la desventaja **activa** por cumplida sobre esa partida (**respaldo** del automático); rechaza un premio ganado sin lanzar |
| `grantObjectAwardAction` | `kind`, `matchId` | **Alta manual excepcional** por rendición: llama a `grantObjectAwardManually()`, marca las ventanas, recalcula y manda el aviso y el privado del premio nuevo |
| `resendObjectNoticeAction` | `awardId` | Reenvía el último privado del portador actual (premio, lanzamiento o resultado) |

- **Estado**: `{ ok, message }`, con `INITIAL_THROW_OBJECT_STATE`,
  `INITIAL_FULFILL_OBJECT_STATE`, `INITIAL_GRANT_OBJECT_STATE` e
  `INITIAL_RESEND_OBJECT_STATE` en
  [`src/app/admin/objetos/state.ts`](../src/app/admin/objetos/state.ts): un fichero
  `"use server"` solo puede exportar funciones asíncronas. Los errores del servicio ya
  están redactados en español y se devuelven tal cual. No hay `redirect`.
- **Después del cambio**: `applyObjectBlocks()` y `recomputeScores()` en su propio
  `try`/`catch`. Si el recálculo falla, el lanzamiento, el cumplimiento o el alta
  manual **no** se deshacen: el mensaje avisa de que la clasificación se pondrá al día
  en la siguiente pasada del worker. El lanzamiento del panel lee el portador
  **anterior** antes de tocarlo, manda el privado del resultado a quien lanzó y, si el
  objeto viaja, el del lanzamiento recibido al objetivo: el estado de `ObjectNotice`
  queda igual que por el comando y el reenvío funciona por las dos vías. El alta manual
  manda el aviso de premio nuevo al canal y el privado `HOLDER` al portador, con la
  misma tolerancia a fallos de Discord que el worker.
- **Revalidación**: `/admin/objetos`, `/` y el layout `/(public)`, porque la
  desventaja mueve puntos de la clasificación pública.

### Frescura

Lo que se acaba de lanzar tiene que verse **en el sondeo siguiente**, no en la pasada
del worker (1-3 minutos):

| Superficie | Cómo se entera |
|---|---|
| Clasificación y `/objetos` (web) | `recomputeScores()` en la misma confirmación o acción, `invalidatePublicCache()` (la TTL de 30 s del isolate) y `revalidatePath("/")`, `("/(public)", "layout")` y `/admin/objetos`, por el comando y por el panel |
| API del overlay | Lee la base directamente en cada petición; su tarjeta sondea cada 30 s, así que refleja el cambio sin caché por medio |
| Panel | La acción y el servicio revalidan `/admin/objetos`; el botón de reenviar no recalcula nada |

La invalidación de la caché **no cruza isolates**: vacía la del que atiende la
petición y los demás se enteran al vencer su ventana de 30 s o al arrancar en frío. Es
aceptable porque las páginas son dinámicas y el overlay no pasa por esa caché.

### Página del panel

`/admin/objetos` ([`src/app/admin/objetos/page.tsx`](../src/app/admin/objetos/page.tsx))
es un componente de servidor: hace `requireAdmin()`, lee las tres listas y la puerta
del modo, y pinta la pantalla. La lógica de negocio no está en el cliente; los
componentes de cliente solo
llevan el estado de los formularios (`useActionState`), el botón (`useFormStatus`) y
la banda de confirmación (`useActionFeedback`), que conserva el éxito cuando la tarjeta
deja de estar pendiente y desaparece del listado. El error se queda bajo el botón.

| Bloque | Qué enseña |
|---|---|
| **Pendientes ahora** | Una tarjeta por objeto abierto (ganado sin lanzar o con desventaja activa): desventaja, día UTC, ganador, portador y desde cuándo empezó la desventaja, historial de lanzamientos y los formularios que sigan disponibles (solo con el modo encendido; un objeto perdido no ofrece lanzar) |
| **Alta manual por rendición** | Las partidas candidatas de `listManualGrantCandidatesForAdmin()`, con jugador, perfil, partida, día UTC y si Reliquia y Monumento están libres ese día; el formulario manda `kind` y `matchId` y solo ofrece los tipos disponibles (solo con el modo encendido) |
| **Historial** | Los objetos ya cerrados, compactos, con la partida que cumplió la desventaja enlazada a AoE4World |

- **El lanzamiento no se ofrece si no puede funcionar.** Si el objeto **se perdió** al
  devolverse un lanzamiento, la tarjeta lo explica en su lugar y no ofrece el
  formulario; la desventaja sigue pendiente y se puede dar por cumplida. Un ganado sin
  lanzar sí ofrece lanzar (no así cumplir). Los destinos que ya recibieron este objeto
  hoy o ya tienen una desventaja activa de ese tipo se listan aparte en vez de
  ofrecerse (`sameTargetBlocked()` y `sameKindBlocked()`). Si una devolución aplicaría una segunda desventaja del mismo
  tipo al portador, el formulario no se ofrece (`returnWouldDuplicateKind()`). Las
  reglas se leen de `src/lib/objects.ts`, no se reescriben en la página.
- **Campos de la vista del panel** (`ObjectAwardAdminView`): además de `heldSince`,
  `exitedAt`, `pending` y `lost`, incluye `origin` (`won` / `received`),
  `disadvantageActive` (desventaja activa: bloquea y se puede cumplir), `canThrow` y
  `canFulfill`. `pending` es solo "premio abierto" (`exitedAt = null`), no que tenga
  desventaja activa.
- **El cumplimiento** trae solo las partidas del portador posteriores a `heldSince`
  (vacío si el premio está ganado sin lanzar),
  con fecha, rival, mapa, resultado y si la partida lleva la marca de este objeto o
  por otro. Cada una llega además con su **veredicto** frente a la desventaja
  (`verdict`: `cumple`, `no-cumple` o `sin-datos`; `verdictReason`: el texto corto),
  calculado con la misma lectura de hechos que hace el worker. No filtra: el cierre
  manual acepta cualquier partida posterior a `heldSince`, la cumpla o no, que es el
  **respaldo** del automático para una partida sin resumen o para corregir. El aviso
  recuerda que la partida elegida y las posteriores vuelven a puntuar y las anteriores
  no.
- **La probabilidad no se guarda.** `ObjectThrow` conserva la tirada (`roll`) y si se
  devolvió, pero no el umbral que se aplicó; la tarjeta enseña la tirada y el
  resultado, y lo dice.
- **Con el modo apagado** la cabecera avisa de que en esta edición no se crean objetos
  ni se excluyen partidas y no se ofrecen los formularios de lanzar, cumplir ni alta
  manual; el historial se pinta igual. Si un fallo dejara algún pendiente, su tarjeta
  se enseña sin acciones.
- **El estado del privado ya viaja en la lectura** (`holderNotice`, con su estado, la
  cuenta y el motivo, y la cuenta del portador en `holder.discordUserId` y
  `holder.discordUsername`) y la acción de reenviar existe
  (`resendObjectNoticeAction`). La tarjeta que lo pinta y el botón son de la fase de
  interfaz.

### Avisos del bot

Van al canal **`#objetos`** (`DISCORD_BOT_TOKEN` + `DISCORD_OBJECTS_CHANNEL_ID`, ver
[`OPERACION.md`](./OPERACION.md)), no al de avisos generales, desde
[`src/lib/object-announcements.ts`](../src/lib/object-announcements.ts).

| Aviso | Lo lanza | Qué cuenta |
|---|---|---|
| Premio nuevo | El worker, justo después de `syncDailyObjectAwards()`, uno por premio creado, y `grantObjectAwardAction()` en el alta manual | Objeto, ganador, motivo y desventaja sorteada; recuerda que puede lanzarlo con `/lanzar-objeto` y que la desventaja la cumple quien lo recibe |
| Lanzamiento | El comando `/lanzar-objeto` al confirmar, y `throwObjectAction()` desde el panel | Objeto, lanzador, objetivo, probabilidad, si se ha devuelto o no (si no, el objetivo tiene que cumplir la desventaja; si se devuelve, la cumple el lanzador y el objeto se pierde) y la desventaja |
| Desventaja cumplida | `autoFulfillObjectAwards()` desde el worker, y `fulfillObjectAction()` cuando la marca el admin | Objeto, portador y desventaja superada |

- **Tolerantes**: sin token o sin canal no se envía nada y no se falla; un fallo de la
  base o de Discord queda en `console.warn` y no tumba la acción ni la pasada del
  worker.
- **Sin menciones**: los mensajes llevan `suppressMentions`, para que un `@` en el
  nombre de un jugador no pinguee al servidor. No mencionan al rol de participante.
- Los textos se componen en funciones puras del mismo módulo
  (`newObjectAwardAnnouncementText()`, `objectThrowAnnouncementText()`,
  `objectFulfillmentAnnouncementText()`) y se prueban sin base en
  `tests/unit/lib/object-announcements.test.ts`.

### Avisos privados

El bot también escribe **por privado**, desde
[`src/lib/discord/object-notices.ts`](../src/lib/discord/object-notices.ts) y con los
textos de `object-command.ts`:

| Privado | Cuándo | Qué cuenta |
|---|---|---|
| **Premio** (`HOLDER`) | El worker, **después** del aviso a `#objetos`, y `grantObjectAwardAction()` en el alta manual | Has ganado el objeto, la desventaja, que **ganar no la aplica** (sin lanzarlo tus partidas puntúan con normalidad), que la cumple quien lo recibe al lanzarlo con `/lanzar-objeto` y que si el lanzamiento se devuelve la cumples tú y el objeto se pierde |
| **Lanzamiento recibido** (`TARGET`) | Al lanzar —por el comando o desde el panel— si **no** se devuelve | Quién se lo lanzó, la desventaja, que sus victorias no suman los puntos de victoria hasta cumplirla, que la partida **ya en juego** no se ve afectada y la siguiente que empiece sí, y que se puede volver a lanzar |
| **Resultado** (`RESULT`) | Al lanzar —por el comando o desde el panel—, al lanzador, se devuelva o no | Si se devolvió: la desventaja se queda contigo y el objeto se pierde. Si no: el objetivo tiene que cumplir la desventaja (tus partidas puntúan con normalidad) |

- **Si el lanzamiento se devuelve, el objetivo no recibe nada**: el objeto no llegó a
  nadie.
- **Cada aviso, una sola vez y a quien toca.** `HOLDER` solo lo manda el worker al
  crear el premio; `TARGET` solo un lanzamiento aceptado; `RESULT` solo a quien lanzó.
  La fila única `(objeto, jugador, tipo)` hace que un reintento o un reenvío
  **actualice** el mismo aviso en lugar de acumular mensajes.
- **El estado se guarda** en `ObjectNotice`: `SENT` (con `messageId` y la cuenta),
  `NO_ACCOUNT` (no hay cuenta de Discord que resolver) o `FAILED` (había cuenta y el
  envío falló, con el motivo). Es lo que el panel enseña y lo que permite **reenviar**
  con `resendObjectNoticeAction`; sin cuenta, reenviar no sirve hasta vincularla.
- **Nunca tumban nada**: un fallo de Discord deja su fila y un `console.warn`, y no
  cambia el resultado del premio ni del lanzamiento.
- **Sin menciones**: `allowed_mentions` con `parse: []`, como los avisos del canal.
- Un objeto **anterior a esta funcionalidad** no tiene fila de aviso: el panel enseña
  el botón de reenviar y el reenvío manda el del premio.

## El overlay del directo

La tarjeta de `/overlay/<profileId>` anima lo que le pasa al jugador con los objetos, en dos pasos y
en la **misma cola** que los objetivos: la ficha (objeto, desventaja y contrario) y la consecuencia
de recibirlo, lanzarlo o que se lo devuelvan. Los textos, los glifos y los tiempos están en
[`OVERLAY.md`](./OVERLAY.md#qué-muestra).

- Lo lee de [`GET /api/v0/objetos`](./API-OVERLAY.md#objetos), que devuelve los últimos eventos del
  participante en orden ascendente. El overlay pide ese feed en la carga y en cada sondeo de 30 s.
- La primera carga **siembra** los eventos vistos: no anima lo que ya había pasado.
- El feed es **opcional**: si falla, la tarjeta sigue con la clasificación y los objetivos y
  simplemente no hay novedades de objetos.
- En el configurador, «Probar objeto recibido», «Probar objeto lanzado» y «Probar objeto devuelto»
  reproducen los tres casos en la vista previa, sin tocar el torneo.

## El icono en la clasificación y en el overlay

La tabla de la web y la tarjeta del overlay enseñan un **icono de objeto** junto al nombre de quien
tiene uno activo. Es estado, no historial: dice qué objeto porta **ahora**, para quien
lo mira sepa que puede recibir un lanzamiento o que su rival está con la desventaja puesta. El
historial de esos mismos objetos sigue en `/objetos` y en el feed de `GET /api/v0/objetos`.

En la web, `ObjectBadge` lleva además el **origen** del objeto para distinguir si el portador lo tiene
por haberlo **ganado** o porque se lo han **enviado**:

| Campo de `ObjectBadge` | Valores | Qué significa |
|---|---|---|
| `kind` | `RELIQUIA` / `MONEDA` / `MONUMENTO` | Tipo del objeto (en la API: `objeto`, en minúsculas) |
| `role` | `throwable` / `disadvantage` | Papel actual (`throwable` = ganado sin lanzar; `disadvantage` = desventaja activa) |
| `origin` | `won` / `received` | `won` si el portador es el ganador original (sin lanzar o devuelto); `received` si es otra persona |
| `penaltyId` | id del catálogo o `null` | Desventaja en la web (en la API: `desventaja`, el texto) |

La API del overlay traduce `kind`, `role` y la desventaja a `objeto`, `rol` y `desventaja`; el
origen se expone en la clasificación web (`StandingRow.objects`) como `origin`.

| Papel | Cuándo | Qué enseña |
|---|---|---|
| `throwable` / `lanzable` | El portador es el **ganador original** y no lo ha lanzado nunca | Lo tiene ganado sin lanzar: puede lanzarlo y no tiene desventaja activa |
| `disadvantage` / `desventaja` | Se lo lanzaron, o lo lanzó y **se le devolvió** | Le toca cumplir la desventaja: sus victorias no pagan los puntos de victoria hasta que la cumpla |

- **Activo** es `exitedAt` a `null`. Un premio cerrado (cumplido o retirado) no se pinta. Un
  premio ganado sin lanzar es activo con `role: "throwable"`, `origin: "won"` y `heldSince` a
  `null`: no bloquea partidas.
- Solo se publica el del **portador** (`holderId`): a quien ya lo lanzó no le queda nada.
- La **devolución** es el caso fino. El lanzamiento devuelto deja al ganador como portador, así que
  comparar `holderId` y `winnerId` no basta para el papel: se mira si el objeto tiene algún
  `ObjectThrow`, porque un objeto que salió y volvió ya no se puede lanzar (`objectLost()`).
  Su origen sigue siendo `won`, pero su papel es `disadvantage`.
- Un jugador puede tener varios y la API y los datos publican **una entrada por premio activo**, sin tope ni deduplicación: puede llevar varios lanzables del mismo tipo si tiene premios ganados de días distintos; las desventajas activas no se acumulan (las reglas impiden tener a la vez más de una desventaja activa del mismo tipo, aunque la desventaja sea distinta). La web y el overlay **agrupan los lanzables del mismo tipo y la misma desventaja** en un solo icono con un contador `×2`, `×3`…; los del mismo tipo con desventajas distintas salen en iconos separados, cada uno con su contador y su desventaja, y las desventajas activas se pintan una a una. Además, un objeto lanzable y una desventaja activa pueden ser **del mismo tipo** (`sameKindBlocked()`). Salen en el orden del catálogo (reliquia, moneda, monumento); dentro de cada tipo, primero la desventaja y después el lanzable, y los empates de tipo y papel conservan el orden de los días ascendentes. El autocompletado de `/lanzar-objeto` en Discord lista todos los premios lanzables del portador hasta el máximo de 25 opciones de Discord.
- **Cómo se pinta**: en la tabla, cada icono mide 14 px (13 px en móvil) y va entre la bandera y el punto de partida o los canales; en la tarjeta del overlay, de 13 px, entre el alias y los puntos. Sin objetos no se pinta nada, ni hueco ni marcador. Los lanzables del mismo tipo y desventaja comparten un icono con el contador `×N` en la parte inferior derecha; los del mismo tipo con desventajas distintas van en iconos separados, y las desventajas activas van una a una. Nunca se oculta ningún objeto activo. En escritorio la fila envuelve los iconos en varias líneas y crece de alto si hace falta, truncando el nombre antes que desbordar; en móvil se reparten en columnas de 3 y tantas filas como hagan falta, y la fila crece de alto.
- **Color y palabra**: el color va por papel: la desventaja va en el rojo deportivo (`--loss`), también cuando es devuelta, y el lanzable en el verde deportivo (`--win`). El glifo es decorativo (`aria-hidden`); el sentido viaja en un `sr-only` y en el `title`, redactados con `objectBadgeDescription()` —por ejemplo «Moneda del Rey falsificada: Desventaja recibida al lanzar el objeto a un participante y rebotar. Se debe cumplir: No se puede hacer 2TC.», «Reliquia pagana: desventaja recibida de un lanzamiento. Se debe cumplir: …», «Moneda del Rey falsificada: tienes 1 objeto de este tipo pendiente de lanzar. Al participante que se lo lances deberá cumplir la desventaja indicada: …» o, con varios lanzables del mismo tipo y desventaja, «Moneda del Rey falsificada: tienes 3 objetos de este tipo pendientes de lanzar. Al participante que se los lances deberá cumplir la desventaja indicada: …»—, así que no depende solo del color.
- La web publica el **id** de la desventaja (`penaltyId`) y quien pinta la resuelve con `OBJECT_CATALOG`. La API publica ya el **texto**, con `""` si el id guardado no está en el catálogo ni entre las retiradas, o si el premio aún no tiene desventaja asignada.

La parte pura vive en [`src/lib/object-badges.ts`](../src/lib/object-badges.ts)
(`objectBadges()`, probada en `tests/unit/lib/object-badges.test.ts`) y el texto
explicativo de cada badge en `objectBadgeDescription()` (`src/lib/objects.ts`, probado
en `tests/unit/lib/objects.test.ts`). La lectura vive en el mismo módulo de badges:
`readObjectBadges()` resuelve toda la página con **una** consulta
(`holderId IN (...)` y `exitedAt IS NULL`) y con una lista vacía no consulta nada.
La usan las dos clasificaciones: `getStandings()` (campo `objects` de `StandingRow`) y
la del overlay (`overlayStanding()` traduce al campo `objetos` de `GET /api/v0/clasificacion`, ver
[`API-OVERLAY.md`](./API-OVERLAY.md#objetos)).

## Historial público

La página **`/objetos`** publica los objetos de la edición activa como un **feed de
eventos**, no como tarjetas por objeto: premios, lanzamientos, devoluciones y desventajas
cumplidas, mezclados de lo más reciente a lo más antiguo. Es el mismo lenguaje que el historial
de puntos (`/historial`): filtro por participante, rango de fechas con el día final completo y
paginación en servidor. Se lee con el armazón de la portada (`league-home`), con su cabecera, su
pie y su paleta, y la rejilla de las otras secciones: la introducción de página —título y resumen—
arriba con la escala común de la casa, y debajo una columna de contexto de 192 px a la izquierda
—enlace de información, selector local, leyenda de cada tipo de evento y enlace a la puntuación— y
el feed a la derecha. La explicación de la mecánica —qué es un objeto,
cómo se gana, qué implica portarlo, cómo se lanza y cómo se cumple, con el catálogo de los tres
objetos— vive en un **modal** que abre ese enlace; el feed es lo primero que se ve y no comparte
espacio con el texto. La lectura vive en
[`src/lib/object-history.ts`](../src/lib/object-history.ts) (`getObjectHistory()`).

| `kind` | Cuándo existe | `at` | `player` | `opponent` |
|---|---|---|---|---|
| `AWARD` | Se creó el `ObjectAward` | `winnerMatch.startedAt` (respaldo: `award.day`) | ganador | `null` |
| `THROW` | Lanzamiento con `returned = false` | `throw.at` | lanzador | objetivo |
| `RETURN` | Lanzamiento con `returned = true` | `throw.at` | lanzador | objetivo |
| `FULFILL` | El premio tiene `satisfiedByMatchId` | `satisfiedByMatch.startedAt` (respaldo: `exitedAt`) | portador (respaldo: ganador) | `null` |

- **Un premio cumplido genera dos eventos**: su `AWARD` y su `FULFILL`. Una **retirada**
  (`exitedAt` informado y `satisfiedByMatchId` nulo, al apagar el modo) solo genera `AWARD`.
- **Clave estable**: `award:<id>`, `throw:<id>` o `fulfill:<awardId>`. No se publican los ids
  internos, ni la tirada (`roll`), ni las probabilidades, ni `Match.id` ni `Player.id`.
- **Alcance**: la **edición activa** (`windowBounds(ruleset.window).from`, igual que el feed de
  objetos del overlay; si no hay suelo, no se acota) y solo participantes **aprobados**. El
  sujeto tiene que estar aprobado; si el contrario no existe o no lo está, el evento se conserva
  con `opponent: null`.
- **Filtros**: `jugador` es el `profileId` público (`readProfileIdFilter`), y `from`/`to` usan
  `dateRangeWhere` (el `to` incluye el día entero). El filtro de participante encuentra también
  los lanzamientos **recibidos**.
- **Paginación**: `page` y `pageSize` con `DEFAULT_PAGE_SIZE`/`MAX_PAGE_SIZE`, página acotada a
  la última con filas y `pageCount` a `0` si no hay ninguna. Un corte de base devuelve
  `{ status: "degraded", data: null }`, que la página distingue de una lista vacía.
- **Navegación**: `/objetos` es la sexta entrada de la navegación principal («Objetos»), por
  delante de «Noticias»; en la barra de móvil la clasificación se abrevia a «Puestos» y, por
  debajo de 380 px, los siete destinos se reparten en dos filas —cuatro y tres— en lugar de
  recortarse. `/historial` conserva además un selector local «Puntos / Objetos», que se pinta
  como dos opciones sobre un filete inferior, sin caja contenedora. La ruta vieja `/historial-objetos` redirige de
  forma permanente a `/objetos` conservando la búsqueda (`jugador`, `from`, `to`, `pageSize` y
  `page`).

## Exclusión de partidas

Mientras un jugador tiene una **desventaja activa** (recibió el objeto al lanzarlo, o se le devolvió
y no la tenía activa antes), sus partidas **siguen contando** para la clasificación: solo sus
**victorias** dejan de pagar los 2 puntos del objetivo `victorias` y el bono de eventos. Cuentan
para el resto de objetivos, para `wins`, `matches`, `streak` y los desempates. Un objeto **ganado
sin lanzar** (`heldSince = null`) no bloquea ninguna partida. La comparación es con `startedAt` y
**estricta** en los dos bordes:

| Partida del portador | ¿Marcada? |
|---|---|
| `heldSince = null` | No: el objeto está ganado sin lanzar y no hay desventaja activa |
| `startedAt <= heldSince` | No: ya estaba jugando cuando le llegó la desventaja |
| `startedAt > heldSince` y `exitedAt` a `null` | Sí: la desventaja sigue activa |
| `startedAt > heldSince` y `startedAt < exitedAt` | Sí: cayó dentro de la ventana |
| `startedAt >= exitedAt` | No: la ventana ya se cerró |

La marca se **materializa** en `Match.excludedByAwardId`: `applyObjectBlocks()` marca
las partidas del portador que caen dentro de la ventana y el motor la consulta con
`paysVictoryPoints()` / `victoryPointsSql()`
([`ranked-match.ts`](../src/lib/ranked-match.ts)), solo para el objetivo `victorias` y
el bono de eventos. **No** forma parte de la regla de partida clasificatoria
(`countsAsRanked()`, `rankedMatchWhere()`, `rankedMatchSql()`): una partida marcada se
sigue publicando y sigue sumando en todo lo demás.

La desventaja se da por **cumplida** con la primera **victoria** que la respeta
(`autoFulfillObjectAwards()` elige esa partida con el resumen; el admin puede marcarla
a mano como respaldo): `fulfillObject()` cierra `exitedAt` en su `startedAt`,
desbloquea las partidas del portador con ese `excludedByAwardId` y `startedAt >=
`exitedAt` —la que cumple **vuelve a cobrar**— y la siguiente también. Las anteriores
siguen marcadas: cuentan para los objetivos, pero no pagan los puntos de victoria. Si
el jugador estaba en partida cuando la desventaja le llegó, no le afecta hasta la
siguiente. La regla de qué cuenta como partida clasificatoria sigue siendo la de
[`PUNTUACION.md`](./PUNTUACION.md#qué-cuenta-como-partida-clasificatoria); esto solo
decide qué victorias cobran.

**Limitación conocida.** `applyObjectBlocks()` solo recorre ventanas **abiertas**.
Una partida que llega a la base **después** de cerrar la ventana (por un relleno
tardío, un recheck o una publicación retrasada de AoE4World) ya no se quema: se
queda con `excludedByAwardId` a `null` y cuenta. Cerrarlo exigiría guardar el
histórico de ventanas que este diseño evita a propósito.

## Verificación manual

- **Reglas puras:** `npx vitest run tests/unit/lib/objects.test.ts`. Cubre el día UTC,
  el mapeo de motivos, la primera partida del día, la probabilidad (también la
  degradada), el sorteo, la exclusión, la regla Y, el lanzamiento único por día, el
  origen del badge y el texto de la desventaja retirada, todo sin base de datos.
  `tests/unit/lib/object-awards.test.ts` prueba con un cliente falso la transición de
  `throwObject()`, `fulfillObject()`, `applyObjectBlocks()` y
  `autoFulfillObjectAwards()`: premio ganado sin lanzar que no bloquea, lanzamiento
  aceptado que activa al receptor, devolución que fija `heldSince` si el ganador no
  tenía desventaja y cumplimiento que rechaza un premio sin lanzar. El mismo fichero
  cubre `revokeObjectAwardsFromStreamExcluded()` (premio sin lanzar sobre partida
  excluida que se borra, lanzado o inconsistente que se marca, cerrado y de partida no
  excluida que no se tocan, modo apagado que no hace nada) y el rechazo del alta manual
  con el directo no verificado cuando la edición exige retransmisión. La decisión de
  recalcular y la exclusión en `countsAsRanked()` se prueban en
  `tests/unit/lib/aoe4world/sync.test.ts` y `tests/unit/lib/ranked-match.test.ts`.
- **Hechos del resumen:** `npx vitest run tests/unit/lib/aoe4world/summary-objects.test.ts`.
  Cubre la lectura del payload real (tipos capitalizados, `constructed`/`finished`,
  unidades iniciales a 0, `pickupRelic` frente a `*DepositRelic*`, las murallas y los
  landmarks que no cuentan), el `null` de lo que no se pudo leer, la validación de lo
  guardado (también la tolerancia con la v1) y que los conjuntos de `pbgid` no se
  pisan.
- **Evaluación de las desventajas:** `npx vitest run tests/unit/lib/object-penalties.test.ts`.
  Matriz de las nueve reglas activas con un caso que cumple y otro que incumple, los dos bordes
  (300 s y 1500 s), el 2TC reconstruido frente al solapado, el `null` cuando faltan
  datos y que una derrota no cumple ninguna.
- **Avisos y orden del desplegable:** `npx vitest run tests/unit/lib/object-announcements.test.ts
  tests/unit/lib/object-awards.test.ts`. Cubren los textos de los tres avisos, el
  formato de la probabilidad y el orden por puesto de los destinos de lanzamiento,
  sin base ni red.
- **Historial público:** `npx vitest run tests/unit/lib/object-history.test.ts`. Cubre el
  mapeo de los cuatro tipos, las fechas de respaldo, la retirada sin `FULFILL`, la regla de
  aprobados, el orden total, los filtros inclusivos (también los lanzamientos recibidos) y
  la paginación acotada, sin base ni red.
- **Catálogo:** comparar la tabla de [Desventajas](#desventajas) con
  `OBJECT_CATALOG` (`src/lib/objects.ts`). Los ids son la clave que se guarda.
- **Comando y privados:** `npx vitest run tests/unit/lib/discord/object-command.test.ts
  tests/unit/lib/discord/interactions.test.ts`. Cubren la definición del comando, los
  `custom_id` de los botones, la tabla de decisión de una pulsación, las opciones de
  autocompletado (texto, bloqueos, orden y tope de 25) y los textos de la confirmación
  y de los tres privados, sin base ni red. El flujo real con Discord es el checklist
  manual de [`OPERACION.md`](./OPERACION.md#comando-lanzar-objeto).
- **Esquema:** `npx prisma validate` y `npx prisma generate`. `ObjectDraft` y
  `ObjectNotice` son tablas nuevas: al aplicarlas hay que añadirlas a la lista de
  [`scripts/db-security.ts`](../scripts/db-security.ts), que ya las lleva (ver
  [`MODELO-DATOS.md`](./MODELO-DATOS.md#rls-y-privilegios)).
- **Worker:** `objects` (premios creados), `objectsBlocked` (partidas marcadas) y
  `objectsFulfilled` (desventajas cerradas solas) en el resumen de `npm run sync`;
  `objectsError` en ese resumen y en `Setting["sync.lastRun"]`. La revocación por
  falta de directo no tiene contador propio en el resumen: se ve en el aviso
  `[sync] Objetos: N premio(s) revocado(s) por partida sin directo` (con los ids que
  quedan para revisión manual) y un fallo suyo va a `objectsError` sin mover
  `lastSuccessAt`.
- **Una fila concreta:** `ObjectAward` dice quién lo ganó (`winnerId`,
  `winnerMatchId`), quién lo tiene (`holderId`, `heldSince`), si sigue abierto
  (`exitedAt`) y con qué partida se cumplió (`satisfiedByMatchId`); `ObjectThrow`
  dice cada lanzamiento y `Match.excludedByAwardId` qué partidas dejó sin pagar los
  puntos de victoria. La desventaja es `penaltyId`, que se resuelve contra el
  catálogo.

## Puesta en marcha manual

Lo que tiene que hacer la organización en producción. La lista está numerada y
ordenada en [`OPERACION.md`](./OPERACION.md#puesta-en-marcha-manual), que es el
documento operativo; aquí queda el criterio de cada comprobación.

| Paso | Cómo se comprueba |
|---|---|
| **Aplicar la migración** | **Antes de desplegar** este código: `npm run db:push` (`npm run generate` ya va en el `postinstall`). Añade `Match.summaryObjectFacts`, `ObjectDraft` y `ObjectNotice`; es aditiva y no toca datos. `npm run db:check` tiene que salir limpio y `npm run db:security` deja las dos tablas nuevas cerradas |
| **Registrar el comando** | `npm run discord:commands`, con `DISCORD_CLIENT_ID` y `DISCORD_BOT_TOKEN`. Responde con los nombres registrados; el comando global puede tardar **hasta una hora** en aparecer |
| **El scope del bot** | El bot tiene que estar invitado con `applications.commands`, o el comando no se muestra nunca. Se comprueba en el portal y se arregla re-invitando |
| **El worker lee el resumen** | Con `AOE4WORLD_MOCK` apagado, una pasada de `npm run sync` que pida al menos un resumen: `summariesError` a `null` y `summaries.fetched > 0` |
| **La cola prioriza portadores** | Con una desventaja activa, su partida sale la primera de la cola aunque no sea la más nueva |
| **Una partida real** | Tras su pasada, la fila de `Match` tiene `summaryObjectFacts` y el portador no: `exitedAt` se cierra en el `startedAt` de la partida que cumple, `satisfiedByMatchId` apunta a ella, sus `excludedByAwardId` a `null` y la pasada enseña `objectsFulfilled = 1` con la clasificación recalculada |
| **Privados** | Con un premio nuevo, el portador recibe el privado y `ObjectNotice` queda en `SENT`. Si no lo recibe, la fila dice `NO_ACCOUNT` o `FAILED` con el motivo, y el panel permite reenviar |
| **El caso contrario** | Una partida que incumple deja la desventaja activa y no avanza; una sin resumen la deja para el admin. No es un fallo |
| **Premios anteriores al despliegue** | Las partidas resumidas **antes** de esta versión no tienen `summaryObjectFacts` y no se vuelven a pedir (`apm` ya está). Un objeto con desventaja activa de entonces no se cerrará solo: se cierra a mano una vez |
| **Respaldo** | `/admin/objetos` sigue ofreciendo el lanzamiento, el cumplimiento manual y el alta manual por rendición |

## Límites conocidos

- **El motivo de la victoria se mapea por tokens**: los literales de victoria sagrada y maravilla no
  están confirmados, así que una redacción nueva de AoE4World puede no mapear hasta que se ajuste el
  catálogo de tokens.
- **Una partida que llega a la base después de cerrar la ventana no se excluye**:
  `applyObjectBlocks()` solo recorre ventanas abiertas. Es el precio de guardar una sola ventana por
  objeto; cerrarlo exigiría un histórico de tramos.
- **El cumplimiento depende del resumen**: una partida sin `summaryObjectFacts` no cierra el objeto.
  Los premios anteriores a que se guardaran esos hechos no se reclasifican y se cierran a mano una vez.
- **`sin-fuerte-toda-la-partida` está retirada** y no se evalúa; un premio histórico que la lleve solo
  se puede cerrar a mano.
- **La desventaja se sortea al crear el objeto**: no hay sorteo manual desde el panel.
- **El lanzamiento normal es `/lanzar-objeto`**; el panel es el respaldo. No hay selector de objetos en
  la web pública ni menciones al rol de participante: los privados van a la cuenta vinculada.

El worker crea los premios, aplica la exclusión, cierra las desventajas cumplidas con el resumen y
avisa por el canal y por privado. Las Server Actions y el servicio llaman a `throwObject()` y
`fulfillObject()`, que también se pueden invocar desde una consola de servidor o un script.
