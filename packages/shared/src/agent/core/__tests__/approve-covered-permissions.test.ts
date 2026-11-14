import { describe, expect, it } from 'bun:test'
import { approveCoveredPermissions, PermissionManager } from '../permission-manager.ts'
import type { PermissionRemember } from '../permission-remember.ts'

type Pending = { resolve: (allowed: boolean) => void; remember?: PermissionRemember; answer?: boolean }

function pending(remember?: PermissionRemember): Pending {
  const entry: Pending = { resolve: allowed => { entry.answer = allowed }, ...(remember ? { remember } : {}) }
  return entry
}

// Three edits at once ask three times; "Always Allow" on one used to leave the others waiting
describe('approveCoveredPermissions', () => {
  it('approves the waiting prompts an Always Allow now covers, and leaves the rest', () => {
    const manager = new PermissionManager({ workspaceId: 'ws', sessionId: 's', workingDirectory: '/p' })
    manager.remember({ kind: 'command', key: 'npm test' })
    const waiting = new Map<string, Pending>([
      ['same', pending({ kind: 'command', key: 'npm test' })],
      ['other', pending({ kind: 'command', key: 'git push' })],
      ['always-asks', pending()],
    ])
    expect(approveCoveredPermissions(waiting, manager)).toEqual(['same'])
    expect([...waiting.keys()]).toEqual(['other', 'always-asks'])
    expect(waiting.get('other')!.answer).toBeUndefined()
  })

  it('needs every key and every domain a prompt would remember', () => {
    const manager = new PermissionManager({ workspaceId: 'ws', sessionId: 's', workingDirectory: '/p' })
    manager.remember({ kind: 'domains', domains: ['api.example.com'] })
    manager.remember({ kind: 'command', key: 'write:/p/src' })
    expect(manager.covers({ kind: 'domains', domains: ['api.example.com'] })).toBe(true)
    expect(manager.covers({ kind: 'domains', domains: ['api.example.com', 'other.example.com'] })).toBe(false)
    expect(manager.covers({ kind: 'command', key: 'write:/p/src', alsoKeys: ['write:/p/test'] })).toBe(false)
    expect(manager.covers({ kind: 'command', key: 'write:/p/src' })).toBe(true)
  })
})
