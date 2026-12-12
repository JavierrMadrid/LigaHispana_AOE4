import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { AdminActionType } from "@/generated/prisma/enums";

/**
 * Rastro de lo que hace una persona administradora del panel.
 *
 * Vive fuera de las Server Actions (`src/app/admin/actions.ts`) por dos motivos:
 *
 * - **El formato del texto se decide una vez.** `AdminAction.summary` es una línea en
 *   español que la pestaña de acciones pinta **tal cual**, sin joins y sin montar la
 *   frase en el cliente. Si el modelo de cada frase viviera en la acción, la interfaz
 *   tendría que adivinarlo, y en cuanto las dos veces se desviaran (un nombre con
 *   comillas, un número en cualquiera de los dos sitios) el historial empezaría a
 *   mentir.
 * - **El registro va en la misma transacción que el cambio.** Por eso el helper recibe
 *   el cliente en vez de usar el `db` del módulo: quien llama lo invoca con la
 *   transacción del propio cambio (`db.$transaction((tx) => …)`) y así, o se
 *   escriben las dos cosas, o no se escribe ninguna.
 *
 * ## Por qué hay un tipo por acción
 *
 * El enum (`AdminActionType`) es corto a propósito: registra lo que **alguien más ve**
 * —un jugador entra o sale, una partida deja de contar o vuelve a contar—. Editar
 * nombre, correo, canales o país también cambia lo que ve el resto (el nombre y el
 * canal salen en la clasificación, en `/partidas` y en el propio panel, y el correo
 * en el panel), así que también está.
 * Aprobar o rechazar una solicitud también deja rastro: aprobar mete al jugador en la
 * clasificación y rechazar lo deja fuera, y esos dos movimientos son justo lo que la
 * organización viene a auditar. Sus dos tipos van al final del enum, y el `switch` de
 * este módulo es exhaustivo sobre él para que un tipo nuevo no pueda salir con una
 * frase inventada.
 *
 * La gestión de los admins y la configuración de la edición entran por el mismo
 * criterio, aunque no cambien lo que ve un jugador: quién puede tocar los datos del
 * torneo y con qué reglas es justo lo que hay que poder reconstruir, y `AdminAction`
 * es el único sitio donde queda. Sus valores van **al final del enum**, como los de
 * aprobar y rechazar, por la regla de `ALTER TYPE … ADD VALUE`.
 *
 * ## El texto de cada tipo
 *
 * | Tipo | Frase |
 * |---|---|
 * | `PLAYER_CREATED` | `Alta de BeastWizard (AoE4World 123456)` |
 * | `PLAYER_EDITED` | `Edición de BeastWizard (AoE4World 123456): nombre, canal de Twitch` |
 * | `PLAYER_REMOVED` | `Baja de BeastWizard y sus 87 partidas clasificatorias` |
 * | `PLAYER_APPROVED` | `Aprobación de BeastWizard (AoE4World 123456)` / `Aprobación sin verificación de BeastWizard (AoE4World 123456)` |
 * | `PLAYER_REJECTED` | `Rechazo de BeastWizard (AoE4World 123456)` |
 * | `MATCH_POINTS_REVERTED` | `Revertidos 2 puntos de la partida G-12345 de BeastWizard` |
 * | `MATCH_POINTS_RESTORED` | `Restaurados 2 puntos de la partida G-12345 de BeastWizard` |
 * | `ADMIN_ADDED` | `Invitación enviada a pedro@correo.com` / `Alta de pedro@correo.com, que ya tenía cuenta en la web` |
 * | `ADMIN_DEACTIVATED` | `Baja de pedro@correo.com` |
 * | `ADMIN_REACTIVATED` | `Reactivación de pedro@correo.com` |
 * | `ACTION_REVERTED` | `Revertida la acción: Baja de BeastWizard` |
 * | `CONFIG_CHANGED` | `Cambio de configuración: ventana del torneo` |
 * | `PLAYERS_DEACTIVATED` | `Participantes desactivados al empezar una edición nueva: 42 (31 aprobados y 11 pendientes)` |
 * | `MATCH_STREAM_VERIFIED` | `Emisión verificada a mano de la partida G-12345 de BeastWizard` |
 *
 * En `MATCH_POINTS_REVERTED` y `MATCH_POINTS_RESTORED` el nombre del jugador va al
 * final y no escondido en `details`:
 * es la parte que se lee, y un historial de "G-12345" a secas obligaría a ir al filtro
 * de la pestaña de partidas para saber de quién era. Una partida de 0 puntos (una
 * derrota) produce "Revertidos 0 puntos…", que es la verdad: no puntuaba, y aun así
 * sale de las partidas, de los ratios y de los objetivos.
 *
 * En `PLAYER_REMOVED` el número son las **partidas clasificatorias** del jugador, no
 * las filas de `Match` que caen en cascada: una baja borra todo lo suyo, pero el
 * historial cuenta lo que de verdad ha jugado en el torneo —familia del ruleset,
 * resueltas, dentro de la ventana con su corte de inscripción y sin revertir—. Decir
 * las filas importadas (incluidas las anteriores a la inscripción y las de modos que
 * no puntúan) describiría algo que a nadie le interesa y que no es lo que ve el panel
 * en la columna "Partidas". El estado del jugador no forma parte de la definición (lo
 * pone quien consulta), así que la baja cuenta las clasificatorias de un APPROVED sin
 * añadir ese estado como condición.
 *
 * `PLAYER_APPROVED` y `PLAYER_REJECTED` guardan en `details` el estado **de antes y el
 * de después** aunque la frase solo diga cuál es el nuevo, porque el mismo "Rechazo"
 * no describe lo mismo según de dónde venga: de un `PENDING` es una solicitud
 * descartada y de un `APPROVED` es un participante que estaba puntuando y sale de la
 * clasificación. Sin el estado anterior el historial no podría distinguir esos dos
 * movimientos.
 *
 * `PLAYER_APPROVED` tiene además una variante: `withoutVerification`, la aprobación
 * explícita del superadministrador que se salta la confirmación de la persona
 * (issue 119). La frase lo dice —"Aprobación sin verificación de…"— y el `details`
 * guarda `withoutVerification: true`, porque dos aprobaciones idénticas en el
 * historial esconderían que una de ellas no tiene el consentimiento del jugador.
 *
 * `PLAYER_EDITED` lleva **qué campos** cambiaron en la frase y no solo el jugador, por
 * la misma razón: "Edición de BeastWizard" sin más no dice qué se editó, que es justo
 * lo que se viene a mirar cuando alguien pregunta por qué un participante aparece con
 * otro nombre o con otro canal. Los rótulos son los mismos que usa el mensaje de la
 * propia acción (`camposQueCambian()` en `src/app/admin/actions.ts`), así que el
 * historial y lo que se le enseñó a quien editó no pueden divergir.
 *
 * Los tipos se escriben como literales y no como `AdminActionType.X` porque el enum
 * generado es a la vez un valor (objeto) y un tipo (unión de literales), y en una
 * posición de tipo solo vale la segunda forma. El `switch` sí compara contra los
 * valores del enum, que son esos mismos literales.
 */

/** Alta de jugador. */
type PlayerCreatedEntry = {
  type: "PLAYER_CREATED";
  /** `Player.name`: el nombre de display que se ha escrito. */
  name: string;
  profileId: number;
  /**
   * Estado **real** con el que queda la fila.
   *
   * Desde la issue 119 no siempre es el que se pidió: un alta que se pide
   * `APPROVED` con la verificación de Discord activa se crea `PENDING` hasta que la
   * persona confirme, y el historial tiene que decir lo que pasó, no lo que se
   * intentó.
   */
  status: string;
  /**
   * Estado que se pidió en el formulario, **solo si difiere** del real.
   *
   * Es lo que permite leer "se pidió aprobado y quedó pendiente de verificación" en
   * vez de tener que deducirlo del estado final.
   */
  requestedStatus?: string;
  /**
   * ¿La fila ha quedado sujeta a la verificación del alta?
   *
   * Va a `details` y no a la frase: el resumen diario no lo necesita, y quien
   * investiga sí.
   */
  verificationRequired?: boolean;
};

/** Baja de jugador, con cuántas partidas clasificatorias caen con ella. */
type PlayerRemovedEntry = {
  type: "PLAYER_REMOVED";
  name: string;
  profileId: number;
  /**
   * Partidas **clasificatorias** del jugador dentro de la ventana, con la misma
   * definición que la columna "Partidas" del panel (`rankedMatchWhere`). No son las
   * filas de `Match` que se borran en cascada: esas incluyen el histórico importado
   * entero, modos que no puntúan y partidas anteriores a la inscripción.
   */
  matchCount: number;
};

/** Aprobación o rechazo de una solicitud, en las dos direcciones. */
type PlayerStatusEntry = {
  type: "PLAYER_APPROVED" | "PLAYER_REJECTED";
  name: string;
  profileId: number;
  /** Estado que tenía el jugador antes del cambio (`PENDING`, `APPROVED`, `REJECTED`). */
  statusBefore: string;
  /** Estado con el que queda. */
  statusAfter: string;
  /**
   * La aprobación se hizo **renunciando** a la verificación por privado.
   *
   * Solo la puede hacer el superadministrador, y tiene que poder distinguirse en el
   * historial de una aprobación normal: sin esto, dos filas "Aprobación de X"
   * idénticas esconderían que una se saltó la confirmación de la persona.
   */
  withoutVerification?: boolean;
};

/**
 * Un campo que la edición ha cambiado.
 *
 * Los rótulos son los del formulario (`camposQueCambian()`), no los de la columna, en
 * la frase; el `details` es donde van los nombres de la columna, porque es lo que
 * sirve para investigar y lo que permite escribir una consulta sin traducir.
 */
export type CampoEditado = {
  /** Columna de `Player`: `name`, `twitchChannel`… Es la clave del `details`. */
  campo: string;
  /** Lo que el formulario llama a esa columna, para la frase del historial. */
  etiqueta: string;
  /** Valor anterior, o `null` si el campo estaba vacío. */
  antes: string | null;
  /** Valor nuevo, o `null` si la edición lo ha dejado vacío. */
  despues: string | null;
};

/** Edición de un jugador que ya estaba en el panel. */
type PlayerEditedEntry = {
  type: "PLAYER_EDITED";
  /**
   * `Player.name` **tal como queda** tras la edición.
   *
   * Es el nombre nuevo a propósito: el rastro describe el estado que se ve desde
   * entonces, que es lo que se nota al mirar la clasificación. El anterior no se
   * pierde, está en `details`.
   */
  name: string;
  profileId: number;
  /**
   * Solo los campos que han cambiado, nunca todos, y **siempre al menos uno**.
   *
   * Que no esté vacío es lo que decide si hace falta escribir la fila: abrir el
   * formulario y cerrarlo sin tocar nada es lo más normal del mundo y no deja rastro
   * de nada. `updatePlayer()` sale antes de escribir cuando la lista viene vacía, así
   * que una frase sin campos ("Edición de X: ") no llega a existir en la base.
   */
  cambios: CampoEditado[];
};

/** Cambio de los puntos de una partida, en las dos direcciones. */
type MatchPointsEntry = {
  type: "MATCH_POINTS_REVERTED" | "MATCH_POINTS_RESTORED";
  playerName: string;
  profileId: number;
  gameId: string;
  /**
   * Puntos que aporta la partida: los que tenía antes de revertirla, o los que
   * recupera al deshacer el revert.
   */
  points: number;
};

/** Alta de un admin: invitación nueva, o el acceso que se le da a quien ya tenía cuenta. */
type AdminAddedEntry = {
  type: "ADMIN_ADDED";
  /** `Admin.email`, ya canónico. */
  email: string;
  /**
   * De dónde sale la cuenta.
   *
   * `invited` es que no existía en Supabase Auth y se le ha creado por invitación;
   * `linked` es que ya tenía cuenta —como los admins anteriores a la lista
   * explícita— y solo se le ha dado acceso. La misma frase no vale para las dos: en
   * una se ha mandado un correo y en la otra no.
   */
  mode: "invited" | "linked";
};

/** Baja de un admin: se desactiva, no se borra. */
type AdminDeactivatedEntry = {
  type: "ADMIN_DEACTIVATED";
  email: string;
};

/** Reactivación de un admin que estaba de baja. */
type AdminReactivatedEntry = {
  type: "ADMIN_REACTIVATED";
  email: string;
};

/**
 * Reversión de una acción anterior.
 *
 * La marca real vive en la fila original (`AdminAction.revertedAt`), no aquí: este
 * tipo es la **línea** que se añade al historial para dejar constancia de quién
 * deshizo qué, con el resumen de la acción revertida ya redactado, para no tener que
 * cruzar dos filas para entender una.
 */
type ActionRevertedEntry = {
  type: "ACTION_REVERTED";
  /** `AdminAction.id` de la acción revertida. */
  actionId: string;
  /** El `summary` de esa acción. */
  actionSummary: string;
};

/**
 * Cambio de la configuración de la edición (ventana, objetivos, premio, modos…).
 *
 * Reutiliza `CampoEditado` a propósito: es la misma idea que la edición de un
 * jugador —qué campo, con qué rótulo y sus dos valores— y tener el mismo formato
 * evita que el historial y el `details` de dos acciones que hacen lo mismo se lean
 * de dos maneras.
 */
type ConfigChangedEntry = {
  type: "CONFIG_CHANGED";
  cambios: CampoEditado[];
};

/**
 * Desactivación masiva al empezar una **edición nueva**.
 *
 * Es la línea que deja constancia de cuántos participantes se quedaron `INACTIVE` y
 * con qué edición: no participa nadie en la siguiente sin reinscribirse, y el
 * historial tiene que poder decir cuántos se desactivaron y de dónde venían. Lleva
 * los dos recuentos por separado porque un `APPROVED` y un `PENDING` no significan lo
 * mismo —uno estaba dentro y el otro esperaba—, y el total es la suma.
 *
 * No es reversible desde el historial: cada participante vuelve por su propio camino
 * (reinscribirse y ser aprobado), que deja su rastro. Ver `REVERTIBLE` en
 * `src/lib/admin-revert.ts`.
 */
type PlayersDeactivatedEntry = {
  type: "PLAYERS_DEACTIVATED";
  /** Cuántos `APPROVED` había y han quedado inactivos. */
  approved: number;
  /** Cuántos `PENDING` había y han quedado inactivos. */
  pending: number;
  /** `window.from` de la edición que empieza, en ISO-8601 UTC. */
  editionFrom: string;
};

/**
 * Verificación **manual** de la emisión de una partida (issue 261).
 *
 * La escribe `verifyMatchStream` cuando el admin revisa el VOD y marca la partida
 * como emitida. `streamVerifiedBefore` es el valor que tenía la fila antes (`null`,
 * `true` o `false`): es lo que permite deshacer la acción y devolverla al estado
 * anterior, y sin él la reversión no sabría si volver a "sin comprobar" o a "sin
 * evidencia".
 */
type MatchStreamVerifiedEntry = {
  type: "MATCH_STREAM_VERIFIED";
  /** `Player.name` del dueño de la partida. */
  playerName: string;
  profileId: number;
  /** `Match.gameId`; es lo que se lee en la frase. */
  gameId: string;
  /** `Match.id`, la fila que se toca. */
  matchId: string;
  /** URL del VOD con el que se verificó. */
  vodUrl: string;
  /** `Match.streamVerified` antes de la revisión. */
  streamVerifiedBefore: boolean | null;
  /** Instante de la exclusión por falta de directo que se quitó (issue 294), o `null`. */
  streamExcludedAtBefore: string | null;
};

/** Lo que hay que saber de una acción, según su tipo. */
export type AdminActionEntry =
  | PlayerCreatedEntry
  | PlayerEditedEntry
  | PlayerRemovedEntry
  | PlayerStatusEntry
  | MatchPointsEntry
  | AdminAddedEntry
  | AdminDeactivatedEntry
  | AdminReactivatedEntry
  | ActionRevertedEntry
  | ConfigChangedEntry
  | PlayersDeactivatedEntry
  | MatchStreamVerifiedEntry;

/** `1 punto` y `0 puntos`: el plural no es un detalle de estilo en un historial. */
export function puntos(count: number): string {
  return count === 1 ? "1 punto" : `${count} puntos`;
}

/** «1 aprobado» / «N aprobados». */
function aprobados(count: number): string {
  return count === 1 ? "1 aprobado" : `${count} aprobados`;
}

/** «1 pendiente» / «N pendientes». */
function pendientes(count: number): string {
  return count === 1 ? "1 pendiente" : `${count} pendientes`;
}

/** La parte que comparten los dos tipos de partida. */
function deLaPartida(entry: MatchPointsEntry): string {
  return `de la partida ${entry.gameId} de ${entry.playerName}`;
}

/**
 * La frase de una acción, en la forma en que se pinta.
 *
 * El `switch` es exhaustivo sobre el enum y no tiene `default`: si mañana aparece un
 * tipo nuevo, el compilador obliga a decidir aquí su frase en vez de dejar que salga
 * una por defecto que valdría para todo.
 */
export function adminActionSummary(entry: AdminActionEntry): string {
  switch (entry.type) {
    case AdminActionType.PLAYER_CREATED:
      return `Alta de ${entry.name} (AoE4World ${entry.profileId})`;
    case AdminActionType.PLAYER_EDITED:
      return `Edición de ${entry.name} (AoE4World ${entry.profileId}): ${entry.cambios
        .map((cambio) => cambio.etiqueta)
        .join(", ")}`;
    case AdminActionType.PLAYER_REMOVED:
      if (entry.matchCount === 0) {
        return `Baja de ${entry.name}, que no tenía partidas clasificatorias`;
      }

      return entry.matchCount === 1
        ? `Baja de ${entry.name} y su 1 partida clasificatoria`
        : `Baja de ${entry.name} y sus ${entry.matchCount} partidas clasificatorias`;
    case AdminActionType.PLAYER_APPROVED:
      return entry.withoutVerification === true
        ? `Aprobación sin verificación de ${entry.name} (AoE4World ${entry.profileId})`
        : `Aprobación de ${entry.name} (AoE4World ${entry.profileId})`;
    case AdminActionType.PLAYER_REJECTED:
      return `Rechazo de ${entry.name} (AoE4World ${entry.profileId})`;
    case AdminActionType.MATCH_POINTS_REVERTED:
      return `Revertidos ${puntos(entry.points)} ${deLaPartida(entry)}`;
    case AdminActionType.MATCH_POINTS_RESTORED:
      return `Restaurados ${puntos(entry.points)} ${deLaPartida(entry)}`;
    case AdminActionType.ADMIN_ADDED:
      return entry.mode === "invited"
        ? `Invitación enviada a ${entry.email}`
        : `Alta de ${entry.email}, que ya tenía cuenta en la web`;
    case AdminActionType.ADMIN_DEACTIVATED:
      return `Baja de ${entry.email}`;
    case AdminActionType.ADMIN_REACTIVATED:
      return `Reactivación de ${entry.email}`;
    case AdminActionType.ACTION_REVERTED:
      return `Revertida la acción: ${entry.actionSummary}`;
    case AdminActionType.CONFIG_CHANGED:
      return `Cambio de configuración: ${entry.cambios
        .map((cambio) => cambio.etiqueta)
        .join(", ")}`;
    case AdminActionType.PLAYERS_DEACTIVATED: {
      // Cero no se nombra: la acción solo se escribe cuando había alguien, y si un día
      // llegara con un lado a cero la frase no debe decir "0 aprobados".
      const partes = [
        ...(entry.approved > 0 ? [aprobados(entry.approved)] : []),
        ...(entry.pending > 0 ? [pendientes(entry.pending)] : []),
      ];
      const detalle = partes.length === 0 ? "" : ` (${partes.join(" y ")})`;

      return `Participantes desactivados al empezar una edición nueva: ${
        entry.approved + entry.pending
      }${detalle}`;
    }
    case AdminActionType.MATCH_STREAM_VERIFIED:
      return `Emisión verificada a mano de la partida ${entry.gameId} de ${entry.playerName}`;
  }
}

/**
 * Los valores `antes`/`despues` de cada cambio, como claves planas de `details`.
 *
 * Una clave por campo (`name.antes`, `name.despues`…) y no un objeto anidado: el DAL
 * aplana `details` a primitivos de un nivel, así que lo anidado se descartaría al
 * leer. La comparten la edición de un jugador y el cambio de configuración, que son
 * el mismo caso leído dos veces.
 */
function camposEnDetails(cambios: readonly CampoEditado[]): Record<string, string | null> {
  const details: Record<string, string | null> = {};

  for (const cambio of cambios) {
    details[`${cambio.campo}.antes`] = cambio.antes;
    details[`${cambio.campo}.despues`] = cambio.despues;
  }

  return details;
}

/**
 * Los mismos datos, estructurados, en `AdminAction.details`.
 *
 * No se lee para pintar el historial (eso es `summary`): es para el que tenga que
 * investigar por qué una partida concreta está marcada, y por eso lleva los
 * identificadores (`profileId`, `gameId`) y no solo los nombres.
 */
export function adminActionDetails(entry: AdminActionEntry): Prisma.InputJsonObject {
  switch (entry.type) {
    case AdminActionType.PLAYER_CREATED:
      return {
        name: entry.name,
        profileId: entry.profileId,
        status: entry.status,
        ...(entry.requestedStatus !== undefined ? { requestedStatus: entry.requestedStatus } : {}),
        ...(entry.verificationRequired !== undefined
          ? { verificationRequired: entry.verificationRequired }
          : {}),
      };
    case AdminActionType.PLAYER_EDITED: {
      // Una clave por campo y no un objeto anidado: el DAL aplana `details` a
      // primitivos de un nivel (`readDetails()` en `src/lib/admin.ts`), así que lo
      // anidado se descartaría al leer y no habría rastro utilizable. El nombre se
      // guarda aparte de los cambios porque es el estado **después**, y el `antes` de
      // cada campo va en su propia clave.
      return {
        name: entry.name,
        profileId: entry.profileId,
        campos: entry.cambios.map((cambio) => cambio.campo).join(","),
        ...camposEnDetails(entry.cambios),
      };
    }
    case AdminActionType.PLAYER_REMOVED:
      return { name: entry.name, profileId: entry.profileId, matchCount: entry.matchCount };
    case AdminActionType.PLAYER_APPROVED:
    case AdminActionType.PLAYER_REJECTED:
      return {
        name: entry.name,
        profileId: entry.profileId,
        statusBefore: entry.statusBefore,
        statusAfter: entry.statusAfter,
        ...(entry.type === AdminActionType.PLAYER_APPROVED &&
        entry.withoutVerification === true
          ? { withoutVerification: true }
          : {}),
      };
    case AdminActionType.MATCH_POINTS_REVERTED:
      return {
        playerName: entry.playerName,
        profileId: entry.profileId,
        gameId: entry.gameId,
        pointsBefore: entry.points,
        pointsAfter: 0,
      };
    case AdminActionType.MATCH_POINTS_RESTORED:
      return {
        playerName: entry.playerName,
        profileId: entry.profileId,
        gameId: entry.gameId,
        pointsBefore: 0,
        pointsAfter: entry.points,
      };
    case AdminActionType.ADMIN_ADDED:
      return { email: entry.email, mode: entry.mode };
    case AdminActionType.ADMIN_DEACTIVATED:
    case AdminActionType.ADMIN_REACTIVATED:
      return { email: entry.email };
    case AdminActionType.ACTION_REVERTED:
      return { actionId: entry.actionId, actionSummary: entry.actionSummary };
    case AdminActionType.CONFIG_CHANGED:
      return {
        campos: entry.cambios.map((cambio) => cambio.campo).join(","),
        ...camposEnDetails(entry.cambios),
      };
    case AdminActionType.PLAYERS_DEACTIVATED:
      return {
        count: entry.approved + entry.pending,
        approved: entry.approved,
        pending: entry.pending,
        editionFrom: entry.editionFrom,
      };
    case AdminActionType.MATCH_STREAM_VERIFIED:
      return {
        playerName: entry.playerName,
        profileId: entry.profileId,
        gameId: entry.gameId,
        matchId: entry.matchId,
        vodUrl: entry.vodUrl,
        streamVerifiedBefore: entry.streamVerifiedBefore,
        streamExcludedAtBefore: entry.streamExcludedAtBefore,
      };
  }
}

/** Cliente con la única tabla que necesita escribir (`db` o una `tx`). */
export type AdminActionWriter = Pick<Prisma.TransactionClient, "adminAction">;

export type RecordAdminActionInput = AdminActionEntry & {
  /** Quién lo hizo: el `email` del usuario que pasó `requireAdmin()`. */
  actorEmail: string;
  /** `Player.id` o `Match.id` de la fila afectada. */
  targetId?: string | null;
};

/**
 * Escribe una fila de `AdminAction` y devuelve su `id`.
 *
 * Recibe el cliente para poder participar en la transacción de quien llama: es lo que
 * hace que el rastro y el cambio no puedan separarse. El `id` se devuelve por si una
 * compensación necesita borrar la fila que acaba de escribir; hoy no queda ninguna que
 * lo use, pero la firma no cambia el contrato del rastro.
 */
export async function recordAdminAction(
  client: AdminActionWriter,
  input: RecordAdminActionInput,
): Promise<string> {
  const row = await client.adminAction.create({
    data: {
      type: input.type,
      actorEmail: input.actorEmail,
      summary: adminActionSummary(input),
      targetId: input.targetId ?? null,
      details: adminActionDetails(input),
    },
    select: { id: true },
  });

  return row.id;
}
