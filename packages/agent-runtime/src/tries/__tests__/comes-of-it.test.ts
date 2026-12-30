/** What would come of a yes stands at the question of a try too, as far as an answer to Studio may be long. */
import { expect, test } from 'bun:test'
import { TRY_LIMITS, TryStep } from '@nexgile/agent-spec/studio-link'
import type { Approval, ApprovalRequest } from '../../contracts/index.ts'
import { approvalAsk } from '../steps.ts'

const asked = (shows?: ApprovalRequest['shows']) => {
  const request = {
    title: 'Send the offer', actionId: 'send-offer', input: { template: 'offer' }, amount: null, effect: 'final', askedBy: 'system-check', twoPeople: false,
    people: { role: 'role:sales-lead', standInRole: null, deadline: '2027-01-06T09:00:00.000Z', end: '2027-01-06T09:00:00.000Z' }, ...(shows && { shows }),
  } as unknown as ApprovalRequest
  // as Studio reads it
  const { about } = TryStep.shape.asks.element.parse(JSON.parse(JSON.stringify(approvalAsk({ approvalId: 'approval-1', request, state: 'open', decisions: [] } as unknown as Approval, 'sales-lead'))))
  return about.kind === 'approval' ? about : null
}

test('the finished text, who gets it and who is left out, without what only the sender needs', () => {
  const about = asked({ parts: [{ to: 'Kim Example', title: 'Your offer', text: 'Dear Kim Example,', raw: { id: '003-kim' } }], people: 1, leftOut: [{ name: 'Mo Muster', why: 'wants_none' }] })
  expect(about?.shows).toEqual({ as: null, parts: [{ to: 'Kim Example', title: 'Your offer', text: 'Dear Kim Example,', files: [] }], others: [], people: 1, records: null, leftOut: [{ name: 'Mo Muster', why: 'wants_none' }], facts: [] })
  expect(JSON.stringify(about)).not.toContain('003-kim')
  expect(asked()).not.toHaveProperty('shows')
})

test('of many letters the first five, and of a long one its beginning', () => {
  const letters = Array.from({ length: 12 }, (_, at) => ({ to: `Person ${at + 1}`, text: 'Dear customer,' }))
  const many = asked({ parts: letters, people: 12 })?.shows
  expect([many?.parts.length, many?.others]).toEqual([5, letters.slice(5).map(({ to }) => to)])
  const long = asked({ parts: [{ text: 'a'.repeat(TRY_LIMITS.toolValueBytes + 1) }] })?.shows
  expect(long?.parts[0]?.text).toBe(`${'a'.repeat(TRY_LIMITS.toolValueBytes)}…`)
})
