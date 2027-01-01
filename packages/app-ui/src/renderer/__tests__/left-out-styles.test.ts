/**
 * What the app's styles leave out (`@source not` in `index.css`): the classes of these files are not in the stylesheet, so a window
 * that began to show one of them would show it without its look. And where they do look: a file that it does not read has no look for
 * the classes that stand nowhere else.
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

test('it reads every file that names a class', () => {
  const css = readFileSync(join(RENDERER, 'index.css'), 'utf8')
  const globs = [...css.matchAll(/@source "([^"]+)";/g)].map(([, path]) => new Glob(resolve(RENDERER, path!).replaceAll('\\', '/')))
  const unread: string[] = []
  const look = (root: string, names: RegExp, leaves: RegExp) => {
    for (const name of new Glob('**/*.{ts,tsx}').scanSync({ cwd: root })) {
      const file = join(root, name).replaceAll('\\', '/')
      if (isTest(file) || leaves.test(name.replaceAll('\\', '/')) || globs.some((glob) => glob.match(file))) continue
      if (names.test(readFileSync(file, 'utf8'))) unread.push(relative(RENDERER, file))
    }
  }
  look(RENDERER, /className|\bdark:[a-z]|cva\(/, /^playground\//)
  look(join(UI, 'components'), /className/, /^$/)
  // the looks of a mode, and of an icon without a picture, stand in packages/shared, in records of whole class names
  look(resolve(RENDERER, '../../../shared/src'), /^\s+(?:[\w-]+|'[\w-]+'): '(?:text|bg|border)-(?:\[\d+px\]|[a-z]+\/\d+|info|accent|success)'/m, /^$/)
  expect(unread).toEqual([])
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
