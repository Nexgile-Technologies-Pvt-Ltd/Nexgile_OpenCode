/**
 * The letters of a PDF that are signs in their font (`signsIn`), on a page that PDFium reads: a ticked box that somebody has printed from Word is the
 * letter `\uf0fe` in "ABCDEF+Wingdings". For the pages that pdf.js reads `pdf-fonts.ts` does the same.
 */
import { isWrittenOut, mayHoldSigns, signsIn } from '@nexgile/agent-spec/page-looks'
import { asPoint, isPoint } from './pdf-points.ts'

/** What is used of PDFium: pages, objects and fonts are numbers, and it writes names into its memory. */
export interface PdfiumFonts {
  _FPDFPage_CountObjects(page: number): number
  _FPDFPage_GetObject(page: number, index: number): number
  _FPDFPageObj_GetType(object: number): number
  _FPDFFormObj_CountObjects(form: number): number
  _FPDFFormObj_GetObject(form: number, index: number): number
  _FPDFTextObj_GetFont(text: number): number
  _FPDFFont_GetBaseFontName(font: number, buffer: number, length: number): number
  _FPDFText_LoadPage(page: number): number
  _FPDFText_ClosePage(text: number): void
  _FPDFText_CountChars(text: number): number
  _FPDFText_GetUnicode(text: number, index: number): number
  _FPDFText_GetTextObject(text: number, index: number): number
  _FPDFText_GetTextIndexFromCharIndex(text: number, index: number): number
  wasmExports: { malloc(size: number): number; free(at: number): void }
  HEAPU8: Uint8Array
}

const TEXT = 1
const FORM = 5
/** Groups of objects inside groups that are looked into. */
const DEPTH = 5
/** No page of a book has so many letters, and only a file that was made to do harm. */
const MOST_LETTERS = 100_000
const NAME_BYTES = 256

/** The signs of a page, by the number that PDFium gives to the letter. */
export type SignsOfPage = ReadonlyMap<number, string>
const NONE: SignsOfPage = new Map()

class Fonts {
  readonly #names = new Map<number, string>()

  constructor(readonly pdfium: PdfiumFonts) {}

  /** The font of a text on the page. 0: it has none. */
  of(object: number): number {
    return object ? this.pdfium._FPDFTextObj_GetFont(object) : 0
  }

  nameOf(font: number): string {
    if (!font) return ''
    const known = this.#names.get(font) ?? this.#nameOf(font)
    this.#names.set(font, known)
    return known
  }

  #nameOf(font: number): string {
    const at = this.pdfium.wasmExports.malloc(NAME_BYTES)
    try {
      const length = this.pdfium._FPDFFont_GetBaseFontName(font, at, NAME_BYTES)
      return length > 1 && length <= NAME_BYTES ? new TextDecoder().decode(this.pdfium.HEAPU8.slice(at, at + length - 1)) : ''
    } finally {
      this.pdfium.wasmExports.free(at)
    }
  }
}

/** Whether one of these objects is a text in a font of signs. */
function hasSigns(fonts: Fonts, count: number, objectAt: (index: number) => number, depth = 0): boolean {
  const { pdfium } = fonts
  for (let index = 0; index < count; index++) {
    const object = objectAt(index)
    const type = pdfium._FPDFPageObj_GetType(object)
    if (type === TEXT && mayHoldSigns(fonts.nameOf(fonts.of(object)))) return true
    if (type !== FORM || depth === DEPTH) continue
    if (hasSigns(fonts, pdfium._FPDFFormObj_CountObjects(object), (at) => pdfium._FPDFFormObj_GetObject(object, at), depth + 1)) return true
  }
  return false
}

/** `written`: the page as PDFium writes it. */
export function signsOn(pdfium: PdfiumFonts, page: number, written: string): SignsOfPage {
  if (written.length > MOST_LETTERS) return NONE
  const fonts = new Fonts(pdfium)
  if (!mayHoldSigns(written) && !hasSigns(fonts, pdfium._FPDFPage_CountObjects(page), (at) => pdfium._FPDFPage_GetObject(page, at))) return NONE
  const text = pdfium._FPDFText_LoadPage(page)
  try {
    // a few letters are signs, and a whole sentence is one whose font somebody has chosen by mistake. So those of one font in a line are looked at together
    const runs: { font: number; letters: { index: number; letter: string }[] }[] = []
    const all = new Map<number, string>()
    let isNew = true
    for (let index = 0, count = pdfium._FPDFText_CountChars(text); index < count; index++) {
      const code = pdfium._FPDFText_GetUnicode(text, index)
      const letter = code > 0 && code <= 0xffff ? String.fromCharCode(code) : ''
      if (letter === '\n') isNew = true
      if (letter.trim() === '') continue
      const font = fonts.of(pdfium._FPDFText_GetTextObject(text, index))
      if (isNew || font !== runs.at(-1)!.font) runs.push({ font, letters: [] })
      isNew = false
      runs.at(-1)!.letters.push({ index, letter })
      all.set(font, `${all.get(font) ?? ''}${letter}`)
    }
    const written = new Map([...all].map(([font, letters]) => [font, isWrittenOut(fonts.nameOf(font), letters)]))
    const signs = new Map<number, string>()
    for (const { font, letters } of runs) {
      const name = fonts.nameOf(font)
      const isForNumbers = written.get(font)
      const whole = letters.map(({ letter }) => letter).join('')
      if (signsIn(name, whole, isForNumbers) === whole) continue
      for (const { index, letter } of letters) {
        const seen = signsIn(name, letter, isForNumbers)
        if (seen !== letter) signs.set(index, isPoint(seen) ? asPoint(seen) : seen)
      }
    }
    return signs
  } finally {
    pdfium._FPDFText_ClosePage(text)
  }
}

/** The page as PDFium writes it, with the signs. `withPoints` has to follow. */
export function withSigns(pdfium: PdfiumFonts, page: number, written: string, signs: SignsOfPage): string {
  if (signs.size === 0) return written
  const text = pdfium._FPDFText_LoadPage(page)
  try {
    const letters = written.split('')
    let [first, last] = ['', -1]
    for (let index = 0, count = pdfium._FPDFText_CountChars(text); index < count; index++) {
      const at = pdfium._FPDFText_GetTextIndexFromCharIndex(text, index)
      if (at >= 0) last = at
      const sign = signs.get(index)
      if (sign === undefined || last >= letters.length) continue
      if (at >= 0 && letters[at] === String.fromCharCode(pdfium._FPDFText_GetUnicode(text, index))) letters[at] = sign
      // PDFium leaves out a letter that it takes for a control sign
      else if (at < 0 && last < 0) first += sign
      else if (at < 0) letters[last] += sign
    }
    return first + letters.join('')
  } finally {
    pdfium._FPDFText_ClosePage(text)
  }
}
