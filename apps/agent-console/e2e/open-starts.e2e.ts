/** People who are no operators start what a package opens to a role of theirs, and find their own runs and nobody else's (`open_to`, #1617). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const TRIGGERS = `- { id: desk, kind: manual, title: Order equipment, open_to: [role:employee] }
  - { id: office, kind: manual, title: For the office }
  - { id: from-shop, kind: api }`

/** Everything that the Runtime refuses to this page, so that no page asks for what its reader may not have. */
async function open(bench: Bench, context: BrowserContext, path: string, name: string, roles: string[], area = 'dairy'): Promise<{ page: Page; refused: string[]; id: string }> {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  const refused: string[] = []
  page.on('response', (response) => void (response.status() >= 400 && refused.push(`${response.status()} ${new URL(response.url()).pathname}`)))
  await page.goto(`${bench.address}/areas/${area}${path}`)
  return { page, refused, id }
}
const navigation = (page: Page) => page.getByRole('navigation', { name: 'Pages' }).getByRole('link')
async function start(page: Page, order: string): Promise<void> {
  await page.getByLabel('order').fill(order)
  await page.getByRole('button', { name: 'Start the run' }).click()
}

test('an employee starts a case with the keyboard, follows it, and finds it again', async ({ browser, bench }) => {
  await bench.asWritten('dairy')
  await bench.tell('starts', { area: 'dairy', triggers: TRIGGERS, runs: 2 })
  const [first, second] = [await browser.newContext(), await browser.newContext()]
  const { page, refused } = await open(bench, first, '', 'Emma', ['employee'])
  await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()
  await expect(navigation(page)).toHaveText(['Inbox', 'Runs', 'Starts', 'Changed tools', 'Changed sources', 'Approved documents'])

  // before the first run
  await navigation(page).filter({ hasText: 'Runs' }).click()
  await expect(page.getByRole('main')).toContainText('You see the runs that work in your name.')
  await expect(page.getByRole('main')).toContainText('No run works in your name yet.')
  await expectAccessible(page)

  await navigation(page).filter({ hasText: 'Starts' }).click()
  const starts = page.getByRole('main').getByRole('listitem')
  await expect(starts).toHaveCount(1)
  await expect(starts).toContainText('Order equipment')
  await expect(starts).not.toContainText('Whoever has the role')
  await expect(page.getByRole('main')).not.toContainText('For the office')
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Start “Order equipment”' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Start: Take back an order' })).toBeFocused()
  await expect(page.getByText('The run works in your name, and with your rights.')).toBeVisible()
  await expectAccessible(page)
  await settled(page)
  await page.getByLabel('order').focus()
  await page.keyboard.type('E-1')
  for (let field = 0; field < 3; field++) await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Start the run' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/areas\/dairy\/runs\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1, name: 'E-1' })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('This run works in your name.')
  await expect(page.getByRole('main')).toContainText('Done')
  await expectAccessible(page)
  for (const depth of ['Steps', 'Agents and costs', 'Everything']) {
    await page.getByRole('main').getByRole('link', { name: depth, exact: true }).click()
    await expect(page.getByRole('main').getByRole('link', { name: depth, exact: true })).toHaveAttribute('aria-current', 'page')
  }
  const hers = page.url().replace(/(\/runs\/[^/]+)\/.*$/, '$1')

  // a colleague with the same role
  const { page: other, refused: refusedOther } = await open(bench, second, '/starts/orders.returns.desk', 'Emil', ['employee'])
  await settled(other)
  await start(other, 'E-1')
  await expect(other.getByRole('alert')).toContainText('Nothing was started. This case was started before, and not in your name.')
  await expect(other.getByRole('alert').getByRole('link')).toHaveCount(0)
  await expectAccessible(other)
  await start(other, 'E-2')
  await expect(other).toHaveURL(/\/runs\//)
  await other.goto(`${bench.address}/areas/dairy/runs`)
  await expect(other.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await expect(other.getByRole('main').getByRole('listitem')).toContainText('E-2')
  expect(refusedOther).toEqual(['409 /agents/api/v1/areas/dairy/workflows/returns/runs'])
  await other.goto(hers)
  await expect(other.getByRole('main')).toContainText('This does not exist, or you may not see it.')
  await expect(other.getByRole('main')).not.toContainText('E-1')

  await page.goto(`${bench.address}/areas/dairy/runs`)
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await page.getByRole('searchbox').fill('E-2')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toContainText('No run fits.')
  await page.getByRole('searchbox').fill('e-1')
  await page.keyboard.press('Enter')
  await page.getByRole('main').getByRole('link', { name: 'E-1' }).click()
  await expect(page).toHaveURL(hers)
  // no page has asked for something that she may not have
  expect(refused).toEqual([])
  await first.close()
  await second.close()
})

test('whoever has no start open to them has no such pages, and an operator reads for whom a start is open', async ({ browser, bench }) => {
  await bench.asWritten('mill')
  await bench.tell('starts', { area: 'mill', triggers: TRIGGERS })
  const [first, second] = [await browser.newContext(), await browser.newContext()]
  const { page } = await open(bench, first, '', 'Lea', ['shop-lead'], 'mill')
  await expect(navigation(page)).toHaveText(['Inbox', 'Changed tools', 'Changed sources', 'Approved documents'])
  await page.goto(`${bench.address}/areas/mill/starts`)
  await expect(page.getByRole('main')).toContainText('No start of this area is open to you.')
  await page.goto(`${bench.address}/areas/mill/starts/orders.returns.desk`)
  await expect(page.getByRole('main')).toContainText('This does not exist, or you may not see it.')
  await page.goto(`${bench.address}/areas/mill/runs`)
  await expect(page.getByRole('main')).toContainText('No run works in your name yet.')

  const { page: operator } = await open(bench, second, '/starts', 'Olga', ['operator'], 'mill')
  const starts = operator.getByRole('main').getByRole('listitem')
  await expect(starts).toHaveCount(3)
  await expect(starts.nth(0)).toContainText('Whoever has the role “employee” may start it too.')
  await expect(starts.nth(2)).not.toContainText('Whoever has the role')
  await expect(operator.getByRole('link', { name: /^Start “/ })).toHaveCount(2)
  await expect(operator.getByRole('main')).not.toContainText('may not start it')
  await expectAccessible(operator)
  await operator.goto(`${bench.address}/areas/mill/runs`)
  await expect(operator.getByRole('main')).toContainText('There is no run in this area yet.')
  await expect(operator.getByRole('main')).not.toContainText('in your name')
  await operator.goto(`${bench.address}/areas/mill/starts/orders.returns.desk`)
  await expect(operator.getByText('The work begins as soon as the run is started.')).toBeVisible()
  await expect(operator.getByText('The run works in your name')).toHaveCount(0)
  await first.close()
  await second.close()
})

test('whoever sees a start that they may not use reads which roles it takes', async ({ context, bench }) => {
  await bench.asWritten('mill')
  await bench.tell('starts', { area: 'mill', triggers: TRIGGERS })
  const { page } = await open(bench, context, '/starts', 'Ada', ['administrator'], 'mill')
  const starts = page.getByRole('main').getByRole('listitem')
  await expect(starts).toHaveCount(3)
  await expect(starts.nth(0)).toContainText(/You see it here and may not start it\. That takes the role “Operator”, “Builder”,? or “employee”\./)
  await expect(starts.nth(0)).not.toContainText('may start it too')
  await expect(page.getByRole('link', { name: /^Start “/ })).toHaveCount(0)
  await expectAccessible(page)
})

test('the inbox leads to the run for whom it is theirs, and to nobody else who is asked about it', async ({ browser, bench }) => {
  await bench.asWritten('dairy', 'finance')
  await bench.tell('starts', { area: 'finance', triggers: TRIGGERS })
  const [first, second] = [await browser.newContext(), await browser.newContext()]
  const { page } = await open(bench, first, '/starts/orders.returns.desk', 'Emma', ['employee'], 'finance')
  await settled(page)
  await start(page, 'H-1')
  await expect(page).toHaveURL(/\/runs\//)
  await expect(page.getByRole('main')).toContainText('This run works in your name.')
  await expect(page.getByRole('main')).toContainText('What happened')
  await expect(page.getByRole('main').getByText('Done', { exact: true }).first()).toBeVisible()
  const run = page.url().split('/').at(-1)!
  const { id } = await bench.tell('question', { run, role: 'employee' })
  await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
  await page.getByRole('main').getByRole('link', { name: 'H-1' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}$`))
  const { page: other } = await open(bench, second, `/inbox/${id}`, 'Emil', ['employee'], 'finance')
  await expect(other.getByRole('main')).toContainText('H-1')
  await expect(other.getByRole('main').getByRole('link', { name: 'H-1' })).toHaveCount(0)
  await first.close()
  await second.close()
})

test('on a phone and in German', async ({ browser, bench }) => {
  await bench.asWritten('dairy')
  await bench.tell('starts', { area: 'dairy', triggers: TRIGGERS })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const { page } = await open(bench, context, '/starts', 'Emma', ['employee'])
  await expect(page.getByRole('heading', { name: 'Auslöser' })).toBeVisible()
  await fits(page)
  await page.getByRole('link', { name: 'Order equipment' }).click()
  await expect(page.getByText('Der Lauf arbeitet in Ihrem Namen und mit Ihren Rechten.')).toBeVisible()
  await settled(page)
  await page.getByLabel('order').fill('G-1')
  await page.getByRole('button', { name: 'Lauf starten' }).click()
  await expect(page).toHaveURL(/\/runs\//)
  await expect(page.getByRole('heading', { level: 1, name: 'G-1' })).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/dairy/runs`)
  await expect(page.getByRole('main')).toContainText('Sie sehen die Läufe, die in Ihrem Namen arbeiten.')
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
