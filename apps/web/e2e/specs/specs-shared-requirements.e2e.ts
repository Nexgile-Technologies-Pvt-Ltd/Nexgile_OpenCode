/**
 * SGN-6 (#1080): one requirement in several projects, in the browser, on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`).
 *
 * - **Shared, inserted, changed, taken over** (every browser the run has), by keyboard: Lea shares a requirement of the security
 *   project; Ana puts it into a spec of her project, where it has an ID of its own; Lea's document says 14 instead of 12, and
 *   nobody's text changes before she publishes it nor after; Ana finds it in "Sources to check" and accepts the suggestion.
 * - **Different on purpose** in another project, whose reason Lea reads; a third project that Lea cannot open is a number.
 * - Somebody who only reads, and cannot open the security project, reads the text and the change without a link or a button.
 * - **Withdrawn**: each place decides. axe on the pages and dialogs, 320 px, the kill switch.
 * - **Two people at once** (#1780): the reason that Ana is typing stays when somebody else answers first, on the page of the sources
 *   to check and in the document's Sources tab, and she is told so.
 *
 * The rights, twelve projects and the job are tested in platform-api (`shared-requirements.integration.ts`), the words in
 * `src/specs/shared-requirements/__tests__`.
 */
import type { Page } from '@playwright/test'
import { SharedRequirements } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, openShown, reloadShown, type SpecsTeam, specsPaths, test } from './support/specs-fixtures.ts'
import { caretAtEndOf, documentText, editorSpec, openDocument, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'

const LEA = 'admin@acme.test'
const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const REASON = 'Nobody works here at night, so a session ends with the shift.'

const requirements = (title: string, story: string, ...criteria: readonly string[]) =>
  ['# Requirements Document', '', '## Introduction', '', 'What has to hold.', '', `### ${title}`, '', `**User Story:** ${story}`, '', '#### Acceptance Criteria', '', ...criteria.map((c, i) => `${i + 1}. ${c}`), ''].join('\n')
const RULES = requirements(
  'REQ-SEC-003: Session timeout',
  'As the security team, I want old sessions to end, so that nobody uses a forgotten one.',
  'WHEN a session is 12 hours old THE SYSTEM SHALL end it.',
  'WHEN 30 minutes pass without activity THE SYSTEM SHALL ask for the password.',
)
const OWN = requirements('Requirement 1: Pay by card', 'As a buyer, I want to pay by card, so that I need no cash.', 'WHEN a buyer pays THE SYSTEM SHALL ask the bank.')

const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const INSERT = 'insert-shared-requirement'
const SHARE = 'share-requirement'
const lines = (page: Page) => page.locator('[data-shared-source]')
const press = async (page: Page, selector: string) => {
  await page.locator(selector).focus()
  await page.keyboard.press('Enter')
}
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}
/** The person comes back to the window: what other projects did since is read then. */
const comesBack = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event('focus')))
const checksPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/sources-to-check`
const entry = (page: Page) => page.locator('[data-check-source]')

test('SGN-6: one requirement in several projects: shared, inserted, changed, taken over, different on purpose, withdrawn; who may what; axe; 320 px; the kill switch', async ({ browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: LEA, orgRole: 'editor' }, { email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const rules = await editorSpec(team, { [LEA]: 'admin', [ANA]: 'viewer' }, 'SEC')
  const pay = await editorSpec(team, { [ANA]: 'editor', [VIC]: 'viewer' }, 'PAY')
  const erp = await editorSpec(team, { [ANA]: 'editor', [LEA]: 'viewer' }, 'ERP')
  const secret = await editorSpec(team, {}, 'HID')
  await seedDocument(team, rules.documents.requirements!, RULES)
  for (const project of [pay, erp, secret]) await seedDocument(team, project.documents.requirements!, OWN)
  const [lea, ana, vic] = [LEA, ANA, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]
  const owner = clientOf(team)
  const org = { orgId: team.orgId }
  const list = `${specsPaths.project(team.orgSlug, 'SEC')}/shared-requirements`

  await test.step('Lea shares the requirement the caret is in', async () => {
    await openShown(lea, team, `${specsPaths.project(team.orgSlug, 'SEC')}/features`, lea.locator('[data-shared-requirements-link]'))
    await press(lea, '[data-shared-requirements-link]')
    await expect(lea.locator('[data-shared-empty]')).toContainText('For other projects')
    await expectNoSeriousViolations(lea, { include: 'main' })
    await openDocument(lea, team, rules, 'requirements')
    await caretAtEndOf(lea, 'nobody uses a forgotten one')
    await focusDocumentAction(lea, SHARE)
    await lea.keyboard.press('Enter')
    const share = dialog(lea, 'share-requirement')
    await expect(share.locator('[data-shared-which]')).toHaveValue('REQ-SEC-003')
    await expect(share).toContainText('people who cannot open this project will read it too')
    await expect(share.locator('[data-shared-text]')).toContainText('WHEN a session is 12 hours old')
    await expectNoSeriousViolations(lea, { include: '[data-settings-dialog="share-requirement"]' })
    await fits(lea, 'the form to share')
    await press(lea, '[data-shared-publish]')
    await expect(share.locator('[data-shared-made="1"]')).toContainText('REQ-SEC-003: Session timeout')
    await share.locator('[data-shared-close]').click()
    await expect(share).toHaveCount(0)
    // who reads the security project shares nothing of it
    await openDocument(ana, team, rules, 'requirements')
    await expectNoDocumentAction(ana, SHARE)
    await expectNoDocumentAction(ana, INSERT)
  })

  const { items } = SharedRequirements.parse(await owner.call('specs.shared.list', { params: { ...org, projectId: rules.project.id } }))
  const sharedId = items[0]!.id

  await test.step('Ana puts it into her spec, with an ID of its own and its source', async () => {
    await openDocument(ana, team, pay, 'requirements')
    await expectNoDocumentAction(ana, SHARE)
    await focusDocumentAction(ana, INSERT)
    await ana.keyboard.press('Enter')
    const insert = dialog(ana, 'insert-shared-requirement')
    await expect(insert.locator('[data-shared-query]')).toBeFocused()
    await insert.locator('[data-shared-query]').fill('no such words')
    await expect(insert.locator('[data-shared-nothing]')).toHaveText(en('specs.shared.insert.notFound'))
    await insert.locator('[data-shared-query]').fill('timeout')
    await expect(insert.locator('[data-shared-choose]')).toHaveCount(1)
    await expect(insert.locator('[data-shared-insert]')).toBeDisabled()
    await insert.locator('[data-shared-choose="REQ-SEC-003"]').focus()
    await ana.keyboard.press('Space')
    await expect(insert.locator('[data-shared-text]')).toContainText('WHEN a session is 12 hours old')
    await expectNoSeriousViolations(ana, { include: '[data-settings-dialog="insert-shared-requirement"]' })
    await fits(ana, 'the window to insert')
    await press(ana, '[data-shared-insert]')
    await expect(insert).toHaveCount(0)
    await expect(ana.locator('[data-shared-inserted]')).toHaveText('The requirement is in the document as 2.')
    await expect.poll(() => documentText(ana)).toContain('Requirement 2: Session timeout')
    const markdown = await untilStored(team, pay.documents.requirements!, (text) => text.includes('Session timeout'), 'the shared requirement')
    expect(markdown).toContain('### Requirement 2: Session timeout')
    expect(markdown).toContain('WHEN a session is 12 hours old THE SYSTEM SHALL end it.')
    expect(markdown).not.toContain('REQ-SEC-003')
    await ana.locator('[data-side-panel-tab="sources"]').click()
    const source = ana.locator('[data-source-kind="shared"]')
    await expect(source).toContainText('SEC REQ-SEC-003: Session timeout (v1)')
    await expect(source.locator('[data-shared-source="same"]')).toContainText('version 1')
    // a second time says where it is already
    await runDocumentAction(ana, INSERT)
    await expect(insert.locator('[data-shared-used="2"]')).toBeVisible()
    await ana.keyboard.press('Escape')
    await expect(insert).toHaveCount(0)
  })

  await test.step('two more projects have it, one that Lea cannot open', async () => {
    for (const { documents } of [erp, secret]) await owner.call('specs.shared.insert', { params: { ...org, documentId: documents.requirements! }, body: { sharedId, version: 1 } })
    await openShown(lea, team, list, lea.locator('[data-shared-requirement="REQ-SEC-003"]'))
    await expect(lea.locator('[data-shared-counts="3/0/0/0"]')).toHaveText('3 taken over, 0 open, 0 different on purpose')
    await expectNoSeriousViolations(lea, { include: 'main' })
    await fits(lea, 'the list')
    await press(lea, '[data-shared-requirement="REQ-SEC-003"] a')
    await expect(lea.locator('[data-shared-use="ERP"]')).toBeVisible()
    // Lea has no role on two of the three projects: they are counted and not named
    await expect(lea.locator('[data-shared-use]')).toHaveCount(1)
    await expect(lea.locator('[data-shared-hidden="2"]')).toBeVisible()
    for (const name of ['Editor PAY', 'Editor HID']) await expect(lea.locator('main')).not.toContainText(name)
  })

  await test.step('12 becomes 14 in the document of the security team: nobody hears of it before it is published', async () => {
    await openDocument(lea, team, rules, 'requirements')
    await caretAtEndOf(lea, 'WHEN a session is 12 hours old')
    await lea.keyboard.press('Home')
    for (let i = 0; i < 'WHEN a session is 1'.length; i++) await lea.keyboard.press('ArrowRight')
    await lea.keyboard.press('Delete')
    await lea.keyboard.type('4')
    await untilStored(team, rules.documents.requirements!, (text) => text.includes('14 hours old'), '14 hours')
    expect(await storedMarkdown(team, pay.documents.requirements!)).toContain('12 hours old')
    await openShown(ana, team, checksPath(team, 'PAY'), ana.locator('main'))
    await expect(entry(ana)).toHaveCount(0)

    await openShown(lea, team, `${list}/${sharedId}`, lea.locator('[data-shared-draft-state="changed"]'))
    await expect(lea.locator('[data-shared-draft-state] del')).toHaveText('12')
    await expect(lea.locator('[data-shared-draft-state] ins')).toHaveText('14')
    await press(lea, '[data-shared-next]')
    const next = dialog(lea, 'shared-next-version')
    await expect(next).toContainText('The 3 places that use it get this change as a suggestion.')
    await next.locator('[data-shared-note-field]').fill('The new guideline asks for 14 hours.')
    await expectNoSeriousViolations(lea, { include: '[data-settings-dialog="shared-next-version"]' })
    await fits(lea, 'the form for the next version')
    await press(lea, '[data-shared-publish]')
    await expect(next).toHaveCount(0)
    await expect(lea.locator('[data-shared-said]')).toHaveText('Version 2 is published. The 3 places that use it are asked about it.')
    await expect(lea.locator('[data-shared-counts="0/3/0/0"]')).toBeVisible()
    await expectNoSeriousViolations(lea, { include: 'main' })
    await fits(lea, 'where it is used')
  })

  await test.step('Ana finds it in the sources to check, and accepts the suggestion', async () => {
    await expect(entry(ana)).toHaveCount(1)
    const mine = entry(ana).first()
    await expect(mine.locator('[data-shared-source="changed"]')).toContainText('Version 2 is there since')
    await expect(mine.locator('[data-shared-source] del')).toHaveText('12')
    await expect(mine).toContainText('The new guideline asks for 14 hours.')
    // the worker has written the suggestion; its text waits, and the document says 12 still
    await expect(mine.locator('[data-shared-action="show"]')).toBeVisible({ timeout: 45_000 })
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the source to check')
    for (const { documents } of [pay, erp, secret]) expect(await storedMarkdown(team, documents.requirements!)).toContain('12 hours old')
    await press(ana, '[data-check-source] [data-shared-action="show"]')
    const suggestion = ana.locator('[data-suggestions-panel] [data-suggestion-id]').filter({ has: ana.locator('[data-suggestion-accept]') })
    await expect(suggestion).toHaveCount(1)
    await expect(suggestion).toContainText('SEC REQ-SEC-003: Session timeout (v2)')
    await suggestion.locator('[data-suggestion-accept]').click()
    await untilStored(team, pay.documents.requirements!, (text) => text.includes('14 hours old') && !text.includes('12 hours old'), 'the new version')
    await ana.locator('[data-side-panel-tab="sources"]').click()
    await expect(ana.locator('[data-source-kind="shared"] [data-shared-source="same"]')).toContainText('version 2')
    await comesBack(lea)
    await expect(lea.locator('[data-shared-counts="1/2/0/0"]')).toBeVisible()
  })

  await test.step('in the other project it is different on purpose, and Lea reads why', async () => {
    await openShown(ana, team, checksPath(team, 'ERP'), entry(ana).first())
    await press(ana, '[data-check-source] [data-shared-action="different"]')
    const different = dialog(ana, 'shared-different')
    await press(ana, '[data-shared-say-different]')
    await expect(different).toContainText(en('specs.shared.different.missing'))
    await expect(different.locator('[data-shared-reason]')).toBeFocused()
    await ana.keyboard.type(REASON)
    await expectNoSeriousViolations(ana, { include: '[data-settings-dialog="shared-different"]' })
    await fits(ana, 'the reason')
    await press(ana, '[data-shared-say-different]')
    await expect(different).toHaveCount(0)
    await expect(entry(ana)).toHaveCount(0)
    await expect(ana.locator('[data-check-said]')).toHaveText(en('specs.shared.done.different'))
    expect(await storedMarkdown(team, erp.documents.requirements!)).toContain('12 hours old')
    await comesBack(lea)
    await expect(lea.locator('[data-shared-use="ERP"] [data-shared-different]')).toContainText(REASON)
    await expect(lea.locator('[data-shared-counts="1/1/1/0"]')).toHaveText('1 taken over, 1 open, 1 different on purpose')
  })

  await test.step('who only reads, and cannot open the security project, has the text and no link', async () => {
    await openDocument(vic, team, pay, 'requirements')
    await expect.poll(() => documentText(vic)).toContain('WHEN a session is 14 hours old')
    await vic.locator('[data-side-panel-tab="sources"]').click()
    await expect(lines(vic)).toContainText('version 2')
    await expect(lines(vic).locator('a')).toHaveCount(0)
    await expect(vic.locator('[data-shared-action]')).toHaveCount(0)
    for (const id of [INSERT, SHARE]) await expectNoDocumentAction(vic, id)
  })

  await test.step('withdrawn: each place decides whether it stays', async () => {
    await press(lea, '[data-shared-withdraw]')
    const withdraw = dialog(lea, 'shared-withdraw')
    await expect(withdraw).toContainText('The 3 places that use it are asked whether to keep it or drop it')
    await expectNoSeriousViolations(lea, { include: '[data-settings-dialog="shared-withdraw"]' })
    await withdraw.getByRole('button', { name: en('specs.shared.withdraw.action'), exact: true }).click()
    await expect(withdraw).toHaveCount(0)
    await expect(lea.locator('[data-shared-said]')).toContainText('The requirement is withdrawn.')
    await openShown(ana, team, checksPath(team, 'PAY'), entry(ana).first())
    await press(ana, '[data-check-source] [data-shared-action="confirm"]')
    await expect(ana.locator('[data-check-said]')).toHaveText(en('specs.shared.done.kept'))
    await expect(entry(ana)).toHaveCount(0)
    await comesBack(lea)
    await expect(lea.locator('[data-shared-counts="0/2/0/1"]')).toHaveText('2 open, 1 keep it')
    await openShown(ana, team, checksPath(team, 'ERP'), entry(ana).first())
    await press(ana, '[data-check-source] [data-shared-action="remove"]')
    await expect(ana.locator('[data-check-said]')).toContainText('Taking the requirement out waits in the document as a suggestion.')
    expect(await storedMarkdown(team, erp.documents.requirements!)).toContain('Session timeout')
    await openDocument(ana, team, pay, 'requirements')
    await runDocumentAction(ana, INSERT)
    await expect(dialog(ana, 'insert-shared-requirement').locator('[data-shared-nothing]')).toHaveText(en('specs.shared.insert.nothing'))
  })

  await test.step('switched off, what is there can be read', async () => {
    await setFlag('specs.shared_requirements', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(lea, team, lea.locator('[data-shared-one="ready"]'))
      await expect(lea.getByText(en('specs.shared.off'))).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await expect(lea.locator('main [data-shared-withdraw], main [data-shared-next]')).toHaveCount(0)
    await openDocument(ana, team, pay, 'requirements')
    await expectNoDocumentAction(ana, INSERT)
    await expect.poll(() => documentText(ana)).toContain('WHEN a session is 14 hours old')
  })
})

test('SGN-6: a reason that somebody is typing stays when somebody else answers first', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: LEA, orgRole: 'editor' }, { email: ANA, orgRole: 'editor' }])
  const rules = await editorSpec(team, { [LEA]: 'admin' }, 'SEC')
  const pay = await editorSpec(team, { [ANA]: 'editor' }, 'PAY')
  const erp = await editorSpec(team, { [ANA]: 'editor' }, 'ERP')
  await seedDocument(team, rules.documents.requirements!, RULES)
  for (const project of [pay, erp]) await seedDocument(team, project.documents.requirements!, OWN)
  const [lea, ana] = [LEA, ANA].map((who) => team.people[who]!.page) as [Page, Page]
  // the answer that comes second is refused
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  const owner = clientOf(team)
  const org = { orgId: team.orgId }
  const publish = () => owner.call('specs.shared.publish', { params: { ...org, projectId: rules.project.id }, body: { documentId: rules.documents.requirements!, requirementId: 'REQ-SEC-003' } })
  await publish()
  const { items } = SharedRequirements.parse(await owner.call('specs.shared.list', { params: { ...org, projectId: rules.project.id } }))
  for (const { documents } of [pay, erp]) await owner.call('specs.shared.insert', { params: { ...org, documentId: documents.requirements! }, body: { sharedId: items[0]!.id, version: 1 } })
  await openDocument(lea, team, rules, 'requirements')
  await caretAtEndOf(lea, 'THE SYSTEM SHALL ask for the password')
  await lea.keyboard.type(' It keeps the draft.')
  await untilStored(team, rules.documents.requirements!, (text) => text.includes('It keeps the draft.'), 'the new words')
  await publish()

  const different = dialog(ana, 'shared-different')
  /** The owner's answer to the place that Ana has open. */
  const first = async (documentId: string, reason: string) => {
    const place = (await owner.call('specs.sources.list', { params: { ...org, documentId } })).items.find((source) => source.shared)!
    await owner.call('specs.shared.answer', { params: { ...org, documentId, sourceId: place.id }, body: { answer: 'different', changedAt: place.shared!.changedAt, reason } })
  }

  await test.step('on the page of the sources to check', async () => {
    await openShown(ana, team, checksPath(team, 'PAY'), entry(ana).first())
    await press(ana, '[data-check-source] [data-shared-action="different"]')
    await ana.keyboard.type(REASON)
    await first(pay.documents.requirements!, 'The till signs out by itself.')
    await expect(entry(ana)).toHaveCount(0)
    await expect(different.locator('[data-shared-reason]')).toHaveValue(REASON)
    await press(ana, '[data-shared-say-different]')
    await expect(different).toContainText(en('specs.shared.errors.saidAlready'))
    await expect(different.locator('[data-shared-reason]')).toHaveValue(REASON)
    await ana.keyboard.press('Escape')
    await expect(different).toHaveCount(0)
  })

  await test.step('in the Sources tab of the document', async () => {
    await openDocument(ana, team, erp, 'requirements')
    await ana.locator('[data-side-panel-tab="sources"]').click()
    await press(ana, '[data-shared-action="different"]')
    await ana.keyboard.type(REASON)
    await first(erp.documents.requirements!, 'The till signs out by itself.')
    const theirs = lines(ana).filter({ hasText: 'The till signs out by itself.' })
    await expect(theirs).toHaveCount(1)
    await expect(different.locator('[data-shared-reason]')).toHaveValue(REASON)
    await press(ana, '[data-shared-say-different]')
    await expect(different).toContainText(en('specs.shared.errors.saidAlready'))
    await ana.keyboard.press('Escape')
    await expect(different).toHaveCount(0)
    await expect(theirs).toHaveCount(1)
  })
})
