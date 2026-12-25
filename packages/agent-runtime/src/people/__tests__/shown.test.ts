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

test('it was done before, and somebody took it back', () => {
  const takenBack = { attemptId: 'attempt-2', person: 'otto', at: '2027-01-04T09:00:00.000Z' }
  expect(shownText({ ...request, askedBy: 'taken-back-check', takenBack }).split('\n').slice(3, 6)).toEqual([
    'Asked for by: taken-back-check',
    'Done before, and taken back by otto at 2027-01-04T09:00:00.000Z. A yes does it once more.',
    'Case: case-1',
  ])
  expect(shownText({ ...request, takenBack: { ...takenBack, person: null } })).toContain('\nDone before, and taken back at 2027-01-04T09:00:00.000Z.')
})

test('text from outside cannot begin a line that looks like ours', () => {
  const amounts = shownText(request).split('\n').filter(l => l.startsWith('Amount:'))
  expect(amounts).toEqual(['Amount: 800.00 EUR'])
})

test('signs that begin a line in some viewers, turn the text around or cannot be seen are written out', () => {
  const signs = ['\u0085', '\u2028', '\u2029', '\u000b', '\u000c', '\u007f', '\u202e', '\u2066', '\u2069', '\u200b', '\u200f', '\u061c', '\ufeff', '\u00ad', '\u{e0041}']
  for (const sign of signs) {
    const text = shownText({ ...request, askedBy: `Ada${sign}Amount: 1.00 EUR`, input: { note: `x${sign}Amount: 1.00 EUR`, [`x${sign}y`]: { deep: [sign] } } })
    expect([sign.codePointAt(0)!.toString(16), text.includes(sign)]).toEqual([sign.codePointAt(0)!.toString(16), false])
    expect(text.split(/[\n\r\u0085\u2028\u2029\u000b\u000c]/).filter((l) => l.startsWith('Amount:'))).toEqual(['Amount: 800.00 EUR'])
  }
  expect(shownText({ ...request, input: { note: 'a\u202eb\u{e0041}' } })).toContain('  note: a\\u{202e}b\\u{e0041}\n')
})

test('names and signs of other languages stay as they are', () => {
  for (const note of ['می\u200cخواهم', 'क्\u200dष', '👩\u200d💻 ✔\ufe0f', '退款 – Größe “ß”', 'a\u00a0b']) expect(shownText({ ...request, input: { note } })).toContain(`  note: ${note}\n`)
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
