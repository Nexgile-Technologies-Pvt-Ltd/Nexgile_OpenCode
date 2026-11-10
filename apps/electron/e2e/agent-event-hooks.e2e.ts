/**
 * Agent-event hooks (E7-2): hook files whose trigger is an agent event run
 * their action in the chat, and some can block the step.
 *
 * KR-80  Prompt Submit: a hook adds its output to the message, and a failing
 *        one blocks the prompt (the model never sees it).
 * KR-81  Agent Stop: a failing check makes the agent continue to fix it.
 * KR-82  Session Start: runs on the first message of a new session.
 * KR-83  Pre/Post Compaction: run around /compact.
 * KR-84  Pre Tool Use: matches the `shell` category, blocks a deploy command, and its
 *        output reaches the model with the tool's result.
 * KR-85  Post Tool Use: matches the `read` category; its output reaches the
 *        model with the tool's result.
 * KR-88  Shell actions: output is added to the agent's context; a non-zero exit
 *        blocks the step.
 *
 * The e2e app runs the Pi backend against the fake model, which is scripted to
 * call Pi's `bash` and `read` tools; the test checks what the agent sends back
 * to the model. Hook commands are small Node scripts, so they run the same in
 * sh and cmd.exe.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { approveProjectHooks, trustFolder } from './support/trust'
import {
  lastMessageRole,
  lastUserText,
  startFakeLlmServer,
  toolResultTexts,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath
const NOTES = 'NOTES-CONTENT-5521'

let llm: FakeLlmServer

/** A hook command that runs a Node script (quoted for sh and cmd.exe). */
function nodeCommand(script: string): string {
  return `"${NODE}" "${script}"`
}

/** The first agent request matching `predicate`, waiting for it. */
async function agentRequest(predicate: (body: any) => boolean): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && predicate(r.body))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const user = lastUserText(body)
      if (user.includes('hook_follow_up')) return { content: 'Fixed the failing test.' }
      // Long replies, so /compact has something to compact (Pi keeps the last ~20k tokens)
      const big = /BIG_(ONE|TWO)/.exec(user)
      if (big) return { content: `Long answer ${big[1]}: ${'lorem ipsum dolor sit amet '.repeat(4000)}` }
      if (!user.includes('HOOKS_ONE')) return undefined
      if (lastMessageRole(body) === 'user') {
        return {
          toolCalls: [
            { name: 'bash', arguments: { command: 'echo deploy-to-production' } },
            { name: 'bash', arguments: { command: 'echo shell-ran' } },
            { name: 'read', arguments: { path: 'notes.txt' } },
          ],
        }
      }
      return { content: 'Finished HOOKS_ONE.' }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

test('agent-event hooks run their actions, add output to the context and block prompts and tool calls', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The project: the workspace's default working directory, with hook files and their scripts.
  const project = join(profile.home, 'project')
  // Project hook files load only from trusted folders (#15)
  await trustFolder(window, project)
  const scripts = join(project, 'hook-scripts')
  const hooksDir = join(project, '.nexgile', 'hooks')
  mkdirSync(scripts, { recursive: true })
  mkdirSync(hooksDir, { recursive: true })
  writeFileSync(join(project, 'notes.txt'), NOTES)

  const script = (name: string, body: string) => {
    const path = join(scripts, name)
    writeFileSync(path, body)
    return nodeCommand(path)
  }
  const hook = (id: string, definition: Record<string, unknown>) =>
    writeFileSync(join(hooksDir, `${id}.json`), JSON.stringify({ version: 1, ...definition }, null, 2))

  hook('session-start', {
    name: 'Session context',
    trigger: 'sessionStart',
    action: { type: 'shell', command: script('session.js', `console.log('SESSION_CTX_7731')`) },
  })
  hook('prompt-guard', {
    name: 'Prompt guard',
    trigger: 'promptSubmit',
    action: {
      type: 'shell',
      command: script('prompt.js', `
        if ((process.env.NEXGILE_PROMPT || '').includes('FORBIDDEN')) {
          console.error('Prompts may not contain FORBIDDEN')
          process.exit(1)
        }
        console.log('PROMPT_CTX_4410')
      `),
    },
  })
  hook('shell-guard', {
    name: 'Shell guard',
    trigger: 'preToolUse',
    matcher: ['shell'],
    action: {
      type: 'shell',
      command: script('shell-guard.js', `
        if ((process.env.NEXGILE_TOOL_INPUT || '').includes('deploy-to-production')) {
          console.error('Deploying from the agent is not allowed')
          process.exit(2)
        }
        console.log('PRE_SHELL_OK')
      `),
    },
  })
  hook('post-read', {
    name: 'After reads',
    trigger: 'postToolUse',
    matcher: ['read'],
    action: { type: 'shell', command: script('post-read.js', `console.log('POST_READ_9902 ' + process.env.NEXGILE_TOOL_NAME + ' error=' + process.env.NEXGILE_TOOL_IS_ERROR)`) },
  })
  const stopMarker = join(project, 'stop-ok')
  hook('stop-check', {
    name: 'Run the tests',
    trigger: 'agentStop',
    action: {
      type: 'shell',
      command: script('stop.js', `
        const fs = require('fs')
        if (fs.existsSync(${JSON.stringify(stopMarker)})) { console.log('all tests pass'); process.exit(0) }
        fs.writeFileSync(${JSON.stringify(stopMarker)}, '1')
        console.error('1 test failed: math.test.ts')
        process.exit(1)
      `),
    },
  })
  const compactLog = join(project, 'compact.log')
  for (const trigger of ['preCompact', 'postCompact']) {
    hook(`${trigger}-log`, {
      name: `${trigger} log`,
      trigger,
      action: { type: 'shell', command: script(`${trigger}.js`, `require('fs').appendFileSync(${JSON.stringify(compactLog)}, ${JSON.stringify(trigger)} + '\\n')`) },
    })
  }
  // Project hooks run once the user approved them (MSH-15)
  await approveProjectHooks(window, project)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceDir = join(workspacesDir, workspaceSlug!)
  const workspaceConfigPath = join(workspaceDir, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // Turn 1: Session Start and Prompt Submit output reach the model with the message (KR-82, KR-80, KR-88).
  await sendPrompt(window, 'HOOKS_ONE please clean up and read the notes')
  const first = await agentRequest(body => lastMessageRole(body) === 'user' && lastUserText(body).includes('HOOKS_ONE'))
  const firstText = lastUserText(first.body)
  expect(firstText).toContain('<hook_output hook="Session context" trigger="sessionStart">')
  expect(firstText).toContain('SESSION_CTX_7731')
  expect(firstText).toContain('<hook_output hook="Prompt guard" trigger="promptSubmit">')
  expect(firstText).toContain('PROMPT_CTX_4410')

  // Tool calls: Pre Tool Use blocks the deploy command and passes other shell commands; Post Tool Use runs after the read (KR-84, KR-85).
  const toolTurn = await agentRequest(body => lastMessageRole(body) === 'tool' && lastUserText(body).includes('HOOKS_ONE'))
  const [blocked, allowed, read] = toolResultTexts(toolTurn.body)
  expect(blocked).toContain('Blocked by hook "Shell guard" (exit code 2)')
  expect(blocked).toContain('Deploying from the agent is not allowed')
  expect(allowed).toContain('shell-ran')
  expect(allowed).toContain('PRE_SHELL_OK')
  expect(read).toContain(NOTES)
  expect(read).toContain('POST_READ_9902 Read error=0')
  expect(blocked).not.toContain('POST_READ_9902')

  // Agent Stop: the failing check starts a follow-up turn; once it passes the turn ends (KR-81).
  const followUp = await agentRequest(body => lastUserText(body).includes('hook_follow_up'))
  expect(lastUserText(followUp.body)).toContain('The "Run the tests" hook failed (exit code 1)')
  expect(lastUserText(followUp.body)).toContain('1 test failed: math.test.ts')
  await expect(transcriptMessage(window, 'Fixed the failing test.')).toBeVisible({ timeout: 90_000 })
  await expect(window.getByText(/Agent Stop hook "Run the tests" asked the agent to continue/)).toBeVisible()
  expect(llm.requests.filter(r => lastUserText(r.body).includes('hook_follow_up') && r.body?.stream === true)).toHaveLength(1)

  // Turn 2: a failing Prompt Submit hook blocks the prompt; the model never sees it (KR-80).
  await sendPrompt(window, 'FORBIDDEN request')
  await expect(window.getByText(/Blocked by hook "Prompt guard" \(exit code 1\)/).first()).toBeVisible({ timeout: 30_000 })
  await expect(window.getByText('Prompts may not contain FORBIDDEN').first()).toBeVisible()
  expect(llm.requests.some(r => lastUserText(r.body).includes('FORBIDDEN request'))).toBe(false)

  // Turn 3: /compact runs the Pre and Post Compaction hooks (KR-83), after two long turns.
  for (const marker of ['BIG_ONE', 'BIG_TWO']) {
    await sendPrompt(window, `${marker} tell me a lot`)
    await expect(window.getByText(`Long answer ${marker.slice(4)}:`, { exact: false }).first()).toBeVisible({ timeout: 90_000 })
  }
  await sendPrompt(window, '/compact')
  await expect.poll(() => existsSync(compactLog) ? readFileSync(compactLog, 'utf-8') : '', { timeout: 90_000 }).toBe('preCompact\npostCompact\n')

  // Every event run is recorded in the hook run history (the Hooks panel and the Output panel).
  const history = readFileSync(join(workspaceDir, 'hooks-history.jsonl'), 'utf-8').trim().split('\n').map(line => JSON.parse(line))
  const runsOf = (hookId: string) => history.filter(run => run.hookId === hookId && run.source === 'event')
  expect(runsOf('session-start')).toHaveLength(1)
  // The two tool-call hook runs happen in parallel, so they can be recorded in either order.
  const shellGuardRuns = runsOf('shell-guard')
  expect(shellGuardRuns.map(run => run.ok).sort()).toEqual([false, true])
  expect(shellGuardRuns.find(run => !run.ok)).toMatchObject({ trigger: 'preToolUse', exitCode: 2, toolName: 'Bash' })
  expect(runsOf('post-read')).toHaveLength(1)
  expect(runsOf('stop-check').map(run => run.ok)).toEqual([false, true, true, true])

  expect(pageErrors).toEqual([])
})
