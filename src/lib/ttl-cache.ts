/**
 * Caché TTL en memoria del *isolate*, con *single-flight*.
 *
 * Para qué. Las páginas públicas son `force-dynamic` y cada petición repite las
 * mismas lecturas de Postgres (la portada, del orden de diez). El TTFB de esas
 * páginas era el 75 % del LCP medido en Cloudflare Web Analytics, y no porque la
 * base vaya lenta —son decenas de filas con sus índices— sino porque se pregunta
 * lo mismo una y otra vez.
 *
 * Qué es y qué no es. Esto **no** es una caché de borde: vive en el `Map` del
 * módulo, así que solo existe dentro del *isolate* del Worker que atiende la
 * petición. Dos peticiones en isolates distintos no comparten nada, y un arranque
 * en frío empieza vacío. Lo que sí garantiza es que, dentro de un isolate y
 * durante la ventana del TTL, N peticiones simultáneas comparten **una** consulta
 * en vuelo (single-flight) y las que llegan después leen el valor guardado.
 *
 * Por qué el TTL es corto. El dato público cambia al ritmo del sync (1-3 min), así
 * que 30 s de caché nunca enseñan una clasificación que el sync ya haya movido
 * durante más de una pasada. No sustituye al sync: solo evita repetir la misma
 * lectura con una ventana más corta que la cadencia de actualización.
 *
 * Por qué no se cachea el error. Un fallo de la base se propaga (la entrada se
 * borra al rechazar la promesa) o, cuando el lector lo traduce a un resultado
 * degradado, se marca con `cacheable` para que tampoco se guarde. Una caída de
 * treinta segundos no puede quedarse pegada a la respuesta: lo que se cachea es
 * lo que se ha podido leer.
 *
 * El reloj (`now`) y el TTL se inyectan para poder probarlo sin temporizadores
 * reales, y `clear()` deja cada test con la caché vacía.
 */

/** La vida por defecto de un valor: 30 s, por debajo de la cadencia del sync. */
export const DEFAULT_TTL_MS = 30_000;

/** Una entrada de la caché: cuándo caduca y la promesa que comparten sus lectores. */
type CacheEntry = {
  expiresAt: number;
  promise: Promise<unknown>;
};

export type TtlCacheOptions = {
  /** Vida por defecto de cada valor; una lectura puede recortarla. */
  ttlMs?: number;
  /** Reloj inyectable; en producción, `Date.now`. */
  now?: () => number;
};

export type TtlCacheReadOptions<T> = {
  /** Vida de esta lectura concreta, si no vale la de la caché. */
  ttlMs?: number;
  /**
   * Decide si el valor se guarda. Si devuelve `false`, la entrada se borra en
   * cuanto la promesa se resuelve y la siguiente lectura vuelve a preguntar.
   */
  cacheable?: (value: T) => boolean;
};

export type TtlCache = {
  /**
   * Devuelve el valor cacheado de `key` o ejecuta `load`. Las llamadas
   * simultáneas a la misma clave comparten la misma promesa.
   */
  read<T>(key: string, load: () => Promise<T>, options?: TtlCacheReadOptions<T>): Promise<T>;
  /** Vacía la caché entera o solo una clave. */
  clear(key?: string): void;
};

export function createTtlCache(options: TtlCacheOptions = {}): TtlCache {
  const defaultTtlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, CacheEntry>();

  /**
   * Borra la entrada solo si sigue siendo la misma: cuando un valor no se cachea
   * o su lectura falla, la clave puede haber sido reemplazada ya por otra lectura,
   * y borrar a ciegas se llevaría por delante la entrada nueva.
   */
  const drop = (key: string, entry: CacheEntry) => {
    if (entries.get(key) === entry) {
      entries.delete(key);
    }
  };

  return {
    read<T>(key: string, load: () => Promise<T>, readOptions: TtlCacheReadOptions<T> = {}) {
      const current = entries.get(key);

      // La entrada en vuelo también cuenta: mientras no haya caducado, su promesa
      // es la respuesta para todo el que llegue, y de ahí sale el single-flight.
      if (current !== undefined && current.expiresAt > now()) {
        return current.promise as Promise<T>;
      }

      const entry: CacheEntry = {
        expiresAt: now() + (readOptions.ttlMs ?? defaultTtlMs),
        promise: Promise.resolve(),
      };
      entries.set(key, entry);

      let loaded: Promise<T>;
      try {
        loaded = load();
      } catch (error) {
        // Un lector síncrono no puede dejar una entrada colgada con una promesa
        // resuelta que nunca fue el valor.
        drop(key, entry);
        throw error;
      }

      entry.promise = loaded.then(
        (value) => {
          if (readOptions.cacheable !== undefined && !readOptions.cacheable(value)) {
            drop(key, entry);
          }

          return value;
        },
        (error: unknown) => {
          drop(key, entry);
          throw error;
        },
      );

      return entry.promise as Promise<T>;
    },

    clear(key?: string) {
      if (key === undefined) {
        entries.clear();
      } else {
        entries.delete(key);
      }
    },
  };
}
