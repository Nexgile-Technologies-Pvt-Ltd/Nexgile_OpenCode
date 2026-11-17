import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { findVsCodeSources, customSource, vscodeSourceCandidates } from '../locate.ts'
import { planKeybindingsImport, vscodeKeyToAppHotkey } from '../keybindings.ts'
import { planSettingsImport, themeModeForColorTheme, zoomPercentForLevel } from '../settings.ts'
import { applyVsCodeImport, previewVsCodeImport } from '../import.ts'
import { loadKeybindingsState } from '../../keybindings/storage.ts'
import { loadEditorSettingsState } from '../../editor-settings/storage.ts'
import { isEditorCommand } from '../../keybindings/editor-commands.ts'

const APP_ACTIONS = new Set(['app.settings', 'view.toggleSidebar', 'view.toggleTerminal', 'editor.splitRight', 'app.search', 'app.newChat'])

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'vscode-import-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('locating VS Code', () => {
  it('knows each platform\'s user folders', () => {
    const linux = vscodeSourceCandidates({ platform: 'linux', home: '/home/u', env: {} })
    expect(linux.find(s => s.product === 'code')?.userDir).toBe('/home/u/.config/Code/User')
    expect(linux.find(s => s.product === 'code')?.extensionsDir).toBe('/home/u/.vscode/extensions')
    expect(linux.find(s => s.product === 'vscodium')?.extensionsDir).toBe('/home/u/.vscode-oss/extensions')
    const mac = vscodeSourceCandidates({ platform: 'darwin', home: '/Users/u', env: {} })
    expect(mac.find(s => s.product === 'code-insiders')?.userDir).toBe('/Users/u/Library/Application Support/Code - Insiders/User')
    const win = vscodeSourceCandidates({ platform: 'win32', home: 'C:\\Users\\u', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' } })
    // Each platform's own separators, whichever machine runs the test
    expect(win.find(s => s.product === 'code')?.userDir).toBe('C:\\Users\\u\\AppData\\Roaming\\Code\\User')
    expect(win.find(s => s.product === 'code')?.extensionsDir).toBe('C:\\Users\\u\\.vscode\\extensions')
    expect(vscodeSourceCandidates({ platform: 'linux', home: '/h', env: { VSCODE_PORTABLE: '/opt/code/data' } })[0]?.userDir).toBe('/opt/code/data/user-data/User')
  })

  it('finds installs with settings, keybindings, extensions and named profiles', () => {
    const home = join(dir, 'home')
    const user = join(home, '.config', 'Code', 'User')
    mkdirSync(join(user, 'globalStorage'), { recursive: true })
    writeFileSync(join(user, 'settings.json'), '{}')
    mkdirSync(join(user, 'profiles', '-abc'), { recursive: true })
    writeFileSync(join(user, 'profiles', '-abc', 'keybindings.json'), '[]')
    writeFileSync(join(user, 'globalStorage', 'storage.json'), JSON.stringify({ userDataProfiles: [{ location: '-abc', name: 'Python' }] }))
    mkdirSync(join(home, '.vscode', 'extensions', 'esbenp.prettier-vscode-1.0.0'), { recursive: true })
    writeFileSync(join(home, '.vscode', 'extensions', 'esbenp.prettier-vscode-1.0.0', 'package.json'), '{}')

    const found = findVsCodeSources({ platform: 'linux', home, env: {} })
    expect(found.map(s => [s.product, s.profileName ?? null, s.hasSettings, s.hasKeybindings, s.extensionCount])).toEqual([
      ['code', null, true, false, 1],
      ['code', 'Python', false, true, 1],
    ])
    expect(customSource(join(home, '.config', 'Code')).userDir).toBe(user)
    expect(customSource(user).userDir).toBe(user)
  })
})

describe('keybindings', () => {
  it('converts VS Code keys to app hotkeys per platform', () => {
    expect(vscodeKeyToAppHotkey('ctrl+shift+b', 'linux')).toEqual({ ok: true, hotkey: 'mod+shift+b' })
    expect(vscodeKeyToAppHotkey('cmd+shift+b', 'darwin')).toEqual({ ok: true, hotkey: 'mod+shift+b' })
    expect(vscodeKeyToAppHotkey('ctrl+b', 'darwin')).toEqual({ ok: true, hotkey: 'ctrl+b' })
    expect(vscodeKeyToAppHotkey('meta+b', 'win32').ok).toBe(false)
    expect(vscodeKeyToAppHotkey('ctrl+k ctrl+b', 'linux').ok).toBe(false)
  })

  it('sorts bindings into app shortcuts, editor keybindings and skipped ones', () => {
    const plan = planKeybindingsImport([
      { key: 'ctrl+alt+b', command: 'workbench.action.toggleSidebarVisibility' },
      { key: 'ctrl+alt+s', command: 'workbench.action.toggleSidebarVisibility' },
      { key: 'ctrl+b', command: '-workbench.action.toggleSidebarVisibility' },
      { key: 'ctrl+k ctrl+t', command: 'workbench.action.terminal.toggleTerminal' },
      { key: 'ctrl+shift+d', command: 'editor.action.copyLinesDownAction', when: 'editorTextFocus' },
      { key: 'ctrl+k ctrl+c', command: 'editor.action.commentLine' },
      { key: 'ctrl+shift+k', command: '-editor.action.deleteLines' },
      { key: 'ctrl+g', command: 'workbench.action.gotoLine' },
      { key: 'ctrl+alt+p', command: 'prettier.format' },
      { key: 'ctrl+e', command: 'workbench.action.quickOpen' },
    ], 'linux', APP_ACTIONS)
    expect(plan.actions).toEqual([
      { vscodeCommand: 'workbench.action.toggleSidebarVisibility', command: 'view.toggleSidebar', key: 'mod+alt+s' },
      { vscodeCommand: 'workbench.action.quickOpen', command: 'app.search', key: 'mod+e' },
    ])
    expect(plan.editor).toEqual([
      { key: 'ctrl+shift+d', command: 'editor.action.copyLinesDownAction', when: 'editorTextFocus' },
      { key: 'ctrl+k ctrl+c', command: 'editor.action.commentLine' },
      { key: 'ctrl+shift+k', command: '-editor.action.deleteLines' },
      { key: 'ctrl+g', command: 'editor.action.gotoLine' },
    ])
    expect(plan.skipped.map(s => s.command)).toEqual([
      '-workbench.action.toggleSidebarVisibility',
      'workbench.action.terminal.toggleTerminal',
      'prettier.format',
    ])
  })

  it('maps to actions added by later features once the app has them', () => {
    const entries = [{ key: 'ctrl+shift+p', command: 'workbench.action.showCommands' }]
    expect(planKeybindingsImport(entries, 'linux', APP_ACTIONS).editor[0]?.command).toBe('editor.action.quickCommand')
    expect(planKeybindingsImport(entries, 'linux', new Set([...APP_ACTIONS, 'app.commandPalette'])).actions[0]?.command).toBe('app.commandPalette')
  })

  it('knows the code editor commands', () => {
    expect(isEditorCommand('editor.action.commentLine')).toBe(true)
    expect(isEditorCommand('-cursorDown')).toBe(true)
    expect(isEditorCommand('workbench.action.files.save')).toBe(true)
    expect(isEditorCommand('app.newChat')).toBe(false)
    expect(isEditorCommand('_executeHoverProvider')).toBe(false)
  })
})

describe('settings', () => {
  it('imports supported settings and reports the rest', () => {
    const plan = planSettingsImport({
      'editor.fontSize': 15,
      'editor.tabSize': 'x',
      'files.autoSave': 'onFocusChange',
      'terminal.integrated.fontSize': 12,
      'workbench.colorTheme': 'Solarized Light',
      'window.zoomLevel': 1,
      'git.autofetch': true,
      '[python]': { 'editor.tabSize': 4, 'python.analysis.typeCheckingMode': 'basic' },
    })
    expect(plan.values).toEqual({
      'editor.fontSize': 15,
      'files.autoSave': 'onFocusChange',
      'terminal.integrated.fontSize': 12,
      '[python]': { 'editor.tabSize': 4 },
    })
    expect(plan.count).toBe(4)
    expect(plan.themeMode).toBe('light')
    expect(plan.zoomPercent).toBe(120)
    expect(plan.skipped.map(s => s.key).sort()).toEqual(['[python] python.analysis.typeCheckingMode', 'editor.tabSize', 'git.autofetch'])
  })

  it('maps themes and zoom', () => {
    expect(themeModeForColorTheme('Default Dark Modern')).toBe('dark')
    expect(themeModeForColorTheme('Quiet Light')).toBe('light')
    expect(themeModeForColorTheme('GitHub Light Default')).toBe('light')
    expect(themeModeForColorTheme('Monokai')).toBe('dark')
    expect(planSettingsImport({ 'workbench.colorTheme': 'Monokai', 'window.autoDetectColorScheme': true }).themeMode).toBe('system')
    expect(zoomPercentForLevel(0)).toBe(100)
    expect(zoomPercentForLevel(-1)).toBe(83)
  })
})

describe('preview and import', () => {
  it('writes editor-settings.json and keybindings.json, and a second import does not duplicate', () => {
    const user = join(dir, 'User')
    mkdirSync(user, { recursive: true })
    writeFileSync(join(user, 'settings.json'), `{
      // VS Code allows comments and trailing commas
      "editor.fontSize": 17,
      "editor.minimap.enabled": false,
      "workbench.colorTheme": "Default Dark Modern",
    }`)
    writeFileSync(join(user, 'keybindings.json'), `// Place your key bindings in this file
    [
      { "key": "ctrl+alt+b", "command": "workbench.action.toggleSidebarVisibility" },
      { "key": "ctrl+shift+d", "command": "editor.action.copyLinesDownAction", "when": "editorTextFocus" },
    ]`)
    const editorSettingsPath = join(dir, 'config', 'editor-settings.json')
    const keybindingsPath = join(dir, 'config', 'keybindings.json')

    const preview = previewVsCodeImport(user, 'linux', APP_ACTIONS)
    expect(preview.issues).toEqual([])
    expect(preview.settings.count).toBe(2)
    expect(preview.keybindings.actions).toHaveLength(1)
    expect(preview.keybindings.editor).toHaveLength(1)

    const result = applyVsCodeImport(preview, { settings: true, keybindings: true }, { editorSettingsPath, keybindingsPath })
    expect(result).toMatchObject({ settingsImported: 2, actionShortcutsImported: 1, editorKeybindingsImported: 1, themeMode: 'dark' })
    expect(loadEditorSettingsState(editorSettingsPath).values).toEqual({ 'editor.fontSize': 17, 'editor.minimap.enabled': false })
    const keybindings = loadKeybindingsState(keybindingsPath)
    expect(keybindings.overrides['view.toggleSidebar']).toBe('mod+alt+b')
    expect(keybindings.entries?.filter(e => e.command === 'editor.action.copyLinesDownAction')).toHaveLength(1)

    applyVsCodeImport(previewVsCodeImport(user, 'linux', APP_ACTIONS), { settings: true, keybindings: true }, { editorSettingsPath, keybindingsPath })
    const again = JSON.parse(readFileSync(keybindingsPath, 'utf-8').split('\n').filter(line => !line.startsWith('//')).join('\n'))
    expect(again).toHaveLength(2)
  })

  it('imports only what was chosen and reports unreadable files', () => {
    const user = join(dir, 'User')
    mkdirSync(user, { recursive: true })
    writeFileSync(join(user, 'settings.json'), '{ "editor.fontSize": ')
    writeFileSync(join(user, 'keybindings.json'), '[{ "key": "ctrl+alt+b", "command": "workbench.action.toggleSidebarVisibility" }]')
    const preview = previewVsCodeImport(user, 'linux', APP_ACTIONS)
    expect(preview.issues[0]).toContain('settings.json')
    const keybindingsPath = join(dir, 'kb.json')
    const result = applyVsCodeImport(preview, { settings: false, keybindings: true }, { keybindingsPath, editorSettingsPath: join(dir, 'es.json') })
    expect(result.settingsImported).toBe(0)
    expect(result.actionShortcutsImported).toBe(1)
  })
})
