/**
 * GRF-5: the way between two entries of the company map, and what stands alone, on the page of a development build that shows made-up entries (`/dev/map`). Which way is taken:
 * `packages/agent-ontology/src/graph/__tests__/way.test.ts`. With the real service and its rights: `company-map-together.e2e.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { englishLeft, said } from './support/languages.ts'
import { stack } from './support/stack.ts'
import { steady } from './support/waits.ts'

test.beforeAll(async ({ request }) => {
  const client = await request.get(`${stack.web}/@vite/client`)
  test.skip(!/javascript/.test(client.headers()['content-type'] ?? ''), 'The page with made-up entries is only in a development build')
})

const open = async (page: Page, query: string): Promise<void> => {
  await page.goto(`/dev/map?${query}`)
  await expect(page.locator('[data-map-view]')).toBeVisible({ timeout: 20_000 })
}
const address = (page: Page): URLSearchParams => new URL(page.url()).searchParams
const way = (page: Page): Locator => page.locator('[data-map-way]')
const steps = (page: Page): Locator => page.locator('[data-way-steps] > li')
const entry = (page: Page): Locator => page.locator('[data-map-entry]')
const box = (page: Page, key: string): Locator => page.locator(`[data-stop="${key}"]`)
const asks = (page: Page): Locator => page.locator('[data-map-picking="way"]')
const find = (page: Page): Locator => page.getByRole('combobox', { name: 'Find an entry' })
const focused = (page: Page): Promise<string | undefined> => page.evaluate(() => { const at = document.activeElement as HTMLElement | null; return at?.dataset.stop ?? at?.textContent?.trim() })
const rests = (page: Page): Promise<unknown> => steady(() => page.locator('[data-stop]').first().evaluate((one) => one.parentElement?.style.transform), 200, { what: 'the picture' })
const onWay = (page: Page): Promise<string[]> => page.locator('[data-stop][aria-label*="on the way"]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.stop!).sort())

test('in a large map somebody goes from finance to an invoice and finds the way to a claim', async ({ page }) => {
  await open(page, 'sample=20000')
  await page.locator('[data-map-show] [data-area="Finance"]').click()
  await find(page).fill('Invoice 12')
  await find(page).press('Enter')
  await expect(entry(page).getByRole('heading', { level: 2 })).toHaveText('Invoice 12')
  const from = address(page).get('entry')!

  await page.getByRole('button', { name: 'Find the way from here' }).click()
  await expect(asks(page)).toContainText('Now press the box to which you look for the way from “Invoice 12”.')
  await find(page).fill('Claim 9')
  await page.locator('[data-map-found] [role="option"]', { hasText: /^Claim 9(?!\d)/ }).click()
  await expect(asks(page)).toHaveCount(0)
  await expect(way(page).getByRole('heading', { level: 2 })).toHaveText('From “Invoice 12” to “Claim 9”')
  expect([address(page).get('from'), address(page).get('entry')]).toEqual([from, null])

  // only Finance is shown, and the way goes through other areas too: it says so, and shows it
  await expect(page.locator('[data-way-hidden]')).toBeVisible()
  const words = await steps(page).allTextContents()
  expect(words.length).toBeGreaterThan(1)
  await page.locator('[data-way-hidden]').getByRole('button', { name: 'Show it' }).click()
  await expect(page.locator('[data-way-hidden]')).toHaveCount(0)
  expect(address(page).get('area')).toBeNull()
  // there is no longer one, and it begins and ends where it has to
  const shown = await steps(page).allTextContents()
  expect(shown.length).toBeLessThanOrEqual(words.length)
  expect(shown[0]).toContain('Invoice 12')
  expect(shown.at(-1)).toContain('Claim 9')
  await expect(way(page)).toContainText(`Way, ${shown.length} steps`)
  await expectNoSeriousViolations(page)

  // each step leads to what it names, the way stays, and Back goes back to it
  await steps(page).last().getByRole('link', { name: 'Claim 9', exact: true }).click()
  await expect(entry(page).getByRole('heading', { level: 2 })).toHaveText('Claim 9')
  await expect(way(page)).toBeVisible()
  await rests(page)
  await expect(box(page, address(page).get('entry')!)).toBeVisible()
  await page.goBack()
  await expect(entry(page)).toHaveCount(0)
  await expect(way(page)).toBeVisible()

  // whoever gets the link sees the same
  await page.reload()
  await expect(steps(page)).toHaveText(shown, { timeout: 20_000 })
})

test('with the keyboard alone: ask, press a line first, press the box, follow a step, and Escape closes what was opened last', async ({ page }) => {
  await open(page, 'sample=example')
  await find(page).focus()
  await page.keyboard.type('Invoice')
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).toBe('Invoice')
  await page.getByRole('button', { name: 'Find the way from here' }).focus()
  await page.keyboard.press('Enter')
  await expect(asks(page)).toBeVisible()
  // the same box and a line are no end
  await box(page, 'object/invoice').focus()
  await page.keyboard.press('Enter')
  await expect(asks(page)).toContainText('Another box can be the end of the way')
  await find(page).focus()
  await page.keyboard.type('is signed by')
  await page.keyboard.press('Enter')
  await expect(asks(page)).toContainText('Another box can be the end of the way')
  await expect(way(page)).toHaveCount(0)

  await box(page, 'object/complaint').focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).toBe('From “Invoice” to “Complaint”')
  await expect(steps(page)).toHaveText(['Invoice goes to Customer', 'Complaint comes from Customer'])
  await expect.poll(() => onWay(page)).toEqual(['object/complaint', 'object/invoice', 'thing/customer'])
  // all of it is on the screen
  const area = (await page.locator('[data-map-picture]').boundingBox())!
  for (const key of await onWay(page)) {
    const { x, y, width, height } = (await box(page, key).boundingBox())!
    expect(x >= area.x && y >= area.y && x + width <= area.x + area.width && y + height <= area.y + area.height, key).toBe(true)
  }

  // the word of a link leads to the link
  await steps(page).first().getByRole('link', { name: 'goes to' }).focus()
  await page.keyboard.press('Enter')
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'link/goes-to')
  await expect.poll(() => focused(page)).toBe('goes to')
  await page.keyboard.press('Escape')
  await expect(entry(page)).toHaveCount(0)
  await steps(page).first().getByRole('link', { name: 'Customer' }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).toBe('Customer')
  await page.keyboard.press('Escape')
  await expect(entry(page)).toHaveCount(0)
  await expect.poll(() => focused(page)).toBe('thing/customer')
  await page.keyboard.press('Escape')
  await expect(way(page)).toHaveCount(0)
  await expect.poll(() => focused(page)).toBe('object/invoice')
  expect([address(page).get('from'), address(page).get('to')]).toEqual([null, null])
  expect(await onWay(page)).toEqual([])
})

test('asking can be stopped, and nothing has happened', async ({ page }) => {
  await open(page, 'sample=example&entry=object/invoice')
  for (const stop of [() => asks(page).getByRole('button', { name: 'Cancel' }).click(), () => page.keyboard.press('Escape')]) {
    await page.getByRole('button', { name: 'Find the way from here' }).click()
    await expect(asks(page)).toBeVisible()
    await stop()
    await expect(asks(page)).toHaveCount(0)
    await expect(entry(page)).toBeVisible()
  }
  // a press on a box opens it again, as before
  await box(page, 'object/order').focus()
  await page.keyboard.press('Enter')
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/order')
  await expect(way(page)).toHaveCount(0)
})

test('in the list the other row is pressed, and with folded groups the way goes over the group', async ({ page }) => {
  await open(page, 'sample=example&view=list&entry=object/complaint')
  await page.getByRole('button', { name: 'Find the way from here' }).click()
  await page.locator('[data-list-row="object/product"] a').first().click()
  await expect(steps(page)).toHaveText(['Complaint comes from Customer', 'Order was placed by Customer', 'Order contains Product'])
  await expect(entry(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'As a graph' }).click()
  await expect.poll(() => onWay(page)).toEqual(['object/complaint', 'object/order', 'object/product', 'thing/customer'])
  await open(page, 'sample=example&by=source&fold=ERP&from=object/complaint&to=object/product')
  await expect.poll(() => page.locator('[data-stop]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.stop))).toContain('group/ERP')
  await expect(steps(page)).toHaveCount(3)
})

test('no way, both in one box, and one that is not there are said in words, and a name is a text', async ({ page }) => {
  for (const [query, is, words] of [
    ['sample=alone&from=object/o0&to=object/o4', 'none', 'Nothing that you see in the map joins them.'],
    ['sample=example&from=object/crm-account&to=object/erp-customer', 'same', 'Both stand in “Customer”.'],
    ['sample=example&from=object/invoice&to=object/never-was', 'gone', 'One of the two is not in the map, or you may not see it.'],
    ['sample=example&from=link/goes-to&to=object/invoice', 'gone', 'One of the two is not in the map, or you may not see it.'],
  ] as const) {
    await open(page, query)
    await expect(way(page)).toHaveAttribute('data-map-way', is)
    await expect(way(page)).toContainText(words)
    await expect(steps(page)).toHaveCount(0)
    await way(page).getByRole('button', { name: 'Close the way' }).click()
    await expect(way(page)).toHaveCount(0)
  }
  await open(page, 'sample=names&from=object/long&to=object/emoji')
  await expect(steps(page)).toHaveCount(3)
  expect(await way(page).locator('b, img').count()).toBe(0)
  expect(await way(page).evaluate((one) => one.scrollWidth - one.clientWidth)).toBeLessThanOrEqual(0)
})

test('a proposal on the way is called one, and when somebody else takes a link out the way is another one at once', async ({ page }) => {
  await open(page, 'sample=alone&from=object/o0&to=object/o3')
  await expect(steps(page)).toHaveText(['Order leads to Delivery', 'Delivery leads to Route (Draft)', 'Route leads to Driver'])
  await rests(page)
  const stands = await page.locator('[data-stop]').first().evaluate((one) => one.parentElement!.style.transform)
  await page.evaluate(() => {
    const sample = window.mapSample!
    sample.entries = sample.entries.map((one) => (one.id === 'l1' ? { ...one, from: 'object/o4' } : one))
    sample.tell!('link/l1')
  })
  await expect(way(page)).toHaveAttribute('data-map-way', 'none')
  expect(await onWay(page)).toEqual([])
  expect(await page.locator('[data-stop]').first().evaluate((one) => one.parentElement!.style.transform)).toBe(stands)
})

test('what stands alone is counted and can be shown by itself, as a graph and as a list', async ({ page }) => {
  await open(page, 'sample=alone')
  const only = page.getByRole('checkbox', { name: 'Only what stands alone (3)' })
  await only.check()
  expect(address(page).get('alone')).toBe('1')
  await expect.poll(() => page.locator('[data-stop]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.stop).sort())).toEqual(['object/o4', 'object/o5', 'word/weather'])
  await page.getByRole('button', { name: 'As a list' }).click()
  await expect(page.locator('[data-list-row]')).toHaveCount(3)
  await page.getByRole('button', { name: 'Show everything' }).click()
  await expect(only).not.toBeChecked()
  await expect(page.locator('[data-list-row]')).toHaveCount(12)
  // a map in which everything belongs together does not offer it
  await open(page, 'sample=example')
  await expect(page.locator('[data-map-show]')).toBeVisible()
  await expect(page.locator('[data-alone]')).toHaveCount(0)
})

for (const theme of ['light', 'dark'] as const) {
  test(`on a phone, ${theme}: the way lies below the picture, and an entry of it over the way`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, colorScheme: theme, hasTouch: true, ...(test.info().project.name === 'firefox' ? {} : { isMobile: true }) })
    const page = await context.newPage()
    await open(page, 'sample=example&entry=object/invoice')
    await page.getByRole('button', { name: 'Find the way from here' }).tap()
    // everything that can be the other end stands there as a list, and letters leave what fits
    await expect(page.locator('[data-map-sheet]')).toHaveCount(0)
    await page.locator('[data-map-find]').fill('Complaint')
    await expect(page.locator('[data-list-row]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await page.locator('[data-list-row="object/complaint"]').tap()
    await expect(steps(page)).toHaveCount(2)
    await rests(page)
    const sheet = (await page.locator('[data-map-sheet]').boundingBox())!
    for (const key of ['object/complaint', 'object/invoice', 'thing/customer']) {
      const at = (await box(page, key).boundingBox())!
      expect(at.x >= 0 && at.x + at.width <= 390 && at.y + at.height <= sheet.y, key).toBe(true)
    }
    await expectNoSeriousViolations(page)
    await steps(page).first().getByRole('link', { name: 'Customer' }).tap()
    await expect(entry(page)).toHaveAttribute('data-map-entry', 'thing/customer')
    await expect(way(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Close Customer' }).tap()
    await expect(way(page)).toBeVisible()
    await page.getByRole('button', { name: 'Close the way' }).tap()
    await expect(page.locator('[data-map-sheet]')).toHaveCount(0)
    await expect(page.locator('[data-map-around]')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    await context.close()
  })
}

test('in German nothing is left in English', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nexgile.web.language', 'de'))
  const theirs = '[data-goes-to], [data-map-way] h2, [data-map-entry] h2, [data-list-row], [data-stop], [data-area], dd, select, h1'
  for (const query of ['sample=alone&alone=1&from=object/o0&to=object/o3', 'sample=alone&from=object/o0&to=object/o4', 'sample=example&from=object/crm-account&to=object/erp-customer']) {
    await open(page, query)
    await expect(way(page)).toBeVisible()
    expect(await englishLeft(page, 'de', theirs)).toEqual([])
  }
  await open(page, 'sample=example&entry=object/order')
  await page.getByRole('button', { name: said('de', 'companyMap.graph.way.find') }).click()
  await expect(asks(page)).toBeVisible()
  expect(await englishLeft(page, 'de', `${theirs}, [data-map-picking] p, [data-entry-fields], [data-entry-lines] span[dir]`)).toEqual([])
})
