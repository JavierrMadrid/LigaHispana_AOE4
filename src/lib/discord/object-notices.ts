import "server-only";

import type { ObjectNoticeKind, ObjectNoticeStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { logDatabaseFailure } from "@/lib/db-errors";
import { resolveDiscordAccount, postDirectMessage } from "@/lib/discord/dm";
import { getDiscordConfig } from "@/lib/discord/env";
import { createDiscordHttpClient } from "@/lib/discord/http";
import {
  holderNoticeText,
  noticeFailureText,
  noticeKindToResend,
  resultNoticeText,
  targetNoticeText,
  type ResultNoticeTextInput,
  type TargetNoticeTextInput,
} from "@/lib/discord/object-command";
import type { ObjectKind } from "@/generated/prisma/enums";

/**
 * Los **privados de los objetos** (issue 284): el premio, el lanzamiento recibido y
 * el resultado del lanzamiento.
 *
 * ## Qué guarda y dónde
 *
 * Cada intento deja una fila en `ObjectNotice` con su estado (`SENT`, `FAILED`,
 * `NO_ACCOUNT`), la cuenta resuelta, el `messageId` y el motivo. Es lo que el panel
 * enseña y lo que permite **reenviar** sin adivinar qué pasó. Una fila por
 * `(objeto, jugador, tipo)`: se guarda el último intento, no el histórico, porque lo
 * que hace falta para decidir no crece con el tiempo.
 *
 * ## Tolerante por definición
 *
 * Nada de esto puede tumbar una pasada del worker ni una acción del panel: un fallo
 * de Discord se queda en el estado de la fila y en el log con su prefijo. Sin token
 * de bot no se manda nada y se apunta `FAILED` con el motivo, que es un dato del
 * panel y no un error del torneo.
 *
 * ## Lo que nunca se guarda ni se loguea
 *
 * El texto del mensaje no se guarda (lleva el nombre del jugador y la desventaja, y
 * se puede volver a componer) y el token del borrador no aparece aquí: este módulo
 * no lo conoce.
 */

/** Prefijo de todo lo que registra este módulo. */
const LOG_PREFIX = "[discord-objects]";

/** Tope del motivo guardado: va a una columna que se pinta en una línea. */
const REASON_LIMIT = 200;

function describe(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  return message.length <= REASON_LIMIT ? message : `${message.slice(0, REASON_LIMIT - 1)}…`;
}

/** El resultado de un intento de envío, ya resuelto. */
export type ObjectNoticeResult = {
  status: ObjectNoticeStatus;
  discordUserId: string | null;
  messageId: string | null;
  reason: string | null;
};

/**
 * Guarda el intento en `ObjectNotice`.
 *
 * `upsert` por la clave única `(awardId, playerId, kind)`: reenviar **actualiza** la
 * fila en vez de acumular una por intento. Un fallo al guardar no cambia el
 * resultado del envío: el mensaje ya está (o no) en Discord, y el panel puede
 * reenviar igualmente.
 */
async function recordNotice(input: {
  awardId: string;
  playerId: string;
  kind: ObjectNoticeKind;
  result: ObjectNoticeResult;
  now: Date;
}): Promise<void> {
  const data = {
    status: input.result.status,
    discordUserId: input.result.discordUserId,
    messageId: input.result.messageId,
    reason: input.result.reason,
    attemptedAt: input.now,
  };

  try {
    await db.objectNotice.upsert({
      where: {
        awardId_playerId_kind: {
          awardId: input.awardId,
          playerId: input.playerId,
          kind: input.kind,
        },
      },
      create: { awardId: input.awardId, playerId: input.playerId, kind: input.kind, ...data },
      update: data,
    });
  } catch (error) {
    logDatabaseFailure("discord-objects/aviso", error);
  }
}

/** Un jugador al que mandar un privado, tal y como lo necesita `dm.ts`. */
type NoticeRecipient = {
  id: string;
  name: string;
  discordUserId: string | null;
  discordUsername: string | null;
};

/**
 * Manda el privado y guarda el intento. **Nunca lanza.**
 *
 * El orden es el de la verificación del alta: resolver la cuenta, abrir el canal y
 * publicar. Si no hay cuenta se apunta `NO_ACCOUNT` (reenviar no sirve hasta
 * vincularla) y si el envío falla, `FAILED` (se puede reintentar).
 */
async function deliverNotice(input: {
  awardId: string;
  recipient: NoticeRecipient;
  kind: ObjectNoticeKind;
  content: string;
  now: Date;
}): Promise<ObjectNoticeResult> {
  const config = getDiscordConfig();

  if (config.botToken === null) {
    const result: ObjectNoticeResult = {
      status: "FAILED",
      discordUserId: null,
      messageId: null,
      reason: "el bot de Discord no está configurado",
    };

    await recordNotice({
      awardId: input.awardId,
      playerId: input.recipient.id,
      kind: input.kind,
      result,
      now: input.now,
    });

    return result;
  }

  const account = await resolveDiscordAccount(input.recipient, LOG_PREFIX);

  if (account === null) {
    const result: ObjectNoticeResult = {
      status: "NO_ACCOUNT",
      discordUserId: null,
      messageId: null,
      reason:
        input.recipient.discordUsername === null
          ? "no tiene cuenta de Discord vinculada"
          : `no se ha encontrado @${input.recipient.discordUsername} en el servidor`,
    };

    await recordNotice({
      awardId: input.awardId,
      playerId: input.recipient.id,
      kind: input.kind,
      result,
      now: input.now,
    });

    return result;
  }

  try {
    const messageId = await postDirectMessage(
      createDiscordHttpClient(config),
      config.botToken,
      account,
      { content: input.content, allowed_mentions: { parse: [] } },
    );
    const result: ObjectNoticeResult = {
      status: "SENT",
      discordUserId: account,
      messageId,
      reason: null,
    };

    await recordNotice({
      awardId: input.awardId,
      playerId: input.recipient.id,
      kind: input.kind,
      result,
      now: input.now,
    });

    return result;
  } catch (error) {
    const result: ObjectNoticeResult = {
      status: "FAILED",
      discordUserId: account,
      messageId: null,
      reason: describe(error),
    };

    await recordNotice({
      awardId: input.awardId,
      playerId: input.recipient.id,
      kind: input.kind,
      result,
      now: input.now,
    });
    console.warn(
      `${LOG_PREFIX} No se ha podido mandar el privado de ${input.kind} del objeto ${input.awardId} a ${input.recipient.name}: ${result.reason}`,
    );

    return result;
  }
}

/** Los campos de un jugador que necesitan los privados. */
const RECIPIENT_SELECT = {
  id: true,
  name: true,
  discordUserId: true,
  discordUsername: true,
} as const;

/**
 * El privado del **premio** al portador. Lo llama el worker al crear la fila y el
 * panel al reenviar.
 */
export async function sendHolderNotice(
  awardId: string,
  now: Date = new Date(),
): Promise<ObjectNoticeResult> {
  const award = await db.objectAward.findUnique({
    where: { id: awardId },
    select: { id: true, kind: true, penaltyId: true, holderId: true },
  });

  if (award === null || award.holderId === null) {
    return { status: "FAILED", discordUserId: null, messageId: null, reason: "el objeto no tiene portador" };
  }

  const recipient = await db.player.findUnique({
    where: { id: award.holderId },
    select: RECIPIENT_SELECT,
  });

  if (recipient === null) {
    return {
      status: "NO_ACCOUNT",
      discordUserId: null,
      messageId: null,
      reason: "el portador ya no existe",
    };
  }

  const content = holderNoticeText({ kind: award.kind, penaltyId: award.penaltyId });

  return deliverNotice({ awardId, recipient, kind: "HOLDER", content, now });
}

/**
 * El privado al **nuevo portador** de un lanzamiento aceptado.
 *
 * No se manda cuando el lanzamiento se devuelve: en ese caso el objeto no llega a
 * nadie y el aviso del resultado va al lanzador.
 */
export async function sendTargetNotice(
  input: { awardId: string; fromName: string | null },
  now: Date = new Date(),
): Promise<ObjectNoticeResult> {
  const award = await db.objectAward.findUnique({
    where: { id: input.awardId },
    select: { id: true, kind: true, penaltyId: true, holderId: true },
  });

  if (award === null || award.holderId === null) {
    return { status: "FAILED", discordUserId: null, messageId: null, reason: "el objeto no tiene portador" };
  }

  const recipient = await db.player.findUnique({
    where: { id: award.holderId },
    select: RECIPIENT_SELECT,
  });

  if (recipient === null) {
    return {
      status: "NO_ACCOUNT",
      discordUserId: null,
      messageId: null,
      reason: "el portador ya no existe",
    };
  }

  const content = targetNoticeText({
    kind: award.kind,
    penaltyId: award.penaltyId,
    fromName: input.fromName,
  } satisfies TargetNoticeTextInput);

  return deliverNotice({ awardId: input.awardId, recipient, kind: "TARGET", content, now });
}

/** El privado del **resultado** a quien lanzó, se devuelva o no. */
export async function sendResultNotice(
  input: { awardId: string; fromId: string; toId: string; returned: boolean },
  now: Date = new Date(),
): Promise<ObjectNoticeResult> {
  const [award, recipient, to] = await Promise.all([
    db.objectAward.findUnique({
      where: { id: input.awardId },
      select: { id: true, kind: true },
    }),
    db.player.findUnique({ where: { id: input.fromId }, select: RECIPIENT_SELECT }),
    db.player.findUnique({ where: { id: input.toId }, select: { name: true } }),
  ]);

  if (award === null || recipient === null) {
    return {
      status: recipient === null ? "NO_ACCOUNT" : "FAILED",
      discordUserId: null,
      messageId: null,
      reason: "el lanzador ya no existe",
    };
  }

  const content = resultNoticeText({
    kind: award.kind,
    returned: input.returned,
    toName: to?.name ?? "el jugador de destino",
  } satisfies ResultNoticeTextInput);

  return deliverNotice({ awardId: input.awardId, recipient, kind: "RESULT", content, now });
}

/** Un premio recién creado, lo justo para avisar a su portador. */
export type NewObjectAwardNotice = {
  id: string;
  kind: ObjectKind;
  penaltyId: string;
};

/**
 * Los privados de los premios que acaba de crear el worker.
 *
 * Va **después** del aviso al canal `#objetos`, como dice el reparto de la issue: el
 * canal es la fuente pública y el privado es el recordatorio para quien porta. Un
 * premio sin portador se salta; cada envío falla por su cuenta y el resto sigue.
 * **Nunca lanza**: el worker la llama dentro de su `try`/`catch` y con un fallo no se
 * pierde nada que no esté ya escrito en `ObjectNotice`.
 */
export async function notifyNewObjectHolders(
  awards: readonly NewObjectAwardNotice[],
  now: Date = new Date(),
): Promise<number> {
  let sent = 0;

  for (const award of awards) {
    try {
      const result = await sendHolderNotice(award.id, now);

      if (result.status === "SENT") {
        sent += 1;
      }
    } catch (error) {
      console.warn(
        `${LOG_PREFIX} No se ha podido avisar del premio ${award.id} (${award.kind}): ${describe(error)}`,
      );
    }
  }

  return sent;
}

/** Lo que se contesta al panel cuando se reenvía un privado. */
export type ObjectNoticeResendResult = { ok: true } | { ok: false; message: string };

/**
 * Reenvía el último privado del portador actual, para el respaldo del panel.
 *
 * El tipo sale de la última fila de `ObjectNotice` de ese portador: si el objeto le
 * llegó de un lanzamiento, es el aviso del lanzamiento; si lo ganó, el del premio; y
 * si el lanzamiento se devolvió, el del resultado. Sin fila previa —un objeto
 * anterior a esta funcionalidad— se manda el del premio.
 *
 * No se manda a nadie sin comprobar que el objeto sigue pendiente: reenviar el
 * privado de un objeto cumplido contaría una desventaja que ya no existe.
 */
export async function resendObjectNotice(
  awardId: string,
  now: Date = new Date(),
): Promise<ObjectNoticeResendResult> {
  const award = await db.objectAward.findUnique({
    where: { id: awardId },
    select: { id: true, kind: true, penaltyId: true, holderId: true, exitedAt: true },
  });

  if (award === null) {
    return { ok: false, message: "El objeto no existe." };
  }

  if (award.holderId === null || award.exitedAt !== null) {
    return { ok: false, message: "El objeto ya no está pendiente en ningún portador." };
  }

  const [notice, lastThrow] = await Promise.all([
    db.objectNotice.findFirst({
      where: { awardId, playerId: award.holderId },
      orderBy: { attemptedAt: "desc" },
      select: { kind: true },
    }),
    db.objectThrow.findFirst({
      where: { awardId },
      orderBy: [{ at: "desc" }, { id: "desc" }],
      select: { fromId: true, toId: true, returned: true },
    }),
  ]);

  const kind: ObjectNoticeKind = noticeKindToResend({
    recorded: notice?.kind ?? null,
    lastThrow,
  });

  let result: ObjectNoticeResult;

  try {
    if (kind === "TARGET" && lastThrow !== null && !lastThrow.returned) {
      const from = await db.player.findUnique({
        where: { id: lastThrow.fromId },
        select: { name: true },
      });

      result = await sendTargetNotice({ awardId, fromName: from?.name ?? null }, now);
    } else if (kind === "RESULT" && lastThrow !== null) {
      result = await sendResultNotice(
        { awardId, fromId: lastThrow.fromId, toId: lastThrow.toId, returned: lastThrow.returned },
        now,
      );
    } else {
      result = await sendHolderNotice(awardId, now);
    }
  } catch (error) {
    logDatabaseFailure("discord-objects/reenvio", error);

    return {
      ok: false,
      message: "No se ha podido reenviar el privado. Inténtalo de nuevo en unos minutos.",
    };
  }

  if (result.status === "SENT") {
    console.info(`${LOG_PREFIX} Privado del objeto ${awardId} reenviado desde el panel.`);

    return { ok: true };
  }

  return { ok: false, message: noticeFailureText(result.status, result.reason) };
}
