/**
 * How the key of a source becomes the key that all sources share (#2434): `C-004711` of the CRM and `0000004711` of the ERP are both `4711`.
 *
 * It is a short list of things that can be done with a key, and no expression: each database of a customer and our own process have to work it out
 * in exactly the same way, byte for byte. What each of them does stands in `../key-rules`, and the same as SQL in
 * `packages/agent-ontology/src/questions/key-sql.ts`. They are always done in the order in which they stand here.
 */
import { z } from 'zod'
import { keyMaker, readKey } from '../key-rules/index.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, text } from './text.ts'

export const KEY_ONLY = ['digits', 'letters_and_digits'] as const
export type KeyOnly = (typeof KEY_ONLY)[number]

const inQuotes = (value: number) => `A key is a text. Put it in quotes: "${value}".`
const piece = () => text({ max: PACKAGE_LIMITS.keyPiece, lines: 'one', notNumber: inQuotes })
const aPiece = piece()
/** One character that a person sees, such as "-" or "/". A letter with an accent can be two for a computer, and an emoji is two for some databases. */
const sign = () =>
  z
    .string({ error: ({ input }) => (typeof input === 'number' ? inQuotes(input) : undefined) })
    .refine((value) => value.length === 1 && /[^\p{C}\p{M}]/u.test(value) && readKey(value) === value, { error: 'Write one sign that stands in the key, such as "-", "/" or ".".' })
    .meta({ minLength: 1, maxLength: 1 })

const HOW_LONG = `Write "none" to take the zeros in front off, or how long the key is with them: a whole number from 2 to ${PACKAGE_LIMITS.keyZeros}.`

/** What can be done with one key, in this order. */
export const keyRuleFields = {
  capitals: z.literal(true).describe('Small letters count as capital ones: "c-4711" is "C-4711". Only a to z and the letters à to þ of Western Europe. "ß" stays as it is.').optional(),
  strip: piece().describe('What is taken off the beginning, where it stands there: "C-" makes "004711" of "C-004711".').optional(),
  strip_end: piece().describe('What is taken off the end, where it stands there: ".0" makes "4711" of "4711.0".').optional(),
  after: sign().describe('Only what stands behind the first of these signs: "-" makes "4711" of "DE-4711". A key without the sign stays as it is.').optional(),
  before: sign().describe('Only what stands before the first of these signs: "/" makes "4711" of "4711/01". A key without the sign stays as it is.').optional(),
  only: z.enum(KEY_ONLY).describe('"digits": everything but 0 to 9 goes, so "c 4711" is "4711". "letters_and_digits": blanks and signs go, so "AB 47.11" is "AB4711".').optional(),
  zeros: z
    .union([z.literal('none'), z.int().min(2, { error: HOW_LONG }).max(PACKAGE_LIMITS.keyZeros, { error: HOW_LONG })], { error: HOW_LONG })
    .describe('"none": the zeros in front go, so "0000004711" is "4711", and a key of zeros alone is "0". A number: zeros are put in front until the key is so long, so with 10 "4711" is "0000004711".')
    .optional(),
  values: z
    .array(z.strictObject({ from: piece().describe('The key as it is after all that stands above.'), to: piece().describe('What it counts as.') }))
    .min(1)
    .max(PACKAGE_LIMITS.keyValues)
    .describe('A fixed table, for sources that name the same thing differently: [{ from: "D", to: "DE" }]. A key that is not in it stays as it is.')
    .optional(),
}
const rule = z.strictObject(keyRuleFields)
export type KeyRule = z.infer<typeof rule>
export const KeyRuleSchema = rule.superRefine((value, ctx) => keyRuleProblems(value, ctx)).meta({ id: 'KeyRule' })

/** The same for a key of several fields, and beside the field or the fields that hold it. */
export const keyReadingFields = {
  ...keyRuleFields,
  join: text({ max: PACKAGE_LIMITS.keyPiece, lines: 'one', notNumber: inQuotes }).describe('For a key of several fields: what stands between them in the common key: "-" makes "4711-10" of the order "4711" and the position "10". The rule here holds for each of the fields, before they are put together.').optional(),
  by_field: z.record(FieldNameSchema, KeyRuleSchema).describe('For a key of several fields: a rule for one of them alone, in place of the one here.').optional(),
}
export interface KeyReading extends KeyRule {
  join?: string | undefined
  by_field?: Record<string, KeyRule> | undefined
}

export const KEY_RULE_FIELDS = Object.keys(keyRuleFields) as (keyof KeyRule)[]

type Report = Pick<z.core.$RefinementCtx<unknown>, 'addIssue'>
type Path = (string | number)[]

const NEVER_READ = 'No key holds this. Blanks at both ends and signs that nobody sees are left out first, each kind of blank becomes a blank, and other digits become 0 to 9. Write it in this way.'
const isSmall = (text: string): boolean => /[a-zà-öø-þ]/.test(text)
const inCapitals = (text: string): string => text.replace(/[a-zà-öø-þ]/g, (letter) => letter.toUpperCase())

/** What can never work, whatever the keys are. */
function keyRuleProblems(rule: KeyRule, ctx: Report, before: Path = []): void {
  const say = (message: string, ...path: Path) => ctx.addIssue({ code: 'custom', message, path: [...before, ...path], input: undefined })
  if (rule.capitals) {
    for (const part of ['strip', 'strip_end', 'after', 'before'] as const) {
      const text = rule[part]
      if (text !== undefined && isSmall(text)) say(`The key has only capital letters by then, so "${text}" is never there. Write "${inCapitals(text)}".`, part)
    }
  }
  for (const part of ['strip', 'strip_end'] as const) {
    const text = rule[part]
    // what is no piece of a key at all was said already
    if (text === undefined || !aPiece.safeParse(text).success) continue
    const edge = part === 'strip' ? text.trimStart() : text.trimEnd()
    if (edge !== text) say(`A key never ${part === 'strip' ? 'begins' : 'ends'} with a blank, because blanks at both ends are left out first. Write "${edge}".`, part)
    else if (readKey(text) !== text.trim()) say(NEVER_READ, part)
  }
  const { capitals, only, zeros } = rule
  const leaves = keyMaker({ capitals, only, zeros })
  const seen = new Set<string>()
  rule.values?.forEach(({ from, to }, index) => {
    // in some databases "DE " is "DE", and in others it is not
    if (readKey(to) !== to) say(NEVER_READ, 'values', index, 'to')
    if (seen.has(from)) say(`"${from}" stands here twice.`, 'values', index, 'from')
    seen.add(from)
    if (!aPiece.safeParse(from).success) return
    if (readKey(from) !== from) say(NEVER_READ, 'values', index, 'from')
    else if (leaves(from) !== from) say(`The table is looked up last, and the rest of the rule never leaves "${from}"${leaves(from) === null ? '' : `: it makes "${leaves(from)}" of it`}. Write the key as it is then.`, 'values', index, 'from')
  })
}

/** How the fields of a side of a link become the common key of the thing on the other side. */
export const KeyReadingSchema = z.strictObject(keyReadingFields).meta({ id: 'KeyReading' })

/** The same for a key of one or of several fields. */
export function keyReadingProblems(names: readonly string[], reading: KeyReading, ctx: Report, before: Path = []): void {
  const say = (message: string, ...path: Path) => ctx.addIssue({ code: 'custom', message, path: [...before, ...path], input: undefined })
  keyRuleProblems(reading, ctx, before)
  if (names.length > 1 && reading.join === undefined) say('The key has several fields, and nothing says what stands between them in the common key: "1" and "11" would be the same as "11" and "1". Write "join", such as join: "-".', 'join')
  const { join } = reading
  if (join !== undefined && /^[0-9]+$/.test(join)) say(`Nobody can tell "${join}" from the digits of the keys: "1" and "${join}1" would be the same as "1${join}" and "1". Write a sign that stands in none of them, such as join: "-".`, 'join')
  // a blank is a sign too, and both sides of it are read
  else if (join !== undefined && readKey(`|${join}|`) !== `|${join}|`) say('This holds a sign that no key has, or a blank that nobody sees as one. Write a sign of the keyboard, such as join: "-".', 'join')
  if (names.length === 1) {
    if (reading.join !== undefined) say('The key has one field, so there is nothing to put together. Take "join" out.', 'join')
    if (reading.by_field !== undefined) say('The key has one field, and its rule stands beside it. Take "by_field" out.', 'by_field')
  } else {
    for (const name of Object.keys(reading.by_field ?? {})) if (!names.includes(name)) say(`"${name}" is no field of this key. Write one of ${names.map((one) => `"${one}"`).join(', ')}.`, 'by_field', name)
  }
}
