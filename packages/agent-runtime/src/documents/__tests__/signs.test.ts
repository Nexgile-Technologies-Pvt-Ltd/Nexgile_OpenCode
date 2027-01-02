/** Fonts that hold signs in place of letters, on the pages of a PDF that PDFium reads. All other kinds of files: `packages/file-readers/src/__tests__/signs.test.ts`. */
import { expect, test } from 'bun:test'
import { openPdf } from '@nexgile/file-readers/pdf'
import { beside, type Piece, signsPdf } from '@nexgile/file-readers/testing/signs-pdf'
import { signsIn } from '@nexgile/agent-spec/page-looks'
import { drawnPdf } from '../../testing/made-up-documents.ts'
import { convertPdf } from '../pdf.ts'

const textOf = async (file: Uint8Array): Promise<string> => {
  const read = await convertPdf(file)
  return read.kind === 'text' ? read.blocks.map(({ text }) => text).join('\n') : read.kind
}
const WINGDINGS = 'ABCDEF+Wingdings-Regular'
/** In each way in which files say, or do not say, which letters these are. */
const ways = [{ says: 'letters' }, { says: 'numbers' }, { says: 'silent' }, { says: 'letters', isMissing: true }, { says: 'silent', isMissing: true }] as const
const named = ways.map((way) => [`${way.says}${'isMissing' in way ? ', and the font is not in the file' : ''}`, way] as const)

test.each(named)('a form that was printed, and the points of a list (%s)', async (_, way) => {
  const sign = (text: string, font = WINGDINGS) => ({ text, font, ...way })
  const lines = [
    beside(60, { text: 'Delivery: ' }, sign('þ'), { text: ' Express, ' }, sign('¨'), { text: ' Standard' }),
    beside(60, sign('þ'), { text: ' Insurance' }),
    beside(60, sign('§'), { text: ' One point' }),
    beside(60, sign('Ø'), { text: ' One more' }),
    beside(60, { text: 'Night ' }, sign('l'), { text: ' day ' }, sign('¡')),
    beside(60, { text: 'Please call the office', font: WINGDINGS }),
    beside(60, { text: 'T' }, { text: 'ü', font: 'ABCDEF+Arial', says: 'letters' }, { text: 'r' }),
  ]
  const read = 'Delivery: ☑ Express, ☐ Standard\n☑ Insurance\n• One point\n• One more\nNight ● day ○\nPlease call the office\nTür'
  expect(await textOf(signsPdf([lines]))).toBe(read)
  expect(await textOf(signsPdf([lines], { isGroup: true }))).toBe(read)
})

test('a font that every program has: here PDFium itself knows what the letters are', async () => {
  const known = (font: string, text: string) => ({ text, font, says: 'known' as const })
  expect(await textOf(signsPdf([[beside(60, { text: 'Paid ' }, known('ZapfDingbats', '4'), { text: ' sent ' }, known('ZapfDingbats', '8')), beside(60, { text: '3 ' }, known('Symbol', '´'), { text: ' 4' })]]))).toBe('Paid ✔ sent ✘\n3 × 4')
})

test('a program that had no such font draws the same frame for a tick and for an empty box, and writes beside it which one is meant', async () => {
  const frame = (meant?: string) => ({ text: 'þ', font: 'ABCDEF+Inter-Regular', says: 'numbers' as const, meant })
  expect(await textOf(signsPdf([[beside(60, { text: 'Insurance: ' }, frame(), { text: ' yes ' }, frame('\uf0a8'), { text: ' no' })]]))).toBe('Insurance: ☑ yes ☐ no')
})

test('in a line from right to left, and beside letters that stand apart', async () => {
  const drawn = (text: string, from: number, step: number) => [...text].map((letter, i) => ({ text: letter, at: from + i * step }))
  expect(await textOf(drawnPdf([drawn('\uf0fc معن', 300, -7.2)]))).toBe('✓ معن')
  const apart = [...'INVOICE'].map((text, i) => ({ text, at: 60 + i * 9.5 }))
  const text = await textOf(signsPdf([[apart, beside(60, ...[...'üûüû'].flatMap((letter) => [{ text: letter, font: WINGDINGS, says: 'silent' as const }, { text: ' ' }]), { text: 'so far' })]]))
  expect(text).toBe('INVOICE\n✓ ✗ ✓ ✗ so far')
})

/** Every letter of the fonts that people use, each in a line of its own. */
const LETTERS = Array.from({ length: 224 }, (_, i) => 32 + i).filter((code) => ![32, 127, 160, 173].includes(code))
const ofWindows = (code: number) => new TextDecoder('windows-1252').decode(Uint8Array.of(code))
test.each(['Wingdings', 'Wingdings2', 'Wingdings3', 'Webdings'].flatMap((font) => named.map(([name, way]) => [font, name, way] as const)))('%s: both products read each letter as the same sign (%s)', async (font, _, way) => {
  const pages: Piece[][][] = []
  for (let at = 0; at < LETTERS.length; at += 36) pages.push(LETTERS.slice(at, at + 36).map((code) => [{ text: `n${code}x`, at: 60 }, { text: String.fromCharCode(code), at: 100, font: `ABCDEF+${font}`, ...way }]))
  const file = signsPdf(pages)
  const specs: string[] = []
  for await (const part of (await openPdf(file)).parts(1)) specs.push(part?.markdown.replace(/\\/g, '') ?? '')
  const seen = new Map(LETTERS.map((code) => [code, signsIn(font, way.says === 'numbers' ? String.fromCharCode(0xf000 + code) : ofWindows(code))]))
  const known = LETTERS.filter((code) => seen.get(code) !== ofWindows(code) && !/[\ue000-\uf8ff]/.test(seen.get(code)!))
  expect(known.length).toBeGreaterThan(0)
  for (const text of [specs.join('\n'), await textOf(file)]) {
    const read = new Map([...text.matchAll(/^n(\d+)x *(.*)$/gm)].map(([, code, sign]) => [Number(code), sign!.trim()]))
    expect(known.flatMap((code) => (read.get(code) === seen.get(code) ? [] : [`${code}: ${read.get(code)}, not ${seen.get(code)}`]))).toEqual([])
  }
})
