/**
 * Whoever hears a table hears with each cell the head of its column and the head of its row. In a row without a head nobody knows what "60" belongs to. So
 * each table of the Console says which cell is the head of a row, but those that show somebody's own data as it came.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'

const CONSOLE = join(import.meta.dir, '..', '..')
/** Nobody knows what the first column of these means: a file that somebody brings, a table that was found on a page, one that an agent wrote. `LongRows` is given its rows. */
const AS_IT_CAME = ['asking/pages/JsonCard.tsx', 'chat/pages/AnswerText.tsx', 'files/PieceForm.tsx', 'files/PieceSays.tsx', 'knowledge/pages/DocumentText.tsx', 'runs/pages/LongRows.tsx']

test('each row of a table has a head', () => {
  const read = (path: string): string => readFileSync(join(CONSOLE, path), 'utf8')
  const withRows = [...new Glob('**/*.tsx').scanSync(CONSOLE)].map((path) => path.replaceAll('\\', '/')).filter((path) => !path.includes('__tests__/') && read(path).includes('<tbody'))
  expect(withRows.length).toBeGreaterThan(30)
  // the rows of our own table
  const ofTable = [...new Glob('**/*.tsx').scanSync(CONSOLE)].filter((path) => /import \{[^}]*\bRow\b[^}]*\} from '[^']*ui\/Table\.tsx'/.test(read(path)))
  expect(ofTable.length).toBeGreaterThan(20)
  expect(ofTable.filter((path) => !read(path).includes('<RowName'))).toEqual([])
  expect(withRows.filter((path) => !/scope="row"|role="rowheader"|<RowName/.test(read(path))).sort()).toEqual(AS_IT_CAME)
})
