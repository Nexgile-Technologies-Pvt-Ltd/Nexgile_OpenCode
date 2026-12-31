/**
 * Keys of the workspace's screen (MCH-7): from what a browser's keyboard event says (`key`, `code`), and from the names the
 * agent uses (`ctrl+s`, `Page_Up`), to X key symbols (https://www.x.org/releases/current/doc/xproto/x11protocol.html
 * Appendix A). A character is its own symbol in Latin-1, and 0x01000000 + its code point otherwise.
 */

export const XK = { Shift: 0xffe1, Control: 0xffe3, Alt: 0xffe9, Super: 0xffeb, Return: 0xff0d, Tab: 0xff09, Insert: 0xff63 } as const

const NAMED: Record<string, number> = {
  Backspace: 0xff08, Tab: XK.Tab, Enter: XK.Return, Pause: 0xff13, Escape: 0xff1b, Delete: 0xffff,
  Home: 0xff50, ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54, PageUp: 0xff55, PageDown: 0xff56, End: 0xff57,
  Insert: XK.Insert, ContextMenu: 0xff67, PrintScreen: 0xff61,
  // The names of `parseKeyCombo` that differ
  Return: XK.Return, BackSpace: 0xff08, space: 0x20, Left: 0xff51, Up: 0xff52, Right: 0xff53, Down: 0xff54, Page_Up: 0xff55, Page_Down: 0xff56,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 0xffbe + i])),
}

const MODIFIER_KEYS: Record<string, Modifier> = { Shift: 'shift', Control: 'ctrl', Alt: 'alt', Meta: 'meta', OS: 'meta', shift: 'shift', ctrl: 'ctrl', alt: 'alt', meta: 'meta' }

export type Modifier = 'shift' | 'ctrl' | 'alt' | 'meta'
export const MODIFIER_SYMBOL: Record<Modifier, number> = { shift: XK.Shift, ctrl: XK.Control, alt: XK.Alt, meta: XK.Super }

/** The modifier a key is, or null. AltGr (`AltGraph`) is none: what it makes comes as the character. */
export function modifierOf(key: string): Modifier | null {
  return MODIFIER_KEYS[key] ?? null
}

/** The modifiers of a panel's event: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift (`BrowserPanelInput`). */
export function modifiersOfMask(mask: number | undefined): Set<Modifier> {
  const bits = mask ?? 0
  return new Set((['alt', 'ctrl', 'meta', 'shift'] as const).filter((_, i) => bits & (1 << i)))
}

export function symbolOfCharacter(character: string): number {
  if (character === '\n' || character === '\r') return XK.Return
  if (character === '\t') return XK.Tab
  const code = character.codePointAt(0)!
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) ? code : 0x01000000 + code
}

/** The symbol of a named key; null for a key that types nothing here (a dead key, `Unidentified`, CapsLock). */
export function symbolOfNamedKey(key: string): number | null {
  return NAMED[key] ?? null
}

/** What a US keyboard types with a key, without and with Shift. */
const US_KEYS: Record<string, string> = {
  Backquote: '`~', Minus: '-_', Equal: '=+', BracketLeft: '[{', BracketRight: ']}', Backslash: '\\|', Semicolon: ';:', Quote: '\'"', Comma: ',<', Period: '.>', Slash: '/?', Space: '  ',
  ...Object.fromEntries([...')!@#$%^&*('].map((shifted, digit) => [`Digit${digit}`, `${digit}${shifted}`])),
}

function usKeyOf(code: string): string | null {
  return /^Key[A-Z]$/.test(code) ? code[3]!.toLowerCase() + code[3]! : US_KEYS[code] ?? null
}

/**
 * What a person's key press means on the screen, whose keyboard is a US one: the symbol, and the modifiers held with it
 * (Shift is left to who presses it, since another keyboard has the character elsewhere). Null: nothing to press.
 *
 * - AltGr (Ctrl and Alt on Windows) and Option on a Mac make characters: they are no shortcut, so Ctrl and Alt go.
 * - Ctrl+C on a keyboard with other letters (Cyrillic) is still Ctrl+C: the key's place says which.
 */
export function keyPress(key: string, code: string, held: ReadonlySet<Modifier>): { symbol: number; modifiers: Set<Modifier>; character: boolean } | null {
  const modifiers = new Set(held)
  if ([...key].length !== 1) {
    const symbol = symbolOfNamedKey(key)
    return symbol === null ? null : { symbol, modifiers, character: false }
  }
  const us = usKeyOf(code)
  let character = key
  if (held.has('alt') && !(us && us.includes(key.toLowerCase())) && !(us && us.includes(key))) {
    modifiers.delete('alt')
    modifiers.delete('ctrl')
  } else if ((held.has('ctrl') || held.has('alt') || held.has('meta')) && us && key.codePointAt(0)! > 0x7e) {
    character = us[0]!
  }
  modifiers.delete('shift')
  // A shortcut with Shift (Ctrl+Shift+T) keeps it; what is typed gets the Shift its character needs here
  if (held.has('shift') && (modifiers.size > 0 || character === ' ')) modifiers.add('shift')
  return { symbol: symbolOfCharacter(modifiers.has('shift') ? character.toLowerCase() : character), modifiers, character: true }
}
