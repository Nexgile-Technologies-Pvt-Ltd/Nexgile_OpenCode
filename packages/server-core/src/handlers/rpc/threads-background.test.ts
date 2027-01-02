/**
 * RUN-08: what the cloud runner reads of Threads for its heartbeat and its automatic resumes
 * (`threads-background.ts`): the projects of each workspace (archived ones left out), threads that work (none
 * while the project is paused, none once resolved), the watched pull requests, GitHub event triggers and the
 * earliest retry wait, a folder's GitHub repository, the threads a stop cut off, a thread's title and the
 * scheduled tasks of every workspace.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { newThreadsId, updateThreads, updateThreadsIndex, type ThreadRecord } from '@nexgile/shared/threads'
import {
  appClosedThreadsOf,
  githubRepoOfFolder,
  placeOfChat,
  scheduledMatchers,
  threadsActivity,
  threadsProjects,
  threadNeedsYouReason,
  threadsWatchSummary,
  threadTitle,
} from './threads-background'

let dir: string
let root: string
let folder: string
let workspaceId: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'run08-bg-'))
  folder = join(dir, 'shop')
  mkdirSync(join(folder, '.git'), { recursive: true })
  // addWorkspace writes config.json only into the run's throwaway config dir (test preload), and needs one there
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  const workspace = addWorkspace({ name: `RUN-08 ${Math.random().toString(36).slice(2, 8)}`, rootPath: join(dir, 'workspace') })
  workspaceId = workspace.id
  root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const mine = () => threadsProjects().filter(p => p.workspaceId === workspaceId)

function thread(slug: string, over: Partial<ThreadRecord> = {}): ThreadRecord {
  const th: ThreadRecord = {
    id: newThreadsId('thr'), title: 'Fix login', task: 'Fix the login', createdAt: new Date().toISOString(),
    folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], ...over,
  }
  updateThreads(root, slug, threads => { threads.push(th) })
  return th
}

describe('RUN-08 threads read-outs', () => {
  it('lists every project of the workspace that is not archived, with its folder', () => {
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    const notes = createProject(root, { name: 'Notes' })
    const old = createProject(root, { name: 'Old', workingDirectory: folder })
    updateProject(root, old.slug, { archivedAt: new Date().toISOString() } as never)
    const projects = mine()
    expect(projects.map(p => p.projectId).sort()).toEqual([shop.id, notes.id].sort())
    expect(projects.find(p => p.projectId === shop.id)).toMatchObject({ slug: shop.slug, workspaceRootPath: root, folder })
    expect(projects.find(p => p.projectId === notes.id)?.folder).toBeUndefined()
  })

  it('says which thread a chat is and in which project it works, also of the coordinator and of a thread that moved to a folder; nothing for a chat of its own', () => {
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    const notes = createProject(root, { name: 'Notes' })
    const login = thread(shop.slug, { sessionId: 'chat-of-login' })
    const moved = thread(shop.slug, { sessionId: 'chat-that-moved', movedToFolderAt: new Date().toISOString() } as never)
    expect(placeOfChat('chat-of-login', shop.id)).toEqual({ threadId: login.id, projectSlug: shop.slug })
    expect(placeOfChat('chat-that-moved', shop.id)).toEqual({ threadId: moved.id, projectSlug: shop.slug })
    expect(placeOfChat('coordinator', notes.id)).toEqual({ projectSlug: notes.slug })
    expect(placeOfChat('somewhere')).toEqual({})
    expect(placeOfChat('somewhere', 'a-project-that-is-gone')).toEqual({})
  })

  it('counts threads whose record says running, not resolved ones, and none of a paused project', () => {
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    thread(shop.slug, { running: true })
    thread(shop.slug, { running: true, resolvedAt: new Date().toISOString() })
    // Needs you: a thread waiting on the person is not running
    thread(shop.slug, { lastReport: { at: new Date().toISOString(), report: { outcome: 'blocked', summary: 'Which file?', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } } })
    // and one whose turn goes on once somebody has answered
    thread(shop.slug, { running: true, needsYou: true } as never)
    expect(threadsActivity(mine())).toEqual({ threadsWorking: 1, threadsWaiting: 1, coordinatorTurns: 0 })
    updateThreadsIndex(root, shop.slug, index => { index.paused = { at: new Date().toISOString() } })
    expect(threadsActivity(mine()).threadsWorking).toBe(0)
  })

  it('a project whose threads.json cannot be read counts nothing (and the others still count)', () => {
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    const other = createProject(root, { name: 'Other', workingDirectory: folder })
    thread(shop.slug, { running: true })
    thread(other.slug, { running: true })
    writeFileSync(join(root, 'projects', other.slug, 'threads', 'threads.json'), '{"version":99,"threads":[]}')
    expect(threadsActivity(mine()).threadsWorking).toBe(1)
  })

  it('the watch summary: open PRs once each, the GitHub triggers of the folder\'s repository, and the earliest future retry', () => {
    writeFileSync(join(folder, '.git', 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/acme/shop.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n')
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    const at = new Date().toISOString()
    const pr = { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop', state: 'open' as const, checks: 'none' as const, review: 'none' as const, at }
    thread(shop.slug, { pr })
    thread(shop.slug, { pr: { ...pr, number: 8, url: 'https://github.com/acme/shop/pull/8', state: 'merged' } })
    thread(shop.slug, { pr: { ...pr, number: 9, url: 'https://github.com/acme/shop/pull/9' }, resolvedAt: at })
    const now = Date.parse('2026-11-30T10:00:00Z')
    thread(shop.slug, { retry: { kind: 'failed', attempt: 1, since: '2026-11-30T09:58:00Z', until: '2026-11-30T10:04:00Z' } })
    thread(shop.slug, { retry: { kind: 'failed', attempt: 1, since: '2026-11-30T09:58:00Z', until: '2026-11-30T10:01:00Z' } })
    thread(shop.slug, { retry: { kind: 'failed', attempt: 1, since: '2026-11-30T09:58:00Z', until: '2026-11-30T09:59:00Z' } })
    mkdirSync(root, { recursive: true })
    writeFileSync(resolveAutomationsConfigPath(root), JSON.stringify({
      automations: {
        SchedulerTick: [
          { id: 'gh1', name: 'Triage', cron: '0 9 * * *', projectId: shop.id, githubTrigger: { event: 'pr_opened', filters: [], requireWriteAccess: true }, actions: [{ type: 'prompt', prompt: 'Triage it.' }] },
          { id: 'gh2', name: 'Off', cron: '0 9 * * *', projectId: shop.id, enabled: false, githubTrigger: { event: 'push', filters: [], requireWriteAccess: true }, actions: [{ type: 'prompt', prompt: 'x' }] },
        ],
      },
    }))
    const summary = threadsWatchSummary(mine(), now)
    expect(summary.pullRequests).toEqual([{ repo: 'acme/shop', number: 7 }])
    expect(summary.githubTriggers).toEqual([{ repo: 'acme/shop', event: 'pr_opened' }])
    expect(summary.nextRetryAt).toBe(Date.parse('2026-11-30T10:01:00Z'))
  })

  it('the watch summary names the branches of threads whose name does not say so (#2305), a week longer than they are open', () => {
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    const now = Date.parse('2026-11-30T10:00:00Z')
    const docs = join(dir, 'docs')
    thread(shop.slug, { branch: 'nexgile/thread-1a2b3c4d/fix-login' })
    thread(shop.slug, { branch: 'feature/ABC-1-fix', repos: [{ folder: docs, worktree: '/w', branch: 'feature/ABC-1-fix', base: 'origin/main' }, { folder: docs, worktree: '/v', branch: 'nexgile/thread-1a2b3c4d/x', base: 'origin/main' }] })
    thread(shop.slug, { branch: 'feature/just-merged', resolvedAt: '2026-11-24T10:00:00Z' })
    thread(shop.slug, { branch: 'feature/long-merged', resolvedAt: '2026-11-22T10:00:00Z' })
    thread(shop.slug)
    expect(threadsWatchSummary(mine(), now).ownBranches).toEqual([{ folder, branch: 'feature/ABC-1-fix' }, { folder: docs, branch: 'feature/ABC-1-fix' }, { folder, branch: 'feature/just-merged' }])
  })

  it('reads owner/name of origin on GitHub from .git/config, without running Git', () => {
    const write = (url: string) => writeFileSync(join(folder, '.git', 'config'), `[remote "origin"]\n\turl = ${url}\n`)
    write('git@github.com:acme/shop.git')
    expect(githubRepoOfFolder(folder)).toBe('acme/shop')
    write('https://github.example.com/team/app')
    expect(githubRepoOfFolder(folder)).toBe('team/app')
    write('https://gitlab.com/acme/shop.git')
    expect(githubRepoOfFolder(folder)).toBeUndefined()
    writeFileSync(join(folder, '.git', 'config'), '[remote "upstream"]\n\turl = https://github.com/acme/shop.git\n')
    expect(githubRepoOfFolder(folder)).toBeUndefined()
    expect(githubRepoOfFolder(join(dir, 'missing'))).toBeUndefined()
    expect(githubRepoOfFolder(undefined)).toBeUndefined()
  })

  it('the threads a stop cut off, and a thread\'s title for its notification', () => {
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    const at = new Date().toISOString()
    const cut = thread(shop.slug, { title: 'Ship the cart', sessionId: 's1', stopped: { reason: 'app_closed', at } })
    thread(shop.slug, { sessionId: 's2', stopped: { reason: 'person', at } })
    thread(shop.slug, { sessionId: 's3', stopped: { reason: 'cost_limit', at } })
    thread(shop.slug, { sessionId: 's4', stopped: { reason: 'app_closed', at }, resolvedAt: at })
    // Never started (no session): nothing to resume
    thread(shop.slug, { stopped: { reason: 'app_closed', at } })
    expect(appClosedThreadsOf({ workspaceRootPath: root, slug: shop.slug }).map(t => t.id)).toEqual([cut.id])
    expect(threadTitle(workspaceId, shop.slug, cut.id)).toBe('Ship the cart')
    expect(threadTitle(workspaceId, shop.slug, 'thr-none')).toBeUndefined()
    expect(threadTitle('no-such-workspace', shop.slug, cut.id)).toBeUndefined()
  })

  it('why a thread needs the person, for thread.needs_you: an ask is permission, a report\'s question is question, else other', () => {
    const shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    const at = new Date().toISOString()
    const asking = thread(shop.slug, { sessionId: 's1', asks: [{ id: 'req-1', at, kind: 'bash', tool: 'Bash', command: 'npm test' }] })
    const report = { outcome: 'blocked' as const, summary: 'Which greeting?', asked: 'x', did: '', assumed: [], couldNotReach: [], doneWhen: [] }
    const questioned = thread(shop.slug, { sessionId: 's2', lastReport: { at, report: { ...report, question: { text: 'Hello or Hi?', suggestions: ['Hello', 'Hi'] } } } })
    const folderAsk = thread(shop.slug, { sessionId: 's3', lastReport: { at, report } })
    expect(threadNeedsYouReason(workspaceId, shop.slug, asking.id)).toBe('permission')
    expect(threadNeedsYouReason(workspaceId, shop.slug, questioned.id)).toBe('question')
    expect(threadNeedsYouReason(workspaceId, shop.slug, folderAsk.id)).toBe('other')
    expect(threadNeedsYouReason(workspaceId, shop.slug, 'thr-none')).toBeUndefined()
    expect(threadNeedsYouReason('no-such-workspace', shop.slug, asking.id)).toBeUndefined()
  })

  it('scheduled tasks of every workspace, read leniently: a broken matcher is skipped, the rest kept', () => {
    mkdirSync(root, { recursive: true })
    const id = `m${Math.random().toString(36).slice(2, 8)}`
    writeFileSync(resolveAutomationsConfigPath(root), JSON.stringify({
      automations: {
        SchedulerTick: [
          { id: `${id}-a`, name: 'Audit', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata', actions: [{ type: 'prompt', prompt: 'Audit.' }] },
          { id: `${id}-b`, cron: '30 10 30 11 *', runAt: '2026-11-30T10:30:00Z', enabled: false, actions: [{ type: 'prompt', prompt: 'Once.' }] },
          { id: `${id}-c`, cron: 'not a cron', actions: [{ type: 'prompt', prompt: 'Broken.' }] },
        ],
      },
    }))
    const found = scheduledMatchers().filter(m => m.id?.startsWith(id))
    expect(found).toEqual([
      { id: `${id}-a`, name: 'Audit', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' },
      { id: `${id}-b`, cron: '30 10 30 11 *', runAt: '2026-11-30T10:30:00Z', enabled: false },
    ])
    writeFileSync(resolveAutomationsConfigPath(root), '{broken')
    expect(scheduledMatchers().filter(m => m.id?.startsWith(id))).toEqual([])
  })
})
