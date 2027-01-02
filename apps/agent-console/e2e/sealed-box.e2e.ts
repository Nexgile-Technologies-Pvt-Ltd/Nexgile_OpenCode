/** The own box on the page "Sealed box and computers" (SBX-1): what code of agents and steps can do there, and whether an area allows it. Which place takes it stands in outside-places.e2e.ts. */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { saidIn } from './support/said.ts'

const main = (page: Page) => page.getByRole('main')
const region = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const CAN = 'What code in the box can do'
const WALLS = 'How strong the walls are'
const NOW = 'Now'
const MAY = 'Agents may run code in this area'
const REASON = 'Reason, for the record'
/** The value beside a name, in a list of names with their values. */
const fact = (page: Page, name: string) => region(page, NOW).locator('div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) }).last().locator('dd')
const open = (page: Page, bench: Bench, area: string) => page.goto(`${bench.address}/areas/${area}/sealed-box`)

/** The boxes are the same for all areas: whatever a test does to them, the next one finds them at work. */
test.afterEach(({ bench }) => bench.tell('boxes'))

test('what code can do, how strong the walls are, and how busy the boxes are now', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Audrey Auditor', { cavern: ['auditor'] })
  await bench.tell('boxes', { programs: 12 })
  await bench.tell('brokenOff', { area: 'cavern', limits: ['time', 'memory', 'time'] })
  await page.goto(`${bench.address}/areas/cavern/overview`)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Sealed box' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sealed box and computers' })).toBeFocused()
  await expect(main(page).getByRole('heading', { level: 2, name: 'Own sealed box' })).toBeVisible()
  await expect(main(page)).toContainText('Works on this server')
  await expect(main(page)).toContainText('made for one call, thrown away after it.')

  const can = region(page, CAN)
  await expect(can).toContainText('None, unless a step names sites')
  await expect(can).toContainText('example.com, 1.1.1.1, 169.254.169.254, the database, 8.8.8.8 (DNS), the machine below')
  await expect(can).toContainText('Its own folder, 100 MB')
  await expect(can).toContainText('/var/run/docker.sock')
  await expect(can).toContainText('60 s, 512 MB, 1 processor')
  await expect(can).toContainText('more than 64 processes are broken off')
  await expect(can).toContainText('settings of the Runtime')
  await expect(can).toContainText('the user root, rights of the kernel')
  await expect(can).toContainText('A program of this Runtime tried all of this from the inside on')
  await expect(can).not.toContainText('Not refused')
  await expect(region(page, WALLS)).toContainText(/gVisor container.*Kubernetes, Docker.*In use/s)
  await expect(region(page, WALLS).getByText('In use')).toHaveCount(1)
  // what happens without a box stands below "Here", like the marks of the other ways, although the middle column has nothing to say
  const left = async (text: string | RegExp) => (await region(page, WALLS).getByText(text).boundingBox())!.x
  expect(Math.abs((await left(/^Then steps with code/)) - (await left('In use')))).toBeLessThanOrEqual(2)

  await expect(fact(page, 'Boxes at work')).toHaveText('10 of 10')
  await expect(fact(page, 'Wait')).toHaveText('2')
  await expect(fact(page, 'Start (95 of 100)')).toHaveText(/^0\.\d s$/)
  await expect(fact(page, 'Broken off today')).toHaveText('2: too long, 1: too much memory')

  // an auditor reads, and changes nothing
  await expect(region(page, MAY)).toContainText('Off: no code runs in this area.')
  await expect(main(page).getByRole('button')).toHaveCount(0)

  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
    await expectAccessible(page)
  }
})

test('an administrator allows code with a reason, with the keyboard alone, and forbids it again', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { grotto: ['administrator'] })
  await open(page, bench, 'grotto')
  const may = region(page, MAY)
  await expect(may).toContainText('Off: no code runs in this area.')
  await may.getByRole('button', { name: 'Allow code' }).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Allow code in this area?' })
  await expect(dialog).toContainText('Your name and the reason stand in the record of the area.')
  await expectAccessible(page)
  // no reason, no code
  await dialog.getByRole('button', { name: 'Allow it now' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByLabel(REASON).fill('Agents add up the <b>tables</b> of the month.')
  await dialog.getByRole('button', { name: 'Allow it now' }).press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(may).toContainText('On: code may run in this area.')
  await expect(may).toContainText(/Adam Admin allowed it on .*\. Reason: Agents add up the <b>tables<\/b> of the month\./)
  await expectAccessible(page)

  await may.getByRole('button', { name: 'Forbid code' }).click()
  const forbid = page.getByRole('dialog', { name: 'Forbid code in this area?' })
  await expect(forbid).toContainText('every program of this area is refused')
  await page.keyboard.press('Escape')
  await expect(may).toContainText('On: code may run in this area.')
  await may.getByRole('button', { name: 'Forbid code' }).click()
  await forbid.getByLabel(REASON).fill('The month is over.')
  await forbid.getByRole('button', { name: 'Forbid it now' }).click()
  await expect(may).toContainText(/Adam Admin forbade it on .*\. Reason: The month is over\./)
})

test('in two tabs: whoever comes second sees who was first', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Tess Twice', { canyon: ['administrator'] })
  const other = await context.newPage()
  for (const one of [page, other]) {
    await open(one, bench, 'canyon')
    await region(one, MAY).getByRole('button', { name: 'Allow code' }).click()
    await one.getByLabel(REASON).fill(one === page ? 'The first.' : 'The second.')
  }
  for (const one of [page, other]) {
    await one.getByRole('button', { name: 'Allow it now' }).click()
    await expect(region(one, MAY)).toContainText('Reason: The first.')
  }
})

test('a hole in the walls turns all code off, and the page says which one it is', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Otto Operator', { cavern: ['operator'] })
  await bench.tell('boxes', { hole: '/var/run/docker.sock' })
  await open(page, bench, 'cavern')
  // where code runs now, and in the part about the own box
  await expect(main(page).getByText('Does not work', { exact: true })).toHaveCount(2)
  await expect(saidIn(main(page))).toContainText('No code runs now.')
  await expect(saidIn(main(page))).toContainText('/var/run/docker.sock')
  await expect(region(page, CAN)).toContainText('Not refused: /var/run/docker.sock')
  await expect(region(page, WALLS)).toContainText('So it is now')
  await expect(region(page, WALLS).getByText('In use')).toHaveCount(0)
  await expectAccessible(page)
})

test('weaker walls say for whose code they are, and a service that is away is no error of the page', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Otto Operator', { cavern: ['operator'] })
  await bench.tell('boxes', { way: 'container' })
  await open(page, bench, 'cavern')
  await expect(region(page, WALLS)).toContainText(/Own container without rights.*In use.*Weaker: only for code of your own people/s)
  await bench.tell('boxes', { isAway: true })
  await page.reload()
  // where code runs now, and in the part about the own box. Where the step "computer" is on, its own one is made by the same service
  await expect(main(page).getByText('Does not answer', { exact: true })).toHaveCount(ALL_ON ? 3 : 2)
  await expect(saidIn(main(page))).toContainText('the service that makes the sealed boxes does not answer')
  await expect(region(page, CAN)).toHaveCount(0)
  await expect(region(page, NOW)).toHaveCount(0)
  // it can be allowed and forbidden all the same
  await expect(region(page, MAY)).toBeVisible()
  await expectAccessible(page)

  // one with another key answers, so the page names the key, and nobody looks for a mistake in the network
  await bench.tell('boxes', { hasOtherKey: true })
  await page.reload()
  await expect(saidIn(main(page))).toContainText('The service of the sealed boxes does not take the key of this Runtime.')
  await expect(saidIn(main(page))).not.toContainText('does not answer')
  await expect(main(page).getByText('Does not answer', { exact: true })).toHaveCount(0)
  await expect(region(page, NOW)).toHaveCount(0)
  await expectAccessible(page)
  await bench.tell('boxes', {})
  await page.reload()
  await expect(region(page, NOW)).toBeVisible()
})

test('it is there for nobody in an area without the part, and in German it is called so', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await bench.signInAs(context, 'Adam Admin', { finance: ['administrator'], cavern: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link').first()).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Sealed box' })).toHaveCount(0)
  expect((await page.request.get(`${bench.address}/api/v1/areas/finance/box`)).status()).toBe(404)
  await open(page, bench, 'cavern')
  await expect(region(page, MAY)).toBeVisible()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('heading', { level: 1, name: 'Abgeschlossene Box und Computer' })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
  await expectAccessible(page)
})
