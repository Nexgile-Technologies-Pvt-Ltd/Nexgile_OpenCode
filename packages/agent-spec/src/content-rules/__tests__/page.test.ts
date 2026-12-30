import { expect, test } from 'bun:test'
import { LAW_PAGES, readPage, SETS_ON_PAGE, writtenPage } from '../../../scripts/law-sets-page.ts'
import { LAW_SET_IDS, LAW_SETS } from '../index.ts'

const page = readPage()

test.each([...LAW_PAGES])('%s is what the command writes', (name) => {
  expect(writtenPage(readPage(name)) === readPage(name), 'run: cd packages/agent-spec && bun run docs').toBeTrue()
})
test('it has every set once, and an old page is noticed', () => {
  expect(SETS_ON_PAGE(page)).toEqual([...LAW_SET_IDS])
  const old = page.replace('Article 9(1) and (2)', 'Article 10')
  expect(old).not.toBe(page)
  expect(writtenPage(old)).toBe(page)
})
test('the page of the points has every standard, and a line for each point', () => {
  const points = readPage('docs/agents/points-of-standards.md')
  const standards = LAW_SETS.filter((set) => set.points)
  expect(SETS_ON_PAGE(points, 'points').toSorted()).toEqual(standards.map(({ id }) => id).toSorted())
  for (const set of standards) for (const point of set.points!.all) expect(points).toContain(`\n| ${point} | `)
})
