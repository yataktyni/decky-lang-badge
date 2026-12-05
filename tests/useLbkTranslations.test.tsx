import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const callMock = vi.hoisted(() => vi.fn());
vi.mock("@decky/api", () => ({ call: callMock }));

import {
  clearLbkCache,
  openInLbk,
  launchLbkLauncher,
  reinstallLbkLauncherAndShortcut,
  uninstallLbkFlatpak,
  useLbkTranslations,
} from "../src/hooks/useLbkTranslations";

beforeEach(() => {
  clearLbkCache();
  callMock.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

it("passes deep link argument to existing AppImage shortcut and restores original options on launch", async () => {
  const run = vi.fn();
  const add = vi.fn();
  const change = vi.fn();
  const remove = vi.fn();
  let lifetimeCb: ((e: { unAppID: number; bRunning: boolean }) => void) | undefined;

  vi.stubGlobal("SteamClient", {
    Apps: {
      RunGame: run,
      AddShortcut: add,
      SetShortcutLaunchOptions: change,
      RemoveShortcut: remove,
      RegisterForAppDetails: (_id: number, cb: (value: object) => void) => {
        queueMicrotask(() =>
          cb({
            strShortcutExe: "/home/deck/Applications/LBK-Launcher-linux.AppImage",
            strShortcutLaunchOptions: "--no-sandbox",
          })
        );
        return { unregister: vi.fn() };
      },
    },
    GameSessions: {
      RegisterForAppLifetimeNotifications: (cb: (e: { unAppID: number; bRunning: boolean }) => void) => {
        lifetimeCb = cb;
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", {
    allApps: [
      { appid: 1, display_name: "LBK Launcher", m_gameid: "official" },
      { appid: 3756336461, display_name: "LBK Launcher", m_gameid: "existing", rt_last_time_played_or_installed: 5 },
    ],
  });
  callMock.mockResolvedValue({
    success: true,
    method: "appimage",
    bin: "/home/deck/Applications/LBK-Launcher-linux.AppImage",
    deep_link: "lbk://games/hollow-knight/team",
  });

  const navigate = vi.fn();
  vi.stubGlobal("SteamUIStore", {
    WindowStore: {
      GamepadUIMainWindowInstance: {
        Navigate: navigate,
        m_history: { location: { pathname: "/library/app/367520" } },
      },
    },
  });

  const result = await openInLbk("hollow-knight", "team", "367520");
  expect(result.success).toBe(true);
  expect(change).toHaveBeenCalledWith(3756336461, '--no-sandbox "lbk://games/hollow-knight/team"');
  expect(run).toHaveBeenCalledWith("existing", "", -1, 100);
  expect(callMock).not.toHaveBeenCalledWith("open_in_lbk", expect.anything(), expect.anything(), expect.anything());
  expect(add).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();

  lifetimeCb?.({ unAppID: 3756336461, bRunning: true });
  expect(change).toHaveBeenLastCalledWith(3756336461, "--no-sandbox");

  lifetimeCb?.({ unAppID: 3756336461, bRunning: false });
  await new Promise((r) => setTimeout(r, 350));
  expect(navigate).toHaveBeenCalledWith("/library/app/367520");
});

it("creates a permanent Steam shortcut when none exists for Linux and launches with deep link", async () => {
  const run = vi.fn();
  const remove = vi.fn();
  const exe = vi.fn();
  const dir = vi.fn();
  const name = vi.fn();
  const opts = vi.fn();
  const add = vi.fn().mockResolvedValue(3999999999);
  const overview = { display_name: "temp", m_gameid: "created-game-id" };

  vi.stubGlobal("SteamClient", {
    Apps: {
      RunGame: run,
      AddShortcut: add,
      RemoveShortcut: remove,
      SetShortcutExe: exe,
      SetShortcutStartDir: dir,
      SetShortcutName: (id: number, val: string) => {
        name(id, val);
        overview.display_name = val;
      },
      SetShortcutLaunchOptions: opts,
      RegisterForAppDetails: (_id: number, cb: (value: object) => void) => {
        queueMicrotask(() => cb({ strShortcutExe: '"C:\\LBK\\LBK Launcher.exe"' }));
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", {
    allApps: [{ appid: 2427286390, display_name: "LBK Launcher", m_gameid: "windows" }],
    GetAppOverviewByAppID: () => overview,
  });
  callMock.mockResolvedValue({
    success: true,
    method: "appimage",
    bin: "/home/deck/Applications/LBK-Launcher-linux.AppImage",
    workdir: "/home/deck/Applications",
    base_args: "",
    deep_link: "lbk://games/hollow-knight/team",
  });

  const result = await openInLbk("hollow-knight", "team");
  expect(result.success).toBe(true);
  expect(add).toHaveBeenCalledTimes(1);
  expect(exe).toHaveBeenCalledWith(3999999999, "/home/deck/Applications/LBK-Launcher-linux.AppImage");
  expect(opts).toHaveBeenCalledWith(3999999999, '"lbk://games/hollow-knight/team"');
  expect(run).toHaveBeenCalledWith("created-game-id", "", -1, 100);
  expect(remove).not.toHaveBeenCalled();
});

it("sends deep link immediately via open_in_lbk when LBK shortcut is already running", async () => {
  const run = vi.fn();
  const raise = vi.fn();
  const change = vi.fn();
  vi.stubGlobal("SteamUIStore", { RunningApps: [{ appid: 3756336461 }] });
  vi.stubGlobal("SteamClient", {
    Apps: {
      RunGame: run,
      RaiseWindowForGame: raise,
      SetShortcutLaunchOptions: change,
      RegisterForAppDetails: (_id: number, cb: (value: object) => void) => {
        queueMicrotask(() =>
          cb({
            strShortcutExe: "/home/deck/Applications/LBK-Launcher-linux.AppImage",
            strShortcutLaunchOptions: "",
          })
        );
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", {
    allApps: [{ appid: 3756336461, display_name: "LBK Launcher", m_gameid: "existing" }],
  });
  callMock
    .mockResolvedValueOnce({
      success: true,
      method: "appimage",
      bin: "/home/deck/Applications/LBK-Launcher-linux.AppImage",
      deep_link: "lbk://games/hollow-knight/team",
    })
    .mockResolvedValueOnce({ success: true, method: "appimage" });

  const result = await openInLbk("hollow-knight", "team");
  expect(result.success).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(callMock).toHaveBeenLastCalledWith(
    "open_in_lbk",
    "hollow-knight",
    "team",
    "/home/deck/Applications/LBK-Launcher-linux.AppImage"
  );
  expect(raise).toHaveBeenCalledWith("existing");
});

it("recognizes the quoted Flatpak shortcut created by Steam", async () => {
  const run = vi.fn(), add = vi.fn(), change = vi.fn();
  vi.stubGlobal("SteamClient", {
    Apps: {
      RunGame: run,
      AddShortcut: add,
      SetShortcutLaunchOptions: change,
      RegisterForAppDetails: (_id: number, cb: (value: object) => void) => {
        queueMicrotask(() =>
          cb({
            strShortcutExe: '"/usr/bin/flatpak"',
            strShortcutLaunchOptions: '"run" "--branch=stable" "--arch=x86_64" "--command=lbk-launcher" "--file-forwarding" "com.lbk.launcher" "@@u" "@@"',
          })
        );
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", { allApps: [{ appid: 2738235821, display_name: "LBK Launcher", m_gameid: "existing" }] });
  callMock.mockResolvedValue({ success: true, method: "flatpak", bin: "/usr/bin/flatpak" });
  expect((await launchLbkLauncher()).success).toBe(true);
  expect(run).toHaveBeenCalledWith("existing", "", -1, 100);
  expect(add).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(callMock).not.toHaveBeenCalledWith("launch_lbk_launcher");
});

it("uninstalls Flatpak and removes only Flatpak shortcuts while keeping Windows and AppImage shortcuts", async () => {
  const remove = vi.fn();
  vi.stubGlobal("SteamClient", {
    Apps: {
      RemoveShortcut: remove,
      RegisterForAppDetails: (id: number, cb: (value: object) => void) => {
        queueMicrotask(() => {
          if (id === 2738235821) {
            cb({ strShortcutExe: '"/usr/bin/flatpak"', strShortcutLaunchOptions: '"run" "com.lbk.launcher"' });
          } else if (id === 3756336461) {
            cb({ strShortcutExe: "/home/deck/Applications/LBK-Launcher-linux.AppImage", strShortcutLaunchOptions: "" });
          } else {
            cb({ strShortcutExe: '"C:\\LBK\\LBK Launcher.exe"' });
          }
        });
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", {
    allApps: [
      { appid: 2738235821, display_name: "LBK Launcher", m_gameid: "fp" },
      { appid: 3756336461, display_name: "LBK Launcher", m_gameid: "app" },
      { appid: 2427286390, display_name: "LBK Launcher", m_gameid: "win" },
    ],
  });
  callMock.mockResolvedValue({ success: true, status: { installed: true, flatpak_installed: false } });
  const res = await uninstallLbkFlatpak();
  expect(res.success).toBe(true);
  expect(callMock).toHaveBeenCalledWith("uninstall_lbk_flatpak");
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith(2738235821);
});

it("reinstalls AppImage, removes old Linux shortcuts, and creates a fresh AppImage shortcut", async () => {
  const remove = vi.fn();
  const add = vi.fn().mockResolvedValue(3888888888);
  const exe = vi.fn();
  const dir = vi.fn();
  const opts = vi.fn();
  const overview = { display_name: "temp", m_gameid: "fresh-id" };

  vi.stubGlobal("SteamClient", {
    Apps: {
      RemoveShortcut: remove,
      AddShortcut: add,
      SetShortcutExe: exe,
      SetShortcutStartDir: dir,
      SetShortcutLaunchOptions: opts,
      SetShortcutName: (_id: number, val: string) => {
        overview.display_name = val;
      },
      RegisterForAppDetails: (id: number, cb: (value: object) => void) => {
        queueMicrotask(() => {
          if (id === 2738235821) {
            cb({ strShortcutExe: '"/usr/bin/flatpak"', strShortcutLaunchOptions: '"run" "com.lbk.launcher"' });
          } else {
            cb({ strShortcutExe: '"C:\\LBK\\LBK Launcher.exe"' });
          }
        });
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", {
    allApps: [
      { appid: 2738235821, display_name: "LBK Launcher", m_gameid: "fp" },
      { appid: 2427286390, display_name: "LBK Launcher", m_gameid: "win" },
    ],
    GetAppOverviewByAppID: () => overview,
  });
  callMock
    .mockResolvedValueOnce({ success: true, method: "appimage", status: { installed: true, launch_method: "appimage" } })
    .mockResolvedValueOnce({
      success: true,
      method: "appimage",
      bin: "/home/deck/Applications/LBK-Launcher-linux.AppImage",
      workdir: "/home/deck/Applications",
      base_args: "",
    });

  const res = await reinstallLbkLauncherAndShortcut();
  expect(res.success).toBe(true);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith(2738235821);
  expect(add).toHaveBeenCalledTimes(1);
  expect(exe).toHaveBeenCalledWith(3888888888, "/home/deck/Applications/LBK-Launcher-linux.AppImage");
});

it("launches directly without creating a shortcut when Steam's library is unavailable", async () => {
  const add = vi.fn();
  vi.stubGlobal("SteamClient", { Apps: { RunGame: vi.fn(), AddShortcut: add } });
  vi.stubGlobal("appStore", {});
  callMock.mockResolvedValueOnce({ success: true, method: "appimage", bin: "/home/deck/Applications/LBK-Launcher-linux.AppImage" }).mockResolvedValueOnce({ success: true, method: "appimage" });
  expect((await launchLbkLauncher()).success).toBe(true);
  expect(callMock).toHaveBeenLastCalledWith("launch_lbk_launcher");
  expect(add).not.toHaveBeenCalled();
});

it("does not show the previous game's translations while loading a different game", async () => {
  let finishSecond!: (value: unknown) => void;
  callMock.mockResolvedValueOnce({ available: true, installed_any: false, translations: [{ id: "first" }] });
  callMock.mockReturnValueOnce(new Promise((resolve) => { finishSecond = resolve; }));

  const { result, rerender } = renderHook(({ appId }) => useLbkTranslations(appId), {
    initialProps: { appId: "1" },
  });
  await waitFor(() => expect(result.current.data.translations).toHaveLength(1));
  rerender({ appId: "2" });
  expect(result.current.loading).toBe(true);
  expect(result.current.data.translations).toEqual([]);
  await act(async () => finishSecond({ available: true, installed_any: false, translations: [] }));
  expect(result.current.loading).toBe(false);
});

it("stops loading when the LBK backend does not respond", async () => {
  vi.useFakeTimers();
  try {
    callMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useLbkTranslations("3"));
    expect(result.current.loading).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(result.current.loading).toBe(false);
    expect(result.current.data.translations).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it("preserves SteamClient.Apps as receiver when calling GetDownloadedWorkshopItems", async () => {
  let receivedThis: unknown = null;
  const appsObj = {
    marker: "steam-apps",
    GetDownloadedWorkshopItems: vi.fn(function (this: unknown) {
      receivedThis = this;
      return Promise.resolve([{ publishedfileid: "2948633576" }]);
    }),
  };
  vi.stubGlobal("SteamClient", { Apps: appsObj });
  callMock.mockResolvedValue({
    available: true,
    installed_any: false,
    has_update_any: false,
    translations: [
      {
        id: "t1",
        slug: "dead_cells",
        name: "Dead Cells",
        team: "xanax",
        version: "1.0.0",
        status: "in-progress",
        translation_progress: 80,
        voice_progress: null,
        has_voice: false,
        has_achievements: false,
        ai: null,
        installed: false,
        installed_version: null,
        has_update: false,
        workshop_id: "2948633576",
        deep_link: "lbk://games/dead_cells/xanax",
      },
    ],
  });

  const { result } = renderHook(() => useLbkTranslations("588650"));
  await waitFor(() => expect(result.current.data.installed_any).toBe(true));
  expect(receivedThis).toBe(appsObj);
  expect(result.current.data.translations[0].installed).toBe(true);
});

it("replaces incompatible raw AppImage shortcut with DroidDeck wrapper shortcut", async () => {
  const run = vi.fn();
  const remove = vi.fn();
  const exe = vi.fn();
  const dir = vi.fn();
  const name = vi.fn();
  const opts = vi.fn();
  const add = vi.fn().mockResolvedValue(3888888888);
  const overview = { display_name: "temp", m_gameid: "droiddeck-game-id" };

  vi.stubGlobal("SteamClient", {
    Apps: {
      RunGame: run,
      AddShortcut: add,
      RemoveShortcut: remove,
      SetShortcutExe: exe,
      SetShortcutStartDir: dir,
      SetShortcutName: (id: number, val: string) => {
        name(id, val);
        overview.display_name = val;
      },
      SetShortcutLaunchOptions: opts,
      RegisterForAppDetails: (_id: number, cb: (value: object) => void) => {
        queueMicrotask(() =>
          cb({
            strShortcutExe: "/root/Downloads/LBK-Launcher-linux.AppImage",
            strShortcutLaunchOptions: "",
          })
        );
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", {
    allApps: [
      { appid: 3776473331, display_name: "LBK Launcher", m_gameid: "broken-linux" },
    ],
    GetAppOverviewByAppID: (id: number) => (id === 3888888888 ? overview : undefined),
  });
  callMock.mockResolvedValue({
    success: true,
    method: "droiddeck-dir",
    bin: "/usr/local/bin/droiddeck-appimage-run",
    base_args: "/opt/appimages/user/lbk-launcher-linux-2 --no-sandbox --disable-gpu-sandbox",
    workdir: "/opt/appimages/user/lbk-launcher-linux-2",
    deep_link: "lbk://games/hollow-knight/team",
  });

  const result = await openInLbk("hollow-knight", "team");
  expect(result.success).toBe(true);
  expect(remove).toHaveBeenCalledWith(3776473331);
  expect(exe).toHaveBeenCalledWith(3888888888, "/usr/local/bin/droiddeck-appimage-run");
  expect(opts).toHaveBeenCalledWith(
    3888888888,
    '/opt/appimages/user/lbk-launcher-linux-2 --no-sandbox --disable-gpu-sandbox "lbk://games/hollow-knight/team"'
  );
  expect(run).toHaveBeenCalledWith("droiddeck-game-id", "", -1, 100);
});

it.each([
  { current: { URL: "default://lbk launcher", bSelected: true }, controllers: [{ nControllerIndex: 3 }], applies: true },
  { current: { URL: "template://offered.vdf", bSelected: false }, controllers: [{ nControllerIndex: 3 }], applies: true },
  { current: { URL: "autosave:///user-layout.vdf", bSelected: true }, controllers: [{ nControllerIndex: 3 }], applies: false },
  { current: { bSelected: true }, controllers: [{ nControllerIndex: 3 }], applies: false },
  { current: { URL: "default://lbk launcher", bSelected: true }, controllers: [{ nControllerIndex: 3 }, { nControllerIndex: 4 }], applies: false },
])("only applies the DroidDeck layout to an unselected single controller: $applies", async ({ current, controllers, applies }) => {
  const url = "template://controller_xbox360_decky_lbk.vdf";
  const set = vi.fn();
  const get = vi.fn().mockResolvedValueOnce(current).mockResolvedValue({ URL: url, bSelected: true });
  vi.stubGlobal("ControllerStore", { GetControllers: () => controllers });
  vi.stubGlobal("SteamClient", {
    Input: { GetConfigForAppAndController: get, SetSelectedConfigForApp: set },
    Apps: {
      RunGame: vi.fn(),
      RegisterForAppDetails: (_id: number, cb: (details: object) => void) => {
        queueMicrotask(() => cb({ strShortcutExe: "/usr/bin/env", strShortcutLaunchOptions: "lbk-native" }));
        return { unregister: vi.fn() };
      },
    },
  });
  vi.stubGlobal("appStore", { allApps: [{ appid: 3888888888, display_name: "LBK Launcher", m_gameid: "lbk" }] });
  callMock.mockResolvedValue({ success: true, method: "droiddeck-dir", bin: "/usr/bin/env", base_args: "lbk-native", controller_layout: url });
  expect((await launchLbkLauncher()).success).toBe(true);
  if (applies) expect(set).toHaveBeenCalledWith(3888888888, 3, url, false, 1);
  else expect(set).not.toHaveBeenCalled();
});
