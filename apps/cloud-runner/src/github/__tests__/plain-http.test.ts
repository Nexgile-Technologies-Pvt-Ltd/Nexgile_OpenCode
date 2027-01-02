/**
 * Git at the platform's own address where that is plain HTTP, as on a machine of a customer (MCH-9): with real Git, the runner's own configuration, its credential helper and the made-up GitHub, which
 * plays the platform. What is refused outside development stays refused: every other plain address, and a submodule's.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { GitTokenCredential } from '@nexgile/platform-client/internal'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { GitHostTokens } from '../../gitlab/host-tokens.ts'
import { setLogWriters } from '../../log.ts'
import type { PlatformApi } from '../../platform-api.ts'
import { Checkouts } from '../checkouts.ts'
import { startCredentialSocket, type CredentialSocket } from '../credential-socket.ts'
import { writeRunnerGitConfig } from '../gitconfig.ts'
import { readGitHubHost } from '../host.ts'
import { gitRuleFor, isHttpAllowed, plainHttpFor } from '../plain-http.ts'

const HERE = 'http://platform.machine.internal:4101'

describe('where Git may speak plain HTTP', () => {
  test('everywhere in development and test; elsewhere at the platform, where its own address is plain', () => {
    for (const environment of ['development', 'test']) expect(plainHttpFor({ environment, platformUrl: HERE })).toBe(true)
    for (const environment of ['staging', 'production']) {
      expect(plainHttpFor({ environment, platformUrl: `${HERE}/` })).toBe(HERE)
      expect(plainHttpFor({ environment, platformUrl: 'https://runners.acme.test' })).toBe(false)
      expect(plainHttpFor({ environment })).toBe(false)
    }
  })

  test('an address is measured by its whole origin', () => {
    expect(isHttpAllowed(HERE, new URL(`${HERE}/api/v1/git-person/1.git`))).toBe(true)
    for (const other of ['http://platform.machine.internal/x.git', 'http://platform.machine.internal:4102/x.git', 'http://platform.machine.internal.evil.test:4101/x.git', 'http://github.com/x.git', 'ssh://platform.machine.internal:4101/x.git']) {
      expect(isHttpAllowed(HERE, new URL(other))).toBe(false)
      expect(isHttpAllowed(false, new URL(other))).toBe(false)
    }
    for (const allow of [true, false, HERE]) expect(isHttpAllowed(allow, new URL('https://github.com/x.git'))).toBe(true)
    expect(isHttpAllowed(true, new URL('ftp://github.com/x.git'))).toBe(false)
    expect([true, HERE, false].map(gitRuleFor)).toEqual(['always', 'user', null])
  })
})

describe.skipIf(process.platform === 'win32')('Git on a machine whose platform is plain', () => {
  const github = readGitHubHost(() => undefined, 'production', []).github
  const helpersDir = resolve(import.meta.dir, '../../../../../infra/runner/bin')
  let dir: string
  let platform: FakeGitHub
  let other: FakeGitHub
  let socket: CredentialSocket
  let hostTokens: GitHostTokens
  let restore: () => void
  let env: NodeJS.ProcessEnv

  const git = async (cwd: string, ...args: string[]) => {
    try {
      const { stdout, stderr } = await promisify(execFile)('git', ['-C', cwd, ...args], { env, encoding: 'utf8' })
      return { ok: true, out: `${stdout}${stderr}`.trim() }
    } catch (err) {
      return { ok: false, out: String((err as { stderr?: string }).stderr).trim() }
    }
  }

  beforeAll(async () => {
    restore = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
    dir = mkdtempSync(join(tmpdir(), 'plain-http-'))
    ;[platform, other] = await Promise.all([startFakeGitHub({ port: 0 }), startFakeGitHub({ port: 0 })])
    const credential = (fake: FakeGitHub): GitTokenCredential => {
      fake.state.createRepository({ owner: 'acme-dev', name: 'plain', template: null, private: true, grant: true })
      const { token } = fake.state.createInstallationToken(1001, ['plain'])
      return { provider: 'generic', host: new URL(fake.webUrl).host, username: 'x-access-token', token, expiresAt: null, repositories: ['acme-dev/plain'], baseUrl: fake.webUrl }
    }
    const credentials = [credential(platform), credential(other)]
    const api: PlatformApi = { baseUrl: platform.webUrl, call: async () => ({ credentials }) as never }
    hostTokens = new GitHostTokens({ api, sessionToken: () => 'nrs_session', allowHttp: platform.webUrl })
    const none = { get: async () => null, current: () => null, allows: () => false, refused: () => false }
    const path = join(dir, 'git.sock')
    socket = await startCredentialSocket({ path, broker: none as never, host: github, allowHttp: platform.webUrl, hostTokens })
    const home = join(dir, 'home')
    mkdirSync(home)
    env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', NEXGILE_GIT_CREDENTIAL_SOCKET: path }
    await hostTokens.forRepository(new URL(platform.webUrl).host, 'acme-dev/plain')
    writeRunnerGitConfig({ homeDir: home, host: github, helpersDir, allowHttp: platform.webUrl, identity: { name: 'Ada', email: 'ada@acme.test' }, extraHosts: hostTokens.current().map(e => ({ webBase: e.webBase, sshHost: e.host })) })
  }, 60_000)

  afterAll(async () => {
    restore()
    await socket?.close()
    await Promise.all([platform?.stop(), other?.stop()])
    rmSync(dir, { recursive: true, force: true })
  })

  const checkoutsFor = (name: string, allowHttp: string | false) => {
    const workspaceRoot = join(dir, name)
    mkdirSync(workspaceRoot)
    const broker = { get: async () => null, current: () => null, allows: () => false, refused: () => false }
    const checkouts = new Checkouts({ workspaceRoot, runnerId: 'runner-1', host: github, broker: broker as never, hostTokens, stateFile: join(dir, `${name}.json`), helpersDir, allowHttp, env: () => env })
    const at = (fake: FakeGitHub, folder: string) => ({ id: `r-${folder}`, provider: 'generic' as const, fullName: 'acme-dev/plain', cloneUrl: `${fake.webUrl}/acme-dev/plain.git`, defaultBranch: 'main', mountPath: join(workspaceRoot, folder) })
    return { checkouts, at, workspaceRoot }
  }

  test('a repository of the platform is checked out, a thread commits and pushes; a plain address of anybody else is neither cloned nor given a token', async () => {
    const { checkouts, at, workspaceRoot } = checkoutsFor('allowed', platform.webUrl)
    checkouts.setRepositories([at(platform, 'ours'), at(other, 'theirs')], 'test')
    await checkouts.sync()
    expect(checkouts.connected('synced').map(c => c.path)).toEqual([join(workspaceRoot, 'ours')])
    expect(existsSync(join(workspaceRoot, 'theirs'))).toBe(false)

    const ours = join(workspaceRoot, 'ours')
    writeFileSync(join(ours, 'new.txt'), 'new\n')
    await git(ours, 'add', '-A')
    expect(await git(ours, 'commit', '-q', '-m', 'a change')).toMatchObject({ ok: true })
    expect(await git(ours, 'push', '-q', 'origin', 'HEAD:refs/heads/thread')).toMatchObject({ ok: true })
    expect((await git(ours, 'ls-remote', 'origin', 'thread')).out).toContain((await git(ours, 'rev-parse', 'HEAD')).out)

    const theirs = await git(ours, 'ls-remote', `${other.webUrl}/acme-dev/plain.git`)
    expect(theirs.ok).toBe(false)
    expect(theirs.out).toContain('not connected to this cloud workspace')
  }, 30_000)

  test('a submodule is not fetched from a plain address, whoever it names', async () => {
    const work = join(dir, 'allowed', 'ours')
    for (const [path, fake] of [['here', platform], ['there', other]] as const) {
      const url = `${fake.webUrl}/acme-dev/plain.git`
      const answer = await git(work, 'submodule', 'add', url, path)
      expect(answer.ok).toBe(false)
      expect(answer.out).toContain("transport 'http' not allowed")
    }
  }, 30_000)

  test('where the platform is not plain, nothing plain is checked out or pushed', async () => {
    const { checkouts, at, workspaceRoot } = checkoutsFor('refused', false)
    checkouts.setRepositories([at(platform, 'ours')], 'test')
    await checkouts.sync()
    expect(existsSync(join(workspaceRoot, 'ours'))).toBe(false)
    const home = join(dir, 'strict')
    mkdirSync(home)
    writeRunnerGitConfig({ homeDir: home, host: github, helpersDir, allowHttp: false })
    expect(readFileSync(join(home, '.gitconfig'), 'utf8')).not.toContain('protocol "http"')
    const answer = await promisify(execFile)('git', ['ls-remote', `${platform.webUrl}/acme-dev/plain.git`], { env: { ...env, HOME: home }, encoding: 'utf8' }).then(() => 'read', err => String(err.stderr))
    expect(answer).toContain("transport 'http' not allowed")
  }, 30_000)
})
