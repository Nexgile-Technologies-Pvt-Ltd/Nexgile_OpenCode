/** `docker compose` for the stack's backing services (postgres, mail, s3) in infra/compose.yaml. */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { exec, type ExecResult } from './exec.ts'
import type { StackPaths } from './paths.ts'

export const COMPOSE_PROJECT = 'nexgile-dev'
export const COMPOSE_SERVICES = ['postgres', 'mail', 's3'] as const
export type ComposeServiceName = (typeof COMPOSE_SERVICES)[number]

export interface ComposeContainer {
  service: string
  state: string
  /** '' when the service has no health check. */
  health: string
  publishedPorts: number[]
}

export function composeArgs(paths: StackPaths, profiles: string[], args: string[]): string[] {
  return ['docker', 'compose', '-f', paths.composeFile, '-p', COMPOSE_PROJECT, ...profiles.flatMap(p => ['--profile', p]), ...args]
}

const composeEnv = (env: Record<string, string>) => ({ ...process.env, ...env })

/** Profiles declared in infra/compose.yaml (later issues add some, e.g. `otel`). */
export async function declaredProfiles(paths: StackPaths, env: Record<string, string>): Promise<string[]> {
  const r = await exec(composeArgs(paths, [], ['config', '--profiles']), { env: composeEnv(env), timeoutMs: 30_000 })
  if (r.code !== 0) throw new Error(`docker compose config failed: ${r.stderr.trim() || r.stdout.trim()}`)
  return r.stdout.split('\n').map(s => s.trim()).filter(Boolean)
}

/** `docker compose up -d --wait`, its progress shown on stderr. Resolves to the exit code. */
export function composeUp(paths: StackPaths, env: Record<string, string>, profiles: string[], waitTimeoutS = 300): Promise<number> {
  const cmd = composeArgs(paths, profiles, ['up', '-d', '--wait', '--wait-timeout', String(waitTimeoutS)])
  return new Promise((resolvePromise) => {
    const child = spawn(cmd[0]!, cmd.slice(1), { env: composeEnv(env), stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('error', () => resolvePromise(1))
    child.on('close', code => resolvePromise(code ?? 1))
  })
}

/** Parses `docker compose ps --format json`: NDJSON (Compose 2.21 and later) or one JSON array (older). */
export function parseComposePs(text: string): ComposeContainer[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  let rows: any[]
  if (trimmed.startsWith('[')) rows = JSON.parse(trimmed)
  else rows = trimmed.split('\n').filter(l => l.trim()).map(l => JSON.parse(l))
  return rows.map(row => ({
    service: String(row.Service ?? ''),
    state: String(row.State ?? '').toLowerCase(),
    health: String(row.Health ?? '').toLowerCase(),
    publishedPorts: Array.isArray(row.Publishers)
      ? [...new Set<number>(row.Publishers.map((p: any) => Number(p.PublishedPort)).filter((n: number) => n > 0))]
      : [],
  }))
}

export async function composePs(paths: StackPaths, env: Record<string, string>): Promise<{ containers: ComposeContainer[]; error?: string }> {
  const r = await exec(composeArgs(paths, [], ['ps', '--all', '--format', 'json']), { env: composeEnv(env), timeoutMs: 30_000 })
  if (r.code !== 0) return { containers: [], error: r.stderr.trim() || 'docker compose ps failed' }
  return { containers: parseComposePs(r.stdout) }
}

export function containerHealthy(c: ComposeContainer | undefined): boolean {
  return !!c && c.state === 'running' && (c.health === '' || c.health === 'healthy')
}

export async function composeLogs(paths: StackPaths, env: Record<string, string>, tail?: number): Promise<string> {
  const r = await exec(composeArgs(paths, [], ['logs', '--no-color', '--timestamps', ...(tail ? ['--tail', String(tail)] : []), ...COMPOSE_SERVICES]), { env: composeEnv(env), timeoutMs: 60_000 })
  return r.stdout + r.stderr
}

/** Writes `docker compose logs` of postgres, mail and s3 to infra/.data/logs/compose.log. */
export async function writeComposeLog(paths: StackPaths, env: Record<string, string>, file: string): Promise<void> {
  const text = await composeLogs(paths, env)
  if (text.trim()) writeFileSync(file, text)
}

/** Containers that run only with a profile on (OPS-04's `otel`), by profile. */
export const PROFILE_SERVICES: Record<string, string[]> = { otel: ['otel'] }

/**
 * `docker compose down` with every declared profile on, so a profile's container (OPS-04's `otel`) stops too and
 * `-v` also deletes its volume.
 */
export async function composeDown(paths: StackPaths, env: Record<string, string>, opts: { volumes: boolean }): Promise<ExecResult> {
  const profiles = await declaredProfiles(paths, env).catch(() => [] as string[])
  return exec(composeArgs(paths, profiles, ['down', '--remove-orphans', ...(opts.volumes ? ['-v'] : [])]), { env: composeEnv(env), timeoutMs: 120_000 })
}
