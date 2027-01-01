/** Who will see it is said in the language of whoever reads. So a sentence for it is one of the list that a page knows, and never written down here. */
import { Glob } from 'bun'
import { expect, test } from 'bun:test'
import { fileURLToPath } from 'node:url'

test('no function writes its own sentence about who sees something', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  let seen = 0
  for await (const file of new Glob('**/*.ts').scan(root)) {
    if (file.includes('__tests__')) continue
    for (const [fact] of (await Bun.file(root + file).text()).matchAll(/kind: 'seen_by'.*/g)) {
      seen += 1
      // a value of the list, a name out of an answer, or what a function was given: in none of them stands a text that begins with a capital letter
      expect(`${file}: ${fact}`).not.toMatch(/value: [^}]*['"`][A-Z][a-z]/)
    }
  }
  expect(seen).toBeGreaterThan(10)
})
