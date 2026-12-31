/**
 * OPS-01 step 8: the `github-fixtures` seed against the fake GitHub started the way every test
 * starts it (`startFakeGitHub({ port: 0 })`, here with the stack's fixtures and its own data
 * folder). The fixture commit is the same on every build; a missing repository is built, a stale
 * one (the fixture folder changed) is built again, one with work on top of the fixture commit is
 * kept; the check goes through the App JWT, the installation token, the REST API and Git over
 * HTTP; a wrong key fails the seed naming the refusal.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadFixtures } from '../../fake-github/fixtures.ts'
import { bareRepoPath, gitEnv, revParse } from '../../fake-github/repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../../fake-github/server.ts'
import { checkThroughFake, fixtureCommit, githubFixtures, installedSomewhere } from '../github-fixtures.ts'
import type { SeedContext } from '../index.ts'

// Every test here starts the fake GitHub or runs git, both slow on Windows (DSK-06): "checks every fixture repository"
// took 4.2 s there once and over 5 s the next time
setDefaultTimeout(30_000)

const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..', '..')
const fixtures = loadFixtures()
let gh: FakeGitHub
let dataDir: string
const temps: string[] = []

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'github-fixtures-seed-'))
  temps.push(dataDir)
  gh = await startFakeGitHub({ port: 0, dataDir })
})
afterAll(async () => {
  await gh.stop()
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

function context(env: Record<string, string> = {}, extra: Partial<SeedContext> = {}): SeedContext & { lines: string[] } {
  const lines: string[] = []
  return {
    databaseUrl: '', apiUrl: '', runnerUrl: '', runnerToken: '',
    dataDir, repoRoot: REPO_ROOT, llm: 'fake', github: 'fake',
    env: { GITHUB_API_URL: gh.apiUrl, GITHUB_WEB_URL: gh.webUrl, GITHUB_APP_PRIVATE_KEY_FILE: join(dataDir, 'fake-github', 'app-key.pem'), ...env },
    log: (msg: string) => lines.push(msg),
    lines,
    ...extra,
  }
}

/** Git without blocking the event loop: the fake answers in this process. */
function git(args: string[], cwd?: string): Promise<{ code: number; out: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', args, { cwd, env: gitEnv({ GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.test' }), stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d: Buffer) => { out += d.toString() })
    child.stderr.on('data', (d: Buffer) => { out += d.toString() })
    child.on('close', code => resolvePromise({ code: code ?? 1, out }))
  })
}

async function installationToken(): Promise<string> {
  const { signAppJwt } = await import('../../fake-github/keys.ts')
  const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${signAppJwt(gh.privateKeyPem, { iss: gh.appId })}` } })
  return ((await res.json()) as { token: string }).token
}

const hello = fixtures.repositories.find(r => r.fullName === 'acme-dev/hello-world')!
const helloGit = () => bareRepoPath(join(dataDir, 'git'), hello.fullName)

describe('github-fixtures seed', () => {
  it('builds each fixture repository as the same commit on every machine', () => {
    const a = fixtureCommit(hello, REPO_ROOT)
    const b = fixtureCommit(hello, REPO_ROOT)
    expect(a).toMatch(/^[0-9a-f]{40}$/)
    expect(b).toBe(a)
    expect(fixtureCommit(fixtures.repositories.find(r => r.fullName === 'acme-dev/specs-demo')!, REPO_ROOT)).not.toBe(a)
  })

  it('is skipped with --github=app', async () => {
    expect(await githubFixtures.ready(context({}, { github: 'app' }))).toEqual({ skip: '--github=app: your own test App and its repositories are used' })
    expect(await githubFixtures.ready(context())).toBe(true)
    expect(githubFixtures.services).toEqual(['fake-github'])
  })

  it('checks every fixture repository through the fake: API and Git show the fixture commit', async () => {
    const ctx = context()
    await githubFixtures.run(ctx)
    const installed = fixtures.repositories.filter(r => installedSomewhere(fixtures, r.fullName))
    for (const repo of installed) {
      const sha = fixtureCommit(repo, REPO_ROOT)
      expect(ctx.lines).toContain(`${repo.fullName}: ${repo.defaultBranch} at ${sha.slice(0, 7)}, clone ${gh.webUrl}/${repo.fullName}.git (x-access-token:<installation token>)`)
    }
    // A repository in no installation is named, not checked: no installation token reaches it. They are in none on
    // purpose: BRN-3.3's billing-demo, BRN-1.3's shop-demo, CIX-2's dotnet-demo, CIX-3's jsp-demo, DBR-4's payroll-demo,
    // CIX-7's platforms-demo, CIX-8's rules-demo, CIX-10's figures-demo, DBR-9's exports-demo, LNG-4's laden-demo and shop-ja-demo, SCP-13's prototype-demo, CIX-6's bank-demo, OLD-2's policy-demo and MCH-5's containers-demo are copied
    // only by the install of the test that uses them
    expect(fixtures.repositories.filter(r => !installed.includes(r)).map(r => r.fullName)).toEqual(['acme-dev/billing-demo', 'acme-dev/shop-demo', 'acme-dev/dotnet-demo', 'acme-dev/jsp-demo', 'acme-dev/payroll-demo', 'acme-dev/platforms-demo', 'acme-dev/rules-demo', 'acme-dev/figures-demo', 'acme-dev/exports-demo', 'acme-dev/laden-demo', 'acme-dev/shop-ja-demo', 'acme-dev/prototype-demo', 'acme-dev/bank-demo', 'acme-dev/policy-demo', 'acme-dev/containers-demo'])
    expect(ctx.lines).toContain("acme-dev/billing-demo: in no installation, so not checked (a test's own install copies it)")
    expect(ctx.lines).toContain("acme-dev/shop-demo: in no installation, so not checked (a test's own install copies it)")
    // The fake built them on start, so the seed kept them; the log never holds a token.
    expect(ctx.lines.some(l => /built/.test(l))).toBe(false)
    expect(ctx.lines.join('\n')).not.toMatch(/ghs_/)
    const paths = gh.requests.map(r => `${r.method} ${r.path.split('?')[0]}`)
    expect(paths).toContain('POST /app/installations/1001/access_tokens')
    expect(paths).toContain('GET /installation/repositories')
    expect(paths).toContain('GET /repos/acme-dev/hello-world/branches/main')
  })

  it('still refuses a repository an installation lists that the fake does not give it', async () => {
    // An installation that names billing-demo, which the running fake's installation 1001 does not list
    const listed = { ...fixtures, installations: fixtures.installations.map(i => (i.id === 1001 ? { ...i, repositories: [...i.repositories, 'acme-dev/billing-demo'] } : i)) }
    const expected = new Map(fixtures.repositories.map(r => [r.fullName, fixtureCommit(r, REPO_ROOT)]))
    await expect(checkThroughFake({ apiUrl: gh.apiUrl, webUrl: gh.webUrl, privateKeyPem: gh.privateKeyPem, fixtures: listed, expected })).rejects.toThrow('installation 1001 does not list acme-dev/billing-demo')
  })

  it('keeps a repository with work on top of the fixture commit', async () => {
    const work = mkdtempSync(join(tmpdir(), 'github-fixtures-work-'))
    temps.push(work)
    const token = await installationToken()
    const url = `${gh.webUrl.replace('://', `://x-access-token:${token}@`)}/${hello.fullName}.git`
    expect((await git(['clone', '-q', url, work])).code).toBe(0)
    writeFileSync(join(work, 'NOTES.md'), 'pushed by a developer\n')
    expect((await git(['add', '-A'], work)).code).toBe(0)
    expect((await git(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'work'], work)).code).toBe(0)
    expect((await git(['push', '-q', 'origin', 'HEAD:main', 'HEAD:refs/heads/feature'], work)).code).toBe(0)
    const head = revParse(helloGit(), 'refs/heads/main')
    const ctx = context()
    await githubFixtures.run(ctx)
    expect(revParse(helloGit(), 'refs/heads/main')).toBe(head)
    expect(revParse(helloGit(), 'refs/heads/feature')).toBe(head)
    expect(ctx.lines).toContain(`${hello.fullName}: main at ${head!.slice(0, 7)}, clone ${gh.webUrl}/${hello.fullName}.git (x-access-token:<installation token>)`)
    // The repository as the fake built it again, at the fixture commit: `bun test --randomize` may run the
    // check of every fixture repository after this test (DSK-13)
    rmSync(helloGit(), { recursive: true, force: true })
    await githubFixtures.run(context())
    expect(revParse(helloGit(), 'refs/heads/main')).toBe(fixtureCommit(hello, REPO_ROOT))
    // A clone, a push and two seed runs: over 5 s with Git on Windows
  }, 30_000)

  it('builds a stale repository again (the fixture folder changed) and a missing one', async () => {
    // Stale: main no longer contains the fixture commit.
    const stale = mkdtempSync(join(tmpdir(), 'github-fixtures-stale-'))
    temps.push(stale)
    expect((await git(['init', '-q', '-b', 'main', stale])).code).toBe(0)
    writeFileSync(join(stale, 'old.txt'), 'an older fixture\n')
    await git(['add', '-A'], stale)
    await git(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'old fixture'], stale)
    rmSync(helloGit(), { recursive: true, force: true })
    expect((await git(['clone', '-q', '--bare', stale, helloGit()])).code).toBe(0)
    // Missing.
    const specs = fixtures.repositories.find(r => r.fullName === 'acme-dev/specs-demo')!
    rmSync(bareRepoPath(join(dataDir, 'git'), specs.fullName), { recursive: true, force: true })

    const ctx = context()
    await githubFixtures.run(ctx)
    expect(ctx.lines).toContain(`${hello.fullName}: rebuilt, its fixture changed (branches pushed to it before are gone)`)
    expect(ctx.lines).toContain(`${specs.fullName}: built`)
    expect(revParse(helloGit(), 'refs/heads/main')).toBe(fixtureCommit(hello, REPO_ROOT))
    expect(revParse(helloGit(), 'refs/heads/feature')).toBeNull()
    expect(revParse(bareRepoPath(join(dataDir, 'git'), specs.fullName), 'refs/heads/main')).toBe(fixtureCommit(specs, REPO_ROOT))
  })

  it('fails naming the refusal when the App key is not the fake\'s, and when the key file is missing', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
    const keyFile = join(dataDir, 'other-key.pem')
    writeFileSync(keyFile, other)
    await expect(githubFixtures.run(context({ GITHUB_APP_PRIVATE_KEY_FILE: keyFile }))).rejects.toThrow(/^POST \/app\/installations\/1001\/access_tokens answered 401/)
    await expect(githubFixtures.run(context({ GITHUB_APP_PRIVATE_KEY_FILE: join(dataDir, 'missing.pem') }))).rejects.toThrow(/no App key at .*missing\.pem/)
  })

  it('fails with a clear message when the fake does not answer', async () => {
    const { createServer } = await import('node:net')
    const port = await new Promise<number>((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)) }) })
    await expect(githubFixtures.run(context({ GITHUB_API_URL: `http://127.0.0.1:${port}` }))).rejects.toThrow(`the fake GitHub does not answer on http://127.0.0.1:${port}`)
  })
})
