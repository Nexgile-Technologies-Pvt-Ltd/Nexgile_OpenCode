/**
 * QAL: somebody is the only person in their company so far: an ordinary organisation, not a personal space, in which some
 * steps need a second person (docs/specs/parity.md, close-old-system.md). The pages say so before the step is begun and
 * offer nothing that would be refused; whoever comes later finds what waits and can answer it.
 */
import type { Page } from '@playwright/test'
import type { ParityItem } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const NEW_PERSON = 'admin@acme.test'
const dialog = (page: Page) => page.getByRole('dialog')

async function feature(team: SpecsTeam, projectId: string, name: string, title: string): Promise<void> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name, title } })
  await seedDocument(team, doc.id, `# ${title}\n\n## Requirements\n\n- REQ-${name.toUpperCase()}-001: An invoice is due after ten days.\n`)
}

test('the only person of an organisation reads what needs somebody else, and whoever comes can answer what waits', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const old = await createProject(team, { name: 'Old shop', key: 'OLD' })
  const shop = await createProject(team, { name: 'New shop', key: 'NEW' })
  await feature(team, old.id, 'fax', 'Orders by fax')
  await feature(team, old.id, 'stamps', 'Stamps')
  await feature(team, shop.id, 'billing', 'Billing')
  const spec = await createSpec(team, shop.id, { name: 'Pay later', type: 'feature' })
  await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Later\n\n#### Acceptance Criteria\n\n1. WHEN a customer pays later THE SYSTEM SHALL wait 30 days\n')
  const base = specsPaths.project(team.orgSlug, 'NEW')
  const members = page.locator('[data-members-settings]')
  const toMembers = `${base}/settings/members`
  const editor = page.locator('[data-editor-ready="true"]')

  await test.step('the members page offers nothing that nobody could take', async () => {
    await openShown(page, team, toMembers, members)
    await expect(members.locator('[data-only-owner]')).toHaveText(en('specs.members.onlyOwner'))
    await expect(members.locator('[data-person-nobody="alone"]')).toHaveText(en('specs.members.nobodyElse'))
    await expect(members.locator('[data-deputies-nobody]')).toHaveText(en('specs.deputies.nobodyElse'))
    await expect(members.locator('[data-invite-link]')).toBeVisible()
    await expect(members.locator('[data-row-key] select, [data-pass-on], [data-deputy-set]')).toHaveCount(0)
    await expect(members.getByRole('button', { name: en('specs.members.remove') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  await test.step('nobody is there to be asked for a review, and one approval is enough', async () => {
    await openShown(page, team, specsPaths.spec(team.orgSlug, 'NEW', spec.slug, 'requirements'), editor)
    await pressStep(page, 'requirements', 'requestReview')
    await expect(dialog(page).locator('[data-review-nobody="you"]')).toContainText(en('specs.approvals.review.onlyYou'))
    await expect(dialog(page).getByRole('link')).toHaveAttribute('href', toMembers)
    await expect(dialog(page).locator('[data-request-review-confirm], [data-review-person]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await dialog(page).getByRole('button', { name: en('specs.approvals.over.close') }).click()
    await expect(dialog(page)).toHaveCount(0)
    await pressStep(page, 'requirements', 'approve')
    await dialog(page).getByRole('button', { name: /^Approve/ }).click()
    await expect(dialog(page)).toHaveCount(0)
  })

  await test.step('the only one who may approve retires a feature, and reads that this is so', async () => {
    await openShown(page, team, `${base}/features/billing`, editor)
    await page.locator('[data-page-bar-menu]').press('Enter')
    await page.locator('[data-retirement-start]').click()
    const approver = dialog(page).getByRole('combobox', { name: en('specs.retirement.field.approver') })
    await expect(approver).toHaveValue(team.owner.userId)
    await expect(approver).toHaveAccessibleDescription(en('specs.retirement.field.approverYou'))
    await dialog(page).getByRole('button', { name: en('specs.project.cancel') }).click()
  })

  const plan = await client.call('specs.parity.create', { params: { orgId: team.orgId, projectId: shop.id }, body: { name: 'Old to new', old: { projectId: old.id } } })
  const items = () => client.call('specs.parity.items', { params: { orgId: team.orgId, projectId: shop.id, planId: plan.id }, query: { level: 'feature' } }).then((r) => r.items)
  const [fax, stamps] = await items().then((all) => ['Orders by fax', 'Stamps'].map((name) => all.find((i) => i.old?.name === name)!)) as [ParityItem, ParityItem]
  const pageOf = (item: ParityItem) => `${base}/parity?plan=${plan.id}&item=${item.id}`
  const article = (on: Page, item = fax) => on.locator(`[data-parity-item="${item.id}"]`)

  await test.step('a drop says before and after it was asked for that nobody can agree yet', async () => {
    await openShown(page, team, pageOf(fax), article(page))
    await article(page).getByRole('button', { name: en('specs.parity.act.drop'), exact: true }).click()
    await expect(dialog(page).locator('[data-parity-nobody-agrees]')).toContainText(en('specs.parity.decide.nobodyAgrees'))
    await expect(dialog(page).getByRole('link')).toHaveAttribute('href', toMembers)
    await expect(dialog(page).locator('[data-parity-second]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await dialog(page).locator('[data-parity-reason]').fill('Nobody sends a fax.')
    await dialog(page).locator('[data-parity-reason-confirm]').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(article(page).locator('[data-parity-waiting]')).toBeVisible()
    await expect(article(page).locator('[data-parity-nobody-agrees]')).toContainText(en('specs.parity.detail.nobodyAgrees'))
    await expect(article(page).getByText(en('specs.parity.detail.waitsForAdmin'))).toHaveCount(0)
  })

  const closing = `${base}/parity?plan=${plan.id}&view=closing`
  const kept = (on: Page) => on.locator('[data-closing-point]').filter({ hasText: 'Data that must be kept' })
  await test.step('the list of closing says that a proof stays open, and how one goes on alone', async () => {
    await openShown(page, team, closing, page.locator('[data-closing-start]'))
    await page.locator('[data-closing-start]').click()
    await expect(page.locator('[data-closing-only-you]')).toContainText(en('specs.closing.onlyYou'))
    await expect(page.locator('[data-closing-only-you]').getByRole('link')).toHaveAttribute('href', toMembers)
    await kept(page).locator('[data-closing-prove]').click()
    await expect(dialog(page)).toContainText(en('specs.closing.proof.secondNobody'))
    await dialog(page).getByRole('textbox').first().fill('Read twenty invoices.')
    await dialog(page).locator('[data-closing-save]').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(kept(page)).toHaveAttribute('data-state', 'second')
    await expect(kept(page).locator('[data-closing-confirm]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 360, height: 740 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scrolling on a phone').toBe(true)
    await page.setViewportSize({ width: 1280, height: 720 })
  })

  await test.step('somebody else comes: the pages offer them, and they answer what waited', async () => {
    const both = await specsTeam(browser, [{ email: NEW_PERSON, orgRole: 'editor' }])
    const { page: theirs, userId } = both.people[NEW_PERSON]!
    await openShown(page, team, toMembers, members)
    // in the organisation, not yet in the project
    await expect(members.locator('[data-person-nobody]')).toHaveCount(0)
    await expect(members.locator('[data-deputy-set], [data-pass-on]')).toHaveCount(2)
    await expect(members.locator('[data-only-owner]')).toBeVisible()
    for (const project of [old, shop]) await addProjectMember(both, project.id, NEW_PERSON, 'editor')
    await reloadShown(page, team, members)
    await expect(members.locator('[data-person-nobody="all"]')).toHaveText(en('specs.members.nobodyLeft'))

    // an editor agrees only to what names them, so the one who asks has to name them
    await openShown(page, team, pageOf(stamps), article(page, stamps))
    await article(page, stamps).getByRole('button', { name: en('specs.parity.act.drop'), exact: true }).click()
    const second = dialog(page).locator('[data-parity-second]')
    await expect(second).toHaveAccessibleDescription(en('specs.parity.decide.secondOnlyYou'))
    await dialog(page).locator('[data-parity-reason]').fill('Nobody collects stamps.')
    await dialog(page).locator('[data-parity-reason-confirm]').click()
    await expect(dialog(page)).toContainText(en('specs.parity.decide.secondMissing'))
    await expect(second).toBeFocused()
    await second.selectOption(userId)
    await dialog(page).locator('[data-parity-reason-confirm]').click()
    await expect(article(page, stamps).locator('[data-parity-waiting]')).toBeVisible()
    await expect(article(page, stamps).locator('[data-parity-nobody-agrees]')).toHaveCount(0)

    // an admin agrees to everything
    for (const project of [old, shop]) await addProjectMember(both, project.id, NEW_PERSON, 'admin')
    await openShown(page, team, pageOf(fax), article(page))
    await expect(article(page).locator('[data-parity-nobody-agrees]')).toHaveCount(0)
    await expect(article(page).getByText(en('specs.parity.detail.waitsForAdmin'))).toBeVisible()

    await openShown(theirs, both, pageOf(fax), article(theirs))
    await article(theirs).getByRole('button', { name: en('specs.parity.act.agree'), exact: true }).click()
    await expect(article(theirs).locator('[data-parity-waiting]')).toHaveCount(0)
    expect((await items()).find((i) => i.id === fax.id)).toMatchObject({ state: 'dropped', decision: { agreedBy: { id: userId } } })

    await openShown(theirs, both, closing, kept(theirs))
    await expect(theirs.locator('[data-closing-only-you]')).toHaveCount(0)
    await kept(theirs).locator('[data-closing-confirm]').click()
    await expect(kept(theirs)).toHaveAttribute('data-state', 'done')
  })
})
