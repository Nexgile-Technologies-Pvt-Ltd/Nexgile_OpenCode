import { describe, expect, it } from 'bun:test'
import {
  applyKeybindingChange,
  normalizeHotkey,
  parseKeybindingsJson,
  readKeybindingsText,
  resolveOverrides,
  serializeKeybindings,
  stripJsonComments,
  toElectronAccelerator,
} from '../format'

// KR-17: user-customizable keybindings stored as a VS Code style keybindings.json

describe('normalizeHotkey', () => {
  const ok = (input: string) => {
    const result = normalizeHotkey(input)
    if (!result.ok) throw new Error(`expected ${input} to parse: ${result.error}`)
    return result.hotkey
  }

  it('lowercases and orders modifiers as mod, ctrl, alt, shift', () => {
    expect(ok('Shift+Mod+K')).toBe('mod+shift+k')
    expect(ok('shift+alt+ctrl+cmd+x')).toBe('mod+ctrl+alt+shift+x')
  })

  it('maps platform modifier aliases onto mod/ctrl/alt', () => {
    expect(ok('cmd+n')).toBe('mod+n')
    expect(ok('CmdOrCtrl+N')).toBe('mod+n')
    expect(ok('meta+n')).toBe('mod+n')
    expect(ok('control+n')).toBe('ctrl+n')
    expect(ok('option+n')).toBe('alt+n')
  })

  it('accepts named keys, aliases and VS Code scan codes', () => {
    expect(ok('mod+esc')).toBe('mod+escape')
    expect(ok('mod+ArrowLeft')).toBe('mod+left')
    expect(ok('ctrl+[BracketLeft]')).toBe('ctrl+[')
    expect(ok('ctrl+[KeyA]')).toBe('ctrl+a')
    expect(ok('ctrl+[Digit3]')).toBe('ctrl+3')
    expect(ok('mod+,')).toBe('mod+,')
    expect(ok('shift+tab')).toBe('shift+tab')
    expect(ok('F5')).toBe('f5')
    expect(ok('  mod+/  ')).toBe('mod+/')
  })

  it('rejects chords, modifier-only, unknown and multiple keys', () => {
    expect(normalizeHotkey('ctrl+k ctrl+c')).toMatchObject({ ok: false, error: expect.stringContaining('chords') })
    expect(normalizeHotkey('mod+shift')).toMatchObject({ ok: false })
    expect(normalizeHotkey('mod+banana')).toMatchObject({ ok: false, error: expect.stringContaining('banana') })
    expect(normalizeHotkey('mod+a+b')).toMatchObject({ ok: false })
    expect(normalizeHotkey('mod++')).toMatchObject({ ok: false })
    expect(normalizeHotkey('')).toMatchObject({ ok: false })
  })
})

describe('stripJsonComments', () => {
  it('removes line and block comments and trailing commas but not string contents', () => {
    const text = `// header
[
  /* block */ { "key": "mod+/", "command": "app.x // not a comment", }, // trailing
]`
    expect(JSON.parse(stripJsonComments(text))).toEqual([{ key: 'mod+/', command: 'app.x // not a comment' }])
  })

  it('keeps escaped quotes inside strings', () => {
    expect(JSON.parse(stripJsonComments('["a \\" // b", ]'))).toEqual(['a " // b'])
  })
})

describe('parseKeybindingsJson', () => {
  it('treats an empty file as no entries', () => {
    expect(parseKeybindingsJson('  ')).toEqual({ raw: [], entries: [], issues: [] })
  })

  it('reports invalid JSON and non-arrays without entries', () => {
    expect(parseKeybindingsJson('[{').raw).toBeNull()
    expect(parseKeybindingsJson('[{').issues[0]).toContain('not valid JSON')
    expect(parseKeybindingsJson('{"key":"a"}').issues[0]).toContain('array')
  })

  it('skips malformed items with an issue and keeps the rest', () => {
    const parsed = parseKeybindingsJson('[1, {"key": "mod+k"}, {"key": 3, "command": "a"}, {"key": "mod+k", "command": " app.newChat ", "when": "x"}]')
    expect(parsed.entries).toEqual([{ key: 'mod+k', command: 'app.newChat', when: 'x' }])
    expect(parsed.issues).toHaveLength(3)
    expect(parsed.raw).toHaveLength(4)
  })
})

describe('resolveOverrides', () => {
  it('rebinds with the last positive entry', () => {
    const { overrides } = resolveOverrides([
      { key: 'mod+j', command: 'app.newChat' },
      { key: 'mod+k', command: 'app.newChat' },
    ])
    expect(overrides).toEqual({ 'app.newChat': 'mod+k' })
  })

  it('unbinds with "-command" or an empty key', () => {
    const { overrides } = resolveOverrides([
      { key: 'mod+f', command: '-app.search' },
      { key: '', command: 'app.toggleTheme' },
    ])
    expect(overrides).toEqual({ 'app.search': null, 'app.toggleTheme': null })
  })

  it('lets a positive entry win over a removal in either order (VS Code rebind idiom)', () => {
    expect(resolveOverrides([
      { key: 'mod+n', command: '-app.newChat' },
      { key: 'mod+k', command: 'app.newChat' },
    ]).overrides).toEqual({ 'app.newChat': 'mod+k' })
    expect(resolveOverrides([
      { key: 'mod+k', command: 'app.newChat' },
      { key: 'mod+n', command: '-app.newChat' },
    ]).overrides).toEqual({ 'app.newChat': 'mod+k' })
  })

  it('reports invalid keys and ignores them', () => {
    const { overrides, issues } = resolveOverrides([{ key: 'ctrl+k ctrl+c', command: 'app.newChat' }])
    expect(overrides).toEqual({})
    expect(issues[0]).toContain('app.newChat')
  })
})

describe('applyKeybindingChange', () => {
  const raw = [
    { key: 'mod+j', command: 'app.newChat' },
    { key: 'mod+n', command: '-app.newChat' },
    { key: 'mod+l', command: 'app.search', when: 'foo' },
    'garbage',
  ]

  it('replaces every entry for the command and keeps the others as written', () => {
    expect(applyKeybindingChange(raw, 'app.newChat', { kind: 'set', key: 'Cmd+Shift+K' })).toEqual([
      { key: 'mod+l', command: 'app.search', when: 'foo' },
      'garbage',
      { key: 'mod+shift+k', command: 'app.newChat' },
    ])
  })

  it('writes a VS Code style removal when unbinding', () => {
    expect(applyKeybindingChange([], 'app.search', { kind: 'unbind', defaultKey: 'mod+f' })).toEqual([
      { key: 'mod+f', command: '-app.search' },
    ])
    expect(applyKeybindingChange([], 'app.search', { kind: 'unbind' })).toEqual([{ key: '', command: '-app.search' }])
  })

  it('drops the command on reset', () => {
    expect(applyKeybindingChange(raw, 'app.newChat', { kind: 'reset' })).toHaveLength(2)
  })

  it('throws on an invalid key', () => {
    expect(() => applyKeybindingChange([], 'app.newChat', { kind: 'set', key: 'mod+' })).toThrow()
  })
})

describe('serializeKeybindings', () => {
  it('round-trips through the parser', () => {
    const raw = [{ key: 'mod+shift+k', command: 'app.newChat' }, { key: 'mod+f', command: '-app.search' }]
    const text = serializeKeybindings(raw)
    expect(text.startsWith('//')).toBe(true)
    const read = readKeybindingsText(text)
    expect(read.raw).toEqual(raw)
    expect(read.overrides).toEqual({ 'app.newChat': 'mod+shift+k', 'app.search': null })
    expect(read.issues).toEqual([])
  })
})

describe('toElectronAccelerator', () => {
  it('converts canonical hotkeys', () => {
    expect(toElectronAccelerator('mod+shift+[', true)).toBe('CmdOrCtrl+Shift+[')
    expect(toElectronAccelerator('mod+left', true)).toBe('CmdOrCtrl+Left')
    expect(toElectronAccelerator('ctrl+k', true)).toBe('Ctrl+K')
    expect(toElectronAccelerator('mod+ctrl+k', false)).toBe('CmdOrCtrl+K')
    expect(toElectronAccelerator('escape', false)).toBe('Esc')
  })
})
