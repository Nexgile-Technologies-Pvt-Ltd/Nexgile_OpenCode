/**
 * Back and Forward of the browser in a project (#1865), in the big made-up shop, on the new screens.
 *
 * - Every page of a project that has more than a window: somebody goes down in it, follows a link, and comes back. The page has the same
 *   address, stands where it stood, and the keyboard goes on at the link that was followed. Forward leads to the page of the link again,
 *   and a page that is opened by a link begins at its top, also when it is of the same kind and only its text changes.
 * - A list that grew with "Load more" or "Show more" has as many lines after Back, and after a reload; a visit by a link begins with its first ones.
 * - The list beside a side sheet stays as it is when the sheet closes, also when it was scrolled meanwhile.
 * - After something was deleted, Back never leads to "not found": whoever came from the list is in the list again, with its filter and
 *   where it stood, and whoever came from elsewhere has the list in its place. Forward finds no deleted thing either.
 * - After a project or an automation was made, Back leads to where the person came from, and not to an empty form that would make a second.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { loadUntilShown } from '../support/load.ts'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { inItemMenu } from './support/item-screen.ts'
import { barAction } from './support/knowledge-shop.ts'
import { openStill } from './support/measure.ts'
import { pressTool } from './support/own-bar.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, KEY_IS_FREE, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

/** Low, so that most pages have more than a window. */
const WINDOW = { width: 1280, height: 640 }
const HEADING = '#main :is(h1, h2):not([role="alert"] *)'
const heading = (page: Page) => page.locator(HEADING).filter({ visible: true }).first()
const address = (page: Page) => page.evaluate(() => `${location.pathname}${location.search}${location.hash}`)
const notFound = (page: Page) => page.getByRole('heading', { name: en('web.shell.notFound.title') })

/** What scrolls the page: the app's frame, or the text of a document in its own frame. */
const DOWN = 'main, [data-keeps-place="page"]'
/** How far down the page is, once it stands still, and how far it goes. */
const placeOf = (page: Page): Promise<{ top: number; most: number }> => steady(() => page.evaluate((all) => {
  const [first] = [...document.querySelectorAll<HTMLElement>(all)].filter((one) => one.scrollHeight - one.clientHeight > 40).sort((a, b) => b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight))
  return { top: Math.round(first?.scrollTop ?? 0), most: first ? first.scrollHeight - first.clientHeight : 0 }
}, DOWN), 500, { what: 'the place of the page' })
const goDown = (page: Page, share: number) => page.evaluate(([all, part]) => {
  for (const one of document.querySelectorAll<HTMLElement>(all)) one.scrollTop = (one.scrollHeight - one.clientHeight) * part
}, [DOWN, share] as const)

/** The last link in the window that leads to another page of the app. */
const linkInWindow = (page: Page): Promise<number> => page.locator('#main a[href]').evaluateAll((all) => all.findLastIndex((one) => {
  const link = one as HTMLAnchorElement
  const { left, top, width, height } = link.getBoundingClientRect()
  const at = width > 4 && height > 4 ? document.elementFromPoint(left + width / 2, top + height / 2) : null
  return link.origin === location.origin && link.pathname !== location.pathname && !link.target && !link.hasAttribute('download') && link.contains(at)
}))

async function open(page: Page, path: string, inApp = true): Promise<void> {
  await loadUntilShown(page, () => openStill(page, path, { inApp }), heading(page), { timeout: 30_000 })
}

const base = (shop: BigProject) => specsPaths.project(shop.team.orgSlug, shop.project.key)

/** One page after the other; the places that lead on by links, in a project and above it. */
const PAGES = (shop: BigProject): readonly string[] => [
  specsPaths.home(shop.team.orgSlug), `${specsPaths.home(shop.team.orgSlug)}/search?q=basket`, `${specsPaths.home(shop.team.orgSlug)}/my-work`,
  '', '/tools', `/s/${shop.specs[0]!.slug}/requirements`, `/s/${shop.specs[0]!.slug}/tasks`, '/requirements', '/progress/requirements', '/progress/designs', '/progress/tests', '/requirements-without-source', '/items', '/items?look=table',
  `/items/${shop.items[9]}`, '/tests', `/tests/runs/${shop.testRunId}`, '/feedback', '/automations', `/automations/${shop.automationId}`, '/results', '/history', '/settings/general', '/open-points', '/contents',
].map((path) => (path.startsWith('/o/') ? path : base(shop) + path))

test('every page of a project comes back as it was left, and a new one begins at its top', async ({ browser, specsTeam }) => {
  test.setTimeout(600_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { page } = shop.team.owner
  await page.setViewportSize(WINDOW)
  const wrong: string[] = []
  let scrolled = 0
  await open(page, base(shop), false)
  for (const path of PAGES(shop)) {
    const say = (what: string) => wrong.push(`${path}: ${what}`)
    await open(page, path)
    await placeOf(page)
    await goDown(page, 0.6)
    await placeOf(page)
    const from = await address(page)
    const at = await linkInWindow(page)
    if (at < 0) continue
    const link = page.locator('#main a[href]').nth(at)
    // the browser moves the page for a link that is cut off at the lower edge, when the keyboard comes to it
    await link.focus()
    const place = await placeOf(page)
    const to = (await link.getAttribute('href'))!
    // the page may have a link more by then, such as to what was opened last
    const height = async () => Math.round((await page.locator(`#main a[href="${to}"]`).last().boundingBox())?.y ?? -1)
    const was = await height()
    await link.press('Enter')
    await expect.poll(() => address(page), { message: `${path}: the link to ${to}` }).not.toBe(from)
    await heading(page).waitFor()
    const next = await placeOf(page)
    const there = await address(page)
    // a row of a list opens beside the list, which stays as it is (the next test)
    if (there.includes('sheet=')) continue
    if (place.top > 0) scrolled++
    // an address that names a place of a document opens there
    if (next.top > 0 && !/#|[?&]place=/.test(there)) say(`${there} begins ${next.top} pixels down`)

    await page.goBack()
    await heading(page).waitFor()
    // a document comes after its page
    await expect.poll(async () => Math.abs(await height() - was)).toBeLessThanOrEqual(8).catch(() => {})
    const back = await placeOf(page)
    if (await address(page) !== from) say(`Back leads to ${await address(page)}, not to ${from}`)
    // a line that is new above it, such as what was opened last, does not count: the link is where it was in the window, but for some pixels
    const is = await height()
    if (Math.abs(is - was) > 8) say(`the link to ${to} was ${was} pixels under the edge, is ${is} after Back (${place.top} of ${place.most} down, then ${back.top} of ${back.most})`)
    // in the line of the steps of a change the keyboard goes on at the step that is open
    const focused = await page.evaluate((href) => (document.activeElement?.matches('nav [aria-current="page"]') ? href : document.activeElement?.getAttribute('href') ?? document.activeElement?.tagName), to)
    if (focused !== to) say(`the keyboard is at ${focused} after Back, not at the link to ${to}`)
    await page.goForward()
    await heading(page).waitFor()
    await placeOf(page)
    if (await address(page) !== there) say(`Forward leads to ${await address(page)}, not to ${there}`)
  }
  expect(wrong).toEqual([])
  // not a walk through pages that all fit the window
  expect(scrolled).toBeGreaterThan(8)
})

const LONG = { points: 60, cases: 130, versions: 120, requirements: 70 }
/** A project whose lists are longer than what a page shows at first. */
async function longLists(team: SpecsTeam): Promise<string> {
  const project = await createProject(team, { name: 'Long lists', key: 'LONG' })
  const [client, params] = [clientOf(team), { orgId: team.orgId, projectId: project.id }]
  const many = async (count: number, make: (n: number) => Promise<unknown>) => {
    for (let from = 1; from <= count; from += 8) await Promise.all(Array.from({ length: Math.min(8, count - from + 1) }, (_, i) => make(from + i)))
  }
  const orders = await createSpec(team, project.id, { name: 'Orders', type: 'feature' })
  const documentId = orders.documents.find((one) => one.kind === 'requirements')!.id
  await seedDocument(team, documentId, `# Requirements Document\n\n## Requirements\n\n${Array.from({ length: LONG.requirements }, (_, n) => `### Requirement ${n + 1}: Order ${n + 1}\n\n**User Story:** As a customer, I want this.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL send order ${n + 1}.\n`).join('\n')}`)
  await Promise.all([
    many(LONG.points, (n) => client.call('specs.openPoints.create', { params, body: { kind: 'assumption', title: `Who answers question ${n}?`, assumed: 'On the day of the order', howToCheck: 'Ask Sales', ifWrong: 'It comes late' } }, { idempotencyKey: randomUUID() })),
    many(LONG.cases, (n) => client.call('specs.testCases.create', { params, body: { title: `Case ${n}`, status: 'active', steps: [{ action: 'Order', expected: 'It is sent' }] } }, { idempotencyKey: randomUUID() })),
    many(LONG.versions, (n) => client.call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name: `Version ${n}` } })),
  ])
  return specsPaths.project(team.orgSlug, project.key)
}

test('a list that grew with its button is as long after Back and after a reload, and begins anew for a visit by a link', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  await page.setViewportSize(WINDOW)
  const project = await longLists(team)
  // one list of each way to grow: page by page, asked for by the page itself, and more of what is there already
  const LISTS = [
    { path: '/open-points', rows: '[data-point-row]', more: '[data-points-more]' },
    { path: '/tests', rows: '[data-case-row]', more: '[data-tests-more]' },
    { path: '/history?show=versions', rows: '[data-history-row]', more: '[data-history-more]' },
    { path: '/scope', rows: '[data-scope-column="unsorted"] [data-scope-card]', more: '[data-scope-column="unsorted"] [data-scope-more]' },
  ]
  for (const { path, rows, more } of LISTS) {
    await test.step(path, async () => {
      const lines = page.locator(rows)
      await open(page, project + path, false)
      await lines.first().waitFor()
      const first = await lines.count()
      await page.locator(more).click()
      await expect.poll(() => lines.count(), { message: `${path}: it grew` }).toBeGreaterThan(first)
      const grown = await steady(() => lines.count(), 500)
      const link = lines.last().locator('a[href]').first()
      await link.focus()
      await placeOf(page)
      const [from, to, was] = [await address(page), await link.getAttribute('href'), (await link.boundingBox())!.y]
      await link.press('Enter')
      await expect.poll(() => address(page)).not.toBe(from)
      await heading(page).waitFor()
      await placeOf(page)
      await page.goBack()
      await expect(lines).toHaveCount(grown)
      await placeOf(page)
      expect(Math.abs((await link.boundingBox())!.y - was), `${path}: the line stands where it stood`).toBeLessThanOrEqual(8)
      expect(await page.evaluate(() => document.activeElement?.getAttribute('href')), `${path}: the keyboard goes on at the link`).toBe(to)
      await page.reload()
      await expect(lines, `${path}: after a reload`).toHaveCount(grown)
      await open(page, project)
      await open(page, project + path)
      await lines.first().waitFor()
      await placeOf(page)
      await expect(lines, `${path}: a visit by a link`).toHaveCount(first)
    })
  }
})

test('a link from one part of the settings to the next, and from one theme to the next: it opens at its top, however far down the one before was', async ({ browser, specsTeam }) => {
  const shop = await buildBigProject(browser, specsTeam)
  const { page } = shop.team.owner
  await page.setViewportSize({ width: 1280, height: 420 })
  await open(page, base(shop), false)
  for (const [from, links] of [['/settings/general', '#main a[href*="/settings/"]:not([href$="/general"])'], [`/feedback/themes/${shop.themes[0]}`, `#main a[href*="/feedback/themes/"]:not([href$="${shop.themes[0]}"])`]] as const) {
    await open(page, base(shop) + from)
    await placeOf(page)
    const link = page.locator(links).filter({ visible: true }).first()
    const to = (await link.getAttribute('href'))!
    // the keyboard brings the link into view, the wheel goes on from there
    await link.focus()
    await goDown(page, 1)
    expect((await placeOf(page)).top, `${from}: it has more than a window`).toBeGreaterThan(40)
    await page.keyboard.press('Enter')
    await expect.poll(() => address(page)).toBe(to)
    await heading(page).waitFor()
    expect((await placeOf(page)).top, `${to} begins at its top`).toBe(0)
  }
})

test('the list beside a side sheet stays where the person has it when the sheet closes', async ({ browser, specsTeam }) => {
  const shop = await buildBigProject(browser, specsTeam)
  const { page } = shop.team.owner
  await page.setViewportSize({ width: 1440, height: 560 })
  await open(page, `${base(shop)}/items`, false)
  const rows = page.locator('[data-sheet-link]')
  await rows.first().click()
  const sheet = page.locator('[data-side-sheet]')
  await expect(sheet).toBeVisible()
  await goDown(page, 0.8)
  const place = await placeOf(page)
  expect(place.top).toBeGreaterThan(40)
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  expect((await placeOf(page)).top).toBe(Math.min(place.top, (await placeOf(page)).most))
  await page.goForward()
  await expect(sheet).toBeVisible()
})

/** Presses the button that deletes in the window that asks first. */
async function confirmIn(page: Page, dialog: string, words: string): Promise<void> {
  await page.locator(`[data-settings-dialog="${dialog}"]`).getByRole('button', { name: words, exact: true }).click()
}

test('what was deleted: back in the list with its filter, never at "not found"', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { team } = shop
  const { page } = team.owner
  await open(page, base(shop), false)

  await test.step('a test case, from the list with a filter', async () => {
    await open(page, `${base(shop)}/tests?status=active`)
    const cases = page.locator('main a[href*="/tests/cases/"]')
    const [link, count, list] = [cases.first(), await cases.count(), await address(page)]
    const gone = (await link.getAttribute('href'))!
    await link.click()
    await expect(page).toHaveURL(new RegExp(`${gone}$`))
    await pressTool(page, '[data-case-delete]')
    await confirmIn(page, 'delete-test-case', en('specs.tests.page.delete'))
    await expect.poll(() => address(page)).toBe(list)
    await expect(page.locator(`main a[href="${gone}"]`)).toHaveCount(0)
    await expect.poll(() => cases.count()).toBeLessThan(count)
    // the link that was followed is gone with its row: the keyboard goes on at the name of the page
    await expect(page.locator('main h1')).toBeFocused()
    await page.goForward()
    await expect(page).toHaveURL(/\/tests$/)
    await expect(cases.first()).toBeVisible()
    await page.goBack()
    await page.goBack()
    // and not the list for a second time
    await expect(page).toHaveURL(new RegExp(`${base(shop)}$`))
  })

  await test.step('an automation, from the search', async () => {
    const gone = `${base(shop)}/automations/${shop.automationId}`
    await open(page, `${base(shop)}/requirements`)
    await open(page, gone)
    await pressTool(page, '[data-automation-delete]')
    await confirmIn(page, 'delete-automation', en('specs.automations.detail.deleteYes'))
    await expect(page).toHaveURL(/\/automations$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/requirements$/)
    await expect(notFound(page)).toHaveCount(0)
  })

  await test.step('a work item on its own page', async () => {
    const key = shop.items[21]!
    await open(page, `${base(shop)}/items`)
    const list = await address(page)
    await open(page, `${base(shop)}/items/${key}`)
    await inItemMenu(page, '[data-item-delete]')
    await confirmIn(page, 'delete-item', en('specs.workItems.page.deleteItem'))
    await expect.poll(() => address(page)).toBe(list)
    await page.goForward()
    await expect(page).toHaveURL(/\/items$/)
    await expect(notFound(page)).toHaveCount(0)
  })

  await test.step('a page of Knowledge: where it stood, not another folder that was open before; what was found stays found', async () => {
    const knowledge = `${base(shop)}/knowledge`
    const { items: files } = await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: shop.project.id }, query: { limit: 100 } })
    const file = files.find((one) => one.folderId !== null)!
    const other = files.find((one) => one.folderId !== null && one.folderId !== file.folderId)!
    // where a browser draws slowly, the page hears that the file is gone and asks about it once more before it is left
    team.owner.consoleGuard.allow(/\/documents\/[^/]+\/(?:comment-threads|knowledge-note)(?:\?|$)/)
    const erase = async () => {
      await barAction(page, 'Delete')
      await page.locator('[data-knowledge-delete-confirm]').click()
    }
    await open(page, `${knowledge}?folder=${other.folderId}`)
    await open(page, `${knowledge}/${file.id}`)
    await erase()
    await expect.poll(() => address(page)).toBe(`${knowledge}?folder=${file.folderId}`)
    await page.goBack()
    await expect.poll(() => address(page)).toBe(`${knowledge}?folder=${other.folderId}`)
    await open(page, `${knowledge}?q=basket`)
    const hit = page.locator('[data-knowledge-hit-open]').first()
    const found = new URL((await hit.getAttribute('href'))!, page.url()).pathname
    await hit.click()
    await expect(page).toHaveURL(new RegExp(found))
    await erase()
    await expect.poll(() => address(page)).toBe(`${knowledge}?q=basket`)
    await expect(page.locator(`[data-knowledge-hit-open][href*="${found}"]`)).toHaveCount(0)
  })
})

test('what was made: Back leads to where the person came from, not to the form', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  team.owner.consoleGuard.allow(KEY_IS_FREE)
  const home = specsPaths.home(team.orgSlug)
  await open(page, home, false)
  await page.getByRole('button', { name: en('specs.project.home.newProject') }).click()
  await expect(page).toHaveURL(new RegExp(`${specsPaths.newProject(team.orgSlug)}$`))
  await page.getByLabel(en('specs.project.form.name'), { exact: true }).fill('Made once')
  await page.locator('[data-create-project]').click()
  await expect(page).not.toHaveURL(new RegExp(`${specsPaths.newProject(team.orgSlug)}$`))
  await heading(page).waitFor()
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${home}$`))
  await expect(page.getByText('Made once').first()).toBeVisible()
  expect((await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items.filter((one) => one.name === 'Made once')).toHaveLength(1)
})
