/** The guide about control in a company (#2303) calls pages and buttons what they are called, and guides lead to one another by addresses that are there. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { GUIDE_FILES, isGuide, readGuide, type GuideId } from '../guides'

const textOf = (guide: GuideId) => readFileSync(resolve(import.meta.dir, '../../../../..', GUIDE_FILES[guide]), 'utf8')
const partsOf = (guide: GuideId) => readGuide(textOf(guide))!.blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : []))

test('what it names in bold is on the pages by that name', () => {
  const words = new Set(Object.values(en))
  const names = [...textOf('company-control').matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]!).filter((name) => !name.endsWith('.'))
  expect(names.length).toBeGreaterThan(40)
  expect(names.filter((name) => !words.has(name))).toEqual([])
})

test('a link from one guide to another leads to a page and a part that is there', () => {
  const links = (Object.keys(GUIDE_FILES) as GuideId[]).flatMap((guide) => [...textOf(guide).matchAll(/\]\(\/guides\/([\w-]+)(?:#([\w-]+))?\)/g)].map(([link, to, part]) => ({ guide, link, to: to!, part })))
  expect(links.length).toBeGreaterThan(20)
  expect(links.filter(({ to, part }) => !isGuide(to) || (part !== undefined && !partsOf(to).includes(part))).map(({ guide, link }) => `${guide}: ${link}`)).toEqual([])
})
