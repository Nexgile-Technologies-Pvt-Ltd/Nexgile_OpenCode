/** One package calls another one (FLW-5, #2066), in the Console with the real Runtime: the record of both, what they cost, and what a change of a release says to whom. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { settled } from './support/settled.ts'
import { read } from './support/talk.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

async function open(bench: Bench, context: BrowserContext, area: string, path: string, roles = ['operator']): Promise<Page> {
  await bench.signInAs(context, 'Olga Operator', { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}${path}`)
  return page
}
const offices = async (bench: Bench, area: string) => (await bench.tell('offices', { area })) as Record<'credit-check' | 'new-offer', string>
/** The run of an offer, when it is over or waits. */
async function offer(bench: Bench, page: Page, area: string, input: { enquiry: string; total?: string }, state = 'done'): Promise<any> {
  const id = (await bench.tell('offer', { area, ...input })) as string
  let run: any
  await expect.poll(async () => (run = await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs/${id}`)).json()).state, { timeout: 20_000 }).toBe(state)
  return run
}

test('the run that calls and the run that was called lead to each other, and each says whose it is', async ({ context, bench }) => {
  const area = 'bazaar'
  await offices(bench, area)
  const page = await open(bench, context, area, '')
  const { id, children } = await offer(bench, page, area, { enquiry: 'E-1' })
  await page.goto(`${bench.address}/areas/${area}/runs/${id}`)
  await expect(main(page).locator('[data-uses="credit-check"]')).toHaveText('Credit check 3.2.0')
  const started = main(page).getByRole('definition').filter({ hasText: 'Check the customer (Credit check)' }).getByRole('link', { name: 'C-1' })
  await expect(started).toHaveAttribute('href', new RegExp(`/runs/${children[0].id}$`))
  await expect(main(page).getByRole('link', { name: 'Knows how a customer pays (Credit check)' })).toHaveAttribute('href', new RegExp(`/runs/${children[1].id}$`))
  // the story leads there from the step, and from the question to the agent
  const inStory = main(page).getByRole('link', { name: 'Open the run in the other package' })
  await expect(inStory).toHaveCount(2)
  expect(await inStory.evaluateAll((all) => all.map((one) => one.getAttribute('href')!.split('/').at(-1)))).toEqual(children.map(({ id: child }: { id: string }) => child))
  await expectAccessible(page)

  await main(page).getByRole('link', { name: 'Agents and costs' }).click()
  const rows = main(page).getByRole('region', { name: 'Agents and costs' }).getByRole('rowheader')
  await expect(rows).toHaveText([
    /^Write an offer/, /^Asked by Write an offer: Check the customer · .*Credit check$/, /Knows how a customer pays · .*Credit check$/, /Reads the payments of a customer · .*Credit check$/,
    /Writes offers · /, /Knows how a customer pays · .*Credit check$/, /Reads the payments of a customer · .*Credit check$/,
  ])
  await expectAccessible(page)

  await started.click()
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('C-1')
  await expect(main(page).getByText('of An offer for an enquiry 1.0.0')).toBeVisible()
  await expect(main(page).locator('[data-uses]')).toHaveCount(0)
  await expect(main(page).getByText('“Write an offer” of the package “An offer for an enquiry” started “Check the customer”.')).toBeVisible()
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Another run' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${id}`))
})

test('a run waits for a person of the other team: the caller says so and shows them nothing else, and goes on with the answer', async ({ context, bench }) => {
  const area = 'countinghouse'
  await offices(bench, area)
  const page = await open(bench, context, area, '', ['operator', 'finance-lead'])
  const { id, children } = await offer(bench, page, area, { enquiry: 'E-7', total: '9000.00' }, 'waiting')
  await page.goto(`${bench.address}/areas/${area}/runs/${id}`)
  await expect(main(page).getByText('“Check the customer” is under way.')).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Open the run in the other package' })).toHaveAttribute('href', new RegExp(`/runs/${children[0].id}$`))
  await page.goto(`${bench.address}/areas/${area}/runs/${children[0].id}`)
  await expect(main(page).getByText('of An offer for an enquiry 1.0.0')).toBeVisible()
  await page.goto(`${bench.address}/areas/${area}/inbox`)
  await main(page).getByRole('link', { name: /May the customer buy on account\?/ }).click()
  await main(page).getByRole('radio', { name: 'Yes' }).check()
  const send = main(page).getByRole('button', { name: 'Send the answer' })
  await read(send)
  await send.click()
  await expect.poll(async () => ((await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs/${id}`)).json()) as { state: string }).state, { timeout: 20_000 }).toBe('done')
})

test('a release that breaks others is not activated, and one that others use is retired only when somebody says so once more', async ({ context, bench }) => {
  const area = 'guildhall'
  const ids = await offices(bench, area)
  const broken = (await bench.tell('otherRelease', { area, which: 'broken' })) as string
  const page = await open(bench, context, area, `/releases/${broken}`)
  await main(page).getByRole('button', { name: 'Activate 3.3.0' }).click()
  await dialog(page).getByRole('textbox').fill('A shorter answer')
  await dialog(page).getByRole('button', { name: 'Activate now' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Other packages use this one, and this release does not give them what they expect:')
  await expect(dialog(page).getByRole('alert')).toContainText('"onAccount" is needed')
  await expect(dialog(page).getByRole('checkbox')).toHaveCount(0)
  await expectAccessible(page)
  await page.keyboard.press('Escape')

  await page.goto(`${bench.address}/areas/${area}/releases/${ids['new-offer']}`)
  await expect(main(page).getByRole('region', { name: 'Release' })).toContainText('Usescredit-check 3.2.0')
  await page.goto(`${bench.address}/areas/${area}/releases/${ids['credit-check']}`)
  await expect(main(page).getByRole('region', { name: 'Release' })).toContainText('Used bynew-offer')
  await main(page).getByRole('button', { name: 'Retire it' }).click()
  await dialog(page).getByRole('textbox').fill('We stop')
  await dialog(page).getByRole('button', { name: 'Retire now' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Other packages use this release.')
  await expect(dialog(page).getByRole('alert')).toContainText('new-offer 1.0.0')
  await settled(page)
  await expectAccessible(page)
  // the same button again says no again, until somebody has ticked it
  await dialog(page).getByRole('button', { name: 'Retire now' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('new-offer 1.0.0')
  await dialog(page).getByRole('checkbox', { name: 'I have read this, and want it all the same' }).check()
  await dialog(page).getByRole('button', { name: 'Retire now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'credit-check 3.2.0 is retired.' }).first()).toBeAttached()

  // whoever uses it says now what is not here any more, and nothing keeps a release of it from being activated by somebody who knows that
  await page.goto(`${bench.address}/areas/${area}/releases/${ids['new-offer']}`)
  await expect(main(page).getByText('Packages that it uses are not here yet')).toBeVisible()
  await expect(main(page).getByText(/No release of “credit-check” is active in this area\./)).toBeVisible()
  await expectAccessible(page)
})

test('the cost page adds up by package: a call stands at the one that was called, and is said at the one that calls', async ({ context, bench }) => {
  const area = 'tollhouse'
  await offices(bench, area)
  const page = await open(bench, context, area, '', ['operator', 'administrator'])
  await offer(bench, page, area, { enquiry: 'E-1' })
  await page.goto(`${bench.address}/areas/${area}/cost`)
  await main(page).getByRole('radio', { name: 'Package', exact: true }).check()
  const row = (name: string) => main(page).getByRole('row').filter({ has: page.getByRole('rowheader').getByText(name, { exact: true }) })
  await expect(row('Credit check')).toContainText('Of this, for An offer for an enquiry (USD 0.03)')
  await expect(row('An offer for an enquiry')).toContainText('Beside this, in Credit check (USD 0.03)')
  await expect(row('All together')).toContainText('0.0375')
  await expect(main(page).getByText('When one package calls another one, the cost stands in the line of the one that was called, and once in the total.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await fits(page)
})

test('in German and on a phone nothing is cut off, and nothing says itself in English', async ({ browser, bench }) => {
  const area = 'almonry'
  const ids = await offices(bench, area)
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 } })
  const page = await open(bench, context, area, '', ['operator', 'administrator'])
  const { id, children } = await offer(bench, page, area, { enquiry: 'E-1' })
  for (const [path, words] of [[`/runs/${id}`, 'Andere Pakete'], [`/runs/${children[0].id}`, 'von An offer for an enquiry 1.0.0'], [`/releases/${ids['credit-check']}`, 'Wird benutzt von'], ['/cost?by=package', 'Paket']] as const) {
    await page.goto(`${bench.address}/areas/${area}${path}`)
    await expect(main(page).getByText(words, { exact: false }).first()).toBeVisible()
    await fits(page)
    await expectAccessible(page)
  }
  await context.close()
})
