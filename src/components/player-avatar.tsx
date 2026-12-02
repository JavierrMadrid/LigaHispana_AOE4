"use client";

import { useState } from "react";

type PlayerAvatarProps = {
  /** Nombre de display; de aquí salen las iniciales del recuadro de reserva. */
  name: string;
  /** Avatar de AoE4World; `null` pinta las iniciales. */
  avatarUrl: string | null;
  /** Caja del avatar: tamaño y tamaño de letra de las iniciales. */
  className: string;
  /**
   * Forma del marco: cuadrado redondeado por defecto, o círculo. La clasificación
   * pinta redondo; las tarjetas y el modal de objetivos, cuadrado. El tamaño
   * sigue entrando por `className`.
   */
  shape?: "square" | "circle";
};

/**
 * Avatar de un jugador.
 *
 * Comparte tratamiento en toda la web —filete y relleno de reserva, con las
 * iniciales cuando `avatarUrl` es `null` (AoE4World no lo publicó, o el jugador
 * todavía no se ha sincronizado)— y solo cambian la forma, por `shape`, y el
 * tamaño, por `className`. Nunca queda un hueco: sin avatar se pintan iniciales.
 *
 * Las URLs de Steam caducan y la base conserva algunas ya caídas. El primer
 * render pinta la misma imagen que el servidor —así la hidratación coincide— y
 * solo cuando el navegador no puede cargarla se sustituye por las iniciales.
 * También se comprueba en el `ref` por si el fallo ocurrió antes de hidratar:
 * entonces el evento ya no vuelve a dispararse.
 *
 * AoE4World tampoco devuelve `null` cuando no hay retrato: publica una imagen de
 * reserva. Cargarla no es un error, pero en pantalla se lee como un `?` roto, así
 * que las dos reservas conocidas cuentan como "sin avatar".
 */
export function PlayerAvatar({
  name,
  avatarUrl,
  className,
  shape = "square",
}: PlayerAvatarProps) {
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const frame = shape === "circle" ? "rounded-full" : "rounded-md";

  // Comparado con la URL y no como booleano: si la fila reutiliza el componente
  // con otro jugador, el fallo anterior no se le contagia.
  if (
    avatarUrl === null ||
    isPlaceholderAvatar(avatarUrl) ||
    failedFor === avatarUrl
  ) {
    return (
      <span
        aria-hidden="true"
        className={`${className} flex shrink-0 items-center justify-center ${frame} border border-line bg-surface-raised font-semibold text-muted`}
      >
        {initials(name)}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- los avatares vienen de AoE4World (o como data: en el mock); next/image exigiría declarar el host remoto.
    <img
      src={avatarUrl}
      alt=""
      loading="lazy"
      decoding="async"
      ref={(image) => {
        if (image !== null && image.complete && image.naturalWidth === 0) {
          setFailedFor(avatarUrl);
        }
      }}
      onError={() => setFailedFor(avatarUrl)}
      className={`${className} shrink-0 ${frame} border border-line bg-surface-raised object-cover`}
    />
  );
}

/**
 * Reservas que AoE4World entrega cuando el jugador no tiene retrato: su propio
 * `missing_avatar` y el retrato por defecto de Steam. No son fotos del jugador.
 */
const PLACEHOLDER_AVATARS = [
  /\/assets\/steam\/missing_avatar-/i,
  /\/0e6cc5b9137ee6ce22d7ad5d88ea81a908c7a95d_full\.jpg$/i,
];

function isPlaceholderAvatar(url: string): boolean {
  return PLACEHOLDER_AVATARS.some((pattern) => pattern.test(url));
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join("")
    .toUpperCase();
}
