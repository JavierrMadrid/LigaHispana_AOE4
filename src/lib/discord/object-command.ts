import type { ObjectKind, ObjectNoticeKind } from "@/generated/prisma/enums";
import {
  diagnoseThrowBlock,
  OBJECT_CATALOG,
  objectPenaltyText,
  returnDuplicateKindText,
  returnWouldDuplicateKind,
  type KindApplication,
  type ObjectThrowBlockReason,
  type ObjectThrowRecord,
} from "@/lib/objects";

/**
 * El comando `/lanzar-objeto` y todo lo que se puede decidir **sin red ni base**
 * (issue 284).
 *
 * ## Qué hay aquí
 *
 * La **definición** que se registra en Discord, los `custom_id` de los dos botones
 * del borrador, los textos de las respuestas y de los privados, la decisión de qué
 * hacer al pulsar un botón y la construcción de las opciones de autocompletado. Es
 * el mismo reparto que `verification.ts` y por el mismo motivo: lo que no se puede
 * dejar suelto —el texto que lee una persona, el `custom_id` que ata la pulsación a
 * un borrador— se prueba entero sin base de datos.
 *
 * Lo que **no** hay: consultas, envíos, caducidad real ni elección de destinatarios
 * fuera de las reglas puras. Eso vive en `object-command-service.ts` (base y
 * respuestas) y en `object-notices.ts` (privados).
 *
 * ## Por qué importa `@/lib/objects` y no puede importar `server-only`
 *
 * El texto de una desventaja sale de `objectPenaltyText()`, que es la resolución
 * única del catálogo. Importar `object-awards.ts` habría arrastrado `db` y
 * `server-only`, y este módulo tiene que poder cargarse en un test sin nada
 * alrededor.
 */

/* -------------------------------------------------------------------------- */
/* La definición                                                               */
/* -------------------------------------------------------------------------- */

/** Nombre del comando, con el que se registra y con el que llega en la interacción. */
export const OBJECT_COMMAND_NAME = "lanzar-objeto";

/** Nombres de las dos opciones: el objeto (el premio) y el objetivo (el jugador). */
export const OBJECT_OPTION = "objeto";
export const TARGET_OPTION = "objetivo";

/**
 * Tipo de opción `STRING` de la API de comandos de Discord.
 *
 * Discord numera los tipos: 3 es una opción de texto. Se escribe como constante para
 * que la definición se lea sin la tabla al lado.
 */
const OPTION_TYPE_STRING = 3;

/** Tipo de comando `CHAT_INPUT` (`/comando`). */
const COMMAND_TYPE_CHAT_INPUT = 1;

/**
 * Contextos en los que el comando existe: servidor, privado del bot y canal privado.
 *
 * Sin `BOT_DM` (1) el comando no aparecería en el privado del bot, que es donde se
 * pide usarlo: la mitad del flujo ocurre ahí. `dm_permission` se mantiene porque es
 * lo que leen las versiones antiguas del cliente y no estorba cuando `contexts` está
 * presente.
 */
const COMMAND_CONTEXTS = [0, 1, 2] as const;

/**
 * La definición que se registra con `npm run discord:commands`.
 *
 * Va como objeto plano y no como tipo de la API porque el script solo la serializa:
 * un tipo de Discord aquí obligaría a una dependencia para un JSON de veinte líneas.
 */
export const OBJECT_COMMAND_DEFINITION = {
  name: OBJECT_COMMAND_NAME,
  description: "Lanza a otro participante un objeto que portas.",
  type: COMMAND_TYPE_CHAT_INPUT,
  options: [
    {
      type: OPTION_TYPE_STRING,
      name: OBJECT_OPTION,
      description: "El objeto que portas y quieres lanzar.",
      required: true,
      autocomplete: true,
    },
    {
      type: OPTION_TYPE_STRING,
      name: TARGET_OPTION,
      description: "El participante al que se lo lanzas.",
      required: true,
      autocomplete: true,
    },
  ],
  dm_permission: true,
  contexts: [...COMMAND_CONTEXTS],
  // Solo instalación en servidor: el comando lo contesta el bot y no se instala en
  // la cuenta de cada persona.
  integration_types: [0],
} as const;

/* -------------------------------------------------------------------------- */
/* El borrador y sus botones                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Vida del borrador, en minutos.
 *
 * Quince: el botón se pulsa en el momento y el lanzamiento es definitivo. Un
 * borrador viejo solo serviría para lanzar por sorpresa con un mensaje olvidado en
 * el privado. La caducidad se comprueba al pulsar, no solo con el índice.
 */
export const OBJECT_DRAFT_TTL_MINUTES = 15;

/** Prefijo del botón que confirma el lanzamiento. */
export const OBJECT_DRAFT_CONFIRM_PREFIX = "po:c:";

/** Prefijo del botón que lo cancela. */
export const OBJECT_DRAFT_CANCEL_PREFIX = "po:x:";

/** Lo que se puede hacer con un borrador desde sus botones. */
export type ObjectDraftAction = "confirm" | "cancel";

/** Token de un borrador: el UUID que genera el servicio. */
const TOKEN_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/** El `custom_id` de un botón del borrador. */
export function objectDraftCustomId(action: ObjectDraftAction, token: string): string {
  return `${
    action === "confirm" ? OBJECT_DRAFT_CONFIRM_PREFIX : OBJECT_DRAFT_CANCEL_PREFIX
  }${token}`;
}

/**
 * A qué botón del borrador se ha dado, o `null` si el `custom_id` no es nuestro.
 *
 * Un token con una forma rara se descarta aquí y no llega a la consulta: es la
 * misma frontera de confianza que el `custom_id` del privado de verificación.
 */
export function parseObjectDraftCustomId(
  customId: string,
): { action: ObjectDraftAction; token: string } | null {
  const action = customId.startsWith(OBJECT_DRAFT_CONFIRM_PREFIX)
    ? "confirm"
    : customId.startsWith(OBJECT_DRAFT_CANCEL_PREFIX)
      ? "cancel"
      : null;

  if (action === null) {
    return null;
  }

  const prefix =
    action === "confirm" ? OBJECT_DRAFT_CONFIRM_PREFIX : OBJECT_DRAFT_CANCEL_PREFIX;
  const token = customId.slice(prefix.length);

  return TOKEN_PATTERN.test(token) ? { action, token } : null;
}

/**
 * Lo que se concluye de la pulsación de un botón del borrador.
 *
 * | Resultado | Cuándo |
 * |---|---|
 * | `confirm` | El borrador es de quien pulsa, sigue vivo y no está resuelto |
 * | `cancel` | Lo mismo, para el botón de cancelar |
 * | `stale` | Ya se resolvió, ha caducado, no es de la cuenta que pulsa o el token no cuadra |
 *
 * Es una función **pura** y es la tabla que decide si se llega a lanzar: la
 * escritura condicional del servicio vuelve a comprobar lo mismo, porque entre esta
 * decisión y la reclamación puede colarse otra pulsación.
 */
export function resolveObjectDraftClick(input: {
  action: ObjectDraftAction;
  tokenMatches: boolean;
  senderMatches: boolean;
  resolvedAt: Date | null;
  expiresAt: Date;
  now: Date;
}): ObjectDraftAction | "stale" {
  if (!input.tokenMatches || !input.senderMatches) {
    return "stale";
  }

  if (input.resolvedAt !== null) {
    return "stale";
  }

  if (input.expiresAt.getTime() <= input.now.getTime()) {
    return "stale";
  }

  return input.action;
}

/* -------------------------------------------------------------------------- */
/* Autocompletado                                                              */
/* -------------------------------------------------------------------------- */

/** Tope de opciones de un autocompletado: el máximo que acepta Discord. */
export const AUTOCOMPLETE_MAX_CHOICES = 25;

/** Una opción del autocompletado, en la forma que espera Discord. */
export type ObjectCommandChoice = {
  /** Lo que se ve en el desplegable. Discord corta a 100 caracteres. */
  name: string;
  /** Lo que viaja al comando: el `awardId` o el `Player.id`. */
  value: string;
};

/** Un premio candidato a la opción `objeto`. */
export type AwardChoiceInput = {
  awardId: string;
  kind: ObjectKind;
  penaltyId: string;
  /** Día UTC del premio; desempata dos premios con el mismo tipo y desventaja. */
  day?: Date | null;
};

/** Un jugador candidato a la opción `objetivo`, con su puesto si lo tiene. */
export type TargetChoiceInput = {
  playerId: string;
  name: string;
  rank: number | null;
};

/** El tope de caracteres de un `name` de opción de Discord. */
const CHOICE_NAME_LIMIT = 100;

/** Sin acentos ni mayúsculas, para comparar el texto escrito con los rótulos. */
export function normalizeChoiceText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/** ¿El texto escrito aparece en alguno de los rótulos? Sin texto, siempre sí. */
function matchesQuery(query: string | null, labels: readonly string[]): boolean {
  if (query === null || query.trim() === "") {
    return true;
  }

  const buscado = normalizeChoiceText(query);

  return labels.some((label) => normalizeChoiceText(label).includes(buscado));
}

function clipChoiceName(value: string): string {
  return value.length <= CHOICE_NAME_LIMIT
    ? value
    : `${value.slice(0, CHOICE_NAME_LIMIT - 1)}…`;
}

/** El nombre del objeto y su desventaja en una línea: lo que se ve en el desplegable. */
function awardChoiceName(award: AwardChoiceInput): string {
  const definition = OBJECT_CATALOG[award.kind];
  const penalty = objectPenaltyText(award.kind, award.penaltyId);

  return clipChoiceName(penalty === null ? definition.name : `${definition.name} — ${penalty}`);
}

/**
 * Desempata dos premios que comparten tipo y desventaja: primero el día UTC del
 * premio (`AAAA-MM-DD`) y, si no lo hay o no basta, los primeros 8 caracteres del
 * id del premio. Así el rótulo es estable entre cargas y dice cuál se lanza.
 */
function awardChoiceDisambiguator(award: AwardChoiceInput, duplicatedDay: boolean): string {
  const day = award.day;
  const dayKey =
    day instanceof Date && !Number.isNaN(day.getTime())
      ? day.toISOString().slice(0, 10)
      : null;

  if (dayKey !== null && !duplicatedDay) {
    return dayKey;
  }

  return award.awardId.slice(0, 8);
}

/**
 * Las opciones de `objeto`: los premios que el portador puede lanzar.
 *
 * El servicio le pasa todos los premios **abiertos y no perdidos** del portador; aquí
 * se filtra por el texto escrito y se ordena por el catálogo (el orden de los tres
 * objetos), que es estable y no depende del plan de la consulta. Un participante
 * puede acumular varios premios lanzables y todos tienen que salir para poder
 * lanzarlos desde Discord; no hay tope de iconos que replicar. Solo se recorta al
 * máximo de opciones que acepta Discord (25). Si dos premios producen el mismo rótulo (mismo
 * tipo y desventaja), se añade el día UTC y, si coincide o falta, un prefijo estable
 * del id del premio.
 */
export function awardChoices(
  awards: readonly AwardChoiceInput[],
  query: string | null,
): ObjectCommandChoice[] {
  const bases = awards.map((award) => ({ award, base: awardChoiceName(award) }));
  const byBase = new Map<string, AwardChoiceInput[]>();

  for (const { award, base } of bases) {
    const group = byBase.get(base) ?? [];

    group.push(award);
    byBase.set(base, group);
  }

  const ordered = bases
    .map(({ award, base }) => {
      const group = byBase.get(base) ?? [];

      if (group.length <= 1) {
        return { award, name: base };
      }

      const dayKey =
        award.day instanceof Date && !Number.isNaN(award.day.getTime())
          ? award.day.toISOString().slice(0, 10)
          : null;
      const sameDayCount = group.filter((item) => {
        const itemKey =
          item.day instanceof Date && !Number.isNaN(item.day.getTime())
            ? item.day.toISOString().slice(0, 10)
            : null;

        return itemKey !== null && itemKey === dayKey;
      }).length;
      const label = `${base} · ${awardChoiceDisambiguator(award, sameDayCount > 1)}`;

      return { award, name: clipChoiceName(label) };
    })
    .filter(({ name }) => matchesQuery(query, [name]))
    .sort(
      (a, b) =>
        orderOfKind(a.award.kind) - orderOfKind(b.award.kind) ||
        compareIds(a.award.awardId, b.award.awardId),
    );

  return ordered
    .slice(0, AUTOCOMPLETE_MAX_CHOICES)
    .map(({ award, name }) => ({ name, value: award.awardId }));
}

/** El orden del catálogo de objetos, para que la lista no baile entre pasadas. */
function orderOfKind(kind: ObjectKind): number {
  return kind === "RELIQUIA" ? 0 : kind === "MONEDA" ? 1 : 2;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sufijo corto del autocompletado que explica por qué un objetivo está bloqueado. */
function targetBlockSuffix(reason: ObjectThrowBlockReason): string {
  switch (reason) {
    case "same-object-today":
      return "ya le lanzaste este objeto hoy";
    case "same-kind-active":
      return "ya tiene una desventaja activa de este tipo";
  }
}

/**
 * Las opciones de `objetivo`: los participantes a los que el lanzamiento pasaría las
 * reglas que ya existen, y los bloqueados **anotados** con el motivo.
 *
 * Se descarta el propio portador. Quien ya recibió **este** objeto hoy, quien ya
 * tiene una **desventaja activa** de este tipo (`sameKindBlocked()`, issue 318) sigue
 * apareciendo en el desplegable con un sufijo que explica el bloqueo; un objeto
 * ganado sin lanzar del mismo tipo no bloquea. Al elegirlo, el comando responde el motivo exacto sin crear
 * borrador. Es el mismo criterio que aplica `throwObject()` al confirmar.
 *
 * `blockers` puede ser `null` cuando todavía no se sabe qué objeto se va a lanzar
 * (la opción `objetivo` enfocada antes de elegir el objeto): entonces solo se
 * descarta al propio portador. La lista sigue sirviendo para escribir el nombre.
 *
 * El orden es el del desplegable del panel —puesto ascendente y, sin puesto, al
 * final— pero los disponibles van antes que los bloqueados para que un motivo no
 * empuje fuera del tope de 25 a quien sí puede recibir el objeto; dentro del empate,
 * por nombre y por id, para que la lista sea estable.
 */
export function targetChoices(input: {
  holderId: string;
  candidates: readonly TargetChoiceInput[];
  query: string | null;
  blockers: {
    kind: ObjectKind;
    throws: readonly ObjectThrowRecord[];
    applications: readonly KindApplication[];
    day: Date;
  } | null;
}): ObjectCommandChoice[] {
  const blockers = input.blockers;

  return input.candidates
    .filter((candidate) => candidate.playerId !== input.holderId)
    .map((candidate) => {
      const block =
        blockers === null
          ? null
          : diagnoseThrowBlock({
              kind: blockers.kind,
              throws: blockers.throws,
              applications: blockers.applications,
              toId: candidate.playerId,
              day: blockers.day,
            });

      return {
        candidate,
        blocked: block !== null,
        name: targetChoiceName(candidate, block?.reason ?? null),
      };
    })
    .filter(({ name }) => matchesQuery(input.query, [name]))
    .sort((a, b) => {
      if (a.blocked !== b.blocked) {
        return a.blocked ? 1 : -1;
      }

      return compareTargets(a.candidate, b.candidate);
    })
    .slice(0, AUTOCOMPLETE_MAX_CHOICES)
    .map(({ candidate, name }) => ({ name, value: candidate.playerId }));
}

/** «Nombre · #3» o «Nombre · sin clasificar», con el motivo si está bloqueado. */
function targetChoiceName(
  target: TargetChoiceInput,
  blockReason: ObjectThrowBlockReason | null,
): string {
  const base =
    target.rank === null ? `${target.name} · sin clasificar` : `${target.name} · #${target.rank}`;

  if (blockReason === null) {
    return clipChoiceName(base);
  }

  const suffix = ` — no puede: ${targetBlockSuffix(blockReason)}`;
  const maxBase = CHOICE_NAME_LIMIT - suffix.length;
  const clippedBase =
    base.length <= maxBase ? base : `${base.slice(0, Math.max(0, maxBase - 1))}…`;

  return `${clippedBase}${suffix}`;
}

/**
 * Motivo por el que el comando rechaza un lanzamiento antes de crear el borrador,
 * o `null` si puede seguir.
 *
 * Reúne las dos reglas que `throwObject()` volverá a comprobar al confirmar: el
 * bloqueo del receptor (`diagnoseThrowBlock()`, regla Y y desventaja activa del
 * mismo tipo) y el rechazo por devolución que duplicaría el tipo del lanzador
 * (`returnWouldDuplicateKind()`). El texto es el mismo que saldría al confirmar.
 */
export function commandThrowBlockText(input: {
  kind: ObjectKind;
  throws: readonly ObjectThrowRecord[];
  applications: readonly KindApplication[];
  toId: string;
  day: Date;
  targetName: string | null;
  throwerId: string;
  currentAwardActive: boolean;
}): string | null {
  const block = diagnoseThrowBlock({
    kind: input.kind,
    throws: input.throws,
    applications: input.applications,
    toId: input.toId,
    day: input.day,
    targetName: input.targetName,
  });

  if (block !== null) {
    return block.text;
  }

  if (
    returnWouldDuplicateKind(
      input.applications,
      input.kind,
      input.throwerId,
      input.currentAwardActive,
    )
  ) {
    return returnDuplicateKindText(input.kind);
  }

  return null;
}

/** Puesto ascendente, los sin puesto al final, y después nombre e id. */
function compareTargets(a: TargetChoiceInput, b: TargetChoiceInput): number {
  const rankA = a.rank ?? Number.MAX_SAFE_INTEGER;
  const rankB = b.rank ?? Number.MAX_SAFE_INTEGER;

  if (rankA !== rankB) {
    return rankA - rankB;
  }

  if (a.name !== b.name) {
    return a.name < b.name ? -1 : 1;
  }

  return compareIds(a.playerId, b.playerId);
}

/**
 * Qué privado se reenvía cuando el panel lo pide.
 *
 * Manda la última fila de `ObjectNotice` de ese portador: así el reenvío dice lo
 * mismo que el aviso original. Sin fila —un objeto anterior a esta funcionalidad— se
 * deduce del último lanzamiento: sin lanzamientos, el del premio (`HOLDER`); si se
 * devolvió, el del resultado al lanzador (`RESULT`); y si se aceptó, el del
 * lanzamiento recibido (`TARGET`). No se cruzan: cada tipo tiene un destinatario y un
 * momento, y esta es la única función que los elige.
 */
export function noticeKindToResend(input: {
  recorded: ObjectNoticeKind | null;
  lastThrow: { returned: boolean } | null;
}): ObjectNoticeKind {
  if (input.recorded !== null) {
    return input.recorded;
  }

  if (input.lastThrow === null) {
    return "HOLDER";
  }

  return input.lastThrow.returned ? "RESULT" : "TARGET";
}

/* -------------------------------------------------------------------------- */
/* Textos                                                                      */
/* -------------------------------------------------------------------------- */

/** La desventaja resuelta, o el id si el catálogo ya no la tiene. */
function penaltyLabel(kind: ObjectKind, penaltyId: string): string {
  return objectPenaltyText(kind, penaltyId) ?? penaltyId;
}

function objectLabel(kind: ObjectKind): string {
  return OBJECT_CATALOG[kind].name;
}

/** Texto efímero cuando quien usa el comando no es un participante con cuenta. */
export function unknownPlayerText(): string {
  return (
    "No encuentro tu cuenta de Discord entre los participantes del torneo. " +
    "Vincula tu cuenta desde la inscripción o habla con la organización."
  );
}

/** Texto efímero cuando el comando se usa con la edición ya terminada. */
export function editionEndedText(): string {
  return (
    "La edición ya ha terminado: no se pueden lanzar objetos. " +
    "Los objetos pendientes quedan como estaban."
  );
}

/** Texto efímero cuando la cuenta existe pero no es de un participante aprobado. */
export function notApprovedText(): string {
  return (
    "Tu cuenta de Discord no consta como participante aprobado en esta edición del torneo. " +
    "Si crees que es un error, habla con la organización."
  );
}

/** Texto efímero cuando el portador no tiene ningún objeto que lanzar. */
export function noLosableAwardsText(): string {
  return (
    "No tienes ningún objeto pendiente que puedas lanzar. " +
    "Los objetos se ganan con victorias del día y se anuncian en el canal de objetos; " +
    "un objeto devuelto en un lanzamiento anterior ya no se puede volver a lanzar."
  );
}

/** Texto efímero cuando falta la opción `objeto`. */
export function missingObjectText(): string {
  return (
    "Falta elegir el objeto. Usa la opción `objeto` y elige uno de los objetos pendientes que tienes " +
    "en tu poder. Si el comando no muestra la opción `objeto`, la organización tiene que registrarlo " +
    "de nuevo con `npm run discord:commands`."
  );
}

/** Texto efímero cuando falta la opción `objetivo`. */
export function missingTargetText(): string {
  return "Falta elegir el objetivo. Usa la opción `objetivo` y elige a un participante aprobado.";
}

/** Texto efímero cuando el `awardId` del autocompletado ya no vale. */
export function awardUnavailableText(): string {
  return "Ese objeto ya no está pendiente o no está en tus manos. Vuelve a ejecutar el comando.";
}

/** Texto efímero cuando el objetivo no es un participante aprobado o es el portador. */
export function targetUnavailableText(): string {
  return "Ese jugador no puede recibir el objeto: no está aprobado en el torneo o eres tú.";
}

/** Texto del borrador caducado, ya resuelto o pulsado desde otra cuenta. */
export function staleDraftText(): string {
  return (
    "Este lanzamiento ya no vale: ha caducado, ya se ha resuelto o no lo pediste desde esta cuenta. " +
    "Vuelve a usar `/lanzar-objeto`."
  );
}

/**
 * Los dos botones de la confirmación, en la forma que espera Discord.
 *
 * Estilos del mismo modo que el privado de verificación: confirmar en verde (3) y
 * cancelar en rojo (4). `allowed_mentions` va vacío para que un `@` en un nombre de
 * jugador no pinguee a nadie, igual que en los avisos del canal.
 */
export function draftConfirmationComponents(token: string): {
  type: 1;
  components: { type: 2; style: number; label: string; custom_id: string }[];
}[] {
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: "Confirmar lanzamiento",
          custom_id: objectDraftCustomId("confirm", token),
        },
        {
          type: 2,
          style: 4,
          label: "Cancelar",
          custom_id: objectDraftCustomId("cancel", token),
        },
      ],
    },
  ];
}

/** La respuesta del botón de cancelar. */
export function draftCancelledText(): string {
  return "Lanzamiento cancelado. No se ha lanzado nada y el objeto sigue en tus manos.";
}

/** Lo que necesita la confirmación que se enseña antes de lanzar. */
export type DraftTextInput = {
  kind: ObjectKind;
  penaltyId: string;
  fromName: string | null;
  toName: string;
  expiresInMinutes: number;
};

/**
 * El texto efímero con el que se pide confirmar el lanzamiento.
 *
 * Dice las tres cosas que importan antes de pulsar: qué objeto, a quién y que el
 * lanzamiento es **definitivo y puede devolverse**. No enseña la probabilidad: la
 * regla de producto es que no se conoce antes de elegir, solo en el resultado.
 */
export function draftConfirmationText(input: DraftTextInput): string {
  return [
    `Lanzamiento de «${objectLabel(input.kind)}» a **${input.toName}**.`,
    "",
    `Desventaja: ${penaltyLabel(input.kind, input.penaltyId)}`,
    "",
    `El lanzamiento es **definitivo** y puede devolverse: si no se devuelve, **${input.toName}** tiene que cumplir la desventaja; si se devuelve, la desventaja se queda contigo y el objeto se pierde.`,
    "",
    `Confirma con el botón de abajo. El borrador caduca en ${input.expiresInMinutes} minutos.`,
  ].join("\n");
}

/** Lo que necesita el texto del resultado de un lanzamiento. */
export type ThrowResultTextInput = {
  kind: ObjectKind;
  returned: boolean;
  fromName: string | null;
  toName: string;
};

/**
 * El texto con el que se edita el mensaje del borrador al resolverlo.
 *
 * Si se devuelve, el objeto **se pierde** y la desventaja se queda en el lanzador:
 * eso no puede quedar implícito. Si no, el aviso dice lo único que el lanzador
 * necesita saber: que el objetivo tiene que cumplir la desventaja.
 */
export function draftResultText(input: ThrowResultTextInput): string {
  const from = input.fromName ?? "el portador";

  if (input.returned) {
    return (
      `El lanzamiento de «${objectLabel(input.kind)}» se ha **devuelto**: la desventaja se queda con ${from} ` +
      "y el objeto se pierde. No se puede volver a lanzar."
    );
  }

  return `Has lanzado «${objectLabel(input.kind)}» a **${input.toName}**. **${input.toName}** tiene que cumplir la desventaja.`;
}

/**
 * El motivo por el que un lanzamiento no se ha podido hacer, ya redactado.
 *
 * Se edita el mensaje del borrador con este texto y se **dejan los botones**: el
 * borrador vuelve a quedar vivo, así que si lo que falló era pasajero se puede
 * reintentar sin volver a escribir el comando.
 */
export function draftFailureText(reason: string): string {
  return `No se ha lanzado nada: ${reason} El objeto sigue como estaba; puedes reintentarlo con los botones o volver a usar \`/lanzar-objeto\`.`;
}

/** El privado al portador cuando gana el objeto (también el que se reenvía). */
export type HolderNoticeTextInput = {
  kind: ObjectKind;
  penaltyId: string;
};

/**
 * «Has ganado el objeto»: qué objeto, qué desventaja y cómo lanzarlo.
 *
 * Añade lo que no es obvio y es lo que más se pregunta: ganar no aplica la desventaja;
 * mientras lo tenga sin lanzar sus partidas puntúan con normalidad, y la desventaja la
 * cumple quien lo recibe al lanzarlo con `/lanzar-objeto`. Si el lanzamiento se
 * devuelve, la cumple él y el objeto se pierde. No repite el comando completo de la
 * desventaja: eso está en la web.
 */
export function holderNoticeText(input: HolderNoticeTextInput): string {
  return [
    `Has ganado «${objectLabel(input.kind)}».`,
    "",
    `Desventaja: ${penaltyLabel(input.kind, input.penaltyId)}`,
    "",
    "Ganar el objeto no aplica la desventaja: mientras lo tengas sin lanzar, tus partidas puntúan con normalidad. La desventaja la cumple quien recibe el objeto cuando lo lanzas; se cumple sola con la primera partida posterior que la respete.",
    "",
    "Puedes lanzarlo a otro participante con `/lanzar-objeto` (también desde este privado). Si el lanzamiento se devuelve, la desventaja la cumples tú y el objeto se pierde.",
  ].join("\n");
}

/** El privado al objetivo cuando recibe un lanzamiento que no se devolvió. */
export type TargetNoticeTextInput = {
  kind: ObjectKind;
  penaltyId: string;
  fromName: string | null;
};

/**
 * «Te han lanzado el objeto»: qué es, de quién viene y qué implica.
 *
 * Dice explícitamente que la partida **ya en juego** no se ve afectada y que la
 * siguiente que empiece sí: es la duda que deja la regla de `heldSince` y la que
 * evita discusiones. Y recuerda que se puede volver a lanzar.
 */
export function targetNoticeText(input: TargetNoticeTextInput): string {
  const from = input.fromName ?? "otro participante";

  return [
    `**${from}** te ha lanzado «${objectLabel(input.kind)}».`,
    "",
    `Desventaja: ${penaltyLabel(input.kind, input.penaltyId)}`,
    "",
    "Tus victorias no suman los puntos de victoria hasta que la cumplas. La partida que ya tengas en juego no se ve afectada; la siguiente que empiece, sí.",
    "",
    "Puedes lanzarlo a otro participante con `/lanzar-objeto`.",
  ].join("\n");
}

/** El privado a quien lanzó, con el resultado (devuelto o aceptado). */
export type ResultNoticeTextInput = {
  kind: ObjectKind;
  returned: boolean;
  toName: string;
};

/**
 * El resultado al lanzador. Es su propio aviso y no el del objetivo: si se devolvió,
 * lo que tiene que saber es que el objeto se perdió y que la desventaja sigue con
 * él; si no, que el objetivo tiene que cumplir la desventaja.
 */
export function resultNoticeText(input: ResultNoticeTextInput): string {
  if (input.returned) {
    return [
      `Tu lanzamiento de «${objectLabel(input.kind)}» a **${input.toName}** se ha **devuelto**.`,
      "",
      "La desventaja se queda contigo y el objeto se pierde: no puedes volver a lanzarlo.",
    ].join("\n");
  }

  return [
    `Has lanzado «${objectLabel(input.kind)}» a **${input.toName}**.`,
    "",
    `**${input.toName}** tiene que cumplir la desventaja. Tus partidas puntúan con normalidad.`,
  ].join("\n");
}

/** El aviso de que un reenvío no ha podido salir, para el panel. */
export function noticeFailureText(status: "NO_ACCOUNT" | "FAILED", reason: string | null): string {
  if (status === "NO_ACCOUNT") {
    return `No se ha podido enviar el privado: ${reason ?? "no hay cuenta de Discord vinculada"}.`;
  }

  return `No se ha podido enviar el privado: ${reason ?? "Discord no aceptó el mensaje"}.`;
}
