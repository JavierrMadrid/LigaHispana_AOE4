import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ObjectKind, ObjectiveProgressKind, PlayerStatus } from "@/generated/prisma/enums";
import { CIVILIZATION_DIRECTORY, civilizationFile, objectiveCivilization } from "@/lib/civs";
import { db } from "@/lib/db";
import { divisionFromRankLevel, subdivisionNumber } from "@/lib/divisions";
import {
  readObjectBadges,
  type ObjectBadge,
  type ObjectBadgeOrigin,
  type ObjectBadgeRole,
} from "@/lib/object-badges";
import { objectiveMaxProgress } from "@/lib/objective-progress";
import {
  IMPARABLE_ID,
  OBJECTIVE_DEFINITIONS,
  VICTORIAS_ID,
  objectiveRepeatable,
  type ObjectiveDefinition,
} from "@/lib/objectives";
import { OBJECT_CATALOG, objectPenaltyText } from "@/lib/objects";
import {
  objectiveLookup,
  resolveStandingsVersion,
  splitStandingPoints,
  type StandingObjective,
} from "@/lib/public";
import { windowBounds } from "@/lib/ranked-match";
import { RULESET_VERSION, readRuleset, type ScoringRuleset } from "@/lib/scoring";
import { readMapPool } from "@/lib/settings";

/**
 * La API pública del overlay (`/api/v0`).
 *
 * Es la cara de los datos que el overlay de stream pinta encima del juego: qué
 * participantes hay y qué objetivos reparte el torneo, con lo justo para dibujar
 * una tarjeta. No es la API de la web ni la de administración: aquí no hay
 * sesión, ni Server Actions, ni datos de nadie que no esté aprobado.
 *
 * ## Qué se publica y qué no
 *
 * Solo lo que el overlay necesita para pintar: `id`, `alias`, país y avatar de
 * cada participante, y el catálogo de objetivos con sus puntos, su forma de cobro,
 * su métrica y su icono. Ni correos, ni canales, ni el desglose de puntos, ni la
 * clasificación (esa es otra ruta de esta API). Todo sale de `Player` con
 * `status: APPROVED`, que es la misma cohorte que publica la clasificación.
 *
 * ## Por qué el módulo es `server-only`
 *
 * Porque los lectores hablan con la base de datos y el catálogo de objetivos
 * (`src/lib/objectives.ts`) ya es de servidor. Lo que sí es puro —tipos,
 * parsers, mapeadores y la forma de las respuestas— vive aquí y se prueba en
 * `tests/unit/lib/overlay-api.test.ts` sin base de datos; los lectores se
 * comprueban con la API en marcha.
 *
 * ## Las cabeceras
 *
 * El overlay corre en un navegador de la organización, en otro origen (OBS, una
 * página local, un panel de control), así que la respuesta lleva CORS abierto.
 * Se puede abrir sin riesgo porque **no hay credenciales**: ni cookies, ni
 * `Authorization`, y `Access-Control-Allow-Credentials` no aparece, así que el
 * navegador no manda la sesión de nadie aunque la tuviera. Los datos son
 * públicos por definición: son los mismos que enseña la web.
 *
 * `Cache-Control: no-store` es deliberado: el overlay se refresca solo y espera
 * el estado del torneo de este momento, no el de hace cinco minutos. Cachear una
 * lista de participantes u objetivos que la organización puede cambiar desde el
 * panel sería enseñar el torneo de antes.
 */

/* -------------------------------------------------------------------------- */
/* Contrato                                                                    */
/* -------------------------------------------------------------------------- */

/** Un participante del torneo, en lo que el overlay necesita. */
export type OverlayParticipante = {
  /**
   * `Player.profileId` de AoE4World como cadena.
   *
   * Viaja como texto y no como número porque es un identificador, no una
   * cantidad: el overlay lo usa para cruzar datos y compararlo consigo mismo, y
   * un `Number` grande perdería precisión en cuanto alguien lo tocara.
   */
  id: string;
  /** Nombre con el que compite (`Player.name`). */
  alias: string;
  /**
   * País con el rótulo canónico del torneo (`Player.country`), o `null` si no
   * consta.
   *
   * No es un código ISO: es el mismo texto que siembra la organización en la
   * lista de países, para que el overlay pueda enseñarlo tal cual.
   */
  pais: string | null;
  /**
   * URL del avatar (`Player.avatarUrl`), o `null` si no hay o no se ha
   * sincronizado.
   *
   * Se publica porque la tarjeta del ranking del overlay lo pinta; quien no
   * tenga avatar dibuja un monograma, y por eso `null` es la respuesta correcta
   * y no una URL vacía.
   */
  avatar_url: string | null;
};

/** Un objetivo del catálogo, en lo que el overlay necesita para pintarlo. */
export type OverlayObjetivo = {
  id: string;
  nombre: string;
  descripcion: string;
  /**
   * URL absoluta del icono, o cadena vacía si el objetivo no tiene asset.
   *
   * Solo los objetivos de civilización (`masterizando-*`, `lider-*`,
   * `acolito-*`) tienen imagen: es la del juego de esa civilización. Los demás
   * se dibujan con el glifo que elija el overlay, y por eso el campo vacío es la
   * respuesta correcta y no un `null` ni una URL rota.
   */
  icono_url: string;
  /**
   * Puntos que otorga el objetivo con la regla activa.
   *
   * En `victorias` es el precio **por victoria** (`ruleset.pointsPerWin`), no un
   * premio único: el objetivo se repite con cada victoria.
   */
  puntos: number;
  /**
   * Lo que paga **por unidad** un objetivo repetible, o `null` si no paga por
   * unidad (metas y competiciones).
   *
   * `puntos` no sirve para esto: en `imparable` y los `maestro-<civ>` publica el
   * tope (14 y 5), no lo que entra cada día o cada victoria. El overlay lo usa
   * para la tarjeta de recompensa, que enseña lo que acaba de dar el evento.
   */
  puntos_por_unidad: number | null;
  /**
   * ¿El objetivo se posee y se pierde?
   *
   * `true` en las competiciones (un único poseedor, que cambia si alguien
   * adelanta) y `false` en los logros, que una vez cumplidos no se des-cumplen.
   */
  volatil: boolean;
  /** ¿Se puede cobrar más de una vez? (`victorias`, `imparable`). */
  repetible: boolean;
  /**
   * Métrica que decide el progreso o el poseedor: `partidas`, `victorias`,
   * `racha`, `racha-partidas`, `dias`, `civilizaciones`, `mapas` o
   * `subobjetivos`.
   *
   * El overlay la usa para componer las unidades del progreso («6 victorias»,
   * «6/14 días»). Se publica como cadena y no como enum para que el contrato no
   * obligue a desplegar el overlay a la vez que el catálogo.
   */
  metrica: string;
  /**
   * Tope de progreso, o `null` si no lo tiene.
   *
   * `null` en las **competiciones** (no se progresa hacia ellas, se poseen) y en
   * `victorias` (paga por unidad y no se completa nunca). En los logros con tope
   * es su umbral y en `por-tierra-y-agua`, el tamaño del pool activo, que solo se
   * conoce al calcular. Un `null` no es un cero: es "no hay tope".
   */
  max_progreso: number | null;
};

/**
 * Los puntos de una fila de la clasificación, repartidos como los publica la web.
 *
 * `volatiles` son los de las competiciones, que se poseen y se pierden, y
 * `permanentes` los de los logros, que una vez cobrados no se pierden. La suma es
 * siempre el total de la fila, también con un desglose ausente o de otra versión
 * (ver `splitStandingPoints`).
 */
export type OverlayPuntos = { volatiles: number; permanentes: number };

/**
 * La ladder del jugador, tal y como la pinta el overlay.
 *
 * `liga` es el id de división en español (`plata`, `oro`…), el mismo vocabulario
 * que usa la web, y `division` el subrango 1..3 dentro de ella.
 */
export type OverlayRango = { puntos: number; liga: string; division: number };

/** Un cambio de progreso de un objetivo, en el feed de un participante. */
export type OverlayEventoObjetivo = {
  /** `cumplido` lo logró, `perdido` dejó de poseerlo y `progresado` avanzó. */
  tipo: "cumplido" | "perdido" | "progresado";
  /** Instante del recálculo que lo detectó, en ISO 8601 con zona. */
  fechahora: string;
  /** Progreso propio y, en un `perdido`, el valor del nuevo poseedor. */
  progreso: { propio: number; ajeno?: number };
  /** Repetición del objetivo repetible (`victorias`, `imparable`), si la hay. */
  repeticion?: number;
};

/**
 * Un evento del feed ordenado de `/eventos`.
 *
 * Es el mismo evento de `eventos_objetivos` más el id del objetivo que lo
 * produjo: en el mapa la clave hace ese papel, pero una lista necesita llevar el
 * id dentro. El overlay lo usa para los últimos objetivos y para saber qué
 * claves ya ha visto.
 */
export type OverlayEventoObjetivoListado = OverlayEventoObjetivo & {
  /** Id del objetivo al que pertenece el evento. */
  objetivo_id: string;
};

/**
 * Un evento del feed de objetos de `/objetos`.
 *
 * Es lo que la tarjeta del overlay anima: recibir un objeto, lanzarlo para que se
 * aplique al rival y lanzarlo para que se devuelva. El `id` prefija el origen
 * (`award:` o `throw:`) para que un premio y un lanzamiento no puedan chocar
 * aunque compartan instante, y el `contrario` viaja ya resuelto para que el
 * overlay no tenga que cruzar ids.
 */
export type OverlayObjetoEvento = {
  /** `award:<ObjectAward.id>` o `throw:<ObjectThrow.id>`. */
  id: string;
  /** `recibido`, `lanzado` o `devuelto`. */
  tipo: OverlayObjetoEventoTipo;
  /** Instante del evento, en ISO 8601 con zona. */
  fechahora: string;
  /** El objeto del evento: el enum del schema en minúsculas y su nombre de catálogo. */
  objeto: { id: string; nombre: string };
  /**
   * Texto de la desventaja que le tocó al objeto, o cadena vacía si el
   * `penaltyId` guardado ya no está en el catálogo.
   *
   * Vacío y no `null` porque la tarjeta pinta la línea tal cual: un `null` la
   * obligaría a decidir entre no enseñarla o enseñar un id.
   */
  desventaja: string;
  /**
   * El otro jugador del evento, o `null`.
   *
   * Es el lanzador en un `recibido` por lanzamiento y el objetivo en un
   * `lanzado` o un `devuelto`; en el premio del día no hay contrario y vale
   * `null`. También vale `null` si la fila del jugador ya no existe: los ids de
   * `ObjectAward` y `ObjectThrow` son cadenas sueltas y sobreviven al borrado
   * del participante.
   */
  contrario: { alias: string; pais: string | null } | null;
};

/** Los tres sentidos de un evento de objeto. */
export type OverlayObjetoEventoTipo = "recibido" | "lanzado" | "devuelto";

/**
 * Un objeto **activo** de una fila de la clasificación, en la forma pública.
 *
 * Es la traducción del tipo interno `ObjectBadge` (que se queda como está, porque
 * lo comparte `StandingRow` en la web) a los nombres y a la forma del resto de esta
 * API: `objeto` con el id en minúsculas de `/objetos`, `rol` en español y la
 * desventaja con su **texto**, igual que `GET /api/v0/objetos`. El id del catálogo
 * no sale: es lo que se guarda, no lo que se publica.
 */
export type OverlayObjetoActivo = {
  /** Id del objeto: `reliquia`, `moneda` o `monumento`, como en `/objetos`. */
  objeto: OverlayObjetoId;
  /** `lanzable` si todavía puede tirarlo; `desventaja` si lo porta pendiente. */
  rol: "lanzable" | "desventaja";
  /**
   * De dónde le viene al portador actual: `ganado` si es el ganador original (lo
   * tenga sin lanzar o se le haya devuelto) y `recibido` si se lo lanzaron.
   */
  origen: OverlayObjetoOrigen;
  /**
   * Texto de la desventaja del catálogo, como en `/objetos`.
   *
   * `""` si el id guardado ya no está en el catálogo y también si el premio todavía
   * no tiene ninguna asignada: `null` y una redacción retirada se publican igual,
   * porque en los dos casos no hay texto que enseñar.
   */
  desventaja: string;
};

/** El origen del objeto respecto a su portador actual, en los nombres del contrato. */
export type OverlayObjetoOrigen = "ganado" | "recibido";

/** Los dos papeles, del tipo interno al nombre del contrato. */
const OVERLAY_OBJETO_ROL: Record<ObjectBadgeRole, OverlayObjetoActivo["rol"]> = {
  throwable: "lanzable",
  disadvantage: "desventaja",
};

/** Los dos orígenes, del tipo interno al nombre del contrato. */
const OVERLAY_OBJETO_ORIGEN: Record<ObjectBadgeOrigin, OverlayObjetoOrigen> = {
  won: "ganado",
  received: "recibido",
};

/**
 * Los objetos activos de una fila → la forma pública de `objetos`.
 *
 * Puro y aparte de `overlayStanding` para poder probarlo sin base de datos. El
 * orden lo trae ya el mapeo interno (el del catálogo, con la desventaja antes que el
 * lanzable cuando coinciden en tipo), así que aquí no se reordena ni se deduplica
 * nada. El texto sale de `objectPenaltyText()`, la misma resolución
 * que usa el feed de eventos: una redacción nueva no reescribe el histórico y un id
 * que el catálogo ya no tiene no se inventa.
 */
export function overlayObjetosActivos(
  objects: readonly ObjectBadge[],
): OverlayObjetoActivo[] {
  return objects.map((badge) => ({
    objeto: OVERLAY_OBJETO_ID[badge.kind],
    rol: OVERLAY_OBJETO_ROL[badge.role],
    origen: OVERLAY_OBJETO_ORIGEN[badge.origin],
    desventaja: overlayPenaltyText(badge.kind, badge.penaltyId),
  }));
}

/**
 * Una fila de la clasificación del overlay.
 *
 * `eventos_objetivos` solo viaja en el participante solicitado: los vecinos son
 * contexto de posición y llevan el mapa vacío, porque el feed de cada uno es una
 * consulta aparte y el overlay no lo pinta.
 */
export type OverlayClasificacion = {
  /** `Player.profileId` como cadena, igual que en `/participantes`. */
  id: string;
  posicion: number;
  partidas: number;
  puntos: OverlayPuntos;
  /** `null` si el jugador no tiene ladder: sin ELO o sin subdivisión conocida. */
  rango: OverlayRango | null;
  victorias: number;
  derrotas: number;
  /** Racha firmada del torneo; `null` sin partidas. Nunca 0. */
  racha: number | null;
  /** Último evento por objetivo; vacío en los vecinos. */
  eventos_objetivos: Record<string, OverlayEventoObjetivo>;
  /**
   * Objetos **activos** del jugador (issue 243): el objeto, el papel y la
   * desventaja con su id.
   *
   * A diferencia de `eventos_objetivos`, viaja en **todas** las filas: el vecino
   * también enseña su icono, porque la tarjeta pinta su posición en la tabla. Vacío
   * si no tiene ninguno.
   */
  objetos: OverlayObjetoActivo[];
};

/** Una fila de `PlayerScore` con lo que publica la clasificación del overlay. */
export type OverlayStandingSource = {
  rank: number;
  total: number;
  wins: number;
  matches: number;
  streak: number | null;
  breakdown: unknown;
  player: { id: string; profileId: number; elo: number | null; rankLevel: string | null };
};

/** Una fila de `ObjectiveProgressEvent`, sin el jugador ni la edición. */
export type OverlayProgressEventSource = {
  objectiveId: string;
  kind: ObjectiveProgressKind;
  at: Date;
  ownValue: number;
  otherValue: number | null;
  repetition: number | null;
};

/** Una fila de `ObjectiveProgressState`, sin el jugador ni la edición. */
export type OverlayObjectiveStateSource = {
  objectiveId: string;
  value: number;
  completed: boolean;
  repetition: number | null;
  updatedAt: Date;
};

/** Una fila de `ObjectAward` en lo que publica el feed de objetos (el premio del día). */
export type OverlayObjectAwardSource = {
  id: string;
  kind: ObjectKind;
  penaltyId: string;
  createdAt: Date;
};

/** Una fila de `ObjectThrow` con el objeto que se lanzó, en lo que publica el feed. */
export type OverlayObjectThrowSource = {
  id: string;
  /** `Player.id` del lanzador: el portador en el momento del lanzamiento. */
  fromId: string;
  /** `Player.id` del objetivo del lanzamiento. */
  toId: string;
  at: Date;
  returned: boolean;
  /** El objeto lanzado: de él salen el nombre y la desventaja. */
  award: { kind: ObjectKind; penaltyId: string };
};

/** Un jugador contrario, ya resuelto contra `Player`. */
export type OverlayObjectOpponent = {
  id: string;
  name: string;
  country: string | null;
};

/** Cuerpo de una respuesta de error, con un código estable para el overlay. */
export type OverlayError = {
  /** Identificador del error, en `snake_case` y sin traducir. */
  codigo: string;
  /** Frase en español para enseñar tal cual. */
  mensaje: string;
};

/* -------------------------------------------------------------------------- */
/* Respuestas                                                                  */
/* -------------------------------------------------------------------------- */

const OVERLAY_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Accept, Content-Type",
  "Cache-Control": "no-store",
};

/** Respuesta JSON de la API, con las cabeceras del overlay. */
export function overlayJson(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: OVERLAY_HEADERS });
}

/**
 * Respuesta de error de la API.
 *
 * El `codigo` es lo que el overlay compara y el `mensaje` lo que puede enseñar:
 * separar los dos evita que un cambio de copy rompa a quien consume la API.
 */
export function overlayError(codigo: string, mensaje: string, status: number): Response {
  const body: OverlayError = { codigo, mensaje };

  return overlayJson(body, status);
}

/**
 * Respuesta al `preflight` de CORS (`OPTIONS`).
 *
 * El navegador la pide antes de un `GET` con cabeceras que no son simples; el
 * cuerpo va vacío porque el 204 no lleva ninguno.
 */
export function overlayPreflight(): Response {
  return new Response(null, { status: 204, headers: OVERLAY_HEADERS });
}

/* -------------------------------------------------------------------------- */
/* Parámetros                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * El `?id=` de `/participantes`, ya interpretado.
 *
 * Tres estados y no dos porque "no venía" y "venía mal" no son lo mismo: sin
 * `id` se publica la lista entera y con un `id` ilegible se responde 400. Un
 * `null` que significara las dos cosas obligaría a repetir la comprobación en
 * cada ruta.
 */
export type OverlayProfileIdParam =
  | { status: "absent" }
  | { status: "invalid" }
  | { status: "ok"; value: number };

/**
 * Forma canónica de un `profileId` en la URL: de 1 a 10 dígitos y sin ceros a la
 * izquierda.
 *
 * Un `profileId` de AoE4World es un entero positivo, así que `0`, `007` y `abc`
 * no son "casi válidos": son otra cosa. Rechazarlos aquí evita que `Number()`
 * acepte `"  12 "`, `"1e3"` o `"0x10"`, que convertirían en una consulta a la
 * base algo que nadie ha pedido.
 */
const OVERLAY_PROFILE_ID_PATTERN = /^[1-9]\d{0,9}$/;

export function readOverlayProfileId(value: string | null): OverlayProfileIdParam {
  if (value === null) {
    return { status: "absent" };
  }

  if (!OVERLAY_PROFILE_ID_PATTERN.test(value)) {
    return { status: "invalid" };
  }

  const id = Number(value);

  // El patrón ya acota a 10 dígitos, muy por debajo de `MAX_SAFE_INTEGER`; la
  // comprobación se queda para que el tipo no dependa de que el patrón no cambie.
  if (!Number.isSafeInteger(id)) {
    return { status: "invalid" };
  }

  return { status: "ok", value: id };
}

/**
 * El `?limite=` de los feeds con recorte (`/eventos` y `/objetos`), ya
 * interpretado.
 *
 * Mismos tres estados que el resto de parámetros: sin parámetro se aplica el
 * valor por defecto de cada ruta (3 en `/eventos`, 10 en `/objetos`), un valor
 * ilegible responde 400 y uno válido acota la respuesta. La forma canónica es un
 * entero de 1 a 20 sin ceros a la izquierda: `01` no es "casi 1", es otra cadena.
 */
export type OverlayLimitParam =
  | { status: "absent" }
  | { status: "invalid" }
  | { status: "ok"; value: number };

/** Límite por defecto y máximo del feed de eventos. */
export const OVERLAY_EVENTS_DEFAULT_LIMIT = 3;
export const OVERLAY_EVENTS_MAX_LIMIT = 20;

/**
 * Límite por defecto del feed de objetos.
 *
 * Es 10 y no 3 porque la tarjeta anima la secuencia, no el último hito: con tres
 * eventos se queda sin arco. El máximo es el mismo de toda la API
 * (`OVERLAY_EVENTS_MAX_LIMIT`), que es el que acota `readOverlayLimit()`.
 */
export const OVERLAY_OBJECTS_DEFAULT_LIMIT = 10;

/** Forma canónica del límite: `1`–`9`, `10`–`20`, sin ceros a la izquierda. */
const OVERLAY_LIMIT_PATTERN = /^(?:[1-9]|1\d|20)$/;

export function readOverlayLimit(value: string | null): OverlayLimitParam {
  if (value === null) {
    return { status: "absent" };
  }

  if (!OVERLAY_LIMIT_PATTERN.test(value)) {
    return { status: "invalid" };
  }

  return { status: "ok", value: Number(value) };
}

/** El `?desde=` de la API, ya interpretado (mismos tres estados que el `id`). */
export type OverlayDesdeParam =
  | { status: "absent" }
  | { status: "invalid" }
  | { status: "ok"; value: Date };

/**
 * ISO 8601 **con hora y con zona**, que es lo único que no deja dudas.
 *
 * La zona es obligatoria a propósito: `2026-10-24T14:30:00` sin zona la
 * interpreta cada runtime en la suya (JavaScript la lee como hora local, otros
 * lenguajes como UTC), así que la misma URL diría dos instantes distintos. Los
 * segundos y la fracción de segundo son opcionales, y el offset admite `Z` o
 * `±HH:MM`.
 */
const OVERLAY_DESDE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export function readOverlayDesde(value: string | null): OverlayDesdeParam {
  if (value === null) {
    return { status: "absent" };
  }

  const match = OVERLAY_DESDE_PATTERN.exec(value);

  if (match === null) {
    return { status: "invalid" };
  }

  // `new Date()` **no** valida el calendario: `2026-02-30` lo acepta y lo
  // convierte en el 2 de marzo. El día se comprueba contra el mes antes de
  // construir la fecha, y el `NaN` final se queda como red de seguridad por si
  // algún runtime se pone creativo con un valor que aquí parece correcto.
  if (!isRealDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
    return { status: "invalid" };
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return { status: "invalid" };
  }

  return { status: "ok", value: date };
}

/** ¿El año, mes y día forman una fecha del calendario? */
function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }

  return day <= daysInMonth(year, month);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }

  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/* -------------------------------------------------------------------------- */
/* Mapeadores                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Filas de `Player` → participantes del overlay.
 *
 * Puro y aparte del lector para poder probarlo sin base de datos: lo único que
 * hace es elegir los nombres del contrato (`profileId` → `id`, `name` → `alias`,
 * `country` → `pais`, `avatarUrl` → `avatar_url`) y convertir el identificador a
 * cadena.
 */
export function overlayParticipants(
  rows: readonly {
    profileId: number;
    name: string;
    country: string | null;
    avatarUrl: string | null;
  }[],
): OverlayParticipante[] {
  return rows.map((row) => ({
    id: String(row.profileId),
    alias: row.name,
    pais: row.country,
    avatar_url: row.avatarUrl,
  }));
}

/**
 * Catálogo de objetivos → objetivos del overlay, con la regla activa aplicada.
 *
 * Respeta el orden de `definitions`, que es el de presentación del catálogo, y
 * salta los objetivos **desactivados** por la organización: uno apagado no se
 * computa, no reparte puntos y no debe aparecer en el overlay, igual que no
 * aparece en `/objetivos`.
 *
 * `origin` es el origen de la petición (`https://liga.example`), del que se
 * compone la URL absoluta del icono: el overlay corre en otra página y una ruta
 * relativa como `/imagenes/...` apuntaría a su propio servidor, no al nuestro.
 */
export function overlayObjectives(
  definitions: readonly ObjectiveDefinition[],
  ruleset: ScoringRuleset,
  mapPoolSize: number,
  origin: string,
): OverlayObjetivo[] {
  const desactivados = new Set(ruleset.disabledObjectives);
  const base = trimTrailingSlash(origin);
  const objetivos: OverlayObjetivo[] = [];

  for (const definition of definitions) {
    if (desactivados.has(definition.id)) {
      continue;
    }

    objetivos.push({
      id: definition.id,
      nombre: definition.label,
      descripcion: definition.description,
      icono_url: objectiveIconUrl(definition.id, base),
      puntos: objectivePoints(definition, ruleset),
      puntos_por_unidad: objectivePointsPerUnit(definition, ruleset),
      volatil: definition.kind === "competition",
      repetible: objectiveRepeatable(definition.id),
      max_progreso: objectiveMaxProgress(definition, mapPoolSize),
      metrica: definition.metric,
    });
  }

  return objetivos;
}

/**
 * Puntos de un objetivo con la regla activa.
 *
 * `victorias` es la excepción y se resuelve **antes** que el override: paga
 * `ruleset.pointsPerWin` por victoria y su `points` del catálogo es documental,
 * así que un `ruleset.objectives["victorias"]` guardado a mano no puede abrir una
 * segunda verdad sobre lo que vale una victoria. El motor hace lo mismo.
 */
function objectivePoints(definition: ObjectiveDefinition, ruleset: ScoringRuleset): number {
  if (definition.id === VICTORIAS_ID) {
    return ruleset.pointsPerWin;
  }

  return ruleset.objectives[definition.id] ?? definition.points;
}

/**
 * Lo que paga un objetivo **por unidad**, o `null` si cobra de una vez.
 *
 * Son los dos repartos variables del catálogo: `victorias` paga
 * `ruleset.pointsPerWin` por victoria, e `imparable` paga 1 por día (su `puntos`
 * es el tope, no el precio). Los `maestro-<civ>` traen su `pointsPerUnit` en la
 * definición. El motor cobra con estas mismas reglas.
 */
function objectivePointsPerUnit(
  definition: ObjectiveDefinition,
  ruleset: ScoringRuleset,
): number | null {
  if (definition.id === VICTORIAS_ID) {
    return ruleset.pointsPerWin;
  }

  if (definition.id === IMPARABLE_ID) {
    return 1;
  }

  return definition.pointsPerUnit ?? null;
}

/**
 * URL absoluta del icono de un objetivo, o cadena vacía si no tiene.
 *
 * Solo la tienen los objetivos de civilización, y el asset es el del juego de esa
 * civilización: el mismo WebP que pinta `civilization-icon.tsx`, no una copia.
 * Una civilización sin fichero (un DLC que aún no tiene icono) devuelve vacío en
 * vez de una URL que daría 404.
 */
function objectiveIconUrl(objectiveId: string, origin: string): string {
  const civ = objectiveCivilization(objectiveId);

  if (civ === null) {
    return "";
  }

  const file = civilizationFile(civ);

  if (file === null) {
    return "";
  }

  return `${origin}${CIVILIZATION_DIRECTORY}/${file}`;
}

/** Quita **una** barra final del origen, para no acabar con `//imagenes`. */
function trimTrailingSlash(origin: string): string {
  return origin.endsWith("/") ? origin.slice(0, -1) : origin;
}

/** El vocabulario del evento en el contrato: el enum de Prisma, en minúsculas. */
const OVERLAY_EVENTO_TIPO: Record<ObjectiveProgressKind, OverlayEventoObjetivo["tipo"]> = {
  CUMPLIDO: "cumplido",
  PERDIDO: "perdido",
  PROGRESADO: "progresado",
};

/**
 * Un evento de progreso → un evento del overlay.
 *
 * Los opcionales solo aparecen cuando existen: `ajeno` es del `PERDIDO` y
 * `repeticion` de los repetibles, y publicarlos como `null` obligaría al overlay a
 * distinguir "no hay" de "vale cero" en un campo que no es una cantidad propia.
 */
export function overlayEventoObjetivo(
  event: OverlayProgressEventSource,
): OverlayEventoObjetivo {
  const evento: OverlayEventoObjetivo = {
    tipo: OVERLAY_EVENTO_TIPO[event.kind],
    fechahora: event.at.toISOString(),
    progreso: { propio: event.ownValue },
  };

  if (event.otherValue !== null) {
    evento.progreso.ajeno = event.otherValue;
  }

  if (event.repetition !== null) {
    evento.repeticion = event.repetition;
  }

  return evento;
}

/**
 * Un evento de progreso → un elemento del feed ordenado de `/eventos`.
 *
 * Reutiliza el mapeo del mapa y le añade el id del objetivo, que en el mapa era
 * la clave. No hay una segunda forma de construir un evento en este módulo: el
 * tipo, la fecha y los opcionales se resuelven una sola vez.
 */
export function overlayEventoObjetivoListado(
  event: OverlayProgressEventSource,
): OverlayEventoObjetivoListado {
  return { objetivo_id: event.objectiveId, ...overlayEventoObjetivo(event) };
}

/**
 * El feed de eventos de un jugador → el último evento de cada objetivo.
 *
 * El overlay pinta el **estado de ahora** de cada objetivo, no la secuencia
 * entera: de la historia solo interesa el último capítulo, y es el que dice si el
 * objetivo está cumplido, perdido o a medias. Por eso se ordena por `at`
 * ascendente y se queda el último de cada id.
 *
 * El desempate por `objectiveId` existe para que dos eventos del mismo instante
 * (la siembra de un recálculo escribe varios a la vez) den siempre el mismo mapa,
 * y se compara con `<`/`>` y no con `localeCompare` para no depender del idioma
 * del runtime.
 *
 * Los objetivos que no están activos se descartan: el overlay resuelve el id
 * contra `/objetivos`, y publicar uno que la organización ha apagado le dejaría un
 * evento que no puede pintar.
 */
export function overlayEventosObjetivos(
  events: readonly OverlayProgressEventSource[],
  activeObjectiveIds: ReadonlySet<string>,
  states: readonly OverlayObjectiveStateSource[],
): Record<string, OverlayEventoObjetivo> {
  const ordenados = events
    .filter((event) => activeObjectiveIds.has(event.objectiveId))
    .sort(compareProgressEvents);

  const ultimos: Record<string, OverlayEventoObjetivo> = {};

  for (const event of ordenados) {
    ultimos[event.objectiveId] = overlayEventoObjetivo(event);
  }

  return reconciliarEventosConEstado(ultimos, activeObjectiveIds, states);
}

/**
 * La foto publicada de un objetivo tiene que ser coherente con el estado actual.
 *
 * El feed es append-only y una bajada de progreso no deja evento: si una racha se
 * rompe, el último evento positivo de `imbatible` sigue diciendo 4 aunque su
 * estado actual sea 0 y `ObjectiveProgressState` ya no tenga fila. Publicar ese
 * evento viejo haría que el overlay pintara un progreso que ya no existe.
 *
 * Por eso se parte del último evento de cada objetivo y se reconcilia con el
 * estado de la edición:
 * - sin estado actual, un positivo histórico se descarta (el objetivo volvió a
 *   cero o se apagó); un `perdido` de competición se conserva, porque la pérdida
 *   sigue siendo cierta;
 * - con estado actual, si el último evento ya coincide en progreso y repetición
 *   (y su tipo no contradice el cumplimiento), se publica tal cual;
 * - si no coincide, se publica un evento con los valores actuales, reutilizando
 *   la `fechahora` del último evento para que su clave no cambie y no dispare una
 *   animación falsa, o `state.updatedAt` si no había evento previo.
 *
 * El resultado se ordena por id para no depender del orden de las filas.
 */
function reconciliarEventosConEstado(
  ultimos: Readonly<Record<string, OverlayEventoObjetivo>>,
  activeObjectiveIds: ReadonlySet<string>,
  states: readonly OverlayObjectiveStateSource[],
): Record<string, OverlayEventoObjetivo> {
  const estadoPorObjetivo = new Map<string, OverlayObjectiveStateSource>();

  for (const state of states) {
    if (activeObjectiveIds.has(state.objectiveId)) {
      estadoPorObjetivo.set(state.objectiveId, state);
    }
  }

  const ids = new Set([...Object.keys(ultimos), ...estadoPorObjetivo.keys()]);
  const reconciliados: Record<string, OverlayEventoObjetivo> = {};

  for (const id of [...ids].sort(compararIds)) {
    const evento = ultimos[id];
    const estado = estadoPorObjetivo.get(id);

    if (estado === undefined) {
      if (evento !== undefined && evento.tipo === "perdido") {
        reconciliados[id] = evento;
      }

      continue;
    }

    if (evento !== undefined && eventoCoincideConEstado(evento, estado)) {
      reconciliados[id] = evento;
      continue;
    }

    const reconciliado = eventoDesdeEstado(estado, evento);

    if (reconciliado !== null) {
      reconciliados[id] = reconciliado;
    }
  }

  return reconciliados;
}

/** ¿El último evento del feed ya describe el estado actual del objetivo? */
function eventoCoincideConEstado(
  evento: OverlayEventoObjetivo,
  estado: OverlayObjectiveStateSource,
): boolean {
  if (evento.progreso.propio !== estado.value) {
    return false;
  }

  if ((evento.repeticion ?? null) !== estado.repetition) {
    return false;
  }

  if (estado.completed) {
    return evento.tipo !== "perdido";
  }

  return evento.tipo !== "cumplido";
}

/**
 * Un evento con los valores del estado actual.
 *
 * `tipo` es `cumplido` si el estado está completo y `progresado` si solo hay
 * avance; un `perdido` previo se mantiene si la competición sigue sin poseerse,
 * conservando el `ajeno` que ya se publicó. `repeticion` solo viaja si el estado
 * la tiene (y nunca en un `perdido`, como manda el contrato).
 */
function eventoDesdeEstado(
  estado: OverlayObjectiveStateSource,
  previo: OverlayEventoObjetivo | undefined,
): OverlayEventoObjetivo | null {
  const tipo: OverlayEventoObjetivo["tipo"] = estado.completed
    ? "cumplido"
    : previo?.tipo === "perdido"
      ? "perdido"
      : "progresado";
  const propio = estado.completed ? Math.max(1, estado.value) : estado.value;

  if (tipo !== "perdido" && propio < 1) {
    return null;
  }

  const evento: OverlayEventoObjetivo = {
    tipo,
    fechahora: previo?.fechahora ?? estado.updatedAt.toISOString(),
    progreso: { propio: tipo === "perdido" ? Math.max(0, propio) : propio },
  };

  if (tipo === "perdido" && previo?.progreso.ajeno !== undefined) {
    evento.progreso.ajeno = previo.progreso.ajeno;
  }

  if (tipo !== "perdido" && estado.repetition !== null) {
    evento.repeticion = estado.repetition;
  }

  return evento;
}

/** Comparación de ids con `<`/`>` para no depender del locale. */
function compararIds(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

/**
 * La foto de `eventos_objetivos` de `/clasificacion`.
 *
 * `desde` se acepta por compatibilidad con los clientes que lo envían, pero se
 * ignora: el mapa es siempre la **foto actual completa** del jugador, para que el
 * overlay pueda retirar un objetivo que ya no tiene estado (una racha rota) en el
 * siguiente sondeo. Un recorte por fecha dejaría el mapa viejo a medias.
 */
export function overlayEventosClasificacion(
  events: readonly OverlayProgressEventSource[],
  activeObjectiveIds: ReadonlySet<string>,
  states: readonly OverlayObjectiveStateSource[],
  desde: Date | null = null,
): Record<string, OverlayEventoObjetivo> {
  void desde;

  return overlayEventosObjetivos(events, activeObjectiveIds, states);
}

/**
 * Los ids activos que tienen fila en `ObjectiveProgressState`: los únicos cuyos
 * eventos históricos positivos siguen siendo vigentes en `/eventos`.
 */
export function overlayObjetivosConEstado(
  activeObjectiveIds: ReadonlySet<string>,
  states: readonly Pick<OverlayObjectiveStateSource, "objectiveId">[],
): Set<string> {
  const vigentes = new Set<string>();

  for (const state of states) {
    if (activeObjectiveIds.has(state.objectiveId)) {
      vigentes.add(state.objectiveId);
    }
  }

  return vigentes;
}

/**
 * Los últimos eventos positivos de un jugador → el feed de `/eventos`.
 *
 * Solo publica objetivos con estado actual vigente: si una racha se rompió y su
 * estado desapareció, sus eventos positivos históricos ya no se celebran en el
 * feed inicial. Ordena de más reciente a más antiguo (desempate por id ascendente)
 * y recorta al límite pedido.
 */
export function overlayEventosPositivos(
  events: readonly OverlayProgressEventSource[],
  allowedObjectiveIds: ReadonlySet<string>,
  limit: number,
): OverlayEventoObjetivoListado[] {
  return [...events]
    .filter(
      (event) =>
        allowedObjectiveIds.has(event.objectiveId) &&
        (event.kind === ObjectiveProgressKind.CUMPLIDO ||
          event.kind === ObjectiveProgressKind.PROGRESADO),
    )
    .sort(compareProgressEventsDesc)
    .slice(0, Math.max(0, limit))
    .map(overlayEventoObjetivoListado);
}

/** Orden descendente del feed: instante y, a igualdad, id de objetivo ascendente. */
function compareProgressEventsDesc(
  a: OverlayProgressEventSource,
  b: OverlayProgressEventSource,
): number {
  const at = b.at.getTime() - a.at.getTime();

  if (at !== 0) {
    return at;
  }

  if (a.objectiveId === b.objectiveId) {
    return 0;
  }

  return a.objectiveId < b.objectiveId ? -1 : 1;
}

/** Orden del feed: por instante y, a igualdad, por id de objetivo. */
function compareProgressEvents(
  a: OverlayProgressEventSource,
  b: OverlayProgressEventSource,
): number {
  const at = a.at.getTime() - b.at.getTime();

  if (at !== 0) {
    return at;
  }

  if (a.objectiveId === b.objectiveId) {
    return 0;
  }

  return a.objectiveId < b.objectiveId ? -1 : 1;
}

/** Un evento de objeto antes de resolver el objeto y el contrario. */
type OverlayObjetoEventoBase = {
  id: string;
  tipo: OverlayObjetoEventoTipo;
  at: Date;
  kind: ObjectKind;
  penaltyId: string;
  /** `Player.id` del contrario, o `null` si el evento no tiene. */
  otherId: string | null;
};

/** El id de objeto del contrato público, en minúsculas, como en `/objetos`. */
export type OverlayObjetoId = "reliquia" | "moneda" | "monumento";

/** El id del objeto en el contrato: el enum del schema, en minúsculas. */
const OVERLAY_OBJETO_ID: Record<ObjectKind, OverlayObjetoId> = {
  RELIQUIA: "reliquia",
  MONEDA: "moneda",
  MONUMENTO: "monumento",
};

/**
 * Premios y lanzamientos de un jugador → el feed de objetos de `/objetos`.
 *
 * Puro y aparte del lector para poder probarlo sin base de datos: recibe las filas
 * ya filtradas por la edición y decide **qué se publica, con qué tipo y con qué
 * contrario**.
 *
 * | Fila | Condición | `tipo` | `contrario` |
 * |---|---|---|---|
 * | `ObjectThrow` | `toId = jugador` y `returned = false` | `recibido` | el lanzador |
 * | `ObjectThrow` | `toId = jugador` y `returned = true` | **no se publica** | — |
 * | `ObjectThrow` | `fromId = jugador` y `returned = false` | `lanzado` | el objetivo |
 * | `ObjectThrow` | `fromId = jugador` y `returned = true` | `devuelto` | el objetivo |
 * | `ObjectAward` | `winnerId = jugador` | `recibido` | `null` |
 *
 * Un lanzamiento que le llegó y se le devolvió **no se publica**: el objeto nunca
 * llegó a afectarle y quien vivió el intento fue el lanzador, que lo ve como
 * `devuelto`. El premio del día sí se publica aunque el objeto ya haya viajado: es
 * lo que ganó, y el feed es la historia de lo que le pasó a ese jugador.
 *
 * La fecha de un premio es su `createdAt` y no su `heldSince` a propósito:
 * `heldSince` es el `startedAt` de la partida que lo otorga, así que el premio se
 * fecharía en el pasado y el feed podría enseñarlo antes del evento que lo produce.
 *
 * El orden es **ascendente** por instante y, a igualdad, por `id`; se compara con
 * `<`/`>` y no con `localeCompare` para no depender del idioma del runtime. El
 * recorte a los últimos `limite` lo hace el lector, que es quien lo conoce.
 */
export function overlayObjetoEventos(
  playerId: string,
  awards: readonly OverlayObjectAwardSource[],
  throws: readonly OverlayObjectThrowSource[],
  opponents: ReadonlyMap<string, OverlayObjectOpponent>,
): OverlayObjetoEvento[] {
  const eventos: OverlayObjetoEventoBase[] = [];

  for (const award of awards) {
    eventos.push({
      id: `award:${award.id}`,
      tipo: "recibido",
      at: award.createdAt,
      kind: award.kind,
      penaltyId: award.penaltyId,
      otherId: null,
    });
  }

  for (const item of throws) {
    if (item.fromId === playerId) {
      eventos.push({
        id: `throw:${item.id}`,
        tipo: item.returned ? "devuelto" : "lanzado",
        at: item.at,
        kind: item.award.kind,
        penaltyId: item.award.penaltyId,
        otherId: item.toId,
      });
      continue;
    }

    // Un lanzamiento ajeno que se devolvió nunca llegó al jugador: la fila existe
    // porque la consulta trae los dos sentidos, pero no es un evento suyo.
    if (item.toId !== playerId || item.returned) {
      continue;
    }

    eventos.push({
      id: `throw:${item.id}`,
      tipo: "recibido",
      at: item.at,
      kind: item.award.kind,
      penaltyId: item.award.penaltyId,
      otherId: item.fromId,
    });
  }

  return eventos.sort(compareObjectEvents).map((evento) => ({
    id: evento.id,
    tipo: evento.tipo,
    fechahora: evento.at.toISOString(),
    objeto: {
      id: OVERLAY_OBJETO_ID[evento.kind],
      nombre: OBJECT_CATALOG[evento.kind].name,
    },
    desventaja: overlayPenaltyText(evento.kind, evento.penaltyId),
    contrario: objectOpponent(opponents, evento.otherId),
  }));
}

/** Orden del feed de objetos: por instante y, a igualdad, por id. */
function compareObjectEvents(a: OverlayObjetoEventoBase, b: OverlayObjetoEventoBase): number {
  const at = a.at.getTime() - b.at.getTime();

  if (at !== 0) {
    return at;
  }

  if (a.id === b.id) {
    return 0;
  }

  return a.id < b.id ? -1 : 1;
}

/**
 * Texto de la desventaja del catálogo, o cadena vacía si no hay o el id ya no está.
 *
 * La desventaja se guarda como id (`ObjectAward.penaltyId`) y se resuelve al
 * leer, como los objetivos: retocar una redacción no reescribe el histórico. Un id
 * que el catálogo ya no tiene no se inventa, y un premio **sin** desventaja tampoco
 * tiene texto: `null` y un id desconocido publican la misma cadena vacía, que es lo
 * que el contrato promete en los dos casos. Las desventajas **retiradas** sí tienen
 * texto (`RETIRED_PENALTY_TEXTS`): un premio histórico sigue siendo legible.
 */
function overlayPenaltyText(kind: ObjectKind, penaltyId: string | null): string {
  if (penaltyId === null) {
    return "";
  }

  return objectPenaltyText(kind, penaltyId) ?? "";
}

/**
 * El contrario resuelto, o `null` sin contrario o si su fila ya no existe.
 *
 * Se publica `alias` y `pais` con los nombres del contrato, los mismos de
 * `/participantes`; nada más del jugador.
 */
function objectOpponent(
  opponents: ReadonlyMap<string, OverlayObjectOpponent>,
  playerId: string | null,
): OverlayObjetoEvento["contrario"] {
  if (playerId === null) {
    return null;
  }

  const row = opponents.get(playerId);

  return row === undefined ? null : { alias: row.name, pais: row.country };
}

/**
 * Una fila de `PlayerScore` → una fila de la clasificación del overlay.
 *
 * Es puro y aparte del lector porque aquí se decide lo que se publica: el reparto
 * de puntos (`splitStandingPoints`, la misma función que la web), las derrotas por
 * resta, el identificador como cadena y la ladder ya resuelta. La racha se copia
 * tal cual: ya viene firmada del motor y `null` es "sin partidas", no un cero.
 *
 * `objects` llega ya resuelto por `readObjectBadges()` (la consulta batched del
 * lector) y aquí se traduce a la forma pública con `overlayObjetosActivos()`: el
 * origen es el mismo que el de la web, así que el overlay y la clasificación no
 * pueden discrepar de qué objeto tiene alguien. Lo que cambia es el nombre de los
 * campos, que en esta API van en español.
 */
export function overlayStanding(
  row: OverlayStandingSource,
  lookup: ReadonlyMap<string, StandingObjective>,
  eventos: Record<string, OverlayEventoObjetivo>,
  objects: readonly ObjectBadge[] = [],
): OverlayClasificacion {
  const points = splitStandingPoints(row.total, row.breakdown, lookup);

  return {
    id: String(row.player.profileId),
    posicion: row.rank,
    partidas: row.matches,
    puntos: { volatiles: points.pointsByCompetitions, permanentes: points.pointsByAchievements },
    rango: overlayRango(row.player),
    victorias: row.wins,
    derrotas: row.matches - row.wins,
    racha: row.streak,
    eventos_objetivos: eventos,
    objetos: overlayObjetosActivos(objects),
  };
}

/**
 * La ladder de un jugador, o `null` si no está clasificado.
 *
 * Hacen falta las tres piezas: el ELO como cifra, la división del catálogo y el
 * número de subdivisión. Un jugador sin ladder no tiene ELO ni `rankLevel`, y un
 * `rankLevel` sin subrango (`gold`) resuelve la división pero no el número; en los
 * dos casos el overlay no puede pintar un rango completo y la respuesta correcta es
 * no pintar ninguno, no inventarle el subrango.
 */
function overlayRango(player: OverlayStandingSource["player"]): OverlayRango | null {
  if (player.elo === null) {
    return null;
  }

  const liga = divisionFromRankLevel(player.rankLevel);
  const division = subdivisionNumber(player.rankLevel);

  if (liga === null || division === null) {
    return null;
  }

  return { puntos: player.elo, liga, division };
}

/**
 * El participante solicitado y sus vecinos de clasificación, en orden de posición.
 *
 * `above` y `below` llegan de más cercano a más lejano, así que el recorte es el
 * de la ventana que se pinta: sin nadie por delante se enseñan los dos siguientes,
 * sin nadie por detrás los dos anteriores, y con los dos lados solo el inmediato de
 * cada uno. Un empate de posición no cambia nada: el vecino es el de al lado en el
 * orden publicado, no el de la misma puntuación.
 */
export function overlayNeighborhood(
  requested: OverlayClasificacion,
  above: readonly OverlayClasificacion[],
  below: readonly OverlayClasificacion[],
): OverlayClasificacion[] {
  if (above.length === 0) {
    return [requested, ...below.slice(0, 2)];
  }

  if (below.length === 0) {
    return [...above.slice(0, 2).reverse(), requested];
  }

  return [above[0], requested, below[0]];
}

/* -------------------------------------------------------------------------- */
/* Lectores                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Los ids del catálogo que siguen activos con la regla dada.
 *
 * Es el filtro que comparten la clasificación y el feed de eventos: un objetivo
 * apagado por la organización no se publica, ni en el mapa ni en la lista. Se
 * construye desde `ruleset.disabledObjectives` y no al revés porque el catálogo
 * es la fuente del orden y de los ids conocidos.
 */
function activeObjectiveIds(ruleset: ScoringRuleset): Set<string> {
  const desactivados = new Set(ruleset.disabledObjectives);

  return new Set(
    OBJECTIVE_DEFINITIONS.filter((definition) => !desactivados.has(definition.id)).map(
      (definition) => definition.id,
    ),
  );
}

/**
 * Participantes aprobados, o solo uno si se pide por `profileId`.
 *
 * La consulta filtra por estado en la base y no en memoria: un participante
 * pendiente o expulsado no se publica, y traerlo para descartarlo después sería
 * leer datos que no salen de aquí. Se ordena por `profileId` porque el contrato
 * promete un orden estable y el overlay no tiene por qué ordenar nada.
 */
export async function loadOverlayParticipants(
  profileId?: number,
): Promise<OverlayParticipante[]> {
  const rows = await db.player.findMany({
    where: {
      status: PlayerStatus.APPROVED,
      ...(profileId === undefined ? {} : { profileId }),
    },
    select: { profileId: true, name: true, country: true, avatarUrl: true },
    orderBy: { profileId: "asc" },
  });

  return overlayParticipants(rows);
}

/**
 * El catálogo de objetivos tal y como lo ve el overlay.
 *
 * Las dos configuraciones que lo modifican —el ruleset y el pool de mapas— se
 * leen a la vez: son dos consultas independientes y la respuesta las necesita
 * juntas. El tamaño del pool entra porque `por-tierra-y-agua` tiene ese umbral.
 */
export async function loadOverlayObjectives(origin: string): Promise<OverlayObjetivo[]> {
  const [ruleset, mapPool] = await Promise.all([readRuleset(), readMapPool()]);

  return overlayObjectives(OBJECTIVE_DEFINITIONS, ruleset, mapPool.length, origin);
}

/**
 * Las columnas de `PlayerScore` que necesita la clasificación del overlay.
 *
 * Es un `select` propio y más corto que el de la web (`STANDING_SELECT`): el
 * overlay no pinta canales, ni país, ni avatar, y leerlos sería traer datos que no
 * salen de esta API. `id` sí entra porque es la clave foránea con la que se busca
 * el feed de eventos del jugador.
 */
const OVERLAY_STANDING_SELECT = {
  rank: true,
  total: true,
  wins: true,
  matches: true,
  streak: true,
  breakdown: true,
  player: { select: { id: true, profileId: true, elo: true, rankLevel: true } },
} satisfies Prisma.PlayerScoreSelect;

/**
 * La versión de reglas anterior más alta **que tenga filas**, o `null`.
 *
 * Es la misma consulta que hace `public.ts` para su respaldo, y aquí se repite
 * porque la clasificación del overlay tiene que publicar **la misma** tabla que la
 * web: si un despliegue deja la versión activa sin recalcular, las dos rutas tienen
 * que caer en la anterior, no una sí y la otra no.
 */
async function previousRuleSetVersion(): Promise<number | null> {
  const highest = await db.playerScore.aggregate({
    where: { ruleSetVersion: { lt: RULESET_VERSION } },
    _max: { ruleSetVersion: true },
  });

  return highest._max.ruleSetVersion;
}

/**
 * La clasificación de un participante con sus vecinos, o `null` si no está.
 *
 * El `?id=` es obligatorio en esta ruta: la respuesta es una ventana alrededor de
 * una fila, y sin fila no hay ventana. Se busca por `profileId` y `APPROVED` en la
 * base, así que un participante pendiente o expulsado da el mismo 404 que uno que
 * no existe, que es lo que promete la API.
 *
 * La versión publicada se resuelve como en `getStandings()`: la activa o, si aún no
 * tiene filas, la anterior más alta. Sin ese respaldo la ruta diría 404 durante el
 * rato en que el recálculo de una versión nueva todavía no ha corrido.
 *
 * ## Las consultas
 *
 * Primero la fila (no se puede pedir la ventana sin saber su puesto) y después, en
 * paralelo, los dos vecinos, el feed del jugador y su estado actual de progreso:
 *
 * - los vecinos son `rank` menor y mayor con desempate por `profileId`, que es el
 *   mismo orden de presentación que publica la web; se piden dos de cada lado
 *   porque el borde de la tabla necesita dos;
 * - el feed se filtra por la edición activa (`windowBounds`), sin recortar por
 *   `desde`: la respuesta es siempre la foto actual completa. El mapeador se queda
 *   con el último evento de cada objetivo y lo reconcilia con
 *   `ObjectiveProgressState`, así que un objetivo que volvió a cero (una racha
 *   rota) desaparece del mapa en vez de publicar su último positivo viejo;
 * - el estado actual se lee de `ObjectiveProgressState` para el jugador y la
 *   edición activa: es lo que decide qué objetivos siguen vigentes y qué valores
 *   actuales publicar.
 *
 * Los eventos se recortan al catálogo activo antes de mapear, y el ruleset se lee
 * una sola vez para todo: el mismo documento da los puntos del reparto, los
 * objetivos apagados y la ventana de la edición.
 *
 * Después de tener las filas se resuelven sus **objetos activos** (issue 243) con
 * `readObjectBadges()`: una sola consulta para la pedida y sus cuatro vecinos,
 * porque los `Player.id` de los vecinos no se conocen hasta leerlos. Las cinco
 * filas publican sus `objetos`, no solo la solicitada.
 */
export async function loadOverlayClassification(
  profileId: number,
  desde: Date | null,
): Promise<OverlayClasificacion[] | null> {
  const ruleset = await readRuleset();

  const activeCount = await db.playerScore.count({
    where: { ruleSetVersion: RULESET_VERSION },
  });
  const previous = activeCount === 0 ? await previousRuleSetVersion() : null;
  const version = resolveStandingsVersion(RULESET_VERSION, activeCount, previous);

  const row = await db.playerScore.findFirst({
    where: {
      ruleSetVersion: version.ruleSetVersion,
      player: { profileId, status: PlayerStatus.APPROVED },
    },
    select: OVERLAY_STANDING_SELECT,
  });

  if (row === null) {
    return null;
  }

  const editionFrom = windowBounds(ruleset.window).from;

  const [above, below, events, states] = await Promise.all([
    db.playerScore.findMany({
      where: {
        ruleSetVersion: version.ruleSetVersion,
        player: { status: PlayerStatus.APPROVED },
        OR: [
          { rank: { lt: row.rank } },
          { rank: row.rank, player: { profileId: { lt: row.player.profileId } } },
        ],
      },
      orderBy: [{ rank: "desc" }, { player: { profileId: "desc" } }],
      take: 2,
      select: OVERLAY_STANDING_SELECT,
    }),
    db.playerScore.findMany({
      where: {
        ruleSetVersion: version.ruleSetVersion,
        player: { status: PlayerStatus.APPROVED },
        OR: [
          { rank: { gt: row.rank } },
          { rank: row.rank, player: { profileId: { gt: row.player.profileId } } },
        ],
      },
      orderBy: [{ rank: "asc" }, { player: { profileId: "asc" } }],
      take: 2,
      select: OVERLAY_STANDING_SELECT,
    }),
    db.objectiveProgressEvent.findMany({
      where: {
        playerId: row.player.id,
        editionFrom,
      },
      select: {
        objectiveId: true,
        kind: true,
        at: true,
        ownValue: true,
        otherValue: true,
        repetition: true,
      },
      orderBy: [{ at: "asc" }, { objectiveId: "asc" }],
    }),
    db.objectiveProgressState.findMany({
      where: {
        playerId: row.player.id,
        editionFrom,
      },
      select: {
        objectiveId: true,
        value: true,
        completed: true,
        repetition: true,
        updatedAt: true,
      },
    }),
  ]);

  const lookup = objectiveLookup(ruleset);
  const activeIds = activeObjectiveIds(ruleset);

  // Los objetos activos van en una sola consulta para las cinco filas posibles: la
  // pedida y sus cuatro vecinos. Va después porque necesita sus `Player.id`.
  const objects = await readObjectBadges([row, ...above, ...below].map((fila) => fila.player.id));

  const eventos = overlayEventosClasificacion(events, activeIds, states, desde);
  const requested = overlayStanding(row, lookup, eventos, objects.get(row.player.id));
  const arriba = above.map((fila) => overlayStanding(fila, lookup, {}, objects.get(fila.player.id)));
  const abajo = below.map((fila) => overlayStanding(fila, lookup, {}, objects.get(fila.player.id)));

  return overlayNeighborhood(requested, arriba, abajo);
}

/**
 * Los últimos eventos **positivos** de un participante, de más reciente a más
 * antiguo, o `null` si el participante no existe o no está aprobado.
 *
 * Es lo que el overlay usa para "ha cumplido esto" y para las animaciones: solo
 * `CUMPLIDO` y `PROGRESADO`, porque un `PERDIDO` no se celebra. Se filtra por la
 * edición activa (`windowBounds`), por los objetivos que siguen activos, por los
 * que tienen **estado actual vigente** en `ObjectiveProgressState` y por el
 * jugador. Un objetivo reseteado a cero (una racha rota) no reinyecta sus eventos
 * positivos viejos en el feed inicial. Se ordena y recorta en la **base** con
 * `take`: el overlay pide 3 por defecto y no tiene por qué paginar una historia
 * que no va a pintar entera.
 *
 * El desempate por `objectiveId` ascendente da un orden estable a los eventos del
 * mismo instante (la siembra de un recálculo escribe varios a la vez), el mismo
 * criterio que usa el mapa de la clasificación.
 *
 * El ruleset y el jugador se leen en paralelo: la edición sale del primero y el
 * `Player.id` del segundo, y no dependen entre sí. Si el jugador no está, se
 * devuelve `null` sin llegar a leer el feed.
 */
export async function loadOverlayEvents(
  profileId: number,
  limite: number,
): Promise<OverlayEventoObjetivoListado[] | null> {
  const [ruleset, player] = await Promise.all([
    readRuleset(),
    db.player.findFirst({
      where: { profileId, status: PlayerStatus.APPROVED },
      select: { id: true },
    }),
  ]);

  if (player === null) {
    return null;
  }

  const editionFrom = windowBounds(ruleset.window).from;
  const activeIds = activeObjectiveIds(ruleset);

  const states = await db.objectiveProgressState.findMany({
    where: { playerId: player.id, editionFrom },
    select: { objectiveId: true },
  });
  const allowedIds = overlayObjetivosConEstado(activeIds, states);

  if (allowedIds.size === 0) {
    return [];
  }

  const events = await db.objectiveProgressEvent.findMany({
    where: {
      playerId: player.id,
      editionFrom,
      kind: { in: [ObjectiveProgressKind.CUMPLIDO, ObjectiveProgressKind.PROGRESADO] },
      objectiveId: { in: [...allowedIds] },
    },
    select: {
      objectiveId: true,
      kind: true,
      at: true,
      ownValue: true,
      otherValue: true,
      repetition: true,
    },
    orderBy: [{ at: "desc" }, { objectiveId: "asc" }],
    take: limite,
  });

  return overlayEventosPositivos(events, allowedIds, limite);
}

/**
 * Los últimos eventos de objetos de un participante, o `null` si no existe o no
 * está aprobado.
 *
 * Los dos orígenes son `ObjectAward` (el premio del día, por `winnerId`) y
 * `ObjectThrow` (por `fromId` y por `toId`, que es lo que permite tener los tres
 * tipos en una sola lista). Los dos se filtran por la **edición activa** con
 * `windowBounds`: los premios por `createdAt` y los lanzamientos por `at`, que es
 * la misma frontera desde la que puntúan las partidas.
 *
 * El alias y el país de los contrarios se resuelven en una **segunda consulta** y
 * no con una relación de Prisma: `ObjectThrow` guarda `Player.id` como cadena
 * suelta, igual que `AdminAction.targetId`, para que el histórico del objeto
 * sobreviva al borrado de un participante. Solo se piden los jugadores que salen
 * en la lista, y solo para los lanzamientos que se publican.
 *
 * El recorte se hace **después** de ordenar, con `slice(-limite)`, para devolver
 * los últimos eventos y no los primeros: la tarjeta anima de más antiguo a más
 * reciente y lo que acaba de pasar es lo que interesa. Con menos eventos que
 * `limite` devuelve la lista entera.
 */
export async function loadOverlayObjectEvents(
  profileId: number,
  limite: number,
): Promise<OverlayObjetoEvento[] | null> {
  const [ruleset, player] = await Promise.all([
    readRuleset(),
    db.player.findFirst({
      where: { profileId, status: PlayerStatus.APPROVED },
      select: { id: true },
    }),
  ]);

  if (player === null) {
    return null;
  }

  const editionFrom = windowBounds(ruleset.window).from;

  const [awards, throws] = await Promise.all([
    db.objectAward.findMany({
      where: { winnerId: player.id, createdAt: { gte: editionFrom } },
      select: { id: true, kind: true, penaltyId: true, createdAt: true },
    }),
    db.objectThrow.findMany({
      where: {
        at: { gte: editionFrom },
        OR: [{ fromId: player.id }, { toId: player.id }],
      },
      select: {
        id: true,
        fromId: true,
        toId: true,
        at: true,
        returned: true,
        award: { select: { kind: true, penaltyId: true } },
      },
    }),
  ]);

  const opponentIds = new Set<string>();

  for (const item of throws) {
    if (item.fromId === player.id) {
      opponentIds.add(item.toId);
    } else if (item.toId === player.id && !item.returned) {
      opponentIds.add(item.fromId);
    }
  }

  const opponents =
    opponentIds.size === 0
      ? []
      : await db.player.findMany({
          where: { id: { in: [...opponentIds] } },
          select: { id: true, name: true, country: true },
        });

  const opponentsById = new Map(opponents.map((row) => [row.id, row]));

  return overlayObjetoEventos(player.id, awards, throws, opponentsById).slice(-limite);
}
