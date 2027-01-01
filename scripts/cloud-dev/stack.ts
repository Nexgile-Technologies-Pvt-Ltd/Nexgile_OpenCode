/**
 * The commands of the local cloud stack (OPS-01 step 4): up, down, reset, status, doctor.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { buildStackEnv, loadStackEnv, parseEnvFile } from './env.ts'
import { doctorNotes, doctorPassed, formatDoctor, realProbe, runDoctor } from './doctor.ts'
import { applyGitHubMode, fakeGitHubValues } from './github-mode.ts'
import { applyRunnersMode, inspectDockerHost } from './runners-mode.ts'
import { applyOtelProfile, grafanaUrl, otelProfileOn, otlpUrl } from './otel-profile.ts'
import { COMPOSE_SERVICES, composeArgs, composeDown, composePs, composeUp, containerHealthy, declaredProfiles, PROFILE_SERVICES, writeComposeLog, type ComposeContainer } from './compose.ts'
import { exec } from './exec.ts'
import { port } from './ports.ts'
import { stackPaths, type StackPaths } from './paths.ts'
import { checkHealth, isAlive, livePidFiles, runPrepare, startService, stopServices, tailLog, waitHealthy, type Started } from './processes.ts'
import { DEV_SERVICES, planService, serviceById, startHealth, startOrder, type DevContext, type DevServiceId } from './services.ts'
import { checkSeedPhases, runSeeds, seedOrder, type SeedResult } from './seeds.ts'
import type { Flags } from './flags.ts'
import type { SeedContext } from '../../infra/dev/seed/types.ts'

export interface Row {
  service: string
  url: string
  status: string
  healthy: boolean
  /** Counted for the exit code (skipped services are not). */
  started: boolean
}

const log = (msg: string) => process.stderr.write(`${msg}\n`)
const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)} s`

/** The run's environment without writing anything (the doctor runs before .env.local exists). */
export function previewEnv(paths: StackPaths): Record<string, string> {
  const source = existsSync(paths.envLocal) ? paths.envLocal : paths.envExample
  const env = buildStackEnv({ file: parseEnvFile(readFileSync(source, 'utf8')), shell: process.env, repoRoot: paths.repoRoot })
  return runnersMode(env).env
}

/** NEXGILE_DEV_RUNNERS (step 3): Docker is asked only in provider mode. */
function runnersMode(env: Record<string, string>) {
  return applyRunnersMode(env, env.NEXGILE_DEV_RUNNERS === 'provider' ? inspectDockerHost() : null)
}

/** Ports the stack's own running containers publish: not a conflict for the doctor. */
async function ownPorts(paths: StackPaths, env: Record<string, string>): Promise<Set<number>> {
  const { containers } = await composePs(paths, env)
  return new Set(containers.filter(c => c.state === 'running').flatMap(c => c.publishedPorts))
}

export async function doctorCommand(flags: Flags, paths = stackPaths()): Promise<number> {
  const env = previewEnv(paths)
  const own = await ownPorts(paths, env).catch(() => new Set<number>())
  for (const info of await livePidFiles(paths)) {
    const service = DEV_SERVICES.find(s => s.id === info.id)
    for (const p of [service?.port(env), ...(service?.otherPorts?.(env) ?? [])]) if (p) own.add(p)
  }
  const results = await runDoctor({ repoRoot: paths.repoRoot, env, profiles: flags.profiles, ownPorts: own })
  console.log(formatDoctor(results))
  return doctorPassed(results) ? 0 : 1
}

export function composeRows(containers: ComposeContainer[], env: Record<string, string>, profiles: readonly string[] = []): Row[] {
  const urls: Record<string, string> = {
    postgres: `postgres://127.0.0.1:${port(env, 'NEXGILE_DEV_PG_PORT')}/nexgile`,
    mail: `smtp://127.0.0.1:${port(env, 'NEXGILE_DEV_SMTP_PORT')}, UI http://localhost:${port(env, 'NEXGILE_DEV_MAIL_UI_PORT')}`,
    s3: `http://127.0.0.1:${port(env, 'NEXGILE_DEV_S3_PORT')}, console http://localhost:${port(env, 'NEXGILE_DEV_S3_CONSOLE_PORT')}`,
    otel: `${grafanaUrl(env)}, OTLP ${otlpUrl(env)}`,
  }
  // A profile's container (OPS-04's otel) is listed while its profile is on or it runs
  const services: string[] = [...COMPOSE_SERVICES, ...Object.values(PROFILE_SERVICES).flat().filter(s => profiles.includes(s) || containers.some(c => c.service === s))]
  return services.map((service) => {
    const c = containers.find(x => x.service === service)
    const healthy = containerHealthy(c)
    return { service, url: urls[service]!, status: !c ? 'not running' : healthy ? 'healthy' : `${c.state}${c.health ? ` (${c.health})` : ''}`, healthy, started: !!c }
  })
}

export function formatRows(rows: Row[]): string {
  const w = [Math.max(7, ...rows.map(r => r.service.length)), Math.max(3, ...rows.map(r => r.url.length))]
  return [`${'Service'.padEnd(w[0]!)}  ${'URL'.padEnd(w[1]!)}  Status`, ...rows.map(r => `${r.service.padEnd(w[0]!)}  ${r.url.padEnd(w[1]!)}  ${r.status}`)].join('\n')
}

function hasRootScript(paths: StackPaths, name: string): boolean {
  const pkg = JSON.parse(readFileSync(join(paths.repoRoot, 'package.json'), 'utf8'))
  return typeof pkg.scripts?.[name] === 'string'
}

function runInherit(cmd: string[], env: Record<string, string>, cwd: string): Promise<number> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd[0]!, cmd.slice(1), { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('error', () => resolvePromise(1))
    child.on('close', code => resolvePromise(code ?? 1))
  })
}

async function checkProfiles(paths: StackPaths, env: Record<string, string>, profiles: string[]): Promise<string | null> {
  if (profiles.length === 0) return null
  const declared = await declaredProfiles(paths, env)
  const unknown = profiles.filter(p => !declared.includes(p))
  if (unknown.length === 0) return null
  return `unknown Compose profile ${unknown.join(', ')}: infra/compose.yaml declares ${declared.length ? declared.join(', ') : 'none'}`
}

/** A fresh token for the host runner, 48 hexadecimal characters, mode 0600 (step 3). */
export function writeRunnerToken(paths: StackPaths): string {
  mkdirSync(paths.runnerDir, { recursive: true })
  const token = randomBytes(24).toString('hex')
  writeFileSync(paths.runnerTokenFile, `${token}\n`, { mode: 0o600 })
  chmodSync(paths.runnerTokenFile, 0o600)
  return token
}

/** Refuses a second start while host services run; stops orphans of a cloud:dev that was killed. */
async function checkRunning(paths: StackPaths): Promise<string | null> {
  const live = await livePidFiles(paths)
  if (live.length === 0) return null
  const orphans = live.filter(i => i.parentPid && !isAlive(i.parentPid))
  if (orphans.length === live.length) {
    await stopServices(paths)
    log(`Stopped ${orphans.map(o => o.id).join(', ')}, left running by an earlier cloud:dev that did not exit cleanly.`)
    return null
  }
  return `The stack's host services are already running (${live.map(i => `${i.id} pid ${i.supervisorPid}`).join(', ')}). `
    + 'Use bun run cloud:status, or stop them with bun run cloud:down first.'
}

export interface UpOptions {
  /** Called once the ready table is printed (cloud:reset prints its time there). */
  onReady?: () => void
}

export async function upCommand(flags: Flags, paths = stackPaths(), opts: UpOptions = {}): Promise<number> {
  const started = performance.now()

  const alreadyRunning = await checkRunning(paths)
  if (alreadyRunning) { log(alreadyRunning); return 1 }

  // 1. Prerequisites (fast path).
  const preview = previewEnv(paths)
  const results = await runDoctor({ repoRoot: paths.repoRoot, env: preview, profiles: flags.profiles, ownPorts: await ownPorts(paths, preview).catch(() => new Set<number>()) })
  if (!doctorPassed(results)) {
    console.log(formatDoctor(results))
    log('\ncloud:dev stopped: fix the failed checks above (bun run cloud:doctor checks again).')
    return 1
  }
  log(`Prerequisites ok (${seconds(started)})`)
  for (const note of doctorNotes(results)) log(note)
  let order: DevServiceId[][]
  try {
    order = startOrder(DEV_SERVICES, flags.only)
  } catch (error) {
    log(`cloud:dev: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }

  // 2. infra/.env.local, and the data folders.
  const loaded = loadStackEnv(paths.envExample, paths.envLocal, paths.repoRoot)
  const { sync } = loaded
  if (sync.created) log('Wrote infra/.env.local from infra/.env.example (with generated development secrets)')
  if (sync.added.length) log(`Added to infra/.env.local: ${sync.added.join(', ')}`)
  // --github=fake or --github=app (steps 5 and 6).
  const fakeGitHub = fakeGitHubValues(parseEnvFile(readFileSync(paths.envExample, 'utf8')), parseEnvFile(readFileSync(paths.envLocal, 'utf8')), process.env, paths.repoRoot)
  const mode = applyGitHubMode(loaded.env, flags.github, fakeGitHub)
  for (const note of mode.notes) log(note)
  if (mode.problems.length) {
    log(`\ncloud:dev stopped: --github=app needs your own test App's values in infra/.env.local (docs/cloud/local-stack.md, "Test GitHub App"):\n${mode.problems.map(p => `  - ${p}`).join('\n')}`)
    return 1
  }
  // NEXGILE_DEV_RUNNERS=host or provider (step 3).
  const runners = runnersMode(mode.env)
  for (const note of runners.notes) log(note)
  if (runners.problems.length) {
    log(`\ncloud:dev stopped: NEXGILE_DEV_RUNNERS=provider (docs/cloud/local-stack.md, "Runner containers"):\n${runners.problems.map(p => `  - ${p}`).join('\n')}`)
    return 1
  }
  // --profile=otel (OPS-04): on Docker Engine for Linux, container-gateway relays platform-api's internal port
  const otel = applyOtelProfile(runners.env, flags.profiles, otelProfileOn(flags.profiles) ? inspectDockerHost() : null, mode.env.NEXGILE_DEV_CONTAINER_HOST)
  for (const note of otel.notes) log(note)
  if (otel.problems.length) {
    log(`\ncloud:dev stopped: --profile=otel (docs/cloud/local-stack.md, "Local telemetry"):\n${otel.problems.map(p => `  - ${p}`).join('\n')}`)
    return 1
  }
  const env = otel.env
  for (const dir of [paths.dataDir, paths.logsDir, paths.pidsDir]) mkdirSync(dir, { recursive: true })

  const profileError = await checkProfiles(paths, env, flags.profiles)
  if (profileError) { log(profileError); return 1 }

  // 3. Backing services.
  log(`Starting postgres, mail and s3${otelProfileOn(flags.profiles) ? ' and otel' : ''} (docker compose up --wait)...`)
  const upCode = await composeUp(paths, env, flags.profiles)
  if (upCode !== 0) {
    const { containers } = await composePs(paths, env)
    for (const service of [...COMPOSE_SERVICES, ...flags.profiles.flatMap(p => PROFILE_SERVICES[p] ?? [])]) {
      const c = containers.find(x => x.service === service)
      if (containerHealthy(c)) continue
      log(`\n${service} did not become healthy (${c ? `${c.state} ${c.health}` : 'not created'}). Its last 50 log lines:`)
      const r = await exec(composeArgs(paths, [], ['logs', '--no-color', '--tail', '50', service]), { env: { ...process.env, ...env }, timeoutMs: 30_000 })
      log(r.stdout + r.stderr)
    }
    await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log'))
    log('cloud:dev stopped: a backing service failed to start.')
    return 1
  }

  // 4. Migrations (PLT-02 adds db:migrate).
  let migrations = 'skipped (added by PLT-02)'
  if (hasRootScript(paths, 'db:migrate')) {
    log('Running migrations (bun run db:migrate)...')
    const code = await runInherit(['bun', 'run', 'db:migrate'], env, paths.repoRoot)
    if (code !== 0) { log('cloud:dev stopped: bun run db:migrate failed.'); return 1 }
    migrations = 'applied'
  }

  // 4b. The seeds a host service needs at startup (phase 'backing', e.g. PLT-17's buckets, without
  // which platform-api stops): they use only the containers, so they run before any host service.
  const ctx: DevContext = { paths, env, flags, runnerToken: writeRunnerToken(paths) }
  let seeds: typeof import('../../infra/dev/seed/index.ts').SEEDS
  try {
    seeds = (await import('../../infra/dev/seed/index.ts')).SEEDS
    checkSeedPhases(seeds)
  } catch (error) {
    log(`\ncloud:dev stopped: the seeds in infra/dev/seed/ do not load: ${error instanceof Error ? error.message : String(error)}`)
    await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log'))
    return 1
  }
  const seedContext: SeedContext = {
    databaseUrl: env.DATABASE_URL ?? '',
    apiUrl: `http://127.0.0.1:${port(env, 'NEXGILE_DEV_PLATFORM_PORT')}`,
    runnerUrl: `ws://127.0.0.1:${port(env, 'NEXGILE_DEV_RUNNER_RPC_PORT')}`,
    runnerToken: ctx.runnerToken,
    dataDir: paths.dataDir,
    repoRoot: paths.repoRoot,
    env,
    llm: flags.llm,
    github: flags.github,
    log,
  }
  const backingResults: SeedResult[] = await runSeeds(seeds, seedContext, { markerFile: paths.seededFile, serviceReady: async () => false, phase: 'backing' })
  const failedBacking = backingResults.find(r => r.status === 'failed')
  if (failedBacking) {
    log(`\ncloud:dev stopped: seed ${failedBacking.name} failed before the host services started: ${failedBacking.detail}`)
    await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log'))
    return 1
  }

  // 5. Host services, in dependency order.
  const running: Started[] = []
  const rows = new Map<DevServiceId, Row>()
  const fail = async (id: DevServiceId, reason: string, logFile?: string) => {
    log(`\n${id} failed to start: ${reason}. Its last 50 log lines:`)
    for (const line of logFile ? tailLog(logFile, 50) : []) log(`  ${line}`)
    await stopServices(paths)
    await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log'))
    log(`\ncloud:dev stopped: ${id} did not start (full log: infra/.data/logs/${id}.log).`)
    return 1
  }
  for (const wave of order) {
    const waiting: Array<Promise<{ id: DevServiceId; started: Started; result: Awaited<ReturnType<typeof waitHealthy>> }>> = []
    for (const id of wave) {
      const service = serviceById(id)
      const plan = planService(service, ctx)
      if (plan.kind === 'skip') {
        rows.set(id, { service: id, url: service.url(env), status: plan.reason, healthy: true, started: false })
        continue
      }
      if (plan.kind === 'stand-in') {
        for (const step of plan.prepare) {
          const code = await runPrepare(step, paths.repoRoot, env, join(paths.logsDir, `${id}.log`))
          if (code !== 0) return fail(id, `${step.join(' ')} exited with code ${code}`, join(paths.logsDir, `${id}.log`))
        }
      }
      log(`Starting ${id}: ${plan.command.join(' ')}${plan.cwd !== paths.repoRoot ? ` (in ${plan.cwd.slice(paths.repoRoot.length + 1)})` : ''}`)
      const prefix = service.logPrefix
      const s = startService(service, plan, ctx, { detach: flags.detach, onLine: line => process.stdout.write(`${prefix} ${line}\n`) })
      running.push(s)
      if (s.withheld?.length) log(`  ${id} is not given ${s.withheld.join(', ')}: it does not read them yet`)
      rows.set(id, { service: id, url: service.url(env), status: plan.kind === 'stand-in' ? `starting (${plan.note})` : 'starting', healthy: false, started: true })
      waiting.push(waitHealthy(startHealth(service, plan, env), s).then(result => ({ id, started: s, result })))
    }
    for (const { id, started: s, result } of await Promise.all(waiting)) {
      if (!result.ok) return fail(id, result.reason, s.logFile)
      const row = rows.get(id)!
      row.healthy = true
      row.status = row.status.replace(/^starting/, 'healthy')
      const note = await serviceById(id).note?.(env).catch(() => null)
      if (note) row.status += ` (${note})`
    }
  }

  // 6. The other seeds, once the host services are healthy.
  const serviceReady = async (id: DevServiceId) => rows.get(id)?.started === true && rows.get(id)?.healthy === true
  const serviceResults: SeedResult[] = await runSeeds(seeds, seedContext, { markerFile: paths.seededFile, serviceReady, phase: 'services' })
  // One result per seed, in dependency order, for the ready table.
  const byName = new Map([...backingResults, ...serviceResults].map(r => [r.name, r]))
  const seedResults: SeedResult[] = seedOrder(seeds).flatMap(s => byName.get(s.name) ?? [])
  const failedSeed = seedResults.find(r => r.status === 'failed')

  // 7. Ready table.
  const { containers } = await composePs(paths, env)
  const allRows = [...composeRows(containers, env, flags.profiles), ...DEV_SERVICES.map(s => rows.get(s.id) ?? { service: s.id, url: s.url(env), status: 'not started (--only)', healthy: true, started: false })]
  console.log(`\nLocal cloud stack ${failedSeed ? 'started with a failed seed' : 'ready'} in ${seconds(started)}\n`)
  console.log(formatRows(allRows))
  console.log(`\nMigrations: ${migrations}`)
  console.log(`Seeds: ${seedResults.map(r => `${r.name} ${r.status}${r.detail ? ` (${r.detail})` : ''}`).join('; ') || 'none'}`)
  if (rows.get('runner')?.started) {
    console.log(`Runner token: infra/.data/runner-1/token (try: bun run apps/test-client/src/index.ts ping --url ws://127.0.0.1:${port(env, 'NEXGILE_DEV_RUNNER_RPC_PORT')} --token "$(cat infra/.data/runner-1/token)")`)
  }
  if (failedSeed) {
    log(`\ncloud:dev stopped: seed ${failedSeed.name} failed: ${failedSeed.detail}`)
    await stopServices(paths)
    await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log'))
    return 1
  }
  opts.onReady?.()

  if (flags.detach || running.length === 0) {
    await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log'))
    if (flags.detach) console.log('\nHost services keep running in the background: bun run cloud:status, bun run cloud:down.')
    return 0
  }

  // 8. Foreground: follow the logs until Ctrl+C.
  console.log('\nFollowing the logs. Ctrl+C stops the host services (containers keep running; cloud:down stops them).\n')
  let stopping = false
  for (const s of running) {
    void s.exited.then((code) => { if (!stopping) log(`[cloud:dev] ${s.id} exited with code ${code} (see infra/.data/logs/${s.id}.log)`) })
  }
  return new Promise<number>((resolvePromise) => {
    const stop = async () => {
      if (stopping) return
      stopping = true
      log('\nStopping host services...')
      const t = performance.now()
      await stopServices(paths, 5000)
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([Promise.all(running.map(s => s.exited)), new Promise((r) => { timer = setTimeout(r, 1000) })])
      clearTimeout(timer)
      await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log')).catch(() => {})
      log(`Stopped in ${seconds(t)}. Containers keep running (bun run cloud:down stops them).`)
      resolvePromise(0)
    }
    process.on('SIGINT', () => { void stop() })
    process.on('SIGTERM', () => { void stop() })
  })
}

export async function statusCommand(flags: Flags, paths = stackPaths()): Promise<number> {
  const env = previewEnv(paths)
  const { containers, error } = await composePs(paths, env)
  if (error) {
    const docker = await realProbe().dockerServer()
    log(docker.error === 'missing' ? 'Docker is not installed (bun run cloud:doctor).'
      : docker.error === 'not-running' ? 'Docker is not running: start it, then bun run cloud:dev.'
      : `docker compose ps failed: ${error}`)
    return 1
  }
  const rows = composeRows(containers, env)
  const live = new Map((await livePidFiles(paths)).map(i => [i.id, i]))
  const ctx: DevContext = { paths, env, flags, runnerToken: '' }
  for (const service of DEV_SERVICES) {
    const info = live.get(service.id)
    if (info) {
      const healthy = await checkHealth(service.health(env))
      const note = healthy ? await service.note?.(env).catch(() => null) : null
      rows.push({ service: service.id, url: service.url(env), status: healthy ? `healthy (pid ${info.supervisorPid})${note ? ` (${note})` : ''}` : `unhealthy (pid ${info.supervisorPid}; infra/.data/logs/${service.id}.log)`, healthy, started: true })
    } else {
      const plan = planService(service, ctx)
      rows.push({ service: service.id, url: service.url(env), status: plan.kind === 'skip' ? plan.reason : 'not running', healthy: plan.kind === 'skip', started: false })
    }
  }
  console.log(formatRows(rows))
  const startedRows = rows.filter(r => r.started)
  if (startedRows.length === 0) { log('\nThe local cloud stack is not running (bun run cloud:dev).'); return 1 }
  return startedRows.every(r => r.healthy) ? 0 : 1
}

export async function downCommand(_flags: Flags, paths = stackPaths(), opts: { volumes?: boolean } = {}): Promise<number> {
  const env = previewEnv(paths)
  const stopped = await stopServices(paths, 5000)
  if (stopped.length) log(`Stopped host services: ${stopped.join(', ')}`)
  if (existsSync(paths.logsDir)) await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log')).catch(() => {})
  const r = await composeDown(paths, env, { volumes: !!opts.volumes })
  if (r.code !== 0) { log(`docker compose down failed: ${(r.stderr || r.stdout).trim()}`); return 1 }
  log(opts.volumes ? 'Stopped the stack and deleted its volumes.' : 'Stopped the stack (data kept; cloud:reset deletes it).')
  return 0
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  const answer = await new Promise<string>(resolvePromise => rl.question(question, resolvePromise))
  rl.close()
  return /^y(es)?$/i.test(answer.trim())
}

export async function resetCommand(flags: Flags, paths = stackPaths()): Promise<number> {
  if (!flags.yes) {
    if (!process.stdin.isTTY) { log('cloud:reset needs --yes when it cannot ask (no terminal).'); return 1 }
    if (!(await confirm('Delete all local cloud data? [y/N] '))) { log('Nothing deleted.'); return 1 }
  }
  const started = performance.now()
  const down = await downCommand(flags, paths, { volumes: true })
  if (down !== 0) return down
  try {
    rmSync(paths.dataDir, { recursive: true, force: true })
  } catch (error) {
    log(`Could not delete infra/.data/: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  log('Deleted infra/.data/ (infra/.env.local kept).')
  // Without --detach, cloud:reset then follows the logs like cloud:dev.
  const code = await upCommand(flags, paths, { onReady: () => log(`cloud:reset took ${seconds(started)}`) })
  if (code !== 0) log(`cloud:reset failed after ${seconds(started)}`)
  return code
}
