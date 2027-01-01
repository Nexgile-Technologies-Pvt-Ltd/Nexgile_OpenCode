import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  LANGUAGE_SERVERS_EXAMPLE,
  applySaveTransforms,
  autoSaveFor,
  getEditorSetting,
  parseEditorSettingsJson,
  parseLanguageOverrideKey,
  serializeEditorSettings,
  settingsForLanguage,
  terminalSettingsFor,
  validateEditorSetting,
} from '../format.ts'
import { monacoOptionsFor } from '../monaco-options.ts'
import { ensureEditorSettingsFile, getEditorSettingsPath, importEditorSettings, loadEditorSettingsState, updateEditorSetting } from '../storage.ts'

describe('validateEditorSetting', () => {
  it('checks types, ranges and enums', () => {
    expect(validateEditorSetting('editor.fontSize', 14)).toBeNull()
    expect(validateEditorSetting('editor.fontSize', '14')).toContain('number')
    expect(validateEditorSetting('editor.fontSize', 2)).toContain('at least')
    expect(validateEditorSetting('editor.tabSize', 2.5)).toContain('whole')
    expect(validateEditorSetting('editor.wordWrap', 'on')).toBeNull()
    expect(validateEditorSetting('editor.wordWrap', 'yes')).toContain('one of')
    expect(validateEditorSetting('editor.rulers', [80, { column: 120, color: '#f00' }])).toBeNull()
    expect(validateEditorSetting('editor.rulers', ['80'])).not.toBeNull()
    expect(validateEditorSetting('editor.quickSuggestions', { other: 'on', comments: false })).toBeNull()
    expect(validateEditorSetting('editor.quickSuggestions', { other: 'maybe' })).not.toBeNull()
    expect(validateEditorSetting('workbench.startupEditor', 'none')).toContain('not a setting')
  })

  it('checks the language servers list (#28)', () => {
    expect(validateEditorSetting('languageServers.enabled', false)).toBeNull()
    expect(validateEditorSetting('languageServers.servers', [
      { command: 'rust-analyzer', languages: ['rust'] },
      { id: 'python', name: 'Ruff', command: 'ruff', args: ['server'], extensions: ['.py'], env: { RUFF_LOG: 'warn' }, settings: { ruff: {} } },
    ])).toBeNull()
    expect(validateEditorSetting('languageServers.servers', {})).toContain('list of servers')
    expect(validateEditorSetting('languageServers.servers', [{ languages: ['rust'] }])).toContain('needs a "command"')
    expect(validateEditorSetting('languageServers.servers', [{ command: 'x' }])).toContain('needs "languages" or "extensions"')
    expect(validateEditorSetting('languageServers.servers', [{ command: 'x', languages: 'rust' }])).toContain('"languages" must be a list of strings')
    expect(validateEditorSetting('languageServers.servers', [{ command: 'x', languages: ['a'], env: { A: 1 } }])).toContain('"env"')
    // Not per language
    expect(parseEditorSettingsJson('{ "[python]": { "languageServers.enabled": false } }').issues[0]).toContain("can't be set per language")
  })
})

describe('parseEditorSettingsJson', () => {
  it('reads JSONC, keeps valid settings and reports the rest', () => {
    const parsed = parseEditorSettingsJson(`{
      // comment
      "editor.fontSize": 15,
      "editor.tabSize": "two",
      "workbench.colorTheme": "Monokai",
      "[python]": { "editor.tabSize": 4, "terminal.integrated.fontSize": 12 },
    }`)
    expect(parsed.values).toEqual({ 'editor.fontSize': 15, '[python]': { 'editor.tabSize': 4 } })
    expect(parsed.issues).toHaveLength(3)
    expect(parsed.issues.join('\n')).toContain('"editor.tabSize" must be a number')
    expect(parsed.issues.join('\n')).toContain("can't be set per language")
  })

  it('reports invalid JSON and non-objects', () => {
    expect(parseEditorSettingsJson('{').raw).toBeNull()
    expect(parseEditorSettingsJson('[]').issues[0]).toContain('object')
    expect(parseEditorSettingsJson('  ')).toEqual({ values: {}, issues: [], raw: {} })
  })
})

describe('language overrides', () => {
  it('parses VS Code override keys', () => {
    expect(parseLanguageOverrideKey('[python]')).toEqual(['python'])
    expect(parseLanguageOverrideKey('[javascript][typescript]')).toEqual(['javascript', 'typescript'])
    expect(parseLanguageOverrideKey('editor.fontSize')).toBeNull()
  })

  it('layers language blocks over top-level settings', () => {
    const values = { 'editor.tabSize': 2, '[python]': { 'editor.tabSize': 4 }, '[javascript][typescript]': { 'editor.tabSize': 3 } }
    expect(settingsForLanguage(values, 'python')['editor.tabSize']).toBe(4)
    expect(settingsForLanguage(values, 'typescript')['editor.tabSize']).toBe(3)
    expect(settingsForLanguage(values, 'go')['editor.tabSize']).toBe(2)
    expect(getEditorSetting(values, 'editor.insertSpaces', true, 'python')).toBe(true)
  })
})

describe('monacoOptionsFor', () => {
  it('maps VS Code names onto Monaco editor and model options', () => {
    const options = monacoOptionsFor({
      'editor.fontSize': 16,
      'editor.fontFamily': 'Fira Code',
      'editor.minimap.enabled': false,
      'editor.wordWrap': 'on',
      'editor.lineNumbers': 'relative',
      'editor.rulers': [80],
      'editor.wordBasedSuggestions': false,
      'editor.tabSize': 2,
      'editor.insertSpaces': false,
      'editor.formatOnSave': true,
      'files.autoSave': 'afterDelay',
      '[markdown]': { 'editor.wordWrap': 'off' },
    })
    expect(options.editor).toMatchObject({
      fontSize: 16, fontFamily: 'Fira Code', wordWrap: 'on', lineNumbers: 'relative', rulers: [80], wordBasedSuggestions: 'off',
      minimap: { enabled: false, renderCharacters: false },
    })
    expect(options.editor).not.toHaveProperty('tabSize')
    expect(options.editor).not.toHaveProperty('autoSave')
    expect(options.model).toEqual({ tabSize: 2, insertSpaces: false, trimAutoWhitespace: true, detectIndentation: true })
    expect(options.formatOnSave).toBe(true)
    expect(monacoOptionsFor({ 'editor.wordWrap': 'on', '[markdown]': { 'editor.wordWrap': 'off' } }, 'markdown').editor.wordWrap).toBe('off')
  })

  it('keeps the app defaults when nothing is set', () => {
    const options = monacoOptionsFor({})
    expect(options.editor).toMatchObject({ fontSize: 13, lineNumbers: 'on', minimap: { enabled: true } })
    expect(options.formatOnSave).toBe(false)
  })

  it('does not mark the punctuation of a Chinese text as suspicious, but still marks look-alike letters', () => {
    const allowed = (monacoOptionsFor({}).editor.unicodeHighlight as { allowedCharacters: Record<string, true> }).allowedCharacters
    for (const sign of '，：；！？（）') expect(allowed[sign]).toBe(true)
    expect(allowed['\u0430']).toBeUndefined() // the Cyrillic letter that looks like a Latin "a"
    // Each call has an object of its own, as with the minimap
    expect(monacoOptionsFor({}).editor.unicodeHighlight).not.toBe(monacoOptionsFor({}).editor.unicodeHighlight)
  })

  it('turns the suggestions while typing off for one language, and says that they are on for every other', () => {
    const { values, issues } = parseEditorSettingsJson('{ "[markdown]": { "editor.inlineSuggest.enabled": false } }')
    expect(issues).toEqual([])
    expect(monacoOptionsFor(values, 'markdown').editor.inlineSuggest).toEqual({ enabled: false })
    expect(monacoOptionsFor(values, 'python').editor.inlineSuggest).toEqual({ enabled: true })
  })
})

describe('on-save transforms', () => {
  it('trims trailing whitespace and final newlines and adds one', () => {
    const all = { trimTrailingWhitespace: true, insertFinalNewline: true, trimFinalNewlines: true }
    expect(applySaveTransforms('a  \nb\t\n\n\n', all)).toBe('a\nb\n')
    expect(applySaveTransforms('a', all)).toBe('a\n')
    expect(applySaveTransforms('a  ', { trimTrailingWhitespace: false, insertFinalNewline: false, trimFinalNewlines: false })).toBe('a  ')
    expect(applySaveTransforms('', all)).toBe('')
  })
})

describe('auto save and terminal settings', () => {
  it('reads auto save with defaults', () => {
    expect(autoSaveFor({})).toEqual({ mode: 'off', delayMs: 1000 })
    expect(autoSaveFor({ 'files.autoSave': 'afterDelay', 'files.autoSaveDelay': 300 })).toEqual({ mode: 'afterDelay', delayMs: 300 })
  })

  it('maps terminal.integrated.* to xterm options', () => {
    expect(terminalSettingsFor({
      'terminal.integrated.fontSize': 15,
      'terminal.integrated.fontFamily': 'Menlo',
      'terminal.integrated.cursorStyle': 'line',
      'terminal.integrated.cursorBlinking': false,
    })).toEqual({ fontSize: 15, fontFamily: 'Menlo', cursorStyle: 'bar', cursorBlink: false })
    expect(terminalSettingsFor({ 'terminal.integrated.fontFamily': '' })).toEqual({})
  })
})

describe('the head of the file', () => {
  it('names a language server as the file takes it', () => {
    const text = serializeEditorSettings({})
    expect(text).toContain(LANGUAGE_SERVERS_EXAMPLE)
    const line = text.split('\n').find(each => each.includes('languageServers.servers'))!
    const { values, issues } = parseEditorSettingsJson(`{ ${line.replace(/^\/\/\s*/, '')} }`)
    expect(issues).toEqual([])
    expect(values['languageServers.servers']).toEqual([{ command: 'csharp-ls', args: ['server', '--stdio'], languages: ['csharp'], extensions: ['.cs'] }])
  })
})

describe('editor-settings.json storage', () => {
  it('updates, resets, imports and refuses to overwrite a broken file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'editor-settings-'))
    try {
      const path = getEditorSettingsPath(dir)
      expect(loadEditorSettingsState(path)).toEqual({ path, values: {}, issues: [], editable: true })
      expect(updateEditorSetting('editor.fontSize', 18, undefined, path).values).toEqual({ 'editor.fontSize': 18 })
      expect(updateEditorSetting('editor.tabSize', 4, 'python', path).values).toEqual({ 'editor.fontSize': 18, '[python]': { 'editor.tabSize': 4 } })
      expect(() => updateEditorSetting('editor.fontSize', 'big', undefined, path)).toThrow()
      expect(updateEditorSetting('editor.fontSize', undefined, undefined, path).values).toEqual({ '[python]': { 'editor.tabSize': 4 } })
      importEditorSettings({ 'editor.wordWrap': 'on', '[python]': { 'editor.insertSpaces': true } }, path)
      expect(loadEditorSettingsState(path).values).toEqual({ 'editor.wordWrap': 'on', '[python]': { 'editor.tabSize': 4, 'editor.insertSpaces': true } })
      expect(readFileSync(path, 'utf-8').startsWith('//')).toBe(true)

      writeFileSync(path, '{ "editor.fontSize": ')
      expect(() => updateEditorSetting('editor.fontSize', 12, undefined, path)).toThrow()
      expect(readFileSync(path, 'utf-8')).toBe('{ "editor.fontSize": ')
      ensureEditorSettingsFile(path)
      expect(readFileSync(path, 'utf-8')).toBe('{ "editor.fontSize": ')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
