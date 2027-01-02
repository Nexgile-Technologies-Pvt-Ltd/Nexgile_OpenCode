/**
 * #1865: a tab that stays open all day.
 *
 * - What somebody else changes meanwhile is there without a reload: the project's name on the page of a document where somebody writes,
 *   and what a page offers to choose from: a new phase, a new person, a new feature. An automation follows too, and keeps what was typed.
 * - What a page says of a time goes on counting: "1 minute ago" is not the truth any more after five minutes.
 */
import type { Page } from '@playwright/test'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { addProjectMember, clientOf, expect, specsPaths, test } from './support/specs-fixtures.ts'

const NEWCOMER = 'member@acme.test'
const MINUTES = 5

/** Pages of the Owner beside each other: at most five of one person hold the project's event stream. */
async function open(shop: BigProject, paths: readonly string[], prepare: (page: Page) => Promise<void> = async () => {}): Promise<Page[]> {
  const browser = shop.team.owner.page.context().browser()!
  const { cookies } = await shop.team.owner.page.context().storageState()
  const base = specsPaths.project(shop.team.orgSlug, shop.project.key)
  return Promise.all(paths.map(async (path) => {
    // a window each: the tabs of one window share the six connections that a browser opens to a host without HTTP/2
    const page = await (await browser.newContext({ storageState: { cookies, origins: [] }, viewport: { width: 1440, height: 900 } })).newPage()
    await prepare(page)
    await page.goto(`${base}${path}`)
    await expect(page.locator('nav[data-project-menu]')).toBeVisible({ timeout: 30_000 })
    return page
  }))
}
const close = (pages: readonly Page[]) => Promise.all(pages.map((page) => page.context().close()))
const offered = (page: Page, words: string) => page.locator('option', { hasText: words }).first()

test('what somebody else changes is there on the open pages, without a reload and without losing a word', async ({ browser, specsTeam }) => {
  const shop = await buildBigProject(browser, specsTeam, { colleagues: [{ email: NEWCOMER, orgRole: 'editor' }] })
  const client = clientOf(shop.team)
  const inOrg = { orgId: shop.team.orgId }
  const params = { ...inOrg, projectId: shop.project.id }
  const draft = shop.specs.at(-1)!
  const pages = await open(shop, [`/s/${draft.slug}/requirements`, `/items/${shop.items[9]}`, `/feedback/themes/${shop.themes[0]}`, '/tests/cases/1', `/automations/${shop.automationId}`])
  const [text, item, theme, testCase, automation] = pages as [Page, Page, Page, Page, Page]
  const name = automation.locator('[data-automation-field="name"]')

  await expect(offered(item, 'Foundation')).toBeAttached()
  await expect(offered(theme, 'Saved basket')).toBeAttached()
  await expect(testCase.locator('[data-case-field="assignee"] option', { hasText: 'Eddie Editor' })).toBeAttached()
  await expect(testCase.locator('[data-case-field="assignee"] option', { hasText: 'Mia Member' })).toHaveCount(0)
  await expect(name).toHaveValue('Tell the team about each new release')
  const paragraph = text.locator('.ProseMirror p', { hasText: 'Written while the name changed' })
  await text.locator('.ProseMirror p', { hasText: 'what the shop should do' }).click()
  await text.keyboard.press('End')
  await text.keyboard.type(' Written while the name changed')

  await test.step('a phase, a feature, a person, the name of the project and of the automation', async () => {
    await client.call('specs.projects.update', { params, body: { name: 'Shop of the evening' } })
    await client.call('specs.phases.create', { params, body: { name: 'Evening phase' } })
    await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'evening-feature', title: 'Evening feature' } })
    await addProjectMember(shop.team, shop.project.id, NEWCOMER, 'editor')
    await client.call('specs.automations.update', { params: { ...inOrg, automationId: shop.automationId }, body: { name: 'Tell the team in the evening' } })
  })

  await test.step('the page of a document has the new name, and the caret stays where it was', async () => {
    await expect(text).toHaveTitle(/Shop of the evening/)
    await text.keyboard.type(', and after it.')
    await expect(paragraph).toContainText('Written while the name changed, and after it.')
  })
  await test.step('the lists offer what is new', async () => {
    await expect(offered(item, 'Evening phase')).toBeAttached()
    await expect(offered(item, 'Mia Member')).toBeAttached()
    await expect(offered(theme, 'Evening feature')).toBeAttached()
    await expect(offered(theme, 'Mia Member')).toBeAttached()
    await expect(testCase.locator('[data-case-field="assignee"] option', { hasText: 'Mia Member' })).toBeAttached()
  })
  await test.step('the automation follows when somebody comes back to its page, and keeps what was typed', async () => {
    const comeBack = () => automation.evaluate(() => void window.dispatchEvent(new Event('focus')))
    await comeBack()
    await expect(name).toHaveValue('Tell the team in the evening')
    await name.fill('Typed and not saved')
    await client.call('specs.automations.update', { params: { ...inOrg, automationId: shop.automationId }, body: { name: 'Tell the team at night' } })
    const read = automation.waitForResponse((answer) => new RegExp(`/automations/${shop.automationId}$`).test(new URL(answer.url()).pathname))
    await comeBack()
    await read
    await expect(automation).toHaveTitle(/Tell the team at night/)
    await expect(name).toHaveValue('Typed and not saved')
  })
  await test.step('while the server is away the automation stays, with what was typed', async () => {
    await automation.route(/\/api\/v1\/orgs\//, (route) => route.abort('connectionrefused'))
    const failed = automation.waitForEvent('requestfailed', (request) => request.url().endsWith(`/automations/${shop.automationId}`))
    await automation.evaluate(() => void window.dispatchEvent(new Event('focus')))
    await failed
    await expect(name).toHaveValue('Typed and not saved')
    await expect(automation.locator('[data-specs-page] [data-specs-problem]')).toHaveCount(0)
  })
  await close(pages)
})

test('a page that nobody touches goes on counting the minutes', async ({ browser, specsTeam }) => {
  const shop = await buildBigProject(browser, specsTeam)
  const pages = await open(shop, ['/tests', `/tests/runs/${shop.testRunId}`, `/s/${shop.specs[0]!.slug}/requirements`, `/automations/runs/${shop.automationRunId}`, `/feedback/themes/${shop.themes[0]}`], async (page) => {
    await page.clock.install()
    await page.route(/\/api\/v1\//, async (route) => {
      // the time of the real server would put the clock of the page back: no answer says it, and the stream of the notifications stays away
      if (new URL(route.request().url()).pathname.endsWith('/notifications/stream')) return route.abort()
      if (route.request().headers().accept === 'text/event-stream') return route.continue()
      const answer = await route.fetch().catch(() => null)
      if (!answer) return route.abort().catch(() => {})
      const { date: _, ...headers } = answer.headers()
      await route.fulfill({ response: answer, headers }).catch(() => {})
    })
  })
  const said = async (page: Page) => {
    const words = await page.locator('[data-specs-page]').innerText()
    // not "Run now", "Not now" and "Fix it now", which are buttons
    return [...words.matchAll(/(?<!Run |Not |it )\b(now|(\d+) minutes? ago)\b/g)].map((one) => Number(one[2] ?? 0))
  }
  // beside a document the agent is there from the start: what others suggested, and when, is in the next tab
  await pages[2]!.getByRole('tab', { name: /^Comments/ }).click()
  for (const page of pages) await expect.poll(async () => (await said(page)).length, { message: page.url() }).toBeGreaterThan(0)
  await Promise.all(pages.map((page) => page.clock.runFor(MINUTES * 60_000)))
  // the last whole minute of the page may be almost a minute old
  for (const page of pages) await expect.poll(async () => Math.min(...await said(page)), { message: page.url() }).toBeGreaterThanOrEqual(MINUTES - 1)
  await close(pages)
})
