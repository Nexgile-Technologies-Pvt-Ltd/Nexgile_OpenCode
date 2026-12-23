/**
 * RUL-2 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): how far a feature's rules
 * can be relied on.
 *
 * - A coding agent's change (MCP) names the lines of one rule and concludes another, with the reason; it cannot confirm
 *   one. Accepted, the text has a word and a symbol after each rule, the line above it counts them, and the numbers are
 *   the same in the document, in the Rules tab, on the project's home, in the API and in what the agent is told.
 * - An Editor confirms by keyboard: who and when, the mark and the numbers on a Viewer's open page without a reload, and
 *   the Viewer has no button. **Show what is not confirmed** leaves the others; the focus goes on when a rule leaves it.
 * - Capital letters keep a confirmation, another number does not: "Confirmed in an earlier wording", with these words.
 * - A press on words that somebody changed meanwhile says so and shows the new ones.
 * - What a screen reader hears; axe; 320 px; the switch off; a feature written by hand shows nothing of this.
 */
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { stack } from '../support/stack.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'SURE'

const LIMIT = 'A refund above 500 euros needs a second person.'
const MAILS = 'A customer gets one mail for each refund.'
const REASON = 'One mail template names refunds, and nothing sends it twice.'
const DAYS = 'A refund is possible for 14 days.'
const FEATURE = ['# Refunds', '', '## Requirements', '', `- REQ-REF-001: ${LIMIT}`, '', '## Behaviour and rules', '', `- REQ-REF-002: ${DAYS}`, ''].join('\n')
const REFUND = ['export function refund(cents: number, second: string | null) {', "  if (cents > 500_00 && !second) throw new Error('second_person_needed')", '  return { cents, second }', '}', ''].join('\n')

const featureUrl = (team: SpecsTeam, name = 'refunds') => `${specsPaths.project(team.orgSlug, KEY)}/features/${name}`
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const sideTab = (page: Page, id: string) => page.locator(`[data-side-panel-tab="${id}"]`)
const marks = (page: Page) => page.locator('.spec-rule-certainty')
const countLine = (page: Page) => page.locator('[data-rule-counts-text]')
const ruleOf = (page: Page, ref: string) => page.locator(`[data-rule-ref="${ref}"]`)
const confirmButton = (page: Page, ref: string) => ruleOf(page, ref).locator('[data-rule-confirm]')
const shownRefs = (page: Page) => page.locator('[data-rule-ref]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rule-ref')))
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const counted = (read: number, concluded: number, confirmed: number, without = 0) => {
  const count = read + concluded + confirmed + without
  return en(`specs.rules.certainty.${without > 0 ? 'countsWithout' : 'counts'}_${count === 1 ? 'one' : 'other'}`, { count, read, concluded, confirmed, without })
}

test('RUL-2: read, concluded and confirmed: an agent cannot confirm, a person does by keyboard; the same numbers everywhere; the filter; an earlier wording; a Viewer; axe; 320 px; the switch off', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  await fakeGithub.pushCommit(repo.fullName, { 'src/refunds/refund.ts': REFUND }, 'Refunds')
  const project = await createProject(team, { name: 'Refunds', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const create = (name: string, title: string) => owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name, title } })
  const feature = await create('refunds', 'Refunds')
  const byHand = await create('returns', 'Returns')
  await seedDocument(team, feature.id, FEATURE)
  await seedDocument(team, byHand.id, FEATURE.replaceAll('REQ-REF', 'REQ-RET').replaceAll('refund', 'return').replace('# Refunds', '# Returns'))
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  // nobody said anything of the rules yet: no marks and no numbers, for a reader and on the project's home
  await openShown(viewer, team, featureUrl(team), ready(viewer))
  await sideTab(viewer, 'feature-rules').click()
  await expect(viewer.locator('[data-rules="2"]')).toBeVisible()
  await expect(marks(viewer)).toHaveCount(0)
  await expect(countLine(viewer)).toHaveCount(0)
  await expect(viewer.locator('[data-rules-not-confirmed]')).toHaveCount(0)

  // a coding agent of the Editor: lines for the limit, a conclusion for the mails; `confirmed` is refused
  const { token } = await clientOf(team, editor).call('me.apiTokens.create', { params: { orgId }, body: { name: 'RUL-2', scopes: ['specs:read', 'specs:write'], expiresInDays: 1 } })
  const agent = new Client({ name: 'RUL-2', version: '1.0.0' })
  await agent.connect(new StreamableHTTPClientTransport(new URL('/mcp', stack.web), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  try {
    const call = async (name: string, args: Record<string, unknown>) => (await agent.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> }
    const suggest = (states: unknown[]) =>
      call('suggest_spec_change', {
        document: feature.id,
        kind: 'insert',
        at: 'end',
        text: `- REQ-REF-003: ${MAILS}`,
        note: 'What the code does with mails',
        states,
      })
    const refused = await suggest([{ rule: 'REQ-REF-003', state: 'confirmed' }])
    expect(refused.isError).toBe(true)
    expect(refused.content[0]!.text).toContain('only a person confirms a rule')
    const concluded = await suggest([{ rule: 'REQ-REF-003', state: 'concluded', reason: REASON }])
    expect([concluded.isError ?? false, concluded.content[0]!.text]).toEqual([false, expect.any(String)])
    // the lines of the limit, by a person: they are kept as read once the server compared them
    await clientOf(team, editor).call(
      'specs.sources.create',
      { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-REF-001', target: { kind: 'code', path: 'src/refunds/refund.ts', lineFrom: 2, lineTo: 2, quote: REFUND.split('\n')[1]!, part: 'the limit' } } },
      { idempotencyKey: randomUUID() },
    )
    const [pending] = (await owner.call('specs.suggestions.list', { params: { orgId, documentId: feature.id }, query: { status: 'pending' } })).items
    await owner.call('specs.suggestions.accept', { params: { orgId, suggestionId: pending!.id }, body: {} })
    await expect.poll(() => storedMarkdown(team, feature.id), { timeout: 20_000 }).toContain(`- REQ-REF-003: ${MAILS}`)

    // on the open page of the Viewer: a symbol and a word after each rule, and the numbers above the text
    await expect(marks(viewer)).toHaveText(['● read', '○ no evidence', '≈ concluded'], { timeout: 20_000 })
    await expect(countLine(viewer)).toHaveText(counted(1, 1, 0, 1))
    // what a screen reader hears is the sentence, not the symbol
    await expect(viewer.getByRole('button', { name: `${en('specs.rules.certainty.concludedSentence')}. Show the rule`, exact: true })).toBeVisible()
    await expect(ruleOf(viewer, 'REQ-REF-003').locator('[data-rule-reason]')).toHaveText(`Why: ${REASON}`)
    await expect(viewer.locator('[data-rule-confirm]')).toHaveCount(0)
    await expectNoSeriousViolations(viewer, { include: '[data-rules]' })
    await expectNoSeriousViolations(viewer, { include: '[data-rule-counts]' })

    // the Editor confirms the concluded rule by keyboard, from its mark in the text
    await openShown(editor, team, featureUrl(team), ready(editor))
    const mark = marks(editor).filter({ hasText: 'concluded' })
    await mark.focus()
    await editor.keyboard.press('Enter')
    await expect(ruleOf(editor, 'REQ-REF-003')).toBeFocused()
    await confirmButton(editor, 'REQ-REF-003').focus()
    await editor.keyboard.press('Enter')
    await expect(ruleOf(editor, 'REQ-REF-003').locator('[data-rule-confirmed="now"]')).toContainText(/^By .+ on .+2026$/, { timeout: 10_000 })
    await expect(confirmButton(editor, 'REQ-REF-003')).toBeFocused()
    await expect(confirmButton(editor, 'REQ-REF-003')).toHaveText(en('specs.rules.confirm.takeBack'))
    await expect(editor.locator('[data-rules-said]')).toHaveText(en('specs.rules.confirm.done', { rule: `REQ-REF-003 ${MAILS}` }))
    await expect(marks(editor)).toHaveText(['● read', '○ no evidence', '✓ confirmed'])

    // the same numbers in the document, in the tab, for the Viewer, on the home, in the API and for the agent
    const numbers = counted(1, 0, 1, 1)
    await expect(countLine(editor)).toHaveText(numbers)
    await expect(editor.locator('[data-rules-counts]')).toHaveText(numbers)
    await expect(countLine(viewer)).toHaveText(numbers, { timeout: 15_000 })
    await expect(marks(viewer)).toHaveText(['● read', '○ no evidence', '✓ confirmed'])
    const listed = await owner.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })
    expect(listed.certainty).toEqual({ read: 1, concluded: 0, observed: 0, confirmed: 1, withoutEvidence: 1 })
    const coverage = await call('get_code_coverage', { project: KEY })
    // of the project: both features, also the one nobody said anything of
    const inAll = counted(1, 0, 1, 3)
    expect(coverage.content[0]!.text).toContain(`Rules of 2 feature documents: ${inAll}.`)
    await viewer.goto(specsPaths.project(team.orgSlug, KEY))
    await expect(viewer.locator('[data-home-rules-counts]')).toHaveText(inAll, { timeout: 30_000 })
    await expectNoSeriousViolations(viewer, { include: '[data-home-rules]' })
    await viewer.locator('[data-home-rules-link]').click()
    await expect(viewer).toHaveURL(/\/features$/)
  } finally {
    await agent.close()
  }

  // Show what is not confirmed: the confirmed one is left out; one confirmed there leaves, and the focus goes on
  const only = editor.locator('[data-rules-not-confirmed]')
  await only.focus()
  await editor.keyboard.press('Space')
  await expect.poll(() => shownRefs(editor)).toEqual(['REQ-REF-001', 'REQ-REF-002'])
  await confirmButton(editor, 'REQ-REF-001').press('Enter')
  await expect.poll(() => shownRefs(editor), { timeout: 10_000 }).toEqual(['REQ-REF-002'])
  await expect(ruleOf(editor, 'REQ-REF-002')).toBeFocused()
  await confirmButton(editor, 'REQ-REF-002').press('Enter')
  await expect(editor.locator('[data-rules-none]')).toHaveText(en('specs.rules.filter.none.notConfirmed'), { timeout: 10_000 })
  await expect(only).toBeFocused()
  await expect(countLine(editor)).toHaveText(counted(0, 0, 3))
  await editor.keyboard.press('Space')
  await expect.poll(() => shownRefs(editor)).toEqual(['REQ-REF-001', 'REQ-REF-002', 'REQ-REF-003'])

  // capital letters keep it; another number does not, and the tab shows the words that were confirmed
  const typeOver = async (from: string, to: string) => {
    await editorContent(editor).getByText(from).first().evaluate((el, word) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf(word)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + word.length)
        getSelection()!.removeAllRanges()
        getSelection()!.addRange(range)
      }
    }, from)
    await editorContent(editor).focus()
    await editor.keyboard.type(to)
  }
  await typeOver('possible for', 'POSSIBLE for')
  await expect.poll(() => storedMarkdown(team, feature.id), { timeout: 15_000 }).toContain('A refund is POSSIBLE for 14 days.')
  await expect(ruleOf(editor, 'REQ-REF-002')).toContainText('POSSIBLE', { timeout: 15_000 })
  await expect(countLine(editor)).toHaveText(counted(0, 0, 3))
  await typeOver('14 days', '30 days')
  const reworded = ruleOf(editor, 'REQ-REF-002')
  await expect(reworded.locator('[data-rule-confirmed="earlier"]')).toContainText(en('specs.rules.confirm.earlier'), { timeout: 20_000 })
  await expect(reworded.locator('[data-rule-confirmed-text]')).toContainText('14 days')
  await expect(reworded.locator('[data-rule-certainty]')).toHaveAttribute('data-rule-certainty', 'without_evidence')
  await expect(countLine(editor)).toHaveText(counted(0, 0, 2, 1))
  await expectNoSeriousViolations(editor, { include: '[data-rules]' })
  // taken back: the rule is what the code says of it again
  await confirmButton(editor, 'REQ-REF-001').press('Enter')
  await expect(ruleOf(editor, 'REQ-REF-001').locator('[data-rule-certainty]')).toHaveAttribute('data-rule-certainty', 'read', { timeout: 10_000 })
  await expect(confirmButton(editor, 'REQ-REF-001')).toHaveText(en('specs.rules.confirm.action'))
  await expect(countLine(editor)).toHaveText(counted(1, 0, 1, 1))

  // a narrow page: nothing sticks out
  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await expect(countLine(editor)).toBeVisible()
  await editor.setViewportSize({ width: 1280, height: 800 })

  // a feature written by hand: only the way to confirm, in the tab
  await openShown(editor, team, featureUrl(team, 'returns'), ready(editor))
  await sideTab(editor, 'feature-rules').click()
  await expect(editor.locator('[data-rule-confirm="confirm"]')).toHaveCount(2)
  await expect(marks(editor)).toHaveCount(0)
  await expect(editor.locator('[data-rule-counts], [data-rules-counts], [data-rules-not-confirmed]')).toHaveCount(0)

  // the switch off: the rules are there, and nothing is said of them
  await setFlag('specs.rule_certainty', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, featureUrl(team), ready(editor))
    await sideTab(editor, 'feature-rules').click()
    await expect(editor.locator('[data-rules="3"]')).toBeVisible()
    await expect(editor.locator('.spec-rule-certainty, [data-rule-confirm], [data-rule-counts]')).toHaveCount(0)
  } finally {
    await setFlag('specs.rule_certainty', '--remove-deny-org', team.orgSlug)
  }
})

test('RUL-2: somebody else changed the rule meanwhile: nothing is confirmed, and the page shows the new words', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  team.people[EDITOR]!.consoleGuard.allow(/409/)
  const { orgId } = team
  const project = await createProject(team, { name: 'Refunds', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  await seedDocument(team, feature.id, FEATURE)
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, featureUrl(team), ready(editor))
  await sideTab(editor, 'feature-rules').click()
  await expect(confirmButton(editor, 'REQ-REF-002')).toBeVisible()
  // the answer of the route when the words are others by now
  await editor.route('**/confirmation', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'conflict', message: 'This rule has other words by now.', details: { reason: 'reworded' }, requestId: 'test' } }) }), { times: 1 })
  await confirmButton(editor, 'REQ-REF-002').click()
  await expect(ruleOf(editor, 'REQ-REF-002').locator('[data-rule-confirm-problem]')).toContainText(en('specs.rules.confirm.reworded'))
  await expect(marks(editor)).toHaveCount(0)
  // the next press is right: the page has the words by now
  await confirmButton(editor, 'REQ-REF-002').click()
  await expect(marks(editor)).toHaveText(['○ no evidence', '✓ confirmed'], { timeout: 10_000 })
  await expect(editor.locator('[data-rule-confirm-problem]')).toHaveCount(0)
})
