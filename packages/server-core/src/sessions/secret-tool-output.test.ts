import { expect, it } from 'bun:test'
import type { AgentEvent } from '@nexgile/core/types'
import type { SessionEvent } from '@nexgile/shared/protocol'
import { SECRET_ENV_NAMES_ENV } from '@nexgile/shared/agent/secret-output'
import { SessionManager, createManagedSession } from './SessionManager.ts'

type ManagedSession = ReturnType<typeof createManagedSession>
type EventHarness = {
  processEvent(managed: ManagedSession, event: AgentEvent): Promise<void>
  sendEvent(event: SessionEvent, workspaceId?: string): void
  persistSession(managed: ManagedSession): void
  decisionFeatureActive(): boolean
  monotonic(): number
  sessionActivityListeners: Map<string, Set<() => void>>
}

/** What the chat stores and sends to its viewers for one tool result, without agents, disk writes or a config. */
async function stored(toolName: string, result: string, isError = false, toolInput: Record<string, unknown> = { command: 'env' }): Promise<{ message: string; events: string }> {
  const manager = Object.create(SessionManager.prototype) as EventHarness
  const events: SessionEvent[] = []
  manager.sendEvent = event => { events.push(event) }
  manager.persistSession = () => {}
  manager.decisionFeatureActive = () => false
  manager.monotonic = () => Date.now()
  manager.sessionActivityListeners = new Map()
  const managed = createManagedSession({ id: 'secret-output' }, {
    id: 'workspace', slug: 'workspace', name: 'Test', rootPath: '/unused-secret-output', createdAt: Date.now(),
  })
  managed.envOverrides = { DB_PASSWORD: 'northwind-demo-2', [SECRET_ENV_NAMES_ENV]: 'DB_PASSWORD' }
  managed.messages.push({ id: 'tool-msg', role: 'tool', content: '', timestamp: 1, toolName, toolUseId: 'tu-1', toolInput, toolStatus: 'executing' })
  await manager.processEvent(managed, { type: 'tool_result', toolUseId: 'tu-1', toolName, result, isError })
  return { message: JSON.stringify(managed.messages), events: JSON.stringify(events) }
}

it("keeps a project secret's value out of the stored chat and what its viewers get, also when the command failed", async () => {
  for (const isError of [false, true]) {
    const { message, events } = await stored('Bash', 'DB_PASSWORD=northwind-demo-2', isError)
    for (const text of [message, events]) {
      expect(text).toContain('DB_PASSWORD=[secret DB_PASSWORD]')
      expect(text).not.toContain('northwind-demo-2')
    }
  }
})

it('shows the text of a file as it is', async () => {
  expect((await stored('Read', 'pw=northwind-demo-2')).message).toContain('pw=northwind-demo-2')
})

it('shows none in the text of a file that the engine wrote of a command in the cloud', async () => {
  const before = process.env.NEXGILE_SANDBOX_REQUIRED
  process.env.NEXGILE_SANDBOX_REQUIRED = '1'
  try {
    const { message, events } = await stored('Read', 'pw=northwind-demo-2', false, { file_path: '~/.claude/projects/x/tool-results/1.txt' })
    for (const text of [message, events]) expect(text).not.toContain('northwind-demo-2')
    expect((await stored('Read', 'pw=northwind-demo-2', false, { file_path: '/data/workspace/a.txt' })).message).toContain('pw=northwind-demo-2')
  } finally {
    if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
    else process.env.NEXGILE_SANDBOX_REQUIRED = before
  }
})
