/** What everybody meets in the Console: the start, the areas, the languages, and a new version. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits as hasRoom, THUMB } from './support/fits.ts'
import { phone } from './support/phone.ts'

const ALL_AREAS = ['finance', 'sales', 'purchasing', 'legal', 'support', 'logistics', 'personnel', 'quality', 'marketing', 'services']
const LONG_NAME = 'Kundendienst und Ersatzteilversorgung Donaudampfschifffahrt Süd-Ost'

test('it starts with nothing from another host, and with less than 200 KB', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  const hosts = new Set<string>()
  const sizes = new Map<string, number>()
  page.on('request', (request) => hosts.add(new URL(request.url()).host))
  // a file that was asked for ahead comes a second time, out of the browser's memory
  page.on('response', (response) => void (response.url().includes('/api/') || sizes.set(response.url(), Number(response.headers()['content-length'] ?? 0))))
  await page.goto(bench.address)
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  const bytes = [...sizes.values()].reduce((all, one) => all + one, 0)
  expect(bytes).toBeGreaterThan(20_000)
  expect(bytes).toBeLessThan(200_000)
  await page.getByRole('link', { name: 'People and keys' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'People', exact: true })).toBeVisible()
  expect([...hosts]).toEqual([new URL(bench.address).host])
})

test('the address of the Runtime works without its slash, and so does a page that is opened by its address', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  for (const address of [bench.address, `${bench.address}/`]) {
    await page.goto(address)
    await expect(page).toHaveURL(`${bench.address}/areas/finance/overview`)
    await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  }
  await page.goto(`${bench.address}/areas/finance/access`)
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'People and keys' })).toHaveAttribute('aria-current', 'page')
  await page.goBack()
  await page.goForward()
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
})

test('ten areas: a list to choose from, then the last one', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', Object.fromEntries(ALL_AREAS.map((id) => [id, ['auditor']])))
  await page.goto(bench.address)
  await expect(page.getByRole('main').getByRole('link')).toHaveCount(10)
  await page.getByRole('link', { name: LONG_NAME }).click()
  await expect(page.getByRole('heading', { level: 1, name: LONG_NAME })).toBeVisible()
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Legal')
  await expect(page.getByRole('heading', { level: 1, name: 'Legal' })).toBeVisible()
  await page.goto(bench.address)
  await expect(page).toHaveURL(`${bench.address}/areas/legal/overview`)
  // the page stays when the area changes, where the roles allow it there too
  await page.goto(`${bench.address}/areas/legal/access`)
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Sales')
  await expect(page).toHaveURL(`${bench.address}/areas/sales/access`)
})

test('two tabs have two areas', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['auditor'], sales: ['approver'] })
  await page.goto(`${bench.address}/areas/finance`)
  const other = await context.newPage()
  await other.goto(`${bench.address}/areas/sales`)
  await expect(other.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'People and keys' })).toBeVisible()
  await expect(other.getByRole('link', { name: 'People and keys' })).toHaveCount(0)
})

test('no role, an area that is not theirs, a page that is not there, and one that the role does not allow', async ({ page, context, bench, browser }) => {
  const { id } = await bench.signInAs(context, 'Nora', {})
  await page.goto(bench.address)
  await expect(page.getByRole('heading', { level: 1, name: 'You have no role here yet' })).toBeVisible()
  await expect(page.getByText(`${id}@acme.test`)).toBeVisible()
  await expectAccessible(page)

  const second = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(second, 'Ben', { finance: ['approver'] })
  const own = await second.newPage()
  for (const area of ['sales', 'nowhere', '%3Cscript%3E']) {
    await own.goto(`${bench.address}/areas/${area}/overview`)
    await expect(own.getByRole('heading', { level: 1, name: 'There is no such area, or you have no role in it' })).toBeVisible()
  }
  for (const [path, title] of [['areas/finance/access', 'Your role does not show this page'], ...['areas/finance/nothing', 'something/else', 'areas/%E0%A4%A'].map((one) => [one, 'There is no such page'])] as const) {
    await own.goto(`${bench.address}/${path}`)
    await expect(own.getByRole('heading', { level: 1, name: title })).toBeVisible()
  }
  await second.close()
})

test('two languages: that of the browser first, then the chosen one, which stays', async ({ bench, browser }) => {
  const context = await browser.newContext({ locale: 'de-DE' })
  await bench.signInAs(context, 'Ada', { finance: ['operator'] })
  const page = await context.newPage()
  await page.goto(bench.address)
  await expect(page.getByRole('heading', { level: 2, name: 'Was Sie hier dürfen' })).toBeVisible()
  expect(await page.locator('html').getAttribute('lang')).toBe('de')
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  await expect(page.getByRole('heading', { level: 2, name: 'What you may do here' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 2, name: 'What you may do here' })).toBeVisible()
  expect(await page.locator('html').getAttribute('lang')).toBe('en')
  await context.close()
})

test('a browser that forbids storage', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['auditor'], sales: ['auditor'] })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
  })
  await page.goto(bench.address)
  await page.getByRole('link', { name: 'Sales' }).click()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('heading', { level: 2, name: 'Was Sie hier dürfen' })).toBeVisible()
  await page.getByRole('link', { name: 'Personen und Schlüssel' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Personen und Schlüssel' })).toBeVisible()
})

test('the keyboard: over the navigation to the content, and on to the heading of the next page', async ({ page, context, bench, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari takes links only with the Option key, a setting of the system')
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.goto(bench.address)
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Go to the content' })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Go to the content' })).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await page.getByRole('link', { name: 'People and keys' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeFocused()
  await expect(page).toHaveTitle('People and keys · Nexgile Console')
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`${colorScheme}: no serious finding of axe on any page, also 320 px wide and at 200%`, async ({ bench, browser }) => {
    // 1280 px at a zoom of 200% are 640 px of the page
    for (const viewport of [{ width: 1280, height: 800 }, { width: 640, height: 400 }, { width: 320, height: 640 }]) {
      const context = await browser.newContext({ colorScheme, viewport, locale: 'de-DE' })
      const page = await context.newPage()
      const fits = async () => {
        await hasRoom(page)
        await expectAccessible(page)
      }
      await page.goto(bench.address)
      await expect(page.getByRole('link', { name: 'Anmelden' })).toBeVisible()
      await fits()
      await bench.signInAs(context, 'Theodora-Wilhelmina Oberverwaltungsgerichtsratswitwe', Object.fromEntries(ALL_AREAS.map((id) => [id, ['administrator', 'auditor', 'operator', 'approver', 'builder']])))
      await bench.tell('key', { area: 'services', role: 'auditor' })
      await page.goto(bench.address)
      await expect(page.getByRole('main').getByRole('link')).toHaveCount(10)
      await fits()
      await page.goto(`${bench.address}/areas/services/overview`)
      await expect(page.getByRole('heading', { level: 1, name: LONG_NAME })).toBeVisible()
      await expect(page.getByText('Asia/Tokyo')).toBeVisible()
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toContain(colorScheme)
      await fits()
      await page.goto(`${bench.address}/areas/services/access`)
      await expect(page.getByRole('heading', { level: 2, name: 'Zugangsschlüssel von Programmen' })).toBeVisible()
      await fits()
      await context.close()
    }
  })
}

test('on a phone, everything to press is large enough for a finger', async ({ bench, browser, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'en-GB' })
  await bench.signInAs(context, 'Ada', { finance: ['administrator'], sales: ['auditor'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/access`)
  await expect(page.getByRole('heading', { level: 2, name: 'People', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'All pages' }).click()
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview' })).toBeVisible()
  for (const target of await page.locator('nav a, nav button, header select, header button').all()) expect((await target.boundingBox())!.height).toBeGreaterThan(THUMB)
  await context.close()
})

test('the pages stand in groups, and somebody with one kind of pages sees no heading', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/access`)
  const pages = page.getByRole('navigation', { name: 'Pages' })
  const group = (name: string) => pages.getByRole('list', { name, exact: true }).getByRole('link')
  await expect(group('Work').first()).toHaveText('Overview')
  await expect(group('Knowledge and files').filter({ hasText: 'Approved documents' })).toBeVisible()
  await expect(group('Set up').last()).toHaveText('New parts')
  await expect(group('Set up').filter({ hasText: 'People and keys' })).toHaveAttribute('aria-current', 'page')
  // the order for the keyboard is the one that the eye sees
  const places = await pages.getByRole('link').evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top))
  expect(places).toEqual(places.toSorted((a, b) => a - b))
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(page.getByRole('navigation', { name: 'Seiten' }).getByRole('list')).toHaveCount(3)
  await expect(page.getByRole('navigation', { name: 'Seiten' }).getByRole('list', { name: 'Wissen und Dateien' })).toBeVisible()
})

test('beside a wide page the list of pages stays in sight, and shows the one that is open', async ({ page, context, bench }) => {
  await page.setViewportSize({ width: 1280, height: 480 })
  await bench.signInAs(context, 'Ada', { finance: ['administrator', 'operator', 'builder'] })
  await page.goto(`${bench.address}/areas/finance`)
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  const pages = page.getByRole('navigation', { name: 'Pages' })
  // with the front for employees the last link of all leads there, out of the Console
  const ofArea = pages.locator('a[href*="/areas/finance"]')
  const [first, last] = [ofArea.first(), ofArea.last()]
  await expect(first).toBeInViewport()
  await expect(last).not.toBeInViewport()

  // opened by its address, the page begins at its top, and its entry far below stands in sight all the same (#2211)
  await page.goto(new URL((await last.getAttribute('href'))!, bench.address).href)
  await expect(last).toHaveAttribute('aria-current', 'page')
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport()
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await expectAccessible(page)

  // at the end of a long page somebody goes on without scrolling back
  await page.goto(`${bench.address}/areas/finance/access`)
  const open = pages.getByRole('link', { name: 'People and keys' })
  await expect(page.getByRole('heading', { level: 2 }).last()).toBeVisible()
  await page.mouse.move(900, 300)
  // the page is still growing when its last heading is there
  await expect(async () => {
    await page.mouse.wheel(0, 20_000)
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(200)
  }).toPass()
  await expect(open).toBeInViewport({ ratio: 1 })
})

test('in a narrow window the pages stand behind one button, so that a page begins at its top', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${bench.address}/areas/finance/access`)
  const heading = (name: string) => page.getByRole('heading', { level: 1, name })
  await expect(heading('People and keys')).toBeVisible()
  expect((await heading('People and keys').boundingBox())!.y).toBeLessThan(220)
  const pages = page.getByRole('navigation', { name: 'Pages' })
  const all = pages.getByRole('button', { name: 'People and keys All pages' })
  await expect(all).toHaveAttribute('aria-expanded', 'false')
  await expect(pages.getByRole('link')).toHaveCount(0)
  await all.focus()
  await page.keyboard.press('Enter')
  await expect(all).toHaveAttribute('aria-expanded', 'true')
  await expect(pages.getByRole('link', { name: 'People and keys' })).toHaveAttribute('aria-current', 'page')
  await expectAccessible(page)
  await pages.getByRole('link', { name: 'Overview' }).press('Enter')
  await expect(heading('Finance')).toBeFocused()
  await expect(pages.getByRole('link')).toHaveCount(0)
  await expect(pages.getByRole('button', { name: 'Overview All pages' })).toHaveAttribute('aria-expanded', 'false')
  // a wide window has room for all of them, and no button
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(pages.getByRole('link', { name: 'People and keys' })).toBeVisible()
  await expect(pages.getByRole('button')).toHaveCount(0)
})
