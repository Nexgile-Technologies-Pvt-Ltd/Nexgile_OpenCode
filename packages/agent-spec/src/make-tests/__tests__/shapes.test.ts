/** Rules that calculate over every kind of field: each made test fits the format, and the rule passes it. */
import { describe, expect, test } from 'bun:test'
import { type AgentPackage, type DataSchema, type Rule, TestSchema } from '../../schema/index.ts'
import { makeTests } from '../index.ts'
import { failure, rule } from './helpers.ts'

const object = (properties: Record<string, DataSchema>, required = Object.keys(properties)): Rule['input'] => ({ type: 'object', properties, required })
const text: DataSchema = { type: 'string' }
const [day, whole, exact, yes] = [{ ...text, format: 'date' }, { type: 'integer' }, { ...text, format: 'decimal' }, { type: 'boolean' }] as DataSchema[]

const SHAPES: Array<[name: string, input: Rule['input'], gives: DataSchema, expression: string]> = [
  ['the days until today', object({ due: day! }), whole!, 'days_between(${input.due}, today())'],
  ['a moment', object({ at: { ...text, format: 'date-time' } as DataSchema }), yes!, '${input.at} > 2027-01-01T00:00:00Z'],
  ['a whole number', object({ n: whole! }), whole!, '${input.n} + 1'],
  ['an amount', object({ a: exact! }), exact!, 'round(${input.a} * 1.19, 2)'],
  ['a free text', object({ t: text }), text, 'lower(${input.t})'],
  ['a choice', object({ c: { ...text, enum: ['de', 'en'] } as DataSchema }), yes!, '${input.c} == "de"'],
  ['yes or no', object({ b: yes! }), yes!, 'not ${input.b}'],
  ['a list', object({ l: { type: 'array', items: text } as DataSchema }), whole!, 'len(${input.l})'],
  ['an object', object({ o: object({ a: exact! }) as DataSchema }), exact!, '${input.o.a} * 2'],
  ['a field that may be missing', object({ n: whole! }, []), yes!, 'is_missing(${input.n})'],
  ['a field that may be null', object({ n: { ...whole!, nullable: true } as DataSchema }), yes!, 'is_missing(${input.n})'],
  ['several fields', object({ from: day!, to: day!, a: exact! }), yes!, '${input.a} > 5 and days_between(${input.from}, ${input.to}) > 14'],
]

describe('a rule that calculates', () => {
  test.each(SHAPES)('%s', async (_, input, gives, expression) => {
    const one = rule({ input, output: object({ gives }) as Rule['output'], expressions: { gives: expression } })
    const [made] = await makeTests({ rules: { r: one }, actions: {}, tests: {}, reads: {}, workflows: {}, agents: {}, objects: {} } as unknown as AgentPackage)
    expect(made!.tests.length).toBeGreaterThan(1)
    for (const each of made!.tests) {
      expect(TestSchema.safeParse(each).error?.issues ?? []).toEqual([])
      expect([each.title, failure(one, each)]).toEqual([each.title, null])
      expect(each.description?.trim()).toBe(each.description)
    }
  })
})
