/** What the policies of a release decide, with the real engine. */
import { validate, type SchemaJson } from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { cedarSchemaOf } from '@nexgile/agent-spec/policy'
import { Policies } from '../index.ts'
import { ask, packageWith, principalOf, question } from './world.ts'

const REFUNDS = `
// An agent books small refunds in two countries.
@id("small-refunds")
permit (principal == Agent::"clerk", action == Action::"book-refund", resource is invoice)
when { context.input.amount.lessThanOrEqual(decimal("500.00")) && ["DE", "AT"].contains(context.input.country) };

// The workflow books larger ones, and never above 5,000.
@id("large-refunds")
permit (principal == Workflow::"refund", action == Action::"book-refund", resource)
when { context.input.amount.lessThanOrEqual(decimal("5000.00")) };

@id("leads")
permit (principal in Role::"finance-lead", action in [Action::"book-refund", Action::"close-customer"], resource);

@id("everybody-reads")
permit (principal, action == Action::"get-invoice", resource);

@id("no-refund-there")
forbid (principal, action == Action::"book-refund", resource) when { context.input.country == "XX" };

permit (principal is Person, action == Action::"book-refund", resource)
when { principal in Role::"support" && context.mode == "for_person" && context.input.amount.lessThan(decimal("50.00")) };
`

test('without a policy everything is refused', () => {
  for (const policies of ['', '// nothing is allowed yet', {}]) for (const who of ['agent:clerk', 'workflow:refund', 'person:lea administrator']) for (const tool of ['book-refund', 'get-invoice']) {
    expect(ask(policies, who, tool, { amount: '1.00' })).toEqual({ allowed: false, decidedBy: [], errors: [] })
  }
})

describe('who, what, how much and where', () => {
  const policies = new Policies(packageWith(REFUNDS))
  test.each<[string, string, string, string, string, 'as_itself' | 'for_person', boolean, string[]]>([
    ['the agent, a small one', 'agent:clerk', 'book-refund', '120.00', 'DE', 'as_itself', true, ['small-refunds']],
    ['the agent, at the limit', 'agent:clerk', 'book-refund', '500.00', 'AT', 'as_itself', true, ['small-refunds']],
    ['the agent, one cent above', 'agent:clerk', 'book-refund', '500.01', 'DE', 'as_itself', false, []],
    ['the agent, a hundredth of a cent above', 'agent:clerk', 'book-refund', '500.0001', 'DE', 'as_itself', false, []],
    ['the agent, more digits before the point', 'agent:clerk', 'book-refund', '1000.00', 'DE', 'as_itself', false, []],
    ['the agent, a number that is smaller as a text', 'agent:clerk', 'book-refund', '1000000.00', 'DE', 'as_itself', false, []],
    ['the agent, another country', 'agent:clerk', 'book-refund', '120.00', 'FR', 'as_itself', false, []],
    ['the agent, the country in small letters', 'agent:clerk', 'book-refund', '120.00', 'de', 'as_itself', false, []],
    ['the agent, an amount below zero', 'agent:clerk', 'book-refund', '-1.00', 'DE', 'as_itself', true, ['small-refunds']],
    ['the agent, another action', 'agent:clerk', 'close-customer', '1.00', 'DE', 'as_itself', false, []],
    ['another agent', 'agent:reader', 'book-refund', '1.00', 'DE', 'as_itself', false, []],
    ['an agent whose name differs only in case', 'agent:Clerk', 'book-refund', '1.00', 'DE', 'as_itself', false, []],
    ['a workflow with the name of the agent', 'workflow:clerk', 'book-refund', '1.00', 'DE', 'as_itself', false, []],
    ['the workflow, a large one', 'workflow:refund', 'book-refund', '4999.99', 'FR', 'as_itself', true, ['large-refunds']],
    ['the workflow, at its limit', 'workflow:refund', 'book-refund', '5000', 'FR', 'as_itself', true, ['large-refunds']],
    ['the workflow, above its limit', 'workflow:refund', 'book-refund', '5000.01', 'FR', 'as_itself', false, []],
    ['the workflow, a forbidden country', 'workflow:refund', 'book-refund', '10.00', 'XX', 'as_itself', false, ['no-refund-there']],
    ['another workflow', 'workflow:other', 'book-refund', '10.00', 'DE', 'as_itself', false, []],
    ['a lead', 'person:lea finance-lead', 'book-refund', '99999.00', 'FR', 'for_person', true, ['leads']],
    ['a lead with other roles too', 'person:lea approver finance-lead auditor', 'close-customer', '1.00', 'FR', 'for_person', true, ['leads']],
    ['a lead, a forbidden country', 'person:lea finance-lead', 'book-refund', '1.00', 'XX', 'for_person', false, ['no-refund-there']],
    ['a person called like the role', 'person:finance-lead', 'book-refund', '1.00', 'DE', 'for_person', false, []],
    ['a person of support, a very small one', 'person:sam support', 'book-refund', '49.99', 'DE', 'for_person', true, ['refund/6']],
    ['a person of support, a small one', 'person:sam support', 'book-refund', '50.00', 'DE', 'for_person', false, []],
    ['a person of support, not in this mode', 'person:sam support', 'book-refund', '49.99', 'DE', 'as_itself', false, []],
    ['a person without a role', 'person:nia', 'book-refund', '1.00', 'DE', 'for_person', false, []],
    ['a person with a role whose name differs only in case', 'person:lea Finance-Lead', 'book-refund', '1.00', 'DE', 'for_person', false, []],
    ['everybody reads', 'agent:reader', 'get-invoice', '0.00', 'DE', 'as_itself', true, ['everybody-reads']],
    ['a person without a role reads', 'person:nia', 'get-invoice', '0.00', 'XX', 'for_person', true, ['everybody-reads']],
    ['a read that nobody allowed', 'agent:clerk', 'find-text', '0.00', 'DE', 'as_itself', false, []],
  ])('%s', (_, who, tool, amount, country, mode, allowed, ids) => {
    expect(policies.decide(question(who, tool, { amount, country }, { mode }))).toEqual({ allowed, decidedBy: ids.map((id) => ({ id, file: 'policies/refund.cedar' })), errors: [] })
  })
})

describe('what decided', () => {
  test('all policies that allow, from every file, by their @id or by their place in the file', () => {
    const files = { b: 'permit (principal, action, resource);', a: '// one\npermit (principal == Agent::"no", action, resource);\n@note("x")\npermit (principal, action, resource);', c: '@id("named")\npermit (principal, action, resource);' }
    expect(ask(files, 'agent:clerk', 'book-refund').decidedBy).toEqual([{ id: 'a/2', file: 'policies/a.cedar' }, { id: 'b/1', file: 'policies/b.cedar' }, { id: 'named', file: 'policies/c.cedar' }])
  })

  test('in the order of the file, also from the tenth on', () => {
    expect(ask('permit (principal, action, resource);\n'.repeat(12), 'agent:clerk', 'book-refund').decidedBy.map(({ id }) => id)).toEqual(Array.from({ length: 12 }, (_, i) => `refund/${i + 1}`))
  })

  test('forbid wins over permit, and only the forbid is named', () => {
    const both = 'permit (principal, action, resource);\nforbid (principal == Agent::"clerk", action, resource);'
    expect(ask(both, 'agent:clerk', 'book-refund')).toEqual({ allowed: false, decidedBy: [{ id: 'refund/2', file: 'policies/refund.cedar' }], errors: [] })
    expect(ask(both, 'agent:reader', 'book-refund').allowed).toBe(true)
  })

  test('with 500 policies in one file each has its right place, and one call takes a few milliseconds', () => {
    const policies = new Policies(packageWith(Array.from({ length: 500 }, (_, i) => `permit (principal == Agent::"a${i + 1}", action, resource) when { context.input.amount.lessThan(decimal("${i + 1}.0")) };`).join('\n')))
    for (const i of [1, 2, 9, 10, 11, 100, 101, 499, 500]) expect([i, policies.decide(question(`agent:a${i}`, 'book-refund', { amount: '0.50' })).decidedBy[0]?.id]).toEqual([i, `refund/${i}`])
    const begun = performance.now()
    for (let i = 0; i < 50; i++) policies.decide(question('agent:a7', 'book-refund', { amount: '0.50' }))
    expect((performance.now() - begun) / 50).toBeLessThan(20)
  })

  test('500 files, and one policy of 100 KB', () => {
    const files = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`p-${i}`, `permit (principal == Agent::"a${i}", action, resource);`]))
    expect(ask(files, 'agent:a321', 'book-refund').decidedBy).toEqual([{ id: 'p-321/1', file: 'policies/p-321.cedar' }])
    const long = `permit (principal, action, resource) when { [${Array.from({ length: 9_000 }, (_, i) => `"c-${100_000 + i}"`).join(', ')}].contains(context.input.country) };`
    expect(long.length).toBeGreaterThan(100_000)
    const policies = new Policies(packageWith(long))
    expect(policies.decide(question('agent:clerk', 'book-refund', { country: 'c-108999' })).allowed).toBe(true)
    expect(policies.decide(question('agent:clerk', 'book-refund', { country: 'c-109000' })).allowed).toBe(false)
  })

  test('a person in 300 groups', () => {
    const roles = Array.from({ length: 300 }, (_, i) => `group-${i}`)
    const lead = 'permit (principal in Role::"group-299", action, resource);'
    expect(ask(lead, `person:lea ${roles.join(' ')}`, 'book-refund').allowed).toBe(true)
    expect(ask(lead, `person:lea ${roles.slice(0, 299).join(' ')}`, 'book-refund').allowed).toBe(false)
    // twice the same one is once
    expect(ask(lead, 'person:lea group-299 group-299', 'book-refund').allowed).toBe(true)
  })
})

describe('what a policy can look at', () => {
  const when = (condition: string) => `permit (principal, action, resource) when { ${condition} };`
  const lea = { id: 'lea', roles: ['finance-lead'] }

  test('the object, and the area for an action that is about none', () => {
    expect(ask('permit (principal, action, resource is customer_record);', 'agent:clerk', 'close-customer').allowed).toBe(true)
    expect(ask('permit (principal, action, resource is customer_record);', 'agent:clerk', 'book-refund').allowed).toBe(false)
    for (const [area, allowed] of [['finance', true], ['sales', false]] as const) expect(ask('permit (principal, action, resource == Area::"finance");', 'agent:clerk', 'find-text', {}, { areaId: area }).allowed).toBe(allowed)
  })

  test('the area, the time, the mode, and the person behind an agent', () => {
    expect(ask(when('context.area == "finance"'), 'agent:clerk', 'book-refund').allowed).toBe(true)
    const office = when('context.time.toTime() >= duration("8h") && context.time.toTime() < duration("18h") && context.time < datetime("2027-02-01")')
    expect(['2027-01-04T09:00:00Z', '2027-01-04T19:00:00+01:00', '2027-01-04T07:59:59.999Z', '2027-02-01T09:00:00Z'].map((time) => ask(office, 'agent:clerk', 'book-refund', {}, { time }).allowed)).toEqual([true, false, false, false])
    const behind = when('context has person && context.person in Role::"finance-lead" && context.mode == "for_person"')
    expect(ask(behind, 'agent:clerk', 'book-refund', {}, { person: lea, mode: 'for_person' }).allowed).toBe(true)
    expect(ask(behind, 'agent:clerk', 'book-refund', {}, { person: { ...lea, roles: [] }, mode: 'for_person' }).allowed).toBe(false)
    expect(ask(behind, 'agent:clerk', 'book-refund')).toEqual({ allowed: false, decidedBy: [], errors: [] })
    // the person themselves is asked in the second question
    expect(ask(when('principal in Role::"finance-lead" && context.person == principal'), 'person:lea finance-lead', 'book-refund', {}, { person: lea }).allowed).toBe(true)
  })

  test('every kind of field', () => {
    const input = { amount: '10.00', day: '2027-01-31', count: 3, tags: ['a', 'b'], country: 'DE "quoted" 日本', buyer: { vip: true, credit: '1.5000' } }
    for (const condition of [
      'context.input.day < datetime("2027-02-01")', 'context.input.count * 2 == 6', 'context.input.tags.containsAll(["a", "b"])', 'context.input.country like "DE*日本"', 'context.input.buyer.vip',
      'context.input.buyer.credit == decimal("1.5")', 'context has input.buyer.vip', '!(context.input has reason)', 'context.input["count"] == 3',
    ]) expect([condition, ask(when(condition), 'agent:clerk', 'book-refund', input)]).toEqual([condition, { allowed: true, decidedBy: [{ id: 'refund/1', file: 'policies/refund.cedar' }], errors: [] }])
    expect(ask(when('context.input has reason'), 'agent:clerk', 'book-refund', { reason: null }).allowed).toBe(false)
  })
})

describe('when it cannot be decided, it is refused', () => {
  const ALLOWS = 'permit (principal, action, resource);\n'
  const refused = (problem: string) => ({ allowed: false, decidedBy: [], errors: [`The policy "careful" cannot be decided for this call: ${problem}.`] })

  test('a policy that fails counts as a no, although Cedar leaves it out and another one allows', () => {
    const careful = (condition: string, effect = 'forbid') => `${ALLOWS}@id("careful")\n${effect} (principal, action, resource) when { ${condition} };`
    // The value that the engine quotes in its own message
    const huge = ask(careful('context.input.count * 9223372036854775807 > 0'), 'agent:clerk', 'book-refund', { count: 4711 })
    expect(huge).toEqual(refused('a number becomes too large'))
    expect(ask(careful('context.input.reason == "x"'), 'agent:clerk', 'book-refund')).toEqual(refused('it looks at a field that is not there'))
    expect(ask(careful('context.input.reason == "x"', 'permit'), 'agent:clerk', 'book-refund', { reason: null })).toEqual(refused('it looks at a field that is not there'))
    expect(ask(careful('context.input.count < "3"'), 'agent:clerk', 'book-refund', { count: 1 })).toEqual(refused('it compares two different kinds of values'))
    expect(ask(careful('decimal(context.input.country).lessThan(decimal("1.0"))'), 'agent:clerk', 'book-refund', { country: 'four' })).toEqual(refused('it fails'))
  })

  test('a forbid that fits is named, also beside one that fails', () => {
    const both = `${ALLOWS}forbid (principal, action, resource) when { context.input.reason == "x" };\nforbid (principal, action, resource);`
    expect(ask(both, 'agent:clerk', 'book-refund')).toEqual({ allowed: false, decidedBy: [{ id: 'refund/3', file: 'policies/refund.cedar' }], errors: ['The policy "refund/2" cannot be decided for this call: it looks at a field that is not there.'] })
  })

  test('an amount with more digits than Cedar has, when a policy looks at it', () => {
    const small = `${ALLOWS}forbid (principal, action, resource) when { context.input.amount.greaterThan(decimal("5000.00")) };`
    expect(ask(small, 'agent:clerk', 'book-refund', { amount: '5000.00001' })).toEqual({ allowed: false, decidedBy: [], errors: ['The input cannot be decided about. amount: a policy can compare an amount with at most four digits after the point.'] })
    expect(ask(small, 'agent:clerk', 'book-refund', { amount: '5000.000000' }).allowed).toBe(true)
    expect(ask(small, 'agent:clerk', 'book-refund', { amount: '999999999999999999.99' })).toMatchObject({ allowed: false, errors: [expect.stringContaining('too large')] })
    // `has` alone also looks: a value that was left out would say that there is none
    expect(ask(`${ALLOWS}forbid (principal, action, resource) when { context.input has amount };`, 'agent:clerk', 'book-refund', { amount: '1.00001' }).allowed).toBe(false)
    expect(ask(`${ALLOWS}forbid (principal, action, resource) when { context has input.amount };`, 'agent:clerk', 'book-refund', { amount: '1.00001' }).allowed).toBe(false)
  })

  test('a value that no policy looks at is in nobody\'s way', () => {
    const rate = { amount: '10.00', rate: '1.084512' }
    expect(ask(`${ALLOWS}forbid (principal, action, resource) when { context.input.amount.greaterThan(decimal("50.0")) };`, 'agent:clerk', 'book-refund', rate).allowed).toBe(true)
    // one that takes the input as a whole looks at everything in it
    for (const whole of ['context.input == {}', 'context == {}', '[context.input].contains({})', '(if true then context else context).input has rate']) expect([whole, ask(`${ALLOWS}forbid (principal, action, resource) when { ${whole} };`, 'agent:clerk', 'book-refund', rate).allowed]).toEqual([whole, false])
    // a group counts with all that is in it
    expect(ask(`${ALLOWS}forbid (principal, action, resource) when { context.input.buyer.vip };`, 'agent:clerk', 'book-refund', { buyer: { vip: false, credit: '1.00001' } }).errors).toEqual([expect.stringContaining('buyer.credit: ')])
  })

  test('a tool that the package does not have, also when its name differs only in case', () => {
    for (const tool of ['Book-Refund', 'toString', 'get-invoice ']) expect(ask(ALLOWS, 'agent:clerk', tool)).toMatchObject({ allowed: false, errors: [expect.stringContaining(`the package has no action "${tool}"`)] })
    // a read is no action, although it has the name of one
    expect(ask(ALLOWS, 'agent:clerk', 'book-refund', {}, { tool: { kind: 'read', id: 'book-refund' } }).allowed).toBe(false)
  })

  test('files that nobody can read are no policies: nothing is decided with the others', () => {
    for (const [text, says] of [
      ['permit (principal, action, resource)', /policies\/broken\.cedar cannot be read\. ";" is missing/],
      ['permit (principal, action, resource) when { context.input.amount <> 3 };', /The policy 1 in it is not written in Cedar/],
      [`${ALLOWS}permit (principal == ?principal, action, resource);`, /broken\.cedar cannot be read/],
      [`${ALLOWS}permit (principal, action, resource) when { nothing(1) };`, /The policy 2 in it is not written in Cedar/],
    ] as const) expect(() => new Policies(packageWith({ good: ALLOWS, broken: text }))).toThrow(says)
  })

  test('after they were forgotten nothing is allowed any more', () => {
    const policies = new Policies(packageWith(ALLOWS))
    expect(policies.decide(question('agent:clerk', 'book-refund')).allowed).toBe(true)
    policies.forget()
    expect(policies.decide(question('agent:clerk', 'book-refund')).allowed).toBe(false)
  })
})

test('Cedar takes the schema of each example package, and finds nothing wrong with its policies', () => {
  const root = join(import.meta.dir, '../../../..')
  for (const folder of ['agent-spec/fixtures/v1/refund', 'agent-spec/fixtures/v1/everything', 'agent-spec/fixtures/v1/complaints', 'agent-runtime/examples/refund']) {
    const at = join(root, folder)
    const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(at)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(at, file)))])))
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    const { model } = read.package
    expect(Object.keys(model.policies).length).toBeGreaterThan(0)
    const answer = validate({ schema: cedarSchemaOf(model) as unknown as SchemaJson<string>, policies: { staticPolicies: Object.values(model.policies).join('\n') } })
    expect([folder, answer]).toEqual([folder, { type: 'success', validationErrors: [], validationWarnings: [], otherWarnings: [] }])
    expect(() => new Policies(model)).not.toThrow()
  }
  expect(principalOf('person:lea a b')).toEqual({ kind: 'person', id: 'lea', roles: ['a', 'b'] })
})
