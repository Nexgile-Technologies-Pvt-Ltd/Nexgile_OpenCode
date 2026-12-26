import { describe, expect, test } from 'bun:test'
import { signOfRules, stillFits, toldRules } from '../fitting.ts'

const FEATURE = ['# Freeze days', '', '## Requirements', '', '- REQ-FRZ-001: Nobody releases on 24 December.', '- REQ-FRZ-002: Nobody releases on a Saturday.', ''].join('\n')
const rules = toldRules(FEATURE)
const about = { ref: 'REQ-FRZ-001', rule: rules[0]!.text, suggestionId: null }
const none = { ref: null, rule: null, suggestionId: null, toldOf: signOfRules(rules) }

describe('what the agent said of a feature, once its rules changed', () => {
  test('the same rules, whatever else the feature says', () => {
    const now = toldRules(FEATURE.replace('# Freeze days\n', '# Freeze days\n\nWhen nobody may release.\n'))
    expect(stillFits([about, none], now)).toBe(true)
    expect(stillFits([], [])).toBe(true)
  })

  test('a finding about a rule fits while that rule reads as it did', () => {
    expect(stillFits([about], toldRules(FEATURE.replace('a Saturday', 'a Sunday')))).toBe(true)
    expect(stillFits([about], toldRules(FEATURE.replace('24 December', '25 December')))).toBe(false)
    expect(stillFits([about], toldRules(FEATURE.replace('REQ-FRZ-001', 'REQ-FRZ-009')))).toBe(false)
    expect(stillFits([about], [])).toBe(false)
  })

  test('a finding about none of them fits while no rule was added, changed or removed', () => {
    expect(stillFits([none], toldRules(`${FEATURE}- REQ-FRZ-003: Nobody releases on a Sunday.\n`))).toBe(false)
    expect(stillFits([none], toldRules(FEATURE.replace('a Saturday', 'a Sunday')))).toBe(false)
    // the feature had no rules yet when the agent read the code
    expect(stillFits([{ ...none, toldOf: signOfRules([]) }], rules)).toBe(false)
    expect(stillFits([{ ...none, toldOf: signOfRules([]) }], [])).toBe(true)
    // read before the sign was kept: nobody can tell, and it is not paid for twice
    expect(stillFits([{ ref: null, rule: null, suggestionId: null }], rules)).toBe(true)
  })

  test('what somebody suggested is kept: the suggestion changes the feature itself', () => {
    expect(stillFits([{ ...about, suggestionId: '01a2b033-0000-7000-8000-000000000001' }, none], [])).toBe(true)
  })
})
