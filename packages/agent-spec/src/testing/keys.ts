/** Made-up keys of customers as systems hold them, and made-up rules for them, for the tests that hold our own process and each database against each other (#2434). */
import { BLANKS, LONGEST_KEY, OTHER_DIGITS, SIGNS, UNSEEN } from '../key-rules/index.ts'
import { KeyRuleSchema, type KeyRule } from '../schema/key-rules.ts'
import type { Random } from './made-up.ts'

const FRONT = ['C-', 'c-', 'C', 'DE-', 'K', '00', 'C-C-', ' ', '--', 'ß', 'Ä', '(', '%', "'"]
const END = ['.0', '/01', '-X', ' ', '0', '.', '/', 'ÿ', '_', '"']
/** What a program between two systems can take for something else. */
const ODD = ["O'Hara", '\\', '\\1', '$1', '$&', '%_%', "'; drop table x; --", '{{a}}', ':p1', '?', '@p1', '&amp;', '<b>', 'null', 'NULL', '[^0]', '^', '.', '京4', 'İı', 'ﬁ', 'e\u0301', 'Å', '😀', '👩‍🔬', '\u00a04711', '٤٧١١', '４７１１', 'é'.normalize('NFD')]

const digitsOf = (random: Random, length: number): string => Array.from({ length }, () => String(random.below(10))).join('')
const signFrom = (random: Random, from: string): string => from[random.below(from.length)]!

/** As a system would hold it: most are usual, and each third one has something in it that a person does not see or does not expect. */
export function keyText(random: Random): string {
  const { below, pick } = random
  let text = '0'.repeat(below(3) === 0 ? below(9) : 0) + digitsOf(random, below(8))
  if (below(2) === 0) text = pick(FRONT) + text
  if (below(3) === 0) text += pick(END)
  if (below(8) === 0) text = pick(ODD) + text
  if (below(8) === 0) text += pick(ODD)
  if (below(3) === 0) {
    const at = below(text.length + 1)
    // in PostgreSQL and Redshift no text has the sign 0
    const sign = pick([...BLANKS, ...UNSEEN.slice(1), ...OTHER_DIGITS, ...SIGNS, 'x', 'X', 'þ', 'Þ'])
    text = text.slice(0, at) + sign.repeat(1 + below(2)) + text.slice(at)
  }
  // half of an emoji is no text, and no system keeps one
  return text.toWellFormed()
}

/** The corners: nothing, zeros alone, the longest key and one that is longer, with blanks behind it or in front. */
export const CORNER_KEYS: readonly string[] = [
  '', ' ', '\t', '\u00a0', '\u200b', '0', '00', '0000000000', ' 0 ', 'C-', 'C- ', 'c-', 'C-C-1', 'C- 4711', '-', '--', '/', 'a/', '/a', '-4711', '4711-', '-0', '4711.00', '.5', '1e3', 'ÿß', 'straße', 'STRASSE', 'i', 'ı', 'İ', 'I',
  '9'.repeat(LONGEST_KEY - 1), '9'.repeat(LONGEST_KEY), '9'.repeat(LONGEST_KEY + 1), `${'9'.repeat(LONGEST_KEY)}   `, `   ${'9'.repeat(LONGEST_KEY - 3)}`, `   ${'9'.repeat(LONGEST_KEY - 2)}`, '😀'.repeat(LONGEST_KEY / 2), '😀'.repeat(LONGEST_KEY / 2 + 20),
]
export const keyTexts = (random: Random, count: number): string[] => [...CORNER_KEYS, ...Array.from({ length: Math.max(0, count - CORNER_KEYS.length) }, () => keyText(random))]

/** Each step alone, and the rules of the examples. */
export const USUAL_RULES: readonly KeyRule[] = [
  {}, { capitals: true }, { strip: 'C-' }, { strip: 'K' }, { strip_end: '.0' }, { strip_end: '/01' }, { after: '-' }, { before: '/' }, { before: '-' }, { only: 'digits' }, { only: 'letters_and_digits' }, { zeros: 'none' }, { zeros: 10 }, { zeros: 2 }, { zeros: 40 },
  { values: [{ from: '0', to: 'nothing' }, { from: 'C-', to: "O'Hara \\1 $1" }] }, { strip: 'C-', zeros: 'none' }, { capitals: true, strip: 'C-', strip_end: '.0', only: 'digits', zeros: 'none' }, { only: 'digits', zeros: 10 },
  { capitals: true, strip: 'C', strip_end: 'X', after: '-', before: '/', only: 'letters_and_digits', zeros: 'none', values: [{ from: '1', to: 'ONE' }, { from: '0', to: 'ß' }] },
]

/** A rule that the format takes. */
export function keyRule(random: Random): KeyRule {
  const { below, pick } = random
  const some = <T>(one: () => T): T | undefined => (below(3) === 0 ? one() : undefined)
  for (;;) {
    const rule = {
      capitals: some(() => true as const), strip: some(() => pick(FRONT)), strip_end: some(() => pick(END)), after: some(() => pick(['-', '/', '.', '0', "'", '%', 'C', '_'])), before: some(() => pick(['-', '/', '.', '7', '\\', '%', 'X', '?'])),
      only: some(() => pick(['digits', 'letters_and_digits'] as const)), zeros: some(() => pick(['none', 2, 6, 10, 40] as const)),
      values: some(() => [...new Set(Array.from({ length: 1 + below(4) }, () => (below(2) === 0 ? digitsOf(random, 1) : pick(ODD))))].map((from) => ({ from, to: pick(ODD) }))),
    }
    const read = KeyRuleSchema.safeParse(Object.fromEntries(Object.entries(rule).filter(([, value]) => value !== undefined)))
    if (read.success) return read.data
  }
}
export const keyRules = (random: Random, count: number): KeyRule[] => [...USUAL_RULES, ...Array.from({ length: Math.max(0, count - USUAL_RULES.length) }, () => keyRule(random))]

/** A rule whose table of values has as many entries as the format takes. */
export const tableOf = (count: number): KeyRule => ({ zeros: 'none', values: Array.from({ length: count }, (_, at) => ({ from: String(at + 1), to: `T${at + 1}` })) })
