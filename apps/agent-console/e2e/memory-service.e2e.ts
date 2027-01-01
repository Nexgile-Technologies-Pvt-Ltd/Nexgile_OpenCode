/** Where the memory of an area is kept (#2083): an administrator connects a memory service of another company, sees who said yes to that and why, and brings the memory back. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
const card = (page: Page, name = 'How it is now') => main(page).getByRole('region', { name })
/** What one service does, and the button that connects it. */
const service = (page: Page, name = 'Mem0') => main(page).getByRole('region', { name })
const connectButton = (page: Page) => service(page).getByRole('button', { name: 'Connect: Mem0' })
/** The page about it, with Mem0 open. */
const WHERE = 'memory/where?service=mem0'
const dialog = (page: Page) => page.getByRole('dialog')
/** The page takes no press within 0.7 s after it has changed, because that one was meant for what stood there before. */
const settled = (page: Page) => page.waitForTimeout(750)
const ADMINISTRATOR = ['administrator', 'operator']
const REASON = 'The group has a contract with them.'

async function open(bench: Bench, context: BrowserContext, area: string, { path = WHERE, roles = ADMINISTRATOR, name = 'Adam', ...more }: { path?: string; roles?: string[]; name?: string; email?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles }, more)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
const remembered = (bench: Bench, area: string, texts: string[], value = unique('C'), field = 'customer_id') => bench.tell('remembered', { area, field, value, texts }) as Promise<{ id: string }>
/** What the service shows of the texts with this in them. */
const outside = async (bench: Bench, about: string): Promise<string[]> => ((await bench.tell('memoryService', { about })).texts as string[]).toSorted()
async function fill(bench: Bench, page: Page, key = 'm0-first', reason = REASON): Promise<void> {
  const { address } = await bench.tell('memoryService', { fault: 'none' })
  await dialog(page).getByLabel('Address').fill(address)
  await dialog(page).getByLabel('Key', { exact: true }).fill(key)
  await dialog(page).getByRole('checkbox', { name: /^I agree that what agents remember/ }).check()
  await dialog(page).getByLabel('Reason, for the record').fill(reason)
}
async function connect(bench: Bench, page: Page): Promise<void> {
  await settled(page)
  await connectButton(page).click()
  await fill(bench, page)
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 })
  await expect(card(page)).toContainText('This database keeps a copy of everything.', { timeout: 30_000 })
}
async function bringBack(page: Page): Promise<void> {
  await settled(page)
  await card(page).getByRole('button', { name: 'Bring it back' }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('The contract has ended.')
  await dialog(page).getByRole('button', { name: 'Bring it back' }).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('an administrator connects a service with the keyboard alone, the card says who said yes and why as long as it is so, and the way back leaves nothing there', async ({ context, bench, browser }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['orangery', unique('mark')]
  const [number, email] = [unique('C'), `${unique('mia')}@acme.test`]
  await remembered(bench, area, [`Wants mail, ${mark}.`, `Pays late, ${mark}.`], number)
  await remembered(bench, area, [`Prefers trains, ${mark}.`], email, 'employee_email')
  await listen(context)
  const page = await open(bench, context, area)
  await page.setViewportSize({ width: 1440, height: 1100 })
  await expect(card(page).getByRole('listitem').first()).toHaveText(/^Database of this Runtime\s*Used now$/)
  await expect(card(page)).toContainText('With an outside service, texts leave your network. An administrator has to say yes to that.')
  await expectAccessible(page)
  // what it does and what the Runtime does in its place stands there before anybody says yes
  await expect(service(page).getByRole('row', { name: /Hold for a legal case/ })).toHaveText(/no.*we do it/)
  await expect(service(page)).toContainText('Not connected')

  await settled(page)
  await connectButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Then the 3 entries of this area go there')
  await expect(dialog(page)).toContainText('Nexgile has tried this with a made-up service, and not with a real account yet.')
  await expect(dialog(page).getByLabel('Address')).toBeFocused()
  await expect(dialog(page).getByLabel('Address')).toHaveValue('https://api.mem0.ai')
  await expectAccessible(page)
  // everything that is missing stands there at once, and the keyboard is at the first of it
  await page.keyboard.press('Enter')
  for (const missing of ['Type in the key.', 'Without this yes, nothing leaves your network.', 'Write a reason first.']) await expect(dialog(page)).toContainText(missing)
  await expect(dialog(page).getByLabel('Key', { exact: true })).toBeFocused()
  await expectAccessible(page)
  const { address } = await bench.tell('memoryService', { fault: 'none' })
  await page.keyboard.type('m0-nobody')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(dialog(page).getByLabel('Address')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(address)
  const agreed = dialog(page).getByRole('checkbox', { name: 'I agree that what agents remember in this area leaves our network and goes to Mem0' })
  for (let n = 0; n < 6 && !(await agreed.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await expect(agreed).toBeFocused()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await page.keyboard.type(REASON)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  // a key that the service does not take: it says so, everything that was written is still there, and nothing has left
  await expect(dialog(page)).toContainText('The service does not take this key', { timeout: 30_000 })
  await expect(dialog(page)).toContainText('Nothing was connected, and nothing of this area has left.')
  await expect(dialog(page).getByLabel('Reason, for the record')).toHaveValue(REASON)
  await expect(dialog(page).getByLabel('Address')).toHaveValue(address)
  expect(await outside(bench, mark)).toEqual([])
  await expectAccessible(page)
  await dialog(page).getByLabel('Key', { exact: true }).fill('m0-first')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 })
  await hears(page, 'The service is connected. The entries are on their way.')
  await expect(card(page).getByRole('heading')).toBeFocused()

  await expect(card(page)).toContainText('3 entries stand there. This database keeps a copy of everything.', { timeout: 30_000 })
  await expect(card(page).getByRole('listitem').nth(1)).toHaveText(/^Mem0\s*Used now$/)
  await expect(card(page).getByRole('listitem').first()).toHaveText('Database of this Runtime')
  await expect(card(page)).toContainText('What agents remember in this area leaves your network and goes to Mem0.')
  await expect(card(page)).toContainText(new RegExp(`Adam said yes on .*: “${REASON}”`))
  expect(await outside(bench, mark)).toEqual([`Pays late, ${mark}.`, `Prefers trains, ${mark}.`, `Wants mail, ${mark}.`])
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  // whoever may not change it sees the same and no button
  for (const roles of [['operator'], ['auditor']]) {
    const other = await browser.newContext()
    const seen = await open(bench, other, area, { roles, name: 'Olga' })
    await expect(card(seen)).toContainText(`“${REASON}”`)
    await expect(card(seen).getByRole('button')).toHaveCount(0)
    await expect(service(seen).getByRole('button')).toHaveCount(0)
    await other.close()
  }
  // and whom an entry is about learns where it is
  const mia = await browser.newContext()
  await bench.signInAs(mia, 'Mia', {}, { email })
  const mine = await mia.newPage()
  await mine.goto(`${bench.address}/areas/${area}/memory/me`)
  await expect(main(mine)).toContainText('These entries are also kept at Mem0, a memory service of another company. When you delete one, it is deleted there too.')
  await expectAccessible(mine)
  await mine.getByRole('button', { name: 'Delete', exact: true }).click()
  await dialog(mine).getByRole('button', { name: 'Delete it' }).click()
  await expect.poll(() => outside(bench, mark), { timeout: 20_000 }).toEqual([`Pays late, ${mark}.`, `Wants mail, ${mark}.`])
  await mia.close()

  // the change stands on the page of all settings, without the key
  await page.goto(`${bench.address}/areas/${area}/changes`)
  await expect(main(page)).toContainText('Memory service “mem0”')
  await expect(main(page)).not.toContainText('m0-first')
  await page.goto(`${bench.address}/areas/${area}/${WHERE}`)

  // another key of the same account, and one of another account
  await settled(page)
  await card(page).getByRole('button', { name: 'Another key' }).click()
  await dialog(page).getByLabel('Key', { exact: true }).fill('m0-other')
  await dialog(page).getByRole('button', { name: 'Try it and save' }).click()
  await expect(dialog(page)).toContainText('This key opens another account.', { timeout: 30_000 })
  await dialog(page).getByLabel('Key', { exact: true }).fill('m0-again')
  await dialog(page).getByRole('button', { name: 'Try it and save' }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 })
  await hears(page, 'The key is saved.')

  await bringBack(page)
  await hears(page, 'Agents read from the database of this Runtime again.')
  await expect(card(page).getByRole('listitem').first()).toHaveText(/^Database of this Runtime\s*Used now$/)
  await expect(card(page)).toContainText(/Mem0 was left on .*, and has deleted everything of this area\./, { timeout: 30_000 })
  await expect(connectButton(page)).toBeVisible()
  expect(await outside(bench, mark)).toEqual([])
  // the list of the memory says it in short, and leads there
  await page.getByRole('main').getByRole('link', { name: '← Memory' }).click()
  await expect(main(page)).toContainText(number)
  const short = card(page, 'Where memory is kept')
  await expect(short.getByRole('listitem').first()).toHaveText(/^Database of this Runtime\s*Used now$/)
  await expect(short.getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  await short.getByRole('link', { name: 'Where memories lie' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Where memories lie' })).toBeFocused()
})

test('what somebody changes or deletes there is said on the card, and an administrator writes it there again or deletes it here too', async ({ context, bench, browser }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['dovecote', unique('mark')]
  const text = (words: string): string => `${words}, ${mark}.`
  const { id } = await remembered(bench, area, [text('Wants mail'), text('Pays late'), text('Has a dog')])
  await listen(context)
  const page = await open(bench, context, area)
  await connect(bench, page)
  await bench.tell('memoryService', { change: { [text('Wants mail')]: 'Wants to be called at night.' }, take: [text('Has a dog')] })
  await bench.tell('lookAtMemoryService', { area })
  // the card asks every 30 seconds
  await expect(async () => {
    await page.reload()
    await expect(card(page)).toContainText('Somebody has changed or deleted 2 entries there.', { timeout: 2_000 })
  }).toPass({ timeout: 40_000 })
  await expectAccessible(page)
  await card(page).getByRole('link', { name: 'Look at them' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Changed in the memory service' })).toBeVisible()
  const row = (words: string) => main(page).getByRole('listitem').filter({ hasText: text(words) })
  await expect(row('Wants mail')).toContainText('Changed there')
  await expect(row('Has a dog')).toContainText('Deleted there')
  // what stands there now is nothing that an agent gets, so the page shows our text alone
  await expect(main(page)).not.toContainText('Wants to be called at night.')
  await expectAccessible(page)

  // an operator looks and decides nothing
  const other = await browser.newContext()
  const seen = await open(bench, other, area, { roles: ['operator'], name: 'Olga', path: 'memory/service' })
  await expect(main(seen).getByRole('listitem')).toHaveCount(2)
  await expect(main(seen).getByRole('button')).toHaveCount(0)
  await expect(main(seen).getByRole('checkbox')).toHaveCount(0)
  await expect(main(seen)).toContainText('Whoever is an administrator as well says here what holds.')
  // and finds it among what has to be repaired
  await seen.goto(`${bench.address}/areas/${area}/problems`)
  await expect(main(seen)).toContainText('Changed in the memory service')
  await other.close()
  // what stands there is nothing for somebody who is an administrator and no more, and the card says who goes on
  const alone = await browser.newContext()
  const theirs = await open(bench, alone, area, { roles: ['administrator'], name: 'Ada' })
  await expect(card(theirs)).toContainText('Whoever is an administrator as well says on their page what holds.')
  await expect(card(theirs).getByRole('link', { name: 'Look at them' })).toHaveCount(0)
  await alone.close()

  const write = main(page).getByRole('button', { name: 'Write them there again' })
  await expect(write).toHaveAttribute('aria-disabled', 'true')
  await row('Wants mail').getByRole('checkbox', { name: 'This one' }).check()
  await settled(page)
  await write.click()
  await expect(dialog(page)).toContainText('Write 1 entry there again?')
  await expectAccessible(page)
  await dialog(page).getByLabel('Reason, for the record').fill('Nobody agreed to that.')
  await dialog(page).getByRole('button', { name: 'Write them there again' }).click()
  await hears(page, '1 entry is written there again.')
  await expect(row('Wants mail')).toHaveCount(0)
  await expect.poll(() => outside(bench, mark), { timeout: 20_000 }).toEqual([text('Pays late'), text('Wants mail')])

  await main(page).getByRole('checkbox', { name: 'All on this page' }).check()
  await expect(main(page)).toContainText('1 entry is chosen.')
  await settled(page)
  await main(page).getByRole('button', { name: 'Delete them here too' }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('The customer asked for it there.')
  await dialog(page).getByRole('button', { name: 'Delete them here too' }).click()
  await hears(page, '1 entry is deleted here too.')
  await expect(main(page)).toContainText('Everything stands there as it stands here.')
  await page.goto(`${bench.address}/areas/${area}/memory/${id}`)
  await expect(main(page)).toContainText(text('Pays late'))
  await expect(main(page)).not.toContainText(text('Has a dog'))
})

test('a service that is away: the card says since when, agents go on, and an administrator can stop asking it to delete', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['refectory', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  const page = await open(bench, context, area)
  await connect(bench, page)
  await bench.tell('memoryService', { fault: { status: 503 } })
  try {
    await remembered(bench, area, [`Pays late, ${mark}.`])
    await expect(async () => {
      await page.reload()
      await expect(card(page)).toContainText(/Nothing goes to Mem0 since .* Agents go on with the database of this Runtime, and nothing is lost\./, { timeout: 2_000 })
    }).toPass({ timeout: 40_000 })
    await expectAccessible(page)
    // words alone find the entries, and the page says why
    await page.goto(`${bench.address}/areas/${area}/memory?search=${mark}`)
    await expect(main(page)).toContainText('Only words were compared. The memory service that finds entries by their meaning does not answer at the moment.')
    await expect(main(page).getByRole('row').filter({ hasText: `Pays late, ${mark}.` })).toBeVisible()
    // what is deleted here is gone here at once, and the card says that it is still there
    const [headers, memories] = [{ origin: new URL(bench.address).origin }, `${bench.address}/api/v1/areas/${area}/memory`]
    const [{ id }] = (await (await context.request.get(`${memories}?search=${mark}`)).json()).memories
    expect((await context.request.post(`${memories}/${id}/entries/1/delete`, { headers, data: { version: 1, reason: 'It is wrong.' } })).status()).toBe(204)
    await page.goto(`${bench.address}/areas/${area}/${WHERE}`)
    await expect(card(page)).toContainText('1 entry is still to be deleted there. The Runtime asks until it is gone.')

    await bringBack(page)
    await expect(card(page)).toContainText('2 entries are still to be deleted at Mem0.')
    await expect(card(page)).toContainText(/Mem0 does not answer since .*, so it has not deleted everything yet\./)
    await settled(page)
    await card(page).getByRole('button', { name: 'Stop asking' }).click({ timeout: 30_000 })
    await expect(dialog(page)).toContainText('Stop asking Mem0 to delete?')
    await expectAccessible(page)
    await dialog(page).getByLabel('Reason, for the record').fill('The company is gone.')
    await dialog(page).getByRole('button', { name: 'Stop asking' }).click()
    await expect(card(page)).toContainText(/Mem0 was left on .*\. 2 entries may still be there, and nobody asks for them any more\./)
    await expect(connectButton(page)).toBeVisible()
  } finally {
    await bench.tell('memoryService', { fault: 'none' })
  }
})

test('each answer five seconds late: the card and the form say that something goes on, nothing is sent twice, and a failure leaves the words', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const area = 'sacristy'
  await remembered(bench, area, ['Wants mail.'])
  await bench.signInAs(context, 'Adam', { [area]: ADMINISTRATOR })
  const page = await context.newPage()
  const [service, slow] = [`**/api/v1/areas/${area}/memory-service*`, 5_000]
  await page.route(service, async (route) => { await page.waitForTimeout(slow); await route.continue() })
  await page.goto(`${bench.address}/areas/${area}/${WHERE}`)
  await expect(main(page)).toContainText('Loading')
  await expect(connectButton(page)).toBeVisible({ timeout: 15_000 })
  await page.unroute(service)

  let sent = 0
  await page.route(`**/api/v1/areas/${area}/memory-service/mem0`, async (route) => {
    sent++
    if (sent === 1) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r-1"}}' })
    await page.waitForTimeout(slow)
    await route.continue()
  })
  await settled(page)
  await connectButton(page).click()
  await fill(bench, page)
  const go = dialog(page).getByRole('button', { name: 'Try it and connect' })
  await go.click()
  await expect(dialog(page)).toContainText('r-1')
  await expect(dialog(page).getByLabel('Key', { exact: true })).toHaveValue('m0-first')
  await go.click()
  await expect(dialog(page)).toContainText('Being sent…')
  await expect(go).toBeDisabled()
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 })
  await expect(card(page)).toContainText('1 entry stands there.', { timeout: 30_000 })
  expect(sent).toBe(2)

  // on a phone and in German nothing is cut, with strange words in the reason
  await bringBack(page)
  await expect(connectButton(page)).toBeVisible({ timeout: 30_000 })
  await settled(page)
  await connectButton(page).click()
  await fill(bench, page, 'm0-first', `<b>${'W'.repeat(300)}</b> ابج 🧾 退款`)
  for (const width of [1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await expectAccessible(page)
  await go.click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 })
  await expect(card(page)).toContainText('ابج 🧾 退款')
  await page.getByLabel('Language').selectOption({ label: 'Deutsch' })
  const german = card(page, 'Wie es jetzt ist')
  await expect(german).toContainText('verlässt Ihr Netz und geht an Mem0.')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await settled(page)
  await german.getByRole('button', { name: 'Zurückholen' }).click()
  await expect(dialog(page)).toContainText('Das Gedächtnis in diese Datenbank zurückholen?')
  await fits(page)
  const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main p, main h2, main button, main a, dialog p, dialog button')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden').map((el) => el.textContent))
  expect(cut).toEqual([])
  await expectAccessible(page)
})

test('where a second person has to agree nothing leaves before, and where pages change nothing the card says so', async ({ context, bench, browser }) => {
  await bench.asWritten('gatehouse')
  test.setTimeout(120_000)
  const [area, mark] = ['undercroft', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  const page = await open(bench, context, area)
  await settled(page)
  await connectButton(page).click()
  await fill(bench, page)
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(card(page)).toContainText('Adam wants to change this. Another administrator has to agree first.', { timeout: 30_000 })
  await expect(connectButton(page)).toHaveCount(0)
  await expect(card(page).getByRole('listitem').first()).toHaveText(/^Database of this Runtime\s*Used now$/)
  await expectAccessible(page)

  const other = await browser.newContext()
  const second = await open(bench, other, area, { name: 'Ada' })
  await card(second).getByRole('link', { name: 'Look at the change' }).click()
  await expect(main(second)).toContainText('Memory service “mem0”')
  await settled(second)
  await main(second).getByRole('button', { name: 'Agree' }).first().click()
  await dialog(second).getByRole('button', { name: 'Agree now' }).click()
  await expect(dialog(second)).toHaveCount(0)
  await second.goto(`${bench.address}/areas/${area}/${WHERE}`)
  // the key was not kept while it waited, so somebody gives it now
  await expect(card(second)).toContainText('Its key is missing.')
  expect(await outside(bench, mark)).toEqual([])
  await settled(second)
  await card(second).getByRole('button', { name: 'Give the key' }).click()
  await dialog(second).getByLabel('Key', { exact: true }).fill('m0-first')
  await dialog(second).getByRole('button', { name: 'Try it and save' }).click()
  await expect(card(second)).toContainText('1 entry stands there.', { timeout: 40_000 })
  await expect(card(second)).toContainText(/Adam proposed it and Ada agreed on/)
  await other.close()

  const closed = await open(bench, context, 'gatehouse')
  await expect(card(closed)).toContainText('Pages may not change settings in this area, so nothing can be set up here.')
  await expect(card(closed).getByRole('button')).toHaveCount(0)
  await expect(service(closed).getByRole('button')).toHaveCount(0)
})

test('with a thousand entries the page is there within a second, also while they are at a service', { tag: '@speed' }, async ({ context, bench }) => {
  test.setTimeout(240_000)
  const area = 'catacomb'
  await bench.tell('grown', { area, count: 1000 })
  const page = await open(bench, context, area)
  await connect(bench, page)
  await expect(card(page)).toContainText(/1,000 entries stand there|1000 entries stand there/, { timeout: 120_000 })
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    const at = Date.now()
    await page.goto(`${bench.address}/areas/${area}/memory`)
    await expect(main(page).getByRole('row').filter({ hasText: 'customer_id' }).first()).toBeVisible()
    await expect(card(page, 'Where memory is kept')).toContainText('entries stand there')
    times.push(Date.now() - at)
  }
  const p95 = times.toSorted((one, other) => one - other)[Math.ceil(times.length * 0.95) - 1]!
  console.log(`a page with 1,000 entries at a service: p95 ${p95} ms`)
  expect(p95).toBeLessThan(1_000)
})
