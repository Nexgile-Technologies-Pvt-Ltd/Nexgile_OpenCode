/** Bring this page to the new form (DPH-1): who has the entry, on which page, and what the card says of the job. */
import { describe, expect, test } from 'bun:test'
import type { AgentJob } from '@nexgile/platform-client'
import { en as t } from '../../__tests__/fixtures'
import { hasLineRule, mayBringToNewForm, newFormCard } from '../NewForm'

const nothing = { onCancel: async () => {}, onShow: () => {}, onStart: async () => {}, onClose: () => {} }
const job = (o: Partial<AgentJob>, counts?: { rules: number; left: number; more: number }) =>
  ({ id: 'j', status: 'succeeded', errorCode: null, suggestionCount: counts?.rules ?? null, ...(counts ? { result: { kind: 'requirement_form', counts } } : {}), ...o }) as AgentJob
const card = (of: AgentJob, mayCancel = true, problem: Parameters<typeof newFormCard>[2] = null) => newFormCard(of, mayCancel, problem, nothing, t)

test('the entry is for who may edit a feature, not for a document that is only shared', () => {
  const feature = { kind: 'feature' as const, allowed: ['document.read', 'document.edit'] }
  expect(mayBringToNewForm(feature)).toBe(true)
  expect(mayBringToNewForm({ ...feature, allowed: ['document.read', 'document.suggest'] })).toBe(false)
  expect(mayBringToNewForm({ ...feature, kind: 'requirements' })).toBe(false)
  expect(mayBringToNewForm({ ...feature, shared: true })).toBe(false)
})

test('a page has something to bring to the new form while one rule is a line of its own', () => {
  const deep = '# Orders\n\n## Requirements\n\n### REQ-ORD-001: Title\n\n#### Acceptance Criteria\n\n1. One is one.\n'
  expect(hasLineRule(deep)).toBe(false)
  expect(hasLineRule('# Orders\n\nWhat clerks do.\n')).toBe(false)
  expect(hasLineRule(`${deep}\n## Behaviour and rules\n\n- An old one.\n`)).toBe(true)
})

describe('the card', () => {
  test('while the agent works: who may stop it can, and the others have no card', () => {
    expect(card(job({ status: 'running' }))).toMatchObject({ title: 'The agent writes the new form', main: { label: 'Cancel' } })
    expect(card(job({ status: 'queued' }), false)).toBeNull()
    expect(card(job({ status: 'canceled', errorCode: 'canceled' }))).toBeNull()
  })

  test('done: how many wait, how many stay, and the way to the suggestions', () => {
    const done = card(job({}, { rules: 12, left: 0, more: 0 }))!
    expect(done).toMatchObject({ kind: 'done', title: '12 rules have their new form as suggestions', main: { label: 'Show the suggestions' }, quiet: { label: 'Close' } })
    expect(done.text).toBe('Accept or reject each one beside the text. Each rule keeps its number.')
    const one = card(job({}, { rules: 1, left: 1, more: 0 }))!
    expect([one.title, one.text]).toEqual(['1 rule has its new form as a suggestion', 'Accept or reject each one beside the text. Each rule keeps its number. 1 rule stays as it is.'])
  })

  test('a page with more rules than one job takes: the next ones are one press away', () => {
    const done = card(job({}, { rules: 58, left: 2, more: 1140 }))!
    expect(done.text).toContain('2 rules stay as they are. 1,140 rules more are left for the next time.')
    expect(done.quiet).toMatchObject({ label: 'Go on with the next rules' })
    expect(card(job({}, { rules: 0, left: 60, more: 5 }))).toMatchObject({ title: 'No rule got a new form', main: { label: 'Go on with the next rules' }, quiet: { label: 'Close' } })
  })

  test('nothing came of it, or it failed: the reason, and another try', () => {
    expect(card(job({}, { rules: 0, left: 3, more: 0 }))).toMatchObject({ kind: 'warning', title: 'No rule got a new form', main: { label: 'Try again' } })
    const failed = card(job({ status: 'failed', errorCode: 'timeout' }))!
    expect(failed).toMatchObject({ title: 'The new form was not written', text: 'The agent took too long and was stopped. No changes were suggested.', main: { label: 'Try again' }, quiet: { label: 'Close' } })
    // the report of an old job may be gone
    expect(card(job({ suggestionCount: 4 }))).toMatchObject({ title: '4 rules have their new form as suggestions' })
  })

  test('why the last press on it did nothing stands on the card', () => {
    expect(card(job({}, { rules: 2, left: 0, more: 3 }), true, { key: 'specs.refusals.formWaits' })).toMatchObject({ problem: 'Every rule of this page has its new form as a suggestion already. Accept or reject them first.' })
  })
})
