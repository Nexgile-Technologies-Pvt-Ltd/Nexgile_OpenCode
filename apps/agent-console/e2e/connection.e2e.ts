/** What happens to an open page: the Runtime goes away, the session ends, and another version comes. */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { saidByFrame } from './support/said.ts'

/** The person at the page of the development sign-in. */
const pick = (page: Page, name: string) => page.getByRole('link', { name: new RegExp(name) }).or(page.getByRole('button', { name: new RegExp(name) })).click()

/** Marks the document, so that a test sees whether the page was loaded again. */
const mark = (page: Page) => page.evaluate(() => void Object.assign(window, { marked: true }))
const isMarked = (page: Page) => page.evaluate(() => 'marked' in window)

const statusOf = (page: Page) => saidByFrame(page).first()

/** To another page, also when the page has asked something by itself just now and its dialog lies over the link already. */
const goOn = (page: Page) => page.getByRole('link', { name: 'People and keys', includeHidden: true }).evaluate((link: HTMLElement) => link.click())

test('sign in at the sign-in service, back to the wanted page, and sign out', async ({ page, bench }) => {
  await page.goto(`${bench.address}/areas/finance/access?from=mail`)
  await expect(page.getByRole('heading', { level: 1, name: 'Nexgile Console' })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(new RegExp(`^${bench.signIn}/authorize`))
  await pick(page, 'Olivia Owner')
  await expect(page).toHaveURL(`${bench.address}/areas/finance/access?from=mail`)
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  await expect(page.getByRole('banner').getByText('Olivia Owner')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page).toHaveURL(`${bench.address}/`)
  await page.goBack()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText('Olivia Owner')).toHaveCount(0)
})

test('a session that ends in the middle: the page stays, and goes on after the sign-in in another tab', async ({ page, context, bench }) => {
  await signInAtService(page, bench)
  const { id } = await me(context, bench)
  await mark(page)
  await bench.tell('endSessions', { id })
  await goOn(page)
  const dialog = page.getByRole('dialog', { name: 'You are signed out' })
  await expect(dialog).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  const [other] = await Promise.all([context.waitForEvent('page'), dialog.getByRole('link', { name: 'Sign in again' }).click()])
  await pick(other, 'Olivia Owner')
  await expect(other.getByRole('heading', { level: 1, name: 'You are signed in again' })).toBeVisible()
  await expectAccessible(other)
  await other.close()
  await expect(dialog).toBeHidden({ timeout: 20_000 })
  await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible()
  expect(await isMarked(page)).toBe(true)
})

test('another person signs in there: nothing of the first one stays', async ({ page, context, bench }) => {
  await signInAtService(page, bench)
  const { id } = await me(context, bench)
  await mark(page)
  await bench.tell('endSessions', { id })
  await goOn(page)
  const [other] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Sign in again' }).click()])
  await pick(other, 'Nora Nobody')
  await expect(other.getByRole('heading', { level: 1, name: 'You are signed in again' })).toBeVisible()
  await other.close()
  await expect(page.getByRole('heading', { level: 1, name: 'You have no role here yet' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Olivia Owner')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await isMarked(page)).toBe(false)
})

test('while the Runtime is away, the page says since when, keeps what it shows with its age, and goes on by itself', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'], sales: ['auditor'] })
  await page.goto(`${bench.address}/areas/finance/access`)
  await expect(page.getByRole('main').getByText('Ada', { exact: true })).toBeVisible()
  await mark(page)
  await bench.tell('stop')
  // It asks when it is looked at, and not only by the clock
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Sales')
  const status = statusOf(page)
  await expect(status).toContainText('The Runtime has not answered since')
  await expect(page.getByText('Nothing came yet. It goes on when the Runtime answers.')).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Finance')
  await expect(page.getByRole('main').getByText('Ada', { exact: true })).toBeVisible()
  await expect(page.getByText(/^This is from \d\d:\d\d \(.+ ago\)\.$/)).toBeVisible()
  await bench.tell('start')
  await expect(status).toHaveCount(0, { timeout: 30_000 })
  await expect(page.getByText(/^This is from/)).toHaveCount(0)
  await expect(page.getByRole('main').getByText('Ada', { exact: true })).toBeVisible()
  expect(await isMarked(page)).toBe(true)
})

test('what gets lost for a moment is not said over the page, which would only move it down and up again under the hand', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Lia Lost', { finance: ['administrator'], sales: ['auditor'] })
  await page.clock.install()
  await page.goto(`${bench.address}/areas/finance/access`)
  // the name stands below the line of a page that says how old everything is
  const name = page.getByRole('main').getByText('Lia Lost', { exact: true })
  await expect(name).toBeVisible()
  let [lost, answered] = [0, 0]
  let lose: (() => void) | undefined
  const held = new Promise<void>((done) => (lose = done))
  await page.route(`${bench.address}/api/**`, async (route) => {
    if (!lose) return void (answered++, await route.continue())
    lost++
    await held
    await route.abort()
  })
  // half a minute later the page asks again
  await page.clock.fastForward(31_000)
  await expect.poll(() => lost).toBeGreaterThan(0)
  const stood = name.evaluate(async (at) => {
    const places = new Set<number>()
    for (const end = performance.now() + 4_000; performance.now() < end; await new Promise((drawn) => requestAnimationFrame(drawn))) places.add(at.getBoundingClientRect().top)
    return places.size
  })
  lose!()
  lose = undefined
  expect(await stood).toBe(1)
  // and the page went on by itself
  expect(answered).toBeGreaterThan(0)
  await expect(statusOf(page)).toHaveCount(0)
})

test('a sign-in of the company\'s network answers in place of the Runtime: the page says what to do, and goes on after the sign-in in another tab', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Nina Network', { finance: ['administrator'], sales: ['auditor'] })
  await page.goto(`${bench.address}/areas/finance/access`)
  await expect(page.getByRole('main').getByText('Nina Network', { exact: true })).toBeVisible()
  await mark(page)
  let isSignedIn = false
  await context.route(`${bench.address}/**`, (route) => {
    if (route.request().url().endsWith('/let-me-in')) {
      isSignedIn = true
      return route.fulfill({ status: 302, headers: { location: `${bench.address}/areas/sales/access` } })
    }
    if (!isSignedIn && route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Network</title><a href="${bench.address}/let-me-in">Sign in to the network</a>` })
    if (!isSignedIn && route.request().url().includes('/api/')) return route.fulfill({ status: 302, headers: { location: 'https://network.test/sign-in' } })
    return route.continue()
  })
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Sales')
  const status = statusOf(page)
  await expect(status).toContainText(/Since .*\d\d.* something in your network has answered instead/)
  await expectAccessible(page)
  const link = status.getByRole('link', { name: 'Open in another tab' })
  await expect(link).toHaveAttribute('href', /\/areas\/sales\/access$/)
  const [other] = await Promise.all([context.waitForEvent('page'), link.click()])
  await other.getByRole('link', { name: 'Sign in to the network' }).click()
  await expect(other.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  await other.close()
  await expect(status).toHaveCount(0, { timeout: 30_000 })
  await expect(page.getByRole('main').getByText('Nina Network', { exact: true })).toBeVisible()
  expect(await isMarked(page)).toBe(true)
})

test('a filter that answers with a page of its own says nothing about the role or about what is there, and what is shown stays', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Berta Filter', { finance: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/access`)
  const main = page.getByRole('main')
  await expect(main.getByText('Berta Filter', { exact: true })).toBeVisible()
  let status = 403
  await page.route('**/api/**', (route) => route.fulfill({ status, contentType: 'text/html', body: '<!doctype html><title>Blocked</title><p>Not allowed here</p>' }))
  await page.getByRole('link', { name: 'Runs', exact: true }).click()
  for (status of [403, 404, 407]) {
    await page.waitForResponse((answer) => answer.status() === status, { timeout: 30_000 })
    await expect(statusOf(page), `HTTP ${status}`).toContainText('something in your network has answered instead')
    await expect(main.getByText('Nothing came yet. It goes on when the Runtime answers.')).toBeVisible()
    await expect(main.getByRole('alert')).toHaveCount(0)
  }
  await page.getByRole('link', { name: 'People and keys' }).click()
  await expect(main.getByText('Berta Filter', { exact: true })).toBeVisible()
  await page.unroute('**/api/**')
  await expect(statusOf(page)).toHaveCount(0, { timeout: 30_000 })
})

test('a page that the Runtime makes a mistake about says so, and "Try again" asks at once, with the keyboard too', async ({ page, context, bench }) => {
  await listen(context)
  await bench.signInAs(context, 'Ada', { finance: ['administrator'], sales: ['auditor'] })
  let next: { status: number; code: string } | null = { status: 500, code: 'internal' }
  let asked = 0
  // the list itself, and not who has left
  await page.route(/\/areas\/finance\/people(\?|$)/, (route) => {
    asked++
    return next ? route.fulfill({ status: next.status, json: { error: { code: next.code, message: 'x', requestId: `r-${asked}` } } }) : route.continue()
  })
  await page.goto(`${bench.address}/areas/finance/access`)
  const main = page.getByRole('main')
  const again = main.getByRole('button', { name: 'Try again' })
  await expect(main.getByRole('alert')).toHaveText(/Something went wrong in the Runtime\..*r-1$/s)
  await expectAccessible(page)
  await again.focus()
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)).toEqual(['The Runtime made the same mistake again.'])
  expect(asked).toBe(2)
  await expect(again).toBeFocused()

  next = null
  await page.keyboard.press('Enter')
  // each test signs in an Ada of its own, and all of them have a role here
  await expect(main.getByText('Ada', { exact: true }).first()).toBeVisible()
  await expect(again).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeFocused()

  // what a role does not allow will not be allowed by asking again
  next = { status: 403, code: 'forbidden' }
  await page.reload()
  await expect(main.getByRole('alert')).toContainText('Your role does not allow this.')
  await expect(again).toHaveCount(0)
})

test('a new version while the page is open: a notice, and a page whose code is gone loads everything again', async ({ page, context, bench }) => {
  // it stops and starts the Runtime twice
  test.slow()
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  await mark(page)
  await bench.tell('stop')
  await bench.tell('start', { next: true })
  try {
    // where the page has noticed that the Runtime was away, a click would wait for it and load everything by itself (the next test)
    await expect(page.getByText('The Runtime has not answered since')).toHaveCount(0, { timeout: 30_000 })
    await page.getByRole('link', { name: 'People and keys' }).click()
    // a page that asked something while the Runtime was away waits up to 15 seconds until it asks again
    await expect(statusOf(page)).toContainText('There is a new version of this page', { timeout: 30_000 })
    await expect(page.getByRole('alert')).toContainText('This page could not be loaded')
    await expectAccessible(page)
    expect(await isMarked(page)).toBe(true)
    await page.getByRole('alert').getByRole('button', { name: 'Load again' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
    await expect(statusOf(page)).toHaveCount(0)
    expect(await isMarked(page)).toBe(false)
  } finally {
    await bench.tell('stop')
    await bench.tell('start')
  }
})

test('a page whose code does not come because the Runtime is away opens when it is back', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  await bench.tell('stop')
  await page.getByRole('link', { name: 'People and keys' }).click()
  await expect(page.getByRole('alert')).toContainText('The Runtime does not answer. The page opens when it is back.')
  await bench.tell('start')
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible({ timeout: 30_000 })
})

test('while the database takes no changes, every page opens, and whoever changes something reads why it was not done', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/access`)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Make an access key' }).click()
  const form = page.getByRole('form', { name: 'Make an access key' })
  await form.getByLabel('What is the program called?').fill('Night of the disk')
  await form.getByRole('radio', { name: /^Auditor/ }).check()
  await bench.tell('takesChanges', { takes: false })
  try {
    const why = form.getByRole('alert')
    // a click right after the form came counts as the second one of a double click
    await expect(async () => {
      await form.getByRole('button', { name: 'Make the key' }).click({ timeout: 1000 })
      await expect(why).toBeVisible({ timeout: 2000 })
    }).toPass()
    await expect(why).toBeInViewport({ ratio: 1 })
    await expect(why).toContainText('Nothing can be changed at the moment, so this could not be done. Everything can still be read. Try it again in a moment.')
    await expect(statusOf(page)).toHaveCount(0)
    await expectAccessible(page)
    // another page, which asks the Runtime
    const other = await context.newPage()
    await other.goto(`${bench.address}/areas/finance/runs`)
    await expect(other.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
    await expect(other.getByRole('alert')).toHaveCount(0)
    await expect(statusOf(other)).toHaveCount(0)
    await other.close()
  } finally {
    await bench.tell('takesChanges', { takes: true })
  }
  // what was typed is still there, and the same press does it now
  await form.getByRole('button', { name: 'Make the key' }).click()
  await expect(main.getByText('Night of the disk').first()).toBeVisible()
  await expect(form.getByRole('alert')).toHaveCount(0)
})

test('a page that opens while the Runtime is away says so, and opens when it is back', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  // The document is there, and then nothing more: as when the Runtime goes in this very moment
  await page.route('**/api/**', (route) => route.abort())
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.getByText('This page opens by itself when it is back.')).toBeVisible()
  await expectAccessible(page)
  await page.unroute('**/api/**')
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible({ timeout: 20_000 })
})

test('whoever goes to a slow page of somebody else while a page still loads gets there: nothing is called away, and nothing brings them back', async ({ page, context, bench }) => {
  // Firefox breaks off what a page still loads as soon as the person goes, so for that page it is as if the Runtime were away, and back with its next answer
  const slow = createServer((_, answer) => void setTimeout(() => answer.setHeader('content-type', 'text/html').end('<title>There</title><h1>The other system</h1>'), 5000))
  await new Promise<void>((done) => slow.listen(0, '127.0.0.1', done))
  const there = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/`
  const begun: string[] = []
  page.on('request', (request) => void (request.isNavigationRequest() && begun.push(request.url())))
  try {
    await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
    await page.goto(`${bench.address}/areas/finance/overview`)
    await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
    begun.length = 0
    // neither the code of the next page nor an answer has come yet
    let waiting = 0
    for (const held of ['**/assets/**', '**/api/v1/areas/finance/**']) await page.route(held, () => void waiting++)
    await page.getByRole('link', { name: 'People and keys' }).click()
    await expect.poll(() => waiting).toBeGreaterThan(1)
    await page.evaluate((to) => void setTimeout(() => (location.href = to)), there)
    const seen = new Set<string>()
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(250)
      // while it is loaded anew, nobody can read on it
      for (const said of await page.getByRole('alert').or(saidByFrame(page)).allInnerTexts().catch(() => [])) if (said.trim() !== '') seen.add(said.trim())
    }
    expect({ begun, said: [...seen] }).toEqual({ begun: [there], said: [] })
    await expect(page.getByRole('heading', { name: 'The other system' })).toBeVisible({ timeout: 15_000 })
    expect(begun).toEqual([there])
  } finally {
    slow.close()
  }
})

test('one address alone that does not get through is not asked for hundreds of times a second, and is there when it gets through again', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  let asked = 0
  page.on('request', () => asked++)
  await page.route('**/areas/finance/people**', (route) => route.abort())
  await page.goto(`${bench.address}/areas/finance/access`)
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  asked = 0
  // the others are answered, so the page does not say that the Runtime is away. This part says that nothing came, also between two questions
  await expect(page.getByRole('main')).toContainText('Nothing came yet. It goes on when the Runtime answers.')
  let said = 0
  for (let at = 0; at < 12; at++) {
    await page.waitForTimeout(500)
    if ((await page.getByRole('main').innerText()).includes('Nothing came yet.')) said++
  }
  expect(said).toBe(12)
  // about 750 requests a second before, for as long as the page was open
  expect(asked).toBeLessThan(80)
  await page.unroute('**/areas/finance/people**')
  await expect(page.getByRole('main').getByText('Ada', { exact: false }).first()).toBeVisible({ timeout: 20_000 })
})

async function signInAtService(page: Page, bench: Bench): Promise<void> {
  await page.goto(`${bench.address}/areas/finance/overview`)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await pick(page, 'Olivia Owner')
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
}

const me = async (context: BrowserContext, bench: Bench): Promise<{ id: string }> => (await context.request.get(`${bench.address}/api/v1/me`)).json()
