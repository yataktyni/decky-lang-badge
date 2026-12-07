import { describe, it, expect, vi } from "vitest";

vi.mock("@decky/api", () => ({
  call: vi.fn(),
  routerHook: { addPatch: vi.fn(), removePatch: vi.fn() },
}));

vi.mock("../src/hooks/useBadgeStatus", () => ({
  getCachedBadgeStatus: (id: string) => (id === "1091500" ? "OFFICIAL" : null),
}));

import {
  extractCapsuleAppId,
  hasOfficialUkrainianInAppStore,
  isHomeRoute,
  isMediaCardElement,
  isMediaOrNonCoverImage,
  isNewsOrUpdateFeedCard,
  isNonGameRoute,
  isRecentGamesTarget,
  isSearchRoute,
  initThumbnailPatch,
  resolveThumbnailBadge,
  resolveThumbnailPosition,
} from "../src/patches/ThumbnailPatch";
import { SettingsContext } from "../src/hooks/useSettings";

describe("ThumbnailPatch helpers", () => {
  it("extractCapsuleAppId reads data-id and Steam asset img URLs", () => {
    const el1 = document.createElement("div");
    el1.setAttribute("data-id", "1284410");
    expect(extractCapsuleAppId(el1)).toBe("1284410");

    const el2 = document.createElement("div");
    const img = document.createElement("img");
    img.src = "https://shared.steamstatic.com/store_item_assets/steam/apps/assets/464060/library_600x900.jpg";
    el2.appendChild(img);
    expect(extractCapsuleAppId(el2)).toBe("464060");
  });

  it("hasOfficialUkrainianInAppStore detects Steam ELanguage bit 26", () => {
    const map = new Map<number, { bitfield_supported_languages: string }>([
      [1091500, { bitfield_supported_languages: "241965055" }], // Cyberpunk 2077 (official UK)
      [108600, { bitfield_supported_languages: "1282277375" }], // Project Zomboid (official UK)
      [1284410, { bitfield_supported_languages: "138417535" }], // GWENT (no official UK)
      [1145360, { bitfield_supported_languages: "4199807" }], // Hades (no official UK)
    ]);
    (window as any).appStore = {
      GetAppOverviewByAppID: (id: number) => map.get(id),
    };

    expect(hasOfficialUkrainianInAppStore("1091500")).toBe(true);
    expect(hasOfficialUkrainianInAppStore("108600")).toBe(true);
    expect(hasOfficialUkrainianInAppStore("1284410")).toBe(false);
    expect(hasOfficialUkrainianInAppStore("1145360")).toBe(false);

    delete (window as any).appStore;
  });

  it("resolveThumbnailBadge returns installed, update, official, and available specs", () => {
    const map = {
      "1284410": { installed: true, has_update: false, count: 1 },
      "383870": { installed: true, has_update: true, count: 1 },
      "464060": { installed: false, has_update: false, count: 1 },
    };

    expect(resolveThumbnailBadge("1284410", true, map)?.text).toBe("🇺🇦 ✓");
    expect(resolveThumbnailBadge("383870", true, map)?.text).toBe("🇺🇦 ⬆");
    expect(resolveThumbnailBadge("464060", true, map)?.text).toBe("🇺🇦 LBK");
    expect(resolveThumbnailBadge("1091500", true, map)?.text).toBe("🇺🇦");
    expect(resolveThumbnailBadge("999999", true, map)).toBeNull();
  });

  it("identifies non-game routes including Media views while allowing Library/Home/Search", () => {
    expect(isNonGameRoute("/media")).toBe(true);
    expect(isNonGameRoute("/media/grid")).toBe(true);
    expect(isNonGameRoute("/media/list")).toBe(true);
    expect(isNonGameRoute("/library/app/1091500")).toBe(true);
    expect(isNonGameRoute("/apprunning")).toBe(true);
    expect(isNonGameRoute("/settings")).toBe(true);

    expect(isNonGameRoute("/library/home")).toBe(false);
    expect(isNonGameRoute("/library")).toBe(false);
    expect(isNonGameRoute("/search")).toBe(false);
    expect(isNonGameRoute("")).toBe(false);
  });

  it("rejects Steam game recordings, screenshots, and media cards while preserving Library/Gallery capsules", () => {
    expect(isMediaOrNonCoverImage("https://steamloopback.host/gamerecordings/clips/1091500/thumb.jpg")).toBe(true);
    expect(isMediaOrNonCoverImage("https://steamloopback.host/overlays/thumbnail/123.png")).toBe(true);
    expect(isMediaOrNonCoverImage("blob:https://steamloopback.host/abc-123")).toBe(true);
    expect(isMediaOrNonCoverImage("https://shared.steamstatic.com/store_item_assets/steam/apps/assets/1091500/library_600x900.jpg")).toBe(false);
    expect(isMediaOrNonCoverImage("https://steamloopback.host/customimages/1091500p.png")).toBe(false);

    const videoCard = document.createElement("div");
    videoCard.setAttribute("data-id", "1091500");
    videoCard.appendChild(document.createElement("video"));
    expect(isMediaCardElement(videoCard)).toBe(true);
    expect(extractCapsuleAppId(videoCard)).toBeNull();

    const screenshotCard = document.createElement("div");
    screenshotCard.className = "MediaGridItem ScreenshotCard";
    screenshotCard.setAttribute("data-id", "1091500");
    expect(extractCapsuleAppId(screenshotCard)).toBeNull();

    const fiberMediaCard = document.createElement("div");
    (fiberMediaCard as any).__reactFiber$test = {
      memoizedProps: {
        appid: 1091500,
        item: { type: "clip", clip_id: "clip_42", appid: 1091500 },
      },
      return: null,
    };
    expect(extractCapsuleAppId(fiberMediaCard)).toBeNull();

    const galleryCard = document.createElement("div");
    galleryCard.className = "GalleryModeCard";
    galleryCard.setAttribute("data-id", "1091500");
    expect(extractCapsuleAppId(galleryCard)).toBe("1091500");
  });

  it("extracts Steam Store image URLs and detects search routes", () => {
    const storeCard = document.createElement("div");
    const img = document.createElement("img");
    img.src = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3669870/abc/capsule_231x87.jpg";
    storeCard.appendChild(img);
    expect(extractCapsuleAppId(storeCard)).toBe("3669870");
    expect(isSearchRoute("/search")).toBe(true);
    expect(isSearchRoute("/search/store")).toBe(true);
    expect(isSearchRoute("/library/home")).toBe(false);
  });

    it("places compact top-right badges on global /search cards", async () => {
    const parent = document.createElement("div");
    const img = document.createElement("img");
    img.src = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1091500/abc/capsule_231x87.jpg";
    parent.appendChild(img);
    parent.getBoundingClientRect = () => ({ width: 120, height: 45, top: 0, left: 0, right: 120, bottom: 45, x: 0, y: 0, toJSON: () => {} });
    document.body.appendChild(parent);

    (window as any).SteamUIStore = {
      WindowStore: {
        GamepadUIMainWindowInstance: {
          m_history: { location: { pathname: "/search" } },
          BrowserWindow: window,
        },
      },
    };

    const stop = initThumbnailPatch();
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const badge = parent.querySelector(".ukr-thumb-badge") as HTMLElement | null;
      expect(badge).not.toBeNull();
      expect(badge?.style.top).toBe("6px");
      expect(badge?.style.right).toBe("6px");
      expect(badge?.style.bottom).toBe("");
      expect(badge?.style.left).toBe("");
    } finally {
      stop();
      parent.remove();
      delete (window as any).SteamUIStore;
    }
  });

  it("cancels pending init timers on cleanup so dismounted reloads do not fight", async () => {
    const parent = document.createElement("div");
    const img = document.createElement("img");
    img.src = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1091500/abc/capsule_231x87.jpg";
    parent.appendChild(img);
    parent.getBoundingClientRect = () => ({ width: 120, height: 45, top: 0, left: 0, right: 120, bottom: 45, x: 0, y: 0, toJSON: () => {} });
    document.body.appendChild(parent);

    (window as any).SteamUIStore = {
      WindowStore: {
        GamepadUIMainWindowInstance: {
          m_history: { location: { pathname: "/search" } },
          BrowserWindow: window,
        },
      },
    };

    const stop = initThumbnailPatch();
    stop();
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
    expect(parent.querySelector(".ukr-thumb-badge")).toBeNull();
    } finally {
      parent.remove();
      delete (window as any).SteamUIStore;
    }
  });

  it("skips What's New Recently Updated news cards (32x32 feed icons) while keeping recommended cover capsules", async () => {
    const whatsNew = document.createElement("div");
    whatsNew.id = "«r4bp»WhatsNew_Content";

    const updateGrid = document.createElement("div");
    updateGrid.className = "ReactVirtualized__Grid _2jcrulL_vwJBIBN9YE25y0";
    const updateInner = document.createElement("div");
    updateInner.className = "ReactVirtualized__Grid__innerScrollContainer";

    const newsCard = document.createElement("div");
    newsCard.className = "Panel Focusable";
    newsCard.getBoundingClientRect = () => ({ width: 312, height: 106, top: 0, left: 0, right: 312, bottom: 106, x: 0, y: 0, toJSON: () => {} });
    const iconImg = document.createElement("img");
    iconImg.src = "https://steamloopback.host/assets/1091500/a431361e5dae5fd6ac2433064b62b2a37abc38f1.jpg";
    iconImg.getBoundingClientRect = () => ({ width: 32, height: 32, top: 10, left: 10, right: 42, bottom: 42, x: 10, y: 10, toJSON: () => {} });
    const textDiv = document.createElement("div");
    textDiv.textContent = "Cyberpunk 2077 Оновлено";
    newsCard.append(iconImg, textDiv);
    updateInner.appendChild(newsCard);
    updateGrid.appendChild(updateInner);
    whatsNew.appendChild(updateGrid);

    // Also test a news card without layout geometry (0x0 in jsdom) inside Recently Updated grid
    expect(isNewsOrUpdateFeedCard(newsCard, iconImg)).toBe(true);
    iconImg.getBoundingClientRect = () => ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => {} });
    expect(isNewsOrUpdateFeedCard(newsCard, iconImg)).toBe(true);
    iconImg.getBoundingClientRect = () => ({ width: 32, height: 32, top: 10, left: 10, right: 42, bottom: 42, x: 10, y: 10, toJSON: () => {} });

    const recWrapper = document.createElement("div");
    recWrapper.className = "_1R9r2OBCxAmtuUVrgBEUBw ZsU8nIIpj8MJn0vzMzSp1";
    recWrapper.getBoundingClientRect = () => ({ width: 228, height: 107, top: 0, left: 0, right: 228, bottom: 107, x: 0, y: 0, toJSON: () => {} });
    const recImg = document.createElement("img");
    recImg.src = "https://steamloopback.host/assets/1091500/library_header.jpg";
    recImg.getBoundingClientRect = () => ({ width: 228, height: 107, top: 0, left: 0, right: 228, bottom: 107, x: 0, y: 0, toJSON: () => {} });
    recWrapper.appendChild(recImg);
    whatsNew.appendChild(recWrapper);
    expect(isNewsOrUpdateFeedCard(recWrapper, recImg)).toBe(false);

    document.body.appendChild(whatsNew);

    (window as any).SteamUIStore = {
      WindowStore: {
        GamepadUIMainWindowInstance: {
          m_history: { location: { pathname: "/library/home" } },
          BrowserWindow: window,
        },
      },
    };

    const stop = initThumbnailPatch();
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(newsCard.querySelector(".ukr-thumb-badge")).toBeNull();
      expect(recWrapper.querySelector(".ukr-thumb-badge")).not.toBeNull();
    } finally {
      stop();
      whatsNew.remove();
      delete (window as any).SteamUIStore;
    }
  });

  it("forces top-right corner on Home Recent Games while honoring configured corner in Library", async () => {
    const prevSettings = SettingsContext.value;
    SettingsContext.next({ ...prevSettings, thumbnailPosition: "bottom-right" });

    const recentWrap = document.createElement("div");
    recentWrap.getBoundingClientRect = () => ({ width: 134, height: 190, top: 0, left: 0, right: 134, bottom: 190, x: 0, y: 0, toJSON: () => {} });
    const recentImg = document.createElement("img");
    recentImg.src = "https://steamloopback.host/assets/1091500/library_600x900.jpg";
    recentImg.getBoundingClientRect = () => ({ width: 134, height: 190, top: 0, left: 0, right: 134, bottom: 190, x: 0, y: 0, toJSON: () => {} });
    recentWrap.appendChild(recentImg);
    document.body.appendChild(recentWrap);

    expect(isHomeRoute("/library/home")).toBe(true);
    expect(isRecentGamesTarget(recentWrap, "/library/home")).toBe(true);
    expect(isRecentGamesTarget(recentWrap, "/library")).toBe(false);
    expect(resolveThumbnailPosition(recentWrap, "/library/home", "bottom-right")).toBe("top-right");
    expect(resolveThumbnailPosition(recentWrap, "/library", "bottom-right")).toBe("bottom-right");
    expect(resolveThumbnailPosition(recentWrap, "/library")).toBe("top-right");
    expect(resolveThumbnailPosition(recentWrap, "/search", "top-left")).toBe("top-right");

    (window as any).SteamUIStore = {
      WindowStore: {
        GamepadUIMainWindowInstance: {
          m_history: { location: { pathname: "/library/home" } },
          BrowserWindow: window,
        },
      },
    };

    const stop = initThumbnailPatch();
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const badge = recentWrap.querySelector(".ukr-thumb-badge") as HTMLElement | null;
      expect(badge).not.toBeNull();
      expect(badge?.style.top).toBe("6px");
      expect(badge?.style.right).toBe("6px");
      expect(badge?.style.bottom).toBe("");
      expect(badge?.style.left).toBe("");
    } finally {
      stop();
      recentWrap.remove();
      delete (window as any).SteamUIStore;
      SettingsContext.next(prevSettings);
    }
  });
});

