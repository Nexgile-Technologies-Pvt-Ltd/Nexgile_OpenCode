/**
 * The `github-installation` development seed (PLT-05, infra/dev/seed/github-installation.ts) against a test database
 * and OPS-01's fake GitHub with the stack's own fixtures (installation 1001 on `acme-dev`): after `orgs-and-members`,
 * Acme Dev has installation 1001 and its three repositories, a sync job is queued, and platform-api's own sync of the
 * seeded installation changes nothing; a second run adds no row; an installation attached elsewhere is left alone;
 * the seed is skipped without the table or with `--github=app`. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { githubInstallation, SEED_INSTALLATION_ID } from '../../../infra/dev/seed/github-installation.ts'
import { ACME_DEV, orgsAndMembers } from '../../../infra/dev/seed/orgs-and-members.ts'
import type { SeedContext } from '../../../infra/dev/seed/types.ts'
import { runGitHubToken } from '../scripts/github-token.ts'
import { TEST_MASTER_KEY } from '../src/config.ts'
import { syncInstallation } from '../src/modules/git/github/sync.ts'
import { githubConfigOf, githubEnvOf } from './helpers/github.ts'
import { orgsWorld, type OrgsWorld } from './helpers/two-orgs.ts'

const REPO_ROOT = resolve(import.meta.dir, '../../..')

let w: OrgsWorld
let fake: FakeGitHub
let dir: string
let keyFile: string
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'seed-github-installation-'))
  fake = await startFakeGitHub({ port: 0, dataDir: join(dir, 'data'), lazyRepos: true })
  keyFile = join(dir, 'app-key.pem')
  writeFileSync(keyFile, fake.privateKeyPem)
  w = await orgsWorld({ config: { github: githubConfigOf(fake) } })
})
afterAll(async () => {
  await w?.close()
  await fake?.stop()
  rmSync(dir, { recursive: true, force: true })
})

function seedContext(databaseUrl: string, lines: string[], extra: Partial<SeedContext> = {}): SeedContext {
  return {
    databaseUrl,
    apiUrl: 'http://localhost:8080',
    runnerUrl: 'http://localhost:8090',
    runnerToken: 'unused',
    dataDir: join(dir, 'data'),
    repoRoot: REPO_ROOT,
    env: { GITHUB_API_URL: fake.apiUrl, GITHUB_WEB_URL: fake.webUrl, GITHUB_APP_PRIVATE_KEY_FILE: keyFile, GITHUB_APP_CLIENT_ID: fake.clientId },
    llm: 'fake',
    github: 'fake',
    log: (msg) => void lines.push(msg),
    ...extra,
  }
}

const rows = async () => ({
  installations: (await w.t.admin`select id, org_id, external_id, account_login, repository_selection, jsonb_typeof(permissions) as permissions_type, permissions->>'contents' as contents, removed_at from git_installations order by created_at`) as Array<Record<string, unknown>>,
  repositories: (await w.t.admin`select full_name, external_id, default_branch, removed_at from repositories order by full_name`) as Array<Record<string, unknown>>,
  jobs: (await w.t.admin`select kind, payload, org_id from jobs where kind = 'github.repositories.sync' order by created_at`) as Array<{ kind: string; payload: Record<string, unknown>; org_id: string }>,
})

describe('github-installation seed', () => {
  test('has its reserved name and runs after orgs-and-members and github-fixtures', () => {
    expect(githubInstallation.name).toBe('github-installation')
    expect(githubInstallation.dependsOn).toEqual(['orgs-and-members', 'github-fixtures'])
  })

  test('is skipped without the table, without DATABASE_URL and with --github=app', async () => {
    const empty = await createTestDatabase({ report: false, migrate: false })
    try {
      expect(await githubInstallation.ready(seedContext(empty.url, []))).toEqual({ skip: 'git_installations table missing (run bun run db:migrate)' })
    } finally {
      await empty.drop()
    }
    expect(await githubInstallation.ready(seedContext('', []))).toEqual({ skip: 'DATABASE_URL is not set' })
    expect(await githubInstallation.ready(seedContext(w.t.url, [], { github: 'app' }))).toMatchObject({ skip: expect.stringContaining('--github=app') })
  })

  test('without Acme Dev it attaches nothing and says so', async () => {
    const lines: string[] = []
    expect(await githubInstallation.ready(seedContext(w.t.url, lines))).toBe(true)
    await githubInstallation.run(seedContext(w.t.url, lines))
    expect(lines.join('\n')).toContain(`no organisation ${ACME_DEV.slug}`)
    expect((await rows()).installations).toEqual([])
  })

  test('attaches installation 1001 to Acme Dev with its three repositories and queues a sync; platform-api’s sync agrees; a second run adds nothing', async () => {
    await orgsAndMembers.run(seedContext(w.t.url, []))
    const [acme] = (await w.t.admin`select org_id from org_slugs where slug = ${ACME_DEV.slug}`) as Array<{ org_id: string }>
    const lines: string[] = []
    await githubInstallation.run(seedContext(w.t.url, lines))
    console.info(`[seed] ${lines.join(' | ')}`)
    const first = await rows()
    expect(first.installations).toEqual([
      { id: expect.any(String), org_id: acme!.org_id, external_id: String(SEED_INSTALLATION_ID), account_login: 'acme-dev', repository_selection: 'selected', permissions_type: 'object', contents: 'write', removed_at: null },
    ])
    expect(first.repositories).toEqual([
      { full_name: 'acme-dev/hello-world', external_id: '4001', default_branch: 'main', removed_at: null },
      { full_name: 'acme-dev/poisoned', external_id: '4000', default_branch: 'main', removed_at: null },
      { full_name: 'acme-dev/specs-demo', external_id: '4002', default_branch: 'main', removed_at: null },
    ])
    expect(first.jobs).toEqual([{ kind: 'github.repositories.sync', payload: { installation_id: first.installations[0]!.id, trigger: 'seed' }, org_id: acme!.org_id }])
    expect(lines.join('\n')).toContain('installation 1001 (acme-dev) attached to Acme Dev: acme-dev/hello-world, acme-dev/specs-demo, acme-dev/poisoned; a sync job is queued')

    // platform-api's own sync of the seeded installation (what the queued job runs) finds nothing to change
    const synced = await syncInstallation(w.deps.git, acme!.org_id, first.installations[0]!.id as string, 'seed')
    expect(synced).toMatchObject({ total: 3, added: 0, removed: 0 })

    const again: string[] = []
    await githubInstallation.run(seedContext(w.t.url, again))
    const second = await rows()
    expect(second.installations).toEqual(first.installations)
    expect(second.repositories).toEqual(first.repositories)
    expect(again.join('\n')).toContain('refreshed to Acme Dev')
  })

  test('scripts/github-token.ts prints a token for one repository of the seeded installation; git ls-remote works with it, for that repository only', async () => {
    const env = { NEXGILE_ENV: 'development', DATABASE_URL: w.t.url, PLATFORM_MASTER_KEY: TEST_MASTER_KEY, PLATFORM_LOG_LEVEL: 'warn', ...githubEnvOf(fake) }
    const run = async (args: string[], extra: Record<string, string> = {}) => {
      const out: string[] = []
      const err: string[] = []
      const code = await runGitHubToken(args, { ...env, ...extra }, { out: (l) => out.push(l), err: (l) => err.push(l) })
      return { code, out, err: err.join('\n') }
    }
    const ok = await run(['--org', 'acme-dev', '--repo', 'acme-dev/hello-world'])
    expect(ok.code).toBe(0)
    expect(ok.out).toHaveLength(1)
    const token = ok.out[0]!
    expect(token).toMatch(/^ghs_/)
    expect(ok.err).toContain('runner token for acme-dev/hello-world, expires ')
    expect(ok.err).not.toContain(token)
    const lsRemote = async (repo: string) => {
      const p = Bun.spawn(['git', 'ls-remote', `${fake.webUrl.replace('://', `://x-access-token:${token}@`)}/${repo}.git`], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
      const [code, text, errText] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()])
      return { code, text, errText }
    }
    const listed = await lsRemote('acme-dev/hello-world')
    console.info(`[github-token.ts] git ls-remote acme-dev/hello-world: exit ${listed.code}, ${listed.text.trim().split('\n').join(' | ')}${listed.code ? ` ${listed.errText.split(token).join('<token>')}` : ''}`)
    expect(listed.code).toBe(0)
    expect(listed.text).toContain('HEAD')
    expect((await lsRemote('acme-dev/specs-demo')).code).not.toBe(0)
    // the audit row says what it was for, and holds no token
    const [audit] = (await w.t.admin`select details::text as d from audit_events where action = 'git.token.issued' order by occurred_at desc limit 1`) as Array<{ d: string }>
    expect(JSON.parse(audit!.d)).toMatchObject({ purpose: 'dev_script', permission_set: 'runner', repositories: 1 })
    expect(audit!.d).not.toContain(token)

    // refusals: outside development, an unknown repository or organisation, a bad set, no options
    expect((await run(['--org', 'acme-dev', '--repo', 'acme-dev/hello-world'], { NEXGILE_ENV: 'staging' })).code).toBe(1)
    const staging = await run(['--org', 'acme-dev', '--repo', 'acme-dev/hello-world'], { NEXGILE_ENV: 'production' })
    expect(staging).toMatchObject({ code: 1, out: [] })
    expect(staging.err).toContain('development only')
    expect(await run(['--org', 'acme-dev', '--repo', 'acme-sandbox/sandbox'])).toMatchObject({ code: 1, out: [] })
    expect((await run(['--org', 'nobody-here', '--repo', 'acme-dev/hello-world'])).err).toContain('no organisation nobody-here')
    expect((await run(['--org', 'acme-dev', '--repo', 'acme-dev/hello-world', '--set', 'workflows'])).code).toBe(2)
    expect((await run([])).code).toBe(2)
    // the drift_check set is not a runner's, but the script may ask for it (purpose dev_script)
    const drift = await run(['--org', 'acme-dev', '--repo', 'acme-dev/hello-world', '--set', 'drift_check'])
    expect(drift.code).toBe(0)
    expect(drift.err).toContain('checks:write')
  })

  test('an installation attached to another organisation is left as it is', async () => {
    await w.t.admin`update git_installations set removed_at = now() where external_id = ${String(SEED_INSTALLATION_ID)}`
    const other = Bun.randomUUIDv7()
    await w.t.admin`insert into organizations (id, slug, name) values (${other}, 'someone-else', 'Someone Else')`
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${Bun.randomUUIDv7()}, ${other}, 'github', ${String(SEED_INSTALLATION_ID)}, 'acme-dev', 'Organization')`
    const lines: string[] = []
    await githubInstallation.run(seedContext(w.t.url, lines))
    expect(lines.join('\n')).toContain('is attached to another organisation')
    const attached = (await w.t.admin`select org_id from git_installations where external_id = ${String(SEED_INSTALLATION_ID)} and removed_at is null`) as Array<{ org_id: string }>
    expect(attached).toEqual([{ org_id: other }])
  })
})
