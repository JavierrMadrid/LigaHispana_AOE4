import { describe, expect, it } from "vitest";

import {
  createAoe4WorldClient,
  GAMES_BULK_MAX_PAGE,
  GAMES_BULK_MAX_PROFILE_IDS,
  type Aoe4WorldBulkGamesQuery,
} from "@/lib/aoe4world/client";
import {
  Aoe4WorldError,
  type Aoe4WorldHttpClient,
  type Aoe4WorldRequestOptions,
} from "@/lib/aoe4world/http";

/**
 * La construcción de la petición masiva, no la red.
 *
 * El cliente real se prueba con un `Aoe4WorldHttpClient` falso que solo captura
 * path y query: así se comprueba el contrato del endpoint (ids separados por
 * comas, `updated_since` ISO, `order`, `page`) y que los parámetros del listado
 * por jugador (`per_page`, `limit`, `leaderboard`) no se cuelan. Las guardas se
 * prueban antes de que el falso llegue a ver una llamada.
 */

type Call = {
  path: string;
  params: URLSearchParams | undefined;
  options: Aoe4WorldRequestOptions | undefined;
};

const PAGE = {
  page: 1,
  per_page: 50,
  count: 0,
  next_page: null,
  filters: {},
  games: [],
};

function withFakeHttp(payload: unknown = PAGE) {
  const calls: Call[] = [];
  const http: Aoe4WorldHttpClient = {
    async fetchJson(path, params, options) {
      calls.push({ path, params, options });
      return payload;
    },
    stats: { requests: 0, retries: 0, rateLimitResponses: 0, rateLimitPausesMs: 0 },
    async drain() {},
  };

  return { client: createAoe4WorldClient(http), calls };
}

const BASE: Aoe4WorldBulkGamesQuery = {
  profileIds: [12_345, 67_890],
  updatedSince: new Date("2026-09-20T00:00:00.000Z"),
  order: "updated_at",
  page: 2,
};

describe("getGamesBulk", () => {
  it("construye la query del masivo sin los parámetros del listado por jugador", async () => {
    const { client, calls } = withFakeHttp();

    await client.getGamesBulk(BASE);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe("/games");

    const params = calls[0]?.params;

    expect(params?.get("profile_ids")).toBe("12345,67890");
    expect(params?.get("updated_since")).toBe("2026-09-20T00:00:00.000Z");
    expect(params?.get("order")).toBe("updated_at");
    expect(params?.get("page")).toBe("2");

    for (const ausente of ["per_page", "limit", "leaderboard"]) {
      expect(params?.get(ausente), ausente).toBeNull();
    }
  });

  it("acepta 50 ids y devuelve la página parseada", async () => {
    const ids = Array.from({ length: GAMES_BULK_MAX_PROFILE_IDS }, (_, index) => index + 1);
    const { client, calls } = withFakeHttp();

    const page = await client.getGamesBulk({ ...BASE, profileIds: ids });

    expect(page.games).toEqual([]);
    expect(page.notice).toBeNull();
    expect(calls[0]?.params?.get("profile_ids")?.split(",")).toHaveLength(50);
  });

  it("rechaza ids y páginas fuera del contrato antes de llamar", async () => {
    const { client, calls } = withFakeHttp();

    const invalidas: Aoe4WorldBulkGamesQuery[] = [
      { ...BASE, profileIds: [] },
      {
        ...BASE,
        profileIds: Array.from(
          { length: GAMES_BULK_MAX_PROFILE_IDS + 1 },
          (_, index) => index + 1,
        ),
      },
      { ...BASE, profileIds: [1, 0] },
      { ...BASE, profileIds: [1.5] },
      { ...BASE, page: 0 },
      { ...BASE, page: GAMES_BULK_MAX_PAGE + 1 },
      { ...BASE, order: "nope" as unknown as Aoe4WorldBulkGamesQuery["order"] },
      { ...BASE, updatedSince: new Date("no-es-fecha") },
    ];

    for (const query of invalidas) {
      await expect(client.getGamesBulk(query)).rejects.toBeInstanceOf(Aoe4WorldError);
    }

    expect(calls).toHaveLength(0);
  });
});

/**
 * Leaderboard con la forma que exige `parseLeaderboard`: `key` es obligatoria y
 * las entradas se identifican por `profile_id`. La `season` viaja como **texto**
 * en una temporada pasada (medido contra la API con `?season=14`) y como
 * **número** en la actual; el parser tolera las dos, y el cliente no las toca.
 */
const LEADERBOARD = {
  key: "rm_solo",
  name: "Ranked 1v1",
  season: "14",
  total_count: 2,
  players: [
    {
      profile_id: 123,
      name: "Alfa",
      country: "es",
      rating: null,
      rank: null,
      rank_level: null,
      streak: null,
      games_count: 0,
      wins_count: 0,
      losses_count: 0,
      twitch_url: null,
      twitch_is_live: false,
      avatars: {},
      last_game_at: null,
    },
    {
      profile_id: 456,
      name: "Bravo",
      country: null,
      rating: 1_612,
      rank: 12,
      rank_level: "gold_2",
      streak: -3,
      games_count: 200,
      wins_count: 120,
      losses_count: 80,
      twitch_url: null,
      twitch_is_live: false,
      avatars: {},
      last_game_at: null,
    },
  ],
};

describe("getLeaderboard", () => {
  it("con `season` pedida la envía junto a `profile_id`, con los ids separados por comas", async () => {
    // El elo de la temporada anterior se pide con `?season=N` sobre el mismo
    // endpoint: la API real devuelve las entradas de esa temporada (con los
    // campos de rating a null si esa temporada no tiene datos del jugador).
    const { client, calls } = withFakeHttp(LEADERBOARD);

    const board = await client.getLeaderboard("rm_solo", [123, 456], { season: 14 });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe("/leaderboards/rm_solo");

    const params = calls[0]?.params;

    expect(params?.get("season")).toBe("14");
    expect(params?.get("profile_id")).toBe("123,456");
    // Y no se cuela nada más: la query es `profile_id` + `season` y nada más.
    expect([...(params?.keys() ?? [])].sort()).toEqual(["profile_id", "season"]);

    expect(board.season).toBe(14);
    expect(board.players.map((entry) => entry.profileId)).toEqual([123, 456]);
  });

  it("sin `season` la query es exactamente la de hoy: solo `profile_id`", async () => {
    const { client, calls } = withFakeHttp(LEADERBOARD);

    await client.getLeaderboard("rm_solo", [123, 456]);

    const params = calls[0]?.params;

    expect(params?.get("season")).toBeNull();
    expect(params?.get("profile_id")).toBe("123,456");

    const esperado = new URLSearchParams();
    esperado.set("profile_id", "123,456");

    // Comparación de la query entera, no parámetro a parámetro: así un
    // `season` vacío, un `season=null` o cualquier parámetro añadido de más
    // también rompen el test.
    expect(params?.toString()).toBe(esperado.toString());
    expect([...(params?.keys() ?? [])]).toEqual(["profile_id"]);
  });

  it("sin `season` pero con las opciones en cuarta posición, la query no cambia y las opciones llegan", async () => {
    // `ladder.ts` pasa `{ signal }`; con la firma nueva eso es el CUARTO
    // argumento. Si el cliente se queda con el tercero, la señal se pierde en
    // silencio y la cancelación deja de funcionar.
    const { client, calls } = withFakeHttp(LEADERBOARD);
    const controller = new AbortController();

    await client.getLeaderboard("rm_solo", [123, 456], undefined, {
      signal: controller.signal,
    });

    const params = calls[0]?.params;

    expect(params?.get("season")).toBeNull();
    expect(params?.get("profile_id")).toBe("123,456");
    expect([...(params?.keys() ?? [])]).toEqual(["profile_id"]);
    expect(calls[0]?.options?.signal).toBe(controller.signal);
  });

  it("cada lote de ids lleva el `season` pedido, y el número va como texto", async () => {
    // Los ids se piden por lotes de 50 y la temporada pedida es la misma en
    // todos: la API real acepta `?season` combinado con `profile_id` repetido
    // por comas también en los lotes.
    const ids = Array.from({ length: 50 }, (_, index) => index + 1);
    const { client, calls } = withFakeHttp(LEADERBOARD);

    await client.getLeaderboard("rm_solo", ids.slice(0, 25), { season: 13 });
    await client.getLeaderboard("rm_solo", ids.slice(25), { season: 13 });

    expect(calls).toHaveLength(2);

    for (const [index, call] of calls.entries()) {
      expect(call.params?.get("season"), `lote ${index}`).toBe("13");
      expect(call.params?.get("profile_id")?.split(","), `lote ${index}`).toHaveLength(25);
    }

    expect(calls[0]?.params?.get("profile_id")).toBe(
      ids.slice(0, 25).join(","),
    );
    expect(calls[1]?.params?.get("profile_id")).toBe(
      ids.slice(25).join(","),
    );
  });

  it("la temporada actual también se puede pedir explícitamente", async () => {
    const { client, calls } = withFakeHttp({ ...LEADERBOARD, season: 15 });

    const board = await client.getLeaderboard("rm_solo", [123], { season: 15 });

    expect(calls[0]?.params?.get("season")).toBe("15");
    expect(board.season).toBe(15);
  });

  it("una lista de ids vacía no inventa `profile_id`, pero conserva `season`", async () => {
    // Con la lista vacía el cliente no manda `profile_id` (comportamiento de
    // hoy); lo que se fija aquí es que `season` sigue yendo aparte y no se
    // confunde con la lista de ids.
    const { client, calls } = withFakeHttp(LEADERBOARD);

    await client.getLeaderboard("rm_solo", [], { season: 14 });

    const params = calls[0]?.params;

    expect(params?.get("profile_id")).toBeNull();
    expect(params?.get("season")).toBe("14");
  });

  it("sigue rechazando más de 50 ids antes de llamar, con o sin `season`", async () => {
    const { client, calls } = withFakeHttp(LEADERBOARD);
    const demasiados = Array.from({ length: 51 }, (_, index) => index + 1);

    await expect(
      client.getLeaderboard("rm_solo", demasiados, { season: 14 }),
    ).rejects.toBeInstanceOf(Aoe4WorldError);
    await expect(client.getLeaderboard("rm_solo", demasiados)).rejects.toBeInstanceOf(
      Aoe4WorldError,
    );

    expect(calls).toHaveLength(0);
  });
});
