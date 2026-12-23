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
 * - axe, and 320 px.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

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
const sideTab = (page: Page, id: string) => page.locator(`[data-side-panel-tab="${id}"]`)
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
  await sideTab(viewer, 'feature-rules').click()
  await expect(viewer.locator('[data-rules="3"]')).toBeVisible()
  await expect(numberButton(viewer)).toHaveCount(0)

  await openShown(editor, team, featureUrl(team), ready(editor))
  await sideTab(editor, 'feature-rules').focus()
  await editor.keyboard.press('Enter')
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

  await sideTab(editor, 'suggestions').click()
  await editor.locator('[data-suggestion-accept]').click()
  const numbered = FEATURE.replace(`- ${CLOSED}`, `- REQ-ACN-001: ${CLOSED}`).replace('- **REQ**', '- REQ-ACN-002: **REQ**').replace('\nA closed account', '\nREQ-ACN-003: A closed account')
  await expect.poll(() => storedMarkdown(team, feature.id), { timeout: 15_000 }).toBe(numbered)
  await sideTab(editor, 'feature-rules').click()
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

  await sideTab(viewer, 'sources').click()
  const shown = viewer.locator('[data-source-kind="code"]')
  await expect(shown).toHaveCount(1, { timeout: 15_000 })
  await expect(shown).toContainText('billed at once')
  await expect(shown.locator('[data-source-code-place]')).toHaveText(`${repositories[0]!.fullName} · closeAccount · lines ${FROM} to ${TO} · commit ${source.code!.commit!.slice(0, 7)}`)
  await expect(shown.locator('[data-source-code-text]')).toContainText('account.closedAt = new Date().toISOString()')
  const link = shown.getByRole('link')
  await expect(link).toHaveAttribute('href', new RegExp(`/${repositories[0]!.fullName}/blob/${source.code!.commit}/${ACCOUNTS}#L${FROM}-L${TO}$`))
  await expect(link).toHaveAttribute('target', '_blank')
  await expectNoSeriousViolations(viewer, { include: '[data-sources-panel]' })
  await viewer.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(viewer)).toBeLessThanOrEqual(0)
  await viewer.setViewportSize({ width: 1280, height: 800 })

  // a reworded rule keeps its id and its code
  await editorContent(editor).getByText('Closing an account').click()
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
  await setFlag('specs.rule_evidence', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, featureUrl(team), ready(editor))
    await sideTab(editor, 'feature-rules').click()
    await expect(editor.locator('[data-rules="4"]')).toBeVisible()
    await expect(numberButton(editor)).toHaveCount(0)
    await sideTab(editor, 'sources').click()
    await expect(editor.locator('[data-source-kind="code"]')).toHaveCount(1)
  } finally {
    await setFlag('specs.rule_evidence', '--remove-deny-org', team.orgSlug)
  }
  await openShown(editor, team, featureUrl(team), ready(editor))
  await sideTab(editor, 'feature-rules').click()
  await numberButton(editor).click()
  await expect(pendingIds(editor)).toHaveText(['REQ-ACN-004: '])
})
