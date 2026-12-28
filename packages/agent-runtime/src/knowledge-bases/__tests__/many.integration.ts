/**
 * Many documents at once (KBS-2, #1995). Until PostgreSQL counts its tables again, it believes that the shelf of a new base is empty, and a search
 * or a change that is written the wrong way goes through all of the shelf for each document that it is about.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { fillBase } from '../index.ts'
import { ADA, AREA, basesWorld, type BasesWorld, EDDIE, RULES, SVEN } from './world.ts'

setDefaultTimeout(120_000)
const MANY = 4_000
/** Written the wrong way, each of these takes four seconds and more. Written as it is, less than a tenth of one. */
const LONGEST_MS = 1_500

let w: BasesWorld
beforeAll(async () => {
  w = await basesWorld()
  // so it stays as it is right after the documents came, for as long as the test runs
  for (const table of ['search_documents', 'search_parts', 'knowledge_items', 'files']) await w.sql.unsafe(`alter table ${table} set (autovacuum_enabled = false)`)
  const documents = Array.from({ length: MANY }, (_, i) => ({ name: `rule-${i}`, title: `Rule ${i}`, text: `# Night ${i}\n\nThe refund for a night in house ${i} is ${i % 97} euros.`, changedOn: null, fields: {}, readers: i % 5 === 0 ? ['role:clerk'] : null }))
  await w.t.store.inArea(AREA, (tx) => fillBase(tx, { ...RULES, id: 'large', documents, until: '2099-12-31', by: 'test' }, w.clock.now()))
})
afterAll(() => w.drop())

async function timed<T>(what: string, work: () => Promise<T>): Promise<T> {
  const begun = performance.now()
  const answer = await work()
  const ms = Math.round(performance.now() - begun)
  expect({ what, ms, isFast: ms < LONGEST_MS }).toEqual({ what, ms, isFast: true })
  return answer
}

test('a base with thousands of documents answers at once, before PostgreSQL has counted them', async () => {
  const [{ counted }] = (await w.sql`select count(*)::int as counted from pg_stats where tablename = 'search_documents'`) as [{ counted: number }]
  expect(counted).toBe(0)
  // a word that is in every document, for whoever may read all of them and for whoever may not
  for (const asker of [SVEN, EDDIE]) {
    const { parts } = await timed(`a search of ${asker.id}`, () => w.searching.search(AREA, asker, 'large', { question: 'refund for a night in house 3999', by: 'words', limit: 5 }))
    expect(parts[0]?.document.name).toBe('rule-3999')
  }
  const change = await w.bases.change(AREA, EDDIE, 'large', { put: Array.from({ length: 50 }, (_, i) => ({ key: `rule-${i}`, text: `The refund for house ${i} is now 100 euros.` })), remove: Array.from({ length: 100 }, (_, i) => `rule-${i + 50}`) })
  await w.read()
  expect(await w.bases.getChange(AREA, EDDIE, 'large', change.number)).toMatchObject({ version: 2, put: 50, same: 0, removed: 100 })
  const { number } = await w.bases.change(AREA, EDDIE, 'large', { remove: Array.from({ length: 200 }, (_, i) => `rule-${i + 200}`) })
  await timed('a change that takes 200 out', () => w.read())
  expect(await w.bases.getChange(AREA, EDDIE, 'large', number)).toMatchObject({ version: 3, removed: 200 })
  expect(await w.bases.get(AREA, ADA, 'large')).toMatchObject({ documents: MANY - 300, state: 'ready' })
  await timed('the list', () => w.bases.documents(AREA, EDDIE, 'large', { after: 'rule-2', limit: 200 }))
  await timed('a document', () => w.bases.document(AREA, EDDIE, 'large', 'rule-3999'))
})

test('all that a look finds goes in one step, and two versions are compared, with thousands of documents', async () => {
  const { latest } = await w.bases.get(AREA, ADA, 'large')
  expect((await timed('a look for some of them', () => w.bases.documents(AREA, EDDIE, 'large', { words: 'rule-3' }))).count).toBeGreaterThan(1000)
  const { number } = await timed('taking all of them out', () => w.bases.change(AREA, EDDIE, 'large', { removeAll: {}, seen: latest }))
  await timed('the end of that change', () => w.read())
  expect(await w.bases.getChange(AREA, EDDIE, 'large', number)).toMatchObject({ version: latest + 1, removed: MANY - 300 })
  const { removed, documents } = await timed('what is different', () => w.bases.compare(AREA, EDDIE, 'large', { from: latest, to: latest + 1 }))
  expect([removed, documents.length]).toEqual([MANY - 300, 50])
})
