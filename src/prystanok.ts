import { fetchNoCors } from "@decky/api";
import { fetchWithTimeout } from "./utils";

export interface PrystanokGame {
    kuliUrl: string | null;
    kuliStatus: "OFFICIAL" | "COMMUNITY";
    lbkUrl: string | null;
    lbkDetails: string;
}

const cache = new Map<string, { time: number; game: PrystanokGame }>();
let retryAfter = 0;
const pending = new Map<string, Promise<PrystanokGame | null>>();

function validUrl(value: unknown, hostname: string): string | null {
    if (typeof value !== "string") return null;
    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname === hostname && !url.username && !url.password ? url.href : null;
    } catch { return null; }
}

export async function getPrystanokGame(appId: string): Promise<PrystanokGame | null> {
    if (!/^\d{1,10}$/.test(appId) || Number(appId) > 4294967295) return null;
    const hit = cache.get(appId);
    if (hit && Date.now() - hit.time < 600000) return hit.game;
    if (Date.now() < retryAfter) return null;
    if (pending.has(appId)) return pending.get(appId)!;
    const request = (async () => {
        try {
            const response = await fetchWithTimeout(fetchNoCors(`https://prystanok.com.ua/api/games/steam?appids=${appId}`), 8000);
            if (response.status === 429) retryAfter = Date.now() + 60000;
            if (!response.ok) return null;
            const data = (await response.json())?.[appId];
            if (!data || typeof data !== "object") return null;
            const kuliFlags = String(data.KuliGame?.Localization || "").split(/\s*,\s*/);
            const lbkFlags = String(data.LbkLauncherGame?.Localization || "").split(/\s*,\s*/);
            const descriptor = String(data.LbkLauncherGame?.Descriptor || "").split(/\s*,\s*/);
            const usable = (flags: string[]) => flags.includes("Text") || flags.includes("Audio");
            const game = {
                kuliStatus: kuliFlags.includes("Unofficial") || kuliFlags.includes("SemiOfficial") ? "COMMUNITY" as const : "OFFICIAL" as const,
                kuliUrl: usable(kuliFlags) ? validUrl(data.KuliGame?.Url, "kuli.com.ua") : null,
                lbkUrl: usable(lbkFlags) && !descriptor.includes("Planned") ? validUrl(data.LbkLauncherGame?.Url, "lbklauncher.com") : null,
                lbkDetails: [data.LbkLauncherGame?.Descriptor, data.LbkLauncherGame?.Localization].filter((v): v is string => typeof v === "string").join(" | "),
            };
            cache.set(appId, { time: Date.now(), game });
            if (cache.size > 500) cache.delete(cache.keys().next().value!);
            return game;
        } catch { return null; }
    })();
    pending.set(appId, request);
    try { return await request; } finally { pending.delete(appId); }
}
