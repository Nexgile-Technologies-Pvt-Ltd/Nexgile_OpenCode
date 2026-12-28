/**
 * RUL-7 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the account's copy of
 * `billing-demo` on the fake GitHub): what changed in the code since the rules of the features were read.
 *
 * - From **Features** by keyboard. A look over code without changes costs nothing and says so. After a push one feature may
 *   do something else, one only moved and one has lost its code: what is to do is open, the rest closed. The price of
 *   reading stands beside that of reading everything. A Viewer sees all of it live and has no button.
 * - Without an AI connection the start is refused in words. A person says that rules are right as they are, after a
 *   question, by keyboard; the next look compares from there. The switch off; axe; 320 px.
 * - What the agent found, with the suggestion of each rule and who is asked: from an answer written by the test, because
 *   the agent runs in the platform's own tests (`rechecks.integration.ts`).
 * - A confirmed rule whose code changed, in the queue of who confirmed it: both wordings, answered with the same keys.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { FeatureRecheckItem, LatestFeatureRecheck, MyRuleChecks } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const EXPERT = 'member@acme.test'
const KEY = 'CHG'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.whatChanged.${key}`, values)

const refund = (limit: number) => `export function refund(euros: number): string {\n  const limitInEuros = ${limit}\n  if (euros > limitInEuros) return 'a second person has to approve'\n  return 'paid'\n}\n`
const FEES = "export function lateFee(days: number): number {\n  const freeDays = 14\n  return days > freeDays ? (days - freeDays) * 2 : 0\n}\n"
const GIFTS = "export function giftGoesTo(order: { giver: string }): string {\n  return order.giver\n}\n"

const pathOf = (team: SpecsTeam, path: string) => `${specsPaths.project(team.orgSlug, KEY)}${path}`
const button = (page: Page, name: 'look' | 'start' | 'stop' | 'settle') => page.locator(`[data-recheck-${name}]`)
const run = (page: Page, state: string) => page.locator(`[data-recheck-run="${state}"]`)
const row = (page: Page, name: string) => page.locator(`[data-recheck-feature="${name}"]`)
const group = (page: Page, name: string) => page.locator(`[data-recheck-group="${name}"]`)
/** The rule has been on the screen for the moment (`SETTLE_MS`) in which a press does nothing. */
const settled = (page: Page) => steady(() => page.locator('[data-rule-check-text]').textContent(), 320, { what: 'the rule on the screen' })
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function feature(team: SpecsTeam, projectId: string, name: string, title: string, rule: string): Promise<string> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name, title } })
  await seedDocument(team, doc.id, [`# ${title}`, '', '## Requirements', '', `- REQ-${name.slice(0, 3).toUpperCase()}-001: ${rule}`, ''].join('\n'))
  return doc.id
}

test('RUL-7: a look without changes, after a push, a refused start, rules that are right as they are, a reader without rights, the switch off, axe, 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  const project = await createProject(team, { name: 'Changes', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  await fakeGithub.pushCommit(repo.fullName, { 'src/refunds/refund.ts': refund(500), 'src/fees/fee.ts': FEES, 'src/gifts/gift.ts': GIFTS }, 'Shop')
  const refunds = await feature(team, project.id, 'refunds', 'Refunds', 'Refunds over 500 euros need a second person.')
  const fees = await feature(team, project.id, 'fees', 'Late fees', 'Late fees start after 14 days.')
  const gifts = await feature(team, project.id, 'gifts', 'Gifts', 'A gift is paid back to the giver.')
  await feature(team, project.id, 'terms', 'Terms', 'Nobody has linked any code.')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  for (const [documentId, anchor, path, line] of [[refunds, 'REQ-REF-001', 'src/refunds/refund.ts', 2], [fees, 'REQ-FEE-001', 'src/fees/fee.ts', 2], [gifts, 'REQ-GIF-001', 'src/gifts/gift.ts', 2]] as const) {
    await clientOf(team, editor).call('specs.sources.create', { params: { orgId, documentId }, body: { anchor, target: { kind: 'code', path, lineFrom: line, lineTo: line } } }, { idempotencyKey: randomUUID() })
  }

  // from the features, by keyboard; a Viewer reads the same page and has nothing to press
  await openShown(editor, team, pathOf(team, '/features'), editor.locator('[data-what-changed-link]'))
  await editor.locator('[data-what-changed-link]').focus()
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-recheck-none]')).toContainText(w('noneHow'))
  await openShown(viewer, team, pathOf(team, '/what-changed'), viewer.locator('[data-recheck-none]'))
  await expect(viewer.locator('[data-recheck-none]')).toContainText(w('noneReader'))
  await expect(button(viewer, 'look')).toHaveCount(0)

  // nothing changed: it says so, and that it cost nothing
  await button(editor, 'look').focus()
  await editor.keyboard.press('Enter')
  await expect(run(editor, 'done')).toBeVisible({ timeout: 40_000 })
  await expect(run(editor, 'done')).toContainText(w('run.nothing'))
  await expect(group(editor, 'same').locator('summary')).toContainText('(3)')
  await expect(group(editor, 'none').locator('summary')).toContainText('(1)')
  await expect(button(editor, 'start')).toHaveCount(0)
  await expect(run(viewer, 'done')).toBeVisible({ timeout: 20_000 })

  // a limit changes, a file goes to another folder and is formatted anew, and one is gone
  await fakeGithub.pushCommit(
    repo.fullName,
    { 'src/refunds/refund.ts': refund(300), 'src/billing/late-fee.ts': `// what a late return costs\n${FEES.replaceAll('  ', '    ')}`, 'src/fees/fee.ts': null, 'src/gifts/gift.ts': null },
    'A refactoring',
  )
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
  await button(editor, 'look').click()
  await expect(run(editor, 'ready')).toBeVisible({ timeout: 40_000 })
  await expect(editor.locator('[data-recheck-estimate="1"]')).toHaveText(w('start.title_one', { number: 1 }))
  await expect(editor.locator('[data-recheck-cost]')).toContainText('$')
  await expect(group(editor, 'changed').locator('[data-recheck-feature]')).toHaveCount(1)
  await expect(row(editor, 'refunds')).toContainText(w('files.changed_one', { number: 1 }))
  await expect(row(editor, 'refunds')).toContainText(w('lost_one', { number: 1 }))
  await expect(row(editor, 'gifts')).toHaveAttribute('data-recheck-verdict', 'gone')
  await expect(group(editor, 'gone')).toContainText(w('group.goneHelp'))
  await expect(row(editor, 'fees')).toBeHidden()
  await group(editor, 'moved').locator('summary').focus()
  await editor.keyboard.press('Enter')
  await expect(row(editor, 'fees')).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-recheck]' })
  await expect(run(viewer, 'ready')).toBeVisible({ timeout: 20_000 })
  await expect(row(viewer, 'refunds')).toBeVisible()
  for (const name of ['look', 'start', 'settle'] as const) await expect(button(viewer, name)).toHaveCount(0)

  // the agent has nothing to work with in this organisation: the page says what to do, and nothing started
  team.people[EDITOR]!.consoleGuard.allow(/409/)
  await button(editor, 'start').click()
  await expect(editor.getByText(en('specs.agent.errors.agentNotReady'))).toBeVisible()
  await expect(run(editor, 'ready')).toBeVisible()

  // the rules are right as they are: a question first, and Escape leaves it
  await row(editor, 'refunds').locator('[data-recheck-settle]').focus()
  await editor.keyboard.press('Enter')
  const dialog = editor.getByRole('dialog')
  await expect(dialog).toContainText(w('settle.title', { title: 'Refunds' }))
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await editor.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(row(editor, 'refunds')).toHaveAttribute('data-recheck-settled', 'false')
  await row(editor, 'refunds').locator('[data-recheck-settle]').click()
  await dialog.getByRole('button', { name: w('settle.confirm') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(editor.locator('[data-recheck-said]')).toHaveText(w('settle.done', { title: 'Refunds' }))
  await expect(run(editor, 'done')).toBeVisible()
  await expect(row(editor, 'refunds')).toHaveAttribute('data-recheck-settled', 'true')

  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // from here on that change is known; the code that is gone is still listed, and its document is there
  await button(editor, 'look').click()
  await expect(group(editor, 'same').locator('summary')).toContainText('(2)', { timeout: 40_000 })
  await expect(row(editor, 'gifts')).toBeVisible()
  expect(await storedMarkdown(team, gifts)).toContain('A gift is paid back to the giver.')

  // the switch off: what was found can be read, and nothing else is offered
  await setFlag('specs.feature_rechecks', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, pathOf(team, '/what-changed'), editor.locator('[data-recheck-off]'))
    await expect(row(editor, 'gifts')).toBeVisible()
    for (const name of ['look', 'start', 'settle'] as const) await expect(button(editor, name)).toHaveCount(0)
    await openShown(editor, team, pathOf(team, '/features'), editor.locator('[data-features-list]'))
    await expect(editor.locator('[data-what-changed-link]')).toHaveCount(0)
  } finally {
    await setFlag('specs.feature_rechecks', '--remove-deny-org', team.orgSlug)
  }
})

test('RUL-7: what the agent found, with its suggestions; a confirmed rule and the agent\'s words for it in the queue of who confirmed it, by keyboard; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }])
  const { orgId } = team
  const project = await createProject(team, { name: 'Changes', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, EXPERT, 'commenter')
  const OLD = 'Refunds over 500 euros need a second person.'
  const NEW = 'Refunds over 300 euros need a second person.'
  const documentId = await feature(team, project.id, 'refunds', 'Refunds', OLD)
  const { page: expert, userId: expertId } = team.people[EXPERT]!
  const editor = team.people[EDITOR]!.page
  // the document opens at it, so it is a real one, and on other words than the expert's: two suggestions never change the same ones
  const { id: suggested } = await clientOf(team).call('specs.suggestions.create', { params: { orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: 'second person' } }, text: 'second colleague' } })

  const item: FeatureRecheckItem = {
    feature: { id: documentId, name: 'refunds', title: 'Refunds' },
    verdict: 'changed',
    reason: null,
    files: { moved: 0, changed: 3, gone: 0 },
    evidence: { found: 4, lost: 1 },
    commits: [{ repository: 'acme/shop', from: 'a'.repeat(40), to: 'b'.repeat(40) }],
    state: 'done',
    error: null,
    jobId: null,
    findings: [
      { verdict: 'changed', ref: 'REQ-REF-001', before: OLD, after: NEW, why: 'limitInEuros is 300.', suggestion: { id: suggested, status: 'pending' }, asked: [{ id: expertId, name: 'Mia Member' }] },
      { verdict: 'new', ref: 'REQ-REF-004', before: null, after: 'A refund has a number.', why: '', suggestion: null, asked: [] },
    ],
    right: 5,
    rightWaiting: 0,
    unsaid: { rules: 1, named: [{ ref: 'REQ-REF-003', text: 'A refund is paid within two days.' }] },
    settled: false,
    costUsd: 0.42,
  }
  const answer: LatestFeatureRecheck = {
    enabled: true,
    mayLook: true,
    recheck: { id: randomUUID(), state: 'done', error: null, createdBy: { id: expertId, name: 'Mia Member' }, startedBy: null, createdAt: '2026-12-20T10:00:00.000Z', lookedAt: '2026-12-20T10:00:00.000Z', endedAt: '2026-12-20T10:05:00.000Z', items: [item], estimate: null, spentUsd: 0.42, allowed: [] },
  }
  await editor.route('**/feature-rechecks', (route) => route.fulfill({ json: answer }))
  await openShown(editor, team, pathOf(team, '/what-changed'), run(editor, 'done'))
  await expect(run(editor, 'done')).toContainText(w('run.done'))
  await expect(editor.locator('[data-recheck-spent]')).toContainText('$0.42')
  const changed = editor.locator('[data-recheck-finding="changed"]')
  for (const words of [OLD, NEW, 'limitInEuros is 300.', w('finding.asked_one', { names: 'Mia Member' })]) await expect(changed).toContainText(words)
  await expect(editor.locator('[data-recheck-finding="new"] [data-recheck-suggestion="none"]')).toHaveText(w('suggestion.none'))
  await expect(editor.locator('[data-recheck-unsaid="1"]')).toContainText('A refund is paid within two days.')
  await expectNoSeriousViolations(editor, { include: '[data-recheck]' })
  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })
  // the suggestion is decided in the document, which asks for the one of the address: this answer is made up, the server has none
  team.people[EDITOR]!.consoleGuard.allow(/status of 404/)
  await changed.getByRole('link', { name: w('suggestion.pending') }).click()
  await expect(editor).toHaveURL(new RegExp(`${pathOf(team, '/features/refunds')}\\?suggestion=${suggested}$`))

  // the same rule in the queue: the server's own check, with the agent's words beside it
  await clientOf(team).call('specs.ruleChecks.send', { params: { orgId, projectId: project.id }, body: { areas: [{ documentId, personIds: [expertId] }] } })
  await expert.route('**/rule-checks/mine*', async (route) => {
    const response = await route.fetch()
    const mine = (await response.json()) as MyRuleChecks
    await route.fulfill({ response, json: { ...mine, items: mine.items.map((c) => ({ ...c, proposal: { suggestionId: randomUUID(), text: NEW, why: 'limitInEuros is 300.', confirmedAt: '2026-12-01T10:00:00.000Z' } })) } })
  })
  await openShown(expert, team, pathOf(team, '/checks'), expert.locator('[data-rule-check]'))
  await expect(expert.locator('[data-rule-check]')).toContainText(en('specs.ruleChecks.proposal.question'))
  await expect(expert.locator('[data-rule-check-text]')).toHaveText(OLD)
  await expect(expert.locator('[data-rule-check-proposal]')).toContainText(NEW)
  await expectNoSeriousViolations(expert, { include: '[data-rule-checks]' })
  await expert.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(expert)).toBeLessThanOrEqual(0)
  // neither of the two: the form, and back
  await settled(expert)
  await expert.locator('[data-answer="wrong"]').click()
  await expect(expert.locator('[data-answer-right]')).toHaveValue(OLD)
  await expert.keyboard.press('Escape')
  await expect(expert.locator('[data-answer="wrong"]')).toBeFocused()
  await settled(expert)
  const sent = expert.waitForRequest((r) => r.method() === 'PUT' && /rule-checks\/[^/]+\/answer$/.test(r.url()))
  await expert.keyboard.press('1')
  expect((await sent).postDataJSON()).toEqual({ answer: 'wrong', text: OLD, right: NEW })
  await expect(expert.locator('[data-rule-checks-last="corrected"]')).toBeVisible()
  // their words are a suggestion, and the document is as it was
  const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId, documentId }, query: { status: 'pending' } })
  expect(items.filter(({ id }) => id !== suggested)).toHaveLength(1)
  expect(await storedMarkdown(team, documentId)).toContain(OLD)
})
