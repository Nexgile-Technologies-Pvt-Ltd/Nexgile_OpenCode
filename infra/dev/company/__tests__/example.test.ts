/** The made-up company in the application (PRV-5, #2480) says what the right map says, and its answers are the known ones. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { EXAMPLE_FILE, type Example, EXAMPLE_QUESTIONS, exampleOf, textOf } from '../example.ts'
import { makeCompany } from '../truth.ts'

const written = readFileSync(EXAMPLE_FILE, 'utf8')
const example = JSON.parse(written) as Example

test('its file is the one that `bun infra/dev/company/example.ts` writes', () => {
  expect(written === textOf(exampleOf(makeCompany({ size: 'full' })))).toBe(true)
}, 60_000)
test('whatever an answer rests on is an entry, and some entries still wait', () => {
  const entries = new Map(example.entries.map((one) => [`${one.kind}/${one.content.id}`, one]))
  for (const [id, rests] of Object.entries(EXAMPLE_QUESTIONS)) expect({ id, missing: rests.filter((key) => !entries.has(key)) }).toEqual({ id, missing: [] })
  expect(entries.size).toBe(example.entries.length)
  expect(example.entries.filter(({ state }) => state === 'draft').length).toBeGreaterThan(10)
})
test('the known answer of a number is the one that its question gets', () => {
  const known = new Map(example.entries.flatMap(({ kind, content }) => (kind === 'number' && content.known ? [[content.id, Number((content.known as { is: string }).is)] as const] : [])))
  const single = example.questions.flatMap(({ id, rests, rows }) => (rows?.length === 1 && rows[0]![0] === null && known.has(rests[0]!.slice(7)) ? [[id, rows[0]![1], known.get(rests[0]!.slice(7))] as const] : []))
  expect(single.filter(([id]) => id !== 'shipping-cost-of-turnover-third-quarter').map(([, answer, is]) => answer === is)).toEqual([true, true, true, true])
})
test('has no row of a table', () => {
  for (const { tables } of example.sources) for (const table of tables) expect(Object.keys(table).sort()).toEqual(['about', 'columns', 'name', 'primaryKey', 'references', 'schema'])
})
