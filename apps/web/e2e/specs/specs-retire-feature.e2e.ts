/**
 * IMP-11 (#1034): retiring a feature in the browser, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`, and a
 * repository on the fake GitHub). No model runs.
 *
 * - **A plan by keyboard**: from the feature's page, with what is missing said at its field; the approver refuses it with a reason, and
 *   approves the next one. A colleague who only reads sees each change without a reload and has no button.
 * - **Until the day**: the feature shows it, also in the tree; a decision about an open spec, and a work item for what it leaves behind.
 * - **The day** (today: as soon as the change is approved): the feature is in the group Retired, its text can no longer be typed in, its
 *   test case is proposed for Deprecated, and its code is a leftover until a push takes it away.
 * - **Bringing it back**, while the kill switch is off, with the plan kept as history.
 * - axe on the panel, the dialogs and the group, and 320 px.
 *
 * Days, rights, races and the limit of 200 are tested in platform-api (`retirement.integration.ts`), the agent's answers in
 * `test/skill-harness/retired-feature.test.ts`.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { approvedNotice, chooseMode } from './support/document-actions.ts'
import { seedDocument } from './support/spec-editor.ts'
import { isNewPage, showTab } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const BEA = 'admin@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'SHOP'
const TILL = '# Till\n\n## Requirements\n\n- REQ-TIL-001: The drawer opens when a sale is paid in cash.\n'
const CODE = 'src/till.ts'
const SOURCE = ['export function pay(cash: boolean) {', '  if (cash) openDrawer()', '}', ''].join('\n')

const dialog = (page: Page) => page.locator('dialog[open]')
const panel = (page: Page, state: string) => page.locator(`[data-retirement="${state}"]`)
const press = async (page: Page, selector: string) => {
  await page.locator(selector).focus()
  await page.keyboard.press('Enter')
}
const save = (page: Page) => press(page, 'dialog[open] [data-retirement-save]')
const field = (page: Page, name: string) => dialog(page).getByLabel(en(`specs.retirement.field.${name}`), { exact: true })
async function fits(page: Page, what: string, inPage = false): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  if (inPage) await showTab(page, 'history')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}
/** Its page with what the change needs in sight: beside the text before, under History on the new screens. */
async function openHome(page: Page, team: SpecsTeam, path: string, shown?: Locator): Promise<void> {
  await openShown(page, team, path, page.locator('[data-editor-ready="true"]'))
  await showTab(page, 'history')
  if (shown) await expect(shown).toBeVisible({ timeout: 30_000 })
}
/** "Retire this feature": a button before, in the menu of the page on the new screens. */
async function start(page: Page): Promise<void> {
  if (await isNewPage(page)) await page.locator('[data-page-bar-menu]').press('Enter')
  await press(page, '[data-retirement-start]')
}
/** The features in the tree of the new screens, which has room beside the open panel from 1440 pixels. */
async function featuresInTree(page: Page): Promise<string[]> {
  await page.setViewportSize({ width: 1440, height: 900 })
  const group = page.locator('.document-tree').getByRole('treeitem', { name: new RegExp(`^${en('specs.features.navigator.title')}`) })
  await expect(group).toBeVisible({ timeout: 30_000 })
  if ((await group.getAttribute('aria-expanded')) === 'false') await group.press('ArrowRight')
  const names = page.locator('.document-tree [data-kind="feature"]')
  await expect(names.first()).toBeVisible()
  return await names.evaluateAll((all) => all.map((one) => one.getAttribute('title')!))
}
const shownDay = (ymd: string) => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`))

test('IMP-11: a feature is retired with a reason, a day and an approver, what is left of it, and it is brought back; who may what; axe; 320 px; the kill switch', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { orgId } = team
  const owner = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  await addProjectMember(team, project.id, ANA, 'editor')
  await addProjectMember(team, project.id, BEA, 'admin')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const at = { orgId, projectId: project.id }
  const [ana, bea, vic] = [ANA, BEA, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]

  const feature = async (name: string, title: string, markdown: string) => {
    const doc = await owner.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name, title } })
    await seedDocument(team, doc.id, markdown)
    return doc.id
  }
  const till = await feature('till', 'Till', TILL)
  await feature('card-payments', 'Card payments', '# Card payments\n\n## Requirements\n\n- REQ-CRD-001: Cards are taken online.\n')
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
  const repository = repositories[0]!.fullName
  const shop = await fakeGithub.pushCommit(repository, { [CODE]: SOURCE }, 'The shop', { replace: true })
  await owner.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repositories[0]!.id } })
  await owner.call('specs.sources.create', { params: { orgId, documentId: till }, body: { anchor: 'REQ-TIL-001', target: { kind: 'code', path: CODE, lineFrom: 2, lineTo: 2, quote: '  if (cash) openDrawer()' } } }, { idempotencyKey: randomUUID() })
  const drawer = await createSpec(team, project.id, { name: 'New drawer', type: 'feature' })
  await owner.call('specs.features.setForSpec', { params: { orgId, specId: drawer.id }, body: { documentIds: [till] } })
  await owner.call('specs.workItems.create', { params: at, body: { title: 'Order the drawer', specId: drawer.id } })
  const { testCase: check } = await owner.call('specs.testCases.create', { params: at, body: { title: 'Open the drawer', status: 'active', steps: [{ action: 'Pay in cash', expected: 'The drawer opens' }] } }, { idempotencyKey: randomUUID() })
  const rule = (await owner.call('specs.testCaseRules.find', { params: at, query: { q: 'REQ-TIL-001' } })).items[0]!
  await owner.call('specs.testCaseRules.link', { params: { orgId, caseId: check.id, ruleId: rule.id } })

  const features = `${specsPaths.project(team.orgSlug, KEY)}/features`
  const home = `${features}/till`
  const { today } = await owner.call('specs.retirement.get', { params: { orgId, documentId: till } })
  const later = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10)

  const fill = async (page: Page, reason: string) => {
    await field(page, 'reason').fill(reason)
    await field(page, 'day').fill(later)
    await field(page, 'replacedBy').selectOption({ label: 'Card payments' })
    await field(page, 'touched').fill('Two shops in Bonn.')
    await field(page, 'told').fill('By letter.')
    await field(page, 'approver').selectOption(team.people[BEA]!.userId)
  }

  await test.step('a plan by keyboard: what is missing is said at its field', async () => {
    await openHome(vic, team, home)
    if (await isNewPage(vic)) await vic.locator('[data-page-bar-menu]').press('Enter')
    await expect(vic.locator('[data-retirement-start]')).toHaveCount(0)
    await vic.keyboard.press('Escape')
    await openHome(ana, team, home)
    await start(ana)
    await expect(field(ana, 'reason')).toBeFocused()
    await save(ana)
    await expect(field(ana, 'reason')).toBeFocused()
    await expect(dialog(ana).getByText(en('specs.retirement.fault.missing'))).toHaveCount(4)
    await expect(dialog(ana).getByText(en('specs.retirement.fault.approver'))).toBeVisible()
    // whoever asks is not among those who may approve
    await expect(field(ana, 'approver').locator(`option[value="${team.people[ANA]!.userId}"]`)).toHaveCount(0)
    await expect(field(ana, 'replacedBy').locator('option')).toHaveCount(2)
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the plan')
    await fill(ana, 'Nobody pays with cash.')
    await save(ana)
    await expect(dialog(ana)).toHaveCount(0)
    await expect(ana.locator('[data-retirement-said]')).toBeFocused()
    await expect(panel(ana, 'waiting')).toContainText(`asks to retire this feature on ${shownDay(later)}`)
    await expect(panel(ana, 'waiting').locator('[data-retirement-approve]')).toHaveCount(0)
    // the colleague's page has it without a reload
    await expect(panel(vic, 'waiting')).toContainText('Nobody pays with cash.')
    await expect(panel(vic, 'waiting').getByRole('button')).toHaveCount(0)
  })

  await test.step('the approver refuses with a reason, and the next plan is approved', async () => {
    await openHome(bea, team, home, bea.locator('[data-retirement-approve]'))
    await expectNoSeriousViolations(bea, { include: '[data-retirement]' })
    await press(bea, '[data-retirement-refuse]')
    await save(bea)
    await expect(dialog(bea).getByText(en('specs.retirement.fault.missing'))).toBeVisible()
    await dialog(bea).getByLabel(en('specs.retirement.answer.reason')).fill('Not before Christmas.')
    await save(bea)
    await expect(panel(bea, 'none')).toBeVisible()
    await expect(panel(ana, 'none')).toBeVisible()
    // "It waits for the approval" is no longer so
    await expect(ana.locator('[data-retirement-said]')).toHaveCount(0)
    await ana.locator('[data-retirement-earlier] summary').click()
    await expect(ana.locator('[data-retirement-earlier-state="refused"]')).toContainText('Answer: Not before Christmas.')

    await start(ana)
    await fill(ana, 'Cash is gone after the season.')
    await save(ana)
    await press(bea, '[data-retirement-approve]')
    await expect(dialog(bea)).toContainText(`It will be retired on ${shownDay(later)}.`)
    await expectNoSeriousViolations(bea, { include: 'dialog[open]' })
    await save(bea)
    for (const page of [bea, ana, vic]) await expect(panel(page, 'approved')).toContainText(`Will be retired on ${shownDay(later)}`)
    // the text still holds, and can be written
    await expect(approvedNotice(ana)).toHaveCount(0)
  })

  await test.step('until the day: the tree says it, open work is decided, and what it leaves behind has work items', async () => {
    const spec = ana.locator('[data-retirement-spec="new-drawer"]')
    await expect(spec).toContainText('Order the drawer')
    await spec.getByRole('button', { name: 'Decide about New drawer' }).press('Enter')
    await dialog(ana).getByLabel(en('specs.retirement.work.stops')).check()
    await dialog(ana).getByLabel(en('specs.retirement.work.note')).fill('No drawer without a till.')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await save(ana)
    for (const page of [ana, vic]) await expect(page.locator('[data-retirement-spec="new-drawer"] [data-retirement-decision="stops"]')).toBeVisible()
    await expect(vic.locator('[data-retirement-spec="new-drawer"]')).toContainText('No drawer without a till.')

    await expect(ana.locator('[data-retirement-make]')).toBeDisabled()
    for (const part of ['code', 'documentation']) await ana.locator(`[data-retirement-part="${part}"] input`).check()
    await press(ana, '[data-retirement-make]')
    for (const part of ['code', 'documentation']) await expect(ana.locator(`[data-retirement-part="${part}"] a`)).toHaveText(new RegExp(`^${KEY}-\\d+$`))
    await expect(ana.locator('[data-retirement-part] input')).toHaveCount(4)
    await fits(ana, 'the panel', true)
    await expectNoSeriousViolations(ana, { include: '[data-retirement]' })

    await openShown(bea, team, features, bea.locator('[data-feature-row="till"]'))
    await expect(bea.locator('[data-feature-row="till"] [data-retire-on]')).toContainText(`Will be retired on ${shownDay(later)}`)
    await expect(bea.locator('[data-feature-row="card-payments"] [data-retire-on]')).toHaveCount(0)
    await fits(bea, 'the tree')
  })

  await test.step('the day is moved to today: asked again, and retired as soon as it is approved', async () => {
    await press(ana, '[data-retirement-change]')
    await field(ana, 'day').fill(today)
    await save(ana)
    await expect(panel(ana, 'waiting')).toBeVisible()
    await openHome(bea, team, home, bea.locator('[data-retirement-approve]'))
    await press(bea, '[data-retirement-approve]')
    await expect(dialog(bea)).toContainText(en('specs.retirement.answer.approveNow'))
    await save(bea)
    for (const page of [bea, ana, vic]) {
      await expect(panel(page, 'retired')).toContainText(`Retired on ${shownDay(today)}`)
      await expect(approvedNotice(page)).toHaveText(en('specs.retirement.editorBanner'))
      await expect(page.locator('[data-spec-editor-content]')).toHaveAttribute('contenteditable', 'false')
    }
    if (await isNewPage(bea)) {
      // a record of what the product did keeps its name
      await bea.locator('[data-page-bar-menu]').press('Enter')
      await expect(bea.locator('[data-page-bar-entries] [data-item-delete="feature"]')).toBeVisible()
      await expect(bea.locator('[data-page-bar-entries]').locator('[data-item-rename], [data-retirement-start]')).toHaveCount(0)
      await bea.keyboard.press('Escape')
    }
    await openShown(vic, team, features, vic.locator('[data-retired-features="1"]'))
    await expect(vic.locator('[data-feature-row="till"]')).toHaveCount(0)
    await press(vic, '[data-retired-features] summary')
    await expect(vic.locator('[data-retired-feature="till"]')).toContainText('Replaced by Card payments')
    await expectNoSeriousViolations(vic, { include: '[data-retired-features]' })
    await vic.locator('[data-retired-feature="till"] a').click()
    await expect(vic).toHaveURL(new RegExp(`${home}$`))
    await expect(vic.locator('[data-editor-ready="true"]')).toContainText('The drawer opens when a sale is paid in cash.')
    // its page has it in the rail, among the retired; the tree of the new screens has what the product does today
    if (await isNewPage(vic)) expect(await featuresInTree(vic)).toEqual(['Card payments'])
    else await expect(vic.locator('[data-feature-navigator] [data-retired-feature="till"] a')).toHaveAttribute('aria-current', 'page')
  })

  await test.step('what is left of it: a test case for Deprecated, and its code until a push takes it away', async () => {
    await showTab(vic, 'history')
    await expect(vic.locator('[data-retirement-case]')).toHaveCount(1)
    await expect(vic.locator('[data-retirement-deprecate]')).toHaveCount(0)
    await press(ana, '[data-retirement-deprecate]')
    await expect(ana.locator('[data-retirement-section="cases"]')).toHaveCount(0)
    expect((await owner.call('specs.testCases.list', { params: at, query: {} })).items.find((c) => c.id === check.id)!.status).toBe('deprecated')
    await expect(ana.locator('[data-retirement-code="1"]')).toContainText(`${repository}: ${CODE}, line 2`)
    await expect(ana.locator('[data-retirement-code="1"]')).toContainText('Rule: REQ-TIL-001')
    await expectNoSeriousViolations(ana, { include: '[data-retirement]' })
    await fakeGithub.pushCommit(repository, { [CODE]: null, 'README.md': '# No till\n' }, 'Remove the till')
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repository, before: shop })).status).toBe(202)
    // evidence that a push changes is read when a page opens, as beside the rules (DRD-5.2)
    await expect(async () => {
      await openHome(ana, team, home, panel(ana, 'retired'))
      await expect(ana.locator('[data-retirement-section="code"]')).toContainText(en('specs.retirement.code.none'), { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
  })

  await test.step('brought back while the switch is off, with its history', async () => {
    await setFlag('specs.feature_retirement', '--deny-org', team.orgSlug)
    await expect(async () => {
      await openHome(ana, team, home, panel(ana, 'retired'))
      await expect(ana.locator('[data-retirement-make]')).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await press(ana, '[data-retirement-back]')
    await dialog(ana).getByLabel(en('specs.retirement.back.reason')).fill('Bonn needs it.')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await save(ana)
    await expect(ana.locator('[data-retirement="retired"]')).toHaveCount(0)
    await expect(approvedNotice(ana)).toHaveCount(0)
    // an unlocked text stays in the mode it was read in, and can be written again
    await chooseMode(ana, 'editing')
    await expect(ana.locator('[data-spec-editor-content]')).toHaveAttribute('contenteditable', 'true')
    if (await isNewPage(ana)) await expect.poll(() => featuresInTree(ana)).toContain('Till')
    else await expect(ana.locator('[data-feature-navigator] [data-feature-row="till"]')).toBeVisible()
    await setFlag('specs.feature_retirement', '--allow-org', team.orgSlug)
    await expect(async () => {
      await openHome(vic, team, home)
      await expect(vic.locator('[data-retirement-earlier="2"]')).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await vic.locator('[data-retirement-earlier] summary').click()
    await expect(vic.locator('[data-retirement-earlier-state="brought_back"]')).toContainText('Brought back because: Bonn needs it.')
    await expect(vic.locator('[data-editor-ready="true"]')).toContainText('The drawer opens when a sale is paid in cash.')
  })
})
