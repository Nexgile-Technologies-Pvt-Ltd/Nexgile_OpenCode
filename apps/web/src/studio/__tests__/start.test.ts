/** The start of the app loads nothing of Studio (STU-1). The build refuses it after some minutes (build/guards.ts); this says it at once. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { studioTextIn, studioTexts } from '../../../build/guards'

test('no file outside Studio names one of its texts', () => {
  const src = join(import.meta.dir, '../..')
  const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)].filter(file => !/^studio[\\/]|__tests__/.test(file))
  expect(files.length).toBeGreaterThan(500)
  const texts = studioTexts()
  expect(files.flatMap(file => studioTextIn(readFileSync(join(src, file), 'utf8'), texts) ?? [])).toEqual([])
})
