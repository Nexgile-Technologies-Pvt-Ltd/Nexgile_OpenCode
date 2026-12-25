/** The numbers of the migrations, without a database: two people can take the same number at the same moment, and then no test with a database runs. */
import { expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

test('every migration has a number of its own, without a gap', () => {
  const files = readdirSync(join(import.meta.dir, '../../../migrations')).sort()
  expect(files.map((file) => file.slice(0, 5))).toEqual(files.map((_, i) => `${String(i + 1).padStart(4, '0')}_`))
})
