/**
 * The first day of an area (#2215): nobody has made anything yet. Its first page says what an agent needs before it can work here, what of it is there, and who
 * does the rest; and it stops saying so as soon as a release is active.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

/** Nothing is installed in it, and the other tests leave it alone. */
const AREA = 'dayspring'
/** Its settings name no model. */
const NO_MODEL = 'siding'

const main = (page: Page) => page.getByRole('main')
const first = (page: Page) => main(page).getByRole('region', { name: 'What comes first' })
const step = (page: Page, id: 'operator' | 'model' | 'release') => first(page).locator(`[data-first-step="${id}"]`)

async function open(bench: Bench, context: BrowserContext, area: string, roles: string[], name = 'Fay of the first day'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/overview`)
  return page
}
type Steps = { hasOperator: boolean; hasModel: boolean; installed: number; hasStudio: boolean }
/** An area that is as far as this, with these parts beside its own. */
async function asFarAs(page: Page, area: string, firstSteps: Steps, parts: string[] = []): Promise<void> {
  await page.route(`**/api/v1/areas/${area}`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), firstSteps } })
  })
  await page.route('**/api/v1/me', async (route) => {
    const response = await route.fetch()
    const me = await response.json()
    await route.fulfill({ response, json: { ...me, areas: me.areas.map((one: { id: string; features?: string[] }) => (one.id === area ? { ...one, features: [...new Set([...(one.features ?? []), ...parts])] } : one)) } })
  })
}

test('from an area with nothing in it to the first release that works: the first page says each time what is missing and who does it', async ({ context, browser, bench }) => {
  const { id } = await bench.tell('person', { name: 'Otto of the first day', roles: {} })
  const page = await open(bench, context, AREA, ['administrator'])
  await expect(first(page)).toContainText('No agent works here yet. It needs these three things.')
  await expect(step(page, 'operator')).toContainText('Missing')
  await expect(step(page, 'model')).toContainText('Is there')
  await expect(step(page, 'model').getByRole('link')).toHaveCount(0)
  // whoever may not install one is not sent to a page on which they find no button
  await expect(step(page, 'release')).toContainText('An operator installs one on the page “Releases”.')
  await expect(step(page, 'release').getByRole('link')).toHaveCount(0)
  await expectAccessible(page)

  await step(page, 'operator').getByRole('link', { name: 'Give somebody the role' }).click()
  const find = main(page).getByRole('region', { name: 'Somebody without a role' })
  await find.getByLabel('Email address of the person').fill(`${id}@acme.test`)
  await find.getByRole('button', { name: 'Find' }).click()
  await find.getByRole('button', { name: 'Give a role to Otto of the first day' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Role').selectOption('Operator')
  await dialog.getByLabel('Why? It stands in the record').fill('Installs the first agent.')
  await dialog.getByRole('button', { name: 'Give the role' }).click()
  await expect(dialog).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${AREA}/overview`)
  await expect(step(page, 'operator')).toContainText('Somebody here has the role “Operator”.')
  await page.goto(`${bench.address}/areas/${AREA}/releases`)
  await expect(main(page)).toContainText('No release is active in this area yet. An operator installs one here and activates it.')

  const his = await browser.newContext()
  const operator = await open(bench, his, AREA, ['operator'], 'Olga of the first day')
  await expect(step(operator, 'release')).toContainText('None is installed here.')
  await step(operator, 'release').getByRole('link', { name: 'Install a release' }).click()
  await expect(main(operator)).toContainText('No release is active in this area yet. Install one below, and activate it.')
  const { base64 } = await bench.tell('bookingRelease', { area: AREA, asFile: true })
  const install = main(operator).getByRole('region', { name: 'Install a release from a file' })
  await install.getByLabel('A signed release, such as').setInputFiles({ name: 'bookings.release.tar.gz', mimeType: 'application/gzip', buffer: Buffer.from(base64 as string, 'base64') })
  await install.getByRole('button', { name: 'Install' }).click()
  await expect(install).toContainText('is installed')

  await operator.goto(`${bench.address}/areas/${AREA}/overview`)
  await expect(step(operator, 'release')).toContainText('1 package is installed here and not active.')
  await page.goto(`${bench.address}/areas/${AREA}/overview`)
  await expect(step(page, 'release')).toContainText('An operator activates one on the page “Releases”.')
  await expect(step(page, 'release').getByRole('link', { name: 'See what is installed' })).toBeVisible()

  await step(operator, 'release').getByRole('link', { name: 'Activate a release' }).click()
  await main(operator).getByRole('link', { name: /^bookings/ }).first().click()
  await main(operator).getByRole('button', { name: /^Activate/ }).click()
  await operator.getByRole('dialog').getByLabel('Why?').fill('The first one')
  await operator.getByRole('dialog').getByRole('button', { name: 'Activate now' }).click()
  await expect(operator.getByRole('dialog')).toHaveCount(0)
  for (const one of [operator, page]) {
    await one.goto(`${bench.address}/areas/${AREA}/overview`)
    await expect(main(one).getByRole('region', { name: 'What you may do here' })).toBeVisible()
    await expect(first(one)).toHaveCount(0)
  }
  await his.close()
})

for (const [role, says, links] of [
  ['builder', ['An administrator gives it.', 'Whoever looks after the Runtime writes it into the settings file.', 'An operator installs one on the page “Releases”.'], []],
  ['approver', ['An administrator gives it.', 'Whoever looks after the Runtime writes it into the settings file.', 'An operator installs one on the page “Releases”.'], []],
  ['auditor', ['An administrator gives it.', 'Whoever looks after the Runtime writes it into the settings file.', 'An operator installs one on the page “Releases”.'], []],
  ['administrator', ['Whoever looks after the Runtime writes it into the settings file.', 'An operator installs one on the page “Releases”.'], ['Give somebody the role']],
] as const)
  test(`nothing is there yet, not even a model: somebody who is ${role} reads who does each of it, and is led only to what they may do`, async ({ context, bench }) => {
    const page = await open(bench, context, NO_MODEL, [role], `Fay who is ${role}`)
    await asFarAs(page, NO_MODEL, { hasOperator: false, hasModel: false, installed: 0, hasStudio: false })
    await page.reload()
    for (const one of says) await expect(first(page)).toContainText(one)
    await expect(first(page).getByText('Missing')).toHaveCount(3)
    await expect(first(page).getByRole('link')).toHaveText([...links])
  })

test('where a page adds models, an administrator is led to it, and a builder reads that an administrator does it; a Runtime that is connected with Studio says so', async ({ context, browser, bench }) => {
  const [parts, far] = [['models', 'settings'], { hasOperator: true, hasModel: false, installed: 0, hasStudio: true }]
  const page = await open(bench, context, NO_MODEL, ['administrator', 'operator'], 'Fay who does both')
  await asFarAs(page, NO_MODEL, far, parts)
  await page.reload()
  await expect(step(page, 'model').getByRole('link', { name: 'Add a provider of models' })).toHaveAttribute('href', new RegExp(`/areas/${NO_MODEL}/models/add$`))
  await expect(step(page, 'release')).toContainText('It comes from Studio, with which this Runtime is connected, or as a signed file.')
  await expect(step(page, 'release').getByRole('link', { name: 'Install a release' })).toBeVisible()
  await expectAccessible(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }

  const other = await browser.newContext({ locale: 'de-DE' })
  const reads = await open(bench, other, NO_MODEL, ['builder'], 'Ben who builds')
  await asFarAs(reads, NO_MODEL, { ...far, installed: 2 }, parts)
  await reads.reload()
  const german = main(reads).getByRole('region', { name: 'Was zuerst kommt' })
  await expect(german).toContainText('Ein Administrator fügt auf der Seite „Modelle“ eines hinzu.')
  await expect(german).toContainText('2 Pakete sind hier installiert, und keines ist aktiv.')
  await expect(german).toContainText('Der Betrieb aktiviert eine auf der Seite „Versionen“.')
  await expect(german.getByRole('link')).toHaveText(['Ansehen, was installiert ist'])
  await other.close()
})
