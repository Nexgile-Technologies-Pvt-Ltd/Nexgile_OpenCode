/**
 * Every word of a text that is another day, week or month once the text goes out on another day than it was written: "We come tomorrow", "on Friday", "next
 * week". And a day with its date that was still to come then and can be over by now: "You have until 8 January" (docs/agents/days-that-move.md).
 */
import { firstOfMonth, mondayOf, type MovingWord, plusDays } from '../moved-days/index.ts'
import { countedDaysIn, MONTHS_IN_WORDS, WEEKS_IN_WORDS } from './counted-days.ts'
import { type Fact, factsIn } from './facts.ts'

/** When something was written: the day there, and the moment. */
export interface WrittenAt {
  day: string
  moment: string
}
/** A day or a moment that stands in a field of its own. */
export interface DayInField {
  path: string
  kind: 'day' | 'moment'
  value: string
}

/** "valid from 5 January" is as true on the 7th. */
const BEGINS = /(?<!\p{L})(?:from|since|as of|starting(?: on)?|beginning(?: on)?|effective|after|ab|seit|von|vom|nach|à partir du|dès le|depuis le|après le|du|desde(?: el)?|a partir del?|después del?|dal|a partire dal|dopo il|vanaf|sinds|a partir de|desde|depois de|od|po)\s(?:the |dem |den |\p{L}{2,12},? (?:(?:the|dem|den|le|el|il|de) )?)?$/iu
const BEGINS_FIELD = /(?:^|_)(?:from|since|after|effective|begin|start)(?:_|$)/u
/** Between two days of which the second one counts: "5 to 8 January". */
const TO = /^\s?(?:[-–—]|to|until|through|bis(?: zum)?|au|al|tot(?: en met)?|do|até)\s?(?:the |dem |den )?$/iu
/** What somebody else has written keeps its day, and the letter says so. */
const QUOTES: readonly RegExp[] = [/“[^“”]{1,2000}”/gu, /„[^„“”]{1,2000}[“”]/gu, /«[^«»]{1,2000}»/gu, /»[^«»]{1,2000}«/gu, /(?<![=\p{L}\d])"[^"\n]{1,2000}"/gu, /^[ \t]*>.*$/gmu]
/** `https://shop.test/today` */
const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s"'<>]+|[^\s"'<>]+@[^\s"'<>]+/giu
/** More of them make no letter clearer, and nobody reads them. */
const MOST = 12

const notOurs = (text: string): Array<readonly [number, number]> => [...QUOTES, ADDRESS].flatMap((pattern) => [...text.matchAll(pattern)].map(({ 0: whole, index }) => [index, index + whole.length] as const))

export interface MovingGiven {
  texts: ReadonlyArray<{ path: string; text: string }>
  fields?: readonly DayInField[]
  /** `found`: the words as they stand there, and where. Null for a field. */
  writtenAt: (path: string, found: { words: string; text: string; start: number; end: number } | null) => WrittenAt
}

export function movingWordsIn({ texts, fields = [], writtenAt }: MovingGiven): MovingWord[] {
  const found: MovingWord[] = []
  for (const { path, text } of texts) {
    const taken = notOurs(text)
    const here: Array<MovingWord & { start: number }> = []
    const take = (start: number, end: number, word: (at: WrittenAt) => Omit<MovingWord, 'path' | 'written' | 'writtenOn'> | null): void => {
      if (taken.some(([from, to]) => from < end && start < to)) return
      const at = writtenAt(path, { words: text.slice(start, end), text, start, end })
      const one = word(at)
      if (one === null) return
      taken.push([start, end])
      here.push({ path, written: text.slice(start, end).replace(/\s+/gu, ' '), writtenOn: at.day, ...one, start })
    }
    for (const { start, end, days, moves } of countedDaysIn(text)) {
      take(start, end, ({ day }) => {
        const meant = days(day)[0]!
        if (moves.says === 'day') return { says: 'day', shift: moves.shift, meant, rightUntil: day }
        if (moves.says === 'month') return { says: 'month', shift: 0, meant: firstOfMonth(day), rightUntil: meant }
        return { says: 'weekday', shift: moves.shift, meant, rightUntil: lastRight(days, day, meant) }
      })
    }
    for (const [says, stretches] of [['week', WEEKS_IN_WORDS], ['month', MONTHS_IN_WORDS]] as const) {
      for (const [shift, pattern] of stretches) {
        for (const { 0: written, index } of text.matchAll(pattern)) {
          take(index, index + written.length, ({ day }) =>
            says === 'week'
              ? { says, shift, meant: plusDays(mondayOf(day), 7 * shift), rightUntil: plusDays(mondayOf(day), 6) }
              : { says, shift, meant: firstOfMonth(day, shift), rightUntil: plusDays(firstOfMonth(day, 1), -1) })
        }
      }
    }
    const dates = factsIn(text, { hasNames: false }).filter(isDate)
    for (const [at, fact] of dates.entries()) {
      const next = dates[at + 1]
      if (BEGINS.test(text.slice(Math.max(0, fact.start - 40), fact.start)) || (next && TO.test(text.slice(fact.end, next.start)))) continue
      take(fact.start, fact.end, ({ day }) => {
        const meant = dayOfFact(fact, day)
        return meant > day ? { says: 'date', shift: null, meant, rightUntil: meant } : null
      })
    }
    for (const { start: _, ...word } of here.sort((a, b) => a.start - b.start)) if (!found.some((other) => isSame(other, word))) found.push(word)
  }
  for (const { path, kind, value } of fields) {
    if (BEGINS_FIELD.test(path.split('/').at(-1)!)) continue
    const at = writtenAt(path, null)
    if (kind === 'day' ? value > at.day : Date.parse(value) > Date.parse(at.moment)) found.push({ path, written: null, says: kind === 'day' ? 'date' : 'moment', shift: null, writtenOn: at.day, meant: value, rightUntil: value })
  }
  return found.slice(0, MOST)
}

/** A letter can say "today" three times, and that is one thing to look at. */
const isSame = (one: MovingWord, other: MovingWord): boolean => one.path === other.path && one.written === other.written && one.meant === other.meant && one.writtenOn === other.writtenOn
const isDate = ({ kind, readings }: Fact): boolean => kind === 'date' && readings.length === 1 && readings[0]!.length === 5
/** Without its year, the one of this name that is the nearest. */
function dayOfFact({ year, readings }: Fact, writtenOn: string): string {
  if (year !== undefined) return `${year}-${readings[0]}`
  const around = [-1, 0, 1].map((more) => `${Number(writtenOn.slice(0, 4)) + more}-${readings[0]}`)
  const far = (day: string): number => Math.abs(Date.parse(day) - Date.parse(writtenOn))
  return around.reduce((best, day) => (far(day) < far(best) ? day : best))
}

/** "on Friday" is the same one on Wednesday, on Thursday and on that Friday itself. */
function lastRight(days: (from: string) => string[], writtenOn: string, meant: string): string {
  let last = writtenOn
  for (let more = 1; more <= 21; more++) {
    const day = plusDays(writtenOn, more)
    const [first, ...others] = days(day)
    if (first !== meant && !(day === meant && others.includes(meant))) break
    last = day
  }
  return last
}
