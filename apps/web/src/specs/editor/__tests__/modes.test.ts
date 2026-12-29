/**
 * SPC-03 step 4: the modes each person gets, against the project roles of SPC-01 (their `allowed` lists, read from
 * docs/specs/roles.md, which SPC-01 keeps equal to the server's matrix), a locked document, the socket's read-only
 * reasons and the kill switch; the remembered choice and the shortcuts.
 */
import { describe, expect, test } from 'bun:test'
import type { SpecsRole } from '@nexgile/platform-client'
import { ALLOWED } from '../../__tests__/fixtures'
import { availableModes, defaultMode, editingWithheldBecause, isSaveShortcut, modeOfShortcut, nextMode, rememberedMode, rememberMode, usableModes, type ModeFacts } from '../modes'

const allowedOf = (role: SpecsRole) => ALLOWED[role] as readonly string[]

function facts(role: SpecsRole, extra: Partial<ModeFacts> = {}): ModeFacts {
  return { allowed: allowedOf(role), locked: false, readOnlyReason: null, canWrite: true, featureOff: false, suggestReady: false, ...extra }
}

describe('modes by role', () => {
  test('owners, admins and editors get Editing, Suggesting (coming soon before SPC-04) and Viewing', () => {
    for (const role of ['owner', 'admin', 'editor'] as const) {
      expect(availableModes(facts(role))).toEqual([
        { mode: 'editing', disabled: null },
        { mode: 'suggesting', disabled: 'comingSoon' },
        { mode: 'viewing', disabled: null },
      ])
      expect(defaultMode(facts(role), null)).toBe('editing')
    }
  })

  test('a commenter gets Suggesting and Viewing only; Suggesting is the default once SPC-04 registered it', () => {
    const commenter = facts('commenter', { canWrite: false, readOnlyReason: 'role' })
    expect(availableModes(commenter).map(o => o.mode)).toEqual(['suggesting', 'viewing'])
    expect(defaultMode(commenter, null)).toBe('viewing')
    expect(defaultMode({ ...commenter, suggestReady: true }, null)).toBe('suggesting')
  })

  test('a viewer gets Viewing only', () => {
    expect(availableModes(facts('viewer', { canWrite: false, readOnlyReason: 'role' }))).toEqual([{ mode: 'viewing', disabled: null }])
  })

  test('on an approved document an editor gets Suggesting and Viewing only, and is told why', () => {
    const locked = facts('editor', { locked: true })
    expect(availableModes(locked).map(o => o.mode)).toEqual(['suggesting', 'viewing'])
    expect(editingWithheldBecause(locked)).toBe('locked')
    expect(editingWithheldBecause(facts('editor', { readOnlyReason: 'locked', canWrite: false }))).toBe('locked')
  })

  test('the record of a switch-over is only viewed: nobody could take a suggestion in (RPL-5)', () => {
    expect(availableModes(facts('owner', { locked: true, record: true, suggestReady: true })).map(o => o.mode)).toEqual(['viewing'])
    expect(nextMode('suggesting', facts('owner', { locked: true, record: true, suggestReady: true }), 'suggesting')).toBe('viewing')
  })

  test('the kill switch and a rights change take Editing away whatever the role', () => {
    expect(usableModes(facts('owner', { featureOff: true }))).toEqual(['viewing'])
    expect(availableModes(facts('owner', { featureOff: true })).map(o => o.mode)).toEqual(['suggesting', 'viewing'])
    // Suggesting stays once SPC-04 is there: it suggests through SPC-04's API while the live document is read-only
    expect(usableModes(facts('commenter', { featureOff: true, suggestReady: true }))).toEqual(['suggesting', 'viewing'])
    expect(usableModes(facts('owner', { featureOff: true, suggestReady: true }))).toEqual(['suggesting', 'viewing'])
    expect(editingWithheldBecause(facts('owner', { readOnlyReason: 'feature_disabled', canWrite: false }))).toBe('featureOff')
    expect(usableModes(facts('editor', { readOnlyReason: 'rights_changed', canWrite: false }))).toEqual(['viewing'])
    expect(editingWithheldBecause(facts('editor', { readOnlyReason: 'rights_changed', canWrite: false }))).toBe('rights')
    // a role without document.edit is not "withheld": it never had it
    expect(editingWithheldBecause(facts('viewer', { locked: true }))).toBeNull()
  })

  test('a demotion moves an editor out of Editing at once; a still usable mode stays', () => {
    expect(nextMode('editing', facts('editor', { readOnlyReason: 'rights_changed', canWrite: false }), null)).toBe('viewing')
    expect(nextMode('viewing', facts('editor'), 'viewing')).toBe('viewing')
    expect(nextMode('editing', facts('editor'), null)).toBe('editing')
  })

  test('who was only left with Viewing writes again once they may; Suggesting never turns into Editing by itself', () => {
    const ready = facts('editor', { suggestReady: true })
    expect(nextMode('viewing', ready, null)).toBe('editing')
    expect(nextMode('viewing', ready, 'editing')).toBe('editing')
    expect(nextMode('viewing', ready, 'suggesting')).toBe('suggesting')
    expect(nextMode('viewing', facts('commenter', { canWrite: false, suggestReady: true }), null)).toBe('suggesting')
    // they chose to read, or still may not write
    expect(nextMode('viewing', ready, 'viewing')).toBe('viewing')
    expect(nextMode('viewing', facts('viewer', { canWrite: false, suggestReady: true }), null)).toBe('viewing')
    // the kill switch left them Suggesting: what they type stays a suggestion when it is back on
    expect(nextMode('suggesting', ready, null)).toBe('suggesting')
  })
})

describe('the remembered mode', () => {
  test('wins while it is usable, and is per person and document', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    rememberMode('u1', 'd1', 'viewing', storage)
    expect(rememberedMode('u1', 'd1', storage)).toBe('viewing')
    expect(rememberedMode('u2', 'd1', storage)).toBeNull()
    expect(rememberedMode('u1', 'd2', storage)).toBeNull()
    expect(defaultMode(facts('editor'), 'viewing')).toBe('viewing')
    // not usable any more: the default
    expect(defaultMode(facts('viewer', { canWrite: false }), 'editing')).toBe('viewing')
  })

  test('a storage that throws or holds rubbish gives none, and a refused write is ignored', () => {
    const throwing = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('full') } }
    expect(rememberedMode('u1', 'd1', throwing)).toBeNull()
    expect(() => rememberMode('u1', 'd1', 'editing', throwing)).not.toThrow()
    expect(rememberedMode('u1', 'd1', { getItem: () => 'drafting' })).toBeNull()
    expect(rememberedMode('u1', 'd1', null)).toBeNull()
  })
})

describe('shortcuts', () => {
  const key = (code: string, mods: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>>) => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods })

  test('Ctrl+Alt+E, S, V elsewhere and Cmd+Alt on macOS', () => {
    expect(modeOfShortcut(key('KeyE', { ctrlKey: true, altKey: true }), false)).toBe('editing')
    expect(modeOfShortcut(key('KeyS', { ctrlKey: true, altKey: true }), false)).toBe('suggesting')
    expect(modeOfShortcut(key('KeyV', { ctrlKey: true, altKey: true }), false)).toBe('viewing')
    expect(modeOfShortcut(key('KeyV', { metaKey: true, altKey: true }), true)).toBe('viewing')
  })

  test('other combinations are not mode shortcuts', () => {
    expect(modeOfShortcut(key('KeyV', { ctrlKey: true }), false)).toBeNull()
    expect(modeOfShortcut(key('KeyV', { ctrlKey: true, altKey: true, shiftKey: true }), false)).toBeNull()
    expect(modeOfShortcut(key('KeyV', { metaKey: true, altKey: true }), false)).toBeNull()
    expect(modeOfShortcut(key('KeyV', { ctrlKey: true, altKey: true }), true)).toBeNull()
    expect(modeOfShortcut(key('KeyX', { ctrlKey: true, altKey: true }), false)).toBeNull()
  })
})

describe('Ctrl+S', () => {
  const press = (key: string, code: string, held: Partial<KeyboardEvent> = { ctrlKey: true }) => ({ key, code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...held })
  test('is the letter of the keyboard, or the key in its place where the letters are of another script', () => {
    expect(isSaveShortcut(press('s', 'KeyS'), false)).toBe(true)
    expect(isSaveShortcut(press('S', 'KeyS'), false)).toBe(true)
    // Dvorak: the S is elsewhere, and the key of the S writes an O
    expect(isSaveShortcut(press('s', 'Semicolon'), false)).toBe(true)
    expect(isSaveShortcut(press('o', 'KeyS'), false)).toBe(false)
    // Russian and Greek
    expect(isSaveShortcut(press('ы', 'KeyS'), false)).toBe(true)
    expect(isSaveShortcut(press('σ', 'KeyS'), false)).toBe(true)
  })
  test('is Cmd+S on macOS, and nothing with Shift or Alt', () => {
    expect(isSaveShortcut(press('s', 'KeyS', { metaKey: true }), true)).toBe(true)
    expect(isSaveShortcut(press('s', 'KeyS'), true)).toBe(false)
    expect(isSaveShortcut(press('s', 'KeyS', { metaKey: true }), false)).toBe(false)
    expect(isSaveShortcut(press('s', 'KeyS', { ctrlKey: true, altKey: true }), false)).toBe(false)
    expect(isSaveShortcut(press('S', 'KeyS', { ctrlKey: true, shiftKey: true }), false)).toBe(false)
    expect(isSaveShortcut(press('s', 'KeyS', {}), false)).toBe(false)
  })
})
