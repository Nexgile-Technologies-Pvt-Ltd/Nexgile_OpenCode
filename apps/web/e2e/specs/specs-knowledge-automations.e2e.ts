/**
 * KB-5's knowledge automations on the local stack with runner containers and the scripted model (a fresh organisation,
 * SPC-16's `specsTeam`): the Recommended catalogue's **Release notes each Friday**, from Add to a Test run that
 * suggests the week's release notes at the end of the project's note "Release notes" (the story's acceptance
 * criterion), and the team accepting it.
 *
 * - The Automations page lists both knowledge entries (Weekly decision log, Release notes each Friday) with their
 *   Friday schedules; a project Viewer reads them without Add. axe.
 * - Ana (an Editor) adds Release notes each Friday: off, as her, with the entry's instructions, skill and tools.
 * - **Test** on its page (a schedule picks no record) runs it at once. Its first message carries the instructions and
 *   the project's copy of the skill, and says no record started it; the agent (scripted) finds the note with
 *   search_knowledge, reads it, lists the seven days' done items with list_done_work_items (an item done three days
 *   ago with its merged pull request and one done six days ago without one, not today's or the one done nine days
 *   ago) and suggests the section at the end. The run succeeds with nothing waiting (the suggestion is Allow).
 * - The note's page shows the suggestion as the automation's, marked Test run; the note is unchanged until Ana accepts
 *   it, then holds its earlier text exactly and the section after it. axe.
 *
 * The done items' days are moved back with the stack's own database login (`systemSql`, never printed), as the chat
 * history tests end answers: the API has no way to make an item Done in the past.
 */
import type { Suggestion } from '@nexgile/platform-client'
import { lastMessageRole, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { editorSpec, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, HAS_NEW_SCREENS, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const ENTRY = 'release-notes-each-friday'
const NAME = 'Release notes each Friday'
const NOTES = ['# Release notes', '', 'What changed, week by week.', '', '## 2026-11-27 to 2026-12-03', '', 'One work item was done.', '', '### Fixed', '', '- Blank names are greeted as "world". RNF-0, no pull request.', ''].join('\n')

const DAY = 86_400_000
/** A day of the stack's clock (UTC), `offset` days from today, as `2026-12-18`. */
const day = (offset: number) => new Date(Math.floor(Date.now() / DAY) * DAY + offset * DAY).toISOString().slice(0, 10)

const automationsPath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/automations`
const tool = (body: unknown, name: string) => offeredToolName(body, new RegExp(`${name}$`))

/** How many of the model's own messages with tool calls the request holds: the turn's step. */
function modelStep(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string; tool_calls?: unknown[] }> })?.messages ?? []
  return messages.filter(m => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
}


/** The organisation's shared AI connection to the scripted model (as specs-agent-chat.e2e.ts). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

/** Runner containers coming and going change Docker's networks under the pages (specs-agent-chat.e2e.ts). */
function allowNetworkChanges(team: SpecsTeam, ownerGuard: ConsoleGuard): void {
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
}

async function pending(team: SpecsTeam, documentId: string): Promise<Suggestion[]> {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
}

test.describe('KB-5: knowledge automations with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('Release notes each Friday: listed with the Weekly decision log (a Viewer without Add); Ana adds it, and Test suggests the seven days\' release notes at the end of the note, marked Test run; the note changes only when she accepts', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    const ids = { file: '', document: '' }
    let projectKey = ''
    const results: string[] = []
    let asked = ''
    let turns = 0
    const from = day(-7)
    const to = day(-1)
    let section = ''
    const model = await scriptedModel(body => {
      // the run's chat: its first message names the automation (the request's text as JSON, quotes escaped)
      const all = JSON.stringify((body as { messages?: unknown[] })?.messages ?? [])
      if (!all.includes(NAME)) return undefined
      const step = modelStep(body)
      if (lastMessageRole(body) === 'user') {
        asked = all
        turns++
        const search = tool(body, 'search_knowledge')
        return search ? { toolCalls: [{ name: search, arguments: { project: projectKey, query: 'Release notes' } }] } : { content: 'search_knowledge was not offered.' }
      }
      results.push(...toolResultTexts(body))
      if (step === 1) return { toolCalls: [{ name: tool(body, 'read_knowledge_file')!, arguments: { fileId: ids.file } }] }
      if (step === 2) return { toolCalls: [{ name: tool(body, 'list_done_work_items')!, arguments: { project: projectKey, from, to } }] }
      if (step === 3) {
        const suggest = tool(body, 'suggest_spec_change')
        if (!suggest) return { content: 'suggest_spec_change was not offered.' }
        return { toolCalls: [{ name: suggest, arguments: { document: ids.document, kind: 'insert', at: 'end', text: section, note: `Release notes from ${from} to ${to}` } }] }
      }
      return { content: `I suggested the release notes from ${from} to ${to} at the end of the note Release notes: one new change and one other change.` }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const target = await editorSpec(team, { [ANA]: 'editor', [VIC]: 'viewer' }, 'RNF')
    projectKey = target.project.key
    const owner = clientOf(team)
    const params = { orgId: team.orgId, projectId: target.project.id }
    const made = await owner.call('specs.knowledge.project.createNote', { params, body: { name: 'Release notes', markdown: NOTES } })
    ids.file = made.file.id
    ids.document = made.file.documentId!
    expect(ids.document).toBeTruthy()

    // four items made Done: three days ago (with its merged pull request), six days ago, nine days ago and today
    const item = async (title: string, type: 'feature' | 'docs' | 'bug', daysAgo: number) => {
      const created = await owner.call('specs.workItems.create', { params, body: { title, type, status: 'done' } })
      await systemSql([`update work_item_events set at = now() - interval '${daysAgo} days' where item_id = ${literal(created.id)} and field = 'created'`])
      return created
    }
    const greet = await item('Greet people by name 👋', 'feature', 3)
    const guide = await item('Install guide', 'docs', 6)
    await item('Done nine days ago', 'bug', 9)
    await item('Done today', 'feature', 0)
    const ref = { repo: 'acme/hello', number: 12, url: 'https://github.com/acme/hello/pull/12', title: 'Greet by name', state: 'merged', mergedAt: new Date(Date.now() - 3 * DAY).toISOString() }
    await systemSql([
      `insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_by)
       values (gen_random_uuid(), ${literal(team.orgId)}, ${literal(target.project.id)}, ${literal(greet.id)}, 'pull_request', ${literal(JSON.stringify(ref))}::jsonb, 'manual', ${literal(team.owner.userId)})`,
    ])
    section = [`## ${from} to ${to}`, '', 'Two work items were done.', '', '### New', '', `- People are greeted by name. ${greet.key}, acme/hello#12.`, '', '### Other changes', '', `- An install guide. ${guide.key}, no pull request.`].join('\n')

    // a Viewer reads both knowledge entries, without Add; with the new screens the weekly notes are a line of **From idea to live code**
    const vic = team.people[VIC]!.page
    await vic.goto(automationsPath(team.orgSlug, projectKey))
    const vicSection = vic.locator('[data-recommended-section]')
    await expect(vicSection.locator('[data-recommended="weekly-decision-log"]')).toBeVisible({ timeout: 30_000 })
    await expect(vic.locator(HAS_NEW_SCREENS ? '[data-automation-line="weekly"]' : `[data-recommended="${ENTRY}"]`)).toBeVisible()
    await expect(vicSection.locator(`[data-recommended="${ENTRY}"]`)).toHaveCount(HAS_NEW_SCREENS ? 0 : 1)
    await expect(vic.locator('[data-recommended-add], [data-line-switch]:not([aria-disabled="true"])')).toHaveCount(0)

    // Ana adds it from Recommended
    const ana = team.people[ANA]!.page
    await ana.goto(automationsPath(team.orgSlug, projectKey))
    await expect(ana.locator('[data-recommended="weekly-decision-log"] [data-recommended-trigger]')).toContainText('Every Fri at 15:00 (UTC)', { timeout: 30_000 })
    await expect(ana.locator('[data-recommended-section]')).toContainText(en('specs.automations.recommended.intro'))
    await expectNoSeriousViolations(ana, { include: '[data-recommended-section]' })
    if (HAS_NEW_SCREENS) {
      // the switch of the line also starts a first run, which specs-automation-lines.e2e.ts looks at; here a Test is to be the only one
      await expect(ana.locator('[data-automation-line="weekly"] [data-line-switch]')).toBeVisible()
      await clientOf(team, team.people[ANA]!).call('specs.automations.addRecommended', { params: { ...params, entryId: ENTRY }, body: {} })
    } else {
      const card = ana.locator(`[data-recommended="${ENTRY}"]`)
      await expect(card.locator('[data-recommended-name]')).toHaveText(NAME)
      await expect(card.locator('[data-recommended-trigger]')).toContainText('Every Fri at 16:00 (UTC)')
      await expect(card.locator('[data-recommended-trigger]')).toContainText('release-notes')
      await card.locator('[data-recommended-add]').click()
      await expect(ana.locator('[data-recommended-added-status]')).toContainText(en('specs.automations.recommended.addedOff', { name: NAME }), { timeout: 30_000 })
      await expect(card.locator('[data-recommended-added-automation]')).toHaveCount(1)
      await expect(card.locator('[data-recommended-add]')).toHaveCount(0)
    }
    const listed = await owner.call('specs.automations.list', { params })
    const automation = listed.items.find(a => a.name === NAME)!
    expect(automation).toMatchObject({ enabled: false, runAs: { userId: team.people[ANA]!.userId }, trigger: { type: 'schedule', cron: '0 16 * * 5', timezone: 'UTC' }, action: { type: 'agent_prompt', skill: 'release-notes', tools: { suggest_spec_change: 'allow', comment_on_document: 'deny', add_comment: 'deny' } } })

    // Test on its page: a schedule picks no record; it runs at once, while the automation is off
    await ana.goto(`${automationsPath(team.orgSlug, projectKey)}/${automation.id}`)
    const tester = ana.locator('[data-automation-test]')
    await expect(tester.locator('[data-automation-test-no-record]')).toBeVisible({ timeout: 30_000 })
    await tester.locator('[data-automation-test-run]').click()
    await expect(tester.locator('[data-automation-test-started]')).toBeVisible({ timeout: 30_000 })
    let runId = ''
    await expect(async () => {
      const runs = await owner.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: automation.id }, query: { limit: 25 } })
      expect(runs.items.map(r => [r.status, r.test])).toEqual([['succeeded', true]])
      runId = runs.items[0]!.id
    }).toPass({ timeout: 600_000, intervals: [3_000] })
    expect(turns, 'the run reached the model once').toBe(1)

    // its first message: the instructions, the project's copy of the skill, no record, a Test
    expect(asked).toContain('Write the release notes of the last seven days and suggest them at the end of this project')
    expect(asked).toContain('This run was started on its schedule: no record started it.')
    expect(asked).toContain('as if its time had come')
    expect(asked).toContain('Settle the range')
    expect(asked).not.toContain('Read the record')
    const joined = results.join('\n---\n')
    // search_knowledge found the note; read_knowledge_file gave its document
    expect(joined).toContain(ids.file)
    expect(joined).toContain(`This note is the document ${ids.document}`)
    // the seven days' items, oldest first, with their pull requests; not today's, not nine days ago
    const lines = (results.find(r => r.includes(`work items of ${projectKey} done from`)) ?? joined).split('\n').filter(l => l.startsWith('- **'))
    expect(lines).toEqual([
      `- **${guide.key}** Install guide (done ${day(-6)}; no pull request)`,
      `- **${greet.key}** Greet people by name 👋 (done ${day(-3)}; acme/hello#12 merged ${day(-3)})`,
    ])

    // one suggestion, the automation's, marked Test run; nothing waits; the note as it was
    const list = await pending(team, ids.document)
    expect(list.map(s => [s.source, s.kind, s.sourceRef.automationName, s.sourceRef.testRun])).toEqual([['automation', 'insert', NAME, true]])
    expect(await storedMarkdown(team, ids.document)).toBe(NOTES)
    const run = await owner.call('specs.automations.run', { params: { orgId: team.orgId, runId } })
    expect(run.run.test).toBe(true)
    expect(run.pendingCalls).toEqual([])

    // the note's page: the suggestion says the automation and Test run; Ana accepts it
    await ana.goto(`/o/${team.orgSlug}/specs/knowledge/${ids.document}`)
    await expect(ana.locator('[data-knowledge-note-page]')).toBeVisible({ timeout: 30_000 })
    await openPanel(ana, 'suggestions')
    const suggestion = ana.locator('[data-suggestion-source="automation"]')
    await expect(suggestion).toHaveCount(1, { timeout: 30_000 })
    await expect(suggestion).toContainText(en('specs.suggestions.source.testRunNamed', { name: NAME }))
    await expectNoSeriousViolations(ana)
    await suggestion.locator('[data-suggestion-accept]').click()
    const after = await untilStored(team, ids.document, md => md.includes(greet.key), 'the accepted section')
    expect(after.startsWith(NOTES.trimEnd())).toBe(true)
    expect(after.indexOf('## 2026-11-27 to 2026-12-03')).toBeLessThan(after.indexOf(`## ${from} to ${to}`))
    expect(after).toContain(`${guide.key}, no pull request.`)
  })
})
