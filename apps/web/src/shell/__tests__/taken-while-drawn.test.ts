/**
 * No page takes in its drawing what is gone once it was read, but through `useTaken`. React may throw a first drawing away and begin again: what
 * it took is lost then. So the page of a test run lost the word that it was created, and which cases it left out (2026-12-31, seen in Safari's
 * engine), and the page of a link from an email could say that the link had expired.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SRC = resolve(import.meta.dir, '../..')
/** Keeps what it took for as long as the page is loaded, so a second drawing finds it. */
const KEEPS_IT = [join('notifications', 'UnsubscribePage.tsx')]

/** Each first value of a `useState` or `useRef`, and each value given to a ref where a component is drawn, that takes something. */
function takenWhileDrawn(text: string): string[] {
  const first = /\buse(?:State|Ref|Memo)(?:<[^;\n]*?>)?\((?:(?!\buse[A-Z])[^;]){0,80}?\b(?:take(?!Over)|consume)[A-Z]\w*\(/g
  const onceInARef = /if \((\w+)\.current === undefined\) \1\.current = \w+\(/g
  return [...text.matchAll(first), ...text.matchAll(onceInARef)].map(([found]) => found.replace(/\s+/g, ' '))
}

test('what is gone once it was read is taken with useTaken', () => {
  const found = [...new Glob('**/*.{ts,tsx}').scanSync(SRC)]
    .filter((file) => !file.includes('__tests__') && file !== join('shell', 'use-taken.ts') && !KEEPS_IT.includes(file))
    .flatMap((file) => takenWhileDrawn(readFileSync(join(SRC, file), 'utf8')).map((what) => `${file}: ${what}`))
  expect(found).toEqual([])
})

test('the ways in which it was done before are found', () => {
  expect(takenWhileDrawn('const [flash] = useState<Flash | null>(() => {\n  const skipped = takeJustCreated(runId)')).toHaveLength(1)
  expect(takenWhileDrawn('if (token.current === undefined) token.current = pageToken(action)')).toHaveLength(1)
  expect(takenWhileDrawn('const [token] = useState(useTaken(\'invitation\', () => takeToken()))')).toEqual([])
})
