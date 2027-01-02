/**
 * Starting, watching and stopping the stack's host services (OPS-01 step 4). Each service runs
 * under a supervisor (run-service.ts) that writes infra/.data/logs/<id>.log and
 * infra/.data/pids/<id>.json; `cloud:down` and Ctrl+C stop them through the pid files.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { connect as connectTls } from 'node:tls'
import { join } from 'node:path'
import { exec } from './exec.ts'
import type { StackPaths } from './paths.ts'
import { isRecycled } from './recycled.ts'
import type { DevContext, DevService, Health, Plan } from './services.ts'

export const START_MARKER = '[cloud:dev] ===== started'

export interface PidInfo {
  id: string
  file: string
  supervisorPid: number
  childPid?: number
  parentPid: number | null
  startedAt: string
  command: string[]
  cwd: string
}

export interface Started {
  /** Variables of the stack's environment it was not given (`DevService.withheldEnv`). */
  withheld?: string[]
  id: string
  logFile: string
  pidFile: string
  supervisor: ChildProcess
  /** Resolves with the supervisor's exit code. */
  exited: Promise<number>
  exitCode: number | null
}

export function isAlive(pid: number | undefined | null): boolean {
  if (!pid || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Live supervisors of this checkout (a pid file whose process is gone is removed). */
export async function livePidFiles(paths: StackPaths): Promise<PidInfo[]> {
  if (!existsSync(paths.pidsDir)) return []
  const live: PidInfo[] = []
  for (const name of readdirSync(paths.pidsDir).filter(n => n.endsWith('.json'))) {
    const file = join(paths.pidsDir, name)
    let info: PidInfo
    try {
      info = { id: name.slice(0, -5), file, ...JSON.parse(readFileSync(file, 'utf8')) }
    } catch {
      rmSync(file, { force: true })
      continue
    }
    if (isAlive(info.supervisorPid) && await isOurSupervisor(info.supervisorPid)) live.push(info)
    else {
      // The supervisor is gone; make sure its service went with it.
      if (info.childPid && isAlive(info.childPid) && !isRecycled(info.childPid, Date.parse(info.startedAt))) killGroup(info.childPid, 'SIGKILL')
      rmSync(file, { force: true })
    }
  }
  return live
}

/** The pid still belongs to a run-service.ts supervisor (not a recycled pid). */
async function isOurSupervisor(pid: number): Promise<boolean> {
  const r = await exec(['ps', '-o', 'command=', '-p', String(pid)], { timeoutMs: 5000 })
  if (r.code !== 0) return r.missing === true // no `ps`: trust the pid
  return r.stdout.includes('run-service.ts')
}

export function killGroup(pid: number, signal: NodeJS.Signals): void {
  try { process.kill(-pid, signal) } catch { try { process.kill(pid, signal) } catch { /* gone */ } }
}

/** Stops every live supervisor (SIGTERM, then SIGKILL after `timeoutMs`). Returns the stopped ids. */
export async function stopServices(paths: StackPaths, timeoutMs = 5000): Promise<string[]> {
  const live = await livePidFiles(paths)
  for (const info of live) {
    try { process.kill(info.supervisorPid, 'SIGTERM') } catch { /* gone */ }
  }
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline && live.some(i => isAlive(i.supervisorPid) || isAlive(i.childPid))) {
    await new Promise(r => setTimeout(r, 100))
  }
  for (const info of live) {
    if (info.childPid && isAlive(info.childPid)) killGroup(info.childPid, 'SIGKILL')
    if (isAlive(info.supervisorPid)) try { process.kill(info.supervisorPid, 'SIGKILL') } catch { /* gone */ }
    rmSync(info.file, { force: true })
  }
  return live.map(i => i.id)
}

export interface StartOptions {
  detach: boolean
  /** Each output line of the service (foreground mode only). */
  onLine?: (line: string) => void
}

/**
 * Credentials in the developer's own shell that the stack's services never inherit, so a service
 * never reaches a real account by accident (step 10): GitHub sign-ins and cloud keys always, model
 * keys with `--llm=fake`. Values from infra/.env.local are not affected.
 */
export const SHELL_CREDENTIALS = [
  'GITHUB_TOKEN', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST', 'GH_REPO', 'GH_CONFIG_DIR',
  'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'GOOGLE_APPLICATION_CREDENTIALS',
  'AZURE_CLIENT_SECRET', 'AZURE_CLIENT_ID', 'AZURE_TENANT_ID',
] as const
export const SHELL_MODEL_KEYS = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY', 'LLM_API_KEY',
  'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY', 'MISTRAL_API_KEY', 'GROQ_API_KEY', 'XAI_API_KEY', 'AZURE_OPENAI_API_KEY',
] as const

/** The developer's shell environment without its credentials (see SHELL_CREDENTIALS). */
export function inheritedEnv(shell: Record<string, string | undefined>, llm: 'fake' | 'real'): Record<string, string> {
  const drop = new Set<string>([...SHELL_CREDENTIALS, ...(llm === 'fake' ? SHELL_MODEL_KEYS : [])])
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(shell)) if (value !== undefined && !drop.has(key)) out[key] = value
  return out
}

/** Starts the supervisor of one service. */
export function startService(service: DevService, plan: Extract<Plan, { command: string[] }>, ctx: DevContext, opts: StartOptions): Started {
  const logFile = join(ctx.paths.logsDir, `${service.id}.log`)
  const pidFile = join(ctx.paths.pidsDir, `${service.id}.json`)
  appendFileSync(logFile, `${START_MARKER} ${new Date().toISOString()} ${plan.command.join(' ')} (cwd ${plan.cwd})\n`)
  const env: Record<string, string> = {
    ...inheritedEnv(process.env, ctx.flags.llm),
    ...ctx.env,
    ...service.env(ctx),
    NEXGILE_DEV_REDACT_FILES: (service.secretFiles?.(ctx) ?? []).join(','),
    ...(opts.detach ? {} : { NEXGILE_DEV_SUPERVISOR_PARENT: String(process.pid) }),
  }
  const withheld = service.withheldEnv?.(ctx, env)
  if (withheld?.keys.length) {
    for (const key of withheld.keys) delete env[key]
    appendFileSync(logFile, `[cloud:dev] not passed to ${service.id}: ${withheld.keys.join(', ')} (${withheld.reason})\n`)
  }
  const supervisorScript = join(ctx.paths.repoRoot, 'scripts', 'cloud-dev', 'run-service.ts')
  const supervisor = spawn('bun', [supervisorScript, pidFile, logFile, '--', ...plan.command], {
    cwd: plan.cwd,
    env,
    stdio: opts.detach ? ['ignore', 'ignore', 'ignore'] : ['ignore', 'pipe', 'pipe'],
    detached: opts.detach,
  })
  const started: Started = { id: service.id, logFile, pidFile, supervisor, exitCode: null, exited: Promise.resolve(0), withheld: withheld?.keys }
  started.exited = new Promise<number>((resolvePromise) => {
    supervisor.on('exit', (code) => { started.exitCode = code ?? 1; resolvePromise(code ?? 1) })
    supervisor.on('error', () => { started.exitCode = 127; resolvePromise(127) })
  })
  if (opts.detach) supervisor.unref()
  else {
    let buffer = ''
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString()
      let i = buffer.indexOf('\n')
      while (i !== -1) {
        opts.onLine?.(buffer.slice(0, i))
        buffer = buffer.slice(i + 1)
        i = buffer.indexOf('\n')
      }
    }
    supervisor.stdout?.on('data', onData)
    supervisor.stderr?.on('data', onData)
  }
  return started
}

/**
 * The status a GET of a health URL answers, read from the status line over a plain TCP
 * connection. Health URLs are plain HTTP on this machine, and both Bun's fetch and its
 * node:http send a request through a proxy set in the shell (HTTP_PROXY, or HTTPS_PROXY for
 * fetch) when the address is not in NO_PROXY, as container-gateway's bridge address usually is not.
 * RUN-19: the fake GitLab serves HTTPS only (PLT-06 connects https:// hosts only): an `https:` URL on
 * 127.0.0.1 is read over TLS without checking the development certificate, which only says the
 * service answers; any other `https:` URL is refused.
 */
export function probeStatus(url: string, timeoutMs: number): Promise<number> {
  const u = new URL(url)
  const loopbackTls = u.protocol === 'https:' && u.hostname === '127.0.0.1'
  if (u.protocol !== 'http:' && !loopbackTls) return Promise.reject(new Error(`${url} is not a plain HTTP address`))
  return new Promise((resolvePromise, reject) => {
    let settled = false
    const finish = (error: Error | null, status?: number) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      if (error) reject(error)
      else resolvePromise(status!)
    }
    const socket = loopbackTls
      ? connectTls({ port: Number(u.port || 443), host: '127.0.0.1', servername: 'localhost', rejectUnauthorized: false })
      : connect(Number(u.port || 80), u.hostname.replace(/^\[|\]$/g, ''))
    const timer = setTimeout(() => finish(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs)
    let head = ''
    socket.setEncoding('latin1')
    socket.on(loopbackTls ? 'secureConnect' : 'connect', () => socket.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nAccept: */*\r\nConnection: close\r\n\r\n`))
    socket.on('data', (chunk: string) => {
      head += chunk
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(head)
      if (status) finish(null, Number(status[1]))
      else if (head.includes('\r\n') || head.length > 64) finish(new Error('the answer is not HTTP'))
    })
    socket.on('error', (error: NodeJS.ErrnoException) => finish(new Error(error.code ?? error.message)))
    socket.on('close', () => finish(new Error('closed without an answer')))
  })
}

/** Polls the health URL until it answers the expected status, the process exits, or the timeout. */
export async function waitHealthy(health: Health | null, started: Pick<Started, 'exitCode'>, intervalMs = 250, settleMs = 2000): Promise<{ ok: true } | { ok: false; reason: string }> {
  // No health URL (a service with no port): healthy once it has run for a moment without exiting.
  if (!health) {
    await new Promise(r => setTimeout(r, settleMs))
    return started.exitCode === null ? { ok: true } : { ok: false, reason: `exited with code ${started.exitCode} during start` }
  }
  const deadline = Date.now() + health.timeoutMs
  let last = 'no answer'
  while (Date.now() < deadline) {
    if (started.exitCode !== null) return { ok: false, reason: `exited with code ${started.exitCode} during start` }
    try {
      const status = await probeStatus(health.url, 2000)
      if (status === health.expectStatus) return { ok: true }
      last = `answered ${status}`
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise(r => setTimeout(r, intervalMs))
  }
  return { ok: false, reason: `no healthy answer from ${health.url} within ${Math.round(health.timeoutMs / 1000)} s (${last})` }
}

/** One check of a health URL (cloud:status). */
export async function checkHealth(health: Health | null): Promise<boolean> {
  if (!health) return true // its supervisor is alive (the caller checked)
  try {
    return (await probeStatus(health.url, 3000)) === health.expectStatus
  } catch {
    return false
  }
}

/** The last `n` lines of a service's log since its latest start. */
export function tailLog(file: string, n = 50): string[] {
  if (!existsSync(file)) return []
  const lines = readFileSync(file, 'utf8').split('\n')
  let start = 0
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.startsWith(START_MARKER)) { start = i + 1; break }
  return lines.slice(start).filter((l, i, all) => !(i === all.length - 1 && l === '')).slice(-n)
}

/** Runs a prepare step from the repository root, its output in the service's log. */
export async function runPrepare(cmd: string[], cwd: string, env: Record<string, string>, logFile: string): Promise<number> {
  const r = await exec(cmd, { cwd, env: { ...process.env, ...env }, timeoutMs: 300_000 })
  appendFileSync(logFile, `[cloud:dev] ${cmd.join(' ')} exited with code ${r.code}\n${r.stdout}${r.stderr}`)
  return r.code ?? 1
}
