/**
 * El contrato de la **evidencia de directo por partida** (issue 261).
 *
 * Módulo **puro**: no toca la base de datos ni sale a la red, para que las reglas de
 * "qué cuenta como estar emitiendo Age of Empires IV" y "cuándo una partida queda
 * verificada" se puedan probar con muestras sintéticas. La captura —las peticiones a
 * Twitch, YouTube y Kick y las escrituras en `Match.streamEvidence`— vive aparte
 * (`src/lib/streams/match-evidence.ts`), igual que la comprobación de canales.
 *
 * ## Qué afirma cada valor
 *
 * `Match.streamVerified` es un **tri-estado**, y la diferencia no es un detalle:
 *
 * - `null`: no se comprobó. La partida empezó y acabó entre dos muestreos, no había
 *   canal, o la plataforma del canal no se pudo consultar. **No genera alerta**:
 *   afirmar que no hubo directo cuando no se miró sería inventarse el dato.
 * - `true`: se vio el canal en directo **con Age of Empires IV** durante la partida,
 *   o el admin revisó el VOD y la marcó a mano.
 * - `false`: se miró durante la partida y **no** hubo ninguna muestra válida. Es lo
 *   único que puede llevar a la exclusión por falta de directo (issue 294).
 *
 * ## La limitación, escrita donde se lee
 *
 * Una muestra no prueba que la partida concreta se viera: prueba que el canal estaba
 * en directo y, en Twitch y Kick, con la categoría del juego. YouTube no publica una
 * categoría de juego y se usa el título como señal (con la cuota de 10 000
 * unidades/día que impone su propio ritmo). La prueba de verdad es el VOD o la
 * revisión manual del admin.
 */

/** Plataformas de las que se guarda una muestra. */
export type StreamEvidencePlatform = "twitch" | "youtube" | "kick";

/**
 * Lo que puede decir una muestra.
 *
 * - `live_aoe4`: en directo y con señal de Age of Empires IV (categoría en Twitch y
 *   Kick, título en YouTube).
 * - `live_other`: en directo, pero con otro juego o sin señal del juego.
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
  /**
   * ¿Hubo **señal del juego** en alguna muestra aplicada? `true` si alguna fue
   * `live_aoe4` o un directo de YouTube (ahí basta estar emitiendo). Se acumula
   * como `sawLive` porque el array de muestras se recorta y una de YouTube sin
   * título podría caerse, perdiendo una señal que sí se vio.
   *
   * Opcional a propósito: las coberturas guardadas antes de este campo siguen
   * siendo legibles y la resolución recurre entonces a las muestras.
   */
  sawGameSignal?: boolean;
  /** Muestras acumuladas (no las guardadas: el array se recorta). */
  samples: number;
};

/**
 * Lo que se guarda en `Match.streamEvidence`.
 *
 * `status` es el agregado de `samples`, pero se guarda aparte porque el array está
 * acotado: al recortar se conservan las muestras `live_aoe4`, y el estado positivo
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

/**
 * Señal de Age of Empires IV en un texto libre.
 *
 * En Twitch y Kick se aplica a la **categoría** del directo; en YouTube, al título
 * del vídeo, porque la plataforma no publica una categoría de juego. Se admiten las
 * tres formas con las que la comunidad lo escribe: el nombre completo, `AoE4` y
 * `AoE IV`.
 */
const AOE4_TEXT = /age of empires|aoe\s*4|aoe\s*iv/i;

/** ¿El texto contiene la señal de Age of Empires IV? */
export function mentionsAoe4(value: string | null | undefined): boolean {
  return typeof value === "string" && AOE4_TEXT.test(value);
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
 * Twitch y Kick exigen que la **categoría** mencione Age of Empires; YouTube usa el
 * **título** del directo, porque su categoría es genérica (gaming). Si está en
 * directo pero no hay señal del juego, `live_other`: se vio el canal, pero no se
 * puede decir que estuviera con el juego del torneo.
 */
export function classifyStreamSample(input: StreamSampleInput): StreamEvidenceSampleStatus {
  if (!input.live) {
    return "offline";
  }

  const gameName = input.gameName ?? null;
  const title = input.title ?? null;
  // Twitch y Kick publican una categoría de juego y es la que se exige; YouTube no
  // la tiene, así que su única señal posible es el título.
  const match = input.platform === "youtube" ? mentionsAoe4(title) : mentionsAoe4(gameName);

  return match ? "live_aoe4" : "live_other";
}

/**
 * El estado agregado de una lista de muestras.
 *
 * Gana la mejor señal: si alguna muestra es `live_aoe4`, el estado es ese aunque
 * después el canal se apagara. Con muestras pero ninguna de AoE4, `live_other` si al
 * menos se le vio emitiendo y `offline` si solo hay "no está".
 */
export function streamEvidenceStatus(
  samples: readonly StreamEvidenceSample[],
): StreamEvidenceStatus {
  if (samples.length === 0) {
    return "unknown";
  }

  if (samples.some((sample) => sample.status === "live_aoe4")) {
    return "live_aoe4";
  }

  if (samples.some((sample) => sample.status === "live_other")) {
    return "live_other";
  }

  return "offline";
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
 * ¿Hay alguna muestra **dentro de la ventana de la partida** con `live_aoe4`?
 *
 * Es la pregunta que resuelve la verificación automática. Se hace sobre las muestras
 * guardadas y no sobre `status` para que la ventana se pueda aplicar de verdad: un
 * directo con AoE4 una hora antes de la partida no cuenta.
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

    return (
      sample.status === "live_aoe4" && !Number.isNaN(at) && at >= from && at <= to
    );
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

  return evidence.status === "live_aoe4";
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
 * Al pasar del tope se descartan primero las muestras **que no** son `live_aoe4`, de
 * la más antigua a la más nueva. La positiva es la que decide la verificación, así
 * que no puede caerse por haber muestreado mucho rato: el array queda acotado y la
 * prueba de que se vio el juego se conserva.
 */
export function appendStreamEvidenceSample(
  evidence: MatchStreamEvidence | null,
  sample: StreamEvidenceSample,
  limit: number = STREAM_EVIDENCE_MAX_SAMPLES,
): MatchStreamEvidence {
  const samples = [...(evidence?.samples ?? []), sample];
  const max = Math.max(1, Math.floor(limit));

  while (samples.length > max) {
    const droppable = samples.findIndex((candidate) => candidate.status !== "live_aoe4");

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
    // Un campo ausente o de otro tipo no invalida la cobertura: se queda
    // `undefined` y la resolución decide con las muestras guardadas.
    ...(typeof raw.sawGameSignal === "boolean" ? { sawGameSignal: raw.sawGameSignal } : {}),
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
      status: sample.status,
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
