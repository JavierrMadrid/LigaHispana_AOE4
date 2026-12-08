"use client";

import { useEffect, useRef, useState } from "react";
import { Eye } from "@phosphor-icons/react/dist/csr/Eye";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import {
  ChannelLinks,
  PLATFORM_COLORS,
  PLATFORM_ICONS,
  PLATFORM_LABELS,
  type ChannelPlatform,
  type ChannelValue,
} from "@/components/channel-links";
import { LiveDot } from "@/components/live-dot";
import {
  kickChannelUrl,
  twitchChannelUrl,
  youtubeChannelUrl,
} from "@/lib/format";
import type { LiveStreamEntry } from "@/lib/streams/live";

const PLATFORM_URLS: Record<ChannelPlatform, (channel: string) => string> = {
  twitch: twitchChannelUrl,
  youtube: youtubeChannelUrl,
  kick: kickChannelUrl,
};

type PrimaryChannel = { platform: ChannelPlatform; channel: string };

function liveChannel(channel: string | null): ChannelValue | null {
  return channel === null ? null : { channel, isLive: true };
}

/** La plataforma a la que enlaza el bloque media: Twitch, después Kick y YouTube. */
function primaryChannel(entry: LiveStreamEntry): PrimaryChannel | null {
  if (entry.channels.twitch !== null)
    return { platform: "twitch", channel: entry.channels.twitch };
  if (entry.channels.kick !== null)
    return { platform: "kick", channel: entry.channels.kick };
  if (entry.channels.youtube !== null)
    return { platform: "youtube", channel: entry.channels.youtube };
  return null;
}

function audienceLabel(viewerCount: number) {
  return `${viewerCount.toLocaleString("es-ES")} ${
    viewerCount === 1 ? "espectador" : "espectadores"
  }`;
}

function StreamMedia({
  entry,
  primary,
  audience,
  preview,
}: {
  entry: LiveStreamEntry;
  primary: PrimaryChannel;
  audience: string | null;
  preview: boolean;
}) {
  const card = primary.platform === "twitch" ? entry.twitch : null;
  const url = card?.thumbnailUrl ?? null;
  const ref = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState<{ source: string; url: string } | null>(
    null
  );
  const [failed, setFailed] = useState<string | null>(null);
  const local =
    preview && card ? "/imagenes/portada/aoe4-hre-panorama.webp" : null;
  useEffect(() => {
    if (!url || local || !ref.current) return;
    const thumbnailUrl = url;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    async function load() {
      try {
        // Una emisión terminada redirige a un JPEG válido: se rechaza esa reserva.
        const response = await fetch(thumbnailUrl, {
          credentials: "omit",
          redirect: "error",
          signal: controller.signal,
        });
        if (
          !response.ok ||
          !response.headers.get("content-type")?.startsWith("image/")
        )
          return;
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setImage({ source: thumbnailUrl, url: objectUrl });
      } catch {
        // La entrada conserva nombre, audiencia y enlaces aunque no haya imagen.
      }
    }
    const observer =
      "IntersectionObserver" in window
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect();
                void load();
              }
            },
            { rootMargin: "160px" }
          )
        : null;
    if (observer) observer.observe(ref.current);
    else void load();
    return () => {
      observer?.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, local]);
  const src = local ?? (url !== null && image?.source === url ? image.url : null);
  const Icon = PLATFORM_ICONS[primary.platform];
  const platformLabel = PLATFORM_LABELS[primary.platform];
  return (
    <a
      className="home-live-media"
      href={PLATFORM_URLS[primary.platform](primary.channel)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${entry.name}, en directo en ${platformLabel}${
        audience ? `, ${audience}` : ""
      }. Se abre en una pestaña nueva.`}
    >
      <span className="home-live-frame" ref={ref}>
        <span
          className={`home-live-fallback ${PLATFORM_COLORS[primary.platform]}`}
          aria-hidden="true"
        >
          <Icon className="size-7" />
        </span>
        {src && src !== failed ? (
          // eslint-disable-next-line @next/next/no-img-element -- miniatura local o blob validado por el navegador, sin proxy ni credenciales.
          <img
            src={src}
            alt=""
            width={320}
            height={180}
            onError={() => setFailed(src)}
          />
        ) : null}
        <span className="home-live-badge" aria-hidden="true">
          <span />
          En directo
        </span>
        <span className="home-live-open" aria-hidden="true">
          <ArrowUpRight size={15} />
        </span>
      </span>
    </a>
  );
}

function LiveEntry({
  entry,
  preview,
}: {
  entry: LiveStreamEntry;
  preview: boolean;
}) {
  const primary = primaryChannel(entry);
  if (primary === null) return null;
  const audience =
    entry.viewerCount === null ? null : audienceLabel(entry.viewerCount);
  return (
    <li className="home-live-entry">
      <StreamMedia
        entry={entry}
        primary={primary}
        audience={audience}
        preview={preview}
      />
      {/* El nombre y los iconos comparten fila para que el canal no caiga en una
          línea propia; la audiencia, que puede no existir, va detrás y solo se
          pinta cuando hay dato. */}
      <span className="home-live-copy">
        <span className="home-live-title">
          <span className="home-live-name" title={entry.name}>
            {entry.name}
          </span>
          <ChannelLinks
            name={entry.name}
            className="home-live-channels"
            twitch={liveChannel(entry.channels.twitch)}
            youtube={liveChannel(entry.channels.youtube)}
            kick={liveChannel(entry.channels.kick)}
          />
        </span>
        {audience !== null ? (
          <span className="home-live-audience">
            <Eye size={13} aria-hidden="true" />
            {audience}
          </span>
        ) : null}
      </span>
    </li>
  );
}

/**
 * Los participantes que están emitiendo ahora mismo, una entrada por jugador.
 *
 * `unavailable` distingue el vacío confirmado del que no se pudo comprobar: una
 * clasificación degradada o Twitch caído no puede afirmar que no haya nadie en
 * directo.
 */
export function HomeLiveStreams({
  entries,
  preview = false,
  unavailable = false,
}: {
  entries: LiveStreamEntry[];
  preview?: boolean;
  unavailable?: boolean;
}) {
  return (
    <section
      className="home-live-streams"
      aria-labelledby="home-live-heading"
    >
      <h2 id="home-live-heading">
        <LiveDot />
        En directo
      </h2>
      {entries.length ? (
        <ul className="home-live-list">
          {entries.map((entry) => (
            <LiveEntry
              key={entry.profileId}
              entry={entry}
              preview={preview}
            />
          ))}
        </ul>
      ) : (
        <p>
          {unavailable
            ? "Los directos no están disponibles ahora."
            : "No hay nadie en directo ahora."}
        </p>
      )}
    </section>
  );
}
