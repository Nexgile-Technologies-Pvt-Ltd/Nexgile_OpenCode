/**
 * The agent of a session is made and its program started while the rest of its first message is prepared (`warmAgent`, #2306):
 * one agent, one start, with fresh tokens, and a failure is left for the turn to say.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import type { ManagedSession } from './session-manager/managed-session.ts'

describe('an agent that starts ahead of its first message', () => {
  let root: string
  let sm: SessionManager
  /** What happened, in its order. */
  let done: string[]

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sm-warm-'))
    sm = new SessionManager()
    done = []
  })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  function session(id: string): ManagedSession {
    const managed = createManagedSession({ id, name: 'warm' }, { id: 'ws-test', name: 'Test', rootPath: root, createdAt: Date.now() } as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    return managed
  }

  /** The agent is made in `ms`; `startAhead` answers with `start`. */
  function makes(ms = 0, start: () => Promise<void> = async () => { done.push('started') }) {
    const agent = { startAhead: start }
    ;(sm as any).tryRefreshAgentRuntime = async (managed: ManagedSession) => {
      done.push('making')
      await new Promise(resolve => setTimeout(resolve, ms))
      managed.agent ??= (done.push('made'), agent as never)
    }
    ;(sm as any).releaseIdleAgents = async () => {}
    return agent
  }

  it('is made and started', async () => {
    const managed = session('first')
    const agent = makes()
    await sm.warmAgent('first')
    expect(managed.agent as unknown).toBe(agent)
    expect(done).toEqual(['making', 'made', 'started'])
  })

  it('does not hold the first message back until its program runs', async () => {
    session('slow')
    let start!: () => void
    makes(0, () => new Promise(resolve => { start = () => { done.push('started'); resolve() } }))
    await sm.warmAgent('slow')
    expect(done).toEqual(['making', 'made'])
    start()
    expect(done.at(-1)).toBe('started')
  })

  it('is one agent for everybody who asks while it is made', async () => {
    const managed = session('both')
    const agent = makes(20)
    const got = await Promise.all([sm.warmAgent('both'), sm.getOrCreateAgent(managed), sm.getOrCreateAgent(managed)])
    expect(got.slice(1) as unknown[]).toEqual([agent, agent])
    // never two at a time: each one begins after the one before it is done
    expect(done.filter(one => one !== 'started')).toEqual(['making', 'made', 'making', 'making'])
    expect(done.filter(one => one === 'started')).toHaveLength(1)
    expect(managed.agentInMaking).toBeUndefined()
  })

  it('leaves what went wrong for the turn, which tries again', async () => {
    const managed = session('fails')
    makes()
    const works = (sm as any).tryRefreshAgentRuntime
    ;(sm as any).tryRefreshAgentRuntime = async () => { throw new Error('no key') }
    await sm.warmAgent('fails')
    expect(managed.agent).toBeNull()
    await expect(sm.getOrCreateAgent(managed)).rejects.toThrow('no key')
    ;(sm as any).tryRefreshAgentRuntime = works
    expect(await sm.getOrCreateAgent(managed)).toBeDefined()

    session('no-program')
    makes(0, async () => { throw new Error('the program is not there') })
    await sm.warmAgent('no-program')
    // a rejection that nobody hears would end the test's process
    await new Promise(resolve => setTimeout(resolve, 5))
  })

  it('does nothing for a session that is gone, that works, or that has its agent', async () => {
    makes()
    await sm.warmAgent('nobody')
    session('works').isProcessing = true
    await sm.warmAgent('works')
    session('has').agent = {} as never
    await sm.warmAgent('has')
    expect(done).toEqual([])
  })

  it('has fresh tokens of its connections, and the Git account of the person it works for, before it is made', async () => {
    const managed = session('connected')
    const dir = join(root, 'sources', 'tickets')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ id: 'tickets', slug: 'tickets', name: 'Tickets', type: 'mcp', enabled: true, provider: 'own', isAuthenticated: true, mcp: { url: 'https://tickets.example.com', authType: 'oauth' } }))
    writeFileSync(join(dir, 'guide.md'), '# Tickets\n')
    managed.enabledSourceSlugs = ['tickets']
    managed.tokenRefreshManager!.getSourcesNeedingRefresh = async () => { done.push('tokens'); return [] }
    ;(sm as any).personGitHost = { turnBegins: async () => { done.push('git'); return [] }, commandEnv: () => ({}) }
    makes()
    await sm.warmAgent('connected')
    expect(done).toEqual(['tokens', 'git', 'making', 'made', 'started'])
  })
})
