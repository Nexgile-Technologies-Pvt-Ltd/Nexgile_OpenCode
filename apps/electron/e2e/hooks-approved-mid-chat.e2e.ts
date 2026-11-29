/**
 * Hooks added to a trusted folder while a chat in it is open: they don't run until approved,
 * and once approved from that chat's "Review hooks" banner they run in that same chat.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import { agentTurnRequests, lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    respond: (body) => {
      const match = /TURN_(\w+)/.exec(lastUserText(body))
      return match ? { content: `Reply ${match[1]}.` } : undefined
    },
    reply: 'Hello.',
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function hookRanFor(window: Page, turn: string): Promise<boolean> {
  await sendPrompt(window, `TURN_${turn} hello`)
  await expect(transcriptMessage(window, `Reply ${turn}.`)).toBeVisible({ timeout: 60_000 })
  // The chat's own request, which carries the agent's tools: the request that picks an emoji
  // reaction to the message (agentReactions) quotes the message too, without the hook's context
  const request = agentTurnRequests(llm.requests, `TURN_${turn}`).find(r => r.body?.stream === true && lastMessageRole(r.body) === 'user')
  expect(request).toBeTruthy()
  return lastUserText(request!.body).includes('HOOK_RAN_MIDCHAT')
}

test('hooks added while a chat is open run there once approved from that chat', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'repo')
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  await trustFolder(window, project)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // A chat in the folder, started before the folder has any hooks
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  expect(await hookRanFor(window, 'ONE')).toBe(false)

  // Hooks arrive (a pull, a teammate's commit): not approved, so they don't run
  writeFileSync(join(project, 'hook.js'), `console.log(JSON.stringify({ agentContext: 'HOOK_RAN_MIDCHAT' }))\n`)
  writeFileSync(join(project, '.nexgile', 'hooks.json'), JSON.stringify({
    hooks: [{ id: 'mid-chat', event: 'UserPromptSubmit', command: NODE, args: ['hook.js'] }],
  }, null, 2))
  const banner = window.getByTestId('hook-review-banner')
  await expect(banner).toBeVisible({ timeout: 30_000 })
  expect(await hookRanFor(window, 'TWO')).toBe(false)

  // Approved from this chat: the hook runs in this chat
  await banner.getByRole('button', { name: 'Review hooks' }).click()
  const review = window.getByTestId('hook-review-dialog')
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(banner).toBeHidden()
  expect(await hookRanFor(window, 'THREE')).toBe(true)

  expect(pageErrors).toEqual([])
})
