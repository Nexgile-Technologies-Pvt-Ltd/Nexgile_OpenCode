/**
 * Computer use platform helpers (issue #73, CW-47): key combinations and how each platform
 * driver spells them, xdotool output parsing, and window cropping.
 */
import { describe, expect, it } from 'bun:test'

import { parseKeyCombo } from '../computer-use/keys'
import { linuxKeysym, parseShellVars, parseWmClass } from '../computer-use/driver-linux'
import { macKeyStatement, appleScriptString } from '../computer-use/driver-darwin'
import { winKeyArgs } from '../computer-use/driver-win32'
import { clipRect } from '../computer-use/driver'

describe('parseKeyCombo', () => {
  it('parses modifiers and keys with aliases', () => {
    expect(parseKeyCombo('Return')).toEqual({ modifiers: [], key: 'Return' })
    expect(parseKeyCombo('enter')).toEqual({ modifiers: [], key: 'Return' })
    expect(parseKeyCombo('ctrl+S')).toEqual({ modifiers: ['ctrl'], key: 's' })
    expect(parseKeyCombo('cmd+shift+t')).toEqual({ modifiers: ['meta', 'shift'], key: 't' })
    expect(parseKeyCombo('Option+ArrowLeft')).toEqual({ modifiers: ['alt'], key: 'Left' })
    expect(parseKeyCombo('ctrl++')).toEqual({ modifiers: ['ctrl'], key: '+' })
    expect(parseKeyCombo('f5')).toEqual({ modifiers: [], key: 'F5' })
    expect(parseKeyCombo('shift')).toEqual({ modifiers: [], key: 'shift' })
  })

  it('rejects unknown or multiple keys', () => {
    expect(() => parseKeyCombo('ctrl+banana')).toThrow(/Unknown key/)
    expect(() => parseKeyCombo('a+b')).toThrow(/more than one key/)
    expect(() => parseKeyCombo('  ')).toThrow(/Empty/)
  })
})

describe('platform key spelling', () => {
  it('Linux: xdotool keysyms', () => {
    expect(linuxKeysym(parseKeyCombo('ctrl+a'))).toBe('ctrl+a')
    expect(linuxKeysym(parseKeyCombo('cmd+Enter'))).toBe('super+Return')
    expect(linuxKeysym(parseKeyCombo('ctrl+-'))).toBe('ctrl+minus')
    expect(linuxKeysym(parseKeyCombo('Page_Down'))).toBe('Page_Down')
  })

  it('macOS: System Events statements', () => {
    expect(macKeyStatement(parseKeyCombo('Return'))).toBe('key code 36')
    expect(macKeyStatement(parseKeyCombo('cmd+shift+t'))).toBe('keystroke "t" using {command down, shift down}')
    expect(macKeyStatement(parseKeyCombo('alt+Left'))).toBe('key code 123 using {option down}')
    expect(appleScriptString('say "hi" \\ bye')).toBe('"say \\"hi\\" \\\\ bye"')
  })

  it('Windows: virtual-key codes', () => {
    expect(winKeyArgs(parseKeyCombo('ctrl+s'))).toEqual({ modifiers: '17', key: 'c:s' })
    expect(winKeyArgs(parseKeyCombo('alt+F4'))).toEqual({ modifiers: '18', key: String(0x73) })
    expect(winKeyArgs(parseKeyCombo('win+shift+Escape'))).toEqual({ modifiers: '91,16', key: '27' })
  })
})

describe('xdotool output parsing', () => {
  it('reads --shell variables and WM_CLASS', () => {
    expect(parseShellVars('WINDOW=123\nX=100\nY=-5\nWIDTH=500\nHEIGHT=300\nSCREEN=0\n')).toEqual({ WINDOW: 123, X: 100, Y: -5, WIDTH: 500, HEIGHT: 300, SCREEN: 0 })
    expect(parseWmClass('WM_CLASS(STRING) = "cutarget", "CuTarget"')).toBe('CuTarget')
    expect(parseWmClass('WM_CLASS:  not found.')).toBeNull()
  })
})

describe('clipRect', () => {
  it('intersects a window with the screen', () => {
    expect(clipRect({ x: -10, y: 20, width: 100, height: 50 }, { x: 0, y: 0, width: 1280, height: 800 })).toEqual({ x: 0, y: 20, width: 90, height: 50 })
    expect(clipRect({ x: 2000, y: 0, width: 10, height: 10 }, { x: 0, y: 0, width: 1280, height: 800 })).toBeNull()
  })
})
