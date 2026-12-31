/**
 * What somebody drafts in the Console goes to Studio as a file (KNW-6, docs/agents/questions.md#in-the-console). Both ends are read here, because neither app may
 * import the other: the file that the Console writes is one that Studio's page for such files takes.
 */
import { expect, test } from 'bun:test'
import { DRAFTED } from '../../apps/agent-console/src/asking/__tests__/made-up.ts'
import { collectionsOf, fileOf, keyOf, LONGEST, repaired } from '../../apps/agent-console/src/asking/drafts.ts'
import { readMapFile } from '../../apps/web/src/studio/ontology/map-file.ts'

test('Studio takes the file of the Console, with the longest words that somebody can write there', () => {
  const longest = { title: 'x'.repeat(LONGEST.title), description: 'y'.repeat(LONGEST.description) }
  const everything = collectionsOf(DRAFTED).flatMap(({ place, tables }) => [null, ...tables.flatMap(({ fields }) => fields.map(({ column }) => column))].map((column) => [keyOf(place, column), longest]))
  const entries = repaired(DRAFTED, Object.fromEntries(everything))
  const file = readMapFile(fileOf(entries))
  expect(file).toMatchObject({ kind: 'drafts', body: { from: 'from-sql' } })
  expect(file!.body.entries as unknown[]).toEqual(entries)
})
