/**
 * USE-10 (#2474): what of a model's own words may stand on a card. The numbers of a card come from the rows of the source. What the model adds (what is counted, the time that
 * it is about, how it was counted a second time) is shown only when it says no number and no name that the person, the statement or the source did not bring: a model that makes
 * something up must not have it printed beside a checked number. What does not pass is left out, and never corrected.
 */

const MOST_KNOWN = 400_000
/** Round numbers and shares as words, in the languages of the app's users that say them in one. */
const AS_WORDS = /\b(?:hundred|thousand|million|billion|dozen|percent|per cent|twice|threefold|double|half|hundert|tausend|million(?:en)?|milliarden?|dutzend|prozent|doubled|tripled|halved|doppelt|verdoppelt|halb(?:iert)?|mille|cent|milliards?|pour cent|doble|mil|millones|por ciento)\b/iu
const ADDRESS = /:\/\/|\bwww\.|\b[\w.+-]+@[\w-]+\.\w/iu
const MARKUP = /[<>`*_#|]{2,}|\]\(|<\/?[a-z]/iu
/** `sales.orders`, `orders_old`: written as a name of a table or a column. */
const NAMES = /(?<![\p{L}\p{N}_])(?:[\p{L}_][\p{L}\p{N}_$]{1,}(?:\.[\p{L}_][\p{L}\p{N}_$]{1,})+|[\p{L}][\p{L}\p{N}$]*_[\p{L}\p{N}_$]+)/gu
const MONTHS = /\b(?:jan|feb|mar|mär|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez)\p{L}*/iu

const digitsIn = (text: string): string[] => (text.match(/\d+/g) ?? []).map((run) => run.replace(/^0+(?=\d)/, ''))
const smallOf = (text: string): string => text.normalize('NFKC').toLowerCase()

export class Known {
  private text = ''
  private digits = new Set<string>()
  /** Something that the person said, or that the source or a person of the organisation brought. */
  add(...texts: ReadonlyArray<string | null | undefined>): this {
    for (const text of texts) {
      if (!text || this.text.length > MOST_KNOWN) continue
      this.text += `\n${smallOf(text)}`
      for (const run of digitsIn(text)) this.digits.add(run)
    }
    return this
  }
  hasName = (name: string): boolean => this.text.includes(smallOf(name))
  hasDigits = (run: string): boolean => this.digits.has(run)
}

const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim()

/**
 * The text as it may be shown, or null. `numbers`: `none` for a unit, which has none; `time` for a period, whose days and years have to stand in what is known; `said` for
 * words about a number, where only a year, or a number of the question itself, may stand.
 */
export function shown(text: unknown, most: number, numbers: 'none' | 'time' | 'said', known: Known, question = ''): string | null {
  if (typeof text !== 'string') return null
  const line = oneLine(text)
  if (line === '' || line.length > most || ADDRESS.test(line) || MARKUP.test(line)) return null
  const runs = digitsIn(line)
  if (numbers === 'none' && runs.length > 0) return null
  if (numbers === 'time' && runs.some((run) => !known.hasDigits(run))) return null
  // a share is no time
  if (numbers === 'time' && runs.length > 0 && /[%€$£¥]/.test(line)) return null
  if (numbers === 'time' && runs.length > 0 && !runs.some((run) => run.length === 4) && !/\d[./-]\d/.test(line) && !MONTHS.test(line) && !digitsIn(question).some((run) => runs.includes(run))) return null
  const asked = new Set(digitsIn(question))
  if (numbers === 'said' && (runs.some((run) => !asked.has(run) && !(/^(?:19|20)\d\d$/.test(run) && known.hasDigits(run))) || /[%€$£¥]/.test(line))) return null
  if (numbers !== 'time' && AS_WORDS.test(line) && !(numbers === 'none' && /^(?:percent|prozent|per cent|pour cent|por ciento)$/iu.test(line)) && !AS_WORDS.test(question)) return null
  if ((line.match(NAMES) ?? []).some((name) => !known.hasName(name))) return null
  return line
}

/** The part of the question that the model means, as the person wrote it. Null: it is not in there. */
export function partOf(question: string, said: unknown, most: number): string | null {
  if (typeof said !== 'string') return null
  const wanted = oneLine(said).replace(/^["'“”„«»]+|["'“”„«»?!.]+$/gu, '').trim()
  if (wanted.length < 2 || wanted.length > most) return null
  const line = oneLine(question)
  const at = line.toLowerCase().indexOf(wanted.toLowerCase())
  return at < 0 ? null : line.slice(at, at + wanted.length)
}

const MOVES = /\b(?:current_date|current_time|current_timestamp|current_datetime|localtimestamp|localtime|now|getdate|getutcdate|sysdate|sysdatetime|sysdatetimeoffset|sysutcdatetime|curdate|curtime|utc_date|utc_timestamp|today)\b/i
const DATE = /(?<!\d)(?:19|20)\d\d(?:-?\d\d(?:-?\d\d)?)?(?!\d)/g
/**
 * Whether a statement says another thing tomorrow than what was asked: it has days of its own, which the question does not name ("last week" as `>= '2026-12-21'`). One that
 * goes by the date of today, or that says the days of the question, can be asked again on every day.
 */
export function isOfOneDay(question: string, statement: string): boolean {
  const named = new Set(question.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? [])
  const days = statement.match(DATE) ?? []
  return days.length > 0 && !MOVES.test(statement) && (named.size === 0 || days.some((day) => !named.has(day.slice(0, 4)) && !named.has(String(Number(day.slice(0, 4)) - 1))))
}

const withoutComments = (statement: string): string => statement.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
/** The days and years that a statement is about, for the words of its time. */
export const daysIn = (statement: string): string => (withoutComments(statement).match(DATE) ?? []).join(' ')

/** What a statement may turn one unit into another with. */
const USUAL = new Set(['100', '1000', '1024', '10000', '100000', '1000000', '1000000000', '360', '365', '366', '3600', '1440', '86400', '86400000', '3600000', '60000', '180', '120'])
/**
 * A number that a statement brings along instead of counting it, such as `select 318 from orders`. Null: there is none. What stands in the question, in a note or in rows that
 * the model has seen (`known`) may be in it, and so may days.
 */
export function inventedIn(statement: string, known: Known): string | null {
  const bare = withoutComments(statement).replace(/'(?:[^']|'')*'/g, ' ').replace(/"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/g, ' ').replace(/[\p{L}_$][\p{L}\p{N}_$]*/gu, (word) => (/^(?:select|from)$/i.test(word) ? word : 'x'))
  for (const [literal] of bare.matchAll(/(?<![\w.])\d+(?:\.\d+)?/g)) {
    const [whole = ''] = literal.split('.')
    const run = whole.replace(/^0+(?=\d)/, '')
    if (run.length < 3 || USUAL.has(run) || known.hasDigits(run) || /^(?:19|20)\d\d$/.test(run)) continue
    return literal
  }
  return null
}
/** What each SELECT of a statement gives out, one by one, without comments. */
function givenOut(statement: string): string[][] {
  const bare = withoutComments(statement)
  return [...bare.matchAll(/\bselect\b(?:\s+(?:distinct|all))?(?:\s+top\s*\(?\s*\d+\s*\)?)?/gi)].map((found) => {
    const items = ['']
    let depth = 0
    for (let at = found.index + found[0].length; at < bare.length; at += 1) {
      const sign = bare[at]!
      if (sign === "'" || sign === '"' || sign === '`') {
        const end = bare.indexOf(sign, at + 1)
        items[items.length - 1] += bare.slice(at, end < 0 ? bare.length : end + 1)
        at = end < 0 ? bare.length : end
        continue
      }
      if (sign === '(') depth += 1
      if (sign === ')' && (depth -= 1) < 0) break
      if (depth === 0 && (sign === ';' || (/\s/.test(sign) && /^\s(?:from|union|intersect|except)\b/i.test(bare.slice(at, at + 11))))) break
      if (sign === ',' && depth === 0) items.push('')
      else items[items.length - 1] += sign
    }
    return items.map((item) => item.trim())
  })
}
/** An item that is a number by itself, with or without a type, a name or quotes: `318`, `'318'::int as customers`, `cast(318 as int)`. */
const ITSELF = /^\(*(?:cast\s*\(\s*)?'?(-?\d+(?:\.\d+)?)'?\)*(?:\s*::\s*\w+)?(?:\s+(?:as\s+)?[\w"`\s()]+)?$/i
/** Counting rows needs no column: `count(*)`, `sum(1)`. */
const COUNTS = /\b(?:count|count_big|sum|countif|count_if|avg|total)\s*\(/i

/**
 * Whether a statement gives out this number itself instead of counting it: as it is (`select 42 from orders`), or worked out of numbers alone (`select 40 + 2`). The check in a
 * second way does not find this, because the same model wrote both.
 */
export function isWrittenDown(statement: string, value: string | null): boolean {
  const wanted = value === null ? NaN : Number(value)
  for (const item of givenOut(statement).flat()) {
    const itself = ITSELF.exec(item)
    if (itself) {
      if (Number(itself[1]) === wanted) return true
      continue
    }
    const words = item.replace(/'(?:[^']|'')*'/g, ' ').replace(/\bas\s+[\w"`]+\s*\)?$/i, ' ').replace(/::\s*\w+/g, ' ')
    // no column, no row and no time stands in it, and still it is a number
    if (/\d/.test(words) && !COUNTS.test(words) && !/["`[*?]/.test(words) && (words.match(/[\p{L}_][\p{L}\p{N}_.]*(?!\s*\(|[\p{L}\p{N}_.])/gu) ?? []).every((word) => /^(?:as|int|integer|bigint|numeric|decimal|float|float8|float64|double|precision|real|number)$/i.test(word))) return true
  }
  return false
}
