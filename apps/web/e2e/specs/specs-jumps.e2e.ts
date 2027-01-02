/**
 * What somebody reads on a page of Specs stays where it is, also when the answers of the page come one after the other, as over a slow line: what stands below a part
 * that waits for its answer is not seen before it (`@nexgile/ui/from-above`). Chromium measures what moves.
 */
import type { Page } from '@playwright/test'
import { moves } from '../support/moves.ts'
import { projectWithPairs } from './support/pairs.ts'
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
    pages: (home: string, project: string, feedback: string): string[] => [home, `${home}/skills-library`, `${project}/demands`, `${project}/features`, `${project}/items/roadmap`, `${project}/knowledge`, `${project}/requests`, `${project}/new`, `${project}/feedback/${feedback}`],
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
  for (const path of ['tests', 'tests/runs', 'topics', 'question-sets', 'automations', 'product', 'demands', 'scope', 'requirements', 'features', 'design', 'open-points', 'progress/requirements', 'progress/designs', 'features/saved-basket', `s/${shop.specs[0]!.slug}/requirements`, 'skills/draft-test-cases']) {
    await test.step(path, async () => found.push(...(await moves(page, `${project}/${path}`, 7, { asideIn: 'main' }))))
  }
  // on a phone the time of the count goes into the menu, which comes with it
  await page.setViewportSize(PHONE)
  await test.step('results', async () => found.push(...(await moves(page, `${project}/results`, 8, { asideIn: 'main' }))))
  expect(found).toEqual([])
})

test('a part of the map that opens by its address takes its room at once, and a line above the filter of a list comes before the filter', async ({ browserName, bigProject }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.setTimeout(300_000)
  const shop = await bigProject()
  const { page } = shop.team.owner
  const project = specsPaths.project(shop.team.orgSlug, shop.project.key)
  await page.setViewportSize(COMPUTER)
  await page.goto(`${project}/design?view=list`)
  const sheet = new URL((await page.locator('a[href*="sheet=box"]').first().getAttribute('href'))!, page.url()).searchParams.get('sheet')!
  const found: string[] = []
  for (const order of [2, 3, 7]) {
    await test.step(`the part of the map, order ${order}`, async () => found.push(...(await moves(page, `${project}/design?sheet=${encodeURIComponent(sheet)}`, order, { asideIn: 'main', part: '[data-box-sheet]' }))))
    await test.step(`the requests, order ${order}`, async () => found.push(...(await moves(page, `${project}/requests?side=received`, order, { part: '[data-request-closed]' }))))
  }
  expect(found).toEqual([])
})

/** What these parts say only now and then, and not in this project: made up, in the form of their routes. */
const SAID_LATE = (documentId: string) => {
  const at = new Date(Date.now() - 3_600_000).toISOString()
  const counts = { serves: 2, open: 0, change: 0, dropped: 0, proposed: 0 }
  return {
    '/automation-offers': { offers: [{ offer: 'sort', number: 0, cause: { kind: 'feedback', at, count: 3 }, cost: { each: null, runs: 30, usd: null, basis: 'usual', mostUsd: 20, withoutPrice: true }, first: { runs: 3, documents: 0, usd: null } }], outcomes: [] },
    '/goals': { enabled: true, goals: [{ id: crypto.randomUUID(), number: 1, words: 'Half of the baskets come back', isGone: false, document: { id: documentId, name: 'vision', title: 'Vision', line: 3 }, isRepeated: false, counts, changes: [] }], requirements: 12, withoutGoal: 10, open: 0, proposed: 0, change: 0, dropped: 0, work: 0 },
  }
}

test('a part that has something to say only now and then does not push away what stands below it', async ({ browserName, bigProject }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.setTimeout(300_000)
  const shop = await bigProject()
  const { page } = shop.team.owner
  const project = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const answers = SAID_LATE(Object.values(shop.documents)[0]!)
  const found: string[] = []
  await page.setViewportSize(COMPUTER)
  // it comes before, between and after the others
  for (const [path, part] of [[project, '[data-offer="sort"]'], [`${project}/product`, '[data-goals-link]']] as const) {
    for (const order of [7, 8, 9]) await test.step(`${path}, order ${order}`, async () => found.push(...(await moves(page, path, order, { madeUp: answers, part }))))
  }
  expect(found).toEqual([])
})

test('what somebody left behind, and the card of two pages that are one feature, do not push away what stands below them', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const { project } = await projectWithPairs(team, 'INV', ['Inbox', 'Matching', 'Payments'])
  const home = specsPaths.project(team.orgSlug, project.key)
  const { page } = team.owner
  const madeUp = { '/handover': { items: [{ userId: crypto.randomUUID(), name: 'Nora North', count: 4, since: new Date(Date.now() - 3_600_000).toISOString() }] } }
  const found: string[] = []
  for (const size of [COMPUTER, PHONE]) {
    await page.setViewportSize(size)
    for (const [path, part] of [[home, '[data-left-behind-panel]'], [`${home}/settings/members`, '[data-left-behind-panel]'], [`${home}/features`, '[data-pairs-card]']] as const) {
      for (const order of [2, 7, 8]) await test.step(`${path} at ${size.width}, order ${order}`, async () => found.push(...(await moves(page, path, order, { madeUp, part }))))
    }
  }
  expect(found).toEqual([])
})

test('the title and the buttons of a dialog stay in their place while its answers come', async ({ browserName, bigProject }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.setTimeout(300_000)
  const shop = await bigProject()
  const { page } = shop.team.owner
  const project = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const found: string[] = []
  await page.setViewportSize(COMPUTER)
  const DIALOGS = [
    ['oddities', 'Add an oddity', 'add-oddity'],
    ['upgrades', 'New upgrade', 'platform-upgrade'],
    ['tests/runs', 'New test run', 'new-test-run'],
    ['settings/parts', 'Give access to a part', 'project-part'],
    ['settings/members', /^Pass on what /, 'pass-on'],
    ['open-points', 'Add open point', 'add-open-point'],
  ] as const
  for (const [path, name, dialog] of DIALOGS) {
    await test.step(path, async () => found.push(...(await moves(page, `${project}/${path}`, 7, {
      press: (other) => other.getByRole('button', { name }).first().click(),
      part: `[data-settings-dialog="${dialog}"]`,
    }))))
  }
  expect(found).toEqual([])
})

test('what another view of a page shows comes from the top down too, also what the view before had', async ({ browserName, bigProject }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.setTimeout(300_000)
  const shop = await bigProject()
  const { page } = shop.team.owner
  const project = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const found: string[] = []
  await page.setViewportSize(COMPUTER)
  const VIEWS = [
    ['settings/templates', (other: Page) => other.getByRole('tab', { name: 'Change', exact: true }).click(), '[data-writing-standard]'],
    ['design', (other: Page) => other.locator('[data-map-view="text"]').click(), '#design-documents-title'],
  ] as const
  for (const [path, press, part] of VIEWS) {
    for (const order of [7, 8]) await test.step(`${path}, order ${order}`, async () => found.push(...(await moves(page, `${project}/${path}`, order, { press, part }))))
  }
  // on a phone the numbers of a feature need one more line in its card
  await page.setViewportSize(PHONE)
  const press = (other: Page) => other.locator('main').getByRole('button', { name: 'Address suggestions' }).first().click()
  for (const order of [7, 8]) await test.step(`design, a feature, order ${order}`, async () => found.push(...(await moves(page, `${project}/design`, order, { press, part: '[data-map-card="feature"]' }))))
  expect(found).toEqual([])
})
