/**
 * What somebody reads on a page of Specs stays where it is, also when the answers of the page come one after the other, as over a slow line: what stands below a part
 * that waits for its answer is not seen before it (`@nexgile/ui/from-above`). Chromium measures what moves.
 */
import { moves } from '../support/moves.ts'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'

const COMPUTER = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const WINDOWS = [
  {
    window: 'on a computer',
    size: COMPUTER,
    pages: (home: string, project: string): string[] => [home, `${home}/results`, `${project}/knowledge`, `${project}/results`, `${project}/changes/new`, `${project}/settings/members`, `${project}/tools`, `${project}/feedback/connect?open=form`],
  },
  {
    window: 'on a phone',
    size: PHONE,
    pages: (home: string, project: string, feedback: string): string[] => [home, `${home}/skills-library`, `${project}/demands`, `${project}/items/roadmap`, `${project}/knowledge`, `${project}/requests`, `${project}/new`, `${project}/feedback/${feedback}`],
  },
  {
    // beside the text stands what needs the person, above the chat with the agent
    window: 'on a computer, beside a document,',
    size: COMPUTER,
    pages: (_: string, project: string, __: string, spec: string): string[] => [`${spec}/requirements`, `${spec}/tasks`, `${spec}/impact`, `${project}/features/saved-basket`, `${project}/skills`],
  },
  {
    // the work item of a task takes a line of its own in the text
    window: 'on a phone, in a document,',
    size: PHONE,
    pages: (_: string, project: string, __: string, spec: string): string[] => [`${spec}/tasks`, `${spec}/requirements`, `${project}/features/saved-basket`, `${project}/ask`],
  },
]

for (const { window, size, pages } of WINDOWS) {
  test(`${window} the button that somebody is about to press stays in its place while the answers of the page come one after the other`, async ({ browserName, bigProject }) => {
    test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
    test.setTimeout(300_000)
    const shop = await bigProject()
    const { page } = shop.team.owner
    const project = specsPaths.project(shop.team.orgSlug, shop.project.key)
    const found: string[] = []
    await page.setViewportSize(size)
    for (const path of pages(specsPaths.home(shop.team.orgSlug), project, String(shop.feedback[0]), `${project}/s/${shop.specs[0]!.slug}`)) {
      for (const order of [7, 8]) await test.step(`${path}, order ${order}`, async () => found.push(...(await moves(page, path, order))))
    }
    expect(found).toEqual([])
  })
}

test('the buttons at the end of a bar, and what stands in a line above a list, do not go to the side when the next button or a number comes', async ({ browserName, bigProject }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.setTimeout(300_000)
  const shop = await bigProject()
  const { page } = shop.team.owner
  const project = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const found: string[] = []
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const path of ['tests', 'tests/runs', 'topics', 'question-sets', 'automations', 'product', 'demands', 'scope', 'requirements', 'features', 'design', 'open-points', 'progress/requirements', 'progress/designs']) {
    await test.step(path, async () => found.push(...(await moves(page, `${project}/${path}`, 7, 'main'))))
  }
  expect(found).toEqual([])
})
