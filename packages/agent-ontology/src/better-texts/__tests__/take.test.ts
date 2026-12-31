/** What a proposal makes of a call when a person takes it over, and what follows a call that gets another name. */
import { describe, expect, test } from 'bun:test'
import type { MapEntry } from '../../entry/index.ts'
import { changeOf, changesTexts, followNames, mayBeRenamed, nameFor, textsOf, withoutPlaces, withTexts, type TextProposal } from '../index.ts'
import { callsOf, entryOf } from './shop.ts'

const calls = await callsOf()
const callOf = (id: string) => calls.find(({ content }) => content.id === id)!
const entryWith = async (id: string, whenNot: string): Promise<MapEntry> => entryOf(callOf(id).content, withTexts(callOf(id).content, { whenNot }))
const first = calls.filter(({ kind }) => kind === 'read')[0]!.content.id
const other = calls.filter(({ kind }) => kind === 'read')[1]!.content.id

const SAID: TextProposal = {
  title: 'Read the state of an order', when: 'Tells where an order is.', whenNot: 'Not for returns.', instead: `read/${other}`, words: ['parcel'],
  fields: { 'input:id': { text: 'The number of the order.', example: 'O-100' }, 'input:st': { text: null, example: null } }, from: ['place'], thrown: [],
}

describe('a proposal that is taken over', () => {
  test('says the call that is right instead, and the example, in the language of the round', () => {
    const [en, de] = (['en', 'de'] as const).map((language) => changeOf(SAID, language, () => 'read-return'))
    expect(en).toEqual({ title: SAID.title!, when: SAID.when!, whenNot: 'Not for returns. Take read-return for it.', words: ['parcel'], fields: { 'input:id': 'The number of the order, such as O-100' } })
    expect([de!.whenNot, de!.fields]).toEqual(['Not for returns. Nimm dafür read-return.', { 'input:id': 'The number of the order, zum Beispiel O-100' }])
  })

  test('names no call that is gone, and changes no place about which it says nothing', () => {
    expect(changeOf(SAID, 'en', () => null).whenNot).toBe('Not for returns.')
    expect(changeOf({ ...SAID, title: null, when: null, whenNot: null, instead: null, words: [], fields: {} }, 'en', () => null)).toEqual({})
  })

  test('leaves out every place that a person wrote', () => {
    const change = changeOf(SAID, 'en', () => null)
    expect(withoutPlaces(change, new Set(['title', 'words', 'input:id']))).toEqual({ when: SAID.when!, whenNot: 'Not for returns.' })
    expect(withoutPlaces(change, new Set())).toEqual(change)
  })

  test('is news only when a text is another one', () => {
    const { content } = callOf(first)
    expect(changesTexts(content, {})).toBe(false)
    expect(changesTexts(content, { title: textsOf(content).title })).toBe(false)
    expect(changesTexts(content, { title: 'Something else' })).toBe(true)
  })
})

describe('the name', () => {
  test('is made of the title without its small words, and never one that another call has', () => {
    expect(nameFor('Read the state of an order', 'read', 'ord-st-get', new Set())).toBe('read-state-of-order')
    expect(nameFor('Den Stand einer Bestellung lesen', 'read', 'ord-st-get', new Set())).toBe('stand-bestellung-lesen')
    expect(nameFor('Read the state of an order', 'read', 'ord-st-get', new Set(['read-state-of-order']))).toBe('read-state-of-order-2')
    // it has the name, or the name with a number, already
    expect(nameFor('Read the state of an order', 'read', 'read-state-of-order', new Set(['read-state-of-order']))).toBe('read-state-of-order')
    expect(nameFor('Read the state of an order', 'read', 'read-state-of-order-2', new Set(['read-state-of-order']))).toBe('read-state-of-order-2')
  })

  test('stays as soon as somebody approved the call', () => {
    expect(mayBeRenamed({ state: 'draft' })).toBe(true)
    for (const entry of [{ state: 'approved' }, { state: 'outdated' }, { state: 'draft', approved: {} }, { state: 'draft', inUse: {} }]) expect(mayBeRenamed(entry as unknown as MapEntry)).toBe(false)
  })
})

describe('what follows a new name', () => {
  const names = new Map([[`read/${first}`, 'read-state-of-order']])

  test('the call itself, and a sentence of another call that names it', async () => {
    expect((await followNames(await entryWith(first, 'Not for returns.'), names)).content.id).toBe('read-state-of-order')
    const follower = await followNames(await entryWith(other, `Not for states. Take ${first} for it, or ${first}.`), names)
    expect([follower.content.id, textsOf(follower.content).whenNot]).toEqual([other, 'Not for states. Take read-state-of-order for it, or read-state-of-order.'])
  })

  test('no longer name in which it stands, and no name with other signs', async () => {
    const said = `Take ${first}-old, my-${first} or ${first}_2 for it.`
    const entry = await entryWith(other, said)
    expect(await followNames(entry, names)).toBe(entry)
    // the signs of a pattern in a name mean themselves
    const dotted = await entryWith(other, 'Take a.b for it, not axb.')
    expect(textsOf((await followNames(dotted, new Map([['read/a.b', 'c$&d']]))).content).whenNot).toBe('Take c$&d for it, not axb.')
  })

  test('what a proposal of a machine says, with its new digest', async () => {
    const entry = await entryWith(first, 'Not for returns.')
    const proposal = { content: callOf(first).content, digest: 'sha256:old', by: { kind: 'program', name: 'openapi' } }
    const { proposals } = await followNames({ ...entry, proposals: [proposal] } as unknown as MapEntry, names)
    expect(proposals![0]!.content.id).toBe('read-state-of-order')
    expect(proposals![0]!.digest).toMatch(/^sha256:(?!old)/)
  })

  test('nothing of what a machine found last: it is compared with the names of the file', async () => {
    const entry = await entryWith(first, 'Not for returns.')
    expect((await followNames(entry, names)).lastFound).toBe(entry.lastFound!)
  })

  test('an entry that names none of them is the same object', async () => {
    const entry = await entryWith(other, 'Not for returns.')
    expect(await followNames(entry, names)).toBe(entry)
  })
})
