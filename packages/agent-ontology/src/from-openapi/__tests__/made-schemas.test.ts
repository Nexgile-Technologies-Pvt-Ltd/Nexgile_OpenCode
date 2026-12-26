/**
 * Made-up schemas of a service against their drafts, in both directions: a draft takes every answer that its schema allows, and the service
 * takes everything that a draft lets through. Where the draft can hold only one of several kinds, or says in words what is not possible, it
 * may be another one. To try more: `MADE_SCHEMAS=1000-9000 bun test src/from-openapi/__tests__/made-schemas.test.ts`.
 */
import { expect, test } from 'bun:test'
import { checkData, type DataSchema, DataSchemaSchema, fitData, sentData } from '@nexgile/agent-spec/schema'
import { type Random, randomFrom } from '../../__tests__/random.ts'
import { type Fields, field, fieldsOf, listOf, textOf, type Value } from '../file.ts'
import { shapeOf } from '../shapes.ts'

const [FIRST = 1, LAST = FIRST === 1 ? 600 : FIRST] = (process.env.MADE_SCHEMAS ?? '').split('-').filter(Boolean).map(Number)
const VALUES: Value[] = ['', 'a', 'b', 'ab', 'abc', 'abcd', '1.00', '0.5', '12.34', '2027-01-31', 'mia@acme.test', -2, -1, 0, 1, 2, 3, 4, 5, 6, 100, 0.5, 1.5, 2.25, 9.99, true, false, null]
const NAMES = ['a', 'b', 'amount', 'currency']
const REFERENCE = '#/components/schemas/'

/** Whether a value is one that the schema allows, as JSON Schema says it. Null is one too where OpenAPI 3.0 says `nullable`. */
function allows(schema: Value | undefined, value: Value, root: Fields): boolean {
  const of = (name: string) => field(schema, name)
  const [limit, inner] = [(name: string) => (typeof of(name) === 'number' ? (of(name) as number) : undefined), (one: Value) => allows(one, value, root)]
  const reference = textOf(of('$ref'))
  if (reference !== null && !inner(root[reference.slice(REFERENCE.length)]!)) return false
  if (!listOf(of('allOf')).every(inner) || (of('anyOf') !== undefined && !listOf(of('anyOf')).some(inner)) || (of('oneOf') !== undefined && !listOf(of('oneOf')).some(inner))) return false
  if (value === null && of('nullable') === true) return true
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value
  const types = [of('type') ?? []].flat()
  if (types.length > 0 && !types.includes(kind) && !(kind === 'integer' && types.includes('number'))) return false
  if (of('enum') !== undefined && !listOf(of('enum')).includes(value)) return false
  if (of('const') !== undefined && of('const') !== value) return false
  const within = (size: number, least: string, most: string) => size >= (limit(least) ?? -Infinity) && size <= (limit(most) ?? Infinity)
  if (typeof value === 'string' && !within(value.length, 'minLength', 'maxLength')) return false
  if (typeof value === 'number' && !within(value, 'minimum', 'maximum')) return false
  if (Array.isArray(value) && !within(value.length, 'minItems', 'maxItems')) return false
  if (typeof value === 'number') {
    if (value <= (limit('exclusiveMinimum') ?? -Infinity) || value >= (limit('exclusiveMaximum') ?? Infinity)) return false
    if ((of('exclusiveMinimum') === true && value === limit('minimum')) || (of('exclusiveMaximum') === true && value === limit('maximum'))) return false
  }
  if (typeof value === 'string') {
    if (!new RegExp(textOf(of('pattern')) ?? '').test(value)) return false
    const format = { date: /^\d{4}-\d\d-\d\d$/, email: /@/ }[textOf(of('format')) ?? '']
    if (format && !format.test(value)) return false
  }
  if (Array.isArray(value)) return value.every((one) => allows(of('items'), one, root))
  const [fields, properties] = [fieldsOf(value), fieldsOf(of('properties'))]
  if (!fields || !properties) return true
  return listOf(of('required')).every((name) => Object.hasOwn(fields, name as string)) && Object.entries(fields).every(([name, one]) => name === 'unknown' || (Object.hasOwn(properties, name) && allows(properties[name], one, root)))
}

class Made {
  private readonly random: Random
  constructor(seed: number, private readonly hasAlternatives: boolean) { this.random = randomFrom(seed) }

  private one<T>(list: ReadonlyArray<() => T>): T { return this.random.one(list)() }
  private sometimes(fields: Fields): Fields { return this.random.below(3) === 0 ? fields : {} }

  schema(depth: number): Fields {
    if (depth === 0 || this.random.below(5) < 2) return this.scalar()
    const inner = () => this.schema(depth - 1)
    return this.one<Fields>([
      () => this.group(inner), () => this.group(inner), () => this.orNothing({ type: 'array', items: inner(), ...this.sometimes({ minItems: this.random.below(3) }), ...this.sometimes({ maxItems: 2 + this.random.below(2) }) }),
      () => ({ [this.random.one(['oneOf', 'anyOf'])]: [inner(), this.random.one<Fields>([{ type: 'null' }, { enum: [null] }, { const: null }])] }),
      () => ({ $ref: `${REFERENCE}${this.random.one(['Text', 'Maybe'])}` }),
      () => ({ allOf: [inner(), { description: 'More about it.' }] }),
      () => ({ allOf: [this.limited(), this.limited()] }),
      () => (this.hasAlternatives ? { [this.random.one(['oneOf', 'anyOf'])]: Array.from({ length: 2 + this.random.below(2) }, inner) } : inner()),
    ])
  }

  group(inner: () => Fields): Fields {
    const names = NAMES.filter(() => this.random.below(2) === 0)
    return this.orNothing({ type: 'object', properties: Object.fromEntries((names.length > 0 ? names : ['a']).map((name) => [name, inner()])), required: names.filter(() => this.random.below(2) === 0) })
  }

  private orNothing(schema: Fields): Fields {
    const [choices, how] = [field(schema, 'enum'), this.random.below(8)]
    const more: Fields = choices === undefined ? {} : { enum: [...listOf(choices), null] }
    return how === 0 ? { ...schema, nullable: true, ...more } : how === 1 ? { ...schema, type: [field(schema, 'type')!, 'null'], ...more } : schema
  }

  private limited(): Fields {
    const [least, most] = [this.random.below(3), 4 + this.random.below(3)]
    return { type: 'integer', ...this.one<Fields>([() => ({ minimum: least }), () => ({ exclusiveMinimum: least }), () => ({ minimum: least, exclusiveMinimum: true }), () => ({})]), ...this.one<Fields>([() => ({ maximum: most }), () => ({ exclusiveMaximum: most }), () => ({ maximum: most, exclusiveMaximum: this.random.below(2) === 0 }), () => ({})]) }
  }

  scalar(): Fields {
    return this.orNothing(this.one<Fields>([
      () => ({ type: 'string', ...this.sometimes({ minLength: this.random.below(3) }), ...this.sometimes({ maxLength: 2 + this.random.below(3) }) }),
      () => ({ type: 'string', enum: ['a', 'b', 'abc', ''].slice(this.random.below(3), 3 + this.random.below(2)) }),
      () => ({ type: 'string', format: this.random.one(['date', 'email', 'password']) }),
      () => ({ type: 'string', pattern: this.random.one(['^\\d+\\.\\d{2}$', '^[a-z]+$']) }),
      () => this.limited(),
      () => ({ ...this.limited(), type: 'number' }),
      () => ({ type: this.random.one(['integer', 'number']), enum: [1, 2, 5].slice(this.random.below(2)) }),
      () => ({ type: 'number', enum: [0.5, 1.5, 2] }),
      () => ({ type: 'boolean', ...this.sometimes({ enum: [true] }) }),
    ]))
  }

  /** A value for a schema. Not each one fits. */
  value(schema: Value, root: Fields): Value {
    const reference = textOf(field(schema, '$ref'))
    if (reference !== null) return this.value(root[reference.slice(REFERENCE.length)]!, root)
    const parts = [...listOf(field(schema, 'allOf')).slice(0, 1), ...listOf(field(schema, 'anyOf')), ...listOf(field(schema, 'oneOf'))]
    if (parts.length > 0) return this.value(this.random.one(parts), root)
    const properties = fieldsOf(field(schema, 'properties'))
    if (properties) return { ...Object.fromEntries(Object.entries(properties).filter(([name]) => listOf(field(schema, 'required')).includes(name) || this.random.below(2) === 0).map(([name, one]) => [name, this.value(one, root)])), ...this.sometimes({ unknown: 1 }) }
    const items = field(schema, 'items')
    if (items !== undefined) return Array.from({ length: this.random.below(4) }, () => this.value(items, root))
    return this.random.one(VALUES.filter((value) => allows(schema, value, root)).concat(null))
  }

  /** What a person or a model could give a draft. Not each one fits. */
  given(schema: DataSchema): Value {
    if (schema.nullable && this.random.below(4) === 0) return null
    if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties).filter(([name]) => schema.required?.includes(name) || this.random.below(2) === 0).map(([name, one]) => [name, this.given(one)]))
    if (schema.type === 'array') return Array.from({ length: this.random.below(4) }, () => this.given(schema.items))
    const values = [...VALUES, ...VALUES.map(String), ...(schema.type === 'string' ? (schema.enum ?? []) : [])]
    return this.random.one(values.filter((value) => checkData(schema, value).length === 0).concat(null))
  }
}

test('a draft takes every answer that its schema allows, and the service takes what a draft lets through', () => {
  const seen = { taken: 0, sent: 0, 'several kinds': 0, 'an empty choice': 0 }
  for (let seed = FIRST; seed <= LAST; seed++) {
    const made = new Made(seed, seed % 2 === 0)
    const root: Fields = { Text: made.scalar(), Maybe: { anyOf: [made.scalar(), { type: 'null' }] } }
    const file: Fields = { components: { schemas: root } }
    const schema = made.schema(3)
    const about = (more: object) => ({ seed, schema: JSON.stringify(schema), root: JSON.stringify(root), ...more })

    const answer = shapeOf(file, schema, 'output')
    const codes = answer.notes.map(({ code }) => code)
    if (codes.includes('several_kinds')) seen['several kinds']++
    if (codes.includes('empty_choice')) seen['an empty choice']++
    if (answer.schema) expect(about({ problems: DataSchemaSchema.safeParse(answer.schema).error?.issues ?? [] })).toEqual(about({ problems: [] }))
    if (answer.schema && !codes.includes('several_kinds')) {
      for (let round = 0; round < 30; round++) {
        const value = made.value(schema, root)
        if (!allows(schema, value, root)) continue
        const fits = fitData(answer.schema, value)
        if (!fits.ok) throw new Error(JSON.stringify(about({ draft: answer.schema, value, problems: fits.problems })))
        seen.taken++
      }
    }

    const input = shapeOf(file, schema, 'input')
    // several alternatives are wider together than each of them, and what stands in words is for whoever reads them
    if (!input.schema || seed % 2 === 0 || /It has to|Only true/.test(JSON.stringify(input.schema))) continue
    for (let round = 0; round < 30; round++) {
      const value = made.given(input.schema)
      if (checkData(input.schema, value).length > 0) continue
      const sent = sentData(input.schema, value)
      if (!sent.ok || !allows(schema, sent.value as Value, root)) throw new Error(JSON.stringify(about({ draft: input.schema, value, sent })))
      seen.sent++
    }
  }
  if (process.env.MADE_SCHEMAS) return console.log(seen)
  expect(Object.entries(seen).filter(([, count]) => count < 20)).toEqual([])
}, 60_000)
