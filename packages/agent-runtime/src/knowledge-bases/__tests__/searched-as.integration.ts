/** Searching as somebody else (KBS-5): only what they get, only for the owner and an administrator, and the record says who has looked. And each part says why it was found. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { giveRole, takeRole } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { type Asker, BaseRefused, type GivenDocument, type SearchAs } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
beforeAll(async () => {
  w = await basesWorld({ models: madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null })) })
})
afterAll(() => w.drop())
beforeEach(async () => {
  base = `as-${++count}`
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
  await bring({ key: 'open', text: 'A lantern comes back within 30 days.' }, { key: 'board', text: 'The lantern of the board is of gold.', readers: ['role:finance-head'] }, { key: 'clerks', text: 'The lantern of the clerks is of tin.', readers: ['role:clerk'] })
})
async function bring(...documents: GivenDocument[]): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put: documents })
  await w.read()
  await w.indexer.round(AREA, new AbortController().signal)
  await w.read()
}
const search = (by: Asker, as?: SearchAs, question = 'lantern') => w.searching.search(AREA, by, base, { question, ...(as !== undefined && { as }) })
const names = async (by: Asker, as?: SearchAs) => (await search(by, as)).parts.map(({ document }) => document.name).toSorted()
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return err.code
}
const looked = async () => (await w.record()).filter(({ type, details }) => type === 'base.searched_as' && details.base === base).map(({ by, details: { base: _, ...details } }) => [by, details])

describe('Searching as somebody else', () => {
  test('shows exactly what this one gets, and nothing of what they may not read', async () => {
    for (const person of [OLGA, SVEN, EDDIE]) expect(await names(ADA, { person: person.id })).toEqual(await names(person))
    expect([await names(ADA, { person: 'olga' }), await names(ADA, { person: 'sven' }), await names(OLGA, { person: 'sven' })]).toEqual([['board', 'open'], ['clerks', 'open'], ['clerks', 'open']])
    // an agent that works for nobody gets what everybody in the base may read
    expect(await names(OLGA, 'nobody')).toEqual(['open'])
    // a part that the owner may read is not told of either
    expect(JSON.stringify(await search(OLGA, { person: 'sven' }))).not.toContain('gold')
  })

  test('says when they may not search here at all, or are not there', async () => {
    expect(await search(OLGA, { person: 'nils' })).toMatchObject({ mayNot: true, parts: [], under: [], version: 1 })
    expect([await refused(search(OLGA, { person: 'nobody-of-this-name' })), await refused(search(ADA, { person: 'robot' }))]).toEqual(['not_there', 'not_there'])
  })

  test('follows the roles of this moment', async () => {
    await w.t.store.inArea(AREA, (tx) => giveRole(tx, { personId: 'sven', role: 'finance-head', by: 'ada', at: new Date() }))
    expect(await names(OLGA, { person: 'sven' })).toEqual(['board', 'clerks', 'open'])
    await w.t.store.inArea(AREA, (tx) => takeRole(tx, { personId: 'sven', role: 'finance-head' }))
    expect(await names(OLGA, { person: 'sven' })).toEqual(['clerks', 'open'])
  })

  test('is for the owner and an administrator alone, whoever they ask about', async () => {
    const program: Asker = { kind: 'access_key', id: 'key-2', roles: new Set(['editors', 'clerk']) }
    for (const by of [EDDIE, SVEN, BRITTA, program]) for (const person of ['olga', 'sven', 'eddie', 'nobody-of-this-name']) expect(await refused(search(by, { person }))).toBe('not_allowed')
    expect(await refused(search(NILS, { person: 'sven' }))).toBe('not_there')
    expect(await looked()).toEqual([])
    // what everybody gets is no secret
    expect(await names(SVEN, 'nobody')).toEqual(['open'])
  })

  test('stands in the record: who, as whom, in which version, and never what was asked', async () => {
    await search(ADA, { person: 'sven' }, 'the lantern of the sick clerk')
    await search(OLGA, { person: 'nils' })
    // themselves, and nobody: nothing that they could not see before
    await search(OLGA, { person: 'olga' })
    await search(OLGA, 'nobody')
    // a program with a key that has the role of the owner is one, too
    await search(ROBOT, { person: 'sven' })
    expect(await looked()).toEqual([['ada', { person: 'sven', version: 1 }], ['olga', { person: 'nils', version: 1 }], ['key-1', { person: 'sven', version: 1 }]])
    expect(JSON.stringify(await w.record())).not.toContain('sick')
  })
})

describe('Why a part was found', () => {
  test('is said with the words of the question that stand in it, in each form, and with its number', async () => {
    await bring({ key: 'long', text: `# Lanterns\n\n${'The house has many rooms and halls, and in each one of them stands something. '.repeat(25)}\n\n## Breakfast\n\nWho takes the breakfasts to the room pays nothing for the lantern.` })
    const { parts } = await search(EDDIE, undefined, 'Which breakfast is there with the lanterns?')
    const long = parts.find(({ document, text }) => document.name === 'long' && text.includes('breakfasts'))!
    expect(long).toMatchObject({ place: expect.stringContaining('Breakfast'), words: ['breakfast', 'lanterns'], is: null })
    const { text } = (await w.sql`select p.text from search_parts p where p.document_id = ${long.document.id} and p.number = ${long.number}`)[0] as { text: string }
    expect(text).toBe(long.text)
    expect(parts.find(({ document }) => document.name === 'open')).toMatchObject({ words: ['lanterns'] })
  })
})
