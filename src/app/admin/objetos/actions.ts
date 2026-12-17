"use server";

import { revalidatePath } from "next/cache";

import type { ObjectActionState } from "@/app/admin/objetos/state";
import { ObjectKind } from "@/generated/prisma/enums";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { logDatabaseFailure } from "@/lib/db-errors";
import {
  applyObjectBlocks,
  fulfillObject,
  grantObjectAwardManually,
  throwObject,
  type ThrowObjectResult,
} from "@/lib/object-awards";
import {
  notifyNewObjectHolders,
  resendObjectNotice,
  sendResultNotice,
  sendTargetNotice,
} from "@/lib/discord/object-notices";
import { invalidatePublicCache } from "@/lib/public";
import {
  announceNewObjectAwards,
  announceObjectFulfillment,
  announceObjectThrow,
  formatReturnProbability,
} from "@/lib/object-announcements";
import { OBJECT_CATALOG } from "@/lib/objects";
import { recomputeScores } from "@/lib/scoring";

/**
 * Server Actions de los objetos utilizables (issue 134): lanzar el objeto, dar la
 * desventaja por cumplida y el alta manual excepcional por rendición.
 *
 * Viven bajo `src/app/admin/**` por el mismo motivo que las de actuaciones: el
 * `matcher` del Proxy cubre `/admin/:path*` y una Server Action fuera de esa ruta se
 * saltaría la comprobación optimista de la cookie. La comprobación real es la de cada
 * acción, con `requireAdmin()`.
 *
 * La lógica de qué se puede lanzar, qué partida cumple la desventaja y qué escribe
 * cada operación vive en `src/lib/object-awards.ts`; aquí solo se valida la entrada,
 * se llama al servicio y se decide qué contar. Después del cambio se marcan las
 * ventanas abiertas (`applyObjectBlocks()`, que es lo que excluye las partidas del
 * nuevo portador) y se llama a `recomputeScores()` **fuera** de cualquier
 * transacción: el objeto ya está guardado y un fallo del recálculo no lo deshace,
 * solo deja la clasificación para la siguiente pasada.
 *
 * Desde la issue 284 el lanzamiento normal llega por el comando de Discord
 * (`/lanzar-objeto`); este formulario es el **respaldo** del panel y hace el mismo
 * trabajo que aquel, para que las dos vías dejen el mismo estado.
 *
 * El estado de los formularios y sus valores iniciales viven en `./state.ts`: un
 * fichero `"use server"` solo puede exportar funciones asíncronas.
 */

/**
 * Campo de texto de un formulario, ya recortado.
 *
 * `FormData.get` puede devolver un `File`; sin el filtro, `String(file)` produciría
 * `"[object File]"` y ese texto acabaría en una consulta.
 */
function readField(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function errorState(message: string): ObjectActionState {
  return { ok: false, message };
}

function successState(message: string): ObjectActionState {
  return { ok: true, message };
}

/** El tipo de objeto del formulario, o `null` si el valor no es del catálogo. */
function readObjectKind(value: string): ObjectKind | null {
  return value === ObjectKind.RELIQUIA ||
    value === ObjectKind.MONEDA ||
    value === ObjectKind.MONUMENTO
    ? value
    : null;
}

/**
 * Recalcula la clasificación sin tumbar la acción si falla.
 *
 * El cambio ya está escrito: deshacerlo porque el recálculo no salió dejaría al panel
 * diciendo que no se guardó lo que sí está. El mensaje de éxito es lo que le dice a
 * quien lo pulsó que la tabla que ve todavía es la anterior.
 */
async function recomputeAfterObjectChange(): Promise<boolean> {
  // El bloqueo va antes: si se recalculara primero, la clasificación publicaría
  // puntos de una partida que la ventana nueva ya excluye.
  try {
    await applyObjectBlocks();
  } catch (error) {
    logDatabaseFailure("admin/objetos/bloqueo", error);
  }

  try {
    await recomputeScores();

    return true;
  } catch (error) {
    logDatabaseFailure("admin/objetos/recompute", error);

    return false;
  }
}

/** La coletilla del recálculo, para el mensaje de éxito. */
function recomputeNote(recomputed: boolean): string {
  return recomputed
    ? " La clasificación se ha recalculado."
    : " El cambio está guardado, pero el recálculo de la clasificación ha fallado: se pondrá al día en la próxima pasada del sincronizador.";
}

/**
 * Revalida el panel de objetos y la clasificación pública.
 *
 * La desventaja mueve puntos (una partida excluida deja de contar y el cumplimiento la
 * devuelve), así que la portada y el resto del grupo público tienen que dejar de
 * servir la copia anterior.
 */
function revalidateObjectViews(): void {
  // La TTL de 30 s del isolate, además de las rutas de Next: el lanzamiento ya está
  // escrito y la clasificación recalculada, y la portada no puede seguir sirviendo la
  // copia anterior hasta que venza la ventana.
  invalidatePublicCache();
  revalidatePath("/admin/objetos");
  revalidatePath("/");
  revalidatePath("/(public)", "layout");
}

/** El portador y su nombre **antes** de lanzar, para el privado del resultado. */
type PreviousHolder = {
  playerId: string;
  name: string | null;
};

async function readPreviousHolder(awardId: string): Promise<PreviousHolder | null> {
  try {
    const award = await db.objectAward.findUnique({
      where: { id: awardId },
      select: { holderId: true },
    });

    if (award === null || award.holderId === null) {
      return null;
    }

    const player = await db.player.findUnique({
      where: { id: award.holderId },
      select: { name: true },
    });

    return { playerId: award.holderId, name: player?.name ?? null };
  } catch (error) {
    // Sin el portador anterior no hay privado del resultado, pero el lanzamiento
    // sigue: la fila del premio lo dirá igual.
    logDatabaseFailure("admin/objetos/portador-anterior", error);

    return null;
  }
}

/**
 * Los **privados** de un lanzamiento hecho desde el panel, iguales que los del
 * comando (issue 284): el resultado a quien lo lanzó y, solo si **no** se devolvió,
 * el aviso al objetivo. Se guardan en `ObjectNotice`, así que el panel los enseña y
 * los puede reenviar como los de `/lanzar-objeto`, y el estado queda igual por las
 * dos vías.
 *
 * Es tolerante: los privados nunca tumban una acción que ya está escrita.
 */
async function notifyThrow(
  awardId: string,
  previous: PreviousHolder | null,
  toId: string,
  returned: boolean,
): Promise<void> {
  if (previous === null) {
    return;
  }

  try {
    await sendResultNotice({
      awardId,
      fromId: previous.playerId,
      toId,
      returned,
    });

    if (!returned) {
      await sendTargetNotice({ awardId, fromName: previous.name });
    }
  } catch (error) {
    logDatabaseFailure("admin/objetos/privados", error);
  }
}

/**
 * Lanza un objeto a otro jugador.
 *
 * Lee `awardId` y `toId` y delega en `throwObject()`, que valida el premio, el
 * objetivo y que el objeto no se haya perdido al devolverse un lanzamiento anterior
 * (issue 224). Sus errores son `Error`
 * con el texto en español ya redactado, así que se devuelven tal cual. El estado de
 * éxito dice si se ha devuelto o si ha sido aceptado y la probabilidad que se aplicó.
 */
export async function throwObjectAction(
  _prevState: ObjectActionState,
  formData: FormData,
): Promise<ObjectActionState> {
  await requireAdmin();

  const awardId = readField(formData, "awardId");
  const toId = readField(formData, "toId");

  if (awardId === "" || toId === "") {
    return errorState("Selecciona el objeto y el jugador de destino.");
  }

  // El portador **anterior** se lee antes del lanzamiento: después, la fila ya tiene
  // al nuevo y el privado del resultado no sabría a quién va. Es el mismo aviso que
  // manda el comando.
  const previous = await readPreviousHolder(awardId);
  let result: ThrowObjectResult;

  try {
    result = await throwObject({ awardId, toId });
  } catch (error) {
    return errorState(error instanceof Error ? error.message : String(error));
  }

  const probability = formatReturnProbability(result.probability);
  const outcome = result.returned
    ? `El lanzamiento se ha devuelto: la desventaja la cumple el lanzador y el objeto se pierde (probabilidad aplicada: ${probability}).`
    : `El lanzamiento ha sido aceptado: el objeto pasa a manos del jugador de destino, que tiene que cumplir la desventaja (probabilidad aplicada: ${probability}).`;

  const recomputed = await recomputeAfterObjectChange();

  await announceObjectThrow({
    awardId,
    returned: result.returned,
    probability: result.probability,
  });

  await notifyThrow(awardId, previous, toId, result.returned);

  revalidateObjectViews();

  return successState(`${outcome}${recomputeNote(recomputed)}`);
}

/**
 * Da la desventaja por cumplida sobre una partida concreta.
 *
 * Lee `awardId` y `matchId` y delega en `fulfillObject()`. La partida tiene que ser del
 * portador y haber empezado después de que recibiera el objeto; el servicio es quien
 * lo comprueba y devuelve el motivo en español. Al cerrar la ventana, esa partida y las
 * posteriores vuelven a puntuar, y por eso se recalcula igual que en el lanzamiento.
 */
export async function fulfillObjectAction(
  _prevState: ObjectActionState,
  formData: FormData,
): Promise<ObjectActionState> {
  await requireAdmin();

  const awardId = readField(formData, "awardId");
  const matchId = readField(formData, "matchId");

  if (awardId === "" || matchId === "") {
    return errorState("Selecciona la partida con la que se cumple la desventaja.");
  }

  try {
    await fulfillObject({ awardId, matchId });
  } catch (error) {
    return errorState(error instanceof Error ? error.message : String(error));
  }

  const recomputed = await recomputeAfterObjectChange();

  await announceObjectFulfillment({ awardId });

  revalidateObjectViews();

  return successState(
    `La desventaja se ha dado por cumplida: la partida vuelve a puntuar y la siguiente también.${recomputeNote(recomputed)}`,
  );
}

/**
 * Entrega a mano un objeto por la **rendición del rival** (excepción de edición).
 *
 * Solo para Reliquia pagana y Monumento: lee `kind` y `matchId`, valida la entrada y
 * llama a `grantObjectAwardManually()`, que comprueba el modo, el tipo, la partida
 * (aprobado, victoria por rendición, clasificatoria de la edición actual) y la
 * unicidad `(tipo, día UTC)`. Sus errores en español se devuelven tal cual.
 *
 * Si el premio se crea, hace lo mismo que una pasada del worker: marca las ventanas
 * (`applyObjectBlocks()`), recalcula (`recomputeScores()`) y manda el aviso al canal
 * `#objetos` y el privado al nuevo portador. Los avisos son tolerantes: un fallo de
 * Discord no deshace el alta ya escrita. Después revalida las vistas públicas.
 */
export async function grantObjectAwardAction(
  _prevState: ObjectActionState,
  formData: FormData,
): Promise<ObjectActionState> {
  await requireAdmin();

  const kindField = readField(formData, "kind");
  const matchId = readField(formData, "matchId");

  if (kindField === "") {
    return errorState("Selecciona el objeto que se va a otorgar.");
  }

  if (matchId === "") {
    return errorState("Selecciona la partida ganada por rendición.");
  }

  const kind = readObjectKind(kindField);

  if (kind === null) {
    return errorState("El objeto indicado no existe en el catálogo.");
  }

  let award: Awaited<ReturnType<typeof grantObjectAwardManually>>;

  try {
    award = await grantObjectAwardManually({ kind, matchId });
  } catch (error) {
    return errorState(error instanceof Error ? error.message : String(error));
  }

  const recomputed = await recomputeAfterObjectChange();

  try {
    await announceNewObjectAwards([
      { kind: award.kind, winnerId: award.winnerId, penaltyId: award.penaltyId },
    ]);
  } catch (error) {
    console.warn(
      `[admin/objetos] No se ha podido avisar el premio nuevo: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    await notifyNewObjectHolders([award]);
  } catch (error) {
    console.warn(
      `[admin/objetos] No se ha podido mandar el privado del premio: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  revalidateObjectViews();

  return successState(
    `Se ha otorgado a mano «${OBJECT_CATALOG[award.kind].name}» por la rendición del rival.${recomputeNote(recomputed)}`,
  );
}

/**
 * Reenvía el último privado del portador actual (issue 284).
 *
 * Es el respaldo de los privados: si el premio o el lanzamiento no llegaron —sin
 * cuenta vinculada, privados cerrados, un fallo de Discord— el panel puede volver a
 * mandarlo. El tipo del aviso lo decide el servicio (`resendObjectNotice()`), que
 * mira el último que consta para ese portador; sin ninguno, manda el del premio.
 *
 * No recalcula ni bloquea nada: un privado no cambia lo que puntúa.
 */
export async function resendObjectNoticeAction(
  _prevState: ObjectActionState,
  formData: FormData,
): Promise<ObjectActionState> {
  await requireAdmin();

  const awardId = readField(formData, "awardId");

  if (awardId === "") {
    return errorState("Selecciona el objeto cuyo privado quieres reenviar.");
  }

  const result = await resendObjectNotice(awardId);

  revalidatePath("/admin/objetos");

  return result.ok ? successState("Privado reenviado.") : errorState(result.message);
}
