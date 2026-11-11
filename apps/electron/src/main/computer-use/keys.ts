/**
 * Key combinations for computer use ("ctrl+s", "cmd+shift+t", "Return"), parsed into a
 * platform-neutral form that each platform driver maps to its own key names.
 */

export type KeyModifier = 'ctrl' | 'alt' | 'shift' | 'meta'

export interface KeyCombo {
  modifiers: KeyModifier[]
  /** Canonical key: a single character (lowercase letter or symbol), or a named key below. */
  key: string
}

/** Named keys every driver knows. */
export const NAMED_KEYS = [
  'Return', 'Tab', 'Escape', 'BackSpace', 'Delete', 'space',
  'Left', 'Right', 'Up', 'Down', 'Home', 'End', 'Page_Up', 'Page_Down', 'Insert',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
] as const

const MODIFIER_ALIASES: Record<string, KeyModifier> = {
  ctrl: 'ctrl', control: 'ctrl', ctl: 'ctrl',
  alt: 'alt', option: 'alt', opt: 'alt',
  shift: 'shift',
  meta: 'meta', cmd: 'meta', command: 'meta', super: 'meta', win: 'meta', windows: 'meta',
}

const KEY_ALIASES: Record<string, string> = {
  enter: 'Return', return: 'Return', ret: 'Return',
  tab: 'Tab',
  esc: 'Escape', escape: 'Escape',
  backspace: 'BackSpace', back_space: 'BackSpace', bksp: 'BackSpace',
  delete: 'Delete', del: 'Delete', forwarddelete: 'Delete',
  space: 'space', spacebar: 'space', ' ': 'space',
  left: 'Left', arrowleft: 'Left', right: 'Right', arrowright: 'Right',
  up: 'Up', arrowup: 'Up', down: 'Down', arrowdown: 'Down',
  home: 'Home', end: 'End',
  pageup: 'Page_Up', page_up: 'Page_Up', pgup: 'Page_Up',
  pagedown: 'Page_Down', page_down: 'Page_Down', pgdn: 'Page_Down',
  insert: 'Insert', ins: 'Insert',
  plus: '+', minus: '-',
}

/** Parse one combination. Throws on an unknown key name. */
export function parseKeyCombo(combo: string): KeyCombo {
  const raw = combo.trim()
  if (!raw) throw new Error('Empty key combination.')
  // "ctrl++" means ctrl and the plus key: split on "+" but keep a trailing literal "+".
  const parts = raw.endsWith('++') ? [...raw.slice(0, -2).split('+'), '+'] : raw.split('+')
  const modifiers: KeyModifier[] = []
  let key: string | undefined
  for (const part of parts.map(p => p.trim()).filter(Boolean)) {
    const lower = part.toLowerCase()
    const modifier = MODIFIER_ALIASES[lower]
    if (modifier && key === undefined && part !== parts[parts.length - 1]) {
      if (!modifiers.includes(modifier)) modifiers.push(modifier)
      continue
    }
    if (key !== undefined) throw new Error(`"${combo}" names more than one key. Use one key with modifiers, e.g. "ctrl+shift+t".`)
    key = normalizeKeyName(part)
  }
  if (key === undefined) {
    // A bare modifier ("shift") presses just that key.
    const last = parts[parts.length - 1]!.trim().toLowerCase()
    const modifier = MODIFIER_ALIASES[last]
    if (!modifier) throw new Error(`No key in "${combo}".`)
    return { modifiers: modifiers.filter(m => m !== modifier), key: modifier }
  }
  return { modifiers, key }
}

function normalizeKeyName(part: string): string {
  if (part.length === 1) return part.toLowerCase()
  const lower = part.toLowerCase()
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower]!
  const fn = /^f([1-9]|1[0-2])$/i.exec(part)
  if (fn) return `F${fn[1]}`
  if (MODIFIER_ALIASES[lower]) return MODIFIER_ALIASES[lower]!
  throw new Error(`Unknown key "${part}". Use a character or one of: ${NAMED_KEYS.join(', ')}.`)
}
