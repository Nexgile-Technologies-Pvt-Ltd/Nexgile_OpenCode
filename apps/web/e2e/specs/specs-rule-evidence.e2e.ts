/**
 * RUL-1 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the account's copy of
 * `billing-demo` on the fake GitHub): the ids of a feature's rules, and the lines of code they rest on.
 *
 * - **Number the rules** by keyboard: one suggestion with an id for each rule without one, on both people's pages; a
 *   second press says that it waits; accepted, the ids are in the text and the button is gone. A Viewer has no button.
 *   With `specs.rule_evidence` off it is gone for everybody.
 * - Lines of code that a rule rests on are in the **Sources** tab: file, lines, repository, routine, commit and the code,
 *   with a link to the host at the commit; wrong lines are refused by the API. Rewording the rule keeps them. Somebody
 *   the document is only shared with sees "A source you cannot open" and none of the code.
 * - Code that a push changed: the mark in the text says that a source is to check, the tab has old and new lines beside
 *   each other with both links and lists only those on a press; an Editor says **Still right** by keyboard and the mark is
 *   as before, on a Viewer's page too, who has no such button. Lines that a push took away. How many of the feature's files
 *   hold evidence. The tab opens within a second.
 * - New lines with another number than the rule (QAL-2): the page says so, **No longer right** makes a difference of them, and until it is
 *   settled nobody can say that they are still right. Once it is decided, Sources to check and Home ask nobody about them any more; **It is
 *   not a difference** takes the lines of now as the evidence, on an open page too.
 * - Exports of ServiceNow, Power Platform and SAP (DBR-9): a rule rests on an object with its id and the day of the export; the
 *   link opens the file without a line, nobody who set it up is named, and the next export takes the evidence along.
 * - axe, and 320 px.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { textOfFile } from '@nexgile/shared/codebase-index/readers'
import { CONDITION, LABELS, MANDATORY, PEOPLE, PURCHASING_SOLUTION, THREE_RULES, TOLERANCES_JSON, updateSet } from '../../../../packages/shared/src/codebase-index/__tests__/made-up-exports.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const GUEST = 'member@acme.test'
const KEY = 'EVID'

const ACCOUNTS = 'src/accounts/accounts.ts'
const FILE = readFileSync(join(import.meta.dirname, '../../../../infra/dev/fixtures/billing-demo', ACCOUNTS), 'utf8').split('\n')
/** The function that decides the first rule. */
const FROM = FILE.findIndex((l) => l.startsWith('export function closeAccount')) + 1
const TO = FROM + 3

const CLOSED = 'Closing an account bills its last month at once.'
const EMPTY = 'A month without usage is not billed.'
const FEATURE = ['# Accounts', '', '## Requirements', '', `- ${CLOSED}`, `- **REQ** ${EMPTY} 💳`, '', '## Behaviour and rules', '', 'A closed account keeps its number.', ''].join('\n')

const featureUrl = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/features/accounts`
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const numberButton = (page: Page) => page.locator('[data-rules-number]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const pendingIds = (page: Page) => editorContent(page).locator('ins').filter({ hasText: 'REQ-ACN-' })

test('RUL-1: Number the rules by keyboard, accepted on another page; the code a rule rests on, with its link; a reader without rights; the switch off; axe; 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: GUEST, orgRole: 'editor' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const project = await createProject(team, { name: 'Billing', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'accounts', title: 'Accounts' } })
  await seedDocument(team, feature.id, FEATURE)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  // a Viewer reads the rules and has no button
  await openShown(viewer, team, featureUrl(team), ready(viewer))
  await openPanel(viewer, 'feature-rules')
  await expect(viewer.locator('[data-rules="3"]')).toBeVisible()
  await expect(numberButton(viewer)).toHaveCount(0)

  await openShown(editor, team, featureUrl(team), ready(editor))
  await openPanel(editor, 'feature-rules', { byKey: true })
  await expect(editor.locator('[data-rules-unnumbered="3"]')).toContainText('3 rules have no id.')
  await expectNoSeriousViolations(editor, { include: '[data-rules-unnumbered]' })
  // two presses at once are one
  await numberButton(editor).focus()
  await editor.keyboard.press('Enter')
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-rules-numbered="3"]')).toHaveText(en('specs.rules.number.done_other', { count: 3 }))
  await expect(numberButton(editor)).toBeFocused()
  await expect(pendingIds(editor)).toHaveCount(3)
  await expect(pendingIds(viewer)).toHaveCount(3)
  // the stored text has none before somebody accepts, and a second press says that they wait
  expect(await storedMarkdown(team, feature.id)).toBe(FEATURE)
  await numberButton(editor).press('Enter')
  await expect(editor.locator('[data-rules-numbered="0"]')).toHaveText(en('specs.rules.number.waiting_other', { count: 3 }))
  expect((await owner.call('specs.suggestions.list', { params: { orgId, documentId: feature.id }, query: { status: 'pending' } })).items).toHaveLength(1)

  await openPanel(editor, 'suggestions')
  await editor.locator('[data-suggestion-accept]').click()
  const numbered = FEATURE.replace(`- ${CLOSED}`, `- REQ-ACN-001: ${CLOSED}`).replace('- **REQ**', '- REQ-ACN-002: **REQ**').replace('\nA closed account', '\nREQ-ACN-003: A closed account')
  await expect.poll(() => storedMarkdown(team, feature.id), { timeout: 15_000 }).toBe(numbered)
  await openPanel(editor, 'feature-rules')
  await expect(editor.locator('[data-rule-ref="REQ-ACN-001"]')).toBeVisible({ timeout: 15_000 })
  await expect(numberButton(editor)).toHaveCount(0)

  // the lines that decide the first rule: right ones are kept, wrong ones are refused
  const add = (lineFrom: number, lineTo: number) =>
    clientOf(team, editor).call(
      'specs.sources.create',
      { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-ACN-001', target: { kind: 'code', path: ACCOUNTS, lineFrom, lineTo, quote: FILE.slice(FROM - 1, TO).join('\n'), routine: 'closeAccount', part: 'billed at once' } } },
      { idempotencyKey: randomUUID() },
    )
  await expect(add(1, 4)).rejects.toMatchObject({ code: 'source_refused' })
  const source = await add(FROM, TO)
  expect(source.code).toMatchObject({ state: 'checked', lineFrom: FROM, lineTo: TO, repository: repositories[0]!.fullName })

  await openPanel(viewer, 'sources')
  const shown = viewer.locator('[data-source-kind="code"]')
  await expect(shown).toHaveCount(1, { timeout: 15_000 })
  await expect(shown).toContainText('billed at once')
  await expect(shown.locator('[data-source-code-place]')).toHaveText(`${repositories[0]!.fullName} · closeAccount · lines ${FROM} to ${TO} · commit ${source.code!.commit!.slice(0, 7)}`)
  await expect(shown.locator('[data-source-code-text]')).toContainText('account.closedAt = new Date().toISOString()')
  const link = shown.getByRole('link', { name: 'Open on GitHub' })
  await expect(link).toHaveAttribute('href', new RegExp(`/${repositories[0]!.fullName}/blob/${source.code!.commit}/${ACCOUNTS}#L${FROM}-L${TO}$`))
  await expect(link).toHaveAttribute('target', '_blank')
  await expectNoSeriousViolations(viewer, { include: '[data-sources-panel]' })
  await viewer.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(viewer)).toBeLessThanOrEqual(0)
  await viewer.setViewportSize({ width: 1280, height: 800 })

  // a reworded rule keeps its id and its code
  // on its first words: the middle of the line can be one of the marks behind them, by the letters of the browser
  await editorContent(editor).getByText('Closing an account').click({ position: { x: 8, y: 8 } })
  await editor.keyboard.press('End')
  await editor.keyboard.type(' Always.')
  await expect.poll(() => storedMarkdown(team, feature.id), { timeout: 15_000 }).toContain(`- REQ-ACN-001: ${CLOSED} Always.`)
  const kept = (await owner.call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })).items
  expect(kept.map((s) => [s.anchor, s.anchorText, s.anchorGone])).toEqual([['REQ-ACN-001', `${CLOSED} Always.`, false]])

  // somebody the document is only shared with: that there is a source, and nothing of the code
  await owner.call('specs.shares.put', { params: { orgId, documentId: feature.id, userId: team.people[GUEST]!.userId }, body: { role: 'commenter' } })
  const guest = await clientOf(team, team.people[GUEST]!.page).call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })
  expect(guest.items).toHaveLength(1)
  expect(guest.items[0]).toMatchObject({ kind: 'code', readable: false, code: null, name: null, url: null })

  // a new rule beside numbered ones can be numbered too; with the switch off nobody is asked, and what is there stays
  await editor.keyboard.press('Enter')
  await editor.keyboard.type('Nobody opens it again.')
  await expect(editor.locator('[data-rules-unnumbered="1"]')).toBeVisible({ timeout: 20_000 })
  // a page that is open in this moment may still ask how many files hold evidence, and is refused
  for (const { consoleGuard } of Object.values(team.people)) consoleGuard.allow(/\/documents\/[0-9a-f-]+\/code-files$/)
  await setFlag('specs.rule_evidence', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, featureUrl(team), ready(editor))
    await openPanel(editor, 'feature-rules')
    await expect(editor.locator('[data-rules="4"]')).toBeVisible()
    await expect(numberButton(editor)).toHaveCount(0)
    await openPanel(editor, 'sources')
    await expect(editor.locator('[data-source-kind="code"]')).toHaveCount(1)
  } finally {
    await setFlag('specs.rule_evidence', '--remove-deny-org', team.orgSlug)
  }
  await openShown(editor, team, featureUrl(team), ready(editor))
  await openPanel(editor, 'feature-rules')
  await numberButton(editor).click()
  await expect(pendingIds(editor)).toHaveText(['REQ-ACN-004: '])
})

const REFUND = 'src/refunds/refund.ts'
const refund = (limit: number, first = '') =>
  `${first}export function refund(amountInEuros: number): string {\n  const limitInEuros = ${limit}\n  if (amountInEuros > limitInEuros) return 'a second person has to approve'\n  return 'paid'\n}\n\nexport const freeDays = 14\n`
const RULES = ['# Refunds', '', '## Overview', '', 'The code is in #[[folder:src/refunds]].', '', '## Requirements', '', '- REQ-REF-001: Refunds over 500 euros need a second person.', '- REQ-REF-002: Late fees start after 14 days.', '- REQ-REF-003: A gift is paid to the giver.', ''].join('\n')
const refundsUrl = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, 'REFU')}/features/refunds`
const mark = (page: Page, rule: string) => editorContent(page).locator(`[data-source-mark="${rule}"]`)

test('RUL-1.2: a push that changes the code of a rule: the mark, old and new lines, only those to check, Still right by keyboard on two pages, lines that are gone, the files with evidence, the switch off, 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  const project = await createProject(team, { name: 'Refunds', key: 'REFU', visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  const first = await fakeGithub.pushCommit(repo.fullName, { [REFUND]: refund(500), 'src/refunds/gift.ts': "export const giftGoesTo = 'the giver'\n" }, 'Refunds')
  await seedDocument(team, feature.id, RULES)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const add = (anchor: string, lineFrom: number, lineTo: number, part: string) =>
    clientOf(team, editor).call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor, target: { kind: 'code', path: REFUND, lineFrom, lineTo, part } } }, { idempotencyKey: randomUUID() })
  const limit = await add('REQ-REF-001', 2, 3, 'the limit')
  const days = await add('REQ-REF-002', 7, 7, 'the free days')
  const sources = async () => new Map((await owner.call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })).items.map((s) => [s.id, s]))
  const push = async (files: Record<string, string>, message: string, options: { replace?: boolean } = {}) => {
    const commit = await fakeGithub.pushCommit(repo.fullName, files, message, options)
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
    return commit
  }

  await openShown(editor, team, refundsUrl(team), ready(editor))
  await expect(mark(editor, 'REQ-REF-001')).toHaveAccessibleName('1 source: Requirement REQ-REF-001')
  // the links of a text are read when somebody wrote it (a seeded one was written by nobody)
  await editorContent(editor).getByText('A gift is paid').click({ position: { x: 8, y: 8 } })
  await editor.keyboard.press('End')
  await editor.keyboard.type(' Always.')
  const text = RULES.replace('to the giver.', 'to the giver. Always.')
  await expect.poll(() => storedMarkdown(team, feature.id), { timeout: 15_000 }).toBe(text)
  await expect.poll(async () => (await owner.call('specs.designDocs.links', { params: { orgId, documentId: feature.id } })).items.length, { timeout: 20_000 }).toBe(1)
  await openPanel(editor, 'sources')
  await expect(editor.locator('[data-source-kind="code"]')).toHaveCount(2)
  await expect(editor.locator('[data-sources-to-check]')).toHaveCount(0)
  // the feature links a folder with two files, and its rules rest on one of them
  await expect(editor.locator('[data-evidence-files]')).toContainText('1 of 2 linked files hold code that a rule rests on.', { timeout: 20_000 })

  // the limit is another one, two lines further down; the free days only moved
  const second = await push({ [REFUND]: refund(300, '// Refunds\n\n') }, 'Another limit')
  await expect.poll(async () => (await sources()).get(limit.id)?.code?.state, { timeout: 60_000 }).toBe('changed')
  expect((await sources()).get(days.id)?.code).toMatchObject({ state: 'checked', lineFrom: 9, lineTo: 9, commit: second })

  await openShown(editor, team, refundsUrl(team), ready(editor))
  await openShown(viewer, team, refundsUrl(team), ready(viewer))
  for (const page of [editor, viewer]) {
    await expect(mark(page, 'REQ-REF-001')).toHaveAccessibleName('1 source: Requirement REQ-REF-001. 1 to check')
    await expect(mark(page, 'REQ-REF-002')).toHaveAccessibleName('1 source: Requirement REQ-REF-002')
  }
  // the mark opens the tab at its place, within a second (the best of three: the machine has other work)
  const took: number[] = []
  for (let i = 0; i < 3; i++) {
    await openPanel(editor, 'comments')
    await expect(editor.locator('[data-sources-panel]')).toBeHidden()
    const t0 = Date.now()
    await mark(editor, 'REQ-REF-001').focus()
    await editor.keyboard.press('Enter')
    await expect(editor.locator('[data-source-code="now"]')).toBeVisible()
    took.push(Date.now() - t0)
  }
  expect(Math.min(...took)).toBeLessThan(1_000)
  await expect(editor.locator('[data-source-group="REQ-REF-001"]')).toBeFocused()

  const changed = editor.locator(`[data-source="${limit.id}"]`)
  await expect(changed.locator('[data-source-code="named"] [data-source-code-place]')).toHaveText(`As it was named · ${repo.fullName} · lines 2 to 3 · commit ${first.slice(0, 7)}`)
  await expect(changed.locator('[data-source-code="now"] [data-source-code-place]')).toHaveText(`As it is now · lines 4 to 5 · commit ${second.slice(0, 7)}`)
  await expect(changed.locator('[data-source-code="named"] [data-source-code-differs]')).toHaveText(['−   const limitInEuros = 500'])
  await expect(changed.locator('[data-source-code="now"] [data-source-code-differs]')).toHaveText(['+   const limitInEuros = 300'])
  await expect(changed.locator('[data-source-open="named"]')).toHaveAttribute('href', new RegExp(`/blob/${first}/${REFUND}#L2-L3$`))
  await expect(changed.locator('[data-source-open="now"]')).toHaveAttribute('href', new RegExp(`/blob/${second}/${REFUND}#L4-L5$`))
  await expect(editor.locator('[data-sources-to-check="1"]')).toContainText('1 source to check: what it says changed or ends, or it was withdrawn.')
  const only = editor.locator('[data-sources-only-to-check]')
  await only.focus()
  await editor.keyboard.press('Space')
  await expect(only).toHaveAttribute('aria-pressed', 'true')
  await expect(editor.locator('[data-source]')).toHaveCount(1)
  await expectNoSeriousViolations(editor, { include: '[data-sources-panel]' })
  // the mark of a place without anything to check lists every source again
  await mark(editor, 'REQ-REF-002').click()
  await expect(editor.locator('[data-source-group="REQ-REF-002"]')).toBeFocused()
  await expect(only).toHaveAttribute('aria-pressed', 'false')

  // at 320 px the two stand one above the other, and nothing is cut off
  await editor.setViewportSize({ width: 320, height: 700 })
  await openPanel(editor, 'sources') // a phone has it over the text, on a press
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  const [above, below] = [await changed.locator('[data-source-code="named"]').boundingBox(), await changed.locator('[data-source-code="now"]').boundingBox()]
  expect(below!.y).toBeGreaterThanOrEqual(above!.y + above!.height)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // a Viewer sees what changed and has nothing to say; the Editor's word reaches their page
  await openPanel(viewer, 'sources')
  await expect(viewer.locator('[data-source-code="now"]')).toBeVisible()
  await expect(viewer.locator('[data-source-still-right]')).toHaveCount(0)
  await changed.locator('[data-source-still-right]').focus()
  await editor.keyboard.press('Enter')
  await expect(changed.locator('[data-source-code="now"]')).toHaveCount(0)
  await expect(editor.locator('[data-sources-notice]')).toHaveText(en('specs.sources.code.confirmed'))
  await expect(editor.locator('[data-source-group="REQ-REF-001"]')).toBeFocused()
  await expect(changed.locator('[data-source-code-text]')).toContainText('const limitInEuros = 300')
  await expect(editor.locator('[data-sources-to-check]')).toHaveCount(0)
  for (const page of [editor, viewer]) await expect(mark(page, 'REQ-REF-001')).toHaveAccessibleName('1 source: Requirement REQ-REF-001', { timeout: 15_000 })
  expect(await storedMarkdown(team, feature.id)).toBe(text)

  // the file is taken away: its lines are kept, and there is nothing to take over
  await push({ 'README.md': '# Nothing is left\n' }, 'No refunds', { replace: true })
  await expect.poll(async () => (await sources()).get(limit.id)?.code?.state, { timeout: 60_000 }).toBe('gone')
  await openShown(editor, team, refundsUrl(team), ready(editor))
  await openPanel(editor, 'sources')
  await expect(editor.locator('[data-sources-to-check="2"]')).toBeVisible()
  await expect(changed.locator('[data-source-code-state="gone"]')).toContainText('These lines were taken away (')
  await expect(changed.locator('[data-source-code-text]')).toContainText('const limitInEuros = 300')
  await expect(editor.locator('[data-source-still-right]')).toHaveCount(0)

  // the lines are back with another limit; with the switch off what is known stays, and nobody is asked
  await push({ [REFUND]: refund(300).replace('14', '30') }, 'Refunds again')
  await expect.poll(async () => (await sources()).get(limit.id)?.code?.state, { timeout: 60_000 }).toBe('checked')
  // a page that is open in this moment may still ask how many files hold evidence, and is refused
  for (const { consoleGuard } of Object.values(team.people)) consoleGuard.allow(/\/documents\/[0-9a-f-]+\/code-files$/)
  await setFlag('specs.rule_evidence', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, refundsUrl(team), ready(editor))
    await openPanel(editor, 'sources')
    await expect(editor.locator('[data-source-kind="code"]')).toHaveCount(2)
    await expect(editor.locator('[data-evidence-files], [data-source-still-right]')).toHaveCount(0)
  } finally {
    await setFlag('specs.rule_evidence', '--remove-deny-org', team.orgSlug)
  }
})

test('QAL-2: new lines with another number than the rule: the page says so, "No longer right" makes a difference of them, and until it is settled nobody can say that they are still right', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  const project = await createProject(team, { name: 'Refunds', key: 'REFU', visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  await fakeGithub.pushCommit(repo.fullName, { [REFUND]: refund(500) }, 'Refunds')
  await seedDocument(team, feature.id, RULES)
  const editor = team.people[EDITOR]!.page
  const limit = await clientOf(team, editor).call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-REF-001', target: { kind: 'code', path: REFUND, lineFrom: 2, lineTo: 3, part: 'the limit' } } }, { idempotencyKey: randomUUID() })
  const source = async () => (await owner.call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })).items.find((s) => s.id === limit.id)
  const push = async (files: Record<string, string>, message: string) => {
    await fakeGithub.pushCommit(repo.fullName, files, message)
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
  }
  await push({ [REFUND]: refund(300) }, 'Another limit')
  await expect.poll(async () => (await source())?.code?.state, { timeout: 60_000 }).toBe('changed')

  // on the document: what the numbers say, and the button that does no harm comes first
  await openShown(editor, team, refundsUrl(team), ready(editor))
  await openPanel(editor, 'sources')
  const changed = editor.locator(`[data-source="${limit.id}"]`)
  await expect(changed.locator('[data-source-contrary]')).toHaveText('This text says 500, as the old lines did. The new lines have 300.')
  await expect(changed.getByRole('button', { name: /right:/ })).toHaveText(['No longer right', 'Still right'])
  await expectNoSeriousViolations(editor, { include: '[data-sources-panel]' })

  // the same on "Sources to check", where "Still right" asks once more
  const project_ = specsPaths.project(team.orgSlug, 'REFU')
  await openShown(editor, team, `${project_}/sources-to-check`, editor.locator('[data-check-list="1"]'))
  await expect(editor.locator('[data-check-action]').first()).toHaveText('No longer right')
  await editor.locator('[data-check-action="confirm"]').click()
  await expect(editor.getByRole('dialog').locator('[data-source-contrary="500/300"]')).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(editor.getByRole('dialog')).toHaveCount(0)
  await editor.locator('[data-check-action="wrong"]').focus()
  await editor.keyboard.press('Enter')
  await editor.waitForURL(/\/differences\/1$/)
  await expect(editor.getByText('REQ-REF-001 says 500, and refund.ts has 300 since its lines were changed: which of the two is right?').first()).toBeVisible()
  await expectNoSeriousViolations(editor)

  // the code is wrong: from now on these lines cannot become the proof of the rule
  await clientOf(team, editor).call('specs.differences.decide', { params: { orgId, projectId: project.id, number: 1 }, body: { answer: 'code_wrong', reason: 'The board decided 500.' } })
  // and nobody is asked about them again: not here, and not on Home; the list says why, with the way to the answer
  const decided = editor.locator('[data-check-decided="1"]')
  await openShown(editor, team, `${project_}/sources-to-check`, decided)
  await expect(decided).toContainText('Nothing to check. Of 1 source that changed it is decided which side is wrong, and the change is still to come.')
  await expect(editor.locator('[data-check-action]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)
  await openShown(editor, team, project_, editor.locator('section[data-waits]:not([data-waits=""])'))
  await expect(editor.locator('[data-wait]').filter({ hasText: en('specs.project.waits.sourcesChanged_one', { count: 1 }) })).toHaveCount(0)
  await openShown(editor, team, `${project_}/sources-to-check`, decided)
  await decided.getByRole('link', { name: 'See what was decided' }).focus()
  await editor.keyboard.press('Enter')
  await editor.waitForURL(/\/differences\?show=decided$/)
  await expect(editor.getByRole('link', { name: /REQ-REF-001/ }).first()).toBeVisible()
  await openShown(editor, team, refundsUrl(team), ready(editor))
  await openPanel(editor, 'sources')
  await expect(changed.locator('[data-source-difference="1/code_wrong"]')).toBeVisible()
  await expect(changed.locator('[data-source-still-right], [data-source-no-longer]')).toHaveCount(0)
  // the rule names the work item that changes the code, in the text and in the tab, and nobody is asked again whether it looks wrong
  const item = (await owner.call('specs.differences.get', { params: { orgId, projectId: project.id, number: 1 } })).item!.key
  const mark = editor.locator('[data-spec-editor-content] [data-rule-decided="code"]')
  await expect(mark).toHaveText(`Code is wrong: ${item}`)
  await mark.click()
  const wrong = editor.locator('[data-rules] [data-rule-code-wrong="1"]')
  await expect(wrong).toContainText('This text says already what is right.')
  await expect(wrong.getByRole('link', { name: item })).toHaveAttribute('href', `${project_}/items/${item}`)
  await expect(editor.locator('[data-rules] [data-rule-ref="REQ-REF-001"] [data-rule-ask]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-rules]' })
  await editor.setViewportSize({ width: 320, height: 700 })
  await openPanel(editor, 'sources')
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })
  await openPanel(editor, 'sources')
  await changed.getByRole('link', { name: 'Open difference 1' }).click()
  await editor.waitForURL(/\/differences\/1$/)

  // somebody repairs the code: the difference is settled, and the rule rests on its lines again without a word from anybody
  await push({ [REFUND]: refund(500, '// The limit of the board\n') }, 'The limit is 500 again')
  await expect.poll(async () => { const s = await source(); return [s?.code?.state, s?.difference ?? null] }, { timeout: 60_000 }).toEqual(['checked', null])
  await openShown(editor, team, refundsUrl(team), ready(editor))
  await openPanel(editor, 'sources')
  await expect(changed.locator('[data-source-code-text]')).toContainText('const limitInEuros = 500')
  await expect(changed.locator('[data-source-difference]')).toHaveCount(0)
  await expect(mark).toHaveCount(0)

  // another push: the question of before is open again. "It is not a difference" is "Still right" for these lines: a page that is open says so by itself
  await push({ [REFUND]: refund(400, '// The limit of the board\n') }, 'The limit of the trial')
  await expect.poll(async () => { const s = await source(); return [s?.code?.state, s?.difference?.state] }, { timeout: 60_000 }).toEqual(['changed', 'open'])
  await openShown(editor, team, `${project_}/sources-to-check`, editor.locator('[data-check-list="1"]'))
  await expect(editor.locator('[data-source-difference="1/open"]')).toBeVisible()
  await openShown(editor, team, refundsUrl(team), ready(editor))
  await openPanel(editor, 'sources')
  await expect(changed.locator('[data-source-difference="1/open"]')).toBeVisible()
  await owner.call('specs.differences.decide', { params: { orgId, projectId: project.id, number: 1 }, body: { answer: 'not_a_difference', reason: 'The trial has a limit of its own.' } })
  await expect(changed.locator('[data-source-difference]')).toHaveCount(0)
  await expect(changed.locator('[data-source-code-text]')).toContainText('const limitInEuros = 400')
  expect(await source()).toMatchObject({ code: { state: 'checked' } })
  await openShown(editor, team, `${project_}/sources-to-check`, editor.locator('[data-check-empty]'))
  await expect(editor.locator('[data-check-decided]')).toHaveCount(0)
})

const BUYING = ['# Buying', '', '## Requirements', '', '- REQ-BUY-001: A request above 10,000 needs a cost center.', '- REQ-BUY-002: A large request in the app needs a supplier.', '- REQ-BUY-003: An invoice may be 50 euros or 5 percent above its order.', ''].join('\n')

test('DBR-9: rules that rest on exports of ServiceNow, Power Platform and SAP: the object, its id and the day instead of lines, a link to the file alone, nobody named; the next export under another name takes them along, 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const repo = (await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Buying', key: 'BUY', visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'buying', title: 'Buying' } })
  await seedDocument(team, feature.id, BUYING)
  const [set, zip, sap] = ['now/sys_remote_update_set_4_2.xml', 'crm/Purchasing_1_2_0_5.zip', 'sap/data/t169g.tabu.json'] as const
  const files = { [set]: THREE_RULES, [zip]: PURCHASING_SOLUTION(), [sap]: TOLERANCES_JSON }
  const push = async (changed: Record<string, string | Uint8Array | null>, message: string) => {
    const commit = await fakeGithub.pushCommit(repo.fullName, changed, message)
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
    return commit
  }
  const first = await push(files, 'Exports of November')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  /** Names the object that `said` is of, from its head to `said`, as an agent that read the export in words does. */
  const add = async (anchor: string, path: keyof typeof files, head: string, said: string) => {
    const file = files[path]!
    const words = textOfFile(path, typeof file === 'string' ? new TextEncoder().encode(file) : file, (bytes) => new TextDecoder().decode(bytes))!.split('\n')
    const from = words.findIndex((line) => line.startsWith(head)) + 1
    const to = words.findIndex((line, i) => i >= from && line.startsWith(said)) + 1
    expect([from, to].every((n) => n > 0)).toBe(true)
    return clientOf(team, editor).call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor, target: { kind: 'code', path, lineFrom: from, lineTo: to, quote: words.slice(from - 1, to).join('\n') } } }, { idempotencyKey: randomUUID() })
  }
  const condition = await add('REQ-BUY-001', set, '## Business rule', 'Then: the change is not saved')
  await add('REQ-BUY-002', zip, '## Business rule', 'Then: Supplier')
  await add('REQ-BUY-003', sap, '## Tolerance "PP', 'Then: ')
  // a line of the file itself, as whoever opens the XML would name it
  await expect(clientOf(team, editor).call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-BUY-001', target: { kind: 'code', path: set, lineFrom: 5, lineTo: 5, quote: '<abort_action>true</abort_action>' } } }, { idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: 'source_refused' })

  const url = `${specsPaths.project(team.orgSlug, 'BUY')}/features/buying`
  await openShown(viewer, team, url, ready(viewer))
  await openPanel(viewer, 'sources')
  const cards = viewer.locator('[data-source-kind="code"]')
  await expect(cards).toHaveCount(3, { timeout: 15_000 })
  const places = cards.locator('[data-source-code-place]')
  await expect(places).toHaveText([
    new RegExp(`^${repo.fullName} · Business rule "Stop large requests without a cost center" \\(sys_script [0-9a-f]{32}, export of 2026-11-03\\) · commit ${first.slice(0, 7)}$`),
    new RegExp(`^${repo.fullName} · Business rule "Ask for a reason" \\(workflow [0-9a-f-]{36}, export of 2026-11-03\\) · commit ${first.slice(0, 7)}$`),
    `${repo.fullName} · Tolerance "PP: price" (T169G 1000/PP) · commit ${first.slice(0, 7)}`,
  ])
  await expect(cards.nth(0).locator('[data-source-code-text]')).toContainText('Amount (u_amount) > 10000 and Cost center (u_cost_center) is empty')
  for (const [i, path] of [set, zip, sap].entries()) await expect(cards.nth(i).locator('[data-source-open]')).toHaveAttribute('href', new RegExp(`/${repo.fullName}/blob/${first}/${path}$`))
  // no code uses an object of a platform, and nobody who set it up is named
  await expect(viewer.locator('[data-code-uses]')).toHaveCount(0)
  const page = await viewer.locator('[data-sources-panel]').innerHTML()
  for (const person of PEOPLE) expect(page.toLowerCase()).not.toContain(person.toLowerCase())
  await expectNoSeriousViolations(viewer, { include: '[data-sources-panel]' })
  await viewer.setViewportSize({ width: 320, height: 700 })
  await openPanel(viewer, 'sources')
  await expect.poll(() => sideways(viewer)).toBeLessThanOrEqual(0)
  await test.info().attach('evidence-exports-320.png', { body: await cards.nth(0).screenshot(), contentType: 'image/png' })
  await viewer.setViewportSize({ width: 1280, height: 800 })

  // exported again: a new file name, a day later, and nothing else about these rules
  const state = async () => {
    const source = (await owner.call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })).items.find((s) => s.id === condition.id)!
    return [source.code!.state, source.code!.path, source.code!.routine?.slice(-11)]
  }
  const next = 'now/sys_remote_update_set_4_3.xml'
  await push({ [set]: null, [next]: updateSet('Purchasing 4.3', [MANDATORY, CONDITION, ...LABELS], '2026-12-01 08:00:00') }, 'Export of December')
  await expect.poll(state, { timeout: 60_000 }).toEqual(['checked', next, '2026-12-01)'])
  // the limit was raised on the platform: the rule is marked, with what it says now beside it
  await push({ [next]: updateSet('Purchasing 4.3', [MANDATORY, CONDITION.replace('u_amount&gt;10000', 'u_amount&gt;25000'), ...LABELS], '2027-01-15 08:00:00') }, 'Export of January')
  await expect.poll(async () => (await state())[0], { timeout: 60_000 }).toBe('changed')
  await openShown(editor, team, url, ready(editor))
  await openPanel(editor, 'sources')
  const changed = editor.locator(`[data-source="${condition.id}"]`)
  await expect(changed.locator('[data-source-code="now"] [data-source-code-place]')).toHaveText(/^As it is now · commit [0-9a-f]{7}$/)
  await expect(changed.locator('[data-source-code="now"] [data-source-code-differs]')).toContainText(['Amount (u_amount) > 25000'])
  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })
  await changed.locator('[data-source-still-right]').focus()
  await editor.keyboard.press('Enter')
  await expect(changed.locator('[data-source-code="now"]')).toHaveCount(0)
  await expect(changed.locator('[data-source-code-text]')).toContainText('Amount (u_amount) > 25000')
  // the day of the old export is not said of the new words
  await expect(changed.locator('[data-source-code-place]')).toHaveText(/\(sys_script [0-9a-f]{32}\) · commit /)
})
