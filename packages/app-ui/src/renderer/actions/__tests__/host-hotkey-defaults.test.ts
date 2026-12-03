/**
 * WEB-12 step 6: an action's keys are the person's override (keybindings.json), else the host's default (FND-03's
 * `hotkeyDefaults`), else the action's `defaultHotkey`. The desktop host has no defaults, so nothing changes there.
 * The registry's getHotkey, its keydown matcher, Settings > Shortcuts and the composer's keycaps read these helpers.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { installAppHost, resetAppHostForTests } from '../../host'
import { createTestHost } from '../../host/test'
import { createConsoleLogger } from '../../host/console'
import { actions } from '../definitions'
import { defaultHotkeyOf, effectiveHotkey, hostHotkeyDefaults } from '../effective-hotkey'
import type { ActionOverrides } from '../registry'

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const HOST: ActionOverrides = { 'app.newChat': 'alt+n', 'app.newWindow': null }

afterEach(() => resetAppHostForTests())

describe('effectiveHotkey', () => {
  test('without a host default: the override, else the action default', () => {
    expect(effectiveHotkey('app.newChat', {}, undefined)).toBe(actions['app.newChat'].defaultHotkey)
    expect(effectiveHotkey('app.newChat', { 'app.newChat': 'mod+shift+k' }, undefined)).toBe('mod+shift+k')
    expect(effectiveHotkey('app.newChat', { 'app.newChat': null }, undefined)).toBeNull()
  })

  test('the host default comes after the override and before the action default', () => {
    expect(effectiveHotkey('app.newChat', {}, HOST)).toBe('alt+n')
    expect(effectiveHotkey('app.newChat', { 'app.newChat': 'mod+shift+k' }, HOST)).toBe('mod+shift+k')
    expect(effectiveHotkey('app.newChat', { 'app.newChat': null }, HOST)).toBeNull()
    // null in the host's table: no shortcut by default, which an override still sets
    expect(effectiveHotkey('app.newWindow', {}, HOST)).toBeNull()
    expect(effectiveHotkey('app.newWindow', { 'app.newWindow': 'mod+alt+n' }, HOST)).toBe('mod+alt+n')
    // An action the host does not name keeps its own
    expect(effectiveHotkey('app.quit', {}, HOST)).toBe(actions['app.quit'].defaultHotkey)
  })

  test('defaultHotkeyOf is the default Settings > Shortcuts shows and resets to', () => {
    expect(defaultHotkeyOf('app.newChat', HOST)).toBe('alt+n')
    expect(defaultHotkeyOf('app.newWindow', HOST)).toBeNull()
    expect(defaultHotkeyOf('app.newChat', undefined)).toBe(actions['app.newChat'].defaultHotkey)
  })

  test('reads the installed host: a web-like host moves the action, the desktop (no defaults) keeps every default', () => {
    expect(hostHotkeyDefaults()).toBeUndefined()
    installAppHost(createTestHost({ logger: quiet, hotkeyDefaults: HOST }))
    expect(effectiveHotkey('app.newChat', {})).toBe('alt+n')
    expect(defaultHotkeyOf('app.newWindow')).toBeNull()
    resetAppHostForTests()
    installAppHost(createTestHost({ logger: quiet }))
    for (const id of Object.keys(actions) as Array<keyof typeof actions>) expect(effectiveHotkey(id, {})).toBe(actions[id].defaultHotkey)
  })
})
