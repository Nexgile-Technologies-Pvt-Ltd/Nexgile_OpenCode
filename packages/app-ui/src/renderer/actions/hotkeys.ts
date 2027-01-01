/**
 * Hotkey strings ("mod+shift+k") against keyboard events and for display.
 *
 * Canonical strings come from @nexgile/shared/keybindings (normalizeHotkey): modifiers in the order
 * mod, ctrl, alt, shift, then one key. `mod` is Cmd on macOS and Ctrl elsewhere; `ctrl` is the
 * Control key on macOS and the same as `mod` on other platforms.
 */

import { latinOf } from '@nexgile/ui/letter-key'
import { normalizeHotkey } from '@nexgile/shared/keybindings'
import { isMac } from '@/lib/platform'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

/** The parts of a KeyboardEvent the helpers read (so tests can pass plain objects). */
export type HotkeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>

/** Keys matched by physical position (KeyboardEvent.code): their characters vary by layout and Shift. */
const KEY_CODES: Record<string, string> = {
  '[': 'BracketLeft',
  ']': 'BracketRight',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Backquote',
  '-': 'Minus',
  '=': 'Equal',
  '\\': 'Backslash',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  escape: 'Escape',
  tab: 'Tab',
  enter: 'Enter',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
}

const CODE_KEYS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(KEY_CODES).map(([key, code]) => [code, key])),
  NumpadEnter: 'enter',
}

/** The hotkey as this platform sees it: off macOS, `ctrl` is the same key as `mod`. */
export function platformHotkey(hotkey: string, mac: boolean = isMac): string {
  const parts = hotkey.toLowerCase().split('+')
  if (mac || !parts.includes('ctrl')) return parts.join('+')
  const key = parts.pop()!
  const modifiers = [...new Set(parts.map(part => (part === 'ctrl' ? 'mod' : part)))]
  return [...['mod', 'alt', 'shift'].filter(m => modifiers.includes(m)), key].join('+')
}

/** Whether two hotkeys are the same keys on this platform (for conflict detection). */
export function hotkeysEqual(a: string, b: string, mac: boolean = isMac): boolean {
  return platformHotkey(a, mac) === platformHotkey(b, mac)
}

/**
 * The places of "/" and "]" hold "-" and "+" on most keyboards of Europe. With Ctrl these two are the browser's zoom,
 * and no shortcut that is named after the place. On an American one "+" is Shift and "=".
 */
const isZoom = (e: HotkeyEvent, key: string | undefined, mac: boolean): boolean =>
  (mac ? e.metaKey : e.ctrlKey) && !e.altKey && e.key !== key && (e.key === '-' || (e.key === '+' && key !== '='))

export function matchesHotkey(e: HotkeyEvent, hotkey: string, mac: boolean = isMac): boolean {
  const parts = platformHotkey(hotkey, mac).split('+')
  const key = parts[parts.length - 1]!
  const needsMod = parts.includes('mod')
  const needsCtrl = parts.includes('ctrl')
  const needsShift = parts.includes('shift')
  const needsAlt = parts.includes('alt')

  const modPressed = mac ? e.metaKey : e.ctrlKey
  const specialCode = KEY_CODES[key]

  let keyMatches: boolean
  // "/" is Shift+7 on a German keyboard: whoever presses what the shortcut is called means it
  const isTypedWithShift = key.length === 1 && specialCode !== undefined && e.key === key && e.code !== specialCode
  if (specialCode) {
    keyMatches = isTypedWithShift || (e.code === specialCode && !isZoom(e, key, mac)) || (key === 'enter' && e.code === 'NumpadEnter')
  } else {
    // Letters and digits match the logical key, so Cmd+A on AZERTY never fires a Cmd+Q binding
    // (mixing in physical codes would). Three exceptions where the character changes but the key
    // doesn't: a digit ("!" for Shift+1, and "&" for 1 on AZERTY), a letter of another script
    // ("л" for K on a Russian keyboard; not with Alt, for AltGr+A types "ą" on a Polish one), and Option+letter on macOS ("å" for A).
    keyMatches = e.key.toLowerCase() === key
      || (/^[0-9]$/.test(key) && e.code === `Digit${key}` && !/^[0-9]$/.test(e.key))
      || (/^[a-z]$/.test(key) && !e.altKey && latinOf(e) === key)
      || (/^[a-z]$/.test(key) && mac && e.altKey && e.code === `Key${key.toUpperCase()}`)
  }

  const modCorrect = needsMod ? modPressed : !modPressed
  const ctrlCorrect = mac ? needsCtrl === e.ctrlKey : true
  const shiftCorrect = isTypedWithShift || (needsShift ? e.shiftKey : !e.shiftKey)
  const altCorrect = needsAlt ? e.altKey : !e.altKey

  return keyMatches && modCorrect && ctrlCorrect && shiftCorrect && altCorrect
}

/** Keys that do nothing to the text of a field: F1 to F24, Esc, Tab (it moves on) and the page keys. */
const NOT_FOR_WRITING = /^(?:f\d+|escape|tab|insert|pageup|pagedown)$/

/**
 * Whether these keys write, delete or move the cursor where somebody types: `m`, `shift+1`, `enter`, `left`. A
 * shortcut a person made of them holds outside text fields only, or that letter could be typed nowhere (#1807).
 */
export function writesInTextFields(hotkey: string): boolean {
  const parts = hotkey.toLowerCase().split('+')
  const key = parts.pop()!
  return !parts.some(part => part !== 'shift') && !NOT_FOR_WRITING.test(key)
}

const MODIFIER_KEY_NAMES = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'Super', 'Hyper', 'Fn', 'CapsLock'])

/**
 * The canonical hotkey for a key press (the shortcut recorder), or null while only modifiers are
 * down or for a key shortcuts can't use.
 */
export function hotkeyFromKeyboardEvent(e: HotkeyEvent, mac: boolean = isMac): string | null {
  if (MODIFIER_KEY_NAMES.has(e.key)) return null

  let key: string | null = e.key === '-' ? '-' : CODE_KEYS[e.code] ?? null
  if (isZoom(e, key ?? undefined, mac)) return null
  if (!key) {
    const lower = e.key.toLowerCase()
    if (/^[a-z0-9]$/.test(lower)) key = lower
    else if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) key = lower
    else if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase()
    else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5)
  }
  if (!key) return null

  const parts: string[] = []
  if (mac ? e.metaKey : e.ctrlKey) parts.push('mod')
  if (mac && e.ctrlKey) parts.push('ctrl')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey) parts.push('shift')
  parts.push(key)
  const result = normalizeHotkey(parts.join('+'))
  return result.ok ? result.hotkey : null
}

function keyLabel(part: string, mac: boolean): string {
  switch (part) {
    case 'mod': return mac ? '⌘' : ctrlKeyName()
    case 'ctrl': return mac ? '⌃' : ctrlKeyName()
    case 'shift': return mac ? '⇧' : 'Shift'
    case 'alt': return mac ? '⌥' : 'Alt'
    case 'escape': return 'Esc'
    case 'tab': return 'Tab'
    case 'enter': return '↵'
    case 'space': return 'Space'
    case 'backspace': return mac ? '⌫' : 'Backspace'
    case 'delete': return mac ? '⌦' : 'Delete'
    case 'insert': return 'Ins'
    case 'home': return 'Home'
    case 'end': return 'End'
    case 'pageup': return 'PgUp'
    case 'pagedown': return 'PgDn'
    case 'left': return '←'
    case 'right': return '→'
    case 'up': return '↑'
    case 'down': return '↓'
    default: return part.toUpperCase()
  }
}

/** One keycap label per key, e.g. ["⌘", "⇧", "K"] on macOS or ["Ctrl", "Shift", "K"] elsewhere. */
export function formatHotkeyKeys(hotkey: string, mac: boolean = isMac): string[] {
  return platformHotkey(hotkey, mac).split('+').map(part => keyLabel(part, mac))
}

/** Display string: "⌘⇧K" on macOS, "Ctrl+Shift+K" elsewhere. */
export function formatHotkeyDisplay(hotkey: string, mac: boolean = isMac): string {
  return formatHotkeyKeys(hotkey, mac).join(mac ? '' : '+')
}
