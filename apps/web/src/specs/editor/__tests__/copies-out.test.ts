/**
 * Every page that draws a document with an editor of its own (an older version, a variant, a document of a release, a template …) gives other
 * programs what the editor itself gives them (`copy-out.ts`). Without it a spreadsheet runs the formulas of a table that somebody copied
 * there, and takes `00123` for 123.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '../../..')
/** The two lists of extensions that a document is drawn with. */
const DRAWS = /\b(?:specEditorExtensions|withNodeViews)\(/
/** What writes for other programs, by itself or with what a page that stands alone needs. */
const COPIES = /\b(?:copiesOut|copyOutPlugin|aloneExtensions)\(/

test('whoever draws a document copies it out as the editor does', async () => {
  const draws: string[] = []
  const without: string[] = []
  for await (const path of new Glob('**/*.{ts,tsx}').scan(SRC)) {
    if (path.includes('__tests__')) continue
    const text = await Bun.file(join(SRC, path)).text()
    if (!DRAWS.test(text)) continue
    draws.push(path)
    if (!COPIES.test(text)) without.push(path)
  }
  expect(draws.length).toBeGreaterThan(6)
  expect(without).toEqual([])
})
