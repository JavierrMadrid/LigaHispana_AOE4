import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, expectTypeOf, it } from "vitest";

import { Prisma, type Player } from "@/generated/prisma/client";

/**
 * Las tres columnas con las que `Player` recuerda el último intento de consulta
 * del elo de la temporada ranked **anterior** (issue #297).
 *
 * `previousElo` es el `rating` de `rm_solo` de esa temporada anterior,
 * `previousSeason` es la season **objetivo de ese mismo intento** y
 * `previousSeasonCheckedAt` es el instante del intento. La pareja
 * (`previousElo`, `previousSeason`) va junta a propósito: así nunca se pinta un
 * rating viejo etiquetado con la season nueva. El sello es lo que gobierna el
 * reintento con TTL, el mismo patrón de caché con sello que ya usan
 * `profileCheckedAt`, `historyCheckedAt` y `discordCheckedAt`. `null` en las tres
 * significa «aún no consultado».
 *
 * El test es puro: no hay base de datos, ni red, ni variables de entorno, ni
 * temporizadores. Se apoya en los dos artefactos que produce la tarea, porque un
 * fallo en cualquiera de los dos deja la funcionalidad a medias:
 *
 * 1. `prisma/schema.prisma`, que es lo que se versiona y lo que viaja al `db push`
 *    de producción; de ahí salen la declaración nullable y el docblock del porqué.
 * 2. El **cliente generado** (`src/generated/prisma`, que no se versiona): si el
 *    schema cambia y nadie ejecuta `npm run generate`, el resto del código sigue
 *    viendo un `Player` sin estas columnas aunque el schema las tenga. Por eso el
 *    test interroga al cliente generado —el enum de campos escalares, en tiempo de
 *    ejecución, y el tipo del modelo, en tiempo de compilación— y no solo al texto
 *    del schema.
 *
 * La mitad de tipos se comprueba al compilar, no al ejecutar: el `include` de
 * `tsconfig.json` agarra todos los `.ts` del proyecto, así que `npm run build`
 * type-checkea este fichero y las aserciones de `expectTypeOf` que no se cumplen
 * rompen el build. Vitest no type-checkea, así que en tiempo de ejecución esas
 * líneas no dicen nada: lo que tumba `npx vitest run` antes de implementar es la
 * comprobación del enum de campos escalares.
 */

/**
 * Los nombres de las tres columnas, tal y como deben existir en el modelo y en el
 * cliente generado.
 *
 * El `satisfies` no es decorativo: obliga a que los tres literales sean claves
 * reales de `Player`. Antes de añadir las columnas al schema (y de regenerar el
 * cliente) TypeScript falla aquí, que es justo lo que tiene que pasar.
 */
const COLUMNAS = [
  "previousElo",
  "previousSeason",
  "previousSeasonCheckedAt",
] as const satisfies ReadonlyArray<keyof Player>;

/** Ruta del schema real, resuelta desde este fichero y no desde el `cwd`. */
const RUTA_SCHEMA = fileURLToPath(new URL("../../../prisma/schema.prisma", import.meta.url));

/** Líneas de `prisma/schema.prisma`, sin depender del salto de línea del fichero. */
const LINEAS_SCHEMA = readFileSync(RUTA_SCHEMA, "utf8").split(/\r?\n/);

/**
 * Cuerpo del modelo indicado: las líneas que hay entre `model <nombre> {` y su
 * llave de cierre. Se busca por el nombre del modelo y no por número de línea para
 * que el test no dependa de lo que crezcan los bloques de arriba.
 */
function bloqueModelo(nombre: string): string[] {
  const inicio = LINEAS_SCHEMA.findIndex((linea) => linea.trim() === `model ${nombre} {`);
  expect(inicio, `prisma/schema.prisma no declara el modelo ${nombre}`).toBeGreaterThanOrEqual(0);
  const cierre = LINEAS_SCHEMA.findIndex((linea, indice) => indice > inicio && linea.trim() === "}");
  expect(cierre, `el modelo ${nombre} no cierra su bloque`).toBeGreaterThan(inicio);
  return LINEAS_SCHEMA.slice(inicio + 1, cierre);
}

/**
 * Índice de la declaración de una columna dentro del bloque del modelo, o `-1` si
 * no está. El `\s` que sigue al nombre es lo que evita que `previousSeason` se
 * confunda con `previousSeasonCheckedAt`, y que una mención dentro de un
 * comentario (`// ... previousSeason ...`) cuente como declaración.
 */
function indiceDeColumna(bloque: readonly string[], columna: string): number {
  const declaracion = new RegExp(`^\\s*${columna}\\s+\\S`);
  return bloque.findIndex((linea) => declaracion.test(linea));
}

/** Tipo declarado de la columna (`Int?`, `DateTime?`, ...), sin comentario de cola. */
function tipoDeclarado(linea: string, columna: string): string {
  const resto = linea.trim().slice(columna.length).trim();
  return resto.split(/\s+/)[0];
}

/**
 * `true` si la declaración está documentada con un comentario **pegado** encima o
 * con un comentario de cola. Es la forma que usa el resto de campos con sello
 * (`profileCheckedAt`, `ladderLastGameAt`, ...), así que el test no impone un
 * estilo nuevo: comprueba que la columna no queda sin explicar, no cómo se
 * redacta la explicación.
 */
function tieneComentario(bloque: readonly string[], indice: number): boolean {
  if (bloque[indice].includes("//")) return true;
  const anterior = bloque[indice - 1];
  if (anterior === undefined) return false;
  // Solo cuenta el comentario pegado: una línea en blanco o de código entre el
  // docblock y la declaración lo deja sin documentar.
  return /^\s*\/\//.test(anterior);
}

describe("Player: columnas del elo de la temporada anterior (issue #297)", () => {
  describe("prisma/schema.prisma", () => {
    it("declara las tres columnas como nullable en el modelo Player", () => {
      const bloque = bloqueModelo("Player");

      const problemas = COLUMNAS.flatMap((columna) => {
        const indice = indiceDeColumna(bloque, columna);
        if (indice === -1) return [`${columna}: no aparece declarada en el modelo Player`];
        const tipo = tipoDeclarado(bloque[indice], columna);
        if (tipo.endsWith("?")) return [];
        return [
          `${columna}: se declara como "${tipo}", sin "?" (null en las tres significa "aún no consultado", así que las tres tienen que ser nullable)`,
        ];
      });

      expect(problemas).toEqual([]);
    });

    it("documenta las tres columnas con un comentario que explica el porqué", () => {
      const bloque = bloqueModelo("Player");

      const problemas = COLUMNAS.flatMap((columna) => {
        const indice = indiceDeColumna(bloque, columna);
        if (indice === -1) return [`${columna}: no aparece declarada en el modelo Player`];
        if (tieneComentario(bloque, indice)) return [];
        return [`${columna}: la declaración no lleva ningún comentario encima`];
      });

      expect(problemas).toEqual([]);
    });
  });

  describe("cliente de Prisma generado", () => {
    it("expone las tres columnas entre los campos escalares de Player", () => {
      const campos: readonly string[] = Object.values(Prisma.PlayerScalarFieldEnum);
      const ausentes = COLUMNAS.filter((columna) => !campos.includes(columna));

      expect(
        ausentes,
        `PlayerScalarFieldEnum no tiene estas columnas: ${ausentes.join(", ")}. ` +
          "Falta declararlas en prisma/schema.prisma y ejecutar `npm run generate`.",
      ).toEqual([]);
    });

    /**
     * Ancla del mecanismo, verde antes y después de la tarea: `Player` es un tipo
     * de objeto concreto y no un `any` (con `any` las tres aserciones de abajo
     * pasarían sin comprobar nada), y el `Int?` de `elo` se traduce en
     * `number | null`, que es la traducción que se espera de las columnas nuevas.
     */
    it("tipa el modelo Player como un objeto concreto (ancla)", () => {
      expectTypeOf<Player>().not.toBeAny();
      expectTypeOf<Player["elo"]>().toEqualTypeOf<number | null>();
    });

    it("tipa las tres columnas nuevas como nullable en el modelo Player", () => {
      // Solo compilan —y por tanto solo dejan pasar `npm run build`— cuando las
      // columnas existen en el cliente generado y son nullable: `Int?` da
      // `number | null` y `DateTime?` da `Date | null`. En tiempo de ejecución
      // estas líneas no comprueban nada: es la parte que cubre el build.
      expectTypeOf<Player["previousElo"]>().toEqualTypeOf<number | null>();
      expectTypeOf<Player["previousSeason"]>().toEqualTypeOf<number | null>();
      expectTypeOf<Player["previousSeasonCheckedAt"]>().toEqualTypeOf<Date | null>();
    });
  });
});
