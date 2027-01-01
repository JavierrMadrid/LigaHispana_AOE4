import { ObjectKind } from "@/generated/prisma/enums";

/**
 * Los **objetos utilizables** del POC de la issue 134: el catálogo y las reglas
 * puras que lo rodean.
 *
 * Un objeto se gana con una victoria del día y se guarda en la mano del ganador para
 * lanzarlo; ganarlo **no** aplica su desventaja. La desventaja la cumple quien lo
 * recibe al lanzarlo. Este módulo decide **quién lo gana**, **qué desventaja le toca** y
 * **qué partidas dejan sin los puntos de victoria** mientras la tiene activa; no escribe
 * nada, no lee la base y no mira el reloj: las fechas y el azar entran por parámetro. La
 * mecánica completa, con las tablas y los ejemplos, está en `docs/OBJETOS.md`.
 *
 * ## La mecánica acordada
 *
 * 1. El objeto lo gana **cada participante** con **su primera partida del día UTC**
 *    que cumpla el motivo de victoria del objeto (una victoria sagrada, de conquista
 *    o de maravilla): como mucho un objeto de cada tipo al día UTC por persona.
 *    Varias personas pueden ganar el mismo tipo el mismo día. `pickDailyAwards()`
 *    hace esa selección sobre partidas ya filtradas como clasificatorias. Ganarlo
 *    deja al ganador como portador **sin desventaja activa** (`heldSince = null`):
 *    mientras no lo lance, sus partidas puntúan con normalidad.
 * 2. El portador puede **lanzarlo a otro jugador** con `/lanzar-objeto` o desde el
 *    panel. Cada objeto se juega una sola vez: o viaja al objetivo o se pierde, pero no
 *    hay segunda tirada. Si **no se devuelve**, el objetivo pasa a ser el portador con
 *    la desventaja activa desde el instante del lanzamiento (`heldSince = now`); el
 *    lanzador anterior solo conserva su ventana si ya tenía una desventaja activa, y
 *    entonces se marca hasta el lanzamiento.
 * 3. Si el lanzamiento **se devuelve** (con la probabilidad de
 *    `returnProbability()`), la desventaja se queda en el lanzador y el objeto **se
 *    pierde**: no vuelve a su mano y no se puede volver a lanzar nunca (`objectLost()`).
 *    Si el lanzador no tenía una desventaja activa (`heldSince = null`), la desventaja
 *    empieza en el instante de la devolución (`heldSince = now`); si ya tenía una
 *    (reasignación), conserva su `heldSince`. La desventaja sigue pendiente y se cumple
 *    como cualquier otra.
 * 4. Mientras un jugador tiene una **desventaja activa** (`heldSince != null` y
 *    `exitedAt = null`), **las victorias no suman los puntos de victoria** ni el bono de
 *    eventos (`isMatchBlocked()`), aunque la partida **sí cuenta** para el resto de
 *    objetivos, `wins`, `matches`, `streak` y los desempates. Un objeto ganado sin
 *    lanzar (`heldSince = null`) no bloquea nada. La desventaja se da por **cumplida**
 *    con la primera **victoria** posterior que la respete —lo decide el worker con los
 *    hechos del summary, `object-penalties.ts`— o a mano el admin como respaldo: esa
 *    partida vuelve a cobrar y `exitedAt` se cierra en su `startedAt`, así que la
 *    siguiente también.
 * 5. Si el jugador estaba **en partida** cuando la desventaja le llegó, no le afecta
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
 *
 * ## La rendición no da objeto (salvo la excepción manual)
 *
 * Una `"Surrender"` **no otorga ningún objeto de forma automática**: solo lo dan los
 * tres motivos del catálogo. La regla que repartía reliquia o monumento por retirada
 * temprana se retiró porque el resumen de AoE4World no trae el estado de la victoria
 * sagrada ni el de la maravilla, así que no se puede saber cuánto faltaba para
 * completarlas.
 *
 * La **excepción revisada a mano** vive en `grantObjectAwardManually()`
 * (`object-awards.ts`), no aquí: solo para **Reliquia pagana** y **Monumento**,
 * cuando el rival se rinde con 5 minutos o menos para la victoria por maravilla o 3
 * minutos o menos para la victoria sagrada. Un admin revisa el VOD y entrega el
 * objeto a mano; `isSurrenderWinReason()` reconoce el motivo para listar las
 * partidas candidatas.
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
 * Los únicos objetos que admiten el **alta manual por rendición**: la Moneda no se
 * ve afectada por la excepción y solo la entrega el worker.
 */
export const MANUAL_GRANT_KINDS = [ObjectKind.RELIQUIA, ObjectKind.MONUMENTO] as const;

/** Tipo de objeto que acepta `grantObjectAwardManually()`. */
export type ManualGrantKind = (typeof MANUAL_GRANT_KINDS)[number];

/** ¿El tipo de objeto admite el alta manual por rendición? */
export function isManualGrantKind(kind: ObjectKind): kind is ManualGrantKind {
  return kind === ObjectKind.RELIQUIA || kind === ObjectKind.MONUMENTO;
}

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
    obtainedBy: "victoria sagrada o religiosa",
    penalties: [
      { id: "sin-recoger-reliquias", text: "No se pueden recoger reliquias." },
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
    obtainedBy: "victoria por maravilla",
    penalties: [
      { id: "sin-fuertes", text: "No se pueden construir fuertes." },
      { id: "victoria-minuto-25", text: "Debes ganar la partida a partir del minuto 25." },
      { id: "sin-murallas", text: "No se pueden construir murallas ni palizadas." },
    ],
  },
};

/**
 * El texto de las desventajas **retiradas o renombradas** del catálogo, por id.
 *
 * Se retiró `sin-fuerte-toda-la-partida` (issue 284) porque duplicaba `sin-fuertes`:
 * la misma construcción incumplía las dos. Y se renombró `sin-guarecer-reliquias` a
 * `sin-recoger-reliquias`: la regla pasó de prohibir los depósitos a prohibir las
 * recogidas. Ninguno de los dos ids se sortea ya, pero los premios históricos que los
 * llevan tienen que seguir enseñando su texto: el panel, el historial público y la API
 * del overlay lo resuelven con `objectPenaltyText()` y no con `OBJECT_CATALOG`, que ya
 * no los tiene. No se migran los datos: el evaluador devuelve `null` para esos ids y
 * el premio se cierra a mano.
 */
export const RETIRED_PENALTY_TEXTS: ReadonlyMap<string, string> = new Map([
  ["sin-fuerte-toda-la-partida", "No se puede construir un fuerte en toda la partida."],
  ["sin-guarecer-reliquias", "No se pueden guarecer reliquias."],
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
 * `ranked-match.ts`). Encenderlo con partidas ya jugadas dejaría objetos repartidos por
 * partidas que nadie pactó al empezar, y un lanzamiento podría aplicar la desventaja
 * sobre partidas de la edición en curso.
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
 * Se normaliza aquí y no al leer porque es parte de la clave de
 * `@@unique([kind, day, winnerId])`: dos instantes del mismo día UTC tienen que dar
 * exactamente la misma fecha, o dos partidas del mismo día de la misma persona
 * podrían crear dos objetos del mismo tipo.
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
 * Qué objeto se gana con un motivo de victoria, o `null` si no mapea.
 *
 * Se compara por **tokens** y sin distinguir mayúsculas ni acentos: el payload trae
 * el literal tal cual (`"Sacred Victory"`, `"Conquest"`…), y los de la victoria
 * sagrada y la maravilla todavía no están confirmados. Incluir el token es más
 * tolerante que exigir la cadena exacta y no puede confundir dos motivos entre sí
 * porque los tokens de los tres objetos no se solapan.
 *
 * Una **rendición** (`"Surrender"`) **no da objeto automáticamente**: la regla de la
 * retirada temprana se retiró porque el resumen no permite saber cuánto faltaba
 * para la victoria sagrada o la maravilla. La excepción manual de Reliquia y
 * Monumento vive en `grantObjectAwardManually()` y no pasa por aquí. `null`
 * significa "no hay resumen, no traía motivo o el motivo no reparte objeto", no "sin
 * motivo".
 */
export function objectKindForWinReason(
  winReason: string | null,
  /**
   * Se acepta por compatibilidad con las filas de `Match`, que lo traen, pero ya
   * **no se lee**: la retirada temprana no reparte objeto.
   */
  durationSeconds?: number | null,
): ObjectKind | null {
  // Se acepta por compatibilidad, pero la rendición ya no reparte objeto.
  void durationSeconds;

  if (winReason === null) {
    return null;
  }

  const normalized = normalizeWinReason(winReason);

  const match = WIN_REASON_TOKENS.find(([, tokens]) =>
    tokens.some((token) => normalized.includes(token)),
  );

  return match === undefined ? null : match[0];
}

/** El motivo de la victoria en minúsculas y sin acentos, para comparar por tokens. */
function normalizeWinReason(winReason: string): string {
  return winReason
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/** Los tokens de la **rendición** del rival, para la excepción manual. */
const SURRENDER_WIN_REASON_TOKENS: readonly string[] = ["surrender", "rendicion"];

/**
 * ¿El motivo de la victoria es una **rendición** del rival?
 *
 * Mismo criterio tolerante que `objectKindForWinReason()`: tokens en minúsculas y
 * sin acentos. Reconoce `"Surrender"`, `"rendición"` y `"rendicion"`. `null` es
 * `false`: sin motivo no se puede afirmar que fuera rendición.
 *
 * No reparte objeto por sí sola: la usa el alta manual excepcional de Reliquia y
 * Monumento para aceptar y listar las partidas candidatas.
 */
export function isSurrenderWinReason(winReason: string | null): boolean {
  if (winReason === null) {
    return false;
  }

  const normalized = normalizeWinReason(winReason);

  return SURRENDER_WIN_REASON_TOKENS.some((token) => normalized.includes(token));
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
  /** Inicio de la partida: ordena las candidatas y fija el día UTC del premio. */
  startedAt: Date;
  /** Motivo de la victoria tal cual lo publica AoE4World. */
  winReason: string | null;
  /**
   * Duración de la partida en segundos, o `null` si no se conoce.
   *
   * Se conserva de la fila por si una regla futura la necesita, pero hoy no decide
   * nada: la retirada temprana ya no reparte objeto.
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
};

/** Opciones de `pickDailyAwards()`. */
export type PickDailyAwardsOptions = {
  /**
   * Triples (tipo, día UTC, jugador) que **ya existen** en la base: no se vuelven a
   * proponer. Es el complemento de `@@unique([kind, day, winnerId])`: la función es
   * la mitad pura de un alta que no debe duplicar premios ya existentes. El `day` se
   * normaliza a medianoche UTC antes de comparar.
   */
  taken?: Iterable<{ kind: ObjectKind; day: Date; winnerId: string }>;
};

/**
 * Los objetos que toca otorgar, uno por (tipo, día UTC, jugador).
 *
 * De todas las victorias de un jugador de un tipo en un día gana la **más
 * temprana** por `startedAt`; si dos empiezan al mismo instante, la de `gameId`
 * menor en orden lexicográfico (comparación de código, no `localeCompare`, para
 * que no dependa del entorno). Dos jugadores distintos pueden ganar el mismo tipo
 * el mismo día, cada uno con su primera victoria. Las partidas cuyo motivo no mapea
 * no generan nada.
 *
 * La salida va ordenada de forma determinista: por día, después por el orden del
 * catálogo de tipos y, si coincide, por `winnerId` y `gameId`.
 */
export function pickDailyAwards(
  matches: readonly AwardMatch[],
  options: PickDailyAwardsOptions = {},
): DailyAward[] {
  const taken = new Set<string>();

  for (const existing of options.taken ?? []) {
    taken.add(awardKey(existing.kind, objectDay(existing.day), existing.winnerId));
  }

  const byKey = new Map<string, { kind: ObjectKind; day: Date; match: AwardMatch }>();

  for (const match of matches) {
    const kind = objectKindForWinReason(match.winReason);

    if (kind === null) {
      continue;
    }

    const day = objectDay(match.startedAt);
    const key = awardKey(kind, day, match.playerId);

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
        OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind) ||
        compareStrings(a.match.playerId, b.match.playerId) ||
        compareStrings(a.match.gameId, b.match.gameId),
    )
    .map(({ kind, day, match }) => ({
      kind,
      day,
      winnerId: match.playerId,
      winnerMatchId: match.id,
    }));
}

/** Campos que ordenan las candidatas: `startedAt`, `gameId` y `playerId`. */
type AwardMatchOrder = Pick<AwardMatch, "startedAt" | "gameId" | "playerId">;

/** Compara dos partidas con el mismo orden que la consulta de candidatas. */
function compareAwardMatches(candidate: AwardMatchOrder, current: AwardMatchOrder): number {
  const difference = candidate.startedAt.getTime() - current.startedAt.getTime();

  return difference !== 0
    ? difference
    : compareStrings(candidate.gameId, current.gameId) ||
        compareStrings(candidate.playerId, current.playerId);
}

/** Si `candidate` va antes que `current`: primero `startedAt`, después `gameId` y `playerId`. */
function earlierThan(candidate: AwardMatchOrder, current: AwardMatchOrder): boolean {
  return compareAwardMatches(candidate, current) < 0;
}

/** Comparación de código, para que el orden no dependa del entorno. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Clave de (tipo, día, jugador) para el mapa y para el conjunto de ya otorgados. */
function awardKey(kind: ObjectKind, day: Date, winnerId: string): string {
  return `${kind}:${day.toISOString()}:${winnerId}`;
}

/** Un jugador y día UTC con alguna victoria pendiente de resumen. */
export type PendingAwardDay = {
  /** `Player.id`. */
  playerId: string;
  /** Cualquier instante de ese día UTC: se normaliza a medianoche. */
  day: Date;
};

/**
 * Quita las candidatas de los jugadores y días UTC que todavía tienen alguna
 * victoria pendiente de resumen.
 *
 * `Match.winReason` solo existe cuando se ha guardado el resumen de la partida, y
 * los resúmenes se piden de más nuevos a más viejos y con presupuesto por pasada.
 * Si se crea el premio con la primera victoria cuyo resumen ya está, una anterior
 * puede llegar después y el premio se quedaría apuntando a la partida equivocada.
 * Por eso el premio de ese jugador y día espera a que no queden victorias con el
 * resumen pendiente de revisar (o a que pase la ventana de revisión). Después se
 * elige la más temprana con `pickDailyAwards()` y no hay nada que corregir.
 */
export function removePendingAwardDays(
  matches: readonly AwardMatch[],
  pending: Iterable<PendingAwardDay>,
): AwardMatch[] {
  const pendingKeys = new Set<string>();

  for (const item of pending) {
    pendingKeys.add(`${item.playerId}:${objectDay(item.day).getTime()}`);
  }

  return matches.filter(
    (match) => !pendingKeys.has(`${match.playerId}:${objectDay(match.startedAt).getTime()}`),
  );
}

/** Datos de la partida que otorga un premio existente y que ordenan la comparación. */
export type AwardWinnerMatch = Pick<AwardMatch, "gameId" | "playerId" | "startedAt">;

/** Un premio que ya existe, con la partida a la que apunta ahora mismo. */
export type ExistingAwardWinner = {
  /** `ObjectAward.id`. */
  id: string;
  kind: ObjectKind;
  day: Date;
  winnerId: string;
  /** `Match.id` actual de `ObjectAward.winnerMatchId`. */
  winnerMatchId: string;
  /**
   * Metadatos de la partida actual, si se conocen. Se cargan aparte porque
   * `winnerMatchId` no tiene clave foránea y la partida actual puede no ser una
   * candidata automática (por ejemplo, un alta manual por rendición).
   */
  winnerMatch?: AwardWinnerMatch | null;
};

/** Una corrección de `winnerMatchId` sobre un premio existente. */
export type AwardWinnerCorrection = {
  /** `ObjectAward.id` de la fila que se actualiza. */
  awardId: string;
  kind: ObjectKind;
  day: Date;
  winnerId: string;
  /** `Match.id` de la victoria más temprana conocida para ese (tipo, día, jugador). */
  winnerMatchId: string;
  /** `Match.id` que tenía el premio antes de corregirlo. */
  previousWinnerMatchId: string;
};

/**
 * Corrige `winnerMatchId` de los premios existentes cuando aparece una victoria
 * **estrictamente anterior** para el mismo `(kind, day UTC, winnerId)`.
 *
 * `Match.winReason` solo existe cuando se ha guardado el resumen de la partida y los
 * resúmenes se piden de más nuevos a más viejos: el premio puede nacer apuntando a
 * una victoria posterior. Cuando el resumen de una anterior llega en otra pasada,
 * esta función propone el cambio solo si la candidata más temprana va antes que la
 * partida actual del premio por `(startedAt, gameId, playerId)`. No toca portador,
 * desventaja ni lanzamientos, y no corrige un alta manual si no hay una candidata
 * estrictamente anterior o si su partida actual ya va antes. Si no se conoce la
 * partida actual, se es conservador y no se cambia.
 *
 * La salida va ordenada de forma determinista por día, catálogo, jugador y premio.
 */
export function reconcileAwardWinners(
  matches: readonly AwardMatch[],
  awards: readonly ExistingAwardWinner[],
): AwardWinnerCorrection[] {
  const candidateById = new Map<string, AwardWinnerMatch>();
  const earliestByKey = new Map<string, AwardMatch>();

  for (const match of matches) {
    candidateById.set(match.id, {
      gameId: match.gameId,
      playerId: match.playerId,
      startedAt: match.startedAt,
    });

    const kind = objectKindForWinReason(match.winReason);

    if (kind === null) {
      continue;
    }

    const day = objectDay(match.startedAt);
    const key = awardKey(kind, day, match.playerId);
    const current = earliestByKey.get(key);

    if (current === undefined || earlierThan(match, current)) {
      earliestByKey.set(key, match);
    }
  }

  const corrections: AwardWinnerCorrection[] = [];

  for (const award of awards) {
    const day = objectDay(award.day);
    const earliest = earliestByKey.get(awardKey(award.kind, day, award.winnerId));

    if (earliest === undefined) {
      continue;
    }

    const current =
      award.winnerMatch ?? candidateById.get(award.winnerMatchId) ?? null;

    if (current === null || !earlierThan(earliest, current)) {
      continue;
    }

    corrections.push({
      awardId: award.id,
      kind: award.kind,
      day,
      winnerId: award.winnerId,
      winnerMatchId: earliest.id,
      previousWinnerMatchId: award.winnerMatchId,
    });
  }

  return corrections.sort(
    (a, b) =>
      a.day.getTime() - b.day.getTime() ||
      OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind) ||
      compareStrings(a.winnerId, b.winnerId) ||
      compareStrings(a.awardId, b.awardId),
  );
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
 * El **origen** de un objeto en manos de su portador actual, para distinguir si lo
 * tiene por haberlo ganado o porque se lo han enviado.
 *
 * Un objeto devuelto al ganador sigue siendo `won`: el objeto volvió a quien lo ganó.
 */
export type ObjectOrigin = "won" | "received";

/** Origen derivado de la fila: `won` si el portador es el ganador, `received` si es otro. */
export function objectOrigin(winnerId: string, holderId: string | null): ObjectOrigin {
  return holderId !== null && holderId !== winnerId ? "received" : "won";
}

/**
 * El texto explicativo de un badge de objeto activo, para `title` y `sr-only`.
 *
 * Es puro y no consulta el catálogo: el nombre del objeto y el texto ya resuelto de
 * la desventaja entran por parámetro. Si falta la desventaja o está vacía, se dice
 * que no está disponible en lugar de dejar el texto cojo o inventarse una regla.
 *
 * `count` es cuántos lanzables del mismo tipo y la misma desventaja agrupa la
 * interfaz (por defecto 1). Con más de uno, el texto de `throwable` pasa a plural;
 * la desventaja que se describe es la de ese grupo. Para `disadvantage` no aplica:
 * cada desventaja activa se describe por separado.
 */
export function objectBadgeDescription(input: {
  name: string;
  role: "throwable" | "disadvantage";
  origin: ObjectOrigin;
  penaltyText: string | null;
  count?: number;
}): string {
  const penalty =
    input.penaltyText?.trim() || "Desventaja no disponible en el catálogo actual.";

  if (input.role === "throwable") {
    const count = input.count ?? 1;

    if (count > 1) {
      return `${input.name}: tienes ${count} objetos de este tipo pendientes de lanzar. Al participante que se los lances deberá cumplir la desventaja indicada: ${penalty}`;
    }

    return `${input.name}: tienes 1 objeto de este tipo pendiente de lanzar. Al participante que se lo lances deberá cumplir la desventaja indicada: ${penalty}`;
  }

  if (input.origin === "won") {
    return `${input.name}: Desventaja recibida al lanzar el objeto a un participante y rebotar. Se debe cumplir: ${penalty}`;
  }

  return `${input.name}: desventaja recibida de un lanzamiento. Se debe cumplir: ${penalty}`;
}

/**
 * La parte de `ObjectAward` que decide si una partida queda excluida.
 *
 * Es un tipo de **dominio** y no el de Prisma para poder probar la regla sin base
 * de datos: cualquier fila con estos dos campos vale.
 */
export type ObjectWindow = {
  /**
   * Cuándo empezó la **desventaja activa**; `null` = no hay desventaja activa (el
   * ganador lo tiene sin lanzar o el premio no tiene portador).
   */
  heldSince: Date | null;
  /** Cuándo dejó de estar abierta; `null` = sigue abierta. */
  exitedAt: Date | null;
};

/**
 * Si una partida del portador queda **sin los puntos de victoria** por tener el
 * objeto. La partida sigue contando para los objetivos, `wins`, `matches`, `streak`
 * y los desempates: lo único que no cobra es el objetivo `victorias` y el bono de
 * eventos (`paysVictoryPoints()` en `ranked-match.ts`).
 *
 * | Partida | Regla |
 * |---|---|
 * | `heldSince = null` | **No** queda marcada: el objeto está ganado sin lanzar (o no tiene portador) y no hay desventaja activa |
 * | `startedAt <= heldSince` | **No** queda marcada: el jugador ya estaba jugando cuando la desventaja le llegó |
 * | `startedAt > heldSince` y `exitedAt = null` | Marcada: la desventaja sigue activa |
 * | `startedAt > heldSince` y `startedAt < exitedAt` | Marcada: cayó dentro de la ventana |
 * | `startedAt >= exitedAt` | **No** queda marcada: la ventana ya se cerró (la partida que cumple la desventaja cobra) |
 *
 * Las dos comparaciones son **estrictas** a propósito. En `heldSince` porque una
 * partida empezada justo cuando llega el objeto ya estaba en marcha; en `exitedAt`
 * porque esa marca es el `startedAt` de la partida que cumple la desventaja, y esa
 * partida tiene que cobrar.
 *
 * La marca no borra ni revierte nada: es la regla que el motor consulta para decidir
 * qué victorias pagan mientras el objeto siga pendiente.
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
 * Un lanzamiento devuelto aplica la desventaja al propio lanzador (si no la tenía
 * activa, empieza en la devolución), así que el objeto no puede quedarse en su mano: se
 * volvería a lanzar y se duplicaría la desventaja. Por eso la devolución lo consume para
 * siempre, no solo hasta el día siguiente: mientras la desventaja siga activa no se
 * puede relanzar, y cuando se dé por cumplida el premio se cierra como cualquier otro.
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
 * Un objeto aplicado a alguien o que aún tiene en su poder.
 *
 * No es el `ObjectAward` ni el `ObjectThrow`, sino lo que la regla de "un objeto de
 * cada tipo" necesita: el tipo, a quién afecta, cuándo y si es una desventaja activa
 * o un lanzamiento ya resuelto.
 */
export type KindApplication = {
  kind: ObjectKind;
  /** A quién pertenece: el portador del premio o el destino de un lanzamiento. */
  holderId: string;
  /**
   * Cuándo le llegó: el `heldSince` del premio con desventaja activa, su `day` como
   * respaldo, o el `at` del lanzamiento aceptado o devuelto.
   */
  at: Date;
  /**
   * `true` si es un premio abierto en ese portador; `false` si fue un lanzamiento
   * aceptado o devuelto.
   */
  pending: boolean;
  /**
   * Solo cuenta en los premios abiertos: `true` si tienen desventaja activa
   * (`heldSince` informado). Un objeto ganado sin lanzar tiene `false` y no bloquea
   * que su portador reciba una desventaja del mismo tipo.
   */
  disadvantageActive: boolean;
};

/**
 * La regla de **una desventaja activa del mismo tipo a la vez** (issue 318): en
 * cualquier momento dado una persona no puede tener aplicado como desventaja más de
 * un objeto del mismo tipo, aunque la desventaja sea distinta.
 *
 * Un participante puede tener a la vez un objeto ganado sin lanzar de un tipo y
 * recibir la desventaja de otro objeto del mismo tipo: el objeto que guarda para
 * lanzar no se ha aplicado y no bloquea. Bloquea solo una **desventaja activa** de ese
 * tipo (`pending` y `disadvantageActive`); los objetos ya cumplidos o de otro tipo no
 * bloquean.
 */
export function sameKindBlocked(
  applications: readonly KindApplication[],
  kind: ObjectKind,
  toId: string,
): boolean {
  return applications.some(
    (item) =>
      item.kind === kind &&
      item.holderId === toId &&
      item.pending &&
      item.disadvantageActive,
  );
}

/**
 * Quita de los premios lanzables los que el portador no puede lanzar por la regla
 * de una desventaja activa por tipo (issue 318).
 *
 * `awards` son todos los premios abiertos del portador, también los perdidos: una
 * desventaja activa cuenta aunque su objeto ya no se pueda relanzar. Solo se ocultan
 * los premios **sin estrenar** (`heldSince = null`) de un tipo que el portador ya
 * tiene como desventaja activa; un premio activo sigue pudiendo relanzarse, y los de
 * otro tipo no se tocan.
 */
export function filterLosableAwardsByActiveKind<
  T extends { kind: ObjectKind; heldSince: Date | null },
>(awards: readonly T[]): T[] {
  const activeKinds = new Set<ObjectKind>();

  for (const award of awards) {
    if (award.heldSince !== null) {
      activeKinds.add(award.kind);
    }
  }

  return awards.filter(
    (award) => award.heldSince !== null || !activeKinds.has(award.kind),
  );
}

/**
 * ¿Una devolución aplicaría una segunda desventaja del mismo tipo al lanzador?
 *
 * Si el objeto que se lanza ya estaba activo en el lanzador, una devolución conserva
 * esa misma ventana y no aplica nada nuevo. Si se lanza un objeto sin lanzar y el
 * lanzador ya tiene una desventaja activa de ese tipo, una devolución le aplicaría una
 * segunda desventaja del mismo tipo: el lanzamiento se rechaza antes de la tirada.
 */
export function returnWouldDuplicateKind(
  applications: readonly KindApplication[],
  kind: ObjectKind,
  throwerId: string,
  currentAwardActive: boolean,
): boolean {
  return !currentAwardActive && sameKindBlocked(applications, kind, throwerId);
}

/** Texto del rechazo de un lanzamiento por la devolución que duplicaría el tipo. */
export function returnDuplicateKindText(kind: ObjectKind): string {
  const name = OBJECT_CATALOG[kind].name;

  return `No puedes lanzar «${name}»: ya tienes aplicado un objeto de ese tipo y una devolución te aplicaría una segunda desventaja.`;
}

/**
 * El motivo por el que un lanzamiento está bloqueado para un receptor.
 *
 * - `same-object-today`: ya recibió **este mismo** objeto hoy (regla Y).
 * - `same-kind-active`: ya tiene una **desventaja activa** de este tipo, aunque sea de
 *   otro día. Un objeto ganado sin lanzar del mismo tipo no bloquea.
 */
export type ObjectThrowBlockReason = "same-object-today" | "same-kind-active";

/** Diagnóstico de un bloqueo: motivo estable y texto en español listo para enseñar. */
export type ObjectThrowBlock = {
  reason: ObjectThrowBlockReason;
  text: string;
};

export type DiagnoseThrowBlockInput = {
  kind: ObjectKind;
  throws: readonly ObjectThrowRecord[];
  applications: readonly KindApplication[];
  toId: string;
  day: Date;
  /** Nombre del receptor para el mensaje; si falta se usa «ese jugador». */
  targetName?: string | null;
};

/**
 * Diagnostica por qué no se puede lanzar un objeto a un receptor, o `null` si se
 * puede. Es la misma comprobación que aplican `throwObject()`, el autocompletado y la
 * validación previa del comando, pero con el motivo concreto para explicarlo.
 */
export function diagnoseThrowBlock(
  input: DiagnoseThrowBlockInput,
): ObjectThrowBlock | null {
  const target = input.targetName?.trim() || "ese jugador";
  const name = OBJECT_CATALOG[input.kind].name;

  if (sameTargetBlocked(input.throws, input.toId, input.day)) {
    return {
      reason: "same-object-today",
      text: `No puedes lanzarle «${name}» a ${target}: ya le lanzaste este mismo objeto hoy.`,
    };
  }

  if (!sameKindBlocked(input.applications, input.kind, input.toId)) {
    return null;
  }

  return {
    reason: "same-kind-active",
    text: `No puedes lanzarle «${name}» a ${target}: ya tiene una desventaja activa de ese tipo.`,
  };
}
