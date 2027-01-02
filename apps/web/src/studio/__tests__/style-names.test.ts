/**
 * A colour or a size that no style sheet has shows as nothing at all: a line without a colour, or black words on a dark page. So every name that the web app asks for
 * with `var(--…)` has to be there: in a style sheet of the app or of `packages/ui`, or given by a component itself, also one after the other from a list of names.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'

const ROOT = join(import.meta.dir, '../../../../..')
const filesOf = (folder: string) => [...new Glob('**/*.{css,ts,tsx}').scanSync(join(ROOT, folder))].filter((path) => !path.includes('__tests__/')).map((path) => ({ path: `${folder}/${path}`, text: readFileSync(join(ROOT, folder, path), 'utf8') }))
/** Given by a library while it runs. */
const OF_LIBRARIES = /^--(?:radix-|shiki-|tw-|spacing$)/

test('each name of a style that the web app asks for is there', () => {
  const app = filesOf('apps/web/src')
  const known = new Set([...app, ...filesOf('packages/ui/src')].flatMap(({ text }) => [...text.matchAll(/(--[a-z][\w-]*)(?:\\\.\d+)?['"]?\]?\s*:|setProperty\(\s*['"`](--[a-z][\w-]*)|\[(--[a-z][\w-]*):|'(--[a-z][\w-]*)'(?=(?:, '--[a-z][\w-]*')*\])/g)].map((one) => one[1] ?? one[2] ?? one[3] ?? one[4]!)))
  expect(known.size).toBeGreaterThan(100)
  const missing = app.flatMap(({ path, text }) => [...text.matchAll(/var\((--[a-z][\w-]*)\)/g)].flatMap(([, name]) => (known.has(name!) || OF_LIBRARIES.test(name!) ? [] : [`${path}: ${name}`])))
  expect([...new Set(missing)]).toEqual([])
})
