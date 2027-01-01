/** The pages about work that starts by itself lead to the part of the guide that is about them (#2299), and the guide calls their buttons what they are called. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { STARTS_PARTS, StartsGuide } from '../../cloud/StartsGuide'
import { GOAL_GUIDE } from '../../host/shared-app-host'
import { GUIDE_FILES, guidePath, readGuide } from '../guides'

const text = readFileSync(resolve(import.meta.dir, '../../../../..', GUIDE_FILES.automations), 'utf8')
const parts = readGuide(text)!.blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : []))

test('each link opens the guide at a part that is there, in a tab of its own', () => {
  for (const [part, id] of Object.entries(STARTS_PARTS)) {
    const html = renderToStaticMarkup(<StartsGuide part={part as keyof typeof STARTS_PARTS} />)
    expect(html).toContain(`href="/guides/automations#${id}"`)
    expect(html).toContain('target="_blank"')
    expect(parts).toContain(id)
  }
  const [page, goal] = GOAL_GUIDE.split('#')
  expect([page, parts.includes(goal!)]).toEqual([guidePath('automations'), true])
  // the link of Settings, Automations
  const settings = readFileSync(resolve(import.meta.dir, '../../specs/automations/OrgAutomationsPage.tsx'), 'utf8')
  const [, section] = /<SettingsGuide guide="automations" section="([^"]+)"/.exec(settings)!
  expect(parts).toContain(section!)
})

test('what the guide names in bold is on the pages by that name', () => {
  const words = new Set(Object.values(en))
  const names = [...text.matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]!).filter((name) => !name.endsWith('.'))
  expect(names.length).toBeGreaterThan(30)
  expect(names.filter((name) => !words.has(name))).toEqual([])
})
