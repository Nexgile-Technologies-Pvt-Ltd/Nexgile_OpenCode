import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { cardsOf, databasesOf } from '../cards.ts'
import { isTriedWithMadeUp } from '../words.ts'

test('of the systems that a Runtime knows, only the databases have a card: no system with documents and no search index', () => {
  const databases = databasesOf([
    { kind: 'sql', system: { id: 'mysql', title: 'MySQL' } },
    { kind: 'http', system: null },
    { kind: 'document_system', system: { id: 'pgvector', title: 'pgvector' } },
    { kind: 'sql', system: { id: 'of-tomorrow', title: 'Database of tomorrow' } },
  ])
  expect([...databases]).toEqual([['mysql', 'MySQL'], ['of-tomorrow', 'Database of tomorrow']])
  // one that this page does not know yet comes last, and nobody has words for its ways to sign in
  expect(cardsOf([...databases.keys()]).map(({ systems, ways }) => [systems, ways === null])).toEqual([[['mysql'], false], [['of-tomorrow'], true]])
})

test('a system is said to be tried with a made-up service alone as long as its check of everything knows nothing better', async () => {
  const tried = (await Bun.file(join(import.meta.dir, '../../../../../packages/agent-runtime/src/proof/tried.json')).json()) as ReadonlyArray<{ kind: string; system: string; with: string }>
  const databases = tried.filter(({ kind }) => kind === 'database')
  const best = Object.fromEntries(databases.map(({ system }) => [system, databases.some((one) => one.system === system && one.with !== 'made_up')]))
  expect(Object.keys(best).length).toBeGreaterThan(8)
  for (const [system, isTried] of Object.entries(best)) expect([system, isTriedWithMadeUp(system, 'password') !== 'system']).toEqual([system, isTried])
})
