/**
 * The page All work (CLI-8, docs/cloud/all-work.md) in the desktop app: a chat of this computer beside those of a made-up Nexgile Cloud
 * (`packages/server-core/src/all-work/__tests__/fake-work-cloud.ts`). The page itself, in all its states, is `apps/web/e2e/all-work.e2e.ts`; the
 * two together against a real workspace container are `all-work-live.e2e.ts`.
 *
 * - One waits here and one there: one key goes from the one to the other, both are answered from the list, and the chat here goes on.
 * - The row of the side bar and the command palette, the search over both, opening a chat, light and dark.
 * - Without a line the list is still there after a restart, says so, and finds the cloud again.
 * - Nothing of it is there while no organisation has the switch on.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { asks, entry, FakeWorkCloud } from '../../../packages/server-core/src/all-work/__tests__/fake-work-cloud'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import { sendPrompt, startNewSession, transcriptMessage } from './support/chat'
import { fakeBrowser } from './support/fake-browser'
import { FAKE_ORG, FakeSpecsCloud, startFakeSpecsCloud, type ServedFakeSpecsCloud } from './support/fake-specs-cloud'
import { expect, test } from './support/fixtures'
import { openWorkspace, openShop, picture, shop, signIn } from './support/move-shop'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'

test.skip(process.platform !== 'linux', 'Linux only, like work-items.e2e.ts')

const MOD = 'Control'
const SHOP = { id: '01a2273d-97a2-7000-9e62-918f72541c92', name: 'till' }

class CloudWithWork extends FakeSpecsCloud {
  readonly work = new FakeWorkCloud(FAKE_ORG.id, SHOP)

  constructor() {
    super()
    this.work.accepts = token => token.startsWith('ngat_api_')
  }

  override async handle(request: Request): Promise<Response> {
    const isOfList = /^\/api\/v1\/orgs\/[^/]+\/(work(\/|$)|workspaces\/[^/]+\/work\/)/.test(new URL(request.url).pathname)
    if (!isOfList) return super.handle(request)
    return this.work.isReachable ? this.work.fetch(request) : new Response('no', { status: 502 })
  }
}

let cloud: CloudWithWork
let served: ServedFakeSpecsCloud
let llm: ToolCallLlmServer

test.beforeEach(async () => {
  cloud = new CloudWithWork()
  served = await startFakeSpecsCloud(cloud)
  llm = await startToolCallLlmServer({ rules: [{ match: 'Write the file', tool: 'bash', arguments: { command: 'printf made > made.txt' } }], fallbackReply: 'The voucher is subtracted twice.' })
})

test.afterEach(async () => {
  await llm.close()
  await served.close()
})

const now = () => new Date().toISOString()
const rows = (window: Page) => window.getByTestId('all-work-row')
const row = (window: Page, title: string) => rows(window).filter({ hasText: title })
const card = (window: Page) => window.getByTestId('all-work-card').filter({ visible: true })
const menu = (window: Page) => window.getByRole('button', { name: /^All work/ }).first()
const count = (window: Page) => window.getByTestId('nav:all-work-count')

const isAccessible = async (window: Page): Promise<void> => {
  // A button that goes from light to dark has colours in between that nobody reads
  await window.evaluate(() => Promise.all(document.getAnimations().filter((one) => one instanceof CSSTransition).map((one) => one.finished.catch(() => undefined))))
  const violations = (await scanAccessibility(window, '[data-testid="all-work"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
}

function workOfTheCloud(): void {
  cloud.work.entries = [
    { ...asks('far-1'), title: 'Rename the invoice fields', changedAt: now(), ask: { id: 'words:far-1', kind: 'question', text: 'Shall the old names stay readable?', choices: ['Yes, for a year', 'No'] } },
    entry('far-2', { title: 'Tests under a minute', state: 'works', isInTurn: true, doing: 'Trying four parts beside each other', changedAt: now() }),
    entry('far-3', { title: 'Voucher makes the total 0.00', changedAt: now(), costUsd: 1.32, pullRequest: { number: 214, url: 'https://git.example.test/acme/shop-demo/pull/214', state: 'merged' } }),
  ]
}

test('one waits here and one there: one key goes to both, and both are answered from the list', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  workOfTheCloud()
  const env = { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: served.address }
  const folder = shop(profile.home)
  const app = await launch({ env })
  const { window } = app
  await completeOnboardingWithFakeLlm(window, llm as never)
  await openShop(window, profile.home, folder)
  // Nothing of it before somebody signed in
  await expect(menu(window)).toHaveCount(0)
  await signIn(window)
  await expect(menu(window)).toBeVisible({ timeout: 30_000 })
  await expect(count(window)).toHaveText(/^1/)

  await startNewSession(window)
  const banner = window.getByTestId('folder-trust-banner')
  if (await banner.isVisible()) await banner.getByRole('button', { name: 'Trust folder' }).click()
  await sendPrompt(window, 'Write the file of the vouchers')
  await expect(count(window)).toHaveText(/^2/, { timeout: 60_000 })
  await menu(window).click()
  await expect(window.getByRole('heading', { level: 1, name: 'All work' })).toBeFocused()
  await expect(window.locator('[data-work-group="waits"]').getByTestId('all-work-row')).toHaveCount(2)
  await expect(row(window, 'Rename the invoice fields')).toContainText('till')
  await expect(window.getByTestId('all-work-chip-finished')).toHaveText(/1$/)
  await picture(window, 'all-work-light')
  await isAccessible(window)
  await window.emulateMedia({ colorScheme: 'dark' })
  await picture(window, 'all-work-dark')
  await isAccessible(window)
  await window.emulateMedia({ colorScheme: 'light' })

  await window.getByTestId('all-work-chip-computer').click()
  await expect(rows(window)).toHaveCount(1)
  await window.getByTestId('all-work-chip-cloud').click()
  await expect(rows(window)).toHaveCount(3)
  await window.getByTestId('all-work-chip-cloud').click()
  await window.getByTestId('all-work-find').fill('voucher')
  await expect(rows(window)).toHaveCount(2)
  await window.getByTestId('all-work-find').fill('')

  // Only with the keyboard: the one that waited longest comes first, then the other one
  for (const _ of [1, 2]) {
    await window.keyboard.press(`${MOD}+j`)
    await expect(card(window).locator('[data-first-answer]')).toBeFocused()
    const isHere = await card(window).getByTestId('all-work-approve').count() === 1
    if (isHere) await expect(card(window).getByTestId('all-work-asked')).toContainText('printf made > made.txt')
    await window.keyboard.press('Enter')
    await expect(card(window).getByTestId('all-work-answered')).toBeVisible()
    if (!isHere) cloud.work.entries[0] = entry('far-1', { title: 'Rename the invoice fields', state: 'works', isInTurn: true, doing: 'Goes on', changedAt: now() })
  }
  expect(cloud.work.answers).toEqual([{ kind: 'chat', id: 'far-1', askId: 'words:far-1', answer: { text: 'Yes, for a year' } }])
  await expect.poll(() => existsSync(join(folder, 'made.txt'))).toBe(true)
  await expect(count(window)).toHaveCount(0, { timeout: 30_000 })
  await expect(row(window, 'Rename the invoice fields')).toContainText('Goes on')
  await window.keyboard.press(`${MOD}+j`)
  await expect(window.getByTestId('all-work-said')).toHaveText('Nothing waits for you.')

  // The chat of this computer opens in this window, and the page is where it was after "Back"
  const own = window.locator('[data-work-row^="computer/"]')
  await own.dblclick()
  await expect(transcriptMessage(window, 'TOOL RESULT')).toBeVisible()
  await expect(window.getByTestId('all-work')).toHaveCount(0)
  await window.keyboard.press(`${MOD}+Shift+P`)
  await window.keyboard.type('All work')
  await window.getByRole('option', { name: /All work/ }).first().click()
  await expect(window.getByTestId('all-work')).toBeVisible()
  expect(app.pageErrors).toEqual([])
})

test('without a line it is still there after a restart, says so, and finds the cloud again', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  workOfTheCloud()
  const env = { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: served.address }
  const folder = shop(profile.home)
  const first = await launch({ env })
  await completeOnboardingWithFakeLlm(first.window, llm as never)
  await openShop(first.window, profile.home, folder)
  await signIn(first.window)
  await startNewSession(first.window)
  await sendPrompt(first.window, 'Why is the total wrong?')
  await expect(transcriptMessage(first.window, 'The voucher is subtracted twice.')).toBeVisible({ timeout: 60_000 })
  await menu(first.window).click()
  await expect(rows(first.window)).toHaveCount(4)
  // The line breaks while the page is open: what was read stays, and is called old
  cloud.work.isReachable = false
  const line = (window: Page) => window.getByTestId('all-work-source')
  await expect(line(first.window)).toContainText('What you see of it can be old', { timeout: 30_000 })
  await expect(rows(first.window)).toHaveCount(4)
  await picture(first.window, 'all-work-no-line')
  await isAccessible(first.window)
  await first.app.close()

  const { window } = await launch({ env })
  // The page was open, so it is open again; only what this computer has is there
  await expect(window.getByTestId('all-work')).toBeVisible({ timeout: 30_000 })
  await expect(rows(window)).toHaveCount(1)
  await expect(line(window)).toBeVisible()
  cloud.work.isReachable = true
  await line(window).getByTestId('all-work-source-again').click()
  await expect(rows(window)).toHaveCount(4)
  await expect(line(window)).toHaveCount(0)

  // Switched off while the page is open
  cloud.work.isOn = false
  await expect(window.getByTestId('all-work')).toHaveCount(0, { timeout: 60_000 })
  await expect(menu(window)).toHaveCount(0)
})

test('nothing of it is there while no organisation has it', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  workOfTheCloud()
  cloud.work.isOn = false
  const folder = shop(profile.home)
  const { window } = await launch({ env: { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: served.address } })
  await completeOnboardingWithFakeLlm(window, llm as never)
  await openShop(window, profile.home, folder)
  await signIn(window)
  await expect.poll(() => cloud.work.asked.length, { timeout: 30_000 }).toBeGreaterThan(0)
  await openWorkspace(window)
  await expect(menu(window)).toHaveCount(0)
  await window.keyboard.press(`${MOD}+j`)
  await window.keyboard.press(`${MOD}+Shift+P`)
  // The palette is there, with other commands
  await window.keyboard.type('Work')
  await expect(window.getByRole('option').first()).toBeVisible()
  await expect(window.getByRole('option', { name: /All work|Next that waits/ })).toHaveCount(0)
})
