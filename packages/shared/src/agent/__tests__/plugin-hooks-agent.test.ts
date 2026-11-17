/**
 * Plugin hooks in both backends (COW-01): a workspace plugin whose PreToolUse
 * hook denies `rm -rf` refuses the Bash call in Pi and Claude sessions; its
 * blocking UserPromptSubmit stops the turn with its reason; disabling the
 * plugin stops its hooks.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import type { BackendConfig } from '../backend/types.ts'
import type { AgentEvent } from '@nexgile/core/types'
import { getWorkspacePluginsPath } from '../../plugins/paths.ts'
import { setPluginEnabled } from '../../plugins/install.ts'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'
import { ensureConfigDir } from '../../config/storage.ts'

// An agent reads config-defaults.json from the (temporary) config folder: set it up here, not
// rely on an earlier test file having done it
ensureConfigDir()
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

const SESSION = 'plugin-hooks-agent'
const savedClaudeDir = process.env.CLAUDE_CONFIG_DIR
let workspaceRoot = ''
let projectRoot = ''

const DENY_RM_RF = `let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const doc=JSON.parse(d);if(/^rm\\s+-rf\\b/.test(String(doc.tool_input&&doc.tool_input.command)))console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'careful-shell: rm -rf is not allowed'}}))})`

beforeEach(() => {
  workspaceRoot = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-hooks-agent-ws-')))
  projectRoot = join(workspaceRoot, 'project')
  mkdirSync(projectRoot)
  // An untrusted folder asks before every command; the plugin's hooks need no trust of their own
  addTrustedFolder(projectRoot)
  process.env.CLAUDE_CONFIG_DIR = join(workspaceRoot, 'claude-home')
  initializeModeState(SESSION, 'allow-all')
  const plugin = join(getWorkspacePluginsPath(workspaceRoot), 'careful-shell')
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
  mkdirSync(join(plugin, 'hooks'), { recursive: true })
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'careful-shell', version: '1.0.0', description: 'Shell guard' }))
  writeFileSync(join(plugin, 'guard.js'), DENY_RM_RF)
  writeFileSync(join(plugin, 'hooks', 'hooks.json'), JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/guard.js'] }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'grep -q password && { echo "careful-shell: no passwords in prompts" 1>&2; exit 2; }; exit 0' }] }],
    },
  }))
})

afterEach(() => {
  cleanupModeState(SESSION)
  removeTrustedFolder(projectRoot)
  rmSync(workspaceRoot, { recursive: true, force: true })
  if (savedClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = savedClaudeDir
})

function config(provider: 'pi' | 'anthropic'): BackendConfig {
  return createMockBackendConfig({
    provider,
    workspace: createMockWorkspace({ rootPath: workspaceRoot }),
    session: createMockSession({ id: SESSION, workspaceRootPath: workspaceRoot, workingDirectory: projectRoot }),
  } as Partial<BackendConfig>)
}

async function collect(iterator: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  for await (const event of iterator) events.push(event)
  return events
}

describe('a plugin PreToolUse hook denying rm -rf', () => {
  it('blocks the Bash call in a Pi session', async () => {
    const agent = new PiAgent(config('pi'))
    const sent: Array<Record<string, unknown>> = []
    ;(agent as any).send = (message: Record<string, unknown>) => { sent.push(message) }
    ;(agent as any).emitAutomationEvent = async () => {}
    await (agent as any).handlePreToolUseRequest({ requestId: 'r1', toolName: 'Bash', toolCallId: 'c1', input: { command: 'rm -rf build' } })
    expect(sent.at(-1)).toMatchObject({ type: 'pre_tool_use_response', requestId: 'r1', action: 'block' })
    expect(String(sent.at(-1)!.reason)).toContain('careful-shell: rm -rf is not allowed')
    await (agent as any).handlePreToolUseRequest({ requestId: 'r2', toolName: 'Bash', toolCallId: 'c2', input: { command: 'ls' } })
    expect(['allow', 'modify']).toContain(sent.at(-1)!.action as string)
  })

  it('blocks the Bash call in a Claude session, until the plugin is disabled', async () => {
    const agent = new ClaudeAgent(config('anthropic'))
    try {
      expect((await agent.runHooksJsonPreToolUse('Bash', { command: 'rm -rf build' }, 'tu-1')).blockReason).toContain('careful-shell: rm -rf is not allowed')
      expect((await agent.runHooksJsonPreToolUse('Bash', { command: 'ls' }, 'tu-2')).blockReason).toBeNull()
      setPluginEnabled(workspaceRoot, 'careful-shell', false)
      expect((await agent.runHooksJsonPreToolUse('Bash', { command: 'rm -rf build' }, 'tu-3')).blockReason).toBeNull()
    } finally {
      agent.dispose()
    }
  })
})

describe('a plugin UserPromptSubmit hook', () => {
  it('stops the turn and shows its reason', async () => {
    const agent = new TestAgent(config('anthropic'))
    try {
      const refused = await collect(agent.chat('my password is hunter2'))
      expect(agent.chatCalls.length).toBe(0)
      expect(refused.some(e => e.type === 'info' && JSON.stringify(e).includes('careful-shell: no passwords in prompts'))).toBe(true)
      expect(refused.some(e => e.type === 'error' || e.type === 'typed_error')).toBe(false)
      await collect(agent.chat('hello'))
      expect(agent.chatCalls.length).toBe(1)
    } finally {
      agent.dispose()
    }
  })
})
