/**
 * A chat of the desktop app asks the company map (USE-2, #2466, docs/desktop/company-map.md), against a made-up Nexgile Cloud (`support/map-cloud.ts`):
 *
 * - the card has the number that the cloud gave, what of the map counted and the way to the browser, light and dark; the agent is told none of it, and no file of the app holds it;
 * - after the app was closed the card says that nothing is kept, and counts again under the same id;
 * - one of several meanings, a question without an answer, a rule that asks first, a source that is away, a question that is stopped: each is gone on with on the card;
 * - a sign-in of before the map and one that ended are made good from where they are missed;
 * - without a sign-in, and where no organisation has a map, there is no tool, no row and no way to it.
 *
 * The same ten questions in the web app, the terminal and here, against the real platform: `apps/web/e2e/company-map-desktop.e2e.ts`.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { formatViolations, scanAccessibility } from './support/axe'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { fakeBrowser } from './support/fake-browser'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { askInChat, cards, mapAgent, mapToolsOf, NO_MAP } from './support/map-agent'
import { aNumber, MAP_ORG, nothing, several, startMapCloud, TURNOVER, type ServedMapCloud } from './support/map-cloud'
import { filesWith, picture, signIn } from './support/move-shop'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const ENTRY = 'Cancelled orders do not count'
/** As the platform writes its key for a chat, and the mark of what a rule found in it. */
const [RULE_KEY, RULE_MARK] = ['k'.repeat(43), 'm'.repeat(22)]

let cloud: ServedMapCloud
let llm: FakeLlmServer
/** What the tool said to the agent, in order. */
let told: string[]
test.beforeEach(async () => {
  cloud = await startMapCloud()
  told = []
  llm = await startFakeLlmServer({ reply: 'Hello from the model.', respond: mapAgent(told) })
})
test.afterEach(async () => {
  await llm.close()
  await cloud.close()
})

const clean = async (window: Page) => {
  // a colour on its way from light to dark is neither of them
  await window.evaluate(() => Promise.all(document.getAnimations().filter((one) => one instanceof CSSTransition).map((one) => one.finished.catch(() => undefined))))
  const findings = await scanAccessibility(window)
  expect(findings, formatViolations(findings)).toEqual([])
}
const row = (window: Page) => window.getByTestId('company-map-row')
const overviews = (window: Page) => window.locator('[data-tutorial="overviews-nav"]')

test('the card has the number and what counted; the agent and the files of the computer have nothing of it, also after the app was closed', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const browser = fakeBrowser(profile.home)
  const env = { ...browser.env, NEXGILE_CLOUD_URL: cloud.address }
  const first = await launch({ env })
  await setUpFakeModel(first.window, llm)
  await signIn(first.window)
  await startNewSession(first.window)
  const card = await askInChat(first.window, 'What was the turnover in December?')
  await expect(card).toHaveAttribute('data-asked-state', 'card')
  await expect(card.locator('[data-answer-number]')).toHaveAttribute('data-answer-number', TURNOVER)
  await expect(card.locator('[data-answer-number]')).toContainText('€48,210.55')
  await expect(card.locator('[data-asked-question]')).toHaveText('What was the turnover in December?')
  await expect(card.locator('[data-asked-organisation]')).toHaveText(MAP_ORG.name)
  await expect(card.locator('[data-asked-source]')).toHaveText('ERP')
  await expect(card.locator('[data-answer-checked-number]')).toHaveAttribute('data-answer-checked-number', 'turnover')
  await expect(card).toContainText(ENTRY)
  await expect(card.locator('[data-point]')).toHaveCount(2)
  await clean(first.window)
  await picture(first.window, 'asked-light')
  await first.app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(first.window.locator('html')).toHaveClass(/dark/)
  await clean(first.window)
  await picture(first.window, 'asked-dark')
  await first.app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  // twice as large, in a window of a small screen: nothing of it lies beside the card
  const zoom = (factor: number) => first.app.evaluate(({ BrowserWindow }, by) => { const window = BrowserWindow.getAllWindows()[0]!; window.setSize(1280, 800); window.webContents.setZoomFactor(by) }, factor)
  await zoom(2)
  await expect.poll(() => first.window.evaluate(() => innerWidth)).toBeLessThan(700)
  const beside = () => card.evaluate((one) => [one, ...one.querySelectorAll('button, [data-answer-number], [data-point], [data-asked-question]')].filter((part) => part.getBoundingClientRect().right > innerWidth || part.scrollWidth > part.clientWidth + 1).map((part) => part.textContent))
  await expect.poll(beside).toEqual([])
  await zoom(1)

  // the way to the same question in the browser, with the keyboard
  const id = (await card.getAttribute('data-asked'))!
  await card.locator('[data-asked-in-browser]').focus()
  await first.window.keyboard.press('Enter')
  await expect.poll(() => browser.opened().at(-1)).toBe(`${cloud.address}/o/${MAP_ORG.slug}/map/ask?question=${id}`)

  // asked once, with the words of the person and the sign-in of this computer, and the agent heard nothing of the answer
  expect(cloud.cloud.asked.map(({ orgId, body }) => [orgId, body.id, body.question])).toEqual([[MAP_ORG.id, id, 'What was the turnover in December?']])
  expect(told).toHaveLength(1)
  expect(told[0]).toContain(id)
  const secrets = [TURNOVER, '48,210', '48210', ENTRY, 'billing_ledger_7', '30110.25']
  for (const secret of secrets) expect(JSON.stringify(llm.requests.map(({ body }) => body))).not.toContain(secret)

  // looked at again, it is still there, and it was not asked again
  await first.window.reload()
  await expect(cards(first.window).locator(`[data-answer-number="${TURNOVER}"]`)).toBeVisible({ timeout: 60_000 })
  expect(cloud.cloud.asked).toHaveLength(1)

  await first.app.close()
  for (const folder of [profile.configDir, profile.userDataDir, profile.home]) expect(filesWith(folder, secrets)).toEqual([])
  const second = await launch({ env })
  const again = cards(second.window)
  await expect(again).toHaveAttribute('data-asked-state', 'unknown', { timeout: 60_000 })
  await expect(again).toContainText('A chat keeps nothing of an answer.')
  await expect(second.window.locator('[data-answer-number]')).toHaveCount(0)
  await clean(second.window)
  await picture(second.window, 'not-kept')
  cloud.cloud.replies.push({ when: /turnover/i, reply: { answer: aNumber({ value: '50000' }) } })
  await again.locator('[data-count-again]').click()
  await expect(again.locator('[data-answer-number="50000"]')).toBeVisible()
  await expect(again.locator('[data-asked-question]')).toHaveText('What was the turnover in December?')
  // its words did not travel again: the platform knows them
  expect(cloud.cloud.asked.map(({ body }) => [body.id, body.question])).toEqual([[id, 'What was the turnover in December?'], [id, undefined]])
  expect(second.pageErrors).toEqual([])
})

test('what has no number is gone on with on the card: a meaning, something else, a rule, a source that is away, and a question that is stopped', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { replies, asked } = cloud.cloud
  let letGo = () => {}
  const held = new Promise<void>((resolve) => { letGo = resolve })
  replies.push(
    { when: /active customers/i, reply: { answer: several('Active how?', ['active customers, bought lately', 'active customers, signed in lately']) } },
    { when: /bought lately/, reply: { answer: aNumber({ value: '412', unit: 'customers' }) } },
    { when: /happiness/i, reply: { answer: nothing('happiness', 'turnover') } },
    {
      when: /Mia/, reply: ({ rules }) => (rules?.said ? { answer: aNumber({ value: '7', unit: 'orders' }) } : { line: { ruled: 'asks', rules: ['Names of people'], of: '0198a1b2-c3d4-7e5f-8a6b-0000000000f1', asked: [RULE_MARK], key: RULE_KEY } }),
    },
    { when: /stock/i, reply: { answer: { ...nothing('', 'turnover'), result: 'no', reasons: [], closest: [], no: { why: 'away', message: 'connect ECONNREFUSED 10.1.2.3:5432', source: 'ERP' } } } },
    { when: /slowly/, reply: { answer: aNumber() }, until: held },
  )
  const { window, pageErrors } = await launch({ env: { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: cloud.address } })
  await setUpFakeModel(window, llm)
  await signIn(window)
  await startNewSession(window)

  const which = await askInChat(window, 'How many active customers are there?')
  await expect(which.locator('[data-asked-which]')).toContainText('Active how?')
  await clean(window)
  const first = await which.getAttribute('data-asked')
  await which.getByRole('button', { name: 'active customers, bought lately' }).click()
  await expect(which.locator('[data-answer-number="412"]')).toBeVisible()
  expect(asked.at(-1)!.body).toMatchObject({ question: 'active customers, bought lately', follows: first })
  // who went on is found there again
  await window.reload()
  await expect(cards(window).first()).toBeVisible({ timeout: 60_000 })

  const none = await askInChat(window, 'What is the happiness of December?')
  await expect(none).toContainText('Nobody has said what “happiness” means here.')
  await none.locator('[data-closest]').getByRole('button', { name: 'turnover' }).click()
  await expect(none.locator(`[data-answer-number="${TURNOVER}"]`)).toBeVisible()

  const ruled = await askInChat(window, 'How many orders has Mia Example?')
  await expect(ruled).toContainText('Names of people')
  await clean(window)
  await picture(window, 'rule')
  const count = asked.length
  await ruled.getByRole('button', { name: 'Send it as it is' }).click()
  await expect(ruled.locator('[data-answer-number="7"]')).toBeVisible()
  expect(asked.slice(count).map(({ body }) => body.rules?.said?.goesOn)).toEqual([true])

  const away = await askInChat(window, 'What is the stock of chairs?')
  await expect(away).toContainText('“ERP” does not answer now.')
  await expect(away).not.toContainText('10.1.2.3')
  replies.push({ when: /stock/i, reply: { answer: aNumber({ value: '31', unit: 'chairs' }) } })
  await away.locator('[data-try-again]').click()
  await expect(away.locator('[data-answer-number="31"]')).toBeVisible()

  // what goes on from a card can be stopped there, and asked again
  replies.push({ when: /turnover/, reply: { answer: aNumber() }, until: held })
  const slow = await askInChat(window, 'What is the happiness of January?')
  await slow.locator('[data-closest]').getByRole('button', { name: 'turnover' }).click()
  await expect(slow.locator('[data-asked-step="count"]')).toContainText('ERP')
  await picture(window, 'working')
  await slow.locator('[data-stop]').click()
  await expect(slow).toContainText('You stopped this question.')
  await expect.poll(() => cloud.cloud.stopped).toBe(1)
  letGo()
  await slow.locator('[data-try-again]').click()
  await expect(slow.locator(`[data-answer-number="${TURNOVER}"]`)).toBeVisible()
  await clean(window)
  expect(pageErrors).toEqual([])
})

test('a sign-in of before the map, and one that ended, are made good where they are missed', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const now = cloud.cloud.scopes
  cloud.cloud.scopes = now.filter((scope) => scope !== 'data:read')
  const browser = fakeBrowser(profile.home)
  const { window, pageErrors } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: cloud.address } })
  await setUpFakeModel(window, llm)
  await signIn(window)
  await openSettingsPage(window, 'Account')
  await expect(row(window)).toHaveAttribute('data-state', 'sign_in')
  await expect(row(window).getByRole('button', { name: 'Sign in' })).toBeVisible()
  await row(window).scrollIntoViewIfNeeded()
  await picture(window, 'settings-sign-in')
  cloud.cloud.scopes = now
  await row(window).getByRole('button', { name: 'Sign in' }).click()
  await expect(row(window)).toHaveAttribute('data-state', 'there', { timeout: 60_000 })
  await clean(window)
  await row(window).scrollIntoViewIfNeeded()
  await picture(window, 'settings')
  await row(window).getByTestId('company-map-open').click()
  await expect.poll(() => browser.opened().at(-1)).toBe(`${cloud.address}/o/${MAP_ORG.slug}/map`)
  await closeSettings(window)

  await startNewSession(window)
  cloud.cloud.replies.push({ when: /active customers/i, reply: { answer: several('Active how?', ['bought lately', 'signed in lately']) } }, { when: /bought lately/, reply: { answer: aNumber({ value: '412', unit: 'customers' }) } })
  const card = await askInChat(window, 'How many active customers are there?')
  await expect(card.locator('[data-asked-which]')).toBeVisible()
  // somebody ends the sign-in of this computer in the web app
  cloud.cloud.endSignIns()
  await card.getByRole('button', { name: 'bought lately' }).click()
  await expect(card).toContainText('This computer is signed out of Nexgile Cloud.')
  await clean(window)
  await picture(window, 'signed-out')
  await card.getByRole('button', { name: 'Sign in' }).click()
  await expect(card.locator('[data-answer-number="412"]')).toBeVisible({ timeout: 60_000 })
  expect(pageErrors).toEqual([])
})

test('without a sign-in, and where no organisation has a map, there is nothing of it', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  cloud.cloud.places = [{ organisation: MAP_ORG, refused: 'off' }, { organisation: { id: randomUUID(), slug: 'globex-dev', name: 'Globex' }, refused: 'rights' }]
  const { window, pageErrors } = await launch({ env: { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: cloud.address } })
  await setUpFakeModel(window, llm)
  const isNotThere = async () => {
    await startNewSession(window)
    const before = llm.requests.length
    await sendPrompt(window, 'Map: What was the turnover in December?')
    await expect(window.getByText(NO_MAP).last()).toBeVisible({ timeout: 60_000 })
    expect(llm.requests.slice(before).flatMap(({ body }) => mapToolsOf(body))).toEqual([])
    await expect(overviews(window)).toHaveCount(0)
  }
  await isNotThere()
  await signIn(window)
  await expect.poll(() => cloud.cloud.placesAsked).toBeGreaterThan(0)
  await openSettingsPage(window, 'Account')
  await expect(window.getByTestId('cloud-section')).toBeVisible()
  await expect(row(window)).toHaveCount(0)
  await closeSettings(window)
  await isNotThere()
  expect(cloud.cloud.asked).toEqual([])
  expect(pageErrors).toEqual([])
})
