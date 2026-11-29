/**
 * Which GitHub the stack talks to (OPS-01 steps 5 and 6). `--github=fake` (the default) points
 * PLT-05 and RUN-03 at the fake GitHub on 4110 with the fake App's values, whatever
 * `infra/.env.local` holds for them, so a developer who keeps their own test App's values there can
 * still switch back. `--github=app` uses those values on github.com, and refuses to start while
 * they are still the fake App's.
 */
import { existsSync, readFileSync } from 'node:fs'
import { buildStackEnv, type EnvEntry } from './env.ts'

/** PLT-05's App settings, filled from the developer's own test App with `--github=app`. */
export const GITHUB_APP_KEYS = ['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_PRIVATE_KEY_FILE', 'GITHUB_APP_WEBHOOK_SECRET', 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET'] as const

/** Set to the fake's values with `--github=fake` (the client secret is generated, and the fake reads the same one). */
const FAKE_KEYS = ['GITHUB_API_URL', 'GITHUB_WEB_URL', 'GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_PRIVATE_KEY_FILE', 'GITHUB_APP_WEBHOOK_SECRET', 'GITHUB_APP_CLIENT_ID'] as const

/** Only the fake has these: RUN-03's `gh` wrapper points `gh` at the fake's HTTPS listener when they are set. */
const FAKE_ONLY_KEYS = ['NEXGILE_DEV_GH_HOST', 'NEXGILE_DEV_GH_CA_FILE', 'NEXGILE_DEV_GITHUB_SETUP_URL'] as const

/**
 * The fake App's values: `infra/.env.example`'s, resolved with the run's own `NEXGILE_DEV_*` values
 * (ports, the generated webhook secret).
 */
export function fakeGitHubValues(example: EnvEntry[], local: EnvEntry[], shell: Record<string, string | undefined>, repoRoot: string): Record<string, string> {
  const own = local.filter(e => e.key.startsWith('NEXGILE_DEV_'))
  return buildStackEnv({ file: [...example, ...own], shell, repoRoot })
}

export interface GitHubMode {
  env: Record<string, string>
  /** Printed, not fatal. */
  notes: string[]
  /** Why the stack cannot start in this mode. */
  problems: string[]
}

export function applyGitHubMode(env: Record<string, string>, mode: 'fake' | 'app', fake: Record<string, string>): GitHubMode {
  const out = { ...env }
  const notes: string[] = []
  const problems: string[] = []
  if (mode === 'fake') {
    const replaced = FAKE_KEYS.filter(k => fake[k] !== undefined && out[k] !== fake[k])
    for (const k of FAKE_KEYS) if (fake[k] !== undefined) out[k] = fake[k]!
    for (const k of FAKE_ONLY_KEYS) if (fake[k] !== undefined && out[k] === undefined) out[k] = fake[k]!
    if (replaced.length) notes.push(`--github=fake uses the fake App's ${replaced.join(', ')} (the values in infra/.env.local are used with --github=app)`)
    return { env: out, notes, problems }
  }
  const same = (k: string) => out[k] !== undefined && out[k] === fake[k]
  if (!out.GITHUB_APP_ID || same('GITHUB_APP_ID')) problems.push('GITHUB_APP_ID is still the fake App\'s (100001): put your test App\'s id in infra/.env.local')
  if (!out.GITHUB_APP_SLUG || same('GITHUB_APP_SLUG')) problems.push('GITHUB_APP_SLUG is still the fake App\'s: put your test App\'s slug in infra/.env.local')
  if (!out.GITHUB_APP_CLIENT_ID || same('GITHUB_APP_CLIENT_ID')) problems.push('GITHUB_APP_CLIENT_ID is still the fake App\'s: put your test App\'s client id in infra/.env.local')
  const keyFile = out.GITHUB_APP_PRIVATE_KEY_FILE
  if (!keyFile || same('GITHUB_APP_PRIVATE_KEY_FILE')) problems.push('GITHUB_APP_PRIVATE_KEY_FILE names the fake App\'s key: download your test App\'s private key and name its path in infra/.env.local')
  else if (!existsSync(keyFile)) problems.push(`GITHUB_APP_PRIVATE_KEY_FILE names ${keyFile}, which does not exist`)
  else if (!/-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(readFileSync(keyFile, 'utf8'))) problems.push(`GITHUB_APP_PRIVATE_KEY_FILE names ${keyFile}, which is not a PEM private key`)
  if (!out.GITHUB_APP_WEBHOOK_SECRET) problems.push('GITHUB_APP_WEBHOOK_SECRET is empty: set the webhook secret you gave your test App')
  if (!out.GITHUB_APP_CLIENT_SECRET) problems.push('GITHUB_APP_CLIENT_SECRET is empty: generate a client secret on your test App\'s page')
  // The fake's addresses become github.com's; another host (GitHub Enterprise) is kept.
  if (!out.GITHUB_API_URL || same('GITHUB_API_URL')) out.GITHUB_API_URL = 'https://api.github.com'
  if (!out.GITHUB_WEB_URL || same('GITHUB_WEB_URL')) out.GITHUB_WEB_URL = 'https://github.com'
  for (const k of FAKE_ONLY_KEYS) if (same(k)) delete out[k]
  if (!out.NEXGILE_DEV_WEBHOOK_PROXY_URL) notes.push('NEXGILE_DEV_WEBHOOK_PROXY_URL is not set, so your test App\'s webhooks do not reach this machine (docs/cloud/local-stack.md, "Test GitHub App")')
  return { env: out, notes, problems }
}
