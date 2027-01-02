import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AutomationSystem } from '@nexgile/shared/automations'
import { loadPreferences, savePreferences } from '@nexgile/shared/config/preferences'
import { SANDBOX_REQUIRED_ENV } from '@nexgile/shared/sandbox/settings'
import { authorOf } from '../handlers/message-author'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { alsoFrom, setWorksFor, turnPersonOf } from './session-manager/turn-persons'
import { clockZoneOf } from './session-manager/whose-clock'

/** RUN-08: a workspace has one clock, and the people in it have theirs. */
describe('by whose clock a session works', () => {
  let root: string
  let sm: SessionManager
  let system: AutomationSystem
  const sits = (sub: string, timeZone: string) => authorOf({ sub, orgId: 'org', workspaceId: 'ws', role: 'editor', name: sub, kind: 'person', tokenId: 't', timeZone })
  const session = (id: string) => createManagedSession({ id, name: id }, { id: 'ws', name: 'W', rootPath: root, createdAt: 0 } as never, { messagesLoaded: true })

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'whose-clock-'))
    writeFileSync(join(root, 'automations.json'), JSON.stringify({ version: 2, automations: { SchedulerTick: [
      { id: 'morning', cron: '0 8 * * *', timezone: 'Pacific/Auckland', actions: [{ type: 'prompt', prompt: 'What happened yesterday?' }] },
      { id: 'plain', cron: '0 8 * * *', actions: [{ type: 'prompt', prompt: 'x' }] },
    ] } }))
    sm = new SessionManager()
    system = new AutomationSystem({ workspaceRootPath: root, workspaceId: 'ws' })
    sm.automationSystems.set(root, system)
    sits('whose-aroha', 'Pacific/Auckland')
    sits('whose-ben', 'Europe/London')
  })
  afterEach(async () => {
    await system.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('by that of the person it works for, and by none when two of them sit in two zones', () => {
    const chat = session('chat')
    expect(clockZoneOf.call(sm, chat)).toBeUndefined()
    setWorksFor(chat, 'whose-aroha')
    expect(clockZoneOf.call(sm, chat)).toBe('Pacific/Auckland')
    chat.turnPersons = new Set(['whose-aroha', 'whose-ben'])
    expect(clockZoneOf.call(sm, chat)).toBeUndefined()
    chat.turnPersons = new Set(['whose-ben'])
    expect(clockZoneOf.call(sm, chat)).toBe('Europe/London')
  })

  it("the run of a task by the task's, until somebody writes in it", () => {
    const thread = session('thread')
    alsoFrom(thread, ['task:morning'], 'thread')
    expect(clockZoneOf.call(sm, thread)).toBe('Pacific/Auckland')
    thread.turnPersons = new Set(['whose-ben'])
    expect(clockZoneOf.call(sm, thread)).toBe('Europe/London')

    const chat = session('run')
    chat.triggeredBy = { automationId: 'morning', timestamp: 1 }
    expect(clockZoneOf.call(sm, chat)).toBe('Pacific/Auckland')
    chat.triggeredBy = { automationId: 'plain', timestamp: 1 }
    expect(clockZoneOf.call(sm, chat)).toBeUndefined()
  })

  it("a project's coordinator by that of whoever wrote to it, without working in their name", () => {
    const coordinator = session('coordinator')
    setWorksFor(coordinator, undefined, { kind: 'thread', goesOnBy: 'sender', from: ['person:whose-aroha'] })
    expect(clockZoneOf.call(sm, coordinator)).toBe('Pacific/Auckland')
    expect(turnPersonOf(coordinator)).toEqual({ kind: 'nobody' })
    setWorksFor(coordinator, undefined, { kind: 'thread', goesOnBy: 'sender', from: ['person:whose-ben'] })
    expect(clockZoneOf.call(sm, coordinator)).toBe('Europe/London')
    setWorksFor(coordinator, undefined, { kind: 'thread', goesOnBy: 'sender', from: ['person:whose-aroha', 'person:whose-ben'] })
    expect(clockZoneOf.call(sm, coordinator)).toBeUndefined()
    // A thread of a task tells it something: it goes on by the clock of the task
    setWorksFor(coordinator, undefined, { kind: 'thread', goesOnBy: 'sender', from: ['person:whose-ben', 'task:morning'] })
    expect(clockZoneOf.call(sm, coordinator)).toBe('Pacific/Auckland')
  })

  it("in a cloud workspace by the zone of its preferences, where it would otherwise be the server's", () => {
    const before = loadPreferences()
    savePreferences({ ...before, timezone: 'Asia/Calcutta' })
    try {
      const chat = session('chat')
      const run = session('run')
      run.triggeredBy = { automationId: 'morning', timestamp: 1 }
      // Somebody's own computer has the clock of that person
      expect(clockZoneOf.call(sm, chat)).toBeUndefined()
      process.env[SANDBOX_REQUIRED_ENV] = '1'
      expect(clockZoneOf.call(sm, chat)).toBe('Asia/Kolkata')
      expect(clockZoneOf.call(sm, run)).toBe('Pacific/Auckland')
      chat.turnPersons = new Set(['whose-ben'])
      expect(clockZoneOf.call(sm, chat)).toBe('Europe/London')
      chat.turnPersons = new Set(['whose-aroha', 'whose-ben'])
      expect(clockZoneOf.call(sm, chat)).toBe('Asia/Kolkata')
      // Words that name no zone say nothing
      savePreferences({ ...before, timezone: 'where the sun rises' })
      expect(clockZoneOf.call(sm, chat)).toBeUndefined()
    } finally {
      delete process.env[SANDBOX_REQUIRED_ENV]
      savePreferences(before)
    }
  })
})
