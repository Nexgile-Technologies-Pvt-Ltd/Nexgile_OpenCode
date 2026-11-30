/**
 * Whether the stack runs cloud workspaces in runner containers (OPS-01's `NEXGILE_DEV_RUNNERS=provider`, PLT-07). Only
 * then does a workspace made through platform-api reach `running`: in the default host mode platform-api has no runner
 * provider, and the workspace stays `starting` (docs/cloud/local-stack.md, "Runner containers").
 *
 * The test process's `NEXGILE_DEV_RUNNERS` wins, as in `stack.ts`; else the value in `infra/.env.local`; else `host`.
 * A plain module (no Playwright), so `bun test` could check it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

/** Why a test that needs a running workspace skips in host mode. */
export const NEEDS_RUNNER_CONTAINERS =
  'a workspace reaches Running only in runner containers: bun run runner:image, then NEXGILE_DEV_RUNNERS=provider for cloud:dev and the suite (docs/cloud/local-stack.md)'

/** `NEXGILE_DEV_RUNNERS=…` of an env file's text, or undefined. */
export function runnersModeOf(envFileText: string): string | undefined {
  const line = envFileText.split('\n').find(l => /^\s*NEXGILE_DEV_RUNNERS\s*=/.test(l))
  const value = line?.split('=').slice(1).join('=').trim().replace(/^(['"])(.*)\1$/, '$2')
  return value || undefined
}

export function runnerContainers(env: Record<string, string | undefined> = process.env, repoRoot = REPO_ROOT): boolean {
  let mode = env.NEXGILE_DEV_RUNNERS
  if (!mode) {
    try {
      mode = runnersModeOf(readFileSync(join(repoRoot, 'infra', '.env.local'), 'utf8'))
    } catch {
      mode = undefined
    }
  }
  return (mode || 'host') === 'provider'
}
