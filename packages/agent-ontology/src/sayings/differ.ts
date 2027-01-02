/**
 * Whether two sentences about the same word say the same, as far as a program can tell without guessing: "90 days" here and "12 months" there, "net" here and "gross" there, "without
 * returns" here and "with returns" there. Everything else is for a model, or for a person.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { amountsIn, type WrittenAmount } from '../from-documents/amounts.ts'
import { isSameWord, wordsOf } from './words.ts'

/** `by`: the words of the second sentence that say something else. */
export type Compared = { is: 'same' } | { is: 'differs'; by: string }

/** Days of each length of time. Three months and 90 days are as good as the same. */
const DAYS: Readonly<Record<string, number>> = { minutes: 1 / 1_440, hours: 1 / 24, days: 1, weeks: 7, months: 365 / 12, quarters: 365 / 4, years: 365 }
const AS_GOOD_AS = 0.05

interface Amount { of: string; value: number; text: string }
const isNumber = ({ text }: WrittenAmount): boolean => /\d/.test(text)
function amountsOf(text: string): Amount[] {
  return amountsIn(text).flatMap((one): Amount[] => {
    const value = Number(one.value)
    if (one.article || one.unsure || !Number.isFinite(value)) return []
    if (one.unit !== null) return [Object.hasOwn(DAYS, one.unit) ? { of: 'time', value: value * DAYS[one.unit]!, text: one.text } : { of: one.unit, value, text: one.text }]
    // a number alone counts something: "more than 5 orders". A year, a day of a month and a name with a number in it do not.
    const [counted] = /^\s+\p{L}[\p{L}-]{2,}/u.exec(text.slice(one.to)) ?? []
    const isDate = /^(?:19|20)\d\d$/.test(one.value) || /(?:\d\.\s?|[/-])$/.test(text.slice(0, one.from)) || MONTH.test(counted ?? '')
    return isNumber(one) && counted !== undefined && !isDate ? [{ of: `count ${wordsOf(counted)[0] ?? ''}`, value, text: `${one.text}${counted}` }] : []
  })
}
const MONTH = /^\s+(?:jan|feb|m[aä]r|apr|ma[iy]|jun|jul|aug|sep|okt|oct|nov|de[cz])/iu
const isAsGood = (one: number, other: number): boolean => Math.abs(one - other) <= AS_GOOD_AS * Math.max(Math.abs(one), Math.abs(other))

/** Pairs of words of which a sentence about a number means one or the other. */
const SIDES: readonly (readonly [RegExp, RegExp])[] = [
  [/(?<!\p{L})(?:net|netto|nette?)(?!\p{L})/iu, /(?<!\p{L})(?:gross|brutto|brute?)(?!\p{L})/iu],
]
/** What counts and what does not: "without returns", "including returns". */
const WITHOUT = /(?<!\p{L})(?:without|excluding|except(?: for)?|not counting|minus|ohne|au(?:ß|ss)er|exklusive|sans|hors)\s+(?:(?:the|any|our|all|die|der|den|das|alle|unsere|les|la|le)\s+)?(\p{L}[\p{L}-]{2,}(?:\s+\p{L}[\p{L}-]{2,})?)/giu
const WITH = /(?<!\p{L})(?:with|including|also|even|plus|mit|inklusive|einschlie(?:ß|ss)lich|auch|samt|avec|y compris)\s+(?:(?:the|any|our|all|die|der|den|das|alle|unsere|les|la|le)\s+)?(\p{L}[\p{L}-]{2,}(?:\s+\p{L}[\p{L}-]{2,})?)/giu
const named = (text: string, form: RegExp): { thing: string; text: string }[] => [...text.matchAll(form)].map((match) => ({ thing: match[1]!, text: match[0] }))
const sharesWord = (one: string, other: string): boolean => wordsOf(one).some((word) => word.length > 2 && wordsOf(other).some((two) => isSameWord(word, two)))

/** What `second` says otherwise than `first`, or null when a program cannot tell. */
function differenceIn(first: string, second: string): string | null {
  const [mine, theirs] = [amountsOf(first), amountsOf(second)]
  for (const of of new Set(theirs.map((one) => one.of))) {
    const [here, there] = [mine.filter((one) => one.of === of), theirs.filter((one) => one.of === of)]
    if (here.length === 0) continue
    const other = there.find((one) => !here.some(({ value }) => isAsGood(value, one.value)))
    // with several amounts on one side, one of them can be about something that the other sentence leaves out
    if (other && here.every((one) => !there.some(({ value }) => isAsGood(value, one.value)))) return other.text
  }
  for (const [one, two] of SIDES) {
    for (const [left, right] of [[one, two], [two, one]] as const) {
      const said = right.exec(second)
      if (left.test(first) && !right.test(first) && said && !left.test(second)) return said[0]
    }
  }
  const [out, counted] = [named(first, WITHOUT), named(first, WITH)]
  const against = named(second, WITH).find(({ thing }) => out.some((one) => sharesWord(one.thing, thing))) ?? named(second, WITHOUT).find(({ thing }) => counted.some((one) => sharesWord(one.thing, thing)))
  return against?.text ?? null
}

/** Words that change nothing when they are there or not. */
const SMALL: ReadonlySet<string> = new Set('a an the is are of to who whom that which one someone somebody ein eine einer einem einen der die das den dem des ist sind wer le la les un une est qui'.split(' '))
const core = (text: string): string => wordsOf(text).filter((word) => !SMALL.has(word)).join(' ')

/** Null: nobody can say it without knowing what the words mean. */
export function compareTexts(first: string, second: string): Compared | null {
  if (core(first) === core(second)) return { is: 'same' }
  const by = differenceIn(first, second)
  return by === null ? null : { is: 'differs', by: startOf(by.replace(/\s+/g, ' ').trim(), 120) }
}

/** The words of `second` that say something else than `first`. Null: they say the same, or a program cannot tell. */
export function otherMeaning(first: string, second: string): string | null {
  const compared = compareTexts(first, second)
  return compared?.is === 'differs' ? compared.by : null
}
