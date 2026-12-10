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
 * After each, with DEEPSEEK_API_KEY set, a DeepSeek session (deepseek-chat) on the same runner answers through the
 * key swap, and the key is in no process of the runner's tree nor its output.
 *
 * Linux only (`/proc`, gcore). About two minutes.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { randomInt } from 'node:crypto'
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeAnthropicServer } from '../../../electron/e2e/support/fake-anthropic-server.ts'
import { startFakeLlmServer, lastUserText, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { processTree } from '../key-proxy/proxy.ts'
import { lastBedrockUserText, startFakeBedrock } from './helpers/fake-bedrock.ts'
import { keyForms } from './helpers/key-forms.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, runnerEvents, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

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

/** What a core dump of `pid` (it keeps running) holds: which of `needles` (by name), and the key proxy tokens. */
async function scanCoreDump(pid: number, needles: Array<{ form: string; bytes: Buffer }>): Promise<{ bytes: number; found: string[]; tokens: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'run20-core-'))
  made.push(dir)
  const proc = Bun.spawn([gcore!, '-o', join(dir, 'core'), String(pid)], { stdout: 'pipe', stderr: 'pipe' })
  const code = await proc.exited
  const file = readdirSync(dir).find(name => name.startsWith('core'))
  if (code !== 0 || !file) throw new Error(`gcore exited ${code}: ${(await new Response(proc.stderr).text()).slice(-400)}`)
  const path = join(dir, file)
  // A Bun process's dump is gigabytes: read it in pieces, each overlapping the last by the longest needle
  const overlap = Math.max(64, ...needles.map(n => n.bytes.length))
  const found = new Set<string>()
  const tokens = new Set<string>()
  const chunk = Buffer.alloc(32 * 1024 * 1024)
  const fd = openSync(path, 'r')
  try {
    let position = 0
    let carried = 0
    for (;;) {
      const read = readSync(fd, chunk, carried, chunk.length - carried, position)
      if (read === 0) break
      position += read
      const view = chunk.subarray(0, carried + read)
      for (const n of needles) if (!found.has(n.form) && view.includes(n.bytes)) found.add(n.form)
      for (const t of view.toString('latin1').match(/nxkp_[A-Za-z0-9_-]{43}/g) ?? []) tokens.add(t)
      carried = Math.min(overlap, view.length)
      view.copy(chunk, 0, view.length - carried)
    }
    return { bytes: statSync(path).size, found: [...found], tokens: [...tokens] }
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
