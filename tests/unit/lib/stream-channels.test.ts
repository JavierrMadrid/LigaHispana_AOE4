import { describe, expect, it } from "vitest";

import { resolveTwitchChannel } from "@/lib/stream-channels";

/**
 * La precedencia del canal de Twitch, que comparten la portada, el panel y el
 * worker de directos.
 *
 * El valor de este helper no es normalizar —eso ya lo hace
 * `normalizeTwitchChannel`— sino decidir **de dónde sale** el canal: el declarado
 * manda y el `twitchUrl` de AoE4World es el respaldo. Los dos casos que motivaron
 * la pieza están aquí: el declarado que AoE4World no conoce, y el perfil que solo
 * existe en AoE4World.
 */
describe("resolveTwitchChannel", () => {
  it("usa el canal declarado y lo marca como tal", () => {
    expect(resolveTwitchChannel("Mr_Jayse", null)).toEqual({
      channel: "mr_jayse",
      source: "declared",
    });
  });

  it("acepta la URL completa del declarado", () => {
    expect(resolveTwitchChannel("https://www.twitch.tv/CanalUno?ref=liga", null)).toEqual({
      channel: "canaluno",
      source: "declared",
    });
  });

  it("sin declarado válido, usa el twitchUrl de AoE4World", () => {
    expect(resolveTwitchChannel(null, "https://www.twitch.tv/sebaryonyx")).toEqual({
      channel: "sebaryonyx",
      source: "aoe4world",
    });
    expect(resolveTwitchChannel("", "twitch.tv/sebaryonyx")).toEqual({
      channel: "sebaryonyx",
      source: "aoe4world",
    });
    expect(resolveTwitchChannel(undefined, "sebaryonyx")).toEqual({
      channel: "sebaryonyx",
      source: "aoe4world",
    });
  });

  it("el declarado manda aunque el perfil apunte a otro canal", () => {
    expect(resolveTwitchChannel("mr_jayse", "https://twitch.tv/otro")).toEqual({
      channel: "mr_jayse",
      source: "declared",
    });
  });

  it("un declarado inválido no tapa un perfil válido: son dos intentos", () => {
    // "a" no llega al mínimo de 3 caracteres del patrón; rendirse con el primero
    // dejaría sin enlace a quien tiene los dos escritos.
    expect(resolveTwitchChannel("a", "twitch.tv/sebaryonyx")).toEqual({
      channel: "sebaryonyx",
      source: "aoe4world",
    });
  });

  it("sin ningún canal válido devuelve null", () => {
    expect(resolveTwitchChannel(null, null)).toBeNull();
    expect(resolveTwitchChannel("", "")).toBeNull();
    expect(resolveTwitchChannel("javascript:alert(1)", "no es una url")).toBeNull();
    expect(resolveTwitchChannel("a", "b")).toBeNull();
  });
});
