// Run separately: bun test ./packages/server-core/src/sessions/session-manager/browser-overlay.isolated.ts
import { afterAll, expect, it, mock } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'

const root = mkdtempSync(join(tmpdir(), 'nexgile-browser-overlay-'))
const keys = ['HOME', 'USERPROFILE', 'NEXGILE_CONFIG_DIR'] as const
const saved = keys.map(key => process.env[key])
for (const key of keys) process.env[key] = root
afterAll(() => {
  keys.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key]
    else process.env[key] = saved[index]
  })
  rmSync(root, { recursive: true, force: true })
})
mock.module('../../telemetry', () => ({
  agentTelemetry: () => ({ observe() {} }),
  telemetryContext: () => ({}),
}))
const { processEvent } = await import('./process-event')

it('keeps Chrome actions out of the built-in pane and resumes overlays after switching back', async () => {
  const create = mock(() => 'browser-test')
  const activate = mock(() => {})
  const events: unknown[] = []
  let external = true
  const manager = {
    notifySessionActivity() {},
    noteSuggestionUse() {},
    monotonic: () => Date.now(),
    browserPaneFnsOverride: () => external ? {} : null,
    getBrowserPaneManagerForSession: () => ({ getOrCreateForSession: create, setAgentControl: activate }),
    sendEvent: (event: unknown) => events.push(event),
  } as unknown as SessionManager
  const session = {
    id: 'test-session', workspace: { id: 'test-workspace', rootPath: root },
    messages: [], workingDirectory: root,
  } as unknown as ManagedSession
  for (const choice of [true, false, true]) {
    external = choice
    await processEvent.call(manager, session, {
      type: 'tool_start', toolName: 'mcp__session__browser_tool',
      toolUseId: `call-${events.length}`, input: { command: ['navigate', 'https://example.com'] },
    })
  }
  expect(create).toHaveBeenCalledTimes(1)
  expect(activate).toHaveBeenCalledTimes(1)
  expect(create).toHaveBeenCalledWith('test-session', { workspaceId: 'test-workspace', browserSession: 'main' })
  expect(events).toHaveLength(3)
  expect(session.messages).toHaveLength(3)
})
