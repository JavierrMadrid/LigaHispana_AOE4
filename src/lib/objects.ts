import { ObjectKind } from "@/generated/prisma/enums";

/**
 * Los **objetos utilizables** del POC de la issue 134: el catálogo y las reglas
 * puras que lo rodean.
 *
 * Un objeto se gana con una victoria del día y reparte una **desventaja** a quien lo
 * porta. Este módulo decide **quién lo gana**, **qué desventaja le toca** y **qué
 * partidas no puntúan** mientras lo tiene; no escribe nada, no lee la base y no
 * mira el reloj: las fechas y el azar entran por parámetro. La mecánica completa,
 * con las tablas y los ejemplos, está en `docs/OBJETOS.md`.
 *
 * ## La mecánica acordada
 *
 * 1. El objeto lo gana el **vencedor de la primera partida del día UTC** que cumpla
 *    el motivo de victoria del objeto (una victoria sagrada, de conquista o de
 *    maravilla). `pickDailyAwards()` hace esa selección sobre partidas ya
 *    filtradas como clasificatorias.
 * 2. El portador puede **lanzarlo a otro jugador**. En el POC el lanzamiento se hace
 *    desde el panel de admin, no hay automatismo. Cada objeto se juega una sola vez:
 *    o viaja al objetivo o se pierde, pero no hay segunda tirada.
 * 3. Si el lanzamiento **se devuelve** (con la probabilidad de
 *    `returnProbability()`), la desventaja se queda en el lanzador y el objeto **se
 *    pierde**: no vuelve a su mano y no se puede volver a lanzar nunca (`objectLost()`).
 *    La desventaja sigue pendiente y se cumple como cualquier otra. Si no se devuelve,
 *    el portador pasa a ser el objetivo, con `heldSince` en el instante del lanzamiento
 *    y `exitedAt` cerrado para el portador anterior.
 * 4. Mientras un objeto está pendiente, **las partidas del portador no puntúan**
 *    (`isMatchBlocked()`): quedan fuera de la clasificación y de los objetivos. La
 *    desventaja se da por **cumplida** con la primera partida posterior que la
 *    respete —lo decide el worker con los hechos del summary, `object-penalties.ts`—
 *    o a mano el admin como respaldo: esa partida cuenta y `exitedAt` se cierra en
 *    su `startedAt`, así que la siguiente vuelve a puntuar.
 * 5. Si el jugador estaba **en partida** cuando el objeto le llegó, no le afecta
 *    hasta la siguiente: la comparación es `startedAt > heldSince`, estricta.
 *
 * ## Lo que este módulo no decide
 *
 * No hay scoring, ni worker, ni panel, ni notificaciones: devuelve datos y booleanos
 * para que esas piezas se apoyen en una única definición. Por eso tampoco importa
 * nada de `scoring.ts` ni de `ranked-match.ts`.
 *
 * ## Un motivo de victoria sin confirmar
 *
 * Los literales que publica AoE4World para la **victoria sagrada** y la **victoria
 * por maravilla** no están confirmados (los que sí lo están son `"Surrender"`,
 * `"Conquest"` y `"Elimination"`). `objectKindForWinReason()` mapea por **tokens**
 * deliberadamente tolerante —minúsculas, sin acentos y por inclusión— para que
 * `"Sacred Victory"`, `"Religious Victory"` o `"Victoria sagrada"` caigan del mismo
 * lado sin tener que acertar el literal exacto; cuando se confirme, se aprieta el
 * mapeo y se ajustan sus tests.
 */

/** Una desventaja del catálogo: el id que se guarda y su texto. */
export type ObjectPenalty = {
  /** Id estable que se persiste en `ObjectAward.penaltyId`. */
  id: string;
  /** Texto de la desventaja, ya redactado en español. */
  text: string;
};

/** Un objeto del catálogo: qué es, con qué se gana y qué desventajas reparte. */
export type ObjectDefinition = {
  kind: ObjectKind;
  /** Nombre del objeto, tal cual se publica en el panel. */
  name: string;
  /** Con qué victoria se obtiene, en una línea para el panel y la documentación. */
  obtainedBy: string;
  /** Las desventajas del objeto, en el orden en que se sortean. */
  penalties: readonly ObjectPenalty[];
};

/** Los tres tipos, en el orden del catálogo y del enum del schema. */
export const OBJECT_KINDS = [
  ObjectKind.RELIQUIA,
  ObjectKind.MONEDA,
  ObjectKind.MONUMENTO,
] as const;

/**
 * El catálogo del POC.
 *
 * El texto de una desventaja **no se guarda** en la base: se persiste su id
 * (`ObjectAward.penaltyId`) y aquí se resuelve, igual que los objetivos no guardan
 * su etiqueta. Cambiar una redacción no reescribe el histórico.
 */
export const OBJECT_CATALOG: Record<ObjectKind, ObjectDefinition> = {
  [ObjectKind.RELIQUIA]: {
    kind: ObjectKind.RELIQUIA,
    name: "Reliquia pagana",
    obtainedBy: "victoria sagrada o religiosa, o retirada del rival con 3 minutos o menos",
    penalties: [
      { id: "sin-guarecer-reliquias", text: "No se pueden guarecer reliquias." },
      { id: "sin-unidades-monasterio", text: "No se pueden crear unidades del monasterio." },
      { id: "sin-victoria-sagrada", text: "No se puede ganar por victoria sagrada." },
    ],
  },
  [ObjectKind.MONEDA]: {
    kind: ObjectKind.MONEDA,
    name: "Moneda del Rey falsificada",
    obtainedBy: "conquista o eliminación",
    penalties: [
      { id: "sin-2tc", text: "No se puede hacer 2TC." },
      {
        id: "sin-militares-5min",
        text: "No se pueden construir unidades militares los 5 primeros minutos.",
      },
      { id: "sin-barcos-pesqueros", text: "No se pueden crear barcos pesqueros." },
    ],
  },
  [ObjectKind.MONUMENTO]: {
    kind: ObjectKind.MONUMENTO,
    name: "Monumento",
    obtainedBy: "maravilla, o retirada del rival de más de 3 y hasta 5 minutos",
    penalties: [
      { id: "sin-fuertes", text: "No se pueden construir fuertes." },
      { id: "victoria-minuto-25", text: "Debes ganar la partida a partir del minuto 25." },
    ],
  },
};

/**
 * El texto de las desventajas **retiradas** del catálogo, por id.
 *
 * Se retiró `sin-fuerte-toda-la-partida` (issue 284) porque duplicaba `sin-fuertes`:
 * la misma construcción incumplía las dos. El id no se sortea, pero los premios
 * históricos que lo llevan tienen que seguir enseñando su texto: el panel, el
 * historial público y la API del overlay lo resuelven con `objectPenaltyText()` y no
 * con `OBJECT_CATALOG`, que ya no lo tiene.
 */
export const RETIRED_PENALTY_TEXTS: ReadonlyMap<string, string> = new Map([
  ["sin-fuerte-toda-la-partida", "No se puede construir un fuerte en toda la partida."],
]);

/**
 * El texto de una desventaja, resuelto contra el catálogo y los alias retirados.
 *
 * `null` si el id no está en ninguno de los dos: el premio se guarda con su id y el
 * catálogo puede cambiar de redacción o perder una entrada, y quien pinta no puede
 * inventarse el texto. Esta es la **única** resolución de la desventaja: la usan los
 * avisos del bot, el historial público, la API del overlay y el panel.
 */
export function objectPenaltyText(kind: ObjectKind, penaltyId: string): string | null {
  const current = OBJECT_CATALOG[kind].penalties.find((penalty) => penalty.id === penaltyId);

  return current?.text ?? RETIRED_PENALTY_TEXTS.get(penaltyId) ?? null;
}

/**
 * Lo que decide si el guardado de la configuración puede encender el modo de objetos
 * (issue 223).
 *
 * La edición se considera empezada en `window.from` del ruleset, que es el mismo
 * instante desde el que puntúan las partidas (`editionStarted()` en
 * `ranked-match.ts`). Encenderlo con partidas ya jugadas dejaría a los portadores con
 * una desventaja que nadie pactó al empezar, y el worker la aplicaría sobre partidas
 * de la edición en curso.
 */
export type ObjectsModeChange = {
  /** Estado guardado antes de este guardado. */
  actual: boolean;
  /** Estado que se va a guardar. */
  next: boolean;
  /** ¿La edición ya ha empezado? Sale de `editionStarted()` con la ventana del ruleset. */
  editionStarted: boolean;
};

/**
 * Si el guardado debe rechazarse por encender el modo con la edición ya en marcha.
 *
 * Solo se cierra el **encendido**: apagarlo sigue permitido en cualquier momento, que
 * es la vía para levantar las exclusiones, y reescribir el mismo valor tampoco se
 * rechaza porque el formulario es una foto completa y guardar sin tocar el interruptor
 * es lo normal.
 */
export function objectsModeActivationBlocked(change: ObjectsModeChange): boolean {
  return change.next && !change.actual && change.editionStarted;
}

/**
 * La **medianoche UTC** del día de `at`: el día con el que se agrupa un objeto.
 *
 * Se normaliza aquí y no al leer porque es la clave de `@@unique([kind, day])`: dos
 * instantes del mismo día UTC tienen que dar exactamente la misma fecha, o dos
 * partidas del mismo día podrían crear dos objetos del mismo tipo.
 */
export function objectDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

/**
 * Los tokens de la **victoria sagrada o religiosa**. Están aparte porque además de
 * dar la reliquia los usa la desventaja `sin-victoria-sagrada` (issue 284), que tiene
 * que saber si una victoria fue de ese tipo sin depender de qué objeto se ganó.
 */
const SACRED_WIN_REASON_TOKENS: readonly string[] = ["religious", "sacred", "sagrad"];

/**
 * Los tokens de cada objeto. Van en el orden en que se prueban, aunque no se
 * solapan: el orden solo importa si algún día se añade un token compartido.
 */
const WIN_REASON_TOKENS: readonly (readonly [ObjectKind, readonly string[]])[] = [
  [ObjectKind.RELIQUIA, SACRED_WIN_REASON_TOKENS],
  [ObjectKind.MONEDA, ["conquest", "conquista", "elimination"]],
  [ObjectKind.MONUMENTO, ["wonder", "maravilla"]],
];

/**
 * Tokens de una **retirada**. `"Surrender"` es el literal que publica AoE4World y
 * los demás están por si algún día llega traducido o como `"Resign"`.
 */
const SURRENDER_TOKENS: readonly string[] = ["surrender", "resign", "rendicion", "retirad"];

/**
 * Segundos de partida con los que una retirada del rival cuenta como victoria
 * sagrada (issue 226).
 *
 * Rendirse antes del minuto 3 es una renuncia a pelear la partida religiosa: quien se
 * retira con tres minutos o menos jugados le da al rival el objeto de la victoria
 * sagrada sin que la partida haya llegado a tener reliquias en juego.
 */
const SURRENDER_SACRED_SECONDS = 3 * 60;

/**
 * Segundos de partida con los que una retirada del rival cuenta como victoria por
 * maravilla (issue 227).
 *
 * Las dos reglas forman **bandas** y no se solapan: con 3 minutos o menos la
 * retirada da la reliquia (sagrada), que es la condición más exigente; con más de 3 y
 * hasta 5, el monumento. Una retirada por encima de los 5 minutos ya no da objeto.
 */
const SURRENDER_WONDER_SECONDS = 5 * 60;

/**
 * Qué objeto se gana con un motivo de victoria, o `null` si no mapea.
 *
 * Se compara por **tokens** y sin distinguir mayúsculas ni acentos: el payload trae
 * el literal tal cual (`"Sacred Victory"`, `"Conquest"`…), y los de la victoria
 * sagrada y la maravilla todavía no están confirmados. Incluir el token es más
 * tolerante que exigir la cadena exacta y no puede confundir dos motivos entre sí
 * porque los tokens de los tres objetos no se solapan.
 *
 * Una **retirada** no da objeto por sí sola, pero sí cuenta como victoria si fue muy
 * temprana, con dos bandas que no se solapan (issues 226 y 227): 3 minutos o menos,
 * la reliquia; más de 3 y hasta 5, el monumento (`SURRENDER_SACRED_SECONDS` y
 * `SURRENDER_WONDER_SECONDS`). Para eso hace falta la duración de la partida; sin ella
 * (`null`) la retirada no mapea.
 *
 * `null` significa "no hay resumen, no traía motivo o la retirada no fue temprana", no
 * "sin motivo".
 */
export function objectKindForWinReason(
  winReason: string | null,
  durationSeconds: number | null = null,
): ObjectKind | null {
  if (winReason === null) {
    return null;
  }

  const normalized = normalizeWinReason(winReason);

  const match = WIN_REASON_TOKENS.find(([, tokens]) =>
    tokens.some((token) => normalized.includes(token)),
  );

  if (match !== undefined) {
    return match[0];
  }

  return surrenderObjectKind(normalized, durationSeconds);
}

/** El motivo de la victoria en minúsculas y sin acentos, para comparar por tokens. */
function normalizeWinReason(winReason: string): string {
  return winReason
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/**
 * ¿El motivo de la victoria es una **victoria sagrada o religiosa**?
 *
 * Es el mismo criterio que da la reliquia (`SACRED_WIN_REASON_TOKENS`), en su propia
 * función porque la desventaja `sin-victoria-sagrada` lo necesita sin pasar por el
 * catálogo de objetos. `null` (no hay motivo) es `false`: no se puede afirmar que
 * fuera sagrada.
 */
export function isSacredWinReason(winReason: string | null): boolean {
  if (winReason === null) {
    return false;
  }

  const normalized = normalizeWinReason(winReason);

  return SACRED_WIN_REASON_TOKENS.some((token) => normalized.includes(token));
}

/**
 * Qué objeto da una retirada, según lo que duró la partida.
 *
 * Solo las retiradas muy tempranas reparten objeto: una retirada normal no da nada y
 * `durationSeconds` en `null` no permite decidir, así que tampoco.
 */
function surrenderObjectKind(
  normalizedWinReason: string,
  durationSeconds: number | null,
): ObjectKind | null {
  const isSurrender = SURRENDER_TOKENS.some((token) => normalizedWinReason.includes(token));

  if (!isSurrender || durationSeconds === null) {
    return null;
  }

  if (durationSeconds <= SURRENDER_SACRED_SECONDS) {
    return ObjectKind.RELIQUIA;
  }

  if (durationSeconds <= SURRENDER_WONDER_SECONDS) {
    return ObjectKind.MONUMENTO;
  }

  return null;
}

/**
 * Una partida candidata a otorgar un objeto.
 *
 * Tiene que llegar **ya filtrada** como clasificatoria y con `result` de victoria:
 * este módulo no sabe de ventanas, ni de aprobaciones, ni de partidas revertidas.
 * Lo que sí comprueba es el motivo (`winReason`), que es lo que decide si la
 * victoria otorga objeto.
 */
export type AwardMatch = {
  /** `Match.id` de la fila, que es lo que se guarda en `ObjectAward.winnerMatchId`. */
  id: string;
  /**
   * `Match.gameId`. Es el **desempate estable** cuando dos partidas empiezan en el
   * mismo instante: `Match.id` es un cuid y no dice nada del orden de juego.
   */
  gameId: string;
  /** `Player.id` del vencedor. */
  playerId: string;
  /** Inicio de la partida: ordena las candidatas y sella `heldSince`. */
  startedAt: Date;
  /** Motivo de la victoria tal cual lo publica AoE4World. */
  winReason: string | null;
  /**
   * Duración de la partida en segundos, o `null` si no se conoce.
   *
   * Solo la usa la regla de la retirada temprana (issues 226 y 227): sin duración no
   * se puede saber si el rival se rindió dentro del margen.
   */
  durationSeconds: number | null;
};

/** Un objeto que toca otorgar, con la partida que lo otorga. */
export type DailyAward = {
  kind: ObjectKind;
  /** Medianoche UTC del día de la partida que lo otorga. */
  day: Date;
  /** `Player.id` del vencedor. */
  winnerId: string;
  /** `Match.id` de la partida que lo otorga. */
  winnerMatchId: string;
  /**
   * Cuándo le llega el objeto al portador: el `startedAt` de la partida que lo
   * otorga. Se sella con el inicio y no con el fin a propósito: esa misma partida
   * no queda excluida (la comparación de `isMatchBlocked()` es estricta), y la
   * siguiente sí. Usar la medianoche de `day` excluiría la partida que lo gana si
   * empezó después de las 00:00 UTC.
   */
  heldSince: Date;
};

/** Opciones de `pickDailyAwards()`. */
export type PickDailyAwardsOptions = {
  /**
   * Pares (tipo, día) que **ya existen** en la base: no se vuelven a proponer. Es
   * el complemento de `@@unique([kind, day])`: la función es la mitad pura de un
   * alta que no debe reescribir el histórico.
   */
  taken?: Iterable<{ kind: ObjectKind; day: Date }>;
};

/**
 * Los objetos que toca otorgar, uno por (tipo, día UTC).
 *
 * De todas las victorias de un tipo en un día gana la **más temprana** por
 * `startedAt`; si dos empiezan al mismo instante, la de `gameId` menor en orden
 * lexicográfico (comparación de código, no `localeCompare`, para que no dependa del
 * entorno). Las partidas cuyo motivo no mapea no generan nada.
 *
 * La salida va ordenada por día y, dentro del día, por el orden del catálogo, para
 * que el resultado no dependa del orden en que llegaron las partidas.
 */
export function pickDailyAwards(
  matches: readonly AwardMatch[],
  options: PickDailyAwardsOptions = {},
): DailyAward[] {
  const taken = new Set<string>();

  for (const existing of options.taken ?? []) {
    taken.add(awardKey(existing.kind, objectDay(existing.day)));
  }

  const byKey = new Map<string, { kind: ObjectKind; day: Date; match: AwardMatch }>();

  for (const match of matches) {
    const kind = objectKindForWinReason(match.winReason, match.durationSeconds);

    if (kind === null) {
      continue;
    }

    const day = objectDay(match.startedAt);
    const key = awardKey(kind, day);

    if (taken.has(key)) {
      continue;
    }

    const current = byKey.get(key);

    if (current === undefined || earlierThan(match, current.match)) {
      byKey.set(key, { kind, day, match });
    }
  }

  return [...byKey.values()]
    .sort(
      (a, b) =>
        a.day.getTime() - b.day.getTime() ||
        OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind),
    )
    .map(({ kind, day, match }) => ({
      kind,
      day,
      winnerId: match.playerId,
      winnerMatchId: match.id,
      heldSince: match.startedAt,
    }));
}

/** Si `candidate` va antes que `current`: primero `startedAt`, después `gameId`. */
function earlierThan(candidate: AwardMatch, current: AwardMatch): boolean {
  const difference = candidate.startedAt.getTime() - current.startedAt.getTime();

  return difference === 0 ? candidate.gameId < current.gameId : difference < 0;
}

/** Clave de (tipo, día) para el mapa y para el conjunto de ya otorgados. */
function awardKey(kind: ObjectKind, day: Date): string {
  return `${kind}:${day.toISOString()}`;
}

/** Datos de un lanzamiento que hacen falta para la probabilidad de devolución. */
export type ReturnProbabilityInput = {
  /** Puesto del objetivo en la clasificación; **1 = primero**. */
  targetRank: number;
  /** Puesto del lanzador; **1 = primero**. */
  throwerRank: number;
  /** Jugadores clasificados: el denominador de la proporción. */
  totalPlayers: number;
};

/**
 * Probabilidad de que un lanzamiento **se devuelva**.
 *
 * `(targetRank - throwerRank) / totalPlayers`, acotada entre 0,01 y 0,99. El orden
 * de la resta es el de la regla: lanzar a alguien **peor clasificado** (un puesto
 * mayor) sube la probabilidad de que se devuelva, y lanzar a alguien mejor la deja
 * en el suelo. La probabilidad nunca es 0 ni 1: siempre hay una tirada.
 *
 * Con `totalPlayers < 1` no hay proporción que calcular y devuelve 0,01, el mínimo.
 */
export function returnProbability({
  targetRank,
  throwerRank,
  totalPlayers,
}: ReturnProbabilityInput): number {
  if (totalPlayers < 1) {
    return 0.01;
  }

  const probability = (targetRank - throwerRank) / totalPlayers;

  return Math.min(0.99, Math.max(0.01, probability));
}

/** Puestos de un lanzamiento, tal y como los tiene el panel al lanzar. */
export type ThrowReturnProbabilityInput = {
  /** Puesto del lanzador, o `null` si todavía no hay fila de clasificación suya. */
  throwerRank: number | null;
  /** Puesto del objetivo, o `null` si todavía no hay fila de clasificación suya. */
  targetRank: number | null;
  /** Jugadores clasificados en el ruleset vigente. */
  totalPlayers: number;
};

/**
 * La probabilidad de devolución del lanzamiento, con la degradación del panel.
 *
 * `returnProbability()` necesita los dos puestos y el total de clasificados. Al
 * lanzar puede faltar alguno: el objetivo acaba de aprobarse, su `PlayerScore`
 * todavía no se ha recalculado o la tabla va un paso por detrás. En vez de impedir
 * el lanzamiento (el objeto quedaría bloqueado por un dato administrativo) se
 * degrada al mínimo, 0,01: la tirada siempre existe y el objeto viaja al objetivo
 * salvo un 1 %. Es la misma dirección que ya toma `returnProbability()` cuando no
 * hay ningún clasificado.
 */
export function throwReturnProbability({
  throwerRank,
  targetRank,
  totalPlayers,
}: ThrowReturnProbabilityInput): number {
  if (throwerRank === null || targetRank === null) {
    return 0.01;
  }

  return returnProbability({ targetRank, throwerRank, totalPlayers });
}

/**
 * La desventaja que le toca al objeto, con el azar inyectado.
 *
 * `draw` devuelve un número en `[0, 1)` y el índice sale de repartir ese rango en
 * partes iguales, una por desventaja del catálogo. Se acota el índice para que un
 * `draw()` de 1 (o fuera de rango) no devuelva `undefined` en vez de la última
 * desventaja.
 */
export function pickPenalty(kind: ObjectKind, draw: () => number): ObjectPenalty {
  const { penalties } = OBJECT_CATALOG[kind];
  const index = Math.min(
    penalties.length - 1,
    Math.max(0, Math.floor(draw() * penalties.length)),
  );

  return penalties[index];
}

/**
 * La parte de `ObjectAward` que decide si una partida queda excluida.
 *
 * Es un tipo de **dominio** y no el de Prisma para poder probar la regla sin base
 * de datos: cualquier fila con estos dos campos vale.
 */
export type ObjectWindow = {
  /** Cuándo le llegó el objeto al portador; `null` = todavía no tiene portador. */
  heldSince: Date | null;
  /** Cuándo dejó de estar pendiente; `null` = sigue pendiente. */
  exitedAt: Date | null;
};

/**
 * Si una partida del portador no puntúa por tener el objeto.
 *
 * | Partida | Regla |
 * |---|---|
 * | `startedAt <= heldSince` | **No** queda excluida: el jugador ya estaba jugando (o la partida es la que le dio el objeto) |
 * | `startedAt > heldSince` y `exitedAt = null` | Excluida: el objeto sigue pendiente |
 * | `startedAt > heldSince` y `startedAt < exitedAt` | Excluida: cayó dentro de la ventana |
 * | `startedAt >= exitedAt` | **No** queda excluida: la ventana ya se cerró (la partida que cumple la desventaja cuenta) |
 *
 * Las dos comparaciones son **estrictas** a propósito. En `heldSince` porque una
 * partida empezada justo cuando llega el objeto ya estaba en marcha; en `exitedAt`
 * porque esa marca es el `startedAt` de la partida que cumple la desventaja, y esa
 * partida tiene que contar.
 *
 * El bloqueo no borra ni revierte nada: es la regla que el motor consultará para
 * dejar la partida fuera de puntos y objetivos mientras el objeto siga pendiente.
 */
export function isMatchBlocked(matchStartedAt: Date, award: ObjectWindow): boolean {
  if (award.heldSince === null) {
    return false;
  }

  if (matchStartedAt.getTime() <= award.heldSince.getTime()) {
    return false;
  }

  if (award.exitedAt !== null && matchStartedAt.getTime() >= award.exitedAt.getTime()) {
    return false;
  }

  return true;
}

/** Un lanzamiento ya anotado: a quién se lanzó y cuándo. */
export type ObjectThrowRecord = {
  toId: string;
  at: Date;
};

/**
 * El dato de un lanzamiento que decide si el objeto **se ha perdido**.
 *
 * Solo hace falta `returned`: a quién se lanzó, cuándo y con qué tirada no cambia la
 * consecuencia, que es que el objeto ya no está en manos de nadie.
 */
export type ObjectThrowOutcome = {
  /** `true` = se devolvió: la desventaja se quedó en el lanzador y el objeto se perdió. */
  returned: boolean;
};

/**
 * Si el objeto se ha **perdido** en alguno de sus lanzamientos.
 *
 * Un lanzamiento devuelto aplica la desventaja al propio lanzador, así que el objeto
 * no puede quedarse en su mano: se volvería a aplicar más adelante y se duplicaría la
 * desventaja. Por eso la devolución lo consume para siempre, no solo hasta el día
 * siguiente: mientras siga pendiente no se puede relanzar, y cuando la desventaja se
 * dé por cumplida el premio se cierra como cualquier otro.
 *
 * Se deriva de `ObjectThrow.returned` porque la tabla es append-only: el estado no se
 * guarda en ninguna columna, se lee de sus lanzamientos.
 */
export function objectLost(throws: readonly ObjectThrowOutcome[]): boolean {
  return throws.some((item) => item.returned);
}

/**
 * La **regla Y**: un mismo objetivo no puede recibir el mismo objeto dos veces en
 * el mismo día UTC.
 *
 * Cuenta el lanzamiento aunque se haya devuelto: el `ObjectThrow` ocurrió y lo que
 * la regla evita es insistir sobre la misma persona ese día. Sigue haciendo falta
 * aunque un lanzamiento devuelto pierda el objeto, porque el objeto puede cambiar de
 * manos ese mismo día y el portador nuevo no arrastra el lanzamiento del anterior.
 *
 * `throws` son los lanzamientos **de este objeto**; el día se compara normalizado
 * con `objectDay()`.
 */
export function sameTargetBlocked(
  throws: readonly ObjectThrowRecord[],
  toId: string,
  day: Date,
): boolean {
  const targetDay = objectDay(day).getTime();

  return throws.some(
    (item) => item.toId === toId && objectDay(item.at).getTime() === targetDay,
  );
}

/**
 * Un objeto aplicado a alguien: el que tiene en su poder o el que le llegó ese día.
 *
 * No es el `ObjectAward` ni el `ObjectThrow`, sino lo que la regla de "un objeto de
 * cada tipo" necesita: el tipo, a quién afecta, cuándo y si sigue activo.
 */
export type KindApplication = {
  kind: ObjectKind;
  /** A quién se le aplicó: el portador del premio o el destino de un lanzamiento. */
  holderId: string;
  /** Cuándo se le aplicó: el `heldSince` del premio o el `at` del lanzamiento. */
  at: Date;
  /** `true` si sigue pendiente en ese portador; `false` si fue un lanzamiento aceptado. */
  pending: boolean;
};

/**
 * La regla de **un objeto de cada tipo aplicado a la vez y por día UTC** (issue 225).
 *
 * Hay un premio por tipo y día, pero un premio de un día anterior sigue pendiente y
 * se puede lanzar al día siguiente: sin esta regla el mismo jugador podría acabar con
 * dos objetos del mismo tipo encima. Se bloquea en los dos sentidos que tiene la
 * frase: mientras uno siga **pendiente** en ese jugador, y si ya **le llegó hoy** uno
 * del mismo tipo, aunque ya lo haya cumplido.
 *
 * Cuenta tanto el premio que tiene en su poder (`pending`) como el lanzamiento
 * aceptado, y **no** cuenta los devueltos: un lanzamiento devuelto nunca llegó al
 * objetivo.
 */
export function sameKindBlocked(
  applications: readonly KindApplication[],
  kind: ObjectKind,
  toId: string,
  day: Date,
): boolean {
  const targetDay = objectDay(day).getTime();

  return applications.some(
    (item) =>
      item.kind === kind &&
      item.holderId === toId &&
      (item.pending || objectDay(item.at).getTime() === targetDay),
  );
}
