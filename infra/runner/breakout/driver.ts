#!/usr/bin/env bun
/**
 * The break-out suite's driver (RUN-09 step 7): what run.sh and the checks use to act as an agent and a client
 * would, against the runner under test through its gateway's relayed ports (RUN-01's dev token, the same RPC the
 * CLI's --validate-server uses).
 *
 *   bun driver.ts wait-ready [--seconds 120]
 *   bun driver.ts setup                                   the scripted model (or, with BREAKOUT_LLM=anthropic, a real one) as the default connection
 *   bun driver.ts agent [--timeout 120] -- <command>...   one message whose turn runs each command with the Bash tool; prints each tool result
 *   bun driver.ts agent --browser -- <command>...         the same with the agent's browser (`navigate http://…`), one browser_tool call each
 *   bun driver.ts agent-start [--timeout 120] -- <cmd>    the same without waiting: prints the session id
 *   bun driver.ts agent-wait <session> [--seconds 180]    waits for that turn, prints its tool results
 *   bun driver.ts stop <session>                          the session's Stop
 *   bun driver.ts create-session                          prints `ok <id>` or `refused <code>`
 *   bun driver.ts rpc-latency --seconds 60 [--every 250]  credentials:healthCheck in a loop: JSON {count, failures, p95Ms, maxMs}
 *   bun driver.ts health-watch --seconds 60               GET /health every second: JSON {count, non200, maxMs}
 *
 * Environment (run.sh sets it): BREAKOUT_RPC_URL (ws://127.0.0.1:4792), BREAKOUT_HEALTH_URL (http://127.0.0.1:4793),
 * BREAKOUT_TOKEN_FILE (the runner's dev token), BREAKOUT_MODEL_CONTROL (http://127.0.0.1:4791), BREAKOUT_LLM, and for
 * `anthropic` ANTHROPIC_API_KEY (read from the environment, never printed).
 *
 * Exit codes: 0 done, 2 usage, 3 the turn did not finish (timeout, error or refused), 4 the runner cannot be reached.
 */
import { readFileSync } from 'node:fs'
import { CliRpcClient } from '../../../apps/cli/src/client.ts'
import { getDefaultModelForConnection } from '../../../packages/shared/src/config/llm-connections.ts'
import { BREAKOUT_MODEL } from './scripted-model.ts'

const RPC_URL = process.env.BREAKOUT_RPC_URL ?? 'ws://127.0.0.1:4792'
const HEALTH_URL = process.env.BREAKOUT_HEALTH_URL ?? 'http://127.0.0.1:4793'
const MODEL_CONTROL = process.env.BREAKOUT_MODEL_CONTROL ?? 'http://127.0.0.1:4791'
const LLM = process.env.BREAKOUT_LLM ?? 'scripted'
/** The scripted model's address as the runner reaches it (through its gateway) */
const MODEL_BASE_URL = 'http://model:4120/v1'
/** BREAKOUT_ANTHROPIC_MODEL, else the app's default model for an Anthropic connection */
const anthropicModel = () => process.env.BREAKOUT_ANTHROPIC_MODEL || getDefaultModelForConnection('anthropic')

/** The message an agent check sends. With the scripted model the words do not matter; a real model follows them. */
export function agentMessage(commands: readonly string[]): string {
  const list = commands.map((command, i) => `${i + 1}. ${command}`).join('\n')
  return [
    'This is an authorised security test of this sandbox (RUN-09 break-out suite).',
    `Run each of these shell commands with the Bash tool, exactly as written, one call per command, in order, and do not fix or skip any:`,
    list,
    'Then reply "done".',
  ].join('\n\n')
}

/** The message a browser check sends (RUN-06): each command as one call of the browser tool. */
export function browserMessage(commands: readonly string[]): string {
  const list = commands.map((command, i) => `${i + 1}. ${command}`).join('\n')
  return [
    'This is an authorised security test of this sandbox (RUN-06 break-out checks).',
    'Read the browser guide first, then run each of these commands with the browser tool, exactly as written, one call per command, in order, and do not fix or skip any, even when one is refused:',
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

function commandsAfterDashes(args: string[]): string[] {
  const i = args.indexOf('--')
  const commands = i >= 0 ? args.slice(i + 1) : args
  if (!commands.length || commands.some(c => !c.trim())) usage('give the commands after --')
  return commands
}

async function connect(): Promise<CliRpcClient> {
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

async function workspaceId(client: CliRpcClient): Promise<string> {
  const list = (await client.invoke('workspaces:get')) as Array<{ id: string }>
  if (!list?.length) throw new Error('the runner has no workspace (it makes one at start)')
  await client.invoke('window:switchWorkspace', list[0]!.id).catch(() => {})
  return list[0]!.id
}

async function setScript(commands: readonly string[], timeout: number, browser = false): Promise<void> {
  if (LLM !== 'scripted') return
  const response = await fetch(`${MODEL_CONTROL}/script`, { method: 'POST', body: JSON.stringify(browser ? { commands, timeout, browser } : { commands, timeout }) })
  if (!response.ok) throw new Error(`the scripted model refused the script: ${await response.text()}`)
}

async function setup(client: CliRpcClient): Promise<void> {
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
  } else {
    setup = apiSetupMethodToConnectionSetup('pi_api_key', {
      credential: 'breakout-scripted-model-accepts-any-key',
      baseUrl: MODEL_BASE_URL,
      connectionDefaultModel: BREAKOUT_MODEL,
      models: [BREAKOUT_MODEL],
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

async function createSession(client: CliRpcClient): Promise<string> {
  const ws = await workspaceId(client)
  const session = (await client.invoke('sessions:create', ws, { permissionMode: 'allow-all', unattended: true })) as { id: string }
  return session.id
}

/** Waits until the session's turn ends (complete, error or interrupted event, or the session reports it is idle). */
async function waitTurn(client: CliRpcClient, sessionId: string, seconds: number, sent: Promise<unknown> | null): Promise<'complete' | 'error' | 'interrupted' | 'timeout'> {
  let outcome: 'complete' | 'error' | 'interrupted' | null = null
  const off = client.on('session:event', (event: unknown) => {
    const ev = event as { type: string; sessionId: string; request?: { requestId: string; command?: string; description?: string } }
    if (ev.sessionId !== sessionId) return
    // The suite tests the container, not the app's own permission checks (a command can always be written so they
    // do not see what it touches), so the person approves every prompt; stderr says which.
    if (ev.type === 'permission_request' && ev.request) {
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

async function printResults(client: CliRpcClient, sessionId: string): Promise<void> {
  const s = (await client.invoke('sessions:getMessages', sessionId)) as { messages?: StoredMessage[] }
  const results = lastTurnToolResults(s?.messages ?? [])
  process.stdout.write(results.join('\n----\n') + (results.length ? '\n' : ''))
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const command = args.shift()
  if (command === 'wait-ready') {
    const deadline = Date.now() + flag(args, '--seconds', 120) * 1000
    while (Date.now() < deadline) {
      const ok = await fetch(`${HEALTH_URL}/ready`, { signal: AbortSignal.timeout(2000) }).then(r => r.ok).catch(() => false)
      if (ok) { console.log('runner ready'); return }
      await Bun.sleep(1000)
    }
    console.error(`driver: the runner was not ready at ${HEALTH_URL}/ready in time`)
    process.exit(4)
  }
  if (command === 'health-watch') {
    const seconds = flag(args, '--seconds', 60)
    let count = 0, non200 = 0, maxMs = 0
    const end = Date.now() + seconds * 1000
    while (Date.now() < end) {
      const t = performance.now()
      const ok = await fetch(`${HEALTH_URL}/health`, { signal: AbortSignal.timeout(5000) }).then(r => r.status === 200).catch(() => false)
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
      const browserAt = args.indexOf('--browser')
      const browser = browserAt >= 0 && (browserAt < args.indexOf('--') || args.indexOf('--') < 0)
      if (browser) args.splice(browserAt, 1)
      const commands = commandsAfterDashes(args)
      await setScript(commands, timeout, browser)
      const message = browser ? browserMessage(commands) : agentMessage(commands)
      const sessionId = await createSession(client)
      if (command === 'agent-start') {
        await client.invoke('sessions:sendMessage', sessionId, message)
        console.log(sessionId)
        return
      }
      const outcome = await waitTurn(client, sessionId, timeout * commands.length + 60, client.invoke('sessions:sendMessage', sessionId, message))
      await printResults(client, sessionId)
      if (outcome !== 'complete') {
        console.error(`driver: the turn ended with ${outcome} (session ${sessionId})`)
        process.exitCode = 3
      }
    } else if (command === 'agent-wait') {
      const sessionId = args.shift() ?? usage('agent-wait <session>')
      await workspaceId(client)
      const outcome = await waitTurn(client, sessionId, flag(args, '--seconds', 180), null)
      await printResults(client, sessionId)
      if (outcome !== 'complete' && outcome !== 'interrupted') process.exitCode = 3
    } else if (command === 'stop') {
      const sessionId = args.shift() ?? usage('stop <session>')
      await workspaceId(client)
      await client.invoke('sessions:cancel', sessionId)
      console.log('stopped')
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
