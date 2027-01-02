/** Each code with which the Runtime fails a step is known to the report. Else it would be counted among those of packages and systems, and whoever helps would look at the wrong place. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OWN_CODES } from '../codes.ts'

const SRC = join(import.meta.dir, '../..')
/** Where a step is done. */
const FOLDERS = ['agent-step', 'budgets', 'code', 'connectors', 'gateway', 'interpreter', 'models', 'workers']

test('every code of the folders in which a step is done', () => {
  const found = new Map<string, string>()
  for (const folder of FOLDERS) {
    for (const name of readdirSync(join(SRC, folder), { recursive: true }) as string[]) {
      if (!name.endsWith('.ts') || /__tests__|testing/.test(name)) continue
      for (const [, code] of readFileSync(join(SRC, folder, name), 'utf8').matchAll(/(?:\bcode: |new StepProblem\()'([a-z][a-z0-9_]*)'/g)) found.set(code!, `${folder}/${name}`)
    }
  }
  expect(found.size).toBeGreaterThan(100)
  expect([...found].filter(([code]) => !OWN_CODES.has(code)).map(([code, file]) => `${code} of ${file}: add it to report/codes.ts`)).toEqual([])
})
