import "./load-env.mjs";

import { revokeObjectAwardsFromStreamExcluded } from "@/lib/object-awards";

/**
 * Limpieza puntual de los premios de objeto que quedaron sobre partidas excluidas
 * por falta de directo (`Match.streamExcludedAt`).
 *
 *   npm run revoke:stream-excluded-objects
 *
 * ## Cuándo hace falta
 *
 * El worker ya llama a `revokeObjectAwardsFromStreamExcluded()` en cada pasada, así
 * que el estado se corrige solo. Este script es para **cerrar el agujero de golpe
 * justo después de desplegar el fix**: la primera pasada del worker puede tardar, y,
 * hasta que llegue, los premios de partidas que se quedaron sin directo siguen
 * contando en la clasificación. Ejecutarlo antes deja la base cuadrada sin esperar al
 * cron.
 *
 * La operación es idempotente: lo revocado desaparece y lo marcado se vuelve a marcar
 * en cada ejecución hasta que el admin lo resuelva, así que repetirla no cambia nada.
 *
 * ## Qué hace con cada premio
 *
 * - **Nunca se lanzó** (sin `ObjectThrow` y con `heldSince` sin informar): se elimina.
 *   No había desventaja activa que deshacer ni partidas que desbloquear.
 * - **Ya se lanzó, o tiene `heldSince` sin lanzamientos** (estado inconsistente): no se
 *   toca, porque borrarlo dejaría partidas marcadas sin la fila que lo explica. Se
 *   lista al final para que el admin lo revise en el panel.
 *
 * Con el modo de objetos apagado no se borra nada: la exclusión es un efecto del modo,
 * no una propiedad de las filas.
 *
 * ## Por qué `npm run` y no `npx tsx` a secas
 *
 * Porque el módulo entra por `server-only` (necesita la condición `react-server`) y el
 * cliente de Prisma de workerd necesita el cargador WASM de
 * `scripts/prisma-wasm-node.mjs`. Las dos cosas las pone la entrada de `package.json`.
 *
 * El script **escribe** en la base. No hay `--dry-run`: lo que se enseña es lo que ya
 * se ha hecho.
 */

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : `Error desconocido: ${String(error)}`;
}

async function main(): Promise<void> {
  const { revoked, flagged } = await revokeObjectAwardsFromStreamExcluded();

  console.log("");
  console.log("--- Premios de objeto sobre partidas excluidas por falta de directo ---");
  console.log(`Premios revocados: ${revoked}`);

  if (flagged.length === 0) {
    if (revoked === 0) {
      console.log("No había nada que limpiar: ningún premio pendiente sobre partidas excluidas.");
    } else {
      console.log("Ningún premio requiere revisión manual.");
    }

    return;
  }

  console.log("");
  console.log(
    `AVISO: ${flagged.length} ${flagged.length === 1 ? "premio requiere" : "premios requieren"} ` +
      "revisión manual en el panel de admin.",
  );
  console.log(
    "No se han tocado: ya se lanzaron (o tienen desventaja activa), y borrarlos dejaría " +
      "partidas marcadas sin la fila que lo explica.",
  );
  console.log("Ids pendientes de revisión:");

  for (const id of flagged) {
    console.log(`  ${id}`);
  }
}

void main().catch((error: unknown) => {
  console.error(`[revoke:stream-excluded-objects] ha fallado: ${toErrorMessage(error)}`);
  process.exitCode = 1;
});
