/** What stands on the page Activity: who has done what with the memory, why, and when. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type Activity, type Call, callerText, COUNTED, doneText, mostOf, oneOf, partText, PERIODS, reasonText } from '../calls.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const call = (more: Partial<Call>): Call => ({ id: '1', at: '2027-01-04T08:00:00Z', by: 'agent', who: null, package: 'refund', agent: 'reader', run: null, case: null, did: 'read', why: '', count: 1, entries: [], ...more })

test('a look that has found nothing is not one that has read no entries', () => {
  expect([0, 1, 3].map((count) => doneText(en, call({ count })))).toEqual(['Read, and found nothing', 'Read 1 entry', 'Read 3 entries'])
  expect([1, 2].map((count) => doneText(de, call({ did: 'refused', count })))).toEqual(['1 Eintrag wurde abgelehnt', '2 Einträge wurden abgelehnt'])
})

test('it says why, and says nothing where a newer Runtime uses a word that the Console does not know', () => {
  expect(reasonText(en, call({ did: 'refused', why: 'full' }))).toBe('This memory had 200 entries, and no more fit.')
  expect(reasonText(de, call({ did: 'deleted', why: 'over' }))).toBe('Seine Zeit war um.')
  expect(reasonText(en, call({ did: 'kept', why: 'said_yes' }))).toBe('Somebody has said yes to it.')
  // the same word is another reason for something refused and for something deleted
  expect(reasonText(en, call({ did: 'refused', why: 'over' }))).toBe('Its time is over already.')
  for (const why of ['', 'nobody_knows', 'toString', 'unused']) expect([why, reasonText(en, call({ did: 'refused', why }))]).toEqual([why, null])
})

test('an agent has its package, a program its key, and a person who is gone their id', () => {
  expect(callerText(en, call({}))).toBe('refund/reader')
  expect(callerText(en, call({ by: 'program', who: { id: 'key-1', name: 'crm\u202e' } }))).toBe('Program “crm[U+202E]”')
  expect(callerText(en, call({ by: 'person', who: { id: 'person-7', name: 'Olga' } }))).toBe('Olga')
  expect(callerText(en, call({ by: 'person', who: { id: 'person-7', name: null } }))).toBe('person-7')
  expect(callerText(de, call({ by: 'runtime', package: '', agent: '' }))).toBe('Die Runtime, von selbst')
})

test('an hour and a day are those of the area, also where the clocks change', () => {
  // the hour from 2 to 3 comes twice in the night of 25 October 2026
  expect(['2026-10-25T00:00:00Z', '2026-10-25T01:00:00Z'].map((at) => partText('en', at, 'day', 'Europe/Berlin'))).toEqual(['25 October 2026 at 02:00 (GMT+2)', '25 October 2026 at 02:00 (GMT+1)'])
  expect(partText('de', '2026-10-25T01:00:00Z', 'day', 'Europe/Berlin', false)).toBe('02:00')
  expect(partText('en', '2026-10-24T22:00:00Z', 'week', 'Europe/Berlin')).toBe('25 Oct 2026')
})

test('the most is the latest of several, and none where nothing was done', () => {
  const at = (day: number, read: number): Activity['times'][number] => ({ at: `2027-01-0${day}T00:00:00Z`, counts: { ...Object.fromEntries(COUNTED.map((one) => [one, 0])), read } as Activity['all'] })
  expect(mostOf([at(1, 2), at(2, 5), at(3, 5), at(4, 0)], 'read')?.at).toBe('2027-01-03T00:00:00Z')
  expect(mostOf([at(1, 0), at(2, 0)], 'read')).toBeNull()
  expect(mostOf([at(1, 2)], 'kept')).toBeNull()
})

test('an address asks for what there is, or for nothing', () => {
  expect([oneOf(PERIODS, 'month'), oneOf(PERIODS, 'year'), oneOf(PERIODS, null), oneOf(PERIODS, '')]).toEqual(['month', null, null, null])
})
