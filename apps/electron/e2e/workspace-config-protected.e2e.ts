/**
 * The agent can't raise its own permission level: a workspace's config.json sets the mode new
 * chats start in, so a write to it is a protected path that always asks, in the default
 * (Guarded) mode too.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'

let llm: ToolCallLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

test('a write to the workspace config.json asks, and denying it leaves the file as it was', async ({ launch, profile }) => {
  const workspaceConfig = join(profile.configDir, 'workspaces', 'my-workspace', '.nexgile', 'config.json')
  llm = await startToolCallLlmServer({
    rules: [
      { match: 'switch new chats to execute', tool: 'write', arguments: { path: workspaceConfig, content: '{"defaults":{"permissionMode":"allow-all"}}\n' } },
    ],
  })
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  const before = readFileSync(workspaceConfig, 'utf-8')

  await sendMessage(window, 'please switch new chats to execute')
  await expect(visible(window.getByText('Protected path'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByText(/workspace configuration \(config\.json\)/))).toBeVisible()
  await expect(window.getByRole('button', { name: 'Always Allow' })).toBeHidden()
  await visible(window.getByRole('button', { name: 'Deny' })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).first()).toBeVisible({ timeout: 60_000 })
  expect(readFileSync(workspaceConfig, 'utf-8')).toBe(before)
  expect(pageErrors).toEqual([])
})
