/**
 * RPO-13: the offer to keep the documents in step with the code, on the local stack with the fake GitHub.
 *
 * - The Design page's line (no runner needed): a design document links a file of the connected repository and no
 *   automation reads its pushes. An Editor reads one sentence; **Turn on** opens what the check does and costs, the same
 *   figures as the Recommended automation's own dialog (keyboard, axe, 320 px), before anything is spent; a Viewer sees
 *   nothing. **Not now** by the Owner takes it from the Editor's open page too, stays after a reload and is in the
 *   project's activity. In a second project the check's switch hides the offer, and one press turns the check on: the
 *   next push that changes the linked file starts a run. LRN-1: it is the line **Compare code and documents** then.
 * - The card (runner containers): a recovery run ends in Ana's chat with a design proposed. Nothing is offered while
 *   there is no document; once she created and accepted it, the card shows under that answer without a reload, also after
 *   a later answer. The report's tool said the check was off. **Turn on** by keyboard: the automation is on, as Ana.
 */
import type { Page } from '@playwright/test'
import { lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const usd = (amount: number) => `$${amount.toFixed(2)}`

const line = (page: Page) => page.locator('[data-drift-offer-line]')
const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`

/** A project with `repository` connected, Ana an Editor and Vic a Viewer of it. */
async function projectWith(team: SpecsTeam, key: string, repositoryId: string) {
  const project = await createProject(team, { name: `Drift ${key}`, key, visibility: 'organisation' })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repositoryId } })
  await addProjectMember(team, project.id, ANA, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  return project
}

/** A design document of the project that links `src/todo.ts`, its link stored. */
async function linkedDesign(team: SpecsTeam, projectId: string): Promise<void> {
  const client = clientOf(team)
  const doc = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name: 'todo', title: 'Todo service', scope: 'service' } })
  await seedDocument(team, doc.id, '# Todo service\n\nThe items are in [todo](/src/todo.ts).\n')
  // seeded text has no links stored until the document moves
  await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: doc.id }, body: { exportPath: '.nexgile/steering/design-todo-service.md' } })
  await expect.poll(async () => (await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: doc.id } })).items.map((l) => l.href), { timeout: 30_000, intervals: [500] }).toEqual(['/src/todo.ts'])
}

const specsDemo = async (team: SpecsTeam, fakeGithub: FakeGithubHelpers) => (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories.find((r) => r.fullName.endsWith('/specs-demo'))!

test("RPO-13: the Design page's line: what the check costs before it is turned on, by keyboard and at 320 px; a Viewer sees none; Not now holds for the project; the switch; Turn on, and the next push runs", async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const demo = await specsDemo(team, fakeGithub)
  const client = clientOf(team)
  const first = await projectWith(team, 'DLA', demo.id)
  await linkedDesign(team, first.id)
  const [ana, vic, owner] = [team.people[ANA]!.page, team.people[VIC]!.page, team.owner.page]

  await openShown(ana, team, `${designPage(team, 'DLA')}?view=text`, line(ana))
  await expect(line(ana)).toContainText(en('specs.automations.driftOffer.unchecked_one'))
  await expect(line(ana).locator('[data-drift-offer-terms]')).toHaveCount(0)
  // Turn on by keyboard shows the costs first: the Recommended automation's own figures
  const listed = (await client.call('specs.automations.recommended', { params: { orgId: team.orgId, projectId: first.id } })).items.find((e) => e.id === 'detect-code-drift')!.firstRun!
  await line(ana).locator('[data-drift-offer-open]').focus()
  await ana.keyboard.press('Enter')
  const terms = line(ana).locator('[data-drift-offer-terms]')
  await expect(terms).toBeFocused()
  await expect(terms).toContainText(demo.fullName)
  await expect(terms.locator('[data-drift-offer-cost]')).toContainText(en('specs.automations.recommended.firstRun.cost', { estimate: usd(listed.estimatedCostUsd), max: usd(listed.maxCostUsd) }))
  await expect(terms.locator('[data-drift-monthly-cost]')).toHaveText(en('specs.automations.recommended.firstRun.month', { runs: String(listed.monthlyRuns), cost: usd(listed.monthlyCostUsd) }))
  await expectNoSeriousViolations(ana)
  const size = ana.viewportSize()!
  await ana.setViewportSize({ width: 320, height: 800 })
  expect(await ana.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await ana.setViewportSize(size)
  await terms.focus()
  await ana.keyboard.press('Escape')
  await expect(terms).toHaveCount(0)
  await expect(line(ana).locator('[data-drift-offer-open]')).toBeFocused()

  // a Viewer's page has the document and no line
  await openShown(vic, team, `${designPage(team, 'DLA')}?view=text`, vic.locator('[data-design-doc="todo"]'))
  await expect(line(vic)).toHaveCount(0)

  // Not now by the Owner: said there, gone from Ana's open page, kept after a reload, in the project's activity
  await openShown(owner, team, `${designPage(team, 'DLA')}?view=text`, line(owner))
  await line(owner).locator('[data-drift-offer-not-now]').click()
  await expect(line(owner).locator('[data-drift-offer-hidden]')).toContainText(en('specs.automations.driftOffer.hidden_other', { count: 60 }))
  await expect(line(owner).locator('[data-drift-offer-outcome]')).toBeFocused()
  await expect(line(ana)).toHaveCount(0, { timeout: 20_000 })
  await reloadShown(owner, team, owner.locator('[data-design-doc="todo"]'))
  await expect(line(owner)).toHaveCount(0)
  await openShown(owner, team, specsPaths.project(team.orgSlug, 'DLA'), owner.getByText(/put off keeping the documents in step with the code/))
  expect((await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: first.id } })).items).toEqual([])

  // a second project has its own offer; the check's switch hides it
  const second = await projectWith(team, 'DLB', demo.id)
  await linkedDesign(team, second.id)
  await openShown(ana, team, `${designPage(team, 'DLB')}?view=text`, line(ana))
  await setFlag('specs.code_drift', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await reloadShown(ana, team, ana.locator('[data-design-doc="todo"]'))
      await expect(line(ana)).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000, intervals: [1_000] })
  } finally {
    await setFlag('specs.code_drift', '--remove-deny-org', team.orgSlug)
  }
  await expect(async () => {
    await reloadShown(ana, team, ana.locator('[data-design-doc="todo"]'))
    await expect(line(ana)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 60_000, intervals: [1_000] })

  // one press more turns it on, as Ana; the next push that changes the linked file starts a run
  await line(ana).locator('[data-drift-offer-open]').click()
  await line(ana).locator('[data-drift-offer-turn-on]').dblclick()
  await expect(line(ana).locator('[data-drift-offer-on="1"]')).toContainText(en('specs.automations.driftOffer.on', { repository: demo.fullName }))
  await expect(line(ana).locator('[data-drift-offer-outcome]')).toBeFocused()
  const { items } = await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: second.id } })
  expect(items.map((a) => [a.enabled, a.runAs?.userId, a.triggers?.[0]])).toEqual([[true, userIdOf(team, ANA), expect.objectContaining({ type: 'code_push', repositoryId: demo.id, linkedFilesOnly: true })]])
  await fakeGithub.pushCommit(demo.fullName, { 'src/todo.ts': 'export const LIMIT = 100\n' }, 'Change the todo code')
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: demo.fullName })).status).toBeLessThan(300)
  await expect
    .poll(async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: items[0]!.id }, query: { limit: 25 } })).items.map((r) => [r.triggerSummary?.type, r.skippedReason]), { timeout: 60_000, intervals: [1_000] })
    .toEqual([
      ['code_push', null],
      ['first_run', null],
    ])
  // its link opens the automation
  await line(ana).locator('[data-drift-offer-automation]').click()
  await expect(ana).toHaveURL(new RegExp(`/automations/${items[0]!.id}$`))
  await openShown(ana, team, `${designPage(team, 'DLB')}?view=text`, ana.locator('[data-design-doc="todo"]'))
  await expect(line(ana)).toHaveCount(0)

  // LRN-1: on the new screens it is the line Compare code and documents, on since Ana's press; the first project's is off
  await setNewScreens(team, true)
  const compare = ana.locator('[data-automation-line="compare"]')
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, 'DLB')}/automations`, compare)
  await expect(compare.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  await expect(compare.locator('[data-line-switched]')).toContainText('by Eddie Editor')
  await expect(compare.locator('[data-line-runs]')).toContainText('2 runs')
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, 'DLA')}/automations`, compare)
  await expect(compare.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
})

// ── the card, in the chat of a run ──────────────────────────────────────────

const END_RUN = 'Finish the reverse engineering of the to-do library.'
const LATER = 'Which file holds the items?'
const REPORT = 'Detect code drift is off for this project, so nothing compares these documents with the code yet.'
const DESIGN_TEXT = ['## Overview', '', 'How the to-do items are built.', '', '## Components', '', '- #[[file:src/todo.ts]]'].join('\n')

/** The scripted end of a run: the report step, a design proposed, the step done, the report. */
function endOfRun(key: string, results: string[]) {
  return (body: any) => {
    if (!lastUserText(body).includes(END_RUN)) return undefined
    const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
    const mine = messages.slice(messages.findLastIndex((m) => m?.role === 'user') + 1)
    const step = mine.filter((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
    const call = (name: string, args: Record<string, unknown>) => ({ name: offeredToolName(body, new RegExp(`__${name}$`))!, arguments: args })
    const state = (over: Record<string, unknown>) =>
      call('set_workflow_state', { project: key, workflow: 'reverse_engineering', state: { mode: 'autonomous', scope: { areas: [{ name: 'To-do items', paths: ['src'], files: 1 }], confirmed: true }, features: [{ name: 'To-do items', step: 'done' }], featureTreeConfirmed: true, ...over } })
    // a design is refused before its writing rules were read
    if (step === 0) return { toolCalls: [state({ step: 'report' }), call('read_skill', { project: key, skill: 'design-writing-rules' })] }
    if (step === 1) {
      results.push(...mine.filter((m) => m?.role === 'tool').map((m) => JSON.stringify(m.content)))
      return { toolCalls: [call('propose_document', { type: 'system_design', title: 'To-do items design', name: 'todo-design', scope: 'module', markdown: DESIGN_TEXT, summary: 'How the to-do items are built' })] }
    }
    if (step === 2) return { toolCalls: [state({ step: 'done', report: REPORT })] }
    return { content: `## What was written\n\nOne design document, proposed.\n\n## Kept in step with the code\n\n${REPORT}` }
  }
}

test.describe('RPO-13: the end of a recovery run, with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('no card before a document exists; once Ana created and accepted the design it stands under the answer the run ended in, also after a later answer; Turn on by keyboard', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(900_000)
    const results: string[] = []
    const model = await scriptedModel(endOfRun('DLC', results), { reply: 'They are in src/todo.ts.' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    for (const guard of [consoleGuard, ...Object.values(team.people).map((p) => p.consoleGuard)]) guard.allow('net::ERR_NETWORK_CHANGED')
    const client = clientOf(team)
    await client.call('ai.connections.create', {
      params: { orgId: team.orgId },
      body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
    })
    const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
    await client.call('ai.policy.put', {
      params: { orgId: team.orgId },
      body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
    })
    const demo = await specsDemo(team, fakeGithub)
    const project = await projectWith(team, 'DLC', demo.id)

    const ana = team.people[ANA]!.page
    const chat = ana.locator('[data-agent-chat]')
    const answers = chat.locator('[data-chat-message="agent"]')
    const card = chat.locator('[data-drift-offer-card]')
    const ask = async (text: string, nth: number) => {
      await chat.locator('[data-chat-question]').fill(text)
      await chat.locator('[data-chat-send]').click()
      await expect(answers).toHaveCount(nth, { timeout: 30_000 })
      await expect(answers.nth(nth - 1)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    }
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, 'DLC')}/ask`, chat.locator('[data-chat-question]'))
    await ask(END_RUN, 1)
    await expect(answers.first()).toContainText(REPORT)
    expect(results.join('\n'), 'the tool told the run that the check is off').toContain(`off for ${demo.fullName}`)
    // the design is only proposed: there is nothing to keep in step yet
    await expect(card).toHaveCount(0)

    // created and accepted: the card comes by itself, under that answer
    await expect(answers.first().locator('[data-proposal-kind="document"]')).toHaveCount(1)
    await answers.first().locator('[data-proposal-apply]').click()
    await expect(answers.first().locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    const asAna = clientOf(team, team.people[ANA]!)
    const design = (await client.call('specs.designDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items.find((d) => d.name === 'todo-design')!
    for (const s of (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: design.id }, query: { status: 'pending' } })).items) {
      await asAna.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: s.id } })
    }
    await expect(answers.first().locator('[data-drift-offer-card="offer"]')).toBeVisible({ timeout: 60_000 })
    await expect(card).toContainText(en('specs.automations.driftOffer.title'))
    await expect(card).toContainText(en('specs.automations.driftOffer.what_one', { repositories: demo.fullName }))
    await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })
    await ask(LATER, 2)
    await expect(answers.first().locator('[data-drift-offer-card="offer"]')).toBeVisible()
    await expect(answers.nth(1).locator('[data-drift-offer-card]')).toHaveCount(0)

    // another person's page has the offer on the Design page, not in a chat of theirs
    const owner = team.owner.page
    await openShown(owner, team, `${designPage(team, 'DLC')}?view=text`, line(owner))

    await card.locator('[data-drift-offer-turn-on]').focus()
    await ana.keyboard.press('Enter')
    await expect(card.locator('[data-drift-offer-on="1"]')).toContainText(en('specs.automations.driftOffer.on', { repository: demo.fullName }))
    await expect(card.locator('[data-drift-offer-first-check="started"]')).toBeVisible()
    await expect(card.locator('[data-drift-offer-outcome]')).toBeFocused()
    const { items } = await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: project.id } })
    expect(items.map((a) => [a.enabled, a.runAs?.userId])).toEqual([[true, userIdOf(team, ANA)]])
    await reloadShown(owner, team, owner.locator('[data-design-doc="todo-design"]'))
    await expect(line(owner)).toHaveCount(0)
  })
})
