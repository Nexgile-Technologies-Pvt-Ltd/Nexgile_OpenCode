import { expect, test } from 'bun:test'
import { type ComesOfIt, shownBefore, ShownBeforeView } from '../index.ts'

const letters = (count: number, text = 'Dear you.'): ComesOfIt => ({ parts: Array.from({ length: count }, (_, at) => ({ to: `Person ${at + 1}`, title: 'Your offer', text })), people: count })

test('what is not there is said as nothing, and what only the function needs is not shown', () => {
  const view = shownBefore({ parts: [{ to: 'Kim', text: 'Hello', files: ['f-1'], raw: { html: '<p>Hello</p>' } }], people: 1 } as ComesOfIt)
  expect(view).toEqual({ as: null, parts: [{ to: 'Kim', title: null, text: 'Hello', files: ['f-1'] }], others: [], people: 1, records: null, leftOut: [], facts: [] })
  expect(ShownBeforeView.parse(view)).toEqual(view)
  expect(shownBefore({ as: { name: 'Acme lamps', handle: '@acme-lamps' }, parts: [], leftOut: [{ name: 'Lee', why: 'wants_none' }], facts: [{ kind: 'at', value: '2027-01-21T09:00:00Z' }] })).toMatchObject({ as: { name: 'Acme lamps', handle: '@acme-lamps' }, leftOut: [{ name: 'Lee', why: 'wants_none' }], facts: [{ kind: 'at', value: '2027-01-21T09:00:00Z' }] })
})

test('of many letters the first ones are whole, and of the others everybody reads who gets them', () => {
  const view = shownBefore(letters(200))
  expect([view.parts.length, view.others.length, view.others[0], view.people]).toEqual([20, 180, 'Person 21', 200])
  expect(shownBefore(letters(20)).others).toEqual([])
  // long ones are fewer, and one is always there as a whole
  const long = shownBefore(letters(5, 'x'.repeat(90_000)))
  expect([long.parts.length, long.others.length]).toEqual([2, 3])
  expect(shownBefore(letters(2, 'x'.repeat(300_000))).parts).toHaveLength(1)
})

test('a list of records has no text, so all of them stand there', () => {
  expect(shownBefore({ parts: Array.from({ length: 200 }, (_, at) => ({ to: `Account ${at}` })), records: 200 }).parts).toHaveLength(200)
})

test('a change of rights and an older version are tables of their own, and a system that has none leaves them out', () => {
  const rights = Array.from({ length: 237 }, (_, at) => ({ who: `Person ${at + 1}`, before: 'read', after: at < 210 ? null : 'read' }))
  const view = shownBefore({ parts: [{ title: 'Travel policy.docx' }], rights, versions: [{ version: '5.0', by: 'Mia Member', at: null, comment: 'New limits', isNow: true }, { version: '4.0', by: null, at: null, comment: null }] })
  expect([view.rights!.rows.length, view.rights!.more, view.rights!.moreChanges]).toEqual([200, 37, 10])
  expect(view.rights!.rows[0]).toEqual({ who: 'Person 1', about: null, before: 'read', after: null })
  expect(view.versions!.map(({ version, isNow }) => [version, isNow])).toEqual([['5.0', true], ['4.0', false]])
  expect(ShownBeforeView.parse(view)).toEqual(view)
  expect(Object.keys(shownBefore({ parts: [] }))).not.toContain('rights')
})

test('what each picture shows for people who cannot see it stays with its part, and where the system takes no such words there is no word of it', () => {
  const view = shownBefore({ parts: [{ text: 'Two', files: ['f-1', 'f-2'], described: ['A lamp', null] }, { text: 'None', files: ['f-3'] }], facts: [{ kind: 'until', value: '2027-01-21T09:00:00Z' }] })
  expect(view.parts).toEqual([{ to: null, title: null, text: 'Two', files: ['f-1', 'f-2'], described: ['A lamp', null] }, { to: null, title: null, text: 'None', files: ['f-3'] }])
  expect(ShownBeforeView.parse(view)).toEqual(view)
})

test('words that take the place of others: more of them are whole than of letters, and one without a heading is known by how it begins', () => {
  const changes = (count: number, more: { before?: string; text?: string } = {}): ComesOfIt => ({ parts: Array.from({ length: count }, (_, at) => ({ before: `Old ${at + 1}`, text: `New ${at + 1}`, ...more })) })
  const view = shownBefore(changes(30))
  expect([view.parts.length, view.others.length, view.parts[29]]).toEqual([30, 0, { to: null, title: null, text: 'New 30', before: 'Old 30', files: [] }])
  expect(ShownBeforeView.parse(view)).toEqual(view)
  const many = shownBefore(changes(230))
  expect([many.parts.length, many.others.length, many.others[0]]).toEqual([200, 30, 'Old 201'])
  // both sides count, and one is always there as a whole
  expect(shownBefore(changes(4, { before: 'x'.repeat(60_000), text: 'y'.repeat(30_000) })).parts).toHaveLength(2)
  expect(shownBefore(changes(1, { before: 'x'.repeat(300_000), text: '' })).parts[0]!.before).toHaveLength(300_000)
  // nothing stood there before
  expect(shownBefore(changes(201, { before: '', text: `  Two\n words ${'😀'.repeat(200)}` })).others).toEqual([`Two words ${'😀'.repeat(90)}…`])
  expect(shownBefore(changes(1, { before: '' })).parts[0]).toMatchObject({ before: '', text: 'New 1' })
  // paragraphs that go have a text and no name
  expect(shownBefore({ parts: Array.from({ length: 21 }, (_, at) => ({ text: `Paragraph ${at + 1}` })) }).others).toEqual(['Paragraph 21'])
})
