/**
 * RUL-8 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): the rules of a recovered
 * feature tried on the system that runs today.
 *
 * - An Editor links a rule with a limit and its side to a test case, by keyboard; makes a run on the old system in the
 *   dialog, finds it with the filter, and records results. The Rules tab says which rules were seen, which limits have no
 *   case, and which open point says that the system did something else; the point's page shows the case, its result and its
 *   evidence. A result recorded again is added to the same point. The rule changes: the case says so, and what was seen
 *   counts no longer. The run's system changes: the marks go. A Viewer sees all of it and changes nothing. axe, 320 px, and
 *   the switch off.
 * - **Run with a script**: the cases as a table, the results from one with rows that are refused, by their numbers; a file
 *   that is no table; a Viewer and an ended run have no button.
 * - **Run with agent**: a production environment cannot be chosen, nor its address typed. The environments are answered by
 *   the test, because the project's agent workspace reads them (runner containers).
 * - **Draft test cases** on a feature document, and Create drafts of a proposal for its rules, which the test writes into the
 *   chat in place of a model.
 */
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { FeatureRuleView, LinkTestRuleBody, TestCase, TestExecutionSummary, TestRun, TestSystem } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { caretAtEndOf, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'
import { expectBackAt, hasTool, openFilters, pressTool, tool, toolOrMenu } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'SHOP'
const SHIPPING = 'An order of 50 EUR or more is sent for free.'
const FEATURE = ['# Shipping', '', '## Requirements', '', `- REQ-SHP-001: ${SHIPPING}`, '- REQ-SHP-002: A customer gets one mail for each order.', '- REQ-SHP-003: An order is packed on the next working day.', ''].join('\n')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const at = (team: SpecsTeam, path: string) => `${specsPaths.project(team.orgSlug, KEY)}${path}`
const ruleOf = (page: Page, ref: string) => page.locator(`[data-rule-ref="${ref}"]`)
const caseRule = (page: Page, ref: string) => page.locator(`[data-case-rule="${ref}"]`)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const T = (key: string, values?: Record<string, string | number>) => en(`specs.${key}`, values)

interface Shop {
  projectId: string
  featureId: string
  rules: Map<string, FeatureRuleView>
}

/** A project with a recovered feature of three rules, its Editor and its Viewer. */
async function shop(team: SpecsTeam): Promise<Shop> {
  const { orgId } = team
  const project = await createProject(team, { name: 'Old shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  if (team.people[VIEWER]) await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'shipping', title: 'Shipping' } })
  await seedDocument(team, feature.id, FEATURE)
  const rules = async () => (await owner.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })).items
  await expect.poll(async () => (await rules()).length, { timeout: 30_000 }).toBe(3)
  return { projectId: project.id, featureId: feature.id, rules: new Map((await rules()).map((r) => [r.ref!, r])) }
}

async function newCase(team: SpecsTeam, s: Shop, title: string, rules: Array<{ ref: string } & LinkTestRuleBody> = []): Promise<TestCase> {
  const as = clientOf(team, team.people[EDITOR]!)
  const { testCase } = await as.call('specs.testCases.create', { params: { orgId: team.orgId, projectId: s.projectId }, body: { title, status: 'active', steps: [{ action: 'Order', expected: 'As the rule says' }] } })
  for (const { ref, ...says } of rules) await as.call('specs.testCaseRules.link', { params: { orgId: team.orgId, caseId: testCase.id, ruleId: s.rules.get(ref)!.id }, body: says })
  return testCase
}

async function aRun(team: SpecsTeam, s: Shop, name: string, system: TestSystem, cases: readonly TestCase[]): Promise<{ run: TestRun; executions: Map<string, TestExecutionSummary> }> {
  const as = clientOf(team, team.people[EDITOR]!)
  const made = await as.call('specs.testRuns.create', { params: { orgId: team.orgId, projectId: s.projectId }, body: { name, system, caseIds: cases.map((c) => c.id) } })
  const { run } = await as.call('specs.testRuns.start', { params: { orgId: team.orgId, runId: made.run.id } })
  const { items } = await as.call('specs.testRuns.executions', { params: { orgId: team.orgId, runId: run.id }, query: { limit: 100, groupBy: 'none' } })
  return { run, executions: new Map(items.map((e) => [e.caseKey, e])) }
}

const openFeature = (page: Page, team: SpecsTeam) => openShown(page, team, at(team, '/features/shipping'), page.locator('[data-editor-ready="true"]'))
async function openRules(page: Page, team: SpecsTeam): Promise<void> {
  await openFeature(page, team)
  await openPanel(page, 'feature-rules')
  await expect(ruleOf(page, 'REQ-SHP-001')).toBeVisible({ timeout: 15_000 })
}

test('RUL-8: a rule with its limit on a test case, by keyboard; a run on the old system marks the rules it saw and adds one open point for the wrong one; the rule, the result and the system change; a Viewer; axe; 320 px; the switch off', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const s = await shop(team)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const asEditor = clientOf(team, team.people[EDITOR]!)

  // while no rule has a case, nothing is said of tests
  await openRules(editor, team)
  await expect(editor.locator('[data-rule-tests]')).toHaveCount(0)

  // a case, and the rule and its limit on it, by keyboard
  const below = await newCase(team, s, 'An order of 49.99 EUR')
  await openShown(editor, team, at(team, `/tests/cases/${below.number}`), editor.locator('[data-case-rules]'))
  await expect(editor.locator('[data-case-rules="0"]')).toContainText(T('tests.rules.noneOfCase'))
  await editor.locator('[data-case-rule-search]').fill('SHP')
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-case-rule-result]')).toHaveCount(3)
  await editor.locator('[data-case-rule-result="REQ-SHP-001"] [data-case-rule-link]').press('Enter')
  const limit = caseRule(editor, 'REQ-SHP-001').locator('select[data-case-rule-limit]')
  await expect(caseRule(editor, 'REQ-SHP-001')).toContainText(SHIPPING)
  await expect(limit).toHaveValue('')
  await expect(limit.locator('option')).toHaveText([T('tests.rules.whole'), ...(['below', 'at', 'above'] as const).map((side) => T(`tests.rules.side.${side}`, { limit: '50 EUR' }))])
  await limit.focus()
  await editor.keyboard.press('B')
  await expect(limit).toHaveAttribute('data-case-rule-limit', 'below 50 EUR')
  await expect(limit).toBeEnabled()
  await editor.reload()
  await expect(limit).toHaveValue('below 50 EUR')
  await expect(caseRule(editor, 'REQ-SHP-001').locator('[data-case-rule-changed]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-case-rules]' })

  // the rules now say what they lack
  await openRules(editor, team)
  await expect(ruleOf(editor, 'REQ-SHP-001').locator('[data-rule-limit-missing="at above"]')).toBeVisible()
  await expect(ruleOf(editor, 'REQ-SHP-002').locator('[data-rule-tests="0"]')).toHaveText(T('rules.tests.none'))
  const exact = await newCase(team, s, 'An order of 50 EUR', [{ ref: 'REQ-SHP-001', limit: '50 EUR', side: 'at' }])
  const mail = await newCase(team, s, 'The mail of an order', [{ ref: 'REQ-SHP-002' }])

  // a run on the old system, made in the dialog
  await openShown(editor, team, at(team, '/tests/runs'), editor.locator('[data-new-run-open]').first())
  await editor.locator('[data-new-run-open]').first().click()
  const create = dialog(editor, 'new-test-run')
  await create.locator('[data-run-name-input]').fill('The old shop')
  await create.locator('[data-run-system-input]').selectOption('other')
  await create.locator('[data-run-system-name]').fill('Shop of the south')
  await create.locator('[data-run-system-input]').selectOption('old')
  await expect(create.locator('[data-run-system-name]')).toHaveCount(0)
  await create.locator('[data-picker-select-all]').click()
  await expectNoSeriousViolations(editor, { include: 'dialog[data-settings-dialog="new-test-run"]' })
  await create.locator('[data-create-run]').click()
  await expect(editor.locator('[data-run-header] [data-run-system="old"]')).toHaveText(T('tests.system.old'))
  const runId = new URL(editor.url()).pathname.split('/').at(-1)!
  await asEditor.call('specs.testRuns.start', { params: { orgId, runId } })
  await aRun(team, s, 'The new shop', 'new', [below])
  await openShown(editor, team, at(team, '/tests/runs'), editor.locator('[data-run-row]').first())
  await expect(editor.locator('[data-run-row]')).toHaveCount(2)
  await openFilters(editor)
  await editor.locator('[data-runs-filter="system"]').selectOption('old')
  await expect(editor.locator('[data-run-row]')).toHaveCount(1)
  await expect(editor).toHaveURL(/[?&]system=old/)
  await expect(editor.locator('[data-run-row] [data-run-system="old"]')).toBeVisible()

  // two cases pass, the third does not, with a picture of the page
  const executions = new Map((await asEditor.call('specs.testRuns.executions', { params: { orgId, runId }, query: { limit: 100, groupBy: 'none' } })).items.map((e) => [e.caseKey, e]))
  const record = async (key: string, result: 'pass' | 'fail', comment?: string) => {
    const { execution } = await asEditor.call('specs.testExecutions.get', { params: { orgId, executionId: executions.get(key)!.id } })
    await asEditor.call('specs.testExecutions.update', { params: { orgId, executionId: execution.id }, body: { version: execution.version, result, ...(comment ? { comment } : {}) } })
  }
  await record(below.key, 'pass')
  await record(mail.key, 'pass')
  await openShown(editor, team, at(team, `/tests/runs/${runId}?execution=${executions.get(exact.key)!.id}`), editor.locator(`[data-execution="${exact.key}"]`))
  await editor.locator('[data-record="fail"]').click()
  const form = editor.locator('[data-add-result]')
  await form.locator('[data-add-result-comment]').fill('**Expected:** free\n**Actual:** 4.90 EUR for shipping')
  await form.locator('[data-item-attach-input]').setInputFiles({ name: 'basket.png', mimeType: 'image/png', buffer: PNG })
  await expect(form.locator('[data-item-attachment]')).toHaveCount(1, { timeout: 30_000 })
  await form.locator('[data-add-result-save]').click()
  await expect(editor.locator(`[data-run-recorded="${exact.key}"]`)).toBeVisible()

  // beside the rules: seen, something else with its open point, and what no case tests
  const points = async () => (await asEditor.call('specs.openPoints.list', { params: { orgId, projectId: s.projectId }, query: {} })).items
  await expect.poll(async () => (await points()).length, { timeout: 30_000 }).toBe(1)
  const [point] = await points()
  await openRules(editor, team)
  const wrong = ruleOf(editor, 'REQ-SHP-001')
  await expect(wrong.locator('[data-rule-seen="differs"]')).toBeVisible()
  await expect(wrong.locator('[data-rule-seen-point]')).toHaveText(point!.key)
  await expect(wrong.locator('[data-rule-limit-missing="above"]')).toBeVisible()
  await expect(ruleOf(editor, 'REQ-SHP-002').locator('[data-rule-seen="seen"]')).toBeVisible()
  await expect(ruleOf(editor, 'REQ-SHP-003').locator('[data-rule-tests="0"]')).toBeVisible()
  await expectNoSeriousViolations(editor)

  // the open point: the case, its result and its evidence
  await wrong.locator('[data-rule-seen-point]').click()
  const tests = editor.locator('[data-point-tests]')
  await expect(tests.locator('[data-point-test]')).toHaveCount(1)
  await expect(tests).toContainText('An order of 50 EUR')
  await expectNoSeriousViolations(editor)
  await editor.setViewportSize({ width: 320, height: 720 })
  expect(await sideways(editor)).toBeLessThanOrEqual(0)
  await openRules(editor, team)
  expect(await sideways(editor)).toBeLessThanOrEqual(0)
  await openShown(editor, team, at(team, `/tests/cases/${exact.number}`), editor.locator('[data-case-rules]'))
  await editor.locator('[data-case-rules]').scrollIntoViewIfNeeded()
  expect(await sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // a Viewer reads the same and changes nothing
  await openRules(viewer, team)
  await expect(ruleOf(viewer, 'REQ-SHP-001').locator('[data-rule-seen="differs"]')).toBeVisible()
  await openShown(viewer, team, at(team, `/tests/cases/${exact.number}`), caseRule(viewer, 'REQ-SHP-001'))
  await expect(caseRule(viewer, 'REQ-SHP-001').locator('p[data-case-rule-limit="at 50 EUR"]')).toHaveText(T('tests.rules.testsSide', { side: T('tests.rules.side.at', { limit: '50 EUR' }) }))
  await expect(viewer.locator('[data-case-rules]').locator('button, input, select')).toHaveCount(0)
  await openShown(viewer, team, at(team, `/tests/runs/${runId}`), viewer.locator('[data-run-header] [data-run-system="old"]'))
  expect(await hasTool(viewer, '[data-run-script]')).toBe(false)

  // tried again, the case passes: the same point says so, and stays for a person to answer
  await record(exact.key, 'pass')
  await openRules(editor, team)
  await expect(wrong.locator('[data-rule-seen="seen"]')).toBeVisible()
  await expect.poll(async () => (await asEditor.call('specs.openPoints.get', { params: { orgId, projectId: s.projectId, number: point!.number } })).history.filter((e) => e.event === 'comment').length, { timeout: 30_000 }).toBe(1)
  expect((await points()).map((p) => [p.key, p.state])).toEqual([[point!.key, 'open']])

  // the rule gets another number: what was seen was the rule before, and its cases say that they were written for it
  await caretAtEndOf(editor, 'is sent for free.')
  await editor.keyboard.press('Backspace')
  await editor.keyboard.type(' to every country.')
  await expect(wrong).toContainText('to every country', { timeout: 30_000 })
  await expect(wrong.locator('[data-rule-tests="2"]')).toBeVisible()
  await expect(wrong.locator('[data-rule-seen]')).toHaveCount(0)
  await openShown(editor, team, at(team, `/tests/cases/${below.number}`), caseRule(editor, 'REQ-SHP-001'))
  await expect(caseRule(editor, 'REQ-SHP-001').locator('[data-case-rule-changed]')).toContainText(T('tests.rules.changed'))
  await expectNoSeriousViolations(editor, { include: '[data-case-rules]' })
  await editor.locator('[data-case-rule-fits]').click()
  await expect(editor.locator('[data-case-rule-changed], [data-case-rule-fits]')).toHaveCount(0)
  await expect(limit).toHaveValue('below 50 EUR')
  await editor.locator('[data-case-rule-unlink]').click()
  await expect(editor.locator('[data-case-rules="0"]')).toBeVisible()

  // it was the new system after all: its results say nothing of the rules
  await openRules(editor, team)
  await expect(ruleOf(editor, 'REQ-SHP-002').locator('[data-rule-seen="seen"]')).toBeVisible()
  await openShown(editor, team, at(team, `/tests/runs/${runId}`), toolOrMenu(editor, '[data-run-action="edit"]'))
  await pressTool(editor, '[data-run-action="edit"]')
  await dialog(editor, 'edit-test-run').locator('[data-run-system-input]').selectOption('new')
  await dialog(editor, 'edit-test-run').locator('[data-save-run]').click()
  await expect(editor.locator('[data-run-header] [data-run-system="new"]')).toBeVisible()
  await openRules(editor, team)
  await expect(ruleOf(editor, 'REQ-SHP-002').locator('[data-rule-tests="1"]')).toBeVisible()
  await expect(ruleOf(editor, 'REQ-SHP-002').locator('[data-rule-seen]')).toHaveCount(0)

  // switched off: nothing is said of tests beside the rules, and a link says no limit
  await setFlag('specs.rule_tests', '--deny-org', team.orgSlug)
  try {
    await expect
      .poll(async () => {
        await openRules(editor, team)
        return editor.locator('[data-rule-tests]').count()
      }, { timeout: 90_000, intervals: [2_000] })
      .toBe(0)
    await openShown(editor, team, at(team, `/tests/cases/${mail.number}`), caseRule(editor, 'REQ-SHP-002'))
    await expect(editor.locator('[data-case-rules] select')).toHaveCount(0)
    await expect(editor.locator('[data-case-rule-unlink]')).toBeVisible()
    await openShown(editor, team, at(team, '/tests/runs'), editor.locator('[data-new-run-open]').first())
    await expect(editor.locator('[data-runs-filter="system"]')).toHaveCount(0)
    await editor.locator('[data-new-run-open]').first().click()
    await expect(dialog(editor, 'new-test-run').locator('[data-run-name-input]')).toBeVisible()
    await expect(dialog(editor, 'new-test-run').locator('[data-run-system-input]')).toHaveCount(0)
  } finally {
    await setFlag('specs.rule_tests', '--remove-deny-org', team.orgSlug)
  }
})

test('RUL-8: a script takes the cases as a table and brings the results back; what is refused is named by its row; an ended run and a Viewer have no button; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const s = await shop(team)
  const editor = team.people[EDITOR]!.page
  // a file that is refused as a whole answers 400, which the browser logs
  team.people[EDITOR]!.consoleGuard.allow(/\/results$/)
  const cases = [await newCase(team, s, 'Below, "quoted", 49.99', [{ ref: 'REQ-SHP-001', limit: '50 EUR', side: 'below' }]), await newCase(team, s, 'At 50', [{ ref: 'REQ-SHP-001', limit: '50 EUR', side: 'at' }]), await newCase(team, s, 'Mail', [{ ref: 'REQ-SHP-002' }])]
  const { run } = await aRun(team, s, 'Night job', 'old', cases)
  await openShown(editor, team, at(team, `/tests/runs/${run.id}`), toolOrMenu(editor, '[data-run-script]'))
  await (await tool(editor, '[data-run-script]')).focus()
  await editor.keyboard.press('Enter')
  const script = dialog(editor, 'script-run')
  await expect(script).toBeVisible()
  await expectNoSeriousViolations(editor, { include: 'dialog[data-settings-dialog="script-run"]' })

  // the cases, as a script reads them
  const [download] = await Promise.all([editor.waitForEvent('download'), script.locator('[data-script-cases]').click()])
  const table = await readFile(await savedAt(download), 'utf8')
  expect(table.split('\n')[0]!.replace(/^\ufeff/, '').trim()).toBe('case,step,title,preconditions,input,expected,rules')
  expect(table).toContain('"Below, ""quoted"", 49.99"')

  // nothing chosen, then a file that is no table: nothing is recorded
  const send = (name: string, text: string) => script.locator('[data-script-file]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })
  await script.locator('[data-script-import]').click()
  await expect(script.locator('[data-script-file-fault]')).toHaveText(T('tests.script.fileMissing'))
  await send('no-table.csv', 'case,outcome\nTC-1,pass\n')
  await expect(script.locator('[data-script-chosen]')).toContainText('no-table.csv')
  await script.locator('[data-script-import]').click()
  await expect(script.getByText(T('tests.script.file.columnMissing', { column: 'result' }))).toBeVisible()

  // two rows are taken; a case that is not in the run, a failure without words and a word that is no result are not
  await send('results.csv', ['case,result,comment', 'TC-1,pass,', 'TC-99,pass,', 'TC-2,fail,', 'TC-3,maybe,', 'TC-2,fail,"Shipping was 4.90, not free"', ''].join('\n'))
  await script.locator('[data-script-import]').click()
  await expect(script.locator('[data-script-imported]')).toContainText(T('tests.script.recorded_other', { formatted: 2 }))
  expect(await script.locator('[data-script-refused-row]').evaluateAll((rows) => rows.map((r) => [r.getAttribute('data-script-refused-row'), r.getAttribute('data-script-refused-why')]))).toEqual([['3', 'case_unknown'], ['4', 'comment_missing'], ['5', 'result_unknown']])
  await expect(script.locator('[data-script-refused-row="3"]')).toContainText('TC-99')
  await expectNoSeriousViolations(editor, { include: 'dialog[data-settings-dialog="script-run"]' })
  await editor.setViewportSize({ width: 320, height: 720 })
  expect(await sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })
  // the page behind has the results already
  await expect(editor.locator('[data-run-counts]').first()).toHaveAttribute('data-run-counts', '2/3')
  await editor.keyboard.press('Escape')
  await expect(script).toHaveCount(0)
  await expectBackAt(editor, '[data-run-script]')
  await openRules(editor, team)
  await expect(ruleOf(editor, 'REQ-SHP-001').locator('[data-rule-seen="differs"]')).toBeVisible({ timeout: 15_000 })

  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, at(team, `/tests/runs/${run.id}`), viewer.locator('[data-run-header]'))
  await expect(viewer.locator('[data-execution-row]')).toHaveCount(3)
  expect(await hasTool(viewer, '[data-run-script]')).toBe(false)
  await clientOf(team, team.people[EDITOR]!).call('specs.testRuns.end', { params: { orgId: team.orgId, runId: run.id } })
  await openShown(editor, team, at(team, `/tests/runs/${run.id}`), editor.locator('[data-run-header]'))
  await expect(editor.locator('[data-execution-row]')).toHaveCount(3)
  expect(await hasTool(editor, '[data-run-script]')).toBe(false)
})

test('RUL-8: Run with agent offers the environments of the project; a production one and a developer\'s computer cannot be chosen, and the address of production is refused before anything is sent', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const s = await shop(team)
  const editor = team.people[EDITOR]!.page
  const { run } = await aRun(team, s, 'The old shop', 'old', [await newCase(team, s, 'Mail', [{ ref: 'REQ-SHP-002' }])])
  await editor.route('**/test-environments', (route) =>
    route.fulfill({
      json: {
        read: true,
        environments: [
          { name: 'staging', kind: 'staging', url: 'https://staging.shop.example/', sites: [] },
          { name: 'live', kind: 'production', url: 'https://shop.example/', sites: ['*.shop.example'] },
          { name: 'laptop', kind: 'local', url: 'http://localhost:3000/', sites: [] },
        ],
      },
    }),
  )
  let starts = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/agent-run$/.test(new URL(r.url()).pathname)) starts++
  })
  await openShown(editor, team, at(team, `/tests/runs/${run.id}`), toolOrMenu(editor, '[data-run-agent="on"]'))
  await pressTool(editor, '[data-run-agent="on"]')
  const d = dialog(editor, 'run-with-agent')
  const choice = d.locator('[data-agent-environment-choice]')
  await expect(choice.locator('option')).toHaveText([T('tests.agent.noEnvironment'), 'staging', T('tests.agent.productionEnvironment', { name: 'live' }), T('tests.agent.localEnvironment', { name: 'laptop' })])
  await expect(choice.locator('option[value="live"]')).toBeDisabled()
  await expect(choice.locator('option[value="laptop"]')).toBeDisabled()
  // the address of the chosen environment is filled in; confirmed, then another address asks again
  await choice.selectOption('staging')
  await expect(d.locator('[data-agent-url]')).toHaveValue('https://staging.shop.example/')
  await d.locator('[data-agent-test-system]').check()
  await d.locator('[data-agent-url]').fill('https://www.shop.example/basket')
  await expect(d.locator('[data-agent-test-system]')).not.toBeChecked()
  const refused = d.getByText(T('tests.agent.errors.production', { name: 'live' }))
  await expect(refused).toBeVisible()
  await d.locator('[data-agent-test-system]').check()
  await d.locator('[data-agent-start]').click()
  await expect(refused).toBeVisible()
  await expectNoSeriousViolations(editor, { include: 'dialog[data-settings-dialog="run-with-agent"]' })
  expect(starts).toBe(0)
})

test('RUL-8: Draft test cases on a feature opens the agent with its request; Create drafts links the cases to the rules and their limits', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(120_000)
  // the drawer shows its question box only with an AI connection it can use; nothing is sent
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await shareConnection(team, model)
  const { orgId } = team
  const s = await shop(team)
  const editor = team.people[EDITOR]!.page
  await openFeature(editor, team)
  await runDocumentAction(editor, 'tests.draft')
  const drawer = editor.locator('[data-agent-drawer]')
  await expect(drawer.locator('[data-chat-skill="draft-test-cases"]')).toBeVisible()
  await expect(drawer.locator('[data-agent-chip]')).toContainText('Shipping')
  await expect(drawer.locator('[data-chat-question]')).toHaveValue((await isInDepth(team)) ? T('tests.draft.featurePageRequest', { feature: 'Shipping' }) : T('tests.draft.featureRequest'))

  // what the agent proposes in its turn (its tools are tested with the platform's own tests)
  const chatId = randomUUID()
  const step = [{ action: 'Order for 49.99 EUR', expected: 'Shipping is added' }]
  const named = (ref: string, more: object = {}) => ({ ruleId: s.rules.get(ref)!.id, ref, text: s.rules.get(ref)!.text, key: '', ...more })
  const cases = [
    { title: 'Just below the limit', steps: step, criteria: [], rules: [named('REQ-SHP-001', { limit: '50 EUR', side: 'below' })] },
    { title: 'One mail', steps: [{ action: 'Order', expected: 'One mail comes' }], criteria: [], rules: [named('REQ-SHP-002')] },
  ]
  const proposal = { id: 'p1', kind: 'test_cases', summary: '2 cases for Shipping', specId: null, specTitle: null, feature: { id: s.featureId, title: 'Shipping' }, cases, applied: null }
  await platformScript([
    '-e',
    `const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })
    const p = ${JSON.stringify(proposal)}
    for (const r of p.cases.flatMap((c) => c.rules)) r.key = (await sql\`select text_key from feature_rules where org_id = '${orgId}' and id = \${r.ruleId}\`)[0].text_key
    await sql.unsafe("insert into spec_agent_chats (id, org_id, project_id, user_id, title) values ($1, $2, $3, $4, 'Shipping')", ['${chatId}', '${orgId}', '${s.projectId}', '${team.people[EDITOR]!.userId}'])
    await sql.unsafe("insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, proposals, finished_at) values ($1, $2, $3, 'agent', 'Two cases.', 'done', 1, $4::text::jsonb, now())", ['${randomUUID()}', '${orgId}', '${chatId}', JSON.stringify([p])])
    await sql.close()`,
  ])
  await openShown(editor, team, at(team, `/ask?chat=${chatId}`), editor.locator('[data-proposal-kind="test_cases"]'))
  const card = editor.locator('[data-proposal-kind="test_cases"]')
  await expect(card.locator('[data-proposal-case]')).toHaveCount(2)
  await expect(card).toContainText('Shipping')
  await expect(card).toContainText('REQ-SHP-001')
  await expectNoSeriousViolations(editor)
  await card.locator('[data-proposal-apply]').click()
  await expect(card.locator('[data-proposal-created]')).toBeVisible()
  await openShown(editor, team, at(team, '/tests/cases/1'), caseRule(editor, 'REQ-SHP-001'))
  await expect(caseRule(editor, 'REQ-SHP-001').locator('select[data-case-rule-limit]')).toHaveValue('below 50 EUR')
  // the rules count the drafts, and the way to them has a filter that can be taken away
  await openRules(editor, team)
  await ruleOf(editor, 'REQ-SHP-002').locator('[data-rule-cases]').click()
  await expect(editor.locator('[data-case-row]')).toHaveCount(1)
  await expect(editor.locator('[data-filter-chip="rule"]')).toBeVisible()
  await editor.locator('[data-filter-chip="rule"] button').click()
  await expect(editor.locator('[data-case-row]')).toHaveCount(2)
})

/** The organisation's shared AI connection to the scripted model, for every workspace. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}
