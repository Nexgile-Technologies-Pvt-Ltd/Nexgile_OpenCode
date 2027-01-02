/** By when something will be done, as a sentence says it: "by Friday", "on 12 January", "within five working days", "in the next few days". */
import { countedDaysIn, factsIn } from '../claims/index.ts'
import { numberOfWord } from '../claims/facts.ts'

/** `workDays`: how many working days from the day of the letter on. Which days these are is known only where the area is. `soon`: nobody has said a day. */
export type PromisedBy = { day: string } | { workDays: number } | 'soon'
export interface DayInSentence {
  start: number
  end: number
  by: PromisedBy
  /** It has been already, is so far away that nobody means it, or something begins with it: "from Monday on". */
  isOver?: true
}

const DAY_MS = 86_400_000
const at = (day: string): number => Date.parse(`${day}T00:00:00Z`)
const plus = (day: string, days: number): string => new Date(at(day) + days * DAY_MS).toISOString().slice(0, 10)
/** There is no 30 February. */
const isDay = (day: string): boolean => !Number.isNaN(at(day)) && plus(day, 0) === day
/** From 1 for Monday on. */
const weekdayOf = (day: string): number => ((new Date(at(day)).getUTCDay() + 6) % 7) + 1
/** Nobody promises something for a day that is further away, so it is the day of something else. */
const FURTHEST = 400

const whole = (words: string): RegExp => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'giu')
const WITHIN = String.raw`(?:with ?in|inside(?: of)?|in(?: less than| under)?|no later than|innerhalb(?: von)?|binnen|in(?:nert)?(?: den nächsten| weniger als)?|in spätestens|spätestens in|sous|d['’]ici|dans(?: les| un délai de)?|en(?: un plazo de| menos de)?|dentro de|entro|nel giro di|tra|fra|no prazo de|em(?: até)?|dentro de|até|over|w ciągu|za|(?:in|over) the next)`
/** In front of the number: `3 to` of "3 to 5 days" belongs to it. */
const BEFORE = new RegExp(String.raw`(?<!\p{L})${WITHIN}\s(?:(?:a|maximum|max\.?|the|den|les|los|i|de)\s)?(?:\p{N}{1,3}\s?(?:-|–|to|or|bis|oder|à|ou|a|o|tot|of|do|lub|até)\s?|\p{L}+\s(?:to|or|bis|oder|à|ou|a|o|tot|of|do|lub|até)\s)?$`, 'iu')
const UNITS: ReadonlyArray<readonly [days: number, pattern: RegExp]> = [
  [0, /^\s?(?:hours?|hrs?|h|stunden?|heures?|horas?|or[ae]|uren|uur|godzin\p{L}*)(?!\p{L})/iu], [7, /^\s?(?:weeks?|wochen?|semaines?|semanas?|settiman[ae]|weken|week|tygodni\p{L}*|tydzień)(?!\p{L})/iu],
  [1, /^\s?(?:(?:working|business|calendar|full|week)[ -]?)?(?:days?|tagen?|werktagen?|arbeitstagen?|kalendertagen?|jours?|días?|giorn[io]|dagen|werkdagen|dias?|dni(?:a|ach)?|dzień)(?!\p{L})/iu],
]
const WORKING = /^\s?(?:(?:working|business|week)[ -]?days?|werktag\p{L}*|arbeitstag\p{L}*|jours? (?:ouvr\p{L}+)|días? (?:hábil\p{L}*|laborabl\p{L}+)|giorn[io] (?:lavorativ\p{L}+|feriali)|werkdag\p{L}*|dias? (?:úte?i?s|útil)|dni robocz\p{L}+)/iu
/** The numbers that `facts.ts` does not read as words. */
const WORDS = new Map<string, number>(Object.entries({ due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, dieci: 10, dwóch: 2, dwa: 2, trzech: 3, trzy: 3, czterech: 4, cztery: 4, pięciu: 5, pięć: 5, siedmiu: 7, siedem: 7, dziesięciu: 10, dziesięć: 10, czternastu: 14, dois: 2, duas: 2, três: 3, quatro: 4, cinco: 5, sete: 7, oito: 8, dez: 10, twee: 2, drie: 3, vier: 4, vijf: 5, tien: 10, dos: 2, tres: 3, cuatro: 4, siete: 7, ocho: 8, diez: 10, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, dix: 10 }))
const NUMBER = /(?<![\p{L}\p{N}.,])(?:(\p{N}{1,3})(?![\p{N}.,])|(\p{L}{2,12})(?!\p{L}))/gu

/** The Friday of this week or of one that comes, as most people mean it. */
const fridayOf = (from: string, weeks: number): string => plus(from, 5 - weekdayOf(from) + 7 * weeks + (weekdayOf(from) > 5 && weeks === 0 ? 2 : 0))
const monthEnd = (from: string, months: number): string => new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) + months, 0)).toISOString().slice(0, 10)
const STRETCHES: ReadonlyArray<readonly [words: RegExp, last: (from: string) => string]> = [
  [whole('(?:the )?(?:end|course) of next week|(?:during |in )?next week|(?:im lauf(?:e)? der |ende |anfang |mitte )?(?:der )?nächste[nr]? woche|(?:im lauf(?:e)? der |ende |anfang |mitte )?(?:der )?kommende[nr]? woche|(?:la )?semaine prochaine|(?:la )?(?:próxima semana|semana que viene)|(?:la )?(?:settimana prossima|prossima settimana)|volgende week|w przyszłym tygodniu|(?:na )?(?:próxima semana|semana que vem)'), (from) => fridayOf(from, 1)],
  [whole('(?:the )?end of (?:the|this) week|(?:later )?this week|(?:noch |im lauf(?:e)? |ende )?diese[rn]? woche|(?:zum |bis )?ende der woche|wochenende|(?:la )?fin de (?:la )?semaine|cette semaine|(?:el )?fin(?:al)?(?:es)? de (?:la |esta )?semana|esta semana|(?:la )?fine (?:della )?settimana|questa settimana|(?:het )?einde? van de(?:ze)? week|deze week|(?:o )?(?:fim|final) da semana|(?:do )?końca tygodnia|w tym tygodniu'), (from) => fridayOf(from, 0)],
  [whole('(?:the )?end of next month|next month|nächste[nrsm]? monats?|(?:le )?mois prochain|(?:el )?próximo mes|(?:il )?(?:mese prossimo|prossimo mese)|volgende maand|(?:o )?próximo mês|w przyszłym miesiącu'), (from) => monthEnd(from, 1)],
  [whole('later this month|(?:noch )?diesen monat|ce mois(?:-ci)?|este mes|questo mese|deze maand|este mês|w tym miesiącu|(?:do )?końca miesiąca'), (from) => monthEnd(from, 0)],
]
const FROM = /(?<!\p{L})(?:from|since|starting|as of|ab|seit|à partir d[eu]|à compter d[eu]|depuis|desde|a partir d[eo]|dal|a partire dal?|vanaf|sinds|od)\s(?:(?:the|on|dem|le|el|il|de|o|dia|al?)\s)?$/iu
const SOON = whole('(?:in|over|within) the (?:next|coming) (?:few )?days|(?:in )?the next few days|in a few days|in (?:den |die )?(?:nächsten|kommenden) tagen|in ein paar tagen|in wenigen tagen|dans les (?:prochains|tout prochains) jours|dans quelques jours|en los próximos días|en unos días|nei prossimi giorni|tra qualche giorno|(?:in )?de komende dagen|binnen enkele dagen|binnenkort|nos próximos dias|dentro de alguns dias|w najbliższych dniach|w ciągu kilku dni')

/** The same sentence with each day as one word, at the same places: "on Friday, 8 January 2027" is no longer than "on Friday" for a pattern that counts the words in between. */
export function daysAsOneWord(sentence: string, days: ReadonlyArray<Pick<DayInSentence, 'start' | 'end'>>): string {
  let text = sentence
  for (const { start, end } of days) text = text.slice(0, start) + text.slice(start, end).replace(/,?\s/gu, (gap) => '-'.repeat(gap.length)) + text.slice(end)
  return text
}

/** In the order in which they stand there. `writtenOn`: the day of the letter, such as `2027-01-02`. */
export function daysIn(text: string, writtenOn: string): DayInSentence[] {
  const found: DayInSentence[] = []
  const take = (start: number, end: number, by: PromisedBy): void => {
    if (found.some((one) => one.start < end && start < one.end)) return
    const isOver = (typeof by === 'object' && 'day' in by && (!isDay(by.day) || by.day < writtenOn || at(by.day) - at(writtenOn) > FURTHEST * DAY_MS)) || FROM.test(text.slice(Math.max(0, start - 24), start))
    found.push({ start, end, by, ...(isOver && { isOver }) })
  }
  for (const { 0: written, 1: digits, 2: word, index } of text.matchAll(NUMBER)) {
    const many = digits === undefined ? (WORDS.get(word!.toLowerCase()) ?? numberOfWord(word!)) : Number(digits)
    if (many === null || !Number.isInteger(many) || many === 0 || many > FURTHEST) continue
    const before = BEFORE.exec(text.slice(0, index))
    const behind = text.slice(index + written.length)
    if (!before) continue
    for (const [days, pattern] of UNITS) {
      const unit = pattern.exec(behind)
      if (!unit) continue
      const end = index + written.length + unit[0].length
      const isWorking = days === 1 && WORKING.test(behind)
      take(before.index, end, isWorking ? { workDays: many } : { day: plus(writtenOn, days === 0 ? Math.ceil(many / 24) : many * days) })
    }
  }
  for (const [words, last] of STRETCHES) for (const { 0: written, index } of text.matchAll(words)) take(index, index + written.length, { day: last(writtenOn) })
  for (const { kind, readings, year, start, end } of factsIn(text, { hasNames: false })) {
    if (kind !== 'date') continue
    // 03/04 is the day that comes first: whoever has to look at it looks early enough
    const all = readings.flatMap((reading) => (/^\d{2}-\d{2}$/u.test(reading) ? [year === undefined ? nextOf(reading, writtenOn) : `${year}-${reading}`] : [])).sort()
    const day = all.find((one) => one >= writtenOn) ?? all[0]
    if (day !== undefined) take(start, end, { day })
  }
  for (const { start, end, days } of countedDaysIn(text)) {
    const day = days(writtenOn)[0]!
    take(start, end, { day })
  }
  for (const { 0: written, index } of text.matchAll(SOON)) take(index, index + written.length, 'soon')
  return found.sort((a, b) => a.start - b.start)
}
function nextOf(monthAndDay: string, from: string): string {
  const day = `${from.slice(0, 4)}-${monthAndDay}`
  return day >= from ? day : `${Number(from.slice(0, 4)) + 1}-${monthAndDay}`
}

/** So many working days later: one that somebody promised "soon" is looked for after as many. */
export const SOON_DAYS = 3
/** Nobody works at all in such a calendar. */
const MOST_LOOKED = 800
/** The day by which it has to be done. `isWorkDay`: whether somebody works there on this day. */
export function dueOf(by: PromisedBy, writtenOn: string, isWorkDay: (day: string) => boolean): string {
  if (typeof by === 'object' && 'day' in by) return by.day
  let left = by === 'soon' ? SOON_DAYS : by.workDays
  let day = writtenOn
  for (let looked = 0; left > 0 && looked < MOST_LOOKED; looked++) {
    day = plus(day, 1)
    if (isWorkDay(day)) left--
  }
  return day
}
