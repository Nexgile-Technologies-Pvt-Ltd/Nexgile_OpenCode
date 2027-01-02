/**
 * The credential socket that is made again at its address (PRQ-6): once sessions have a Git access of their own, no command that
 * began before may ask for our bot's token any more, and the runner itself goes on asking. And what the heartbeat says of the tokens
 * of other Git servers.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { join } from 'node:path'
import type { RunnerConfig } from '../../config.ts'
import { clearReadinessChecks } from '../../health.ts'
import type { PlatformApi } from '../../platform-api.ts'
import { ownGitSocketOf } from '../../sandbox-launcher.ts'
import { startGitHubAccess, type GitHubAccessHandle } from '../access.ts'

const TOKEN = 'ghs_accessTest0123456789abcdefghijklmnop' // gitleaks:allow: a test value, not a secret (OPS-05)

function ask(path: string): Promise<string> {
  return new Promise((resolve) => {
    let data = ''
    const socket = createConnection(path)
    socket.on('connect', () => socket.write('{"op":"gh"}\n'))
    socket.on('data', (chunk) => { data += chunk.toString() })
    socket.on('error', () => resolve('nobody answers'))
    socket.on('close', () => resolve(data))
  })
}

describe.skipIf(process.platform === 'win32')('renewSocket', () => {
  let dir: string
  let path: string
  let github: GitHubAccessHandle
  beforeAll(async () => {
    dir = mkdtempSync('/tmp/ga-')
    path = join(dir, 'git.sock')
    for (const folder of ['home', 'config']) mkdirSync(join(dir, folder))
    const web = 'https://github.com'
    const cfg = {
      environment: 'test', homeDir: join(dir, 'home'), configDir: join(dir, 'config'), workspaceRoot: join(dir, 'workspace'), gitHelpersDir: '/opt/nexgile/bin', gitCredentialSocket: path, runnerId: 'r1', cloneTimeoutMs: 1000, readingCacheBytes: null,
      github: { host: 'github.com', hostname: 'github.com', protocol: 'https:', isDotCom: true, apiBase: 'https://api.github.com', webBase: web },
    } as unknown as RunnerConfig
    const api = { baseUrl: 'http://platform.test', call: async () => ({
      token: TOKEN, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), repositories: ['acme/shop'], installations: [], botLogin: 'nexgile[bot]', commitIdentity: { name: 'nexgile[bot]', email: 'bot@users.noreply.github.com' },
      credentials: [{ provider: 'github', host: 'github.com', username: 'x-access-token', token: TOKEN, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), repositories: ['acme/shop'], baseUrl: web }], unavailable: [],
    }) } as unknown as PlatformApi
    github = await startGitHubAccess({ cfg, api, sessionToken: () => 'nrs_x', registration: { workspace: { kind: 'cowork', name: 'W', repositories: [], repositoriesVersion: 1 } } as never, env: { PATH: '/usr/bin' } })
  })
  afterAll(async () => {
    await github.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  test('the address goes on, and who has the old one gets nothing more', async () => {
    expect(await ask(path)).toContain(TOKEN)
    // as a sandbox that runs already holds it: the file itself, not its name
    const held = join(dir, 'held.sock')
    linkSync(path, held)
    const open: Socket = createConnection(path)
    await new Promise<void>((resolve) => open.once('connect', () => resolve()))
    const closed = new Promise<void>((resolve) => open.once('close', () => resolve()))
    let said = ''
    open.on('data', (chunk) => { said += chunk.toString() })
    open.on('error', () => {})

    await github.renewSocket()
    expect(await ask(path)).toContain(TOKEN)
    expect(await ask(held)).toBe('nobody answers')
    open.write('{"op":"gh"}\n')
    open.end()
    await closed
    expect(said).not.toContain(TOKEN)
    // The end of the old one takes nothing away, also later
    await Bun.sleep(300)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(await ask(path)).toContain(TOKEN)
    expect(github.socket.path).toStartWith(path)
  })

  test('the runner\'s own Git keeps what it holds: the sandbox of a clone that is under way has the socket itself, not its address', async () => {
    const own = ownGitSocketOf(path)
    const held = join(dir, 'held-own.sock')
    linkSync(own, held)
    await github.renewSocket()
    for (const at of [own, held]) expect(await ask(at)).toContain(TOKEN)
    expect(statSync(own).mode & 0o777).toBe(0o600)
    rmSync(held)
  })

  test('who asks while it is made again is always answered: a clone of the runner\'s own may be under way', async () => {
    const helper = new URL('../../../../../infra/runner/bin/git-credential-nexgile', import.meta.url).pathname
    github.broker.setConnected(['acme/shop'])
    let isRenewing = true
    const nobody: string[] = []
    let asked = 0
    const asks = async () => {
      while (isRenewing && nobody.length < 5) {
        const answer = await ask(path)
        asked++
        // Between the connection and its request the old one may end, and the helper asks again
        if (!answer.includes(TOKEN) && !answer.includes('"closed"') && answer !== '') nobody.push(answer)
      }
    }
    const clones = async () => {
      while (isRenewing && nobody.length < 5) {
        const git = Bun.spawn(['bun', '--no-env-file', '--config=/dev/null', helper, 'get'], { stdin: new Blob(['protocol=https\nhost=github.com\npath=acme/shop.git\n\n']), stdout: 'pipe', stderr: 'pipe', env: { ...process.env, NEXGILE_GIT_CREDENTIAL_SOCKET: path } })
        const said = await new Response(git.stdout).text()
        if (!said.includes(`password=${TOKEN}`)) nobody.push(said + await new Response(git.stderr).text())
      }
    }
    const all = Promise.all([asks(), asks(), clones(), clones()])
    // a clone keeps the connection of its helper open for a moment, so the old one does not end at once
    for (let i = 0; i < 12; i++) {
      const held = createConnection(path)
      held.on('error', () => {})
      await new Promise<void>((resolve) => held.once('connect', () => resolve()))
      await github.renewSocket()
      held.destroy()
    }
    isRenewing = false
    await all
    expect(nobody).toEqual([])
    expect(asked).toBeGreaterThan(50)
    expect(readdirSync(dir).filter((name) => name.startsWith('git.sock')).sort()).toEqual(['git.sock', 'git.sock.own'])
  })

  test('the runner\'s stop leaves no socket behind', async () => {
    await github.stop()
    expect(existsSync(path)).toBe(false)
    expect(existsSync(ownGitSocketOf(path))).toBe(false)
  })
})

test.skipIf(process.platform === 'win32')('the heartbeat says that a Git connection has another token: the next call to its server has it (LST)', async () => {
  const dir = mkdtempSync('/tmp/gt-')
  for (const folder of ['home', 'config']) mkdirSync(join(dir, folder))
  let token = 'glpat-old'
  const cfg = {
    environment: 'test', homeDir: join(dir, 'home'), configDir: join(dir, 'config'), workspaceRoot: join(dir, 'workspace'), gitHelpersDir: '/opt/nexgile/bin', gitCredentialSocket: join(dir, 'git.sock'), runnerId: 'r1', cloneTimeoutMs: 1000, readingCacheBytes: null,
    github: { host: 'github.com', hostname: 'github.com', protocol: 'https:', isDotCom: true, apiBase: 'https://api.github.com', webBase: 'https://github.com' },
  } as unknown as RunnerConfig
  const api = { baseUrl: 'http://platform.test', call: async () => ({ credentials: [{ provider: 'gitlab', host: 'git.acme.test', username: 'nexgile', token, expiresAt: null, repositories: ['acme/shop'], baseUrl: 'https://git.acme.test' }] }) } as unknown as PlatformApi
  clearReadinessChecks()
  const github = await startGitHubAccess({ cfg, api, sessionToken: () => 'nrs_x', registration: { workspace: { kind: 'cowork', name: 'W', repositories: [], repositoriesVersion: '1' } } as never, env: { PATH: '/usr/bin' } })
  try {
    const now = async () => (await github.hostTokens.forApi('gitlab', 'https://git.acme.test/api/v4', 'acme/shop'))?.token
    const beat = (gitTokensVersion: string) => github.onHeartbeat({ desiredState: 'running', secretsVersion: '1', repositoriesVersion: '1', protectorKeyId: 'k1', gitTokensVersion })
    beat('gt_1')
    expect(await now()).toBe('glpat-old')
    token = 'glpat-new'
    beat('gt_1')
    expect(await now()).toBe('glpat-old')
    beat('gt_2')
    expect(await now()).toBe('glpat-new')
  } finally {
    await github.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
