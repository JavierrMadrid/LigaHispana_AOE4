import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { readEditionConfig } from "@/lib/edition";
import { isRecord } from "@/lib/json";
import { editionEnded } from "@/lib/ranked-match";
import { RULESET_VERSION, type ScoringWindow } from "@/lib/scoring";

/**
 * El archivo de ediciones: la clasificación final de cada edición, congelada.
 *
 * ## Qué es y por qué existe
 *
 * `PlayerScore` es una tabla **viva**: `recomputeScores()` (`src/lib/scoring.ts`)
 * borra las filas de la versión activa y las recalcula en cada pasada del worker,
 * y al empezar una edición nueva la clasificación de la anterior desaparece. Sin
 * este módulo, la web no podría enseñar "quién ganó la edición pasada" pasado el
 * corte: la fuente se ha borrado.
 *
 * `EditionSnapshot` guarda la foto que la clasificación pública mostraba en el
 * instante del cierre —las mismas filas `PlayerScore`, con el mismo orden— para
 * que las pantallas de archivo las lean de aquí y no de una tabla que ya no
 * existe. La captura se hace **antes** de que el recálculo de la edición nueva
 * borre nada, y por eso este módulo lee con el mismo criterio que publica
 * `getStandings()` (`src/lib/public.ts`): la versión de reglas activa si tiene
 * filas, y si no, la anterior más alta que tenga.
 *
 * ## Qué es puro y qué toca la base
 *
 * Las tres piezas que deciden el contenido del archivo son puras y se prueban
 * sin base de datos:
 *
 * - `buildSnapshotRows()` arma el documento que se congela.
 * - `parseSnapshotRows()` es la lectura tolerante del documento `Json`: una fila
 *   corrupta se descarta sola, igual que `mergeEditionConfig()` hace con
 *   `Setting`.
 * - `resolvePublishedRuleSetVersion()` decide qué versión se congela. Vive aquí
 *   y no se importa de `public.ts` a propósito: `public.ts` importará
 *   `parseSnapshotRows()` de este módulo (lectura del archivo en las pantallas
 *   públicas), y traerse también la versión de allí cerraría un ciclo de
 *   imports.
 * - `editionSnapshotToCapture()` decide si una edición saliente se archiva y con
 *   qué ventana: solo si estaba publicada en `Setting`, ya terminó y el inicio
 *   nuevo es distinto del guardado.
 *
 * `captureEditionSnapshot()` es la única pieza que toca la base: una lectura de
 * `PlayerScore`, la del nombre de la edición y un `upsert` por `windowFrom`. No
 * filtra por `Player.status` ni escribe `AdminAction`: archiva exactamente lo
 * que la clasificación pública mostraba, ni una fila más ni una menos.
 */

/**
 * Una fila de la clasificación archivada: lo que la web mostraba de cada
 * participante en el instante del cierre.
 *
 * `points` es el total de `PlayerScore.total` (la columna se llama `total` en la
 * tabla y `points` en el documento, igual que en `StandingRow`).
 */
export type SnapshotRow = {
  rank: number;
  profileId: number;
  name: string;
  points: number;
  wins: number;
  matches: number;
};

/**
 * Las columnas del select mínimo con que la captura lee `PlayerScore`.
 *
 * Es el subconjunto de `STANDING_SELECT` (`src/lib/public.ts`) que el archivo
 * necesita: ni el desglose de objetivos ni los canales de directo viajan al
 * documento congelado. Se declara fuera de la consulta, igual que allí, para no
 * repetir la lista de campos.
 */
const SNAPSHOT_SELECT = {
  rank: true,
  total: true,
  wins: true,
  matches: true,
  player: {
    select: {
      profileId: true,
      name: true,
    },
  },
} satisfies Prisma.PlayerScoreSelect;

/**
 * La fila de `PlayerScore` + `Player` que entra en `buildSnapshotRows()`.
 *
 * Se exporta, igual que `StandingSource` en `src/lib/public.ts`, para poder
 * construir una fila sintética en los tests puros sin tocar la base de datos.
 */
export type SnapshotSourceRow = Prisma.PlayerScoreGetPayload<{
  select: typeof SNAPSHOT_SELECT;
}>;

/**
 * Convierte las filas del select mínimo en el documento que se congela.
 *
 * Mapea `total` a `points` y ordena por `rank` ascendente con desempate por
 * `profileId` ascendente: el mismo orden de presentación de `readStandingRows()`
 * (`src/lib/public.ts`), para que el archivo salga en el orden en que la
 * clasificación lo mostraba aunque la consulta devolviera las filas en otro
 * orden. Es pura: no consulta nada y no muta el array que recibe.
 */
export function buildSnapshotRows(rows: SnapshotSourceRow[]): SnapshotRow[] {
  return rows
    .map((row) => ({
      rank: row.rank,
      profileId: row.player.profileId,
      name: row.player.name,
      points: row.total,
      wins: row.wins,
      matches: row.matches,
    }))
    .sort((a, b) => a.rank - b.rank || a.profileId - b.profileId);
}

/**
 * ¿La entrada es una fila del documento con los seis campos del tipo correcto?
 *
 * Los cinco números tienen que ser enteros (`Number.isInteger`): el documento lo
 * escribió `buildSnapshotRows()` desde columnas enteras, así que un decimal o un
 * texto es una fila corrupta, no una fila "casi válida". El nombre solo se exige
 * no vacío **tras recortar**: se admite con espacios alrededor y se conserva tal
 * cual.
 */
function isSnapshotRow(value: unknown): value is SnapshotRow {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.rank === "number" &&
    Number.isInteger(value.rank) &&
    typeof value.profileId === "number" &&
    Number.isInteger(value.profileId) &&
    typeof value.name === "string" &&
    value.name.trim() !== "" &&
    typeof value.points === "number" &&
    Number.isInteger(value.points) &&
    typeof value.wins === "number" &&
    Number.isInteger(value.wins) &&
    typeof value.matches === "number" &&
    Number.isInteger(value.matches)
  );
}

/**
 * La lectura tolerante del documento `Json` de `EditionSnapshot.rows`.
 *
 * **Nunca lanza.** Si el valor no es un array devuelve `[]`; si lo es, se queda
 * con las entradas que son objetos con los seis campos del tipo correcto y
 * descarta el resto, que pasa tal cual y en el orden del documento (no se
 * reordena lo ya congelado). Es el mismo criterio que `mergeEditionConfig()`
 * aplica a `Setting`: un documento a medias no deja la página en blanco, se
 * degrada fila a fila.
 */
export function parseSnapshotRows(value: unknown): SnapshotRow[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isSnapshotRow);
}

/**
 * De qué versión de reglas se congela la clasificación.
 *
 * La misma decisión que `resolveStandingsVersion()` de `src/lib/public.ts`: si
 * la versión activa (`RULESET_VERSION`) tiene filas, esa; si no, la anterior más
 * alta con filas (`previousMax`); si ninguna de las dos tiene, la activa (el
 * archivo saldrá con `rows: []`, que es la verdad: no había nada que publicar).
 *
 * Se implementa aquí y no se importa de `public.ts` para no crear un import
 * circular: `public.ts` importará `parseSnapshotRows()` de este módulo para leer
 * el archivo en las pantallas públicas.
 *
 * Es pura y se exporta para comprobar los tres casos sin base de datos.
 */
export function resolvePublishedRuleSetVersion(
  activeHasRows: boolean,
  previousMax: number | null,
): number {
  if (activeHasRows) {
    return RULESET_VERSION;
  }

  if (previousMax !== null) {
    return previousMax;
  }

  return RULESET_VERSION;
}

/** Ventana de la edición saliente que se congela. */
export type EditionArchive = {
  windowFrom: Date;
  windowTo: Date;
};

/**
 * La edición saliente que hay que archivar al publicar una ventana nueva, o `null`.
 *
 * `publishedWindow` es la ventana que estaba **publicada explícitamente** en
 * `Setting["scoring.ruleset"]` (`publishedRulesetWindow()`), no el `window` que
 * devuelve `readRuleset()` cuando no hay fila: la ventana de prueba del código no es
 * una edición que haya existido y no se archiva. Archiva solo si la edición ya
 * terminó (`editionEnded()`), tiene `to` y el inicio nuevo es distinto del guardado.
 *
 * Es pura y se exporta para comprobar los casos sin base de datos.
 */
export function editionSnapshotToCapture(
  publishedWindow: ScoringWindow | null,
  nextFrom: string,
  now: Date,
): EditionArchive | null {
  if (publishedWindow === null || publishedWindow.to === null) {
    return null;
  }

  if (!editionEnded(publishedWindow, now)) {
    return null;
  }

  if (nextFrom === publishedWindow.from) {
    return null;
  }

  return {
    windowFrom: new Date(publishedWindow.from),
    windowTo: new Date(publishedWindow.to),
  };
}

/** Cliente con las tres tablas que necesita la captura (`db` o una `tx`). */
export type EditionSnapshotClient = Pick<
  Prisma.TransactionClient,
  "playerScore" | "editionSnapshot" | "setting"
>;

/**
 * La versión de reglas que está publicando la clasificación ahora mismo.
 *
 * Misma decisión que `getStandings()`: basta con saber si la activa tiene alguna
 * fila (un `findFirst`, no un conteo), y solo si no la tiene se pregunta por la
 * anterior más alta con filas —un `aggregate` con `_max` que el índice
 * `(ruleSetVersion, rank)` resuelve sin recorrer la tabla—.
 */
async function publishedRuleSetVersion(client: EditionSnapshotClient): Promise<number> {
  const activeRow = await client.playerScore.findFirst({
    where: { ruleSetVersion: RULESET_VERSION },
    select: { playerId: true },
  });

  const previousMax =
    activeRow === null
      ? (
          await client.playerScore.aggregate({
            where: { ruleSetVersion: { lt: RULESET_VERSION } },
            _max: { ruleSetVersion: true },
          })
        )._max.ruleSetVersion
      : null;

  return resolvePublishedRuleSetVersion(activeRow !== null, previousMax);
}

/**
 * Las filas de `PlayerScore` de una versión, en el orden de presentación.
 *
 * Mismo `orderBy` que `readStandingRows()` (`src/lib/public.ts`): `rank`
 * ascendente con desempate por `profileId` ascendente, para que el orden de la
 * consulta y el del documento congelado coincidan.
 */
async function readSnapshotSourceRows(
  ruleSetVersion: number,
  client: EditionSnapshotClient,
): Promise<SnapshotSourceRow[]> {
  return client.playerScore.findMany({
    where: { ruleSetVersion },
    orderBy: [{ rank: "asc" }, { player: { profileId: "asc" } }],
    select: SNAPSHOT_SELECT,
  });
}

/**
 * Congela la clasificación que la web está mostrando en este instante.
 *
 * Se llama **antes** de que `recomputeScores()` borre las filas de `PlayerScore`
 * al empezar una edición nueva: después ya no habría nada que archivar. Lee las
 * filas de la versión publicada (la misma que resolvería `getStandings()`), el
 * nombre de la configuración de edición (`edition.config.name`, que es el nombre
 * que la web enseña) y hace `upsert` por `windowFrom`:
 *
 * - En `create` escribe todos los campos; `capturedAt` cae en su valor por
 *   defecto (`now()`).
 * - En `update` (re-captura de la misma ventana) reescribe `name`, `windowTo`,
 *   `rows` y `capturedAt` con el instante nuevo.
 *
 * Archiva incluso con `rows: []`: eso solo ocurre si ninguna versión tiene filas,
 * y guardarlo deja constancia de que la edición existió y de cuándo se capturó.
 * No filtra por `Player.status` —copia exactamente las filas que la clasificación
 * pública mostraba— ni escribe `AdminAction` ni ningún otro rastro: el archivo es
 * una foto, no una acción de administración.
 *
 * Acepta el cliente para participar en la transacción de quien llama: la captura y
 * la escritura de la ventana nueva (el `upsert` de `Setting["scoring.ruleset"]`) van
 * en la misma transacción, o no va ninguna. El recálculo de la clasificación corre
 * después, solo si la escritura se confirmó. Si no se pasa cliente, usa `db`.
 */
export async function captureEditionSnapshot(
  edition: { windowFrom: Date; windowTo: Date },
  client: EditionSnapshotClient = db,
): Promise<void> {
  const ruleSetVersion = await publishedRuleSetVersion(client);
  const sourceRows = await readSnapshotSourceRows(ruleSetVersion, client);
  const config = await readEditionConfig(client);
  const rows = buildSnapshotRows(sourceRows);

  // El viaje por JSON es la convención del repo para columnas `Json`
  // (`toInputJson` en src/lib/edition.ts): falla ruidosamente si se cuela un
  // `undefined` en vez de guardarlo como `null` sin que nadie se entere. Aquí el
  // cast es a `Prisma.InputJsonValue` y no a `InputJsonObject` porque `rows` es
  // un array, y `InputJsonObject` modela un objeto.
  const rowsJson = JSON.parse(JSON.stringify(rows)) as Prisma.InputJsonValue;

  await client.editionSnapshot.upsert({
    where: { windowFrom: edition.windowFrom },
    create: {
      windowFrom: edition.windowFrom,
      name: config.name,
      windowTo: edition.windowTo,
      rows: rowsJson,
    },
    update: {
      name: config.name,
      windowTo: edition.windowTo,
      rows: rowsJson,
      capturedAt: new Date(),
    },
  });
}
