/** MCH-11: an X key symbol (`../keys.ts`), in which the Screen panel and the agent's `computer_use` name a key, as Windows and macOS number their keys. */
import type { OwnSystem } from '@nexgile/shared/sandbox/own-system'
import { MODIFIER_SYMBOL, type Modifier } from '../keys.ts'

/** [Windows (virtual-key codes), macOS (the key's place on a US keyboard)]; 0: there is no such key. */
const NAMED: Record<number, [windows: number, macos: number]> = {
  0xff08: [0x08, 51], 0xff09: [0x09, 48], 0xff0d: [0x0d, 36], 0xff13: [0x13, 0], 0xff1b: [0x1b, 53], 0xffff: [0x2e, 117],
  0xff50: [0x24, 115], 0xff51: [0x25, 123], 0xff52: [0x26, 126], 0xff53: [0x27, 124], 0xff54: [0x28, 125], 0xff55: [0x21, 116], 0xff56: [0x22, 121], 0xff57: [0x23, 119],
  0xff63: [0x2d, 114], 0xff67: [0x5d, 110], 0xff61: [0x2c, 0],
  ...Object.fromEntries([122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111].map((mac, i) => [0xffbe + i, [0x70 + i, mac]])),
  [MODIFIER_SYMBOL.shift]: [0x10, 56], [MODIFIER_SYMBOL.ctrl]: [0x11, 59], [MODIFIER_SYMBOL.alt]: [0x12, 58], [MODIFIER_SYMBOL.meta]: [0x5b, 55],
}

/** Each key that types something, by what it types on a US keyboard without and with Shift. */
const TYPES: Record<string, [windows: number, macos: number]> = {
  '  ': [0x20, 49], '`~': [0xc0, 50], '-_': [0xbd, 27], '=+': [0xbb, 24], '[{': [0xdb, 33], ']}': [0xdd, 30], '\\|': [0xdc, 42], ';:': [0xba, 41], '\'"': [0xde, 39], ',<': [0xbc, 43], '.>': [0xbe, 47], '/?': [0xbf, 44],
  ...Object.fromEntries([')', '!', '@', '#', '$', '%', '^', '&', '*', '('].map((shifted, digit) => [`${digit}${shifted}`, [0x30 + digit, [29, 18, 19, 20, 21, 23, 22, 26, 28, 25][digit]!]])),
  ...Object.fromEntries([0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6].map((mac, i) => [String.fromCharCode(97 + i, 65 + i), [0x41 + i, mac]])),
}

/** The character of a symbol, or null for a key with a name. */
export const characterOf = (symbol: number): string | null => (symbol >= 0x01000000 ? String.fromCodePoint(symbol - 0x01000000) : symbol < 0x100 ? String.fromCodePoint(symbol) : null)

/** The number of the key for `symbol`, and whether it needs Shift. Null: this system has no such key. */
export function keyOf(system: OwnSystem, symbol: number): { key: number; shift: boolean } | null {
  const at = system === 'windows' ? 0 : 1
  const named = NAMED[symbol]
  if (named) return named[at] === 0 ? null : { key: named[at], shift: false }
  const character = characterOf(symbol)
  const found = character === null ? undefined : Object.entries(TYPES).find(([types]) => types.includes(character))
  return found ? { key: found[1][at], shift: found[0].indexOf(character!) === 1 } : null
}

export const modifierKeyOf = (system: OwnSystem, modifier: Modifier): number => keyOf(system, MODIFIER_SYMBOL[modifier])!.key
