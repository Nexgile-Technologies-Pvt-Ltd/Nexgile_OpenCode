/**
 * RUN-20 (#571) on a running runner: the provider key stays in the runner. With the key proxy on
 * (`NEXGILE_KEY_PROXY=1`, as wherever commands are sandboxed), a Pi session's turn against the desktop end-to-end
 * tests' fake OpenAI-compatible model is held open while the test looks at the agent process:
 *
 * - its `/proc/<pid>/environ` and a core dump of it (`gcore`) hold no form of the key (as written, base64 at each
 *   alignment, hex, UTF-16), while the dump does hold the session's `nxkp_` token;
 * - the model received the real key, put in by the proxy, and the turn streams to its end;
 * - the token taken from that dump and used from another process (this test's) is refused, 401 `wrong_process`, and
 *   the model receives nothing; a made-up token is 401 `bad_token`; the runner logs both refusals without the token;
 * - the runner's output holds no form of the key.
 *
 * The control run, the same turn without the proxy, finds the key in the agent's core dump: the check would see it.
 *
 * RUN-23 (#584), one case per connection type whose credential signs or is minted, each against a local stand-in:
 * - Amazon Bedrock with access keys (and a session token): the agent's AWS SDK signs with the token as its access key
 *   id; the stand-in (`helpers/fake-bedrock.ts`) checks the proxy's SigV4 signature with the real keys and answers
 *   ConverseStream. Neither the key id, the secret nor the session token is in the agent's environment or core dump.
 * - Amazon Bedrock with an API key: the agent's bearer token is the grant's token, the stand-in gets the key.
 * - Gemini on Vertex AI with a pasted service account key: the runner mints the access token with the key (the token
 *   endpoint stand-in, `helpers/fake-google.ts`, checks the JWT with the account's public key) and the proxy sends it
 *   to the project's location; the agent's Pi SDK holds the grant's token as its API key. Neither the private key nor
 *   the access token is in the agent's environment or core dump, and no key file is written for it. Then the key is
 *   revoked: the next turn fails at once with Google's reason, and Google is asked for a token once, not in a loop.
 * - Claude on Vertex AI: the Claude CLI's Vertex address is the proxy and its Authorization header the grant's token
 *   (`CLAUDE_CODE_SKIP_VERTEX_AUTH`); the Google stand-in passes its requests to the fake Anthropic server.
 * - Claude on Microsoft Foundry: with a pasted service principal, the runner gets the access token from Entra ID (the
 *   stand-in, `helpers/fake-entra.ts`, checks the tenant, app and secret) and the CLI's Foundry address is the proxy,
 *   its Entra ID sign-in skipped (`CLAUDE_CODE_SKIP_FOUNDRY_AUTH`) and its Authorization the grant's token; the secret
 *   then expires: the next turn fails once with Entra ID's reason, and a new session is refused at start. With the
 *   resource key, `ANTHROPIC_FOUNDRY_API_KEY` is the token and the proxy puts the key in.
 * - Qwen Code: the connection (as the setup makes it, put in the runner's config before it starts: the cloud's setup
 *   still refuses a sign-in file, #580) names the Qwen client's sign-in file on the runner. The runner refreshes the
 *   sign-in when the session starts (the stand-in, `helpers/fake-qwen.ts`, rotates the refresh token) and writes it
 *   back; the agent's Pi SDK holds the grant's token as its API key, and no access or refresh token is in its
 *   environment or core dump. Every access token then stops working: the next turn still answers (the proxy refreshes
 *   and sends the request again). Then the sign-in is revoked: the next turn fails once with Qwen's reason, and a new
 *   session is refused at start.
 * - A Claude Pro or Max sign-in (the sign-in turned on for the runner under test, `NEXGILE_TEST_ENABLED_SIGNINS`): the
 *   person signs in through the cloud as the web app does (the sign-in page's address, the code it shows, the exchange,
 *   the connection's setup and test), against a stand-in for Anthropic's sign-in and API
 *   (`helpers/fake-claude-signin.ts`). The CLI's Anthropic address is the proxy, its OAuth token the grant's token and
 *   its non-essential traffic off; no access or refresh token is in its environment or core dump. Every access token
 *   then stops working: the next turn still answers (the proxy refreshes and sends the request again). Then the
 *   sign-in is revoked: the next turn fails once with the reason, and a new session asks to sign in again.
 * - A ChatGPT sign-in (turned on the same way): the person signs in through the cloud as the web app does (the sign-in
 *   page's address, the address it ended on pasted back, the connection's setup and test), against a stand-in for
 *   OpenAI's sign-in and ChatGPT's Codex backend (`helpers/fake-chatgpt-signin.ts`). Pi's ChatGPT client holds a key
 *   that names the account with the grant's token as its last part, and sends over HTTP to the proxy; no access, id or
 *   refresh token is in its environment or core dump. Then the same 401 and revoke turns; a new session is refused at
 *   start with the reason.
 * - A GitHub Copilot sign-in (turned on the same way): the person signs in through the cloud as the web app does (the
 *   device flow, which ends when GitHub grants the code, then the connection's setup and test), against a stand-in for
 *   GitHub's device flow, its Copilot token exchange and the Copilot API (`helpers/fake-copilot-signin.ts`). Pi's
 *   Copilot client holds a Copilot token that names the grant's API host with the grant's token after it; no GitHub
 *   token and no Copilot token is in its environment or core dump. Then the same 401 and revoke turns (a 401 gets a
 *   new Copilot token; a revoked GitHub sign-in fails the turn with the reason); a new session is refused at start.
 * After each, with DEEPSEEK_API_KEY set, a DeepSeek session (deepseek-chat) on the same runner answers through the
 * key swap, and the key is in no process of the runner's tree nor its output.
 *
 * Linux only (`/proc`, gcore). About two minutes.
 */
import { dlopen, FFIType } from 'bun:ffi'
import { afterAll, describe, expect, it } from 'bun:test'
import { generateKeyPairSync, randomInt } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeAnthropicServer } from '../../../electron/e2e/support/fake-anthropic-server.ts'
import { startFakeLlmServer, lastUserText, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { resolveCatalogProviderSetup } from '@nexgile/server-core/domain'
import { processTree } from '../key-proxy/proxy.ts'
import { lastBedrockUserText, startFakeBedrock } from './helpers/fake-bedrock.ts'
import { CHATGPT_SIGN_IN_REFUSED, CLAUDE_SIGN_IN_REFUSED, COPILOT_SIGN_IN_REFUSED } from '../key-proxy/sign-ins.ts'
import { startFakeChatGptSignIn } from './helpers/fake-chatgpt-signin.ts'
import { startFakeCopilotSignIn } from './helpers/fake-copilot-signin.ts'
import { startFakeClaudeSignIn } from './helpers/fake-claude-signin.ts'
import { startFakeEntra } from './helpers/fake-entra.ts'
import { startFakeQwen } from './helpers/fake-qwen.ts'
import { GOOGLE_TOKEN_URI, lastGeminiUserText, startFakeGoogle, type FakeGoogle } from './helpers/fake-google.ts'
import { keyForms } from './helpers/key-forms.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, RUNNER_DIR, seedEngineWorkspace, spawnRunner, type RunnerDirs, type RunnerProcess } from './helpers/runner-process.ts'

const FAKE_MODEL = 'fake-model'
const REPLY = 'RUN20_REPLY_THROUGH_THE_PROXY'
/** Letters that are not hex digits, so no piece of the key matches an id or a time by chance. */
const KEY_LETTERS = 'ghijklmnopqrstuvwxyz'
const newKey = () => `sk-run20-${Array.from({ length: 40 }, () => KEY_LETTERS[randomInt(KEY_LETTERS.length)]).join('')}`
const gcore = ['/usr/bin/gcore', '/usr/local/bin/gcore'].find(existsSync)
const runnable = process.platform === 'linux' && !!gcore
const claudeRunnable = runnable && (!isRoot() || canDropRoot())

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

interface SessionEvent { type?: string; sessionId?: string }

async function until<T>(what: string, read: () => T | Promise<T>, done: (value: T) => boolean, timeoutMs: number): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(100)
  }
}

/** The Pi subprocess of `runnerPid`: the process of its tree started with Bun's `--require` (the network interceptor). */
/** `read()` once it has not changed for two seconds (at most twenty). */
async function settled(read: () => number): Promise<number> {
  let last = read()
  let since = Date.now()
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline && Date.now() - since < 2_000) {
    await Bun.sleep(250)
    const now = read()
    if (now !== last) {
      last = now
      since = Date.now()
    }
  }
  return last
}

function piProcess(runnerPid: number): number | null {
  for (const pid of processTree(runnerPid)) {
    if (pid === runnerPid) continue
    let argv: string[]
    try {
      argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
    } catch {
      continue
    }
    if (argv.includes('--require') && argv.some(a => a.includes('pi-agent-server'))) return pid
  }
  return null
}

function environOf(pid: number): string {
  return readFileSync(`/proc/${pid}/environ`, 'utf8')
}

function formsIn(haystack: Buffer, key: string): string[] {
  return keyForms(key).filter(f => haystack.includes(f.bytes)).map(f => f.form)
}

/** What a core dump of `pid` (it keeps running) holds: which of `needles` (by name), and the key proxy tokens. `bytes` is how much of it was searched. */
async function scanCoreDump(pid: number, needles: Array<{ form: string; bytes: Buffer }>): Promise<{ bytes: number; found: string[]; tokens: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'run20-core-'))
  made.push(dir)
  // The Claude CLI asks the kernel to leave its memory out of its dumps (filter 0x10), and gcore obeys: with that, a
  // dump of 0.5 MB held nothing to search. 0x33 is the kernel's default.
  writeFileSync(`/proc/${pid}/coredump_filter`, '0x33')
  const proc = Bun.spawn([gcore!, '-o', join(dir, 'core'), String(pid)], { stdout: 'pipe', stderr: 'pipe' })
  const code = await proc.exited
  const file = readdirSync(dir).find(name => name.startsWith('core'))
  if (code !== 0 || !file) throw new Error(`gcore exited ${code}: ${(await new Response(proc.stderr).text()).slice(-400)}`)
  const path = join(dir, file)
  // A Bun process's dump is 40 GB, nearly all of it holes for memory it reserved and never used: only what was written
  // to the file is read, in pieces, each overlapping the last by the longest needle
  const libc = dlopen('libc.so.6', { lseek: { args: [FFIType.i32, FFIType.i64, FFIType.i32], returns: FFIType.i64 } })
  const SEEK_DATA = 3
  const SEEK_HOLE = 4
  const overlap = Math.max(64, ...needles.map(n => n.bytes.length))
  const found = new Set<string>()
  const tokens = new Set<string>()
  const chunk = Buffer.alloc(32 * 1024 * 1024)
  const fd = openSync(path, 'r')
  let bytes = 0
  try {
    for (let hole = 0; ;) {
      const data = Number(libc.symbols.lseek(fd, BigInt(hole), SEEK_DATA))
      if (data < 0) break // no more data after this hole
      hole = Number(libc.symbols.lseek(fd, BigInt(data), SEEK_HOLE))
      let carried = 0
      for (let position = data; position < hole;) {
        const read = readSync(fd, chunk, carried, Math.min(chunk.length - carried, hole - position), position)
        if (read === 0) break
        position += read
        bytes += read
        const view = chunk.subarray(0, carried + read)
        for (const n of needles) if (!found.has(n.form) && view.includes(n.bytes)) found.add(n.form)
        for (const t of view.toString('latin1').match(/nxkp_[A-Za-z0-9_-]{43}/g) ?? []) tokens.add(t)
        carried = Math.min(overlap, view.length)
        view.copy(chunk, 0, view.length - carried)
      }
    }
    if (bytes < 1_000_000) throw new Error(`the core dump of ${pid} holds none of its memory (${bytes} bytes)`)
    return { bytes, found: [...found], tokens: [...tokens] }
  } finally {
    closeSync(fd)
    rmSync(path, { force: true })
  }
}

/**
 * RUN-23: one DeepSeek session on the same runner after a new connection type's turn, so the key swap still works next
 * to the new paths (#584). Skipped, and said so, without DEEPSEEK_API_KEY. The key goes over the RPC, never argv; a
 * failing check never prints it.
 */
async function deepSeekTurn(conn: RpcConn, wsId: string, runner: RunnerProcess): Promise<void> {
  const key = process.env.DEEPSEEK_API_KEY
  if (!key) {
    console.log('key-proxy: DEEPSEEK_API_KEY is not set: no DeepSeek session on this runner')
    return
  }
  const refusedBefore = runnerEvents(runner.output(), 'key_proxy.refused').length
  await conn.invoke('LLM_Connection:save', { slug: 'deepseek', name: 'DeepSeek', providerType: 'pi', piAuthProvider: 'deepseek', authType: 'api_key', createdAt: Date.now() })
  expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
    slug: 'deepseek', piAuthProvider: 'deepseek', credential: key,
    defaultModel: 'deepseek-chat', models: ['deepseek-chat'], modelSelectionMode: 'userDefined3Tier',
  })).toEqual({ success: true })
  const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'deepseek', workingDirectory: 'none' })
  const from = conn.events.length
  await conn.invoke('sessions:sendMessage', session.id, 'Reply with the single word RUN23_DEEPSEEK_OK and nothing else.')
  const events = () => conn.events.slice(from).filter(e => e.channel === 'session:event').map(e => e.args?.[0] as SessionEvent).filter(e => e?.sessionId === session.id)
  await until('the DeepSeek turn complete', events, list => list.some(e => e.type === 'complete'), 120_000)
  const { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', session.id)
  const reply = messages.filter(m => m.role === 'assistant').map(m => m.content).join('\n')
  console.log(`key-proxy: DeepSeek deepseek-chat on the same runner answered ${JSON.stringify(reply.slice(0, 80))}`)
  expect(reply).toContain('RUN23_DEEPSEEK_OK')
  expect(runnerEvents(runner.output(), 'key_proxy.refused').length).toBe(refusedBefore)
  expect(runner.output().includes(key)).toBe(false)
  for (const pid of processTree(runner.proc.pid)) {
    if (pid === runner.proc.pid) continue
    let environ = ''
    try {
      environ = environOf(pid)
    } catch {
      continue
    }
    expect(environ.includes(key)).toBe(false)
  }
}

/** A runner with a Pi connection on the fake model and one turn held open; `inspect` runs while it is. */
async function heldTurn(opts: { proxy: boolean; key: string }, inspect: (ctx: { runner: RunnerProcess; llm: FakeLlmServer; piPid: number }) => Promise<void>): Promise<{ runner: RunnerProcess; llm: FakeLlmServer }> {
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  const llm = await startFakeLlmServer({
    reply: REPLY,
    model: FAKE_MODEL,
    respond: body => (Array.isArray(body?.tools) && lastUserText(body).includes('RUN20_HOLD') ? { content: `${REPLY} `, holdUntil: held } : undefined),
  })
  const runner = await spawnRunner({ mode: 'dev', env: { ...(opts.proxy ? { NEXGILE_KEY_PROXY: '1' } : {}), ...devEndpointEnv(llm.baseUrl) } })
  made.push(runner.dirs.root)
  let conn: RpcConn | null = null
  try {
    await runner.waitReady(30_000)
    if (opts.proxy) expect(runnerEvents(runner.output(), 'runner.key_proxy')).toEqual([{ result: 'listening' }])
    else expect(runnerEvents(runner.output(), 'runner.key_proxy')).toEqual([])
    conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
    const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    await conn.invoke('window:switchWorkspace', wsId)
    await conn.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: opts.key, baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' })
    const from = conn.events.length
    await conn.invoke('sessions:sendMessage', session.id, 'RUN20_HOLD please')
    await until('the model asked', () => llm.requests.some(r => Array.isArray(r.body?.tools) && lastUserText(r.body).includes('RUN20_HOLD')), Boolean, 45_000)
    const piPid = await until('the Pi subprocess', () => piProcess(runner.proc.pid), pid => pid !== null, 10_000)
    await inspect({ runner, llm, piPid: piPid! })
    release()
    const events = () => conn!.events.slice(from).filter(e => e.channel === 'session:event').map(e => e.args?.[0] as SessionEvent).filter(e => e?.sessionId === session.id)
    await until('the turn complete', events, list => list.some(e => e.type === 'complete'), 45_000)
    const { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', session.id)
    expect(messages.some(m => m.role === 'assistant' && m.content.includes(REPLY))).toBe(true)
    return { runner, llm }
  } finally {
    release()
    await conn?.close()
    if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
    await llm.close()
  }
}

describe.skipIf(!runnable)('the key proxy on a running runner (RUN-20)', () => {
  it('a Pi agent holds only a token: the key is in neither its environment nor its memory; a stolen token is refused', async () => {
    const key = newKey()
    let stolen = ''
    let proxyBase = ''
    let modelRequestsBefore = 0
    const { runner, llm } = await heldTurn({ proxy: true, key }, async ({ runner, llm, piPid }) => {
      const environ = environOf(piPid)
      expect(formsIn(Buffer.from(environ), key)).toEqual([])
      proxyBase = /(?:^|\0)NEXGILE_KEY_PROXY_URL=(http:\/\/127\.0\.0\.1:\d+\/k\/[0-9a-f]{32})(?:\0|$)/.exec(environ)?.[1] ?? ''
      expect(proxyBase).not.toBe('')
      // A custom endpoint's grant reaches that endpoint only
      expect(environ).toContain(`\0NEXGILE_KEY_PROXY_HOSTS=${new URL(llm.baseUrl).host}\0`)

      const dump = await scanCoreDump(piPid, keyForms(key))
      expect(dump.bytes).toBeGreaterThan(1_000_000)
      expect(dump.found).toEqual([])
      expect(dump.tokens.length).toBeGreaterThanOrEqual(1)
      stolen = dump.tokens[0]!
      console.log(`key-proxy: Pi pid ${piPid}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, key forms found 0 of ${keyForms(key).length}, ${dump.tokens.length} token(s) found`)

      // The model got the real key, put in by the proxy
      const asked = llm.requests.find(r => Array.isArray(r.body?.tools) && lastUserText(r.body).includes('RUN20_HOLD'))!
      expect(asked.headers.authorization).toBe(`Bearer ${key}`)

      // The stolen token from this process (not the agent): refused, and nothing reaches the model
      modelRequestsBefore = llm.requests.length
      const target = `${proxyBase}/${new URL(llm.baseUrl).host}/v1/chat/completions`
      const body = JSON.stringify({ model: FAKE_MODEL, stream: true, messages: [{ role: 'user', content: 'stolen' }] })
      const withStolen = await fetch(target, { method: 'POST', headers: { authorization: `Bearer ${stolen}`, 'content-type': 'application/json' }, body })
      expect(withStolen.status).toBe(401)
      expect(await withStolen.json()).toEqual({ error: { type: 'key_proxy', code: 'wrong_process' } })
      const madeUp = await fetch(target, { method: 'POST', headers: { authorization: `Bearer nxkp_${'A'.repeat(43)}`, 'content-type': 'application/json' }, body })
      expect(madeUp.status).toBe(401)
      expect(await madeUp.json()).toEqual({ error: { type: 'key_proxy', code: 'bad_token' } })
      // Another host with the right token: refused before the process is looked at
      const elsewhere = await fetch(`${proxyBase}/example.com/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${stolen}` }, body })
      expect(elsewhere.status).toBe(403)
      expect(llm.requests.length).toBe(modelRequestsBefore)
      void runner
    })
    const refused = runnerEvents(runner.output(), 'key_proxy.refused').map(f => f.result)
    expect(refused).toEqual(expect.arrayContaining(['wrong_process', 'bad_token', 'host_not_allowed']))
    expect(runner.output()).not.toContain(stolen)
    expect(formsIn(Buffer.from(runner.output()), key)).toEqual([])
    expect(llm.requests.length).toBeGreaterThan(modelRequestsBefore)
  }, 180_000)

  it.skipIf(!claudeRunnable)('a Claude session: the CLI starts with the proxy as its endpoint and a token as its key; the provider gets the key', async () => {
    const key = `sk-ant-api03-${Array.from({ length: 60 }, () => KEY_LETTERS[randomInt(KEY_LETTERS.length)]).join('')}`
    const anthropic = await startFakeAnthropicServer('echo RUN20-CLAUDE-OK')
    // Not as root: the CLI refuses to skip permission prompts (Allow all) as root, and the image's runner is not root
    const runnerTmp = mkdtempSync(join(tmpdir(), 'run20-tmp-'))
    made.push(runnerTmp)
    giveToChild(runnerTmp)
    const runner = await spawnRunner({ mode: 'dev', unprivileged: isRoot(), env: { NEXGILE_KEY_PROXY: '1', TMPDIR: runnerTmp, ...devEndpointEnv(anthropic.url) } })
    made.push(runner.dirs.root)
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      expect(await conn.invoke<unknown>('LLM_Connection:save', { slug: 'anthropic-fake', name: 'Claude (fake)', providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'], createdAt: Date.now() })).toMatchObject({ success: true })
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', { slug: 'anthropic-fake', credential: key })).toEqual({ success: true })
      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'anthropic-fake', workingDirectory: 'none' })
      const from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'Run the probe.')
      const events = () => conn!.events.slice(from).filter(e => e.channel === 'session:event').map(e => e.args?.[0] as SessionEvent).filter(e => e?.sessionId === session.id)
      await until('the Claude turn complete', events, list => list.some(e => e.type === 'complete'), 120_000)
      expect(anthropic.results).toContain('RUN20-CLAUDE-OK')
      // Every request reached the provider with the real key, put in by the proxy
      expect(anthropic.requestMeta.length).toBeGreaterThan(0)
      expect(anthropic.requestMeta.every(m => m.headers['x-api-key'] === key)).toBe(true)

      // The CLI (alive between turns) holds the proxy's address and a token, and no form of the key. A one-off CLI with
      // a grant of its own (the chat's title, made beside the turn) can still be in the tree for a moment, then exits:
      // wait until the session's CLI is the only one left, so the dump is of a process that stays
      const withGrant = () => processTree(runner.proc.pid).filter(pid => {
        try {
          return pid !== runner.proc.pid && /(?:^|\0)ANTHROPIC_BASE_URL=http:\/\/127\.0\.0\.1:\d+\/k\/[0-9a-f]{32}\//.test(environOf(pid))
        } catch {
          return false
        }
      })
      const cli = (await until('one Claude CLI left with a grant', withGrant, list => list.length === 1, 60_000))[0]
      expect(cli).toBeDefined()
      const environ = environOf(cli!)
      expect(environ).toMatch(/(?:^|\0)ANTHROPIC_API_KEY=nxkp_[A-Za-z0-9_-]{43}(?:\0|$)/)
      expect(environ).toContain(`/${new URL(anthropic.url).host}\0`)
      expect(formsIn(Buffer.from(environ), key)).toEqual([])
      const dump = await scanCoreDump(cli!, keyForms(key))
      console.log(`key-proxy: Claude CLI pid ${cli}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, key forms found ${dump.found.length} of ${keyForms(key).length}`)
      expect(dump.found).toEqual([])
      expect(formsIn(Buffer.from(runner.output()), key)).toEqual([])
    } finally {
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await anthropic.close()
    }
  }, 240_000)

  /** A Bedrock turn held at the stand-in while `inspect` looks at the agent (access keys, or a Bedrock API key). */
  async function heldBedrockTurn(auth: 'keys' | 'apiKey'): Promise<void> {
    const upper = 'GHIJKLMNOPQRSTUVWXYZ'
    const letters = (n: number, from = KEY_LETTERS) => Array.from({ length: n }, () => from[randomInt(from.length)]).join('')
    const keys = { accessKeyId: `ASIA${letters(16, upper)}`, secretAccessKey: letters(40), sessionToken: `IQoJb3JpZ2luX2Vj${letters(80)}` }
    const apiKey = `ABSKQmVkcm9ja0FQSUtleS${letters(60)}`
    const needles = auth === 'keys'
      ? [...keyForms(keys.secretAccessKey), ...keyForms(keys.accessKeyId).map(f => ({ ...f, form: `key id ${f.form}` })), ...keyForms(keys.sessionToken).map(f => ({ ...f, form: `session token ${f.form}` }))]
      : keyForms(apiKey)
    const region = 'eu-west-1'
    const model = 'anthropic.claude-sonnet-4-5-20250929-v1:0'
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const bedrock = await startFakeBedrock({
      reply: 'RUN23_BEDROCK_REPLY through the proxy',
      ...(auth === 'keys' ? { keys: { ...keys, region, service: 'bedrock' } } : { apiKey }),
      hold: req => (Array.isArray((req.body.toolConfig as { tools?: unknown[] } | undefined)?.tools) && lastBedrockUserText(req.body).includes('RUN23_HOLD') ? held : undefined),
    })
    const runner = await spawnRunner({ mode: 'dev', env: { NEXGILE_KEY_PROXY: '1', ...devEndpointEnv(bedrock.url) } })
    made.push(runner.dirs.root)
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      await conn.invoke('LLM_Connection:save', { slug: 'bedrock-fake', name: 'Bedrock (stand-in)', providerType: 'pi', piAuthProvider: 'amazon-bedrock', authType: auth === 'keys' ? 'iam_credentials' : 'api_key', createdAt: Date.now() })
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
        slug: 'bedrock-fake', piAuthProvider: 'amazon-bedrock', awsRegion: region,
        ...(auth === 'keys' ? { bedrockAuthMethod: 'iam_credentials', iamCredentials: keys } : { bedrockAuthMethod: 'api_key', credential: apiKey }),
        providerOptions: { bedrock: { region, crossRegion: false, vpcEndpoint: bedrock.url } },
        defaultModel: model, models: [model], modelSelectionMode: 'userDefined3Tier',
      })).toEqual({ success: true })
      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'bedrock-fake', workingDirectory: 'none' })
      const from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'RUN23_HOLD please')
      const asked = () => bedrock.requests.find(r => r.accepted && lastBedrockUserText(r.body).includes('RUN23_HOLD'))
      await until('Bedrock asked', () => !!asked() || bedrock.requests.some(r => !r.accepted), Boolean, 60_000)
      expect(bedrock.requests.filter(r => !r.accepted).map(r => r.verdict)).toEqual([])
      const piPid = (await until('the Pi subprocess', () => piProcess(runner.proc.pid), pid => pid !== null, 10_000))!

      const request = asked()!
      expect(request.modelId).toBe(model)
      const environ = environOf(piPid)
      if (auth === 'keys') {
        // Signed by the proxy with the real keys, in the region; the agent holds the token as its access key id
        expect(request.verdict).toMatchObject({ ok: true })
        expect(request.headers['x-amz-security-token']).toBe(keys.sessionToken)
        expect(request.headers.authorization).toContain(`Credential=${keys.accessKeyId}/`)
        expect(environ).toMatch(/(?:^|\0)AWS_ACCESS_KEY_ID=nxkp_[A-Za-z0-9_-]{43}(?:\0|$)/)
        expect(environ).toContain('\0AWS_SECRET_ACCESS_KEY=nexgile-key-proxy-placeholder\0')
        expect(environ).not.toContain('AWS_SESSION_TOKEN=')
      } else {
        // The API key put in by the proxy; the agent holds the token as its bearer token
        expect(request.headers.authorization).toBe(`Bearer ${apiKey}`)
        expect(environ).toMatch(/(?:^|\0)AWS_BEARER_TOKEN_BEDROCK=nxkp_[A-Za-z0-9_-]{43}(?:\0|$)/)
        expect(environ).not.toContain('AWS_ACCESS_KEY_ID=')
      }
      expect(environ).toContain(`\0NEXGILE_KEY_PROXY_HOSTS=${new URL(bedrock.url).host}\0`)
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(piPid, needles)
      console.log(`key-proxy bedrock (${auth}): Pi pid ${piPid}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length}, ${dump.tokens.length} token(s)`)
      expect(dump.bytes).toBeGreaterThan(1_000_000)
      expect(dump.found).toEqual([])
      expect(dump.tokens.length).toBeGreaterThanOrEqual(1)

      release()
      const events = () => conn!.events.slice(from).filter(e => e.channel === 'session:event').map(e => e.args?.[0] as SessionEvent).filter(e => e?.sessionId === session.id)
      await until('the Bedrock turn complete', events, list => list.some(e => e.type === 'complete'), 45_000)
      const { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', session.id)
      expect(messages.some(m => m.role === 'assistant' && m.content.includes('RUN23_BEDROCK_REPLY'))).toBe(true)
      expect(bedrock.requests.every(r => r.accepted)).toBe(true)
      expect(needles.filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      release()
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await bedrock.close()
    }
  }

  it('Amazon Bedrock with access keys: the proxy signs each request; no key id, secret or session token in the agent', async () => {
    await heldBedrockTurn('keys')
  }, 240_000)

  it('Amazon Bedrock with an API key: the proxy puts it in; the agent holds a token', async () => {
    await heldBedrockTurn('apiKey')
  }, 240_000)

  /** A made-up Google service account key, and the forms of it to look for: PEM lines (also in the JSON) and DER. */
  function serviceAccount(projectId: string) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const der = privateKey.export({ type: 'pkcs8', format: 'der' })
    const clientEmail = `run23-it@${projectId}.iam.gserviceaccount.com`
    const json = JSON.stringify({ type: 'service_account', project_id: projectId, private_key_id: 'run23', private_key: pem, client_email: clientEmail, client_id: '1', token_uri: GOOGLE_TOKEN_URI })
    const lines = pem.split('\n').filter(line => line && !line.startsWith('-----'))
    const needles = [
      ...keyForms(lines[3]!).map(f => ({ ...f, form: `private key line 4 ${f.form}` })),
      ...keyForms(lines[12]!).map(f => ({ ...f, form: `private key line 13 ${f.form}` })),
      { form: 'private key DER', bytes: der.subarray(200, 248) },
    ]
    return { json, clientEmail, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), needles }
  }

  /** The access tokens Google issued so far, as needles. */
  const issuedNeedles = (google: FakeGoogle) => google.issued.flatMap(token => keyForms(token).map(f => ({ ...f, form: `access token ${f.form}` })))

  const sessionEvents = (conn: RpcConn, from: number, sessionId: string) => conn.events.slice(from).filter(e => e.channel === 'session:event').map(e => e.args?.[0] as SessionEvent & Record<string, unknown>).filter(e => e?.sessionId === sessionId)

  it('Gemini on Vertex AI: the runner mints the access token; neither the key nor the token is in the agent; a revoked key fails the turn with Google\'s reason', async () => {
    const projectId = 'run23-project-1'
    const location = 'europe-west4'
    const host = `${location}-aiplatform.googleapis.com`
    const account = serviceAccount(projectId)
    // a model of now: a retired one is replaced by its successor before the call
    const model = 'gemini-3.6-flash'
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const google = await startFakeGoogle({
      clientEmail: account.clientEmail, publicKeyPem: account.publicKeyPem, projectId, location, reply: 'RUN23_VERTEX_REPLY through the proxy',
      hold: req => (lastGeminiUserText(req.body).includes('RUN23_HOLD') ? held : undefined),
    })
    const port = new URL(google.url).host
    const runner = await spawnRunner({ mode: 'dev', env: { NEXGILE_KEY_PROXY: '1', NEXGILE_TEST_PROVIDER_STANDINS: `oauth2.googleapis.com=${port},${host}=${port}` } })
    made.push(runner.dirs.root)
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      // What the web form sends for Vertex AI with a pasted key (the catalog's `vertex` preset on a new connection)
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
        slug: 'pi-api-key', providerPreset: 'vertex', vertex: { family: 'gemini', projectId, region: location },
        vertexCredentialsJson: account.json, defaultModel: model, models: [model],
      })).toEqual({ success: true })
      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none' })
      let from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'RUN23_HOLD please')
      // the chat's title is asked for too, with the small model
      const asked = () => google.requests.find(r => r.accepted && r.path.includes(`/${model}:`) && lastGeminiUserText(r.body).includes('RUN23_HOLD'))
      await until('Vertex AI asked', () => !!asked() || google.requests.some(r => !r.accepted) || sessionEvents(conn!, from, session.id).some(e => e.type === 'error' || e.type === 'complete'), Boolean, 60_000)
      expect(google.requests.filter(r => !r.accepted).map(r => r.path)).toEqual([])
      const request = asked()!
      expect(request).toBeDefined()
      const piPid = (await until('the Pi subprocess', () => piProcess(runner.proc.pid), pid => pid !== null, 10_000))!

      // The project's location on the region's host, with the access token the runner minted; nothing of the agent's
      expect(request.path).toBe(`/v1/projects/${projectId}/locations/${location}/publishers/google/models/${model}:streamGenerateContent?alt=sse`)
      expect(google.tokenRequests).toEqual([{ granted: true }])
      expect(request.headers.authorization).toBe(`Bearer ${google.issued[0]}`)
      expect(request.headers['x-goog-api-key']).toBeUndefined()
      const environ = environOf(piPid)
      expect(environ).toContain(`\0NEXGILE_KEY_PROXY_HOSTS=${host}\0`)
      expect(environ).not.toContain('GOOGLE_APPLICATION_CREDENTIALS=')
      const needles = [...account.needles, ...issuedNeedles(google)]
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(piPid, needles)
      console.log(`key-proxy vertex (gemini): Pi pid ${piPid}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length}, ${dump.tokens.length} token(s)`)
      expect(dump.bytes).toBeGreaterThan(1_000_000)
      expect(dump.found).toEqual([])
      expect(dump.tokens.length).toBeGreaterThanOrEqual(1)
      // No key file was written for the agent
      const keyFiles = Bun.spawnSync(['grep', '-rlF', account.clientEmail, runner.dirs.root]).stdout.toString().split('\n').filter(Boolean)
      expect(keyFiles.filter(f => !f.includes('credentials'))).toEqual([])

      release()
      await until('the Vertex turn complete', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 45_000)
      let { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', session.id)
      expect(messages.some(m => m.role === 'assistant' && m.content.includes('RUN23_VERTEX_REPLY'))).toBe(true)

      // The key is revoked (deleted at Google): the next turn fails with Google's reason, without asking again and again
      google.revoke()
      const tokenRequests = google.tokenRequests.length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'A second turn')
      await until('the turn after the key was revoked ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      ;({ messages } = await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', session.id))
      const failed = messages.at(-1) as { role: string; content: string; errorCode?: string; errorCanRetry?: boolean }
      console.log(`key-proxy vertex (revoked): ${JSON.stringify(failed.content)}, token requests after revoke ${google.tokenRequests.length - tokenRequests}`)
      // The person sees Google's reason and what to do; no Retry offered, and the turn was not sent again
      expect(failed).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(failed.content).toBe('Invalid Credentials: Google refused the connection\'s service account key (invalid_grant: Invalid JWT Signature.). The key may have been deleted or its account disabled: paste a current key in the connection.')
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'typed_error')).toHaveLength(1)
      // A new session with the revoked key fails when it starts, with the same reason
      const next = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none' })
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', next.id, 'A new session')
      await until('the new session\'s turn ends', () => sessionEvents(conn!, from, next.id), list => list.some(e => e.type === 'complete'), 60_000)
      const started = (await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', next.id)).messages.at(-1)!
      expect(started).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(started.content).toBe(failed.content)
      // Google was asked for a token once after the key was revoked: the refusal is kept, not asked again in a loop
      expect(google.tokenRequests.length - tokenRequests).toBe(1)
      expect(runnerEvents(runner.output(), 'key_proxy.refused').map(f => f.result)).toContain('credential_refused')
      expect(account.needles.filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      release()
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await google.close()
    }
  }, 300_000)

  it.skipIf(!claudeRunnable)('Claude on Vertex AI: the CLI\'s Vertex address is the proxy and its Authorization the grant\'s token; the runner mints the access token', async () => {
    const projectId = 'run23-project-2'
    const location = 'us-east5'
    const host = `${location}-aiplatform.googleapis.com`
    const account = serviceAccount(projectId)
    const anthropic = await startFakeAnthropicServer('echo RUN23-VERTEX-CLAUDE-OK')
    const google = await startFakeGoogle({ clientEmail: account.clientEmail, publicKeyPem: account.publicKeyPem, projectId, location, anthropic })
    const port = new URL(google.url).host
    // Not as root, as in the Claude case above
    const runnerTmp = mkdtempSync(join(tmpdir(), 'run23-tmp-'))
    made.push(runnerTmp)
    giveToChild(runnerTmp)
    const runner = await spawnRunner({ mode: 'dev', unprivileged: isRoot(), env: { NEXGILE_KEY_PROXY: '1', TMPDIR: runnerTmp, NEXGILE_TEST_PROVIDER_STANDINS: `oauth2.googleapis.com=${port},${host}=${port}` } })
    made.push(runner.dirs.root)
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
        slug: 'pi-api-key', providerPreset: 'vertex', vertex: { family: 'claude', projectId, region: location },
        vertexCredentialsJson: account.json, defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'],
      })).toEqual({ success: true })
      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none' })
      const from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'Run the probe.')
      await until('the Claude turn complete', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 120_000)
      const { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', session.id)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(anthropic.results.some(r => r.startsWith('RUN23-VERTEX-CLAUDE-OK'))).toBe(true)
      // Every Vertex request was the project's location, with the access token the runner minted
      expect(google.requests.length).toBeGreaterThan(0)
      expect(google.requests.filter(r => !r.accepted).map(r => r.path)).toEqual([])
      expect(google.requests.every(r => r.path.startsWith(`/v1/projects/${projectId}/locations/${location}/publishers/anthropic/models/`))).toBe(true)
      expect(new Set(google.requests.map(r => r.headers.authorization))).toEqual(new Set(google.issued.map(t => `Bearer ${t}`)))
      expect(google.tokenRequests.every(t => t.granted)).toBe(true)

      // The CLI holds the proxy's address and a token; no key, no access token, no key file
      const withGrant = () => processTree(runner.proc.pid).filter(pid => {
        try {
          return pid !== runner.proc.pid && /(?:^|\0)ANTHROPIC_VERTEX_BASE_URL=http:\/\/127\.0\.0\.1:\d+\/k\/[0-9a-f]{32}\//.test(environOf(pid))
        } catch {
          return false
        }
      })
      const cli = (await until('one Claude CLI left with a grant', withGrant, list => list.length === 1, 60_000))[0]!
      const environ = environOf(cli)
      expect(environ).toContain(`/${host}/v1\0`)
      expect(environ).toMatch(/(?:^|\0)ANTHROPIC_CUSTOM_HEADERS=[^\0]*Authorization: Bearer nxkp_[A-Za-z0-9_-]{43}/)
      expect(environ).toContain('\0CLAUDE_CODE_SKIP_VERTEX_AUTH=1\0')
      expect(environ).not.toContain('GOOGLE_APPLICATION_CREDENTIALS=')
      const needles = [...account.needles, ...issuedNeedles(google)]
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(cli, needles)
      console.log(`key-proxy vertex (claude): CLI pid ${cli}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length}, ${google.requests.length} Vertex request(s)`)
      expect(dump.found).toEqual([])
      expect(account.needles.filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await google.close()
      await anthropic.close()
    }
  }, 300_000)

  /** The one Claude CLI of the runner's tree whose environment holds `pattern`, once the one-off CLIs have exited. */
  async function claudeCli(runner: RunnerProcess, pattern: RegExp): Promise<number> {
    const withGrant = () => processTree(runner.proc.pid).filter(pid => {
      try {
        return pid !== runner.proc.pid && pattern.test(environOf(pid))
      } catch {
        return false
      }
    })
    return (await until('one Claude CLI left with a grant', withGrant, list => list.length === 1, 60_000))[0]!
  }

  it.skipIf(!claudeRunnable)('Claude on Microsoft Foundry: a service principal\'s access token and the resource key go in at the proxy; an expired secret fails the turn with Entra ID\'s reason', async () => {
    const letters = (n: number) => Array.from({ length: n }, () => KEY_LETTERS[randomInt(KEY_LETTERS.length)]).join('')
    const principal = { tenantId: '5f3c1a2b-7d4e-4f60-8a9b-0c1d2e3f4a5b', clientId: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', clientSecret: `rUn8Q~${letters(34)}` }
    const resourceKey = letters(32)
    const resource = 'run23-res'
    const host = `${resource}.services.ai.azure.com`
    const deployment = 'claude-run23'
    const anthropic = await startFakeAnthropicServer('echo RUN23-FOUNDRY-OK')
    const entra = await startFakeEntra({ principal, resourceKey, anthropic })
    const port = new URL(entra.url).host
    const runnerTmp = mkdtempSync(join(tmpdir(), 'run23-tmp-'))
    made.push(runnerTmp)
    giveToChild(runnerTmp)
    const runner = await spawnRunner({ mode: 'dev', unprivileged: isRoot(), env: { NEXGILE_KEY_PROXY: '1', TMPDIR: runnerTmp, NEXGILE_TEST_PROVIDER_STANDINS: `login.microsoftonline.com=${port},${host}=${port}` } })
    made.push(runner.dirs.root)
    const secretNeedles = [...keyForms(principal.clientSecret).map(f => ({ ...f, form: `client secret ${f.form}` })), ...keyForms(resourceKey).map(f => ({ ...f, form: `resource key ${f.form}` }))]
    const tokenNeedles = () => entra.issued.flatMap(token => keyForms(token).map(f => ({ ...f, form: `access token ${f.form}` })))
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      // What the web form sends for Foundry with a pasted service principal (az ad sp create-for-rbac's output)
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
        slug: 'pi-api-key', providerPreset: 'microsoft-foundry', foundry: { resource, auth: 'service_principal' },
        foundryServicePrincipalJson: JSON.stringify({ appId: principal.clientId, displayName: 'run23', password: principal.clientSecret, tenant: principal.tenantId }),
        defaultModel: deployment, models: [deployment], modelSelectionMode: 'userDefined3Tier',
      })).toEqual({ success: true })
      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none' })
      let from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'Run the probe.')
      await until('the Foundry turn complete', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 120_000)
      let { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string; errorCode?: string; errorCanRetry?: boolean }> }>('sessions:getMessages', session.id)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(anthropic.results.some(r => r.startsWith('RUN23-FOUNDRY-OK'))).toBe(true)
      // Every request reached the resource with an access token Entra ID issued for the principal
      expect(entra.requests.length).toBeGreaterThan(0)
      expect(entra.requests.map(r => r.auth)).toEqual(entra.requests.map(() => 'token'))
      expect(entra.requests.every(r => r.path.startsWith('/anthropic/v1/messages'))).toBe(true)
      expect(entra.tokenRequests.every(t => t.granted)).toBe(true)

      const cli = await claudeCli(runner, /(?:^|\0)ANTHROPIC_FOUNDRY_BASE_URL=http:\/\/127\.0\.0\.1:\d+\/k\/[0-9a-f]{32}\//)
      const environ = environOf(cli)
      expect(environ).toContain(`/${host}/anthropic\0`)
      expect(environ).toContain('\0CLAUDE_CODE_SKIP_FOUNDRY_AUTH=1\0')
      expect(environ).toMatch(/(?:^|\0)ANTHROPIC_CUSTOM_HEADERS=[^\0]*Authorization: Bearer nxkp_[A-Za-z0-9_-]{43}/)
      expect(environ).not.toContain('ANTHROPIC_FOUNDRY_API_KEY=')
      expect(environ).not.toContain('AZURE_CLIENT_SECRET=')
      const needles = [...secretNeedles, ...tokenNeedles()]
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(cli, needles)
      console.log(`key-proxy foundry (service principal): CLI pid ${cli}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length}, ${entra.requests.length} Foundry request(s)`)
      expect(dump.found).toEqual([])

      // The secret expires: the next turn fails with Entra ID's reason, once, without asking again and again
      entra.refuse('expired')
      const tokenRequests = entra.tokenRequests.length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'Run the probe again.')
      const refusedBefore = runnerEvents(runner.output(), 'key_proxy.refused').length
      await until('the turn after the secret expired ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      // The CLI is not asked to retry: no "Retrying" line. It sends the turn's request again two or three times within a moment,
      // each answered from memory (Entra ID is asked once); the runner's log lines can come a little after the turn ends
      const refusals = (await settled(() => runnerEvents(runner.output(), 'key_proxy.refused').length)) - refusedBefore
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'retry')).toEqual([])
      ;({ messages } = await conn.invoke<{ messages: Array<{ role: string; content: string; errorCode?: string; errorCanRetry?: boolean }> }>('sessions:getMessages', session.id))
      const failed = messages.at(-1)!
      console.log(`key-proxy foundry (expired): ${JSON.stringify({ role: failed.role, content: failed.content, errorCode: failed.errorCode, errorCanRetry: failed.errorCanRetry })}, token requests after ${entra.tokenRequests.length - tokenRequests}, refusals ${refusals}`)
      expect(refusals).toBeGreaterThan(0)
      expect(refusals).toBeLessThanOrEqual(5)
      expect(entra.tokenRequests.length - tokenRequests).toBe(1)
      expect(failed).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(failed.content).toContain(`AADSTS7000222: The provided client secret keys for app '${principal.clientId}' are expired.`)
      // A new session with the expired secret is refused when it starts, with the same reason
      const next = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none' })
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', next.id, 'A new session')
      await until('the new session\'s turn ends', () => sessionEvents(conn!, from, next.id), list => list.some(e => e.type === 'complete'), 60_000)
      const started = (await conn.invoke<{ messages: Array<{ role: string; content: string; errorCode?: string }> }>('sessions:getMessages', next.id)).messages.at(-1)!
      console.log(`key-proxy foundry (expired, new session): ${JSON.stringify({ role: started.role, content: started.content, errorCode: started.errorCode })}`)
      expect(started.content).toContain('AADSTS7000222')
      expect(entra.tokenRequests.length - tokenRequests).toBe(1)

      // The resource key on the same runner: the token as ANTHROPIC_FOUNDRY_API_KEY, the key put in at the proxy
      const keyedFrom = entra.requests.length
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
        slug: 'pi-api-key-2', providerPreset: 'microsoft-foundry', foundry: { resource, auth: 'api_key' }, credential: resourceKey,
        defaultModel: deployment, models: [deployment], modelSelectionMode: 'userDefined3Tier',
      })).toEqual({ success: true })
      const keyed = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'pi-api-key-2', workingDirectory: 'none' })
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', keyed.id, 'Run the probe.')
      await until('the keyed Foundry turn complete', () => sessionEvents(conn!, from, keyed.id), list => list.some(e => e.type === 'complete'), 120_000)
      const keyedMessages = (await conn.invoke<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', keyed.id)).messages
      expect(keyedMessages.filter(m => m.role === 'error')).toEqual([])
      const keyedRequests = entra.requests.slice(keyedFrom)
      expect(keyedRequests.length).toBeGreaterThan(0)
      expect(keyedRequests.every(r => r.auth === 'key')).toBe(true)
      const keyCli = await claudeCli(runner, /(?:^|\0)ANTHROPIC_FOUNDRY_API_KEY=nxkp_[A-Za-z0-9_-]{43}(?:\0|$)/)
      const keyEnviron = environOf(keyCli)
      expect(secretNeedles.filter(n => Buffer.from(keyEnviron).includes(n.bytes)).map(n => n.form)).toEqual([])
      const keyDump = await scanCoreDump(keyCli, secretNeedles)
      console.log(`key-proxy foundry (resource key): CLI pid ${keyCli}, core dump ${(keyDump.bytes / 1e6).toFixed(0)} MB, forms found ${keyDump.found.length} of ${secretNeedles.length}, ${keyedRequests.length} Foundry request(s)`)
      expect(keyDump.found).toEqual([])
      expect([...secretNeedles, ...tokenNeedles()].filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await entra.close()
      await anthropic.close()
    }
  }, 420_000)

  it.skipIf(!claudeRunnable)('a Claude Pro or Max sign-in: kept and refreshed by the runner; the CLI holds a token and the proxy\'s address; a 401 is refreshed and sent again; a revoked sign-in fails the turn with the reason', async () => {
    const anthropic = await startFakeAnthropicServer('echo RUN23-SIGNIN-OK')
    const claude = await startFakeClaudeSignIn({ anthropic })
    const port = new URL(claude.url).host
    const runnerTmp = mkdtempSync(join(tmpdir(), 'run23-tmp-'))
    made.push(runnerTmp)
    giveToChild(runnerTmp)
    const runner = await spawnRunner({
      mode: 'dev',
      unprivileged: isRoot(),
      env: { NEXGILE_KEY_PROXY: '1', TMPDIR: runnerTmp, NEXGILE_TEST_ENABLED_SIGNINS: 'claude', NEXGILE_TEST_PROVIDER_STANDINS: `api.anthropic.com=${port},platform.claude.com=${port}` },
    })
    made.push(runner.dirs.root)
    const tokenNeedles = () => claude.issued.flatMap(token => keyForms(token).map(f => ({ ...f, form: `${token.startsWith('sk-ant-ort') ? 'refresh' : 'access'} token ${token.slice(13, 19)}… ${f.form}` })))
    type Message = { role: string; content: string; errorCode?: string; errorCanRetry?: boolean }
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      // Signed in as the web app does it: the sign-in page's address, the code the page shows, the exchange, the
      // connection's setup and its test
      const start = await conn.invoke<{ success: boolean; authUrl?: string; error?: string }>('onboarding:startClaudeOAuth')
      expect(start).toMatchObject({ success: true })
      const state = new URL(start.authUrl!).searchParams.get('state') ?? undefined
      const exchanged = await conn.invoke<{ success: boolean; token?: string; error?: string; identity?: unknown }>('onboarding:exchangeClaudeCode', claude.code(state), 'claude-max')
      expect(exchanged).toMatchObject({ success: true })
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', { slug: 'claude-max', credential: exchanged.token, oauthIdentity: exchanged.identity })).toEqual({ success: true })
      expect(await conn.invoke<unknown>('LLM_Connection:test', 'claude-max')).toMatchObject({ success: true })
      expect(claude.tokenRequests).toEqual([{ grant: 'authorization_code', granted: true }])

      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'claude-max', workingDirectory: 'none' })
      let from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'Run the probe.')
      await until('the signed-in Claude turn complete', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 120_000)
      let { messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(anthropic.results.some(r => r.startsWith('RUN23-SIGNIN-OK'))).toBe(true)
      // Every request reached Anthropic's Messages API with the sign-in's access token and the OAuth beta, and the
      // access token from the sign-in was still good: no refresh
      console.log(`key-proxy claude sign-in: ${claude.requests.length} request(s) to Anthropic: ${JSON.stringify([...new Set(claude.requests.map(r => r.path))])}`)
      expect(claude.requests.length).toBeGreaterThan(0)
      expect(claude.requests.filter(r => r.auth !== 'token' || !r.beta || !r.path.startsWith('/v1/messages'))).toEqual([])
      expect(claude.tokenRequests).toHaveLength(1)

      const cli = await claudeCli(runner, /(?:^|\0)CLAUDE_CODE_OAUTH_TOKEN=nxkp_[A-Za-z0-9_-]{43}(?:\0|$)/)
      const environ = environOf(cli)
      expect(environ).toMatch(/(?:^|\0)ANTHROPIC_BASE_URL=http:\/\/127\.0\.0\.1:\d+\/k\/[0-9a-f]{32}\/api\.anthropic\.com(?:\0|$)/)
      expect(environ).toMatch(/(?:^|\0)CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1(?:\0|$)/)
      expect(environ).not.toContain('CLAUDE_CODE_OAUTH_REFRESH_TOKEN=')
      expect(environ).not.toContain('sk-ant-o')
      const needles = tokenNeedles()
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(cli, needles)
      console.log(`key-proxy claude sign-in: CLI pid ${cli}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length} (${claude.issued.length} tokens), ${dump.tokens.length} grant token(s)`)
      expect(dump.bytes).toBeGreaterThan(1_000_000)
      expect(dump.found).toEqual([])

      // Every access token stops working (run out or revoked early): the next turn still answers, the proxy refreshing
      // the sign-in and sending the request again
      claude.expireAccess()
      let tokenRequests = claude.tokenRequests.length
      let requests = claude.requests.length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'Run the probe again.')
      await until('the turn after the access tokens stopped working ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 120_000)
      ;({ messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id))
      const seen = claude.requests.slice(requests).map(r => r.auth)
      console.log(`key-proxy claude sign-in (tokens stopped working): ${JSON.stringify(seen)}, token requests ${claude.tokenRequests.length - tokenRequests}`)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(seen[0]).toBe('dead')
      expect(seen.filter(auth => auth === 'token').length).toBeGreaterThanOrEqual(seen.filter(auth => auth === 'dead').length)
      expect(seen.filter(auth => auth === 'none')).toEqual([])
      expect(claude.tokenRequests.slice(tokenRequests)).toEqual([{ grant: 'refresh_token', granted: true }])
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'retry')).toEqual([])

      // The sign-in is revoked: the next turn fails once with the reason, without asking again and again
      claude.revoke()
      tokenRequests = claude.tokenRequests.length
      requests = claude.requests.length
      const refusedBefore = runnerEvents(runner.output(), 'key_proxy.refused').length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'Run the probe once more.')
      await until('the turn after the sign-in was revoked ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      // The CLI sends the turn's request again two or three times within a moment, each answered from memory (Anthropic
      // is asked once, below); the runner's log lines can come a little after the turn ends
      const refusals = (await settled(() => runnerEvents(runner.output(), 'key_proxy.refused').length)) - refusedBefore
      ;({ messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id))
      const failed = messages.at(-1)!
      console.log(`key-proxy claude sign-in (revoked): ${JSON.stringify({ role: failed.role, content: failed.content, errorCode: failed.errorCode, errorCanRetry: failed.errorCanRetry })}, token requests after ${claude.tokenRequests.length - tokenRequests}, Anthropic requests ${claude.requests.length - requests}, refusals ${refusals}`)
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'retry')).toEqual([])
      expect(failed).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(failed.content).toContain(CLAUDE_SIGN_IN_REFUSED)
      expect(refusals).toBeGreaterThan(0)
      expect(refusals).toBeLessThanOrEqual(5)
      // A new session: the dead sign-in was cleared (as on the desktop), so it asks to sign in again, without asking
      // Anthropic again
      const next = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'claude-max', workingDirectory: 'none' })
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', next.id, 'A new session')
      // Session Expired is retried once by the session (a new agent refreshes), so its error comes after a first end
      const nextMessages = await until('the new session\'s error', async () => (await conn!.invoke<{ messages: Message[] }>('sessions:getMessages', next.id)).messages, list => list.at(-1)?.role === 'error', 60_000)
      const started = nextMessages.at(-1)!
      console.log(`key-proxy claude sign-in (revoked, new session): ${JSON.stringify({ role: started.role, content: started.content, errorCode: started.errorCode })}`)
      expect(started).toMatchObject({ role: 'error', errorCode: 'expired_oauth_token' })
      expect(sessionEvents(conn, from, next.id).filter(e => e.type === 'typed_error')).toHaveLength(1)
      expect(claude.tokenRequests.length - tokenRequests).toBe(1)
      expect(tokenNeedles().filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await claude.close()
      await anthropic.close()
    }
  }, 420_000)

  it('a ChatGPT sign-in: kept and refreshed by the runner; Pi holds a key naming the account and a token; a 401 is refreshed and sent again; a revoked sign-in fails the turn with the reason', async () => {
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const chatgpt = await startFakeChatGptSignIn({
      reply: 'RUN23_CHATGPT_REPLY through the proxy',
      hold: request => (request.tools && request.text.includes('RUN23_HOLD') ? held : undefined),
    })
    const port = new URL(chatgpt.url).host
    const runner = await spawnRunner({
      mode: 'dev',
      env: { NEXGILE_KEY_PROXY: '1', NEXGILE_TEST_ENABLED_SIGNINS: 'chatgpt', NEXGILE_TEST_PROVIDER_STANDINS: `chatgpt.com=${port},auth.openai.com=${port}` },
    })
    made.push(runner.dirs.root)
    // Each token as a whole, and each JWT's signature alone (the part no other token shares)
    const tokenNeedles = () => chatgpt.issued.flatMap((token, i) => {
      const kind = token.startsWith('rt_') ? 'refresh' : i % 3 === 1 ? 'id' : 'access'
      const parts = token.startsWith('rt_') ? [token] : [token, token.split('.')[2]!]
      return parts.flatMap((value, j) => keyForms(value).map(f => ({ ...f, form: `${kind} token ${value.slice(-6)}${j ? ' (signature)' : ''} ${f.form}` })))
    })
    type Message = { role: string; content: string; errorCode?: string; errorCanRetry?: boolean }
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      // Signed in as the web app does it: the sign-in page's address, the address it ended on pasted back, the
      // connection's setup and its test
      const start = await conn.invoke<{ authUrl?: string; flowId?: string; success?: boolean; error?: string }>('chatgpt:startOAuth', 'chatgpt-plus')
      expect(start.flowId).toBeString()
      expect(new URL(start.authUrl!).origin).toBe('https://auth.openai.com')
      expect(await conn.invoke<unknown>('chatgpt:completeOAuthFromUrl', start.flowId, chatgpt.callback(start.authUrl!))).toEqual({ success: true })
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', { slug: 'chatgpt-plus' })).toEqual({ success: true })
      expect(await conn.invoke<unknown>('LLM_Connection:test', 'chatgpt-plus')).toMatchObject({ success: true })
      expect(chatgpt.tokenRequests).toEqual([{ grant: 'authorization_code', granted: true }])

      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'chatgpt-plus', workingDirectory: 'none' })
      let from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'RUN23_HOLD please')
      const asked = () => chatgpt.requests.find(r => r.tools && r.text.includes('RUN23_HOLD'))
      await until('ChatGPT asked', () => !!asked() || chatgpt.requests.some(r => r.auth !== 'token') || sessionEvents(conn!, from, session.id).some(e => e.type === 'error' || e.type === 'complete'), Boolean, 60_000)
      console.log(`key-proxy chatgpt: ${chatgpt.requests.length} request(s) to ChatGPT: ${JSON.stringify(chatgpt.requests.map(r => ({ path: r.path, auth: r.auth, account: r.account, zstd: r.zstd, tools: r.tools })))}`)
      // Over HTTP (no WebSocket past the proxy), to the Codex backend, with the sign-in's access token and its account
      expect(asked()).toMatchObject({ path: '/backend-api/codex/responses', auth: 'token', account: true })
      expect(chatgpt.requests.filter(r => r.auth !== 'token' || !r.account)).toEqual([])
      const piPid = (await until('the Pi subprocess', () => piProcess(runner.proc.pid), pid => pid !== null, 10_000))!
      // The sign-in was good: no refresh
      expect(chatgpt.tokenRequests).toHaveLength(1)
      const environ = environOf(piPid)
      expect(environ).toContain('\0NEXGILE_KEY_PROXY_HOSTS=chatgpt.com\0')
      const needles = tokenNeedles()
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(piPid, needles)
      console.log(`key-proxy chatgpt: Pi pid ${piPid}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length} (${chatgpt.issued.length} tokens), ${dump.tokens.length} grant token(s)`)
      expect(dump.bytes).toBeGreaterThan(1_000_000)
      expect(dump.found).toEqual([])
      expect(dump.tokens.length).toBeGreaterThanOrEqual(1)

      release()
      await until('the ChatGPT turn complete', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 45_000)
      let { messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(messages.some(m => m.role === 'assistant' && m.content.includes('RUN23_CHATGPT_REPLY'))).toBe(true)

      // Every access token stops working (run out or revoked early): the next turn still answers, the proxy refreshing
      // the sign-in and sending the request again
      chatgpt.expireAccess()
      let tokenRequests = chatgpt.tokenRequests.length
      let requests = chatgpt.requests.length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'A second turn')
      await until('the turn after the tokens stopped working ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      ;({ messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id))
      const seen = chatgpt.requests.slice(requests).map(r => r.auth)
      console.log(`key-proxy chatgpt (tokens stopped working): ${JSON.stringify(seen)}, token requests ${chatgpt.tokenRequests.length - tokenRequests}`)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(messages.at(-1)).toMatchObject({ role: 'assistant' })
      expect(seen[0]).toBe('dead')
      expect(seen.filter(auth => auth === 'token').length).toBeGreaterThanOrEqual(seen.filter(auth => auth === 'dead').length)
      expect(seen.filter(auth => auth === 'none')).toEqual([])
      expect(chatgpt.tokenRequests.slice(tokenRequests)).toEqual([{ grant: 'refresh_token', granted: true }])

      // The sign-in is revoked: the next turn fails once with the reason, without asking again and again
      chatgpt.revoke()
      tokenRequests = chatgpt.tokenRequests.length
      requests = chatgpt.requests.length
      const refusedBefore = runnerEvents(runner.output(), 'key_proxy.refused').length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'A third turn')
      await until('the turn after the sign-in was revoked ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      // Pi's ChatGPT client sends a refused request up to twice more (its provider retries, which it applies to any
      // error), each answered from memory (OpenAI is asked once, below); a turn makes up to three model calls (the
      // turn, the reaction, the next message's suggestion)
      const refusals = (await settled(() => runnerEvents(runner.output(), 'key_proxy.refused').length)) - refusedBefore
      ;({ messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id))
      const failed = messages.at(-1)!
      console.log(`key-proxy chatgpt (revoked): ${JSON.stringify({ role: failed.role, content: failed.content, errorCode: failed.errorCode, errorCanRetry: failed.errorCanRetry })}, token requests after ${chatgpt.tokenRequests.length - tokenRequests}, ChatGPT requests ${chatgpt.requests.length - requests}, refusals ${refusals}`)
      expect(failed).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(failed.content).toContain(CHATGPT_SIGN_IN_REFUSED)
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'typed_error')).toHaveLength(1)
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'retry')).toEqual([])
      expect(refusals).toBeGreaterThan(0)
      expect(refusals).toBeLessThanOrEqual(9)
      // A new session is refused when it starts, with the same reason (the sign-in stays saved, to be signed in again
      // over), without asking OpenAI again
      const next = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'chatgpt-plus', workingDirectory: 'none' })
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', next.id, 'A new session')
      const nextMessages = await until('the new session\'s error', async () => (await conn!.invoke<{ messages: Message[] }>('sessions:getMessages', next.id)).messages, list => list.at(-1)?.role === 'error', 60_000)
      const started = nextMessages.at(-1)!
      console.log(`key-proxy chatgpt (revoked, new session): ${JSON.stringify({ role: started.role, content: started.content, errorCode: started.errorCode })}`)
      expect(started).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(started.content).toContain(CHATGPT_SIGN_IN_REFUSED)
      expect(chatgpt.tokenRequests.length - tokenRequests).toBe(1)
      expect(tokenNeedles().filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      release()
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await chatgpt.close()
    }
  }, 300_000)

  it('a GitHub Copilot sign-in: the runner gets each Copilot token; Pi holds a stand-in naming the API host and a token; a 401 gets a new token; a revoked sign-in fails the turn with the reason', async () => {
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const copilot = await startFakeCopilotSignIn({
      reply: 'RUN23_COPILOT_REPLY through the proxy',
      hold: request => (request.tools && request.text.includes('RUN23_HOLD') ? held : undefined),
    })
    const port = new URL(copilot.url).host
    const runner = await spawnRunner({
      mode: 'dev',
      env: { NEXGILE_KEY_PROXY: '1', NEXGILE_TEST_ENABLED_SIGNINS: 'copilot', NEXGILE_TEST_PROVIDER_STANDINS: `github.com=${port},api.github.com=${port},${copilot.apiHost}=${port}` },
    })
    made.push(runner.dirs.root)
    // Each token as a whole, and of a Copilot token its id and its signature alone (the parts no other token shares)
    const tokenNeedles = () => copilot.issued.flatMap(token => {
      const parts = token.startsWith('ghu_') ? [['GitHub token', token]] : [['Copilot token', token], ['Copilot token id', /tid=([^;]+)/.exec(token)![1]!], ['Copilot token signature', token.split('8kp=1:')[1]!]]
      return parts.flatMap(([kind, value]) => keyForms(value!).map(f => ({ ...f, form: `${kind} ${value!.slice(-6)} ${f.form}` })))
    })
    type Message = { role: string; content: string; errorCode?: string; errorCanRetry?: boolean }
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      // Signed in as the web app does it: the device flow (it answers once GitHub grants the code, which the stand-in
      // does on its second poll), then the connection's setup and its test
      const codes = conn.events.length
      expect(await conn.invoke<unknown>('copilot:startOAuth', 'github-copilot')).toEqual({ success: true })
      expect(conn.events.slice(codes).some(e => e.channel === 'copilot:deviceCode')).toBe(true)
      expect(copilot.tokenRequests.slice(0, 3)).toEqual([
        { grant: 'device_code', granted: false, reason: 'authorization_pending' },
        { grant: 'device_code', granted: true },
        { grant: 'copilot_token', granted: true },
      ])
      expect(await conn.invoke<unknown>('settings:setupLlmConnection', { slug: 'github-copilot' })).toEqual({ success: true })
      expect(await conn.invoke<unknown>('LLM_Connection:test', 'github-copilot')).toMatchObject({ success: true })
      // The sign-in accepted the gated model's policy, as it does on a computer
      expect(copilot.enabledModels()).toEqual(['claude-sonnet-5.5', 'claude-haiku-4.5'])

      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'github-copilot', workingDirectory: 'none' })
      let from = conn.events.length
      let tokenRequests = copilot.tokenRequests.length
      let requests = copilot.requests.length
      await conn.invoke('sessions:sendMessage', session.id, 'RUN23_HOLD please')
      const asked = () => copilot.requests.slice(requests).find(r => r.tools && r.text.includes('RUN23_HOLD'))
      await until('Copilot asked', () => !!asked() || copilot.requests.slice(requests).some(r => r.auth !== 'token') || sessionEvents(conn!, from, session.id).some(e => e.type === 'error' || e.type === 'complete'), Boolean, 60_000)
      console.log(`key-proxy copilot: ${copilot.requests.length - requests} request(s) to Copilot: ${JSON.stringify(copilot.requests.slice(requests).map(r => ({ path: r.path, auth: r.auth, api: r.api, tools: r.tools })))}`)
      // To the API host the sign-in names, with a live Copilot token
      expect(asked()).toMatchObject({ auth: 'token' })
      expect(asked()!.api).not.toBeNull()
      expect(copilot.requests.slice(requests).filter(r => r.auth !== 'token')).toEqual([])
      const piPid = (await until('the Pi subprocess', () => piProcess(runner.proc.pid), pid => pid !== null, 10_000))!
      // The Copilot token was good: GitHub not asked when the session started
      expect(copilot.tokenRequests.slice(tokenRequests)).toEqual([])
      const environ = environOf(piPid)
      expect(environ).toContain(`\0NEXGILE_KEY_PROXY_HOSTS=${copilot.apiHost}\0`)
      const needles = tokenNeedles()
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(piPid, needles)
      console.log(`key-proxy copilot: Pi pid ${piPid}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length} (${copilot.issued.length} tokens), ${dump.tokens.length} grant token(s)`)
      expect(dump.bytes).toBeGreaterThan(1_000_000)
      expect(dump.found).toEqual([])
      expect(dump.tokens.length).toBeGreaterThanOrEqual(1)

      release()
      await until('the Copilot turn complete', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 45_000)
      let { messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(messages.some(m => m.role === 'assistant' && m.content.includes('RUN23_COPILOT_REPLY'))).toBe(true)

      // Every Copilot token stops working (run out early): the next turn still answers, the proxy getting a new
      // Copilot token and sending the request again
      copilot.expireAccess()
      tokenRequests = copilot.tokenRequests.length
      requests = copilot.requests.length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'A second turn')
      await until('the turn after the tokens stopped working ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      ;({ messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id))
      const seen = copilot.requests.slice(requests).map(r => r.auth)
      console.log(`key-proxy copilot (tokens stopped working): ${JSON.stringify(seen)}, token requests ${JSON.stringify(copilot.tokenRequests.slice(tokenRequests))}`)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(messages.at(-1)).toMatchObject({ role: 'assistant' })
      expect(seen[0]).toBe('dead')
      expect(seen.filter(auth => auth === 'token').length).toBeGreaterThanOrEqual(seen.filter(auth => auth === 'dead').length)
      expect(seen.filter(auth => auth === 'none')).toEqual([])
      expect(copilot.tokenRequests.slice(tokenRequests)).toEqual([{ grant: 'copilot_token', granted: true }])

      // The GitHub sign-in is revoked: the next turn fails once with the reason, without asking again and again
      copilot.revoke()
      tokenRequests = copilot.tokenRequests.length
      requests = copilot.requests.length
      const refusedBefore = runnerEvents(runner.output(), 'key_proxy.refused').length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'A third turn')
      await until('the turn after the sign-in was revoked ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      const refusals = (await settled(() => runnerEvents(runner.output(), 'key_proxy.refused').length)) - refusedBefore
      ;({ messages } = await conn.invoke<{ messages: Message[] }>('sessions:getMessages', session.id))
      const failed = messages.at(-1)!
      console.log(`key-proxy copilot (revoked): ${JSON.stringify({ role: failed.role, content: failed.content, errorCode: failed.errorCode, errorCanRetry: failed.errorCanRetry })}, token requests after ${JSON.stringify(copilot.tokenRequests.slice(tokenRequests))}, Copilot requests ${copilot.requests.length - requests}, refusals ${refusals}`)
      expect(failed).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(failed.content).toContain(COPILOT_SIGN_IN_REFUSED)
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'typed_error')).toHaveLength(1)
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'retry')).toEqual([])
      expect(refusals).toBeGreaterThan(0)
      expect(refusals).toBeLessThanOrEqual(9)
      expect(copilot.tokenRequests.slice(tokenRequests)).toEqual([{ grant: 'copilot_token', granted: false, reason: 'bad_credentials' }])
      // A new session is refused when it starts, with the same reason (the sign-in stays saved, to be signed in again
      // over), without asking GitHub again
      const next = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'github-copilot', workingDirectory: 'none' })
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', next.id, 'A new session')
      const nextMessages = await until('the new session\'s error', async () => (await conn!.invoke<{ messages: Message[] }>('sessions:getMessages', next.id)).messages, list => list.at(-1)?.role === 'error', 60_000)
      const started = nextMessages.at(-1)!
      console.log(`key-proxy copilot (revoked, new session): ${JSON.stringify({ role: started.role, content: started.content, errorCode: started.errorCode })}`)
      expect(started).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(started.content).toContain(COPILOT_SIGN_IN_REFUSED)
      expect(copilot.tokenRequests.length - tokenRequests).toBe(1)
      expect(tokenNeedles().filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      release()
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await copilot.close()
    }
  }, 300_000)

  /**
   * Puts a connection into the runner's config before it starts, with the engine workspace (as `dev-workspace.ts`
   * does): the cloud's setup refuses a connection that reads a sign-in file, so there is no other way in yet (#580).
   */
  function seedConnection(dirs: RunnerDirs, connection: Record<string, unknown>): void {
    seedEngineWorkspace(dirs)
    const storage = join(RUNNER_DIR, '..', '..', 'packages', 'shared', 'src', 'config', 'storage', 'llm-connections.ts')
    const out = Bun.spawnSync([process.execPath, '-e', `const { addLlmConnection } = await import(${JSON.stringify(storage)}); if (!addLlmConnection(JSON.parse(process.env.SEED_CONNECTION))) throw new Error('not added')`], {
      cwd: RUNNER_DIR,
      env: { PATH: process.env.PATH ?? '', HOME: dirs.home, NEXGILE_CONFIG_DIR: dirs.config, SEED_CONNECTION: JSON.stringify(connection) },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (out.exitCode !== 0) throw new Error(`seeding the connection failed: ${out.stderr.toString().slice(-400)}`)
  }

  it('Qwen Code: the runner reads and refreshes the sign-in; no access or refresh token in the agent; a 401 is refreshed and sent again; a revoked sign-in fails the turn with Qwen\'s reason', async () => {
    const host = 'portal.qwen.ai'
    const model = 'qwen3-coder-plus'
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const llm = await startFakeLlmServer({
      reply: 'RUN23_QWEN_REPLY through the proxy',
      model,
      respond: body => (Array.isArray(body?.tools) && lastUserText(body).includes('RUN23_HOLD') ? { content: 'RUN23_QWEN_REPLY through the proxy ', holdUntil: held } : undefined),
    })
    const qwen = await startFakeQwen({ model: llm.baseUrl })
    const port = new URL(qwen.url).host
    // The Qwen client's sign-in file, in a folder of the runner's own; its access token runs out in two minutes, so the
    // runner refreshes it when the session starts
    const dirs = runnerDirs()
    made.push(dirs.root)
    const qwenDir = join(dirs.root, 'qwen')
    mkdirSync(qwenDir, { mode: 0o700 })
    const file = join(qwenDir, 'oauth_creds.json')
    writeFileSync(file, JSON.stringify(qwen.signIn(host, 2 * 60_000)), { mode: 0o600 })
    // The connection as the setup makes it from the file (`qwenBaseUrl` is its resource_url)
    const setup = resolveCatalogProviderSetup({ providerPreset: 'qwen-code', credentialsPath: file, defaultModel: model, models: [model] }, { isNewConnection: true, qwenBaseUrl: `https://${host}/v1` })
    if (!setup?.ok) throw new Error(`the Qwen Code setup failed: ${JSON.stringify(setup)}`)
    seedConnection(dirs, { slug: 'qwen-code', ...setup.updates, createdAt: Date.now() })
    const runner = await spawnRunner({ mode: 'dev', dirs, env: { NEXGILE_KEY_PROXY: '1', NEXGILE_TEST_PROVIDER_STANDINS: `chat.qwen.ai=${port},${host}=${port}` } })
    const tokenNeedles = () => qwen.issued.flatMap(token => keyForms(token).map(f => ({ ...f, form: `${token.startsWith('qwenRT') ? 'refresh' : 'access'} token ${token.slice(0, 8)}… ${f.form}` })))
    let conn: RpcConn | null = null
    try {
      await runner.waitReady(30_000)
      conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
      const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
      await conn.invoke('window:switchWorkspace', wsId)
      // The cloud's setup still refuses a Qwen Code connection (no sign-in file is brought there yet)
      const refusedSetup = await conn.invoke<{ success: boolean; error?: string }>('settings:setupLlmConnection', { slug: 'pi-api-key', providerPreset: 'qwen-code', credentialsPath: file, defaultModel: model, models: [model] })
      console.log(`key-proxy qwen: the cloud's setup answers ${JSON.stringify(refusedSetup)}`)
      expect(refusedSetup.success).toBe(false)

      const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'qwen-code', workingDirectory: 'none' })
      let from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'RUN23_HOLD please')
      const asked = () => llm.requests.find(r => Array.isArray(r.body?.tools) && lastUserText(r.body).includes('RUN23_HOLD'))
      await until('Qwen asked', () => !!asked() || qwen.requests.some(r => r.auth !== 'token') || sessionEvents(conn!, from, session.id).some(e => e.type === 'error' || e.type === 'complete'), Boolean, 60_000)
      expect(qwen.requests.filter(r => r.auth !== 'token')).toEqual([])
      expect(asked()).toBeDefined()
      const piPid = (await until('the Pi subprocess', () => piProcess(runner.proc.pid), pid => pid !== null, 10_000))!

      // Refreshed once when the session started; the file holds the new sign-in (refresh token replaced), owner-only
      expect(qwen.tokenRequests).toEqual([{ granted: true }])
      const saved = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown>
      expect(saved).toMatchObject({ access_token: qwen.issued[2], refresh_token: qwen.issued[3], resource_url: host })
      expect(statSync(file).mode & 0o777).toBe(0o600)
      const environ = environOf(piPid)
      expect(environ).toContain(`\0NEXGILE_KEY_PROXY_HOSTS=${host}\0`)
      const needles = tokenNeedles()
      expect(needles.filter(n => Buffer.from(environ).includes(n.bytes)).map(n => n.form)).toEqual([])
      const dump = await scanCoreDump(piPid, needles)
      console.log(`key-proxy qwen: Pi pid ${piPid}, core dump ${(dump.bytes / 1e6).toFixed(0)} MB, forms found ${dump.found.length} of ${needles.length} (${qwen.issued.length} tokens), ${dump.tokens.length} token(s)`)
      expect(dump.bytes).toBeGreaterThan(1_000_000)
      expect(dump.found).toEqual([])
      expect(dump.tokens.length).toBeGreaterThanOrEqual(1)

      release()
      await until('the Qwen turn complete', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 45_000)
      let { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string; errorCode?: string; errorCanRetry?: boolean }> }>('sessions:getMessages', session.id)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(messages.some(m => m.role === 'assistant' && m.content.includes('RUN23_QWEN_REPLY'))).toBe(true)

      // Every access token stops working (run out or revoked early): the next turn still answers, the proxy refreshing
      // the sign-in and sending the request again
      qwen.expireAccess()
      let tokenRequests = qwen.tokenRequests.length
      let requests = qwen.requests.length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'A second turn')
      await until('the turn after the tokens stopped working ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      ;({ messages } = await conn.invoke<{ messages: Array<{ role: string; content: string; errorCode?: string; errorCanRetry?: boolean }> }>('sessions:getMessages', session.id))
      console.log(`key-proxy qwen (tokens stopped working): ${JSON.stringify(qwen.requests.slice(requests).map(r => r.auth))}, token requests ${qwen.tokenRequests.length - tokenRequests}`)
      expect(messages.filter(m => m.role === 'error')).toEqual([])
      expect(messages.at(-1)).toMatchObject({ role: 'assistant' })
      // Each request sent with a dead token was sent again with the new one; requests that came together (the turn
      // and the chat's title) share one refresh
      const seen = qwen.requests.slice(requests).map(r => r.auth)
      expect(seen[0]).toBe('dead')
      expect(seen.filter(auth => auth === 'token').length).toBeGreaterThanOrEqual(seen.filter(auth => auth === 'dead').length)
      expect(seen.filter(auth => auth === 'none')).toEqual([])
      expect(qwen.tokenRequests.slice(tokenRequests)).toEqual([{ granted: true }])
      expect(JSON.parse(readFileSync(file, 'utf-8')).access_token).toBe(qwen.issued.at(-2))

      // The sign-in is revoked: the next turn fails once with Qwen's reason, without asking again and again
      qwen.revoke()
      tokenRequests = qwen.tokenRequests.length
      requests = qwen.requests.length
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', session.id, 'A third turn')
      await until('the turn after the sign-in was revoked ends', () => sessionEvents(conn!, from, session.id), list => list.some(e => e.type === 'complete'), 60_000)
      ;({ messages } = await conn.invoke<{ messages: Array<{ role: string; content: string; errorCode?: string; errorCanRetry?: boolean }> }>('sessions:getMessages', session.id))
      const failed = messages.at(-1)!
      console.log(`key-proxy qwen (revoked): ${JSON.stringify(failed.content)}, token requests after ${qwen.tokenRequests.length - tokenRequests}, model requests ${qwen.requests.length - requests}`)
      expect(failed).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(failed.content).toBe('Invalid Credentials: Qwen refused the connection\'s Qwen Code sign-in (invalid_grant: The refresh token is invalid or has been revoked.). It may have been revoked or run out: sign in with the Qwen client again.')
      expect(sessionEvents(conn, from, session.id).filter(e => e.type === 'typed_error')).toHaveLength(1)
      // A new session is refused when it starts, with the same reason
      const next = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'qwen-code', workingDirectory: 'none' })
      from = conn.events.length
      await conn.invoke('sessions:sendMessage', next.id, 'A new session')
      await until('the new session\'s turn ends', () => sessionEvents(conn!, from, next.id), list => list.some(e => e.type === 'complete'), 60_000)
      const started = (await conn.invoke<{ messages: Array<{ role: string; content: string; errorCode?: string; errorCanRetry?: boolean }> }>('sessions:getMessages', next.id)).messages.at(-1)!
      expect(started).toMatchObject({ role: 'error', errorCode: 'invalid_credentials', errorCanRetry: false })
      expect(started.content).toBe(failed.content)
      // Qwen was asked for a token once after the revoke: the refusal is kept, not asked again in a loop
      expect(qwen.tokenRequests.length - tokenRequests).toBe(1)
      expect(runnerEvents(runner.output(), 'key_proxy.refused').map(f => f.result)).toContain('credential_refused')
      expect(tokenNeedles().filter(n => Buffer.from(runner.output()).includes(n.bytes)).map(n => n.form)).toEqual([])
      expect(runner.output()).not.toContain(file)
      await deepSeekTurn(conn, wsId, runner)
    } finally {
      release()
      await conn?.close()
      if (runner.proc.exitCode === null) await runner.stop('SIGTERM', 20_000).catch(() => runner.stop('SIGKILL'))
      await qwen.close()
      await llm.close()
    }
  }, 300_000)

  it('control: without the proxy the same check finds the key in the agent\'s memory', async () => {
    const key = newKey()
    await heldTurn({ proxy: false, key }, async ({ piPid }) => {
      expect(environOf(piPid)).not.toContain('NEXGILE_KEY_PROXY_URL=')
      const { found, bytes } = await scanCoreDump(piPid, keyForms(key))
      console.log(`key-proxy control: core dump ${(bytes / 1e6).toFixed(0)} MB, key forms found without the proxy: ${found.join(', ')}`)
      expect(found).toContain('as written')
    })
  }, 180_000)
})
