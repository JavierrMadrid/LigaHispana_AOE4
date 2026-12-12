import "server-only";

import { after } from "next/server";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { logDatabaseFailure } from "@/lib/db-errors";
import {
  readCloudflareContext,
  readHyperdriveConnectionString,
  readRuntimeEnv,
  type CloudflareRequestContext,
} from "@/lib/runtime-env";

/**
 * Cliente de Prisma, **perezoso** y con la vida corta que pide cada sitio donde
 * corre.
 *
 * Antes se construía al importar este módulo. Eso obligaba a que `next build`
 * tuviera `DATABASE_URL`: al recopilar los datos de página Next importa las
 * rutas, el import creaba el cliente y el build moría con "DATABASE_URL no está
 * definida" si la variable no estaba en el entorno de compilación. Creándolo en
 * la primera llamada, importar `db` no toca la base y el build deja de
 * necesitar el secreto de la base de datos.
 *
 * ## Un cliente por petición en el Worker, y solo uno fuera
 *
 * En `workerd` un socket TCP creado con `connect()` **solo es válido durante la
 * invocación que lo abre**: al terminar la petición el runtime lo cierra sin
 * emitir `error`. Un cliente cacheado entre invocaciones saca ese socket muerto
 * del *pool*, el `write` se pierde y nada resuelve ni rechaza la promesa: la
 * consulta se queda colgada para siempre y Cloudflare mata la invocación con el
 * error 1101 ("your Worker's code had hung and would never generate a response").
 * Por eso aquí no hay caché entre peticiones, y es lo que documenta Cloudflare
 * ("create a new `Client` instance for each request").
 *
 * Fuera del Worker (`next dev` y los scripts de `scripts/`, que son Node de
 * proceso largo) el comportamiento es el de siempre: **una** instancia
 * reutilizada, guardada en `globalThis` para que el hot reload de Next no abra
 * una conexión nueva en cada recarga.
 *
 * La señal para distinguir los dos sitios **no** es `process.env.NODE_ENV`: en el
 * bundle del Worker es un literal sustituido al compilar y siempre valdría
 * `"production"`, así que los dos casos caerían en la misma rama. Es la
 * **existencia del contexto de Cloudflare** (`readCloudflareContext()`), que el
 * *entrypoint* del Worker publica en cada invocación y que en Node nunca está.
 * Se descarta `getCloudflareContext()` de `@opennextjs/cloudflare` porque es una
 * dependencia de desarrollo con *peer dependencies* sobre `wrangler` y `next`:
 * importarla desde `src/lib` metería al build del Worker cosas que Cloudflare
 * instala y construye, que es justo el riesgo que evita leer el símbolo global
 * directamente (`runtime-env.ts`).
 *
 * ## Cómo se cierran las conexiones
 *
 * Un cliente por petición sin cerrar dejaría el *pool* y su socket abiertos
 * hasta que el runtime los mata, y el trabajo de cerrarlos se pierde. Se cierran
 * con `after()` de `next/server`, que es la forma canónica de decir "esto va
 * cuando la respuesta esté enviada", y que en el Worker aterriza en
 * `ctx.waitUntil`: la invocación sigue viva hasta que la promesa resuelve, así
 * que el `pool.end()` ocurre **dentro** de la invocación, con el socket todavía
 * válido. Se descarta llamar a `ctx.waitUntil` directamente porque esa promesa
 * **empieza en el momento de registrarla**: cerraría el *pool* mientras la
 * página todavía está consultando. Y se descarta un finalizador en
 * `AsyncLocalStorage` porque `db.ts` no es la entrada de la petición: el único
 * punto por el que pasa todo lo de Next es el Proxy, y ahí no se abre ningún
 * ámbito que este módulo pueda cerrar.
 *
 * `after()` viene de `next/server` y solo existe dentro del ámbito de una
 * petición de Next, así que **nunca se llama en la rama de Node**: los scripts de
 * `scripts/` y `next dev` toman la otra rama del `if` de `prisma()` y no llegan
 * aquí. El `import "server-only"` de arriba y este import no se estorban (los dos
 * son de servidor y ninguno tiene efectos al importarse), pero el orden importa en
 * otro sentido: como `after()` lanza fuera del ámbito, el registro va envuelto en
 * un `try`/`catch` que, si algún día faltara `waitUntil` en algún runtime,
 * degrada a "el socket lo cierra el runtime" en vez de tumbar la primera lectura
 * de la base de datos de la petición.
 *
 * ## El trabajo diferido de la petición
 *
 * Un `after()` que cierra el *pool* en cuanto se envía la respuesta chocaría con el
 * trabajo que corre en `ctx.waitUntil` y sigue usando el mismo cliente: el botón de
 * confirmar de `/lanzar-objeto` lanza el objeto, marca la ventana y recalcula la
 * clasificación **después** de contestar a Discord. Por eso el cierre **espera** a
 * las promesas registradas con `holdDatabaseUntil()` antes del `$disconnect()`.
 * Quien programa trabajo diferido tiene que envolverlo con `holdDatabaseUntil()`
 * antes de pasarlo a `ctx.waitUntil`; si no, el *pool* puede cerrarse bajo sus pies.
 * Ver el checklist manual E2E de `docs/OPERACION.md`.
 */

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Lo que mantiene viva la base de una invocación del Worker.
 *
 * El cliente se cierra con `after()` cuando la respuesta está enviada, pero desde la
 * issue 284 hay **trabajo diferido** que sigue usando ese mismo cliente después de
 * responder: el botón de confirmar de `/lanzar-objeto` lanza el objeto, marca la
 * ventana y recalcula la clasificación dentro de `ctx.waitUntil`. Si el `after()` no
 * espera a ese trabajo, el `pool.end()` puede cerrar el *pool* entre dos de sus
 * consultas y la confirmación se queda a medias (o cuelga hasta que Cloudflare mata
 * la invocación).
 *
 * `holds` son las promesas diferidas de esta invocación: `holdDatabaseUntil()` las
 * registra y el cierre las espera antes del `$disconnect()`.
 */
type InvocationDatabase = {
  client: PrismaClient;
  holds: Set<Promise<unknown>>;
};

/**
 * Un cliente por invocación del Worker, indexado por el contexto de Cloudflare.
 *
 * La clave es el propio objeto de contexto, que el *entrypoint* crea nuevo en
 * cada petición: identidad de clave es identidad de invocación. Al ser un
 * `WeakMap`, el cliente se va con la petición y no queda ninguna referencia que
 * lo retenga entre invocaciones.
 */
const porInvocacion = new WeakMap<CloudflareRequestContext, InvocationDatabase>();

/**
 * Tope de espera del cierre por los trabajos diferidos.
 *
 * Si un *hold* no termina, la invocación está condenada de todas formas (el runtime
 * la mata por tiempo), así que el cierre no puede quedarse esperando para siempre y
 * convertir una respuesta ya entregada en un 1101. A los 30 s se cierra igual y se
 * deja el aviso en el log.
 */
const HOLDS_TIMEOUT_MS = 30_000;

/** Ya se ha avisado de que `after()` no está disponible, para no repetirlo. */
let avisoAfterAusente = false;

/**
 * Cadena de conexión de donde toque: el binding de Hyperdrive si el Worker lo
 * tiene, y `DATABASE_URL` si no.
 *
 * Las dos rutas conviven a propósito. La cadena de Hyperdrive **solo** existe en
 * runtime, dentro de `env.HYPERDRIVE.connectionString`, y no se puede copiar a
 * ninguna variable de entorno; mientras el binding no exista, `DATABASE_URL` es
 * lo que hay, y es también lo que necesitan `next dev` y los scripts de Node.
 *
 * Las lecturas que pasan por el binding tienen que ser **frescas**: el panel y
 * los workers leen justo después de escribir, y Hyperdrive no invalida al
 * escribir sus lecturas cacheadas. Por eso la configuración de Hyperdrive va
 * **sin caché de consultas** (`caching.disabled`); si alguna vez se añadiera una,
 * no debe cubrir estas lecturas. El porqué largo está en `docs/DESPLIEGUE.md`.
 */
function connectionString(): string {
  const value = readHyperdriveConnectionString() ?? readRuntimeEnv("DATABASE_URL");

  if (value === undefined || value === "") {
    throw new Error(
      "DATABASE_URL no está definida y el Worker no tiene el binding HYPERDRIVE de Hyperdrive.",
    );
  }

  return value;
}

function createPrismaClient(): PrismaClient {
  // Lectura de la configuración en dos capas (bindings de Cloudflare y
  // `process.env`), y **aquí** y no al importar el módulo: es lo que mantiene
  // `next build` sin necesitar la variable, porque en la recapitulación de datos
  // de página no hay petición y no hay ningún binding al que preguntar.
  //
  // El adaptador recibe la **configuración** del `pool` y no un `Pool` hecho a
  // mano, para que sea él quien lo cree y quien lo cierre en `$disconnect()`
  // (`pool.end()`), sin tener que acordarse de hacerlo a mano.
  const adapter = new PrismaPg(
    { connectionString: connectionString() },
    {
      // El error de un cliente **ocioso** del *pool* no lo ve ninguna consulta:
      // el adaptador se lo pasa a este callback y ahí se acabaría. Es justo la
      // firma de un socket que el runtime ya ha cerrado, así que se registra en
      // vez de tragárselo.
      onPoolError: (error) => {
        logDatabaseFailure("db/pool", error);
      },
    },
  );

  return new PrismaClient({ adapter });
}

/**
 * Cierra el *pool* del cliente cuando la respuesta esté enviada **y** hayan
 * terminado los trabajos diferidos de la invocación.
 *
 * `after()` es lo que da el momento; en el Worker, además, mantiene viva la
 * invocación mientras el `pool.end()` se ejecuta. Si no estuviera disponible (no
 * hay ámbito de petición, o el runtime no ofrece `waitUntil`) no es un problema
 * funcional: el socket lo cierra el runtime al terminar la invocación, que es
 * justo el fallo que el cliente por petición ya evita. Se avisa **una vez** para
 * no llenar el log de peticiones, y se sigue.
 *
 * **La espera a los *holds* es la parte que no sobra.** El trabajo diferido del
 * botón de confirmar de `/lanzar-objeto` (`object-command-service.ts`) usa este
 * mismo cliente después de responder; sin esperarlo, `$disconnect()` cerraría el
 * *pool* entre dos de sus consultas. Se espera en bucle porque un *hold* puede
 * registrar otro mientras corre, y con un tope de tiempo porque una consulta
 * colgada no puede convertir una respuesta correcta en un error de invocación.
 *
 * Esto **no se puede probar con Vitest puro**: hace falta un Worker de verdad
 * (`ctx.waitUntil` y el `after()` de Next). La comprobación está en el checklist
 * manual E2E de `docs/OPERACION.md`.
 */
function closeWhenRequestEnds(invocation: InvocationDatabase): void {
  try {
    after(async () => {
      await waitForHolds(invocation.holds);

      try {
        await invocation.client.$disconnect();
      } catch (error) {
        logDatabaseFailure("db/cierre", error);
      }
    });
  } catch (error) {
    if (!avisoAfterAusente) {
      avisoAfterAusente = true;
      logDatabaseFailure("db/lifecycle", error);
    }
  }
}

/**
 * Espera a que los *holds* de la invocación terminen, con un tope de tiempo.
 *
 * Se espera **una vez por promesa**: si un *hold* registra otro mientras corre, la
 * ronda siguiente espera solo al nuevo. Comparar por identidad evita volver a
 * esperar promesas ya resueltas, que en un bucle ingenuo sería un giro de CPU (y el
 * plan del Worker cobra la CPU). El tope corta el caso de una consulta colgada, que
 * condenaría la invocación de todas formas.
 */
async function waitForHolds(holds: Set<Promise<unknown>>): Promise<void> {
  if (holds.size === 0) {
    return;
  }

  const vaciado = (async () => {
    let pendientes = [...holds];

    while (pendientes.length > 0) {
      const esperadas = pendientes;
      const vistas = new Set(esperadas);

      await Promise.allSettled(esperadas);
      pendientes = [...holds].filter((hold) => !vistas.has(hold));
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;

  const tope = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), HOLDS_TIMEOUT_MS);
  });

  try {
    const resultado = await Promise.race([vaciado.then(() => "done" as const), tope]);

    if (resultado === "timeout") {
      console.warn(
        `[db] El cierre esperó ${HOLDS_TIMEOUT_MS} ms a trabajos diferidos que no terminaron: se cierra el pool igualmente.`,
      );
    }
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function invocationDatabase(invocation: CloudflareRequestContext): InvocationDatabase {
  const cached = porInvocacion.get(invocation);

  if (cached !== undefined) {
    return cached;
  }

  const created: InvocationDatabase = { client: createPrismaClient(), holds: new Set() };

  porInvocacion.set(invocation, created);
  closeWhenRequestEnds(created);

  return created;
}

function prisma(): PrismaClient {
  const invocation = readCloudflareContext();

  if (invocation === undefined) {
    // Node: una sola instancia en `globalThis`, reutilizada y estable entre
    // recargas del hot reload.
    globalForPrisma.prisma ??= createPrismaClient();

    return globalForPrisma.prisma;
  }

  return invocationDatabase(invocation).client;
}

/**
 * Registra un trabajo que seguirá usando la base **después** de responder.
 *
 * Quien lo llame tiene que encadenarlo al trabajo diferido (el mismo valor que pasa
 * a `ctx.waitUntil`) y llamarlo **antes** de programarlo: así el cierre de la
 * invocación lo ve y espera. Devuelve la misma promesa, para poder escribir
 * `ctx.waitUntil(holdDatabaseUntil(work))` sin cambiar el tipo.
 *
 * Fuera del Worker (Node, `next dev`, scripts) no hay cliente por invocación ni
 * cierre que esperar: devuelve la promesa tal cual. Si la invocación todavía no
 * tenía cliente —no ha tocado la base—, se crea aquí: así el cierre queda
 * registrado antes de que el trabajo empiece y no hay ventana en la que el
 * `after()` no sepa de él.
 */
export function holdDatabaseUntil<T>(work: Promise<T>): Promise<T> {
  const invocation = readCloudflareContext();

  if (invocation === undefined) {
    return work;
  }

  const { holds } = invocationDatabase(invocation);

  holds.add(work);

  const liberar = () => {
    holds.delete(work);
  };

  // Las dos ramas liberan: un *hold* rechazado no puede quedarse en el conjunto ni
  // provocar un rechazo sin dueño al derivar la promesa.
  void work.then(liberar, liberar);

  return work;
}

/**
 * Proxy que hace de cliente sin instanciarlo: cada acceso resuelve el cliente
 * real y devuelve el método **ligado a él**, para que los campos privados de
 * `PrismaClient` sigan viendo su propio `this` y no el del proxy.
 */
export const db = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = prisma();
    const value: unknown = Reflect.get(client, property);

    return typeof value === "function" ? value.bind(client) : value;
  },
});
