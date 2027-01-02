/** "Who has said no to agents" (docs/agents/said-no.md): from the request of a person to the list, to the action of an agent that asks or is refused, and back. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const [WAY, REFUSED, LIST, SMALL] = ['protest', 'veto', 'abstention', 'demurral'] as const
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const place = (page: Page, name: string): Locator => main(page).getByRole('region', { name, exact: true })
const lines = (page: Page): Locator => main(page).locator('tr[data-no]')
const mark = (page: Page, at: number): Locator => main(page).getByLabel(`Entry ${at}`, { exact: true })
const kind = (page: Page, at: number): Locator => main(page).getByLabel(`Kind of entry ${at}`, { exact: true })
const radio = (page: Page, name: string): Locator => main(page).getByRole('radio', { name: new RegExp(`^${name}`) })
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true })
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/said-no-${name}.png`, fullPage: true })
}
const hears = (page: Page, text: string): Promise<void> => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text).join('|')).toContain(text)

async function send(bench: Bench, context: BrowserContext, area: string, of: string, data: object): Promise<any> {
  const answer = await context.request.post(`${bench.address}/api/v1/areas/${area}/${of}`, { headers: { origin: new URL(bench.address).origin }, data })
  if (!answer.ok()) throw new Error(`${of}: ${answer.status()} ${await answer.text()}`)
  return answer.status() === 204 ? null : answer.json()
}
const today = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
const repaired = async (bench: Bench, area: string, invoiceId: string): Promise<string> => ((await bench.tell('repair', { area, invoiceId })) as { runId: string }).runId
const open = async (bench: Bench, context: BrowserContext, area: string, path: string): Promise<Page> => {
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}

test('no program decides about me alone: from the request to the list, a person is asked before the next refund, and no longer after it was taken back', async ({ browser, bench }) => {
  test.slow()
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await bench.signInAs(context, 'Max Bauer', { [WAY]: ['operator', 'finance-lead'] })
  await send(bench, context, WAY, 'person-requests', { key: crypto.randomUUID(), what: 'no_automation', laws: ['gdpr'], came: today(), by: 'letter', name: 'Rosa Beispiel', contact: 'rosa@beispiel.test', texts: ['Rosa Beispiel', 'rosa@beispiel.test', 'INV-4711', 'INV-4713', 'INV-4715'] })

  // before: the agent books the refund by itself
  const first = await open(bench, context, WAY, `runs/${await repaired(bench, WAY, 'INV-4711')}`)
  await expect(main(first)).toContainText('Done')
  await first.close()

  const page = await open(bench, context, WAY, 'requests/1')
  const step = place(page, 'What agents keep to')
  await expect(step).toContainText('Nothing holds agents back for this person yet.')
  await settled(page)
  await picture(page, 'request')
  await step.getByRole('link', { name: 'Hold agents back' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Somebody has said no')
  // what the request says already is there: what is meant, and by what the person is known, without the name
  await expect(radio(page, 'No program decides about them alone')).toBeChecked()
  await expect(mark(page, 1)).toHaveValue('rosa@beispiel.test')
  await expect(kind(page, 2)).toHaveValue('number')
  await expect(mark(page, 2)).toHaveValue('INV-4711')
  await expect(mark(page, 4)).toHaveValue('INV-4715')
  await expect(mark(page, 5)).toHaveCount(0)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'form')
  await settled(page)
  await button(page, 'Add to the list').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('No decision by a program alone: Rosa Beispiel')
  await hears(page, 'It holds now, as no. 1.')
  await expect(step).toContainText('For this request it says:')
  await expect(step).toContainText('No program decides about them alone')
  await expect(step).toContainText('known by email address and number')
  await expect(main(page)).not.toContainText('Nothing holds agents back')
  await expectAccessible(page)

  // the next action about this person waits for a yes, and whoever is asked reads why. One about somebody else does not wait
  const held = await repaired(bench, WAY, 'INV-4713')
  const other = await open(bench, context, WAY, `runs/${await repaired(bench, WAY, 'INV-4712')}`)
  await expect(main(other)).toContainText('Done')
  await other.close()
  const inbox = await open(bench, context, WAY, 'inbox')
  await main(inbox).getByRole('link', { name: /refund/i }).first().click()
  await expect(main(inbox)).toContainText('Somebody whom this is about has said no to what agents do with them.')
  await expect(main(inbox)).toContainText('has said that no program decides about them alone (no. 1)')
  await settled(inbox)
  await picture(inbox, 'asked')
  await expectAccessible(inbox)
  await main(inbox).getByRole('button', { name: /^Book (the|a) refund/ }).click()
  await expect(main(inbox)).toContainText(/You said yes to/)
  const run = await open(bench, context, WAY, `runs/${held}`)
  await expect(main(run)).toContainText('Done', { timeout: 30_000 })
  await run.close()

  // the list: it says no name and no address, and whoever has one finds it
  await page.goto(`${bench.address}/areas/${WAY}/requests`)
  await main(page).getByRole('link', { name: 'Who has said no to agents' }).click()
  await expect(lines(page)).toHaveCount(1)
  await expect(main(page)).not.toContainText('rosa@beispiel.test')
  await lines(page).getByRole('button', { name: /^They took it back/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Did this person take it back?')
  await expect(dialog).toContainText('nobody can undo this')
  await expectAccessible(page)
  await picture(page, 'end')
  await dialog.getByRole('button', { name: 'Yes, they did' }).click()
  await expect(main(page)).toContainText('Nobody has said no.')
  await hears(page, 'It does not hold any more.')
  const after = await open(bench, context, WAY, `runs/${await repaired(bench, WAY, 'INV-4715')}`)
  await expect(main(after)).toContainText('Done')
  await context.close()
})

test('no agent does anything about me: the refund is refused, and the page of the run says why and by which entry', async ({ browser, bench }) => {
  test.slow()
  const context = await browser.newContext(ENGLISH)
  await bench.signInAs(context, 'Max Bauer', { [REFUSED]: ['operator'] })
  const page = await open(bench, context, REFUSED, 'requests/said-no/new')
  await radio(page, 'No agent does anything about them').check()
  await kind(page, 1).selectOption('number')
  await mark(page, 1).fill('INV-9001')
  await button(page, 'Add to the list').click()
  await expect(lines(page)).toHaveCount(1)
  await page.goto(`${bench.address}/areas/${REFUSED}/runs/${await repaired(bench, REFUSED, 'INV-9001')}`)
  await expect(main(page)).toContainText('This is about somebody who has said that no agent does anything about them. It stands in the list of the area under no. 1. Only a person may do it.')
  await settled(page)
  await picture(page, 'refused')
  await expectAccessible(page)
  await expect(main(page)).toContainText('“Book a refund” was refused, and nothing happened. Somebody whom it is about has said no to it.')
  await expect(main(page)).not.toContainText('policies')
  // and one of somebody else is booked
  await page.goto(`${bench.address}/areas/${REFUSED}/runs/${await repaired(bench, REFUSED, 'INV-9002')}`)
  await expect(main(page)).toContainText('Done')
  await context.close()
})

test('the form says what is missing and what cannot be found, the list finds only the whole of it, and who may only look reads it', async ({ browser, bench }) => {
  test.slow()
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await bench.signInAs(context, 'Max Bauer', { [LIST]: ['operator'] })
  const page = await open(bench, context, LIST, 'requests/said-no')
  await expect(main(page)).toContainText('Nobody has said no.')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Somebody has said no' }).click()
  const add = button(page, 'Add to the list')
  await settled(page)
  await add.click()
  await expect(main(page)).toContainText('Choose one of these.')
  await expect(main(page)).toContainText('Write an address or a number.')
  await expect(radio(page, 'No program decides about them alone')).toBeFocused()
  await radio(page, 'No agent writes to them').check()
  await expect(main(page)).not.toContainText('Choose one of these.')
  await add.click()
  await expect(mark(page, 1)).toBeFocused()

  // each mistake stands at its own line, also when empty lines are between them
  await mark(page, 1).fill('otto@weber.test')
  await button(page, 'One more').click()
  await expect(mark(page, 2)).toBeFocused()
  await button(page, 'One more').click()
  await kind(page, 3).selectOption('phone')
  for (const [is, says] of [['030 5550 1234', 'Write it with its country in front'], ['otto', 'This is no telephone number.']] as const) {
    await mark(page, 3).fill(is)
    await add.click()
    await expect(main(page)).toContainText(says)
    await expect(mark(page, 3)).toBeFocused()
    await expect(mark(page, 3)).toHaveAttribute('aria-invalid', 'true')
    await expect(mark(page, 2)).toHaveAttribute('aria-invalid', 'false')
  }
  await expectAccessible(page)
  await picture(page, 'wrong')
  await kind(page, 3).selectOption('number')
  await mark(page, 3).fill('12')
  await add.click()
  await expect(main(page)).toContainText('This is too short')
  await mark(page, 3).fill('KD-20417')
  await expect(main(page)).not.toContainText('This is too short')
  await button(page, 'Take away entry 2').click()
  await expect(mark(page, 2)).toHaveValue('KD-20417')
  await expect(mark(page, 2)).toBeFocused()

  // the answer gets lost on its way: the page says so, and a second press adds nothing twice
  let isLost = true
  await page.route('**/said-no', async (route) => {
    if (route.request().method() !== 'POST' || !isLost) return route.continue()
    isLost = false
    await route.fetch()
    await route.abort()
  })
  await add.click()
  await expect(main(page)).toContainText('Press again: it is added only once.')
  await expect(mark(page, 1)).toHaveValue('otto@weber.test')
  await add.click()
  await hears(page, 'This held already, as no. 1.')
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).toContainText('No agent writes to them')
  await expect(lines(page)).toContainText('Max Bauer')

  // one more with another meaning, so that there is something to choose from
  await send(bench, context, LIST, 'said-no', { what: 'decide', request: null, marks: [{ kind: 'email', is: 'eva@weber.test' }] })
  await page.reload()
  await expect(lines(page)).toHaveCount(2)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'list')
  const search = main(page).getByLabel('The whole address, telephone number or number of a customer')
  for (const [text, count] of [['OTTO@weber.test', 1], ['kd 20417', 1], ['weber.test', 0], ['otto', 0], ['nobody@weber.test', 0]] as const) {
    await search.fill(text)
    await main(page).getByRole('button', { name: 'Find' }).click()
    await expect(lines(page), text).toHaveCount(count)
    if (count === 0) await expect(main(page)).toContainText('Only the whole of it is found, not a part.')
  }
  await search.fill('')
  await main(page).getByLabel('What it is about').selectOption('decide')
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(lines(page)).toHaveCount(1)
  await expect(page).toHaveURL(/what=decide/)

  // taken back: it stands on the other side, without anything by which somebody could be found
  await page.goto(`${bench.address}/areas/${LIST}/requests/said-no`)
  await main(page).locator('tr[data-no="1"]').getByRole('button', { name: /^They took it back/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, they did' }).click()
  await expect(lines(page)).toHaveCount(1)
  await main(page).getByRole('radio', { name: 'Taken back (1)' }).or(main(page).getByText('Taken back (1)')).first().click()
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).not.toContainText('known by')
  await expect(main(page).getByLabel('The whole address, telephone number or number of a customer')).toHaveCount(0)
  await expectAccessible(page)
  await picture(page, 'over')
  await context.close()

  // who may only look reads the list and has no button. The address of the form says so too
  const looking = await browser.newContext(ENGLISH)
  await bench.signInAs(looking, 'Ada Auditor', { [LIST]: ['auditor'] })
  const read = await open(bench, looking, LIST, 'requests/said-no')
  await expect(lines(read)).toHaveCount(1)
  await expect(main(read).getByRole('button', { name: /^They took it back/ })).toHaveCount(0)
  await expect(main(read).getByRole('link', { name: 'Somebody has said no' })).toHaveCount(0)
  await read.goto(`${bench.address}/areas/${LIST}/requests/said-no/new`)
  await expect(button(read, 'Add to the list')).toHaveCount(0)
  await looking.close()
})

test('on a phone and in German everything fits', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE' })
  await bench.signInAs(context, 'Max Bauer', { [SMALL]: ['operator'] })
  await send(bench, context, SMALL, 'said-no', { what: 'use', request: null, marks: [{ kind: 'phone', is: '+49 30 5550 1234' }, { kind: 'email', is: 'eva@weber.test' }, { kind: 'number', is: 'KD-1' + '0'.repeat(30) }] })
  const page = await open(bench, context, SMALL, 'requests/said-no')
  await expect(lines(page)).toContainText('bekannt durch E-Mail-Adresse, Telefonnummer und Nummer')
  await settled(page)
  await fits(page)
  await expectAccessible(page)
  await picture(page, 'phone-list')
  await main(page).getByRole('link', { name: 'Jemand hat Nein gesagt' }).click()
  await button(page, 'Noch etwas').click()
  await main(page).getByLabel('Eintrag 2', { exact: true }).fill('x'.repeat(200))
  await settled(page)
  await fits(page)
  await expectAccessible(page)
  await picture(page, 'phone-form')
  await context.close()
})
