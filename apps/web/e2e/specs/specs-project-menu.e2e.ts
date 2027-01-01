/**
 * SHL-1 (#1871): the side menu of a project and the page All tools, on the local stack.
 *
 * - The eight places by mouse and by G and their letter; every place of a project within two presses; the page of each place is there within 200 ms.
 * - Everybody has the places that are theirs: Owner, Admin, Editor, Viewer, somebody with a part of the project, a guest. Somebody of
 *   another organisation finds no project. What is switched off is not in the menu, and its address says so.
 * - All tools: a tool by its new and its old name, three pins, the same after a reload, in another tab and after signing in again.
 * - The numbers: 0, 5 and 120 with their words, an answer that fails or takes three seconds.
 * - The project switcher with 40 projects and a name of 80 characters. The keys, and the list of them.
 * - From 320 to 1440 pixels, 200 % zoom, large letters, light and dark; folded by the person and beside the agent; a browser that keeps nothing.
 * - Every address of a project opens its page with the menu beside it.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { signedInRequestContext, signInAs, signInNew } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds, steady } from '../support/waits.ts'
import { goToProjectTab, projectTabs } from './support/project-tabs.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const MEMBER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

const menu = (page: Page) => page.locator('nav[data-project-menu]')
const place = (page: Page, id: string) => menu(page).locator(`[data-place="${id}"]`)
const active = (page: Page) => menu(page).locator('[aria-current="page"]')
/** The name of the page. The text of a document may have headings of the first level of its own. */
const heading = (page: Page) => page.getByRole('heading', { level: 1 }).and(page.locator(':not(.ProseMirror h1)'))
const tool = (page: Page, id: string) => page.locator(`[data-tool="${id}"]`)
const pin = (page: Page, id: string) => page.locator(`[data-tool-pin="${id}"]`)
const find = (page: Page) => page.locator('[data-tools-find]')
const fold = (page: Page) => page.locator('[data-menu-fold]')
const switcher = (page: Page) => page.locator('[data-project-switcher]')
const panel = (page: Page) => page.locator('[data-project-switcher-panel]')
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const notFound = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const idsOf = (links: Locator, name: string) => links.evaluateAll((all, attribute) => all.map((e) => e.getAttribute(attribute)), name)

/** The eight places, with the letter after G and the address below the project's. `heading`: what the page says where that is no copy of the menu (MAP-2: which map it is). */
const EIGHT = [
  { id: 'specs', letter: 'r', path: '/requirements', name: 'specs.menu.place.requirements' },
  { id: 'design', letter: 'd', path: '/design', name: 'specs.menu.place.designs', heading: 'specs.designMap.whole' },
  { id: 'items', letter: 'w', path: '/items', name: 'specs.menu.place.work' },
  { id: 'tests', letter: 't', path: '/tests', name: 'specs.project.tabs.tests' },
  { id: 'feedback', letter: 'f', path: '/feedback', name: 'specs.project.tabs.feedback' },
  { id: 'knowledge', letter: 'k', path: '/knowledge', name: 'specs.project.tabs.knowledge' },
  { id: 'automations', letter: 'a', path: '/automations', name: 'specs.project.tabs.automations' },
  { id: 'skills', letter: 's', path: '/skills', name: 'specs.project.tabs.skills' },
] as const
const GROUPS = ['plan', 'build', 'learn', 'agents'] as const
/** What a project had as tabs before it had this menu, and where: nobody lost one of them. */
const TABS = {
  specs: '/requirements', items: '/items', knowledge: '/knowledge', tests: '/tests', feedback: '/feedback', product: '/product', features: '/features', design: '/design', skills: '/skills',
  ask: '/ask', automations: '/automations', security: '/security', openPoints: '/open-points', questionSets: '/question-sets', topics: '/topics', sourcesToCheck: '/sources-to-check',
  demands: '/demands', scope: '/scope', releases: '/releases', changes: '/changes', history: '/history', settings: '/settings/general',
} as const
type Tab = keyof typeof TABS
const ALL_TABS = Object.keys(TABS) as Tab[]
const without = (...ids: Tab[]) => ALL_TABS.filter((id) => !ids.includes(id))
/** The tabs of each person. */
const TABS_OF: Record<string, Tab[]> = {
  owner: ALL_TABS,
  admin: without('security'),
  editor: without('security'),
  viewer: without('security', 'questionSets'),
  part: ['specs', 'items', 'knowledge', 'tests', 'features', 'ask'],
  guest: ['specs', 'items', 'knowledge', 'tests', 'product', 'features', 'design', 'openPoints'],
}
/** What had no tab, and stands on All tools. */
const NEW_TOOLS = ['differences', 'recovery', 'parity', 'results']
/** The tools that hung below the features before, and are tools of their own with the depth of Specs (EAS-1). */
const TOOLS_IN_DEPTH = ['wholeProduct', 'cutover', 'measurements', 'lostPrograms', 'upgrades', 'whatChanged', 'ruleChecks', 'ruleCheckProgress', 'ruleReasons', 'sharedRequirements', 'places', 'forks', 'merge', 'compareSystems']

const home = (team: SpecsTeam, key = 'SHOP') => specsPaths.project(team.orgSlug, key)
const at = (path: string) => (url: URL) => url.pathname === path

/** A project to look at. */
async function shop(team: SpecsTeam, name = 'The shop') {
  return createProject(team, { name, key: 'SHOP' })
}

/** The tools on the page All tools. */
async function openTools(page: Page, base: string): Promise<string[]> {
  await openShown(page, {}, `${base}/tools`, page.locator('[data-tool]').first())
  return (await idsOf(page.locator('[data-tool]'), 'data-tool')) as string[]
}

/** The numbers of the menu as this test wants them; the others of the page stay. */
async function numbers(page: Page, answer: { requirements: number; work: number; feedback: number | null; writing?: { written: number; all: number | null; helpers: number } } | 'fails' | 'late'): Promise<{ asked: number }> {
  const seen = { asked: 0 }
  await page.unroute(/\/menu-counts$/)
  await page.route(/\/menu-counts$/, async (route) => {
    seen.asked += 1
    if (answer === 'fails') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong' } } })
    if (answer === 'late') await new Promise((resolve) => setTimeout(resolve, 3_000))
    return answer === 'late' ? route.continue().catch(() => {}) : route.fulfill({ json: answer })
  })
  return seen
}

/** What is wrong with the menu: a row that is cut, that lies over the next, or that a finger does not hit. */
const wrongInMenu = (page: Page, thumb: boolean) =>
  menu(page).evaluate((nav, forThumb) => {
    const wrong: string[] = []
    const own = nav.getBoundingClientRect()
    if (nav.scrollWidth > nav.clientWidth) wrong.push(`${nav.scrollWidth} wide in ${nav.clientWidth}`)
    if (own.bottom > window.innerHeight + 0.5) wrong.push(`ends at ${own.bottom} of ${window.innerHeight}`)
    const list = nav.querySelector('.project-menu-places')!.getBoundingClientRect()
    let before: { name: string; bottom: number } | null = null
    for (const row of nav.querySelectorAll<HTMLElement>('.project-menu-row, .project-switcher > button')) {
      const name = row.textContent!.trim()
      const box = row.getBoundingClientRect()
      if (box.left < own.left || box.right > own.right + 0.5) wrong.push(`${name} stands outside`)
      if (forThumb && box.height < 44) wrong.push(`${name} is ${box.height} high`)
      if (before && row.matches('li + li > .project-menu-row') && box.top <= before.bottom) wrong.push(`no gap between ${before.name} and ${name}`)
      if (before && box.top < before.bottom - 0.5 && box.top >= list.top && box.bottom <= list.bottom) wrong.push(`${name} lies over ${before.name}`)
      before = { name, bottom: box.bottom }
      const words = row.querySelector<HTMLElement>('.project-menu-name')
      if (words && !nav.hasAttribute('data-folded') && (words.scrollWidth > words.clientWidth + 1 || words.scrollHeight > words.clientHeight + 2) && !row.title && !words.title) wrong.push(`${name} is cut`)
    }
    return wrong
  }, thumb)

test('the eight places in their groups, by mouse and by G and the letter; every place within two presses', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  await shop(team)
  const base = home(team)
  await openShown(page, team, base, menu(page))
  await expect(active(page)).toHaveText(en('specs.menu.place.home'))
  expect(await idsOf(menu(page).locator('[data-menu-group]'), 'data-menu-group')).toEqual([...GROUPS])
  expect(await idsOf(menu(page).locator('[data-place]'), 'data-place')).toEqual(['home', ...EIGHT.map(({ id }) => id), 'tools', 'settings', 'getStarted'])

  for (const by of ['mouse', 'keys'] as const) {
    for (const { id, letter, path, name, ...own } of EIGHT) {
      if (by === 'mouse') await place(page, id).click()
      else {
        await page.keyboard.press('g')
        await page.keyboard.press(letter)
      }
      await expect(page).toHaveURL(at(`${base}${path}`))
      await expect(place(page, id)).toHaveAttribute('aria-current', 'page')
      await expect(active(page)).toHaveCount(1)
      await expect(heading(page)).toHaveText(en('heading' in own ? own.heading : name))
      await expect(page.locator('[data-specs-skeleton]')).toHaveCount(0)
    }
    await page.keyboard.press('g')
    await page.keyboard.press('h')
    await expect(page).toHaveURL(at(base))
  }

  // Every place, from the project's home: Settings with one press, the others with two at most
  for (const id of ALL_TABS) {
    await place(page, 'home').click()
    await expect(page).toHaveURL(at(base))
    await goToProjectTab(page, id)
    await expect(page).toHaveURL(at(base + TABS[id]))
    await expect(notFound(page)).toHaveCount(0)
    // the one that is open is marked, also when it is neither one of the eight nor pinned
    await expect(active(page)).toHaveAttribute('data-place', id === 'features' || id === 'product' ? 'specs' : id)
    if (id === 'features' || id === 'product') await expect(page.locator(`[data-requirements-nav-link="${id}"]`)).toHaveAttribute('aria-current', 'page')
  }
  // each page has the name that the menu says, and keeps it once everything is there
  for (const id of [...EIGHT.map((p) => p.id), ...(await openTools(page, base))]) {
    // the check of the code against the documents is a part of the settings until it has a page of its own (DFT-2)
    if (id === 'differences') continue
    // a page of the whole organisation has no menu of one project
    if (id === 'compareSystems') continue
    await openShown(page, team, base, menu(page))
    if (EIGHT.some((p) => p.id === id)) await place(page, id).click()
    else await goToProjectTab(page, id)
    // WHL-6: the one start of the whole product writes requirements, and is marked there
    const isWhole = id === 'wholeProduct'
    await expect(active(page)).toHaveAttribute('data-place', isWhole ? 'specs' : id)
    await expect(page.locator('[data-specs-skeleton]')).toHaveCount(0)
    const own = EIGHT.find((p) => p.id === id)
    await expect(heading(page), id).toHaveText(isWhole ? en('specs.wholeProduct.title') : own && 'heading' in own ? en(own.heading) : await active(page).locator('.project-menu-name').innerText(), { timeout: 5_000 })
  }
})

test('@speed another place stands within 200 ms when its data are there', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  await createSpec(team, project.id, { name: 'Pay by card', type: 'feature' })
  await openShown(page, team, home(team), menu(page))
  /** From the press until the page has its name and the mark, and until nothing on it waits any more. */
  const change = (id: string) =>
    page.evaluate(async (to) => {
      const link = document.querySelector<HTMLElement>(`nav[data-project-menu] [data-place="${to}"]`)!
      const name = document.querySelector('[data-page-bar] h1')
      const until = (isTrue: () => boolean) =>
        new Promise<number>((resolve) => {
          const look = () => (isTrue() ? resolve(Math.round(performance.now() - from)) : requestAnimationFrame(look))
          look()
        })
      const from = performance.now()
      link.click()
      const isThere = () => link.getAttribute('aria-current') === 'page' && document.querySelector('[data-page-bar] h1') !== name && document.querySelector('[data-page-bar] h1') !== null
      const named = await until(isThere)
      return { named, full: await until(() => isThere() && !document.querySelector('[data-specs-skeleton]')) }
    }, id)
  // The code of each page comes with the first round
  for (const { id } of EIGHT) await change(id)
  await steady(() => page.locator('[data-specs-skeleton]').count(), 500, { what: 'the parts that still load' })
  const took = []
  for (const { id } of [...EIGHT, ...EIGHT]) took.push(await change(id))
  console.log(`[shl-1] a place after its press: its name ${took.map(({ named }) => named).join(', ')} ms; all of it ${took.map(({ full }) => full).join(', ')} ms`)
  if (await budgetCounts(page)) expect(Math.max(...took.map(({ named }) => named))).toBeLessThan(200)
})

// Each opens every place that they have, so all six at once are too much for one test in Firefox on a slow machine
for (const some of [['owner', 'admin', 'editor'], ['viewer', 'part', 'guest']]) test(`everybody has the places that are theirs: ${some.join(', ')}`, async ({ page, browser, specsTeam }) => {
  test.setTimeout(480_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: MEMBER, orgRole: 'editor' }])
  const project = await shop(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const feature = await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', title: 'Shipping', name: 'shipping' } })
  await clientOf(team).call('specs.areas.put', { params: { ...params, userId: team.people[MEMBER]!.userId }, body: { role: 'editor', documentIds: [feature.id] } })
  const invite = async () => {
    const email = newAddress('ada')
    const endsOn = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
    const invited = await clientOf(team).call('specs.guests.invite', { params, body: { email, wholeProject: true, role: 'viewer', endsOn } })
    if (invited.result !== 'invited') throw new Error('the guest was one already')
    const guest = await newGuest(browser, email)
    await signInNew(guest.page, email, '/account')
    await guest.page.goto(invited.acceptUrl)
    await guest.page.locator('[data-guest-open]').click()
    await expect(guest.page.locator('[data-project-guest], [data-guest-project-link]').first()).toBeVisible()
    signedInNow(guest)
    return guest
  }
  const guest = some.includes('guest') ? await invite() : null

  const base = home(team)
  const people = [
    { who: 'owner', page }, { who: 'admin', page: team.people[ADMIN]!.page }, { who: 'editor', page: team.people[EDITOR]!.page }, { who: 'viewer', page: team.people[VIEWER]!.page },
    { who: 'part', page: team.people[MEMBER]!.page }, ...(guest ? [{ who: 'guest', page: guest.page }] : []),
  ].filter(({ who }) => some.includes(who))
  const seesFew = (who: string) => who === 'part' || who === 'guest'
  const isDeep = await isInDepth(team)
  const isNew = (id: string) => NEW_TOOLS.includes(id) || (isDeep && TOOLS_IN_DEPTH.includes(id))
  const walk = async ({ who, page: own }: (typeof people)[number]) => {
    await openShown(own, team, base, menu(own))
    const now = await projectTabs(own)
    const sorted = (places: { id: string }[]) => places.map(({ id }) => id).sort()
    // DGN-4: with the depth of Specs somebody with a part of the project sees where its features live
    expect(sorted(now.filter(({ id }) => !isNew(id))), `the places of the ${who}`).toEqual([...TABS_OF[who]!, ...(isDeep && who === 'part' ? ['design'] : [])].sort())
    // Settings opens the first of its pages that the person sees
    const settings = who === 'owner' || who === 'admin' ? TABS.settings : '/settings/members'
    for (const { id, path } of now) if (id in TABS) expect(path, `${id} for the ${who}`).toBe(base + (id === 'settings' ? settings : TABS[id as Tab]))
    // with a part of the project, or as a guest: few tools, which stand in the menu
    await expect(place(own, 'tools')).toHaveCount(seesFew(who) ? 0 : 1)
    await expect(place(own, 'getStarted')).toHaveCount(['owner', 'admin', 'editor'].includes(who) ? 1 : 0)
    if (seesFew(who)) await expect(place(own, 'settings')).toHaveCount(0)
    for (const { id, path } of now) {
      await openShown(own, team, path, menu(own))
      await expect(own.locator('[data-specs-skeleton]')).toHaveCount(0)
      await expect(notFound(own), `${path} for the ${who}`).toHaveCount(0)
      await expect(active(own)).toHaveAttribute('data-place', id === 'features' || id === 'product' || id === 'wholeProduct' ? 'specs' : id)
    }
    await expectNoSeriousViolations(own)
    if (who === 'guest') expect(guest!.refused, 'nothing that the guest\'s pages asked for was refused').toEqual([])
    // All tools is no page of theirs, as every other page that they do not have
    await openShown(own, team, `${base}/tools`, seesFew(who) ? notFound(own) : menu(own))
  }
  // everybody has a window of their own, so they go at once
  expect(people.map(({ who }) => who)).toEqual(some)
  await Promise.all(people.map(walk))
})

test('somebody of another organisation finds no project and no numbers', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  const { request } = await signedInRequestContext('owner@globex.test')
  try {
    const answer = await request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/menu-counts`)
    expect(answer.status()).toBe(404)
  } finally {
    await request.dispose()
  }
})

test('what is switched off is not in the menu, and its address says so; back on, it is there again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await shop(team)
  const url = home(team)
  // what the page asks for while they are off is refused, and the browser logs it
  team.owner.consoleGuard.allow(/status of 403/)
  await openShown(page, team, url, place(page, 'tests'))
  await setFlag('specs.tests', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => {
      await openShown(page, team, `${url}/tests`, page.locator('[data-case-row], [data-tests-problem], [data-place-empty]').first())
      return page.locator('[data-tests-problem]').count()
    }, { timeout: 60_000 }).toBe(1)
    await expect(page.locator('[data-tests-problem]')).toContainText(en('specs.tests.errors.disabled'))
    await expect(place(page, 'items')).toBeVisible()
    await expect(place(page, 'tests')).toHaveCount(0)
    // the letter of a place that is not there does nothing
    await page.keyboard.press('g')
    await page.keyboard.press('t')
    await expect(page).toHaveURL(at(`${url}/tests`))
    await openShown(page, team, `${url}/tools?find=test`, page.locator('[data-tools-found]'))
    await expect(tool(page, 'tests')).toHaveCount(0)
  } finally {
    await setFlag('specs.tests', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(async () => {
    await openShown(page, team, url, menu(page))
    return place(page, 'tests').count()
  }, { timeout: 60_000 }).toBe(1)
})

test('All tools: found by the new and the old name; three pins and no fourth; the same after a reload, in another tab and after signing in again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await shop(team)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const { page: own, context } = team.people[EDITOR]!
  const url = `${home(team)}/tools`
  await openShown(own, team, url, find(own))
  await expect(heading(own)).toHaveText(en('specs.menu.place.tools'))
  await expect(active(own)).toHaveAttribute('data-place', 'tools')
  const all = await idsOf(own.locator('[data-tool]'), 'data-tool')
  await expect(place(own, 'tools').locator('[data-count]')).toHaveText(new RegExp(`^${all.length}`))
  expect(await idsOf(own.locator('[data-tool-group]'), 'data-tool-group')).toEqual(['quality', 'planning', 'oldSystems', ...((await isInDepth(team)) ? ['products'] : []), 'history'])
  // each says what it is for
  for (const id of all) await expect(tool(own, id!).locator('p').first()).toHaveText(/\S{3}/)

  for (const [words, id] of [['Demand lists', 'demands'], ['demands', 'demands'], ['Drift', 'differences'], ['CODE AND doc', 'differences'], ['history', 'history'], ['what happened', 'history'], ['parity', 'parity'], ['Ask', 'ask'], ['Work items', 'items'], ['rélease', 'releases']] as const) {
    await find(own).fill(words)
    await expect(tool(own, id), `${words} finds ${id}`).toBeVisible()
    expect(await own.locator('[data-tool]').count(), `${words} finds little else`).toBeLessThan(5)
  }
  // Enter opens the first, and Back is back at what was typed
  await find(own).fill('Demand lists')
  await own.keyboard.press('Enter')
  await expect(own).toHaveURL(at(`${home(team)}/demands`))
  await expect(active(own)).toHaveAttribute('data-place', 'demands')
  await own.goBack()
  await expect(find(own)).toHaveValue('Demand lists')
  // it stays in the menu, not marked, so that whoever goes to a document from it finds the way back; and nobody pinned it
  await expect(place(own, 'demands')).toBeVisible()
  await expect(active(own)).toHaveAttribute('data-place', 'tools')
  await expect(pin(own, 'demands')).toHaveAttribute('aria-pressed', 'false')
  await reloadShown(own, team, find(own))
  await expect(find(own)).toHaveValue('Demand lists')
  await expect(own.locator('[data-tool]')).toHaveCount(1)
  // nothing: it says so and leads to the search; what is typed is text
  const strange = '<b>drft</b> & "co"'
  await find(own).fill(strange)
  await expect(own.locator('[data-tool]')).toHaveCount(0)
  await expect(own.locator('[data-nothing-found] [role="status"]')).toHaveText(en('specs.help.nothing.words').replace('{{words}}', strange))
  await expect(own.locator('[data-tools-search]')).toHaveAttribute('href', /\/specs\/search\?q=/)
  await expectNoSeriousViolations(own)
  await find(own).fill('')

  // The tool that was open last is in the menu on every page, also after a reload, until another one is opened
  await place(own, 'specs').click()
  await expect(active(own)).toHaveAttribute('data-place', 'specs')
  await reloadShown(own, team, menu(own))
  await expect(place(own, 'demands')).toBeVisible()
  await openShown(own, team, `${home(team)}/scope`, menu(own))
  await expect(active(own)).toHaveAttribute('data-place', 'scope')
  await expect(place(own, 'demands')).toHaveCount(0)
  // pinned and taken from the menu, it is gone, though it was the last one
  await openShown(own, team, url, find(own))
  await expect(place(own, 'scope')).toBeVisible()
  await pin(own, 'scope').click()
  await expect(pin(own, 'scope')).toHaveAttribute('aria-pressed', 'true')
  await pin(own, 'scope').click()
  await expect(place(own, 'scope')).toHaveCount(0)

  // Pins: two presses in a row are one pin and its taking away
  await expect(pin(own, 'releases')).toHaveAttribute('aria-pressed', 'false')
  await pin(own, 'releases').dblclick()
  await expect(pin(own, 'releases')).toHaveAttribute('aria-pressed', 'false')
  for (const id of ['releases', 'history', 'differences']) await pin(own, id).click()
  // in the order of the page, each under its group, whatever was pinned first
  expect(await idsOf(menu(own).locator('[data-menu-group] [data-place]'), 'data-place')).toEqual([...EIGHT.map(({ id }) => id), 'differences', 'releases', 'history'])
  await pin(own, 'demands').click()
  await expect(tool(own, 'demands').locator('[role="status"]')).toHaveText(en('specs.menu.tools.full'))
  await expect(pin(own, 'demands')).toHaveAttribute('aria-pressed', 'false')
  await expect(place(own, 'demands')).toHaveCount(0)
  await expectNoSeriousViolations(own)

  const pinned = async (of: Page) => {
    for (const id of ['releases', 'history', 'differences']) await expect(place(of, id)).toBeVisible()
  }
  await reloadShown(own, team, menu(own))
  await pinned(own)
  const second = await context.newPage()
  await openShown(second, team, url, find(second))
  await pinned(second)
  // the other tab follows, both ways
  await pin(second, 'history').click()
  await expect(place(own, 'history')).toHaveCount(0)
  await pin(own, 'history').click()
  await expect(place(second, 'history')).toBeVisible()
  await second.close()
  await place(own, 'releases').click()
  await expect(own).toHaveURL(at(`${home(team)}/releases`))
  await expect(active(own)).toHaveAttribute('data-place', 'releases')

  // Signed out and in again in this browser: still there. The Owner of the project has none of them
  // (in a session of its own: the sign-out ends it, and the run's is the one of every other test)
  await signInAs(own, EDITOR, home(team), { fresh: true })
  await openShown(own, team, home(team), menu(own))
  await own.locator('[data-org-switcher]').click()
  await own.getByRole('menuitem', { name: en('web.signOut.action') }).click()
  await expect(own).toHaveURL(/\/sign-in/)
  await signInAs(own, EDITOR, home(team))
  await openShown(own, team, home(team), menu(own))
  await pinned(own)
  await openShown(page, team, url, find(page))
  await expect(place(page, 'releases')).toHaveCount(0)
  // and another project of the same person has none
  const other = await createProject(team, { name: 'Another', key: 'OTHER' })
  await addProjectMember(team, other.id, EDITOR, 'editor')
  await openShown(own, team, home(team, 'OTHER'), menu(own))
  await expect(place(own, 'releases')).toHaveCount(0)
})

test('the numbers: 0, 5 and 120 with their words; one that changes; an answer that fails; one that takes three seconds, and presses meanwhile', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const url = home(team)
  const count = (id: string) => place(page, id).locator('[data-count]')
  team.owner.consoleGuard.allow(/status of 500/)

  await numbers(page, { requirements: 0, work: 0, feedback: 0 })
  await openShown(page, team, url, menu(page))
  await expect(place(page, 'specs')).toBeVisible()
  await expect(menu(page).locator('[data-menu-group] [data-count]')).toHaveCount(0)

  await numbers(page, { requirements: 5, work: 1, feedback: 120 })
  await reloadShown(page, team, count('feedback'))
  await expect(place(page, 'specs')).toHaveAccessibleName(`${en('specs.menu.place.requirements')} ${en('specs.menu.count.requirements_other').replace('{{count}}', '5')}`)
  await expect(place(page, 'items')).toHaveAccessibleName(`${en('specs.menu.place.work')} ${en('specs.menu.count.work_one').replace('{{count}}', '1')}`)
  await expect(place(page, 'feedback')).toHaveAccessibleName(`${en('specs.project.tabs.feedback')} ${en('specs.menu.count.feedback_other').replace('{{count}}', '120')}`)
  await expect(count('feedback').locator('[aria-hidden="true"]')).toHaveText('99+')
  expect(await wrongInMenu(page, false)).toEqual([])
  await fold(page).click()
  await expect(menu(page)).toHaveAttribute('data-folded', '')
  await expect(count('feedback')).toBeVisible()
  expect(await wrongInMenu(page, false)).toEqual([])
  await fold(page).click()

  // WHL-4: agents write the specification now; the mark stands beside the number and says it in words, folded too
  await numbers(page, { requirements: 5, work: 1, feedback: 120, writing: { written: 14, all: 23, helpers: 6 } })
  await reloadShown(page, team, count('feedback'))
  const writes = place(page, 'specs').locator('[data-menu-writes]')
  await expect(writes).toHaveAttribute('data-menu-writes', '14/23')
  await expect(place(page, 'specs')).toHaveAccessibleName(new RegExp(en('specs.menu.writesOf_other').replace('{{done}}', '14').replace('{{all}}', '23')))
  expect(await wrongInMenu(page, false)).toEqual([])
  await fold(page).click()
  await expect(writes).toBeVisible()
  expect(await wrongInMenu(page, false)).toEqual([])
  await fold(page).click()
  await numbers(page, { requirements: 5, work: 1, feedback: 120 })
  await reloadShown(page, team, count('feedback'))
  await expect(writes).toHaveCount(0)

  // the real ones, and one that changes while the page is open
  await page.unroute(/\/menu-counts$/)
  await reloadShown(page, team, menu(page))
  await expect(count('feedback')).toHaveCount(0)
  await clientOf(team).call('specs.feedback.submit', { params, body: { title: 'My basket was empty', body: 'It was gone.' } })
  await expect(count('feedback')).toContainText('1', { timeout: 10_000 })
  const item = await clientOf(team).call('specs.workItems.create', { params, body: { title: 'Print the label' } })
  await clientOf(team).call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { version: item.version, status: 'in_progress', assigneeId: team.owner.userId } })
  await expect(count('items')).toContainText('1', { timeout: 10_000 })
  // somebody sorts the message: it goes from the number at once, not with the next minute
  const [message] = (await clientOf(team).call('specs.feedback.list', { params, query: {} })).items
  await clientOf(team).call('specs.feedback.update', { params: { orgId: team.orgId, itemId: message!.id }, body: { status: 'triaged', updatedAt: message!.updatedAt } })
  await expect(count('feedback')).toHaveCount(0, { timeout: 10_000 })

  // the answer fails: the menu stands without numbers and works; nothing is said about it
  const failed = await numbers(page, 'fails')
  await reloadShown(page, team, menu(page))
  await expect.poll(() => failed.asked).toBeGreaterThan(0)
  await expect(menu(page).locator('[data-menu-group] [data-count]')).toHaveCount(0)
  await expect(page.locator('main [role="alert"]')).toHaveCount(0)
  await place(page, 'items').click()
  await expect(page).toHaveURL(at(`${url}/items`))
  await expectNoSeriousViolations(page)

  // every answer takes three seconds: the room of the menu is there from the start, and a place pressed twice opens once
  await page.unroute(/\/menu-counts$/)
  await page.route(/\/api\/v1\/orgs\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue().catch(() => {})
  })
  await page.reload({ waitUntil: 'commit' })
  const waits = page.locator('[data-project-menu-loading]')
  await expect(waits).toBeVisible({ timeout: 20_000 })
  const room = (await waits.boundingBox())!.width
  await expect(menu(page)).toBeVisible({ timeout: 20_000 })
  expect((await menu(page).boundingBox())!.width).toBe(room)
  const steps = await page.evaluate(() => history.length)
  await place(page, 'design').dblclick()
  await expect(page).toHaveURL(at(`${url}/design`))
  await expect(place(page, 'design')).toHaveAttribute('aria-current', 'page')
  // said at once, before anything of the page is there
  await expect(heading(page)).toHaveText(new RegExp(`^(${en('specs.menu.place.designs')}|${en('specs.designMap.whole')})$`), { timeout: 1_500 })
  expect(await page.evaluate(() => history.length)).toBe(steps + 1)
  // on the way elsewhere before the page is there: the last one counts
  await place(page, 'skills').click()
  await place(page, 'knowledge').click()
  await expect(heading(page)).toHaveText(en('specs.project.tabs.knowledge'))
  await expect(active(page)).toHaveAttribute('data-place', 'knowledge')
  await page.unroute(/\/api\/v1\/orgs\//)
})

test('40 projects and a name of 80 characters: found by a part of the name or the key, by mouse and by keyboard; the page and the focus after each way out', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const long = 'Rechnungsstellungsautomatisierung für alle Gesellschaften der Gruppe, 2. Fassung'
  expect(long.length).toBe(80)
  await shop(team, long)
  for (let n = 1; n < 40; n += 1) await createProject(team, { name: n === 7 ? 'Zürich Verkehr' : `Project ${n}`, key: `P${n}` })
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, home(team), menu(page))
  expect(await wrongInMenu(page, false)).toEqual([])
  await expect(switcher(page)).toHaveAccessibleName(`${long} , ${en('specs.menu.switcher.open')}`)
  await expect(panel(page)).toHaveCount(0)

  await switcher(page).click()
  const field = panel(page).locator('[data-project-find]')
  const found = panel(page).locator('[data-switch-to]')
  await expect(field).toBeFocused()
  await expect(found).toHaveCount(40)
  await expect(panel(page).locator('[aria-current]')).toHaveAttribute('data-switch-to', 'SHOP')
  const box = (await panel(page).boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(900)
  expect(await sideways(page)).toEqual([])
  await expectNoSeriousViolations(page)
  await field.fill('zurich')
  await expect(found).toHaveCount(1)
  await field.fill('nothing of the kind')
  await expect(found).toHaveCount(0)
  await expect(panel(page).getByRole('status')).toHaveText(en('specs.menu.switcher.none').replace('{{query}}', 'nothing of the kind'))
  // Escape closes it and gives the focus back; the page stays
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(switcher(page)).toBeFocused()
  await expect(page).toHaveURL(at(home(team)))

  await page.keyboard.press('Enter')
  await expect(field).toBeFocused()
  await field.fill('p12')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(at(home(team, 'P12')))
  await expect(switcher(page)).toContainText('Project 12')
  await expect(panel(page)).toHaveCount(0)
  await switcher(page).click()
  await expect(found).toHaveCount(40)
  const first = found.first()
  await page.keyboard.press('ArrowDown')
  await expect(first).toBeFocused()
  await page.keyboard.press('End')
  await expect(found.last()).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowUp')
  await expect(field).toBeFocused()
  // a press beside it closes it
  await heading(page).click()
  await expect(panel(page)).toHaveCount(0)
  await switcher(page).click()
  await panel(page).locator('[data-all-projects]').click()
  await expect(page).toHaveURL(at(specsPaths.home(team.orgSlug)))

  // the list fails: it says so, and is read again with a press
  team.owner.consoleGuard.allow(/status of 500/)
  await page.route(/\/spec-projects(\?|$)/, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong' } } }))
  await openShown(page, team, home(team), switcher(page))
  await switcher(page).click()
  await expect(panel(page).getByRole('alert')).toContainText(en('specs.menu.switcher.failed'))
  await page.unroute(/\/spec-projects(\?|$)/)
  await panel(page).getByRole('button', { name: en('specs.menu.switcher.again') }).click()
  await expect(found).toHaveCount(40)
})

test('the keys: only where nobody writes, within a moment, and off when the person says so; ? shows them', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await shop(team)
  const url = home(team)
  const keys = page.locator('[data-settings-dialog="shortcuts"]')
  await openShown(page, team, `${url}/tools`, find(page))
  // in a field they are letters
  await find(page).focus()
  await page.keyboard.type('gw?')
  await expect(find(page)).toHaveValue('gw?')
  await expect(keys).toHaveCount(0)
  await expect(page).toHaveURL(at(`${url}/tools`))
  await find(page).fill('')
  await heading(page).click()
  // another key between them, or a long wait, ends it
  await page.keyboard.press('g')
  await page.keyboard.press('x')
  await page.keyboard.press('w')
  await page.keyboard.press('g')
  await holds(() => page.url(), page.url(), 1_700, 'the address')
  await page.keyboard.press('w')
  await page.keyboard.press('Control+g')
  await page.keyboard.press('w')
  await expect(page).toHaveURL(at(`${url}/tools`))

  await page.keyboard.press('?')
  await expect(keys).toBeVisible()
  expect(await idsOf(keys.locator('[data-shortcut]'), 'data-shortcut')).toEqual(['home', ...EIGHT.map(({ id }) => id), 'next', 'previous', 'search', 'agent', 'keys'])
  await expectNoSeriousViolations(page)
  // not over a dialog
  await page.keyboard.press('g')
  await page.keyboard.press('w')
  await expect(keys).toBeVisible()
  await keys.locator('[data-letter-keys]').uncheck()
  await page.keyboard.press('Escape')
  await expect(keys).toHaveCount(0)
  await page.keyboard.press('g')
  await page.keyboard.press('w')
  await page.keyboard.press('?')
  await expect(keys).toHaveCount(0)
  await expect(page).toHaveURL(at(`${url}/tools`))
  // the way back is in the menu, and it is kept
  await reloadShown(page, team, menu(page))
  await switcher(page).click()
  await panel(page).locator('[data-show-shortcuts]').click()
  await expect(keys.locator('[data-letter-keys]')).not.toBeChecked()
  await keys.locator('[data-letter-keys]').check()
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('w')
  await expect(page).toHaveURL(at(`${url}/items`))
})

test('at every width, light and dark, with 200 % zoom and large letters nothing is cut; folded by the person, and by itself beside the agent', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  await shop(team, 'Checkout and payments of the shop')
  const url = home(team)
  await numbers(page, { requirements: 5, work: 12, feedback: 120 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, `${url}/tools`, menu(page))
  for (const id of ['releases', 'history', 'differences']) await pin(page, id).click()
  await expect(place(page, 'feedback').locator('[data-count]')).toBeVisible()

  // 1440 × 900: all that everybody has is in sight without scrolling, also with nothing pinned
  await expect(place(page, 'getStarted')).toBeInViewport({ ratio: 1 })
  for (const id of ['home', ...EIGHT.map(({ id }) => id), 'tools', 'settings']) await expect(place(page, id)).toBeInViewport({ ratio: 1 })
  for (const [width, height, menuWidth] of [[1440, 900, 256], [1280, 800, 240], [1100, 800, 224], [768, 1024, 224]] as const) {
    await page.setViewportSize({ width, height })
    expect((await menu(page).boundingBox())!.width).toBe(menuWidth)
    const label = place(page, 'differences').locator('.project-menu-name')
    expect(await label.evaluate(el => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))).toBe(true)
    for (const path of ['', '/tools', '/requirements', '/items']) {
      await openShown(page, team, `${url}${path}`, menu(page))
      await expect(page.locator('[data-specs-skeleton]')).toHaveCount(0)
      await expect.poll(() => wrongInMenu(page, false), `${path} at ${width}`).toEqual([])
      expect(await sideways(page), `${path} at ${width}`).toEqual([])
    }
    // the menu stays where it is while the page scrolls
    await openShown(page, team, `${url}/tools`, menu(page))
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }

  // A low window: the open place is in sight although the list of places scrolls
  await page.setViewportSize({ width: 1280, height: 560 })
  await openShown(page, team, `${url}/history`, menu(page))
  await expect(place(page, 'history')).toBeInViewport({ ratio: 0.9 })
  await expect(place(page, 'settings')).toBeInViewport({ ratio: 1 })
  // … also when the list gets lower by itself: what stands below it takes a line more. Whoever moved the list has it where they put it
  const list = menu(page).locator('.project-menu-places')
  const lower = (px: number) => menu(page).locator('.project-menu-foot').evaluate((foot, more) => { foot.style.paddingTop = `${more}px` }, px)
  const isWhole = () => place(page, 'history').evaluate((row) => {
    const [box, own] = [row.closest('.project-menu-places')!.getBoundingClientRect(), row.getBoundingClientRect()]
    return own.top >= box.top - 1 && own.bottom <= box.bottom + 1
  })
  await lower(40)
  await expect.poll(isWhole).toBe(true)
  await list.hover()
  // Firefox can lose a turn of the wheel that comes right after the list got lower. Whoever sees that nothing moved turns it again
  await expect(async () => {
    await page.mouse.wheel(0, -2_000)
    await expect.poll(() => list.evaluate((one) => one.scrollTop), { timeout: 2_000 }).toBe(0)
  }).toPass({ timeout: 15_000 })
  await lower(60)
  await steady(() => list.evaluate((one) => `${one.clientHeight} ${one.scrollTop}`), 300)
  expect(await list.evaluate((one) => one.scrollTop)).toBe(0)
  await lower(0)

  // Folded: symbols with their names as tips; the same after a reload and in another tab
  await page.setViewportSize({ width: 1440, height: 900 })
  await fold(page).click()
  await expect(menu(page)).toHaveAttribute('data-folded', '')
  expect((await menu(page).boundingBox())!.width).toBe(52)
  await place(page, 'design').hover()
  await expect(page.locator('[data-menu-tip]')).toHaveText(en('specs.menu.place.designs'))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-menu-tip]')).toHaveCount(0)
  await place(page, 'home').focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-menu-tip]')).toHaveText(en('specs.menu.place.requirements'))
  await expect(place(page, 'design')).toHaveAccessibleName(en('specs.menu.place.designs'))
  await expectNoSeriousViolations(page)
  await reloadShown(page, team, menu(page))
  await expect(menu(page)).toHaveAttribute('data-folded', '')
  const second = await page.context().newPage()
  await openShown(second, team, url, menu(second))
  await expect(menu(second)).toHaveAttribute('data-folded', '')
  await fold(page).click()
  await expect(menu(page)).not.toHaveAttribute('data-folded')
  await expect(menu(second)).not.toHaveAttribute('data-folded')
  await second.close()

  // Beside the agent under 1280 pixels it folds by itself; the person opens it all the same; closed, it is as before
  await page.locator('[data-bar-action="agent"]').click()
  await expect(drawer(page)).toBeVisible()
  await expect(menu(page)).not.toHaveAttribute('data-folded')
  await page.setViewportSize({ width: 1279, height: 800 })
  await expect(menu(page)).toHaveAttribute('data-folded', '')
  expect(await sideways(page)).toEqual([])
  await fold(page).click()
  await expect(menu(page)).not.toHaveAttribute('data-folded')
  await drawer(page).locator('[data-agent-drawer-close]').click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(menu(page)).not.toHaveAttribute('data-folded')
  await reloadShown(page, team, menu(page))
  await expect(menu(page)).not.toHaveAttribute('data-folded')

  // Letters of 200 % on a wide window: the menu grows with them
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => void (document.documentElement.style.fontSize = '32px'))
  await expect.poll(() => wrongInMenu(page, false)).toEqual([])
  expect(await sideways(page)).toEqual([])
})

test('on a phone, and with 200 % zoom: a line that opens the same menu; every row fits a thumb; Escape, a press beside it, Back', async ({ browser, page, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await shop(team, 'Checkout and payments of the shop')
  const url = home(team)
  await numbers(page, { requirements: 5, work: 12, feedback: 120 })
  const line = page.locator('[data-project-menu-open]')
  for (const [width, height] of [[390, 844], [320, 640], [720, 450], [640, 400]] as const) {
    await page.setViewportSize({ width, height })
    for (const path of ['/tools', '/requirements', '/items', '']) {
      await openShown(page, team, `${url}${path}`, line)
      await expect(page.locator('[data-specs-skeleton]')).toHaveCount(0)
      expect(await sideways(page), `${path} at ${width}`).toEqual([])
    }
    expect((await line.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await line.click()
    await expect(menu(page)).toBeVisible()
    await expect(line).toHaveAttribute('aria-expanded', 'true')
    expect(await wrongInMenu(page, true), `the menu at ${width}`).toEqual([])
    expect(await sideways(page)).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(line).toBeFocused()
    await line.click()
    await page.mouse.click(width - 5, height / 2)
    await expect(menu(page)).toHaveCount(0)
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await line.click()
  await place(page, 'items').click()
  await expect(page).toHaveURL(at(`${url}/items`))
  await expect(menu(page)).toHaveCount(0)
  await expect(heading(page)).toHaveText(en('specs.menu.place.work'))
  // the place that is open already: the drawer closes and the page stays
  await line.click()
  await place(page, 'items').click()
  await expect(menu(page)).toHaveCount(0)
  await line.click()
  await page.goBack()
  await expect(page).toHaveURL(at(url))
  await expect(menu(page)).toHaveCount(0)
  // to another project from the drawer; Escape closes the list first, then the drawer
  await createProject(team, { name: 'Another', key: 'OTHER' })
  await line.click()
  await switcher(page).click()
  await expect(panel(page).locator('[data-switch-to]')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(menu(page)).toBeVisible()
  await switcher(page).click()
  await panel(page).locator('[data-switch-to="OTHER"]').click()
  await expect(page).toHaveURL(at(home(team, 'OTHER')))
  await expect(menu(page)).toHaveCount(0)
  await expect(line).toContainText('Another')

  // With a finger: the whole line of a tool opens it, and the pin beside its name is large enough and does not open it
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const phone = await context.newPage()
    await signInAs(phone, team.owner.email, url)
    await openShown(phone, {}, `${url}/tools`, find(phone))
    for (const target of await phone.locator('[data-tool], [data-tool-pin], [data-tools-find]').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    for (const target of await phone.locator('[data-tool-pin]').all()) expect((await target.boundingBox())!.width).toBeGreaterThanOrEqual(44)
    await pin(phone, 'releases').tap()
    await expect(pin(phone, 'releases')).toHaveAttribute('aria-pressed', 'true')
    await phone.locator('[data-project-menu-open]').tap()
    expect(await wrongInMenu(phone, true)).toEqual([])
    await place(phone, 'releases').tap()
    await expect(phone).toHaveURL(at(`${url}/releases`))
    await openShown(phone, {}, `${url}/tools`, find(phone))
    await tool(phone, 'demands').scrollIntoViewIfNeeded()
    const lineOfTool = (await tool(phone, 'demands').boundingBox())!
    await phone.touchscreen.tap(lineOfTool.x + 60, lineOfTool.y + lineOfTool.height - 6)
    await expect(phone).toHaveURL(at(`${url}/demands`))
  } finally {
    await context.close()
  }
})

test('for a screen reader: a navigation named Project, the groups as headings, one place that is the page; the focus after a change of the page', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await shop(team)
  await openShown(page, team, home(team), menu(page))
  const nav = page.getByRole('navigation', { name: en('specs.project.tabs.label'), exact: true })
  await expect(nav).toHaveCount(1)
  expect(en('specs.project.tabs.label')).toBe('Project')
  for (const group of GROUPS) await expect(nav.getByRole('heading', { name: en(`specs.menu.group.${group}`), level: 2 })).toHaveCount(1)
  await expect(nav.getByRole('link', { name: en('specs.menu.place.home'), exact: true })).toHaveAttribute('aria-current', 'page')
  // the menu comes before the page, and by Tab each row once
  const rows = await nav.locator('a, button').count()
  await switcher(page).focus()
  for (let n = 1; n < rows; n += 1) await page.keyboard.press('Tab')
  await expect(fold(page)).toBeFocused()

  // Enter opens a place; the reader is told where they are: the focus is on the heading of the new page
  for (const id of ['settings', ...EIGHT.map((one) => one.id), 'tools', 'home']) {
    await place(page, id).focus()
    await page.keyboard.press('Enter')
    await expect(place(page, id)).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-specs-skeleton]')).toHaveCount(0)
    await expect(heading(page), `the focus on ${id}`).toBeFocused()
  }
})

test('a browser that refuses to keep anything: the menu folds and pins all the same, until the page is loaded again', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await shop(team)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('denied', 'SecurityError') } })
  })
  await openShown(page, team, `${home(team)}/tools`, find(page))
  await pin(page, 'releases').click()
  await expect(place(page, 'releases')).toBeVisible()
  await fold(page).click()
  await expect(menu(page)).toHaveAttribute('data-folded', '')
  await place(page, 'items').click()
  await expect(menu(page)).toHaveAttribute('data-folded', '')
  await expect(place(page, 'releases')).toBeVisible()
  await reloadShown(page, team, menu(page))
  await expect(place(page, 'releases')).toHaveCount(0)
})

/** Every address of `paths.ts` below a project that needs nothing to exist, with the place that is marked. */
const ADDRESSES: Record<string, string> = {
  '': 'home', '/requirements': 'specs', '/tools': 'tools', '/contents': 'specs', '/product': 'specs', '/features': 'specs', '/goals': 'specs', '/checks': 'specs', '/checks/progress': 'specs',
  '/places': 'specs', '/shared-requirements': 'specs', '/upgrades': 'specs', '/measurements': 'specs', '/lost-programs': 'specs', '/what-changed': 'specs', '/forks': 'specs', '/merge': 'specs',
  '/switch-over': 'specs', '/requirements-without-source': 'specs', '/progress/requirements': 'specs', '/progress/designs': 'design', '/progress/tests': 'tests',
  '/design': 'design', '/uses': 'design', '/unused-code': 'design', '/config-tables': 'design', '/items': 'items', '/items/board': 'items', '/items/roadmap': 'items', '/items/epics': 'items', '/requests': 'items',
  '/urgent-fixes': 'items', '/tests': 'tests', '/tests/runs': 'tests', '/tests/bugs': 'tests', '/tests/ai': 'tests', '/feedback': 'feedback', '/feedback/themes': 'feedback', '/feedback/themes/compare': 'feedback',
  '/knowledge': 'knowledge', '/old-specs': 'knowledge', '/skills': 'skills', '/automations': 'automations', '/automations/new': 'automations', '/ask': 'ask', '/waiting-texts': 'ask', '/open-points': 'openPoints',
  '/oddities': 'openPoints', '/question-sets': 'questionSets', '/question-sets/new': 'questionSets', '/question-sets/answers': 'questionSets', '/topics': 'topics', '/sources-to-check': 'sourcesToCheck',
  '/questions': 'sourcesToCheck', '/demands': 'demands', '/scope': 'scope', '/releases': 'releases', '/changes': 'changes', '/changes/new': 'changes', '/history': 'history', '/parity': 'parity', '/recovery': 'recovery',
  '/settings': 'settings', '/settings/general': 'settings', '/settings/members': 'settings', '/settings/repositories': 'settings', '/settings/drift-checks': 'settings', '/differences': 'differences',
  '/items/SHOP-1': 'items', '/s/pay-by-card': 'specs', '/s/pay-by-card/requirements': 'specs', '/s/pay-by-card/design': 'design', '/s/pay-by-card/tasks': 'specs', '/s/pay-by-card/impact': 'specs', '/s/pay-by-card/plan': 'specs',
}

/** With the depth of Specs the tools that hung below the features are tools of their own. */
const OWN_IN_DEPTH: Record<string, string> = {
  '/checks': 'ruleChecks', '/checks/progress': 'ruleCheckProgress', '/places': 'places', '/shared-requirements': 'sharedRequirements', '/upgrades': 'upgrades', '/measurements': 'measurements',
  '/recovery': 'specs', '/lost-programs': 'lostPrograms', '/what-changed': 'whatChanged', '/forks': 'forks', '/merge': 'merge', '/switch-over': 'cutover',
}

/** Loads in one tab: Firefox, while Playwright steers it, never gives back the memory of a page that was left, and after about fifty it stands still for seconds. */
const LOADS_IN_A_TAB = 20
for (let from = 0; from < Object.keys(ADDRESSES).length; from += LOADS_IN_A_TAB) {
  const some = Object.entries(ADDRESSES).slice(from, from + LOADS_IN_A_TAB)
  test(`every address of before opens its page, with its question and its anchor, and the menu says where it is: from ${some[0]![0] || 'the home'}`, async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const project = await shop(team)
    await createSpec(team, project.id, { name: 'Pay by card', type: 'feature' })
    await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Print the label' } })
    const url = home(team)
    const wrong: string[] = []
    const isDeep = await isInDepth(team)
    for (const [path, before] of some) {
      const id = (isDeep && OWN_IN_DEPTH[path]) || before
      await openShown(page, team, `${url}${path}?from=mail#there`, menu(page))
      await expect(page.locator('[data-specs-skeleton]')).toHaveCount(0)
      const marked = await idsOf(active(page), 'data-place')
      if (marked.length !== 1 || marked[0] !== id) wrong.push(`${path} marks ${marked.join() || 'nothing'}, not ${id}`)
      if ((await notFound(page).count()) > 0) wrong.push(`${path} is not there`)
      // the settings without a name lead to the first of them, as before
      if (path !== '/settings' && !at(`${url}${path}`)(new URL(page.url()))) wrong.push(`${path} leads to ${page.url()}`)
      if ((await heading(page).count()) !== 1) wrong.push(`${path} has ${await heading(page).count()} headings of the first level`)
      // whoever uses the keyboard or a reader begins at the page's name, and on a new form in its first field
      else if (!(await expect(path === '/changes/new' ? page.getByRole('main').getByRole('textbox').first() : heading(page)).toBeFocused({ timeout: 5_000 }).then(() => true, () => false))) wrong.push(`${path} leaves the focus at ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`)
      for (const wide of await sideways(page)) wrong.push(`${path} scrolls sideways: ${wide}`)
    }
    expect(wrong).toEqual([])
  })
}

test('what never was an address is none now', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await shop(team)
  team.owner.consoleGuard.allow(/status of 404/)
  for (const path of ['/tools/x', '/requirements/x', '/nothing']) {
    await openShown(page, team, `${home(team)}${path}`, notFound(page))
    await expect(menu(page)).toHaveCount(0)
  }
})

test('the agent stands from the header to the bottom of the window, as the menu does', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'The shop', key: 'SHOP' })
  const drawer = page.locator('[data-agent-drawer]')
  // At 390 it covers the page
  for (const [width, height] of [[768, 900], [1024, 700], [1279, 800], [1280, 800], [1440, 900]] as const) {
    await page.setViewportSize({ width, height })
    await openShown(page, team, home(team), heading(page))
    if (!(await drawer.isVisible())) await page.keyboard.press('Alt+j')
    await expect(drawer).toBeVisible()
    const edges = (selector: string) => page.locator(selector).evaluate(part => [part.getBoundingClientRect().top, part.getBoundingClientRect().bottom].map(Math.round))
    const where = `${width}×${height}`
    await expect.poll(() => edges('[data-agent-drawer]'), { message: `the agent, ${where}` }).toEqual(await edges('#main'))
    await expect.poll(() => edges('[data-project-menu]'), { message: `the menu, ${where}` }).toEqual(await edges('#main'))
  }
})
