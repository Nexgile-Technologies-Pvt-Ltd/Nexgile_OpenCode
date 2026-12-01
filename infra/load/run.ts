#!/usr/bin/env bun
/**
 * Runs one load scenario (OPS-08 step 8):
 *
 *   bun infra/load/run.ts --scenario <L1..L9|GA> --env <local|staging> [--scale <n>] [--duration <s|m|h>] [--out <dir>]
 *   (bun run load:run …)
 *
 * - **Production is refused** (`--env production`, or a target whose host is under the production domain but not the
 *   staging one), with the production host named, before anything is sent.
 * - **Local** (OPS-08 M1): against `bun run cloud:dev` (L2 and L3 need `NEXGILE_DEV_RUNNERS=provider` and `bun run
 *   runner:image`), scale 0.05 by default and a short default duration (`--duration` sets it). The run's log and its
 *   result file go to `infra/load/results/local/` (git-ignored); `run.link` is the log as a `file://` URL and
 *   `release.sha` the checked-out commit, and `check.ts` checks the result before the command exits.
 * - **Staging** arrives with OPS-08 M2 (the load people, load generators and the staging fake model); until then the
 *   command says what is missing. `withGenerators` already destroys generators after a run that fails.
 *
 * Exit codes: those of check.ts (0 passed, 1 a threshold missed); 1 also when the stack does not answer or the
 * scenario failed to run; 2 refused (production); 64 usage.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runCheck } from './check.ts'
import { LOAD_DIR, SCENARIOS, type LoadResult, type ScenarioId } from './result.ts'
import { L1 } from './scenarios/L1-api.ts'
import { L2 } from './scenarios/L2-gateway.ts'
import { L3 } from './scenarios/L3-runners.ts'
import type { Scenario } from './scenarios/types.ts'

export const RUN_USAGE = 'Usage: bun infra/load/run.ts --scenario <L1..L9|GA> --env <local|staging> [--scale <n>] [--duration <n>s|m|h] [--out <dir>]'
export const REPO_ROOT = resolve(LOAD_DIR, '..', '..')
export const LOCAL_RESULTS = join(LOAD_DIR, 'results', 'local')

export const SCENARIO_RUNNERS: Partial<Record<ScenarioId, Scenario>> = { L1, L2, L3 }

/** Why a scenario cannot run yet, for the ones M1 does not run. */
export const NOT_YET: Partial<Record<ScenarioId, string>> = {
  L4: 'L4 (wake storm) arrives with OPS-08 M2',
  L5: 'L5 (24-hour soak) arrives with OPS-08 M2',
  L6: 'L6 (co-editing) arrives with OPS-08 M2; its staging run waits for SPC-02 there',
  L7: 'L7 (MCP) waits for HND-01 (the specs MCP endpoint) and OPS-08 M2',
  L8: 'L8 (failure) arrives with OPS-08 M2: it kills an API instance and a runner host in staging',
  L9: 'L9 (events, mail and files) arrives with OPS-08 M2',
  GA: 'GA arrives with OPS-08 M3 (at --scale 0.2 first)',
}

export const STAGING_NEEDS = [
  'the load people load-0001 … load-0200 on the account server\'s staging client, their password as NEXGILE_LOAD_USER_PASSWORD in the staging secret manager (Aryan)',
  'staging access that can create and destroy load generators, and the monthly load-testing budget (Aryan)',
  'the staging fake model deployed by OPS-03\'s staging deploy, and infra/tofu/modules/load-generators/ (OPS-08 M2)',
]

export class RunUsageError extends Error {}

export interface RunArgs {
  scenario: ScenarioId
  env: 'local' | 'staging' | 'production'
  scale: number
  durationSeconds: number | null
  out: string | null
}

/** `30`, `30s`, `5m`, `1h` to seconds. */
export function parseDuration(value: string): number {
  const m = /^(\d+(?:\.\d+)?)(s|m|h)?$/.exec(value)
  if (!m) throw new RunUsageError(`--duration ${value.slice(0, 20)} is not a duration (30s, 5m, 1h)`)
  const seconds = Number(m[1]) * (m[2] === 'h' ? 3600 : m[2] === 'm' ? 60 : 1)
  if (seconds < 5 || seconds > 48 * 3600) throw new RunUsageError('--duration is 5 s to 48 h')
  return seconds
}

export function parseRunArgs(argv: readonly string[]): RunArgs {
  const values = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    if (!['--scenario', '--env', '--scale', '--duration', '--out'].includes(flag)) throw new RunUsageError(`unknown option ${flag.slice(0, 40)}`)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new RunUsageError(`${flag} needs a value`)
    values.set(flag, value)
    i++
  }
  const scenario = (values.get('--scenario') ?? '').toUpperCase()
  if (!(SCENARIOS as readonly string[]).includes(scenario)) throw new RunUsageError(`--scenario is one of ${SCENARIOS.join(', ')}`)
  const env = values.get('--env')
  if (env !== 'local' && env !== 'staging' && env !== 'production') throw new RunUsageError('--env is local or staging')
  const scale = Number(values.get('--scale') ?? (env === 'local' ? 0.05 : 1))
  if (!Number.isFinite(scale) || scale <= 0 || scale > 5) throw new RunUsageError('--scale is a number above 0, at most 5 (the GA scale)')
  const duration = values.get('--duration')
  return { scenario: scenario as ScenarioId, env, scale, durationSeconds: duration ? parseDuration(duration) : null, out: values.get('--out') ?? null }
}

/** The production host names this machine knows (`app.<NEXGILE_PRODUCTION_DOMAIN>`, the frames domain), for the refusal. */
export function productionHost(env: Record<string, string | undefined>): string {
  return env.NEXGILE_PRODUCTION_DOMAIN ? `app.${env.NEXGILE_PRODUCTION_DOMAIN}` : 'app.{NEXGILE_PRODUCTION_DOMAIN}'
}

const under = (host: string, domain: string | undefined) => !!domain && (host === domain || host.endsWith(`.${domain}`))

/** True when `host` is production's: under its domain or frames domain, and not under the staging domain within it. */
export function isProductionHost(host: string, env: Record<string, string | undefined>): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  const staging = under(h, env.NEXGILE_STAGING_DOMAIN?.toLowerCase()) || under(h, env.NEXGILE_STAGING_FRAMES_DOMAIN?.toLowerCase())
  if (staging) return false
  return under(h, env.NEXGILE_PRODUCTION_DOMAIN?.toLowerCase()) || under(h, env.NEXGILE_PRODUCTION_FRAMES_DOMAIN?.toLowerCase())
}

/** The refusal of a run against production, or null. */
export function productionRefusal(args: Pick<RunArgs, 'env'>, target: string | null, env: Record<string, string | undefined>): string | null {
  if (args.env === 'production') return `refusing to load production (${productionHost(env)}): load runs go to staging or the local stack only`
  if (target) {
    const host = new URL(target).hostname
    if (isProductionHost(host, env)) return `refusing to load ${host}: it is a production host (under ${env.NEXGILE_PRODUCTION_DOMAIN ?? env.NEXGILE_PRODUCTION_FRAMES_DOMAIN}); load runs go to staging or the local stack only`
  }
  return null
}

/** The web origin a run targets. */
export function targetOf(args: Pick<RunArgs, 'env'>, env: Record<string, string | undefined>): string | null {
  if (args.env === 'local') return env.NEXGILE_LOAD_WEB_URL || `http://localhost:${env.NEXGILE_DEV_WEB_PORT || '5180'}`
  if (args.env === 'staging') return env.NEXGILE_LOAD_STAGING_URL || (env.NEXGILE_STAGING_DOMAIN ? `https://app.${env.NEXGILE_STAGING_DOMAIN}` : null)
  return null
}

/** A load generator machine (staging, OPS-08 M2's `infra/tofu/modules/load-generators/`). */
export interface Generator {
  id: string
  address: string
}

export interface GeneratorProvisioner {
  create(count: number): Promise<Generator[]>
  destroy(generators: readonly Generator[]): Promise<void>
}

/**
 * Creates `count` generators, runs `work` with them and destroys them whatever happened: after a failure of `work`
 * (then its error is thrown again) and after a failure of `create` part-way (what it made is destroyed). A failed
 * destroy is reported with the generators left, never swallowed.
 */
export async function withGenerators<T>(provisioner: GeneratorProvisioner, count: number, work: (generators: Generator[]) => Promise<T>): Promise<T> {
  let generators: Generator[] = []
  let failure: unknown = null
  let result: T | undefined
  try {
    generators = await provisioner.create(count)
    result = await work(generators)
  } catch (error) {
    failure = error
    const partial = (error as { created?: Generator[] })?.created
    if (generators.length === 0 && Array.isArray(partial)) generators = partial
  }
  if (generators.length > 0) {
    try {
      await provisioner.destroy(generators)
    } catch (error) {
      const left = generators.map((g) => g.id).join(', ')
      throw new Error(`destroying the load generators failed (${error instanceof Error ? error.message : String(error)}); left running: ${left}; remove them by their tag nexgile:purpose=load${failure ? `; the run had failed first: ${failure instanceof Error ? failure.message : String(failure)}` : ''}`)
    }
  }
  if (failure) throw failure
  return result as T
}

export function gitCommit(root = REPO_ROOT): string | null {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

/** Tracked files that differ from the commit, so a result says when it did not run the commit as it is. */
export function gitLocalChanges(root = REPO_ROOT): string[] {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' })
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean).map((l) => l.slice(3)) : []
}

export interface RunDeps {
  env: Record<string, string | undefined>
  reachable(web: string): Promise<boolean>
  commit(): string | null
  /** Tracked files changed since the commit (a local run records them with its release). */
  localChanges(): string[]
  now(): Date
  print(line: string): void
  scenarios: Partial<Record<ScenarioId, Scenario>>
}

export const defaultRunDeps: RunDeps = {
  env: process.env,
  async reachable(web) {
    try {
      return (await fetch(`${web}/api/v1/openapi.json`, { signal: AbortSignal.timeout(5_000) })).ok
    } catch {
      return false
    }
  },
  commit: () => gitCommit(),
  localChanges: () => gitLocalChanges(),
  now: () => new Date(),
  print: (line) => console.log(line),
  scenarios: SCENARIO_RUNNERS,
}

export async function runLoad(argv: readonly string[], deps: RunDeps = defaultRunDeps): Promise<{ code: number; resultFile?: string }> {
  let args: RunArgs
  try {
    args = parseRunArgs(argv)
  } catch (error) {
    if (!(error instanceof RunUsageError)) throw error
    deps.print(`${error.message}\n${RUN_USAGE}`)
    return { code: 64 }
  }
  const target = targetOf(args, deps.env)
  const refused = productionRefusal(args, target, deps.env)
  if (refused) {
    deps.print(refused)
    return { code: 2 }
  }
  if (args.env === 'staging') {
    deps.print(`staging runs arrive with OPS-08 M2; they need:\n${STAGING_NEEDS.map((n) => `- ${n}`).join('\n')}`)
    return { code: 1 }
  }
  // Production was refused above; what is left is a local run
  if (args.env !== 'local') return { code: 2 }
  const scenario = deps.scenarios[args.scenario]
  if (!scenario) {
    deps.print(NOT_YET[args.scenario] ?? `${args.scenario} has no local run`)
    return { code: 1 }
  }
  if (!(await deps.reachable(target!))) {
    deps.print(`${target} does not answer; start the stack: bun run cloud:dev${args.scenario === 'L1' ? '' : ' (with NEXGILE_DEV_RUNNERS=provider, after bun run runner:image)'}`)
    return { code: 1 }
  }
  const sha = deps.commit()
  if (!sha) {
    deps.print('cannot read the checked-out commit (git rev-parse HEAD): a result must name its release')
    return { code: 1 }
  }

  const changed = deps.localChanges()
  const outDir = resolve(args.out ?? LOCAL_RESULTS)
  mkdirSync(outDir, { recursive: true })
  const started = deps.now()
  const stamp = started.toISOString().replace(/[:.]/g, '-')
  const logFile = join(outDir, `${stamp}-${args.scenario}.log`)
  const resultFile = join(outDir, `${stamp}-${args.scenario}.json`)
  const log = (line: string) => {
    const stamped = `${deps.now().toISOString()} ${line}`
    appendFileSync(logFile, `${stamped}\n`)
    deps.print(line)
  }
  const durationSeconds = args.durationSeconds ?? scenario.defaultDurationSeconds[args.env]
  log(`load:run ${args.scenario} (${scenario.title}) --env ${args.env} --scale ${args.scale} for ${durationSeconds} s against ${target} at ${sha.slice(0, 12)}${changed.length ? ` with local changes to ${changed.join(', ')}` : ''}`)
  let run
  try {
    run = await scenario.run({ env: args.env, scale: args.scale, durationMs: durationSeconds * 1000, log })
  } catch (error) {
    log(`the run failed: ${error instanceof Error ? error.message : String(error)}`)
    return { code: 1 }
  }
  const result: LoadResult = {
    scenario: args.scenario,
    env: args.env,
    scale: args.scale,
    durationSeconds,
    release: { sha, manifest: 'local checkout', ...(changed.length ? { localChanges: changed } : {}) },
    run: { link: pathToFileURL(logFile).href, startedAt: started.toISOString(), finishedAt: deps.now().toISOString() },
    environment: run.environment,
    limits: run.limits,
    load: run.load,
    metrics: run.metrics,
    ...(run.notCollected ? { notCollected: run.notCollected } : {}),
    notes: run.notes,
  }
  writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`)
  for (const note of run.notes) log(`note: ${note}`)
  log(`result: ${relative(REPO_ROOT, resultFile)}`)
  const code = runCheck([resultFile], (line) => log(line))
  return { code, resultFile }
}

if (import.meta.main) {
  const { code } = await runLoad(process.argv.slice(2))
  process.exit(code)
}
