/**
 * RUN-18 on a running runner: Settings > Browser's test accounts and project file through the real guard, core's
 * real handlers, RUN-04's credential store and RUN-01's outbox, in `platform` mode against the fake platform and
 * OPS-01's fake GitHub, whose `acme-dev/hello-world` holds a `.nexgile/browser.json` (staging and production) that
 * RUN-03 clones and RUN-05 trusts, as the issue's "Run the part you change" says.
 *
 * Covers: Settings > Browser reads the checkout's file (the workspace's folder only holds the checkouts); a viewer's
 * `SET_SECRET` and an editor's `APPROVE_PROJECT_FILE` refused with FORBIDDEN_ROLE, the approvals unchanged and no
 * event sent (A1, A3c); an approval refused until the owner trusts the checkout; the owner's approval sends
 * `browser_project_file.approved` with the repository, the path and the content hash, never the file (A3c, C5); a
 * value of 4 KiB + 1 byte (and 4098 bytes of `€`) and a key with a slash refused by `SET_SECRET`, nothing stored and
 * no event, exactly 4 KiB taken (A3d, C1, C2); a saved value lives only inside `credentials.enc`, encrypted, and in no
 * file of the volume, no log line and no event (A2c, C5); a delete sends `browser_secret.deleted` with the key name
 * only, a revocation `browser_project_file.revoked` with the approved hash (C4).
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { startFakeGitHub, type FakeGitHub } from '../../../../infra/dev/fake-github/server.ts'
import { bareRepoPath } from '../../../../infra/dev/fake-github/repos.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun } from './helpers/run-as.ts'
import { runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'
import { storySteps } from './helpers/story.ts'

const REPO = 'acme-dev/hello-world'
const ch = RPC_CHANNELS.browserSettings
const VALUE = 'Run18-Stored-Value-5521'
const SITE = 'staging.run18.example.test'
const EMAIL = 'admin@run18.example.test'
const PROJECT_FILE = JSON.stringify({
  environments: {
    staging: { kind: 'staging', url: `https://${SITE}`, accounts: { admin: { email: EMAIL, password: 'secret:staging-admin' } } },
    production: { kind: 'production', url: 'https://app.run18.example.test', accounts: { admin: { email: EMAIL, password: 'secret:prod-admin' } } },
  },
}, null, 2)

const tool = (command: string, args: string[]) => spawnSync(command, args, { encoding: 'utf8' }).status === 0
const skipReason = process.platform !== 'linux' ? 'Linux only (the runner image)'
  : isRoot() && !canDropRoot() ? 'root cannot drop to the runner\'s user here (no setpriv)'
  : !tool('git', ['--version']) ? 'git is not installed'
  : null
if (skipReason) console.log(`browser-settings-run.test: skipped, ${skipReason}`)

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'safe.directory=*', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

/** Commits `files` on the fake GitHub's `main` of `REPO`. */
function pushToFake(gh: FakeGitHub, files: Record<string, string>): void {
  const work = mkdtempSync(join(tmpdir(), 'run18-push-'))
  try {
    git(work, 'clone', '-q', bareRepoPath(gh.gitRoot, REPO), 'repo')
    const repo = join(work, 'repo')
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true })
      writeFileSync(join(repo, path), content)
    }
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'RUN-18 browser project file')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

async function until<T>(what: string, read: () => T, ok: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = read()
    if (ok(value)) return value
    if (performance.now() > end) throw new Error(`${what}: still ${JSON.stringify(value)?.slice(0, 2_000)}`)
    await Bun.sleep(100)
  }
}

/** Every file under `dir` whose bytes hold `needle`. */
function filesHolding(dir: string, needle: string): string[] {
  const found: string[] = []
  const bytes = Buffer.from(needle)
  const walk = (path: string) => {
    let stat
    try { stat = statSync(path) } catch { return }
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) walk(join(path, name))
    } else if (stat.isFile() && stat.size < 64 * 1024 * 1024) {
      try { if (readFileSync(path).includes(bytes)) found.push(path) } catch { /* unreadable */ }
    }
  }
  walk(dir)
  return found
}

interface ProjectFileInfo { folder: string; exists: boolean; state: string; digest?: string }

describe.skipIf(!!skipReason)('Settings > Browser on a running runner (RUN-18)', () => {
  let gh: FakeGitHub
  let platform: FakePlatform
  let runner: RunnerProcess
  let owner: RpcConn
  let editor: RpcConn
  let viewer: RpcConn
  let wsId = ''
  const ownerSub = randomUUID()
  const editorSub = randomUUID()
  const dirs = runnerDirs()
  const runnerTmp = join(dirs.root, 'tmp')
  const checkout = join(dirs.workspace, ...REPO.split('/'))
  /** The approvals (config.json's `browserProjectApprovals`, a path the agent cannot write). */
  const approvals = () => {
    const path = join(dirs.config, 'config.json')
    return existsSync(path) ? JSON.stringify(JSON.parse(readFileSync(path, 'utf8')).browserProjectApprovals ?? []) : '[]'
  }
  const events = (type: string) => platform.runnerEvents().filter(e => e.type === type)
  const browserEvents = () => platform.runnerEvents().filter(e => e.type.startsWith('browser_'))
  const refusal = (conn: RpcConn, channel: string, ...args: unknown[]) =>
    conn.invoke<unknown>(channel, ...args).then(() => null, (error: Error & { code?: string }) => ({ code: error.code, message: error.message }))
  const projectFile = (conn: RpcConn = viewer) => conn.invoke<ProjectFileInfo>(ch.GET_PROJECT_FILE, wsId)
  // One story on one runner: each step works on what the ones before it left (in any test order, DSK-13)
  const storyIt = storySteps()

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    mkdirSync(runnerTmp, { recursive: true })
    giveToChild(runnerTmp)
    pushToFake(gh, { '.nexgile/browser.json': PROJECT_FILE })
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: () => {},
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    const credentialDir = mkdtempSync(join(tmpdir(), 'run18-cred-'))
    const credential = join(credentialDir, 'runner-credential')
    platform.writeCredentialFile(credential)
    giveToChild(credentialDir)
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        PATH: `${dirname(unprivilegedBun())}${delimiter}${process.env.PATH ?? ''}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credential,
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: gh.webUrl,
        NEXGILE_GIT_CREDENTIAL_SOCKET: join(dirs.root, 'git.sock'),
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        // The outbox sends every 1.5 s instead of 30 s
        NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05',
        TMPDIR: runnerTmp,
      },
    })
    await runner.waitReady(60_000)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    const connect = async (sub: string, role: 'owner' | 'editor' | 'viewer') => {
      const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
      await conn.invoke<unknown>('window:switchWorkspace', wsId)
      return conn
    }
    owner = await connect(ownerSub, 'owner')
    editor = await connect(editorSub, 'editor')
    viewer = await connect(randomUUID(), 'viewer')
  }, 120_000)

  afterAll(async () => {
    for (const conn of [owner, editor, viewer]) await conn?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await gh?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
  })

  storyIt('reads the checkout\'s file, and refuses a viewer\'s SET_SECRET and an editor\'s approval; nothing goes out', async () => {
    const file = await projectFile()
    expect(file.folder).toBe(checkout)
    expect(file.exists).toBe(true)
    expect(file.state).toBe('folder-untrusted')
    expect(file.digest).toMatch(/^[0-9a-f]{64}$/)
    expect((await refusal(viewer, ch.SET_SECRET, 'staging-admin', VALUE))?.code).toBe('FORBIDDEN_ROLE')
    expect((await refusal(editor, ch.APPROVE_PROJECT_FILE, wsId, file.digest))?.code).toBe('FORBIDDEN_ROLE')
    expect((await refusal(editor, ch.REVOKE_PROJECT_FILE, wsId))?.code).toBe('FORBIDDEN_ROLE')
    expect(await viewer.invoke<string[]>(ch.GET_SAVED_SECRETS, ['staging-admin'])).toEqual([])
    expect(approvals()).toBe('[]')
    // The outbox sends every 1.5 s: these calls left nothing for it
    await Bun.sleep(2_000)
    expect(browserEvents()).toEqual([])
  }, 30_000)

  storyIt('the owner approves only a trusted checkout, and the approval sends the repository, path and hash, never the file', async () => {
    const { digest } = await projectFile(owner)
    const untrusted = await refusal(owner, ch.APPROVE_PROJECT_FILE, wsId, digest)
    expect(untrusted?.message).toContain('Trust this folder first')
    expect(approvals()).toBe('[]')

    const head = git(checkout, 'rev-parse', 'HEAD')
    await owner.invoke<unknown>('cloud-workspace:trust-repository', checkout, head)
    expect((await projectFile()).state).toBe('untrusted')
    const approved = await owner.invoke<ProjectFileInfo>(ch.APPROVE_PROJECT_FILE, wsId, digest)
    expect(approved.state).toBe('trusted')
    expect(approvals()).toContain(digest!)
    expect((await projectFile()).state).toBe('trusted')
    const [event] = await until('browser_project_file.approved at the platform', () => events('browser_project_file.approved'), list => list.length > 0)
    expect(event!.userId).toBe(ownerSub)
    expect(event!.data).toEqual({ repository: REPO, path: '.nexgile/browser.json', contentHash: digest })
    const sent = JSON.stringify(platform.runnerEvents())
    for (const part of [SITE, EMAIL, 'secret:staging-admin', 'environments']) expect(sent).not.toContain(part)
    expect(runner.output()).toContain('"event":"browser.project_file"')
  }, 30_000)

  storyIt('SET_SECRET refuses 4 KiB + 1 byte and a key with a slash, storing nothing and sending nothing', async () => {
    const credentials = join(dirs.config, 'credentials.enc')
    const before = existsSync(credentials) ? readFileSync(credentials) : null
    expect((await refusal(editor, ch.SET_SECRET, 'staging-admin', 'x'.repeat(4 * 1024 + 1)))?.message).toContain('A test account\'s value is at most 4 KiB. Nothing was saved.')
    // Bytes of UTF-8, not characters: 1366 × 3 bytes = 4098
    expect((await refusal(editor, ch.SET_SECRET, 'staging-admin', '€'.repeat(1366)))?.message).toContain('at most 4 KiB')
    expect((await refusal(editor, ch.SET_SECRET, 'staging/admin', VALUE))?.message).toContain('without a slash')
    expect((await refusal(editor, ch.SET_SECRET, 'k'.repeat(101), VALUE))?.message).toContain('1 to 100 letters')
    expect(await editor.invoke<string[]>(ch.GET_SAVED_SECRETS, ['staging-admin', 'staging/admin', 'k'.repeat(101)])).toEqual([])
    expect(existsSync(credentials) ? readFileSync(credentials) : null).toEqual(before)
    expect(runner.output()).not.toContain(VALUE)
    await Bun.sleep(2_000)
    expect(events('browser_secret.set')).toEqual([])
    // Exactly 4 KiB, and a key of 100 characters, are taken
    await editor.invoke<unknown>(ch.SET_SECRET, 'k'.repeat(100), 'y'.repeat(4 * 1024))
    expect(await editor.invoke<string[]>(ch.GET_SAVED_SECRETS, ['k'.repeat(100)])).toEqual(['k'.repeat(100)])
    await editor.invoke<unknown>(ch.DELETE_SECRET, 'k'.repeat(100))
  }, 30_000)

  storyIt('a saved value lives only inside credentials.enc, encrypted; the events and logs name the key alone', async () => {
    await editor.invoke<unknown>(ch.SET_SECRET, 'staging-admin', VALUE)
    expect(await viewer.invoke<string[]>(ch.GET_SAVED_SECRETS, ['staging-admin', 'prod-admin'])).toEqual(['staging-admin'])
    expect(existsSync(join(dirs.config, 'credentials.enc'))).toBe(true)
    const [set] = await until('browser_secret.set at the platform', () => events('browser_secret.set').filter(e => e.data.testAccount === 'staging-admin'), list => list.length > 0)
    expect(set!.userId).toBe(editorSub)
    expect(set!.data).toEqual({ testAccount: 'staging-admin' })
    // Not even credentials.enc holds it in the clear; nor the checkout, the config folder or the home folder
    expect(filesHolding(dirs.root, VALUE)).toEqual([])
    expect(runner.output()).not.toContain(VALUE)
    expect(JSON.stringify(platform.runnerEvents())).not.toContain(VALUE)
    expect(runner.output()).toContain('"testAccount":"staging-admin"')
  }, 30_000)

  storyIt('a delete sends browser_secret.deleted with the key name; a revocation browser_project_file.revoked', async () => {
    const { digest } = await projectFile()
    await editor.invoke<unknown>(ch.DELETE_SECRET, 'staging-admin')
    expect(await editor.invoke<string[]>(ch.GET_SAVED_SECRETS, ['staging-admin'])).toEqual([])
    await owner.invoke<unknown>(ch.REVOKE_PROJECT_FILE, wsId)
    expect((await projectFile()).state).toBe('untrusted')
    expect(approvals()).toBe('[]')
    const deleted = await until('browser_secret.deleted at the platform', () => events('browser_secret.deleted').filter(e => e.data.testAccount === 'staging-admin'), list => list.length > 0)
    expect(deleted[0]!.data).toEqual({ testAccount: 'staging-admin' })
    const [revoked] = await until('browser_project_file.revoked at the platform', () => events('browser_project_file.revoked'), list => list.length > 0)
    expect(revoked!.userId).toBe(ownerSub)
    expect(revoked!.data).toEqual({ repository: REPO, path: '.nexgile/browser.json', contentHash: digest })
    expect(filesHolding(dirs.root, VALUE)).toEqual([])
  }, 30_000)
})
