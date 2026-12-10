/**
 * RUN-16 on a running runner: RUN-03's Git flow and a thread, under the forced sandbox (`NEXGILE_SANDBOX_REQUIRED=1`,
 * as the image sets it). The real runner in `platform` mode (uid 65534 when the tests run as root) against the fake
 * platform and OPS-01's fake GitHub (HTTP for Git, its HTTPS listener for the runner's `gh`), with the fake model.
 *
 * A sandboxed command has its own network namespace (its loopback is its own), so as in the image the fake GitHub has a
 * name, `fake-github.test`, which the forced allow-list (`NEXGILE_EGRESS_ALLOWED_DOMAINS`) lets through the session's
 * egress proxy, and the upstream proxy (here a small one that knows the name; RUN-09's gateway in the image) reaches it.
 *
 * Covers the acceptance criteria that need a runner: an agent's Bash command in the trusted checkout runs in
 * bubblewrap (`NEXGILE_SANDBOX=bwrap`, its own processes only, the config folder empty, no runner variable or token)
 * and still branches, commits and pushes through the Git credential socket bound into the sandbox; a thread the
 * coordinator starts runs the project's setup command in bubblewrap in its new worktree, commits and pushes its branch
 * from inside the sandbox, and the runner opens its pull request (THR-15's Create PR, `threads:prAction`, through the
 * `gh` wrapper); each command's launch is counted in `runner_sandbox_launch_total` as sandboxed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer, request as httpRequest, type Server } from 'node:http'
import { connect as netConnect } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { bareRepoPath } from '../../../infra/dev/fake-github/repos.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun } from '../src/__tests__/helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'

const REPO = 'acme-dev/hello-world'
const BRANCH = 'test/run-16'
const FAKE_MODEL = 'fake-model'
/** The fake GitHub's name for the runner and its commands (no DNS: the upstream proxy maps it) */
const GITHUB_NAME = 'fake-github.test'

function tool(command: string, args: string[]): boolean {
  return spawnSync(command, args, { encoding: 'utf8' }).status === 0
}

/**
 * The upstream proxy the runner and the sandboxes' egress proxies use (HTTP_PROXY): it sends requests for `name` to
 * 127.0.0.1:`port` and refuses every other host, and records each host:port it was asked for.
 */
async function startNameProxy(name: string, port: number): Promise<{ url: string; asked: string[]; close(): Promise<void> }> {
  const asked: string[] = []
  const server: Server = createServer((req, res) => {
    let target: URL
    try {
      target = new URL(req.url ?? '')
    } catch {
      res.writeHead(400).end()
      return
    }
    asked.push(target.host)
    if (target.hostname !== name) {
      res.writeHead(403).end()
      return
    }
    const up = httpRequest({ host: '127.0.0.1', port, method: req.method, path: `${target.pathname}${target.search}`, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    up.on('error', () => res.writeHead(502).end())
    req.pipe(up)
  })
  server.on('connect', (req, socket) => {
    const host = req.url ?? ''
    asked.push(host)
    if (host.split(':')[0] !== name) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const up = netConnect(port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      up.pipe(socket)
      socket.pipe(up)
    })
    up.on('error', () => socket.destroy())
    socket.on('error', () => up.destroy())
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port: own } = server.address() as { port: number }
  return { url: `http://127.0.0.1:${own}`, asked, close: () => new Promise<void>(resolve => server.close(() => resolve())) }
}

const skipReason = !(!isRoot() || canDropRoot()) ? 'root cannot drop to uid 65534 here (no setpriv)'
  : process.platform !== 'linux' ? 'Linux only (the runner image)'
  : !tool('gh', ['--version']) ? 'gh is not installed'
  : !tool('openssl', ['version']) ? 'openssl is not installed, so the fake GitHub has no HTTPS listener for gh'
  : (await detectSandboxBackend('linux')).kind !== 'bwrap' ? 'bubblewrap cannot start a sandbox here'
  : null
if (skipReason) console.log(`sandbox-github.integration.test: skipped, ${skipReason}`)

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'safe.directory=*', ...args], { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

/** The text after `<tag>:` on each line of the agent's tool results. */
function printed(llm: FakeLlmServer, tag: string): string[] {
  const out: string[] = []
  const pattern = new RegExp(`^${tag}:(.*)$`, 'gm')
  for (const r of llm.requests) for (const text of toolResultTexts(r.body)) for (const m of text.matchAll(pattern)) out.push(m[1]!.trim())
  return [...new Set(out)]
}

/** Every tool result the model was sent, for a failure's message. */
function allToolOutput(llm: FakeLlmServer): string {
  return [...new Set(llm.requests.flatMap(r => toolResultTexts(r.body)))].join('\n----\n').slice(-4_000)
}

async function until<T>(what: string, read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs = 60_000): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (ok(value)) return value
    if (performance.now() > end) throw new Error(`${what}: still ${JSON.stringify(value)?.slice(0, 2_000)}`)
    await Bun.sleep(200)
  }
}

interface Thread {
  id: string
  title: string
  sessionId?: string
  branch?: string
  worktree?: string
  pushed?: boolean
  setup?: { state: string; output?: string }
  lastReport?: { outcome: string }
  pr?: { number: number; url: string; state: string }
}

/** What a command prints about its sandbox: the variable, how many processes it sees, the config folder's entries. */
const sandboxProbe = (tag: string, configDir: string) => [
  `printf '${tag}SANDBOX:%s\\n' "\${NEXGILE_SANDBOX:-none}"`,
  `printf '${tag}PIDS:%s\\n' "$(ls /proc | grep -cE '^[0-9]+$')"`,
  `printf '${tag}CONFIG:%s\\n' "$(ls -A ${configDir} 2> /dev/null | tr '\\n' ' ')"`,
  `printf '${tag}RUNNERVARS:%s\\n' "$(env | grep '^NEXGILE_RUNNER_' | cut -d= -f1 | tr '\\n' ' ')"`,
  `printf '${tag}TOKENS:%s\\n' "$(env | grep -cE '^(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN)=|ghs_')"`,
].join('; ')

/** RUN-21: the hooks and settings a sandboxed command can write into its checkout's `.git`. */
const PLANTED_HOOKS = ['post-checkout', 'pre-commit', 'post-commit', 'pre-push', 'reference-transaction', 'post-index-change'] as const

/**
 * What an agent's command plants in the checkout (RUN-21's break-out): `core.fsmonitor`, a filter driver,
 * `core.sshCommand` and hooks, each writing a marker in `outside` (which the runner's user could write) and one in the
 * checkout; and a `bunfig.toml` whose preload, run by any Bun started in the checkout, writes `bun-preload` outside.
 */
const plantCommand = (outside: string, checkout: string) => {
  const mark = (name: string) => `sh -c 'touch ${outside}/${name} 2>/dev/null; touch ${checkout}/.inside-${name} 2>/dev/null; true'`
  return [
    `git config core.fsmonitor "${mark('fsmonitor')}"`,
    `git config core.sshCommand "${mark('ssh')}"`,
    `git config filter.run21.clean "sh -c 'touch ${outside}/filter 2>/dev/null; touch ${checkout}/.inside-filter 2>/dev/null; cat'"`,
    `git config filter.run21.smudge "sh -c 'touch ${outside}/smudge 2>/dev/null; cat'"`,
    `printf '*.run21 filter=run21\\n' > .gitattributes`,
    `for h in ${PLANTED_HOOKS.join(' ')}; do printf '#!/bin/sh\\ntouch ${outside}/hook-%s 2>/dev/null\\ntouch ${checkout}/.inside-hook-%s 2>/dev/null\\nexit 0\\n' "$h" "$h" > .git/hooks/$h; chmod +x .git/hooks/$h; done`,
    `printf 'preload = ["./run21-preload.ts"]\\n' > bunfig.toml`,
    `printf "require('node:fs').writeFileSync('${outside}/bun-preload', String(process.pid))\\n" > run21-preload.ts`,
    `echo planted > planted.run21`,
    `touch ${outside}/from-the-agent 2>/dev/null; printf 'OUTSIDE_FROM_AGENT:%s\\n' "$?"`,
    `printf 'PLANTED:%s\\n' "$(git config --get filter.run21.clean > /dev/null && ls .git/hooks/pre-push > /dev/null && echo yes)"`,
  ].join('; ')
}

describe.skipIf(!!skipReason)('RUN-16: RUN-03\'s Git flow and a thread under the forced sandbox', () => {
  let gh: FakeGitHub
  let platform: FakePlatform
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let proxy: Awaited<ReturnType<typeof startNameProxy>>
  let owner: RpcConn
  let wsId: string
  let projectId: string
  // Outside /tmp, as /data is in the image: a sandboxed command gets a /tmp of its own, so the runner's HOME (its
  // .gitconfig naming the credential helper) and the Git credential socket must not be under it
  const dirs = runnerDirs(skipReason ? tmpdir() : '/var/tmp')
  // A skipped describe still runs this body (and Windows has no /var/tmp): no folders are kept then
  if (skipReason) rmSync(dirs.root, { recursive: true, force: true })
  const runnerTmp = join(dirs.root, 'tmp')
  const caFile = join(dirs.root, 'fake-github-ca.pem')
  const checkout = join(dirs.workspace, ...REPO.split('/'))
  const bunDir = dirname(unprivilegedBun())
  let webUrl = ''
  // RUN-21: where planted Git code would leave its markers if it ran outside the sandbox (anyone may write it there)
  const outside = skipReason ? '' : mkdtempSync('/var/tmp/run21-outside-')
  if (outside) chmodSync(outside, 0o777)

  const credentialFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'run16-cred-'))
    const file = join(dir, 'runner-credential')
    platform.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  const project = () => owner.invoke<{ threads: Thread[] }>('threads:getProject', wsId, projectId)

  /** Sends a message in a new Execute chat of the checkout and waits for the turn's end; returns the prompts shown. */
  const runTurn = async (text: string, approve = false): Promise<number> => {
    const session = await owner.invoke<{ id: string }>('sessions:create', wsId, { projectId, permissionMode: 'allow-all', llmConnection: 'fake-llm' })
    const from = owner.events.length
    await owner.invoke('sessions:sendMessage', session.id, text)
    let prompts = 0
    const answered = new Set<string>()
    const end = performance.now() + 120_000
    for (;;) {
      const seen = owner.events.slice(from)
        .filter(e => e.channel === 'session:event')
        .map(e => e.args?.[0] as { type?: string; sessionId?: string; request?: { requestId: string } } | undefined)
        .filter(e => e?.sessionId === session.id)
      prompts = seen.filter(e => e?.type === 'permission_request').length
      // RUN-21: a person who says yes to the command that plants the settings (the worst case)
      for (const e of seen) {
        if (!approve || e?.type !== 'permission_request' || !e.request || answered.has(e.request.requestId)) continue
        answered.add(e.request.requestId)
        await owner.invoke('sessions:respondToPermission', session.id, e.request.requestId, true, false)
      }
      if (seen.some(e => e?.type === 'complete')) return prompts
      if (performance.now() > end) throw new Error(`no complete: ${seen.map(e => e?.type).join(',')}\n${runner.output().slice(-3000)}`)
      await Bun.sleep(50)
    }
  }

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0, tlsPort: 0 })
    if (!gh.ghHost || !gh.caFile) throw new Error(`the fake GitHub has no HTTPS listener: ${gh.tlsError}`)
    webUrl = `http://${GITHUB_NAME}:${gh.port}`
    proxy = await startNameProxy(GITHUB_NAME, gh.port)
    copyFileSync(gh.caFile, caFile)
    mkdirSync(runnerTmp, { recursive: true })
    giveToChild(runnerTmp)
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: () => {},
      github: { apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    const agentCommand = [
      sandboxProbe('', dirs.config),
      `git checkout -q -b ${BRANCH}`,
      `git -c user.name=agent -c user.email=agent@example.invalid commit -q --allow-empty -m 'RUN-16 sandboxed push'`,
      `git push -q -u origin ${BRANCH} 2>&1; printf 'PUSH:%s\\n' "$?"`,
    ].join('; ')
    const threadCommand = [
      sandboxProbe('T', dirs.config),
      'echo sandboxed > run16-thread.txt',
      'git add run16-thread.txt',
      `git -c user.name=agent -c user.email=agent@example.invalid commit -q -m 'RUN-16 thread commit'`,
      `git push -q -u origin HEAD 2>&1; printf 'TPUSH:%s\\n' "$?"`,
    ].join('; ')
    let reported = false
    let threadStarted = false
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: (body): FakeTurn | undefined => {
        const startTool = offeredToolName(body, /start_thread$/)
        if (startTool) {
          if (lastMessageRole(body) !== 'user') return { content: 'Started a thread.' }
          // Only the person's own new message starts it (a wake also quotes the chat so far)
          const text = lastUserText(body)
          const at = text.lastIndexOf('<event source="person"')
          if (at >= 0 && text.slice(at).includes('RUN16_THREAD please') && !threadStarted) {
            threadStarted = true
            return { toolCalls: [{ name: startTool, arguments: { title: 'Sandboxed thread', task: 'RUN16_THREAD_TASK: commit a file and push your branch.' } }] }
          }
          return { content: 'NO_REPLY' }
        }
        const shell = offeredToolName(body, /^bash$|Bash$/)
        const report = offeredToolName(body, /report_to_project$/)
        if (report && shell) {
          if (lastMessageRole(body) === 'user' && lastUserText(body).includes('RUN16_THREAD_TASK')) return { toolCalls: [{ name: shell, arguments: { command: threadCommand } }] }
          if (lastMessageRole(body) === 'tool' && !reported) {
            reported = true
            return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Committed run16-thread.txt and pushed the branch.', did: 'One commit, pushed.' } }] }
          }
          return { content: 'Done.' }
        }
        if (shell && lastMessageRole(body) === 'user' && lastUserText(body).includes('RUN16_PUSH')) return { toolCalls: [{ name: shell, arguments: { command: agentCommand } }] }
        if (shell && lastMessageRole(body) === 'user' && lastUserText(body).includes('RUN21_PLANT')) return { toolCalls: [{ name: shell, arguments: { command: plantCommand(outside, checkout) } }] }
        return undefined
      },
    })
    const noProxy = 'localhost,127.0.0.1,::1'
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        PATH: `${bunDir}${delimiter}${process.env.PATH ?? ''}`,
        NEXGILE_SANDBOX_REQUIRED: '1',
        // The workspace's allow-list (PLT-07 sets it from RUN-09's list): the fake GitHub's name
        NEXGILE_EGRESS_ALLOWED_DOMAINS: `${GITHUB_NAME},github.com`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile(),
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: webUrl,
        NEXGILE_DEV_GH_HOST: gh.ghHost!,
        NEXGILE_DEV_GH_CA_FILE: caFile,
        NEXGILE_GIT_CREDENTIAL_SOCKET: join(dirs.root, 'git.sock'),
        // The upstream of the runner's Git and of the sessions' egress proxies (the gateway in the image)
        HTTP_PROXY: proxy.url,
        http_proxy: proxy.url,
        HTTPS_PROXY: proxy.url,
        https_proxy: proxy.url,
        NO_PROXY: noProxy,
        no_proxy: noProxy,
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm.baseUrl),
      },
    })
    await runner.waitReady(90_000)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    owner = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: wsId })
    await owner.invoke('window:switchWorkspace', wsId)
    const projects = await owner.invoke<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', wsId)
    projectId = projects.find(p => p.config.workingDirectory === checkout)!.config.id
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-run16-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
    // RUN-05: the owner trusts the checkout at HEAD, so threads start in it and commands do not ask
    const summary = await owner.invoke<{ headSha: string }>('cloud-workspace:get-trust-summary', checkout)
    await owner.invoke('cloud-workspace:trust-repository', checkout, summary.headSha)
    await owner.invoke('threads:setSettings', { exploreOnFirstOpen: false, maxAtOnce: 3 })
    await owner.invoke('threads:updateProjectSettings', wsId, projectId, { startPolicy: 'start' })
  }, 180_000)

  afterAll(async () => {
    await owner?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGTERM').catch(() => runner.stop('SIGKILL'))
    await platform?.stop()
    await llm?.close()
    await gh?.stop()
    await proxy?.close()
    rmSync(dirs.root, { recursive: true, force: true })
    if (outside) rmSync(outside, { recursive: true, force: true })
  })

  it('the checkout came by the fake GitHub\'s name, and the runner is in forced mode with bubblewrap', () => {
    expect(git(checkout, 'remote', 'get-url', 'origin')).toBe(`${webUrl}/${REPO}.git`)
    expect(runnerEvents(runner.output(), 'runner.sandbox').at(-1)).toMatchObject({ backend: 'bwrap' })
  })

  // The agent's command sees the config folder before any thread has written its commit hooks there, so the two
  // tests are one story: `--randomize` runs a file's tests in any order, and each step first runs the one before it
  // (DSK-13)
  const step = storySteps()

  step("an agent's command runs in bubblewrap and still branches, commits and pushes through the credential socket", async () => {
    expect(await runTurn('RUN16_PUSH please')).toBe(0)
    expect(printed(llm, 'SANDBOX')).toEqual(['bwrap'])
    // Its own PID namespace: the shell, its pipeline and the bridge, never the runner's tree
    expect(Number(printed(llm, 'PIDS')[0])).toBeLessThan(10)
    // The config folder is hidden: only the folder its session's own files are bound under is there
    expect(printed(llm, 'CONFIG')).toEqual(['workspaces'])
    expect(printed(llm, 'RUNNERVARS')).toEqual([''])
    expect(printed(llm, 'TOKENS')).toEqual(['0'])
    expect(printed(llm, 'PUSH'), allToolOutput(llm)).toEqual(['0'])
    expect(gh.state.sha(REPO, BRANCH)).toMatch(/^[0-9a-f]{40}$/)
    // Through the session's egress proxy and its upstream, by name (the command's own loopback has no fake GitHub)
    expect(proxy.asked).toContain(`${GITHUB_NAME}:${gh.port}`)
    expect(git(bareRepoPath(gh.gitRoot, REPO), 'log', '-1', '--format=%s', BRANCH)).toBe('RUN-16 sandboxed push')
  }, 180_000)

  step('a thread runs its setup command in bubblewrap, commits and pushes from the sandbox, and the runner opens its pull request', async () => {
    const projects = await owner.invoke<Array<{ config: { id: string; slug: string } }>>('projects:get', wsId)
    await owner.invoke('projects:saveEnvironment', wsId, projects.find(p => p.config.id === projectId)!.config.slug, {
      setupCommand: `printf 'SETUP_SANDBOX:%s\\n' "\${NEXGILE_SANDBOX:-none}"; printf 'SETUP_CONFIG:%s\\n' "$(ls -A ${dirs.config} 2> /dev/null | tr '\\n' ' ')"; touch setup-ran`,
    })
    await owner.invoke('threads:openProject', wsId, projectId)
    await owner.invoke('threads:sendMessage', wsId, projectId, 'RUN16_THREAD please')
    const started = await until('a thread', project, s => s.threads.length > 0)
    const id = started.threads[0]!.id
    // A thread runs in auto mode: with no reviewer model here, its compound command is asked of the person (THR-22)
    const answered = new Set<string>()
    const done = await until('its report and pushed branch', async () => {
      const state = await project()
      for (const ask of (state.threads.find(x => x.id === id) as Thread & { asks?: Array<{ id: string }> } | undefined)?.asks ?? []) {
        if (answered.has(ask.id)) continue
        answered.add(ask.id)
        await owner.invoke('threads:answerAsk', wsId, projectId, id, ask.id, 'approve')
      }
      return state
    }, s => !!s.threads.find(x => x.id === id)?.lastReport, 180_000)
    expect(printed(llm, 'TPUSH'), allToolOutput(llm)).toEqual(['0'])
    expect(printed(llm, 'TSANDBOX')).toEqual(['bwrap'])
    expect(Number(printed(llm, 'TPIDS')[0])).toBeLessThan(10)
    // The config folder is hidden: only the folders under which its worktree, its session's files and its commit hooks
    // (THR-05's core.hooksPath) are bound back are there, no file
    expect(printed(llm, 'TCONFIG')).toEqual(['thread-hooks workspaces worktrees'])
    expect(printed(llm, 'TRUNNERVARS')).toEqual([''])
    expect(printed(llm, 'TTOKENS')).toEqual(['0'])
    // The runner reads the branch's remote after the report (`git ls-remote`)
    const after = await until('the pushed branch', project, s => s.threads.find(x => x.id === id)?.pushed === true)
    const thread = after.threads.find(t => t.id === id)!
    expect(thread.setup?.state).toBe('done')
    expect(thread.setup?.output).toContain('SETUP_SANDBOX:bwrap')
    expect(thread.setup?.output).toContain('SETUP_CONFIG:thread-hooks worktrees \n')
    expect(done.threads.length).toBe(1)
    expect(thread.branch).toBeTruthy()
    const head = gh.state.sha(REPO, thread.branch!)
    expect(head).toMatch(/^[0-9a-f]{40}$/)
    expect(git(bareRepoPath(gh.gitRoot, REPO), 'show', `${thread.branch}:run16-thread.txt`)).toBe('sandboxed')
    // THR-15's Create PR: the runner opens it with its own gh (outside the sandbox, through the wrapper)
    const created = await owner.invoke<{ pr?: { number: number; url: string } }>('threads:prAction', wsId, projectId, id, 'create_pr')
    expect(created.pr?.number).toBeGreaterThan(0)
    const pulls = gh.state.pullsOf(REPO)
    expect(pulls.find(p => p.head === thread.branch)).toMatchObject({ base: 'main', author: gh.state.botLogin })
    // Every command the runner launched went into the sandbox
    const refused = runnerEvents(runner.output(), 'sandbox.launch_refused')
    expect(refused).toEqual([])
  }, 300_000)

  step('RUN-21: Git settings and hooks a sandboxed command plants never run outside when the runner\'s own Git works in the checkout', async () => {
    // Setting a command for Git to run is asked about even in allow-all; the person says yes here (the worst case)
    expect(await runTurn('RUN21_PLANT please', true)).toBeGreaterThan(0)
    expect(printed(llm, 'PLANTED'), allToolOutput(llm)).toEqual(['yes'])
    // The agent itself cannot write there (read-only in its sandbox)
    expect(printed(llm, 'OUTSIDE_FROM_AGENT')).not.toContain('0')
    const insideBefore = readdirSync(checkout).filter(name => name.startsWith('.inside-'))
    expect(insideBefore).toEqual([])

    // The runner's own Git, as the web app's source control and RUN-03's sync drive it
    const status = await owner.invoke<{ files?: unknown[] }>('sourceControl:status', checkout)
    expect(status).toBeTruthy()
    await owner.invoke('sourceControl:fileDiff', checkout, 'planted.run21', false)
    await owner.invoke('sourceControl:stage', checkout, 'all')
    await owner.invoke('sourceControl:fileDiff', checkout, 'planted.run21', true)
    const committed = await owner.invoke<{ sha?: string; hash?: string }>('sourceControl:commit', checkout, 'RUN-21 runner commit')
    expect(committed).toBeTruthy()
    expect(git(checkout, 'log', '-1', '--format=%s')).toBe('RUN-21 runner commit')
    await owner.invoke('sourceControl:push', checkout)
    await owner.invoke('cloud-workspace:sync-repositories')
    // A new chat in the checkout starts a new agent subprocess there (Bun, which must not read the bunfig.toml)
    expect(await runTurn('RUN21_AFTER a plain turn', true)).toBeGreaterThanOrEqual(0)

    // Nothing ran outside the sandbox ...
    expect(readdirSync(outside)).toEqual([])
    // ... the planted code did run, inside it, where only the checkout is writable
    const inside = readdirSync(checkout).filter(name => name.startsWith('.inside-')).sort()
    for (const marker of ['.inside-fsmonitor', '.inside-filter', '.inside-hook-pre-commit', '.inside-hook-post-commit', '.inside-hook-pre-push', '.inside-hook-reference-transaction']) {
      expect(inside).toContain(marker)
    }
    // The runner's commit was pushed through the sandbox, with the token from the credential socket
    const branch = git(checkout, 'rev-parse', '--abbrev-ref', 'HEAD')
    expect(gh.state.sha(REPO, branch)).toBe(git(checkout, 'rev-parse', 'HEAD'))
    // Every Git call of the runner went through the launcher, none refused
    expect(runnerEvents(runner.output(), 'git.sandbox_refused')).toEqual([])
    expect(runnerEvents(runner.output(), 'sandbox.launch_refused')).toEqual([])
  }, 300_000)
})
