/** Names of 200 characters that hold everything a name can hold (#2215): they stand there as they were typed, and the page stays as wide as the window. */
import { type BrowserContext, type Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { fits } from './support/work.ts'

/** One word of 80 letters is wider than a phone. */
const TAIL = ' <b>fett</b> & "Größe" 🧾 שלום عربي Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenfabrik_ohne_eine_einzige_Lücke und danach noch ein paar gewöhnliche Wörter, bis es zweihundert Zeichen sind'
const NAMES = new Set(['title', 'name', 'about', 'description', 'label', 'owner'])
/** Names that people read have a space or a capital letter. The others are the ones by which programs find a thing. A release that a test installs is by nobody with a name. */
const longer = (value: unknown, key = ''): unknown => {
  if (key === 'installedBy') return { id: 'ada', name: `Ada Admin${TAIL}`.slice(0, 200) }
  if (Array.isArray(value)) return value.map((one) => longer(one))
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, longer(one, name)]))
  return typeof value === 'string' && NAMES.has(key) && /[A-Z ]/.test(value) && !/[./]/.test(value) ? (value + TAIL).slice(0, 200) : value
}
async function withLongNames(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  await page.route(/\/api\/v1\/.*$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    return (response.headers()['content-type'] ?? '').includes('application/json') ? route.fulfill({ response, json: longer(await response.json()) }) : route.fulfill({ response })
  })
  return page
}
async function standsAsTyped(page: Page): Promise<void> {
  const main = page.getByRole('main')
  await expect(main).toContainText('<b>fett</b> & "Größe" 🧾 שלום عربي')
  await expect(page.locator('b', { hasText: /^fett$/ })).toHaveCount(0)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(async () => fits(page)).toPass({ timeout: 5_000 })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('the steps, the agents and the release of a run are as wide as the window, however long the names in them are', async ({ bench, context }) => {
  const { id } = await bench.tell('timedRun', { area: 'equinox', kind: 'letter' })
  await bench.signInAs(context, 'Ada Admin', { equinox: ['administrator'] })
  const page = await withLongNames(context)
  for (const path of [`runs/${id}/steps`, `runs/${id}/agents`, 'releases', 'access']) {
    await page.goto(`${bench.address}/areas/equinox/${path}`)
    await standsAsTyped(page)
  }
  const { releases } = await (await page.request.get(`${bench.address}/api/v1/areas/equinox/releases`)).json()
  await page.goto(`${bench.address}/areas/equinox/releases/${releases[0].id}`)
  await standsAsTyped(page)
})

test('so is the form with which a person starts a run: its fields, a group of them and a list', async ({ bench, context }) => {
  await bench.tell('starts', {
    area: 'cellar', triggers: '- { id: desk, kind: manual, title: Taken back at the desk }', needs: 'order, customer, parts', testInput: { order: 'A-1', customer: { id: 'c-1' }, parts: [] },
    more: `    customer: { type: object, title: Customer, properties: { id: { type: string, title: Number } }, required: [id] }
    parts: { type: array, title: Parts, items: { type: object, title: Part, properties: { name: { type: string, title: Name } }, required: [name] } }
`,
  })
  await bench.signInAs(context, 'Olga', { cellar: ['operator'] })
  const page = await withLongNames(context)
  await page.goto(`${bench.address}/areas/cellar/starts`)
  await page.getByRole('link', { name: /^Start “\u2068Taken back at the desk/ }).click()
  await expect(page.getByRole('group', { name: /^\u2068Customer/ })).toBeVisible()
  await standsAsTyped(page)
})
