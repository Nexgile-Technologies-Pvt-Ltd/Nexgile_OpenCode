import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')

test('no button needs what only a page with encryption has: ids come from `newUuid`, and a page without a clipboard says so', async () => {
  const found: string[] = []
  for await (const path of new Bun.Glob('**/*.{ts,tsx}').scan(ROOT)) {
    if (/__tests__/.test(path)) continue
    const lines = (await Bun.file(join(ROOT, path)).text()).split('\n')
    lines.forEach((line, at) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
      if (/crypto\.(randomUUID|subtle)/.test(line)) found.push(`${path}:${at + 1}: ${line.trim()}`)
      // a throw is caught where the call stands in a `try`, and a promise alone catches none
      if (/navigator\.clipboard\.\w+\([^)]*.*\)\.(then|catch)\(/.test(line)) found.push(`${path}:${at + 1}: ${line.trim()}`)
    })
  }
  expect(found).toEqual([])
})
