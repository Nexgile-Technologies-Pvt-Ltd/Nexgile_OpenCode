/**
 * What the owners of two sources have said becomes a draft of a rule for the business map (KDL-5): a file for `ontology/rules`, with the
 * sentence that it comes from. It is only a draft. Somebody puts it into the package and approves it there, and until then it decides nothing.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { writeFile } from '@nexgile/agent-spec/files'
import { DECIMAL_PATTERN } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import type { SourceAnswerRow } from '../store/index.ts'

export interface RuleDraft {
  /** Below the folder of the package. */
  path: string
  text: string
}

/** Null: nobody said which of the two is right, or the answer is from a time in which the value was not kept. */
export function draftOf({ field, between, right, said, at }: SourceAnswerRow): RuleDraft | null {
  const side = between.findIndex(({ key }) => key === right)
  const source = said[side]
  if (source?.value === undefined || source.value === null) return null
  const name = field.split(/[^A-Za-z0-9_]+/).filter(Boolean).at(-1) ?? ''
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return null
  const id = idOf(field)
  const cases = Object.entries(source.holdsFor ?? {})
  const rule = {
    id,
    title: titleOf(field, source.title),
    description: 'Two approved sources said different things. An owner has said that this one is right. Read the quote before you approve the rule.',
    input: { type: 'object', properties: Object.fromEntries(cases.map(([one, values]) => [one, { type: 'string', enum: [...values] }])), ...(cases.length > 0 && { required: cases.map(([one]) => one) }) },
    output: { type: 'object', properties: { [name]: schemaOf(source.value) }, required: [name] },
    table: { rows: [{ id: 'approved', when: Object.fromEntries(cases.map(([one, values]) => [one, [...values]])), then: { [name]: source.value } }] },
    state: 'draft',
    source: { kind: 'document', ref: oneLine(source.address ?? source.title), quote: source.quote },
    owner: source.owner.includes(':') ? source.owner : `role:${source.owner}`,
    valid: { from: at.toISOString().slice(0, 10), until: null },
  }
  // a name or a quote that the format does not take gives no draft, and no file that nobody can read
  const written = writeFile('rules', id, rule)
  return written.ok ? { path: `ontology/rules/${id}.yaml`, text: written.text } : null
}

const oneLine = (text: string): string => startOf(text.replace(/\s+/g, ' ').trim(), 500)
const titleOf = (field: string, title: string): string => startOf(oneLine(`${field}, as "${title}" says`), 100)
const idOf = (field: string): string =>
  field.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'answer'

function schemaOf(value: Json): Record<string, unknown> {
  if (typeof value === 'boolean') return { type: 'boolean' }
  if (typeof value === 'number') return { type: Number.isInteger(value) ? 'integer' : 'number' }
  if (Array.isArray(value)) return { type: 'array', items: schemaOf(value[0] ?? '') }
  if (typeof value === 'object' && value !== null) return { type: 'object', properties: Object.fromEntries(Object.entries(value).map(([name, one]) => [name, schemaOf(one)])) }
  const text = String(value)
  // only what can be compared comes here, and no free text: a text of digits is an amount, also without a point
  const format = DECIMAL_PATTERN.test(text) ? 'decimal' : /^\d{4}-\d{2}-\d{2}$/.test(text) ? 'date' : /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? 'date-time' : null
  return { type: 'string', ...(format && { format }) }
}
