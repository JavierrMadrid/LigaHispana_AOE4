# API para el overlay

Contrato de lectura que consume el overlay del stream. El esquema formal, para generadores y
validadores, está en [`openapi-overlay.yaml`](./openapi-overlay.yaml) (OpenAPI 3.2.1, versión 1.7.0).
Este documento es la versión humana: qué hay, qué significa cada campo y qué se puede esperar.

## Base

| Dato | Valor |
|---|---|
| URL | `https://laligahispana.es/api/v0` |
| Acceso | Solo lectura (`GET` y `OPTIONS`). Sin autenticación, sin cookies, sin claves. |
| CORS | `Access-Control-Allow-Origin: *` |
| Caché | `Cache-Control: no-store` |
| Polling recomendado | 30 s |

El dato de fondo cambia con las pasadas del sincronizador (una cada 1-3 minutos, ver
[`OPERACION.md`](./OPERACION.md#sincronización)); la clasificación se recalcula al final de la pasada
que trae algo nuevo, así que sondear más a menudo que 30 s no adelanta nada. Las rutas no pasan por
sesión: no están en el `matcher` del Proxy.

## Endpoints

| Endpoint | Devuelve |
|---|---|
| [`GET /participantes`](#participantes) | Los participantes aprobados: `id`, `alias`, país y avatar. |
| [`GET /clasificacion`](#clasificacion) | La fila de un participante y hasta dos vecinos, con su feed de objetivos. |
| [`GET /eventos`](#eventos) | Los últimos objetivos cumplidos o progresados de un participante. |
| [`GET /objetos`](#objetos) | Los últimos eventos de objetos de un participante: recibidos, lanzados y devueltos. |
| [`GET /objetivos`](#objetivos) | El catálogo de objetivos activos con sus puntos, su métrica y su icono. |

## `/participantes`

| Aspecto | Comportamiento |
|---|---|
| `?id=` | Opcional. `Player.profileId` como cadena (1 a 10 dígitos, sin ceros a la izquierda). |
| 200 sin `id` | Lista completa, ordenada por `profileId`. Vacía si no hay aprobados. |
| 200 con `id` | Lista de una fila. |
| 400 | El `id` no es válido (no es un entero positivo). |
| 404 | Se pidió un `id` que no existe o que no está aprobado. |

| Campo | Origen | Nota |
|---|---|---|
| `id` | `Player.profileId` | Cadena, no número. |
| `alias` | `Player.name` | Nombre con el que compite. |
| `pais` | `Player.country` | Rótulo canónico del país, o `null` si no consta. No es un código ISO. |
| `avatar_url` | `Player.avatarUrl` | URL del avatar, o `null` si no hay; entonces se dibuja un monograma. |

```json
[
  {
    "id": "7099800",
    "alias": "Miguel Narvaez",
    "pais": "España",
    "avatar_url": "https://cdn.aoe4world.com/players/7099800/avatar.png"
  },
  { "id": "6946414", "alias": "Mecroid", "pais": null, "avatar_url": null }
]
```

## `/clasificacion`

| Aspecto | Comportamiento |
|---|---|
| `id` | **Obligatorio**. 400 si falta o no es válido. |
| `desde` | Opcional, ISO 8601 **con zona** (`2026-10-24T14:30:00Z` o `+02:00`). Se valida pero **se ignora**: cada respuesta devuelve la foto actual completa de `eventos_objetivos`. |
| 200 | De 1 a 3 filas, en orden de posición. |
| 404 | No hay fila publicada para ese participante (o no está aprobado). |
| 503 | La base de datos no responde. |

### La ventana de filas

- Devuelve el participante solicitado y **hasta dos vecinos** en el orden publicado.
- En un extremo, los dos del lado disponible; en medio, uno por encima y uno por debajo.
- Solo la fila solicitada lleva `eventos_objetivos`; los vecinos llevan `{}`.
- `posicion` es `PlayerScore.rank`: los empates comparten puesto y el desempate de presentación es
  `profileId` ascendente.

### Campos

| Campo | Origen | Nota |
|---|---|---|
| `id` | `Player.profileId` | Cadena. |
| `posicion` | `PlayerScore.rank` | Puede repetirse por empate. |
| `partidas` | `PlayerScore.matches` | Partidas clasificatorias contadas. |
| `puntos.volatiles` | Desglose | Puntos de las competiciones (se poseen y se pierden). |
| `puntos.permanentes` | Desglose | Logros más el bono de eventos; sumados a `volatiles` dan el total. |
| `rango` | `Player.elo` + `rankLevel` | `null` sin ladder. |
| `victorias` / `derrotas` | `wins` y `matches - wins` | |
| `racha` | `PlayerScore.streak` | Firmada: ver abajo. `null` sin partidas. Nunca 0. |
| `eventos_objetivos` | `ObjectiveProgressEvent` + `ObjectiveProgressState` | Foto actual por objetivo, reconciliada con su estado. `{}` en los vecinos. |
| `objetos` | `ObjectAward` activo | Objetos que **porta**: objeto, papel, origen y desventaja. `[]` en las filas sin objeto. |

### `objetos`

Objetos que el jugador porta **ahora**. A diferencia de `eventos_objetivos`, **todas** las filas lo
llevan, también los vecinos: la tarjeta pinta su posición en la tabla y el icono viaja con ella.
Los nombres son los de esta API, no los del tipo interno que comparte con la web.

| Campo | Origen | Nota |
|---|---|---|
| `objeto` | `ObjectAward.kind` | `reliquia`, `moneda` o `monumento`: el mismo id que `objeto.id` de `/objetos`. |
| `rol` | `holderId`, `winnerId` y los `ObjectThrow` | `lanzable` o `desventaja`, ver abajo. |
| `origen` | `holderId` y `winnerId` | `ganado` o `recibido`, ver abajo. |
| `desventaja` | `ObjectAward.penaltyId` + catálogo | **Texto** de la desventaja, como en [`/objetos`](#objetos-1). `""` si el id guardado no está en el catálogo ni entre las desventajas retiradas, o si el premio todavía no tiene desventaja asignada. |

| `rol` | Cuándo |
|---|---|
| `lanzable` | El portador es el **ganador original** y no lo ha lanzado nunca: todavía puede tirarlo. |
| `desventaja` | Lo porta para cumplirlo: se lo lanzaron, o lo lanzó y **se le devolvió** (el objeto se pierde y la desventaja se queda con él). |

| `origen` | Cuándo |
|---|---|
| `ganado` | El portador actual es el **ganador original** del premio (lo tenga sin lanzar o se le haya devuelto). |
| `recibido` | Se lo lanzaron a él: el portador actual no es el ganador original. |

El origen es independiente del rol: un objeto `ganado` puede ser `lanzable` (sin lanzar) o `desventaja` (devuelto), y un `recibido` siempre es `desventaja`.

- Solo se publica lo **activo** (`exitedAt` a `null`) y lo que está en manos del jugador
  (`holderId`): un objeto que ya lanzó no le queda a él.
- Salen **todos** los objetos activos, una entrada por premio, sin tope ni deduplicación: un jugador puede llevar varios lanzables del mismo tipo si tiene premios ganados de días distintos, y un objeto lanzable y una desventaja activa pueden convivir del mismo tipo. Las desventajas activas no se acumulan: las reglas impiden tener a la vez más de una desventaja activa del mismo tipo, aunque la desventaja sea distinta. La web y el overlay agrupan los lanzables del mismo tipo **y la misma desventaja** en un solo icono con contador `×N`; los del mismo tipo con desventajas distintas salen separados; el contrato no cambia. Salen en el orden del catálogo (reliquia, moneda, monumento); dentro de cada tipo, primero la desventaja y después el lanzable, y los empates conservan el orden de entrada (los premios se leen por día ascendente). `[]` si no tiene ninguno o si el modo de objetos está apagado (al apagarlo se cierran los pendientes).
- No se publica el **id** de la desventaja ni ningún otro campo del premio: solo el texto.
- La consulta es **una** para la fila pedida y sus vecinos.

```json
"objetos": [
  { "objeto": "moneda", "rol": "lanzable", "origen": "ganado", "desventaja": "No se puede hacer 2TC." },
  { "objeto": "reliquia", "rol": "desventaja", "origen": "recibido", "desventaja": "" }
]
```

### `rango`

`{ puntos, liga, division }` o `null`.

- `puntos` es el ELO.
- `liga` es el id de división: `bronce`, `plata`, `oro`, `platino`, `diamante`, `conquistador`.
- `division` es el subrango `1`–`3`.
- Es `null` si falta el ELO, la división o el subrango: el overlay no pinta un rango a medias.

### `racha`

Racha del **torneo**, firmada:

| Valor | Significado |
|---|---|
| `> 0` | Victorias clasificatorias seguidas. |
| `< 0` | Derrotas clasificatorias seguidas. |
| `null` | Sin partidas clasificatorias contadas. |

Nunca vale `0`. No es la racha de la ladder de AoE4World.

### `eventos_objetivos`

Mapa `id de objetivo → evento de la foto actual`. Solo aparecen objetivos **activos** (los
desactivados por la organización se descartan) y con **estado actual vigente** en
`ObjectiveProgressState`: si el progreso vuelve a 0 sin completar (una racha rota), el objetivo
desaparece del mapa en lugar de conservar su último positivo viejo.

| `tipo` | Cuándo | `progreso` | `repeticion` |
|---|---|---|---|
| `cumplido` | Logro completado o competición ganada. | `propio` (`>= 1`) | Si el objetivo es repetible. |
| `perdido` | **Solo competiciones**: dejó de poseerla. | `propio` (`>= 0`) y `ajeno` si hay nuevo poseedor (`>= 1`). | **Nunca**. |
| `progresado` | Avance sin completar ni ganar. | `propio` (`>= 1`) | Si el objetivo es repetible. |

- `progreso.propio` puede ser `0` en un `perdido`: todas las partidas que lo sostenían se
  revirtieron.
- `progreso.ajeno` solo existe en `perdido` y solo si hay nuevo poseedor.
- `repeticion` solo aparece en objetivos repetibles (`victorias`, `imparable` y los `maestro-<civ>`).
- `fechahora` es ISO 8601 con zona.

**Cuándo se escribe.** El feed sale de `ObjectiveProgressEvent`, que escribe `recomputeScores()` al
final de cada pasada que tiene algo que recalcular (una cada 1-3 minutos). Los logros y las
competiciones aparecen **en vivo**, con el retraso de esa pasada, no solo al cierre de la edición.

- La primera pasada de una edición siembra `CUMPLIDO` y `PROGRESADO`; **no hay `PERDIDO`** en la
  siembra, porque no había nada que perder.
- `at` es el instante del pase, salvo la siembra de un logro con la ventana ya cerrada, que usa
  `window.to`.

**Reconciliación con el estado actual.** El feed es *append-only* y una bajada no deja evento, así
que el último positivo de un objetivo puede no describir su estado de ahora. La API lee también
`ObjectiveProgressState` de la edición activa: si el último evento coincide en `progreso.propio` y
`repeticion` (y su `tipo` no contradice `completed`), se publica tal cual; si no, se publica un
evento con los valores actuales (`cumplido` si está completado, `progresado` si solo hay avance)
reutilizando la `fechahora` del último evento —o `updatedAt` si no había— para no cambiar la clave
del evento ni disparar animaciones falsas. Un `perdido` de competición se conserva aunque no tenga
estado; un positivo histórico sin estado se descarta.

**`desde` y la sustitución.** `desde` se acepta por compatibilidad y se ignora: cada llamada
devuelve la **foto actual completa** (el estado conciliado de cada objetivo). El cliente debe
**sustituir** su mapa por el recibido en cada sondeo, no fusionarlo, para que desaparezcan los
objetivos reseteados; dentro de la respuesta no hay dos eventos del mismo objetivo. Su clave sigue
siendo `id` + `fechahora`.

**Una bajada no se publica.** Revertir una partida (o anularla) actualiza el estado interno pero no
genera evento: el contrato no tiene un tipo `retrocedido`. La siguiente subida vuelve a anotarse; en
competiciones, perder el liderazgo sí genera `perdido`.

```json
[
  {
    "id": "7099800",
    "posicion": 1,
    "partidas": 29,
    "puntos": { "volatiles": 836, "permanentes": 106 },
    "rango": null,
    "victorias": 13,
    "derrotas": 16,
    "racha": null,
    "eventos_objetivos": {},
    "objetos": []
  },
  {
    "id": "6946414",
    "posicion": 2,
    "partidas": 17,
    "puntos": { "volatiles": 480, "permanentes": 94 },
    "rango": { "puntos": 1618, "liga": "conquistador", "division": 3 },
    "victorias": 6,
    "derrotas": 11,
    "racha": -2,
    "eventos_objetivos": {
      "loco-por-ganar": {
        "tipo": "perdido",
        "fechahora": "2026-10-24T14:30:30Z",
        "progreso": { "propio": 0, "ajeno": 29 }
      },
      "victorias": {
        "tipo": "progresado",
        "fechahora": "2026-10-24T14:30:00Z",
        "progreso": { "propio": 6 },
        "repeticion": 6
      },
      "imparable": {
        "tipo": "cumplido",
        "fechahora": "2026-10-24T14:20:00Z",
        "progreso": { "propio": 9 },
        "repeticion": 9
      }
    },
    "objetos": [{ "objeto": "moneda", "rol": "desventaja", "origen": "recibido", "desventaja": "No se puede hacer 2TC." }]
  },
  {
    "id": "2194511",
    "posicion": 3,
    "partidas": 4,
    "puntos": { "volatiles": 360, "permanentes": 7 },
    "rango": { "puntos": 1033, "liga": "platino", "division": 1 },
    "victorias": 3,
    "derrotas": 1,
    "racha": 2,
    "eventos_objetivos": {},
    "objetos": []
  }
]
```

## `/eventos`

| Aspecto | Comportamiento |
|---|---|
| `id` | **Obligatorio**. 400 si falta o no es válido. |
| `limite` | Opcional, entero de **1 a 20**. Por defecto 3. 400 si no es válido. |
| 200 | Lista de eventos positivos, de más reciente a más antiguo. Vacía si no hay. |
| 404 | El participante no existe o no está aprobado. |
| 503 | La base de datos no responde. |

Solo aparecen `cumplido` y `progresado`: un `perdido` no se celebra y no entra en
el feed. Se filtra por la **edición activa**, por los objetivos que la
organización no ha apagado y por los que tienen **estado actual vigente** en
`ObjectiveProgressState`, igual que `eventos_objetivos` de `/clasificacion`: un
objetivo reseteado a 0 sin completar no devuelve sus eventos positivos históricos.

Un mismo objetivo puede repetirse si tiene varias anotaciones entre los eventos
pedidos (por ejemplo, `victorias` con cada victoria): la lista es una secuencia,
no un mapa. El overlay deduplica por objetivo cuando pinta «los últimos» y se
queda con el más reciente de cada uno.

| Campo | Origen | Nota |
|---|---|---|
| `objetivo_id` | `ObjectiveProgressEvent.objectiveId` | Id del catálogo. |
| `tipo` | `kind` | `cumplido` o `progresado`; nunca `perdido`. |
| `fechahora` | `at` | ISO 8601 con zona. |
| `progreso` | `ownValue` | `{ "propio": n }`; en este endpoint no hay `ajeno`. |
| `repeticion` | `repetition` | Solo en objetivos repetibles; se omite si no la hay. |

```json
[
  {
    "objetivo_id": "victorias",
    "tipo": "progresado",
    "fechahora": "2026-10-24T14:30:00.000Z",
    "progreso": { "propio": 6 },
    "repeticion": 6
  },
  {
    "objetivo_id": "imparable",
    "tipo": "cumplido",
    "fechahora": "2026-10-24T14:20:00.000Z",
    "progreso": { "propio": 14 }
  }
]
```

## `/objetos`

| Aspecto | Comportamiento |
|---|---|
| `id` | **Obligatorio**. 400 si falta o no es válido. |
| `limite` | Opcional, entero de **1 a 20**. Por defecto 10. 400 si no es válido. |
| 200 | Eventos de objetos del participante, en orden **ascendente** por `fechahora` (desempate por `id`). Vacía si no hay. |
| 404 | El participante no existe o no está aprobado. |
| 503 | La base de datos no responde. |

Los tres tipos son lo que la tarjeta anima: recibir un objeto, lanzarlo para que se aplique al
rival y lanzarlo para que se devuelva.

| `tipo` | Cuándo | `contrario` |
|---|---|---|
| `recibido` | Le llegó: se lo lanzó otro jugador y no se devolvió, o ganó el premio del día. | El lanzador; `null` en el premio del día. |
| `lanzado` | Lo lanzó y no se devolvió: el objeto pasó al objetivo. | El objetivo. |
| `devuelto` | Lo lanzó y se le devolvió: la desventaja se queda en él y el objeto se pierde. | El objetivo. |

| Campo | Origen | Nota |
|---|---|---|
| `id` | `ObjectAward.id` / `ObjectThrow.id` | Prefijo estable: `award:<id>` o `throw:<id>`. |
| `tipo` | Regla de arriba | `recibido`, `lanzado` o `devuelto`. |
| `fechahora` | `createdAt` / `at` | ISO 8601 con zona. En un premio es el alta de la fila, **no** `heldSince`. |
| `objeto.id` | `ObjectKind` | `reliquia`, `moneda` o `monumento`. |
| `objeto.nombre` | Catálogo | `Reliquia pagana`, `Moneda del Rey falsificada` o `Monumento`. |
| `desventaja` | Catálogo | Texto de la desventaja del objeto. `""` si el id guardado no está en el catálogo ni entre las retiradas. |
| `contrario.alias` | `Player.name` | Alias del otro jugador del evento. |
| `contrario.pais` | `Player.country` | Rótulo canónico del país, o `null` si no consta. No es un código ISO. |

Notas:

- Se filtra por la **edición activa**: los premios por `createdAt` y los lanzamientos por `at`.
- Devuelve los **últimos** `limite` eventos y en orden ascendente: la tarjeta reproduce la secuencia
  de más antiguo a más reciente, y con menos eventos que `limite` devuelve la lista entera.
- Un lanzamiento que le llegó y se devolvió **no se publica**: el objeto nunca llegó a afectarle.
  Quien lo vivió es el lanzador, que lo ve como `devuelto`.
- El **premio del día** se publica como `recibido` aunque después el objeto haya viajado: es lo que
  ganó, y su fecha es la del alta de la fila.
- `contrario` vale `null` en el premio del día y también si la fila del jugador ya no existe: los
  ids de `ObjectAward` y `ObjectThrow` son cadenas sueltas y sobreviven al borrado del participante.
- No se publican ni la tirada (`roll`), ni la probabilidad de devolución, ni datos de contacto.
- El catálogo y la mecánica están en [`OBJETOS.md`](./OBJETOS.md); las tablas, en
  [`MODELO-DATOS.md`](./MODELO-DATOS.md).

```json
[
  {
    "id": "award:cm9k2a",
    "tipo": "recibido",
    "fechahora": "2026-11-20T08:05:00.000Z",
    "objeto": { "id": "moneda", "nombre": "Moneda del Rey falsificada" },
    "desventaja": "No se pueden construir unidades militares los 5 primeros minutos.",
    "contrario": null
  },
  {
    "id": "throw:cm9k2x",
    "tipo": "devuelto",
    "fechahora": "2026-11-20T09:12:00.000Z",
    "objeto": { "id": "moneda", "nombre": "Moneda del Rey falsificada" },
    "desventaja": "No se pueden construir unidades militares los 5 primeros minutos.",
    "contrario": { "alias": "Vortix", "pais": "España" }
  }
]
```

## `/objetivos`

Catálogo activo, en orden de presentación. Sin parámetros.

| Campo | Nota |
|---|---|
| `id` | Id estable del catálogo (`loco-por-ganar`, `victorias`, `imparable`, `lider-japanese`). |
| `nombre` | Etiqueta para pintar. |
| `descripcion` | Frase de la regla; en `imparable` incluye el tope de días de la ventana. |
| `icono_url` | URL **absoluta** en los objetivos de civilización; `""` en el resto. |
| `puntos` | Puntos con la regla activa. En `victorias`, el precio **por victoria**; en `imparable`, el tope de días de la ventana; en los objetivos por unidad con tope (`maestro-<civ>`), el premio **máximo**. |
| `puntos_por_unidad` | Lo que paga **por unidad** un repetible: `pointsPerWin` en `victorias`, 1 por día en `imparable` y 1 por victoria en los `maestro-<civ>`. `null` en metas y competiciones, que cobran una sola vez. |
| `metrica` | Qué mide el objetivo: `partidas`, `victorias`, `racha`, `racha-partidas`, `dias`, `civilizaciones`, `mapas` o `subobjetivos`. El overlay la usa para las unidades («6 victorias», «6/7 días»). |
| `volatil` | `true` en competiciones (se poseen y se pierden); `false` en logros. |
| `repetible` | `true` en `victorias`, `imparable` y los `maestro-<civ>`. |
| `max_progreso` | `null` en competiciones y en `victorias`; umbral en los logros con tope (en `imparable`, los días de la ventana); tamaño del pool en `por-tierra-y-agua`. |

`max_progreso` no es un cero: `null` significa "sin tope".

```json
[
  {
    "id": "loco-por-ganar",
    "nombre": "Loco por ganar",
    "descripcion": "El jugador con más partidas clasificatorias jugadas en el torneo. En caso de empate, lo cobra quien alcanzó esta cifra antes.",
    "icono_url": "",
    "puntos": 50,
    "puntos_por_unidad": null,
    "metrica": "partidas",
    "volatil": true,
    "repetible": false,
    "max_progreso": null
  },
  {
    "id": "lider-japanese",
    "nombre": "Líder Japoneses",
    "descripcion": "Gana al menos 3 partidas con Japoneses.",
    "icono_url": "https://laligahispana.es/imagenes/civilizaciones/Japanese_AoE4.webp",
    "puntos": 12,
    "puntos_por_unidad": null,
    "metrica": "victorias",
    "volatil": false,
    "repetible": false,
    "max_progreso": 3
  }
]
```

## CORS y errores

Todas las respuestas (también las de error) llevan:

| Cabecera | Valor |
|---|---|
| `Access-Control-Allow-Origin` | `*` |
| `Access-Control-Allow-Methods` | `GET, OPTIONS` |
| `Access-Control-Allow-Headers` | `Accept, Content-Type` |
| `Cache-Control` | `no-store` |

`OPTIONS` responde **204** sin cuerpo. No hay `Access-Control-Allow-Credentials`: el navegador no
manda la sesión de nadie.

| Estado | `codigo` | Cuándo |
|---|---|---|
| 400 | `parametro_invalido` | Falta un parámetro obligatorio o no tiene el formato esperado. |
| 404 | `participante_no_encontrado` | El participante no existe, no está aprobado o no tiene fila publicada. |
| 503 | `servicio_no_disponible` | La base de datos no responde. |

```json
{ "codigo": "participante_no_encontrado", "mensaje": "No se encontró un participante con el identificador indicado." }
```

El `codigo` es estable y va en `snake_case`; el `mensaje` es texto en español y puede cambiar.

## Despliegue y verificación

```bash
npm run db:push                  # crea ObjectiveProgressEvent y ObjectiveProgressState
npm run db:security -- --check   # RLS de las dos tablas nuevas (aplica con db:security)
npm run score                    # siembra el feed (idempotente)
npm run verify:overlay-api       # comprueba la API contra DATABASE_URL, solo lectura
```

- `SCORING_CACHE_VERSION = 10` fuerza el recálculo en el primer pase tras el despliegue; el salto de
  la v10 es por el renombrado del nombre visible de los `masterizando-*` (ahora «Dominador <civ>»)
  junto con el bump de `OBJECTIVES_SNAPSHOT_VERSION` a 10. Sin un salto, el worker podría saltarse
  el recálculo en los pases ociosos: el snapshot v10 no se reescribiría hasta la siguiente partida
  y un cambio que dependa del motor no llegaría hasta entonces.
- Las dos tablas se leen **solo** por el DAL: la Data API no las expone.
- `verify:overlay-api` es de solo lectura y compara lo que devuelven los lectores de
  [`src/lib/overlay-api.ts`](../src/lib/overlay-api.ts) con lo que hay en la base.
