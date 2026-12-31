/**
 * The credential socket that is made again at its address (PRQ-6): once sessions have a Git access of their own, no command that
 * began before may ask for our bot's token any more, and the runner itself goes on asking.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { join } from 'node:path'
import type { RunnerConfig } from '../../config.ts'
import type { PlatformApi } from '../../platform-api.ts'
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

  test('the runner\'s stop leaves no socket behind', async () => {
    await github.stop()
    expect(existsSync(path)).toBe(false)
  })
})
