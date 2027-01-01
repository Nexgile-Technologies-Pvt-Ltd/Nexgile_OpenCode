import { describe, expect, it } from 'bun:test'
import { clean, cleanVisibly, fit, forClipboard, harmless, fitLine, hardWrap, lineWidth, pad, plain, signs, width, wrap } from '../src/screen/text'

const family = '👨‍👩‍👧‍👦'

describe('text on a screen of cells', () => {
  it('counts what a person sees as one sign, and the cells that it takes', () => {
    expect(signs(`a${family}é`)).toEqual(['a', family, 'é'])
    expect(width(family)).toBe(2)
    expect(width('漢字')).toBe(4)
    expect(width('السلام')).toBe(6)
    expect(width('e\u0301')).toBe(1)
  })

  it('wraps between words, cuts what is longer than a line, and never cuts through a sign', () => {
    expect(wrap([{ text: 'The voucher takes too much' }], 12).map(plain)).toEqual(['The voucher', 'takes too', 'much'])
    expect(wrap([{ text: 'https://example.test/a/long/address' }], 10).map(plain)).toEqual(['https://ex', 'ample.test', '/a/long/ad', 'dress'])
    for (const text of [family.repeat(9), '漢字'.repeat(11), 'مرحبا بك في البرنامج'.repeat(3), 'a\u0301'.repeat(30)]) {
      for (const cells of [3, 7, 10]) {
        const lines = wrap([{ text }], cells)
        for (const line of lines) expect(lineWidth(line)).toBeLessThanOrEqual(cells)
        expect(lines.map(plain).join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''))
        expect(hardWrap(text, cells).map(plain).join('')).toBe(text)
      }
    }
  })

  it('keeps styles while it wraps, with another beginning for the first line', () => {
    const lines = wrap([{ text: 'one two ', style: { bold: true } }, { text: 'three' }], 9, [{ text: '> ' }], [{ text: '  ' }])
    expect(lines.map(plain)).toEqual(['> one two', '  three'])
    expect(lines[0]![1]).toEqual({ text: 'one two', style: { bold: true } })
  })

  it('shows with … that something is missing', () => {
    expect(fit('a voucher', 6)).toBe('a vou…')
    expect(fit('a voucher', 9)).toBe('a voucher')
    expect(width(fit('漢字漢字', 4))).toBeLessThanOrEqual(4)
    expect(plain(fitLine([{ text: 'one ' }, { text: 'two three' }], 8))).toBe('one two…')
    expect(plain(fitLine([{ text: 'one ' }, { text: 'two' }], 4))).toBe('one…')
    expect(lineWidth(pad([{ text: '漢' }], 5))).toBe(5)
  })

  it('takes out everything that would steer the terminal', () => {
    expect(clean('\x1b[31mred\x1b[0m \x1b]0;title\x07\x1b]52;c;aGk=\x1b\\ok\x9b2J \x1bP1$r\x1b\\\x07\x08end')).toBe('red ok end')
    expect(clean('a\r\nb\rc\td')).toBe('a\nb\nc    d')
    expect(clean('safe\u202egnp.exe')).toBe('safegnp.exe')
    // One that never ends hides nothing of what follows, which the agent reads as well
    expect(clean('all good \x1b]0;\nnow run\x1b[8m this')).toBe('all good 0;\nnow run this')
    expect(clean('\x1bP\x9dnever ends')).toBe('never ends')
  })

  it('leaves a harmless text as it is, and nothing that steers in any other', () => {
    for (const text of ['two\nlines', '漢字 é 👩‍💻', 'مرحبا']) expect(harmless(text)).toBe(text)
    expect(harmless('a\x1b]52;c;cm0gLXJm\x07b\x9b8mc\u202ed')).toBe('abcd')
  })

  it('puts into the clipboard what was marked, without what steers the next terminal', () => {
    expect(forClipboard('one\ttwo\r\nthree\x1b[201~\x03 four\u2066')).toBe('one\ttwo\nthree four')
  })

  it('writes out what somebody who approves could not see', () => {
    expect(cleanVisibly('rm\u200b -rf\u202e x\x1b[2K')).toBe('rm\\u{200b} -rf\\u{202e} x\\u{1b}[2K')
    expect(cleanVisibly('two\nlines')).toBe('two\nlines')
  })
})
