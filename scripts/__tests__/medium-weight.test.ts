/**
 * What stands out a little says so with `font-medium` or `var(--font-weight-medium, 500)` and not with a plain 500: the letters of Windows have no 500, and
 * there the name means the next one (packages/ui/src/lib/medium-weight.ts).
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
/** Each with its reason. */
const MAY: Record<string, string> = {
  'packages/ui/src/styles/tokens.css': 'text-caption: 500 makes small letters easier to read, and they do not stand out',
  'packages/ui/src/styles/fonts.css': 'the weights of a file of letters',
  'packages/ui/src/styles/artifact-theme.css': 'a page that an agent made, which runs without our code',
  'apps/agent-console/src/window/page.css': 'the window for employees has no code for it: two buttons with an edge, which stand out without it',
}

test('no style sheet of an app has a plain weight 500', () => {
  const files = ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src']
    .flatMap((folder) => [...new Bun.Glob('**/*.css').scanSync({ cwd: join(ROOT, folder) })].map((file) => `${folder}/${file.replaceAll('\\', '/')}`))
    .filter((file) => !file.includes('/__tests__/'))
  expect(files.length).toBeGreaterThan(50)
  const plain = files.filter((file) => /font(-weight)?:\s*(italic\s+)?500\b/.test(readFileSync(join(ROOT, file), 'utf8')))
  expect(plain.filter((file) => !(file in MAY))).toEqual([])
  expect(Object.keys(MAY).filter((file) => !plain.includes(file)), 'a reason that nothing needs any more').toEqual([])
})
