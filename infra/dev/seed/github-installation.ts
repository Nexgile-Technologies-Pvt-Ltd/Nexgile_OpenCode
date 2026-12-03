/**
 * Seed `github-installation` (PLT-05): the fake GitHub's installation 1001 (`acme-dev`, with `acme-dev/hello-world`
 * and `acme-dev/specs-demo`) attached to the organisation Acme Dev (`acme-dev`, seed `orgs-and-members`), as the
 * install flow would leave it, so the repository pages and the workspace seed have repositories without a manual
 * install. Installation 1003 (`acme-sandbox`) is left for the manual install check (docs/cloud/local-stack.md).
 *
 * 1. Through the fake (`GITHUB_API_URL`, an App JWT signed with `GITHUB_APP_PRIVATE_KEY_FILE`): the installation
 *    (`GET /app/installations/1001`), an installation token, and its repositories (`GET /installation/repositories`).
 * 2. In one transaction: the `git_installations` row of Acme Dev (inserted, or its details refreshed), the
 *    `repositories` rows (inserted or refreshed; any other repository of the installation marked removed), and a
 *    `github.repositories.sync` job (trigger `seed`) so platform-api's worker syncs it again its own way.
 *
 * It does nothing to an installation attached to another organisation (it says so), writes no token anywhere, and
 * with `--github=app` does nothing: install your own test App through the Git settings page instead. It connects
 * with the stack's `DATABASE_URL` (the database owner), and is skipped until the `git_installations` table exists.
 */
import { SQL } from 'bun'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { signAppJwt } from '../fake-github/keys.ts'
import { loadFixtures } from '../fake-github/fixtures.ts'
import { ACME_DEV } from './orgs-and-members.ts'
import type { DevSeed, SeedContext } from './types.ts'

export const SEED_INSTALLATION_ID = 1001

export interface SeedInstallation {
  externalId: string
  accountLogin: string
  accountType: string
  repositorySelection: 'all' | 'selected' | null
  permissions: Record<string, string>
  repositories: Array<{ externalId: string; fullName: string; defaultBranch: string | null; private: boolean; archived: boolean; htmlUrl: string; cloneUrl: string; pushedAt: string | null }>
}

interface GitHubRepo {
  id: number
  full_name: string
  default_branch?: string | null
  private?: boolean
  archived?: boolean
  html_url: string
  clone_url: string
  pushed_at?: string | null
}

/** The installation and its repositories, read from the fake GitHub as platform-api reads them. */
export async function readInstallation(opts: { apiUrl: string; privateKeyPem: string; clientId: string; installationId: number }): Promise<SeedInstallation> {
  const call = async (path: string, auth: string, init: RequestInit = {}) => {
    const res = await fetch(`${opts.apiUrl}${path}`, {
      ...init,
      headers: { authorization: auth, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'nexgile-dev-seed' },
      signal: AbortSignal.timeout(15_000),
    }).catch((error: unknown) => {
      throw new Error(`the fake GitHub does not answer on ${opts.apiUrl} (${error instanceof Error ? error.message : String(error)})`)
    })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} answered ${res.status}: ${String(body.message ?? '')}`)
    return { body, link: res.headers.get('link') }
  }
  const jwt = signAppJwt(opts.privateKeyPem, { iss: opts.clientId })
  const inst = (await call(`/app/installations/${opts.installationId}`, `Bearer ${jwt}`)).body as {
    account?: { login?: string; type?: string }
    repository_selection?: 'all' | 'selected'
    permissions?: Record<string, string>
  }
  if (!inst.account?.login) throw new Error(`installation ${opts.installationId} has no account on the fake GitHub`)
  const { token } = (await call(`/app/installations/${opts.installationId}/access_tokens`, `Bearer ${jwt}`, { method: 'POST', body: JSON.stringify({ permissions: { metadata: 'read' } }) })).body as { token?: string }
  if (typeof token !== 'string') throw new Error(`installation ${opts.installationId} got no installation token`)
  const repos: GitHubRepo[] = []
  let path: string | null = '/installation/repositories?per_page=100'
  for (let page = 0; path && page < 20; page++) {
    const { body, link } = await call(path, `token ${token}`)
    repos.push(...(((body as { repositories?: GitHubRepo[] }).repositories ?? []) as GitHubRepo[]))
    const next = link?.split(',').map((p) => /<([^>]+)>\s*;\s*rel="next"/.exec(p)?.[1]).find(Boolean)
    path = next ? next.slice(opts.apiUrl.length) : null
  }
  return {
    externalId: String(opts.installationId),
    accountLogin: inst.account.login,
    accountType: inst.account.type ?? 'Organization',
    repositorySelection: inst.repository_selection ?? null,
    permissions: inst.permissions ?? {},
    repositories: repos.map((r) => ({
      externalId: String(r.id),
      fullName: r.full_name,
      defaultBranch: r.default_branch ?? null,
      private: r.private ?? false,
      archived: r.archived ?? false,
      htmlUrl: r.html_url,
      cloneUrl: r.clone_url,
      pushedAt: r.pushed_at ?? null,
    })),
  }
}

export type SeedOutcome =
  | { state: 'attached' | 'refreshed'; orgId: string; installationId: string; repositories: number; removed: number }
  | { state: 'elsewhere'; orgId: string }
  | { state: 'no_org' }

/** Attaches (or refreshes) the installation for Acme Dev and enqueues a sync; see the file comment. */
export async function seedGitHubInstallation(sql: SQL, inst: SeedInstallation, orgSlug: string = ACME_DEV.slug): Promise<SeedOutcome> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('seed.github-installation'))`
    const [org] = await tx`
      select o.id from org_slugs s join organizations o on o.id = s.org_id where s.slug = ${orgSlug} and s.released_at is null and o.deleted_at is null`
    if (!org) return { state: 'no_org' } as const
    const orgId = org.id as string
    const [owner] = await tx`select user_id from memberships where org_id = ${orgId} and role = 'owner' order by created_at limit 1`
    const [attached] = await tx`select id, org_id from git_installations where provider = 'github' and external_id = ${inst.externalId} and removed_at is null`
    if (attached && attached.org_id !== orgId) return { state: 'elsewhere', orgId: attached.org_id as string } as const
    // Bun's SQL sends an object to a jsonb parameter as JSON (a string would arrive as a JSON string)
    const permissions = inst.permissions
    let installationId: string
    let state: 'attached' | 'refreshed'
    if (attached) {
      installationId = attached.id as string
      state = 'refreshed'
      await tx`
        update git_installations set account_login = ${inst.accountLogin}, account_type = ${inst.accountType}, repository_selection = ${inst.repositorySelection},
          permissions = ${permissions}::jsonb, updated_at = now() where id = ${installationId}`
    } else {
      // a detached row of this organisation comes back (as the install flow does), else a new row
      const [previous] = await tx`
        select id from git_installations where provider = 'github' and external_id = ${inst.externalId} and org_id = ${orgId} order by removed_at desc limit 1`
      installationId = (previous?.id as string | undefined) ?? Bun.randomUUIDv7()
      state = 'attached'
      if (previous) {
        await tx`
          update git_installations set removed_at = null, suspended_at = null, account_login = ${inst.accountLogin}, account_type = ${inst.accountType},
            repository_selection = ${inst.repositorySelection}, permissions = ${permissions}::jsonb, updated_at = now() where id = ${installationId}`
      } else {
        await tx`
          insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by)
          values (${installationId}, ${orgId}, 'github', ${inst.externalId}, ${inst.accountLogin}, ${inst.accountType}, ${inst.repositorySelection}, ${permissions}::jsonb, ${(owner?.user_id as string | undefined) ?? null})`
      }
    }
    for (const r of inst.repositories) {
      await tx`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, archived, html_url, clone_url, pushed_at, synced_at)
        values (${Bun.randomUUIDv7()}, ${orgId}, ${installationId}, 'github', ${r.externalId}, ${r.fullName}, ${r.defaultBranch}, ${r.private}, ${r.archived}, ${r.htmlUrl}, ${r.cloneUrl}, ${r.pushedAt}, now())
        on conflict (provider, external_id, org_id) do update set installation_id = excluded.installation_id, full_name = excluded.full_name,
          default_branch = excluded.default_branch, private = excluded.private, archived = excluded.archived, html_url = excluded.html_url,
          clone_url = excluded.clone_url, pushed_at = excluded.pushed_at, synced_at = excluded.synced_at, removed_at = null`
    }
    const keep = inst.repositories.map((r) => r.externalId)
    const removed = await tx`
      update repositories set removed_at = now() where installation_id = ${installationId} and removed_at is null
        and external_id not in (select jsonb_array_elements_text((${{ keep }}::jsonb)->'keep')) returning id`
    await tx`
      insert into jobs (id, org_id, kind, payload, dedupe_key)
      values (${Bun.randomUUIDv7()}, ${orgId}, 'github.repositories.sync', ${{ installation_id: installationId, trigger: 'seed' }}::jsonb,
        ${`github.repositories.sync:${installationId}:seed:${Date.now()}`})`
    return { state, orgId, installationId, repositories: inst.repositories.length, removed: removed.length }
  })
}

async function tableExists(sql: SQL, name: string): Promise<boolean> {
  const [row] = await sql`select to_regclass(${`public.${name}`}) is not null as ok`
  return row?.ok === true
}

export const githubInstallation: DevSeed = {
  name: 'github-installation',
  // 2: acme-dev/poisoned joined installation 1001 (OPS-12's prompt-injection test)
  version: 2,
  dependsOn: ['orgs-and-members', 'github-fixtures'],
  services: ['fake-github'],
  async ready(ctx: SeedContext) {
    if (ctx.github === 'app') return { skip: '--github=app: install your own test App from the Git settings page (docs/cloud/github-app.md)' }
    if (!ctx.databaseUrl) return { skip: 'DATABASE_URL is not set' }
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      return (await tableExists(sql, 'git_installations')) ? true : { skip: 'git_installations table missing (run bun run db:migrate)' }
    } finally {
      await sql.close()
    }
  },
  async run(ctx: SeedContext) {
    const fixtures = loadFixtures()
    const port = ctx.env.NEXGILE_DEV_GITHUB_PORT || '4110'
    const apiUrl = (ctx.env.GITHUB_API_URL || `http://127.0.0.1:${port}`).replace(/\/$/, '')
    const keyFile = ctx.env.GITHUB_APP_PRIVATE_KEY_FILE || join(ctx.dataDir, 'fake-github', 'app-key.pem')
    if (!existsSync(keyFile)) throw new Error(`no App key at ${keyFile}: the fake GitHub writes it on start`)
    const inst = await readInstallation({ apiUrl, privateKeyPem: readFileSync(keyFile, 'utf8'), clientId: ctx.env.GITHUB_APP_CLIENT_ID || fixtures.app.clientId, installationId: SEED_INSTALLATION_ID })
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      const out = await seedGitHubInstallation(sql, inst)
      if (out.state === 'no_org') ctx.log(`no organisation ${ACME_DEV.slug} (seed orgs-and-members): nothing attached`)
      else if (out.state === 'elsewhere') ctx.log(`installation ${SEED_INSTALLATION_ID} is attached to another organisation (${out.orgId}); left as it is`)
      else {
        ctx.log(
          `installation ${SEED_INSTALLATION_ID} (${inst.accountLogin}) ${out.state} to ${ACME_DEV.name}: ${inst.repositories.map((r) => r.fullName).join(', ')}` +
            `${out.removed ? `; ${out.removed} no longer reachable marked removed` : ''}; a sync job is queued`,
        )
      }
    } finally {
      await sql.close()
    }
  },
}
