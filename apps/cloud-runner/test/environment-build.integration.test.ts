/**
 * An environment that is built ahead (MCH-3, docs/cloud/environments.md) on running runners: the real runner in `platform`
 * mode with the fake platform, OPS-01's fake GitHub and the fake model. Where bubblewrap can start a sandbox, the steps
 * run in the forced one (`NEXGILE_SANDBOX_REQUIRED=1`), as in the image.
 *
 * One story on one disk: the machine of a build clones the repository, reads `.nexgile/environment.yaml`, runs its steps
 * with a secret, finds none on the disk, stops and leaves a disk without anything of its own. The disk then becomes the one
 * of a new workspace (`NEXGILE_RUNNER_VOLUME_FROM`), as a copy of it does: the checkout follows the newest commit, what the
 * steps made is there, and the agent's commands have the variables. A second story: a machine that is killed while it
 * builds leaves a disk that no workspace begins with, and that no second attempt uses.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { ENVIRONMENT_BUILD_ENDED, type EnvironmentBuildRequest, type EnvironmentBuildStatus } from '@nexgile/shared/protocol'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { bareRepoPath } from '../../../infra/dev/fake-github/repos.ts'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from '../../electron/e2e/support/fake-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { startNameProxy } from '../src/__tests__/helpers/name-proxy.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun } from '../src/__tests__/helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerDirs, type RunnerProcess } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'
import { TOOL_FOLDERS } from '../src/tool-folders.ts'

const REPO = 'acme-dev/hello-world'
const REPO_ID = randomUUID()
const FAKE_MODEL = 'fake-model'
const GITHUB_NAME = 'fake-github.test'
const SECRET = 'nxg-test-R7wq2Lk9Vb4Xs1Tz8Pd6' // gitleaks:allow: a test value, not a secret (OPS-05)

const skipReason = process.platform !== 'linux' ? 'Linux only (the runner image)'
  : isRoot() && !canDropRoot() ? 'root cannot drop to uid 65534 here (no setpriv)'
  : null
const sandboxed = !skipReason && !!(await detectSandboxBackend()).kind
if (!skipReason && !sandboxed) console.log('environment-build.integration.test: without the sandbox, bubblewrap cannot start one here')
if (skipReason) console.log(`environment-build.integration.test: skipped, ${skipReason}`)

const DESCRIPTION = `name: Hello
variables:
  SHOP_REGION: north
secrets: [PACKAGES_TOKEN]
steps:
  - name: Libraries
    run: |
      echo "a token with \${#PACKAGES_TOKEN} characters: $PACKAGES_TOKEN"
      mkdir -p node_modules/greeter "$HOME/.cache/shop"
      echo "module.exports = 'from the build'" > node_modules/greeter/index.js
      echo cached > "$HOME/.cache/shop/one"
  - name: Where it runs
    run: echo "sandbox \${NEXGILE_SANDBOX:-none}, config <$(find "$NEXGILE_CONFIG_DIR" -mindepth 1 -maxdepth 1 -printf '%P\\n' 2>/dev/null | sort | tr '\\n' ' ')>"
check: test -f node_modules/greeter/index.js
`

describe.skipIf(!!skipReason)('an environment built ahead on running runners', () => {
  let gh: FakeGitHub
  let llm: FakeLlmServer
  let proxy: Awaited<ReturnType<typeof startNameProxy>> | undefined
  const platforms: FakePlatform[] = []
  const runners: RunnerProcess[] = []
  // A sandbox has a /tmp of its own: the workspace is elsewhere, as in the image
  const base = sandboxed ? '/var/tmp' : tmpdir()
  const dirs = runnerDirs(base)
  const second = runnerDirs(base)
  const author = mkdtempSync(join(tmpdir(), 'environment-author-'))
  const checkout = (d: RunnerDirs) => join(d.workspace, REPO)
  let webUrl: string
  let built: { workspaceId: string; request: EnvironmentBuildRequest; commit: string }

  const git = (...args: string[]) => {
    const run = spawnSync('git', ['-c', 'user.name=A Person', '-c', 'user.email=person@acme.test', '-c', 'commit.gpgsign=false', ...args], { cwd: author, encoding: 'utf8' })
    if (run.status !== 0) throw new Error(`git ${args[0]}: ${run.stderr}`)
    return run.stdout.trim()
  }
  const push = (files: Record<string, string>, message: string): string => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(author, name)), { recursive: true })
      writeFileSync(join(author, name), content)
    }
    git('add', '-A')
    git('commit', '-q', '-m', message)
    git('push', '-q', 'origin', 'HEAD:main')
    return git('rev-parse', 'HEAD')
  }
  const until = async <T>(what: string, read: () => Promise<T | false | null | undefined>, runner: RunnerProcess, ms = 90_000): Promise<T> => {
    for (const end = performance.now() + ms; ;) {
      const value = await read()
      if (value) return value
      if (performance.now() > end) throw new Error(`waited for ${what}\n${runner.output().slice(-3000)}`)
      await Bun.sleep(100)
    }
  }

  /** A runner of a workspace of its own on `on`'s disk. */
  const start = async (on: RunnerDirs, o: { kind?: string; platform?: FakePlatform; env?: Record<string, string> } = {}): Promise<{ platform: FakePlatform; runner: RunnerProcess; wsId: string }> => {
    const platform = o.platform ?? await startFakePlatform({
      heartbeatSeconds: 5,
      ...(o.kind ? { workspaceKind: o.kind } : {}),
      github: { apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: on.workspace },
    })
    if (!o.platform) {
      platforms.push(platform)
      platform.setRepositories(platform.repositories().map(r => ({ ...r, id: REPO_ID })))
      platform.setSecrets({ PACKAGES_TOKEN: SECRET }, '1')
    }
    const tmp = join(on.root, 'tmp')
    mkdirSync(tmp, { recursive: true })
    const credential = join(mkdtempSync(join(tmpdir(), 'environment-cred-')), 'runner-credential')
    platform.writeCredentialFile(credential)
    giveToChild(dirname(credential))
    const runner = await spawnRunner({
      mode: 'platform',
      dirs: on,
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
        NEXGILE_GIT_CREDENTIAL_SOCKET: join(on.root, 'git.sock'),
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: tmp,
        ...(proxy ? { NEXGILE_SANDBOX_REQUIRED: '1', NEXGILE_EGRESS_ALLOWED_DOMAINS: GITHUB_NAME, HTTP_PROXY: proxy.url, http_proxy: proxy.url, HTTPS_PROXY: proxy.url, https_proxy: proxy.url } : {}),
        ...devEndpointEnv(llm.baseUrl),
        ...o.env,
      },
    })
    runners.push(runner)
    await runner.waitReady(60_000)
    return { platform, runner, wsId: String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id) }
  }
  /** Asks as platform-api's `environments` service does. */
  const asPlatform = async <T>(at: { platform: FakePlatform; runner: RunnerProcess; wsId: string }, channel: string, request: object, service = 'environments'): Promise<T> => {
    const conn = await connectRpc(at.runner.rpcUrl, await at.platform.mintPlatformCall({ service, actSub: randomUUID() }), { workspaceId: at.wsId })
    try {
      return await conn.invoke<T>(channel, at.wsId, request)
    } finally {
      await conn.close()
    }
  }
  const requestFor = (): EnvironmentBuildRequest => ({ buildId: randomUUID(), number: 7, folder: '', repositories: [{ id: REPO_ID, fullName: REPO }] })
  const ended = (at: Awaited<ReturnType<typeof start>>, buildId: string) => until('the end of the build', async () => {
    const s = await asPlatform<EnvironmentBuildStatus>(at, 'environmentBuild:status', { buildId, after: 0 })
    return ENVIRONMENT_BUILD_ENDED.has(s.phase) && s
  }, at.runner)

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    git('clone', '-q', bareRepoPath(gh.gitRoot, REPO), '.')
    push({ '.nexgile/environment.yaml': DESCRIPTION, '.gitignore': 'node_modules/\n' }, 'Describe what the code needs')
    webUrl = sandboxed ? `http://${GITHUB_NAME}:${gh.port}` : gh.webUrl
    if (sandboxed) proxy = await startNameProxy(GITHUB_NAME, gh.port)
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: toolCallsOnPrompt({
        LOOK_AROUND: [{ name: 'bash', arguments: { command: 'echo "region:$SHOP_REGION"; cat node_modules/greeter/index.js; cat "$HOME/.cache/shop/one"; git log -1 --format=head:%H; git status --porcelain | sed "s/^/changed:/"' } }],
      }),
    })
  }, 60_000)

  afterAll(async () => {
    for (const runner of runners) if (runner.proc.exitCode === null) await runner.stop('SIGKILL')
    for (const platform of platforms) await platform.stop()
    await llm?.close()
    await gh?.stop()
    await proxy?.close()
    for (const dir of [dirs.root, second.root, author]) rmSync(dir, { recursive: true, force: true })
  })
  const storyIt = storySteps()

  storyIt('a machine that was made for a build runs what the repository describes', async () => {
    const at = await start(dirs, { kind: 'environment_build' })
    const request = requestFor()
    const first = await asPlatform<EnvironmentBuildStatus>(at, 'environmentBuild:start', request)
    expect(first.phase).not.toBe('unknown')
    // The same request twice is one build, and nobody else may ask for one
    expect((await asPlatform<EnvironmentBuildStatus>(at, 'environmentBuild:start', request)).buildId).toBe(request.buildId)
    await expect(asPlatform(at, 'environmentBuild:start', requestFor())).rejects.toThrow(/busy/)
    await expect(asPlatform(at, 'environmentBuild:status', { buildId: request.buildId }, 'code-index')).rejects.toThrow()
    const person = await connectRpc(at.runner.rpcUrl, await at.platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: at.wsId })
    await expect(person.invoke('environmentBuild:status', at.wsId, { buildId: request.buildId })).rejects.toThrow()
    await person.close()

    const s = await ended(at, request.buildId)
    const log = s.lines.map(l => l.text).join('\n')
    expect(s.error, log).toBeNull()
    expect(s).toMatchObject({ phase: 'good', reading: { name: 'Hello', variables: ['SHOP_REGION'], secrets: ['PACKAGES_TOKEN'] }, commits: [{ repositoryId: REPO_ID, branch: 'main', commit: git('rev-parse', 'HEAD') }] })
    expect(s.steps.map(x => [x.label, x.state])).toEqual([['Libraries', 'done'], ['Where it runs', 'done'], ['test -f node_modules/greeter/index.js', 'done']])
    expect(log).toContain(`a token with ${SECRET.length} characters: `)
    // Of the runner's folder a command sees the product's own guide only, and the folders for an organisation's plugins (CTL-14) and for the skills of every project
    if (sandboxed) expect(log).toContain('sandbox bwrap, config <docs org-plugins skills >')
    expect(log + at.runner.output()).not.toContain(SECRET)

    expect(await at.runner.stop()).toBe(0)
    expect(runnerEvents(at.runner.output(), 'environment.disk').at(-1)).toMatchObject({ result: 'ready_to_copy' })
    built = { workspaceId: at.platform.workspaceId, request, commit: git('rev-parse', 'HEAD') }
  }, 180_000)

  storyIt('it leaves nothing of itself on the disk', () => {
    expect(existsSync(dirs.config)).toBe(false)
    expect(existsSync(join(dirs.root, '.nexgile-volume.json'))).toBe(false)
    expect(readdirSync(dirs.home).filter(name => name !== '.cache' && !TOOL_FOLDERS.includes(name))).toEqual([])
    expect(readFileSync(join(checkout(dirs), 'node_modules/greeter/index.js'), 'utf8')).toContain('from the build')
    for (const token of platforms[0]!.gitTokens().map(t => t.token).concat(SECRET)) {
      const hit = spawnSync('grep', ['-rlF', '--', token, dirs.workspace, dirs.home, join(dirs.root, '.nexgile-environment.json')], { encoding: 'utf8' })
      expect(hit.stdout).toBe('')
    }
  })

  storyIt('a workspace whose disk began as a copy of it works with the newest commit, the libraries and the variables', async () => {
    const newest = push({ 'src/new.ts': 'export const later = true\n' }, 'A change after the build')
    const at = await start(dirs, { env: { NEXGILE_RUNNER_VOLUME_FROM: `${built.request.buildId}/${built.workspaceId}` } })
    expect(runnerEvents(at.runner.output(), 'environment.disk')[0]).toMatchObject({ result: 'taken_over', build_id: built.request.buildId, number: 7 })
    expect(JSON.parse(readFileSync(join(dirs.root, '.nexgile-volume.json'), 'utf8'))).toMatchObject({ workspaceId: at.platform.workspaceId })
    const head = () => spawnSync('git', ['-c', 'safe.directory=*', '-C', checkout(dirs), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()
    await until('the newest commit in the checkout', async () => head() === newest, at.runner)

    let owner: RpcConn | undefined
    try {
      owner = await connectRpc(at.runner.rpcUrl, await at.platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: at.wsId })
      const conn = owner
      await conn.invoke('window:switchWorkspace', at.wsId)
      await conn.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
      await conn.invoke('settings:setupLlmConnection', { slug: 'fake-llm', credential: 'sk-environment-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL] })
      await conn.invoke('LLM_Connection:setDefault', 'fake-llm')
      const projects = await conn.invoke<Array<{ config: { id: string } }>>('projects:get', at.wsId)
      const session = await conn.invoke<{ id: string }>('sessions:create', at.wsId, { projectId: projects[0]!.config.id, permissionMode: 'allow-all', llmConnection: 'fake-llm' })
      const from = conn.events.length
      const answered = new Set<string>()
      await conn.invoke('sessions:sendMessage', session.id, 'LOOK_AROUND please')
      await until('the end of the turn', async () => {
        for (const e of conn.events.slice(from)) {
          const event = e.args?.[0] as { type?: string; sessionId?: string; request?: { requestId: string } } | undefined
          if (e.channel !== 'session:event' || event?.sessionId !== session.id) continue
          if (event.type === 'permission_request' && event.request && !answered.has(event.request.requestId)) {
            answered.add(event.request.requestId)
            await conn.invoke('sessions:respondToPermission', session.id, event.request.requestId, true, false)
          }
          if (event.type === 'complete') return true
        }
        return false
      }, at.runner)
    } finally {
      await owner?.close()
    }
    const said = llm.requests.flatMap(r => toolResultTexts(r.body)).join('\n')
    expect(said).toContain('region:north')
    expect(said).toContain('from the build')
    expect(said).toContain('cached')
    expect(said).toContain(`head:${newest}`)
    expect(said).not.toContain('changed:')
    await expect(asPlatform(at, 'environmentBuild:start', requestFor())).rejects.toThrow(/not_a_build/)

    // Its second start takes nothing over again: what people changed stays, and an older commit is not brought back
    expect(await at.runner.stop()).toBe(0)
    writeFileSync(join(checkout(dirs), 'README.md'), 'my own words\n')
    const again = await startFakePlatform({
      workspaceId: at.platform.workspaceId,
      github: { apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    platforms.push(again)
    push({ 'src/newer.ts': 'export {}\n' }, 'One more')
    const restarted = await start(dirs, { platform: again, env: { NEXGILE_RUNNER_VOLUME_FROM: `${built.request.buildId}/${built.workspaceId}`, NEXGILE_RUNNER_ENDED_IDS: at.platform.runnerId } })
    expect(runnerEvents(restarted.runner.output(), 'environment.disk').some(e => e.result === 'taken_over')).toBe(false)
    await restarted.runner.waitForEvent('github.checkout', e => e.action !== 'validate', 60_000)
    expect(readFileSync(join(checkout(dirs), 'README.md'), 'utf8')).toBe('my own words\n')
    expect(head()).toBe(newest)
    expect(await restarted.runner.stop()).toBe(0)
  }, 300_000)

  storyIt('a machine that is killed while it builds: no second attempt on its disk, and no workspace from it', async () => {
    push({ '.nexgile/environment.yaml': 'steps:\n  - run: mkdir -p node_modules && echo half > node_modules/half && sleep 600\n' }, 'A long step')
    const at = await start(second, { kind: 'environment_build' })
    const request = requestFor()
    await asPlatform(at, 'environmentBuild:start', request)
    await until('the first file of the step', async () => existsSync(join(checkout(second), 'node_modules/half')), at.runner)
    await at.runner.stop('SIGKILL')

    const next = await startFakePlatform({
      workspaceId: at.platform.workspaceId, workspaceKind: 'environment_build',
      github: { apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: second.workspace },
    })
    platforms.push(next)
    const once = await start(second, { platform: next, env: { NEXGILE_RUNNER_ENDED_IDS: at.platform.runnerId } })
    expect(await asPlatform<EnvironmentBuildStatus>(once, 'environmentBuild:status', { buildId: request.buildId })).toMatchObject({ phase: 'unknown', lines: [] })
    await expect(asPlatform(once, 'environmentBuild:start', request)).rejects.toThrow(/used_disk/)
    await once.runner.stop('SIGKILL')

    const ws = await start(second, { env: { NEXGILE_RUNNER_VOLUME_FROM: `${request.buildId}/${at.platform.workspaceId}`, NEXGILE_RUNNER_ENDED_IDS: `${at.platform.runnerId},${next.runnerId}` } })
    expect(runnerEvents(ws.runner.output(), 'environment.disk')[0]).toMatchObject({ result: 'unusable' })
    await until('a fresh clone', async () => existsSync(join(checkout(second), '.nexgile/environment.yaml')), ws.runner)
    expect(existsSync(join(checkout(second), 'node_modules'))).toBe(false)
    expect(await ws.runner.stop()).toBe(0)
  }, 300_000)
})
