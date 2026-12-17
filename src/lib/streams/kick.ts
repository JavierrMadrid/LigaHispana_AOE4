import "server-only";

import { isRecord } from "@/lib/json";
import { getStreamsConfig, type StreamsConfig } from "./env";
import { StreamsError, type StreamsHttpClient, type StreamsRequestOptions } from "./http";

/**
 * Detección de directo en Kick.
 *
 * ## El endpoint es **no documentado**
 *
 * `GET https://kick.com/api/v2/channels/<slug>` es un endpoint privado del sitio, no
 * una API pública: no hay developer portal, ni documentación, ni registro, ni cuota
 * declarada. Se usa porque es **lo único que hay sin clave ni registro** —Kick no
 * ofrece nada comparable, y la alternativa sería no detectar nada en Kick o meter
 * un scraping del HTML de la web, que es frágil y bastante menos honesto— y porque
 * responde el mismo dato que buscamos: si el canal está emitiendo.
 *
 * ## Qué implica que no esté documentado
 *
 * Tres cosas concretas, y las tres son la razón de que este módulo sea degradable:
 *
 * 1. **Puede dejar de funcionar o cambiar de forma.** Si algún día el endpoint
 *    desaparece, pasa a pedir credenciales, cambia el nombre del campo o responde
 *    otra cosa, este módulo **no lo nota y no rompe nada**: la respuesta que no se
 *    entiende se convierte en `null`, el canal se queda en su estado anterior y el
 *    motivo va al rastro de la pasada (`streamsError`) con un aviso. Nunca es un
 *    error que tumbe la sincronización.
 * 2. **Puede devolver un `4xx` que no significa lo que parece.** Un `403` aquí no
 *    es "no autorizado" sino, casi siempre, "te ha detectado"; el cliente HTTP lo
 *   trata como no reintentable y lo registra, no lo reintenta en bucle.
 * 3. **No se puede prometer nada de su formato más allá de lo que se ve hoy.** Por eso
 *    la lectura es defensiva (`isRecord` y comprobaciones de tipo en cada salto) y no
 *    un `as` sobre el JSON: un payload raro se descarta, no se interpreta a medias.
 *
 * **Si algún día deja de servir**, el sustituto no es tocar este archivo: es que el
 * estado de Kick se quede en `false` y con un aviso que lo diga, y que la
 * organización decida si merece la pena otra vía. Es exactamente el mismo criterio
 * degradante que el captcha sin secret key.
 */

/**
 * Lo que se necesita de Kick para la **evidencia por partida** (issue 261): si está
 * emitiendo, la categoría y el título.
 *
 * `live` a `null` es "no se sabe" y el llamante no escribe muestra. Con `live: false`
 * los otros dos van a `null`: un canal apagado no tiene categoría actual que valga.
 */
export type KickStreamDetails = {
  live: boolean | null;
  gameName: string | null;
  title: string | null;
  /** Cuándo empezó la sesión, si Kick lo publica; `null` si no lo trae o no vale. */
  startedAt: string | null;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * La categoría del `livestream`.
 *
 * Kick la publica como `categories: [{ name }]`, pero ha movido el campo entre
 * versiones; se acepta también `category.name`. Si no hay ninguna, `null`: es
 * contexto de la muestra y no un fallo; la evidencia solo exige estar en directo.
 */
function readCategory(livestream: Record<string, unknown>): string | null {
  const categories = livestream.categories;

  if (Array.isArray(categories)) {
    for (const category of categories) {
      if (isRecord(category)) {
        const name = text(category.name);

        if (name !== null) {
          return name;
        }
      }
    }
  }

  const category = livestream.category;

  return isRecord(category) ? text(category.name) : null;
}

/**
 * Cuándo empezó la sesión, leído de su `started_at`.
 *
 * El campo no está documentado, así que se acepta solo si es una fecha legible: un
 * valor raro se descarta y la cobertura no infiere nada hacia atrás.
 */
function readStartedAt(record: Record<string, unknown>): string | null {
  const value = record.started_at;

  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

/**
 * Lee el estado de emisión, la categoría, el título y el inicio de la sesión.
 *
 * Es defensiva porque el endpoint no está documentado: un payload con una forma rara
 * devuelve `live: null` (no se sabe) en vez de inventar un "no está".
 */
export function readKickStreamDetails(payload: unknown): KickStreamDetails {
  if (!isRecord(payload)) {
    return { live: null, gameName: null, title: null, startedAt: null };
  }

  const livestream = payload.livestream;

  if (isRecord(livestream) && typeof livestream.is_live === "boolean") {
    if (!livestream.is_live) {
      return { live: false, gameName: null, title: null, startedAt: null };
    }

    return {
      live: true,
      gameName: readCategory(livestream),
      title: text(livestream.session_title) ?? text(livestream.title),
      startedAt: readStartedAt(livestream),
    };
  }

  if (typeof payload.is_live === "boolean") {
    return {
      live: payload.is_live,
      gameName: isRecord(livestream) ? readCategory(livestream) : null,
      title: isRecord(livestream)
        ? (text(livestream.session_title) ?? text(livestream.title))
        : null,
      startedAt: isRecord(livestream) ? readStartedAt(livestream) : readStartedAt(payload),
    };
  }

  return { live: null, gameName: null, title: null, startedAt: null };
}

/**
 * El estado de emisión, la categoría y el título de un canal de Kick.
 *
 * `live: null` cuando no se ha podido saber, y el llamante **no** escribe nada en ese
 * caso: un `false` escrito por un fallo publicaría "no está en directo" cuando lo
 * cierto es "no lo sabemos". Un canal que Kick no conoce **sí** devuelve `false` —
 * un `404` aquí significa que el slug no existe, no que el servicio esté roto—, y
 * ese caso no es un fallo sino una respuesta.
 */
export async function getKickStreamDetails(
  slug: string,
  http: StreamsHttpClient,
  config: StreamsConfig = getStreamsConfig(),
  options: StreamsRequestOptions = {},
): Promise<KickStreamDetails> {
  const url = new URL(`${config.kickApiBase}/api/v2/channels/${slug}`);

  let payload: unknown;

  try {
    payload = await http.fetchJson(url, options);
  } catch (error) {
    // Un 404 es "este canal no existe", que es una respuesta y no un fallo: el
    // llamante escribe `false` y deja de preguntar cada cinco minutos. El resto se
    // propaga para que el resumen registre el motivo literal.
    if (error instanceof StreamsError && error.status === 404) {
      return { live: false, gameName: null, title: null, startedAt: null };
    }

    throw error;
  }

  return readKickStreamDetails(payload);
}

/** ¿Está este canal de Kick emitiendo ahora mismo? El `live` de sus detalles. */
export async function isKickChannelLive(
  slug: string,
  http: StreamsHttpClient,
  config: StreamsConfig = getStreamsConfig(),
  options: StreamsRequestOptions = {},
): Promise<boolean | null> {
  return (await getKickStreamDetails(slug, http, config, options)).live;
}