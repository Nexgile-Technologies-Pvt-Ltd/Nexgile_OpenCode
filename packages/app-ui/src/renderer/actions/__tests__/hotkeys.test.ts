import { describe, expect, it } from 'bun:test'
import {
  formatHotkeyDisplay,
  formatHotkeyKeys,
  hotkeyFromKeyboardEvent,
  hotkeysEqual,
  matchesHotkey,
  platformHotkey,
  type HotkeyEvent,
  writesInTextFields,
} from '../hotkeys'
import { actions } from '../definitions'
import { normalizeHotkey } from '@nexgile/shared/keybindings'

// KR-17: rebound shortcuts are recorded, matched and displayed from canonical hotkey strings

function key(init: Partial<HotkeyEvent> & { key: string }): HotkeyEvent {
  return { code: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...init }
}

describe('matchesHotkey', () => {
  it('uses Cmd for mod on macOS and Ctrl elsewhere', () => {
    expect(matchesHotkey(key({ key: 'n', code: 'KeyN', metaKey: true }), 'mod+n', true)).toBe(true)
    expect(matchesHotkey(key({ key: 'n', code: 'KeyN', ctrlKey: true }), 'mod+n', true)).toBe(false)
    expect(matchesHotkey(key({ key: 'n', code: 'KeyN', ctrlKey: true }), 'mod+n', false)).toBe(true)
  })

  it('requires exact modifiers', () => {
    expect(matchesHotkey(key({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }), 'mod+shift+k', false)).toBe(true)
    expect(matchesHotkey(key({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }), 'mod+k', false)).toBe(false)
    expect(matchesHotkey(key({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true }), 'mod+k', false)).toBe(false)
  })

  it('distinguishes Control from Command on macOS and folds ctrl into mod elsewhere', () => {
    expect(matchesHotkey(key({ key: 'k', code: 'KeyK', ctrlKey: true }), 'ctrl+k', true)).toBe(true)
    expect(matchesHotkey(key({ key: 'k', code: 'KeyK', metaKey: true }), 'ctrl+k', true)).toBe(false)
    expect(matchesHotkey(key({ key: 'k', code: 'KeyK', ctrlKey: true }), 'ctrl+k', false)).toBe(true)
  })

  it('matches punctuation and shifted digits by physical key', () => {
    expect(matchesHotkey(key({ key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true }), 'mod+shift+[', true)).toBe(true)
    expect(matchesHotkey(key({ key: '?', code: 'Slash', ctrlKey: true, shiftKey: true }), 'mod+shift+/', false)).toBe(true)
    expect(matchesHotkey(key({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }), 'mod+shift+1', false)).toBe(true)
  })

  it('matches letters by character so AZERTY Cmd+A never triggers a Cmd+Q binding', () => {
    expect(matchesHotkey(key({ key: 'a', code: 'KeyQ', metaKey: true }), 'mod+q', true)).toBe(false)
    expect(matchesHotkey(key({ key: 'a', code: 'KeyQ', metaKey: true }), 'mod+a', true)).toBe(true)
  })

  it('matches a letter by its place on a keyboard of another script, and a digit where it needs Shift', () => {
    for (const letter of ['л', 'Л', 'κ', 'ل']) expect([letter, matchesHotkey(key({ key: letter, code: 'KeyK', ctrlKey: true }), 'mod+k', false)]).toEqual([letter, true])
    expect(matchesHotkey(key({ key: 'л', code: 'KeyK', ctrlKey: true }), 'mod+j', false)).toBe(false)
    // older browsers report AltGr as Ctrl and Alt: a Polish person types ą with it
    expect(matchesHotkey(key({ key: 'ą', code: 'KeyA', ctrlKey: true, altKey: true }), 'mod+alt+a', false)).toBe(false)
    // 1 stands on the second row of a French keyboard only together with Shift
    const one = key({ key: '&', code: 'Digit1', ctrlKey: true })
    expect(matchesHotkey(one, 'mod+1', false)).toBe(true)
    expect(hotkeyFromKeyboardEvent(one, false)).toBe('mod+1')
    expect(matchesHotkey(key({ key: '2', code: 'Digit1', ctrlKey: true }), 'mod+1', false)).toBe(false)
  })

  it('leaves the zoom of the browser alone where "-" and "+" stand at the places of "/" and "]"', () => {
    // German, Spanish, Italian, Swedish …: Ctrl and "-" makes the page smaller, and did open the list of the shortcuts
    expect(matchesHotkey(key({ key: '-', code: 'Slash', ctrlKey: true }), 'mod+/', false)).toBe(false)
    expect(matchesHotkey(key({ key: '+', code: 'BracketRight', metaKey: true }), 'mod+]', true)).toBe(false)
    // "/" is Shift+7 there
    expect(matchesHotkey(key({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true }), 'mod+/', false)).toBe(true)
    expect(matchesHotkey(key({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true }), 'mod+7', false)).toBe(false)
    // the others stay where their place is, and so does a shortcut that is named after the sign
    expect(matchesHotkey(key({ key: 'ü', code: 'BracketLeft', ctrlKey: true }), 'mod+[', false)).toBe(true)
    expect(matchesHotkey(key({ key: '/', code: 'Slash', ctrlKey: true }), 'mod+/', false)).toBe(true)
    expect(matchesHotkey(key({ key: '?', code: 'Slash', ctrlKey: true, shiftKey: true }), 'mod+/', false)).toBe(false)
    expect(matchesHotkey(key({ key: '-', code: 'Minus', ctrlKey: true }), 'mod+-', false)).toBe(true)
    expect(matchesHotkey(key({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }), 'mod+shift+=', false)).toBe(true)
    // whoever records such a key gets a shortcut that works, or none
    for (const [press, hotkey] of [
      [key({ key: '-', code: 'Slash', ctrlKey: true, altKey: true }), 'mod+alt+-'],
      [key({ key: '-', code: 'Slash', ctrlKey: true }), 'mod+-'],
      [key({ key: '+', code: 'BracketRight', ctrlKey: true, altKey: true }), 'mod+alt+]'],
      [key({ key: '+', code: 'BracketRight', ctrlKey: true }), null],
    ] as const) {
      expect(hotkeyFromKeyboardEvent(press, false)).toBe(hotkey)
      if (hotkey) expect([hotkey, matchesHotkey(press, hotkey, false)]).toEqual([hotkey, true])
    }
  })

  it('matches Option+letter on macOS although the character changes', () => {
    expect(matchesHotkey(key({ key: 'å', code: 'KeyA', altKey: true, metaKey: true }), 'mod+alt+a', true)).toBe(true)
  })
})

describe('hotkeyFromKeyboardEvent', () => {
  it('ignores modifier-only presses', () => {
    expect(hotkeyFromKeyboardEvent(key({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), false)).toBeNull()
    expect(hotkeyFromKeyboardEvent(key({ key: 'Meta', code: 'MetaLeft', metaKey: true }), true)).toBeNull()
  })

  it('records canonical hotkeys', () => {
    expect(hotkeyFromKeyboardEvent(key({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }), false)).toBe('mod+shift+k')
    expect(hotkeyFromKeyboardEvent(key({ key: 'k', code: 'KeyK', metaKey: true, ctrlKey: true }), true)).toBe('mod+ctrl+k')
    expect(hotkeyFromKeyboardEvent(key({ key: '?', code: 'Slash', ctrlKey: true, shiftKey: true }), false)).toBe('mod+shift+/')
    expect(hotkeyFromKeyboardEvent(key({ key: 'Tab', code: 'Tab', shiftKey: true }), false)).toBe('shift+tab')
    expect(hotkeyFromKeyboardEvent(key({ key: 'ArrowLeft', code: 'ArrowLeft', metaKey: true }), true)).toBe('mod+left')
    expect(hotkeyFromKeyboardEvent(key({ key: 'F5', code: 'F5' }), false)).toBe('f5')
    expect(hotkeyFromKeyboardEvent(key({ key: 'å', code: 'KeyA', altKey: true }), true)).toBe('alt+a')
  })

  it('records a hotkey that then matches the same key press', () => {
    const events = [
      key({ key: 'j', code: 'KeyJ', ctrlKey: true, shiftKey: true }),
      key({ key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true }),
      key({ key: '@', code: 'Digit2', ctrlKey: true, shiftKey: true }),
    ]
    for (const event of events) {
      const hotkey = hotkeyFromKeyboardEvent(event, false)!
      expect(matchesHotkey(event, hotkey, false)).toBe(true)
    }
  })
})

describe('writesInTextFields (#1807)', () => {
  it('is true for the keys that write, delete or move the cursor, alone or with Shift', () => {
    for (const hotkey of ['m', 'shift+m', '7', ',', 'space', 'enter', 'backspace', 'shift+left', 'home']) {
      expect({ hotkey, writes: writesInTextFields(hotkey) }).toEqual({ hotkey, writes: true })
    }
  })

  it('is false with Ctrl, Cmd or Alt, and for keys that write nothing', () => {
    for (const hotkey of ['mod+m', 'ctrl+m', 'alt+m', 'mod+shift+m', 'f5', 'shift+f5', 'escape', 'shift+tab', 'pagedown']) {
      expect({ hotkey, writes: writesInTextFields(hotkey) }).toEqual({ hotkey, writes: false })
    }
  })
})

describe('display', () => {
  it('formats keycaps per platform', () => {
    expect(formatHotkeyKeys('mod+shift+k', true)).toEqual(['⌘', '⇧', 'K'])
    expect(formatHotkeyKeys('mod+shift+k', false)).toEqual(['Ctrl', 'Shift', 'K'])
    expect(formatHotkeyDisplay('mod+n', true)).toBe('⌘N')
    expect(formatHotkeyDisplay('mod+n', false)).toBe('Ctrl+N')
    expect(formatHotkeyDisplay('ctrl+mod+k', false)).toBe('Ctrl+K')
    expect(formatHotkeyDisplay('mod+ctrl+k', true)).toBe('⌘⌃K')
  })
})

describe('platformHotkey / hotkeysEqual', () => {
  it('treats ctrl as mod off macOS', () => {
    expect(platformHotkey('ctrl+shift+k', false)).toBe('mod+shift+k')
    expect(platformHotkey('ctrl+shift+k', true)).toBe('ctrl+shift+k')
    expect(hotkeysEqual('ctrl+k', 'mod+k', false)).toBe(true)
    expect(hotkeysEqual('ctrl+k', 'mod+k', true)).toBe(false)
  })
})

describe('action definitions', () => {
  it('every action (including the Editor ones) has a canonical (or no) default hotkey, so all can be rebound and reset', () => {
    const all = Object.values(actions)
    for (const id of ['view.toggleWorkbench', 'editor.addSelectionToChat', 'editor.newChatWithSelection', 'editor.splitRight']) {
      expect(all.map(a => a.id as string)).toContain(id)
    }
    for (const action of all) {
      if (action.defaultHotkey === null) continue
      const result = normalizeHotkey(action.defaultHotkey)
      expect(result).toEqual({ ok: true, hotkey: action.defaultHotkey })
    }
  })
})
