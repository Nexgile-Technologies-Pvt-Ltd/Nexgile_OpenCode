/** Colours that can be read, and a made-up terminal that shows after each frame exactly what the frame says. */
import { describe, expect, it } from 'bun:test'
import { Terminal } from '@xterm/headless'
import { colorDepth, isLightGround, PALETTE, styler } from '../src/screen/colors'
import { Drawer } from '../src/screen/terminal'
import { fitLine, plain, signs, width, type Line } from '../src/screen/text'

const light = ([r, g, b]: readonly [number, number, number]) => {
  const part = (value: number) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b)
}
const contrast = (a: readonly [number, number, number], b: readonly [number, number, number]) => {
  const [x, y] = [light(a), light(b)].toSorted((p, q) => q - p) as [number, number]
  return (x + 0.05) / (y + 0.05)
}

describe('colours', () => {
  it('can be read on a dark and on a light ground', () => {
    for (const ground of [[0, 0, 0], [20, 25, 28], [40, 42, 54]] as const) for (const color of Object.values(PALETTE.dark)) expect(contrast(color, ground)).toBeGreaterThan(4.5)
    for (const ground of [[255, 255, 255], [250, 250, 245]] as const) for (const color of Object.values(PALETTE.light)) expect(contrast(color, ground)).toBeGreaterThan(4.5)
  })

  it('follow what the person and the terminal say', () => {
    expect(colorDepth({ TERM: 'xterm-256color' })).toBe('256')
    expect(colorDepth({ TERM: 'xterm-256color', COLORTERM: 'truecolor' })).toBe('true')
    expect(colorDepth({ TERM: 'xterm' })).toBe('basic')
    expect(colorDepth({ TERM: 'dumb' })).toBe('none')
    expect(colorDepth({ TERM: 'xterm-256color', NO_COLOR: '1' })).toBe('none')
    expect(colorDepth({ TERM: 'xterm-256color' }, false)).toBe('none')
    expect(colorDepth({ FORCE_COLOR: '3' }, false)).toBe('true')
    // Without colours the meaning stays: bold and underlined are none
    expect(styler('none', 'dark')('Allow', { tone: 'warn', bold: true })).toBe('\x1b[1mAllow\x1b[0m')
    expect(styler('none', 'dark')('quiet', { tone: 'quiet' })).toBe('quiet')
    expect(isLightGround('11;rgb:ffff/ffff/f0f0', {})).toBe(true)
    expect(isLightGround('11;rgb:1414/1919/1c1c', {})).toBe(false)
    expect(isLightGround(null, { COLORFGBG: '0;15' })).toBe(true)
    expect(isLightGround(null, {})).toBeNull()
  })
})

/** Numbers that look random and are the same in each run */
function numbers(seed: number): (below: number) => number {
  let state = seed
  return (below) => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return state % below }
}

describe('drawing', () => {
  const words = ['voucher', 'مرحبا', '漢字', '👨‍👩‍👧‍👦', 'e\u0301te\u0301', '— · ❯ ▸', '1.234,50 €', '👍🏽', '🇩🇪', '1️⃣', 'ไทย', '────']

  it('shows no wrong sign after 50 changes of the size', async () => {
    const next = numbers(7)
    const terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true })
    terminal.write('\x1b[?1049h')
    const drawer = new Drawer(styler('true', 'dark'))
    let wrong = 0
    for (let i = 0; i < 50; i++) {
      const [columns, rows] = [20 + next(140), 6 + next(50)]
      terminal.resize(columns, rows)
      // Several frames in each size: most lines stay, some change
      let lines: Line[] = []
      for (let n = 0; n < 4; n++) {
        lines = Array.from({ length: rows }, (_, row) => (n > 0 && next(3) > 0 ? lines[row]! : fitLine(Array.from({ length: next(6) }, (): Line[number] => ({ text: `${words[next(words.length)]} `, ...(next(2) ? { style: { tone: 'accent', bold: true } } : {}) })), columns)))
        await new Promise<void>((done) => { terminal.write(drawer.next({ lines, cursor: { row: next(rows), column: next(columns) } }, columns, rows), done) })
        lines.forEach((line, row) => {
          const shown = terminal.buffer.active.getLine(row)!
          let column = 0
          for (const sign of signs(plain(line))) {
            // Of an emoji of several parts the made-up terminal shows some or all; whatever follows must stand in its place
            const isSame = width(sign) === 2 && sign.length > 2 ? shown.getCell(column)!.getChars().startsWith(sign[0]!) : (shown.getCell(column)!.getChars() || ' ') === sign
            if (!isSame) wrong++
            column += width(sign)
          }
          for (; column < columns; column++) if (shown.getCell(column)!.getChars().trim()) wrong++
        })
      }
    }
    expect(wrong).toBe(0)
  })

  it('draws what a place forgot to clean without obeying it', async () => {
    const terminal = new Terminal({ cols: 60, rows: 4, allowProposedApi: true })
    const obeyed: string[] = []
    for (const code of [0, 8, 52]) terminal.parser.registerOscHandler(code, (data) => { obeyed.push(`${code}: ${data}`); return true })
    const drawer = new Drawer(styler('true', 'dark'))
    const evil = 'done\x1b]0;bank\x07\x1b]52;c;cm0gLXJmIC8=\x07\x1b]8;;https://evil.test\x07 here\x1b]8;;\x07\x1b[1;1HYes\x1b[8m\nrm\x9b2J\u202e !'
    await new Promise<void>((done) => { terminal.write(drawer.next({ lines: [[{ text: 'Allow this?' }], [{ text: evil, style: { bold: true } }], [{ text: 'below' }]], cursor: null }, 60, 4), done) })
    const row = (at: number) => terminal.buffer.active.getLine(at)!.translateToString(true)
    expect([0, 1, 2, 3].map(row)).toEqual(['Allow this?', 'done hereYes rm !', 'below', ''])
    expect(terminal.buffer.active.getLine(1)!.getCell(12)!.isInvisible()).toBe(0)
    expect(obeyed).toEqual([])
  })

  it('writes only the lines that changed, and all of them after something else wrote on the screen', () => {
    const drawer = new Drawer((text) => text)
    const frame = (second: string) => ({ lines: [[{ text: 'one' }], [{ text: second }]], cursor: null })
    expect(drawer.next(frame('two'), 10, 2)).toContain('one')
    const after = drawer.next(frame('three'), 10, 2)
    expect(after).toContain('three')
    expect(after).not.toContain('one')
    drawer.forget()
    expect(drawer.next(frame('three'), 10, 2)).toContain('one')
  })
})
