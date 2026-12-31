/**
 * Examples for the OpenAPI document (OPN-1), made from the JSON schemas of a route: each value fits its schema, and the same schema always
 * gives the same one. A name says more than a type, so the values come from `VALUES` by the name of the field, and then from the shape of the
 * text. What only a rule in the code knows, such as two fields that have to fit to each other, stands with the route itself
 * (`../studio/programs/words.ts`).
 */

type JsonSchema = Record<string, unknown>
type Side = 'request' | 'answer'

const HEX = '3f1c8a5b7d2e9046c1a8f53b6e0d7294a5c38b1f6e92d07458ab3c61f0e7d294'
const AT = '2026-12-28T09:30:00.000Z'

/** Natural values by the name of a field, the best one first. One is taken only where the schema allows it. */
const VALUES: Readonly<Record<string, readonly unknown[]>> = {
  id: ['refund-allowed', 'refund'], name: ['refund', 'Refund'], title: ['Refunds'], description: ['Pays money back after a complaint.'], message: ['Build 4711: a lower limit'],
  words: ['A lower limit for refunds.'], reason: ['The auditors read it until Friday.'], note: ['Asked by the finance team.'], text: ['Only a paid invoice can be refunded.'], token: ['build-server'],
  path: ['ontology/rules/refund-allowed.yaml'], file: ['ontology/rules/refund-allowed.yaml'], version: ['1.4.0', 13], package: ['refund'], area: ['finance'], workflow: ['refund'], agent: ['letter-reader'],
  step: ['read-letter'], judge: ['friendly-answer'], model: ['careful-1'], role: ['role:finance-head'], owner: ['role:finance-head'], ownerId: ['finance-head'], person: ['person:eddie.editor@acme.test'],
  digest: [HEX, `sha256:${HEX}`], of: [`sha256:${HEX}`], class: ['complaint'], score: ['0.92'], sha256: [HEX], commit: [HEX.slice(0, 40)], keyId: [HEX], costUsd: ['0.0142'], currency: ['EUR'], address: ['https://agents.example.test/refund'],
  cardAddress: ['https://agents.example.test/.well-known/agent-card.json'], url: ['https://git.example.test/acme/refund'], fullName: ['acme/refund'], branch: ['main'], provider: ['github'],
  content: ['id: refund-allowed\ntitle: When a refund is allowed\n', 'aWQ6IHJlZnVuZC1hbGxvd2VkCg=='], search: ['refund'], tag: ['finance'], tags: ['finance'], key: ['refund-allowed'], code: ['missing'],
  fix: ['Add the field "owner" to ontology/rules/refund-allowed.yaml.'], platform: ['A platform of our partner'], purpose: ['Answers questions about invoices.'], sees: ['Invoices of the last two years.'],
  ref: ['refund-policy.pdf'], field: ['amount'], column: ['Amount'], value: ['1200.00'], day: ['2026-12-28'], month: ['2026-12'], email: ['eddie.editor@acme.test'], runtime: ['Finance'], project: ['Refunds'], folder: ['Finance'], group: ['Finance'],
  excerpt: ['Thank you for your letter.'], answerId: ['answer-1'], caseId: ['small-refund'], caseTitle: ['A small refund'], ranIn: ['nexgile-agents 0.1.0'], entry: ['rule/refund-allowed'], base: [12, '12'], projectVersion: [13],
  files: [14], sizeBytes: [18_204], bytes: [18_204], total: [1], limit: [50], number: [3], runs: [42], count: [1], line: [14], cases: [12], days: [90], place: ['page 2'], part: ['rules'], method: ['GET'],
}
/** Fields that are null most of the time: what did not happen, and what nobody set. */
const OFTEN_NULL = /^(?:deleted|deletedAt|goneAt|replaced|replacedAt|takenBack|takenBackAt|withdrawn|refused|problem|failed|retryAt|next|joined|restoredFrom|decidedAt|endedAt|told|unreadable|contractUntil)$/
const OFTEN_TRUE = /^(?:isThere|isOver|isReached|isThis|ok|saved|fits|passed)$/

/** Lists that are empty when all is well. */
const OFTEN_EMPTY = /^(?:reasons|exceptions|notPassed|notGood|reserves|warned|problems|unreadable|older|left)$/
/** What a name means within the field around it. */
const WITHIN: ReadonlyArray<{ around: RegExp; values: Readonly<Record<string, string>> }> = [
  { around: /By$|^(?:by|author|who|person|people|approvers|editors|owner)$/, values: { name: 'Eddie Editor' } },
  { around: /^runtimes?$/, values: { name: 'Finance, test machine' } },
  { around: /^(?:findings|mistakes|needs|needsForTests|problems|files)$/, values: { message: 'The field "owner" is missing.' } },
  { around: /^rules$/, values: { message: 'Every case that has to pass did so in every run (12 cases).' } },
]

const isGroup = (value: unknown): value is JsonSchema => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The same id for the same name everywhere in the document. */
function idFor(name: string): string {
  let sum = 0
  for (const sign of name) sum = (sum * 31 + sign.charCodeAt(0)) % 0xffffffff
  const hex = sum.toString(16).padStart(8, '0')
  return `01a2b3c4-7a10-7${hex.slice(0, 3)}-8${hex.slice(3, 6)}-${hex.slice(6)}${hex}00`
}

function textFits(text: string, { pattern, minLength = 0, maxLength = Infinity }: { pattern?: string; minLength?: number; maxLength?: number }): boolean {
  return text.length >= minLength && text.length <= maxLength && (pattern === undefined || new RegExp(pattern, 'u').test(text))
}

function textFor(schema: JsonSchema, name: string, around: string): string | undefined {
  const within = WITHIN.find((one) => one.around.test(around))?.values[name]
  const shapes: Record<string, string> = { uuid: idFor(name === 'id' ? around : name), 'date-time': AT, date: '2026-12-28', email: 'eddie.editor@acme.test', uri: 'https://agents.example.test/refund', base64: 'aWQ6IHJlZnVuZAo=' }
  const ofShape = shapes[String(schema.format)]
  const choices = [...(ofShape === undefined ? [] : [ofShape]), ...(within === undefined ? [] : [within]), ...(VALUES[name] ?? []), 'refund', 'Refunds', '12', HEX.slice(0, 16), HEX, 'https://agents.example.test/refund', 'aWQ6IHJlZnVuZAo=', '1.2', '2026-12-28', '2026-12']
  return choices.find((choice): choice is string => typeof choice === 'string' && textFits(choice, schema))
}

function numberFor(schema: JsonSchema, name: string): number {
  const least = (schema.minimum ?? (schema.exclusiveMinimum === undefined ? 0 : Number(schema.exclusiveMinimum) + 1)) as number
  const most = (schema.maximum ?? Infinity) as number
  const wanted = VALUES[name]?.find((value): value is number => typeof value === 'number') ?? Math.max(least, 1)
  return Math.min(Math.max(wanted, least), most)
}

/** Nothing fits a value: the whole example is left out. */
class NoExample extends Error {}

/** `around`: the name of the field in which this one stands. */
function valueFor(schema: JsonSchema, name: string, side: Side, around = ''): unknown {
  if ('const' in schema) return schema.const
  if (side === 'request' && 'default' in schema) return schema.default
  if (Array.isArray(schema.enum)) return schema.enum[0]
  const choices = (schema.anyOf ?? schema.oneOf) as JsonSchema[] | undefined
  if (choices) {
    const isNull = (one: JsonSchema) => one.type === 'null'
    if (choices.some(isNull) && OFTEN_NULL.test(name)) return null
    return valueFor(choices.find((one) => !isNull(one)) ?? choices[0]!, name, side, around)
  }
  if (Array.isArray(schema.allOf)) return Object.assign({}, ...(schema.allOf as JsonSchema[]).map((one) => valueFor(one, name, side, around)))
  if (Array.isArray(schema.type)) {
    if (schema.type.includes('null') && OFTEN_NULL.test(name)) return null
    return valueFor({ ...schema, type: schema.type.find((one) => one !== 'null') }, name, side, around)
  }
  switch (schema.type) {
    case 'string': {
      const text = textFor(schema, name, around)
      if (text === undefined) throw new NoExample(`Nothing in VALUES fits the text "${name}" (${JSON.stringify(schema)}).`)
      return text
    }
    case 'integer':
    case 'number': return numberFor(schema, name)
    case 'boolean': return OFTEN_TRUE.test(name)
    case 'null': return null
    case 'array': return listFor(schema, name, side)
    case 'object': return groupFor(schema, name, side)
    default: return VALUES[name]?.[0] ?? 'refund'
  }
}

function listFor(schema: JsonSchema, name: string, side: Side): unknown[] {
  const parts = schema.prefixItems as JsonSchema[] | undefined
  if (parts) return parts.map((one) => valueFor(one, name, side))
  if (!isGroup(schema.items) || schema.maxItems === 0 || (side === 'answer' && OFTEN_EMPTY.test(name) && !schema.minItems)) return []
  const one = valueFor(schema.items, name, side)
  // more of them only where the schema wants more, and they are the same then
  return Array.from({ length: Math.max(1, Number(schema.minItems ?? 1)) }, () => one)
}

function groupFor(schema: JsonSchema, name: string, side: Side): Record<string, unknown> {
  const fields = (schema.properties ?? {}) as Record<string, JsonSchema>
  const needed = new Set((schema.required as string[] | undefined) ?? [])
  const group = Object.fromEntries(Object.entries(fields).flatMap(([field, of]) => (needed.has(field) ? [[field, valueFor(of, field, side, name)]] : [])))
  // a list by names, such as the values of a try
  if (Object.keys(fields).length === 0 && isGroup(schema.additionalProperties)) {
    const names = isGroup(schema.propertyNames) ? schema.propertyNames : {}
    const key = ['amount', 'refund-allowed', HEX].find((one) => textFits(one, names))
    // a list by the words of an enum, such as how many there are of each state, has all of them
    for (const one of Array.isArray(names.enum) ? names.enum.map(String) : key === undefined ? [] : [key]) group[one] = valueFor(schema.additionalProperties, one === 'amount' ? 'value' : name, side)
  }
  return group
}

/** An example of this schema, or undefined when nothing here fits one of its texts. */
export function exampleFor(schema: JsonSchema, name: string, side: Side): unknown {
  try {
    return valueFor(schema, name, side)
  } catch (error) {
    if (error instanceof NoExample) return undefined
    throw error
  }
}
