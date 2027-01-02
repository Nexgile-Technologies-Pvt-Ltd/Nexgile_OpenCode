/**
 * RUN-08 step 6: automatic resumes of threads a runner stop cut off. Only `app_closed` stops less than 24 hours
 * old; at most 3 resumes per thread within 24 hours, then `thread.resume_limit` once; each resume counted in
 * `cloud-auto-resume.json` before it starts (a runner killed during it still counts it), and taken off again when
 * it did not start; nothing while held (`cloud.tasks.start` off, a drain).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runnerEventRejection } from '@nexgile/platform-client/internal'
import { AUTO_RESUME_LIMIT, AUTO_RESUME_WINDOW_MS, PERSON_STAYS_MS, WAITED_WINDOW_MS, AutoResume, autoResumePath, type AutoResumeEngine, type AutoResumeOptions, type AutoResumeProject, type ResumableThread } from '../auto-resume.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { setLogWriters } from '../log.ts'
import { metricsSnapshot, resetMetrics } from '../runner-metrics.ts'

const logLines: string[] = []
let restore = () => {}
beforeAll(() => { restore = setLogWriters({ info: l => logLines.push(l), warn: l => logLines.push(l), error: l => logLines.push(l) }) })
afterAll(() => restore())

const dirs: string[] = []
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
beforeEach(() => {
  resetMetrics()
  logLines.length = 0
})

const PROJECT: AutoResumeProject = { workspaceId: 'ws-1', projectId: 'proj-1', slug: 'shop', workspaceRootPath: '/ws' }
const HOUR = 3_600_000

/** A fake engine: threads with their stops; `resume` marks them running again unless told otherwise. */
function engine(threads: ResumableThread[]) {
  const calls: string[][] = []
  const state = { refuse: false, throws: false, hang: false, projects: [PROJECT] }
  const e: AutoResumeEngine = {
    projects: () => state.projects,
    appClosed: () => threads.filter(t => t.stopped?.reason === 'app_closed'),
    async resume(_ws, _project, ids) {
      calls.push([...ids])
      if (state.hang) return new Promise<string[]>(() => {})
      if (state.throws) throw new Error('Resume is not available while the project is paused')
      if (state.refuse) return []
      for (const id of ids) {
        const t = threads.find(x => x.id === id)
        if (t) delete t.stopped
      }
      return [...ids]
    },
  }
  return { e, calls, state }
}

function setup(threads: ResumableThread[], start = Date.parse('2026-11-30T10:00:00Z')) {
  const configDir = mkdtempSync(join(tmpdir(), 'run08-resume-'))
  dirs.push(configDir)
  let now = start
  const events: RunnerEventEntry[] = []
  let held = false
  const fake = engine(threads)
  const make = (extra: Partial<AutoResumeOptions> = {}) => new AutoResume({ configDir, engine: fake.e, emit: list => events.push(...list), held: () => held, now: () => now, ...extra })
  return {
    ...fake,
    configDir,
    events,
    make,
    resumer: make(),
    at: () => now,
    advance: (ms: number) => { now += ms },
    hold: (on: boolean) => { held = on },
    /** The thread is cut off again (a runner stop) at the current time. */
    cutOff: (t: ResumableThread) => { t.stopped = { reason: 'app_closed', at: new Date(now).toISOString() } },
  }
}

const thread = (id: string, reason: string, at: number): ResumableThread => ({ id, title: `Thread ${id}`, stopped: { reason, at: new Date(at).toISOString() } })

describe('RUN-08 automatic resume', () => {
  it('resumes app_closed threads stopped less than 24 hours ago, and nothing else', async () => {
    const start = Date.parse('2026-11-30T10:00:00Z')
    const threads = [
      thread('recent', 'app_closed', start - 5 * 60_000),
      thread('old', 'app_closed', start - 25 * HOUR),
      thread('person', 'person', start - 60_000),
      thread('budget', 'cost_limit', start - 60_000),
      thread('coordinator', 'coordinator', start - 60_000),
      thread('paused', 'paused', start - 60_000),
      thread('bad-time', 'app_closed', start),
    ]
    threads[6]!.stopped!.at = 'yesterday'
    const s = setup(threads, start)
    const result = await s.resumer.run()
    expect(result).toEqual({ resumed: ['recent'], limited: [], notStarted: [], held: false })
    expect(s.calls).toEqual([['recent']])
    expect(s.resumer.countOf('recent')).toBe(1)
    expect(metricsSnapshot()['runner_auto_resume_total{result="resumed"}']).toBe(1)
    expect(logLines.some(l => l.includes('thread.auto_resumed') && l.includes('"threadId":"recent"') && l.includes('"count":1'))).toBe(true)
    // A second run finds it running: nothing more
    expect((await s.resumer.run()).resumed).toEqual([])
  })

  it('a thread cut off 4 times within 24 hours is resumed 3 times, then waits for Resume; thread.resume_limit once', async () => {
    const t = thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([t])
    const resumedAt: number[] = []
    for (let i = 0; i < 5; i++) {
      if (i > 0) {
        s.advance(HOUR)
        s.cutOff(t)
      }
      // Each start is a new runner reading the same file
      const result = await s.make().run()
      if (result.resumed.includes('t1')) resumedAt.push(i)
      if (i >= AUTO_RESUME_LIMIT) expect(result.limited).toEqual(['t1'])
    }
    expect(resumedAt).toEqual([0, 1, 2])
    expect(t.stopped?.reason).toBe('app_closed')
    const limits = s.events.filter(e => e.type === 'thread.resume_limit')
    expect(limits).toHaveLength(1)
    expect(limits[0]).toMatchObject({ threadId: 't1', title: 'Thread t1', data: { resumes: 3, limit: 3 } })
    expect(runnerEventRejection(limits[0])).toBeNull()
    expect(metricsSnapshot()['runner_auto_resume_total{result="limit"}']).toBe(1)
  })

  it('once the first resume is more than 24 hours old, the thread is resumed again (and can report the limit again)', async () => {
    const t = thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([t])
    for (let i = 0; i < 4; i++) {
      if (i > 0) { s.advance(HOUR); s.cutOff(t) }
      await s.make().run()
    }
    expect(s.events).toHaveLength(1)
    // 24 h after the first resume (10:00), the oldest of the three falls out of the window
    s.advance(AUTO_RESUME_WINDOW_MS - 3 * HOUR + 1)
    s.cutOff(t)
    const again = await s.make().run()
    expect(again.resumed).toEqual(['t1'])
    expect(s.make().countOf('t1')).toBe(3)
    // Cut off again within the window: limited and reported a second time (a new set of resumes)
    s.advance(60_000)
    s.cutOff(t)
    expect((await s.make().run()).limited).toEqual(['t1'])
    expect(s.events.filter(e => e.type === 'thread.resume_limit')).toHaveLength(2)
  })

  it('counts a resume before it starts: a runner killed during 3 resumes stops resuming the thread', async () => {
    const t = thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([t])
    s.state.hang = true
    for (let i = 0; i < 3; i++) {
      // The resume never returns: the runner is killed while it runs
      void s.make().run()
      await Bun.sleep(20)
      const file = JSON.parse(readFileSync(autoResumePath(s.configDir), 'utf-8')) as { version: number; threads: Record<string, { resumes: string[] }> }
      expect(file.version).toBe(1)
      expect(file.threads.t1!.resumes).toHaveLength(i + 1)
      s.advance(10 * 60_000)
      s.cutOff(t)
    }
    s.state.hang = false
    const result = await s.make().run()
    expect(result.limited).toEqual(['t1'])
    expect(result.resumed).toEqual([])
    expect(s.calls).toHaveLength(3)
  })

  it('a resume that did not start (refused or failed) is taken off the count', async () => {
    const t = thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([t])
    s.state.refuse = true
    expect(await s.resumer.run()).toMatchObject({ resumed: [], notStarted: ['t1'] })
    expect(s.resumer.countOf('t1')).toBe(0)
    s.state.refuse = false
    s.state.throws = true
    expect(await s.resumer.run()).toMatchObject({ resumed: [], notStarted: ['t1'] })
    expect(s.resumer.countOf('t1')).toBe(0)
    expect(logLines.some(l => l.includes('"result":"refused"') && l.includes('paused'))).toBe(true)
    s.state.throws = false
    expect((await s.resumer.run()).resumed).toEqual(['t1'])
    expect(s.resumer.countOf('t1')).toBe(1)
    expect(metricsSnapshot()['runner_auto_resume_total{result="not_started"}']).toBe(2)
  })

  it('resumes nothing while held (cloud.tasks.start off or a drain); runs once it is not', async () => {
    const t = thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([t])
    s.hold(true)
    expect(await s.resumer.run()).toEqual({ resumed: [], limited: [], notStarted: [], held: true })
    expect(s.calls).toEqual([])
    expect(existsSync(autoResumePath(s.configDir))).toBe(false)
    s.hold(false)
    expect((await s.resumer.run()).resumed).toEqual(['t1'])
  })

  it('an unreadable counts file counts nothing and is replaced; a project whose threads cannot be read is skipped', async () => {
    const a = thread('a', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([a])
    writeFileSync(autoResumePath(s.configDir), '{not json')
    s.state.projects = [{ ...PROJECT, projectId: 'broken' }, PROJECT]
    const realAppClosed = s.e.appClosed
    s.e.appClosed = p => { if (p.projectId === 'broken') throw new Error('threads.json is newer'); return realAppClosed(p) }
    expect((await s.resumer.run()).resumed).toEqual(['a'])
    expect(logLines.some(l => l.includes('counts_unreadable'))).toBe(true)
    expect(logLines.some(l => l.includes('"result":"unreadable"') && l.includes('broken'))).toBe(true)
    expect(JSON.parse(readFileSync(autoResumePath(s.configDir), 'utf-8')).threads.a.resumes).toHaveLength(1)
  })

  it('resumes nothing until the engine has read its chats from disk (DSK-13)', async () => {
    const t = thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([t])
    let loaded = () => {}
    const sessionsLoaded = new Promise<void>(resolve => { loaded = resolve })
    const run = s.make({ sessionsLoaded: () => sessionsLoaded }).run()
    await Bun.sleep(20)
    expect(s.calls).toEqual([])
    expect(existsSync(autoResumePath(s.configDir))).toBe(false)
    loaded()
    expect((await run).resumed).toEqual(['t1'])
    expect(s.calls).toEqual([['t1']])
  })

  it('one that waited for somebody goes on only once somebody is there, also after days (#2305)', async () => {
    const t = thread('asks', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    t.stopped!.waited = true
    const s = setup([t, thread('works', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))])
    let isThere = false
    // A wake at night for a scheduled task
    const night = s.make({ hasPerson: () => isThere })
    expect((await night.run()).resumed).toEqual(['works'])
    s.advance(60 * HOUR)
    expect((await night.run()).resumed).toEqual([])
    // Monday: somebody opens the workspace
    isThere = true
    night.personCame()
    await night.run()
    expect(s.calls).toEqual([['works'], ['asks']])
    // Nobody waits for anybody any more
    night.personCame()
    await Bun.sleep(5)
    expect(s.calls).toHaveLength(2)
  })

  it('an answer from a phone counts as somebody, also when it comes before the runner has looked', async () => {
    const t = thread('asks', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    t.stopped!.waited = true
    const s = setup([t])
    const r = s.make({ hasPerson: () => false })
    r.personCame()
    expect(s.calls).toEqual([])
    expect((await r.run()).resumed).toEqual(['asks'])
    s.cutOff(t)
    t.stopped!.waited = true
    s.advance(PERSON_STAYS_MS)
    expect((await r.run()).resumed).toEqual([])
    s.advance(WAITED_WINDOW_MS)
    r.personCame()
    expect((await r.run()).resumed).toEqual([])
  })

  it('two runs at once are one after the other: a thread is resumed once', async () => {
    const t = thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z'))
    const s = setup([t])
    const [one, two] = await Promise.all([s.resumer.run(), s.resumer.run()])
    expect([...one.resumed, ...two.resumed]).toEqual(['t1'])
    expect(s.calls).toEqual([['t1']])
  })

  it('the event title is cut at 200 characters', async () => {
    const t = { ...thread('t1', 'app_closed', Date.parse('2026-11-30T09:59:00Z')), title: 'x'.repeat(500) }
    const s = setup([t])
    for (let i = 0; i < 4; i++) {
      if (i > 0) { s.advance(HOUR); s.cutOff(t) }
      await s.make().run()
    }
    expect(String(s.events[0]!.title)).toHaveLength(200)
  })
})
