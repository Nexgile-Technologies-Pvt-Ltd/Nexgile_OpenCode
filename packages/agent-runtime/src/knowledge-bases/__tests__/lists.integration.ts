/** The documents of a base in lists (KBS-3, #1996): looking for some of them, taking out all that a look finds, and what is different between two versions. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { typesOfWord } from '@nexgile/agent-spec/file-kinds'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { type Asker, BaseRefused, type GivenDocument, type Looked } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
beforeAll(async () => {
  w = await basesWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  base = `lists-${++count}`
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})

const text = (key: string, words = `# ${key}\n\nWords of ${key}.`, more: Partial<GivenDocument> = {}): GivenDocument => ({ key, text: words, ...more })
const change = async (what: Parameters<typeof w.bases.change>[3], by: Asker = EDDIE) => {
  const { number } = await w.bases.change(AREA, by, base, what)
  await w.read()
  return w.bases.getChange(AREA, by, base, number)
}
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return [err.code, err.message]
}
const look = async (looked: Looked & { after?: string; limit?: number; version?: number } = {}, by: Asker = EDDIE) => {
  const { count, documents } = await w.bases.documents(AREA, by, base, looked)
  return [count, documents.map(({ name }) => name)]
}
const file = async (key: string, name: string, bytes: Uint8Array) => {
  const change = await w.bases.put(AREA, EDDIE, base, { key }, { name, size: bytes.length, bytes: (async function* () { yield bytes })() })
  await w.read()
  return w.bases.getChange(AREA, EDDIE, base, change.number)
}

describe('Looking for documents', () => {
  test('finds them by a part of their name or title, by the kind of their file, and by who may read them, and counts all of them', async () => {
    await change({ put: [text('travel/100%_rules'), text('travel/hotels', '# Hotels', { title: 'Nights AWAY' }), text('refunds', '# Money', { readers: ['role:clerk'] }), text('secret', '# Pay', { readers: ['person:olga'] })] })
    await file('scan', 'scan.pdf', pdfFile([{ lines: ['Page one with words.'] }]))
    expect(await look()).toEqual([5, ['refunds', 'scan', 'secret', 'travel/100%_rules', 'travel/hotels']])
    expect(await look({ words: 'away' })).toEqual([1, ['travel/hotels']])
    expect(await look({ words: 'TRAVEL/' })).toEqual([2, ['travel/100%_rules', 'travel/hotels']])
    // no sign of the person means something else than itself
    expect(await look({ words: '%_' })).toEqual([1, ['travel/100%_rules']])
    expect(await look({ words: '_' })).toEqual([1, ['travel/100%_rules']])
    expect(await look({ words: '\\' })).toEqual([0, []])
    expect(await look({ types: typesOfWord('pdf') })).toEqual([1, ['scan']])
    expect(await look({ types: typesOfWord('text') })).toEqual([4, ['refunds', 'secret', 'travel/100%_rules', 'travel/hotels']])
    expect(await look({ types: typesOfWord('picture') })).toEqual([0, []])
    expect(await look({ only: 'own_readers' })).toEqual([2, ['refunds', 'secret']])
    expect(await look({ only: 'own_readers', words: 'sec', types: typesOfWord('text') })).toEqual([1, ['secret']])
    // the count is that of all pages
    expect(await look({ limit: 2, after: 'scan' })).toEqual([5, ['secret', 'travel/100%_rules']])
    // a list that ends with its page says so, and does not lead to an empty one
    const next = async (page: { limit: number; after?: string }) => (await w.bases.documents(AREA, EDDIE, base, page)).next
    expect([await next({ limit: 5 }), await next({ limit: 4 }), await next({ limit: 2, after: 'secret' }), await next({ limit: 2, after: 'scan' })]).toEqual([null, 'travel/100%_rules', null, 'travel/100%_rules'])
  })

  test('says nothing about a document that is not for this reader, also not by the number', async () => {
    await change({ put: [text('open'), text('for-clerks', '# A', { readers: ['role:clerk'] }), text('secret', '# Pay', { readers: ['person:olga'] })] })
    expect(await look({}, SVEN)).toEqual([2, ['for-clerks', 'open']])
    expect(await look({ words: 'secret' }, SVEN)).toEqual([0, []])
    expect(await look({ only: 'own_readers' }, SVEN)).toEqual([1, ['for-clerks']])
    expect(await look({}, OLGA)).toEqual([3, ['for-clerks', 'open', 'secret']])
  })

  test('tells which ones an agent does not get as a whole', async () => {
    await change({ put: [text('whole')] })
    expect(await file('half', 'half.pdf', pdfFile([{ lines: ['Page one with words.'] }, { isScan: true }]))).toMatchObject({ unreadable: 0 })
    const { documents } = await w.bases.documents(AREA, EDDIE, base)
    expect(documents.map(({ name, about: { isInPart } }) => [name, isInPart])).toEqual([['half', true], ['whole', false]])
    expect(await look({ only: 'in_part' })).toEqual([1, ['half']])
    // one from before somebody asked has only its notes
    await w.sql`update search_documents set about = about - 'isInPart' - 'noticed' where area_id = ${AREA}`
    expect(await look({ only: 'in_part' })).toEqual([1, ['half']])
    expect((await w.bases.documents(AREA, EDDIE, base)).documents.map(({ about: { isInPart, noticed } }) => [isInPart, noticed])).toEqual([[true, null], [false, null]])
  })
})

describe('Taking out all that a look finds', () => {
  test('makes one version without them, and going back brings all of them again', async () => {
    await change({ put: [text('a/1'), text('a/2'), text('b/1', '# B', { readers: ['person:olga'] })] })
    expect(await change({ removeAll: { words: 'a/' }, seen: 1 })).toMatchObject({ version: 2, removed: 2, put: 0, waiting: 0 })
    expect(await look()).toEqual([1, ['b/1']])
    expect(await change({ removeAll: {} })).toMatchObject({ version: 3, removed: 1 })
    expect(await w.bases.get(AREA, ADA, base)).toMatchObject({ documents: 0, inUse: 3 })
    expect((await w.record()).filter(({ details }) => details.base === base && details.version === 2)).toEqual([expect.objectContaining({ type: 'base.version', by: 'eddie', details: expect.objectContaining({ removed: 2 }) })])
    await w.bases.back(AREA, EDDIE, base, 1)
    expect(await look()).toEqual([3, ['a/1', 'a/2', 'b/1']])
    // who may read a document is not lost on the way
    expect((await look({}, SVEN))[0]).toBe(2)
  })

  test('is refused when it finds none, and is only for those who change documents', async () => {
    expect((await refused(w.bases.change(AREA, EDDIE, base, { removeAll: {} })))[0]).toBe('no_difference')
    await change({ put: [text('a')] })
    expect((await refused(w.bases.change(AREA, EDDIE, base, { removeAll: { words: 'nothing' } })))[0]).toBe('no_difference')
    expect((await refused(w.bases.change(AREA, SVEN, base, { removeAll: {} })))[0]).toBe('not_allowed')
    expect((await refused(w.bases.change(AREA, BRITTA, base, { removeAll: {} })))[0]).toBe('not_allowed')
    expect((await refused(w.bases.change(AREA, NILS, base, { removeAll: {} })))[0]).toBe('not_there')
    expect(await w.bases.changes(AREA, EDDIE, base)).toHaveLength(1)
  })

  test('waits for the owner where new versions are approved', async () => {
    await change({ put: [text('a'), text('b')] })
    await w.bases.set(AREA, OLGA, base, { needsApproval: true })
    await change({ removeAll: { words: 'a' } })
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ state: 'waits', inUse: 1, latest: 2, documents: 2 })
    expect((await look({}, SVEN))[0]).toBe(2)
  })
})

describe('What somebody has seen', () => {
  test('nobody takes out a document that is another one by now, and the others can still go', async () => {
    await change({ put: [text('a'), text('b'), text('c')] })
    await change({ put: [text('a', '# a\n\nNew words.'), text('d')] })
    expect(await refused(w.bases.change(AREA, EDDIE, base, { remove: ['a', 'b'], seen: 1 }))).toEqual(['changed', 'One of these documents is not what they were in version 1: version 2 is there now. Look at it, and then send your change again.'])
    expect((await refused(w.bases.change(AREA, EDDIE, base, { removeAll: {}, seen: 1 })))[1]).toStartWith('2 of these documents are not what they were')
    expect((await refused(w.bases.change(AREA, EDDIE, base, { put: [{ key: 'a', title: 'Another title' }], seen: 1 })))[0]).toBe('changed')
    expect(await change({ remove: ['b'], seen: 1 })).toMatchObject({ version: 3, removed: 1 })
    expect(await change({ remove: ['a'], seen: 3 })).toMatchObject({ version: 4, removed: 1 })
    expect((await refused(w.bases.change(AREA, EDDIE, base, { remove: ['c'], seen: 99 })))[0]).toBe('not_there')
    expect(await look()).toEqual([2, ['c', 'd']])
  })

  test('another length of the parts makes no document another one', async () => {
    await change({ put: [text('a', `# a\n\n${'A sentence about the refund of a night. '.repeat(80)}`), text('b')] })
    await w.searching.set(AREA, EDDIE, base, { length: 400 })
    for (let i = 0; i < 5; i++) await w.read(), await w.indexer.round(AREA, new AbortController().signal)
    expect(await w.bases.get(AREA, ADA, base)).toMatchObject({ inUse: 2 })
    expect(await w.bases.compare(AREA, EDDIE, base, { from: 1, to: 2 })).toEqual({ added: 0, changed: 0, removed: 0, documents: [], next: null })
    expect(await change({ removeAll: { words: 'a' }, seen: 1 })).toMatchObject({ version: 3, removed: 1 })
  })
})

describe('What is different between two versions', () => {
  test('names what came, what was changed and what went, in both directions', async () => {
    await change({ put: [text('a'), text('b'), text('c'), text('same')] })
    await change({ put: [text('a', '# a\n\nOther words.'), { key: 'b', fields: { country: ['DE'] } }, text('new', '# New', { title: 'Brand new' })], remove: ['c'] })
    const forward = await w.bases.compare(AREA, EDDIE, base, { from: 1, to: 2 })
    expect(forward).toEqual({
      added: 1, changed: 2, removed: 1,
      next: null,
      documents: [{ name: 'a', title: 'a', what: 'changed', isOtherText: true }, { name: 'b', title: 'b', what: 'changed', isOtherText: false }, { name: 'c', title: 'c', what: 'removed', isOtherText: true }, { name: 'new', title: 'Brand new', what: 'added', isOtherText: true }],
    })
    expect(await w.bases.compare(AREA, EDDIE, base, { from: 2, to: 1 })).toMatchObject({ added: 1, changed: 2, removed: 1 })
    expect(await w.bases.compare(AREA, EDDIE, base, { from: 2, to: 2 })).toEqual({ added: 0, changed: 0, removed: 0, documents: [], next: null })
    // before the first version there was nothing
    expect(await w.bases.compare(AREA, EDDIE, base, { from: 0, to: 1 })).toMatchObject({ added: 4, changed: 0, removed: 0 })
    // the numbers are those of all pages
    expect(await w.bases.compare(AREA, EDDIE, base, { from: 1, to: 2, after: 'b', limit: 1 })).toMatchObject({ added: 1, changed: 2, removed: 1, documents: [{ name: 'c' }], next: 'c' })
    expect(await w.bases.compare(AREA, EDDIE, base, { from: 1, to: 2, limit: 4 })).toMatchObject({ documents: { length: 4 }, next: null })
  })

  test('is for whoever changes documents, because it names all of them', async () => {
    await change({ put: [text('a')] })
    const asked = { from: 0, to: 1 }
    expect((await refused(w.bases.compare(AREA, SVEN, base, asked)))[0]).toBe('not_allowed')
    expect((await refused(w.bases.compare(AREA, BRITTA, base, asked)))[0]).toBe('not_allowed')
    expect((await refused(w.bases.compare(AREA, NILS, base, asked)))[0]).toBe('not_there')
    expect((await refused(w.bases.compare(AREA, EDDIE, base, { from: 1, to: 2 })))[0]).toBe('not_there')
    await w.sql`update knowledge_versions set is_gone = true where base_id = ${base}`
    await change({ put: [text('b')] })
    expect((await refused(w.bases.compare(AREA, EDDIE, base, { from: 1, to: 2 })))[0]).toBe('is_gone')
  })
})

test('the roles to choose from have the number of their people, also a role that nobody has now, and are for whoever makes or has a base', async () => {
  await w.bases.make(AREA, ADA, { id: 'of-nobody', ...RULES, owner: 'night-shift', searchers: ['clerk', 'temps'] })
  const roles = await w.bases.choices(AREA, BRITTA)
  expect(roles).toEqual([{ role: 'administrator', people: 1 }, { role: 'builder', people: 1 }, { role: 'clerk', people: 1 }, { role: 'editors', people: 1 }, { role: 'finance-head', people: 1 }, { role: 'night-shift', people: 0 }, { role: 'stranger', people: 1 }, { role: 'temps', people: 0 }])
  expect(await w.bases.choices(AREA, OLGA)).toEqual(roles)
  for (const nobody of [SVEN, EDDIE, NILS]) expect((await refused(w.bases.choices(AREA, nobody)))[0]).toBe('not_allowed')
})
