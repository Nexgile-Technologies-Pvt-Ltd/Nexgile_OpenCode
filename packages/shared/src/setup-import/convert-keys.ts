/** Keys of the keyboard of other tools as shortcuts of the desktop app (CLI-9). Only the desktop app has shortcuts that a person sets. */
import { normalizeHotkey } from '../keybindings/format.ts';
import type { SetupNote, SetupTool } from './types.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Their action → ours. Moving in a text or a list is not here: the app's fields do that as the system does. */
export const KEY_ACTIONS: Readonly<Partial<Record<SetupTool, Readonly<Record<string, string>>>>> = {
  claude: {
    'app:interrupt': 'chat.stopProcessing', 'chat:cancel': 'chat.stopProcessing', 'app:exit': 'app.quit', 'chat:cycleMode': 'chat.cyclePermissionMode', 'app:openArtifact': 'artifacts.openLatest',
    'historySearch:next': 'chat.nextSearchMatch', 'command:new': 'app.newChat', 'command:clear': 'app.newChat', 'command:resume': 'app.search',
  },
  codex: {
    'agents.new_task': 'app.newChat', 'agents.search': 'app.search', 'global.open_agents': 'app.search', 'chat.interrupt_turn': 'chat.stopProcessing', 'chat.next_permission_mode': 'chat.cyclePermissionMode',
    'global.toggle_shortcuts': 'app.keyboardShortcuts', 'global.back': 'nav.goBack', 'global.forward': 'nav.goForward', 'global.hide_all_sidebars': 'view.toggleSidebar', 'global.focus_main_composer': 'nav.focusChat',
  },
  gemini: {
    'basic.quit': 'chat.stopProcessing', 'basic.exit': 'app.quit', 'app.cycleApprovalMode': 'chat.cyclePermissionMode', 'history.search.start': 'app.search', 'background.toggle': 'view.toggleTerminal',
  },
  opencode: {
    'app.exit': 'app.quit', app_exit: 'app.quit', 'command.palette.show': 'app.commandPalette', command_list: 'app.commandPalette', 'help.show': 'app.keyboardShortcuts', 'theme.switch_mode': 'app.toggleTheme',
    'session.new': 'app.newChat', session_new: 'app.newChat', 'session.list': 'app.search', session_list: 'app.search', 'session.interrupt': 'chat.stopProcessing', session_interrupt: 'chat.stopProcessing',
    'session.sidebar.toggle': 'view.toggleSidebar', sidebar_toggle: 'view.toggleSidebar', 'terminal.toggle': 'view.toggleTerminal', 'agent.cycle': 'chat.nextMode', agent_cycle: 'chat.nextMode',
    'agent.cycle.reverse': 'chat.previousMode', agent_cycle_reverse: 'chat.previousMode', 'session.tab.history.back': 'nav.goBack', 'session.tab.history.forward': 'nav.goForward',
  },
};

export interface GivenKey { action: string; key: string }
export interface ConvertedKey extends GivenKey {
  /** Our action and hotkey */
  command?: string;
  hotkey?: string;
  notes: SetupNote[];
}

const list = (value: unknown): string[] => (typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value.flatMap(entry => (typeof entry === 'string' ? [entry] : isRecord(entry) && typeof entry.key === 'string' ? [entry.key] : [])) : isRecord(value) && typeof value.key === 'string' ? value.key.split(',') : []).map(key => key.trim()).filter(key => key && key !== 'none');

/** `{ bindings: [{ context, bindings: { "ctrl+e": "chat:externalEditor" } }] }` */
export function claudeKeys(data: unknown): GivenKey[] {
  const blocks = isRecord(data) && Array.isArray(data.bindings) ? data.bindings : [];
  return blocks.flatMap(block => (isRecord(block) && isRecord(block.bindings) ? Object.entries(block.bindings) : [])).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([key, action]) => ({ key, action }));
}

/** `[{ command, key }]`; a command with a minus takes a key away */
export const geminiKeys = (data: unknown): GivenKey[] => (Array.isArray(data) ? data : []).flatMap(entry => (isRecord(entry) && typeof entry.command === 'string' && !entry.command.startsWith('-') ? list(entry.key ?? entry.keys).map(key => ({ key, action: entry.command as string })) : []));

/** `tui.keymap.<context>.<action>` */
export const codexKeys = (tui: unknown): GivenKey[] => (isRecord(tui) && isRecord(tui.keymap) ? Object.entries(tui.keymap) : []).flatMap(([context, actions]) => (isRecord(actions) ? Object.entries(actions).flatMap(([action, keys]) => list(keys).map(key => ({ key: key.replace(/-(?=.)/g, '+'), action: `${context}.${action}` }))) : []));

/** `keybinds: { "<command>": "ctrl+p,ctrl+shift+p" }` with a leader */
export function openCodeKeys(data: unknown): GivenKey[] {
  const keys = isRecord(data) && isRecord(data.keybinds) ? data.keybinds : {};
  return Object.entries(keys).filter(([action]) => action !== 'leader').flatMap(([action, value]) => list(value).map(key => ({ key, action })));
}

/** The first key of an action that can be said here counts; the app has one key for each action */
export function convertKeys(tool: SetupTool, given: readonly GivenKey[], platform: 'win32' | 'darwin' | 'linux'): ConvertedKey[] {
  const taken = new Set<string>();
  return given.map((entry): ConvertedKey => {
    const command = KEY_ACTIONS[tool]?.[entry.action];
    if (!command) return { ...entry, notes: [{ key: 'keyNoAction', params: { action: entry.action } }] };
    const hotkey = ourKey(entry.key, platform);
    if (!hotkey || taken.has(command)) return { ...entry, notes: [{ key: 'keyUnknown', params: { key: entry.key } }] };
    taken.add(command);
    return { ...entry, command, hotkey, notes: [] };
  });
}

const NAMES: Readonly<Record<string, string>> = { control: 'ctrl', meta: 'alt', option: 'alt', opt: 'alt', super: 'cmd', command: 'cmd', win: 'cmd', return: 'enter', esc: 'escape', page_down: 'pagedown', page_up: 'pageup', 'page-down': 'pagedown', 'page-up': 'pageup' };

/** `ctrl+shift+p` as the app writes it (`mod` is Ctrl, on a Mac Cmd), or null: two keys after another, a key without Ctrl, Alt or Cmd, a key it does not know */
export function ourKey(key: string, platform: 'win32' | 'darwin' | 'linux'): string | null {
  const text = key.trim().toLowerCase();
  if (/\s/.test(text) || text.includes('<leader>')) return null;
  const parts = text.split('+').map(part => NAMES[part] ?? part);
  const last = parts.at(-1)!;
  const held = new Set(parts.slice(0, -1));
  const main = platform === 'darwin' ? 'cmd' : 'ctrl';
  // The Windows key and Cmd on another system belong to the system
  if (platform !== 'darwin' && held.has('cmd')) return null;
  if (!held.has('ctrl') && !held.has('alt') && !held.has('cmd') && !/^(?:f\d{1,2}|escape)$/.test(last) && !(held.has('shift') && last === 'tab')) return null;
  const normal = normalizeHotkey([...held].map(part => (part === main ? 'mod' : part)).concat(last).join('+'));
  return normal.ok ? normal.hotkey : null;
}
