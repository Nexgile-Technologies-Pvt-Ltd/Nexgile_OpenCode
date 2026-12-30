/**
 * A list that goes into a query as JSON is unpacked once: `= any(array(select … from jsonb_array_elements_text(…)))`. With
 * `in (select … from jsonb_array_elements_text(…))` PostgreSQL can choose to unpack it again for every row, and it does so while its
 * statistics do not know rows that were just written: 200 ids in 2,000 rows took more than a minute (docs/cloud/database.md).
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../../../..')
const FOLDERS = ['apps/platform-api/src', 'apps/agent-runtime/src', 'packages/agent-runtime/src']
const UNPACKED_FOR_EACH_ROW = /\bin \(\s*select [^(),]+ from jsonb_array_elements/g

test('a list in a query is unpacked once', async () => {
  const found: string[] = []
  let read = 0
  for (const folder of FOLDERS) {
    for await (const path of new Glob('**/*.ts').scan({ cwd: join(ROOT, folder) })) {
      if (path.includes('__tests__') || path.endsWith('.test.ts')) continue
      read++
      const code = (await Bun.file(join(ROOT, folder, path)).text()).replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
      for (const m of code.matchAll(UNPACKED_FOR_EACH_ROW)) found.push(`${folder}/${path}:${code.slice(0, m.index).split('\n').length}`)
    }
  }
  expect(read).toBeGreaterThan(1000)
  expect(found).toEqual([])
}, 60_000) // it reads thousands of files: one second alone, more than five beside other work
