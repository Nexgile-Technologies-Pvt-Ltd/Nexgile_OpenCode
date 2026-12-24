import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentEvent } from '@nexgile/core/types'
import type { SessionEvent } from '@nexgile/shared/protocol'
import { getWorkspaceSourcesPath } from '@nexgile/shared/workspaces'
import { SessionManager, createManagedSession } from './SessionManager.ts'

type ManagedSession = ReturnType<typeof createManagedSession>
type EventHarness = {
  processEvent(managed: ManagedSession, event: AgentEvent): Promise<void>
  sendEvent(event: SessionEvent, workspaceId?: string): void
  noteSuggestionUse(): void
  browserPaneFnsOverride?: unknown
  getBrowserPaneManagerForSession(): null
  monotonic(): number
  sessionActivityListeners: Map<string, Set<() => void>>
}

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'source-tool-name-'))
  const folder = join(getWorkspaceSourcesPath(root), 'memory')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'config.json'), JSON.stringify({
    id: 'memory', name: 'Team memory', slug: 'memory', enabled: true, provider: 'memory', type: 'mcp',
    mcp: { transport: 'stdio', command: 'true', authType: 'none' }, createdAt: 1, updatedAt: 1,
  }))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

async function started(input: Record<string, unknown>) {
  const manager = Object.create(SessionManager.prototype) as EventHarness
  const events: SessionEvent[] = []
  manager.sendEvent = event => { events.push(event) }
  manager.noteSuggestionUse = () => {}
  manager.getBrowserPaneManagerForSession = () => null
  manager.monotonic = () => 1
  manager.sessionActivityListeners = new Map()
  const managed = createManagedSession({ id: 'source-tool-name' }, {
    id: 'workspace', slug: 'workspace', name: 'Test', rootPath: root, createdAt: 1,
  })
  await manager.processEvent(managed, { type: 'tool_start', toolName: 'mcp__memory__read_graph', toolUseId: 'tu-1', input })
  return { message: managed.messages[0]!, event: events[0]! }
}

describe('the source of a tool in the chat', () => {
  it('is named for a tool that takes no input, as for one that does', async () => {
    for (const input of [{}, { query: 'orca' }]) {
      const { message, event } = await started(input)
      expect(message.toolDisplayMeta).toMatchObject({ displayName: 'Team memory', category: 'source' })
      expect(event).toMatchObject({ type: 'tool_start', toolDisplayMeta: { displayName: 'Team memory' } })
    }
  })
})
