/**
 * GRF-4: the graph of the company map for whoever has no mouse (docs/cloud/company-map-graph.md), on the local stack.
 *
 * - All fourteen steps of a change with the keyboard alone: somebody goes along the lines, opens, draws, joins, splits, renames, changes, adds, takes out, goes back and forward, and saves.
 * - A key does nothing for somebody who may not do it, and what somebody may not see is not read out to them either, also not when somebody else changes it.
 * - The same with a thumb: a link and a thing out of two with two presses each and nothing pulled, and five proposals one after the other.
 *
 * The keys one by one, the list and the card: `company-map-graph.e2e.ts`. A and R: `company-map-proposals.e2e.ts`. What a screen reader says: `by-ear/map.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { askable, noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { asOther, box, changes, connectHelpDesk, dialog, graphPath, openGraph, readEntry, rename, save, SMALL_MAP, smallMap, versionOf } from './support/company-map-graph.ts'
import { list, proposal, PROPOSALS, propose } from './support/company-map-proposals.ts'
import { approveAll } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { tabRound } from './support/keys.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { STAGING_DIR } from './support/people.ts'
import { onPhone } from './support/phone.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop } = await askable(page, org, { notes: false }))
  await connectHelpDesk(page, org, shop)
  await smallMap(page, org)
  await noMapTours(page, org)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

/** So many changes are collected, as the head of the page says. */
const steps = (page: Page, count: number) => expect(page.locator('[data-desk-count]')).toHaveAttribute('data-desk-count', String(count))
/** What has the focus: its box, its row, or the form around it. */
const focused = (page: Page) => page.evaluate(() => { const at = document.activeElement?.closest<HTMLElement>('[data-stop], [data-list-row]'); return at?.dataset.stop ?? at?.dataset.listRow ?? null })
const isLost = (page: Page) => page.evaluate(() => document.activeElement === document.body)
/** As somebody without a mouse: with the tab key until it is there. */
async function to(page: Page, what: string): Promise<void> {
  for (let n = 0; n < 80; n++) {
    if (await page.evaluate((one) => document.activeElement?.matches(one) ?? false, what)) return
    await tabRound(page)
  }
  throw new Error(`the tab key does not reach ${what}`)
}
/** Goes to this box as somebody does who knows its name and does not see where it stands. */
async function walk(page: Page, key: string): Promise<void> {
  const isPicking = (await page.locator('[data-map-picking]').count()) > 0
  const { title } = [...SMALL_MAP.map(({ kind, content }) => ({ key: `${kind}/${content.id}`, title: content.title })), { key: 'thing/customer', title: 'Customer' }].find((one) => one.key === key)!
  await to(page, '[data-map-find]')
  await page.keyboard.type(title)
  await expect(page.locator('[data-found]').first()).toHaveAttribute('data-found', key)
  await page.keyboard.press('Enter')
  // the other end of a link is found in the same way, and that is the press
  if (isPicking) return
  await expect(page.locator(`[data-map-entry="${key}"] h2`)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect.poll(() => focused(page)).toBe(key)
}
const KNOWN = /^(?!now$)/

test('the fourteen steps of a change with the keyboard alone, and the focus is never lost', async ({ browserName, page, org }) => {
  await openGraph(page, org)
  const { keyboard } = page
  const press = async (...all: string[]): Promise<void> => { for (const key of all) await keyboard.press(key) }
  const before = await versionOf(page, org)
  const noMenu = () => expect(page.locator('[role="menu"]')).toHaveCount(0)
  /** Down in a menu until this line has the focus. The menu moves it a moment after the key. */
  const downTo = async (what: string): Promise<void> => {
    const now = () => page.evaluate(() => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].indexOf(document.activeElement!))
    await expect.poll(now).toBe(0)
    const goal = await page.locator('[role="menu"] [role="menuitem"]').evaluateAll((all, one) => all.findIndex((line) => line.matches(one)), what)
    for (let n = 1; n <= goal; n++) {
      await press('ArrowDown')
      await expect.poll(now).toBe(n)
    }
  }
  /** One thing out of the menu of the box that has the focus. */
  const fromMenu = async (act: string): Promise<void> => {
    await press('m')
    await downTo(`[data-entry-act="${act}"]`)
    await press('Enter')
    await noMenu()
  }

  await test.step('1: from box to box, along a line where one goes', async () => {
    await to(page, '[data-stop]')
    await expect(page.locator('[data-map-keys]')).toBeVisible()
    await walk(page, 'object/shop-order')
    const seen: string[] = []
    for (const [key, back] of [['ArrowLeft', 'ArrowRight'], ['ArrowRight', 'ArrowLeft'], ['ArrowUp', 'ArrowDown'], ['ArrowDown', 'ArrowUp']] as const) {
      await press(key)
      const now = (await focused(page))!
      if (now === 'object/shop-order') continue
      seen.push(now)
      await press(back)
    }
    expect(seen.some((key) => ['object/buyer', 'number/turnover'].includes(key)), seen.join(', ')).toBe(true)
  })
  await test.step('2: open it, and close it: the focus comes back', async () => {
    await press('Enter')
    await expect(page.locator('[data-map-entry="object/shop-order"]')).toBeVisible()
    await press('Escape')
    await expect(page.locator('[data-map-entry]')).toHaveCount(0)
    expect(await focused(page)).toBe('object/shop-order')
  })
  await test.step('3 to 5: L, the other end, the field and the word', async () => {
    await walk(page, 'object/parcel')
    await press('l')
    await expect(page.locator('[data-map-picking="link"]')).toBeVisible()
    await walk(page, 'object/shop-order')
    await expect(dialog(page, 'link').locator('[data-link-tried]')).toHaveAttribute('data-link-tried', '1.000', { timeout: 30_000 })
    await to(page, '[data-link-word]')
    await press('ControlOrMeta+a')
    await keyboard.type('brings all')
    // WebKit keeps Enter for the words that the field offers
    if (browserName === 'webkit') await to(page, '[data-draw-link]')
    await press('Enter')
    await steps(page, 1)
    expect(await isLost(page)).toBe(false)
  })
  await test.step('6: J, and the other thing', async () => {
    await walk(page, 'object/client')
    await press('j')
    await expect(page.locator('[data-map-picking="join"]')).toBeVisible()
    await walk(page, 'object/buyer')
    await expect(dialog(page, 'join').locator('[data-join-tried]')).toHaveAttribute('data-join-tried', KNOWN, { timeout: 30_000 })
    await to(page, '[data-join-name]')
    await press('ControlOrMeta+a')
    await keyboard.type('Customer')
    await press('Enter')
    await steps(page, 2)
  })
  await test.step('7: split it again, and back with Ctrl+Z', async () => {
    await walk(page, 'thing/customer')
    await fromMenu('split')
    await expect(dialog(page, 'split')).toBeVisible()
    await to(page, '[data-split]')
    await expect(page.locator('[data-split]:focus')).toBeEnabled({ timeout: 30_000 })
    await press('Enter')
    await steps(page, 3)
    expect(await isLost(page)).toBe(false)
    await press('ControlOrMeta+z')
    await steps(page, 2)
  })
  await test.step('8: another name, in place', async () => {
    await walk(page, 'number/buyers')
    await fromMenu('name')
    await expect(page.locator('[data-name-title]:focus')).toHaveCount(1)
    // letters that are keys elsewhere are letters here
    await keyboard.type('All that are jolly? At last')
    await press('Enter')
    await steps(page, 3)
    await expect(page.locator('[data-map-picking]')).toHaveCount(0)
  })
  await test.step('9: its sentence, in the whole form', async () => {
    await walk(page, 'word/working-day')
    await fromMenu('change')
    const form = dialog(page, 'change')
    await expect(form).toBeVisible()
    await to(page, '[data-settings-dialog="map-change"] textarea')
    await press('ControlOrMeta+a')
    await keyboard.type('Monday to Friday.')
    await to(page, '[data-settings-dialog="map-change"] [type="submit"]')
    await press('Enter')
    await expect(form).toHaveCount(0)
    await steps(page, 4)
  })
  await test.step('10: a new word', async () => {
    await to(page, '[data-map-new]')
    await press('Enter')
    await downTo('[data-entry-new="word"]')
    await press('Enter')
    const form = dialog(page, 'new')
    await expect(form).toBeVisible()
    await to(page, '[data-settings-dialog="map-new"] input[type="text"], [data-settings-dialog="map-new"] input:not([type])')
    await keyboard.type('Letter')
    await to(page, '[data-settings-dialog="map-new"] textarea')
    await keyboard.type('What we send on paper.')
    await to(page, '[data-settings-dialog="map-new"] [type="submit"]')
    await press('Enter')
    await expect(form).toHaveCount(0)
    await steps(page, 5)
  })
  await test.step('11: taken out, and the focus goes to what stands near', async () => {
    await walk(page, 'word/takings')
    await fromMenu('out')
    await steps(page, 6)
    await expect(box(page, 'word/takings')).toHaveCount(0)
    await expect.poll(() => focused(page)).not.toBeNull()
  })
  await test.step('12 and 13: back and forward', async () => {
    await press('ControlOrMeta+z')
    await steps(page, 5)
    await expect(box(page, 'word/takings')).toHaveCount(1)
    await press('ControlOrMeta+Shift+z')
    await steps(page, 6)
  })
  await test.step('14: saved as one version', async () => {
    await to(page, '[data-desk-save]')
    await press('Enter')
    await expect(changes(page).locator('[data-changes-saved]')).toBeVisible({ timeout: 20_000 })
    expect(await versionOf(page, org)).toBe(before + 1)
    expect((await readEntry(page, org, 'number/buyers')).title).toBe('All that are jolly? At last')
    expect((await readEntry(page, org, 'thing/customer')).state).toBe('approved')
    expect((await readEntry(page, org, 'link/brings-all')).state).toBe('approved')
    expect(await isLost(page)).toBe(false)
  })
})

test('no key does what somebody may not do, and what they may not see is not read out to them', async ({ page, browser, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'admin@acme.test', 'admin')
  await propose(page, org)
  const LETTERS = ['l', 'j', 'm', 'a', 'r', 'Alt+ArrowRight', 'ControlOrMeta+z'] as const
  const CHANGING = '[data-map-picking], [role="menu"], [role="dialog"], [data-settings-dialog], [data-desk-count], [data-proposal], [data-proposals]'
  /** Everything that is sent and is no question. That somebody looks at an entry is told to the others, and changes nothing. */
  const sent = (on: Page): string[] => {
    const all: string[] = []
    on.on('request', (request) => { if (request.method() !== 'GET' && /company-map/.test(request.url()) && !/looking/.test(request.url())) all.push(`${request.method()} ${new URL(request.url()).pathname}`) })
    return all
  }
  await asOther(browser, org, 'viewer@acme.test', async (victor) => {
    const asked = sent(victor)
    // he may ask neither of the two systems: the one word that somebody knows is all that there is, also for who only hears
    expect(await victor.locator('[data-stop]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.stop))).toEqual(['word/working-day'])
    const heard = async (): Promise<string> => victor.evaluate(() => [document.querySelector('[data-company-map]')!.textContent, ...[...document.querySelectorAll('[data-company-map] [aria-label], [data-company-map] [title]')].map((one) => `${one.getAttribute('aria-label')} ${one.getAttribute('title')}`)].join('\n'))
    const THEIRS = /Buyer|Shop order|Parcel|Client|Ticket|Turnover|Takings|support|was bought by|wait/
    expect(await heard()).not.toMatch(THEIRS)
    await box(victor, 'word/working-day').focus()
    for (const key of LETTERS) await victor.keyboard.press(key)
    await expect(victor.locator(CHANGING)).toHaveCount(0)
    await expect(victor.locator('[data-map-keys]')).toBeVisible()
    expect(await victor.locator('[data-key-of]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.keyOf))).toEqual(['next', 'open', 'list', 'nearest', 'zoom', 'back', 'this'])
    // somebody else changes what is not for him, and then what is. It counts when another person has approved it
    await openGraph(page, org)
    await asOther(browser, org, 'admin@acme.test', async (adam) => {
      for (const [key, name] of [['word/takings', 'Takings of the till'], ['word/working-day', 'Day of work']] as const) {
        await rename(page, key, name)
        await save(page).click()
        await expect(changes(page).locator('[data-changes-saved]')).toBeVisible({ timeout: 20_000 })
        await approveAll(adam, org, [key])
        if (key === 'word/working-day') continue
        await victor.evaluate(() => new Promise((done) => setTimeout(done, 3_500)))
        await expect(victor.locator('[data-said-changes]')).toHaveText('')
      }
    })
    await expect(victor.locator('[data-said-changes]')).toContainText('Day of work', { timeout: 20_000 })
    expect(await heard()).not.toMatch(THEIRS)
    expect(asked).toEqual([])
  })
  // who may write and not approve: the keys that change are there, and A and R do nothing
  await asOther(browser, org, 'editor@acme.test', async (eddie) => {
    const asked = sent(eddie)
    await box(eddie, 'thing/customer').focus()
    for (const key of ['a', 'r'] as const) await eddie.keyboard.press(key)
    await expect(eddie.locator(`[data-decide], [data-open="reject"], [data-proposals]`)).toHaveCount(0)
    await expect(eddie.locator('[data-key-of="decide"]')).toHaveCount(0)
    await expect(eddie.locator('[data-key-of="link"]')).toHaveCount(1)
    await eddie.keyboard.press('j')
    await expect(eddie.locator('[data-map-picking="join"]')).toBeVisible()
    expect(asked).toEqual([])
  })
})

/** By touch, as on a phone. */
async function byThumb(page: Page, path: string, use: (phone: Page) => Promise<void>): Promise<void> {
  const context = await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(test.info().project.name === 'firefox' ? {} : { isMobile: true }), storageState: await page.context().storageState() })
  try {
    const phone = await context.newPage()
    await phone.goto(path)
    await expect(phone.locator('[data-map-around]')).toBeVisible({ timeout: 30_000 })
    await use(phone)
  } finally { await context.close() }
}
/** As long as a person needs at least to see what has come. */
const aMoment = (phone: Page) => phone.evaluate(() => new Promise((done) => setTimeout(done, 650)))
/** Everything can be hit with a thumb, nothing is cut and nothing scrolls sideways. */
const holds = async (phone: Page, what: string): Promise<void> => {
  expect(Object.fromEntries(Object.entries(await onPhone(phone)).filter(([, all]) => (all as string[]).length > 0)), what).toEqual({})
  for (const colorScheme of ['dark', 'light'] as const) {
    await phone.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(phone)
  }
}

test('with a thumb: a link and one thing out of two with two presses each, one step back, and Save', async ({ page, org }) => {
  const before = await versionOf(page, org)
  await byThumb(page, graphPath(org, 'entry=object/parcel'), async (phone) => {
    const row = (key: string) => phone.locator(`[data-list-row="${key}"]`)
    const act = async (name: string): Promise<void> => {
      await phone.locator('[data-entry-acts]').tap()
      await phone.locator(`[role="menu"] [data-entry-act="${name}"]`).tap()
    }
    await expect(phone.locator('[data-map-around]')).toHaveAttribute('data-map-around', 'object/parcel')
    await act('link')
    await holds(phone, 'the other end of a link')
    await row('object/shop-order').tap()
    await expect(dialog(phone, 'link').locator('[data-link-tried]')).toHaveAttribute('data-link-tried', '1.000', { timeout: 30_000 })
    await phone.locator('[data-link-word]').fill('brings all')
    await holds(phone, 'the link')
    await dialog(phone, 'link').locator('[type="submit"]').tap()
    await steps(phone, 1)
    await expect(phone.locator('[data-around-box="object/shop-order"]')).toBeVisible()
    await holds(phone, 'what is not saved')
    // what was pressed goes to the middle
    await phone.locator('[data-map-find]').fill('client')
    await phone.locator('[data-found="object/client"]').tap()
    await expect(phone.locator('[data-map-around]')).toHaveAttribute('data-map-around', 'object/client')
    await act('join')
    // turning the phone in the middle of it leaves everything as it is
    await phone.setViewportSize({ width: 844, height: 390 })
    await expect(phone.locator('[data-map-picking="join"]')).toBeVisible()
    await phone.setViewportSize({ width: 390, height: 844 })
    await row('object/buyer').tap()
    await expect(dialog(phone, 'join').locator('[data-join-tried]')).toHaveAttribute('data-join-tried', KNOWN, { timeout: 30_000 })
    await phone.locator('[data-join-name]').fill('Customer')
    await phone.setViewportSize({ width: 844, height: 390 })
    await expect(phone.locator('[data-join-name]')).toHaveValue('Customer')
    await phone.setViewportSize({ width: 390, height: 844 })
    await expect(phone.locator('[data-join-name]')).toHaveValue('Customer')
    await dialog(phone, 'join').locator('[type="submit"]').tap()
    await steps(phone, 2)
    await expect(phone.locator('[data-map-around]')).toHaveAttribute('data-map-around', 'thing/customer')
    await phone.locator('[data-desk-undo]').tap()
    await steps(phone, 1)
    await phone.locator('[data-desk-redo]').tap()
    await steps(phone, 2)
    await save(phone).tap()
    await expect(changes(phone).locator('[data-changes-saved]')).toBeVisible({ timeout: 20_000 })
  })
  expect(await versionOf(page, org)).toBe(before + 1)
  expect((await readEntry(page, org, 'link/brings-all')).state).toBe('approved')
  expect((await readEntry(page, org, 'thing/customer')).state).toBe('approved')
})

test('with a thumb: five proposals, one after the other', async ({ page, org }) => {
  await propose(page, org)
  await byThumb(page, graphPath(org), async (phone) => {
    // as somebody sees the page at 400 %: its head goes away with the rest, and leaves the room to the map
    await phone.setViewportSize({ width: 320, height: 256 })
    const room = phone.locator('[data-company-map]')
    expect(await room.evaluate((one) => one.clientHeight)).toBeGreaterThan(140)
    await phone.locator('[data-around-middle] [data-stop]').scrollIntoViewIfNeeded()
    await expect(phone.locator('[data-map-tab="graph"]')).not.toBeInViewport()
    await expect(phone.locator('[data-around-middle]')).toBeInViewport()
    await phone.setViewportSize({ width: 390, height: 844 })
    await expect(phone.locator('[data-map-tab="graph"]')).toBeInViewport()
    // the same as a list: a thumb hits all of a row, and not only the name in it
    await phone.locator('[data-map-as="list"]').tap()
    const row = phone.locator('[data-list-row="object/buyer"]')
    await row.scrollIntoViewIfNeeded()
    const size = (await row.boundingBox())!
    await row.tap({ position: { x: size.width - 12, y: size.height - 6 } })
    await expect(phone.locator('[data-map-entry="object/buyer"]')).toBeVisible()
    await holds(phone, 'the list with an open entry')
    // the links of its sentences are words in a text, and still high enough for a thumb
    const links = await phone.locator('[data-map-entry] li a').evaluateAll((all) => all.map((one) => Math.min(...[...one.getClientRects()].map(({ height }) => height))))
    expect(links.length).toBeGreaterThan(1)
    for (const height of links) expect(height).toBeGreaterThanOrEqual(30)
    await phone.locator('[data-map-entry] button[aria-label^="Close"]').tap()
    await phone.locator('[data-map-as="graph"]').tap()
    await expect(phone.locator('[data-map-around]')).toBeVisible()
    // two presses so close to each other are one double press for a phone, and the second one is no press by itself
    await aMoment(phone)
    await expect(phone.locator('[data-open-proposals]')).toHaveAttribute('data-open-proposals', String(PROPOSALS.length))
    await phone.locator('[data-open-proposals]').tap()
    await holds(phone, 'the list')
    await list(phone).locator('[data-proposal-open]').first().tap()
    const done: string[] = []
    for (let n = 0; n < 5; n++) {
      const key = (await proposal(phone).getAttribute('data-proposal'))!
      expect(done).not.toContain(key)
      // what is decided stands in the middle, with what it goes with
      if (n === 0) await holds(phone, 'the first one')
      await expect(proposal(phone).locator('[data-decide="approve"]')).toBeEnabled({ timeout: 15_000 })
      // a press that comes right after the last one was meant for that one, so it is left out. A person reads first
      await aMoment(phone)
      await proposal(phone).locator('[data-decide="approve"]').tap()
      await expect(proposal(phone)).not.toHaveAttribute('data-proposal', key)
      done.push(key)
    }
    for (const key of done) expect((await readEntry(page, org, key)).state, key).toBe('approved')
  })
})
