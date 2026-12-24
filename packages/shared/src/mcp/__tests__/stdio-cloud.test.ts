/**
 * RUN-16 step 5: a stdio MCP server's environment and launch in the cloud.
 *
 * - `stdioServerEnv`: no credential of the blocked list, nothing the runner's command env rule denies
 *   (`NEXGILE_RUNNER_*`, AI connection credentials), the workspace's secrets, then the source's own variables.
 * - A real server (fixtures/mcp-server-env.mjs) reports the names it was started with: through `CraftMcpClient`,
 *   a session-less pool (which goes through the runner's launcher) and `validateStdioMcpConnection`.
 * - With the forced mode on and no launcher, a session-less server does not start.
 * - A client that nobody gave a wrapper (a source's page asks for the server's tools) goes through the launcher too.
 * - A server that a folder's mcp.json declares runs in that folder, so its relative paths are found.
 * - Without a rule, a launcher or the forced mode (the desktop), everything is as before.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CraftMcpClient, stdioServerEnv } from '../client.ts'
import { McpClientPool, serverFolder } from '../mcp-pool.ts'
import { proxyToolName } from '../proxy-tool-name.ts'
import { MCP_NO_LAUNCHER_MESSAGE, SANDBOX_TOOL_CACHE_ENV, withSandboxToolCache } from '../stdio-launch.ts'
import { validateStdioMcpConnection } from '../validation.ts'
import { setCommandEnvRule } from '../../sandbox/command-env.ts'
import { setCommandLauncher, type LaunchRequest } from '../../sandbox/command-launcher.ts'
import { SANDBOX_REQUIRED_ENV } from '../../sandbox/settings.ts'
import { setExtraCommandEnv } from '../../agent/extra-env.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const SERVER = join(HERE, 'fixtures', 'mcp-server-env.mjs')
const RULE = (name: string) => name.startsWith('NEXGILE_RUNNER_') || name === 'ANTHROPIC_AUTH_TOKEN' || name === 'CLAUDE_CODE_OAUTH_TOKEN'

/** Variables this test puts in process.env, as the runner's process would hold them (made-up values). */
const PLANTED: Record<string, string> = {
  NEXGILE_RUNNER_TEST_TOKEN: 'runner-token-value',
  NEXGILE_RUNNER_MODE: 'dev',
  ANTHROPIC_API_KEY: 'provider-key-value',
  ANTHROPIC_AUTH_TOKEN: 'provider-token-value',
  GITHUB_TOKEN: 'github-token-value',
  RUN16_PLAIN: 'plain',
}

let saved: Record<string, string | undefined> = {}

beforeEach(() => {
  saved = {}
  for (const name of [...Object.keys(PLANTED), SANDBOX_REQUIRED_ENV]) saved[name] = process.env[name]
  Object.assign(process.env, PLANTED)
  delete process.env[SANDBOX_REQUIRED_ENV]
})

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  setCommandEnvRule(null)
  setCommandLauncher(null)
  setExtraCommandEnv(null)
})

interface Reported { names: string[]; sandbox: string | null; launched: string | null }

function parse(text: string): Reported {
  return JSON.parse(text) as Reported
}

/** A launcher that adds `NEXGILE_LAUNCHED=1` to the server's environment, so the server shows it was used (no `/usr/bin/env`: it runs on Windows too). */
function recordingLauncher(requests: LaunchRequest[]) {
  setCommandLauncher(async (req) => {
    requests.push(req)
    return { file: req.command, args: [...(req.args ?? [])], env: { ...req.env, NEXGILE_LAUNCHED: '1', NEXGILE_SANDBOX: 'fake' } }
  })
}

describe('stdioServerEnv', () => {
  it('on the desktop: the process environment without the blocked credentials, then the source\'s own variables', () => {
    const env = stdioServerEnv({ SOURCE_TOKEN: 'from-source', RUN16_PLAIN: 'overridden' })
    expect(env.NEXGILE_RUNNER_TEST_TOKEN).toBe('runner-token-value')
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(env.GITHUB_TOKEN).toBeUndefined()
    expect(env.SOURCE_TOKEN).toBe('from-source')
    expect(env.RUN16_PLAIN).toBe('overridden')
  })

  it('in the cloud: nothing the rule denies, the workspace secrets, and the source\'s variables last', () => {
    setCommandEnvRule(RULE)
    setExtraCommandEnv(() => ({ WORKSPACE_SECRET: 'ws', RUN16_PLAIN: 'from-secret' }))
    const env = stdioServerEnv({ RUN16_PLAIN: 'from-source' })
    expect(Object.keys(env).filter(name => name.startsWith('NEXGILE_RUNNER_'))).toEqual([])
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(env.GITHUB_TOKEN).toBeUndefined()
    expect(env.WORKSPACE_SECRET).toBe('ws')
    expect(env.RUN16_PLAIN).toBe('from-source')
    expect(env.PATH).toBe(process.env.PATH!)
  })
})

describe('a stdio server started by the client', () => {
  it('holds no NEXGILE_RUNNER_ variable and no credential in the cloud', async () => {
    setCommandEnvRule(RULE)
    const client = new CraftMcpClient({ transport: 'stdio', command: process.execPath, args: [SERVER], env: { SOURCE_TOKEN: 'from-source' } })
    try {
      const result = await client.callTool('env', {}) as { content: Array<{ text: string }> }
      const reported = parse(result.content[0]!.text)
      expect(reported.names.filter(name => name.startsWith('NEXGILE_RUNNER_'))).toEqual([])
      for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GITHUB_TOKEN']) expect(reported.names).not.toContain(name)
      expect(reported.names).toContain('SOURCE_TOKEN')
      expect(reported.names).toContain('RUN16_PLAIN')
    } finally {
      await client.close()
    }
  }, 20_000)

  it('goes through the runner\'s launcher though the caller named no wrapper, and never starts beside a sandbox that is not there', async () => {
    const requests: LaunchRequest[] = []
    recordingLauncher(requests)
    const client = new CraftMcpClient({ transport: 'stdio', command: process.execPath, args: [SERVER] })
    try {
      const result = await client.callTool('env', {}) as { content: Array<{ text: string }> }
      expect(parse(result.content[0]!.text).launched).toBe('1')
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ purpose: 'mcp', limitsApplied: true })
    } finally {
      await client.close()
    }
    setCommandLauncher(null)
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const refused = new CraftMcpClient({ transport: 'stdio', command: process.execPath, args: [SERVER] })
    await expect(refused.connect()).rejects.toThrow(MCP_NO_LAUNCHER_MESSAGE)
  }, 20_000)

  it('runs in its config\'s folder: a script named from that folder is found, on the desktop and through the launcher', async () => {
    const folder = join(HERE, 'fixtures')
    const config = { transport: 'stdio' as const, command: process.execPath, args: ['mcp-server-env.mjs'], cwd: folder }
    const here = new CraftMcpClient(config)
    expect(await here.listTools()).toHaveLength(1)
    await here.close()

    expect((await validateStdioMcpConnection({ command: process.execPath, args: ['mcp-server-env.mjs'], cwd: folder, timeout: 8000 })).success).toBe(true)

    const requests: LaunchRequest[] = []
    setCommandLauncher(async (req) => {
      requests.push(req)
      return { file: req.command, args: [join(req.cwd, req.args![0]!)], env: req.env }
    })
    const pool = new McpClientPool({ sessionPath: HERE })
    try {
      await pool.connect('envsrc', { type: 'stdio', command: process.execPath, args: ['mcp-server-env.mjs'], cwd: folder })
      expect(requests.map(request => request.cwd)).toEqual([folder])
    } finally {
      await pool.disconnectAll()
    }
  }, 20_000)

  it('that stops says why: the error itself, not the call stack under it', async () => {
    const client = new CraftMcpClient({ transport: 'stdio', command: 'node', args: [join(HERE, 'fixtures', 'no-such-server.mjs')] }, { logSource: 'gone' })
    const error = await client.connect().then(() => null, (caught: Error) => caught.message)
    expect(error).toContain('Cannot find module')
    expect(error).not.toMatch(/^\s+at /m)
  }, 20_000)
})

describe('serverFolder', () => {
  it('is the declaring folder for a session in or below it, and the worktree for a thread in one', () => {
    expect(serverFolder('/repo', '/repo')).toBe('/repo')
    expect(serverFolder('/repo', '/repo/mall-portal')).toBe('/repo')
    expect(serverFolder('/repo', '/worktrees/thread-1')).toBe('/worktrees/thread-1')
    expect(serverFolder('/repo', '/repo-2')).toBe('/repo-2')
    expect(serverFolder('/repo', undefined)).toBe('/repo')
    expect(serverFolder(undefined, '/repo')).toBe('/repo')
  })
})

describe('a session-less pool (Settings, pages)', () => {
  it('starts its server through the runner\'s launcher, which puts no process limits in front', async () => {
    setCommandEnvRule(RULE)
    const requests: LaunchRequest[] = []
    recordingLauncher(requests)
    const pool = new McpClientPool()
    try {
      await pool.connect('envsrc', { type: 'stdio', command: process.execPath, args: [SERVER] })
      const result = await pool.callTool(proxyToolName('envsrc', 'env'), {})
      expect(result.isError).toBe(false)
      const reported = parse(result.content)
      expect(reported.launched).toBe('1')
      expect(reported.names.filter(name => name.startsWith('NEXGILE_RUNNER_'))).toEqual([])
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ command: process.execPath, args: [SERVER], purpose: 'mcp', limitsApplied: true })
      expect(requests[0]!.cwd).toMatch(/nexgile-mcp-/)
    } finally {
      await pool.disconnectAll()
    }
  }, 20_000)

  it('with the forced mode on and no launcher, the server does not start', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const pool = new McpClientPool()
    await expect(pool.connect('envsrc', { type: 'stdio', command: process.execPath, args: [SERVER] })).rejects.toThrow(MCP_NO_LAUNCHER_MESSAGE)
    expect(pool.isConnected('envsrc')).toBe(false)
  }, 20_000)

  it('on the desktop, the server starts as before (no launcher asked)', async () => {
    const pool = new McpClientPool()
    try {
      await pool.connect('envsrc', { type: 'stdio', command: process.execPath, args: [SERVER] })
      const reported = parse((await pool.callTool(proxyToolName('envsrc', 'env'), {})).content)
      expect(reported.launched).toBeNull()
      // The desktop keeps today's environment: the runner-style variable is there, the blocked credentials are not
      expect(reported.names).toContain('NEXGILE_RUNNER_MODE')
      expect(reported.names).not.toContain('ANTHROPIC_API_KEY')
    } finally {
      await pool.disconnectAll()
    }
  }, 20_000)
})

describe('validateStdioMcpConnection (a server\'s test)', () => {
  it('goes through the launcher in the cloud', async () => {
    setCommandEnvRule(RULE)
    const requests: LaunchRequest[] = []
    recordingLauncher(requests)
    const result = await validateStdioMcpConnection({ command: process.execPath, args: [SERVER], timeout: 8000 })
    expect(result.success).toBe(true)
    expect(result.tools).toEqual(['env'])
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ purpose: 'mcp', limitsApplied: true })
    expect(Object.keys(requests[0]!.env).filter(name => name.startsWith('NEXGILE_RUNNER_') || name === 'ANTHROPIC_AUTH_TOKEN')).toEqual([])
    // WEB-16: the sandbox's home is read only, so a tool that installs on first start (uvx, npx) caches under /tmp
    expect(requests[0]!.env).toMatchObject({ XDG_CACHE_HOME: '/tmp/.cache', XDG_DATA_HOME: '/tmp/.local/share', npm_config_cache: '/tmp/.npm' })
  }, 20_000)

  it('refuses to start the server with the forced mode on and no launcher', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const result = await validateStdioMcpConnection({ command: process.execPath, args: [SERVER], timeout: 8000 })
    expect(result.success).toBe(false)
    expect(result.error).toContain(MCP_NO_LAUNCHER_MESSAGE)
  }, 20_000)
})

describe('withSandboxToolCache (WEB-16)', () => {
  it('adds the writable cache folders, and a source\'s own value wins', () => {
    expect(withSandboxToolCache({ A: '1' })).toEqual({ ...SANDBOX_TOOL_CACHE_ENV, A: '1' })
    expect(withSandboxToolCache({ XDG_CACHE_HOME: '/workspace/.cache' }).XDG_CACHE_HOME).toBe('/workspace/.cache')
    expect(Object.values(SANDBOX_TOOL_CACHE_ENV).every(path => path.startsWith('/tmp/'))).toBe(true)
  })
})
