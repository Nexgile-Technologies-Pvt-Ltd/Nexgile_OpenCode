/** Where the texts of a call stand, what changes when somebody writes others, and which of them a person wrote. */
import { describe, expect, test } from 'bun:test'
import { mergeDrafts, EMPTY_MAP, changeContent } from '../../entry/index.ts'
import { draftFromOpenApi } from '../../from-openapi/index.ts'
import { descriptionOf, fieldsOf, isTooLong, LONGEST, placesOfPerson, textsOf, withTexts, type CallTexts } from '../index.ts'
import { callsOf, entryOf, READ_AT, SHOP_API } from './shop.ts'

const calls = await callsOf()
const call = (id: string) => calls.find(({ content }) => content.id === id)!.content
const ALL: Omit<CallTexts, 'fields'> = { title: 'Read the state of an order', when: 'Says whether an order is open, packed, on its way or delivered.', whenNot: 'Not for returns. Take read-return for them.', words: ['order status', 'where is my order'] }

describe('texts and content', () => {
  test('what is written is read again, and nothing else of the call changes', () => {
    const before = call('get-ord-st')
    const after = withTexts(before, { ...ALL, fields: { 'input.id': 'The number of the order', 'output.st': 'How far the order is' } })
    expect(textsOf(after)).toEqual({ ...ALL, fields: { 'input.id': 'The number of the order', 'output.id': null, 'output.st': 'How far the order is', 'output.ts': null } })
    expect(after.description).toBe('Says whether an order is open, packed, on its way or delivered.\nNot for returns. Take read-return for them.\nFound by: order status, where is my order')
    const bare = (content: unknown) => JSON.parse(JSON.stringify(content, (key, value) => (key === 'description' || key === 'title' ? undefined : value)))
    expect(bare(after)).toEqual(bare(before))
    expect(textsOf(before)).toMatchObject({ title: 'gets obj', when: null, whenNot: null, words: [] })
  })

  test('a German text gets a German line for its words', () => {
    const description = descriptionOf({ when: 'Zeigt, wie weit eine Bestellung ist.', whenNot: 'Nicht für Rücksendungen.', words: ['Status', 'Lieferstand'] })
    expect(description).toEndWith('\nGefunden über: Status, Lieferstand')
    expect(textsOf({ id: 'x', title: 'x', description: description! })).toMatchObject({ when: 'Zeigt, wie weit eine Bestellung ist.', whenNot: 'Nicht für Rücksendungen.', words: ['Status', 'Lieferstand'] })
  })

  test('one place alone changes, the others stay, and an empty text takes the old one away', () => {
    const all = withTexts(call('get-ord-st'), { ...ALL, fields: { 'input.id': 'The number of the order' } })
    expect(textsOf(withTexts(all, { words: [] }))).toMatchObject({ ...ALL, words: [], fields: { 'input.id': 'The number of the order' } })
    expect(textsOf(withTexts(all, { whenNot: null })).whenNot).toBeNull()
    expect(withTexts(all, { when: null, whenNot: null, words: [] }).description).toBeUndefined()
    expect(textsOf(withTexts(all, { fields: { 'input.id': '' } })).fields['input.id']).toBeNull()
    expect(withTexts(all, {})).toEqual(all)
  })

  test.each([
    ['When somebody only asks for the price.', 'Not for this: When somebody only asks for the price.'],
    ['Wenn jemand nur nach dem Preis fragt.', 'Nicht dafür: Wenn jemand nur nach dem Preis fragt.'],
    ['Not for returns.', 'Not for returns.'], ['Take read-return for returns.', 'Take read-return for returns.'], ['Nicht für Rücksendungen.', 'Nicht für Rücksendungen.'],
  ])('"when not" never reads as one more reason to take the call: %s', (typed, says) => {
    const when = says.startsWith('Nicht') ? 'Zeigt, wie weit eine Bestellung ist.' : ALL.when
    const once = withTexts(call('get-ord-st'), { ...ALL, when, whenNot: typed })
    expect(textsOf(once)).toMatchObject({ when, whenNot: says, words: ALL.words })
    // and another change of the call writes it no second time
    expect(textsOf(withTexts(once, { when: 'Another sentence.' })).whenNot).toBe(says)
  })

  test('a text of several lines without these three stays one text', () => {
    const description = 'One invoice.\nIt has an amount.\nDone once a day.'
    expect(textsOf({ id: 'x', title: 'x', description })).toMatchObject({ when: description, whenNot: null, words: [] })
    expect(textsOf({ id: 'x', title: 'x', description: 'Not for guests.' })).toMatchObject({ when: 'Not for guests.', whenNot: null })
  })

  test('the longest texts fit into a description, one more is too long', () => {
    const longest: CallTexts = { title: 'a'.repeat(LONGEST.title), when: 'b'.repeat(LONGEST.when), whenNot: `Not ${'c'.repeat(LONGEST.whenNot - 4)}`, words: Array.from({ length: LONGEST.words }, () => 'd'.repeat(LONGEST.word)), fields: { 'input.id': 'e'.repeat(LONGEST.field) } }
    expect(isTooLong(longest)).toBe(false)
    expect(isTooLong({ ...longest, when: 'b'.repeat(20_000) })).toBe(true)
  })

  test('the fields of lists and of groups are named by their way, and an input that is needed says so', () => {
    expect(fieldsOf(call('rsv-stk')).map(({ place, needed }) => [place, needed]).filter(([place]) => String(place).startsWith('input'))).toEqual([['input.sku', true], ['input.qty', true], ['input.until', false]])
    expect(fieldsOf(call('get-shp-evt')).map(({ place }) => place)).toEqual(['input.id', 'output.evts', 'output.evts[].ts', 'output.evts[].town', 'output.evts[].st'])
  })
})

describe('what a person wrote', () => {
  test('is every text that is another one than the machine found, and nothing else', () => {
    const found = call('get-ord-st')
    expect([...placesOfPerson(entryOf(found))]).toEqual([])
    const mine = withTexts(found, { title: 'State of an order', fields: { 'input.id': 'The number on the confirmation' } })
    expect([...placesOfPerson(entryOf(found, mine))].toSorted()).toEqual(['input.id', 'title'])
    // a text of the file that a person took away can get a new one
    const good = call('get-invoice')
    expect([...placesOfPerson(entryOf(good, withTexts(good, { when: null })))]).toEqual([])
  })

  test('stays when the file is taken in again with a new version of the same call', async () => {
    const drafts = async (text: string) => {
      const found = await draftFromOpenApi({ text, ref: 'shop-api.yaml', connection: 'shop', readAt: READ_AT })
      if (!found.ok) throw new Error(found.message)
      return found.finds
    }
    const by = { kind: 'person', id: 'person:1', roles: [] } as const
    const first = await mergeDrafts(EMPTY_MAP, await drafts(SHOP_API), { kind: 'program', name: 'from-openapi' }, READ_AT)
    const entry = first.map.entries.find(({ content }) => content.id === 'get-ord-st')!
    const changed = changeContent(entry, withTexts(entry.content, { title: 'State of an order' }), by, READ_AT)
    if (!changed.ok) throw new Error(changed.message)
    const again = await mergeDrafts({ ...first.map, entries: first.map.entries.map((one) => (one === entry ? changed.entry : one)) }, await drafts(SHOP_API.replace('"gets obj"', '"Get the obj state"')), { kind: 'program', name: 'from-openapi' }, READ_AT)
    const kept = again.map.entries.find(({ content }) => content.id === 'get-ord-st')!
    expect(kept.content.title).toBe('State of an order')
    expect([...placesOfPerson(kept)]).toEqual(['title'])
  })
})
