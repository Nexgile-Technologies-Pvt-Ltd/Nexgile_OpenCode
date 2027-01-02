/**
 * "Please call me at 3 pm" becomes `2027-01-08T15:00:00Z`, and the call is at four: the `Z` is the clock of Greenwich, and the letter goes by the one of
 * Berlin. The digits are right, so nobody sees it. This reads the times of day of a text with the clock that stands beside them, and finds the moments
 * of an input that have the digits of a text and the zone of somebody else.
 */
import { ZONES_BY_ABBREVIATION, zonesOfPlace } from './time-zones.ts'
import type { ReadTwoWays } from './two-ways.ts'

export interface ClockTime {
  /** As it stands in the text, with the clock beside it. */
  text: string
  start: number
  end: number
  /** As `15:00`. Two when nobody says which half of the day is meant: "at three". */
  at: string[]
  /** By which clocks it can go: names such as `America/New_York`, and distances such as `-05:00`. Empty: the text says "my time" and not where that is. Null: it says nothing. */
  zones: readonly string[] | null
}

const two = (value: number): string => String(value).padStart(2, '0')

// ── times in digits ─────────────────────────────────────────────────────────

const HALF = '[ap]\\.\\s?m\\.?|[ap]m'
/** Behind a number without minutes they make a time of it. "15 h" can be a stretch of time too, so it needs a word such as "à" in front. */
const SAYS_TIME = `${HALF}|uhr|o['’]?clock|uur`
const SAYS_HOURS = 'hours?|hrs?|h|heures|horas|hs|ore|godz\\.?'
/** "1500 hrs" */
const FOUR_DIGITS = /(?<![\d:.,/+−])([01]\d|2[0-3])([0-5]\d)\s?(?:hrs?|hours|h|uhr)(?![\p{L}\d])/giu
const DIGITS = new RegExp(`(?<![\\d:.,+−]|\\d/)(\\d{1,2})(?:(:|\\.|\\s?h\\s?)([0-5]\\d))?(:[0-5]\\d)?(?:\\s?(${SAYS_TIME}|${SAYS_HOURS})(?![\\p{L}\\d]))?(?![\\d%]|[:.,/]\\d)`, 'giu')
const BETWEEN = '(?:-|–|—|to|until|till|and|or|bis|und|oder|à|et|ou|a|y|o|e|alle|tot|en|of|às|i|do|lub)'
const BETWEEN_TWO = new RegExp(`^\\s?${BETWEEN}\\s?$`, 'iu')
/** "3-4 pm", "von 15 bis 16 Uhr": the first one goes by what stands behind the second one. */
const FIRST_OF_TWO = new RegExp(`^\\s?${BETWEEN}\\s?(?:um |las |les |le |às |as )?\\d{1,2}(?:[:.h][0-5]\\d)?\\s?(${SAYS_TIME}|${SAYS_HOURS})(?![\\p{L}\\d])`, 'iu')
const AT = /(?<!\p{L})(?:at|by|before|after|from|until|till|between|around|about|um|gegen|ab|bis|vor|nach|von|zwischen|à|vers|dès|avant|après|entre|a las?|sobre las?|desde las?|antes de las?|alle|dalle|verso le|entro le|le|om|rond|vanaf|voor|na|tussen|às|as|pelas|das|até|o|od|po|przed|około|kl\.?)\s$/iu
/** Says which half of the day is meant. "At night" and "de la noche" do not: eleven is before midnight, and two behind it. */
const IN_ONE_HALF = new RegExp(`^,? (?:(${[
  'in the (?:afternoon|evening)', 'nachmittags', 'am nachmittag', 'abends', 'am abend', 'de l[’\']après-midi', 'du soir', 'de la tarde', 'del pomeriggio', 'di sera', '[’\']s (?:middags|avonds)', 'da tarde', 'po południu', 'wieczorem',
].join('|')})|${[
  'in the morning', 'morgens', 'vormittags', 'früh', 'am (?:morgen|vormittag)', 'du matin', 'de la mañana', 'del mattino', 'di mattina', '[’\']s (?:ochtends|morgens)', 'da manhã', 'rano',
].join('|')})(?!\\p{L})`, 'iu')

// ── times in words ──────────────────────────────────────────────────────────

/** From one to twelve. */
const HOURS: Readonly<Record<string, readonly string[]>> = {
  en: 'one two three four five six seven eight nine ten eleven twelve'.split(' '),
  de: 'eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf'.split(' '),
  fr: 'une deux trois quatre cinq six sept huit neuf dix onze douze'.split(' '),
  es: 'una dos tres cuatro cinco seis siete ocho nueve diez once doce'.split(' '),
  it: 'una due tre quattro cinque sei sette otto nove dieci undici dodici'.split(' '),
  nl: 'één twee drie vier vijf zes zeven acht negen tien elf twaalf'.split(' '),
  pt: 'uma duas três quatro cinco seis sete oito nove dez onze doze'.split(' '),
  pl: 'pierwszej drugiej trzeciej czwartej piątej szóstej siódmej ósmej dziewiątej dziesiątej jedenastej dwunastej'.split(' '),
}
/** In minutes from the full hour that is named. "halb drei" and "half drie" are before three, and "half three" behind it. */
const BEFORE_IT: Readonly<Record<string, ReadonlyArray<readonly [pattern: string, minutes: number]>>> = {
  en: [['half past ', 30], ['half ', 30], ['(?:a )?quarter past ', 15], ['(?:a )?quarter to ', -15], ['twenty past ', 20], ['twenty to ', -20], ['ten past ', 10], ['ten to ', -10]],
  de: [['halb ', -30], ['viertel nach ', 15], ['viertel vor ', -15], ['dreiviertel ', -15], ['zwanzig nach ', 20], ['zwanzig vor ', -20], ['zehn nach ', 10], ['zehn vor ', -10]],
  nl: [['half ', -30], ['kwart over ', 15], ['kwart voor ', -15]],
  pl: [['wpół do ', -30], ['kwadrans po ', 15], ['za kwadrans ', -15]],
}
const BEHIND_IT: Readonly<Record<string, ReadonlyArray<readonly [pattern: string, minutes: number]>>> = {
  fr: [[' heures? et demie', 30], [' heures? et quart', 15], [' heures? moins le quart', -15]],
  es: [[' y media', 30], [' y cuarto', 15], [' menos cuarto', -15]],
  it: [[' e mezz[ao]', 30], [' e un quarto', 15], [' meno un quarto', -15]],
  pt: [[' e meia', 30], [' e um quarto', 15], [' menos um quarto', -15]],
}
/** What makes a number the full hour. Without minutes around it, a word alone is only a number. */
const AT_HOUR: Readonly<Record<string, readonly [before: string, behind: string]>> = {
  en: ['(?:at|by|before|after|until|till|around|about) ', ` (?:o['’]?clock|${HALF})`], de: ['(?:um|gegen|ab|bis|vor|nach) ', ' uhr'], fr: ['(?!)', ' heures?(?! et | moins )'], es: ['a las? ', '(?!)'],
  it: ['(?:alle|all[’\'])\\s?', '(?!)'], nl: ['om ', ' uur'], pt: ['às? ', ' horas?'], pl: ['(?:o|po|przed|około) ', '(?!)'],
}
const NOON = /(?<![\p{L}-])(?:(?:at |by |before |until )?(?:noon|midday)|mittags|midi|mediod[ií]a|mezzogiorno|meio-dia|w południe)(?!\p{L})/giu
const MIDNIGHT = /(?<!\p{L})(?:midnight|mitternacht|minuit|medianoche|mezzanotte|middernacht|meia-noite|o północy)(?!\p{L})/giu

/** The minutes of a day that words say, in every language. */
const WORDS = Object.entries(HOURS).map(([language, names]) => {
  const hour = `(${names.join('|')}|1[0-2]|[1-9])(?![\\p{L}\\d:])`
  const [before, behind] = AT_HOUR[language]!
  const word = `(${names.join('|')})(?!\\p{L})`
  const patterns: Array<readonly [RegExp, number]> = [
    ...(BEFORE_IT[language] ?? []).map(([pattern, minutes]) => [new RegExp(`(?<!\\p{L})${pattern}${hour}`, 'giu'), minutes] as const),
    ...(BEHIND_IT[language] ?? []).map(([pattern, minutes]) => [new RegExp(`(?<![\\p{L}\\d])${hour}${pattern}(?!\\p{L})`, 'giu'), minutes] as const),
    [new RegExp(`(?<!\\p{L})${word}(?:${behind})(?!\\p{L})`, 'giu'), 0],
  ]
  if (language === 'de') patterns.push([/(?<!\p{L})ein uhr(?!\p{L})/giu, 60])
  return { names, patterns, alone: new RegExp(`(?<!\\p{L})(?:${before})${word}(?! (?:of our|of the|of my|of your|of its|von))`, 'giu') }
})
const ANY = new RegExp(`\\d|(?<!\\p{L})(?:${Object.values(HOURS).flat().join('|')}|ein uhr|noon|midday|midnight|mittags|mitternacht|midi|minuit|mediod[ií]a|medianoche|mezzogiorno|mezzanotte|middernacht|meio-dia|meia-noite|południe|północy)(?!\\p{L})`, 'iu')

const isLate = (time: string): boolean => time >= '12:00'
/** Both halves of the day, where twelve hours are counted: "at three" is rarely in the night, and the text does not say it. */
const inBothHalves = (minutes: number): string[] => {
  const time = (at: number): string => `${two(Math.floor(at / 60) % 24)}:${two(at % 60)}`
  const first = ((minutes % 720) + 720) % 720
  return [time(first + 720), time(first)]
}

// ── whose clock it is ───────────────────────────────────────────────────────

const DISTANCE = /^(UTC|GMT)?\s?([+−-])(\d{1,2})(?::?([0-5]\d))?(?!\d)/u
const ABBREVIATION = /^[A-Z]{1,5}(?![\p{L}\d])/u
/** Whoever reads "my time" has to know where its writer is. "Local time" can be the one of the reader too, and says nothing. */
const OF_WRITER = /^(?:(?:my|our) (?:local )?time|(?:bei|für) (?:mir|uns)|(?:nach )?(?:meiner|unserer) (?:orts)?zeit|(?:mon|notre) heure|(?:mi|nuestra) hora|(?:mia|nostra) ora|(?:mijn|onze) tijd|(?:minha|nossa) hora|(?:mojego|naszego) czasu)(?!\p{L})/iu
const SAYS_PLACE = [
  /^(?:in )?(\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2}?)(?:er)? (?:(?:standard |daylight |summer )?time|(?:orts|sommer|winter)?zeit|tijd)(?!\p{L})/iu,
  /^(?:heure|hora|ora|czasu) (?:d[’']|de |del |di |da |do )?(\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2})/iu,
  /^in (\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2})/u,
  /^(\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2})(?=\))/u,
]

/** What stands directly behind a time, or is said of all times of the text. Null: nothing. `isWhole`: a day stands before the time, as in `2027-01-08T15:00-05:00`. */
function zonesAt(text: string, isWhole = false): { zones: readonly string[]; length: number } | null {
  const [before] = /^\s?[,(]?\s?/u.exec(text)!
  const open = before.length
  const upTo = (length: number): number => open + length + (before.includes('(') && text[open + length] === ')' ? 1 : 0)
  const rest = text.slice(open, open + 60)
  const distance = DISTANCE.exec(rest)
  // "10:00-12:00" is two hours long, and "3 pm -5" says nothing
  if (distance && Number(distance[3]) <= 14 && (distance[1] !== undefined || ((open === 0 || before.includes('(')) && distance[4] !== undefined && (isWhole || open > 0 || distance[2] === '+'))))
    return { zones: [`${distance[2] === '+' ? '+' : '-'}${two(Number(distance[3]))}:${distance[4] ?? '00'}`], length: upTo(distance[0].length) }
  const [letters = ''] = ABBREVIATION.exec(rest) ?? []
  const known = ZONES_BY_ABBREVIATION.get(letters)
  if (known && (letters !== 'Z' || open === 0)) return { zones: known, length: upTo(letters.length) }
  const mine = OF_WRITER.exec(rest)
  if (mine) return { zones: [], length: upTo(mine[0].length) }
  for (const pattern of SAYS_PLACE) {
    const [whole, place] = pattern.exec(rest) ?? []
    // "in New York Mr Smith": the name of the place is the beginning of what stands there
    for (let words = place?.split(' ') ?? []; words.length > 0; words = words.slice(0, -1)) {
      const zones = zonesOfPlace(words.join(' '))
      if (zones) return { zones, length: upTo(words.join(' ') === place ? whole!.length : whole!.indexOf(place!) + words.join(' ').length) }
    }
  }
  return null
}
/** "All times are in EST." */
const ALL_TIMES = /(?<!\p{L})(?:all )?(?:times|zeiten|uhrzeiten|zeitangaben|heures|horas|orari|tijden)(?: (?:are|sind|sont|son|sono|zijn))?(?: (?:given|angegeben))?:? (?:in |en |nach )?(?=[\p{Lu}])/giu

/** The times of day of a text, in the languages that people write most. */
export function clockTimesIn(text: string): ClockTime[] {
  if (!ANY.test(text)) return []
  const found: ClockTime[] = []
  const isRead = new Uint8Array(text.length)
  const take = (start: number, upTo: number, times: string[]): void => {
    const half = times.length > 1 ? IN_ONE_HALF.exec(text.slice(upTo, upTo + 24)) : null
    const end = upTo + (half?.[0].length ?? 0)
    const at = half ? times.filter((time) => isLate(time) === (half[1] !== undefined)) : times
    if (isRead.subarray(start, end).includes(1)) return
    const beside = zonesAt(text.slice(end, end + 70), /\d{4}-\d{2}-\d{2}[T ]$/iu.test(text.slice(Math.max(0, start - 11), start)))
    const whole = end + (beside?.length ?? 0)
    isRead.fill(1, start, whole)
    found.push({ text: text.slice(start, whole).replace(/\s+/gu, ' ').trim(), start, end: whole, at, zones: beside?.zones ?? null })
  }
  for (const { names, patterns, alone } of WORDS) {
    const hourOf = (said = ''): number => names.indexOf(said.toLowerCase()) + 1 || Number(said)
    for (const [pattern, minutes] of patterns)
      for (const { 0: written, 1: hour, index } of text.matchAll(pattern)) {
        const at = inBothHalves(hourOf(hour) * 60 + minutes)
        const half = /[ap]\.?\s?m\.?$/iu.exec(written)?.[0]
        // "half 4" is half past four, and in Dutch half an hour before it
        if (/^half \d/iu.test(written)) at.push(...inBothHalves(hourOf(hour) * 60 - 30))
        take(index, index + written.length, half ? at.filter((time) => isLate(time) === /^p/iu.test(half)) : at)
      }
    for (const { 0: written, 1: hour, index } of text.matchAll(alone)) {
      const end = index + written.length
      if (!isCounted(text.slice(end, end + 50))) take(index, end, inBothHalves(hourOf(hour) * 60))
    }
  }
  for (const { 0: written, index } of text.matchAll(NOON)) take(index, index + written.length, ['12:00'])
  for (const { 0: written, index } of text.matchAll(MIDNIGHT)) take(index, index + written.length, ['00:00'])
  for (const { 0: written, 1: hour, 2: minute, index } of text.matchAll(FOUR_DIGITS)) take(index, index + written.length, [`${hour}:${minute}`])
  let last = -1
  for (const { 0: written, 1: hour, 2: sign, 3: minute, 4: seconds, 5: behind, index } of text.matchAll(DIGITS)) {
    const end = index + written.length
    const said = behind ?? FIRST_OF_TWO.exec(text.slice(end, end + 24))?.[1]
    if (minute === undefined || sign === '.') {
      const isHours = said !== undefined && new RegExp(`^(?:${SAYS_HOURS})$`, 'iu').test(said)
      // "between 15h and 16h": the second one stands where the first one does
      const stands = AT.test(text.slice(Math.max(0, index - 14), index)) || (last >= 0 && index - last < 10 && BETWEEN_TWO.test(text.slice(last, index))) || IN_ONE_HALF.test(text.slice(end, end + 24))
      // "at 3 Main Street", "from 3 pieces": another word behind it says of what there are so many
      if (said === undefined ? !stands || isCounted(text.slice(end, end + 50)) : isHours && !stands && minute === undefined && zonesAt(text.slice(end, end + 70)) === null) continue
    }
    last = end
    // no person writes seconds, and a program that writes them can mean any clock
    if (seconds !== undefined && zonesAt(text.slice(end, end + 70), true) === null) continue
    const at = Number(hour)
    const half = said === undefined ? undefined : /^[ap]\.?m/iu.exec(said)?.[0]
    if (half !== undefined && at >= 1 && at <= 12) {
      const isAfternoon = /^p/iu.test(half)
      const time = (late: boolean): string => `${two((at % 12) + (late ? 12 : 0))}:${minute ?? '00'}`
      // "11-1 pm" begins before noon
      take(index, end, behind === undefined ? [time(isAfternoon), time(!isAfternoon)] : [time(isAfternoon)])
    } else if (at < 24 || (at === 24 && Number(minute ?? 0) === 0)) take(index, end, at >= 1 && at < 12 && !hour!.startsWith('0') ? inBothHalves(at * 60 + Number(minute ?? 0)) : [`${two(at % 24)}:${minute ?? '00'}`])
  }
  found.sort((a, b) => a.start - b.start)
  // "3-4 pm EST": what stands behind the second one holds for both
  for (let at = found.length - 2; at >= 0; at--) {
    const [one, next] = [found[at]!, found[at + 1]!]
    if (one.zones === null && next.zones !== null && next.start - one.end < 10 && BETWEEN_TWO.test(text.slice(one.end, next.start))) one.zones = next.zones
  }
  const all = found.some(({ zones }) => zones === null) ? [...text.matchAll(ALL_TIMES)].map(({ 0: written, index }) => zonesAt(text.slice(index + written.length, index + written.length + 60))).find((one) => one !== null) : undefined
  return all ? found.map((one) => (one.zones === null ? { ...one, zones: all.zones } : one)) : found
}
const SECOND_OF_TWO = new RegExp(`^\\s?${BETWEEN}\\s?\\d{1,2}(?:[:.h][0-5]\\d)?(?!\\d)`, 'iu')
/** Behind "at 3" a day, a sign or the end can stand, and a small word. Of "from 3 to 5 people", what stands behind the 5 counts. */
function isCounted(behind: string): boolean {
  if (IN_ONE_HALF.test(behind)) return false
  const second = SECOND_OF_TWO.exec(behind)?.[0]
  return SAYS_OF_WHAT.test(second === undefined ? behind : behind.slice(second.length))
}
const SAYS_OF_WHAT = /^\s?[€$£¥°%×]|^[,.]\d|^\s?[-–]\s?\d|^\.\s?(?:\d|jan|feb|märz|april|mai|juni|juli|aug|sept|okt|nov|dez)|^\s(?!(?:on|in|this|tomorrow|today|tonight|sharp|and|or|if|please|for|when|at|am|heute|morgen|und|oder|bitte|an|demain|aujourd|et|ou|le|mañana|hoy|el|y|o|domani|oggi|e|amanhã|hoje|jutro|dziś|w|i|lub|op|vandaag|en|of|at night|nachts|de la noche|da noite)(?!\p{L}))\p{L}/iu

/** What a mail program writes above a mail says when that was sent, and nothing about what it asks for. */
const HEADS = [
  /^.{0,40}?(?:sent|gesendet|envoyé|enviado|inviato|verzonden|wysłano)(?: am| on| le)?\s?:.*$/gimu,
  /^[> ]*(?:date|datum|fecha|data)\s?:.*\d:\d{2}:\d{2}.*$/gimu,
  /^[> ]*(?:on|am|le|el|il|op|em|w dniu) .{5,160}\s(?:wrote|schrieb|a écrit|escribió|ha scritto|schreef|escreveu|napisał)(?:\(a\)|a)?.{0,80}:\s*$/gimu,
]
const withoutHeads = (text: string): string => HEADS.reduce((left, head) => left.replace(head, ''), text)

// ── moments ─────────────────────────────────────────────────────────────────

const MOMENT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/iu
const MINUTE_MS = 60_000
const distanceOf = (zone: string): number => (/^z$/iu.test(zone) ? 0 : (zone.startsWith('-') ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2))))

const clocks = new Map<string, Intl.DateTimeFormat>()
/** What the clock of a place says, as if it were the one of Greenwich. */
function shownAt(at: number, place: string): number {
  let clock = clocks.get(place)
  if (!clock) clocks.set(place, (clock = new Intl.DateTimeFormat('en-CA', { timeZone: place, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })))
  const part = Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, value]))
  return Date.parse(`${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:00Z`)
}
const isDistance = (zone: string): boolean => /^[+-]/u.test(zone)
const minutesAhead = (at: number, zone: string): number => (isDistance(zone) ? distanceOf(zone) : Math.round((shownAt(at, zone) - Math.floor(at / MINUTE_MS) * MINUTE_MS) / MINUTE_MS))

/** When the clock of a place shows this. An hour that it leaves out in spring is the one behind it. */
export function momentAt(day: string, time: string, zone: string): number {
  const shown = Date.parse(`${day}T${time}:00Z`)
  const first = shown - minutesAhead(shown, zone) * MINUTE_MS
  return shown - minutesAhead(first, zone) * MINUTE_MS
}
/** As `2027-01-08T15:00:00+01:00`, by the clock of a place. */
export function momentBy(at: number, zone: string): string {
  const ahead = minutesAhead(at, zone)
  const size = Math.abs(ahead)
  return `${new Date(at + ahead * MINUTE_MS).toISOString().slice(0, 19)}${ahead < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`
}

export interface TakenMoment {
  path: string
  /** As it stands in the input, with its zone. */
  value: string
}

/** Each place that goes by this zone has winter and summer: +01:00 in July is the mistake of somebody in Berlin, and -05:00 there none. */
function isOfAnotherSeason(ahead: number, year: string, timeZone: string): boolean {
  return ['01', '07'].some((month) => minutesAhead(Date.parse(`${year}-${month}-15T12:00:00Z`), timeZone) === ahead)
}

/**
 * Those of `moments` that say the digits of a text by the clock of somebody else. `other` is what the text means, and both are in the zone `timeZone`, by
 * which everybody reads a time that names no other one. Where the text says "my time" and nobody knows where that is, `other` is the same as `took`.
 *
 * `known`: moments that a system or a person has said in full. Whoever takes one of them has not read it out of a text.
 */
export function takenByAnotherClock(moments: readonly TakenMoment[], texts: readonly string[], timeZone: string, known: ReadonlySet<number> = new Set()): ReadTwoWays[] {
  const taken = moments.flatMap(({ path, value }) => {
    const [, day, time, zone] = MOMENT.exec(value) ?? []
    const at = Date.parse(value)
    return day === undefined || Number.isNaN(at) || known.has(at) ? [] : [{ path, value, at, day, time: time!, ahead: distanceOf(zone!) }]
  })
  if (taken.length === 0) return []
  const times = texts.flatMap((text) => clockTimesIn(withoutHeads(text)))
  if (times.length === 0) return []
  const here = taken.map((one) => {
    const shown = momentBy(one.at, timeZone)
    return { ...one, shownDay: shown.slice(0, 10), shownTime: shown.slice(11, 16) }
  })
  const plain = times.filter(({ zones }) => zones === null)
  const saysOf = (time: string): ClockTime | undefined => plain.find(({ at }) => at.includes(time))
  const isMeant = (one: (typeof here)[number]): boolean =>
    times.some(({ at, zones }) => (zones ?? [timeZone]).some((zone) => at.includes(momentBy(one.at, zone).slice(11, 16))))
  // "3-4 pm" as 15:00Z to 16:00Z: the start is at four by the clock of Berlin, which the text says too, and the end is at five
  const suspects = here.filter((one) => one.ahead !== minutesAhead(one.at, timeZone) && (one.ahead === 0 || isOfAnotherSeason(one.ahead, one.day.slice(0, 4), timeZone)) && saysOf(one.time) !== undefined)
  const isMoved = suspects.length > here.filter(isMeant).length
  return here.flatMap((one): ReadTwoWays[] => {
    const found = { path: one.path, kind: 'moment' as const, took: momentBy(one.at, timeZone), tells: 'text' as const, timeZone }
    const plainly = suspects.includes(one) ? saysOf(one.time)! : null
    if (plainly && (isMoved || !isMeant(one))) return [{ ...found, written: plainly.text, other: momentBy(momentAt(one.day, one.time, timeZone), timeZone) }]
    if (isMeant(one)) return []
    // the text says by which clock it goes, and the digits were taken over without it
    for (const { text, at, zones } of times) {
      if (zones === null) continue
      const [day, time] = at.includes(one.time) ? [one.day, one.time] : at.includes(one.shownTime) ? [one.shownDay, one.shownTime] : []
      if (day === undefined) continue
      return [{ ...found, written: text, other: zones.length === 0 ? found.took : momentBy(momentAt(day, time!, zones[0]!), timeZone) }]
    }
    return []
  })
}
