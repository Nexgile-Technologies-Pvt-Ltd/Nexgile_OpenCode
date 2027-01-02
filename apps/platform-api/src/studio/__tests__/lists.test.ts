import { expect, test } from 'bun:test'
import { join } from 'node:path'

const STUDIO = join(import.meta.dir, '..')

test('no query of Studio makes a list of ids again for every row (#1673): `= any(${textList(tx, …)})` makes it once', async () => {
  const again: string[] = []
  for await (const path of new Bun.Glob('**/*.ts').scan({ cwd: STUDIO })) {
    if (path.includes('__tests__')) continue
    const text = await Bun.file(join(STUDIO, path)).text()
    if (path !== 'lists.ts' && /\bin\s*\(\s*select\s*\(?\s*jsonb_array_elements_text\b/.test(text)) again.push(path)
  }
  expect(again).toEqual([])
})

test('no query of Studio compares an id as text with a list: then the database reads every row of the organisation, however few ids there are', async () => {
  const asText: string[] = []
  for await (const path of new Bun.Glob('**/*.ts').scan({ cwd: STUDIO })) {
    if (path.includes('__tests__')) continue
    for (const [found] of (await Bun.file(join(STUDIO, path)).text()).matchAll(/\b(?:\w+\.)?(?:\w+_)?id::text\s+(?:= any|<> all|in)\s*\(/g)) asText.push(`${path}: ${found}`)
  }
  expect(asText).toEqual([])
})
