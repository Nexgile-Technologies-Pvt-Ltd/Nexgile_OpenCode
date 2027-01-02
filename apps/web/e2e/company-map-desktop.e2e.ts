/**
 * The company map from a chat of the desktop app (USE-2, docs/desktop/company-map.md), with the real app, the real program for the terminal and the local stack: one company in two systems, and a
 * scripted model on each side. A made-up cloud is in `apps/electron/e2e/company-map-ask.e2e.ts`.
 *
 * - Ten questions have the same value in Ask, in the terminal and in a chat of the desktop app, and the same stands beside it: where it comes from, and what has no partner (ACR-6). The agent of the chat hears none of them, no file of the app holds one, and each question stands in the
 *   record of its person.
 * - After the app was closed a card is counted again by the platform, which knows the question; with the switch off it says so.
 * - Somebody who may not ask has no tool and no row, and the platform refuses what comes past the app.
 *
 * It opens windows of the desktop app, so it is skipped unless NEXGILE_DEV_STACK_TESTS=1:
 *
 *   bun run electron:build && bun run cloud:dev --detach
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e:web -- company-map-desktop.e2e.ts --project=chromium --trace off
 */
import { createProfile, launchApp, type AppProfile, type RunningApp } from '../../electron/e2e/support/app.ts'
import { setUpFakeModel, sendPrompt, startNewSession } from '../../electron/e2e/support/chat.ts'
import { startFakeLlmServer, type FakeLlmServer } from '../../electron/e2e/support/fake-llm-server.ts'
import { askInChat, cards, mapAgent, mapToolsOf, NO_MAP } from '../../electron/e2e/support/map-agent.ts'
import { filesWith, picture } from '../../electron/e2e/support/move-shop.ts'
import { closeSettings, openSettingsPage } from '../../electron/e2e/support/settings-dialog.ts'
import { stagingBrowser } from '../../electron/e2e/support/staging-browser.ts'
import { setFlag } from './support/admin.ts'
import { answersWith, asked, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { shot, WIDE } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { besideOf, inTheApp, type Json, onTheCard, TEN, type Value, valueOf } from './support/ten-questions.ts'
import { TerminalComputer } from './support/terminal-program.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'

const VIEWER = 'viewer@acme.test'

let sources: TwoSources | undefined
let profile: AppProfile
let llm: FakeLlmServer
let told: string[]
const running: RunningApp[] = []
/** The desktop app of this computer, whose browser is signed in as `email`. */
async function desktop(email: string): Promise<RunningApp> {
  const app = await launchApp(profile, { env: { ...stagingBrowser(profile.home, email).env, NEXGILE_CLOUD_URL: stack.web } })
  running.push(app)
  return app
}
const row = ({ window }: RunningApp) => window.getByTestId('company-map-row')
async function signIn({ window }: RunningApp, email: string): Promise<void> {
  const section = window.getByTestId('cloud-section')
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${email}`, { timeout: 120_000 })
}

test.beforeEach(async ({ page, org }) => {
  test.skip(process.env.NEXGILE_DEV_STACK_TESTS !== '1', 'it opens the desktop app: needs its build, a screen and NEXGILE_DEV_STACK_TESTS=1')
  test.setTimeout(400_000)
  sources = await twoSources(page, org)
  await setFlag('cloud.terminal_program', '--allow-org', org.slug)
  await page.setViewportSize(WIDE)
  profile = createProfile()
  told = []
  llm = await startFakeLlmServer({ reply: 'Hello from the model.', respond: mapAgent(told, org.name) })
})
test.afterEach(async ({ page, org }) => {
  if (process.env.NEXGILE_DEV_STACK_TESTS !== '1') return
  for (const { app } of running.splice(0)) await app.close().catch(() => {})
  await llm?.close()
  profile?.dispose()
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false), setFlag('cloud.terminal_program', '--remove-allow-org', org.slug)])
  await sources?.close()
  sources = undefined
})

test('ten questions have the same value in the web app, in the terminal and in a chat of the desktop app', async ({ page, org, scriptedModel }, testInfo) => {
  await useModel(org, await scriptedModel(answersWith(TEN)))
  const mine = new TerminalComputer()
  try {
    await mine.signIn(page)
    const first = await desktop(org.owner.email)
    const { window } = first
    await setUpFakeModel(window, llm)
    await openSettingsPage(window, 'Account')
    await expect(row(first)).toHaveCount(0)
    await signIn(first, org.owner.email)
    await expect(row(first)).toHaveAttribute('data-state', 'there', { timeout: 30_000 })
    await closeSettings(window)
    await startNewSession(window)

    const client = platformClient(page.request)
    const same: Array<[string, Value, Value, Value]> = []
    // some invoices are of a customer whom the other system does not know: each place says so in the same words
    await sources!.inErp("insert into sales.invoices select 900000 + n, '0000999999', 7.5, date '2026-12-02' from generate_series(1, 60) n")
    const missing: string[] = []
    await openAsk(page, org)
    for (const [question] of TEN) {
      const inTheWeb = await inTheApp(page, question)
      const { code, out, said } = await mine.run(['data', '--org', org.slug, question, '--json'])
      expect([question, code, said]).toEqual([question, 0, ''])
      const card = await askInChat(window, question)
      await expect(card, question).toHaveAttribute('data-asked-state', 'card', { timeout: 60_000 })
      await expect(card.locator('[data-asked-organisation]')).toHaveText(org.name)
      const inTheTerminal = JSON.parse(out) as Json
      same.push([question, inTheWeb, valueOf(inTheTerminal), await onTheCard(card)])
      const beside = await besideOf(asked(page).filter({ hasText: question }).last())
      expect([question, await besideOf(card)]).toEqual([question, beside])
      for (const says of beside.missing) expect(inTheTerminal.notes, question).toContain(says)
      missing.push(...beside.missing)
    }
    await testInfo.attach('three-ways.json', { body: JSON.stringify(same, null, 2), contentType: 'application/json' })
    for (const [question, inTheWeb, inTheTerminal, inTheChat] of same) expect([question, inTheTerminal, inTheChat]).toEqual([question, inTheWeb, inTheWeb])
    // nobody knows the region of such a customer. Of an open complaint it is known: there is none
    expect(missing).toEqual([expect.stringContaining('60 of 1,260 rows of “Invoice” in ERP (4.8%) have no “Customer” in Support')])
    // the approved number is called so in each of them
    await expect(cards(window).first().locator('[data-answer-checked-number="turnover"]')).toBeVisible()
    await picture(window, 'live-chat')
    await shot(page, 'live-web', false)

    // the same record for each: who asked, and never what or how much
    const { items } = await client.call('audit.list', { params: { orgId: org.id }, query: { action: 'data.asked', limit: 100 } })
    expect(items.length).toBeGreaterThanOrEqual(3 * TEN.length)
    expect(new Set(items.map(({ actor }) => actor.id))).toEqual(new Set([org.owner.userId]))

    // the agent of the chat heard of ten questions, and of no value
    expect(told).toHaveLength(TEN.length)
    const values = same.flatMap(([, value]) => (typeof value === 'string' ? [value] : Object.values(value))).filter((value) => value.length > 5)
    expect(values.length).toBeGreaterThan(4)
    const heard = JSON.stringify(llm.requests.map(({ body }) => body))
    for (const word of [...values, 'sales.invoices', 'SELECT turnover']) expect(heard.includes(word), word).toBe(false)
    await first.app.close()
    for (const folder of [profile.configDir, profile.userDataDir, profile.home]) expect(filesWith(folder, [...values, 'sales.invoices', 'SELECT turnover'])).toEqual([])

    // started again, the app knows nothing of an answer. The platform knows the question, and counts
    const second = await desktop(org.owner.email)
    await expect(cards(second.window)).toHaveCount(TEN.length, { timeout: 60_000 })
    const [turnover, invoices] = [cards(second.window).nth(0), cards(second.window).nth(1)]
    await turnover.locator('[data-count-again]').click()
    await expect(turnover.locator('[data-answer-number]')).toHaveAttribute('data-answer-number', same[0]![1] as string, { timeout: 60_000 })
    await expect(turnover.locator('[data-asked-question]')).toHaveText(TEN[0][0])
    await setCompanyMap(page, org, false)
    await invoices.locator('[data-count-again]').click()
    await expect(invoices).toHaveAttribute('data-asked-state', 'problem', { timeout: 60_000 })
    await expect(invoices).toContainText(en('web.flags.disabled'))
    await expect(invoices.locator('[data-answer-number]')).toHaveCount(0)
    await picture(second.window, 'live-switch-off')
    expect([...first.pageErrors, ...second.pageErrors]).toEqual([])
  } finally {
    await mine.close()
  }
})

test('somebody who may not ask has nothing of it in the desktop app, and the platform refuses what comes past it', async ({ org, page, addMember, scriptedModel }) => {
  await useModel(org, await scriptedModel(answersWith(TEN)))
  await addMember(org, VIEWER, 'viewer')
  const app = await desktop(VIEWER)
  const { window } = app
  await setUpFakeModel(window, llm)
  await openSettingsPage(window, 'Account')
  await signIn(app, VIEWER)
  await expect(window.getByTestId('cloud-section')).toBeVisible()
  await closeSettings(window)
  await startNewSession(window)
  await sendPrompt(window, `Map: ${TEN[0][0]}`)
  await expect(window.getByText(NO_MAP).last()).toBeVisible({ timeout: 60_000 })
  expect(llm.requests.flatMap(({ body }) => mapToolsOf(body))).toEqual([])
  await openSettingsPage(window, 'Account')
  await expect(window.getByTestId('cloud-status')).toBeVisible()
  await expect(row(app)).toHaveCount(0)
  const { items } = await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { action: 'data.asked', limit: 50 } })
  expect(items).toEqual([])
  expect(app.pageErrors).toEqual([])
})
