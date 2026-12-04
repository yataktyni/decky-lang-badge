import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ call: vi.fn(), install: vi.fn(), settings: { value: { enableLbkIntegration: true, targetLanguage: 'uk' } } }));
vi.mock('@decky/api', () => ({ call: mocks.call }));
vi.mock('../src/hooks/useSettings', () => ({ SettingsContext: mocks.settings }));
vi.mock('../src/lbk-achievements/achievements-hook', () => ({ installAchievementsHook: mocks.install }));
import { startLbkAchievements } from '../src/lbk-achievements';

const key = Symbol.for('lbk.achievementStrings');
const globals = globalThis as any;
let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.settings.value = { enableLbkIntegration: true, targetLanguage: 'uk' };
  Object.assign(globals, { SteamClient: { Apps: {} }, appDetailsStore: {}, appDetailsCache: {}, webpackChunksteamui: [] });
  mocks.call.mockResolvedValue({ v: 1, apps: { '367520': { TEST: { name: 'Назва' } } } });
  mocks.install.mockImplementation(() => {
    const hook = { replaceData: vi.fn(), uninstall: vi.fn(() => Reflect.deleteProperty(globals, key)) };
    Object.defineProperty(globals, key, { value: hook, configurable: true });
    return hook;
  });
});
afterEach(() => {
  stop?.(); stop = undefined;
  Reflect.deleteProperty(globals, key);
  delete globals.__LBK_BRIDGE__;
  vi.clearAllMocks(); vi.useRealTimers();
});

describe('LBK achievement hook ownership', () => {
  it('loads installed translations and restores its hook on dismount', async () => {
    stop = startLbkAchievements();
    await vi.waitFor(() => expect(mocks.install).toHaveBeenCalledOnce());
    const hook = Reflect.get(globals, key);
    expect(hook.replaceData).toHaveBeenCalledWith(expect.objectContaining({ apps: expect.objectContaining({ '367520': { TEST: { name: 'Назва' } } }) }));
    stop(); stop = undefined;
    expect(hook.uninstall).toHaveBeenCalledOnce();
  });

  it('leaves the hook for the official bridge when it takes over', async () => {
    stop = startLbkAchievements();
    await vi.waitFor(() => expect(mocks.install).toHaveBeenCalledOnce());
    const hook = Reflect.get(globals, key);
    globals.__LBK_BRIDGE__ = { host: 'decky' };
    await vi.advanceTimersByTimeAsync(30000);
    stop(); stop = undefined;
    expect(hook.uninstall).not.toHaveBeenCalled();
  });

  it('does not install or remove another plugin hook', async () => {
    const other = { uninstall: vi.fn() };
    Object.defineProperty(globals, key, { value: other, configurable: true });
    stop = startLbkAchievements();
    await vi.advanceTimersByTimeAsync(0);
    stop(); stop = undefined;
    expect(mocks.install).not.toHaveBeenCalled();
    expect(other.uninstall).not.toHaveBeenCalled();
  });

  it('waits for Steam stores before installing and notices a late official bridge', async () => {
    delete globals.appDetailsStore;
    stop = startLbkAchievements();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.install).not.toHaveBeenCalled();
    globals.appDetailsStore = {};
    globals.__LBK_BRIDGE__ = { host: 'decky' };
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.install).not.toHaveBeenCalled();
    delete globals.__LBK_BRIDGE__;
    await vi.advanceTimersByTimeAsync(30000);
    expect(mocks.install).toHaveBeenCalledOnce();
  });

  it('does not install after a pending read completes following dismount', async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.call.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    stop = startLbkAchievements();
    stop(); stop = undefined;
    finish({ v: 1, apps: { '367520': { TEST: { name: 'Назва' } } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.install).not.toHaveBeenCalled();
  });
});
