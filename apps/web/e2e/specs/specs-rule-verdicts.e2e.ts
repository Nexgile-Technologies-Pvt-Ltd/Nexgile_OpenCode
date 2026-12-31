/**
 * OLD-3 (#1948) in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the demo system
 * `policy-demo` on the fake GitHub): each rule read beside its code.
 *
 * - **A run that checks the rules that are there**, by keyboard from the page of the runs: refused while no rule has a line of
 *   code; its rules, its money, a start without an AI connection; a Viewer has no button; the switch off; discarded; axe, 320 px.
 * - **What waits for a person** (rules set to that state in the database, the decisions through the real API): each text with what
 *   was said of it, one kept and one taken by keyboard with the focus on the next rule, one that somebody else decided meanwhile,
 *   an answer that fails and is asked again; the filter in the address; a Viewer; axe in light and dark, 390 and 320 px;
 *   the mark at the rule in its document.
 * - **The whole of it** (with runner containers, a scripted model): a run finds a wrong rule, has it written again and read again, asks a
 *   person about one it cannot tell, and makes an open point of a confirmed one; the marks at the rules, and the step "Check" of an old system.
 * - **Documents whose rules are still checked** (with runner containers): "Create all" leaves them out and says so, ticks each by itself once it is
 *   checked, leaves what somebody chose, and makes the document with the new words in it.
 *
 * What the agents are told, the course of a rule, rights, budgets, stops and other organisations are tested in platform-api
 * (`rule-verdicts.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { savedJson } from './support/document-files.ts'
import { promptOf, ruleAnswer, WRITES } from './support/rule-verdicts.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, testBefore, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const PEOPLE = [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const
const KEY = 'POL'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.recovery.rules.${key}`, values)
const c = (key: string, values?: Record<string, string | number>) => en(`specs.recovery.check.${key}`, values)

const PROGRAM = 'cobol/PRMDUE02.cbl'
const FILE = readFileSync(join(import.meta.dirname, '../../../../infra/dev/fixtures/policy-demo', PROGRAM), 'utf8').split('\n')
/** From the line with these words, so many lines. */
const lines = (words: string, count: number) => {
  const from = FILE.findIndex((l) => l.includes(words)) + 1
  return { path: PROGRAM, lineFrom: from, lineTo: from + count - 1, quote: FILE.slice(from - 1, from - 1 + count).join('\n') }
}
const FIRST = { ref: 'REQ-REM-001', text: 'The first reminder is sent when a premium is more than 14 days late.', code: lines('WS-DAYS-LATE > 14', 4) }
const FEE = { ref: 'REQ-REM-002', text: 'The second reminder adds 4.00 to the premium.', right: 'The second reminder adds 5.00 to the premium.', code: lines('WS-DAYS-LATE > 28', 5) }
const LAPSE = { ref: 'REQ-REM-003', text: 'A contract ends after 60 days without money.', right: 'A contract ends after 60 days without money and two reminders, unless its savings pay the premium.', code: lines('WS-DAYS-LATE > 60', 6) }
const FREE = { ref: 'REQ-REM-004', text: 'The first reminder costs 2.00.', code: lines('WS-DAYS-LATE > 14', 4) }
const RULES = [FIRST, FEE, LAPSE, FREE]
const TEXT = ['# Reminders', '', '## Requirements', '', ...RULES.map((r) => `- ${r.ref}: ${r.text}`), ''].join('\n')

const home = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/recovery`
const documentUrl = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/features/reminders`
const dialog = (page: Page) => page.locator('dialog[open]')
const press = (page: Page, button: string) => page.locator(`[data-recovery-press="${button}"]`)
const run = (page: Page, state: string) => page.locator(`[data-recovery-run-state="${state}"]`)
const rule = (page: Page, ref: string) => page.locator(`[data-recovery-rule="${ref}"]`)
/** The lines of code of a rule: they are read when they come into sight. */
const shownLines = async (page: Page, ref: string) => {
  await rule(page, ref).locator('[data-rule-code-lines]').scrollIntoViewIfNeeded()
  return rule(page, ref).locator('pre[data-rule-lines="shown"]')
}
const show = (page: Page) => page.locator('[data-recovery-rules-show]')
const said = (page: Page) => page.locator('[data-recovery-rules-said]')
const fits = (page: Page, what: string) => expect.poll(() => sideways(page), { message: `${what} fits` }).toEqual([])
async function fitsNarrow(page: Page, what: string): Promise<void> {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page, `${what} at ${width} px`)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

/** A project with the demo system, and a feature document with four rules that name no code yet. */
async function reminders(team: SpecsTeam, fakeGithub: FakeGithubHelpers) {
  const client = clientOf(team)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['policy-demo'] })
  const project = await createProject(team, { name: 'Policy administration', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
  const { id: documentId } = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'reminders', title: 'Reminders' } })
  await seedDocument(team, documentId, TEXT)
  /** Names the lines of code of these rules. */
  const nameCode = async (rules: ReadonlyArray<(typeof RULES)[number]>) => {
    for (const r of rules) await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: r.ref, target: { kind: 'code', ...r.code } } }, { idempotencyKey: randomUUID() })
  }
  return { client, params, documentId, nameCode }
}

test('OLD-3: a run that checks the rules, by keyboard: nothing to check, its rules and money, no AI connection, a reader, the switch, discarded; axe; 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { nameCode } = await reminders(team, fakeGithub)
  const { page: editor, consoleGuard } = team.people[EDITOR]!
  const [viewer, owner] = [team.people[VIEWER]!.page, team.owner.page]
  consoleGuard.allow(/\/recovery-runs(?:\/[0-9a-f-]{36}\/start)? /)
  consoleGuard.allow(/409/)

  // no rule has a line of code: it is said, and nothing is planned
  await openShown(editor, team, home(team), editor.locator('[data-recovery-check]'))
  await editor.locator('[data-recovery-check]').focus()
  await editor.keyboard.press('Enter')
  await expect(dialog(editor)).toContainText(c('onlyNew'))
  // what a run may cost is said by who manages the project
  await expect(dialog(editor).locator('[data-recovery-amount]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await fitsNarrow(editor, 'the question')
  await editor.locator('[data-recovery-save]').click()
  await expect(dialog(editor)).toContainText(en('specs.recovery.errors.noRules'))
  await editor.keyboard.press('Escape')
  await expect(dialog(editor)).toHaveCount(0)
  await expect(editor.locator('[data-recovery-check]')).toBeFocused()

  await nameCode(RULES)
  await editor.keyboard.press('Enter')
  await editor.locator('[data-recovery-save]').focus()
  await editor.keyboard.press('Enter')
  await expect(run(editor, 'planned')).toBeVisible({ timeout: 30_000 })
  await expect(editor).toHaveURL(/recovery\?run=/)
  await expect(editor.locator('[data-recovery-now]')).toHaveText(`${c('now.planned_other', { number: 4 })} ${c('now.waitsForBudget')}`)
  // nothing of areas and documents
  await expect(editor.locator('[data-recovery-areas], [data-recovery-left-out], [data-recovery-documents-of]')).toHaveCount(0)
  await expect(editor.locator('[data-recovery-estimate="assumed"]')).toContainText(c('assumed'))
  await expect(editor.locator('[data-recovery-rules-none]')).toHaveText(w('none.person'))
  await show(editor).selectOption('open')
  await expect(editor).toHaveURL(/rules=open/)
  await expect(editor.locator('[data-recovery-rule]')).toHaveCount(4)
  await reloadShown(editor, team, rule(editor, FEE.ref))
  await expect(show(editor)).toHaveValue('open')
  await rule(editor, FEE.ref).locator('[data-rule-more]').focus()
  await editor.keyboard.press('Enter')
  await expect(rule(editor, FEE.ref).locator('[data-rule-code-lines="1"] a')).toHaveAttribute('href', new RegExp(`/${PROGRAM}#L${FEE.code.lineFrom}-L${FEE.code.lineTo}$`))
  // and the lines themselves, to see which of two texts is right
  await expect(await shownLines(editor, FEE.ref)).toContainText('5.00')
  await expectNoSeriousViolations(editor, { include: 'main' })
  await fitsNarrow(editor, 'the plan')

  // the owner says what it may cost, and the editor's page follows
  await openShown(owner, team, home(team), press(owner, 'budget'))
  await press(owner, 'budget').click()
  await owner.locator('[data-recovery-amount]').fill('3')
  await owner.locator('[data-recovery-save]').click()
  await expect(dialog(owner)).toHaveCount(0)
  await press(editor, 'start').click()
  await expect(dialog(editor)).toContainText(c('start.text_other', { number: 4, budget: '$3.00' }))
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await editor.locator('[data-recovery-save]').click()
  await expect(dialog(editor)).toContainText(en('specs.recovery.errors.agentNotReady'))
  await editor.keyboard.press('Escape')

  // a Viewer reads all of it and has nothing to press
  await openShown(viewer, team, `${home(team)}?rules=all`, viewer.locator('[data-recovery-rule]').first())
  await expect(viewer.locator('[data-recovery-rule]')).toHaveCount(4)
  await expect(viewer.locator('[data-recovery-press], [data-recovery-check], [data-recovery-plan], [data-recovery-go-on], [data-rule-choose]')).toHaveCount(0)

  // given up: nothing was checked
  await press(editor, 'stop').click()
  await expect(dialog(editor)).toContainText(c('stop.planned'))
  await editor.locator('[data-recovery-save]').click()
  await expect(run(editor, 'stopped')).toBeVisible()
  await expect(editor.locator('[data-recovery-now]')).toHaveText(c('now.discarded'))
  await expect(editor.locator('[data-recovery-rules]')).toHaveCount(0)
  await expect(editor.locator('[data-recovery-check]')).toBeVisible()

  // the switch: no run can be planned that checks rules; what is there can be read
  await setFlag('specs.rule_verdicts', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await reloadShown(editor, team, run(editor, 'stopped'))
      // with specs.full_depth the way to another run leads to the form of the start
      await expect(editor.locator('[data-recovery-plan], [data-recovery-go-on]')).toBeVisible({ timeout: 2_000 })
      await expect(editor.locator('[data-recovery-check]')).toHaveCount(0, { timeout: 1_000 })
    }).toPass({ timeout: 60_000 })
  } finally {
    await setFlag('specs.rule_verdicts', '--remove-deny-org', team.orgSlug)
  }
})

test('OLD-3: a person decides: a text kept, one taken, one that was decided meanwhile, an answer that fails; the filter; a reader; axe; narrow; the mark at the rule', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { client, params, documentId, nameCode } = await reminders(team, fakeGithub)
  await nameCode(RULES)
  const { id: runId } = await client.call('specs.recovery.create', { params, body: { kind: 'check' } })
  // the run has ended, and each rule waits for a person; the agents that get there run in platform-api's own tests
  const version = (text: string, verdict: string, why: string, needs: string | null = null) => ({ text, verdict, says: 'It sends a letter and adds 5.00.', why, needs, at: '2026-12-28T09:00:00.000Z' })
  const versions = { [FIRST.ref]: [version(FIRST.text, 'cannot_tell', '', 'DATEDAYS')], [FEE.ref]: [version(FEE.text, 'wrong', 'The amount is another one.'), version(FEE.right, 'cannot_tell', '')], [LAPSE.ref]: [version(LAPSE.text, 'not_whole', 'Two reminders are missing.'), version(LAPSE.right, 'cannot_tell', '')], [FREE.ref]: [version(FREE.text, 'wrong', 'The first one is free.')] }
  await systemSql([
    `update recovery_runs set state = 'done', started_at = now(), started_by = created_by, ended_at = now() where id = ${literal(runId)}`,
    ...Object.entries(versions).map(([ref, all]) => `update rule_verdicts set state = 'person', reason = '${all.length > 1 ? 'rounds' : 'cannot_tell'}', verdict = '${all.at(-1)!.verdict}', versions = ${literal(JSON.stringify(all))}::jsonb, checked_at = now(), commit_sha = '${'a'.repeat(40)}' where run_id = ${literal(runId)} and anchor = ${literal(ref)}`),
  ])
  const { page: editor, consoleGuard } = team.people[EDITOR]!
  const viewer = team.people[VIEWER]!.page
  consoleGuard.allow(/409|503|ERR_FAILED/)

  // those that wait are shown first, and are open
  await openShown(editor, team, `${home(team)}?run=${runId}`, rule(editor, FEE.ref))
  await expect(editor.locator('[data-recovery-rule-numbers="0/0/4"]')).toContainText(w('person_other', { number: 4 }))
  await expect(rule(editor, FEE.ref).locator('[data-rule-version]')).toHaveCount(2)
  await expect(rule(editor, FEE.ref)).toContainText('The amount is another one.')
  // the lines that they speak of are there, so that a person can say which text is right
  for (const line of FEE.code.quote.split('\n')) await expect(await shownLines(editor, FEE.ref)).toContainText(line.trim())
  for (const scheme of ['light', 'dark'] as const) {
    await editor.emulateMedia({ colorScheme: scheme })
    await expectNoSeriousViolations(editor, { include: '[data-recovery-rules]' })
  }
  await editor.emulateMedia({ colorScheme: 'light' })
  await fitsNarrow(editor, 'the rules')
  await openShown(viewer, team, `${home(team)}?run=${runId}`, rule(viewer, FEE.ref))
  await expect(viewer.locator('[data-rule-choose]')).toHaveCount(0)
  await expect(await shownLines(viewer, FEE.ref)).toContainText('5.00')
  // the Git host does not answer, and then Nexgile does not: said, and nobody is kept from choosing
  await editor.route('**/rules/*/code', (route) => route.fulfill({ status: 200, json: { places: [{ lineFrom: 1, text: null, more: 0, error: 'host' }] } }))
  await reloadShown(editor, team, rule(editor, FEE.ref))
  await rule(editor, FEE.ref).locator('[data-rule-code-lines]').scrollIntoViewIfNeeded()
  await expect(rule(editor, FEE.ref).locator('[data-rule-lines="host"]')).toHaveText(en('specs.codeSort.codeNoHost'))
  await expect(rule(editor, FEE.ref).locator('[data-rule-choose]')).toHaveCount(2)
  await editor.unrouteAll({ behavior: 'ignoreErrors' })
  await editor.route('**/rules/*/code', (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } }))
  await reloadShown(editor, team, rule(editor, FEE.ref))
  await rule(editor, FEE.ref).locator('[data-rule-code-lines]').scrollIntoViewIfNeeded()
  const failed = rule(editor, FEE.ref).locator('[data-specs-problem]')
  await expect(failed).toBeVisible()
  await expect(rule(editor, FEE.ref).locator('[data-rule-choose]')).toHaveCount(2)
  await editor.unrouteAll({ behavior: 'ignoreErrors' })
  // with Retry, or by itself once the server has answered something else
  await expect(async () => {
    const retry = failed.getByRole('button')
    if (await retry.isVisible()) await retry.click({ timeout: 1_000 })
    await expect(await shownLines(editor, FEE.ref)).toContainText('5.00', { timeout: 3_000 })
  }).toPass({ timeout: 20_000 })
  await expect(failed).toHaveCount(0)

  // kept as it was: the rule goes from the list, and the focus is on the one that follows
  await rule(editor, FIRST.ref).locator('[data-rule-choose="0"]').focus()
  await editor.keyboard.press('Enter')
  await expect(said(editor)).toHaveText(w('chosen.stays', { rule: FIRST.ref }))
  await expect(rule(editor, FIRST.ref)).toHaveCount(0)
  await expect(rule(editor, FEE.ref)).toBeFocused()
  await expect(rule(viewer, FIRST.ref)).toHaveCount(0, { timeout: 15_000 })

  // the text of the agent: it waits in the document, whose words stay until somebody accepts it. A second press is none
  await rule(editor, FEE.ref).locator('[data-rule-choose="1"]').focus()
  await editor.keyboard.press('Enter')
  await editor.keyboard.press('Enter')
  await expect(said(editor)).toHaveText(w('chosen.suggested', { rule: FEE.ref }))
  await expect(rule(editor, LAPSE.ref)).toBeFocused()
  expect(await storedMarkdown(team, documentId)).toBe(TEXT)
  const waiting = (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
  expect(waiting).toHaveLength(1)

  // the platform does not answer: said, and pressed again
  await editor.route('**/rules/*/decision', (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } }), { times: 1 })
  await rule(editor, LAPSE.ref).locator('[data-rule-choose="0"]').click()
  await expect(editor.locator('.web-request-error')).toContainText(en('specs.project.errors.unavailable'))
  await expect(rule(editor, LAPSE.ref)).toBeVisible()

  // somebody else decided it meanwhile
  const verdict = (await client.call('specs.ruleVerdicts.list', { params: { ...params, runId }, query: { state: 'person' } })).items.find((r) => r.ref === LAPSE.ref)!
  await editor.route('**/rules?*', (route) => route.abort())
  await client.call('specs.ruleVerdicts.decide', { params: { ...params, runId, verdictId: verdict.id }, body: { version: 0 } })
  await rule(editor, LAPSE.ref).locator('[data-rule-choose="1"]').click()
  await expect(editor.locator('[data-recovery-rules]')).toContainText(w('error.state'))
  await editor.unrouteAll({ behavior: 'ignoreErrors' })
  await expect(rule(editor, LAPSE.ref)).toHaveCount(0, { timeout: 15_000 })

  // the last one: the list goes on with the rules whose new words wait to be accepted, and so does the focus
  await rule(editor, FREE.ref).locator('[data-rule-choose="0"]').focus()
  await editor.keyboard.press('Enter')
  await expect(show(editor)).toHaveValue('to_accept')
  await expect(editor.locator('[data-recovery-rule]')).toHaveCount(1)
  await expect(rule(editor, FEE.ref)).toBeFocused()
  await expect(said(editor)).toHaveText(w('chosen.stays', { rule: FREE.ref }))
  await show(editor).selectOption('person')
  await expect(editor.locator('[data-recovery-rules-none]')).toHaveText(w('none.person'))

  // what was decided, by whom; the filter is in the address
  await show(editor).selectOption('decided')
  await expect(editor.locator('[data-recovery-rule]')).toHaveCount(3)
  await expect(editor).toHaveURL(/rules=decided/)
  // a text that was taken is no rule yet: it waits to be accepted
  await expect(rule(editor, FEE.ref)).toHaveCount(0)
  await show(editor).selectOption('to_accept')
  await expect(editor.locator('[data-recovery-rule]')).toHaveCount(1)
  await expect(rule(editor, FEE.ref)).toContainText(w('state.toAccept'))
  await expect(rule(editor, FEE.ref)).toContainText('Eddie')
  await expect(editor.locator('[data-rule-choose]')).toHaveCount(0)
  await expect(editor).toHaveURL(/rules=to_accept/)

  // at the rule in its document
  await rule(editor, FEE.ref).locator('[data-rule-document]').click()
  await expect(editor).toHaveURL(/\/features\/reminders\?place=REQ-REM-002/)
  await openShown(viewer, team, documentUrl(team), viewer.locator('[data-editor-ready="true"]'))
  await openPanel(viewer, 'feature-rules')
  const mark = viewer.locator('[data-rule-code]')
  await expect(mark).toHaveCount(4)
  await expect(viewer.locator('[data-rules-code="0/4"]')).toBeVisible()
  await expect(viewer.locator('[data-rule-code="wrong"]')).toHaveCount(2)
  // that a person looked at it is said beside what the agent said
  await expect(viewer.locator('[data-rule-code-chosen]')).toHaveCount(3)
  await expect(viewer.locator('[data-rule-code-suggested]')).toHaveText(en('specs.rules.code.chosenWait'))
  await expectNoSeriousViolations(viewer, { include: '[data-rules]' })

  // what is said of a text that somebody took goes once it is accepted: it waits no longer
  await systemSql([`update rule_verdicts set state = 'person', decided_at = null, decided_by = null where run_id = ${literal(runId)} and anchor = ${literal(LAPSE.ref)}`])
  await openShown(editor, team, `${home(team)}?run=${runId}&rules=person`, rule(editor, LAPSE.ref))
  await rule(editor, LAPSE.ref).locator('[data-rule-choose="1"]').click()
  await expect(said(editor)).toHaveText(w('chosen.suggested', { rule: LAPSE.ref }))
  // one that waited before is accepted, and then this one
  for (const { id: suggestionId } of (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items) await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId } })
  await expect(said(editor)).toBeEmpty({ timeout: 15_000 })
  const { rules } = await client.call('specs.recovery.get', { params: { ...params, runId } })
  expect([rules?.person, rules?.toAccept, rules?.decided]).toEqual([0, 0, 4])
})

test('new words of a rule count once somebody accepts them: the step "Check" waits and leads to them, "Publish" warns and its file says so; all at once; one that is turned down; a reader; axe; narrow', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { client, params, documentId, nameCode } = await reminders(team, fakeGithub)
  await nameCode(RULES)
  const { id: runId } = await client.call('specs.recovery.create', { params, body: { kind: 'check' } })
  // the run has ended: one rule is right, and a person chooses the words of the other three
  const version = (text: string, verdict: string, why: string) => ({ text, verdict, says: 'It sends a letter and adds 5.00.', why, needs: null, at: '2026-12-28T09:00:00.000Z' })
  const wrong = { [FEE.ref]: [FEE.text, FEE.right], [LAPSE.ref]: [LAPSE.text, LAPSE.right], [FREE.ref]: [FREE.text, 'The first reminder is free.'] }
  await systemSql([
    `update recovery_runs set state = 'done', started_at = now(), started_by = created_by, ended_at = now() where id = ${literal(runId)}`,
    `update rule_verdicts set state = 'agrees', verdict = 'agrees', versions = ${literal(JSON.stringify([version(FIRST.text, 'agrees', '')]))}::jsonb, checked_at = now(), commit_sha = '${'a'.repeat(40)}' where run_id = ${literal(runId)} and anchor = ${literal(FIRST.ref)}`,
    ...Object.entries(wrong).map(([ref, [old, right]]) => `update rule_verdicts set state = 'person', reason = 'rounds', verdict = 'cannot_tell', versions = ${literal(JSON.stringify([version(old!, 'wrong', 'It is not so.'), version(right!, 'cannot_tell', '')]))}::jsonb, checked_at = now(), commit_sha = '${'a'.repeat(40)}' where run_id = ${literal(runId)} and anchor = ${literal(ref)}`),
  ])
  // after the run: a system that is added has a run planned that reads its code, and a project has one at a time
  const systemId = (await client.call('specs.oldSystem.create', { params, body: { name: 'Policies' } })).system!.id
  // the steps before it are over: the agents of theirs run in platform-api's own tests
  const step = async (name: string) => (await client.call('specs.oldSystem.get', { params, query: {} })).system!.steps.find((s) => s.step === name)!
  await expect.poll(async () => [(await step('read')).state, (await step('write')).reason], { timeout: 60_000 }).toEqual(['done', 'planned'])
  await systemSql([
    `update code_sorts set state = 'done', budget_usd = 1, started_at = now(), ended_at = now() where project_id = ${literal(params.projectId)}`,
    `update recovery_areas set state = 'done', reason = null where run_id in (select id from recovery_runs where project_id = ${literal(params.projectId)})`,
    `update recovery_runs set state = 'done', started_at = now(), started_by = created_by, ended_at = now() where project_id = ${literal(params.projectId)} and state = 'planned'`,
  ])
  const ofRun = { ...params, runId }
  for (const r of (await client.call('specs.ruleVerdicts.list', { params: ofRun, query: { state: 'person' } })).items) await client.call('specs.ruleVerdicts.decide', { params: { ...ofRun, verdictId: r.id }, body: { version: 1 } })
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]
  const at = (step: string) => `${specsPaths.project(team.orgSlug, KEY)}/old-system?system=${systemId}&step=${step}`
  const card = (page: Page) => page.locator('[data-old-step="check"]')
  const fact = (page: Page, name: string) => page.locator(`[data-old-fact="${name}"] dd`)
  const words = (page: Page, count: number) => page.locator(`[data-old-check-words="${count}"]`)
  // the step waits for somebody, although every rule was read; nothing is called right that is not
  await openShown(editor, team, at('check'), words(editor, 3))
  await expect(card(editor)).toHaveAttribute('data-state', 'needs_you')
  await expect(card(editor).locator('[data-old-step-main]')).toHaveText('1')
  await expect(fact(editor, 'agree')).toHaveText(/^1/)
  await expect(fact(editor, 'decided')).toHaveCount(0)
  await expect(show(editor)).toHaveValue('to_accept')
  await expect(editor.locator('[data-recovery-rule]')).toHaveCount(3)
  await expect(editor.locator('[data-old-next="check waits"]')).toContainText(en('specs.oldSystem.reason.wordsToAccept_other', { number: 3 }))
  await expectNoSeriousViolations(editor, { include: 'main' })
  await fitsNarrow(editor, 'the step "Check"')
  // who may only read sees where they stand, and has nothing to accept with
  await openShown(viewer, team, `${at('check')}&rules=to_accept`, rule(viewer, FEE.ref))
  await expect(fact(viewer, 'toAccept')).toHaveText('3')
  await expect(rule(viewer, FEE.ref).locator('[data-rule-document]')).toHaveText(w('openDocument'))
  await expect(viewer.locator('[data-old-step-accept], [data-old-step-accept-all]')).toHaveCount(0)

  // "Publish" says so before anybody presses, with the way back
  await openShown(viewer, team, at('publish'), viewer.locator('[data-publish-words="3"]'))
  await openShown(editor, team, at('publish'), editor.locator('[data-publish-words="3"]'))
  await expectNoSeriousViolations(editor, { include: 'main' })
  await fitsNarrow(editor, 'the step "Publish"')
  // published all the same: the file has the words that stand, and says of which rules others wait
  for (const form of ['pages', 'excel', 'pdf']) await editor.locator(`[data-publish-form="${form}"]`).uncheck()
  await editor.locator('[data-publish-save]').click()
  const file = editor.locator('[data-publication="1"][data-state="ready"] [data-publish-file="json"]')
  await expect(file).toBeVisible({ timeout: 60_000 })
  const data = JSON.parse(new TextDecoder().decode((await savedJson(editor, file)).bytes)) as { rules: Array<{ ref: string; text: string; checked: string; newWords?: true }> }
  expect(data.rules.map((r) => [r.ref, r.text, r.checked, r.newWords ?? false])).toEqual([[FIRST.ref, FIRST.text, 'agrees', false], ...[FEE, LAPSE, FREE].map((r) => [r.ref, r.text, 'waits', true])])
  await editor.locator('[data-publish-words] a').click()
  await expect(editor).toHaveURL(/step=check/)

  // one is turned down where it stands: the step follows, and says who did
  await words(editor, 3).locator('[data-old-step-accept]').click()
  await expect(editor).toHaveURL(/\/features\/reminders\?/)
  await openShown(editor, team, `${at('check')}&rules=all`, words(editor, 3))
  const pending = (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
  const free = pending.find((s) => s.afterText.includes('free'))!
  await clientOf(team, team.people[EDITOR]!).call('specs.suggestions.reject', { params: { orgId: team.orgId, suggestionId: free.id } })
  await expect(words(editor, 2)).toBeVisible({ timeout: 20_000 })
  await expect(rule(editor, FREE.ref)).toContainText(w('state.turnedDown'))
  await expect(rule(editor, FREE.ref).locator('[data-rule-text]')).toHaveText(FREE.text)
  await expect(rule(editor, FREE.ref).locator('[data-rule-turned-down]')).toContainText('Eddie')
  await expect(fact(editor, 'decided')).toHaveText('1')

  // the other two at once, after one question
  await editor.locator('[data-old-step-accept-all]').first().focus()
  await editor.keyboard.press('Enter')
  await expect(dialog(editor)).toContainText(en('specs.suggestions.run.wordsText'))
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await dialog(editor).locator('button[type="submit"]').click()
  await expect(editor.locator('[data-old-check-words]')).toHaveCount(0, { timeout: 30_000 })
  await expect(card(editor)).toHaveAttribute('data-state', 'done')
  expect(await storedMarkdown(team, documentId)).toContain(`${FEE.ref}: ${FEE.right}`)
  await openShown(editor, team, at('publish'), editor.locator('[data-publish-now="ready"]'))
  await expect(editor.locator('[data-publish-words]')).toHaveCount(0)
})

test.describe('With runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  // a run without a plan of the product: with `specs.full_depth` a run reads first, and its pages come one by one (`specs-recovery-writing.e2e.ts`)
  testBefore('"Create all" while rules are still checked: such a document is left out and says so, is ticked by itself once it is checked unless somebody chose otherwise, and is made with the new words', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [...PEOPLE])
    for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    // three documents with a rule each; the third one's is wrong, and is written again
    const TITLES = { FIRST: 'Reminders', LAPSE: 'End of a contract', FEE: 'Fees' }
    const [read, written] = [gate(), gate()]
    let isProposed = false
    const model = await scriptedModel((body) => {
      const messages = body?.messages ?? []
      const text = promptOf(body)
      if (text.includes('This answer works on one area of a long run')) {
        const step = messages.filter((m: { role?: string; tool_calls?: unknown[] }) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
        const [readSkill, propose] = [offeredToolName(body, /read_skill$/), offeredToolName(body, /propose_document$/)]
        if (step > 1 || !readSkill || !propose || (isProposed && step === 0)) return { content: 'The documents of this area are proposed.' }
        if (step === 0) return { toolCalls: ['requirements-writing-rules', 'design-writing-rules'].map((skill) => ({ name: readSkill, arguments: { project: KEY, skill } })) }
        isProposed = true
        const document = (title: string, { ref, text: words, code }: typeof FIRST) => ({ name: propose, arguments: { type: 'feature', title, summary: 'When a premium is late', markdown: `## Requirements\n\n- ${ref}: ${words}\n`, evidence: [{ rule: ref, path: code.path, lineFrom: code.lineFrom, lineTo: code.lineTo, quote: code.quote }] } })
        return { toolCalls: [document(TITLES.FIRST, FIRST), document(TITLES.LAPSE, LAPSE), document(TITLES.FEE, FEE)] }
      }
      const checked = ruleAnswer(text, (words) => (words === FEE.text ? { verdict: 'wrong', why: 'The amount is another one.' } : { verdict: 'agrees' }), () => FEE.right)
      if (checked) return { ...checked, holdUntil: (text.includes(WRITES) ? written : read).promise }
      if (text.includes('This answer looks for features to put together')) return { content: 'Looked.\n\n```json\n{ "merges": [] }\n```' }
      return undefined
    }, { reply: 'ok' })
    await shareConnection(team, model)
    const client = clientOf(team, team.people[EDITOR]!)
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['policy-demo'] })
    const project = await createProject(team, { name: 'Policy administration', key: KEY, visibility: 'private' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    const params = { orgId: team.orgId, projectId: project.id }
    await clientOf(team).call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
    const { id: runId } = await clientOf(team).call('specs.recovery.create', { params, body: { filesPerArea: 100, budgetUsd: 20 } })
    const editor = team.people[EDITOR]!.page
    await openShown(editor, team, `${home(team)}?run=${runId}`, press(editor, 'start'))
    await expect(run(editor, 'planned')).toBeVisible({ timeout: 60_000 })
    await press(editor, 'start').click()
    await editor.locator('[data-recovery-save]').click()

    // the agent is ready, and nobody read the rules yet: nothing is ticked, and there is nothing to press
    const create = editor.locator('[data-recovery-area-press="create"]')
    await expect(create).toHaveCount(1, { timeout: 400_000 })
    await create.click()
    const row = (title: string) => dialog(editor).locator('[data-recovery-document]').filter({ hasText: title })
    const box = (title: string) => row(title).locator('input[type="checkbox"]')
    const open = (title: string) => row(title).locator('[data-recovery-rules-open]')
    const confirm = editor.locator('[data-recovery-create-confirm]')
    for (const title of Object.values(TITLES)) {
      await expect(open(title)).toHaveText(en('specs.recovery.create.rulesOpen_one', { rules: 1 }))
      await expect(box(title)).not.toBeChecked()
    }
    await expect(confirm).toBeDisabled()
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
    await fitsNarrow(editor, 'documents whose rules are still checked')

    // somebody ticks one and takes it back: it stays as they left it. The rules are read: the one that agrees is ticked by itself
    await box(TITLES.LAPSE).check()
    await expect(confirm).toBeEnabled()
    await box(TITLES.LAPSE).uncheck()
    read.open()
    await expect(box(TITLES.FIRST)).toBeChecked({ timeout: 240_000 })
    for (const title of [TITLES.FIRST, TITLES.LAPSE]) await expect(open(title)).toHaveCount(0)
    await expect(box(TITLES.LAPSE)).not.toBeChecked()
    await expect(open(TITLES.FEE)).toBeVisible()
    await expect(box(TITLES.FEE)).not.toBeChecked()

    // the third is written again and read again, and comes with its new words
    written.open()
    await expect(box(TITLES.FEE)).toBeChecked({ timeout: 240_000 })
    await expect(open(TITLES.FEE)).toHaveCount(0)
    await expect(box(TITLES.LAPSE)).not.toBeChecked()
    await confirm.click()
    await expect(editor.locator('[data-recovery-created="2"]')).toBeVisible({ timeout: 30_000 })
    const made = (await client.call('specs.features.tree', { params })).items
    expect(made.map((f) => f.title).toSorted()).toEqual([TITLES.FEE, TITLES.FIRST])
    const pending = (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: made.find((f) => f.title === TITLES.FEE)!.id }, query: { status: 'pending' } })).items
    const words = pending.map((s) => s.afterText).join('\n')
    expect([words.includes(FEE.right), words.includes(FEE.text)]).toEqual([true, false])
  })

  test('OLD-3: a run reads each rule beside its code: one is written again and agrees, one asks a person, a confirmed one becomes an open point; the marks; the step "Check"', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [...PEOPLE])
    for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const model = await scriptedModel((body) =>
      ruleAnswer(
        promptOf(body),
        (words) => (words === FIRST.text || words === FEE.right ? { verdict: 'agrees' } : words === LAPSE.text ? { verdict: 'cannot_tell', needs: 'YEAREND1' } : { verdict: 'wrong', why: 'The amount is another one.' }),
        () => FEE.right,
      ), { reply: 'ok' })
    await shareConnection(team, model)
    const { client, params, documentId, nameCode } = await reminders(team, fakeGithub)
    await nameCode(RULES)
    const { items } = await client.call('specs.featureRules.list', { params: { orgId: team.orgId, documentId } })
    const free = items.find((r) => r.ref === FREE.ref)!
    await client.call('specs.featureRules.confirm', { params: { orgId: team.orgId, documentId, ruleId: free.id }, body: { text: free.text } })
    const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]

    const { id: runId } = await client.call('specs.recovery.create', { params, body: { kind: 'check', budgetUsd: 5 } })
    await openShown(editor, team, `${home(team)}?run=${runId}`, press(editor, 'start'))
    await openShown(viewer, team, `${home(team)}?run=${runId}&rules=all`, viewer.locator('[data-recovery-rule]').first())
    await press(editor, 'start').click()
    await editor.locator('[data-recovery-save]').click()
    await expect(run(editor, 'running')).toBeVisible()
    await expect(editor.locator('#recovery-run-title')).toBeFocused()

    // both pages follow to the end
    await expect(run(editor, 'done')).toBeVisible({ timeout: 600_000 })
    await expect(editor.locator('[data-recovery-rule-numbers]')).toHaveAttribute('data-recovery-rule-numbers', '1/0/2')
    await expect(viewer.locator('[data-recovery-rule-numbers="1/0/2"]')).toBeVisible({ timeout: 20_000 })
    await expect(viewer.locator('[data-recovery-rule-state="agrees"]')).toHaveCount(1)
    await expect(rule(viewer, FEE.ref)).toContainText(w('state.toAccept'))
    await expect(rule(viewer, FEE.ref)).toContainText(w('suggested'))
    await expect(rule(editor, LAPSE.ref)).toContainText('YEAREND1')
    await expect(rule(editor, FREE.ref).locator('[data-rule-choose]')).toHaveCount(0)
    await expect(rule(editor, FREE.ref).locator('[data-rule-point]')).toHaveAttribute('href', /\/open-points\/OP-1$/)
    expect(await storedMarkdown(team, documentId)).toBe(TEXT)

    // the marks at the rules
    await openShown(viewer, team, documentUrl(team), viewer.locator('[data-editor-ready="true"]'))
    await openPanel(viewer, 'feature-rules')
    await expect(viewer.locator('[data-rule-code]')).toHaveCount(4)
    await expect(viewer.locator('[data-rule-code-suggested]')).toHaveCount(1)
    await expect(viewer.locator('[data-rule-code-point="1"]')).toHaveCount(1)

    // the step "Check" of the old system: the same numbers, and the rule that waits is decided there
    await client.call('specs.oldSystem.create', { params, body: { name: 'Policies' } })
    await openShown(editor, team, `${specsPaths.project(team.orgSlug, KEY)}/old-system?step=check`, editor.locator('[data-old-step-work="check"]'))
    const card = editor.locator('[data-old-step="check"]')
    await expect(card.locator('[data-old-step-main]')).toHaveText('1')
    await expect(card).toHaveAttribute('data-state', 'needs_you')
    await expect(editor.locator('[data-old-fact="person"] dd')).toHaveText('2')
    await expect(editor.locator('[data-old-fact="toAccept"] dd')).toHaveText('1')
    await expectNoSeriousViolations(editor, { include: 'main' })
    await fitsNarrow(editor, 'the step "Check"')
    await rule(editor, LAPSE.ref).locator('[data-rule-choose="0"]').click()
    await expect(editor.locator('[data-old-fact="person"] dd')).toHaveText('1', { timeout: 15_000 })
    await expect(editor.locator('[data-old-fact="decided"] dd')).toHaveText('1')
  })
})
