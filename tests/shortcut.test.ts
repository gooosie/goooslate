import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncTranslationShortcut, TOGGLE_COMMAND } from '@shared/shortcut';
import manifest from '../public/manifest.json';

const title = manifest.action.default_title;

function stubCommands(commands: chrome.commands.Command[]) {
  const getAll = vi.fn(async () => commands);
  const setTitle = vi.fn(async (_details: { title: string }) => {});
  vi.stubGlobal('chrome', {
    commands: { getAll },
    runtime: { getManifest: () => manifest },
    action: { setTitle },
  });
  return { getAll, setTitle };
}

afterEach(() => vi.unstubAllGlobals());

describe('page translation shortcut', () => {
  it('keeps the suggested key out of the fallback title and follows the active command', async () => {
    const suggested = manifest.commands[TOGGLE_COMMAND].suggested_key.default;
    expect(suggested).toBe('Alt+T');
    expect(title).not.toContain(suggested);
    const binding = { name: TOGGLE_COMMAND, shortcut: suggested };
    const { setTitle } = stubCommands([{ name: '_execute_action', shortcut: 'Ctrl+Y' }, binding]);
    for (const key of [suggested, 'Ctrl+Shift+PageDown', '⌥⇧T', '']) {
      binding.shortcut = key;
      expect(await syncTranslationShortcut()).toBe(key);
      expect(setTitle).toHaveBeenLastCalledWith({ title: key ? `${title} (${key})` : title });
    }
  });

  it.each([
    { name: '_execute_action', shortcut: 'Alt+T' },
    { name: TOGGLE_COMMAND },
    { name: TOGGLE_COMMAND, shortcut: '  ' },
  ])('does not invent a binding for %o', async command => {
    const { setTitle } = stubCommands([command]);
    expect(await syncTranslationShortcut()).toBe('');
    expect(setTitle).toHaveBeenCalledWith({ title });
  });

  it('falls back to a neutral title if reading commands fails', async () => {
    const { getAll, setTitle } = stubCommands([]);
    getAll.mockRejectedValueOnce(new Error('unavailable'));
    expect(await syncTranslationShortcut()).toBe('');
    expect(setTitle).toHaveBeenCalledWith({ title });
  });

  it('keeps the actual popup binding if updating the toolbar fails', async () => {
    const { setTitle } = stubCommands([{ name: TOGGLE_COMMAND, shortcut: 'Alt+U' }]);
    setTitle.mockRejectedValueOnce(new Error('unavailable'));
    expect(await syncTranslationShortcut()).toBe('Alt+U');
  });
});
