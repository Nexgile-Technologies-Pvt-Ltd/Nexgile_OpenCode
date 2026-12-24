/**
 * THR-21 **New issues start threads**: each issue opened after the setting was turned on starts one thread, across a
 * restart too; the label filter; at most a few per read; why nothing starts is kept for the settings page.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProjectById } from '@nexgile/shared/projects'
import type { GitHubIssue } from '@nexgile/shared/threads/issue-threads'
import type { IssueThreadsSetting } from '@nexgile/shared/threads/project-settings'
import { ISSUES_PER_READ, IssueWatcher, issueReader, type IssueWatcherHost } from './issue-watcher'

let dir: string
let root: string
let folder: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr21-issues-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const ON = '2026-12-24T09:00:00.500Z'
const issue = (number: number, over: Partial<GitHubIssue> = {}): GitHubIssue => ({
  number, url: `https://github.com/o/r/issues/${number}`, title: `Issue ${number}`, body: '', author: 'octocat', labels: [], createdAt: '2026-12-24T09:10:00Z', ...over,
})

function setup(setting: IssueThreadsSetting = { on: true, since: ON }) {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  const t = {
    setting, issues: [] as GitHubIssue[], fails: undefined as string | undefined, refuses: undefined as string | undefined, active: true,
    started: [] as number[], changes: 0, now: new Date('2026-12-24T09:30:00.000Z'),
    load: () => loadProjectById(root, project.id)!,
  }
  const host: IssueWatcherHost = {
    projects: () => [{ workspaceId: 'ws', projectId: project.id }],
    resolve: t.load,
    setting: () => t.setting,
    pollMinutes: () => 2,
    folder: () => folder,
    active: () => t.active,
    start: (_ws, _project, started) => {
      if (t.refuses) throw new Error(t.refuses)
      t.started.push(started.number)
    },
    changed: () => { t.changes++ },
    now: () => t.now,
  }
  const read = async () => {
    if (t.fails) throw new Error(t.fails)
    return t.issues
  }
  const make = () => new IssueWatcher(host, read, { setInterval: () => 0, clearInterval: () => {} })
  return { t, make, later: () => { t.now = new Date(t.now.getTime() + 3 * 60_000) } }
}

describe('new issues start threads (THR-21)', () => {
  it('starts one thread for each issue opened after it was turned on, across a restart too', async () => {
    const { t, make, later } = setup()
    t.issues = [issue(3), issue(2), issue(1, { createdAt: '2026-12-24T08:00:00Z' })]
    await make().tick()
    expect(t.started).toEqual([2, 3])
    t.issues = [issue(4), ...t.issues]
    const restarted = make()
    await restarted.tick()
    expect(t.started).toEqual([2, 3])
    later()
    await restarted.tick()
    expect(t.started).toEqual([2, 3, 4])
  })

  it('reads at once when the setting is saved, and nothing while it is off or the workstream is paused', async () => {
    const { t, make } = setup()
    const watcher = make()
    await watcher.tick()
    t.issues = [issue(5)]
    await watcher.readNow('ws', 'shop')
    expect(t.started).toEqual([5])
    t.issues = [issue(6)]
    t.active = false
    await watcher.readNow('ws', 'shop')
    t.active = true
    t.setting = { on: false }
    await watcher.readNow('ws', 'shop')
    expect(t.started).toEqual([5])
  })

  it('waits for the label when one is set', async () => {
    const { t, make, later } = setup({ on: true, since: ON, label: 'threads' })
    const watcher = make()
    t.issues = [issue(7), issue(8, { labels: ['Threads'] })]
    await watcher.tick()
    expect(t.started).toEqual([8])
    t.issues = [issue(7, { labels: ['threads'] }), issue(8, { labels: ['Threads'] })]
    later()
    await watcher.tick()
    expect(t.started).toEqual([8, 7])
  })

  it('starts a few at a time, oldest first', async () => {
    const { t, make, later } = setup()
    const watcher = make()
    t.issues = Array.from({ length: ISSUES_PER_READ + 2 }, (_, i) => issue(20 - i))
    await watcher.tick()
    expect(t.started).toEqual([14, 15, 16, 17, 18])
    later()
    await watcher.tick()
    expect(t.started).toEqual([14, 15, 16, 17, 18, 19, 20])
  })

  it('says why no thread starts, and tries a refused issue again', async () => {
    const { t, make, later } = setup()
    const watcher = make()
    t.fails = 'none of the git remotes point to a known GitHub host'
    await watcher.tick()
    expect(watcher.problem(t.load())).toBe('none of the git remotes point to a known GitHub host')
    expect(t.changes).toBe(1)
    t.fails = undefined
    t.refuses = 'The daily cap is reached.'
    t.issues = [issue(9)]
    later()
    await watcher.tick()
    expect(watcher.problem(t.load())).toBe('The daily cap is reached.')
    t.refuses = undefined
    later()
    await watcher.tick()
    expect(t.started).toEqual([9])
    expect(watcher.problem(t.load())).toBeUndefined()
    expect(t.changes).toBe(3)
  })

  it('asks GitHub for the open issues since the whole second it was turned on', async () => {
    const calls: Array<readonly string[]> = []
    const read = issueReader(async (_binary, args) => {
      calls.push(args)
      return { code: 0, stdout: '[]', stderr: '' }
    })
    expect(await read(folder, ON)).toEqual([])
    expect(calls[0]!.at(-1)).toContain('/issues?state=open&')
    expect(calls[0]!.at(-1)).toContain('since=2026-12-24T09:00:00Z&')
  })

  it('says in words that the repository is not on GitHub or has no issues', async () => {
    const failing = (stderr: string) => issueReader(async () => ({ code: 1, stdout: '', stderr }))(folder, ON)
    await expect(failing('gh: Not Found (HTTP 404)')).rejects.toThrow('GitHub has no repository for this folder')
    await expect(failing('none of the git remotes configured for this repository point to a known GitHub host')).rejects.toThrow('GitHub has no repository for this folder')
    await expect(failing('gh: Issues are disabled for this repo (HTTP 410)')).rejects.toThrow('Issues are switched off')
    await expect(failing('gh: Bad credentials (HTTP 401)')).rejects.toThrow('Bad credentials')
  })
})
