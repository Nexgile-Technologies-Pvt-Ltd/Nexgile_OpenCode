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
 * Each run prints `[sag-04]` lines with what it measured (for the issue's closing comment).
 */
import type { Page } from '@playwright/test'
import { AUTOMATION_TRIGGER_TYPES, type Suggestion } from '@nexgile/platform-client'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

/** A connection key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const NAME = 'Refine the design when work starts'

const DESIGN = ['# Design Document', '', '## Overview', '', 'Sessions end after a period of inactivity.', ''].join('\n')
/** The agent's design: the document as it was, and one more paragraph (one suggestion). */
const REFINED = [DESIGN.trimEnd(), '', 'An idle session ends after 15 minutes; the next request answers 401.', ''].join('\n')
const fenced = (markdown: string) => `Here is the document.\n\n\`\`\`\`markdown\n${markdown}\`\`\`\`\n`

const automationsPath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/automations`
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
    const spec = await createSpec(team, project.id, { name: 'Session timeout', type: 'feature' })
    const design = spec.documents.find(d => d.kind === 'design')!
    await seedDocument(team, design.id, DESIGN)
    const page = team.owner.page

    // the empty list
    await page.goto(automationsPath(team.orgSlug, project.key))
    await expect(page.locator('[data-project-tab="automations"]')).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-automations-empty]')).toHaveText(en('specs.automations.emptyManage'))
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

    // the run shows in the history (the page reads it again every 5 s while it is going), then Succeeded
    await expect(async () => {
      await page.reload()
      await expect(page.locator('[data-automation-run]')).toHaveCount(1, { timeout: 2_000 })
    }).toPass({ timeout: 60_000, intervals: [1_000] })
    const queuedMs = Date.now() - movedAt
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
    await page.locator('[data-side-panel-tab="suggestions"]').click()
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
    await expect(page.locator('[data-automations-list]')).toBeVisible()
    await expect(page.locator('[data-automations-paused]')).toHaveCount(0)

    console.log(`[sag-04] e2e: the run was in the history ${queuedMs} ms after the move and succeeded ${succeededMs} ms after it`)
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
    await expect(page.locator('[data-automation-run]')).toHaveCount(1, { timeout: 2_000 })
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
