/**
 * RUN-04 on a running runner: the real runner in `platform` mode (`NEXGILE_ENV=test`) against the fake
 * platform's `register`, `protector-key`, `secrets` and `heartbeat` answers, on a temporary folder as
 * `NEXGILE_RUNNER_DATA_DIR`, with `NEXGILE_RUNNER_TEST_TIME_SCALE` so the volume's 30/90/120/10 s and the
 * 60 s key deadline take a twentieth of that.
 *
 * The credential store: a saved key under the cloud protector (header, version byte, key id, no key
 * text in any file), read back after a restart (a chat on it), a key set without the file's key, a
 * rotation at start and while running, a file copied into another workspace's volume, a cut file and a
 * flipped tag. The workspace secrets: a session's Bash command has them, the runner's environment
 * does not, the connection keeps its own key, and a removed secret is gone for the next command once
 * a heartbeat passed while a command started before keeps it. The volume: another workspace's volume,
 * a held lease, two runners at once, `kill -9`, the key endpoint down, a full disk, dev mode.
 *
 * The chats use the desktop end-to-end tests' fake OpenAI-compatible model (a Pi session); the Bash
 * commands print secrets base64-encoded, so the session's transcript under the data folder holds no
 * secret as written and the scan for it stays meaningful.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { formatHit, scanVolume } from '../../scripts/scan-volume.ts'
import { readCredentialKeyId } from '../secret-protector.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { newDataKey, startFakePlatform, TEST_DATA_KEY, type FakePlatform, type FakePlatformOptions } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs as newRunnerDirs, runnerMustExit, spawnRunner, type RunnerDirs, type RunnerProcess, runnerEvents } from './helpers/runner-process.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'
const SCALE = 0.05
/** The lease's 90 s expiry plus one 10 s poll, scaled (the issue's bound for a takeover after kill -9). */
const TAKEOVER_BOUND_MS = 100_000 * SCALE

const ANTHROPIC_KEY = `sk-ant-api03-run04${randomBytes(24).toString('base64url')}AA`
const CONNECTION_KEY = `sk-run04-connection-${randomBytes(12).toString('hex')}`
const SECRET_VALUE = 'run04-secret-value-1234'
const FROM_SECRET = 'from-secret'
/** A platform value (`platformEnv`, #406): the engine's only, never a command's */
const PLATFORM_VALUE = 'platform-oauth-secret-5678'
const FAKE_MODEL = 'fake-model'

/** Every temporary folder this file makes, removed when it ends (each volume is about 20 MB). */
const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
function runnerDirs(): RunnerDirs {
  const dirs = newRunnerDirs()
  made.push(dirs.root)
  return dirs
}

/** The runner's temporary folder, outside the volume (on a runner /tmp is not where /data is). */
const RUNNER_TMP = tempDir('runner-tmp-')
giveToChild(RUNNER_TMP)

/** Lines of one log event, parsed. */
/** The values of every `event` line of the runner's JSON output (RUN-12). */
function events(output: string, event: string): Array<Record<string, unknown>> {
  return runnerEvents(output, event)
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const st = statSync(path, { throwIfNoEntry: false })
    if (!st) continue
    if (st.isDirectory()) walk(path, out)
    else if (st.isFile()) out.push(path)
  }
  return out
}

/** `find <dir> -type f -exec sha256sum {} +`, sorted by path. */
function sha256List(dir: string): string[] {
  return walk(dir).sort().map(f => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${relative(dir, f)}`)
}

/**
 * The files under `dir` whose bytes contain `text` (`grep -rl`). A file gone since the listing is skipped: a
 * running runner renames its `.lease.tmp-<pid>` to `.lease` at each refresh (1 run of 13 failed on it, DSK-13).
 */
function filesHolding(dir: string, text: string): string[] {
  const needle = Buffer.from(text)
  const holds = (file: string) => {
    try {
      return readFileSync(file).includes(needle)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }
  return walk(dir).filter(holds).map(f => relative(dir, f))
}

const aside = (dirs: RunnerDirs) => readdirSync(dirs.config).filter(n => n.startsWith('credentials.enc.'))
const credentialsFile = (dirs: RunnerDirs) => join(dirs.config, 'credentials.enc')

/** A fake platform that makes a new bootstrap token after each register, as PLT-07 does for each start. */
function platformFor(opts: FakePlatformOptions = {}): Promise<FakePlatform> {
  return startFakePlatform({ onBootstrapReissued: () => {}, ...opts })
}

/** Where its sockets lie, and for as long as it runs what its commands need of secrets: outside the volume, as /run and /tmp of the image are. */
function socketFor(): string {
  const dir = tempDir('runner-run-')
  giveToChild(dir)
  return join(dir, 'git.sock')
}

/** The bootstrap token for the next start, in a folder outside the volume (the runner deletes the file). */
function credentialFor(platform: FakePlatform): string {
  const dir = tempDir('runner-cred-')
  const file = join(dir, 'runner-credential')
  platform.writeCredentialFile(file)
  giveToChild(dir)
  return file
}

function platformEnv(platform: FakePlatform, scale = SCALE): Record<string, string> {
  return {
    NEXGILE_WORKSPACE_ID: platform.workspaceId,
    NEXGILE_RUNNER_ID: platform.runnerId,
    NEXGILE_PLATFORM_URL: platform.url,
    NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
    NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
    NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFor(platform),
    NEXGILE_RUNNER_TEST_TIME_SCALE: String(scale),
    TMPDIR: RUNNER_TMP,
    NEXGILE_GIT_CREDENTIAL_SOCKET: socketFor(),
  }
}

/** RUN-11: the fake model's address, which the runner's provider setup accepts only when listed (set once it is up). */
let fakeModelEnv: Record<string, string> = {}

function startRunner(platform: FakePlatform, dirs: RunnerDirs, env: Record<string, string> = {}): Promise<RunnerProcess> {
  return spawnRunner({ mode: 'platform', dirs, unprivileged: true, env: { ...platformEnv(platform), ...fakeModelEnv, ...env } })
}

/** Waits until `/ready` answers 503 failing exactly `failing` (the engine is up, only those checks fail). */
async function waitFailing(runner: RunnerProcess, failing: string[], timeoutMs = 30_000): Promise<void> {
  const end = performance.now() + timeoutMs
  let last: unknown = null
  for (;;) {
    const r = await runner.ready()
    last = r
    if (r?.status === 503 && JSON.stringify((r.body as { failing?: string[] }).failing) === JSON.stringify(failing)) return
    if (runner.proc.exitCode !== null) throw new Error(`runner exited (${runner.proc.exitCode}):\n${runner.output().slice(-3000)}`)
    if (performance.now() > end) throw new Error(`/ready never failed ${failing.join(',')} only (${JSON.stringify(last)}):\n${runner.output().slice(-3000)}`)
    await Bun.sleep(50)
  }
}

/** Waits for a process's exit, killing it after `timeoutMs`; the code and the milliseconds since `since`. */
async function exitOf(runner: RunnerProcess, timeoutMs: number, since = runner.startedAt): Promise<{ code: number; ms: number }> {
  const timer = setTimeout(() => runner.proc.kill('SIGKILL'), timeoutMs)
  const code = await runner.exited
  clearTimeout(timer)
  return { code, ms: performance.now() - since }
}

async function connect(platform: FakePlatform, runner: RunnerProcess, role: 'owner' | 'editor' | 'viewer' = 'owner'): Promise<{ conn: RpcConn; wsId: string }> {
  const wsId = String(events(runner.output(), 'runner.engine_workspace').at(-1)?.id)
  const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role }), { workspaceId: wsId })
  await conn.invoke('window:switchWorkspace', wsId)
  return { conn, wsId }
}

/** Sends a message and waits for the session's `complete` event. */
async function runTurn(conn: RpcConn, sessionId: string, text: string, timeoutMs = 90_000): Promise<void> {
  const from = conn.events.length
  await conn.invoke('sessions:sendMessage', sessionId, text)
  await waitComplete(conn, sessionId, from, timeoutMs)
}

async function waitComplete(conn: RpcConn, sessionId: string, from: number, timeoutMs = 90_000): Promise<void> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const seen = conn.events.slice(from)
      .filter(e => e.channel === 'session:event')
      .map(e => e.args?.[0] as { type?: string; sessionId?: string; message?: string } | undefined)
      .filter(e => e?.sessionId === sessionId)
    if (seen.some(e => e?.type === 'complete')) return
    if (performance.now() > end) throw new Error(`no complete for ${sessionId}: ${seen.map(e => e?.type).join(',')}`)
    await Bun.sleep(50)
  }
}

/** The digests between `<tag>:` and `:END` in the tool results of the fake model's requests. */
function printed(llm: FakeLlmServer, tag: string): string[] {
  const out: string[] = []
  const pattern = new RegExp(`${tag}:([0-9a-f]{64}):END`, 'g')
  for (const r of llm.requests) {
    for (const text of toolResultTexts(r.body)) {
      for (const m of text.matchAll(pattern)) out.push(m[1]!)
    }
  }
  return [...new Set(out)]
}

/** A value as `printVar` prints it. */
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
/**
 * The sessions here work in their own session folder: since RUN-03 a new session starts in the checkouts folder
 * (`NEXGILE_WORKSPACE_ROOT`), which is not trusted until RUN-05, so its commands would ask first.
 */
const FAKE_SESSION = { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' } as const

/** A Bash command that prints the variable's digest between `<tag>:` and `:END`: its value, also in base64, stays hidden from the model. */
const printVar = (tag: string, name: string) => `printf '${tag}:%s:END\\n' "$(printf %s "$${name}" | sha256sum | cut -c1-64)"`

/** `fn` run at most once: every caller gets the same promise. */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let run: Promise<T> | null = null
  return () => (run ??= fn())
}
/** The most the story's three steps take (their timeouts), for a test that runs them first. */
const STORY_MS = 360_000

describe.skipIf(!platformModeRunnable)('the credential store and the workspace secrets on a running runner (RUN-04)', () => {
  let platform: FakePlatform
  let llm: FakeLlmServer
  let runner: RunnerProcess | null = null
  const dirs = runnerDirs()

  beforeAll(async () => {
    platform = await platformFor({ heartbeatSeconds: 30 })
    platform.setSecrets({ DEPLOY_TOKEN: SECRET_VALUE, ANTHROPIC_API_KEY: FROM_SECRET }, '1', { SLACK_OAUTH_CLIENT_SECRET: PLATFORM_VALUE })
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: toolCallsOnPrompt({
        // Runs while the secrets change: started with version 1, it still prints DEPLOY_TOKEN
        RUN04_LONG: [{ name: 'bash', arguments: { command: `sleep 6; ${printVar('LONG', 'DEPLOY_TOKEN')}; ${printVar('LONGKEY', 'ANTHROPIC_API_KEY')}; ${printVar('PLATFORM', 'SLACK_OAUTH_CLIENT_SECRET')}` } }],
        RUN04_NOW: [{ name: 'bash', arguments: { command: `${printVar('NOW', 'DEPLOY_TOKEN')}; ${printVar('OTHER', 'OTHER')}` } }],
      }),
    })
    fakeModelEnv = devEndpointEnv(llm.baseUrl)
  }, 30_000)

  afterAll(async () => {
    fakeModelEnv = {}
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
  })
  /** A test that failed may have left its runner running on the volume the next test starts on. */
  const stopLeftover = async () => {
    if (runner && runner.proc.exitCode === null) await runner.stop()
  }

  // The first three tests are one story on one volume: a first start, Bash commands with the secrets, a
  // restart. `bun test --randomize` runs the tests in any order, so each asks for the steps before it, which
  // run once, and the tests after the story start on the volume as the restart left it (DSK-13).
  const storyEnd = tempDir('runner-story-end-')
  const fromStoryEnd = async () => {
    await restart()
    await stopLeftover()
    for (const name of readdirSync(dirs.root)) rmSync(join(dirs.root, name), { recursive: true, force: true })
    expect(spawnSync('cp', ['-a', `${storyEnd}/.`, dirs.root]).status).toBe(0)
    platform.setDataKeys(TEST_DATA_KEY)
  }

  const firstStart = once(async () => {
    runner = await startRunner(platform, dirs)
    await runner.waitReady(30_000)
    const identity = JSON.parse(readFileSync(join(dirs.root, '.nexgile-volume.json'), 'utf8'))
    expect(identity).toMatchObject({ formatVersion: 1, workspaceId: platform.workspaceId })
    expect(statSync(join(dirs.root, '.nexgile-volume.json')).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(join(dirs.root, '.lease'), 'utf8'))).toMatchObject({ runnerId: platform.runnerId })
    expect(events(runner.output(), 'volume.claim')).toEqual([expect.objectContaining({ result: 'first_start', workspaceId: platform.workspaceId })])
    expect(events(runner.output(), 'data_key.fetch')).toEqual([expect.objectContaining({ result: 'ok', keyId: TEST_DATA_KEY.keyId, attempt: 1 })])

    const { conn } = await connect(platform, runner)
    expect(await conn.invoke<unknown>('privacy:getCredentialStorage')).toEqual({ mode: 'os-keychain', store: 'nexgile-cloud' })
    await conn.invoke('LLM_Connection:save', { slug: 'anthropic-run04', name: 'Anthropic', providerType: 'anthropic', authType: 'api_key', createdAt: Date.now() })
    expect(await conn.invoke<unknown>('settings:setupLlmConnection', { slug: 'anthropic-run04', credential: ANTHROPIC_KEY })).toEqual({ success: true })

    const file = readFileSync(credentialsFile(dirs))
    expect(file.subarray(0, 8).toString('latin1')).toBe('CRAFT01\0')
    expect(file.readUInt32LE(8) & 1).toBe(1) // FLAG_OS_PROTECTED
    expect(file[64]).toBe(1) // the protector's version byte
    expect(file.subarray(66, 66 + file[65]!).toString('latin1')).toBe(TEST_DATA_KEY.keyId)
    expect(readCredentialKeyId(credentialsFile(dirs))).toBe(TEST_DATA_KEY.keyId)
    expect(filesHolding(dirs.root, ANTHROPIC_KEY)).toEqual([])
    expect(runner.output()).not.toContain(ANTHROPIC_KEY)
    await conn.close()
  })
  it('a first start on an empty volume writes its identity and lease; a saved key is under the cloud protector and in no file as text', () => firstStart(), 60_000)

  const bashWithSecrets = once(async () => {
    await firstStart()
    const { conn, wsId } = await connect(platform, runner!)
    // An OpenAI-compatible connection on the fake model, its key in the same store
    await conn.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: CONNECTION_KEY, baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await conn.invoke('LLM_Connection:setDefault', 'fake-llm')

    // The runner's own environment: neither its process.env (what a command it starts inherits) nor what it started with
    const names = await conn.invoke<string[]>('test:childEnvNames')
    expect(names).not.toContain('DEPLOY_TOKEN')
    if (isRoot()) expect(readFileSync(`/proc/${runner!.proc.pid}/environ`, 'latin1')).not.toContain('DEPLOY_TOKEN')

    // Session A runs a 6 s command; the secrets change to version 2 while it runs
    const a = await conn.invoke<{ id: string }>('sessions:create', wsId, FAKE_SESSION)
    const from = conn.events.length
    await conn.invoke('sessions:sendMessage', a.id, 'RUN04_LONG please')
    const called = performance.now() + 60_000
    while (!llm.requests.some(r => Array.isArray(r.body?.tools) && JSON.stringify(r.body).includes('RUN04_LONG'))) {
      if (performance.now() > called) throw new Error(`the model was never asked:\n${runner!.output().slice(-3000)}`)
      await Bun.sleep(50)
    }
    await Bun.sleep(300)
    const beats = platform.heartbeats().length
    platform.setSecrets({ OTHER: 'other-value' }, '2')
    await runner!.waitForEvent('secrets.fetch', f => f.result === 'ok' && f.version === '2', 10_000)
    expect(platform.heartbeats().length).toBeGreaterThan(beats)
    await waitComplete(conn, a.id, from)

    // Started with version 1: DEPLOY_TOKEN as given, and not the secret's ANTHROPIC_API_KEY
    expect(printed(llm, 'LONG')).toEqual([digest(SECRET_VALUE)])
    expect(printed(llm, 'LONGKEY')).toHaveLength(1)
    expect(printed(llm, 'LONGKEY')).not.toContain(digest(FROM_SECRET))
    // The platform's own value reached the runner but not the command
    expect(printed(llm, 'PLATFORM')).toEqual([digest('')])
    expect(events(runner!.output(), 'secrets.fetch')).toContainEqual(expect.objectContaining({ result: 'ok', version: '1', platformNames: 1 }))
    // Every request of the agent went with the connection's key; `from-secret` reached the model nowhere
    const agentRequests = llm.requests.filter(r => r.method === 'POST' && r.url.endsWith('/chat/completions'))
    expect(agentRequests.length).toBeGreaterThan(0)
    for (const r of agentRequests) expect(r.headers.authorization).toBe(`Bearer ${CONNECTION_KEY}`)
    expect(JSON.stringify(llm.requests)).not.toContain(FROM_SECRET)
    expect(events(runner!.output(), 'secrets.name_skipped')).toEqual([{ name: 'ANTHROPIC_API_KEY', version: '1', reason: 'the AI connection sets this variable' }])

    // After version 2: the same session's next command, and a new session's, have OTHER and no DEPLOY_TOKEN
    await runTurn(conn, a.id, 'RUN04_NOW in A')
    const b = await conn.invoke<{ id: string }>('sessions:create', wsId, FAKE_SESSION)
    await runTurn(conn, b.id, 'RUN04_NOW in B')
    expect(printed(llm, 'NOW')).toEqual([digest('')])
    expect(printed(llm, 'OTHER')).toEqual([digest('other-value')])

    // No file under the volume and no log line holds the value
    expect(filesHolding(dirs.root, SECRET_VALUE)).toEqual([])
    expect(filesHolding(RUNNER_TMP, SECRET_VALUE)).toEqual([])
    expect(runner!.output()).not.toContain(SECRET_VALUE)
    expect(filesHolding(dirs.root, PLATFORM_VALUE)).toEqual([])
    expect(runner!.output()).not.toContain(PLATFORM_VALUE)
    expect(JSON.stringify(llm.requests)).not.toContain(PLATFORM_VALUE)
    expect(filesHolding(dirs.root, CONNECTION_KEY)).toEqual([])
    await conn.close()
  })
  it('a session\'s Bash command has the workspace secrets; the runner\'s environment does not; the connection keeps its own key', () => bashWithSecrets(), 240_000)

  const restart = once(async () => {
    await bashWithSecrets()
    expect(await runner!.stop()).toBe(0)
    expect(existsSync(join(dirs.root, '.lease'))).toBe(false)
    expect(filesHolding(dirs.root, SECRET_VALUE)).toEqual([])
    const before = llm.requests.length

    runner = await startRunner(platform, dirs)
    await runner.waitReady(30_000)
    expect(events(runner.output(), 'volume.claim')).toEqual([expect.objectContaining({ result: 'ok' })])
    const { conn, wsId } = await connect(platform, runner)
    const slugs = (await conn.invoke<Array<{ slug: string }>>('LLM_Connection:list')).map(c => c.slug)
    expect(slugs).toEqual(expect.arrayContaining(['anthropic-run04', 'fake-llm']))
    const s = await conn.invoke<{ id: string }>('sessions:create', wsId, FAKE_SESSION)
    await runTurn(conn, s.id, 'hello after the restart')
    const after = llm.requests.slice(before).filter(r => r.url.endsWith('/chat/completions'))
    expect(after.length).toBeGreaterThan(0)
    for (const r of after) expect(r.headers.authorization).toBe(`Bearer ${CONNECTION_KEY}`)
    // Step 8's scan after the whole flow (keys saved, chats with Bash commands, a restart): nothing in the clear
    const scan = scanVolume(dirs.root, [ANTHROPIC_KEY, CONNECTION_KEY, SECRET_VALUE])
    expect(scan.hits.map(formatHit)).toEqual([])
    expect(scan.skipped).toEqual(['config/credentials.enc'])
    console.log(`[credentials-boot] scan-volume: ${scan.files} files (${scan.bytes} bytes), ${scan.hits.length} hits, skipped ${scan.skipped.join(', ')}${scan.tooLarge.length ? `, too large ${scan.tooLarge.map(f => f.path).join(', ')}` : ''}`)
    // The heartbeat reports the file's key id
    const end = performance.now() + 10_000
    while (!platform.heartbeats().some(h => h.credentialKeyId === TEST_DATA_KEY.keyId) && performance.now() < end) await Bun.sleep(50)
    expect(platform.heartbeats().at(-1)?.credentialKeyId).toBe(TEST_DATA_KEY.keyId)
    await conn.close()
    expect(await runner.stop()).toBe(0)
    expect(spawnSync('cp', ['-a', `${dirs.root}/.`, storyEnd]).status).toBe(0)
  })
  it('stops releasing the lease; a restart with the same keys reads the keys back and a chat on them works', () => restart(), STORY_MS)

  it('a key set without the file\'s key id: not ready with credentials failing, the file kept as it is', async () => {
    await fromStoryEnd()
    const before = readFileSync(credentialsFile(dirs))
    platform.setDataKeys(newDataKey(9))
    try {
      runner = await startRunner(platform, dirs)
      await waitFailing(runner, ['credentials'])
      await Bun.sleep(500)
      expect((await runner.ready())?.status).toBe(503)
      expect(events(runner.output(), 'credentials.locked')).toEqual([expect.objectContaining({ reason: 'key-unavailable', fileKeyId: TEST_DATA_KEY.keyId })])
      expect(readFileSync(credentialsFile(dirs)).equals(before)).toBe(true)
      expect(aside(dirs)).toEqual([])
      expect(await runner.stop()).toBe(0)
      expect(readFileSync(credentialsFile(dirs)).equals(before)).toBe(true)
    } finally {
      platform.setDataKeys(TEST_DATA_KEY)
    }
  }, STORY_MS + 60_000)

  it('a rotation: the first start re-encrypts with the new key, the heartbeat reports it, a start with only the new key works; a rotation while running too', async () => {
    await fromStoryEnd()
    const next = platform.rotateDataKey()
    runner = await startRunner(platform, dirs)
    await runner.waitReady(30_000)
    expect(events(runner.output(), 'credentials.reencrypted')).toEqual([{ from: TEST_DATA_KEY.keyId, to: next.keyId, message: `credentials re-encrypted from ${TEST_DATA_KEY.keyId} to ${next.keyId}` }])
    expect(readCredentialKeyId(credentialsFile(dirs))).toBe(next.keyId)
    let end = performance.now() + 10_000
    while (platform.heartbeats().at(-1)?.credentialKeyId !== next.keyId && performance.now() < end) await Bun.sleep(50)
    expect(platform.heartbeats().at(-1)?.credentialKeyId).toBe(next.keyId)
    expect(await runner.stop()).toBe(0)

    // Only the new key: the store reads
    platform.setDataKeys(next)
    runner = await startRunner(platform, dirs)
    await runner.waitReady(30_000)
    expect(events(runner.output(), 'credentials.reencrypted')).toEqual([])
    const { conn } = await connect(platform, runner)
    expect((await conn.invoke<Array<{ slug: string }>>('LLM_Connection:list')).map(c => c.slug)).toEqual(expect.arrayContaining(['anthropic-run04', 'fake-llm']))

    // While running: the heartbeat answer names a new key, the runner fetches it and re-encrypts
    const third = platform.rotateDataKey()
    await runner.waitForEvent('credentials.reencrypted', f => f.from === next.keyId && f.to === third.keyId, 10_000)
    expect(readCredentialKeyId(credentialsFile(dirs))).toBe(third.keyId)
    end = performance.now() + 10_000
    while (platform.heartbeats().at(-1)?.credentialKeyId !== third.keyId && performance.now() < end) await Bun.sleep(50)
    expect(platform.heartbeats().at(-1)?.credentialKeyId).toBe(third.keyId)
    expect(await runner.ready()).toMatchObject({ status: 200 })
    expect(await conn.invoke<unknown>('privacy:getCredentialStorage')).toEqual({ mode: 'os-keychain', store: 'nexgile-cloud' })
    await conn.close()
    expect(await runner.stop()).toBe(0)
    // No key in a log line
    for (const key of [next.key, third.key]) expect(runner.output()).not.toContain(key)
    platform.setDataKeys(third)
  }, STORY_MS + 120_000)

  it('the file copied into another workspace\'s volume, with that workspace\'s keys (even the same key bytes): locked, the copy kept', async () => {
    await fromStoryEnd()
    const other = await platformFor({ dataKey: platform.dataKeys().current })
    const otherDirs = runnerDirs()
    try {
      mkdirSync(otherDirs.config, { recursive: true })
      writeFileSync(join(otherDirs.root, '.nexgile-volume.json'), `${JSON.stringify({ formatVersion: 1, workspaceId: other.workspaceId, createdAt: new Date().toISOString() })}\n`, { mode: 0o600 })
      writeFileSync(credentialsFile(otherDirs), readFileSync(credentialsFile(dirs)), { mode: 0o600 })
      const copy = readFileSync(credentialsFile(otherDirs))
      const r = await startRunner(other, otherDirs)
      await waitFailing(r, ['credentials'])
      expect(events(r.output(), 'credentials.locked')).toEqual([expect.objectContaining({ reason: 'key-unavailable' })])
      expect(readFileSync(credentialsFile(otherDirs)).equals(copy)).toBe(true)
      expect(aside(otherDirs)).toEqual([])
      expect(await r.stop()).toBe(0)
    } finally {
      await other.stop()
    }
  }, STORY_MS + 60_000)

  it('a file cut to half its length, and one with a byte of its tag flipped: not ready, kept as it is', async () => {
    await fromStoryEnd()
    const whole = readFileSync(credentialsFile(dirs))
    try {
      const flipped = Buffer.from(whole)
      flipped[flipped.length - 1]! ^= 0x01
      for (const [label, content] of [['half', whole.subarray(0, Math.floor(whole.length / 2))], ['flipped tag', flipped]] as const) {
        writeFileSync(credentialsFile(dirs), content)
        runner = await startRunner(platform, dirs)
        await waitFailing(runner, ['credentials'])
        expect([label, readFileSync(credentialsFile(dirs)).equals(content)]).toEqual([label, true])
        expect([label, aside(dirs)]).toEqual([label, []])
        expect(await runner.stop()).toBe(0)
        expect([label, readFileSync(credentialsFile(dirs)).equals(content)]).toEqual([label, true])
      }
    } finally {
      writeFileSync(credentialsFile(dirs), whole)
      giveToChild(dirs.root)
    }
  }, STORY_MS + 90_000)

  it('another workspace\'s volume: exit 78 within 5 s, nothing on the volume changed', async () => {
    await fromStoryEnd()
    const other = await platformFor()
    try {
      const before = sha256List(dirs.root)
      const r = await startRunner(other, dirs)
      const { code, ms } = await exitOf(r, 15_000)
      expect(code).toBe(78)
      expect(ms).toBeLessThan(5_000)
      expect(r.output()).toContain(`volume belongs to another workspace (volume ${platform.workspaceId}, runner ${other.workspaceId})`)
      expect(events(r.output(), 'volume.claim')).toEqual([expect.objectContaining({ result: 'other_workspace', volumeWorkspaceId: platform.workspaceId, workspaceId: other.workspaceId })])
      expect(sha256List(dirs.root)).toEqual(before)
      console.log(`[credentials-boot] wrong workspace: exit ${code} in ${Math.round(ms)} ms; ${before.length} files, sha256 unchanged`)
    } finally {
      await other.stop()
    }
  }, STORY_MS + 30_000)

  it('a lease another runner keeps fresh: waits, exits 75 without writing to the config folder; once it is gone the next start works', async () => {
    await fromStoryEnd()
    const lease = join(dirs.root, '.lease')
    const holder = randomUUID()
    const keepFresh = () => writeFileSync(lease, `${JSON.stringify({ runnerId: holder, heartbeatAt: new Date().toISOString() })}\n`, { mode: 0o600 })
    keepFresh()
    const timer = setInterval(keepFresh, 300)
    const before = sha256List(dirs.config)
    try {
      const r = await startRunner(platform, dirs)
      const { code, ms } = await exitOf(r, 30_000)
      expect(code).toBe(75)
      // The 120 s wait, scaled, and not much more
      expect(ms).toBeGreaterThanOrEqual(120_000 * SCALE)
      expect(r.output()).toContain(`volume in use by runner ${holder}`)
      expect(events(r.output(), 'volume.lease_wait').length).toBeGreaterThan(0)
      expect(events(r.output(), 'volume.claim').at(-1)).toMatchObject({ result: 'in_use', holder })
      expect(sha256List(dirs.config)).toEqual(before)
      expect(r.output()).not.toContain('runner.register')
    } finally {
      clearInterval(timer)
    }
    unlinkSync(lease)
    runner = await startRunner(platform, dirs)
    await runner.waitReady(30_000)
    expect(await runner.stop()).toBe(0)
  }, STORY_MS + 60_000)

  it('a second register with the same bootstrap token is refused (401 token_used): exit 75', async () => {
    const single = await startFakePlatform()
    const d = runnerDirs()
    try {
      const file = credentialFor(single)
      const used = readFileSync(file, 'utf8')
      const first = await spawnRunner({ mode: 'platform', dirs: d, unprivileged: true, env: { ...platformEnv(single), NEXGILE_RUNNER_CREDENTIAL_FILE: file } })
      await first.waitReady(30_000)
      expect(await first.stop()).toBe(0)
      const again = tempDir('runner-cred-')
      writeFileSync(join(again, 'runner-credential'), used, { mode: 0o600 })
      giveToChild(again)
      const second = await spawnRunner({ mode: 'platform', dirs: d, unprivileged: true, env: { ...platformEnv(single), NEXGILE_RUNNER_CREDENTIAL_FILE: join(again, 'runner-credential') } })
      expect((await exitOf(second, 30_000)).code).toBe(75)
      expect(events(second.output(), 'runner.register').at(-1)).toMatchObject({ result: 'failed', status: 401, code: 'token_used' })
      // It released the lease it took
      expect(existsSync(join(d.root, '.lease'))).toBe(false)
    } finally {
      await single.stop()
    }
  }, 60_000)
})

describe.skipIf(!platformModeRunnable)('the volume and the keys at start (RUN-04)', () => {
  it('the data-key endpoint answers 500: never ready, exit 75 after the (scaled) 60 s, no credentials.enc', async () => {
    const platform = await platformFor()
    platform.route('GET', '/internal/v1/runner/protector-key', () => new Response('down', { status: 500 }))
    const dirs = runnerDirs()
    try {
      const r = await startRunner(platform, dirs)
      let everReady = false
      const watch = (async () => {
        while (r.proc.exitCode === null) {
          if ((await r.ready())?.status === 200) everReady = true
          await Bun.sleep(25)
        }
      })()
      const { code, ms } = await exitOf(r, 30_000)
      await watch
      expect(code).toBe(75)
      expect(everReady).toBe(false)
      expect(ms).toBeGreaterThanOrEqual(60_000 * SCALE)
      expect(r.output()).toContain(`the data key could not be fetched in ${60 * SCALE} s`)
      expect(existsSync(credentialsFile(dirs))).toBe(false)
      expect(existsSync(join(dirs.root, '.lease'))).toBe(false)
      const calls = platform.requests.filter(q => q.path === '/internal/v1/runner/protector-key').length
      console.log(`[credentials-boot] protector-key 500: exit ${code} after ${Math.round(ms)} ms, ${calls} calls, never ready`)
    } finally {
      await platform.stop()
    }
  }, 60_000)

  it('two runners started within 100 ms on one empty volume: exactly one is ready, the other exits 75; then kill -9 and the other takes over', async () => {
    const a = await platformFor()
    const b = await platformFor({ orgId: a.orgId, workspaceId: a.workspaceId })
    const dirs = runnerDirs()
    try {
      giveToChild(dirs.root)
      const envA = platformEnv(a)
      const envB = platformEnv(b)
      const [ra, rb] = await Promise.all([
        spawnRunner({ mode: 'platform', dirs, unprivileged: true, env: envA }),
        spawnRunner({ mode: 'platform', dirs, unprivileged: true, env: envB }),
      ])
      expect(Math.abs(ra.startedAt - rb.startedAt)).toBeLessThan(100)
      const outcome = async (r: RunnerProcess) => {
        const end = performance.now() + 60_000
        for (;;) {
          if (r.proc.exitCode !== null) return { exit: r.proc.exitCode }
          if ((await r.ready())?.status === 200) return { ready: true }
          if (performance.now() > end) return { timeout: true }
          await Bun.sleep(25)
        }
      }
      const [oa, ob] = await Promise.all([outcome(ra), outcome(rb)])
      const winner = oa.ready ? ra : rb
      const loser = oa.ready ? rb : ra
      const winnerPlatform = oa.ready ? a : b
      const loserPlatform = oa.ready ? b : a
      expect([oa, ob].filter(o => o.ready)).toHaveLength(1)
      const lost = await exitOf(loser, 30_000)
      expect(lost.code).toBe(75)
      expect(loser.output()).toContain(`volume in use by runner ${winnerPlatform.runnerId}`)
      // The loser wrote nothing: it never registered or made the engine workspace
      expect(events(loser.output(), 'runner.register')).toEqual([])
      expect(events(loser.output(), 'runner.engine_workspace')).toEqual([])
      expect(loserPlatform.requests).toEqual([])
      expect(JSON.parse(readFileSync(join(dirs.root, '.lease'), 'utf8'))).toMatchObject({ runnerId: winnerPlatform.runnerId })
      expect(JSON.parse(readFileSync(join(dirs.config, 'config.json'), 'utf8')).workspaces).toEqual([expect.objectContaining({ id: events(winner.output(), 'runner.engine_workspace')[0]!.id })])
      console.log(`[credentials-boot] two runners: ${winnerPlatform === a ? 'A' : 'B'} ready, the other exit ${lost.code} after ${Math.round(lost.ms)} ms`)

      // kill -9 of the winner: the lease stays, ages out, and the other runner takes it over
      winner.proc.kill('SIGKILL')
      await winner.exited
      expect(existsSync(join(dirs.root, '.lease'))).toBe(true)
      const next = await spawnRunner({ mode: 'platform', dirs, unprivileged: true, env: platformEnv(loserPlatform) })
      await next.waitForEvent('volume.claim', f => f.result === 'lease_taken_over', TAKEOVER_BOUND_MS + 5_000)
      const takeoverMs = performance.now() - next.startedAt
      const readyMs = await next.waitReady(30_000)
      expect(takeoverMs).toBeLessThanOrEqual(TAKEOVER_BOUND_MS + 2_000)
      expect(JSON.parse(readFileSync(join(dirs.root, '.lease'), 'utf8'))).toMatchObject({ runnerId: loserPlatform.runnerId })
      console.log(`[credentials-boot] kill -9: lease taken over after ${Math.round(takeoverMs)} ms (bound ${TAKEOVER_BOUND_MS} ms), ready after ${Math.round(readyMs)} ms`)
      expect(await next.stop()).toBe(0)
    } finally {
      await a.stop()
      await b.stop()
    }
  }, 120_000)

  // The full disk needs a tmpfs (root and mount), as the shared atomic-save test.
  const mountPoint = mkdtempSync(join(tmpdir(), 'runner-full-'))
  const mounted = process.platform === 'linux' && isRoot() && spawnSync('mount', ['-t', 'tmpfs', '-o', 'size=16m,mode=0700', 'tmpfs', mountPoint]).status === 0
  afterAll(() => {
    if (mounted) spawnSync('umount', ['-l', mountPoint])
    rmSync(mountPoint, { recursive: true, force: true })
  })
  if (!mounted) console.log('[credentials-boot] full-disk case skipped: cannot mount a tmpfs here (needs root on Linux)')

  it.skipIf(!mounted)('the volume on a full 16 MiB tmpfs: saving a key returns an error to the client, the runner stays up, the file is unchanged, and the save works once space is free', async () => {
    const platform = await platformFor()
    const dirs: RunnerDirs = { root: mountPoint, config: join(mountPoint, 'config'), workspace: join(mountPoint, 'ws'), home: join(mountPoint, 'home'), devTokenFile: '', devToken: '' }
    try {
      giveToChild(mountPoint)
      const r = await startRunner(platform, dirs)
      await r.waitReady(30_000)
      const { conn } = await connect(platform, r)
      await conn.invoke('LLM_Connection:save', { slug: 'anthropic-run04', name: 'Anthropic', providerType: 'anthropic', authType: 'api_key', createdAt: Date.now() })
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', { slug: 'anthropic-run04', credential: ANTHROPIC_KEY })).toEqual({ success: true })
      const before = readFileSync(credentialsFile(dirs))
      const filler = join(mountPoint, 'filler')
      const fill = () => spawnSync('dd', ['if=/dev/zero', `of=${filler}`, 'bs=4k', 'count=8192', 'oflag=append', 'conv=notrunc'], { stdio: 'ignore' })
      fill()
      // the runner still tidies up after its start: what it gives back is taken as well, or the small file of the key fits
      for (let quiet = 0; quiet < 4; quiet++) {
        await Bun.sleep(250)
        if (statfsSync(mountPoint).bavail === 0) continue
        fill()
        quiet = -1
      }
      const failed = await conn.invoke<{ success: boolean; error?: string }>('settings:setupLlmConnection', { slug: 'anthropic-run04', credential: `${ANTHROPIC_KEY}-second` })
      expect(failed.success).toBe(false)
      expect(failed.error).toMatch(/ENOSPC|no space/i)
      expect(r.proc.exitCode).toBeNull()
      expect(readFileSync(credentialsFile(dirs)).equals(before)).toBe(true)
      expect(readdirSync(dirs.config).filter(n => n.includes('.tmp-'))).toEqual([])
      rmSync(filler)
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', { slug: 'anthropic-run04', credential: `${ANTHROPIC_KEY}-second` })).toEqual({ success: true })
      expect(readFileSync(credentialsFile(dirs)).equals(before)).toBe(false)
      expect(await conn.invoke<unknown>('privacy:getCredentialStorage')).toEqual({ mode: 'os-keychain', store: 'nexgile-cloud' })
      console.log(`[credentials-boot] full disk: the setup RPC answered "${failed.error}", the runner stayed up`)
      await conn.close()
      expect(await r.stop()).toBe(0)
    } finally {
      await platform.stop()
    }
  }, 90_000)

  it('dev mode without NEXGILE_PLATFORM_URL and NEXGILE_RUNNER_DATA_DIR: no platform call (said once), no identity or lease file', async () => {
    const r = await spawnRunner({ mode: 'dev', dirs: runnerDirs() })
    try {
      await r.waitReady(30_000)
      expect(events(r.output(), 'runner.platform_skipped')).toHaveLength(1)
      expect(events(r.output(), 'volume.claim')).toEqual([])
      expect(existsSync(join(r.dirs.root, '.nexgile-volume.json'))).toBe(false)
      expect(existsSync(join(r.dirs.root, '.lease'))).toBe(false)
      expect(events(r.output(), 'data_key.fetch')).toEqual([expect.objectContaining({ result: 'skipped' })])
    } finally {
      await r.stop()
    }
  }, 60_000)

  it('dev mode with NEXGILE_ENV=production and no data key is refused (exit 78)', async () => {
    const dirs = runnerDirs()
    const { code, output } = await runnerMustExit({
      NEXGILE_RUNNER_MODE: 'dev',
      NEXGILE_ENV: 'production',
      NEXGILE_CONFIG_DIR: dirs.config,
      NEXGILE_WORKSPACE_ROOT: dirs.workspace,
      HOME: dirs.home,
      NEXGILE_RUNNER_DEV_TOKEN_FILE: dirs.devTokenFile,
    })
    expect(code).toBe(78)
    expect(output).toContain('NEXGILE_RUNNER_MODE')
  }, 30_000)
})
