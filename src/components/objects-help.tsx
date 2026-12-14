"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Info } from "@phosphor-icons/react/dist/csr/Info";
import { Modal } from "@/components/modal";
import { ObjectIcon } from "@/components/object-icon";
import type { ObjectKind } from "@/generated/prisma/enums";

/** Un objeto del catálogo, ya resuelto a texto plano para el cliente. */
export type ObjectHelpEntry = {
  kind: ObjectKind;
  name: string;
  /** Con qué victoria se obtiene, tal como lo redacta `OBJECT_CATALOG`. */
  obtainedBy: string;
  penalties: readonly { id: string; text: string }[];
};

/**
 * Botón de información de `/objetos` y la ventana que abre.
 *
 * La explicación de qué es un objeto no cabe en la columna de contexto de 192 px
 * sin convertirla en un párrafo de pie, y abrirla sobre el feed le quitaba el
 * sitio a lo que se viene a leer: el historial. Vive en un modal que abre un
 * enlace de apoyo bajo el resumen, y la columna conserva lo que se consulta
 * mientras se lee el feed —el resumen, el selector local, la leyenda de tipos de
 * evento y el enlace a la puntuación—.
 *
 * Es cliente porque abre y cierra un estado; el catálogo entra por prop ya
 * resuelto desde el servidor (`OBJECT_CATALOG`), así que el texto de las
 * desventajas no se duplica aquí y el bundle del navegador no toca Prisma. Toda
 * la mecánica del diálogo —foco, `Esc`, clic en el fondo, bloqueo del scroll y
 * devolución del foco al botón— la pone `Modal`.
 */
export function ObjectsHelp({ objects }: { objects: readonly ObjectHelpEntry[] }) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const leadId = useId();

  return (
    <div className="objects-help">
      <button
        type="button"
        className="objects-help-trigger"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Info size={18} aria-hidden="true" />
        <span>Cómo funcionan los objetos</span>
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        labelledBy={titleId}
        describedBy={leadId}
        closeLabel="Cerrar la información de los objetos"
        className="objects-help-dialog"
      >
        <header className="objects-help-head">
          <p className="objects-help-eyebrow">Objetos de la edición</p>
          <h2 id={titleId}>Cómo funcionan los objetos</h2>
          <p id={leadId} className="objects-help-lead">
            Una carga que se gana con la victoria del día y llega con una desventaja.
          </p>
        </header>

        {/* El cuerpo desplazable recibe el foco para que se pueda recorrer con el
            teclado: la ventana no tiene otros controles hasta el pie. */}
        <div className="objects-help-body" tabIndex={0}>
          <section className="objects-help-step">
            <h3>
              <span aria-hidden="true">01</span>Cómo se gana
            </h3>
            <p>
              Cada participante puede ganar como mucho un objeto de cada tipo por día
              UTC, y lo gana su primera victoria del día que cumpla la condición:
              sagrada o religiosa, conquista o eliminación, o maravilla. Varias
              personas pueden ganar el mismo tipo el mismo día. Una rendición del
              rival no da objeto de forma automática: el resumen de la partida no dice
              cuánto faltaba para la victoria sagrada ni para la maravilla.
            </p>
            <p className="objects-help-footnote">
              La Reliquia pagana y el Monumento tienen una excepción revisada a mano: si
              el rival se rinde con 5 minutos o menos para la maravilla o 3 minutos o
              menos para la victoria sagrada, se pide a la organización por el canal del
              evento en Discord o por privado; un admin revisa el VOD del directo, que
              tiene que seguir disponible, y entrega el objeto a mano. La Moneda no la
              tiene.
            </p>
          </section>

          <section className="objects-help-step">
            <h3>
              <span aria-hidden="true">02</span>Mientras lo lleva
            </h3>
            <p>
              Al ganarlo, el portador recibe un privado con la desventaja que le ha
              tocado y el comando para lanzarlo. Mientras no la cumpla, sus victorias no
              pagan los puntos de victoria ni el bono de eventos, pero sus partidas
              siguen contando para el resto de objetivos y para la clasificación.
            </p>
          </section>

          <section className="objects-help-step">
            <h3>
              <span aria-hidden="true">03</span>Lanzar y devolver
            </h3>
            <p>
              El portador lo lanza a otro participante con el comando /lanzar-objeto
              desde Discord, que elige objeto y objetivo con autocompletado y pide
              confirmación. La organización puede lanzarlo desde el panel como respaldo.
              El lanzamiento es definitivo y cada lanzamiento es una tirada única.
            </p>
            <p>
              La tirada puede devolverlo. Cuanto peor clasificado esté el objetivo
              respecto al lanzador, más probable es la devolución; cuanto mejor esté,
              menos. La probabilidad es la diferencia de puestos dividida entre el
              número de clasificados y se queda siempre entre el 1 % y el 99 %: nunca es
              una certeza. Si falta el puesto de alguno de los dos, se aplica el 1 %.
            </p>
            <p>
              Si no se devuelve, el objetivo pasa a ser el portador: la desventaja viaja
              con el objeto, el lanzador vuelve a puntuar y el nuevo portador deja de
              cobrar los puntos de victoria hasta que la cumpla. La partida que ya tenga
              en juego no se ve afectada; la siguiente que empiece, sí.
            </p>
            <p>
              Si se devuelve, la desventaja se queda con quien lo lanzó y el objeto se
              pierde: no vuelve a su mano y no se puede relanzar. El objetivo no llega a
              recibirlo.
            </p>
          </section>

          <section className="objects-help-step">
            <h3>
              <span aria-hidden="true">04</span>Cómo se cumple
            </h3>
            <p>
              El sistema la comprueba con el resumen de la partida y solo se cumple
              ganando: una derrota no la cumple, respete o no la condición. Con la
              primera victoria que la respete, el portador vuelve a cobrar los puntos de
              victoria; la organización puede revisarlo o corregirlo a mano.
            </p>
            <p className="objects-help-footnote">
              Una partida sin resumen suficiente no cumple ni incumple: el objeto sigue
              pendiente y lo revisa la organización.
            </p>
          </section>

          <section className="objects-help-step">
            <h3>Los tres objetos</h3>
            <p>
              Cada objeto reparte por sorteo una de las desventajas de su catálogo.
            </p>

            <ul className="objects-help-catalog">
              {objects.map((entry) => (
                <li key={entry.kind} className="objects-help-object">
                  <div className="objects-help-object-head">
                    <span className="objects-help-object-icon">
                      <ObjectIcon kind={entry.kind} className="size-5 shrink-0" />
                    </span>
                    <div className="objects-help-object-title">
                      <h4>{entry.name}</h4>
                      <p>Se gana con {entry.obtainedBy}.</p>
                    </div>
                  </div>

                  <ul className="objects-help-penalties">
                    {entry.penalties.map((penalty) => (
                      <li key={penalty.id}>{penalty.text}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <footer className="objects-help-footer">
          <Link href="/reglas#objetos">
            Reglas de los objetos
          </Link>
          <Link href="/puntuacion">
            Cómo se puntúa
          </Link>
        </footer>
      </Modal>
    </div>
  );
}
