/**
 * LST-6 (#2406) on the local stack: every page of Cowork, of the settings and of the account, opened by its address, once with every new part on and once with
 * every new part off, for an Owner and for a Viewer, on a wide window and on a phone. What is asked of each one of them:
 *
 * - It opens: it has a heading of its own, no name of a text and no value that is missing stands on it, and nothing that it asks the platform for fails or is refused.
 * - It holds: nothing is cut, lies on something else or reaches past the edge, a thumb hits everything on a phone, and everybody can read it.
 * - A part that is off is nowhere: its address says so, and no menu leads there.
 * - In a low window (a laptop that draws everything at 125 percent, a phone on its side) each button, field and link can be reached, and what stays in its
 *   place leaves room for the page.
 * - With what somebody has set for themselves it holds as well: a contrast theme of the system, less motion, lines and letters further apart, letters of twice
 *   the size, a zoom of 200 and 400 percent; and so it does in a very wide window, on paper, and read aloud, where no two controls have one name.
 * - A page that was left open overnight says the next day what it says when it is opened anew: "2 hours ago" goes on (`support/overnight.ts`).
 * - A page that is opened and left again and again keeps nothing of itself: no element, listener, timer or live connection (`support/given-back.ts`).
 *
 * The pages are read from the lists that the app itself works with, so a new page is looked at from its first day. What the pages do, and how they look with
 * much on them, is in the test of each part.
 */
import { join } from 'node:path'
import type { Page, Response } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { lostInLowWindow } from '@nexgile/ui/low-window'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { palePartsOf } from '@nexgile/ui/pale-parts'
import { lostWithWideText } from '@nexgile/ui/wide-text'
import { watchMotion } from './specs/support/less-motion.ts'
import { openStill } from './specs/support/measure.ts'
import { everyPartOf } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { account, areas, type Place, settings } from './support/every-place.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { keepsSomething, keptByAVisit, watchKept } from './support/given-back.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { setLetters } from './support/letters.ts'
import { littleRoom } from './support/little-room.ts'
import { freshOwner } from './support/notifications.ts'
import { overnight } from './support/overnight.ts'
import { STAGING_DIR } from './support/people.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { sameNames } from './support/same-names.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

const WIDE = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

/** What no person wrote and no person should read: the name of a text, a place that was not filled, a value that is missing. */
const NOT_FOR_PEOPLE = /\b(?:web|cloud|settings|chat|specs|common)\.[a-z]\w+(?:\.\w+)+\b|\{\{\w+\}\}|\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/

/** What leads to something that somebody with a right to change it does. Their own token, secret, deputy and picture are a Viewer's too. */
const TO_CHANGE = /^(Connect|Add|New|Create|Invite|Set it up|Set up|Turn on|Scan now|Write it for me|Pair)\b/

/** What stands in an empty message box is one line on purpose (`RichTextInput`). */
const CUT_ON_PURPOSE = '[role="textbox"] + div'
/** With letters of twice the size the name of the workspace ends in "…" where it opens the list of them all, in which it stands whole. */
const CUT_WITH_LARGE_LETTERS = `${CUT_ON_PURPOSE}, [data-workspace-switcher]`

/** Opens each place, looks at it, and answers with what is wrong with any of them. */
async function look(page: Page, org: TestOrg, places: readonly Place[], isOn: boolean, role: 'owner' | 'viewer'): Promise<string[]> {
  const wrong: string[] = []
  const isPhone = page.viewportSize()!.width === PHONE.width
  let at = ''
  const say = (what: string): void => {
    wrong.push(`${at}: ${what}`)
    if (process.env.NEXGILE_WALK_LOG) console.log(wrong.at(-1))
  }
  const answered = (response: Response): void => {
    const { pathname } = new URL(response.url())
    // the list of all work asks each organisation of the person, and one without that part says no; a plan without single sign-on says so, and the page with it
    const isOthers = /^\/api\/v1\/orgs\/([^/]+)/.exec(pathname)?.[1]
    if (response.status() < 400 || !pathname.startsWith('/api/') || (isOthers && isOthers !== org.id) || (at === 'settings sso' && response.status() === 402)) return
    say(`${response.status()} for ${response.request().method()} ${pathname}`)
  }
  page.on('response', answered)
  for (const place of places) {
    at = place.name
    await page.goto(place.address.replace(':orgSlug', org.slug))
    await expect(page.locator('main :is(h1, h2), [data-composer-mode]').filter({ visible: true }).first(), at).toBeVisible({ timeout: 90_000 })
    await hasLoaded(page)
    const isShut = (await page.locator('[data-feature-flag]').count()) > 0 || (await page.getByRole('heading', { name: en('web.shell.notFound.title'), exact: true }).count()) > 0
    // whoever may not open a page of the settings hears that first, whether its part is on or not
    const isRefused = role === 'viewer' && (await page.getByRole('heading', { name: en('web.settings.notAllowedTitle'), exact: true }).count()) > 0
    if (!isRefused && isShut !== (place.isPart && !isOn)) say(isShut ? 'is off' : 'is there')
    const headings = await page.getByRole('heading', { level: 1 }).allInnerTexts()
    // Cowork has a list and a chat beside each other, each with its own
    if (headings.length !== 1 && !(at === 'cowork' && headings.length === 2)) say(`${headings.length} headings of the page: ${headings.join(', ')}`)
    const unread = NOT_FOR_PEOPLE.exec(await page.locator('body').innerText())
    if (unread) say(`"${unread[0]}"`)
    for (const { kind, text, where } of await layoutProblems(page, CUT_ON_PURPOSE)) say(`${kind}: ${text} (${where})`)
    // what an account holds is a Viewer's own, and New in Cowork says why there is none for them (`cowork.e2e.ts`)
    if (role === 'viewer' && at !== 'cowork' && !at.startsWith('account')) {
      for (const offered of await page.locator('main :is(a[href], button):visible').allInnerTexts()) if (TO_CHANGE.test(offered.trim())) say(`a Viewer is offered "${offered.trim()}"`)
    }
    if (isPhone) {
      const { wide, small } = await onPhone(page)
      for (const one of wide) say(`too wide: ${one}`)
      for (const one of small) say(`too small: ${one}`)
    }
    await expectNoSeriousViolations(page).catch((error: Error) => say(error.message.slice(0, 500)))
    const folder = process.env.NEXGILE_E2E_PICTURES
    if (folder) await page.screenshot({ path: join(folder, `${test.info().title.replace(/[^a-z]+/gi, '-')}-${at.replace(/\W+/g, '-')}.jpg`), type: 'jpeg', quality: 60 })
  }
  page.off('response', answered)
  return wrong
}

/** Where the menus of a page lead. */
const leadsTo = (page: Page): Promise<string[]> => page.locator('a[href]').evaluateAll((links) => links.map((one) => new URL((one as HTMLAnchorElement).href).pathname))

// The account shows a part as soon as one organisation of the person has it, and the looks run beside each other: each has an Owner of its own
test.use({ orgOwner: freshOwner('every-page') })
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not'))
test.describe.configure({ mode: 'parallel' })
let changed: TestOrg | null = null
test.afterEach(async () => {
  if (changed) await everyPartOf(changed, 'asBefore')
  changed = null
})

/** Each of the three with each of the others. An Owner sees the most, and on a phone that has the least room. */
const LOOKS = [
  { isOn: true, role: 'owner', size: WIDE },
  { isOn: true, role: 'owner', size: PHONE },
  { isOn: true, role: 'viewer', size: PHONE },
  { isOn: false, role: 'owner', size: PHONE },
  { isOn: false, role: 'viewer', size: WIDE },
] as const

/** In two halves: a tab that loads every page of the app one after the other needs more and more memory. */
const HALVES = [
  ['Cowork and the account', () => [...areas(), ...account()]],
  ['the settings', settings],
] as const

for (const { isOn, role, size } of LOOKS) {
  test.describe(() => {
    test.use({ viewport: size, hasTouch: size === PHONE })
    for (const [half, placesOf] of HALVES) {
      test(`every page of ${half} with every part ${isOn ? 'on' : 'off'}, for ${role === 'owner' ? 'an Owner' : 'a Viewer'} ${size === PHONE ? 'on a phone' : 'at a desk'} @slow`, async ({ page, org, addMember, consoleGuard }) => {
        test.setTimeout(900_000)
        // what fails is in the list with the page that asked for it
        consoleGuard.allow(/Failed to load resource/)
        changed = org
        expect((await everyPartOf(org, isOn ? 'on' : 'off')).length).toBeGreaterThan(40)
        if (role === 'viewer') {
          const email = `lst6-page-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`
          await addMember(org, email, 'viewer')
          await signInAs(page, email, '/account')
        }
        const places = placesOf()
        expect(places.length).toBeGreaterThan(20)
        const only = process.env.NEXGILE_WALK_ONLY?.split(',')
        expect(await look(page, org, only ? places.filter(({ name }) => only.includes(name)) : places, isOn, role)).toEqual([])
        if (isOn) return
        for (const from of [`/o/${org.slug}/agents`, `/o/${org.slug}/settings/general`, '/account']) {
          await page.goto(from)
          await hasLoaded(page)
          const shut = places.filter(({ isPart }) => isPart).map(({ address }) => address.replace(':orgSlug', org.slug))
          expect((await leadsTo(page)).filter((path) => shut.includes(path)), `what ${from} leads to`).toEqual([])
        }
      })
    }
  })
}

for (const [half, placesOf] of HALVES) {
  test(`in a low window each button and field of every page of ${half} can be reached, and what stays in its place leaves room @slow`, async ({ page, org, browserName, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'one browser says it for all')
    test.setTimeout(900_000)
    consoleGuard.allow(/Failed to load resource/)
    changed = org
    await everyPartOf(org, 'on')
    const lost: string[] = []
    for (const { name, address } of placesOf()) {
      await page.goto(address.replace(':orgSlug', org.slug))
      await expect(page.locator('main :is(h1, h2), [data-composer-mode]').filter({ visible: true }).first(), name).toBeVisible({ timeout: 90_000 })
      await hasLoaded(page)
      for (const [width, height] of [[1093, 500], [844, 390]] as const) {
        await page.setViewportSize({ width, height })
        lost.push(...(await lostInLowWindow(page)).map((what) => `${name} at ${width} x ${height}: ${what}`))
      }
    }
    expect(lost).toEqual([])
  })
}

for (const [half, placesOf] of HALVES) {
  test(`a page of ${half} that was left open overnight says the next day what it says when it is opened anew @slow`, async ({ page, org, browser, browserName, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'one browser says it for all')
    test.setTimeout(1_200_000)
    consoleGuard.allow(/Failed to load resource/)
    changed = org
    await everyPartOf(org, 'on')
    await page.goto('/account')
    // something that says how long ago it was, beside what the organisation has from its first day
    await platformClient(page.request).call('me.secrets.put', { params: { orgId: org.id, name: 'MY_REGISTRY_KEY' }, body: { value: 'made-up value of a test', everywhere: true, endsAt: null, expectedVersion: null } })
    const only = process.env.NEXGILE_WALK_ONLY?.split(',')
    const night = await overnight(browser, { storageState: { cookies: (await page.context().storageState()).cookies, origins: [] }, viewport: WIDE })
    const wrong: string[] = []
    try {
      const evening = await night.evening.newPage()
      for (const { name, address } of placesOf()) {
        if (only && !only.includes(name)) continue
        const open = async (one: Page): Promise<void> => {
          await one.goto(address.replace(':orgSlug', org.slug))
          await expect(one.locator('main :is(h1, h2), [data-composer-mode]').filter({ visible: true }).first(), name).toBeVisible({ timeout: 90_000 })
          await hasLoaded(one)
        }
        await open(evening)
        wrong.push(...(await night.staysTrue(evening, open)).map((what) => `${name}: ${what}`))
        if (process.env.NEXGILE_WALK_LOG) console.log(name, wrong.length)
      }
    } finally {
      await night.close()
    }
    expect(wrong).toEqual([])
  })
}

for (const [half, placesOf] of HALVES) {
  test(`a page of ${half} that is opened and left again and again keeps nothing of itself @slow`, async ({ page, org, browserName, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'only Chromium can count what is kept')
    test.setTimeout(1_800_000)
    consoleGuard.allow(/Failed to load resource/)
    changed = org
    await everyPartOf(org, 'on')
    await watchKept(page.context())
    const addressOf = (address: string) => address.replace(':orgSlug', org.slug)
    await openStill(page, '/account')
    const only = process.env.NEXGILE_WALK_ONLY?.split(',')
    const wrong: string[] = []
    for (const { name, address } of placesOf()) {
      if (only && !only.includes(name)) continue
      const go = (to: string) => () => openStill(page, addressOf(to), { inApp: true, timeout: 90_000 })
      const kept = await keptByAVisit(page, go(address), go(address === '/account' ? '/o/:orgSlug/settings/general' : '/account'))
      if (keepsSomething(kept)) wrong.push(`${name}: ${JSON.stringify(kept)}`)
      if (process.env.NEXGILE_WALK_LOG) console.log(name, JSON.stringify(kept))
    }
    expect(wrong).toEqual([])
  })
}

/** What is asked of a page as it stands at a desk. */
const AT_A_DESK: readonly (readonly [string, (page: Page) => Promise<string[]>])[] = [
  ['one name for several', sameNames],
  ['with wide text', lostWithWideText],
  ['on paper', lostOnPaper],
  ['with a contrast theme', lostInHighContrast],
]
/** A zoom of 200 and 400 percent of a laptop, and of each half of its screen, and the widest screens. */
const WIDTHS = [768, 1024, 1280, 2560, 320]
const ZOOMED = [{ width: 640, height: 360 }, { width: 320, height: 256 }]
/** A page that leaves less of the window than this to what it shows is one to scroll in, not one to read. */
const ROOM = 0.3

for (const [half, placesOf] of HALVES) {
  test(`every page of ${half} holds with what somebody has set for themselves: contrast, motion, letters, zoom @slow`, async ({ page, org, browserName, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'only Chromium has a contrast theme and a size of letters for a test')
    test.setTimeout(1_200_000)
    consoleGuard.allow(/Failed to load resource/)
    changed = org
    await everyPartOf(org, 'on')
    const wrong: string[] = []
    const moved = await watchMotion(page)
    const only = process.env.NEXGILE_WALK_ONLY?.split(',')
    for (const { name, address } of placesOf()) {
      if (only && !only.includes(name)) continue
      const say = (how: string, all: readonly string[]) => wrong.push(...all.map((what) => `${name} ${how}: ${what}`))
      await page.setViewportSize(WIDE)
      await page.goto(address.replace(':orgSlug', org.slug))
      await expect(page.locator('main :is(h1, h2), [data-composer-mode]').filter({ visible: true }).first(), name).toBeVisible({ timeout: 90_000 })
      await hasLoaded(page)
      say('moves', await moved())
      for (const [how, ask] of AT_A_DESK) say(how, await ask(page))
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await page.waitForFunction((isDark) => document.documentElement.classList.contains('dark') === isDark, colorScheme === 'dark')
        say(`too pale, ${colorScheme}`, await palePartsOf(page, { stops: 25, chosen: true }))
      }
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 })
        say(`at ${width}`, await sideways(page))
      }
      for (const size of ZOOMED) {
        await page.setViewportSize(size)
        const how = `at ${size.width} x ${size.height}`
        say(how, [...(await sideways(page)), ...(await lostInLowWindow(page)), ...(await littleRoom(page, ROOM, '#main :is(h1, h2):not([role="alert"] *)'))])
      }
      await setLetters(page, 32)
      for (const size of [{ width: 1280, height: 900 }, PHONE]) {
        await page.setViewportSize(size)
        const how = `with letters of twice the size at ${size.width}`
        // an example in a field may end before its end, and an address has no place to break
        const cut = (await layoutProblems(page, CUT_WITH_LARGE_LETTERS)).filter(({ kind, text }) => kind !== 'cut hint' && !(kind === 'broken word' && text.includes('@')))
        say(how, [...(await sideways(page)), ...cut.map(({ kind, text, where }) => `${kind}: ${text} (${where})`), ...(await lostInLowWindow(page))])
      }
      await setLetters(page, 16)
    }
    expect(wrong).toEqual([])
  })
}
