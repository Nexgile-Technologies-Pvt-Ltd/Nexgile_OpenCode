/** A person says what a word is: agents read it from then on, the record says who has done it, and two people do not overwrite each other. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { systemClock } from '../../clock/index.ts'
import { deletePersonalData, StoredRunRecord, verifyRecord } from '../../record/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { type Correction, isUnclear, linesOf, type OwnerOfFile, ReadPages, textOfPages, WordCorrections, wordsOf } from '../index.ts'
import { KEYS, newOwner, pageOf } from './support.ts'

let t: TestStore
let sql: SQL
let owner: OwnerOfFile
let record: StoredRunRecord
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  record = new StoredRunRecord({ store: t.store, clock: systemClock, keys: KEYS })
}, 30_000)
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => void (owner = await newOwner(t.store)))

let count = 0
const pages = (lines: string[]) => new ReadPages({ store: t.store, keys: KEYS, clock: systemClock, languagesOf: () => ({ codes: ['eng'], folder: null }), reader: { read: async () => ({ ok: true, read: { ...pageOf(...lines), isBlank: false } }) } })
/** A file with one page, on which this stands. */
async function read(...lines: string[]): Promise<string> {
  const id = `file-${++count}-to-correct`
  await pages(lines).read(owner, { id, form: 'picture', bytes: new Uint8Array(1) }, [1])
  return id
}
const kept = async (fileId: string) => (await pages([]).kept(owner, fileId)).get(1)!
const correct = (fileId: string, change: Partial<Correction> & Pick<Correction, 'word' | 'was' | 'now'>) => new WordCorrections({ store: t.store, keys: KEYS, record, clock: systemClock }).correct(owner, { fileId, page: 1, since: null, by: 'mia', ...change })
const events = async () => (await record.read({ ...owner, after: 0, limit: 100 })).map(({ actor, event }) => ({ by: 'id' in actor && actor.id, ...event }))

describe('a word', () => {
  test('that was read wrongly is what the person has written, for everybody who reads the page after it', async () => {
    const id = await read('Pumps | l2?', 'Hoses | 4')
    const before = await kept(id)
    expect([linesOf(before.content!), before.words, before.unsure]).toEqual([['Pumps | l2 [not sure: l2]', 'Hoses | 4'], 4, 1])
    const done = await correct(id, { word: 2, was: 'l2', now: '12' })
    const after = await kept(id)
    expect(done).toEqual({ kind: 'done', page: { ...after, certainty: expect.closeTo(after.certainty, 3) } })
    expect([linesOf(after.content!), after.words, after.unsure, after.certainty]).toEqual([['Pumps | 12', 'Hoses | 4'], 4, 0, expect.closeTo(95 + 5 * (2 / 13), 3)])
    // its place in the picture stays, with what was read there
    expect(wordsOf(after.content!)[1]).toEqual({ ...wordsOf(before.content!)[1]!, text: '12', certainty: 100, isSure: true, corrected: { was: 'l2', by: 'mia', at: expect.any(String) } })
    expect(textOfPages([after], true).notes).toEqual(['This is a picture, and a program has read the text in it: 4 words, all of them sure.'])
    expect(await events()).toEqual([{ by: 'mia', type: 'file.corrected', v: 1, file: id, page: 1, word: 2, was: 'l2', now: '12' }])
    // the words lie encrypted in both places
    const lies = JSON.stringify(await sql`select private, details from run_events where run_id = ${owner.runId}`) + JSON.stringify(await sql`select content from read_pages where file_id = ${id}`)
    expect(lies).not.toMatch(/l2"|"12"/)
    expect(await verifyRecord({ store: t.store }, owner)).toMatchObject({ events: 1, problem: null })
  })

  test('that was read rightly is sure when somebody has said so, and one that is none is gone', async () => {
    const id = await read('Total 640.00? .?', '~?')
    await correct(id, { word: 2, was: '640.00', now: '640.00' })
    await correct(id, { word: 3, was: '.', now: '' })
    await correct(id, { word: 4, was: '~', now: '' })
    const page = await kept(id)
    expect([linesOf(page.content!), page.words, page.unsure]).toEqual([['Total 640.00'], 2, 0])
    expect((await events()).map((event) => event.type === 'file.corrected' && [event.word, event.was, event.now])).toEqual([[2, '640.00', '640.00'], [3, '.', ''], [4, '~', '']])
  })

  test('can be corrected again, and what the program has read stays with it', async () => {
    const id = await read('Total 64O?')
    await correct(id, { word: 2, was: '64O', now: '641' })
    const { corrected } = wordsOf((await kept(id)).content!)[1]!
    expect(await correct(id, { word: 2, was: '641', since: corrected!.at, now: '640', by: 'olga' })).toMatchObject({ kind: 'done' })
    expect(wordsOf((await kept(id)).content!)[1]).toMatchObject({ text: '640', corrected: { was: '64O', by: 'olga' } })
    expect((await events()).map((event) => event.type === 'file.corrected' && [event.by, event.was, event.now])).toEqual([['mia', '64O', '641'], ['olga', '641', '640']])
  })

  test('a page that nobody could read becomes one that agents read, when its words are looked at', async () => {
    const id = await read('Dear? shop?')
    expect(textOfPages([await kept(id)], true)).toMatchObject({ unclear: [1] })
    await correct(id, { word: 1, was: 'Dear', now: 'Dear' })
    expect(isUnclear(await kept(id))).toBe(true)
    await correct(id, { word: 2, was: 'shop', now: 'shop' })
    expect(textOfPages([await kept(id)], true)).toMatchObject({ unclear: [], parts: new Map([[1, [{ place: '', text: 'Dear shop' }]]]) })
  })
})

describe('at the same time', () => {
  test('the same answer twice is one, also of two people', async () => {
    const id = await read('Total 64O?')
    const all = await Promise.all(['mia', 'mia', 'olga'].map((by) => correct(id, { word: 2, was: '64O', now: '640', by })))
    expect(all.map(({ kind }) => kind)).toEqual(['done', 'done', 'done'])
    expect(await events()).toHaveLength(1)
  })

  test('another answer for the same word is not taken, and the second one hears of the first', async () => {
    const id = await read('Total 64O?')
    const all = await Promise.all([correct(id, { word: 2, was: '64O', now: '640' }), correct(id, { word: 2, was: '64O', now: '641', by: 'olga' })])
    const [first, second] = all.toSorted((a, b) => b.kind.localeCompare(a.kind))
    expect([first!.kind, second]).toMatchObject(['done', { kind: 'changed', is: expect.stringMatching(/^64[01]$/), by: expect.stringMatching(/^(mia|olga)$/) }])
    expect(await events()).toHaveLength(1)
    // somebody has said that it was read rightly, which the other one has not seen
    const other = await read('Total 640?')
    await correct(other, { word: 2, was: '640', now: '640' })
    expect(await correct(other, { word: 2, was: '640', now: '649', by: 'olga' })).toMatchObject({ kind: 'changed', is: '640', by: 'mia' })
  })

  test('ten people correct ten words of one page, and none is lost', async () => {
    const id = await read(Array.from({ length: 10 }, (_, index) => `w${index}?`).join(' '))
    const all = await Promise.all(Array.from({ length: 10 }, (_, index) => correct(id, { word: index + 1, was: `w${index}`, now: `right${index}`, by: `person-${index}` })))
    expect(all.every(({ kind }) => kind === 'done')).toBe(true)
    const page = await kept(id)
    expect([linesOf(page.content!), page.unsure, (await events()).length]).toEqual([[Array.from({ length: 10 }, (_, index) => `right${index}`).join(' ')], 0, 10])
  }, 30_000)
})

test('nothing is written for a word, a page, a file or a run that is not there, nor after the data of the case is deleted', async () => {
  const id = await read('Total 64O?')
  const word = { word: 2, was: '64O', now: '640' }
  expect(await correct(id, { ...word, word: 3 })).toEqual({ kind: 'unknown' })
  expect(await correct(id, { ...word, page: 2 })).toEqual({ kind: 'unknown' })
  expect(await correct('file-of-nobody', word)).toEqual({ kind: 'unknown' })
  // the number of the file with the run of somebody else
  const other = await newOwner(t.store)
  expect(await new WordCorrections({ store: t.store, keys: KEYS, record, clock: systemClock }).correct(other, { fileId: id, page: 1, by: 'mia', since: null, ...word })).toEqual({ kind: 'unknown' })
  expect(await events()).toEqual([])
  await sql`update runs set state = 'done', ended_at = now() where id = ${owner.runId}`
  await deletePersonalData({ store: t.store, clock: systemClock, keys: KEYS }, 'finance', owner.caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'asked for it' })
  expect(await correct(id, word)).toEqual({ kind: 'unknown' })
})
