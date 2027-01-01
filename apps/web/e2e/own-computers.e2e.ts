/**
 * CLI-7: the page **Own computers** and its setting (docs/desktop/share-a-folder.md), with the desktop app's `LocalFolders` as a program (`support/own-computer.ts`).
 * How a chat works with a computer is `chat-own-computer.e2e.ts`.
 *
 * - Nothing there, one that is there and others that are not; a slow answer, a failed one and Try again; Stop twice, with the keyboard, and in two tabs.
 * - Names as people type them; light and dark; 1440, 1280, 640 (1280 at 200 %), 390 and 360 pixels wide; axe.
 * - The setting: less than before asks first and closes what is open; two administrators at the same moment; a personal space; who may not change it has no page.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, test, type TestOrg } from './support/fixtures.ts'
import { letComputers, ownComputer } from './support/own-computer.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { openAs, tooLowForAThumb } from './support/ticket-desk.ts'

const words = (key: string, values?: Record<string, string | number>) => en(`cloud.computers.${key}`, values)
const pageOf = (org: TestOrg) => `/o/${org.slug}/agents/computers`
const ruleOf = (org: TestOrg) => `/o/${org.slug}/settings/own-computers`
const cards = (page: Page) => page.locator('[data-own-computer]')
const stop = (page: Page, name: string) => page.getByRole('button', { name: words('stop.of', { name }), exact: true })
const dialog = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog'))
const choice = (page: Page) => page.locator('[data-computer-rule] select')
const shot = async (page: Page, name: string) => { await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/${name}.png` : test.info().outputPath(`${name}.png`) }) }
const LONG = `Größe 😀 חוברת <b>x</b> ${'sehr-lang-'.repeat(10)}`.slice(0, 100)

/** A computer that let the cloud use a folder and is off now. */
async function offComputer(org: TestOrg, email: string, name: string): Promise<void> {
  const { request } = await signedInRequestContext(email)
  const { token } = await platformClient(request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'the one that is off', scopes: ['workspaces:write'], expiresInDays: 1 } })
  await request.dispose()
  const res = await fetch(`${stack.web}/api/v1/orgs/${org.id}/computers`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceId: randomUUID(), name, system: 'windows', mayWrite: false, mayRun: false, hours: 24 }),
  })
  expect(res.ok, res.ok ? '' : await res.text()).toBe(true)
}

test.describe('the own computers of a person', () => {
  test.afterEach(async ({ page, org }) => letComputers(page.request, org, false))

  test('the page: empty, slow, failed, names, every width, and Stop once', async ({ page, org, context, consoleGuard }) => {
    consoleGuard.allow(/status of 50[03]/)
    const wrong = { status: 500, json: { error: { code: 'internal', message: 'no', requestId: 'made-up' } } }
    await letComputers(page.request, org, true, 'off')
    await page.goto(pageOf(org))
    await expect(page.getByText(words('off'), { exact: false })).toBeVisible()
    await expect(page.locator('[data-computer-rule-link]')).toBeVisible()
    await letComputers(page.request, org, true)
    await page.reload()
    await expect(page.getByText(words('emptyHint'))).toBeVisible()
    const [guide] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: words('guide') }).click()])
    await expect(guide.getByRole('heading', { level: 2, name: 'For administrators' })).toBeVisible()
    await guide.close()

    const mine = await ownComputer(org, org.owner.email, { 'Documents/a.txt': 'a' })
    try {
      await mine.share([{ path: 'Documents', write: true }], { mayRun: true })
      await offComputer(org, org.owner.email, LONG)

      // A slow answer shows that it is under way, a failed one a sentence and Try again
      let isSlow = true
      await page.route('**/api/v1/orgs/*/computers', async (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        if (isSlow) return setTimeout(() => void route.fulfill(wrong), 2_000)
        return route.fallback()
      })
      await page.reload()
      await expect(page.getByText(en('web.titles.loading')).first()).toBeVisible()
      const again = page.getByRole('main').getByRole('button', { name: en('cloud.common.retry'), exact: true })
      await expect(again).toBeVisible({ timeout: 15_000 })
      isSlow = false
      await again.click()
      await expect(cards(page)).toHaveCount(2)
      await expect(cards(page).filter({ hasText: LONG })).toContainText(words('away', { system: 'Windows' }))
      await expect(cards(page).filter({ hasNotText: LONG })).toContainText(words('there', { system: 'Linux' }))
      await expect(page.locator('[data-own-computers] b')).toHaveCount(0)

      for (const [width, height] of [[1440, 900], [1280, 900], [640, 450], [390, 844], [360, 740]] as const) {
        await page.setViewportSize({ width, height })
        expect([width, await sideways(page)]).toEqual([width, []])
        if (width < 600) expect(await tooLowForAThumb(page, '[data-own-computers]')).toEqual([])
      }
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
      }
      await shot(page, 'own-computers-360')
      await page.setViewportSize({ width: 1280, height: 900 })
      await shot(page, 'own-computers-1280')

      // Only the keyboard: Escape changes nothing and gives the focus back. A failed Stop says so and stays; two presses are one
      const other = await context.newPage()
      await other.goto(pageOf(org))
      await expect(cards(other)).toHaveCount(2)
      const button = stop(page, LONG)
      await button.focus()
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toContainText(LONG)
      await page.keyboard.press('Escape')
      await expect(dialog(page)).toHaveCount(0)
      await expect(button).toBeFocused()
      await page.keyboard.press('Enter')
      const sent: string[] = []
      page.on('request', (request) => { if (request.method() === 'DELETE') sent.push(request.url()) })
      await page.route('**/api/v1/orgs/*/computers/*', (route) => route.fulfill({ ...wrong, status: 503 }), { times: 1 })
      const confirm = dialog(page).getByRole('button', { name: words('stop.button'), exact: true })
      await confirm.click()
      await expect(dialog(page).getByRole('alert')).toBeVisible()
      expect(sent).toHaveLength(1)
      await confirm.evaluate((one: HTMLElement) => { one.click(); one.click() })
      await expect(dialog(page)).toHaveCount(0)
      await expect(page.getByText(words('stop.done', { name: LONG }))).toBeVisible()
      await expect(cards(page)).toHaveCount(1)
      expect(sent).toHaveLength(2)
      // the other tab looks again by itself
      await expect(cards(other)).toHaveCount(1, { timeout: 30_000 })
      await other.close()
    } finally {
      await mine.end()
    }
  })

  test('the setting: less asks first and closes what is open, two administrators at once, and who may not change it', async ({ page, browser, org, addMember, consoleGuard }) => {
    consoleGuard.allow(/status of 40[349]/)
    await letComputers(page.request, org, true)
    await addMember(org, 'admin@acme.test', 'admin')
    await addMember(org, 'editor@acme.test', 'editor')
    const mine = await ownComputer(org, 'editor@acme.test', { 'Documents/a.txt': 'a' })
    const adam = await openAs(() => browser.newContext(), 'admin@acme.test', ruleOf(org))
    const eddie = await openAs(() => browser.newContext(), 'editor@acme.test', pageOf(org))
    try {
      await mine.share([{ path: 'Documents', write: true }])
      for (const one of [page, adam.page]) {
        await one.goto(ruleOf(org))
        await expect(choice(one)).toHaveValue('commands')
        await expect(one.locator('[data-computers-sharing="1"]')).toBeVisible()
      }
      await expect(page.getByRole('link', { name: words('guide') })).toHaveAttribute('href', '/guides/own-computers')
      // nobody hears whose computers they are
      expect(await page.locator('[data-computer-rule]').innerText()).not.toMatch(/Eddie|editor@/)

      // Less than before asks first; Escape leaves it as it was
      await choice(page).selectOption('read')
      await expect(dialog(page)).toContainText(words('rule.narrowTitle'))
      await page.keyboard.press('Escape')
      await expect(choice(page)).toHaveValue('commands')
      await choice(page).selectOption('write')
      await dialog(page).getByRole('button', { name: words('rule.save'), exact: true }).click()
      await expect(page.getByText(words('rule.saved'))).toBeVisible()

      // Adam still reads the rule of before: nothing of Olivia's is overwritten, and the page shows it
      await choice(adam.page).selectOption('off')
      await dialog(adam.page).getByRole('button', { name: words('rule.save'), exact: true }).click()
      await expect(adam.page.getByText(words('problem.changed'))).toBeVisible()
      await expect(choice(adam.page)).toHaveValue('write')
      expect(mine.state().share?.line).toBe('open')
      await choice(adam.page).selectOption('off')
      await dialog(adam.page).getByRole('button', { name: words('rule.save'), exact: true }).click()
      await expect(adam.page.getByText(words('rule.saved'))).toBeVisible()
      await expect.poll(() => mine.state().share).toBeNull()
      await eddie.page.reload()
      await expect(eddie.page.getByText(words('off'), { exact: false })).toBeVisible()
      await expect(eddie.page.locator('[data-computer-rule-link]')).toHaveCount(0)
      await eddie.page.goto(ruleOf(org))
      await expect(eddie.page.locator('[data-computer-rule]')).toHaveCount(0)

      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
      }
      await shot(page, 'rule-1280')
      await page.setViewportSize({ width: 360, height: 740 })
      await page.goto(ruleOf(org))
      await expect(choice(page)).toBeVisible()
      expect(await sideways(page)).toEqual([])
      await shot(page, 'rule-360')
    } finally {
      await mine.end()
      await adam.context.close()
      await eddie.context.close()
    }
  })

  test('a personal space: nothing speaks of an organisation', async ({ org, browser }) => {
    const own = await openAs(() => browser.newContext(), 'member@acme.test', '/')
    const { org: personal } = await platformClient(own.page.request).call('me.personalSpace.create', {})
    const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name }
    try {
      await letComputers(own.page.request, space, true, 'off')
      const said = /organisation|\bowners?\b|\badmins?\b|administrator|colleague|\bpeople\b|\bteam/i
      await own.page.goto(pageOf(space))
      await expect(own.page.getByText(en('cloud.computers.off_personalSpace'), { exact: false })).toBeVisible()
      expect(await own.page.locator('[data-own-computers]').innerText()).not.toMatch(said)
      await own.page.locator('[data-computer-rule-link]').click()
      await expect(own.page.getByText(en('cloud.computers.rule.label_personalSpace'))).toBeVisible()
      expect(await own.page.getByRole('main').innerText()).not.toMatch(said)
      await choice(own.page).selectOption('commands')
      await expect(own.page.getByText(words('rule.saved'))).toBeVisible()
    } finally {
      await letComputers(own.page.request, space, false)
      await own.context.close()
    }
  })

  test('with the switch off there is no page, no setting, and no way to either', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 40[34]/)
    const asked: string[] = []
    page.on('request', (request) => { if (/\/api\/v1\/.*\/computer/.test(request.url())) asked.push(request.url()) })
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator(`a[href="${pageOf(org)}"]`)).toHaveCount(0)
    await page.goto(pageOf(org))
    await expect(page.locator('[data-own-computers]')).toHaveCount(0)
    await page.goto(`/o/${org.slug}/settings`)
    await expect(page.locator(`a[href="${ruleOf(org)}"]`)).toHaveCount(0)
    expect(asked).toEqual([])
    const refused = await platformClient(page.request).call('computers.list', { params: { orgId: org.id } }).then(() => null, (error: { status?: number }) => error.status)
    expect([403, 404]).toContain(refused)
  })
})
