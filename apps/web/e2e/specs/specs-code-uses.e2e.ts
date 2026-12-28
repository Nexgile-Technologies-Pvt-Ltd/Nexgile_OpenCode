/**
 * DBR-4 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the account's copy of
 * `payroll-demo` on the fake GitHub, Oracle packages with COBOL programs and jobs): what uses a table or a routine.
 *
 * The first two tests give the page answers of a runner (`uses` below, the shape of the real ones), so they need no
 * containers; what the platform itself says without a machine is read before.
 *
 * - **Design**, **Look up uses**, by keyboard as a Viewer: a table's uses grouped by kind and folder, each with its file;
 *   leaving out tests, one kind of use, Back; a name that two things have; a column, marked as found by name; code that is
 *   newer; a name nothing has; 2,000 uses, 200 at a time. axe, 320 px. No repository; no role on the project; the switch.
 * - Why there is no answer, and starting the agent, which the page follows until it answers.
 * - Beside a rule's lines and on a component's page: asked only when opened, the nearest ten, and a link to all.
 *
 * The last one starts the project's agent for real (runner containers, `NEXGILE_DEV_RUNNERS=provider`,
 * docs/cloud/local-stack.md) and reads its code graph: `HRFEED`, in another folder, changes `employees`.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { CODE_USE_KINDS, type CodeUse, type CodeUsesAnswer, type CodeUsesAnswered, type CodeUsesThing } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { caretAtEndOf, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'member@acme.test'
const KEY = 'PAY'
const SHA = 'c0ffee1234567890c0ffee1234567890c0ffee12'

const usesUrl = (team: SpecsTeam, query = '') => `${specsPaths.project(team.orgSlug, KEY)}/uses${query}`
const nameField = (page: Page) => page.locator('[data-uses-name]')
const result = (page: Page) => page.locator('[data-uses-result]')
const group = (page: Page, id: string) => result(page).locator(`[data-uses-group="${id}"]`)
const shown = (page: Page) => result(page).locator('[data-uses-shown]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

const thing = (over: Partial<CodeUsesThing> = {}): CodeUsesThing => ({ match: 'db/tables.sql:1', name: 'employees', what: 'table', file: 'db/tables.sql', line: 1, url: `https://github.com/acme/payroll/blob/${SHA}/db/tables.sql#L1`, in: null, places: 1, uses: null, ...over })
const oneUse = (over: Partial<CodeUse> = {}): CodeUse => {
  const made = { name: 'RAISE_SALARY', what: 'procedure', file: 'db/salary_api.pkb', line: 5, how: 'writes' as const, steps: 1, through: null, in: 'SALARY_API', test: false, ...over }
  return { url: `https://github.com/acme/payroll/blob/${SHA}/${made.file}#L${made.line}`, ...made }
}
const USES: CodeUse[] = [
  oneUse(),
  oneUse({ name: 'TAKE-OVER', what: 'function', file: 'interfaces/hr-feed/HRFEED.cbl', line: 26, in: 'HRFEED' }),
  oneUse({ name: 'SALARY_OF', what: 'function', line: 24, how: 'reads' }),
  oneUse({ name: 'CHECK_PAY', file: 'db/tests/check_pay.sql', line: 2, how: 'reads', in: null, test: true }),
  oneUse({ name: 'STEP010', what: 'step', file: 'interfaces/hr-feed/HRJOB.jcl', line: 3, how: 'runs', steps: 2, through: 'HRFEED', in: 'HRJOB' }),
]

function answered(uses: readonly CodeUse[], query: URLSearchParams, over: Partial<CodeUsesAnswered> = {}): CodeUsesAnswered {
  const inTests = uses.filter((u) => u.test).length
  const kept = uses.filter((u) => query.get('tests') !== 'false' || !u.test)
  const list = kept.filter((u) => !query.get('kind') || u.how === query.get('kind'))
  const offset = Number(query.get('offset') ?? 0)
  return {
    state: 'answered',
    graph: { commit: SHA, builtAt: '2026-12-22T10:00:00.000Z', files: 7, newer: false },
    name: query.get('symbol')!,
    target: thing(),
    column: null,
    matches: [],
    matchesTotal: 1,
    similar: [],
    uses: list.slice(offset, offset + 200),
    total: list.length,
    counts: Object.fromEntries(CODE_USE_KINDS.map((kind) => [kind, kept.filter((u) => u.how === kind).length])) as CodeUsesAnswered['counts'],
    inTests,
    more: false,
    maybe: { uses: [], total: 0 },
    ...over,
  }
}

const YEARLY = [
  thing({ match: 'PAY_API::YEARLY', name: 'YEARLY', what: 'procedure', file: 'db/pay_api.pkb', line: 4, in: 'PAY_API', uses: 3 }),
  thing({ match: 'REPORT_API::YEARLY', name: 'YEARLY', what: 'procedure', file: 'reports/report_api.pkb', line: 9, in: 'REPORT_API', uses: 1 }),
]
const MANY = Array.from({ length: 2_000 }, (_, i) => oneUse({ name: `PROC_${i}`, file: `db/part-${Math.floor(i / 50)}/pkg_${i}.pkb`, line: i + 1, how: i % 2 ? 'reads' : 'writes', in: null }))

/** The answers a runner would give to these names. */
function uses(query: URLSearchParams): CodeUsesAnswer {
  const [symbol, match] = [query.get('symbol')!, query.get('match')]
  switch (symbol.toLowerCase()) {
    case 'yearly': {
      const target = YEARLY.find((one) => one.match === match) ?? null
      return target ? answered([oneUse({ name: 'NIGHTLY', how: 'calls' })], query, { target, matches: YEARLY, matchesTotal: 2 }) : answered([], query, { target: null, matches: YEARLY, matchesTotal: 2 })
    }
    case 'many':
      return answered(MANY, query, { target: thing({ name: 'many' }) })
    case 'nothing':
      return answered([], query, { target: null, matchesTotal: 0, similar: [thing({ name: 'nothing_much', match: 'nothing_much' })] })
    case 'pushed':
      return answered(USES, query, { graph: { commit: SHA, builtAt: '2026-12-22T10:00:00.000Z', files: 7, newer: true } })
    default:
      return answered(query.get('column') ? USES.slice(0, 2) : USES, query, query.get('column') ? { column: { name: query.get('column')!, without: 3, cut: false } } : {})
  }
}

const QUESTION = /\/code-uses\?/
/** Answers the page's questions as `answer` says, and keeps them. */
async function answerUses(page: Page, answer: (query: URLSearchParams, n: number) => CodeUsesAnswer): Promise<URLSearchParams[]> {
  const asked: URLSearchParams[] = []
  await page.route(QUESTION, (route) => {
    const query = new URL(route.request().url()).searchParams
    asked.push(query)
    return route.fulfill({ json: answer(query, asked.length) })
  })
  return asked
}

async function ask(page: Page, name: string, column = ''): Promise<void> {
  await nameField(page).fill(name)
  await page.locator('[data-uses-column]').fill(column)
  await nameField(page).press('Enter')
}

test('DBR-4: a Viewer looks up what uses a table, by keyboard: groups, filters, a name two things have, a column, 2,000 uses; axe, 320 px; no repository, no role, the switch off', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: OUTSIDER, orgRole: 'editor' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
  const project = await createProject(team, { name: 'Payroll', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { page } = team.people[VIEWER]!

  // no repository yet: said, and the owner has the way to connect one
  await openShown(page, team, usesUrl(team), page.locator('[data-uses-no-repository]'))
  await expect(page.locator('[data-uses-no-repository]').getByRole('link')).toHaveCount(0)
  await openShown(team.owner.page, team, usesUrl(team), team.owner.page.locator('[data-uses-no-repository]'))
  await expect(team.owner.page.locator('[data-uses-no-repository]').getByRole('link', { name: en('specs.codeUses.connect') })).toHaveAttribute('href', /\/settings\/repositories$/)
  await clientOf(team).call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })

  // from Design by keyboard; the project's agent never ran, so the platform says that it is asleep and starts nothing
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design?view=text`, page.locator('[data-design-uses]'))
  await page.locator('[data-design-uses]').getByRole('link', { name: en('specs.codeUses.link.open') }).press('Enter')
  await expect(nameField(page)).toBeVisible()
  await expect(result(page)).toHaveCount(0)
  await nameField(page).press('Enter')
  await expect(page.locator('[data-uses-name-missing]')).toHaveText(en('specs.codeUses.nameMissing'))
  await expect(nameField(page)).toBeFocused()
  await page.keyboard.type('employees')
  await page.keyboard.press('Enter')
  await expect(result(page).locator('[data-uses-state="asleep"]')).toContainText(en('specs.codeUses.asleep'))
  expect((await clientOf(team).call('workspaces.list', { params: { orgId }, query: { kind: 'specs_agent' } })).items).toHaveLength(0)

  // the uses: first what changes the table, by folder; then what reads it; then what runs that code
  const asked = await answerUses(page, uses)
  await reloadShown(page, team, group(page, 'direct/writes'))
  await expect(nameField(page)).toHaveValue('employees')
  await expect(result(page).locator('[data-uses-group]')).toHaveCount(3)
  await expect(group(page, 'direct/writes').getByRole('heading', { level: 3 })).toHaveText('Changes this table (2)')
  await expect(group(page, 'direct/writes').locator('[data-uses-folder]')).toHaveText(['db/', 'interfaces/hr-feed/'])
  await expect(group(page, 'direct/writes').getByRole('link', { name: 'interfaces/hr-feed/HRFEED.cbl:26 (opens in a new tab)' })).toHaveAttribute('href', `https://github.com/acme/payroll/blob/${SHA}/interfaces/hr-feed/HRFEED.cbl#L26`)
  await expect(group(page, 'direct/reads').getByRole('heading', { level: 3 })).toHaveText('Reads this table (2)')
  await expect(group(page, 'indirect/runs')).toContainText('STEP010job stepin HRJOBthrough HRFEED')
  await expect(shown(page)).toHaveText('5 of 5 uses shown')
  await expect(result(page).locator('[data-uses-status]')).toHaveText('5 of 5 uses shown')
  await expect(result(page).locator('[data-uses-commit]')).toContainText('As of commit c0ffee1')
  await expect(result(page).locator('[data-uses-newer]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await result(page).screenshot({ path: test.info().outputPath('uses.png') })
  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(page)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await result(page).screenshot({ path: test.info().outputPath('uses-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  // the filters: without tests, only what changes it; a colleague's address answers the same
  await page.locator('[data-uses-hide-tests]').focus()
  await page.keyboard.press('Space')
  await expect(shown(page)).toHaveText('4 of 4 uses shown')
  await expect(result(page).locator('[data-uses-test]')).toHaveCount(0)
  await page.locator('[data-uses-kind="writes"]').press('Enter')
  await expect(shown(page)).toHaveText('2 of 2 uses shown')
  await expect(page.locator('[data-uses-kind="writes"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-uses-kind="reads"]')).toHaveText('Reads 1')
  await expect(page).toHaveURL(/kind=writes/)
  await reloadShown(page, team, shown(page))
  await expect(shown(page)).toHaveText('2 of 2 uses shown')

  // two things of one name: which one, by keyboard; Back is the question again
  await ask(page, 'yearly')
  await expect(result(page).locator('[data-uses-choose="2"]')).toContainText('Which yearly do you mean?')
  const second = result(page).locator('[data-uses-match="REPORT_API::YEARLY"]')
  await expect(second).toContainText('in REPORT_API')
  await expect(second).toContainText('reports/report_api.pkb:9')
  await expect(second).toContainText('1 direct use')
  await expectNoSeriousViolations(page)
  await second.getByRole('link').press('Enter')
  await expect(result(page).locator('[data-uses-of="YEARLY"]')).toBeVisible()
  await expect(group(page, 'direct/calls').getByRole('heading', { level: 3 })).toHaveText('Calls this routine (1)')
  expect(asked.at(-1)!.get('match')).toBe('REPORT_API::YEARLY')
  await expect(result(page).locator('[data-uses-others="1"]')).toBeVisible()
  await page.goBack()
  await expect(result(page).locator('[data-uses-choose="2"]')).toBeVisible()

  // a column is found by name, and the page says so
  await ask(page, 'employees', 'salary')
  await expect(result(page).getByRole('heading', { level: 2 })).toHaveText('Uses of salary in employees')
  await expect(result(page).locator('[data-uses-by-name="salary"]')).toContainText('Found by name')
  await expect(result(page)).toContainText('3 more pieces of code use the table without the word salary.')

  await ask(page, 'pushed')
  await expect(result(page).locator('[data-uses-newer]')).toContainText(en('specs.codeUses.newer'))
  await ask(page, 'nothing')
  await expect(result(page).locator('[data-uses-choices="similar"]')).toContainText('nothing_much')

  // 2,000 uses: 200 with the full number; the last page leaves the focus on the count
  await ask(page, 'many')
  await expect(shown(page)).toHaveText('200 of 2,000 uses shown')
  const more = result(page).locator('[data-uses-more]')
  for (let n = 400; n <= 2_000; n += 200) {
    await more.press('Enter')
    await expect(shown(page)).toHaveText(`${n === 2_000 ? '2,000' : n.toLocaleString('en-US')} of 2,000 uses shown`)
  }
  await expect(more).toHaveCount(0)
  await expect(shown(page)).toBeFocused()
  await expect(result(page).locator('[data-uses-row]')).toHaveCount(2_000)
  await expect(group(page, 'direct/writes').getByRole('heading', { level: 3 })).toHaveText('Changes this table (1,000)')
  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })

  // a member of the organisation without a role on the project: not found, on the page and from the API
  const outsider = team.people[OUTSIDER]!
  outsider.consoleGuard.allow(/spec-projects|404/)
  await openShown(outsider.page, team, usesUrl(team, '?name=employees'), outsider.page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') }))
  await expect(nameField(outsider.page)).toHaveCount(0)
  const refused = await clientOf(team, outsider).call('specs.codeUses.get', { params: { orgId, projectId: project.id }, query: { repository: randomUUID(), symbol: 'employees' } }).then(() => null, (e: { status: number }) => e.status)
  expect(refused).toBe(404)

  // the switch off: the page says so, and Design has no link
  await setFlag('cloud.code_graph', '--deny-org', team.orgSlug)
  try {
    await openShown(page, team, usesUrl(team, '?name=employees'), page.locator('[data-uses-off]'))
    await expect(page.locator('[data-uses-off]')).toHaveText(en('specs.codeUses.off'))
    await expect(nameField(page)).toHaveCount(0)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design?view=text`, page.locator('[data-code-coverage]'))
    await expect(page.locator('[data-design-uses]')).toHaveCount(0)
  } finally {
    await setFlag('cloud.code_graph', '--remove-deny-org', team.orgSlug)
  }
})

test('DBR-4: why there is no answer; the agent is started once and followed until it answers; uses beside a rule and on a component', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
  const project = await createProject(team, { name: 'Payroll', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })
  const { page, consoleGuard } = team.people[EDITOR]!

  let answer: (query: URLSearchParams, n: number) => CodeUsesAnswer = () => ({ state: 'no_graph', reason: 'memory' })
  const asked = await answerUses(page, (query, n) => answer(query, n))
  let starts = 0
  await page.route(/\/code-uses\/start$/, async (route) => {
    starts++
    await new Promise((r) => setTimeout(r, 300))
    answer = (_query, n) => (n < followed + 2 ? { state: 'starting' } : n < followed + 3 ? { state: 'building', current: 3, total: 7 } : answered(USES, _query))
    return route.fulfill({ status: 202, json: { state: 'starting' } })
  })
  let followed = 0

  await openShown(page, team, usesUrl(team, '?name=employees'), result(page).locator('[data-uses-reason="memory"]'))
  await expect(result(page)).toContainText(en('specs.codeUses.noGraph.memory'))
  await expect(result(page).getByRole('button')).toHaveCount(0)
  answer = () => ({ state: 'no_graph', reason: 'off' })
  await page.locator('[data-uses-ask]').click()
  await expect(result(page)).toContainText(en('specs.codeUses.noGraph.off'))
  answer = () => ({ state: 'unavailable', reason: 'too_many_repositories' })
  await page.locator('[data-uses-ask]').click()
  await expect(result(page)).toContainText(en('specs.codeUses.unavailable.tooMany'))
  await expect(result(page).getByRole('button')).toHaveCount(0)
  answer = () => ({ state: 'unavailable', reason: 'no_answer' })
  await page.locator('[data-uses-ask]').click()
  await expect(result(page).locator('[data-uses-again]')).toBeVisible()

  // asleep: a double click starts it once, and the page follows it to the answer
  answer = () => ({ state: 'asleep' })
  await result(page).locator('[data-uses-again]').click()
  const start = result(page).locator('[data-uses-start]')
  await expect(start).toHaveText(en('specs.codeUses.start'))
  await expectNoSeriousViolations(page)
  followed = asked.length
  await start.dblclick()
  await expect(result(page).locator('[data-uses-state="starting"]')).toBeVisible()
  await expect(result(page).locator('[data-uses-state="building"]')).toContainText('3 of 7 files are read', { timeout: 20_000 })
  await expect(shown(page)).toHaveText('5 of 5 uses shown', { timeout: 20_000 })
  expect(starts).toBe(1)

  // the platform fails: said, and Retry asks again
  consoleGuard.allow(/code-uses|503/)
  const down = (route: Route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Down for the test', requestId: 'req_e2e_503' } } })
  await page.route(QUESTION, down)
  await ask(page, 'salary_changes')
  const retry = result(page).getByRole('button', { name: en('specs.project.retry') })
  await expect(retry).toBeVisible({ timeout: 30_000 })
  await page.unroute(QUESTION, down)
  await retry.click()
  await expect(shown(page)).toHaveText('5 of 5 uses shown')

  // beside a rule: nothing is asked before it is opened; the routine is asked about in the file of its lines
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'salaries', title: 'Salaries' } })
  await seedDocument(team, feature.id, ['# Salaries', '', '## Requirements', '', '- REQ-SAL-001: A raise of more than 10 percent is refused.', ''].join('\n'))
  const FILE = 'db/salary_api.pkb'
  const lines = readFileSync(join(import.meta.dirname, '../../../../infra/dev/fixtures/payroll-demo', FILE), 'utf8').split('\n')
  const from = lines.findIndex((l) => /raise_application_error/i.test(l)) + 1
  await clientOf(team, page).call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-SAL-001', target: { kind: 'code', path: FILE, lineFrom: from, lineTo: from, quote: lines[from - 1]!, routine: 'raise_salary' } } }, { idempotencyKey: randomUUID() })
  answer = (query) => answered(MANY.slice(0, 14), query, { target: thing({ name: 'RAISE_SALARY', what: 'procedure', file: FILE, line: 5, match: `${FILE}:5` }) })
  const before = asked.length
  const panel = page.locator('[data-uses-panel="raise_salary"]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/features/salaries`, page.locator('[data-editor-ready="true"]'))
  await openPanel(page, 'sources')
  await expect(panel.locator('[data-uses-open]')).toHaveText('Uses of raise_salary')
  expect(asked).toHaveLength(before)
  await panel.locator('[data-uses-open]').press('Enter')
  await expect(panel.locator('[data-uses-nearest="10"]')).toBeVisible()
  await expect(panel.locator('[data-uses-open]')).toHaveAttribute('aria-expanded', 'true')
  expect(Object.fromEntries(asked.at(-1)!)).toEqual({ repository: expect.any(String), symbol: 'raise_salary', match: FILE })
  await expectNoSeriousViolations(page, { include: '[data-uses-panel]' })
  await page.locator('[data-sources-panel]').screenshot({ path: test.info().outputPath('uses-beside-a-rule.png') })
  const all = panel.locator('[data-uses-all]')
  await expect(all).toHaveText('See all 14 uses')
  await all.click()
  await expect(page).toHaveURL(/\/uses\?.*name=raise_salary/)
  await expect(shown(page)).toHaveText('14 of 14 uses shown')

  // on a component's page
  const design = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'system_design', name: 'payroll-module', title: 'Payroll module', scope: 'module' } })
  await seedDocument(team, design.id, ['---', 'inclusion: manual', 'kind: system-design', 'scope: module', '---', '', '# Payroll module', '', '```component', 'name: SalaryApi', 'responsibility: Raises salaries', '```', ''].join('\n'))
  // the registry reads what a person saved
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design/payroll-module`, page.locator('[data-editor-ready="true"]'))
  await caretAtEndOf(page, 'Payroll module')
  await page.keyboard.type(' of the salaries')
  await expect.poll(async () => (await owner.call('specs.designDocs.components', { params: { orgId, projectId: project.id } })).items.map((i) => i.name), { timeout: 30_000 }).toEqual(['SalaryApi'])
  const component = `${specsPaths.project(team.orgSlug, KEY)}/design/components/SalaryApi`
  await openShown(page, team, component, page.locator('[data-component-uses]'))
  await page.locator('[data-component-uses] [data-uses-open]').click()
  await expect(page.locator('[data-component-uses] [data-uses-nearest="10"]')).toBeVisible()
  expect(asked.at(-1)!.get('symbol')).toBe('SalaryApi')
})

test.describe('with the agent\'s machine', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('DBR-4: the graph of the project\'s agent names the program of another folder that changes a table, and a push shows', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(900_000)
    const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
    const { orgId } = team
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
    const repository = repositories[0]!.fullName
    const project = await createProject(team, { name: 'Payroll', key: KEY, visibility: 'private' })
    await addProjectMember(team, project.id, VIEWER, 'viewer')
    await clientOf(team).call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })
    const reader = team.people[VIEWER]!.page
    try {
      // a Viewer starts it, and the page follows it to the uses
      await openShown(reader, team, usesUrl(team, '?name=employees'), result(reader).locator('[data-uses-start]'))
      await result(reader).locator('[data-uses-start]').click()
      await expect(group(reader, 'direct/writes')).toBeVisible({ timeout: 420_000 })
      const feed = group(reader, 'direct/writes').getByRole('link', { name: 'interfaces/hr-feed/HRFEED.cbl:26 (opens in a new tab)' })
      await expect(feed).toHaveAttribute('href', new RegExp(`/${repository}/blob/[0-9a-f]{40}/interfaces/hr-feed/HRFEED.cbl#L26$`))
      await expect(group(reader, 'direct/writes')).toContainText('RAISE_SALARY')
      await expect(group(reader, 'direct/reads')).toContainText('batch/')
      await expect(group(reader, 'indirect/runs')).toContainText('STEP010')
      await expect(result(reader).locator('[data-uses-newer]')).toHaveCount(0)
      await result(reader).screenshot({ path: test.info().outputPath('uses-real.png') })

      await ask(reader, 'employees', 'salary')
      await expect(result(reader).locator('[data-uses-by-name="salary"]')).toBeVisible()
      await ask(reader, 'no_such_table')
      await expect(result(reader).locator('[data-uses-choose="0"]')).toBeVisible()

      // a push: another program that changes the table, once the graph has it
      await fakeGithub.pushCommit(repository, { 'interfaces/bonus/bonus.sql': 'create or replace procedure pay_bonus is\nbegin\n  update employees set salary = salary * 2;\nend;\n/\n' }, 'Pay a bonus')
      await fakeGithub.sendWebhook('push', undefined, { repo: repository })
      await expect(async () => {
        await openShown(page, team, usesUrl(team, '?name=employees'), group(page, 'direct/writes'))
        await expect(group(page, 'direct/writes')).toContainText('PAY_BONUS', { ignoreCase: true, timeout: 5_000 })
      }).toPass({ timeout: 240_000, intervals: [5_000, 10_000, 15_000] })
      await expect(result(page).locator('[data-uses-newer]')).toHaveCount(0)
    } finally {
      const { items } = await clientOf(team).call('workspaces.list', { params: { orgId }, query: { kind: 'specs_agent' } })
      for (const ws of items) await clientOf(team).call('workspaces.delete', { params: { orgId, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => undefined)
    }
  })
})
