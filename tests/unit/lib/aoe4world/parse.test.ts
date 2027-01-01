import { describe, expect, it } from "vitest";

import {
  isProcessedState,
  parseAutocomplete,
  parseGame,
  parseGamePlayer,
  parseGamesPage,
  parseLadderPage,
  parseLeaderboard,
  parsePlayer,
  parseTeamView,
} from "@/lib/aoe4world/parse";

/**
 * La frontera de confianza con la API de AoE4World.
 *
 * Todo lo que llega de la red entra como `unknown` y sale de aquí ya tipado, sin
 * un solo `as` sobre la respuesta. Los datos de estas comprobaciones son
 * **inventados**: la forma de los payloads está copiada de lo que se ha medido de
 * la API, pero ningún valor sale de ella, así que la comprobación no depende de lo
 * que la API conteste hoy.
 *
 * El criterio es siempre el mismo, y es el que se prueba: un campo con la forma
 * inesperada se devuelve como `null` y quien llama decide, en vez de inventar un
 * valor o perder el registro entero.
 */

describe("parsePlayer", () => {
  it("lee un perfil tal cual lo manda el endpoint", () => {
    const perfil = parsePlayer({
      profile_id: 1234,
      name: "BeastWizard",
      steam_id: "76561198",
      site_url: "https://aoe4world.com/players/1234",
      country: "es",
      avatars: { small: "s.png", medium: null, full: "f.png" },
    });

    expect(perfil).toEqual({
      profileId: 1234,
      name: "BeastWizard",
      steamId: "76561198",
      siteUrl: "https://aoe4world.com/players/1234",
      country: "es",
      avatars: { small: "s.png", medium: null, full: "f.png" },
    });
  });

  it("sin `profile_id` o sin nombre no hay perfil: son los dos campos de identidad", () => {
    expect(parsePlayer({ name: "Sin id" })).toBeNull();
    expect(parsePlayer({ profile_id: 1234 })).toBeNull();
    expect(parsePlayer({ profile_id: 12.5, name: "Fraccionario" })).toBeNull();
  });

  it("un `profile_id` en texto numérico se acepta, porque la API es inconsistente", () => {
    expect(parsePlayer({ profile_id: "1234", name: "BeastWizard" })?.profileId).toBe(1234);
  });

  it("lo que no es un objeto se descarta", () => {
    for (const valor of [null, undefined, "texto", 42, []]) {
      expect(parsePlayer(valor), String(valor)).toBeNull();
    }
  });

  it("un avatar vacío no es un avatar: se queda a null sin pisar nada", () => {
    // Un `""` se guardaría como una URL rota en la tabla y en la interfaz.
    const perfil = parsePlayer({
      profile_id: 1,
      name: "X",
      avatars: { small: "  ", medium: "m.png" },
    });

    expect(perfil?.avatars).toEqual({ small: null, medium: "m.png", full: null });
  });

  it("sin `avatars` la terna sale entera a null", () => {
    expect(parsePlayer({ profile_id: 1, name: "X", avatars: "nope" })?.avatars).toEqual({
      small: null,
      medium: null,
      full: null,
    });
  });
});

describe("parseGamePlayer", () => {
  it("lee la forma anidada del listado y la plana del detalle", () => {
    // `/players/:id/games` envuelve cada entrada en `{ player: {...} }` y
    // `/players/:id/games/:game_id` la manda plana. Aceptar las dos es lo que
    // permite que la normalización no esté atada a un endpoint.
    const anidada = { player: { profile_id: 7, name: "Alfa", result: "win" } };
    const plana = { profile_id: 7, name: "Alfa", result: "win" };

    expect(parseGamePlayer(anidada)).toEqual(parseGamePlayer(plana));
  });

  it("el resultado solo admite `win` y `loss`, sin mirar mayúsculas", () => {
    expect(parseGamePlayer({ profile_id: 1, result: "WIN" })?.result).toBe("win");
    expect(parseGamePlayer({ profile_id: 1, result: " Loss " })?.result).toBe("loss");
    // Cualquier otro valor significa que la API no ha publicado el desenlace: es
    // `null`, que es justo lo que distingue una partida en curso de una resuelta.
    for (const resultado of ["draw", "unknown", "", null, 1]) {
      expect(parseGamePlayer({ profile_id: 1, result: resultado })?.result, String(resultado)).toBeNull();
    }
  });

  it("la civ aleatoria acepta el booleano y su forma en texto", () => {
    expect(parseGamePlayer({ profile_id: 1, civilization_randomized: true })?.civilizationRandomized).toBe(
      true,
    );
    expect(parseGamePlayer({ profile_id: 1, civilization_randomized: "true" })?.civilizationRandomized).toBe(
      true,
    );
    // La API no siempre manda el campo, y quedarse sin dato se lee como "no
    // aleatoria", que es el valor por defecto de la columna.
    expect(parseGamePlayer({ profile_id: 1 })?.civilizationRandomized).toBe(false);
  });

  it("un rating no numérico es `null`, no `0`", () => {
    // `0` diría "no tenía rating"; `null` dice "no se ha podido leer", que es lo
    // que la condición de equipos necesita para no excluir una partida por una
    // comparación inventada.
    expect(parseGamePlayer({ profile_id: 1, rating: "alto" })?.rating).toBeNull();
    expect(parseGamePlayer({ profile_id: 1, rating: 0 })?.rating).toBe(0);
  });

  it("lo que no es un objeto se descarta", () => {
    for (const valor of [null, "texto", 42, []]) {
      expect(parseGamePlayer(valor), String(valor)).toBeNull();
    }
  });
});

describe("parseGame", () => {
  const MINIMO = {
    game_id: 5_000_001,
    started_at: "2026-09-20T18:00:00.000Z",
    duration: 1_842.4,
    map: "High View",
    map_id: 77,
    leaderboard: "rm_solo",
    kind: "rm_1v1",
    state: "processed",
    ongoing: false,
    just_finished: false,
    average_mmr: 1520,
  };

  it("sin `game_id` o sin `started_at` la partida se descarta", () => {
    // Son los dos campos sin los que no se puede ni identificar la fila ni
    // colocarla en el tiempo.
    expect(parseGame({ ...MINIMO, game_id: null })).toBeNull();
    expect(parseGame({ ...MINIMO, game_id: 0 })).toBeNull();
    expect(parseGame({ ...MINIMO, started_at: "ayer" })).toBeNull();
    expect(parseGame({ ...MINIMO, started_at: null })).toBeNull();
  });

  it("un `started_at` en epoch se normaliza a `Date`", () => {
    // La API usa segundos en unos campos y milisegundos en otros, así que el
    // orden de magnitud decide cuál es cuál.
    const enSegundos = parseGame({ ...MINIMO, started_at: 1_789_000_000 });
    const enMilis = parseGame({ ...MINIMO, started_at: 1_789_000_000_000 });

    expect(enSegundos?.startedAt.getTime()).toBe(1_789_000_000_000);
    expect(enMilis?.startedAt.getTime()).toBe(1_789_000_000_000);
  });

  it("la duración se redondea a segundos enteros", () => {
    expect(parseGame({ ...MINIMO, duration: 1_842.4 })?.durationSeconds).toBe(1_842);
    expect(parseGame({ ...MINIMO, duration: null })?.durationSeconds).toBeNull();
  });

  it("lee `updated_at` y, si falta o no se entiende, cae a `started_at`", () => {
    const conUpdated = parseGame({
      ...MINIMO,
      updated_at: "2026-09-20T18:30:00.000Z",
    });
    const sinUpdated = parseGame(MINIMO);
    const updatedRoto = parseGame({ ...MINIMO, updated_at: "ayer" });

    expect(conUpdated?.updatedAt?.toISOString()).toBe("2026-09-20T18:30:00.000Z");
    // El fallback es deliberado: el cursor prefiere quedarse corto antes que
    // adelantarse y perder partidas publicadas después.
    expect(sinUpdated?.updatedAt?.getTime()).toBe(sinUpdated?.startedAt.getTime());
    expect(updatedRoto?.updatedAt?.getTime()).toBe(updatedRoto?.startedAt.getTime());
  });

  it("lee la media de rating de la partida (`average_rating`), que es la que compara la condición de equipos", () => {
    expect(parseGame({ ...MINIMO, average_rating: 1_610 })?.averageRating).toBe(1_610);
    expect(parseGame({ ...MINIMO, average_rating: "1610" })?.averageRating).toBe(1_610);
    // Sin el campo o con algo ilegible queda `null`, que es un hueco de datos y no
    // un cero: `0` sería un rating real y con él se podrían contar escalones
    // inventados.
    expect(parseGame({ ...MINIMO, average_rating: null })?.averageRating).toBeNull();
    expect(parseGame({ ...MINIMO, average_rating: "alto" })?.averageRating).toBeNull();
    expect(parseGame(MINIMO)?.averageRating).toBeNull();
  });

  it("acepta la fecha legible `2022/04/19` que manda la API", () => {
    // `Date.parse` la interpreta como medianoche **local**, que es lo que significa
    // una fecha sin hora; no se le pone zona porque la API no la manda.
    expect(parseGame({ ...MINIMO, started_at: "2022/04/19" })?.startedAt.getTime()).toBe(
      new Date(2022, 3, 19).getTime(),
    );
  });

  it("los equipos que no se pueden leer se pierden, y un equipo vacío no cuenta", () => {
    const conRuido = parseGame({
      ...MINIMO,
      teams: [
        [{ player: { profile_id: 1, name: "Alfa" } }, "esto no es un jugador"],
        "esto no es un equipo",
        [],
        [{ player: { profile_id: 2, name: "Bravo" } }],
      ],
    });

    expect(conRuido?.teams).toEqual([
      [{ profileId: 1, name: "Alfa", country: null, result: null, civilization: null, civilizationRandomized: false, rating: null, mmr: null }],
      [{ profileId: 2, name: "Bravo", country: null, result: null, civilization: null, civilizationRandomized: false, rating: null, mmr: null }],
    ]);
  });

  it("sin `teams` la partida sigue siendo legible, con la lista vacía", () => {
    const juego = parseGame(MINIMO);

    expect(juego?.teams).toEqual([]);
    expect(juego?.gameId).toBe(5_000_001);
  });

  it("el payload original se conserva tal cual, para recalcular sin volver a pedirlo", () => {
    // Es lo que hace posible un recálculo cuando cambian las reglas.
    expect(parseGame(MINIMO)?.raw).toBe(MINIMO);
  });
});

describe("isProcessedState", () => {
  it("`processed` es el único estado con resultado definitivo", () => {
    expect(isProcessedState("processed")).toBe(true);
    expect(isProcessedState("PROCESSED")).toBe(true);
    for (const estado of ["running", "ended", "", null]) {
      expect(isProcessedState(estado), String(estado)).toBe(false);
    }
  });
});

describe("parseTeamView", () => {
  /** Un 2v2 con este jugador como segundo de su equipo. */
  const EQUIPOS = {
    game_id: 5_000_002,
    started_at: "2026-09-20T18:00:00.000Z",
    teams: [
      [
        { player: { profile_id: 2, name: "Compañero", rating: 1_600 } },
        { player: { profile_id: 1, name: "Jugador", rating: 1_500 } },
      ],
      [{ player: { profile_id: 3, name: "Rival", rating: 1_550 } }],
    ],
  };

  it("devuelve al jugador y a sus compañeros, sin el rival", () => {
    const vista = parseTeamView(EQUIPOS, 1);

    expect(vista?.self?.profileId).toBe(1);
    expect(vista?.self?.rating).toBe(1_500);
    expect(vista?.teammates.map((mate) => mate.profileId)).toEqual([2]);
  });

  it("acepta las entradas planas del endpoint de detalle", () => {
    // En `/players/:id/games/:game_id` las entradas no van envueltas en `player`.
    const plano = {
      ...EQUIPOS,
      teams: [
        [
          { profile_id: 2, name: "Compañero", rating: 1_600 },
          { profile_id: 1, name: "Jugador", rating: 1_500 },
        ],
      ],
    };

    expect(parseTeamView(plano, 1)?.teammates.map((mate) => mate.profileId)).toEqual([2]);
  });

  it("sin el jugador en ningún equipo devuelve `null`", () => {
    expect(parseTeamView(EQUIPOS, 99)).toBeNull();
  });

  it("un payload ilegible o unos equipos que no son listas tampoco revientan", () => {
    expect(parseTeamView(null, 1)).toBeNull();
    expect(parseTeamView("no es un payload", 1)).toBeNull();
    expect(parseTeamView({ ...EQUIPOS, teams: "esto no es una lista" }, 1)).toBeNull();
    // Y sin `game_id`/`started_at` la partida no se puede leer: es la validación
    // que hereda de `parseGame()`.
    expect(parseTeamView({ teams: EQUIPOS.teams }, 1)).toBeNull();
  });
});

describe("parseGamesPage", () => {
  it("descarta las partidas raras y conserva las buenas, con la paginación de la respuesta", () => {
    const pagina = parseGamesPage({
      page: 2,
      per_page: 50,
      total_count: 114,
      count: 2,
      next_page: 3,
      games: [
        { game_id: 1, started_at: "2026-09-20T18:00:00Z" },
        { game_id: "no-es-un-numero", started_at: "2026-09-20T19:00:00Z" },
      ],
    });

    // El `per_page` se toma de la respuesta y no del pedido: la API nunca devuelve
    // más de 50 por página, aunque se le pidan más.
    expect(pagina?.perPage).toBe(50);
    expect(pagina?.totalCount).toBe(114);
    expect(pagina?.nextPage).toBe(3);
    expect(pagina?.games).toHaveLength(1);
  });

  it("sin `games` la página sale vacía en vez de descartarse", () => {
    const pagina = parseGamesPage({ page: 1 });

    expect(pagina?.games).toEqual([]);
    expect(pagina?.perPage).toBe(0);
    expect(pagina?.nextPage).toBeNull();
  });

  it("`next_page` a 0 o `null` se lee como última página", () => {
    expect(parseGamesPage({ next_page: 0 })?.nextPage).toBeNull();
    expect(parseGamesPage({ next_page: null })?.nextPage).toBeNull();
    expect(parseGamesPage({ next_page: 7 })?.nextPage).toBe(7);
  });

  it("lee el aviso de `filters._important_notice_` solo cuando es texto", () => {
    expect(
      parseGamesPage({ filters: { _important_notice_: "updated_since antiguo" } })?.notice,
    ).toBe("updated_since antiguo");
    expect(parseGamesPage({ filters: {} })?.notice).toBeNull();
    expect(parseGamesPage({ filters: "nope" })?.notice).toBeNull();
    expect(parseGamesPage({})?.notice).toBeNull();
  });

  it("más allá de la última página la API contesta 200 con la lista vacía", () => {
    // Es lo que se comprobó contra la API: no un 404, y por eso el worker tiene que
    // tratar "página vacía" como fin de la paginación y no como un fallo.
    const pagina = parseGamesPage({ page: 999, per_page: 50, total_count: 114, games: [] });

    expect(pagina).not.toBeNull();
    expect(pagina?.games).toEqual([]);
  });
});

describe("leaderboard", () => {
  const ENTRADA = {
    profile_id: 4321,
    name: "BeastWizard",
    country: "es",
    rating: 1_612,
    rank: 12,
    rank_level: "gold_2",
    streak: -3,
    games_count: 200,
    wins_count: 120,
    losses_count: 80,
    twitch_url: "beastwizard",
    twitch_is_live: true,
    avatars: { small: "s.png", medium: null, full: "f.png" },
    last_game_at: 1_789_000_000,
  };

  it("lee una entrada conservando la racha con signo", () => {
    // El lector no descarta negativos, que es justo lo que hay que conservar de una
    // racha de derrotas: con el signo se ve, y sin él parecería que no juega.
    const entrada = parseLeaderboard({ key: "rm_solo", players: [ENTRADA] })?.players[0];

    expect(entrada?.streak).toBe(-3);
    expect(entrada?.rankLevel).toBe("gold_2");
    expect(entrada?.twitchIsLive).toBe(true);
    expect(entrada?.lastGameAt?.getTime()).toBe(1_789_000_000_000);
  });

  it("una entrada sin `profile_id` se descarta; el nombre puede faltar", () => {
    expect(parseLeaderboard({ key: "rm_solo", players: [{ name: "Sin id" }] })?.players).toEqual([]);
    expect(parseLeaderboard({ key: "rm_solo", players: [{ profile_id: 1 }] })?.players[0]?.name).toBe(
      "",
    );
  });

  it("una ladder sin `key` se descarta: la clave es lo que la identifica", () => {
    expect(parseLeaderboard({ players: [] })).toBeNull();
  });

  it("el nombre de la ladder cae a la clave si no viene", () => {
    expect(parseLeaderboard({ key: "rm_solo" })?.name).toBe("rm_solo");
  });

  it("la página de la ladder lleva la paginación que el listado no trae", () => {
    const pagina = parseLadderPage({
      key: "rm_team",
      name: "Ranked Teams",
      season: 8,
      page: 5,
      per_page: 50,
      total_count: 50_847,
      count: 1,
      next_page: 6,
      players: [ENTRADA],
    });

    expect(pagina).toMatchObject({ key: "rm_team", page: 5, perPage: 50, totalCount: 50_847, nextPage: 6 });
    expect(pagina?.players[0]?.profileId).toBe(4321);
  });

  it("la misma entrada se interpreta igual en la ladder y en su página", () => {
    // La paginación se añade encima; el jugador se lee una sola vez, así que el
    // listado y la página no pueden discrepar sobre la misma fila.
    const ladder = parseLeaderboard({ key: "rm_solo", players: [ENTRADA] });
    const pagina = parseLadderPage({ key: "rm_solo", players: [ENTRADA] });

    expect(pagina?.players).toEqual(ladder?.players);
  });

  it("una página de ladder sin `key` se descarta", () => {
    expect(parseLadderPage({ page: 2, players: [ENTRADA] })).toBeNull();
  });

  /**
   * La `season` es lo que permite pedir el elo de una temporada pasada. Lo
   * medido contra la API real: la temporada **actual** (15) viaja como número en
   * la respuesta sin parámetro, y las pasadas (con `?season=13`, `?season=14`)
   * viajan como **texto**. Las dos formas tienen que leerse igual.
   */
  it("`season` en texto numérico se lee como número (medido pidiendo `?season=14`)", () => {
    expect(parseLeaderboard({ key: "rm_solo", season: "14" })?.season).toBe(14);
  });

  it("`season` como número se lee igual (la temporada actual viaja así)", () => {
    expect(parseLeaderboard({ key: "rm_solo", season: 15 })?.season).toBe(15);
  });

  it("sin `season` queda `null`, que es un hueco de datos y no un cero", () => {
    expect(parseLeaderboard({ key: "rm_solo" })?.season).toBeNull();
    expect(parseLeaderboard({ key: "rm_solo", season: null })?.season).toBeNull();
    expect(parseLeaderboard({ key: "rm_solo", season: "nope" })?.season).toBeNull();
  });

  it("una entrada con `rating: null` se lee con `rating === null` (temporada sin datos)", () => {
    // Comportamiento medido: pedir una temporada en la que el jugador no tiene
    // datos devuelve 200 con la entrada presente y los campos de rating a null.
    // `null` significa "sin dato"; `0` sería un rating real y la clasificación
    // pintaría un elo inventado.
    const entrada = parseLeaderboard({
      key: "rm_solo",
      season: "13",
      players: [{ ...ENTRADA, rating: null, rank: null, rank_level: null, streak: null }],
    })?.players[0];

    expect(entrada?.rating).toBeNull();
    expect(entrada?.rating).not.toBe(0);
    expect(entrada?.rank).toBeNull();
    expect(entrada?.rankLevel).toBeNull();
    // La entrada sigue siendo válida: se identifica por `profile_id`, así que
    // no se pierde solo porque esa temporada no tenga rating.
    expect(entrada?.profileId).toBe(4321);
  });

  it("la `season` de la página no se pierde al leer una ladder con paginación", () => {
    expect(parseLadderPage({ key: "rm_solo", season: "14", players: [ENTRADA] })?.season).toBe(14);
  });
});

describe("parseAutocomplete", () => {
  it("rellena la consulta y la ladder con los valores por defecto", () => {
    const resultado = parseAutocomplete({ players: [{ profile_id: 1, name: "Alfa" }] });

    // `rm_solo` es la ladder por defecto del cliente HTTP, no un dato inventado
    // aquí: sin ella la búsqueda no sabe contra qué leaderboard pregunta.
    expect(resultado?.leaderboard).toBe("rm_solo");
    expect(resultado?.query).toBe("");
    expect(resultado?.players).toHaveLength(1);
  });

  it("respeta la ladder que sí viene", () => {
    expect(parseAutocomplete({ leaderboard: "rm_team" })?.leaderboard).toBe("rm_team");
  });
});
