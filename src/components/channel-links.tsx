import type { ReactNode } from "react";
import { KickIcon } from "@/components/kick-icon";
import { TwitchIcon } from "@/components/twitch-icon";
import { YoutubeIcon } from "@/components/youtube-icon";
import {
  kickChannelUrl,
  twitchChannelUrl,
  youtubeChannelUrl,
} from "@/lib/format";

/**
 * Canal de una plataforma, tal y como lo consume el componente: el canal ya
 * canónico (lo resuelve el DAL) y si está emitiendo ahora mismo.
 */
export type ChannelValue = {
  channel: string;
  isLive: boolean;
};

export type ChannelPlatform = "twitch" | "youtube" | "kick";

type PlatformIcon = (props: { className?: string }) => ReactNode;

/**
 * Rótulo, glifo y color de cada plataforma, para los enlaces de `ChannelLinks` y
 * para las reservas que solo necesitan mostrar de qué plataforma se emite.
 */
export const PLATFORM_LABELS: Record<ChannelPlatform, string> = {
  twitch: "Twitch",
  youtube: "YouTube",
  kick: "Kick",
};

export const PLATFORM_ICONS: Record<ChannelPlatform, PlatformIcon> = {
  twitch: TwitchIcon,
  youtube: YoutubeIcon,
  kick: KickIcon,
};

export const PLATFORM_COLORS: Record<ChannelPlatform, string> = {
  twitch: "text-twitch",
  youtube: "text-youtube",
  kick: "text-kick",
};

type PlatformMeta = {
  id: ChannelPlatform;
  label: string;
  Icon: PlatformIcon;
  url: (channel: string) => string;
  /** Color del icono cuando la plataforma está emitiendo. */
  live: string;
};

/** Orden de presentación de las tres plataformas. */
const PLATFORMS: readonly PlatformMeta[] = [
  {
    id: "twitch",
    label: PLATFORM_LABELS.twitch,
    Icon: PLATFORM_ICONS.twitch,
    url: twitchChannelUrl,
    live: `${PLATFORM_COLORS.twitch} hover:opacity-80`,
  },
  {
    id: "youtube",
    label: PLATFORM_LABELS.youtube,
    Icon: PLATFORM_ICONS.youtube,
    url: youtubeChannelUrl,
    live: `${PLATFORM_COLORS.youtube} hover:opacity-80`,
  },
  {
    id: "kick",
    label: PLATFORM_LABELS.kick,
    Icon: PLATFORM_ICONS.kick,
    url: kickChannelUrl,
    live: `${PLATFORM_COLORS.kick} hover:opacity-80`,
  },
];

function ChannelLink({
  meta,
  value,
  name,
  animateLive,
}: {
  meta: PlatformMeta;
  value: ChannelValue;
  name: string;
  animateLive: boolean;
}) {
  const { Icon } = meta;

  return (
    <a
      href={meta.url(value.channel)}
      data-platform={meta.id}
      data-live-glow={animateLive || undefined}
      data-live={value.isLive || undefined}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Canal de ${meta.label} de ${name}${
        value.isLive ? ", en directo ahora mismo" : ""
      } (se abre en una pestaña nueva)`}
      title={`${meta.label}: ${value.channel}${
        value.isLive ? ", en directo" : ""
      }`}
      className={`-m-1.5 inline-flex shrink-0 items-center justify-center p-1.5 transition-colors ${
        value.isLive ? meta.live : "text-muted/70 hover:text-muted"
      }`}
    >
      <Icon className="size-3.5" />
    </a>
  );
}

type ChannelLinksProps = {
  /** Nombre del jugador, para el texto accesible de cada enlace. */
  name: string;
  twitch?: ChannelValue | null;
  youtube?: ChannelValue | null;
  kick?: ChannelValue | null;
  className?: string;
  animateLive?: boolean;
};

/**
 * Los tres canales de directo como icono-enlace, cada uno con su glifo y el color
 * de su plataforma cuando está emitiendo.
 *
 * Es el único sitio que conoce los tres glifos y las tres URL: la clasificación
 * pública, el listado de participantes y cualquier otra pantalla que los muestre
 * pasan por aquí, de modo que un canal no puede salir como enlace en un sitio y
 * como texto en otro. Las plataformas sin canal **no se pintan**: un hueco vacío
 * no dice nada.
 */
export function ChannelLinks({
  name,
  twitch,
  youtube,
  kick,
  className,
  animateLive = false,
}: ChannelLinksProps) {
  const channels: Record<PlatformMeta["id"], ChannelValue | null | undefined> =
    {
      twitch,
      youtube,
      kick,
    };
  const present = PLATFORMS.filter((meta) => {
    const value = channels[meta.id];

    return value !== null && value !== undefined;
  });

  if (present.length === 0) {
    return null;
  }

  return (
    <span
      className={`inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ${
        className ?? ""
      }`}
    >
      {present.map((meta) => {
        const value = channels[meta.id];

        // `present` ya ha filtrado los ausentes; esto solo estrecha el tipo.
        if (value === null || value === undefined) {
          return null;
        }

        return (
          <ChannelLink
            key={meta.id}
            meta={meta}
            value={value}
            name={name}
            animateLive={animateLive}
          />
        );
      })}
    </span>
  );
}
