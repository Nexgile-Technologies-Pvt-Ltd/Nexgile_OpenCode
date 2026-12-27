/**
 * The list of all agents (#1770) on the local stack: every agent of every project, found by words and by the filters, which stand in the address.
 * It leads to the form of an agent, and to its file for a viewer. With the keyboard, with axe in both themes, on a phone and at 320 px; more than
 * one page; another organisation; and Studio turned off while the page is open.
 */
import type { Page } from '@playwright/test'
import { filesOfReady, type ReadyId } from '@nexgile/agent-spec/app-store'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { makeProject, type TextFile } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, leaveStudio, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const rows = (page: Page) => page.locator('[data-agent-row]')
const names = (page: Page) => rows(page).locator('h2')
const openList = async (page: Page, org: StudioOrg, query = '') => {
  await page.goto(`/o/${org.slug}/studio/agents${query}`)
  await expect(page.locator('[data-studio-agents][data-ready]')).toBeVisible()
}
const choice = (page: Page, filter: 'does' | 'stage', name: string) => page.locator(`[data-agent-choices="${filter}"] [data-choice="${name}"]`)
const decoder = new TextDecoder()
const ready = async (id: ReadyId): Promise<TextFile[]> => [...(await filesOfReady(id))].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const agent = (n: number, title = `Agent ${n}`): TextFile => ({ path: `agents/agent-${n}.yaml`, content: `id: agent-${n}\ntitle: ${JSON.stringify(title)}\nrole: You work here.\ninstructions: Do it.\nmodel: main\nmode: read\ntools: []\n` })

test('do we have one already: from the first page to the agent, with words and filters', async ({ page, org, addMember, browser }) => {
  await openList(page, org)
  await expect(page.locator('[data-agents-none]')).toBeVisible()
  await shot(page, 'none')
  await expectAccessible(page)

  await makeProject(page.request, org, 'Offers', await ready('offer'))
  await makeProject(page.request, org, 'Refunds', [{ path: 'agents/booker.yaml', content: agent(1, 'Books refunds').content.replace('mode: read', 'mode: act').replace('tools: []', 'tools: [read:get-invoice, action:book-refund]') }])
  const team = await makeProject(page.request, org, 'Goodwill', await ready('supervisor'))
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('[data-studio-agents-link]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.agents.title') })).toBeFocused()
  await expect(page.locator('[data-studio-agents][data-ready]')).toBeVisible()
  const all = await rows(page).count()
  expect(all).toBeGreaterThan(5)
  await shot(page, 'list')
  await expectAccessible(page)

  await page.locator('[data-find-agent]').fill('goods')
  await expect(page).toHaveURL(/\?search=goods$/)
  await expect(names(page).first()).toHaveText('Reads a request')
  await page.reload()
  await expect(names(page).first()).toHaveText('Reads a request')
  await page.locator('[data-find-agent]').fill('')
  await expect(rows(page)).toHaveCount(all)

  await choice(page, 'does', 'acts').click()
  await expect(page).toHaveURL(/\?does=acts$/)
  await expect(choice(page, 'does', 'acts')).toHaveAttribute('aria-pressed', 'true')
  await expect(names(page)).toHaveText(['Books refunds'])
  await expect(choice(page, 'does', 'acts')).toContainText('(1)')
  await expect(rows(page).first()).toContainText(en('studio.agents.does.acts'))
  await choice(page, 'stage', 'works').click()
  await expect(page.locator('[data-found-none]')).toBeVisible()
  await choice(page, 'stage', 'draft').click()
  await expect(names(page)).toHaveText(['Books refunds'])

  // The row leads to the form of the agent, and the name of the project to the project
  await openList(page, org, '?search=Goodwill')
  await rows(page).first().locator(`[data-agent-project="${team.id}"]`).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${team.id}$`))
  await openList(page, org, '?search=goods')
  const title = await names(page).first().innerText()
  await names(page).first().getByRole('link').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\?thing=agents%2Frequest-reader$/)
  await expect(page.getByRole('heading', { name: title }).first()).toBeVisible()
  await shot(page, 'form')

  // A viewer reads the file
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const looks = await context.newPage()
  await signInAs(looks, 'viewer@acme.test')
  await openList(looks, org, '?search=goods')
  await names(looks).first().getByRole('link').click()
  await expect(looks).toHaveURL(/\/code\?file=agents%2Frequest-reader\.yaml$/)
  await expect(looks.locator('[data-code-file="agents/request-reader.yaml"]')).toHaveAttribute('aria-current', 'true')
  await context.close()
})

test('more than one page, strange names, a phone, and Studio turned off meanwhile', async ({ page, org, consoleGuard }) => {
  const strange = '<img src=x onerror=alert(1)> وكيل \u200fالفواتير 🧾'
  await makeProject(page.request, org, 'Many', Array.from({ length: 50 }, (_, n) => agent(n)))
  await makeProject(page.request, org, `A project with a long name ${'x'.repeat(150)}`, [agent(50), agent(51, strange), agent(52, 'y'.repeat(120))])
  await openList(page, org)
  await expect(rows(page)).toHaveCount(50)
  const more = page.locator('[data-agents-more]')
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(rows(page)).toHaveCount(53)
  await expect(more).toHaveCount(0)
  // whoever works with the keyboard goes on at the first new one
  await expect(rows(page).nth(50).getByRole('link').first()).toBeFocused()
  expect(new Set(await names(page).allInnerTexts()).size).toBe(53)

  await page.setViewportSize({ width: 320, height: 640 })
  await openList(page, org, `?search=${encodeURIComponent('الفواتير')}`)
  await expect(rows(page)).toHaveCount(1)
  await expect(names(page).first()).toContainText('<img src=x onerror=alert(1)>')
  await expectNoSidewaysScroll(page, 'a strange name at 320 px')
  await openList(page, org, `?search=${'y'.repeat(30)}`)
  await expect(rows(page)).toHaveCount(1)
  await expectNoSidewaysScroll(page, 'a long name at 320 px')
  await shot(page, 'phone')
  await expectAccessible(page)

  await openList(page, org, '?does=nonsense&stage=%00')
  await expect(rows(page)).toHaveCount(50)
  consoleGuard.allow(/403 \(Forbidden\)/)
  await closeStudio(page.request, org)
  await choice(page, 'does', 'looks').click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.flags.disabled') })).toBeVisible()
})
