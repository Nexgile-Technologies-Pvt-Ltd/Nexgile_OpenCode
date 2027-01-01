/** The pages about pull requests lead to the part of the guide that is about them (#2296), and the guide calls everything as the pages do. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { PULL_REQUEST_PARTS, PullRequestGuide } from '../../cloud/PullRequestGuide'
import { GUIDE_FILES, readGuide } from '../guides'

const text = readFileSync(resolve(import.meta.dir, '../../../../..', GUIDE_FILES['pull-requests']), 'utf8')

test('each link opens the guide at a part that is there, in a tab of its own', () => {
  const parts = readGuide(text)!.blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : []))
  for (const [part, id] of Object.entries(PULL_REQUEST_PARTS)) {
    const html = renderToStaticMarkup(<PullRequestGuide part={part as keyof typeof PULL_REQUEST_PARTS} />)
    expect(html).toContain(`href="/guides/pull-requests#${id}"`)
    expect(html).toContain('target="_blank"')
    expect(parts).toContain(id)
  }
})

test('what the guide names in bold is on the pages by that name', () => {
  const words = new Set(Object.values(en))
  const names = [...text.matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]!).filter((name) => !/[.:]$/.test(name))
  expect(names.length).toBeGreaterThan(20)
  expect(names.filter((name) => !words.has(name))).toEqual([])
})
