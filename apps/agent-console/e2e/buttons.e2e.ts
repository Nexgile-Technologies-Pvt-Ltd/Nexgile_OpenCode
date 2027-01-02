/**
 * Each button of the Console that changes something, pressed with the keyboard while the answer goes wrong: it gets lost, the request never arrives, it takes
 * long and the person presses again, or the session is over. Whatever happens, the page finds out what holds and says it, nothing is done twice, what
 * was written is there as long as it was not done, the keyboard stays where the person is, and whoever does not see the page hears it too (docs/agents/console.md, "A new page").
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { BrowserContext, Locator, Page, Request, Route, ViewportSize } from '@playwright/test'
import { API_ROUTES, type RouteId } from '../src/api/routes.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { inFields } from './support/fields.ts'
import { heardOn, listen, type Heard } from './support/heard.ts'
import { BUTTONS, isOf, type Opened, type PressedButton } from './support/buttons.ts'
import { settled } from './support/settled.ts'
import { cutStreams, withStreamsToCut } from './support/streams.ts'

const SOURCES = resolve(import.meta.dirname, '../src')
const TEXTS = JSON.parse(readFileSync(join(SOURCES, 'i18n/locales/en.json'), 'utf8')) as Record<string, string>

/** What a page says while nobody knows whether it was done, and when it knows that it was not. */
const NOT_KNOWN = Object.keys(TEXTS).filter((key) => /\.unsure(\.other|\.more)?$/.test(key))
const NOT_DONE = ['shell.notDone', 'inbox.lost.notArrived', 'inbox.lost.notArrived.other', 'undo.notHeard', 'agents.stop.failed.lost', 'held.error', 'held.error.now']
const SIGNED_OUT = { status: 401, json: { error: { code: 'not_signed_in', message: 'Sign in first.', requestId: 'r-1' } } }

/** `lost`: it is done, and the answer never comes. `gone`: the request never comes to the Runtime. */
type Fault = 'lost' | 'gone' | 'slow' | 'signed out'

interface Wrong extends Opened, Pick<PressedButton, 'endsSession' | 'hears'> {
  /** How often the button has sent it. */
  sent(): number
  /** Everything goes well from now on. */
  repair(): void
  press(): Promise<void>
  /** What stood in the window before. */
  saw: string[]
  /** What stood in the fields before. */
  fields: string[]
  /** Where the button stood. */
  place: Awaited<ReturnType<Locator['boundingBox']>>
}

/**
 * Where the button stands, once nothing above it comes in any more: a person presses what does not move. The press would bring it into sight, and then it lies somewhere
 * else. So it is at the lower edge, as for whoever has scrolled until they see it: what comes below it is not in the window.
 */
async function standsStill(button: Locator): Promise<Awaited<ReturnType<Locator['boundingBox']>>> {
  let place: Awaited<ReturnType<Locator['boundingBox']>> = null
  await expect.poll(async () => {
    const before = JSON.stringify(place)
    await button.evaluate((one) => one.scrollIntoView({ block: 'end', behavior: 'instant' }))
    place = await button.boundingBox()
    return JSON.stringify(place) === before
  }, { intervals: [250] }).toBe(true)
  return place
}

/** Opens the page and presses the button once, for which everything goes wrong. */
async function pressed(button: PressedButton, fault: Fault, bench: Bench, context: BrowserContext, screen?: ViewportSize): Promise<Wrong & { before: number }> {
  await listen(context)
  await withStreamsToCut(context)
  const opened = await button.open(bench, context)
  const { page, made, carries } = opened
  if (!opened.file) await expect(opened.button()).toBeVisible()
  const seen = Date.now()
  if (screen) await page.setViewportSize(screen)
  let sent = 0
  let isWrong = false
  // a slow answer comes only once the person has done what they do meanwhile, however slow this machine is
  const slowly = Promise.withResolvers<void>()
  const passOn = (route: Route) => (made ? route.fulfill({ json: made() }) : route.fallback())
  await page.route(/\/(api\/.*|sign-out)$/, async (route) => {
    const isIt = isOf(button.route, route.request().method(), route.request().url())
    if (isIt) sent += 1
    const isFirst = isIt && sent === 1
    if (isFirst) isWrong = fault !== 'slow'
    if (isFirst && fault === 'slow') await slowly.promise
    if (isFirst && (fault === 'lost' || fault === 'gone')) await cutStreams(page)
    if (isFirst && fault === 'lost') await (made ? made() : route.fetch(carries && { postData: carries }))
    // nothing else comes through either, so the page cannot know more than a person whose network is gone
    if (isWrong) return fault === 'signed out' ? route.fulfill(SIGNED_OUT) : route.abort()
    return isIt ? passOn(route) : route.fallback()
  })
  const press = (): Promise<void> => (opened.file ? opened.button().setInputFiles(opened.file) : opened.button().press('Enter'))
  const before = await opened.count()
  if (opened.file) await opened.button().focus()
  const place = opened.file ? null : await standsStill(opened.button())
  // what somebody presses sooner than they can read it is taken for the second press of a double click (`src/ui/too-soon.ts`)
  await page.waitForTimeout(Math.max(0, 750 - (Date.now() - seen)))
  const [saw, fields] = [await inWindow(page), await inFields(page)]
  await press()
  return { ...opened, saw, fields, endsSession: button.endsSession, hears: button.hears, before, press, place, sent: () => sent, repair: () => {
    isWrong = false
    slowly.resolve()
  } }
}

/** One of these sentences of the page, or none. */
const saysOneOf = (page: Page, keys: readonly string[]): Promise<string[]> => page.locator('body').innerText().then((text) => keys.filter((key) => text.includes(TEXTS[key]!)))

/** Who sees the page does not have to look for what went wrong: the sentence, or its beginning, is in the window, and nothing lies over it. */
const isInSight = (page: Page, says: readonly string[]): Promise<boolean> =>
  page.evaluate((sentences) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!sentences.some((one) => node!.textContent!.includes(one))) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const { left, top } = range.getClientRects()[0] ?? { left: -1, top: -1 }
      const there = document.elementFromPoint(left + 2, top + 2)
      if (there && top >= 0 && (there.contains(node) || node.parentElement!.contains(there))) return true
    }
    return false
  }, says.map((key) => TEXTS[key]!))

/** What a person sees: the words and the states that stand in the window, and that nothing lies over. */
const inWindow = (page: Page): Promise<string[]> => page.evaluate(() => {
  const seen = (one: Element | Node, { left, top, right, bottom, width, height }: DOMRect): boolean => {
    if (width < 2 || height < 2) return false
    const [x, y] = [(Math.max(left, 0) + Math.min(right, innerWidth)) / 2, (Math.max(top, 0) + Math.min(bottom, innerHeight)) / 2]
    if (bottom <= 2 || right <= 2 || top >= innerHeight - 2 || left >= innerWidth - 2) return false
    const at = document.elementFromPoint(x, y)
    return !!at && (at.contains(one) || one.contains(at) || (one.parentElement?.contains(at) ?? false))
  }
  const all: string[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const words = node.textContent!.trim()
    if (!words) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getClientRects()[0]
    if (box && seen(node, box)) all.push(words)
  }
  for (const one of document.querySelectorAll<HTMLInputElement>('input, select, textarea, [aria-checked], [aria-pressed], [aria-expanded]')) {
    if (seen(one, one.getBoundingClientRect())) all.push(`${one.tagName} ${one.name ?? ''} ${one.id} ${one.type === 'password' ? one.value?.length : one.value ?? ''} ${one.checked ?? ''} ${one.ariaChecked} ${one.ariaPressed} ${one.ariaExpanded}`)
  }
  return all
})

const hasKeyboard = (page: Page): Promise<boolean> => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)

/** A person who does not see the page hears it too: once, and after the place where the keyboard is now, which would cut it off. */
async function expectHeard(page: Page, hears: RegExp): Promise<void> {
  // the name of a place is no sentence
  const all = async (): Promise<Heard[]> => (await heardOn(page)).filter(({ by }) => by !== 'place')
  await expect.poll(async () => (await all()).filter(({ text }) => hears.test(text))).toHaveLength(1)
  const heard = await all()
  expect(heard.slice(heard.findIndex(({ text }) => hears.test(text)) + 1).filter(({ by }) => by === 'focus')).toEqual([])
}

/** What went wrong is read out at once, and a focus that goes somewhere else after it would cut it off. */
async function expectWrongHeard(page: Page, says: readonly string[]): Promise<void> {
  const last = (heard: Heard[]): number => heard.findLastIndex(({ by, text }) => by === 'alert' && says.some((key) => text.includes(TEXTS[key]!)))
  // it is written down a moment after it stands there (`listen`)
  await expect.poll(async () => last(await heardOn(page)), { message: says.join(', ') }).toBeGreaterThan(-1)
  const heard = await heardOn(page)
  expect(heard.slice(last(heard) + 1).filter(({ by }) => by === 'focus')).toEqual([])
}

/** It was done, once, and the page shows it and nothing that says otherwise. */
async function expectDone({ page, shows, count, before, endsSession, hears }: Wrong & { before: number }): Promise<void> {
  await shows()
  expect(await count()).toBe(before + 1)
  // the voice keeps what it has said for ten seconds (`GONE_MS`), such as that the session was over
  await expect.poll(() => saysOneOf(page, [...NOT_KNOWN, ...NOT_DONE, 'shell.error.wasSignedOut']), { timeout: 15_000 }).toEqual([])
  // whoever has signed out is on another page, which begins from its top
  if (!endsSession) await expect.poll(() => hasKeyboard(page)).toBe(true)
  if (hears) await expectHeard(page, hears)
}

/** It was not done: the page says so, everything is there, and one more press does it. */
async function expectSecondPress(wrong: Wrong & { before: number }, says: readonly string[]): Promise<void> {
  const { page, written, words, count, before, press, sent } = wrong
  await expect.poll(() => saysOneOf(page, says)).toHaveLength(1)
  await expect.poll(() => isInSight(page, says)).toBe(true)
  expect(await saysOneOf(page, NOT_KNOWN)).toEqual([])
  expect(await count()).toBe(before)
  if (written) await expect(written()).toHaveValue(words!)
  await expect.poll(() => hasKeyboard(page)).toBe(true)
  // behind the question to sign in, a screen reader reads it when that is gone, after the focus (`e2e/by-ear/stories.e2e.ts`)
  if (says === NOT_DONE) await expectWrongHeard(page, says)
  await press()
  await expectDone(wrong)
  expect(sent()).toBe(2)
}

for (const [name, button] of Object.entries(BUTTONS)) {
  test.describe(name, () => {
    // they hold in every area, so the tests behind these would see them
    if (button.route.startsWith('organization_rules.')) test.afterEach(({ bench }) => bench.tell('endRules'))

    test('the answer gets lost', async ({ bench, context }) => {
      const wrong = await pressed(button, 'lost', bench, context)
      await expect.poll(() => saysOneOf(wrong.page, NOT_KNOWN)).not.toEqual([])
      wrong.repair()
      if (button.isToldBySecond) await wrong.press()
      await expectDone(wrong)
      expect(wrong.sent()).toBe(button.isToldBySecond ? 2 : 1)
    })

    test('the request never arrives', async ({ bench, context }) => {
      const wrong = await pressed(button, 'gone', bench, context)
      await expect.poll(() => saysOneOf(wrong.page, NOT_KNOWN)).not.toEqual([])
      wrong.repair()
      if (!button.isToldBySecond) return expectSecondPress(wrong, NOT_DONE)
      await wrong.press()
      await expectDone(wrong)
    })

    test('the answer takes long, and the person presses again and again', async ({ bench, context }) => {
      const wrong = await pressed(button, 'slow', bench, context)
      for (const _ of [1, 2, 3]) {
        await wrong.page.waitForTimeout(250)
        await wrong.page.keyboard.press('Enter')
        if (wrong.place) await wrong.page.mouse.click(wrong.place.x + wrong.place.width / 2, wrong.place.y + wrong.place.height / 2)
      }
      wrong.repair()
      await expectDone(wrong)
      expect(wrong.sent()).toBe(1)
      // and who sees the page does not have to look for it
      if (!button.looksAsBefore) await expect.poll(() => inWindow(wrong.page), { message: 'something else is in the window' }).not.toEqual(wrong.saw)
    })

    if (!button.endsSession && !button.isOfStranger) {
      test('the session is over', async ({ bench, context }) => {
        const wrong = await pressed(button, 'signed out', bench, context)
        const dialog = wrong.page.getByRole('dialog', { name: 'You are signed out' })
        await expect(dialog).toBeVisible()
        wrong.repair()
        await expect(dialog).toBeHidden()
        await expect.poll(() => inFields(wrong.page), { message: 'what somebody wrote is still there' }).toEqual(wrong.fields)
        await expectSecondPress(wrong, ['shell.error.wasSignedOut'])
      })
    }
  })
}

test('a reason that never arrived, and that the person deletes again, is not taken as said', async ({ bench, context }) => {
  const { page, repair, written, words, press, count, shows, hears } = await pressed(BUTTONS['why an answer in a conversation was not good']!, 'gone', bench, context)
  await expect.poll(() => saysOneOf(page, NOT_KNOWN)).not.toEqual([])
  repair()
  await expect.poll(() => saysOneOf(page, NOT_DONE)).toHaveLength(1)
  await written!().fill('')
  // the person comes back from another window after half a minute, and the record says the same as the empty field
  const looks = page.waitForResponse((one) => isOf('quality.run', one.request().method(), one.url()))
  await page.clock.setSystemTime(Date.now() + 31_000)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await looks
  await settled(page)
  await expect(written!()).toBeVisible()
  expect((await heardOn(page)).filter(({ text }) => hears!.test(text))).toEqual([])
  await written!().fill(words!)
  await press()
  await shows()
  expect(await count()).toBe(1)
})

// Its code, the list and the entry come one after the other, or the card asks the Runtime what holds now, and with each the keyboard goes to another place
for (const name of ['a database that is kept', 'yes on a card in a conversation', 'the answer to a question in a conversation'] as const) {
  test(`over a slow line, what became of it is read out when all has come: ${name}`, async ({ bench, context }) => {
    await listen(context)
    const button = BUTTONS[name]!
    const opened = await button.open(bench, context)
    let isSent = false
    await opened.page.route(/\/api\/|\/assets\/[^/]*\.js$/, async (route) => {
      isSent ||= isOf(button.route, route.request().method(), route.request().url())
      if (isSent) await new Promise((done) => setTimeout(done, 450))
      return route.fallback()
    })
    const before = await opened.count()
    await opened.button().press('Enter')
    await opened.shows()
    expect(await opened.count()).toBe(before + 1)
    await expectHeard(opened.page, button.hears!)
  })
}

// red by chance in Firefox: the page hears in one answer that nothing is left, and the part with the button in another one what became of it
test('the button is told what became of it after the page knows that nothing is left: it is read out all the same', async ({ bench, context }) => {
  const wrong = await pressed(BUTTONS['something of ours that was deleted in the Neo4j of the company, and is put back']!, 'lost', bench, context)
  const { page, repair, hears } = wrong
  await expect.poll(() => saysOneOf(page, NOT_KNOWN)).not.toEqual([])
  let isHeld = true
  await page.route(/\/api\//, async (route) => {
    while (isHeld && isOf('knowledge_facts.differences', route.request().method(), route.request().url())) await new Promise((done) => setTimeout(done, 50))
    return route.fallback()
  })
  const knows = page.waitForResponse(async (answer) => isOf('knowledge_facts.graph', answer.request().method(), answer.url()) && answer.ok() && (await answer.json()).state?.differences === 0, { timeout: 40_000 })
  repair()
  await knows
  // long enough to be drawn
  await page.waitForTimeout(500)
  isHeld = false
  await expectDone(wrong)
  await expectHeard(page, hears!)
  await expect(page.locator('dl').getByText(TEXTS['bases.graph.changed.none']!, { exact: true })).toBeVisible()
})

/** Presses it, and holds the answer back until `answer()`: it is done by then. */
async function heldBack(button: PressedButton, { page, button: its, made, carries }: Opened): Promise<{ answer(): Promise<void> }> {
  const [isDone, isFree] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const isIt = (request: Request): boolean => isOf(button.route, request.method(), request.url())
  await page.route(/\/api\//, async (route) => {
    if (!isIt(route.request())) return route.fallback()
    const answer = made ? { json: made() } : { response: await route.fetch(carries && { postData: carries }) }
    isDone.resolve()
    await isFree.promise
    return route.fulfill(answer)
  })
  await its().press('Enter')
  await isDone.promise
  return {
    async answer() {
      const comes = page.waitForResponse((one) => isIt(one.request()))
      isFree.resolve()
      await comes
    },
  }
}

/** What a page of its own has: it is gone when it is done, and the page with it. */
const LEFT = [
  'a release that is deleted', 'a set of tests that is deleted', 'a round of judging that is deleted', 'a conversation that is deleted', 'a memory that is deleted', 'a value of a workflow that is deleted',
  'an MCP server that is taken away', 'a schedule that is taken away', 'an address for events that is taken away', 'an alert that is taken away',
  'a secret of the area that is deleted', 'a policy for programs that is taken away',
] as const
for (const name of LEFT) {
  const button = BUTTONS[name]!

  test(`the page knows that it is gone before the answer comes, and says it once: ${name}`, async ({ bench, context }) => {
    await context.clock.install()
    await listen(context)
    const opened = await button.open(bench, context)
    const { page, count, shows } = opened
    const before = await count()
    // the person comes back from another window after half a minute, and no request takes as long as the page waits for one
    await context.clock.fastForward(15_000)
    const held = await heldBack(button, opened)
    await context.clock.fastForward(16_000)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    // this one's question stays open until its answer is there, and the page behind it says nothing of its own
    const isLed = name !== 'a policy for programs that is taken away'
    await (isLed ? shows() : expect(page.locator('main').getByText(TEXTS['guard.versions']!, { exact: true })).toHaveCount(0))
    await expect(page.locator('main')).not.toContainText(TEXTS['shell.error.notFound']!)
    await held.answer()
    await shows()
    // longer than a second sentence would wait until it is read out
    await page.waitForTimeout(2_500)
    await expectHeard(page, button.hears!)
    expect(await count()).toBe(before + 1)
  })

  test(`who has gone on to another page before the answer comes stays there: ${name}`, async ({ bench, context }) => {
    const opened = await button.open(bench, context)
    const { page, count } = opened
    const before = await count()
    const held = await heldBack(button, opened)
    // as the button "back" does it: nothing else can be pressed beside a dialog
    const to = new URL(page.url()).pathname.replace(/(\/(areas|work)\/[^/]+\/).*$/, (_, area: string, kind: string) => area + (kind === 'work' ? 'about-me' : 'problems'))
    await page.evaluate((path) => {
      history.pushState(null, '', path)
      dispatchEvent(new PopStateEvent('popstate'))
    }, to)
    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toBeFocused()
    const there = await title.innerText()
    await held.answer()
    await page.waitForTimeout(500)
    expect(new URL(page.url()).pathname).toBe(to)
    await expect(title).toHaveText(there)
    await expect(title).toBeFocused()
    expect(await count()).toBe(before + 1)
  })
}

for (const [name, fault] of [['a release that is deleted', 'refused'], ['the name of a round of judging', 'lost'], ['another name for a conversation', 'refused']] as const)
  test(`who has gone on to another page hears there that it was not done, or that nobody knows it: ${name}, ${fault}`, async ({ bench, context }) => {
    await listen(context)
    const { page, button, count } = await BUTTONS[name]!.open(bench, context)
    const [from, called] = [new URL(page.url()), await page.getByRole('heading', { level: 1 }).innerText()]
    const before = await count()
    const isFree = Promise.withResolvers<void>()
    const isIt = (request: Request): boolean => isOf(BUTTONS[name]!.route, request.method(), request.url())
    await page.route(/\/api\//, async (route) => {
      if (!isIt(route.request())) return route.fallback()
      await isFree.promise
      return fault === 'lost' ? route.abort() : route.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Not with this role.', requestId: 'r-403' } } })
    })
    const sent = page.waitForRequest(isIt)
    await button().press('Enter')
    await sent
    const to = from.pathname.replace(/(\/(areas|work)\/[^/]+\/).*$/, (_, area: string, kind: string) => area + (kind === 'work' ? 'about-me' : 'problems'))
    await page.evaluate((path) => {
      history.pushState(null, '', path)
      dispatchEvent(new PopStateEvent('popstate'))
    }, to)
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
    const line = page.locator('[data-left-behind]')
    await expect(line).toHaveCount(0)
    isFree.resolve()
    await expect(line).toHaveCount(1)
    const says = TEXTS[fault === 'lost' ? 'shell.left.unsure' : 'shell.left.refused']!.replace('{{page}}', called)
    await expect(line).toContainText(says)
    if (fault !== 'lost') await expect(line).toContainText(TEXTS['shell.error.forbidden']!)
    await expect.poll(async () => (await heardOn(page)).filter(({ by, text }) => by === 'alert' && text.includes(says))).toHaveLength(1)
    // nobody is taken away from where they are, and the way back is there
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
    await line.getByRole('link', { name: TEXTS['shell.left.back']! }).press('Enter')
    await expect(page).toHaveURL(from.href)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(called)
    // the page itself shows what holds now
    await expect(line).toHaveCount(0)
    expect(await count()).toBe(before)
  })

/** To another page and back again, as the button "back" does it, so that the page is a new one. */
async function awayAndBack(page: Page): Promise<void> {
  const title = page.getByRole('heading', { level: 1 })
  const was = await title.innerText()
  await page.evaluate((path) => {
    history.pushState(null, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, new URL(page.url()).pathname.replace(/(\/(areas|work)\/[^/]+\/).*$/, (_, area: string, kind: string) => area + (kind === 'work' ? 'about-me' : 'problems')))
  await expect(title).toBeFocused()
  await expect(title).not.toHaveText(was)
  await page.goBack()
  await expect(title).toHaveText(was)
  await expect(title).toBeFocused()
}

test('who has come back before something is made stays with the next one that they have begun', async ({ bench, context }) => {
  const button = BUTTONS['a request of a person about their data that somebody notes']!
  const opened = await button.open(bench, context)
  const { page, count } = opened
  const before = await count()
  const held = await heldBack(button, opened)
  await awayAndBack(page)
  const { href } = new URL(page.url())
  const next = page.locator('main').getByRole('textbox').first()
  await next.fill('The next one')
  await held.answer()
  await page.waitForTimeout(500)
  expect(page.url()).toBe(href)
  await expect(next).toHaveValue('The next one')
  await expect(next).toBeFocused()
  expect(await count()).toBe(before + 1)
})

test('who has come back before something is refused hears it there', async ({ bench, context }) => {
  const button = BUTTONS['another name for a conversation']!
  const opened = await button.open(bench, context)
  const { page, count } = opened
  const before = await count()
  const isFree = Promise.withResolvers<void>()
  const isIt = (request: Request): boolean => isOf(button.route, request.method(), request.url())
  await page.route(/\/api\//, async (route) => {
    if (!isIt(route.request())) return route.fallback()
    await isFree.promise
    return route.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Not with this role.', requestId: 'r-403' } } })
  })
  const sent = page.waitForRequest(isIt)
  await opened.button().press('Enter')
  await sent
  await awayAndBack(page)
  isFree.resolve()
  await expect(page.locator('[data-left-behind]')).toHaveCount(1)
  await expect(page.locator('[data-left-behind]')).toContainText(TEXTS['shell.error.forbidden']!)
  expect(await count()).toBe(before)
})

// red in WebKit, where the page hears of the work only after the question knows that it was answered
test('the question goes a moment after its yes, and takes neither the place of the keyboard nor the sentence with it', async ({ bench, context }) => {
  const button = BUTTONS['yes to a pull request beside the work']!
  await listen(context)
  const { page, button: its, count, shows } = await button.open(bench, context)
  const answered = { isSent: false, isHeld: true }
  await page.route(/\/api\//, async (route) => {
    const is = (id: RouteId): boolean => isOf(id, route.request().method(), route.request().url())
    answered.isSent ||= is(button.route)
    while (answered.isSent && answered.isHeld && is('runs.workbenches')) await new Promise((done) => setTimeout(done, 50))
    return route.fallback()
  })
  const before = await count()
  await its().press('Enter')
  await expect(page.locator('[data-asks]').getByRole('heading', { level: 3 })).toBeFocused()
  // longer than a sentence waits for the focus to rest
  await page.waitForTimeout(600)
  answered.isHeld = false
  await shows()
  await expect(page.locator('[data-workbench]').getByRole('heading', { level: 2 })).toBeFocused()
  await expectHeard(page, button.hears!)
  expect(await count()).toBe(before + 1)
})

test('the keyboard is on the button again when the question to sign in goes and the button comes back in the same moment', async ({ bench, context }) => {
  const button = BUTTONS['a release that is retired']!
  // the page hears that the session is over, and the rest of the answer comes when the question is gone, before the browser has drawn that
  await context.addInitScript(() => {
    const [ask, gone] = [globalThis.fetch, new Promise((done) => document.addEventListener('close', ({ target }) => (target as Element).getAttribute('aria-labelledby') === 'signed-out' && done(null), true))]
    globalThis.fetch = (async (...asked: Parameters<typeof fetch>) => {
      const answer = await ask(...asked)
      if (answer.status !== 401 || (asked[1]?.method ?? 'GET') === 'GET') return answer
      const words = await answer.text()
      return Object.assign(new Response(null, answer), { json: () => gone.then(() => JSON.parse(words)), text: () => gone.then(() => words) })
    }) as typeof fetch
  })
  const { page, button: its } = await button.open(bench, context)
  let isOver = false
  await page.route(/\/api\//, (route) => {
    isOver ||= isOf(button.route, route.request().method(), route.request().url())
    return isOver ? route.fulfill(SIGNED_OUT) : route.fallback()
  })
  await its().press('Enter')
  const question = page.getByRole('dialog', { name: 'You are signed out' })
  await expect(question).toBeVisible()
  await expect(its()).toBeDisabled()
  await page.unroute(/\/api\//)
  await expect(question).toBeHidden({ timeout: 40_000 })
  await expect(its()).toBeEnabled()
  await expect(its()).toBeFocused()
})

test('on a phone, the button of a dialog stays under the finger while it is sent: a second tap must not hit "Go back"', async ({ bench, context }) => {
  const wrong = await pressed(BUTTONS['a release that is retired']!, 'slow', bench, context, { width: 360, height: 740 })
  const place = wrong.place!
  await expect(wrong.page.getByText(TEXTS['reason.sends']!)).toBeVisible()
  await wrong.page.mouse.click(place.x + place.width / 2, place.y + place.height / 2)
  await expect(wrong.button()).toBeVisible({ timeout: 500 })
  const now = (await wrong.button().boundingBox())!
  expect(now.x).toBe(place.x)
  expect(now.y).toBeLessThan(place.y + place.height / 2)
  expect(now.y + now.height).toBeGreaterThan(place.y + place.height / 2)
  wrong.repair()
  await expectDone(wrong)
  expect(wrong.sent()).toBe(1)
})

test('each request of the Console that changes something has its button here', () => {
  // what the checks of a program make of an example (guard.e2e.ts loses its answer), a search whose text is too long for an address, what a link is good for and an entry of a long list, which stand in no address, what a server offers, what became of an action, whose account a connection has, whether a program of an agent comes out the same, a question to the facts of documents, what the systems have of a thing in them, what is in a database, what a search over several bases, a round of judging or a set of tests would take, and whether a record is as it was written. changes-overview.e2e.ts, mcp.e2e.ts, other-agents.e2e.ts, kept-values.e2e.ts, repeat.e2e.ts, calculate.e2e.ts, knowledge-facts-corners.e2e.ts, company-map-records.e2e.ts and questions-page.e2e.ts break those answers
  // What a maker of models has, and a try of one before it is saved, keep nothing: makers.e2e.ts loses their answer. What an agent would get from the memory is only shown, and so are the tools that a server has for a memory: memory-tools.e2e.ts loses that answer. A trial of an account outside begins one machine there and ends it, and changes nothing here: outside-places.e2e.ts loses its answer.
  // What stands in a table, and which of its lines fit, is only looked at before a list begins: start-lists.e2e.ts loses both answers.
  const CHANGES_NOTHING: readonly string[] = ['models.look_at_maker', 'models.look_again', 'models.try_model', 'page_reading.try', 'memory.try', 'memory.service_tools', 'guard.ask', 'case_sets.look', 'case_sets.open', 'rechecks.look', 'rechecks.next', 'connections.check.account', 'event_addresses.look', 'knowledge_bases.search', 'knowledge_bases.try_page', 'actions.look', 'pages.find', 'outside_page.look', 'kept.look', 'connections.questions.look', 'connections.questions.draft', 'knowledge_facts.ask', 'knowledge_facts.records', 'knowledge_facts.records_list', 'knowledge_groups.search', 'outside_places.try', 'quality_rounds.look', 'mcp_servers.look', 'mcp_servers.look_again', 'mcp_servers.for_package', 'other_agents.look', 'other_agents.look_again', 'other_agents.for_package', 'runs.program_again', 'schedules.look', 'start_lists.check', 'start_lists.read', 'changes.check_seal']
  // a file goes on by itself after each of these faults, without a press. start-with-file.e2e.ts and knowledge-base-files.e2e.ts break it at each place.
  // A measure of a model asks for its next texts by itself, and what was judged is not judged twice: judged-rules.e2e.ts
  // Where somebody is in a short tour is kept without a word, and nothing is lost when it is not: tours.e2e.ts
  // What broke on a page is told once without a word, and nothing waits for the answer: broken-page.e2e.ts
  const BY_ITSELF: readonly string[] = ['broken_pages.tell', 'files.begin', 'files.go_on', 'files.drop', 'knowledge_bases.begin_file', 'knowledge_bases.go_on_with_file', 'knowledge_bases.drop_file', 'rule_measures.go', 'my_tours.keep']
  // A link that nobody was told of lies there for a day, as a file does that no run began with. The page says that it was not taken, and the next press takes it: start-with-link.e2e.ts
  const ONE_MORE_IS_NOTHING: readonly string[] = ['files.link']
  const files = readdirSync(SOURCES, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !/__tests__|api[\\/]routes\.ts$/.test(file))
  // `needs` only asks whether somebody may do it, such as for the way to the page that does
  const named = files.flatMap((file) => [...readFileSync(join(SOURCES, file), 'utf8').matchAll(/(?<!needs: )'([a-z_]+(?:\.[a-z_]+)+)'/g)].map(([, id]) => id!))
  const changing = named.filter((id) => Object.hasOwn(API_ROUTES, id) && API_ROUTES[id as RouteId].method !== 'GET' && !CHANGES_NOTHING.includes(id) && !BY_ITSELF.includes(id) && !ONE_MORE_IS_NOTHING.includes(id))
  expect(changing.length).toBeGreaterThan(0)
  expect([...new Set(changing)].sort()).toEqual([...new Set(Object.values(BUTTONS).map(({ route }) => route))].sort())
})
