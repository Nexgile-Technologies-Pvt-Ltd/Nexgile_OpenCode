/**
 * What a text holds that has a shape: card numbers, IBANs, US social security numbers, email addresses, phone numbers, keys
 * and tokens. No model and no other server takes part. Each kind is found by its shape, its check digits and, where the
 * shape is weak, a word that stands before it.
 *
 * Email addresses and phone numbers come from `packages/shared/src/personal-data/text.ts` (DSI-6), with three differences:
 * every address is found (a file finder leaves out `support@…` and `example.com`, an area that hides addresses wants them
 * all), cards and IBANs are found over a line break, and cards in four cells of a table row.
 *
 * Every pattern has bounded repeats and starts only where a word or number starts, so a long hostile text takes time in
 * proportion to its length (`__tests__/speed.test.ts`).
 */

import { findSecrets, findSecretsInSettings } from '@nexgile/agent-spec/secrets'
import { type ContentKind, type ContentShape, PLACE_MEANINGS, SHAPES_BY_CHOICE } from '../contracts/index.ts'
import { cardValid, IBAN_LENGTHS, ibanValid, socialSecurityNumberValid } from './check-digits.ts'
import { keyOfDay } from './days/kept.ts'
import { findMore, MORE_SHAPES } from './find-more.ts'
import type { ContentHit } from './kinds.ts'
import { NUMBER_SHAPES } from './numbers.ts'
import { besideIn, wordsInField } from './beside.ts'
import { PHONE_AND, PHONE_FIELD, PHONE_LETTER, PHONE_WORDS, PHONE_WORDS_SURE } from './phone-words.ts'
import { atOnce } from '../clock/index.ts'
import { closer, eachMatch, isLong, readingOf, type Reading, type Rest } from '@nexgile/agent-spec/orders'

/** Characters before a value in which a word may say what it is. */
const CONTEXT_CHARS = 60

/** What stands before `start` on its line, at most CONTEXT_CHARS. */
function before(text: string, start: number, chars = CONTEXT_CHARS): string {
  const part = text.slice(Math.max(0, start - chars), start)
  return part.slice(part.lastIndexOf('\n') + 1)
}

type Found = (kind: FirstShape, start: number, end: number, value: string) => void

// ── cards ───────────────────────────────────────────────────────────────────

const CARD_WORDS = /(?:card|karte|tarjeta|carte|visa|master\s?card|amex|american express|maestro|\bpan\b|\bcc\b)/i
/** How the digits of a card are put into groups. */
const CARD_LAYOUTS: readonly string[] = ['4444', '44443', '465', '464', '4441', '4442', '4443', '88', '66', '664', '667', '484']
const LONGEST_LAYOUT = 5
const GROUP = /\d+/g
/** Between two groups: one or two spaces, a dash, a dot, a stroke; a line break, also in a quoted email; or the border of a cell. */
const SAME_LINE = /^(?: {1,2}| ?- ?|[./_])$/
const NEXT_LINE = /^ {0,4}\r?\n[ \t]{0,20}(?:[>|*] ?){0,4}$/
const NEXT_CELL = /^(?: {0,10}\| {0,10}|\t|;|,)$/

interface Group {
  start: number
  end: number
  /** What stands between this group and the one before: `line` and `cell` need a surer layout. */
  joined: 'no' | 'same' | 'line' | 'cell'
}

function findCards(text: string, out: Found): Rest {
  let chain: Group[] = []
  let digits = 0
  const flush = () => {
    if (digits >= 13) cardsIn(text, chain, out)
    chain = []
    digits = 0
  }
  const rest = eachMatch(text, GROUP, (match) => {
    const start = match.index
    const end = start + match[0].length
    const last = chain.at(-1)
    let joined: Group['joined'] = 'no'
    if (last && start - last.end <= 34) {
      const between = text.slice(last.end, start)
      joined = SAME_LINE.test(between) ? 'same' : NEXT_LINE.test(between) ? 'line' : NEXT_CELL.test(between) ? 'cell' : 'no'
    }
    if (joined === 'no') flush()
    chain.push({ start, end, joined })
    digits += end - start
  })
  if (rest) return withEnd(rest, flush)
  flush()
  return null
}

function* withEnd(rest: NonNullable<Rest>, end: () => void): Generator<void, void> {
  yield* rest
  end()
}

/** `Visa4111…`, `card_4111…` */
const AT_CARD_WORD = /(?<!\p{L})(?:(?:credit|debit|kredit|bank)?[ _-]?(?:card|karte|tarjeta|carte)|visa|master\s?card|amex|maestro|pan|cc)(?:[ _-]?(?:number|nummer|no|nr))?_?$/iu
/** Whether a number may begin or end here: not inside a word, a decimal number, a version or a longer code. */
const opens = (text: string, start: number) => !/(?:[\p{LC}\p{N}_+]|\p{N}\.|[\p{LC}\p{N}]-)$/u.test(text.slice(Math.max(0, start - 2), start)) || AT_CARD_WORD.test(text.slice(Math.max(0, start - 30), start))
const closes = (text: string, end: number) => !/^(?:[\p{LC}\p{N}_]|[.-]\d)/u.test(text.slice(end, end + 2))

/**
 * Whether it is the end of a decimal number of a country that writes a comma: so many digits stand only behind a single zero. In a list (a
 * row of a CSV file, of JSON, the values of an SQL command) more follows at once.
 */
const isDecimal = (text: string, start: number, end: number) => /(?<![\p{N}.,([])0,$/u.test(text.slice(Math.max(0, start - 3), start)) && !/^,\S/.test(text.slice(end, end + 2))

function cardsIn(text: string, chain: readonly Group[], out: Found): void {
  for (let i = 0; i < chain.length; i++) {
    const last = lastGroupOfCard(text, chain, i)
    if (last === null) continue
    out('card', chain[i]!.start, chain[last]!.end, digitsOf(text.slice(chain[i]!.start, chain[last]!.end)))
    i = last
  }
}

/**
 * The last group of the card that begins with group `i`, or null. The shortest one counts: three digits behind a card of
 * sixteen are its security code far more often than the end of a card of nineteen.
 */
function lastGroupOfCard(text: string, chain: readonly Group[], i: number): number | null {
  if (!opens(text, chain[i]!.start)) return null
  let digits = ''
  let layout = ''
  let [lines, cells] = [0, 0]
  let single = true
  for (let j = i; j < chain.length; j++) {
    const group = chain[j]!
    const size = group.end - group.start
    if (digits.length + size > 19) break
    if (j > i) {
      if (group.joined === 'line') lines++
      if (group.joined === 'cell') cells++
      if (lines > 1) break
    }
    digits += text.slice(group.start, group.end)
    layout += size > 9 ? 'x' : String(size)
    single &&= size === 1
    if (digits.length < 13) continue
    const known = layout.length <= LONGEST_LAYOUT && CARD_LAYOUTS.includes(layout)
    // digit by digit: all of them, or it is a row of small numbers
    const spelled = single && lines + cells === 0 && (j + 1 === chain.length || chain[j + 1]!.joined !== 'same')
    if (!(i === j || known || spelled)) continue
    if (!cardValid(digits) || !closes(text, group.end) || isDecimal(text, chain[i]!.start, group.end)) continue
    // a row of four numbers, and a product's code with 13 digits, pass the check by chance too often
    if ((cells > 0 || digits.length === 13) && !CARD_WORDS.test(text.slice(Math.max(0, chain[i]!.start - 300), chain[i]!.start))) continue
    return j
  }
  return null
}

// ── bank accounts ───────────────────────────────────────────────────────────

const IBAN_START = /(?<![\p{LC}\p{N}])(?:IBAN)?(?=([A-Za-z]{2} ?\d{2})(?:[ \t./_-]{0,3}|[ \t*_`]{1,8}|[ \t]{0,4}\r?\n[ \t>|*]{0,20})[A-Za-z0-9])/gu
/** Also with a part of it in bold or as code: `**DE89** 3704`. */
const IBAN_GAP = /^(?:[ \t]{1,3}(?=[A-Za-z0-9])|[./_-](?=[A-Za-z0-9])| - (?=\d)|[*_`]{1,3}[ \t]{0,3}[*_`]{0,3}(?=[A-Za-z0-9])|[ \t]{1,3}[*_`]{1,3}(?=[A-Za-z0-9]))/
/** Where the five parts of a UUID start in it. Some of them have the check digits of an account by chance. */
const UUID_PARTS = [0, 9, 14, 19, 24]
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\p{LC}\p{N}])/iu
const inUuid = (text: string, start: number) => UUID_PARTS.some((at) => start >= at && UUID.test(text.slice(start - at, start - at + 37)))
/** An account that stands in a narrow column has each group in a line of its own. */
const MOST_LINE_BREAKS = 8
const LINE_BREAK = /^ {0,4}\r?\n[ \t]{0,20}(?:[>|*] ?){0,4}/

const IBAN_WORD = /\biban\b[^\p{L}\p{N}\n]{0,8}$/iu
/** So many signs of an IBAN can be too many or too few, and it is still told as one behind its word. */
const MOST_WRONG = 2

function findIbans(text: string, out: Found): Rest {
  return eachMatch(text, IBAN_START, (match) => {
    const start = match.index + match[0].length
    const head = match[1]!
    const length = IBAN_LENGTHS[head.slice(0, 2).toUpperCase()]
    if (!length) return
    // exactly the country's length, with spaces, dashes and the like and some line breaks between
    let value = head.replace(' ', '').toUpperCase()
    let end = start + head.length
    let breaks = 0
    while (value.length < length) {
      const gap = /[A-Za-z0-9]/.test(text[end] ?? '') ? null : IBAN_GAP.exec(text.slice(end, end + 10))
      if (gap) end += gap[0].length
      else if (breaks < MOST_LINE_BREAKS && /[ \r\n]/.test(text[end] ?? '')) {
        const skip = LINE_BREAK.exec(text.slice(end, end + 40))
        if (!skip) break
        breaks++
        end += skip[0].length
      }
      const c = text[end] ?? ''
      if (!/[A-Za-z0-9]/.test(c)) break
      value += c.toUpperCase()
      end++
    }
    const isWhole = value.length === length && (!/[\p{LC}\p{N}]/u.test(text[end] ?? '') || /^(?:BIC|SWIFT)/i.test(text.slice(end, end + 5)))
    if (isWhole && ibanValid(value) && !inUuid(text, start)) return out('iban', start, end, value)
    // a word says that it is one, and a sign of it is wrong or missing: a person has mistyped it, or a program has misread it in a photo
    if (!IBAN_WORD.test(before(text, start, 24)) || (value.match(/\d/g)?.length ?? 0) < MOST_WRONG * 4 || value.length < length - MOST_WRONG) return
    for (let more = 0; more < MOST_WRONG && /[A-Za-z0-9]/.test(text[end] ?? ''); more++) value += text[end++]!.toUpperCase()
    if (!/[\p{LC}\p{N}]/u.test(text[end] ?? '')) out('iban', start, end, value)
  })
}

// ── US social security numbers ──────────────────────────────────────────────

const SSN = /(?<![\p{LC}\p{N}_.+/-])\d{3}(?:-\d{2}-|( ?)\d{2}\1)\d{4}(?![\p{LC}\p{N}_]|[./-]\p{N})/gu
const SSN_WORDS = /\bssn\b|social\s?security|seguro\s?social|sozialversicherungsnummer/i

function findSocialSecurityNumbers(text: string, out: Found): Rest {
  return eachMatch(text, SSN, (match) => {
    const digits = digitsOf(match[0])
    if (!socialSecurityNumberValid(digits)) return
    // without its dashes nine digits are anything
    if (match[1] !== undefined && !SSN_WORDS.test(before(text, match.index))) return
    out('us_ssn', match.index, match.index + match[0].length, `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`)
  })
}

// ── email addresses ─────────────────────────────────────────────────────────

const LOCAL_CHAR = /[\p{LC}\p{N}._%+'-]/u
const DOMAIN = /^(?:[\p{LC}\p{N}](?:[\p{LC}\p{N}-]{0,61}[\p{LC}\p{N}])?\.){1,8}(\p{LC}{2,24})/u
/** The same for a mailbox and a domain of another script (`例子.中国`), looked for only where the first find nothing. */
const ANY_LOCAL_CHAR = /[\p{L}\p{N}._%+'-]/u
const ANY_DOMAIN = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.){1,8}(\p{L}{2,24})/u
/** Names that end like a domain and are none: a picture's file name (`logo@2x.png`), a unit of a service manager. */
const NOT_A_TLD = /^(?:png|jpe?g|gif|svg|webp|ico|js|ts|tsx|jsx|css|json|service|socket|timer|target)$/i

function emailAround(text: string, at: number): { start: number; end: number } | null {
  const startOf = (char: RegExp) => {
    let start = at
    while (start > 0 && at - start < 64 && char.test(text[start - 1]!)) start--
    while (start < at && /[.%+'-]/.test(text[start]!)) start++
    return start
  }
  let start = startOf(LOCAL_CHAR)
  if (start === at) start = startOf(ANY_LOCAL_CHAR)
  if (start === at) return null
  const rest = text.slice(at + 1, at + 254)
  const m = DOMAIN.exec(rest) ?? ANY_DOMAIN.exec(rest)
  // `package@3.3.3.patch`: a version, whatever stands behind it
  if (!m || NOT_A_TLD.test(m[1]!) || /^\d+\.\d+\./.test(m[0])) return null
  const end = at + 1 + m[0].length
  if (/[\p{LC}\p{N}_@]/u.test(text[end] ?? '') || (text[end] === '-' && /[\p{LC}\p{N}]/u.test(text[end + 1] ?? ''))) return null
  return { start, end }
}

/** `ada (at) acme (dot) test`, `ada at acme dot test`, `ada @ acme.test`, `"ada example"@acme.test` */
const LABEL = String.raw`[\p{LC}\p{N}](?:[\p{LC}\p{N}-]{0,61}[\p{LC}\p{N}])?`
const POINT = String.raw`(?:\.| ?[([{] ?(?:\.|dot|punkt|punto|point) ?[)\]}] ?)`
const LOCAL = String.raw`(?<![\p{LC}\p{N}._+'-])[\p{LC}\p{N}](?:[\p{LC}\p{N}._+'-]{0,62}[\p{LC}\p{N}_])?`
const EMAIL_END = String.raw`(?![\p{LC}\p{N}_@]|-[\p{LC}\p{N}])`
const EMAIL_OTHERWISE = [
  String.raw`${LOCAL} ?[([{] ?(?:at|ät|@|arroba) ?[)\]}] ?(?:${LABEL}${POINT}){1,5}\p{LC}{2,24}${EMAIL_END}`,
  String.raw`${LOCAL} at (?!the |this |that |an? )${LABEL}(?: dot ${LABEL}){0,3} dot \p{LC}{2,24}${EMAIL_END}`,
  String.raw`${LOCAL}(?: @ |@ )(?:${LABEL}\.){1,8}\p{LC}{2,24}${EMAIL_END}`,
  String.raw`"[^"\s@](?:[^"\n@]{0,62}[^"\s@])?"@(?:${LABEL}\.){1,8}\p{LC}{2,24}${EMAIL_END}`,
].map((pattern) => new RegExp(pattern, 'giu'))
/** What each of them has in its middle. Hardly any text has it, and to look for that takes a tenth of the time. */
const ONLY_WITH = [/[([{] ?(?:at|ät|@|arroba) ?[)\]}]/iu, / dot /i, /@ /, /"@/]

/** Whoever writes an address so does not want a program to find it. A person finds it all the same. */
function* findEmailsOtherwise(text: string, out: Found): Generator<void, void> {
  for (const [i, pattern] of EMAIL_OTHERWISE.entries()) {
    if (!ONLY_WITH[i]!.test(text)) continue
    const rest = eachMatch(text, pattern, (m) => {
      if (!NOT_A_TLD.test(/\p{LC}+$/u.exec(m[0])![0])) out('email', m.index, m.index + m[0].length, m[0])
    })
    if (rest) yield* rest
  }
}

function findEmails(text: string, out: Found): Rest {
  return eachMatch(text, /@/g, ({ index }) => {
    const found = emailAround(text, index)
    // `ssh://deploy@host.name`, `https://user:word@host.name`: a login of a machine, not a mailbox
    if (!found || /:\/\/(?:[^\s/@]{0,40}:)?$/.test(before(text, found.start))) return
    out('email', found.start, found.end, text.slice(found.start, found.end))
  })
}

// ── phone numbers ───────────────────────────────────────────────────────────

/** Behind a comma one or two digits alone are the end of an amount (`+1234567,50`); other numbers are the next cell of a row. */
const PHONE_WITH_COUNTRY = /(?<![\p{LC}\p{N}_+./=-])(?:\+ ?|00 ?)[1-9]\d{0,2}(?:[ ().\/-]{0,3}\d){6,13}(?![\p{LC}\p{N}_]|[.-]\p{N}|,\p{N}{1,2}(?!\p{N}|[.,]\S))/gu
const PHONE_AMERICAN = /(?<![\p{LC}\p{N}_+./=-])(?:1[-. ])?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[-. ])[2-9]\d{2}[-.]\d{4}(?![\p{LC}\p{N}_]|[.-]\p{N})/gu
/** Only behind a word that says so ("Telefon", "Sie erreichen mich unter"): a German number with its zero, an American one with ten digits, a Spanish one with nine. */
const PHONE_NATIONAL = /(?<![\p{LC}\p{N}_+./-]|\p{N},)(?:\(?0(?: ?\d){1,5}\)?(?:[ \/.-]{0,3}\d){4,11}|[2-9]\d{2}[ .-]?\d{3}[ .-]?\d{4}|[6-9]\d{1,2}(?:[ .-]?\d{2,3}){2,3})(?![\p{LC}\p{N}_]|[.,-]\p{N})/gu
/** Only directly behind a word such as `Telefon:`: a number of a country where they begin with any digit. */
const PHONE_ANY = /(?<![\p{LC}\p{N}_+./-]|\p{N},)\(?\d(?:[ ().\/-]{0,3}\d){6,12}(?![\p{LC}\p{N}_]|[.,-]\p{N})/gu
/** Between the word and a number under it, or in the head of its column. */
const NOTHING_BETWEEN = /^["'’*_ ]{0,4}[:=]?[\s"'’*_>|]{0,8}$/u
/** An amount, a list of years, a row of small numbers. */
const NO_PHONE = /^(?:\d{1,3}(?:[. ]\d{3})+|(?:(?:19|20)\d{2}[ \/-]?){2,}|(?:\d[ \/.-]){3,}\d)$/
const PHONE_CHINESE = /(?<![\p{LC}\p{N}_+./=-]|\p{N},)1[3-9]\d(?:[ -]?\d{4}){2}(?![\p{LC}\p{N}_]|[.,-]\p{N})/gu
const PHONE_WORDS_CHINESE = /(?:手机|手機|电话|電話|座机|座機|传真|傳真|联系方式|聯絡方式|聯繫方式|致电|致電|拨打|撥打)[^\p{N}\n]{0,12}$/u
/** `phone=0431%201234567`, `From=%2B491711234567`: in a link, and in what a form sends. The text was read, so that `%20` is a space. */
const PHONE_IN_LINK = /(?<=(?:^|[?&\s"'])[\w.%[\]-]{1,40}=)\+?\(?\d(?:[ +().\/-]{0,3}\d){6,14}(?![\w%]|[.-]\w)/giu
/** `+12 000 000`: an amount, not a number to call. */
const AMOUNT = /^\+ ?\d{1,3}(?:[ .,]\d{3})+$/
const DATE = /^(?:(?:19|20)\d{2}([-/.])\d{1,2}\1\d{1,2}|\d{1,2}([-/.])\d{1,2}\2(?:19|20)\d{2})$/

function phoneWordBefore(text: string, start: number): boolean {
  const line = before(text, start)
  return PHONE_WORDS.test(line) || PHONE_WORDS_CHINESE.test(line)
}

const add = (out: Found, match: RegExpExecArray) => out('phone', match.index, match.index + match[0].length, match[0].replace(/\s+/g, ' '))

function findPhonesWithCountry(text: string, out: Found): Rest {
  return eachMatch(text, PHONE_WITH_COUNTRY, (m) => {
    const digits = digitsOf(m[0])
    // `+2026-11-01` is a date, `+132/-16760` a change
    if (DATE.test(m[0].slice(1)) || m[0].includes('/-')) return
    // `00 63 72 65 61` is a list of bytes
    if (m[0].startsWith('00') && (/^00(?: \d{2})+$/.test(m[0]) || /(?:^|\s)[0-9a-f]{2} $/i.test(before(text, m.index, 5))) && !phoneWordBefore(text, m.index)) return
    if (digits.length < 8 || digits.length > 17 || (AMOUNT.test(m[0]) && digits.endsWith('000'))) return
    // `0049 30 …` is a number with its country, `0012345678` a serial number
    if (!m[0].startsWith('+') && !/^00 ?[1-9]\d{0,2}[ ().\/-]/.test(m[0]) && !phoneWordBefore(text, m.index)) return
    add(out, m)
  })
}

const findAmericanPhones = (text: string, out: Found): Rest => eachMatch(text, PHONE_AMERICAN, (m) => add(out, m))

const findChinesePhones = (text: string, out: Found): Rest =>
  eachMatch(text, PHONE_CHINESE, (m) => {
    if (phoneWordBefore(text, m.index)) add(out, m)
  })

const findNationalPhones = (text: string, out: Found): Rest => {
  // where the last one ended, in the order of the text
  let last = -1
  const beside = besideIn(text)
  return eachMatch(text, PHONE_NATIONAL, (m) => {
    if (DATE.test(m[0]) || !(phoneWordBefore(text, m.index) || PHONE_LETTER.test(before(text, m.index)) || beside.says(m.index, PHONE_FIELD, NOTHING_BETWEEN) || (last !== -1 && m.index - last < 24 && PHONE_AND.test(text.slice(last, m.index))))) return
    last = m.index + m[0].length
    add(out, m)
  })
}

const findPhonesBehindWords = (text: string, out: Found): Rest => {
  const beside = besideIn(text)
  return eachMatch(text, PHONE_ANY, (m) => {
    if (!DATE.test(m[0]) && !NO_PHONE.test(m[0]) && (PHONE_WORDS_SURE.test(before(text, m.index)) || beside.says(m.index, PHONE_FIELD, NOTHING_BETWEEN))) add(out, m)
  })
}

const findPhonesInLinks = (text: string, out: Found): Rest =>
  text.includes('=')
    ? eachMatch(text, PHONE_IN_LINK, (m) => {
        const written = m[0].replace(/(?!^)\+/g, ' ')
        const [, beside, name] = /(^|[^\w.%[\]-])([\w.%[\]-]{1,40})=$/.exec(before(text, m.index)) ?? ['', '', '']
        const isWithCountry = /^\+ ?[1-9]/.test(m[0]) && digitsOf(written).length >= 8 && (!/[\s"']/.test(beside!) || text[m.index + m[0].length] === '&')
        if (DATE.test(written) || !(isWithCountry || wordsInField(name!).search(PHONE_FIELD) !== -1)) return
        out('phone', m.index, m.index + m[0].length, written)
      })
    : null

// ── as one pattern each ─────────────────────────────────────────────────────

/** Between two groups of a card, in one pattern. */
const JOINED = [SAME_LINE, NEXT_LINE, NEXT_CELL].map(({ source }) => source.slice(1, -1)).join('|')
const NO_GROUP_BEFORE = String.raw`(?<!(?:[\p{LC}\p{N}_+]|\p{N}\.|[\p{LC}\p{N}]-))`
/** The countries by the length of an account there. */
const COUNTRIES = new Map<number, string[]>()
for (const [country, length] of Object.entries(IBAN_LENGTHS)) COUNTRIES.set(length, [...(COUNTRIES.get(length) ?? []), country])

/**
 * Each kind as patterns that fit at least everywhere where it can be found: whoever reads a text that is still being written looks with them for
 * what could still become one (`settled.ts`).
 */
export const WIDE_SHAPES: Readonly<Record<Exclude<FirstShape, 'secret'>, readonly RegExp[]>> = {
  card: [String.raw`\d{13,19}`, String.raw`\d(?:(?:${JOINED})\d){12,18}`, ...CARD_LAYOUTS.map((layout) => [...layout].map((size) => String.raw`\d{${size}}`).join(`(?:${JOINED})`))].map((digits) => new RegExp(NO_GROUP_BEFORE + digits, 'u')),
  iban: [...COUNTRIES].map(([length, countries]) => new RegExp(String.raw`(?<![\p{LC}\p{N}])(?:IBAN)?(?:${countries.join('|')}) ?\d{2}(?:(?:[ \t]{1,3}|[./_-]| - |[ \t]{0,3}[*_\x60]{1,3}[ \t]{0,3}[*_\x60]{0,3}|${LINE_BREAK.source.slice(1)})?[A-Z0-9]){${length - 4}}`, 'iu')),
  us_ssn: [SSN],
  email: [new RegExp(String.raw`${ANY_LOCAL_CHAR.source}{1,64}(?:@[\p{L}\p{N}.-]{0,254})?`, 'u'), ...EMAIL_OTHERWISE],
  phone: [PHONE_WITH_COUNTRY, PHONE_AMERICAN, PHONE_NATIONAL, PHONE_CHINESE, PHONE_ANY, PHONE_IN_LINK],
}

// ── all kinds ───────────────────────────────────────────────────────────────

const digitsOf = (value: string) => value.replace(/\D/g, '')

/** The surer kind wins where two overlap: a key that holds the digits of a card, a card that also looks like a phone number. */
export const FIRST_SHAPES = ['secret', 'iban', 'card', 'us_ssn', 'email', 'phone'] as const satisfies readonly ContentShape[]
export type FirstShape = (typeof FIRST_SHAPES)[number]
const RANK = Object.fromEntries(FIRST_SHAPES.map((kind, i) => [kind, i])) as Readonly<Record<FirstShape, number>>
/** The same for what is looked for only where an area asks for it. */
const MORE_RANK: readonly ContentShape[] = ['device_number', 'passport', 'health_id', 'national_id', 'tax_id', 'bank_code', 'driving_licence', 'birth_date', 'ip_address', 'mac_address', 'location', 'number_plate', 'user_name', 'address', 'name', 'organisation', 'town', 'country', 'region', 'job', 'age', 'date', 'time', 'link']
const LINK_RANK = 0.5
/** The kinds that an area does something with in one place, and how. */
export interface Asked extends ReadonlySet<ContentShape> {
  /** Of a link only the parts that name a person. Without it: the whole link. */
  readonly onlyPersonInLinks?: boolean
  /** How strict the area is with a kind here, as a number. Without it: with all alike. */
  readonly strictWith?: (kind: ContentShape) => number
  /** Passwords and keys without a shape too, by the name before them, as settings and commands have them. */
  readonly secretsByName?: boolean
}
export const askedWith = (kinds: Iterable<ContentShape>, how: Pick<Asked, 'onlyPersonInLinks' | 'strictWith' | 'secretsByName'>): Asked => Object.assign(new Set(kinds), how)
const isByChoice = (kind: ContentShape): boolean => (SHAPES_BY_CHOICE as readonly ContentShape[]).includes(kind)
/** What is found by its form in this file and in `find-more.ts`. */
const NOTHING_MORE: Asked = new Set<ContentShape>()

const WITH_DIGITS = [findCards, findIbans, findSocialSecurityNumbers, findPhonesWithCountry, findAmericanPhones, findChinesePhones, findNationalPhones, findPhonesBehindWords, findPhonesInLinks]

/** Two that lie over each other are one, from the first character to the last, so that no part of either is left. */
function joined(places: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const [start, end] of places.toSorted((a, b) => a[0] - b[0])) {
    const last = out.at(-1)
    if (last && start < last[1]) last[1] = Math.max(last[1], end)
    else out.push([start, end])
  }
  return out
}

/** Every value of the first six kinds in a text that was read already, also those that lie over each other. In a long text it rests between two kinds. */
export function* findFirst(read: string, secretsByName = false): Generator<void, Array<ContentHit & { kind: FirstShape }>> {
  const rests = isLong(read)
  const found: Array<ContentHit & { kind: FirstShape }> = []
  const add: Found = (kind, start, end, value) => found.push({ kind, start, end, value })
  const secrets = yield* findSecrets(read)
  if (secretsByName) secrets.push(...(yield* findSecretsInSettings(read)))
  for (const [start, end] of joined(secrets)) add('secret', start, end, read.slice(start, end))
  if (rests) yield
  const emails = findEmails(read, add)
  if (emails) yield* emails
  if (/@ |"@|[([{] ?(?:at|ät|@|arroba) ?[)\]}]| dot /iu.test(read)) yield* findEmailsOtherwise(read, add)
  if (/\d/.test(read)) {
    for (const find of WITH_DIGITS) {
      if (rests) yield
      const rest = find(read, add)
      if (rest) yield* rest
    }
  }
  if (rests) yield
  return found.sort((a, b) => a.start - b.start || RANK[a.kind] - RANK[b.kind] || b.end - a.end)
}

/** Every value in a text that was read already, by its place in the text as it is written, in order and without overlaps. */
export const findInReading = (text: string, reading: Reading, asked?: Asked): ContentHit[] => atOnce(findAll(text, reading, asked))

/**
 * `asked`: the kinds that the area does something with in this place. What is looked for only on request counts from there, and the first six
 * kinds as ever: they are found also when the area lets them through.
 *
 * In a long text it rests between two kinds, and after many places of one.
 */
export function* findAll(text: string, { read, startOf, endOf }: Reading, asked: Asked = NOTHING_MORE): Generator<void, ContentHit[]> {
  const first = yield* findIn(read, asked)
  let all = first
  // `born  on  4   May` in a text of the width of a page. With its wide spaces it was a line of a table above. Once, and not again in what came
  // out of it: in a long column of numbers each look would join one line more
  const near = yield* closer(read)
  if (near) all = withMore(read, all, inText(near, (yield* findIn(near.read, asked)).filter((hit) => !isByChance(read, near, hit, first))), asked)
  return read === text ? all : inText({ startOf, endOf }, all)
}

/** Whether a find is there only because two cells of a table or two lines were read as one. */
function isByChance(read: string, near: Reading, { kind, start, end }: ContentHit, first: readonly ContentHit[]): boolean {
  const from = near.startOf(start)
  const written = read.slice(from, near.endOf(end))
  const line = written.search(/\r?\n/)
  // whole already at the end of its line: `Tel. 0664 1234567`, and `8010 Graz` below it
  if (line !== -1 && first.some((hit) => hit.kind === kind && hit.end > from && hit.end <= from + line && (kind !== 'phone' || (hit.value.match(/\d/g)?.length ?? 0) >= WHOLE_PHONE))) return true
  // `4120  4350  4410  4530`: one in ten such rows has the check digit of a card. Like a card in four cells it needs its word before it
  if (!/^\d+(?: {2,}\d+)+$/.test(written) && !(line !== -1 && /^[\d\s>./-]+$/.test(written))) return false
  const before = near.read.slice(Math.max(0, start - 300), start)
  if (kind === 'card') return !CARD_WORDS.test(before)
  const shapes = NUMBER_SHAPES.filter((shape) => shape.kind === kind)
  return shapes.length > 0 && shapes.every(({ words }) => before.search(words) === -1)
}
const WHOLE_PHONE = 10

const inText = ({ startOf, endOf }: Pick<Reading, 'startOf' | 'endOf'>, hits: readonly ContentHit[]): ContentHit[] =>
  hits.map((hit) => ({ ...hit, start: startOf(hit.start), end: endOf(hit.end) }))

function* findIn(read: string, asked: Asked): Generator<void, ContentHit[]> {
  const out: ContentHit[] = []
  for (const hit of yield* findFirst(read, asked.secretsByName && asked.has('secret'))) {
    const last = out.at(-1)
    if (!last || hit.start >= last.end) out.push(hit)
    else if (RANK[hit.kind] < RANK[last.kind as FirstShape]) out[out.length - 1] = hit
  }
  const more: ContentHit[] = []
  if (asksForMore(asked)) yield* findMore(read, asked, (kind, start, end, value) => more.push({ kind, start, end, value }), asked)
  return more.length === 0 ? out : withMore(read, out, more, asked)
}

/** Whether one of the kinds that `findAll` looks for only on request is asked for. */
export const asksForMore = (asked: ReadonlySet<ContentShape>): boolean => MORE_SHAPES.some((kind) => asked.has(kind))

/**
 * What was found on request, beside what is always found. Where two lie over each other, one takes the place of both, from the first character
 * to the last, so that no part of either is left. A kind that the area lets through gives way, and one of `SHAPES_BY_CHOICE` to a kind with which the area is
 * stricter: a card in a link that is hidden is refused all the same, and a birth date that is only counted is hidden as a date.
 */
export function withMore(text: string, first: readonly ContentHit[], more: readonly ContentHit[], asked: Asked): ContentHit[] {
  const isWholeLink = asked.onlyPersonInLinks !== true
  const rank = (kind: ContentShape): number => (!asked.has(kind) ? Infinity : kind === 'link' && isWholeLink ? LINK_RANK : Object.hasOwn(RANK, kind) ? RANK[kind as FirstShape] : FIRST_SHAPES.length + MORE_RANK.indexOf(kind))
  const goesFirst = (a: ContentShape, b: ContentShape): boolean => {
    const more = isByChoice(a) || isByChoice(b) ? (asked.strictWith?.(a) ?? 0) - (asked.strictWith?.(b) ?? 0) : 0
    return more === 0 ? rank(a) < rank(b) : more > 0
  }
  const all = [...first, ...more].sort((a, b) => a.start - b.start || rank(a.kind) - rank(b.kind) || b.end - a.end)
  const out: ContentHit[] = []
  for (const hit of all) {
    const last = out.at(-1)
    if (!last || hit.start >= last.end) out.push(hit)
    else if (!asked.has(hit.kind)) continue
    // what goes through is not in the way
    else if (!asked.has(last.kind)) out[out.length - 1] = hit
    else {
      const [start, end] = [last.start, Math.max(last.end, hit.end)]
      const kind = goesFirst(hit.kind, last.kind) ? hit.kind : last.kind
      const whole = [last, hit].find((one) => one.kind === kind && one.start === start && one.end === end)
      out[out.length - 1] = whole ?? { kind, start, end, value: text.slice(start, end) }
    }
  }
  return out
}

export const findInText = (text: string, asked?: Asked): ContentHit[] => findInReading(text, readingOf(text), asked)

/** A number that a system gave as a number: only a card is known by its digits alone. */
export function cardInNumber(value: number): string | null {
  if (!Number.isSafeInteger(value) || value < 1e13) return null
  const digits = String(value)
  return cardValid(digits) ? digits : null
}

/** Numbers in which spaces, dashes, dots and slashes say nothing. */
const COMPACT: ReadonlySet<ContentKind> = new Set<ContentKind>(['tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'bank_code', 'mac_address', 'device_number'])

/** The same value, whatever its spelling: `DE59 6474 …` and `de596474…`, `Anna@…` and `anna@…`, `0049 30 …` and `+49 30 …`. */
export function sameValueKey({ kind, value }: { kind: ContentKind; value: string }): string {
  if (kind === 'email' || kind === 'ip_address') return value.toLowerCase()
  if (kind === 'date') return keyOfDay(value)
  // a phone number in a link, which one sign took the place of: another link can have the same digits
  if (kind === 'phone' && value.includes('://')) return value
  if (kind === 'phone') return digitsOf(value.replace(/^\s*\+/, '00').replace(/^(00\d{1,3})\s*\(0\)/, '$1'))
  if (OF_WORDS.has(kind)) return keptValue({ kind, value })
  if (COMPACT.has(kind)) return value.replace(/[\s:./-]/g, '').toUpperCase()
  return value
}

/** What is kept for a find: `Petra` and `Klein` on two lines are a name on one, wherever it is written next. So are `New` and `York`. */
export const keptValue = ({ kind, value }: { kind: ContentKind; value: string }): string => (OF_WORDS.has(kind) ? value.replace(/\s+/g, ' ') : value)
const OF_WORDS: ReadonlySet<ContentKind> = new Set<ContentKind>(['name', ...PLACE_MEANINGS])
