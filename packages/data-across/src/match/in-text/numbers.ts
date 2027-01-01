/** The numbers in a text that the text itself calls those of a customer, an order or a product. Whether there is such a one is asked afterwards. Pure. */
import type { Labels } from './words.ts'

export interface SaidNumber {
  /** As it stands there, and then without the letters that can be the word before it: "D 4711". "l711" stays as it is: without its first sign it is the number of somebody else. */
  forms: string[]
  /** Where it begins in the text. */
  at: number
  /** No word says whose number it is, so it counts only when it is written exactly as in the source. */
  isBare?: true
}

/** "4711", "C-004711", "D 4711", "47.11-3". */
const TOKEN = String.raw`(?:\p{L}{1,5}[-–./ ]?)?\d[\p{L}\d]*(?:[-–./][\p{L}\d]+)*`
/** "Your customer number with us is: 4711". Over the end of a line, a cell of a table or a bracket nothing but signs may stand. */
const FILL = String.raw`(?:[^\d\n|;]{0,40}?|[\s:|.#(–-]{0,12})`
const BEHIND_NAMED = new RegExp(String.raw`^\.?${FILL}(?<![\p{L}\d])(${TOKEN})`, 'u')
const BEHIND_ALONE = new RegExp(String.raw`^\.?[ \t]{0,2}[:#(|]?[ \t]{0,2}(${TOKEN})`, 'u')
/** "Customers 4711, 4712 and 4713". */
const ONE_MORE = new RegExp(String.raw`^\s{0,2}(?:,|;|/|&|\+|und|and|et|y|e|i|en|oder|or|ou|sowie)\s{1,2}(?:[Nn](?:os?|rn?|°)\.?\s?)?(${TOKEN})`, 'u')
const ANYWHERE = new RegExp(String.raw`(?<![\p{L}\d])(?=[\p{L}\d./–-]*\d{3})${TOKEN}(?![\p{L}\d])`, 'gu')

const DAY = /^(?:\d{1,2}[./-]\d{1,2}[./-](?:\d{2}|\d{4})|\d{4}-\d{2}-\d{2})\.?$/
/** What makes an amount, a length or a time of it. */
const UNIT = /^\s?(?:%|‰|€|\$|£|eur\b|euro\b|usd\b|gbp\b|pln\b|chf\b|days?\b|weeks?\b|months?\b|years?\b|tagen?\b|wochen?\b|monate?n?\b|jahren?\b|jours?\b|mois\b|dni\b|días?\b|giorni\b|stück\b|pcs\b|pieces\b|kg\b|mm\b|cm\b|m\b|[.,]\d{2}\s?(?:€|eur))/iu

/** Each form in which the number can be meant, the longest first. */
function formsOf(token: string): string[] {
  const said = token.replace(/[-–./]+$/u, '')
  const digits = said.replace(/^\p{L}{1,5} (?=\d)/u, '')
  // "C 4711" can be all of it
  return /^\p{Lu}{1,3} /u.test(said) ? [said, digits] : [digits]
}
const isNumber = (token: string, behind: string): boolean => !DAY.test(token) && !DAY.test(token.replace(/^\p{L}{1,5}[ .]/u, '')) && !UNIT.test(behind)
const digitsIn = (token: string): number => token.replace(/\D/g, '').length

/** The cells of a line of a table in the text, each with its place. Null: it is no line of a table. */
function cellsOf(line: string, from: number): Array<{ text: string; at: number }> | null {
  if (!/^\s*\|.*\|\s*$/u.test(line)) return null
  const cells: Array<{ text: string; at: number }> = []
  let at = line.indexOf('|') + 1
  for (const text of line.slice(at, line.lastIndexOf('|')).split('|')) {
    cells.push({ text, at: from + at })
    at += text.length + 1
  }
  return cells
}

/** In the order in which they stand there. */
export function numbersIn(text: string, { named, alone, other }: Labels): SaidNumber[] {
  const found = new Map<number, SaidNumber>()
  const takes = (token: string, at: number): void => {
    if (!found.has(at)) found.set(at, { forms: formsOf(token), at })
  }
  const isOfOther = (between: string): boolean => between.search(other) >= 0
  /** "Customer no. 4711, sheet 2": behind the comma another thing is counted. "C 4712" and "4712" go on. */
  const goesOn = (token: string): boolean => { const word = /^\p{L}+(?=[. ])/u.exec(token)?.[0]; return word === undefined || word === word.toUpperCase() }
  const after = (label: RegExpMatchArray, behind: RegExp, least: number): void => {
    let from = label.index! + label[0].length
    let rest = text.slice(from, from + 120)
    let next = behind.exec(rest)
    if (next && isOfOther(rest.slice(0, next[0].length - next[1]!.length) + (/^\p{L}+(?=[. ])/u.exec(next[1]!)?.[0] ?? ''))) return
    while (next) {
      const [at, token] = [from + next[0].length - next[1]!.length, next[1]!]
      const end = at + token.length
      if (!isNumber(token, text.slice(end, end + 12)) || digitsIn(token) < least) return
      takes(token, at)
      from = end
      rest = text.slice(from, from + 60)
      next = ONE_MORE.exec(rest)
      if (next && !goesOn(next[1]!)) return
    }
  }
  for (const label of text.matchAll(named)) after(label, BEHIND_NAMED, 1)
  // "the customer 30 days later": a short one needs the word "number"
  for (const label of text.matchAll(alone)) after(label, BEHIND_ALONE, 3)
  // the word stands at the head of a column
  let [from, heads]: [number, Array<'named' | 'alone' | null> | null] = [0, null]
  for (const line of text.split('\n')) {
    const cells = cellsOf(line, from)
    from += line.length + 1
    if (cells === null) {
      heads = null
      continue
    }
    if (heads === null) heads = cells.map(({ text: cell }) => (cell.length > 60 || /\d{3}/.test(cell) ? null : cell.search(named) >= 0 ? 'named' : cell.search(alone) >= 0 && cell.search(other) < 0 ? 'alone' : null))
    else for (const [place, { text: cell, at }] of cells.entries()) {
      if (!heads[place]) continue
      const token = new RegExp(`^\\s*(${TOKEN})\\s*$`, 'u').exec(cell)?.[1]
      if (token !== undefined && isNumber(token, '') && digitsIn(token) >= (heads[place] === 'named' ? 1 : 3)) takes(token, at + cell.indexOf(token))
    }
  }
  for (const { 0: token, index: at } of text.matchAll(ANYWHERE)) {
    if (found.has(at) || (!/\p{L}/u.test(token) && digitsIn(token) < 8)) continue
    // the number of an order can be written like that of a customer
    const before = text.slice(Math.max(0, at - 40), at)
    const last = [...before.matchAll(other)].at(-1)
    if (last && !/[\n|;,]/u.test(before.slice(last.index + last[0].length))) continue
    found.set(at, { forms: formsOf(token), at, isBare: true })
  }
  return [...found.values()].sort((a, b) => a.at - b.at)
}

/** Letters that a scan takes for digits. Null: there is none of them in it. */
export function readAgain(form: string): string | null {
  const SEEN: Readonly<Record<string, string>> = { O: '0', o: '0', Q: '0', D: '0', I: '1', l: '1', i: '1', '|': '1', Z: '2', z: '2', S: '5', s: '5', G: '6', b: '6', T: '7', B: '8', g: '9', q: '9' }
  const at = form.search(/\d/)
  if (at < 0) return null
  // letters in front are those of the number: C-004711
  const begin = /^\p{L}+[-–./ ]/u.exec(form)?.[0].length ?? 0
  const read = form.slice(0, begin) + form.slice(begin).replace(/[OoQDIliZzSsGbTBgq|]/g, (sign) => SEEN[sign]!)
  return read === form ? null : read
}
