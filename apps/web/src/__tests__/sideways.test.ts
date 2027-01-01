/**
 * Two fingers on the trackpad of a Mac that push a wide table further than its edge go to the page before, as the button Back does, away from what somebody writes or is
 * about to press. A box that scrolls sideways keeps that to itself. For the classes `overflow-x-auto` and `overflow-auto` one rule says it in each app; a stylesheet of its
 * own says it beside its `overflow-x`. No browser of the tests has a trackpad.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')
const PLACES = ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src']

/** The rules, by line, that scroll sideways and say nothing of what comes after the edge. */
const silent = (css: string): number[] =>
  [...css.matchAll(/[{;]\s*overflow-x:\s*(auto|scroll)\b/g)]
    .filter(({ index }) => !/overscroll-behavior(-x)?:\s*(contain|none)/.test(css.slice(css.lastIndexOf('{', index + 1), (css.indexOf('}', index) + 1 || css.length))))
    .map(({ index }) => css.slice(0, index + 1).split('\n').length)

test('a box that scrolls sideways does not go to the page before at its edge', async () => {
  const found: string[] = []
  for (const place of PLACES) {
    for await (const path of new Bun.Glob('**/*.css').scan(join(ROOT, place))) found.push(...silent(await Bun.file(join(ROOT, place, path)).text()).map((line) => `${place}/${path.replaceAll('\\', '/')}:${line}`))
  }
  expect(found).toEqual([])
})

test.each(['apps/web/src/index.css', 'apps/agent-console/src/ui/habits.css'])('%s says it for the classes', async (path) => {
  expect(await Bun.file(join(ROOT, path)).text()).toContain(':where(.overflow-x-auto, .overflow-auto) { overscroll-behavior-x: contain; }')
})

test.each([
  ['.a { overflow-x: auto; }', 1],
  ['.a {\n  color: red;\n  overflow-x: scroll\n}', 1],
  ['.a { overflow-x: auto; overscroll-behavior-x: contain; }', 0],
  ['.a { overscroll-behavior: contain; overflow-x: auto }', 0],
  ['.a { overflow-x: hidden; }', 0],
])('%j', (css, count) => {
  expect(silent(css)).toHaveLength(count)
})
