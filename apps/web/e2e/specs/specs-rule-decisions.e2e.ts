/**
 * RUL-4 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the account's copy of
 * `billing-demo` on the fake GitHub): a rule that looks wrong, on the rounding of a refund that the policy says otherwise.
 *
 * - **It looks wrong** beside the rule by keyboard; the point's page has the rule with its lines of code beside the
 *   policy's words. **Not known yet** needs an owner and a date. **Fix the code** files a bug that names file, lines and
 *   what is right, the text gets the mark "Will change: BUG-1" on both people's pages, and says what the product does
 *   today as before. **Promote** makes a work item. Once the bug is resolved and a push changed the lines, **Suggest the
 *   new wording** puts what is right into the text as a suggestion; accepted, the point is done.
 * - **Keep the rule**: the reason stands beside the rule and in the mark, the list finds what was kept, asked again the
 *   point is named, and after a push that changes the lines the rule can be asked about again.
 * - Who may do what: a Commenter asks and cannot decide, also not through the API; a Viewer reads; two people at once;
 *   a rule with other words by now. The switch off: no button, and what was decided stays. axe, and 320 px.
 * - **The code was changed since** (QAL-2): the point does not call the rule what the product does today, and the rule can
 *   be right as it stands.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'
import { openFilters } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'ROUN'

const CODE = 'src/refunds/round.ts'
const code = (round: 'floor' | 'ceil', first = '') => `${first}export function refundInEuros(cents: number): number {\n  return Math.${round}(cents / 100)\n}\n\nexport const giftGoesTo = 'the giver'\n`
const DOWN = 'A refund is rounded down to whole euros.'
const UP = 'A refund is rounded up to whole euros.'
const GIFT = 'A gift is paid to the giver.'
const POLICY = 'Each refund is rounded up to the next whole euro.'
const RECEIVER = 'A gift is paid to the person who got it.'
const FEATURE = ['# Refunds', '', '## Requirements', '', `- REQ-REF-001: ${DOWN}`, `- REQ-REF-002: ${GIFT}`, ''].join('\n')
const TITLE = 'Is a refund rounded down or up?'
const REASON = 'Customers count on the amounts on their receipts.'
const WHO = 'The bookkeeping adds the lines again.'

const featureUrl = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/features/refunds`
const pointUrl = (team: SpecsTeam, n: number) => `${specsPaths.project(team.orgSlug, KEY)}/open-points/OP-${n}`
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const rule = (page: Page, ref: string) => page.locator(`[data-rule][data-rule-ref="${ref}"]`)
const mark = (page: Page) => editorContent(page).locator('[data-rule-mark][data-rule-decided]')
const view = (page: Page, n = 1) => page.locator(`[data-open-point="OP-${n}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const action = (page: Page, name: string) => page.locator(`[data-point-action="${name}"]`)
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10)

/** Presses Tab until the focus is on `selector`. */
async function tabTo(page: Page, selector: string, times = 40): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${selector}`)
}

/** The feature with its two rules and their lines of code, and the policy that says otherwise. */
async function setUp(team: SpecsTeam, github: FakeGithubHelpers) {
  const { orgId } = team
  const { repositories } = await github.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  const project = await createProject(team, { name: 'Rounding', key: KEY, visibility: 'private' })
  for (const [email, role] of [[EDITOR, 'editor'], [COMMENTER, 'commenter'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  await github.pushCommit(repo.fullName, { [CODE]: code('floor') }, 'Refunds in whole euros')
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  await seedDocument(team, feature.id, FEATURE)
  const evidence = (anchor: string, line: number, part: string) =>
    owner.call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor, target: { kind: 'code', path: CODE, lineFrom: line, lineTo: line, part } } }, { idempotencyKey: randomUUID() })
  const rounding = await evidence('REQ-REF-001', 2, 'the rounding')
  await evidence('REQ-REF-002', 5, 'the receiver')
  // the policy, uploaded as the Knowledge page does it
  const bytes = Buffer.from(`# Refund policy\n\n## Amounts\n\n${POLICY}\n\n## Gifts\n\n${RECEIVER}\n`)
  const file = { name: 'Refund policy.md', contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
  const upload = (await owner.call('specs.knowledge.project.upload', { params: { orgId, projectId: project.id }, body: { files: [file] } }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })).ok).toBe(true)
  await owner.call('objects.complete', { params: { orgId, objectId: upload.objectId } })
  await expect.poll(async () => (await owner.call('specs.knowledge.get', { params: { orgId, fileId: upload.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  const push = async (files: Record<string, string>, message: string) => {
    await github.pushCommit(repo.fullName, files, message)
    expect((await github.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
  }
  const codeState = async () => (await owner.call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })).items.find((s) => s.id === rounding.id)?.code?.state
  const params = (number: number) => ({ orgId, projectId: project.id, number })
  const point = async (number: number) => (await owner.call('specs.openPoints.get', { params: params(number) })).point
  const ruleId = async (ref: string) => (await owner.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })).items.find((r) => r.ref === ref)!.id
  /** A point about a rule, through the API. */
  const ask = async (ref: string, quote: string, title: string, as?: Page) =>
    (await clientOf(team, as).call('specs.openPoints.create', { params: { orgId, projectId: project.id }, body: { kind: 'behaviour', title, ruleId: await ruleId(ref), sides: [{ target: { kind: 'knowledge', fileId: upload.fileId, quote } }] } }, { idempotencyKey: randomUUID() })).point
  return { project, feature, repo, push, codeState, point, params, ask, ruleId, fileId: upload.fileId }
}

test('RUL-4: the rounding rule asked about by keyboard, not known yet, then a fix: the bug, the mark on both pages, the work item, the changed code, the new words', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const world = await setUp(team, fakeGithub)
  const { orgId } = team
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, featureUrl(team), ready(viewer))
  await openPanel(viewer, 'feature-rules')
  await expect(rule(viewer, 'REQ-REF-001')).toBeVisible({ timeout: 20_000 })
  await expect(viewer.locator('[data-rule-ask]')).toHaveCount(0)
  await openShown(editor, team, featureUrl(team), ready(editor))
  await openPanel(editor, 'feature-rules')

  await test.step('It looks wrong, by keyboard: what is missing is said, a double press asks once, the focus comes back to the rule', async () => {
    const ask = rule(editor, 'REQ-REF-001').locator('[data-rule-ask]')
    await expect(ask).toHaveAccessibleName(en('specs.rules.decision.askLabel', { rule: `REQ-REF-001 ${DOWN}` }), { timeout: 20_000 })
    await ask.focus()
    await editor.keyboard.press('Enter')
    const form = dialog(editor, 'add-open-point')
    await expect(form.locator('[data-add-rule]')).toContainText(DOWN)
    await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="add-open-point"]' })
    await form.locator('[data-point-submit]').press('Enter')
    await expect(form.getByRole('alert')).toHaveText([en('specs.sources.add.statementMissing')])
    await form.locator('[data-add-kind="knowledge"]').check()
    await form.locator('[data-point-title]').fill(TITLE)
    await form.locator('button[data-choice]', { hasText: 'Refund policy.md' }).press('Enter')
    await expect(form.locator('[data-add-field="quote"]')).toBeFocused()
    await editor.keyboard.type('next whole euro')
    await form.locator('label', { hasText: POLICY }).locator('input').press('Space')
    await form.locator('[data-point-submit]').dblclick()
    await expect(form).toHaveCount(0)
    const state = rule(editor, 'REQ-REF-001').locator('[data-rule-decision="open"]')
    await expect(state).toContainText('OP-1')
    await expect(rule(editor, 'REQ-REF-001')).toBeFocused()
    await expect(rule(editor, 'REQ-REF-001').locator('[data-rule-ask]')).toHaveCount(0)
    for (const page of [editor, viewer]) await expect(mark(page)).toHaveText(en('specs.rules.decision.mark.open', { point: 'OP-1' }), { timeout: 15_000 })
  })

  await test.step('the point: the rule with its lines beside the policy; not known yet, with an owner and a date', async () => {
    await rule(editor, 'REQ-REF-001').locator('[data-rule-point="OP-1"]').press('Enter')
    await expect(view(editor)).toBeVisible({ timeout: 20_000 })
    await expect(view(editor).locator('[data-point-rule]')).toContainText(`REQ-REF-001 ${DOWN}`)
    await expect(view(editor).locator('[data-point-rule-code="1"]')).toContainText('return Math.floor(cents / 100)')
    await expect(view(editor)).toContainText(POLICY)
    await expectNoSeriousViolations(editor)
    await editor.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(editor)
    await tabTo(editor, '[data-point-action="unknown"]')
    await editor.keyboard.press('Enter')
    const form = dialog(editor, 'unknown-rule')
    await expect(form.locator('[data-unknown-owner]')).toBeFocused()
    await form.locator('[data-point-confirm="unknown-rule"]').press('Enter')
    await expect(form.getByRole('alert')).toHaveText([en('specs.openPoints.unknown.ownerMissing'), en('specs.openPoints.unknown.dueMissing')])
    await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="unknown-rule"]' })
    await noSideScroll(editor)
    await form.locator('[data-unknown-owner]').selectOption(team.people[EDITOR]!.userId)
    await form.locator('[data-unknown-due]').fill(day(7))
    await form.locator('[data-point-confirm="unknown-rule"]').press('Enter')
    await expect(form).toHaveCount(0)
    await expect(view(editor).locator('[data-point-unknown]')).toHaveText(en('specs.openPoints.rule.unknown'))
    expect(await world.point(1)).toMatchObject({ state: 'open', verdict: 'unknown', ownerId: team.people[EDITOR]!.userId, dueOn: day(7) })
    await editor.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('the code is wrong: the words of today are no fix; the bug names file, lines and what is right; the text stays', async () => {
    await action(editor, 'fix').press('Enter')
    const form = dialog(editor, 'fix-rule')
    await expect(form.locator('[data-point-text="right"]')).toHaveValue(DOWN)
    await form.locator('[data-point-confirm="fix-rule"]').click()
    await expect(form.getByRole('alert')).toHaveText([en('specs.openPoints.fixRule.same'), en('specs.openPoints.reasonMissing')])
    await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="fix-rule"]' })
    await form.locator('[data-point-text="right"]').fill(UP)
    await form.locator('[data-point-text="reason"]').fill('The policy is what customers were told. 💶')
    await form.locator('[data-point-confirm="fix-rule"]').dblclick()
    await expect(form).toHaveCount(0)
    await expect(view(editor).locator('[data-point-fix="bug"]')).toContainText('BUG-1')
    await expect(view(editor).locator('[data-point-decision]')).toHaveText(UP)
    const { bug } = (await world.point(1)).fix!
    const stored = (await clientOf(team).call('specs.testBugs.get', { params: { orgId, bugId: bug!.id } })).bug
    for (const words of [`REQ-REF-001`, DOWN, UP, `${CODE}`, 'line 2', '/open-points/OP-1']) expect(stored.description).toContain(words)
    expect(await storedMarkdown(team, world.feature.id)).toBe(FEATURE)
    await expect(mark(viewer)).toHaveText(en('specs.rules.decision.mark.fix', { about: 'BUG-1' }), { timeout: 15_000 })
    await expect(rule(viewer, 'REQ-REF-001').locator('[data-rule-decision="fix"]')).toContainText(UP)
    await expect(rule(viewer, 'REQ-REF-001').locator('[data-rule-bug="BUG-1"]')).toHaveAttribute('href', /\/tests\/bugs\/1$/)
  })

  await test.step('Promote: a work item of the bug, once for a double press', async () => {
    await action(editor, 'promote').dblclick()
    await expect(view(editor).locator('[data-point-bug-items="1"]')).toContainText(`${KEY}-1`)
    await expect(action(editor, 'promote')).toHaveCount(0)
    const items = (await clientOf(team).call('specs.workItems.list', { params: { orgId, projectId: world.project.id }, query: {} })).items
    expect(items.map((i) => i.type)).toEqual(['bug'])
  })

  await test.step('resolved, and the lines changed: the new words as a suggestion; accepted, it is done', async () => {
    const { bug } = (await world.point(1)).fix!
    await clientOf(team).call('specs.testBugs.update', { params: { orgId, bugId: bug!.id }, body: { version: (await clientOf(team).call('specs.testBugs.get', { params: { orgId, bugId: bug!.id } })).bug.version, status: 'resolved' } })
    await expect.poll(async () => (await world.point(1)).fix?.stage, { timeout: 15_000 }).toBe('code')
    await world.push({ [CODE]: code('ceil') }, 'Round up, as the policy says')
    await expect.poll(world.codeState, { timeout: 60_000 }).toBe('changed')
    await openShown(editor, team, featureUrl(team), ready(editor))
    await expect(mark(editor)).toHaveText(en('specs.rules.decision.mark.wording', { about: 'BUG-1' }), { timeout: 15_000 })
    await openPanel(editor, 'feature-rules')
    const suggest = rule(editor, 'REQ-REF-001').locator('[data-rule-suggest-wording]')
    await suggest.focus()
    await editor.keyboard.press('Enter')
    await expect(rule(editor, 'REQ-REF-001').locator('[data-rule-fix="suggested"]')).toBeVisible({ timeout: 15_000 })
    // what the product does today stands in the text until somebody accepts
    expect(await storedMarkdown(team, world.feature.id)).toBe(FEATURE)
    await openPanel(editor, 'suggestions')
    await editor.locator('[data-suggestion-accept]').click()
    await expect.poll(() => storedMarkdown(team, world.feature.id), { timeout: 15_000 }).toBe(FEATURE.replace(DOWN, UP))
    await expect.poll(async () => (await world.point(1)).fix?.stage, { timeout: 15_000 }).toBe('done')
    await expect(mark(viewer)).toHaveCount(0, { timeout: 15_000 })
  })
})

test('RUL-4: a rule that stays: the reason beside it and in the list of what was kept; asked again only after its code changed; a Commenter, two people at once, other words, the switch off', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(300_000)
  // the refusals this test asks for
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const world = await setUp(team, fakeGithub)
  const { orgId } = team
  const editor = team.people[EDITOR]!.page
  const commenter = team.people[COMMENTER]!.page
  for (const person of Object.values(team.people)) person.consoleGuard.allow(/status of 409/)

  await test.step('a Commenter asks, and decides nothing', async () => {
    await openShown(commenter, team, featureUrl(team), ready(commenter))
    await openPanel(commenter, 'feature-rules')
    await expect(rule(commenter, 'REQ-REF-001').locator('[data-rule-ask]')).toBeVisible({ timeout: 20_000 })
    await world.ask('REQ-REF-001', POLICY, TITLE, commenter)
    await openShown(commenter, team, pointUrl(team, 1), view(commenter))
    for (const name of ['keep', 'fix', 'unknown', 'dismiss']) await expect(action(commenter, name)).toHaveCount(0)
    const { updatedAt } = await world.point(1)
    const refused = clientOf(team, commenter).call('specs.openPoints.decide', { params: world.params(1), body: { outcome: 'keep', rule: DOWN, reason: REASON, updatedAt } }, { idempotencyKey: randomUUID() })
    await expect(refused).rejects.toMatchObject({ status: 403 })
  })

  await test.step('two people at once: who comes second reads that it is settled; the reason stands beside the rule', async () => {
    await openShown(page, team, pointUrl(team, 1), view(page))
    await openShown(editor, team, pointUrl(team, 1), view(editor))
    for (const p of [page, editor]) await action(p, 'keep').click()
    const mine = dialog(editor, 'keep-rule')
    await mine.locator('[data-point-confirm="keep-rule"]').click()
    await expect(mine.getByRole('alert')).toHaveText([en('specs.openPoints.reasonMissing')])
    await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="keep-rule"]' })
    const theirs = dialog(page, 'keep-rule')
    await theirs.locator('[data-point-text="reason"]').fill('Nobody ever complained.')
    await mine.locator('[data-point-text="reason"]').fill(REASON)
    // IMP-7: who relies on it stands with the point, and on the page Oddities
    await mine.locator('[data-point-text="relied-on-by"]').fill(WHO)
    await mine.locator('[data-point-confirm="keep-rule"]').click()
    await expect(mine).toHaveCount(0)
    await expect(view(editor).locator('[data-point-relied-on]')).toContainText(WHO)
    await expect(view(editor).locator('[data-point-outcome="decided"]')).toContainText(REASON)
    await theirs.locator('[data-point-confirm="keep-rule"]').click()
    await expect(theirs.getByRole('alert')).toContainText(en('specs.openPoints.errors.decided'))
    await expect(theirs.locator('[data-point-text="reason"]')).toHaveValue('Nobody ever complained.')
    await page.keyboard.press('Escape')
    expect((await world.point(1)).decision).toMatchObject({ decision: DOWN, reason: REASON })
    await expect(mark(commenter)).toHaveCount(0)
    await openShown(commenter, team, featureUrl(team), ready(commenter))
    await expect(mark(commenter)).toHaveText(en('specs.rules.decision.mark.keep', { reason: REASON }), { timeout: 15_000 })
    await mark(commenter).press('Enter')
    await expect(rule(commenter, 'REQ-REF-001').locator('[data-rule-keep-reason]')).toContainText(REASON)
    await expect(rule(commenter, 'REQ-REF-001').locator('[data-rule-ask]')).toHaveCount(0)
    expect(await storedMarkdown(team, world.feature.id)).toBe(FEATURE)
  })

  await test.step('the oddities of the project: what was kept, by its filter in the address', async () => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/open-points?state=all&kind=behaviour&verdict=keep`, page.locator('[data-point-row="OP-1"]'))
    await expect(page.locator('[data-point-filter-verdict]')).toHaveValue('keep')
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/oddities?state=all&verdict=keep`, page.locator('[data-point-row="OP-1"]'))
    await expect(page.locator('[data-point-row="OP-1"]')).toContainText(en('specs.openPoints.kind.behaviour'))
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/open-points?state=all&kind=behaviour&verdict=keep`, page.locator('[data-point-row="OP-1"]'))
    await expect(page.locator('[data-point-row]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await openFilters(page)
    await page.locator('[data-point-filter-verdict]').selectOption('fix')
    await expect(page.locator('[data-point-row]')).toHaveCount(0)
    await page.locator('[data-point-filter-verdict]').selectOption('keep')
    await expect(page.locator('[data-point-row="OP-1"]')).toBeVisible()
    await page.reload()
    await expect(page.locator('[data-point-row]')).toHaveCount(1, { timeout: 20_000 })
  })

  await test.step('asked again: the point there is; after its lines changed, a new one', async () => {
    await expect(world.ask('REQ-REF-001', POLICY, 'Up or down?')).rejects.toMatchObject({ code: 'open_point_exists' })
    await world.push({ [CODE]: code('ceil') }, 'Round up')
    await expect.poll(world.codeState, { timeout: 60_000 }).toBe('changed')
    await openShown(commenter, team, featureUrl(team), ready(commenter))
    await openPanel(commenter, 'feature-rules')
    await expect(rule(commenter, 'REQ-REF-001').locator('[data-rule-decision-changed]')).toBeVisible({ timeout: 20_000 })
    await expect(rule(commenter, 'REQ-REF-001').locator('[data-rule-ask]')).toBeVisible()
    expect((await world.ask('REQ-REF-001', POLICY, 'Up or down, now?', commenter)).number).toBe(2)
  })

  await test.step('a rule with other words by now: nothing is decided about words nobody read', async () => {
    const { number } = await world.ask('REQ-REF-002', RECEIVER, 'Who gets the money of a gift?')
    await openShown(page, team, pointUrl(team, number), view(page, number))
    await action(page, 'keep').click()
    const form = dialog(page, 'keep-rule')
    await expect(form.locator('[data-decide-rule]')).toContainText(GIFT)
    await openShown(editor, team, featureUrl(team), ready(editor))
    // on its first words: the middle of the line is one of the marks behind them, in the letters of some browsers
    await editorContent(editor).getByText('A gift is paid').click({ position: { x: 8, y: 8 } })
    await editor.keyboard.press('End')
    await editor.keyboard.type(' In cash.')
    await expect.poll(() => storedMarkdown(team, world.feature.id), { timeout: 15_000 }).toContain(`${GIFT} In cash.`)
    await form.locator('[data-point-text="reason"]').fill('It is their money.')
    await form.locator('[data-point-confirm="keep-rule"]').click()
    await expect(form.getByRole('alert')).toBeVisible()
    await expect(form.locator('[data-decide-rule]')).toContainText(`${GIFT} In cash.`)
    await form.locator('[data-point-confirm="keep-rule"]').click()
    await expect(form).toHaveCount(0)
    expect((await world.point(number)).decision?.decision).toBe(`${GIFT} In cash.`)
  })

  await test.step('the switch off: nobody asks or decides, and what was decided is still read', async () => {
    await setFlag('specs.rule_decisions', '--deny-org', team.orgSlug)
    try {
      await openShown(editor, team, featureUrl(team), ready(editor))
      await openPanel(editor, 'feature-rules')
      await expect(rule(editor, 'REQ-REF-001')).toBeVisible({ timeout: 20_000 })
      await expect(editor.locator('[data-rule-ask], [data-rule-decision]')).toHaveCount(0)
      await openShown(editor, team, pointUrl(team, 2), view(editor, 2))
      for (const name of ['keep', 'fix', 'unknown']) await expect(action(editor, name)).toHaveCount(0)
      await openShown(editor, team, pointUrl(team, 1), view(editor))
      await expect(view(editor).locator('[data-point-outcome="decided"]')).toContainText(REASON)
      const { updatedAt } = await world.point(2)
      const refused = clientOf(team, editor).call('specs.openPoints.decide', { params: world.params(2), body: { outcome: 'keep', rule: DOWN, reason: REASON, updatedAt } }, { idempotencyKey: randomUUID() })
      await expect(refused).rejects.toMatchObject({ code: 'feature_disabled' })
    } finally {
      await setFlag('specs.rule_decisions', '--remove-deny-org', team.orgSlug)
    }
  })
})

test('QAL-2: the code was changed since the rule was read: the point says what the rule says, in the list, on its page and in the windows, and "Fix the code" takes a rule that is right as it stands', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const world = await setUp(team, fakeGithub)
  await world.ask('REQ-REF-001', POLICY, TITLE)
  const list = `${specsPaths.project(team.orgSlug, KEY)}/open-points`
  const row = page.locator('[data-point-row="OP-1"]')
  const [does, says] = [en('specs.openPoints.rule.today'), en('specs.openPoints.rule.says')]
  await openShown(page, team, list, row)
  await expect(row).toContainText(does)

  await world.push({ [CODE]: code('ceil') }, 'Round up')
  await expect.poll(world.codeState, { timeout: 60_000 }).toBe('changed')
  await openShown(page, team, list, row)
  await expect(row).toContainText(says)
  await expect(row).not.toContainText(does)
  await expect(row.locator('[data-point-code-today="changed"]')).toContainText('nobody has compared them with this text since')

  await openShown(page, team, pointUrl(team, 1), view(page))
  await expect(view(page).getByRole('heading', { name: says })).toBeVisible()
  await expect(view(page)).not.toContainText(does)
  await expect(view(page).locator('[data-code-today="changed"]')).toBeVisible()
  await expect(page.locator('[data-point-does="keep"]')).toHaveText(en('specs.openPoints.keep.introOther'))
  await expect(page.locator('[data-point-does="fix"]')).toHaveText(en('specs.openPoints.fixRule.introOther'))
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await noSideScroll(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  await action(page, 'fix').press('Enter')
  const form = dialog(page, 'fix-rule')
  await expect(form.locator('[data-decide-rule]')).toContainText(says)
  await expect(form.locator('[data-decide-rule] [data-code-today="changed"]')).toBeVisible()
  await expect(form.locator('[data-point-text="right"]')).toHaveValue(DOWN)
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="fix-rule"]' })
  await form.locator('[data-point-text="reason"]').fill('Nobody asked for the change.')
  await form.locator('[data-point-confirm="fix-rule"]').press('Enter')
  await expect(form).toHaveCount(0)
  await expect(view(page).locator('[data-point-fix="bug"]')).toContainText('BUG-1')
  const { bug } = (await world.point(1)).fix!
  const { description } = (await clientOf(team).call('specs.testBugs.get', { params: { orgId: team.orgId, bugId: bug!.id } })).bug
  expect(description).toContain('the code does not do what a rule of the feature')
  expect(description).not.toContain(does)
  // the text is right, so it stays
  expect(await storedMarkdown(team, world.feature.id)).toBe(FEATURE)
})
