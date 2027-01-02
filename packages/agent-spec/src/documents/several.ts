/**
 * Somebody lays the post of a morning on the scanner and presses once: one file, twelve pages, five invoices (#2215). Nothing in the file says so.
 * The pages do: their numbers begin again, or the number of the invoice is another one. No model takes part in this.
 *
 * What a page does not say is not guessed: it belongs to the document before it.
 */
import type { Part } from './parts.ts'

export interface DocumentInFile {
  /** The first and the last page, as the file counts them. */
  from: number
  to: number
  /** What it calls itself: the number of the invoice. Null: no page says one. */
  number: string | null
  /** By its own counting ("Page 1 of 3"), these pages are not in the file: two sheets went through the scanner at once. */
  missing: number[]
}

/** "Page 2 of 3", as a page says it itself. */
interface Counted {
  page: number
  /** Null: it says only which one it is. */
  of: number | null
}

const PAGE = /^Page (\d+)$/u
/** Around the text of a page. In the middle of it "page 1 of 3" speaks about another paper. */
const LINES_AROUND = 8
/** A book has more, and a scan of a pile of papers does not. */
const MOST_COUNTED = 999
const WORD = String.raw`(?:pages?|pg\.|p\.|seiten?|s\.|blatt|feuille|feuillet|páginas?|pág\.|página|hoja|folha|pagina|pag\.|foglio|sida|sidan|sid\.|side|sivu|strona|str\.|strana|stránka|stran|stranica|oldal|pagină|lehekülg|lapa|puslapis|sayfa|σελίδα|σελ\.|страница|стр\.|сторінка|صفحة|עמוד|페이지|ページ)`
const OF = String.raw`(?:\/|\||of|von|aus|de|du|di|del|da|do|af|av|sur|van|z|ze|od|iz|din|no|iš|από|из|із|от|من|מתוך)`
const COUNTED = [
  new RegExp(String.raw`(?<![\p{L}\d])${WORD}\s{0,2}[:#]?\s{0,2}(\d{1,3})\s{0,3}${OF}\s{0,3}(\d{1,3})(?![\d.,]*\d)`, 'giu'),
  // "2. oldal / 3"
  new RegExp(String.raw`(?<![\p{L}\d])(\d{1,3})\.?\s?${WORD}\s{0,3}${OF}\s{0,3}(\d{1,3})(?![\d.,]*\d)`, 'giu'),
]
/** Alone in its line, as at the foot of a page: "2/3", "- 2 / 3 -". */
const COUNTED_ALONE = /^\W{0,3}(\d{1,3})\s{0,2}\/\s{0,2}(\d{1,3})\W{0,3}$/u
const ONLY_ITS_NUMBER = new RegExp(String.raw`^\W{0,3}${WORD}\s{0,2}[:#]?\s{0,2}(\d{1,3})\W{0,3}$`, 'iu')

const NUMBER_WORD = String.raw`(?:n\.?º|nos?|nr|n|num|number|nummer|numéro|numero|número|numer|číslo|č|broj|br|номер|№|αριθμός|αρ|id)`
/** "Faktura VAT nr", "Facture d'acompte n°": what kind of invoice it is stands before its number. */
const OF_KIND = String.raw`(?:\s(?:vat|tva|iva|koryg\p{L}{3,8}|zaliczkowa|końcowa|pro[ -]?forma|simplificada|rectificativa|ordinaria|elettronica|d['’]acompte|finale))?`
/** What a paper calls itself. Of two kinds on one file the first one counts: an invoice also names the delivery notes that it is for. */
const KINDS: readonly string[] = [
  'invoice|rechnungs?|facture|factura|fattura|fatura|factuur|faktura|faktury|lasku|laskun|számla|račun|τιμολόγιο|счет|счёт|рахунок|credit[ -]?note|credit[ -]?memo|gutschrifts?|avoir|nota de crédito|nota di credito|creditnota|kreditnota|stornorechnungs?',
  // where no page is an invoice
  'delivery[ -]?note|packing[ -]?slip|lieferscheins?|bon de livraison|albarán|documento di trasporto|ddt|pakbon|följesedel|følgeseddel',
]
interface Label {
  before: RegExp
  /** In the head of a table: the number stands in the cell below or beside it. */
  alone: RegExp
}
const LABELS = KINDS.map((words): Label => ({
  before: new RegExp(String.raw`(?<!\p{L})(?:${words})${OF_KIND}[\s-]{0,2}(?:${NUMBER_WORD}(?!\p{L}))?(?!\p{L})[\s.:#°º]{0,5}`, 'giu'),
  alone: new RegExp(String.raw`^(?:${words})${OF_KIND}[\s-]{0,2}${NUMBER_WORD}[\s.:#°º]{0,5}$`, 'iu'),
}))
/**
 * "Schlussrechnung Nr. 18", "Abschlagsrechnung Nr. 17": only where a page says no other number. The last invoice for a house names those before it, and its own
 * stands behind "Rechnungsnummer".
 */
const COMPOUND: Label = { before: new RegExp(String.raw`(?<!\p{L})\p{L}{3,20}rechnungs?[\s-]{0,2}${NUMBER_WORD}(?!\p{L})[\s.:#°º]{0,5}`, 'giu'), alone: new RegExp(String.raw`^\p{L}{3,20}rechnungs?[\s-]{0,2}${NUMBER_WORD}[\s.:#°º]{0,5}$`, 'iu') }
/** "Questions about this invoice: 0800 123 4567" */
const IS_TO_CALL = /^(?:0\d{1,5}\s\d{3,}|\d+(?:\s\d{2,}){2,})/u
/** `RE-2027-0815`, `4711/2027`, `RE 2027 0815` */
const VALUE = /^(?:(?!(?:EUR|USD|GBP|CHF|PLN|SEK|DKK|NOK|CZK)\b)\p{Lu}{1,4}\s\d{2,}(?:\s\d{2,})?|[\p{Lu}\d][\p{L}\d]*(?:[-/._][\p{L}\d]+)*)(?![\p{L}\d]|[.,]\d|\s?\p{Sc})/u
const HAS_DIGITS = /\d.*\d/u
/** What is longer is no number, and the words of a page stand in our own sentence there. */
const LONGEST = 30
/** "Invoice 03/04/2027" and "Rechnung 2027" say a day and a year. */
const IS_A_DAY = /^(?:\d{1,2}[./-]\d{1,2}[./-](?:\d{2}|\d{4})|\d{4}[./-]\d{1,2}[./-]\d{1,2}|(?:19|20)\d{2})$/u
const valueAt = (text: string | undefined): string | null => {
  const value = VALUE.exec(text ?? '')?.[0]
  return value !== undefined && value.length <= LONGEST && HAS_DIGITS.test(value) && !IS_A_DAY.test(value) && !IS_TO_CALL.test(text!) ? value : null
}

/** "pages 3 to 5", as a person says it. */
export const pagesOfDocument = ({ from, to }: Pick<DocumentInFile, 'from' | 'to'>): string => (from === to ? `page ${from}` : `pages ${from} to ${to}`)

/** The documents of a file, in their order. None: nothing says that there are several, or that a page is missing. `parts`: of one file, with its pages as their places. */
export function documentsIn(parts: readonly Part[]): DocumentInFile[] {
  const pages = pagesWith(parts)
  if (pages.length === 0) return []
  const numbers = ownNumbers(pages.map(({ text }) => text))
  const found: Array<DocumentInFile & { seen: Counted[] }> = []
  for (const [index, { page, text }] of pages.entries()) {
    const counted = countedOn(text)
    const number = numbers[index]!
    let open = found.at(-1)
    const before = open && counted && number !== null ? countedBefore(open, counted, number) : null
    if (open && before) {
      open.to = before.from - 1
      open.seen = []
      found.push((open = before))
    }
    if (open && !beginsNew(open, counted, number)) {
      open.to = page
      open.number ??= number
      if (counted) open.seen.push(counted)
    } else found.push({ from: page, to: page, number, missing: [], seen: counted ? [counted] : [] })
  }
  const all = found.map(({ seen, ...one }) => ({ ...one, missing: missingIn(one, seen) }))
  return all.length > 1 || all.some(({ missing }) => missing.length > 0) ? all : []
}

/**
 * A pile that went through the other way round: an invoice of one page that counts nothing, and then "page 2 of 2" before "page 1 of 2". Only the last one says
 * that the one before it is not of that invoice. Null: nothing of it belongs to this page.
 */
function countedBefore(open: DocumentInFile & { seen: readonly Counted[] }, { page, of }: Counted, number: string): (DocumentInFile & { seen: Counted[] }) | null {
  const { from, to, seen } = open
  const isOfThis = of !== null && seen.length > 0 && seen.length < to - from + 1 && seen.every((one) => one.of === of && one.page > page)
  return isOfThis && open.number !== null && !isSame(open.number, number) ? { from: to - seen.length + 1, to, number: null, missing: [], seen: [...seen] } : null
}

function beginsNew(open: DocumentInFile & { seen: readonly Counted[] }, counted: Counted | null, number: string | null): boolean {
  const last = open.seen.at(-1)
  if (counted && last) {
    if (counted.of === null || last.of === null) {
      if (counted.page <= last.page) return true
    } else {
      // the last page lies on top when a pile went through the other way round: then they count down
      return counted.of !== last.of || open.seen.some(({ page }) => page === counted.page)
    }
  } else if (counted?.page === 1 && open.number !== null) return number === null || !isSame(number, open.number)
  // a cover has neither a count nor a number, and belongs to what follows
  return number !== null && open.number !== null && !isSame(number, open.number)
}

/** Only where each of its pages counts: one that says nothing could be the one that seems to be missing. */
function missingIn({ from, to }: DocumentInFile, seen: readonly Counted[]): number[] {
  const of = seen[0]?.of ?? null
  if (of === null || seen.length !== to - from + 1 || seen.length >= of) return []
  const there = new Set(seen.map(({ page }) => page))
  return Array.from({ length: of }, (_, index) => index + 1).filter((page) => !there.has(page))
}

function pagesWith(parts: readonly Part[]): Array<{ page: number; text: string }> {
  const pages = new Map<number, string>()
  for (const { place, text } of parts) {
    const page = Number(PAGE.exec(place)?.[1] ?? 0)
    if (page === 0) return []
    pages.set(page, pages.has(page) ? `${pages.get(page)}\n${text}` : text)
  }
  return [...pages].map(([page, text]) => ({ page, text })).sort((a, b) => a.page - b.page)
}

/** What the head or the foot of a page says about it. Null: nothing, or two different things. */
function countedOn(text: string): Counted | null {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  const around = lines.length <= 2 * LINES_AROUND ? lines : [...lines.slice(0, LINES_AROUND), ...lines.slice(-LINES_AROUND)]
  const said = (read: (line: string) => Counted[]): Counted | null | undefined => {
    const all = around.flatMap(read).filter(({ page, of }) => page >= 1 && page <= (of ?? MOST_COUNTED) && (of ?? 1) <= MOST_COUNTED)
    if (all.length === 0) return undefined
    return all.every(({ page, of }) => page === all[0]!.page && of === all[0]!.of) ? all[0]! : null
  }
  const both = (match: RegExpExecArray | RegExpMatchArray): Counted => ({ page: Number(match[1]), of: Number(match[2]) })
  return said((line) => COUNTED.flatMap((way) => [...line.matchAll(way)].map(both)).slice(0, 2))
    ?? said((line) => { const match = COUNTED_ALONE.exec(line); return match ? [both(match)] : [] })
    ?? said((line) => { const match = ONLY_ITS_NUMBER.exec(line); return match ? [{ page: Number(match[1]), of: null }] : [] })
    ?? null
}

/** What each page calls itself, in the kind of paper that the file is about. Null: nothing, or several of them, as in a list of open invoices. */
function ownNumbers(texts: readonly string[]): Array<string | null> {
  for (const label of LABELS) {
    const numbers = texts.map((text) => {
      const said = numbersOn(text, label)
      return theOne(said.length === 0 && label === LABELS[0] ? numbersOn(text, COMPOUND) : said)
    })
    if (numbers.some((number) => number !== null)) return numbers
  }
  return texts.map(() => null)
}

/** Null: a page says none, or several of them. */
const theOne = (numbers: readonly string[]): string | null => (numbers.length > 0 && numbers.every((one) => isSame(one, numbers[0]!)) ? numbers[0]! : null)

function numbersOn(text: string, { before, alone }: Label): string[] {
  const found: string[] = []
  const rows = text.split('\n').map((line) => line.split(' | ').map((cell) => cell.trim()))
  for (const [at, cells] of rows.entries()) {
    for (const [column, cell] of cells.entries()) {
      if (alone.test(cell)) {
        const below = [1, 2].map((more) => (rows[at + more]?.length === cells.length && cells.length > 1 ? valueAt(rows[at + more]![column]) : null))
        // two of them, one below the other: a list of what is open, and not the head of this paper
        if (below[0] && below[1]) return [below[0], below[1]]
        const value = below[0] ?? valueAt(cells[column + 1])
        if (value !== null) found.push(value!)
      } else for (const match of cell.matchAll(before)) {
        const value = valueAt(cell.slice(match.index + match[0].length))
        if (value !== null) found.push(value)
      }
    }
  }
  return found
}
/** In a scan, one page can have an O where the next one has a zero. */
const MIXED_UP: Readonly<Record<string, string>> = { O: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', B: '8' }
const isSame = (a: string, b: string): boolean => plain(a) === plain(b)
const plain = (number: string): string => number.replace(/[^\p{L}\d]/gu, '').toUpperCase().replace(/[OQILZSB]/gu, (sign) => MIXED_UP[sign]!)
