/**
 * The code graph on a running runner (docs/cloud/code-graph.md): the real runner in `platform` mode, a repository of
 * OPS-01's fake GitHub, and the real engine on this machine's Node.js. Where bubblewrap can start a sandbox, the engine
 * runs in the forced one (`NEXGILE_SANDBOX_REQUIRED=1`), as in the image.
 *
 * The runner clones the repository, builds its graph without being asked, and the agent's `nxgraph_callers` is answered
 * from it, as is platform-api's `code-index` service (`codeGraph:uses`, DBR-4), which nobody else may call; a push to the
 * default branch reaches the graph after the next sync; `cloud.code_graph` in the heartbeat's `disabledFeatures` takes the
 * tools and the answers away and deletes the graphs.
 *
 * The same runner answers `code_history` (DBR-3.1, docs/cloud/code-history.md) from its partial clone: Git runs in the
 * runner's Git sandbox, fetches the old versions for that one answer, and the notes come from the graph.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { resolveCodeGraphRuntime } from '@nexgile/server-core/services/code-graph'
import type { CodeFlagsAnswer, CodeJobsAnswer, CodeReachAnswer, CodeSettingsAnswer, CodeUnusedAnswer, CodeUsesAnswer, CodeUsesRequest } from '@nexgile/shared/protocol'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { bareRepoPath } from '../../../infra/dev/fake-github/repos.ts'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from '../../electron/e2e/support/fake-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { startNameProxy } from '../src/__tests__/helpers/name-proxy.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun } from '../src/__tests__/helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'

const REPO = 'acme-dev/hello-world'
const FAKE_MODEL = 'fake-model'
/** The fake GitHub's name: a sandbox has its own loopback, so the runner's Git reaches it by name, through a proxy. */
const GITHUB_NAME = 'fake-github.test'

const skipReason = process.platform !== 'linux' ? 'Linux only (the runner image)'
  : isRoot() && !canDropRoot() ? 'root cannot drop to uid 65534 here (no setpriv)'
  : !resolveCodeGraphRuntime().ok ? 'no Node.js 22.5 or later'
  : null
const sandboxed = !skipReason && !!(await detectSandboxBackend()).kind
if (!skipReason && !sandboxed) console.log('code-graph.integration.test: without the sandbox, bubblewrap cannot start one here')
if (skipReason) console.log(`code-graph.integration.test: skipped, ${skipReason}`)

describe.skipIf(!!skipReason)('the code graph on a running runner', () => {
  let gh: FakeGitHub
  let platform: FakePlatform
  let llm: FakeLlmServer
  let proxy: Awaited<ReturnType<typeof startNameProxy>> | undefined
  let runner: RunnerProcess
  let owner: RpcConn
  let wsId: string
  // A sandbox has a /tmp of its own: the workspace is elsewhere, as in the image
  const dirs = runnerDirs(sandboxed ? '/var/tmp' : tmpdir())
  const runnerTmp = join(dirs.root, 'tmp')
  const author = mkdtempSync(join(tmpdir(), 'code-graph-author-'))
  const graphs = join(dirs.workspace, '.code-graph')

  const git = (...args: string[]) => {
    const run = spawnSync('git', ['-c', 'user.name=A Person', '-c', 'user.email=person@acme.test', '-c', 'commit.gpgsign=false', ...args], { cwd: author, encoding: 'utf8' })
    if (run.status !== 0) throw new Error(`git ${args[0]}: ${run.stderr}`)
    return run.stdout.trim()
  }
  /** A person pushes `files` to the default branch; answers the commit. */
  const push = (files: Record<string, string>, message = 'A change'): string => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(author, name)), { recursive: true })
      writeFileSync(join(author, name), content)
    }
    git('add', '-A')
    git('commit', '-q', '-m', message)
    git('push', '-q', 'origin', 'HEAD:main')
    return git('rev-parse', 'HEAD')
  }
  const builds = () => runnerEvents(runner.output(), 'code_graph.build')
  const until = async (what: string, check: () => boolean, ms = 90_000) => {
    for (const end = performance.now() + ms; !check();) {
      if (performance.now() > end) throw new Error(`waited for ${what}\n${runner.output().slice(-3000)}`)
      await Bun.sleep(100)
    }
  }
  const callers = () => llm.requests.flatMap(request => toolResultTexts(request.body)).filter(text => text.includes('applyDiscount')).at(-1)
  /** A chat in the connected repository, or in `folder`. */
  const ask = async (folder?: string, words = 'WHO_CALLS please') => {
    const projects = await owner.invoke<Array<{ config: { id: string } }>>('projects:get', wsId)
    const place = folder ? { workingDirectory: folder } : { projectId: projects[0]!.config.id }
    const session = await owner.invoke<{ id: string }>('sessions:create', wsId, { ...place, permissionMode: 'ask', llmConnection: 'fake-llm' })
    const from = owner.events.length
    await owner.invoke('sessions:sendMessage', session.id, words)
    await until('the end of the turn', () => owner.events.slice(from).some(e => {
      const event = e.args?.[0] as { type?: string; sessionId?: string } | undefined
      return e.channel === 'session:event' && event?.sessionId === session.id && event.type === 'complete'
    }))
  }
  /** The bytes of a clone's Git objects. */
  const objects = (clone: string) => readdirSync(join(clone, '.git', 'objects'), { recursive: true, withFileTypes: true }).reduce((sum, entry) => sum + (entry.isFile() ? statSync(join(entry.parentPath, entry.name)).size : 0), 0)
  /** What the agent got for the last question of a chat. */
  const answerTo = async (words: string, folder?: string) => {
    const from = llm.requests.length
    await ask(folder, words)
    return llm.requests.slice(from).flatMap(request => toolResultTexts(request.body)).at(-1) ?? ''
  }
  /** Asks as platform-api does for a person. */
  const asPlatform = async <T>(channel: 'codeGraph:uses' | 'codeGraph:reach' | 'codeGraph:settingTables' | 'codeGraph:flagReads' | 'codeGraph:unused' | 'codeGraph:jobs', request: object): Promise<T> => {
    const service = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: 'code-index', actSub: randomUUID() }), { workspaceId: wsId })
    try {
      return await service.invoke<T>(channel, wsId, request)
    } finally {
      await service.close()
    }
  }
  const uses = async (request: Partial<CodeUsesRequest> = {}) => await asPlatform<CodeUsesAnswer>('codeGraph:uses', { repository: REPO, symbol: 'applyDiscount', ...request })
  const storyIt = storySteps()

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    git('clone', '-q', bareRepoPath(gh.gitRoot, REPO), '.')
    // The history that `code_history` finds: old versions that the runner's clone leaves out
    push({ 'lib/rates.ts': 'export const DISCOUNT_DAYS = 30\n' }, 'Add rates')
    push({ 'lib/rates.ts': '// WHY: the contract with the wholesalers\nexport const DISCOUNT_DAYS = 37\n' }, 'PAY-1204: A discount for 37 days\n\nThe wholesalers asked for a week more.')
    rmSync(join(author, 'lib'), { recursive: true })
    push({ 'src/rates.ts': '// WHY: the contract with the wholesalers\nexport const DISCOUNT_DAYS  =  37;\n' }, 'Move and format the rates')
    push({
      'src/discount.ts': 'export function applyDiscount(total: number): number {\n  return total * 0.9\n}\n',
      'src/checkout.ts': "import { applyDiscount } from './discount'\n\nexport function checkoutTotal(total: number) {\n  return applyDiscount(total)\n}\n",
    })
    mkdirSync(runnerTmp, { recursive: true })
    const webUrl = sandboxed ? `http://${GITHUB_NAME}:${gh.port}` : gh.webUrl
    if (sandboxed) proxy = await startNameProxy(GITHUB_NAME, gh.port)
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: () => {},
      github: { apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: toolCallsOnPrompt({
        WHO_CALLS: [{ name: 'nxgraph_callers', arguments: { symbol: 'applyDiscount' } }],
        WHY_LIMIT: [{ name: 'code_history', arguments: { file: 'src/rates.ts', from: 2, to: 2 } }],
        WHY_OUTSIDE: [{ name: 'code_history', arguments: { file: '../../../../etc/passwd', from: 1 } }],
        WHY_PAST: [{ name: 'code_history', arguments: { file: 'src/rates.ts', from: 3 } }],
      }),
    })
    const credential = join(mkdtempSync(join(tmpdir(), 'code-graph-cred-')), 'runner-credential')
    platform.writeCredentialFile(credential)
    giveToChild(dirname(credential))
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        PATH: `${dirname(unprivilegedBun())}${delimiter}${process.env.PATH ?? ''}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credential,
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: webUrl,
        NEXGILE_GIT_CREDENTIAL_SOCKET: join(dirs.root, 'git.sock'),
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: runnerTmp,
        ...(proxy ? {
          NEXGILE_SANDBOX_REQUIRED: '1',
          NEXGILE_EGRESS_ALLOWED_DOMAINS: GITHUB_NAME,
          HTTP_PROXY: proxy.url,
          http_proxy: proxy.url,
          HTTPS_PROXY: proxy.url,
          https_proxy: proxy.url,
        } : {}),
        ...devEndpointEnv(llm.baseUrl),
      },
    })
    await runner.waitReady(60_000)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    owner = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: wsId })
    await owner.invoke('window:switchWorkspace', wsId)
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    await owner.invoke('settings:setupLlmConnection', { slug: 'fake-llm', credential: 'sk-code-graph-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL] })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
  }, 120_000)

  afterAll(async () => {
    await owner?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    await gh?.stop()
    await proxy?.close()
    for (const dir of [dirs.root, author]) rmSync(dir, { recursive: true, force: true })
  })

  storyIt('builds the connected repository\'s graph at start, and answers the agent from it', async () => {
    await until('the first build', () => builds().length > 0)
    expect(builds()[0]).toMatchObject({ repository: REPO, commit: git('rev-parse', 'HEAD').slice(0, 12), mode: 'full', result: 'ok' })
    expect(readdirSync(graphs)).toHaveLength(1)
    await ask()
    expect(callers()).toContain('checkoutTotal')
    expect(callers()).toContain('src/checkout.ts')
    // A line of the log names the repository, never a file or the question
    expect(JSON.stringify(runnerEvents(runner.output(), 'code_graph.build'))).not.toMatch(/checkout\.ts|applyDiscount/)
  }, 180_000)

  storyIt('answers what uses a name to platform-api, and to nobody else', async () => {
    const started = performance.now()
    const answer = await uses()
    expect(performance.now() - started).toBeLessThan(3_000)
    expect(answer).toMatchObject({
      state: 'answered',
      graph: { commit: git('rev-parse', 'HEAD'), newer: false },
      target: { name: 'applyDiscount', what: 'function', file: 'src/discount.ts', line: 1 },
      uses: [{ name: 'checkoutTotal', file: 'src/checkout.ts', how: 'calls', steps: 1 }],
      total: 1,
    })
    expect(JSON.stringify(answer)).not.toContain('total * 0.9')
    await expect(uses({ repository: 'acme-dev/another' })).rejects.toThrow(/unknown_repository/)
    await expect(uses({ symbol: '' })).rejects.toThrow(/invalid_argument/)
    await expect(owner.invoke('codeGraph:uses', wsId, { repository: REPO, symbol: 'applyDiscount' })).rejects.toThrow()

    // IMP-1: what a change to its lines reaches, over the same way
    const reached = await asPlatform<CodeReachAnswer>('codeGraph:reach', { repository: REPO, starts: [{ file: 'src/discount.ts', from: 2 }, { symbol: 'nothing_of_that_name' }] })
    expect(reached).toMatchObject({
      state: 'answered',
      starts: [{ state: 'found', things: [{ name: 'applyDiscount' }], direct: 1, tests: 0 }, { state: 'not_found' }],
      groups: { code: { total: 1, entries: [{ name: 'checkoutTotal', file: 'src/checkout.ts', from: [0] }] } },
    })
    expect(JSON.stringify(reached)).not.toContain('total * 0.9')
    await expect(asPlatform('codeGraph:reach', { repository: REPO, starts: [] })).rejects.toThrow(/invalid_argument/)
    await expect(owner.invoke('codeGraph:reach', wsId, { repository: REPO, starts: [{ symbol: 'applyDiscount' }] })).rejects.toThrow()

    // DBR-2: tables that look like settings; this repository has none
    expect(await asPlatform<CodeSettingsAnswer>('codeGraph:settingTables', { repository: REPO })).toMatchObject({ state: 'answered', graph: { commit: expect.any(String) }, tables: 0, candidates: [], more: 0 })
    await expect(asPlatform('codeGraph:settingTables', { repository: 'acme-dev/another' })).rejects.toThrow(/unknown_repository/)
    await expect(owner.invoke('codeGraph:settingTables', wsId, { repository: REPO })).rejects.toThrow()

    // DBR-5: where feature flags are read; this repository reads none
    expect(await asPlatform<CodeFlagsAnswer>('codeGraph:flagReads', { repository: REPO, names: ['new-pricing'] })).toMatchObject({
      state: 'answered', graph: { commit: expect.any(String) }, flags: [{ name: 'new-pricing', reads: 0, at: [], tests: 0, elsewhere: null, perhaps: 0 }], unknown: [], unresolved: [], cut: false,
    })
    await expect(asPlatform('codeGraph:flagReads', { repository: REPO, names: [] })).rejects.toThrow(/invalid_argument/)
    await expect(owner.invoke('codeGraph:flagReads', wsId, { repository: REPO, names: ['new-pricing'] })).rejects.toThrow()

    // DBR-8: what nothing uses, from the same graph
    const unused = await asPlatform<CodeUnusedAnswer>('codeGraph:unused', { repository: REPO })
    expect(unused).toMatchObject({ state: 'answered', graph: { commit: expect.any(String) }, cut: false, namedTotal: expect.any(Number) })
    if (unused.state !== 'answered') throw new Error(unused.state)
    // nothing takes the checkout, and applyDiscount is used by it
    expect(unused.found.map(one => one.file)).toContain('src/checkout.ts')
    expect(unused.found.some(one => one.name === 'applyDiscount')).toBe(false)
    await expect(asPlatform('codeGraph:unused', { repository: 'acme/other' })).rejects.toThrow(/unknown_repository/)
    await expect(owner.invoke('codeGraph:unused', wsId, { repository: REPO })).rejects.toThrow()

    // DBR-6: the batch jobs; this repository has none, and one of the names is a file of it
    expect(await asPlatform<CodeJobsAnswer>('codeGraph:jobs', { repository: REPO, names: ['PAYCALC', 'discount'] })).toMatchObject({
      state: 'answered', graph: { commit: expect.any(String) }, jobs: [], found: [{ name: 'discount', file: 'src/discount.ts', line: 1 }], cut: false,
    })
    await expect(asPlatform('codeGraph:jobs', { repository: REPO, names: [] })).rejects.toThrow(/invalid_argument/)
    await expect(owner.invoke('codeGraph:jobs', wsId, { repository: REPO, names: ['PAYCALC'] })).rejects.toThrow()
  }, 60_000)

  storyIt('answers a chat that works above the repositories, as Specs questions do', async () => {
    const before = llm.requests.length
    await ask(dirs.workspace)
    const answer = llm.requests.slice(before).flatMap(request => toolResultTexts(request.body)).at(-1)
    expect(answer).toContain('checkoutTotal')
    expect(answer).toContain(`Paths are relative to ${join(dirs.workspace, REPO)}`)
  }, 180_000)

  storyIt('answers which commits changed a line, and leaves its partial clone as it was', async () => {
    const clone = join(dirs.workspace, REPO)
    const missing = () => spawnSync('git', ['-c', 'safe.directory=*', '-C', clone, 'rev-list', '--objects', '--all', '--missing=print'], { encoding: 'utf8' }).stdout.split('\n').filter(line => line.startsWith('?')).length
    const before = [objects(clone), missing()]
    expect(before[1]).toBeGreaterThan(0)
    // from a chat in the repository, and from one above the repositories, as Specs questions are
    for (const folder of [undefined, dirs.workspace]) {
      const answer = await answerTo('WHY_LIMIT', folder)
      expect(answer).toStartWith('Line 2: changed by 2 commits. Newest first.')
      expect(answer).toContain(`repository="${REPO}"`)
      expect(answer).toContain('PAY-1204: A discount for 37 days\n\n    The wholesalers asked for a week more.')
      expect(answer).toMatch(/commit [0-9a-f]{40}: moved/)
      expect(answer).toContain('Notes in comments of this file:\n  line 1, WHY:\n    the contract with the wholesalers')
      expect(answer).not.toContain('A Person')
    }
    expect([objects(clone), missing()]).toEqual(before)
    const logged = runnerEvents(runner.output(), 'code_history.answer')
    expect(logged).toHaveLength(2)
    expect(logged[0]).toMatchObject({ result: 'first', changes: 2 })
    expect(Number(logged[0]!.fetched_kb)).toBeGreaterThan(0)
    expect(JSON.stringify(logged)).not.toMatch(/rates|PAY-1204/)
    expect(readdirSync(runnerTmp).filter(name => name.startsWith('nexgile-code-history-'))).toEqual([])
    if (sandboxed) expect(runnerEvents(runner.output(), 'git.sandbox_refused')).toEqual([])
  }, 180_000)

  storyIt('refuses a path outside the repository and a line past the end with a sentence', async () => {
    expect(await answerTo('WHY_OUTSIDE')).toContain('../../../../etc/passwd is outside the repository: only its own files have a history here.')
    expect(await answerTo('WHY_PAST')).toContain('src/rates.ts has 2 lines: give lines inside it.')
  }, 180_000)

  storyIt('follows a push to the default branch', async () => {
    const commit = push({ 'src/refund.ts': "import { applyDiscount } from './discount'\n\nexport function refundTotal(total: number) {\n  return applyDiscount(total)\n}\n" })
    await owner.invoke('cloud-workspace:sync-repositories')
    await until('the update', () => builds().some(build => build.commit === commit.slice(0, 12)))
    expect(builds().at(-1)).toMatchObject({ mode: 'update', result: 'ok' })
    await ask()
    expect(callers()).toContain('refundTotal')
    expect(await uses()).toMatchObject({ graph: { commit }, uses: [{ name: 'checkoutTotal' }, { name: 'refundTotal' }] })
  }, 180_000)

  storyIt('has no tools and no graphs once the platform switches it off', async () => {
    platform.setHeartbeatAnswer({ disabledFeatures: ['cloud.code_graph', 'cloud.code_history'] })
    await until('the switch', () => existsSync(graphs) && readdirSync(graphs).length === 0)
    const from = llm.requests.length
    await ask()
    const offered = llm.requests.slice(from).flatMap(request => (request.body?.tools ?? []) as Array<{ function?: { name?: string } }>).map(tool => tool.function?.name ?? '')
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.filter(name => /nxgraph_|code_history/.test(name))).toEqual([])
    expect(await uses()).toEqual({ state: 'failed', code: 'off' })
  }, 180_000)
})
