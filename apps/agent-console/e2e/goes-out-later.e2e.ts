/**
 * A yes that says when something goes out (APP-2, #2147): a post on X that everybody will see. Somebody reads what it will look like and as whom it goes out, says yes
 * for tomorrow, and stops it or takes another time as long as it has not left.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expect, test, type Bench } from './support/bench.ts'
import { looksRight } from './support/looks-right.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const AREA = 'newsroom'
const main = (page: Page) => page.getByRole('main')
const when = (page: Page) => main(page).getByRole('combobox', { name: 'When' })
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
/** Everything that this test wrote on X, whoever reads it. */
const posts = async (bench: Bench, text: string): Promise<string[]> => (await bench.tell('deskState', { system: 'x' })).posts.map((one: { text: string }) => one.text).filter((one: string) => one === text)

/** The accounts of the company are connected and the package runs there. A worker does it once. */
let isReady = false
async function ready(bench: Bench, of: BrowserContext): Promise<void> {
  if (isReady) return
  // a window of its own in English: the first test of a worker can be the one in German
  const context = await of.browser()!.newContext({ locale: 'en-GB' })
  const page = await context.newPage()
  const { id } = await bench.signInAs(context, 'Adam Admin', { [AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${AREA}/connections/ready/x/accounts`)
  await main(page).getByRole('link', { name: 'Connect an account' }).click()
  await page.getByRole('button').click()
  await page.getByRole('link', { name: /Mia/ }).click()
  await expect(main(page)).toContainText('Connected')
  await bench.tell('speaksForUs', { area: AREA, sponsor: id })
  await context.close()
  isReady = true
}
const list = async (bench: Bench, page: Page, rest = '') => (await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/inbox?limit=100${rest}`)).json()).entries as Array<{ id: string; run: string }>
const see = (bench: Bench, page: Page, id: string) => page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
const decided = async (bench: Bench, page: Page, id: string) => (await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${id}`)).json()) as { state: string; goesAt: string | null; replacedBy: string | null; decisions: Array<{ answer: string; reason: string | null; wanted: object | null }> }
/** A run wants to write this, and somebody who may decide opens the page. */
async function asked(bench: Bench, context: BrowserContext, page: Page, text: string, name = 'Olivia Operator'): Promise<{ id: string; runId: string }> {
  await ready(bench, context)
  const { runId } = await bench.tell('speaks', { area: AREA, workflow: 'tell', input: { text } })
  await bench.signInAs(context, name, { [AREA]: ['operator'] })
  let id = ''
  await expect.poll(async () => (id = (await list(bench, page)).find((one) => one.run === runId)?.id ?? ''), { timeout: 20_000 }).not.toBe('')
  await see(bench, page, id)
  await settled(page)
  return { id, runId }
}
const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name, exact: true })
const YES = 'Write a post on X'

test('a post for tomorrow: as whom and how it goes out, the time, and until then a list of its own from which it can be sent at once', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  const text = 'The lamps of the winter are here, made to be repaired. Come and see them on 21 January. 💡'
  const { id } = await asked(bench, context, page, text)
  await expect(main(page)).toContainText('It goes out as @fabrikam')
  await expect(main(page).getByText('Public', { exact: true })).toBeVisible()
  await expect(when(page)).toHaveValue('now')
  await expect(when(page).getByRole('option')).toHaveText(['As soon as I say yes', /^Tomorrow, .+ 09:00$/, 'At another time'])

  // a time that is missing or over is said beside its field, and nothing is sent
  await when(page).selectOption('at')
  const time = main(page).getByLabel('Day and time')
  await looksRight(page)
  await button(page, YES).click()
  await expect(time).toBeFocused()
  await expect(time).toHaveAccessibleDescription(/Give a day and a time\./)
  await time.fill('2026-01-01T09:00')
  await button(page, YES).click()
  await expect(time).toHaveAccessibleDescription(/This time is over\. Choose a later one\./)
  await time.fill('2031-01-01T09:00')
  await button(page, YES).click()
  await expect(time).toHaveAccessibleDescription(/It has to go out before this\./)
  await looksRight(page)
  expect(await decided(bench, page, id)).toMatchObject({ state: 'open', goesAt: null, decisions: [] })

  await when(page).selectOption('tomorrow')
  await expect(main(page)).toContainText('Nothing leaves before this time. Until then you can stop it.')
  await button(page, YES).click()
  await expect(saidIn(main(page)).filter({ hasText: 'You said yes to' })).toContainText(/It goes out on .+ 09:00\. Until then it stands in the inbox under “Goes out later”/)
  await main(page).getByRole('navigation', { name: 'What the inbox shows' }).getByRole('link', { name: /^Goes out later \(\d+\)$/ }).click()
  await expect(page).toHaveURL(/\?later=yes$/)
  const entry = main(page).getByRole('link', { name: YES }).and(page.locator(`[href*="${id}"]`))
  await expect(entry).toBeVisible()
  await expect(main(page)).toContainText(/Goes out .+ 09:00 \(/)
  await looksRight(page)
  await german(page)
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  await entry.click()

  await expect(saidIn(main(page)).filter({ hasText: 'It goes out on' })).toContainText('Approved by Olivia Operator. Nothing leaves before this time.')
  await expect(button(page, YES)).toHaveCount(0)
  await looksRight(page)
  expect(await posts(bench, text)).toEqual([])
  await settled(page)
  await button(page, 'Another time').click()
  await german(page)
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  await when(page).selectOption('now')
  await button(page, 'Send it now').click()
  await expect.poll(() => posts(bench, text), { timeout: 20_000 }).toEqual([text])
})

test('until it goes out somebody who may decide stops it, with a reason, and nothing is written; whoever may not decide has no such button', async ({ page, context, browser, bench }) => {
  const text = 'A sale that nobody has agreed on'
  const { id, runId } = await asked(bench, context, page, text)
  await when(page).selectOption('tomorrow')
  await button(page, YES).click()
  await expect(main(page)).toContainText('Goes out later')

  const others = await browser.newContext()
  const other = await others.newPage()
  await bench.signInAs(others, 'Victor Auditor', { [AREA]: ['auditor'] })
  await see(bench, other, id)
  await expect(main(other)).toContainText('Until then the people who may decide it can stop it.')
  await expect(button(other, 'Do not send it')).toHaveCount(0)
  // a colleague who may decide has not said this yes, so only the stop is theirs
  await bench.signInAs(others, 'Otto Operator', { [AREA]: ['operator'] })
  await see(bench, other, id)
  await expect(button(other, 'Another time')).toHaveCount(0)
  await settled(other)
  await button(other, 'Do not send it').click()
  await main(other).getByRole('textbox', { name: 'Why not?' }).fill('There is no sale.')
  await button(other, 'Say no').click()
  await expect.poll(async () => (await decided(bench, page, id)).state).toBe('refused')
  await see(bench, page, id)
  await expect(saidIn(main(page)).first()).toContainText('Otto Operator')
  await expect.poll(async () => (await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/runs/${runId}`)).json()).state, { timeout: 20_000 }).toBe('failed')
  expect(await posts(bench, text)).toEqual([])
  await others.close()
})

test('its time comes and it goes out once; and when it would go out as somebody else by then, a person is asked anew and sees what is different', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  const later = async (text: string): Promise<string> => {
    const { id } = await asked(bench, context, page, text)
    await when(page).selectOption('tomorrow')
    await button(page, YES).click()
    await expect(main(page)).toContainText('Goes out later')
    return id
  }
  const first = await later('Open on Saturday too')
  await bench.tell('timeHasCome', { area: AREA, approval: first })
  await expect.poll(() => posts(bench, 'Open on Saturday too'), { timeout: 20_000 }).toEqual(['Open on Saturday too'])
  await see(bench, page, first)
  await expect(saidIn(main(page)).first()).toContainText('Olivia Operator')

  const second = await later('Open on Sunday too')
  await bench.tell('inSystem', { system: 'x', command: 'renamed', input: { as: 'fabrikam', name: 'Fabrikam Outlet' } })
  await bench.tell('timeHasCome', { area: AREA, approval: second })
  await expect.poll(async () => (await decided(bench, page, second)).replacedBy, { timeout: 20_000 }).not.toBeNull()
  await see(bench, page, second)
  await main(page).getByRole('link', { name: /The run asks|request that holds|new request/ }).click()
  await expect(main(page)).toContainText('Fabrikam Outlet')
  expect(await posts(bench, 'Open on Sunday too')).toEqual([])
  await looksRight(page)
  await bench.tell('inSystem', { system: 'x', command: 'renamed', input: { as: 'fabrikam', name: 'Fabrikam' } })
})

test('with the keyboard alone, on a phone in German, for a time of one\'s own', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, locale: 'de-DE' })
  const page = await context.newPage()
  const text = 'Neue Leuchten für das Büro, ab morgen zu sehen'
  const { id } = await asked(bench, context, page, text)
  const at = main(page).getByRole('combobox', { name: 'Wann' })
  await at.focus()
  await page.keyboard.press('End')
  await expect(at).toHaveValue('at')
  await page.keyboard.press('Tab')
  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  await main(page).getByLabel('Tag und Uhrzeit').fill(`${day}T07:30`)
  await looksRight(page)
  const yes = button(page, YES)
  await yes.focus()
  await page.keyboard.press('Enter')
  await expect(saidIn(main(page)).filter({ hasText: '07:30' })).toBeVisible()
  expect((await decided(bench, page, id)).goesAt).toMatch(new RegExp(`^${day}T`))
  await context.close()
})

test('a text of an agent that a person writes anew: the agent gets it with a no, and nothing else can be sent by mistake', async ({ page, context, bench }) => {
  const role = `lead-${Math.random().toString(36).slice(2, 10)}`
  const text = 'Our reading lamp is back. Only today!!!'
  const { id } = await bench.tell('ask', { area: 'finance', role, title: 'Write a post on X', actionId: 'tell', amount: null, limits: [], askedBy: 'system-check', because: null, asksFirst: ['public'], agent: 'news-of-the-shop', input: { text, answerTo: '' }, shows: { as: { name: 'Fabrikam', handle: '@fabrikam' }, parts: [{ to: null, title: null, text }] } })
  await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
  await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
  await settled(page)
  await expect(main(page)).toContainText('The agent “news-of-the-shop” asks.')
  await button(page, 'Change the text').click()
  const field = main(page).getByRole('textbox', { name: /text/i })
  await expect(field).toHaveValue(text)
  await button(page, 'Give the agent this text').click()
  await expect(field).toHaveAccessibleDescription(/This is the text that the agent wants to send already\./)
  await looksRight(page)
  await field.fill('Our reading lamp is back. 30 days to try it at home.')
  await german(page)
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  await button(page, 'Give the agent this text').click()
  await expect(saidIn(main(page)).filter({ hasText: 'the agent has your text' })).toBeVisible()
  const { state, decisions } = await (await page.request.get(`${bench.address}/api/v1/areas/finance/approvals/${id}`)).json()
  expect({ state, wanted: decisions[0].wanted, reason: decisions[0].reason }).toEqual({ state: 'refused', wanted: { text: 'Our reading lamp is back. 30 days to try it at home.', answerTo: '' }, reason: 'Please take my text.' })
})

test('a thousand posts that go out later: the list is there within a second, and the later ones page by page', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(40_000)
  const role = `lead-${Math.random().toString(36).slice(2, 10)}`
  const text = 'One of a thousand'
  const { id } = await bench.tell('ask', { area: 'finance', role, hours: 48, title: 'Write a post on X', actionId: 'tell', amount: null, limits: [], asksFirst: ['public'], waitsUntil: null, input: { text }, shows: { as: { name: 'Fabrikam', handle: '@fabrikam' }, parts: [{ to: null, title: null, text }] } })
  await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
  await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
  await settled(page)
  await when(page).selectOption('tomorrow')
  await button(page, YES).click()
  await expect(main(page)).toContainText('Goes out later')
  await bench.tell('manyApprovals', { like: id, count: 1_000 })
  const took: number[] = []
  for (let i = 0; i < 20; i += 1) {
    await page.goto(`${bench.address}/areas/finance/inbox?later=yes`)
    await expect(main(page).getByRole('listitem').filter({ has: page.locator('time') })).toHaveCount(50)
    took.push(await page.evaluate(() => performance.now()))
  }
  const p95 = took.sort((a, b) => a - b)[18]!
  console.log(`1,000 that go out later: p50 ${Math.round(took[9]!)} ms, p95 ${Math.round(p95)} ms`)
  expect(p95).toBeLessThan(1_000)
  const entries = main(page).getByRole('listitem').filter({ has: page.locator('time') })
  const links = (): Promise<string[]> => entries.getByRole('link').evaluateAll((all) => all.map((one) => one.getAttribute('href')!))
  const before = await links()
  await button(page, 'Later ones').click()
  await expect(entries.first().getByRole('link')).not.toHaveAttribute('href', before[0]!)
  const after = await links()
  expect(after.length).toBeGreaterThanOrEqual(50)
  expect(after.filter((one) => before.includes(one))).toEqual([])
})
