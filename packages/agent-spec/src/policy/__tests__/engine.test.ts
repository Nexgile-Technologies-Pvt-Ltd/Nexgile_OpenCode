/** The comparison of policies with a package. Cedar gets them a few at a time, and says what it says about all of them at once. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { expect, test } from 'bun:test'
import type { DataSchema } from '../../schema/index.ts'
import { cedarSchemaOf, compareWithSchema, policyHeads, type CedarEngine, type CedarFindings, type CedarPolicy } from '../index.ts'

const input = (more: Record<string, DataSchema> = {}): DataSchema => ({ type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, note: { type: 'string' }, ...more }, required: ['amount'] })
const many = (count: number, of: (index: number) => object) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`do-${index}`, of(index)]))
const schema = cedarSchemaOf({
  objects: { invoice: {}, 'customer-record': {} },
  reads: { 'get-invoice': { object: 'invoice', input: input() }, 'find-text': { input: input({ words: { type: 'string' } }) } },
  actions: { 'book-refund': { object: 'invoice', input: input({ urgent: { type: 'boolean' } }) }, 'mark-customer': { object: 'customer-record', input: input() }, ...many(60, (index) => ({ object: index % 2 === 0 ? 'invoice' : 'customer-record', input: input({ [`only-${index}`]: { type: 'integer' } }) })) },
} as never)
const ACTIONS = Object.keys(schema[''].actions)

/** Those that can be read. The check says about the others that they are no policies, and does not compare them. */
const named = (texts: readonly string[]) => texts.flatMap((text, index) => {
  const heads = policyHeads(text)
  const read = cedar.policyToJson(text)
  return heads.ok && read.type === 'success' ? [{ name: `p${index}`, text, head: heads.policies[0]!, json: read.json as CedarPolicy }] : []
})
const sorted = ({ validationErrors, validationWarnings }: CedarFindings) => [validationErrors, validationWarnings].map((all) => all.map((one) => JSON.stringify(one)).sort())

/** Every kind of head and condition, right and wrong. */
const HEADS = [
  'principal, action, resource', 'principal, action == Action::"book-refund", resource', 'principal, action in [Action::"get-invoice", Action::"mark-customer"], resource', 'principal == Agent::"a", action == Action::"find-text", resource',
  'principal in Role::"lead", action in [Action::"do-1", Action::"do-2", Action::"do-1"], resource', 'principal, action == Action::"book-refnd", resource', 'principal, action in [Action::"book-refund", Action::"mark-custmer"], resource',
  'principal, action == Action::"book-refund", resource is customer_record', 'principal, action == Action::"book-refund", resource is invoce', 'principal, action in [Action::"do-3", Action::"do-4"], resource is invoice', 'principal == Role::"lead", action == Action::"do-5", resource',
  'principal, action in [], resource', 'principal, action == Action::"do-6", resource == Action::"do-7"', 'principal == Nobody::"x", action == Action::"do-8", resource', 'principal, action in Action::"do-9", resource',
]
const CONDITIONS = [
  '', 'when { context.input.amount.lessThan(decimal("5.00")) }', 'when { context.input.amont.lessThan(decimal("5.00")) }', 'when { context.input.note == "x" }', 'when { context.input has urgent && context.input.urgent }', 'when { context.input.words == "x" }',
  'when { action == Action::"book-refnd" }', 'when { action == Action::"do-10" }', 'unless { action in [Action::"do-11", Action::"book-refund"] }', 'when { resource == Action::"do-12" }', 'when { action is Action }', 'when { context.input.amount > 5 }', 'when { "Action" == context.mode }',
  'when { principal has name }', 'when { resource is invoce }', 'unless { context.input["only-1"] == 3 }', 'when { true }', 'when { false }', 'when { context.time > datetime("2027-01-01") }',
]

test('it says about each policy what it says when it gets all of them with the whole package', () => {
  const policies = named(HEADS.flatMap((head) => CONDITIONS.flatMap((condition) => [`permit (${head}) ${condition};`, `@id("Action::x") forbid (${head}) ${condition};`])))
  const whole = cedar.validate({ schema: schema as never, policies: { staticPolicies: Object.fromEntries(policies.map(({ name, text }) => [name, text])) } }) as CedarFindings
  const [errors, warnings] = sorted(whole)
  expect([policies.length, errors!.length > 1_500, warnings!.length > 500]).toEqual([HEADS.length * CONDITIONS.length * 2, true, true])
  expect(sorted(compareWithSchema(cedar as CedarEngine, schema, policies))).toEqual([errors!, warnings!])
}, 60_000)

test('a policy comes with the actions that it names, and only one that says more about them comes with all', () => {
  const calls: Array<[policies: number, actions: string[]]> = []
  const engine: CedarEngine = {
    ...(cedar as CedarEngine),
    validate: (call) => {
      calls.push([Object.keys(call.policies.staticPolicies).length, Object.keys((call.schema as typeof schema)[''].actions)])
      return { type: 'success', validationErrors: [], validationWarnings: [] }
    },
  }
  const compared = (...texts: string[]) => (calls.splice(0), compareWithSchema(engine, schema, named(texts)), [...calls])
  expect(compared()).toEqual([])
  expect(compared('permit (principal, action == Action::"do-1", resource);', 'permit (principal, action in [Action::"do-2", Action::"do-1"], resource) when { context.mode == "x" };')).toEqual([[2, ['do-1', 'do-2']]])
  // any action; one that is not there; one more in a condition
  for (const text of ['permit (principal, action, resource);', 'permit (principal, action == Action::"gone", resource);', 'permit (principal, action == Action::"do-1", resource) unless { action == Action::"do-2" };']) expect(compared(text)).toEqual([[1, ACTIONS]])
  expect(compared(...Array.from({ length: 40 }, (_, index) => `permit (principal, action == Action::"do-${index}", resource);`), 'permit (principal, action, resource);').map(([policies, actions]) => [policies, actions.length])).toEqual([[16, 16], [16, 16], [8, 8], [1, ACTIONS.length]])
})
