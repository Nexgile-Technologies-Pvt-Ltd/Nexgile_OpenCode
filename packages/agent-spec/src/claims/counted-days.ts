/**
 * "Please come tomorrow" means another day on each day that it is read. It was written on Friday, and an agent that reads it on Monday and counts from
 * there books Tuesday, which looks like every other day. This finds the days of an input that were counted from the wrong day: as such a word of a text says
 * it for the day on which somebody read it, and not for the one on which it was written.
 */
import { startOf } from '../cut/index.ts'
import { LANGUAGE_NAMES, namesOf } from '../expr/languages.ts'
import { languageOf } from '../judges/language.ts'
import { type Fact, factsIn } from './facts.ts'
import { weekdayAt } from './said-in-words.ts'
import type { ReadTwoWays, TakenValue } from './two-ways.ts'

/** A text, and the day on which it was written as `2027-01-01`. Null: nobody knows. */
export interface DatedText {
  text: string
  writtenOn: string | null
  /** Written shortly after midnight: "tomorrow" can be the day that has just begun. */
  isNight?: boolean
  /** Values of a system, such as the free days of a calendar. That one of them was taken does not say why. */
  isList?: boolean
}

const DAY_MS = 86_400_000
const ISO = /^\d{4}-\d{2}-\d{2}$/u
const at = (day: string): number => Date.parse(`${day}T00:00:00Z`)
const plus = (day: string, days: number): string => new Date(at(day) + days * DAY_MS).toISOString().slice(0, 10)
/** From 1 for Monday on. */
const weekdayOf = (day: string): number => ((new Date(at(day)).getUTCDay() + 6) % 7) + 1

// ── the words ───────────────────────────────────────────────────────────────

/** Where no letter stands on either side. */
const whole = (words: string): string => `(?<!\\p{L})(?:${words})(?!\\p{L})`
/** How many days it is from the day of the text, and the words for it. */
const SINGLE: ReadonlyArray<readonly [days: number, pattern: RegExp]> = ([
  [2, 'the day after tomorrow|day after tomorrow|übermorgen|ueber?morgen|après-demain|pasado mañana|dopodomani|overmorgen|depois de amanhã|pojutrze'],
  [-2, 'the day before yesterday|day before yesterday|vorgestern|avant-hier|anteayer|antes de ayer|l[\'’]altro ieri|altroieri|eergisteren|anteontem|przedwczoraj'],
  [1, '(?<!after )tomorrow|(?<!après[- ])demain|domani|amanhã|jutro|(?<!(?:la|esta|una|cada|buena|pasado|ayer|de) )mañana|(?<!(?:heute|gestern|guten|gute|am|jeden|diesen|einen|goede|goeie|(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch),? )morgen(?! (?:früh )?(?:um eins|in einer woche))'],
  [-1, '(?<!before )yesterday|last night|(?<!vor)gestern|ayer|(?<!altro )ieri|gisteren|ontem|wczoraj'],
  [0, 'today|tonight|this (?:morning|afternoon|evening)|heute|aujourd[\'’]hui|ce (?:matin|soir)|hoy|oggi|stasera|stamattina|vandaag|vanavond|vanmorgen|vanmiddag|hoje|dzisiaj|dziś'],
] as const).map(([days, words]) => [days, new RegExp(whole(words), 'giu')] as const)
/** "hier" is yesterday in French, and here in German and Dutch. */
const FRENCH_YESTERDAY = new RegExp(`(?<!avant-)${whole('hier')}`, 'giu')
const FRENCH = new RegExp(whole('est|était|sont|ai|avons|reçue?s?|arrivée?s?|je|nous|vous|notre|votre|une|et'), 'iu')
const isFrench = (text: string): boolean => { const language = languageOf(text); return language === 'fr' || (language === null && FRENCH.test(text)) }
/** "Morgen," and "Guten Morgen" are greetings, and "am Morgen" is a time of the day. As the first word of a sentence it can be tomorrow. */
const isMorning = (text: string, start: number, written: string): boolean => written === 'Morgen' && (/[\p{L}\d,;]\s*$/u.test(text.slice(Math.max(0, start - 4), start)) || /^(?:\s*(?:[,!.]|$)|\s\p{Lu}\p{Ll}+\s?[,!\n])/u.test(text.slice(start + written.length, start + written.length + 40)))

/** "in three days", "in 14 Tagen", "dans 3 jours", "tra tre giorni", "over 3 dagen", "za 3 dni" */
const AHEAD = /(?<!\p{L})(?:in|dans|d[’']ici|en|dentro de|tra|fra|over|em|daqui a|za)\s$/iu
const AGO_BEFORE = /(?<!\p{L})(?:vor|il y a|hace|há)\s$/iu
const AGO_BEHIND = /^\s\p{L}{1,12}\s(?:ago|fa|geleden|temu|atrás)(?!\p{L})/iu
/** No day of the calendar can be counted from these without knowing when somebody works. */
const WORK_DAYS = /^\s?(?:working|business|werktag|arbeitstag|jours? ouvr|días? hábil|giorni lavorativ|werkdag|dias? út|dni robocz)/iu
const ONE_UNIT = new RegExp(`(?<!\\p{L})(?:(in|dans|en|dentro de|tra|fra|over|em|za)\\s(?:an?|one|eine[mnr]|une?|un[ao]?|een|uma?)|(vor|il y a|hace|há)\\s(?:eine[mnr]|une?|un[ao]?|uma?)|(?:an?|one|een|una|un)(?=\\s\\p{L}+\\s(?:ago|fa|geleden)(?!\\p{L})))\\s(days?|weeks?|tag(?:en?)?|wochen?|jour|semaine|día|semana|giorno|settimana|dag|week|dia)(?!\\p{L})`, 'giu')
const IS_WEEK = /^(?:week|woche|semaine|semana|settimana)/iu

/** From 1 for Monday on. A name that is two days in two languages is none. */
const WEEKDAYS = new Map<string, number>([['sonnabend', 6]])
const several = new Set<string>()
for (const language of LANGUAGE_NAMES)
  for (const [index, name] of namesOf(language, 'days').entries()) {
    const day = name.toLowerCase()
    if ((WEEKDAYS.get(day) ?? index + 1) !== index + 1) several.add(day)
    WEEKDAYS.set(day, index + 1)
  }
for (const day of several) WEEKDAYS.delete(day)
const NAMES = [...WEEKDAYS.keys()].sort((a, b) => b.length - a.length).join('|')
/** "freitags" is each Friday, and "Freitagnachmittag" is one. */
const WEEKDAY = new RegExp(`(?<!\\p{L})(${NAMES})(?:s?(?:früh|morgen|vormittag|mittag|nachmittag|abend|nacht|ochtend|middag|avond))?(?!\\p{L})`, 'giu')
const EACH = /(?<!\p{L})(?:every|each|jede[nrsm]?|an jedem|immer|chaque|tous les|todos los|cada|ogni|elke|iedere|toda|todas as|każd[yąe]|easter|good|black|cyber|whit)\s$/iu
const RANGE = '\\s?(?:[-–—]|to|through|thru|bis|à|au|al?|tot|do|até)\\s?'
const RANGE_BEFORE = new RegExp(`(?:${NAMES})${RANGE}$`, 'iu')
const RANGE_BEHIND = new RegExp(`^${RANGE}(?:${NAMES})(?!\\p{L})`, 'iu')
const NEXT_BEFORE = /(?<!\p{L})(?:next|nächste[nrsm]?|naechste[nrsm]?|volgende|aanstaande|(?:il |la )?prossim[oa]|(?:el |la )?próxim[oa]|na próxima|w następn\p{L}+)\s$/iu
const LAST_BEFORE = /(?<!\p{L})(?:last|past|letzte[nrsm]?|vergangene[nrsm]?|vorige[nrsm]?|vorige|afgelopen|(?:lo |la )?scors[oa]|(?:el |la )?pasad[oa])\s$/iu
const NEXT_BEHIND = /^\s(?:prochaine?|prossim[oa]|próxim[oa]|que viene)(?!\p{L})/iu
const LAST_BEHIND = /^\s(?:derni[eè]re?|scors[oa]|pasad[oa]|passad[oa])(?!\p{L})/iu
const NEXT_WEEK = 'next week|nächste[nr]? woche|naechste[nr]? woche|kommende[nr]? woche|(?:la )?semaine prochaine|(?:la )?próxima semana|(?:la )?semana que viene|(?:la )?settimana prossima|(?:la )?prossima settimana|volgende week|w przyszłym tygodniu'
const IN_NEXT_WEEK = new RegExp(`^\\s(?:(?:of|de la|de|in der|der|da|della)\\s)?(?:${NEXT_WEEK})(?!\\p{L})`, 'iu')
const AFTER_NEXT_WEEK = new RegExp(`(?<!\\p{L})(?:${NEXT_WEEK}),?\\s(?:on |am |op |le |el |di )?$`, 'iu')
/** "Friday week", "Friday in two weeks": nobody takes these for one day. */
const LATER_STILL = /^\s(?:week(?!\p{L})|in (?:einer|zwei|a|two|\d)|a fortnight)/iu
const WEEKS: ReadonlyArray<readonly [from: number, pattern: RegExp]> = [[1, new RegExp(whole(NEXT_WEEK), 'iu')], [0, new RegExp(whole('this week|diese[rn]? woche|cette semaine|esta semana|questa settimana|deze week'), 'iu')]]
const MONTHS: ReadonlyArray<readonly [from: number, pattern: RegExp]> = [[1, new RegExp(whole('next month|nächste[nsr]? monats?|le mois prochain|(?:el )?próximo mes|(?:il )?mese prossimo|volgende maand|próximo mês'), 'iu')]]
const everywhere = (all: typeof WEEKS, more: Readonly<Record<number, string>> = {}): typeof WEEKS =>
  all.map(([from, { source }]) => [from, new RegExp(more[from] === undefined ? source : `${source}|${whole(more[from])}`, 'giu')])
/** The same for whoever looks for each of them, with the weekend, which is another one from Monday on. */
export const WEEKS_IN_WORDS = everywhere(WEEKS, { 0: 'th(?:is|e) weekend|(?:the )?end of the week|(?:dieses|am|übers) wochenende|ende der woche|ce week-end|este fin de semana|questo (?:weekend|fine settimana)|dit weekend|(?:in|aan) het (?:weekend|einde van de week)|neste fim de semana|w ten weekend' })
export const MONTHS_IN_WORDS = everywhere(MONTHS)
const MONTH_END = new RegExp(whole('(?:the )?end of (?:the|this) month|month[- ]end|monatsende|ende (?:des|dieses) monats|(?:la )?fin du mois|(?:a )?fin(?:al)? de(?:l)? mes|fine (?:del )?mese|(?:het )?einde? van de(?:ze)? maand|(?:o )?fim do mês'), 'giu')
/** One look before all of these: most texts say none of it. */
const ANY = new RegExp([...SINGLE.map(([, { source }]) => source), FRENCH_YESTERDAY.source, WEEKDAY.source, MONTH_END.source, '(?:day|week|tag|woche|jour|semaine|día|semana|giorn|settiman|dag|dia|dni)'].map((one) => `(?:${one})`).join('|'), 'iu')

/** A word of a text that is a day only for whoever knows when it was written. */
export interface CountedDay {
  /** As it stands there. */
  text: string
  start: number
  end: number
  /** All days that it can mean, the most likely one first. */
  days: (writtenOn: string) => string[]
  /** "today" is the day of most bookings, whatever the letter says. */
  isToday?: true
  /** How it goes along with the day on which it is read: by so many days, as a day of the week (1 for "next Friday", and -1 for "last Friday"), or with its month. */
  moves: { says: 'day' | 'weekday'; shift: number } | { says: 'month' }
}

/** "tomorrow", "on Friday", "in three days", in the languages that people write most. */
export function countedDaysIn(text: string): CountedDay[] {
  if (!ANY.test(text)) return []
  const found: CountedDay[] = []
  const take = (start: number, length: number, days: CountedDay['days'], moves: CountedDay['moves'], more: Pick<CountedDay, 'isToday'> = {}): void => {
    const end = start + length
    if (!found.some((one) => one.start < end && start < one.end)) found.push({ text: text.slice(start, end).replace(/\s+/gu, ' '), start, end, days, moves, ...more })
  }
  const counted = (start: number, length: number, shift: number, more: Pick<CountedDay, 'isToday'> = {}): void => take(start, length, (from) => [plus(from, shift)], { says: 'day', shift }, more)
  for (const [days, pattern] of SINGLE)
    for (const { 0: written, index } of text.matchAll(pattern)) if (!isMorning(text, index, written)) counted(index, written.length, days, days === 0 ? { isToday: true } : {})
  if (/hier/iu.test(text) && isFrench(text)) for (const { 0: written, index } of text.matchAll(FRENCH_YESTERDAY)) counted(index, written.length, -1)
  for (const { 0: written, 1: ahead, 2: back, 3: unit, index } of text.matchAll(ONE_UNIT)) {
    const days = (IS_WEEK.test(unit!) ? 7 : 1) * (ahead === undefined ? -1 : 1)
    const ago = ahead === undefined && back === undefined ? (/^\s\p{L}+/u.exec(text.slice(index + written.length, index + written.length + 12))?.[0].length ?? 0) : 0
    counted(index, written.length + ago, days)
  }
  const facts = factsIn(text, { hasNames: false })
  for (const { kind, unit, readings, start, end } of facts) {
    if (kind !== 'number' || (unit !== 'day' && unit !== 'week') || readings.length !== 1 || !/^\d{1,3}$/u.test(readings[0]!)) continue
    const [before, behind] = [text.slice(Math.max(0, start - 14), start), text.slice(end, end + 40)]
    if (WORK_DAYS.test(behind)) continue
    const many = Number(readings[0]) * (unit === 'week' ? 7 : 1)
    const word = /^\s?\p{L}+/u.exec(behind)?.[0].length ?? 0
    const ago = AGO_BEHIND.exec(behind)
    const first = ago ? null : (AHEAD.exec(before) ?? AGO_BEFORE.exec(before))
    if (ago) counted(start, end - start + ago[0].length, -many)
    else if (first) counted(start - first[0].length, first[0].length + end - start + word, AHEAD.test(before) ? many : -many)
  }
  const dated = facts.flatMap((fact) => weekdayAt(text, fact) ?? [])
  for (const { 0: written, 1: name, index } of text.matchAll(WEEKDAY)) {
    const [before, behind, end] = [text.slice(Math.max(0, index - 40), index), text.slice(index + written.length, index + written.length + 40), index + written.length]
    if (dated.some((one) => one.start < end && index < one.end) || EACH.test(before) || RANGE_BEFORE.test(before) || RANGE_BEHIND.test(behind) || LATER_STILL.test(behind)) continue
    const day = WEEKDAYS.get(name!.toLowerCase())!
    const after = (from: string): string => plus(from, ((day - weekdayOf(from) + 6) % 7) + 1)
    const ahead = AFTER_NEXT_WEEK.exec(before) ?? IN_NEXT_WEEK.exec(behind)
    if (ahead) {
      const isBefore = !behind.startsWith(ahead[0])
      take(isBefore ? index - ahead[0].length : index, written.length + ahead[0].length, (from) => [plus(from, 7 + day - weekdayOf(from))], { says: 'weekday', shift: 1 })
      continue
    }
    const [next, last] = [NEXT_BEFORE.exec(before) ?? NEXT_BEHIND.exec(behind), LAST_BEFORE.exec(before) ?? LAST_BEHIND.exec(behind)]
    const beside = next ?? last
    const inFront = beside !== null && !behind.startsWith(beside[0])
    const [start, length] = [inFront ? index - beside[0].length : index, written.length + (beside?.[0].length ?? 0)]
    if (last) take(start, length, (from) => [plus(after(from), day === weekdayOf(from) ? -14 : -7), plus(after(from), day === weekdayOf(from) ? -21 : -14)], { says: 'weekday', shift: -1 })
    // "next Friday" is the coming one to some, and the one after it to others
    else if (next) take(start, length, (from) => [after(from), plus(after(from), 7)], { says: 'weekday', shift: 1 })
    // somebody who writes on a Friday can mean the same day
    else take(start, length, (from) => (day === weekdayOf(from) ? [after(from), from, plus(from, -7)] : [after(from), plus(after(from), -7)]), { says: 'weekday', shift: 0 })
  }
  for (const { 0: written, index } of text.matchAll(MONTH_END)) take(index, written.length, (from) => [monthEnd(from)], { says: 'month' })
  return found.sort((a, b) => a.start - b.start)
}
const monthEnd = (day: string): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10)

/** "next week" is no day, and a day in it is what was asked for. */
function isInStretch(text: string, writtenOn: string, day: string): boolean {
  const monday = plus(writtenOn, 1 - weekdayOf(writtenOn))
  const month = Number(writtenOn.slice(0, 4)) * 12 + Number(writtenOn.slice(5, 7))
  return WEEKS.some(([from, pattern]) => day >= plus(monday, 7 * from) && day < plus(monday, 7 * from + 7) && pattern.test(text))
    || MONTHS.some(([from, pattern]) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) === month + from && pattern.test(text))
}

// ── the days of an input ────────────────────────────────────────────────────

/** "On Tuesday I am away": whoever books Tuesday has not read it there. Said of a sentence, and rather once too often: then a person is asked. */
const NOT_THAT_DAY = new RegExp(`n[’']t(?!\\p{L})|${whole('not|never|no|cannot|away|closed|except|unavailable|nicht|kein(?:e[nmrs]?)?|außer|weg|verreist|urlaub|geschlossen|verhindert|pas|sauf|absente?|fermée?|excepto|salvo|fuera|cerrad[oa]|non|tranne|assente|chius[oa]|niet|geen|behalve|afwezig|gesloten|não|exceto|fechad[oa]|nie|oprócz')}`, 'iu')
const SENTENCE_END = /[.!?\n](?=\s|$)/gu
function sentenceAt(text: string, start: number, end: number): string {
  let from = 0
  for (const { index } of text.matchAll(SENTENCE_END)) {
    // "on 5. January" and "Tue. 5" end no sentence, and a part too few only asks once more
    if (index < start) from = index + 1
    else if (index >= end) return text.slice(from, index)
  }
  return text.slice(from)
}

/** Nobody counts further than this from a word, and a day far away was taken from somewhere else. */
const FURTHEST = 400
/** Whether a day of an input can come from such a word at all. Only then it is worth it to fetch the texts of the case. */
export const canBeCounted = ({ kind, value }: TakenValue, readOn: readonly string[]): boolean =>
  kind === 'day' && ISO.test(value) && readOn.some((day) => day !== value && Math.abs(at(value) - at(day)) <= FURTHEST * DAY_MS)

const isSaid = (facts: readonly Fact[], text: string, day: string): boolean =>
  facts.some((fact) => fact.kind === 'date' && fact.readings.includes(day.slice(5)) && (fact.year === undefined || fact.year === day.slice(0, 4)) && !NOT_THAT_DAY.test(sentenceAt(text, fact.start, fact.end)))

/**
 * Those days of `values` that are right only for somebody who reads the text on one of the days `readOn`, such as today, and wrong for the day on which it was
 * written. `other` is the day that the writer means.
 */
export function countedFromAnotherDay(values: readonly TakenValue[], texts: readonly DatedText[], readOn: readonly string[]): ReadTwoWays[] {
  const days = values.filter((one) => canBeCounted(one, readOn))
  if (days.length === 0) return []
  // nobody reads a text before it is written: such a day is that of a meeting, or of a clock that is wrong
  const isLater = (day: string): boolean => readOn.every((read) => read < day)
  const read = texts.map((one) => ({ ...one, writtenOn: one.writtenOn !== null && isLater(one.writtenOn) ? null : one.writtenOn, said: countedDaysIn(one.text) }))
  if (read.every(({ said, writtenOn }) => said.length === 0 || writtenOn === null || readOn.every((day) => day === writtenOn))) return []
  const facts = new Map<string, Fact[]>()
  const factsOf = (text: string): Fact[] => facts.get(text) ?? facts.set(text, factsIn(text, { hasNames: false })).get(text)!
  return days.flatMap(({ path, kind, value }): ReadTwoWays[] => {
    let wrong: ReadTwoWays | null = null
    for (const { text, writtenOn, isNight, isList, said } of read) {
      if (!isList && isSaid(factsOf(text), text, value)) return []
      const from = writtenOn === null ? readOn : isNight ? [writtenOn, plus(writtenOn, -1)] : [writtenOn]
      if (from.some((day) => isInStretch(text, day, value))) return []
      for (const one of said) {
        if (from.some((day) => one.days(day).includes(value))) {
          if (!NOT_THAT_DAY.test(sentenceAt(text, one.start, one.end))) return []
        } else if (wrong === null && writtenOn !== null && one.isToday === undefined && readOn.some((day) => day !== writtenOn && one.days(day)[0] === value)) {
          wrong = { path, kind, written: one.text, took: value, other: one.days(writtenOn)[0]!, tells: 'text', writtenOn }
        }
      }
    }
    return wrong === null ? [] : [wrong]
  })
}

// ── when a text was written ─────────────────────────────────────────────────

/** "Date: Fri, 1 Jan 2027 16:40", "Gesendet: Freitag, 1. Januar 2027 16:40" */
const DATE_LINE = /^\s*[*_]{0,2}(?:date|sent(?: on)?|written(?: on)?|datum|gesendet(?: am)?|date d[’']envoi|envoyé(?: le)?|fecha|enviado(?: el)?|data|inviato|verzonden|wysłano)[*_]{0,2}\s?:[*_]{0,2}\s/iu
/** "Hamburg, 1 January 2027", and the day alone. "Your order of 5 December" is another day. */
const PLACE = /^\s*(?:\p{Lu}[\p{L}.'’-]{0,40}(?:\s\p{L}[\p{L}.'’()-]{0,40}){0,3},\s?(?:(?:den|dem|the|le|a|il|li|dia|em)\s)?)?$/u
const LONGEST_LINE = 200
const LINES_OF_HEAD = 25

/** The day that the head of a letter or a mail says, as `2027-01-01`. Null: none, or it can be two. */
export function dayOfLetter(text: string): string | null {
  for (const line of startOf(text, 4_000).split('\n').slice(0, LINES_OF_HEAD)) {
    if (line.length > LONGEST_LINE || !/\d{4}/u.test(line)) continue
    const dates = factsIn(line, { hasNames: false }).filter(({ kind, year, readings }) => kind === 'date' && year !== undefined && readings[0]!.length === 5)
    const [one] = dates
    if (dates.length !== 1 || one!.readings.length !== 1) continue
    if (DATE_LINE.test(line) || (PLACE.test(line.slice(0, one!.start)) && /^\s*$/u.test(line.slice(one!.end)))) return `${one!.year}-${one!.readings[0]}`
  }
  return null
}
