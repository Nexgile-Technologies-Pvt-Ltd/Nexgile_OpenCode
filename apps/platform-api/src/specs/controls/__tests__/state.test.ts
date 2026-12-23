import { describe, expect, test } from 'bun:test'
import { CONTROL_STATES, type ControlState } from '@nexgile/platform-client'
import { standingOf, weakest, wentBack, type ControlFacts, type RequirementFacts } from '../state.ts'

const TODAY = '2026-12-23'
const requirement = (over: Partial<RequirementFacts> = {}): RequirementFacts => ({ isGone: false, isTested: true, results: ['pass'], ...over })
const proof = (goodUntil: string, isThere = true) => ({ goodUntil, isThere })
const facts = (over: Partial<ControlFacts> = {}): ControlFacts => ({ notRelevant: null, isChanged: false, requirements: [], proofs: [], ...over })
const stand = (over: Partial<ControlFacts>) => {
  const { state, reasons } = standingOf(facts(over), TODAY)
  return [state, ...reasons]
}

describe('the state of a control', () => {
  test('nothing covers it', () => {
    expect(stand({})).toEqual(['not_covered', 'no_requirement'])
    expect(stand({ requirements: [requirement({ isGone: true })] })).toEqual(['not_covered', 'requirement_gone'])
    // a file nobody uploaded, or a deleted document
    expect(stand({ proofs: [proof('2030-01-01', false)] })).toEqual(['not_covered', 'no_requirement'])
  })

  test('its requirements prove it when each part has a test and the last result of each is a pass', () => {
    expect(stand({ requirements: [requirement(), requirement({ results: ['pass', 'pass'] })] })).toEqual(['covered_proved'])
    for (const results of [[], [null], ['pass', null], ['pass', 'blocked']] as const) expect(stand({ requirements: [requirement(), requirement({ results })] })).toEqual(['covered_no_proof', 'not_tested'])
    expect(stand({ requirements: [requirement({ isTested: false })] })).toEqual(['covered_no_proof', 'not_tested'])
    expect(stand({ requirements: [requirement({ results: ['pass', 'fail'] }), requirement({ results: [null] })] })).toEqual(['covered_no_proof', 'test_failed', 'not_tested'])
  })

  test('a requirement that is gone is said, also while the others prove the control', () => {
    expect(stand({ requirements: [requirement(), requirement({ isGone: true })] })).toEqual(['covered_proved', 'requirement_gone'])
    // the failed test of a requirement that is gone counts for nothing
    expect(stand({ requirements: [requirement(), requirement({ isGone: true, results: ['fail'] })] })).toEqual(['covered_proved', 'requirement_gone'])
  })

  test('a proof is good on its last day and ended the day after', () => {
    expect(stand({ proofs: [proof(TODAY)] })).toEqual(['covered_proved'])
    expect(stand({ proofs: [proof('2026-12-22')] })).toEqual(['proof_too_old', 'proof_ended'])
    // one good proof is enough
    expect(stand({ proofs: [proof('2026-12-22'), proof('2027-01-01')] })).toEqual(['covered_proved'])
    // it stands for tests that nobody wrote, and not for one that failed
    expect(stand({ proofs: [proof('2027-01-01')], requirements: [requirement({ isTested: false, results: [] })] })).toEqual(['covered_proved'])
    expect(stand({ proofs: [proof('2027-01-01')], requirements: [requirement({ results: ['fail'] })] })).toEqual(['covered_no_proof', 'test_failed'])
    // an ended one is renewed or taken away, also when the tests pass
    expect(stand({ proofs: [proof('2026-12-22')], requirements: [requirement()] })).toEqual(['proof_too_old', 'proof_ended'])
    expect(stand({ proofs: [proof('2026-12-22')], requirements: [requirement({ results: ['fail'] })] })).toEqual(['covered_no_proof', 'test_failed', 'proof_ended'])
  })

  test('changed words put it back until somebody looked', () => {
    expect(stand({ isChanged: true, requirements: [requirement()], proofs: [proof('2030-01-01')] })).toEqual(['covered_no_proof', 'control_changed'])
    expect(stand({ isChanged: true })).toEqual(['not_covered', 'no_requirement'])
  })

  test('not relevant wins over everything', () => {
    expect(stand({ notRelevant: 'project', isChanged: true, requirements: [requirement({ results: ['fail'] })] })).toEqual(['not_relevant'])
    expect(stand({ notRelevant: 'organisation' })).toEqual(['not_relevant', 'organisation'])
  })
})

test('the organisation has the weakest state of the projects it is relevant for', () => {
  expect(weakest([])).toBe('not_covered')
  expect(weakest(['not_relevant', 'not_relevant'])).toBe('not_relevant')
  expect(weakest(['covered_proved', 'not_relevant'])).toBe('covered_proved')
  expect(weakest(['covered_proved', 'proof_too_old'])).toBe('proof_too_old')
  expect(weakest(['proof_too_old', 'covered_no_proof'])).toBe('covered_no_proof')
  expect(weakest(['covered_no_proof', 'not_covered', 'covered_proved'])).toBe('not_covered')
})

test('a control went back when it stands on less, or when its words changed', () => {
  const back = (before: ControlState, now: ControlState, changed: [boolean, boolean] = [false, false]) => wentBack({ state: before, isChanged: changed[0] }, { state: now, isChanged: changed[1] })
  const found = CONTROL_STATES.flatMap((a) => CONTROL_STATES.filter((b) => back(a, b)).map((b) => `${a} > ${b}`))
  expect(found.sort()).toEqual(['covered_no_proof > not_covered', 'covered_proved > covered_no_proof', 'covered_proved > not_covered', 'covered_proved > proof_too_old', 'proof_too_old > covered_no_proof', 'proof_too_old > not_covered'])
  expect(back('covered_no_proof', 'covered_no_proof', [false, true])).toBe(true)
  expect(back('covered_no_proof', 'covered_no_proof', [true, true])).toBe(false)
  expect(back('covered_proved', 'not_relevant', [false, true])).toBe(false)
})
