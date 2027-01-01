/**
 * Seed `github-fixtures` (OPS-01 step 8): the fake GitHub's fixture repositories
 * (`infra/dev/fake-github/fixtures.json`: `acme-dev/hello-world` and `acme-dev/specs-demo` on
 * installation 1001) as bare repositories under `infra/.data/git`, checked through the running
 * fake the way PLT-05 and RUN-03 reach them.
 *
 * 1. Each fixture repository is built from its `source` folder as one commit with a fixed author
 *    and date, so its commit id is the same on every machine. A repository that is missing is
 *    built; one whose default branch no longer contains the fixture's commit (the fixture folder
 *    changed since it was built) is built again, and branches pushed to it are gone. One that
 *    contains it is kept with what was pushed and merged since.
 * 2. Through the fake (`GITHUB_API_URL`): an App JWT signed with `GITHUB_APP_PRIVATE_KEY_FILE`,
 *    an installation token for each installation, `GET /installation/repositories` lists every
 *    fixture repository, `GET /repos/:owner/:repo/branches/:branch` gives its default branch, and
 *    `git ls-remote` over HTTP with `x-access-token:<token>` shows the same commit.
 * With `--github=app` it does nothing: your own test App's repositories are used.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadFixtures, type FakeGitHubFixtures, type FixtureRepository } from '../fake-github/fixtures.ts'
import { signAppJwt } from '../fake-github/keys.ts'
import { bareRepoPath, buildFixtureRepo, gitEnv, isAncestor, revParse } from '../fake-github/repos.ts'
import type { DevSeed, SeedContext } from './index.ts'

/** The commit a fixture repository's default branch starts at (built in a temporary folder). */
export function fixtureCommit(repo: FixtureRepository, repoRoot: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'github-fixtures-'))
  try {
    const dest = join(dir, 'repo.git')
    buildFixtureRepo(repo, dest, repoRoot)
    const sha = revParse(dest, `refs/heads/${repo.defaultBranch}`)
    if (!sha) throw new Error(`fixture repository ${repo.fullName} has no ${repo.defaultBranch} branch after building it`)
    return sha
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export type FixtureRepoState = 'built' | 'rebuilt' | 'kept'

/** Builds the missing fixture repositories and rebuilds the stale ones; returns what it did per repository and the fixture commits. */
export function ensureSeededRepos(gitRoot: string, fixtures: FakeGitHubFixtures, repoRoot: string): Array<{ fullName: string; state: FixtureRepoState; commit: string }> {
  return fixtures.repositories.map((repo) => {
    const commit = fixtureCommit(repo, repoRoot)
    const dest = bareRepoPath(gitRoot, repo.fullName)
    if (!existsSync(dest)) {
      buildFixtureRepo(repo, dest, repoRoot)
      return { fullName: repo.fullName, state: 'built' as const, commit }
    }
    const head = revParse(dest, `refs/heads/${repo.defaultBranch}`)
    if (head && isAncestor(dest, commit, head)) return { fullName: repo.fullName, state: 'kept' as const, commit }
    rmSync(dest, { recursive: true, force: true })
    buildFixtureRepo(repo, dest, repoRoot)
    return { fullName: repo.fullName, state: 'rebuilt' as const, commit }
  })
}

/** `git ls-remote` without blocking the event loop (the fake may run in this process, as in the tests). */
function lsRemote(url: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', ['ls-remote', url], { env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8') })
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8') })
    child.on('error', error => resolvePromise({ code: 127, stdout, stderr: error.message }))
    child.on('close', code => resolvePromise({ code: code ?? 1, stdout, stderr }))
  })
}

/** Removes the token from a message (git prints the remote URL on some errors). */
const redact = (text: string, token: string) => text.split(token).join('<token>')

export interface FixtureCheck { fullName: string; branch: string; commit: string; cloneUrl: string }

/** Whether a fixture installation lists the repository. */
export const installedSomewhere = (fixtures: FakeGitHubFixtures, fullName: string) =>
  fixtures.installations.some(i => i.repositories.some(n => n.toLowerCase() === fullName.toLowerCase()))

/** Checks every fixture repository through the running fake; throws naming what is wrong. */
export async function checkThroughFake(opts: { apiUrl: string; webUrl: string; privateKeyPem: string; fixtures: FakeGitHubFixtures; expected: Map<string, string> }): Promise<FixtureCheck[]> {
  const { apiUrl, webUrl, fixtures } = opts
  const headers = (auth: string) => ({ authorization: auth, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' })
  const call = async (path: string, auth: string, init: RequestInit = {}) => {
    const res = await fetch(`${apiUrl}${path}`, { ...init, headers: headers(auth), signal: AbortSignal.timeout(15_000) }).catch((error: unknown) => {
      throw new Error(`the fake GitHub does not answer on ${apiUrl} (${error instanceof Error ? error.message : String(error)})`)
    })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} answered ${res.status}: ${String(body.message ?? '')}`)
    return body
  }
  const jwt = signAppJwt(opts.privateKeyPem, { iss: fixtures.app.clientId })
  const checks: FixtureCheck[] = []
  for (const installation of fixtures.installations) {
    const { token } = (await call(`/app/installations/${installation.id}/access_tokens`, `Bearer ${jwt}`, { method: 'POST', body: '{}' })) as { token?: string }
    if (typeof token !== 'string' || !token.startsWith('ghs_')) throw new Error(`installation ${installation.id} got no installation token`)
    const listed = (await call('/installation/repositories?per_page=100', `token ${token}`)) as { repositories?: Array<{ full_name: string }> }
    const names = new Set((listed.repositories ?? []).map(r => r.full_name.toLowerCase()))
    for (const fullName of installation.repositories) {
      if (!names.has(fullName.toLowerCase())) throw new Error(`installation ${installation.id} does not list ${fullName}`)
      const repo = fixtures.repositories.find(r => r.fullName === fullName)
      const expected = opts.expected.get(fullName)
      if (!repo || !expected) continue
      const branch = (await call(`/repos/${fullName}/branches/${encodeURIComponent(repo.defaultBranch)}`, `token ${token}`)) as { commit?: { sha?: string } }
      const sha = branch.commit?.sha
      if (!sha) throw new Error(`${fullName} has no ${repo.defaultBranch} branch on the fake`)
      const web = new URL(webUrl)
      const cloneUrl = `${web.origin}/${fullName}.git`
      const authed = new URL(cloneUrl)
      authed.username = 'x-access-token'
      authed.password = token
      const remote = await lsRemote(authed.toString())
      if (remote.code !== 0) throw new Error(`git ls-remote ${cloneUrl} failed: ${redact(remote.stderr || remote.stdout, token).trim()}`)
      const gitSha = remote.stdout.split('\n').map(l => l.split('\t')).find(([, ref]) => ref === `refs/heads/${repo.defaultBranch}`)?.[0]
      if (gitSha !== sha) throw new Error(`${fullName}: Git shows ${repo.defaultBranch} at ${gitSha ?? 'nothing'}, the API at ${sha}`)
      checks.push({ fullName, branch: repo.defaultBranch, commit: sha, cloneUrl })
    }
  }
  // A repository in no installation (BRN-3.3's billing-demo, BRN-1.3's shop-demo, CIX-2's dotnet-demo, CIX-3's jsp-demo, DBR-4's payroll-demo, CIX-7's platforms-demo, CIX-8's rules-demo, CIX-10's figures-demo, DBR-9's exports-demo, LNG-4's laden-demo and shop-ja-demo, SCP-13's prototype-demo, CIX-6's bank-demo, OLD-2's policy-demo, MCH-5's containers-demo) is reached only by a test's own install of it
  const unchecked = fixtures.repositories.filter(r => installedSomewhere(fixtures, r.fullName) && !checks.some(c => c.fullName === r.fullName))
  if (unchecked.length) throw new Error(`no installation reaches ${unchecked.map(r => r.fullName).join(', ')}`)
  return checks
}

export const githubFixtures: DevSeed = {
  name: 'github-fixtures',
  // 2: globex-dev/secret-repo (OPS-12)
  version: 2,
  services: ['fake-github'],
  async ready(ctx) {
    if (ctx.github === 'app') return { skip: '--github=app: your own test App and its repositories are used' }
    return true
  },
  async run(ctx: SeedContext) {
    const fixtures = loadFixtures()
    const gitRoot = join(ctx.dataDir, 'git')
    const repos = ensureSeededRepos(gitRoot, fixtures, ctx.repoRoot)
    for (const r of repos) {
      if (r.state === 'rebuilt') ctx.log(`${r.fullName}: rebuilt, its fixture changed (branches pushed to it before are gone)`)
      else if (r.state === 'built') ctx.log(`${r.fullName}: built`)
    }
    const port = ctx.env.NEXGILE_DEV_GITHUB_PORT || '4110'
    const apiUrl = (ctx.env.GITHUB_API_URL || `http://127.0.0.1:${port}`).replace(/\/$/, '')
    const webUrl = (ctx.env.GITHUB_WEB_URL || apiUrl).replace(/\/$/, '')
    const keyFile = ctx.env.GITHUB_APP_PRIVATE_KEY_FILE || join(ctx.dataDir, 'fake-github', 'app-key.pem')
    if (!existsSync(keyFile)) throw new Error(`no App key at ${keyFile}: the fake GitHub writes it on start`)
    const checks = await checkThroughFake({
      apiUrl,
      webUrl,
      privateKeyPem: readFileSync(keyFile, 'utf8'),
      fixtures,
      expected: new Map(repos.map(r => [r.fullName, r.commit])),
    })
    for (const c of checks) ctx.log(`${c.fullName}: ${c.branch} at ${c.commit.slice(0, 7)}, clone ${c.cloneUrl} (x-access-token:<installation token>)`)
    for (const r of fixtures.repositories.filter(r => !installedSomewhere(fixtures, r.fullName))) ctx.log(`${r.fullName}: in no installation, so not checked (a test's own install copies it)`)
  },
}
