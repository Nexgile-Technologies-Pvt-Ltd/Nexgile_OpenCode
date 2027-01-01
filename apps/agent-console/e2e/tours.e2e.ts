/**
 * The short tours of the Console (LIB-5, docs/agents/tours.md) with the real Runtime, in areas of their own that have the part `tours`.
 *
 * - Every tour from its offer to its end, on a wide window and in German on a phone: each step has its place on the page, and the card hides none of it.
 * - By doing what it says, left at step 3 and gone on with from Help in another browser, a reload, back and forward, a window that changes its size.
 * - It never comes a second time, over a dialog, over words that somebody writes, or when the Runtime cannot keep that it was offered.
 * - What each role is offered, an area where nothing is there yet, one with 500 knowledge bases, and one without the part.
 * - The keyboard, what is read out, axe in both themes, 390 and 320 pixels.
 *
 * What the Runtime keeps, for whom, is in apps/agent-runtime/src/__tests__/tours.integration.ts, and each rule of the guide in
 * packages/ui/src/components/tour/__tests__.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import type { TourName } from '../src/tours/tours.ts'
import { expectAccessible } from './support/axe.ts'
import { madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { fits } from './support/work.ts'

type Press = 'start' | 'later' | 'never' | 'back' | 'next' | 'done' | 'goOn' | 'close'
const card = (page: Page, kind?: 'offer' | 'step' | 'away') => page.locator(kind ? `[data-tour-card="${kind}"]` : '[data-tour-card]')
const button = (page: Page, name: Press) => card(page).locator(`[data-tour-press="${name}"]`)
const press = (page: Page, name: Press) => button(page, name).click()
const place = (page: Page): Locator => page.locator('[data-tour-place]')
const help = (page: Page) => page.locator('header details').filter({ hasText: /Help|Hilfe/ })
/** For whoever looks at them, nothing compares them. In WebKit, Playwright puts a style on the page for each picture, and the page refuses it. */
const shot = async (page: Page, name: string): Promise<void> => {
  if (test.info().project.name !== 'webkit') await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
}
const [en, de] = ['en', 'de'].map((language) => JSON.parse(readFileSync(join(import.meta.dirname, `../src/i18n/locales/${language}.json`), 'utf8')) as Record<string, string>) as [Record<string, string>, Record<string, string>]

/** How much of the place the card lies on, from 0 to 1. */
const covered = (page: Page): Promise<number> => page.evaluate(() => {
  const [a, b] = ['[data-tour-place]', '[data-tour-card]'].map((one) => document.querySelector(one)?.getBoundingClientRect())
  if (!a || !b) return 1
  const across = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0)
  const down = Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top, 0)
  return (Math.max(0, across) * Math.max(0, down)) / (a.width * a.height)
})
/** The step is there with its place, of which the card hides little. */
async function at(page: Page, step: string, number: number, of: number, hides = 0.4): Promise<void> {
  await expect(page.locator(`[data-tour-step="${step}"]`), `step ${step}`).toBeVisible()
  await expect(card(page).getByRole('heading')).toContainText(new RegExp(`^${number} (of|von) ${of} · `))
  await expect(place(page), `the place of ${step}`).toHaveCount(1)
  await expect(place(page)).toBeInViewport()
  await expect.poll(() => covered(page), { message: `the card on the place of ${step}` }).toBeLessThan(hides)
}
const looksRight = async (page: Page): Promise<void> => {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
}

interface Options {
  path?: string
  name?: string
  roles?: string[]
}
const pathIn = (area: string, path: string): string => (path.startsWith('work') ? path : `areas/${area}/${path}`)
/** Somebody new, on a page of an area. */
async function open(bench: Bench, context: BrowserContext, area: string, { path = 'overview', name = 'Adam Admin', roles = ['administrator', 'operator'] }: Options = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const cookies = await context.cookies()
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/${pathIn(area, path)}`)
  /** The same person in a browser that has never been here. */
  const elsewhere = async (browser: Browser, to: string, options: BrowserContextOptions = {}): Promise<Page> => {
    const other = await browser.newContext(options)
    await other.addCookies(cookies)
    const there = await other.newPage()
    there.setDefaultTimeout(15_000)
    await there.goto(`${bench.address}/${pathIn(area, to)}`)
    return there
  }
  return { page, id, elsewhere }
}
const openHelp = async (page: Page): Promise<void> => {
  await help(page).locator('summary').click()
}
/** From Help, by the name of the tour in English. */
async function take(page: Page, name: TourName, words: 'take' | 'goOn' = 'take'): Promise<void> {
  await openHelp(page)
  await help(page).getByRole('button', { name: en[`tour.help.${words}`]!.replace('{{name}}', en[`tour.${name}.name`]!), exact: true }).click()
}

/** What the tours of one area show, made once for the worker. */
const filled = new Map<string, Promise<void>>()
const fill = (bench: Bench, area: string): Promise<void> => {
  const made = filled.get(area) ?? (async () => {
    await bench.tell('helpDesk', { area, isTwo: true })
    await madeBase(bench, { area, changes: [[rule('late'), rule('broken', 50)]] })
    await bench.tell('scores', { area, days: Array.from({ length: 10 }, (_, i) => ({ ago: 11 - i, agent: 'refunds', version: '1.0.0', runs: 50, judged: 5, average: 4.4, low: 1 })) })
  })()
  filled.set(area, made)
  return made
}
/** Where each tour is offered, and its steps in an area where everything is there, for somebody who may do it all. */
const TOURS: Record<TourName, { path(area: string): string; roles: string[]; steps: string[] }> = {
  chat: { path: (area) => `work/${area}/chat`, roles: ['employee'], steps: ['agents', 'ask', 'answer', 'talks', 'forms', 'cases', 'about_me'] },
  knowledge: { path: () => 'knowledge-bases', roles: ['administrator'], steps: ['list', 'documents', 'how', 'test', 'who', 'versions'] },
  budgets: { path: () => 'limits', roles: ['administrator', 'operator'], steps: ['list', 'new', 'at_end', 'spent', 'stop'] },
  quality: { path: () => 'quality', roles: ['administrator', 'operator'], steps: ['scores', 'days', 'low_runs', 'judged', 'tests'] },
}
const NAMES = Object.keys(TOURS) as TourName[]

for (const name of NAMES) {
  const { path, roles, steps } = TOURS[name]

  test(`${name}: every step has its place, with the buttons of the card, and the next time it stands under Help`, async ({ context, bench, browser }) => {
    await fill(bench, 'compass')
    const { page, elsewhere } = await open(bench, context, 'compass', { path: path('compass'), roles })
    await expect(card(page, 'offer')).toContainText(en[`tour.${name}.about`]!)
    await expect(card(page)).toContainText(`${steps.length} short steps`)
    await shot(page, `${name}-0`)
    await looksRight(page)
    await press(page, 'start')
    for (const [i, step] of steps.entries()) {
      await at(page, step, i + 1, steps.length)
      await shot(page, `${name}-${i + 1}-${step}`)
      await looksRight(page)
      // where the place is a link, it is seen that the keyboard is on it, and not only that the tour speaks of it
      if (step === 'about_me') {
        await expect(place(page)).toHaveCSS('outline-width', '2px')
        await page.keyboard.press('F8')
        await expect(place(page)).toBeFocused()
        await expect(place(page)).toHaveCSS('outline-width', '5px')
      }
      await press(page, i === steps.length - 1 ? 'done' : 'next')
    }
    await expect(card(page)).toHaveCount(0)
    await expect(place(page)).toHaveCount(0)

    // not a second time, in any browser, and it begins anew from Help
    const there = await elsewhere(browser, path('compass'))
    await expect(help(there)).toBeVisible()
    await expect(there.getByRole('heading', { level: 1 })).toBeVisible()
    await there.waitForTimeout(400)
    await expect(card(there)).toHaveCount(0)
    await take(there, name)
    await at(there, steps[0]!, 1, steps.length)
    await there.context().close()
  })

  test(`${name}: in German on a phone of 390 and of 320 pixels, from the last step back to the first`, async ({ bench, browser }) => {
    await fill(bench, 'compass')
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE', hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
    const { page } = await open(bench, context, 'compass', { path: path('compass'), roles })
    await expect(card(page, 'offer')).toContainText(de[`tour.${name}.about`]!)
    await press(page, 'start')
    for (const [i, step] of steps.entries()) {
      await at(page, step, i + 1, steps.length)
      await shot(page, `${name}-de-${i + 1}-${step}`)
      await looksRight(page)
      if (i < steps.length - 1) await press(page, 'next')
    }
    await page.setViewportSize({ width: 320, height: 640 })
    for (const [i, step] of [...steps.entries()].reverse()) {
      // the card takes half of such a window
      await at(page, step, i + 1, steps.length, 0.6)
      await shot(page, `${name}-320-${i + 1}-${step}`)
      await fits(page)
      if (i > 0) await press(page, 'back')
    }
    await expect(button(page, 'back')).toHaveAttribute('aria-disabled', 'true')
    await context.close()
  })
}

const KEPT = /\/api\/v1\/areas\/[\w-]+\/my-tours/
const baseCards = (page: Page) => page.getByRole('main').locator('[data-base]')

test('somebody new does what it says, leaves at step 3, reads something else, and goes on from Help in another browser', async ({ context, bench, browser }) => {
  await fill(bench, 'compass')
  const { page, elsewhere } = await open(bench, context, 'compass', { path: 'knowledge-bases', name: 'Kaya Knowledge', roles: ['administrator'] })
  await press(page, 'start')
  await at(page, 'list', 1, 6)
  // by themselves instead of with "Next"
  await place(page).getByRole('link').click()
  await at(page, 'documents', 2, 6)
  await page.getByRole('main').getByRole('link', { name: 'How it searches' }).click()
  await at(page, 'how', 3, 6)

  // a page that is not on the way
  await page.getByRole('navigation').getByRole('link', { name: 'Inbox' }).click()
  await expect(card(page, 'away')).toContainText(en['tour.away']!.replace('{{number}}', '3'))
  await expect(place(page)).toHaveCount(0)
  await looksRight(page)
  await press(page, 'goOn')
  await at(page, 'how', 3, 6)
  await press(page, 'close')
  await expect(card(page)).toHaveCount(0)
  await expect(place(page)).toHaveCount(0)

  const there = await elsewhere(browser, 'overview', { viewport: { width: 1440, height: 900 } })
  await take(there, 'knowledge', 'goOn')
  await expect(there).toHaveURL(/\/knowledge-bases\/[\w-]+\/how$/)
  await at(there, 'how', 3, 6)
  for (const [i, step] of (['test', 'who', 'versions'] as const).entries()) {
    await press(there, 'next')
    await at(there, step, i + 4, 6)
  }
  // the way back over all pages, with the button of the browser too
  await there.goBack()
  await at(there, 'who', 5, 6)
  await there.goBack()
  await at(there, 'test', 4, 6)
  await there.goForward()
  await at(there, 'who', 5, 6)
  await there.reload()
  await at(there, 'who', 5, 6)
  await press(there, 'next')
  await press(there, 'done')
  await expect(card(there)).toHaveCount(0)
  await openHelp(there)
  await expect(help(there).getByRole('button', { name: /^Go on/ })).toHaveCount(0)
  await there.context().close()
})

test('the chat of an employee who asks something in the middle: the answer is shown when it is there', async ({ context, bench }) => {
  await fill(bench, 'compass')
  const { page } = await open(bench, context, 'compass', { path: 'work/compass/chat', name: 'Mia Member', roles: ['employee'] })
  await press(page, 'start')
  await at(page, 'agents', 1, 7)
  await page.getByRole('main').getByRole('link', { name: 'Refunds' }).click()
  await at(page, 'ask', 2, 7)
  const field = page.getByRole('textbox', { name: /^Write to/ })
  await field.fill('Tell me slowly what happens.')
  await field.press('Enter')
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/)
  // while the answer comes, nothing of it is lost and the field stays where the person writes
  await expect(field).toBeFocused()
  await at(page, 'ask', 2, 7)
  await press(page, 'next')
  await at(page, 'answer', 3, 7)
  await expect(page.getByRole('main')).toContainText('the money is on its way')
  await expect(card(page)).toContainText(en['tour.chat.answer']!)
  await expect(place(page)).toContainText('the money is on its way')
  await fits(page)
  for (const [i, step] of (['talks', 'forms', 'cases', 'about_me'] as const).entries()) {
    await press(page, 'next')
    await at(page, step, i + 4, 7)
  }
  await expect(place(page)).toHaveText('About me')
})

test('one agent only, and none: the tour of the chat begins with the question, or says that there is nothing yet', async ({ context, bench, browser }) => {
  await bench.tell('helpDesk', { area: 'astrolabe' })
  const { page } = await open(bench, context, 'astrolabe', { path: 'work/astrolabe/chat', roles: ['employee'] })
  await expect(card(page, 'offer')).toContainText('6 short steps')
  await press(page, 'start')
  await at(page, 'ask', 1, 6)
  await expect(button(page, 'back')).toHaveAttribute('aria-disabled', 'true')
  await press(page, 'next')
  await expect(card(page)).toContainText(en['tour.chat.answerLater']!)

  const other = await browser.newContext()
  const { page: nothing } = await open(bench, other, 'gnomon', { path: 'work/gnomon/chat', roles: ['employee'] })
  // it is offered when there is something to show, and stands under Help before
  await expect(nothing.locator('[data-tour-at="no-agents"]')).toBeVisible()
  await nothing.waitForLoadState('networkidle')
  await expect(card(nothing)).toHaveCount(0)
  await take(nothing, 'chat')
  await expect(card(nothing)).toContainText(en['tour.chat.noAgents']!)
  await at(nothing, 'agents', 1, 1)
  await press(nothing, 'done')
  await expect(card(nothing)).toHaveCount(0)
  await other.close()
})

test('an area where nothing is there yet: each tour says what comes first', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'gnomon', { path: 'knowledge-bases' })
  await take(page, 'knowledge')
  await at(page, 'list', 1, 1)
  await expect(card(page)).toContainText(en['tour.knowledge.first']!)
  await looksRight(page)
  await press(page, 'done')

  await page.goto(`${bench.address}/areas/gnomon/limits`)
  await press(page, 'start')
  await at(page, 'list', 1, 5)
  await expect(card(page)).toContainText(en['tour.budgets.none']!)
  await press(page, 'next')
  await at(page, 'new', 2, 5)
  await press(page, 'next')
  await at(page, 'at_end', 3, 5)
  await expect(card(page)).toContainText(en['tour.budgets.more']!)
  await press(page, 'next')
  await at(page, 'spent', 4, 5)
  await press(page, 'next')
  await at(page, 'stop', 5, 5)
  await press(page, 'done')

  await page.goto(`${bench.address}/areas/gnomon/quality`)
  await press(page, 'start')
  await expect(card(page)).toContainText(en['tour.quality.none']!)
  await press(page, 'next')
  await expect(card(page)).toContainText(en['tour.quality.firstJudged']!)
  await press(page, 'next')
  await expect(card(page)).toContainText(en['tour.quality.noTests']!)
  await at(page, 'tests', 3, 3)
})

test('who may what: each role is offered what it sees, and no step is there for which the right is missing', async ({ bench, browser }) => {
  await fill(bench, 'compass')
  const seen: Record<string, string[]> = {}
  for (const role of ['administrator', 'operator', 'builder', 'auditor', 'approver', 'employee']) {
    const context = await browser.newContext()
    const { page } = await open(bench, context, 'compass', { path: 'work/compass/chat', name: `One ${role}`, roles: [role] })
    // whoever has no role that a package names cannot talk with an agent, so there is no tour of it either
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (role !== 'employee') await page.goto(`${bench.address}/areas/compass/overview`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
    seen[role] = []
    if ((await help(page).count()) > 0) {
      if ((await card(page).count()) > 0) await press(page, 'later')
      await openHelp(page)
      seen[role] = await help(page).getByRole('button').allInnerTexts()
    }
    await context.close()
  }
  const [bases, cost, quality, chat] = (['knowledge', 'budgets', 'quality', 'chat'] as const).map((name) => en['tour.help.take']!.replace('{{name}}', en[`tour.${name}.name`]!)) as [string, string, string, string]
  expect(seen).toEqual({ administrator: [bases, cost, quality], operator: [bases, cost, quality], builder: [bases, cost, quality], auditor: [bases, cost, quality], approver: [], employee: [chat.replace(/^Tour/, 'Go on')] })

  const context = await browser.newContext()
  const { page } = await open(bench, context, 'compass', { path: 'quality', name: 'Bruno Builder', roles: ['builder'] })
  // the tests of cases are for operators and auditors: the last step is not there, and is not counted
  await expect(card(page, 'offer')).toContainText('4 short steps')
  await press(page, 'start')
  for (const [i, step] of (['scores', 'days', 'low_runs', 'judged'] as const).entries()) {
    await at(page, step, i + 1, 4)
    await press(page, i === 3 ? 'done' : 'next')
  }
  await page.goto(`${bench.address}/areas/compass/limits`)
  await press(page, 'start')
  // they cannot make a limit and stop nothing
  await at(page, 'list', 1, 3)
  await press(page, 'next')
  await at(page, 'at_end', 2, 3)
  await press(page, 'next')
  await at(page, 'spent', 3, 3)
  await context.close()
})

test('two windows: offered in both, answered in one, and gone in the other', async ({ context, bench }) => {
  await fill(bench, 'compass')
  const { page: one } = await open(bench, context, 'compass', { path: 'limits' })
  await expect(card(one, 'offer')).toBeVisible()
  // what is offered in one window is not offered in the next one, but can be taken there from Help
  const two = await context.newPage()
  await two.goto(`${bench.address}/areas/compass/limits`)
  await expect(help(two)).toBeVisible()
  await two.waitForLoadState('networkidle')
  await expect(card(two)).toHaveCount(0)
  await take(two, 'budgets')
  await at(two, 'list', 1, 5)
  await expect(card(one)).toHaveCount(0)
  await take(one, 'budgets')
  await at(one, 'list', 1, 5)
  await press(one, 'next')
  await at(one, 'new', 2, 5)
  // each window has its own way
  await at(two, 'list', 1, 5)
  await press(two, 'close')
  await openHelp(two)
  await expect(help(two).getByRole('button', { name: /^Go on.*cost/i })).toBeVisible()
})

test('"Not now" and "Do not show this again" hold in every browser, and both leave the tour under Help', async ({ context, bench, browser }) => {
  await fill(bench, 'compass')
  const { page, elsewhere } = await open(bench, context, 'compass', { path: 'limits' })
  await press(page, 'later')
  await expect(card(page)).toHaveCount(0)
  await page.reload()
  await expect(help(page)).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(card(page)).toHaveCount(0)
  // another tour is still offered
  await page.getByRole('navigation').getByRole('link', { name: 'Knowledge bases' }).click()
  await expect(card(page, 'offer')).toBeVisible()
  await press(page, 'never')
  await expect(card(page)).toHaveCount(0)
  const there = await elsewhere(browser, 'quality')
  await expect(help(there)).toBeVisible()
  await expect(there.getByRole('heading', { level: 1 })).toBeVisible()
  await there.waitForLoadState('networkidle')
  await expect(card(there)).toHaveCount(0)
  await take(there, 'quality')
  await at(there, 'scores', 1, 5)
  await there.context().close()
})

test('never over a dialog or over what somebody writes, and it is there again afterwards', async ({ context, bench }) => {
  await fill(bench, 'compass')
  const { page } = await open(bench, context, 'compass', { path: 'limits', roles: ['administrator'] })
  await press(page, 'start')
  await press(page, 'next')
  await at(page, 'new', 2, 4)
  await place(page).getByRole('link', { name: 'New limit' }).click()
  await page.getByLabel('At most').fill('5')
  await page.getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await page.keyboard.press('F8')
  await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // the box is long, and the button that the tour speaks of stands above it
  await page.evaluate(() => window.scrollTo(0, 0))
  await at(page, 'new', 2, 4)
  await press(page, 'close')

  // a tour that is new to them does not come while they write
  await bench.tell('helpDesk', { area: 'astrolabe' })
  const mia = await context.browser()!.newContext()
  const { page: chat } = await open(bench, mia, 'astrolabe', { path: 'work/astrolabe/cases', roles: ['employee'] })
  await expect(help(chat)).toBeVisible()
  await chat.route(KEPT, async (route) => {
    if (route.request().method() === 'GET') await new Promise((done) => setTimeout(done, 1500))
    await route.continue()
  })
  await chat.goto(`${bench.address}/work/astrolabe/chat`)
  const field = chat.getByRole('textbox', { name: /^Write to/ })
  await field.fill('When do you')
  await expect(help(chat)).toBeVisible()
  await chat.waitForTimeout(2500)
  await expect(card(chat)).toHaveCount(0)
  await expect(field).toHaveValue('When do you')
  await field.fill('')
  await field.blur()
  await expect(card(chat, 'offer')).toBeVisible()
  await mia.close()
})

test('the Runtime cannot keep it, or not say it: the tour goes on, is not offered twice in this window, and nothing is offered that was perhaps seen', async ({ context, bench }) => {
  await fill(bench, 'compass')
  await context.route(KEPT, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No' } } }) : route.continue()))
  const { page } = await open(bench, context, 'compass', { path: 'quality' })
  await press(page, 'start')
  await press(page, 'next')
  await at(page, 'days', 2, 5)
  await press(page, 'close')
  await page.reload()
  await expect(help(page)).toBeVisible()
  await expect(page.locator('[data-tour-at="scores"]')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)

  await context.unroute(KEPT)
  await context.route(KEPT, (route) => route.abort())
  await page.goto(`${bench.address}/areas/compass/knowledge-bases`)
  await expect(baseCards(page)).toHaveCount(1)
  await page.waitForLoadState('networkidle')
  await expect(card(page)).toHaveCount(0)
  await take(page, 'knowledge')
  await at(page, 'list', 1, 6)
})

test('pages that take their time, and one that does not come: the card waits, says so, and goes on', async ({ context, bench }) => {
  await fill(bench, 'compass')
  let answer: 'late' | 'broken' | 'usual' = 'late'
  await context.route(/\/knowledge-bases\/[\w-]+(\/documents|\?|$)/, async (route) => {
    if (route.request().resourceType() === 'document') return route.continue()
    if (answer === 'broken') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No' } } })
    if (answer === 'late') await new Promise((done) => setTimeout(done, 5000))
    await route.continue()
  })
  const { page } = await open(bench, context, 'compass', { path: 'knowledge-bases' })
  await press(page, 'start')
  await press(page, 'next')
  await expect(card(page)).toContainText(en['tour.reading']!)
  await expect(card(page).locator('[aria-busy="true"]')).toHaveCount(1)
  await looksRight(page)
  await at(page, 'documents', 2, 6)

  await press(page, 'back')
  await at(page, 'list', 1, 6)
  answer = 'broken'
  await page.reload()
  await at(page, 'list', 1, 6)
  await press(page, 'next')
  await expect(card(page)).toContainText(en['tour.stuck']!, { timeout: 15_000 })
  await looksRight(page)
  answer = 'usual'
  await page.getByRole('main').getByRole('button', { name: 'Try again' }).click()
  await at(page, 'documents', 2, 6)
})

test('pressed twice, and a window that changes its size and is zoomed in the middle', async ({ context, bench }) => {
  await fill(bench, 'compass')
  const { page } = await open(bench, context, 'compass', { path: 'knowledge-bases' })
  await press(page, 'start')
  await at(page, 'list', 1, 6)
  await button(page, 'next').dblclick()
  await at(page, 'documents', 2, 6)
  await press(page, 'back')
  await at(page, 'list', 1, 6)
  // and when the next step stands there already before the second press comes, as on a quick machine
  await page.evaluate(() => {
    const step = () => document.querySelector<HTMLElement>('[data-tour-step]')?.dataset.tourStep
    const go = (detail: number) => document.querySelector('[data-tour-press="next"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    const before = step()
    const changes = new MutationObserver(() => {
      if (step() === before) return
      changes.disconnect()
      go(2)
    })
    changes.observe(document.body, { subtree: true, childList: true, attributes: true })
    go(1)
  })
  await at(page, 'documents', 2, 6)
  await expect(page).toHaveURL(/\/knowledge-bases\/[\w-]+$/)
  await press(page, 'next')
  await at(page, 'how', 3, 6)
  for (const [width, height] of [[390, 844], [320, 640], [1440, 900], [640, 360]] as const) {
    await page.setViewportSize({ width, height })
    await at(page, 'how', 3, 6, 0.7)
    await fits(page)
  }
  await expect(card(page)).toBeInViewport({ ratio: 1 })
  await shot(page, 'zoomed')
})

test('with the keyboard alone: F8 leads to the card and back to the page, the focus is never lost, and Escape closes the card', async ({ context, bench }) => {
  await fill(bench, 'compass')
  await listen(context)
  const { page } = await open(bench, context, 'compass', { path: 'limits' })
  await expect(card(page, 'offer')).toBeVisible()
  const heading = page.getByRole('heading', { level: 1 })
  // it takes no focus by itself, and is read out once
  await expect(card(page).locator(':focus')).toHaveCount(0)
  const said = async (words: string) => (await heardOn(page)).filter(({ by, text }) => by === 'voice' && text.includes(words)).length
  await expect.poll(() => said(en['tour.budgets.about']!)).toBe(1)
  expect(await said('F8')).toBe(1)
  await page.keyboard.press('F8')
  await expect(button(page, 'start')).toBeFocused()
  await page.keyboard.press('Enter')
  await at(page, 'list', 1, 5)
  for (const [i, step] of (['new', 'at_end', 'spent', 'stop'] as const).entries()) {
    await expect(button(page, 'next')).toBeFocused()
    await page.keyboard.press('Enter')
    await at(page, step, i + 2, 5)
    await expect.poll(() => said(`${i + 2} of 5`)).toBe(1)
  }
  await expect(button(page, 'done')).toBeFocused()
  await page.keyboard.press('F8')
  await expect(place(page).locator(':focus')).toHaveCount(1)
  await page.keyboard.press('F8')
  await expect(button(page, 'done')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)

  // from Help with the keyboard: the focus goes to the card
  await help(page).locator('summary').focus()
  await page.keyboard.press('Enter')
  const goOn = help(page).getByRole('button', { name: `Go on` })
  await expect(goOn).toHaveCount(1)
  for (let i = 0; i < 4 && !(await goOn.evaluate((one) => one === document.activeElement)); i += 1) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await at(page, 'stop', 5, 5)
  await expect(button(page, 'done')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(card(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
  await expect(heading).toBeVisible()
})

test('nothing of a tour comes from the address, and another area has its own pages', async ({ context, bench }) => {
  await fill(bench, 'compass')
  const cookies = await bench.signInAs(context, 'Zoe Two', { compass: ['administrator'], sextant: ['administrator'] })
  expect(cookies.id).toBeTruthy()
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/compass/knowledge-bases?tour=quality&step=%3Cb%3Eevil%3C/b%3E#tour=evil`)
  await expect(card(page, 'offer')).toContainText(en['tour.knowledge.about']!)
  await expect(page.locator('body')).not.toContainText('evil')
  await press(page, 'start')
  await press(page, 'next')
  await at(page, 'documents', 2, 6)
  await press(page, 'next')
  await at(page, 'how', 3, 6)
  // that base is not in the other area: it begins where one is chosen
  await page.goto(`${bench.address}/areas/sextant/overview`)
  await take(page, 'knowledge', 'take')
  await expect(page).toHaveURL(/\/areas\/sextant\/knowledge-bases$/)
  await expect(card(page)).toContainText(en['tour.knowledge.first']!)
})

test('500 knowledge bases, more than which an area cannot have: the tour is there within a second after the page', { tag: '@speed' }, async ({ context, bench }) => {
  await bench.tell('bases', { area: 'quadrant', count: 500 })
  const { page } = await open(bench, context, 'quadrant', { path: 'knowledge-bases' })
  await expect(baseCards(page).first()).toBeVisible()
  const before = Date.now()
  await expect(card(page, 'offer')).toBeVisible()
  expect(Date.now() - before).toBeLessThan(1000)
  await press(page, 'start')
  await at(page, 'list', 1, 6)
  await press(page, 'next')
  await at(page, 'documents', 2, 6)
})

test('without the part there is no Help, no card, and nothing is asked', async ({ context, bench }) => {
  await bench.asWritten('scriptorium')
  const asked: string[] = []
  context.on('request', (request) => void (/my-tours|Tours/.test(request.url()) && asked.push(request.url())))
  const { page } = await open(bench, context, 'scriptorium', { path: 'knowledge-bases' })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(help(page)).toHaveCount(0)
  await expect(card(page)).toHaveCount(0)
  expect(asked).toEqual([])
})
