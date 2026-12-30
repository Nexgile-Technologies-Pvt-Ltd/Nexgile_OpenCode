import { expect, test } from 'bun:test'
import { GROUPS_ON_PAGE, readPage, writtenPage } from '../../../scripts/checks-page.ts'
import { CODES, EXPRESSION_CODES, FILE_CODES } from '../index.ts'

const page = readPage()
/** Every example on the page is checked: that takes seconds, and more of them on a machine that does other things beside it. */
const SLOW = 30_000

test('docs/agents/checks.md is what the command writes', () => {
  expect(writtenPage(page) === page, 'run: cd packages/agent-spec && bun run docs').toBeTrue()
}, SLOW)

test('it has every group and every code once', () => {
  expect([...page.matchAll(/<!-- codes: ([a-z]+) -->/g)].map(([, name]) => name!).sort()).toEqual([...GROUPS_ON_PAGE].sort())
  expect([...page.matchAll(/^### ([A-Z_]+)$/gm)].map(([, code]) => code!).sort()).toEqual(Object.keys(CODES).sort())
  expect([...page.matchAll(/^\| `([a-z_]+)` \|/gm)].map(([, code]) => code!).sort()).toEqual([...Object.keys(FILE_CODES), ...Object.keys(EXPRESSION_CODES)].sort())
})

test('an old page is noticed', () => {
  // another sentence in the code would write another page: a changed line does not survive
  const old = page.replace('This action does not say how much it may do.', 'This action is wrong.')
  expect(old).not.toBe(page)
  expect(writtenPage(old)).toBe(page)
}, SLOW)
