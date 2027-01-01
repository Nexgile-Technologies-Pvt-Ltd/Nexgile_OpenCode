/**
 * What the app's styles leave out (`@source not` in `index.css`): the classes of these files are not in the stylesheet, so a window
 * that began to show one of them would show it without its look.
 */
import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { Glob } from 'bun'

const RENDERER = resolve(import.meta.dir, '..')
const UI = resolve(RENDERER, '../../../ui/src')
const leftOut = [...readFileSync(join(RENDERER, 'index.css'), 'utf8').matchAll(/@source not "([^"]+)";/g)].map(([, path]) => resolve(RENDERER, path!))
const isTest = (path: string) => /__tests__|\.test\./.test(path)
const parts = leftOut.filter((path) => !isTest(path))

test('it leaves tests out, and names only files that are there', () => {
  expect(leftOut.filter(isTest)).toHaveLength(3)
  expect(parts.length).toBeGreaterThan(0)
  for (const path of parts) expect(existsSync(path.replace(/[\\/]\*\*$/, '')), path).toBe(true)
})

test('no part of the app uses what is left out', () => {
  const globs = parts.map((path) => new Glob(path.replaceAll('\\', '/')))
  const isLeftOut = (path: string) => globs.some((glob) => glob.match(path.replaceAll('\\', '/')))
  const exportsOfUi = JSON.parse(readFileSync(resolve(UI, '../package.json'), 'utf8')).exports as Record<string, string>
  const used: string[] = []
  for (const root of [RENDERER, join(UI, 'components'), join(UI, 'lib')]) {
    for (const name of new Glob('**/*.{ts,tsx}').scanSync({ cwd: root })) {
      const file = join(root, name)
      if (isTest(name) || isLeftOut(file)) continue
      for (const [, from] of readFileSync(file, 'utf8').matchAll(/(?:from|import\(?)\s*'([^']+)'/g)) {
        const target = from!.startsWith('.') ? resolve(dirname(file), from!) : from!.startsWith('@/') ? join(RENDERER, from!.slice(2)) : from!.startsWith('@nexgile/ui/') ? resolve(UI, '..', exportsOfUi[`./${from!.slice('@nexgile/ui/'.length)}`] ?? '.') : null
        if (target && [target, `${target}.ts`, `${target}.tsx`, join(target, 'index.ts')].some(isLeftOut)) used.push(`${relative(RENDERER, file)} uses ${from}`)
      }
    }
  }
  expect(used).toEqual([])
})
