/**
 * DBR-3.2 in the web app on the local stack with agent machines (`NEXGILE_DEV_RUNNERS=provider`; it skips without them):
 * **Why?** beside a rule. A fresh organisation, `billing-demo` of the fake GitHub, a made-up Jira and a scripted model.
 *
 * - The limit of a rule was changed by a merged pull request that says why and names two tickets. An Editor asks by
 *   keyboard; a second page that asks meanwhile gets the same question; the answer has the reason, its words, the pull
 *   request, the commit and the tickets: the one of the connected Jira opens there, the other one is a text.
 * - The model reads the history that the agent machine found, and nobody's name.
 * - **Keep as source**, pressed twice, is one source; it stands under **Sources** with the words and the address.
 * - The same question again, after a reload, is the stored answer. A Viewer reads it and can neither ask nor keep.
 * - Another rule, whose change nobody explained: "The history of its code gives no reason.", with the day and the commit.
 * - A reason whose words stand nowhere is not shown. A rule without lines of code has no button.
 * - Axe; 320 px; the switch off.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { connected, copied, order, ownJira, SITE } from './support/own-jira.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'WHYS'

const FILE = 'src/refunds/refund.ts'
const refund = (limit: number, days: number) =>
  ['export function refund(euros: number, days: number, second: string | null) {', `  if (euros > ${limit} && !second) throw new Error('second_person_needed')`, `  if (days > ${days}) throw new Error('too_late')`, '  return { euros, second }', '}', ''].join('\n')

const LIMIT = 'A refund above 500 euros needs a second person.'
const DAYS = 'A refund is possible for 14 days.'
const RULES = ['# Refunds', '', '## Behaviour and rules', '', `- REQ-REF-001: ${LIMIT}`, `- REQ-REF-002: ${DAYS}`, '- REQ-REF-003: A gift is paid back to the giver.', ''].join('\n')

const DEMAND = 'The auditors ask for a second person above 500 euros since the case of the double refund.'
const REASON = 'The auditors asked for it after a refund was paid twice.'

interface Asked {
  prompt: string
  /** The number of the first text of a kind. */
  text(what: string): string | undefined
}

/** What the prompt of a **Why?** holds; null for any other request. */
function whyAsked(body: unknown): Asked | null {
  const prompt = lastUserText(body)
  if (!prompt.includes('# Specs agent job: why is this rule as it is?')) return null
  return { prompt, text: (what) => new RegExp(`<untrusted_text number="(S\\d+)" what="${what}"`).exec(prompt)?.[1] }
}

const answered = (o: Record<string, unknown>) => `\`\`\`change-reason\n${JSON.stringify(o)}\n\`\`\`\n`

/** The organisation's shared AI connection, the default of every workspace. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { version: expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const ruleOf = (page: Page, ref: string) => page.locator(`[data-rule-ref="${ref}"]`)
const why = (page: Page, ref: string) => ruleOf(page, ref).locator('[data-rule-why]')
const part = (page: Page, ref: string) => ruleOf(page, ref).locator('[data-why]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test('DBR-3.2: Why? beside a rule: asked by keyboard, once for two pages; the reason with its words, pull request, commit and tickets; kept as a source; read again from the store; a Viewer; no reason; an invented one; axe; 320 px; the switch off', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  const held = gate()
  const asked: Asked[] = []
  const model = await scriptedModel((body) => {
    const job = whyAsked(body)
    if (!job) return undefined
    asked.push(job)
    if (job.prompt.includes('id="REQ-REF-001"')) {
      return { content: answered({ answer: 'reason', reason: REASON, source: job.text('a pull request'), quote: DEMAND, change: 'C1' }), holdUntil: held.promise }
    }
    // asked the first time it gives a reason that nobody wrote
    const invented = asked.filter((a) => a.prompt.includes('id="REQ-REF-002"')).length === 1
    return { content: answered(invented ? { answer: 'reason', reason: 'The law asks for 14 days.', source: 'S1', quote: 'The law asks for 14 days.', change: 'C1' } : { answer: 'no_reason', change: 'C1' }) }
  }, { reply: 'ok' })

  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const owner = clientOf(team)
  await shareConnection(team, model)
  const project = await createProject(team, { name: 'Refunds', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const jira = await ownJira(0, ['Anforderung'])
  const ticket = (await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, title: 'A second person for large refunds', type: 'Anforderung' })).key
  await copied(team, project.id, await connected(team, jira), jira, 1)

  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  const first = await fakeGithub.pushCommit(repo.fullName, { [FILE]: refund(1000, 14) }, 'Refunds')
  const title = 'Lower the limit for one person'
  const number = await fakeGithub.openPullRequest(repo.fullName, { title, head: 'limit', body: `${DEMAND}\n\n[${ticket}], as in OLD-77. Thanks to @mona-writes.` })
  const change = await fakeGithub.pushToPullRequest(repo.fullName, number, { [FILE]: refund(500, 14) }, 'Lower the limit\n\nCo-authored-by: Mona Writes <mona@writes.test>')
  await fakeGithub.changePullRequest(repo.fullName, number, 'comment', { body: 'Mona Writes has checked it with the shop.', login: 'mona-writes' })
  await fakeGithub.mergePullRequest(repo.fullName, number)

  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  await seedDocument(team, feature.id, RULES)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const names = clientOf(team, editor)
  for (const [anchor, line] of [['REQ-REF-001', 2], ['REQ-REF-002', 3]] as const) {
    await names.call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor, target: { kind: 'code', path: FILE, lineFrom: line, lineTo: line } } }, { idempotencyKey: randomUUID() })
  }
  const kept = async () => (await owner.call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })).items.filter((s) => s.kind === 'change')
  const open = async (page: Page) => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/features/refunds`, ready(page))
    await openPanel(page, 'feature-rules')
    await expect(page.locator('[data-rules="3"]')).toBeVisible()
  }

  await open(editor)
  await open(team.owner.page)
  await open(viewer)
  await expect(why(editor, 'REQ-REF-001')).toHaveAccessibleName(`Why is this rule as it is? REQ-REF-001 ${LIMIT}`)
  await expect(why(editor, 'REQ-REF-003'), 'no line of code is named for it').toHaveCount(0)
  // a Viewer finds that nobody asked, and asks nobody
  await why(viewer, 'REQ-REF-001').click()
  await expect(part(viewer, 'REQ-REF-001').locator('[data-why-not-asked]')).toHaveText(en('specs.rules.why.notAsked'))
  await expect(part(viewer, 'REQ-REF-001').getByRole('button')).toHaveCount(0)

  // by keyboard; the second page asks while the first question is at work
  await why(editor, 'REQ-REF-001').focus()
  await editor.keyboard.press('Enter')
  await expect(part(editor, 'REQ-REF-001')).toHaveAttribute('data-why', 'asking')
  await expect(why(editor, 'REQ-REF-001')).toHaveAttribute('aria-expanded', 'true')
  await expect(why(editor, 'REQ-REF-001')).toBeFocused()
  await expect(part(editor, 'REQ-REF-001').getByRole('status')).toHaveText(en('specs.rules.why.asking'))
  await expectNoSeriousViolations(editor, { include: '[data-rules]' })
  await why(team.owner.page, 'REQ-REF-001').click()
  await expect(part(team.owner.page, 'REQ-REF-001')).toHaveAttribute('data-why', 'asking')
  await expect.poll(() => asked.length, { message: 'the question reached the model', timeout: 300_000, intervals: [500] }).toBe(1)
  await editor.screenshot({ path: test.info().outputPath('why-asking.png') })

  // what the model reads: the change that the agent machine found, what was written about it, and no person
  const { prompt } = asked[0]!
  expect(prompt).toContain(`commit="${change.slice(0, 12)}"`)
  expect(prompt).toContain('A second person for large refunds')
  expect(prompt).toContain('has checked it with the shop.')
  expect(prompt).not.toMatch(/mona|writes|Fake GitHub/i)
  held.open()

  for (const page of [editor, team.owner.page]) {
    const answer = part(page, 'REQ-REF-001')
    await expect(answer).toHaveAttribute('data-why', 'answered', { timeout: 60_000 })
    await expect(answer.locator('[data-why-reason]')).toHaveText(REASON)
    await expect(answer.locator('[data-why-quote]')).toHaveText(DEMAND)
    await expect(answer.locator('[data-why-source="pull_request"]')).toContainText(`Pull request #${number}`)
    await expect(answer.locator('[data-why-source] a')).toHaveAttribute('href', new RegExp(`/${repo.fullName}/pull/${number}$`))
    await expect(answer.locator('[data-why-pull-request]'), 'it is named above').toHaveCount(0)
    await expect(answer.locator('[data-why-change]')).toHaveText(new RegExp(`^Changed on .+ in commit ${change.slice(0, 12)}`))
    await expect(answer.locator('[data-why-change] a')).toHaveAttribute('href', new RegExp(`/${repo.fullName}/commit/${change}$`))
    // the connected ticket system's opens there; of the other one there is only its key
    await expect(answer.locator(`[data-why-ticket="${ticket}"]`)).toContainText('A second person for large refunds')
    await expect(answer.locator(`[data-why-ticket="${ticket}"] a`)).toHaveAttribute('href', `${SITE}/browse/${ticket}`)
    await expect(answer.locator('[data-why-ticket="OLD-77"]')).toHaveText('OLD-77')
    await expect(answer.locator('[data-why-ticket="OLD-77"] a')).toHaveCount(0)
    await expect(answer.locator('[data-why-again]'), 'the answer is of today').toHaveCount(0)
    await expect(answer).not.toContainText(/mona|writes/i)
  }
  expect(asked, 'one question for the two pages').toHaveLength(1)
  const answer = part(editor, 'REQ-REF-001')
  await expect(why(editor, 'REQ-REF-001'), 'the focus stays while the answer comes').toBeFocused()
  await expect(answer.getByRole('status')).toHaveText(en('specs.rules.why.ready'))
  await expectNoSeriousViolations(editor, { include: '[data-rules]' })
  await editor.screenshot({ path: test.info().outputPath('why-answered.png') })
  await editor.setViewportSize({ width: 320, height: 700 })
  await openPanel(editor, 'feature-rules') // on the new screens a phone has it over the text, on a press
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await answer.scrollIntoViewIfNeeded()
  await editor.screenshot({ path: test.info().outputPath('why-320.png') })
  await editor.setViewportSize({ width: 1280, height: 800 })

  // Keep as source: two presses of each page are one source
  expect(await kept()).toEqual([])
  await answer.locator('[data-why-keep]').focus()
  await Promise.all([editor.locator('[data-why-keep]').dblclick(), team.owner.page.locator('[data-why-keep]').dblclick()])
  for (const page of [editor, team.owner.page]) await expect(part(page, 'REQ-REF-001').locator('[data-why-kept]')).toHaveText(en('specs.rules.why.kept'), { timeout: 15_000 })
  await expect(answer.locator('[data-why-keep]')).toHaveCount(0)
  const sources = await kept()
  expect(sources).toHaveLength(1)
  expect(sources[0]).toMatchObject({ anchor: 'REQ-REF-001', quote: DEMAND })
  await openPanel(editor, 'sources')
  const source = editor.locator(`[data-source="${sources[0]!.id}"]`)
  await expect(source).toContainText(`#${number} ${title}`)
  await expect(source).toContainText(DEMAND)
  await expect(source.locator(`a[href$="/pull/${number}"]`)).toHaveCount(1)
  await expectNoSeriousViolations(editor, { include: '[data-sources-panel]' })
  await editor.screenshot({ path: test.info().outputPath('why-source.png') })

  // the stored answer, at once, for the Editor after a reload and for the Viewer, who has nothing to press
  await open(editor)
  await why(editor, 'REQ-REF-001').click()
  await expect(answer.locator('[data-why-reason]')).toHaveText(REASON)
  await expect(answer.locator('[data-why-kept]')).toBeVisible()
  await open(viewer)
  await why(viewer, 'REQ-REF-001').click()
  await expect(part(viewer, 'REQ-REF-001').locator('[data-why-reason]')).toHaveText(REASON)
  await expect(part(viewer, 'REQ-REF-001').getByRole('button')).toHaveCount(0)
  const again = await names.call('specs.ruleWhy.ask', { params: { orgId, documentId: feature.id, ruleId: (await ruleOf(editor, 'REQ-REF-001').getAttribute('data-rule'))! } })
  expect([again.state, again.answer?.reason]).toEqual(['answered', REASON])
  expect(asked).toHaveLength(1)

  // nobody said why it is 14 days, and what the agent made up is not shown
  await why(editor, 'REQ-REF-002').click()
  const none = part(editor, 'REQ-REF-002')
  await expect(none.locator('[data-why-none="no_reason"]')).toHaveText(en('specs.rules.why.noReason'), { timeout: 300_000 })
  await expect(none.locator('[data-why-reason], [data-why-keep]')).toHaveCount(0)
  await expect(none).not.toContainText('law')
  await expect(none.locator('[data-why-change]')).toHaveText(new RegExp(`^Added on .+ in commit ${first.slice(0, 12)}`))
  expect(asked).toHaveLength(2)
  await expect(part(editor, 'REQ-REF-001'), 'the other answer stays open').toBeVisible()
  await editor.screenshot({ path: test.info().outputPath('why-no-reason.png') })

  // the button closes what it opened
  await why(editor, 'REQ-REF-002').click()
  await expect(none).toHaveCount(0)
  await expect(why(editor, 'REQ-REF-002')).toHaveAttribute('aria-expanded', 'false')

  team.people[EDITOR]!.consoleGuard.allow(/\/rules\/[^/]+\/why$/)
  await setFlag('specs.rule_why', '--deny-org', team.orgSlug)
  try {
    // a page that is still open says so; one that is opened has no button, and the source stays
    await why(editor, 'REQ-REF-002').click()
    await expect(ruleOf(editor, 'REQ-REF-002').locator('[data-why-problem="specs.rules.why.problem.off"]')).toContainText(en('specs.rules.why.problem.off'), { timeout: 15_000 })
    await open(editor)
    await expect(editor.locator('[data-rule-why]')).toHaveCount(0)
    expect(await kept()).toHaveLength(1)
  } finally {
    await setFlag('specs.rule_why', '--remove-deny-org', team.orgSlug)
  }
})
