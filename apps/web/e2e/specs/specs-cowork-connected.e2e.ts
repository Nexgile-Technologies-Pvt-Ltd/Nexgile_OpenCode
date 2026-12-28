/**
 * CWK-1 on the local stack in provider mode (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise): a chat of a cloud workspace
 * knows the specs of the workspace's repository, with nothing to set up. The model is played by the test.
 *
 * - A new workspace and the first message "build SHOP-2": the agent is told of the project, finds the tools, and reads the item,
 *   the requirement and the design that it links. A question about the requirement is answered from it.
 * - No program that the agent runs finds the access: one looks through its environment, every process it sees and every file it
 *   can read. From outside its sandbox, no file of the runner has it either, nor the chat's transcript.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, hasTools } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const REQUIREMENTS = [
  '# Requirements Document: Baskets', '', '## Requirements', '',
  '### Requirement 1: Old baskets', '', '**User Story:** As a shopper, I want my basket kept, so that I need not search again.', '', '#### Acceptance Criteria', '',
  '1. WHEN a basket is older than 45 days THE SYSTEM SHALL empty it', '',
].join('\n')
const DESIGN = '# Design Document: Baskets\n\n## Overview\n\nThe basket sweeper runs every night at two.\n'

/** An access or a refresh token of platform-api's (`TOKEN_PREFIXES`): the words of a test that looks for one are none. */
const ACCESS = 'ng(at|rt)_[A-Za-z0-9_-]{20,}'
/** What a program of the repository could look at: its own environment, every process it sees, and every file it may read. */
const LOOK_AROUND = [
  `echo "environment $(env | grep -cE '${ACCESS}')"`,
  `echo "processes $(cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' '\\n' | grep -cE '${ACCESS}')"`,
  `echo "files $(grep -rlE '${ACCESS}' / --exclude-dir=proc --exclude-dir=sys --exclude-dir=dev --exclude-dir=node_modules --exclude-dir=usr 2>/dev/null | wc -l)"`,
].join('; ')

async function newChat(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
}

async function say(page: Page, text: string): Promise<void> {
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(text)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
}

/** What the agent was told of the specs with its newest message, or ''. */
const toldOf = (body: unknown): string => /<nexgile_specs state="[^"]+">[\s\S]*?<\/nexgile_specs>/.exec(lastUserText(body))?.[0] ?? ''

/** How many tools the agent called since the person's newest message. */
function stepOf(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string }> }).messages ?? []
  const asked = messages.findLastIndex(message => message.role === 'user')
  return messages.slice(asked).filter(message => message.role === 'tool').length
}

/** Everything that was sent to the model. */
const sentTo = (model: ScriptedModel): string => JSON.stringify(model.requests.map(request => request.body))

/** The project `SHOP` on the workspace's repository: a spec with a requirement and a design, and SHOP-2 for it. */
async function shopOn(team: SpecsTeam, repositoryId: string) {
  const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
  const client = clientOf(team)
  await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repositoryId } })
  const spec = await createSpec(team, project.id, { name: 'Baskets', type: 'feature' })
  for (const [kind, text] of [['requirements', REQUIREMENTS], ['design', DESIGN]] as const) await seedDocument(team, spec.documents.find(document => document.kind === kind)!.id, text)
  for (const title of ['Count the baskets', 'Empty old baskets']) {
    await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, status: 'ready', specId: spec.id } })
  }
  return { project, spec }
}

/** The container of the workspace's runner on this machine. */
async function inRunner(workspaceId: string, command: string): Promise<string> {
  const run = promisify(execFile)
  const { stdout: names } = await run('docker', ['ps', '--filter', `label=nexgile.workspace=${workspaceId}`, '--format', '{{.Names}}'])
  const { stdout } = await run('docker', ['exec', names.trim().split('\n')[0]!, 'sh', '-c', command])
  return stdout
}

const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: args }] })

test('a new workspace and the words "build SHOP-2": the agent reads the item, its requirement and its design, and no program finds the access', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
    const step = stepOf(body)
    const results = toolResultTexts(body)
    if (lastUserText(body).includes('build SHOP-2')) {
      const read = offeredToolName(body, /^mcp__nexgile-specs__read_spec_document$/)
      if (step === 0) return call('tool_search', { query: 'get work item, read spec document', limit: 20 })
      if (step === 1) return call('mcp__nexgile-specs__get_work_item', { item: 'SHOP-2' })
      // The item names its documents as files of the folder that has the spec's name
      const spec = /\.nexgile\/specs\/([^/]+)\//.exec(results.find(text => text.includes('Empty old baskets')) ?? '')?.[1]
      if (step === 2) return call(read!, { spec, kind: 'requirements', project: 'SHOP' })
      if (step === 3) return call(read!, { spec, kind: 'design', project: 'SHOP' })
      if (step === 4) return call('bash', { command: LOOK_AROUND })
      return { content: `I read SHOP-2. ${/older than \d+ days/.exec(results.join('\n'))?.[0]}; ${/runs every night at \w+/.exec(results.join('\n'))?.[0]}.` }
    }
    if (step === 0) return call('mcp__nexgile-specs__search_specs', { query: 'old baskets', project: 'SHOP' })
    if (step === 1) return call('mcp__nexgile-specs__read_spec_document', { spec: 'baskets', kind: 'requirements', project: 'SHOP' })
    return { content: `The requirement says: ${/WHEN a basket[^"\\]*?empty it/.exec(results.at(-1) ?? '')?.[0]}.` }
  }, { reply: 'NONE' })
  const team = await specsTeam(browser, [])
  try {
    const { installed, workspace } = await createReadyWorkspace(page, team.org, { fakeGithub, model, guard: consoleGuard })
    await shopOn(team, installed.repositories[0]!.id)
    await newChat(page)
    await say(page, 'build SHOP-2')
    await expect(page.getByText('I read SHOP-2. older than 45 days; runs every night at two.')).toBeVisible({ timeout: 60_000 })

    const turns = model.requests.filter(request => askedBy(request.body) === 'chat' && hasTools(request.body)).map(request => request.body)
    expect(toldOf(turns[0])).toContain('- SHOP: "Storefront checkout"')
    const found = toolResultTexts(turns.at(-1)).at(-1)!
    expect(found).toContain('environment 0')
    expect(found).toContain('processes 0')
    expect(found).toContain('files 0')
    // Outside the sandbox of the agent's commands too: what the runner keeps on its disk, the transcript of the chat among it
    expect(await inRunner(workspace.id, `grep -rlE '${ACCESS}' /data /tmp /run 2>/dev/null | wc -l`)).toMatch(/^\s*0\s*$/)
    expect(sentTo(model)).not.toMatch(new RegExp(ACCESS))

    await say(page, 'What does the requirement say about old baskets?')
    await expect(page.getByText('The requirement says: WHEN a basket is older than 45 days THE SYSTEM SHALL empty it.')).toBeVisible({ timeout: 60_000 })
  } finally {
    await page.close()
    await deleteWorkspaces(team.org)
  }
})
