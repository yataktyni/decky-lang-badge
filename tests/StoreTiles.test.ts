import { afterEach, describe, expect, it, vi } from "vitest";
import { installStoreTiles } from "../src/patches/StoreTiles";

describe("Store tiles", () => {
  afterEach(() => {
    (window as any).__localizationTilesCleanup?.();
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("deduplicates visible game requests and removes badges when disabled", async () => {
    vi.useFakeTimers();
    let observer: FakeIntersectionObserver;
    class FakeIntersectionObserver {
      constructor(private callback: IntersectionObserverCallback) { observer = this; }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      show(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as any); }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ "42": { success: true, data: { supported_languages: "English<strong>*</strong>, Ukrainian" } } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    document.body.innerHTML = '<a href="https://store.steampowered.com/app/42/"><img></a><a href="https://store.steampowered.com/app/42/"><img></a>';
    installStoreTiles({ flag: "🇺🇦", languages: ["ukrainian"], position: "top-left", catalog: {}, cached: {}, labels: { official: "Official", community: "Community", installed: "Installed" } });
    const tiles = document.querySelectorAll("a");
    observer!.show(tiles[0]);
    observer!.show(tiles[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(".decky-localization-tile-badge")).toHaveLength(2);
    expect(tiles[0].textContent).toContain("🇺🇦");
    (window as any).__localizationTilesCleanup();
    expect(document.querySelectorAll(".decky-localization-tile-badge")).toHaveLength(0);
    expect(observer!.disconnect).toHaveBeenCalled();
  });

  it("uses cached community and installed LBK statuses without fetching", () => {
    let observer: FakeIntersectionObserver;
    class FakeIntersectionObserver {
      constructor(private callback: IntersectionObserverCallback) { observer = this; }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      show(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as any); }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    document.body.innerHTML = '<a href="https://store.steampowered.com/app/42/"><img></a><a href="https://store.steampowered.com/app/43/"><img></a>';
    installStoreTiles({
      flag: "🇺🇦", languages: ["ukrainian"], position: "top-left",
      catalog: { "43": { installed: true, has_update: false } },
      cached: { "42": "COMMUNITY" },
      labels: { official: "Official", community: "Community", installed: "Installed" },
    });
    const tiles = document.querySelectorAll("a");
    observer!.show(tiles[0]);
    observer!.show(tiles[1]);
    expect(tiles[0].textContent).toBe("🇺🇦");
    expect(tiles[1].textContent).toBe("🇺🇦 ✓");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aborts in-flight requests and ignores their late results on cleanup", async () => {
    let observer: FakeIntersectionObserver;
    class FakeIntersectionObserver {
      constructor(private callback: IntersectionObserverCallback) { observer = this; }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      show(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as any); }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    let resolveFetch: (value: any) => void = () => {};
    const fetchMock = vi.fn().mockImplementation(() => new Promise((resolve) => { resolveFetch = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    document.body.innerHTML = '<a href="https://store.steampowered.com/app/42/"><img></a>';
    installStoreTiles({ flag: "🇺🇦", languages: ["ukrainian"], position: "top-left", catalog: {}, cached: {}, labels: { official: "Official", community: "Community", installed: "Installed" } });
    observer!.show(document.querySelector("a")!);
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    (window as any).__localizationTilesCleanup();
    expect(signal.aborted).toBe(true);
    resolveFetch({ ok: true, json: async () => ({ "42": { success: true, data: { supported_languages: "Ukrainian" } } }) });
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector(".decky-localization-tile-badge")).toBeNull();
  });

  it("backs off for 60s on HTTP 429 and retries without duplicating requests", async () => {
    vi.useFakeTimers();
    let observer: FakeIntersectionObserver;
    class FakeIntersectionObserver {
      constructor(private callback: IntersectionObserverCallback) { observer = this; }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      show(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as any); }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ "42": { success: true, data: { supported_languages: "English, Polish" } } }),
      });
    vi.stubGlobal("fetch", fetchMock);
    document.body.innerHTML = '<a href="https://store.steampowered.com/app/42/"><img></a>';
    installStoreTiles({ flag: "🇵🇱", languages: ["polish"], position: "bottom-right", catalog: {}, cached: {}, labels: { official: "Oficjalna", community: "Społeczność", installed: "Installed" } });
    const tile = document.querySelector("a")!;
    observer!.show(tile);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".decky-localization-tile-badge")).toBeNull();

    // Still backed off at 30s
    observer!.show(tile);
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Retries at 60s and applies badge at bottom-right
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const badge = document.querySelector(".decky-localization-tile-badge") as HTMLElement;
    expect(badge?.textContent).toBe("🇵🇱");
    expect(badge?.style.bottom).toBe("6px");
    expect(badge?.style.right).toBe("6px");
  });

  it("skips tiny icon links and keeps LBK badge when offline", async () => {
    vi.useFakeTimers();
    let observer: FakeIntersectionObserver;
    class FakeIntersectionObserver {
      constructor(private callback: IntersectionObserverCallback) { observer = this; }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      show(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as any); }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    document.body.innerHTML = '<a id="tiny" href="https://store.steampowered.com/app/99/"><img></a><a id="cover" href="https://store.steampowered.com/app/44/"><img></a>';
    const tiny = document.getElementById("tiny")!;
    const cover = document.getElementById("cover")!;
    vi.spyOn(tiny, "getBoundingClientRect").mockReturnValue({ width: 24, height: 24 } as DOMRect);
    vi.spyOn(cover, "getBoundingClientRect").mockReturnValue({ width: 231, height: 87 } as DOMRect);

    installStoreTiles({
      flag: "🇺🇦", languages: ["ukrainian"], position: "top-left",
      catalog: { "44": { installed: false, has_update: false } },
      cached: {},
      labels: { official: "Офіційна", community: "Спільнота", installed: "Встановлено" },
    });
    expect(observer!.observe).toHaveBeenCalledTimes(1);
    expect(observer!.observe).toHaveBeenCalledWith(cover);
    observer!.show(cover);
    await vi.advanceTimersByTimeAsync(0);
    expect(cover.textContent).toBe("🇺🇦 LBK");
    expect(tiny.querySelector(".decky-localization-tile-badge")).toBeNull();
  });

  it("aligns badges strictly onto cover image wrappers when tiles include footers or extra height", () => {
    let observer: FakeIntersectionObserver;
    class FakeIntersectionObserver {
      constructor(private callback: IntersectionObserverCallback) { observer = this; }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      show(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as any); }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    vi.stubGlobal("fetch", vi.fn());

    document.body.innerHTML = `
      <a id="discounts" href="https://store.steampowered.com/app/44/">
        <div id="de-wrap"><img id="de-img" src="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/44/hero.jpg"></div>
        <div id="de-price">-40%</div>
      </a>
      <a id="calendar" href="https://store.steampowered.com/app/45/">
        <div id="cal-wrap"><img id="cal-img" src="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/45/cap.jpg"></div>
      </a>
    `;
    const deTile = document.getElementById("discounts")!;
    const deWrap = document.getElementById("de-wrap")!;
    const deImg = document.getElementById("de-img")!;
    const calTile = document.getElementById("calendar")!;
    const calWrap = document.getElementById("cal-wrap")!;
    const calImg = document.getElementById("cal-img")!;

    vi.spyOn(deTile, "getBoundingClientRect").mockReturnValue({ width: 261, height: 344, top: 0, left: 0, right: 261, bottom: 344 } as DOMRect);
    vi.spyOn(deWrap, "getBoundingClientRect").mockReturnValue({ width: 261, height: 308, top: 0, left: 0, right: 261, bottom: 308 } as DOMRect);
    vi.spyOn(deImg, "getBoundingClientRect").mockReturnValue({ width: 261, height: 308, top: 0, left: 0, right: 261, bottom: 308 } as DOMRect);

    vi.spyOn(calTile, "getBoundingClientRect").mockReturnValue({ width: 244, height: 146, top: 0, left: 0, right: 244, bottom: 146 } as DOMRect);
    vi.spyOn(calWrap, "getBoundingClientRect").mockReturnValue({ width: 244, height: 146, top: 0, left: 0, right: 244, bottom: 146 } as DOMRect);
    vi.spyOn(calImg, "getBoundingClientRect").mockReturnValue({ width: 244, height: 140, top: 0, left: 0, right: 244, bottom: 140 } as DOMRect);

    installStoreTiles({
      flag: "🇺🇦",
      languages: ["ukrainian"],
      position: "bottom-right",
      catalog: { "44": { installed: false, has_update: false }, "45": { installed: true, has_update: false } },
      cached: {},
      labels: { official: "Офіційна", community: "Спільнота", installed: "Встановлено" },
    });

    observer!.show(deTile);
    observer!.show(calTile);

    const deBadge = deWrap.querySelector(":scope > .decky-localization-tile-badge") as HTMLElement | null;
    expect(deBadge?.textContent).toBe("🇺🇦 LBK");
    expect(deBadge?.style.bottom).toBe("6px");
    expect(deBadge?.style.right).toBe("6px");

    const calBadge = calWrap.querySelector(":scope > .decky-localization-tile-badge") as HTMLElement | null;
    expect(calBadge?.textContent).toBe("🇺🇦 ✓");
    expect(calBadge?.style.bottom).toBe("12px");
    expect(calBadge?.style.right).toBe("6px");
  });
});
