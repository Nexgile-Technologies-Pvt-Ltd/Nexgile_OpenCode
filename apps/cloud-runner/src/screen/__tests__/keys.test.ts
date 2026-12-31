import { describe, expect, it } from 'bun:test'
import { keyPress, modifiersOfMask, symbolOfCharacter, symbolOfNamedKey, XK, type Modifier } from '../keys.ts'

const held = (...modifiers: Modifier[]) => new Set(modifiers)

describe('symbolOfCharacter', () => {
  it('is the character itself in Latin-1, and its code point with the Unicode mark otherwise', () => {
    expect(symbolOfCharacter('a')).toBe(0x61)
    expect(symbolOfCharacter('ß')).toBe(0xdf)
    expect(symbolOfCharacter('€')).toBe(0x010020ac)
    expect(symbolOfCharacter('日')).toBe(0x010065e5)
    expect(symbolOfCharacter('\n')).toBe(XK.Return)
    expect(symbolOfCharacter('\t')).toBe(XK.Tab)
  })
})

describe('symbolOfNamedKey', () => {
  it('knows the names of a browser\'s events and those of the agent\'s key combinations, and nothing for a dead key', () => {
    expect(symbolOfNamedKey('ArrowLeft')).toBe(symbolOfNamedKey('Left')!)
    expect(symbolOfNamedKey('PageUp')).toBe(symbolOfNamedKey('Page_Up')!)
    expect(symbolOfNamedKey('F12')).toBe(0xffc9)
    for (const nothing of ['Dead', 'Unidentified', 'CapsLock', 'Process']) expect(symbolOfNamedKey(nothing)).toBeNull()
  })
})

describe('modifiersOfMask', () => {
  it('reads the panel\'s bits: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift', () => {
    expect([...modifiersOfMask(2 | 8)].sort()).toEqual(['ctrl', 'shift'])
    expect([...modifiersOfMask(1 | 4)].sort()).toEqual(['alt', 'meta'])
    expect([...modifiersOfMask(undefined)]).toEqual([])
  })
})

describe('keyPress', () => {
  it('leaves Shift to who presses a typed character: another keyboard has it elsewhere', () => {
    expect(keyPress('?', 'Minus', held('shift'))).toEqual({ symbol: 0x3f, modifiers: held(), character: true })
    expect(keyPress('A', 'KeyA', held('shift'))).toEqual({ symbol: 0x41, modifiers: held(), character: true })
  })

  it('keeps Shift with a shortcut and with a named key', () => {
    expect(keyPress('T', 'KeyT', held('ctrl', 'shift'))).toEqual({ symbol: 0x74, modifiers: held('ctrl', 'shift'), character: true })
    expect(keyPress('Tab', 'Tab', held('shift'))).toEqual({ symbol: XK.Tab, modifiers: held('shift'), character: false })
  })

  it('types what AltGr and a Mac\'s Option make, and holds neither', () => {
    expect(keyPress('@', 'KeyQ', held('ctrl', 'alt'))).toEqual({ symbol: 0x40, modifiers: held(), character: true })
    expect(keyPress('€', 'KeyE', held('alt'))).toEqual({ symbol: 0x010020ac, modifiers: held(), character: true })
  })

  it('takes Alt with the key\'s own letter as a shortcut', () => {
    expect(keyPress('f', 'KeyF', held('alt'))).toEqual({ symbol: 0x66, modifiers: held('alt'), character: true })
  })

  it('reads Ctrl+C from the key\'s place when the keyboard has other letters', () => {
    expect(keyPress('с', 'KeyC', held('ctrl'))).toEqual({ symbol: 0x63, modifiers: held('ctrl'), character: true })
    expect(keyPress('с', 'KeyC', held())).toEqual({ symbol: 0x01000441, modifiers: held(), character: true })
  })

  it('has nothing to press for a dead key', () => {
    expect(keyPress('Dead', 'BracketLeft', held())).toBeNull()
  })
})
