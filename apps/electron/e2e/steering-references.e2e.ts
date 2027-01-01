/**
 * Steering file references (E6-3), end to end.
 *
 * KR-101  A steering file references project files with `#[[file:path]]` and
 *         folders with `#[[folder:path]]`; the referenced content reaches the
 *         model with the steering file, files the agent ignore files exclude
 *         stay out, an edit to a referenced file is sent on the next message,
 *         and the steering file's page lists its references.
 *
 * The app runs the Pi backend against the fake model; assertions about what
 * the agent sees read the requests the fake model recorded.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt } from './support/setup'
import { steeringRow } from './support/steering'

const REPLY = 'Noted the references.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** Send a prompt, wait for the reply, and return the agent request for it. */
async function promptAndWait(window: Page, prompt: string): Promise<RecordedRequest> {
  const before = llm.requests.length
  await sendPrompt(window, prompt)
  const forPrompt = () => llm.requests.slice(before).filter(r =>
    r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(prompt))
  await expect.poll(() => forPrompt().length, { timeout: 90_000 }).toBeGreaterThan(0)
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 90_000 })
  return forPrompt()[0]!
}

test('steering files include the files and folders they reference', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The project: the workspace's default working directory
  const project = join(profile.home, 'project')
  // Project steering files load only from trusted folders (#15)
  await trustFolder(window, project)
  write(join(project, 'api', 'openapi.yaml'), 'openapi: 3.1.0\ninfo:\n  title: REF-API-SPEC-61a\n')
  write(join(project, 'src', 'components', 'Button.tsx'), 'export function Button() { return null } // REF-BUTTON-2c9\n')
  write(join(project, 'src', 'components', 'forms', 'Field.tsx'), 'export function Field() { return null } // REF-FIELD-8d4\n')
  write(join(project, 'src', 'components', 'secrets.local.ts'), 'export const key = "REF-SECRET-0f0"\n')
  write(join(project, '.nexgileignore'), '*.local.ts\n')
  write(join(project, '.nexgile', 'steering', 'api.md'), [
    '---',
    'inclusion: always',
    '---',
    'REF-STEER-BODY-4b7: the API follows #[[file:api/openapi.yaml]].',
    '',
    'Components live in #[[folder:src/components]].',
    '',
    'Old notes: #[[file:docs/missing.md]]',
    '',
  ].join('\n'))
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // The referenced file and folder content reach the model with the steering file
  const first = await promptAndWait(window, 'Summarize the API rules')
  const text = lastUserText(first.body)
  expect(text).toContain('REF-STEER-BODY-4b7')
  expect(text).toContain('<referenced_file path="api/openapi.yaml">')
  expect(text).toContain('REF-API-SPEC-61a')
  expect(text).toContain('<referenced_folder path="src/components">')
  expect(text).toContain('- Button.tsx')
  expect(text).toContain('- forms/Field.tsx')
  expect(text).toContain('REF-BUTTON-2c9')
  expect(text).toContain('REF-FIELD-8d4')
  expect(text).toContain('[file not found: docs/missing.md]')
  expect(text).not.toContain('#[[file:api/openapi.yaml]]')
  // The agent ignore files keep a file out, even inside a referenced folder
  expect(text).not.toContain('REF-SECRET-0f0')
  expect(text).not.toContain('secrets.local.ts')

  // Unchanged references are not sent again; an edit to a referenced file is
  const second = await promptAndWait(window, 'Anything else?')
  expect(lastUserText(second.body)).not.toContain('REF-API-SPEC-61a')
  write(join(project, 'api', 'openapi.yaml'), 'openapi: 3.1.0\ninfo:\n  title: REF-API-SPEC-EDITED-93e\n')
  const third = await promptAndWait(window, 'And now?')
  expect(lastUserText(third.body)).toContain('REF-API-SPEC-EDITED-93e')

  // The steering file's page lists its references and whether each resolves
  await openCustomizeEntry(window, 'Steering')
  await steeringRow(window, 'api', 'Always').click()
  await expect(window.getByText('File references')).toBeVisible()
  await expect(window.locator('[data-steering-reference="api/openapi.yaml"]')).toContainText('Found')
  await expect(window.locator('[data-steering-reference="src/components"]')).toContainText('Found')
  await expect(window.locator('[data-steering-reference="docs/missing.md"]')).toContainText('Not found')

  expect(pageErrors).toEqual([])
})
