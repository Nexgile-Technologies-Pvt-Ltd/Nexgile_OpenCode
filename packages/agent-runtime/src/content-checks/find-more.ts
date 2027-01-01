/**
 * Personal data with a form that is looked for only where an area asks for it: the numbers of `numbers.ts`, dates of birth, addresses of
 * computers, and places on the map. An area that asks for none of them pays nothing.
 */

import type { ContentShape } from '../contracts/index.ts'
import { type Beside, besideIn, wordsInField } from './beside.ts'
import { IN_HOSPITAL } from './cells.ts'
import { dayExists, documentCheckDigit, ipv4Parts } from './check-digits.ts'
import { DAY_PATTERNS, findAges, findDates, findTimes, saysDay } from './days/find-days.ts'
import { findLinks, LINK_PATTERNS, personIn } from './find-links.ts'
import { NUMBER_SHAPES } from './numbers.ts'
import { PHONE_FIELD } from './phone-words.ts'
import { inUuid } from './uuid.ts'
import { eachMatch, isLong, type Rest } from '@nexgile/agent-spec/orders'

type Found = (kind: ContentShape, start: number, end: number, value: string) => void

const compactOf = (value: string) => value.replace(/[\s./-]/g, '').toUpperCase()

/** `words`: the text with the names of its fields in words. */
function* findNumbers(text: string, words: string, kinds: ReadonlySet<ContentShape>, beside: Beside, out: Found): Generator<void, void> {
  /** Many shapes share their words, so a text is asked once for them. */
  const said = new Map<string, boolean>()
  const isSaid = (says: RegExp): boolean => {
    let is = said.get(says.source)
    if (is === undefined) said.set(says.source, (is = words.search(says) !== -1))
    return is
  }
  for (const { kind, pattern, valid, weak, words: says } of NUMBER_SHAPES) {
    // a weak shape is looked for only when its word stands in the text at all
    if (!kinds.has(kind) || (weak && !isSaid(says))) continue
    const rest = eachMatch(text, pattern, (match) => {
      const compact = compactOf(match[0])
      if ((valid && !valid(compact)) || (weak && !beside.says(match.index, says)) || inUuid(text, match.index, match.index + match[0].length)) return
      out(kind, match.index, match.index + match[0].length, match[0])
    })
    if (rest) yield* rest
    if (isLong(text)) yield
  }
}

// ── the lines at the foot of a passport ─────────────────────────────────────

/** Two lines of 44 or 36, or three of 30, of capital letters, digits and `<`. */
const MACHINE_READABLE = /(?<![A-Z0-9<])(?:[PVACI][A-Z0-9<]{29}\s{1,4}[A-Z0-9<]{30}\s{1,4}[A-Z<]{30}|[PVACI][A-Z0-9<]{43}\s{1,4}[A-Z0-9<]{44}|[PVACI][A-Z0-9<]{35}\s{1,4}[A-Z0-9<]{36})(?![A-Z0-9<])/g

const findMachineReadable = (text: string, out: Found): Rest =>
  eachMatch(text, MACHINE_READABLE, (match) => {
    const lines = match[0].split(/\s+/)
    // the date of birth and the day on which it ends have check digits of their own
    const [birth, end] = lines.length === 3 ? [lines[1]!.slice(0, 7), lines[1]!.slice(8, 15)] : [lines[1]!.slice(13, 20), lines[1]!.slice(21, 28)]
    const holds = (field: string) => /^[\d<]{6}\d$/.test(field) && documentCheckDigit(field.slice(0, 6)) === Number(field[6])
    if (holds(birth) && holds(end)) out('passport', match.index, match.index + match[0].length, match[0])
  })

// ── dates of birth ──────────────────────────────────────────────────────────

const MONTH = String.raw`(?:jan(?:uary|uar|vier)?|j[äa]nner|feb(?:ruary|ruar)?|f[ée]vrier|f[ée]vr|mar(?:ch|s|zo|zec|ca)?|m[äa]rz|maart|mrt|apr(?:il|ile)?|avr(?:il)?|may|mai|mei|mayo|maggio|maja|june?|juni|juin|junio|giugno|czerwca|july?|juli|juillet|julio|luglio|lipca|aug(?:ust|ustus)?|ao[ûu]t|agosto|ago|sierpnia|sep(?:t(?:ember|embre|iembre)?)?|settembre|setiembre|wrze[śs]nia|o[ck]t(?:ober|obre|ubre)?|ottobre|pa[źz]dziernika|nov(?:ember|embre|iembre)?|listopada|de[cz](?:ember|embre)?|diciembre|dicembre|d[ée]cembre|grudnia|enero|ene|gennaio|gen|stycznia|febrero|febbraio|lutego|abril|abr|aprile|kwietnia)\.?`
const DATE = String.raw`(?:(?:18|19|20)\d{2}(?:-\d{1,2}-|/\d{1,2}/|\.\d{1,2}\.)\d{1,2}|(?:19|20)\d{2} ?年 ?\d{1,2} ?月 ?\d{1,2} ?[日号號]|\d{1,2} ?[./-] ?\d{1,2} ?[./-] ?(?:(?:18|19|20)\d{2}|\d{2})(?!\p{N})|\d{1,2}(?:\.|st|nd|rd|th|er|º)?[ -](?:of |de |di )?${MONTH},?(?:[ -]de[l]?)?[ -](?:18|19|20)\d{2}|${MONTH} \d{1,2}(?:st|nd|rd|th)?,? (?:18|19|20)\d{2})`
const BORN = String.raw`date[ _-]?of[ _-]?birth|birth[ _-]?da(?:te|y)|d\.?o\.?b\.?|born(?: on)?|geboren(?: am| op)?|geb\.?(?: am)?|geburtsdat(?:um|\.)?|geburtstag|geb[ ._-]{0,2}dat(?:um|\.)?|geboortedatum|date[ _]de[ _]naissance|naissance|n[ée]e?(?:\(e\))?(?: le)?|nacid[oa](?:\/a)?(?: el)?|nac(?:i[óo]|[íi])(?: el)?|fecha[ _]de[ _]nacimiento|f\. ?nac\.?|nat[oa](?: il)?|data[ _]di[ _]nascita|data[ _]urodzenia|urodzon[ya](?: dnia)?|ur\.`
/** `1980-05-04T00:00:00Z` is a day, too. */
const DATE_END = String.raw`(?:(?=T\d{2}:?\d{2})|(?![\p{LC}\p{N}]))`
/** Only right behind the word: `19800504`, `04-May-80`, `05/1980`, `vierten Mai 1980`, and as programs count: `/Date(326246400000)/`, `326246400`. */
const SHORT_DATE = String.raw`(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:19|20)\d{2}|\d{1,2}(?:\.|st|nd|rd|th)?[ -]${MONTH},?[ -]['’]?\d{2}|(?:0?[1-9]|1[0-2])[./](?:19|20)\d{2}|\p{L}{2,20}(?:te|ten|st|nd|rd|th) (?:of )?${MONTH},? (?:18|19|20)\d{2}|/Date\(-?\d{1,14}(?:[+-]\d{4})?\)/|(?<=(?:birth|dob|geburts)[^\n]{0,12}[:=>]\s?["']?)-?\d{9,13}`
/** `is the`, `ist der`, `wurde ich am Sonntag, dem`, `(TT.MM.JJJJ)`, and what somebody writes who corrects it: `is wrong. It should be`, `stimmt nicht, richtig ist der` */
const MEANWHILE = String.raw`(?:[ ,:.;]{1,2}(?:is|was|ist|war|lautet|est|était|es|è|on|am|im|the|der|den|dem|le|el|il|op|wurden?|bin|ich|er|sie|wir|he|she|i|nr\.?|it|as|c['’]est|wrong|incorrect|false|should|must|be|really|actually|right|correct|correctly|falsch|stimmt|nicht|richtig|richtige|eigentlich|muss|sein|fausse?|incorrecta?|(?:sun|mon|tues|wednes|thurs|fri|satur)day|(?:sonn|mon|diens|donners|frei|sams)tag|mittwoch|sonnabend|\([tmjday./ -]{4,14}\))(?!\p{L})){0,8}`
/** `in Kiel on`, `à Lyon le`, and the name before a marriage: `geb. Muster, ` */
const PLACE_OR_NAME = String.raw`[ ](?:in|a|à|en|te|w|zu) [\p{L} .-]{2,40}[ ](?:am|on|le|el|il|op|dnia) (?:the |dem )?|(?<=(?:geb\.|geborene[rn]?|n[ée]e)) \p{L}[\p{L}-]{1,40}, (?:am )?`
const BIRTH_DATE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?:${BORN}|birth(?=["']?\s?[:=])|bday(?:;[a-z=-]{1,20}){0,2})(?:["'’*_]{0,3}${MEANWHILE}["'’*_]{0,3}[\s:=,|(>-]{0,6}["'’*_]{0,3}\s?|${PLACE_OR_NAME})|\*\s?)(${DATE}|${SHORT_DATE})${DATE_END}`, 'giu')
/** In German the word stands behind the day: `Ich wurde am 4. Mai 1980 in Kiel geboren.` */
const BIRTH_DATE_BEFORE = new RegExp(String.raw`(?<![\p{LC}\p{N}./-])(${DATE})(?:,? (?:um [\p{N}:.]{1,5}(?: uhr)?|in [\p{L} .-]{2,40}|zu [\p{L} .-]{2,40})){0,2} geboren(?!\p{L})`, 'giu')
/** In Chinese the word may stand behind the date too: `1990年5月1日出生`. */
const BIRTH_DATE_CHINESE = new RegExp(String.raw`(?:(?:出生(?:日期|年月日?|于|於)?|生日|生[于於])[^\p{L}\p{N}\n]{0,6}(${DATE})(?![\p{LC}\p{N}])|(?<![\p{LC}\p{N}])(${DATE}) ?出生)`, 'giu')
/** `Priya Young (9 November 1972)`: in brackets behind two words of a name, and too old for the day of a letter or of an order. */
const IN_BRACKETS = new RegExp(String.raw`\((${DATE})\)`, 'giu')
const A_NAME = /\p{Lu}[\p{L}'’.-]{0,30}\s(?:\p{Ll}{1,4}\s){0,2}\p{Lu}[\p{L}'’-]{1,40}\s?$/u
const LAST_BIRTH_YEAR = 2015
/** Behind a date of birth: `not 25 December 1983`, `but it is 25 December 1982`. */
const OR_RATHER = new RegExp(String.raw`,? (?:(?:and |und )?not|but|instead of|rather than|(?:und )?nicht|sondern|statt|mais|et non|sino|y no)${MEANWHILE} (${DATE})${DATE_END}`, 'iuy')
const BORN_HEAD = new RegExp(String.raw`(?<![\p{L}])(?:${BORN})(?![\p{L}])`, 'giu')
/** `Date of birth of the applicant: 4 May 1980` and `name="dob" value="1980-05-04"`, and not `Born in the USA, sold on 4 May 1980` or `dob="…" sent="…"`. */
const BEFORE_BIRTH = /^[^,.;"=&]{0,40}[:=]\s*["'*]{0,3}$|^["']\s{1,3}value=["']$|^[\s"'*_:=(-]*$/u
const ANY_DATE = new RegExp(String.raw`(?<![\p{LC}\p{N}./-])${DATE}${DATE_END}`, 'giu')

/** `19800504` in a column of its own. */
const COMPACT_DATE = /(?<![\p{L}\p{N}./-])(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?![\p{L}\p{N}]|[./-]\d)/gu

/** A date that can be, with its day before or behind its month. */
function isDate(value: string): boolean {
  // `19800504`, `05/1980` and `vierten Mai 1980` say with their pattern what they are
  if (/^\d{8}$|^-?\d{9,13}$|^\/Date|^\d{1,2}[./]\d{4}$|^\p{L}{4}/u.test(value)) return true
  const numbers = value.split(/\D+/).filter(Boolean).map(Number)
  if (/\p{L}{3}/u.test(value)) return numbers.some((n) => n >= 1 && n <= 31)
  if (numbers.length !== 3) return false
  const [a, b, c] = numbers as [number, number, number]
  return a > 31 ? dayExists(c, b) : dayExists(a, b) || dayExists(b, a)
}

function* findBirthDates(text: string, words: string, beside: Beside, out: Found): Generator<void, void> {
  const add = (start: number, value: string) => {
    if (isDate(value)) out('birth_date', start, start + value.length, value)
  }
  const [first, second, third, fourth] = [eachMatch(text, BIRTH_DATE, (m) => {
    add(m.index + m[0].length - m[1]!.length, m[1]!)
    OR_RATHER.lastIndex = m.index + m[0].length
    const other = OR_RATHER.exec(text)
    if (other) add(other.index + other[0].length - other[1]!.length, other[1]!)
  }), eachMatch(text, BIRTH_DATE_CHINESE, (m) => add(m.index + (m[1] ? m[0].length - m[1].length : 0), m[1] ?? m[2]!)), eachMatch(text, IN_BRACKETS, (m) => {
    if (Number(/\d{4}/.exec(m[1]!)?.[0] ?? Infinity) <= LAST_BIRTH_YEAR && A_NAME.test(text.slice(Math.max(0, m.index - 120), m.index))) add(m.index + 1, m[1]!)
  }), eachMatch(text, BIRTH_DATE_BEFORE, (m) => add(m.index, m[1]!))]
  yield* both(first, second, third, fourth)
  // under the head of a column, or behind a word a little further away
  if (words.search(BORN_HEAD) === -1 && !IN_HOSPITAL.test(text)) return
  const rest = eachMatch(text, ANY_DATE, (m) => {
    if (beside.says(m.index, BORN_HEAD, BEFORE_BIRTH) && !/\p{L}{3}[ .-]{0,1}$/u.test(text.slice(Math.max(0, m.index - 4), m.index))) add(m.index, m[0])
  })
  if (rest) yield* rest
  const compact = eachMatch(text, COMPACT_DATE, (m) => {
    if (beside.says(m.index, BORN_HEAD, /^[\s"'*_:=(-]*$/u)) add(m.index, m[0])
  })
  if (compact) yield* compact
}

// ── addresses of computers ──────────────────────────────────────────────────

const IPV4 = /(?<![\p{LC}\p{N}_.-])(?:\d{1,3}\.){3}\d{1,3}(?![\p{LC}\p{N}_]|[.-]\p{N})/gu
const IPV6 = /(?<![\p{LC}\p{N}_:.])(?:[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7}|::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})(?![\p{LC}\p{N}_:])/giu
const VERSION_WORD = /(?<![\p{L}])(?:v|versi[oó]n\w*|vers?\.?|releases?|build|firmware|assembly|section|chapter|kapitel|abschnitt|punkt|nummer|§|versie|wersja|版本号?|版號|章|节|節)[\s=:"'`(：（]*$/iu
/** The name of a field: `client_ip`. */
const IP_FIELD = /(?<![\p{L}])ip(?:v[46])?(?![\p{Ll}])/giu
const IP_WORD = /(?<![\p{L}])(?:ip(?:v4)?(?:-?(?:adresse|address|addr))?|address|adresse|direcci[óo]n|indirizzo|host|server|client|gateway|dns|from|von|de)[\s=:"'`([]*$/iu

const findIpAddresses = (text: string, out: Found): Rest => {
  const rest = eachMatch(text, IPV4, (m) => {
    const parts = ipv4Parts(m[0])
    // this computer itself, and what is no address of a computer
    if (!parts || parts[0] === 127 || parts[0] === 0 || m[0] === '255.255.255.255' || (parts[0] === 255 && parts[3] === 0)) return
    const line = text.slice(Math.max(0, m.index - 30), m.index)
    if (VERSION_WORD.test(line)) return
    // `1.2.3.4` is a version, `4.2.1.3` a section: an address of the internet has nearly always one part of 64 or more
    const isPrivate = parts[0] === 10 || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    if (Math.max(...parts) < 64 && !isPrivate && !IP_WORD.test(line)) return
    out('ip_address', m.index, m.index + m[0].length, m[0])
  })
  const second = eachMatch(text, IPV6, (m) => {
    if (isIpv6(m[0])) out('ip_address', m.index, m.index + m[0].length, m[0])
  })
  return rest || second ? both(rest, second) : null
}

function* both(...all: Rest[]): Generator<void, void> {
  for (const rest of all) if (rest) yield* rest
}

/** Not a time of the day (`12:30:45`), and not `::1`, which is the computer itself. */
function isIpv6(text: string): boolean {
  const halves = text.split('::')
  if (halves.length > 2) return false
  const groups = halves.flatMap((half) => (half === '' ? [] : half.split(':')))
  if (groups.some((group) => group === '') || (halves.length === 1 ? groups.length !== 8 : groups.length > 7 || groups.length < 2)) return false
  return !/^\d{1,2}(?::\d{2}){1,2}$/.test(text) && Number.parseInt(groups[0]!, 16) > 0xff
}

const MAC = /(?<![\p{LC}\p{N}_:.-])(?:[0-9a-f]{2}(?::[0-9a-f]{2}){5}|[0-9a-f]{2}(?:-[0-9a-f]{2}){5}|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})(?![\p{LC}\p{N}_]|[:.-][0-9a-f])/giu
const findMacAddresses = (text: string, out: Found): Rest =>
  eachMatch(text, MAC, (m) => {
    const digits = m[0].replace(/[:.-]/g, '').toLowerCase()
    // nobody's: all the same. `12-30-45-12-30-45` could be anything, an address nearly always has a letter
    if (/^(.)\1+$/.test(digits) || (!/[a-f]/.test(digits) && !m[0].includes(':'))) return
    out('mac_address', m.index, m.index + m[0].length, m[0])
  })

// ── places on the map ───────────────────────────────────────────────────────

const DEGREES = /(?<![\p{L}\p{N}.,+-])[+-]?\d{1,3}[.,]\d{3,10}°?\s?[NSns]?\s{0,2}(?:[,;/|]|\s)\s{0,2}[+-]?\d{1,3}[.,]\d{3,10}°?\s?[EWOewo]?(?![\p{L}\p{N}]|[.,]\p{N})/gu
const DEGREES_MINUTES = /(?<![\p{L}\p{N}.])\d{1,2}\s?°\s?\d{1,2}(?:[.,]\d{1,6})?\s?['’′](?:\s?\d{1,2}(?:[.,]\d{1,4})?\s?(?:["”″]|''))?\s?[NS]\s?[,;/]?\s{0,2}\d{1,3}\s?°\s?\d{1,2}(?:[.,]\d{1,6})?\s?['’′](?:\s?\d{1,2}(?:[.,]\d{1,4})?\s?(?:["”″]|''))?\s?[EWO](?!\p{L})/gu
const PLUS_CODE = /(?<![\p{L}\p{N}+])[2-9CFGHJMPQRVWX]{8}\+[2-9CFGHJMPQRVWX]{2,3}(?![\p{L}\p{N}+])/gu
const THREE_WORDS = /(?<![\p{L}\p{N}/:])\/\/\/\p{Ll}{2,20}\.\p{Ll}{2,20}\.\p{Ll}{2,20}(?![\p{L}.])/gu
const IN_LINK = /(?:geo:|[@=]|[?&](?:q|ll|query|center|destination|daddr)=(?:loc:)?)([+-]?\d{1,2}\.\d{2,10}(?:,|%2C)[+-]?\d{1,3}\.\d{2,10})(?!\d)/giu
const PLACE_WORDS = /(?<![\p{L}])(?:gps|koordinat\w*|coordinat\w*|coordonn[ée]\w*|coordenada\w*|standort|position|posici[óo]n|ubicaci[óo]n|location|lat(?:itude)?|breite\w*|geo|lage|współrzędne)(?![\p{Ll}])/giu
const ONE_DEGREE = /(?<![\p{L}\p{N}.,+-])[+-]?\d{1,3}[.,]\d{2,12}(?![\p{L}\p{N}]|[.,]\p{N})/gu
/** `long` is a word of its own, so it counts only right before a number, or alone in the head of a column. */
const ONE_WORDS = /(?<![\p{L}])(?:lat|latitude|latitud|lng|lon|long(?=["'.:=(\s]{0,4}(?:[+-]?\d|$))|longitude|longitud|l[äa]ngengrad|breitengrad|geogr\w*)(?![\p{Ll}])/giu

function* findPlaces(text: string, beside: Beside, out: Found): Generator<void, void> {
  const add = (match: RegExpMatchArray, start = match.index!, value = match[0]) => out('location', start, start + value.length, value)
  const inRange = (value: string) => {
    const [north, east] = [...value.matchAll(/[+-]?\d{1,3}[.,]\d+/g)].map((one) => Number(one[0].replace(',', '.')))
    return north !== undefined && east !== undefined && Math.abs(north) <= 90 && Math.abs(east) <= 180
  }
  yield* both(
    eachMatch(text, DEGREES, (m) => {
      const isSure = /[°]|[NSns]\s*[,;/|\s]/.test(m[0]) || [...m[0].matchAll(/[.,](\d+)/g)].every((one) => one[1]!.length >= 4)
      if (inRange(m[0]) && (isSure || beside.says(m.index, PLACE_WORDS))) add(m)
    }),
    eachMatch(text, DEGREES_MINUTES, (m) => add(m)),
    eachMatch(text, PLUS_CODE, (m) => add(m)),
    eachMatch(text, THREE_WORDS, (m) => add(m)),
    eachMatch(text, IN_LINK, (m) => add(m, m.index + m[0].length - m[1]!.length, m[1])),
  )
  if (text.search(ONE_WORDS) === -1) return
  yield* both(
    eachMatch(text, ONE_DEGREE, (m) => {
      if (Math.abs(Number(m[0].replace(',', '.'))) <= 180 && beside.says(m.index, ONE_WORDS)) add(m)
    }),
  )
}

// ── all of them ─────────────────────────────────────────────────────────────

/** The kinds of this file and of `numbers.ts`. */
export const MORE_SHAPES = ['tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'ip_address', 'mac_address', 'location', 'bank_code', 'birth_date', 'link', 'date', 'time', 'age', 'device_number'] as const satisfies readonly ContentShape[]

/** What each kind looks like. Where a word beside it has to say what it is, that is left out here. */
export const MORE_PATTERNS: ReadonlyArray<{ kind: ContentShape; pattern: RegExp }> = [
  ...NUMBER_SHAPES.map(({ kind, pattern }) => ({ kind, pattern })),
  { kind: 'passport', pattern: MACHINE_READABLE },
  ...[BIRTH_DATE, BIRTH_DATE_BEFORE, BIRTH_DATE_CHINESE, IN_BRACKETS, ANY_DATE].map((pattern) => ({ kind: 'birth_date' as const, pattern })),
  ...[IPV4, IPV6].map((pattern) => ({ kind: 'ip_address' as const, pattern })),
  { kind: 'mac_address', pattern: MAC },
  ...LINK_PATTERNS,
  ...DAY_PATTERNS,
  ...[DEGREES, DEGREES_MINUTES, PLUS_CODE, THREE_WORDS, IN_LINK, ONE_DEGREE].map((pattern) => ({ kind: 'location' as const, pattern })),
]

/** The words of the numbers. Many countries share theirs, and a large answer has a million names of fields: each word is asked for once. */
const WORDS_OF_NUMBERS = [...new Map(NUMBER_SHAPES.map((one) => [one.words.source, one.words])).values()]
/** Whether these words, such as the name of a field, say what a weak shape beside them is. */
export const besideWords = (words: string): boolean => [BORN_HEAD, PLACE_WORDS, ONE_WORDS, IP_FIELD, PHONE_FIELD, ...WORDS_OF_NUMBERS].some((one) => words.search(one) !== -1) || saysDay(words)

/** What a text holds of `kinds`. Two finds may lie over each other: the caller takes the surer one. */
export function* findMore(text: string, kinds: ReadonlySet<ContentShape>, out: Found, { onlyPersonInLinks = false }: { onlyPersonInLinks?: boolean } = {}): Generator<void, void> {
  // a link, `until May` and `in her forties` have no digit
  if (kinds.has('link')) yield* both(findLinks(text, onlyPersonInLinks ? (kind, start, _end, value) => {
    for (const part of personIn(value)) out(kind, start + part.start, start + part.end, value.slice(part.start, part.end))
  } : out))
  if (['date', 'time', 'age'].some((kind) => kinds.has(kind as ContentShape))) {
    const beside = besideIn(text)
    if (kinds.has('date')) yield* findDates(text, beside, out)
    if (kinds.has('time')) yield* both(findTimes(text, beside, out))
    if (kinds.has('age')) yield* findAges(text, beside, out)
  }
  if (!/\d/.test(text) && !text.includes('///') && !text.includes('::') && !(kinds.has('bank_code') && /[A-Z]{6}/.test(text))) return
  const beside = besideIn(text)
  const words = wordsInField(text)
  yield* findNumbers(text, words, kinds, beside, out)
  if (kinds.has('passport')) yield* both(findMachineReadable(text, out))
  if (kinds.has('birth_date')) yield* findBirthDates(text, words, beside, out)
  if (kinds.has('ip_address')) yield* both(findIpAddresses(text, out))
  if (kinds.has('mac_address')) yield* both(findMacAddresses(text, out))
  if (kinds.has('location')) yield* findPlaces(text, beside, out)
}
