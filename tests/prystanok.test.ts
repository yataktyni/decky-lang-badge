import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), timeout: vi.fn() }));
vi.mock("@decky/api", () => ({ fetchNoCors: mocks.fetch }));
vi.mock("../src/utils", () => ({ fetchWithTimeout: mocks.timeout }));
import { getPrystanokGame } from "../src/prystanok";

describe("Prystanok lookup", () => {
    beforeEach(() => { mocks.fetch.mockReset(); mocks.timeout.mockReset(); });
    it("uses only supported catalogue links and keeps planned LBK entries unavailable", async () => {
        mocks.timeout.mockResolvedValue({ ok: true, json: async () => ({
            "775001": { KuliGame: { Url: "https://kuli.com.ua/game", Localization: "Unofficial, Text" }, LbkLauncherGame: { Url: "https://lbklauncher.com/games/game", Descriptor: "Planned", Localization: "Text" } },
        }) });
        const game = await getPrystanokGame("775001");
        expect(game?.kuliStatus).toBe("COMMUNITY");
        expect(game?.kuliUrl).toBe("https://kuli.com.ua/game");
        expect(game?.lbkUrl).toBeNull();
        await getPrystanokGame("775001");
        expect(mocks.timeout).toHaveBeenCalledTimes(1);
    });
    it("rejects foreign links and leaves errors retryable", async () => {
        mocks.timeout.mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValueOnce({ ok: true, json: async () => ({
            "775002": { LbkLauncherGame: { Url: "https://lbklauncher.com.evil.test/game", Localization: "Text" } },
        }) });
        expect(await getPrystanokGame("775002")).toBeNull();
        expect((await getPrystanokGame("775002"))?.lbkUrl).toBeNull();
        expect(await getPrystanokGame("../123")).toBeNull();
    });
});
