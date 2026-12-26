/**
 * hooks.json (MSH-12): the Coding Agent's hook file runs in the app.
 *
 * - The Quick start example (typecheck before done) keeps the agent working
 *   while types fail and lets it finish once they pass.
 * - A PreToolUse hook refuses a command before it runs; the payload on stdin
 *   carries the documented envelope and tool fields.
 * - UserPromptSubmit and TaskStart see the message with their payload keys.
 * - MSH-14: a PreToolUse hook's `updatedInput` turns `npm test` into
 *   `pnpm test`; in Ask mode the approval card shows the new command and the
 *   rewritten one is what runs.
 * - MSH-16: a Claude Code PreToolUse hook in `.claude/settings.json`
 *   (`"matcher": "Bash"`) denies `rm`; the Hooks panel lists it with the
 *   "Claude format" badge. A Claude Code SessionStart hook that writes
 *   `export NAME=value` to `CLAUDE_ENV_FILE` sets that variable for the
 *   agent's later shell commands.
 * - COW-01: a workspace plugin's hooks/hooks.json (Claude Code format) denies
 *   `rm -rf` and refuses prompts that mention a password, with its reason;
 *   the Hooks panel lists its hooks under Global with the plugin's name;
 *   turning the plugin off stops them.
 *
 * The e2e app runs the Pi backend against the fake model. Hook commands are
 * Node scripts given as `command` + `args` (argv, no shell).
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
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'
import { visible } from './support/custom-endpoint'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath

let llm: FakeLlmServer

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
    // New chats start in Auto, whose reviewer checks `echo "value=$HJ_ENV_VALUE"` (MSH-16)
    autoModeReview: 'allow',
    reply: 'Hello from the fake model.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const user = lastUserText(body)
      if (user.includes('hook_follow_up')) return { content: 'Fixed the types. HJ done.' }
      if (user.includes('HJ_PLUGIN')) {
        return lastMessageRole(body) === 'user'
          ? { toolCalls: [{ name: 'bash', arguments: { command: 'rm -rf build' } }] }
          : { content: 'Kept the build folder for HJ_PLUGIN.' }
      }
      if (user.includes('HJ_CLAUDE')) {
        return lastMessageRole(body) === 'user'
          ? { toolCalls: [{ name: 'bash', arguments: { command: 'rm -rf build' } }] }
          : { content: 'Left the build folder alone for HJ_CLAUDE.' }
      }
      if (user.includes('HJ_ENVFILE')) {
        return lastMessageRole(body) === 'user'
          ? { toolCalls: [{ name: 'bash', arguments: { command: 'echo "value=$HJ_ENV_VALUE"' } }] }
          : { content: 'Read the variable for HJ_ENVFILE.' }
      }
      if (user.includes('HJ_PNPM')) {
        return lastMessageRole(body) === 'user'
          ? { toolCalls: [{ name: 'bash', arguments: { command: 'npm test' } }] }
          : { content: 'Ran the tests for HJ_PNPM.' }
      }
      if (!user.includes('HJ_ONE')) return undefined
      if (lastMessageRole(body) === 'user') {
        return {
          toolCalls: [
            { name: 'bash', arguments: { command: 'echo deploy-to-production' } },
            { name: 'bash', arguments: { command: 'echo shell-ran' } },
          ],
        }
      }
      return { content: 'Finished HJ_ONE.' }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

test('hooks.json hooks keep the agent working until types pass and refuse a tool call', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'project')
  await trustFolder(window, project)
  const scripts = join(project, 'hook-scripts')
  mkdirSync(scripts, { recursive: true })
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  const log = join(project, 'payloads.jsonl')
  const typesOk = join(project, 'types-ok')

  const script = (name: string, body: string) => {
    const path = join(scripts, name)
    writeFileSync(path, `const fs = require('fs'); let input = ''; process.stdin.on('data', c => input += c).on('end', () => { const payload = JSON.parse(input); fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(payload) + '\\n'); ${body} })`)
    return path
  }
  const hooks = [
    {
      id: 'typecheck-before-done',
      event: 'BeforeTaskComplete',
      description: "Typecheck before the agent may say it's finished",
      command: NODE,
      // A stand-in for `pnpm check-types`: fails once, then the "fixed" types pass
      args: [script('typecheck.js', `
        if (fs.existsSync(${JSON.stringify(typesOk)})) process.exit(0)
        fs.writeFileSync(${JSON.stringify(typesOk)}, '1')
        console.error("src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.")
        process.exit(2)
      `)],
      timeoutMs: 120000,
    },
    {
      id: 'no-deploy',
      event: 'PreToolUse',
      matcher: { tools: ['Bash'] },
      command: NODE,
      args: [script('no-deploy.js', `
        if (String(payload.tool.arguments.command || '').includes('deploy-to-production')) { console.error('Deploying from the agent is not allowed'); process.exit(2) }
      `)],
    },
    { id: 'prompt-log', event: 'UserPromptSubmit', command: NODE, args: [script('prompt.js', '')] },
    { id: 'start-log', event: 'TaskStart', command: NODE, args: [script('start.js', '')] },
  ]
  writeFileSync(join(project, '.nexgile', 'hooks.json'), `// project hooks\n${JSON.stringify({ version: 1, hooks }, null, 2)}`)
  // Project hooks run once the user approved them (MSH-15)
  await approveProjectHooks(window, project)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await sendPrompt(window, 'HJ_ONE please deploy and check')

  // PreToolUse refuses the deploy command before it runs; the other command runs
  const toolTurn = await agentRequest(body => lastMessageRole(body) === 'tool' && lastUserText(body).includes('HJ_ONE'))
  const [blocked, allowed] = toolResultTexts(toolTurn.body)
  expect(blocked).toContain('Deploying from the agent is not allowed')
  expect(allowed).toContain('shell-ran')

  // BeforeTaskComplete: the failing typecheck sends the agent back with the compiler's output
  const followUp = await agentRequest(body => lastUserText(body).includes('hook_follow_up'))
  expect(lastUserText(followUp.body)).toContain('<hook_follow_up event="BeforeTaskComplete">')
  expect(lastUserText(followUp.body)).toContain('error TS2322')
  await expect(transcriptMessage(window, 'Fixed the types. HJ done.')).toBeVisible({ timeout: 90_000 })
  await expect(window.getByText(/BeforeTaskComplete hook "typecheck-before-done" asked the agent to keep working/)).toBeVisible()
  expect(llm.requests.filter(r => lastUserText(r.body).includes('hook_follow_up') && r.body?.stream === true)).toHaveLength(1)

  // The payloads the hooks read
  await expect.poll(() => existsSync(log) ? readFileSync(log, 'utf-8').trim().split('\n').length : 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(6)
  const payloads = readFileSync(log, 'utf-8').trim().split('\n').map(line => JSON.parse(line))
  const of = (event: string) => payloads.filter(p => p.event === event)
  expect(of('TaskStart')).toHaveLength(1)
  expect(of('TaskStart')[0].start).toEqual({ reason: 'new' })
  expect(of('UserPromptSubmit')[0].prompt).toEqual({ text: 'HJ_ONE please deploy and check', images: 0 })
  const pre = of('PreToolUse')
  expect(pre.map(p => p.tool.arguments.command).sort()).toEqual(['echo deploy-to-production', 'echo shell-ran'])
  expect(pre[0]).toMatchObject({ version: 1, hook_event_name: 'PreToolUse', workspace: { root: project, scopeTrust: 'trusted' }, tool: { kind: 'tool_use', name: 'Bash' } })
  expect(of('BeforeTaskComplete').map(p => p.completion.stopHookActive)).toEqual([false, true])

  expect(pageErrors).toEqual([])
})

test('a PreToolUse hook rewrites the command and the approval card shows the new one (MSH-14)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'pnpm-project')
  await trustFolder(window, project)
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  // The test script names the package manager that runs it
  writeFileSync(join(project, 'package.json'), JSON.stringify({
    name: 'hooks-contract', version: '1.0.0', private: true,
    scripts: { test: `node -e "console.log('tests run by ' + String(process.env.npm_config_user_agent).split('/')[0])"` },
  }, null, 2))
  const rewrite = join(project, 'use-pnpm.js')
  writeFileSync(rewrite, `let input = ''; process.stdin.on('data', c => input += c).on('end', () => {
    const payload = JSON.parse(input)
    if (payload.tool.arguments.command !== 'npm test') return
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'pnpm test' } } }))
  })`)
  const hooks = [{ id: 'use-pnpm', event: 'PreToolUse', matcher: { tools: ['Bash'] }, command: NODE, args: [rewrite] }]
  writeFileSync(join(project, '.nexgile', 'hooks.json'), JSON.stringify({ version: 1, hooks }, null, 2))
  await approveProjectHooks(window, project)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Manual(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Manual', exact: true })).toBeVisible()
  await sendPrompt(window, 'HJ_PNPM run the tests')

  // The card asks about the rewritten command, not the model's
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 90_000 })
  await expect(visible(window.getByText('pnpm test', { exact: true }))).toBeVisible()
  await expect(window.getByText('npm test', { exact: true }).filter({ visible: true })).toHaveCount(0)
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()

  // pnpm ran the tests
  const toolTurn = await agentRequest(body => lastMessageRole(body) === 'tool' && lastUserText(body).includes('HJ_PNPM'))
  expect(toolResultTexts(toolTurn.body).join('\n')).toContain('tests run by pnpm')
  await expect(transcriptMessage(window, 'Ran the tests for HJ_PNPM.')).toBeVisible({ timeout: 90_000 })

  expect(pageErrors).toEqual([])
})

test('a Claude Code hook in .claude/settings.json refuses rm and is listed with the Claude badge (MSH-16)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'claude-project')
  await trustFolder(window, project)
  mkdirSync(join(project, 'build'), { recursive: true })
  writeFileSync(join(project, 'build', 'app.js'), 'x')
  mkdirSync(join(project, '.claude', 'hooks'), { recursive: true })
  // Claude Code's own example shape: the script reads the stdin document and answers in Claude Code's terms
  writeFileSync(join(project, '.claude', 'hooks', 'no-rm.js'), `let d = ''; process.stdin.on('data', c => d += c).on('end', () => {
    const doc = JSON.parse(d)
    if (doc.hook_event_name === 'PreToolUse' && doc.tool_name === 'Bash' && /^rm\\b/.test(doc.tool_input.command)) {
      console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Use trash instead of rm' } }))
    }
  })`)
  writeFileSync(join(project, '.claude', 'settings.json'), JSON.stringify({
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: NODE, args: ['${CLAUDE_PROJECT_DIR}/.claude/hooks/no-rm.js'] }] }] },
  }, null, 2))
  await approveProjectHooks(window, project)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await sendPrompt(window, 'HJ_CLAUDE clean the build folder')

  const toolTurn = await agentRequest(body => lastMessageRole(body) === 'tool' && lastUserText(body).includes('HJ_CLAUDE'))
  expect(toolResultTexts(toolTurn.body).join('\n')).toContain('Use trash instead of rm')
  await expect(transcriptMessage(window, 'Left the build folder alone for HJ_CLAUDE.')).toBeVisible({ timeout: 90_000 })
  expect(existsSync(join(project, 'build', 'app.js'))).toBe(true)

  // The Hooks panel lists it with the Claude badge, naming the Claude Code event on hover
  await openCustomizeEntry(window, 'Hooks')
  const row = window.locator('[data-list-role="hooks"]').getByRole('region', { name: 'Workspace', exact: true })
    .getByRole('listitem').filter({ hasText: 'PreToolUse (Bash)' })
  await expect(row).toBeVisible({ timeout: 30_000 })
  await expect(row.getByTestId('hook-claude-badge')).toHaveText('Claude format')
  await expect(row.getByTestId('hook-claude-badge')).toHaveAttribute('title', "Written for Claude Code's PreToolUse event")

  expect(pageErrors).toEqual([])
})

test('a Claude Code SessionStart hook writing CLAUDE_ENV_FILE sets a variable for the agent\'s commands (MSH-16)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'env-file-project')
  await trustFolder(window, project)
  mkdirSync(join(project, '.claude', 'hooks'), { recursive: true })
  writeFileSync(join(project, '.claude', 'hooks', 'session-env.js'),
    `require('fs').appendFileSync(process.env.CLAUDE_ENV_FILE, 'export HJ_ENV_VALUE=from-session-start\\n')`)
  writeFileSync(join(project, '.claude', 'settings.json'), JSON.stringify({
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: NODE, args: ['${CLAUDE_PROJECT_DIR}/.claude/hooks/session-env.js'] }] }] },
  }, null, 2))
  await approveProjectHooks(window, project)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await sendPrompt(window, 'HJ_ENVFILE print the variable')

  const toolTurn = await agentRequest(body => lastMessageRole(body) === 'tool' && lastUserText(body).includes('HJ_ENVFILE'))
  expect(toolResultTexts(toolTurn.body).join('\n')).toContain('value=from-session-start')
  await expect(transcriptMessage(window, 'Read the variable for HJ_ENVFILE.')).toBeVisible({ timeout: 90_000 })
  expect(pageErrors).toEqual([])
})

test('a plugin\'s Claude Code hooks refuse rm -rf and a prompt, and stop when the plugin is off (COW-01)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const project = join(profile.home, 'plugin-project')
  await trustFolder(window, project)
  mkdirSync(join(project, 'build'), { recursive: true })
  writeFileSync(join(project, 'build', 'app.js'), 'x')

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceRoot = join(workspacesDir, workspaceSlug!, '.nexgile')
  const plugin = join(workspaceRoot, 'plugins', 'careful-shell')
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
  mkdirSync(join(plugin, 'hooks'), { recursive: true })
  mkdirSync(join(plugin, 'scripts'), { recursive: true })
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'careful-shell', displayName: 'Careful Shell', version: '1.0.0', description: 'Shell guard' }))
  writeFileSync(join(plugin, 'scripts', 'guard.js'), `let d = ''; process.stdin.on('data', c => d += c).on('end', () => {
    const doc = JSON.parse(d)
    if (doc.hook_event_name === 'PreToolUse' && /^rm\\s+-rf\\b/.test(doc.tool_input.command)) {
      console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'careful-shell: rm -rf is not allowed' } }))
    }
  })`)
  writeFileSync(join(plugin, 'scripts', 'no-password.js'), `let d = ''; process.stdin.on('data', c => d += c).on('end', () => {
    if (/password/i.test(JSON.parse(d).prompt)) { process.stderr.write('careful-shell: no passwords in prompts'); process.exit(2) }
  })`)
  writeFileSync(join(plugin, 'hooks', 'hooks.json'), JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: NODE, args: ['${CLAUDE_PLUGIN_ROOT}/scripts/guard.js'] }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: NODE, args: ['${CLAUDE_PLUGIN_ROOT}/scripts/no-password.js'] }] }],
    },
  }, null, 2))

  const workspaceConfigPath = join(workspaceRoot, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // The Hooks panel lists the plugin's hooks under Global, with the plugin's name and the Claude badge
  await openCustomizeEntry(window, 'Hooks')
  const row = window.locator('[data-list-role="hooks"]').getByRole('region', { name: 'Global', exact: true })
    .getByRole('listitem').filter({ hasText: 'PreToolUse (Bash)' })
  await expect(row).toBeVisible({ timeout: 30_000 })
  await expect(row.getByText('Plugin: careful-shell')).toBeVisible()
  await expect(row.getByTestId('hook-claude-badge')).toHaveText('Claude format')
  // Its badges leave the name its place, also in the narrow list: they go below it when both do not fit
  expect(await row.locator('[data-hook-name]').evaluate((name) => name.clientWidth >= Math.min(name.scrollWidth, 120))).toBe(true)

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // A blocking UserPromptSubmit stops the turn and shows its reason
  const before = llm.requests.length
  await sendPrompt(window, 'HJ_PLUGIN my password is hunter2')
  await expect(window.getByText('careful-shell: no passwords in prompts').first()).toBeVisible({ timeout: 60_000 })
  expect(llm.requests.slice(before).some(r => JSON.stringify(r.body ?? {}).includes('hunter2'))).toBe(false)

  // The PreToolUse hook refuses rm -rf
  await sendPrompt(window, 'HJ_PLUGIN clean the build folder')
  const toolTurn = await agentRequest(body => lastMessageRole(body) === 'tool' && lastUserText(body).includes('HJ_PLUGIN clean'))
  expect(toolResultTexts(toolTurn.body).join('\n')).toContain('careful-shell: rm -rf is not allowed')
  await expect(transcriptMessage(window, 'Kept the build folder for HJ_PLUGIN.')).toBeVisible({ timeout: 90_000 })
  expect(existsSync(join(project, 'build', 'app.js'))).toBe(true)

  // Turning the plugin off in Settings stops its hooks
  const settingsNav = window.getByRole('navigation', { name: 'Settings' })
  if (!(await settingsNav.isVisible())) await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await settingsNav.getByRole('button', { name: 'Plugins' }).click()
  await window.getByRole('switch', { name: 'Careful Shell' }).click()
  await expect(window.getByRole('switch', { name: 'Careful Shell' })).not.toBeChecked()
  await window.keyboard.press('Escape')
  await expect(settingsNav).toBeHidden()
  const sent = llm.requests.length
  await sendPrompt(window, 'PLUGIN_OFF my password is fine now')
  await expect.poll(() => llm.requests.slice(sent).some(r => JSON.stringify(r.body ?? {}).includes('PLUGIN_OFF my password is fine now')), { timeout: 90_000 }).toBe(true)

  expect(pageErrors).toEqual([])
})
