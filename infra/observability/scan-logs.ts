#!/usr/bin/env bun
/**
 * Looks for personal data and secrets in log lines (OPS-04 step 1): email addresses, GitHub tokens (`ghs_`, `ghp_`,
 * `gho_`, `github_pat_`, …), `sk-ant-` and `sk-` keys, a value after `Bearer ` and JWT-shaped strings
 * (`LOG_LEAK_RULES` of `@nexgile/shared/telemetry/log-schema`). The services' redaction markers (`[REDACTED]`,
 * `[REDACTED_EMAIL]`, `[redacted:<rule>]`) are not findings.
 *
 *   bun run infra/observability/scan-logs.ts [files or folders...] [--since 24h] [--json]
 *   bun run infra/observability/scan-logs.ts --env staging --since 24h
 *
 * Without paths it reads the local stack's logs, `infra/.data/logs/`. Folders are read recursively; `.gz` files are
 * unpacked; bytes that are not UTF-8 are read as replacement characters, so a binary file never stops the scan. With
 * `--since`, a JSON line whose `ts` is older is skipped (other lines are always read). A finding prints the file, the line
 * number, the rule and the first 4 characters and length of the match, never the match itself. Exit 0 with no finding,
 * 1 with findings, 2 on a usage error.
 *
 * `--env staging|production` reads the environment's log store, which comes with OPS-04 M2 (the D10 backend); until then
 * it says so and exits 2. OPS-07 runs the same script in CI.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { findLeaks, type Leak } from '@nexgile/shared/telemetry/log-schema'

export interface Finding {
  file: string
  line: number
  rule: string
  masked: string
}

export interface ScanResult {
  files: number
  lines: number
  skipped: number
  findings: Finding[]
}

export interface ScanOptions {
  /** Skip JSON lines whose `ts` is before this time (ms since the epoch). */
  since?: number
  /** Shown paths are relative to this folder. */
  base?: string
}

const DURATION = /^(\d+)(m|h|d)$/

/** `30m`, `24h`, `7d` in milliseconds; null when it is none of those. */
export function parseDuration(text: string): number | null {
  const m = DURATION.exec(text.trim())
  if (!m) return null
  return Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm' | 'h' | 'd']
}

function filesUnder(path: string): string[] {
  const stat = statSync(path)
  if (!stat.isDirectory()) return [path]
  return readdirSync(path)
    .sort()
    .flatMap((name) => filesUnder(join(path, name)))
}

function textOf(path: string): string {
  let bytes: Uint8Array = readFileSync(path)
  if (path.endsWith('.gz')) bytes = gunzipSync(bytes)
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

/** The `ts` of a JSON line in ms, or null when the line is not JSON or has none. */
function lineTime(line: string): number | null {
  if (!line.startsWith('{')) return null
  const m = /"ts"\s*:\s*"([^"]+)"/.exec(line)
  if (!m) return null
  const t = Date.parse(m[1]!)
  return Number.isNaN(t) ? null : t
}

export function scanPaths(paths: string[], options: ScanOptions = {}): ScanResult {
  const result: ScanResult = { files: 0, lines: 0, skipped: 0, findings: [] }
  for (const file of paths.flatMap(filesUnder)) {
    result.files++
    // Shown with `/`, on Windows too (DSK-06)
    const shown = options.base ? relative(options.base, file).split(sep).join('/') : file
    const lines = textOf(file).split('\n')
    lines.forEach((line, index) => {
      if (line.length === 0) return
      if (options.since !== undefined) {
        const t = lineTime(line)
        if (t !== null && t < options.since) {
          result.skipped++
          return
        }
      }
      result.lines++
      for (const leak of findLeaks(line) as Leak[]) result.findings.push({ file: shown, line: index + 1, rule: leak.rule, masked: leak.masked })
    })
  }
  return result
}

function usage(message: string): never {
  console.error(`scan-logs: ${message}\nusage: bun run infra/observability/scan-logs.ts [files or folders...] [--since 24h] [--json] [--env local|staging|production]`)
  process.exit(2)
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..', '..')
  const args = process.argv.slice(2)
  const paths: string[] = []
  let since: number | undefined
  let json = false
  let env = 'local'
  for (let i = 0; i < args.length; i++) {
    const [name, inline] = args[i]!.startsWith('--') && args[i]!.includes('=') ? args[i]!.split(/=(.*)/s) : [args[i]!, undefined]
    const value = () => inline ?? args[++i]
    if (name === '--since') {
      const ms = parseDuration(value() ?? '')
      if (ms === null) usage('--since takes a duration such as 30m, 24h or 7d')
      since = Date.now() - ms
    } else if (name === '--json') json = true
    else if (name === '--env') env = value() ?? ''
    else if (name.startsWith('--')) usage(`unknown option ${name}`)
    else paths.push(resolve(name))
  }
  if (env !== 'local') {
    if (env !== 'staging' && env !== 'production') usage(`--env takes local, staging or production (got ${JSON.stringify(env)})`)
    console.error(`scan-logs: reading ${env}'s log store needs the backend D10's ADR names; it comes with OPS-04 M2. Scan exported files by passing their paths.`)
    process.exit(2)
  }
  if (paths.length === 0) paths.push(join(root, 'infra', '.data', 'logs'))
  for (const p of paths) if (!existsSync(p)) usage(`${p} does not exist`)
  const result = scanPaths(paths, { since, base: process.cwd() })
  if (json) console.log(JSON.stringify(result, null, 2))
  else {
    for (const f of result.findings) console.log(`${f.file}:${f.line}: ${f.rule} ${f.masked}`)
    const byRule = Object.entries(result.findings.reduce<Record<string, number>>((acc, f) => ({ ...acc, [f.rule]: (acc[f.rule] ?? 0) + 1 }), {}))
    console.log(`${result.files} files, ${result.lines} lines${result.skipped ? ` (${result.skipped} older lines skipped)` : ''}, ${result.findings.length} findings${byRule.length ? `: ${byRule.map(([r, n]) => `${r} ${n}`).join(', ')}` : ''}`)
  }
  process.exit(result.findings.length > 0 ? 1 : 0)
}
