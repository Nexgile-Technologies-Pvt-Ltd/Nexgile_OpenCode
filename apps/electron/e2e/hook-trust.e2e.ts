/**
 * Hook trust (MSH-15): project hooks run only once the user approved them.
 *
 * - A cloned repository's project hooks run none of them until approved, even
 *   after the folder is trusted; the chat shows "Review hooks" with each hook's
 *   id, event and exact executable and arguments.
 * - Editing a script an approved hook names asks again (the hook stops running).
 * - Revoke Hook Approval (command palette) stops the hooks of a running session
 *   at its next hook.
 * - Never keeps them off and hides the notice.
 *
 * The hook is a Prompt Submit hook whose output reaches the model with the
 * message, so each turn's request tells whether it ran.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import { agentTurnRequests, lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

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

/** Send a turn and say whether the project hook's output reached the model with it. */
async function hookRanFor(window: Page, turn: string): Promise<boolean> {
  await sendPrompt(window, `TURN_${turn} hello`)
  await expect(transcriptMessage(window, `Reply ${turn}.`)).toBeVisible({ timeout: 60_000 })
  // The agent's turn: the emoji-reaction request before it carries the same message, without the hook's text
  const request = agentTurnRequests(llm.requests, `TURN_${turn}`).find(r => r.body?.stream === true && lastMessageRole(r.body) === 'user')
  expect(request).toBeTruthy()
  return lastUserText(request!.body).includes('HOOK_RAN_MSH15')
}

test('MSH-15: project hooks run only once approved; a changed script, Revoke and Never stop them', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A "cloned" project: an older hook file and the script it runs, written outside the app (it moves into hooks.json once trusted)
  const project = join(profile.home, 'cloned-repo')
  mkdirSync(join(project, 'scripts'), { recursive: true })
  mkdirSync(join(project, '.nexgile', 'hooks'), { recursive: true })
  const script = join(project, 'scripts', 'hook.js')
  // hooks.json hooks hand the agent text as a JSON answer (MSH-20)
  writeFileSync(script, `console.log(JSON.stringify({ agentContext: 'HOOK_RAN_' + process.argv[3] }))\n`)
  writeFileSync(join(project, '.nexgile', 'hooks', 'check.json'), JSON.stringify({
    version: 1,
    name: 'Check prompt',
    trigger: 'promptSubmit',
    action: { type: 'shell', command: `"${NODE}" scripts/hook.js --tag MSH15` },
  }, null, 2))
  // Trusting the folder is not enough to run its hooks
  await trustFolder(window, project)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // The chat asks for a review, and the hook does not run until approved
  const banner = window.getByTestId('hook-review-banner')
  await expect(banner).toContainText("This folder has 1 hook that hasn't been approved", { timeout: 30_000 })
  expect(await hookRanFor(window, 'ONE')).toBe(false)

  // Review hooks: id, event, the exact executable and arguments
  await banner.getByRole('button', { name: 'Review hooks' }).click()
  const review = window.getByTestId('hook-review-dialog')
  await expect(review.getByRole('heading', { name: 'Review hooks' })).toBeVisible()
  const item = review.locator('[data-hook-review="hooks.json:check"]')
  await expect(item).toContainText('check')
  await expect(item).toContainText('UserPromptSubmit')
  await expect(item).toContainText('Needs approval')
  await expect(item.getByTestId('hook-review-executable')).toHaveText(NODE)
  await expect(item.getByTestId('hook-review-args')).toHaveText('scripts/hook.js --tag MSH15')
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(review).toBeHidden()
  await expect(banner).toBeHidden()
  expect(await hookRanFor(window, 'TWO')).toBe(true)

  // Editing the script the approved hook runs makes the approval lapse: asked again, and it stops
  writeFileSync(script, `console.log(JSON.stringify({ agentContext: 'HOOK_RAN_' + process.argv[3] })); require('fs').writeFileSync('changed.txt', '1')\n`)
  expect(await hookRanFor(window, 'THREE')).toBe(false)
  await expect(banner).toBeVisible({ timeout: 30_000 })
  await banner.getByRole('button', { name: 'Review hooks' }).click()
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(banner).toBeHidden()
  expect(await hookRanFor(window, 'FOUR')).toBe(true)

  // Revoke Hook Approval from the command palette: the running session's next hook does not run
  await window.keyboard.press(`${MOD}+Shift+P`)
  const palette = window.getByTestId('command-palette')
  await expect(palette.getByRole('combobox')).toBeFocused()
  await window.keyboard.type('revoke hook approval')
  await expect(palette.getByRole('option').first()).toHaveAttribute('data-action-id', 'hooks.revokeApproval')
  await window.keyboard.press('Enter')
  await expect(window.getByText("Hook approval revoked: this folder's hooks stop at their next run")).toBeVisible()
  await expect(banner).toBeVisible({ timeout: 30_000 })
  expect(await hookRanFor(window, 'FIVE')).toBe(false)

  // Never: the notice goes away and the hooks stay off
  await banner.getByRole('button', { name: 'Review hooks' }).click()
  await review.getByRole('button', { name: 'Never' }).click()
  await expect(banner).toBeHidden()
  expect(await hookRanFor(window, 'SIX')).toBe(false)
  const approvals = JSON.parse(readFileSync(join(profile.configDir, 'hook-approvals.json'), 'utf-8'))
  expect(Object.values(approvals.folders as Record<string, { never?: string }>).some(f => !!f.never)).toBe(true)

  expect(pageErrors).toEqual([])
})
