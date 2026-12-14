/**
 * El contrato de la **evidencia de directo por partida** (issue 261).
 *
 * Módulo **puro**: no toca la base de datos ni sale a la red, para que las reglas de
 * "qué cuenta como estar emitiendo" y "cuándo una partida queda verificada" se
 * puedan probar con muestras sintéticas. La captura —las peticiones a Twitch,
 * YouTube y Kick y las escrituras en `Match.streamEvidence`— vive aparte
 * (`src/lib/streams/match-evidence.ts`), igual que la comprobación de canales.
 *
 * ## Qué afirma cada valor
 *
 * `Match.streamVerified` es un **tri-estado**, y la diferencia no es un detalle:
 *
 * - `null`: no se comprobó. La partida empezó y acabó entre dos muestreos, no había
 *   canal, o la plataforma del canal no se pudo consultar. **No genera alerta**:
 *   afirmar que no hubo directo cuando no se miró sería inventarse el dato.
 * - `true`: se vio el canal en directo durante la partida, o el admin revisó el VOD y
 *   la marcó a mano. No se exige categoría de juego ni título.
 * - `false`: se miró durante la partida y **no** hubo ninguna muestra en directo. Es
 *   lo único que puede llevar a la exclusión por falta de directo (issue 294).
 *
 * ## Compatibilidad con la evidencia histórica
 *
 * Las muestras guardadas antes de quitar la exigencia de categoría/título pueden
 * tener `status: "live_other"` con `live: true` (p. ej. Twitch con otra categoría).
 * La regla nueva se decide por `live`: esas muestras cuentan como directo válido y
 * al leer se normalizan a `live_aoe4`, que es el único valor vivo que se produce
 * hoy. `live_other` se conserva en el tipo para poder interpretar lo guardado.
 *
 * ## La limitación, escrita donde se lee
 *
 * Una muestra no prueba que la partida concreta se viera: prueba que el canal estaba
 * en directo. La prueba de verdad es el VOD o la revisión manual del admin.
 */

/** Plataformas de las que se guarda una muestra. */
export type StreamEvidencePlatform = "twitch" | "youtube" | "kick";

/**
 * Lo que puede decir una muestra.
 *
 * - `live_aoe4`: en directo. Conserva el nombre histórico, pero desde que solo se
 *   exige estar emitiendo es el único valor vivo para una muestra en directo.
 * - `live_other`: solo aparece en evidencias históricas anteriores a ese cambio
 *   (en directo sin señal del juego); se lee y cuenta como directo válido.
 * - `offline`: el canal no estaba emitiendo.
 */
export type StreamEvidenceSampleStatus = "live_aoe4" | "live_other" | "offline";

/**
 * Estado agregado de la evidencia guardada en una partida.
 *
 * `unknown` es "sin muestras", que solo debería existir en un objeto nuevo; una
 * evidencia sin muestras se trata como no comprobada al resolver.
 */
export type StreamEvidenceStatus = StreamEvidenceSampleStatus | "unknown";

/** Una observación del canal en un instante concreto. */
export type StreamEvidenceSample = {
  /** Instante de la muestra, en ISO-8601 UTC. */
  at: string;
  platform: StreamEvidencePlatform;
  /** ¿Estaba emitiendo? */
  live: boolean;
  /** Categoría que publica la plataforma (Twitch/Kick); `null` si no la trae. */
  gameName: string | null;
  /** Título de la emisión; `null` si no se pidió o no vino. */
  title: string | null;
  /**
   * Cuándo empezó el directo: Twitch y Kick lo publican como `started_at` y YouTube
   * como `actualStartTime`. Sirve para saber si llevaba emitiendo antes de la
   * partida; `null` si la plataforma no lo da o no estaba en directo.
   */
  startedAt?: string | null;
  /** Clasificación derivada de los campos anteriores. */
  status: StreamEvidenceSampleStatus;
};

/**
 * La cobertura acumulada de una partida (issue 294).
 *
 * Es un acumulador por intervalos, no un cálculo sobre `samples`: el array se
 * acota y perdería el total en partidas largas. Vive dentro de
 * `Match.streamEvidence` y lo mantiene `src/lib/streams/coverage.ts`.
 */
export type StreamCoverage = {
  /** Último instante contabilizado, ISO-8601 UTC. Nunca anterior al inicio de la partida. */
  cursor: string;
  /** Milisegundos dentro de la partida sin ninguna plataforma en directo. */
  uncoveredMs: number;
  /** Hueco continuo más largo, en milisegundos. Solo para el panel. */
  longestGapMs: number;
  /** Último estado conocido de cada plataforma. */
  live: Record<StreamEvidencePlatform, boolean>;
  /** ¿Se vio el canal en directo alguna vez durante la partida? */
  sawLive: boolean;
  /** Muestras acumuladas (no las guardadas: el array se recorta). */
  samples: number;
};

/**
 * Lo que se guarda en `Match.streamEvidence`.
 *
 * `status` es el agregado de `samples`, pero se guarda aparte porque el array está
 * acotado: al recortar se conservan las muestras en directo, y el estado positivo
 * no puede perderse por un recorte.
 */
export type MatchStreamEvidence = {
  status: StreamEvidenceStatus;
  /** Cuándo se hizo la última comprobación, en ISO-8601 UTC. */
  lastCheckedAt: string | null;
  samples: StreamEvidenceSample[];
  /** `null` en evidencias antiguas o sin muestras. */
  coverage: StreamCoverage | null;
};

/** Tope de muestras guardadas por partida. */
export const STREAM_EVIDENCE_MAX_SAMPLES = 24;

/** ¿La muestra estaba en directo? Es la única condición que decide la evidencia. */
function isLiveSample(sample: Pick<StreamEvidenceSample, "live">): boolean {
  return sample.live === true;
}

export type StreamSampleInput = {
  platform: StreamEvidencePlatform;
  live: boolean;
  gameName?: string | null;
  title?: string | null;
};

/**
 * Clasifica una muestra.
 *
 * Basta con que el canal esté en directo: la categoría de Twitch/Kick y el título de
 * YouTube se guardan como contexto, pero no deciden la clasificación. Una muestra en
 * directo es `live_aoe4` (el valor que sigue significando "directo válido" y que
 * conserva la compatibilidad del formato); un canal apagado es `offline`.
 */
export function classifyStreamSample(input: StreamSampleInput): StreamEvidenceSampleStatus {
  return input.live ? "live_aoe4" : "offline";
}

/**
 * El estado agregado de una lista de muestras.
 *
 * Si alguna muestra vio el canal en directo, el estado es `live_aoe4` aunque después
 * se apagara; si solo hay muestras sin directo, `offline`. Una muestra histórica con
 * `status: "live_other"` y `live: true` también cuenta como directo.
 */
export function streamEvidenceStatus(
  samples: readonly StreamEvidenceSample[],
): StreamEvidenceStatus {
  if (samples.length === 0) {
    return "unknown";
  }

  return samples.some(isLiveSample) ? "live_aoe4" : "offline";
}

/**
 * La ventana en la que una muestra cuenta para una partida.
 *
 * Es el intervalo de la partida, sin margen: una muestra tomada antes de empezar o
 * después de terminar no dice nada de lo que pasó durante. `to` a `null` mientras
 * la partida sigue en curso.
 */
export type StreamEvidenceWindow = {
  from: Date;
  to: Date | null;
};

/**
 * ¿Hay alguna muestra **dentro de la ventana de la partida** con el canal en directo?
 *
 * Conserva el nombre histórico `hasLiveAoe4Evidence`, pero ya no exige categoría ni
 * título: cuenta cualquier muestra con `live: true` (incluidas las históricas con
 * `status: "live_other"`). Se hace sobre las muestras guardadas y no sobre `status`
 * para que la ventana se pueda aplicar de verdad: un directo una hora antes de la
 * partida no cuenta.
 */
export function hasLiveAoe4Evidence(
  evidence: MatchStreamEvidence | null,
  window: StreamEvidenceWindow,
): boolean {
  if (evidence === null) {
    return false;
  }

  const from = window.from.getTime();
  const to = window.to === null ? Number.POSITIVE_INFINITY : window.to.getTime();

  return evidence.samples.some((sample) => {
    const at = Date.parse(sample.at);

    return isLiveSample(sample) && !Number.isNaN(at) && at >= from && at <= to;
  });
}

/**
 * El valor que debe quedar en `Match.streamVerified` al terminar la partida.
 *
 * `null` cubre los dos motivos por los que no se puede afirmar nada: la partida
 * sigue en curso, o no hay ninguna muestra (no se llegó a comprobar). `true` y
 * `false` solo salen de una evidencia con muestras, que es exactamente lo que
 * significa "comprobada" en el esquema.
 */
export function resolveStreamVerified(
  evidence: MatchStreamEvidence | null,
  finishedAt: Date | null,
): boolean | null {
  if (finishedAt === null) {
    return null;
  }

  if (evidence === null || evidence.samples.length === 0) {
    return null;
  }

  return evidence.samples.some(isLiveSample);
}

/** Las plataformas de las que hay alguna muestra, para el `details` de la alerta. */
export function streamEvidencePlatforms(
  evidence: MatchStreamEvidence | null,
): StreamEvidencePlatform[] {
  if (evidence === null) {
    return [];
  }

  const seen = new Set<StreamEvidencePlatform>();

  for (const sample of evidence.samples) {
    seen.add(sample.platform);
  }

  return [...seen];
}

/**
 * Añade una muestra y devuelve la evidencia nueva, sin mutar la anterior.
 *
 * Al pasar del tope se descartan primero las muestras **sin directo**, de la más
 * antigua a la más nueva. Una muestra en directo es la que decide la verificación,
 * así que no puede caerse por haber muestreado mucho rato: el array queda acotado y
 * la prueba de que se vio el canal emitiendo se conserva.
 */
export function appendStreamEvidenceSample(
  evidence: MatchStreamEvidence | null,
  sample: StreamEvidenceSample,
  limit: number = STREAM_EVIDENCE_MAX_SAMPLES,
): MatchStreamEvidence {
  const samples = [...(evidence?.samples ?? []), sample];
  const max = Math.max(1, Math.floor(limit));

  while (samples.length > max) {
    const droppable = samples.findIndex((candidate) => !isLiveSample(candidate));

    samples.splice(droppable === -1 ? 0 : droppable, 1);
  }

  return {
    status: streamEvidenceStatus(samples),
    lastCheckedAt: sample.at,
    samples,
    coverage: evidence?.coverage ?? null,
  };
}

const PLATFORMS: readonly StreamEvidencePlatform[] = ["twitch", "youtube", "kick"];

function isPlatform(value: unknown): value is StreamEvidencePlatform {
  return typeof value === "string" && (PLATFORMS as readonly string[]).includes(value);
}

function isSampleStatus(value: unknown): value is StreamEvidenceSampleStatus {
  return value === "live_aoe4" || value === "live_other" || value === "offline";
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Lee el acumulador de cobertura guardado. Campo a campo: lo que no encaja
 * hace que la cobertura entera sea `null` (no se decide nada), no que se
 * invente un valor a medias. Una evidencia antigua sin `coverage` también
 * devuelve `null`.
 */
function readStreamCoverage(value: unknown): StreamCoverage | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const raw = value as Record<string, unknown>;

  if (
    typeof raw.cursor !== "string" ||
    Number.isNaN(Date.parse(raw.cursor)) ||
    typeof raw.uncoveredMs !== "number" ||
    !Number.isFinite(raw.uncoveredMs) ||
    raw.uncoveredMs < 0 ||
    typeof raw.longestGapMs !== "number" ||
    !Number.isFinite(raw.longestGapMs) ||
    raw.longestGapMs < 0 ||
    typeof raw.live !== "object" ||
    raw.live === null ||
    Array.isArray(raw.live) ||
    typeof raw.sawLive !== "boolean" ||
    typeof raw.samples !== "number" ||
    !Number.isFinite(raw.samples) ||
    raw.samples < 0
  ) {
    return null;
  }

  const liveRaw = raw.live as Record<string, unknown>;
  const live = {} as Record<StreamEvidencePlatform, boolean>;

  for (const platform of PLATFORMS) {
    if (typeof liveRaw[platform] !== "boolean") {
      return null;
    }

    live[platform] = liveRaw[platform];
  }

  return {
    cursor: raw.cursor,
    uncoveredMs: raw.uncoveredMs,
    longestGapMs: raw.longestGapMs,
    live,
    sawLive: raw.sawLive,
    samples: raw.samples,
  };
}

/**
 * Lee `Match.streamEvidence` sin fiarse del tipo.
 *
 * La columna es `Json` y su contenido puede venir de una versión anterior del
 * formato o estar tocado a mano. Lo que no encaja se descarta; lo que sí, se
 * normaliza. Una fila sin muestras vale `null`, que es "no comprobada", en vez de un
 * objeto vacío que parecería una prueba.
 */
export function readMatchStreamEvidence(value: unknown): MatchStreamEvidence | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const raw = value as Record<string, unknown>;
  const rawSamples = Array.isArray(raw.samples) ? raw.samples : [];
  const samples: StreamEvidenceSample[] = [];

  for (const item of rawSamples) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }

    const sample = item as Record<string, unknown>;

    if (
      typeof sample.at !== "string" ||
      Number.isNaN(Date.parse(sample.at)) ||
      !isPlatform(sample.platform) ||
      typeof sample.live !== "boolean" ||
      !isSampleStatus(sample.status)
    ) {
      continue;
    }

    samples.push({
      at: sample.at,
      platform: sample.platform,
      live: sample.live,
      gameName: optionalString(sample.gameName),
      title: optionalString(sample.title),
      startedAt:
        typeof sample.startedAt === "string" && !Number.isNaN(Date.parse(sample.startedAt))
          ? sample.startedAt
          : null,
      // Cualquier muestra histórica con `live: true` (aunque su status guardado
      // fuera `live_other`) cuenta como directo válido bajo la regla nueva.
      status: sample.live ? "live_aoe4" : "offline",
    });
  }

  if (samples.length === 0) {
    return null;
  }

  const lastCheckedAt =
    typeof raw.lastCheckedAt === "string" && !Number.isNaN(Date.parse(raw.lastCheckedAt))
      ? raw.lastCheckedAt
      : (samples.at(-1)?.at ?? null);

  return {
    status: streamEvidenceStatus(samples),
    lastCheckedAt,
    samples,
    coverage: readStreamCoverage(raw.coverage),
  };
}
