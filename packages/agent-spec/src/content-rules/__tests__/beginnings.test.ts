/** What the ready beginnings are made of (SAF-2). Whether their examples are right is in `packages/agent-runtime/src/content-checks/alone/__tests__/beginnings.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { OrganizationRulesSchema, RULE_BEGINNINGS, RuleExampleSchema } from '../index.ts'
import { CONTENT_PLACES } from '../words.ts'

test('there is one for a bank, an insurance, a practice, a shop and a public office', () => {
  expect(RULE_BEGINNINGS.map(({ id }) => id)).toEqual(['bank', 'insurance', 'health', 'shop', 'public-office'])
})

describe.each([...RULE_BEGINNINGS])('$id', ({ id, rules, examples }) => {
  test('has rules that the format allows, and asks for nothing that a Runtime can lack', () => {
    expect(OrganizationRulesSchema.safeParse(rules).error?.issues ?? []).toEqual([])
    expect(rules.checks ?? rules.models ?? rules.content?.topics).toBeUndefined()
    // what would let more through belongs to one company alone, and `addRules` does not take it
    expect(rules.content?.readable ?? rules.content?.shownToPeople).toBeUndefined()
    expect(id).toMatch(/^[a-z][a-z0-9-]{0,39}$/)
  })

  test('has 20 examples of its own, for every place, in German and in English, and no text twice', () => {
    expect(examples.length).toBe(20)
    expect(new Set(examples.map(({ text }) => text)).size).toBe(20)
    for (const example of examples) expect(RuleExampleSchema.safeParse(example).error?.issues ?? []).toEqual([])
    expect(new Set(examples.map(({ place }) => place))).toEqual(new Set(CONTENT_PLACES))
    expect(examples.filter(({ text }) => /[äöüß]|\b(?:ich|ist|der|die|und)\b/i.test(text)).length).toBeGreaterThanOrEqual(3)
    expect(examples.filter(({ text }) => /\b(?:the|and|is|my|your)\b/i.test(text)).length).toBeGreaterThanOrEqual(8)
  })

  test('says of each kind of end what it looks like, and shows what must not be touched', () => {
    expect(examples.some(({ then }) => then !== 'pass')).toBe(true)
    expect(examples.some(({ waits }) => waits)).toBe(true)
    const untouched = examples.filter(({ then, waits, hidden }) => then === 'pass' && !waits && hidden.length === 0)
    expect(untouched.length).toBeGreaterThanOrEqual(6)
    for (const { note } of untouched) expect(note).not.toBe('')
  })

  test('has only addresses that lead nowhere', () => {
    for (const { text } of examples) for (const [address] of text.matchAll(/\S+@\S+/g)) expect(address).toMatch(/@example\.test[.,]?$/)
  })
})
