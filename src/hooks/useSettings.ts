// decky-lang-badge/src/hooks/useSettings.ts
import { call } from "@decky/api";
import { useEffect, useState } from "react";
import { BehaviorSubject } from "rxjs";
import { logger } from "../logger";
import { TargetLanguageSetting } from "../languages";

const log = logger.component("useSettings");

export async function callBackend<T>(method: string, ...args: unknown[]): Promise<T> {
    log.info(`callBackend: ${method}`, args);
    try {
        const result = await call(method, ...args);
        return result as T;
    } catch (error) {
        log.error(`callBackend error: ${method}`, error);
        throw error;
    }
}

export type ThumbnailPosition = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export type Settings = {
    targetLanguage: TargetLanguageSetting;
    badgeType: "full" | "default";
    badgePosition: "top-left" | "top-right";
    offsetX: number;
    offsetY: number;
    showOnStore: boolean;
    storeOffsetX: number;
    storeOffsetY: number;
    enableLbkIntegration: boolean;
    showOnThumbnails: boolean;
    thumbnailPosition: ThumbnailPosition;
};

const DEFAULT_SETTINGS: Settings = {
    targetLanguage: "auto",
    badgeType: "full",
    badgePosition: "top-left",
    offsetX: 20,
    offsetY: 90,
    showOnStore: true,
    storeOffsetX: 0,
    storeOffsetY: 20,
    enableLbkIntegration: true,
    showOnThumbnails: true,
    thumbnailPosition: "top-right",
};

const SettingsContext = new BehaviorSubject<Settings>(DEFAULT_SETTINGS);
const LoadingContext = new BehaviorSubject<boolean>(true);

const SETTINGS_SYNC_EVENT = "__ukrBadgeSettingsUpdated";
const SETTINGS_INSTANCE_ID = Math.random().toString(36).slice(2);

/**
 * Syncs SettingsContext when another hot-reloaded Settings UI closure saves changes.
 */
export function startSettingsSync(): () => void {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
        return () => {};
    }
    const handler = (evt: Event) => {
        const detail = (evt as CustomEvent<{ sourceId?: string; settings?: Partial<Settings> }>)?.detail;
        if (!detail || detail.sourceId === SETTINGS_INSTANCE_ID || !detail.settings) return;
        SettingsContext.next({ ...DEFAULT_SETTINGS, ...detail.settings });
    };
    window.addEventListener(SETTINGS_SYNC_EVENT, handler);
    return () => window.removeEventListener(SETTINGS_SYNC_EVENT, handler);
}

async function updateSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    const oldSettings = SettingsContext.value;
    const newSettings = { ...oldSettings, [key]: value };
    SettingsContext.next(newSettings);
    try {
        if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
            window.dispatchEvent(
                new CustomEvent(SETTINGS_SYNC_EVENT, {
                    detail: { sourceId: SETTINGS_INSTANCE_ID, settings: newSettings },
                })
            );
        }
    } catch {
        // ignore
    }

    try {
        await Promise.race([
            call("set_settings", key, value),
            new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 2000))
        ]);
    } catch (error) {
        log.error("Failed to save setting:", error);
    }
}

export function loadSettings() {
    if (!LoadingContext.value && SettingsContext.value !== DEFAULT_SETTINGS) return;

    LoadingContext.next(true);
    log.info("Loading settings via call...");

    // Retry function with backoff
    const tryLoad = async (attempt: number, maxAttempts: number): Promise<Settings> => {
        const timeout = 3000 + (attempt * 2000); // 3s, 5s, 7s...
        log.info(`Settings load attempt ${attempt + 1}/${maxAttempts} (timeout: ${timeout}ms)`);

        try {
            const result = await Promise.race([
                call<[], Settings>("get_settings"),
                new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout")), timeout))
            ]);
            return result;
        } catch (error) {
            if (attempt < maxAttempts - 1) {
                log.warn(`Attempt ${attempt + 1} failed, retrying...`, error);
                return tryLoad(attempt + 1, maxAttempts);
            }
            throw error;
        }
    };

    tryLoad(0, 3)
        .then((settings) => {
            log.info("Settings received:", settings);
            if (settings && typeof settings === "object") {
                SettingsContext.next({ ...DEFAULT_SETTINGS, ...settings });
            } else {
                SettingsContext.next(DEFAULT_SETTINGS);
            }
        })
        .catch((error) => {
            log.error("Settings load failed after all attempts, using defaults:", error);
            SettingsContext.next(DEFAULT_SETTINGS);
        })
        .finally(() => {
            LoadingContext.next(false);
        });
}

export function useSettings() {
    const [settings, setSettings] = useState(SettingsContext.value);
    const [loading, setLoading] = useState(LoadingContext.value);

    useEffect(() => {
        const sSub = SettingsContext.subscribe(setSettings);
        const lSub = LoadingContext.subscribe(setLoading);
        return () => { sSub.unsubscribe(); lSub.unsubscribe(); };
    }, []);

    return {
        settings, loading,
        setTargetLanguage: (v: Settings["targetLanguage"]) => updateSetting("targetLanguage", v),
        setBadgeType: (v: Settings["badgeType"]) => updateSetting("badgeType", v),
        setBadgePosition: (v: Settings["badgePosition"]) => updateSetting("badgePosition", v),
        setOffsetX: (v: Settings["offsetX"]) => updateSetting("offsetX", v),
        setOffsetY: (v: Settings["offsetY"]) => updateSetting("offsetY", v),
        setShowOnStore: (v: Settings["showOnStore"]) => updateSetting("showOnStore", v),
        setStoreOffsetX: (v: Settings["storeOffsetX"]) => updateSetting("storeOffsetX", v),
        setStoreOffsetY: (v: Settings["storeOffsetY"]) => updateSetting("storeOffsetY", v),
        setEnableLbkIntegration: (v: Settings["enableLbkIntegration"]) => updateSetting("enableLbkIntegration", v),
        setShowOnThumbnails: (v: Settings["showOnThumbnails"]) => updateSetting("showOnThumbnails", v),
        setThumbnailPosition: (v: Settings["thumbnailPosition"]) => updateSetting("thumbnailPosition", v),
    };
}

export { SettingsContext };
