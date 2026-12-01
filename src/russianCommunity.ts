import { fetchNoCors } from "@decky/api";
import { fetchWithTimeout } from "./utils";

const TTL_MS = 6 * 60 * 60 * 1000;

// The alphabetical index and translation table follow Ultimate Steam Enhancer (MIT, 0wn3dg0d).
const ZOG_ORIGIN = "https://www.zoneofgames.ru";
const indexCache = new Map<string, { html: string; time: number }>();

export function trophyIndexPages(name: string): string[] {
    const words = name.trim().toLowerCase().split(/\s+/);
    if (!words[0]) return [];
    const cyrillic = /[а-яё]/i.test(name);
    const alphabet = cyrillic ? "абвгдежзиклмнопрстуфхцчшщэюя" : "abcdefghijklmnopqrstuvwxyz";
    const first = words[0][0].replace("ё", "е").replace("й", "и");
    const letters = !cyrillic && ["the", "a", "an"].includes(words[0]) && words[1] ? [first, words[1][0]] : [first];
    return [...new Set(letters.map((letter) => {
        const index = alphabet.indexOf(letter);
        return `${ZOG_ORIGIN}/games/${cyrillic ? "rus" : "eng"}/${Math.max(index + 1, 0)}/`;
    }))];
}

export function trophyExactMatches(html: string, name: string): string[] {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
    const paths = new Set<string>();
    for (const link of doc.querySelectorAll<HTMLAnchorElement>("td.gameinfoblock a")) {
        const path = link.getAttribute("href") || "";
        const raw = link.textContent?.trim() || "";
        const title = raw.replace(/^(.*),\s+(The|An|A)$/i, "$2 $1");
        if (/^\/games\/[a-z0-9_\/-]+$/i.test(path) && normalize(title) === normalize(name)) paths.add(path);
    }
    return [...paths];
}

export function trophyHasTranslations(html: string): boolean {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const label = [...doc.querySelectorAll("b")].find((item) => item.textContent?.trim() === "Переводы:");
    return Boolean(label?.closest("table")?.querySelector('tr a[href^="/"]'));
}

export async function findTrophyTranslation(name: string): Promise<string | null> {
    const pages = trophyIndexPages(name);
    const matches = new Set<string>();
    for (const url of pages) {
        let html = indexCache.get(url)?.html;
        if (!html || Date.now() - (indexCache.get(url)?.time || 0) > TTL_MS) {
            const response = await fetchWithTimeout(fetchNoCors(url), 10000);
            if (!response.ok) throw new Error("Translation index unavailable");
            html = await response.text();
            indexCache.set(url, { html, time: Date.now() });
        }
        for (const match of trophyExactMatches(html, name)) matches.add(match);
    }
    // shortcut: ambiguous names need user selection, add a picker before accepting them.
    if (matches.size > 1) throw new Error("Ambiguous translation matches");
    if (!matches.size) return null;
    const url = ZOG_ORIGIN + [...matches][0];
    const response = await fetchWithTimeout(fetchNoCors(url), 10000);
    if (!response.ok) throw new Error("Translation page unavailable");
    return trophyHasTranslations(await response.text()) ? url : null;
}
