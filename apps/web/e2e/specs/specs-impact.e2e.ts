/**
 * IMP-1 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the account's copy of
 * `payroll-demo` on the fake GitHub): what a spec touches, on its **Impact** tab, and in its approval.
 *
 * - Without the agent's machine, from what Nexgile has itself: a spec without starting points says how to add some; the
 *   rules on the code of a changed rule, another open spec on the feature, and a project the Editor may not see, which is
 *   only counted; an Editor and the Owner mark the same entry; a Viewer reads; the policy keeps the design from being
 *   approved, with the number of open entries, and the dialog says what the tab says; another rule makes it old, **Look
 *   again** keeps the marks; the report of the approval stays as it was; the switch.
 * - A thousand entries (the answers are given to the page): by keyboard, at 320 px, axe.
 *
 * The last one runs the project's agent for real (runner containers, `NEXGILE_DEV_RUNNERS=provider`,
 * docs/cloud/local-stack.md): a change of `employees.salary` names what writes and reads it, and not the module that has
 * a field of the same name; a push to a file that it touches makes the report old. How a report is worked out and who may do what is tested in platform-api
 * (`impact.integration.ts`, `impact-marks.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { IMPACT_GROUPS, type ImpactEntry, type ImpactGroupName, type SpecImpact } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'PAY'
const SALARY = 'db/salary_api.pkb'
const SALARY_CODE = readFileSync(join(import.meta.dirname, '../../../../infra/dev/fixtures/payroll-demo', SALARY), 'utf8')

const FEATURE = ['# Salaries', '', '## Requirements', '', '- REQ-SAL-001 The system shall ask the board for a raise of more than 10 percent.', '- REQ-SAL-002 The system shall keep the old salary of each raise.', '- REQ-SAL-003 The system shall pay on the 25th.', ''].join('\n')
const REQUIREMENTS = ['# Requirements Document', '', '### Requirement 1: Raise', '', '**User Story:** As a manager, I want to raise a salary, so that people stay.', '', '#### Acceptance Criteria', '', '1. WHEN a raise is more than 15 percent THEN the system SHALL ask the board', ''].join('\n')

const impactUrl = (team: SpecsTeam, slug: string, query = '') => `${specsPaths.project(team.orgSlug, KEY)}/s/${slug}/impact${query}`
const tab = (page: Page) => page.locator('[data-impact-tab]')
const sentence = (page: Page) => tab(page).locator('[data-impact-sentence]')
const group = (page: Page, name: ImpactGroupName) => tab(page).locator(`[data-impact-group="${name}"]`)
const entry = (page: Page, name: string) => tab(page).locator('[data-impact-entry]').filter({ has: page.locator('[data-impact-name]').getByText(name, { exact: false }) })
const openCount = (page: Page) => tab(page).locator('[data-impact-open-count]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

/** The project of `payroll-demo` with a feature whose first two rules rest on lines of the salary package, and a spec that changes the first. */
async function payroll(team: SpecsTeam, gitRepositoryId: string) {
  const owner = clientOf(team)
  const { orgId } = team
  const project = await createProject(team, { name: 'Payroll', key: KEY, visibility: 'private' })
  const at = { orgId, projectId: project.id }
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await owner.call('specs.repositories.connect', { params: at, body: { gitRepositoryId } })
  const feature = await owner.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'salaries', title: 'Salaries' } })
  await seedDocument(team, feature.id, FEATURE)
  const lines = SALARY_CODE.split('\n')
  for (const [anchor, words] of [['REQ-SAL-001', '1.1 THEN'], ['REQ-SAL-002', 'INSERT INTO salary_changes']] as const) {
    const at = lines.findIndex((line) => line.includes(words)) + 1
    await owner.call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor, target: { kind: 'code', path: SALARY, lineFrom: at, lineTo: at, quote: lines[at - 1]! } } }, { idempotencyKey: randomUUID() })
  }
  const spec = async (name: string, features: string[]) => {
    const made = await owner.call('specs.specs.create', { params: at, body: { name, type: 'feature', flow: 'requirements-first', features } })
    const { documents } = await owner.call('specs.specs.get', { params: { orgId, specId: made.id } })
    return { ...made, documentId: (kind: string) => documents.find((d) => d.kind === kind)!.id }
  }
  const raise = await spec('Raise by the board', [feature.id])
  await seedDocument(team, raise.documentId('requirements'), REQUIREMENTS)
  const rules = (await owner.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })).items
  await owner.call('specs.ruleChanges.create', { params: { orgId, specId: raise.id }, body: { criterionId: '1.1', ruleId: rules[0]!.id, action: 'change' } })
  return { project, feature, raise, rules, spec }
}

test('IMP-1: the Impact tab without the agent: how to add starting points, marks of two people, a Viewer, a hidden project, the policy and the dialog, an old report, the report of the approval, the switch; axe, 320 px', async ({ browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
  const repository = repositories[0]!
  const { raise, spec, feature, rules } = await payroll(team, repository.id)
  const owner = clientOf(team)
  const page = team.owner.page
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  await spec('Bonus in summer', [feature.id])
  const plain = await spec('New letterhead', [])
  // a project of the owner alone, on the same code
  const hidden = await createProject(team, { name: 'Severance plan', key: 'SEV', visibility: 'private' })
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: hidden.id }, body: { gitRepositoryId: repository.id } })

  // a spec without links to code: how to add starting points, before and after a look
  await openShown(viewer, team, impactUrl(team, plain.slug), tab(viewer))
  await expect(tab(viewer)).toContainText(en('specs.impact.none.textReader'))
  await expect(tab(viewer).getByRole('button')).toHaveCount(0)
  await openShown(editor, team, impactUrl(team, plain.slug), tab(editor))
  await expect(tab(editor).locator('[data-impact-how-to-start]')).toContainText(en('specs.impact.starts.how.files'))
  await expectNoSeriousViolations(editor, { include: '[data-impact-tab]' })
  await tab(editor).locator('[data-impact-look="first"]').press('Enter')
  await expect(tab(editor).locator('[data-impact-starts="0"]')).toContainText(en('specs.impact.starts.how.rules'), { timeout: 60_000 })

  // the spec that changes a rule, from its document's page by the tab, which on the new screens is an entry of its menu
  await openShown(editor, team, `${specsPaths.project(team.orgSlug, KEY)}/s/${raise.slug}`, editor.locator('[data-editor-ready="true"]'))
  await (await inDocumentMenu(editor, '[data-impact-tab-link]')).press('Enter')
  await expect(tab(editor)).toBeVisible()
  if (!HAS_NEW_SCREENS) await expect(editor.locator('[data-impact-tab-link]')).toHaveAttribute('aria-current', 'page')
  await tab(editor).locator('[data-impact-look="first"]').click()
  await expect(entry(editor, 'ask the board')).toContainText(en('specs.impact.how.changes'), { timeout: 60_000 })
  await expect(entry(editor, 'keep the old salary')).toContainText(en('specs.impact.how.sameFile'))
  await expect(group(editor, 'specs')).toContainText('Bonus in summer')
  await expect(sentence(editor)).toContainText('2 rules')
  await expect(sentence(editor)).toContainText('It is not known whether 2 of these rules have a test.')
  await expect(tab(editor).locator('[data-impact-missing="asleep"]')).toContainText(en('specs.impact.missing.asleep'))
  // a project the editor may not see is counted without its name
  await expect(group(editor, 'projects').locator('[data-impact-hidden="1"]')).toHaveText('1 more you cannot open')
  await expect(tab(editor)).not.toContainText('Severance')
  await openShown(page, team, impactUrl(team, raise.slug), entry(page, 'Severance plan'))
  await expectNoSeriousViolations(editor, { include: '[data-impact-tab]' })
  await editor.screenshot({ path: test.info().outputPath('impact.png') })

  // marks: by keyboard, the focus stays; the other person's is beside it
  const open = Number(await openCount(editor).getAttribute('data-impact-open-count'))
  const board = entry(editor, 'ask the board')
  await board.locator('[data-impact-looked-at]').focus()
  await editor.keyboard.press('Space')
  await expect(board.locator('[data-impact-looked-at]')).toHaveAttribute('aria-pressed', 'true')
  await expect(board.locator('[data-impact-looked-at]')).toBeFocused()
  await expect(openCount(editor)).toHaveAttribute('data-impact-open-count', String(open - 1))
  await editor.keyboard.press('Tab')
  await editor.keyboard.press('Enter')
  await expect(board.locator('[data-impact-reason]')).toBeFocused()
  await expect(board.locator('[data-impact-reason-save]')).toBeDisabled()
  await expectNoSeriousViolations(editor, { include: '[data-impact-reason-form]' })
  await editor.keyboard.press('Escape')
  await expect(board.locator('[data-impact-not-affected]')).toBeFocused()

  await reloadShown(page, team, entry(page, 'ask the board'))
  const theirs = entry(page, 'ask the board')
  await expect(theirs.locator('[data-impact-mark="looked_at"]')).toHaveCount(1)
  await theirs.locator('[data-impact-not-affected]').click()
  await theirs.locator('[data-impact-reason]').fill('Only the number changes 🙂')
  await theirs.locator('[data-impact-reason-save]').press('Enter')
  await expect(theirs.locator('[data-impact-mark="not_affected"]')).toContainText('Only the number changes 🙂')
  await expect(theirs.locator('[data-impact-mark="looked_at"]')).toHaveCount(1)
  await expect(theirs.locator('[data-impact-not-affected]')).toBeFocused()

  // a Viewer reads all of it and has nothing to press
  await openShown(viewer, team, impactUrl(team, raise.slug), entry(viewer, 'ask the board'))
  await expect(entry(viewer, 'ask the board').locator('[data-impact-mark]')).toHaveCount(2)
  await expect(tab(viewer).getByRole('button')).toHaveCount(0)
  await viewer.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(viewer)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(viewer, { include: '[data-impact-tab]' })
  await viewer.setViewportSize({ width: 1280, height: 800 })

  // the policy, from the settings of the spec's approvals
  await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
  await page.locator('[data-policy-block="impact"]').check()
  await page.locator('[data-approval-policy-save]').click()
  await expect(page.locator('[data-policy-block="impact"]')).toHaveCount(0)
  await owner.call('specs.phases.approve', { params: { orgId, specId: raise.id, phase: 'requirements' }, body: { revision: (await owner.call('specs.approvals.get', { params: { orgId, specId: raise.id } })).phases[0]!.revision! } })
  await reloadShown(page, team, entry(page, 'ask the board'))
  const approve = () => pressStep(page, 'design', 'approve')
  const notice = page.locator('[data-approve-impact]')
  await approve()
  await expect(notice.locator('[data-approve-impact-blocks]')).toHaveText(en('specs.impact.approve.blocks'))
  // the same numbers as the tab
  expect(await notice.locator('[data-impact-sentence]').getAttribute('data-impact-sentence')).toBe(await sentence(page).getAttribute('data-impact-sentence'))
  expect(await notice.locator('[data-impact-sentence]').innerText()).toBe(await sentence(page).innerText())
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="approve-phase"]' })
  await page.locator('[data-settings-dialog="approve-phase"]').screenshot({ path: test.info().outputPath('approve-blocked.png') })
  consoleGuard.allow(/\/phases\/design\/approve/)
  await page.locator('[data-approve-confirm]').click()
  await expect(page.locator('[data-specs-problem="specs.approvals.errors.impact"]')).toContainText(/Nobody has looked at \d+ entr/)
  // its link leads to the list, so the dialog does not stay on top of it
  await notice.locator('[data-approve-impact-link]').click()
  await expect(page.locator('[data-settings-dialog="approve-phase"]')).toHaveCount(0)

  // every group at once, taken back, and again
  for (const name of IMPACT_GROUPS) {
    const all = group(page, name).locator('[data-impact-mark-all]')
    if (await all.count()) {
      await all.click()
      await expect(group(page, name).locator('[data-impact-mark-undo]')).toBeFocused()
    }
  }
  const undo = group(page, 'rules').locator('[data-impact-mark-undo]')
  if (await undo.count()) {
    await undo.press('Enter')
    await expect(undo).toHaveCount(0)
    await expect(openCount(page)).not.toHaveAttribute('data-impact-open-count', '0')
  }
  const rest = tab(page).locator('[data-impact-open] [data-impact-looked-at]')
  for (let left = await rest.count(); left > 0; left--) {
    await rest.first().click()
    await expect(rest).toHaveCount(left - 1)
  }
  await expect(openCount(page)).toHaveText(en('specs.impact.allLookedAt'))
  await approve()
  await expect(notice).toHaveAttribute('data-approve-impact', '0')
  await page.locator('[data-approve-confirm]').click()
  await expect(page.locator('[data-settings-dialog="approve-phase"]')).toHaveCount(0)

  // the design is approved: the spec changes another rule, so the report is old, and a new look keeps the marks of what is the same
  const before = await tab(page).getAttribute('data-impact-tab')
  await owner.call('specs.ruleChanges.create', { params: { orgId, specId: raise.id }, body: { criterionId: '1.1', ruleId: rules[1]!.id, action: 'change' } })
  await reloadShown(page, team, tab(page).locator('[data-impact-old]'))
  await expect(tab(page).locator('[data-impact-old]')).toContainText(en('specs.impact.old.starts'))
  await tab(page).locator('[data-impact-look="again"]').click()
  await expect(tab(page)).not.toHaveAttribute('data-impact-tab', before!, { timeout: 60_000 })
  await expect(tab(page).locator('[data-impact-old]')).toHaveCount(0)
  await expect(entry(page, 'ask the board').locator('[data-impact-mark]:not([data-impact-mark-changed])')).toHaveCount(2)
  await expect(openCount(page)).toHaveAttribute('data-impact-open-count', '0')

  // the auditor: the report of the approval, from the history of the approvals, as it was
  const { history } = await owner.call('specs.approvals.get', { params: { orgId, specId: raise.id } })
  const kept = history.approvals.find((a) => a.phase === 'design')!
  await entry(page, 'keep the old salary').locator('[data-impact-looked-at]').click()
  await openShown(viewer, team, impactUrl(team, raise.slug, `?approval=${kept.id}`), tab(viewer).locator('[data-impact-approval]'))
  await expect(tab(viewer)).toHaveAttribute('data-impact-tab', before!)
  await expect(tab(viewer).locator('[data-impact-approval]')).toContainText(en('specs.impact.approval.noneOpen'))
  await expect(entry(viewer, 'keep the old salary').locator('[data-impact-mark]')).toHaveCount(1)
  await openShown(viewer, team, `${specsPaths.project(team.orgSlug, KEY)}/s/${raise.slug}/design`, viewer.locator('[data-editor-ready="true"]'))
  await openPanel(viewer, 'approvals')
  await viewer.locator('[data-history-impact="0"] a').first().click()
  await expect(tab(viewer).locator('[data-impact-approval]')).toBeVisible()
  await tab(viewer).locator('[data-impact-approval] a').click()
  await expect(tab(viewer).locator('[data-impact-approval]')).toHaveCount(0)

  // the switch: no tab, and its address says why
  await setFlag('specs.impact', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, impactUrl(team, raise.slug), editor.locator('[data-specs-problem="specs.impact.errors.off"]'))
    await expect(editor.locator('[data-impact-tab-link]')).toHaveCount(0)
  } finally {
    await setFlag('specs.impact', '--remove-deny-org', team.orgSlug)
  }
})

const AT = '2026-12-23T08:00:00.000Z'
const made = (name: string, i: number): ImpactEntry => ({ key: `${IMPACT_GROUPS.findIndex((g) => name.startsWith(g)).toString(16)}${i.toString(16)}`.padStart(32, '0'), name: `${name} ${i}`, what: '', how: 'same_feature', steps: 1, through: null, in: null, repository: null, file: null, line: null, url: null, target: null, project: null, tested: null, testsInCode: null, hold: null, from: [], marks: [] })

/** The answers of a report with a thousand entries, which keeps the marks it is given. */
async function answerThousand(page: Page, specId: string): Promise<number[]> {
  const full: ImpactGroupName[] = ['code', 'rules', 'specs', 'work_items', 'test_cases']
  const groups = Object.fromEntries(IMPACT_GROUPS.map((name) => {
    const entries = full.includes(name) ? Array.from({ length: 200 }, (_, i) => made(name, i)) : []
    return [name, { total: entries.length, hidden: 0, entries }]
  })) as NonNullable<SpecImpact['report']>['groups']
  const every = Object.values(groups).flatMap((g) => g.entries)
  const open = () => every.filter((e) => e.marks.length === 0).length
  const report = { id: randomUUID(), askedAt: AT, askedByName: 'Olivia Owner', finishedAt: AT, names: [], starts: [], repositories: [], counts: { files: 200, modules: 9, routes: 0, jobs: 0, rules: 200, rulesWithoutTest: 0, rulesTestUnknown: 200, specs: 200 }, groups, missing: [], old: null }
  const presses: number[] = []
  await page.route(/\/api\/v1\/.*\/impact(\/marks)?$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fulfill({ json: { specId, report: { ...report, open: open() }, looking: null, failedAt: null, approval: null } satisfies SpecImpact })
    const { keys, mark } = route.request().postDataJSON() as { keys: string[]; mark: 'looked_at' | null }
    presses.push(keys.length)
    const marked = every.filter((e) => keys.includes(e.key))
    for (const e of marked) e.marks = mark ? [{ mark, reason: null, byName: 'Eddie Editor', at: AT, isMine: true, isChanged: false }] : []
    return route.fulfill({ json: { reportId: report.id, entries: marked.map(({ key, marks }) => ({ key, marks })), open: open() } })
  })
  return presses
}

test('IMP-1: a thousand entries by keyboard: to a group, 50 at a time, all shown at once, only the open ones; 320 px, axe', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Payroll', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const spec = await clientOf(team).call('specs.specs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Raise by the board', type: 'feature', flow: 'requirements-first' } })
  const { page } = team.people[EDITOR]!
  const presses = await answerThousand(page, spec.id)
  const started = Date.now()
  await openShown(page, team, impactUrl(team, spec.slug), group(page, 'test_cases'))
  console.log(`IMP-1: a report of 1,000 entries shows after ${Date.now() - started} ms`)
  await expect(openCount(page)).toContainText('1,000')
  await expect(tab(page).locator('[data-impact-entry]')).toHaveCount(250)

  // to the rules, and on: the next 50 take the focus
  await tab(page).locator('[data-impact-jump="rules"]').press('Enter')
  await expect(group(page, 'rules').getByRole('heading', { level: 2 })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(group(page, 'rules').locator('[data-impact-mark-all="50"]')).toBeFocused()
  await group(page, 'rules').locator('[data-impact-more]').press('Enter')
  await expect(group(page, 'rules').locator('[data-impact-entry]')).toHaveCount(100)
  await expect(group(page, 'rules').locator('[data-impact-entry]').nth(50).locator('[data-impact-looked-at]')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(openCount(page)).toContainText('999')

  // all that are shown, in one press; a second press while it runs asks once
  const all = group(page, 'rules').locator('[data-impact-mark-all]')
  await all.focus()
  await page.keyboard.press('Enter')
  await expect(group(page, 'rules').locator('[data-impact-mark-undo="99"]')).toBeFocused()
  await expect(openCount(page)).toContainText('900')
  expect(presses).toEqual([1, 99])

  // only the open ones: they stay under the hand that marks them
  await tab(page).locator('[data-impact-only-open]').press('Space')
  await expect(group(page, 'rules').locator('[data-impact-entry]').first()).toContainText('rules 100')
  const first = group(page, 'rules').locator('[data-impact-entry]').first()
  await first.locator('[data-impact-looked-at]').press('Space')
  await expect(first.locator('[data-impact-looked-at]')).toHaveAttribute('aria-pressed', 'true')
  await expect(first).toContainText('rules 100')
  await expect(openCount(page)).toContainText('899')

  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(page)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page, { include: '[data-impact-tab]' })
  await page.screenshot({ path: test.info().outputPath('impact-320.png') })
})

test.describe('with the agent\'s machine', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('IMP-1: a change of employees.salary names the program that writes it, the report that reads it and the rules on that code, not a module with a field of the same name; a new look keeps the marks', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(900_000)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const { orgId } = team
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
    const repository = repositories[0]!
    await fakeGithub.pushCommit(repository.fullName, { 'crm/leads.sql': 'CREATE TABLE leads (id NUMBER PRIMARY KEY, salary NUMBER);\nCREATE OR REPLACE PROCEDURE guess_lead IS\nBEGIN\n  UPDATE leads SET salary = 1;\nEND;\n/\n' }, 'Leads have a salary too')
    const { raise, spec, feature } = await payroll(team, repository.id)
    await spec('Bonus in summer', [feature.id])
    try {
      await openShown(page, team, impactUrl(team, raise.slug), tab(page))
      await tab(page).locator('[data-impact-name-field]').fill('employees.salary')
      await page.keyboard.press('Enter')
      await expect(tab(page).locator('[data-impact-look="wake"]')).toBeVisible({ timeout: 60_000 })
      await tab(page).locator('[data-impact-look="wake"]').click()
      await expect(tab(page).locator('[data-impact-looking="waiting"]')).toBeVisible({ timeout: 60_000 })
      await expect(group(page, 'code')).toBeVisible({ timeout: 600_000 })
      await expect(group(page, 'code')).toContainText('HRFEED')
      await expect(group(page, 'code')).toContainText('batch/PAYRUN.cbl')
      await expect(group(page, 'jobs')).toContainText('HRJOB')
      await expect(entry(page, 'ask the board')).toBeVisible()
      await expect(entry(page, 'keep the old salary')).toBeVisible()
      await expect(group(page, 'specs')).toContainText('Bonus in summer')
      await expect(tab(page)).not.toContainText(/guess_lead/i)
      await expect(tab(page)).not.toContainText('crm/')
      await page.screenshot({ path: test.info().outputPath('impact-real.png') })

      const feed = group(page, 'code').locator('[data-impact-entry]').filter({ hasText: 'interfaces/hr-feed/HRFEED.cbl' }).first()
      await feed.locator('[data-impact-looked-at]').click()
      await expect(feed.locator('[data-impact-mark="looked_at"]')).toHaveCount(1)
      await fakeGithub.pushCommit(repository.fullName, { [SALARY]: `-- The board meets twice a year.\n${SALARY_CODE}` }, 'Say when the board meets')
      await fakeGithub.sendWebhook('push', undefined, { repo: repository.fullName })
      await expect(tab(page).locator('[data-impact-old]')).toBeVisible({ timeout: 60_000 })
      const before = await tab(page).getAttribute('data-impact-tab')
      await tab(page).locator('[data-impact-look="again"]').click()
      await expect(tab(page)).not.toHaveAttribute('data-impact-tab', before!, { timeout: 120_000 })
      await expect(group(page, 'code').locator('[data-impact-entry]').filter({ hasText: 'interfaces/hr-feed/HRFEED.cbl' }).first().locator('[data-impact-mark="looked_at"]:not([data-impact-mark-changed])')).toHaveCount(1)
    } finally {
      const { items } = await clientOf(team).call('workspaces.list', { params: { orgId }, query: { kind: 'specs_agent' } })
      for (const ws of items) await clientOf(team).call('workspaces.delete', { params: { orgId, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => undefined)
    }
  })
})
