/**
 * "How many claims came within 14 days after the order had left us?" counted as all claims, and "L-20: pieces in stock?" as the whole stock: a small model leaves out a condition now and then, and the
 * number looks right (#2478). What a question says in digits is found again in the query, or in the line of the map about a number of the company that the query uses.
 */
import { GivenNumbers, plainDigits, writtenShort } from '@nexgile/shared/databases/given-numbers'

/** `L-20`, `C4711`, `INV-2026-001`. Not the quarter, the half, the week or the year of somebody who counts in such, and no "B2B". */
const A_CODE = /(?<![\p{L}\p{N}._-])(?!(?:[qhtsw]|[kcs]w|[fgc][yj])[-_]?\d)\p{L}{1,6}(?:[-_]\d|\d\d)[\p{L}\p{N}]*(?:[-_][\p{L}\p{N}]+)*/giu
/** `10,000`, `10.000`, `10 000` and `4711`. Not a year, a day or a part of one. */
const A_LONG_NUMBER = /(?<![\p{L}\p{N}.,/_-]|\d )(?:\d{1,3}(?:[.,’' ]\d{3})+|(?!(?:19|20)\d\d(?!\d))\d{4,})(?![\p{L}\p{N}/_-]|[.,]\d)/gu
const UNITS = [
  { days: [1 / 24, 1 / 24], each: null, words: 'hours?|stunden?|heures?|horas?|or[ae]' }, { days: [1, 1], each: null, words: 'days?|tag(?:en?)?|jours?|d[ií]as?|giorn[io]' },
  { days: [7, 7], each: null, words: 'weeks?|wochen?|semaines?|semanas?|settiman[ae]' }, { days: [28, 31], each: /\b\d{4}-\d\d/g, words: 'months?|monaten?|mois|mes(?:es)?|mes[ei]' }, { days: [365, 366], each: /\b(?:19|20)\d\d/g, words: 'years?|jahren?|ans?|années?|años?|anos?|ann[io]' },
] as const
/** From two on, as one language after the other says it. */
const IN_WORDS = ['two zwei deux dos due dois duas', 'three drei trois tres tre três', 'four vier quatre cuatro quattro quatro', 'five fünf cinq cinco cinque', 'six sechs seis sei', 'seven sieben sept siete sette sete', 'eight acht huit ocho otto oito', 'nine neun neuf nueve nove', 'ten zehn dix diez dieci dez'].map((words) => words.split(' '))
const A_SPAN = new RegExp(`(?<![\\p{L}\\p{N}.,-])(\\d{1,3}|${IN_WORDS.flat().join('|')})[ -](?:${UNITS.map(({ words }) => `(${words})`).join('|')})(?![\\p{L}\\p{N}])`, 'giu')

/** The digits in a text, each group without what stands between thousands and without the zeros before it: `'000020'` is the 20 of L-20, and 2026 has none. */
const digitsIn = (text: string): Set<string> => new Set((text.replace(/(?<=\d)[.,’' ](?=\d{3}(?!\d))/g, '').match(/\d+/g) ?? []).map((one) => one.replace(/^0+(?=\d)/, '')))
const dayOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000

/** What the question says and the query does not, as it was said. `lines`: what the map says of the numbers of the company that the query uses. Null: nothing. */
export function notWritten(asked: string, query: string, lines: readonly string[], today: string): { said: string; is: 'code' | 'number' | 'span' } | null {
  const question = plainDigits(asked).replace(/\s+/g, ' ')
  const written = digitsIn([query, ...lines].join('\n'))
  for (const [is, pattern] of [['code', A_CODE], ['number', A_LONG_NUMBER]] as const) {
    for (const [said] of question.matchAll(pattern)) if (![...digitsIn(said)].every((one) => written.has(one))) return { said, is }
  }
  // "above 2 million" is 2000000 in the query. What a number of the company counts for each thousand can stand in its line in words
  const given = new GivenNumbers().text(lines.join('\n'))
  for (const [one] of query.matchAll(/\d+(?:\.\d+)?/g)) given.number(one)
  for (const { written: said, values } of writtenShort(question)) if (!values.some(given.gave)) return { said, is: 'number' }
  // the days of a query can be worked out already: `during('2026-07-05 to 2026-12-31')` are the last 180 days
  const days = [today, ...(query.match(/\d{4}-\d\d-\d\d/g) ?? [])].map(dayOf).filter(Number.isFinite)
  const spans = days.flatMap((one, at) => days.slice(at + 1).map((other) => Math.abs(one - other)))
  for (const [said, count, ...units] of question.matchAll(A_SPAN)) {
    const many = /\d/.test(count!) ? Number(count) : IN_WORDS.findIndex((words) => words.includes(count!.toLowerCase())) + 2
    const { days: [least, most], each } = UNITS[units.findIndex((unit) => unit !== undefined)]!
    // "in each of the three years" has each year written by itself
    const isWritten = many < 2 || written.has(String(many)) || (least === most && written.has(String(many * least))) || (least === 365 && written.has(String(many * 12))) || new Set(each && query.match(each)).size >= many
      || spans.some((span) => span >= many * least - 1 && span <= many * most + 1)
    if (!isWritten) return { said, is: 'span' }
  }
  return null
}

/**
 * "For which regions is the turnover above a million?" and for none of them: no line comes back, and "none" is the answer. A model that only reads that there is no number leaves the condition out and
 * shows all of them, or says that the sources know nothing about it. Empty: nothing in the statement chooses among lines.
 */
export const noneFits = (statement: string, count: string): string => (!/\bhaving\b/i.test(statement.replace(/'(?:[^']|'')*'/g, "''")) ? ''
  : ` No line passes HAVING, and that can be the answer: there is none. When each condition says what the question says, also in the unit of its number, ${count}, and say in unit what one line stands for, such as "regions": the card then says 0. Never leave the condition out in place of that: the card would show those that do not fit.`)
