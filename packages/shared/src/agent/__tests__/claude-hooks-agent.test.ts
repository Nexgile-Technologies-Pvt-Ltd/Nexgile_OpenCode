/**
 * Claude Code hooks in both backends (MSH-16): a `.claude/settings.json`
 * PreToolUse hook with `"matcher": "Bash"` denying `rm` refuses the Bash call
 * in Pi and Claude sessions; the Claude CLI does not run settings-file hooks a
 * second time; a skill's hooks run only once the skill is used.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { claudeFlagSettings } from '../claude-agent/hooks-json-sdk.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import type { BackendConfig } from '../backend/types.ts'
import type { AgentEvent } from '@nexgile/core/types'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'
import { approveListedProjectHooks } from '../../agent-hooks/sources.ts'
import { ensureConfigDir } from '../../config/storage.ts'

// An agent reads config-defaults.json from the (temporary) config folder: set it up here, not
// rely on an earlier test file having done it
ensureConfigDir()
import { invalidateSkillsCache } from '../../skills/storage.ts'
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

const SESSION = 'claude-hooks-agent'
const savedClaudeDir = process.env.CLAUDE_CONFIG_DIR
let root = ''

/** Claude Code's answer for an `rm` command, from a script reading the stdin document. */
const DENY_RM = `let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const doc=JSON.parse(d);if(/^rm\\b/.test(String(doc.tool_input&&doc.tool_input.command)))console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'Use trash instead of rm'}}))})`

function denyRmHooks() {
  writeFileSync(join(root, 'guard.js'), DENY_RM)
  return { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: process.execPath, args: ['${CLAUDE_PROJECT_DIR}/guard.js'] }] }] }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'claude-hooks-agent-')))
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude-home')
  addTrustedFolder(root)
  initializeModeState(SESSION, 'allow-all')
})

afterEach(() => {
  cleanupModeState(SESSION)
  removeTrustedFolder(root)
  rmSync(root, { recursive: true, force: true })
  invalidateSkillsCache()
  if (savedClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = savedClaudeDir
})

function writeClaudeSettings(hooks: unknown): void {
  mkdirSync(join(root, '.claude'), { recursive: true })
  writeFileSync(join(root, '.claude', 'settings.json'), JSON.stringify({ hooks }, null, 2))
  approveListedProjectHooks(root)
}

function config(provider: 'pi' | 'anthropic'): BackendConfig {
  return createMockBackendConfig({
    provider,
    workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: SESSION, workspaceRootPath: root, workingDirectory: root }),
  } as Partial<BackendConfig>)
}

describe('a Claude Code PreToolUse hook denying rm', () => {
  it('blocks the call in either backend once the person picked its folder in an open chat, and no more once they left it', async () => {
    writeClaudeSettings(denyRmHooks())
    const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'claude-hooks-elsewhere-')))
    try {
      for (const agent of [new PiAgent(config('pi')), new ClaudeAgent(config('anthropic'))]) {
        const refusal = async () => (await agent.runHooksJsonPreToolUse('Bash', { command: 'rm -rf build' })).blockReason
        agent.updateWorkingDirectory(elsewhere)
        expect(await refusal()).toBeNull()
        agent.updateWorkingDirectory(root)
        expect(await refusal()).toContain('Use trash instead of rm')
        agent.updateWorkingDirectory(elsewhere)
        expect(await refusal()).toBeNull()
        agent.dispose()
      }
    } finally {
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  it('blocks the Bash call in a Pi session', async () => {
    writeClaudeSettings(denyRmHooks())
    const agent = new PiAgent(config('pi'))
    const sent: Array<Record<string, unknown>> = []
    ;(agent as any).send = (message: Record<string, unknown>) => { sent.push(message) }
    ;(agent as any).emitAutomationEvent = async () => {}
    await (agent as any).handlePreToolUseRequest({ requestId: 'r1', toolName: 'Bash', toolCallId: 'c1', input: { command: 'rm -rf build' } })
    expect(sent.at(-1)).toMatchObject({ type: 'pre_tool_use_response', requestId: 'r1', action: 'block' })
    expect(String(sent.at(-1)!.reason)).toContain('Use trash instead of rm')
    await (agent as any).handlePreToolUseRequest({ requestId: 'r2', toolName: 'Bash', toolCallId: 'c2', input: { command: 'ls' } })
    expect(['allow', 'modify']).toContain(sent.at(-1)!.action as string)
  })

  it('blocks the Bash call in a Claude session, and the CLI does not run settings-file hooks itself', async () => {
    writeClaudeSettings(denyRmHooks())
    const agent = new ClaudeAgent(config('anthropic'))
    try {
      const refused = await agent.runHooksJsonPreToolUse('Bash', { command: 'rm -rf build' }, 'tu-1')
      expect(refused.blockReason).toContain('Use trash instead of rm')
      expect((await agent.runHooksJsonPreToolUse('Bash', { command: 'ls' }, 'tu-2')).blockReason).toBeNull()
    } finally {
      agent.dispose()
    }
    expect(claudeFlagSettings()).toEqual({ disableAllHooks: true })
    expect(claudeFlagSettings(200_000)).toEqual({ autoCompactWindow: 200_000, disableAllHooks: true })
  })
})

describe('hooks in skills', () => {
  it('run only after the skill is loaded', async () => {
    writeFileSync(join(root, 'guard.js'), DENY_RM)
    const skillDir = join(root, '.agents', 'skills', 'careful-shell')
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(join(skillDir, 'SKILL.md'), [
      '---',
      'name: Careful shell',
      'description: Shell work without rm',
      'hooks:',
      '  PreToolUse:',
      '    - matcher: Bash',
      '      hooks:',
      '        - type: command',
      `          command: ${JSON.stringify(process.execPath)}`,
      `          args: [${JSON.stringify(join(root, 'guard.js'))}]`,
      '---',
      '',
      'Use trash, never rm.',
      '',
    ].join('\n'))
    approveListedProjectHooks(root)
    invalidateSkillsCache()

    const agent = new TestAgent(config('anthropic'))
    try {
      expect((await agent.runHooksJsonPreToolUse('Bash', { command: 'rm -rf build' }, 'tu-1')).blockReason).toBeNull()
      // The agent reads the skill's SKILL.md: the skill is loaded
      ;(agent as any).observeEventForSteering({ type: 'tool_start', toolName: 'Read', toolUseId: 'r', input: { file_path: join(skillDir, 'SKILL.md') } } as AgentEvent)
      expect((await agent.runHooksJsonPreToolUse('Bash', { command: 'rm -rf build' }, 'tu-2')).blockReason).toContain('Use trash instead of rm')
    } finally {
      agent.dispose()
    }
  })
})
