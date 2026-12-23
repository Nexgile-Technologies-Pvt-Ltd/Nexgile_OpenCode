/** RUL-8: which environment of the project's `.nexgile/browser.json` a run of the agent would test, and the bodies. */
import { describe, expect, test } from 'bun:test'
import { AgentChatProposal, checkTestRunFields, CreateTestRunBody, productionEnvironment, RULE_TEST_LIMITS, LinkTestRuleBody, type TestEnvironment } from '../src/index.ts'

const env = (name: string, kind: TestEnvironment['kind'], url: string | null, sites: string[] = []): TestEnvironment => ({ name, kind, url, sites })
const production = env('live', 'production', 'https://shop.example/', ['*.shop.example'])
const staging = env('staging', 'staging', 'https://staging.shop.example/', [])
const name = (environments: TestEnvironment[], address: string, chosen: string | null = null) => productionEnvironment(environments, address, chosen)?.name ?? null

describe('a production environment', () => {
  test('is found by its name, its address and its sites', () => {
    expect(name([production, staging], 'https://staging.shop.example/', 'LIVE ')).toBe('live')
    for (const address of ['https://shop.example/', 'http://SHOP.example:8443/cart?x=1#top', 'https://www.shop.example', 'https://user@shop.example/', 'https://shop.example./', 'https://pay.shop.example/']) {
      expect([address, name([production, staging], address)]).toEqual([address, 'live'])
    }
  })
  test('a test system that names the host more closely is no production; on equal terms it is', () => {
    expect(name([production, staging], 'https://staging.shop.example/')).toBeNull()
    expect(name([production, env('also', 'staging', null, ['*.shop.example'])], 'https://pay.shop.example/')).toBe('live')
    expect(name([production, env('same', 'dev', 'https://shop.example/')], 'https://shop.example/')).toBe('live')
  })
  test('nothing else is', () => {
    for (const address of ['https://shop.example.test/', 'https://myshop.example/', 'https://example/', '']) expect([address, name([production, staging], address)]).toEqual([address, null])
    expect(name([], 'https://shop.example/', 'live')).toBeNull()
    expect(name([env('live', 'production', null)], 'https://shop.example/')).toBeNull()
  })
})

const RULE = '0193e000-0000-7000-8000-0000000000a1'
describe('the bodies', () => {
  test('a link says a limit with its side, that it is about the rule as a whole, or that it still fits', () => {
    for (const right of [{}, { limit: '50 EUR', side: 'at' }, { limit: null }, { fits: true }]) expect([right, LinkTestRuleBody.safeParse(right).success]).toEqual([right, true])
    for (const wrong of [{ limit: '50 EUR' }, { side: 'at' }, { limit: null, side: 'at' }, { limit: ' ', side: 'at' }, { limit: 'x'.repeat(61), side: 'at' }, { limit: '50 EUR', side: 'near' }, { fits: false }]) expect([wrong, LinkTestRuleBody.safeParse(wrong).success]).toEqual([wrong, false])
  })
  test('another system than the old and the new one has a name', () => {
    const run = { name: 'Old shop', caseIds: [RULE] }
    expect(CreateTestRunBody.parse(run)).not.toHaveProperty('system')
    expect(CreateTestRunBody.safeParse({ ...run, system: 'live' }).success).toBe(false)
    const wrong = (system: 'old' | 'new' | 'other' | null, systemName?: string) => checkTestRunFields({ name: 'Old shop', system, ...(systemName === undefined ? {} : { systemName }) }).map((p) => [p.field, p.rule])
    expect([wrong(null), wrong('old'), wrong('new', ''), wrong('other', 'Branch in Bern')]).toEqual([[], [], [], []])
    expect([wrong('other'), wrong('other', ' '), wrong('other', 'x'.repeat(101)), wrong('other', 'a\nb')]).toEqual([[['body.systemName', 'required']], [['body.systemName', 'required']], [['body.systemName', 'max_chars']], [['body.systemName', 'single_line']]])
  })
  test('proposals of before RUL-8 are read as they were', () => {
    const old = { id: 'p1', kind: 'test_cases', summary: 'One', specId: null, specTitle: null, cases: [{ title: 'A', steps: [{ action: 'Do', expected: 'See' }], criteria: [] }], applied: null }
    expect(AgentChatProposal.parse(old)).toEqual(old as never)
  })
})
