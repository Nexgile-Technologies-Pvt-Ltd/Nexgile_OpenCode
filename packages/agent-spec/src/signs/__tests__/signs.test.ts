import { describe, expect, test } from 'bun:test'
import { asSeen, digitsIn, isSeenLine, lookAlikes, nameOfSign, nameWritten, partsOf, written } from '../index.ts'

describe('signs that nobody sees', () => {
  test('each sign that a browser draws as nothing is written out, wherever it stands', () => {
    // counted in Chromium: these have no picture there, or only turn the text around
    const ranges: Array<[number, number]> = [
      [0x00, 0x08], [0x0b, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f],
      [0x2800, 0x2800], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff9, 0xfffc], [0xe0001, 0xe0001], [0xe0020, 0xe007f], [0xe0100, 0xe01ef],
    ]
    for (const [first, last] of ranges)
      for (let point = first; point <= last; point++) {
        const sign = String.fromCodePoint(point)
        for (const text of [`IN${sign}V`, `INV${sign}`, `${sign}INV`]) expect(written(text)).toBe(text.replace(sign, () => `[${nameOfSign(sign)}]`))
      }
  })

  test('a line break, a tab and a space are none, and neither is a letter or a picture', () => {
    for (const text of ['', 'a\nb\tc d', 'Größe “ß” – 退款', 'a\u00a0b', '€ § ½ e\u0301', '\u00e9', '👍🏽 ❤ ✔']) expect(written(text)).toBe(text)
    expect(partsOf('')).toEqual([])
  })

  test('half a character and a place that Unicode has given to nobody', () => {
    expect(written('a\ud83db')).toBe('a[U+D83D]b')
    expect(written('\udc4d')).toBe('[U+DC4D]')
    expect(written('\ue000\u0378\uffff')).toBe('[U+E000][U+0378][U+FFFF]')
  })

  test('a sign that belongs to what is written there is not marked', () => {
    for (const text of [
      '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645', '\u0915\u094d\u200d\u0937', '\u0dc1\u0dca\u200d\u0dbb\u0dd3', '👨\u200d👩\u200d👧', '👩🏽\u200d💻', '❤\ufe0f', '❤\ufe0f\u200d🔥', '1\ufe0f\u20e3 #\ufe0f\u20e3', '\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}', '\u1820\u180b',
    ])
      expect(written(text)).toBe(text)
  })

  test('the same sign where it does not belong is marked', () => {
    expect(written('IN\u200cV')).toBe('IN[U+200C]V')
    expect(written('\u0645\u200c')).toBe('\u0645[U+200C]')
    expect(written('\u0645\u200c\u200c\u062e')).toBe('\u0645[U+200C][U+200C]\u062e')
    expect(written('👨\u200d')).toBe('👨[U+200D]')
    expect(written('A\ufe0f')).toBe('A[U+FE0F]')
    expect(written('1\ufe0f')).toBe('1[U+FE0F]')
    // a text of tags behind the flag, which only a machine reads
    expect(written('\u{1f3f4}\u{e0070}\u{e0061}')).toBe('\u{1f3f4}[U+E0070][U+E0061]')
    expect(written('IN\u180bV')).toBe('IN[U+180B]V')
  })

  test('a name in Arabic that a sentence holds in its place keeps the two signs around it, and nothing else can hide there', () => {
    const name = '\u0634\u0631\u0643\u0629 4711'
    expect(written(`Anna pays \u2068${name}\u2069 12.50 EUR`)).toBe(`Anna pays \u2068${name}\u2069 12.50 EUR`)
    expect(written(`\u200e\u2068${name}\u2069, 3 Jan 2027`)).toBe(`\u200e\u2068${name}\u2069, 3 Jan 2027`)
    expect(written(`\u2068${name}\u202e\u2069`)).toBe(`\u2068${name}[U+202E]\u2069`)
    expect(written(`\u2068${name}\u200eINV\u2069`)).toBe(`\u2068${name}[U+200E]INV\u2069`)
    // a name that needs none, one sign alone, and a pair within a pair
    expect(written('\u2068INV\u2069')).toBe('[U+2068]INV[U+2069]')
    expect(written(`\u2068${name}`)).toBe(`[U+2068]${name}`)
    expect(written(`\u2068\u2068${name}\u2069\u2069`)).toBe(`[U+2068]\u2068${name}\u2069[U+2069]`)
  })

  test('the parts are the whole text', () => {
    for (const text of ['a\u200bb', '👨\u200d👩\u200d👧\u200b', '\u200b'.repeat(3), 'x\ud83d👍'])
      expect(partsOf(text).map((part) => part.text).join('')).toBe(text)
    expect(partsOf('a\u200bb')).toEqual([{ text: 'a', isUnseen: false }, { text: '\u200b', isUnseen: true }, { text: 'b', isUnseen: false }])
  })

  test('a long text takes no long time, whatever it holds', () => {
    const began = performance.now()
    for (const part of ['\u200b', 'a\u200b', '👨\u200d', '\u0645\u200c', '\u0645\u064b', '\u{1f3f4}\u{e0067}', 'p\u0430']) {
      partsOf(part.repeat(50_000))
      lookAlikes(part.repeat(50_000))
    }
    expect(performance.now() - began).toBeLessThan(5000)
  })
})

describe('letters that look like Latin ones', () => {
  test('beside Latin letters, or in a word of such letters alone', () => {
    expect(lookAlikes('p\u0430yp\u0430l.com')).toEqual(['\u0430'])
    expect(lookAlikes('\u0391CME GmbH')).toEqual(['\u0391'])
    expect(lookAlikes('\u0410\u0412\u0421-100')).toEqual(['\u0410', '\u0412', '\u0421'])
    expect(lookAlikes('Pay to \u0440\u0430\u0443')).toEqual(['\u0440', '\u0430', '\u0443'])
  })

  test('whoever writes Russian, Ukrainian or Greek gets no warning', () => {
    for (const text of ['\u041c\u043e\u0441\u043a\u0432\u0430', '\u041e\u041e\u041e \u00ab\u0420\u043e\u043c\u0430\u0448\u043a\u0430\u00bb, \u0441\u0447\u0451\u0442 100', '\u041a\u0438\u0457\u0432', '\u0391\u03b8\u03ae\u03bd\u03b1', 'ACME GmbH', '', '\u03bc = 5 \u03a9'])
      expect(lookAlikes(text)).toEqual([])
  })
})

test('a text as a person sees it: signs, blanks, ends of a line and letters of two signs', () => {
  expect(asSeen('New\u00a0York')).toBe('New York')
  expect(asSeen('1\u2009200\u202f€')).toBe('1 200 €')
  expect(asSeen('\ufeffDE\u200b, D\u00adE')).toBe('DE, DE')
  expect(asSeen('Zurück'.normalize('NFD'))).toBe('Zurück'.normalize('NFC'))
  expect(asSeen('one\u000btwo\r\nthree\u2028four\rfive\ttab')).toBe('one\ntwo\nthree\nfour\nfive\ttab')
  for (const kept of ['می‌خواهم 👩‍👩‍👧', 'שלום \u200f(5)', 'ภาษา\u200bไทย', '葛\u{e0100}']) expect(asSeen(kept)).toBe(kept)
})

test('a name has the joiners that its people write, and no other sign that nobody sees', () => {
  const ALI_REZA = '\u0639\u0644\u06cc\u200c\u0631\u0636\u0627'
  for (const name of ['', 'Refund 漢字', 'New\u00a0York', ALI_REZA, `Dr. ${ALI_REZA} (2)`, '\u0915\u094d\u200d\u0937', '👩‍💻 Team', '👩🏽‍💻', '❤️‍🔥', '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}']) expect([name, isSeenLine(name)]).toEqual([name, true])
  for (const sign of ['\0', '\t', '\n', '\u007f', '\u00ad', '\u200b', '\u200c', '\u200d', '\u200e', '\u2028', '\u202e', '\u2060', '\u2066', '\ufeff', '\ud83d', '\u{e0041}'])
    for (const name of [sign, `a${sign}b`, `${ALI_REZA}${sign}`, `${ALI_REZA} ${sign}b`, `👩${sign}`]) expect([name, isSeenLine(name)]).toEqual([name, false])
  const from = performance.now()
  for (const long of [`${'\u0915\u094d'.repeat(50_000)}\u200db`, '👩🏽'.repeat(50_000) + '\u200d', '\u200d'.repeat(100_000)]) expect(isSeenLine(long)).toBe(false)
  expect(performance.now() - from).toBeLessThan(500)
})

test('the digits of a code out of an email, an app or another keyboard', () => {
  for (const typed of ['482913', '482 913', '482\u{a0}913\r\n', '482-913', '482\u{2011}913', '\u{200b}482913\u{feff}', '４８２９１３', '٤٨٢٩١٣', '„482 913“.', 'Code: 482913']) expect([typed, digitsIn(typed)]).toEqual([typed, '482913'])
  expect(digitsIn('m²')).toBe('')
})

test('a name shows its blanks too', () => {
  expect(nameWritten('\u00a0rounds\u200b of 5')).toBe('[U+00A0]rounds[U+200B] of 5')
  expect(written('\u00a0rounds')).toBe('\u00a0rounds')
})
