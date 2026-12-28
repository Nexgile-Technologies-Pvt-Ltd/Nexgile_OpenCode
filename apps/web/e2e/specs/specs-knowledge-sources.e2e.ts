/**
 * SRC-5 step 8: **Connected sources** in a browser. The local stack has no connection to an outside system, so the page
 * gets the answers about its sources from `FakeSources` below (`page.route`), in the shapes of platform-client's schemas;
 * everything else is the real stack. What the server does is tested by `knowledge-sync*.integration.ts`.
 *
 * - An Owner starts a sync with the keyboard, keeps the focus on the button, sees the progress, the time the source asked
 *   us to wait until and how it ended, each read out once; sets how often; opens the originals that were not copied with
 *   their reasons (and reads them again after an error), reads the next page of them, and tries them again.
 * - The question before many files are marked as gone: the link of the notification puts the focus on the section; marking
 *   is asked once more with the focus on Cancel; the answer names the question, and the focus stays in the row.
 * - An Editor may sync but not answer; a Viewer reads the same words without a button.
 * - The organisation's page shows its own sources, and a page without a source has no such section.
 * - SRC-19: an Owner lets the copies of files that are gone there be deleted: asked once more with the focus on Cancel and the
 *   number that is gone already, read out, and taken back without a question; the question before many files are marked says
 *   then when their copies go; an Editor reads the rule as a sentence.
 * - A refusal is worded in the row, and names that are HTML stay text.
 * Axe on each state, at 320 px too.
 */
import type { Page, Route } from '@playwright/test'
import type { KnowledgeSource, KnowledgeSync, KnowledgeSyncRun } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { listedSource, openSource, panel } from './support/knowledge-page.ts'
import { addProjectMember, createProject, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const SOURCE = '00000000-0000-4000-8000-000000000d01'
const QUESTION = '00000000-0000-4000-8000-000000000c01'
const NAME = 'Team site'
const HTML_NAME = '<img src=x onerror=alert(1)> Team site'
const NONE = { listed: 0, added: 0, changed: 0, updated: 0, unchanged: 0, withdrawn: 0, leftOut: 0, failed: 0 }

const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString()
const run = (state: KnowledgeSyncRun['state'], counts: Partial<typeof NONE> = {}, more: Partial<KnowledgeSyncRun> = {}): KnowledgeSyncRun => ({
  id: '00000000-0000-4000-8000-000000000e01',
  kind: 'changes',
  state,
  startedAt: minutes(-2),
  finishedAt: state === 'listing' || state === 'copying' ? null : minutes(0),
  errorCode: null,
  bytes: 0,
  counts: { ...NONE, ...counts },
  ...more,
})

/** One connected source as the server would tell it, changed by the test and by what the page sends. */
class FakeSources {
  source: KnowledgeSource & { sync: KnowledgeSync } = {
    id: SOURCE,
    projectId: null,
    kind: 'sharepoint',
    name: NAME,
    state: 'active',
    fileCount: 1204,
    withdrawnCount: 0,
    lastFullRunAt: minutes(-60),
    createdBy: null,
    connectionName: null,
    connectionAt: null,
    shared: false,
    sharedWith: null,
    deleteAfterDays: null,
    filterable: true,
    originals: 'copied',
    size: null,
    // SRC-6: everyone who opens the place reads the files (./specs-knowledge-readers.e2e.ts has the other answers)
    readers: { rule: 'everyone', people: null, you: 'known', all: null },
    createdAt: minutes(-9000),
    updatedAt: minutes(-50),
    sync: {
      everyMinutes: 60,
      nextAt: minutes(10),
      syncedAt: minutes(-50),
      waitUntil: null,
      failedRuns: 0,
      notCopied: 0,
      withdrawal: null,
      run: run('done', { listed: 4, added: 3, changed: 1 }),
    },
  }
  notCopied: Array<{ externalId: string; name: string; url: string | null; folderPath: string[]; state: string; reason: string }> = []
  /** How often the list of originals that were not copied fails before it is answered. */
  listFails = 0
  refuse: { status: number; code: string; details?: Record<string, unknown> } | null = null
  readonly sent: Array<{ what: string; body: unknown }> = []

  async on(page: Page) {
    await page.route(/\/api\/v1\/orgs\/[^/]+\/(spec-projects\/[^/]+\/)?knowledge-sources(\/|\?|$)/, (route) => this.answer(route))
  }

  private async answer(route: Route) {
    const request = route.request()
    const url = new URL(request.url())
    const what = url.pathname.split('/knowledge-sources')[1]!.split('/')[2] ?? ''
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (request.method() === 'GET' && what === '') return json({ sources: [this.source], shared: [], ask: null })
    if (request.method() === 'GET') {
      if (this.listFails-- > 0) return json({ error: { code: 'internal', message: 'x', requestId: 'req_e2e' } }, 500)
      const from = Number(url.searchParams.get('cursor') ?? 0)
      const next = from + 2
      return json({ items: this.notCopied.slice(from, next), nextCursor: next < this.notCopied.length ? String(next) : null })
    }
    const body = request.postDataJSON()
    this.sent.push({ what: what || request.method(), body })
    if (this.refuse) return json({ error: { code: this.refuse.code, message: 'x', requestId: 'req_e2e', ...(this.refuse.details ? { details: this.refuse.details } : {}) } }, this.refuse.status)
    const { sync } = this.source
    if (what === 'sync' || what === 'retry') sync.run = run('listing')
    if (what === 'withdrawal') {
      if (body.answer === 'withdraw') this.source.withdrawnCount += sync.withdrawal!.files
      sync.withdrawal = null
    }
    if (request.method() === 'PATCH' && 'deleteAfterDays' in body) this.source.deleteAfterDays = body.deleteAfterDays
    else if (request.method() === 'PATCH') sync.everyMinutes = body.syncEveryMinutes
    return json({ source: this.source })
  }
}

const knowledgePath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const row = (page: Page) => page.locator(`[data-knowledge-connected="${SOURCE}"]`)
const said = (page: Page) => page.locator('[data-knowledge-sources-announcement]')

async function fits320(page: Page) {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
  await page.setViewportSize(before)
}

test('an Owner syncs by the keyboard, sees the progress, the waiting time and the end, and tries what was not copied again', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Connected', key: 'CON' })
  const fake = new FakeSources()
  fake.source.name = HTML_NAME
  await fake.on(page)
  await openShown(page, team, knowledgePath(team, project.key), panel(page))
  await expect(page.getByRole('heading', { name: 'Connected sources' })).toBeVisible()
  await openSource(page, team, knowledgePath(team, project.key), HTML_NAME)
  await expect(row(page).locator('[data-knowledge-connected-name]')).toHaveText(HTML_NAME)
  await expect(row(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced')
  await expect(row(page).locator('[data-knowledge-connected-did]')).toHaveText('The last sync: 3 files added and 1 changed.')
  await fits320(page)

  const syncNow = row(page).locator('[data-knowledge-sync-now]')
  await syncNow.focus()
  await page.keyboard.press('Enter')
  await expect(row(page)).toHaveAttribute('data-knowledge-connected-phase', 'listing')
  await expect(syncNow).toBeFocused()
  await expect(said(page)).toContainText('Team site')
  await page.keyboard.press('Enter')
  expect(fake.sent.map((s) => s.what)).toEqual(['sync'])

  fake.source.sync.run = run('copying', { listed: 40, added: 10 })
  await expect(row(page).getByRole('progressbar')).toHaveAttribute('value', '10', { timeout: 15_000 })
  await expect(row(page).locator('[data-knowledge-connected-progress]')).toContainText('10')
  await fits320(page)

  fake.source.sync.waitUntil = minutes(0.2)
  await expect(row(page).locator('[data-knowledge-connected-wait]')).toContainText('until', { timeout: 15_000 })
  await expectNoSeriousViolations(page)

  fake.source.sync.waitUntil = null
  fake.source.sync.notCopied = 3
  fake.source.sync.run = run('done', { listed: 40, added: 37, failed: 3 })
  fake.notCopied = [
    { externalId: '1', name: 'Plan.pages', url: 'https://docs.example.test/plan', folderPath: ['Team', 'Plans'], state: 'left_out', reason: 'unsupported_type' },
    { externalId: '2', name: 'Film.mp4', url: null, folderPath: [], state: 'left_out', reason: 'too_large' },
    { externalId: '3', name: 'Empty.txt', url: null, folderPath: [], state: 'failed', reason: 'empty_file' },
  ]
  await page.reload()
  await expect(row(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced')

  const toggle = row(page).locator('[data-knowledge-not-copied-toggle]')
  consoleGuard.allow(/status of 500/)
  fake.listFails = 10
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const again = row(page).getByRole('button', { name: 'Retry', exact: true })
  await expect(again).toBeVisible()
  await expectNoSeriousViolations(page)
  fake.listFails = 0
  await again.click()
  await expect(row(page).locator('[data-knowledge-not-copied-reason]')).toHaveCount(2)
  await expect(row(page).locator('[data-knowledge-not-copied-reason="unsupported_type"]')).toContainText('In Team / Plans')
  await expect(row(page).getByRole('link', { name: 'Open the original of Plan.pages in a new tab' })).toHaveAttribute('href', 'https://docs.example.test/plan')
  await row(page).locator('[data-knowledge-not-copied-more]').click()
  await expect(row(page).locator('[data-knowledge-not-copied-reason]')).toHaveCount(3)
  await expect(row(page).locator('[data-knowledge-not-copied-more]')).toHaveCount(0)
  await fits320(page)

  await row(page).locator('[data-knowledge-connected-every]').selectOption({ label: 'Every 4 hours' })
  await expect(said(page)).toContainText('4 hours')
  await expect(row(page).locator('[data-knowledge-connected-every]')).toHaveValue('240')
  await row(page).locator('[data-knowledge-retry-failed]').click()
  await expect(row(page)).toHaveAttribute('data-knowledge-connected-phase', 'listing')
  expect(fake.sent.slice(1)).toEqual([
    { what: 'PATCH', body: { syncEveryMinutes: 240 } },
    { what: 'retry', body: null },
  ])

  // while the page is open, the end of a sync is read out
  fake.source.sync.run = run('done', { listed: 40, unchanged: 40 })
  await expect(said(page)).toContainText('Synced', { timeout: 15_000 })
})

test('many files gone: the notification leads to the question, marking is asked once more, and the answer names the question', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Gone', key: 'GON' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const fake = new FakeSources()
  fake.source.sync.withdrawal = { id: QUESTION, files: 400, of: 1204, askedAt: minutes(-5) }
  fake.source.sync.run = run('stopped', { listed: 804 }, { errorCode: 'mass_withdrawal' })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  for (const p of [page, editor, viewer]) await fake.on(p)

  await openSource(editor, team, knowledgePath(team, project.key), NAME)
  await expect(row(editor).locator('[data-knowledge-withdrawal]')).toContainText('400')
  await expect(row(editor).locator('[data-knowledge-sync-now]')).toBeVisible()
  await expect(row(editor).locator('[data-knowledge-withdrawal] button')).toHaveCount(0)
  await openSource(viewer, team, knowledgePath(team, project.key), NAME)
  await expect(row(viewer).locator('[data-knowledge-withdrawal]')).toContainText('400')
  await expect(row(viewer).locator('button, select')).toHaveCount(0)
  await expectNoSeriousViolations(viewer)

  await openShown(page, team, `${knowledgePath(team, project.key)}#sources`, page.getByRole('heading', { name: 'Connected sources' }))
  await expect(page.getByRole('heading', { name: 'Connected sources' })).toBeFocused()
  if (HAS_NEW_SCREENS) await listedSource(page, NAME).click()
  await fits320(page)
  const ask = row(page).locator('[data-knowledge-withdrawal-ask]')
  await ask.focus()
  await page.keyboard.press('Enter')
  const cancel = row(page).getByRole('button', { name: 'Cancel' })
  await expect(cancel).toBeFocused()
  await fits320(page)
  await page.keyboard.press('Enter')
  await expect(ask).toBeFocused()
  expect(fake.sent).toEqual([])

  // someone else answered first: the row says why nothing happened
  consoleGuard.allow(/status of 409/)
  fake.refuse = { status: 409, code: 'conflict', details: { reason: 'withdrawal_answered' } }
  await ask.click()
  await row(page).locator('[data-knowledge-withdrawal-confirm]').click()
  await expect(row(page).getByRole('alert')).toBeVisible()
  await expectNoSeriousViolations(page)
  fake.refuse = null

  await ask.click()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(row(page).locator('[data-knowledge-withdrawal]')).toHaveCount(0)
  await expect(row(page).locator('[data-knowledge-connected-name]')).toBeFocused()
  await expect(row(page).locator('[data-knowledge-connected-times]')).toContainText('400 no longer at the source')
  expect(fake.sent).toEqual(Array(2).fill({ what: 'withdrawal', body: { id: QUESTION, answer: 'withdraw' } }))

  fake.source.sync.withdrawal = { id: QUESTION, files: 90, of: 200, askedAt: minutes(0) }
  await page.reload()
  await row(page).locator('[data-knowledge-withdrawal-keep]').click()
  await expect(row(page).locator('[data-knowledge-withdrawal]')).toHaveCount(0)
  expect(fake.sent.at(-1)).toEqual({ what: 'withdrawal', body: { id: QUESTION, answer: 'keep' } })
})

test('files that are gone at the source: an Owner lets their copies be deleted, which is asked once more; an Editor reads the rule', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Rule', key: 'RUL' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const fake = new FakeSources()
  fake.source.withdrawnCount = 12
  const editor = team.people[EDITOR]!.page
  for (const p of [page, editor]) await fake.on(p)
  await openSource(page, team, knowledgePath(team, project.key), NAME)
  const rule = row(page).getByLabel('Files that are gone there: what happens here to files that are gone at Team site')
  await expect(rule).toHaveValue('keep')
  await rule.focus()
  await rule.selectOption({ label: 'Delete the copies with the next sync' })
  const question = row(page).getByRole('group', { name: /Delete the copy of a file with the next sync after it is gone at Team site\?.*12 files are gone there already and are deleted right away\./ })
  await expect(question).toBeVisible()
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await fits320(page)
  await page.keyboard.press('Enter')
  await expect(question).toHaveCount(0)
  await expect(rule).toBeFocused()
  await expect(rule).toHaveValue('keep')
  expect(fake.sent).toEqual([])

  await rule.selectOption({ label: 'Delete the copies after 30 days' })
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(rule).toHaveValue('30')
  await expect(rule).toBeFocused()
  await expect(said(page)).toContainText('Team site: files that are gone there are deleted here after 30 days.')
  expect(fake.sent).toEqual([{ what: 'PATCH', body: { deleteAfterDays: 30 } }])
  await fits320(page)

  await openSource(editor, team, knowledgePath(team, project.key), NAME)
  await expect(row(editor).locator('[data-knowledge-deletion="30"]')).toHaveText('Files that are gone there are deleted here after 30 days.')
  await expect(row(editor).locator('[data-knowledge-deletion-rule]')).toHaveCount(0)

  fake.source.sync.withdrawal = { id: QUESTION, files: 400, of: 1204, askedAt: minutes(-5) }
  await page.reload()
  await row(page).locator('[data-knowledge-withdrawal-ask]').click()
  await expect(row(page).locator('[data-knowledge-withdrawal]')).toContainText('Mark 400 files as no longer at the source? Files that are gone there are deleted here after 30 days.')
  await row(page).getByRole('button', { name: 'Cancel' }).click()

  await rule.selectOption({ label: 'Keep the copies' })
  await expect(rule).toHaveValue('keep')
  await expect(said(page)).toContainText('Team site: the copies of files that are gone there stay.')
  expect(fake.sent.at(-1)).toEqual({ what: 'PATCH', body: { deleteAfterDays: null } })
})

test("the organisation's page shows its own sources and why one fails; a page without a source has no such section", async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Without', key: 'WIT' })
  await openShown(page, team, knowledgePath(team, project.key), panel(page))
  await expect(page.locator('[data-knowledge-sources]')).toHaveCount(0)

  const fake = new FakeSources()
  fake.source.sync.failedRuns = 3
  fake.source.sync.run = run('failed', {}, { errorCode: 'unauthorized' })
  await fake.on(page)
  await openShown(page, team, `/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge#sources`, row(page))
  await expect(page.getByRole('heading', { name: 'Connected sources' })).toBeFocused()
  await expect(row(page)).toHaveAttribute('data-knowledge-connected-phase', 'failed')
  await expect(row(page).locator('[data-knowledge-connected-failed="unauthorized"]')).toContainText('3')
  await fits320(page)
})
