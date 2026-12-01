import { describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@decky/api", () => ({ fetchNoCors: fetchMock }));
vi.mock("@decky/ui", () => ({ Navigation: {} }));
import { findTrophyTranslation } from "../src/russianCommunity";

describe("Trophy website lookup", () => {
  it("uses the alphabetical indexes and requires an exact, safe game link", async () => {
    const { trophyIndexPages, trophyExactMatches, trophyHasTranslations } = await import("../src/russianCommunity");
    expect(trophyIndexPages("The Precinct")).toEqual([
      "https://www.zoneofgames.ru/games/eng/20/", "https://www.zoneofgames.ru/games/eng/16/",
    ]);
    expect(trophyIndexPages("Йота")[0]).toContain("/rus/9/");
    const html = '<table><tr><td class="gameinfoblock"><a href="/games/precinct/">Precinct, The</a><a href="/games/precinct-2/">The Precinct 2</a><a href="//evil.example/">The Precinct</a></td></tr></table>';
    expect(trophyExactMatches(html, "The Precinct")).toEqual(["/games/precinct/"]);
    expect(trophyHasTranslations('<table><tr><td><b>Переводы:</b></td><td><a href="/files/1/">Translation</a></td></tr></table>')).toBe(true);
    expect(trophyHasTranslations('<table><tr><td><b>Переводы:</b></td></tr></table>')).toBe(false);
  });
});

it("resolves an exact match from the trophy index", async () => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => ({ ok: true, text: async () => url.includes('/games/eng/')
    ? '<table><tr><td class="gameinfoblock"><a href="/games/example/">Example Game</a></td></tr></table>'
    : '<table><tr><td><b>Переводы:</b></td><td><a href="/files/1/">Translation</a></td></tr></table>' }));
  expect(await findTrophyTranslation("Example Game")).toBe("https://www.zoneofgames.ru/games/example/");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
