/**
 * RUN-03's credential socket and `git-credential-nexgile`: a token only for the GitHub host, its protocol and a
 * connected repository; `not_connected` or `bad_request` for everything else (an evil host, `http` outside
 * development and test, a line over 4 KiB, invalid JSON, a slow client, too many connections); one log line per
 * request and never a token in it. The helper prints `quit=1` and the reason on stderr when there is no token.
 * RUN-19: a GitLab or generic host gets its own connection's token for its sub-path and projects only, PLT-06's
 * message for a connection marked invalid, and no API token through any op.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setLogWriters } from '../../log.ts'
import { NOT_CONNECTED_MESSAGE, startCredentialSocket, type CredentialAnswer, type CredentialSocket, type CredentialSource } from '../credential-socket.ts'
import { readGitHubHost, type GitHubHost } from '../host.ts'
import { GitHubAccessError, UNAVAILABLE_MESSAGE, type GitHubAccess } from '../token-broker.ts'
import { GitHostTokens } from '../../gitlab/host-tokens.ts'
import type { PlatformApi } from '../../platform-api.ts'

const HELPER = resolve(import.meta.dir, '../../../../../infra/runner/bin/git-credential-nexgile')
const TOKEN = 'ghs_socketTest0123456789abcdefghijklmnop' // gitleaks:allow: a test value, not a secret (OPS-05)

const hostOf = (url: string, environment = 'test'): GitHubHost =>
  readGitHubHost(name => ({ GITHUB_API_URL: url, GITHUB_WEB_URL: url } as Record<string, string>)[name], environment, []).github

const OTHER_TOKEN = `${TOKEN}_of_another_account`
const access: GitHubAccess = { token: TOKEN, expiresAt: Date.now() + 3_600_000, repositories: ['acme-dev/hello-world', 'acme-labs/api'], installations: [{ token: TOKEN, repositories: ['acme-dev/hello-world'] }, { token: OTHER_TOKEN, repositories: ['Acme-Labs/api'] }], botLogin: 'nexgile-dev[bot]', commitIdentity: { name: 'b', email: 'b@x' } }

let up = true
const refused: string[] = []
const broker: CredentialSource = {
  async get() {
    if (!up) throw new GitHubAccessError(UNAVAILABLE_MESSAGE, 'platform_unavailable')
    return access
  },
  allows: name => ['acme-dev/hello-world', 'acme-labs/api'].includes(name.toLowerCase()),
  refused: token => refused.push(token) > 0,
}

// The Git credential socket is a Unix socket that the runner's helper scripts reach by its path. The runner runs in
// its Linux image; Windows has no such socket (a path names no pipe there).
const UNIX_SOCKETS = process.platform !== 'win32'
let dir: string
const lines: string[] = []
let restore: () => void
beforeAll(() => { if (UNIX_SOCKETS) dir = mkdtempSync('/tmp/cs-') })
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => {
  lines.length = 0
  up = true
  refused.length = 0
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => restore())

/** Sends raw bytes and reads the answer line, keeping its side open as the helpers do. */
function ask(path: string, payload: string | Buffer): Promise<Record<string, unknown> | null> {
  return new Promise(resolvePromise => {
    let data = ''
    const socket = createConnection(path)
    socket.on('connect', () => {
      if (payload.length > 0) socket.write(payload)
    })
    socket.on('data', c => { data += c.toString() })
    socket.on('error', () => resolvePromise(null))
    socket.on('close', () => {
      try { resolvePromise(JSON.parse(data.split('\n')[0]!)) } catch { resolvePromise(null) }
    })
  })
}

const git = (req: Record<string, unknown>) => `${JSON.stringify({ op: 'git', ...req })}\n`

/** Runs the real helper with Git's input. */
function helper(path: string, input: string, action = 'get'): Promise<{ code: number | null; stdout: string; stderr: string; ms: number }> {
  return new Promise(done => {
    const started = performance.now()
    const child = spawn(HELPER, [action], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', NEXGILE_GIT_CREDENTIAL_SOCKET: path } })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', c => { stdout += c })
    child.stderr.on('data', c => { stderr += c })
    child.on('close', code => done({ code, stdout, stderr, ms: performance.now() - started }))
    child.stdin.end(input)
  })
}

describe.skipIf(!UNIX_SOCKETS)('credential socket (plain-HTTP fake GitHub, NEXGILE_ENV=test)', () => {
  let socket: CredentialSocket
  let path: string
  beforeAll(async () => {
    path = join(dir, 'a.sock')
    socket = await startCredentialSocket({ path, broker, host: hostOf('http://127.0.0.1:4110'), allowHttp: true, readTimeoutMs: 300, maxConnections: 4 })
  })
  afterAll(() => socket.close())

  test('the socket is mode 0600', () => {
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  test('answers the token for the host with its port and a connected repository', async () => {
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' }))).toEqual({ username: 'x-access-token', password: TOKEN })
    expect(await ask(path, git({ protocol: 'HTTP', host: '127.0.0.1:4110', path: 'Acme-Dev/Hello-World' }))).toEqual({ username: 'x-access-token', password: TOKEN })
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('git.credential_request')
    expect(lines[0]).toContain('"result":"ok"')
    expect(lines[0]).toContain('"repository":"acme-dev/hello-world"')
    expect(lines.join('\n')).not.toContain(TOKEN)
  })

  test("a repository of another GitHub account gets that account's token, never the first one's (RPO-5.1)", async () => {
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4110', path: 'acme-labs/api.git' }))).toEqual({ username: 'x-access-token', password: OTHER_TOKEN })
    expect(await ask(path, `${JSON.stringify({ op: 'gh' })}\n`)).toMatchObject({ token: TOKEN })
  })

  test('refuses another host, repository, port, protocol or path, each with one log line and no token', async () => {
    const refused = [
      { protocol: 'http', host: '127.0.0.1:4110.evil.example', path: 'acme-dev/hello-world.git' },
      { protocol: 'http', host: 'evil.example', path: '127.0.0.1:4110/acme-dev/hello-world.git' },
      { protocol: 'http', host: '127.0.0.1', path: 'acme-dev/hello-world.git' },
      { protocol: 'http', host: '127.0.0.1:4111', path: 'acme-dev/hello-world.git' },
      { protocol: 'https', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' },
      { protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/other.git' },
      { protocol: 'http', host: '127.0.0.1:4110', path: '../config' },
      { protocol: 'http', host: '127.0.0.1:4110' },
    ]
    for (const req of refused) {
      expect(await ask(path, git(req))).toEqual({ error: 'not_connected', message: NOT_CONNECTED_MESSAGE })
    }
    expect(lines).toHaveLength(refused.length)
    expect(lines.every(l => l.includes('"result":"not_connected"'))).toBe(true)
    expect(lines.join('\n')).not.toContain(TOKEN)
  })

  test('a line over 4 KiB, invalid JSON, an unknown op, extra fields, an empty or silent client: bad_request', async () => {
    const big = git({ protocol: 'http', host: '127.0.0.1:4110', path: `acme-dev/hello-world.git${'x'.repeat(4200)}` })
    expect(await ask(path, big)).toEqual({ error: 'bad_request' })
    expect(await ask(path, Buffer.alloc(5000, 0x61))).toEqual({ error: 'bad_request' })
    expect(await ask(path, '{not json\n')).toEqual({ error: 'bad_request' })
    expect(await ask(path, '{"op":"root"}\n')).toEqual({ error: 'bad_request' })
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git', token: 'x' }))).toEqual({ error: 'bad_request' })
    // Says nothing, or half a line, and keeps the connection open: answered after the read timeout.
    for (const payload of ['', '{"op":"g']) {
      const started = performance.now()
      expect(await ask(path, payload)).toEqual({ error: 'bad_request' })
      expect(performance.now() - started).toBeGreaterThanOrEqual(250)
    }
    expect(lines).toHaveLength(7)
    expect(lines.every(l => l.includes('"result":"bad_request"'))).toBe(true)
    expect(lines.join('\n')).not.toContain(TOKEN)
  })

  test('more than the connection limit at once: the extra ones get bad_request', async () => {
    const held: ReturnType<typeof createConnection>[] = []
    for (let i = 0; i < 4; i++) {
      const s = createConnection(path)
      await new Promise(r => s.on('connect', r))
      held.push(s)
    }
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' }))).toEqual({ error: 'bad_request' })
    expect(lines.some(l => l.includes('too_many_connections'))).toBe(true)
    for (const s of held) s.destroy()
    await new Promise(r => setTimeout(r, 50))
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' }))).toEqual({ username: 'x-access-token', password: TOKEN })
  })

  test('gh gets the token and the host; with no token, the broker\'s text', async () => {
    expect(await ask(path, '{"op":"gh"}\n')).toEqual({ token: TOKEN, host: '127.0.0.1:4110', enterprise: true })
    up = false
    expect(await ask(path, '{"op":"gh"}\n')).toEqual({ error: 'unavailable', message: UNAVAILABLE_MESSAGE })
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' }))).toEqual({ error: 'unavailable', message: UNAVAILABLE_MESSAGE })
    expect(lines.join('\n')).not.toContain(TOKEN)
  })

  test('the helper prints the credential for a connected repository (and answers fast)', async () => {
    const times: number[] = []
    for (let i = 0; i < 5; i++) {
      const r = await helper(path, 'protocol=http\nhost=127.0.0.1:4110\npath=acme-dev/hello-world.git\n\n')
      expect(r.code).toBe(0)
      expect(r.stdout).toBe(`username=x-access-token\npassword=${TOKEN}\n`)
      expect(r.stderr).toBe('')
      times.push(r.ms)
    }
    console.log(`git-credential-nexgile get: ${times.map(t => `${Math.round(t)} ms`).join(', ')}`)
  })

  test('the helper prints quit=1 and the reason for a repository that is not connected, and when no token is left', async () => {
    const r = await helper(path, 'protocol=http\nhost=127.0.0.1:4110\npath=acme-dev/other.git\n')
    expect(r.code).toBe(0)
    expect(r.stdout).toBe('quit=1\n')
    expect(r.stderr).toBe(`${NOT_CONNECTED_MESSAGE}\n`)
    up = false
    const down = await helper(path, 'protocol=http\nhost=127.0.0.1:4110\npath=acme-dev/hello-world.git\n')
    expect(down.stdout).toBe('quit=1\n')
    expect(down.stderr).toBe(`${UNAVAILABLE_MESSAGE}\n`)
  })

  test('the helper tells the runner which token the host refused (erase), does nothing for store, and says so when there is no socket', async () => {
    for (const action of ['store', 'erase']) {
      const r = await helper(path, `protocol=http\nhost=127.0.0.1:4110\nusername=x\npassword=${TOKEN}\n`, action)
      expect(r).toMatchObject({ code: 0, stdout: '', stderr: '' })
    }
    expect(refused).toEqual([TOKEN])
    expect(lines.join('\n')).not.toContain(TOKEN)
    // Git also says it of a password it never got from here, and when the runner is gone
    expect(await helper(path, 'protocol=http\nhost=127.0.0.1:4110\n', 'erase')).toMatchObject({ code: 0, stdout: '', stderr: '' })
    expect(await helper(join(dir, 'missing.sock'), 'protocol=http\nhost=127.0.0.1:4110\npassword=x\n', 'erase')).toMatchObject({ code: 0, stdout: '', stderr: '' })
    expect(refused).toEqual([TOKEN])
    const none = await helper(join(dir, 'missing.sock'), 'protocol=http\nhost=127.0.0.1:4110\npath=acme-dev/hello-world.git\n')
    expect(none.stdout).toBe('quit=1\n')
    expect(none.stderr).toContain('credential socket is not running')
  })

  test('the helper prints quit=1 when the socket closes without an answer, answers garbage, or a password with a line break', async () => {
    const input = 'protocol=http\nhost=127.0.0.1:4110\npath=acme-dev/hello-world.git\n\n'
    const answers = ['', 'not json\n', `${JSON.stringify({ username: 'x-access-token', password: 'ghs_a\nprotocol=https' })}\n`]
    for (const answer of answers) {
      const fakePath = join(dir, 'fake.sock')
      const received: string[] = []
      const fake = createServer(conn => {
        conn.on('data', c => {
          received.push(c.toString())
          conn.end(answer)
        })
      })
      await new Promise<void>(r => fake.listen(fakePath, r))
      try {
        const r = await helper(fakePath, input)
        expect(r.code).toBe(0)
        expect(r.stdout).toBe('quit=1\n')
        expect(r.stderr).toContain('the runner did not answer the credential request')
        // The helper sent one request line with the repository, and no credential of its own; and once more when nobody said a
        // word, as when the runner replaces its socket in that moment
        const line = `${JSON.stringify({ op: 'git', protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' })}\n`
        expect(received).toEqual(answer === '' ? [line, line] : [line])
      } finally {
        await new Promise<void>(r => fake.close(() => r()))
        rmSync(fakePath, { force: true })
      }
    }
  })
})

describe.skipIf(!UNIX_SOCKETS)('credential socket (https GitHub, NEXGILE_ENV=staging)', () => {
  test('protocol=http never gets a token outside development and test, even for the right host', async () => {
    const path = join(dir, 'b.sock')
    const socket = await startCredentialSocket({ path, broker, host: hostOf('https://github.com', 'staging'), allowHttp: false })
    try {
      expect(await ask(path, git({ protocol: 'http', host: 'github.com', path: 'acme-dev/hello-world.git' }))).toEqual({ error: 'not_connected', message: NOT_CONNECTED_MESSAGE })
      expect(await ask(path, git({ protocol: 'https', host: 'github.com.evil.example', path: 'acme-dev/hello-world.git' }))).toEqual({ error: 'not_connected', message: NOT_CONNECTED_MESSAGE })
      expect(await ask(path, git({ protocol: 'https', host: 'GitHub.com', path: 'acme-dev/hello-world.git' }))).toEqual({ username: 'x-access-token', password: TOKEN })
      expect(await ask(path, '{"op":"gh"}\n')).toEqual({ token: TOKEN, host: 'github.com', enterprise: false })
    } finally {
      await socket.close()
    }
  })

  test('a stale socket file is replaced; a file that is not a socket is refused', async () => {
    const path = join(dir, 'c.sock')
    // A runner killed with SIGKILL leaves its socket file: made here by a child process that is killed.
    const { existsSync } = await import('node:fs')
    const child = spawn(process.execPath, ['-e', `require('node:net').createServer().listen(${JSON.stringify(path)}, () => console.log('up'))`], { stdio: ['ignore', 'pipe', 'inherit'] })
    await new Promise<void>(r => child.stdout!.once('data', () => r()))
    child.kill('SIGKILL')
    await new Promise(r => child.once('close', r))
    expect(existsSync(path)).toBe(true)
    expect(statSync(path).isSocket()).toBe(true)
    const again = await startCredentialSocket({ path, broker, host: hostOf('https://github.com', 'staging'), allowHttp: false })
    expect(await ask(path, '{"op":"gh"}\n')).toMatchObject({ token: TOKEN })
    await again.close()
    const plain = join(dir, 'plain-file')
    writeFileSync(plain, 'x')
    await expect(startCredentialSocket({ path: plain, broker, host: hostOf('https://github.com', 'staging'), allowHttp: false })).rejects.toThrow('exists and is not a socket')
  })
})

describe.skipIf(!UNIX_SOCKETS)('the socket of a session whose commits stand in a person\'s name (PRQ-6)', () => {
  let socket: CredentialSocket
  let path: string
  let answer: { git: CredentialAnswer | null | Error; gh: CredentialAnswer | null }
  let commits: number
  const asked: unknown[] = []
  beforeAll(async () => {
    path = join(dir, 'p.sock')
    socket = await startCredentialSocket({
      path, broker, host: hostOf('http://127.0.0.1:4110'), allowHttp: true,
      person: {
        async forGit(...question) {
          asked.push(question)
          if (answer.git instanceof Error) throw answer.git
          return answer.git
        },
        forGh: async () => answer.gh,
        commitRefused: async () => { commits++; throw new Error('nobody listens') },
      },
    })
  })
  afterAll(() => socket.close())
  beforeEach(() => {
    answer = { git: null, gh: null }
    commits = 0
    asked.length = 0
  })
  const connected = 'protocol=http\nhost=127.0.0.1:4110\npath=acme-dev/hello-world.git\n\n'
  /** The `gh` of the image, before one that prints what it got. */
  const gh = async () => {
    const run = Bun.spawn([join(HELPER, '../gh'), 'auth', 'status'], { env: { PATH: process.env.PATH, NEXGILE_GIT_CREDENTIAL_SOCKET: path, NEXGILE_REAL_GH: join(ghDir, 'gh-real') }, stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])
    return out + err
  }
  let ghDir: string
  beforeAll(() => {
    ghDir = join(dir, 'gh')
    mkdirSync(ghDir)
    writeFileSync(join(ghDir, 'gh-real'), '#!/bin/sh\necho "token=$GH_TOKEN config=$GH_CONFIG_DIR"\n', { mode: 0o755 })
  })

  test('what holds for the session comes first, and without it what holds for all', async () => {
    answer.git = { username: 'nexgile', password: 'nps_short' }
    expect((await helper(path, 'protocol=HTTP\nhost=App.Nexgile.Test\npath=api/v1/git-person/r1.git\n\n')).stdout).toBe('username=nexgile\npassword=nps_short\n')
    expect(asked).toEqual([['http', 'app.nexgile.test', 'api/v1/git-person/r1.git']])
    answer.git = null
    expect((await helper(path, connected)).stdout).toBe(`username=x-access-token\npassword=${TOKEN}\n`)
  })

  test('what refuses says why, and our bot does not stand in', async () => {
    answer.git = { error: 'unavailable', message: 'Link your GitHub account again (Account, Git accounts).' }
    expect(await helper(path, connected)).toMatchObject({ stdout: 'quit=1\n', stderr: expect.stringContaining('Link your GitHub account again') })
    answer.git = new Error('of the inside')
    const broken = await helper(path, connected)
    expect(broken.stdout).toBe('quit=1\n')
    expect(broken.stderr).not.toContain('of the inside')
    expect(broken.stdout).not.toContain(TOKEN)
  })

  test('gh gets the folder of its settings and no token', async () => {
    answer.gh = { token: 'by-the-runner', host: 'github.com', config: '/run/nexgile/git/abc/gh' }
    expect(await gh()).toBe('token=by-the-runner config=/run/nexgile/git/abc/gh\n')
    answer.gh = { error: 'unavailable', message: 'Link your GitHub account.' }
    expect(await gh()).toContain('Link your GitHub account.')
  })

  test('a hook that refused a commit tells it, and hears nothing', async () => {
    expect(await helper(path, '', 'commit')).toMatchObject({ code: 0, stdout: '', stderr: '' })
    expect(commits).toBe(1)
    expect(await ask(path, '{"op":"commit","path":"x"}\n')).toEqual({ error: 'bad_request' })
    expect(commits).toBe(1)
  })
})

describe.skipIf(!UNIX_SOCKETS)('credential socket: GitLab and generic hosts (RUN-19)', () => {
  const GL_TOKEN = `gl-socket-token-${'k'.repeat(24)}`
  const OTHER_TOKEN = `gl-socket-token-${'m'.repeat(24)}`
  const GENERIC_TOKEN = `generic-socket-token-${'n'.repeat(16)}`
  const INVALID_MESSAGE = 'The access token of the Git connection to gitlab.example.com is not valid: an owner or admin must replace it.'
  let socket: CredentialSocket
  let path: string
  let tokens: GitHostTokens
  const platformDown = { baseUrl: 'http://platform.test', call: async () => { throw new Error('the platform is not asked in this test') } } as PlatformApi

  beforeAll(async () => {
    path = join(dir, 'gl.sock')
    tokens = new GitHostTokens({ api: platformDown, sessionToken: () => 'nrs_x', allowHttp: true })
    tokens.accept({
      credentials: [
        { provider: 'gitlab', host: '127.0.0.1:4111', username: 'nexgile', token: GL_TOKEN, expiresAt: null, repositories: ['acme/platform/api'], baseUrl: 'http://127.0.0.1:4111/gitlab', scopes: ['api'] },
        { provider: 'gitlab', host: '127.0.0.1:4111', username: 'nexgile', token: OTHER_TOKEN, expiresAt: null, repositories: ['acme/other'], baseUrl: 'http://127.0.0.1:4111/gitlab', scopes: ['api'] },
        { provider: 'generic', host: 'git.example.org', username: 'svc-bot', token: GENERIC_TOKEN, expiresAt: null, repositories: ['scm/tools'], baseUrl: 'https://git.example.org' },
      ],
      unavailable: [{ provider: 'gitlab', host: 'gitlab.example.com', repositories: ['team/app'], reason: 'credential_invalid', message: INVALID_MESSAGE }],
    })
    socket = await startCredentialSocket({ path, broker, host: hostOf('http://127.0.0.1:4110'), allowHttp: true, hostTokens: tokens, readTimeoutMs: 300 })
  })
  afterAll(() => socket.close())

  test("answers each connection's own token for its host, sub-path and project; GitHub's host still gets GitHub's", async () => {
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/acme/platform/api.git' }))).toEqual({ username: 'nexgile', password: GL_TOKEN })
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/ACME/Platform/API' }))).toEqual({ username: 'nexgile', password: GL_TOKEN })
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/acme/other.git' }))).toEqual({ username: 'nexgile', password: OTHER_TOKEN })
    expect(await ask(path, git({ protocol: 'https', host: 'git.example.org', path: 'scm/tools.git' }))).toEqual({ username: 'svc-bot', password: GENERIC_TOKEN })
    expect(await ask(path, git({ protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' }))).toEqual({ username: 'x-access-token', password: TOKEN })
    const logged = lines.filter(l => l.includes('git.credential_request'))
    expect(logged).toHaveLength(5)
    expect(logged[0]).toContain('"host":"127.0.0.1:4111","repository":"acme/platform/api","result":"ok"')
    const text = lines.join('\n')
    for (const t of [GL_TOKEN, OTHER_TOKEN, GENERIC_TOKEN, TOKEN]) expect(text).not.toContain(t)
  })

  test("never a token for another project, sub-path, host or port, a GitHub repository on GitLab's host, or a path that climbs", async () => {
    const refused = [
      { protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/acme/platform/web.git' },
      { protocol: 'http', host: '127.0.0.1:4111', path: 'acme/platform/api.git' },
      { protocol: 'http', host: '127.0.0.1:4111', path: 'GitLab/acme/platform/api.git' },
      { protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/acme/platform/../other.git' },
      { protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/acme%2Fplatform/api.git' },
      { protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/acme-dev/hello-world.git' },
      { protocol: 'http', host: '127.0.0.1:4111' },
      { protocol: 'http', host: '127.0.0.1:4112', path: 'gitlab/acme/platform/api.git' },
      { protocol: 'http', host: '127.0.0.1:4111.evil.example', path: 'gitlab/acme/platform/api.git' },
      { protocol: 'https', host: 'git.example.org', path: 'scm/Tools.git' },
      { protocol: 'http', host: 'git.example.org', path: 'scm/tools.git' },
      { protocol: 'https', host: 'gitlab.com', path: 'acme/platform/api.git' },
      { protocol: 'http', host: '127.0.0.1:4110', path: 'acme/platform/api.git' },
    ]
    for (const req of refused) expect(await ask(path, git(req))).toEqual({ error: 'not_connected', message: NOT_CONNECTED_MESSAGE })
    expect(lines.filter(l => l.includes('"result":"not_connected"'))).toHaveLength(refused.length)
  })

  test("a connection PLT-06 marked invalid answers PLT-06's message, which the helper prints", async () => {
    expect(await ask(path, git({ protocol: 'https', host: 'gitlab.example.com', path: 'team/app.git' }))).toEqual({ error: 'unavailable', message: INVALID_MESSAGE })
    const r = await helper(path, 'protocol=https\nhost=gitlab.example.com\npath=team/app.git\n\n')
    expect(r.stdout).toBe('quit=1\n')
    expect(r.stderr).toBe(`${INVALID_MESSAGE}\n`)
    const ok = await helper(path, 'protocol=http\nhost=127.0.0.1:4111\npath=gitlab/acme/platform/api.git\n\n')
    expect(ok.stdout).toBe(`username=nexgile\npassword=${GL_TOKEN}\n`)
  })

  test("what Git says of a token that the host refused reaches the connection it is of, and nobody else's (LST)", async () => {
    const heard: string[] = []
    const p2 = join(dir, 'gl-refused.sock')
    const s2 = await startCredentialSocket({ path: p2, broker: { ...broker, refused: (token: string) => token === TOKEN }, host: hostOf('http://127.0.0.1:4110'), allowHttp: true, hostTokens: { forGit: tokens.forGit.bind(tokens), refused: token => heard.push(token) > 0 } })
    try {
      for (const password of [GL_TOKEN, TOKEN]) expect(await helper(p2, `protocol=http\nhost=127.0.0.1:4111\nusername=nexgile\npassword=${password}\n`, 'erase')).toMatchObject({ code: 0, stdout: '', stderr: '' })
      expect(heard).toEqual([GL_TOKEN])
      expect(lines.join('\n')).not.toContain(GL_TOKEN)
    } finally {
      await s2.close()
    }
  })

  test("no socket hands out a GitLab API token: op api and gh for GitLab's host are refused", async () => {
    expect(await ask(path, `${JSON.stringify({ op: 'api', host: '127.0.0.1:4111', project: 'acme/platform/api' })}\n`)).toEqual({ error: 'bad_request' })
    expect(await ask(path, `${JSON.stringify({ op: 'gh', host: '127.0.0.1:4111' })}\n`)).toEqual({ error: 'bad_request' })
    expect(lines.join('\n')).not.toContain(GL_TOKEN)
  })

  test('a lookup that throws is unavailable, never a token', async () => {
    const p2 = join(dir, 'gl-throw.sock')
    const s2 = await startCredentialSocket({ path: p2, broker, host: hostOf('http://127.0.0.1:4110'), allowHttp: true, hostTokens: { forGit: async () => { throw new Error('boom') } } })
    try {
      expect(await ask(p2, git({ protocol: 'http', host: '127.0.0.1:4111', path: 'gitlab/acme/platform/api.git' }))).toEqual({ error: 'unavailable', message: UNAVAILABLE_MESSAGE })
    } finally {
      await s2.close()
    }
  })
})
