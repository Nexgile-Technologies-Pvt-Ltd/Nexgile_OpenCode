/**
 * RUN-03 on a running runner: the real runner in `platform` mode against the fake platform, whose `git-credentials`
 * mints real installation tokens from OPS-01's fake GitHub (HTTP for Git, its HTTPS listener for `gh`).
 *
 * Covers the acceptance criteria that need a runner: the connected repository is cloned at start into
 * `NEXGILE_WORKSPACE_ROOT/<owner>/<repo>`, `cloud-workspace:get-status` reports it `ready` and a project works in it;
 * an agent's Bash command in that project branches, commits, pushes and opens a pull request with `gh`; no file and
 * no log line holds a token, and the agent's environment has none; a repository that is not connected is refused
 * by Git and by `git:createWorktree`; `ext::` and `file://` are refused; the engine's `ThreadGitHub` reads and
 * merges (refusing a stale head) through the wrapper; a viewer cannot sync and two syncs make one request; a
 * repository connected later is cloned after the heartbeat says so; a second start fetches and creates nothing and
 * removes a clone a killed runner left; with the platform down Git says why while the runner stays ready, and works
 * again once it is back; `NEXGILE_DEV_GH_HOST` outside development and test stops the start.
 *
 * The checkout is not trusted here (RUN-05's trust-threads.test.ts trusts one), so a command in it asks first and
 * the test approves it as the person would.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, relative, resolve } from 'node:path'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from '../../electron/e2e/support/fake-llm-server.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { bareRepoPath } from '../../../infra/dev/fake-github/repos.ts'
import { ThreadGitHub, type CommandResult, type CommandRunner } from '../../../packages/server-core/src/threads/github.ts'
import { NOT_CONNECTED_MESSAGE } from '../src/github/credential-socket.ts'
import { UNAVAILABLE_MESSAGE } from '../src/github/token-broker.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot, NOBODY, unprivilegedBun } from '../src/__tests__/helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerMustExit, spawnRunner, type RunnerProcess, runnerEvents } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'

const REPO = 'acme-dev/hello-world'
/** In installation 1001 (so the App could give a token for it) but not connected to the workspace at first. */
const LATER = 'acme-dev/specs-demo'
const BRANCH = 'test/run-03'
const FAKE_MODEL = 'fake-model'
const HELPERS = resolve(import.meta.dir, '../../../infra/runner/bin')
/** The start of `WORKING_FOLDER_REFUSED` (src/overrides.ts, not imported: it loads the engine's config modules). */
const WORKING_FOLDER_REFUSED = 'Access denied: in the cloud, a working folder must be inside'

function tool(command: string, args: string[]): boolean {
  return spawnSync(command, args, { encoding: 'utf8' }).status === 0
}
const skipReason = !(!isRoot() || canDropRoot()) ? 'root cannot drop to uid 65534 here (no setpriv)'
  : process.platform !== 'linux' ? 'Linux only (the runner image)'
  : !tool('gh', ['--version']) ? 'gh is not installed'
  : !tool('openssl', ['version']) ? 'openssl is not installed, so the fake GitHub has no HTTPS listener for gh'
  : null
if (skipReason) console.log(`github-fake.integration.test: skipped, ${skipReason}`)

/** Lines of one log event, parsed. */
/** The values of every `event` line of the runner's JSON output (RUN-12). */
function events(output: string, event: string): Array<Record<string, unknown>> {
  return runnerEvents(output, event)
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const st = statSync(path, { throwIfNoEntry: false })
    if (!st) continue
    if (st.isDirectory()) walk(path, out)
    else if (st.isFile()) out.push(path)
  }
  return out
}

/** Files under `dir` whose bytes contain any of `needles` (`grep -rl`). */
function filesHolding(dir: string, needles: string[]): string[] {
  const buffers = needles.map(n => Buffer.from(n))
  return walk(dir).filter(f => {
    const bytes = readFileSync(f)
    return buffers.some(b => bytes.includes(b))
  }).map(f => relative(dir, f))
}

/** The text between `<tag>:` and the end of its line in the agent's tool results. */
function printed(llm: FakeLlmServer, tag: string): string[] {
  const out: string[] = []
  const pattern = new RegExp(`^${tag}:(.*)$`, 'gm')
  for (const r of llm.requests) for (const text of toolResultTexts(r.body)) for (const m of text.matchAll(pattern)) out.push(m[1]!.trim())
  return [...new Set(out)]
}

describe.skipIf(!!skipReason)('RUN-03 on a running runner against the fake GitHub', () => {
  let gh: FakeGitHub
  let platform: FakePlatform
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let wsId: string
  let owner: RpcConn
  const dirs = runnerDirs()
  const runnerTmp = join(dirs.root, 'tmp')
  const socket = join(dirs.root, 'git.sock')
  const caFile = join(dirs.root, 'fake-github-ca.pem')
  const checkout = (fullName: string) => join(dirs.workspace, ...fullName.split('/'))
  const bunDir = dirname(unprivilegedBun())

  /** The bootstrap token for the next start, outside the volume (the runner deletes the file). */
  const credentialFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'run03-cred-'))
    const file = join(dir, 'runner-credential')
    platform.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  const start = async (env: Record<string, string> = {}) => {
    const next = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        // The helpers run `#!/usr/bin/env bun`: a Bun the runner's user can execute comes first
        PATH: `${bunDir}${delimiter}${process.env.PATH ?? ''}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile(),
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: gh.webUrl,
        NEXGILE_DEV_GH_HOST: gh.ghHost!,
        NEXGILE_DEV_GH_CA_FILE: caFile,
        NEXGILE_GIT_CREDENTIAL_SOCKET: socket,
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm?.baseUrl),
        ...env,
      },
    })
    await next.waitReady(60_000)
    return next
  }

  const connect = async (role: 'owner' | 'editor' | 'viewer') => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
    return conn
  }

  /** What an agent's command gets from the runner: its user, HOME, PATH (helpers first) and socket; no token. */
  const agentEnv = (): Record<string, string> => ({
    PATH: `${HELPERS}${delimiter}${bunDir}${delimiter}${process.env.PATH ?? ''}`,
    HOME: dirs.home,
    NEXGILE_ENV: 'test',
    NEXGILE_GIT_CREDENTIAL_SOCKET: socket,
    NEXGILE_DEV_GH_HOST: gh.ghHost!,
    NEXGILE_DEV_GH_CA_FILE: caFile,
    GIT_TERMINAL_PROMPT: '0',
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    NO_COLOR: '1',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    no_proxy: 'localhost,127.0.0.1,::1',
    TMPDIR: runnerTmp,
  })

  /** Runs a command as the runner's user (uid 65534 when the tests run as root), without blocking the fakes. */
  const asAgent = (command: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}): Promise<CommandResult> => {
    const argv = isRoot() ? ['setpriv', `--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', command, ...args] : [command, ...args]
    return new Promise(done => {
      let stdout = ''
      let stderr = ''
      const child = spawn(argv[0]!, argv.slice(1), { cwd: opts.cwd ?? runnerTmp, env: agentEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
      const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 60_000)
      child.stdout.on('data', (c: Buffer) => { stdout += c.toString() })
      child.stderr.on('data', (c: Buffer) => { stderr += c.toString() })
      child.on('error', (e: NodeJS.ErrnoException) => { clearTimeout(timer); done({ code: null, stdout, stderr: e.message, missing: e.code === 'ENOENT' }) })
      child.on('close', code => { clearTimeout(timer); done({ code, stdout, stderr }) })
      child.stdin.on('error', () => {})
      child.stdin.end(opts.input ?? '')
    })
  }
  const agentRunner: CommandRunner = (command, args, { cwd, input, timeoutMs }) => asAgent(command, [...args], { cwd, input, timeoutMs })

  const status = (conn: RpcConn) => conn.invoke<{ repositories: Array<{ nameWithOwner: string; path: string; state: string; lastFetchedAt: string | null; error?: { code: string; message: string } }>; tokenExpiresAt: string | null }>('cloud-workspace:get-status')
  const workspaceRequests = () => platform.requests.filter(r => r.method === 'GET' && r.path === '/internal/v1/runner/workspace').length
  const allTokens = () => platform.gitTokens().map(t => t.token)

  /** Sends a message, approves each command the session asks about, and waits for the turn's end. */
  const runTurnApproving = async (conn: RpcConn, sessionId: string, text: string, timeoutMs = 120_000) => {
    const from = conn.events.length
    await conn.invoke('sessions:sendMessage', sessionId, text)
    const answered = new Set<string>()
    const end = performance.now() + timeoutMs
    for (;;) {
      const seen = conn.events.slice(from)
        .filter(e => e.channel === 'session:event')
        .map(e => e.args?.[0] as { type?: string; sessionId?: string; request?: { requestId: string } } | undefined)
        .filter(e => e?.sessionId === sessionId)
      for (const e of seen) {
        if (e?.type === 'permission_request' && e.request && !answered.has(e.request.requestId)) {
          answered.add(e.request.requestId)
          await conn.invoke('sessions:respondToPermission', sessionId, e.request.requestId, true, false)
        }
      }
      if (seen.some(e => e?.type === 'complete')) return answered.size
      if (performance.now() > end) throw new Error(`no complete for ${sessionId}: ${seen.map(e => e?.type).join(',')}\n${runner.output().slice(-3000)}`)
      await Bun.sleep(50)
    }
  }

  // Most tests are one story on one runner and one fake GitHub, each on what the ones before it left: the agent's
  // branch and its pull request, a repository connected later, a restart (`storySteps`, DSK-13)
  const storyIt = storySteps()

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0, tlsPort: 0 })
    if (!gh.ghHost || !gh.caFile) throw new Error(`the fake GitHub has no HTTPS listener: ${gh.tlsError}`)
    copyFileSync(gh.caFile, caFile)
    mkdirSync(runnerTmp, { recursive: true })
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: () => {},
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    const agentCommand = [
      `printf 'PWD:%s\\n' "$PWD"`,
      `git checkout -q -b ${BRANCH}`,
      `git commit -q --allow-empty -m 'RUN-03 test'`,
      `git push -q -u origin ${BRANCH} 2>&1; printf 'PUSH:%s\\n' "$?"`,
      `gh pr create --head ${BRANCH} --base main --title 'RUN-03 test' --body 'Opened by the agent' 2>&1; printf 'PR:%s\\n' "$?"`,
      `printf 'TOKENVARS:%s\\n' "$(env | grep -cE '^(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN)=')"`,
      `printf 'GHS:%s\\n' "$(env | grep -c 'ghs_')"`,
      `printf 'GH:%s\\n' "$(command -v gh)"`,
    ].join('; ')
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: toolCallsOnPrompt({ RUN03_PUSH: [{ name: 'bash', arguments: { command: agentCommand } }] }),
    })
    runner = await start()
    wsId = String(events(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    owner = await connect('owner')
  }, 120_000)

  afterAll(async () => {
    await owner?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    await gh?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
  })

  storyIt('clones the connected repository at start; the status says ready and a project works in it', async () => {
    const s = await status(owner)
    expect(s.repositories).toEqual([expect.objectContaining({ nameWithOwner: REPO, path: checkout(REPO), state: 'ready' })])
    expect(Date.parse(s.repositories[0]!.lastFetchedAt!)).toBeGreaterThan(0)
    expect(Date.parse(s.tokenExpiresAt!)).toBeGreaterThan(Date.now())
    expect(existsSync(join(checkout(REPO), '.git'))).toBe(true)
    expect(events(runner.output(), 'github.checkout')).toContainEqual(expect.objectContaining({ repository: REPO, action: 'clone', result: 'ok' }))
    const projects = await owner.invoke<Array<{ config: { name: string; workingDirectory?: string } }>>('projects:get', wsId)
    expect(projects.map(p => ({ name: p.config.name, workingDirectory: p.config.workingDirectory }))).toEqual([{ name: 'hello-world', workingDirectory: checkout(REPO) }])
    // No token in the remote URL or the checkout's config
    const config = readFileSync(join(checkout(REPO), '.git', 'config'), 'utf8')
    expect(config).toContain(`url = ${gh.webUrl}/${REPO}.git`)
    expect(config).not.toMatch(/x-access-token|ghs_/)
    // ~/.gitconfig is the runner's: the helper, the transport rules and the App's bot as the identity
    const home = readFileSync(join(dirs.home, '.gitconfig'), 'utf8')
    expect(home).toContain('git-credential-nexgile')
    expect(home).toContain('name = "nexgile-dev[bot]"')
    expect((statSync(socket).mode & 0o777)).toBe(0o600)
  })

  storyIt("an agent's command in the project branches, commits, pushes and opens a pull request; its environment holds no token", async () => {
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-run03-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
    const projects = await owner.invoke<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', wsId)
    const project = projects.find(p => p.config.workingDirectory === checkout(REPO))!
    const session = await owner.invoke<{ id: string; workingDirectory?: string }>('sessions:create', wsId, { projectId: project.config.id, permissionMode: 'allow-all', llmConnection: 'fake-llm' })
    const approved = await runTurnApproving(owner, session.id, 'RUN03_PUSH please')
    expect(approved).toBeGreaterThan(0) // an untrusted checkout: commands ask first (RUN-05)

    expect(printed(llm, 'PWD')).toEqual([checkout(REPO)])
    expect(printed(llm, 'PUSH')).toEqual(['0'])
    expect(printed(llm, 'PR')).toEqual(['0'])
    expect(printed(llm, 'TOKENVARS')).toEqual(['0'])
    expect(printed(llm, 'GHS')).toEqual(['0'])
    expect(printed(llm, 'GH')).toEqual([join(HELPERS, 'gh')])
    // The branch is on the fake GitHub, committed as the App's bot, and the pull request is the bot's
    const head = gh.state.sha(REPO, BRANCH)
    expect(head).toMatch(/^[0-9a-f]{40}$/)
    const author = spawnSync('git', ['--git-dir', bareRepoPath(gh.gitRoot, REPO), 'log', '-1', '--format=%an <%ae>', BRANCH], { encoding: 'utf8' }).stdout.trim()
    expect(author).toBe('nexgile-dev[bot] <100001001+nexgile-dev[bot]@users.noreply.github.com>')
    const pulls = gh.state.pullsOf(REPO)
    expect(pulls).toHaveLength(1)
    expect(pulls[0]).toMatchObject({ head: BRANCH, base: 'main', title: 'RUN-03 test', author: gh.state.botLogin })
    // The PR watcher (Coding mode's card) reads that pull request through the platform's token candidate
    type WatchState = { kind: string; prs?: Array<{ summary: { number: number; via: string } }> }
    const coding = await owner.invoke<{ id: string }>('sessions:create', wsId, { projectId: project.config.id, codingMode: true, permissionMode: 'ask', llmConnection: 'fake-llm' })
    const graphqlBefore = gh.requests.filter(r => r.path.endsWith('/graphql')).length
    const watchFrom = owner.events.length
    const sub = await owner.invoke<{ subscriptionId: string | null; state: WatchState }>('prWatch:subscribe', coding.id)
    expect(sub.subscriptionId).not.toBeNull()
    let state = sub.state
    for (const end = performance.now() + 30_000; state.kind !== 'ready' && performance.now() < end;) {
      await Bun.sleep(100)
      const pushed = owner.events.slice(watchFrom).filter(e => e.channel === 'prWatch:changed' && e.args?.[0] === coding.id).at(-1)
      if (pushed) state = pushed.args?.[1] as WatchState
    }
    expect(state.prs?.map(p => ({ number: p.summary.number, via: p.summary.via }))).toEqual([{ number: 1, via: 'Nexgile Cloud' }])
    const graphql = gh.requests.filter(r => r.path.endsWith('/graphql')).slice(graphqlBefore)
    expect(graphql.length).toBeGreaterThan(0)
    for (const r of graphql) expect({ path: r.path, auth: r.auth, errors: r.graphqlErrors ?? [] }).toEqual({ path: '/graphql', auth: 'installation', errors: [] })
    await owner.invoke('prWatch:unsubscribe', sub.subscriptionId)
    // The socket answered each request; every token stays out of files and logs
    expect(events(runner.output(), 'git.credential_request').filter(e => e.result === 'ok').length).toBeGreaterThan(0)
    expect(allTokens().length).toBeGreaterThan(0)
    expect(filesHolding(dirs.root, allTokens())).toEqual([])
    for (const token of allTokens()) expect(runner.output()).not.toContain(token)
  }, 180_000)

  storyIt('Git and git:createWorktree refuse a repository that is not connected; the connected one gets a worktree', async () => {
    const target = join(runnerTmp, 'specs-demo')
    const clone = await asAgent('git', ['clone', '--quiet', `${gh.webUrl}/${LATER}.git`, target])
    expect(clone.code).not.toBe(0)
    expect(clone.stderr).toContain(NOT_CONNECTED_MESSAGE)
    expect(existsSync(target)).toBe(false)
    expect(events(runner.output(), 'git.credential_request')).toContainEqual(expect.objectContaining({ op: 'git', repository: LATER, result: 'not_connected', reason: 'repository' }))

    const editor = await connect('editor')
    try {
      const refused = await editor.request('git:createWorktree', wsId, { cloneNameWithOwner: LATER, branch: 'test/not-connected' }, [])
      expect(refused.error?.message).toContain(NOT_CONNECTED_MESSAGE)
      const made = await editor.invoke<{ path: string; branch: string; cloned: boolean }>('git:createWorktree', wsId, { cloneNameWithOwner: REPO, branch: 'test/worktree' }, [])
      expect(made).toMatchObject({ branch: 'test/worktree', cloned: false })
      expect(made.path.startsWith(dirs.workspace)).toBe(true)
      expect(existsSync(join(made.path, '.git'))).toBe(true)
    } finally {
      await editor.close()
    }
  }, 60_000)

  it('a session, project or workspace default outside the checkouts folder is refused; a checkout is taken', async () => {
    const editor = await connect('editor')
    try {
      for (const [channel, args] of [
        ['sessions:create', [wsId, { workingDirectory: dirs.config }]],
        ['sessions:create', [wsId, { workingDirectory: dirs.home }]],
        ['projects:create', [wsId, { name: 'outside', workingDirectory: dirs.config }]],
      ] as const) {
        const refused = await editor.request(channel, ...args)
        expect(refused.error?.message).toContain(WORKING_FOLDER_REFUSED)
      }
      const session = await editor.invoke<{ id: string; workingDirectory?: string }>('sessions:create', wsId, { workingDirectory: checkout(REPO), permissionMode: 'ask' })
      expect(session.workingDirectory).toBe(checkout(REPO))
      const moved = await editor.request('sessions:command', session.id, { type: 'updateWorkingDirectory', dir: dirs.config })
      expect(moved.error?.message).toContain(WORKING_FOLDER_REFUSED)
    } finally {
      await editor.close()
    }
    const refused = await owner.request('workspaceSettings:update', wsId, 'workingDirectory', dirs.config)
    expect(refused.error?.message).toContain(WORKING_FOLDER_REFUSED)
    const logged = events(runner.output(), 'rpc.path_refused').map(e => e.channel)
    for (const channel of ['sessions:create', 'projects:create', 'sessions:command', 'workspaceSettings:update']) expect(logged).toContain(channel)
  }, 60_000)

  storyIt('the transport rules refuse ext:: and file:// (also through a submodule)', async () => {
    const pwned = join(runnerTmp, 'pwned')
    const ext = await asAgent('git', ['clone', `ext::sh -c touch% ${pwned}`, join(runnerTmp, 'ext-clone')])
    expect(ext.code).not.toBe(0)
    expect(ext.stderr).toContain("transport 'ext' not allowed")
    expect(existsSync(pwned)).toBe(false)
    const file = await asAgent('git', ['clone', `file://${bareRepoPath(gh.gitRoot, REPO)}`, join(runnerTmp, 'file-clone')])
    expect(file.code).not.toBe(0)
    expect(file.stderr).toContain("transport 'file' not allowed")
    // A submodule pointing at ext:: in a pushed commit: the update is refused, nothing runs
    const repo = checkout(REPO)
    await asAgent('git', ['checkout', '-q', '-b', 'test/submodule'], { cwd: repo })
    writeFileSync(join(repo, '.gitmodules'), `[submodule "evil"]\n\tpath = evil\n\turl = ext::sh -c touch% ${pwned}\n`)
    giveToChild(join(repo, '.gitmodules'))
    const index = await asAgent('git', ['update-index', '--add', '--cacheinfo', `160000,${gh.state.sha(REPO, 'main')},evil`], { cwd: repo })
    expect(index.code).toBe(0)
    await asAgent('git', ['add', '.gitmodules'], { cwd: repo })
    await asAgent('git', ['commit', '-q', '-m', 'submodule'], { cwd: repo })
    const update = await asAgent('git', ['submodule', 'update', '--init'], { cwd: repo })
    expect(update.code).not.toBe(0)
    expect(update.stderr).toContain("transport 'ext' not allowed")
    expect(existsSync(pwned)).toBe(false)
    await asAgent('git', ['checkout', '-q', BRANCH], { cwd: repo })
  }, 60_000)

  storyIt("the engine's ThreadGitHub reads the pull request and merges it through the wrapper, refusing a stale head", async () => {
    const threads = new ThreadGitHub(agentRunner, () => new Date())
    const pr = (await threads.prForBranch(checkout(REPO), BRANCH))!
    expect(pr).toMatchObject({ number: 1, repo: REPO, state: 'open' })
    const address = { number: pr.number, repo: REPO, url: pr.url }
    const view = await threads.prView(checkout(REPO), address)
    expect(view).toMatchObject({ number: 1, state: 'OPEN', headRefOid: gh.state.sha(REPO, BRANCH) })
    expect(await threads.viewerLogin(checkout(REPO), address)).toBe('nexgile-dev[bot]')
    // A pull request's URL (gh drops its port; the wrapper passes the number and the repository), from any folder
    const byUrl = await asAgent('gh', ['pr', 'view', `https://${gh.ghHost}/${REPO}/pull/1`, '--json', 'number,author', '--jq', '.author.login'], { cwd: runnerTmp })
    expect({ code: byUrl.code, author: byUrl.stdout.trim() }).toEqual({ code: 0, author: `app/${gh.appSlug}` })
    const stale = gh.state.sha(REPO, 'main')!
    const error = await threads.prMerge(checkout(REPO), address, { method: 'merge', head: stale }).then(() => null, (e: Error) => e)
    expect(error?.message).toContain('Head branch was modified')
    expect(gh.state.pull(REPO, 1)!.merged).toBe(false)
    await threads.prMerge(checkout(REPO), address, { method: 'merge', head: view.headRefOid! })
    expect(gh.state.pull(REPO, 1)).toMatchObject({ merged: true, state: 'closed' })
    // A thread's Create PR opens one pull request; a second Create PR answers the same one
    const repo = checkout(REPO)
    for (const args of [['checkout', '-q', '-b', 'test/run-03-thread'], ['commit', '-q', '--allow-empty', '-m', 'From a thread'], ['push', '-q', 'origin', 'test/run-03-thread']]) {
      expect((await asAgent('git', args, { cwd: repo })).code).toBe(0)
    }
    const created = await threads.prCreate(repo, { head: 'test/run-03-thread', base: 'main', title: 'Thread PR', body: 'From a thread' })
    const again = await threads.prCreate(repo, { head: 'test/run-03-thread', base: 'main', title: 'Thread PR', body: 'From a thread' })
    expect(again.number).toBe(created.number)
    expect(gh.state.pullsOf(REPO).filter(p => p.head === 'test/run-03-thread').map(p => ({ number: p.number, author: p.author }))).toEqual([{ number: created.number, author: gh.state.botLogin }])
    expect((await asAgent('git', ['checkout', '-q', BRANCH], { cwd: repo })).code).toBe(0)
    // Every call of gh went to the HTTPS listener with an installation token the platform handed out
    const api = gh.requests.filter(r => r.path.startsWith('/api/'))
    expect(api.length).toBeGreaterThan(3)
    for (const r of api) expect(r.auth).toBe('installation')
  }, 120_000)

  storyIt('a viewer cannot sync; two syncs at once make one request for the list', async () => {
    const viewer = await connect('viewer')
    const editor = await connect('editor')
    try {
      const refused = await viewer.request('cloud-workspace:sync-repositories')
      expect(refused.error?.code).toBe('FORBIDDEN_ROLE')
      expect((await viewer.invoke<{ repositories: unknown[] }>('cloud-workspace:get-status')).repositories).toHaveLength(1)
      const before = workspaceRequests()
      const [a, b] = await Promise.all([editor.invoke<unknown>('cloud-workspace:sync-repositories'), editor.invoke<unknown>('cloud-workspace:sync-repositories')])
      expect(a).toEqual(b)
      expect(workspaceRequests() - before).toBe(1)
      expect(events(runner.output(), 'github.checkout')).toContainEqual(expect.objectContaining({ repository: REPO, action: 'fetch', result: 'ok' }))
    } finally {
      await viewer.close()
      await editor.close()
    }
  }, 60_000)

  storyIt('a repository connected later is cloned after the heartbeat says so, with its project, and its push works', async () => {
    const pushes = owner.events.length
    platform.setRepositories([REPO, LATER])
    const end = performance.now() + 30_000
    for (;;) {
      const s = await status(owner)
      if (s.repositories.find(r => r.nameWithOwner === LATER)?.state === 'ready') break
      if (performance.now() > end) throw new Error(`${LATER} never ready: ${JSON.stringify(s)}\n${runner.output().slice(-3000)}`)
      await Bun.sleep(200)
    }
    expect(owner.events.slice(pushes).some(e => e.channel === 'cloud-workspace:status-changed')).toBe(true)
    // The checkout is ready when its clone lands; its project is made after the sync that cloned it ends
    const projectDirs = async () => (await owner.invoke<Array<{ config: { name: string; workingDirectory?: string } }>>('projects:get', wsId)).map(p => p.config.workingDirectory).sort()
    const wanted = [checkout(REPO), checkout(LATER)].sort()
    for (const until = performance.now() + 10_000; performance.now() < until && JSON.stringify(await projectDirs()) !== JSON.stringify(wanted);) await Bun.sleep(100)
    expect(await projectDirs()).toEqual(wanted)
    const repo = checkout(LATER)
    expect((await asAgent('git', ['checkout', '-q', '-b', 'test/later'], { cwd: repo })).code).toBe(0)
    expect((await asAgent('git', ['commit', '-q', '--allow-empty', '-m', 'later'], { cwd: repo })).code).toBe(0)
    const push = await asAgent('git', ['push', '-q', 'origin', 'test/later'], { cwd: repo })
    expect(push.stderr).toBe('')
    expect(push.code).toBe(0)
    expect(gh.state.sha(LATER, 'test/later')).toMatch(/^[0-9a-f]{40}$/)
  }, 60_000)

  storyIt('a second start fetches, creates no second workspace or project, and removes a clone a killed runner left', async () => {
    expect(await runner.stop()).toBe(0)
    await owner.close().catch(() => {})
    // What `kill -9` during a clone leaves: a `.partial-<runner id>` folder next to where the checkout goes
    const partial = `${checkout('acme-dev/half-done')}.partial-0190a000-dead`
    mkdirSync(join(partial, '.git'), { recursive: true })
    writeFileSync(join(partial, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    giveToChild(dirs.workspace)
    runner = await start()
    owner = await connect('owner')
    expect(existsSync(partial)).toBe(false)
    const checkouts = events(runner.output(), 'github.checkout')
    expect(checkouts.filter(e => e.action === 'clone')).toEqual([])
    expect(checkouts.filter(e => e.action === 'fetch' && e.result === 'ok').map(e => e.repository).sort()).toEqual([LATER, REPO].sort())
    expect(events(runner.output(), 'github.workspace')).toContainEqual(expect.objectContaining({ workspace: 'existing', projectsCreated: 0 }))
    const config = JSON.parse(readFileSync(join(dirs.config, 'config.json'), 'utf8')) as { workspaces: unknown[] }
    expect(config.workspaces).toHaveLength(1)
    expect(await owner.invoke<unknown[]>('projects:get', wsId)).toHaveLength(2)
  }, 120_000)

  storyIt('with the platform down Git gives the reason and the runner stays ready; once it is back, a push works', async () => {
    expect(await runner.stop()).toBe(0)
    await owner.close().catch(() => {})
    platform.route('POST', '/internal/v1/runner/git-credentials', () => Response.json({ error: 'unavailable' }, { status: 503 }))
    runner = await start()
    owner = await connect('owner')
    const repo = checkout(REPO)
    const s = await status(owner)
    expect(s.repositories.find(r => r.nameWithOwner === REPO)).toMatchObject({ state: 'ready', error: { code: 'platform_unavailable' } })
    const down = await asAgent('git', ['fetch', 'origin'], { cwd: repo })
    expect(down.code).not.toBe(0)
    expect(down.stderr).toContain(UNAVAILABLE_MESSAGE)
    const ghDown = await asAgent('gh', ['pr', 'list'], { cwd: repo })
    expect(ghDown.code).toBe(1)
    expect(ghDown.stderr).toContain(UNAVAILABLE_MESSAGE)
    expect((await runner.ready())?.status).toBe(200)

    platform.unroute('POST', '/internal/v1/runner/git-credentials')
    await asAgent('git', ['commit', '-q', '--allow-empty', '-m', 'after the platform came back'], { cwd: repo })
    const end = performance.now() + 90_000
    let push: CommandResult
    for (;;) {
      // The broker waits out its backoff (1 s, doubling, at most 60 s) before it asks the platform again
      push = await asAgent('git', ['push', '-q', 'origin', BRANCH], { cwd: repo })
      if (push.code === 0 || performance.now() > end) break
      expect(push.stderr).toContain(UNAVAILABLE_MESSAGE)
      await Bun.sleep(1_000)
    }
    expect(push.stderr).toBe('')
    expect(push.code).toBe(0)
    expect(filesHolding(dirs.root, allTokens())).toEqual([])
    for (const token of allTokens()) expect(runner.output()).not.toContain(token)
  }, 180_000)

  it('NEXGILE_DEV_GH_HOST outside development and test stops the start with a configuration error', async () => {
    const r = await runnerMustExit({
      NEXGILE_RUNNER_MODE: 'dev',
      NEXGILE_ENV: 'production',
      NEXGILE_CONFIG_DIR: join(runnerTmp, 'prod-config'),
      NEXGILE_WORKSPACE_ROOT: join(runnerTmp, 'prod-ws'),
      HOME: join(runnerTmp, 'prod-home'),
      NEXGILE_RUNNER_DEV_TOKEN_FILE: dirs.devTokenFile,
      NEXGILE_DEV_GH_HOST: 'localhost:4112',
    })
    expect(r.code).toBe(78)
    expect(r.output).toContain('NEXGILE_DEV_GH_* is allowed only in development and test')
  }, 30_000)
})
