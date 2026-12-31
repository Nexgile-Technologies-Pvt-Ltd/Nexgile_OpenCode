/**
 * Computer use platform helpers (issue #73, CW-47): key combinations and how each platform
 * driver spells them, xdotool output parsing, and window cropping.
 */
import { describe, expect, it } from 'bun:test'

import { parseKeyCombo } from '@nexgile/shared/computer-use/keys'
import { linuxKeysym, parseClientListStacking, parseShellVars, parseWmClass, parseXwininfoTree, parseXwininfoTreeOrder, parseXwininfoWindow, stackWindows, xdotoolEnv } from '../computer-use/driver-linux'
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

describe('X11 stacking order (CU-01)', () => {
  // `xwininfo -root -tree` on Xvfb without a window manager after raising clockA (top first).
  const NO_WM = `
xwininfo: Window id: 0x21f (the root window) (has no name)

  Root window id: 0x21f (the root window) (has no name)
  Parent window id: 0x0 (none)
     3 children:
     0x40000c "clockA": ("clockA" "XClock")  200x200+100+100  +100+100
        1 child:
        0x40000d (has no name): ()  200x200+0+0  +101+101
     0x60000c "clockB": ("clockB" "XClock")  200x200+150+150  +150+150
        1 child:
        0x60000d (has no name): ()  200x200+0+0  +151+151
     0x20000c "xclock": ("xclock" "XClock")  100x100+20+20  +20+20
        1 child:
        0x20000d (has no name): ()  100x100+0+0  +21+21
`
  // With a reparenting window manager the clients sit inside frames.
  const WITH_WM = `
     2 children:
     0x800230 (has no name): ()  202x221+99+120  +99+120
        1 child:
        0x800231 (has no name): ()  200x200+1+20  +100+140
           1 child:
           0x40000c "clockA": ("clockA" "XClock")  200x200+0+0  +100+140
     0x8001d3 (has no name): ()  202x221+149+170  +149+170
        1 child:
        0x60000c "clockB": ("clockB" "XClock")  200x200+1+20  +150+190
`
  const win = (id: string) => ({ id, app: 'XClock', title: id, bounds: { x: 0, y: 0, width: 100, height: 100 } })

  it('reads the X server stacking from xwininfo, front first, with and without a window manager', () => {
    const order = parseXwininfoTreeOrder(NO_WM)
    expect(order.get(String(0x40000c))).toBe(0)
    expect(order.get(String(0x60000c))).toBe(1)
    expect(order.get(String(0x20000c))).toBe(2)
    expect(order.get(String(0x40000d))).toBe(0)
    const framed = parseXwininfoTreeOrder(WITH_WM)
    expect(framed.get(String(0x40000c))).toBe(0)
    expect(framed.get(String(0x60000c))).toBe(1)
    expect(parseXwininfoTreeOrder('')).toEqual(new Map())
  })

  it('reads _NET_CLIENT_LIST_STACKING (bottom to top) as front first', () => {
    const order = parseClientListStacking('_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x20000c, 0x60000c, 0x40000c')
    expect([...order.entries()]).toEqual([[String(0x40000c), 0], [String(0x60000c), 1], [String(0x20000c), 2]])
    expect(parseClientListStacking('_NET_CLIENT_LIST_STACKING:  no such atom on any window.')).toEqual(new Map())
  })

  it('sorts windows front to back, or says the order is unknown', () => {
    const order = parseXwininfoTreeOrder(NO_WM)
    const sorted = stackWindows([win(String(0x20000c)), win(String(0x40000c)), win(String(0x60000c))], order)
    expect(sorted.ordered).toBe(true)
    expect(sorted.windows.map(w => Number(w.id).toString(16))).toEqual(['40000c', '60000c', '20000c'])
    expect(stackWindows([win('123')], order).ordered).toBe(false)
    expect(stackWindows([win('123')], null).ordered).toBe(false)
  })
})

describe('xdotool locale (CU-13)', () => {
  it('types non-ASCII text under a UTF-8 locale', () => {
    expect(xdotoolEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', LC_ALL: 'C.UTF-8' })
    expect(xdotoolEnv({ LANG: 'C' })?.LC_ALL).toBe('C.UTF-8')
    expect(xdotoolEnv({ LANG: 'en_US.UTF-8' })).toBeUndefined()
    expect(xdotoolEnv({ LC_ALL: 'de_DE.utf8' })).toBeUndefined()
  })
})

describe('X11 window geometry under a window manager', () => {
  // openbox: the xterm's frame starts at (100,500); the xterm itself at (101,520). xdotool's
  // getwindowgeometry reports (102,540) here, the frame offset twice.
  const TREE = `
     3 children:
     0x80011f "Openbox": ("" (none))  1x1+-100+-100  +-100+-100
     0x2006d9 (has no name): ()  366x159+100+500  +100+500
        56 children:
        0x40000c "Vault - 1Password": ("xterm" "1Password")  364x134+1+20  +101+520
     0x20000c "xclock": ("xclock" "XClock")  100x100+20+20  +20+20
`
  it('reads absolute bounds, the frame around them and the stacking position', () => {
    const tree = parseXwininfoTree(TREE)
    expect(tree.get(String(0x40000c))).toEqual({ position: 1, bounds: { x: 101, y: 520, width: 364, height: 134 }, frame: { x: 100, y: 500, width: 366, height: 159 } })
    expect(tree.get(String(0x80011f))!.bounds).toEqual({ x: -100, y: -100, width: 1, height: 1 })
    expect(tree.get(String(0x20000c))).toEqual({ position: 2, bounds: { x: 20, y: 20, width: 100, height: 100 }, frame: { x: 20, y: 20, width: 100, height: 100 } })
  })

  it('reads xwininfo -id output', () => {
    const info = `
xwininfo: Window id: 0x40000c "Vault - 1Password"

  Absolute upper-left X:  101
  Absolute upper-left Y:  520
  Relative upper-left X:  1
  Relative upper-left Y:  20
  Width: 364
  Height: 134
`
    expect(parseXwininfoWindow(info)).toEqual({ x: 101, y: 520, width: 364, height: 134 })
    expect(parseXwininfoWindow('xwininfo: error: No such window')).toBeNull()
  })
})
