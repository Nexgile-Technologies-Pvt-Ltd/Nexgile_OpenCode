/**
 * What a program can compare between a text and its translation: numbers, addresses and codes. Whether the sentences say the same nobody can count, but an
 * amount that stands in one of them and not in the other is found, whoever has lost it: the model, or a text that wants to look harmless.
 */
import { fitsSign, type Sign, signAt } from '@nexgile/agent-spec/values'
import type { Differs } from './types.ts'

/** The zero of each kind of digits that people write numbers with. */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040, 0x17e0, 0x1810, 0xff10]
const withOurDigits = (text: string): string =>
  text.replace(/[^\x00-\x7f]/gu, (sign) => {
    const code = sign.codePointAt(0)!
    const zero = ZEROS.find((one) => code >= one && code < one + 10)
    return zero === undefined ? sign : String(code - zero)
  })

const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"'()[\]{}“”„«»]+|[^\s<>"'()[\]{}“”„«»,;:@]{1,64}@[^\s<>"'()[\]{}“”„«»,;:@]{1,250}\.\p{L}{2,}/giu
/** What the area hides from a model: `[person 1 kfzqt]`. */
const SIGN = /\[[^[\]\n]{1,80}\]/g
const CODE = /(?<![\p{L}\p{N}])(?=[A-Z\d/-]{0,100}\d)(?=[A-Z\d/-]{0,100}[A-Z])[A-Z\d][A-Z\d/-]{3,}(?![\p{L}\p{N}])/gu
const GROUPED = String.raw`\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+(?![\d])(?:[.,٫]\d+)?`
const NUMBER = new RegExp(String.raw`${GROUPED}|\d+(?:[.,'’٬٫]\d+)*`, 'g')
/** A day in numbers: `03/04/2027`, `2027-04-03` and `03.04.2027`. */
const DAY = /(?<![\d.,/-])(?:\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2})|\d{4}([/.-])\d{1,2}\2\d{1,2})(?![\d/-]|[.,]\d)/g
const partsOfDay = (written: string): string[] => written.split(/[/.-]/).map((digits) => digits.replace(/^0+(?=\d)/, ''))
/** A number of ten thousands, as it is written in Chinese and Japanese. Who reads another language gets it with its zeros. */
const TEN_THOUSANDS = /(?<!\d)(\d+(?:[.,]\d+)?)(萬|万|億|亿)/g

/** `1.500,00`, `1,500.00` and `1 500` are the same number. `03.04.2027` is a day: three numbers. */
function numbersIn(written: string): string[] {
  const parts = written.split(/[.,'’٬٫ \u00a0\u2009\u202f]/)
  const signs = written.match(/[.,'’٬٫ \u00a0\u2009\u202f]/g) ?? []
  const plain = (digits: string): string => digits.replace(/^0+(?=\d)/, '')
  if (parts.length === 1) return [plain(written)]
  const isGroups = (groups: readonly string[]): boolean => groups.every((group) => group.length === 3)
  const last = parts.at(-1)!
  const sign = signs.at(-1)!
  const isAlone = !signs.slice(0, -1).includes(sign)
  // behind a point or a comma that stands there once: 12.5, 1.500,00, 0.125
  if (/[.,٫]/.test(sign) && isAlone && isGroups(parts.slice(1, -1)) && (last.length !== 3 || parts.length > 2 || parts[0] === '0')) {
    const behind = last.replace(/0+$/, '')
    return [`${plain(parts.slice(0, -1).join(''))}${behind === '' ? '' : `.${behind}`}`]
  }
  return isGroups(parts.slice(1)) ? [plain(parts.join(''))] : parts.map(plain)
}

/** Each day in numbers, and how it is written there. */
const daysIn = (text: string): Array<{ key: string; numbers: string; written: string }> =>
  [...withOurDigits(text).matchAll(DAY)].map(([written]) => ({ key: partsOfDay(written).join('/'), numbers: partsOfDay(written).sort().join('/'), written }))

type Fact = { key: string; sign: Sign; written: string }

/** What is compared, each as often as it stands there: how it is known again, whether it is below zero, and how it is written. */
function facts(text: string): Fact[] {
  const found: Fact[] = []
  const take = (from: string, what: RegExp, keys: (written: string) => string[], signOf: (at: number, end: number) => Sign = () => 'plus'): string =>
    from.replace(what, (written, ...more) => {
      const at = more.find((one): one is number => typeof one === 'number')!
      const all = keys(written)
      const sign = all.length === 1 ? signOf(at, at + written.length) : 'plus'
      for (const key of all) found.push({ key, sign, written: sign === 'minus' ? `-${written}` : written })
      return ' '
    })
  /** "-20 % on everything" is "20 % off" in another language. */
  const signIn = (all: string) => (at: number, end: number): Sign => (/^[ \u00a0\u202f]?[%٪％]/.test(all.slice(end, end + 2)) ? 'unclear' : signAt(all, at, end))
  let rest = withOurDigits(text)
  rest = take(rest, SIGN, (sign) => [sign])
  rest = take(rest, ADDRESS, (address) => [address.toLowerCase().replace(/[.,;:!?/]+$/, '')])
  rest = take(rest, CODE, (code) => [code])
  rest = take(rest, DAY, partsOfDay)
  rest = take(rest, TEN_THOUSANDS, (written) => {
    const [, number, sign] = /^(.*)(.)$/u.exec(written)!
    return [String(Math.round(Number(number!.replace(',', '.')) * (/[萬万]/.test(sign!) ? 1e4 : 1e8)))]
  }, signIn(rest))
  take(rest, NUMBER, numbersIn, signIn(rest))
  return found
}

/** More of them nobody reads. */
const MOST = 8
/** A text of this length has more than one sentence, so much less is no other way to say it. */
const LONG = 200
const MUCH_SHORTER = 0.2

export function whatDiffers(text: string, said: string): Differs {
  const [here, there] = [facts(text), facts(said)]
  const without = (all: Fact[], others: Fact[]): string[] => {
    const left = Map.groupBy(others, ({ key }) => key)
    const isThere = ({ key, sign }: Fact): boolean => {
      const same = left.get(key) ?? []
      const exact = same.findLastIndex((one) => one.sign === sign)
      const at = exact >= 0 ? exact : same.findLastIndex((one) => fitsSign(one.sign, sign))
      if (at >= 0) same.splice(at, 1)
      return at >= 0
    }
    // one that says its sign looks first, so that one without takes none away that another needs
    const missing = new Set([...all.filter(({ sign }) => sign !== 'unclear'), ...all.filter(({ sign }) => sign === 'unclear')].filter((fact) => !isThere(fact)))
    return [...new Set(all.filter((fact) => missing.has(fact)).map(({ written }) => written))].slice(0, MOST)
  }
  // 03/04/2027 is the third of April for one reader and the fourth of March for another: with the same numbers in another order it is another day
  const [days, saidDays] = [daysIn(text), daysIn(said)]
  const turned = saidDays.filter(({ key, numbers }) => !days.some((day) => day.key === key) && days.some((day) => day.numbers === numbers))
  const before = days.filter(({ key, numbers }) => turned.some((day) => day.numbers === numbers) && !saidDays.some((day) => day.key === key))
  const and = (found: string[], more: typeof days): string[] => [...new Set([...found, ...more.map(({ written }) => written)])].slice(0, MOST)
  return { missing: and(without(here, there), before), added: and(without(there, here), turned), isShort: text.length >= LONG && said.length < text.length * MUCH_SHORTER }
}
