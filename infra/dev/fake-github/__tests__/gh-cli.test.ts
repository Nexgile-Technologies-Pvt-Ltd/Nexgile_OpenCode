/**
 * OPS-01 step 5, "`gh` against the fake": the real `ThreadGitHub` (the Threads' `gh` calls) drives
 * the real `gh` against `startFakeGitHub({ port: 0, tlsPort: 0 })`, with the settings RUN-03's `gh`
 * wrapper gives it: `GH_HOST`, the token as `GH_ENTERPRISE_TOKEN`, `SSL_CERT_FILE`, `GH_REPO` from
 * the worktree's `origin` when no `-R` is given, and a `--hostname` equal to `GH_HOST` dropped.
 *
 * It prints the `gh` version and skips with a reason without `gh`, `git` or `openssl`, and on macOS
 * and Windows, where Go's TLS reads the system's certificate store and not `SSL_CERT_FILE` (the
 * macOS check is OPS-01's confirm step; CI and container runners are Linux). The PR watcher's
 * GraphQL (RUN-03 sends it to `<GITHUB_API_URL>/graphql`) is checked against the schema either way.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse, validate } from 'graphql'
import {
  DETAILS_QUERY,
  DISABLE_AUTO_MERGE_MUTATION,
  ENABLE_AUTO_MERGE_MUTATION,
  type GqlReviewSignaturePr,
  PR_BY_NUMBER_QUERY,
  REVIEW_SIGNATURE_QUERY,
  SUMMARY_QUERY,
} from '../../../../packages/server-core/src/services/pr-watch/github-queries.ts'
import { mapReviewSignature } from '../../../../packages/server-core/src/services/pr-watch/map-github.ts'
import { ThreadGitHub, type CommandResult, type CommandRunner } from '../../../../packages/server-core/src/threads/github.ts'
import { fakeGitHubSchema } from '../graphql.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

const REPO = 'acme-dev/hello-world'
const BRANCH = 'thread/fix-greet'
/** The branch of the PR the merge test merges, so #1 stays open for the others in any order (DSK-13). */
const MERGE_BRANCH = 'thread/merge-me'
const STALE_HEAD = 'Head branch was modified. Review and try the merge again.'

function tool(command: string, args: string[]): string | null {
  const r = spawnSync(command, args, { encoding: 'utf8' })
  return r.status === 0 ? (r.stdout || r.stderr).trim().split('\n')[0]! : null
}

const ghVersion = tool('gh', ['--version'])
const skipReason =
  process.platform === 'darwin' ? 'on macOS until OPS-01\'s confirm step shows whether gh honours SSL_CERT_FILE there'
  : process.platform === 'win32' ? 'on Windows, where gh (Go) trusts only the system certificate store, not SSL_CERT_FILE'
  : !ghVersion ? 'gh is not installed (https://cli.github.com)'
  : !tool('git', ['--version']) ? 'git is not installed'
  : !tool('openssl', ['version']) ? 'openssl is not installed, so the fake has no HTTPS listener for gh'
  : null
console.log(skipReason ? `gh-cli.test: skipped ${skipReason}` : `gh-cli.test: ${ghVersion}`)

/** The variables a person's own `gh` sign-in or host could leak in from. */
const GH_ENV = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST', 'GH_REPO', 'GH_CONFIG_DIR']

function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !GH_ENV.includes(k)) env[k] = v
  const noProxy = [env.NO_PROXY ?? env.no_proxy, '127.0.0.1', 'localhost'].filter(Boolean).join(',')
  return { ...env, NO_PROXY: noProxy, no_proxy: noProxy, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0' }
}

function originRepo(cwd: string): string | undefined {
  const r = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' })
  return /\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(r.stdout.trim())?.[1]
}

/** A `CommandRunner` that does what RUN-03's `gh` wrapper does, then runs the command as `runCommand` would. */
function wrapperRunner(fake: { host: string; token: string; caFile: string; configDir: string }, calls: string[][]): CommandRunner {
  return (command, args, { cwd, input, timeoutMs }) => {
    const list = [...args]
    const env = baseEnv()
    if (command === 'gh') {
      const at = list.indexOf('--hostname')
      if (at >= 0 && list[at + 1] === fake.host) list.splice(at, 2)
      if (!list.includes('-R') && !list.includes('--repo')) {
        const repo = originRepo(cwd)
        if (repo) env.GH_REPO = `${fake.host}/${repo}`
      }
      Object.assign(env, { GH_HOST: fake.host, GH_ENTERPRISE_TOKEN: fake.token, SSL_CERT_FILE: fake.caFile, GH_CONFIG_DIR: fake.configDir })
    }
    calls.push([command, ...list])
    return new Promise<CommandResult>((done) => {
      let stdout = ''
      let stderr = ''
      const child = spawn(command, list, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
      const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs)
      child.stdout.on('data', (c: Buffer) => { stdout += c.toString() })
      child.stderr.on('data', (c: Buffer) => { stderr += c.toString() })
      child.on('error', (e: NodeJS.ErrnoException) => { clearTimeout(timer); done({ code: null, stdout, stderr: e.message, missing: e.code === 'ENOENT' }) })
      child.on('close', (code) => { clearTimeout(timer); done({ code, stdout, stderr }) })
      child.stdin.on('error', () => {})
      child.stdin.end(input ?? '')
    })
  }
}

/** Runs a command without blocking: the fake answers on this process's event loop. */
function run(command: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): Promise<CommandResult> {
  return new Promise((done) => {
    let stdout = ''
    let stderr = ''
    const child = spawn(command, args, { cwd: opts.cwd, env: opts.env ?? baseEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', (c: Buffer) => { stdout += c.toString() })
    child.stderr.on('data', (c: Buffer) => { stderr += c.toString() })
    child.on('error', (e: NodeJS.ErrnoException) => done({ code: null, stdout, stderr: e.message, missing: e.code === 'ENOENT' }))
    child.on('close', code => done({ code, stdout, stderr }))
  })
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await run('git', ['-c', 'user.name=Olivia Owner', '-c', 'user.email=owner@acme.test', ...args], { cwd })
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

describe.skipIf(!!skipReason)('gh against the fake GitHub (ThreadGitHub)', () => {
  let fake: FakeGitHub
  let dir: string
  let cwd: string
  let threads: ThreadGitHub
  let host: string
  let token: string
  const calls: string[][] = []
  const address = () => ({ number: 1, repo: REPO, url: `https://${host}/${REPO}/pull/1` })
  /**
   * #1, opened with `gh pr create` by the first test that needs it. In a random order (`bun test --randomize`) any
   * test can run first, so each that reads #1 asks for it here (DSK-13).
   */
  let opened: ReturnType<ThreadGitHub['prCreate']> | undefined
  const openedPr = () => (opened ??= threads.prCreate(cwd, { head: BRANCH, title: 'Fix greet', body: 'First body' }))
  /** The requests the tests without a token made on purpose (the token check leaves them out). */
  const withoutToken = new Set<FakeGitHub['requests'][number]>()
  const madeWithoutToken = async (run: () => Promise<void>) => {
    const from = fake.requests.length
    try {
      await run()
    } finally {
      for (const r of fake.requests.slice(from)) withoutToken.add(r)
    }
  }

  beforeAll(() => {
    return (async () => {
      fake = await startFakeGitHub({ port: 0, tlsPort: 0 })
      if (!fake.ghHost || !fake.caFile) throw new Error(`the fake has no HTTPS listener: ${fake.tlsError}`)
      host = fake.ghHost
      dir = mkdtempSync(join(tmpdir(), 'gh-cli-test-'))
      cwd = join(dir, 'worktree')
      token = fake.state.createInstallationToken(1001).token
      const http = new URL(fake.webUrl)
      await git(dir, 'clone', '--quiet', `http://x-access-token:${token}@${http.host}/${REPO}.git`, cwd)
      await git(cwd, 'checkout', '--quiet', '-b', BRANCH)
      writeFileSync(join(cwd, 'src', 'greet.ts'), `${readFileSync(join(cwd, 'src', 'greet.ts'), 'utf8')}\n// fixed by a thread\n`)
      await git(cwd, 'commit', '--quiet', '-am', 'Fix greet')
      await git(cwd, 'push', '--quiet', 'origin', BRANCH)
      await git(cwd, 'checkout', '--quiet', '-b', MERGE_BRANCH, 'origin/main')
      writeFileSync(join(cwd, 'MERGE-ME.md'), 'A change of its own for the merge test\n')
      await git(cwd, 'add', 'MERGE-ME.md')
      await git(cwd, 'commit', '--quiet', '-m', 'Add MERGE-ME.md')
      await git(cwd, 'push', '--quiet', 'origin', MERGE_BRANCH)
      await git(cwd, 'checkout', '--quiet', BRANCH)
      threads = new ThreadGitHub(wrapperRunner({ host, token, caFile: fake.caFile, configDir: join(dir, 'gh-config') }, calls), () => new Date('2026-11-29T00:00:00Z'))
    })()
  }, 60_000)

  afterAll(async () => {
    await fake?.stop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  test('the branch is on the remote', async () => {
    expect(await threads.branchOnRemote(cwd, BRANCH)).toBe(true)
    expect(await threads.branchOnRemote(cwd, 'no-such-branch')).toBe(false)
  }, 30_000)

  test('prCreate opens #1 and a second call returns #1', async () => {
    const pr = await openedPr()
    expect(pr).toMatchObject({ number: 1, url: `https://${host}/${REPO}/pull/1`, repo: REPO, title: 'Fix greet', state: 'open', checks: 'none', review: 'none', mergeable: 'mergeable' })
    const again = await threads.prCreate(cwd, { head: BRANCH, title: 'Fix greet again', body: 'Second body' })
    expect(again.number).toBe(1)
    expect(fake.state.pullsOf(REPO).filter(p => p.head === BRANCH)).toHaveLength(1)
    const p = fake.state.pull(REPO, 1)!
    expect(p).toMatchObject({ head: BRANCH, base: 'main', body: 'First body', author: fake.state.botLogin })
    // `pr create` went through the GraphQL mutation, not a REST call of another shape.
    expect(fake.requests.some(r => r.operationName === 'PullRequestCreate')).toBe(true)
  }, 60_000)

  // As RUN-03's wrapper runs it for a thread: GH_HOST, the token as GH_ENTERPRISE_TOKEN, the fake's certificate.
  const ghEnv = (ghToken: string) => ({ ...baseEnv(), GH_HOST: host, GH_ENTERPRISE_TOKEN: ghToken, SSL_CERT_FILE: fake.caFile!, GH_CONFIG_DIR: join(dir, 'gh-config') })

  test('gh auth status takes the installation token (the API root answers at /api/v3/)', async () => {
    const r = await run('gh', ['auth', 'status'], { cwd, env: ghEnv(token) })
    const out = r.stdout + r.stderr
    expect({ code: r.code, out }).toMatchObject({ code: 0 })
    expect(out).toContain(`Logged in to ${host}`)
    expect(out).not.toContain('invalid')
    expect(fake.requests.some(x => x.method === 'GET' && x.path === '/api/v3/' && x.status === 200)).toBe(true)
  }, 30_000)

  test('gh api reads one pull request, and an unknown number is 404', async () => {
    await openedPr()
    const one =await run('gh', ['api', `repos/${REPO}/pulls/1`], { cwd, env: ghEnv(token) })
    expect(one.code).toBe(0)
    expect(JSON.parse(one.stdout)).toMatchObject({ number: 1, state: 'open', title: 'Fix greet', head: { ref: BRANCH }, base: { ref: 'main' }, merged: false, mergeable: true, mergeable_state: 'clean', html_url: `https://${host}/${REPO}/pull/1` })
    const missing = await run('gh', ['api', `repos/${REPO}/pulls/99`], { cwd, env: ghEnv(token) })
    expect(missing.code).not.toBe(0)
    expect(missing.stderr).toContain('404')
  }, 30_000)

  test('prForBranch finds the PR and nothing for a branch without one', async () => {
    await openedPr()
    expect((await threads.prForBranch(cwd, BRANCH))?.number).toBe(1)
    expect(await threads.prForBranch(cwd, 'no-pr-here')).toBeUndefined()
  }, 30_000)

  test('prBody and prEditBody read and change the fake\'s body', async () => {
    await openedPr()
    try {
      expect(await threads.prBody(cwd, address())).toBe('First body')
      await threads.prEditBody(cwd, address(), 'Links:\n- acme-dev/specs-demo#1')
      expect(fake.state.pull(REPO, 1)!.body).toBe('Links:\n- acme-dev/specs-demo#1')
      expect(await threads.prBody(cwd, address())).toBe('Links:\n- acme-dev/specs-demo#1')
    } finally {
      // The body #1 was opened with, for the tests after this one
      fake.state.updatePull(fake.state.pull(REPO, 1)!, { body: 'First body' })
    }
  }, 30_000)

  test('prView gives the state, checks, comments, reviews and head', async () => {
    await openedPr()
    const p = fake.state.pull(REPO, 1)!
    const head = fake.state.headSha(p)!
    fake.state.createCheckRun(REPO, { name: 'unit tests', head_sha: head, status: 'completed', conclusion: 'failure' })
    p.comments.push({ id: fake.state.id(), author: 'acme-owner', body: 'Please add a test', createdAt: fake.state.iso() })
    p.reviews.push({ id: fake.state.id(), author: 'acme-owner', state: 'CHANGES_REQUESTED', body: 'Needs a test', submittedAt: fake.state.iso() })
    const view = await threads.prView(cwd, address())
    expect(view).toMatchObject({ number: 1, title: 'Fix greet', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: 'CHANGES_REQUESTED', headRefOid: head, baseRefName: 'main' })
    expect(view.baseRefOid).toBe(fake.state.sha(REPO, 'main')!)
    expect(view.statusCheckRollup).toEqual([expect.objectContaining({ name: 'unit tests', status: 'COMPLETED', conclusion: 'FAILURE' })])
    expect(view.comments?.map(c => c.body)).toEqual(['Please add a test'])
    expect(view.reviews?.map(r => r.state)).toEqual(['CHANGES_REQUESTED'])
    expect(view.autoMergeRequest ?? null).toBeNull()
  }, 30_000)

  test('prInlineComments reads every review comment', async () => {
    await openedPr()
    const p = fake.state.pull(REPO, 1)!
    p.reviewComments.push({ id: fake.state.id(), author: 'acme-owner', body: 'Name this better', path: 'src/greet.ts', line: 3, createdAt: fake.state.iso(), resolved: false })
    const comments = await threads.prInlineComments(cwd, address())
    expect(comments).toHaveLength(1)
    expect(comments[0]).toMatchObject({ body: 'Name this better', path: 'src/greet.ts', line: 3, user: { login: 'acme-owner' } })
  }, 30_000)

  test('viewerLogin is the App\'s bot for an installation token', async () => {
    expect(await threads.viewerLogin(cwd, address())).toBe('nexgile-dev[bot]')
  }, 30_000)

  test('mergeMethod is the one the Merge button offers', async () => {
    expect(await threads.mergeMethod(cwd, address())).toBe('merge')
  }, 30_000)

  test('baseFailingChecks names what fails on the base branch', async () => {
    const main = fake.state.sha(REPO, 'main')!
    fake.state.createCheckRun(REPO, { name: 'lint', head_sha: main, status: 'completed', conclusion: 'failure' })
    fake.state.createCheckRun(REPO, { name: 'build', head_sha: main, status: 'completed', conclusion: 'success' })
    fake.state.statuses.push({ id: fake.state.id(), repo: REPO, sha: main, state: 'error', context: 'ci/legacy', description: null, targetUrl: null, createdAt: fake.state.iso() })
    const failures = await threads.baseFailingChecks(cwd, address(), 'main')
    expect(failures.sha).toBe(main)
    expect([...failures.names].sort()).toEqual(['ci/legacy', 'lint'])
  }, 30_000)

  test('prMerge with a stale head fails, and with the head merges', async () => {
    // A PR of its own: merging #1 left a merged PR to the tests that a random order put after this one (DSK-13)
    await openedPr()
    const own = await threads.prCreate(cwd, { head: MERGE_BRANCH, title: 'Add MERGE-ME.md', body: 'For the merge test' })
    const at = { number: own.number, repo: REPO, url: own.url }
    const p = fake.state.pull(REPO, own.number)!
    const head = fake.state.headSha(p)!
    const stale = fake.state.sha(REPO, 'main')!
    expect(stale).not.toBe(head)
    const error = await threads.prMerge(cwd, at, { method: 'merge', head: stale }).then(() => null, (e: Error) => e)
    expect(error?.message).toContain('Head branch was modified')
    // The one GraphQL error the next test allows
    expect(fake.requests.filter(r => r.operationName === 'PullRequestMerge' && r.graphqlErrors?.join() === STALE_HEAD)).toHaveLength(1)
    expect(fake.state.pull(REPO, own.number)!.merged).toBe(false)
    await threads.prMerge(cwd, at, { method: 'merge', head })
    // The base branch holds what was merged, in a merge commit
    const merged = fake.state.sha(REPO, 'main')!
    expect(merged).not.toBe(stale)
    expect(fake.state.pull(REPO, own.number)).toMatchObject({ merged: true, state: 'closed', mergeCommitSha: merged })
    expect((await threads.prForBranch(cwd, MERGE_BRANCH))?.state).toBe('merged')
  }, 60_000)

  // #2305: a repository with rules of its own
  describe('a branch with a queue, or with rules', () => {
    /** A pull request of its own, from the main branch as it is now. */
    let made = 0
    const own = async () => {
      const branch = `thread/rules-${++made}`
      await git(cwd, 'fetch', '--quiet', 'origin', 'main')
      await git(cwd, 'checkout', '--quiet', '-b', branch, 'origin/main')
      writeFileSync(join(cwd, `rules-${made}.md`), 'A change of its own\n')
      await git(cwd, 'add', '-A')
      await git(cwd, 'commit', '--quiet', '-m', `Rules ${made}`)
      await git(cwd, 'push', '--quiet', 'origin', branch)
      await git(cwd, 'checkout', '--quiet', BRANCH)
      const pr = await threads.prCreate(cwd, { head: branch, title: `Rules ${made}`, body: 'For the rules' })
      const p = fake.state.pull(REPO, pr.number)!
      return { at: { number: pr.number, repo: REPO, url: pr.url }, p, head: fake.state.headSha(p)! }
    }
    const rules = (...sets: Parameters<FakeGitHub['state']['rulesets']['set']>[1]) => {
      fake.state.rulesets.set(REPO, sets)
      // each of these repositories is another one to it: the rules are kept for ten minutes
      threads = new ThreadGitHub(wrapperRunner({ host, token, caFile: fake.caFile!, configDir: join(dir, 'gh-config') }, calls), () => new Date('2026-11-29T00:00:00Z'))
    }
    afterEach(() => rules())

    test('prMerge puts it into the merge queue, and says so; what threw it out is read', async () => {
      const { at, p, head } = await own()
      expect(await threads.prView(cwd, at)).not.toHaveProperty('queue')
      rules({ name: 'main', rules: ['merge_queue'] })
      expect((await threads.prView(cwd, at)).queue).toEqual({ isIn: false })
      const before = fake.state.sha(REPO, 'main')
      expect(await threads.prMerge(cwd, at, { method: 'merge', head })).toBe('queued')
      expect([p.merged, p.queuedAt !== undefined, fake.state.sha(REPO, 'main')]).toEqual([false, true, before])
      expect((await threads.prView(cwd, at)).queue).toEqual({ isIn: true, place: 1 })
      // asked again, nothing more happens
      const asked = fake.requests.length
      expect(await threads.prMerge(cwd, at, { method: 'merge', head })).toBe('queued')
      expect(fake.requests.slice(asked).some(r => r.operationName === 'PullRequestEnqueue')).toBe(false)

      fake.state.dequeue(p, 'failed_checks')
      expect((await threads.prView(cwd, at)).queue).toEqual({ isIn: false, out: { at: p.queueNews!.at(-1)!.at, why: 'checks' } })
      expect(await threads.prMerge(cwd, at, { method: 'merge', head })).toBe('queued')
      // while it is in again, the last time counts no more
      expect((await threads.prView(cwd, at)).queue).toEqual({ isIn: true, place: 1 })
    }, 60_000)

    test('another head than the one that was read is not put into the queue', async () => {
      const { at, p } = await own()
      rules({ name: 'main', rules: ['merge_queue'] })
      const error = await threads.prMerge(cwd, at, { method: 'merge', head: fake.state.sha(REPO, 'main')! }).then(() => null, (e: Error) => e)
      expect(error?.message).toContain('Head branch was modified')
      expect(p.queuedAt).toBeUndefined()
    }, 60_000)

    test('mergeMethod keeps to what the rules of the branch let through', async () => {
      const { at, p, head } = await own()
      expect(await threads.mergeMethod(cwd, at)).toBe('merge')
      rules({ name: 'main', rules: ['pull_request'], parameters: { pull_request: { allowed_merge_methods: ['rebase', 'squash'] } } })
      expect(await threads.mergeMethod(cwd, at)).toBe('squash')
      // a branch rule of before the sets, which only GraphQL tells
      rules({ name: 'main', rules: ['required_linear_history'], isOld: true })
      expect(await threads.mergeMethod(cwd, at)).toBe('squash')
      await threads.prMerge(cwd, at, { method: await threads.mergeMethod(cwd, at), head })
      expect(p.merged).toBe(true)
      rules({ name: 'main', rules: ['pull_request'], parameters: { pull_request: { allowed_merge_methods: ['merge'] } } }, { name: '*', rules: ['required_linear_history'] })
      const error = await threads.mergeMethod(cwd, at).then(() => null, (e: Error) => e)
      expect(error?.message).toContain('The rules of its branch let no way to merge through')
    }, 60_000)

    test('a server from before the merge queues is asked without them, and then always', async () => {
      const { at } = await own()
      const asked: string[] = []
      const before = new ThreadGitHub(async (command, args, options) => {
        const query = args.find(arg => arg.startsWith('query=')) ?? ''
        if (query) asked.push(query)
        if (query.includes('mergeQueueEntry')) return { code: 1, stdout: '{"errors":[{"message":"Field \'isMergeQueueEnabled\' doesn\'t exist on type \'PullRequest\'"}]}', stderr: "gh: Field 'isMergeQueueEnabled' doesn't exist on type 'PullRequest'" }
        return wrapperRunner({ host, token, caFile: fake.caFile!, configDir: join(dir, 'gh-config') }, calls)(command, args, options)
      }, () => new Date('2026-11-29T00:00:00Z'))
      rules({ name: 'main', rules: ['required_linear_history'] })
      expect(await before.mergeMethod(cwd, at)).toBe('squash')
      expect(await before.prView(cwd, at)).not.toHaveProperty('queue')
      expect(asked.map(query => query.includes('mergeQueueEntry'))).toEqual([true, false, false])
    }, 60_000)
  })

  // PRQ-11 (#2325): GitHub gives a repository without a template those of its owner's public repository `.github`
  test("prTemplate: none, the owner's, and the repository's own before it", async () => {
    const change = { title: 'Fix greet', head: BRANCH }
    expect(await threads.prTemplate(cwd, change)).toBeUndefined()

    const shared = fake.state.createRepository({ owner: 'acme-dev', name: '.github', template: null, private: false, grant: true })
    const http = new URL(fake.webUrl)
    const owners = join(dir, 'owners')
    await git(dir, 'clone', '--quiet', `http://x-access-token:${fake.state.createInstallationToken(1001).token}@${http.host}/${shared.fullName}.git`, owners)
    mkdirSync(join(owners, 'PULL_REQUEST_TEMPLATE'))
    writeFileSync(join(owners, 'PULL_REQUEST_TEMPLATE', 'bug_fix.md'), '## What was wrong\n')
    writeFileSync(join(owners, 'PULL_REQUEST_TEMPLATE', 'feature.md'), '## What is new\n')
    await git(owners, 'add', '-A')
    await git(owners, 'commit', '--quiet', '-m', 'Templates')
    await git(owners, 'push', '--quiet', 'origin', `HEAD:${shared.defaultBranch}`)
    expect(await threads.prTemplate(cwd, change)).toEqual({ text: '## What was wrong\n', from: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md of acme-dev/.github', isChosen: true })
    expect(await threads.prTemplate(cwd, { ...change, title: 'Add a farewell' })).toMatchObject({ text: '## What is new\n' })

    await git(cwd, 'checkout', '--quiet', '-b', 'template', 'origin/main')
    writeFileSync(join(cwd, 'pull_request_template.md'), '## Ours\n')
    await git(cwd, 'add', '-A')
    await git(cwd, 'commit', '--quiet', '-m', 'Template')
    await git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    await git(cwd, 'checkout', '--quiet', BRANCH)
    expect(await threads.prTemplate(cwd, change)).toEqual({ text: '## Ours\n', from: 'pull_request_template.md' })
  }, 60_000)

  test('the recorded requests hold no GraphQL error', async () => {
    // GraphQL calls of its own, so that it has some to look at whichever tests ran before it (DSK-13)
    await openedPr()
    await threads.prForBranch(cwd, BRANCH)
    await threads.prBody(cwd, address())
    await threads.prView(cwd, address())
    // Every GraphQL request counts, also the ones `gh` sends without an operation name
    const graphql = fake.requests.filter(r => r.operationName || r.path.endsWith('/graphql'))
    expect(graphql.length).toBeGreaterThan(5)
    // The one expected error: the merge test's stale-head merge, when it ran before this one
    const stale = STALE_HEAD
    expect(fake.requests.filter(r => r.operationName === 'PullRequestMerge' && r.graphqlErrors?.join() === stale).length).toBeLessThanOrEqual(1)
    const failed = fake.requests.filter(r => r.graphqlErrors?.length && r.graphqlErrors.join() !== stale)
    for (const r of failed) console.log(`GraphQL ${r.operationName} failed: ${r.graphqlErrors!.join('; ')}\n${r.graphqlQuery}`)
    expect(failed.map(r => `${r.operationName}: ${r.graphqlErrors!.join('; ')}`)).toEqual([])
    expect(fake.requests.filter(r => r.status >= 500)).toEqual([])
    // Every gh call went to the HTTPS listener's /api/v3 and /api/graphql with the token.
    for (const r of fake.requests.filter(x => x.path.startsWith('/api/') && !withoutToken.has(x))) expect(r.auth).toBe('installation')
  })

  test('a request with no token gets 401, over HTTPS too', async () => {
    const ca = readFileSync(fake.caFile!, 'utf8')
    const https = `https://${host}`
    await madeWithoutToken(async () => {
      for (const base of [fake.apiUrl, https]) {
        const tls = base.startsWith('https') ? { tls: { ca } } : {}
        expect((await fetch(`${base}/api/v3/user`, tls)).status).toBe(401)
        expect((await fetch(`${base}/api/v3/repos/${REPO}`, tls)).status).toBe(401)
        expect((await fetch(`${base}/api/graphql`, { method: 'POST', body: '{"query":"{ viewer { login } }"}', ...tls })).status).toBe(401)
        expect((await fetch(`${base}/graphql`, { method: 'POST', body: '{"query":"{ viewer { login } }"}', ...tls })).status).toBe(401)
        expect((await fetch(`${base}/api/v3/user`, { headers: { authorization: 'token ghs_fake_unknown' }, ...tls })).status).toBe(401)
      }
    })
  })

  test('gh with no token is not let in', async () => {
    await madeWithoutToken(async () => {
      const r = await run('gh', ['api', 'repos/acme-dev/hello-world'], { cwd, env: { ...baseEnv(), GH_HOST: host, SSL_CERT_FILE: fake.caFile!, GH_CONFIG_DIR: join(dir, 'gh-empty'), GH_ENTERPRISE_TOKEN: 'ghs_fake_wrong' } })
      expect(r.code).not.toBe(0)
      expect(r.stderr).toContain('401')
      const status = await run('gh', ['auth', 'status'], { cwd, env: { ...ghEnv('ghs_fake_wrong'), GH_CONFIG_DIR: join(dir, 'gh-empty') } })
      expect(status.code).not.toBe(0)
      expect(status.stdout + status.stderr).toContain('The token in GH_ENTERPRISE_TOKEN is invalid.')
    })
  }, 30_000)

  test('gh pr ready takes a draft out of draft, and --undo puts it back', async () => {
    const { number } = await openedPr()
    const gh = wrapperRunner({ host, token, caFile: fake.caFile!, configDir: join(dir, 'gh-config') }, calls)
    const ready = (...more: string[]) => gh('gh', ['pr', 'ready', String(number), ...more], { cwd, timeoutMs: 20_000 })
    expect(await ready('--undo')).toMatchObject({ code: 0 })
    expect(fake.state.pull(REPO, number)!.draft).toBe(true)
    expect(await ready()).toMatchObject({ code: 0 })
    expect(fake.state.pull(REPO, number)!.draft).toBe(false)
  })

  test('no call carried a token or a --hostname gh refuses', async () => {
    await openedPr()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.join(' ')).not.toContain('ghs_fake_')
      if (call[0] === 'gh') expect(call).not.toContain('--hostname')
    }
  })
})

/** A branch with one commit more than `main`. */
function commitBeside(bare: string, branch: string): string {
  const commit = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@acme.test', 'commit-tree', '-m', branch, '-p', 'main', 'main^{tree}'], { cwd: bare, encoding: 'utf8' }).stdout.trim()
  spawnSync('git', ['update-ref', `refs/heads/${branch}`, commit], { cwd: bare })
  return branch
}

describe('the PR watcher\'s GraphQL against the fake\'s schema', () => {
  const operations = { SUMMARY_QUERY, PR_BY_NUMBER_QUERY, REVIEW_SIGNATURE_QUERY, DETAILS_QUERY, ENABLE_AUTO_MERGE_MUTATION, DISABLE_AUTO_MERGE_MUTATION }
  for (const [name, source] of Object.entries(operations)) {
    test(`${name} validates`, () => {
      expect(validate(fakeGitHubSchema(), parse(source)).map(e => e.message)).toEqual([])
    })
  }

  // The fake builds its fixture repositories with git, which is slow on Windows: 3 s on x64, 4.8 s and then past
  // Bun's 5 s on Windows on Arm (Tests run 48917806080)
  test('each runs on a real pull request with no error', async () => {
    const fake = await startFakeGitHub({ port: 0 })
    try {
      const token = fake.state.createInstallationToken(1001).token
      // A head that differs from the base: one more commit on `watch-me`.
      const bare = fake.state.gitDir(REPO)
      const commit = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@acme.test', 'commit-tree', '-m', 'watched', '-p', 'main', 'main^{tree}'], { cwd: bare, encoding: 'utf8' }).stdout.trim()
      spawnSync('git', ['update-ref', 'refs/heads/watch-me', commit], { cwd: bare })
      const post = (query: string, variables: Record<string, unknown>) =>
        fetch(`${fake.apiUrl}/graphql`, { method: 'POST', headers: { authorization: `bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) }).then(r => r.json() as Promise<{ data?: Record<string, any>; errors?: unknown[] }>)
      const created = await fetch(`${fake.apiUrl}/repos/${REPO}/pulls`, { method: 'POST', headers: { authorization: `token ${token}` }, body: JSON.stringify({ title: 'Watch me', head: 'watch-me', base: 'main' }) }).then(r => r.json() as Promise<{ number: number; node_id: string }>)
      const vars = { owner: 'acme-dev', name: 'hello-world', number: created.number }
      const summary = await post(SUMMARY_QUERY, { owner: 'acme-dev', name: 'hello-world', branch: 'watch-me' })
      expect(summary.errors).toBeUndefined()
      for (const q of [PR_BY_NUMBER_QUERY, REVIEW_SIGNATURE_QUERY, DETAILS_QUERY]) {
        const out = await post(q, vars)
        expect(out.errors).toBeUndefined()
        expect(out.data?.repository?.pullRequest).toBeTruthy()
      }
      const enabled = await post(ENABLE_AUTO_MERGE_MUTATION, { prId: created.node_id, method: 'SQUASH' })
      expect(enabled.errors).toBeUndefined()
      expect(fake.state.pull(REPO, created.number)!.autoMerge).toBe('SQUASH')
      const disabled = await post(DISABLE_AUTO_MERGE_MUTATION, { prId: created.node_id })
      expect(disabled.errors).toBeUndefined()
      expect(fake.state.pull(REPO, created.number)!.autoMerge).toBeNull()
      expect(fake.requests.filter(r => r.graphqlErrors?.length)).toEqual([])
    } finally {
      await fake.stop()
    }
  }, 30_000)

  test('a review and a comment say whether whoever wrote them may push, so somebody who may only read starts nothing', async () => {
    const fake = await startFakeGitHub({ port: 0 })
    try {
      const { state } = fake
      const pull = state.createPull(REPO, { title: 'Look at me', head: 'main', base: commitBeside(state.gitDir(REPO), 'looked-at'), author: 'acme-owner' })
      state.collaboratorRoles.set(REPO, new Map([['acme-viewer', 'read']]))
      const at = state.iso()
      for (const [id, author] of [[1, 'acme-editor'], [2, 'acme-viewer']] as const) {
        pull.reviews.push({ id, author, state: 'CHANGES_REQUESTED', body: 'No', submittedAt: at })
        pull.reviewComments.push({ id: id + 10, author, body: 'Here', path: 'README.md', line: 1, createdAt: at, resolved: false, ...(id === 1 && { reviewId: 1 }) })
      }
      const answer = await fetch(`${fake.apiUrl}/graphql`, { method: 'POST', headers: { authorization: `bearer ${state.createInstallationToken(1001).token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query: REVIEW_SIGNATURE_QUERY, variables: { owner: 'acme-dev', name: 'hello-world', number: pull.number } }) })
      const { data, errors } = (await answer.json()) as { data: { repository: { pullRequest: GqlReviewSignaturePr } }; errors?: unknown }
      expect(errors).toBeUndefined()
      expect(mapReviewSignature(data.repository.pullRequest, null)).toEqual(['r:PRR_fake1', 't:PRRT_fake11:PRRC_fake11'])
    } finally {
      await fake.stop()
    }
  }, 30_000)

  // 35 seconds for 50 of a few hundred beside other tests, and an app waits 10
  test('a list works out the pull requests of its page, and not all of them', async () => {
    const fake = await startFakeGitHub({ port: 0 })
    try {
      const { state } = fake
      const numbers = Array.from({ length: 5 }, (_, nth) => state.createPull(REPO, { title: `The ${nth}.`, head: commitBeside(state.gitDir(REPO), `one-${nth}`), author: 'acme-owner' }).number)
      const real = state.mergeable.bind(state)
      const worked: number[] = []
      state.mergeable = (pull) => { worked.push(pull.number); return real(pull) }
      const query = 'query($after: String) { repository(owner: "acme-dev", name: "hello-world") { pullRequests(states: [OPEN], first: 2, after: $after) { totalCount pageInfo { hasNextPage endCursor } nodes { number mergeable commits(last: 1) { totalCount } } } } }'
      const page = async (after: string | null) => {
        const answer = await fetch(`${fake.apiUrl}/graphql`, { method: 'POST', headers: { authorization: `bearer ${state.createInstallationToken(1001).token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables: { after } }) })
        return ((await answer.json()) as { data: { repository: { pullRequests: { totalCount: number; pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: unknown[] } } } }).data.repository.pullRequests
      }
      const first = await page(null)
      const nodes = numbers.toReversed().map((number) => ({ number, mergeable: 'MERGEABLE', commits: { totalCount: 1 } }))
      expect(first).toMatchObject({ totalCount: 5, pageInfo: { hasNextPage: true }, nodes: nodes.slice(0, 2) })
      expect(worked).toHaveLength(2)
      expect((await page(first.pageInfo.endCursor)).nodes).toEqual(nodes.slice(2, 4))
      expect(worked).toHaveLength(4)
    } finally {
      await fake.stop()
    }
  }, 30_000)
})
