/**
 * SHL-6 (#1883): every page of a project, at every width, for everybody who may be there, in one project that is well
 * filled (`buildBigProject`).
 *
 * It begins at one page of each kind of thing and goes on where the pages lead: the project's menu, **All tools**, the settings and the links
 * in the pages, up to three of a kind. A new tool or list is so looked at without a line here.
 *
 * - From 320 to 2560 pixels no page scrolls sideways.
 * - On a computer nothing lies over a control or over other text, with the list and the panel open beside the page (`support/lies-over.ts`).
 * - On a phone (390 and 320 pixels, with a finger) everything that can be pressed answers on 44 by 44 pixels (`support/thumb.ts`).
 * - Made larger by 200 and 400 percent (a window of 640 by 450 and of 320 by 256 pixels) and with letters twice as large, no page scrolls
 *   sideways, and the bars above the page leave it most of the window, also the list of the documents beside a text.
 * - In a low window (a laptop that draws everything at 125 percent, a phone on its side) each button, field and link can be reached, and what
 *   stays in its place leaves room for the page (`@nexgile/ui/low-window`).
 * - Light and dark, on a phone and on a computer, axe finds nothing serious or critical.
 * - No two buttons or fields of a page say the same (`support/same-names.ts`).
 * - In the built app a page looks the same whichever of the style files was loaded last (`support/style-order.ts`).
 * - On paper (Ctrl+P) each page says its name, fits the sheet and cuts nothing off (`support/on-paper.ts`).
 * - With a contrast theme of the system nothing is lost that a colour, a background or a shadow says (`support/high-contrast.ts`).
 * - What has no words can be seen (WCAG 1.4.11, `@nexgile/ui/pale-parts`): the edge of a field, a box to tick, the sign on a button and the
 *   line of the focus, in light and dark.
 * - For who asked the system for less motion (the Editor) all of this holds too, and nothing slides, turns or goes round for ever, from
 *   the first moment of a page on (`support/less-motion.ts`).
 * - As Owner, Editor, Viewer and as a guest with the whole project: each link leads to a page that is there, and nothing a page asks for is
 *   refused.
 * - Two teams with a part of the project each (`docs/specs/areas.md`): the same of the pages that a part has, and on none of them, nor in a tip
 *   or an address, stands a word of what is the other team's or of the rest of the project.
 * - A page that was left open overnight says the next day what it says when it is opened anew (`support/overnight.ts`).
 * - A page that is opened and left again and again keeps nothing of itself: no element, listener, timer or live connection (`support/given-back.ts`).
 * - What a person is typing, and the caret, stay where they are when a minute goes by and when they come back from another tab
 *   (`support/typed-stays.ts`).
 * - A guest has no **All tools**, and nothing on the screen leads to a place that is not for guests, in the project or outside of it.
 *
 * It prints what it found page by page, and fails with the whole list. `NEXGILE_PAGES='requirements, tools'` looks only at the pages whose
 * address has one of these words.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { lostInLowWindow } from '@nexgile/ui/low-window'
import { palePartsOf } from '@nexgile/ui/pale-parts'
import { failingViolations, scanAccessibility } from '../support/axe.ts'
import { keepsSomething, keptByAVisit, watchKept } from '../support/given-back.ts'
import { littleRoom } from '../support/little-room.ts'
import { loadUntilShown } from '../support/load.ts'
import { overnight } from '../support/overnight.ts'
import { signInNew } from '../support/people.ts'
import { isDevelopmentVersion } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { sameNames } from '../support/same-names.ts'
import { sideways } from '../support/sideways.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { isInDocumentMenu } from './support/document-actions.ts'
import { watchMotion } from './support/less-motion.ts'
import { liesOver } from './support/lies-over.ts'
import { openStill } from './support/measure.ts'
import { clientOf, expect, isInDepth, specsPaths, test } from './support/specs-fixtures.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { lostOnPaper } from './support/on-paper.ts'
import { looksDifferent } from './support/style-order.ts'
import { missedByThumb } from './support/thumb.ts'
import { typedIsLost } from './support/typed-stays.ts'

/**
 * So many pages at a time: a person may have five live connections to a project. Beside other tests it is two: three of these tests with four
 * pages each took all the memory of a machine at GitHub, and then a page opened after half a minute or not at all.
 */
const lanes = () => (test.info().config.workers === 1 ? 4 : 2)
/** So many pages of one kind, such as the items of a list, are looked at. */
const OF_A_KIND = 3
/** With so many presses of Tab on each page the line of the focus is looked at. */
const STOPS = 25
/** Under these the next part of the address is the name of a thing. */
const NAMED = /^(s|features|design|product|skills|knowledge)$/
const VIEWER = 'viewer@acme.test'
const MEMBER = 'member@acme.test'

/** The heading of a page. The screen that says that a page fell over, or could not be loaded, has one too. */
const SHOWN = '#main :is(h1, h2):not([role="alert"] *)'

/** One page of each kind of thing, and the places that are only a choice in a page. */
const thingsOf = (shop: BigProject): string[] => [
  '',
  '/tools',
  ...['requirements', 'design', 'tasks', 'impact', 'plan'].map((tab) => `/s/${shop.specs[0]!.slug}/${tab}`),
  '/features/saved-basket',
  '/design/checkout-service',
  '/design?view=list',
  '/design?view=text',
  '/product/who-buys-here',
  `/knowledge/${shop.files[0]}`,
  '/new',
  '/items/board',
  '/items/roadmap',
  `/items/${shop.items[9]}`,
  '/tests/cases/1',
  `/tests/runs/${shop.testRunId}`,
  `/feedback/themes/${shop.themes[0]}`,
  `/feedback/${shop.feedback[0]}`,
  `/automations/${shop.automationId}`,
  `/automations/runs/${shop.automationRunId}`,
]

interface Size {
  width: number
  height: number
  /** What a person set the letters of the browser to, in percent. */
  letters?: number
  /** What scrolls the page has this share of the window, or more. */
  room?: number
}
interface Windows {
  /** The first is the one that axe reads. */
  sizes: readonly Size[]
  /** `widths`: only whether it fits. */
  look: 'phone' | 'computer' | 'axe' | 'widths' | 'zoomed' | 'low' | 'writing' | 'styles' | 'overnight' | 'left'
  /** What axe says of these pages is a test of its own, whose `look` is `axe`. */
  isAxeElsewhere?: true
  /** For a person who asked the system for less motion. */
  isCalm?: true
  /** A finger and a phone, where `look` does not say so. */
  isPhone?: true
}
const onPhone = (...widths: number[]): Windows => ({ sizes: widths.map((width) => ({ width, height: 844 })), look: 'phone' })
const onComputer = (...widths: number[]): Windows => ({ sizes: widths.map((width) => ({ width, height: 900 })), look: 'computer' })
/** Each is a test of its own: with Safari's engine every new width takes a second or two on GitHub's machines, and there are some 140 pages. */
const WHOLE = {
  'is made for a thumb on a phone': onPhone(390, 320),
  'is sound on a computer, on paper and with a contrast theme': { ...onComputer(1280), isAxeElsewhere: true },
  'can be read aloud and has colours to read by, in the light and the dark look': { ...onComputer(1280), look: 'axe' },
  // opened in a wide window: in a narrow one the list of Knowledge lies over its page until somebody closes it
  'fits a window of every width': { ...onComputer(1280, 768, 1024, 1440, 2560), look: 'widths' },
} as const satisfies Record<string, Windows>
/** For who sees less of the same pages. */
const SHORT: readonly Windows[] = [onPhone(390), onComputer(1280)]
const CALM: readonly Windows[] = [{ ...onPhone(390, 320), isCalm: true }, { ...onComputer(1280), isCalm: true }]
/** 1280 by 900 at 200 percent, 1280 by 1024 at 400 percent, and letters of 32 pixels on a computer and on a phone. */
const ZOOMED: readonly Windows[] = [{ sizes: [{ width: 640, height: 450, room: 0.4 }, { width: 320, height: 256, room: 0.9 }, { width: 1280, height: 900, letters: 200 }, { width: 390, height: 844, letters: 200 }], look: 'zoomed' }]
/** An office laptop that draws everything at 125 percent, and a phone on its side. */
const LOW: readonly Windows[] = [{ sizes: [{ width: 1093, height: 500 }, { width: 844, height: 390 }], look: 'low' }]

const WRITING: readonly Windows[] = [{ sizes: [{ width: 1280, height: 900 }], look: 'writing' }]
const OVERNIGHT: readonly Windows[] = [{ sizes: [{ width: 1280, height: 900 }], look: 'overnight' }]
const LEFT: readonly Windows[] = [{ sizes: [{ width: 1280, height: 900 }], look: 'left' }]
const STYLES: readonly Windows[] = [{ sizes: [{ width: 1280, height: 900 }], look: 'styles' }, { sizes: [{ width: 390, height: 844 }], look: 'styles', isPhone: true }]

/** A light page to go to from every other one. */
const NEXT_DOOR = '/tools'

/** The style files of the built app that the walks came across. */
const styles = new Set<string>()

/** What is left to look at, and what was seen: the pages lead to each other. */
class Pages {
  readonly seen = new Set<string>()
  private readonly left: string[] = []
  private readonly kinds = new Map<string, number>()
  private busy = 0
  private readonly asked = (process.env.NEXGILE_PAGES ?? '').split(',').map((one) => one.trim()).filter(Boolean)

  constructor(first: readonly string[], private readonly ofAKind = OF_A_KIND) {
    for (const path of first) this.add(path, true)
  }

  add(path: string, isWanted = false): void {
    if (this.seen.has(path) || (this.asked.length > 0 && !this.asked.some((one) => path.includes(one)))) return
    // "/items/SHOP-3" and "/items/SHOP-4" are of a kind, "/tests/runs" and "/tests/bugs" are not
    const kind = path.split('/').map((part, at, [, place]) => ((at === 2 && NAMED.test(place!)) || (at > 1 && /\d/.test(part)) ? '*' : part)).join('/')
    const known = this.kinds.get(kind) ?? 0
    if (!isWanted && kind.includes('*') && known >= this.ofAKind) return
    this.kinds.set(kind, known + 1)
    this.seen.add(path)
    this.left.push(path)
  }

  /** Every page once; a lane without one waits for what the others find. */
  async forEach(look: (path: string) => Promise<void>): Promise<void> {
    while (this.left.length > 0 || this.busy > 0) {
      const path = this.left.shift()
      if (path === undefined) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        continue
      }
      this.busy++
      try {
        await look(path)
      } finally {
        this.busy--
      }
    }
  }
}

/** What a walk found out. */
interface Found {
  problems: string[]
  /** The pages of the project that it came to. */
  seen: Set<string>
  /** Where the pages lead outside of the project. */
  outside: Set<string>
}

async function resize(page: Page, { width, height, letters }: Size): Promise<void> {
  await page.setViewportSize({ width, height })
  await page.evaluate((percent) => {
    document.documentElement.style.fontSize = percent ? `${percent}%` : ''
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, letters)
}

/** Which of these names stand on the page, in a tip, in what is read aloud or in an address. */
const tracesOf = (page: Page, names: readonly string[]): Promise<string[]> =>
  page.evaluate((names) => {
    const said = [...document.querySelectorAll('*')].flatMap((one) => ['title', 'aria-label', 'aria-description', 'placeholder', 'alt', 'href'].flatMap((name) => one.getAttribute(name) ?? []))
    // options of a closed list and what is hidden count too: it was sent to this person
    const all = [document.title, document.body.textContent ?? '', ...said].join('\n').toLowerCase()
    return names.filter((name) => all.includes(name.toLowerCase()))
  }, names)

async function walk(context: BrowserContext, base: string, pages: Pages, { sizes, look, isCalm, isAxeElsewhere }: Windows, { problems, outside }: Found, notTheirs: readonly string[], night?: Awaited<ReturnType<typeof overnight>>): Promise<void> {
  const page = await context.newPage()
  const errors: string[] = []
  const refused: string[] = []
  page.on('console', (one) => { if (one.type() === 'error') errors.push(one.text().slice(0, 600)) })
  page.on('pageerror', (one) => errors.push(String(one.stack ?? one).slice(0, 600)))
  // The windows side by side, and the tests of another worker, are one person: a sixth stream of theirs waits (guards.ts)
  const waits = (one: { status(): number; url(): string }) => one.status() === 429 && new URL(one.url()).pathname.endsWith('/me/notifications/stream')
  page.on('response', (one) => { if (one.status() >= 400 && !waits(one)) refused.push(`${one.status()} ${one.request().method()} ${new URL(one.url()).pathname}`) })
  const moved = isCalm ? await watchMotion(page) : async () => []
  const isSafari = context.browser()?.browserType().name() === 'webkit'
  let isOpen = false
  await pages.forEach(async (path) => {
    const say = ({ width, letters }: Size, what: string, all: readonly string[]) => {
      for (const one of all) problems.push(`${path || '/'} at ${width}${letters ? `, letters of ${letters} %` : ''}: ${what}: ${one}`)
    }
    const first = sizes[0]!
    await page.emulateMedia({ colorScheme: 'light' })
    await resize(page, first)
    errors.length = 0
    refused.length = 0
    try {
      await loadUntilShown(page, () => openStill(page, base + path, { inApp: isOpen }), page.locator(SHOWN).filter({ visible: true }).first(), { timeout: 30_000 })
      isOpen = true
      if (await page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') }).count() > 0) return say(first, 'is not there', [''])
      say(first, 'refused', refused.splice(0))
      if (notTheirs.length > 0) say(first, 'names what is not theirs', await tracesOf(page, notTheirs))
      for (const to of await page.locator('a[href]').evaluateAll((all) => all.flatMap((one) => ((one as HTMLAnchorElement).origin === location.origin ? [(one as HTMLAnchorElement).pathname] : [])))) {
        if (to.startsWith(`${base}/`)) pages.add(to.slice(base.length))
        else if (to !== base) outside.add(to)
      }
      if (look === 'writing') {
        say(first, 'what is typed is lost', await typedIsLost(page))
        // the next page comes by its address: a link would ask first what becomes of the words
        isOpen = false
        return
      }
      if (look === 'overnight') {
        // its clock goes on from page to page: the next one is opened in the evening again
        isOpen = false
        return say(first, 'left open overnight', await night!.staysTrue(page, (next) => loadUntilShown(next, () => openStill(next, base + path), next.locator(SHOWN).filter({ visible: true }).first(), { timeout: 30_000 })))
      }
      if (look === 'left') {
        const go = (to: string) => () => openStill(page, base + to, { inApp: true })
        const kept = await keptByAVisit(page, go(path), go(path === NEXT_DOOR ? '' : NEXT_DOOR))
        return say(first, 'keeps something of itself when it is left', keepsSomething(kept) ? [JSON.stringify(kept)] : [])
      }
      if (look === 'styles') return say(first, 'looks different with its style files in another order', await looksDifferent(page, styles))
      for (const size of sizes) {
        await resize(page, size)
        say(size, 'wider than the window', await sideways(page))
        if (look === 'phone') say(size, 'too small for a thumb', await missedByThumb(page))
        if (look === 'computer' || look === 'widths') say(size, 'one over the other', await liesOver(page))
        if (look === 'low') say(size, 'lost in a low window', await lostInLowWindow(page))
        if (size.room) say(size, 'has little room', await littleRoom(page, size.room, SHOWN))
      }
      say(first, 'moves', await moved())
      if (look === 'widths' || look === 'low') return
      if (look === 'zoomed') {
        // on a phone's width the list of the documents stands in the place of the text
        const low = sizes.find((size) => size.height < 300)!
        await resize(page, low)
        const opensList = page.locator('[data-frame-open-tree]').filter({ visible: true })
        if (await opensList.count() === 0) return
        await opensList.click({ timeout: 10_000 })
        await page.locator('[data-frame-close-tree]').waitFor({ timeout: 10_000 })
        say(low, 'its list has little room', await littleRoom(page, low.room!, SHOWN))
        return await page.locator('[data-frame-close-tree]').click({ timeout: 10_000 })
      }
      if (look === 'computer') say(first, 'on paper', await lostOnPaper(page))
      await resize(page, first)
      if (look === 'computer') say(first, 'one name for several', await sameNames(page))
      // Safari has no contrast theme: its engine answers the question of the style sheet in a test, and changes no colour
      if (look === 'computer' && !isSafari) say(first, 'with a contrast theme', await lostInHighContrast(page))
      if (isAxeElsewhere) return
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await page.waitForFunction((isDark) => document.documentElement.classList.contains('dark') === isDark, colorScheme === 'dark')
        const serious = failingViolations(await scanAccessibility(page))
        say(first, `axe, ${colorScheme}`, serious.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} (${n.failureSummary?.split('\n').at(1)?.trim()})`).join(' | ')}`))
        say(first, `too pale, ${colorScheme}`, await palePartsOf(page, { stops: look === 'phone' ? 0 : STOPS, chosen: true }))
      }
    } catch (error) {
      say(first, 'does not open', [String(error).split('\n')[0]!, ...errors])
      isOpen = false
    }
  })
  await page.close()
}

/** Every page that this person comes to, and what is wrong with it. */
async function walkAs(browser: Browser, shop: BigProject, who: string, of: Page, windows: readonly Windows[], first: readonly string[], notTheirs: readonly string[] = []): Promise<Found> {
  const base = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const storageState = { cookies: (await of.context().storageState()).cookies, origins: [] }
  const found: Found = { problems: [], seen: new Set(), outside: new Set() }
  for (const one of windows) {
    // one that is opened and left ten times takes half a minute
    const pages = new Pages(first, one.look === 'left' ? 1 : OF_A_KIND)
    const isPhone = one.look === 'phone' || one.isPhone === true
    // a page that is left open overnight is there twice
    await Promise.all(Array.from({ length: one.look === 'overnight' || one.look === 'left' ? 2 : lanes() }, async () => {
      const options = { storageState, viewport: one.sizes[0]!, hasTouch: isPhone, isMobile: isPhone }
      const night = one.look === 'overnight' ? await overnight(browser, options) : undefined
      const context = night?.evening ?? await browser.newContext(options)
      if (one.look === 'left') await watchKept(context)
      try {
        await walk(context, base, pages, one, found, notTheirs, night)
      } finally {
        await (night ?? context).close()
      }
    }))
    for (const path of pages.seen) found.seen.add(path)
  }
  console.log(`[every page] ${who}: ${found.seen.size} pages, ${found.problems.length} problems\n${found.problems.join('\n')}`)
  return found
}

/** The history of the project is not empty. */
const nameVersion = ({ team, documents }: BigProject) =>
  clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId: documents.requirements! }, body: { name: 'For the review' } })

test.afterEach(closeGuests)
// each has a project of its own and takes minutes
test.describe.configure({ mode: 'parallel' })

for (const [what, windows] of Object.entries(WHOLE)) {
  test(`every page of a project ${what}`, async ({ browser, specsTeam }) => {
    test.setTimeout(900_000)
    const shop = await buildBigProject(browser, specsTeam)
    expect((await walkAs(browser, shop, 'the Owner', shop.team.owner.page, [windows], ['/settings/general', ...thingsOf(shop)])).problems).toEqual([])
  })
}

test('made larger by 200 and 400 percent, and with letters twice as large, every page fits the window and has room in it', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  expect((await walkAs(browser, shop, 'the Owner, made larger', shop.team.owner.page, ZOOMED, ['/settings/general', ...thingsOf(shop)])).problems).toEqual([])
})

test('in a low window each button and field of every page can be reached, and what stays in its place leaves room', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'one browser says it for all')
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  expect((await walkAs(browser, shop, 'the Owner, in a low window', shop.team.owner.page, LOW, ['/settings/general', ...thingsOf(shop)])).problems).toEqual([])
})

// `@perf`: the tests of the built app
test('every page looks the same whichever of its style files was loaded last @perf', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  test.skip((await isDevelopmentVersion(shop.team.owner.page)) || browserName !== 'chromium', 'for the files of the built app; the rule is the same in every browser')
  expect((await walkAs(browser, shop, 'the Owner, by another way', shop.team.owner.page, STYLES, ['/settings/general', ...thingsOf(shop)])).problems).toEqual([])
})

test('a minute goes by, or somebody comes back from another tab: on every page what they are typing stays, and the caret with it', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  expect((await walkAs(browser, shop, 'the Owner, who writes', shop.team.owner.page, WRITING, ['/settings/general', '/feedback/connect?open=form', ...thingsOf(shop)])).problems).toEqual([])
})

test('a page that was left open overnight says the next day what it says when it is opened anew', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'one browser says it for all')
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  expect((await walkAs(browser, shop, 'the Owner, the next day', shop.team.owner.page, OVERNIGHT, ['/settings/general', ...thingsOf(shop)])).problems).toEqual([])
})

test('a page that is opened and left again and again keeps nothing of itself @slow', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can count what is kept')
  test.setTimeout(1_800_000)
  const shop = await buildBigProject(browser, specsTeam)
  expect((await walkAs(browser, shop, 'the Owner, again and again', shop.team.owner.page, LEFT, ['/settings/general', ...thingsOf(shop)])).problems).toEqual([])
})

for (const windows of CALM) {
  test(`an Editor with less motion, on a ${windows.look}: what they see leads to pages that are there, nothing is refused, nothing slides, and the pages fit`, async ({ browser, specsTeam }) => {
    test.setTimeout(900_000)
    const shop = await buildBigProject(browser, specsTeam)
    await nameVersion(shop)
    expect((await walkAs(browser, shop, 'an Editor with less motion', shop.editor.page, [windows], thingsOf(shop))).problems).toEqual([])
  })
}

test('a Viewer: what they see leads to pages that are there, nothing is refused, and the pages fit', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam, { members: [{ email: VIEWER, orgRole: 'viewer', role: 'viewer' }] })
  await nameVersion(shop)
  expect((await walkAs(browser, shop, 'a Viewer', shop.team.people[VIEWER]!.page, SHORT, ['', '/tools'])).problems).toEqual([])
})

test('a guest: what they see leads to pages that are there, nothing is refused, the pages fit, and nothing leads to what is not for guests', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  await nameVersion(shop)
  const { team, project } = shop
  const email = newAddress('guest')
  const invited = await clientOf(team).call('specs.guests.invite', { params: { orgId: team.orgId, projectId: project.id }, body: { email, wholeProject: true, role: 'editor', endsOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) } })
  if (invited.result !== 'invited') throw new Error('was a guest already')
  const guest = await newGuest(browser, email)
  await signInNew(guest.page, email, '/account')
  await guest.page.goto(invited.acceptUrl)
  signedInNow(guest)
  await guest.page.locator('[data-guest-open]').click()
  await expect(guest.page.locator('[data-guest-open]')).toHaveCount(0)

  const ofGuest = await walkAs(browser, shop, 'a guest', guest.page, SHORT, [''])
  expect(ofGuest.problems).toEqual([])
  // the guest came to the work and may begin a change, and to nothing about the people, the settings and the rest of the tools
  for (const path of ['/requirements', '/items', '/tests', '/knowledge', '/new']) expect([...ofGuest.seen]).toContain(path)
  expect([...ofGuest.seen].filter((path) => /^\/(tools|settings|automations|skills|history|security|results|changes|releases)/.test(path))).toEqual([])
  // in full depth the search stands in the window's header, on a phone as a button to its page, which looks in what a guest may read
  const search = `${specsPaths.home(team.orgSlug)}/search`
  const inDepth = await isInDepth(team)
  expect([...ofGuest.outside].filter((path) => path.startsWith('/o/'))).toEqual(inDepth ? [search] : [])
  const page = await guest.page.context().newPage()
  if (inDepth) {
    await openStill(page, `${search}?q=basket`)
    await expect(page.locator('[data-search-results] a[href]').first()).toBeVisible()
    // to the search, to the list of the projects, and into this one
    const theirs = [search, specsPaths.home(team.orgSlug), specsPaths.project(team.orgSlug, project.key)]
    const leads = await page.locator('#main a[href]').evaluateAll((all) => all.map((one) => (one as HTMLAnchorElement).pathname))
    expect(leads.filter((path) => path.startsWith('/o/') && !theirs.includes(path) && !path.startsWith(`${theirs[2]}/`))).toEqual([])
  }
  // a page of Knowledge is there to be read
  await openStill(page, `${specsPaths.project(team.orgSlug, project.key)}/knowledge/${shop.files[0]}`)
  await expect(page.locator('[data-knowledge-file-page]')).toContainText('A saved basket is kept for 90 days.')
  await expect(page.locator('[data-knowledge-file-page] [contenteditable="true"]')).toHaveCount(0)
})

test('two teams with a part each: every page of a part is there for them, nothing is refused, and no page names what is of the others', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam, { colleagues: [{ email: MEMBER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'editor' }] })
  const { team, project, features, specs, designs, items } = shop
  const client = clientOf(team)
  const inProject = { orgId: team.orgId, projectId: project.id }
  const give = (email: string, role: 'editor' | 'commenter', part: string) => client.call('specs.areas.put', { params: { ...inProject, userId: team.people[email]!.userId }, body: { role, documentIds: [features[part]!.id] } })
  await give(MEMBER, 'editor', 'basket')
  await give(VIEWER, 'commenter', 'payment')
  // a work item and a test case of each part, beside those that belong to nobody's
  const ofSpec = async (at: number, title: string) => {
    const item = await client.call('specs.workItems.create', { params: inProject, body: { title, specId: specs[at]!.id } })
    await client.call('specs.testCases.create', { params: inProject, body: { title: `${title}, tested`, steps: [{ action: title, expected: 'It works' }], workItems: [item.id] } })
    return item.key
  }
  const ofPayment = await ofSpec(1, 'Try the second card')
  await ofSpec(0, 'Basket on two phones')

  // one word alone ("Checkout") may stand in any text; the project has it in its own name
  const names = (part: string[]) => Object.entries(features).flatMap(([name, { title }]) => (part.includes(name) || !title.includes(' ') ? [] : [title]))
  const basket = ['basket', 'saved-basket', 'basket-merge', 'old-baskets', 'price-check']
  const payment = ['payment', 'card-payment', 'failed-payment-retry', 'invoice-payment', 'discount-codes']
  // the made-up requirements of every spec speak of these
  const inEachSpec = ['saved-basket', 'old-baskets']
  // what stands nowhere in the texts of a part: words of the rest of the project
  const rest = [...Object.values(designs).map(({ title }) => title), 'Winter release', 'Before the release', 'Returns, for the warehouse', 'Keep a basket for 120 days', 'Do business customers pay by invoice?', 'Baskets are lost between devices', 'Set up the test shop', 'Kick-off with customer service', 'What the card provider asks for', 'Tell the warehouse on Mondays']
  const found: Record<string, string[]> = {}
  const main = specs[0]!.slug, retry = specs[1]!.slug
  const ofBasket = await walkAs(browser, shop, 'an Editor of the baskets', team.people[MEMBER]!.page, SHORT, ['', ...['requirements', 'design', 'tasks'].map((tab) => `/s/${main}/${tab}`), '/features/saved-basket', '/items/board', `/items/${items[0]}`, '/tests', '/knowledge'], [...names(basket), ...specs.slice(1).map(({ title }) => title), 'Try the second card', ...rest])
  found.basket = ofBasket.problems
  const ofPayments = await walkAs(browser, shop, 'a Commenter of the payments', team.people[VIEWER]!.page, SHORT, ['', ...['requirements', 'design'].map((tab) => `/s/${retry}/${tab}`), '/features/card-payment', '/items/board', `/items/${ofPayment}`, '/tests', '/knowledge'], [...names([...payment, ...inEachSpec]), ...[0, 2, 5, 6, 7, 8].map((at) => specs[at]!.title), 'Basket on two phones', ...rest])
  found.payment = ofPayments.problems
  expect(found).toEqual({ basket: [], payment: [] })
  // an Editor of a part on an approved document: who decides about the change is said, and no button offers it to end in a refusal
  const page = await team.people[MEMBER]!.page.context().newPage()
  await openStill(page, `${specsPaths.project(team.orgSlug, project.key)}/s/${main}/requirements`)
  const dock = page.locator('[data-review-dock]')
  await expect(dock).toContainText(/approved/i)
  await expect(page.locator('[data-change-decision]')).toHaveCount(0)
  // building is of the whole project: no way leads there, and its address is not there
  expect(await isInDocumentMenu(page, '[data-plan-tab-link]')).toBe(false)
  expect(await isInDocumentMenu(page, '[data-document-action]')).toBe(true)
  await page.goto(`${specsPaths.project(team.orgSlug, project.key)}/s/${main}/plan`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
  // in full depth they have the map of the system, and on it the designs of their own features
  const inDepth = await isInDepth(team)
  const theirs = (part: string[]) => new Set(inDepth ? ['/design', ...part.map((name) => `/design/${name}`)] : [])
  for (const [seen, part] of [[ofBasket.seen, basket], [ofPayments.seen, payment]] as const) {
    expect([...seen].filter((path) => /^\/(tools|settings|automations|skills|security|results|changes|releases|feedback|design)/.test(path) && !theirs(part).has(path.replace(/\?.*$/, '')))).toEqual([])
  }
})
