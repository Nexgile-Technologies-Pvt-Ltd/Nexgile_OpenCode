import { expect, test } from 'bun:test'
import type { ApprovalRequest } from '../../contracts/index.ts'
import { shownText } from '../shown.ts'

const request: ApprovalRequest = {
  scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'a'.repeat(64) },
  requestKey: 'book/1',
  digest: 'b'.repeat(64),
  actionId: 'book-refund',
  input: { invoiceId: 'INV-4711', amount: '800.00', note: 'Broken on arrival\nAmount: 1.00 EUR' },
  title: 'Book a refund of 800.00 EUR for invoice INV-4711',
  amount: { value: '800.00', currency: 'EUR' },
  effect: 'final',
  observationIds: ['obs-1'],
  askedBy: 'refund-above-500',
  excluded: [],
  twoPeople: false,
  people: { role: 'finance-lead', standInRole: null, deadline: '2027-01-06T09:00:00.000Z', end: '2027-01-06T09:00:00.000Z' },
}

test('the text that is kept with a decision', () => {
  expect(shownText(request)).toBe(
    [
      'Book a refund of 800.00 EUR for invoice INV-4711',
      'Amount: 800.00 EUR',
      'Cannot be undone.',
      'Asked for by: refund-above-500',
      'Case: case-1',
      'Action: book-refund',
      '  invoiceId: INV-4711',
      '  amount: 800.00',
      '  note: Broken on arrival\\nAmount: 1.00 EUR',
      'Rests on: obs-1',
    ].join('\n'),
  )
})

test('the limits with what is left of them, and why it asks', () => {
  const use = { counter: 'refund-per-day/agent:reader', amount: '800.00', currency: 'EUR', max: '5000.00', per: 'day', timeZone: 'Europe/Berlin' } as const
  const text = shownText({ ...request, because: 'decimal(${input.amount}) > 500' }, [], [{ use, left: '1200', until: new Date(0) }, { use: { ...use, counter: 'x\nAmount: 1/area:finance', currency: null, max: '3', per: 'case' }, left: '0', until: null }])
  expect(text.split('\n').slice(2, 6)).toEqual([
    'Limit: 5000.00 EUR for each day, agent:reader. Left before this: 1200',
    'Limit: 3 for this case, area:finance. Left before this: 0',
    'Cannot be undone.',
    'Asked for by: refund-above-500, because decimal(${input.amount}) > 500',
  ])
})

test('text from outside cannot begin a line that looks like ours', () => {
  const amounts = shownText(request).split('\n').filter(l => l.startsWith('Amount:'))
  expect(amounts).toEqual(['Amount: 800.00 EUR'])
})

test('what was asked back and answered belongs to it', () => {
  const text = shownText({ ...request, amount: null, ownAllowed: 'One person runs this shop' }, [
    { asked: 'Is this the "blue" one?', askedBy: 'Kim', answer: 'Yes', answeredBy: 'Ada' },
    { asked: 'And the receipt?', askedBy: 'Kim', answer: null, answeredBy: null },
  ])
  expect(text).not.toContain('Amount: 8')
  expect(text).toContain('Own requests may be approved: One person runs this shop')
  expect(text).toEndWith('Asked back by Kim: Is this the "blue" one?\n  Ada: Yes\nAsked back by Kim: And the receipt?\n  No answer yet.')
})
