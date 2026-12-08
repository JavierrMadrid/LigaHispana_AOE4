import { describe, expect, it } from "vitest";

import {
  applyTwitchLiveStatus,
  mergeLiveStreams,
  type LiveParticipant,
} from "@/lib/streams/live";
import type { TwitchStreamCard, TwitchStreamsRead } from "@/lib/streams/twitch";

const card = (profileId: number, login: string, viewerCount: number | null = 12): TwitchStreamCard => ({
  profileId,
  playerName: `Jugador ${profileId}`,
  login,
  displayName: login.toUpperCase(),
  thumbnailUrl: `https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-640x360.jpg`,
  channelUrl: `https://www.twitch.tv/${login}`,
  viewerCount,
});

const participant = (
  profileId: number,
  name: string,
  channels: Partial<Pick<LiveParticipant, "twitch" | "youtube" | "kick">> = {},
): LiveParticipant => ({
  profileId,
  name,
  profileUrl: `https://aoe4world.com/players/${profileId}`,
  twitch: null,
  youtube: null,
  kick: null,
  ...channels,
});

const live = (channel: string) => ({ channel, live: true });
const offline = (channel: string) => ({ channel, live: false });
const read = (streams: TwitchStreamCard[], status: TwitchStreamsRead["status"] = "ok"): TwitchStreamsRead => ({
  status,
  streams,
});

describe("mergeLiveStreams", () => {
  it("agrupa en una sola entrada al mismo participante que emite en Twitch y YouTube", () => {
    const rows = [participant(7, "Ana", { twitch: live("ana"), youtube: live("ana-yt") })];
    const result = mergeLiveStreams(rows, read([card(7, "ana", 42)]));

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      profileId: 7,
      name: "Ana",
      profileUrl: "https://aoe4world.com/players/7",
      platforms: ["twitch", "youtube"],
      channels: { twitch: "ana", youtube: "ana-yt", kick: null },
      viewerCount: 42,
    });
    expect(result[0].twitch).toMatchObject({ login: "ana", viewerCount: 42 });
  });

  it("pinta Twitch, YouTube y Kick en orden fijo, no en el orden en que llegan", () => {
    const rows = [participant(3, "Bea", { kick: live("bea-kick"), twitch: live("bea"), youtube: live("bea-yt") })];
    const result = mergeLiveStreams(rows, read([card(3, "bea", 5)]));

    expect(result[0].platforms).toEqual(["twitch", "youtube", "kick"]);
  });

  it("un participante que solo emite en Kick o YouTube entra sin tarjeta de Twitch", () => {
    const rows = [
      participant(4, "Carla", { youtube: live("carla"), kick: live("carla-kick") }),
      participant(5, "Dani", { kick: live("dani") }),
    ];
    const result = mergeLiveStreams(rows, read([card(4, "carla", 900), card(5, "dani", 15)]));

    expect(result).toHaveLength(2);
    for (const entry of result) {
      expect(entry.twitch).toBeNull();
      expect(entry.viewerCount).toBeNull();
    }
    expect(result.map((entry) => entry.platforms)).toEqual([["youtube", "kick"], ["kick"]]);
    expect(result.map((entry) => entry.channels)).toEqual([
      { twitch: null, youtube: "carla", kick: "carla-kick" },
      { twitch: null, youtube: null, kick: "dani" },
    ]);
    expect(result.map((entry) => entry.name)).toEqual(["Carla", "Dani"]);
  });

  it("ordena por espectadores, deja los desconocidos al final y desempata por nombre", () => {
    const rows = [
      participant(1, "Élite", { twitch: live("elite") }),
      participant(2, "Zoe", { youtube: live("zoe") }),
      participant(3, "Ana", { kick: live("ana") }),
      participant(4, "Bea", { twitch: live("bea") }),
      participant(5, "Ciro", { twitch: live("ciro") }),
    ];
    const result = mergeLiveStreams(rows, read([card(1, "elite", 5), card(4, "bea", 80), card(5, "ciro", 5)]));

    expect(result.map((entry) => entry.name)).toEqual(["Bea", "Ciro", "Élite", "Ana", "Zoe"]);
    expect(result.map((entry) => entry.viewerCount)).toEqual([80, 5, 5, null, null]);
  });

  it("sin consulta disponible conserva la señal de la fila para Twitch", () => {
    const rows = [participant(8, "Eva", { twitch: live("eva") }), participant(9, "Fran", { twitch: live("fran") })];
    const unavailable = mergeLiveStreams(rows, read([], "unavailable"));

    expect(unavailable).toHaveLength(2);
    expect(unavailable.every((entry) => entry.twitch === null && entry.viewerCount === null)).toBe(true);
    expect(unavailable.map((entry) => entry.platforms)).toEqual([["twitch"], ["twitch"]]);
    expect(unavailable.map((entry) => entry.channels)).toEqual([
      { twitch: "eva", youtube: null, kick: null },
      { twitch: "fran", youtube: null, kick: null },
    ]);
  });

  it("con la consulta ok, el flag sin tarjeta no mantiene a nadie en directo por Twitch", () => {
    const rows = [participant(10, "Iris", { twitch: live("iris") })];

    expect(mergeLiveStreams(rows, read([], "ok"))).toEqual([]);
    expect(
      mergeLiveStreams(rows, read([], "unavailable")).map((entry) => entry.name),
    ).toEqual(["Iris"]);
  });

  it("con la consulta ok, quien no está en Twitch entra solo si sigue vivo en YouTube", () => {
    const rows = [participant(11, "Juan", { twitch: live("juan"), youtube: live("juan-yt") })];
    const [entry] = mergeLiveStreams(rows, read([], "ok"));

    expect(entry.platforms).toEqual(["youtube"]);
    expect(entry.channels).toEqual({ twitch: null, youtube: "juan-yt", kick: null });
    expect(entry.twitch).toBeNull();
  });

  it("recorta por limit después de ordenar", () => {
    const rows = Array.from({ length: 7 }, (_, index) => participant(index + 1, `Jugador ${index + 1}`, { twitch: live(`canal_${index + 1}`) }));
    const streams = rows.map((row, index) => card(row.profileId, `canal_${index + 1}`, index + 1));

    const byDefault = mergeLiveStreams(rows, read(streams));
    expect(byDefault).toHaveLength(5);
    expect(byDefault.map((entry) => entry.viewerCount)).toEqual([7, 6, 5, 4, 3]);

    expect(mergeLiveStreams(rows, read(streams), 2).map((entry) => entry.profileId)).toEqual([7, 6]);
    expect(mergeLiveStreams(rows, read(streams), 0)).toEqual([]);
  });

  it("no incluye a quien no tiene ninguna plataforma viva", () => {
    const rows = [
      participant(1, "Sin canales"),
      participant(2, "Apagada"),
      participant(3, "Gina", { youtube: offline("gina"), kick: offline("gina") }),
    ];

    expect(mergeLiveStreams(rows, read([card(2, "gina", 100)]))).toEqual([]);
  });

  it("una tarjeta de Helix cuenta como directo aunque la fila diga apagado", () => {
    // Es el caso de quien emite en un canal declarado que AoE4World no tiene
    // vinculado: la columna dice `false` y la consulta a Helix dice que está vivo.
    const rows = [participant(2, "Gina", { twitch: offline("gina") })];
    const [entry] = mergeLiveStreams(rows, read([card(2, "gina", 100)]));

    expect(entry).toMatchObject({
      profileId: 2,
      platforms: ["twitch"],
      channels: { twitch: "gina", youtube: null, kick: null },
      viewerCount: 100,
    });
    expect(entry.twitch).toMatchObject({ login: "gina" });

    // Con la consulta no disponible manda la señal de la fila, no la tarjeta.
    expect(mergeLiveStreams(rows, read([card(2, "gina", 100)], "unavailable"))).toEqual([]);
  });

  it("ignora la tarjeta de quien no tiene canal de Twitch en la fila", () => {
    const rows = [participant(2, "Gina", { youtube: live("gina-yt") })];
    const [entry] = mergeLiveStreams(rows, read([card(2, "gina", 100)]));

    expect(entry.twitch).toBeNull();
    expect(entry.viewerCount).toBeNull();
    expect(entry.platforms).toEqual(["youtube"]);
    expect(entry.channels).toEqual({ twitch: null, youtube: "gina-yt", kick: null });
  });

  it("deja a null el canal de una plataforma que no está viva en ese jugador", () => {
    const rows = [participant(6, "Hugo", { twitch: live("hugo"), youtube: offline("hugo-yt"), kick: live("hugo-kick") })];
    const [entry] = mergeLiveStreams(rows, read([card(6, "hugo", 3)]));

    expect(entry.platforms).toEqual(["twitch", "kick"]);
    expect(entry.channels).toEqual({ twitch: "hugo", youtube: null, kick: "hugo-kick" });
  });

  it("no muta las entradas de origen y da el mismo resultado con el mismo conjunto", () => {
    const rows = Object.freeze([
      Object.freeze(participant(1, "Ana", { twitch: live("ana") })),
      Object.freeze(participant(2, "Bea", { youtube: live("bea") })),
    ]);
    const streams = Object.freeze([card(1, "ana", 20)]);
    const twitch = Object.freeze({ status: "ok" as const, streams: [...streams] });

    const first = mergeLiveStreams(rows, twitch);
    const second = mergeLiveStreams([...rows].reverse(), twitch);

    expect(first).toEqual(second);
    expect(rows.map((row) => row.name)).toEqual(["Ana", "Bea"]);
    expect(twitch.streams).toEqual([card(1, "ana", 20)]);
    expect(streams[0]).toEqual(card(1, "ana", 20));
  });
});

describe("applyTwitchLiveStatus", () => {
  const row = (profileId: number, twitchChannel: string | null, twitchIsLive: boolean) => ({
    profileId,
    name: `Jugador ${profileId}`,
    twitchChannel,
    twitchIsLive,
  });

  it("con la consulta ok, una tarjeta marca en directo", () => {
    const rows = [row(1, "ana", false)];
    const result = applyTwitchLiveStatus(rows, read([card(1, "ana")]));

    expect(result[0].twitchIsLive).toBe(true);
    expect(rows[0].twitchIsLive).toBe(false);
  });

  it("con la consulta ok, un canal sin tarjeta deja de estar en directo", () => {
    const rows = [row(1, "ana", true)];
    expect(applyTwitchLiveStatus(rows, read([]))[0].twitchIsLive).toBe(false);
  });

  it("con la consulta ok, las filas sin canal de Twitch no se tocan", () => {
    const rows = [row(1, null, true), row(2, null, false)];
    const result = applyTwitchLiveStatus(rows, read([card(2, "otro")]));

    expect(result.map((item) => item.twitchIsLive)).toEqual([true, false]);
  });

  it("con la consulta no disponible no toca ninguna fila", () => {
    const rows = [row(1, "ana", true), row(2, "bea", false)];
    const result = applyTwitchLiveStatus(rows, read([card(1, "ana")], "unavailable"));

    expect(result.map((item) => item.twitchIsLive)).toEqual([true, false]);
  });

  it("conserva el resto de campos y no cambia la fila cuando ya coincide", () => {
    const rows = [row(1, "ana", true)];
    const result = applyTwitchLiveStatus(rows, read([card(1, "ana")]));

    expect(result[0]).toBe(rows[0]);
    expect(result[0].name).toBe("Jugador 1");
  });
});
