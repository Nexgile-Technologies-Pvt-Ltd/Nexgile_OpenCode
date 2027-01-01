/**
 * The short tours of Studio (LIB-5, docs/agents/tours.md) on the local stack, behind `studio.gaps.lib`. Whoever takes them is new: an offer comes once to a person.
 *
 * - Every tour from its offer to its end, with the buttons of the card and by doing what it says: each step has its place on the page.
 * - Left at step 3 and gone on with from Help, in another browser. Two windows, a reload, back and forward, a window that changes its size.
 * - It never comes a second time, over a dialog, over words that are not saved, or when the service cannot keep that it was offered.
 * - Somebody without the right, the switch off, answers that take 5 seconds, a project that is gone.
 * - The keyboard, what is read out, axe in both themes, 390 and 320 px, 200 percent.
 *
 * What the service keeps, for whom, is in apps/platform-api/src/studio/tours/__tests__/tours.integration.ts, and each rule of the guide in
 * packages/ui/src/components/tour/__tests__.
 */
import type { APIRequestContext, Browser, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { READY } from '@nexgile/agent-spec/app-store'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { type AddMember, expect, signedInRequestContext, signInAs, test as base, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { TOURS } from '../../src/studio/tours/tours.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { withoutOurs } from './support/test-runtime.ts'
import { REAL_AREA, tryArea, TryRuntime } from './support/tries.ts'

type Press = 'start' | 'later' | 'never' | 'back' | 'next' | 'done' | 'goOn' | 'close'
const card = (page: Page, kind?: 'offer' | 'step' | 'away') => page.locator(kind ? `[data-tour-card="${kind}"]` : '[data-tour-card]')
const button = (page: Page, name: Press) => card(page).locator(`[data-tour-press="${name}"]`)
const press = (page: Page, name: Press) => button(page, name).click()
const place = (page: Page): Locator => page.locator('[data-tour-place]')
const heard = (page: Page) => page.locator('[data-tour-heard]')
const home = (org: TestOrg) => `/o/${org.slug}/studio`
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const inHelp = (page: Page, tour: 'first_project' | 'chat') => page.locator(`[data-help-entry="tour-${tour}"]`)

/** The step is there with its place, of which the card hides nothing. */
async function at(page: Page, tour: 'first_project' | 'chat', id: string, hides = 0.35): Promise<void> {
  const steps = TOURS.find((one) => one.id === tour)!.steps.map((step) => step.id as string)
  await expect(page.locator(`[data-tour-step="${id}"]`), `step ${id}`).toBeVisible({ timeout: 20_000 })
  await expect(card(page).getByRole('heading')).toHaveText(`${steps.indexOf(id) + 1} of ${steps.length} · ${en(tour === 'chat' ? 'studio.tours.chat.title' : 'studio.tours.first.title')}`)
  await expect(place(page), `the place of ${id}`).toHaveCount(1)
  await expect(place(page)).toBeInViewport()
  await expect.poll(() => covered(page), { message: `the card on the place of ${id}` }).toBeLessThan(hides)
}
/** How much of the place the card lies on, from 0 to 1. */
const covered = (page: Page): Promise<number> => page.evaluate(() => {
  const [a, b] = ['[data-tour-place]', '[data-tour-card]'].map((one) => document.querySelector(one)?.getBoundingClientRect())
  if (!a || !b) return 1
  const across = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0)
  const down = Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top, 0)
  return (Math.max(0, across) * Math.max(0, down)) / (a.width * a.height)
})
/** Whoever scrolls gets each button and link of the page out from under the card, also the last ones: the card goes away only for the place of its step and for what has the focus. */
async function nothingStaysUnder(page: Page, id: string): Promise<void> {
  const under = await page.evaluate(() => {
    const lies = (one: Element): boolean => {
      const [a, b] = [one.getBoundingClientRect(), document.querySelector('[data-tour-card]')!.getBoundingClientRect()]
      const [x, y] = [(a.left + a.right) / 2, (a.top + a.bottom) / 2]
      return a.width > 1 && x > b.left && x < b.right && y > b.top && y < b.bottom
    }
    const scrolled = [...document.querySelectorAll('main, main *')].filter(({ scrollTop, scrollHeight, clientHeight }) => scrollTop > 0 || scrollHeight > clientHeight).map((one) => [one, one.scrollTop] as const)
    const stays = [...document.querySelectorAll<HTMLElement>('main a[href], main button:not([tabindex="-1"]), main input, main select, main summary')]
      .filter((one) => !one.closest('[data-tour-place]') && one.checkVisibility({ checkVisibilityCSS: true }))
      .filter((one) => ['center', 'start'].every((block) => (one.scrollIntoView({ block: block as ScrollLogicalPosition, behavior: 'instant' }), lies(one))))
      .map((one) => one.innerText || one.ariaLabel || one.outerHTML.slice(0, 120))
    for (const [one, top] of scrolled) one.scrollTop = top
    return stays
  })
  expect(under, `what stays under the card at the step ${id}`).toEqual([])
}
/** Whoever goes on with the keyboard sees what has the focus, also where the card has no room beside the place of its step. */
async function keyboardIsSeen(page: Page, id: string): Promise<void> {
  const isUnder = () => page.evaluate(() => {
    const [now, card] = [document.activeElement!, document.querySelector('[data-tour-card]')!]
    if (now === document.body || card.contains(now)) return null
    const [a, b] = [now.getBoundingClientRect(), card.getBoundingClientRect()]
    const [x, y] = [(Math.max(a.left, 0) + Math.min(a.right, innerWidth)) / 2, (Math.max(a.top, 0) + Math.min(a.bottom, innerHeight)) / 2]
    return x > b.left && x < b.right && y > b.top && y < b.bottom ? now.outerHTML.slice(0, 160) : null
  })
  for (let n = 1; n <= 25; n++) {
    await page.keyboard.press('Tab')
    await expect.poll(isUnder, { message: `what has the focus at the step ${id} after ${n} times Tab` }).toBeNull()
  }
}
async function openHelp(page: Page): Promise<void> {
  await page.locator('[data-help-menu]').click()
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

interface Fixtures {
  owner: APIRequestContext
  /** Somebody new in the organisation, at the start of Studio on `page`. */
  somebody(role?: 'editor' | 'viewer' | 'admin', path?: string): Promise<string>
}
const test = base.extend<Fixtures>({
  owner: async ({ page, org }, use) => {
    test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
    await openStudio(page.request, org, { tours: true })
    await setGaps(page.request, org, 'lib', true, { tours: true })
    const { request } = await signedInRequestContext(org.owner.email)
    await use(request)
    await page.goto('about:blank').catch(() => {})
    await setGaps(request, org, 'lib', false)
    await request.dispose()
    await signInAs(page, org.owner.email, '/unsubscribe')
    await leaveStudio(page, org)
  },
  somebody: async ({ page, org, addMember, owner: _ }, use) => {
    let people = 0
    await use(async (role = 'editor', path = home(org)) => {
      const email = `lib5-${test.info().workerIndex}-${Date.now().toString(36)}${(people += 1)}@example.test`
      await (addMember as AddMember)(org, email, role)
      await signInAs(page, email, path)
      return email
    })
  },
})
test.use({ actionTimeout: 15_000 })

async function elsewhere(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>, options: BrowserContextOptions = {}): Promise<void> {
  const context = await browser.newContext(options)
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    await use(page)
  } finally {
    await context.close()
  }
}
const withChat = async (owner: APIRequestContext, org: TestOrg) => {
  await setGaps(owner, org, 'cht', true)
  return { project: await makeProject(owner, org, 'Help desk', example('helpdesk')), runtime: await TryRuntime.connect(owner, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 }) }
}

test('the first project: offered once, walked with the buttons of the card, and found again under Help', async ({ page, org, somebody, owner }) => {
  test.slow()
  await TryRuntime.connect(owner, org, 'Berlin')
  await somebody()
  await expect(card(page, 'offer')).toBeVisible()
  await expect(card(page)).toContainText('6 short steps')
  await expect(heard(page)).toContainText(en('studio.tours.first.about'))
  await shot(page, '0-offer')
  await expectAccessible(page)
  await press(page, 'start')
  await at(page, 'first_project', 'home')
  await expect(button(page, 'back')).toHaveAttribute('aria-disabled', 'true')
  await shot(page, '1-home')
  await nothingStaysUnder(page, 'home')
  await press(page, 'next')
  await at(page, 'first_project', 'store')
  await expect(page).toHaveURL(new RegExp(`${home(org)}/store$`))
  await shot(page, '2-store')
  await nothingStaysUnder(page, 'store')
  await expectAccessible(page)
  await press(page, 'next')
  await at(page, 'first_project', 'look')
  await shot(page, '3-look')
  await nothingStaysUnder(page, 'look')

  // The project is made by the person: the tour only opens the window for it, and waits behind it
  await press(page, 'next')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await at(page, 'first_project', 'look')
  await expect(page.locator('[data-store-use]')).toBeFocused()
  await press(page, 'next')
  await page.getByRole('dialog').getByRole('button', { name: en('studio.projects.make') }).click()
  await at(page, 'first_project', 'picture')
  await shot(page, '4-picture')
  await expectAccessible(page)
  await press(page, 'next')
  await at(page, 'first_project', 'rules')
  await shot(page, '5-rules')
  await nothingStaysUnder(page, 'rules')
  await press(page, 'back')
  await at(page, 'first_project', 'picture')
  await press(page, 'next')
  await at(page, 'first_project', 'rules')
  await press(page, 'next')
  await at(page, 'first_project', 'try')
  await expect(card(page)).toContainText(en('studio.tours.first.try'))
  await shot(page, '6-try')
  await nothingStaysUnder(page, 'try')
  await expectAccessible(page)
  await press(page, 'done')
  await expect(card(page)).toHaveCount(0)
  await expect(place(page)).toHaveCount(0)

  // Not a second time
  await page.goto(home(org))
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await openHelp(page)
  await expect(inHelp(page, 'first_project')).toHaveText(en('studio.tours.help.first'))
  await expect(card(page)).toHaveCount(0)
  await inHelp(page, 'first_project').click()
  await at(page, 'first_project', 'home')
  await expect(button(page, 'next')).toBeFocused()
})

test('the first project: another one, by doing what the tour says, left at step 3 and gone on with from Help in another browser', async ({ page, org, somebody, browser }) => {
  test.slow()
  const other = READY.at(-1)!
  const email = await somebody()
  await press(page, 'start')
  await at(page, 'first_project', 'home')
  await page.locator('[data-studio-store-link]').click()
  await at(page, 'first_project', 'store')
  await page.locator(`[data-store-card="${other.id}"] [data-store-look-inside]`).click()
  await at(page, 'first_project', 'look')
  await press(page, 'close')
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('[data-store-use]'), 'the focus is not lost').toBeFocused()

  await elsewhere(browser, email, home(org), async (there) => {
    await withoutOurs(there)
    await expect(there.locator('[data-studio-home][data-ready]')).toBeVisible()
    await openHelp(there)
    await expect(card(there)).toHaveCount(0)
    await expect(inHelp(there, 'first_project')).toHaveText(en('studio.tours.help.firstGoOn'))
    await inHelp(there, 'first_project').click()
    await at(there, 'first_project', 'look')
    await expect(there.getByRole('heading', { level: 1, name: other.title })).toBeVisible()
    await there.locator('[data-store-use]').click()
    await there.getByRole('dialog').getByLabel(en('studio.projects.title')).fill('<b>Größe</b> 👋 مرحبا')
    await there.keyboard.press('Enter')
    await at(there, 'first_project', 'picture')
    await there.locator('[data-project-view="map"]').click()
    await at(there, 'first_project', 'rules')
    await there.locator('[data-project-view="try"]').click()
    // no Runtime is connected here, and the step says so
    await at(there, 'first_project', 'try')
    await expect(card(there)).toContainText(en('studio.tours.first.noRuntime'))
    await press(there, 'done')
  })
})

test('talk with an agent: all of its places, before and after a message', async ({ page, org, somebody, owner }) => {
  test.slow()
  const { project, runtime } = await withChat(owner, org)
  const chat = `${home(org)}/projects/${project.id}/try?chat=new`
  await somebody('editor', chat)
  await expect(card(page, 'offer')).toContainText(en('studio.tours.chat.about'))
  await press(page, 'start')
  for (const id of ['agent', 'who', 'where', 'models', 'write'] as const) {
    await at(page, 'chat', id)
    await shot(page, `chat-${id}`)
    if (id !== 'write') await press(page, 'next')
  }
  // The person does it, and what they do is theirs: the tour waits
  await page.locator('[data-chat-text]').fill('A customer sends something back. What are the rules?')
  await page.locator('[data-chat-text]').press('Enter')
  const [order] = await runtime.take(1)
  await runtime.tell(order!.id, { steps: [{ key: 'answer', kind: 'agent', state: 'done', endedAt: '2026-12-25T10:00:04.000Z', talk: { text: 'Within 30 days.', by: 'agent', sources: [], firstWordMs: 420, waitedMs: 0 } } as never], costUsd: '0.0121' })
  await runtime.end(order!.id, { result: { state: 'done', output: null, problem: null, costUsd: '0.0121', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:04.000Z' } })
  await expect(page.locator('[data-answer]').last()).toContainText('Within 30 days.')
  await at(page, 'chat', 'write')
  await press(page, 'next')
  await at(page, 'chat', 'told')
  await press(page, 'next')
  await at(page, 'chat', 'test')
  await expect(card(page)).toContainText(en('studio.tours.chat.test'))
  await expect(place(page).locator('[data-make-test]')).toBeVisible()
  await shot(page, 'chat-test')
  await expectAccessible(page)
  await press(page, 'done')
  await expect(card(page)).toHaveCount(0)

  // From the pictures of the project, Help leads to the start of a conversation
  await page.goto(`${home(org)}/projects/${project.id}`)
  await expect(page.locator('[data-studio-project][data-ready]')).toBeVisible()
  await openHelp(page)
  await inHelp(page, 'chat').click()
  await at(page, 'chat', 'agent')
  await expect(page).toHaveURL(new RegExp(`${home(org)}/projects/${project.id}/try\\?chat=new$`))
  await setGaps(owner, org, 'cht', false)
})

const KEPT = /\/api\/v1\/orgs\/[^/]+\/studio\/tours/
const isHome = (page: Page) => expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
/** Also not once the page has heard what the person has seen, and has looked at what is there. */
const noCard = async (page: Page, why = 'the card'): Promise<void> => {
  await holds(() => card(page).count(), 0, 1500, why)
}
/** From the offer to the page of a project that the person made on the way. */
async function toPicture(page: Page, title?: string): Promise<string> {
  await press(page, 'start')
  await at(page, 'first_project', 'home')
  await press(page, 'next')
  await at(page, 'first_project', 'store')
  await press(page, 'next')
  await at(page, 'first_project', 'look')
  await press(page, 'next')
  if (title !== undefined) await page.getByRole('dialog').getByLabel(en('studio.projects.title')).fill(title)
  await page.getByRole('dialog').getByRole('button', { name: en('studio.projects.make') }).click()
  await at(page, 'first_project', 'picture')
  return page.url()
}

test('on a phone of 390 and of 320 pixels, and zoomed to 200 percent: every step has its place, and nothing goes sideways', async ({ page, org, somebody, owner, browser }) => {
  test.slow()
  await TryRuntime.connect(owner, org, 'Berlin')
  const email = await somebody()
  await isHome(page)
  await press(page, 'later')
  await elsewhere(browser, email, home(org), async (phone) => {
    await openHelp(phone)
    await inHelp(phone, 'first_project').click()
    await at(phone, 'first_project', 'home')
    const sizes = async (id: string) => {
      // the card takes half of a window of 640 by 360, which is one of 1280 by 720 at 200 percent
      for (const [width, height] of [[640, 360], [320, 640], [390, 844]] as const) {
        await phone.setViewportSize({ width, height })
        await at(phone, 'first_project', id, 0.6)
        await expect(card(phone)).toBeInViewport({ ratio: 1 })
        await expectNoSidewaysScroll(phone, `${id} at ${width}`)
        await shot(phone, `first-${id}-${width}`)
      }
      for (const one of await card(phone).getByRole('button').all()) expect((await one.boundingBox())!.height, 'large enough for a thumb').toBeGreaterThanOrEqual(43.5)
      await keyboardIsSeen(phone, id)
      await expectAccessible(phone)
    }
    await sizes('home')
    await press(phone, 'next')
    await sizes('store')
    await press(phone, 'next')
    await sizes('look')
    await press(phone, 'next')
    await phone.getByRole('dialog').getByRole('button', { name: en('studio.projects.make') }).click()
    await sizes('picture')
    await press(phone, 'next')
    await sizes('rules')
    await press(phone, 'next')
    await sizes('try')
  }, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
})

test('the keyboard alone: F8 leads to the card and to the place, each step is read out once, the focus is never lost, and Escape closes it', async ({ page, somebody }) => {
  test.slow()
  await somebody()
  await expect(card(page, 'offer')).toBeVisible()
  await expect(card(page).locator(':focus'), 'it takes no focus by itself').toHaveCount(0)
  await expect(heard(page)).toContainText('F8')
  await page.keyboard.press('F8')
  await expect(button(page, 'start')).toBeFocused()
  await page.keyboard.press('Enter')
  await at(page, 'first_project', 'home')
  await expect(button(page, 'next')).toBeFocused()
  await expect(heard(page)).toContainText(en('studio.tours.first.home'))
  await page.keyboard.press('Enter')
  await at(page, 'first_project', 'store')
  await expect(button(page, 'next')).toBeFocused()
  await expect(heard(page)).toContainText('2 of 6')
  await page.keyboard.press('F8')
  await expect(page.locator('[data-tour-place]:focus, [data-tour-place] :focus')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await at(page, 'first_project', 'look')
  await page.keyboard.press('F8')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await at(page, 'first_project', 'look')
  await expect(page.locator('[data-store-use]')).toBeFocused()
  await page.keyboard.press('F8')
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
  await page.keyboard.press('F8')
  await expect(card(page)).toHaveCount(0)
})

test('somebody who may only look is offered nothing and nothing of it is in Help, and without the switch nothing is there for anybody', async ({ page, org, somebody, owner }) => {
  await somebody('viewer')
  await isHome(page)
  await noCard(page)
  await openHelp(page)
  await expect(page.locator('[data-help-entry^="tour-"]')).toHaveCount(0)

  await setGaps(owner, org, 'lib', false)
  const asked: string[] = []
  page.on('request', (request) => void (KEPT.test(new URL(request.url()).pathname) && asked.push(request.url())))
  await somebody('editor')
  await isHome(page)
  await noCard(page)
  await openHelp(page)
  await expect(page.locator('[data-help-menu]')).toBeVisible()
  await expect(page.locator('[data-help-entry^="tour-"]')).toHaveCount(0)
  expect(asked).toEqual([])
})

test('two windows, a reload, back and forward, a double press, and an address that wants to say something', async ({ page, org, somebody, context }) => {
  test.slow()
  await somebody('editor', `${home(org)}?tour=chat&step=%3Cb%3Eevil%3C/b%3E`)
  await expect(card(page, 'offer')).toContainText(en('studio.tours.first.about'))
  await expect(page.locator('body')).not.toContainText('evil')
  const two = await context.newPage()
  await two.goto(home(org))
  await isHome(two)
  await noCard(two, 'it was offered in the first window')
  await openHelp(two)
  await inHelp(two, 'first_project').click()
  await at(two, 'first_project', 'home')
  await expect(card(page), 'it is answered').toHaveCount(0)
  await button(two, 'next').dblclick()
  await at(two, 'first_project', 'store')
  await two.reload()
  await at(two, 'first_project', 'store')
  await two.goBack()
  await at(two, 'first_project', 'home')
  await two.goForward()
  await at(two, 'first_project', 'store')
  // a page that is not on the way
  await two.goto(`/o/${org.slug}/studio/runtimes`)
  await expect(card(two, 'away')).toContainText(en('studio.tours.said.away').replace('{{number}}', '2'))
  await press(two, 'goOn')
  await at(two, 'first_project', 'store')
  await two.close()
})

test('"Do not show this again" holds in another browser and for every tour, and Help still has them', async ({ page, org, somebody, owner, browser }) => {
  const { project } = await withChat(owner, org)
  const email = await somebody()
  await press(page, 'never')
  await expect(card(page)).toHaveCount(0)
  await elsewhere(browser, email, `${home(org)}/projects/${project.id}/try?chat=new`, async (there) => {
    await expect(there.locator('[data-try-view="chat"][data-ready]')).toBeVisible()
    await noCard(there)
    await openHelp(there)
    await inHelp(there, 'chat').click()
    await at(there, 'chat', 'agent')
  })
  await setGaps(owner, org, 'cht', false)
})

test('not over words that somebody writes, and there when they are gone', async ({ page, org, somebody, owner }) => {
  const { project } = await withChat(owner, org)
  let mayAnswer = (): void => {}
  const gate = new Promise<void>((done) => (mayAnswer = done))
  await page.route(KEPT, async (route) => {
    if (route.request().method() === 'GET') await gate
    await route.fallback()
  })
  await somebody('editor', `${home(org)}/projects/${project.id}/try?chat=new`)
  const field = page.locator('[data-chat-text]')
  await field.fill('When do you')
  mayAnswer()
  await noCard(page)
  await expect(field).toHaveValue('When do you')
  await field.fill('')
  await field.blur()
  await expect(card(page, 'offer')).toBeVisible()
  await setGaps(owner, org, 'cht', false)
})

test('the service cannot keep it, or not say it: the tour goes on, does not come twice, and nobody is told of a mistake', async ({ page, org, somebody, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 500/)
  const broken = { status: 500, json: { error: { code: 'internal', message: 'No', requestId: 'r-1' } } }
  await page.route(KEPT, (route) => (route.request().method() === 'PUT' ? route.fulfill(broken) : route.fallback()))
  await somebody()
  await press(page, 'start')
  await press(page, 'next')
  await at(page, 'first_project', 'store')
  await press(page, 'close')
  await page.goto(home(org))
  await isHome(page)
  await noCard(page)
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.unroute(KEPT)
  await page.route(KEPT, (route) => route.fulfill(broken))
  await somebody()
  await isHome(page)
  await noCard(page, 'perhaps they have seen it')
  await openHelp(page)
  await inHelp(page, 'first_project').click()
  await at(page, 'first_project', 'home')
})

test('answers that take five seconds, a project with a name of 200 characters, and one that is gone', async ({ page, org, somebody, owner, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 404/)
  const NAME = `<b>Größe</b> 👋 مرحبا ${'Kundendienstrückerstattung '.repeat(8)}`.slice(0, 200).trim()
  await somebody()
  const address = await toPicture(page, NAME)
  await expect(page.locator('body')).toContainText('<b>Größe</b>')
  await expectNoSidewaysScroll(page, 'a long name')
  const project = /projects\/([0-9a-f-]+)/.exec(address)![1]!
  const slow = new RegExp(`/api/v1/orgs/[^/]+/studio/projects/${project}`)
  await page.route(slow, async (route) => {
    await new Promise((done) => setTimeout(done, 5000))
    await route.fallback()
  })
  await page.reload()
  await expect(card(page)).toContainText(en('studio.tours.said.reading'))
  await expect(card(page).locator('[aria-busy="true"]')).toHaveCount(1)
  await at(page, 'first_project', 'picture')
  await page.unroute(slow)
  await press(page, 'close')

  // the project goes, and Help still knows the step
  await platformClient(owner).call('studio.projects.delete', { params: { orgId: org.id, projectId: project } })
  await page.goto(home(org))
  await isHome(page)
  await openHelp(page)
  await inHelp(page, 'first_project').click()
  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText(en('studio.tours.said.stuck'), { timeout: 20_000 })
  await shot(page, 'gone')
  // which ready project it was, nobody knows any more: the last step before whose page is known
  await press(page, 'back')
  await at(page, 'first_project', 'store')
})
