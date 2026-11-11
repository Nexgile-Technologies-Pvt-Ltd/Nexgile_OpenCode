import { describe, expect, it } from 'bun:test'
import { browserTextOnlyNotice, noteBrowserTextOnly } from './browser-text-only'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

function fakeManager() {
  const events: any[] = []
  let persisted = 0
  let clock = 1000
  const manager = {
    monotonic: () => ++clock,
    persistSession: () => { persisted++ },
    sendEvent: (event: any) => { events.push(event) },
  } as unknown as SessionManager
  return { manager, events, persisted: () => persisted }
}

function fakeSession(extra: Partial<ManagedSession> = {}): ManagedSession {
  return { id: 's1', messages: [], workspace: { id: 'w1' }, ...extra } as unknown as ManagedSession
}

describe('screens checked as text only (BRW-15)', () => {
  it('says so once, with the model, and keeps the mark on the session', () => {
    const { manager, events, persisted } = fakeManager()
    const managed = fakeSession()
    expect(noteBrowserTextOnly.call(manager, managed, 'deepseek-v4-pro')).toBe(true)
    expect(noteBrowserTextOnly.call(manager, managed, 'deepseek-v4-pro')).toBe(false)
    expect(noteBrowserTextOnly.call(manager, managed, 'other-model')).toBe(false)
    expect(managed.browserTextOnly).toEqual({ model: 'deepseek-v4-pro' })
    expect(managed.messages).toHaveLength(1)
    expect(managed.messages[0]).toMatchObject({ role: 'info', infoLevel: 'info', content: browserTextOnlyNotice('deepseek-v4-pro') })
    expect(events).toEqual([{ type: 'info', sessionId: 's1', message: browserTextOnlyNotice('deepseek-v4-pro'), level: 'info', timestamp: managed.messages[0]!.timestamp }])
    expect(persisted()).toBe(1)
  })

  it('says nothing more in a session that already said it (reopened)', () => {
    const { manager, events } = fakeManager()
    const managed = fakeSession({ browserTextOnly: { model: 'deepseek-v4-pro' } })
    expect(noteBrowserTextOnly.call(manager, managed, 'deepseek-v4-pro')).toBe(false)
    expect(events).toEqual([])
    expect(managed.messages).toEqual([])
  })

  it('reads as the Coding Agent notice', () => {
    expect(browserTextOnlyNotice('m')).toBe('Screens are checked as text only: m cannot see pictures. Choose a profile with a model that sees images to have screens looked at.')
  })
})
