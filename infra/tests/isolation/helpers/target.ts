/**
 * Where the tenant-isolation suites run (OPS-12 step 9): `NEXGILE_ISOLATION_TARGET=local` (the default, OPS-01's stack
 * through the web origin `http://localhost:5180`, which proxies `/api` and its WebSockets to platform-api) or `staging`
 * (OPS-12 M3: the staging URL and the `iso-*` test accounts; not wired yet).
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..', '..')
export const DATA_DIR = join(REPO_ROOT, 'infra', '.data')

export type TargetName = 'local' | 'staging'

export interface IsolationTarget {
  name: TargetName
  /** The web origin every call goes through (it proxies `/api`). */
  web: string
  /** Local only: the stack's environment (`infra/.env.local`), for the cases that need the database or a script. */
  local: boolean
}

export function targetName(env: Record<string, string | undefined> = process.env): TargetName {
  const name = (env.NEXGILE_ISOLATION_TARGET ?? 'local').trim() || 'local'
  if (name !== 'local' && name !== 'staging') throw new Error(`NEXGILE_ISOLATION_TARGET must be local or staging (got ${JSON.stringify(name.slice(0, 40))})`)
  return name
}

export function isolationTarget(env: Record<string, string | undefined> = process.env): IsolationTarget {
  const name = targetName(env)
  if (name === 'staging') {
    const web = env.NEXGILE_ISOLATION_STAGING_URL
    if (!web) throw new Error('NEXGILE_ISOLATION_TARGET=staging needs NEXGILE_ISOLATION_STAGING_URL (OPS-12 M3)')
    return { name, web: web.replace(/\/$/, ''), local: false }
  }
  const port = env.NEXGILE_DEV_WEB_PORT || localEnvValue('NEXGILE_DEV_WEB_PORT') || '5180'
  return { name, web: (env.NEXGILE_ISOLATION_WEB_URL || `http://localhost:${port}`).replace(/\/$/, ''), local: true }
}

/** A value of `infra/.env.local` without resolving references (ports only), or undefined. */
function localEnvValue(key: string): string | undefined {
  const file = join(REPO_ROOT, 'infra', '.env.local')
  if (!existsSync(file)) return undefined
  const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith(`${key}=`))
  const value = line?.slice(key.length + 1).trim()
  return value && !value.includes('${') ? value : undefined
}
