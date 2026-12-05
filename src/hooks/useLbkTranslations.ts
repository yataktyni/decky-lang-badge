// decky-lang-badge/src/hooks/useLbkTranslations.ts
import { useEffect, useState } from "react";
import { call } from "@decky/api";
import { Subject } from "rxjs";
import { logger } from "../logger";

const log = logger.component("useLbkTranslations");

export interface LbkTranslation {
    id: string;
    slug: string;
    name: string;
    team: string;
    version: string | null;
    status: string;
    translation_progress: number;
    voice_progress: number | null;
    has_voice: boolean;
    has_achievements: boolean;
    ai: string | null;
    installed: boolean;
    installed_version: string | null;
    has_update?: boolean;
    workshop_id?: string | null;
    deep_link: string;
}

export interface LbkTranslationsResult {
    available: boolean;
    installed_any: boolean;
    has_update_any?: boolean;
    translations: LbkTranslation[];
    error?: string;
}

export interface LbkCatalogEntry {
    installed: boolean;
    has_update: boolean;
    count: number;
}

export interface LbkCatalogMapResult {
    available: boolean;
    games: Record<string, LbkCatalogEntry>;
    error?: string;
}

export interface InstallLbkLauncherResult {
    success: boolean;
    status?: LbkStatus;
    error?: string;
}

export interface LbkStatus {
    installed: boolean;
    db_found: boolean;
    db_path: string | null;
    launch_method: string | null;
    launcher_path: string | null;
    flatpak_installed?: boolean;
}

export interface OpenInLbkResult {
    success: boolean;
    method?: string;
    deep_link?: string;
    error?: string;
}

const EMPTY_RESULT: LbkTranslationsResult = {
    available: false,
    installed_any: false,
    translations: [],
};

const lbkCache: Record<string, LbkTranslationsResult> = {};
export const lbkRefresh$ = new Subject<void>();

export function clearLbkCache(): void {
    for (const key of Object.keys(lbkCache)) {
        delete lbkCache[key];
    }
}

export function triggerLbkRefresh(): void {
    clearLbkCache();
    lbkRefresh$.next();
}

let workshopHookInstalled = false;
function ensureWorkshopRefreshSubscribed(): void {
    if (workshopHookInstalled) return;
    workshopHookInstalled = true;
    try {
        const appsApi = (SteamClient as any)?.Apps;
        const onWorkshopChange = () => triggerLbkRefresh();
        appsApi?.RegisterForWorkshopItemInstalled?.(onWorkshopChange);
        appsApi?.RegisterForWorkshopChanges?.(onWorkshopChange);
    } catch {
        // ignore if SteamClient workshop hooks are unavailable
    }
}

export async function getLbkCatalogMap(): Promise<LbkCatalogMapResult> {
    try {
        const res = await call<[], LbkCatalogMapResult>("get_lbk_catalog_map");
        if (res && res.games && typeof res.games === "object") {
            return res;
        }
    } catch (e) {
        log.warn("get_lbk_catalog_map failed:", e);
    }
    return { available: false, games: {} };
}

export async function installLbkLauncher(): Promise<InstallLbkLauncherResult> {
    try {
        const res = await call<[], InstallLbkLauncherResult>("install_lbk_launcher");
        if (res?.success) {
            await ensureShortcutFromBackend();
            triggerLbkRefresh();
        }
        return res ?? { success: false, error: "Empty response" };
    } catch (e) {
        log.error("install_lbk_launcher failed:", e);
        return {
            success: false,
            error: e instanceof Error ? e.message : "Failed to install LBK Launcher",
        };
    }
}

export async function reinstallLbkLauncherAndShortcut(): Promise<InstallLbkLauncherResult> {
    try {
        const res = await call<[], InstallLbkLauncherResult>("reinstall_lbk_launcher");
        if (res?.success) {
            await removeLinuxLbkShortcuts("all-linux");
            await ensureShortcutFromBackend(true);
            triggerLbkRefresh();
        }
        return res ?? { success: false, error: "Empty response" };
    } catch (e) {
        log.error("reinstall_lbk_launcher failed:", e);
        return {
            success: false,
            error: e instanceof Error ? e.message : "Failed to reinstall LBK Launcher",
        };
    }
}

export async function uninstallLbkFlatpak(): Promise<InstallLbkLauncherResult> {
    try {
        const res = await call<[], InstallLbkLauncherResult>("uninstall_lbk_flatpak");
        if (res?.success) {
            await removeLinuxLbkShortcuts("flatpak");
            triggerLbkRefresh();
        }
        return res ?? { success: false, error: "Empty response" };
    } catch (e) {
        log.error("uninstall_lbk_flatpak failed:", e);
        return {
            success: false,
            error: e instanceof Error ? e.message : "Failed to uninstall LBK Flatpak",
        };
    }
}

export async function launchLbkLauncher(): Promise<OpenInLbkResult> {
    try {
        const spec = await call<[string, string], LbkLaunchSpec>("get_lbk_launch_spec", "", "");
        if (spec?.success) {
            const launched = await launchViaSteamShortcut(spec);
            if (launched) {
                return { success: true, method: `steam-shortcut:${spec.method}` };
            }
        }
    } catch (e) {
        log.warn("launchLbkLauncher via shortcut failed:", e);
    }
    try {
        return await call<[], OpenInLbkResult>("launch_lbk_launcher");
    } catch (error) {
        log.warn("Direct LBK launcher failed:", error);
        return { success: false, error: "Could not launch LBK Launcher" };
    }
}

let cachedLbkStatus: LbkStatus | null = null;

export function getCachedLbkStatus(): LbkStatus | null {
    return cachedLbkStatus;
}

export async function getLbkStatus(): Promise<LbkStatus> {
    try {
        const res = await call<[], LbkStatus>("get_lbk_status");
        cachedLbkStatus = res;
        return res;
    } catch (e) {
        log.warn("get_lbk_status failed:", e);
        const fallback: LbkStatus = {
            installed: false,
            db_found: false,
            db_path: null,
            launch_method: null,
            launcher_path: null,
        };
        return cachedLbkStatus ?? fallback;
    }
}

interface LbkLaunchSpec {
    success: boolean;
    method?: string;
    bin?: string;
    args?: string;
    base_args?: string;
    workdir?: string;
    deep_link?: string;
    controller_layout?: string;
    error?: string;
}

declare const SteamClient:
    | {
        Input?: {
            GetConfigForAppAndController?: (appId: number, index: number) => Promise<{ URL?: string; bSelected?: boolean } | null>;
            SetSelectedConfigForApp?: (appId: number, index: number, url: string, preview: boolean, selectionType: number) => Promise<void> | void;
        };
        Apps?: {
            AddShortcut?: (name: string, exe: string, startDir: string, launchOptions: string) => Promise<number>;
            SetShortcutName?: (appId: number, name: string) => void;
            SetShortcutExe?: (appId: number, exe: string) => void;
            SetShortcutStartDir?: (appId: number, startDir: string) => void;
            SetShortcutLaunchOptions?: (appId: number, launchOptions: string) => void;
            RegisterForAppDetails?: (appId: number, cb: (details: ShortcutDetails) => void) => { unregister?: () => void };
            RemoveShortcut?: (appId: number) => void;
            RunGame?: (gameId: string, args: string, eLaunchType: number, timeout: number) => Promise<void> | void;
            RaiseWindowForGame?: (gameId: string) => void;
        };
        GameSessions?: {
            RegisterForAppLifetimeNotifications?: (
                cb: (e: { unAppID: number; bRunning: boolean }) => void
            ) => { unregister?: () => void };
        };
    }
    | undefined;

interface SteamUIWindowInstanceLite {
    Navigate?: (path: string) => void;
    Navigator?: {
        App?: (appId: number) => void;
    };
    m_history?: {
        location?: {
            pathname?: string;
        };
    };
}

declare const SteamUIStore:
    | {
        RunningApps?: Array<{
            appid?: number;
        }>;
        WindowStore?: {
            GamepadUIMainWindowInstance?: SteamUIWindowInstanceLite;
            SteamUIWindows?: SteamUIWindowInstanceLite[];
        };
    }
    | undefined;

declare const appStore:
    | {
        allApps?: Array<{
            appid?: number;
            app_type?: number;
            display_name?: string;
            m_gameid?: string;
            gameid?: string;
            rt_last_time_played_or_installed?: number;
        }>;
        GetAppOverviewByAppID?: (appId: number) => {
            display_name?: string;
            m_gameid?: string;
            gameid?: string;
        } | null;
    }
    | undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface ShortcutDetails {
    strShortcutExe?: string;
    strShortcutStartDir?: string;
    strShortcutLaunchOptions?: string;
}

async function getShortcutDetails(appId: number): Promise<ShortcutDetails | null> {
    const register = SteamClient?.Apps?.RegisterForAppDetails;
    if (!register) return null;
    return new Promise((resolve) => {
        let subscription: { unregister?: () => void } | undefined;
        let done = false;
        const finish = (details: ShortcutDetails | null) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            subscription?.unregister?.();
            resolve(details);
        };
        const timer = setTimeout(() => finish(null), 2000);
        try {
            subscription = register.call(SteamClient?.Apps, appId, finish);
            if (done) subscription?.unregister?.();
        } catch {
            finish(null);
        }
    });
}

interface ResolvedShortcut {
    appId: number;
    gameId: string;
    details: ShortcutDetails;
}

const LBK_SHORTCUT_NAME = "LBK Launcher";

function stripOuterQuotes(value: string): string {
    return value.trim().replace(/^"|"$/g, "");
}

function isFlatpakShortcut(exe: string, args: string): boolean {
    return (
        exe === "/app/lbk-launcher/lbk-launcher" ||
        (exe.endsWith("/flatpak") && /(?:^|[\s"'])com\.lbk\.launcher(?=$|[\s"'])/.test(args))
    );
}

function isLinuxLbkShortcut(exe: string, args: string): boolean {
    if (!exe.startsWith("/")) return false;
    if (isFlatpakShortcut(exe, args)) return true;
    if ((exe === "/usr/bin/env" || /droiddeck-(?:appimage|game-gpu)/i.test(exe)) && /lbk/i.test(args)) return true;
    return /lbk/i.test(exe) && !exe.startsWith("/app/");
}

function isShortcutCompatibleWithSpec(details: ShortcutDetails, spec: LbkLaunchSpec): boolean {
    const exe = stripOuterQuotes(details.strShortcutExe || "");
    const args = details.strShortcutLaunchOptions || "";
    if (!exe || !exe.startsWith("/")) return false;

    if (spec.method === "flatpak") {
        return isFlatpakShortcut(exe, args);
    }

    if (spec.method === "droiddeck-dir" || spec.method === "droiddeck-appimage") {
        if (!spec.bin || exe !== spec.bin) return false;
        const cleanArgs = stripLbkDeepLinks(args);
        const cleanExpected = stripLbkDeepLinks(spec.base_args || "");
        return !cleanExpected || cleanArgs === cleanExpected;
    }

    if (spec.method === "appimage" || spec.method === "binary") {
        if (spec.bin && exe === spec.bin) return true;
        return /lbk/i.test(exe) && !exe.startsWith("/app/") && !exe.endsWith("/flatpak");
    }

    return false;
}

function stripLbkDeepLinks(args: string): string {
    return args
        .replace(/"lbk:\/\/[^"]*"/gi, "")
        .replace(/(?:^|\s)lbk:\/\/\S+/gi, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

function buildLaunchOptionsWithDeepLink(baseArgs: string, deepLink: string): string {
    if (!deepLink) return baseArgs;
    const quoted = `"${deepLink}"`;
    return baseArgs ? `${baseArgs} ${quoted}` : quoted;
}

function getLbkShortcutCandidates() {
    if (typeof appStore === "undefined" || !Array.isArray(appStore.allApps)) return [];
    return appStore.allApps
        .filter(
            (app) =>
                app.display_name === LBK_SHORTCUT_NAME &&
                typeof app.appid === "number" &&
                app.appid >= 0x80000000 &&
                (app.m_gameid || app.gameid)
        )
        .sort((a, b) => (b.rt_last_time_played_or_installed || 0) - (a.rt_last_time_played_or_installed || 0));
}

async function removeLinuxLbkShortcuts(mode: "flatpak" | "all-linux"): Promise<void> {
    const remove = SteamClient?.Apps?.RemoveShortcut;
    if (!remove) return;
    for (const app of getLbkShortcutCandidates()) {
        const details = await getShortcutDetails(app.appid!);
        if (!details) continue;
        const exe = stripOuterQuotes(details.strShortcutExe || "");
        const args = details.strShortcutLaunchOptions || "";
        if (!exe.startsWith("/")) continue;
        const shouldRemove = mode === "flatpak" ? isFlatpakShortcut(exe, args) : isLinuxLbkShortcut(exe, args);
        if (shouldRemove) {
            try {
                remove.call(SteamClient?.Apps, app.appid!);
                log.info("Removed LBK Steam shortcut:", { appId: app.appid, mode });
            } catch (e) {
                log.warn("Failed to remove LBK Steam shortcut:", e);
            }
        }
    }
}

async function createPermanentLbkShortcut(spec: LbkLaunchSpec): Promise<ResolvedShortcut | null> {
    if (
        typeof SteamClient === "undefined" ||
        !SteamClient.Apps?.AddShortcut ||
        !SteamClient.Apps?.SetShortcutName ||
        !SteamClient.Apps?.SetShortcutExe ||
        !SteamClient.Apps?.SetShortcutLaunchOptions ||
        !SteamClient.Apps?.SetShortcutStartDir ||
        typeof appStore === "undefined" ||
        !appStore.GetAppOverviewByAppID ||
        !spec.bin
    ) {
        return null;
    }

    const baseArgs = spec.base_args ?? (spec.method === "flatpak" ? "run com.lbk.launcher" : "");
    const workdir = spec.workdir || "/home/deck";
    const tempId = `lbk-launcher-${Date.now()}`;
    let steamAppId: number | null = null;

    try {
        steamAppId = await SteamClient.Apps.AddShortcut(tempId, tempId, "", "");
        let gameInfo: { display_name?: string; m_gameid?: string; gameid?: string } | null = null;
        const deadline = Date.now() + 2500;

        while (Date.now() < deadline) {
            await sleep(100);
            gameInfo = appStore.GetAppOverviewByAppID(steamAppId);
            if (!gameInfo) continue;
            if (gameInfo.display_name === LBK_SHORTCUT_NAME) break;

            SteamClient.Apps.SetShortcutLaunchOptions(steamAppId, baseArgs);
            SteamClient.Apps.SetShortcutExe(steamAppId, spec.bin);
            SteamClient.Apps.SetShortcutStartDir(steamAppId, workdir);
            SteamClient.Apps.SetShortcutName(steamAppId, LBK_SHORTCUT_NAME);
            await sleep(100);
        }

        const gameId = gameInfo?.m_gameid || gameInfo?.gameid;
        if (!gameInfo || gameInfo.display_name !== LBK_SHORTCUT_NAME || !gameId) {
            log.warn("Permanent LBK shortcut creation timed out, cleaning up:", steamAppId);
            SteamClient.Apps.RemoveShortcut?.(steamAppId);
            return null;
        }

        return {
            appId: steamAppId,
            gameId,
            details: {
                strShortcutExe: spec.bin,
                strShortcutStartDir: workdir,
                strShortcutLaunchOptions: baseArgs,
            },
        };
    } catch (e) {
        log.error("Failed to create permanent LBK Steam shortcut:", e);
        if (steamAppId !== null) {
            try {
                SteamClient.Apps?.RemoveShortcut?.(steamAppId);
            } catch {
                // ignore cleanup errors
            }
        }
        return null;
    }
}

async function ensureLbkSteamShortcut(
    spec: LbkLaunchSpec,
    skipStaleCleanup = false
): Promise<ResolvedShortcut | null> {
    if (!skipStaleCleanup) {
        let hasStaleLinux = false;
        for (const existing of getLbkShortcutCandidates()) {
            const details = await getShortcutDetails(existing.appid!);
            if (!details) continue;
            if (isShortcutCompatibleWithSpec(details, spec)) {
                return {
                    appId: existing.appid!,
                    gameId: (existing.m_gameid || existing.gameid)!,
                    details,
                };
            }
            const exe = stripOuterQuotes(details.strShortcutExe || "");
            const args = details.strShortcutLaunchOptions || "";
            if (isLinuxLbkShortcut(exe, args)) {
                hasStaleLinux = true;
            }
        }
        if (hasStaleLinux) {
            await removeLinuxLbkShortcuts("all-linux");
        }
    }
    return createPermanentLbkShortcut(spec);
}

async function ensureShortcutFromBackend(skipStaleCleanup = false): Promise<void> {
    try {
        const spec = await call<[string, string], LbkLaunchSpec>("get_lbk_launch_spec", "", "");
        if (spec?.success) {
            await ensureLbkSteamShortcut(spec, skipStaleCleanup);
        }
    } catch (e) {
        log.warn("Could not ensure LBK Steam shortcut after install:", e);
    }
}

function isShortcutRunning(appId: number): boolean {
    if (typeof SteamUIStore === "undefined" || !Array.isArray(SteamUIStore.RunningApps)) {
        return false;
    }
    return SteamUIStore.RunningApps.some((app) => app.appid === appId);
}

function getSteamMainWindow(): SteamUIWindowInstanceLite | undefined {
    if (typeof SteamUIStore === "undefined") return undefined;
    return (
        SteamUIStore.WindowStore?.GamepadUIMainWindowInstance ||
        SteamUIStore.WindowStore?.SteamUIWindows?.[0]
    );
}

function captureReturnRoute(returnAppId?: string): string | null {
    const currentPath = getSteamMainWindow()?.m_history?.location?.pathname || "";
    if (currentPath.startsWith("/steamweb") || currentPath.startsWith("/externalweb")) {
        return currentPath;
    }
    if (returnAppId && /^\d+$/.test(returnAppId)) {
        return `/library/app/${returnAppId}`;
    }
    if (currentPath.startsWith("/library/app/")) {
        return currentPath;
    }
    return null;
}

function navigateBackToSource(returnRoute: string | null, returnAppId?: string): void {
    const win = getSteamMainWindow();
    if (!win) return;
    try {
        if (returnRoute) {
            if (typeof win.Navigate === "function") {
                win.Navigate(returnRoute);
                return;
            }
        }
        if (returnAppId && /^\d+$/.test(returnAppId) && typeof win.Navigator?.App === "function") {
            win.Navigator.App(Number(returnAppId));
        }
    } catch (e) {
        log.warn("Failed to navigate back to source game page:", e);
    }
}

let shortcutLaunchPending: Promise<boolean> | null = null;

async function applyDroiddeckControllerLayout(spec: LbkLaunchSpec, appId: number): Promise<void> {
    if (!spec.controller_layout || typeof SteamClient === "undefined") return;
    const input = SteamClient.Input;
    const globals = globalThis as typeof globalThis & { ControllerStore?: { GetControllers?: () => Array<{ nControllerIndex?: number }> } };
    try {
        const controllers = globals.ControllerStore?.GetControllers?.();
        if (!input?.GetConfigForAppAndController || !input.SetSelectedConfigForApp || controllers?.length !== 1) return;
        const index = controllers[0].nControllerIndex;
        if (typeof index !== "number") return;
        const current = await input.GetConfigForAppAndController(appId, index);
        if (!current || (current.bSelected !== false && !current.URL?.startsWith("default://"))) return;
        await input.SetSelectedConfigForApp(appId, index, spec.controller_layout, false, 1);
        const selected = await input.GetConfigForAppAndController(appId, index);
        if (selected?.URL !== spec.controller_layout) log.warn("LBK controller layout selection was not confirmed by Steam");
    } catch (error) {
        log.warn("Could not apply LBK controller layout:", error);
    }
}

async function launchViaSteamShortcut(spec: LbkLaunchSpec, slug = "", team = "", returnAppId?: string): Promise<boolean> {
    const previous = shortcutLaunchPending;
    const current = (async () => {
        if (previous) await previous;
        return launchViaSteamShortcutOnce(spec, slug, team, returnAppId);
    })();
    shortcutLaunchPending = current;
    try {
        return await current;
    } finally {
        if (shortcutLaunchPending === current) shortcutLaunchPending = null;
    }
}

async function launchViaSteamShortcutOnce(
    spec: LbkLaunchSpec,
    slug: string,
    team: string,
    returnAppId?: string
): Promise<boolean> {
    if (typeof SteamClient === "undefined" || !SteamClient.Apps?.RunGame || typeof appStore === "undefined" || !Array.isArray(appStore.allApps)) {
        return false;
    }

    const target = await ensureLbkSteamShortcut(spec);
    if (!target) return false;

    const exe = stripOuterQuotes(target.details.strShortcutExe || "");
    const flatpakInternal = spec.method === "flatpak" && exe === "/app/lbk-launcher/lbk-launcher";

    if (isShortcutRunning(target.appId)) {
        if (slug && team) {
            const opened = await call<[string, string, string], OpenInLbkResult>(
                "open_in_lbk",
                slug,
                team,
                flatpakInternal ? (spec.bin || "") : exe
            );
            SteamClient.Apps.RaiseWindowForGame?.(target.gameId);
            return Boolean(opened?.success);
        }
        SteamClient.Apps.RaiseWindowForGame?.(target.gameId);
        return true;
    }

    const rawArgs = target.details.strShortcutLaunchOptions || "";
    const baseArgs = stripLbkDeepLinks(rawArgs);
    const hasDeepLink = Boolean(slug && team && spec.deep_link);
    const launchArgs = hasDeepLink ? buildLaunchOptionsWithDeepLink(baseArgs, spec.deep_link!) : baseArgs;

    let restored = launchArgs === baseArgs;
    let restoreTimer: ReturnType<typeof setTimeout> | undefined;
    const restoreBaseArgs = () => {
        if (restored) return;
        restored = true;
        if (restoreTimer !== undefined) {
            clearTimeout(restoreTimer);
            restoreTimer = undefined;
        }
        try {
            SteamClient.Apps?.SetShortcutLaunchOptions?.(target.appId, baseArgs);
        } catch (err) {
            log.warn("Failed to restore LBK shortcut launch options:", err);
        }
    };

    const returnRoute = captureReturnRoute(returnAppId);

    const sub = SteamClient.GameSessions?.RegisterForAppLifetimeNotifications?.((e) => {
        if (e.unAppID !== target.appId) return;
        if (e.bRunning) {
            restoreBaseArgs();
            void applyDroiddeckControllerLayout(spec, target.appId);
            return;
        }
        restoreBaseArgs();
        sub?.unregister?.();
        triggerLbkRefresh();
        if (returnRoute || returnAppId) {
            setTimeout(() => navigateBackToSource(returnRoute, returnAppId), 300);
        }
    });

    try {
        if (launchArgs !== rawArgs && SteamClient.Apps.SetShortcutLaunchOptions) {
            SteamClient.Apps.SetShortcutLaunchOptions(target.appId, launchArgs);
            await sleep(50);
        }
        await SteamClient.Apps.RunGame(target.gameId, "", -1, 100);
        await applyDroiddeckControllerLayout(spec, target.appId);
        if (!restored) {
            restoreTimer = setTimeout(restoreBaseArgs, 2500);
        }
        log.info("Launched LBK Launcher via Steam shortcut:", {
            appId: target.appId,
            gameId: target.gameId,
            deepLink: hasDeepLink ? spec.deep_link : "",
        });
        return true;
    } catch (e) {
        log.error("Steam shortcut launch for LBK failed:", e);
        restoreBaseArgs();
        sub?.unregister?.();
        return false;
    }
}

export async function openInLbk(slug: string, team: string, returnAppId?: string): Promise<OpenInLbkResult> {
    try {
        // 1. Prefer Steam Gamescope shortcut launch (visible fullscreen + gamepad focus in Gaming Mode)
        const spec = await call<[string, string], LbkLaunchSpec>("get_lbk_launch_spec", slug, team);
        if (spec?.success) {
            const launchedInSteam = await launchViaSteamShortcut(spec, slug, team, returnAppId);
            if (launchedInSteam) {
                return {
                    success: true,
                    method: `steam-shortcut:${spec.method}`,
                    deep_link: spec.deep_link,
                };
            }
        }
    } catch (e) {
        log.warn("Steam shortcut launch path failed, falling back to backend spawn:", e);
    }

    // 2. Fallback: direct detached launch (Desktop Mode / non-Gamescope)
    try {
        return await call<[string, string], OpenInLbkResult>("open_in_lbk", slug, team);
    } catch (e) {
        log.error("open_in_lbk failed:", e);
        return {
            success: false,
            error: e instanceof Error ? e.message : "Failed to launch LBK Launcher",
        };
    }
}

export function useLbkTranslations(
    appId: string | undefined,
    enabled: boolean = true
): { data: LbkTranslationsResult; loading: boolean } {
    const [data, setData] = useState<LbkTranslationsResult>(
        appId && enabled && lbkCache[appId] ? lbkCache[appId] : EMPTY_RESULT
    );
    const [loading, setLoading] = useState<boolean>(Boolean(appId && enabled && !lbkCache[appId]));
    const [dataAppId, setDataAppId] = useState(appId);

    useEffect(() => {
        let cancelled = false;
        setDataAppId(appId);

        if (!appId || !enabled) {
            setData(EMPTY_RESULT);
            setLoading(false);
            return undefined;
        }

        const fetchLatest = (showSpinner: boolean) => {
            if (showSpinner) setLoading(true);
            let timer: ReturnType<typeof setTimeout>;
            Promise.race([
                call<[string], LbkTranslationsResult>("get_lbk_translations", appId),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("LBK request timed out")), 5000); }),
            ])
                .then(async (result) => {
                    if (cancelled) return;
                    const normalized: LbkTranslationsResult = result && Array.isArray(result.translations)
                        ? result
                        : EMPTY_RESULT;
                    try {
                        const needsWsCheck = normalized.translations.some(t => t.workshop_id && !t.installed);
                        const appsApi = (SteamClient as any)?.Apps;
                        if (needsWsCheck && typeof appsApi?.GetDownloadedWorkshopItems === "function") {
                            const items = await Promise.race([
                                appsApi.GetDownloadedWorkshopItems(Number(appId)),
                                new Promise<null>((res) => setTimeout(() => res(null), 1000)),
                            ]);
                            if (!cancelled && Array.isArray(items) && items.length > 0) {
                                const downloadedIds = new Set(items.map((i: any) => String(i?.publishedfileid ?? "")));
                                normalized.translations = normalized.translations.map(t =>
                                    t.workshop_id && downloadedIds.has(String(t.workshop_id)) ? { ...t, installed: true } : t
                                );
                                normalized.installed_any = normalized.translations.some(t => t.installed);
                            }
                        }
                    } catch {
                        // ignore optional live workshop query failure
                    }
                    if (cancelled) return;
                    lbkCache[appId] = normalized;
                    setData(normalized);
                })
                .catch((e) => {
                    log.warn(`get_lbk_translations failed for ${appId}:`, e);
                    if (!cancelled && showSpinner) setData(EMPTY_RESULT);
                })
                .finally(() => {
                    clearTimeout(timer);
                    if (!cancelled) setLoading(false);
                });
        };

        ensureWorkshopRefreshSubscribed();

        // Stale-while-revalidate: show cached data immediately, refresh from local SQLite in background
        if (lbkCache[appId]) {
            setData(lbkCache[appId]);
            setLoading(false);
            fetchLatest(false);
        } else {
            setData(EMPTY_RESULT);
            fetchLatest(true);
        }

        const sub = lbkRefresh$.subscribe(() => {
            fetchLatest(false);
        });

        return () => {
            cancelled = true;
            sub.unsubscribe();
        };
    }, [appId, enabled]);

    if (!enabled || !appId) return { data: EMPTY_RESULT, loading: false };
    if (dataAppId !== appId) return { data: lbkCache[appId] ?? EMPTY_RESULT, loading: !lbkCache[appId] };
    return { data, loading };
}
