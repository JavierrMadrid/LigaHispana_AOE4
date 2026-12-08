import "server-only";

import { db } from "@/lib/db";
import { hasTwitchCredentials } from "@/lib/streams/twitch";
import { LEADERBOARD_MAX_PROFILE_IDS, type Aoe4WorldClient } from "./client";
import { DEFAULT_LEADERBOARD, type Aoe4WorldLeaderboardEntry } from "./types";

/**
 * Instantánea de la ladder de los participantes, una vez por pasada del worker.
 *
 * Un único `GET /leaderboards/rm_solo?profile_id=…` (ids separados por comas,
 * hasta 50 por llamada) trae de golpe elo, `rank_level`, racha, número de partidas,
 * fecha de la última y el canal de Twitch del perfil de todos los aprobados.
 * Pedirlo jugador a jugador multiplicaría el consumo de la API por el número de
 * participantes para traer exactamente los mismos datos.
 *
 * ## El directo de Twitch no siempre es suyo
 *
 * `twitchUrl` se escribe siempre: es el respaldo con el que la web resuelve el
 * canal de quien no lo declaró en el panel. `twitchIsLive`, en cambio, solo lo
 * escribe la ladder **cuando no hay credenciales de Twitch**: con
 * `TWITCH_CLIENT_ID`/`TWITCH_CLIENT_SECRET` el dueño es el worker de directos, que
 * pregunta a Helix por el canal resuelto —incluido el declarado— y la ladder no
 * puede pisarlo con lo que AoE4World sepa (o no sepa) del vínculo del jugador.
 *
 * Reglas:
 *
 * - Un jugador que **no aparece** en la respuesta se queda como estaba: no se
 *   borra su elo ni su racha. Ocurre con perfiles sin partidas en la ladder y
 *   con la API devolviendo una página incompleta.
 * - Un jugador que aparece **con los campos vacíos** sí se guarda así (`null`
 *   en `elo`/`rankLevel`/`streak`, y `twitchIsLive = false` si la ladder es quien
 *   lo escribe): eso significa "no está clasificado ahora mismo", que es
 *   información y no un hueco.
 * - **Excepción `avatarUrl`**: un `avatars.full` vacío no dice nada (el retrato
 *   sigue existiendo en AoE4World), así que no pisa el último guardado; solo se
 *   actualiza cuando llega URL nueva. Borrar un avatar bueno degradaría la
 *   tabla a un monograma sin ganar información.
 * - Un fallo de este paso **no tumba la pasada**: se devuelve en `error`, quien
 *   llama lo registra y la sincronización de partidas sigue igual. La web
 *   serviría el último snapshot guardado hasta la próxima pasada.
 * - Además del elo, la entrada trae `name` y `avatars.full`: se escriben en
 *   `aoe4WorldName`/`avatarUrl` y se sella `profileCheckedAt`, así el paso de
 *   perfil no vuelve a pedir `GET /players/:id` en la misma hora.
 */

export type LadderPlayerRow = {
  id: string;
  profileId: number;
  aoe4WorldName: string | null;
  avatarUrl: string | null;
  rankLevel: string | null;
};

export type LadderSyncResult = {
  /** Llamadas hechas a `/leaderboards` (1 por cada 50 jugadores). */
  batches: number;
  playersRequested: number;
  /** Jugadores que la ladder sí ha devuelto. */
  playersSeen: number;
  playersUpdated: number;
  /**
   * Jugadores a los que esta pasada **les ha cambiado un metadato que lee el
   * motor de objetivos** (`aoe4WorldName`, `avatarUrl` o `rankLevel`). Los sellos
   * de caché (`ladderUpdatedAt`, `profileCheckedAt`) se escriben siempre y **no**
   * cuentan: si contaran, el recálculo no se saltaría nunca.
   */
  playersChanged: number;
  /** Pedidos que no aparecen en la respuesta: se conserva lo que ya tenían. */
  playersMissing: number;
  /** Por qué no se pudo completar el snapshot, si no se pudo. */
  error: string | null;
};

/**
 * ¿Cambia esta entrada de la ladder alguno de los metadatos que publica
 * `recomputeScores()` en la vista de objetivos?
 *
 * Es pura y la decide el worker para saber si el recálculo hace falta. La lista
 * es **cerrada** y deja fuera lo que cambia con demasiada frecuencia o no influye
 * en la clasificación: elo, racha, partidas de la ladder, última partida y el
 * estado de Twitch no están aquí a propósito.
 *
 * Un nombre vacío **no** cuenta como cambio: la ladder no pisa con una cadena
 * vacía el nombre que ya había. Un avatar `null` tampoco, por el mismo motivo (ver
 * la cabecera del módulo).
 */
export function ladderPlayerChanged(
  player: Pick<LadderPlayerRow, "aoe4WorldName" | "avatarUrl" | "rankLevel">,
  entry: Pick<Aoe4WorldLeaderboardEntry, "name" | "avatars" | "rankLevel">,
): boolean {
  const name = entry.name.trim();

  if (name !== "" && name !== player.aoe4WorldName) {
    return true;
  }

  if (entry.avatars.full !== null && entry.avatars.full !== player.avatarUrl) {
    return true;
  }

  return entry.rankLevel !== player.rankLevel;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return `Error desconocido: ${String(error)}`;
}

export async function syncLadderSnapshot(
  players: LadderPlayerRow[],
  client: Aoe4WorldClient,
  signal: AbortSignal,
): Promise<LadderSyncResult> {
  const result: LadderSyncResult = {
    batches: 0,
    playersRequested: players.length,
    playersSeen: 0,
    playersUpdated: 0,
    playersChanged: 0,
    playersMissing: 0,
    error: null,
  };

  if (players.length === 0) {
    return result;
  }

  const byProfileId = new Map(players.map((player) => [player.profileId, player]));
  const fetchedAt = new Date();
  // Se decide una vez por pasada y no por fila: las credenciales del Worker no
  // cambian entre dos jugadores.
  const workerOwnsTwitchLive = hasTwitchCredentials();

  // Un solo `try`: si un lote falla (rate limit agotado, red caída) no se
  // siguen lanzando llamadas justo después, que es cuando más duele un 429.
  try {
    for (let start = 0; start < players.length; start += LEADERBOARD_MAX_PROFILE_IDS) {
      const profileIds = players
        .slice(start, start + LEADERBOARD_MAX_PROFILE_IDS)
        .map((player) => player.profileId);

      const board = await client.getLeaderboard(DEFAULT_LEADERBOARD, profileIds, { signal });
      result.batches += 1;

      const entries = new Map(board.players.map((entry) => [entry.profileId, entry]));

      for (const profileId of profileIds) {
        const player = byProfileId.get(profileId);

        if (player === undefined) {
          // No puede pasar (salen de la misma lista) y, si pasara, lo seguro
          // es no tocar ninguna fila.
          continue;
        }

        const entry = entries.get(profileId);

        if (entry === undefined) {
          result.playersMissing += 1;
          continue;
        }

        // El cambio se mide **antes** de escribir: además de decidir el
        // recálculo, deja claro que los sellos que van en el `update` no cuentan.
        const changed = ladderPlayerChanged(player, entry);

        await db.player.update({
          where: { id: player.id },
          data: {
            elo: entry.rating,
            rankLevel: entry.rankLevel,
            streak: entry.streak,
            // Los dos que se estaban descartando y que no costaban nada: vienen en
            // la misma entrada de la misma llamada por lotes. Con
            // `ladderLastGameAt` se puede saber que la ladder registra una partida
            // que todavía no aparece en nuestro histórico (ver
            // `LADDER_PUBLICATION_LAG_MINUTES`); con `ladderGamesCount`, cuántos
            // juegos lleva en la temporada.
            ladderGamesCount: entry.gamesCount,
            ladderLastGameAt: entry.lastGameAt,
            // Sin credenciales, la ladder es el único que puede saberlo. Con ellas,
            // el campo es del worker de directos y aquí ni se toca.
            ...(workerOwnsTwitchLive ? {} : { twitchIsLive: entry.twitchIsLive }),
            twitchUrl: entry.twitchUrl,
            // La ladder ya trae el nombre oficial. No se escribe una cadena
            // vacía: eso borraría el que ya había y no aporta nada.
            ...(entry.name.trim() === "" ? {} : { aoe4WorldName: entry.name }),
            // Sellar aquí evita pedir el perfil en la primera pasada tras el
            // despliegue a quien ya aparece en la ladder.
            profileCheckedAt: fetchedAt,
            // Sin la clave en el `update`, Prisma no toca el campo: un avatar
            // nulo de la respuesta no borra el que ya había (ver cabecera).
            ...(entry.avatars.full === null ? {} : { avatarUrl: entry.avatars.full }),
            ladderUpdatedAt: fetchedAt,
          },
        });

        result.playersSeen += 1;
        result.playersUpdated += 1;

        if (changed) {
          result.playersChanged += 1;
        }
      }
    }
  } catch (error) {
    result.error = toErrorMessage(error);
  }

  return result;
}
