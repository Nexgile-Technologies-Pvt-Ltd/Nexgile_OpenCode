/**
 * THR-20 (#161): a scheduled task runs on a GitHub event. The watcher reads the repository of the
 * project's folder (here a fake reader) at the project's interval: only what happens from the
 * trigger's save on counts, filters must match, an event by someone who cannot write starts
 * nothing and says so, the project's own pull requests and thread branches start nothing, and an
 * event is never handled twice, across a restart too.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProjectById } from '@nexgile/shared/projects'
import type { GitHubEvent, GitHubPull, GitHubTrigger, ScheduleRunEvent } from '@nexgile/shared/threads/github-events'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { EVENTS_PER_READ, GitHubEventWatcher, githubEventReader, type GitHubEventReader, type GitHubTriggerTask } from './github-event-watcher'

let dir: string
let root: string
let folder: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr20-gh-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const SAVED = '2026-11-11T09:00:00.000Z'

const pull = (number: number, over: Partial<GitHubPull> = {}): GitHubPull => ({
  number, url: `https://github.com/o/r/pull/${number}`, title: `PR ${number}`, body: '', author: 'octocat', association: 'MEMBER',
  base: 'main', head: `feature/${number}`, headSha: `sha${number}`, labels: [], draft: false, state: 'open', createdAt: SAVED, ...over,
})
const push = (id: number, at: string, branch = 'main'): GitHubEvent => ({
  key: `push:${id}`, kind: 'push', at, ref: branch, title: `sha${id}`, body: '', fields: { branch }, writeAccess: true,
})

function setup(trigger: GitHubTrigger, options: { threads?: Partial<ThreadRecord>[]; minutes?: number } = {}) {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  const data = { pulls: [] as GitHubPull[], pushes: [] as GitHubEvent[] }
  const line = { isDown: false }
  const answer = <T>(value: T): T => {
    if (line.isDown) throw new Error('could not resolve host: github.com')
    return value
  }
  const reader: GitHubEventReader = {
    pulls: async () => answer(data.pulls),
    workflowRuns: async () => [],
    pushes: async () => answer(data.pushes),
    releases: async () => [],
    mayOnlyRead: async (_cwd, login) => login === 'reader',
  }
  const runs: GitHubEvent[] = []
  const notes: Array<{ skipped: string; event: ScheduleRunEvent }> = []
  /** The main branch as the clone calls it, and as GitHub does; and where that was asked for. */
  const main = { was: 'master', now: 'master' }
  const asked: string[] = []
  const task: GitHubTriggerTask = { id: 'task1', name: 'Review', enabled: true, githubTrigger: trigger, githubTriggerSince: SAVED }
  let now = new Date('2026-11-11T09:30:00.000Z')
  const host = {
    projects: () => [{ workspaceId: 'ws', projectId: project.id }],
    resolve: () => loadProjectById(root, project.id)!,
    tasks: () => [task],
    pollMinutes: () => options.minutes ?? 2,
    folder: () => folder,
    threads: () => (options.threads ?? []) as ThreadRecord[],
    active: () => true,
    run: async (_ws: string, _taskId: string, event: GitHubEvent) => { runs.push(event) },
    note: async (_project: unknown, _taskId: string, entry: { skipped: string; event: ScheduleRunEvent }) => { notes.push(entry) },
    renamedMainBranch: async (cwd: string, isNamed: (branch: string) => boolean) => {
      asked.push(cwd)
      return main.now !== main.was && isNamed(main.was) ? { ...main } : null
    },
    now: () => now,
    log: { info: () => {}, warn: (m: string) => { if (!line.isDown) throw new Error(m) } },
  }
  const make = () => new GitHubEventWatcher(host, reader, { setInterval: () => 0, clearInterval: () => {} })
  return { data, line, runs, notes, task, main, asked, make, advance: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000) } }
}

describe('runs on a GitHub event (THR-20)', () => {
  it('counts only what happened from the save on, and never handles an event twice, across a restart too', async () => {
    const t = setup({ event: 'push', filters: [], requireWriteAccess: true })
    t.data.pushes = [push(1, '2026-11-11T08:00:00Z'), push(2, '2026-11-11T09:10:00Z')]
    await t.make().tick()
    expect(t.runs.map(e => e.key)).toEqual(['push:2'])

    t.data.pushes = [push(3, '2026-11-11T09:40:00Z'), ...t.data.pushes]
    const restarted = t.make()
    await restarted.tick()
    // Not due yet: the project's interval.
    expect(t.runs.map(e => e.key)).toEqual(['push:2'])
    t.advance(3)
    await restarted.tick()
    expect(t.runs.map(e => e.key)).toEqual(['push:2', 'push:3'])
    t.advance(3)
    await restarted.tick()
    expect(t.runs).toHaveLength(2)
  })

  it('goes on when the main branch that a filter names has another name at GitHub: nothing between the change and now is lost', async () => {
    const t = setup({ event: 'push', filters: [{ field: 'branch', op: 'one_of', value: 'release, Master' }], requireWriteAccess: true })
    const watcher = t.make()
    t.data.pushes = [push(1, '2026-11-11T09:10:00Z', 'master')]
    await watcher.tick()
    expect([t.runs.map(e => e.key), t.asked]).toEqual([['push:1'], []])
    // somebody pushes to another branch: GitHub is asked, and the main one is called what it was
    t.data.pushes = [push(2, '2026-11-11T09:31:00Z', 'feature'), ...t.data.pushes]
    t.advance(3)
    await watcher.tick()
    expect([t.runs, t.asked].map(all => all.length)).toEqual([1, 1])
    t.main.now = 'main'
    t.data.pushes = [push(5, '2026-11-11T09:35:00Z', 'main'), push(4, '2026-11-11T09:34:00Z', 'feature'), push(3, '2026-11-11T09:33:00Z', 'main'), ...t.data.pushes]
    t.advance(3)
    await watcher.tick()
    expect(t.runs.map(e => e.key)).toEqual(['push:1', 'push:3', 'push:5'])
    // whoever keeps the tasks has written the new name by now; a task that somebody switched off in between starts nothing
    t.task.githubTrigger = { ...t.task.githubTrigger!, filters: [{ field: 'branch', op: 'one_of', value: 'release, main' }] }
    t.data.pushes = [push(6, '2026-11-11T09:38:00Z', 'main'), ...t.data.pushes]
    t.advance(3)
    await watcher.tick()
    expect([t.runs.length, t.asked.length]).toEqual([4, 2])
  })

  it('a pattern says what somebody wants to match: no other name is put in its place', async () => {
    for (const filter of [{ field: 'base', op: 'starts_with', value: 'master' }, { field: 'base', op: 'regex', value: '^master$' }, { field: 'title', op: 'equals', value: 'master' }] as const) {
      const t = setup({ event: 'pr_opened', filters: [filter], requireWriteAccess: true })
      t.main.now = 'main'
      t.data.pulls = [pull(1, { createdAt: '2026-11-11T09:31:00Z' })]
      await t.make().tick()
      expect([t.runs, t.asked.length]).toEqual([[], 1])
    }
  })

  it('what happens while the first read is on its way, or by a clock that is ahead of this one, is new', async () => {
    const t = setup({ event: 'pr_opened', filters: [], requireWriteAccess: true })
    t.data.pulls = [pull(1, { createdAt: '2026-11-11T08:59:59Z' }), pull(2, { createdAt: '2026-11-11T09:30:04Z' })]
    await t.make().tick()
    expect(t.runs.map(e => e.key)).toEqual(['pr_opened:2'])
  })

  it('a first read without an answer, across a restart too: what was there before the save starts nothing, what came since does', async () => {
    const t = setup({ event: 'push', filters: [], requireWriteAccess: true })
    t.data.pushes = [push(1, '2026-11-11T08:00:00Z'), push(2, '2026-11-11T08:30:00Z')]
    t.line.isDown = true
    await t.make().tick()
    t.advance(3)
    await t.make().tick()
    t.line.isDown = false
    t.data.pushes = [push(3, '2026-11-11T09:31:00Z'), ...t.data.pushes]
    t.advance(3)
    const back = t.make()
    await back.tick()
    expect(t.runs.map(e => e.key)).toEqual(['push:3'])
    t.data.pushes = [push(4, '2026-11-11T09:38:00Z'), ...t.data.pushes]
    t.advance(3)
    await back.tick()
    expect(t.runs.map(e => e.key)).toEqual(['push:3', 'push:4'])
  })

  it('a pull request that changed before the first answer is only taken note of', async () => {
    const t = setup({ event: 'pr_updated', filters: [], requireWriteAccess: true })
    t.data.pulls = [pull(1)]
    t.line.isDown = true
    const watcher = t.make()
    await watcher.tick()
    t.line.isDown = false
    for (const headSha of ['after', 'later']) {
      t.data.pulls = [pull(1, { headSha })]
      t.advance(3)
      await watcher.tick()
    }
    expect(t.runs).toHaveLength(1)
  })

  it('filters must all match; a thread branch is a run\'s own work', async () => {
    const t = setup({ event: 'push', filters: [{ field: 'branch', op: 'one_of', value: 'main, release' }], requireWriteAccess: true })
    t.data.pushes = [push(1, '2026-11-11T09:10:00Z', 'dev'), push(2, '2026-11-11T09:11:00Z', 'release'), push(3, '2026-11-11T09:12:00Z', 'nexgile/thread-x/y')]
    await t.make().tick()
    expect(t.runs.map(e => e.key)).toEqual(['push:2'])
  })

  it('an event by someone who cannot write starts nothing, and the history says so', async () => {
    const t = setup({ event: 'pr_opened', filters: [], requireWriteAccess: true })
    t.data.pulls = [pull(5, { association: 'NONE', createdAt: '2026-11-11T09:05:00Z' }), pull(6, { createdAt: '2026-11-11T09:06:00Z' })]
    await t.make().tick()
    expect(t.runs.map(e => e.key)).toEqual(['pr_opened:6'])
    expect(t.notes).toEqual([{ skipped: 'no write access', event: { kind: 'pr_opened', ref: '#5', url: 'https://github.com/o/r/pull/5', author: 'octocat' } }])
  })

  it("the project's own pull requests start nothing", async () => {
    const t = setup({ event: 'pr_opened', filters: [], requireWriteAccess: false }, { threads: [{ pr: { number: 7, url: 'https://github.com/o/r/pull/7' } as never }] })
    t.data.pulls = [pull(7, { createdAt: '2026-11-11T09:05:00Z' }), pull(8, { head: 'nexgile/thread-a/b', createdAt: '2026-11-11T09:05:00Z' })]
    await t.make().tick()
    expect(t.runs).toEqual([])
  })

  it('updated: a new head commit against the last read, a few at a time', async () => {
    const t = setup({ event: 'pr_updated', filters: [], requireWriteAccess: true })
    t.data.pulls = Array.from({ length: EVENTS_PER_READ + 2 }, (_, i) => pull(i + 1))
    const watcher = t.make()
    await watcher.tick()
    // The first read only takes note.
    expect(t.runs).toEqual([])
    t.data.pulls = t.data.pulls.map(p => ({ ...p, headSha: `${p.headSha}-2` }))
    t.advance(3)
    await watcher.tick()
    expect(t.runs).toHaveLength(EVENTS_PER_READ)
    t.advance(3)
    await watcher.tick()
    expect(t.runs.map(e => e.key)).toEqual(t.data.pulls.map(p => `pr_updated:${p.number}:${p.headSha}`))
  })

  it('somebody of the organisation who may only read starts nothing, and the history says so', async () => {
    const t = setup({ event: 'pr_opened', filters: [], requireWriteAccess: true })
    t.data.pulls = [pull(1, { createdAt: '2026-11-11T09:10:00Z', author: 'reader' }), pull(2, { createdAt: '2026-11-11T09:11:00Z' }), pull(3, { createdAt: '2026-11-11T09:12:00Z', author: 'reader', association: 'OWNER' })]
    await t.make().tick()
    expect(t.runs.map(e => e.key)).toEqual(['pr_opened:2', 'pr_opened:3'])
    expect(t.notes.map(n => [n.skipped, n.event.ref])).toEqual([['no write access', '#1']])
  })

  it('reads with gh api in the folder', async () => {
    const calls: string[][] = []
    const reader = githubEventReader(async (command, args) => {
      calls.push([command, ...args])
      return { code: 0, stdout: '[]', stderr: '' }
    })
    expect(await reader.pulls(folder)).toEqual([])
    expect(calls[0]).toEqual(['gh', 'api', '-H', 'Accept: application/vnd.github+json', 'repos/{owner}/{repo}/pulls?state=all&sort=updated&direction=desc&per_page=50'])
    const failing = githubEventReader(async () => ({ code: 1, stdout: '', stderr: 'HTTP 404' }))
    await expect(failing.releases(folder)).rejects.toThrow('Could not read repos/{owner}/{repo}/releases: HTTP 404')
  })
})
