/** What the Runtime answers somebody who is signed in does not stay on the disk of their computer, which the next person may use. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..')

test('a browser keeps only what is for everybody: the files of the Console, and the cards and keys of agents that others ask', () => {
  const kept = [...new Bun.Glob('**/*.ts').scanSync(SRC)]
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => !file.includes('__tests__/'))
    .flatMap((file) => [...readFileSync(join(SRC, file), 'utf8').matchAll(/'cache-control': (.*?)(?:,? *\}|,? *\n|, ')/g)].map(([, value]) => ({ file, value: value! })))
  // without a word of its own an answer says "no-store" (`http/handler.ts`)
  expect(kept.length).toBeGreaterThan(5)
  const notForAll = kept.filter(({ value }) => !/no-store|^['`]public, /.test(value))
  expect(notForAll).toEqual([
    // asked for anew each time, with the code of the Console alone
    { file: 'console.ts', value: "'no-cache'" },
    { file: 'console.ts', value: "'no-cache'" },
  ])
})
