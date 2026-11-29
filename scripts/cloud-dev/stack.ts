/**
 * The commands of the local cloud stack (OPS-01 step 4): up, down, reset, status, doctor.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { buildStackEnv, loadStackEnv, parseEnvFile } from './env.ts'
import { doctorPassed, formatDoctor, realProbe, runDoctor } from './doctor.ts'
import { COMPOSE_SERVICES, composeArgs, composeDown, composePs, composeUp, containerHealthy, declaredProfiles, writeComposeLog, type ComposeContainer } from './compose.ts'
import { exec } from './exec.ts'
import { port } from './ports.ts'
import { stackPaths, type StackPaths } from './paths.ts'
import type { Flags } from './flags.ts'

export interface StackContext {
  paths: StackPaths
  env: Record<string, string>
  flags: Flags
}

export interface Row {
  service: string
  url: string
  status: string
  healthy: boolean
}

const log = (msg: string) => process.stderr.write(`${msg}\n`)

/** The run's environment without writing anything (the doctor runs before .env.local exists). */
function previewEnv(paths: StackPaths): Record<string, string> {
  const source = existsSync(paths.envLocal) ? paths.envLocal : paths.envExample
  return buildStackEnv({ file: parseEnvFile(readFileSync(source, 'utf8')), shell: process.env, repoRoot: paths.repoRoot })
}

/** Ports the stack's own running containers publish: not a conflict for the doctor. */
async function ownPorts(paths: StackPaths, env: Record<string, string>): Promise<Set<number>> {
  const { containers } = await composePs(paths, env)
  return new Set(containers.filter(c => c.state === 'running').flatMap(c => c.publishedPorts))
}

export async function doctorCommand(flags: Flags, paths = stackPaths()): Promise<number> {
  const env = previewEnv(paths)
  const results = await runDoctor({ repoRoot: paths.repoRoot, env, profiles: flags.profiles, ownPorts: await ownPorts(paths, env).catch(() => new Set<number>()) })
  console.log(formatDoctor(results))
  return doctorPassed(results) ? 0 : 1
}

function composeRows(containers: ComposeContainer[], env: Record<string, string>): Row[] {
  const urls: Record<string, string> = {
    postgres: `postgres://127.0.0.1:${port(env, 'NEXGILE_DEV_PG_PORT')}/nexgile`,
    mail: `smtp://127.0.0.1:${port(env, 'NEXGILE_DEV_SMTP_PORT')}, UI http://localhost:${port(env, 'NEXGILE_DEV_MAIL_UI_PORT')}`,
    s3: `http://127.0.0.1:${port(env, 'NEXGILE_DEV_S3_PORT')}, console http://localhost:${port(env, 'NEXGILE_DEV_S3_CONSOLE_PORT')}`,
  }
  return COMPOSE_SERVICES.map((service) => {
    const c = containers.find(x => x.service === service)
    const healthy = containerHealthy(c)
    return { service, url: urls[service]!, status: !c ? 'not running' : healthy ? 'healthy' : `${c.state}${c.health ? ` (${c.health})` : ''}`, healthy }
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
  return `unknown Compose profile ${unknown.join(', ')}: infra/compose.yaml declares ${declared.length ? declared.join(', ') : 'none yet'} (OPS-04 adds otel)`
}

export async function upCommand(flags: Flags, paths = stackPaths()): Promise<number> {
  const started = performance.now()

  // 1. Prerequisites (fast path).
  const preview = previewEnv(paths)
  const results = await runDoctor({ repoRoot: paths.repoRoot, env: preview, profiles: flags.profiles, ownPorts: await ownPorts(paths, preview).catch(() => new Set<number>()) })
  if (!doctorPassed(results)) {
    console.log(formatDoctor(results))
    log('\ncloud:dev stopped: fix the failed checks above (bun run cloud:doctor checks again).')
    return 1
  }
  log(`Prerequisites ok (${((performance.now() - started) / 1000).toFixed(1)} s)`)

  // 2. infra/.env.local, and the data folders.
  const { env, sync } = loadStackEnv(paths.envExample, paths.envLocal, paths.repoRoot)
  if (sync.created) log('Wrote infra/.env.local from infra/.env.example (with generated development secrets)')
  if (sync.added.length) log(`Added to infra/.env.local: ${sync.added.join(', ')}`)
  for (const dir of [paths.dataDir, paths.logsDir, paths.pidsDir]) mkdirSync(dir, { recursive: true })

  const profileError = await checkProfiles(paths, env, flags.profiles)
  if (profileError) { log(profileError); return 1 }

  // 3. Backing services.
  log('Starting postgres, mail and s3 (docker compose up --wait)...')
  const upCode = await composeUp(paths, env, flags.profiles)
  if (upCode !== 0) {
    const { containers } = await composePs(paths, env)
    for (const service of COMPOSE_SERVICES) {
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

  // 5. Ready table.
  const { containers } = await composePs(paths, env)
  const rows = composeRows(containers, env)
  console.log(`\nLocal cloud stack ready in ${((performance.now() - started) / 1000).toFixed(1)} s\n`)
  console.log(formatRows(rows))
  console.log(`\nMigrations: ${migrations}`)
  await writeComposeLog(paths, env, join(paths.logsDir, 'compose.log'))
  return rows.every(r => r.healthy) ? 0 : 1
}

export async function statusCommand(_flags: Flags, paths = stackPaths()): Promise<number> {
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
  console.log(formatRows(rows))
  const startedRows = rows.filter(r => r.status !== 'not running')
  if (startedRows.length === 0) { log('\nThe local cloud stack is not running (bun run cloud:dev).'); return 1 }
  return rows.every(r => r.healthy) ? 0 : 1
}

export async function downCommand(_flags: Flags, paths = stackPaths(), opts: { volumes?: boolean } = {}): Promise<number> {
  const env = previewEnv(paths)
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
  const code = await upCommand(flags, paths)
  log(`cloud:reset took ${((performance.now() - started) / 1000).toFixed(1)} s`)
  return code
}

