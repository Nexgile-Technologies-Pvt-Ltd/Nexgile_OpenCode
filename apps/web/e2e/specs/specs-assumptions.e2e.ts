/**
 * REG-4's assumptions on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - From a chat: five questions that a person skipped are kept with one press (pressed twice) as five assumptions with
 *   the questions as their titles; the page of assumptions lists them, and the chat offers nothing more, also after a reload.
 * - By hand, by keyboard only: a new assumption is given to the spec's author; the place it concerns names it as an
 *   assumption; confirmed, that source says what holds and when. A Commenter changes their own and settles none, a Viewer reads.
 * - Wrong: the page lists the three requirements, the design and the two work items that rest on it and nothing else; the
 *   agent is asked once, its suggestions are linked, and the finished work item gets one follow-up.
 * - Before an approval the dialog counts it and nothing waits, until the approval settings say so; the work item says that
 *   it rests on an assumption, and Run in cloud asks.
 * - Axe on each page and dialog, and 320 px.
 *
 * No agent runs here: the chat's answer and the job are ended as the stack ends them (`support/chat-turns.ts`). What the
 * agent's answer becomes is tested against the database (`open-points-assumptions.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { AgentChatQuestion, OpenPoint } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { unfoldInItem } from './support/item-screen.ts'
import { finishWith, finishWithCard, literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { clientOf, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const TITLE = 'Within how many days may a buyer return a fridge? 返品 🙂'
const FOURTEEN = 'WHEN a buyer returns a fridge within 14 days THE SYSTEM SHALL accept it.'
const REQUIREMENTS = [
  '# Requirements: Returns', '', '## Introduction', '', 'How a buyer sends something back.', '', '## Requirements', '',
  '### Requirement 1: Return a fridge', '', '#### Acceptance Criteria', '', `1. ${FOURTEEN}`, '2. WHEN a buyer asks for the date THE SYSTEM SHALL show the day 14 days after delivery.', '3. WHEN a fridge comes back THE SYSTEM SHALL print a label.', '',
  '### Requirement 2: Refuse a late return', '', '#### Acceptance Criteria', '', '1. IF 14 days are over THEN THE SYSTEM SHALL refuse the return.', '',
].join('\n')
const DESIGN = ['# Design: Returns', '', '## Overview', '', 'Words about nothing in particular.', '', '## The date check', '', 'Compares the day with the limit. Validates: Requirements 1.1, 2.1', '', '## Labels', '', 'Prints. Validates: Requirements 1.3', ''].join('\n')

const listPath = (team: SpecsTeam, target: EditorSpec, search = '') => `${specsPaths.project(team.orgSlug, target.project.key)}/open-points${search}`
const view = (page: Page, key = 'OP-1') => page.locator(`[data-open-point="${key}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const action = (page: Page, name: string) => page.locator(`[data-point-action="${name}"]`)
const rests = (page: Page) => page.locator('[data-rests-on-it]')
/** Axe, and no sideways scroll at 320 px. */
async function wellMade(page: Page): Promise<void> {
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 900 })
}
/** Presses Tab until the focus is on `selector` (at most `times`). */
async function tabTo(page: Page, selector: string, times = 60): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${selector}`)
}

/** A project with a spec about returns: requirements and a design. */
async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<EditorSpec> {
  const target = await editorSpec(team, roles, 'ASM')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await seedDocument(team, target.documents.design!, DESIGN)
  return target
}

/** An assumption of the owner's about these criteria, through the API. */
async function assume(team: SpecsTeam, target: EditorSpec, ...anchors: string[]): Promise<OpenPoint> {
  const body = { kind: 'assumption' as const, title: TITLE, assumed: 'Within 14 days', howToCheck: 'Ask Sales', ifWrong: 'The date check changes', links: anchors.map((anchor) => ({ documentId: target.documents.requirements!, anchor })) }
  return (await clientOf(team).call('specs.openPoints.create', { params: { orgId: team.orgId, projectId: target.project.id }, body }, { idempotencyKey: randomUUID() })).point
}

async function workItem(team: SpecsTeam, target: EditorSpec, title: string, requirementIds: string[], status: 'backlog' | 'in_progress' | 'done' = 'backlog', specId = target.spec.id): Promise<string> {
  return (await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title, specId, requirementIds, status } }, { idempotencyKey: randomUUID() })).key
}

test('five skipped questions of a chat become five assumptions with one press, and only once', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await shareConnection(team, model)
  const target = await setUp(team, { [EDITOR]: 'editor' })
  const { page } = team.people[EDITOR]!
  const client = clientOf(team, team.people[EDITOR]!)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'Help me start.' } }, { idempotencyKey: randomUUID() })
  const QUESTIONS = ['Who are the first buyers?', 'Which countries do we sell in?', 'How long is a return open? 返品 🙂', 'What does a return cost us?', 'Who answers the phone?']
  const card = QUESTIONS.map((text, i): AgentChatQuestion => (i % 2 ? { id: `q${i + 1}`, kind: 'choice', text, options: [{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }], recommended: null, other: true } : { id: `q${i + 1}`, kind: 'text', text }))
  await finishWithCard(chat.id, 'Five questions first.', card)

  const askPage = `${specsPaths.project(team.orgSlug, target.project.key)}/ask`
  const item = page.locator(`[data-chat-item="${chat.id}"]`)
  const keep = page.locator('[data-keep-questions]')
  await openShown(page, team, askPage, item)
  await item.click()
  const questions = page.locator('[data-agent-chat] [data-chat-questions]')
  await expect(questions).toHaveAttribute('data-questions-state', 'open', { timeout: 15_000 })
  // a card that waits for its answers offers nothing yet
  await expect(keep).toHaveCount(0)
  // with `specs.full_depth` the questions come one at a time, and one press leaves all of them out there too
  await questions.locator('[data-questions-skip], [data-course-enough]').click()
  await expect(questions).toHaveAttribute('data-questions-state', /answered|skipped/, { timeout: 30_000 })
  await finishWith(chat.id, 'I go on with what I can guess.', {})

  await expect(keep).toHaveAttribute('data-keep-questions', '5', { timeout: 30_000 })
  await expect(keep).toContainText(en('specs.openPoints.keep.offer_other', { count: 5 }))
  await wellMade(page)
  await page.locator('[data-keep-questions-action]').dblclick()
  await expect(page.locator('[data-kept-questions="5"]')).toBeVisible()
  await expect(page.locator('[data-keep-questions-action]')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  await page.locator('[data-kept-questions-open]').click()
  await expect(page).toHaveURL(/\/open-points\?kind=assumption$/)
  await expect(page.locator('[data-points-list]')).toHaveAttribute('data-points-list', '5')
  const titles = await page.locator('[data-point-row] [data-point-link]').allTextContents()
  expect(QUESTIONS.filter((q) => !titles.some((t) => t.includes(q)))).toEqual([])
  await wellMade(page)

  await openShown(page, team, askPage, item)
  await item.click()
  await expect(questions).toBeVisible()
  await expect(keep).toHaveCount(0)
})

test('an assumption by keyboard: its owner is the spec\'s author, the criterion names it, and confirmed it is an ordinary source; who may do what', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' })
  const editor = team.people[EDITOR]!.page
  const form = dialog(editor, 'add-open-point')

  await test.step('add one: the question and what is assumed are needed; it goes to who wrote the spec', async () => {
    await openShown(editor, team, listPath(team, target), editor.locator('[data-point-add]'))
    await editor.locator('[data-point-add]').focus()
    await editor.keyboard.press('Enter')
    await tabTo(editor, '[data-point-kind-choice]')
    await editor.keyboard.press('ArrowDown')
    await expect(form.locator('[data-point-kind-choice="assumption"]')).toBeChecked()
    await expect(form.locator('[data-side-form]')).toHaveCount(0)
    await wellMade(editor)
    await tabTo(editor, '[data-point-submit]')
    await editor.keyboard.press('Enter')
    await expect(form.getByRole('alert')).toHaveText([en('specs.openPoints.add.titleMissing'), en('specs.openPoints.assumption.assumedMissing')])
    await expect(form.locator('[data-point-title]')).toBeFocused()
    await editor.keyboard.type(TITLE)
    await tabTo(editor, '[data-point-assumption-input="assumed"]')
    await editor.keyboard.type('Within 14 days')
    await form.locator('[data-point-spec-select]').selectOption(target.spec.id)
    await tabTo(editor, '[data-point-submit]')
    await editor.keyboard.press('Enter')
    await expect(view(editor)).toHaveAttribute('data-open-point-state', 'open')
    await expect(editor.locator('[data-point-assumption-field="assumed"]')).toContainText('Within 14 days')
    await expect(editor.locator('[data-point-owner-select]')).toHaveValue(team.owner.userId)
    await wellMade(editor)
  })

  await test.step('the place it concerns names it as an assumption', async () => {
    const params = { orgId: team.orgId, projectId: target.project.id, number: 1 }
    await clientOf(team).call('specs.openPoints.link', { params, body: { documentId: target.documents.requirements!, anchor: '1.1' } })
    await openDocument(editor, team, target, 'requirements')
    await openPanel(editor, 'sources')
    const source = editor.locator('[data-source-assumption]')
    await expect(source).toHaveCount(1)
    await expect(source).toHaveText(en('specs.sources.assumption.open'))
    await expectNoSeriousViolations(editor)
  })

  await test.step('a Commenter settles none and changes their own; a Viewer reads', async () => {
    const commenter = team.people[COMMENTER]!.page
    await openShown(commenter, team, `${listPath(team, target)}/OP-1`, view(commenter))
    await expect(commenter.locator('[data-point-action="confirm"], [data-point-action="wrong"], [data-point-action="edit"]')).toHaveCount(0)
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, `${listPath(team, target)}/OP-1`, view(viewer))
    await expect(viewer.locator('[data-point-action], [data-rests-action]')).toHaveCount(0)
    await expect(viewer.locator('[data-rests-place="1.1"]')).toBeVisible()
  })

  await test.step('confirmed by keyboard: what holds is filled in, a reason is asked for; the source says it with the day', async () => {
    await openShown(editor, team, `${listPath(team, target)}/OP-1`, action(editor, 'confirm'))
    await action(editor, 'confirm').focus()
    await editor.keyboard.press('Enter')
    const confirm = dialog(editor, 'confirm-assumption')
    await expect(confirm.locator('[data-point-text="decision"]')).toHaveValue('Within 14 days')
    await tabTo(editor, '[data-point-confirm="confirm-assumption"]')
    await editor.keyboard.press('Enter')
    await expect(confirm.getByRole('alert')).toHaveText([en('specs.openPoints.checked.reasonMissing')])
    await wellMade(editor)
    await confirm.locator('[data-point-text="reason"]').fill('Sales said so on the phone.')
    await tabTo(editor, '[data-point-confirm="confirm-assumption"]')
    await editor.keyboard.press('Enter')
    await expect(view(editor)).toHaveAttribute('data-open-point-state', 'confirmed')
    await expect(editor.locator('[data-point-outcome="confirmed"]')).toContainText('Within 14 days')
    await expect(editor.locator('[data-point-heading]')).toBeFocused()
    await expectNoSeriousViolations(editor)
    // the owner, on another page, sees the source as anybody's words: no assumption any more
    await openDocument(page, team, target, 'requirements')
    await openPanel(page, 'sources')
    const panel = page.locator('[data-sources-panel]')
    await expect(panel.locator('[data-source-quote]')).toHaveText(/Within 14 days/)
    await expect(panel.locator('[data-source-assumption]')).toHaveCount(0)
    await expect(panel).toContainText('OP-1')
  })
})

test('an assumption that was wrong: what rests on it and nothing else; the agent writes the changes once, and the finished work item gets one follow-up', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await shareConnection(team, model)
  const target = await setUp(team, { [EDITOR]: 'editor' })
  const other = await createSpec(team, target.project.id, { name: 'Another spec', type: 'feature' })
  await seedDocument(team, other.documents.find((d) => d.kind === 'requirements')!.id, REQUIREMENTS)
  const check = await workItem(team, target, 'Check the date', ['1.1', '1.2'], 'done')
  const refuse = await workItem(team, target, 'Refuse late ones', ['2.1'], 'in_progress')
  await workItem(team, target, 'Print labels', ['1.3'])
  // the same numbers in another spec
  await workItem(team, target, 'Of the other spec', ['1.1', '2.1'], 'backlog', other.id)
  const point = await assume(team, target, '1.1', '1.2', '2.1')
  const editor = team.people[EDITOR]!.page
  const at = `${listPath(team, target)}/OP-1`

  await test.step('it was wrong: what holds is asked for; three requirements, one design, two work items', async () => {
    await openShown(editor, team, at, action(editor, 'wrong'))
    await expect(rests(editor).locator('[data-rests-place]')).toHaveCount(4)
    await expect(rests(editor).locator('[data-rests-action="changes"]')).toHaveCount(0)
    await action(editor, 'wrong').click()
    const wrong = dialog(editor, 'wrong-assumption')
    await expect(wrong.locator('[data-point-text="decision"]')).toHaveValue('')
    await wrong.locator('[data-point-confirm="wrong-assumption"]').click()
    await expect(wrong.getByRole('alert')).toHaveText([en('specs.openPoints.wrong.decisionMissing'), en('specs.openPoints.checked.reasonMissing')])
    await wellMade(editor)
    await wrong.locator('[data-point-text="decision"]').fill('Within 30 days')
    await wrong.locator('[data-point-text="reason"]').fill('The contract says so.')
    await wrong.locator('[data-point-confirm="wrong-assumption"]').dblclick()
    await expect(view(editor)).toHaveAttribute('data-open-point-state', 'wrong')
    expect(await rests(editor).locator('[data-rests-place]').evaluateAll((all) => all.map((x) => x.getAttribute('data-rests-place')))).toEqual(['1.1', '1.2', '2.1', '#the-date-check'])
    expect(await rests(editor).locator('[data-rests-item]').evaluateAll((all) => all.map((x) => [x.getAttribute('data-rests-item'), x.getAttribute('data-rests-status')]))).toEqual([[check, 'done'], [refuse, 'in_progress']])
    await wellMade(editor)
  })

  await test.step('the agent is asked once; its suggestions are linked by document', async () => {
    const button = rests(editor).locator('[data-rests-action="changes"]')
    const asked: number[] = []
    editor.on('response', (r) => void (r.request().method() === 'POST' && r.url().endsWith('/changes') && asked.push(r.status())))
    await button.dblclick()
    await expect(rests(editor).locator('[data-rests-changes]')).not.toHaveAttribute('data-rests-changes', 'none')
    expect(asked).toEqual([202])
    // the agent's answer, as the job writes it
    await clientOf(team).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: target.documents.requirements! }, body: { kind: 'replace', anchor: { quote: { exact: FOURTEEN } }, text: FOURTEEN.replace('14', '30'), note: 'OP-1' } }, { idempotencyKey: randomUUID() })
    const { id } = (await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key: check } }))
    const result = { documents: [{ documentId: target.documents.requirements!, suggestions: 1 }], followUps: [{ itemId: id, itemKey: check, title: 'Accept returns for 30 days', purpose: 'The check still has 14 days.', createdKey: null }] }
    await systemSql([`update agent_jobs set status = 'succeeded', error_code = null, suggestion_count = 1, finished_at = now(), result = result || ${literal(JSON.stringify(result))}::jsonb where id = (select changes_job_id from open_points where id = ${literal(point.id)})`])
    await reloadShown(editor, team, rests(editor).locator('[data-rests-changes="succeeded"]'))
    await expect(rests(editor).locator(`[data-rests-document="${target.documents.requirements}"] a`)).toHaveAttribute('href', new RegExp(`/s/${target.spec.slug}/requirements`))
    await wellMade(editor)
  })

  await test.step('the follow-up of the finished work item is made once, with the spec and its criteria', async () => {
    const made = rests(editor).locator('[data-rests-follow-up-made]')
    const button = rests(editor).locator('[data-rests-action="follow-up"]')
    await expect(button).toHaveAccessibleName(en('specs.openPoints.rests.followUpMakeOf', { title: 'Accept returns for 30 days' }))
    await button.dblclick()
    await expect(made).toBeVisible()
    const key = (await made.getAttribute('data-rests-follow-up-made'))!
    const item = await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key } })
    expect([item.title, item.specId, item.requirementIds]).toEqual(['Accept returns for 30 days', target.spec.id, ['1.1', '1.2']])
    await reloadShown(editor, team, made)
    await expect(made).toHaveAttribute('data-rests-follow-up-made', key)
    // the owner's page of the finished item says that it rests on something that was wrong
    await openShown(page, team, specsPaths.item(team.orgSlug, target.project.key, check), page.locator('[data-item-assumptions="1"]'))
    await expect(page.locator('[data-item-assumption="OP-1"]')).toHaveAttribute('data-assumption-state', 'wrong')
    await expectNoSeriousViolations(page)
  })
})

test('an approval counts assumptions and waits only where the settings say so; a work item and Run in cloud say that it rests on one', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // Approve while the settings make it wait
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [])
  const target = await setUp(team, {})
  await assume(team, target, '1.1')
  const phase = page.locator('[data-workflow-phase="requirements"]')
  const approve = dialog(page, 'approve-phase')
  const one = approve.locator('[data-approve-point="1"]')
  const blocks = en('specs.approvals.approve.blocks')
  const specPage = specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')

  await test.step('counted, and nothing waits', async () => {
    await openShown(page, team, specPage, page.locator('[data-editor-ready="true"]'))
    await pressStep(page, 'requirements', 'approve')
    await expect(one).toContainText(TITLE)
    await expect(approve).toContainText(en('specs.approvals.approve.assumptions_one', { count: 1 }))
    await expect(approve).not.toContainText(blocks)
    await wellMade(page)
    await approve.getByRole('button', { name: en('specs.approvals.cancel') }).click()
  })

  await test.step('the settings make it wait; Approve then says why', async () => {
    await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
    const policy = dialog(page, 'approval-policy')
    const box = policy.locator('[data-policy-block="assumptions"]')
    await expect(box).not.toBeChecked()
    await box.check()
    await wellMade(page)
    await policy.locator('[data-approval-policy-save]').click()
    await expect(policy).toHaveCount(0)
    await pressStep(page, 'requirements', 'approve')
    await expect(approve).toContainText(blocks)
    await approve.locator('[data-approve-confirm]').click()
    await expect(approve.getByRole('alert')).toHaveText(en('specs.approvals.errors.assumptions'))
    await expect(phase).not.toHaveAttribute('data-state', 'approved')
  })

  await test.step('the work item names it in its Context; Run in cloud lists it and asks', async () => {
    const key = await workItem(team, target, 'Check the date', ['1.1'])
    const [ws, repo] = [randomUUID(), randomUUID()]
    await page.route('**/cloud-run-options', (route) =>
      route.fulfill({ json: { workspaces: [{ id: ws, name: 'Alpha', state: 'running', repositories: [repo] }], defaultWorkspaceId: ws, repositories: [{ id: repo, fullName: 'acme/returns', defaultBranch: 'main' }], defaultRepositoryId: null, defaultBudgetUsd: 5, maxBudgetUsd: 50, openPullRequestDefault: true, waitsForOpen: [], activeRunId: null } }),
    )
    await openShown(page, team, specsPaths.item(team.orgSlug, target.project.key, key), page.locator('[data-item-fold="assumptions"], [data-item-assumptions="1"]').first())
    await unfoldInItem(page, 'assumptions')
    await expect(page.locator('[data-item-assumption="OP-1"] a')).toHaveAttribute('href', `${listPath(team, target)}/OP-1`)
    await wellMade(page)
    await page.locator('[data-run-in-cloud]').click()
    const run = dialog(page, 'run-in-cloud')
    await expect(run.locator('[data-run-assumptions="1"]')).toContainText(TITLE)
    await expect(run.locator('[data-run-start]')).toHaveText(en('specs.cloudRun.dialog.startAnyway'))
    await wellMade(page)
  })
})
