/**
 * A budget of time in a browser test of the web app counts in one place of CI only: in the `speed` jobs of web-e2e.yml, which run what has
 * `@speed` or `@perf` in its name, one test at a time on the built app (`budgetCounts`, apps/web/e2e/support/perf.ts). A test that asks
 * `budgetCounts` and has neither tag never runs there, so its budget is checked nowhere. On 1 January 2027 that was so for 24 tests.
 *
 * When this fails: put `@speed ` in front of the test's name.
 *
 * The Console's tests have the tag for the same reason: what has it runs in jobs of its own (agents-e2e.yml), with no other test beside it. On
 * 1 January 2027 a page with 1,000 runs took 1.8 seconds of its one there while another test worked on the same machine.
 *
 * When that fails: give the test `{ tag: '@speed' }` after its name.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { measuresOfTests } from './support/console-measures'

// It reads about 800 files, beside other tests
setDefaultTimeout(60_000)

const ROOT = join(import.meta.dir, '../..')

/** The names of the tests in this file that ask whether their budget counts, with the names of the groups around them, and whether they have a tag. */
function speedTests(file: string, text: string): { name: string; tagged: boolean }[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: { name: string; tagged: boolean }[] = []
  const visit = (node: ts.Node, around: string): void => {
    let name = around
    if (ts.isCallExpression(node) && node.arguments.length > 1 && /^test(?:\.(?!step\b)\w+)*$/.test(node.expression.getText())) {
      name = `${around} ${node.arguments.slice(0, -1).map((argument) => argument.getText()).join(' ')}`.trim()
      if (!node.expression.getText().includes('describe') && /\bbudgetCounts\(/.test(node.arguments.at(-1)!.getText())) {
        found.push({ name, tagged: /@(?:speed|perf)\b/.test(name) })
      }
    }
    ts.forEachChild(node, (child) => visit(child, name))
  }
  visit(source, '')
  return found
}

test('the reader finds a test with its group, and a tag on either of them', () => {
  const text = [
    "test.describe('a page @speed', () => { test('opens', async ({ page }) => { if (await budgetCounts(page)) expect(1).toBe(1) }) })",
    "test('a list', { tag: '@speed' }, async ({ page }) => { if (await budgetCounts(page)) expect(1).toBe(1) })",
    "test('forgotten', async ({ page }) => { await test.step('open', async () => { if (await budgetCounts(page)) expect(1).toBe(1) }) })",
    "test('without a budget', async () => {})",
  ].join('\n')
  expect(speedTests('made-up.e2e.ts', text).map(({ name, tagged }) => [name, tagged])).toEqual([
    ["'a page @speed' 'opens'", true], ["'a list' { tag: '@speed' }", true], ["'forgotten'", false],
  ])
})

test('each test with a budget that counts on the built app runs there', () => {
  const files = globSync('apps/web/e2e/**/*.e2e.ts', { cwd: ROOT }).sort()
  const all = files.flatMap((file) => speedTests(file, readFileSync(join(ROOT, file), 'utf8')).map((one) => ({ file, ...one })))
  expect(all.length).toBeGreaterThan(100)
  expect(all.filter((one) => !one.tagged).map(({ file, name }) => `${file}: ${name}`)).toEqual([])
})

test('the reader finds what a test of the Console expects of a time, and no other number', () => {
  const text = [
    "test('a list', async ({ page }) => { const took = []; expect(took[18]).toBeLessThan(1_000) })",
    "test('a list with a tag', { tag: '@speed' }, async () => { expect(Date.now() - began).toBeLessThan(2000) })",
    "test.describe('pages @speed', () => { test(`opens ${name}`, async () => { await expect(Math.max(...took)).toBeLessThanOrEqual(1500) }) })",
    "test('an answer, a width, and an import that may take two minutes', async () => { expect(status).toBeLessThan(300); expect(width).toBeLessThan(400); expect(Date.now() - began).toBeLessThan(120_000) })",
  ].join('\n')
  expect(measuresOfTests('made-up.e2e.ts', text).map(({ name, measures, tagged }) => [name, measures, tagged])).toEqual([
    ["'a list'", ['took[18] < 1000'], false], ["'a list with a tag'", ['Date.now() - began < 2000'], true], ['`opens ${name}`', ['Math.max(...took) < 1500'], true],
  ])
})

test('each test of the Console that holds a page to a time runs with nothing beside it', () => {
  const files = globSync('apps/agent-console/e2e/**/*.e2e.ts', { cwd: ROOT }).sort()
  const all = files.flatMap((file) => measuresOfTests(file, readFileSync(join(ROOT, file), 'utf8')).map((one) => ({ file, ...one })))
  expect(all.length).toBeGreaterThan(80)
  expect(all.filter((one) => !one.tagged).map(({ file, name }) => `${file}: ${name}`)).toEqual([])
})
