/**
 * UIK-4 on the local stack: the rows of one line, on the first page that has them, Questions for people with the new screens on (a fresh
 * organisation per test).
 *
 * - What a row could do before is in its menu: by pointer, by the right button and by keyboard; what it does changes the list.
 * - Choosing three with Shift, sending them in one step, letting go with Escape.
 * - A server that is slow or refuses, and a colleague who deletes the row whose menu is open.
 * - 500 rows, as many sets as a project can have: how soon they show, how many nodes the page has, no white gaps while it scrolls; 20 rows and
 *   more on a screen of 900 pixels. (2,000 rows: `src/specs/__tests__/row-list.browser.test.ts`.)
 * - A finger, 390 and 320 pixels, the zoom of 200 %, light and dark. With the new screens off the page is as before.
 */
import type { Browser, Locator, Page } from '@playwright/test'
import type { QuestionSetSummary } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { closeMenu } from '../support/menu.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const MIA = 'member@acme.test'
const LONG = `${'Until when may an order be changed by somebody of the warehouse? '.repeat(5)}`.slice(0, 200)

test.skip(!localStack(), NEEDS_LOCAL_STACK)

const row = (page: Page, title: string) => page.locator('[data-row]', { has: page.locator('[data-row-stop="name"]', { hasText: title }) })
const menuOf = (page: Page, title: string) => row(page, title).locator('[data-row-menu]')
const entry = (page: Page, action: string) => page.locator(`[role="menuitem"][data-row-action="${action}"]`)
const chosen = (page: Page) => page.locator('[data-row-choose]:checked')
const said = (page: Page) => page.locator('[data-set-said]')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const day = (inDays: number) => new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10)
const part = (page: Page, name: 'unsent' | 'open' | 'closed') => page.locator(`[data-set-part="${name}"] [data-row]`)
const noSidewaysScroll = (page: Page) =>
  expect.poll(() => page.evaluate(() => [document.documentElement, document.getElementById('main')!].map((el) => el.scrollWidth - el.clientWidth).filter((n) => n > 1))).toEqual([])

interface Shop {
  team: SpecsTeam
  path: string
  sets: Record<string, string>
  params: { orgId: string; projectId: string }
}

/** Six sets that are not sent, one that Mia is asked, and one that is closed. */
async function shop(team: SpecsTeam, key: string): Promise<Shop> {
  const project = await createProject(team, { name: 'Wine shop', key })
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  const sets: Record<string, string> = {}
  for (const title of ['Orders for dispatch', 'Orders for sales', 'Payment', 'Returns', LONG, 'Stock', 'Delivery times', 'Vouchers']) {
    const { id, updatedAt } = await client.call('specs.questionSets.create', {
      params,
      body: { title, forRole: 'Dispatch', questions: [{ kind: 'choice', text: `What about ${title.slice(0, 40)}?`, options: ['Yes', 'No'] }], people: [{ userId: userIdOf(team, MIA) }], dueOn: day(7) },
    })
    sets[title] = id
    if (title === 'Delivery times' || title === 'Vouchers') await client.call('specs.questionSets.send', { params, body: { sets: [{ id, updatedAt }] } })
    if (title === 'Vouchers') await client.call('specs.questionSets.close', { params: { ...params, setId: id } })
  }
  return { team, params, sets, path: `${specsPaths.project(team.orgSlug, project.key)}/question-sets` }
}

/** The page with the new screens, which it has once the switch has reached the server's memory. */
async function open(page: Page, { team, path }: Pick<Shop, 'team' | 'path'>): Promise<void> {
  await expect(async () => {
    await openShown(page, team, path, page.locator('[data-question-sets="ready"]'))
    await expect(page.locator('[data-set-rows]')).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 60_000 })
}

test('each action of a set is in the menu of its row, by pointer and by keyboard, and the row follows', async ({ browser, page, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const at = await shop(team, 'LR')

  await test.step('with the new screens off the page is as before', async () => {
    await setNewScreens(team, false)
    await openShown(page, team, at.path, page.locator('[data-set-row]').first())
    await expect(page.locator('[data-set-row]')).toHaveCount(8)
    await expect(page.locator('[data-row-list], [data-row-menu]')).toHaveCount(0)
  })
  await setNewScreens(team, true)
  await open(page, at)

  await test.step('one quiet line for each, and the menu shows when somebody is at the row', async () => {
    await expect(part(page, 'unsent')).toHaveCount(6)
    await expect(part(page, 'open')).toHaveCount(1)
    await expect(part(page, 'closed')).toHaveCount(1)
    for (const box of await page.locator('[data-row]').evaluateAll((rows) => rows.map((r) => Math.round(r.getBoundingClientRect().height)))) expect(box).toBe(32)
    await page.mouse.move(0, 0)
    await expect(menuOf(page, 'Payment')).toHaveCSS('opacity', '0')
    await row(page, 'Payment').hover()
    await expect(menuOf(page, 'Payment')).toHaveCSS('opacity', '1')
    await expect(menuOf(page, 'Payment')).toHaveAccessibleName(en('specs.rows.menuOf', { name: 'Payment' }))
    // what is cut can be read whole
    await row(page, LONG.slice(0, 40)).locator('[data-row-stop="name"]').hover()
    await expect(row(page, LONG.slice(0, 40)).locator('[data-row-stop="name"]')).toHaveAttribute('title', LONG)
  })

  await test.step('the menus have what the page of a set offers', async () => {
    const has = async (title: string, actions: string[]) => {
      await row(page, title).hover()
      await menuOf(page, title).click()
      await expect.poll(() => page.locator('[role="menuitem"]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.rowAction))).toEqual(actions)
      await closeMenu(page.locator('[role="menu"]'))
      await expect(menuOf(page, title)).toBeFocused()
    }
    await has('Payment', ['open', 'send', 'copy', 'delete', 'new-tab'])
    await has('Delivery times', ['open', 'answers', 'copy', 'close', 'new-tab'])
    await has('Vouchers', ['open', 'answers', 'copy', 'new-tab'])
  })

  await test.step('delete: the row is gone, and the focus is still in the list', async () => {
    const place = (await row(page, 'Stock').boundingBox())!
    await page.mouse.click(place.x + 300, place.y + 12, { button: 'right' })
    // the menu is at the pointer, and the button that opened it chose nothing in it
    await expect(entry(page, 'delete')).toBeVisible()
    const menu = (await page.locator('[role="menu"]').boundingBox())!
    expect(Math.abs(menu.x - place.x - 300)).toBeLessThan(6)
    await entry(page, 'delete').click()
    await expect(dialog(page, 'delete-question-set')).toContainText('Stock')
    await dialog(page, 'delete-question-set').getByRole('button', { name: en('specs.questionSets.remove.open') }).click()
    await expect(row(page, 'Stock')).toHaveCount(0)
    await expect(said(page)).toHaveText(en('specs.questionSets.said.deleted', { title: 'Stock' }))
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-row-list]') !== null)).toBe(true)
  })

  await test.step('send one by keyboard only: it moves to the ones people answer', async () => {
    await row(page, 'Orders for dispatch').locator('[data-row-stop="name"]').focus()
    await page.keyboard.press('ArrowUp')
    await expect(row(page, 'Orders for sales').locator('[data-row-stop="name"]')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(entry(page, 'open')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(entry(page, 'send')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog(page, 'send-question-sets')).toContainText('Orders for sales')
    await dialog(page, 'send-question-sets').locator('[data-set-send-confirm]').press('Enter')
    await expect(part(page, 'open')).toHaveCount(2)
    await expect(part(page, 'unsent')).toHaveCount(4)
  })

  await test.step('close one: it is among the closed ones', async () => {
    await row(page, 'Delivery times').hover()
    await menuOf(page, 'Delivery times').click()
    await entry(page, 'close').click()
    await expect(dialog(page, 'close-question-set')).toContainText(en('specs.questionSets.close.missing'))
    await dialog(page, 'close-question-set').getByRole('button', { name: en('specs.questionSets.close.open') }).click()
    await expect(part(page, 'closed')).toHaveCount(2)
  })

  await test.step('the name opens the set, the menu its answers and a copy; the way back has the list again', async () => {
    await row(page, 'Payment').click({ position: { x: 400, y: 12 } })
    await expect(page.locator('[data-set-editor="draft"]')).toBeVisible()
    await page.goBack()
    await row(page, 'Vouchers').hover()
    await menuOf(page, 'Vouchers').click()
    await entry(page, 'answers').click()
    await expect(page).toHaveURL(/\/question-sets\/answers\?/)
    await page.goBack()
    await row(page, 'Vouchers').hover()
    await menuOf(page, 'Vouchers').click()
    const [tab] = await Promise.all([page.context().waitForEvent('page'), entry(page, 'new-tab').click()])
    await expect(tab.locator('[data-sent-set="closed"]')).toBeVisible()
    await tab.close()
    await row(page, 'Vouchers').hover()
    await menuOf(page, 'Vouchers').click()
    await entry(page, 'copy').click()
    await expect(page.locator('[data-set-editor="new"]')).toBeVisible()
  })

  await test.step('light and dark, 1280 and 1440, and the zoom of 200 %: nothing is cut or out of reach', async () => {
    await open(page, at)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expect(page.locator('html')).toHaveClass(new RegExp(`(^| )${colorScheme}( |$)`))
      for (const width of [1440, 1280, 640]) {
        await page.setViewportSize({ width, height: 800 })
        await row(page, 'Payment').hover()
        await noSidewaysScroll(page)
      }
      await menuOf(page, 'Payment').click()
      await expect(entry(page, 'open')).toBeVisible()
      await expectNoSeriousViolations(page)
      await closeMenu(page.locator('[role="menu"]'))
    }
  })
})

test('choosing with Shift, sending together, a slow answer, a refusal, and a colleague who was faster', async ({ browser, page, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const at = await shop(team, 'LS')
  await setNewScreens(team, true)
  await open(page, at)

  await test.step('three with Shift, said to a screen reader, and let go with Escape', async () => {
    const titles = await part(page, 'unsent').locator('[data-row-stop="name"]').allTextContents()
    await row(page, titles[1]!).hover()
    await row(page, titles[1]!).locator('[data-row-choose]').click()
    await row(page, titles[3]!).locator('[data-row-choose]').click({ modifiers: ['Shift'] })
    await expect(chosen(page)).toHaveCount(3)
    await expect(page.locator('[data-rows-said]').first()).toHaveText(en('specs.rows.chosen_other', { count: 3 }))
    await expect(page.locator('[data-sets-send]')).toHaveText(en('specs.questionSets.send.chosen_other', { count: 3 }))
    await row(page, titles[3]!).locator('[data-row-stop="name"]').focus()
    await page.keyboard.press('Escape')
    await expect(chosen(page)).toHaveCount(0)
    await expect(page.locator('[data-sets-send]')).toHaveCount(0)
    // by keyboard: Space, and Space with Shift
    await page.keyboard.press('Home')
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Shift+Space')
    await expect(chosen(page)).toHaveCount(2)
  })

  await test.step('they go out in one step; the answer takes 3 seconds, and a second press does nothing', async () => {
    let asked = 0
    const sending = /\/question-sets\/send$/
    await page.route(sending, async (route) => {
      asked += 1
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue()
    })
    await page.locator('[data-sets-send]').click()
    await dialog(page, 'send-question-sets').locator('[data-set-send-confirm]').dblclick()
    await expect(dialog(page, 'send-question-sets').locator('[data-set-send-confirm]')).toHaveText(en('specs.questionSets.send.busy'))
    await expect(part(page, 'open')).toHaveCount(3, { timeout: 15_000 })
    expect(asked).toBe(1)
    await expect(chosen(page)).toHaveCount(0)
    await expect(page.locator('[data-set-heading]')).toBeFocused()
    await page.unroute(sending)
  })

  await test.step('a refusal says why, and the row is as it was', async () => {
    team.owner.consoleGuard.allow(/status of 503/)
    await page.route(/\/question-sets\/[0-9a-f-]{36}$/, (route) => (route.request().method() === 'DELETE' ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r-1' } } }) : route.continue()))
    const [title] = await part(page, 'unsent').locator('[data-row-stop="name"]').allTextContents()
    await row(page, title!).hover()
    await menuOf(page, title!).click()
    await entry(page, 'delete').click()
    const remove = dialog(page, 'delete-question-set')
    await remove.getByRole('button', { name: en('specs.questionSets.remove.open') }).click()
    await expect(remove.locator('[role="alert"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(remove).toHaveCount(0)
    await expect(row(page, title!)).toBeVisible()
    await expect(menuOf(page, title!)).toBeFocused()
    await page.unrouteAll()
  })

  await test.step('a colleague deletes the row whose menu is open: the menu closes, the next row has the focus', async () => {
    const titles = await part(page, 'unsent').locator('[data-row-stop="name"]').allTextContents()
    await row(page, titles[0]!).hover()
    await menuOf(page, titles[0]!).click()
    await expect(entry(page, 'open')).toBeVisible()
    const id = await row(page, titles[0]!).getAttribute('data-row')
    await clientOf(team).call('specs.questionSets.delete', { params: { ...at.params, setId: id! } })
    await expect(row(page, titles[0]!)).toHaveCount(0, { timeout: 15_000 })
    await expect(page.locator('[role="menu"]')).toHaveCount(0)
    await expect(row(page, titles[1]!).locator('[data-row-stop="name"]')).toBeFocused()
  })

  await test.step('a second tab and a reload show the same', async () => {
    const other = await page.context().newPage()
    await open(other, at)
    const titles = (p: Page) => p.locator('[data-row-stop="name"]').allTextContents()
    expect(await titles(other)).toEqual(await titles(page))
    await other.close()
    await reloadShown(page, team, page.locator('[data-set-rows]'))
    await expect(chosen(page)).toHaveCount(0)
  })
})

const summary = (n: number): QuestionSetSummary => ({
  id: `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`, state: 'draft', title: `Questions number ${n}`, forRole: 'Dispatch', dueOn: day(7), questions: 3, people: 2, done: 0, answers: 0, asked: 0,
  gaps: [], createdByName: 'Olivia Owner', sentByName: null, sentAt: null, closed: null, updatedAt: '2026-12-23T09:00:00.000Z',
})

/** The page with this many sets, which the server never had. */
async function openMany(page: Page, at: Pick<Shop, 'team' | 'path'>, count: number): Promise<void> {
  await page.route(/\/question-sets$/, (route) => (route.request().method() === 'GET' && route.request().resourceType() !== 'document' ? route.fulfill({ json: { items: Array.from({ length: count }, (_, n) => summary(n + 1)), outside: 'yes', toSettle: 0, documents: [] } }) : route.continue()))
  await open(page, at)
}

test('500 rows open at once, stay under 6,000 nodes and scroll without white gaps', async ({ browser, page, specsTeam }, info) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Long lists', key: 'LL' })
  const at = { team, path: `${specsPaths.project(team.orgSlug, project.key)}/question-sets` }
  await setNewScreens(team, true)
  await page.setViewportSize({ width: 1440, height: 900 })

  await openMany(page, at, 40)
  const visible = () => page.locator('[data-row]').evaluateAll((rows) => rows.filter((r) => { const { top, bottom } = r.getBoundingClientRect(); return top >= document.getElementById('main')!.getBoundingClientRect().top && bottom <= innerHeight }).length)
  const [atFirst] = [await visible(), await page.locator('[data-row-list]').evaluate((list) => list.scrollIntoView({ block: 'start' }))]
  const fit = await visible()
  // the head of a project takes 180 pixels until the new menu (SHL-1) is there
  expect(atFirst).toBeGreaterThanOrEqual(19)
  expect(fit).toBeGreaterThanOrEqual(20)
  await page.unrouteAll()

  // From the moment the page has the answer until the rows are painted
  await page.addInitScript(() => {
    const read = Response.prototype.text
    const json = Response.prototype.json
    const mark = (response: Response) => { if (/\/question-sets$/.test(response.url)) performance.mark('sets') }
    Response.prototype.text = function text() { return read.call(this).then((body) => { mark(this); return body }) }
    Response.prototype.json = function parsed() { return json.call(this).then((body) => { mark(this); return body }) }
    new MutationObserver((_, observer) => {
      if (document.querySelectorAll('[data-row]').length < 10 || performance.getEntriesByName('sets').length === 0) return
      observer.disconnect()
      requestAnimationFrame(() => setTimeout(() => performance.measure('rows', { start: performance.getEntriesByName('sets').at(-1)!.startTime })))
    }).observe(document, { childList: true, subtree: true })
  })
  const times: number[] = []
  for (let n = 0; n < 3; n++) {
    await openMany(page, at, 500)
    times.push(await page.waitForFunction(() => performance.getEntriesByName('rows')[0]?.duration).then((handle) => handle.jsonValue() as Promise<number>))
    await page.unrouteAll()
  }
  const nodes = await page.evaluate(() => document.getElementsByTagName('*').length)
  info.annotations.push({ type: 'measured', description: `rows visible ${atFirst}, scrolled to the list ${fit}; 500 rows shown after ${times.map(Math.round).join(', ')} ms; ${nodes} nodes` })
  expect(Math.min(...times)).toBeLessThan(300)
  expect(nodes).toBeLessThan(6_000)

  const list = page.locator('#main')
  /** How many places down the middle of the window show no row, looked at in each frame while it scrolls. */
  const gaps = await list.evaluate(async (main) => {
    let empty = 0
    for (let step = 1; step <= 40; step++) {
      main.scrollTop = 400 + step * 370
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
      const { left, top, height, width } = main.getBoundingClientRect()
      for (const part of [0.1, 0.3, 0.5, 0.7, 0.9]) if (!document.elementFromPoint(left + width / 2, top + height * part)?.closest('[data-row]')) empty += 1
    }
    return empty
  })
  expect(gaps).toBe(0)
  await page.locator('[data-row-stop="name"][tabindex="0"]').focus()
  await page.keyboard.press('End')
  await expect(row(page, 'Questions number 500').locator('[data-row-stop="name"]')).toBeInViewport()
  await expect(row(page, 'Questions number 500')).toHaveAttribute('aria-posinset', '500')
  await page.keyboard.press('Home')
  await expect(row(page, 'Questions number 1').first().locator('[data-row-stop="name"]')).toBeInViewport()
})

/** The person of `page` with a phone in the hand. */
async function phoneOf(page: Page, browser: Browser, width: number): Promise<Page> {
  const isMobile = browser.browserType().name() === 'firefox' ? undefined : true
  const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width, height: 780 }, hasTouch: true, isMobile, baseURL: test.info().project.use.baseURL })
  return context.newPage()
}

test('with a finger the menu is always there and large enough, at 390 and at 320 pixels', async ({ browser, page, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const at = await shop(team, 'LP')
  await setNewScreens(team, true)
  const size = (target: Locator) => target.evaluate((element) => { const { width, height } = element.getBoundingClientRect(); return { width, height } })
  for (const width of [390, 320]) {
    const phone = await phoneOf(page, browser, width)
    await open(phone, at)
    await noSidewaysScroll(phone)
    for (const title of ['Payment', LONG.slice(0, 40), 'Delivery times']) {
      await expect(menuOf(phone, title)).toHaveCSS('opacity', '1')
      const button = await size(menuOf(phone, title))
      expect(button.width).toBeGreaterThanOrEqual(40)
      expect(button.height).toBeGreaterThanOrEqual(40)
      expect((await size(row(phone, title))).height).toBeGreaterThanOrEqual(40)
      await expect(row(phone, title).locator('[data-row-stop="name"]')).toBeVisible()
    }
    await menuOf(phone, 'Payment').tap()
    for (const action of ['open', 'send', 'copy', 'delete']) expect((await size(entry(phone, action))).height).toBeGreaterThanOrEqual(40)
    await noSidewaysScroll(phone)
    await expectNoSeriousViolations(phone)
    await entry(phone, 'delete').tap()
    await expect(dialog(phone, 'delete-question-set')).toBeVisible()
    await phone.keyboard.press('Escape')
    // the box chooses, it does not open the set
    await row(phone, 'Payment').locator('[data-row-choose]').tap()
    await expect(chosen(phone)).toHaveCount(1)
    await holds(() => phone.locator('[data-set-rows]').count(), 1, 300)
    await phone.context().close()
  }
})
