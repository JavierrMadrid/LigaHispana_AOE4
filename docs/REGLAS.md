# Reglas

Todas las reglas del torneo, agrupadas por tipo. Es el reflejo de la página `/reglas`. El sistema de
puntos está en [`docs/PUNTUACION.md`](./PUNTUACION.md) y los objetivos en
[`docs/OBJETIVOS.md`](./OBJETIVOS.md).

## Reglas

La columna **Cómo se controla** dice qué comprueba cada regla: el **alta** (validaciones del
formulario), la **organización** desde el panel, o el **motor** con una **alerta**. Las reglas
definitorias no se controlan: describen cómo es el torneo.

### Definitorias

Definen la competición. No se pueden incumplir.

| Regla | Cómo se controla |
|---|---|
| El torneo es **individual**: no hay equipos; cada persona compite con su cuenta. | — |
| Se compite en la **ladder *ranked***: 1v1 y ranked por equipos. El *quick match*, las partidas personalizadas y el resto de modos no cuentan. | — |
| Solo puntúa la partida **resuelta**: una en curso no cuenta. | — |
| Solo cuentan las partidas **dentro de las fechas del torneo** y **posteriores a la inscripción** del jugador. | — |
| **Equipos equilibrados**: una partida por equipos solo puntúa si ningún compañero está a **dos escalones o más** de división del jugador (por encima o por debajo). El escalón es la división, sin subrango. | — |
| Los puntos son **los del ruleset activo**: los puntos por victoria (hoy **2**) más los **objetivos activos** ([puntuación](./PUNTUACION.md), [objetivos](./OBJETIVOS.md)). | — |

### De participación

Lo que hace falta para inscribirse.

| Regla | Cómo se controla |
|---|---|
| El alta se hace por **`profileId`** de AoE4World, con **correo** obligatorio. | Alta |
| Toda solicitud queda **pendiente de aprobación**: la organización la aprueba o la rechaza. | Organización |
| **Cada edición exige una inscripción nueva**: al empezar una edición, los participantes de la anterior quedan **inactivos** y no entran automáticamente. Hay que volver a inscribirse y ser aprobado. | Organización |
| El **alta de la organización** se confirma con la persona: el bot le manda un **privado de Discord** con «Sí, participo» / «No, no participo». Hasta que confirma, el alta no queda aprobada y no aparece en la clasificación; un «no» la deja rechazada. | Organización (y el bot) |
| Las inscripciones se hacen **hasta la fecha de cierre que publica la organización**. | Organización |

### Eventos puntuales

Ventanas con **multiplicador de puntos**. Se definen **antes de que empiece el torneo**: desde la fecha
de inicio del torneo el calendario queda cerrado y no se puede crear, editar ni borrar ningún evento.
El calendario completo se publica en `/reglas`: nombre, instrucciones, fechas en hora de Madrid
y multiplicador.

| Regla | Cómo se controla |
|---|---|
| Un evento es una **ventana de fechas** dentro del torneo con un **multiplicador entero**, `x2` o mayor. | Panel (Administración → Eventos) |
| El multiplicador se aplica **solo a los puntos por victoria**: no toca las derrotas, los objetivos ni las partidas que no cuentan. | Motor |
| Cobra el multiplicador toda partida clasificatoria que **empiece** dentro de la ventana. | Motor |
| Dos eventos **no pueden solaparse** ni salirse de la ventana del torneo. | Panel (validación al guardar) |
| El evento se anuncia en el banner de la web pública mientras su ventana está en curso. | Web |

El bot avisa por Discord **24, 12 y 1 hora antes** de cada evento, y el aviso de comienzo del torneo
incluye el resumen del calendario. La operativa de los avisos está en
[`docs/OPERACION.md`](./OPERACION.md#eventos-puntuales).

El bono de un evento es **permanente** en la clasificación: no es una competición que se decide al
cierre, sino una ventana que se juega y se cobra. Cómo se suma a la puntuación está en
[`docs/PUNTUACION.md`](./PUNTUACION.md).

### Objetos

Un **objeto** es una carga que se gana con ciertas victorias del día y que se guarda para lanzarla:
**ganarlo no aplica la desventaja**. La **desventaja** la cumple quien lo recibe cuando el objeto se
lanza, hasta que la cumple. Es un ajuste de edición: solo existe si el modo de objetos está encendido,
y solo se puede encender antes de que empiece el torneo (ver
[`OBJETOS.md`](./OBJETOS.md#modo-configurable)).

| Objeto | Se gana con la primera victoria del día UTC de cada jugador que sea... |
|---|---|
| **Reliquia pagana** | sagrada o religiosa |
| **Moneda del Rey falsificada** | conquista (incluida la eliminación) |
| **Monumento** | maravilla |

Una **rendición** del rival (`Surrender`) **no otorga ningún objeto automáticamente**. Hay una
**excepción manual** solo para **Reliquia pagana** y **Monumento**: si el rival se rinde cuando faltaban
**5 minutos o menos** para completar la **victoria por maravilla** (Monumento) o **3 minutos o menos**
para la **victoria sagrada o religiosa** (Reliquia pagana), el jugador contacta con la organización por
el **canal del evento en Discord** o por **privado a la organización**; un admin revisa el **VOD del
directo** —que debe seguir disponible en la plataforma de streaming— y, si se cumplen los tiempos, le
**entrega el objeto a mano**. **Cualquier admin** puede hacerlo y el tiempo no se valida automáticamente
(el resumen de AoE4World no trae el estado de la maravilla ni el de la victoria sagrada). La **Moneda
del Rey falsificada** no se ve afectada: no se otorga por rendición. Cada jugador puede ganar **como
mucho un objeto de cada tipo por día UTC**, con su primera victoria del día; varias personas pueden ganar
el mismo tipo el mismo día. El alta manual por rendición sigue la misma regla por persona y día UTC.

Cada objeto sortea **una** de las desventajas de su catálogo. Se comprueba con el **resumen de la
partida** y **solo se cumple ganando**: una derrota no cierra ninguna desventaja, respete o no la
condición.

| Objeto | Desventaja | Qué prohíbe | Cumple cuando |
|---|---|---|---|
| Reliquia pagana | `sin-recoger-reliquias` | Recoger reliquias | No se recoge ninguna reliquia; depositarla después no cambia nada |
| Reliquia pagana | `sin-unidades-monasterio` | Crear unidades del monasterio | No se termina ninguna unidad del monasterio |
| Reliquia pagana | `sin-victoria-sagrada` | Ganar por victoria sagrada o religiosa | Se gana con otro motivo |
| Moneda del Rey falsificada | `sin-2tc` | Tener dos centros urbanos activos a la vez | Nunca hay dos activos a la vez; reconstruir tras derribar se admite |
| Moneda del Rey falsificada | `sin-militares-5min` | Crear unidades de combate en los cinco primeros minutos | No se termina ninguna unidad de combate entre el segundo 1 y el 300 |
| Moneda del Rey falsificada | `sin-barcos-pesqueros` | Crear barcos pesqueros | No se termina ningún barco pesquero |
| Monumento | `sin-fuertes` | Construir un fuerte, el Keep genérico | No se construye ninguno en toda la partida |
| Monumento | `victoria-minuto-25` | Ganar antes del minuto 25 | Se gana con 25 minutos o más de partida |
| Monumento | `sin-murallas` | Construir murallas o palizadas | No se construye ninguna, aunque luego se derribe |

Mientras un jugador tiene la **desventaja activa** (la recibió al lanzarle un objeto o se le devolvió),
sus victorias **no suman los 2 puntos del objetivo Victorias ni el bono de un evento**, pero la partida
**sí cuenta** para el resto de objetivos, para su balance de victorias y derrotas, para su racha y
para los desempates. Un objeto ganado y sin lanzar no aplica desventaja: sus partidas puntúan con
normalidad. La partida que ya estaba en juego cuando le llegó la desventaja no se ve afectada; la
siguiente que empiece, sí.

El portador **lanza** el objeto a otro participante con el comando `/lanzar-objeto` de Discord (el panel
permite el mismo lanzamiento como respaldo). Solo se puede lanzar mientras la edición está en curso:
una vez terminada (`window.to`), los objetos pendientes se conservan pero no se pueden lanzar. El
lanzamiento es definitivo y puede devolverse. La probabilidad de que se devuelva es:

```text
min(0,99, max(0,01, (puestoObjetivo - puestoLanzador) / totalJugadores))
```

El **puesto** es el de la clasificación (`1` = primero) y `totalJugadores` son los clasificados. Lanzar
a alguien **peor clasificado** (un puesto mayor) sube la probabilidad; lanzar a alguien mejor la reduce.
La probabilidad nunca es `0` ni `1`: si falta el puesto de alguno de los dos o no hay clasificados, es
`0,01`.

Si **se devuelve**, la desventaja la cumple el lanzador —si no la tenía activa, empieza en ese
instante; si ya la tenía, conserva su comienzo— y el objeto **se pierde**: no vuelve a su mano y no se
puede relanzar. El objetivo no llega a recibirlo. Si **no se devuelve**, el objetivo pasa a ser el
portador y debe cumplir la desventaja desde el instante del lanzamiento; el lanzador deja de tenerla.

Un mismo objetivo no puede recibir el mismo objeto dos veces el mismo día UTC, ni puede tener a la vez
más de una desventaja activa del mismo tipo, aunque la desventaja sea distinta. Un objeto propio sin
lanzar no impide recibir una desventaja del mismo tipo, pero si una devolución aplicaría una segunda
desventaja de ese tipo al lanzador, el lanzamiento se rechaza.

Al ganarlo, el ganador recibe un privado con la desventaja, el aviso de que ganar no la aplica y el
comando para lanzarlo. Si el lanzamiento no se devuelve, el objetivo recibe otro con la desventaja y el
aviso de que la partida ya en juego no se ve afectada y la siguiente sí.

En la clasificación, cada objeto activo se pinta junto al nombre: **verde** si está pendiente de
lanzar y **rojo** si la desventaja está activa (recibida o devuelta). Los objetos ganados pendientes
de lanzar se acumulan en un solo icono con un contador **×2**, **×3**… solo si comparten tipo y
desventaja; si del mismo tipo tienen desventajas distintas, salen en iconos separados, cada uno con la
suya. Las desventajas activas no se acumulan y salen una a una. Se muestran todos los activos, y el
detalle del icono indica el estado y la desventaja concreta.

La desventaja se da por **cumplida** con la primera **victoria** posterior que la respete, según el
resumen de la partida; desde esa partida el portador vuelve a cobrar los puntos de victoria. Una derrota
no cumple ninguna desventaja, se respete o no la condición, así que no cierra el objeto. Una partida sin
resumen suficiente no cumple ni incumple: el objeto sigue pendiente, y la organización puede darlo por
cumplido **a mano** (partida sin resumen, resumen ilegible o corrección).

Apagar el modo **levanta las exclusiones** pendientes y no borra el histórico.

El detalle técnico —criterios exactos, sorteo, ventanas de exclusión, cumplimiento automático y
operación— está en [`OBJETOS.md`](./OBJETOS.md). `/objetos` publica el historial de premios,
lanzamientos, devoluciones y cumplimientos.

### Normas

De obligado cumplimiento dentro del torneo. El incumplimiento de cualquiera de ellas es **motivo de
expulsión**. El motor vigila sobre las partidas clasificatorias las que tienen alerta y avisa a la
organización; las demás las comprueba la organización.

| Norma | Cómo se controla |
|---|---|
| **Cuenta real y personal**: no se admiten cuentas *smurf* (alternativas o de segunda cuenta). | Organización |
| **Partidas de posicionamiento**: hay que haber completado las **5 partidas de posicionamiento** de ranked 1v1 de la temporada actual **o de la anterior**. | Organización |
| **Presencia en Discord**: permanecer en el servidor del torneo durante todo el torneo. | Alerta de Discord fuera del servidor |
| **Retransmisión en directo**: declarar al menos un canal de Twitch, YouTube o Kick y emitir las partidas del torneo en directo por alguno de ellos, con más del 50 % de la emisión hablado en español y `#LaLigaHispana` en el título de la emisión. Como recomendación, el comando `!laligahispana` en el chat del canal. | Organización; alerta de participante sin canal y alerta de partida sin evidencia **cuando la edición la exige** |
| **Historial público**: mantener el historial de partidas de la cuenta en público. | Alerta de historial no público |
| **Jugar hasta el final**: no abandonar ni perder a propósito para manipular el elo. | Alerta de partidas cortas |
| **Sin rivales repetidos**: no repetir rival en 1v1 para acumular victorias. | Alerta de rival repetido |
| **Partidas verificables**: las partidas de ladder deben llegarnos y poder verificarse. | Alerta de partidas de ladder que no llegan |

**Manipular el elo está prohibido.** Las derrotas no restan, así que dejarse perder o abandonar para
bajar de elo y después ganar contra rivales peores infla la clasificación. El aviso de partidas cortas
salta con partidas repetidas muy por debajo del umbral de duración, que es la señal de ese abandono
deliberado.

Las alertas son **avisos para que la organización revise**, no sanciones automáticas, y sus umbrales son
configurables sin desplegar. El motor vigila además el **compañero repetido** en partidas por equipos;
ese aviso no corresponde a una regla del torneo. El detalle operativo está en
[`docs/OPERACION.md`](./OPERACION.md#alertas-de-comportamiento).

La **retransmisión** es la única norma **condicional**: la edición decide si es obligatoria, con un
interruptor de la configuración (`Setting["edition.config"]`). Cuando lo es:

| Puerta | Qué exige |
|---|---|
| Inscripción pública | Al menos un canal de Twitch, YouTube o Kick. Sin él, la solicitud se rechaza. |
| Alta de la organización | Los mismos tres canales. |
| Aprobación | Los tres canales o el `twitchUrl` que publica AoE4World como respaldo. |

- **Idioma de la emisión**: más del 50 % debe ser hablado en español. Es una obligación de la norma: la organización la comprueba al revisar el directo o el VOD; la evidencia automática no la mide y no bloquea la verificación de una partida por el idioma.
- **Título de la emisión**: debe incluir `#LaLigaHispana`. Es una obligación de la norma: la organización lo comprueba al revisar el directo o el VOD; la evidencia automática no lo exige para dar la partida por verificada. Como recomendación, sin obligación, se sugiere añadir el comando `!laligahispana` al chat del canal, para que quien vea el directo sepa que está siguiendo la liga.
- El motor guarda **evidencia automática por partida**: basta con que el canal estuviera **en directo**
  durante la partida. La categoría de Twitch/Kick y el título de YouTube se guardan como contexto, pero
  no se exigen para dar el directo por válido.
- Al terminar, la partida queda **verificada** (alguna muestra en directo), **sin evidencia** (se comprobó
  y no la hubo) o **sin comprobar** (no se llegó a mirar). Si el tiempo total sin emitir dentro de la
  partida supera el margen configurado o no hubo ninguna muestra en directo, la partida queda
  **excluida** y no puntúa; sin ninguna muestra nunca se excluye. No se genera ninguna alerta por esto: la
  consecuencia es la propia exclusión.
- La evidencia automática **no prueba** que se viera la partida concreta: prueba que el canal estaba
  emitiendo. La prueba real es el VOD o la revisión manual del admin en **Directos** (`/admin/directos`),
  que marca la partida como emitida y deja rastro reversible en el historial de acciones.
- La exclusión se deshace verificando el VOD a mano en Directos: la partida vuelve a contar.
  Apagar la retransmisión obligatoria quita todas las exclusiones por falta de directo.

Cuando el interruptor está apagado, la norma se queda sin alertas y la controla la organización, que es
el estado por defecto. La página `/reglas` lista la norma **solo** cuando la edición la exige: apagada,
la norma no existe y no se anuncia.

La página `/reglas` lee la configuración de la edición en cada petición (es dinámica, con los 30 s de
caché del Worker que tiene toda la web pública): el premio base y la línea de donaciones tienen su
propia sección («Premio», justo después de «Formato») y aparecen sin desplegar. Con la base caída no se
pinta ninguno de los dos: "no hay premio" y "no se ha podido leer" son cosas distintas.

**Dónde se cambian.** El historial de partidas se abre en el propio juego, en el retrato del jugador (en
inglés, *Share History*). El servidor de Discord se enlaza desde la propia inscripción, con un botón que
conecta la cuenta; no hay que añadir a nadie a mano.

### De la organización

Facultades internas para gestionar el torneo.

| Regla | Cómo se controla |
|---|---|
| **Aprobar o rechazar** solicitudes de inscripción, solo en la cola de solicitudes pendientes, y **editar** los datos de un participante en el listado. | Panel |
| Aprobar un alta **sin la confirmación de la persona**: solo el superadministrador, con confirmación explícita y registro en el historial («Aprobación sin verificación»). | Panel |
| **Expulsar** a un participante: es la forma de retirarlo; deja de puntuar, conserva todos sus datos y se puede revertir. | Panel |
| **Anular** partidas ganadas: dejan de contar sin borrarlas; se pueden revertir. | Panel |
| **Versionar el reglamento**: un cambio de estructura sube la versión y recalcula la clasificación. | Panel |
| Publicar el **premio base** de la edición y la **campaña de donaciones** de la comunidad, que se suma a él. | Panel (configuración de la edición) |
| Dejar **registro** de cada acción en el panel. | Panel |

Cada expulsión o anulación queda registrada como **actuación administrativa**, con su **razón pública**
y su autor, y se anuncia en el canal de avisos de Discord (además de por privado a la persona afectada).
La información privada del expediente no se publica.
