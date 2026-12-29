/**
 * What a source says without a digit, and an answer says with one (SAF-5): "within a week" and "7 days", "half of the price" and "50 %", "until noon" and
 * "12:00". Only sources are read this way. And the days of the week: a program can count which one 3 May 2026 is, and a model often cannot.
 */
import { LANGUAGE_NAMES, namesOf } from '../expr/languages.ts'
import { type Fact, unitOf } from './facts.ts'

const word = (words: string): RegExp => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu')
/** With the kind and the reading of a fact, and its unit. */
const SAYS: ReadonlyArray<readonly [RegExp, ReadonlyArray<readonly [string, string | null]>]> = [
  [/½/u, [['number:0.5', null], ['number:50', '%']]],
  [word('half|halves|hälfte|zur hälfte|halbe[rsnm]?|moitié|mitad|metà|helft'), [['number:50', '%'], ['number:0.5', null]]],
  [word('half an hour|half-hour|halbe[nr]? stunde|demi-heure|media hora|mezz[\'’]ora|half uur'), [['number:30', 'minute']]],
  [word('quarter of an hour|viertelstunde|quart d[\'’]heure|cuarto de hora|quarto d[\'’]ora|kwartier'), [['number:15', 'minute']]],
  [word('half a year|halbe[sn]? jahr(?:es)?|halbjahr(?:es)?|six-month|semestre|half jaar'), [['number:6', 'month']]],
  [word('quarter|viertel|quartal(?:s|es)?|vierteljahr(?:es)?|quart|cuarto|quarto|trimestre|kwart|kwartaal'), [['number:25', '%'], ['number:3', 'month']]],
  [word('fortnight'), [['number:2', 'week']]],
  [word('dozen|dutzend|douzaine|docena|dozzina|dozijn'), [['number:12', null]]],
  [word('noon|midday|mittags?|midi|mediodía|mezzogiorno'), [['time:12:00', null], ['number:12', null]]],
  [word('midnight|mitternacht|minuit|medianoche|mezzanotte|middernacht'), [['time:00:00', null], ['number:24', null], ['number:0', null]]],
]
/** "a week", "innerhalb eines Tages", "one working day" */
const ONE_OF_IT = /(?<!\p{L})(?:an?|one|eine?[rmns]?|une?|un[ao]|een|één)\s(?:(?:full|whole|working|business|calendar|ganze[rmns]?|volle[rmns]?)\s)?(\p{L}{1,30})/giu

/** By the keys of `ReadIndex`. */
export function saidInWords(text: string): Array<readonly [key: string, unit: string | null]> {
  return [...SAYS.flatMap(([pattern, all]) => (pattern.test(text) ? all : [])), ...[...text.matchAll(ONE_OF_IT)].flatMap(([, thing]) => { const unit = unitOf(thing!); return unit === null ? [] : [['number:1', unit] as const] })]
}

/** From 1 for Monday on. A word that is two days in two languages is none. */
const WEEKDAYS = new Map<string, number>([['sonnabend', 6]])
const twice = new Set<string>()
for (const language of LANGUAGE_NAMES)
  for (const [index, name] of namesOf(language, 'days').entries()) {
    const day = name.toLowerCase()
    if ((WEEKDAYS.get(day) ?? index + 1) !== index + 1) twice.add(day)
    WEEKDAYS.set(day, index + 1)
  }
for (const day of twice) WEEKDAYS.delete(day)
const WEEKDAY = [...WEEKDAYS.keys()].sort((a, b) => b.length - a.length).join('|')
/** "Friday, 3 May", "Freitag, dem 3. Mai", "Friday the 3rd of May", but not "Monday to Friday, 3 to 7 May" */
const BEFORE_DAY = new RegExp(`(?<!\\p{L})(?<!(?:${WEEKDAY})\\s?(?:[-–—/,]|to|until|till|through|and|or|bis|und|oder|au|et|al?|y|e|tot|en)\\s?(?:the\\s|den\\s|zum\\s)?)(${WEEKDAY})(?:,?\\s|,|\\s?\\()(?:(?:the|dem|den|der|le|el|il|de)\\s)?$`, 'iu')
/** "3 May (Friday)" */
const BEHIND_DAY = new RegExp(`^\\s?\\((${WEEKDAY})\\)`, 'iu')
const LONGEST_DAY = 48

/** The day of the week that stands at a day, with where it begins and ends. */
export function weekdayAt(text: string, { kind, start, end, readings }: Fact): { day: number; start: number; end: number } | null {
  if (kind !== 'date' || readings[0]!.length < 5) return null
  const from = Math.max(0, start - LONGEST_DAY)
  const before = BEFORE_DAY.exec(text.slice(from, start))
  // the first one of "Friday, 3 to 7 May" is a day, too, and of "Mondays, 3 and 10 May" each
  if (before) return { day: WEEKDAYS.get(before[1]!.toLowerCase())!, start: from + before.index, end }
  const behind = BEHIND_DAY.exec(text.slice(end, end + LONGEST_DAY))
  return behind ? { day: WEEKDAYS.get(behind[1]!.toLowerCase())!, start, end: end + behind[0].length } : null
}

/** `reading`: such as `05-03`. Whether this day of this year is such a day of the week. */
export function isWeekday(year: string, reading: string, day: number): boolean {
  const [month, date] = reading.split('-').map(Number) as [number, number]
  return ((new Date(Date.UTC(Number(year), month - 1, date)).getUTCDay() + 6) % 7) + 1 === day
}
