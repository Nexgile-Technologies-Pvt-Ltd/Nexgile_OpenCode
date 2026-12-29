import { expect, test } from 'bun:test'
import { cardsOf, databasesOf } from '../cards.ts'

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
