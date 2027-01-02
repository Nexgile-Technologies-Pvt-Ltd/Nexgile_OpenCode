/** The hours in which somebody can be called: "after 5 pm", "zwischen 9 und 12 Uhr", "only in the evening". Pure. */
import { startsWithMonth } from '../claims/facts.ts'
import type { Wishes } from './words.ts'

/** Minutes of a day. `from` is inside, `until` is not, and a night begins after it ends. With `isNot`, this is the time in which nobody may call. */
export interface Hours {
  from: number
  until: number
  isNot: boolean
}

const DAY = 24 * 60
/** Behind an hour without a sign: the thought ends or goes on. "20 calls" is none. */
const GOES_ON = String.raw`(?=\s*(?:$|[,.;!?)–—-])|\s(?:\p{L}{1,3}|please|bitte|anrufen|zuruck|when|because|oder|pour|lub|prosze|dzwonic|alle|bellen|graag|only|nur|telefonisch|bereikbaar|erreichbar|hasta|until|till|l[ae]s)(?![\p{L}\p{N}]))`
/** An hour as people write it: `5 pm`, `17:30`, `17 Uhr`, `17h30`, `las 5`. Nothing behind it that makes it a number of something else. */
const HOUR = String.raw`(\d{1,2})(?:[:.h](\d{2}))?(?!\d)(?! ?(?:%|€|\$|£|eur|usd|euros?|st|nd|rd|th|[.,]\d|[/-]\d|days?|weeks?|months?|minutes?|mins?|years?|times?|rings?|tage?n?|wochen?|monate?n?|minuten|stunden|mal|jours?|semaines?|mois|fois|heures? de|dias?|semanas?|meses|minutos|veces|vezes|giorni|settimane|mesi|minuti|volte|dagen|weken|maanden|keer|dni|tygodni\p{L}*|miesi\p{L}*|minut\p{L}*|razy?|business|working|werk\p{L}*)(?!\p{L}))(?:(?:\s?(uhr|h|hrs?|o'clock|heures?|horas?|ore|uur|u|godz\p{L}*)(?!\p{L}))?(?:\s?(a\.?m\.?|p\.?m\.?)(?!\p{L}))?(?<!\d)|(?<=[:.h]\d{2})|${GOES_ON})`

/** "Before noon": an hour like every other one, in the words of each language. What stands in front says whether it is one. */
const NOON: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!\p{L})(?:12 )?(?:noon|midday)(?!\p{L})/gu, '12:00'], [/(?<=(?<!\p{L})(?:nach|vor|bis|ab) )(?:dem |zum )?mittag(?!\p{L})/gu, '12:00'], [/(?<![\p{L}-])midi(?!\p{L})/gu, '12:00'],
  [/(?<=(?<!\p{L})(?:despues|antes) )del mediodia(?!\p{L})/gu, 'de las 12:00'], [/(?<=(?<!\p{L})(?:dopo|fino a) )mezzogiorno(?!\p{L})/gu, 'le 12:00'], [/(?<=(?<!\p{L})prima )di mezzogiorno(?!\p{L})/gu, 'delle 12:00'],
  [/(?<=(?<!\p{L})(?:depois|antes) )do meio-dia(?!\p{L})/gu, 'das 12:00'], [/(?<=(?<!\p{L})(?:na|voor) )(?:de middag|12 uur 's middags)(?!\p{L})/gu, '12:00'],
]

/** Parts of a day, in all languages at once. */
const PARTS: ReadonlyArray<readonly [RegExp, number, number]> = [
  [/(?<!\p{L})(?:at lunch ?time|at lunch|during (?:my )?lunch(?: break)?|mittags|uber mittag|zur mittagszeit|in der mittagspause|a l'heure du dejeuner|pendant (?:le|mon) dejeuner|a mediodia|al mediodia|a la hora de comer|a mezzogiorno|all'ora di pranzo|tussen de middag|tijdens (?:de|mijn) lunch(?:pauze)?|ao meio-dia|a hora do almoco|w poludnie|w porze obiadowej)(?!\p{L})/u, 12 * 60, 14 * 60],
  [/(?<!\p{L})(?:at night|during the night|nachts|in der nacht|la nuit|de nuit|de noche|por la noche tarde|di notte|'s nachts|de noite|a noite tarde|w nocy|noca)(?!\p{L})/u, 21 * 60, 8 * 60],
  [/(?<!\p{L})(?:during the day|during (?:my )?(?:work|working|office|business) hours|tagsuber|wahrend der arbeitszeit|en journee|pendant la journee|pendant mes heures de travail|durante el dia|en horario de trabajo|durante il giorno|in orario di lavoro|overdag|tijdens (?:kantooruren|werktijd)|durante o dia|no horario de trabalho|w ciagu dnia|w godzinach pracy)(?!\p{L})/u, 8 * 60, 17 * 60],
  [/(?<!\p{L})(?:in the evenings?|evenings only|abends|am abend|le soir|en soiree|por la noche|la sera|di sera|in serata|'s avonds|in de avond|a noite|wieczor\p{L}*)(?!\p{L})/u, 17 * 60, 22 * 60],
  [/(?<!\p{L})(?:in the afternoons?|nachmittags|am nachmittag|l'apres-midi|dans l'apres-midi|por la tarde|nel pomeriggio|di pomeriggio|'s middags|in de middag|a tarde|da parte da tarde|po poludniu|popoludni\p{L}*)(?!\p{L})/u, 12 * 60, 18 * 60],
  [/(?<!\p{L})(?:in the mornings?|mornings only|vormittags|am vormittag|morgens|le matin|dans la matinee|en matinee|por la manana|la mattina|di mattina|in mattinata|'s ochtends|in de ochtend|de manha|da parte da manha|rano|przed poludniem)(?!\p{L})/u, 8 * 60, 12 * 60],
]

/** A day or a date stands in the sentence: then it is about this one time. */
const OF_A_DAY = /(?<!\p{L})(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tonight|tomorrow|next week|this week|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag|heute|morgen|ubermorgen|nachste woche|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|aujourd'hui|demain|lunes|martes|miercoles|jueves|viernes|sabado|domingo|hoy|manana|lunedi|martedi|mercoledi|giovedi|venerdi|sabato|domenica|oggi|domani|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|vandaag|segunda|terca|quarta|quinta|sexta|hoje|amanha|poniedzial\p{L}*|wtor\p{L}*|srod\p{L}*|czwart\p{L}*|piat\p{L}*|sobot\p{L}*|niedziel\p{L}*|dzis\p{L}*|jutro)(?!\p{L})|(?<!\d)\d{1,2}\.\d{1,2}\.|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}/u

function minutesOf([, hour, minute, sign, half]: readonly (string | undefined)[], behind: string | null): number | null {
  let [hours, minutes] = [Number(hour), Number(minute ?? 0)]
  if (hours > 24 || minutes > 59) return null
  const isLate = half ? half.startsWith('p') : null
  if (isLate === true && hours < 12) hours += 12
  else if (isLate === false && hours === 12) hours = 0
  // "after 5" and "between 9 and 5": nobody wants a call at five in the morning
  else if (isLate === null && hours >= 1 && hours < (sign === undefined && behind === null ? 7 : 6)) hours += 12
  return hours * 60 + minutes
}

const isOfADay = (words: string): boolean => OF_A_DAY.test(words.replace(/(?<!\p{L})por la manana(?!\p{L})/gu, '')) || [...words.matchAll(/(?<!\d)\d{1,2}\.?(?:st|nd|rd|th)? (?:de |of )?(?=\p{L}{3})/gu)].some(({ 0: day, index }) => startsWithMonth(words.slice(index + day.length)))
/** Where one thought of a sentence ends and the next one begins. */
export const THOUGHTS = /[,;()]\s?|[:.!?]\s|\s[–—-]+\s| (?:but|sondern|aber|mais|pero|sino|ma|maar|mas|ale) /u
/**
 * When somebody can be called, by what a sentence says. Null: it says no hour. The hour belongs to the thought in which it stands: "do not call me, I am at work
 * until 5" says none, "call me, but only after 5" does.
 */
export function hoursIn(said: string, language: Pick<Wishes, 'from' | 'until' | 'between' | 'neg' | 'reached' | 'asks'>): Hours | null {
  const words = NOON.reduce((text, [noon, hour]) => text.replace(noon, hour), said)
  if (!language.reached.test(words) || !language.asks.test(words) || isOfADay(words)) return null
  const begins = new RegExp(`^(?:\\p{L}+ ){0,2}(?:${language.from}|${language.until}|${language.between[0]}) ?\\d`, 'u')
  const thoughts = words.split(THOUGHTS)
  // "in the afternoon, from 2 pm": the hour says more
  for (const thought of thoughts) {
    const hours = language.reached.test(thought) || begins.test(thought.trim()) ? clockIn(thought, language) : null
    if (hours) return hours
  }
  for (const thought of thoughts) {
    const part = language.reached.test(thought) ? PARTS.find(([words]) => words.test(thought)) : undefined
    if (part) return { from: part[1], until: part[2], isNot: language.neg.test(thought) }
  }
  return null
}
function clockIn(words: string, { from, until, between, neg }: Pick<Wishes, 'from' | 'until' | 'between' | 'neg'>): Hours | null {
  const find = (pattern: string): RegExpExecArray | null => new RegExp(`(?<![\\p{L}\\p{N}])${pattern}`, 'u').exec(words)
  const both = find(`${between[0]} ?${HOUR} ?${between[1]} ?${HOUR}`)
  if (both) {
    const end = minutesOf([undefined, ...both.slice(5, 9)], null)
    // "between 1 and 3 pm"
    const begin = minutesOf([undefined, ...both.slice(1, 4), both[4] ?? (both[8] !== undefined && Number(both[1]) < Number(both[5]) ? both[8] : undefined)], null)
    if (begin === null || end === null || begin >= end) return null
    return { from: begin, until: end, isNot: neg.test(words.replace(both[0], ' ')) }
  }
  const late = find(`${from} ?${HOUR}`)
  const early = find(`${until} ?${HOUR}`)
  // in German and in Dutch it stands behind the hour
  const isNo = (match: RegExpExecArray): boolean => neg.test(words.replace(match[0], ' '))
  const [begins, ends] = [late ? minutesOf(late, null) : null, early ? minutesOf(early, null) : null]
  // "not before 10": what stands in front turns it around
  let [open, close] = [0, DAY]
  let isFound = false
  if (late && begins !== null) {
    isFound = true
    if (isNo(late) && !/^(?:no|nicht|pas|niet|non|nao|nie)\b/u.test(late[0])) close = Math.min(close, begins)
    else open = Math.max(open, begins)
  }
  if (early && ends !== null && !(late && early.index >= late.index && early.index < late.index + late[0].length)) {
    isFound = true
    if (isNo(early) && !/^(?:no|nicht|pas|niet|non|nao|nie)\b/u.test(early[0])) open = Math.max(open, ends)
    else close = Math.min(close, ends)
  }
  return isFound && open < close ? { from: open, until: close, isNot: false } : null
}
/** "Please do not answer by email", but not "I cannot talk at work, please answer by email". */
export const isNegated = (words: string, at: number, neg: RegExp): boolean => neg.test(words.slice(0, at).split(/[,;:–—]| (?:but|sondern|aber|mais|pero|sino|ma|maar|mas|ale) /u).at(-1)!)

/** `minute`: of the day, at the place of the telephone. */
export const isInHours = ({ from, until, isNot }: Hours, minute: number): boolean => (from < until ? minute >= from && minute < until : minute >= from || minute < until) !== isNot
