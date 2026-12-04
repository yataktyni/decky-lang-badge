interface TileConfig {
    flag: string;
    languages: string[];
    position: string;
    catalog: Record<string, { installed: boolean; has_update: boolean }>;
    cached: Record<string, "OFFICIAL" | "COMMUNITY" | "NONE">;
    labels: { official: string; community: string; installed: string };
}

// This function is serialized into the Steam Store's separate browser context.
export function installStoreTiles(config: TileConfig): void {
    const page = window as any;
    page.__localizationTilesCleanup?.();
    const badgeClass = "decky-localization-tile-badge";
    const attached = new Map<HTMLElement, string>();
    const visibleCards = new Set<HTMLElement>();
    const results = new Map<string, boolean>();
    const pending = new Set<string>();
    const queue: string[] = [];
    const controllers = new Set<AbortController>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let scanTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let running = 0;
    let pausedUntil = 0;

    const isIgnoredImg = (img: HTMLImageElement): boolean => {
        if (img.getAttribute("role") === "presentation") return true;
        if (img.classList?.contains("curator_capsule_avatar")) return true;
        if (img.closest?.(".avatar, .curator_capsule_link, .main_reason_topseller")) return true;
        const src = img.getAttribute("src") || "";
        return /blank\.gif|rank_icon|\/avatars\//i.test(src);
    };

    const getCoverImage = (root: Element | null | undefined): HTMLImageElement | null => {
        if (!root) return null;
        const explicit = root.querySelector?.(".match_img img, .search_capsule img, img.tab_row_capsule, img.sale_capsule_image") as HTMLImageElement | null;
        if (explicit && !isIgnoredImg(explicit)) return explicit;
        const imgs = Array.from(root.querySelectorAll?.("img") || []) as HTMLImageElement[];
        let best: HTMLImageElement | null = null;
        let bestArea = -1;
        for (const img of imgs) {
            if (isIgnoredImg(img)) continue;
            const r = img.getBoundingClientRect?.();
            const area = r ? r.width * r.height : 0;
            if (!best || area > bestArea) {
                best = img;
                bestArea = area;
            }
        }
        return best;
    };

    const getBadgeTarget = (tile: HTMLElement): HTMLElement => {
        if (tile.matches?.("a.match")) {
            return (tile.querySelector?.(".match_img") as HTMLElement) || tile;
        }
        if (tile.matches?.("a.search_result_row")) {
            return (tile.querySelector?.(".search_capsule") as HTMLElement) || tile;
        }
        const capsule = tile.querySelector?.(".tab_item_header.capsule_image_ctn, .tab_item_header .capsule_image_ctn, .capsule_image_ctn") as HTMLElement | null;
        if (capsule) return capsule;
        const cover = getCoverImage(tile);
        if (cover?.parentElement && cover.parentElement !== tile && tile.contains(cover.parentElement)) {
            return cover.parentElement;
        }
        return tile;
    };

    const ensureRelative = (el: HTMLElement) => {
        if (getComputedStyle(el).position === "static") {
            el.dataset.localizationOriginalPosition = el.style.position;
            el.style.position = "relative";
        }
    };

    const apply = (tile: HTMLElement, appId: string) => {
        if (!tile.isConnected || attached.get(tile) !== appId) return;
        const target = getBadgeTarget(tile);
        target.querySelector(`:scope > .${badgeClass}`)?.remove();
        tile.querySelector(`.${badgeClass}`)?.remove();
        const entry = config.catalog[appId];
        const official = results.get(appId) ?? (config.cached[appId] === "OFFICIAL");
        const text = entry?.installed ? `${config.flag} ${entry.has_update ? "⬆" : "✓"}`
            : official ? config.flag : entry ? `${config.flag} LBK` : config.cached[appId] === "COMMUNITY" ? config.flag : "";
        if (!text) return;

        const coverImg = getCoverImage(target) || getCoverImage(tile);
        const targetRect = target.getBoundingClientRect();
        const imgRect = coverImg?.getBoundingClientRect();
        const hasBgCapsule = target.hasAttribute?.("data-background-image2x-url") || target.hasAttribute?.("data-background-image-url");
        if (!hasBgCapsule && coverImg && imgRect && imgRect.width > 0 && (imgRect.width < 32 || imgRect.height < 16)) {
            if (!coverImg.dataset.localizationLoadHooked) {
                coverImg.dataset.localizationLoadHooked = "1";
                coverImg.addEventListener("load", () => {
                    delete coverImg.dataset.localizationLoadHooked;
                    if (!disposed) apply(tile, appId);
                }, { once: true });
            }
            return;
        }

        let insetTop = 0;
        let insetRight = 0;
        let insetBottom = 0;
        let insetLeft = 0;
        if (coverImg && targetRect.width >= 32 && targetRect.height >= 20 && imgRect && imgRect.width >= 32 && imgRect.height >= 20) {
            const top = Math.max(0, Math.round(imgRect.top - targetRect.top));
            const right = Math.max(0, Math.round(targetRect.right - imgRect.right));
            const bottom = Math.max(0, Math.round(targetRect.bottom - imgRect.bottom));
            const left = Math.max(0, Math.round(imgRect.left - targetRect.left));
            if (top + bottom < targetRect.height - 16 && left + right < targetRect.width - 24) {
                insetTop = top;
                insetRight = right;
                insetBottom = bottom;
                insetLeft = left;
            }
        }

        ensureRelative(target);
        const badge = document.createElement("span");
        badge.className = badgeClass;
        badge.textContent = text;
        badge.setAttribute("aria-label", entry?.installed ? config.labels.installed : official ? config.labels.official : config.labels.community);
        badge.title = badge.getAttribute("aria-label") || "";
        const [vertical, horizontal] = (config.position || "bottom-right").split("-");
        const isCompact = (target.matches?.(".match_img, .search_capsule, .tab_item_header") ?? false) || (!!imgRect && imgRect.height > 0 && imgRect.height < 76);
        const pad = isCompact ? "1px 4px" : "2px 6px";
        const edge = isCompact ? 3 : 6;
        const vertCss = vertical === "bottom" ? `bottom:${edge + insetBottom}px` : `top:${edge + insetTop}px`;
        const horizCss = horizontal === "left" ? `left:${edge + insetLeft}px` : `right:${edge + insetRight}px`;
        badge.style.cssText = `position:absolute;${vertCss};${horizCss};z-index:10;pointer-events:none;border-radius:6px;padding:${pad};font-size:${isCompact ? "10px" : "11px"};font-weight:bold;background:${entry?.installed ? "#10b981" : official ? "#28a745" : "#ffc107"};color:${!official && !entry?.installed ? "#000" : "#fff"}`;
        target.appendChild(badge);
    };

    const processQueue = () => {
        timer = undefined;
        if (disposed) return;
        if (Date.now() < pausedUntil) {
            timer = setTimeout(processQueue, pausedUntil - Date.now());
            return;
        }
        while (running < 4 && queue.length) {
            const appId = queue.shift()!;
            const stillVisible = Array.from(visibleCards).some((tile) => tile.isConnected && attached.get(tile) === appId);
            if (!stillVisible) {
                pending.delete(appId);
                continue;
            }
            running++;
            const controller = new AbortController();
            controllers.add(controller);
            const requestTimer = setTimeout(() => controller.abort(), 10000);
            (async () => {
                let resolved = false;
                try {
                    const response = await fetch(`/api/appdetails?appids=${appId}&l=en&filters=basic`, { signal: controller.signal });
                    if (disposed) return;
                    if (response.status === 429) {
                        pausedUntil = Date.now() + 60000;
                        queue.unshift(appId);
                        return;
                    }
                    if (response.ok) {
                        const data = await response.json();
                        if (data[appId]?.success && typeof data[appId].data?.supported_languages === "string") {
                            const languages = data[appId].data.supported_languages.toLowerCase()
                                .replace(/<br\s*\/?\s*>/g, ",")
                                .replace(/<[^>]*>/g, "")
                                .split(",").map((value: string) => value.replace(/\*/g, "").trim());
                            results.set(appId, config.languages.some((language) => languages.includes(language)));
                            resolved = true;
                        }
                    }
                } catch {
                    // A failed request preserves retryability on a later scroll/visit.
                } finally {
                    clearTimeout(requestTimer);
                    controllers.delete(controller);
                    running--;
                    if (resolved || pausedUntil <= Date.now()) {
                        pending.delete(appId);
                    }
                    if (!disposed) {
                        attached.forEach((id, tile) => { if (id === appId) apply(tile, id); });
                        if (queue.length && !timer) {
                            timer = setTimeout(processQueue, 150);
                        }
                    }
                }
            })();
        }
    };

    const visible = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            const tile = entry.target as HTMLElement;
            if (!entry.isIntersecting) {
                visibleCards.delete(tile);
                continue;
            }
            visibleCards.add(tile);
            const appId = attached.get(tile);
            if (!appId) continue;
            apply(tile, appId);
            if (!results.has(appId) && !pending.has(appId) && !config.catalog[appId]?.installed && !config.cached[appId]) {
                pending.add(appId);
                queue.push(appId);
                if (!timer && running < 4) processQueue();
            }
        }
    });

    const restore = (tile: HTMLElement) => {
        visible.unobserve(tile);
        visibleCards.delete(tile);
        const target = getBadgeTarget(tile);
        target.querySelector(`:scope > .${badgeClass}`)?.remove();
        tile.querySelector(`.${badgeClass}`)?.remove();
        [tile, target].forEach((el) => {
            if (el.dataset.localizationOriginalPosition !== undefined) {
                el.style.position = el.dataset.localizationOriginalPosition;
                delete el.dataset.localizationOriginalPosition;
            }
        });
    };

    const extractAppId = (tile: HTMLElement): string | undefined => {
        const href = tile.getAttribute("href");
        if (href) {
            try {
                const url = new URL(href, location.href);
                if (url.hostname === "store.steampowered.com") {
                    const m = url.pathname.match(/^\/app\/(\d+)(?:\/|$)/);
                    if (m?.[1]) return m[1];
                }
            } catch {
                // fall back to attribute
            }
        }
        const dsId = tile.getAttribute("data-ds-appid")?.trim();
        if (dsId && /^\d+$/.test(dsId)) return dsId;
        return undefined;
    };

    const scan = () => {
        if (disposed) return;
        for (const [tile, id] of attached) {
            if (!tile.isConnected || extractAppId(tile) !== id) {
                attached.delete(tile);
                restore(tile);
            } else if (visibleCards.has(tile) && !tile.querySelector(`.${badgeClass}`)) {
                apply(tile, id);
            }
        }
        document.querySelectorAll<HTMLElement>('a[href*="/app/"], a[data-ds-appid]').forEach((tile) => {
            if (attached.has(tile)) return;
            if (!getCoverImage(tile) && !tile.querySelector("[data-background-image2x-url]")) return;
            const appId = extractAppId(tile);
            if (!appId) return;
            const rect = tile.getBoundingClientRect();
            if ((rect.width > 0 && rect.width < 70) || (rect.height > 0 && rect.height < 28)) return;
            attached.set(tile, appId);
            visible.observe(tile);
        });
    };
    const observer = new MutationObserver((mutations) => {
        if (mutations.some((mutation) => {
            if (mutation.type === "attributes") {
                const target = mutation.target as Element;
                return !target.classList?.contains(badgeClass);
            }
            return Array.from(mutation.addedNodes).some((node) =>
                node.nodeType === 1 && !(node as Element).classList.contains(badgeClass));
        })) {
            if (scanTimer) clearTimeout(scanTimer);
            scanTimer = setTimeout(scan, 120);
        }
    });
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["href", "src", "style", "class", "data-ds-appid"],
    });
    scan();
    page.__localizationTilesCleanup = () => {
        disposed = true;
        controllers.forEach((c) => c.abort());
        controllers.clear();
        if (timer) clearTimeout(timer);
        if (scanTimer) clearTimeout(scanTimer);
        observer.disconnect();
        visible.disconnect();
        attached.forEach((_id, tile) => restore(tile));
        delete page.__localizationTilesCleanup;
    };
}
