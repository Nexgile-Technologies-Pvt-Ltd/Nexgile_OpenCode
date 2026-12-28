/**
 * KB-4's knowledge skills on the local stack with runner containers and the scripted model (a fresh organisation per
 * test, SPC-16's `specsTeam`): the platform side of what the built-in skills Meeting notes, Decision log and Release
 * notes do. The skills' text and rubrics are scored by the harness (`apps/platform-api/test/skill-harness/`); these
 * tests drive the real Ask the agent chat, its MCP tools in the runner and the web app.
 *
 * - Meeting notes: the agent proposes two work items, then a note whose action items link them as
 *   `[words](proposal:p1/n)`; a note linking a proposal that is not there is refused. The note's card says to create
 *   the work items first. Created in that order, the note is a note of the editor whose action items link the new
 *   work items' pages. axe on the card.
 * - Decision log: `read_knowledge_file` gives the log's document id; `suggest_spec_change` with `at: end` suggests the
 *   new entry after the last one (a replace at the end is refused), and the log does not change until Ana accepts it on
 *   the note's page; the earlier entries are then exactly as they were.
 * - Release notes: on a project with a repository on the fake GitHub, `list_done_work_items` lists the item done by
 *   its merged pull request with that pull request, the item set Done by hand with none, and not the item in progress.
 */
import type { Page } from '@playwright/test'
import type { Suggestion } from '@nexgile/platform-client'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, openDocument, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { row } from './support/knowledge-page.ts'
import { openPanel } from './support/side-panel.ts'
import { clientOf, expect, HAS_NEW_SCREENS, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()

async function ask(page: Page, text: string): Promise<void> {
  await chat(page).locator('[data-chat-question]').fill(text)
  await chat(page).locator('[data-chat-send]').click()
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

/** How many of the model's own messages with tool calls the request holds: the turn's step. */
function modelStep(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string; tool_calls?: unknown[] }> })?.messages ?? []
  return messages.filter(m => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
}

const tool = (body: unknown, name: string) => offeredToolName(body, new RegExp(`${name}$`))

async function pending(team: SpecsTeam, documentId: string): Promise<Suggestion[]> {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
}

async function chatPage(team: SpecsTeam, target: EditorSpec): Promise<Page> {
  const ana = team.people[ANA]!.page
  await openDocument(ana, team, target, 'requirements')
  await openPanel(ana, 'agent-chat')
  return ana
}

// ── Meeting notes ───────────────────────────────────────────────────────────

const MEETING_QUESTION = [
  'Write up the notes of the planning meeting of 15 December 2026:',
  'Priya: We open the beta on 12 January. Agreed?',
  'Tom: Agreed. I build the beta sign-up page by 22 December.',
  'Lena: I design the swap screen.',
].join('\n')
const NOTE_TITLE = 'Planning meeting 2026-12-15'
const meetingNote = (links: [string, string]) =>
  ['# Planning meeting 2026-12-15', '', '## Summary', '', 'The beta opens on 12 January 2027.', '', '## Decisions', '', '- The beta opens on 12 January 2027.', '', '## Open questions', '', 'None.', '', '## Action items', '', `- [Build the beta sign-up page](${links[0]}). Owner: Tom, by 22 December.`, `- [Design the swap screen 🎨](${links[1]}). Owner: Lena.`, ''].join('\n')

// ── Decision log ────────────────────────────────────────────────────────────

const LOG = ['# Decision log', '', '- **2026-11-20**: The greeting is in English only. (comment on the requirements)', '- **2026-12-02**: Names are trimmed before greeting. (Planning meeting 2026-12-02)', ''].join('\n')
const ENTRY = '- **2026-12-19**: We store the pantry in PostgreSQL, not SQLite. (this chat)'
const LOG_QUESTION = 'Log the decision of this chat in the decision log: we store the pantry in PostgreSQL, not SQLite.'

// ── Release notes ───────────────────────────────────────────────────────────

const RELEASE_QUESTION = 'Write the release notes of today.'

test.describe('KB-4: knowledge skills with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('Meeting notes: two work items, then a note linking them; the card says to create the items first; created in that order, the note links their pages', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    let projectKey = ''
    const results: string[] = []
    const model = await scriptedModel(body => {
      if (!lastUserText(body).includes('planning meeting of 15 December')) return undefined
      const step = modelStep(body)
      if (lastMessageRole(body) === 'user') {
        const read = tool(body, 'read_skill')
        return read ? { toolCalls: [{ name: read, arguments: { project: projectKey, skill: 'work-item-writing-rules' } }] } : { content: 'read_skill was not offered.' }
      }
      if (step === 1) {
        const propose = tool(body, 'propose_work_items')
        if (!propose) return { content: 'propose_work_items was not offered.' }
        return { toolCalls: [{ name: propose, arguments: { summary: 'The two action items of the planning meeting', items: [{ title: 'Beta sign-up page', purpose: 'Owner: Tom, by 22 December. From the planning meeting of 15 December 2026.', type: 'feature' }, { title: 'Swap screen design', purpose: 'Owner: Lena. From the planning meeting of 15 December 2026.', type: 'feature' }] } }] }
      }
      if (step === 2) {
        const propose = tool(body, 'propose_document')
        if (!propose) return { content: 'propose_document was not offered.' }
        // a link to a proposal the answer does not have is refused; then the note itself
        return { toolCalls: [{ name: propose, arguments: { type: 'note', title: 'Wrong links', markdown: meetingNote(['proposal:p7/1', 'proposal:p1/9']), summary: 'Wrong' } }] }
      }
      if (step === 3) {
        results.push(...toolResultTexts(body))
        return { toolCalls: [{ name: tool(body, 'propose_document')!, arguments: { type: 'note', title: NOTE_TITLE, markdown: meetingNote(['proposal:p1/1', 'proposal:p1/2']), summary: 'The notes of the planning meeting' } }] }
      }
      results.push(...toolResultTexts(body))
      return { content: 'I proposed two work items, then the note Planning meeting 2026-12-15: 1 decision, no open question and 2 action items. Create the work items first, then the note.' }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const target = await editorSpec(team, { [ANA]: 'editor' }, 'PAN')
    projectKey = target.project.key

    const ana = await chatPage(team, target)
    await ask(ana, MEETING_QUESTION)
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    expect(results.some(r => r.includes('names p7, which is not a work items proposal of this answer')), results.join('\n---\n')).toBe(true)

    // the cards: the work items, then the note with its line
    const items = answer(ana).locator('[data-proposal-kind="work_items"]')
    const note = answer(ana).locator('[data-proposal-kind="document"]')
    await expect(items).toHaveCount(1)
    await expect(note).toHaveCount(1)
    await expect(note.locator('[data-proposal-links]')).toHaveText(en('specs.agent.chat.proposal.noteLinksNote'))
    await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })

    // Create the work items, then the note
    await items.locator('[data-proposal-apply]').click()
    await expect(items.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    const made = (await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: {} })).items.map(i => [i.key, i.title])
    expect(made).toEqual(expect.arrayContaining([['PAN-1', 'Beta sign-up page'], ['PAN-2', 'Swap screen design']]))
    await note.locator('[data-proposal-apply]').click()
    await expect(note.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    await expect(note.locator('[data-proposal-links]')).toHaveCount(0)

    // a note of the editor, its action items linked to the items' pages
    const files = (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: {} })).items
    const file = files.find(f => f.name === NOTE_TITLE || f.name === `${NOTE_TITLE}.md`)
    expect(file, files.map(f => f.name).join(', ')).toBeDefined()
    expect(file!.documentId).not.toBeNull()
    const text = await storedMarkdown(team, file!.documentId!)
    const page = (key: string) => specsPaths.item(team.orgSlug, 'PAN', key)
    expect(text).toContain(`[Build the beta sign-up page (PAN-1)](${page('PAN-1')})`)
    expect(text).toContain(`[Design the swap screen 🎨 (PAN-2)](${page('PAN-2')})`)
    expect(text).not.toContain('proposal:')

    // Open it: the note in the editor, its link to the work item; before the new screens the project's knowledge, where it is opened
    await note.locator('[data-proposal-created]').click()
    await expect(ana).toHaveURL(new RegExp(HAS_NEW_SCREENS ? `/specs/PAN/knowledge/${file!.id}$` : '/specs/PAN/knowledge$'))
    if (!HAS_NEW_SCREENS) await row(ana, file!.name).locator('[data-knowledge-open]').click()
    await expect(ana.locator('[data-knowledge-note-page]')).toBeVisible({ timeout: 30_000 })
    const link = ana.locator(`[data-spec-editor-content] a[href="${page('PAN-1')}"]`)
    await expect(link).toHaveText('Build the beta sign-up page (PAN-1)')
  })

  test('Decision log: read_knowledge_file gives the log\'s document; the new entry is suggested after the last one, a replace at the end is refused, and the log changes only when Ana accepts', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    let fileId = ''
    let documentId = ''
    const results: string[] = []
    const model = await scriptedModel(body => {
      if (!lastUserText(body).includes(LOG_QUESTION)) return undefined
      const step = modelStep(body)
      if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: tool(body, 'read_knowledge_file')!, arguments: { fileId } }] }
      if (step === 1) {
        results.push(...toolResultTexts(body))
        const suggest = tool(body, 'suggest_spec_change')
        if (!suggest) return { content: 'suggest_spec_change was not offered.' }
        return {
          toolCalls: [
            { name: suggest, arguments: { document: documentId, kind: 'replace', at: 'end', text: ENTRY, note: 'Wrong' } },
            { name: suggest, arguments: { document: documentId, kind: 'insert', at: 'end', text: ENTRY, note: 'The decision of this chat' } },
          ],
        }
      }
      results.push(...toolResultTexts(body))
      return { content: `I suggested one entry at the end of the decision log: ${ENTRY}` }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const target = await editorSpec(team, { [ANA]: 'editor' }, 'DLG')
    const made = await clientOf(team).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: target.project.id }, body: { name: 'Decision log', markdown: LOG } })
    fileId = made.file.id
    documentId = made.file.documentId!
    expect(documentId).toBeTruthy()
    const before = await storedMarkdown(team, documentId)

    const ana = await chatPage(team, target)
    await ask(ana, LOG_QUESTION)
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    const joined = results.join('\n---\n')
    expect(joined).toContain(`This note is the document ${documentId}`)
    expect(joined).toContain('at: end goes with kind insert')
    expect(joined).toContain('Suggested an addition at the end to the knowledge document')

    // one suggestion of the agent, the log unchanged
    const list = await pending(team, documentId)
    expect(list.map(s => [s.source, s.kind])).toEqual([['agent', 'insert']])
    expect(await storedMarkdown(team, documentId)).toBe(before)

    // the answer's change list leads to the note, where Ana accepts it
    const change = answer(ana).locator(`[data-answer-change="${documentId}"] [data-answer-change-link]`)
    await expect(change).toHaveAttribute('href', new RegExp(`/specs/knowledge/${documentId}\\?chat=`))
    await change.click()
    await expect(ana.locator('[data-knowledge-note-page]')).toBeVisible({ timeout: 30_000 })
    // with the new screens the conversation stays open beside the note
    await openPanel(ana, 'suggestions')
    const card = ana.locator('[data-suggestion-source="agent"]')
    await expect(card).toHaveCount(1, { timeout: 30_000 })
    await expectNoSeriousViolations(ana)
    await card.locator('[data-suggestion-accept]').click()
    const after = await untilStored(team, documentId, md => md.includes('PostgreSQL'), 'the accepted entry')
    // the earlier entries exactly as they were, the new one after them
    expect(after.startsWith(before.trimEnd())).toBe(true)
    expect(after.trimEnd().endsWith(ENTRY.replace(/^- /, '').slice(-40))).toBe(true)
    expect(after.indexOf('2026-12-02')).toBeLessThan(after.indexOf('2026-12-19'))
  })

  test('Release notes: list_done_work_items lists the item its merged pull request made Done, with it, and the one set Done by hand without one; not the one in progress', async ({ browser, specsTeam, scriptedModel, fakeGithub, specsPrs, consoleGuard }) => {
    test.setTimeout(600_000)
    let projectKey = ''
    const results: string[] = []
    const today = new Date().toISOString().slice(0, 10)
    const model = await scriptedModel(body => {
      if (!lastUserText(body).includes(RELEASE_QUESTION)) return undefined
      if (lastMessageRole(body) === 'user') {
        const list = tool(body, 'list_done_work_items')
        return list ? { toolCalls: [{ name: list, arguments: { project: projectKey, from: today } }] } : { content: 'list_done_work_items was not offered.' }
      }
      results.push(...toolResultTexts(body))
      return { content: 'The release notes of today: one new change with its pull request, one other change without one.' }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const target = await editorSpec(team, { [ANA]: 'editor' }, 'RN')
    projectKey = target.project.key
    const owner = clientOf(team)
    const app = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
    const repo = app.repositories.find(r => r.fullName.endsWith('/specs-demo'))!
    await owner.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: target.project.id }, body: { gitRepositoryId: repo.id } })
    await owner.call('specs.drift.updateSettings', { params: { orgId: team.orgId, projectId: target.project.id }, body: { checks: 'off' } })
    const keys: string[] = []
    for (const title of ['Greet by name', 'Install guide', 'Shout flag']) keys.push((await owner.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title, status: 'ready' } })).key)
    const itemOf = (key: string) => owner.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
    const pr = await specsPrs.openPullRequest(repo.fullName, { title: `${keys[0]} Greet by name`, head: 'rn-1-greet' })
    // linked (and In review) first, as SPC-12's webhooks arrive in order; then merged, which makes it Done
    await expect.poll(async () => (await itemOf(keys[0]!)).links.filter(l => l.kind === 'pull_request').length, { timeout: 60_000 }).toBe(1)
    await specsPrs.mergePullRequest(repo.fullName, pr)
    await expect.poll(async () => (await owner.call('specs.workItems.get', { params: { orgId: team.orgId, key: keys[0]! }, query: {} })).status, { timeout: 60_000 }).toBe('done')
    const setStatus = async (key: string, status: 'done' | 'in_progress') => {
      const { version } = await owner.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
      await owner.call('specs.workItems.update', { params: { orgId: team.orgId, key }, body: { version, status } })
    }
    await setStatus(keys[1]!, 'done')
    await setStatus(keys[2]!, 'in_progress')

    const ana = await chatPage(team, target)
    await ask(ana, RELEASE_QUESTION)
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    // the tool's answer as the model reads it: one line an item, oldest first
    const listed = results.find(r => r.includes(`work items of ${projectKey} done from`)) ?? results.join('\n---\n')
    const lines = listed.split('\n').filter(l => l.startsWith('- **'))
    expect(lines, listed).toEqual([
      `- **${keys[0]}** Greet by name (done ${today}; ${repo.fullName}#${pr} merged ${today})`,
      `- **${keys[1]}** Install guide (done ${today}; no pull request)`,
    ])
    expect(listed).not.toContain(keys[2]!)
  })
})
