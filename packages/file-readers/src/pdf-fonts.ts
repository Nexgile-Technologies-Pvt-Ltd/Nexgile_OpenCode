/**
 * The letters of a PDF that are signs in their font (`signsIn`): a ticked box that somebody has printed from Word is the letter `\uf0fe` in "ABCDEF+Wingdings".
 * pdf.js knows the names of the fonts once it was asked what a page draws.
 */
import { isAnswer, isWrittenOut, mayHoldSigns, signsIn } from '@nexgile/agent-spec/page-looks'
import type { PdfWords } from './pdf-lines.ts'
import { asPoint, isPoint, SIGN_NUMBERS } from './pdf-points.ts'

/** What is used of what pdf.js knows about a font. */
interface PdfFont {
  name?: unknown
  /** Which letter each number of the font is. */
  toUnicode?: { _map?: ArrayLike<string | undefined> }
}
const isOfMac = (font: PdfFont): boolean => font.toUnicode?._map?.[0xfc] === '¸'
/** What is used of a page of pdf.js. */
export interface PdfFonts {
  commonObjs: {
    get(id: string, ready: (font: PdfFont | null) => void): unknown
    /** All that it knows by now. */
    objs?: Readonly<Record<string, { data?: (PdfFont & { loadedName?: unknown }) | null } | undefined>>
  }
}

interface Font {
  name: string
  /** pdf.js reads its letters as those of an old Mac. It does so with fonts of signs that say nothing about their letters, as Word writes them. */
  isMac: boolean
}
const UNKNOWN: Font = { name: '', isMac: false }

/** What pdf.js calls a font whose shapes are in the file. Any other font has its own name, up to the first "-". */
const IN_FILE = /^g_.+_f\d+$/
/** pdf.js says its name a moment after the page is drawn, and of a damaged font perhaps never. */
const WAIT_MS = 50
async function fontOf(page: PdfFonts, id: string): Promise<Font> {
  if (!IN_FILE.test(id)) {
    if (!mayHoldSigns(id)) return { name: id, isMac: false }
    await new Promise((done) => setTimeout(done, 0))
    const own = Object.values(page.commonObjs.objs ?? {}).flatMap((one) => (one?.data?.loadedName === id ? [one.data] : []))
    return { name: id, isMac: own.length > 0 && own.every(isOfMac) }
  }
  return new Promise((done) => {
    const late = setTimeout(() => done(UNKNOWN), WAIT_MS)
    page.commonObjs.get(id, (font) => {
      clearTimeout(late)
      done(typeof font?.name === 'string' ? { name: font.name, isMac: isOfMac(font) } : UNKNOWN)
    })
  })
}

/** pdf.js takes some letters apart, such as "¨" into a space and two points. In a font of signs each of them is one sign, "¨" an empty box. */
const APART: Readonly<Record<string, string>> = {
  ' \u0301': '´', ' \u0303': '˜', ' \u0304': '¯', ' \u0306': '˘', ' \u0307': '˙', ' \u0308': '¨', ' \u030a': '˚', ' \u030b': '˝', ' \u0327': '¸', ' \u0328': '˛',
}
const IS_APART = / [\u0301\u0303\u0304\u0306-\u0308\u030a\u030b\u0327\u0328]/g
const UPPER = Uint8Array.from({ length: 128 }, (_, i) => 128 + i)
const lettersOf = (table: 'macintosh' | 'windows-1252'): string => new TextDecoder(table).decode(UPPER)
/** The same place in the font, as a letter of Windows. */
const BY_MAC = new Map([...lettersOf('macintosh')].map((letter, i) => [letter, lettersOf('windows-1252')[i]!]))
// pdf.js writes these two otherwise
BY_MAC.set('μ', BY_MAC.get('µ')!).set('¤', BY_MAC.get('€')!)
/** The letters as they are in the font. */
function inFont(text: string, { isMac }: Font): string {
  const whole = text.replace(IS_APART, (apart) => APART[apart]!)
  return isMac ? whole.replaceAll('fi', 'ﬁ').replaceAll('fl', 'ﬂ').replace(/[^\0-~]/g, (letter) => BY_MAC.get(letter) ?? letter) : whole
}

/** The signs of a page as PDFium reads them. Null: it cannot. */
export type MeantSigns = () => Promise<readonly string[] | null>

const inOrder = (letters: readonly string[]): string => [...letters].sort().join('')
/**
 * A program that has no font with a tick and a box draws the same empty frame for both, and writes beside each which one is meant (`/ActualText`). pdf.js does
 * not read that: for it both are ticked. PDFium does.
 */
async function asMeant(items: readonly PdfWords[], meant: MeantSigns): Promise<readonly PdfWords[]> {
  const letters = items.flatMap(({ str }) => str.match(SIGN_NUMBERS) ?? [])
  if (!letters.some((letter) => isAnswer(signsIn('', letter)))) return items
  const others = await meant()
  if (others?.length !== letters.length || inOrder(others) === inOrder(letters)) return items
  let at = 0
  return items.map((item) => ({ ...item, str: item.str.replace(SIGN_NUMBERS, () => others[at++]!) }))
}

/** The words with the signs that a person sees. `meant` is null where pdf.js was not asked what the page draws. */
export async function inSigns(given: readonly PdfWords[], page: PdfFonts, meant: MeantSigns | null): Promise<PdfWords[]> {
  if (!meant) return [...given]
  const items = await asMeant(given, meant)
  const fonts = new Map<string, Font>()
  for (const { fontName, str } of items) if (fontName && str.trim() !== '') fonts.set(fontName, UNKNOWN)
  await Promise.all([...fonts.keys()].map(async (id) => fonts.set(id, await fontOf(page, id))))
  const all = new Map<string, string>()
  const read = items.map((item) => {
    const [id, font] = [item.fontName ?? '', fonts.get(item.fontName ?? '') ?? UNKNOWN]
    const letters = mayHoldSigns(font.name) ? inFont(item.str, font) : item.str
    if (mayHoldSigns(font.name)) all.set(id, `${all.get(id) ?? ''}${letters}`)
    return { item, id, font, letters }
  })
  const written = new Map([...all].map(([id, text]) => [id, !fonts.get(id)!.isMac && isWrittenOut(fonts.get(id)!.name, text)]))
  return read.map(({ item, id, font, letters }) => {
    if (!all.has(id) && !mayHoldSigns(letters)) return item
    const seen = signsIn(font.name, letters, written.get(id))
    return seen === letters ? item : { ...item, str: isPoint(seen) ? asPoint(seen) : seen }
  })
}
