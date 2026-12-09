import { describe, expect, it } from "vitest";

import type { Aoe4WorldPlayer } from "@/lib/aoe4world/types";
import { countryLabelFromIso } from "@/lib/countries";
import {
  AUTOCOMPLETE_LIMIT,
  AUTOCOMPLETE_MAX_QUERY_LENGTH,
  normalizeAutocompleteQuery,
  toParticipants,
} from "@/lib/participar/autocomplete";

/**
 * La normalización del autocompletado, sin red.
 *
 * Lo que se prueba aquí es la frontera entre lo que manda AoE4World y lo que
 * pinta la UI: la consulta que merece una petición, el dedupe, las URLs de
 * avatar y el país. El rótulo del país se resuelve con la función real del
 * servidor (`countryLabelFromIso`), que es pura: ni base de datos ni red.
 */

function player(overrides: Partial<Aoe4WorldPlayer> = {}): Aoe4WorldPlayer {
  return {
    profileId: 12_345,
    name: "PikA",
    steamId: null,
    siteUrl: null,
    country: "es",
    avatars: { small: null, medium: null, full: null },
    ...overrides,
  };
}

function toOptions(players: readonly Aoe4WorldPlayer[]) {
  return toParticipants(players, countryLabelFromIso);
}

describe("normalizeAutocompleteQuery", () => {
  it("descarta consultas vacías, nulas o demasiado cortas", () => {
    expect(normalizeAutocompleteQuery(null)).toBeNull();
    expect(normalizeAutocompleteQuery(undefined)).toBeNull();
    expect(normalizeAutocompleteQuery("")).toBeNull();
    expect(normalizeAutocompleteQuery("   ")).toBeNull();
    expect(normalizeAutocompleteQuery(" ab ")).toBeNull();
  });

  it("acepta desde 3 caracteres y recorta los espacios de los extremos", () => {
    expect(normalizeAutocompleteQuery(" pika ")).toBe("pika");
    expect(normalizeAutocompleteQuery("abc")).toBe("abc");
  });

  it("respeta el tope de longitud", () => {
    const max = "a".repeat(AUTOCOMPLETE_MAX_QUERY_LENGTH);

    expect(normalizeAutocompleteQuery(max)).toBe(max);
    expect(normalizeAutocompleteQuery(`${max}a`)).toBeNull();
  });
});

describe("toParticipants", () => {
  it("traduce los campos y deja el país en minúsculas", () => {
    expect(
      toOptions([
        player({
          country: "ES",
          avatars: { small: null, medium: "//aoe4world.com/avatar.png", full: null },
        }),
      ]),
    ).toEqual([
      {
        profileId: 12_345,
        name: "PikA",
        country: "es",
        countryLabel: "España",
        avatarUrl: "https://aoe4world.com/avatar.png",
      },
    ]);
  });

  it("resuelve el rótulo canónico del país", () => {
    expect(toOptions([player({ country: "co" })])[0]?.countryLabel).toBe("Colombia");
  });

  it("deja el país en null cuando no es un ISO de dos letras", () => {
    expect(toOptions([player({ country: "esp" })])[0]?.country).toBeNull();
    expect(toOptions([player({ country: "" })])[0]?.country).toBeNull();
    expect(toOptions([player({ country: null })])[0]?.country).toBeNull();
  });

  it("deja el rótulo en null si el ISO no está en el diccionario", () => {
    expect(toOptions([player({ country: "gb" })])[0]?.countryLabel).toBeNull();
    expect(toOptions([player({ country: "zz" })])[0]?.countryLabel).toBeNull();
  });

  it("deja el rótulo en null si el perfil no trae país", () => {
    expect(toOptions([player({ country: null })])[0]?.countryLabel).toBeNull();
    expect(toOptions([player({ country: "" })])[0]?.countryLabel).toBeNull();
  });

  it("deduplica por profileId y se queda con la primera aparición", () => {
    const players = toOptions([
      player({ profileId: 7, name: "Primero" }),
      player({ profileId: 8, name: "Otro" }),
      player({ profileId: 7, name: "Duplicado" }),
    ]);

    expect(players.map((entry) => entry.profileId)).toEqual([7, 8]);
    expect(players[0]?.name).toBe("Primero");
  });

  it("descarta entradas sin profileId válido o sin nombre", () => {
    const players = toOptions([
      player({ profileId: 0 }),
      player({ profileId: -3 }),
      player({ name: "   " }),
      player({ profileId: 9, name: "Válido" }),
    ]);

    expect(players).toEqual([
      {
        profileId: 9,
        name: "Válido",
        country: "es",
        countryLabel: "España",
        avatarUrl: null,
      },
    ]);
  });

  it("completa la URL de un avatar relativo y absoluto", () => {
    expect(
      toOptions([
        player({ avatars: { small: null, medium: null, full: "/images/a.png" } }),
      ])[0]?.avatarUrl,
    ).toBe("https://aoe4world.com/images/a.png");

    expect(
      toOptions([
        player({
          avatars: { small: null, medium: null, full: "https://cdn.example/a.png" },
        }),
      ])[0]?.avatarUrl,
    ).toBe("https://cdn.example/a.png");
  });

  it("convierte el avatar de relleno en null", () => {
    expect(
      toOptions([
        player({
          avatars: {
            small: null,
            medium: "https://aoe4world.com/images/missing_avatar.png",
            full: null,
          },
        }),
      ])[0]?.avatarUrl,
    ).toBeNull();
  });

  it("descarta avatares que no son HTTPS", () => {
    expect(
      toOptions([
        player({
          avatars: { small: null, medium: "http://aoe4world.com/a.png", full: null },
        }),
      ])[0]?.avatarUrl,
    ).toBeNull();

    expect(
      toOptions([
        player({ avatars: { small: null, medium: "no-es-una-url", full: null } }),
      ])[0]?.avatarUrl,
    ).toBeNull();
  });

  it("prefiere el avatar grande y cae a los siguientes", () => {
    expect(
      toOptions([
        player({
          avatars: {
            small: "https://aoe4world.com/small.png",
            medium: "https://aoe4world.com/medium.png",
            full: "https://aoe4world.com/full.png",
          },
        }),
      ])[0]?.avatarUrl,
    ).toBe("https://aoe4world.com/full.png");

    expect(
      toOptions([
        player({
          avatars: {
            small: "https://aoe4world.com/small.png",
            medium: null,
            full: null,
          },
        }),
      ])[0]?.avatarUrl,
    ).toBe("https://aoe4world.com/small.png");
  });

  it("corta al máximo después de deduplicar", () => {
    const players = Array.from({ length: AUTOCOMPLETE_LIMIT + 2 }, (_, index) =>
      player({ profileId: index + 1, name: `Jugador ${index + 1}` }),
    );

    expect(toOptions(players)).toHaveLength(AUTOCOMPLETE_LIMIT);

    const withDuplicate = [
      player({ profileId: 1, name: "Primero" }),
      player({ profileId: 1, name: "Duplicado" }),
      ...players,
    ];

    const result = toOptions(withDuplicate);

    expect(result).toHaveLength(AUTOCOMPLETE_LIMIT);
    expect(new Set(result.map((entry) => entry.profileId)).size).toBe(AUTOCOMPLETE_LIMIT);
  });
});
