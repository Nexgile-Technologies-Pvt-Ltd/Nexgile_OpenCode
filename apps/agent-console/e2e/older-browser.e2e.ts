/**
 * A browser that is not the newest (docs/agents/console.md#browsers). Here the new ones play it: what an older one does not have is taken away before the
 * page begins. All tests in a real older one: `NEXGILE_E2E_CHROMIUM`.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'

const ROLES = { finance: ['administrator', 'operator', 'builder', 'approver', 'auditor'] }

/** What Safari 16.4 and Chrome 113 do not have, and the pages call. */
const withoutSmallFunctions = (page: Page) =>
  page.addInitScript(() => {
    for (const [of, ...names] of [[Map, 'groupBy'], [Object, 'groupBy'], [Promise, 'withResolvers'], [URL, 'parse', 'canParse'], [AbortSignal, 'any'], [URLSearchParams.prototype, 'size']] as Array<[object, ...string[]]>)
      for (const name of names) Reflect.deleteProperty(of, name)
  })

test('without the small functions of the newest browsers each page is there, and a search is in the address', async ({ page, bench, context }) => {
  await bench.signInAs(context, 'Adam Admin', ROLES)
  await withoutSmallFunctions(page)
  // the first two were gone as a whole
  for (const path of ['overview', 'starts', 'problems', 'agents', 'memory', 'cost', 'models', 'connections', 'sources', 'new-parts']) {
    await page.goto(`${bench.address}/areas/finance/${path}`)
    await expect(page.locator('main h1').first(), path).toBeVisible()
    await expect(page.getByText('This page has a mistake'), path).toHaveCount(0)
  }
  await page.getByRole('searchbox').fill('memory')
  await expect(page).toHaveURL(/[?&]\w+=memory/)
})

test('a browser that is too old says so at once in both languages, and nothing of the Console begins', async ({ page, bench }) => {
  await withoutSmallFunctions(page)
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...asked: string[]) => boolean
    CSS.supports = (...asked: string[]) => !asked.join().includes(':has(') && supports(...asked)
  })
  const asked: string[] = []
  page.on('request', (request) => asked.push(new URL(request.url()).pathname))
  await page.goto(bench.address)
  await expect(page.getByText('This browser is too old for the Nexgile Console. Use Chrome or Edge 113, Firefox 125, Safari 16.4, or a newer version.')).toBeVisible()
  await expect(page.getByText('Dieser Browser ist zu alt für die Nexgile Console.')).toBeVisible()
  await expect(page.getByText('is taking long to start')).toHaveCount(0)
  await expect(page.getByRole('button')).toHaveCount(0)
  expect(asked.filter((path) => path.includes('/api/'))).toEqual([])
})

test('a browser that does not understand our code reads after 15 seconds what to do', async ({ page, bench }) => {
  await page.route('**/assets/*.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.goto(bench.address)
  const slow = page.getByText('The Nexgile Console is taking long to start. Load the page again.')
  await expect(slow).toBeAttached()
  await expect(slow).toBeHidden()
  expect(await page.evaluate(() => document.getAnimations().map((one) => one.effect!.getTiming().delay))).toEqual([15_000])
  await page.evaluate(() => document.getAnimations().forEach((one) => one.finish()))
  await expect(slow).toBeVisible()
  await expect(page.getByText('Die Nexgile Console braucht lange zum Starten.')).toBeVisible()
  await expect(page.getByText('This browser is too old')).toBeHidden()
})

test('a button that is locked while its request is on its way keeps the keyboard, also where the browser takes the focus away in that moment (Chrome until 125)', async ({ page, bench, context }) => {
  await bench.signInAs(context, 'Adam Admin', { atelier: ROLES.finance })
  await page.addInitScript(() => {
    const set = Element.prototype.setAttribute
    HTMLButtonElement.prototype.setAttribute = function (name, value) {
      set.call(this, name, value)
      if (name === 'disabled') this.blur()
    }
  })
  await page.goto(`${bench.address}/areas/atelier/changes`)
  await page.getByRole('listitem', { name: 'Days to confirm an entry of the business map' }).getByRole('button', { name: 'Change', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: 'Save' })
  await dialog.getByLabel('The new value').fill('45')
  await dialog.getByLabel('Reason, for the record').fill('The quarter ends')
  await page.route('**/api/v1/areas/atelier/settings/**', (route) => route.abort())
  await save.press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(save).toBeFocused()
})
