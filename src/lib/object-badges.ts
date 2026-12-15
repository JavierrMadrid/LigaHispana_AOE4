import "server-only";

import { ObjectKind } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { limitObjectBadges, OBJECT_KINDS, type ObjectOrigin } from "@/lib/objects";

/**
 * El **icono de objeto** de una fila de la clasificación (issue 243): qué objeto
 * tiene activo un participante y en qué papel, con lo justo para pintarlo.
 *
 * No es el histórico ni el feed de objetos del overlay: eso vive en
 * `object-history.ts` y en `GET /api/v0/objetos`. Esto es el estado **de ahora** de
 * un jugador, el que la tabla y el overlay enseñan junto a su nombre.
 *
 * ## Qué es un objeto activo
 *
 * Un `ObjectAward` está activo mientras `exitedAt` es `null`. Solo se publica el del
 * **portador** (`holderId`): el premio sigue viajando, pero a quien ya lo lanzó no le
 * queda nada que enseñar. De ahí salen los dos papeles y el origen:
 *
 * | Papel | Cuándo | Qué significa |
 * |---|---|---|
 * | `throwable` | El portador es el ganador original **y no lo ha lanzado nunca** | Lo tiene ganado sin lanzar: puede lanzarlo y no tiene desventaja activa |
 * | `disadvantage` | Cualquier otro caso | Tiene una **desventaja activa** y le toca cumplirla |
 *
 * El segundo caso incluye lo **recibido** por lanzamiento y la **devolución**
 * (`ObjectThrow.returned`): el objeto se perdió, no vuelve a su mano y el lanzador se
 * queda con la desventaja. Por eso no basta con comparar `holderId` y `winnerId`: un
 * objeto que salió y volvió tiene al ganador como portador y ya no se puede lanzar
 * (`objectLost()`).
 *
 * El **origen** (`origin`) es independiente del papel: es `won` si el portador actual es
 * el ganador original (lo tenga sin lanzar o se le haya devuelto) y `received` si es otra
 * persona a la que se lo lanzaron.
 *
 * ## Por qué no hay N+1
 *
 * `readObjectBadges()` resuelve la página entera con **una** consulta
 * (`holderId IN (...)` y `exitedAt IS NULL`) y reparte el resultado en memoria. Las
 * dos clasificaciones —la web y la del overlay— la llaman con los `Player.id` de las
 * filas que ya han leído, y con la lista vacía no consulta nada.
 */

/** El papel de un objeto activo, tal y como lo pinta la interfaz. */
export type ObjectBadgeRole = "throwable" | "disadvantage";

/** El origen del objeto respecto a su portador actual: lo ganó o lo recibió. */
export type ObjectBadgeOrigin = ObjectOrigin;

/**
 * Un objeto activo de un participante, ya resuelto para pintar.
 *
 * `penaltyId` es el id del catálogo (`sin-2tc`, `sin-fuertes`…), no el texto: la
 * redacción se resuelve al pintar con `OBJECT_CATALOG`, igual que en el panel. Es
 * `null` solo si la fila no lo trae, que hoy no puede pasar (`penaltyId` es
 * obligatorio en el schema); el tipo lo admite para no mentir si algún día deja de
 * serlo.
 */
export type ObjectBadge = {
  kind: ObjectKind;
  role: ObjectBadgeRole;
  /** `won` = lo tiene quien lo ganó (sin lanzar o devuelto); `received` = se lo lanzaron. */
  origin: ObjectBadgeOrigin;
  penaltyId: string | null;
};

/**
 * Lo que necesita `objectBadges()` de un `ObjectAward`, sin Prisma de por medio.
 *
 * Es un tipo de **dominio** para poder probar el mapeo sin base de datos: cualquier
 * fila con estos campos vale.
 */
export type ObjectBadgeSource = {
  kind: ObjectKind;
  penaltyId: string | null;
  /** `Player.id` del ganador original del premio. */
  winnerId: string;
  /** `Player.id` del portador actual; `null` = sin portador, no se atribuye a nadie. */
  holderId: string | null;
  /** `null` = sigue pendiente. Cualquier fecha = ya no afecta a nadie. */
  exitedAt: Date | null;
  /** ¿Se ha lanzado alguna vez? Un lanzamiento devuelto consume el objeto. */
  thrown: boolean;
};

/**
 * Los badges de los premios **de un mismo portador**, en el orden del catálogo.
 *
 * Se descarta lo que no se puede atribuir a nadie (`holderId` a `null`) y lo que ya
 * no está activo (`exitedAt` informado). Un jugador puede tener a la vez un objeto
 * lanzable y una desventaja activa **del mismo tipo** (issue 225): esos dos salen
 * como dos badges, primero la desventaja y después el lanzable. Dentro de cada papel
 * se queda un solo badge por tipo para no repetir el mismo icono. El resultado se
 * limita a 6 iconos como máximo: 3 lanzables (poseídos) y 3 desventajas activas.
 */
export function objectBadges(awards: readonly ObjectBadgeSource[]): ObjectBadge[] {
  const byKind = new Map<
    ObjectKind,
    { throwable?: ObjectBadge; disadvantage?: ObjectBadge }
  >();

  for (const award of awards) {
    if (award.holderId === null || award.exitedAt !== null) {
      continue;
    }

    const badge: ObjectBadge = {
      kind: award.kind,
      role: isThrowable(award) ? "throwable" : "disadvantage",
      origin: award.holderId === award.winnerId ? "won" : "received",
      penaltyId: award.penaltyId,
    };
    const current = byKind.get(award.kind) ?? {};

    if (badge.role === "disadvantage") {
      if (current.disadvantage === undefined) {
        current.disadvantage = badge;
      }
    } else if (current.throwable === undefined) {
      current.throwable = badge;
    }

    byKind.set(award.kind, current);
  }

  const ordered = OBJECT_KINDS.flatMap((kind) => {
    const current = byKind.get(kind);

    if (current === undefined) {
      return [];
    }

    return [current.disadvantage, current.throwable].filter(
      (badge): badge is ObjectBadge => badge !== undefined,
    );
  });

  return limitObjectBadges(ordered, (badge) => badge.role);
}

/**
 * Si el portador todavía puede **lanzar** el objeto.
 *
 * Es el ganador original y no lo ha lanzado nunca. En cuanto se lanza, aunque se
 * devuelva, deja de ser lanzable: un objeto devuelto se pierde (`objectLost()`). Un
 * objeto ganado sin lanzar no tiene desventaja activa (`heldSince` a `null`).
 */
function isThrowable(award: ObjectBadgeSource): boolean {
  return award.holderId === award.winnerId && !award.thrown;
}

/** Una fila de `ObjectAward` en lo que necesita el lector de badges. */
type ObjectBadgeRow = {
  kind: ObjectKind;
  penaltyId: string;
  winnerId: string;
  holderId: string | null;
  exitedAt: Date | null;
  _count: { throws: number };
};

/**
 * Los objetos activos de una lista de jugadores, indexados por `Player.id`.
 *
 * Una sola consulta para todos los `playerId` de la página: la clasificación de la
 * web la llama con los aprobados que acaba de leer y el overlay con la fila pedida
 * y sus vecinos. Con la lista vacía no se consulta nada y devuelve un mapa vacío,
 * así que una clasificación sin filas no gasta una ida a la base.
 *
 * El mapa solo lleva a quien tiene algún objeto: un jugador sin badges no aparece y
 * quien pinte lee con `?? []`.
 */
export async function readObjectBadges(
  playerIds: readonly string[],
): Promise<Map<string, ObjectBadge[]>> {
  const badges = new Map<string, ObjectBadge[]>();
  const ids = [...new Set(playerIds)];

  if (ids.length === 0) {
    return badges;
  }

  const rows: ObjectBadgeRow[] = await db.objectAward.findMany({
    where: { holderId: { in: ids }, exitedAt: null },
    select: {
      kind: true,
      penaltyId: true,
      winnerId: true,
      holderId: true,
      exitedAt: true,
      // Solo interesa si hay algún lanzamiento: distingue el objeto recién ganado
      // (`throwable`) del que ya salió y volvió (`disadvantage`).
      _count: { select: { throws: true } },
    },
    // Orden estable para que el reparto no dependa del plan: los badges se ordenan
    // después por el catálogo, pero dos del mismo tipo se resuelven en este orden.
    orderBy: [{ day: "asc" }, { kind: "asc" }],
  });

  const byHolder = new Map<string, ObjectBadgeSource[]>();

  for (const row of rows) {
    if (row.holderId === null) {
      continue;
    }

    const awards = byHolder.get(row.holderId) ?? [];

    awards.push({
      kind: row.kind,
      penaltyId: row.penaltyId,
      winnerId: row.winnerId,
      holderId: row.holderId,
      exitedAt: row.exitedAt,
      thrown: row._count.throws > 0,
    });
    byHolder.set(row.holderId, awards);
  }

  for (const [playerId, awards] of byHolder) {
    badges.set(playerId, objectBadges(awards));
  }

  return badges;
}
