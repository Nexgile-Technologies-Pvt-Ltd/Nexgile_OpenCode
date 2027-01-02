/**
 * The same number or name in the other ways in which a system can have it. A system that is asked for "K 4711" says that there is none when it has
 * "K-0004711", and that is true and no help. https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/written-otherwise.md
 *
 * It names ways, and never says that one of them is there.
 */
import { startOf } from '../cut/index.ts'
import { fromAbroad, inland, phoneOf } from './phone.ts'

export { fromAbroad, inland, phoneOf, type PhoneNumber } from './phone.ts'

/** What a value is, as far as its signs and the name of its field say it. */
export type Written = 'number' | 'phone' | 'bank_account' | 'name'
export interface OtherWritings {
  /** What was looked for, as it was written. In a longer text, the number in it. */
  of: string
  is: Written
  /** At most five, the likeliest first. */
  ways: string[]
}

const MOST_WAYS = 5
/** A number is short. What is longer is a text, and only the numbers in it count. */
const [LEAST, LONGEST] = [3, 60]
/** So much of a longer text is looked at for numbers, and so many of them. */
const [MOST_TEXT, MOST_IN_TEXT] = [2_000, 2]
/** A number of a system itself can be very long, and nobody has typed it. */
const LONGEST_DIGITS = 12
/** Many systems for companies keep a number with ten digits. A longer one than this has come out of a system. */
const [FILLED, LONGEST_FILLED] = [10, 7]

const PHONE_FIELD = /phone|telefon|^tel$|^tel[ _-]|[ _-]tel$|mobile|mobil|handy|rufnummer|\bfax\b|caller/i
const NAME_FIELD = /name|customer|client|company|supplier|vendor|person|contact|kunde|firma|lieferant|^words$|search|query|suche/i

const unique = (ways: readonly string[], of: string): string[] => [...new Set(ways)].filter((way) => way !== of && way !== '').slice(0, MOST_WAYS)
const compactOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '')

/** "DE89 3704 0044 0532 0130 00" and "DE89370400440532013000". */
function bankAccount(text: string): string[] | null {
  const compact = compactOf(text).toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact) || !/^[A-Z]{2}\d{2}/i.test(text)) return null
  return [compact, compact.replace(/(.{4})(?=.)/g, '$1 ')]
}

/** A number that begins with "+" or that stands in a field for telephone numbers. "0201/4711" can be anything. */
function phone(text: string, field: string): string[] | null {
  if (!/^[+(\d][\d\s()/.\-–]*$/.test(text)) return null
  const digits = text.replace(/\D/g, '').length
  if (digits < 6 || digits > 17 || !(text.startsWith('+') || text.startsWith('(+') || PHONE_FIELD.test(field))) return null
  const found = phoneOf(text)
  const { country, national } = found
  const last = national.slice(-7)
  return country === null ? [inland(found), national, last] : [`+${fromAbroad(found)}`, inland(found), `00${fromAbroad(found)}`, national, last]
}

/** Signs that people write between the parts of a number. */
const BETWEEN = ['', '-', ' ', '/'] as const
/** A letter that looks like a digit, between digits: somebody read it from paper. */
const AS_DIGIT: Readonly<Record<string, string>> = { O: '0', o: '0', I: '1', l: '1' }
const withDigits = (text: string): string => text.replace(/(?<=\d)[OoIl](?=\d|$)|(?<![\p{L}\d])[OoIl](?=\d{2})/gu, (letter) => AS_DIGIT[letter]!)

/** "K", "INV" and "inv" stand in a number, and "Lamp" in "Lamp 12" is a word. */
const isOfNumber = (letters: string): boolean => letters.length <= 3 || (letters.length <= 6 && (letters === letters.toUpperCase() || letters === letters.toLowerCase()))

function number(text: string): string[] | null {
  const read = withDigits(text)
  const parts = read.match(/\p{L}+|\p{N}+/gu) ?? []
  const [digits, letters] = [parts.filter((part) => /\p{N}/u.test(part)), parts.filter((part) => !/\p{N}/u.test(part))]
  if (digits.length === 0 || digits.join('').length < 2 || parts.length > 5 || !letters.every(isOfNumber) || !/^[\p{L}\p{N}\s.\-–/_#]+$/u.test(text)) return null
  // a day and an amount are none, and neither is what a system has made for itself
  if (/^\d{4}-\d{2}-\d{2}|^\d{1,2}[./]\d{1,2}[./]\d{2,4}$|^\d+[.,]\d{1,2}$/.test(text) || digits.some((part) => part.length > LONGEST_DIGITS)) return null
  const last = digits.at(-1)!
  const withoutZeros = last.replace(/^0+(?=\d)/, '')
  if (parts.length === 1) return [read, ...(last !== withoutZeros ? [withoutZeros] : last.length <= LONGEST_FILLED ? [last.padStart(FILLED, '0')] : [])]
  const written = parts.map((part) => part.toUpperCase())
  // what a person would write: the sign that stands there already, before the number without its zeros
  const sign = BETWEEN.find((one) => one !== '' && text.includes(one)) ?? '-'
  return [
    ...(read === text ? [] : [read]),
    ...BETWEEN.map((one) => written.join(one)),
    ...(/\p{N}/u.test(parts.at(-1)!) && last !== withoutZeros ? [[...written.slice(0, -1), withoutZeros].join(sign)] : []),
    ...(digits.length === 1 && last.length >= LEAST ? [last] : []),
  ]
}

const LEGAL_FORM = /[\s,]+(?:(?:g?GmbH|AG|SE|KG|KGaA|OHG|GbR|UG|e\.?\s?K\.?|e\.?\s?V\.?|Ltd|Limited|Inc|LLC|LLP|PLC|Corp|Corporation|S\.?\s?A\.?\s?R\.?\s?L|S\.?\s?A\.?\s?S?|S\.?\s?r\.?\s?l|S\.?\s?p\.?\s?A|B\.?\s?V|N\.?\s?V|Sp\.\s?z\s?o\.\s?o|S\.?\s?L|A\/S|ApS|AB|Oy|AS|Pty|s\.r\.o|d\.o\.o|Kft)\.?|& Co\.?|und Co\.?|\(haftungsbeschränkt\))(?=$|[\s,])/giu
const LONG_FORM: ReadonlyArray<[RegExp, string]> = [[/ä/g, 'ae'], [/ö/g, 'oe'], [/ü/g, 'ue'], [/Ä(?=\p{Lu})/gu, 'AE'], [/Ö(?=\p{Lu})/gu, 'OE'], [/Ü(?=\p{Lu})/gu, 'UE'], [/Ä/g, 'Ae'], [/Ö/g, 'Oe'], [/Ü/g, 'Ue'], [/ß/g, 'ss'], [/ø/g, 'oe'], [/Ø/g, 'Oe'], [/æ/g, 'ae'], [/Æ/g, 'Ae'], [/å/g, 'aa'], [/Å/g, 'Aa']]
/** "Mueller" can be "Müller", and "Samuel" is no "Samül": after a vowel or "q", and before "l" or "s" at the end, the two letters are two. */
const SHORT_FORM: ReadonlyArray<[RegExp, string]> = [[/(?<![aeiouqg])ue(?![aeiou]|l$|l\b|s$|s\b|$|\b|nt|ss)/g, 'ü'], [/\bUe(?=\p{Ll})/gu, 'Ü'], [/(?<![aeiou])oe(?![aeiou]|$|\b|[lm]\b|t)/g, 'ö'], [/\bOe(?=\p{Ll})/gu, 'Ö'], [/(?<![aeiour])ae(?![aeiou]|l|$|\b)/g, 'ä'], [/\bAe(?=\p{Ll})/gu, 'Ä']]
const all = (text: string, forms: ReadonlyArray<[RegExp, string]>): string => forms.reduce((now, [from, to]) => now.replace(from, to), text)
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').replaceAll('ø', 'o').replaceAll('Ø', 'O').replaceAll('ł', 'l').replaceAll('Ł', 'L').replaceAll('đ', 'd').replaceAll('ı', 'i').normalize('NFC')

/** A name of a person or a company. Not a sentence: that has other ways in every word. */
function name(text: string, field: string): string[] | null {
  if (!NAME_FIELD.test(field) || text.split(/\s+/).length > 7 || !/^[\p{L}\p{M}\s.&,'’()/+-]+$/u.test(text)) return null
  const short = text.replace(LEGAL_FORM, '').replace(/[\s,&]+$/u, '').trim()
  const ways = [...(short.length >= LEAST ? [short] : []), all(short, LONG_FORM), all(short, SHORT_FORM), plain(short)].filter((way) => way.length >= LEAST)
  return ways.some((way) => way !== text) ? ways : null
}

/** A field with one of these words holds an amount, a day or a limit, and no number of something. */
const NO_NUMBER = new Set('limit count size page offset top max min most least year month week day days date time hour hours since until from till amount price sum total quantity percent rate age status state type kind version language currency zip postcode plz'.split(' '))
const wordsOf = (field: string): string[] => field.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ').toLowerCase().split(/[^\p{L}]+/u)

/** Numbers inside of a longer text: "Order K 4711, it is urgent". A year is none. */
const IN_TEXT = /(?<![\p{L}\p{N}.,/-])(?:\p{Lu}{1,5}[-\s/._]?\d{3,12}(?:[-/]\d{1,8})*|\d{4,12}(?:[-/]\d{2,8})*)(?![\p{L}\p{N}]|[.,/-][\p{L}\p{N}])/gu
const isYear = (text: string): boolean => /^(?:19|20)\d\d$/.test(text)

/** The other ways of a value that was looked for. `field`: its name, and its title when it has one. Empty: there is nothing to say about it. */
export function otherWritings(value: string, field: string): OtherWritings[] {
  const text = value.normalize('NFKC').trim()
  if (text.length < LEAST || /@|:\/\//.test(text)) return []
  const isNoNumber = wordsOf(field).some((word) => NO_NUMBER.has(word))
  if (text.length <= LONGEST) {
    for (const [is, waysOf] of isNoNumber ? [['phone', phone]] as const : [['bank_account', bankAccount], ['phone', phone], ['number', number], ['name', name]] as const) {
      const ways = unique(waysOf(text, field) ?? [], text)
      if (ways.length > 0) return [{ of: text, is, ways }]
      // it is one, and there is no other way
      if (is !== 'name' && waysOf(text, field) !== null) return []
    }
  }
  if (isNoNumber) return []
  const inside = [...new Set(startOf(text, MOST_TEXT).match(IN_TEXT) ?? [])].filter((one) => one !== text && !isYear(one))
  return inside.slice(0, MOST_IN_TEXT).flatMap((one) => {
    const ways = unique(number(one) ?? [], one)
    return ways.length === 0 ? [] : [{ of: one, is: 'number' as const, ways }]
  })
}

const KIND: Readonly<Record<Written, string>> = { number: 'the same number', phone: 'the same telephone number', bank_account: 'the same account number', name: 'the same name' }
/** For an agent that has looked for these and got nothing. Null: there is nothing to say. */
export function saidOfOthers(found: readonly OtherWritings[]): string | null {
  if (found.length === 0) return null
  const says = found.map(({ of, is, ways }) => {
    const more = is === 'number' && /\p{L}/u.test(of) && !/(?<!\d)0/.test(of) ? ', or with zeros in front of its digits' : is === 'phone' ? '. Its last digits alone can find it where a part is enough' : ''
    return `${JSON.stringify(of)}: this system can have ${KIND[is]} in another way, such as ${ways.map((way) => JSON.stringify(way)).join(', ')}${more}.`
  })
  return [
    'That nothing was found does not prove that it is not there.', ...says,
    'Look with those that you have not tried yet, before you say that there is none and before you make a new one. What you find like this can be of somebody else, so compare it with the rest of what you know before you go on with it. When none of them finds it, say which ways you have looked for.',
  ].join(' ')
}
