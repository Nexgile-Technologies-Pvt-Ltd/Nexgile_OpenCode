/**
 * IMP-3, the state of each rule of a feature, in the web app on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`).
 *
 * The story's criteria: a feature with a live, a changing and a retired rule shows all three; **What is live today** is
 * the text as it holds, without what is only planned; the mark in the text opens the new wording; an Editor links a
 * criterion to a rule by keyboard in the spec's **Rule changes** tab and the mark reaches an open feature page without a
 * reload; a Viewer reads both tabs and has no button; the finished spec's words are live with their date once the
 * feature says them, and the mark leaves; reopened, the rule is in work again; canceled, no mark is left; a feature
 * nobody linked anything to shows no mark. axe on both tabs; 320 px. The agent's update, its proposals, two specs on one
 * rule and the rights in full are tested in platform-api (`feature-rules.integration.ts`).
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocument, selectText, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, openSpec, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'RULE'

const LIMIT = 'The system shall take card payments up to 100 euros.'
const NEW_LIMIT = 'WHEN a buyer pays by card THEN the system SHALL take payments up to 500 euros 💳'
const CHEQUE = 'The system shall take payments by cheque.'
const feature = (...requirements: string[]) => ['# Checkout', '', '## Requirements', '', ...requirements.map((r) => `- ${r}`), '', '## Behaviour and rules', '', '- A cart is kept for 7 days.', ''].join('\n')
const requirements = (criterion: string) => ['# Requirements Document', '', '### Requirement 1: Pay', '', '**User Story:** As a buyer, I want to pay, so that I get my order.', '', '#### Acceptance Criteria', '', `1. ${criterion}`, ''].join('\n')

const featureUrl = (team: SpecsTeam, name: string) => `${specsPaths.project(team.orgSlug, KEY)}/features/${name}`
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const marks = (page: Page) => page.locator('[data-rule-mark]')
const rule = (page: Page, words: string) => page.locator('[data-rule]').filter({ hasText: words })
const filter = (page: Page) => page.locator('[data-rules-filter-field]')
const states = (page: Page) => page.locator('[data-rule]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rule-state')))

test('IMP-3: a live, a changing and a retired rule; What is live today; linking by keyboard; the mark opens the new wording; finished, reopened and canceled; a Viewer; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const client = clientOf(team)
  const { orgId } = team
  const at = { orgId, projectId: project.id }
  const item = async (specId: string, status: 'backlog' | 'in_progress') => client.call('specs.workItems.create', { params: at, body: { title: 'Build it', specId, status } })
  const setStatus = async (key: string, status: 'done' | 'in_progress' | 'canceled') => {
    const { version } = await client.call('specs.workItems.get', { params: { orgId, key } })
    await client.call('specs.workItems.update', { params: { orgId, key }, body: { version, status } })
  }
  const spec = async (name: string, documentId: string | null, criterion: string) => {
    const made = await client.call('specs.specs.create', { params: at, body: { name, type: 'feature', flow: 'quick', ...(documentId && { features: [documentId] }) } })
    const { documents } = await client.call('specs.specs.get', { params: { orgId, specId: made.id } })
    await seedDocument(team, documents.find((d) => d.kind === 'requirements')!.id, requirements(criterion))
    return made
  }
  const rulesNow = (documentId: string) => client.call('specs.featureRules.list', { params: { orgId, documentId } })

  const checkout = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'checkout', title: 'Checkout' } })
  const refunds = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  await seedDocument(team, checkout.id, feature(`REQ-PAY-001 ${LIMIT}`, `REQ-PAY-002 ${CHEQUE}`))
  await seedDocument(team, refunds.id, feature('REQ-REF-001 The system shall refund within 14 days.'))

  // a finished spec took the cheque out of the feature: its rule is retired
  const drop = await spec('Drop cheques', checkout.id, 'WHEN a buyer opens the checkout THEN the system SHALL offer no payment by cheque')
  const chequeRule = (await rulesNow(checkout.id)).items.find((r) => r.ref === 'REQ-PAY-002')!
  await client.call('specs.ruleChanges.create', { params: { orgId, specId: drop.id }, body: { criterionId: '1.1', ruleId: chequeRule.id, action: 'remove', reason: 'Nobody pays by cheque.' } })
  const dropItem = await item(drop.id, 'in_progress')
  await setStatus(dropItem.key, 'done')
  await expect.poll(async () => (await client.call('specs.ruleChanges.list', { params: { orgId, specId: drop.id } })).finishedAt, { timeout: 60_000 }).not.toBeNull()
  await seedDocument(team, checkout.id, feature(`REQ-PAY-001 ${LIMIT}`))
  await expect.poll(async () => (await rulesNow(checkout.id)).counts, { timeout: 30_000 }).toEqual({ live: 2, changing: 0, retired: 1 })

  // the Viewer has the feature open: nothing is marked while no open spec changes a rule
  const raise = await spec('Raise the card limit', null, NEW_LIMIT)
  await openShown(viewer, team, featureUrl(team, 'checkout'), ready(viewer))
  await openPanel(viewer, 'feature-rules')
  await expect(viewer.locator('[data-rules="3"]')).toBeVisible()
  await expect(marks(viewer)).toHaveCount(0)

  // the Editor links the criterion to the rule, by keyboard
  await openSpec(editor, team, KEY, raise.slug, 'requirements')
  await expect(ready(editor)).toBeVisible({ timeout: 30_000 })
  await openPanel(editor, 'spec-rule-changes', { byKey: true })
  await expect(editor.locator('[data-spec-rule-state="planned"]')).toBeVisible()
  await expect(editor.locator('[data-rule-changes-empty]')).toBeVisible()
  await editor.locator('[data-rule-link-open]').focus()
  await editor.keyboard.press('Enter')
  // the spec names no feature yet: the open form has its rules as soon as somebody adds one
  await expect(editor.getByText(en('specs.rules.link.noFeatures'))).toBeVisible()
  await client.call('specs.features.setForSpec', { params: { orgId, specId: raise.id }, body: { documentIds: [checkout.id] } })
  await expect(editor.locator('[data-rule-field="criterion"]')).toBeFocused({ timeout: 15_000 })
  await editor.keyboard.press('Tab')
  await expect(editor.locator('[data-rule-field="rule"]')).toBeFocused()
  // nothing picked yet: it says so and sends nothing
  await editor.locator('[data-rule-save]').press('Enter')
  await expect(editor.getByText(en('specs.rules.link.ruleNeeded')).first()).toBeVisible()
  await editor.locator('[data-rule-field="rule"]').selectOption({ label: `REQ-PAY-001 ${LIMIT}` })
  await expectNoSeriousViolations(editor, { include: '[data-rule-form]' })
  await editor.locator('[data-rule-save]').press('Enter')
  const linked = editor.locator('[data-spec-rule-change]')
  await expect(linked).toHaveCount(1)
  await expect(linked).toContainText('REQ-PAY-001')
  await expect(linked).toContainText('500 euros 💳')
  await expect(editor.locator('[data-rule-link-open]')).toBeFocused()
  await expectNoSeriousViolations(editor, { include: '[data-rule-changes]' })
  // another link is begun, and a look at what the first one says takes its form away: what was begun is there again
  const reason = editor.locator('[data-rule-field="reason"]')
  const cancel = editor.locator('[data-rule-form]').getByRole('button', { name: en('specs.rules.link.cancel'), exact: true })
  await editor.locator('[data-rule-link-open]').click()
  await editor.locator('[data-rule-field="rule"]').selectOption({ label: `REQ-PAY-001 ${LIMIT}` })
  await reason.fill('The banks ask for it.')
  await linked.locator('[data-change-edit]').click()
  await expect(reason).toHaveValue('')
  await cancel.click()
  await editor.locator('[data-rule-link-open]').click()
  await expect(reason).toHaveValue('The banks ask for it.')
  await expect(editor.locator('[data-rule-field="rule"] option:checked')).toHaveText(`REQ-PAY-001 ${LIMIT}`)
  await cancel.click()
  await expect(editor.locator('[data-rule-form]')).toHaveCount(0)

  // it reaches the Viewer's open page: the mark, and the three states in the tab
  const words = en('specs.rules.mark.change', { spec: 'Raise the card limit' })
  await expect(marks(viewer)).toHaveText([words], { timeout: 15_000 })
  await expect.poll(() => states(viewer)).toEqual(['changing', 'live', 'retired'])
  const changing = rule(viewer, LIMIT)
  await expect(changing).toContainText(en('specs.rules.state.planned'))
  await expect(changing).toContainText('500 euros 💳')
  const retired = viewer.locator('[data-rules-group="retired"]')
  await expect(retired).toContainText(CHEQUE)
  await expect(retired).toContainText('Nobody pays by cheque.')
  await expect(retired.locator('[data-rule-spec="drop-cheques"]')).toBeVisible()
  await expectNoSeriousViolations(viewer, { include: '[data-rules]' })
  // What is live today: the text as it holds
  await filter(viewer).selectOption('today')
  await expect.poll(() => states(viewer)).toEqual(['changing', 'live'])
  const today = viewer.locator('[data-rules]')
  await expect(today).toContainText('100 euros')
  await expect(today).not.toContainText('500 euros')
  await expect(today).not.toContainText('cheque')
  await filter(viewer).selectOption('retired')
  await expect.poll(() => states(viewer)).toEqual(['retired'])
  // the mark opens the new wording, whatever the filter, and puts the focus on the rule
  await marks(viewer).focus()
  await viewer.keyboard.press('Enter')
  await expect(filter(viewer)).toHaveValue('all')
  await expect(changing).toBeFocused()
  await expect(changing).toContainText('500 euros 💳')
  // and back to its line
  await changing.locator('[data-rule-show]').press('Enter')
  await expect(marks(viewer)).toBeFocused()
  await expect(marks(viewer)).toBeInViewport()
  // the same while another tab is open: the rule gets the focus once its own is
  await openPanel(viewer, 'comments')
  await marks(viewer).press('Enter')
  await expect(changing).toBeFocused()
  // the mark is no text of the document: what is stored does not have it
  await expect(editorContent(viewer)).toContainText('100 euros')
  expect(await storedMarkdown(team, checkout.id)).not.toContain('Will change')

  // a Viewer reads the spec's tab and changes nothing
  await openSpec(viewer, team, KEY, raise.slug, 'requirements')
  await expect(ready(viewer)).toBeVisible({ timeout: 30_000 })
  await openPanel(viewer, 'spec-rule-changes')
  await expect(viewer.locator('[data-spec-rule-change]')).toHaveCount(1)
  await expect(viewer.locator('[data-rule-link-open], [data-change-edit], [data-change-remove]')).toHaveCount(0)

  // a feature nobody linked anything to
  await openShown(viewer, team, featureUrl(team, 'refunds'), ready(viewer))
  await openPanel(viewer, 'feature-rules')
  await expect.poll(() => states(viewer)).toEqual(['live', 'live'])
  await expect(marks(viewer)).toHaveCount(0)

  // finished, and an Editor writes the new words into the feature: live with the date, and the mark leaves the open page
  await openShown(viewer, team, featureUrl(team, 'checkout'), ready(viewer))
  await openPanel(viewer, 'feature-rules')
  await expect(marks(viewer)).toHaveCount(1)
  const build = await item(raise.id, 'in_progress')
  await expect(rule(viewer, LIMIT)).toContainText(en('specs.rules.state.inWork'), { timeout: 15_000 })
  await setStatus(build.key, 'done')
  await expect(marks(viewer)).toHaveText([en('specs.rules.mark.finished', { spec: 'Raise the card limit' })], { timeout: 60_000 })
  await openShown(editor, team, featureUrl(team, 'checkout'), ready(editor))
  await selectText(editor, '100 euros.')
  await editor.keyboard.type('500 euros 💳')
  await expect.poll(() => states(viewer), { timeout: 30_000 }).toEqual(['live', 'live', 'retired'])
  await expect(rule(viewer, 'REQ-PAY-001').locator('[data-rule-live-since]')).toContainText('Raise the card limit')
  await expect(marks(viewer)).toHaveCount(0)

  // reopened: in work again; every item canceled: no mark
  await setStatus(build.key, 'in_progress')
  await expect(rule(viewer, 'REQ-PAY-001')).toHaveAttribute('data-rule-state', 'changing', { timeout: 30_000 })
  await expect(rule(viewer, 'REQ-PAY-001').locator('[data-rule-live-since]')).toHaveCount(0)
  await expect(marks(viewer)).toHaveCount(1)
  await setStatus(build.key, 'canceled')
  await expect(marks(viewer)).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => states(viewer)).toEqual(['live', 'live', 'retired'])

  // 320 px: nothing is cut off sideways
  await setStatus(build.key, 'in_progress')
  await expect(marks(viewer)).toHaveCount(1, { timeout: 30_000 })
  await viewer.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => viewer.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const box = (await marks(viewer).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(viewer, { include: '[data-editor-ready]' })
})
