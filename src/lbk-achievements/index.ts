// Achievement hooks adapted from Vadko/lbk-launcher, commit 3cc24bc, GPL-3.0-or-later.
import { call } from '@decky/api';
import { SettingsContext } from '../hooks/useSettings';
import { resolveTargetLanguage } from '../languages';
import { installAchievementsHook, type AchievementsHook } from './achievements-hook';
import { sanitizeAchievements } from './achievement-text';
import type { SteamGlobals } from './steam-globals';

const hookKey = Symbol.for('lbk.achievementStrings');

export function startLbkAchievements(): () => void {
  const steam = globalThis as unknown as SteamGlobals;
  let hook: AchievementsHook | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const release = () => {
    if (hook && !steam.__LBK_BRIDGE__ && Reflect.get(steam, hookKey) === hook) hook.uninstall();
    hook = null;
  };

  const refresh = async () => {
    let delay = 30000;
    try {
      const settings = SettingsContext.value;
      if (steam.__LBK_BRIDGE__ || !settings.enableLbkIntegration || resolveTargetLanguage(settings.targetLanguage).code !== 'uk') {
        release();
      } else if (!steam.SteamClient?.Apps || !steam.appDetailsStore || !steam.appDetailsCache || !Array.isArray(steam.webpackChunksteamui)) {
        delay = 2000;
      } else {
        const payload = sanitizeAchievements(await call('get_lbk_achievement_strings'));
        const current = SettingsContext.value;
        if (stopped || steam.__LBK_BRIDGE__ || !current.enableLbkIntegration || resolveTargetLanguage(current.targetLanguage).code !== 'uk') {
          release();
        } else if (payload && Object.keys(payload.apps).length) {
          if (hook && Reflect.get(steam, hookKey) !== hook) hook = null;
          // A hook owned by another plugin must never be adopted or removed.
          if (!hook && !Reflect.has(steam, hookKey)) hook = installAchievementsHook(steam);
          hook?.replaceData(payload);
        } else {
          release();
        }
      }
    } catch (error) {
      console.warn('[Localization Badge] Could not load LBK achievements', error);
    } finally {
      if (!stopped) timer = setTimeout(refresh, delay);
    }
  };

  void refresh();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    release();
  };
}
