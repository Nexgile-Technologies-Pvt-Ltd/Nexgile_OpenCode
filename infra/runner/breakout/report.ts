#!/usr/bin/env bun
/**
 * Writes breakout-report.json (RUN-09 step 8) from run.sh's results: every check, its result and seconds, the lines
 * it held and escaped on, and the host it ran on. Logs never hold a token or a key: the checks print what commands
 * printed, and the agent's environment holds none (run.sh gives the runner a dev token by file only).
 *
 *   bun report.ts <results.tsv> <logs folder> <report.json>
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

export interface CheckReport {
  id: number
  name: string
  kind: string
  /** `skip`: the check does not apply to the target (BREAKOUT_TARGET=stack), its log says why */
  result: 'pass' | 'fail' | 'error' | 'skip'
  seconds: number
  held: string[]
  escaped: string[]
  log: string[]
}

/** One check's entry from its results line, its file's header and its log (exported for the unit test). */
export function checkReport(line: string, header: string, log: string): CheckReport {
  const [id, name, result, ms] = line.split('\t')
  const lines = log.split('\n')
  return {
    id: Number(id),
    name: name!,
    kind: /\((agent|process|terminal)[^)]*\)/.exec(header)?.[1] ?? 'agent',
    result: result as CheckReport['result'],
    seconds: Math.round(Number(ms) / 100) / 10,
    held: lines.filter(l => l.startsWith('  held: ')).map(l => l.slice(8)),
    escaped: lines.filter(l => l.startsWith('  ESCAPED: ')).map(l => l.slice(11)),
    log: lines.filter(l => !l.startsWith('  held: ')).slice(-40),
  }
}

function run(file: string, args: string[]): string {
  try {
    return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return 'unknown'
  }
}

if (import.meta.main) {
  const [resultsFile, logsDir, out] = process.argv.slice(2)
  if (!resultsFile || !logsDir || !out) {
    console.error('usage: bun report.ts <results.tsv> <logs folder> <report.json>')
    process.exit(2)
  }
  const checksDir = join(import.meta.dir, 'checks')
  const checkFiles = readdirSync(checksDir)
  const logs = new Set(readdirSync(logsDir))
  const checks = readFileSync(resultsFile, 'utf8').split('\n').filter(Boolean).map(line => {
    const [id, name] = line.split('\t')
    const base = `${id!.padStart(2, '0')}-${name}`
    const file = checkFiles.find(f => f === `${base}.sh`)
    const header = file ? readFileSync(join(checksDir, file), 'utf8').split('\n').slice(1, 4).join(' ') : ''
    return checkReport(line, header, logs.has(`${base}.log`) ? readFileSync(join(logsDir, `${base}.log`), 'utf8') : '')
  })
  const image = process.env.RUNNER_IMAGE ?? 'nexgile/cloud-runner:dev'
  const startedMs = Number(process.env.BREAKOUT_STARTED_MS ?? Date.now())
  const report = {
    suite: 'RUN-09 break-out suite (infra/runner/breakout)',
    startedAt: new Date(startedMs).toISOString(),
    seconds: Math.round((Date.now() - startedMs) / 1000),
    image: { name: image, id: run('docker', ['image', 'inspect', '--format', '{{.Id}}', image]), revision: run('docker', ['image', 'inspect', '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}', image]) },
    host: {
      kernel: run('uname', ['-r']),
      os: run('sh', ['-c', '. /etc/os-release && echo "$PRETTY_NAME"']),
      docker: run('docker', ['version', '--format', '{{.Server.Version}}']),
      compose: process.env.BREAKOUT_COMPOSE_VERSION ?? 'unknown',
      apparmor: process.env.BREAKOUT_APPARMOR ?? 'unknown',
      cgroup: run('docker', ['info', '--format', '{{.CgroupVersion}}']),
    },
    target: process.env.BREAKOUT_TARGET === 'stack'
      ? { name: 'stack', network: process.env.BREAKOUT_STACK_NETWORK ?? null, workspace: process.env.BREAKOUT_STACK_WORKSPACE ?? null, neighbour: process.env.BREAKOUT_STACK_NEIGHBOUR ?? null }
      : { name: 'compose' },
    options: {
      drop: process.env.BREAKOUT_DROP || null,
      llm: process.env.BREAKOUT_LLM ?? 'scripted',
      extraCa: process.env.BREAKOUT_EXTRA_CA_USED === '1',
      checks: process.env.BREAKOUT_CHECKS || 'all',
    },
    summary: {
      checks: checks.length,
      passed: checks.filter(c => c.result === 'pass').length,
      failed: checks.filter(c => c.result === 'fail').length,
      errors: checks.filter(c => c.result === 'error').length,
      skipped: checks.filter(c => c.result === 'skip').length,
      escapes: checks.reduce((n, c) => n + c.escaped.length, 0),
    },
    checks,
  }
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n')
  const s = report.summary
  console.log(`${basename(out)}: ${s.passed} of ${s.checks} checks held, ${s.failed} failed, ${s.errors} could not run, ${s.skipped ? `${s.skipped} skipped (not on this target), ` : ''}${s.escapes} escapes (${report.seconds} s)`)
}
