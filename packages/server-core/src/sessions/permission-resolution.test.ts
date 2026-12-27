import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removePermissionRule } from '@nexgile/shared/agent'
import type { PermissionRule } from '@nexgile/shared/agent/modes'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// An answered permission prompt is announced to every client (`permission_answered`), so other
// windows, the WebUI and chat bindings drop it; answering it again reports false instead of a
// misleading success (craft-agents-oss#1130).
describe('respondToPermission', () => {
  let sm: SessionManager
  let events: Array<{ type: string; [key: string]: unknown }>
  let agentResponses: ReturnType<typeof mock>

  beforeEach(() => {
    sm = new SessionManager()
    events = []
    sm.setEventSink((_channel, _target, event) => events.push(event as never))
    agentResponses = mock(() => {})
    for (const id of ['s1', 's2']) {
      const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: '/nonexistent', createdAt: 1 }
      const managed = createManagedSession({ id, name: id }, workspace as never, { messagesLoaded: true })
      managed.agent = { respondToPermission: agentResponses } as never
      ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    }
  })

  function pending(requestId: string, meta: { sessionId: string; type?: string; commandHash?: string }) {
    ;(sm as any).pendingPermissionRequests.set(requestId, meta)
  }

  const resolved = () => events.filter(e => e.type === 'permission_answered')

  it('delivers a pending answer and tells every client it was answered', () => {
    pending('req-1', { sessionId: 's1' })

    expect(sm.respondToPermission('s1', 'req-1', true, false)).toBe(true)

    expect(agentResponses.mock.calls).toEqual([['req-1', true, false]])
    expect(resolved()).toEqual([{ type: 'permission_answered', sessionId: 's1', requestId: 'req-1' }])
  })

  it('remembers the message in whose turn the person refused, not one they allowed', () => {
    const managed = (sm as unknown as { sessions: Map<string, { messages: unknown[]; refusedAfterMessageId?: string }> }).sessions.get('s1')!
    managed.messages.push({ id: 'm1', role: 'user', content: 'rm it', timestamp: 1 }, { id: 'm2', role: 'tool', content: '', timestamp: 2 })
    pending('req-1', { sessionId: 's1' })
    pending('req-2', { sessionId: 's1' })
    sm.respondToPermission('s1', 'req-1', true, false)
    expect(managed.refusedAfterMessageId).toBeUndefined()
    sm.respondToPermission('s1', 'req-2', false, false)
    expect(managed.refusedAfterMessageId).toBe('m1')
  })

  it('reports false for a prompt that was already answered, without answering it again', () => {
    pending('req-1', { sessionId: 's1' })
    sm.respondToPermission('s1', 'req-1', true, false)

    expect(sm.respondToPermission('s1', 'req-1', false, false)).toBe(false)

    expect(agentResponses).toHaveBeenCalledTimes(1)
    expect(resolved()).toHaveLength(1)
  })

  it('reports false for an unknown request, or one pending in another session', () => {
    pending('req-2', { sessionId: 's2' })

    expect(sm.respondToPermission('s1', 'nope', true, false)).toBe(false)
    expect(sm.respondToPermission('s1', 'req-2', true, false)).toBe(false)

    expect(agentResponses).not.toHaveBeenCalled()
    expect(resolved()).toHaveLength(0)
    // Still answerable in its own session.
    expect(sm.respondToPermission('s2', 'req-2', true, false)).toBe(true)
  })

  it('fails an admin approval the broker rejects closed, and announces it as denied', () => {
    // No broker request exists for it, so the broker refuses the approval.
    pending('req-admin', { sessionId: 's1', type: 'admin_approval', commandHash: 'hash' })

    expect(sm.respondToPermission('s1', 'req-admin', true, false)).toBe(false)

    expect(agentResponses.mock.calls).toEqual([['req-admin', false, false]])
    expect(resolved()).toEqual([{ type: 'permission_answered', sessionId: 's1', requestId: 'req-admin' }])
  })
})

// Settings → Permissions lists the tools of the workspace's connectors, each with its rule, and the workspace's own
// rules. A server that a skill brings is no connector of the workspace: its rule was saved beside the connectors, in a
// folder that no page reads, so nobody could see it or take it back.
describe('"Yes, and don\'t ask again" for the tool of a server', () => {
  let sm: SessionManager
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'allow-rule-'))
    sm = new SessionManager()
    sm.setEventSink(() => {})
    const managed = createManagedSession({ id: 's1', name: 's1' }, { id: 'ws-test', name: 'Test Workspace', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.agent = { respondToPermission: () => {} } as never
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set('s1', managed)
    mkdirSync(join(root, 'sources', 'linear'), { recursive: true })
    writeFileSync(join(root, 'sources', 'linear', 'config.json'), JSON.stringify({ id: 'l1', name: 'Linear', slug: 'linear', type: 'mcp', enabled: true }))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const allow = (rule: PermissionRule) => {
    ;(sm as any).pendingPermissionRequests.set('req-1', { sessionId: 's1', allowRule: rule })
    expect(sm.respondToPermission('s1', 'req-1', true, true)).toBe(true)
  }
  const rulesIn = (...path: string[]) => {
    const file = join(root, ...path, 'permissions.json')
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf-8')) as { rules?: PermissionRule[] }).rules ?? [] : []
  }

  it('goes to the connector, whose tools the page lists', () => {
    allow({ capability: 'mcp', source: 'linear', match: 'create_issue', effect: 'allow' })
    expect(rulesIn('sources', 'linear')).toEqual([{ capability: 'mcp', match: 'create_issue', effect: 'allow' }])
    expect(rulesIn()).toEqual([])
  })

  it('goes to the workspace\'s own rules for a server that a skill brings, where it can be removed', () => {
    const rule: PermissionRule = { capability: 'mcp', source: 'skill-fees-prices', match: 'fee_of', effect: 'allow' }
    allow(rule)
    expect(rulesIn()).toEqual([rule])
    expect(existsSync(join(root, 'sources', 'skill-fees-prices'))).toBe(false)
    expect(removePermissionRule(root, rule)).toEqual([])
  })
})
