/** What the owner of a document writes, and what of it goes to the Runtime. */
import { expect, test } from 'bun:test'
import { type ApprovedDocument, approvalOf, casesIn, firstWritten, MISSING, refusalOf, type Written, yearAfter } from '../form.ts'
import { needsOwner } from '../owner.ts'

const TODAY = '2026-12-25'
const before = (more: Partial<ApprovedDocument> = {}): ApprovedDocument => ({
  connection: 'handbook', page: 'file/1', title: 'Returns', address: 'https://acme.test/returns', version: '1.0', owner: 'legal', from: '2026-01-01', until: '2027-06-30', holdsFor: { country: ['DE', 'AT'] }, note: 'Checked.',
  approvedBy: { id: 'lea', name: 'Lea' }, approvedAt: '2026-01-01T08:00:00.000Z', state: 'used', newerVersion: null, newerAt: null, mayApprove: true, mayWithdraw: true, ...more,
})
const written = (more: Partial<Written> = {}): Written => ({ owner: 'legal', from: TODAY, until: '2027-12-25', cases: [], note: '', ...more })

test('a year later', () => {
  expect(['2026-12-25', '2028-02-29', '2027-02-28', '2026-12-31'].map(yearAfter)).toEqual(['2027-12-25', '2029-02-28', '2028-02-28', '2027-12-31'])
})

test('a new document begins today and ends in a year, and one that was approved keeps what its owner wrote', () => {
  expect(firstWritten(TODAY, ['support-lead', 'legal'], undefined)).toEqual({ owner: 'support-lead', from: TODAY, until: '2027-12-25', cases: [], note: '' })
  expect(firstWritten(TODAY, ['support-lead', 'legal'], before())).toEqual({ owner: 'legal', from: TODAY, until: '2027-06-30', cases: [{ field: 'country', values: 'DE, AT' }], note: 'Checked.' })
  expect(firstWritten(TODAY, ['legal'], before({ from: '2027-02-01', until: '2026-12-24', note: null }))).toMatchObject({ from: '2027-02-01', until: '2027-12-25', note: '' })
  // its last day is near: a year is offered, and not the same day again
  expect(firstWritten(TODAY, ['legal'], before({ until: '2027-01-05', state: 'ends' }))).toMatchObject({ from: TODAY, until: '2027-12-25', note: 'Checked.' })
  // of another owner nothing is taken over
  expect(firstWritten(TODAY, ['support-lead'], before())).toMatchObject({ owner: 'support-lead', cases: [], note: '' })
})

test('what goes to the Runtime: no empty line, no value twice, no space around', () => {
  expect(approvalOf(written({ note: ' x ', cases: [{ field: ' country ', values: ' DE,AT , DE,, ' }, { field: ' ', values: '' }] }), TODAY)).toEqual({ owner: 'legal', from: TODAY, until: '2027-12-25', holdsFor: { country: ['DE', 'AT'] }, note: 'x' })
  expect(approvalOf(written({ from: TODAY, until: TODAY }), TODAY)).toMatchObject({ holdsFor: {}, note: null })
})

test('each mistake is said before anything is sent', () => {
  const mistakes: Array<[keyof typeof MISSING, Partial<Written>]> = [
    ['from', { from: '' }], ['until', { until: '' }], ['order', { from: '2027-02-02', until: '2027-02-01' }], ['over', { from: '2026-01-01', until: '2026-12-24' }],
    ['field', { cases: [{ field: 'a b', values: 'x' }] }], ['field', { cases: [{ field: '', values: 'x' }] }], ['values', { cases: [{ field: 'country', values: ' , ' }] }],
    ['twice', { cases: [{ field: 'country', values: 'DE' }, { field: 'country ', values: 'AT' }] }],
  ]
  for (const [missing, more] of mistakes) expect([missing, approvalOf(written(more), TODAY)]).toEqual([missing, { missing }])
  // names that every object has are names as others are
  expect(approvalOf(written({ cases: [{ field: 'constructor', values: 'x' }] }), TODAY)).toMatchObject({ holdsFor: { constructor: ['x'] } })
})

test('the words around it', () => {
  expect(casesIn({ country: ['DE', 'AT'], goods: ['bulky'] })).toBe('country: DE, AT; goods: bulky')
  expect([refusalOf('changed'), refusalOf('toString'), refusalOf(null)]).toEqual(['documents.refused.changed', null, null])
  expect((['used', 'ends', 'newer', 'over', 'later'] as const).map((state) => [needsOwner({ state, mayApprove: true }), needsOwner({ state, mayApprove: false })])).toEqual([[false, false], [true, false], [true, false], [true, false], [false, false]])
})
