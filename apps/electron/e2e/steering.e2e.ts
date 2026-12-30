/**
 * Steering files (E6-1), end to end: steering in `.nexgile/steering/` and
 * `<config>/steering/` reaches the model by inclusion mode, AGENTS.md files are
 * included, the agent keeps the folder instructions current with a tool, and the
 * Steering panel (Customize → Steering) lists, creates, edits and deletes files.
 *
 * The app runs the Pi backend against the fake model; every assertion about what
 * the agent sees reads the requests the fake model recorded.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  allMessagesText,
  lastMessageRole,
  lastUserText,
  startFakeLlmServer,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, openCustomizeEntry, sendPrompt } from './support/setup'
import { isWritten } from './support/files'

const REPLY = 'Noted.'
const FOLDER_TOOL_PROMPT = 'Remember that this folder builds with make all'
const FOLDER_TOOL_REPLY = 'Recorded the build command.'

let llm: FakeLlmServer

/** Name the agent gives the update_folder_instructions tool in the request (Pi prefixes session tools). */
function folderToolName(body: any): string | undefined {
  const tools: any[] = Array.isArray(body?.tools) ? body.tools : []
  return tools.map(t => t?.function?.name ?? t?.name).find((n: unknown) => typeof n === 'string' && n.endsWith('update_folder_instructions'))
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: (body) => {
      // CW-42: the model records a durable fact with the folder-instructions tool
      if (lastUserText(body).includes(FOLDER_TOOL_PROMPT)) {
        const name = folderToolName(body)
        if (lastMessageRole(body) === 'user' && name) {
          return { toolCalls: [{ name, arguments: { section: 'Build', content: '- Build with `make all` (FOLDER-FACT-3e7).' } }] }
        }
        return { content: FOLDER_TOOL_REPLY }
      }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** An agent turn's request (it offers tools), not a title-generation call. */
function isAgentRequest(r: RecordedRequest): boolean {
  return r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0
}

/**
 * Compose a message with `compose`, send it, wait for the reply, and return the first model
 * request whose user message contains `match` (text the model sees verbatim).
 */
async function submitAndWait(window: Page, match: string, compose: () => Promise<void>, reply = REPLY): Promise<RecordedRequest> {
  const before = llm.requests.length
  await compose()
  const forPrompt = () => llm.requests.slice(before).filter(r => isAgentRequest(r) && lastUserText(r.body).includes(match))
  await expect.poll(() => forPrompt().length, { timeout: 90_000 }).toBeGreaterThan(0)
  // The turn is over once the composer stops offering "Stop response" (counting replies is
  // unreliable: the transcript collapses older turns as it grows)
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 90_000 })
  await expect(window.getByRole('paragraph').filter({ hasText: reply }).last()).toBeVisible()
  return forPrompt()[0]!
}

/**
 * Type a prompt, send it and wait for its reply. `match`: text of the prompt the model sees
 * verbatim (a `[file:]` mention reaches it rewritten).
 */
async function promptAndWait(window: Page, prompt: string, reply = REPLY, match = prompt): Promise<RecordedRequest> {
  return submitAndWait(window, match, () => sendPrompt(window, prompt), reply)
}

/** The folder `.nexgile/` belongs to: the workspace's default working directory, else the workspace's data folder (`<slug>/.nexgile`). */
function resolveProjectRoot(configDir: string): string {
  const workspacesDir = join(configDir, 'workspaces')
  const workspace = readdirSync(workspacesDir).map(n => join(workspacesDir, n, '.nexgile')).find(p => existsSync(p) && statSync(p).isDirectory())
  if (!workspace) throw new Error(`No workspace under ${workspacesDir}`)
  try {
    const config = JSON.parse(readFileSync(join(workspace, 'config.json'), 'utf-8'))
    const dir = config?.defaults?.workingDirectory
    if (typeof dir === 'string' && existsSync(dir) && statSync(dir).isDirectory()) return dir
  } catch {
    // No config: the workspace folder is the project root
  }
  return workspace
}

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

test('steering files reach the agent by inclusion mode and are managed in the Steering panel', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // KR-94: workspace steering in <project>/.nexgile/steering, global steering in <config>/steering
  const projectRoot = resolveProjectRoot(profile.configDir)
  const steeringDir = join(projectRoot, '.nexgile', 'steering')
  const globalSteeringDir = join(profile.configDir, 'steering')
  write(join(steeringDir, 'tech.md'), '---\ninclusion: always\n---\nSTEER-ALWAYS-7f3: indent with tabs.\n')
  write(join(steeringDir, 'react.md'), '---\ninclusion: fileMatch\nfileMatchPattern: "src/components/**/*.tsx"\n---\nSTEER-FILEMATCH-91c: components are function components.\n')
  write(join(steeringDir, 'release.md'), '---\ninclusion: manual\ndescription: Release checklist\n---\nSTEER-MANUAL-c42: bump the version first.\n')
  write(join(steeringDir, 'security.md'), '---\ninclusion: manual\ndescription: Security review rules\n---\nSTEER-MENU-d90: never log tokens.\n')
  write(join(steeringDir, 'database.md'), '---\ninclusion: auto\ndescription: Database schema migrations\n---\nSTEER-AUTO-5d8: migrations are append-only.\n')
  write(join(globalSteeringDir, 'tone.md'), '---\ninclusion: always\n---\nSTEER-GLOBAL-e19: answer briefly.\n')
  // KR-102: a global AGENTS.md (config folder) and one in a subfolder
  write(join(profile.configDir, 'AGENTS.md'), 'AGENTS-GLOBAL-a77: the user prefers British spelling.\n')
  write(join(projectRoot, 'packages', 'api', 'AGENTS.md'), 'AGENTS-NESTED-b66: the API package uses Hono.\n')
  write(join(projectRoot, 'packages', 'api', 'server.ts'), 'export {}\n')
  write(join(projectRoot, 'src', 'components', 'Button.tsx'), 'export function Button() { return null }\n')

  // KR-97: always files (workspace and global) and the global AGENTS.md are in the first turn;
  // manual, auto and fileMatch files are only listed
  const first = await promptAndWait(window, 'Hello there')
  const firstText = lastUserText(first.body)
  expect(firstText).toContain('STEER-ALWAYS-7f3')
  expect(firstText).toContain('STEER-GLOBAL-e19')
  expect(firstText).toContain('AGENTS-GLOBAL-a77')
  for (const absent of ['STEER-MANUAL-c42', 'STEER-AUTO-5d8', 'STEER-FILEMATCH-91c', 'AGENTS-NESTED-b66']) {
    expect(firstText).not.toContain(absent)
  }
  expect(firstText).toContain('#database (auto, workspace): Database schema migrations')
  expect(firstText).toContain(join(steeringDir, 'release.md'))

  // KR-99: a manual file only when referenced as #name
  const manual = await promptAndWait(window, 'Prepare the release following #release')
  expect(lastUserText(manual.body)).toContain('STEER-MANUAL-c42')
  // Always steering stays in the conversation on later turns
  expect(allMessagesText(manual.body)).toContain('STEER-ALWAYS-7f3')

  // KR-100: an auto file when the message matches its description
  const auto = await promptAndWait(window, 'Write a migration that changes the database schema')
  expect(lastUserText(auto.body)).toContain('STEER-AUTO-5d8')

  // KR-98: a fileMatch file when a matching file is involved
  const fileMatch = await promptAndWait(window, 'Tidy up [file:src/components/Button.tsx] please', REPLY, 'Tidy up')
  expect(lastUserText(fileMatch.body)).toContain('STEER-FILEMATCH-91c')

  // KR-102: the AGENTS.md of a subfolder when a file below it is involved
  const nested = await promptAndWait(window, 'Look at [file:packages/api/server.ts] for me', REPLY, 'Look at')
  expect(lastUserText(nested.body)).toContain('AGENTS-NESTED-b66')

  // KR-61: #steering lists every steering file with its path
  const listing = await promptAndWait(window, 'What does #steering contain?')
  const listingText = lastUserText(listing.body)
  expect(listingText).toContain('<steering_files requested="true">')
  for (const name of ['#tech', '#react', '#release', '#database', '#tone']) expect(listingText).toContain(name)

  // KR-61: the composer's # menu offers the steering files; picking one adds its [steering:name] badge
  const menuPrompt = 'Review this login code'
  const menuTurn = await submitAndWait(window, menuPrompt, async () => {
    await composer(window).click()
    await window.keyboard.type('#secu')
    await window.getByRole('option', { name: /^security/ }).click()
    await expect(composer(window).getByText('#security')).toBeVisible()
    await window.keyboard.type(menuPrompt)
    await window.getByRole('button', { name: 'Send message' }).click()
  })
  expect(lastUserText(menuTurn.body)).toContain('STEER-MENU-d90')
  expect(lastUserText(menuTurn.body)).toContain('#security')
  expect(lastUserText(menuTurn.body)).not.toContain('[steering:')

  // …and "All steering files" adds the listing
  const allPrompt = 'Which rules apply here'
  const allTurn = await submitAndWait(window, allPrompt, async () => {
    await composer(window).click()
    await window.keyboard.type('#steering')
    await window.getByRole('option', { name: /^All steering files/ }).click()
    await window.keyboard.type(allPrompt)
    await window.getByRole('button', { name: 'Send message' }).click()
  })
  expect(lastUserText(allTurn.body)).toContain('<steering_files requested="true">')
  expect(lastUserText(allTurn.body)).toContain('#security')

  // Edits apply on the next message
  write(join(steeringDir, 'tech.md'), '---\ninclusion: always\n---\nSTEER-ALWAYS-EDITED-2b1: indent with spaces.\n')
  const edited = await promptAndWait(window, 'Any new rules?')
  expect(lastUserText(edited.body)).toContain('STEER-ALWAYS-EDITED-2b1')

  // CW-42: the agent records a durable fact with update_folder_instructions. Writing a file is not
  // allowed in Explore (the default mode), so switch the session to Execute first.
  await window.getByRole('button', { name: /^Permissions: / }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
  await promptAndWait(window, FOLDER_TOOL_PROMPT, FOLDER_TOOL_REPLY)
  const folderInstructions = join(steeringDir, 'folder-instructions.md')
  await expect.poll(() => isWritten(folderInstructions)).toBe(true)
  const folderText = readFileSync(folderInstructions, 'utf-8')
  expect(folderText).toContain('inclusion: always')
  expect(folderText).toContain('## Build')
  expect(folderText).toContain('FOLDER-FACT-3e7')
  // …and every later message carries it, like any always file
  const afterFolder = await promptAndWait(window, 'What do you know about building?')
  expect(lastUserText(afterFolder.body)).toContain('FOLDER-FACT-3e7')
  // The fake model saw the tool's success message
  expect(llm.requests.some(r => allMessagesText(r.body).includes('folder-instructions.md. Every session in this folder receives it.'))).toBe(true)

  // KR-18: the Steering panel lists Workspace and Global files with their inclusion mode
  await openCustomizeEntry(window, 'Steering')
  const list = window.getByRole('list', { name: 'Steering files' })
  await expect(list).toBeVisible()
  await expect(list.getByText('Workspace', { exact: true })).toBeVisible()
  await expect(list.getByText('Global', { exact: true })).toBeVisible()
  await expect(window.getByRole('button', { name: 'tech (Workspace, Always)' })).toBeVisible()
  await expect(window.getByRole('button', { name: 'react (Workspace, File match)' })).toBeVisible()
  await expect(window.getByRole('button', { name: 'release (Workspace, Manual)' })).toBeVisible()
  await expect(window.getByRole('button', { name: 'database (Workspace, Auto)' })).toBeVisible()
  await expect(window.getByRole('button', { name: 'folder-instructions (Workspace, Always)' })).toBeVisible()
  await expect(window.getByRole('button', { name: 'tone (Global, Always)' })).toBeVisible()

  // Create a steering file through the panel: manual, in the workspace
  await window.getByRole('button', { name: 'New steering file' }).click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Name' }).fill('ui-copy')
  await dialog.getByRole('combobox', { name: 'Inclusion' }).click()
  await window.getByRole('option', { name: 'Manual' }).click()
  await dialog.getByRole('textbox', { name: 'Content' }).fill('STEER-UI-0e1: button labels use sentence case.')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
  const created = join(steeringDir, 'ui-copy.md')
  await expect.poll(() => isWritten(created)).toBe(true)
  expect(readFileSync(created, 'utf-8')).toContain('inclusion: manual')
  await expect(window.getByRole('button', { name: 'ui-copy (Workspace, Manual)' })).toBeVisible()

  // The detail page shows the content; switch it to fileMatch with a pattern and edit the body
  const content = window.getByRole('textbox', { name: 'Content' })
  await expect(content).toHaveValue(/^STEER-UI-0e1: button labels use sentence case\.\n?$/)
  await window.getByRole('combobox', { name: 'Inclusion' }).click()
  await window.getByRole('option', { name: 'File match' }).click()
  await window.getByRole('textbox', { name: 'File pattern' }).fill('**/*.tsx')
  await window.getByRole('textbox', { name: 'Description' }).fill('UI copy rules')
  await content.fill('STEER-UI-EDITED-4c0: button labels use sentence case.')
  await window.getByRole('button', { name: 'Save steering file' }).click()
  await expect.poll(() => readFileSync(created, 'utf-8')).toContain('STEER-UI-EDITED-4c0')
  const saved = readFileSync(created, 'utf-8')
  expect(saved).toContain('inclusion: fileMatch')
  expect(saved).toContain('fileMatchPattern: "**/*.tsx"')
  expect(saved).toContain('description: "UI copy rules"')
  await expect(window.getByRole('button', { name: 'ui-copy (Workspace, File match)' })).toBeVisible()

  // The edited file applies to the chat: a .tsx file is involved
  await window.locator('[data-session-id] > button').first().click()
  const uiTurn = await promptAndWait(window, 'Check [file:src/components/Button.tsx] again', REPLY, 'Check')
  expect(lastUserText(uiTurn.body)).toContain('STEER-UI-EDITED-4c0')

  // Delete it from its detail page
  await openCustomizeEntry(window, 'Steering')
  await window.getByRole('button', { name: 'ui-copy (Workspace, File match)' }).click()
  await window.getByRole('button', { name: 'Delete steering file' }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect.poll(() => existsSync(created)).toBe(false)
  await expect(window.getByRole('button', { name: /^ui-copy / })).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
