/**
 * One installation token for a manual check (PLT-05 step 13). Development only: it refuses with exit 1 unless
 * `NEXGILE_ENV` is `development`. Run it from apps/platform-api with the local stack's settings:
 *
 *   cd apps/platform-api && bun --env-file=../../infra/.env.local scripts/github-token.ts --org acme-dev --repo acme-dev/hello-world [--set runner]
 *
 * `--org` is the organisation's slug (or id); `--repo` one of its repositories (`owner/name`, as synced from the
 * installation); `--set` a permission set of src/modules/git/github/permission-sets.ts (default `runner`). The token
 * goes through the same service as every other caller (narrowed to that repository and set, refused before GitHub
 * otherwise) and writes the audit event `git.token.issued` with purpose `dev_script`. Only the token goes to stdout,
 * so `TOKEN=$(bun … scripts/github-token.ts …)` works; what it is for goes to stderr. Exit 0 with a token, 1 when it
 * is refused or GitHub does not answer, 2 for usage.
 */
import type { Db } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { createGitServices } from '../src/modules/git/index.ts'
import { isGitHubUnavailable } from '../src/modules/git/github/client.ts'
import { PERMISSION_SETS, type PermissionSetName } from '../src/modules/git/github/permission-sets.ts'
import { allAttachedInstallations } from '../src/modules/git/github/store.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../src/modules/git/github/tokens.ts'
import { createLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'

export const GITHUB_TOKEN_USAGE = `Usage (from apps/platform-api, development only):
  bun --env-file=../../infra/.env.local scripts/github-token.ts --org <slug or id> --repo <owner/name> [--set <${Object.keys(PERMISSION_SETS).join('|')}>]`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/

export class GitHubTokenUsageError extends Error {
  override readonly name = 'GitHubTokenUsageError'
}

export interface GitHubTokenArgs {
  org: string
  repo: string
  set: PermissionSetName
}

export function parseGitHubTokenArgs(argv: readonly string[]): GitHubTokenArgs {
  let org: string | undefined
  let repo: string | undefined
  let set: PermissionSetName = 'runner'
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    const value = argv[i + 1]
    switch (flag) {
      case '--org':
        if (!value || !(UUID.test(value) || SLUG.test(value))) throw new GitHubTokenUsageError('--org needs an organisation slug or id')
        org = value.toLowerCase()
        i++
        break
      case '--repo':
        if (!value || !REPO.test(value)) throw new GitHubTokenUsageError('--repo needs a repository as owner/name')
        repo = value
        i++
        break
      case '--set':
        if (!value || !Object.prototype.hasOwnProperty.call(PERMISSION_SETS, value)) throw new GitHubTokenUsageError(`--set needs one of ${Object.keys(PERMISSION_SETS).join(', ')}`)
        set = value as PermissionSetName
        i++
        break
      default:
        throw new GitHubTokenUsageError(`unknown option "${String(flag).slice(0, 40)}"`)
    }
  }
  if (!org) throw new GitHubTokenUsageError('name the organisation with --org')
  if (!repo) throw new GitHubTokenUsageError('name the repository with --repo')
  return { org, repo, set }
}

/** The organisation of a slug among those with an attached installation (each checked in its own scope), or null. */
async function orgOfSlug(db: Db, slug: string): Promise<string | null> {
  const orgIds = [...new Set((await allAttachedInstallations(db)).map((i) => i.orgId))]
  for (const orgId of orgIds) {
    const own = await db.withOrg(orgId, (tx) => tx.named('git.dev_token.slug')`select 1 from org_slugs where slug = ${slug} and org_id = ${tx.orgId} and released_at is null`, {
      name: 'git.dev_token.slug',
    })
    if (own.length > 0) return orgId
  }
  return null
}

export async function runGitHubToken(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
  io: { out(line: string): void; err(line: string): void } = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) },
): Promise<number> {
  let args: GitHubTokenArgs
  try {
    args = parseGitHubTokenArgs(argv)
  } catch (e) {
    if (!(e instanceof GitHubTokenUsageError)) throw e
    io.err(`github-token.ts: ${e.message}`)
    io.err(GITHUB_TOKEN_USAGE)
    return 2
  }
  if ((env.NEXGILE_ENV ?? 'development') !== 'development') {
    io.err(`github-token.ts: development only (NEXGILE_ENV is ${env.NEXGILE_ENV}); tokens elsewhere are handed out by the service to the callers that need them`)
    return 1
  }
  let config
  try {
    config = loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message)
      return 1
    }
    throw e
  }
  if (!config.github.app) {
    io.err('github-token.ts: the GitHub App is not configured (GITHUB_APP_*; bun run cloud:dev writes the fake App into infra/.env.local)')
    return 1
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db: Db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('github-token.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const auditSink = createAuditSink({ db, env: config.env, logger })
    const git = createGitServices({ config, db, logger, metrics: createHttpMetrics(), auditSink })
    const orgId = UUID.test(args.org) ? args.org : await orgOfSlug(db, args.org)
    if (!orgId) {
      io.err(`github-token.ts: no organisation ${args.org} with an attached GitHub installation`)
      return 1
    }
    const repo = await db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('git.dev_token.repo')`
          select id, installation_id, full_name from repositories where lower(full_name) = lower(${args.repo}) and removed_at is null order by synced_at desc limit 1`
        return rows[0] as { id: string; installation_id: string; full_name: string } | undefined
      },
      { name: 'git.dev_token.repo' },
    )
    if (!repo) {
      io.err(`github-token.ts: ${args.repo} is not a repository of ${args.org} (attach the installation and let it sync first)`)
      return 1
    }
    try {
      const t = await git.tokens!.installationToken({ orgId, installationId: repo.installation_id, repositoryIds: [repo.id], permissionSet: args.set, purpose: 'dev_script' })
      io.err(`github-token.ts: ${args.set} token for ${repo.full_name}, expires ${t.expiresAt}; permissions ${Object.entries(t.permissions).map(([k, v]) => `${k}:${v}`).join(', ')}`)
      io.out(t.token)
      return 0
    } catch (e) {
      if (e instanceof GitHubTokenRefusedError || e instanceof GitHubInstallationUnavailableError) io.err(`github-token.ts: refused (${e.message})`)
      else if (isGitHubUnavailable(e)) io.err(`github-token.ts: GitHub did not answer (${(e as Error).message})`)
      else io.err(`github-token.ts: ${(e as Error).message}`)
      return 1
    }
  } finally {
    await db.close()
  }
}

if (import.meta.main) {
  const code = await runGitHubToken(process.argv.slice(2))
  process.exit(code)
}
