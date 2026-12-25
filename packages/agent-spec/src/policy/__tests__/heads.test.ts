import { describe, expect, test } from 'bun:test'
import { canEverAllow, policyHeads, type PolicyHead } from '../index.ts'

const heads = (text: string): PolicyHead[] => {
  const result = policyHeads(text)
  if (!result.ok) throw new Error(result.message)
  return result.policies
}
const agent = { type: 'Agent', id: 'reader' }

describe('the head of a policy', () => {
  test('every form of the three parts', () => {
    expect(heads('permit (principal, action, resource);')).toEqual([{ effect: 'permit', principal: { kind: 'any' }, action: { kind: 'any' }, resource: { kind: 'any' }, hasConditions: false, offset: 0, end: 37 }])
    const [one] = heads('forbid(principal == Agent::"reader", action in [Action::"a", Action::"b",], resource is Invoice in Area::"x",);')
    expect(one).toEqual({ effect: 'forbid', principal: { kind: 'one', entity: agent }, action: { kind: 'in', entities: [{ type: 'Action', id: 'a' }, { type: 'Action', id: 'b' }] }, resource: { kind: 'is', type: 'Invoice', within: { type: 'Area', id: 'x' } }, hasConditions: false, offset: 0, end: 111 })
    expect(heads('permit (principal is Agent, action in Action::"a", resource == Invoice::"1");')[0]).toMatchObject({ principal: { kind: 'is', type: 'Agent' }, action: { kind: 'in' }, resource: { kind: 'one' } })
    // a namespace in front, and the names of the policies
    expect(heads('@id("p1")\n@advice("no; really }")\n@plain\npermit (principal == Nexgile::Agent::"reader", action, resource);')[0]).toMatchObject({ principal: { kind: 'one', entity: agent }, offset: 41 })
  })

  test('conditions are gone over, whatever stands in them', () => {
    const text = `permit (principal, action, resource)
when { context.input.amount < 5 && { a: "}" }.a == "\\"}" } // }
unless { resource has "x;y" };
permit (principal, action == Action::"b", resource);`
    expect(heads(text).map(({ hasConditions }) => hasConditions)).toEqual([true, false])
  })

  test('comments, blank files and texts with signs in them', () => {
    expect(heads('')).toEqual([])
    expect(heads('// only a remark')).toEqual([])
    expect(heads('permit (principal == Agent::"a \\"b\\" \\u{1F600}\\x41", action, resource);')[0]!.principal).toEqual({ kind: 'one', entity: { type: 'Agent', id: 'a "b" 😀A' } })
    // Cedar takes "is" and "in" as they are, and a type may be called like a word of the language
    expect(heads('permit (principal == permit::"x", action, resource);')).toHaveLength(1)
  })

  test('what is no policy, with its place', () => {
    const wrong: Array<[string, number, RegExp]> = [
      ['allow (principal, action, resource);', 0, /begins with "permit" or "forbid"/],
      ['permit (principal, action);', 25, /"," is missing/],
      ['permit (principal, action, resource)', 36, /";" is missing, and the file ends here/],
      ['permit (principal == Agent::reader, action, resource);', 34, /stands in quotes/],
      ['permit (action, principal, resource);', 8, /"principal" has to stand here/],
      ['permit (principal == Agent::"reader, action, resource);', 28, /no quotation mark at its end/],
      ['permit (principal == Agent::"a\\q", action, resource);', 30, /means nothing/],
      ['permit (principal, action, resource) when { true;', 49, /no "}" at its end/],
      ['permit (principal, action == [Action::"a"], resource);', 29, /the name of a type/i],
      ['\u0000', 0, /./],
      ['{}', 0, /./],
    ]
    for (const [text, offset, message] of wrong) {
      const result = policyHeads(text)
      expect([text, result.ok, result.ok ? null : result.offset]).toEqual([text, false, offset])
      if (!result.ok) expect(result.message).toMatch(message)
    }
  })

  test('it never throws and always ends', () => {
    const good = 'permit (principal == Agent::"reader", action in [Action::"a", Action::"b"], resource) when { context.x > 3 };'
    for (let from = 0; from < good.length; from++) for (const text of [good.slice(from), good.slice(0, from), good.slice(0, from) + '"' + good.slice(from), good.slice(0, from) + '{' + good.slice(from)]) expect(typeof policyHeads(text).ok).toBe('boolean')
    // a long file in a short time
    const started = performance.now()
    expect(heads(`${good}\n`.repeat(5_000))).toHaveLength(5_000)
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})

describe('whether these policies can ever allow it', () => {
  const can = (text: string, who = agent) => canEverAllow(heads(text), who, 'get-invoice')

  test('without a policy nothing is allowed', () => {
    expect(can('')).toEqual({ isRefused: true, forbiddenBy: null })
    expect(can('permit (principal == Agent::"other", action, resource);')).toEqual({ isRefused: true, forbiddenBy: null })
    expect(can('permit (principal == Agent::"reader", action == Action::"other", resource);').isRefused).toBe(true)
    expect(can('permit (principal is Workflow, action, resource);').isRefused).toBe(true)
  })

  test('a head that fits, also with a condition, because nobody knows what it says', () => {
    for (const text of ['permit (principal, action, resource);', 'permit (principal is Agent, action, resource);', 'permit (principal == Agent::"reader", action in [Action::"a", Action::"get-invoice"], resource);', 'permit (principal, action, resource) when { false };', 'permit (principal, action, resource is Invoice);']) {
      expect([text, can(text).isRefused]).toEqual([text, false])
    }
  })

  test('a "forbid" without a condition wins, one with a condition may not', () => {
    const permit = 'permit (principal, action, resource);\n'
    expect(can(`${permit}forbid (principal, action == Action::"get-invoice", resource);`)).toEqual({ isRefused: true, forbiddenBy: 1 })
    expect(can(`${permit}forbid (principal, action, resource) when { context.night };`)).toEqual({ isRefused: false, forbiddenBy: null })
    expect(can(`${permit}forbid (principal, action, resource == Invoice::"1");`).isRefused).toBe(false)
    expect(can(`${permit}forbid (principal == Agent::"other", action, resource);`).isRefused).toBe(false)
  })
})
