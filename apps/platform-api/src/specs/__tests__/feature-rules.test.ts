/**
 * IMP-3 without a database: the lists and limits `@nexgile/platform-client` copies from `@nexgile/spec-model` (it does
 * not depend on it) are the same, and the words a coding agent gets after a document's text.
 */
import { describe, expect, test } from 'bun:test'
import * as client from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type RuleStatesNote } from '@nexgile/platform-client/mcp-tools'
import * as model from '@nexgile/spec-model/feature-rules'
import { ruleStatesText } from '../feature-rules-agent.ts'
import { criterionWords } from '../rule-change-rows.ts'

describe('the copies in platform-client', () => {
  test('sections, actions, states and limits are those of the model', () => {
    expect(client.FEATURE_RULE_SECTIONS).toEqual(model.FEATURE_RULE_SECTIONS)
    expect(client.RULE_CHANGE_ACTIONS).toEqual(model.RULE_CHANGE_ACTIONS)
    expect(client.SPEC_RULE_STATES).toEqual(model.SPEC_RULE_STATES)
    expect([client.FEATURE_RULE_LIMITS.perFeature, client.FEATURE_RULE_LIMITS.ruleChars]).toEqual([model.MAX_FEATURE_RULES, model.FEATURE_RULE_MAX_CHARS])
  })
})

const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
type Noted = RuleStatesNote['rules'][number]
const rule = (o: Partial<Noted> = {}): Noted => ({ documentId: DOC, ref: 'REQ-PAY-001', today: 'Cards up to 100 euros.', spec: 'raise-the-limit', state: 'planned', action: 'change', criterionId: '1.1', wording: 'Cards up to 500 euros.', ...o })

describe('what a coding agent reads after the text', () => {
  test('a feature: today\'s words first, then what each spec makes of the rule', () => {
    const text = ruleStatesText({ spec: null, total: 4, rules: [rule(), rule({ ref: null, state: 'in_work', action: 'replace' }), rule({ action: 'remove', wording: null, state: 'finished' }), rule({ wording: null })] })
    expect(text).toContain('the text above says what holds today')
    const lines = text.split('\n').filter((l) => l.startsWith('- '))
    expect(lines).toHaveLength(4)
    expect(lines[0]).toMatch(/^- REQ-PAY-001: today "Cards up to 100 euros\."\. The spec raise-the-limit \(planned.*\) changes it to "Cards up to 500 euros\." \(criterion 1\.1\)\.$/)
    expect(lines[1]).toMatch(/^- today .*replaces it with/)
    expect(lines[2]).toContain('removes it')
    expect(lines[3]).toContain('its criterion is gone')
  })

  test('a spec that is not finished: a plan, with the feature each rule is in; more rules than are listed are counted', () => {
    const text = ruleStatesText({ spec: { slug: 'raise-the-limit', state: 'planned' }, total: SPECS_MCP_LIMITS.ruleStates + 1, rules: Array.from({ length: SPECS_MCP_LIMITS.ruleStates }, () => rule()) })
    expect(text).toContain('What this document says is a plan')
    expect(text).toContain(`feature document ${DOC}`)
    expect(text).toContain('and 1 more')
  })
})

test('the words a link keeps of its criterion: at most 1,000 characters, no NUL, no half character', () => {
  expect(criterionWords(undefined)).toBe('')
  expect(criterionWords('a\u0000b')).toBe('ab')
  const long = criterionWords('🧾'.repeat(1_500))
  expect(Array.from(long)).toHaveLength(1_000)
  expect(long.endsWith('🧾')).toBe(true)
})
