#!/usr/bin/env bun
/**
 * The `stack` job of cloud-ci.yml (OPS-03): after `bun run cloud:dev --detach`, hand the integration tests the
 * stack's settings from infra/.env.local, resolved the way the stack resolves them (`${NAME}` references,
 * scripts/cloud-dev/env.ts): TEST_DATABASE_URL, and every OBJECT_STORAGE_* value (PLT-17's object storage tests run
 * against the stack's S3-compatible server and must not skip).
 *
 *   bun scripts/ci/stack-env.ts --github-env "$GITHUB_ENV"
 *
 * Each value goes into the file as KEY=value; the secret ones (passwords in URLs, keys and secrets) are masked
 * first (`::add-mask::`), so a later log line never shows them. Nothing else is printed but the key names.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildStackEnv, parseEnvFile } from '../cloud-dev/env.ts'

export const ROOT = resolve(import.meta.dir, '..', '..')
export const ENV_LOCAL = join(ROOT, 'infra', '.env.local')

/** The keys the integration tests read from the stack. */
export function testKeys(env: Record<string, string>): string[] {
  return Object.keys(env)
    .filter((k) => k === 'TEST_DATABASE_URL' || k.startsWith('OBJECT_STORAGE_'))
    .sort()
}

/** The values to mask: URL passwords, and every value whose key names a secret. */
export function secretsOf(env: Record<string, string>, keys: string[]): string[] {
  const out = new Set<string>()
  for (const key of keys) {
    const value = env[key]!
    try {
      const url = new URL(value)
      if (url.password) out.add(decodeURIComponent(url.password))
    } catch {
      // not a URL
    }
    if (/SECRET|PASSWORD|TOKEN|ACCESS_KEY/.test(key) && value) out.add(value)
  }
  return [...out]
}

export function main(argv: string[], envLocal = ENV_LOCAL, write: (line: string) => void = (l) => console.log(l)): number {
  const at = argv.indexOf('--github-env')
  const githubEnv = at >= 0 ? argv[at + 1] : undefined
  if (!githubEnv) {
    console.error('usage: bun scripts/ci/stack-env.ts --github-env <file>')
    return 2
  }
  if (!existsSync(envLocal)) {
    console.error(`error: ${envLocal} not found; start the stack first (bun run cloud:dev --detach)`)
    return 1
  }
  const env = buildStackEnv({ file: parseEnvFile(readFileSync(envLocal, 'utf8')), shell: {}, repoRoot: ROOT })
  const keys = testKeys(env)
  if (!keys.includes('TEST_DATABASE_URL')) {
    console.error(`error: ${envLocal} has no TEST_DATABASE_URL`)
    return 1
  }
  for (const value of secretsOf(env, keys)) write(`::add-mask::${value}`)
  for (const key of keys) {
    if (/[\r\n]/.test(env[key]!)) {
      console.error(`error: ${key} has a line break`)
      return 1
    }
  }
  appendFileSync(githubEnv, `${keys.map((k) => `${k}=${env[k]}`).join('\n')}\n`)
  write(`stack settings for the tests: ${keys.join(', ')}`)
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
