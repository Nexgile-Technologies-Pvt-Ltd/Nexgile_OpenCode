/**
 * Project MCP servers (MCP-03) for the chats of one repository: a thread's worktree uses the sources of the main
 * checkout, and a chat or a workstream's switch that names a source which is merged into another goes on with that.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { approveProjectMcp, listProjectMcpSources } from '@nexgile/shared/mcp-config'
import { createProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { loadSource, loadSourceConfig, saveSourceConfig } from '@nexgile/shared/sources'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { decideProjectMcp, stopProjectMcpWatchers, watchProjectMcp, watchSessionProjectMcp, watchedProjectMcpRoots } from './project-mcp'
import { sourcesForSession } from './source-servers'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', ...args], { cwd, encoding: 'utf8' })

let root: string
let workspace: string
let repo: string
let previousConfigDir: string | undefined
let manager: SessionManager
let sessions: Map<string, ManagedSession>
let events: unknown[]

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-worktrees-')))
  workspace = join(root, 'workspace')
  repo = join(root, 'repo')
  mkdirSync(workspace)
  mkdirSync(repo)
  previousConfigDir = process.env.NEXGILE_CONFIG_DIR
  process.env.NEXGILE_CONFIG_DIR = join(root, 'config')
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs-mcp' } } }))
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'init')
  sessions = new Map()
  events = []
  manager = {
    sessions,
    broadcastSourcesChanged: () => {},
    reloadSourcesForWorkspace: async () => {},
    syncProjectMcp: async () => {},
    persistSession: () => {},
    sendEvent: (event: unknown) => { events.push(event) },
  } as unknown as SessionManager
})

afterEach(() => {
  stopProjectMcpWatchers.call(manager)
  if (previousConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = previousConfigDir
  rmSync(root, { recursive: true, force: true })
})

function session(id: string, workingDirectory: string, enabledSourceSlugs?: string[]): ManagedSession {
  const managed = { id, workspace: { id: 'ws', rootPath: workspace }, workingDirectory, enabledSourceSlugs } as unknown as ManagedSession
  sessions.set(id, managed)
  return managed
}

function worktree(name: string): string {
  const folder = join(root, 'config', 'worktrees', name)
  git(repo, 'worktree', 'add', '-q', '-b', name, folder)
  return folder
}

describe('project MCP servers of a repository with worktrees', () => {
  it('give a thread the server of the main checkout, run in its worktree, and none that is switched off', () => {
    watchProjectMcp.call(manager, 'ws', workspace, repo)
    approveProjectMcp(repo)
    const folder = worktree('thread-1')
    const thread = session('t1', folder)
    watchSessionProjectMcp.call(manager, thread, { enableApproved: true })
    expect(thread.enabledSourceSlugs).toEqual(['docs'])
    expect(listProjectMcpSources(workspace).map(c => c.slug)).toEqual(['docs'])
    expect(sourcesForSession(thread, [loadSource(workspace, 'docs')!]).map(s => s.config.projectMcp!.projectRoot)).toEqual([folder])

    saveSourceConfig(workspace, { ...loadSourceConfig(workspace, 'docs')!, enabled: false })
    const next = session('t2', worktree('thread-2'))
    watchSessionProjectMcp.call(manager, next, { enableApproved: true })
    expect(next.enabledSourceSlugs ?? []).toEqual([])
  })

  it('stop being watched when the worktree is gone', () => {
    const folder = worktree('thread-1')
    watchSessionProjectMcp.call(manager, session('t1', folder))
    expect(watchedProjectMcpRoots.call(manager, workspace).sort()).toEqual([folder, repo].sort())
    git(repo, 'worktree', 'remove', '--force', folder)
    expect(existsSync(folder)).toBe(false)
    const next = worktree('thread-2')
    watchSessionProjectMcp.call(manager, session('t2', next))
    expect(watchedProjectMcpRoots.call(manager, workspace).sort()).toEqual([next, repo].sort())
  })

  it('merge what each worktree had of its own: chats and workstream switches go on with the one that stays', () => {
    watchProjectMcp.call(manager, 'ws', workspace, repo)
    const folder = worktree('thread-1')
    const own = loadSourceConfig(workspace, 'docs')!
    saveSourceConfig(workspace, { ...own, id: 'docs-2_1', slug: 'docs-2', projectMcp: { ...own.projectMcp!, repository: undefined, projectRoot: folder } })
    const project = createProject(workspace, { name: 'Shop', workingDirectory: repo })
    updateProject(workspace, project.slug, { tools: { sources: { switches: { 'docs-2': false } } } })
    const chat = session('t1', folder, ['docs-2', 'other'])
    // The branch no longer declares it
    rmSync(join(folder, '.mcp.json'))
    watchSessionProjectMcp.call(manager, chat)
    expect(listProjectMcpSources(workspace).map(c => c.slug)).toEqual(['docs'])
    expect(chat.enabledSourceSlugs).toEqual(['docs', 'other'])
    expect(events).toContainEqual({ type: 'sources_changed', sessionId: 't1', enabledSourceSlugs: ['docs', 'other'] })
    expect(loadProjectById(workspace, project.id)!.config.tools?.sources?.switches).toMatchObject({ docs: false })
  })

  it('are approved at once, also while one of them never answers', async () => {
    const managed = session('chat', repo)
    manager.reloadSourcesForWorkspace = () => new Promise<void>(() => {})
    const decided = decideProjectMcp.call(manager, 'ws', workspace, repo, 'approve')
    const state = await Promise.race([decided, new Promise<null>(resolve => setTimeout(() => resolve(null), 1_000))])
    expect(state?.status).toBe('approved')
    expect(managed.enabledSourceSlugs).toHaveLength(1)
  })
})
