/**
 * Whoever hears a table hears with each number the head of its column and the head of its row. A row without a head is only numbers ("60", "such as …"), and nobody
 * who listens knows what they belong to. So each table of Studio says which cell is the head of a row, but those that show somebody's own data as it came.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'

const STUDIO = join(import.meta.dir, '..')
/** Nobody knows what the first column of these means: a file that somebody brings, what a step returns, and a table that an agent wrote. */
const AS_IT_CAME = ['reshape/Outcome.tsx', 'tests/FilePage.tsx', 'try/chat/AnswerText.tsx']

test('each row of a table has a head', () => {
  const withRows = [...new Glob('**/*.tsx').scanSync(STUDIO)].map((path) => path.replaceAll('\\', '/')).filter((path) => !path.includes('__tests__/')).filter((path) => readFileSync(join(STUDIO, path), 'utf8').includes('<tbody'))
  expect(withRows.length).toBeGreaterThan(30)
  const without = withRows.filter((path) => !/scope="row"|role="rowheader"/.test(readFileSync(join(STUDIO, path), 'utf8')))
  expect(without.sort()).toEqual(AS_IT_CAME)
})
