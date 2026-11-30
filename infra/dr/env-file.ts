/**
 * The local stack's environment as `bun run cloud:dev` builds it (scripts/cloud-dev/env.ts): `infra/.env.local` under
 * the shell's NEXGILE_DEV_* values, `${NAME}` and `${NAME:-default}` resolved (with NEXGILE_REPO_ROOT), empties dropped.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildStackEnv, parseEnvFile } from '../../scripts/cloud-dev/env.ts'
import { DrError } from './provider.ts'

export const REPO_ROOT = resolve(import.meta.dir, '../..')
export const LOCAL_ENV_FILE = join(REPO_ROOT, 'infra', '.env.local')

/** The environment a `KEY=value` file gives a run of the stack. */
export function stackEnvFromFile(file: string, repoRoot = REPO_ROOT, shell: Record<string, string | undefined> = process.env): Record<string, string> {
  return buildStackEnv({ file: parseEnvFile(readFileSync(file, 'utf8')), shell, repoRoot })
}

/** The local stack's environment; `infra/.env.local` exists once `bun run cloud:dev` ran. */
export function readLocalStackEnv(file = LOCAL_ENV_FILE): Record<string, string> {
  if (!existsSync(file)) throw new DrError(`${join('infra', '.env.local')} does not exist: start the local stack first (bun run cloud:dev)`)
  const env = stackEnvFromFile(file)
  if (!env.DATABASE_URL) throw new DrError('infra/.env.local has no DATABASE_URL')
  return env
}
