import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionManager } from './SessionManager.ts'

// Multi-root sessions (E2-10): setting a session's extra folders.
describe('setSessionAdditionalDirectories', () => {
  let base: string
  let app: string
  let api: string
  let web: string

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'session-folders-'))
    app = join(base, 'app')
    api = join(base, 'api')
    web = join(base, 'web')
    for (const dir of [app, join(app, 'packages'), api, web]) mkdirSync(dir, { recursive: true })
  })

  afterAll(() => {
    rmSync(base, { recursive: true, force: true })
  })

  function seed() {
    const sm = new SessionManager()
    const events: Array<Record<string, unknown>> = []
    const agentCalls: string[][] = []
    let persisted = 0
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const any = sm as any
    any.persistSession = () => { persisted++ }
    any.sendEvent = (event: Record<string, unknown>) => { events.push(event) }
    const managed = {
      id: 's1',
      workspace: { id: 'ws', rootPath: base },
      workingDirectory: app,
      messages: [],
      agent: {
        updateAdditionalDirectories: (dirs: string[]) => { agentCalls.push(dirs) },
        updateWorkingDirectory: () => {},
      },
    }
    any.sessions.set('s1', managed)
    return { sm, managed, events, agentCalls, persisted: () => persisted }
  }

  it('keeps existing folders once each, tells the agent and the windows, and saves', () => {
    const { sm, managed, events, agentCalls, persisted } = seed()
    const kept = sm.setSessionAdditionalDirectories('s1', [api, `${api}/`, join(app, 'packages'), web, app])
    expect(kept).toEqual([api, web])
    expect(managed).toMatchObject({ additionalDirectories: [api, web] })
    expect(agentCalls).toEqual([[api, web]])
    expect(events).toEqual([{ type: 'session_metadata_changed', sessionId: 's1', changes: { additionalDirectories: [api, web] } }])
    expect(persisted()).toBe(1)

    // Same list again: nothing to do
    sm.setSessionAdditionalDirectories('s1', [api, web])
    expect(agentCalls).toHaveLength(1)

    // Removing all of them
    expect(sm.setSessionAdditionalDirectories('s1', [])).toEqual([])
    expect((managed as { additionalDirectories?: string[] }).additionalDirectories).toBeUndefined()
    expect(agentCalls.at(-1)).toEqual([])
  })

  it('refuses a folder that does not exist, changing nothing', () => {
    const { sm, managed, events } = seed()
    expect(() => sm.setSessionAdditionalDirectories('s1', [api, join(base, 'missing')])).toThrow()
    expect((managed as { additionalDirectories?: string[] }).additionalDirectories).toBeUndefined()
    expect(events[0]).toMatchObject({ type: 'working_directory_error', sessionId: 's1' })
    expect(() => sm.setSessionAdditionalDirectories('nope', [api])).toThrow('Session not found')
  })

  it('drops an extra folder the new working directory contains', () => {
    const { sm, managed, events, agentCalls } = seed()
    sm.setSessionAdditionalDirectories('s1', [api, join(app, 'packages')])
    sm.setSessionAdditionalDirectories('s1', [api, web])
    events.length = 0
    sm.updateWorkingDirectory('s1', base)
    expect((managed as { additionalDirectories?: string[] }).additionalDirectories).toBeUndefined()
    expect(agentCalls.at(-1)).toEqual([])
    expect(events.map(e => e.type)).toEqual(['working_directory_changed', 'session_metadata_changed'])
  })
})
