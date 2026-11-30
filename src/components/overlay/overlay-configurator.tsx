"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowDownLeft } from "@phosphor-icons/react/dist/csr/ArrowDownLeft";
import { ArrowDownRight } from "@phosphor-icons/react/dist/csr/ArrowDownRight";
import { ArrowUpLeft } from "@phosphor-icons/react/dist/csr/ArrowUpLeft";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { MagnifyingGlass } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";

import { countryFlagUrl } from "@/lib/flag";
import { normalizeSearchText } from "@/lib/format";
import type {
  OverlayClasificacion,
  OverlayEventoObjetivo,
  OverlayObjetivo,
  OverlayObjetoEvento,
  OverlayObjetoEventoTipo,
} from "@/lib/overlay-api";
import {
  DEFAULT_OVERLAY_CONFIG,
  overlayAnimates,
  overlayDemoContrario,
  overlayEventKind,
  overlayEventView,
  overlayPreviewUrl,
  type OverlayConfig,
  type OverlayConfiguratorParticipant,
  type OverlayEventKind,
  type OverlayObjetoDemo,
  type OverlayPosition,
  type OverlaySize,
} from "@/lib/overlay-view";
import { PlayerAvatar } from "@/components/player-avatar";

/** El tamaño de fuente de OBS que corresponde a cada tamaño de tarjeta. */
const OBS_SIZE: Readonly<Record<OverlaySize, string>> = {
  compacto: "360 × 320",
  normal: "400 × 360",
  grande: "460 × 400",
};

/** Las cuatro esquinas, en el orden en que se leen en una rejilla de 2 × 2. */
const POSITION_OPTIONS: ReadonlyArray<{
  value: OverlayPosition;
  label: string;
  Icon: typeof ArrowUpLeft;
}> = [
  { value: "tl", label: "Arriba izquierda", Icon: ArrowUpLeft },
  { value: "tr", label: "Arriba derecha", Icon: ArrowUpRight },
  { value: "bl", label: "Abajo izquierda", Icon: ArrowDownLeft },
  { value: "br", label: "Abajo derecha", Icon: ArrowDownRight },
];

const SIZE_OPTIONS: ReadonlyArray<{ value: OverlaySize; label: string }> = [
  { value: "compacto", label: "Compacto" },
  { value: "normal", label: "Normal" },
  { value: "grande", label: "Grande" },
];

const SECTION_OPTIONS: ReadonlyArray<{ value: OverlayConfig["secciones"]; label: string }> = [
  { value: "ambas", label: "Todo" },
  { value: "ranking", label: "Clasificación" },
  { value: "objetivos", label: "Objetivos" },
];

/** El origen de la ventana no cambia durante la vida de la página. */
function subscribeToOrigin(): () => void {
  return () => {};
}

/** El catálogo de objetivos, para saber de qué tipo es cada evento. */
async function loadObjectives(): Promise<OverlayObjetivo[] | null> {
  try {
    const response = await fetch("/api/v0/objetivos", { cache: "no-store" });

    if (!response.ok) {
      return null;
    }

    const objectives: unknown = await response.json();

    return Array.isArray(objectives) ? (objectives as OverlayObjetivo[]) : null;
  } catch {
    return null;
  }
}

/** La fila del participante en `/clasificacion`, o `null` si no se puede leer. */
async function loadClassification(id: string): Promise<OverlayClasificacion | null> {
  try {
    const response = await fetch(`/api/v0/clasificacion?id=${encodeURIComponent(id)}`, {
      cache: "no-store",
    });

    if (!response.ok) {
      return null;
    }

    const rows = (await response.json()) as OverlayClasificacion[];

    return rows.find((row) => row.id === id) ?? null;
  } catch {
    return null;
  }
}

/**
 * El configurador del overlay: elegir participante, ajustar la tarjeta, copiar
 * la URL y probar las animaciones, con la vista previa al lado y los pasos de
 * OBS.
 *
 * Es un taller de dos piezas: el selector de participantes en un carril a la
 * izquierda y el lienzo de OBS a la derecha —con su URL y sus pruebas debajo—, y
 * una banda de ajustes cerrada por filetes al final. El carril y el lienzo se
 * apilan en móvil, donde la lista se queda con un alto máximo y desplaza por
 * dentro para no comerse la pantalla.
 *
 * La selección es estado local; la URL se construye con el origen público si lo
 * hay y, si no, con el de la ventana. Los botones de prueba lanzan un
 * `postMessage` solo al iframe de la vista previa: no tocan el torneo.
 *
 * Los ejemplos de objeto llegan hechos del servidor (`objetosDemo`), desde el
 * catálogo real; aquí solo se les cambia el contrario por uno que no sea el
 * jugador retransmitido, para que la ficha no se dedique a sí misma.
 */
export function OverlayConfigurator({
  participants,
  siteOrigin,
  objetosDemo,
}: {
  participants: OverlayConfiguratorParticipant[];
  siteOrigin: string | null;
  objetosDemo: OverlayObjetoDemo;
}) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(participants[0]?.id ?? "");
  const [config, setConfig] = useState<OverlayConfig>(DEFAULT_OVERLAY_CONFIG);
  const [copied, setCopied] = useState(false);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // El origen público puede no estar configurado. En el servidor se usa el que
  // haya (o `null`); en el navegador, el de la ventana, para que la URL copiada
  // sea absoluta y se pueda pegar en OBS. `useSyncExternalStore` resuelve la
  // diferencia sin un `setState` en un efecto.
  const origin = useSyncExternalStore<string | null>(
    subscribeToOrigin,
    () => window.location.origin,
    () => siteOrigin,
  );

  useEffect(
    () => () => {
      if (copyTimer.current !== null) {
        clearTimeout(copyTimer.current);
      }
    },
    [],
  );

  const filtered = useMemo(() => {
    const needle = normalizeSearchText(query.trim());

    if (needle === "") {
      return participants;
    }

    return participants.filter((participant) =>
      normalizeSearchText(`${participant.alias} ${participant.pais ?? ""}`).includes(
        needle,
      ),
    );
  }, [participants, query]);

  const selected =
    participants.find((participant) => participant.id === selectedId) ??
    participants[0] ??
    null;

  // La vista previa vive en el mismo origen, así que va relativa; la URL que se
  // copia y se pega en OBS va absoluta.
  const previewUrl =
    selected === null ? "about:blank" : overlayPreviewUrl(null, selected.id, config);
  const publicUrl =
    selected === null ? "" : overlayPreviewUrl(origin, selected.id, config);

  // Las pruebas comparten regla: sin animaciones, sin iframe cargado o sin
  // participante no hay a quién enseñarle la demo.
  const demoDisabled = !config.animaciones || !iframeLoaded || selected === null;

  // El iframe puede acabar de cargar antes de que React hidrate, y entonces el
  // evento de carga no llega nunca: la tarjeta se vería, pero las pruebas
  // seguirían desactivadas. El efecto mira el documento al montar y vuelve a
  // escuchar la carga cada vez que cambia la URL.
  useEffect(() => {
    const frame = iframeRef.current;

    if (frame === null) {
      return;
    }

    const markLoaded = () => setIframeLoaded(true);

    if (frame.contentDocument?.readyState === "complete") {
      markLoaded();
      return;
    }

    frame.addEventListener("load", markLoaded);

    return () => frame.removeEventListener("load", markLoaded);
  }, [previewUrl]);

  if (participants.length === 0) {
    return null;
  }

  function selectParticipant(id: string) {
    if (id === selected?.id) {
      return;
    }

    setSelectedId(id);
    setIframeLoaded(false);
    setCopied(false);
    setDemoNotice(null);
  }

  function updateConfig(patch: Partial<OverlayConfig>) {
    const next = { ...config, ...patch };

    if (
      next.posicion === config.posicion &&
      next.tamano === config.tamano &&
      next.secciones === config.secciones &&
      next.animaciones === config.animaciones
    ) {
      return;
    }

    setConfig(next);
    setIframeLoaded(false);
    setCopied(false);
  }

  async function copyUrl() {
    if (publicUrl === "") {
      return;
    }

    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);

      if (copyTimer.current !== null) {
        clearTimeout(copyTimer.current);
      }

      copyTimer.current = setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Sin permiso de portapapeles, se deja el texto seleccionado para copiar a
      // mano, que es el siguiente gesto que espera quien pulsó el botón.
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    }
  }

  function postDemo(objetivoId: string, evento: OverlayEventoObjetivo) {
    if (!config.animaciones || !iframeLoaded || selected === null) {
      return;
    }

    iframeRef.current?.contentWindow?.postMessage(
      { type: "overlay:demo", objetivoId, evento },
      window.location.origin,
    );
  }

  async function loadDemoEvent(
    kind: OverlayEventKind,
  ): Promise<{ objetivoId: string; evento: OverlayEventoObjetivo } | null> {
    const target = selected;

    if (target === null) {
      return null;
    }

    const [row, objectives] = await Promise.all([
      loadClassification(target.id),
      loadObjectives(),
    ]);

    if (row === null || objectives === null) {
      return null;
    }

    const catalog = new Map(objectives.map((objective) => [objective.id, objective]));
    let latest: { objetivoId: string; evento: OverlayEventoObjetivo } | null = null;

    for (const [objetivoId, evento] of Object.entries(row.eventos_objetivos)) {
      const objective = catalog.get(objetivoId);

      if (objective === undefined) {
        continue;
      }

      const view = overlayEventView(objetivoId, evento, objective);

      if (overlayEventKind(view) !== kind || !overlayAnimates(view)) {
        continue;
      }

      if (latest === null || Date.parse(evento.fechahora) >= Date.parse(latest.evento.fechahora)) {
        latest = { objetivoId, evento };
      }
    }

    return latest;
  }

  async function testAnimation(kind: OverlayEventKind) {
    if (selected === null || !config.animaciones || !iframeLoaded) {
      return;
    }

    const source = await loadDemoEvent(kind);

    if (source === null) {
      setDemoNotice("Este participante no tiene un objetivo de ese tipo para reproducir.");
      return;
    }

    setDemoNotice(null);
    postDemo(source.objetivoId, source.evento);
  }

  function testObjeto(tipo: OverlayObjetoEventoTipo) {
    const target = selected;

    if (target === null || !config.animaciones || !iframeLoaded) {
      return;
    }

    const evento: OverlayObjetoEvento = {
      ...objetosDemo[tipo],
      id: `demo:${tipo}:${Date.now()}`,
      fechahora: new Date().toISOString(),
      contrario: overlayDemoContrario(participants, target.id),
    };

    setDemoNotice(null);
    iframeRef.current?.contentWindow?.postMessage(
      { type: "overlay:demo-objeto", evento },
      window.location.origin,
    );
  }

  async function testLossAnimation() {
    const target = selected;

    if (target === null || !config.animaciones || !iframeLoaded) {
      return;
    }

    const [row, objectives] = await Promise.all([
      loadClassification(target.id),
      loadObjectives(),
    ]);

    if (objectives === null) {
      setDemoNotice("No se ha podido leer el catálogo de objetivos.");
      return;
    }

    const byId = new Map(objectives.map((objective) => [objective.id, objective]));
    const eventos = row?.eventos_objetivos ?? {};
    const perdido = Object.entries(eventos).find(
      ([id, evento]) => evento.tipo === "perdido" && byId.get(id)?.volatil === true,
    );

    if (perdido !== undefined) {
      setDemoNotice(null);
      postDemo(perdido[0], perdido[1]);
      return;
    }

    // Sin una pérdida reciente, usa una competición real para probar la tarjeta.
    const competencia =
      Object.keys(eventos).find((id) => byId.get(id)?.volatil === true) ??
      objectives.find((objective) => objective.volatil)?.id;

    if (competencia === undefined) {
      setDemoNotice("No hay competiciones en el catálogo para probar la pérdida.");
      return;
    }

    setDemoNotice(null);
    postDemo(competencia, {
      tipo: "perdido",
      fechahora: new Date().toISOString(),
      progreso: { propio: 0 },
    });
  }

  return (
    <>
      <div className="overlay-studio">
        <aside className="overlay-rail" aria-labelledby="overlay-participants-heading">
          <div className="overlay-rail-head">
            <div className="overlay-rail-title">
              <h2 id="overlay-participants-heading">Participantes</h2>
              <p className="overlay-rail-count" role="status">
                {query.trim() === ""
                  ? `${participants.length} ${participants.length === 1 ? "participante" : "participantes"}`
                  : `${filtered.length} de ${participants.length}`}
              </p>
            </div>

            <p className="overlay-rail-note">
              Busca tu nombre y pulsa tu fila. Solo aparecen participantes con
              clasificación publicada.
            </p>

            <label className="overlay-search">
              <span className="sr-only">Buscar tu nombre</span>
              <MagnifyingGlass size={16} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Busca tu nombre…"
              />
            </label>
          </div>

          {filtered.length === 0 ? (
            <p className="overlay-rail-empty">
              Ningún participante coincide con la búsqueda.
            </p>
          ) : (
            <ul className="overlay-players">
              {filtered.map((participant) => {
                const flag = countryFlagUrl(participant.pais);
                const active = participant.id === selected?.id;

                return (
                  <li key={participant.id}>
                    <button
                      type="button"
                      onClick={() => selectParticipant(participant.id)}
                      aria-pressed={active}
                      className="overlay-player"
                    >
                      <PlayerAvatar
                        name={participant.alias}
                        avatarUrl={participant.avatarUrl}
                        className="size-8 text-[11px]"
                        shape="circle"
                      />
                      <span className="overlay-player-name">{participant.alias}</span>
                      {flag ? (
                        // eslint-disable-next-line @next/next/no-img-element -- bandera de flagcdn
                        <img
                          src={flag}
                          alt=""
                          width={18}
                          height={12}
                          loading="lazy"
                          decoding="async"
                          className="overlay-player-flag"
                        />
                      ) : null}
                      <span className="overlay-player-points" aria-hidden="true">
                        {participant.points.toLocaleString("es-ES")} pts
                      </span>
                      <span className="sr-only">
                        {participant.points.toLocaleString("es-ES")} puntos
                      </span>
                      {active ? (
                        <Check size={14} aria-hidden="true" className="overlay-player-check" />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <div className="overlay-main">
          <section className="overlay-preview" aria-labelledby="overlay-preview-heading">
            <div className="overlay-preview-head">
              <h2 id="overlay-preview-heading">Vista previa</h2>
              {selected !== null ? (
                <p className="overlay-preview-owner">
                  Overlay de <strong>{selected.alias}</strong>
                </p>
              ) : null}
            </div>

            <div className="overlay-stage">
              <iframe
                ref={iframeRef}
                key={previewUrl}
                src={previewUrl}
                title={
                  selected === null
                    ? "Vista previa del overlay"
                    : `Vista previa del overlay de ${selected.alias}`
                }
                className="overlay-stage-frame"
              />
            </div>

            <div className="overlay-url">
              <input
                ref={urlInputRef}
                readOnly
                value={publicUrl}
                aria-label="URL del overlay"
                onFocus={(event) => event.currentTarget.select()}
                className="overlay-url-input"
              />
              <div className="overlay-url-actions">
                <button
                  type="button"
                  onClick={() => void copyUrl()}
                  className="overlay-action overlay-action-primary"
                >
                  <span aria-live="polite">{copied ? "Copiado" : "Copiar URL"}</span>
                </button>
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="overlay-action overlay-action-secondary"
                >
                  Abrir en una pestaña nueva
                </a>
              </div>
            </div>

            <div className="overlay-demos">
              <div
                role="group"
                aria-labelledby="overlay-demo-puntos"
                className="overlay-demo-row"
              >
                <span id="overlay-demo-puntos" className="overlay-demo-label">
                  Puntos
                </span>
                <div className="overlay-demo-buttons">
                  <button
                    type="button"
                    onClick={() => void testAnimation("directo")}
                    disabled={demoDisabled}
                    className="overlay-demo-button"
                  >
                    Probar puntos
                  </button>
                </div>
              </div>

              <div
                role="group"
                aria-labelledby="overlay-demo-meta"
                className="overlay-demo-row"
              >
                <span id="overlay-demo-meta" className="overlay-demo-label">
                  Meta
                </span>
                <div className="overlay-demo-buttons">
                  <button
                    type="button"
                    onClick={() => void testAnimation("meta")}
                    disabled={demoDisabled}
                    className="overlay-demo-button"
                  >
                    Probar meta
                  </button>
                  <button
                    type="button"
                    onClick={() => void testAnimation("liderato")}
                    disabled={demoDisabled}
                    className="overlay-demo-button"
                  >
                    Probar 1º
                  </button>
                  <button
                    type="button"
                    onClick={() => void testLossAnimation()}
                    disabled={demoDisabled}
                    className="overlay-demo-button overlay-demo-button-loss"
                  >
                    Probar pérdida
                  </button>
                </div>
              </div>

              <div
                role="group"
                aria-labelledby="overlay-demo-objetos"
                className="overlay-demo-row"
              >
                <span id="overlay-demo-objetos" className="overlay-demo-label">
                  Objetos
                </span>
                <div className="overlay-demo-buttons">
                  <button
                    type="button"
                    onClick={() => testObjeto("recibido")}
                    disabled={demoDisabled}
                    className="overlay-demo-button"
                  >
                    Probar objeto recibido
                  </button>
                  <button
                    type="button"
                    onClick={() => testObjeto("lanzado")}
                    disabled={demoDisabled}
                    className="overlay-demo-button"
                  >
                    Probar objeto lanzado
                  </button>
                  <button
                    type="button"
                    onClick={() => testObjeto("devuelto")}
                    disabled={demoDisabled}
                    className="overlay-demo-button"
                  >
                    Probar objeto devuelto
                  </button>
                </div>
              </div>

              <p className="overlay-demo-note">
                {config.animaciones
                  ? (demoNotice ??
                    "Reproduce cada animación en la vista previa; no cambia nada del torneo.")
                  : "Activa las animaciones para probarlas."}
              </p>
            </div>
          </section>
        </div>
      </div>

      <section className="overlay-settings" aria-labelledby="overlay-settings-heading">
        <h2 id="overlay-settings-heading" className="overlay-settings-title">
          Configuración y OBS
        </h2>

        <div className="overlay-settings-grid">
          <fieldset className="overlay-setting">
            <legend>Posición</legend>
            <div className="overlay-positions">
              {POSITION_OPTIONS.map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => updateConfig({ posicion: value })}
                  aria-pressed={config.posicion === value}
                  className="overlay-option"
                >
                  <Icon size={14} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="overlay-setting">
            <legend>Tamaño</legend>
            <div className="overlay-options">
              {SIZE_OPTIONS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => updateConfig({ tamano: value })}
                  aria-pressed={config.tamano === value}
                  className="overlay-option"
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="overlay-setting">
            <legend>Qué mostrar</legend>
            <div className="overlay-options">
              {SECTION_OPTIONS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => updateConfig({ secciones: value })}
                  aria-pressed={config.secciones === value}
                  className="overlay-option"
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="overlay-setting">
            <legend>Animaciones</legend>
            <label className="overlay-toggle">
              <input
                type="checkbox"
                checked={config.animaciones}
                onChange={(event) => updateConfig({ animaciones: event.target.checked })}
              />
              Mostrar animaciones al cumplir o progresar
            </label>
          </fieldset>
        </div>

        <div className="overlay-obs">
          <div>
            <h3>Añadir a OBS</h3>
            <p>
              Fuente de navegador ·{" "}
              <strong>{OBS_SIZE[config.tamano]}</strong> · sin fondo
            </p>
          </div>
          <ol className="overlay-obs-steps">
            <li>
              Añade una fuente de <strong>Navegador</strong> a la escena.
            </li>
            <li>Pega la URL de la vista previa.</li>
            <li>
              Usa el tamaño indicado arriba o, a pantalla completa,{" "}
              <strong>1920 × 1080</strong>.
            </li>
            <li>No añadas fondo: la página ya es transparente.</li>
            <li>Activa «Refrescar el navegador cuando la escena se active».</li>
            <li>El contenido se actualiza solo cada 30 segundos.</li>
          </ol>
        </div>
      </section>
    </>
  );
}
