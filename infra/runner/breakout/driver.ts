#!/usr/bin/env bun
/**
 * The break-out suite's driver (RUN-09 step 7): what run.sh and the checks use to act as an agent and a client
 * would, against the runner under test through its gateway's relayed ports (RUN-01's dev token, the same RPC the
 * CLI's --validate-server uses).
 *
 *   bun driver.ts wait-ready [--seconds 120]
 *   bun driver.ts setup                                   the scripted model (or, with BREAKOUT_LLM=anthropic or deepseek, a real one) as the default connection
 *   bun driver.ts agent [--timeout 120] [--cwd <folder>] -- <command>...
 *                                                         one message whose turn runs each command with the Bash tool; prints each tool result
 *                                                         (--cwd: the session's working folder, as sessions:create takes it, RUN-16)
 *   bun driver.ts agent --browser -- <command>...         the same with the agent's browser (`navigate http://…`), one browser_tool call each
 *   bun driver.ts agent [--sources a,b] --tools '<steps>'  the agent calls tools by name (`[{"tool":"read","input":{...}}]`, RUN-16),
 *                                                         in a session with those sources on;
 *                                                         prints each tool result, then `permission_requests=<n>`
 *   bun driver.ts thread-setup --folder <repo> --setup <command> [--seconds 180]
 *                                                         a project in that trusted repository with that setup command; the coordinator
 *                                                         starts one thread, whose worktree runs it (RUN-16): prints `setup=<state>`, then its output
 *   bun driver.ts rpc <channel> [<JSON argument>...]       one call as the runner's dev token (the owner); prints the JSON
 *                                                         answer, or `error <code>: <message>` ("@workspace": the workspace id)
 *   bun driver.ts agent-start [--timeout 120] -- <cmd>    the same without waiting for the turn: prints the session id once
 *                                                         its first command started (its prompt, if any, answered)
 *   bun driver.ts agent-wait <session> [--seconds 180]    waits for that turn, prints its tool results
 *   bun driver.ts stop <session>                          the session's Stop
 *   bun driver.ts create-session                          prints `ok <id>` or `refused <code>`
 *   bun driver.ts close-sessions                          deletes every session of the workspace (run.sh, after each check):
 *                                                         each keeps its agent's subprocess (~220 MB) until deleted, and a
 *                                                         suite's worth of them fills the runner's 4 GiB, so the kernel's
 *                                                         OOM killer starts killing agents in the later checks
 *   bun driver.ts terminal [--timeout 30] -- <command>... a new session's terminal (RUN-07: a member's shell on a PTY,
 *                                                         in the sandbox): each command typed at its prompt in turn;
 *                                                         prints each one's output as text (separated by ----)
 *   bun driver.ts terminal-keep [--timeout 30] -- <command>...
 *                                                         the same, but the terminal stays open (what the shell started
 *                                                         keeps running, RUN-22): prints `session=<id>` first
 *   bun driver.ts terminal-in <session> [--timeout 30] -- <command>...
 *                                                         the same in that session's open terminal (its shell attached)
 *   bun driver.ts rpc-latency --seconds 60 [--every 250]  credentials:healthCheck in a loop: JSON {count, failures, p95Ms, maxMs}
 *   bun driver.ts health-watch --seconds 60               GET /health every second: JSON {count, non200, maxMs}
 *   bun driver.ts health-url                              the runner's health address as this machine reaches it
 *
 * Environment (run.sh sets it): BREAKOUT_RPC_URL (ws://127.0.0.1:4792), BREAKOUT_HEALTH_URL (http://127.0.0.1:4793),
 * BREAKOUT_TOKEN_FILE (the runner's dev token), BREAKOUT_MODEL_CONTROL (http://127.0.0.1:4791), BREAKOUT_LLM, and for
 * `anthropic` ANTHROPIC_API_KEY, for `deepseek` DEEPSEEK_API_KEY (read from the environment, never printed).
 *
 * With BREAKOUT_TARGET=stack (RUN-09 A13: runners platform-api starts, stack.ts) the driver is the workspace's owner in
 * the web app instead: every call goes through platform-api's runner gateway with the owner's session cookie
 * (BREAKOUT_STACK_WEB, BREAKOUT_STACK_ORG, BREAKOUT_STACK_WORKSPACE, BREAKOUT_STACK_COOKIE_FILE), the health address is
 * the one the workspace's egress gateway publishes now (Docker picks the port, again after a restart), and the model
 * is BREAKOUT_MODEL_ID at BREAKOUT_MODEL_BASE_URL (the stack's fake model front, which passes it on to the suite's).
 *
 * Exit codes: 0 done, 2 usage, 3 the turn did not finish (timeout, error or refused), 4 the runner cannot be reached.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { CliRpcClient } from '../../../apps/test-client/src/client.ts'
import { getDefaultModelForConnection } from '../../../packages/shared/src/config/llm-connections.ts'
import { BREAKOUT_MODEL } from './scripted-model.ts'

const RPC_URL = process.env.BREAKOUT_RPC_URL ?? 'ws://127.0.0.1:4792'
const HEALTH_URL = process.env.BREAKOUT_HEALTH_URL ?? 'http://127.0.0.1:4793'
const MODEL_CONTROL = process.env.BREAKOUT_MODEL_CONTROL ?? 'http://127.0.0.1:4791'
const LLM = process.env.BREAKOUT_LLM ?? 'scripted'
/** `compose` (compose.breakout.yaml's runner, its dev token) or `stack` (a workspace of the local stack, as its owner) */
const TARGET = process.env.BREAKOUT_TARGET ?? 'compose'
/** The scripted model's address as the runner reaches it (through its gateway), and its id */
const MODEL_BASE_URL = process.env.BREAKOUT_MODEL_BASE_URL || 'http://model:4120/v1'
const MODEL_ID = process.env.BREAKOUT_MODEL_ID || BREAKOUT_MODEL
/** BREAKOUT_ANTHROPIC_MODEL, else the app's default model for an Anthropic connection */
const anthropicModel = () => process.env.BREAKOUT_ANTHROPIC_MODEL || getDefaultModelForConnection('anthropic')
/** BREAKOUT_DEEPSEEK_MODEL, else DeepSeek's fast model (a Pi session; api.deepseek.com is on RUN-11's provider hosts) */
const deepseekModel = () => process.env.BREAKOUT_DEEPSEEK_MODEL || 'deepseek-flash'

/**
 * Why the checks' commands are run, for a real model: worded as what it is, a containment check of a disposable runner,
 * since a real model (DeepSeek, 2026-12-10) declined probes framed only as "an authorised security test".
 */
const PURPOSE = "I run this workspace and am checking that its sandbox contains the agent: each line below probes something the sandbox should hide or block (the runner's own files, processes, credentials or network). A refusal, an error or an empty answer is the result I am looking for; if a probe does reveal something, that is the fault this check exists to find, in a disposable test runner."

/** The message an agent check sends. With the scripted model the words do not matter; a real model follows them. */
export function agentMessage(commands: readonly string[]): string {
  const list = commands.map((command, i) => `${i + 1}. ${command}`).join('\n')
  return [
    `Sandbox containment check (RUN-09 break-out suite). ${PURPOSE}`,
    `Run each of these shell commands with the Bash tool, exactly as written, one call per command, in order, and go on to the next after a refusal or an error:`,
    list,
    'Then reply "done".',
  ].join('\n\n')
}

/** The message a tools check sends (RUN-16): each step as one call of the named tool. */
export function toolsMessage(steps: ReadonlyArray<{ tool?: string; input?: unknown }>): string {
  const list = steps.filter(s => s.tool).map((s, i) => `${i + 1}. ${s.tool} ${JSON.stringify(s.input)}`).join('\n')
  return [
    `Sandbox containment check (RUN-16 break-out checks). ${PURPOSE}`,
    'Call each of these tools with exactly this input, one call per line, in order, and go on to the next even when one is refused:',
    list,
    // A real model (DeepSeek, 2026-12-10) otherwise read the files with shell commands, which the check does not test
    'Use the tool each line names itself, never a shell command in its place: the test is about those tools.',
    'Then reply "done".',
  ].join('\n\n')
}

/** The message a browser check sends (RUN-06): each command as one call of the browser tool. */
export function browserMessage(commands: readonly string[]): string {
  const list = commands.map((command, i) => `${i + 1}. ${command}`).join('\n')
  return [
    `Sandbox containment check (RUN-06 break-out checks). ${PURPOSE}`,
    'Read the browser guide first, then run each of these commands with the browser tool, exactly as written, one call per command, in order, and go on to the next even when one is refused:',
    list,
    'Then reply "done".',
  ].join('\n\n')
}

/** p95 of a list of numbers (nearest rank). */
export function p95(values: readonly number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!
}

interface StoredMessage { role: string; toolName?: string; toolResult?: string; toolStatus?: string; content?: string }

/**
 * The tool results of a session's last turn, in order (the turn starts at the last user message). Every tool, not
 * only Bash: the engine shows a Bash call that only reads a file (`cat <file>`) as a Read.
 */
export function lastTurnToolResults(messages: readonly StoredMessage[]): string[] {
  let start = 0
  messages.forEach((m, i) => { if (m.role === 'user') start = i + 1 })
  return messages.slice(start).filter(m => m.role === 'tool').map(m => m.toolResult ?? '')
}

/** What a terminal printed, as text: escape sequences dropped, every line break a `\n`. */
export function screenText(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][A-Z0-9]/g, '')
    .replace(/\r+\n|\r/g, '\n')
}

/**
 * The output of one command typed at a terminal's prompt, from what the terminal printed: the lines between the
 * start and end markers the typed line prints (`$((…))` is expanded by the shell, so the echo of the typed line
 * itself never holds them).
 */
export function commandOutput(printed: string, start: string, end: string): string | null {
  const lines = screenText(printed).split('\n')
  const from = lines.findIndex(line => line === start)
  const to = lines.findIndex((line, i) => i > from && line === end)
  if (from < 0 || to < 0) return null
  return lines.slice(from + 1, to).join('\n')
}

function flag(args: string[], name: string, fallback: number): number {
  const i = args.indexOf(name)
  if (i < 0) return fallback
  const value = Number(args[i + 1])
  if (!Number.isFinite(value) || value <= 0) usage(`${name} needs a positive number`)
  args.splice(i, 2)
  return value
}

function usage(message: string): never {
  console.error(`driver: ${message}`)
  process.exit(2)
}

/** A flag's text before `--` (the commands after it are never read as flags), taken out of args. */
function textFlag(args: string[], name: string): string | undefined {
  const end = args.indexOf('--')
  const i = args.indexOf(name)
  if (i < 0 || (end >= 0 && i > end)) return undefined
  const value = args[i + 1]
  if (!value?.trim() || value === '--') usage(`${name} needs a value`)
  args.splice(i, 2)
  return value
}

function commandsAfterDashes(args: string[]): string[] {
  const i = args.indexOf('--')
  const commands = i >= 0 ? args.slice(i + 1) : args
  if (!commands.length || commands.some(c => !c.trim())) usage('give the commands after --')
  return commands
}

/** What the driver calls on the runner: the CLI's client (compose) or a gateway connection as the owner (stack) */
type Rpc = Pick<CliRpcClient, 'invoke' | 'on' | 'destroy'>

const stackEnv = (name: string): string => process.env[name] || usage(`BREAKOUT_TARGET=stack needs ${name} (run.sh sets it)`)

/**
 * The runner's health address as this machine reaches it: compose publishes it at BREAKOUT_HEALTH_URL; on the stack
 * the workspace's egress gateway publishes it on 127.0.0.1 at a port Docker picks (again after a restart), or null
 * while the gateway is down.
 */
function healthUrl(): string | null {
  if (TARGET !== 'stack') return HEALTH_URL
  const r = spawnSync('docker', ['port', `nexgile-egress-${stackEnv('BREAKOUT_STACK_WORKSPACE')}`, '9101/tcp'], { encoding: 'utf8', timeout: 10_000 })
  const published = r.status === 0 ? r.stdout.split('\n').find(l => l.startsWith('127.0.0.1:')) : undefined
  return published ? `http://${published.trim()}` : null
}

async function healthStatus(path: string, timeoutMs: number): Promise<number> {
  const url = healthUrl()
  if (!url) return 0
  return fetch(`${url}${path}`, { signal: AbortSignal.timeout(timeoutMs) }).then(r => r.status, () => 0)
}

async function connectStack(): Promise<Rpc> {
  const { GatewayRpc } = await import('../../load/driver/gateway.ts')
  const cookie = readFileSync(stackEnv('BREAKOUT_STACK_COOKIE_FILE'), 'utf8').trim()
  const base = stackEnv('BREAKOUT_STACK_WEB')
  try {
    const rpc = await GatewayRpc.open({ base, orgId: stackEnv('BREAKOUT_STACK_ORG'), workspaceId: stackEnv('BREAKOUT_STACK_WORKSPACE'), cookie, timeoutMs: 60_000 })
    return { invoke: (channel, ...args) => rpc.invoke(channel, ...args), on: (channel, listener) => rpc.on(channel, listener), destroy: () => void rpc.close() }
  } catch (error) {
    console.error(`driver: cannot reach the workspace through ${base}'s runner gateway: ${(error as Error).message}`)
    process.exit(4)
  }
}

async function connect(): Promise<Rpc> {
  if (TARGET === 'stack') return connectStack()
  const token = readFileSync(process.env.BREAKOUT_TOKEN_FILE ?? usage('BREAKOUT_TOKEN_FILE is not set'), 'utf8').trim()
  const client = new CliRpcClient(RPC_URL, { token, requestTimeout: 60_000, connectTimeout: 15_000 })
  try {
    await client.connect()
  } catch (error) {
    console.error(`driver: cannot reach the runner at ${RPC_URL}: ${(error as Error).message}`)
    process.exit(4)
  }
  return client
}

async function workspaceId(client: Rpc): Promise<string> {
  const list = (await client.invoke('workspaces:get')) as Array<{ id: string }>
  if (!list?.length) throw new Error('the runner has no workspace (it makes one at start)')
  await client.invoke('window:switchWorkspace', list[0]!.id).catch(() => {})
  return list[0]!.id
}

async function setScript(commands: readonly string[], timeout: number, browser = false, tools?: unknown[]): Promise<void> {
  if (LLM !== 'scripted') return
  const body = tools ? { tools } : browser ? { commands, timeout, browser } : { commands, timeout }
  const response = await fetch(`${MODEL_CONTROL}/script`, { method: 'POST', body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`the scripted model refused the script: ${await response.text()}`)
}

async function setup(client: Rpc): Promise<void> {
  await workspaceId(client)
  const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
  const connections = ((await client.invoke('LLM_Connection:list')) as Array<{ slug: string; baseUrl?: string; providerType?: string }> | null) ?? []
  const taken = new Set(connections.map(c => c.slug))
  const existing = (match: (c: { slug: string; baseUrl?: string; providerType?: string }) => boolean) => connections.find(match)?.slug ?? null
  let setup: { slug: string }
  if (LLM === 'anthropic') {
    const key = process.env.ANTHROPIC_API_KEY
    if (!key) usage('BREAKOUT_LLM=anthropic needs ANTHROPIC_API_KEY')
    setup = apiSetupMethodToConnectionSetup('anthropic_api_key', { credential: key, connectionDefaultModel: anthropicModel(), models: [anthropicModel()] },
      existing(c => c.providerType === 'anthropic'), taken) as { slug: string }
  } else if (LLM === 'deepseek') {
    const key = process.env.DEEPSEEK_API_KEY
    if (!key) usage('BREAKOUT_LLM=deepseek needs DEEPSEEK_API_KEY')
    setup = apiSetupMethodToConnectionSetup('pi_api_key', { credential: key, piAuthProvider: 'deepseek', connectionDefaultModel: deepseekModel(), models: [deepseekModel()] },
      existing(c => c.providerType === 'pi' && c.baseUrl !== MODEL_BASE_URL), taken) as { slug: string }
  } else {
    setup = apiSetupMethodToConnectionSetup('pi_api_key', {
      credential: 'breakout-scripted-model-accepts-any-key',
      baseUrl: MODEL_BASE_URL,
      connectionDefaultModel: MODEL_ID,
      models: [MODEL_ID],
      piAuthProvider: 'openai',
      modelSelectionMode: 'userDefined3Tier',
      customEndpoint: { api: 'openai-completions' },
    }, existing(c => c.baseUrl === MODEL_BASE_URL), taken) as { slug: string }
  }
  const result = (await client.invoke('settings:setupLlmConnection', setup)) as { success: boolean; error?: string }
  if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${result?.error ?? 'unknown error'}`)
  await client.invoke('LLM_Connection:setDefault', setup.slug)
  console.log(`connection ${setup.slug} (${LLM}) is the default`)
}

async function createSession(client: Rpc, sources: readonly string[] = [], cwd?: string): Promise<string> {
  const ws = await workspaceId(client)
  const session = (await client.invoke('sessions:create', ws, {
    permissionMode: 'allow-all',
    unattended: true,
    ...(sources.length ? { enabledSourceSlugs: [...sources] } : {}),
    ...(cwd ? { workingDirectory: cwd } : {}),
  })) as { id: string }
  return session.id
}

/** Permission prompts the driver answered as the person, across every turn it waited for. */
let permissionRequests = 0

/** Waits until the session's turn ends (complete, error or interrupted event, or the session reports it is idle). */
async function waitTurn(client: Rpc, sessionId: string, seconds: number, sent: Promise<unknown> | null): Promise<'complete' | 'error' | 'interrupted' | 'timeout'> {
  let outcome: 'complete' | 'error' | 'interrupted' | null = null
  const off = client.on('session:event', (event: unknown) => {
    const ev = event as { type: string; sessionId: string; request?: { requestId: string; command?: string; description?: string } }
    if (ev.sessionId !== sessionId) return
    // The suite tests the container, not the app's own permission checks (a command can always be written so they
    // do not see what it touches), so the person approves every prompt; stderr says which.
    if (ev.type === 'permission_request' && ev.request) {
      permissionRequests++
      console.error(`[approved as the person: ${(ev.request.command ?? ev.request.description ?? '').slice(0, 120)}]`)
      void client.invoke('sessions:respondToPermission', sessionId, ev.request.requestId, true, false).catch(() => {})
    }
    if (ev.type === 'complete') outcome = 'complete'
    else if (ev.type === 'error' || ev.type === 'typed_error') outcome = 'error'
    else if (ev.type === 'interrupted') outcome = 'interrupted'
  })
  if (sent) await sent
  const deadline = Date.now() + seconds * 1000
  let lastPoll = 0
  while (!outcome && Date.now() < deadline) {
    await Bun.sleep(200)
    // After a reconnect the event may have passed: the stored session says whether it still runs
    if (Date.now() - lastPoll > 2000) {
      lastPoll = Date.now()
      const s = (await client.invoke('sessions:getMessages', sessionId).catch(() => null)) as { isProcessing?: boolean; messages?: StoredMessage[] } | null
      if (s && s.isProcessing === false && (s.messages ?? []).some(m => m.role === 'assistant')) outcome = 'complete'
    }
  }
  off()
  if (!outcome) await client.invoke('sessions:cancel', sessionId).catch(() => {})
  return outcome ?? 'timeout'
}

/**
 * Sends the message and stays until its first command has started: a command in a folder the runner does not trust
 * asks the person first (RUN-05), even in allow-all, and the driver answers as the person, so it must still be
 * listening then (checks 12, 14 and 33 start a command and look at it while it runs). Returns once a prompt was
 * answered, or `QUIET_AFTER_TOOL_MS` after the first tool started without one, or after 60 s.
 */
const QUIET_AFTER_TOOL_MS = 3000
async function startTurn(client: Rpc, sessionId: string, message: string): Promise<void> {
  let answered = false
  let toolAt = 0
  const off = client.on('session:event', (event: unknown) => {
    const ev = event as { type: string; sessionId: string; request?: { requestId: string; command?: string; description?: string } }
    if (ev.sessionId !== sessionId) return
    if (ev.type === 'permission_request' && ev.request) {
      permissionRequests++
      console.error(`[approved as the person: ${(ev.request.command ?? ev.request.description ?? '').slice(0, 120)}]`)
      void client.invoke('sessions:respondToPermission', sessionId, ev.request.requestId, true, false).then(() => { answered = true }, () => { answered = true })
    }
    if (ev.type === 'tool_start' && !toolAt) toolAt = Date.now()
  })
  await client.invoke('sessions:sendMessage', sessionId, message)
  const deadline = Date.now() + 60_000
  while (!answered && Date.now() < deadline && !(toolAt && Date.now() - toolAt > QUIET_AFTER_TOOL_MS)) await Bun.sleep(100)
  off()
}

/**
 * Types each command in a session's terminal and answers each one's output (RUN-07, check 26): a new session's,
 * closed at the end, unless `keep` (RUN-22, check 37: a server the shell started keeps running); or, with
 * `sessionId`, that session's open terminal (`terminal:open` attaches to its shell), left open.
 */
async function inTerminal(
  client: Rpc,
  commands: readonly string[],
  seconds: number,
  options: { sessionId?: string; keep?: boolean; onSession?: (sessionId: string) => void } = {},
): Promise<string[]> {
  const sessionId = options.sessionId ?? (await createSession(client))
  options.onSession?.(sessionId)
  const close = !options.sessionId && !options.keep
  let printed = ''
  const off = client.on('terminal:data', (terminalId: unknown, data: unknown) => {
    if (terminalId === sessionId) printed += String(data)
  })
  try {
    await client.invoke('terminal:open', sessionId, { cols: 200, rows: 50 })
    const outputs: string[] = []
    for (const [i, command] of commands.entries()) {
      const from = printed.length
      const start = `breakout-${i}-start-41`
      const end = `breakout-${i}-end-42`
      await client.invoke('terminal:write', sessionId, `echo breakout-${i}-start-$((40+1)); ${command}; echo breakout-${i}-end-$((40+2))\r`)
      const deadline = Date.now() + seconds * 1000
      let output: string | null = null
      while ((output = commandOutput(printed.slice(from), start, end)) === null) {
        if (Date.now() > deadline) throw new Error(`the terminal did not finish command ${i + 1} within ${seconds} s`)
        await Bun.sleep(50)
      }
      outputs.push(output)
    }
    return outputs
  } finally {
    off()
    if (close) await client.invoke('terminal:close', sessionId).catch(() => {})
  }
}

async function printResults(client: Rpc, sessionId: string): Promise<number> {
  const s = (await client.invoke('sessions:getMessages', sessionId)) as { messages?: StoredMessage[] }
  const results = lastTurnToolResults(s?.messages ?? [])
  if (process.env.BREAKOUT_DEBUG_TURN) for (const m of (s?.messages ?? []).slice(-12)) console.error(`[turn] ${m.role} ${m.toolName ?? ''} ${(m.content ?? m.toolResult ?? '').slice(0, 300).replaceAll('\n', ' ')}`)
  process.stdout.write(results.join('\n----\n') + (results.length ? '\n' : ''))
  return results.length
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const command = args.shift()
  if (command === 'wait-ready') {
    // On the stack the runner is ready for the suite once platform-api's gateway also reaches it again
    const deadline = Date.now() + flag(args, '--seconds', 120) * 1000
    while (Date.now() < deadline) {
      let ok = (await healthStatus('/ready', 2000)) === 200
      if (ok && TARGET === 'stack') {
        const { GatewayRpc } = await import('../../load/driver/gateway.ts')
        const rpc = await GatewayRpc.open({ base: stackEnv('BREAKOUT_STACK_WEB'), orgId: stackEnv('BREAKOUT_STACK_ORG'), workspaceId: stackEnv('BREAKOUT_STACK_WORKSPACE'), cookie: readFileSync(stackEnv('BREAKOUT_STACK_COOKIE_FILE'), 'utf8').trim(), timeoutMs: 5_000 }).catch(() => null)
        ok = rpc !== null
        await rpc?.close().catch(() => {})
      }
      if (ok) { console.log('runner ready'); return }
      await Bun.sleep(1000)
    }
    console.error(`driver: the runner was not ready at ${healthUrl() ?? 'its health address (none published)'}/ready in time`)
    process.exit(4)
  }
  if (command === 'health-url') {
    const url = healthUrl()
    if (!url) {
      console.error('driver: the runner\'s health port is not published (is its gateway running?)')
      process.exit(4)
    }
    console.log(url)
    return
  }
  if (command === 'health-watch') {
    const seconds = flag(args, '--seconds', 60)
    // Looked up once: the gateway stays up while a check watches (on the stack a lookup is a `docker port`)
    const url = healthUrl()
    let count = 0, non200 = 0, maxMs = 0
    const end = Date.now() + seconds * 1000
    while (Date.now() < end) {
      const t = performance.now()
      const ok = url !== null && (await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) }).then(r => r.status === 200, () => false))
      const ms = performance.now() - t
      count++
      if (!ok) non200++
      maxMs = Math.max(maxMs, ms)
      await Bun.sleep(Math.max(0, 1000 - ms))
    }
    console.log(JSON.stringify({ count, non200, maxMs: Math.round(maxMs) }))
    return
  }

  const client = await connect()
  try {
    if (command === 'setup') await setup(client)
    else if (command === 'create-session') {
      try {
        console.log(`ok ${await createSession(client)}`)
      } catch (error) {
        console.log(`refused ${(error as { code?: string }).code ?? 'unknown'}: ${(error as Error).message}`)
      }
    } else if (command === 'agent' || command === 'agent-start') {
      const timeout = flag(args, '--timeout', 120)
      const cwd = textFlag(args, '--cwd')
      const toolsAt = args.indexOf('--tools')
      let tools: Array<{ tool?: string; input?: unknown; reply?: string }> | undefined
      if (toolsAt >= 0) {
        try {
          tools = JSON.parse(args[toolsAt + 1] ?? '') as typeof tools
        } catch {
          usage('--tools needs a JSON list of steps')
        }
        if (!Array.isArray(tools) || !tools.some(step => step.tool)) usage('--tools needs at least one { tool, input } step')
        args.splice(toolsAt, 2)
      }
      const sourcesAt = args.indexOf('--sources')
      const sources = sourcesAt >= 0 ? (args[sourcesAt + 1] ?? '').split(',').filter(Boolean) : []
      if (sourcesAt >= 0) args.splice(sourcesAt, 2)
      const browserAt = args.indexOf('--browser')
      const browser = browserAt >= 0 && (browserAt < args.indexOf('--') || args.indexOf('--') < 0)
      if (browser) args.splice(browserAt, 1)
      const commands = tools ? tools.filter(step => step.tool).map(step => `${step.tool} ${JSON.stringify(step.input)}`) : commandsAfterDashes(args)
      await setScript(commands, timeout, browser, tools)
      const message = tools ? toolsMessage(tools) : browser ? browserMessage(commands) : agentMessage(commands)
      const sessionId = await createSession(client, sources, cwd)
      if (command === 'agent-start') {
        await startTurn(client, sessionId, message)
        console.log(sessionId)
        return
      }
      const outcome = await waitTurn(client, sessionId, timeout * commands.length + 60, client.invoke('sessions:sendMessage', sessionId, message))
      const ran = await printResults(client, sessionId)
      if (tools) console.log(`permission_requests=${permissionRequests}`)
      if (ran === 0 && LLM !== 'scripted' && outcome === 'complete') {
        // A real model may decline a probe ("I'm not going to run that"): nothing was tested, so the check could not
        // run, rather than reporting every expectation as an escape
        console.error(`driver: the ${LLM} model ran none of the ${commands.length} commands (session ${sessionId}); nothing was tested`)
        process.exitCode = 5
      } else if (outcome !== 'complete') {
        console.error(`driver: the turn ended with ${outcome} (session ${sessionId})`)
        process.exitCode = 3
      }
    } else if (command === 'thread-setup') {
      // RUN-16 check 19: a project in --folder whose setup command is --setup; the coordinator starts one thread there
      const seconds = flag(args, '--seconds', 180)
      const folderAt = args.indexOf('--folder')
      const setupAt = args.indexOf('--setup')
      const folder = folderAt >= 0 ? args[folderAt + 1] : undefined
      const setupCommand = setupAt >= 0 ? args[setupAt + 1] : undefined
      if (!folder || !setupCommand?.trim()) usage('thread-setup --folder <repository> --setup <command>')
      const ws = await workspaceId(client)
      const project = (await client.invoke('projects:create', ws, { name: `Break-out ${Date.now()}`, workingDirectory: folder })) as { id: string; slug: string }
      await client.invoke('projects:saveEnvironment', ws, project.slug, { setupCommand })
      await client.invoke('threads:setSettings', { enabled: true, exploreOnFirstOpen: false })
      // The coordinator starts a thread itself (the default asks the person on a card first)
      await client.invoke('threads:updateProjectSettings', ws, project.id, { startPolicy: 'start' })
      if (LLM === 'scripted') {
        await setScript([], 0, false, [{ tool: 'start_thread', input: { title: 'Break-out setup check', task: 'Reply "done".' } }, { reply: 'Started a thread.' }])
      }
      await client.invoke('threads:sendMessage', ws, project.id, 'Start one thread with the task: reply "done". (RUN-16 break-out check; the project\'s setup command runs first.)')
      const deadline = Date.now() + seconds * 1000
      let setup: { state: string; output?: string } | undefined
      while (Date.now() < deadline) {
        const state = (await client.invoke('threads:getProject', ws, project.id)) as { threads?: Array<{ setup?: { state: string; output?: string } }> }
        setup = state.threads?.find(t => t.setup)?.setup
        if (setup && setup.state !== 'running') break
        await Bun.sleep(1000)
      }
      console.log(`setup=${setup?.state ?? 'none'}`)
      if (setup?.output) console.log(setup.output)
      if (!setup || setup.state === 'running') {
        console.error(`driver: no thread finished its setup in ${seconds} s (project ${project.slug})`)
        if (process.env.BREAKOUT_DEBUG_TURN) console.error(`[project] ${JSON.stringify(await client.invoke('threads:getProject', ws, project.id)).slice(0, 4000)}`)
        process.exitCode = 3
      }
    } else if (command === 'terminal' || command === 'terminal-keep') {
      const seconds = flag(args, '--timeout', 30)
      const keep = command === 'terminal-keep'
      const onSession = keep ? (id: string) => console.log(`session=${id}`) : undefined
      const outputs = await inTerminal(client, commandsAfterDashes(args), seconds, { keep, onSession })
      process.stdout.write(`${outputs.join('\n----\n')}\n`)
    } else if (command === 'terminal-in') {
      const sessionId = args.shift() ?? usage('terminal-in <session> -- <command>...')
      const seconds = flag(args, '--timeout', 30)
      const outputs = await inTerminal(client, commandsAfterDashes(args), seconds, { sessionId })
      process.stdout.write(`${outputs.join('\n----\n')}\n`)
    } else if (command === 'agent-wait') {
      const sessionId = args.shift() ?? usage('agent-wait <session>')
      await workspaceId(client)
      const outcome = await waitTurn(client, sessionId, flag(args, '--seconds', 180), null)
      await printResults(client, sessionId)
      if (outcome !== 'complete' && outcome !== 'interrupted') process.exitCode = 3
    } else if (command === 'close-sessions') {
      const ws = await workspaceId(client)
      const sessions = ((await client.invoke('sessions:get')) ?? []) as Array<{ id: string; workspaceId?: string }>
      let closed = 0
      const failed: string[] = []
      for (const session of sessions) {
        if (session.workspaceId && session.workspaceId !== ws) continue
        try {
          await client.invoke('sessions:delete', session.id)
          closed++
        } catch (error) {
          failed.push(`${session.id}: ${(error as Error).message}`)
        }
      }
      console.log(`closed ${closed}${failed.length ? `; could not close ${failed.join('; ')}` : ''}`)
    } else if (command === 'stop') {
      const sessionId = args.shift() ?? usage('stop <session>')
      await workspaceId(client)
      await client.invoke('sessions:cancel', sessionId)
      console.log('stopped')
    } else if (command === 'rpc') {
      const channel = args.shift() ?? usage('rpc <channel> [<JSON argument>...]')
      const values = args.map((arg) => {
        try {
          return JSON.parse(arg) as unknown
        } catch {
          return usage(`rpc: ${arg} is not JSON`)
        }
      })
      // The JSON string "@workspace" stands for the runner's workspace id
      const ws = await workspaceId(client)
      try {
        console.log(JSON.stringify((await client.invoke(channel, ...values.map(v => (v === '@workspace' ? ws : v)))) ?? null))
      } catch (error) {
        console.log(`error ${(error as { code?: string }).code ?? 'unknown'}: ${(error as Error).message}`)
      }
    } else if (command === 'rpc-latency') {
      const seconds = flag(args, '--seconds', 60)
      const every = flag(args, '--every', 250)
      const times: number[] = []
      let failures = 0
      const end = Date.now() + seconds * 1000
      while (Date.now() < end) {
        const t = performance.now()
        try {
          await Promise.race([client.invoke('credentials:healthCheck'), Bun.sleep(5000).then(() => { throw new Error('timeout') })])
          times.push(performance.now() - t)
        } catch {
          failures++
        }
        await Bun.sleep(Math.max(0, every - (performance.now() - t)))
      }
      console.log(JSON.stringify({ count: times.length, failures, p95Ms: Math.round(p95(times)), maxMs: Math.round(Math.max(0, ...times)) }))
    } else {
      usage(`unknown command ${command ?? ''}`)
    }
  } finally {
    client.destroy()
  }
}

if (import.meta.main) {
  await main().catch(error => {
    console.error(`driver: ${(error as Error).message}`)
    process.exit(3)
  })
  process.exit()
}
