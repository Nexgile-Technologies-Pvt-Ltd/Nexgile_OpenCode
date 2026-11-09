/**
 * Turns a VS Code keybindings.json into Nexgile Code keybindings (#26):
 *
 * - VS Code workbench commands with an app action counterpart (Toggle Sidebar, Toggle Terminal,
 *   Split Editor, ...) become app action shortcuts (Settings > Shortcuts, KR-17).
 * - VS Code editor commands (editor.action.*, cursor movement, ...) are kept as they are, chords
 *   and `when` clauses included, and apply in the code editor, which runs the same commands.
 * - Everything else (workbench views, extensions' commands, ...) is reported as skipped.
 */

import { normalizeHotkey, type KeybindingEntry } from '../keybindings/format.ts'
import { EDITOR_COMMAND_ALIASES, isEditorCommand } from '../keybindings/editor-commands.ts'

/**
 * VS Code command -> app action ids, best first. An entry applies to the first id the running app
 * has, so commands added by later features (Explorer, Search, Command Palette) map once they exist.
 */
export const VSCODE_COMMAND_TO_ACTIONS: Record<string, readonly string[]> = {
  'workbench.action.openSettings': ['app.settings'],
  'workbench.action.openSettings2': ['app.settings'],
  'workbench.action.openGlobalSettings': ['app.settings'],
  'workbench.action.toggleLightDarkThemes': ['app.toggleTheme'],
  'workbench.action.showCommands': ['app.commandPalette'],
  'workbench.action.quickOpen': ['app.quickOpen', 'app.search'],
  'workbench.action.gotoLine': ['app.goToLine', 'editor.goToLine'],
  'workbench.action.openGlobalKeybindings': ['app.keyboardShortcuts'],
  'workbench.action.keybindingsReference': ['app.keyboardShortcuts'],
  'workbench.action.output.toggleOutput': ['app.output'],
  'workbench.action.newWindow': ['app.newWindow'],
  'workbench.action.quit': ['app.quit'],
  'workbench.action.chat.newChat': ['app.newChat'],
  'workbench.action.focusSideBar': ['nav.focusSidebar'],
  'workbench.action.navigateBack': ['nav.goBack'],
  'workbench.action.navigateForward': ['nav.goForward'],
  'workbench.action.toggleSidebarVisibility': ['view.toggleSidebar'],
  'workbench.action.toggleSidebarPosition': ['view.toggleSidebarPosition'],
  'workbench.action.toggleZenMode': ['view.toggleFocusMode'],
  'workbench.action.toggleStatusbarVisibility': ['view.toggleStatusBar'],
  'workbench.action.terminal.toggleTerminal': ['view.toggleTerminal'],
  'workbench.action.togglePanel': ['view.toggleTerminal'],
  'workbench.view.scm': ['view.toggleSourceControl'],
  'workbench.view.explorer': ['view.toggleExplorer', 'view.showExplorer'],
  'workbench.view.search': ['view.toggleSearch', 'view.showSearch'],
  'workbench.action.findInFiles': ['view.toggleSearch', 'view.showSearch'],
  'workbench.action.splitEditor': ['editor.splitRight'],
  'workbench.action.splitEditorRight': ['editor.splitRight'],
  'workbench.action.focusNextGroup': ['panel.focusNext'],
  'workbench.action.focusPreviousGroup': ['panel.focusPrev'],
  'workbench.action.moveActiveEditorGroupLeft': ['panel.moveLeft'],
  'workbench.action.moveActiveEditorGroupRight': ['panel.moveRight'],
}

export interface ImportedActionBinding {
  /** The VS Code command it came from. */
  vscodeCommand: string
  /** App action id. */
  command: string
  /** Canonical app hotkey ("mod+shift+k"). */
  key: string
}

export interface SkippedKeybinding {
  command: string
  key: string
  reason: string
}

export interface KeybindingsImportPlan {
  actions: ImportedActionBinding[]
  editor: KeybindingEntry[]
  skipped: SkippedKeybinding[]
}

/**
 * A VS Code key ("ctrl+shift+k" on Windows/Linux, "cmd+shift+k" on macOS) as an app hotkey. VS Code
 * writes the platform's own modifiers, while the app's `mod` is Cmd on macOS and Ctrl elsewhere.
 */
export function vscodeKeyToAppHotkey(key: string, platform: NodeJS.Platform): { ok: true; hotkey: string } | { ok: false; error: string } {
  const trimmed = key.trim().toLowerCase()
  if (!trimmed) return { ok: false, error: 'the key is empty' }
  if (/\s/.test(trimmed)) return { ok: false, error: 'app shortcuts can\'t be chords' }
  const isMac = platform === 'darwin'
  const tokens = trimmed.split('+').map((token) => {
    if (isMac) return token === 'meta' ? 'cmd' : token
    if (token === 'ctrl') return 'mod'
    return token
  })
  if (!isMac && tokens.some(token => token === 'meta' || token === 'win' || token === 'cmd' || token === 'super')) {
    return { ok: false, error: 'the Windows / Super key isn\'t supported in app shortcuts' }
  }
  return normalizeHotkey(tokens.join('+'))
}

function appActionFor(vscodeCommand: string, appActions: ReadonlySet<string>): string | null {
  for (const candidate of VSCODE_COMMAND_TO_ACTIONS[vscodeCommand] ?? []) {
    if (appActions.has(candidate)) return candidate
  }
  return null
}

/**
 * Sorts VS Code keybindings into app shortcuts, code editor keybindings and skipped ones.
 * `appActions` are the action ids of the running app.
 */
export function planKeybindingsImport(
  entries: KeybindingEntry[],
  platform: NodeJS.Platform,
  appActions: ReadonlySet<string>,
): KeybindingsImportPlan {
  const plan: KeybindingsImportPlan = { actions: [], editor: [], skipped: [] }
  const byAction = new Map<string, ImportedActionBinding>()

  for (const entry of entries) {
    const removal = entry.command.startsWith('-')
    const vscodeCommand = removal ? entry.command.slice(1).trim() : entry.command
    const key = typeof entry.key === 'string' ? entry.key : ''

    const action = appActionFor(vscodeCommand, appActions)
    if (action) {
      if (removal) {
        plan.skipped.push({ command: entry.command, key, reason: 'removes one of VS Code\'s own default shortcuts' })
        continue
      }
      const converted = vscodeKeyToAppHotkey(key, platform)
      if (!converted.ok) {
        plan.skipped.push({ command: entry.command, key, reason: converted.error })
        continue
      }
      // As in VS Code, a later binding for the same command wins (the app keeps one per action)
      byAction.set(action, { vscodeCommand, command: action, key: converted.hotkey })
      continue
    }

    const editorCommand = EDITOR_COMMAND_ALIASES[vscodeCommand] ?? vscodeCommand
    if (isEditorCommand(editorCommand)) {
      const imported: KeybindingEntry = { key, command: removal ? `-${editorCommand}` : editorCommand }
      if (typeof entry.when === 'string' && entry.when.trim()) imported.when = entry.when
      if (entry.args !== undefined) imported.args = entry.args
      plan.editor.push(imported)
      continue
    }

    plan.skipped.push({ command: entry.command, key, reason: 'not available in Nexgile Code' })
  }

  plan.actions = [...byAction.values()]
  return plan
}
