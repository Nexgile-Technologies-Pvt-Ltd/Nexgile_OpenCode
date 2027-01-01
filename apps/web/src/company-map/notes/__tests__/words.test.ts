/** What the pages say of a note and a term beside the company map (CMP-6), and what an address of their list means. */
import { expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { CompanyNote } from '@nexgile/platform-client'
import { otherOrigins } from '../FromNotes'
import { askedIn } from '../NotesPage'
import { aboutWords, choiceWords, noteProblem, stateWords, whereWords } from '../words'

setupI18n()
const { t } = i18n

const ID = '0198c1a0-0000-7000-8000-00000000000'
const note: CompanyNote = {
  id: `${ID}2`, of: `${ID}3`, from: 'note', about: { word: 'Active customer' }, text: 'One with a paid order in the last 90 days.', place: { id: `${ID}4`, name: 'sales', key: null }, writer: { id: `${ID}1`, name: 'Mia Member' },
  writtenAt: '2026-12-30T10:00:00.000Z', state: 'differs', why: null, entry: { kind: 'word', id: 'active-customer', title: 'Active customer', text: 'One with an order in the last 12 months.', state: 'approved', counts: true },
  differsBy: '90 days', isCompared: true, decided: null, asked: null, version: 1, may: { decide: true, ask: true },
}
const term: CompanyNote = { ...note, from: 'term', place: { id: `${ID}4`, name: 'Shop', key: 'SHOP' } }

test('where it stands and who wrote it, also when they are gone and when it is for everybody', () => {
  expect(whereWords(t, note)).toBe('Note on the database sales, Mia Member')
  expect(whereWords(t, term)).toBe('Term in Specs, project Shop, Mia Member')
  expect(whereWords(t, { ...term, place: null })).toBe('Term in Specs for the whole organisation, Mia Member')
  expect(whereWords(t, { ...note, writer: null })).toBe('Note on the database sales, somebody who is not here any more')
  expect(aboutWords(note)).toBe('Active customer')
  expect(aboutWords({ about: { table: 'sales.orders_old' } })).toBe('sales.orders_old')
})

test('a contradiction says its own words where there are any, and that nobody could compare the two', () => {
  expect(stateWords(t, note)).toEqual({ text: 'Says “90 days”', tone: 'bad' })
  expect(stateWords(t, { ...note, differsBy: null })).toEqual({ text: 'Says something else', tone: 'bad' })
  expect(stateWords(t, { ...note, differsBy: null, isCompared: false })).toEqual({ text: 'Nobody could compare them', tone: 'warn' })
  expect((['taken_over', 'proposed', 'own', 'none', 'unread'] as const).map((state) => stateWords(t, { ...note, state }))).toEqual([
    { text: 'Taken over', tone: 'good' }, { text: 'Waits for approval', tone: 'warn' }, { text: 'Right where it stands', tone: 'quiet' }, { text: 'No entry', tone: 'quiet' }, { text: 'Not read yet', tone: 'quiet' },
  ])
})

test('each answer says what it does, where the note or the term stands', () => {
  expect(choiceWords(t, 'entry', note).means).toBe('The note shows the text of the map from now on.')
  expect(choiceWords(t, 'this', term)).toEqual({ label: 'The term', means: 'Its words become a draft of the entry, written by Mia Member. They count as soon as somebody else has approved them.' })
  expect(choiceWords(t, 'this', { ...note, writer: null }).means).toBe('Its words become a draft of the entry. They count as soon as somebody else has approved them.')
  expect([note, term, { ...term, place: null }].map((one) => choiceWords(t, 'both', one).means)).toEqual([
    'The note counts for the database sales, and the map everywhere else.', 'The term counts in the project Shop, and the map everywhere else.', 'The term counts in Specs, and the map everywhere else.',
  ])
})

test('a refusal says what to do, and whether what is shown is old', () => {
  const refused = (status: number, code: string, details: object = {}) => Object.assign(new Error(code), { status, code, details })
  expect(['version_conflict', 'out', 'asked', 'gone'].map((reason) => noteProblem(refused(409, 'conflict', { reason })))).toEqual([
    { key: 'companyMap.notes.refused.changed', isOld: true }, { key: 'companyMap.notes.refused.out', isOld: true }, { key: 'companyMap.notes.refused.asked', isOld: true }, { key: 'companyMap.notes.refused.writerGone', isOld: true },
  ])
  expect(noteProblem(refused(403, 'forbidden'))).toMatchObject({ key: 'companyMap.notes.refused.notAllowed', notAllowed: true })
  expect(noteProblem(refused(404, 'not_found'))).toMatchObject({ key: 'companyMap.notes.refused.notThere', gone: true })
  expect(noteProblem(refused(403, 'feature_disabled'))).toMatchObject({ isOff: true })
})

test('a note that became the entry is not said twice, and every other place stays', () => {
  const nothing = { quote: null, place: null, foundBy: null, access: 'not_kept' as const }
  const mine = { ...nothing, kind: 'person' as const, place: 'Note on the database sales', quote: 'One with a paid  order in the last 90 days.' }
  const database = { ...nothing, kind: 'database' as const }
  const others = [{ ...mine, quote: 'Another sentence.' }, { ...database, place: 'shop.orders' }, { ...nothing, kind: 'person' as const, place: 'A talk in November' }]
  expect(otherOrigins([mine, database, ...others], [note])).toEqual(others)
  expect(otherOrigins([mine, database, ...others], [])).toEqual([mine, database, ...others])
})

test('an address asks for what it can mean, and for nothing else', () => {
  expect(askedIn('?state=differs&query=active%20customer&entry=word%2Factive-customer')).toEqual({ state: 'differs', query: 'active customer', entry: 'word/active-customer' })
  expect(askedIn('?state=gone&entry=..%2F..%2Fetc%20passwd')).toEqual({ state: null, query: '', entry: null })
  expect(askedIn('')).toEqual({ state: null, query: '', entry: null })
  expect(askedIn(`?query=${'x'.repeat(500)}`).query).toHaveLength(200)
})
