/** A number that its source does not keep in full, such as whole cents (docs/agents/questions.md, "Cents and thousands"): what the form offers, and what a column becomes. */
import type { KeptIn } from '@nexgile/agent-spec/schema'
import type { Fields } from './form-parts'

/** What people meet most often comes first. */
const WAYS = ['hundredths', 'minor_units', 'thousands', 'millions', 'billions', 'ten_thousands', 'hundred_millions', 'hundred_thousands', 'ten_millions', 'hundreds', 'thousandths', 'ten_thousandths', 'millionths'] as const satisfies readonly KeptIn[]

/** None: a text, a day, a choice of a few numbers, and what is counted in kilograms. The smallest coin is one only where somebody has said the currency, or the column beside it with the one of each row. */
export function waysOfKeeping({ type, format, enum: choices, currency, currency_field: holder, unit, unit_field: unitHolder, kept_in: now }: Fields): readonly KeptIn[] {
  if (!(type === 'integer' || (type === 'string' && format === 'decimal')) || choices !== undefined || (now === undefined && [unit, unitHolder].some((one) => one !== undefined))) return []
  const hasCoin = currency !== undefined || (typeof holder === 'string' && !holder.includes('.')) || now === 'minor_units'
  return WAYS.filter((way) => way !== 'minor_units' || hasCoin)
}

/** What only a whole number of the source says: how small and large it is, and examples of it. */
const OF_SOURCE = new Set(['type', 'format', 'minimum', 'maximum', 'examples', 'value_words', 'kept_in'])

/** The column with its numbers in full. They can have something behind their point then, also where the source keeps whole ones. `before`: what it was before somebody said it. */
export function withKeeping(field: Fields, way: string | null, before: Fields | null): Record<string, unknown> {
  const own = Object.entries(field).filter(([name]) => !OF_SOURCE.has(name))
  if (way !== null) return { ...Object.fromEntries(own), type: 'string', format: 'decimal', kept_in: way }
  if (before) return Object.fromEntries([...own, ...Object.entries(before).filter(([name]) => OF_SOURCE.has(name) && name !== 'kept_in')])
  const { kept_in: _way, ...others } = field
  return others
}
