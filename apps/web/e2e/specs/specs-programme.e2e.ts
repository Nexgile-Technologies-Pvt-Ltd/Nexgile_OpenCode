/**
 * SGN-4, programmes, in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Ann makes a programme and takes Payments in; Ben, who looks after the private Payroll, takes that in. Ann and a Viewer
 *   read Payroll's name and nothing else, and Payroll's address answers them as if it were not there. Ben says that the
 *   programme may read its numbers. The programme's own document is found by the programme's name.
 * - Taken out, left, archived; a Viewer has no button; a project's own Owners hear of it once; 320 px; axe.
 * - A release of the programme (SGN-4.2): the numbers lead to the lists they were counted from, for whoever may open them;
 *   frozen in one go, or not at all with the name of the project that is not ready.
 * - The weekly state (SGN-4.2): written from the published numbers, changed, sent by a person and by nobody else.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, Locator, Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const ANN = 'editor@acme.test'
const BEN = 'member@acme.test'
const VERA = 'viewer@acme.test'
const FOLLOW_MS = 30_000

const programmeUrl = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/programme`
const dialog = (page: Page, name: string): Locator => page.locator(`[data-settings-dialog="${name}"]`)
const project = (page: Page, id: string): Locator => page.locator(`[data-programme-project="${id}"]`)

async function fits(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test('SGN-4: a programme takes projects in without opening them, their people decide what it reads, and its documents are found by its name; axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: VERA, orgRole: 'viewer' }])
  const [ann, ben, vera] = [team.people[ANN]!.page, team.people[BEN]!.page, team.people[VERA]!.page]
  const payments = await createProject(team, { name: 'Payments', key: 'PAY' })
  await addProjectMember(team, payments.id, ANN, 'editor')
  const orders = await createProject(team, { name: 'Orders <b>', key: 'ORD' })
  await addProjectMember(team, orders.id, ANN, 'viewer')
  const payroll = await createProject(team, { name: 'Payroll', key: 'ROL', description: 'Nobody may know' }, { as: ben })

  // Ann makes the programme from the home. The page asks whether the key is free, which is a 404 that browsers log
  team.people[ANN]!.consoleGuard.allow(/\/spec-projects\/by-key\/TAX$/)
  await openShown(ann, team, specsPaths.home(team.orgSlug), ann.locator('[data-new-programme]'))
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-new-programme]').click()
  await expect(ann.getByRole('heading', { level: 1, name: en('specs.programmes.new.title') })).toBeVisible()
  await ann.locator('input[name="name"]').fill('Tax 2027')
  await ann.locator('[data-project-key-input]').fill('TAX')
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-create-project]').click()
  await expect(ann.locator('[data-programme-page="TAX"] [data-programme-empty]')).toBeVisible()
  await expect(ann.locator('[data-bar-part="fact"]')).toHaveText(en('specs.programmes.one'))
  expect(new URL(ann.url()).pathname).toBe(programmeUrl(team, 'TAX'))
  const programme = (await clientOf(team, ann).call('specs.programmes.list', { params: { orgId: team.orgId } })).items[0]!

  // she takes in what she has a role on, with the keyboard; the private Payroll is not offered
  await ann.locator('[data-programme-add]').focus()
  await ann.keyboard.press('Enter')
  const add = dialog(ann, 'programme-add')
  await expect(add.locator('[data-programme-choose]')).toHaveCount(2)
  await expect(add.locator('[data-programme-choose="ROL"]')).toHaveCount(0)
  await expect(add.locator('[data-programme-add-submit]')).toBeDisabled()
  await add.locator('[data-programme-choose="PAY"]').press('Space')
  await add.locator('[data-programme-choose="ORD"]').press('Space')
  await expectNoSeriousViolations(ann)
  await add.locator('[data-programme-add-submit]').press('Enter')
  await expect(add).toHaveCount(0)
  await expect(ann.locator('[data-programme-projects="2"]')).toBeVisible()
  await expect(project(ann, orders.id)).toContainText('Orders <b>')
  await expect(project(ann, payments.id).locator('[data-programme-state="private"]')).toBeVisible()

  // Ben helps with the programme and takes his own project in; Ann and Vera read its name, and that is all
  await addProjectMember(team, programme.id, BEN, 'admin', { as: ann })
  await addProjectMember(team, programme.id, VERA, 'viewer', { as: ann })
  await openShown(ben, team, programmeUrl(team, 'TAX'), ben.locator('[data-programme-projects="2"]'))
  await expect(project(ben, payments.id).locator('a')).toHaveCount(0)
  await ben.locator('[data-programme-add]').click()
  await dialog(ben, 'programme-add').locator('[data-programme-choose="ROL"]').check()
  await dialog(ben, 'programme-add').locator('[data-programme-add-submit]').click()
  await expect(project(ben, payroll.id).locator('[data-programme-project-link]')).toBeVisible()
  await reloadShown(ann, team, project(ann, payroll.id))
  await expect(project(ann, payroll.id)).toContainText('Payroll')
  await expect(project(ann, payroll.id).locator('[data-programme-no-role]')).toBeVisible()
  await expect(project(ann, payroll.id).locator('a')).toHaveCount(0)
  await expect(ann.locator('body')).not.toContainText('Nobody may know')
  await expect(clientOf(team, ann).call('specs.projects.get', { params: { orgId: team.orgId, projectId: payroll.id } })).rejects.toMatchObject({ status: 404 })
  await expectNoSeriousViolations(ann)
  await openShown(vera, team, programmeUrl(team, 'TAX'), vera.locator('[data-programme-projects="3"]'))
  await expect(vera.locator('[data-programme-project] a')).toHaveCount(0)
  await expect(vera.locator('[data-programme-add], [data-programme-remove]')).toHaveCount(0)

  // Payroll's own people decide what the programme reads
  await openShown(ben, team, `${specsPaths.project(team.orgSlug, 'ROL')}/settings/programmes`, ben.locator(`[data-project-programme="${programme.id}"]`))
  await ben.locator('[data-programme-publish]').check()
  await expect(ben.locator('[data-programme-said]')).toHaveText(en('specs.programmes.settings.published', { name: 'Tax 2027' }))
  await expectNoSeriousViolations(ben)
  await reloadShown(vera, team, project(vera, payroll.id).locator('[data-programme-state="publishes"]'))

  // the owner of Payments, whose project Ann took in, hears of it once and lands where it is decided
  const heard = async () => (await clientOf(team).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n) => n.type === 'specs.programme.joined')
  await expect.poll(async () => (await heard()).map((n) => (n.payload as { projectKey?: string }).projectKey).sort(), { timeout: FOLLOW_MS }).toEqual(['ORD', 'PAY'])

  // the programme's own document, found by the programme's name
  await createSpec(team, programme.id, { name: 'Shared filing rules', type: 'feature', flow: 'requirements-first' }, { as: ann })
  // written by the API and not in an editor: the index is told by its script, as in specs-search.e2e.ts
  await platformScript(['scripts/specs-search-reindex.ts', '--project', programme.id, '--restart'])
  const search = async () => (await clientOf(team, ann).call('specs.search.query', { params: { orgId: team.orgId }, query: { q: 'Tax 2027' } })).items.slice(0, 3).map((r) => [r.title, r.programme])
  await expect.poll(search, { timeout: FOLLOW_MS, intervals: [1_000, 2_000] }).toEqual(['Tasks', 'Design', 'Requirements'].map((title) => [title, 'Tax 2027']))
  const found = ann.locator('[data-search-result]').filter({ hasText: 'Shared filing rules' })
  await openShown(ann, team, `${specsPaths.home(team.orgSlug)}/search?q=${encodeURIComponent('Tax 2027')}`, found.first())
  await expect(found.first().locator('[data-search-programme]')).toHaveText('Tax 2027')
  await expectNoSeriousViolations(ann)
})

test('SGN-4: taken out by the programme, left by the project, archived; a Viewer cannot make one; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: VERA, orgRole: 'viewer' }])
  const owner = team.owner.page
  const [ann, vera] = [team.people[ANN]!.page, team.people[VERA]!.page]
  const long = `A project with a very long name ${'ofmanyletterswithoutanyspace'.repeat(3)}`.slice(0, 120)
  const [one, two, three] = [await createProject(team, { name: long, key: 'ONE' }), await createProject(team, { name: 'Two', key: 'TWO' }), await createProject(team, { name: 'Three', key: 'THR' })]
  const api = clientOf(team)
  const org = { orgId: team.orgId }
  const programme = await api.call('specs.programmes.create', { params: org, body: { name: 'Move to the new bank', key: 'MOV', visibility: 'private' } }, { idempotencyKey: crypto.randomUUID() })
  for (const p of [one, two, three]) await api.call('specs.programmes.addProject', { params: { ...org, programmeId: programme.id }, body: { projectId: p.id } })
  await addProjectMember(team, programme.id, VERA, 'viewer')

  // taken out by the programme: gone from the list at once, the project is as it was
  await openShown(owner, team, programmeUrl(team, 'MOV'), owner.locator('[data-programme-projects="3"]'))
  await project(owner, two.id).locator('[data-programme-remove]').click()
  await expect(dialog(owner, 'programme-remove')).toContainText('Two')
  await expectNoSeriousViolations(owner)
  await dialog(owner, 'programme-remove').locator('button[type="submit"]').click()
  await expect(owner.locator('[data-programme-projects="2"]')).toBeVisible()
  expect((await api.call('specs.projects.get', { params: { ...org, projectId: two.id } })).key).toBe('TWO')

  // left by the project, and the settings say that it is in none
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, 'THR')}/settings/programmes`, owner.locator('[data-programme-leave]'))
  await owner.locator('[data-programme-leave]').click()
  await dialog(owner, 'programme-leave').locator('button[type="submit"]').click()
  await expect(owner.locator('[data-programmes-none]')).toBeVisible()

  // archived: it stays in the programme and says so
  await api.call('specs.projects.delete', { params: { ...org, projectId: one.id } })
  await openShown(owner, team, programmeUrl(team, 'MOV'), project(owner, one.id).locator('[data-programme-state="archived"]'))
  await owner.setViewportSize({ width: 320, height: 700 })
  await fits(owner)
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 1280, height: 800 })

  // Vera sees the programme on her home, and is not offered to make one; Ann has no role on it: not there for her
  await openShown(vera, team, specsPaths.home(team.orgSlug), vera.locator('[data-programme-row="MOV"]'))
  await expect(vera.locator('[data-new-programme]')).toHaveCount(0)
  await vera.setViewportSize({ width: 320, height: 700 })
  await fits(vera)
  await openShown(vera, team, `${specsPaths.home(team.orgSlug)}/new-programme`, vera.getByText(en('specs.programmes.new.notAllowed')))
  await expect(clientOf(team, ann).call('specs.programmes.get', { params: { ...org, programmeId: programme.id } })).rejects.toMatchObject({ status: 404 })
})

/** The part of a page's address after the origin. */
const place = (page: Page): string => {
  const url = new URL(page.url())
  return `${url.pathname}${url.search}${url.hash}`
}
const key = () => ({ idempotencyKey: crypto.randomUUID() })

/** A programme of Ann's (Vera reads it) with her Payments and Ben's Payroll and Shy; Payroll publishes its numbers, Shy does not. */
async function programmeOfThree(browser: Browser, specsTeam: SpecsTeamBuilder) {
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: VERA, orgRole: 'viewer' }])
  const [ann, ben, vera] = [team.people[ANN]!.page, team.people[BEN]!.page, team.people[VERA]!.page]
  const org = { orgId: team.orgId }
  const pay = await createProject(team, { name: 'Payments', key: 'PAY' }, { as: ann })
  const rol = await createProject(team, { name: 'Payroll <b>', key: 'ROL', description: 'Nobody may know' }, { as: ben })
  const shy = await createProject(team, { name: 'Shy', key: 'SHY' }, { as: ben })
  for (const [p, as] of [[pay, ann], [rol, ben], [shy, ben]] as const) await createSpec(team, p.id, { name: `Filing in ${p.key}`, type: 'feature', flow: 'requirements-first' }, { as })
  const programme = await clientOf(team, ann).call('specs.programmes.create', { params: org, body: { name: 'Tax 2027', key: 'TAX', visibility: 'private' } }, key())
  await addProjectMember(team, programme.id, BEN, 'admin', { as: ann })
  await addProjectMember(team, programme.id, VERA, 'viewer', { as: ann })
  for (const [p, as] of [[pay, ann], [rol, ben], [shy, ben]] as const) await clientOf(team, as).call('specs.programmes.addProject', { params: { ...org, programmeId: programme.id }, body: { projectId: p.id } })
  await clientOf(team, ben).call('specs.programmes.publish', { params: { ...org, projectId: rol.id, programmeId: programme.id }, body: { publishes: true } })
  return { team, org, ann, ben, vera, pay, rol, shy, programme }
}

test('SGN-4.2: a release of a programme: each number leads to its list, projects say when they are ready, all are frozen or none; CSV, 320 px, axe', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, org, ann, ben, vera, pay, rol, shy, programme } = await programmeOfThree(browser, specsTeam)
  const annApi = clientOf(team, ann)
  const benApi = clientOf(team, ben)
  // what there is to count: two open points, three work items and a failed test in Payments, one item in Payroll
  for (const title of ['Who signs?', 'Which bank?']) await annApi.call('specs.openPoints.create', { params: { ...org, projectId: pay.id }, body: { kind: 'assumption', title, assumed: 'The office', howToCheck: 'Ask the office', ifWrong: 'The form changes' } }, key())
  for (const [title, status] of [['Send', 'blocked'], ['Receive', 'blocked'], ['Book', 'done']] as const) await annApi.call('specs.workItems.create', { params: { ...org, projectId: pay.id }, body: { title, status, ...(status === 'blocked' ? { blockedReason: 'Waits for the bank' } : {}) } }, key())
  await benApi.call('specs.workItems.create', { params: { ...org, projectId: rol.id }, body: { title: 'Secret raise', status: 'in_progress' } }, key())
  const test1 = (await annApi.call('specs.testCases.create', { params: { ...org, projectId: pay.id }, body: { title: 'A payment arrives', status: 'active', steps: [{ action: 'Pay', expected: 'It arrives' }] } }, key())).testCase
  await annApi.call('specs.testCases.create', { params: { ...org, projectId: pay.id }, body: { title: 'A payment is refused', status: 'active', steps: [{ action: 'Pay', expected: 'It is refused' }] } }, key())
  const run = await annApi.call('specs.testRuns.create', { params: { ...org, projectId: pay.id }, body: { name: 'First', caseIds: [test1.id] } }, key())
  const execution = (await annApi.call('specs.testRuns.executions', { params: { ...org, runId: run.run.id }, query: { limit: 10 } })).items[0]!
  await annApi.call('specs.testExecutions.update', { params: { ...org, executionId: execution.id }, body: { version: execution.version, result: 'fail', comment: 'It did not' } })

  // Ann plans it from the empty page; a name is needed
  const releases = `${programmeUrl(team, 'TAX')}/releases`
  await openShown(ann, team, programmeUrl(team, 'TAX'), ann.locator('[data-programme-projects="3"]'))
  await ann.locator('[data-programme-nav-link="releases"]').click()
  await expect(ann.locator('[data-programme-releases-empty]')).toBeVisible()
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-programme-release-new]').click()
  const form = dialog(ann, 'new-programme-release')
  await form.locator('[data-programme-release-save]').click()
  await expect(form.getByText(en('specs.releases.form.nameMissing'))).toBeVisible()
  await expect(form.getByLabel(en('specs.releases.form.name'))).toBeFocused()
  await form.getByLabel(en('specs.releases.form.name')).fill('June 2027')
  await form.locator('[data-programme-release-date]').fill('2027-06-30')
  await expectNoSeriousViolations(ann)
  await form.locator('[data-programme-release-save]').press('Enter')
  const line = (page: Page, id: string) => page.locator(`[data-programme-release-project="${id}"]`)
  const cell = (page: Page, id: string, number: string) => line(page, id).locator(`[data-programme-number="${number}"]`)
  await expect(ann.locator('[data-programme-release-table="3"]')).toBeVisible()
  const releaseId = new URL(ann.url()).pathname.split('/').at(-1)!
  const release = `${releases}/${releaseId}`

  // her own project: each number leads to a list with as many entries
  await expect(line(ann, pay.id).locator('[data-programme-part="none"]')).toHaveText(en('specs.programmes.readiness.none'))
  await expect(cell(ann, pay.id, 'openPoints')).toContainText('2')
  await expect(cell(ann, pay.id, 'tests')).toContainText('1 of 2')
  await expect(line(ann, pay.id).locator('[data-programme-items="blocked"]')).toContainText('2')
  await expectNoSeriousViolations(ann)
  await cell(ann, pay.id, 'openPoints').locator('a').click()
  await expect(ann.locator('[data-point-row]')).toHaveCount(2)
  await openShown(ann, team, release, line(ann, pay.id))
  await line(ann, pay.id).locator('[data-programme-items="blocked"] a').click()
  await expect.poll(() => place(ann)).toContain('/specs/PAY/items?status=blocked')
  await expect(ann.getByRole('link', { name: /Send|Receive/ })).toHaveCount(2)
  await openShown(ann, team, release, line(ann, pay.id))
  await cell(ann, pay.id, 'tests').locator('a').click()
  await expect(ann.locator('[data-filter="result"]')).toHaveValue('fail')
  await expect(ann.getByText('A payment arrives')).toBeVisible()
  await expect(ann.getByText('A payment is refused')).toHaveCount(0)

  // of Payroll she reads the numbers and no way in, of Shy only that it keeps them to itself; Vera of all three no more than that
  await openShown(ann, team, release, line(ann, rol.id))
  await expect(line(ann, rol.id)).toContainText('Payroll <b>')
  await expect(line(ann, rol.id).locator('[data-programme-items="in_progress"]')).toContainText('1')
  await expect(line(ann, rol.id).locator('a')).toHaveCount(0)
  await expect(line(ann, shy.id).locator('[data-programme-no-numbers]')).toHaveText(en('specs.programmes.state.private'))
  await expect(ann.locator('body')).not.toContainText('Secret raise')
  await expect(ann.locator('[data-programme-release-total="2"]')).toBeVisible()
  await openShown(vera, team, release, line(vera, pay.id))
  await expect(line(vera, pay.id).locator('[data-programme-no-numbers]')).toBeVisible()
  await expect(vera.locator('[data-programme-release-table] a')).toHaveCount(0)
  await expect(vera.locator('[data-programme-release-freeze], [data-programme-release-change], [data-programme-release-delete], [data-programme-leave-out]')).toHaveCount(0)
  await expect(vera.locator('[data-programme-release-total="1"]')).toBeVisible()

  // the file says the same
  const download = ann.waitForEvent('download')
  await ann.locator('[data-programme-release-csv]').click()
  const file = await download
  expect(file.suggestedFilename()).toBe('TAX-release-June-2027.csv')
  const csv = await readFile(await savedAt(file), 'utf8')
  expect(csv.split('\r\n').filter(Boolean)).toHaveLength(4)
  expect(csv).toMatch(/^Payroll <b>,Release named|^Payroll <b>,No release named/m)

  // nothing can be frozen yet: the dialog names all three
  await ann.locator('[data-programme-release-freeze]').click()
  const freeze = dialog(ann, 'freeze-programme-release')
  await expect(freeze.locator('[data-programme-stopping="3"]')).toContainText('Payroll <b>')
  await expect(freeze.locator('[data-programme-freeze-confirm]')).toBeDisabled()
  await expectNoSeriousViolations(ann)
  await ann.keyboard.press('Escape')
  await expect(freeze).toHaveCount(0)

  // Shy is left out; Ann names the release of Payments where the page leads her, Ben that of Payroll
  await line(ann, shy.id).locator('[data-programme-leave-out="out"]').click()
  await expect(ann.locator('[data-programme-release-said]')).toHaveText(en('specs.programmes.release.saidOut', { name: 'Shy' }))
  await expect(line(ann, shy.id).locator('[data-programme-part="left_out"]')).toBeVisible()
  const own = [
    await annApi.call('specs.releases.create', { params: { ...org, projectId: pay.id }, body: { name: 'Payments 4', kind: 'release' } }, key()),
    await benApi.call('specs.releases.create', { params: { ...org, projectId: rol.id }, body: { name: 'Payroll 9', kind: 'release' } }, key()),
  ].map((a) => a.release)
  await line(ann, pay.id).locator('[data-programme-name-it]').click()
  await expect.poll(() => place(ann)).toBe(`${specsPaths.project(team.orgSlug, 'PAY')}/settings/programmes`)
  const choice = (page: Page) => page.locator(`[data-programme-choice="${releaseId}"]`)
  await openShown(ben, team, `${specsPaths.project(team.orgSlug, 'ROL')}/settings/programmes`, choice(ben))
  for (const [page, name] of [[ann, 'Payments 4'], [ben, 'Payroll 9']] as const) {
    await expect(choice(page).locator('[data-programme-choice-ready]')).toHaveCount(0)
    await choice(page).locator('select').selectOption({ label: name })
    await expect(page.locator('[data-programme-choice-said]')).toHaveText(en('specs.programmes.choice.saidNamed', { name: 'June 2027' }))
    await choice(page).locator('[data-programme-choice-ready]').check()
    await expect(page.locator('[data-programme-choice-said]')).toHaveText(en('specs.programmes.choice.saidReady', { name: 'June 2027' }))
  }
  await expectNoSeriousViolations(ben)

  // Ben takes his word back while Ann has the dialog open: none is frozen, and Payroll is named
  await openShown(ann, team, release, line(ann, rol.id).locator('[data-programme-part="ready"]'))
  await ann.locator('[data-programme-release-freeze]').click()
  await expect(freeze.locator('[data-programme-freeze-confirm]')).toBeEnabled()
  const say = (readyVersion: number | null) => benApi.call('specs.programmeReleases.name', { params: { ...org, projectId: rol.id, releaseId }, body: { projectReleaseId: own[1]!.id, readyVersion } })
  await say(null)
  await expect(freeze.locator('[data-programme-stopping="1"]')).toContainText('Payroll <b>', { timeout: FOLLOW_MS })
  await expect(freeze.locator('[data-programme-freeze-confirm]')).toBeDisabled()
  await expect(annApi.call('specs.programmeReleases.freeze', { params: { ...org, programmeId: programme.id, releaseId }, body: { version: 1 } })).rejects.toMatchObject({ status: 409, code: 'programme_not_ready' })
  expect((await annApi.call('specs.releases.list', { params: { ...org, projectId: pay.id }, query: {} })).items.map((r) => r.state)).toEqual(['planned'])
  await say(own[1]!.version)
  await expect(freeze.locator('[data-programme-freeze-confirm]')).toBeEnabled({ timeout: FOLLOW_MS })
  await freeze.locator('[data-programme-freeze-confirm]').click()
  await expect(ann.locator('[data-programme-release-frozen="true"]')).toBeVisible()
  await expect(ann.locator('[data-programme-release-said]')).toHaveText(en('specs.releases.said.frozen', { name: 'June 2027' }))
  await expect(ann.getByRole('heading', { level: 2, name: 'June 2027' })).toBeFocused()
  expect((await annApi.call('specs.releases.list', { params: { ...org, projectId: pay.id }, query: {} })).items.map((r) => r.state)).toEqual(['frozen'])
  expect((await benApi.call('specs.releases.list', { params: { ...org, projectId: rol.id }, query: {} })).items.map((r) => r.state)).toEqual(['frozen'])

  // frozen: the numbers lead to what the project's release holds, and stay when Payroll leaves
  await expect(ann.locator('[data-programme-release-change], [data-programme-release-delete], [data-programme-release-freeze], [data-programme-leave-out]')).toHaveCount(0)
  await benApi.call('specs.programmes.leave', { params: { ...org, projectId: rol.id, programmeId: programme.id } })
  await reloadShown(ann, team, line(ann, rol.id).locator('[data-programme-items="in_progress"]'))
  await expect(cell(ann, pay.id, 'openPoints').getByRole('link', { name: 'OP-2' })).toBeVisible()
  await expectNoSeriousViolations(ann)
  await cell(ann, pay.id, 'tests').locator('a').click()
  await expect.poll(() => place(ann)).toBe(`${specsPaths.project(team.orgSlug, 'PAY')}/releases/${own[0]!.id}?view=tests`)
  await ann.goBack()
  await ann.setViewportSize({ width: 320, height: 700 })
  await expect(line(ann, pay.id)).toBeVisible()
  await fits(ann)
  await expectNoSeriousViolations(ann)
})

test('SGN-4.2: the weekly state is written from the numbers, has no sentence without one, and only a person sends it; 320 px, axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const { team, org, ann, ben, vera, rol, programme } = await programmeOfThree(browser, specsTeam)
  // the refused text below
  team.people[ANN]!.consoleGuard.allow(/\/weeks\/[0-9a-f-]+$/)
  await clientOf(team, ben).call('specs.workItems.create', { params: { ...org, projectId: rol.id }, body: { title: 'Secret raise', status: 'blocked', blockedReason: 'Waits for the board' } }, key())
  const weeks = `${programmeUrl(team, 'TAX')}/weeks`
  await openShown(vera, team, weeks, vera.locator('[data-programme-weeks-empty]'))
  await expect(vera.locator('[data-programme-week-write]')).toHaveCount(0)
  await openShown(ann, team, weeks, ann.locator('[data-programme-weeks-empty]'))
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-programme-week-write]').click()
  const text = ann.locator('[data-week-text]')
  await expect(text).toContainText('1 project publishes its numbers')
  await expect(text).toContainText('1 blocked')
  await expect(text).toContainText('2 projects keep their numbers to themselves')
  // Payments is hers, and yet it is not on a page that others read
  await expect(text).not.toContainText('Payments')
  await expect(text).not.toContainText('Secret raise')
  await expectNoSeriousViolations(ann)
  const page = new URL(ann.url()).pathname

  // the name leads to the project's row, and back
  await text.getByRole('link', { name: 'Payroll <b>' }).click()
  await expect.poll(() => place(ann)).toBe(`${programmeUrl(team, 'TAX')}#project-${rol.id}`)
  await expect(project(ann, rol.id)).toBeFocused()
  await ann.goBack()

  // a sentence with nothing behind it is not saved, and named; a number nobody counted is pointed out
  await ann.locator('[data-week-edit]').click()
  const area = ann.locator('[data-week-text-input]')
  await expect(area).toBeFocused()
  await area.fill('Everybody did well this week. [Payroll](../../programme) has 1 blocked item. We are 47% there.')
  await ann.locator('[data-week-save]').click()
  await expect(ann.locator('[data-week-unproven="1"]')).toHaveText('Everybody did well this week.')
  await expectNoSeriousViolations(ann)
  await area.fill('[Payroll](../../programme) has 1 blocked item. We are 47% there.')
  await ann.locator('[data-week-save]').click()
  await expect(ann.locator('[data-week-said]')).toHaveText(en('specs.programmes.weeks.saidSaved'))
  await expect(ann.locator('[data-week-unknown-numbers]')).toContainText('47')
  await expect(ann.locator('[data-week-written-by="person"]')).toBeVisible()

  // Ben changes it while Ann writes: his page is above her text, which stays and can be saved in its place
  const weekId = page.split('/').at(-1)!
  await ann.locator('[data-week-edit]').click()
  const benSees = await clientOf(team, ben).call('specs.programmeWeeks.get', { params: { ...org, programmeId: programme.id, weekId } })
  await clientOf(team, ben).call('specs.programmeWeeks.edit', { params: { ...org, programmeId: programme.id, weekId }, body: { version: benSees.version, markdown: '[Payroll](../../programme) moves on day 3.' } })
  await area.fill('[Payroll](../../programme) has 1 blocked item. We are 47% there, says Ann.')
  await ann.locator('[data-week-save]').click()
  await expect(ann.locator('[data-week-now]')).toContainText('Payroll moves on day 3.')
  await expect(area).toHaveValue(/says Ann/)
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-week-save]').click()
  await expect(ann.locator('[data-week-said]')).toHaveText(en('specs.programmes.weeks.saidSaved'))
  await expect(ann.locator('[data-week-text]')).toContainText('says Ann')

  // nobody was told so far; Vera reads that it waits, and cannot touch it
  const heard = async () => (await clientOf(team, vera).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n) => n.type === 'specs.programme.week_sent')
  await openShown(vera, team, page, vera.locator('[data-week-text]'))
  await expect(vera.locator('[data-programme-week-state="waiting"]')).toBeVisible()
  await expect(vera.locator('[data-week-send], [data-week-edit], [data-week-delete], [data-week-again], [data-week-unknown-numbers]')).toHaveCount(0)
  expect(await heard()).toHaveLength(0)

  // sent by Ann, with the number shown to her once more; from then on it stays
  await ann.locator('[data-week-send]').click()
  const send = dialog(ann, 'send-week')
  await expect(send.locator('[data-week-unknown-numbers]')).toContainText('47')
  await expectNoSeriousViolations(ann)
  await send.locator('button[type="submit"]').click()
  await expect(ann.locator('[data-programme-week-state="sent"]')).toBeVisible()
  await expect(ann.locator('[data-week-send], [data-week-edit], [data-week-delete], [data-week-again]')).toHaveCount(0)
  await expect.poll(async () => (await heard()).length, { timeout: FOLLOW_MS }).toBe(1)
  await expect(vera.locator('[data-programme-week-state="sent"]')).toBeVisible({ timeout: FOLLOW_MS })

  // the next page counts from it; written again after a question, then deleted
  await openShown(ann, team, weeks, ann.locator('[data-programme-weeks="1"]'))
  await ann.locator('[data-programme-week-write]').click()
  await expect(ann.locator('[data-week-again]')).toBeVisible()
  await ann.locator('[data-week-again]').click()
  await dialog(ann, 'write-week-again').locator('button[type="submit"]').click()
  await expect(ann.locator('[data-week-said]')).toHaveText(en('specs.programmes.weeks.saidAgain'))
  await ann.setViewportSize({ width: 320, height: 700 })
  await fits(ann)
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-week-delete]').click()
  await dialog(ann, 'delete-week').locator('button[type="submit"]').click()
  await expect(ann.locator('[data-programme-weeks="1"] [data-programme-week-state="sent"]')).toBeVisible()
  await fits(ann)
})
