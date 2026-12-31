/** "People and keys": an administrator makes the key of a program, sees it once, and takes it back (#1485). The keys are tried at the real Runtime. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const keys = (page: Page) => page.getByRole('region', { name: 'Access keys of programs' })
const row = (page: Page, name: string) => keys(page).getByRole('listitem').filter({ hasText: name })
const form = (page: Page) => page.getByRole('form', { name: 'Make an access key' })
const dayAfter = (days: number): string => {
  const at = new Date()
  at.setDate(at.getDate() + days)
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}
/** What the Runtime says to a program with this key. */
const asked = (page: Page, bench: Bench, key: string, path: string) => fetch(`${bench.address}/api/v1/${path}`, { headers: { authorization: `Bearer ${key}` } })

async function open(bench: Bench, context: BrowserContext, area: string, roles = ['administrator'], name = 'Dora of keys'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/access`)
  await expect(keys(page)).toBeVisible()
  return page
}
/** The key as it stands on the page, once. */
async function shownKey(page: Page, name: string): Promise<{ box: Locator; key: string }> {
  const box = page.getByRole('region', { name: `The key of “${name}”` })
  await expect(box.getByRole('heading')).toBeFocused()
  await expect(box).toContainText('The key is shown only this once. Nobody can read it here again.')
  return { box, key: (await box.locator('code').textContent())! }
}

test('while the disk of the Runtime is full, the page says so and keeps what was written, and the same press makes the key when there is room', async ({ context, bench }) => {
  const name = `Night run ${crypto.randomUUID().slice(0, 8)}`
  const page = await open(bench, context, 'marketing')
  await bench.tell('fullDisk', { key: name })
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  await form(page).getByLabel('What is the program called?').fill(name)
  await settled(page)
  await form(page).getByRole('radio', { name: 'Operator' }).check()
  await form(page).getByLabel('Last day').fill(dayAfter(30))
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await expect(form(page).getByRole('alert')).toContainText('The disk of the Runtime is full, so this could not be done. The people who run it have to make room. After that, do it once more.')
  // it answers, and everything can be read
  await expect(page.getByText('The Runtime has not answered since')).toHaveCount(0)
  await expect(form(page).getByLabel('What is the program called?')).toHaveValue(name)
  await expectAccessible(page)
  await bench.tell('fullDisk', { key: name, isRoom: true })
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await shownKey(page, name)
})

test('the key of a build server: what is missing is said at its field, the key is shown once, works, and is taken back', async ({ context, bench }) => {
  await allowClipboard(context)
  const page = await open(bench, context, 'marketing')
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  const name = form(page).getByLabel('What is the program called?')
  await expect(name).toBeFocused()
  await expectAccessible(page)
  await settled(page)

  await form(page).getByLabel('Last day').fill(dayAfter(-1))
  await page.keyboard.press('Enter')
  for (const text of ['Write a name in one line.', 'Choose what it may do.', 'Choose a day from today on, a year from now at the latest.']) await expect(form(page).getByText(text)).toBeVisible()
  await expect(name).toBeFocused()
  await expect(name).toHaveAccessibleDescription(/Write a name in one line\./)
  await expectAccessible(page)

  await name.fill('Build server <b>1</b>')
  await form(page).getByRole('radio', { name: 'Operator' }).check()
  await form(page).getByLabel('Last day').fill(dayAfter(30))
  await form(page).getByRole('button', { name: 'Make the key' }).dblclick()
  const { box, key } = await shownKey(page, 'Build server <b>1</b>')
  expect(key).toMatch(/^nxr_[\w-]{43}$/)
  await expect(form(page)).toHaveCount(0)
  await expectAccessible(page)
  await box.getByRole('button', { name: 'Copy the key' }).click()
  await expect(saidIn(box)).toHaveText('Copied.')
  expect(await pasted(page)).toBe(key)
  // two clicks made one key
  await expect(row(page, 'Build server')).toHaveCount(1)
  await expect(row(page, 'Build server')).toContainText('Not used yet.')
  await expect(row(page, 'Build server')).toContainText('Made by Dora of keys on')
  expect((await asked(page, bench, key, 'areas/marketing/releases')).status).toBe(200)

  await box.getByRole('button', { name: 'I have kept the key' }).click()
  await expect(keys(page).getByRole('button', { name: 'Make an access key' })).toBeFocused()
  const isAnywhere = () => page.evaluate((text) => document.documentElement.outerHTML.includes(text) || JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes(text) || location.href.includes(text), key)
  expect(await isAnywhere()).toBe(false)
  await page.reload()
  await expect(row(page, 'Build server')).toContainText('Last used on')
  expect(await isAnywhere()).toBe(false)

  const back = keys(page).getByRole('button', { name: 'Take back “Build server <b>1</b>”' })
  await back.click()
  await expect(row(page, 'Build server')).toContainText('The next request of this program is refused.')
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Go back' }).click()
  await expect(back).toBeFocused()
  expect((await asked(page, bench, key, 'areas/marketing/releases')).status).toBe(200)
  await back.click()
  await page.getByRole('button', { name: 'Take the key back' }).dblclick()
  await expect(saidIn(keys(page))).toHaveText('The key of “Build server <b>1</b>” does not work any more.')
  await expect(page.getByRole('heading', { name: 'Access keys of programs' })).toBeFocused()
  await expect(row(page, 'Build server')).toContainText('Revoked on')
  await expect(row(page, 'Build server').getByRole('button')).toHaveCount(0)
  expect((await asked(page, bench, key, 'areas/marketing/releases')).status).toBe(401)
})

test('the key of a CRM says about whom it writes and reads what agents remember, and can do nothing else', async ({ context, bench }) => {
  const page = await open(bench, context, 'annals')
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  const name = `CRM ${crypto.randomUUID().slice(0, 8)}`
  await form(page).getByLabel('What is the program called?').fill(name)
  await form(page).getByRole('radio', { name: 'Memory' }).check()
  await settled(page)
  const whom = form(page).getByRole('group', { name: 'About whom?' })
  for (const box of await whom.getByRole('checkbox').all()) await box.uncheck()
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await expect(whom.getByRole('checkbox').first()).toBeFocused()
  await expect(whom).toContainText('These are people who sign in here.')
  await expectAccessible(page)
  await whom.getByRole('checkbox', { name: 'Customers: May write' }).check()
  await whom.getByRole('checkbox', { name: 'Customers: May read' }).check()
  await expectAccessible(page)
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  const { key } = await shownKey(page, name)
  expect(key).toMatch(/^nxm_/)
  await expect(row(page, name)).toContainText(/writes: customers\s*reads: customers\s*people: no/)
  expect((await asked(page, bench, key, 'areas/annals/memory-entries')).status).toBe(200)
  for (const [path, status] of [['areas/annals/runs', 403], ['areas/annals/memory', 403], ['areas/folklore/memory-entries', 404]] as const) expect([path, (await asked(page, bench, key, path)).status]).toEqual([path, status])
})

test('the key of an action worker names its connection and its functions, those of the packages and others', async ({ context, bench }) => {
  await bench.tell('workerConnection', { area: 'pier' })
  const page = await open(bench, context, 'pier')
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  await form(page).getByLabel('What is the program called?').fill('Code of the shop')
  await form(page).getByRole('radio', { name: 'Action worker' }).check()
  await settled(page)
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await expect(form(page).getByText('Choose a connection.')).toBeVisible()
  await expect(form(page).getByLabel('For which connection?')).toBeFocused()
  await form(page).getByLabel('For which connection?').selectOption('shop')
  const functions = form(page).getByRole('group', { name: 'Which functions may it offer?' })
  await expect(functions.getByRole('checkbox')).toHaveCount(5)
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await expect(form(page).getByText('Name at least one function.')).toBeVisible()
  await expect(functions.getByRole('checkbox').first()).toBeFocused()
  await expect(functions.getByRole('checkbox', { name: /^computeTax/ })).toHaveAccessibleName('computeTax For “Compute the tax” (orders)')
  await expect(functions.getByRole('checkbox', { name: /^sendLetter/ })).toHaveAccessibleName('sendLetter Gets from the settings: post-key')
  await expectAccessible(page)
  await functions.getByRole('checkbox', { name: /^computeTax/ }).check()
  await functions.getByRole('checkbox', { name: /^getOrder/ }).check()
  await functions.getByRole('checkbox', { name: /^getOrder/ }).uncheck()
  await form(page).getByLabel('Other functions').fill('printLabel\n\ncomputeTax')

  // the connection goes away while the administrator writes: the Runtime says so, and it stands at the field
  await bench.tell('workerConnection', { area: 'pier', isGone: true })
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await expect(form(page).getByText('Choose a connection.')).toBeVisible()
  await expect(form(page).getByLabel('What is the program called?')).toHaveValue('Code of the shop')
  await bench.tell('workerConnection', { area: 'pier' })
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  const { key } = await shownKey(page, 'Code of the shop')
  await expect(row(page, 'Code of the shop')).toContainText('Connection shop: computeTax, printLabel')
  // it does the work of a worker, and reads nothing
  expect((await asked(page, bench, key, 'areas/pier/releases')).status).toBe(403)
  await page.getByRole('button', { name: 'Take back “Code of the shop”' }).click()
  await expect(row(page, 'Code of the shop')).toContainText('All workers with this key end, and what they have begun counts as lost.')
})

test('the key of an agent of another kit names the agent and its workflow, and opens the door', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'dock', sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, 'dock')
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  await form(page).getByLabel('What is the program called?').fill('Letters of the shop')
  // without a connection for workers, the page says what is missing
  await form(page).getByRole('radio', { name: 'Action worker' }).check()
  await expect(form(page)).toContainText('The settings of the Runtime name no connection of the kind “worker” for this area.')
  await form(page).getByRole('radio', { name: 'Agent of another kit' }).check()
  await settled(page)
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await expect(form(page).getByText('Choose the agent.')).toBeVisible()
  await form(page).getByLabel('Which agent?').selectOption({ label: 'Books refunds · Bookings' })
  await expect(form(page).getByLabel('For which workflow?')).toBeVisible()
  await expectAccessible(page)
  await form(page).getByLabel('For which workflow?').selectOption('mail')
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  const { key } = await shownKey(page, 'Letters of the shop')
  expect(key).toMatch(/^nxd_/)
  await expect(row(page, 'Letters of the shop')).toContainText('Agent refund-booker of the package bookings, for cases of mail')
  const tools = await fetch(`${bench.address}/api/v1/door/mcp`, {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  expect([tools.status, await tools.text()]).toEqual([200, expect.stringContaining('book-refund')])
})

test('the form names the tools of an agent that need a person, before the key is made (#1607)', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'dock' })
  await bench.tell('bookings', { area: 'dock', name: 'own-limits', title: 'Limits for each person', limit: '{ count_of: actions, max: 3, per: day, for: person }' })
  const page = await open(bench, context, 'dock')
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  await form(page).getByRole('radio', { name: 'Agent of another kit' }).check()
  const left = form(page).getByText('The agent does not get these of its tools: “Book a refund”.')
  await form(page).getByLabel('Which agent?').selectOption({ label: 'Books refunds · Limits for each person' })
  await expect(left).toBeVisible()
  await expectAccessible(page)
  // the same agent of the package without such a limit gets all of them
  await form(page).getByLabel('Which agent?').selectOption({ label: 'Books refunds · Bookings' })
  await expect(form(page).getByLabel('For which workflow?')).toBeVisible()
  await expect(left).toBeHidden()
})

test('nobody but an administrator gets the buttons, and an area without packages has no agent to choose', async ({ context, browser, bench }) => {
  const page = await open(bench, context, 'logistics')
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  await form(page).getByRole('radio', { name: 'Agent of another kit' }).check()
  await expect(form(page)).toContainText('No active package of this area has an agent that works in a workflow.')
  await form(page).getByLabel('What is the program called?').fill('Export')
  await form(page).getByRole('radio', { name: 'Auditor' }).check()
  await settled(page)
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await shownKey(page, 'Export')
  const others = await browser.newContext({ locale: 'en-GB' })
  const auditor = await open(bench, others, 'logistics', ['auditor', 'operator', 'builder', 'approver'], 'Rita of keys')
  await expect(row(auditor, 'Export')).toContainText('Valid until')
  await expect(keys(auditor).getByRole('button')).toHaveCount(0)
  await others.close()
})

test('without an answer nobody knows whether it was done, and the list says what holds', async ({ context, bench }) => {
  const page = await open(bench, context, 'personnel')
  await keys(page).getByRole('button', { name: 'Make an access key' }).click()
  await form(page).getByLabel('What is the program called?').fill('Lost one')
  await form(page).getByRole('radio', { name: 'Builder' }).check()
  await settled(page)
  // the Runtime makes the key, its answer gets lost, and nothing else comes through at first
  let isAway = false
  await page.route('**/access-keys{,\\?*}', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fetch()
      isAway = true
    }
    return isAway ? route.abort() : route.continue()
  })
  await form(page).getByRole('button', { name: 'Make the key' }).click()
  await expect(form(page).getByRole('alert')).toContainText('No answer came, so it is not known whether the key was made. If it stands in the list now, nobody has seen it')
  isAway = false
  await expect(form(page).getByRole('alert')).toContainText('The key was made, but the answer with it got lost, and nobody can see it any more.')
  await expect(row(page, 'Lost one')).toHaveCount(1)
  await page.unroute('**/access-keys{,\\?*}')

  await row(page, 'Lost one').getByRole('button').click()
  // a refusal is said, and the key goes on
  await page.route('**/access-keys/*', (route) => route.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'You may not do this here.' } } }))
  await row(page, 'Lost one').getByRole('button', { name: 'Take the key back' }).click()
  await expect(row(page, 'Lost one').getByRole('alert').filter({ hasText: 'Your role does not allow this.' })).toHaveCount(1)
  await expect(row(page, 'Lost one')).toContainText('Valid until')
  await expect(main(page).getByText('The key of “Lost one” does not work any more.')).toHaveCount(0)
  await page.unroute('**/access-keys/*')

  await page.route('**/access-keys/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue()
    await route.fetch()
    await route.abort()
  })
  await row(page, 'Lost one').getByRole('button', { name: 'Take the key back' }).click()
  // the list was asked at once, and knows it
  await expect(row(page, 'Lost one')).toContainText('Revoked on')
})

test('in German, on a phone, in the dark: nothing is wider than the page, and all of it can be read', async ({ browser, bench, browserName }) => {
  await bench.tell('bookings', { area: 'tower', sponsor: 'Paula Sponsor' })
  await bench.tell('workerConnection', { area: 'tower' })
  const context = await browser.newContext({ ...phone(browserName), viewport: { width: 320, height: 700 }, locale: 'de-DE', colorScheme: 'dark' })
  await bench.signInAs(context, 'Dora of keys', { tower: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/tower/access`)
  await page.getByRole('button', { name: 'Zugangsschlüssel erstellen' }).click()
  const name = `Kundendienst${'ersatzteilversorgung'.repeat(6)}`
  await page.getByLabel('Wie heißt das Programm?').fill(name)
  for (const [role, next] of [['Agent eines anderen Kits', 'Welcher Agent?'], ['Action Worker', 'Für welche Verbindung?']] as const) {
    await page.getByRole('radio', { name: role }).check()
    await expect(page.getByLabel(next)).toBeVisible()
    await fits(page)
  }
  await page.getByLabel('Für welche Verbindung?').selectOption('shop')
  await page.getByRole('checkbox').first().check()
  for (const target of await page.getByRole('form').locator('button, select, label:has(input[type=radio]), label:has(input[type=checkbox])').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await fits(page)
  await expectAccessible(page)
  await settled(page)
  await page.getByRole('button', { name: 'Schlüssel erstellen', exact: true }).click()
  await expect(main(page).getByText('Der Schlüssel wird nur dieses eine Mal gezeigt.')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
