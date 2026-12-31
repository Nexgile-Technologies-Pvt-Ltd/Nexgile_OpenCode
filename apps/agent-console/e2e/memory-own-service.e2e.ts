/** A memory service of the company's own (REM-2): the page tries it as the command does, names what is wrong or missing before anything is connected, and tries it again. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
const now = (page: Page) => main(page).getByRole('region', { name: 'How it is now' })
const service = (page: Page) => main(page).getByRole('region', { name: 'Own service', exact: true })
const beside = (page: Page) => main(page).getByRole('region', { name: 'Own service of your company' })
const output = (page: Page) => page.getByRole('group', { name: 'What the check says' })
const dialog = (page: Page) => page.getByRole('dialog')
const settled = (page: Page) => page.waitForTimeout(750)
const REASON = 'The memory of the whole company is there.'

async function open(bench: Bench, context: BrowserContext, area: string, roles = ['administrator', 'operator']): Promise<Page> {
  await bench.signInAs(context, 'Adam', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/memory/where?service=own`)
  return page
}
const remembered = (bench: Bench, area: string, texts: string[]) => bench.tell('remembered', { area, field: 'customer_id', value: unique('C'), texts })
/** What the service does wrong from now on. */
const does = (bench: Bench, wrong: object = {}) => bench.tell('memoryCloud', { kind: 'own', wrong, fault: 'none' }) as Promise<{ address: string; key: string; texts: string[] }>
const there = async (bench: Bench, about: string): Promise<string[]> => ((await bench.tell('memoryCloud', { kind: 'own', about })).texts as string[]).toSorted()

async function fill(page: Page, { address, key }: { address: string; key: string }): Promise<void> {
  await settled(page)
  await service(page).getByRole('button', { name: 'Connect: Own service' }).click()
  await dialog(page).getByLabel('Address', { exact: true }).fill(address)
  await dialog(page).getByLabel('Key', { exact: true }).fill(key)
  await dialog(page).getByRole('checkbox', { name: /^I agree/ }).check()
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
}
const tryIt = (page: Page) => dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
const used = (page: Page) => expect(now(page).getByRole('listitem').nth(1)).toContainText('Used now', { timeout: 40_000 })

test.describe.configure({ mode: 'serial' })

test('one that mixes two people is refused with every mistake, the repaired one is connected, and tried again it shows what broke since', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['quoin', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`, `Pays late, ${mark}.`])
  await listen(context)
  const page = await open(bench, context, area)
  await expect(service(page)).toContainText('Not connected')
  await expect(service(page)).not.toContainText('Its own drawing of facts')
  await expect(beside(page)).toContainText('nexgile-agents check-memory https://memory.acme.example')
  await expectAccessible(page)

  await fill(page, await does(bench, { mixesOwners: true, takesAnyKey: true }))
  // nobody gives the address of another company here, and there is no page of a company where the key is found
  await expect(dialog(page).getByRole('link', { name: 'Where to find it' })).toHaveCount(0)
  await tryIt(page)
  await expect(dialog(page)).toContainText('The service does not do everything that a memory service has to do.')
  await expect(dialog(page)).toContainText('Nothing was connected, and nothing of this area has left.')
  await expect(output(page)).toContainText('two owners do not see each otherWRONG: "list" shows one owner an entry of another one')
  // the form is long: what went wrong is scrolled to, and not below the edge
  await expect(output(page).getByText(/^WRONG: "list" shows one owner/)).toBeInViewport()
  await expect(output(page)).toContainText('must be 401')
  await expectAccessible(page)
  expect(await there(bench, mark)).toEqual([])

  // the words stay, and whoever has repaired the service presses again
  await does(bench)
  await tryIt(page)
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  await hears(page, 'The service is connected. The entries are on their way.')
  await used(page)
  await expect(now(page)).toContainText(/What agents remember in this area goes to 127\.0\.0\.1:\d+, a service of your own company\./)
  expect(await there(bench, mark)).toEqual([`Pays late, ${mark}.`, `Wants mail, ${mark}.`])
  await expect(service(page)).toContainText('Tested, works')
  await expect(beside(page)).toContainText(/Tried on .*\. It does what it should\. Its slowest answer took [\d,]+ ms\./)
  await expect(output(page)).toContainText('write, find, read, change, delete, listok')
  await expect(output(page)).toContainText('forget an ownerok')
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  // somebody has broken it since: the page says what, and the memory goes on as it was
  await does(bench, { takesAnyKey: true })
  await settled(page)
  await beside(page).getByRole('button', { name: 'Try it again' }).click()
  await expect(beside(page)).toContainText('Something is wrong with it.', { timeout: 40_000 })
  await expect(output(page).getByText(/^WRONG: answers 200 to "read", must be 401$/)).toBeVisible()
  await expect(service(page)).toContainText('Tested, does not work')
  await expectAccessible(page)
  await expect(now(page).getByRole('listitem').nth(1)).toContainText('Used now')
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  await does(bench)
})

test('what it lacks is named before it is connected, somebody says that this is fine, and later it has the calls', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['corbel', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  await listen(context)
  const page = await open(bench, context, area)
  await fill(page, await does(bench, { without: ['list', 'forget'] }))
  await tryIt(page)
  await expect(dialog(page)).toContainText('The service does not have every call.')
  await expect(dialog(page)).toContainText('list: It asks for each entry by its id. It does not see what somebody else adds there, so it cannot delete that with a person either.')
  await expect(dialog(page)).toContainText('forget: It deletes the entries of a person one by one.')
  await expectAccessible(page)
  await dialog(page).getByRole('checkbox', { name: 'Connect it without them' }).check()
  await tryIt(page)
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  await used(page)
  await expect(service(page)).toContainText('The service does not have these calls.')
  await expect(output(page)).toContainText('missing. The Runtime deletes the entries of a person one by one.')
  expect(await there(bench, mark)).toEqual([`Wants mail, ${mark}.`])

  await does(bench)
  await settled(page)
  await beside(page).getByRole('button', { name: 'Try it again' }).click()
  await expect(beside(page).getByRole('button', { name: 'Go on with what it has now' })).toBeVisible({ timeout: 40_000 })
  await settled(page)
  await beside(page).getByRole('button', { name: 'Go on with what it has now' }).click()
  await expect(dialog(page)).toContainText('The service has every call now.')
  await expectAccessible(page)
  await dialog(page).getByLabel('Reason, for the record').fill('It was finished yesterday.')
  await dialog(page).getByRole('button', { name: 'Try it and go on' }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  await hears(page, 'The Runtime uses the calls that the service has now.')
  await expect(service(page)).not.toContainText('The service does not have these calls.')
  await expect(beside(page).getByRole('button', { name: 'Go on with what it has now' })).toHaveCount(0)

  // and back: nothing stays there
  await settled(page)
  await now(page).getByRole('button', { name: 'Bring it back' }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('We try another one.')
  await dialog(page).getByRole('button', { name: 'Bring it back' }).click()
  await expect(now(page)).toContainText(/127\.0\.0\.1:\d+ was left on .*, and has deleted everything of this area\./, { timeout: 60_000 })
  expect(await there(bench, mark)).toEqual([])
})

test('two people connect a service at the same moment: the second one is told, reads what happens now, and presses once more', async ({ context, bench, browser }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['soffit', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  await listen(context)
  const page = await open(bench, context, area)
  await fill(page, await does(bench))
  await expect(dialog(page)).not.toContainText('Agents go on with')
  // the other one is faster
  const other = await browser.newContext()
  await bench.signInAs(other, 'Olivia', { [area]: ['administrator', 'operator'] })
  const hers = await other.newPage()
  await hers.goto(`${bench.address}/areas/${area}/memory/where?service=supermemory`)
  const cloud = (await bench.tell('memoryCloud', { kind: 'supermemory', fault: 'none' })) as { address: string; key: string }
  await settled(hers)
  await main(hers).getByRole('button', { name: 'Connect: Supermemory' }).click()
  await dialog(hers).getByLabel('Address').fill(cloud.address)
  await dialog(hers).getByLabel('Key', { exact: true }).fill(cloud.key)
  await dialog(hers).getByRole('checkbox', { name: /^I agree/ }).check()
  await dialog(hers).getByLabel('Reason, for the record').fill('It was my idea first.')
  await dialog(hers).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(dialog(hers)).toHaveCount(0, { timeout: 40_000 })
  await used(hers)

  await settled(page)
  await tryIt(page)
  const told = dialog(page).getByText('Somebody else has changed in the meantime where the memory lies, so nothing was connected.')
  await expect(told).toBeInViewport()
  await expect(dialog(page)).toContainText('Agents go on with Supermemory until every entry is there. Then Supermemory deletes everything of this area.')
  await expect(dialog(page).getByLabel('Reason, for the record')).toHaveValue(REASON)
  await expectAccessible(page)
  expect(await there(bench, mark)).toEqual([])
  // and as long as the area is stopped, the page says why nothing moves
  const stops = `${bench.address}/api/v1/areas/${area}/stops`
  const headers = { origin: new URL(bench.address).origin }
  const { stop } = await (await context.request.post(stops, { headers, data: { covers: 'area', form: 'pause', reason: 'Somebody has asked for it.' } })).json()
  await settled(page)
  await tryIt(page)
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  const why = now(page).getByText('Somebody has stopped this area, so nothing goes there now. It goes on by itself when the stop is lifted.')
  await expect(why).toBeVisible()
  expect(await there(bench, mark)).toEqual([])
  expect((await context.request.delete(`${stops}/${stop.stopId}`, { headers, data: { reason: 'It goes on.' } })).status()).toBe(204)
  await expect.poll(() => there(bench, mark), { timeout: 40_000 }).toEqual([`Wants mail, ${mark}.`])
  await expect(why).toHaveCount(0, { timeout: 40_000 })
  await other.close()
})

test('an operator sees what came out and has no button, and in German everything but the words of the check is German', async ({ context, bench, browser }) => {
  test.setTimeout(120_000)
  const area = 'spandrel'
  await remembered(bench, area, ['Wants mail.'])
  const page = await open(bench, context, area)
  await fill(page, await does(bench))
  await tryIt(page)
  await used(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(main(page).getByRole('region', { name: 'Eigener Dienst Ihrer Firma' })).toContainText(/Ausprobiert am .*\. Er tut, was er soll\./)
  await expect(main(page).getByRole('group', { name: 'Was die Prüfung sagt' })).toHaveAttribute('lang', 'en')
  await expect(main(page).getByRole('navigation', { name: 'Wo Gedächtnis liegen kann' }).or(main(page).getByRole('navigation').first())).toContainText('Sieben Aufrufe über HTTP')
  await fits(page)
  await expectAccessible(page)
  const others = await browser.newContext()
  const olga = await open(bench, others, area, ['operator'])
  await expect(beside(olga)).toContainText('It does what it should.')
  await expect(beside(olga).getByRole('button')).toHaveCount(0)
  await expectAccessible(olga)
  await others.close()

  // whom an entry is about learns that it is with the company itself, and not with another one
  const email = `${unique('mia')}@acme.test`
  await bench.tell('remembered', { area, field: 'employee_email', value: email, texts: ['Prefers trains.'] })
  const at = await browser.newContext()
  await bench.signInAs(at, 'Mia', {}, { email })
  const mia = await at.newPage()
  await mia.goto(`${bench.address}/areas/${area}/memory/me`)
  await expect(main(mia)).toContainText('These entries are also kept in a memory service of your own company. When you delete one, it is deleted there too.')
  await expect(main(mia)).not.toContainText('another company')
  await mia.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(main(mia)).toContainText('Diese Einträge liegen auch in einem Gedächtnis-Dienst Ihrer eigenen Firma.')
  await expect(main(mia)).not.toContainText('Own service')
  await expectAccessible(mia)
  await at.close()
})
