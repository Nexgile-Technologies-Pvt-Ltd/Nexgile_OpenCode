/** Many pages show the times of the area, and a person can sit elsewhere. Then the page says whose clock it is, once, and to nobody who has the same one. */
import type { Browser, Page } from '@playwright/test'
import { BASE_AREA } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'

const SAYS = /Days and times on this page are those of \S+, the time zone of this area\./
const says = (page: Page) => page.getByRole('main').getByText(SAYS)

/** The page as somebody of this area sees it in Los Angeles and at home, one after the other. */
async function looks(browser: Browser, bench: Bench, area: string, path: string, isThere: (page: Page) => Promise<void>): Promise<void> {
  const open = async (timezoneId: string): Promise<Page> => {
    const context = await browser.newContext({ locale: 'en-GB', timezoneId })
    await bench.signInAs(context, 'Olivia Owner', { [area]: ['administrator', 'operator'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/${area}/${path}`)
    await isThere(page)
    return page
  }
  const away = await open('America/Los_Angeles')
  await expect(says(away)).toHaveCount(1)
  const zone = /those of (\S+), the time zone/.exec((await says(away).textContent())!)![1]!
  await away.context().close()
  const home = await open(zone)
  await expect(says(home)).toHaveCount(0)
  await home.context().close()
}

test('memories, knowledge bases and channels: each page says it to whoever sits elsewhere, and to nobody else', async ({ browser, bench }) => {
  const who = `C-${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('remembered', { value: who, texts: ['Wants letters on paper.'] })
  await looks(browser, bench, 'finance', `memory?search=${who}`, async (page) => {
    await expect(page.getByRole('link', { name: `customer_id ${who}` })).toBeVisible()
  })
  await looks(browser, bench, 'finance', `memory?search=${who}`, async (page) => {
    await page.getByRole('link', { name: `customer_id ${who}` }).click()
    await expect(page.getByRole('main')).toContainText('Wants letters on paper.')
  })
  const base = `clock-${crypto.randomUUID().slice(0, 8).replace(/^\d/, 'c')}`
  await bench.tell('base', { area: BASE_AREA, id: base, needsApproval: false, searchers: ['support'], changes: [[{ key: 'one', title: 'One rule', text: '# One rule\n\nIt has ten words.', changedOn: '2027-01-04T08:00:00Z' }]] })
  for (const path of ['knowledge-bases', `knowledge-bases/${base}`]) {
    await looks(browser, bench, BASE_AREA, path, (page) => expect(page.getByRole('main')).toContainText(base))
  }
  await looks(browser, bench, 'lagoon', 'channels', (page) => expect(page.getByRole('main').getByRole('region', { name: 'Your own links' })).toBeVisible())
})

/** What stands on these pages alone is enough: each has times of its area, also before somebody has done anything there. */
const OF_THE_AREA: ReadonlyArray<[area: string, path: string]> = [
  ['sixpence', 'alerts'],
  ['brickworks', 'checks-of-everything'],
  ['canyon', 'sealed-box'],
  ['compass', 'limits'],
  ['keybox', 'memory/where'],
  ['lens', 'page-reading'],
]
const isThere = async (page: Page): Promise<void> => {
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('main').locator('[data-not-yet]')).toHaveCount(0)
}
for (const [area, path] of OF_THE_AREA) {
  test(`${path}: whoever sits elsewhere reads whose days and times these are`, async ({ browser, bench }) => {
    await looks(browser, bench, area, path, isThere)
  })
}

test('secrets, the versions of a policy and a change of a setting say it as soon as there are some', async ({ browser, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { keybox: ['administrator'], gorget: ['administrator'] })
  const name = `clock-${crypto.randomUUID().slice(0, 8)}`
  const send = async (method: string, path: string, data: object): Promise<void> => {
    const answer = await context.request.fetch(`${bench.address}/api/v1/areas/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
    expect(answer.status(), await answer.text()).toBeLessThan(300)
  }
  await send('POST', 'keybox/secrets', { title: name, place: 'stored', value: 'not-a-real-value', reason: 'For the test' })
  await send('PUT', `gorget/settings/guards.${name}`, { value: { title: 'Clock', rules: { data: [{ kinds: ['iban'], then: 'hide' }] } }, replaces: null, reason: 'For the test' })
  await looks(browser, bench, 'keybox', `secrets?find=${name}`, async (page) => {
    await expect(page.getByRole('main').getByRole('link', { name })).toBeVisible()
    await isThere(page)
  })
  await looks(browser, bench, 'gorget', `programs/guard/policies/${name}`, async (page) => {
    await expect(page.getByRole('main')).toContainText(`${name}@1`)
    await isThere(page)
  })
  await looks(browser, bench, 'gorget', 'changes/1', isThere)
})
