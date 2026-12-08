import { describe, expect, it } from "vitest";

import { createTtlCache, DEFAULT_TTL_MS } from "@/lib/ttl-cache";

/**
 * La caché TTL con *single-flight*.
 *
 * Es pura —sin base de datos, sin red y con un reloj que se mueve a mano—, así que
 * aquí se comprueban las cuatro cosas de las que depende el TTFB de las páginas
 * públicas: que una ventana no repita la lectura, que dos peticiones simultáneas
 * compartan la que está en vuelo, que un fallo no se cachee y que el TTL se pueda
 * recortar por lectura.
 */
function clock(start = 1_000) {
  let value = start;

  return {
    now: () => value,
    advance: (ms: number) => {
      value += ms;
    },
  };
}

describe("createTtlCache", () => {
  it("la primera lectura ejecuta el cargador y las siguientes leen lo guardado", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const load = async () => {
      calls += 1;
      return `valor-${calls}`;
    };

    await expect(cache.read("k", load)).resolves.toBe("valor-1");
    time.advance(29_999);
    await expect(cache.read("k", load)).resolves.toBe("valor-1");
    expect(calls).toBe(1);
  });

  it("al caducar la ventana vuelve a preguntar", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const load = async () => {
      calls += 1;
      return calls;
    };

    await expect(cache.read("k", load)).resolves.toBe(1);
    time.advance(30_000);
    await expect(cache.read("k", load)).resolves.toBe(2);
    expect(calls).toBe(2);
  });

  it("las lecturas simultáneas comparten la promesa en vuelo", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    let resolve: (value: string) => void = () => {};
    const pending = new Promise<string>((done) => {
      resolve = done;
    });

    const first = cache.read("k", () => {
      calls += 1;
      return pending;
    });
    const second = cache.read("k", () => {
      calls += 1;
      return Promise.resolve("otro");
    });

    // Es literalmente la misma promesa: no hay dos consultas, hay una compartida.
    expect(second).toBe(first);

    resolve("hola");
    await expect(first).resolves.toBe("hola");
    await expect(second).resolves.toBe("hola");
    expect(calls).toBe(1);
  });

  it("dos claves distintas no se pisan", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });

    await expect(cache.read("a", async () => "A")).resolves.toBe("A");
    await expect(cache.read("b", async () => "B")).resolves.toBe("B");
    await expect(cache.read("a", async () => "otra A")).resolves.toBe("A");
  });

  it("un fallo no se queda cacheado: la siguiente lectura reintenta", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;

    await expect(
      cache.read("k", async () => {
        calls += 1;
        throw new Error("base caída");
      }),
    ).rejects.toThrow("base caída");

    await expect(
      cache.read("k", async () => {
        calls += 1;
        return "ya va";
      }),
    ).resolves.toBe("ya va");
    expect(calls).toBe(2);
  });

  it("un fallo tampoco tapa a quien ya estaba esperando", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    let reject: (error: Error) => void = () => {};
    const pending = new Promise<string>((_done, fail) => {
      reject = fail;
    });
    const load = () => {
      calls += 1;
      return pending;
    };

    const first = cache.read("k", load);
    const second = cache.read("k", load);
    reject(new Error("timeout"));

    await expect(first).rejects.toThrow("timeout");
    await expect(second).rejects.toThrow("timeout");
    expect(calls).toBe(1);

    await expect(cache.read("k", async () => "recuperado")).resolves.toBe("recuperado");
  });

  it("un cargador que lanza antes de devolver la promesa no deja la entrada colgada", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });

    expect(() =>
      cache.read("k", () => {
        throw new Error("síncrono");
      }),
    ).toThrow("síncrono");

    await expect(cache.read("k", async () => "vale")).resolves.toBe("vale");
  });

  it("cacheable a false no guarda el valor (es lo que hace un resultado degradado)", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const load = async () => {
      calls += 1;
      return { status: calls === 1 ? "degraded" : "ok" };
    };
    const cacheable = (value: { status: string }) => value.status === "ok";

    await expect(cache.read("k", load, { cacheable })).resolves.toEqual({ status: "degraded" });
    // El degradado no se guardó: la siguiente lectura vuelve al cargador.
    await expect(cache.read("k", load, { cacheable })).resolves.toEqual({ status: "ok" });
    await expect(cache.read("k", load, { cacheable })).resolves.toEqual({ status: "ok" });
    expect(calls).toBe(2);
  });

  it("el TTL se puede recortar por lectura", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const load = async () => {
      calls += 1;
      return calls;
    };

    await expect(cache.read("corto", load, { ttlMs: 1_000 })).resolves.toBe(1);
    time.advance(1_001);
    await expect(cache.read("corto", load, { ttlMs: 1_000 })).resolves.toBe(2);
  });

  it("clear() vacía la caché entera y clear(clave) solo esa", async () => {
    const time = clock();
    const cache = createTtlCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const load = async () => {
      calls += 1;
      return calls;
    };

    await expect(cache.read("a", load)).resolves.toBe(1);
    await expect(cache.read("b", load)).resolves.toBe(2);

    cache.clear("a");
    await expect(cache.read("a", load)).resolves.toBe(3);
    await expect(cache.read("b", load)).resolves.toBe(2);

    cache.clear();
    await expect(cache.read("b", load)).resolves.toBe(4);
  });

  it("sin opciones usa la ventana publicada", async () => {
    expect(DEFAULT_TTL_MS).toBe(30_000);

    const time = clock();
    const cache = createTtlCache({ now: time.now });
    let calls = 0;
    const load = async () => {
      calls += 1;
      return calls;
    };

    await expect(cache.read("k", load)).resolves.toBe(1);
    time.advance(DEFAULT_TTL_MS - 1);
    await expect(cache.read("k", load)).resolves.toBe(1);
    time.advance(1);
    await expect(cache.read("k", load)).resolves.toBe(2);
  });
});
