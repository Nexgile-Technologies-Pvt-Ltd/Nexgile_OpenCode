/**
 * SOU-1: which words an area of code is about, and which day a file says it is from. With the words Knowledge and the copied tickets
 * are asked which of them belong to the area, so that its answer gets those and does not search in the dark. Pure.
 */
import { readDay } from '../../knowledge/validity/find.ts'

/** Words of folders and files that say how code is built and not what it is about. */
const ABOUT_CODE = new Set(
  `abstract actions adapter adapters api apis app application apps assets async back backend base bin boot bootstrap build bundle cache cfg class classes client clients cmd code codec com command commands common component
  components conf config configs configuration const constants container context contracts controller controllers core data database default dist docs domain dto dtos entities entity env error errors events example examples
  exception exceptions export exports factory feature features file files filter fixtures for front frontend func functions generated get graphql gui handler handlers helper helpers hook hooks http impl import imports index infra
  infrastructure init interface interfaces internal interop java jobs json kotlin layout legacy lib libs list listener loader local locales log logger logging main make manager mapper mappers meta middleware migration migrations misc
  mock mocks mod model models module modules net new node org package packages page pages part parts php pkg plugin plugins private process processor program project prop props provider providers proto public python query queries
  react read reducer reducers repo repositories repository request requests resource resources response rest route router routers routes run runtime schema schemas scripts sdk selector serializer server servers service services set
  setup shared sql src static storage store stores styles sub support swift system task tasks template templates test tests the theme tmp tool tools translations type types ui unit unittest use user-interface util utilities utils
  validator validators value values vendor version view views web webapp widget widgets with worker workers write xml yaml`
    .split(/\s+/)
    .filter(Boolean),
)

/** Endings of file names that many languages have before the last one: `order.service.ts`. */
const LAST_ENDING = /\.[A-Za-z0-9]{1,8}$/

const plain = (word: string) => word.toLowerCase()

/** `LateFeeService` is "late fee service", `cust_ORD2` is "cust ord". */
function wordsIn(name: string): string[] {
  return name
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}]+/u)
    .map(plain)
    .filter((w) => w.length >= 3 && w.length <= 40 && !ABOUT_CODE.has(w))
}

/** A plural and its word are one: "refunds" finds "refund" too, and the other way round. */
const stem = (word: string) => (word.length > 4 ? word.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '') : word)

/** Words of an area that are kept, and asked for. */
export const AREA_WORDS = 24

/**
 * The words that an area is about, those that it has most often first: of its places, or better of the files in them (`paths`). At
 * most `AREA_WORDS`.
 */
export function areaWords(area: { name: string; paths: ReadonlyArray<{ path: string }> }): string[] {
  const seen = new Map<string, { word: string; times: number; at: number }>()
  const add = (name: string, weight: number) => {
    for (const word of wordsIn(name)) {
      const key = stem(word)
      const known = seen.get(key)
      if (known) known.times += weight
      else seen.set(key, { word, times: weight, at: seen.size })
    }
  }
  for (const { path } of area.paths) {
    const segments = path.split('/').filter((s) => s !== '' && s !== '*')
    // what is deepest says most: src/shop/refunds/
    segments.forEach((segment, i) => add(segment.replace(LAST_ENDING, ''), i === segments.length - 1 ? 2 : 1))
  }
  add(area.name.replace(LAST_ENDING, ''), 1)
  return [...seen.values()].sort((a, b) => b.times - a.times || a.at - b.at).slice(0, AREA_WORDS).map((w) => w.word)
}

/** The words of an area whose places changed: a part of another one, or two together. One list after the other, word by word. */
export function wordsTogether(...lists: ReadonlyArray<readonly string[]>): string[] {
  const out = new Map<string, string>()
  for (let i = 0; i < AREA_WORDS; i++) for (const list of lists) if (list[i] !== undefined && !out.has(stem(list[i]!))) out.set(stem(list[i]!), list[i]!)
  return [...out.values()].slice(0, AREA_WORDS)
}

/** The first year that a date in a name can mean; what is before it is a number of something else. */
const FIRST_YEAR = 1980

function yearOf(text: string, thisYear: number): string | null {
  const years = [...text.matchAll(/(?<![\d.,/]|\d-)(\d{4})(?![\d]|[.,]\d)/g)].map((m) => Number(m[1])).filter((y) => y >= FIRST_YEAR && y <= thisYear + 1)
  const last = years.at(-1)
  return last === undefined ? null : `${last}-01-01`
}

/** A day and its month in words, "10-december" or "Dec 10, 2026". Without a year it is the last such day that has been, never one to come. */
const DAY_AND_MONTH = [/(?<![\p{L}\d])(?<day>\d{1,2})(?:st|nd|rd|th|\.)?\s+(?:of\s+)?(?<month>\p{L}{3,12})(?!\p{L})(?:\.?,?\s+(?<year>\d{4})(?!\d))?/giu, /(?<!\p{L})(?<month>\p{L}{3,12})\.?\s+(?<day>\d{1,2})(?:st|nd|rd|th)?(?![\p{L}\d])(?:,?\s+(?<year>\d{4})(?!\d))?/giu]
function dayAndMonth(text: string, today: string): string | null {
  const plain = text.replace(/[\s_-]+/g, ' ')
  for (const written of DAY_AND_MONTH)
    for (const { groups } of plain.matchAll(written)) {
      const { day, month, year } = groups!
      const thisYear = Number(today.slice(0, 4))
      const at = (y: number) => readDay(`${day} ${month} ${y}`, 'from')
      if (year !== undefined && (Number(year) < FIRST_YEAR || Number(year) > thisYear + 1)) continue
      const found = at(Number(year ?? thisYear))
      if (found) return year === undefined && found > today ? at(thisYear - 1) : found
    }
  return null
}

/** `2025-03`, `2025_03_14`, `14.03.2025`, `03-2025`, `10-december` in a name. */
function dayInName(name: string, today: string): string | null {
  const thisYear = Number(today.slice(0, 4))
  const full = /(?<!\d)(\d{4})[-_. ](\d{2})[-_. ](\d{2})(?!\d)/.exec(name)
  if (full) return readDay(`${full[1]}-${full[2]}-${full[3]}`, 'from')
  const dotted = /(?<!\d)(\d{1,2}\.\s?\d{1,2}\.\s?\d{4})(?!\d)/.exec(name)
  if (dotted) return readDay(dotted[1]!, 'from')
  const month = /(?<!\d)(\d{4})[-_](\d{2})(?!\d)/.exec(name)
  if (month) return readDay(`${month[1]}-${month[2]}-01`, 'from')
  // `03-2025`, `03.2025`
  const turned = /(?<![\d.,/-])(0?[1-9]|1[0-2])[-_./](\d{4})(?![\d.,/-])/.exec(name)
  if (turned && yearOf(turned[2]!, thisYear)) return readDay(`${turned[2]}-${turned[1]!.padStart(2, '0')}-01`, 'from')
  const together = /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/.exec(name)
  return together ? readDay(`${together[1]}-${together[2]}-${together[3]}`, 'from') : dayAndMonth(name, today)
}

/** What stands before the day of a document at its beginning, in the languages that Knowledge reads. */
const CUES =
  /(?:stand|as of|version(?:\s+of)?|edition|issued?(?:\s+on)?|published|last (?:updated|changed|revised)|updated|revised|revision|date|datum|ausgabe|fassung|vom|version du|édition|mise à jour|fecha|edición|versión|versione|edizione|data|versie|uitgave|edição|versão|発行日?|改訂日?|版|更新日?|日付)\s*[:：-]?\s*/giu

/** Who wrote it, and then the day: "Written by the head of finance, 24 November 2026". */
const WRITTEN_BY = /(?:written|prepared|drawn up|verfasst|erstellt|geschrieben|rédigé|écrit|escrito|redactado|scritto|redatto|geschreven|opgesteld)\s+(?:by|von|par|por|da|door)\s[^\n]{1,160}?[,(]\s*(?=\d|\p{L}{3,12}\.?\s+\d)/giu

const DAY_WRITTEN = [
  /^\d{4}[-/]\d{2}[-/]\d{2}/,
  /^\d{1,2}\.\s?\d{1,2}\.\s?\d{4}/,
  /^\d{1,2}\/\d{1,2}\/\d{4}/,
  /^\d{4}\s?年\s?\d{1,2}\s?月(?:\s?\d{1,2}\s?日)?/,
  /^(?:\d{1,2}(?:st|nd|rd|th|\.)?\s+(?:of\s+)?)?\p{L}{3,12}\.?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?\d{4}/u,
]

/**
 * The day that a file says it is from: in its name ("Handbook 2019.pdf"), or in its first lines ("Stand: März 2025"), else in its
 * title there. Null: it says none, and the day of its last change stands for it.
 */
export function writtenDay(name: string, begin: string, today: string): string | null {
  const thisYear = Number(today.slice(0, 4))
  const title = name.replace(LAST_ENDING, '')
  const named = dayInName(title, today) ?? yearOf(title, thisYear)
  if (named) return named
  for (const cue of [...begin.matchAll(CUES), ...begin.matchAll(WRITTEN_BY)]) {
    const rest = begin.slice(cue.index + cue[0].length, cue.index + cue[0].length + 40)
    for (const written of DAY_WRITTEN) {
      const found = written.exec(rest)
      const day = found && readDay(found[0].replace(/(\p{L})\./u, '$1'), 'from')
      if (day && Number(day.slice(0, 4)) <= thisYear + 1) return day
    }
    const year = /^(\d{4})(?!\d)/.exec(rest)
    if (year && yearOf(year[1]!, thisYear)) return yearOf(year[1]!, thisYear)
  }
  // a day or a year at the end of the title: "Customer service handbook 2019", not "We sold 2015 bags"
  const heading = begin.split('\n').find((line) => line.trim() !== '')?.replace(/[\s*_#).\]]+$/, '')
  if (!heading || !/(?<!\d)\d{4}$/.test(heading)) return null
  const whole = /(?:\d{1,2}\.\s?\d{1,2}\.\s?|(?:\d{1,2}(?:st|nd|rd|th|\.)?\s+(?:of\s+)?)?\p{L}{3,12}\.?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?)\d{4}$/iu.exec(heading)
  const day = whole && readDay(whole[0].replace(/(\p{L})\./u, '$1'), 'from')
  return day && Number(day.slice(0, 4)) >= FIRST_YEAR && Number(day.slice(0, 4)) <= thisYear + 1 ? day : yearOf(heading, thisYear)
}
