/**
 * LST-6 (#2406) on the local stack: every page of Cowork, of the settings and of the account, opened by its address, once with every new part on and once with
 * every new part off, for an Owner and for a Viewer, on a wide window and on a phone. What is asked of each one of them:
 *
 * - It opens: it has a heading of its own, no name of a text and no value that is missing stands on it, and nothing that it asks the platform for fails or is refused.
 * - It holds: nothing is cut, lies on something else or reaches past the edge, a thumb hits everything on a phone, and everybody can read it.
 * - A part that is off is nowhere: its address says so, and no menu leads there.
 * - In a low window (a laptop that draws everything at 125 percent, a phone on its side) each button, field and link can be reached, and what stays in its
 *   place leaves room for the page.
 *
 * The pages are read from the lists that the app itself works with, so a new page is looked at from its first day. What the pages do, and how they look with
 * much on them, is in the test of each part.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Response } from '@playwright/test'
import { lostInLowWindow } from '@nexgile/ui/low-window'
import { everyPartOf } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { REPO_ROOT, STAGING_DIR } from './support/people.ts'
import { onPhone } from './support/phone.ts'
import { en } from './support/session-checks.ts'

const WIDE = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

interface Place {
  name: string
  /** With `:orgSlug` where the organisation stands. */
  address: string
  /** It stands behind a part that is delivered off. */
  isPart: boolean
}

const source = (path: string): string => readFileSync(join(REPO_ROOT, 'apps/web/src', path), 'utf8')

/** The addresses of `shell/routes.tsx` that need no more than an organisation: no workspace, no link that somebody was sent. Specs, Studio and the company map have tests of their own for this. */
function areas(): Place[] {
  return [...source('shell/routes.tsx').matchAll(/^ {2}\{ name: '(\w+)', pattern: '([^']+)',.*area: '(home|agents|workspace|settings|account)'(.*)$/gm)]
    .map(([, name, pattern, , rest]) => ({ name: name!, address: pattern!.replace(/\/\*$/, ''), isPart: rest!.includes('flagOffByDefault: true') }))
    .filter(({ name, address }) => !/:(?!orgSlug)/.test(address) && !['orgSettingsHome', 'unsubscribe'].includes(name))
}
function settings(): Place[] {
  return [...source('settings/pages/index.ts').matchAll(/^registerOrgSettingsPage\(\{ id: '([\w-]+)',(.*)$/gm)]
    .filter(([, , rest]) => !rest!.includes('ofStudio: true'))
    .map(([, id, rest]) => ({ name: `settings ${id}`, address: `/o/:orgSlug/settings/${id}`, isPart: rest!.includes(" flag: '") || rest!.includes(' flag: GROUP') }))
}
function account(): Place[] {
  return [...source('account/AccountLayout.tsx').matchAll(/^ {2}\{ id: '([\w-]+)', labelKey(.*)$/gm)]
    .filter(([, id]) => id !== 'profile')
    .map(([, id, rest]) => ({ name: `account ${id}`, address: `/account/${id}`, isPart: rest!.includes(' flag: ') }))
}

/** What no person wrote and no person should read: the name of a text, a place that was not filled, a value that is missing. */
const NOT_FOR_PEOPLE = /\b(?:web|cloud|settings|chat|specs|common)\.[a-z]\w+(?:\.\w+)+\b|\{\{\w+\}\}|\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/

/** What leads to something that somebody with a right to change it does. Their own token, secret, deputy and picture are a Viewer's too. */
const TO_CHANGE = /^(Connect|Add|New|Create|Invite|Set it up|Set up|Turn on|Scan now|Write it for me|Pair)\b/

/** What stands in an empty message box is one line on purpose (`RichTextInput`). */
const CUT_ON_PURPOSE = '[role="textbox"] + div'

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
