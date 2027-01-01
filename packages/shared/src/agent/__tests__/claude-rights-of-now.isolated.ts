/**
 * LST-3, the Claude engine's side of pi-agent-rights-of-now.test.ts: a merge for somebody is decided by what holds at that moment, and once more after
 * somebody pressed Allow. The engine's program is not started: the test calls the hook that it would call before the tool.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PersonAct } from '../core/person-rights.ts'

type Hook = (input: unknown, id: string, options: { signal: AbortSignal }) => Promise<{ continue?: boolean; decision?: string; reason?: string; hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }>
let hooks: Hook[] = []
const sdk = await import('@anthropic-ai/claude-agent-sdk')
mock.module('@anthropic-ai/claude-agent-sdk', () => ({
  ...sdk,
  query: ({ options }: { options: { hooks?: { PreToolUse?: Array<{ hooks: Hook[] }> } } }) => {
    hooks = options.hooks?.PreToolUse?.flatMap((one) => one.hooks) ?? []
    return Object.assign((async function* () {})(), { interrupt: async () => {}, close() {}, setModel: async () => {} })
  },
}))
const { ClaudeAgent } = await import('../claude-agent.ts')
const { setPersonRights } = await import('../core/person-rights.ts')
const { setRulesOfSessions } = await import('../../rule-sets/in-force.ts')
const { addTrustedFolder } = await import('../../config/trusted-folders.ts')
const { ensureConfigDir } = await import('../../config/storage/config-file.ts')
const { cleanupModeState, initializeModeState } = await import('../mode-manager.ts')

const SESSION = 'claude-rights-session'
const MERGE = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'tool-1', tool_input: { command: 'gh pr merge 12 --squash' } }
const root = mkdtempSync(join(tmpdir(), 'claude-rights-'))
let heldNow: PersonAct[]

beforeAll(() => ensureConfigDir())
afterAll(() => rmSync(root, { recursive: true, force: true }))
beforeEach(() => {
  addTrustedFolder(root)
  let known: PersonAct[] = []
  heldNow = []
  setPersonRights({
    behind: () => ['mia'],
    refusal: (_, act) => (known.includes(act) ? `no ${act}` : undefined),
    known: () => true,
    askNow: async () => {
      await Bun.sleep(1)
      known = heldNow
    },
  })
})
afterEach(() => {
  setPersonRights(null)
  setRulesOfSessions(null)
  cleanupModeState(SESSION)
})

/** What the engine is told before the call; `card` runs while the card stands, which is then allowed. */
async function told(mode: 'ask' | 'allow-all', card?: () => void): Promise<string> {
  initializeModeState(SESSION, mode)
  const agent = new ClaudeAgent({
    provider: 'anthropic',
    workspace: { id: 'ws-test', name: 'Test', rootPath: root },
    session: { id: SESSION, workspaceRootPath: root, createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: root },
    isHeadless: true,
  } as never)
  try {
    for await (const _ of agent.chat('Merge it')) { /* the engine says nothing */ }
    agent.onPermissionRequest = ({ requestId }) => {
      card?.()
      queueMicrotask(() => agent.respondToPermission(requestId, true, false))
    }
    for (const hook of hooks) {
      const answer = await hook(MERGE, MERGE.tool_use_id, { signal: new AbortController().signal })
      const reason = answer.reason ?? answer.hookSpecificOutput?.permissionDecisionReason
      if (answer.decision === 'block' || answer.hookSpecificOutput?.permissionDecision === 'deny') return `refused: ${reason}`
    }
    return hooks.length > 0 ? 'runs' : 'nobody was asked'
  } finally {
    agent.destroy()
  }
}

describe('ClaudeAgent: a merge for somebody', () => {
  it('is refused when the right was taken away a second ago, and runs while it is there', async () => {
    expect(await told('allow-all')).toBe('runs')
    heldNow = ['merge']
    expect(await told('allow-all')).toBe('refused: [ERROR] no merge')
  })

  it('does not run when the right, or a set of rules, changed while the card waited', async () => {
    expect(await told('ask', () => {})).toBe('runs')
    expect(await told('ask', () => { heldNow = ['merge'] })).toBe('refused: [ERROR] no merge')
    heldNow = []
    expect(await told('ask', () => setRulesOfSessions(() => ({ rules: { mergeWhenReady: false }, saidBy: { mergeWhenReady: ['Strict'] } })))).toContain('do not let an agent merge')
  })
})
