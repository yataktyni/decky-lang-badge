// decky-lang-badge/src/components/Badge.tsx
import React, { useEffect, useState, useRef } from "react";
import { FaCheckCircle, FaInfoCircle, FaTimesCircle } from "react-icons/fa";
import {
    Button,
    DialogButton,
    DialogButtonProps,
    Focusable,
    showModal,
    appDetailsClasses,
    appDetailsHeaderClasses,
} from "@decky/ui";

type AccessibleButtonProps = DialogButtonProps &
    Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, keyof DialogButtonProps>;
const NativeButton = ((typeof Button !== "undefined" && Button) ||
    (typeof DialogButton !== "undefined" && DialogButton)) as
    | React.ComponentType<AccessibleButtonProps>
    | false;

function findTopCapsuleParent(el: HTMLDivElement | null): HTMLElement | null {
    const headerClass = appDetailsClasses?.Header;
    const topCapsuleClass = appDetailsHeaderClasses?.TopCapsule;
    if (!el || !headerClass || !topCapsuleClass) return null;

    const children = el.parentElement?.children;
    if (!children) return null;

    let headerContainer: Element | null = null;
    for (const child of Array.from(children)) {
        if (typeof child.className === "string" && child.className.includes(headerClass)) {
            headerContainer = child;
            break;
        }
    }
    if (!headerContainer) return null;

    for (const child of Array.from(headerContainer.children)) {
        if (typeof child.className === "string" && child.className.includes(topCapsuleClass)) {
            return child as HTMLElement;
        }
    }
    return null;
}

import { useAppId } from "../hooks/useAppId";
import { useSettings } from "../hooks/useSettings";
import { useBadgeStatus, BadgeStatus } from "../hooks/useBadgeStatus";
import { useLbkTranslations } from "../hooks/useLbkTranslations";
import { resolveTargetLanguage } from "../languages";
import { LbkModal } from "./LbkModal";
import { t, resolveUiLanguage } from "../translations";
import { openInSteamBrowser } from "../utils";
import { getPrystanokGame, PrystanokGame } from "../prystanok";

const BADGE_CONFIG = {
    OFFICIAL: { icon: FaCheckCircle, color: "#28a745", shadow: "rgba(40, 167, 69, 0.4)" },
    INSTALLED: { icon: FaCheckCircle, color: "#10b981", shadow: "rgba(16, 185, 129, 0.45)" },
    COMMUNITY: { icon: FaInfoCircle, color: "#ffc107", shadow: "rgba(255, 193, 7, 0.4)" },
    NONE: { icon: FaTimesCircle, color: "#dc3545", shadow: "rgba(220, 53, 69, 0.4)" },
} as const;

type DisplayBadgeStatus = BadgeStatus | "INSTALLED";

interface BadgeProps {
    pAppId?: string;
    pAppName?: string;
}

const Badge: React.FC<BadgeProps> = ({ pAppId, pAppName }) => {
    const { settings, loading: settingsLoading } = useSettings();
    const { appId: hAppId, appName: hAppName, isLoading: hLoading } = useAppId();

    const appId = pAppId || hAppId;
    const appName = pAppName || hAppName || "";

    const targetLang = resolveTargetLanguage(settings.targetLanguage);
    const { status, url: kuliUrl, loading: statusLoading } = useBadgeStatus(appId, appName, targetLang);
    const lbkEnabled = Boolean(targetLang.hasUkrainianCommunity && settings.enableLbkIntegration !== false);
    const { data: lbkData, loading: lbkLoading } = useLbkTranslations(appId, lbkEnabled);
    const { badgeType } = settings;
    const lang = resolveUiLanguage(settings.targetLanguage, targetLang);

    const [remoteState, setRemoteState] = useState<{ appId: string; game: PrystanokGame } | null>(null);
    const remote = remoteState?.appId === appId ? remoteState.game : null;
    useEffect(() => {
        let active = true;
        setRemoteState(null);
        if (appId && lbkEnabled) void getPrystanokGame(appId).then(result => { if (active && result) setRemoteState({ appId, game: result }); });
        return () => { active = false; };
    }, [appId, lbkEnabled]);

    const [isFocused, setIsFocused] = useState(false);
    const [show, setShow] = useState(true);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (typeof MutationObserver !== "function") return undefined;
        let mutationObserver: MutationObserver | null = null;
        let retryTimeout: ReturnType<typeof setTimeout> | null = null;

        const setupObservers = () => {
            const topCapsule = findTopCapsuleParent(ref.current);
            if (!topCapsule) {
                retryTimeout = setTimeout(setupObservers, 100);
                return;
            }
            mutationObserver = new MutationObserver((entries) => {
                for (const entry of entries) {
                    if (entry.type !== "attributes" || entry.attributeName !== "class") {
                        continue;
                    }
                    const className = (entry.target as HTMLElement).className;
                    if (typeof className !== "string") continue;
                    const fullscreenMode =
                        (appDetailsHeaderClasses?.FullscreenEnterStart && className.includes(appDetailsHeaderClasses.FullscreenEnterStart)) ||
                        (appDetailsHeaderClasses?.FullscreenEnterActive && className.includes(appDetailsHeaderClasses.FullscreenEnterActive)) ||
                        (appDetailsHeaderClasses?.FullscreenEnterDone && className.includes(appDetailsHeaderClasses.FullscreenEnterDone)) ||
                        (appDetailsHeaderClasses?.FullscreenExitStart && className.includes(appDetailsHeaderClasses.FullscreenExitStart)) ||
                        (appDetailsHeaderClasses?.FullscreenExitActive && className.includes(appDetailsHeaderClasses.FullscreenExitActive));
                    const fullscreenAborted = Boolean(
                        appDetailsHeaderClasses?.FullscreenExitDone && className.includes(appDetailsHeaderClasses.FullscreenExitDone)
                    );
                    setShow(!fullscreenMode || fullscreenAborted);
                }
            });
            mutationObserver.observe(topCapsule, { attributes: true, attributeFilter: ["class"] });
        };

        const initTimer = setTimeout(setupObservers, 0);
        return () => {
            clearTimeout(initTimer);
            if (retryTimeout) clearTimeout(retryTimeout);
            mutationObserver?.disconnect();
        };
    }, []);

    const resolvedStatus = status || (lbkEnabled && remote?.lbkUrl ? "COMMUNITY" : null);
    const isReady = !(hLoading || statusLoading || settingsLoading || (lbkEnabled && lbkLoading) || !resolvedStatus);
    if (!show || !isReady) {
        return <div ref={ref} className="ukr-badge-container" style={{ display: "none" }} />;
    }

    const hasLbkTranslations = lbkEnabled && lbkData.translations.length > 0;
    const remoteLbkUrl = lbkEnabled ? remote?.lbkUrl : null;
    const hasLbk = hasLbkTranslations || Boolean(remoteLbkUrl);
    const isLbkInstalled = hasLbkTranslations && lbkData.installed_any;
    const hasLbkVoice = hasLbkTranslations && lbkData.translations.some((tr) => tr.has_voice);
    const lbkPillLabel = [
        lbkData.has_update_any ? "⬆" : isLbkInstalled && status === "OFFICIAL" ? "✓" : "",
        hasLbkVoice ? "🎙" : "",
        "LBK",
    ]
        .filter(Boolean)
        .join(" ");
    const effectiveStatus: DisplayBadgeStatus =
        isLbkInstalled && status !== "OFFICIAL"
            ? "INSTALLED"
            : status === "NONE" && hasLbk
                ? "COMMUNITY"
                : resolvedStatus || "NONE";

    const config = BADGE_CONFIG[effectiveStatus] || BADGE_CONFIG.NONE;
    const labelKey = effectiveStatus === "INSTALLED" ? "lbk_installed" : effectiveStatus.toLowerCase();
    const label = badgeType === "full" ? t(labelKey, lang) : "";
    const isClickable = !!kuliUrl || hasLbk;
    const clickUrl = remoteLbkUrl || kuliUrl || "";
    const accessibleLabel = `${targetLang.nativeName}: ${t(labelKey, lang)}${hasLbk ? ` (${lbkPillLabel})` : ""}${remoteLbkUrl && !hasLbkTranslations && remote?.lbkDetails ? ` | LBK: ${remote.lbkDetails}` : ""}`;

    const style: React.CSSProperties = {
        position: "absolute",
        zIndex: 4,
        pointerEvents: "auto",
        transition: "all 0.3s ease",
    };

    const base = settings.badgePosition === "top-left" ? { top: "0px", left: "0px" } : { top: "0px", right: "0px" };
    style.top = `calc(0px + ${settings.offsetY}px)`;
    if (base.left) style.left = `calc(0px + ${settings.offsetX}px)`;
    if (base.right) style.right = `calc(0px + ${settings.offsetX}px)`;

    const BadgeIcon = config.icon;

    // Helper to lighten colors for focus state
    const getFocusedColor = (color: string) => {
        if (effectiveStatus === "OFFICIAL") return "#34ce57";
        if (effectiveStatus === "INSTALLED") return "#34d399";
        if (effectiveStatus === "COMMUNITY") return "#ffcd39";
        return color;
    };

    const handleActivate = (e?: any) => {
        if (!isClickable) return;
        e?.stopPropagation?.();
        if (hasLbkTranslations && typeof showModal === "function") {
            showModal(
                <LbkModal
                    gameName={appName}
                    appId={appId}
                    translations={lbkData.translations}
                    kuliUrl={kuliUrl}
                    lang={lang}
                />
            );
            return;
        }
        if (clickUrl) {
            openInSteamBrowser(clickUrl);
        }
    };

    const buttonStyle: React.CSSProperties = {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "8px",
        width: "auto",
        minWidth: "unset",
        minHeight: "unset",
        padding: "6px 12px",
        backgroundColor: isFocused ? getFocusedColor(config.color) : config.color,
        color: effectiveStatus === "COMMUNITY" ? "#000" : "#fff",
        border: "none",
        outline: "none",
        borderRadius: "6px",
        fontWeight: "bold",
        fontSize: "14px",
        lineHeight: "1.2",
        boxShadow: isFocused ? `0 0 0 3px rgba(255,255,255,0.85), 0 4px 12px ${config.shadow}` : `0 4px 12px ${config.shadow}`,
        cursor: isClickable ? "pointer" : "default",
        opacity: effectiveStatus === "NONE" ? 0.8 : 1,
        fontFamily: '"Motiva Sans", sans-serif',
        transition: "all 0.2s ease-in-out",
        transform: isFocused ? "scale(1.05)" : "scale(1)",
        pointerEvents: "auto",
    };

    const content = (
        <>
            <span aria-hidden="true" style={{ fontSize: "20px", lineHeight: "1" }}>{targetLang.flag}</span>
            <BadgeIcon size={16} aria-hidden="true" />
            {label && <span>{label}</span>}
            {hasLbk && (
                <span
                    style={{
                        fontSize: "11px",
                        padding: "1px 5px",
                        borderRadius: "4px",
                        backgroundColor: isLbkInstalled
                            ? "rgba(0, 0, 0, 0.22)"
                            : "rgba(0, 0, 0, 0.16)",
                        lineHeight: "1.3",
                    }}
                >
                    {lbkPillLabel}
                </span>
            )}
        </>
    );

    return (
        <div
            ref={ref}
            className="ukr-badge-container"
            style={style}
        >
            <style>{`
                .ukr-badge-button,
                .ukr-badge-button:focus,
                .ukr-badge-button.gpfocus {
                    outline: none !important;
                }
                .ukr-badge-button:hover,
                .ukr-badge-button.gpfocus,
                .ukr-badge-button:focus-visible {
                    filter: brightness(1.12);
                    transform: scale(1.05) !important;
                    box-shadow: 0 0 0 3px rgba(255,255,255,0.85), 0 4px 12px ${config.shadow} !important;
                }
            `}</style>
            {isClickable ? (
                <Focusable style={{ display: "flex", alignItems: "center" }} flow-children="row">
                    {NativeButton ? (
                        <NativeButton
                            className="ukr-badge-button"
                            type="button"
                            aria-label={accessibleLabel}
                            title={accessibleLabel}
                            onFocus={() => setIsFocused(true)}
                            onBlur={() => setIsFocused(false)}
                            onClick={handleActivate}
                            style={buttonStyle}
                        >
                            {content}
                        </NativeButton>
                    ) : (
                        <Focusable
                            role="button"
                            aria-label={accessibleLabel}
                            title={accessibleLabel}
                            onActivate={handleActivate}
                            onClick={handleActivate}
                            onFocus={() => setIsFocused(true)}
                            onBlur={() => setIsFocused(false)}
                            style={buttonStyle}
                        >
                            {content}
                        </Focusable>
                    )}
                </Focusable>
            ) : (
                <div
                    role="button"
                    aria-disabled="true"
                    aria-label={accessibleLabel}
                    title={accessibleLabel}
                    tabIndex={-1}
                    style={buttonStyle}
                >
                    {content}
                </div>
            )}
        </div>
    );
};

export default Badge;
