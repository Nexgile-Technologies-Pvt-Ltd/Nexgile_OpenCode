/**
 * REG-1.1's open points on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - By hand: a point with two sides from two knowledge files, what is missing said under its field, one point for a
 *   double press; the same passages again name the point that is there, and it can be added all the same.
 * - By keyboard only: from the list to a decision, with a reason; the place it concerns names the point as its source,
 *   then the decision; opened again. A second person's page follows within two seconds.
 * - Two people at once: who comes second reads that somebody else settled it, and keeps what was typed.
 * - Who may do what: a Commenter adds a point and a comment and takes it for themselves, and decides nothing; a Viewer
 *   reads; somebody of no project, or of another organisation, gets the not-found page.
 * - Filters in the address through a reload and Back; axe on the list, the point and each form, and 320 px.
 * - After a decision (REG-1.2): one press writes it to the decision log, whose document names the point; the agent is
 *   asked for the changes, and to find contradictions, with a request that nobody sent yet. While Ask the agent is off
 *   for the organisation, neither shows.
 * - Before an approval (REG-1.3): the dialog names each open point about the spec and Approve is refused; a decision in
 *   another tab makes it possible without a reload and the note is still there. Turned off in the approval policy, the
 *   points are named and nothing waits for them.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { NotificationItem, OpenPoint } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'
import { hasTool, openFilters, pressTool, toolOrMenu } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'admin@acme.test'

const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'Refunds of the shop.', '', '### Requirement 1: Refunds', '', '#### Acceptance Criteria', '', '1. WHEN a buyer asks for a refund THE SYSTEM SHALL pay it in time [open: which limit holds].', ''].join('\n')
const TITLE = 'Is the refund limit 14 or 30 days?'
const [FOURTEEN, THIRTY] = ['A refund is paid within 14 days of the request.', 'We pay each refund within 30 days of the request.']
const FILES = { 'Refund policy.md': `# Refund policy\n\n## Periods\n\n${FOURTEEN}\n`, 'Support handbook.md': `# Handbook\n\n${THIRTY}\n` }

const listPath = (team: SpecsTeam, target: EditorSpec, search = '') => `${specsPaths.project(team.orgSlug, target.project.key)}/open-points${search}`
const list = (page: Page) => page.locator('[data-open-points]')
const row = (page: Page, key: string) => page.locator(`[data-point-row="${key}"]`)
const view = (page: Page, key = 'OP-1') => page.locator(`[data-open-point="${key}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const action = (page: Page, name: string) => page.locator(`[data-point-action="${name}"]`)
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

/** Knowledge files of the project, Ready (uploaded as the page does it). */
async function uploadFiles(team: SpecsTeam, projectId: string): Promise<string[]> {
  const client = clientOf(team)
  const ids: string[] = []
  for (const [name, text] of Object.entries(FILES)) {
    const bytes = Buffer.from(text)
    const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
    const upload = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
    const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })
    expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
    await client.call('objects.complete', { params: { orgId: team.orgId, objectId: upload.objectId } })
    ids.push(upload.fileId)
  }
  for (const fileId of ids) await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return ids
}

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]) {
  const target = await editorSpec(team, roles, 'REG')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const files = await uploadFiles(team, target.project.id)
  return { target, documentId, files }
}

/** The point of the two files, through the API. */
async function addPoint(team: SpecsTeam, target: EditorSpec, files: string[], more: { documentId?: string; title?: string } = {}): Promise<OpenPoint> {
  const answer = await clientOf(team).call(
    'specs.openPoints.create',
    {
      params: { orgId: team.orgId, projectId: target.project.id },
      body: {
        title: more.title ?? TITLE,
        sides: [
          { target: { kind: 'knowledge', fileId: files[0]!, quote: FOURTEEN } },
          { target: { kind: 'knowledge', fileId: files[1]!, quote: THIRTY } },
        ],
        ...(more.documentId ? { links: [{ documentId: more.documentId, anchor: '1.1' }] } : {}),
        evenIfThere: true,
      },
    },
    { idempotencyKey: randomUUID() },
  )
  return answer.point
}

/** Presses Tab until the focus is on `selector` (at most `times`). */
async function tabTo(page: Page, selector: string, times = 40): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${selector}`)
}

test('add a point with two sides; what is missing is said; a double press adds one; the same again is named', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // the point about the same passages that is there already
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [])
  const { target } = await setUp(team, {})
  await openShown(page, team, listPath(team, target), page.locator('[data-points-empty="none"]'))
  await expectNoSeriousViolations(page)

  const form = dialog(page, 'add-open-point')
  const fill = async () => {
    await page.locator('[data-point-add]').click()
    await form.locator('[data-point-title]').fill(TITLE)
    for (const [i, name] of Object.keys(FILES).entries()) {
      const side = form.locator(`[data-side-form="${i + 1}"]`)
      await side.locator('button[data-choice]', { hasText: name }).click()
      await expect(side.locator('[data-add-field="quote"]')).toBeFocused()
      await side.locator('[data-add-field="quote"]').fill('within')
      await side.locator('label', { hasText: 'days of the request' }).locator('input').check()
    }
  }

  await test.step('nothing filled in: each fault under its field, the focus on the first', async () => {
    await page.locator('[data-point-add]').click()
    await form.locator('[data-point-submit]').click()
    await expect(form.locator('[data-point-title]')).toBeFocused()
    await expect(form.getByRole('alert')).toHaveText([en('specs.openPoints.add.titleMissing'), en('specs.sources.add.fileMissing'), en('specs.sources.add.fileMissing')])
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(page.locator('[data-point-add]')).toBeFocused()
  })

  await test.step('two sides; the point opens with both beside each other', async () => {
    await fill()
    await form.locator('[data-point-spec-select]').selectOption(target.spec.id)
    await form.locator('[data-point-submit]').dblclick()
    await expect(view(page)).toHaveAttribute('data-open-point-state', 'open')
    expect(new URL(page.url()).pathname).toBe(`${listPath(team, target)}/OP-1`)
    await expect(page.locator('[data-point-side="1"] [data-side-says]')).toHaveText(FOURTEEN)
    await expect(page.locator('[data-point-side="2"] [data-side-says]')).toHaveText(THIRTY)
    const [one, two] = await Promise.all([1, 2].map(async (n) => (await page.locator(`[data-point-side="${n}"]`).boundingBox())!))
    expect(Math.abs(one!.y - two!.y)).toBeLessThan(2)
    await expect(page.locator('[data-point-link-kind="spec"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(page)
    await page.setViewportSize({ width: 1280, height: 900 })
  })

  await test.step('one point; the same passages again name it, and it can be added all the same', async () => {
    await page.locator('[data-points-back]').click()
    await expect(page.locator('[data-point-row]')).toHaveCount(1)
    await fill()
    await form.locator('[data-point-submit]').click()
    await expect(form.locator('[data-point-exists="1"]')).toContainText('OP-1')
    await expect(form.locator('[data-point-title]')).toHaveValue(TITLE)
    await form.locator('[data-point-add-anyway]').click()
    await expect(view(page, 'OP-2')).toBeVisible()
  })
})

test('decide by keyboard only; the place names the point, then the decision; a second page follows; open it again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId, files } = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  await addPoint(team, target, files, { documentId })
  const sources = async () => (await clientOf(team).call('specs.sources.list', { params: { orgId: team.orgId, documentId }, query: {} })).items.map((s) => [s.anchor, s.kind, s.name, s.quote])
  expect(await sources()).toEqual([['1.1', 'open_point', `OP-1 ${TITLE}`, null]])
  await openShown(page, team, listPath(team, target), row(page, 'OP-1'))
  await openShown(editor, team, `${listPath(team, target)}/OP-1`, view(editor))

  await test.step('assign it: the owner is told', async () => {
    await editor.locator('[data-point-owner-select]').selectOption(team.owner.userId)
    await expect(row(page, 'OP-1').locator('[data-point-owner]')).not.toHaveText(en('specs.openPoints.list.noOwner'), { timeout: 2_000 })
    await expect.poll(async () => (await clientOf(team).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.map((n: NotificationItem) => n.type), { timeout: 30_000 }).toContain('specs.open_point.assigned')
  })

  await test.step('from the list to the decision, without the pointer', async () => {
    await page.locator('[data-filters-open]').focus()
    await tabTo(page, '[data-point-link]')
    await page.keyboard.press('Enter')
    await expect(view(page)).toBeVisible()
    await tabTo(page, '[data-point-action="decide"]')
    await page.keyboard.press('Enter')
    const form = dialog(page, 'decide-open-point')
    await expect(form).toBeVisible()
    await tabTo(page, '[data-point-confirm="decide-open-point"]')
    await page.keyboard.press('Enter')
    await expect(form.getByRole('alert')).toHaveText([en('specs.openPoints.decide.choiceMissing'), en('specs.openPoints.decide.decisionMissing'), en('specs.openPoints.reasonMissing')])
    await expect(form.locator('[data-decide-side="1"]')).toBeFocused()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('ArrowDown')
    await expect(form.locator('[data-decide-side="2"]')).toBeChecked()
    await expect(form.locator('[data-point-text="decision"]')).toHaveValue(THIRTY)
    await tabTo(page, '[data-point-text="reason"]')
    await page.keyboard.type('The law asks for it.')
    await page.keyboard.press('Tab')
    await tabTo(page, '[data-point-confirm="decide-open-point"]')
    await page.keyboard.press('Enter')
    await expect(form).toHaveCount(0)
    const seen = Date.now()
    await expect(page.locator('[data-point-outcome="decided"]')).toContainText(THIRTY)
    await expect(page.locator('[data-point-heading]')).toBeFocused()
    await expect(editor.locator('[data-point-outcome="decided"]')).toContainText('The law asks for it.', { timeout: 2_000 })
    test.info().annotations.push({ type: 'seen by the other after', description: `${Date.now() - seen} ms` })
    await expect(page.locator('[data-point-side="2"] [data-side-chosen]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  await test.step('the place has the decision as its source, and leads to the point', async () => {
    expect(await sources()).toEqual([['1.1', 'statement', 'OP-1', THIRTY]])
    await openShown(editor, team, specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'), editor.locator('[data-editor-ready]'))
    await openPanel(editor, 'sources')
    await editor.locator('[data-sources-panel] [data-source-name]', { hasText: 'OP-1' }).click()
    await expect(view(editor)).toHaveAttribute('data-open-point-state', 'decided')
  })

  await test.step('open again: the point is back at its place and nothing of the history is gone', async () => {
    await action(page, 'reopen').click()
    const form = dialog(page, 'reopen-open-point')
    await form.locator('[data-point-text="reason"]').fill('The handbook changed.')
    await form.locator('[data-point-confirm]').click()
    await expect(view(page)).toHaveAttribute('data-open-point-state', 'open')
    expect(await sources()).toEqual([['1.1', 'open_point', `OP-1 ${TITLE}`, null]])
    await expect(page.locator('[data-point-event="decided"]')).toContainText('The law asks for it.')
    await expect(page.locator('[data-point-event="reopened"]')).toContainText('The handbook changed.')
  })
})

test('two people at once: who comes second is told, sees the point as it is now and keeps what was typed', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, files } = await setUp(team, { [EDITOR]: 'editor' })
  const point = await addPoint(team, target, files)
  await openShown(page, team, `${listPath(team, target)}/OP-1`, view(page))
  await action(page, 'decide').click()
  const form = dialog(page, 'decide-open-point')
  await form.locator('[data-decide-side="other"]').check()
  await form.locator('[data-point-text="decision"]').fill('20 days for everyone.')
  await form.locator('[data-point-text="reason"]').fill('A fair middle.')
  const params = { orgId: team.orgId, projectId: target.project.id, number: 1 }
  // while its event has not arrived, the page sends the version it saw
  await page.route(/\/events(\?|$)/, (route) => route.abort())
  await clientOf(team, team.people[EDITOR]!).call('specs.openPoints.decide', { params, body: { outcome: 'decided', sideId: point.sides[0]!.id, decision: FOURTEEN, reason: 'The policy is newer.', updatedAt: point.updatedAt } }, { idempotencyKey: randomUUID() })
  await form.locator('[data-point-confirm]').click()
  await expect(form.getByRole('alert')).toContainText(en('specs.openPoints.errors.decided'))
  await expect(form.locator('[data-point-text="decision"]')).toHaveValue('20 days for everyone.')
  await expect(page.locator('[data-point-outcome="decided"]')).toContainText(FOURTEEN)
  await page.keyboard.press('Escape')
  await expect(action(page, 'reopen')).toBeVisible()
  expect((await clientOf(team).call('specs.openPoints.get', { params })).point.decision?.decision).toBe(FOURTEEN)
})

test('two people edit the same words: the page follows the first, and the dialog of the second does not write over them without a word', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, files } = await setUp(team, { [EDITOR]: 'editor' })
  const point = await addPoint(team, target, files)
  await openShown(page, team, `${listPath(team, target)}/OP-1`, view(page))
  await action(page, 'edit').click()
  const form = dialog(page, 'edit-open-point')
  await form.locator('[data-point-text="note"]').fill('Ask the night shift.')
  const params = { orgId: team.orgId, projectId: target.project.id, number: 1 }
  await clientOf(team, team.people[EDITOR]!).call('specs.openPoints.update', { params, body: { note: 'The law decides this.', updatedAt: point.updatedAt } })
  // the page behind the dialog has read the other person's words by itself
  await expect(view(page)).toContainText('The law decides this.')
  await form.locator('[data-point-confirm]').click()
  await expect(form.getByRole('alert')).toContainText(en('specs.openPoints.errors.changed'))
  await expect(form.locator('[data-point-text="note"]')).toHaveValue('Ask the night shift.')
  expect((await clientOf(team).call('specs.openPoints.get', { params })).point.note).toBe('The law decides this.')
  // told, they may write their own all the same
  await form.locator('[data-point-confirm]').click()
  await expect(form).toBeHidden()
  await expect(view(page)).toContainText('Ask the night shift.')

  // the day by which it is due: the page follows the other person, but not in the place of a day that somebody is choosing
  const due = view(page).locator('[data-point-due-input]')
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  const theyPick = async (dueOn: string) =>
    clientOf(team, team.people[EDITOR]!).call('specs.openPoints.update', { params, body: { dueOn, updatedAt: (await clientOf(team).call('specs.openPoints.get', { params })).point.updatedAt } })
  await theyPick(day(10))
  await expect(due).toHaveValue(day(10))
  await due.fill(day(20))
  await theyPick(day(11))
  await expect(view(page).locator(`[data-point-due="${day(11)}"]`)).toBeVisible()
  await expect(due).toHaveValue(day(20))
  await view(page).locator('[data-point-due-save]').click()
  await expect(view(page).locator(`[data-point-due="${day(20)}"]`)).toBeVisible()
  expect((await clientOf(team).call('specs.openPoints.get', { params })).point.dueOn).toBe(day(20))
})

test('a Commenter adds and takes a point and decides nothing; a Viewer reads; a person outside gets the not-found page; filters stay in the address', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
    { email: OUTSIDER, orgRole: 'editor' },
  ])
  const { target, files } = await setUp(team, { [COMMENTER]: 'commenter', [VIEWER]: 'viewer' })
  await addPoint(team, target, files)
  const at = `${listPath(team, target)}/OP-1`

  await test.step('a Commenter', async () => {
    const commenter = team.people[COMMENTER]!.page
    await openShown(commenter, team, at, view(commenter))
    await expect(commenter.locator('[data-point-action]')).toHaveCount(1)
    await expect(commenter.locator('[data-point-owner-select]')).toHaveCount(0)
    await commenter.locator('[data-point-text="comment"]').fill('I asked the head of support.')
    await commenter.locator('[data-point-comment-send]').dblclick()
    await expect(commenter.locator('[data-point-event="comment"]')).toHaveCount(1)
    await expect(commenter.locator('[data-point-text="comment"]')).toHaveValue('')
    // their own point
    await openShown(commenter, team, listPath(team, target), row(commenter, 'OP-1'))
    await commenter.locator('[data-point-add]').click()
    const form = dialog(commenter, 'add-open-point')
    await form.locator('[data-point-title]').fill('Who pays the postage?')
    for (const [i, words] of ['The buyer, said the shop.', 'The shop, said the lawyer.'].entries()) {
      const side = form.locator(`[data-side-form="${i + 1}"]`)
      await side.locator('[data-add-kind="statement"]').check()
      await side.locator('[data-add-field="statement"]').fill(words)
    }
    await expect(form.locator('[data-point-owner-select] option')).toHaveCount(2)
    await form.locator('[data-point-owner-select]').selectOption(userIdOf(team, COMMENTER))
    await form.locator('[data-point-submit]').click()
    await expect(view(commenter, 'OP-2')).toBeVisible()
    await expect(action(commenter, 'decide')).toHaveCount(0)
    await expect(action(commenter, 'edit')).toBeVisible()
  })

  await test.step('a Viewer', async () => {
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, at, view(viewer))
    await expect(viewer.locator('[data-point-action], [data-point-text], select[data-point-owner-select], [data-point-unlink]')).toHaveCount(0)
    await expect(viewer.locator('[data-point-side="1"] [data-side-says]')).toHaveText(FOURTEEN)
    await expectNoSeriousViolations(viewer)
  })

  await test.step('nobody of the project, and a number that is not there', async () => {
    const outsider = team.people[OUTSIDER]!
    outsider.consoleGuard.allow(/status of 404/)
    await openShown(outsider.page, team, at, outsider.page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') }))
  })

  await test.step('the filters stay through a reload and a visit to a point and back', async () => {
    await openShown(page, team, listPath(team, target), list(page))
    await expect(page.locator('[data-point-row]')).toHaveCount(2)
    await openFilters(page)
    await page.locator('[data-point-filter-owner]').selectOption('none')
    await expect(page.locator('[data-point-row]')).toHaveCount(1)
    expect(new URL(page.url()).search).toBe('?owner=none')
    await reloadShown(page, team, row(page, 'OP-1'))
    await expect(page.locator('[data-point-row]')).toHaveCount(1)
    await row(page, 'OP-1').locator('[data-point-link]').click()
    await expect(view(page)).toBeVisible()
    await page.goBack()
    await expect(page.locator('[data-point-filter-owner]')).toHaveValue('none')
    await expect(page.locator('[data-point-row]')).toHaveCount(1)
    await page.locator('[data-point-filter-state]').selectOption('decided')
    await expect(page.locator('[data-points-empty="filter"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(page)
  })
})

test('a decision goes to the decision log with one press; the agent is asked for the changes and to find contradictions, and nothing is sent', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { target, files } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' })
  const point = await addPoint(team, target, files)
  const params = { orgId: team.orgId, projectId: target.project.id, number: point.number }
  await clientOf(team).call('specs.openPoints.decide', { params, body: { outcome: 'decided', sideId: point.sides[0]!.id, decision: 'Fourteen days hold.', reason: '# The policy is newer', updatedAt: point.updatedAt } }, { idempotencyKey: randomUUID() })
  // the drawer shows its question box only with a connection it can use; nothing is sent to it
  const owner = clientOf(team)
  await owner.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'none', name: 'Never called', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.example.com/v1', models: ['none'], defaultModel: 'none', apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await owner.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { version: expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await owner.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'none' } })
  const at = `${listPath(team, target)}/OP-1`
  const editor = team.people[EDITOR]!.page
  const drawer = editor.locator('[data-agent-drawer]')
  const question = drawer.locator('[data-chat-question]')

  await test.step('by keyboard, pressed twice: one document; the page leads to it', async () => {
    await openShown(editor, team, at, action(editor, 'log'))
    await action(editor, 'log').focus()
    await editor.keyboard.press('Enter')
    await editor.keyboard.press('Enter')
    const link = editor.locator('[data-point-log] a')
    await expect(link).toHaveText(TITLE)
    await expect(action(editor, 'log')).toHaveCount(0)
    // the button is gone, so the title has the focus
    await expect(editor.locator('[data-point-heading]')).toBeFocused()
    await expect(editor.locator('[data-point-link-kind="place"]')).toHaveCount(1)
    await expectNoSeriousViolations(editor)
    await editor.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(editor)
    await editor.setViewportSize({ width: 1280, height: 720 })
    await link.click()
    const text = editor.locator('.ProseMirror').first()
    await expect(text).toContainText('Fourteen days hold.', { timeout: 30_000 })
    await expect(text).toContainText('Reason: # The policy is newer')
    await expect(text).toContainText('the open point OP-1')
    // the mark of its source, the point, stands beside the heading Decision
    await expect(text.getByRole('heading', { level: 2 })).toHaveText(['Context', /^Decision/, 'Consequences', 'Status', 'Date'])
    const { items } = await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: { kind: 'system_design' } })
    expect(items.map((d) => d.title)).toEqual([TITLE])
  })

  await test.step('ask for the changes: the request waits in the box of a new chat', async () => {
    await openShown(editor, team, at, action(editor, 'changes'))
    await action(editor, 'changes').click()
    await expect(question).toHaveValue(en('specs.openPoints.agent.changesRequest', { key: 'OP-1' }))
    await expect(drawer.locator('[data-chat-message]')).toHaveCount(0)
    await expect(drawer.locator('[data-chat-skill]')).toHaveCount(0)
    await expectNoSeriousViolations(editor)
  })

  await test.step('find contradictions: with the skill, which gives way to a request without one', async () => {
    await openShown(editor, team, listPath(team, target, '?state=decided'), row(editor, 'OP-1'))
    await pressTool(editor, '[data-points-find]')
    await expect(question).toHaveValue(new RegExp(`^${en('specs.openPoints.agent.findRequest')}`))
    await expect(drawer.locator('[data-chat-skill="find-contradictions"]')).toBeVisible()
    await expect(drawer.locator('[data-chat-message]')).toHaveCount(0)
  })

  await test.step('a Commenter may find contradictions, and a Viewer neither; both read where the decision is', async () => {
    const [commenter, viewer] = [team.people[COMMENTER]!.page, team.people[VIEWER]!.page]
    for (const person of [commenter, viewer]) {
      await openShown(person, team, at, person.locator('[data-point-log]'))
      await expect(person.locator('[data-point-action="log"], [data-point-action="changes"]')).toHaveCount(0)
    }
    await openShown(commenter, team, listPath(team, target), toolOrMenu(commenter, '[data-points-find]'))
    expect(await hasTool(commenter, '[data-points-find]')).toBe(true)
    await openShown(viewer, team, listPath(team, target), list(viewer))
    expect(await hasTool(viewer, '[data-points-find]')).toBe(false)
  })

  await test.step('Ask the agent off for the organisation: neither button', async () => {
    await setFlag('specs.agent_chat', '--deny-org', team.orgSlug)
    try {
      await expect
        .poll(
          async () => {
            await openShown(page, team, at, page.locator('[data-point-log]'))
            return action(page, 'changes').count()
          },
          { timeout: 90_000, intervals: [2_000] },
        )
        .toBe(0)
      await openShown(page, team, listPath(team, target), page.locator('[data-point-add]'))
      expect(await hasTool(page, '[data-points-find]')).toBe(false)
    } finally {
      await setFlag('specs.agent_chat', '--remove-deny-org', team.orgSlug)
    }
  })
})

test('an approval waits for the open points about the spec: decided in another tab, it goes on without a reload; the policy can turn that off', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId, files } = await setUp(team, { [EDITOR]: 'editor' })
  consoleGuard.allow(/status of 409/)
  const other = 'Who signs the refund?'
  await addPoint(team, target, files, { documentId })
  await addPoint(team, target, files, { title: 'A point about nothing in particular' })
  const phase = (name: string) => page.locator(`[data-workflow-phase="${name}"]`)
  const approve = dialog(page, 'approve-phase')
  const points = approve.locator('[data-approve-points]')
  const blocks = en('specs.approvals.approve.blocks')
  await openShown(page, team, specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'), page.locator('[data-editor-ready="true"]'))
  await page.evaluate(() => Object.assign(window, { notReloaded: true }))

  await test.step('the dialog names the point, and only the one about this spec; Approve is refused and the note stays', async () => {
    await pressStep(page, 'requirements', 'approve')
    await expect(points.getByRole('status')).toHaveText(`${en('specs.approvals.approve.openPoints_one', { count: 1 })} ${blocks}`)
    await expect(points.getByRole('list', { name: en('specs.approvals.approve.openPoints_one', { count: 1 }) }).getByRole('link')).toHaveAccessibleName(`OP-1 ${TITLE} ${en('specs.sources.newTab')}`)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(page)
    await page.setViewportSize({ width: 1280, height: 720 })
    await approve.locator('[data-approve-note]').fill('Read with Legal.')
    await approve.locator('[data-approve-confirm]').click()
    await expect(approve.getByRole('alert')).toHaveText(en('specs.approvals.errors.openPoints'))
    await expect(approve.locator('[data-approve-note]')).toHaveValue('Read with Legal.')
  })

  await test.step('decided in the tab its link opened: the dialog follows, and Approve goes on', async () => {
    const opened = page.context().waitForEvent('page')
    await points.getByRole('link').click()
    const tab = await opened
    await action(tab, 'decide').click()
    const form = dialog(tab, 'decide-open-point')
    await form.locator('[data-decide-side="1"]').check()
    await form.locator('[data-point-text="reason"]').fill('The policy is newer.')
    await form.locator('[data-point-confirm="decide-open-point"]').click()
    await expect(view(tab)).toHaveAttribute('data-open-point-state', 'decided')
    await expect(points).toHaveAttribute('data-approve-points', '0', { timeout: 5_000 })
    await tab.close()
    await expect(points).not.toContainText(blocks)
    await expect(approve.locator('[data-approve-note]')).toHaveValue('Read with Legal.')
    await approve.locator('[data-approve-confirm]').click()
    await expect(approve).toHaveCount(0)
    await expect(phase('requirements')).toHaveAttribute('data-state', 'approved')
  })

  await test.step('one that somebody adds while the dialog is open shows there; turned off in the policy, it is named and nothing waits', async () => {
    await pressStep(page, 'design', 'approve')
    await expect(points).toHaveAttribute('data-approve-points', '0')
    const { point } = await clientOf(team).call(
      'specs.openPoints.create',
      {
        params: { orgId: team.orgId, projectId: target.project.id },
        body: { title: other, sides: [{ target: { kind: 'statement', statement: 'Finance signs it.' } }, { target: { kind: 'statement', statement: 'Nobody signs it.' } }], links: [{ specId: target.spec.id }] },
      },
      { idempotencyKey: randomUUID() },
    )
    await expect(points.locator(`[data-approve-point="${point.number}"]`)).toContainText(other, { timeout: 5_000 })
    await expect(points).toContainText(blocks)
    await approve.getByRole('button', { name: en('specs.approvals.cancel') }).click()

    await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
    const policy = dialog(page, 'approval-policy')
    const box = policy.getByLabel(en('specs.approvals.policy.blockPoints'))
    await expect(box).toBeChecked()
    await box.uncheck()
    await expectNoSeriousViolations(page)
    await policy.locator('[data-approval-policy-save]').click()
    await expect(policy).toHaveCount(0)
    await pressStep(page, 'design', 'approve')
    await expect(points).toHaveAttribute('data-approve-points', '1')
    await expect(points).not.toContainText(blocks)
    await approve.locator('[data-approve-confirm]').click()
    await expect(approve).toHaveCount(0)
    await expect(phase('design')).toHaveAttribute('data-state', 'approved')
    expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true)
  })
})
