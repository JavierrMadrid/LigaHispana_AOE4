import type { Metadata } from "next";
import Link from "next/link";
import {
  MobileSectionIndex,
  SectionHeading,
  SectionIndexAside,
  type DocSection,
} from "@/components/section-index";
import { CreditsBlock } from "@/components/credits-block";
import { formatEventWindow } from "@/lib/format";
import {
  getEditionConfig,
  getEditionEvents,
  getMatcherinoDonations,
} from "@/lib/public";

export const metadata: Metadata = {
  title: "Reglas",
  description:
    "El reglamento de la Liga Hispana de Age of Empires IV: formato, condiciones de participación, eventos puntuales, objetos, normas de obligado cumplimiento y organización del torneo.",
};

const SECTIONS: readonly DocSection[] = [
  { id: "formato", label: "Formato" },
  { id: "premio", label: "Premio" },
  { id: "participacion", label: "Participación" },
  { id: "eventos", label: "Eventos" },
  { id: "objetos", label: "Objetos" },
  { id: "normas", label: "Normas" },
  { id: "organizacion", label: "Organización" },
];

// La retransmisión obligatoria, el premio base y la campaña de donaciones viven en
// `Setting` y la organización los cambia sin desplegar: una página generada en el
// `build` seguiría anunciando el premio o la norma de la edición anterior. Por eso
// se lee en cada petición, como `/puntuacion`.
export const dynamic = "force-dynamic";

export default async function RulesPage() {
  // Las lecturas son ligeras y van en paralelo. Con la base caída llega
  // `"degraded"` y no se inventa nada: sin premio no se pinta premio, sin campaña
  // no se pinta la línea de donaciones, sin eventos no se inventa un calendario
  // (se dice que no se han podido leer) y, sin configuración, la retransmisión se
  // queda como estaba (la norma existe y la controla la organización).
  const [editionRead, donationsRead, eventsRead] = await Promise.all([
    getEditionConfig(),
    getMatcherinoDonations(),
    getEditionEvents(),
  ]);

  const edition = editionRead.status === "ok" ? editionRead.data : null;
  const streamingRequired = edition?.streamingRequired ?? false;
  const prize = edition !== null && edition.prize.amount !== null ? edition.prize : null;
  const donationsPublished = donationsRead.status === "ok" && donationsRead.data.enabled;

  // El calendario se lee en orden de inicio. La lista guardada conserva el orden en
  // que se publicó cada evento, que no tiene por qué ser el cronológico.
  const events =
    eventsRead.status === "ok"
      ? [...eventsRead.data].sort(
          (a, b) => new Date(a.from).getTime() - new Date(b.from).getTime(),
        )
      : [];

  return (
    <div className="league-doc">
      <header className="league-page-intro">
        <h1>Reglas</h1>
      </header>

      <div className="league-doc-body">
        <div className="league-doc-rail">
          <MobileSectionIndex
            sections={SECTIONS}
            ariaLabel="Secciones de las reglas"
          />
          <SectionIndexAside
            sections={SECTIONS}
            ariaLabel="Secciones de las reglas"
          />
        </div>
        <article
          className="rules-reading league-doc-reading"
          aria-label="Reglamento del torneo"
        >
          <section id="formato" className="league-doc-section">
            <SectionHeading title="Formato" />
            <div className="mt-4 flex flex-col gap-3">
              <p>
                El torneo es{" "}
                <strong className="font-semibold text-foreground">
                  individual
                </strong>
                : no hay equipos. Cada persona compite con su cuenta, registrada
                con su perfil de AoE4World.
              </p>
              <p>
                Se juega en la misma ladder <em>ranked</em> del juego: 1vs1 o por
                equipos (2v2, 3v3 y 4v4). No hay que apuntarse a nada ni jugar
                partidas aparte: basta con jugar <em>ranked</em> con la cuenta dada
                de alta. El <em>quick match</em> y las partidas personalizadas no
                cuentan.
              </p>
              <p>
                Solo cuentan las partidas{" "}
                <strong className="font-semibold text-foreground">
                  terminadas
                </strong>
                , jugadas dentro de las fechas del torneo y después de la
                inscripción del jugador.
              </p>
              <p>
                En las partidas por equipos solo cuentan las que se juegan con{" "}
                <strong className="font-semibold text-foreground">
                  equipos equilibrados
                </strong>
                . Se usa el{" "}
                <strong className="font-semibold text-foreground">
                  rating de team ranked
                </strong>{" "}
                de cada jugador, no el de 1vs1, y se evalúa el equipo entero
                entre sí: se compara a todos sus miembros por parejas y la
                distancia máxima entre dos miembros cualesquiera es de{" "}
                <strong className="font-semibold text-foreground">
                  cinco pasos de subdivisión
                </strong>
                .
              </p>
              <p>
                La distancia se mide en pasos de subdivisión, contando divisiones
                y subrangos I/II/III. Así, Platino 1 con Diamante 3 son cinco
                pasos y cuenta; Platino 1 con Conquistador 1 son seis pasos (dos
                divisiones completas) y no cuenta. Si hay una pareja a seis pasos
                o más, la partida no puntúa para{" "}
                <strong className="font-semibold text-foreground">
                  ningún miembro de ese equipo
                </strong>
                . El equipo rival se evalúa aparte: puede contar aunque el otro
                no.
              </p>
            </div>
          </section>

          <section id="premio" className="league-doc-section">
            <SectionHeading title="Premio" />
            <div className="mt-4 flex flex-col gap-3">
              {prize !== null ? (
                <p>
                  El premio base de esta edición es de{" "}
                  <strong className="rules-prize-amount">
                    {prize.amount} €
                  </strong>
                  {prize.note !== null ? `, ${prize.note}` : ""}.
                </p>
              ) : edition !== null ? (
                <p>Esta edición no anuncia premio base.</p>
              ) : (
                <p>
                  No se ha podido leer el premio de esta edición. Vuelve a
                  intentarlo en unos minutos.
                </p>
              )}
              {donationsPublished ? (
                <p>
                  Las donaciones de la campaña de la comunidad se suman al
                  premio.
                </p>
              ) : null}
            </div>
          </section>

          <section id="participacion" className="league-doc-section">
            <SectionHeading title="Participación" />
            <ul className="mt-4 flex flex-col gap-3">
              <li>
                El alta se hace con el{" "}
                <strong className="font-semibold text-foreground">
                  perfil de AoE4World
                </strong>{" "}
                y un correo de contacto. Toda solicitud queda pendiente de que la
                organización la apruebe o la rechace.
              </li>
              <li>
                Cada edición exige una{" "}
                <strong className="font-semibold text-foreground">
                  inscripción nueva
                </strong>
                : los participantes de la edición anterior no entran
                automáticamente. Hay que volver a inscribirse y ser aprobado.
              </li>
              <li>
                Las inscripciones se deben hacer{" "}
                <strong className="font-semibold text-foreground">
                  hasta la fecha de cierre que publica la organización
                </strong>
                .
              </li>
              <li>
                Hay que{" "}
                <strong className="font-semibold text-foreground">
                  tener Discord y entrar en el servidor
                </strong>{" "}
                del torneo; la propia inscripción incluye el botón para entrar.
              </li>
              <li>
                Si la organización da de alta a alguien, el bot le manda un{" "}
                <strong className="font-semibold text-foreground">
                  privado de Discord para confirmar que participa
                </strong>
                . Hasta que la persona confirme desde su cuenta, el alta no queda
                aprobada y no aparece en la clasificación; si responde que no, queda
                rechazada.
              </li>
            </ul>
          </section>

          <section id="eventos" className="league-doc-section">
            <SectionHeading title="Eventos" />
            <div className="mt-4 flex flex-col gap-3">
              <p>
                La organización puede programar{" "}
                <strong className="font-semibold text-foreground">
                  eventos puntuales
                </strong>
                : ventanas de tiempo dentro del torneo en las que una victoria
                clasificatoria paga un multiplicador. Se publican antes de que empiece
                el torneo: desde la fecha de inicio del torneo, el calendario queda
                cerrado.
              </p>
              <p>
                El multiplicador se aplica{" "}
                <strong className="font-semibold text-foreground">
                  solo a los puntos por victoria
                </strong>
                . Las derrotas siguen sin sumar y los objetivos conservan su valor.
                Cuenta toda partida clasificatoria que empiece dentro de la ventana.
              </p>
              <p>
                El bot del torneo avisa en Discord 24, 12 y 1 hora antes de cada evento,
                y el aviso de comienzo del torneo incluye el calendario.
              </p>
            </div>

            {eventsRead.status !== "ok" ? (
              <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
                No se han podido leer los eventos de esta edición. Vuelve a intentarlo
                en unos minutos.
              </p>
            ) : events.length === 0 ? (
              <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
                Esta edición no tiene eventos puntuales programados.
              </p>
            ) : (
              <ul className="mt-5 divide-y divide-line border-t border-line">
                {events.map((event) => {
                  const windowText = formatEventWindow(event);

                  return (
                    <li
                      key={event.id}
                      className="py-4 last:pb-0"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <h3 className="font-display text-lg font-semibold text-foreground">
                          {event.name}
                        </h3>
                        <p className="ml-auto font-display text-2xl font-semibold leading-none tabular-nums text-accent">
                          <span className="sr-only">Multiplicador </span>
                          {`x${event.multiplier}`}
                        </p>
                      </div>

                      <p className="mt-1.5 text-sm text-muted">
                        {windowText ?? "Las fechas de este evento no se pueden leer."}
                      </p>

                      {event.description !== null ? (
                        <p className="mt-3">
                          {event.description}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section id="objetos" className="league-doc-section">
            <SectionHeading title="Objetos" />
            <div className="mt-4 flex flex-col gap-3">
              <p>
                Un <strong className="font-semibold text-foreground">objeto</strong>{" "}
                es una carga que se gana con una victoria del día y se guarda para
                lanzarla:{" "}
                <strong className="font-semibold text-foreground">
                  ganarlo no aplica la desventaja
                </strong>
                . El ganador lo puede lanzar a otro participante y, mientras no lo
                haga, sus partidas puntúan con normalidad. La{" "}
                <strong className="font-semibold text-foreground">desventaja</strong>{" "}
                la aplica quien lo recibe al lanzarlo: desde ese momento, sus
                victorias no suman los{" "}
                <strong className="font-semibold text-foreground">
                  puntos del objetivo Victorias
                </strong>{" "}
                ni el bono de un evento, pero la partida{" "}
                <strong className="font-semibold text-foreground">
                  sí cuenta para el resto de objetivos
                </strong>{" "}
                y para la clasificación.
              </p>
              <p>
                En la clasificación, el icono del objeto junto al nombre es{" "}
                <strong className="font-semibold text-foreground">verde</strong> si
                lo has ganado y{" "}
                <strong className="font-semibold text-foreground">rojo</strong> si
                te lo han enviado. El detalle del icono, al pasar el cursor o para
                lectores de pantalla, indica si está pendiente de lanzar o si la
                desventaja está activa y cuál es.
              </p>
              <p>
                Cada participante puede ganar como mucho un objeto de cada tipo por{" "}
                <strong className="font-semibold text-foreground">día UTC</strong> (el
                día empieza a medianoche UTC), con su primera victoria de ese día que
                cumpla la condición del objeto. Varias personas pueden ganar el mismo
                tipo el mismo día:
              </p>
            </div>

            <div className="mt-5 overflow-x-auto overscroll-x-contain rounded-lg border border-line">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">
                  Los tres objetos y la victoria que otorga cada uno.
                </caption>
                <thead className="bg-surface">
                  <tr className="text-left text-xs font-medium text-muted">
                    <th scope="col" className="px-3 py-3 sm:px-4">
                      Objeto
                    </th>
                    <th scope="col" className="px-3 py-3 sm:px-4">
                      Se gana con
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  <tr>
                    <th
                      scope="row"
                      className="px-3 py-3 text-left font-medium text-foreground sm:px-4"
                    >
                      Reliquia pagana
                    </th>
                    <td className="px-3 py-3 sm:px-4">
                      Una victoria sagrada o religiosa.
                    </td>
                  </tr>
                  <tr>
                    <th
                      scope="row"
                      className="px-3 py-3 text-left font-medium text-foreground sm:px-4"
                    >
                      Moneda del Rey falsificada
                    </th>
                    <td className="px-3 py-3 sm:px-4">
                      Una victoria por conquista o por eliminación.
                    </td>
                  </tr>
                  <tr>
                    <th
                      scope="row"
                      className="px-3 py-3 text-left font-medium text-foreground sm:px-4"
                    >
                      Monumento
                    </th>
                    <td className="px-3 py-3 sm:px-4">
                      Una victoria por maravilla.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <p>
                Una{" "}
                <strong className="font-semibold text-foreground">rendición</strong> del
                rival no da ningún objeto de forma automática: el resumen de la partida
                no dice cuánto faltaba para la victoria sagrada ni para la maravilla,
                así que no se puede conceder solo. La excepción revisada a mano de abajo
                es la única forma de pedir una Reliquia pagana o un Monumento por
                rendición; la Moneda del Rey falsificada no se concede nunca así.
              </p>
              <aside
                className="rules-callout"
                aria-label="Excepción por rendición"
              >
                <p>
                  Hay una{" "}
                  <strong className="font-semibold text-foreground">
                    excepción revisada a mano
                  </strong>{" "}
                  para la{" "}
                  <strong className="font-semibold text-foreground">
                    Reliquia pagana
                  </strong>{" "}
                  y el{" "}
                  <strong className="font-semibold text-foreground">
                    Monumento
                  </strong>
                  : si el rival se rinde cuando faltaban{" "}
                  <strong className="font-semibold text-foreground">
                    5 minutos o menos
                  </strong>{" "}
                  para completar la{" "}
                  <strong className="font-semibold text-foreground">
                    victoria por maravilla
                  </strong>{" "}
                  (Monumento) o{" "}
                  <strong className="font-semibold text-foreground">
                    3 minutos o menos
                  </strong>{" "}
                  para la{" "}
                  <strong className="font-semibold text-foreground">
                    victoria sagrada o religiosa
                  </strong>{" "}
                  (Reliquia pagana), el jugador contacta con la organización por
                  el{" "}
                  <strong className="font-semibold text-foreground">
                    canal del evento en Discord
                  </strong>{" "}
                  o por un{" "}
                  <strong className="font-semibold text-foreground">
                    privado
                  </strong>
                  . Un admin revisa el{" "}
                  <strong className="font-semibold text-foreground">
                    VOD del directo
                  </strong>
                  , que tiene que seguir disponible en la plataforma donde se
                  emitió, y, si los tiempos encajan, le entrega el objeto a mano
                  desde el panel. El tiempo no se comprueba solo. La{" "}
                  <strong className="font-semibold text-foreground">
                    Moneda del Rey falsificada
                  </strong>{" "}
                  no tiene esta excepción.
                </p>
              </aside>
            </div>

            <h3 className="mt-6 font-semibold text-foreground">Desventajas</h3>
            <p className="mt-2">
              Cada objeto sortea una desventaja de su catálogo al ganarse, y el
              ganador la conoce en un privado de Discord, aunque no le afecta mientras
              no lance el objeto. Solo se cumple{" "}
              <strong className="font-semibold text-foreground">ganando</strong> una
              partida que respete la condición: una derrota no cierra ninguna
              desventaja, aunque respete la condición.
            </p>

            <div className="mt-5 flex flex-col gap-6">
              <div>
                <h4 className="text-base font-semibold text-foreground">
                  Reliquia pagana
                </h4>
                <div className="mt-2 overflow-x-auto overscroll-x-contain rounded-lg border border-line">
                  <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">
                      Desventajas de la Reliquia pagana y cuándo se cumplen.
                    </caption>
                    <thead className="bg-surface">
                      <tr className="text-left text-xs font-medium text-muted">
                        <th scope="col" className="w-[42%] px-3 py-2.5 sm:px-4">
                          Prohíbe
                        </th>
                        <th scope="col" className="px-3 py-2.5 sm:px-4">
                          Cumple cuando
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Recoger reliquias.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana sin haber recogido ninguna reliquia. Da igual que luego
                          la deposites o la pierdas: la recogida ya cuenta.
                        </td>
                      </tr>
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Crear unidades del monasterio.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana sin terminar ninguna unidad del monasterio.
                        </td>
                      </tr>
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Ganar por victoria sagrada o religiosa.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Se gana con otro motivo.
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h4 className="text-base font-semibold text-foreground">
                  Moneda del Rey falsificada
                </h4>
                <div className="mt-2 overflow-x-auto overscroll-x-contain rounded-lg border border-line">
                  <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">
                      Desventajas de la Moneda del Rey falsificada y cuándo se cumplen.
                    </caption>
                    <thead className="bg-surface">
                      <tr className="text-left text-xs font-medium text-muted">
                        <th scope="col" className="w-[42%] px-3 py-2.5 sm:px-4">
                          Prohíbe
                        </th>
                        <th scope="col" className="px-3 py-2.5 sm:px-4">
                          Cumple cuando
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Tener dos centros urbanos activos a la vez (2TC).
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana sin tener nunca dos activos a la vez; reconstruir tras
                          derribar el anterior se admite.
                        </td>
                      </tr>
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Crear unidades de combate en los cinco primeros minutos.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana sin terminar ninguna unidad de combate entre el segundo
                          1 y el 300.
                        </td>
                      </tr>
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Crear barcos pesqueros.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana sin terminar ningún barco pesquero.
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h4 className="text-base font-semibold text-foreground">
                  Monumento
                </h4>
                <div className="mt-2 overflow-x-auto overscroll-x-contain rounded-lg border border-line">
                  <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">
                      Desventajas del Monumento y cuándo se cumplen.
                    </caption>
                    <thead className="bg-surface">
                      <tr className="text-left text-xs font-medium text-muted">
                        <th scope="col" className="w-[42%] px-3 py-2.5 sm:px-4">
                          Prohíbe
                        </th>
                        <th scope="col" className="px-3 py-2.5 sm:px-4">
                          Cumple cuando
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Construir fuertes.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana sin construir ninguno en toda la partida. El fuerte es
                          el Keep genérico: quedan fuera los outposts, las murallas y
                          los landmarks únicos.
                        </td>
                      </tr>
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Construir murallas ni palizadas.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana sin construir ningún tramo, puerta ni torre de muralla o
                          de palizada. Que luego se destruya no lo arregla.
                        </td>
                      </tr>
                      <tr>
                        <th
                          scope="row"
                          className="px-3 py-3 text-left align-top font-medium text-foreground sm:px-4"
                        >
                          Ganar antes del minuto 25.
                        </th>
                        <td className="px-3 py-3 align-top sm:px-4">
                          Gana con 25 minutos o más de partida (1.500 segundos).
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <h3 className="mt-6 font-semibold text-foreground">
              Lanzamiento y devolución
            </h3>
            <div className="mt-2 flex flex-col gap-3">
              <p>
                El portador lanza el objeto a otro participante con el comando{" "}
                <strong className="font-semibold text-foreground">
                  /lanzar-objeto
                </strong>{" "}
                en Discord; la organización puede hacerlo desde el panel como respaldo.
                El lanzamiento es{" "}
                <strong className="font-semibold text-foreground">definitivo</strong> y
                cada lanzamiento es una tirada única: no se repite.
              </p>
              <p>
                La tirada puede devolverlo. La probabilidad depende de los puestos en
                la clasificación (1 es el primero) y del número de clasificados:
              </p>
              <p className="rounded-md border border-line bg-surface px-3 py-2.5 font-mono text-[13px] leading-6 text-foreground">
                min(0,99, max(0,01, (puestoObjetivo - puestoLanzador) /
                totalJugadores))
              </p>
              <ul className="flex flex-col gap-2">
                <li>
                  Lanzar a alguien peor clasificado sube la probabilidad de la
                  devolución; lanzar a alguien mejor la baja.
                </li>
                <li>
                  La probabilidad nunca es 0 ni 1: siempre hay tirada. Si falta el
                  puesto de alguno de los dos o no hay clasificados, es 0,01.
                </li>
              </ul>
            </div>

            <div className="mt-5 flex flex-col gap-3">
              <p>
                <strong className="font-semibold text-foreground">
                  Si no se devuelve
                </strong>
                , el objetivo pasa a ser el portador y tiene que cumplir la desventaja
                desde ese instante: sus victorias posteriores no suman los puntos de
                victoria ni el bono de eventos hasta que la cumpla. El lanzador deja de
                verse afectado si era él quien la tenía activa; el ganador nunca la tuvo
                mientras no lanzó el objeto. El nuevo portador puede volver a lanzarlo.
              </p>
              <p>
                <strong className="font-semibold text-foreground">Si se devuelve</strong>
                , la desventaja la cumple el lanzador y el objeto se pierde: no vuelve
                a su mano, no se puede relanzar y el objetivo no llega a recibirlo. Si
                el lanzador no tenía una desventaja activa, esta empieza a contar desde
                el lanzamiento; si ya la tenía, conserva su comienzo. Sus victorias
                desde ese momento no suman los puntos de victoria hasta que la cumpla.
              </p>
              <p>
                Un mismo objetivo no puede recibir el mismo objeto dos veces el mismo
                día UTC, ni tener dos objetos del mismo tipo en su poder, ni recibir uno
                del mismo tipo ese día.
              </p>
            </div>

            <h3 className="mt-6 font-semibold text-foreground">Cómo se cumple</h3>
            <div className="mt-2 flex flex-col gap-3">
              <p>
                La desventaja se cumple con la primera{" "}
                <strong className="font-semibold text-foreground">victoria</strong>{" "}
                posterior al lanzamiento —o a la devolución, si te la quedaste al
                lanzar— que respete la condición, según el resumen de la partida. Una
                derrota no la cumple, respete o no la condición. Desde esa victoria el
                portador vuelve a cobrar los puntos de victoria y el bono de eventos.
              </p>
              <p>
                Las partidas de la ventana con desventaja activa siguen contando para el
                resto de objetivos y para la clasificación, pero no pagan esos puntos.
                La partida que ya tenía en juego al recibir la desventaja no se ve
                afectada; la siguiente que empiece, sí. Un objeto ganado y sin lanzar no
                aplica ninguna desventaja: todas las partidas del ganador puntúan con
                normalidad.
              </p>
              <p>
                Una partida con datos insuficientes no cumple ni incumple: el objeto
                sigue pendiente y la organización puede darlo por cumplido a mano.
              </p>
            </div>

            <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
              Solo hay objetos si la edición tiene activado el modo de objetos:
              apagado, dejan de repartirse y el historial anterior se conserva.
              Premios, lanzamientos, devoluciones y cumplimientos se ven en el{" "}
              <Link
                href="/objetos"
                className="text-accent underline underline-offset-4 hover:text-accent-strong"
              >
                historial de objetos
              </Link>
              .
            </p>
          </section>

          <section id="normas" className="league-doc-section">
            <SectionHeading title="Normas" />
            <p className="mt-4">
              Estas normas son de obligado cumplimiento una vez dentro del torneo:
              incumplirlas es{" "}
              <strong className="font-semibold text-foreground">
                motivo de expulsión
              </strong>
              .
            </p>

            <ol className="mt-5 list-decimal space-y-3 pl-6">
              <li>
                <strong className="font-semibold text-foreground">
                  Cuenta real y personal.
                </strong>{" "}
                Cada participante compite con una única cuenta propia. No se
                admiten cuentas <em>smurf</em> (alternativas o de segunda cuenta)
                ni hacer pasar por propia la cuenta de otra persona.
              </li>
              <li>
                <strong className="font-semibold text-foreground">
                  Partidas de posicionamiento.
                </strong>{" "}
                Hay que haber completado las 5 partidas de posicionamiento de{" "}
                <em>ranked</em> 1vs1 de la temporada actual o de la anterior.
              </li>
              <li>
                <strong className="font-semibold text-foreground">
                  Presencia en Discord.
                </strong>{" "}
                Hay que permanecer en el servidor de Discord del torneo durante
                todo el torneo: es el canal oficial por el que la organización
                avisa y resuelve dudas.
              </li>
              {/* La retransmisión es la única norma condicional: la edición decide
                  si existe (`streamingRequired`). Con la norma apagada no se lista,
                  porque no hay nada que cumplir. */}
              {streamingRequired ? (
                <li>
                  <strong className="font-semibold text-foreground">
                    Retransmisión en directo.
                  </strong>{" "}
                  Es obligatorio declarar al menos un canal de Twitch, YouTube o
                  Kick y emitir las partidas del torneo en directo por alguno de
                  ellos. Más del 50 % de la emisión debe ser hablado en español.
                  El título de la emisión debe incluir{" "}
                  <code className="font-mono text-[0.92em] font-semibold text-foreground">
                    #LaLigaHispana
                  </code>
                  : es la obligación que identifica el directo como del torneo.
                  Como recomendación, añade el comando{" "}
                  <code className="font-mono text-[0.92em] font-semibold text-foreground">
                    !laligahispana
                  </code>{" "}
                  al chat de tu canal, para que quien vea el directo sepa que está
                  siguiendo la liga. La organización comprueba que el canal esté
                  emitiendo durante las partidas; no se exige ninguna categoría ni
                  título concreto, solo que el canal esté en directo. Una partida
                  deja de contar para el torneo si el canal estuvo sin emitir dentro
                  de ella más minutos de los tolerados o si nunca se le vio en
                  directo. Revisar el VOD puede devolverla al torneo.
                </li>
              ) : null}
              <li id="historial" className="league-doc-section">
                <strong className="font-semibold text-foreground">
                  Historial público.
                </strong>{" "}
                El historial de partidas de la cuenta debe mantenerse en público
                (en el juego, ajuste <em>Share History</em>), para que la
                organización pueda revisar cualquier partida.
              </li>
              <li>
                <strong className="font-semibold text-foreground">
                  Partidas verificables.
                </strong>{" "}
                Las partidas de ladder deben llegar a la organización y poder
                verificarse. Una partida que no llega o no se puede comprobar queda
                pendiente de revisión.
              </li>
              <li>
                <strong className="font-semibold text-foreground">
                  Jugar hasta el final.
                </strong>{" "}
                Está prohibido abandonar o dejarse perder de forma continuada para
                manipular el elo: bajar de elo para después ganar puntos contra
                rivales por debajo de tu nivel habitual.
              </li>
              <li>
                <strong className="font-semibold text-foreground">
                  Sin rivales repetidos.
                </strong>{" "}
                No se puede forzar para jugar contra el mismo rival en 1vs1 para acumular victorias de forma intencionada.
              </li>
            </ol>

            <p className="mt-6 border-t border-line pt-5 text-sm text-muted">
              Para vigilar el cumplimiento de estas reglas, la organización cuenta
              con un sistema de alertas: la web revisa las partidas de forma
              automática y deja constancia de los comportamientos sospechosos
              recogidos en este reglamento (manipulación del elo, rivales
              repetidos, historial no público, partidas que no llegan y{" "}
              {streamingRequired
                ? "ausencia del Discord o falta de canal de directo"
                : "ausencia del Discord"}
              ). Las alertas son avisos para
              que la organización revise cada caso: no son sanciones automáticas y
              la decisión final es siempre de la organización.
            </p>
          </section>

          <section id="organizacion" className="league-doc-section">
            <SectionHeading title="Organización" />
            <ul className="mt-4 flex flex-col gap-3">
              <li>
                <strong className="font-semibold text-foreground">
                  Aprueba, rechaza o edita
                </strong>{" "}
                participantes.
              </li>
              <li>
                Puede <strong className="font-semibold text-foreground">expulsar</strong>{" "}
                a un participante: deja de puntuar, conserva todos sus datos y se puede
                revertir.
              </li>
              <li>
                Puede{" "}
                <strong className="font-semibold text-foreground">
                  anular partidas ganadas
                </strong>
                : dejan de contar sin borrarse y se pueden revertir.
              </li>
              <li>
                Cada expulsión y cada anulación queda{" "}
                <strong className="font-semibold text-foreground">registrada</strong>{" "}
                con su razón pública y su autor, se anuncia en el canal de avisos de
                Discord y se avisa por privado a la persona afectada.
              </li>
              <li>
                Un cambio de estructura del reglamento{" "}
                <strong className="font-semibold text-foreground">sube la versión</strong>{" "}
                y recalcula la clasificación.
              </li>
            </ul>
            <div className="mt-8 border-t border-line pt-6">
              <CreditsBlock />
            </div>
          </section>
        </article>
      </div>
    </div>
  );
}
