export const TOGGLE_COMMAND = 'toggle-translate';

// The manifest suggests a default. Only the browser knows which binding is active.
export async function syncTranslationShortcut(): Promise<string> {
  let shortcut = '';
  try {
    const commands = await chrome.commands.getAll();
    shortcut = commands.find(command => command.name === TOGGLE_COMMAND)?.shortcut?.trim() ?? '';
  } catch {
    // Keep the settings shortcut available without advertising an unverified key.
  }

  try {
    const title = chrome.runtime.getManifest().action?.default_title ?? 'GoooSlate';
    await chrome.action.setTitle({ title: shortcut ? `${title} (${shortcut})` : title });
  } catch {
    // A toolbar failure must not hide a valid binding in the popup.
  }
  return shortcut;
}
