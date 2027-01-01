import { describe, expect, it } from 'bun:test'
import { writtenOut } from '../written-out.ts'

describe('writtenOut', () => {
  it('leaves what a person sees as it is', () => {
    for (const text of ['git push --force\n\tnpm test', 'grüße 漢字 привет', '👩‍💻 ❤️ 👍🏽 1️⃣ 🇪🇺', 'می‌خواهم', 'क्‍ष', 'عربي', 'é ñ', '']) expect(writtenOut(text)).toBe(text)
  })
  it('writes out what turns a line around, or what nobody sees', () => {
    expect(writtenOut('rm -rf / \u202e#\u2066 hcae\u2069')).toBe('rm -rf / \\u{202e}#\\u{2066} hcae\\u{2069}')
    expect(writtenOut('npm\u200b test\u00ad\ufeff')).toBe('npm\\u{200b} test\\u{ad}\\u{feff}')
    expect(writtenOut('a\x1b[2K\x07\x9b1m\r')).toBe('a\\u{1b}[2K\\u{7}\\u{9b}1m\\u{d}')
    expect(writtenOut('x\u3164y\u2028z\u{e0041}')).toBe('x\\u{3164}y\\u{2028}z\\u{e0041}')
    expect(writtenOut('two\r\nlines')).toBe('two\nlines')
  })
  it('a joiner or a form that belongs to no seen sign is written out', () => {
    expect(writtenOut('ls\u200d\ufe0f -l\u200c')).toBe('ls\\u{200d}\\u{fe0f} -l\\u{200c}')
    // Words can hide in a row of forms behind one emoji: only the first belongs to it
    expect(writtenOut('😀\ufe01\ufe02\u{e0101}')).toBe('😀\ufe01\\u{fe02}\\u{e0101}')
    expect(writtenOut('\u3164\u200d')).toBe('\\u{3164}\\u{200d}')
  })
})
