/** Lines of Arabic and Hebrew in a PDF. Every program draws them in an order of its own, and a reader finds them from right to left. */
import { describe, expect, test } from 'bun:test'
import { drawnPdf, type DrawnSign } from '../../testing/made-up-documents.ts'
import { randomFrom } from '../../testing/random.ts'
import { convertPdf } from '../pdf.ts'
import { readRightToLeft } from '../right-to-left.ts'

const read = async (file: Uint8Array): Promise<string> => {
  const file_ = await convertPdf(file)
  return file_.kind === 'text' ? file_.blocks.map(({ text }) => text).join('\n') : file_.why
}

const RIGHT = /[\p{Script=Arabic}\p{Script=Hebrew}]/u
const OTHER_SIDE: Record<string, string> = { '(': ')', ')': '(' }
/** Two letters that a font for Arabic draws as one sign. */
const SIGNS = /لا|لأ|في|لم|تم|\S|\s/gu
/** What stands on the page from left to right, for a text that is read from right to left: its pieces from the last one on, and only those of Arabic and Hebrew turned. */
const seen = (...pieces: string[]): string[] => pieces.reverse().flatMap((piece) => (RIGHT.test(piece) || !/[\p{L}\p{N}]/u.test(piece) ? piece.match(SIGNS)!.reverse().map((sign) => OTHER_SIDE[sign] ?? sign) : [...piece]))

/** One after the other from the left side on. */
function placed(signs: readonly string[], { from = 60, hasSpaces = true } = {}): DrawnSign[] {
  let at = from
  return signs.flatMap((text) => {
    const sign = { text, at }
    at += text === ' ' ? 3.6 : 7.2
    return text === ' ' && !hasSpaces ? [] : [sign]
  })
}
/** The orders in which programs draw a line: from left to right, from right to left, and word by word with the letters of each from the left. */
const ORDERS: ReadonlyArray<[string, (line: DrawnSign[]) => DrawnSign[]]> = [
  ['from the left', (line) => line],
  ['from the right', (line) => [...line].reverse()],
  ['word by word from the right', (line) => line.reduce<DrawnSign[][]>((words, sign) => (sign.text === ' ' ? [...words, [sign], []] : [...words.slice(0, -1), [...words.at(-1)!, sign]]), [[]]).reverse().flat()],
]

describe('a line that is read from right to left', () => {
  const lines: Array<[string, string[]]> = [
    ['a sentence', ['يمكن إرجاع البضائع خلال شهر.']],
    ['two letters in one sign', ['لا يتم ذلك في المستودع إلا للأجهزة']],
    ['a word that is one sign', ['لا', ' ', 'في']],
    ['a number', ['خلال ', '30', ' يوما من الشراء']],
    ['numbers with points and strokes', ['الرسوم ', '1,250.50', ' ريالا قبل ', '2026/03/04', '.']],
    ['words of another script', ['رقم الفاتورة ', 'INV-2041', ' مع الطلب']],
    ['a sentence of another script', ['الضمان: ', 'The guarantee covers two years', ' في كل الدول.']],
    ['an address', ['راجع الموقع ', 'www.example.test', ' أولا']],
    ['brackets', ['الرسوم (في ألمانيا) و(في فرنسا) مختلفة']],
    ['the number of a list', ['1', '- إذا كنت تريد ذلك']],
    ['Hebrew', ['ניתן להחזיר מוצרים תוך ', '30', ' ימים, ויש לצרף את חשבונית ', 'INV-2041', '.']],
  ]
  test.each(lines)('%s', async (_, pieces) => {
    const text = pieces.join('')
    for (const [order, ordered] of ORDERS) for (const hasSpaces of [true, false])
      expect([order, hasSpaces, await read(drawnPdf([ordered(placed(seen(...pieces), { hasSpaces }))]))]).toEqual([order, hasSpaces, text])
  })

  test('whatever stands beside what', async () => {
    const random = randomFrom(20261229)
    const WORDS = ['قواعد', 'الإرجاع', 'في', 'لا', 'المستودع', 'كلها', 'تم', 'לכל', 'המוצרים', 'בקשה']
    for (let round = 0; round < 60; round++) {
      const words = Array.from({ length: 2 + random.below(6) }, (_, at) => (at > 0 && random.below(3) === 0 ? random.pick(['30', '12.50', '2026/03/04', 'INV-2041', 'www.example.test', 'EU']) : random.pick(WORDS)))
      // two of them side by side can be read in either order, and nobody can say which one was meant
      const line = words.filter((word, at) => at === 0 || RIGHT.test(word) || RIGHT.test(words[at - 1]!))
      const pieces = line.flatMap((word, at) => [...(at === 0 ? [] : [random.pick([' ', '، '])]), word])
      const drawn = placed(seen(...pieces), { hasSpaces: random.below(2) === 0 })
      const mixed = random.pick([...ORDERS.map(([, ordered]) => ordered)])(drawn)
      // the line above it says which side such a page begins on
      expect([round, await read(drawnPdf([placed(seen('قواعد الإرجاع في كل البلدان')), mixed]))]).toEqual([round, `قواعد الإرجاع في كل البلدان\n${pieces.join('')}`])
    }
  }, 60_000)

  test('a line of a table has its first cell on the right side', async () => {
    const [price, days, land] = [placed([...'4.90'], { from: 60 }), placed(seen('30', ' يوما'), { from: 200 }), placed(seen('ألمانيا'), { from: 400 })]
    const [fee, limit, country] = [placed(seen('الرسوم'), { from: 60 }), placed(seen('المهلة'), { from: 200 }), placed(seen('البلد'), { from: 400 })]
    for (const cells of [[[...fee, ...limit, ...country], [...price, ...days, ...land]], [[...country, ...limit, ...fee], [...land, ...days, ...price]]]) expect(await read(drawnPdf(cells))).toBe('البلد المهلة الرسوم\nألمانيا 30 يوما 4.90')
    // two cells of another script are two cells there too
    expect(await read(drawnPdf([[...fee, ...limit, ...country], [...placed([...'INV-1'], { from: 60 }), ...placed([...'EUR 5'], { from: 200 }), ...placed(seen('الرقم'), { from: 400 })]]))).toBe('البلد المهلة الرسوم\nالرقم EUR 5 INV-1')
  })

  test('marks stand on their letters, and a stroke that only fills the line is gone', async () => {
    // the mark is drawn last and higher, which is another line for PDFium
    const word = placed(seen('محام'))
    expect(await read(drawnPdf([[...word, { text: 'ٍ', at: word[0]!.at + 2, width: 100, rise: 4 }, ...placed(seen(' أثناء'), { from: 20.4 })]]))).toBe('محامٍ أثناء')
    expect(await read(drawnPdf([placed(seen('التنميــة المستدامـة'))]))).toBe('التنمية المستدامة')
    // behind a letter that stands alone, it is a part of the word: "of the year of the Hijra"
    expect(await read(drawnPdf([placed(seen('عام ', '1448', ' هـ'))]))).toBe('عام 1448 هـ')
  })

  test('a sign in front of a number belongs to it, and the groups of a phone number keep their order', async () => {
    const line = (...signs: string[]) => read(drawnPdf([placed(signs)]))
    // at the beginning of a line it is the number of a list, whichever program has drawn the stroke
    expect(await line(...seen('الحرارة'), ' ', ...'-5')).toBe('5- الحرارة')
    expect(await line(...'%50', ' ', ...seen('الحصة'))).toBe('الحصة 50%')
    expect(await line(...'50%', ' ', ...seen('الحصة'))).toBe('الحصة 50%')
    expect(await line(...'-5', ' ', ...seen('الحرارة'))).toBe('الحرارة -5')
    expect(await line(...'+44 20 7946 0958', ' ', ...seen('الهاتف'))).toBe('الهاتف +44 20 7946 0958')
  })
})

test('a line with very many letters, marks and numbers costs no time', () => {
  // as PDFium would tell them, and none of it is a real page
  const page = (letters: string[]) => ({
    _FPDFText_LoadPage: () => 1, _FPDFText_ClosePage: () => {}, _FPDFText_CountChars: () => letters.length, _FPDFText_GetUnicode: (_: number, at: number) => letters[at]!.codePointAt(0)!, _FPDFText_GetCharAngle: () => 0,
    HEAPU8: new Uint8Array(64), wasmExports: { malloc: () => 0, free: () => {} },
    _FPDFText_GetLooseCharBox(_: number, at: number) { new Float32Array(this.HEAPU8.buffer, 0, 4).set([at * 7, 12, at * 7 + 7, 0]); return 1 },
    _FPDFText_GetCharOrigin(_: number, at: number) { new Float64Array(this.HEAPU8.buffer, 16, 2).set([at * 7, 0]); return 1 },
  })
  const begun = performance.now()
  for (const piece of ['ا', 'اٍ', '1;', '1 ', 'ا(', 'aا', 'ـ', 'اـٍ', '+1', 'ا\n', '1\n']) {
    const letters = [...`ا${piece.repeat(Math.floor(90_000 / piece.length))}ا`]
    const text = letters.join('').replaceAll('\n', '\r\n')
    const read = readRightToLeft(page(letters), 0, text)
    expect([piece, [...read].filter((letter) => letter === 'ا').length]).toEqual([piece, letters.filter((letter) => letter === 'ا').length])
  }
  expect(performance.now() - begun).toBeLessThan(10_000)
  // more than any page has: it stays as PDFium reads it
  expect(readRightToLeft(page([]), 0, 'ا'.repeat(100_001))).toBe('ا'.repeat(100_001))
})

describe('other lines', () => {
  test('in a line from left to right only the words from right to left are turned', async () => {
    const signs = [...'The word is ', ...seen('إرجاع البضائع'), ...' or ', ...seen('החזרת מוצרים'), ...', see page 4.']
    for (const [order, ordered] of ORDERS) expect([order, await read(drawnPdf([ordered(placed(signs))]))]).toEqual([order, 'The word is إرجاع البضائع or החזרת מוצרים, see page 4.'])
  })

  test('a line without such a word stays as it is, also on a page with others, and a number alone is read as the lines around it', async () => {
    expect(await read(drawnPdf([placed(seen('قواعد الإرجاع في كل البلدان')), placed([...'The rules (of 2026) hold.']), placed([...'.2026/03/04'])]))).toBe('قواعد الإرجاع في كل البلدان\nThe rules (of 2026) hold.\n2026/03/04.')
    expect(await read(drawnPdf([placed([...'.5 (a) 1 - 2'])]))).toBe('.5 (a) 1 - 2')
    // more letters of such words than others do not make such a line of it: it begins and ends with other ones
    expect(await read(drawnPdf([placed([...'See ', ...seen('المستودع الإرجاع'), ...' here'])]))).toBe('See المستودع الإرجاع here')
  })

  test('one that is drawn upwards is left to PDFium', async () => {
    const upwards = await read(drawnPdf([placed(seen('قواعد'))], { turned: true }))
    expect([...upwards].filter((letter) => RIGHT.test(letter)).sort()).toEqual([...'قواعد'].sort())
  })
})
