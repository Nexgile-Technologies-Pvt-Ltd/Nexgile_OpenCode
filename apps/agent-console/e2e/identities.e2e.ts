/** "People and keys": an administrator says who answers for an agent and which systems it may use (#1490), against the real Runtime. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const part = (page: Page) => page.getByRole('region', { name: 'Who answers for agents, and what they may use' })
const row = (page: Page, title: string) => part(page).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) })
const form = (page: Page) => page.getByRole('form', { name: /^Who answers for / })
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const dayAfter = (days: number): string => {
  const at = new Date()
  at.setDate(at.getDate() + days)
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}
const ask = async (page: Page, bench: Bench, method: 'GET' | 'PUT' | 'DELETE', path: string, data?: object) =>
  page.request.fetch(`${bench.address}/api/v1/${path}`, { method, data, headers: { origin: new URL(bench.address).origin } })

async function open(bench: Bench, context: BrowserContext, area: string, roles = ['administrator'], name = 'Dora of access'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/access`)
  await expect(part(page)).toBeVisible()
  return page
}

test('from "Nobody answers for it" to an agent that may use its system: a person, a last day and an account', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'cliff', readers: 1, looks: true })
  const [paula] = [await bench.signInAs(await context.browser()!.newContext(), 'Paula Sponsor', { cliff: ['approver'] })]
  const page = await open(bench, context, 'cliff')
  await expectAccessible(page)
  // whatever an active release has and nobody has answered for stands here, workflows too
  await expect(row(page, 'Reader number 1')).toContainText('Nobody answers for it yet, so it may use no system.')
  await expect(row(page, 'Reader number 1')).toContainText('It needs these systems and may not use them: ledgerly.')
  await expect(part(page).getByText('Workflow of the package bookings').first()).toBeVisible()

  await page.goto(`${bench.address}/areas/cliff/agents/bookings/refund-booker`)
  await page.getByRole('main').getByRole('link', { name: 'Say who answers for it and what it may use' }).first().click()
  await expect(form(page)).toBeVisible()
  const [sponsor, until, account] = [form(page).getByLabel('Who answers for it?'), form(page).getByLabel('Last day'), form(page).getByLabel('ledgerly', { exact: true })]
  await expect(sponsor).toBeFocused()
  await expect(account).toHaveValue('ledgerly')
  await expectAccessible(page)
  await settled(page)

  // what is missing is said at its field
  await until.fill(dayAfter(-1))
  await account.selectOption('No access')
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(sponsor).toBeFocused()
  await expect(sponsor).toHaveAccessibleDescription(/Choose a person who has a role in this area\./)
  await expect(until).toHaveAccessibleDescription(/Choose a day from today on/)
  await expect(form(page).getByRole('group', { name: 'Which systems may it use?' })).toHaveAccessibleDescription(/Choose an account for at least one system\./)
  await expectAccessible(page)

  await sponsor.selectOption(paula.id)
  await until.fill(dayAfter(300))
  await account.selectOption('ledgerly-of-agents')
  await form(page).getByRole('button', { name: 'Save' }).dblclick()
  await expect(row(page, 'Books refunds')).toContainText('Paula Sponsor answers for it until')
  await expect(row(page, 'Books refunds')).toContainText('It may use: ledgerly with the account ledgerly-of-agents.')
  await expect(row(page, 'Books refunds')).toContainText('Set by Dora of access on')
  await expect(saidIn(row(page, 'Books refunds'))).toHaveText('This holds from its next call on.')
  await expect(row(page, 'Books refunds').getByRole('button', { name: 'Change who answers for “Books refunds”' })).toBeFocused()
  await expect(form(page)).toHaveCount(0)

  // and the Runtime knows it: the agent has nothing to complain about any more
  await page.goto(`${bench.address}/areas/cliff/agents/bookings/refund-booker`)
  await expect(page.getByRole('main')).toContainText('Paula Sponsor')
  await expect(page.getByRole('main').getByText('Nobody answers for it')).toHaveCount(0)
  const { identities } = await (await ask(page, bench, 'GET', 'areas/cliff/identities')).json()
  expect(identities).toMatchObject([{ id: 'refund-booker', until: dayAfter(300), sponsor: { id: paula.id }, connections: { ledgerly: 'ledgerly-of-agents' }, state: 'active' }])
})

test('two with one account are told so; the access is changed, and taken away after a question', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'cape', readers: 1, sponsor: 'Paul Sponsor' })
  const page = await open(bench, context, 'cape')
  await expect(row(page, 'Books refunds')).toContainText('It may use: ledgerly.')
  await row(page, 'Reader number 1').getByRole('button', { name: 'Give access to “Reader number 1”' }).click()
  await settled(page)
  await form(page).getByLabel('Who answers for it?').selectOption({ label: await form(page).locator('option', { hasText: 'Paul Sponsor' }).innerText() })
  await form(page).getByLabel('Last day').fill(dayAfter(5))
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(row(page, 'Reader number 1')).toContainText('It uses the account “ledgerly” together with Books refunds.')
  await expect(row(page, 'Books refunds')).toContainText('It uses the account “ledgerly” together with Reader number 1.')
  await expect(row(page, 'Reader number 1')).toContainText('The last day is near. After it, its runs wait.')
  await expectAccessible(page)

  await row(page, 'Reader number 1').getByRole('button', { name: /^Change/ }).click()
  await settled(page)
  await expect(form(page).getByLabel('Last day')).toHaveValue(dayAfter(5))
  await form(page).getByLabel('ledgerly', { exact: true }).selectOption('ledgerly-of-agents')
  await form(page).getByRole('button', { name: 'Save' }).click()
  await expect(part(page).getByText('It uses the account')).toHaveCount(0)

  await row(page, 'Reader number 1').getByRole('button', { name: 'Take away the access of “Reader number 1”' }).click()
  await expect(row(page, 'Reader number 1')).toContainText('From now on, each of its calls to a system is refused.')
  await expect(row(page, 'Reader number 1').getByRole('button', { name: 'Take the access away' })).toBeFocused()
  await row(page, 'Reader number 1').getByRole('button', { name: 'Go back' }).click()
  await expect(row(page, 'Reader number 1').getByRole('button', { name: /^Take away the access of/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await row(page, 'Reader number 1').getByRole('button', { name: 'Take the access away' }).dblclick()
  await expect(saidIn(part(page)).first()).toHaveText('“Reader number 1” may use no system any more.')
  await expect(part(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(row(page, 'Reader number 1')).toContainText('Nobody answers for it yet')
  await expect(row(page, 'Books refunds')).toContainText('Paul Sponsor answers for it until')
})

test('two administrators at the same agent: the second is told, sees what the first wrote, and decides', async ({ context, bench, browser }) => {
  await bench.tell('bookings', { area: 'bay', sponsor: 'Paul Sponsor' })
  const other = await browser.newContext()
  const [first, second] = [await open(bench, context, 'bay'), await open(bench, other, 'bay', ['administrator'], 'Emil of access')]
  for (const page of [first, second]) await row(page, 'Books refunds').getByRole('button', { name: /^Change/ }).click()
  await settled(second)
  await first.getByLabel('Last day').fill(dayAfter(100))
  await second.getByLabel('Last day').fill(dayAfter(200))
  await form(first).getByRole('button', { name: 'Save' }).click()
  await expect(form(first)).toHaveCount(0)
  await form(second).getByRole('button', { name: 'Save' }).click()
  await expect(form(second).getByRole('alert')).toContainText('Somebody else has changed this meanwhile.')
  await expect(row(second, 'Books refunds')).toContainText('Set by Dora of access on')
  await expect(form(second).getByLabel('Last day')).toHaveValue(dayAfter(200))
  const untilNow = async () => (await (await ask(second, bench, 'GET', 'areas/bay/identities')).json()).identities[0].until
  expect(await untilNow()).toBe(dayAfter(100))
  await expectAccessible(second)
  await form(second).getByRole('button', { name: 'Save' }).click()
  await expect(form(second)).toHaveCount(0)
  await expect(row(second, 'Books refunds')).toContainText('Set by Emil of access on')
  expect(await untilNow()).toBe(dayAfter(200))

  // the person who was chosen has lost the role in this moment: the form keeps everything and says it at the field
  const gone = await bench.signInAs(await browser.newContext(), 'Gerda Gone', { bay: ['approver'] })
  await second.reload()
  await row(second, 'Books refunds').getByRole('button', { name: /^Change/ }).click()
  await settled(second)
  await form(second).getByLabel('Who answers for it?').selectOption(gone.id)
  await form(second).getByLabel('Last day').fill(dayAfter(50))
  expect((await ask(second, bench, 'DELETE', `areas/bay/people/${gone.id}/roles/approver`)).status()).toBe(200)
  await form(second).getByRole('button', { name: 'Save' }).click()
  await expect(form(second).getByLabel('Who answers for it?')).toBeFocused()
  await expect(form(second).getByLabel('Who answers for it?')).toHaveAccessibleDescription(/Choose a person who has a role in this area\./)
  await expect(form(second).getByLabel('Last day')).toHaveValue(dayAfter(50))
  expect(await untilNow()).toBe(dayAfter(200))

  // no answer: nobody claims that it was done, and as soon as the page hears what holds, it says that it was not
  let isAway = true
  await second.route('**/identities{,/**}', (route) => (isAway || route.request().method() === 'PUT' ? route.abort() : route.continue()))
  await form(second).getByLabel('Who answers for it?').selectOption({ index: 1 })
  await form(second).getByRole('button', { name: 'Save' }).click()
  await expect(form(second).getByRole('alert')).toContainText('No answer came, so it is not known whether this was changed.')
  isAway = false
  await expect(form(second).getByRole('alert')).toContainText('No answer came, and it was not done.')
  await expect(form(second).getByLabel('Last day')).toHaveValue(dayAfter(50))
  expect(await untilNow()).toBe(dayAfter(200))
  await other.close()
})

test('an auditor reads it and changes nothing, and is told when the person has left', async ({ context, bench, browser }) => {
  await bench.tell('bookings', { area: 'dune', sponsor: 'Paul Leaves' })
  const boss = await browser.newContext()
  const admin = await open(bench, boss, 'dune', ['administrator'], 'Emil of access')
  const { identities: [identity] } = await (await ask(admin, bench, 'GET', 'areas/dune/identities')).json()
  expect((await ask(admin, bench, 'DELETE', `areas/dune/people/${identity.sponsor.id}/roles/approver`)).status()).toBe(200)

  const page = await open(bench, context, 'dune', ['auditor'], 'Rita of access')
  await expect(part(page).getByRole('button')).toHaveCount(0)
  // the address of a form opens nothing for whoever may not change it
  await page.goto(`${bench.address}/areas/dune/access?for=agent%2Fbookings%2Frefund-booker`)
  await expect(row(page, 'Books refunds')).toContainText('Paul Leaves')
  await expect(form(page)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/dune/agents/bookings/refund-booker`)
  await expect(page.getByRole('main').getByRole('link', { name: 'Say who answers for it and what it may use' })).toHaveCount(0)
  expect((await ask(page, bench, 'PUT', 'areas/dune/identities/agent/bookings/refund-booker', { sponsor: identity.sponsor.id, until: dayAfter(3), connections: {} })).status()).toBe(403)
  await boss.close()
})

test('in German, on a narrow screen, with the keyboard alone: also a person who is not in the list is found', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'dune', name: 'more', title: 'More' })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  await bench.signInAs(context, 'Dora of access', { dune: ['administrator'] })
  const far = await bench.signInAs(await browser.newContext(), 'Frieda Fern‮', { dune: ['approver'] })
  const page = await context.newPage()
  // as in an area with more people than one answer holds
  await page.route('**/areas/dune/people', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: { people: body.people.filter(({ id }: { id: string }) => id !== far.id), more: true } })
  })
  await page.goto(`${bench.address}/areas/dune/access?for=agent%2Fmore%2Frefund-booker`)
  const german = page.getByRole('form', { name: 'Wer verantwortet „Books refunds“?' })
  await expect(german.getByLabel('Wer trägt die Verantwortung?')).toBeFocused()
  await fits(page)
  await expectAccessible(page)
  await settled(page)
  await page.keyboard.press('Tab')
  await expect(german.getByLabel('Jemand, der nicht in der Liste steht')).toBeFocused()
  await page.keyboard.type('niemand-1490@acme.test')
  await page.keyboard.press('Enter')
  await expect(german).toContainText('Mit dieser Adresse hat sich hier noch niemand angemeldet.')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(`${far.id}@acme.test`)
  await page.keyboard.press('Enter')
  // signs that hide something are written out
  await expect(german.getByLabel('Wer trägt die Verantwortung?').locator('option:checked')).toContainText('Frieda Fern[U+202E]')
  await german.getByRole('button', { name: 'Speichern' }).focus()
  await page.keyboard.press('Enter')
  const kept = page.getByRole('listitem').filter({ hasText: 'Frieda Fern[U+202E] verantwortet ihn bis' })
  await expect(kept).toHaveCount(1)
  await expect(kept.getByRole('button', { name: 'Ändern: „Books refunds“' })).toBeFocused()
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
