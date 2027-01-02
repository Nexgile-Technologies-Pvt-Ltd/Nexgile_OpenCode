/**
 * The text of a page of a PDF with what stands on top of it (`pdf-on-top.ts` of `@nexgile/file-readers`): the answers of a form behind their questions, what
 * somebody has typed or drawn over the page, and comments. This runs only in processes of their own.
 */
import { AttachedNames } from '@nexgile/file-readers/attached-names'
import { codeOf, lettersOn, onTopOf, type PageOnTop, type PdfiumOnTop, type PdfLetter } from '@nexgile/file-readers/pdf-on-top'
import { listed, type Placed, placedOn } from '@nexgile/file-readers/pdf-placed'
import { plainWords } from '@nexgile/agent-spec/documents'
import type { Noticed } from './whole/said.ts'

/** What stands for the beginning and the end of struck words until a text is cut into its parts (`struck.ts` of `agent-spec`). */
const SIGNS = { struckStart: '\uE000', struckEnd: '\uE001' }

/** What was found on all pages of a file. */
export class OnPages {
  private readonly counts = new Map<Noticed['code'], number>()
  /** Of the files that are attached at a place on a page. */
  readonly files: string[] = []

  /** `names`: those of the files that belong to the PDF as a whole are in them already. */
  constructor(private readonly names = new AttachedNames()) {}

  /** `text`: the page as it was read, with `\n` between its lines. `isPicture`: what it shows is no text of its own. */
  add(pdfium: PdfiumOnTop, of: PageOnTop, text: string, isPicture: boolean): string {
    const { things, hidden } = onTopOf(pdfium, of)
    if (hidden > 0) this.count('hidden_text', hidden)
    if (things.length === 0) return text
    for (const thing of things) {
      const code = thing.kind === 'struck' ? 'struck_text' : codeOf(thing)
      if (code) this.count(code)
      if (thing.kind === 'file') this.files.push((thing.text = this.names.next(thing.text)))
    }
    const letters = isPicture ? [] : lettersOn(pdfium, of.page)
    // whoever fills in a form cannot write our signs into it
    const places = placedOn(letters, things, SIGNS).map((place) => (place.text === SIGNS.struckStart || place.text === SIGNS.struckEnd ? place : { ...place, text: plainWords(place.text) }))
    if (places.length === 0) return [text, ...listed(things).map(plainWords)].filter((part) => part.trim() !== '').join('\n')
    return written(text, letters, places)
  }

  get noticed(): Noticed[] {
    return [...this.counts].map(([code, count]) => ({ code, count, places: [] }))
  }

  private count(code: Noticed['code'], more = 1): void {
    this.counts.set(code, (this.counts.get(code) ?? 0) + more)
  }
}

/** Puts them into the lines. What was read can have other spaces than PDFium gives, and another order of the letters where a line is read from right to left. */
function written(text: string, letters: readonly PdfLetter[], places: readonly Placed[]): string {
  const lines = text.split('\n')
  const own = new Map<number, PdfLetter[]>()
  for (const letter of letters) {
    const line = own.get(letter.line)
    if (line) line.push(letter)
    else own.set(letter.line, [letter])
  }
  const isSame = lines.length > (letters.at(-1)?.line ?? 0)
  /** For each line what comes into it, by the number of its visible letters before that, and what comes behind it. */
  const into = lines.map((): Array<{ at: number; text: string; isBefore: boolean }> => [])
  /** By the row in which they stand on the page. */
  const behind = new Map<number, Map<number, string>>()
  for (const [number, place] of places.entries()) {
    const line = 'line' in place ? place.line : letters['before' in place ? place.before : place.after]!.line
    const at = Math.max(-1, Math.min(isSame ? line : lines.length - 1, lines.length - 1))
    if ('line' in place || !isSame || at < 0) {
      const rows = behind.get(at) ?? new Map<number, string>()
      const row = 'line' in place ? place.row : -1 - number
      behind.set(at, rows.set(row, rows.has(row) ? `${rows.get(row)} ${place.text}` : place.text))
    } else {
      const all = own.get(line)!
      const index = all.indexOf(letters['before' in place ? place.before : place.after]!)
      const visible = all.slice(0, 'before' in place ? index : index + 1).filter(({ letter }) => letter.trim() !== '').length
      into[at]!.push({ at: visible, text: place.text, isBefore: 'before' in place })
    }
  }
  const rows = (at: number): string[] => [...(behind.get(at)?.values() ?? [])]
  return [...rows(-1), ...lines.flatMap((line, at) => [withInside(line, into[at]!), ...rows(at)])].join('\n')
}

function withInside(line: string, pieces: ReadonlyArray<{ at: number; text: string; isBefore: boolean }>): string {
  if (pieces.length === 0) return line
  const sorted = pieces.map((piece, order) => ({ ...piece, order })).sort((a, b) => a.at - b.at || Number(a.isBefore) - Number(b.isBefore) || a.order - b.order)
  let out = ''
  let [seen, next] = [0, 0]
  const put = (isBefore: boolean): void => {
    for (; next < sorted.length && sorted[next]!.at === seen && sorted[next]!.isBefore === isBefore; next++) {
      const { text } = sorted[next]!
      const isSign = text === SIGNS.struckStart || text === SIGNS.struckEnd
      out += isSign ? text : isBefore ? `${/\S$/.test(out) && !out.endsWith(SIGNS.struckStart) ? ' ' : ''}${text} ` : `${out === '' || /\s$/.test(out) ? '' : ' '}${text}`
    }
  }
  put(false)
  for (const letter of line) {
    if (letter.trim() !== '') {
      // behind the letter before it, unless a space did it already
      put(false)
      put(true)
      // a point belongs to the words before it
      if (/[\])]$/.test(out) && seen > 0 && sorted[next - 1]?.at === seen && !sorted[next - 1]!.isBefore && /[^\p{P}]|[([„“"'«]/u.test(letter)) out += ' '
      seen++
      out += letter
      put(false)
    } else out += letter
  }
  // where the line that was read has fewer letters, the rest stands at its end
  for (; next < sorted.length; next++) out += `${/\S$/.test(out) ? ' ' : ''}${sorted[next]!.text}`
  return out.trimEnd()
}
