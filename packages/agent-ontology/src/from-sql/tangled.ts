/**
 * How much of a statement hangs on other parts of it, before a parser reads it (PRV-3, #2478).
 *
 * `1 + 1 + 1` is a sum in a sum. The parser that the product uses writes its tree with a space for each step inwards, so a row of 4,000 additions, 8 KB of text, takes 800 MB, and
 * three rows of 24,000 end it for everybody until the program starts again. The brackets it counts itself. What follows one another in a row it does not, so that is done here.
 *
 * Nothing but the signs is looked at, so it holds for each kind of SQL. Where two kinds disagree about what is a text and what is not (`'\'`, `$$`, `#`), everything behind
 * that place counts as one row. With `endsAtQuotes` they do not: in the SQL of DuckDB, in which Salesforce, SAP, ServiceNow and Dynamics are asked, a text and a name between quotes end at
 * the next quote that is not written twice. `'''t Hart'` is a text there and `'\'` too.
 */

/** Words that put something around what stands before them. The others of a row are names, or clauses beside each other. */
const AROUND = new Set('and or xor not is in like ilike rlike regexp similar between overlaps notnull isnull at operator div member match collate glob join pivot unpivot'.split(' '))
/** These go on behind a comma, which belongs to one of the queries then. */
const QUERIES = new Set(['union', 'intersect', 'except', 'minus'])
const PIECE = /(?<word>[\p{L}_][\p{L}\p{N}_]*)|\d+|(?<quote>['"`])|(?<line>--|#|\/\/)|(?<block>\/\*)|(?<dollar>\$[\p{L}\p{N}_]*\$)|(?<open>[([{])|(?<close>[)\]}])|(?<sign>[^\s])/uy
const SPACE = /\s+/uy

/** What stands between two brackets, and there between two commas. */
interface Level {
  /** Words and signs, with those of the brackets inside. */
  all: number
  /** How many of them put something around the others. */
  around: number
  behindComma: number
  queries: number
}
const level = (): Level => ({ all: 0, around: 0, behindComma: 0, queries: 0 })
const costOf = ({ all, around, behindComma, queries }: Level): number => behindComma * around + all * queries

interface Reads { endsAtQuotes?: boolean }

/** About what the tree of the statement takes: one is between 10 and 70 letters of it. */
export function tangleOf(text: string, { endsAtQuotes = false }: Reads = {}): number {
  const open: Level[] = [level()]
  let cost = 0
  const add = (count: number): void => { const last = open.at(-1)!; last.all += count; last.behindComma += count }
  const ended = (last: Level): void => { cost += last.behindComma * last.around; last.behindComma = last.around = 0 }
  const closed = (): void => {
    const last = open.pop()!
    cost += costOf(last)
    if (open.length === 0) open.push(level())
    add(last.all)
  }
  const wordIn = (word: string, last: Level): void => {
    if (AROUND.has(word)) last.around++
    else if (QUERIES.has(word)) last.queries++
  }
  /** From here on nobody knows in which row something stands. */
  const unsure = (from: number): number => {
    const rest = level()
    for (const [piece] of text.slice(from).matchAll(/[\p{L}_][\p{L}\p{N}_]*|\d+|[^\s]/gu)) {
      rest.all++
      if (/^[\p{L}_]/u.test(piece)) wordIn(piece.toLowerCase(), rest)
      else if (!/^[\d.,;)\]}]/.test(piece)) rest.around++
    }
    while (open.length > 1) { rest.around += open.at(-1)!.around + open.at(-1)!.queries; closed() }
    const [{ behindComma, around, queries, all }] = open as [Level]
    return cost + (Math.max(all, behindComma) + rest.all) * (around + queries + rest.around + rest.queries)
  }
  for (let at = 0; at < text.length;) {
    SPACE.lastIndex = PIECE.lastIndex = at
    const space = SPACE.exec(text)
    if (space) { at += space[0].length; continue }
    const { 0: piece, groups } = PIECE.exec(text)!
    const { word, quote, line, block, dollar, open: opens, close, sign } = groups!
    const next = at + piece.length
    const last = open.at(-1)!
    if (word !== undefined) {
      // q'[it's]' of Oracle
      if (/^n?q$/i.test(word) && text[next] === "'") return unsure(at)
      add(1)
      wordIn(word.toLowerCase(), last)
    } else if (quote !== undefined) {
      const end = behindQuote(text, at, quote, endsAtQuotes)
      if (end === null) return unsure(at)
      add(1)
      at = end
      continue
    } else if (line !== undefined || block !== undefined) {
      const end = line !== undefined ? text.indexOf('\n', at) : text.indexOf('*/', at + 2) + 2
      const inside = text.slice(next, line !== undefined && end < 0 ? text.length : end)
      // "-- " begins a comment everywhere, and the others only in some kinds of SQL
      const isSure = line !== undefined ? line === '--' && /^(?:\s|$)/.test(inside) : end >= 2 && !/^!|\/\*/.test(inside)
      if (!isSure && /['"`$()[\]{}]|\/\*|\*\//.test(inside)) return unsure(at)
      if (block !== undefined && end < 2) return unsure(at)
      // where it is no comment, these are words as all others
      const counted = isSure ? [] : [...inside.matchAll(/[\p{L}_][\p{L}\p{N}_]*|\d+|[^\s]/gu)]
      add(1 + counted.length)
      last.around += piece.length + counted.filter(([one]) => !/^[\d.]/.test(one)).length
      at = line !== undefined && end < 0 ? text.length : end
      continue
    } else if (dollar !== undefined) return unsure(at)
    else if (opens !== undefined) {
      // the name of a column in the SQL of SQL Server can have any sign in its brackets
      if (opens === '[' && !isEven(text.slice(next, text.indexOf(']', next) < 0 ? text.length : text.indexOf(']', next)))) return unsure(at)
      add(1)
      last.around++
      open.push(level())
    } else if (close !== undefined) closed()
    else if (sign === ',') { ended(last); add(1) }
    else if (sign === ';') { while (open.length > 1) closed(); cost += costOf(open[0]!); open[0] = level() }
    else { add(1); if (sign !== undefined && sign !== '.') last.around++ }
    at = next
  }
  while (open.length > 1) closed()
  return cost + costOf(open[0]!)
}

/** Behind the end of a text or a name, or null where the kinds of SQL disagree about it. */
function behindQuote(text: string, from: number, quote: string, endsAtQuotes: boolean): number | null {
  // BigQuery has texts between three of them
  if (!endsAtQuotes && text.startsWith(quote.repeat(3), from)) return null
  for (let at = from + 1; ; at += 2) {
    at = text.indexOf(quote, at)
    if (at < 0) return null
    let slashes = 0
    while (text[at - 1 - slashes] === '\\') slashes++
    if (!endsAtQuotes && slashes % 2 === 1) return null
    if (text[at + 1] !== quote) return at + 1
  }
}
const isEven = (inside: string): boolean => {
  const count = (signs: RegExp): number => inside.match(signs)?.length ?? 0
  return !/--|\/\*|#|\/\/|\$/.test(inside) && [/'/g, /"/g, /`/g].every((sign) => count(sign) % 2 === 0) && count(/[([{]/g) === count(/[)\]}]/g)
}

/** A row of 700 additions, or of 350 conditions. Its tree has 50 MB at the most, and is read in a third of a second. */
const MOST_TANGLED = 1_000_000
export const isTangled = (text: string, reads?: Reads): boolean => tangleOf(text, reads) > MOST_TANGLED
export const TANGLED = 'The statement puts too many things into one row, such as more than 350 conditions behind each other. Write them as one list with IN, or ask in several questions.'
