import "server-only";

import { revalidatePath } from "next/cache";

import type { ObjectKind, PlayerStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { logDatabaseFailure } from "@/lib/db-errors";
import {
  OBJECT_DRAFT_TTL_MINUTES,
  OBJECT_OPTION,
  TARGET_OPTION,
  awardChoices,
  awardUnavailableText,
  commandThrowBlockText,
  draftCancelledText,
  draftConfirmationComponents,
  draftConfirmationText,
  draftFailureText,
  draftResultText,
  editionEndedText,
  missingObjectText,
  missingTargetText,
  noLosableAwardsText,
  notApprovedText,
  parseObjectDraftCustomId,
  resolveObjectDraftClick,
  staleDraftText,
  targetChoices,
  targetUnavailableText,
  unknownPlayerText,
  type ObjectCommandChoice,
} from "@/lib/discord/object-command";
import { createDiscordHttpClient } from "@/lib/discord/http";
import { sendResultNotice, sendTargetNotice } from "@/lib/discord/object-notices";
import { readDiscordRosterCache } from "@/lib/discord/roster-cache";
import {
  announceObjectThrow,
  formatReturnProbability,
} from "@/lib/object-announcements";
import {
  applyObjectBlocks,
  listObjectThrowTargetsForAdmin,
  readObjectThrowBlockers,
  throwObject,
  type ObjectThrowBlockers,
} from "@/lib/object-awards";
import { filterLosableAwardsByActiveKind } from "@/lib/objects";
import { invalidatePublicCache } from "@/lib/public";
import { editionEnded } from "@/lib/ranked-match";
import { readRuleset, recomputeScores } from "@/lib/scoring";

/**
 * El comando `/lanzar-objeto` y sus botones, con base de datos y red (issue 284).
 *
 * ## El reparto
 *
 * `object-command.ts` decide **qué** se dice y **cuándo** un botón vale;
 * `object-notices.ts` manda los privados; aquí se lee la base, se crea el borrador,
 * se lanza el objeto y se compone la respuesta de la interacción. El endpoint
 * (`src/app/api/discord/interactions/route.ts`) solo enruta y verifica la firma.
 *
 * ## El flujo de la confirmación, y su orden
 *
 * 1. Se **reclama** el borrador con un `updateMany` condicionado (`resolvedAt` a
 *    `null` y sin caducar). Dos pulsaciones simultáneas: una gana y la otra recibe el
 *    texto de "ya no vale".
 * 2. `throwObject()` — la misma función que el panel, con sus reglas.
 * 3. `applyObjectBlocks()`: marca la ventana **nueva** del portador. Tiene que ir
 *    **antes** del recálculo, o la tabla publicaría puntos de una partida que la
 *    desventaja ya excluye.
 * 4. `recomputeScores()`: la clasificación al día en la misma petición.
 * 5. Caché pública: se vacía la TTL de 30 s del isolate y se revalidan las rutas. El
 *    overlay no se toca: lee directo y sondea cada 30 s.
 * 6. Avisos: canal `#objetos`, privado del resultado al lanzador y —solo si **no** se
 *    devolvió— privado al objetivo.
 * 7. Se edita el mensaje original con el webhook de la interacción.
 *
 * ## Por qué el mensaje se edita después
 *
 * Discord da **tres segundos** para contestar y aquí hay un lanzamiento, dos
 * escrituras y un recálculo. La ruta contesta `type 6` (diferida) en el acto y el
 * resultado se escribe con `PATCH /webhooks/{app}/{token}/messages/@original`, que es
 * el webhook de la propia interacción y no necesita token del bot.
 *
 * ## Si el lanzamiento falla
 *
 * El borrador se **libera** (`resolvedAt` vuelve a `null`) y el mensaje dice el
 * motivo: una regla que no se cumple, el objeto perdido o el modo apagado. Así el
 * botón sigue sirviendo para reintentar cuando lo que falló era pasajero, y si no lo
 * era, el texto lo explica y el objeto queda como estaba.
 */

/** Prefijo de todo lo que registra este módulo. */
const LOG_PREFIX = "[discord-objects]";

/** Día en milisegundos, para el barrido de borradores viejos. */
const DAY_MS = 24 * 60 * 60 * 1000;

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : `Error desconocido: ${String(error)}`;
}

/* -------------------------------------------------------------------------- */
/* Quién es quien                                                              */
/* -------------------------------------------------------------------------- */

/** El participante que hay detrás de una cuenta de Discord. */
export type CommandPlayer = {
  id: string;
  name: string;
  profileId: number;
  status: PlayerStatus;
};

const COMMAND_PLAYER_SELECT = {
  id: true,
  name: true,
  profileId: true,
  status: true,
  discordUserId: true,
  discordUsername: true,
} as const;

/**
 * El participante de una cuenta de Discord: por `discordUserId` y, si la fila no lo
 * tiene, por el `@usuario` que el roster conoce para esa cuenta.
 *
 * El segundo camino no es un adorno: un alta de admin escribe el `@usuario` pero no
 * el id, y sin esto esa persona recibiría el privado del premio y no podría usar el
 * comando. Se acepta porque el roster es de Discord y la fila tiene ese `@usuario`
 * **único**; al resolverlo se escribe `discordUserId` (lo mismo que hace una
 * pulsación del privado de verificación), así que la próxima vez es una lectura.
 *
 * Un fallo de la base o del roster devuelve `null` y el comando contesta que no
 * encuentra la cuenta: no hay nada que adivinar.
 */
export async function readCommandPlayer(discordUserId: string): Promise<CommandPlayer | null> {
  let player: {
    id: string;
    name: string;
    profileId: number;
    status: PlayerStatus;
    discordUserId: string | null;
    discordUsername: string | null;
  } | null;

  try {
    player = await db.player.findUnique({
      where: { discordUserId },
      select: COMMAND_PLAYER_SELECT,
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/cuenta", error);

    return null;
  }

  if (player !== null) {
    return {
      id: player.id,
      name: player.name,
      profileId: player.profileId,
      status: player.status,
    };
  }

  let username: string | null = null;

  try {
    const cache = await readDiscordRosterCache();
    const member = cache?.members.find((item) => item.id === discordUserId);

    username = member === undefined ? null : member.username.trim().toLowerCase();
  } catch (error) {
    logDatabaseFailure("discord-objects/roster", error);

    return null;
  }

  if (username === null) {
    return null;
  }

  let byUsername: {
    id: string;
    name: string;
    profileId: number;
    status: PlayerStatus;
    discordUserId: string | null;
    discordUsername: string | null;
  } | null;

  try {
    byUsername = await db.player.findUnique({
      where: { discordUsername: username },
      select: COMMAND_PLAYER_SELECT,
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/usuario", error);

    return null;
  }

  if (byUsername === null) {
    return null;
  }

  // La cuenta queda vinculada: la persona acaba de usar el comando desde ella y el
  // roster es de Discord. Un fallo aquí no impide contestar.
  try {
    await db.player.updateMany({
      where: { id: byUsername.id, discordUserId: null },
      data: { discordUserId },
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/vinculo", error);
  }

  return {
    id: byUsername.id,
    name: byUsername.name,
    profileId: byUsername.profileId,
    status: byUsername.status,
  };
}

/* -------------------------------------------------------------------------- */
/* Autocompletado                                                              */
/* -------------------------------------------------------------------------- */

/** Un premio del portador que se puede lanzar. */
type LosableAward = {
  awardId: string;
  kind: ObjectKind;
  penaltyId: string;
  day: Date;
};

/**
 * Los premios que el portador puede lanzar: pendientes, suyos y **no perdidos**.
 *
 * Un objeto devuelto en un lanzamiento anterior ya no se puede relanzar
 * (`objectLost()`), así que no puede salir en el desplegable: ofrecerlo sería
 * prometer algo que la confirmación rechaza. Tampoco sale un objeto sin estrenar de
 * un tipo del que el portador ya tiene una desventaja activa (`throwObject()` lo
 * rechazaría por la regla de una desventaja activa por tipo, issue 318); la
 * desventaja activa cuenta aunque su objeto se haya perdido.
 */
async function readLosableAwards(holderId: string): Promise<LosableAward[]> {
  const rows = await db.objectAward.findMany({
    where: { holderId, exitedAt: null },
    orderBy: { day: "desc" },
    select: {
      id: true,
      kind: true,
      penaltyId: true,
      day: true,
      heldSince: true,
      throws: { where: { returned: true }, select: { id: true }, take: 1 },
    },
  });

  return filterLosableAwardsByActiveKind(rows)
    .filter((row) => row.throws.length === 0)
    .map((row) => ({
      awardId: row.id,
      kind: row.kind,
      penaltyId: row.penaltyId,
      day: row.day,
    }));
}

/**
 * Las opciones del autocompletado de una de las dos opciones del comando.
 *
 * **Nunca lanza**: un fallo se queda en el log y devuelve la lista vacía, que es lo
 * que Discord necesita para no romper el desplegable. El filtro por texto y el tope de
 * 25 opciones los aplica `object-command.ts`.
 */
export async function handleObjectAutocomplete(input: {
  userId: string | null;
  focused: string | null;
  value: string | null;
  options: Record<string, string>;
}): Promise<ObjectCommandChoice[]> {
  if (input.userId === null || (input.focused !== OBJECT_OPTION && input.focused !== TARGET_OPTION)) {
    return [];
  }

  try {
    const ruleset = await readRuleset();

    if (editionEnded(ruleset.window, new Date())) {
      return [];
    }

    const player = await readCommandPlayer(input.userId);

    if (player === null || player.status !== "APPROVED") {
      return [];
    }

    return input.focused === OBJECT_OPTION
      ? awardChoices(await readLosableAwards(player.id), input.value)
      : await readTargetChoices(player, input.options[OBJECT_OPTION] ?? "", input.value);
  } catch (error) {
    logDatabaseFailure("discord-objects/autocompletado", error);

    return [];
  }
}

/**
 * Las opciones de `objetivo`.
 *
 * Los bloqueos se calculan con el premio que ya está elegido en la opción `objeto`
 * (`readObjectThrowBlockers()`), y `targetChoices()` anota a los bloqueados con el
 * motivo para que el desplegable explique por qué no pueden recibirlo. Si el objeto
 * todavía no viaja en la petición —o no es del portador— se lista sin bloqueos: la
 * confirmación los vuelve a comprobar de todas formas.
 */
async function readTargetChoices(
  player: CommandPlayer,
  awardId: string,
  query: string | null,
): Promise<ObjectCommandChoice[]> {
  const now = new Date();
  const [targets, award] = await Promise.all([
    listObjectThrowTargetsForAdmin(),
    awardId === ""
      ? Promise.resolve(null)
      : db.objectAward.findUnique({
          where: { id: awardId },
          select: { id: true, kind: true, holderId: true },
        }),
  ]);

  const blockers =
    award === null || award.holderId !== player.id
      ? null
      : await readObjectThrowBlockers(db, { id: award.id, kind: award.kind }, now).then(
          ({ throws, applications }) => ({
            kind: award.kind,
            throws,
            applications,
            day: now,
          }),
        );

  return targetChoices({
    holderId: player.id,
    candidates: targets.map((target) => ({
      playerId: target.playerId,
      name: target.name,
      rank: target.rank,
    })),
    query,
    blockers,
  });
}

/* -------------------------------------------------------------------------- */
/* El comando                                                                  */
/* -------------------------------------------------------------------------- */

/** Lo que se contesta a `/lanzar-objeto`: un texto y, si toca, sus botones. */
export type ObjectCommandReply = {
  text: string;
  /** `undefined` = respuesta efímera sin componentes. */
  components?: readonly unknown[];
};

/**
 * Crea el borrador y devuelve la confirmación.
 *
 * No valida las reglas del lanzamiento (las valida `throwObject()` al confirmar) pero
 * sí lo que hace inútil el borrador: que el objeto no sea suyo o ya no esté
 * pendiente, y que el objetivo no sea un participante aprobado.
 */
export async function handleObjectCommand(input: {
  userId: string | null;
  options: Record<string, string>;
}): Promise<ObjectCommandReply> {
  if (input.userId === null) {
    return { text: unknownPlayerText() };
  }

  const now = new Date();

  try {
    const ruleset = await readRuleset();

    if (editionEnded(ruleset.window, now)) {
      return { text: editionEndedText() };
    }
  } catch (error) {
    logDatabaseFailure("discord-objects/edicion", error);

    return { text: "No se ha podido comprobar la edición. Inténtalo de nuevo en unos minutos." };
  }

  const awardId = input.options[OBJECT_OPTION] ?? "";
  const toId = input.options[TARGET_OPTION] ?? "";

  if (awardId === "") {
    return { text: missingObjectText() };
  }

  if (toId === "") {
    return { text: missingTargetText() };
  }

  let player: CommandPlayer | null;

  try {
    player = await readCommandPlayer(input.userId);
  } catch (error) {
    logDatabaseFailure("discord-objects/comando", error);

    return { text: unknownPlayerText() };
  }

  if (player === null) {
    return { text: unknownPlayerText() };
  }

  if (player.status !== "APPROVED") {
    return { text: notApprovedText() };
  }

  // "No tienes ningún objeto pendiente" es una respuesta propia y no un error de
  // validación: es la situación normal de casi todo el mundo.
  try {
    if ((await readLosableAwards(player.id)).length === 0) {
      return { text: noLosableAwardsText() };
    }
  } catch (error) {
    logDatabaseFailure("discord-objects/comando-premios", error);

    return { text: awardUnavailableText() };
  }

  let award: {
    id: string;
    kind: ObjectKind;
    penaltyId: string;
    holderId: string | null;
    heldSince: Date | null;
    exitedAt: Date | null;
    throws: { id: string }[];
  } | null;

  try {
    award = await db.objectAward.findUnique({
      where: { id: awardId },
      select: {
        id: true,
        kind: true,
        penaltyId: true,
        holderId: true,
        heldSince: true,
        exitedAt: true,
        throws: { where: { returned: true }, select: { id: true }, take: 1 },
      },
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/comando-premio", error);

    return { text: awardUnavailableText() };
  }

  if (
    award === null ||
    award.holderId !== player.id ||
    award.exitedAt !== null ||
    award.throws.length > 0
  ) {
    return { text: awardUnavailableText() };
  }

  let target: { id: string; name: string; status: PlayerStatus } | null;

  try {
    target = await db.player.findUnique({
      where: { id: toId },
      select: { id: true, name: true, status: true },
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/comando-objetivo", error);

    return { text: targetUnavailableText() };
  }

  if (target === null || target.status !== "APPROVED" || target.id === player.id) {
    return { text: targetUnavailableText() };
  }

  // Los bloqueos del receptor se comprueban antes de crear el borrador: si no puede
  // recibir el objeto, el usuario se entera en el acto con el motivo exacto en vez
  // de tener que pulsar confirmar para chocar con el error de `throwObject()`.
  let blockers: ObjectThrowBlockers;

  try {
    blockers = await readObjectThrowBlockers(db, { id: award.id, kind: award.kind }, now);
  } catch (error) {
    logDatabaseFailure("discord-objects/comando-bloqueos", error);

    return { text: "No se ha podido comprobar el lanzamiento. Inténtalo de nuevo en unos minutos." };
  }

  const rejection = commandThrowBlockText({
    kind: award.kind,
    throws: blockers.throws,
    applications: blockers.applications,
    toId: target.id,
    day: now,
    targetName: target.name,
    throwerId: player.id,
    currentAwardActive: award.heldSince !== null,
  });

  if (rejection !== null) {
    return { text: rejection };
  }

  const token = crypto.randomUUID();

  try {
    await db.objectDraft.create({
      data: {
        token,
        awardId: award.id,
        fromId: player.id,
        toId: target.id,
        discordUserId: input.userId,
        expiresAt: new Date(now.getTime() + OBJECT_DRAFT_TTL_MINUTES * 60_000),
      },
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/borrador", error);

    return { text: "No se ha podido preparar el lanzamiento. Inténtalo de nuevo en unos minutos." };
  }

  await pruneDrafts(now);

  return {
    text: draftConfirmationText({
      kind: award.kind,
      penaltyId: award.penaltyId,
      fromName: player.name,
      toName: target.name,
      expiresInMinutes: OBJECT_DRAFT_TTL_MINUTES,
    }),
    components: draftConfirmationComponents(token),
  };
}

/**
 * Barre los borradores caducados hace más de un día.
 *
 * No es limpieza cosmética: sin ella la tabla crece con cada confirmación y cada
 * comando abandonado. Va después de crear el suyo y **nunca lanza**: perder el
 * barrido no pierde nada.
 */
async function pruneDrafts(now: Date): Promise<void> {
  try {
    await db.objectDraft.deleteMany({
      where: { expiresAt: { lt: new Date(now.getTime() - DAY_MS) } },
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/barrido", error);
  }
}

/* -------------------------------------------------------------------------- */
/* Los botones                                                                 */
/* -------------------------------------------------------------------------- */

/** Lo que devuelve una pulsación de botón del borrador. */
export type ObjectDraftClickResult =
  | { kind: "immediate"; text: string }
  | {
      kind: "confirm";
      /** Trabajo que se ejecuta **después** de contestar `type 6`. Nunca lanza. */
      run: () => Promise<void>;
    };

/**
 * Resuelve el botón de cancelar o prepara el lanzamiento del de confirmar.
 *
 * La decisión es pura (`resolveObjectDraftClick()`) y la reclamación es una escritura
 * condicional: entre las dos puede colarse otra pulsación, y lo que no puede pasar es
 * que se lance dos veces. La reclamación va **antes** de `throwObject()`.
 */
export async function handleObjectDraftClick(input: {
  customId: string;
  userId: string | null;
  applicationId: string | null;
  interactionToken: string | null;
  now?: Date;
}): Promise<ObjectDraftClickResult> {
  const parsed = parseObjectDraftCustomId(input.customId);

  if (parsed === null || input.userId === null) {
    return { kind: "immediate", text: staleDraftText() };
  }

  const now = input.now ?? new Date();

  let draft: {
    id: string;
    awardId: string;
    fromId: string;
    toId: string;
    discordUserId: string;
    expiresAt: Date;
    resolvedAt: Date | null;
  } | null;

  try {
    draft = await db.objectDraft.findUnique({
      where: { token: parsed.token },
      select: {
        id: true,
        awardId: true,
        fromId: true,
        toId: true,
        discordUserId: true,
        expiresAt: true,
        resolvedAt: true,
      },
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/borrador-leer", error);

    return { kind: "immediate", text: staleDraftText() };
  }

  const decision = resolveObjectDraftClick({
    action: parsed.action,
    tokenMatches: draft !== null,
    senderMatches: draft !== null && draft.discordUserId === input.userId,
    resolvedAt: draft === null ? null : draft.resolvedAt,
    expiresAt: draft === null ? new Date(0) : draft.expiresAt,
    now,
  });

  if (decision === "stale" || draft === null) {
    return { kind: "immediate", text: staleDraftText() };
  }

  // La reclamación: el primero que llega resuelve el borrador; el segundo ya no
  // encuentra nada que actualizar y recibe el texto de "ya no vale".
  try {
    const reclamado = await db.objectDraft.updateMany({
      where: { id: draft.id, resolvedAt: null, expiresAt: { gt: now } },
      data: { resolvedAt: now },
    });

    if (reclamado.count === 0) {
      return { kind: "immediate", text: staleDraftText() };
    }
  } catch (error) {
    logDatabaseFailure("discord-objects/borrador-reclamar", error);

    return { kind: "immediate", text: staleDraftText() };
  }

  if (decision === "cancel") {
    return { kind: "immediate", text: draftCancelledText() };
  }

  const context = await readConfirmationContext(draft);

  if (context === null) {
    // El premio o los jugadores ya no existen: se libera el borrador para que no
    // quede una fila resuelta sin mensaje y se contesta el texto de siempre.
    await releaseDraft(draft.id);

    return { kind: "immediate", text: awardUnavailableText() };
  }

  return {
    kind: "confirm",
    run: () =>
      confirmThrow({
        draft: { ...draft, token: parsed.token },
        context,
        applicationId: input.applicationId,
        interactionToken: input.interactionToken,
      }),
  };
}

/** Los datos que necesita el mensaje: el tipo de objeto y los dos nombres. */
type ConfirmationContext = {
  kind: ObjectKind;
  fromName: string | null;
  toName: string;
};

async function readConfirmationContext(draft: {
  awardId: string;
  fromId: string;
  toId: string;
}): Promise<ConfirmationContext | null> {
  try {
    const [award, from, to] = await Promise.all([
      db.objectAward.findUnique({ where: { id: draft.awardId }, select: { kind: true } }),
      db.player.findUnique({ where: { id: draft.fromId }, select: { name: true } }),
      db.player.findUnique({ where: { id: draft.toId }, select: { name: true } }),
    ]);

    if (award === null || to === null) {
      return null;
    }

    return { kind: award.kind, fromName: from?.name ?? null, toName: to.name };
  } catch (error) {
    logDatabaseFailure("discord-objects/contexto", error);

    return null;
  }
}

/** Devuelve el borrador a "vivo" para poder reintentar la confirmación. */
async function releaseDraft(draftId: string): Promise<void> {
  try {
    await db.objectDraft.update({ where: { id: draftId }, data: { resolvedAt: null } });
  } catch (error) {
    logDatabaseFailure("discord-objects/borrador-liberar", error);
  }
}

/**
 * El trabajo de la confirmación: lanza, bloquea, recalcula, avisa y edita el mensaje.
 *
 * **Nunca lanza**: cualquier fallo se cuenta en el mensaje editado. Es lo que corre
 * dentro de `waitUntil` después de contestar a Discord, así que una excepción aquí no
 * tendría a quién llegar.
 */
async function confirmThrow(input: {
  draft: { id: string; awardId: string; fromId: string; toId: string; token: string };
  context: ConfirmationContext;
  applicationId: string | null;
  interactionToken: string | null;
}): Promise<void> {
  let text: string;
  let failed = false;

  try {
    const result = await throwObject({
      awardId: input.draft.awardId,
      toId: input.draft.toId,
    });

    // El orden es el del contrato: primero se marca la ventana del portador nuevo y
    // solo después se recalcula, o la clasificación contaría partidas que la
    // desventaja ya excluye.
    try {
      await applyObjectBlocks();
    } catch (error) {
      logDatabaseFailure("discord-objects/bloqueo", error);
    }

    try {
      await recomputeScores();
    } catch (error) {
      logDatabaseFailure("discord-objects/recalculo", error);
    }

    refreshPublicViews();

    await announceObjectThrow({
      awardId: input.draft.awardId,
      returned: result.returned,
      probability: result.probability,
    });

    await sendResultNotice({
      awardId: input.draft.awardId,
      fromId: input.draft.fromId,
      toId: input.draft.toId,
      returned: result.returned,
    });

    if (!result.returned) {
      await sendTargetNotice({
        awardId: input.draft.awardId,
        fromName: input.context.fromName,
      });
    }

    console.info(
      `${LOG_PREFIX} Lanzamiento por comando de ${input.context.fromName ?? input.draft.fromId} a ` +
        `${input.context.toName}: ${result.returned ? "devuelto" : "aceptado"} ` +
        `(probabilidad aplicada: ${formatReturnProbability(result.probability)}).`,
    );

    text = draftResultText({
      kind: input.context.kind,
      returned: result.returned,
      fromName: input.context.fromName,
      toName: input.context.toName,
    });
  } catch (error) {
    // Lo que falló es una regla (objetivo no válido, objeto perdido, modo apagado) o
    // la base. El objeto sigue como estaba y el borrador vuelve a estar vivo para
    // poder reintentar.
    await releaseDraft(input.draft.id);
    failed = true;
    text = draftFailureText(toErrorMessage(error));

    console.warn(`${LOG_PREFIX} Lanzamiento por comando rechazado: ${toErrorMessage(error)}`);
  }

  // En el fallo se **dejan** los botones: el borrador vuelve a estar vivo y se puede
  // reintentar sin escribir el comando otra vez. En el éxito se quitan, porque un
  // botón que ya lanzó no puede volver a pulsarse.
  await editInteractionMessage(
    input.applicationId,
    input.interactionToken,
    text,
    failed ? draftConfirmationComponents(input.draft.token) : [],
  );
}

/* -------------------------------------------------------------------------- */
/* Frescura y mensaje diferido                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Invalida la copia pública de la clasificación.
 *
 * Dos capas: la TTL de 30 s del isolate (`invalidatePublicCache()`) y la caché de
 * rutas de Next. La segunda va en `try`/`catch` porque no es imprescindible —las
 * páginas públicas son dinámicas— y no puede tumbar un lanzamiento ya escrito. El
 * overlay no aparece aquí: lee directo en cada sondeo.
 */
function refreshPublicViews(): void {
  invalidatePublicCache();

  try {
    revalidatePath("/admin/objetos");
    revalidatePath("/");
    revalidatePath("/(public)", "layout");
  } catch (error) {
    console.warn(`${LOG_PREFIX} No se ha podido revalidar la web pública: ${toErrorMessage(error)}`);
  }
}

/**
 * Edita el mensaje original de la interacción con el webhook de la propia
 * interacción.
 *
 * `PATCH /webhooks/{application_id}/{token}/messages/@original` no necesita el token
 * del bot: el de la interacción es la credencial. Sin `applicationId` o sin token no
 * se puede editar y solo queda el log.
 */
async function editInteractionMessage(
  applicationId: string | null,
  interactionToken: string | null,
  content: string,
  components: readonly unknown[] = [],
): Promise<void> {
  if (applicationId === null || interactionToken === null) {
    console.warn(`${LOG_PREFIX} Sin datos del webhook de la interacción: no se puede editar el mensaje.`);

    return;
  }

  try {
    await createDiscordHttpClient().request(
      "PATCH",
      `/webhooks/${applicationId}/${interactionToken}/messages/@original`,
      { json: { content, components } },
    );
  } catch (error) {
    console.warn(`${LOG_PREFIX} No se ha podido editar el mensaje del lanzamiento: ${toErrorMessage(error)}`);
  }
}
