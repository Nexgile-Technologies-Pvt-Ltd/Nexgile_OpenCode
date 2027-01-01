/** The start of the app loads nothing of Studio (STU-1). The build refuses it after some minutes (build/guards.ts); this says it at once. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { studioTextIn, studioTexts } from '../../../build/guards'

// The company map is made of parts of Studio's map. It opens late too, and its strings hold every text that it names (`MAP_BOUNDARIES` of build/locale-split.ts)
test('no file outside Studio and the company map names one of its texts', () => {
  const src = join(import.meta.dir, '../..')
  const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)].filter(file => !/^(?:studio|company-map)[\\/]|__tests__/.test(file))
  expect(files.length).toBeGreaterThan(500)
  const texts = studioTexts()
  expect(files.flatMap(file => studioTextIn(readFileSync(join(src, file), 'utf8'), texts) ?? [])).toEqual([])
})

test('no text of Studio has the name of a route: the app loads the names of all routes at its start', () => {
  const schemas = join(import.meta.dir, '../../../../../packages/platform-client/src')
  const files = [...new Bun.Glob('**/*.ts').scanSync(schemas)]
  expect(files.length).toBeGreaterThan(50)
  const texts = studioTexts()
  expect(files.flatMap(file => studioTextIn(readFileSync(join(schemas, file), 'utf8'), texts) ?? [])).toEqual([])
})
