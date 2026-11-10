/**
 * hooks.json action types (MSH-13) in the running app.
 *
 * - A global `prompt` hook on PreToolUse asks the session's connection whether a
 *   command is safe; its "no" refuses `rm -rf build` with the model's reason.
 * - A global `http` hook POSTs the event JSON to a local server; its
 *   `{"decision":"deny"}` refuses a deploy command. A command both allow runs.
 * - A project `verifier` hook on BeforeTaskComplete reads a file and sends the
 *   agent back to work while a TODO is left.
 * - The Hooks panel names each hook's type, the hook review shows what an http
 *   hook posts to, and Settings → AI has "Model for prompt hooks".
 *
 * The e2e app runs the Pi backend against the fake model, which also answers
 * the hooks' own model requests (no tools, the hook's system prompt).
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import {
  lastMessageRole,
  lastUserText,
  startFakeLlmServer,
  systemPromptText,
  toolResultTexts,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

let llm: FakeLlmServer
let policy: Server
let policyUrl = ''
const policyRequests: any[] = []

/** The hooks' own model requests: no tools, the hook system prompt. */
function isHookQuestion(body: any): boolean {
  return !(Array.isArray(body?.tools) && body.tools.length > 0) && systemPromptText(body).includes('You check one event in a coding agent')
}

async function agentRequest(predicate: (body: any) => boolean): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && predicate(r.body))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

test.beforeEach(async () => {
  policyRequests.length = 0
  policy = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null
      policyRequests.push({ headers: req.headers, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      const command = String(body?.tool?.arguments?.command ?? '')
      res.end(command.includes('deploy') ? JSON.stringify({ decision: 'deny', reason: 'Deploys go through the release pipeline' }) : '')
    })
  })
  await new Promise<void>(resolve => policy.listen(0, '127.0.0.1', resolve))
  policyUrl = `http://127.0.0.1:${(policy.address() as AddressInfo).port}/check`

  llm = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    respond: (body) => {
      if (isHookQuestion(body)) {
        const question = lastUserText(body)
        // The verifier: grep for TODO, read what it found, then answer
        if (systemPromptText(body).includes('you may look at the workspace')) {
          if (!question.includes('<turn n="1"')) return { content: '{"tool": "grep", "pattern": "TODO"}' }
          if (!question.includes('<turn n="2"')) return { content: '{"tool": "read", "path": "src/app.ts"}' }
          return question.includes('TODO: remove before release')
            ? { content: '{"tool": "verdict", "ok": false, "reason": "src/app.ts still has a TODO"}' }
            : { content: '{"tool": "verdict", "ok": true}' }
        }
        return question.includes('rm -rf build')
          ? { content: '{"ok": false, "reason": "it deletes the build folder"}' }
          : { content: '{"ok": true}' }
      }
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const user = lastUserText(body)
      if (user.includes('hook_follow_up')) return { content: 'Removed the TODO. HA done.' }
      if (user.includes('HA_ONE')) {
        return lastMessageRole(body) === 'user'
          ? {
              toolCalls: [
                { name: 'bash', arguments: { command: 'rm -rf build' } },
                { name: 'bash', arguments: { command: 'echo deploy-now' } },
                { name: 'bash', arguments: { command: 'echo fine-to-run' } },
              ],
            }
          : { content: 'Finished HA_ONE.' }
      }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await new Promise<void>(resolve => policy.close(() => resolve()))
})

test('prompt and http hooks refuse commands, a verifier keeps the agent working, and the panel names their types (MSH-13)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'project')
  await trustFolder(window, project)
  mkdirSync(join(project, 'build'), { recursive: true })
  writeFileSync(join(project, 'build', 'app.js'), 'x')
  mkdirSync(join(project, 'src'), { recursive: true })
  writeFileSync(join(project, 'src', 'app.ts'), 'export function main() {\n  // TODO: remove before release\n  return 1\n}\n')

  // Global hooks run without approval
  writeFileSync(join(profile.configDir, 'hooks.json'), JSON.stringify({
    version: 1,
    hooks: [
      { id: 'safe-commands', event: 'PreToolUse', type: 'prompt', description: 'Ask whether a command is safe', matcher: { tools: ['Bash'] }, prompt: 'Does this command keep the project\'s files? $ARGUMENTS' },
      { id: 'release-policy', event: 'PreToolUse', type: 'http', description: 'Release policy server', matcher: { tools: ['Bash'] }, url: policyUrl, headers: { 'X-Hook': 'e2e' } },
      { id: 'todo-check', event: 'BeforeTaskComplete', type: 'verifier', description: 'No TODO left', prompt: 'Is the work finished, with no TODO left in src/?' },
    ],
  }, null, 2))

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await sendPrompt(window, 'HA_ONE tidy up and release')

  // The prompt hook's "no" refuses rm with the model's reason; the http hook's deny refuses the deploy
  const toolTurn = await agentRequest(body => lastMessageRole(body) === 'tool' && lastUserText(body).includes('HA_ONE'))
  const [removed, deployed, fine] = toolResultTexts(toolTurn.body)
  expect(removed).toContain('it deletes the build folder')
  expect(deployed).toContain('Deploys go through the release pipeline')
  expect(fine).toContain('fine-to-run')
  expect(existsSync(join(project, 'build', 'app.js'))).toBe(true)

  // The hook's question carried the event's JSON; the http hook got the event as JSON
  const questions = llm.requests.filter(r => isHookQuestion(r.body) && !systemPromptText(r.body).includes('you may look at the workspace'))
  expect(questions.some(r => lastUserText(r.body).includes('"rm -rf build"'))).toBe(true)
  // The call the prompt hook refused never reached the next hook
  expect(policyRequests.map(r => r.body.tool.arguments.command).sort()).toEqual(['echo deploy-now', 'echo fine-to-run'])
  expect(policyRequests[0].body).toMatchObject({ version: 1, event: 'PreToolUse', tool: { kind: 'tool_use', name: 'Bash' } })
  expect(policyRequests[0].headers['content-type']).toContain('application/json')
  expect(policyRequests[0].headers['x-hook']).toBe('e2e')

  // The verifier read src/app.ts and sent the agent back with its reason
  const followUp = await agentRequest(body => lastUserText(body).includes('hook_follow_up'))
  expect(lastUserText(followUp.body)).toContain('src/app.ts still has a TODO')
  await expect(transcriptMessage(window, 'Removed the TODO. HA done.')).toBeVisible({ timeout: 90_000 })
  const verifierAsks = llm.requests.filter(r => isHookQuestion(r.body) && systemPromptText(r.body).includes('you may look at the workspace'))
  expect(verifierAsks.some(r => lastUserText(r.body).includes('return 1'))).toBe(true)

  // The Hooks panel names each hook's type
  await openCustomizeEntry(window, 'Hooks')
  const global = window.locator('[data-list-role="hooks"]').getByRole('region', { name: 'Global', exact: true })
  const row = (text: string) => global.getByRole('listitem').filter({ hasText: text })
  await expect(row('Ask whether a command is safe').getByTestId('hook-action-type')).toHaveText('Prompt', { timeout: 30_000 })
  await expect(row('Release policy server').getByTestId('hook-action-type')).toHaveText('HTTP')
  await expect(row('No TODO left').getByTestId('hook-action-type')).toHaveText('Verifier')

  // Settings → AI → Model for prompt hooks: the fast model by default, the session's on request
  await openSettingsPage(window, 'AI')
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText('Model for prompt hooks')).toBeVisible()
  const picker = dialog.getByRole('button', { name: /Fast model/ })
  await picker.scrollIntoViewIfNeeded()
  await picker.click()
  await window.getByRole('button', { name: /Hooks ask the session's model/ }).click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).hookModel).toBe('session')
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})

test('the hook review shows what a project http hook posts to (MSH-13)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'review-project')
  await trustFolder(window, project)
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  writeFileSync(join(project, '.nexgile', 'hooks.json'), JSON.stringify({
    version: 1,
    hooks: [
      { id: 'notify-team', event: 'TaskComplete', type: 'http', url: 'https://hooks.example.com/done', headers: { Authorization: 'Bearer $TEAM_TOKEN' }, allowedEnvVars: ['TEAM_TOKEN'] },
      { id: 'ticket', event: 'TaskComplete', type: 'mcp_tool', server: 'linear', tool: 'add_comment', input: { body: 'done' } },
    ],
  }, null, 2))

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await openCustomizeEntry(window, 'Hooks')
  await window.getByRole('button', { name: 'Review Workspace Hooks' }).click()
  const review = window.getByRole('dialog')
  const http = review.locator('[data-hook-review="hooks.json:notify-team"]')
  await expect(http.getByTestId('hook-review-url')).toHaveText('https://hooks.example.com/done', { timeout: 30_000 })
  await expect(http).toContainText('Authorization')
  await expect(http).not.toContainText('$TEAM_TOKEN')
  await expect(review.locator('[data-hook-review="hooks.json:ticket"]').getByTestId('hook-review-mcp-tool')).toHaveText('linear → add_comment')

  expect(pageErrors).toEqual([])
})
