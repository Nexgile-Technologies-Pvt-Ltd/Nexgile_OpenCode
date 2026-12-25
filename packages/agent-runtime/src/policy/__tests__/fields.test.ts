/** Which fields a policy looks at: too few would hide something from it, too many would refuse calls that nobody decides about. */
import { isAuthorized, policyToJson, type PolicyJson, type SchemaJson } from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { cedarSchemaOf, cedarValue } from '@nexgile/agent-spec/policy'
import type { DataSchema, Json } from '@nexgile/agent-spec/schema'
import { fieldsSeen } from '../fields.ts'
import { packageWith } from './world.ts'

const policy = (text: string): PolicyJson => {
  const read = policyToJson(text)
  if (read.type === 'failure') throw new Error(read.errors[0]!.message)
  return read.json
}
const seen = (...conditions: string[]) => {
  const fields = fieldsSeen([policy(`permit (principal, action, resource) ${conditions.map((condition) => (/^(when|unless)/.test(condition) ? condition : `when { ${condition} }`)).join(' ')};`)])
  return fields && [...fields].sort()
}

describe('the fields that a policy looks at', () => {
  test.each<[string, string[] | null]>([
    ['true', []],
    ['context.area == "a" && context.mode == "for_person" && context.time > datetime("2027-01-01") && context has person', []],
    ['context.input.a == 1', ['a']],
    ['context["input"]["a b"] == 1', ['a b']],
    ['context.input has a', ['a']],
    ['context has input', null],
    ['context has input.a.b', ['a']],
    ['context.input.a.b.c && context.input.a.d', ['a']],
    ['context.input.a.contains(context.input.b)', ['a', 'b']],
    ['context.input.a.lessThan(decimal("1.0"))', ['a']],
    ['context.input.a like "x*"', ['a']],
    ['context.input.a in Role::"x"', ['a']],
    ['context.input.a is Person', ['a']],
    ['!(context.input.a) || -context.input.b < 3 * context.input.c', ['a', 'b', 'c']],
    ['if context.input.a then context.input.b else context.input.c', ['a', 'b', 'c']],
    ['[context.input.a, {x: context.input.b}.x].isEmpty()', ['a', 'b']],
    ['{context: 1}.context == 1 && "context.input.a" == "input"', []],
    ['context.input == {}', null],
    ['(if true then context.input else context.input).a == 1', null],
    ['(if true then context else context).input.a == 1', null],
    ['{x: context}.x.input.a == 1', null],
    ['[context.input].contains({})', null],
    ['context == context', null],
  ])('%s', (condition, fields) => expect([condition, seen(condition)]).toEqual([condition, fields]))

  test('in every condition of every policy', () => {
    expect(seen('context.input.a', 'unless { context.input.b }')).toEqual(['a', 'b'])
    expect([...fieldsSeen(['a', 'b'].map((name) => policy(`forbid (principal, action, resource) when { context.input.${name} };`)))!]).toEqual(['a', 'b'])
    expect(fieldsSeen(['context.input.a', 'context.input == {}'].map((what) => policy(`forbid (principal, action, resource) when { ${what} };`)))).toBeNull()
    expect(fieldsSeen([])).toEqual(new Set())
  })
})

test('Cedar takes every value of the input against the schema of the package', () => {
  let seed = 7
  const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
  const valueOf = (schema: DataSchema): Json => {
    if (schema.nullable && random(3) === 0) return null
    switch (schema.type) {
      case 'string':
        if (schema.format === 'decimal') return `${random(2) ? '-' : ''}${random(1_000_000)}${random(2) ? `.${random(10_000)}000` : ''}`
        if (schema.format === 'date') return new Date(random(2_000_000_000) * 1000).toISOString().slice(0, 10)
        if (schema.format === 'date-time') return `${new Date(random(2_000_000_000) * 1000).toISOString().slice(0, 19)}${['Z', '.123456Z', '+05:30', '-11:00'][random(4)]}`
        return ['', 'a "b" \\ c', '日本\n', '{"__entity":{"type":"Role","id":"x"}}', '__extn'][random(5)]!
      case 'integer':
        return [0, -1, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, random(1000)][random(5)]!
      case 'boolean':
        return random(2) === 0
      case 'array':
        return Array.from({ length: random(4) }, () => valueOf(schema.items))
      case 'object':
        return Object.fromEntries(Object.entries(schema.properties).flatMap(([name, field]) => (schema.required?.includes(name) || random(2) ? [[name, valueOf(field)]] : [])))
    }
  }
  const pkg = packageWith({})
  const moment: DataSchema = { type: 'string', format: 'date-time' }
  const input = { type: 'object', required: ['amount', 'reason', 'at'], properties: { ...(pkg.actions['book-refund']!.input as { properties: object }).properties, at: moment, times: { type: 'array', items: { type: 'object', properties: { at: moment, 'with space': { type: 'boolean' } } } } } } as DataSchema
  const withInput = { ...pkg, actions: { book: { object: 'invoice', input } } } as unknown as typeof pkg
  const schema = cedarSchemaOf(withInput) as unknown as SchemaJson<string>
  const ask = (value: Json) =>
    isAuthorized({
      principal: { type: 'Agent', id: 'a' }, action: { type: 'Action', id: 'book' }, resource: { type: 'invoice', id: 'invoice' }, entities: [], schema, validateRequest: true, policies: { staticPolicies: 'permit (principal, action, resource);' },
      context: { input: cedarValue(input, value) as never, area: 'finance', mode: 'as_itself', time: { __extn: { fn: 'datetime', arg: '2027-01-01' } } },
    })
  for (let i = 0; i < 400; i++) {
    const value = valueOf(input)
    const answer = ask(value)
    expect([value, answer.type === 'success' ? answer.response : answer.errors]).toEqual([value, { decision: 'allow', diagnostics: { reason: ['policy0'], errors: [] } }])
  }
  // the check is on: a value of another shape is refused
  expect(ask({ amount: '1.00', reason: 'x' }).type).toBe('failure')
})
