"use client";

import { useEffect, useState } from "react";
import { countdownParts, countdownTarget } from "@/lib/format";

/**
 * Cuánto queda para el torneo, como las tres celdas del marcador de la portada.
 *
 * Cuenta una cosa u otra según el momento, y **el objetivo y la fase salen del
 * mismo cálculo** (`countdownTarget()`), no de dos comparaciones de fechas: antes
 * de empezar apunta al inicio del torneo («para que empiece el torneo») y, ya en
 * marcha, al cierre («para que termine el torneo»). Cuando no hay nada que
 * contar —torneo terminado, o ventana abierta que ya arrancó— la función
 * devuelve `null` y el contador no se pinta: la columna sigue teniendo sentido
 * con la fase, las fechas y el resto de datos.
 *
 * Las celdas son siempre tres —días, horas y min—, como un marcador: el ancho no
 * cambia de una lectura a otra y la cifra se encuentra siempre en el mismo sitio.
 * La cifra no se redondea al alza; se trunca al minuto, que es la precisión que
 * promete el texto.
 *
 * El primer render usa `serverNow`, el instante en que el servidor pintó la
 * página, para que el HTML y la hidratación coincidan: llamar aquí a `new Date()`
 * daría un valor distinto en servidor y cliente y React lo marcaría como
 * desajuste. Ya montado, el contador salta a la hora real y se recalcula cada
 * minuto. Es el **único** temporizador de la portada: el refresco de datos
 * (`LiveRefresh`) corre por su cuenta y no depende de este.
 */
export function TournamentCountdown({
  from,
  to,
  serverNow,
}: {
  /** Inicio de la ventana del torneo, en ISO. */
  from: string;
  /** Fin de la ventana del torneo, en ISO; `null` en una ventana abierta. */
  to: string | null;
  /** Instante en que el servidor pintó la página, en ISO. */
  serverNow: string;
}) {
  const [now, setNow] = useState(() => new Date(serverNow));

  useEffect(() => {
    const update = () => setNow(new Date());
    // Primer ajuste al minuto en punto y de ahí en adelante cada minuto: los
    // límites de la ventana caen en medianoche UTC, así que la cifra cambia en
    // el segundo :00 y conviene leerla en el minuto que toca, no con retraso.
    const untilNextMinute = 60_000 - (Date.now() % 60_000);
    let timer: ReturnType<typeof setInterval> | undefined;

    const start = setTimeout(() => {
      update();
      timer = setInterval(update, 60_000);
    }, untilNextMinute);

    return () => {
      clearTimeout(start);
      if (timer !== undefined) {
        clearInterval(timer);
      }
    };
  }, []);

  const target = countdownTarget({ from, to }, now);

  if (target === null) {
    return null;
  }

  const parts = countdownParts(target.target, now);

  if (parts === null) {
    return null;
  }

  const cells = [
    { id: "dias", value: parts.days, label: parts.days === 1 ? "día" : "días" },
    {
      id: "horas",
      value: parts.hours,
      label: parts.hours === 1 ? "hora" : "horas",
    },
    { id: "min", value: parts.minutes, label: "min" },
  ];

  return (
    <div className="home-countdown">
      <time
        className="home-countdown-cells"
        dateTime={target.target.toISOString()}
      >
        {cells.map((cell) => (
          <span className="home-countdown-cell" key={cell.id}>
            <span className="home-countdown-value">{cell.value}</span>
            <span className="home-countdown-label">{cell.label}</span>
          </span>
        ))}
      </time>
      <p className="home-countdown-note">
        {target.phase === "before"
          ? "para que empiece el torneo"
          : "para que termine el torneo"}
      </p>
    </div>
  );
}
