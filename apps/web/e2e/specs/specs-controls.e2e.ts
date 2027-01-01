/**
 * SCP-7 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`), with a made-up catalogue of 60 controls:
 *
 * - The matrix is a table with a caption and headings; each control has one state and the numbers add up to 60; a proof
 *   that is added, a proposed link that is accepted by the sentence that led to it, and a test that fails change the state
 *   at once. Nothing on the pages says "compliant".
 * - The gaps say why a control is not proved and what to do; a control whose words changed still holds with one press.
 * - A Viewer sees all of it and has nothing to press; a person of another organisation gets the not-found page.
 * - The files of a frozen release name it and its time, and are the same byte for byte after the project changed.
 * - A list of the organisation: made by its Owner, used by a project, read by an Editor who cannot change it.
 * - The keyboard alone, 320 px, and axe.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { CONTROL_LIMITS, CONTROL_STATES, type Control, type ControlState } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, seedDocument, SPEC_NAME, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { pressTool, toolOrMenu } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const NAME = 'Made-up Security Standard 2027 🏛️'
const CONTROLS = 60
const STORY = 'As a clerk, I want to sign in safely, so that nobody else reads the orders.'
const CRITERIA = ['WHEN a person signs in THE SYSTEM SHALL ask for a second factor.', 'THE SYSTEM SHALL record each sign-in.', 'THE SYSTEM SHALL lock an account after five failures.']
const requirements = ['# Requirements Document', '', '## Introduction', '', 'Orders of the town.', '', '### Requirement 1: Sign in', '', `**User Story:** ${STORY}`, '', '#### Acceptance Criteria', '', ...CRITERIA.map((c, i) => `${i + 1}. ${c}`), ''].join('\n')
/** How many controls of the catalogue are in each state. */
const COUNTS: Record<ControlState, number> = { covered_proved: 20, covered_no_proof: 20, proof_too_old: 5, not_covered: 10, not_relevant: 5 }

const inDays = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const demandsPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/demands${query}`
const regulationsPath = (team: SpecsTeam) => `/o/${team.orgSlug}/specs/regulations`
const matrix = (page: Page) => page.locator('[data-control-matrix]')
const rows = (page: Page) => page.locator('[data-control-matrix] tbody tr')
const rowOf = (page: Page, number: string) => page.locator(`[data-control-matrix] tr[data-control-number="${number}"]`)
const gapOf = (page: Page, number: string) => page.locator(`[data-control-gaps] > [data-control-number="${number}"]`)
const count = (page: Page, key: string) => page.locator(`[data-control-count="${key}"] [data-count]`)
const dialog = (page: Page, name = 'demand') => page.locator(`[data-settings-dialog="${name}"]`)
const cutOff = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const saysCompliant = (page: Page) => page.evaluate(() => /complian|complies/i.test(document.body.innerText))

/** Presses Tab until the focus is on `selector` (at most `times`). */
async function tabTo(page: Page, selector: string, times = 60): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${selector}`)
}

interface Catalogue {
  target: EditorSpec
  documentId: string
  listId: string
  /** By number, `A.1` to `A.60`. */
  ids: Map<string, string>
  /** What the failing test case is in its run. */
  caseId: string
}

/**
 * The catalogue: 1 to 20 are linked to a criterion whose test passed, 21 to 30 to one whose test failed, 31 to 40 to one
 * without a test, 41 to 45 have a proof that ended, 46 to 55 have nothing, and 56 to 60 are not relevant.
 */
async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<Catalogue> {
  const client = clientOf(team)
  const { orgId } = team
  const target = await editorSpec(team, roles, 'CTL')
  const projectId = target.project.id
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, requirements)
  const list = await client.call('specs.demandLists.create', { params: { orgId, projectId }, body: { name: NAME, kind: 'regulation', fileIds: [] } }, { idempotencyKey: randomUUID() })
  const params = { orgId, projectId, listId: list.id }
  const numbered = Array.from({ length: CONTROLS }, (_, i) => i + 1)
  const ids = new Map(numbered.map((n) => [`A.${n}`, randomUUID()]))
  const row = (n: number) => `(${[ids.get(`A.${n}`)!, orgId, list.id].map(literal).join(', ')}, 1, ${n}, ${[`A.${n}`, `a.${n}`, `Control ${n}`, `What control ${n} asks for, in our own words.`, createHash('sha256').update(`${n}`).digest('hex')].map(literal).join(', ')}, 'must', '{Annex A}', 'listed', 'person')`
  await systemSql([`insert into demands (id, org_id, list_id, edition, position, number, number_key, title, body, text_key, kind, heading_path, status, source) values ${numbered.map(row).join(', ')}`])
  const link = async (n: number, anchor: string) => void (await client.call('specs.demandLinks.create', { params: { ...params, demandId: ids.get(`A.${n}`)! }, body: { documentId, anchor } }))
  for (let n = 1; n <= 40; n++) await link(n, n <= 20 ? '1.1' : n <= 30 ? '1.2' : '1.3')
  const newCase = async (title: string, anchor: string) => (await client.call('specs.testCases.create', { params: { orgId, projectId }, body: { title, status: 'active', steps: [{ action: 'Do it', expected: 'It works' }], criteria: [`${target.spec.slug}:${anchor}`] } })).testCase.id
  const [passes, fails] = [await newCase('A second factor is asked for', '1.1'), await newCase('Sign-ins are recorded <b>', '1.2')]
  await runTests(team, projectId, { [passes]: 'pass', [fails]: 'fail' })
  for (let n = 41; n <= 45; n++) await client.call('specs.controlProofs.create', { params: { ...params, demandId: ids.get(`A.${n}`)! }, body: { kind: 'link', title: `Report ${n}`, url: 'https://proofs.example.test/report', goodUntil: inDays(1) } }, { idempotencyKey: randomUUID() })
  await systemSql([`update control_proofs set good_until = ${literal(inDays(-3))} where org_id = ${literal(orgId)}`])
  await client.call('specs.demands.changeMany', { params, body: { changes: numbered.slice(55).map((n) => ({ demandId: ids.get(`A.${n}`)!, revision: 0, state: 'not_a_demand' as const, reason: 'We hold no cards.' })) } })
  return { target, documentId, listId: list.id, ids, caseId: passes }
}

/** A run of the project's cases, with a result for each. */
async function runTests(team: SpecsTeam, projectId: string, results: Record<string, 'pass' | 'fail'>): Promise<void> {
  const client = clientOf(team)
  const { orgId } = team
  const { run } = await client.call('specs.testRuns.create', { params: { orgId, projectId }, body: { name: 'Release check', caseIds: Object.keys(results) } }, { idempotencyKey: randomUUID() })
  for (const execution of (await client.call('specs.testRuns.executions', { params: { orgId, runId: run.id }, query: { limit: 100, groupBy: 'none' } })).items) {
    await client.call('specs.testExecutions.update', { params: { orgId, executionId: execution.id }, body: { version: execution.version, result: results[execution.caseId!]!, comment: 'Seen.' } })
  }
}

const openView = (page: Page, team: SpecsTeam, at: Catalogue, view: 'matrix' | 'gaps', more = '') =>
  openShown(page, team, demandsPath(team, 'CTL', `?list=${at.listId}&view=${view}${more}`), page.locator(view === 'matrix' ? '[data-control-matrix]' : '[data-control-gaps]'))
const numbersOf = async (page: Page) => Object.fromEntries(await Promise.all(CONTROL_STATES.map(async (s) => [s, Number(await count(page, s).textContent())] as const)))
const controlOf = async (team: SpecsTeam, at: Catalogue, number: string): Promise<Control> =>
  (await clientOf(team).call('specs.controls.list', { params: { orgId: team.orgId, projectId: at.target.project.id, listId: at.listId }, query: { demandId: at.ids.get(number)! } })).items[0]!

test('the matrix of 60 controls: one state each, changed by a proof, by a proposed link and by a test that fails; the gaps; a Viewer only reads', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const at = await setUp(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  // from the list to its matrix: a table with a name, a heading for each column and each row
  await openShown(editor, team, demandsPath(team, 'CTL', `?list=${at.listId}`), editor.locator('[data-demand-list-page]'))
  await editor.getByRole('link', { name: en('specs.controls.view.matrix'), exact: true }).or(editor.getByRole('button', { name: en('specs.controls.view.matrix'), exact: true })).click()
  const table = editor.getByRole('table', { name: en('specs.controls.matrix.caption', { list: NAME }) })
  await expect(table).toBeVisible()
  await expect(table.getByRole('columnheader')).toHaveText(['control', 'state', 'requirements', 'tests', 'proofs', 'owner'].map((c) => en(`specs.controls.file.columns.${c}`)))
  // the rest of a long list follows on request
  while (await editor.locator('[data-controls-more]').isVisible()) {
    const before = await rows(editor).count()
    await editor.locator('[data-controls-more]').click()
    await expect.poll(() => rows(editor).count()).toBeGreaterThan(before)
  }
  await expect(table.getByRole('rowheader')).toHaveCount(CONTROLS)
  await expect(editor.locator('[data-control-matrix] [data-control-state]')).toHaveCount(CONTROLS)
  expect(await numbersOf(editor)).toEqual(COUNTS)
  await expect(count(editor, 'all')).toHaveText(String(CONTROLS))
  await expect(rowOf(editor, 'A.21').locator('[data-control-reason="test_failed"], [data-control-tests]').first()).toBeVisible()
  await expect(rowOf(editor, 'A.41')).toContainText('Report 41')
  await expect(rowOf(editor, 'A.56')).toContainText('We hold no cards.')
  expect(await saysCompliant(editor)).toBe(false)
  await expectNoSeriousViolations(editor, { include: '[data-demands]' })

  // a number shows its controls, and the address keeps it
  await count(editor, 'not_covered').click()
  await expect(rows(editor)).toHaveCount(COUNTS.not_covered)
  await expect(editor).toHaveURL(/control=not_covered/)
  await editor.goBack()
  await expect(rows(editor)).not.toHaveCount(COUNTS.not_covered)
  await editor.goForward()
  await expect(rows(editor)).toHaveCount(COUNTS.not_covered)

  // a proof: what is wrong is said at its field, and the control is proved once it is right
  await rowOf(editor, 'A.46').locator('[data-control-open]').click()
  await expect(dialog(editor).locator('[data-control-section="not_covered"]')).toBeVisible()
  await dialog(editor).locator('[data-proof-add]').click()
  await dialog(editor).locator('[data-proof-save]').click()
  await expect(dialog(editor).locator('[data-proof-field="url"]')).toBeFocused()
  await dialog(editor).locator('[data-proof-field="url"]').fill('https://proofs.example.test/<b>')
  await dialog(editor).locator('[data-proof-field="title"]').fill('Prüfbericht 日本語 <img src=x>')
  await dialog(editor).locator('[data-proof-field="goodUntil"]').fill(inDays(CONTROL_LIMITS.proofYears * 366 + 5))
  await dialog(editor).locator('[data-proof-save]').click()
  await expect(dialog(editor).locator('[data-proof-field="goodUntil"]')).toBeFocused()
  await dialog(editor).locator('[data-proof-field="goodUntil"]').fill(inDays(30))
  // pressed twice, it is added once
  await dialog(editor).locator('[data-proof-save]').dblclick()
  await expect(dialog(editor).locator('[data-control-section="covered_proved"]')).toBeVisible()
  await expect(dialog(editor).locator('[data-proof]')).toHaveCount(1)
  await expect(dialog(editor).locator('[data-proof]')).toContainText('Prüfbericht 日本語 <img src=x>')
  // renewed, it says the new day and its form is closed; a day that is over is refused
  await dialog(editor).locator('[data-proof-renew]').click()
  await dialog(editor).locator('[data-proof-day]').fill(inDays(-1))
  await dialog(editor).locator('[data-proof-renew-save]').click()
  await expect(dialog(editor).locator('[data-proof-day]')).toBeFocused()
  await dialog(editor).locator('[data-proof-day]').fill(inDays(60))
  await dialog(editor).locator('[data-proof-renew-save]').click()
  await expect(dialog(editor).locator('[data-proof-renew]')).toBeVisible()
  await expect(dialog(editor).locator('[data-proof-day]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="demand"]' })
  await editor.keyboard.press('Escape')
  await expect(dialog(editor)).toHaveCount(0)
  await expect(count(editor, 'covered_proved')).toHaveText('21')
  await expect(rows(editor)).toHaveCount(COUNTS.not_covered - 1)

  // what an agent proposes for a whole requirement shows the sentence that led to it, and is accepted by a person
  const control = at.ids.get('A.47')!
  await systemSql([`insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, reason, quote, source) values (${[randomUUID(), team.orgId, at.target.project.id, control, at.documentId, '1', 'Sign in', 'proposed', 'Both ask for a safe sign-in.', STORY, 'agent'].map(literal).join(', ')})`])
  await reloadShown(editor, team, matrix(editor))
  await expect(rowOf(editor, 'A.47').locator('[data-control-proposed="1"]')).toBeVisible()
  await rowOf(editor, 'A.47').locator('[data-control-open]').click()
  await expect(dialog(editor).locator('[data-requirement-sentence]')).toContainText(STORY)
  await dialog(editor).locator('[data-requirement-accept]').click()
  await expect(dialog(editor).locator('[data-control-section="covered_no_proof"]')).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(count(editor, 'covered_no_proof')).toHaveText('21')

  // a test that fails changes the state the same day
  await runTests(team, at.target.project.id, { [at.caseId]: 'fail' })
  expect(await controlOf(team, at, 'A.1')).toMatchObject({ state: 'covered_no_proof', reasons: ['test_failed'] })

  // the gaps: why each is not proved, and what to do
  await openView(editor, team, at, 'gaps')
  await expect(count(editor, 'test_failed')).toHaveText('31')
  await expect(count(editor, 'no_requirement')).toHaveText(String(COUNTS.not_covered - 2))
  await count(editor, 'proof_ended').click()
  await expect(editor.locator('[data-control-gaps="5"]')).toBeVisible()
  await expect(gapOf(editor, 'A.41')).toContainText(en('specs.controls.gaps.step.proofEnded'))
  await count(editor, 'test_failed').click()
  await expect(gapOf(editor, 'A.21').locator('[data-control-run]')).toHaveCount(1)
  await expect(gapOf(editor, 'A.21')).toContainText('Sign-ins are recorded <b>')
  await expect(gapOf(editor, 'A.21').locator('b')).toHaveCount(0)
  expect(await saysCompliant(editor)).toBe(false)
  await expectNoSeriousViolations(editor, { include: '[data-demands]' })
  // its words are new since it was proved: it is a gap until a person looked at it
  await systemSql([`insert into demand_answers (org_id, project_id, demand_id, recheck_at) values (${[team.orgId, at.target.project.id, at.ids.get('A.46')!].map(literal).join(', ')}, now())`])

  // the Viewer reads the same and changes nothing
  await openView(viewer, team, at, 'matrix')
  await expect(count(viewer, 'all')).toHaveText(String(CONTROLS))
  await expect(viewer.locator('[data-demand-add], [data-demand-list-edit], [data-control-holds]')).toHaveCount(0)
  await rowOf(viewer, 'A.46').locator('[data-control-open]').click()
  await expect(dialog(viewer).locator('[data-proof]')).toHaveCount(1)
  await expect(dialog(viewer).locator('[data-proof-add], [data-proof-renew], [data-proof-delete], [data-control-holds], [data-demand-save]')).toHaveCount(0)
  await viewer.keyboard.press('Escape')
  await openView(viewer, team, at, 'gaps')
  await expect(gapOf(viewer, 'A.46').locator('[data-control-reason="control_changed"]')).toBeVisible()
  await expect(viewer.locator('[data-control-holds]')).toHaveCount(0)
  const params = { orgId: team.orgId, projectId: at.target.project.id, listId: at.listId, demandId: control }
  await expect(clientOf(team, team.people[VIEWER]!).call('specs.controlProofs.create', { params, body: { kind: 'link', title: 'Mine', url: 'https://proofs.example.test', goodUntil: inDays(3) } }, { idempotencyKey: randomUUID() })).rejects.toMatchObject({ status: 403 })

  // the Editor looked at the new words: it is proved again
  await openView(editor, team, at, 'gaps')
  await gapOf(editor, 'A.46').locator('[data-control-holds]').click()
  await expect(gapOf(editor, 'A.46')).toHaveCount(0)
  expect(await controlOf(team, at, 'A.46')).toMatchObject({ state: 'covered_proved' })
})

test('the files of a frozen release: named by it, the same after the project changed; for everybody who reads the project', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const at = await setUp(team, { [VIEWER]: 'viewer' })
  const viewer = team.people[VIEWER]!.page
  const client = clientOf(team)
  const { release } = await client.call('specs.releases.create', { params: { orgId: team.orgId, projectId: at.target.project.id }, body: { name: 'Audit 2027', kind: 'baseline', scope: { type: 'project' }, freeze: true } }, { idempotencyKey: randomUUID() })

  const url = `${specsPaths.project(team.orgSlug, 'CTL')}/releases/${release.id}?view=controls`
  const section = viewer.locator('[data-release-controls="1"]')
  await openShown(viewer, team, url, section)
  await expect(section).toContainText(`${en('specs.controls.state.covered_proved')} 20`)
  await expectNoSeriousViolations(viewer, { include: '[data-release-page]' })
  const save = async (format: 'docx' | 'csv') => {
    const [file] = await Promise.all([viewer.waitForEvent('download'), viewer.locator(`[data-release-controls-export="${format}"]`).click()])
    return { name: file.suggestedFilename(), bytes: readFileSync(await savedAt(file)) }
  }
  const [word, csv] = [await save('docx'), await save('csv')]
  expect([word.name, csv.name]).toEqual([expect.stringMatching(/^ctl-audit-2027-.*\.docx$/), expect.stringMatching(/^ctl-audit-2027-.*\.csv$/)])
  const text = strFromU8(unzipSync(word.bytes)['word/document.xml']!).replace(/<[^>]+>/g, ' ')
  expect(text).toContain('Audit 2027')
  expect(text).toContain(release.frozenAt!.slice(0, 4))
  expect(text).not.toMatch(/complian|complies/i)
  const lines = csv.bytes.toString('utf8')
  for (let n = 1; n <= CONTROLS; n++) expect(lines).toContain(`A.${n},`)
  expect(lines).toContain('Audit 2027')

  // the project goes on, and the files stay as they are
  await runTests(team, at.target.project.id, { [at.caseId]: 'fail' })
  await client.call('specs.demandLists.delete', { params: { orgId: team.orgId, projectId: at.target.project.id, listId: at.listId } })
  await reloadShown(viewer, team, section)
  const [wordAgain, csvAgain] = [await save('docx'), await save('csv')]
  expect(wordAgain.bytes.equals(word.bytes)).toBe(true)
  expect(csvAgain.bytes.equals(csv.bytes)).toBe(true)

  // the switch: what is frozen is still read, and a release that is frozen meanwhile holds none
  await setFlag('specs.controls', '--deny-org', team.orgSlug)
  try {
    await reloadShown(viewer, team, section)
    expect((await save('csv')).bytes.equals(csv.bytes)).toBe(true)
    const later = await client.call('specs.releases.create', { params: { orgId: team.orgId, projectId: at.target.project.id }, body: { name: 'While it is off', kind: 'baseline', scope: { type: 'project' }, freeze: true } }, { idempotencyKey: randomUUID() })
    expect((await client.call('specs.releases.contents', { params: { orgId: team.orgId, releaseId: later.release.id } })).controlLists).toEqual([])
  } finally {
    await setFlag('specs.controls', '--allow-org', team.orgSlug)
  }
})

test('a list of the organisation: made once, used by a project, and changed only by who manages the organisation', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const editor = team.people[EDITOR]!.page
  const project = await createProject(team, { name: 'Shop', key: 'SHO', visibility: 'organisation' })
  const hidden = await createProject(team, { name: 'Secret plan', key: 'SEC', visibility: 'private' })

  // the page is found from the Specs home, and is empty
  await openShown(page, team, `/o/${team.orgSlug}/specs`, page.locator('[data-org-controls-link]'))
  await page.locator('[data-org-controls-link]').click()
  await expect(page.locator('[data-org-lists-empty]')).toBeVisible()
  await page.locator('[data-org-list-new]').click()
  const make = dialog(page, 'new-demand-list')
  await make.locator('[data-demand-list-name]').fill(NAME)
  // the official text of a public law has an https address and a day
  await make.locator('[data-list-official-url]').fill('http://law.example.test')
  await make.locator('[data-demand-list-make]').click()
  await expect(make.locator('[data-list-official-url]')).toBeFocused()
  await make.locator('[data-list-official-url]').fill('https://law.example.test/2027')
  await make.locator('[data-list-official-on]').fill('2027-01-15')
  await make.locator('[data-demand-list-make]').click()
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible()
  await expect(page.locator('[data-list-official] a')).toHaveAttribute('href', 'https://law.example.test/2027')
  for (const [number, title] of [['5.1', 'Backups'], ['5.2', 'Keys']] as const) {
    await page.locator('[data-demand-add]').click()
    const add = dialog(page, 'add-demand')
    await add.locator('[data-demand-add-text]').fill(`${title}, in our own words.`)
    await add.locator('[data-demand-add-number]').fill(number)
    await add.locator('[data-demand-add-title]').fill(title)
    await add.locator('[data-demand-add-confirm]').click()
    await expect(add).toHaveCount(0)
  }

  // a project uses it, and answers for itself
  await openShown(page, team, demandsPath(team, 'SHO'), toolOrMenu(page, '[data-control-list-choose]'))
  await pressTool(page, '[data-control-list-choose]')
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="use-control-list"]' })
  await dialog(page, 'use-control-list').locator('[data-control-list-use]').click()
  await expect(dialog(page, 'use-control-list')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible()
  const client = clientOf(team)
  const { items, projectId } = await client.call('specs.controlLists.list', { params: { orgId: team.orgId } })
  const listId = items[0]!.list.id
  await client.call('specs.controlLists.use', { params: { orgId: team.orgId, projectId: hidden.id }, body: { listId } })
  const demand = (await client.call('specs.demands.list', { params: { orgId: team.orgId, projectId: project.id, listId }, query: {} })).items[0]!
  await client.call('specs.controlProofs.create', { params: { orgId: team.orgId, projectId: project.id, listId, demandId: demand.id }, body: { kind: 'link', title: 'Backup report', url: 'https://proofs.example.test', goodUntil: inDays(30) } }, { idempotencyKey: randomUUID() })

  // an Editor of the organisation reads it with the projects they can open, and changes nothing
  await openShown(editor, team, regulationsPath(team), editor.locator('[data-org-lists="1"]'))
  await expect(editor.locator('[data-org-list-new]')).toHaveCount(0)
  await expect(editor.locator('[data-org-list-projects="2"]')).toContainText('Shop')
  await expect(editor.locator('[data-org-lists]')).not.toContainText('Secret plan')
  await editor.locator('[data-org-list-link]').click()
  const table = editor.getByRole('table')
  await expect(table.getByRole('columnheader', { name: 'Shop' })).toBeVisible()
  await expect(editor.locator('[data-org-hidden-projects]')).toBeVisible()
  await expect(editor.locator('[data-demand-add], [data-demand-list-delete], [data-demand-list-edit]')).toHaveCount(0)
  await expect(editor.locator('body')).not.toContainText('Secret plan')
  await expectNoSeriousViolations(editor, { include: '[data-org-controls]' })
  await expect(clientOf(team, team.people[EDITOR]!).call('specs.demands.create', { params: { orgId: team.orgId, projectId: projectId!, listId }, body: { text: 'Mine', number: null, title: null, kind: 'must', sectionId: null } }, { idempotencyKey: randomUUID() })).rejects.toMatchObject({ status: expect.any(Number) })

  // the organisation says that a control is relevant to no project
  await openShown(page, team, `${regulationsPath(team)}?list=${listId}`, page.locator('[data-demand-list-page]'))
  // its next version is made of the organisation's own files, and the dialog can list them
  await page.locator('[data-demand-edition]').click()
  await expect(dialog(page, 'new-demand-edition').locator('[data-choices-status]')).toHaveAttribute('data-choices-status', 'ready')
  await dialog(page, 'new-demand-edition').getByRole('button', { name: 'Cancel' }).click()
  await page.locator('[data-demand-number="5.2"] [data-demand-open]').click()
  await dialog(page).locator('[data-demand-field="state"]').selectOption('not_a_demand')
  await dialog(page).locator('[data-demand-field="reason"]').fill('The provider keeps the keys.')
  await dialog(page).locator('[data-demand-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await openShown(page, team, demandsPath(team, 'SHO', `?list=${listId}&view=matrix`), matrix(page))
  await expect(rowOf(page, '5.1').locator('[data-control-state="covered_proved"]')).toBeVisible()
  await expect(rowOf(page, '5.2')).toContainText('The provider keeps the keys.')
})

test('the matrix and the gaps by keyboard alone, at 320 px, and without a serious finding of axe', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const at = await setUp(team, {})
  await page.setViewportSize({ width: 320, height: 640 })
  await openView(page, team, at, 'matrix')
  // the table scrolls in its own box, which the keyboard reaches
  expect(await cutOff(page)).toBe(0)
  await tabTo(page, '[data-control-count="covered_no_proof"]')
  await page.keyboard.press('Enter')
  await expect(rows(page)).toHaveCount(COUNTS.covered_no_proof)
  await tabTo(page, '[data-control-matrix]')
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => matrix(page).evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
  await tabTo(page, '[data-control-open]')
  await page.keyboard.press('Enter')
  await expect(dialog(page).locator('[data-control-section]')).toBeVisible()
  expect(await cutOff(page)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expectNoSeriousViolations(page, { include: '[data-demands]' })

  await openView(page, team, at, 'gaps')
  expect(await cutOff(page)).toBe(0)
  await tabTo(page, '[data-control-count="test_failed"]')
  await page.keyboard.press('Space')
  await expect(page.locator('[data-control-gaps="10"]')).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-demands]' })
  await openShown(page, team, regulationsPath(team), page.locator('[data-org-lists-empty]'))
  expect(await cutOff(page)).toBe(0)
})
