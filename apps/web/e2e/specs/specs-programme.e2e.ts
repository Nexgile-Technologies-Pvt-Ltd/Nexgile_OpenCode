/**
 * SGN-4, programmes, in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Ann makes a programme and takes Payments in; Ben, who looks after the private Payroll, takes that in. Ann and a Viewer
 *   read Payroll's name and nothing else, and Payroll's address answers them as if it were not there. Ben says that the
 *   programme may read its numbers. The programme's own document is found by the programme's name.
 * - Taken out, left, archived; a Viewer has no button; a project's own Owners hear of it once; 320 px; axe.
 */
import type { Locator, Page } from '@playwright/test'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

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

  // Ann makes the programme from the home
  await openShown(ann, team, specsPaths.home(team.orgSlug), ann.locator('[data-new-programme]'))
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-new-programme]').click()
  await expect(ann.getByRole('heading', { level: 1, name: en('specs.programmes.new.title') })).toBeVisible()
  await ann.locator('input[name="name"]').fill('Tax 2027')
  await ann.locator('[data-project-key-input]').fill('TAX')
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-create-project]').click()
  await expect(ann.locator('[data-programme-page="TAX"] [data-programme-empty]')).toBeVisible()
  await expect(ann.locator('[data-programme-badge]')).toBeVisible()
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
