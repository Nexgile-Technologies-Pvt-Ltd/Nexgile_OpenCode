/**
 * Seed `isolation-fixtures` (OPS-12 step 1, the name OPS-01 reserves): the second organisation the tenant-isolation suite
 * (`infra/tests/isolation/`, `bun run test:isolation`) attacks Acme Dev from, and the data it searches for.
 *
 * 1. Globex Dev (`globex-dev`) with the Globex people of `users.json`: owner@globex.test owner, member@globex.test
 *    editor, viewer@globex.test viewer (the development sign-in offers them), written as `orgs-and-members` writes Acme.
 * 2. The fake GitHub's installation 1002 (`globex-dev`, with `globex-dev/secret-repo`) attached to Globex Dev, as
 *    `github-installation` attaches 1001 to Acme, so Globex has a repository to make a workspace from.
 * 3. `CANARY.txt` in `globex-dev/secret-repo`: a random value, committed once on top of the fixture's commit (so
 *    `github-fixtures` keeps the repository), and kept in `infra/.data/isolation/canary.json` (mode 0600). The runner
 *    suites (OPS-12 M2) search Acme's runner for it.
 *
 * Workspaces, spec projects, objects and tokens are made by the suites themselves through the public API, as they
 * will be in staging (OPS-12 step 2). Running it again adds nothing. With `--github=app` only step 1 runs.
 */
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadFixtures } from '../fake-github/fixtures.ts'
import { bareRepoPath, FIXTURE_AUTHOR, git, gitEnv, revParse } from '../fake-github/repos.ts'
import { readInstallation, seedGitHubInstallation } from './github-installation.ts'
import { readUsers, seedOrgsAndMembers, seedPeople, type SeedRole } from './orgs-and-members.ts'
import type { DevSeed, SeedContext } from './types.ts'

export const GLOBEX_DEV = { slug: 'globex-dev', name: 'Globex Dev' } as const

/** The role of each seeded person in Globex Dev (OPS-12 step 1). */
export const GLOBEX_ROLES: Readonly<Record<string, SeedRole>> = {
  'owner@globex.test': 'owner',
  'member@globex.test': 'editor',
  'viewer@globex.test': 'viewer',
}

export const GLOBEX_INSTALLATION_ID = 1002
export const SECRET_REPO = 'globex-dev/secret-repo'
export const CANARY_FILE = 'CANARY.txt'

export interface Canary {
  repository: string
  value: string
  commit: string
}

/** Where the canary's value is kept for the suites: `infra/.data/isolation/canary.json`. */
export const canaryPath = (dataDir: string) => join(dataDir, 'isolation', 'canary.json')

/**
 * `CANARY.txt` on `branch` of the bare repository: kept when it is there, else a new random value committed on top of
 * the branch with the fixture author. Answers the value and the commit that holds it.
 */
export function ensureCanary(gitDir: string, branch = 'main', newValue: () => string = () => `canary-${randomBytes(24).toString('hex')}`): Canary & { state: 'added' | 'kept' } {
  const head = revParse(gitDir, `refs/heads/${branch}`)
  if (!head) throw new Error(`isolation-fixtures: ${gitDir} has no ${branch} branch (the github-fixtures seed builds it)`)
  const shown = git(['--git-dir', gitDir, 'show', `${head}:${CANARY_FILE}`])
  if (shown.code === 0 && shown.stdout.trim()) return { repository: SECRET_REPO, value: shown.stdout.trim(), commit: head, state: 'kept' }
  const value = newValue()
  const index = mkdtempSync(join(tmpdir(), 'canary-index-'))
  try {
    const env = gitEnv({
      GIT_INDEX_FILE: join(index, 'index'),
      GIT_AUTHOR_NAME: FIXTURE_AUTHOR.name,
      GIT_AUTHOR_EMAIL: FIXTURE_AUTHOR.email,
      GIT_COMMITTER_NAME: FIXTURE_AUTHOR.name,
      GIT_COMMITTER_EMAIL: FIXTURE_AUTHOR.email,
    })
    const run = (args: string[], input?: string) => {
      const r = git(['--git-dir', gitDir, ...args], { env, input })
      if (r.code !== 0) throw new Error(`isolation-fixtures: git ${args[0]} failed: ${r.stderr.trim().slice(0, 300)}`)
      return r.stdout.trim()
    }
    const blob = run(['hash-object', '-w', '--stdin'], `${value}\n`)
    run(['read-tree', head])
    run(['update-index', '--add', '--cacheinfo', `100644,${blob},${CANARY_FILE}`])
    const tree = run(['write-tree'])
    const commit = run(['commit-tree', tree, '-p', head, '-m', 'Add CANARY.txt (OPS-12 isolation-fixtures seed)'])
    run(['update-ref', `refs/heads/${branch}`, commit, head])
    return { repository: SECRET_REPO, value, commit, state: 'added' }
  } finally {
    rmSync(index, { recursive: true, force: true })
  }
}

/** The canary the seed kept, or null before it ran. */
export function readCanary(dataDir: string): Canary | null {
  const file = canaryPath(dataDir)
  if (!existsSync(file)) return null
  try {
    const c = JSON.parse(readFileSync(file, 'utf8')) as Canary
    return typeof c.value === 'string' && c.value ? c : null
  } catch {
    return null
  }
}

function writeCanary(dataDir: string, canary: Canary): void {
  const file = canaryPath(dataDir)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, `${JSON.stringify(canary, null, 2)}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
}

async function tableExists(sql: SQL, name: string): Promise<boolean> {
  const [row] = await sql`select to_regclass(${`public.${name}`}) is not null as ok`
  return row?.ok === true
}

export const isolationFixtures: DevSeed = {
  name: 'isolation-fixtures',
  version: 1,
  dependsOn: ['orgs-and-members', 'github-fixtures', 'github-installation'],
  services: ['fake-github'],
  async ready(ctx: SeedContext) {
    if (!ctx.databaseUrl) return { skip: 'DATABASE_URL is not set' }
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      if (!(await tableExists(sql, 'memberships'))) return { skip: 'memberships table missing (run bun run db:migrate)' }
      if (ctx.github === 'fake' && !(await tableExists(sql, 'git_installations'))) return { skip: 'git_installations table missing (run bun run db:migrate)' }
      return true
    } finally {
      await sql.close()
    }
  },
  async run(ctx: SeedContext) {
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      const people = seedPeople(readUsers(ctx.repoRoot), GLOBEX_ROLES)
      const added = await seedOrgsAndMembers(sql, people, ctx.log, GLOBEX_DEV)
      ctx.log(`${GLOBEX_DEV.name} (${GLOBEX_DEV.slug}): ${people.map((p) => `${p.email} ${p.role}`).join(', ')}; added ${added.users} people, ${added.organizations} organisation, ${added.memberships} memberships`)
      if (ctx.github !== 'fake') {
        ctx.log('--github=app: no Globex installation or canary (your own test App is used)')
        return
      }
      const fixtures = loadFixtures()
      const repo = fixtures.repositories.find((r) => r.fullName === SECRET_REPO)
      if (!repo) throw new Error(`isolation-fixtures: ${SECRET_REPO} is not in infra/dev/fake-github/fixtures.json`)
      const canary = ensureCanary(bareRepoPath(join(ctx.dataDir, 'git'), SECRET_REPO), repo.defaultBranch)
      writeCanary(ctx.dataDir, { repository: canary.repository, value: canary.value, commit: canary.commit })
      ctx.log(`${SECRET_REPO}: ${CANARY_FILE} ${canary.state} at ${canary.commit.slice(0, 7)} (its value is in infra/.data/isolation/canary.json)`)

      const port = ctx.env.NEXGILE_DEV_GITHUB_PORT || '4110'
      const apiUrl = (ctx.env.GITHUB_API_URL || `http://127.0.0.1:${port}`).replace(/\/$/, '')
      const keyFile = ctx.env.GITHUB_APP_PRIVATE_KEY_FILE || join(ctx.dataDir, 'fake-github', 'app-key.pem')
      if (!existsSync(keyFile)) throw new Error(`no App key at ${keyFile}: the fake GitHub writes it on start`)
      const inst = await readInstallation({ apiUrl, privateKeyPem: readFileSync(keyFile, 'utf8'), clientId: fixtures.app.clientId, installationId: GLOBEX_INSTALLATION_ID })
      const outcome = await seedGitHubInstallation(sql, inst, GLOBEX_DEV.slug)
      ctx.log(`installation ${GLOBEX_INSTALLATION_ID} (${inst.accountLogin}) for ${GLOBEX_DEV.name}: ${JSON.stringify(outcome)}`)
    } finally {
      await sql.close()
    }
  },
}
