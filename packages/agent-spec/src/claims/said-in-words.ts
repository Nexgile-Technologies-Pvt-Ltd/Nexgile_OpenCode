/**
 * What a source says without a digit, and an answer says with one (SAF-5): "within a week" and "7 days", "half of the price" and "50 %", "until noon" and
 * "12:00". Only sources are read this way. And the days of the week: a program can count which one 3 May 2026 is, and a model often cannot.
 */
import { LANGUAGE_NAMES, namesOf } from '../expr/languages.ts'
import { type Fact, monthOf, MONTH_NAMES, unitOf } from './facts.ts'

const word = (words: string): RegExp => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu')
/** With the kind and the reading of a fact, and its unit. */
const SAYS: ReadonlyArray<readonly [RegExp, ReadonlyArray<readonly [string, string | null]>]> = [
  [/½/u, [['number:0.5', null], ['number:50', '%']]],
  [word('half|halves|hälfte|zur hälfte|halbe[rsnm]?|moitié|mitad|metà|helft'), [['number:50', '%'], ['number:0.5', null]]],
  [word('half an hour|half-hour|halbe[nr]? stunde|demi-heure|media hora|mezz[\'’]ora|half uur'), [['number:30', 'minute']]],
  [word('quarter of an hour|viertelstunde|quart d[\'’]heure|cuarto de hora|quarto d[\'’]ora|kwartier'), [['number:15', 'minute']]],
  [word('half a year|halbe[sn]? jahr(?:es)?|halbjahr(?:es)?|six-month|semestre|half jaar'), [['number:6', 'month']]],
  [word('quarter|viertel|quartal(?:s|es)?|vierteljahr(?:es)?|quart|cuarto|quarto|trimestre|kwart|kwartaal'), [['number:25', '%'], ['number:3', 'month']]],
  [word('three[ -]quarters|dreiviertel|drei viertel|trois quarts|tres cuartos|tre quarti|driekwart'), [['number:75', '%'], ['number:0.75', null]]],
  [word('one and a half|anderthalb|eineinhalb|un an et demi|uno y medio|uno e mezzo|anderhalf'), [['number:1.5', null]]],
  [word('fortnight'), [['number:2', 'week']]],
  [word('once|einmal(?:ig)?(?:e[rmns]?)?'), [['number:1', null]]],
  [word('twice|zweimal(?:ig)?(?:e[rmns]?)?|doubled?|doppelt(?:e[rmns]?)?'), [['number:2', null]]],
  [word('thrice|dreimal(?:ig)?(?:e[rmns]?)?|triple'), [['number:3', null]]],
  [word('dozen|dutzend|douzaine|docena|dozzina|dozijn'), [['number:12', null]]],
  [word('noon|midday|mittags?|midi|mediodía|mezzogiorno'), [['time:12:00', null], ['number:12', null]]],
  [word('midnight|mitternacht|minuit|medianoche|mezzanotte|middernacht'), [['time:00:00', null], ['number:24', null], ['number:0', null]]],
]
/** "a week", "innerhalb eines Tages", "one working day" */
const ONE_OF_IT = /(?<!\p{L})(?:an?|one|eine?[rmns]?|une?|un[ao]|een|één)\s(?:(?:full|whole|working|business|calendar|ganze[rmns]?|volle[rmns]?)\s)?(\p{L}{1,30})/giu

/** "every other week", "jeden zweiten Tag" */
const EACH_SECOND = /(?<!\p{L})(?:every (?:other|second)|jede[rsnm]? zweite[rsnm]?|une? \p{L}+ sur deux)\s(\p{L}{1,30})/giu
/** One look instead of one for each of them: most passages say none. */
const SAYS_ONE = new RegExp(SAYS.map(([pattern]) => `(?:${pattern.source})`).join('|'), 'iu')
/** From the first to the twelfth. */
const ORDINALS = new Map<string, number>()
for (const [index, words] of [
  'first premier première primer primera primero primo prima eerste', 'second deuxième segundo segunda secondo seconda tweede', 'third troisième tercer tercera tercero terzo terza derde',
  'fourth quatrième cuarto cuarta quarto quarta vierde', 'fifth cinquième quinto quinta vijfde', 'sixth sixième sexto sexta sesto sesta zesde', 'seventh septième séptimo séptima settimo settima zevende',
  'eighth huitième octavo octava ottavo ottava achtste', 'ninth neuvième noveno novena nono nona negende', 'tenth dixième décimo décima decimo decima tiende', 'eleventh onzième elfde', 'twelfth douzième twaalfde',
].entries()) for (const one of words.split(' ')) ORDINALS.set(one, index + 1)
for (const [index, stem] of 'erste zweite dritte vierte fünfte sechste siebte achte neunte zehnte elfte zwölfte'.split(' ').entries()) for (const end of ['', 'r', 's', 'n', 'm']) ORDINALS.set(stem + end, index + 1)
const WORDS = /\p{L}{4,10}/gu
const MONTH_BEHIND = new RegExp(`^\\s(?:of\\s)?(${MONTH_NAMES})(?!\\p{L})`, 'iu')
/** "Open Mon-Fri 9-17", "from 9 to 5" */
const FROM_HOUR = /(?<=(?:open|hours?|opening|geöffnet|öffnungszeiten|sprechzeiten|erreichbar|available|mon?|tue?|wed?|thu?|fri?|sat?|sun?|mo|di|mi|do|fr|sa|so|\p{L}{2,8}day|\p{L}{2,8}tag|from|von)[\s:.,-]{1,3})(\d{1,2})\s?(?:[-–—]|to|bis|until|till)\s?(\d{1,2})(?![\d%]|[.,:]\d|\s?\p{L}{0,4}[€$£])/giu
/** "1/2", "3/4" */
const PART_OF = /(?<![\p{L}\p{N}/.,-])([1-9])\/([2-9]|1\d)(?![\p{L}\p{N}/-]|[.,]\d)/gu
/** "2026/27", and "2026 to 2027" */
const TWO_YEARS = /(?<![\p{L}\p{N}/.,-])((?:19|20)\d\d)\s?(?:[-–—/&]|and|to|und|bis|et|y|e|en)\s?((?:19|20)?\d\d)(?![\p{L}\p{N}/-]|[.,]\d)/giu

const each = <T>(text: string, pattern: RegExp, says: (match: RegExpExecArray) => readonly T[]): T[] => [...text.matchAll(pattern)].flatMap((match) => says(match))
const ofUnit = (many: number, thing: string): Array<readonly [string, string]> => {
  const unit = unitOf(thing)
  return unit === null ? [] : [[`number:${many}`, unit]]
}
const two = (value: number): string => String(value).padStart(2, '0')
const hourOf = (hour: number): readonly [string, null] => [`time:${two(hour)}:00`, null]

/** By the keys of `ReadIndex`. */
export function saidInWords(text: string): Array<readonly [key: string, unit: string | null]> {
  return [
    ...(SAYS_ONE.test(text) ? SAYS.flatMap(([pattern, all]) => (pattern.test(text) ? all : [])) : []),
    ...each(text, ONE_OF_IT, ([, thing]) => ofUnit(1, thing!)),
    ...each(text, EACH_SECOND, ([, thing]) => ofUnit(2, thing!)),
    ...each(text, WORDS, ({ 0: said, index }) => {
      const one = ORDINALS.get(said.toLowerCase())
      if (one === undefined) return []
      const month = MONTH_BEHIND.exec(text.slice(index + said.length, index + said.length + 24))?.[1]
      return [[`number:${one}`, null] as const, ...(month === undefined ? [] : [[`date:${two(monthOf(month)!)}-${two(one)}`, null] as const])]
    }),
    ...each(text, FROM_HOUR, ([, from, to]) => {
      const [a, b] = [Number(from), Number(to)]
      return a > 24 || b > 24 ? [] : [hourOf(a), hourOf(b), ...(b <= a && b <= 12 ? [hourOf(b + 12)] : [])]
    }),
    ...each(text, PART_OF, ([, a, b]) => (Number(a) < Number(b) ? ([[`number:${rounded(Number(a) / Number(b))}`, null], [`number:${rounded((100 * Number(a)) / Number(b))}`, '%']] as const) : [])),
    ...each(text, TWO_YEARS, ([, first, last]) => {
      const [a, b] = [Number(first), Number(last!.slice(-2))]
      return b === (a + 1) % 100 ? ([[`number:${a}`, null], [`number:${a + 1}`, null], [`code:${a}${two(b)}`, null]] as const) : []
    }),
  ]
}
const rounded = (value: number): string => String(Number(value.toFixed(6)))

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

/** "Dezember" is no wrong "December", and a day of the week no name. */
export const isOfCalendar = (word: string): boolean => WEEKDAYS.has(word) || twice.has(word) || monthOf(word) !== undefined

/** `reading`: such as `05-03`. Whether this day of this year is such a day of the week. */
export function isWeekday(year: string, reading: string, day: number): boolean {
  const [month, date] = reading.split('-').map(Number) as [number, number]
  return ((new Date(Date.UTC(Number(year), month - 1, date)).getUTCDay() + 6) % 7) + 1 === day
}
