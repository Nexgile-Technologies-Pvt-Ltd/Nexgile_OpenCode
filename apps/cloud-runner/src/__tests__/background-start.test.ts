/**
 * RUN-08 steps 4, 6 and 7: the background work at start. Projects start before it returns (so before /ready),
 * missed schedules are counted, and the PR read and the automatic resumes run after it without holding it up.
 * With Threads off, only the schedule accounting runs.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import type { AutoResumeResult } from '../auto-resume.ts'
import { startBackgroundWork, type BackgroundStartDeps } from '../background-start.ts'
import { setLogWriters } from '../log.ts'

const lines: string[] = []
let restore = () => {}
beforeAll(() => { restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restore())

const RESUMED: AutoResumeResult = { resumed: ['t1'], limited: [], notStarted: [], held: false }

function deps(extra: Partial<BackgroundStartDeps> = {}) {
  const order: string[] = []
  let releasePrs = () => {}
  const d: BackgroundStartDeps = {
    threadsEnabled: () => true,
    startProjects: async () => { order.push('projects'); return { projects: [{ projectId: 'a' }, { projectId: 'b' }], failed: [{ projectId: 'b', error: 'folder missing' }] } },
    readWatchedPullRequestsNow: () => { order.push('prs'); return new Promise<void>(resolve => { releasePrs = resolve }) },
    scheduleWatch: { start: () => { order.push('schedules'); return [{ matcherId: 'm', due: '2026-11-30T10:00:00.000Z', count: 2 }] } },
    autoResume: { run: async () => { order.push('resume'); return RESUMED } },
    ...extra,
  }
  return { d, order, releasePrs: () => releasePrs() }
}

describe('RUN-08 background start', () => {
  it('starts projects and counts missed schedules before returning; PRs and resumes settle afterwards', async () => {
    const { d, order, releasePrs } = deps()
    const result = await startBackgroundWork(d)
    expect(order.slice(0, 2)).toEqual(['projects', 'schedules'])
    expect(result).toMatchObject({ projects: 2, failed: [{ projectId: 'b', error: 'folder missing' }], missed: [{ matcherId: 'm', count: 2 }] })
    let settled = false
    void result.settled.then(() => { settled = true })
    await Bun.sleep(10)
    // The PR read still runs: nothing waited for it
    expect(settled).toBe(false)
    releasePrs()
    expect(await result.settled).toEqual({ resumes: RESUMED })
    expect(order).toContain('resume')
    expect(lines.some(l => l.includes('runner.background_start') && l.includes('"result":"started"') && l.includes('"missedSchedules":2'))).toBe(true)
    expect(lines.some(l => l.includes('"result":"project_failed"') && l.includes('folder missing'))).toBe(true)
  })

  it('with Threads off, no project starts and nothing is resumed; schedules are still counted', async () => {
    const { d, order } = deps({ threadsEnabled: () => false })
    const result = await startBackgroundWork(d)
    expect(result.projects).toBe(0)
    expect(await result.settled).toEqual({ resumes: null })
    expect(order).toEqual(['schedules'])
  })

  it('failures are logged and never thrown: projects, schedules, PRs and resumes', async () => {
    const { d } = deps({
      startProjects: async () => { throw new Error('threads service not configured') },
      scheduleWatch: { start: () => { throw new Error('disk') } },
      readWatchedPullRequestsNow: async () => { throw new Error('gh missing') },
      autoResume: { run: async () => { throw new Error('volume read-only') } },
    })
    const result = await startBackgroundWork(d)
    expect(result.failed).toEqual([{ projectId: '*', error: 'threads service not configured' }])
    expect(result.missed).toEqual([])
    expect(await result.settled).toEqual({ resumes: null })
    for (const text of ['pr_read_failed', 'volume read-only', '"result":"unreadable"']) expect(lines.some(l => l.includes(text))).toBe(true)
  })
})
