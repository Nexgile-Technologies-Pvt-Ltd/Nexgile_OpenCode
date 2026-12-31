/**
 * WLK-6 (#2288): what a Commenter, a Viewer and a guest are offered works for them.
 *
 * On the pages that people use most, everything that can be pressed is pressed once, also what a menu opens and where it leads. The platform
 * refuses none of it, no link leads to a page that is not there for this person, and a guest, for whom the organisation has no agent, is not
 * offered one. `specs-every-page.e2e.ts` looks at every page without pressing anything.
 *
 * `NEXGILE_PAGES='item, tests'` presses only on the pages whose name has one of these words; `all` takes more pages than the usual ones.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { closeGuests, letInProject } from './support/specs-guests.ts'
import { expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const CONTROLS = ':is(button, [role="button"], [role="tab"]):visible'
const INSIDE = ':is([role="menu"], dialog[open], [role="dialog"], [data-page-bar-entries]) :is([role="menuitem"], [role="menuitemcheckbox"], button, a):visible'
/** The same on every page: pressed on the first one. */
const EVERYWHERE = /go to another project$|^Fold the menu|^Search Specs|^Ask the agent|^New chat|^Your chats|^Show archived/
/** One of many alike: "Select SHOP-1", "Actions for “Meetings”". The first one is pressed. */
const alike = (name: string) => name.replace(/“.*”/g, '“…”').replace(/\d+/g, '0')

const namesOf = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((all) => all.map((one) => (one.getAttribute('aria-label') ?? (one as HTMLElement).innerText).trim().replace(/\s+/g, ' ').slice(0, 80)))

/** Presses everything on the pages, and says what was refused, and which offered links lead nowhere. */
async function pressAll(page: Page, team: SpecsTeam, base: string, pages: Record<string, string>): Promise<{ pressed: string[]; wrong: string[] }> {
  const pressed: string[] = []
  const wrong: string[] = []
  const links = new Map<string, string>()
  let place = ''
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    if ([401, 403, 404].includes(response.status()) && pathname.startsWith('/api/')) wrong.push(`${place}: ${response.status()} ${response.request().method()} ${pathname}`)
  })
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}))
  for (const [name, path] of Object.entries(pages)) {
    const open = async () => {
      await openShown(page, team, `${base}${path}`, page.locator('h1').first())
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
    }
    place = name
    await open()
    const main = page.locator('main')
    const all = [...new Set((await namesOf(page, `main ${CONTROLS}`)).map(alike))].filter((one) => one !== '' && (pressed.length === 0 || !EVERYWHERE.test(one)))
    let isFresh = true
    for (const control of all) {
      place = `${name}: ${control}`
      let at = isFresh ? (await namesOf(page, `main ${CONTROLS}`)).findIndex((one) => alike(one) === control) : -1
      if (at < 0) {
        await open()
        at = (await namesOf(page, `main ${CONTROLS}`)).findIndex((one) => alike(one) === control)
      }
      // what an earlier press took away for good, such as a card that was read
      if (at < 0) continue
      const target = main.locator(CONTROLS).nth(at)
      const before = page.url()
      if (await target.isDisabled().catch(() => true)) continue
      if (!(await target.click({ timeout: 3_000 }).then(() => true, () => false))) continue
      pressed.push(place)
      // what it asks for is answered by then, and its menu stands
      await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => {})
      for (const link of await page.locator(INSIDE).evaluateAll((entries) => entries.flatMap((one) => (one instanceof HTMLAnchorElement && one.origin === location.origin ? [[one.pathname + one.search, one.innerText.trim()]] : [])))) links.set(link[0]!, `${place} > ${link[1]}`)
      if ((await page.locator(INSIDE).count()) > 0) pressed.push(...(await namesOf(page, INSIDE)).map((entry) => `${place} > ${entry}`))
      await page.keyboard.press('Escape')
      isFresh = page.url() === before && (await page.locator(':is([role="menu"], dialog[open]):visible').count()) === 0
    }
  }
  for (const [link, from] of links) {
    place = from
    await openShown(page, team, link, page.locator('h1').first())
    if (await page.getByRole('heading', { name: en('web.shell.notFound.title') }).count()) wrong.push(`${from}: ${link} is not there`)
  }
  return { pressed, wrong }
}

test.afterEach(closeGuests)

test('a Commenter, a Viewer and a guest: whatever they can press works, and a guest is offered no agent', async ({ browser, bigProject }) => {
  test.setTimeout(900_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: COMMENTER, orgRole: 'editor', role: 'commenter' }, { email: VIEWER, orgRole: 'viewer', role: 'viewer' }] })
  const { team, project } = shop
  const base = specsPaths.project(team.orgSlug, project.key)
  const spec = shop.specs[0]!.slug
  const usual = { page: `/s/${spec}/requirements`, item: `/items/${shop.items[0]}`, message: `/feedback/${shop.feedback[0]}`, file: `/knowledge/${shop.files[0]}` }
  const more = { items: '/items', designs: '/design', home: '', requirements: '/requirements', design: `/s/${spec}/design`, feature: '/features/saved-basket', part: `/design/${Object.keys(shop.designs)[0]}`, tests: '/tests', feedback: '/feedback', knowledge: '/knowledge', waits: '/waits', history: '/history' }
  const only = process.env.NEXGILE_PAGES?.split(',').map((one) => one.trim())
  const pages = Object.fromEntries(Object.entries(only ? { ...usual, ...more } : usual).filter(([name]) => !only || only.includes('all') || only.some((one) => name.includes(one))))
  // the message of an application is no guest's (`specs-every-page.e2e.ts` says which places are)
  const { message: _, feedback: __, history: ___, ...ofGuest } = pages as Record<string, string>

  // "Find what was decided" says in words that the organisation has no AI connection (409)
  for (const { consoleGuard } of Object.values(team.people)) consoleGuard.allow(/status of 409/)

  const guest = await letInProject(browser, team.owner.page, { id: team.orgId }, project.id, 'commenter', base)
  const people = { commenter: team.people[COMMENTER]!.page, viewer: team.people[VIEWER]!.page, guest: guest.page }
  const [commenter, viewer, visitor] = await Promise.all([pressAll(people.commenter, team, base, pages), pressAll(people.viewer, team, base, pages), pressAll(people.guest, team, base, ofGuest)])
  expect({ commenter: commenter.wrong, viewer: viewer.wrong, guest: visitor.wrong }).toEqual({ commenter: [], viewer: [], guest: [] })
  for (const [who, { pressed }] of Object.entries({ commenter, viewer, visitor })) expect(pressed.length, `${who} pressed`).toBeGreaterThan(only ? 0 : 20)
  expect(visitor.pressed.filter((one) => /agent|your editor/i.test(one))).toEqual([])
})
