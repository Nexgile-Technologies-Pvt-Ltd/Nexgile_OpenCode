/**
 * RUN-19 on a running runner: the real runner in `platform` mode against the fake platform, whose `git-credentials`
 * answers a GitLab connection's token (and a generic connection PLT-06 marked invalid), and PLT-06's fake GitLab
 * installed under a sub-path, with real Git smart HTTP over bare repositories.
 *
 * Covers the acceptance criteria that need a runner: a project in a subgroup is cloned at start under
 * `NEXGILE_WORKSPACE_ROOT/<group>/<subgroup>/<project>`, with no token in its `.git/config`, committing as the token's
 * bot (`GET /user`), and a project works in it; the invalid connection's repository says why; an agent's Bash command
 * branches, commits and pushes to GitLab as the bot, with no token in its environment, and a project the token does
 * not reach is refused by the credential socket; no file and no log line holds the token; a token replaced in PLT-06
 * works without a restart (a sync, and the agent's next fetch); with the platform down, the token the runner holds
 * still serves Git.
 *
 * The checkout is not trusted here (RUN-05's trust-threads.test.ts trusts one), so a command in it asks first and the
 * test approves it as the person would.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, relative, resolve } from 'node:path'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from '../../electron/e2e/support/fake-llm-server.ts'
import { startFakeGitLab, type FakeGitLab } from '../../platform-api/test/fakes/fake-gitlab.ts'
import { NOT_CONNECTED_MESSAGE } from '../src/github/credential-socket.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { fakeInvalidConnectionMessage, startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot, NOBODY, unprivilegedBun } from '../src/__tests__/helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, spawnRunner, type RunnerProcess, runnerEvents } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'

const PROJECT = 'acme/platform/api'
/** In the token's group, but not connected to the workspace. */
const OTHER = 'acme/hello-world'
const INVALID = 'team/app'
const BRANCH = 'test/run-19'
const FAKE_MODEL = 'fake-model'
const HELPERS = resolve(import.meta.dir, '../../../infra/runner/bin')
/** Tokens as the tests make them (never a real one), all starting `gl-run19-` so a command can count them. */
const token = (tag: string) => ['gl', 'run19', tag, randomUUID().replace(/-/g, '')].join('-')
const BOT = 'group_10_bot_00000000'

const skipReason = !(!isRoot() || canDropRoot()) ? 'root cannot drop to uid 65534 here (no setpriv)'
  : process.platform !== 'linux' ? 'Linux only (the runner image)'
  : spawnSync('git', ['--version']).status !== 0 ? 'git is not installed'
  : null
if (skipReason) console.log(`gitlab.integration.test: skipped, ${skipReason}`)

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

describe.skipIf(!!skipReason)('RUN-19 on a running runner against the fake GitLab', () => {
  let gl: FakeGitLab
  let platform: FakePlatform
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let wsId: string
  let owner: RpcConn
  const tokens = [token('a')]
  const dirs = runnerDirs()
  const runnerTmp = join(dirs.root, 'tmp')
  const socket = join(dirs.root, 'git.sock')
  const checkout = (fullName: string) => join(dirs.workspace, ...fullName.split('/'))
  const bunDir = dirname(unprivilegedBun())
  const glHost = () => new URL(gl.baseUrl).host
  const gitHosts = (current: string) => [
    { provider: 'gitlab' as const, baseUrl: gl.baseUrl, repositories: [PROJECT], token: current, mountRoot: dirs.workspace },
    { provider: 'generic' as const, baseUrl: 'https://git.example.org', repositories: [INVALID], token: 'never-handed-out', invalid: true, mountRoot: dirs.workspace },
  ]

  const credentialFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'run19-cred-'))
    const file = join(dir, 'runner-credential')
    platform.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  const start = async () => {
    const next = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        PATH: `${bunDir}${delimiter}${process.env.PATH ?? ''}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile(),
        NEXGILE_GIT_CREDENTIAL_SOCKET: socket,
        // A GitLab token in the runner's own environment never reaches a command
        GITLAB_TOKEN: 'from-the-environment-never-used',
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm?.baseUrl),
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

  const agentEnv = (): Record<string, string> => ({
    PATH: `${HELPERS}${delimiter}${bunDir}${delimiter}${process.env.PATH ?? ''}`,
    HOME: dirs.home,
    NEXGILE_ENV: 'test',
    NEXGILE_GIT_CREDENTIAL_SOCKET: socket,
    GIT_TERMINAL_PROMPT: '0',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    no_proxy: 'localhost,127.0.0.1,::1',
    TMPDIR: runnerTmp,
  })

  /** Runs a command as the runner's user (uid 65534 when the tests run as root), without blocking the fakes. */
  const asAgent = (command: string, args: string[], opts: { cwd?: string } = {}): Promise<{ code: number | null; stdout: string; stderr: string }> => {
    const argv = isRoot() ? ['setpriv', `--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', command, ...args] : [command, ...args]
    return new Promise(done => {
      let stdout = ''
      let stderr = ''
      const child = spawn(argv[0]!, argv.slice(1), { cwd: opts.cwd ?? runnerTmp, env: agentEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
      const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
      child.stdout.on('data', (c: Buffer) => { stdout += c.toString() })
      child.stderr.on('data', (c: Buffer) => { stderr += c.toString() })
      child.on('close', code => { clearTimeout(timer); done({ code, stdout, stderr }) })
    })
  }

  type Status = { repositories: Array<{ nameWithOwner: string; path: string; state: string; lastFetchedAt: string | null; error?: { code: string; message: string } }> }
  const status = (conn: RpcConn) => conn.invoke<Status>('cloud-workspace:get-status')
  const bare = () => gl.repositoryPath(1)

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

  const storyIt = storySteps()

  beforeAll(async () => {
    gl = startFakeGitLab({ pathPrefix: 'gitlab' })
    gl.addGroup({ id: 10, fullPath: 'acme' })
    gl.addGroup({ id: 11, fullPath: 'acme/platform', parentId: 10 })
    gl.addProject({ id: 1, path: 'api', groupId: 11, defaultBranch: 'main' })
    gl.addProject({ id: 2, path: 'hello-world', groupId: 10, defaultBranch: 'main' })
    gl.seedRepository(1, { 'README.md': '# api\n' })
    gl.seedRepository(2)
    gl.addToken(tokens[0]!, { kind: 'group', targetId: 10, scopes: ['api', 'read_repository', 'write_repository'] })
    mkdirSync(runnerTmp, { recursive: true })
    platform = await startFakePlatform({ heartbeatSeconds: 5, onBootstrapReissued: () => {}, gitHosts: gitHosts(tokens[0]!) })
    const agentCommand = [
      `printf 'PWD:%s\\n' "$PWD"`,
      `git checkout -q -b ${BRANCH}`,
      `git commit -q --allow-empty -m 'RUN-19 test'`,
      `git push -q -u origin ${BRANCH} 2>&1; printf 'PUSH:%s\\n' "$?"`,
      `printf 'TOKENVARS:%s\\n' "$(env | grep -cE '^(GITLAB_TOKEN|GL_TOKEN|GITLAB_PRIVATE_TOKEN|GITLAB_ACCESS_TOKEN)=')"`,
      `printf 'GLTOKENS:%s\\n' "$(env | grep -c 'gl-run19-')"`,
      `git clone -q ${gl.baseUrl}/${OTHER}.git "$TMPDIR/other" 2>&1 | tail -n 3; printf 'CLONE:%s\\n' "$(test -d "$TMPDIR/other/.git" && echo cloned || echo refused)"`,
    ].join('; ')
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: toolCallsOnPrompt({ RUN19_PUSH: [{ name: 'bash', arguments: { command: agentCommand } }] }),
    })
    runner = await start()
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    owner = await connect('owner')
  }, 120_000)

  afterAll(async () => {
    await owner?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    gl?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
  })

  storyIt("clones the subgroup project at start as the token's bot; the invalid connection's repository says why; a project works in it", async () => {
    const s = await status(owner)
    expect(s.repositories).toEqual([
      expect.objectContaining({ nameWithOwner: PROJECT, path: checkout(PROJECT), state: 'ready' }),
      expect.objectContaining({ nameWithOwner: INVALID, state: 'failed', error: { code: 'auth_failed', message: fakeInvalidConnectionMessage('git.example.org') } }),
    ])
    expect(readFileSync(join(checkout(PROJECT), 'README.md'), 'utf8')).toBe('# api\n')
    const config = readFileSync(join(checkout(PROJECT), '.git', 'config'), 'utf8')
    expect(config).toContain(`url = ${gl.baseUrl}/${PROJECT}.git`)
    expect(config).not.toContain('gl-run19-')
    // The checkout commits as the token's bot (GitLab's GET /user; no e-mail there, so a no-reply address of the host)
    expect(config).toContain(`name = ${'nexgile'}`)
    expect(config).toContain(`email = ${BOT}@noreply.127.0.0.1`)
    // ~/.gitconfig names the GitLab URL (with its sub-path) for the helper
    const home = readFileSync(join(dirs.home, '.gitconfig'), 'utf8')
    expect(home).toContain(`[credential "${gl.baseUrl}"]`)
    expect(home).toContain(`[url "${gl.baseUrl}/"]`)
    expect(runnerEvents(runner.output(), 'github.checkout')).toContainEqual(expect.objectContaining({ repository: PROJECT, action: 'clone', result: 'ok' }))
    expect(runnerEvents(runner.output(), 'gitlab.request')).toContainEqual(expect.objectContaining({ op: 'current_user', host: glHost(), status: 200, result: 'ok' }))
    const projects = await owner.invoke<Array<{ config: { name: string; workingDirectory?: string } }>>('projects:get', wsId)
    expect(projects.map(p => p.config.workingDirectory)).toContain(checkout(PROJECT))
  })

  storyIt("an agent's command branches, commits and pushes to GitLab as the bot; no token in its environment; a project not connected is refused", async () => {
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-run19-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
    const projects = await owner.invoke<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', wsId)
    const project = projects.find(p => p.config.workingDirectory === checkout(PROJECT))!
    const session = await owner.invoke<{ id: string }>('sessions:create', wsId, { projectId: project.config.id, permissionMode: 'allow-all', llmConnection: 'fake-llm' })
    expect(await runTurnApproving(owner, session.id, 'RUN19_PUSH please')).toBeGreaterThan(0)

    expect(printed(llm, 'PWD')).toEqual([checkout(PROJECT)])
    expect(printed(llm, 'PUSH')).toEqual(['0'])
    expect(printed(llm, 'TOKENVARS')).toEqual(['0'])
    expect(printed(llm, 'GLTOKENS')).toEqual(['0'])
    expect(printed(llm, 'CLONE')).toEqual(['refused'])
    const results = llm.requests.flatMap(r => toolResultTexts(r.body)).join('\n')
    expect(results).toContain(NOT_CONNECTED_MESSAGE)
    // The branch is on GitLab, committed as the bot
    const author = spawnSync('git', ['--git-dir', bare(), 'log', '-1', '--format=%an <%ae>', BRANCH], { encoding: 'utf8' })
    expect(author.status).toBe(0)
    expect(author.stdout.trim()).toBe(`nexgile <${BOT}@noreply.127.0.0.1>`)
    const requests = runnerEvents(runner.output(), 'git.credential_request')
    expect(requests).toContainEqual(expect.objectContaining({ op: 'git', host: glHost(), repository: PROJECT, result: 'ok' }))
    expect(requests).toContainEqual(expect.objectContaining({ op: 'git', host: glHost(), repository: OTHER, result: 'not_connected', reason: 'repository' }))
  }, 180_000)

  storyIt('no file and no log line holds the token', async () => {
    expect(filesHolding(dirs.root, tokens)).toEqual([])
    for (const t of tokens) expect(runner.output()).not.toContain(t)
    expect(runner.output()).not.toContain('from-the-environment-never-used')
  })

  storyIt('a token replaced in PLT-06 works without a restart: the next sync and the agent’s next fetch use it', async () => {
    tokens.push(token('b'))
    gl.addToken(tokens[1]!, { kind: 'group', targetId: 10, scopes: ['api', 'read_repository', 'write_repository'] })
    gl.revoke(tokens[0]!)
    platform.setGitHosts(gitHosts(tokens[1]!))
    const synced = await owner.invoke<Status>('cloud-workspace:sync-repositories')
    expect(synced.repositories[0]).toMatchObject({ nameWithOwner: PROJECT, state: 'ready' })
    expect(synced.repositories[0]!.error).toBeUndefined()
    expect(runnerEvents(runner.output(), 'github.checkout')).toContainEqual(expect.objectContaining({ repository: PROJECT, action: 'fetch', result: 'retry', reason: 'token_replaced' }))
    const fetch = await asAgent('git', ['fetch', '-q', 'origin'], { cwd: checkout(PROJECT) })
    expect({ code: fetch.code, stderr: fetch.stderr }).toEqual({ code: 0, stderr: '' })
    expect(filesHolding(dirs.root, tokens)).toEqual([])
    for (const t of tokens) expect(runner.output()).not.toContain(t)
  }, 60_000)

  storyIt('with the platform down, the token the runner holds still serves Git; the runner stays ready', async () => {
    platform.route('POST', '/internal/v1/runner/git-credentials', () => Response.json({ error: 'unavailable' }, { status: 503 }))
    try {
      const push = await asAgent('git', ['push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}-2`], { cwd: checkout(PROJECT) })
      expect({ code: push.code, stderr: push.stderr }).toEqual({ code: 0, stderr: '' })
      expect(spawnSync('git', ['--git-dir', bare(), 'rev-parse', '--verify', '-q', `${BRANCH}-2`]).status).toBe(0)
      expect((await fetch(`${runner.healthUrl}/ready`)).status).toBe(200)
    } finally {
      platform.unroute('POST', '/internal/v1/runner/git-credentials')
    }
  }, 60_000)
})
