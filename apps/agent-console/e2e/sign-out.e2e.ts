/**
 * What is left in a browser after somebody has signed out. A browser keeps a page in memory when it is left, and shows it again on Back as it was, without asking the
 * server. Playwright switches that off, and its small Chromium cannot do it, so these tests use the whole one with this memory on.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expect, test, type Bench } from './support/bench.ts'

test.use({ channel: 'chromium', launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } })
test.skip(({ browserName }) => browserName !== 'chromium', 'only in Chromium can a test have this memory of the browser switched on')

/** Says in the window that its page came back from the memory, and whether something of it was to be seen then. */
const watchBack = (context: BrowserContext) =>
  context.addInitScript(() =>
    window.addEventListener('pageshow', ({ persisted }) => {
      if (persisted) sessionStorage.setItem('came back', document.documentElement.checkVisibility() ? 'seen' : 'hidden')
    }),
  )
/** The actions of a connection, where somebody looks for one by its words. */
const CATALOGUE = (bench: Bench) => `${bench.address}/areas/visits/connections/ready/confluence?connection=confluence`
const cameBack = (page: Page) => page.evaluate(() => sessionStorage.getItem('came back'))

async function open(page: Page, bench: Bench, path: string, heading: string): Promise<void> {
  await page.goto(`${bench.address}/${path}`)
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
}
const signOut = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click()
const signIn = (bench: Bench, context: BrowserContext) => bench.signInAs(context, 'Olivia Sign-Out', { finance: ['administrator'], tongs: ['administrator'] })
async function expectNobody(page: Page): Promise<void> {
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.locator('body')).not.toContainText(/Olivia|Finance/)
}

test('Back after the sign-out shows nothing of the page that was left', async ({ page, context, bench }) => {
  await watchBack(context)
  await signIn(bench, context)
  await open(page, bench, 'areas/finance/access', 'People and keys')
  await page.getByRole('link', { name: 'Runs', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  await signOut(page)
  await expectNobody(page)
  await page.goBack({ waitUntil: 'commit' })
  await expectNobody(page)
  expect(await cameBack(page)).toBe('hidden')
  await page.goBack({ waitUntil: 'commit' })
  await expectNobody(page)
})

test('the other tabs are signed out with it, also one that had been left; one with something that nobody has saved asks first', async ({ page, context, bench }) => {
  await watchBack(context)
  await signIn(bench, context)
  await open(page, bench, 'areas/finance/access', 'People and keys')
  const [reads, left, writes] = [await context.newPage(), await context.newPage(), await context.newPage()]
  await open(reads, bench, 'areas/finance/runs', 'Runs')
  await open(left, bench, 'areas/finance/runs', 'Runs')
  await left.goto('about:blank')
  await open(writes, bench, 'areas/tongs/models', 'Models')
  const models = writes.getByRole('region', { name: 'Role “main”', exact: true }).getByRole('list', { name: /^Models of the role/ }).locator(':scope > li')
  await models.first().getByRole('button').press('ArrowDown')
  await expect(models.first()).toContainText('bedrock')
  const asked = writes.waitForEvent('dialog')
  await signOut(page)
  await expectNobody(page)
  await expectNobody(reads)
  await left.goBack({ waitUntil: 'commit' })
  await expectNobody(left)
  // what they changed stays, behind the window that says that they are signed out
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await expect(writes.getByRole('dialog', { name: 'You are signed out' })).toBeVisible({ timeout: 70_000 })
  await expect(models.first()).toContainText('bedrock')
})

test('without a sign-out, Back shows the page at once as it was', async ({ page, context, bench }) => {
  await watchBack(context)
  await signIn(bench, context)
  await open(page, bench, 'areas/finance/access', 'People and keys')
  await page.goto('about:blank')
  await page.goBack({ waitUntil: 'commit' })
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  expect(await cameBack(page)).toBe('seen')
})

test('somebody else at the same computer: nothing of the first person is in the browser, and what they looked for does not stand behind Back', async ({ page, context, bench }) => {
  const kept = () => page.evaluate(() => [localStorage, sessionStorage].map((one) => Object.entries(one).filter(([name]) => name.startsWith('nexgile')).map(([name, value]) => `${name} ${value}`).join('\n')))
  await bench.signInAs(context, 'Olivia Sign-Out', { visits: ['administrator', 'builder'], tongs: ['administrator'] })
  await open(page, bench, 'areas/tongs/models', 'Models')
  await page.goto(CATALOGUE(bench))
  const search = page.getByRole('searchbox', { name: 'Find an action' })
  await search.fill('complaint of Mrs Vogel')
  // as the page of a file writes it down that is only half there
  await page.evaluate(() => sessionStorage.setItem('nexgile-console.sending.finance', '[["Notice Vogel.pdf/12/1/","f-1"]]'))
  await expect.poll(() => page.evaluate(() => JSON.stringify(history.state))).toContain('Vogel')
  await page.getByRole('link', { name: 'Runs', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  expect((await kept())[1]).toContain('Vogel')
  await signOut(page)
  await expectNobody(page)
  expect((await kept())[1]).not.toContain('Vogel')

  await bench.signInAs(context, 'Ben After', { visits: ['administrator', 'builder'], finance: ['administrator'] })
  await page.goto(`${bench.address}/`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goBack()
  await page.goBack()
  await expect(search).toBeVisible()
  await expect(search).toHaveValue('')
})

test('a page whose session is over shows nothing of what stood there, and all of it again after the sign-in', async ({ page, context, bench }) => {
  await signIn(bench, context)
  await open(page, bench, 'areas/finance/runs', 'Runs')
  const search = page.getByRole('main').getByRole('searchbox').first()
  await search.fill('Miller')
  // what is looked for is not offered to the next person by the browser
  await expect(search).toHaveAttribute('autocomplete', 'off')
  const [cookies, width, height] = [await context.cookies(), ...Object.values(page.viewportSize()!)]
  await context.clearCookies()
  const dialog = page.getByRole('dialog', { name: 'You are signed out' })
  await expect(dialog).toBeVisible({ timeout: 70_000 })
  // all that is to be seen beside the window has one colour
  const colours = await page.evaluate(async (shot) => {
    const picture = new Image()
    await new Promise((done) => void ((picture.onload = done), (picture.src = `data:image/png;base64,${shot}`)))
    const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height })
    const drawn = canvas.getContext('2d')!
    drawn.drawImage(picture, 0, 0)
    const { left, top, right, bottom } = document.querySelector('dialog[open]')!.getBoundingClientRect()
    const seen = new Set<string>()
    for (let y = 2; y < picture.height; y += 3)
      for (let x = 2; x < picture.width; x += 3) if (x < left - 120 || x > right + 120 || y < top - 120 || y > bottom + 120) seen.add(drawn.getImageData(x, y, 1, 1).data.join())
    return [...seen]
  }, (await page.screenshot({ scale: 'css', animations: 'disabled' })).toString('base64'))
  expect({ width, height, colours: colours.length }).toEqual({ width, height, colours: 1 })
  await context.addCookies(cookies)
  await expect(dialog).toBeHidden({ timeout: 70_000 })
  await expect(search).toHaveValue('Miller')
  await expect(search).toBeInViewport()
})
