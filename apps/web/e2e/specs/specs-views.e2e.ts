/**
 * SPC-11's work item views on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). M2: the table,
 * saved views, live updates and "My work". M3: the board, the roadmap and keyboard use.
 *
 * - AC1, AC2: a project of 5,000 items (step 10's script, in the test's organisation) shows its first rows in under
 *   1 s; sorted by due date, scrolling reads every row in the server's order; Ready and In progress, assigned to me,
 *   grouped by priority, then the address opened in another browser of the same person shows the same groups and rows.
 * - AC3, AC14 in the page: a personal view is not listed for another member and its link opens the built-in view; a
 *   shared one is listed with its owner and opens with its filters; a Commenter cannot tick Share and gets 403.
 * - Live updates and failed writes (step 7, AC13 for an inline edit): an edit in one browser shows in the other within
 *   2 s; with the API answering 503 the cell goes back and "Your change was not saved" offers Try again, which saves
 *   it once the API answers again; Blocked asks for its reason; a dropped stream says "Live updates paused" and the
 *   rows catch up when it is back.
 * - Eight tabs of one person: a browser has six connections to one host over HTTP/1.1, and an open event stream holds
 *   one. Every tab still loads, and one that was hidden shows what changed meanwhile as soon as it is shown.
 * - AC4 in the page: Shift+click selects a range; one bulk change sets assignee and priority on all of them; when one
 *   was changed meanwhile nothing changes and its key is named.
 * - AC10: "My work" lists the person's open items of every project they can view, with the project's heading, and none
 *   of a project they were removed from.
 * - AC5, AC6, AC7 and AC9 on the board: a card dragged from Ready to In review moves in the other browser within 2 s,
 *   writes one history event and `[-]` on its task line; Blocked asks why and the card shows it; a card dropped
 *   between two others keeps its place after a reload; "Move to…" moves a card with the keyboard alone.
 * - AC13 on the board and the roadmap: with `move` (or the item's update) answering 503, the card goes back to its
 *   column and place, the bar to its dates, with "Your change was not saved" and Try again.
 * - AC14: two people drag one card to different columns at once: one move is stored, the other person's card snaps
 *   to it with a message, and both boards show the same column within 2 s.
 * - AC8, AC9 on the roadmap: a bar dragged by 3 days changes both dates by 3; a dependency line is red and dashed when
 *   the waiting item starts before the other is due; an unscheduled item dropped on the chart gets dates; Alt+arrows
 *   move a bar by a day (Shift by a week); the phases dialog adds a phase with its band.
 * - The table's grid with the keyboard: arrows move the Tab stop, Enter edits a cell, Escape comes back.
 * - With DeepSeek (`deepseek-chat`, skipped without DEEPSEEK_API_KEY): an agent handed the board's Ready and In
 *   progress columns starts the most urgent Ready item with one tool call, sent as the Editor's `move`; the owner's
 *   board shows the card first in In progress within 2 s of the move's answer.
 * - Timing (printed): 20 board drags from the drop to the `move` answer (p95 under 300 ms). The roadmap's scroll
 *   timing is in specs-views-timing.e2e.ts, which records no video.
 * - Each page has no serious or critical axe issue and no horizontal page scroll at 360 px.
 */
import { readFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import type { WorkItemDetail, WorkItemListItem } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { ConsoleGuard, OFFLINE_ERRORS } from '../support/guards.ts'
import { pressUntilFocused } from '../support/keys.ts'
import { CUT_IMPORT, loadUntilShown, NETWORK_CHANGED } from '../support/load.ts'
import { orgsGoneElsewhere, signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test as specsTest, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, seedDocument, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { itemRow, setItemField } from './support/item-screen.ts'
import { aboveList, inOptions, seedLarge } from './support/work-items.ts'

/**
 * Runner containers come and go on this machine while these pages load: another worker's test starts or deletes an
 * agent workspace, and Docker adding or removing its network makes Chromium fail the requests in flight
 * (net::ERR_NETWORK_CHANGED, support/load.ts). A load cut short leaves the app unstarted, or throws "Failed to fetch
 * dynamically imported module" (`CUT_IMPORT`) into the shell's error boundary. So every load a test makes waits for
 * the page to show and loads it again when a network change cut it short (`open`, `reopen`: support/load.ts), and the
 * console guards of a browser context let `CUT_IMPORT` through once a request of that context failed that way.
 *
 * Each context is watched from its creation (`watching`), so the first load of a team member's page, their sign-in
 * inside `specsTeam` before the test has the page, counts too: in CI (2026-12-11 to 13) the board, "My work", saved
 * views and AC13 tests failed at their end on a member's page whose sign-in had been cut short, every check passed.
 */
const cuts = new WeakMap<BrowserContext, { cut: boolean; guards: ConsoleGuard[] }>()

function watchCuts(context: BrowserContext): void {
  if (cuts.has(context)) return
  const state = { cut: false, guards: [] as ConsoleGuard[] }
  cuts.set(context, state)
  context.on('requestfailed', (request) => {
    if (state.cut || request.failure()?.errorText !== NETWORK_CHANGED) return
    state.cut = true
    for (const guard of state.guards) guard.allow(CUT_IMPORT)
  })
}

/** `guard` lets a cut module through once a request of `context` failed with net::ERR_NETWORK_CHANGED (or already did). */
function allowCuts(context: BrowserContext, guard: ConsoleGuard): void {
  watchCuts(context)
  const state = cuts.get(context)!
  state.guards.push(guard)
  if (state.cut) guard.allow(CUT_IMPORT)
}

/** `browser`, with each context it creates watched from the start (`watchCuts`). */
function watching(browser: Browser): Browser {
  return new Proxy(browser, {
    get(target, key) {
      if (key === 'newContext') {
        return async (...args: Parameters<Browser['newContext']>) => {
          const context = await target.newContext(...args)
          watchCuts(context)
          return context
        }
      }
      const value: unknown = Reflect.get(target, key, target)
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })
}

const test = specsTest.extend({
  specsTeam: async ({ specsTeam, page, consoleGuard }, use) => {
    allowCuts(page.context(), consoleGuard)
    await use(async (browser, members) => {
      const team = await specsTeam(watching(browser), members)
      for (const person of Object.values(team.people)) allowCuts(person.context, person.consoleGuard)
      return team
    })
  },
})

/** `page.goto(url)`, then waits for `ready`; loaded again when a network change cut it short (support/load.ts). */
async function open(page: Page, url: string, ready: Locator): Promise<void> {
  await loadUntilShown(page, () => page.goto(url), ready)
}

/** `page.reload()`, then waits for `ready`, the same way. */
async function reopen(page: Page, ready: Locator): Promise<void> {
  await loadUntilShown(page, () => page.reload(), ready)
}

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
/** For the one test with a real model; read from the environment, never printed. */
const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY ?? ''

/** The table: the page itself is the list by phase, unless a saved view is opened. */
const itemsPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/items${query}${!query.includes('view=') ? `${query ? '&' : '?'}look=table` : ''}`
const myWorkPath = (team: SpecsTeam) => `${specsPaths.home(team.orgSlug)}/my-work`
const rows = (page: Page) => page.locator('[data-work-item-row]')
const row = (page: Page, key: string) => page.locator(`[data-work-item-row="${key}"]`)
const cell = (page: Page, key: string, field: string) => row(page, key).locator(`[data-cell-edit="${field}"]`)

interface NewItem {
  title: string
  status?: 'backlog' | 'ready' | 'in_progress' | 'in_review' | 'done'
  priority?: 'urgent' | 'high' | 'medium' | 'low' | 'none'
  assignee?: string
}

async function createItems(team: SpecsTeam, projectId: string, items: readonly NewItem[]): Promise<WorkItemDetail[]> {
  const made: WorkItemDetail[] = []
  for (const it of items) {
    made.push(
      await clientOf(team).call('specs.workItems.create', {
        params: { orgId: team.orgId, projectId },
        body: { title: it.title, ...(it.status ? { status: it.status } : {}), ...(it.priority ? { priority: it.priority } : {}), ...(it.assignee ? { assigneeId: userIdOf(team, it.assignee) } : {}) },
      }),
    )
  }
  return made
}

async function itemOf(team: SpecsTeam, key: string): Promise<WorkItemDetail> {
  return clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
}

/** Every key of the project in the server's order for `sort`, page by page. */
async function serverOrder(team: SpecsTeam, projectId: string, sort: string[]): Promise<string[]> {
  const keys: string[] = []
  let cursor: string | undefined
  for (;;) {
    const page = await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId }, query: { sort, fields: ['title'], limit: 200, ...(cursor ? { cursor } : {}) } })
    keys.push(...page.items.map((i: WorkItemListItem) => i.key))
    if (!page.nextCursor) return keys
    cursor = page.nextCursor
  }
}

/**
 * Scrolls the table's region from the top to its end, reading each row drawn on the way (by its row index): the items'
 * keys, and each group's id and count, in order.
 */
async function scrollAll(page: Page): Promise<{ rows: string[]; groups: string[] }> {
  const rowsSeen = new Map<number, string>()
  const groupsSeen = new Map<number, string>()
  const region = page.locator('[data-table-region]')
  await region.evaluate((el) => {
    el.scrollTop = 0
  })
  for (let step = 0; step < 5_000; step++) {
    const read = await region.evaluate((el) => {
      const index = (r: Element) => Number(r.getAttribute('aria-rowindex'))
      const drawn = [...el.querySelectorAll('[data-work-item-row]')].map((r) => [index(r), r.getAttribute('data-work-item-row') ?? ''] as [number, string])
      const groups = [...el.querySelectorAll('[data-group-row]')].map((r) => [index(r), `${r.getAttribute('data-group-row')}:${r.querySelector('[data-group-count]')?.getAttribute('data-group-count')}`] as [number, string])
      const more = el.querySelector('[data-more-row]') !== null
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
      el.scrollTop += el.clientHeight - 80
      return { drawn, groups, more, atEnd }
    })
    for (const [index, key] of read.drawn) rowsSeen.set(index, key)
    for (const [index, group] of read.groups) groupsSeen.set(index, group)
    if (read.atEnd && !read.more) break
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))))
  }
  const inOrder = (m: Map<number, string>) => [...m.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
  return { rows: inOrder(rowsSeen), groups: inOrder(groupsSeen) }
}

/**
 * No horizontal scroll: neither the document nor the shell's scrolling `main` is wider than its box. Asked until it holds: the list By phase
 * measures itself when the window has another width, and puts its fields under the titles in the picture after that.
 */
async function expectNoHorizontalScroll(page: Page, what: string): Promise<void> {
  await expect(async () => {
    const boxes = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main')].map((e) => ({ tag: e.tagName.toLowerCase(), scroll: e.scrollWidth, client: e.clientWidth })))
    for (const box of boxes) expect(box.scroll, `${what}: ${box.tag} is ${box.scroll} px wide in ${box.client} px`).toBeLessThanOrEqual(box.client)
  }).toPass({ timeout: 2_000, intervals: [50, 100, 250] })
}

async function at360(page: Page, what: string): Promise<void> {
  const size = page.viewportSize()
  await page.setViewportSize({ width: 360, height: 800 })
  await expectNoHorizontalScroll(page, what)
  if (size) await page.setViewportSize(size)
}

async function openFilters(page: Page): Promise<void> {
  const toggle = page.locator('[data-filters-toggle]')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
}

async function tick(page: Page, filter: string, values: string[]): Promise<void> {
  await openFilters(page)
  await page.locator(`[data-filter="${filter}"] summary`).click()
  for (const v of values) await page.locator(`[data-filter="${filter}"] [data-filter-value="${v}"]`).check()
  await page.keyboard.press('Escape')
}

test('AC1, AC2: 5,000 items: first rows under 1 s, every row in the server\'s due date order; a filtered, grouped link opens the same in another browser', async ({ browser, page, specsTeam }) => {
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  await seedLarge(team, 'LOAD', 5_000)
  const project = await clientOf(team).call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'LOAD' } })

  // first rows: from a click on the tab to the first row drawn, three times, with the machine to themselves (in CI
  // the other worker's test shares the runner's cores: support/alone.ts)
  await open(page, specsPaths.project(team.orgSlug, 'LOAD'), page.locator(ITEMS_LINK))
  const timed = await alone(async () => {
    const times: number[] = []
    for (let i = 0; i < 3; i++) {
      await open(page, specsPaths.project(team.orgSlug, 'LOAD'), page.locator(ITEMS_LINK))
      times.push(
        await page.evaluate(
          (link) =>
            new Promise<number>((resolve) => {
              const t0 = performance.now()
              const check = () => (document.querySelector('[data-work-item-row]') ? resolve(performance.now() - t0) : requestAnimationFrame(check))
              ;(document.querySelector(link) as HTMLElement).click()
              check()
            }),
          ITEMS_LINK,
        ),
      )
    }
    return times
  })
  const times = timed.value
  console.log(`[specs-views] 5,000 items, first rows after ${times.map((t) => Math.round(t)).join(', ')} ms (waited ${Math.round(timed.waitedMs / 1000)} s for the machine, CPUs ${Math.round((timed.busy ?? 0) * 100)} % busy then)`)
  for (const t of times) expect(t).toBeLessThan(1_000)
  await expectNoSeriousViolations(page)
  await at360(page, 'the list By phase at 360 px')

  // Work opens By phase; the table is one of its looks
  await open(page, itemsPath(team, 'LOAD'), rows(page).first())
  await at360(page, 'the table at 360 px')
  // sorted by due date: every row, in the server's order
  await page.locator('[data-sort-column="due"]').click()
  await expect(page).toHaveURL(/sort=due_date/)
  await expect(page.locator('[data-column="due"]')).toHaveAttribute('aria-sort', 'ascending')
  const shown = (await scrollAll(page)).rows
  expect(shown).toHaveLength(5_000)
  expect(shown).toEqual(await serverOrder(team, project.id, ['due_date']))

  // Ready and In progress, mine, by priority; the address in another browser of the same person
  await open(page, itemsPath(team, 'LOAD'), rows(page).first())
  await expect(rows(page).first()).toBeVisible()
  await tick(page, 'status', ['ready', 'in_progress'])
  await tick(page, 'assignee', ['me'])
  await (await inOptions(page, '[data-group-by]')).selectOption('priority')
  await expect(page).toHaveURL(/\?view=all&status=ready,in_progress&assignee=me&group=priority$/)
  await expect(page.locator('[data-group-row]').first()).toBeVisible()
  const grouped = await scrollAll(page)
  const counted = await clientOf(team).call('specs.workItems.groups', { params: { orgId: team.orgId, projectId: project.id }, query: { status: ['ready', 'in_progress'], assignee: ['me'], groupBy: 'priority' } })
  expect(grouped.groups).toEqual(counted.groups.map((g) => `${g.value}:${g.count}`))
  expect(grouped.rows).toHaveLength(counted.groups.reduce((n, g) => n + g.count, 0))
  const link = new URL(page.url()).pathname + new URL(page.url()).search

  const context = await browser.newContext()
  const other = await context.newPage()
  const guard = new ConsoleGuard(orgsGoneElsewhere).attach(other)
  allowCuts(context, guard)
  try {
    // signed in first, then the address, loaded again if a network change cut it short (CI: the shell's error page)
    await signInAs(other, team.owner.email, '/account')
    await open(other, link, other.locator('[data-group-row]').first())
    expect(await scrollAll(other)).toEqual(grouped)
    await openFilters(other)
    await expect(other.locator('[data-filter="status"] [data-filter-value="ready"]')).toBeChecked()
  } finally {
    await context.close()
  }
  guard.check()
})

test('AC3, AC14: a personal view stays its owner\'s; a shared one is listed with its owner; a Commenter cannot share', async ({ browser, page, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Views', key: 'VW' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  await createItems(team, project.id, [{ title: 'One', status: 'ready' }, { title: 'Two', status: 'ready' }, { title: 'Three', status: 'in_progress' }, { title: 'Four', status: 'in_progress' }, { title: 'Five', status: 'done' }])

  // the owner saves "Ready only" for themselves
  await open(page, itemsPath(team, 'VW'), rows(page).first())
  await expect(rows(page)).toHaveCount(5)
  await tick(page, 'status', ['ready'])
  await expect(rows(page)).toHaveCount(2)
  await (await aboveList(page, '[data-view-save-as]')).click()
  await page.locator('[data-view-name]').fill('Ready only')
  await page.locator('[data-view-save-submit]').click()
  await expect(page).toHaveURL(/[?&]view=[0-9a-f-]{36}/)
  const personal = new URL(page.url()).searchParams.get('view')!
  await expect(page.locator('[data-view-select]')).toHaveText('Ready only')
  await expectNoSeriousViolations(page)

  // the editor neither lists it nor opens it from its link
  const editor = team.people[EDITOR]!.page
  await open(editor, itemsPath(team, 'VW'), rows(editor).first())
  await expect(rows(editor)).toHaveCount(5)
  await editor.locator('[data-view-select]').click()
  await expect(editor.getByRole('menu')).toBeVisible()
  await expect(editor.getByRole('menuitemradio', { name: 'Ready only' })).toHaveCount(0)
  await editor.keyboard.press('Escape')
  await open(editor, itemsPath(team, 'VW', `?view=${personal}`), rows(editor).first())
  await expect(rows(editor)).toHaveCount(5)
  await expect(editor).not.toHaveURL(/view=/)
  await expect(editor.locator('[data-specs-problem]')).toHaveCount(0)

  // a shared view: listed for the editor with its owner, and it opens with its filters
  await open(page, itemsPath(team, 'VW', '?status=in_progress'), rows(page).first())
  await expect(rows(page)).toHaveCount(2)
  await (await aboveList(page, '[data-view-save-as]')).click()
  await page.locator('[data-view-name]').fill('Team in progress')
  await page.locator('[data-view-shared]').check()
  await page.locator('[data-view-save-submit]').click()
  await expect(page).toHaveURL(/[?&]view=/)
  await reopen(editor, rows(editor).first())
  await editor.locator('[data-view-select]').click()
  await editor.getByRole('menuitemradio', { name: /Team in progress/ }).click()
  await expect(rows(editor)).toHaveCount(2)
  await expect(editor).toHaveURL(/status=in_progress/)

  // a Commenter: Share is off with the reason; the API refuses it with 403
  const commenter = team.people[COMMENTER]!.page
  await open(commenter, itemsPath(team, 'VW'), rows(commenter).first())
  await (await aboveList(commenter, '[data-view-save-as]')).click()
  await expect(commenter.locator('[data-view-shared]')).toBeDisabled()
  await expect(commenter.locator('[data-settings-dialog="save-view"]')).toContainText(en('specs.views.shareNotAllowed'))
  const refused = await clientOf(team, team.people[COMMENTER]!).call('specs.views.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Mine to share', kind: 'table', query: {}, shared: true } }).then(
    () => null,
    (e: { status?: number }) => e.status,
  )
  expect(refused).toBe(403)
})

test('live updates and failed writes: another browser within 2 s; a 503 puts the cell back with Try again; Blocked asks why; a dropped stream says so', async ({ browser, page, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Live', key: 'LV' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await createItems(team, project.id, [{ title: 'Alpha', status: 'ready' }, { title: 'Beta', status: 'ready' }, { title: 'Gamma', status: 'ready' }])
  const editor = team.people[EDITOR]!.page
  // the test drops the event stream itself (going offline in Chromium leaves an open stream as it is)
  await page.addInitScript(() => {
    const Real = window.EventSource
    const open: EventSource[] = []
    class Watched extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        open.push(this)
      }
    }
    window.EventSource = Watched
    ;(window as unknown as { dropEventStreams: () => number }).dropEventStreams = () => {
      const dropped = open.splice(0)
      for (const es of dropped) {
        es.close()
        es.onerror?.call(es, new Event('error'))
      }
      return dropped.length
    }
  })
  await open(page, itemsPath(team, 'LV'), rows(page).first())
  await open(editor, itemsPath(team, 'LV'), rows(editor).first())
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(editor)).toHaveCount(3)

  // the editor's inline change shows in the owner's browser within 2 s of being stored
  const stored = editor.waitForResponse((r) => r.request().method() === 'PATCH' && /\/work-items\/LV-1$/.test(r.url()) && r.ok())
  await cell(editor, 'LV-1', 'priority').selectOption('high')
  await stored
  await expect(cell(page, 'LV-1', 'priority')).toHaveValue('high', { timeout: 2_000 })

  // the API answers 503: the cell goes back, the message offers Try again; once it answers again, Try again saves
  consoleGuard.allow(/status of 503/)
  const down = /\/api\/v1\/orgs\/[^/]+\/work-items\/LV-2$/
  await page.route(down, (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'test hook', requestId: 'e2e' } }) })
      : route.continue(),
  )
  await cell(page, 'LV-2', 'status').selectOption('in_review')
  await expect(page.locator('[data-views-failure="notSaved"]')).toContainText(en('specs.views.errors.notSaved'))
  await expect(row(page, 'LV-2')).toHaveAttribute('data-status', 'ready')
  expect((await itemOf(team, 'LV-2')).status).toBe('ready')
  await expectNoSeriousViolations(page)
  await page.unroute(down)
  await page.locator('[data-views-retry]').click()
  await expect(row(page, 'LV-2')).toHaveAttribute('data-status', 'in_review')
  await expect(page.locator('[data-views-failure]')).toHaveCount(0)
  // The button went away with its line: the focus goes on in the row that it was about, not at the top of the page
  await expect(row(page, 'LV-2').locator(':focus')).toHaveCount(1)
  await expect.poll(async () => (await itemOf(team, 'LV-2')).status).toBe('in_review')
  await expect(row(editor, 'LV-2')).toHaveAttribute('data-status', 'in_review', { timeout: 2_000 })

  // Blocked asks for the reason first
  await cell(page, 'LV-3', 'status').selectOption('blocked')
  const dialog = page.locator('[data-settings-dialog="block-item"]')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-block-submit]')).toBeDisabled()
  await dialog.locator('[data-block-reason]').fill('Waiting for the design review')
  await dialog.locator('[data-block-submit]').click()
  await expect(row(page, 'LV-3')).toHaveAttribute('data-status', 'blocked')
  await expect.poll(async () => (await itemOf(team, 'LV-3')).blockedReason).toBe('Waiting for the design review')

  // the stream drops: "Live updates paused"; a change made meanwhile shows once it is back
  consoleGuard.allow(OFFLINE_ERRORS)
  const stream = /\/api\/v1\/orgs\/[^/]+\/spec-projects\/[^/]+\/events(\?.*)?$/
  await page.route(stream, (route) => route.abort('internetdisconnected'))
  expect(await page.evaluate(() => (window as unknown as { dropEventStreams: () => number }).dropEventStreams())).toBeGreaterThan(0)
  await expect(page.locator('[data-live-paused]')).toContainText(en('specs.views.liveUpdatesPaused'), { timeout: 5_000 })
  await clientOf(team, team.people[EDITOR]!).call('specs.workItems.update', { params: { orgId: team.orgId, key: 'LV-1' }, body: { title: 'Alpha, renamed while away', version: (await itemOf(team, 'LV-1')).version } })
  await expect(row(page, 'LV-1')).not.toContainText('renamed while away')
  await page.unroute(stream)
  await expect(page.locator('[data-live-paused]')).toHaveCount(0, { timeout: 45_000 })
  await expect(row(page, 'LV-1')).toContainText('Alpha, renamed while away', { timeout: 10_000 })
})

test('eight open tabs: each still loads, since a hidden one holds no event stream; shown again, it has what changed meanwhile', async ({ browser, page, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Tabs', key: 'TB' })
  await createItems(team, project.id, [{ title: 'Alpha', status: 'ready' }, { title: 'Beta', status: 'ready' }])
  // Playwright shows every tab of a context at once, a person's browser shows one: the page is told that it was hidden
  const show = (tab: Page, state: 'visible' | 'hidden') =>
    tab.evaluate((to) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  const tabs: Page[] = [page]
  await open(page, itemsPath(team, 'TB'), rows(page).first())
  for (let i = 1; i < 8; i++) {
    await show(tabs.at(-1)!, 'hidden')
    const tab = await page.context().newPage()
    tabs.push(tab)
    await open(tab, itemsPath(team, 'TB'), rows(tab).first())
    await expect(rows(tab)).toHaveCount(2)
  }

  // the first tab, hidden since the start, missed this one; it reads it when it is shown, and it can still be used
  await clientOf(team).call('specs.workItems.update', { params: { orgId: team.orgId, key: 'TB-1' }, body: { title: 'Alpha, renamed while hidden', version: (await itemOf(team, 'TB-1')).version } })
  await expect(row(tabs.at(-1)!, 'TB-1')).toContainText('renamed while hidden', { timeout: 5_000 })
  await show(tabs.at(-1)!, 'hidden')
  await show(page, 'visible')
  await expect(row(page, 'TB-1')).toContainText('renamed while hidden', { timeout: 10_000 })
  await cell(page, 'TB-2', 'priority').selectOption('high')
  await expect.poll(async () => (await itemOf(team, 'TB-2')).priority, { timeout: 10_000 }).toBe('high')
  for (const tab of tabs.slice(1)) await tab.close()
})

test('AC4 in the page: Shift+click selects a range, one change sets assignee and priority on all; a stale one changes nothing and is named', async ({ browser, page, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Bulk', key: 'BK' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await createItems(team, project.id, Array.from({ length: 8 }, (_, i) => ({ title: `Item ${i + 1}`, status: 'ready' as const, priority: 'low' as const })))
  await open(page, itemsPath(team, 'BK'), rows(page).first())
  await expect(rows(page)).toHaveCount(8)

  await page.locator('[data-select-row="BK-1"]').click()
  await page.locator('[data-select-row="BK-6"]').click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-bulk-count]')).toHaveAttribute('data-bulk-count', '6')
  await expectNoSeriousViolations(page)
  await page.locator('[data-bulk-field="assignee"]').selectOption(userIdOf(team, EDITOR))
  await page.locator('[data-bulk-field="priority"]').selectOption('high')
  await page.locator('[data-bulk-apply]').click()
  await expect(page.locator('[data-bulk-bar]')).toHaveCount(0)
  for (let n = 1; n <= 8; n++) {
    const it = await itemOf(team, `BK-${n}`)
    expect([it.assigneeId, it.priority], `BK-${n}`).toEqual(n <= 6 ? [userIdOf(team, EDITOR), 'high'] : [null, 'low'])
  }
  const history = await clientOf(team).call('specs.workItems.events', { params: { orgId: team.orgId, key: 'BK-3' }, query: { limit: 100 } })
  expect(history.items.filter((e) => e.field === 'assignee')).toHaveLength(1)
  expect(history.items.filter((e) => e.field === 'priority')).toHaveLength(1)
  await expect(cell(page, 'BK-6', 'priority')).toHaveValue('high')

  // #1865: Undo gives each item back what it had; the one that somebody changed meanwhile stays, and is named
  await clientOf(team, team.people[EDITOR]!).call('specs.workItems.update', { params: { orgId: team.orgId, key: 'BK-2' }, body: { priority: 'urgent', version: (await itemOf(team, 'BK-2')).version } })
  consoleGuard.allow(/status of 409/)
  await page.locator('[data-bulk-undo]').press('Enter')
  const said = page.locator('[data-bulk-done="back"]')
  await expect(said).toHaveText('Taken back, except for BK-2: somebody changed it meanwhile, so it stays as it is now.')
  await expect(said).toBeFocused()
  await expectNoSeriousViolations(page)
  for (let n = 1; n <= 6; n++) {
    const it = await itemOf(team, `BK-${n}`)
    expect([it.assigneeId, it.priority], `BK-${n} after Undo`).toEqual(n === 2 ? [userIdOf(team, EDITOR), 'urgent'] : [null, 'low'])
  }
  await expect(cell(page, 'BK-6', 'priority')).toHaveValue('low')

  // BK-8 changes after it was selected (its live read again is held back): nothing changes, BK-8 is named
  consoleGuard.allow(OFFLINE_ERRORS)
  consoleGuard.allow(/status of 409/)
  const reread = /\/work-items\?(?:.*&)?id=/
  await page.route(reread, (route) => route.abort())
  await page.locator('[data-select-row="BK-7"]').click()
  await page.locator('[data-select-row="BK-8"]').click({ modifiers: ['Shift'] })
  await clientOf(team, team.people[EDITOR]!).call('specs.workItems.update', { params: { orgId: team.orgId, key: 'BK-8' }, body: { title: 'Changed meanwhile', version: (await itemOf(team, 'BK-8')).version } })
  await page.locator('[data-bulk-field="status"]').selectOption('done')
  await page.locator('[data-bulk-apply]').click()
  await expect(page.locator('[data-views-failure="conflict"]')).toContainText('BK-8')
  expect((await itemOf(team, 'BK-7')).status).toBe('ready')
  expect((await itemOf(team, 'BK-8')).status).toBe('ready')
  await page.unroute(reread)
})

test('AC10: "My work" lists my open items of every project I can view, project by project, and none of a project I left', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const a = await createProject(team, { name: 'Alpha project', key: 'MA' })
  const b = await createProject(team, { name: 'Beta project', key: 'MB' })
  await addProjectMember(team, a.id, EDITOR, 'editor')
  await addProjectMember(team, b.id, EDITOR, 'editor')
  await createItems(team, a.id, [{ title: 'Mine, ready', status: 'ready', assignee: EDITOR }, { title: 'Mine, done', status: 'done', assignee: EDITOR }, { title: 'Not mine', status: 'ready', assignee: team.owner.email }])
  await createItems(team, b.id, [{ title: 'Mine in Beta', status: 'in_progress', assignee: EDITOR }])

  const editor = team.people[EDITOR]!.page
  await open(editor, specsPaths.home(team.orgSlug), editor.locator('[data-my-work-link]'))
  await editor.locator('[data-my-work-link]').click()
  await expect(editor.locator('[data-my-work-page]')).toBeVisible()
  await expect(editor).toHaveURL(new RegExp(`${myWorkPath(team)}$`))
  await expect(rows(editor)).toHaveCount(2)
  expect(await rows(editor).evaluateAll((els) => els.map((e) => e.getAttribute('data-work-item-row')))).toEqual(['MA-1', 'MB-1'])
  await expect(editor.locator('[data-project-row]')).toHaveCount(2)
  await expect(editor.locator('[data-project-row="MA"]')).toContainText('Alpha project')
  // The default layout fills the grid, including on wide screens with only six columns.
  const viewport = editor.viewportSize()!
  await editor.setViewportSize({ width: 1536, height: viewport.height })
  const titleHeader = editor.locator('[data-column="title"]')
  const titleCell = rows(editor).first().locator('[data-cell="title"]')
  // The columns are laid out again a moment after the window changed: measured once the last one ends at the grid's edge.
  await expect.poll(() => editor.locator('[data-column]').last().evaluate(el =>
    Math.abs(el.parentElement!.getBoundingClientRect().right - el.getBoundingClientRect().right),
  )).toBeLessThan(1)
  expect(await titleHeader.evaluate(el => el.clientWidth)).toBeGreaterThan(320)
  await expect.poll(async () => (await titleHeader.evaluate(el => el.clientWidth)) - (await titleCell.evaluate(el => el.clientWidth))).toBe(0)
  await editor.setViewportSize(viewport)
  await expectNoSeriousViolations(editor)
  await at360(editor, '"My work" at 360 px')

  // every item of mine, done ones too
  await editor.locator('[data-view-select]').press('ArrowDown')
  await expect(editor.getByRole('group', { name: en('specs.views.builtIn') })).toBeVisible()
  await editor.getByRole('menuitemradio', { name: en('specs.views.builtIns.allMine'), exact: true }).click()
  await expect(rows(editor)).toHaveCount(3)

  // removed from Beta: its items go
  await clientOf(team).call('specs.members.remove', { params: { orgId: team.orgId, projectId: b.id, userId: userIdOf(team, EDITOR) } })
  await open(editor, myWorkPath(team), rows(editor).first())
  await expect(rows(editor)).toHaveCount(1)
  await expect(row(editor, 'MA-1')).toBeVisible()
})

// ── M3: the board, the roadmap and keyboard use ──────────────────────────────────────────────────────────────────

/** Room for the board's seven columns and the roadmap's weeks side by side (the pages scroll inside their own frame). */
const WIDE = { width: 2400, height: 1000 }
const boardPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/items/board${query}`
const roadmapPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/items/roadmap${query}`
const card = (page: Page, key: string) => page.locator(`[data-board-card="${key}"]`)
/** The way to the work items: the place in the side menu. */
const ITEMS_LINK = 'nav[data-project-menu] [data-place="items"]'
const column = (page: Page, value: string) => page.locator(`[data-column-cards="${value}"]`)
const cardsIn = (page: Page, value: string) => column(page, value).locator('[data-board-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-board-card')))
const bar = (page: Page, key: string) => page.locator(`[data-roadmap-bar="${key}"]`)
const isMove = (key: string) => (r: { request(): { method(): string }; url(): string }) => r.request().method() === 'POST' && new RegExp(`/work-items/${key}/move$`).test(r.url())

/** The SPC-10 seed's plan: task 1 and 2 open, 2.1 done, 2.2 optional, 3 in progress. */
const PLAN = [
  '# Implementation Plan',
  '',
  '- [ ] 1. Set up the project structure',
  '  - _Requirements: 1.1_',
  '- [ ] 2. Implement the data models',
  '  - [x] 2.1 Create the User model',
  '  - [ ]* 2.2 Write unit tests for the User model',
  '- [-] 3. Wire the API',
  '',
].join('\n')

/** Approves each phase up to tasks as the owner, so the tasks' work items are made. */
async function approveThroughTasks(team: SpecsTeam, target: EditorSpec): Promise<void> {
  for (const phase of ['requirements', 'design', 'tasks'] as const) {
    const view = await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
    const status = view.phases.find((p) => p.phase === phase)
    expect(status?.revision, `${phase} has a revision to approve`).not.toBeNull()
    await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId: target.spec.id, phase }, body: { revision: status!.revision! } })
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function plusDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

/** A pointer drag as dnd-kit reads it: down on `from`, past the 5 px start, then over `to` (its top, middle or bottom). */
async function drag(page: Page, from: Locator, to: Locator, where: 'top' | 'middle' | 'bottom' = 'middle'): Promise<void> {
  await pickUp(page, from, to, where)
  await page.mouse.up()
}

/** A drag held over its target, not yet dropped. */
async function pickUp(page: Page, from: Locator, to: Locator, where: 'top' | 'middle' | 'bottom' = 'middle'): Promise<void> {
  await from.scrollIntoViewIfNeeded()
  const a = (await from.boundingBox())!
  const x0 = a.x + a.width / 2
  const y0 = a.y + a.height / 2
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  await page.mouse.move(x0 + 8, y0 + 8, { steps: 4 })
  const b = (await to.boundingBox())!
  const y = where === 'top' ? b.y + Math.min(8, b.height / 4) : where === 'bottom' ? b.y + b.height - Math.min(8, b.height / 4) : b.y + b.height / 2
  await page.mouse.move(b.x + b.width / 2, y, { steps: 12 })
}

/** A drag of a roadmap bar (or one of its edges) by `dx` pixels along the time line. */
async function dragBy(page: Page, from: Locator, dx: number, dy = 0): Promise<void> {
  const a = (await from.boundingBox())!
  const x0 = a.x + a.width / 2
  const y0 = a.y + a.height / 2
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  await page.mouse.move(x0 + dx, y0 + dy, { steps: 12 })
  await page.mouse.up()
}

function p95(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!
}

test('AC5, AC6, AC7, AC9 on the board: Ready to In review for everyone within 2 s and [-] on its task line; Blocked asks why; a reorder stays; Move to… by keyboard', async ({ browser, page, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'BD')
  const tasks = target.documents.tasks!
  await seedDocument(team, tasks, PLAN)
  await approveThroughTasks(team, target)
  await expect.poll(async () => (await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: { limit: 100 } })).items.length, { timeout: 30_000, message: 'five items' }).toBe(5)
  await untilStored(team, tasks, (md) => (md.match(/_Item: BD-\d+_/g) ?? []).length === 5, 'five _Item: lines')
  // BD-1 (task 1) in Ready; three cards of our own to reorder
  const one = await itemOf(team, 'BD-1')
  if (one.status !== 'ready') await clientOf(team).call('specs.workItems.update', { params: { orgId: team.orgId, key: 'BD-1' }, body: { status: 'ready', version: one.version } })
  await createItems(team, target.project.id, [{ title: 'Order one', status: 'backlog' }, { title: 'Order two', status: 'backlog' }, { title: 'Order three', status: 'backlog' }])

  await page.setViewportSize(WIDE)
  const editor = team.people[EDITOR]!.page
  await editor.setViewportSize(WIDE)
  await open(page, boardPath(team, 'BD'), card(page, 'BD-1'))
  await open(editor, boardPath(team, 'BD'), card(editor, 'BD-1'))
  await expect(card(page, 'BD-1')).toBeVisible()
  await expect(page.locator('[data-board-column]')).toHaveCount(7)
  await expect(page.locator('[data-board-column="done"]')).toHaveAttribute('data-folded', '')
  await expect(page.locator('[data-board-column="canceled"]')).toHaveAttribute('data-folded', '')
  await expect(column(editor, 'ready').locator('[data-board-card="BD-1"]')).toBeVisible()
  await expectNoSeriousViolations(page)

  // every open column takes a card as far down as the longest one goes, also under the last card of a short one
  const heights = await page.locator('[data-column-cards]').evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height)))
  expect(heights.length).toBeGreaterThan(2)
  expect(new Set(heights).size).toBe(1)

  // AC5: drag Ready → In review; the editor's board shows it within 2 s; one history event; [-] on task 1's line
  const moved = page.waitForResponse((r) => isMove('BD-1')(r) && r.ok())
  await drag(page, card(page, 'BD-1'), column(page, 'in_review'))
  await moved
  await expect(column(page, 'in_review').locator('[data-board-card="BD-1"]')).toBeVisible()
  await expect(column(editor, 'in_review').locator('[data-board-card="BD-1"]')).toBeVisible({ timeout: 2_000 })
  expect((await itemOf(team, 'BD-1')).status).toBe('in_review')
  const history = await clientOf(team).call('specs.workItems.events', { params: { orgId: team.orgId, key: 'BD-1' }, query: { limit: 100 } })
  expect(history.items.filter((e) => e.field === 'status' && e.new === 'in_review')).toHaveLength(1)
  await untilStored(team, tasks, (md) => md.includes('- [-] 1. Set up the project structure'), 'task 1 shows [-]')

  // AC6: Blocked asks why (refused empty), then shows the reason on the card
  await drag(page, card(page, 'BD-2'), column(page, 'blocked'))
  const block = page.locator('[data-settings-dialog="block-item"]')
  await expect(block).toBeVisible()
  await expect(block.locator('[data-block-submit]')).toBeDisabled()
  await expectNoSeriousViolations(page)
  await block.locator('[data-block-reason]').fill('Waiting for the schema review')
  await block.locator('[data-block-submit]').click()
  await expect(card(page, 'BD-2').locator('[data-card-blocked-reason]')).toContainText('Waiting for the schema review')
  await expect.poll(async () => (await itemOf(team, 'BD-2')).blockedReason).toBe('Waiting for the schema review')

  // AC7: BD-8 dropped on the top half of BD-7 goes between BD-6 and BD-7, and stays there after a reload
  const ours = async () => (await cardsIn(page, 'backlog')).filter((k) => ['BD-6', 'BD-7', 'BD-8'].includes(k!))
  expect(await ours()).toEqual(['BD-6', 'BD-7', 'BD-8'])
  const reordered = page.waitForResponse((r) => isMove('BD-8')(r) && r.ok())
  // the column's first reorder: none of its cards had a place yet, so the server gives every card a key; the board
  // reads the column again with them (it used to read BD-8 alone and put it first, before cards without a key)
  const reread = page.waitForResponse((r) => r.request().method() === 'GET' && /\/spec-projects\/[^/]+\/work-items\?/.test(r.url()) && new URL(r.url()).searchParams.getAll('id').length > 1)
  await drag(page, card(page, 'BD-8'), card(page, 'BD-7'), 'top')
  await reordered
  expect(await ours()).toEqual(['BD-6', 'BD-8', 'BD-7'])
  await reread
  await expect.poll(ours).toEqual(['BD-6', 'BD-8', 'BD-7'])
  await reopen(page, card(page, 'BD-8'))
  expect(await ours()).toEqual(['BD-6', 'BD-8', 'BD-7'])
  // the board reads the reason too: it stays on the card after a reload
  await expect(card(page, 'BD-2').locator('[data-card-blocked-reason]')).toContainText('Waiting for the schema review')

  // AC9: Move to… with the keyboard alone: In progress, after nothing (the top)
  await card(page, 'BD-6').locator('[data-move-to]').focus()
  await page.keyboard.press('Enter')
  const dialog = page.locator('[data-settings-dialog="move-item"]')
  await expect(dialog).toBeVisible()
  await expectNoSeriousViolations(page)
  await dialog.locator('[data-move-column]').focus()
  await dialog.locator('[data-move-column]').selectOption('in_progress')
  await dialog.locator('[data-move-place]').focus()
  await dialog.locator('[data-move-place]').selectOption('top')
  await dialog.locator('[data-move-submit]').focus()
  const keyed = page.waitForResponse((r) => isMove('BD-6')(r) && r.ok())
  await page.keyboard.press('Enter')
  await keyed
  expect((await itemOf(team, 'BD-6')).status).toBe('in_progress')
  expect((await cardsIn(page, 'in_progress'))[0]).toBe('BD-6')
  // the focus follows the card to its new column
  await expect(page.locator('[data-move-to="BD-6"]')).toBeFocused()
  await at360(page, 'the board at 360 px')
})

test('AC13, AC14 on the board: a 503 puts the card back with Try again; two people drag one card at once and both boards agree', async ({ browser, page, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Board failures', key: 'BF' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await createItems(team, project.id, [{ title: 'First', status: 'ready' }, { title: 'Second', status: 'ready' }, { title: 'Third', status: 'ready' }])
  await page.setViewportSize(WIDE)
  const editor = team.people[EDITOR]!.page
  await editor.setViewportSize(WIDE)
  await open(page, boardPath(team, 'BF'), card(page, 'BF-3'))
  await open(editor, boardPath(team, 'BF'), card(editor, 'BF-3'))
  await expect(card(page, 'BF-3')).toBeVisible()
  await expect(card(editor, 'BF-3')).toBeVisible()

  // the API answers 503 for move: the card goes back to Ready, second place; Try again moves it once the API answers
  consoleGuard.allow(/status of 503/)
  const down = /\/api\/v1\/orgs\/[^/]+\/work-items\/BF-2\/move$/
  await page.route(down, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'test hook', requestId: 'e2e' } }) }))
  await drag(page, card(page, 'BF-2'), column(page, 'in_progress'))
  await expect(page.locator('[data-views-failure="notSaved"]')).toContainText(en('specs.views.errors.notSaved'))
  expect(await cardsIn(page, 'ready')).toEqual(['BF-1', 'BF-2', 'BF-3'])
  expect(await cardsIn(page, 'in_progress')).toEqual([])
  expect((await itemOf(team, 'BF-2')).status).toBe('ready')
  await expectNoSeriousViolations(page)
  await page.unroute(down)
  await page.locator('[data-views-retry]').click()
  await expect(column(page, 'in_progress').locator('[data-board-card="BF-2"]')).toBeVisible()
  await expect.poll(async () => (await itemOf(team, 'BF-2')).status).toBe('in_progress')
  await expect(page.locator('[data-views-failure]')).toHaveCount(0)
  // whoever pressed it goes on at the card, in its new column
  await expect(column(page, 'in_progress').locator('[data-move-to="BF-2"]')).toBeFocused()

  // AC14: both drag BF-3 at the same moment, to In review and to Done: one move is stored. Done is opened on both
  // boards first, since either move may win and the card is then looked for in its column on both
  for (const p of [page, editor]) {
    await p.locator('[data-column-toggle="done"]').click()
    await expect(column(p, 'done')).toBeVisible()
  }
  // the editor's board has BF-2's move (its live update) first: a card's place is read just before the pointer goes
  // down, and BF-2 leaving Ready then moves BF-3 up from under it (Firefox and WebKit in CI: the editor's drag never
  // started, and no move was sent)
  await expect(column(editor, 'in_progress').locator('[data-board-card="BF-2"]')).toBeVisible()
  await expect(column(editor, 'ready').locator('[data-board-card="BF-3"]')).toBeVisible()
  consoleGuard.allow(/status of 409/)
  team.people[EDITOR]!.consoleGuard.allow(/status of 409/)
  const answers = Promise.all([page.waitForResponse(isMove('BF-3'), { timeout: 15_000 }), editor.waitForResponse(isMove('BF-3'), { timeout: 15_000 })])
  // both hold the card over their column, then let go at the same moment; a drop that comes after the other's move
  // reached its board is refused all the same, as it is sent with the version seen at the pickup (the step below)
  await Promise.all([pickUp(page, card(page, 'BF-3'), column(page, 'in_review')), pickUp(editor, card(editor, 'BF-3'), column(editor, 'done'))])
  await Promise.all([page.mouse.up(), editor.mouse.up()])
  const statuses = (await answers).map((r) => r.status()).sort()
  expect(statuses).toEqual([200, 409])
  const stored = (await itemOf(team, 'BF-3')).status!
  expect(['in_review', 'done']).toContain(stored)
  const events = await clientOf(team).call('specs.workItems.events', { params: { orgId: team.orgId, key: 'BF-3' }, query: { limit: 100 } })
  expect(events.items.filter((e) => e.field === 'status')).toHaveLength(1)
  console.log(`[specs-views] AC14: the move to ${stored} was stored`)
  const loser = stored === 'in_review' ? editor : page
  await expect(loser.locator('[data-views-failure="conflict"]')).toContainText('BF-3')
  for (const p of [page, editor]) await expect(column(p, stored).locator('[data-board-card="BF-3"]')).toBeVisible({ timeout: 2_000 })

  // AC14 one after the other: the editor holds BF-1 over Done while the owner's move of it to In review reaches the
  // editor's board. The drop is sent with the version seen at the pickup and refused, and BF-1 stays where the owner
  // put it, with the message (before, it was sent with the version the live update brought, and overwrote the move)
  await expect(column(editor, 'ready').locator('[data-board-card="BF-1"]')).toBeVisible()
  await pickUp(editor, card(editor, 'BF-1'), column(editor, 'done'))
  const held = await itemOf(team, 'BF-1')
  await clientOf(team).call('specs.workItems.move', { params: { orgId: team.orgId, key: 'BF-1' }, body: { version: held.version, status: 'in_review' } })
  await expect(column(editor, 'in_review').locator('[data-board-card="BF-1"]')).toBeVisible()
  const refused = editor.waitForResponse(isMove('BF-1'), { timeout: 15_000 })
  await editor.mouse.up()
  expect((await refused).status()).toBe(409)
  await expect(editor.locator('[data-views-failure="conflict"]')).toContainText('BF-1')
  for (const p of [page, editor]) await expect(column(p, 'in_review').locator('[data-board-card="BF-1"]')).toBeVisible()
  expect((await itemOf(team, 'BF-1')).status).toBe('in_review')
  const heldEvents = await clientOf(team).call('specs.workItems.events', { params: { orgId: team.orgId, key: 'BF-1' }, query: { limit: 100 } })
  expect(heldEvents.items.filter((e) => e.field === 'status')).toHaveLength(1)
})

test('board drag timing: 20 drags from the drop to the move answer, p95 under 300 ms', async ({ page, specsTeam, browser }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Board timing', key: 'BT' })
  await createItems(team, project.id, [{ title: 'Moves back and forth', status: 'ready' }, { title: 'Stays', status: 'ready' }])
  await page.setViewportSize(WIDE)
  await open(page, boardPath(team, 'BT'), card(page, 'BT-1'))
  await expect(card(page, 'BT-1')).toBeVisible()
  // with the machine to themselves: in CI the other worker's test shares the runner's cores (support/alone.ts)
  const timed = await alone(async () => {
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      const to = i % 2 === 0 ? 'in_progress' : 'ready'
      const a = (await card(page, 'BT-1').boundingBox())!
      const b = (await column(page, to).boundingBox())!
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
      await page.mouse.down()
      await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 4 })
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 })
      const answer = page.waitForResponse((r) => isMove('BT-1')(r))
      const dropped = performance.now()
      await page.mouse.up()
      const r = await answer
      times.push(performance.now() - dropped)
      expect(r.ok()).toBe(true)
      await expect(column(page, to).locator('[data-board-card="BT-1"]')).toBeVisible()
      await expect(card(page, 'BT-1')).not.toHaveAttribute('aria-busy', 'true')
    }
    return times
  })
  const times = timed.value
  const sorted = times.slice().sort((x, y) => x - y)
  const result = { drags: times.length, median: Math.round(sorted[Math.floor(sorted.length / 2)]!), p95: Math.round(p95(times)), max: Math.round(sorted[sorted.length - 1]!), machine: `${cpus().length} × ${cpus()[0]?.model ?? 'unknown'}`, waitedMs: timed.waitedMs, busy: timed.busy }
  console.log(`[timing] board drag to move answer: ${JSON.stringify(result)}`)
  expect(result.p95).toBeLessThan(300)
})

test('AC8, AC9 on the roadmap: a bar dragged 3 days, a late line in red, an unscheduled item dropped on the chart, Alt+arrows, phases and a 503', async ({ browser, browserName, page, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Roadmap', key: 'RM' })
  const t = today()
  const client = clientOf(team)
  const phase = await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Sprint 1', startDate: plusDays(t, -7), targetDate: plusDays(t, 14) } })
  const make = async (title: string, more: Record<string, unknown>) => client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, status: 'ready', ...more } })
  await make('Build the API', { startDate: t, dueDate: plusDays(t, 4), phaseId: phase.id })
  await make('Starts too early', { startDate: plusDays(t, 2), dueDate: plusDays(t, 6), phaseId: phase.id })
  await make('Starts after', { startDate: plusDays(t, 10), dueDate: plusDays(t, 12), phaseId: phase.id })
  await make('Not planned yet', {})
  for (const key of ['RM-2', 'RM-3']) await client.call('specs.workItems.addDependency', { params: { orgId: team.orgId, key }, body: { waitsFor: 'RM-1' } })

  await page.setViewportSize(WIDE)
  await open(page, roadmapPath(team, 'RM', '?zoom=week'), bar(page, 'RM-1'))
  await expect(bar(page, 'RM-1')).toBeVisible()
  await expect(page.locator(`[data-roadmap-lane="${phase.id}"] [data-phase-dates]`)).toBeVisible()
  await expect(page.locator('[data-phase-band]').first()).toBeAttached()
  await expect(page.locator(`[data-roadmap-today-line="${t}"]`)).toBeAttached()
  // RM-2 starts before RM-1 is due: red and dashed; RM-3 starts after: not
  const late = page.locator('[data-dependency="RM-1>RM-2"]')
  await expect(late).toHaveAttribute('data-late', 'true')
  await expect(late).toHaveAttribute('stroke-dasharray', '4 3')
  const red = await late.evaluate((el) => getComputedStyle(el).stroke)
  const plain = await page.locator('[data-dependency="RM-1>RM-3"]').evaluate((el) => getComputedStyle(el).stroke)
  await expect(page.locator('[data-dependency="RM-1>RM-3"]')).toHaveAttribute('data-late', 'false')
  expect(red).not.toBe(plain)
  await expect(page.locator('[data-unscheduled="RM-4"]')).toBeVisible()
  await expectNoSeriousViolations(page)

  // AC8: RM-1 dragged by 3 days at week zoom (40 px a day): both dates move by 3
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && /\/work-items\/RM-1$/.test(r.url()) && r.ok())
  await dragBy(page, bar(page, 'RM-1'), 3 * 40)
  await saved
  const one = await itemOf(team, 'RM-1')
  expect([one.startDate, one.dueDate]).toEqual([plusDays(t, 3), plusDays(t, 7)])
  await expect(bar(page, 'RM-1')).toHaveAttribute('data-start', plusDays(t, 3))

  // an unscheduled item dragged onto the chart gets dates (and the phase of the lane it was dropped in)
  const lane = (await page.locator(`[data-roadmap-lane="${phase.id}"]`).boundingBox())!
  const from = (await page.locator('[data-unscheduled="RM-4"]').boundingBox())!
  const scheduled = page.waitForResponse((r) => r.request().method() === 'PATCH' && /\/work-items\/RM-4$/.test(r.url()) && r.ok())
  await page.mouse.move(from.x + 20, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(lane.x + 600, lane.y + lane.height - 10, { steps: 15 })
  await page.mouse.up()
  await scheduled
  const four = await itemOf(team, 'RM-4')
  expect(four.startDate).not.toBeNull()
  expect(four.dueDate).not.toBeNull()
  expect(four.phaseId).toBe(phase.id)
  await expect(bar(page, 'RM-4')).toBeVisible()
  await expect(page.locator('[data-unscheduled="RM-4"]')).toHaveCount(0)

  // Alt+Right twice and Shift+Alt+Left: one change each burst, by days and by a week
  await bar(page, 'RM-3').focus()
  await page.keyboard.press('Alt+ArrowRight')
  await page.keyboard.press('Alt+ArrowRight')
  await expect.poll(async () => (await itemOf(team, 'RM-3')).startDate, { timeout: 5_000 }).toBe(plusDays(t, 12))
  await page.keyboard.press('Shift+Alt+ArrowLeft')
  await expect.poll(async () => (await itemOf(team, 'RM-3')).startDate, { timeout: 5_000 }).toBe(plusDays(t, 5))
  expect((await itemOf(team, 'RM-3')).dueDate).toBe(plusDays(t, 7))
  // and its dates typed: Enter opens them
  await bar(page, 'RM-3').focus()
  await page.keyboard.press('Enter')
  // in the item, beside the roadmap
  const sheet = page.locator('[data-side-sheet="item:RM-3"]')
  await expect(itemRow(sheet, 'dueDate')).toBeVisible()
  await expectNoSeriousViolations(page)
  await setItemField(sheet, 'dueDate', plusDays(t, 9))
  await expect.poll(async () => (await itemOf(team, 'RM-3')).dueDate).toBe(plusDays(t, 9))
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect.poll(async () => (await itemOf(team, 'RM-3')).dueDate).toBe(plusDays(t, 9))

  // a 503 on a bar's change puts it back with Try again
  consoleGuard.allow(/status of 503/)
  const down = /\/api\/v1\/orgs\/[^/]+\/work-items\/RM-2$/
  await page.route(down, (route) =>
    route.request().method() === 'PATCH' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'test hook', requestId: 'e2e' } }) }) : route.continue(),
  )
  await dragBy(page, bar(page, 'RM-2'), 2 * 40)
  await expect(page.locator('[data-views-failure="notSaved"]')).toContainText(en('specs.views.errors.notSaved'))
  await expect(bar(page, 'RM-2')).toHaveAttribute('data-start', plusDays(t, 2))
  await page.unroute(down)
  await page.locator('[data-views-retry]').click()
  await expect.poll(async () => (await itemOf(team, 'RM-2')).startDate).toBe(plusDays(t, 4))
  await expect(bar(page, 'RM-2')).toBeFocused()

  // the phases dialog: a new phase with its dates gets its lane and band
  await (await aboveList(page, '[data-manage-phases]')).click()
  const phases = page.locator('[data-settings-dialog="phases"]')
  await expect(phases.locator('[data-phase-row]')).toHaveCount(1)
  await expectNoSeriousViolations(page)
  await phases.locator('[data-new-phase-name]').fill('Sprint 2')
  await phases.locator('[data-new-phase-start]').fill(plusDays(t, 15))
  await phases.locator('[data-new-phase-target]').fill(plusDays(t, 28))
  await phases.locator('[data-new-phase-add]').click()
  await expect(phases.locator('[data-phase-row]')).toHaveCount(2)
  // a day typed on the keyboard is saved whole, when the field is left, and not after its first digits
  const start = phases.locator('[data-phase-start]').last()
  await start.focus()
  const typed = plusDays(t, 16)
  // Playwright's WebKit on Linux takes no digits in a field for a day: there the field gets the day at once
  if (browserName === 'webkit' && process.platform === 'linux') await start.fill(typed)
  else await page.keyboard.type(`${typed.slice(5, 7)}${typed.slice(8)}${typed.slice(0, 4)}`)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await client.call('specs.phases.list', { params: { orgId: team.orgId, projectId: project.id } })).items.map((p) => p.startDate)).toContain(typed)
  await expect(start).toHaveValue(typed)
  // a name of another phase, in capitals: said in words
  const name = phases.locator('[data-phase-name]').last()
  consoleGuard.allow(/status of 409/)
  await name.fill('SPRINT 1')
  await name.press('Enter')
  await expect(phases).toContainText('The project has a phase with this name already.')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-roadmap-lane]')).toHaveCount(3)
  await at360(page, 'the roadmap at 360 px')
})

test('the table with the keyboard: the arrows move one Tab stop, Enter edits a cell and Escape comes back', async ({ browser, page, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Keys', key: 'KY' })
  await createItems(team, project.id, [{ title: 'First', status: 'ready', priority: 'low' }, { title: 'Second', status: 'ready', priority: 'low' }])
  await open(page, itemsPath(team, 'KY'), rows(page).first())
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('[data-grid-cell][tabindex="0"]')).toHaveCount(1)
  await page.locator('[data-grid-cell][tabindex="0"]').focus()
  // from the first cell: right to the key, title, status, priority; down to the second row
  const start = await page.evaluate(() => document.activeElement?.getAttribute('data-grid-cell'))
  expect(start).toBe('0:0')
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key)
  await page.keyboard.press('ArrowDown')
  const at = await page.evaluate(() => ({ cell: document.activeElement?.getAttribute('data-cell'), row: document.activeElement?.closest('[data-work-item-row]')?.getAttribute('data-work-item-row') }))
  expect(at.row).toBe('KY-2')
  // Enter reaches the cell's select; a pick saves; Enter comes back to the cell
  const field = at.cell!
  await page.keyboard.press('Enter')
  await expect(row(page, 'KY-2').locator(`[data-cell-edit="${field}"]`)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(row(page, 'KY-2').locator(`[data-cell="${field}"]`)).toBeFocused()
  // Escape in an open picker cancels the pick before the grid takes focus back.
  if (await page.evaluate(() => CSS.supports('appearance: base-select') && CSS.supports('selector(select:open)') && !matchMedia('(forced-colors: active)').matches)) {
    const priority = cell(page, 'KY-2', 'priority')
    const value = await priority.inputValue()
    await expect(priority).toHaveCSS('appearance', 'base-select')
    // a cell is one line high: a long name (a status of the project's own, a person) is cut there, not wrapped over the rows
    await expect(priority).toHaveCSS('-webkit-line-clamp', '1')
    await priority.click()
    await expect.poll(() => priority.evaluate(el => el.matches(':open'))).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => priority.evaluate(el => el.matches(':open'))).toBe(false)
    await expect(priority).toHaveValue(value)
    await row(page, 'KY-2').locator(`[data-cell="${field}"]`).focus()
  }
  // Home, End and the Tab key leaves the grid in one press
  await page.keyboard.press('Home')
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-grid-cell'))).toBe('1:0')
  await page.keyboard.press('End')
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-cell'))).toBe('updated')
  // Tab leaves the grid in one press, to the next stop after the table. The table is the page's last stop, so the
  // test puts a button after it: past the last stop Firefox gives the focus to its own window and keeps the cell as
  // the page's active element, where Chromium and WebKit go back to the body
  await page.locator('[data-table-region]').evaluate((region) => {
    const after = document.createElement('button')
    after.type = 'button'
    after.textContent = 'After the table'
    after.setAttribute('data-after-table', '')
    region.after(after)
  })
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-after-table]')).toBeFocused()
  await page.locator('[data-after-table]').evaluate((button) => button.remove())
  await expectNoSeriousViolations(page)
})

test('with DeepSeek: an agent reads the board and starts its most urgent Ready item; the owner\'s board shows it within 2 s', async ({ browser, page, specsTeam }) => {
  // a real model: skipped without the key, which is read from the environment and never printed
  test.skip(!DEEPSEEK_KEY, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Agent board', key: 'AG' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await createItems(team, project.id, [
    { title: 'Write the release notes', status: 'backlog', priority: 'urgent' },
    { title: 'Add search to the settings page', status: 'ready', priority: 'medium' },
    { title: 'Refactor the session store', status: 'in_progress', priority: 'high' },
    { title: 'Document the export format', status: 'in_progress', priority: 'low' },
    { title: 'Fix the sign-in outage on Safari', status: 'ready', priority: 'urgent' },
    { title: 'Speed up the audit log page', status: 'ready', priority: 'high' },
  ])
  await page.setViewportSize(WIDE)
  await open(page, boardPath(team, 'AG'), card(page, 'AG-5'))
  await expect(card(page, 'AG-5')).toBeVisible()
  expect(await cardsIn(page, 'in_progress')).toEqual(['AG-3', 'AG-4'])

  // what the agent is handed: the Ready and In progress columns from top to bottom, read as the Editor it works for
  const editor = clientOf(team, team.people[EDITOR]!)
  const columns: Record<string, Array<{ key: string; title: string; priority: string }>> = {}
  for (const status of ['ready', 'in_progress'] as const) {
    const res = await editor.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: { status: [status], sort: ['order'], fields: ['title', 'priority'], limit: 100 } })
    columns[status] = res.items.map((i: WorkItemListItem) => ({ key: i.key, title: i.title ?? '', priority: i.priority ?? 'none' }))
  }
  const tools = [
    {
      type: 'function',
      function: {
        name: 'move_work_item',
        description: 'Move a card on the board: give it a new status (its column) and, optionally, the key of the card it goes before in that column.',
        parameters: {
          type: 'object',
          properties: {
            key: { type: 'string', description: 'The work item key, such as AG-1' },
            status: { type: 'string', enum: ['in_progress', 'in_review', 'blocked'] },
            before: { type: 'string', description: 'The key of the card it goes before; leave out to keep its place' },
          },
          required: ['key', 'status'],
        },
      },
    },
  ]
  type Message = { role: string; content: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string }
  const messages: Message[] = [
    {
      role: 'system',
      content: [
        'You are a coding agent working for an Editor on a board of work items. You change the board only with move_work_item.',
        'Your task: choose the single Ready item with the highest priority (urgent is highest, then high, medium, low, none) and start it: move it to in_progress, placed before the card that is first in the In progress column now.',
        'Move exactly one card. When you have moved it, answer with one sentence naming the key, and no tool call.',
      ].join('\n'),
    },
    { role: 'user', content: `The board now (the Ready and In progress columns from top to bottom):\n\n${JSON.stringify(columns, null, 1)}` },
  ]
  const calls: Array<{ key: string; status: string; before: string | null; shownAfterMs?: number; error?: string }> = []
  const started = performance.now()
  for (let turn = 0; turn < 5; turn++) {
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${DEEPSEEK_KEY}` },
      body: JSON.stringify({ model: 'deepseek-chat', messages, tools, tool_choice: 'auto', temperature: 0 }),
      signal: AbortSignal.timeout(90_000),
    })
    expect(res.status, 'DeepSeek answers').toBe(200)
    const message = ((await res.json()) as { choices: Array<{ message: Message }> }).choices[0]!.message
    messages.push({ role: 'assistant', content: message.content ?? '', ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) })
    if (!message.tool_calls?.length) break
    for (const call of message.tool_calls) {
      const args = JSON.parse(call.function.arguments) as { key: string; status: 'in_progress' | 'in_review' | 'blocked'; before?: string }
      const done: (typeof calls)[number] = { key: args.key, status: args.status, before: args.before ?? null }
      let result: string
      try {
        const version = (await editor.call('specs.workItems.get', { params: { orgId: team.orgId, key: args.key }, query: {} })).version
        const moved = await editor.call('specs.workItems.move', { params: { orgId: team.orgId, key: args.key }, body: { version, status: args.status, ...(args.before ? { before: args.before } : {}) } })
        // from the move's answer to the card in its place on the owner's board, which reads it from the live stream
        const answered = performance.now()
        await expect.poll(() => cardsIn(page, args.status), { timeout: 2_000, intervals: [50] }).toEqual(expect.arrayContaining([args.key]))
        done.shownAfterMs = Math.round(performance.now() - answered)
        result = JSON.stringify({ ok: true, status: moved.status })
      } catch (err) {
        done.error = err instanceof Error ? err.message.slice(0, 200) : String(err)
        result = JSON.stringify({ ok: false, error: done.error })
      }
      calls.push(done)
      messages.push({ role: 'tool', tool_call_id: call.id, content: result })
    }
  }
  // evidence: what the model did (never the key)
  console.log(`[spc11-deepseek] deepseek-chat, ${((performance.now() - started) / 1000).toFixed(1)} s, moves: ${JSON.stringify(calls)}`)
  expect(calls.map((c) => [c.key, c.status, c.before])).toEqual([['AG-5', 'in_progress', 'AG-3']])
  expect(calls[0]!.error).toBeUndefined()
  expect(calls[0]!.shownAfterMs).toBeLessThanOrEqual(2_000)
  // the owner's board: first in In progress, gone from Ready, with the counts moved
  expect(await cardsIn(page, 'in_progress')).toEqual(['AG-5', 'AG-3', 'AG-4'])
  expect(await cardsIn(page, 'ready')).toEqual(['AG-2', 'AG-6'])
  await expect(page.locator('[data-board-column="in_progress"] [data-column-count]').first()).toHaveAttribute('data-column-count', '3')
})

/** The date (`YYYY-MM-DD`) now in `timeZone`. */
function dateIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

/** The keys of the rows shown, in order. */
async function shownKeys(page: Page): Promise<string[]> {
  return rows(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-work-item-row') ?? ''))
}

// Found in #1122: the chart is read as soon as it is there, before its lanes are; the bars of the lanes that came later were
// not drawn until somebody scrolled the chart
test('the search follows what is typed, keeps the letters typed meanwhile, and its clear button brings every item back', async ({ browser, page, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Search as you type', key: 'SAT' })
  for (const title of ['Refund a ticket', 'Refund a late train', 'Print a timetable']) await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title } })
  const rows = page.locator('[data-work-item-row]')
  await open(page, `${specsPaths.project(team.orgSlug, 'SAT')}/items`, rows.nth(2))
  const search = page.locator('[data-filter="q"]')
  await search.pressSequentially('refund ')
  await expect(rows).toHaveCount(2)
  await expect(page).toHaveURL(/q=refund/)
  // the space at the end stays, so the next word is a word of its own
  await search.pressSequentially('late')
  await expect(rows).toHaveCount(1)
  await expect(search).toHaveValue('refund late')
  await expect(search).toBeFocused()
  await search.fill('')
  await expect(rows).toHaveCount(3)
})

test('Roadmap: the bars of the lowest lane are there without a scroll', async ({ browser, page, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Roadmap lanes', key: 'RL' })
  const client = clientOf(team)
  for (const name of ['Plan', 'Build', 'Try', 'Launch', 'Look back']) await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name } })
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'In no phase', status: 'ready', startDate: today(), dueDate: plusDays(today(), 4) } })
  await page.setViewportSize(WIDE)
  await open(page, roadmapPath(team, 'RL'), page.locator('[data-roadmap-lane]').nth(5))
  await expect(bar(page, 'RL-1')).toBeVisible()
  await expect(bar(page, 'RL-1')).toBeInViewport()
})

test('Roadmap filters stay above the timeline and inside the page beside the Agent drawer', async ({ browser, page, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Roadmap filters', key: 'RF' })
  await page.setViewportSize({ width: 1600, height: 900 })
  await open(page, roadmapPath(team, project.key), page.locator('[data-roadmap-region]'))
  await openFilters(page)

  const phase = page.locator('[data-filter="phase"]')
  await phase.locator('summary').click()
  const noPhase = phase.locator('[data-filter-value="none"]')
  await noPhase.check()
  await expect(page).toHaveURL(/[?&]phase=none/)
  await page.keyboard.press('Escape')
  await expect(phase.locator('summary')).toBeFocused()

  await page.locator('[data-agent-drawer-toggle]').click()
  await expect(page.locator('[data-agent-drawer]')).toBeVisible()
  const linkedTo = page.locator('[data-filter="linkedTo"]')
  await linkedTo.locator('summary').click()
  await expect.poll(() => linkedTo.locator('[data-filter-menu]').evaluate((menu) => {
    const bar = menu.closest('[data-views-filters]')!.getBoundingClientRect()
    const box = menu.getBoundingClientRect()
    return box.left >= bar.left && box.right <= bar.right
  })).toBe(true)
  const search = linkedTo.locator('[data-context-search]')
  await search.fill('example')
  await expect(search).toHaveValue('example')
})

test('WI-5: a saved view "Current phase" shows the next phase\'s items once the date passes, unedited; previous, next, past and upcoming', async ({ browser, page, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Phases', key: 'PH' })
  const client = clientOf(team)
  const t = today()
  // wide enough that "today" is inside Sprint 1 in any time zone of the browser
  const phase = async (name: string, startDate?: string, targetDate?: string) =>
    client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name, ...(startDate ? { startDate } : {}), ...(targetDate ? { targetDate } : {}) } })
  const s1 = await phase('Sprint 1', plusDays(t, -10), plusDays(t, 3))
  const s2 = await phase('Sprint 2', plusDays(t, 4), plusDays(t, 14))
  const s3 = await phase('Sprint 3', plusDays(t, 15), plusDays(t, 30))
  const someday = await phase('Someday')
  for (const [title, phaseId] of [['Sprint one work', s1.id], ['Sprint two work', s2.id], ['Sprint three work', s3.id], ['Someday work', someday.id], ['Not in a phase', null]] as const) {
    await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, status: 'ready', ...(phaseId ? { phaseId } : {}) } })
  }

  await open(page, itemsPath(team, 'PH', '?sort=key'), rows(page).first())
  await expect(rows(page)).toHaveCount(5)
  // the menu lists the relative phases first, then No phase and the project's phases
  await openFilters(page)
  await page.locator('[data-filter="phase"] summary').click()
  const values = await page.locator('[data-filter="phase"] [data-filter-value]').evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-value')))
  expect(values).toEqual(['current', 'previous', 'next', 'past', 'upcoming', 'none', s1.id, s2.id, s3.id, someday.id])
  await expect(page.locator('[data-filter="phase"] fieldset')).toContainText(en('specs.views.filters.phaseCurrent'))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')

  // "Current phase": the list request carries the browser's time zone
  const listed = page.waitForRequest((r) => /\/spec-projects\/[^/]+\/work-items\?/.test(r.url()) && new URL(r.url()).searchParams.get('phase') === 'current')
  await tick(page, 'phase', ['current'])
  const request = await listed
  expect(new URL(request.url()).searchParams.get('tz')).toBeTruthy()
  await expect(page).toHaveURL(/[?&]phase=current/)
  await expect(rows(page)).toHaveCount(1)
  expect(await shownKeys(page)).toEqual(['PH-1'])
  await expect(page.locator('[data-filter="phase"] summary')).toContainText(en('specs.views.filters.phaseCurrent'))

  // saved, shared, as "This sprint"
  await (await aboveList(page, '[data-view-save-as]')).click()
  await page.locator('[data-view-name]').fill('This sprint')
  await page.locator('[data-view-shared]').check()
  await page.locator('[data-view-save-submit]').click()
  await expect(page).toHaveURL(/[?&]view=[0-9a-f-]{36}/)
  const viewId = new URL(page.url()).searchParams.get('view')!
  const stored = (await client.call('specs.views.list', { params: { orgId: team.orgId, projectId: project.id } })).items.find((v: { id: string }) => v.id === viewId)!
  expect(stored.query.phase).toEqual(['current'])

  // the calendar moves on: Sprint 1 ended three days ago and Sprint 2 started two days ago (the view is not touched)
  await client.call('specs.phases.update', { params: { orgId: team.orgId, phaseId: s1.id }, body: { startDate: plusDays(t, -20), targetDate: plusDays(t, -3) } })
  await client.call('specs.phases.update', { params: { orgId: team.orgId, phaseId: s2.id }, body: { startDate: plusDays(t, -2), targetDate: plusDays(t, 14) } })
  await open(page, itemsPath(team, 'PH', `?view=${viewId}`), rows(page).first())
  await expect(rows(page)).toHaveCount(1)
  expect(await shownKeys(page)).toEqual(['PH-2'])
  await expect(page.locator('[data-view-select]')).toContainText('This sprint')
  await expect(page.locator('[data-view-save]')).toHaveCount(0)
  const after = (await client.call('specs.views.list', { params: { orgId: team.orgId, projectId: project.id } })).items.find((v: { id: string }) => v.id === viewId)!
  expect(after.updatedAt).toBe(stored.updatedAt)

  // the other relative values, from a link
  const keysOf = async (phaseQuery: string) => {
    await open(page, itemsPath(team, 'PH', `?phase=${phaseQuery}&sort=key`), page.locator('[data-work-item-row], [data-work-items-empty], [data-nothing-found]').first())
    return shownKeys(page)
  }
  expect(await keysOf('previous')).toEqual(['PH-1'])
  expect(await keysOf('next')).toEqual(['PH-3'])
  expect(await keysOf('past,upcoming')).toEqual(['PH-1', 'PH-3'])
  expect(await keysOf(`current,none`)).toEqual(['PH-2', 'PH-5'])
  // no phase is upcoming after the last one ends: an empty list, not every item
  await client.call('specs.phases.update', { params: { orgId: team.orgId, phaseId: s3.id }, body: { startDate: plusDays(t, -40), targetDate: plusDays(t, -30) } })
  expect(await keysOf('upcoming')).toEqual([])
  // a word the page does not know is left out of the link and named
  await open(page, itemsPath(team, 'PH', '?phase=today&sort=key'), rows(page).first())
  await expect(rows(page)).toHaveCount(5)
  await expect(page).not.toHaveURL(/phase=/)

  // 320 px wide, on a tall and on a low phone: the menu and its choices are reachable (scrolled to, whole: nothing cuts them off, neither
  // at the side nor above, where the title of the page stands)
  for (const height of [720, 568]) {
    await page.setViewportSize({ width: 320, height })
    await open(page, itemsPath(team, 'PH', `?view=${viewId}`), rows(page).first())
    await openFilters(page)
    await page.locator('[data-filter="phase"] summary').click()
    for (const v of ['current', 'upcoming', someday.id, 'current']) {
      const choice = page.locator(`[data-filter="phase"] [data-filter-value="${v}"]`)
      await choice.scrollIntoViewIfNeeded()
      await expect(choice, `${v} at ${height}`).toBeInViewport({ ratio: 1 })
    }
  }
})

test('WI-5: "today" is the browser\'s: a viewer in a time zone where the date differs from UTC sees their own current phase', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const VIEWER = 'viewer@acme.test'
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Zones', key: 'TZ' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  // a time zone whose date is not UTC's now: a day ahead (UTC+14) from 10:00 UTC, a day behind (UTC-11) before 11:00
  const timeZone = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago'
  const utc = dateIn('UTC')
  const local = dateIn(timeZone)
  expect(local).not.toBe(utc)
  const [early, late] = utc < local ? [utc, local] : [local, utc]
  const client = clientOf(team)
  const make = async (name: string, startDate: string, targetDate: string) => client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name, startDate, targetDate } })
  const before = await make('Ends on the earlier day', plusDays(early, -5), early)
  const afterPhase = await make('Starts on the later day', late, plusDays(late, 5))
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Earlier day work', phaseId: before.id, dueDate: early } })
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Later day work', phaseId: afterPhase.id } })

  const context = await browser.newContext({ timezoneId: timeZone })
  try {
    const viewer = await context.newPage()
    await signInAs(viewer, VIEWER, specsPaths.home(team.orgSlug))
    const listed = viewer.waitForRequest((r) => /\/spec-projects\/[^/]+\/work-items\?/.test(r.url()) && new URL(r.url()).searchParams.get('phase') === 'current')
    await open(viewer, itemsPath(team, 'TZ', '?phase=current'), rows(viewer).first())
    expect(new URL((await listed).url()).searchParams.get('tz')).toBe(timeZone)
    // the browser's current phase holds its own date; in UTC it would be the other one
    expect(await shownKeys(viewer)).toEqual([local === late ? 'TZ-2' : 'TZ-1'])
    const inUtc = await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: { phase: ['current'], fields: ['title'] } })
    expect(inUtc.items.map((i: WorkItemListItem) => i.key)).toEqual([utc === late ? 'TZ-2' : 'TZ-1'])
    // what is due on the earlier day is overdue for them only when that day is over where they are
    const overdue = viewer.waitForResponse((r) => /\/spec-projects\/[^/]+\/work-items\?/.test(r.url()) && new URL(r.url()).searchParams.get('due') === 'overdue')
    await viewer.goto(itemsPath(team, 'TZ', '?due=overdue'))
    expect(new URL((await overdue).url()).searchParams.get('tz')).toBe(timeZone)
    expect((await (await overdue).json()).items.map((i: WorkItemListItem) => i.key)).toEqual(local === late ? ['TZ-1'] : [])
    await open(viewer, itemsPath(team, 'TZ', '?phase=current'), rows(viewer).first())
    // a viewer reads only: no Save changes, and the filter still works by keyboard
    await viewer.locator('[data-filters-toggle]').focus()
    await viewer.keyboard.press('Enter')
    await viewer.locator('[data-filter="phase"] summary').focus()
    await viewer.keyboard.press('Enter')
    await viewer.locator('[data-filter="phase"] [data-filter-value="previous"]').focus()
    await viewer.keyboard.press('Space')
    await expect(viewer).toHaveURL(/phase=current,previous|phase=current%2Cprevious/)
    await expect(rows(viewer)).toHaveCount(local === late ? 2 : 1)
  } finally {
    await context.close()
  }
})

/** A downloaded CSV's rows after its byte order mark, each split into cells as a CSV reader does. */
function csvRowsOf(file: string): string[][] {
  expect(file.startsWith('\uFEFF')).toBe(true)
  const text = file.slice(1)
  const out: string[][] = []
  let row: string[] = []
  let cellText = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cellText += '"'
        i++
      } else if (ch === '"') quoted = false
      else cellText += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cellText)
      cellText = ''
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cellText)
      out.push(row)
      row = []
      cellText = ''
      i++
    } else cellText += ch
  }
  return out
}

async function exported(page: Page): Promise<{ name: string; rows: string[][] }> {
  const download = page.waitForEvent('download')
  await (await aboveList(page, '[data-export-csv]')).click()
  const file = await download
  return { name: file.suggestedFilename(), rows: csvRowsOf(await readFile(await savedAt(file), 'utf8')) }
}

/** The text of each header cell of the table, in order. */
async function headers(page: Page): Promise<string[]> {
  return page.locator('[role="columnheader"][data-column]').evaluateAll((els) => els.map((el) => el.getAttribute('data-column') ?? ''))
}

test('WI-6: Export CSV saves exactly the rows and columns of the view; a formula is text; a failure says so with Try again; too many items says how many', async ({ browser, page, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const VIEWER = 'viewer@acme.test'
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Export', key: 'EX' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const client = clientOf(team)
  const t = today()
  const sprint = await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Sprint 準備 🚀', startDate: plusDays(t, -3), targetDate: plusDays(t, 3) } })
  const make = (title: string, more: Record<string, unknown> = {}) => client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, status: 'ready', ...more } })
  await make('=HYPERLINK("http://evil.test","click me")', { priority: 'high', dueDate: plusDays(t, 2), phaseId: sprint.id })
  await make('Plain, with "quotes"', { priority: 'low', dueDate: plusDays(t, 1) })
  await make('Done already', { status: 'done', priority: 'urgent' })
  await make('Привет 世界 مرحبا 👩🏽‍💻', { priority: 'medium', dueDate: plusDays(t, 4), phaseId: sprint.id, assigneeId: team.owner.userId })

  // the view: Ready only, by due date from last to first
  await open(page, itemsPath(team, 'EX', '?status=ready&sort=-due_date'), rows(page).first())
  await expect(rows(page)).toHaveCount(3)
  const shown = await shownKeys(page)
  const columns = await headers(page)
  await expectNoSeriousViolations(page)
  const first = await exported(page)
  expect(first.name).toMatch(/^EX-work-items-\d{4}-\d{2}-\d{2}\.csv$/)
  expect(first.rows).toHaveLength(4)
  expect(first.rows.slice(1).map((r) => r[0])).toEqual(shown)
  // the clock that the times follow stands in the head of their column
  const clock = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  expect(first.rows[0]).toEqual(columns.map((c) => ({ key: 'Key', title: 'Title', status: 'Status', priority: 'Priority', assignee: 'Assignee', phase: 'Phase', due: 'Due', updated: `Updated (${clock})` })[c] ?? c))
  const byKey = new Map(first.rows.slice(1).map((r) => [r[0], r]))
  const cellOf = (key: string, header: string) => byKey.get(key)![first.rows[0]!.indexOf(header)]
  expect(['Key', 'Title', 'Status', 'Priority', 'Phase', 'Due'].map((h) => cellOf('EX-4', h))).toEqual(['EX-4', 'Привет 世界 مرحبا 👩🏽‍💻', 'Ready', 'Medium', 'Sprint 準備 🚀', plusDays(t, 4)])
  // the assignee as the table shows it
  expect(cellOf('EX-4', 'Assignee')).toBe((await row(page, 'EX-4').locator('[data-cell-edit="assignee"] option:checked').textContent())?.trim())
  expect(cellOf('EX-2', 'Assignee')).toBe('')
  // a moment as a spreadsheet takes it: a day and a time, no text
  expect(cellOf('EX-4', `Updated (${clock})`)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
  // AC: the title that starts with = is text in a spreadsheet
  expect(byKey.get('EX-1')![1]).toBe('\'=HYPERLINK("http://evil.test","click me")')
  expect(byKey.get('EX-2')![1]).toBe('Plain, with "quotes"')

  // fewer columns, and a relative phase: the file follows the table
  for (const id of ['priority', 'assignee', 'updated']) await (await inOptions(page, `[data-column-toggle="${id}"]`)).uncheck()
  await page.keyboard.press('Escape')
  await tick(page, 'phase', ['current'])
  await expect(rows(page)).toHaveCount(2)
  const second = await exported(page)
  expect(second.rows[0]).toEqual(['Key', 'Title', 'Status', 'Phase', 'Due'])
  expect(second.rows.slice(1).map((r) => r[0])).toEqual(await shownKeys(page))

  // a failure: the button comes back with the message and Try again, which downloads
  consoleGuard.allow(/status of 503/)
  const route = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/work-items/export.csv?**`
  await page.route(route, (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Try again.', requestId: 'req_e2e_export_503' } }) }))
  await (await aboveList(page, '[data-export-csv]')).click()
  await expect(page.locator('[data-export-csv-problem]')).toBeVisible()
  await expect(await aboveList(page, '[data-export-csv]')).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.unroute(route)
  const retried = page.waitForEvent('download')
  await page.locator('[data-export-csv-problem] button').click()
  expect((await retried).suggestedFilename()).toMatch(/^EX-work-items-/)
  await expect(page.locator('[data-export-csv-problem]')).toHaveCount(0)

  // over the limit (the answer faked: 10,001 items take minutes to make here; the database tests make them)
  consoleGuard.allow(/status of 422/)
  await page.route(route, (r) => r.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: { code: 'limit_reached', message: 'x', requestId: 'req_e2e_export_422', details: { limit: 'rows_per_export', max: 10000, count: 12345 } } }) }))
  await (await aboveList(page, '[data-export-csv]')).click()
  await expect(page.locator('[data-export-csv-problem]')).toContainText('This view has 12,345 items, and an export holds at most 10,000.')
  await expect(page.locator('[data-export-csv-problem] button')).toHaveCount(0)
  await page.unroute(route)

  // a slow answer: Exporting… and no second request from a double click
  let asked = 0
  await page.route(route, async (r) => {
    asked++
    await new Promise((done) => setTimeout(done, 1500))
    await r.continue()
  })
  const slow = page.waitForEvent('download')
  // the menu closes with the first of the two, and is opened again
  await (await aboveList(page, '[data-export-csv]')).dblclick({ force: true })
  await expect(await aboveList(page, '[data-export-csv]')).toHaveText(en('specs.views.export.running'))
  await expect(await aboveList(page, '[data-export-csv]')).toBeDisabled()
  await slow
  await expect(await aboveList(page, '[data-export-csv]')).toHaveText(en('specs.views.export.button'))
  await page.keyboard.press('Escape')
  expect(asked).toBe(1)
  await page.unroute(route)

  // a project Viewer exports too; the board has no button
  const viewer = team.people[VIEWER]!.page
  await open(viewer, itemsPath(team, 'EX', '?status=done'), rows(viewer).first())
  const theirs = await exported(viewer)
  expect(theirs.rows.slice(1).map((r) => r[0])).toEqual(['EX-3'])
  await open(viewer, boardPath(team, 'EX'), card(viewer, 'EX-1'))
  await expect(await aboveList(viewer, '[data-export-csv]')).toHaveCount(0)

  // 320 px: the button is reachable by keyboard, after the links to the project's requests and urgent fixes
  await page.setViewportSize({ width: 320, height: 720 })
  await open(page, itemsPath(team, 'EX'), rows(page).first())
  const csv = page.locator('[data-export-csv]')
  // among the entries behind the three dots
  await page.locator('[data-page-bar-menu]').focus()
  await page.keyboard.press('Enter')
  await expect(csv).toBeVisible()
  await pressUntilFocused(csv, 'ArrowDown', 9)
  await expect(csv).toBeFocused()
  await expect(csv).toBeInViewport()
})
