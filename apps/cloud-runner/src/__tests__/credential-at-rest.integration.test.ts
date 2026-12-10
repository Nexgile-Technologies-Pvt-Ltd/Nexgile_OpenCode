/**
 * WEB-06's key at rest: the real runner in `platform` mode (RUN-04's protector, the fake platform's test PLT-09 data
 * key `TEST_DATA_KEY`) on a temporary volume. Keys are saved through the RPC handlers the web app's form sends
 * (`settings:setupLlmConnection` with what `apiSetupMethodToConnectionSetup('pi_api_key', …)` builds for "OpenAI
 * compatible", and an Anthropic API key), then every file under the volume, `credentials.enc` included, is read for
 * each key as written, base64-encoded (standard and URL-safe, at each of the three byte alignments, so it is found
 * inside a longer base64 text), hex-encoded and UTF-16: none is found. The masked read-back holds the provider prefix
 * and the last four characters only, the runner's output holds no key, and a removed connection's key is gone from the
 * store.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { readCredentialKeyId } from '../secret-protector.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, TEST_DATA_KEY, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs as newRunnerDirs, runnerEvents, spawnRunner, type RunnerDirs, type RunnerProcess } from './helpers/runner-process.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

const OPENAI_COMPATIBLE_KEY = `sk-web06-at-rest-${randomBytes(18).toString('base64url')}`
const ANTHROPIC_KEY = `sk-ant-api03-web06${randomBytes(24).toString('base64url')}AA`
const FAKE_MODEL = 'fake-model'

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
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

/** The forms a key could be kept in: as written, base64 (both alphabets, three alignments), hex, UTF-16LE. */
export function keyForms(key: string): Array<{ form: string; bytes: Buffer }> {
  const forms: Array<{ form: string; bytes: Buffer }> = [
    { form: 'as written', bytes: Buffer.from(key, 'utf8') },
    { form: 'hex', bytes: Buffer.from(Buffer.from(key, 'utf8').toString('hex')) },
    { form: 'UTF-16LE', bytes: Buffer.from(key, 'utf16le') },
  ]
  for (let shift = 0; shift < 3; shift++) {
    const shifted = Buffer.concat([Buffer.alloc(shift, 0x20), Buffer.from(key, 'utf8')])
    // The characters that depend only on the key's own bytes: drop the first group's leading ones and the tail
    const skip = shift === 0 ? 0 : 4
    for (const encoding of ['base64', 'base64url'] as const) {
      const text = shifted.toString(encoding).replace(/=+$/, '')
      const core = text.slice(skip, text.length - 4)
      forms.push({ form: `${encoding} (+${shift})`, bytes: Buffer.from(core) })
    }
  }
  return forms
}

/** Each file under `root` holding a form of `key`: `<path>: <form>`. A file gone since the listing is skipped. */
function filesHolding(root: string, key: string): string[] {
  const forms = keyForms(key)
  const hits: string[] = []
  for (const file of walk(root)) {
    let bytes: Buffer
    try {
      bytes = readFileSync(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    for (const { form, bytes: needle } of forms) if (bytes.includes(needle)) hits.push(`${relative(root, file)}: ${form}`)
  }
  return hits
}

describe('keyForms', () => {
  it('finds a key inside a longer base64 text at any alignment, and as hex', () => {
    const key = 'sk-0123456789abcdefXYZ' // gitleaks:allow: a test value, not a secret (OPS-05)
    for (const prefix of ['', 'a', 'ab', 'abc']) {
      const stored = Buffer.from(Buffer.from(`{"apiKey":"${prefix}${key}"}`).toString('base64'))
      expect(keyForms(key).some(f => stored.includes(f.bytes)), prefix).toBe(true)
    }
    expect(keyForms(key).some(f => Buffer.from(Buffer.from(key).toString('hex')).includes(f.bytes))).toBe(true)
    expect(keyForms(key).some(f => Buffer.from('nothing of it here').includes(f.bytes))).toBe(false)
  })
})

describe.skipIf(!platformModeRunnable)('a key saved through the form\'s RPC is encrypted at rest (WEB-06)', () => {
  let platform: FakePlatform
  let llm: FakeLlmServer
  let runner: RunnerProcess | null = null
  let conn: RpcConn | null = null
  const dirs: RunnerDirs = newRunnerDirs()
  made.push(dirs.root)
  const runnerTmp = tempDir('runner-tmp-')
  giveToChild(runnerTmp)

  beforeAll(async () => {
    platform = await startFakePlatform({ onBootstrapReissued: () => {} })
    llm = await startFakeLlmServer({ reply: 'At rest.', model: FAKE_MODEL })
    const credentialDir = tempDir('runner-cred-')
    const credentialFile = join(credentialDir, 'runner-credential')
    platform.writeCredentialFile(credentialFile)
    giveToChild(credentialDir)
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile,
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm.baseUrl),
      },
    })
    await runner.waitReady(30_000)
    const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
  }, 60_000)

  afterAll(async () => {
    await conn?.close()
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
  })

  it('the form\'s OpenAI-compatible key and an Anthropic key are in no file in any form; the read-back is masked; the output holds neither', async () => {
    // What the web form sends for "OpenAI compatible" (apiSetupMethodToConnectionSetup('pi_api_key', …)), its key
    // with the spaces and newline a paste can bring, which the form trims
    expect(await conn!.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'pi-api-key',
      credential: OPENAI_COMPATIBLE_KEY,
      baseUrl: llm.baseUrl,
      defaultModel: FAKE_MODEL,
      models: [FAKE_MODEL],
      piAuthProvider: 'openai',
      modelSelectionMode: 'userDefined3Tier',
      customEndpoint: { api: 'openai-completions' },
    })).toEqual({ success: true })
    await conn!.invoke('LLM_Connection:save', { slug: 'anthropic-web06', name: 'Anthropic', providerType: 'anthropic', authType: 'api_key', createdAt: Date.now() })
    expect(await conn!.invoke<unknown>('settings:setupLlmConnection', { slug: 'anthropic-web06', credential: ANTHROPIC_KEY })).toEqual({ success: true })

    // Under the cloud protector with the test data key
    const store = join(dirs.config, 'credentials.enc')
    expect(readFileSync(store).subarray(0, 8).toString('latin1')).toBe('CRAFT01\0')
    expect(readCredentialKeyId(store)).toBe(TEST_DATA_KEY.keyId)

    const scanned = walk(dirs.root).length
    expect(scanned).toBeGreaterThan(3)
    expect(walk(dirs.config).map(f => relative(dirs.root, f))).toContain(relative(dirs.root, store))
    for (const key of [OPENAI_COMPATIBLE_KEY, ANTHROPIC_KEY]) expect(filesHolding(dirs.root, key)).toEqual([])
    console.log(`[web-06] key at rest: 0 matches for 2 keys in ${keyForms(ANTHROPIC_KEY).length} forms each across ${scanned} files of the volume (config folder ${dirs.config})`)

    for (const [slug, key] of [['pi-api-key', OPENAI_COMPATIBLE_KEY], ['anthropic-web06', ANTHROPIC_KEY]] as const) {
      // The desktop's mask (server-core's maskApiKey): the provider prefix, bullets, the last four; never the rest
      const masked = await conn!.invoke<string | null>('LLM_Connection:getApiKey', slug)
      expect(masked, slug).toEndWith(key.slice(-4))
      expect(masked, slug).toContain('••')
      const rest = key.slice(7, -4)
      for (let i = 0; i + 5 <= rest.length; i++) expect(masked, `${slug} ${i}`).not.toContain(rest.slice(i, i + 5))
    }
    for (const key of [OPENAI_COMPATIBLE_KEY, ANTHROPIC_KEY]) expect(runner!.output()).not.toContain(key)
  }, 60_000)

  it('a removed connection\'s key is gone from the store, and still in no file', async () => {
    expect(await conn!.invoke<unknown>('LLM_Connection:delete', 'anthropic-web06')).toMatchObject({ success: true })
    expect(await conn!.invoke<string | null>('LLM_Connection:getApiKey', 'anthropic-web06')).toBeNull() // gitleaks:allow: a test value, not a secret (OPS-05)
    expect((await conn!.invoke<Array<{ slug: string }>>('LLM_Connection:list')).map(c => c.slug)).not.toContain('anthropic-web06')
    expect(filesHolding(dirs.root, ANTHROPIC_KEY)).toEqual([])
    expect(await conn!.invoke<string | null>('LLM_Connection:getApiKey', 'pi-api-key')).toEndWith(OPENAI_COMPATIBLE_KEY.slice(-4))
  }, 30_000)
})
