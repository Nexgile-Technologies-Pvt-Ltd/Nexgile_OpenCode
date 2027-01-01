/**
 * SAG-04's Automations pages on the local stack with runner containers (the agent job runs in the project's agent
 * workspace: `NEXGILE_DEV_RUNNERS=provider`; skipped without them). A fresh organisation per test (SPC-16's
 * `specsTeam`), whose shared AI connection (WEB-17, every workspace, the default) is a scripted model that answers a
 * refine job with the design document and one more paragraph:
 *
 * - The owner opens the project's Automations tab (empty), presses New automation and, in the editor, goes through
 *   every trigger and action type (axe on each), then saves a work item status automation from Ready to In progress
 *   whose action is Refine on the spec's design document.
 * - A work item made through `@nexgile/platform-client` moves from Ready to In progress: the run shows in the history
 *   at once (no clock is advanced) and Succeeded; its page says what started it and what it was allowed (axe); the
 *   design document's suggestion is the automation's ("Automation" with its name, by the person it runs as). A move
 *   from Ready to Blocked starts nothing.
 * - Settings → Automations: Pause all automations (asked once more), the banner on the Automations pages (axe), then
 *   Resume removes it.
 *
 * SYNC-1.1, without runner containers, on the fake GitHub: a code push automation saved with "Only pushes that change a
 * linked file" (ticked by keyboard, its hint tied to it, axe, the form at 320 px), whose summary says so; a push that
 * changes no linked file is skipped at once with its reason on the automation's page, and one that changes the file a
 * design document links is queued.
 *
 * - AUTO-1 (#780, AUTO-1.3): the owner makes "On document edited: review the design" in the editor (Run the agent with
 *   a prompt, its instructions, the project's copy of the Review design skill (GRN-4.2), `comment_on_document` set to
 *   Allow and `suggest_spec_change` left at Confirm; axe on the tool table). An edit of the design (a paragraph written
 *   from outside the page) fires it once the 5 quiet minutes pass. The scripted model gets the skill in the run's first
 *   message and, in the run's chat, leaves a Gap finding on the design and asks to suggest a change: the comment is the
 *   automation's (**Automation "<name>" (runs as <person>)** in the design's comments panel, axe) and the run waits. The run page lists the call (axe), the
 *   owner presses **Approve**: the suggestion is made as the automation's and the run goes on to Succeeded. The run's
 *   conversation opens from the run page; **Continue** opens it on the Agent page, marked as the automation's, where
 *   the owner asks one more question and gets the answer. Then the owner sets `comment_on_document` to Deny and presses
 *   **Run now**: the tool is not offered to the model, the run makes no comment, its conversation names the tool as not
 *   allowed, and its waiting suggestion, rejected with a note, makes nothing.
 *
 * AUTO-2.2 (#786), without runner containers: entries written to the development catalogue folder
 * (`infra/.data/dev-recommended-automations/`, ids of this run only, removed after it) show under **Recommended** on the
 * project's Automations page; one whose skill does not ship does not. The owner adds the design review entry (Add pressed
 * twice at once makes one automation, off, as the owner, with the entry's action and restrictions; the API refuses a
 * second) and the code push entry once for each of two repositories (before one is connected it asks for one). The
 * entry's version rises: **Update available** in the list; on the automation's page **Review the update** lists what
 * changes, warns of a form change not saved; the version rises again while the owner looks, so Update to version 2 is
 * refused and the review shows 3; the update keeps the name, trigger and restrictions. Turned on, it stays on. A
 * Viewer sees the entries and the notice with no Add and no Review. The entry no longer offered: the update is refused
 * and the automation keeps working. Axe on each step.
 *
 * LRN-3 (#1932): with runner containers a finding that the owner calls "not a problem" in a run's chat is noted with its run, and the
 * next run does not ask again; without them the section Notes on the automation's page, as people use it.
 *
 * Each run prints `[sag-04]`, `[auto-1]` and `[auto-2]` lines with what it measured (for the issues' closing comments).
 */
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES, AGENT_PROMPT_PROGRAMME_TOOL_NAMES, AGENT_PROMPT_READ_TOOL_NAMES, AGENT_PROMPT_WRITE_TOOL_NAMES, AUTOMATION_TRIGGER_TYPES, type Suggestion } from '@nexgile/platform-client'
import { lastMessageRole, lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { REPO_ROOT } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, seedDocument, writeFromOutside } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { expectOpenTab } from './support/project-tabs.ts'
import { openPanel } from './support/side-panel.ts'

/** The empty list names the button that makes the first one. */
const NONE_YET = en('specs.automations.home.othersEmpty')

/** A connection key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const NAME = 'Refine the design when work starts'

const DESIGN = ['# Design Document', '', '## Overview', '', 'Sessions end after a period of inactivity.', ''].join('\n')
/** The agent's design: the document as it was, and one more paragraph (one suggestion). */
const REFINED = [DESIGN.trimEnd(), '', 'An idle session ends after 15 minutes; the next request answers 401.', ''].join('\n')
const fenced = (markdown: string) => `Here is the document.\n\n\`\`\`\`markdown\n${markdown}\`\`\`\`\n`

const automationsPath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/automations`
/** One automation on the page of its project, among the other ones below **From idea to live code**. */
const rowOf = (page: Page, id: string) => page.locator(`[data-automation-others] [data-row="${id}"]`)
const ROW_NAME = '[data-row-stop="name"]'
const field = (page: Page, name: string) => page.locator(`[data-automation-field="${name}"]`)

/** The organisation's shared AI connection to the scripted model, the default for every workspace (as SAG-01's e2e). */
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

async function pending(team: SpecsTeam, documentId: string): Promise<Suggestion[]> {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
}

test.describe('automations with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a work item status automation refines the design as its run-as person; Pause all shows the banner; axe on every page', async ({ browser, specsTeam, scriptedModel }) => {
    // a cold agent workspace starts its runner container first
    test.setTimeout(480_000)
    let jobs = 0
    const model = await scriptedModel(body => {
      if (!lastUserText(body).includes('# Specs agent job')) return undefined
      jobs++
      return { content: fenced(REFINED) }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [])
    await shareConnection(team, model)
    const project = await createProject(team, { name: 'Automations demo', key: 'AU' })
    // a Quick spec: a Requirements-First one keeps its design from the agent until the requirements are approved (409
    // phase_gate, so the run failed)
    const spec = await createSpec(team, project.id, { name: 'Session timeout', type: 'feature', flow: 'quick' })
    const design = spec.documents.find(d => d.kind === 'design')!
    await seedDocument(team, design.id, DESIGN)
    const page = team.owner.page

    // the empty list
    await page.goto(automationsPath(team.orgSlug, project.key))
    await expectOpenTab(page, 'automations')
    await expect(page.locator('[data-automations-empty]')).toHaveText(NONE_YET)
    await expectNoSeriousViolations(page)

    // the editor, with each trigger and each action type
    await page.locator('[data-automation-new]').click()
    await expect(page.locator('[data-automation-form]')).toBeVisible()
    for (const type of AUTOMATION_TRIGGER_TYPES) {
      await field(page, 'triggerType').selectOption(type)
      await expectNoSeriousViolations(page)
    }
    for (const type of ['cloud_task', 'webhook', 'agent_job']) {
      await field(page, 'actionType').selectOption(type)
      await expectNoSeriousViolations(page)
    }
    // a problem is named under its field, tied to it
    await page.locator('[data-automation-save]').click()
    await expect(field(page, 'name')).toHaveAttribute('aria-invalid', 'true')
    await expect(field(page, 'name')).toHaveAttribute('aria-describedby', /-error/)
    await expectNoSeriousViolations(page)

    // Ready → In progress, Refine on the spec's design
    await field(page, 'name').fill(NAME)
    await field(page, 'triggerType').selectOption('work_item_status')
    await field(page, 'statusFrom').getByLabel(en('specs.workItems.status.ready'), { exact: true }).check()
    await expect(field(page, 'statusTo').getByLabel(en('specs.workItems.status.inProgress'), { exact: true })).toBeChecked()
    await field(page, 'jobKind').selectOption('refine')
    await field(page, 'jobSpecId').selectOption(spec.id)
    await field(page, 'target').selectOption('design')
    await page.locator('[data-automation-save]').click()
    await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
    const automationId = page.url().split('/').at(-1)!
    await expect(page.locator('[data-automation-summary]')).toHaveText(en('specs.automations.trigger.workItemStatusFrom', { from: en('specs.workItems.status.ready'), to: en('specs.workItems.status.inProgress') }))
    await expect(page.locator('[data-automation-run-as]')).toContainText(en('specs.automations.detail.runAs', { person: '' }).trim())

    // a work item through the platform client: Ready → Blocked starts nothing, Ready → In progress one run
    const client = clientOf(team)
    const blocked = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Blocked item', specId: spec.id, status: 'ready' } })
    await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: blocked.key }, body: { version: blocked.version, status: 'blocked', blockedReason: 'Waiting on design' } })
    const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Idle timeout', specId: spec.id, status: 'ready' } })
    const movedAt = Date.now()
    await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { version: item.version, status: 'in_progress' } })

    // the run shows in the history (the page reads it again every 5 s while it is going), then Succeeded. Its row is
    // awaited through the API and the page loaded once: a reload every second cut the page's lazy routes off half-way
    // ("Failed to fetch dynamically imported module", which the console guard refuses)
    await expect.poll(async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })).items.length, { timeout: 60_000, intervals: [1_000] }).toBe(1)
    const queuedMs = Date.now() - movedAt
    await page.reload()
    await expect(page.locator('[data-automation-run]')).toHaveCount(1)
    const run = page.locator('[data-automation-run]').first()
    await expect(run.locator('[data-run-status]')).toHaveAttribute('data-run-status', 'succeeded', { timeout: 360_000 })
    const succeededMs = Date.now() - movedAt
    expect(jobs, 'the agent job reached the model once').toBe(1)
    await expect(run).toContainText(en('specs.automations.runs.byTrigger'))
    await expectNoSeriousViolations(page)
    const runs = await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })
    expect(runs.items.map(r => r.status)).toEqual(['succeeded'])

    // the run's page: what started it, what it was allowed, the job and its document
    await run.locator('[data-automation-run-link]').click()
    await expect(page.locator('[data-automation-run-page]')).toBeVisible()
    await expect(page.locator('[data-run-field="fired"]')).toContainText(en('specs.automations.run.firedStatusFrom', { from: en('specs.workItems.status.ready'), to: en('specs.workItems.status.inProgress') }))
    await expect(page.locator('[data-run-permissions]')).toContainText(en('specs.automations.run.permRole'))
    await expect(page.locator('[data-run-job-link]')).toHaveAttribute('href', specsPaths.spec(team.orgSlug, project.key, spec.slug, 'design'))
    await expectNoSeriousViolations(page)

    // the design's suggestion is the automation's, by the person it runs as (the owner, who made it)
    const suggestions = await pending(team, design.id)
    expect(suggestions.length).toBe(1)
    expect(suggestions[0]).toMatchObject({ source: 'automation', authorUserId: team.owner.userId, sourceRef: { automationId, automationName: NAME } })
    await page.locator('[data-run-job-link]').click()
    await openPanel(page, 'suggestions')
    const marked = page.locator('[data-suggestion-source="automation"]')
    await expect(marked).toHaveCount(1, { timeout: 10_000 })
    await expect(marked.locator('[data-source-badge="automation"]')).toHaveText(`${en('specs.suggestions.badge.automation')}${NAME}`)
    await expect(marked.locator('[data-suggestion-author]')).toHaveText(suggestions[0]!.authorName!)

    // Pause all automations, the banner, Resume
    await page.goto(`/o/${encodeURIComponent(team.orgSlug)}/settings/automations`)
    await expect(page.locator('[data-org-automations="running"]')).toBeVisible()
    await page.locator('[data-org-automations-pause]').click()
    await page.locator('[data-org-automations-pause-confirm]').click()
    await expect(page.locator('[data-org-automations="paused"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.goto(automationsPath(team.orgSlug, project.key))
    await expect(page.locator('[data-automations-paused]')).toBeVisible()
    await expect(page.locator('[data-automation-state]')).toHaveAttribute('data-automation-state', 'org_paused')
    await expectNoSeriousViolations(page)
    await page.locator('[data-automations-paused-settings]').click()
    await page.locator('[data-org-automations-resume]').click()
    await expect(page.locator('[data-org-automations="running"]')).toBeVisible()
    await page.goto(automationsPath(team.orgSlug, project.key))
    await expect(page.locator('[data-automation-state]')).toHaveAttribute('data-automation-state', 'active')
    await expect(page.locator('[data-automations-paused]')).toHaveCount(0)

    console.log(`[sag-04] e2e: the run was in the history ${queuedMs} ms after the move and succeeded ${succeededMs} ms after it`)
  })

  test('AUTO-1: an agent prompt automation comments on the edited design as the automation; its Confirm call waits on the run page, Approve makes it; the owner continues the conversation; with the comment tool on Deny a run makes no comment and says so, Reject makes nothing; axe', async ({ browser, specsTeam, scriptedModel }) => {
    // a cold agent workspace starts its runner container, and the edit fires once the 5 quiet minutes pass
    test.setTimeout(1_080_000)
    const AP_NAME = 'On document edited: review the design'
    const COMMENT = 'Gap: The design does not say what an idle session answers. Name the status code.'
    const ASKED = 'Which part of the design is still open?'
    const ANSWERED = 'The idle timeout section still needs its status code.'
    // the line of a run's first message that names its tools on Deny (apps/platform-api/src/automations/agent-prompt.ts)
    const DENIED_LINE = 'These tools are not allowed in this automation'
    const DENIED_ANSWER = 'comment_on_document is not allowed in this automation, so I made no comment. One suggestion waits for a person.'
    const ids = { design: '' }
    const keys = { project: '' }
    let commentTool: string | undefined
    let suggestTool: string | undefined
    let turns = 0
    let skillInFirstMessage = false
    let deniedTurns = 0
    let offeredWhenDenied: string | undefined
    const model = await scriptedModel(body => {
      const all = JSON.stringify(body?.messages ?? [])
      if (!all.includes(AP_NAME)) return undefined
      const last = lastUserText(body)
      // the owner's own question in the run's chat, afterwards
      if (last.includes(ASKED)) return { content: ANSWERED }
      // the second run, with comment_on_document on Deny: its first message names the tool, which is not offered
      const denied = all.includes(DENIED_LINE)
      // the run goes on once the waiting call was decided
      if (last.includes('were decided')) return { content: denied ? 'The suggestion was rejected. The review is done.' : 'The suggestion was made. The review is done.' }
      if (denied) {
        // the tools' names are this chat's own (the first run's were another chat's)
        const suggestHere = offeredToolName(body, /suggest_spec_change$/)
        const readSkill = offeredToolName(body, /read_skill$/)
        if (!suggestHere || !readSkill) return undefined
        // SSK-2.2: Run now has no document in the chat's context, so the answer reads the design writing rules itself
        // before its suggestion is kept for a person
        const results = (Array.isArray(body?.messages) ? body.messages : []).filter((m: { role?: string }) => m?.role === 'tool').length
        if (lastMessageRole(body) === 'user') {
          offeredWhenDenied = offeredToolName(body, /comment_on_document$/) ?? 'not offered'
          deniedTurns++
          return { toolCalls: [{ name: readSkill, arguments: { project: keys.project, skill: 'design-writing-rules' } }] }
        }
        if (lastMessageRole(body) === 'tool' && results === 1) {
          return {
            toolCalls: [{ name: suggestHere, arguments: { document: ids.design, kind: 'replace', quote: { exact: 'Locked accounts unlock after an hour.' }, text: 'Locked accounts unlock after 30 minutes.', note: 'An hour is long for a locked account.', requestId: 'auto1-suggest-2' } }],
          }
        }
      }
      if (lastMessageRole(body) === 'tool') return { content: denied ? DENIED_ANSWER : 'I commented on the design and asked to suggest one change; it waits for a person.' }
      if (denied) return undefined
      commentTool ??= offeredToolName(body, /comment_on_document$/)
      suggestTool ??= offeredToolName(body, /suggest_spec_change$/)
      if (lastMessageRole(body) !== 'user' || !commentTool || !suggestTool || !ids.design) return undefined
      turns++
      // the run's first message carries the project's copy of Review design (its text, not its front matter)
      skillInFirstMessage = last.includes('The instructions follow the project\'s skill "review-design".') && last.includes('# Review design') && !last.includes('name: review-design')
      return {
        toolCalls: [
          { name: commentTool, arguments: { document: ids.design, body: COMMENT, requestId: 'auto1-comment-1' } },
          { name: suggestTool, arguments: { document: ids.design, kind: 'replace', quote: { exact: 'Sessions end after a period of inactivity.' }, text: 'Sessions end after 15 minutes of inactivity.', note: 'The design names no period.', requestId: 'auto1-suggest-1' } },
        ],
      }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [])
    await shareConnection(team, model)
    const target = await editorSpec(team, {}, 'AP')
    const project = target.project
    keys.project = project.key
    ids.design = target.documents.design!
    await seedDocument(team, ids.design, DESIGN)
    const page = team.owner.page

    // the editor: Run the agent with a prompt
    await openShown(page, team, `${automationsPath(team.orgSlug, project.key)}/new`, page.locator('[data-automation-form]'))
    await field(page, 'name').fill(AP_NAME)
    await field(page, 'triggerType').selectOption('document_edited')
    await field(page, 'kinds').getByLabel(en('specs.automations.documentKind.design'), { exact: true }).check()
    await field(page, 'quietMinutes').fill('5')
    await field(page, 'actionType').selectOption('agent_prompt')
    await expect(page.locator('[data-agent-tool]')).toHaveCount(AGENT_PROMPT_READ_TOOL_NAMES.length + AGENT_PROMPT_WRITE_TOOL_NAMES.length - AGENT_PROMPT_PROGRAMME_TOOL_NAMES.length)
    await expect(page.locator('[data-agent-tools-group="writes"] [data-agent-tool-policy="confirm"]')).toHaveCount(AGENT_PROMPT_WRITE_TOOL_NAMES.length - AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES.length)
    await field(page, 'agentInstructions').fill('Review the design that was edited. Comment on what is missing, and suggest the change it needs.')
    await field(page, 'agentSkill').selectOption('review-design')
    await page.locator('[data-agent-tool="comment_on_document"] [data-agent-tool-option="allow"]').check()
    await expectNoSeriousViolations(page)
    await page.locator('[data-automation-save]').click()
    await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
    const automationId = page.url().split('/').at(-1)!
    const client = clientOf(team)
    const saved = await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId } })
    // DFT-2: the form showed Confirm for a difference, which without a word of its own would follow the comments
    expect(saved.automation.action).toEqual({ type: 'agent_prompt', instructions: 'Review the design that was edited. Comment on what is missing, and suggest the change it needs.', tools: { comment_on_document: 'allow', report_difference: 'confirm' }, skill: 'review-design' })

    // an edit of the design fires it once nobody edited it for 5 minutes
    const edited = await writeFromOutside(team, target, 'design', team.owner.email, 'Locked accounts unlock after an hour.')
    expect(edited.stored).toBe(true)
    const editedAt = Date.now()
    let runId = ''
    await expect(async () => {
      const runs = await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })
      expect(runs.items.map(r => r.status)).toEqual(['waiting'])
      runId = runs.items[0]!.id
    }).toPass({ timeout: 780_000, intervals: [5_000] })
    const waitingMs = Date.now() - editedAt
    expect(turns, 'the run reached the model once').toBe(1)
    expect(skillInFirstMessage, "the run's first message carries the Review design skill").toBe(true)

    // the comment is the automation's, by the person it runs as
    const threads = await client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: ids.design }, query: { status: 'all' } })
    const made = threads.items.flatMap(t => t.comments).filter(c => c.body === COMMENT)
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ source: 'automation', authorUserId: team.owner.userId, sourceRef: { automationId, automationName: AP_NAME } })
    expect(await pending(team, ids.design)).toHaveLength(0)
    // the design's comments panel names the automation and the person it runs as
    await page.goto(specsPaths.spec(team.orgSlug, project.key, target.spec.slug, 'design'))
    await openPanel(page, 'comments')
    const authorLabel = `Automation "${AP_NAME}" (runs as ${made[0]!.authorName})`
    // what an automation finds is a card on top of the comments; who wrote it stands in the thread that the card opens
    const card = page.locator('[data-finding-card]')
    await expect(card).toHaveCount(1)
    await expect(card).toContainText(COMMENT)
    await card.locator('[data-finding-reply]').click()
    await expect(page.locator('[data-comment-author]').first()).toHaveText(authorLabel)
    await expectNoSeriousViolations(page)

    // the run page: the call waiting, the conversation; Approve
    const call = page.locator('[data-run-call]')
    await openShown(page, team, `${automationsPath(team.orgSlug, project.key)}/runs/${runId}`, call)
    await expect(call).toHaveCount(1)
    await expect(call).toHaveAttribute('data-run-call-status', 'pending')
    await expect(call).toContainText(en('specs.automations.tool.suggestSpecChange'))
    await expect(call.locator('[data-run-call-reason]')).toContainText('The design names no period.')
    await expect(page.locator('[data-run-conversation-messages] [data-run-message="agent"]').first()).toContainText('it waits for a person')
    await expectNoSeriousViolations(page)
    await call.locator('[data-run-call-approve]').click()
    await expect(call).toHaveAttribute('data-run-call-status', 'approved', { timeout: 30_000 })
    const suggestions = await pending(team, ids.design)
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]).toMatchObject({ source: 'automation', authorUserId: team.owner.userId, sourceRef: { automationId, automationName: AP_NAME } })
    // the run goes on with the outcome and ends
    await expect(page.locator('[data-run-status]').first()).toHaveAttribute('data-run-status', 'succeeded', { timeout: 300_000 })
    await expect(page.locator('[data-run-conversation-messages] [data-run-message="agent"]').last()).toContainText('The review is done.', { timeout: 15_000 })
    await expectNoSeriousViolations(page)

    // Continue: the chat on the Agent page, marked as the automation's; one more question
    await page.locator('[data-run-conversation-continue]').click()
    await expect(page).toHaveURL(new RegExp(`/ask$|/ask\\?`))
    await expect(page.locator('[data-chat-automation]')).toContainText(en('specs.agent.chat.fromAutomation', { name: AP_NAME }))
    await page.locator('[data-chat-question]').fill(ASKED)
    await page.locator('[data-chat-send]').click()
    await expect(page.locator('[data-chat-message="agent"]').last()).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
    await expect(page.locator('[data-chat-message="agent"]').last()).toContainText(ANSWERED)
    await expectNoSeriousViolations(page)
    await page.locator('[data-chat-automation-run]').click()
    await expect(page.locator(`[data-automation-run-page="${runId}"]`)).toBeVisible()

    // comment_on_document on Deny in the editor, then Run now: the run makes no comment, its conversation names the
    // tool as not allowed, and its waiting suggestion, rejected with a note, makes nothing
    const deny = page.locator('[data-agent-tool="comment_on_document"] [data-agent-tool-option="deny"]')
    await openShown(page, team, `${automationsPath(team.orgSlug, project.key)}/${automationId}`, deny)
    await deny.check()
    await page.locator('[data-automation-save]').click()
    await expect(page.locator('[data-automation-saved]')).toBeVisible()
    const denying = await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId } })
    expect(denying.automation.action).toMatchObject({ type: 'agent_prompt', tools: { comment_on_document: 'deny' } })
    const commentsBefore = (await client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: ids.design }, query: { status: 'all' } })).items.flatMap(t => t.comments).length
    const ranAt = Date.now()
    await page.locator('[data-automation-run-now]').click()
    let deniedRunId = ''
    await expect(async () => {
      const runs = await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })
      const second = runs.items.find(r => r.id !== runId)
      expect(second?.status).toBe('waiting')
      deniedRunId = second!.id
    }).toPass({ timeout: 300_000, intervals: [2_000] })
    const deniedWaitingMs = Date.now() - ranAt
    expect(deniedTurns, 'the second run reached the model once').toBe(1)
    expect(offeredWhenDenied, 'a tool on Deny is not offered to the model').toBe('not offered')
    const commentsAfter = (await client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: ids.design }, query: { status: 'all' } })).items.flatMap(t => t.comments).length
    expect(commentsAfter, 'the run on Deny made no comment').toBe(commentsBefore)

    const asked = page.locator('[data-run-conversation-messages] [data-run-message="person"]').first()
    await openShown(page, team, `${automationsPath(team.orgSlug, project.key)}/runs/${deniedRunId}`, asked)
    await expect(asked).toContainText(DENIED_LINE)
    await expect(asked).toContainText('comment_on_document')
    await expect(page.locator('[data-run-conversation-messages] [data-run-message="agent"]').first()).toContainText(DENIED_ANSWER)
    const waiting = page.locator('[data-run-call]')
    await expect(waiting).toHaveCount(1)
    await expect(waiting).toHaveAttribute('data-run-call-status', 'pending')
    // by keyboard: the button pressed is gone each time, and the focus goes on with what took its place
    await waiting.locator('[data-run-call-reject]').press('Enter')
    await expect(waiting.locator('[data-run-call-note-input]')).toBeFocused()
    await waiting.locator('[data-run-call-reject-cancel]').press('Enter')
    await expect(waiting.locator('[data-run-call-reject]')).toBeFocused()
    await waiting.locator('[data-run-call-reject]').press('Enter')
    await waiting.locator('[data-run-call-note-input]').fill('Thirty minutes is too short for a locked account.')
    await expectNoSeriousViolations(page)
    await waiting.locator('[data-run-call-reject-confirm]').press('Enter')
    await expect(waiting).toHaveAttribute('data-run-call-status', 'rejected', { timeout: 30_000 })
    await expect(waiting).toBeFocused()
    await expect(waiting).toContainText('Thirty minutes is too short for a locked account.')
    expect(await pending(team, ids.design), 'Reject makes no suggestion (the one pending is the first run\'s)').toHaveLength(1)
    await expect(page.locator('[data-run-status]').first()).toHaveAttribute('data-run-status', 'succeeded', { timeout: 300_000 })
    await expect(page.locator('[data-run-conversation-messages] [data-run-message="agent"]').last()).toContainText('The suggestion was rejected.', { timeout: 15_000 })
    await expectNoSeriousViolations(page)

    console.log(`[auto-1] e2e: the run waited for approval ${waitingMs} ms after the edit (5 quiet minutes included); with Deny, Run now waited ${deniedWaitingMs} ms`)
  })

  test('LRN-3: run, decide, run again: the owner says in the chat of a run that a finding is not a problem; the note stands on the page with its run, and the next run does not ask again', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(900_000)
    const NOTES_NAME = 'Weekly look at the design'
    const QUESTION = 'Is it meant that sessions end after a period of inactivity?'
    const SAID = 'That is not a problem.'
    const DECIDED = 'The end of idle sessions is not a problem.'
    const ids = { design: '' }
    const asked: string[] = []
    const model = await scriptedModel(body => {
      if (!JSON.stringify(body?.messages ?? []).includes(NOTES_NAME)) return undefined
      if (lastMessageRole(body) === 'tool') return { content: 'Done.' }
      const last = lastUserText(body)
      if (last.includes(SAID)) {
        const note = offeredToolName(body, /note_for_next_run$/)
        return note ? { toolCalls: [{ name: note, arguments: { changes: [{ part: 'decided', text: DECIDED }], requestId: 'lrn3-note-1' } }] } : { content: 'I cannot note it.' }
      }
      // a model that asks unless its notes say that it was decided
      const comment = offeredToolName(body, /comment_on_document$/)
      if (!comment || !ids.design) return undefined
      asked.push(last.includes(DECIDED) ? 'knew' : 'asked')
      return last.includes(DECIDED) ? { content: 'Nothing new.' } : { toolCalls: [{ name: comment, arguments: { document: ids.design, body: QUESTION, requestId: `lrn3-ask-${asked.length}` } }] }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [])
    await shareConnection(team, model)
    const target = await editorSpec(team, {}, 'LR')
    ids.design = target.documents.design!
    await seedDocument(team, ids.design, DESIGN)
    const client = clientOf(team)
    const { automation } = await client.call('specs.automations.create', {
      params: { orgId: team.orgId, projectId: target.project.id },
      body: { name: NOTES_NAME, trigger: { type: 'schedule', cron: '0 9 * * 1', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Say what is unclear in the design.', tools: { comment_on_document: 'allow' } } },
    })
    const page = team.owner.page
    const url = `${automationsPath(team.orgSlug, target.project.key)}/${automation.id}`
    const runNow = async (count: number) => {
      const now = page.locator('[data-automation-run-now]')
      await openShown(page, team, url, now)
      await now.click()
      await expect(page.locator('[data-automation-run]')).toHaveCount(count)
      await expect(page.locator('[data-automation-run] [data-run-status]').first()).toHaveAttribute('data-run-status', 'succeeded', { timeout: 300_000 })
    }
    await runNow(1)
    await expect(page.locator('[data-automation-notes-empty]')).toBeVisible()
    await page.locator('[data-automation-run-link]').first().click()
    await page.locator('[data-run-conversation-continue]').click()
    await page.locator('[data-chat-question]').fill(SAID)
    await page.locator('[data-chat-send]').click()
    // the run's own answer is done already: it is the second one that writes the note
    await expect(page.locator('[data-chat-message="agent"]')).toHaveCount(2)
    await expect(page.locator('[data-chat-message="agent"]').last()).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })

    await runNow(2)
    const note = page.locator('[data-automation-notes-part="decided"] [data-automation-note]')
    await expect(note).toContainText(DECIDED)
    await expect(note.locator('[data-automation-note-run]')).toBeVisible()
    expect(asked).toEqual(['asked', 'knew'])
    const threads = await client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: ids.design }, query: { status: 'all' } })
    expect(threads.items.flatMap(x => x.comments).map(c => c.body)).toEqual([QUESTION])
    await expectNoSeriousViolations(page)
    // nobody entered a price for this model: no page says that the runs cost nothing, and the limits say that they stop nothing
    await expect(page.locator('[data-without-price="amount"]')).toContainText(en('specs.agent.price.noStop'))
    await note.locator('[data-automation-note-run]').click()
    await expect(page.locator('[data-automation-run-page]')).toBeVisible()
    await expect(page.locator('[data-run-field="cost"]')).toContainText(en('specs.agent.price.notKnown'))
    await page.goto(automationsPath(team.orgSlug, target.project.key))
    await expect(page.getByText(en('specs.automations.figures.costUnknown_other', { count: 2 }))).toBeVisible()
    await page.goto(`${automationsPath(team.orgSlug, target.project.key)}/runs`)
    await expect(page.locator('[data-automation-runs-page]').getByText(en('specs.agent.price.costNotKnown'))).toHaveCount(2)
    await expect(page.locator('main')).toContainText(en('specs.automations.runsPage.fact_other', { count: 2, cost: en('specs.agent.price.costNotKnown') }))
    // and the page of the usage names the model
    await expect.poll(async () => (await client.call('usage.summary', { params: { orgId: team.orgId } })).meters.find(m => m.meter === 'ai.cost_estimate_microusd')?.withoutPrice, { timeout: 60_000 }).toEqual([model.model])
    await page.goto(`/o/${team.orgSlug}/settings/usage`)
    const cost = page.locator('[data-usage-meter="ai.cost_estimate_microusd"]')
    await expect(cost.locator('[data-usage-no-price]')).toContainText(model.model)
    await expect(cost).toContainText(en('web.settings.usage.notKnown'))
    await expectNoSeriousViolations(page)
  })
})

test('SYNC-1.1: a code push automation for pushes that change a linked file: set by keyboard, a push of an unlinked file skipped with its reason, one of a linked file queued', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = installed.repositories.find((r) => r.fullName.endsWith('/specs-demo'))!
  const project = await createProject(team, { name: 'Linked pushes', key: 'LP', visibility: 'organisation' })
  const client = clientOf(team)
  await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const spec = await createSpec(team, project.id, { name: 'Todo list', type: 'feature' })
  // a design document that links src/todo.ts; its seeded text has no links stored until its file moves (a new export
  // path in the same folder, so ../../ is still the repository root)
  const design = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'system_design', name: 'todo', title: 'Todo service', scope: 'service' } })
  await seedDocument(team, design.id, '# Todo service\n\nThe items are in [todo](../../src/todo.ts).\n')
  await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: design.id }, body: { exportPath: '.nexgile/steering/design-todo-service.md' } })
  const links = await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: design.id } })
  expect(links.items.map((l) => l.href)).toEqual(['../../src/todo.ts'])

  const page = team.owner.page
  await page.goto(automationsPath(team.orgSlug, project.key))
  await page.locator('[data-automation-new]').click()
  await field(page, 'name').fill('Drift on linked pushes')
  await field(page, 'triggerType').selectOption('code_push')
  await field(page, 'repositoryId').selectOption(repo.id)
  const linked = field(page, 'linkedFilesOnly')
  await expect(linked).not.toBeChecked()
  await expect(page.getByLabel(en('specs.automations.editor.linkedFilesOnly'))).toHaveCount(1)
  await expect(linked).toHaveAttribute('aria-describedby', /-hint$/)
  const hint = page.locator(`[id="${await linked.getAttribute('aria-describedby')}"]`)
  await expect(hint).toHaveText(en('specs.automations.editor.linkedFilesOnlyHint'))
  // by keyboard: Space ticks it and ticks it off again
  await linked.focus()
  await page.keyboard.press('Space')
  await expect(linked).toBeChecked()
  await page.keyboard.press('Space')
  await expect(linked).not.toBeChecked()
  await page.keyboard.press('Space')
  await expect(linked).toBeChecked()
  await expectNoSeriousViolations(page)
  // at 320 px the setting and its hint stay inside the page
  const size = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 800 })
  await linked.scrollIntoViewIfNeeded()
  const box = (await hint.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  if (size) await page.setViewportSize(size)
  await field(page, 'jobKind').selectOption('refine')
  await field(page, 'jobSpecId').selectOption(spec.id)
  await field(page, 'target').selectOption('design')
  await page.locator('[data-automation-save]').click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
  const automationId = page.url().split('/').at(-1)!
  await expect(page.locator('[data-automation-summary]')).toHaveText(en('specs.automations.trigger.codePushDefaultLinked', { repository: repo.fullName }))
  const saved = await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId } })
  expect(saved.automation.trigger).toMatchObject({ type: 'code_push', repositoryId: repo.id, linkedFilesOnly: true })

  // a push that changes no linked file: skipped at once, with its reason
  const unlinkedAt = Date.now()
  await fakeGithub.pushCommit(repo.fullName, { 'notes/meeting.md': '# Notes\n' }, 'Notes only')
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
  await expect(async () => {
    await page.reload()
    await expect(page.locator('[data-automation-run]')).toHaveCount(1, { timeout: 10_000 })
  }).toPass({ timeout: 60_000, intervals: [1_000] })
  const skippedMs = Date.now() - unlinkedAt
  const skipped = page.locator('[data-automation-run]').first()
  await expect(skipped.locator('[data-run-status]')).toHaveAttribute('data-run-status', 'skipped')
  await expect(skipped.locator('[data-run-reason="no_linked_documents"]')).toHaveText(en('specs.automations.errors.noLinkedDocuments'))
  await expectNoSeriousViolations(page)

  // a push that changes the linked file: queued (no runner here, so it goes no further)
  await fakeGithub.pushCommit(repo.fullName, { 'src/todo.ts': 'export const LIMIT = 100\n' }, 'Change the todo code')
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
  await expect(async () => {
    const runs = await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })
    expect(runs.items.map((r) => [r.status === 'skipped' ? 'skipped' : 'started', r.skippedReason])).toEqual([
      ['started', null],
      ['skipped', 'no_linked_documents'],
    ])
  }).toPass({ timeout: 60_000, intervals: [1_000] })
  console.log(`[sag-04] e2e SYNC-1.1: the skipped run was on the page ${skippedMs} ms after the push`)
})

// ── AUTO-2.2: the Recommended section and the update notice ─────────────────

/** The development catalogue folder: platform-api reads it in development only, which the local stack is (deps.ts). */
const DEV_RECOMMENDED = join(REPO_ROOT, 'infra', '.data', 'dev-recommended-automations')

/** One entry a file, in the format of `@nexgile/spec-model/automations/recommended`. */
interface DevEntry {
  id: string
  version: number
  name: string
  description: string
  skill: string | null
  trigger: Record<string, unknown>
  instructions: string
  tools: Record<string, 'allow' | 'confirm' | 'deny'>
  restrictions?: Record<string, number>
}

/** Files an earlier run left behind (killed before its `finally`): the folder reads 20 files at most. */
function removeStaleDevEntries(): void {
  const hourAgo = Date.now() - 3_600_000
  for (const name of readdirSync(DEV_RECOMMENDED)) {
    if (!name.startsWith('e2e') || !name.endsWith('.json')) continue
    const file = join(DEV_RECOMMENDED, name)
    if (statSync(file).mtimeMs < hourAgo) rmSync(file, { force: true })
  }
}

test('AUTO-2.2: the owner adds a design review and a code push entry from Recommended (off, as the owner, once per project or repository); its version rises twice while the owner reviews; the update keeps name, restrictions and On; a Viewer sees no Add and no Review; an entry no longer offered; axe', async ({ browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(300_000)
  mkdirSync(DEV_RECOMMENDED, { recursive: true })
  removeStaleDevEntries()
  // ids of this run alone: other runs and workers share the folder (and see these entries in their own projects)
  const tag = `e2e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const files: string[] = []
  const write = (entry: DevEntry): void => {
    const file = join(DEV_RECOMMENDED, `${entry.id}.json`)
    if (!files.includes(file)) files.push(file)
    writeFileSync(file, `${JSON.stringify(entry, null, 2)}\n`)
  }
  const review = (version: number, instructions: string, tools: DevEntry['tools'], skill: string | null = 'design-writing-rules'): DevEntry => ({
    id: `${tag}-review-design`,
    version,
    name: `Review design changes ${tag}`,
    description: 'After someone edits a design, checks it against the design writing rules and comments on what breaks them.',
    skill,
    trigger: { type: 'document_edited', kinds: ['design'] },
    instructions,
    tools,
    restrictions: { maxCostUsdPerRun: 0.5, maxRunsPerDay: 10 },
  })
  const V1 = 'Read the edited design. Comment on each passage that breaks the design writing rules.'
  const V2 = 'Read the edited design. Comment on each passage that breaks the design writing rules, quoting the rule.'
  const V3 = 'Read the edited design and comment where it is unclear.'
  const V4 = 'Read the edited design and comment where it is unclear or out of date.'
  const drift: DevEntry = {
    id: `${tag}-code-drift`,
    version: 1,
    name: `Check code against the design ${tag}`,
    description: 'After a push, compares the changed code with the design and comments where they differ.',
    skill: null,
    trigger: { type: 'code_push', branches: ['main'] },
    instructions: 'Compare the pushed code with the design and comment where they differ.',
    tools: {},
  }
  // its skill ships with no project: never listed
  const unshipped: DevEntry = { ...drift, id: `${tag}-unshipped`, name: `Needs a skill ${tag}`, skill: `${tag}-not-shipped`, trigger: { type: 'feedback_created' } }

  try {
    write(review(1, V1, { comment_on_document: 'allow', suggest_spec_change: 'deny' }))
    write(drift)
    write(unshipped)
    const team = await specsTeam(browser, [{ email: 'viewer@acme.test', orgRole: 'viewer' }])
    const installed = await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'specs-demo'] })
    const repo = installed.repositories.find((r) => r.fullName.endsWith('/specs-demo'))!
    const other = installed.repositories.find((r) => r.fullName.endsWith('/hello-world'))!
    const project = await createProject(team, { name: 'Recommended', key: 'RA', visibility: 'organisation' })
    const client = clientOf(team)
    const params = { orgId: team.orgId, projectId: project.id }
    const page = team.owner.page
    const list = automationsPath(team.orgSlug, project.key)
    const section = page.locator('[data-recommended-section]')
    const card = (id: string) => section.locator(`[data-recommended="${id}"]`)
    const reviewCard = card(`${tag}-review-design`)
    const driftCard = card(`${tag}-code-drift`)

    // the section: both entries, not the one whose skill does not ship; a code push entry asks for a repository first
    await page.goto(list)
    await expect(page.locator('[data-automations-empty]')).toHaveText(NONE_YET)
    await expect(section.getByRole('heading', { name: en('specs.automations.recommended.title') })).toBeVisible()
    await expect(section).toContainText(en('specs.automations.recommended.intro'))
    await expect(reviewCard).toHaveAttribute('data-recommended-version', '1')
    await expect(reviewCard.locator('[data-recommended-name]')).toHaveText(`Review design changes ${tag}`)
    await expect(reviewCard.locator('[data-recommended-skill]')).toHaveText('design-writing-rules')
    await expect(card(`${tag}-unshipped`)).toHaveCount(0)
    await expect(driftCard.locator('[data-recommended-trigger]')).toContainText(en('specs.automations.recommended.yourRepository'))
    await expect(driftCard.locator('[data-recommended-no-repository]')).toHaveText(en('specs.automations.recommended.noRepository'))
    await expect(driftCard.locator('[data-recommended-add]')).toHaveCount(0)
    await expectNoSeriousViolations(page)

    // Add, pressed twice at once: one automation, off, as the owner, with the entry's action and restrictions
    await reviewCard.locator('[data-recommended-add]').dblclick()
    await expect(section.locator('[data-recommended-added-status]')).toContainText(en('specs.automations.recommended.addedOff', { name: `Review design changes ${tag}` }))
    await expect(reviewCard.locator('[data-recommended-added-automation]')).toHaveCount(1)
    await expect(reviewCard.locator('[data-recommended-add]')).toHaveCount(0)
    const reviewId = (await reviewCard.locator('[data-recommended-added-automation]').getAttribute('data-recommended-added-automation'))!
    const row = rowOf(page, reviewId)
    await expect(row.locator('[data-automation-state]')).toHaveAttribute('data-automation-state', 'disabled')
    await expect(row.locator('[data-automation-update-available]')).toHaveCount(0)
    let all = (await client.call('specs.automations.list', { params })).items
    expect(all.map((a) => a.id)).toEqual([reviewId])
    const added = (await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: reviewId } })).automation
    expect(added).toMatchObject({
      name: `Review design changes ${tag}`,
      enabled: false,
      runAs: { userId: userIdOf(team, team.owner.email) },
      trigger: { type: 'document_edited' },
      action: { type: 'agent_prompt', instructions: V1, skill: 'design-writing-rules', tools: { comment_on_document: 'allow', suggest_spec_change: 'deny' } },
      restrictions: { maxCostUsdPerRun: 0.5, maxRunsPerDay: 10 },
      recommended: { entryId: `${tag}-review-design`, version: 1, latestVersion: 1, updateAvailable: false },
    })
    // the API refuses a second one with a link to the first
    await expect(client.call('specs.automations.addRecommended', { params: { ...params, entryId: `${tag}-review-design` }, body: {} })).rejects.toMatchObject({
      status: 409,
      code: 'conflict',
      details: { reason: 'already_added', automationId: reviewId },
    })
    // a Viewer may not add
    const viewerClient = clientOf(team, team.people['viewer@acme.test']!)
    await expect(viewerClient.call('specs.automations.addRecommended', { params: { ...params, entryId: `${tag}-code-drift` }, body: {} })).rejects.toMatchObject({ status: 403 })

    // two repositories connected: the code push entry asks which, is added once for each, then says so
    await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: other.id } })
    await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repo.id } })
    await page.reload()
    const select = driftCard.locator('[data-recommended-repository]')
    await expect(driftCard.getByLabel(en('specs.automations.recommended.repository'))).toHaveCount(1)
    await expect(select.locator('option')).toHaveCount(2)
    expect((await select.locator('option').allInnerTexts()).sort()).toEqual([other.fullName, repo.fullName].sort())
    await select.selectOption(repo.id)
    await driftCard.locator('[data-recommended-add]').click()
    await expect(section.locator('[data-recommended-added-status]')).toContainText(en('specs.automations.recommended.addedOff', { name: `Check code against the design ${tag}` }))
    await expect(select.locator('option')).toHaveText([other.fullName])
    await expect(select).toHaveValue(other.id)
    await expect(driftCard.locator('[data-recommended-added-automation]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await driftCard.locator('[data-recommended-add]').click()
    await expect(driftCard.locator('[data-recommended-added-automation]')).toHaveCount(2)
    await expect(driftCard.locator('[data-recommended-every-repository]')).toHaveText(en('specs.automations.recommended.everyRepository'))
    await expect(driftCard.locator('[data-recommended-add]')).toHaveCount(0)
    await expect(select).toHaveCount(0)
    all = (await client.call('specs.automations.list', { params })).items
    const pushes = all.filter((a) => a.recommended?.entryId === `${tag}-code-drift`)
    expect(pushes.map((a) => (a.trigger.type === 'code_push' ? a.trigger.repositoryId : null)).sort()).toEqual([repo.id, other.id].sort())
    for (const a of pushes) expect(a).toMatchObject({ enabled: false, trigger: { type: 'code_push', branches: ['main'] }, action: { type: 'agent_prompt', skill: null } })
    const pushAutomation = pushes[0]!
    // the API refuses a third for a repository it has already
    await expect(client.call('specs.automations.addRecommended', { params: { ...params, entryId: `${tag}-code-drift` }, body: { repositoryId: repo.id } })).rejects.toMatchObject({ status: 409, details: { reason: 'already_added' } })
    await expectNoSeriousViolations(page)

    // version 2: Update available in the list and on the entry's card
    write(review(2, V2, { comment_on_document: 'confirm', suggest_spec_change: 'deny' }))
    await page.reload()
    await expect(row.locator('[data-automation-update-available]')).toHaveText(en('specs.automations.recommended.updateAvailable'))
    await expect(reviewCard.locator(`[data-recommended-added-automation="${reviewId}"] [data-automation-update-available]`)).toHaveCount(1)
    await expect(rowOf(page, pushAutomation.id).locator('[data-automation-update-available]')).toHaveCount(0)

    // the automation's page: where it came from, Review the update (what changes, axe)
    await row.locator(ROW_NAME).click()
    await expect(page).toHaveURL(new RegExp(`/automations/${reviewId}$`))
    const notice = page.locator(`[data-automation-recommended="${tag}-review-design"]`)
    await expect(notice.locator('[data-automation-recommended-from]')).toHaveText(en('specs.automations.recommended.fromEntry', { name: `Review design changes ${tag}`, version: 1 }))
    await expect(notice.locator('[data-automation-update]')).toHaveAttribute('data-automation-update', '2')
    await notice.locator('[data-automation-update-review-open]').click()
    const reviewing = notice.locator('[data-automation-update-review]')
    await expect(reviewing).toHaveAttribute('data-automation-update-review', '2')
    // the tool that reports differences follows the comments, as long as the entry does not name it (DFT-2)
    await expect(reviewing.locator('[data-update-change]')).toHaveCount(3)
    await expect(reviewing.locator('[data-update-change="instructions"]')).toContainText(en('specs.automations.recommended.changeInstructions'))
    await reviewing.getByText(en('specs.automations.recommended.readInstructions')).click()
    await expect(reviewing.locator('[data-update-instructions]')).toHaveText(V2)
    for (const tool of ['comment_on_document', 'report_difference'])
      await expect(reviewing.locator(`[data-update-tool="${tool}"]`)).toContainText(`${en('specs.automations.toolPolicy.allow')} → ${en('specs.automations.toolPolicy.confirm')}`)
    await expect(reviewing.locator('[data-update-tool="suggest_spec_change"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    // a change in the form not saved: the review says the update replaces it
    await expect(reviewing.locator('[data-automation-update-dirty]')).toHaveCount(0)
    await field(page, 'name').fill(`Renamed but not saved ${tag}`)
    await expect(reviewing.locator('[data-automation-update-dirty]')).toHaveText(en('specs.automations.recommended.dirty'))

    // version 3 while the owner looks at 2: Update to version 2 is refused, the review shows 3 (its skill goes)
    const refusals = new RegExp(`/automations/${reviewId}/recommended-update$`)
    consoleGuard.allow(refusals)
    // the page's own answers from that route, as every browser sees them (only Chromium logs a refused fetch's status)
    const answers: Array<[string, number]> = []
    page.on('response', (r) => {
      if (refusals.test(new URL(r.url()).pathname)) answers.push([r.request().method(), r.status()])
    })
    write(review(3, V3, { comment_on_document: 'confirm', suggest_spec_change: 'deny' }, null))
    await reviewing.locator('[data-automation-update-confirm]').click()
    await expect(notice.locator('[data-automation-update-problem]')).toHaveText(en('specs.automations.recommended.errors.versionChanged', { version: 3 }))
    await expect(reviewing).toHaveAttribute('data-automation-update-review', '3')
    await expect(reviewing.locator('[data-update-change="skill"]')).toContainText(`design-writing-rules → ${en('specs.automations.recommended.noSkill')}`)
    await expect(reviewing.locator('[data-update-tool]')).toHaveCount(2)
    await expect(reviewing.locator('[data-automation-update-confirm]')).toHaveText(en('specs.automations.recommended.updateTo', { version: 3 }))
    await reviewing.locator('[data-automation-update-confirm]').click()
    await expect(page.locator('[data-automation-saved]')).toHaveText(en('specs.automations.recommended.updated'))
    await expect(notice.locator('[data-automation-update]')).toHaveCount(0)
    await expect(notice.locator('[data-automation-recommended-from]')).toHaveText(en('specs.automations.recommended.fromEntry', { name: `Review design changes ${tag}`, version: 3 }))
    await expect(field(page, 'name')).toHaveValue(`Review design changes ${tag}`)
    const updated = (await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: reviewId } })).automation
    expect(updated).toMatchObject({
      name: `Review design changes ${tag}`,
      enabled: false,
      runAs: { userId: userIdOf(team, team.owner.email) },
      trigger: { type: 'document_edited' },
      action: { type: 'agent_prompt', instructions: V3, skill: null, tools: { comment_on_document: 'confirm', suggest_spec_change: 'deny' } },
      restrictions: { maxCostUsdPerRun: 0.5, maxRunsPerDay: 10 },
      recommended: { version: 3, latestVersion: 3, updateAvailable: false },
    })
    // turned on, it stays on through the next update
    await page.locator('[data-automation-toggle="on"]').click()
    await expect(page.locator('[data-automation-toggle="off"]')).toBeVisible()

    // version 4: a Viewer sees the entries and the notice, with no Add and no Review
    write(review(4, V4, { comment_on_document: 'confirm', suggest_spec_change: 'deny' }, null))
    const viewer = team.people['viewer@acme.test']!.page
    await viewer.goto(list)
    const viewerSection = viewer.locator('[data-recommended-section]')
    await expect(viewerSection).toContainText(en('specs.automations.recommended.introRead'))
    await expect(viewerSection.locator(`[data-recommended="${tag}-review-design"]`)).toHaveAttribute('data-recommended-version', '4')
    await expect(viewerSection.locator(`[data-recommended="${tag}-review-design"] [data-recommended-add]`)).toHaveCount(0)
    await expect(viewerSection.locator(`[data-recommended="${tag}-code-drift"] [data-recommended-every-repository]`)).toHaveCount(0)
    await expect(rowOf(viewer, reviewId).locator('[data-automation-update-available]')).toHaveCount(1)
    await expectNoSeriousViolations(viewer)
    await rowOf(viewer, reviewId).locator(ROW_NAME).click()
    await expect(viewer.locator('[data-automation-update]')).toHaveAttribute('data-automation-update', '4')
    await expect(viewer.locator('[data-automation-update-review-open]')).toHaveCount(0)
    await expectNoSeriousViolations(viewer)

    // the owner reviews 4, the entry is no longer offered: the update is refused, the automation keeps working
    await page.reload()
    await notice.locator('[data-automation-update-review-open]').click()
    await expect(reviewing).toHaveAttribute('data-automation-update-review', '4')
    rmSync(join(DEV_RECOMMENDED, `${tag}-review-design.json`), { force: true })
    await reviewing.locator('[data-automation-update-confirm]').click()
    await expect(notice.locator('[data-automation-update-problem]')).toHaveText(en('specs.automations.recommended.errors.noLongerOffered'))
    await expect(notice.locator('[data-automation-recommended-gone]')).toHaveText(en('specs.automations.recommended.noLongerOffered'))
    await expect(notice.locator('[data-automation-recommended-from]')).toHaveText(en('specs.automations.recommended.fromUnnamed', { version: 3 }))
    await expect(notice.locator('[data-automation-update]')).toHaveCount(0)
    const kept = (await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: reviewId } })).automation
    expect(kept).toMatchObject({ enabled: true, action: { instructions: V3 }, recommended: { version: 3, latestVersion: null, updateAvailable: false } })
    await page.goto(list)
    await expect(card(`${tag}-code-drift`)).toBeVisible()
    await expect(card(`${tag}-review-design`)).toHaveCount(0)
    await expect(row.locator('[data-automation-state]')).toHaveAttribute('data-automation-state', 'active')
    await expect(row.locator('[data-automation-update-available]')).toHaveCount(0)
    // the two refusals the page showed, and no other: version 2 refused, version 3 made, version 4 refused
    expect(answers).toEqual([['POST', 409], ['POST', 200], ['POST', 409]])
    console.log(`[auto-2] e2e: ${tag}: added the review entry once and the code push entry for two repositories, updated 1 → 3 through a refused 2, a Viewer saw no Add and no Review, an entry no longer offered`)
  } finally {
    for (const file of files) rmSync(file, { force: true })
  }
})

// ── AUTO-3: several triggers and Test on a picked record ────────────────────

test('AUTO-3: "document created" and "document edited" set in the editor (a third added by keyboard, refused as the same, removed: the focus follows); Test on a picked design runs once on a double click, marked Test, not counted in the runs per day; its run page names the trigger; a Viewer has no Test; 320 px; axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: 'viewer@acme.test', orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Tested reviews', key: 'TR', visibility: 'organisation' })
  const spec = await createSpec(team, project.id, { name: 'Sign-in', type: 'feature' })
  const designId = spec.documents.find((d) => d.kind === 'design')!.id
  const client = clientOf(team)
  const design = en('specs.automations.documentKind.design')

  const page = team.owner.page
  await page.goto(automationsPath(team.orgSlug, project.key))
  await page.locator('[data-automation-new]').click()
  await field(page, 'name').fill('Review the design when it is made or changed')
  await field(page, 'triggerType').selectOption('document_created')
  await field(page, 'kinds').getByLabel(design, { exact: true }).check()
  // Add a trigger: the new trigger's type has the focus, and the form says any of them fires it
  await page.locator('[data-automation-add-trigger]').click()
  await expect(field(page, 'triggers.1.triggerType')).toBeFocused()
  await expect(page.locator('[data-automation-trigger="1"] legend')).toHaveText(en('specs.automations.editor.triggerN', { n: 2 }))
  await expect(page.locator('[data-automation-triggers-hint]')).toHaveText(en('specs.automations.editor.triggersAny'))
  await field(page, 'triggers.1.triggerType').selectOption('document_edited')
  await field(page, 'triggers.1.kinds').getByLabel(design, { exact: true }).check()
  await field(page, 'triggers.1.quietMinutes').fill('5')
  // a third by keyboard, the same as the first: Save names it and puts the focus on it
  await page.locator('[data-automation-add-trigger]').focus()
  await page.keyboard.press('Enter')
  await expect(field(page, 'triggers.2.triggerType')).toBeFocused()
  await field(page, 'triggers.2.triggerType').selectOption('document_created')
  await field(page, 'triggers.2.kinds').getByLabel(design, { exact: true }).check()
  await field(page, 'jobKind').selectOption('refine')
  await field(page, 'jobSpecId').selectOption(spec.id)
  await field(page, 'target').selectOption('design')
  await page.locator('[data-automation-save]').click()
  await expect(page.getByText(en('specs.automations.editor.triggerSame', { n: 3 }))).toBeVisible()
  await expect(field(page, 'triggers.2.triggerType')).toBeFocused()
  await expect(page).toHaveURL(/\/automations\/new$/)
  await expectNoSeriousViolations(page)
  // removed: the focus goes back to Add a trigger
  await page.getByRole('button', { name: en('specs.automations.editor.removeTriggerN', { n: 3 }) }).click()
  await expect(page.locator('[data-automation-trigger]')).toHaveCount(1)
  await expect(page.locator('[data-automation-add-trigger]')).toBeFocused()
  await page.locator('[data-automation-save]').click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
  const automationId = page.url().split('/').at(-1)!
  await expect(page.locator('[data-automation-summary]')).toHaveAttribute('data-automation-triggers', '2')
  const saved = (await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId } })).automation
  expect(saved.triggers).toEqual([
    { type: 'document_created', kinds: ['design'] },
    { type: 'document_edited', kinds: ['design'], quietMinutes: 5 },
  ])
  // one run a day at most: a Test does not count towards it
  await client.call('specs.automations.update', { params: { orgId: team.orgId, automationId }, body: { restrictions: { ...saved.restrictions, maxRunsPerDay: 1 } } })
  await page.reload()

  // Test: the second trigger, the design (the requirements are not a kind it fires for); words narrow the list
  const tester = page.locator('[data-automation-test]')
  await expect(tester.getByRole('heading', { name: en('specs.automations.test.title') })).toBeVisible()
  const which = tester.locator('[data-automation-test-trigger]')
  await expect(which.locator('option')).toHaveCount(2)
  // a trigger changed and saved: the list has the records of what it is now, without a reload
  const requirements = field(page, 'kinds').getByLabel(en('specs.automations.documentKind.requirements'), { exact: true })
  for (const [change, count] of [['check', 2], ['uncheck', 1]] as const) {
    await requirements[change]()
    await page.locator('[data-automation-save]').click()
    await expect(tester.locator('[data-automation-test-record]')).toHaveCount(count)
  }
  await which.selectOption('1')
  await expect(tester.locator('[data-automation-test-record]')).toHaveCount(1)
  await expect(tester.locator(`[data-automation-test-record="${designId}"]`)).toBeVisible()
  const search = tester.locator('[data-automation-test-search]')
  await search.fill('nothing like it 🙂')
  await expect(tester.locator('[data-automation-test-empty]')).toHaveText(en('specs.automations.test.noMatch', { words: 'nothing like it 🙂' }))
  // another trigger may take another kind of record: choosing it clears the words
  await which.selectOption('0')
  await expect(search).toHaveValue('')
  await which.selectOption('1')
  await expect(tester.locator('[data-automation-test-record]')).toHaveCount(1)
  const runTest = tester.locator('[data-automation-test-run]')
  await expect(runTest).toBeDisabled()
  // picked by keyboard
  await tester.locator(`[data-automation-test-record="${designId}"] input`).focus()
  await page.keyboard.press('Space')
  await expect(tester.locator(`[data-automation-test-record="${designId}"] input`)).toBeChecked()
  await expectNoSeriousViolations(page)
  await runTest.dblclick()
  const started = tester.locator('[data-automation-test-started]')
  await expect(started).toBeFocused()
  await expect(started).toContainText(en('specs.automations.test.started'))
  const runs = async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })).items
  const [testRun] = await runs()
  expect((await runs()).map((r) => [r.test, r.skippedReason])).toEqual([[true, null]])
  expect(testRun!.triggerSummary).toMatchObject({ type: 'document_edited', triggerIndex: 1, test: true, documentId: designId })
  await expect(page.locator(`[data-automation-run] [data-run-test]`)).toHaveCount(1)
  // Run now still runs (the Test was not counted); a second Run now meets the limit
  expect((await client.call('specs.automations.runNow', { params: { orgId: team.orgId, automationId } })).run.skippedReason).toBeNull()
  expect((await client.call('specs.automations.runNow', { params: { orgId: team.orgId, automationId } })).run.skippedReason).toBe('daily_limit')

  // the test run's page: marked Test, which trigger, on what
  await started.locator('[data-automation-test-run-link]').click()
  await expect(page).toHaveURL(new RegExp(`/runs/${testRun!.id}$`))
  await expect(page.locator('[data-run-test]').first()).toHaveText(en('specs.automations.run.testBadge'))
  await expect(page.locator('[data-run-fired-trigger="2"]')).toContainText(en('specs.automations.run.firedTrigger', { n: 2, trigger: '' }).trim())
  await expect(page.getByText(en('specs.automations.run.testNote'))).toBeVisible()
  await expectNoSeriousViolations(page)

  // at 320 px the Test section stays inside the page
  await page.goBack()
  await expect(tester).toBeVisible()
  const size = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 800 })
  await tester.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  if (size) await page.setViewportSize(size)

  // a Viewer: no Test, and the API refuses one
  const viewer = team.people['viewer@acme.test']!
  await viewer.page.goto(page.url())
  await expect(viewer.page.locator('[data-automation-summary]')).toHaveAttribute('data-automation-triggers', '2')
  await expect(viewer.page.locator('[data-automation-test]')).toHaveCount(0)
  await expect(viewer.page.locator('[data-automation-run] [data-run-test]')).toHaveCount(1)
  await expectNoSeriousViolations(viewer.page)
  await expect(clientOf(team, viewer).call('specs.automations.test', { params: { orgId: team.orgId, automationId }, body: { triggerIndex: 1, recordId: designId } })).rejects.toMatchObject({ status: 403 })
  console.log(`[auto-3] e2e: two triggers saved, a third refused as the same and removed; one Test run from a double click (trigger 2, the design), not counted in the runs per day`)
})

test('a message in a team channel when requirements are approved: the trigger, the address in a secret and the message for Slack set in the editor; an approval starts one run, which says that the secret is missing; the form at 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: 'viewer@acme.test', orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Merger portal', key: 'MP', visibility: 'organisation' })
  const spec = await createSpec(team, project.id, { name: 'Sign-in', type: 'feature' })
  const requirements = spec.documents.find((d) => d.kind === 'requirements')!
  await seedDocument(team, requirements.id, ['# Requirements Document', '', '## Introduction', '', 'People sign in.', ''].join('\n'))
  const client = clientOf(team)
  const page = team.owner.page
  const requirementsName = en('specs.automations.documentKind.requirements')

  await page.goto(automationsPath(team.orgSlug, project.key))
  await page.locator('[data-automation-new]').click()
  await field(page, 'name').fill('Tell the releases channel')
  await field(page, 'triggerType').selectOption('phase_approved')
  // the phases of a spec, not the other kinds of document
  await expect(field(page, 'kinds').getByRole('checkbox')).toHaveCount(4)
  await field(page, 'kinds').getByLabel(requirementsName, { exact: true }).check()
  await field(page, 'actionType').selectOption('webhook')
  await field(page, 'urlSecret').check()
  await page.getByLabel(en('specs.automations.editor.urlSecretName'), { exact: true }).fill('RELEASES_CHANNEL')

  // no host is allowed yet: Save says so; the message for Slack brings the host with it
  await page.locator('[data-automation-save]').click()
  await expect(field(page, 'webhookAllowedHosts')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText(en('specs.automations.editor.hostOfSecret'))).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.locator('[data-automation-message="slack"]').press('Enter')
  await expect(field(page, 'bodyTemplate')).toHaveValue(/\{\{event\.text\}\}.*\{\{event\.link\}\}/s)
  await expect(field(page, 'webhookAllowedHosts')).toHaveValue('hooks.slack.com')
  // another choice replaces it; words somebody wrote are left alone
  await page.locator('[data-automation-message="teams"]').click()
  await expect(field(page, 'bodyTemplate')).toHaveValue(/AdaptiveCard/)
  await field(page, 'bodyTemplate').fill('{"mine": 1}')
  await expect(page.locator('[data-automation-message="slack"]')).toBeDisabled()
  await expect(page.getByText(en('specs.automations.editor.messageTaken'))).toBeVisible()
  await field(page, 'bodyTemplate').fill('')
  await page.locator('[data-automation-message="slack"]').click()
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expectNoSeriousViolations(page)

  await page.locator('[data-automation-save]').click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
  const automationId = page.url().split('/').at(-1)!
  await expect(page.locator('[data-automation-summary]')).toContainText(en('specs.automations.trigger.phaseApprovedOf', { phases: requirementsName }))
  await expect(field(page, 'urlSecret')).toBeChecked()

  // the requirements are approved: one run, which names them, and says what is missing
  const { phases } = await client.call('specs.approvals.get', { params: { orgId: team.orgId, specId: spec.id } })
  await client.call('specs.phases.approve', { params: { orgId: team.orgId, specId: spec.id, phase: 'requirements' }, body: { revision: phases.find((p) => p.phase === 'requirements')!.revision! } })
  const runs = async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })).items
  await expect.poll(async () => (await runs()).map((r) => r.status), { timeout: 60_000, intervals: [1_000] }).toEqual(['failed'])
  await page.goto(`${automationsPath(team.orgSlug, project.key)}/runs/${(await runs())[0]!.id}`)
  await expect(page.locator('[data-run-field="fired"]')).toContainText(en('specs.automations.run.firedPhaseApproved', { document: requirementsName }))
  await expect(page.locator('[data-automation-run-page]')).toContainText(en('specs.automations.runErrors.webhookSecretMissing'))
  await expectNoSeriousViolations(page)

  // a viewer reads the secret's name and changes nothing
  const viewer = team.people['viewer@acme.test']!.page
  await viewer.goto(`${automationsPath(team.orgSlug, project.key)}/${automationId}`)
  await expect(viewer.locator('[data-automation-summary]')).toContainText(en('specs.automations.trigger.phaseApprovedOf', { phases: requirementsName }))
  await expect(viewer.locator('[data-automation-save]')).toHaveCount(0)
})

test('while a run is going the page reads the automation again and the form keeps what is typed, also after Turn off; what another person saved meanwhile is not replaced', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Webhooks at night', key: 'WH' })
  const client = clientOf(team)
  // a webhook whose host answers nothing: the run is tried again for minutes, so it is going all the time
  const { automation } = await client.call('specs.automations.create', {
    params: { orgId: team.orgId, projectId: project.id },
    body: {
      name: 'Tell the night shift',
      enabled: true,
      trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Europe/London' },
      action: { type: 'webhook', url: 'https://hooks.example.test/night', method: 'POST', headers: {}, bodyTemplate: '' },
      restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 24, cloudTaskPermissionMode: 'safe', mayChangeWorkItemStatus: false, mayOpenPullRequests: false, webhookAllowedHosts: ['hooks.example.test'], allowedSourceSlugs: [] },
    },
  })
  await client.call('specs.automations.runNow', { params: { orgId: team.orgId, automationId: automation.id } })
  const page = team.owner.page
  const readAgain = () => page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/automations/${automation.id}`))
  await page.goto(`${automationsPath(team.orgSlug, project.key)}/${automation.id}`)
  await expect(field(page, 'name')).toHaveValue('Tell the night shift')
  await expect(page.locator('[data-automation-run]')).toHaveCount(1)

  await field(page, 'name').fill('Tell the night shift 🌙')
  await field(page, 'maxRunsPerDay').fill('5')
  await readAgain()
  await readAgain()
  await expect(field(page, 'name')).toHaveValue('Tell the night shift 🌙')
  await expect(field(page, 'maxRunsPerDay')).toHaveValue('5')
  // turned off meanwhile: still there, and it saves
  await page.locator('[data-automation-toggle]').click()
  await expect(page.locator('[data-automation-toggle]')).toHaveText(en('specs.automations.detail.turnOn'))
  await expect(field(page, 'name')).toHaveValue('Tell the night shift 🌙')
  await page.locator('[data-automation-save]').click()
  await expect(page.locator('[data-automation-saved]')).toHaveText(en('specs.automations.editor.saved'))

  // another person renames it while one types: the form keeps the words, and Save says so instead of replacing theirs
  await field(page, 'maxRunsPerDay').fill('7')
  await client.call('specs.automations.update', { params: { orgId: team.orgId, automationId: automation.id }, body: { name: 'Renamed by somebody' } })
  await readAgain()
  await readAgain()
  await expect(field(page, 'maxRunsPerDay')).toHaveValue('7')
  // the browser logs the refused save as a failed request
  consoleGuard.allow(/409/)
  await page.locator('[data-automation-save]').click()
  await expect(page.getByText(en('specs.automations.errors.versionConflict'))).toBeVisible()
  expect((await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: automation.id } })).automation.name).toBe('Renamed by somebody')
  await page.locator('[data-automation-cancel]').click()
  await expect(field(page, 'name')).toHaveValue('Renamed by somebody')

  // no run is left for today: Run now says so, not that the run started
  await field(page, 'maxRunsPerDay').fill('1')
  await page.locator('[data-automation-save]').click()
  await expect(page.locator('[data-automation-saved]')).toHaveText(en('specs.automations.editor.saved'))
  await page.locator('[data-automation-run-now]').click()
  await expect(page.locator('[data-automation-run]')).toHaveCount(2)
  await expect(page.locator('[data-specs-problem]')).toContainText(en('specs.automations.errors.dailyLimit'))
  await expect(page.locator('[data-automation-saved]')).toHaveCount(0)
})

test('somebody else saves an automation that is not running: Cancel reads their version, and the change can be made again', async ({ browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Two at once', key: 'TWO' })
  const client = clientOf(team)
  const { automation } = await client.call('specs.automations.create', {
    params: { orgId: team.orgId, projectId: project.id },
    body: {
      name: 'Read the news',
      enabled: false,
      trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Europe/London' },
      action: { type: 'agent_prompt', instructions: 'Read the open comments.' },
      restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 24, cloudTaskPermissionMode: 'safe', mayChangeWorkItemStatus: false, mayOpenPullRequests: false, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    },
  })
  const page = team.owner.page
  await page.goto(`${automationsPath(team.orgSlug, project.key)}/${automation.id}`)
  await expect(field(page, 'name')).toHaveValue('Read the news')
  await client.call('specs.automations.update', { params: { orgId: team.orgId, automationId: automation.id }, body: { name: 'Renamed by somebody' } })

  await field(page, 'maxRunsPerDay').fill('7')
  // the browser logs the refused save as a failed request
  consoleGuard.allow(/409/)
  await page.locator('[data-automation-save]').click()
  await expect(page.getByText(en('specs.automations.errors.versionConflict'))).toBeVisible()
  await page.locator('[data-automation-cancel]').click()
  await expect(field(page, 'name')).toHaveValue('Renamed by somebody')
  await expect(page.getByText(en('specs.automations.errors.versionConflict'))).toHaveCount(0)
  await field(page, 'maxRunsPerDay').fill('7')
  await page.locator('[data-automation-save]').click()
  await expect(page.locator('[data-automation-saved]')).toHaveText(en('specs.automations.editor.saved'))
  const { automation: now } = await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: automation.id } })
  expect([now.name, now.restrictions.maxRunsPerDay]).toEqual(['Renamed by somebody', 7])
})

test('LRN-3: the notes of an automation: added, changed, removed and undone by people, by keyboard too; a change by somebody else keeps what is typed; versions, the switch, a viewer, and a phone', async ({ browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }, { email: 'viewer@acme.test', orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Notes of runs', key: 'NOT', visibility: 'organisation' })
  await addProjectMember(team, project.id, 'editor@acme.test', 'editor')
  const client = clientOf(team)
  const at = { orgId: team.orgId }
  const { automation } = await client.call('specs.automations.create', {
    params: { ...at, projectId: project.id },
    body: { name: 'Weekly look', trigger: { type: 'schedule', cron: '0 9 * * 1', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Say what is unclear.' } },
  })
  const params = { ...at, automationId: automation.id }
  const page = team.owner.page
  const url = `${automationsPath(team.orgSlug, project.key)}/${automation.id}`
  const section = page.locator('[data-automation-notes]')
  const notes = section.locator('[data-automation-note]')
  const done = section.locator('[data-automation-notes-done]')
  const text = section.locator('[data-automation-note-text]')
  await page.goto(url)
  await expect(section.locator('[data-automation-notes-empty]')).toHaveText(en('specs.automations.notes.emptyAdd'))
  await expectNoSeriousViolations(page)

  // by keyboard: Add a note, the words, Enter; pasted lines become one
  await section.locator('[data-automation-notes-add]').press('Enter')
  await expect(text).toBeFocused()
  await text.fill('Rounding is\nnot a problem.')
  await text.press('Enter')
  await expect(notes).toHaveCount(1)
  await expect(notes).toContainText('Rounding is not a problem.')
  await expect(done).toBeFocused()
  await section.locator('[data-automation-notes-add]').click()
  await section.locator('[data-automation-note-part]').selectOption('names')
  await text.fill('AC = the shop in Aachen')
  await expect(section.locator('[data-automation-notes-chars]')).toHaveAttribute('data-automation-notes-chars', '49')
  await expectNoSeriousViolations(page)
  await section.locator('[data-automation-note-save]').click()
  await expect(section.locator('[data-automation-notes-part]')).toHaveCount(2)

  // Escape leaves the note as it is; Change; Remove and Undo
  await notes.first().locator('[data-automation-note-change]').click()
  await text.fill('Never mind')
  await text.press('Escape')
  await expect(notes.first()).toContainText('Rounding is not a problem.')
  await notes.first().locator('[data-automation-note-change]').click()
  await text.fill('Rounding was decided on 27 December.')
  await section.locator('[data-automation-note-save]').click()
  await expect(notes.first()).toContainText('Rounding was decided on 27 December.')
  await notes.last().locator('[data-automation-note-remove]').click()
  await expect(notes).toHaveCount(1)
  await expect(done).toContainText(en('specs.automations.notes.removed'))
  await section.locator('[data-automation-notes-undo]').click()
  await expect(notes).toHaveCount(2)
  await expect(section.locator('[data-automation-notes-undo]')).toHaveCount(0)

  // a password is refused with a sentence, and the words stay in the form
  await section.locator('[data-automation-notes-add]').click()
  await text.fill('password: hunter2-hunter2-hunter2')
  consoleGuard.allow(/422|409/)
  await section.locator('[data-automation-note-save]').click()
  await expect(section).toContainText(en('specs.automations.notes.errors.secret'))
  await expect(text).toHaveValue('password: hunter2-hunter2-hunter2')
  await section.locator('[data-automation-note-cancel]').click()

  // the editor changes the same note first: the owner reads what it says now, keeps what was typed, and may still save it
  const eddie = clientOf(team, team.people['editor@acme.test']!)
  await notes.first().locator('[data-automation-note-change]').click()
  await text.fill('Rounding: half up, by law.')
  const before = (await client.call('specs.automations.notes', { params })).notes[0]!
  await eddie.call('specs.automations.changeNotes', { params, body: { changes: [{ op: 'change', no: before.no, was: before.text, text: 'Rounding: ask the tax office.' }] } })
  await section.locator('[data-automation-note-save]').click()
  await expect(section).toContainText(en('specs.automations.notes.errors.changed'))
  await expect(text).toHaveValue('Rounding: half up, by law.')
  await section.locator('[data-automation-note-save]').click()
  await expect(notes.first()).toContainText('Rounding: half up, by law.')
  // and a note that somebody removed meanwhile: what was typed becomes a note of its own
  await notes.first().locator('[data-automation-note-change]').click()
  await text.fill('Rounding: half up.')
  await eddie.call('specs.automations.changeNotes', { params, body: { changes: [{ op: 'remove', no: before.no, was: 'Rounding: half up, by law.' }] } })
  await section.locator('[data-automation-note-save]').click()
  await expect(section.locator('[data-automation-note-form="new"] [data-automation-note-text]')).toHaveValue('Rounding: half up.')
  await section.locator('[data-automation-note-save]').click()
  await expect(section.locator('[data-automation-notes-part="decided"] [data-automation-note]')).toContainText('Rounding: half up.')

  // earlier versions: who, what came and went; one comes back
  await section.locator('[data-automation-notes-versions]').click()
  const versions = section.locator('[data-automation-notes-version]')
  await expect(versions.first()).toContainText(en('specs.automations.notes.versionNow'))
  await expectNoSeriousViolations(page)
  await section.locator('[data-automation-notes-restore="2"]').click()
  await expect(notes.first()).toContainText('Rounding is not a problem.')
  await expect(versions.first()).toContainText(en('specs.automations.notes.versionRestored', { n: 2 }))

  // all of them away, asked once; then the switch
  await section.locator('[data-automation-notes-clear]').click()
  await expect(section.locator('[data-automation-notes-clear-yes]')).toBeFocused()
  await section.locator('[data-automation-notes-clear-yes]').click()
  await expect(notes).toHaveCount(0)
  await section.locator('[data-automation-notes-undo]').click()
  await expect(notes).toHaveCount(2)
  await section.locator('[data-automation-notes-switch]').press('Space')
  await expect(section.locator('[data-automation-notes-switch]')).toHaveAttribute('aria-checked', 'true')
  await page.reload()
  await expect(section.locator('[data-automation-notes-switch]')).toHaveAttribute('aria-checked', 'true')
  await expect(notes).toHaveCount(2)

  // on a phone nothing runs out of the page
  await page.setViewportSize({ width: 320, height: 720 })
  await section.scrollIntoViewIfNeeded()
  expect(await section.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expectNoSeriousViolations(page)

  // a viewer reads the same and is offered no change; the server refuses one
  const victor = team.people['viewer@acme.test']!
  await victor.page.goto(url)
  const theirs = victor.page.locator('[data-automation-notes]')
  await expect(theirs.locator('[data-automation-note]')).toHaveCount(2)
  await expect(theirs).toContainText(en('specs.automations.notes.offWords'))
  await expect(theirs.locator('[data-automation-note-change], [data-automation-note-remove], [data-automation-notes-add], [data-automation-notes-clear], [data-automation-notes-switch]')).toHaveCount(0)
  await expect(clientOf(team, victor).call('specs.automations.changeNotes', { params, body: { changes: [{ op: 'clear' }] } })).rejects.toMatchObject({ status: 403 })
  await expectNoSeriousViolations(victor.page)
})
