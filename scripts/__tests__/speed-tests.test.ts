/**
 * A budget of time in a browser test of the web app counts in one place of CI only: in the `speed` jobs of web-e2e.yml, which run what has
 * `@speed` or `@perf` in its name, one test at a time on the built app (`budgetCounts`, apps/web/e2e/support/perf.ts). A test that asks
 * `budgetCounts` and has neither tag never runs there, so its budget is checked nowhere. On 1 January 2027 that was so for 24 tests.
 *
 * When this fails: put `@speed ` in front of the test's name.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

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
