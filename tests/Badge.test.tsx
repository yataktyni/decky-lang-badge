import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const showModalSpy = vi.fn();

vi.mock("@decky/api", () => ({ call: vi.fn() }));
vi.mock("@decky/ui", () => ({
  Button: (props: any) => {
    const { focusable: _focusable, noFocusRing: _noFocusRing, children, ...rest } = props;
    return React.createElement("button", rest, children);
  },
  DialogButton: (props: any) => {
    const { focusable: _focusable, noFocusRing: _noFocusRing, children, ...rest } = props;
    return React.createElement("button", rest, children);
  },
  Focusable: (props: any) => {
    const { onActivate, noFocusRing: _noFocusRing, "flow-children": flowChildren, children, ...rest } = props;
    if (flowChildren || rest.role !== "button") {
      return React.createElement(
        "div",
        {
          ...rest,
          ...(flowChildren ? { "data-flow-children": flowChildren } : {}),
        },
        children
      );
    }
    return React.createElement("button", { ...rest, onClick: onActivate ?? rest.onClick }, children);
  },
  appDetailsClasses: { Header: "Header" },
  appDetailsHeaderClasses: {
    TopCapsule: "TopCapsule",
    FullscreenEnterStart: "FullscreenEnterStart",
    FullscreenEnterActive: "FullscreenEnterActive",
    FullscreenEnterDone: "FullscreenEnterDone",
    FullscreenExitStart: "FullscreenExitStart",
    FullscreenExitActive: "FullscreenExitActive",
    FullscreenExitDone: "FullscreenExitDone",
  },
  ModalRoot: ({ children }: any) => React.createElement("div", {}, children),
  DialogHeader: ({ children }: any) => React.createElement("div", {}, children),
  DialogBody: ({ children }: any) => React.createElement("div", {}, children),
  showModal: (...args: any[]) => showModalSpy(...args),
}));

const openSpy = vi.fn();

vi.mock("../src/utils", async () => {
  const actual = await vi.importActual<any>("../src/utils");
  return { ...actual, openInSteamBrowser: (...args: any[]) => openSpy(...args) };
});

vi.mock("../src/translations", () => ({
  t: (k: string) => k,
  getSupportedLanguage: () => "en",
  resolveUiLanguage: () => "en",
}));

vi.mock("../src/hooks/useAppId", () => ({
  useAppId: () => ({ appId: "730", appName: "Counter-Strike 2", isLoading: false }),
}));

let settingsMock: any = {
  badgeType: "full",
  badgePosition: "top-right",
  offsetX: 20,
  offsetY: 90,
  showOnStore: true,
  storeOffsetX: 0,
  storeOffsetY: 20,
  enableLbkIntegration: true,
};

vi.mock("../src/hooks/useSettings", () => ({
  useSettings: () => ({ settings: settingsMock, loading: false }),
}));

let statusMock: any = { status: "OFFICIAL", url: "https://kuli.example", loading: false };
vi.mock("../src/hooks/useBadgeStatus", () => ({
  useBadgeStatus: () => statusMock,
}));

let lbkMock: any = { data: { available: false, installed_any: false, translations: [] }, loading: false };
vi.mock("../src/hooks/useLbkTranslations", () => ({
  useLbkTranslations: () => lbkMock,
  openInLbk: vi.fn(),
}));

import Badge from "../src/components/Badge";

describe("Badge component", () => {
  beforeEach(() => {
    openSpy.mockReset();
    showModalSpy.mockReset();
    settingsMock = {
      badgeType: "full",
      badgePosition: "top-right",
      offsetX: 20,
      offsetY: 90,
      showOnStore: true,
      storeOffsetX: 0,
      storeOffsetY: 20,
      enableLbkIntegration: true,
    };
    statusMock = { status: "OFFICIAL", url: "https://kuli.example", loading: false };
    lbkMock = { data: { available: false, installed_any: false, translations: [] }, loading: false };
  });

  it("renders localized status label when badgeType=full", () => {
    render(React.createElement(Badge, { pAppId: "730", pAppName: "CS2" }));
    expect(screen.getByText("official")).toBeInTheDocument();
  });

  it("triggers external open on click when url exists", () => {
    render(React.createElement(Badge, { pAppId: "730", pAppName: "CS2" }));
    fireEvent.click(screen.getByRole("button"));
    expect(openSpy).toHaveBeenCalledWith("https://kuli.example");
  });

  it("waits for LBK before offering the Kuli link", () => {
    lbkMock.loading = true;
    const { rerender } = render(React.createElement(Badge, { pAppId: "730", pAppName: "CS2" }));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(openSpy).not.toHaveBeenCalled();

    lbkMock = { data: { available: true, installed_any: false, translations: [{ id: "1" }] }, loading: false };
    rerender(React.createElement(Badge, { pAppId: "730", pAppName: "CS2" }));
    fireEvent.click(screen.getByRole("button"));
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("does not trigger open when no url", () => {
    statusMock = { status: "NONE", url: "", loading: false };
    render(React.createElement(Badge, { pAppId: "730", pAppName: "CS2" }));
    fireEvent.click(screen.getByRole("button"));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("applies top-left positioning when configured", () => {
    settingsMock.badgePosition = "top-left";
    settingsMock.offsetX = 33;
    settingsMock.offsetY = 44;

    const { container } = render(React.createElement(Badge, { pAppId: "730", pAppName: "CS2" }));
    const positioned = container.firstElementChild as HTMLElement;
    expect(positioned.style.left).toContain("33px");
    expect(positioned.style.top).toContain("44px");
    expect(positioned.style.zIndex).toBe("4");
  });

  it("opens LBK modal and shows green INSTALLED badge when LBK translation is installed", () => {
    statusMock = { status: "NONE", url: null, loading: false };
    lbkMock = {
      data: {
        available: true,
        installed_any: true,
        translations: [
          {
            id: "g1",
            slug: "hollow-knight",
            name: "Hollow Knight",
            team: "Team UA",
            version: "1.0",
            status: "released",
            translation_progress: 100,
            voice_progress: null,
            has_voice: false,
            has_achievements: false,
            ai: null,
            installed: true,
            installed_version: "1.0",
            deep_link: "lbk://games/hollow-knight/Team%20UA",
          },
        ],
      },
      loading: false,
    };

    render(React.createElement(Badge, { pAppId: "367520", pAppName: "Hollow Knight" }));
    expect(screen.getByText("lbk_installed")).toBeInTheDocument();
    expect(screen.getByText("LBK")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button"));
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("shows microphone indicator on LBK pill when voiceover translation is available", () => {
    statusMock = { status: "NONE", url: null, loading: false };
    lbkMock = {
      data: {
        available: true,
        installed_any: false,
        has_update_any: false,
        translations: [
          {
            id: "v1",
            slug: "bioshock",
            name: "BioShock",
            team: "Studio UA",
            version: "2.0",
            status: "released",
            translation_progress: 100,
            voice_progress: 100,
            has_voice: true,
            has_achievements: false,
            ai: null,
            installed: false,
            installed_version: null,
            deep_link: "lbk://games/bioshock/Studio%20UA",
          },
        ],
      },
      loading: false,
    };

    render(React.createElement(Badge, { pAppId: "7670", pAppName: "BioShock" }));
    expect(screen.getByText("🎙 LBK")).toBeInTheDocument();
  });

  it("renders target language flag with UI-language label when non-Ukrainian language is selected", () => {
    settingsMock.targetLanguage = "pl";
    statusMock = { status: "OFFICIAL", url: null, loading: false };
    render(React.createElement(Badge, { pAppId: "292030", pAppName: "The Witcher 3" }));
    expect(screen.getByText("🇵🇱")).toBeInTheDocument();
    expect(screen.getByText("official")).toBeInTheDocument();
  });

  it("exposes accessible aria-label/title in Icon Only mode and disables activation when non-clickable", () => {
    settingsMock.badgeType = "default";
    statusMock = { status: "OFFICIAL", url: null, loading: false };
    lbkMock = {
      data: {
        available: true,
        installed_any: false,
        has_update_any: false,
        translations: [
          {
            id: "1",
            slug: "portal-2",
            name: "Portal 2",
            team: "Studio UA",
            version: "1.0",
            status: "released",
            translation_progress: 100,
            voice_progress: null,
            has_voice: false,
            has_achievements: false,
            ai: null,
            installed: false,
            installed_version: null,
            deep_link: "lbk://games/portal-2/Studio%20UA",
          },
        ],
      },
      loading: false,
    };

    const { rerender } = render(React.createElement(Badge, { pAppId: "620", pAppName: "Portal 2" }));
    const clickableBtn = screen.getByRole("button");
    expect(clickableBtn.style.borderRadius).toBe("6px");
    expect(clickableBtn.parentElement).toHaveAttribute("data-flow-children", "row");
    expect(clickableBtn).toHaveAttribute("aria-label", expect.stringContaining("official"));
    expect(clickableBtn).toHaveAttribute("aria-label", expect.stringContaining("(LBK)"));
    expect(clickableBtn).toHaveAttribute("title", clickableBtn.getAttribute("aria-label"));
    expect(clickableBtn).not.toHaveAttribute("tabindex", "-1");

    statusMock = { status: "NONE", url: null, loading: false };
    lbkMock = { data: { available: false, installed_any: false, translations: [] }, loading: false };
    rerender(React.createElement(Badge, { pAppId: "620", pAppName: "Portal 2" }));

    const staticBtn = screen.getByRole("button");
    expect(staticBtn).toHaveAttribute("tabindex", "-1");
    expect(staticBtn).toHaveAttribute("aria-disabled", "true");
    expect(staticBtn.parentElement).not.toHaveAttribute("data-flow-children", "row");
    expect(staticBtn).toHaveAttribute("aria-label", expect.stringContaining("none"));
    fireEvent.click(staticBtn);
    expect(showModalSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });
});
