/** What agents remember: a person looks for a customer, corrects an entry, deletes one and then everything (#1773). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'

const open = async (bench: Bench, context: BrowserContext, path = 'memory', roles = ['operator']): Promise<Page> => {
  await bench.signInAs(context, 'Olga', { finance: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/${path}`)
  return page
}
const customer = (): string => `C-${crypto.randomUUID().slice(0, 8)}`
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

test('an operator finds what an agent remembers about a customer, corrects one entry, deletes another and then all', async ({ context, bench }) => {
  const [who, other] = [customer(), customer()]
  const { run } = await bench.tell('remembered', { value: who, texts: ['Wants letters on paper.', 'Is deaf. Never call.'] })
  await bench.tell('remembered', { value: other, texts: ['Pays late.'] })
  await listen(context)
  const page = await open(bench, context)
  // whoever does not see the page hears that it was done
  const hears = (text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
  await expect(page.getByRole('heading', { name: 'Memory' })).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Memory' })).toBeVisible()
  await page.getByLabel('A word, or the number of a customer').fill(who)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('link', { name: `customer_id ${who}` })).toBeVisible()
  await expect(page.getByRole('link', { name: `customer_id ${other}` })).toHaveCount(0)
  await expect(page.getByRole('listitem').filter({ hasText: who })).toContainText('2 entries')
  await expectAccessible(page)
  await page.getByRole('link', { name: `customer_id ${who}` }).click()

  const first = page.getByRole('listitem').filter({ hasText: /Entry 1\.\d/ })
  await expect(first).toContainText('Wants letters on paper.')
  await expect(first.getByRole('link', { name: 'The run in which the agent wrote it' })).toHaveAttribute('href', new RegExp(`/runs/${run}$`))
  await expectAccessible(page)
  await first.getByRole('button', { name: 'Correct' }).click()
  const dialog = page.getByRole('dialog', { name: 'Correct entry 1.1' })
  await expectAccessible(page)
  await dialog.getByLabel('What the agent remembers').fill('Wants mail.')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Write a reason first.')
  await dialog.getByLabel('Why?').fill('She called.')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await hears('The entry is corrected.')
  await expect(first).toContainText('Entry 1.2')
  await expect(first).toContainText('Olga wrote on')
  await expect(first).toContainText('Reason: She called.')
  await first.getByText('What stood there before (1 version)').click()
  await expect(first).toContainText('Wants letters on paper.')
  await expectAccessible(page)

  const second = page.getByRole('listitem').filter({ hasText: /Entry 2\.\d/ })
  await second.getByRole('button', { name: 'Delete' }).click()
  const sure = page.getByRole('dialog', { name: 'Delete entry 2.1?' })
  await sure.getByLabel('Why?').fill('Not hers.')
  await sure.getByRole('button', { name: 'Delete it' }).click()
  await expect(second).toHaveCount(0)
  await hears('The entry is deleted.')
  await expect(page.getByRole('heading', { name: who })).toBeFocused()

  await page.getByRole('button', { name: 'Delete everything' }).click()
  const all = page.getByRole('dialog', { name: 'Delete everything in this memory?' })
  await all.getByLabel('Why?').fill('She asked for it.')
  await all.getByRole('button', { name: 'Delete everything' }).click()
  await expect(page.getByRole('heading', { name: 'Memory' })).toBeVisible()
  await hears('Everything in this memory is deleted.')
  await page.getByLabel('A word, or the number of a customer').fill(who)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main').getByText('Nothing that agents remember fits this search.')).toBeVisible()
})

test('somebody who was slower hears it and keeps their words, and a hidden number is not taken', async ({ context, bench }) => {
  const who = customer()
  const { id } = await bench.tell('remembered', { value: who, texts: ['Paper.'] })
  const page = await open(bench, context, `memory/${id}`)
  await page.getByRole('button', { name: 'Correct' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('What the agent remembers').fill('Pays from DE89 3704 0044 0532 0130 00.')
  await dialog.getByLabel('Why?').fill('x')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('The text holds a value that this area hides')
  // an agent replaces the entry while the dialog is open
  await bench.tell('remembered', { value: who, texts: ['By the agent.'], replaces: { number: 1, version: 1 } })
  await dialog.getByLabel('What the agent remembers').fill('By me.')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('This entry has changed in the meantime.')
  // the page knows the new text by now, and leaves the words of the person where they are
  const entry = page.getByRole('listitem').filter({ hasText: 'Entry 1.2' })
  await expect(entry).toContainText('By the agent.')
  await expect(dialog.getByLabel('What the agent remembers')).toHaveValue('By me.')
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await page.getByRole('button', { name: 'Correct' }).click()
  await expect(page.getByRole('dialog', { name: 'Correct entry 1.2' }).getByLabel('What the agent remembers')).toHaveValue('By the agent.')
})

test('nobody deletes a text that they have not read: an agent writes a new one while the dialog is open', async ({ context, bench }) => {
  const who = customer()
  const { id } = await bench.tell('remembered', { value: who, texts: ['Paper.'] })
  await context.clock.install()
  const page = await open(bench, context, `memory/${id}`)
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete entry 1.1?' })
  await dialog.getByLabel('Why?').fill('Paper is over.')
  await bench.tell('remembered', { value: who, texts: ['By the agent.'], replaces: { number: 1, version: 1 } })
  // the page asks again by itself every half minute
  await page.clock.fastForward(31_000)
  const entry = page.getByRole('listitem').filter({ hasText: 'Entry 1.2' })
  await expect(entry).toContainText('By the agent.')
  await dialog.getByRole('button', { name: 'Delete it' }).click()
  await expect(dialog.getByRole('alert')).toContainText('This entry has changed in the meantime.')
  await expect(entry).toBeVisible()
})

test('an auditor reads and has no buttons, a builder has no such page, and strange texts break nothing', async ({ context, bench, browser }) => {
  const who = `<img src=x onerror=alert(1)>${'W'.repeat(200)}`
  const { id } = await bench.tell('remembered', { value: who, texts: [`<script>alert(1)</script> \u0627\u0628\u062C ${'W'.repeat(1500)}`] })
  const page = await open(bench, context, `memory/${id}`, ['auditor'])
  page.on('dialog', () => expect('a script of the text').toBe('never run'))
  await expect(page.getByRole('heading', { name: '<img src=x onerror=alert(1)>' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Entry 1.1' })).toContainText('<script>alert(1)</script>')
  await expect(page.getByRole('button', { name: /Correct|Delete/ })).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await page.getByRole('link', { name: 'All memories' }).click()
  await fits(page)
  const builder = await browser.newContext()
  const theirs = await open(bench, builder, 'overview', ['builder'])
  await expect(theirs.getByRole('navigation').getByRole('link', { name: 'Agents' })).toBeVisible()
  await expect(theirs.getByRole('navigation').getByRole('link', { name: 'Memory' })).toHaveCount(0)
  await builder.close()
})
