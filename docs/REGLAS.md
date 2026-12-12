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
El calendario completo se publica en `/reglas`: nombre, instrucciones, fechas en hora de Madrid,
multiplicador y requisito de Discord.

| Regla | Cómo se controla |
|---|---|
| Un evento es una **ventana de fechas** dentro del torneo con un **multiplicador entero**, `x2` o mayor. | Panel (Administración → Eventos) |
| El multiplicador se aplica **solo a los puntos por victoria**: no toca las derrotas, los objetivos ni las partidas que no cuentan. | Motor |
| Cobra el multiplicador toda partida clasificatoria que **empiece** dentro de la ventana. | Motor |
| Dos eventos **no pueden solaparse** ni salirse de la ventana del torneo. | Panel (validación al guardar) |
| Un evento puede exigir **estar en el servidor de Discord**: solo cobran el multiplicador quienes estén dentro cuando empieza el evento. A quien se aprueba con el evento ya en marcha se le comprueba al aprobarse, y la elegibilidad no se revisa: solo crece. | Motor |
| El evento se anuncia en el banner de la web pública mientras su ventana está en curso. | Web |

El bot avisa por Discord **24, 12 y 1 hora antes** de cada evento, y el aviso de comienzo del torneo
incluye el resumen del calendario. La operativa de los avisos está en
[`docs/OPERACION.md`](./OPERACION.md#eventos-puntuales).

El bono de un evento es **permanente** en la clasificación: no es una competición que se decide al
cierre, sino una ventana que se juega y se cobra. Cómo se suma a la puntuación está en
[`docs/PUNTUACION.md`](./PUNTUACION.md).

### Objetos

Una **carga** que se gana con ciertas victorias del día y que llega con una **desventaja**. Es un
ajuste de edición: solo existe si el modo de objetos está encendido, y solo se puede encender antes
de que empiece el torneo (ver [`OBJETOS.md`](./OBJETOS.md#modo-configurable)).

| Regla | Cómo se controla |
|---|---|
| Se gana con la **primera victoria del día UTC** de su tipo: sagrada o religiosa (reliquia), conquista (moneda) o maravilla (monumento). | Motor |
| Una **retirada temprana** del rival también la otorga: con 3 minutos o menos, como victoria sagrada; entre 3 y 5, como victoria por maravilla. | Motor |
| Hay **un objeto de cada tipo por día UTC**. | Motor (índice único `(kind, day)`) |
| Mientras la desventaja está pendiente, las partidas del portador **no puntúan** ni dan objetivos. | Motor |
| El portador puede **lanzar** el objeto a otro participante; la desventaja viaja con él. Una **devolución** deja la desventaja en el lanzador y pierde el objeto. | Panel |
| La desventaja se da por **cumplida** sobre una partida concreta y desde esa partida el portador vuelve a puntuar. | Panel |
| Apagar el modo **levanta las exclusiones** pendientes y no borra el histórico. | Panel (configuración de la edición) |

El catálogo de desventajas, la probabilidad de devolución, las ventanas de exclusión y la operación
están en [`OBJETOS.md`](./OBJETOS.md). La página `/reglas` recoge esta sección y `/objetos` publica el
historial de premios, lanzamientos, devoluciones y cumplimientos.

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
- El motor guarda **evidencia automática por partida**: si el canal estaba en directo durante la partida
  y, en Twitch y Kick, con categoría de Age of Empires IV. YouTube no publica categoría de juego y usa
  el título como señal.
- Al terminar, la partida queda **verificada** (alguna muestra válida), **sin evidencia** (se comprobó
  y no la hubo) o **sin comprobar** (no se llegó a mirar). Si el tiempo total sin emitir dentro de la
  partida supera el margen configurado, si no hubo ninguna muestra en directo, o si en Twitch/Kick
  nunca se le vio emitiendo Age of Empires IV (en YouTube basta estar en directo), la partida queda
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
