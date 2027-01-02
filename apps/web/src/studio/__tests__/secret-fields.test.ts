/**
 * A field for a secret is never filled by the browser. It offers to keep what was typed into one, and fills it into the next one of the same address, where
 * nobody sees that it is another secret: `off` does not keep it from that, `new-password` does.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..')

test('each field for a secret says that what belongs in it is new', () => {
  const fields: string[] = []
  for (const file of new Bun.Glob('**/*.tsx').scanSync(SRC)) {
    if (file.includes('__tests__')) continue
    for (const [field] of readFileSync(join(SRC, file), 'utf8').matchAll(/<(?:input|Input|TextField)\b(?:(?!\/>)[^])*?\btype=(?:"password"|\{[^}]*'password')[^]*?\/>/g)) fields.push(`${file}: ${/autoComplete="([^"]*)"/.exec(field)?.[1] ?? 'nothing'}`)
  }
  expect(fields.length).toBeGreaterThan(1)
  expect(fields.filter((field) => !field.endsWith(': new-password'))).toEqual([])
})
