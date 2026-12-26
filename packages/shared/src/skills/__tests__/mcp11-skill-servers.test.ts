/**
 * MCP-11 (#176): servers started by skills.
 *
 * - A skill's mcp.json is read with `${NEXGILE_SKILL_DIR}` filled; its definition hashes alike
 *   whatever the key order.
 * - Loading the skill starts its approved server in that session's pool only; another session's
 *   pool has nothing; a `sync()` of sources keeps it; the session's end takes it off the list.
 * - An unapproved server waits for approval (a folder skill's per folder, as MCP-03); approving
 *   starts it in the session waiting, declining leaves it off; a changed definition asks again.
 * - The skills policy's allowSkillMcp: false and Enable MCP Servers off start nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpClientPool } from '../../mcp/mcp-pool.ts'
import { proxyToolName } from '../../mcp/proxy-tool-name.ts'
import { setManagedSettingsProvider } from '../../managed-settings/runtime.ts'
import { resolveConfigDir } from '../../config/paths.ts'
import { resetMcpServersEnabledCache } from '../../mcp-config/servers-enabled.ts'
import {
  SessionSkillMcp,
  decideSkillMcp,
  fillSkillDir,
  isSkillMcpApproved,
  listSkillMcpServers,
  readSkillMcpFile,
  recordSkillMcpDecision,
  resetSkillMcpRegistryForTests,
  skillMcpApprovalKey,
  skillMcpApprovalsPath,
  skillMcpCommandLine,
  skillMcpDefinitionHash,
  skillMcpEnvNames,
  skillMcpPoolSlug,
  skillMcpScope,
  summarizeSkillMcp,
  type SkillMcpPool,
} from '../skill-mcp.ts'
import type { LoadedSkill } from '../types.ts'
import { claimedSkillMcpServers, hiddenSkillMcpServers, readSkillMcpServers } from '../skill-mcp-claims.ts'
import { loadSkillsFromDir } from '../storage.ts'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../mcp/__tests__/fixtures')

let tmp: string

beforeEach(() => {
  // The real path: on macOS the temp folder is reached through a link (/var is /private/var), on Windows by a short name (RUNNER~1), and a folder approval is keyed by the real path
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'mcp11-')))
  rmSync(skillMcpApprovalsPath(), { force: true })
  resetSkillMcpRegistryForTests()
})

afterEach(() => {
  setManagedSettingsProvider(() => ({}))
  rmSync(tmp, { recursive: true, force: true })
})

/** A skill folder with SKILL.md, the fixture server and an mcp.json that runs it. */
function makeSkill(root: string, name: string, servers: Record<string, unknown> = { echo: { command: 'node', args: ['${NEXGILE_SKILL_DIR}/server.mjs'] } }): string {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: A skill with a server.\n---\n\n# ${name}\n`)
  copyFileSync(join(FIXTURES, 'mcp-server-good.mjs'), join(dir, 'server.mjs'))
  writeFileSync(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: servers }, null, 2))
  return dir
}

function loaded(dir: string, slug: string, source: LoadedSkill['source'] = 'global'): LoadedSkill {
  return { slug, path: dir, source, metadata: { name: slug, description: 'A skill with a server.' }, content: '' } as LoadedSkill
}

function session(pool: SkillMcpPool, sessionId: string, workingDirectory?: string): SessionSkillMcp {
  return new SessionSkillMcp({ sessionId, workspaceRootPath: '/ws', workingDirectory, pool })
}

describe('reading a skill\'s mcp.json', () => {
  it('fills the skill folder in command and args, and hashes the definition whatever the key order', () => {
    const dir = makeSkill(tmp, 'db-tools')
    const file = readSkillMcpFile(dir)!
    expect(file.problem).toBeUndefined()
    expect(file.servers.map(s => s.name)).toEqual(['echo'])
    expect(file.servers[0]!.entry).toEqual({ type: 'stdio', command: 'node', args: [`${dir}/server.mjs`] })
    expect(skillMcpCommandLine(file.servers[0]!.entry)).toBe(`node ${dir}/server.mjs`)
    expect(skillMcpDefinitionHash('a', { command: 'x', args: ['1'] })).toBe(skillMcpDefinitionHash('a', { args: ['1'], command: 'x' }))
    expect(skillMcpDefinitionHash('a', { command: 'x' })).not.toBe(skillMcpDefinitionHash('a', { command: 'y' }))
    // A `$` in the folder is kept as written
    expect(fillSkillDir({ command: '${NEXGILE_SKILL_DIR}/run' }, 'C:\\$Recycle.Bin')).toEqual({ command: 'C:\\$Recycle.Bin/run' })
  })

  it('says what could not be used, and nothing when there is no mcp.json', () => {
    const dir = makeSkill(tmp, 'broken', { good: { command: 'node' }, bad: { url: 'ftp://x' } })
    const file = readSkillMcpFile(dir)!
    expect(file.servers.map(s => s.name)).toEqual(['good'])
    expect(file.problem).toContain('"bad"')
    writeFileSync(join(dir, 'mcp.json'), '{ not json')
    expect(readSkillMcpFile(dir)!.problem).toContain('not valid JSON')
    rmSync(join(dir, 'mcp.json'))
    expect(readSkillMcpFile(dir)).toBeUndefined()
    expect(summarizeSkillMcp(dir)).toBeUndefined()
  })

  it('names the environment variables, never their values; approvals are per machine or per folder', () => {
    expect(skillMcpEnvNames({ command: 'x', env: { API_KEY: 'secret', HOME_DIR: '${env:HOME}' } })).toEqual(['API_KEY', 'HOME_DIR', 'HOME'])
    expect(skillMcpEnvNames({ url: 'https://x', headers: { Authorization: 'Bearer ${env:TOKEN}' } })).toEqual(['TOKEN'])
    expect(skillMcpScope({ source: 'global' })).toBe('global')
    expect(skillMcpScope({ source: 'project' })).toBe('folder')
    expect(skillMcpScope({ source: 'project', nested: { folder: 'apps/web', scope: 'apps-web' } } as never)).toBe('folder')
    expect(skillMcpApprovalKey('global', 'h', '/repo')).toBe('global:h')
    expect(skillMcpApprovalKey('folder', 'h', tmp)).toBe(`folder:folder:${tmp}:h`)
    expect(skillMcpPoolSlug('apps-web:release-notes', 'My Server')).toBe('skill-apps-web-release-notes-my-server')
  })
})

describe('a skill\'s server in a session (AC 1)', () => {
  it('starts in the session that loaded the skill only, survives a sync of sources and leaves with the session', async () => {
    const dir = makeSkill(tmp, 'db-tools')
    const hash = readSkillMcpFile(dir)!.servers[0]!.hash
    recordSkillMcpDecision(skillMcpApprovalKey('global', hash, undefined), true)
    const poolA = new McpClientPool()
    const poolB = new McpClientPool()
    const a = session(poolA, 'session-a')
    session(poolB, 'session-b')
    const slug = skillMcpPoolSlug('db-tools', 'echo')
    try {
      await a.load(loaded(dir, 'db-tools'))
      expect(poolA.isConnected(slug)).toBe(true)
      expect(poolA.isSkillServer(slug)).toBe(true)
      expect(poolA.isProxyTool(proxyToolName(slug, 'echo'))).toBe(true)
      // Only that session: the other session's pool has no such server
      expect(poolB.isConnected(slug)).toBe(false)
      expect(poolB.getConnectedSlugs()).toEqual([])
      // The agent is told, with the tools' names
      expect(a.takeNotes()).toContain(`mcp__${slug}__echo`)
      expect(a.takeNotes()).toBeNull()
      // A sources change (no sources at all) keeps the skill's server
      await poolA.sync({})
      expect(poolA.isConnected(slug)).toBe(true)
      // Settings: running, in session-a
      const [entry] = listSkillMcpServers('/ws')
      expect(entry).toMatchObject({ sessionId: 'session-a', skill: 'db-tools', server: 'echo', state: 'connected', scope: 'global', tools: ['echo'] })
      expect(summarizeSkillMcp(dir)).toEqual({ servers: ['echo'], state: 'running', states: { echo: 'connected' } })
      // A second load does nothing more
      await a.load(loaded(dir, 'db-tools'))
      expect(listSkillMcpServers('/ws')).toHaveLength(1)
      // The session ends: its servers leave the list
      a.dispose()
      expect(listSkillMcpServers('/ws')).toEqual([])
    } finally {
      await poolA.disconnectAll()
      await poolB.disconnectAll()
    }
  }, 30_000)
})

describe('approval (AC 2)', () => {
  it('a folder skill\'s server waits for approval; approving starts it in the session waiting; a changed definition asks again', async () => {
    const folder = join(tmp, 'repo')
    const dir = makeSkill(join(folder, '.nexgile', 'skills'), 'release')
    const pool = new McpClientPool()
    const s = session(pool, 'session-a', folder)
    const slug = skillMcpPoolSlug('release', 'echo')
    try {
      await s.load(loaded(dir, 'release', 'project'))
      expect(pool.isConnected(slug)).toBe(false)
      const [waiting] = listSkillMcpServers('/ws')
      expect(waiting).toMatchObject({ state: 'pending-approval', scope: 'folder', folder, commandLine: `node ${dir}/server.mjs` })
      expect(waiting!.key.startsWith(`folder:folder:${folder}:`)).toBe(true)
      expect(s.takeNotes()).toContain('waits for the person\'s approval')

      // Approve: it starts in the session that waited, and is remembered for that folder
      expect(decideSkillMcp({ key: waiting!.key, approve: true })).toBe(1)
      for (let i = 0; i < 100 && !pool.isConnected(slug); i++) await new Promise(r => setTimeout(r, 50))
      expect(pool.isConnected(slug)).toBe(true)
      expect(listSkillMcpServers('/ws')[0]!.state).toBe('connected')
      expect(isSkillMcpApproved(waiting!.key)).toBe(true)
      // The same skill in another folder is asked about again
      expect(skillMcpApprovalKey('folder', readSkillMcpFile(dir)!.servers[0]!.hash, join(tmp, 'other'))).not.toBe(waiting!.key)
      s.dispose()

      // The definition changes: a new session is asked again
      writeFileSync(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { echo: { command: 'node', args: ['${NEXGILE_SKILL_DIR}/server.mjs', '--verbose'] } } }))
      const pool2 = new McpClientPool()
      const s2 = session(pool2, 'session-b', folder)
      await s2.load(loaded(dir, 'release', 'project'))
      expect(listSkillMcpServers('/ws')[0]).toMatchObject({ sessionId: 'session-b', state: 'pending-approval' })
      // Decline: it stays off, and a later load says so without asking
      decideSkillMcp({ key: listSkillMcpServers('/ws')[0]!.key, approve: false })
      expect(listSkillMcpServers('/ws')[0]!.state).toBe('declined')
      expect(pool2.getConnectedSlugs()).toEqual([])
      s2.dispose()
      await pool2.disconnectAll()
    } finally {
      await pool.disconnectAll()
    }
  }, 30_000)

  it('a server at an address that the network rules refuse says which one and who can allow it; another failure keeps its words', async () => {
    const skill = loaded(makeSkill(tmp, 'far', { far: { url: 'https://far.example/mcp' }, gone: { url: 'https://gone.example/mcp' } }), 'far')
    const pool: SkillMcpPool = {
      addSkillServer: async (slug) => { throw new Error(slug === skillMcpPoolSlug('far', 'far') ? 'Proxy refused to open a tunnel: 403 Forbidden' : 'Server answered 404') },
      removeSkillServer: async () => {},
      getTools: () => [],
    }
    const s = session(pool, 'session-far')
    for (const server of readSkillMcpFile(skill.path)!.servers) recordSkillMcpDecision(skillMcpApprovalKey('global', server.hash, undefined), true)
    await s.load(skill)
    expect(Object.fromEntries(listSkillMcpServers('/ws').map(e => [e.server, [e.state, e.error]]))).toEqual({
      far: ['failed', 'The network rules do not let Nexgile reach far.example. Ask an admin to allow this address.'],
      gone: ['failed', 'Server answered 404'],
    })
    s.dispose()
  })

  it('Settings → Skills has the state of each server: one that runs does not speak for one that failed or was never started', async () => {
    const dir = makeSkill(tmp, 'three', { runs: { command: 'node' }, fails: { url: 'https://far.example/mcp' }, declined: { command: 'deno' } })
    const pool: SkillMcpPool = {
      addSkillServer: async (slug) => { if (slug === skillMcpPoolSlug('three', 'fails')) throw new Error('Server answered 404') },
      removeSkillServer: async () => {},
      getTools: () => [],
    }
    expect(summarizeSkillMcp(dir)).toEqual({ servers: ['runs', 'fails', 'declined'], state: 'idle' })
    for (const server of readSkillMcpFile(dir)!.servers) recordSkillMcpDecision(skillMcpApprovalKey('global', server.hash, undefined), server.name !== 'declined')
    const s = session(pool, 'session-three')
    await s.load(loaded(dir, 'three'))
    expect(summarizeSkillMcp(dir)).toEqual({ servers: ['runs', 'fails', 'declined'], state: 'running', states: { runs: 'connected', fails: 'failed', declined: 'declined' } })
    s.dispose()
  })

  it('the skills policy (allowSkillMcp: false) and Enable MCP Servers off start nothing', async () => {
    const dir = makeSkill(tmp, 'db-tools')
    recordSkillMcpDecision(skillMcpApprovalKey('global', readSkillMcpFile(dir)!.servers[0]!.hash, undefined), true)
    const started: string[] = []
    const fakePool: SkillMcpPool = {
      addSkillServer: async (slug) => { started.push(slug) },
      removeSkillServer: async () => {},
      getTools: () => [],
    }
    setManagedSettingsProvider(() => ({ skillsPolicy: { policy: { allowSkillMcp: false } } }))
    const s1 = session(fakePool, 's1')
    await s1.load(loaded(dir, 'db-tools'))
    expect(started).toEqual([])
    expect(s1.takeNotes()).toContain('turned off by your organisation')
    expect(summarizeSkillMcp(dir)!.state).toBe('policyOff')
    setManagedSettingsProvider(() => ({}))

    const configPath = join(resolveConfigDir(), 'config.json')
    const before = existsSync(configPath) ? readFileSync(configPath, 'utf8') : null
    mkdirSync(resolveConfigDir(), { recursive: true })
    writeFileSync(configPath, JSON.stringify({ ...(before ? JSON.parse(before) : {}), mcpEnabled: false }))
    resetMcpServersEnabledCache()
    try {
      const s2 = session(fakePool, 's2')
      await s2.load(loaded(dir, 'db-tools'))
      expect(started).toEqual([])
      expect(s2.takeNotes()).toContain('MCP is turned off')
    } finally {
      if (before === null) rmSync(configPath, { force: true })
      else writeFileSync(configPath, before)
      resetMcpServersEnabledCache()
    }
  })
})

describe('configured servers a skill claims (`mcp-servers`, AC 3)', () => {
  it('reads a list, or names separated by spaces or commas; anything else is a problem', () => {
    expect(readSkillMcpServers({})).toEqual({})
    expect(readSkillMcpServers({ 'mcp-servers': ['team-db', ' docs ', 'team-db'] })).toEqual({ names: ['team-db', 'docs'] })
    expect(readSkillMcpServers({ 'mcp-servers': 'team-db, docs  wiki' })).toEqual({ names: ['team-db', 'docs', 'wiki'] })
    expect(readSkillMcpServers({ 'mcp-servers': [1] }).problem).toContain('MCP server names')
    expect(readSkillMcpServers({ 'mcp-servers': [] })).toEqual({})
  })

  it('a SKILL.md\'s front matter claims them; a session that loaded none of its skills is not offered them', () => {
    const dir = join(tmp, 'skills')
    mkdirSync(join(dir, 'db-claim'), { recursive: true })
    writeFileSync(join(dir, 'db-claim', 'SKILL.md'), '---\nname: db-claim\ndescription: Query the team database.\nmcp-servers: [team-db]\n---\n')
    const skill = loadSkillsFromDir(dir, 'global').find(item => item.slug === 'db-claim')!
    expect(skill.metadata.mcpServers).toEqual(['team-db'])
    const claimed = claimedSkillMcpServers([skill, loaded(dir, 'other')])
    expect([...claimed]).toEqual(['team-db'])
    expect([...hiddenSkillMcpServers(claimed, new Set())]).toEqual(['team-db'])
    expect([...hiddenSkillMcpServers(claimed, new Set(['team-db']))]).toEqual([])
  })

  it('the skills policy (allowSkillMcp: false) makes `mcp-servers` have no effect', () => {
    const skill = { ...loaded(tmp, 'db-claim'), metadata: { name: 'db-claim', description: 'x', mcpServers: ['team-db'] } } as LoadedSkill
    setManagedSettingsProvider(() => ({ skillsPolicy: { policy: { allowSkillMcp: false } } }))
    expect([...claimedSkillMcpServers([skill])]).toEqual([])
  })
})

