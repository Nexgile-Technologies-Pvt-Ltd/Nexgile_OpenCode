/** What a model has found worth keeping in a case waits until somebody says Keep or Not (#2081). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'

const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
/** The page takes no press within 0.7 s after it has changed, because that one was meant for what stood there before. */
const settled = (page: Page) => page.waitForTimeout(750)
const waits = (page: Page, text: string) => main(page).getByRole('listitem', { name: text })
const press = async (page: Page, text: string, button: string) => waits(page, text).getByRole('button', { name: button, exact: true }).click()

async function open(bench: Bench, context: BrowserContext, { path = 'memory/waiting', roles = ['operator'] as string[], area = 'annals', name = 'Olga', ...more }: { path?: string; roles?: string[]; area?: string; name?: string; groups?: string[]; email?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, roles.length === 0 ? {} : { [area]: roles }, more)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
/** A memory about a customer with these entries, and what was found for it. */
async function found(bench: Bench, facts: ReadonlyArray<Record<string, unknown>>, { area = 'annals', value = unique('C'), texts = ['Pays late.'], ...more }: { area?: string; value?: string; texts?: string[]; field?: string; agent?: string; name?: string; kind?: string; place?: string } = {}) {
  const { id, run } = await bench.tell('remembered', { area, value, texts, ...more })
  const { ids } = await bench.tell('proposed', { area, memory: id, run, facts, ...more })
  return { memory: id as string, run: run as string, ids: ids as string[], value }
}
const fact = (text: string, more: Record<string, unknown> = {}) => ({ text, sentence: `So it stands in the letter: ${text}`, ...more })

test('what was found in cases stands on the first page of the memory, and an operator says Keep or Not with the keyboard alone', async ({ context, bench }) => {
  await listen(context)
  const page = await open(bench, context, { area: 'gleanings', path: 'memory' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(main(page).getByText('No agent of this area remembers anything.')).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'Proposed after a case' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Waits for a yes', exact: true }).click()
  await expect(main(page)).toContainText('Nothing waits for a yes. After a case, a model proposes something for the agents whose package says under memory what is worth keeping.')
  await expectAccessible(page)

  const { memory, run, value } = await found(bench, [fact('Pays with a card.'), fact('Has a dog.'), fact('Only write emails, never call.', { sentence: 'Please only write me emails.' }), fact('Moves to Bremen in May.', { overAt: '2031-05-01T00:00:00Z' })], { area: 'gleanings' })
  // a page asks again every 30 seconds, and at once when somebody opens it
  await page.goto(`${bench.address}/areas/gleanings/memory`)
  const card = main(page).getByRole('region', { name: 'Proposed after a case' })
  await expect(card).toContainText('4 wait')
  await expect(page.getByRole('link', { name: 'Waits for a yes (4)' })).toBeVisible()
  // the newest three, and the way to all of them
  await expect(card.getByRole('listitem')).toHaveCount(3)
  await expect(card.getByRole('listitem').first()).toContainText('Moves to Bremen in May.')
  await expect(waits(page, 'Only write emails, never call.')).toContainText(`customer_id ${value} · out of `)
  await expect(waits(page, 'Only write emails, never call.')).toContainText('Please only write me emails.')
  await expect(waits(page, 'Only write emails, never call.').getByRole('link')).toHaveAttribute('href', new RegExp(`/areas/gleanings/runs/${run}$`))
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await card.getByRole('link', { name: 'See all 4' }).click()

  await expect(main(page)).toContainText('4 things wait for a yes.')
  await expect(waits(page, 'Moves to Bremen in May.')).toContainText('The case says that it holds until 1 May 2031')
  await expect(waits(page, 'Has a dog.')).toContainText('Without an answer it is deleted on')
  await expect(waits(page, 'Has a dog.')).toContainText('Kind: How they want to be written to')
  await expectAccessible(page)
  await settled(page)
  // the whole way without a mouse: after each answer the keyboard is at the one that stands in its place
  await waits(page, 'Moves to Bremen in May.').getByRole('button', { name: 'Keep', exact: true }).focus()
  await page.keyboard.press('Enter')
  await hears(page, 'Kept. The agent reads it in later cases.')
  await expect(waits(page, 'Moves to Bremen in May.')).toHaveCount(0)
  await expect(waits(page, 'Only write emails, never call.')).toBeFocused()
  await settled(page)
  for (let n = 0; n < 2; n++) await page.keyboard.press('Tab')
  await expect(waits(page, 'Only write emails, never call.').getByRole('button', { name: 'Keep', exact: true })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(waits(page, 'Has a dog.')).toBeFocused()
  await settled(page)
  for (let n = 0; n < 3; n++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await hears(page, 'Not kept. The same sentence is not proposed again.')
  await expect(waits(page, 'Pays with a card.')).toBeFocused()
  await expect(page.getByRole('link', { name: 'Waits for a yes (1)' })).toBeVisible()
  await settled(page)
  await press(page, 'Pays with a card.', 'Not')
  await expect(main(page)).toContainText('Nothing waits for a yes.')
  await expect(page.getByRole('link', { name: 'Waits for a yes', exact: true })).toBeVisible()

  // what they said yes to is an entry like every other one, and says who it was
  await page.goto(`${bench.address}/areas/gleanings/memory/${memory}`)
  const kept = main(page).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 2 }) }).filter({ hasText: 'Only write emails, never call.' })
  await expect(kept).toContainText('Olga said yes to it.')
  await expect(main(page)).toContainText('Moves to Bremen in May.')
  await expect(main(page)).not.toContainText('Has a dog.')
  await expectAccessible(page)
})

test('one that speaks against an entry takes its place, stands beside it, or goes, and what others do meanwhile is said', async ({ context, bench, browser }) => {
  await listen(context)
  const texts = ['Wants letters on paper.', 'Is there until noon.', 'Has one cat.']
  const [first, second, third] = [unique('Wants mail'), unique('Is there from two on'), unique('Has two cats')]
  const { memory, value } = await found(bench, [fact(third, { against: { number: 3, version: 1 } }), fact(second, { against: { number: 2, version: 1 } }), fact(first, { against: { number: 1, version: 1 } })], { texts })
  const page = await open(bench, context)
  const entries = async (): Promise<string[]> => ((await (await page.request.get(`${bench.address}/api/v1/areas/annals/memory/${memory}`)).json()).entries as Array<{ number: number; versions: Array<{ version: number; text: string }> }>).map(({ number, versions }) => `${number}.${versions[0]!.version} ${versions[0]!.text}`).sort()
  await expect(waits(page, first)).toContainText('Entry 1.1 says something else now')
  await expect(waits(page, first)).toContainText('Wants letters on paper.')
  await expectAccessible(page)
  await settled(page)
  await press(page, first, 'Keep instead')
  await hears(page, 'Kept in the place of the other entry. The agent reads it in later cases.')
  await expect(waits(page, first)).toHaveCount(0)
  await settled(page)
  await press(page, second, 'Keep both')
  await expect(waits(page, second)).toHaveCount(0)
  expect(await entries()).toEqual([`1.2 ${first}`, '2.1 Is there until noon.', '3.1 Has one cat.', `4.1 ${second}`])

  // somebody corrects the entry while the page still shows the old one
  const others = await browser.newContext()
  try {
    const eve = await open(bench, others, { path: `memory/${memory}`, name: 'Eve' })
    const sends = (path: string, data: unknown, method = 'POST') => eve.request.fetch(`${bench.address}/api/v1/areas/annals/${path}`, { method, data, headers: { origin: new URL(bench.address).origin } })
    expect((await sends(`memory/${memory}/entries/3`, { version: 1, text: 'Has a cat named Tom.', reason: 'She said so.' }, 'PUT')).status()).toBe(204)
    await settled(page)
    await press(page, third, 'Keep instead')
    await expect(waits(page, third).getByRole('alert')).toContainText('The other entry has changed in the meantime. Read it again, and then decide.')
    await expect(waits(page, third)).toContainText('Entry 3.2 says something else now')
    await expect(waits(page, third)).toContainText('Has a cat named Tom.')
    await expect(waits(page, third).getByRole('button', { name: 'Keep instead' })).toBeFocused()
    await expectAccessible(page)
    // it is deleted: then there is nothing in whose place it could stand
    expect((await sends(`memory/${memory}/entries/3/delete`, { version: 2, reason: 'The cat is gone.' })).status()).toBe(204)
    await page.reload()
    await expect(waits(page, third)).toContainText('Entry 3, which said something else, is gone by now.')
    await expect(waits(page, third).getByRole('button')).toHaveText(['Keep', 'Not'])
    // and somebody else is faster
    const { proposals } = await (await eve.request.get(`${bench.address}/api/v1/areas/annals/memory-proposals`)).json()
    const { id } = proposals.find(({ text }: { text: string }) => text === third)
    expect((await sends(`memory-proposals/${id}`, { does: 'refuse' })).status()).toBe(200)
    await settled(page)
    await press(page, third, 'Keep')
    await expect(main(page).getByRole('alert').filter({ hasText: 'Somebody else has answered this in the meantime' })).toBeVisible()
    await expect(waits(page, third)).toHaveCount(0)
    expect(await entries()).toEqual([`1.2 ${first}`, '2.1 Is there until noon.', `4.1 ${second}`])
  } finally {
    await others.close()
  }
  expect(value).toMatch(/^C-/)
})

test('a slow answer, a failure, a lost line and a legal case: the page says it, and nothing happens twice', async ({ context, bench }) => {
  await listen(context)
  const [slow, lost, held] = [unique('Is slow'), unique('Is lost'), unique('Is held')]
  const { memory } = await found(bench, [fact(held), fact(lost), fact(slow)])
  const page = await open(bench, context)
  await expect(waits(page, slow)).toBeVisible()
  await settled(page)
  const one = '**/api/v1/areas/annals/memory-proposals/*'
  let sent = 0
  let go: (() => void) | undefined
  await page.route(one, async (route) => { sent++; await new Promise<void>((done) => (go = done)); await route.continue() })
  await press(page, slow, 'Keep')
  // twice, and another one while it works
  await expect(waits(page, slow).getByRole('button', { name: 'Keep', exact: true })).toBeDisabled()
  await expect(waits(page, lost).getByRole('button', { name: 'Not', exact: true })).toBeDisabled()
  await page.keyboard.press('Enter')
  go!()
  await expect(waits(page, slow)).toHaveCount(0)
  expect(sent).toBe(1)
  await page.unroute(one)

  await settled(page)
  await page.route(one, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r-1"}}' }))
  await press(page, lost, 'Keep')
  await expect(waits(page, lost).getByRole('alert')).not.toBeEmpty()
  await expect(waits(page, lost).getByRole('button', { name: 'Keep', exact: true })).toBeEnabled()
  await expectAccessible(page)
  await page.unroute(one)
  // the answer gets lost, and it was done
  await page.route(one, async (route) => { await route.fetch(); await route.abort() })
  await press(page, lost, 'Keep')
  await expect(waits(page, lost)).toHaveCount(0)
  await hears(page, 'It does not wait any more.')
  await page.unroute(one)
  // the question gets lost, and it was not done
  await page.route(one, (route) => route.abort())
  await settled(page)
  await press(page, held, 'Not')
  await expect(waits(page, held).getByRole('alert')).toContainText('No answer came, and it was not done. You can send it again.')
  await page.unroute(one)
  await page.request.post(`${bench.address}/api/v1/areas/annals/memory/${memory}/hold`, { data: { reason: 'A case at court.' }, headers: { origin: new URL(bench.address).origin } })
  await press(page, held, 'Not')
  await expect(waits(page, held).getByRole('alert')).toContainText('This has to stay for a legal case, so it cannot be deleted.')
  const { entries } = await (await page.request.get(`${bench.address}/api/v1/areas/annals/memory/${memory}`)).json()
  expect(entries.map(({ versions }: { versions: Array<{ text: string }> }) => versions[0]!.text).sort()).toEqual([lost, slow, 'Pays late.'].sort())
})

test('people see what was found about them, say Not, and learn that nobody reads it before; an auditor may only look', async ({ context, bench, browser }) => {
  await listen(context)
  const email = `${unique('mia')}@acme.test`
  const [first, second] = [unique('Works from home on Fridays'), unique('Needs a ramp')]
  await found(bench, [fact(second), fact(first)], { field: 'employee_email', value: email, texts: [] })
  const page = await open(bench, context, { path: 'memory/me', roles: [], name: 'Mia', email })
  const mine = main(page).getByRole('region', { name: 'Not yet kept: waits for a yes' })
  await expect(mine).toContainText('This was found about you in a case. No agent reads it yet.')
  await expect(waits(page, first).getByRole('button')).toHaveText(['Not'])
  // nobody without a role gets a way into the runs
  await expect(mine.getByRole('link')).toHaveCount(0)
  await expectAccessible(page)
  await settled(page)
  await press(page, first, 'Not')
  await hears(page, 'Not kept. The same sentence is not proposed again.')
  await expect(waits(page, second)).toBeFocused()

  const others = await browser.newContext()
  try {
    const aldo = await open(bench, others, { roles: ['auditor'], name: 'Aldo' })
    await expect(waits(aldo, second)).toBeVisible()
    await expect(waits(aldo, first)).toHaveCount(0)
    await expect(waits(aldo, second).getByRole('button')).toHaveCount(0)
    await expectAccessible(aldo)
  } finally {
    await others.close()
  }
  await settled(page)
  await press(page, second, 'Not')
  // that was the last thing about them, so the area is not there for them any more
  await expect(main(page)).toContainText('Nothing is kept about you any more.')
})

test('strange names and texts break nothing on a phone, times stand in the zone of the area, and a sentence in German is not cut', async ({ context, bench }) => {
  const value = `<img src=x onerror=alert(1)>${'W'.repeat(120)}-ä🧾\u0627\u0628\u062C`
  const text = `<script>alert(1)</script> \u0627\u0628\u062C ${'W'.repeat(440)}`
  await found(bench, [{ text, sentence: `<b>${'M'.repeat(500)}</b> \u202Egnp.exe`, against: { number: 1, version: 1 }, overAt: '2031-03-31T15:30:00Z', kind: 'K'.repeat(200) }], { value, place: `${'p'.repeat(180)}.pdf`, texts: ['V'.repeat(1500)] })
  const page = await open(bench, context)
  page.on('dialog', () => expect('a script of the text').toBe('never run'))
  const one = main(page).getByRole('listitem').filter({ hasText: '<script>alert(1)</script>' })
  await expect(one).toBeVisible()
  // half past three in the afternoon in Greenwich is the next day in Tokyo
  await expect(one).toContainText('The case says that it holds until 1 April 2031 at 00:30')
  for (const width of [1440, 1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  for (const button of await one.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(36)
  await page.getByLabel('Language').selectOption({ label: 'Deutsch' })
  await expect(one.getByRole('button', { name: 'Stattdessen behalten' })).toBeVisible()
  await expect(one).toContainText('Der Fall sagt, dass es bis')
  await fits(page)
  await expectAccessible(page)
  const cut = await main(page).evaluate((root) => [...root.querySelectorAll<HTMLElement>('p, li, h1, h2, button, a, summary')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden').map((el) => el.textContent))
  expect(cut).toEqual([])
})

test('with a thousand that wait the page is there within a second, and people look for one agent', async ({ context, bench }) => {
  test.setTimeout(120_000)
  for (let n = 0; n < 50; n++) await found(bench, Array.from({ length: 20 }, (_, at) => fact(`Fact ${n}.${at}`)), { area: 'hayloft', texts: [], agent: n === 0 ? 'trip-booker' : 'letter-reader', name: n === 0 ? 'travel' : 'refund' })
  const page = await open(bench, context, { area: 'hayloft' })
  const shown = main(page).getByRole('button', { name: 'Keep', exact: true })
  await expect(shown).toHaveCount(50)
  await expect(main(page)).toContainText('1,000 things wait for a yes.')
  for (const path of ['memory/waiting', 'memory']) {
    await page.goto(`${bench.address}/areas/hayloft/${path}`)
    await expect(shown.first()).toBeVisible()
    const times: number[] = []
    for (let n = 0; n < 20; n++) {
      const from = Date.now()
      await page.reload()
      await expect(shown.first()).toBeVisible()
      times.push(Date.now() - from)
    }
    times.sort((a, b) => a - b)
    console.log(`${path} with 1,000 that wait: half in ${times[9]} ms, 95 of 100 in ${times[18]} ms`)
    expect([path, times[18]! < 1_000]).toEqual([path, true])
  }
  await page.goto(`${bench.address}/areas/hayloft/memory/waiting`)
  await page.getByRole('button', { name: 'The next ones' }).click()
  await expect(page).toHaveURL(/after=/)
  await expect(shown).toHaveCount(50)
  await page.getByRole('button', { name: 'The newest ones' }).click()
  await expect(page).not.toHaveURL(/after=/)
  await page.getByLabel('Agent').selectOption('travel/trip-booker')
  await page.getByRole('button', { name: 'Find' }).click()
  await expect(page).toHaveURL(/agent=travel%2Ftrip-booker/)
  await expect(shown).toHaveCount(20)
  await expect(main(page)).toContainText('20 things wait for a yes.')
  await page.goto(`${bench.address}/areas/hayloft/memory/waiting?agent=refund%2Fnobody`)
  await expect(main(page)).toContainText('Nothing of this agent waits for a yes.')
})
