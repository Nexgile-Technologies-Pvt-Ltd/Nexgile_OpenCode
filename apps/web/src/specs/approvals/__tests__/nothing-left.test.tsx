/**
 * A dialog of the workflow bar that stayed open in another tab, after the same person approved, took back, sent back or reopened: what each says
 * instead of its button, and that a reason that was typed stays readable. The dialogs themselves: `specs-two-tabs.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { en, render, textOf } from '../../__tests__/fixtures'
import { STEP_CHANGED } from '../ApproveDialog'
import type { StepAction, StepView } from '../model'
import { overWords, Written } from '../NothingLeft'

const step = (over: Partial<StepView> = {}): StepView => ({ phase: 'requirements', file: 'Requirements', number: 1, state: 'current', documentId: null, count: 1, required: 2, names: [], approvedAt: null, reviewers: [], actions: [], revision: 3, starter: false, pendingSuggestions: 0, openComments: 0, changedSources: 0, withoutSource: 0, contracts: [], steps: [], waitsFor: [], standsInFor: null, approvedForMe: null, outdatedNames: [], myOutdated: null, earlierNames: [], sentBack: null, ...over })
const said = (action: StepAction, over: Partial<StepView> = {}) => {
  const { key, values } = overWords(step(over), action)
  return en(key, values)
}

describe('what is said when the step is over', () => {
  const approved = { state: 'approved' as const, actions: ['reopen'] as StepAction[] }
  test('Approve: approved, approved by me while more are needed, approved for me, or changed otherwise', () => {
    expect(said('approve', approved)).toBe('Requirements is approved already.')
    expect(said('approve', { actions: ['withdraw'] })).toBe('You approved Requirements already, in another tab or on another device.')
    expect(said('approve', { actions: ['withdraw'], approvedForMe: 'Dana' })).toBe('Dana approved this document for you. Withdraw that approval to give your own.')
    expect(said('approve', { state: 'waiting' })).toBe('The approvals of Requirements changed while this was open. Close this, and look at them again.')
  })
  test('Finish, Withdraw, Send back, Reopen and Ask for a review', () => {
    expect(said('finish', approved)).toBe('Requirements is approved already.')
    expect(said('withdraw', approved)).toBe('Requirements is approved already.')
    expect(said('withdraw', { actions: ['approve'] })).toBe('Your approval of Requirements is taken back already.')
    expect(said('sendBack', { sentBack: { name: 'Dana', at: '2026-12-29T10:00:00.000Z' } })).toBe('Requirements is sent back already.')
    expect(said('sendBack')).toContain('changed while this was open')
    expect(said('reopen', { actions: ['approve'] })).toBe('Requirements is open again already.')
    // still approved: the person may no longer reopen it
    expect(said('reopen', { state: 'approved' })).toContain('changed while this was open')
    expect(said('requestReview', approved)).toBe('Requirements is approved already.')
  })
  test('a reason that was typed can still be copied; without one nothing stands there', () => {
    expect(textOf(render(<Written text={'Prices changed.\nAsk Sue.'} />))).toBe('What you wrote here was not used. Copy it if you still need it: Prices changed. Ask Sue.')
    expect(render(<Written text="  " />)).toBe('')
  })
})

test('the refusals after which the approvals are read again', () => {
  expect([...STEP_CHANGED].sort()).toEqual(['already_approved', 'forbidden', 'not_current_phase', 'not_found', 'open_points', 'phase_approved', 'phase_not_approved', 'step_not_open'])
})
