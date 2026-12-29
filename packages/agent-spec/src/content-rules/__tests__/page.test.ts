import { expect, test } from 'bun:test'
import { readPage, SETS_ON_PAGE, writtenPage } from '../../../scripts/law-sets-page.ts'
import { LAW_SET_IDS } from '../index.ts'

const page = readPage()

test('docs/agents/rules-for-laws.md is what the command writes', () => {
  expect(writtenPage(page) === page, 'run: cd packages/agent-spec && bun run docs').toBeTrue()
})
test('it has every set once, and an old page is noticed', () => {
  expect(SETS_ON_PAGE(page)).toEqual([...LAW_SET_IDS])
  const old = page.replace('Article 9(1) and (2)', 'Article 10')
  expect(old).not.toBe(page)
  expect(writtenPage(old)).toBe(page)
})
