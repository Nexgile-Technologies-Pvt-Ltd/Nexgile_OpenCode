#!/usr/bin/env bun
/**
 * OPS-10 step 5: `bun run launch:check`, the production-launch gate (scripts/launch/gate.ts).
 *
 *   bun run launch:check [--product cloud|specs] [--stage closed-beta|open-beta|ga|paid] [--env local|staging|production]
 *                        [--status-file <file>] [--web-url <url>] [--repo <owner/name>] [--json [<file>]]
 *   bun run launch:check --write-docs          rewrite docs/launch/checklist.md from CHECKS
 *
 * Prints one row per check of the product (id, outcome, title, owning issues, detail) and exits 1 when a row the stage
 * requires is not a pass. `--json` writes the rows, the sources and every request made, for the stage-change pull
 * request (stdout without a file). Defaults: cloud, closed-beta, local. See docs/launch/checklist.md for the sources.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { CHECKLIST_DOC, renderChecklist } from './checklist-doc'
import { CHECKS, evaluate, type RowResult } from './gate'
import { SignoffBook } from './signoffs'
import { GitHubReader, loadLaunchStatus, MetricsReader, PublicReader, readEnvFile, type Fetch, type RequestRecord } from './sources'
import { DEFERRED_ISSUE, ENVS, PRODUCTS, STAGES, type Env, type GateContext, type Product, type Stage } from './types'

export const REPO_ROOT = resolve(import.meta.dir, '..', '..')
export const DEFAULT_REPO = 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'

export interface CliArgs {
  product: Product
  stage: Stage
  env: Env
  statusFile?: string
  webUrl?: string
  repo?: string
  json?: string | true
  writeDocs: boolean
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { product: 'cloud', stage: 'closed-beta', env: 'local', writeDocs: false }
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i]!.split(/=(.*)/s, 2) as [string, string | undefined]
    const value = (): string => {
      const v = inline ?? argv[++i]
      if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`)
      return v
    }
    const oneOf = <T extends string>(list: readonly T[]): T => {
      const v = value()
      if (!(list as readonly string[]).includes(v)) throw new Error(`${flag} must be one of ${list.join(', ')} (got "${v}")`)
      return v as T
    }
    switch (flag) {
      case '--product': args.product = oneOf(PRODUCTS); break
      case '--stage': args.stage = oneOf(STAGES); break
      case '--env': args.env = oneOf(ENVS); break
      case '--status-file': args.statusFile = value(); break
      case '--web-url': args.webUrl = value(); break
      case '--repo': args.repo = value(); break
      case '--json': args.json = inline ?? (argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : true); break
      case '--write-docs': args.writeDocs = true; break
      default: throw new Error(`unknown option ${flag}`)
    }
  }
  return args
}

export interface RunOptions {
  args: CliArgs
  env?: Record<string, string | undefined>
  repoRoot?: string
  now?: Date
  fetch?: Fetch
}

export interface RunReport {
  product: Product
  stage: Stage
  env: Env
  at: string
  commit: string | null
  sources: Record<string, string>
  rows: RowResult[]
  summary: Record<'pass' | 'fail' | 'unknown' | 'missing', number> & { required: number }
  open: boolean
  requests: RequestRecord[]
}

function commitOf(root: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/** Runs every check of the product; never throws for a source. */
export async function runGate(options: RunOptions): Promise<RunReport> {
  const { args } = options
  const env = options.env ?? process.env
  const repoRoot = options.repoRoot ?? REPO_ROOT
  const now = options.now ?? new Date()
  const requests: RequestRecord[] = []
  const localEnv = args.env === 'local' ? readEnvFile(join(repoRoot, 'infra', '.env.local')) : {}
  const webUrl = args.webUrl ?? env.NEXGILE_LAUNCH_WEB_URL ?? (args.env === 'local' ? `http://localhost:${localEnv.NEXGILE_DEV_WEB_PORT || '5180'}` : undefined)
  const github = new GitHubReader({ repo: args.repo ?? env.GITHUB_REPOSITORY ?? DEFAULT_REPO, token: env.GITHUB_TOKEN || env.GH_TOKEN, fetch: options.fetch }, requests)
  const metrics = new MetricsReader({ url: env.NEXGILE_LAUNCH_METRICS_URL, key: env.NEXGILE_LAUNCH_METRICS_KEY, fetch: options.fetch }, requests)
  const web = new PublicReader({ webUrl, fetch: options.fetch }, requests)
  const status = await loadLaunchStatus(
    { env: args.env, repoRoot, statusFile: args.statusFile, statusUrl: env.NEXGILE_LAUNCH_STATUS_URL, operatorToken: env.NEXGILE_LAUNCH_OPERATOR_TOKEN, fetch: options.fetch },
    requests,
  )
  const ctx: GateContext = { env: args.env, product: args.product, stage: args.stage, now, repoRoot, github, metrics, status, web, signoffs: SignoffBook.read(repoRoot, args.product, now) }
  const rows: RowResult[] = []
  for (const check of CHECKS.filter((c) => c.products.includes(args.product))) rows.push(await evaluate(check, ctx))
  const req = rows.filter((r) => r.required)
  const summary = { required: req.length, pass: 0, fail: 0, unknown: 0, missing: 0 }
  for (const r of req) summary[r.outcome]++
  return {
    product: args.product,
    stage: args.stage,
    env: args.env,
    at: now.toISOString(),
    commit: commitOf(repoRoot),
    sources: {
      github: github.available ? `token for ${github.repo}` : github.missing,
      metrics: metrics.available ? 'NEXGILE_LAUNCH_METRICS_URL' : metrics.missing,
      status: status.ok ? status.from : status.reason,
      web: web.available ? web.webUrl : web.missing,
      signoffs: ctx.signoffs.exists ? ctx.signoffs.file : `${ctx.signoffs.file} (missing)`,
    },
    rows,
    summary,
    open: summary.pass === summary.required,
    requests,
  }
}

const LABEL: Record<RowResult['outcome'], string> = { pass: 'pass', fail: 'FAIL', unknown: 'unknown', missing: 'sign-off' }

export function formatReport(report: RunReport): string {
  const lines = [`Launch gate (OPS-10): ${report.product}, stage ${report.stage}, env ${report.env}, ${report.at}${report.commit ? `, ${report.commit.slice(0, 9)}` : ''}`]
  for (const [name, value] of Object.entries(report.sources)) lines.push(`  ${name}: ${value}`)
  lines.push('')
  for (const row of report.rows) {
    const tag = row.required ? LABEL[row.outcome] : `(${LABEL[row.outcome]})`
    lines.push(`${row.id.padEnd(5)} ${tag.padEnd(10)} ${row.title} [${row.issues.join(', ')}]`)
    lines.push(`      ${row.detail}`)
    if (row.deferred?.length) lines.push(`      waits for #${DEFERRED_ISSUE}: ${row.deferred.map((d) => `${d.section}, ${d.what}`).join('; ')}`)
  }
  const s = report.summary
  lines.push('')
  lines.push(`${s.required} rows required at ${report.stage}: ${s.pass} pass, ${s.fail} fail, ${s.unknown} unknown, ${s.missing} missing a sign-off. ${report.open ? 'The gate is open.' : 'The gate is closed.'}`)
  const notPassing = report.rows.filter((r) => r.required && r.outcome !== 'pass')
  const waiting = notPassing.filter((r) => r.deferred?.length)
  if (notPassing.length) lines.push(`Of the ${notPassing.length} required rows that do not pass, ${waiting.length} name parts that wait for #${DEFERRED_ISSUE} (Aryan's owner-only items)${waiting.length < notPassing.length ? `; ${notPassing.filter((r) => !r.deferred?.length).map((r) => r.id).join(', ')} wait for nothing there` : ''}.`)
  if (report.rows.some((r) => !r.required)) lines.push('Rows in parentheses are not required at this stage.')
  return lines.join('\n')
}

export async function main(argv: string[], options: Omit<RunOptions, 'args'> = {}): Promise<number> {
  let args: CliArgs
  try {
    args = parseArgs(argv)
  } catch (err) {
    console.error(`launch:check: ${(err as Error).message}`)
    return 2
  }
  const root = options.repoRoot ?? REPO_ROOT
  if (args.writeDocs) {
    mkdirSync(dirname(join(root, CHECKLIST_DOC)), { recursive: true })
    writeFileSync(join(root, CHECKLIST_DOC), renderChecklist())
    console.log(`Wrote ${CHECKLIST_DOC}`)
    return 0
  }
  const report = await runGate({ ...options, args })
  if (args.json === true) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(formatReport(report))
    if (args.json) {
      writeFileSync(args.json, `${JSON.stringify(report, null, 2)}\n`)
      console.log(`Wrote ${args.json}`)
    }
  }
  return report.open ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
