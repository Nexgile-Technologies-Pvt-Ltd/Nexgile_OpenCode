/**
 * TRC-2.2 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): what happens after a file that
 * requirements quote gets a new version.
 *
 * - The page "Sources to check": three places of an approved document with the words before and now; a sentence of the
 *   file that nobody quotes changed too, and is not there. All of it by keyboard alone: "Still right" with a note, the
 *   agent asked for a change (nothing is sent), the phase reopened and the document opened at the place, a source whose
 *   passage is gone taken away. axe and 320 px.
 * - The workflow bar and the Approve dialog count what changed, and the policy keeps the phase from being approved until
 *   somebody looked; who keeps the file is asked from the list (TRC-5); "Still right" in the Sources tab, seen at once on
 *   a second person's page. The two versions beside each other on the Knowledge page.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { SourcesToCheck } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { panel, showVersions } from './support/knowledge-page.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** The file is read, then the job that compares it with the requirements runs (every 15 seconds). */
const FOUND_MS = 90_000

const FILE_NAME = 'Refund policy.md'
const PERIOD = 'A refund is asked for within 14 days of the purchase.'
const GIFT = 'A gift is refunded to the giver, never to the person who got it.'
const PAID = 'Shipping is paid back in full.'
const policy = (...sentences: string[]) => `# Refund policy\n\n${sentences.join('\n\n')}\n\n## Opening hours\n\nThe shop is open from ${sentences.length === 3 ? 'nine' : 'ten'} to six.\n`
const BEFORE = policy(PERIOD, GIFT, PAID)
const PERIOD_NOW = PERIOD.replace('14', '7')
const GIFT_NOW = GIFT.replace('to the giver, never to', 'as a voucher to the giver, never to')

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Refunds of the shop.', '',
  '### Requirement 1: Refunds', '', '**User Story:** As a buyer, I want my money back, so that I can order again.', '', '#### Acceptance Criteria', '',
  '1. WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.',
  '2. WHEN the order is a gift THE SYSTEM SHALL pay the refund to the giver.',
  '3. WHEN a refund is paid THE SYSTEM SHALL pay the shipping back too.', '',
].join('\n')

const entries = (page: Page) => page.locator('[data-check-source]')
const entry = (page: Page, criterion: string) => entries(page).filter({ has: page.locator('[data-check-place]', { hasText: `Criterion ${criterion}` }) })
const action = (row: Locator, name: string) => row.locator(`[data-check-action="${name}"]`)
const said = (page: Page) => page.locator('[data-check-said]')
const pagePath = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.project(team.orgSlug, target.project.key)}/sources-to-check`
const listed = (page: Page) => page.locator('[data-sources-to-check-page]')

async function press(target: Locator): Promise<void> {
  // a button is off while the row's last change is still saved: a key pressed then does nothing
  await expect(target).toBeEnabled()
  await target.focus()
  await target.press('Enter')
}

async function narrow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** The policy as a knowledge file of the project, Ready; the same name again is its next version. */
async function upload(team: SpecsTeam, projectId: string, text: string, version: number): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name: FILE_NAME, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const made = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(made.url, { method: 'PUT', headers: made.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  const read = async () => {
    const { file } = await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })
    return `${file.status} ${file.currentVersion}`
  }
  await expect.poll(read, { timeout: 60_000, intervals: [500] }).toBe(`ready ${version}`)
  return made.fileId
}

const toCheck = (team: SpecsTeam, projectId: string): Promise<SourcesToCheck> => clientOf(team).call('specs.sources.toCheck', { params: { orgId: team.orgId, projectId }, query: {} })

/** A spec whose criteria quote the policy: each of `quotes` for the criterion of its place in the list. */
async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1], quotes: string[]): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles, 'STC')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const fileId = await upload(team, target.project.id, BEFORE, 1)
  for (const [i, quote] of quotes.entries()) await clientOf(team).call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: `1.${i + 1}`, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })
  return { target, documentId }
}

async function approveRequirements(team: SpecsTeam, target: EditorSpec): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId, specId: target.spec.id }
  const { revision } = (await client.call('specs.approvals.get', { params })).phases.find((p) => p.phase === 'requirements')!
  await client.call('specs.phases.approve', { params: { ...params, phase: 'requirements' }, body: { revision: revision! } })
}

test('three sources changed: still right with a note, the agent asked, reopened at the place, one taken away, all by keyboard', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId } = await setUp(team, { [VIEWER]: 'viewer' }, [PERIOD, GIFT, PAID])
  await approveRequirements(team, target)
  await openShown(page, team, pagePath(team, target), listed(page))
  await expect(page.locator('[data-check-empty]')).toContainText('Nothing to check.')

  // the third sentence is gone, and the opening hours changed, which nobody quotes
  await upload(team, target.project.id, policy(PERIOD_NOW, GIFT_NOW), 2)
  await expect.poll(async () => (await toCheck(team, target.project.id)).counts, { timeout: FOUND_MS, intervals: [1_000] }).toEqual({ all: 3, approved: 3, hidden: 0 })

  // the open page has them without a reload
  await expect(entries(page)).toHaveCount(3)
  await expect(page.locator('[data-check-counts]')).toHaveText('3 sources changed, were withdrawn, or end. 3 are in approved documents.')
  const first = entry(page, '1.1')
  await expect(first.locator('[data-check-state]')).toHaveText('Approved')
  await expect(first.locator('[data-source-passage="was"]')).toContainText(PERIOD)
  await expect(first.locator('[data-source-passage="was"] del')).toHaveText('14')
  await expect(first.locator('[data-source-passage="now"]')).toContainText(PERIOD_NOW)
  await expect(first.locator('[data-source-passage="now"] ins')).toHaveText('7')
  await expect(entry(page, '1.3')).toContainText('this passage is no longer in the file')
  await expect(listed(page)).not.toContainText('The shop is open')
  await expectNoSeriousViolations(page)
  await narrow(page)

  await test.step('somebody who only reads sees the same and has no button', async () => {
    const reader = team.people[VIEWER]!.page
    await openShown(reader, team, pagePath(team, target), entries(reader).first())
    await expect(entries(reader)).toHaveCount(3)
    await expect(reader.locator('[data-check-action]')).toHaveCount(0)
  })

  await test.step('still right, with a note', async () => {
    await press(action(first, 'confirm'))
    const dialog = page.locator('[data-settings-dialog="source-still-right"]')
    await expect(dialog.locator('[data-check-note]')).toBeFocused()
    await expectNoSeriousViolations(page)
    await page.keyboard.type('The team agreed to stay at 14 days.')
    await press(dialog.locator('[data-check-confirm]'))
    await expect(dialog).toHaveCount(0)
    await expect(said(page)).toHaveText('Criterion 1.1 is still right, and rests on what the source says now.')
    await expect(said(page)).toBeFocused()
    await expect(entry(page, '1.1')).toHaveCount(0)
    await expect(page.locator('[data-check-counts]')).toHaveText('2 sources changed, were withdrawn, or end. 2 are in approved documents.')
    await expect(entries(team.people[VIEWER]!.page)).toHaveCount(2)
  })

  await test.step('the agent is asked in a new chat, and nothing is sent', async () => {
    let sends = 0
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/agent-chats(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname)) sends++
    })
    await press(action(entry(page, '1.2'), 'suggest'))
    const drawer = page.locator('[data-agent-drawer]')
    await expect(drawer).toBeVisible()
    await expectNoSeriousViolations(page)
    expect(sends).toBe(0)
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(action(entry(page, '1.2'), 'suggest')).toBeFocused()
  })

  await test.step('reopened, and the document opens at the place with both passages', async () => {
    await press(action(entry(page, '1.2'), 'reopen'))
    const dialog = page.locator('[data-settings-dialog="reopen-phase"]')
    await expect(dialog.locator('[data-reopen-reason]')).toBeFocused()
    await page.keyboard.type('Gifts are refunded as a voucher now.')
    await press(dialog.locator('[data-reopen-confirm]'))
    await expect(page).toHaveURL(/\/requirements\?place=1\.2$/)
    const heading = page.locator('[data-source-group="1.2"]')
    await expect(heading).toBeFocused()
    await expect(page.locator('[data-sources-panel] li').filter({ has: heading }).locator('[data-source-passage="now"]')).toContainText(GIFT_NOW)
    await expectNoSeriousViolations(page)
  })

  await test.step('a passage that is gone: its source is taken away', async () => {
    await openShown(page, team, pagePath(team, target), entries(page).first())
    const gone = entry(page, '1.3')
    await expect(gone.locator('[data-check-state]')).toHaveText('Draft')
    await expect(action(gone, 'confirm')).toHaveCount(0)
    await press(action(gone, 'remove'))
    const dialog = page.locator('[data-settings-dialog="remove-source"]')
    await expect(dialog).toBeVisible()
    await press(dialog.getByRole('button', { name: en('specs.sources.remove') }))
    await expect(said(page)).toHaveText(en('specs.sources.removed'))
    await expect(said(page)).toBeFocused()
    await expect(entries(page)).toHaveCount(1)
    expect((await toCheck(team, target.project.id)).counts).toEqual({ all: 1, approved: 0, hidden: 0 })
  })

  await test.step('a suggestion for its place is accepted, and the open list shows the new words', async () => {
    const client = clientOf(team)
    const { id } = await client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: 'pay the refund to the giver.' } }, text: 'give the giver a voucher.' } })
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: id } })
    await expect(entry(page, '1.2')).toContainText('give the giver a voucher.')
  })
})

test('the bar and the dialog count what changed, the policy blocks until somebody looked, and a second page sees it; two versions compared', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' }, [PERIOD])
  await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: target.spec.id }, body: { blockOnChangedSources: true } })
  await upload(team, target.project.id, policy(PERIOD_NOW, GIFT, PAID), 2)
  await expect.poll(async () => (await toCheck(team, target.project.id)).counts.all, { timeout: FOUND_MS, intervals: [1_000] }).toBe(1)

  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, pagePath(team, target), entries(editor))
  await test.step('TRC-5: who keeps the file is asked from here; the entry stays, and the open question is shown instead of a second one', async () => {
    const question = editor.locator('[data-settings-dialog="ask-owner"]')
    const ask = action(entries(editor), 'ask')
    await expect(ask).toHaveAccessibleName(/^Ask the owner: .*Criterion 1\.1$/)
    await press(ask)
    await expect(question.locator('[data-question-why]')).toBeVisible()
    await expect(question.locator('[data-question-text]')).toBeFocused()
    await expectNoSeriousViolations(editor)
    await narrow(editor)
    await editor.keyboard.type('Why only 7 days now?')
    await press(question.locator('[data-question-send]'))
    await expect(question).toHaveCount(0)
    await expect(said(editor)).toHaveText(/^.+ was asked\. The answer will be a reply to the comment\.$/)
    await expect(said(editor)).toBeFocused()
    await expect(entries(editor)).toHaveCount(1)
    await press(ask)
    await expect(question.locator('[data-question-open]')).toContainText('and it waits for an answer.')
    await press(question.getByRole('link', { name: en('specs.sourceQuestions.show') }))
    await expect(editor.locator('[data-comment-thread-view]').getByText('Why only 7 days now?')).toBeVisible()
    await openShown(editor, team, pagePath(team, target), entries(editor))
  })
  await openDocument(page, team, target, 'requirements')
  const bar = page.locator('[data-workflow-phase="requirements"]')
  await expect(bar.locator('[data-step-changed-sources="1"]')).toHaveText('1 source to check')
  await expect(bar.locator('[data-step-changed-sources] a')).toHaveAttribute('href', `${pagePath(team, target)}?document=${documentId}`)

  await pressStep(page, 'requirements', 'approve')
  const dialog = page.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog.locator('[data-approve-changed-sources="1"]')).toContainText('1 source changed, was withdrawn, or ends, and nobody has looked at it since.')
  await expectNoSeriousViolations(page)
  consoleGuard.allow(/\/phases\/requirements\/approve$/)
  await dialog.locator('[data-approve-confirm]').click()
  await expect(dialog.getByRole('alert')).toContainText('Check them before approving.')
  await page.keyboard.press('Escape')

  await openPanel(page, 'sources')
  const source = page.locator('[data-sources-panel] [data-source-kind="knowledge"]')
  await expect(source.locator('[data-source-passage="now"]')).toContainText(PERIOD_NOW)
  await expectNoSeriousViolations(page)
  await press(source.locator('[data-source-still-right]'))
  await expect(source.locator('[data-source-change]')).toHaveCount(0)
  await expect(source.locator('[data-source-confirmed]')).toContainText('said that it is still right')
  await expect(source.locator('[data-source-quote]')).toHaveText(PERIOD_NOW)
  await expect(entries(editor)).toHaveCount(0)
  await expect(editor.locator('[data-check-empty]')).toBeVisible()
  await expect(bar.locator('[data-step-changed-sources]')).toHaveCount(0)

  await pressStep(page, 'requirements', 'approve')
  await expect(dialog.locator('[data-approve-changed-sources]')).toHaveCount(0)
  await dialog.locator('[data-approve-confirm]').click()
  await expect(bar).toHaveAttribute('data-state', 'approved')

  await test.step('version 1 beside version 2 on the Knowledge page', async () => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/knowledge`, panel(page))
    const file = await showVersions(page, FILE_NAME)
    await expect(file.locator('[data-knowledge-version-compare="2"]')).toHaveCount(0)
    await press(file.locator('[data-knowledge-version-compare="1"]'))
    const versions = page.locator('[data-settings-dialog="knowledge-versions"]')
    await expect(versions.locator('[data-knowledge-comparison]')).toContainText('7 days of the purchase')
    await expectNoSeriousViolations(page)
    await narrow(page)
    await press(versions.locator('[data-knowledge-versions-close]'))
    await expect(file.locator('[data-knowledge-version-compare="1"]')).toBeFocused()
  })
})
