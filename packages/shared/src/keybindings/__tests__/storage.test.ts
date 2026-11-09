import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  ensureKeybindingsFile,
  getKeybindingsPath,
  loadKeybindingsState,
  resetAllKeybindings,
  updateKeybinding,
} from '../storage'

// KR-17: keybinding overrides persist in <config dir>/keybindings.json

let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'keybindings-test-'))
  path = getKeybindingsPath(join(dir, 'config'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('keybindings storage', () => {
  it('has no overrides when the file is missing', () => {
    expect(loadKeybindingsState(path)).toEqual({ path, overrides: {}, issues: [], keyIssues: [], entries: [], editable: true })
  })

  it('writes, reads back, unbinds and resets a binding', () => {
    expect(updateKeybinding('app.newChat', { kind: 'set', key: 'mod+shift+k' }, path).overrides)
      .toEqual({ 'app.newChat': 'mod+shift+k' })
    expect(loadKeybindingsState(path).overrides).toEqual({ 'app.newChat': 'mod+shift+k' })

    updateKeybinding('app.search', { kind: 'unbind', defaultKey: 'mod+f' }, path)
    expect(loadKeybindingsState(path).overrides).toEqual({ 'app.newChat': 'mod+shift+k', 'app.search': null })

    expect(updateKeybinding('app.newChat', { kind: 'reset' }, path).overrides).toEqual({ 'app.search': null })
    expect(resetAllKeybindings(path).overrides).toEqual({})
    expect(readFileSync(path, 'utf-8')).toContain('[]')
  })

  it('keeps entries it does not manage, including ones for unknown commands', () => {
    ensureKeybindingsFile(path)
    writeFileSync(path, '// mine\n[{ "key": "ctrl+k", "command": "workbench.action.foo", "when": "editorFocus" },]')
    updateKeybinding('app.newChat', { kind: 'set', key: 'mod+j' }, path)
    const text = readFileSync(path, 'utf-8')
    expect(text).toContain('workbench.action.foo')
    expect(text).toContain('editorFocus')
  })

  it('refuses to overwrite a file with invalid JSON', () => {
    ensureKeybindingsFile(path)
    writeFileSync(path, '[{ "key": ')
    expect(loadKeybindingsState(path).issues).toHaveLength(1)
    expect(() => updateKeybinding('app.newChat', { kind: 'set', key: 'mod+j' }, path)).toThrow()
    expect(readFileSync(path, 'utf-8')).toBe('[{ "key": ')
  })

  it('creates an empty file on demand', () => {
    expect(existsSync(path)).toBe(false)
    ensureKeybindingsFile(path)
    expect(loadKeybindingsState(path).overrides).toEqual({})
    expect(existsSync(path)).toBe(true)
  })
})
