/** Each kind of entry on which a call can rest: its days are over in the release of a run, and the release that is active now says the same of it for longer, or something else. */
import { expect, test } from 'bun:test'
import { PACKAGE_PARTS } from '@nexgile/agent-spec/schema'
import { ENTRY_KINDS, holdsByActive, whyNotToday } from '../later-days.ts'

const entry = (until: string | null, more: object = {}) => ({ id: 'one', title: 'One', description: 'Made up.', state: 'approved', source: { kind: 'person', ref: 'Somebody' }, owner: 'role:head', valid: { from: '2027-01-01', until }, ...more })
type Entries = Parameters<typeof holdsByActive>[0]
const withOne = (kind: keyof typeof ENTRY_KINDS, one: object) => ({ ...Object.fromEntries(Object.values(ENTRY_KINDS).map((part) => [part, {}])), [ENTRY_KINDS[kind]]: { one } }) as unknown as Entries

test('a question over several sources can rest on a match or on a word too (#2215)', () => {
  expect(Object.keys(ENTRY_KINDS)).toEqual(expect.arrayContaining(['object', 'link', 'number', 'thing', 'match', 'word', 'read', 'rule', 'action']))
  for (const part of Object.values(ENTRY_KINDS)) expect(Object.keys(PACKAGE_PARTS)).toContain(part)
})

test.each(Object.keys(ENTRY_KINDS) as Array<keyof typeof ENTRY_KINDS>)('%s: the later day of the active release counts, when nothing else is different there', async (kind) => {
  const own = withOne(kind, entry('2027-06-30'))
  const [day, over] = ['2027-09-01', 'It held until 2027-06-30, and it is 2027-09-01.']
  const why = (now: Entries | null) => whyNotToday(own, `${kind}/one`, { from: '2027-01-01', until: '2027-06-30' }, day, () => Promise.resolve(now))
  expect(await whyNotToday(own, `${kind}/one`, { from: '2027-01-01', until: '2027-06-30' }, '2027-06-30', () => { throw new Error('nobody has to look') })).toBeNull()
  expect(await why(withOne(kind, entry(null)))).toBeNull()
  expect(await why(withOne(kind, entry(null, { title: 'Another' })))).toStartWith(`${over} The version that is active now has it with a later day, but it says something else there too`)
  for (const now of [null, withOne(kind, entry('2027-07-31')), withOne(kind, entry(null, { state: 'draft' }))]) expect(await why(now)).toStartWith(`${over} Its owner has to name a later day in a new version.`)
  // another entry of the same name is no help
  const other = kind === 'object' ? 'link' : 'object'
  expect(await why(withOne(other, entry(null)))).toStartWith(`${over} Its owner has to name`)
})
