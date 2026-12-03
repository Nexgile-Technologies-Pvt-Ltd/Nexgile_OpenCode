/**
 * SPC-11's work item views on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). M2: the table,
 * saved views, live updates and "My work".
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
 * - AC4 in the page: Shift+click selects a range; one bulk change sets assignee and priority on all of them; when one
 *   was changed meanwhile nothing changes and its key is named.
 * - AC10: "My work" lists the person's open items of every project they can view, with the project's heading, and none
 *   of a project they were removed from.
 * - Each page has no serious or critical axe issue and no horizontal page scroll at 360 px.
 */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import type { WorkItemDetail, WorkItemListItem } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { ConsoleGuard } from '../support/guards.ts'
import { REPO_ROOT, signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const OFFLINE_ERRORS = /net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED|net::ERR_NETWORK_CHANGED/

const itemsPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/items${query}`
const myWorkPath = (team: SpecsTeam) => `${specsPaths.home(team.orgSlug)}/my-work`
const rows = (page: Page) => page.locator('[data-work-item-row]')
const row = (page: Page, key: string) => page.locator(`[data-work-item-row="${key}"]`)
const cell = (page: Page, key: string, field: string) => row(page, key).locator(`[data-cell-edit="${field}"]`)

/** Step 10's script for the test's own organisation (never "Acme Dev"): `n` items in a new project `key`. */
async function seedLarge(team: SpecsTeam, key: string, n: number): Promise<void> {
  const run = promisify(execFile)
  await run('bun', ['--env-file=../../infra/.env.local', 'scripts/seed-work-items.ts', '--org', team.orgSlug, '--project', key, '--items', String(n), '--seed', '1'], {
    cwd: join(REPO_ROOT, 'apps', 'platform-api'),
    env: { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT },
    timeout: 240_000,
  })
}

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

/** No horizontal scroll: neither the document nor the shell's scrolling `main` is wider than its box. */
async function expectNoHorizontalScroll(page: Page, what: string): Promise<void> {
  const boxes = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main')].map((e) => ({ tag: e.tagName.toLowerCase(), scroll: e.scrollWidth, client: e.clientWidth })))
  for (const box of boxes) expect(box.scroll, `${what}: ${box.tag} is ${box.scroll} px wide in ${box.client} px`).toBeLessThanOrEqual(box.client)
}

async function at360(page: Page, what: string): Promise<void> {
  const size = page.viewportSize()
  await page.setViewportSize({ width: 360, height: 800 })
  await expectNoHorizontalScroll(page, what)
  if (size) await page.setViewportSize(size)
}

async function tick(page: Page, filter: string, values: string[]): Promise<void> {
  await page.locator(`[data-filter="${filter}"] summary`).click()
  for (const v of values) await page.locator(`[data-filter="${filter}"] [data-filter-value="${v}"]`).check()
  await page.keyboard.press('Escape')
}

test('AC1, AC2: 5,000 items: first rows under 1 s, every row in the server\'s due date order; a filtered, grouped link opens the same in another browser', async ({ browser, page, specsTeam }) => {
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  await seedLarge(team, 'LOAD', 5_000)
  const project = await clientOf(team).call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'LOAD' } })

  // first rows: from a click on the tab to the first row drawn, three times
  await page.goto(specsPaths.project(team.orgSlug, 'LOAD'))
  const times: number[] = []
  for (let i = 0; i < 3; i++) {
    await page.goto(specsPaths.project(team.orgSlug, 'LOAD'))
    await expect(page.locator('[data-project-tab="items"]')).toBeVisible()
    times.push(
      await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const t0 = performance.now()
            const check = () => (document.querySelector('[data-work-item-row]') ? resolve(performance.now() - t0) : requestAnimationFrame(check))
            ;(document.querySelector('[data-project-tab="items"]') as HTMLElement).click()
            check()
          }),
      ),
    )
  }
  console.log(`[specs-views] 5,000 items, first rows after ${times.map((t) => Math.round(t)).join(', ')} ms`)
  for (const t of times) expect(t).toBeLessThan(1_000)
  await expectNoSeriousViolations(page)
  await at360(page, 'the table at 360 px')

  // sorted by due date: every row, in the server's order
  await page.locator('[data-sort-column="due"]').click()
  await expect(page).toHaveURL(/sort=due_date/)
  await expect(page.locator('[data-column="due"]')).toHaveAttribute('aria-sort', 'ascending')
  const shown = (await scrollAll(page)).rows
  expect(shown).toHaveLength(5_000)
  expect(shown).toEqual(await serverOrder(team, project.id, ['due_date']))

  // Ready and In progress, mine, by priority; the address in another browser of the same person
  await page.goto(itemsPath(team, 'LOAD'))
  await expect(rows(page).first()).toBeVisible()
  await tick(page, 'status', ['ready', 'in_progress'])
  await tick(page, 'assignee', ['me'])
  await page.locator('[data-group-by]').selectOption('priority')
  await expect(page).toHaveURL(/\?status=ready,in_progress&assignee=me&group=priority$/)
  await expect(page.locator('[data-group-row]').first()).toBeVisible()
  const grouped = await scrollAll(page)
  const counted = await clientOf(team).call('specs.workItems.groups', { params: { orgId: team.orgId, projectId: project.id }, query: { status: ['ready', 'in_progress'], assignee: ['me'], groupBy: 'priority' } })
  expect(grouped.groups).toEqual(counted.groups.map((g) => `${g.value}:${g.count}`))
  expect(grouped.rows).toHaveLength(counted.groups.reduce((n, g) => n + g.count, 0))
  const link = new URL(page.url()).pathname + new URL(page.url()).search

  const context = await browser.newContext()
  const other = await context.newPage()
  const guard = new ConsoleGuard().attach(other)
  try {
    await signInAs(other, team.owner.email, link)
    await expect(other.locator('[data-group-row]').first()).toBeVisible()
    expect(await scrollAll(other)).toEqual(grouped)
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
  await page.goto(itemsPath(team, 'VW'))
  await expect(rows(page)).toHaveCount(5)
  await tick(page, 'status', ['ready'])
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-view-save-as]').click()
  await page.locator('[data-view-name]').fill('Ready only')
  await page.locator('[data-view-save-submit]').click()
  await expect(page).toHaveURL(/[?&]view=[0-9a-f-]{36}/)
  const personal = new URL(page.url()).searchParams.get('view')!
  await expect(page.locator('[data-view-select] option:checked')).toHaveText('Ready only')
  await expectNoSeriousViolations(page)

  // the editor neither lists it nor opens it from its link
  const editor = team.people[EDITOR]!.page
  await editor.goto(itemsPath(team, 'VW'))
  await expect(rows(editor)).toHaveCount(5)
  await expect(editor.locator('[data-view-select] option', { hasText: 'Ready only' })).toHaveCount(0)
  await editor.goto(itemsPath(team, 'VW', `?view=${personal}`))
  await expect(rows(editor)).toHaveCount(5)
  await expect(editor).not.toHaveURL(/view=/)
  await expect(editor.locator('[data-specs-problem]')).toHaveCount(0)

  // a shared view: listed for the editor with its owner, and it opens with its filters
  await page.goto(itemsPath(team, 'VW', '?status=in_progress'))
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-view-save-as]').click()
  await page.locator('[data-view-name]').fill('Team in progress')
  await page.locator('[data-view-shared]').check()
  await page.locator('[data-view-save-submit]').click()
  await expect(page).toHaveURL(/[?&]view=/)
  await editor.reload()
  const option = editor.locator('[data-view-select] option', { hasText: 'Team in progress' })
  await expect(option).toHaveCount(1)
  await editor.locator('[data-view-select]').selectOption({ value: (await option.getAttribute('value'))! })
  await expect(rows(editor)).toHaveCount(2)
  await expect(editor).toHaveURL(/status=in_progress/)

  // a Commenter: Share is off with the reason; the API refuses it with 403
  const commenter = team.people[COMMENTER]!.page
  await commenter.goto(itemsPath(team, 'VW'))
  await commenter.locator('[data-view-save-as]').click()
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
  await page.goto(itemsPath(team, 'LV'))
  await editor.goto(itemsPath(team, 'LV'))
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

test('AC4 in the page: Shift+click selects a range, one change sets assignee and priority on all; a stale one changes nothing and is named', async ({ browser, page, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Bulk', key: 'BK' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await createItems(team, project.id, Array.from({ length: 8 }, (_, i) => ({ title: `Item ${i + 1}`, status: 'ready' as const, priority: 'low' as const })))
  await page.goto(itemsPath(team, 'BK'))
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
  await editor.goto(specsPaths.home(team.orgSlug))
  await editor.locator('[data-my-work-link]').click()
  await expect(editor.locator('[data-my-work-page]')).toBeVisible()
  await expect(editor).toHaveURL(new RegExp(`${myWorkPath(team)}$`))
  await expect(rows(editor)).toHaveCount(2)
  expect(await rows(editor).evaluateAll((els) => els.map((e) => e.getAttribute('data-work-item-row')))).toEqual(['MA-1', 'MB-1'])
  await expect(editor.locator('[data-project-row]')).toHaveCount(2)
  await expect(editor.locator('[data-project-row="MA"]')).toContainText('Alpha project')
  await expectNoSeriousViolations(editor)
  await at360(editor, '"My work" at 360 px')

  // every item of mine, done ones too
  await editor.locator('[data-view-select]').selectOption('all')
  await expect(rows(editor)).toHaveCount(3)

  // removed from Beta: its items go
  await clientOf(team).call('specs.members.remove', { params: { orgId: team.orgId, projectId: b.id, userId: userIdOf(team, EDITOR) } })
  await editor.goto(myWorkPath(team))
  await expect(rows(editor)).toHaveCount(1)
  await expect(row(editor, 'MA-1')).toBeVisible()
})
