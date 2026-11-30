#!/usr/bin/env bun
/**
 * What the sandbox adds to one command (RUN-16's acceptance criterion: under 150 ms p95 for `true`, over 100 runs).
 * `true` runs `--runs` times directly and `--runs` times through the runner's own launcher (`createSandboxLauncher`:
 * bubblewrap with the runner's hidden paths, RUN-09's limit-run in front, and in `limited` network the session's egress
 * bridge), one of each in turn, after 5 warm-up runs that start the egress proxy. Prints JSON: p50 and p95 of each, and
 * of the extra time of each pair (launcher run minus direct run).
 *
 *   docker exec --user 10001:10001 <runner container> bun /app/apps/cloud-runner/scripts/sandbox-cost.ts [--runs 100]
 *
 * Run it where a runner runs (its container, as its user, with the image's NEXGILE_SANDBOX_REQUIRED=1): elsewhere the
 * sandbox's settings, paths and limits are not the runner's. Nothing is written outside a temporary folder.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commandLimits, commandWrapper, readNprocHardLimit, readPidsMax, readUserTasks } from '../src/process-limits.ts'
import { createSandboxLauncher } from '../src/sandbox-launcher.ts'

/** Nearest-rank percentile */
export function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))]!
}

const round = (ms: number) => Math.round(ms * 10) / 10

async function timed(argv: string[], env: Record<string, string>, cwd: string): Promise<number> {
  const started = performance.now()
  const child = Bun.spawn(argv, { env, cwd, stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' })
  const code = await child.exited
  const ms = performance.now() - started
  if (code !== 0) throw new Error(`${argv.at(-1)} exited ${code}: ${(await new Response(child.stderr).text()).trim().slice(0, 400)}`)
  return ms
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const runsAt = args.indexOf('--runs')
  const runs = runsAt >= 0 ? Number(args[runsAt + 1]) : 100
  if (!Number.isInteger(runs) || runs < 1 || runs > 10_000) throw new Error('--runs takes a whole number from 1 to 10000')
  if (process.env.NEXGILE_SANDBOX_REQUIRED !== '1') throw new Error('run this in the runner\'s container (NEXGILE_SANDBOX_REQUIRED=1)')

  const pidsMax = readPidsMax()
  const limits = commandLimits(pidsMax.value, readNprocHardLimit(), typeof pidsMax.value === 'number' ? 0 : readUserTasks() ?? 0)
  const wrapper = commandWrapper(limits)
  const dataDir = process.env.NEXGILE_RUNNER_DATA_DIR || '/data'
  const launcher = createSandboxLauncher({
    paths: {
      dataDir,
      configDir: process.env.NEXGILE_CONFIG_DIR || join(dataDir, 'config'),
      homeDir: process.env.HOME || join(dataDir, 'home'),
      workspaceRoot: process.env.NEXGILE_WORKSPACE_ROOT || join(dataDir, 'workspace'),
    },
    env: { dropped: new Set(), workspaceSecrets: () => ({}) },
    limitRun: () => wrapper.argv ?? [],
  })
  const cwd = mkdtempSync(join(tmpdir(), 'sandbox-cost-'))
  const env: Record<string, string> = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: cwd, LANG: 'C.UTF-8' }
  const viaLauncher = async () => {
    const plan = await launcher.launch({ command: 'true', cwd, env, purpose: 'hook' })
    return timed([plan.file, ...plan.args], plan.env, cwd)
  }
  try {
    let network = 'unknown'
    {
      const plan = await launcher.launch({ command: 'true', cwd, env, purpose: 'hook' })
      network = plan.env.NEXGILE_SANDBOX_NETWORK ?? 'unknown'
      if (plan.env.NEXGILE_SANDBOX !== 'bwrap') throw new Error('the launcher did not wrap the command in bubblewrap')
    }
    for (let i = 0; i < 5; i++) await viaLauncher()
    const direct: number[] = []
    const sandboxed: number[] = []
    const extra: number[] = []
    for (let i = 0; i < runs; i++) {
      // Launch time counts: a command waits for its plan (wrapSpawn) as well as for bubblewrap
      const startedVia = performance.now()
      await viaLauncher()
      const via = performance.now() - startedVia
      const plain = await timed(['true'], env, cwd)
      direct.push(plain)
      sandboxed.push(via)
      extra.push(via - plain)
    }
    console.log(JSON.stringify({
      runs,
      network,
      limitRun: wrapper.argv ? wrapper.via : false,
      directMs: { p50: round(percentile(direct, 0.5)), p95: round(percentile(direct, 0.95)) },
      sandboxedMs: { p50: round(percentile(sandboxed, 0.5)), p95: round(percentile(sandboxed, 0.95)) },
      extraMs: { p50: round(percentile(extra, 0.5)), p95: round(percentile(extra, 0.95)), max: round(Math.max(...extra)) },
    }))
  } finally {
    await launcher.dispose()
    rmSync(cwd, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  await main().catch((error) => {
    console.error(`sandbox-cost: ${(error as Error).message}`)
    process.exit(1)
  })
}
