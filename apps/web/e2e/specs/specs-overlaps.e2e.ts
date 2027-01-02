/**
 * IMP-6, two open specs that change the same, in the web app on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`): the line is on both open pages within 10 seconds of the second link, with the words of both; the author
 * of the other spec has a notice that opens the spec; a Viewer reads the line without a button; the Approve dialog names
 * the conflict; **We have agreed** by keyboard quiets both pages, a new wording opens the pair again; finishing the other
 * spec removes the line. A spec of a project the person may not see is not named. axe on the line and the dialog; 320 px.
 * Pairs, states and rights in full are tested in platform-api (`overlaps.integration.ts`).
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { showTab } from './support/side-panel.ts'
import { editorArea, editorContent, seedDocument, selectText, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'OVER'

const FEATURE = ['# Refunds', '', '## Requirements', '', '- REQ-REF-001 The system shall pay a refund within 5 days.', ''].join('\n')
const DAYS = (days: number) => `WHEN a refund is approved THEN the system SHALL pay it to the card within ${days} days 💶`
const requirements = (criterion: string) => ['# Requirements Document', '', '### Requirement 1: Refund', '', '**User Story:** As a buyer, I want my money back, so that I can shop elsewhere.', '', '#### Acceptance Criteria', '', `1. ${criterion}`, ''].join('\n')
const design = (path: string) => ['# Design Document', '', '## Modules and Files', '', `- \`${path}\``, ''].join('\n')

const specUrl = (team: SpecsTeam, key: string, slug: string) => `${specsPaths.project(team.orgSlug, key)}/s/${slug}`
const line = (page: Page) => page.locator('[data-spec-overlaps]')
const pair = (page: Page) => page.locator('[data-overlap]')
/** The page of a spec, with what stands under **Connections**. */
async function openLine(page: Page, team: SpecsTeam, key: string, slug: string): Promise<void> {
  await openShown(page, team, specUrl(team, key, slug), editorContent(page))
  await showTab(page, 'connections')
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
}

test('IMP-6: the line on both specs within 10 seconds; the notice; We have agreed by keyboard; a new wording; the Approve dialog; finished; a Viewer; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const { orgId } = team
  const at = { orgId, projectId: project.id }
  const owners = clientOf(team)
  const editors = clientOf(team, editor)
  const feature = await owners.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  await seedDocument(team, feature.id, FEATURE)
  const spec = async (client: typeof owners, name: string, days: number, flow: 'quick' | 'requirements-first') => {
    const made = await client.call('specs.specs.create', { params: at, body: { name, type: 'feature', flow, features: [feature.id] } })
    const { documents } = await client.call('specs.specs.get', { params: { orgId, specId: made.id } })
    const requirementsId = documents.find((d) => d.kind === 'requirements')!.id
    await seedDocument(team, requirementsId, requirements(DAYS(days)))
    return { ...made, requirementsId }
  }
  const fast = await spec(owners, 'Fast refunds', 14, 'requirements-first')
  const slow = await spec(editors, 'Slow refunds', 30, 'quick')
  const [rule] = (await owners.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })).items
  const link = (client: typeof owners, specId: string) => client.call('specs.ruleChanges.create', { params: { orgId, specId }, body: { criterionId: '1.1', ruleId: rule!.id, action: 'change' } })

  // both name the feature: a shared area, which is no conflict
  await openLine(team.owner.page, team, KEY, fast.slug)
  await openLine(editor, team, KEY, slow.slug)
  await openLine(viewer, team, KEY, fast.slug)
  await expect(pair(team.owner.page)).toHaveAttribute('data-overlap', 'area')
  await link(owners, fast.id)
  await link(editors, slow.id)
  const linkedAt = Date.now()
  for (const page of [team.owner.page, editor, viewer]) {
    await expect(pair(page)).toHaveAttribute('data-overlap', 'conflict', { timeout: 10_000 })
    await expect(page.locator('[data-overlap-badge]')).toHaveText(en('specs.overlaps.verdict.contradict'))
  }
  expect(Date.now() - linkedAt).toBeLessThan(10_000)
  await expect(line(team.owner.page)).toContainText('Also changed by Slow refunds')
  await expect(line(editor)).toContainText('Also changed by Fast refunds')
  await expect(line(editor)).toContainText('in Requirements')
  await expect(line(team.owner.page)).toContainText('Quick Spec')
  await expect(viewer.locator('[data-overlap-agree]')).toHaveCount(0)

  // what they share has the words of both
  await editor.locator('[data-overlap] summary').click()
  await expect(editor.locator('[data-overlap-rule="contradict"]')).toContainText('within 30 days 💶')
  await expect(editor.locator('[data-overlap-rule="contradict"]')).toContainText('within 14 days 💶')
  await expectNoSeriousViolations(editor, { include: '[data-spec-overlaps]' })

  // the Owner's notice of the Editor's link opens the Owner's own spec
  const notices = async (type: string) => (await clientOf(team, team.owner.page).call('me.notifications.list', { query: { orgId, limit: 50 } })).items.filter((n) => n.type === type)
  await expect.poll(async () => (await notices('specs.overlap.conflict')).map((n) => (n.payload as { specSlug?: string }).specSlug), { timeout: 15_000 }).toEqual([fast.slug])

  // the Approve dialog names it, and lets approve
  await pressStep(team.owner.page, 'requirements', 'approve')
  await expect(team.owner.page.locator('[data-approve-overlaps="1"]')).toContainText('Slow refunds')
  await expect(team.owner.page.locator('[data-approve-confirm]')).toBeEnabled()
  await team.owner.page.keyboard.press('Escape')

  // We have agreed, by keyboard: nothing typed, nothing sent
  await editor.locator('[data-overlap-agree]').focus()
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-overlap-agree-confirm]')).toBeDisabled()
  await editor.locator('[data-overlap-how]').fill('Fast refunds goes first.\nSlow refunds follows its number 🤝')
  // the owner was faster: the editor is told what it says now, keeps what they typed, and the next press puts it in its place (#2523)
  const [both] = (await owners.call('specs.overlaps.list', { params: { orgId, specId: fast.id } })).items
  const agreed = async () => (await owners.call('specs.overlaps.list', { params: { orgId, specId: fast.id } })).items[0]?.agreement?.how
  await owners.call('specs.overlaps.agree', { params: { orgId, specId: fast.id, overlapId: both!.id }, body: { how: 'Slow refunds goes first.', key: both!.key } })
  team.people[EDITOR]!.consoleGuard.allow('the server responded with a status of 409')
  await editor.locator('[data-overlap-agree-confirm]').click()
  await expect(editor.getByText(en('specs.meanwhile.changedTo', { now: 'Slow refunds goes first.' }))).toBeVisible()
  await expect(editor.locator('[data-overlap-how]')).toHaveValue('Fast refunds goes first.\nSlow refunds follows its number 🤝')
  expect(await agreed()).toBe('Slow refunds goes first.')
  await editor.locator('[data-overlap-how]').focus()
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="overlap-agree"]' })
  await editor.keyboard.press('Tab')
  await editor.locator('[data-overlap-agree-confirm]').press('Enter')
  await expect(editor.locator('[data-overlap-how]')).toHaveCount(0)
  for (const page of [editor, team.owner.page, viewer]) {
    await expect(page.locator('[data-overlaps-agreed="1"]')).toBeVisible({ timeout: 15_000 })
    await expect(line(page)).toContainText(en('specs.overlaps.titleAgreed'))
  }
  await viewer.locator('[data-overlaps-agreed] > summary').click()
  await expect(viewer.locator('[data-overlap-agreement="current"]')).toContainText('Slow refunds follows its number 🤝')

  // a new wording opens the pair again, on both pages
  await editorArea(team.owner.page).scrollIntoViewIfNeeded()
  await selectText(team.owner.page, '14 days')
  await team.owner.page.keyboard.type('10 days')
  await untilStored(team, fast.requirementsId, (markdown) => markdown.includes('within 10 days'), 'the new wording')
  for (const page of [editor, team.owner.page]) {
    await expect(page.locator('[data-overlap-agreement="old"]')).toContainText('Fast refunds goes first.', { timeout: 15_000 })
    await expect(page.locator('[data-overlaps-agreed]')).toHaveCount(0)
  }

  // 320 px: the line fits
  await viewer.setViewportSize({ width: 320, height: 700 })
  await showTab(viewer, 'connections')
  await viewer.locator('[data-overlap] summary').click()
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expectNoSeriousViolations(viewer, { include: '[data-spec-overlaps]' })

  // the other spec is finished: the line leaves
  const item = await editors.call('specs.workItems.create', { params: at, body: { title: 'Build it', specId: slow.id, status: 'in_progress' } })
  const { version } = await editors.call('specs.workItems.get', { params: { orgId, key: item.key } })
  await editors.call('specs.workItems.update', { params: { orgId, key: item.key }, body: { version, status: 'done' } })
  for (const page of [team.owner.page, viewer]) await expect(line(page)).toHaveCount(0, { timeout: 15_000 })
})

test('IMP-6: a spec of a project the person may not see is not named, and nobody agrees for it blindly', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await createProject(team, { name: 'Shop', key: 'SHOP', visibility: 'private' })
  await addProjectMember(team, shop.id, EDITOR, 'editor')
  const secret = await createProject(team, { name: 'Takeover', key: 'TAKE', visibility: 'private' })
  const editor = team.people[EDITOR]!.page
  const owners = clientOf(team)
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const made = [] as string[]
  for (const [project, name] of [[shop, 'Refund job'], [secret, 'Buy the rival']] as const) {
    const spec = await owners.call('specs.specs.create', { params: { orgId, projectId: project.id }, body: { name, type: 'feature', flow: 'quick' } })
    const { documents } = await owners.call('specs.specs.get', { params: { orgId, specId: spec.id } })
    await seedDocument(team, documents.find((d) => d.kind === 'design')!.id, design('src/refunds.ts'))
    made.push(spec.slug)
    // connecting the repository reads the designs that are there
    await owners.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })
  }
  await openLine(editor, team, 'SHOP', made[0]!)
  await expect(line(editor)).toContainText(en('specs.overlaps.byHidden'))
  await expect(line(editor)).toContainText(en('specs.overlaps.hiddenHint'))
  await expect(editor.locator('[data-overlap-agree]')).toHaveCount(0)
  await expect(editor.locator('body')).not.toContainText('Buy the rival')
  await openLine(team.owner.page, team, 'SHOP', made[0]!)
  await expect(line(team.owner.page)).toContainText('Also changed by Buy the rival of Takeover')
})
