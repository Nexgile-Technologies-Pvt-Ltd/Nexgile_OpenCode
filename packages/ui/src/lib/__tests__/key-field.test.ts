/** Each field for a key, over the web app, the Console and Cowork (`../key-field.ts`). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KEY_FIELD } from '../key-field.ts'

const ROOT = join(import.meta.dir, '../../../../..')
const FRONTS = ['apps/agent-console/src', 'apps/web/src', 'packages/app-ui/src'] as const
/** `type="password"`, `type={isSecret ? 'password' : 'text'}`, and `type={isShown ? 'text' : 'password'}`. */
const HIDDEN = /(?<=\s)type=(?:"password"|\{[^{}]*'password'[^{}]*\})/g

/** The text of the element in which `at` is, from its name to its end. */
function elementAt(code: string, at: number): string {
  const end = code.indexOf('/>', at)
  return code.slice(code.slice(0, at).search(/<[A-Za-z]+(?=\s)(?![\s\S]*<[A-Za-z]+\s)/), end < 0 ? undefined : end)
}

test('no browser fills what it has saved into a field for a key', () => {
  // with "off" it does: only this value says that nothing saved belongs here
  expect(KEY_FIELD.autoComplete).toBe('new-password')
  for (const front of FRONTS) {
    const files = [...new Bun.Glob('**/*.tsx').scanSync(join(ROOT, front))].map((file) => file.replaceAll('\\', '/')).filter((file) => !file.includes('__tests__/'))
    const fields = files.flatMap((file) => {
      const code = readFileSync(join(ROOT, front, file), 'utf8')
      return [...code.matchAll(HIDDEN)].map(({ index }) => ({ file, element: elementAt(code, index) }))
    })
    expect(fields.length).toBeGreaterThan(5)
    expect(fields.filter(({ element }) => !/\{\.\.\.(?:\(.+ && )?KEY_FIELD\)?\}|autoComplete=(?:"|\{.+ \? ')new-password/.test(element))).toEqual([])
    // what stands behind it would count instead
    expect(fields.filter(({ element }) => /KEY_FIELD[\s\S]*\bautoComplete=/.test(element))).toEqual([])
  }
})
