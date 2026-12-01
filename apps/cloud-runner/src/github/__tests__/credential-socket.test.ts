/**
 * RUN-03's credential socket and `git-credential-nexgile`: a token only for the GitHub host, its protocol and a
 * connected repository; `not_connected` or `bad_request` for everything else (an evil host, `http` outside
 * development and test, a line over 4 KiB, invalid JSON, a slow client, too many connections); one log line per
 * request and never a token in it. The helper prints `quit=1` and the reason on stderr when there is no token.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setLogWriters } from '../../log.ts'
import { NOT_CONNECTED_MESSAGE, startCredentialSocket, type CredentialSocket, type CredentialSource } from '../credential-socket.ts'
import { readGitHubHost, type GitHubHost } from '../host.ts'
import { GitHubAccessError, UNAVAILABLE_MESSAGE, type GitHubAccess } from '../token-broker.ts'

const HELPER = resolve(import.meta.dir, '../../../../../infra/runner/bin/git-credential-nexgile')
const TOKEN = 'ghs_socketTest0123456789abcdefghijklmnop'

const hostOf = (url: string, environment = 'test'): GitHubHost =>
  readGitHubHost(name => ({ GITHUB_API_URL: url, GITHUB_WEB_URL: url } as Record<string, string>)[name], environment, []).github

const access: GitHubAccess = { token: TOKEN, expiresAt: Date.now() + 3_600_000, repositories: ['acme-dev/hello-world'], botLogin: 'nexgile-dev[bot]', commitIdentity: { name: 'b', email: 'b@x' } }

let up = true
const broker: CredentialSource = {
  async get() {
    if (!up) throw new GitHubAccessError(UNAVAILABLE_MESSAGE, 'platform_unavailable')
    return access
  },
  allows: name => name.toLowerCase() === 'acme-dev/hello-world',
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

  test('the helper does nothing for store and erase, and says so when there is no socket', async () => {
    for (const action of ['store', 'erase']) {
      const r = await helper(path, 'protocol=http\nhost=127.0.0.1:4110\nusername=x\npassword=y\n', action)
      expect(r).toMatchObject({ code: 0, stdout: '', stderr: '' })
    }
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
        // The helper sent one request line with the repository, and no credential of its own
        expect(received.join('')).toBe(`${JSON.stringify({ op: 'git', protocol: 'http', host: '127.0.0.1:4110', path: 'acme-dev/hello-world.git' })}\n`)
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
    const { writeFileSync, existsSync } = await import('node:fs')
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
