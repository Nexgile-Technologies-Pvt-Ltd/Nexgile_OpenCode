/**
 * Studio on the local stack (STU-1): its switch is off by default, so a test opens it for its own organisation only and
 * closes it again. Both wait until the platform answers with the new value, so a page that loads afterwards has it.
 */
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { NewPartsGroup } from '@nexgile/agent-spec/new-parts'
import { STUDIO_GROUPS } from '@nexgile/agent-spec/parts'
import { expectRoomForThumbs } from '../../../../agent-console/e2e/support/thumbs.ts'
import { setFlag } from '../../support/admin.ts'
import { signedInRequestContext } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'

export interface StudioOrg {
  id: string
  slug: string
}

/**
 * A page of the account asks for the switches of every organisation of the person, and the organisations of the tests beside this one are deleted meanwhile: only for those a 404 is
 * right. Call it before such a page is opened.
 */
export function othersAreDeleted(guard: { allow(pattern: RegExp): void }, org: StudioOrg): void {
  guard.allow(new RegExp(`/api/v1/orgs/(?!${org.id})[0-9a-f-]+/flags$`))
}

/** Studio's addresses, as in apps/web/src/studio/paths.ts. */
export const studioPaths = { home: (slug: string) => `/o/${slug}/studio` }

/** Waits until `studio.enabled` reads `on` for the organisation, asked by a member (`request`). */
async function reads(request: APIRequestContext, org: StudioOrg, on: boolean): Promise<void> {
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['studio.enabled'], { timeout: 30_000 }).toBe(on)
}

/** With `NEXGILE_TEST_PARTS=all` a test has every group of new parts on, but for those that it turns off itself (`setGaps(…, false)`): RDY-2 (#2128), docs/agents/new-parts.md. */
export const ALL_ON = process.env.NEXGILE_TEST_PARTS === 'all'
export const GROUPS = Object.keys(STUDIO_GROUPS) as NewPartsGroup[]

/**
 * `without`: the test is about how something is without these groups, so they are off in the mode too. `tours`: as in `setGaps`, for the mode that turns on `lib` here. `every`: the test
 * is about all of them together, so they are on whatever the mode.
 */
export async function openStudio(request: APIRequestContext, org: StudioOrg, { without = [], tours = false, every = ALL_ON }: { without?: readonly NewPartsGroup[]; tours?: boolean; every?: boolean } = {}): Promise<void> {
  const on = every ? GROUPS.filter((group) => !without.includes(group)) : []
  await setFlag('studio.enabled', '--allow-org', org.slug)
  for (const group of on) await setFlag(`studio.gaps.${group}`, '--allow-org', org.slug)
  await reads(request, org, true)
  if (on.length === 0) return
  const client = platformClient(request)
  await expect.poll(async () => { const { flags } = await client.call('flags.org', { params: { orgId: org.id } }); return on.filter((group) => !flags[`studio.gaps.${group}`]) }, { timeout: 30_000 }).toEqual([])
  if (on.includes('lib') && !tours) await noTour(request, org)
}
/** For one test that says what stands where without any group, and then turns on some of them. Without the mode, all of them are off anyway. */
export async function noGaps(request: APIRequestContext, org: StudioOrg): Promise<void> {
  if (!ALL_ON) return
  for (const group of GROUPS) await setFlag(`studio.gaps.${group}`, '--remove-allow-org', org.slug)
  await expect.poll(async () => { const { flags } = await platformClient(request).call('flags.org', { params: { orgId: org.id } }); return GROUPS.filter((group) => flags[`studio.gaps.${group}`]) }, { timeout: 30_000 }).toEqual([])
}
const noTour = (request: APIRequestContext, org: StudioOrg) => platformClient(request).call('studio.tours.keep', { params: { orgId: org.id, tour: 'first_project' }, body: { step: null, address: null, quiet: true } })

export async function closeStudio(request: APIRequestContext, org: StudioOrg): Promise<void> {
  await setFlag('studio.enabled', '--remove-allow-org', org.slug)
  await reads(request, org, false)
}

/**
 * A group of new parts of Studio (plan #1959, `studio.gaps.<group>`), off by default like Studio. Close what a test opened. With `lib`, no short tour
 * comes to whoever asks: its card would lie on a page that the test is not about. A test of the tours (tours.e2e.ts) wants them.
 */
export async function setGaps(request: APIRequestContext, org: StudioOrg, group: NewPartsGroup, on: boolean, { tours = false } = {}): Promise<void> {
  const key = `studio.gaps.${group}` as const
  await setFlag(key, on ? '--allow-org' : '--remove-allow-org', org.slug)
  const client = platformClient(request)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: org.id } })).flags[key], { timeout: 30_000 }).toBe(on)
  if (group === 'lib' && on && !tours) await noTour(request, org)
}

/** The newest message of Studio in this person's inbox, with its link, for this organisation. `about`: what it says it is about. */
export async function openNotice(page: Page, org: { name: string }, about?: string): Promise<Locator> {
  await page.goto('/inbox')
  const notices = page.locator('[data-inbox-item]').filter({ has: page.locator('[data-inbox-link]') })
  await expect(notices.first()).toBeVisible()
  // whoever belongs to one organisation has nothing to choose
  const choose = page.locator('select[data-inbox-org]')
  if (await choose.count() > 0) await choose.selectOption({ label: org.name })
  const notice = (about === undefined ? notices : notices.filter({ hasText: about })).first()
  await expect(notice).toBeVisible()
  return notice
}

/**
 * Turns Studio off when a test is over. The page goes first: an open page asks for its project again every few seconds,
 * and a 403 in this moment would fail a test that had passed.
 */
export async function leaveStudio(page: Page, org: StudioOrg & { owner?: { email: string } }): Promise<void> {
  await page.goto('about:blank').catch(() => {})
  try {
    await closeStudio(page.request, org)
  } catch (error) {
    // WebKit for Linux crashes at times when a page goes that still asks for something ("encountered an internal error"), and its cookies are gone with that
    if (test.info().project.name !== 'webkit' || (error as { status?: number }).status !== 401 || !org.owner) throw error
    const { request } = await signedInRequestContext(org.owner.email)
    await closeStudio(request, org).finally(() => request.dispose())
  }
}

/** The header's link of a product. */
export const productLink = (page: Page, area: 'home' | 'agents' | 'specs' | 'studio') => page.locator(`header [data-product-nav] [data-product-link="${area}"]`)

/** No part of the page is wider than the window. */
export async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const boxes = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main, [data-shell-frame] > header')].map(e => ({ tag: e.tagName.toLowerCase(), scroll: e.scrollWidth, client: e.clientWidth })))
  for (const box of boxes) expect(box.scroll, `${what}: ${box.tag} is ${box.scroll} px wide in ${box.client} px`).toBeLessThanOrEqual(box.client + 1)
  await expectWholeWords(page, what)
  // other products use this too, and give a thumb more room in their own way (`finger-room.css`)
  if (test.info().file.includes('/e2e/studio/')) await expectRoomForThumbs(page)
}

/**
 * No number and no word of up to 14 letters is broken in its middle: a box that is too narrow for "Finance" shows it as six lines, and nothing is wide for
 * it. Text that is meant to break anywhere (code, addresses, what a person made up with many letters) is no such word.
 */
export async function expectWholeWords(page: Page, what: string): Promise<void> {
  const broken = () => page.evaluate(() => {
    const found: string[] = []
    /** Such as the head of a table whose rows stand below each other. */
    const isForEarsOnly = (box: Element | null): boolean => box !== null && (getComputedStyle(box).clipPath === 'inset(50%)' || isForEarsOnly(box.parentElement))
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = texts.nextNode() as Text | null, looked = 0; node && looked < 5000; node = texts.nextNode() as Text | null) {
      const box = node.parentElement
      if (!box || node.data.trim() === '' || box.closest('script, style, svg, pre, code, textarea, .cm-editor, details:not([open]) > :not(summary)')) continue
      const { fontSize, visibility } = getComputedStyle(box)
      const { width, height } = box.getBoundingClientRect()
      if (visibility !== 'visible' || width < 3 || height < 1.8 * Number.parseFloat(fontSize)) continue
      for (const { 0: word, index } of node.data.matchAll(/(?<![^\s“”„‘’(])(?:\p{L}{3,14}|\d[\d.,]{1,12}\d)(?=[,.;:!?]*(?:[\s“”’)]|$))/gu)) {
        looked++
        range.setStart(node, index)
        range.setEnd(node, index + word.length)
        const lines = new Set([...range.getClientRects()].filter((part) => part.width > 0).map((part) => Math.round(part.top)))
        if (lines.size > 1 && !isForEarsOnly(box)) found.push(`"${word}" stands in ${lines.size} lines of "${node.data.trim().slice(0, 60)}", in ${Math.round(width)} px`)
      }
    }
    return found.slice(0, 5)
  })
  // right after the window has become narrow a table still stands as it was: it reads its new room first, on a slow computer later than this look
  await expect.poll(broken, { message: `${what}: words that are broken in their middle` }).toEqual([])
}

/**
 * Tab, and from the end of the page on at its start, as in Chrome. Firefox goes from there to its own bar, where nothing here can press a key:
 * Playwright's Firefox does not tell the page, whose last stop then keeps the focus whatever is pressed. From that bar a person's Tab comes to
 * the first link of the page.
 */
export async function pressTab(page: Page): Promise<void> {
  const before = await page.evaluateHandle(() => document.activeElement)
  await page.keyboard.press('Tab')
  if (page.context().browser()?.browserType().name() === 'firefox') {
    await before.evaluate((was) => {
      const at = document.activeElement
      // the day, the month and the calendar of a field for a day are stops of their own in it
      const isInField = at instanceof HTMLInputElement && at.type === 'date'
      if (at === document.body || (at === was && !isInField)) document.querySelector<HTMLElement>('a[href="#main"]')?.focus()
    })
  }
  await before.dispose()
}

/**
 * The keyboard comes to this, forwards and backwards, and the bar that stays (`src/studio/kept-bar.ts`) does not lie over it, wherever the page stands just now:
 * above what one sees, wholly and half behind the bar, in the middle, and below.
 */
export async function expectNeverBehindTheBar(page: Page, one: Locator): Promise<void> {
  const where = () => one.evaluate((it) => {
    const [box, bar] = [it.getBoundingClientRect(), document.querySelector('[data-kept-bar]')!.getBoundingClientRect()]
    const isHit = (y: number) => it.contains(document.elementFromPoint(box.x + box.width / 2, y))
    return { isUnder: box.bottom > bar.top && box.top < bar.bottom, isSeen: isHit(box.top + 3) && isHit(box.bottom - 3) }
  })
  const ways: Array<['Tab' | 'Shift+Tab', Locator]> = []
  for (const [there, back] of [['Shift+Tab', 'Tab'], ['Tab', 'Shift+Tab']] as const) {
    await one.focus()
    await page.keyboard.press(there)
    const name = `beside-${back}`
    await page.evaluate((mark) => document.activeElement!.setAttribute('data-test-stop', mark), name)
    ways.push([back, page.locator(`[data-test-stop="${name}"]`)])
  }
  /** Where the bar lies while it stays: a bar at the top may have a place further down as long as nothing is scrolled. */
  const { bar, high, below } = await page.locator('[data-kept-bar]').evaluate((it: HTMLElement) => {
    const box = it.closest('[data-has-kept-bar]')!
    const [from, to] = box === document.documentElement ? [0, window.innerHeight] : [box.getBoundingClientRect().top, box.getBoundingClientRect().bottom]
    const [high, style] = [it.offsetHeight, getComputedStyle(it)]
    return { bar: it.dataset.keptBar === 'top' ? from + parseFloat(style.top) : to - high - parseFloat(style.bottom), high, below: to }
  })
  let wasUnder = 0
  for (const top of [-80, bar - 20, bar + 8, bar + high - 12, Math.round(below / 2), below + 80])
    for (const [key, from] of ways) {
      await from.evaluate((it: HTMLElement) => it.focus({ preventScroll: true }))
      await one.evaluate((it, to) => it.closest('[data-has-kept-bar]')!.scrollBy({ top: it.getBoundingClientRect().top - to, behavior: 'instant' }), top)
      if ((await where()).isUnder) wasUnder++
      await page.keyboard.press(key)
      await expect(one).toBeFocused()
      expect({ top, key, ...(await where()) }).toEqual({ top, key, isUnder: false, isSeen: true })
    }
  // otherwise the page was too short to try anything
  expect(wasUnder).toBeGreaterThan(1)
}

/** What the keyboard is on can be seen: nothing lies over it, such as a bar that stays at the bottom. */
export async function expectFocusInSight(page: Page): Promise<void> {
  const isSeen = () => page.evaluate(() => {
    const on = document.activeElement!
    const box = on.getBoundingClientRect()
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + Math.min(box.height / 2, 10))
    return at !== null && (on.contains(at) || at.contains(on) || at.closest('label')?.contains(on) === true)
  })
  // a message of the test beside this one, such as an approval of the same owner, lies over the end of the page for some seconds
  await expect.poll(isSeen, { message: await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 200)), timeout: 15_000 }).toBe(true)
}
