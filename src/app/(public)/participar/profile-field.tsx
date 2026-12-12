"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { PlayerAvatar } from "@/components/player-avatar";
import {
  AUTOCOMPLETE_MAX_QUERY_LENGTH,
  AUTOCOMPLETE_MIN_QUERY_LENGTH,
  type ParticiparAutocompleteResponse,
  type ParticiparPlayer,
} from "@/lib/participar/autocomplete";
import { PROFILE_ID_MAX, PROFILE_ID_OUT_OF_RANGE_ERROR } from "@/lib/player-input";

/**
 * Campo de perfil de `/participar`: un solo control que **busca por nombre** en
 * AoE4World y **acepta el Profile ID escrito a mano**.
 *
 * La forma de lo escrito decide el modo, sin un selector aparte: solo dígitos es
 * un Profile ID y viaja tal cual; cualquier letra es una consulta a
 * `GET /api/participar/autocomplete`. La búsqueda espera a que la escritura se
 * detenga (`SEARCH_DEBOUNCE_MS`) y aborta la petición anterior, porque el
 * endpoint sale a AoE4World y cada pulsación no merece un viaje.
 *
 * El valor que se envía al formulario es siempre un `profileId` canónico, en un
 * `input` oculto con el `name="profileId"` que espera la Server Action: el del
 * perfil elegido o los dígitos escritos a mano. La acción no cambia.
 *
 * ## Teclado y lector de pantalla
 *
 * Es el patrón *combobox* de ARIA, como `PlayerCombobox` del panel: `role`,
 * `aria-expanded`, `aria-controls`, `aria-activedescendant` y flechas, Inicio y
 * Fin para recorrer la lista, Enter para elegir y Escape para cerrar. Las
 * opciones no reciben el foco: se queda en el campo, y por eso elegir con el
 * teclado no lo pierde. Tras elegir, el foco pasa a "Cambiar", que es el único
 * control que queda; al pulsarlo vuelve al campo, que reaparece.
 */

/** Espera entre la última tecla y la petición. */
const SEARCH_DEBOUNCE_MS = 350;

const UNAVAILABLE_MESSAGE =
  "La búsqueda no está disponible ahora mismo. Escribe tu Profile ID.";

const EMPTY_MESSAGE =
  "Sin coincidencias. Prueba con el nombre exacto o escribe tu Profile ID.";

type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; players: ParticiparPlayer[] }
  | { status: "empty" }
  | { status: "error" };

const IDLE: SearchState = { status: "idle" };

function isProfileId(value: string): boolean {
  return /^\d+$/.test(value);
}

/** Solo se pregunta a AoE4World por textos con letras y dentro del rango del endpoint. */
function isNameQuery(value: string): boolean {
  return (
    !isProfileId(value) &&
    value.length >= AUTOCOMPLETE_MIN_QUERY_LENGTH &&
    value.length <= AUTOCOMPLETE_MAX_QUERY_LENGTH
  );
}

/**
 * Nombres de país que ICU devuelve cuando no conoce el código. `of("ZZ")` da
 * "Región desconocida" en español y el propio código en otros: las dos cosas
 * cuentan como "sin país", no como un país.
 */
const UNKNOWN_REGION_NAMES = new Set(["región desconocida", "unknown region"]);

/**
 * `Intl.DisplayNames` de regiones, creado una vez. Puede no existir o no cargar
 * (runtime sin datos de locale), y entonces el país sale del rótulo del torneo.
 */
let regionNames: Intl.DisplayNames | null | undefined;

function regionDisplayNames(): Intl.DisplayNames | null {
  if (regionNames === undefined) {
    try {
      regionNames =
        typeof Intl.DisplayNames === "function"
          ? new Intl.DisplayNames(["es"], { type: "region" })
          : null;
    } catch {
      regionNames = null;
    }
  }

  return regionNames;
}

/**
 * País del perfil para pintarlo, resuelto desde el ISO.
 *
 * Se traduce aquí y no se usa el rótulo del torneo porque la lista de
 * `Setting["registration.countries"]` es la de los países admitidos: un perfil de
 * Austria o de Estados Unidos tiene ISO y no está en ella, y sin esta traducción
 * la fila se quedaría sin país. El rótulo canónico vuelve a entrar como reserva
 * cuando no hay ISO, cuando no son dos letras o cuando ICU devuelve el propio
 * código o "Región desconocida".
 *
 * Esto es solo para mostrar: la preselección del desplegable sigue usando el
 * rótulo del torneo, que es el único válido para guardar.
 */
function countryName(player: ParticiparPlayer): string | null {
  const iso = player.country?.trim().toLowerCase() ?? "";

  if (/^[a-z]{2}$/.test(iso)) {
    const names = regionDisplayNames();

    if (names !== null) {
      try {
        const label = names.of(iso.toUpperCase());

        if (
          label !== undefined &&
          label !== "" &&
          label.toLowerCase() !== iso &&
          !UNKNOWN_REGION_NAMES.has(label.toLowerCase())
        ) {
          return label;
        }
      } catch {
        // Un código que ICU rechaza no invalida la fila: cae al rótulo del torneo.
      }
    }
  }

  return player.countryLabel;
}

/** "Colombia · Profile ID 387963", sin dejar un separador suelto si no hay país. */
function metaLabel(player: ParticiparPlayer): string {
  return [countryName(player), `Profile ID ${player.profileId}`]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

type ProfileFieldProps = {
  /** Error de `profileId` que devuelve la Server Action. */
  error?: string;
  /** La ficha elegida, para precargar el nombre y el país del resto del formulario. */
  onPick: (player: ParticiparPlayer) => void;
};

export function ProfileField({ error, onPick }: ProfileFieldProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ParticiparPlayer | null>(null);
  const [search, setSearch] = useState<SearchState>(IDLE);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const focusInputRef = useRef(false);
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const panelId = `${baseId}-panel`;
  const listId = `${baseId}-list`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  const trimmed = query.trim();
  const digits = isProfileId(trimmed);
  const outOfRange = digits && Number(trimmed) > PROFILE_ID_MAX;
  const canSearch = isNameQuery(trimmed);
  const players = search.status === "ready" ? search.players : [];
  const expanded = open && canSearch && search.status !== "idle" && selected === null;
  const profileIdValue =
    selected !== null ? String(selected.profileId) : digits ? trimmed : "";

  // Una consulta por texto, con espera y aborto: la petición de una pulsación que
  // ya no está en pantalla no se deja terminar. Mientras tanto la lista enseña
  // "Buscando…", que lo pone `updateQuery` al cambiar el texto.
  useEffect(() => {
    if (!isNameQuery(trimmed)) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(
            `/api/participar/autocomplete?q=${encodeURIComponent(trimmed)}`,
            { signal: controller.signal },
          );

          // Un 502 no se reintenta solo: la ruta ya agotó su presupuesto y quien
          // está escribiendo tiene el camino manual delante.
          if (!response.ok) {
            setSearch({ status: "error" });
            setOpen(true);
            return;
          }

          const payload = (await response.json()) as ParticiparAutocompleteResponse;
          const found = Array.isArray(payload.players) ? payload.players : [];

          setSearch(
            found.length === 0 ? { status: "empty" } : { status: "ready", players: found },
          );
          setHighlighted(0);
          setOpen(true);
        } catch (failure) {
          if (failure instanceof DOMException && failure.name === "AbortError") {
            return;
          }

          setSearch({ status: "error" });
          setOpen(true);
        }
      })();
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  // Cierre al pulsar fuera, con `pointerdown` por la misma razón que el combobox
  // del panel: el `click` llega después del foco del elemento de fuera.
  useEffect(() => {
    if (!open) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", onPointerDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  // La opción resaltada tiene que verse dentro de la caja con scroll, o las
  // flechas moverían un resaltado invisible.
  useEffect(() => {
    if (!expanded) {
      return;
    }

    document
      .getElementById(`${baseId}-option-${highlighted}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [baseId, expanded, highlighted]);

  // Elegir desmonta el campo, así que el foco se recoloca a mano: en "Cambiar" al
  // elegir, y de vuelta en el campo al cambiar de perfil.
  useEffect(() => {
    if (selected !== null) {
      changeRef.current?.focus();
      return;
    }

    if (focusInputRef.current) {
      focusInputRef.current = false;
      inputRef.current?.focus();
    }
  }, [selected]);

  // Un nombre escrito sin elegir de la lista no es un Profile ID: se para aquí, con
  // el aviso del navegador, en vez de dejar que la Server Action conteste que el
  // campo no es un número.
  useEffect(() => {
    const input = inputRef.current;

    if (input === null) {
      return;
    }

    input.setCustomValidity(
      trimmed === "" || digits
        ? ""
        : "Elige un perfil de la lista o escribe tu Profile ID.",
    );
  }, [digits, trimmed]);

  function updateQuery(value: string) {
    setQuery(value);
    setOpen(true);
    setHighlighted(0);

    if (isNameQuery(value.trim())) {
      setSearch((current) => (current.status === "loading" ? current : { status: "loading" }));
    }
  }

  function choose(player: ParticiparPlayer) {
    setSelected(player);
    setQuery("");
    setSearch(IDLE);
    setOpen(false);
    setHighlighted(0);
    onPick(player);
  }

  function changeProfile() {
    focusInputRef.current = true;
    setSelected(null);
    setQuery("");
    setSearch(IDLE);
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();

      if (!expanded) {
        setOpen(true);
        return;
      }

      if (players.length > 0) {
        setHighlighted((current) => (current + 1) % players.length);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();

      if (expanded && players.length > 0) {
        setHighlighted((current) => (current - 1 + players.length) % players.length);
      }
      return;
    }

    if (expanded && event.key === "Home") {
      event.preventDefault();
      setHighlighted(0);
      return;
    }

    if (expanded && event.key === "End") {
      event.preventDefault();
      setHighlighted(Math.max(players.length - 1, 0));
      return;
    }

    // Sin lista no se intercepta Enter: el envío del formulario sigue funcionando
    // cuando lo escrito es un Profile ID a mano.
    if (event.key === "Enter" && expanded && players.length > 0) {
      event.preventDefault();

      const player = players[highlighted];

      if (player !== undefined) {
        choose(player);
      }
      return;
    }

    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      setOpen(false);
    }
  }

  const notice = error
    ? null
    : outOfRange
      ? { text: PROFILE_ID_OUT_OF_RANGE_ERROR, tone: "danger" as const }
      : digits
        ? { text: `Se usará el Profile ID ${trimmed}.`, tone: "muted" as const }
        : null;
  const describedBy =
    [notice === null ? null : "profile-id-note", "profile-message"]
      .filter((id): id is string => id !== null)
      .join(" ");

  const announcement =
    selected !== null
      ? `Perfil elegido: ${selected.name}, Profile ID ${selected.profileId}.`
      : search.status === "loading"
        ? "Buscando perfiles en AoE4World."
        : search.status === "ready"
          ? `${players.length} ${players.length === 1 ? "perfil encontrado" : "perfiles encontrados"}. Usa las flechas para recorrer la lista y Enter para elegir.`
          : search.status === "empty"
            ? EMPTY_MESSAGE
            : search.status === "error"
              ? UNAVAILABLE_MESSAGE
              : "";

  return (
    <div className="col-span-full flex flex-col gap-1.5">
      <input type="hidden" name="profileId" value={profileIdValue} />

      {selected === null ? (
        <label id={labelId} htmlFor="profile" className="text-sm font-medium text-foreground">
          Perfil
        </label>
      ) : (
        <span id={labelId} className="text-sm font-medium text-foreground">
          Perfil
        </span>
      )}

      {selected === null ? (
        <div ref={rootRef} className="relative">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted"
          >
            <SearchIcon className="size-4" />
          </span>
          <input
            ref={inputRef}
            id="profile"
            required
            role="combobox"
            aria-expanded={expanded}
            aria-controls={search.status === "ready" ? listId : panelId}
            aria-autocomplete="list"
            aria-activedescendant={
              expanded && players.length > 0 ? optionId(highlighted) : undefined
            }
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            onKeyDown={onKeyDown}
            onFocus={() => {
              if (canSearch && search.status !== "idle") {
                setOpen(true);
              }
            }}
            placeholder="Busca tu nombre en AoE4World o escribe tu Profile ID"
            autoComplete="off"
            spellCheck={false}
            className={`h-10 w-full rounded-md border bg-background pl-10 pr-3 text-foreground transition-colors placeholder:text-muted focus:border-accent-strong ${
              error ? "border-danger/60" : "border-line"
            }`}
          />

          {expanded ? (
            <div
              id={panelId}
              className="absolute inset-x-0 top-[calc(100%_+_8px)] z-20 overflow-hidden rounded-md border border-line bg-surface-raised shadow-[0_24px_48px_rgba(0,0,0,0.5)]"
            >
              {search.status === "ready" ? (
                <ul
                  id={listId}
                  role="listbox"
                  aria-label="Perfiles de AoE4World"
                  className="max-h-[300px] overflow-y-auto overscroll-contain py-1"
                >
                  {players.map((player, index) => (
                    <li
                      key={player.profileId}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === highlighted}
                      // `preventDefault` para que el campo no pierda el foco antes
                      // de elegir, igual que en el combobox del panel.
                      onMouseDown={(event) => {
                        event.preventDefault();
                        choose(player);
                      }}
                      onMouseEnter={() => setHighlighted(index)}
                      className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 ${
                        index === highlighted ? "bg-surface" : ""
                      }`}
                    >
                      <PlayerAvatar
                        name={player.name}
                        avatarUrl={player.avatarUrl}
                        className="size-9 text-xs"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {player.name}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {metaLabel(player)}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs font-medium text-accent">
                        {index === highlighted ? "Elegir" : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-3 py-3 text-sm leading-relaxed text-muted">
                  {search.status === "loading"
                    ? "Buscando…"
                    : search.status === "error"
                      ? UNAVAILABLE_MESSAGE
                      : EMPTY_MESSAGE}
                </p>
              )}

              {search.status === "ready" ? (
                <p className="border-t border-line px-3 py-2 text-xs leading-relaxed text-muted">
                  ¿No encuentras tu perfil? Escribe tu Profile ID en este mismo campo.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div
          role="group"
          aria-labelledby={labelId}
          aria-describedby="profile-message"
          className="registration-picked flex min-h-11 items-center gap-3 rounded-md border border-line px-3 py-2"
        >
          <PlayerAvatar
            name={selected.name}
            avatarUrl={selected.avatarUrl}
            className="size-9 text-xs"
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">
              {selected.name}
            </span>
            <span className="block truncate text-xs text-muted">{metaLabel(selected)}</span>
          </span>
          <button
            ref={changeRef}
            type="button"
            onClick={changeProfile}
            className="shrink-0 rounded-sm px-2 py-1 text-sm font-medium text-accent underline underline-offset-4 transition-colors hover:text-accent-strong"
          >
            Cambiar
          </button>
        </div>
      )}

      {notice !== null ? (
        <p
          id="profile-id-note"
          className={
            notice.tone === "danger"
              ? "text-sm leading-relaxed text-danger-soft"
              : "text-xs leading-relaxed text-muted"
          }
        >
          {notice.text}
        </p>
      ) : null}

      <p
        id="profile-message"
        className={
          error ? "text-sm leading-relaxed text-danger" : "text-xs leading-relaxed text-muted"
        }
      >
        {error ?? (
          selected === null ? (
            <>
              Escribe tu nombre para buscarlo en AoE4World o tu Profile ID directamente. El
              historial de partidas tiene que ser público: está en{" "}
              <Link
                href="/reglas#historial"
                className="text-accent underline underline-offset-4 hover:text-accent-strong"
              >
                las reglas
              </Link>
              . Si participaste antes y quedaste inactivo, vuelve con el mismo Profile ID.
            </>
          ) : (
            <>
              Perfil comprobado en AoE4World. El historial de partidas tiene que ser público:
              está en{" "}
              <Link
                href="/reglas#historial"
                className="text-accent underline underline-offset-4 hover:text-accent-strong"
              >
                las reglas
              </Link>
              . Si participaste antes y quedaste inactivo, vuelve con el mismo Profile ID.
            </>
          )
        )}
      </p>

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

/** Lupa del campo: dice que el control busca, no solo que identifica. */
function SearchIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </svg>
  );
}
