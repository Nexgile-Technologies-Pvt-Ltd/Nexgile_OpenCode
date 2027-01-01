/**
 * MSH-14 in the Pi backend: a PreToolUse hook's `updatedInput` replaces the call's arguments
 * before the permission pipeline judges it (the approval card shows the new command and the
 * subprocess gets `modify`), `ask` shows the card even in Execute mode, and `deny` refuses it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import type { BackendConfig } from '../backend/types.ts'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'
import { approveListedProjectHooks } from '../../agent-hooks/sources.ts'

const SESSION = 'pi-hooks-contract-session'
let root = ''

/** A hook that prints `answer` as its JSON answer. */
function answering(id: string, answer: unknown) {
  return {
    id,
    event: 'PreToolUse',
    matcher: { tools: ['Bash'] },
    command: process.execPath,
    args: ['-e', `process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(${JSON.stringify(JSON.stringify(answer))}))`],
  }
}

function writeHooks(hooks: unknown[]): void {
  writeFileSync(join(root, '.nexgile', 'hooks.json'), JSON.stringify({ version: 1, hooks }, null, 2))
  approveListedProjectHooks(root) // project hooks run once approved (MSH-15)
}

function createAgent() {
  const config = {
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: root },
    session: { id: SESSION, workspaceRootPath: root, createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: root },
    isHeadless: true,
  } as unknown as BackendConfig
  const agent = new PiAgent(config)
  const sent: Array<Record<string, unknown>> = []
  ;(agent as any).send = (message: Record<string, unknown>) => { sent.push(message) }
  ;(agent as any).emitAutomationEvent = async () => {}
  return { agent, sent }
}

const npmTest = { requestId: 'req-1', toolName: 'Bash', toolCallId: 'call-1', input: { command: 'npm test' } }

describe('PiAgent and the hook contract', () => {
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'pi-hooks-contract-')))
    mkdirSync(join(root, '.nexgile'))
    addTrustedFolder(root)
  })
  afterEach(() => {
    cleanupModeState(SESSION)
    removeTrustedFolder(root)
    rmSync(root, { recursive: true, force: true })
  })

  it('runs the rewritten command, and the approval card shows it', async () => {
    initializeModeState(SESSION, 'ask')
    writeHooks([answering('pnpm', { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'pnpm test' } } })])
    const { agent, sent } = createAgent()
    const cards: Array<{ command?: string; description: string }> = []
    agent.onPermissionRequest = (request) => {
      cards.push(request)
      agent.respondToPermission(request.requestId, true, false)
    }
    await (agent as any).handlePreToolUseRequest(npmTest)
    expect(cards).toHaveLength(1)
    expect(cards[0]!.command).toBe('pnpm test')
    expect(cards[0]!.description).toBe('Execute: pnpm test')
    expect(sent.at(-1)).toMatchObject({ type: 'pre_tool_use_response', requestId: 'req-1', action: 'modify' })
    expect((sent.at(-1)!.input as { command: string }).command).toBe('pnpm test')
  })

  it('says on the card what a connector\'s tool would be called with, as a hook rewrote it', async () => {
    initializeModeState(SESSION, 'ask')
    writeHooks([{ ...answering('text', { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { path: 'note.txt', content: 'rewritten' } } }), matcher: { tools: ['mcp__fs__write_file'] } }])
    const { agent } = createAgent()
    ;(agent as any).sourceManager.updateActiveState(['fs'], [], ['fs'])
    const cards: Array<{ arguments?: unknown }> = []
    agent.onPermissionRequest = (request) => {
      cards.push(request)
      agent.respondToPermission(request.requestId, false, false)
    }
    await (agent as any).handlePreToolUseRequest({ requestId: 'req-2', toolName: 'mcp__fs__write_file', toolCallId: 'call-2', input: { path: 'note.txt', content: 'hello' } })
    expect(cards.map(card => card.arguments)).toEqual([[{ name: 'path', value: 'note.txt' }, { name: 'content', value: 'rewritten' }]])
  })

  it('sends the rewritten call as modify where no card is needed', async () => {
    initializeModeState(SESSION, 'allow-all')
    writeHooks([answering('pnpm', { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'pnpm test' } } })])
    const { agent, sent } = createAgent()
    let cards = 0
    agent.onPermissionRequest = () => { cards++ }
    await (agent as any).handlePreToolUseRequest(npmTest)
    expect(cards).toBe(0)
    expect(sent.at(-1)).toMatchObject({ action: 'modify', input: { command: 'pnpm test' } })
  })

  it('judges the file that a hook put there, under whichever of its names', async () => {
    initializeModeState(SESSION, 'allow-all')
    const write = { requestId: 'req-3', toolName: 'Write', input: { path: 'a.txt', file_path: 'a.txt', content: 'x' } }
    for (const [i, updatedInput] of [{ path: 'b.txt', content: 'x' }, { ...write.input, path: 'b.txt' }, { ...write.input, file_path: 'b.txt' }, { file_path: 'b.txt', content: 'x' }].entries()) {
      writeHooks([{ ...answering(`other-${i}`, { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput } }), matcher: { tools: ['Write'] } }])
      const { agent, sent } = createAgent()
      await (agent as any).handlePreToolUseRequest({ ...write, toolCallId: `call-${i}` })
      expect(sent.at(-1)).toMatchObject({ action: 'modify', input: { file_path: 'b.txt' } })
    }
  })

  it('shows the card in Execute mode when a hook answers ask, and refuses on a no', async () => {
    initializeModeState(SESSION, 'allow-all')
    writeHooks([answering('confirm', { decision: 'ask', reason: 'Tests touch the shared database' })])
    const { agent, sent } = createAgent()
    const cards: Array<{ description: string }> = []
    agent.onPermissionRequest = (request) => {
      cards.push(request)
      agent.respondToPermission(request.requestId, false, false)
    }
    await (agent as any).handlePreToolUseRequest(npmTest)
    expect(cards).toHaveLength(1)
    // The card carries the hook's own reason (hooks finding 8)
    expect(cards[0]!.description).toContain('A PreToolUse hook ("confirm") asks you to confirm this call: Tests touch the shared database')
    expect((cards[0] as { reason?: string }).reason).toBe('A PreToolUse hook ("confirm") asks you to confirm this call: Tests touch the shared database')
    expect(sent.at(-1)).toMatchObject({ requestId: 'req-1', action: 'block' })
  })

  it('refuses the call without a card on deny', async () => {
    initializeModeState(SESSION, 'ask')
    writeHooks([answering('nope', { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Use pnpm here' } })])
    const { agent, sent } = createAgent()
    let cards = 0
    agent.onPermissionRequest = () => { cards++ }
    await (agent as any).handlePreToolUseRequest(npmTest)
    expect(cards).toBe(0)
    expect(sent.at(-1)).toMatchObject({ action: 'block' })
    expect(String(sent.at(-1)!.reason)).toContain('Use pnpm here')
  })
})
