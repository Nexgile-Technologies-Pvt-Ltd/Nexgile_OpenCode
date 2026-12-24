/**
 * RUN-05 on a running runner: the real runner in `platform` mode against the fake platform and OPS-01's fake
 * GitHub, whose `acme-dev/hello-world` gets the trust fixture (`.nexgile/hooks/pre.json`, `.nexgile/agents/
 * reviewer.md`, `.nexgile/steering/style.md`, `AGENTS.md`) before RUN-03 clones it. The fake model plays the
 * coordinator (it starts a thread for a message) and the thread (its first request is held open, so the thread is
 * Working until the test lets it go).
 *
 * Covers the acceptance criteria that need a runner: a fresh checkout is untrusted and a thread in its project
 * stays Queued; the summary lists the fixture and runs nothing; roles and refused paths through the real guard
 * (`trusted-folders.json` unchanged); the owner trusts at HEAD, the queued thread starts and `repository.trusted`
 * reaches the platform; a pushed hook change shows in `changedSinceTrust` after a sync, with a status push; an
 * editor untrusts, the working thread is paused within 5 s, its worktree is untrusted too, a new thread stays
 * Queued and `repository.untrusted` reaches the platform; a Bash command in Execute mode asks in the untrusted
 * checkout and runs without asking once it is trusted; with `cloud-trust.json` deleted the next start untrusts the
 * checkout (`trust.record_mismatch`, `repository.untrusted` with `record_mismatch`).
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../infra/dev/fake-github/server.ts'
import { bareRepoPath } from '../../../../infra/dev/fake-github/repos.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, spawnRunner, type RunnerProcess, runnerEvents } from './helpers/runner-process.ts'
import { storySteps } from './helpers/story.ts'
import { REFUSED_PATH, REFUSED_WORKSPACE_ROOT } from '../trust/service.ts'

const REPO = 'acme-dev/hello-world'
const FAKE_MODEL = 'fake-model'

function tool(command: string, args: string[]): boolean {
  return spawnSync(command, args, { encoding: 'utf8' }).status === 0
}
const skipReason = !(!isRoot() || canDropRoot()) ? 'root cannot drop to uid 65534 here (no setpriv)'
  : process.platform !== 'linux' ? 'Linux only (the runner image)'
  : !tool('git', ['--version']) ? 'git is not installed'
  : null
if (skipReason) console.log(`trust-threads.test: skipped, ${skipReason}`)

function git(cwd: string, ...args: string[]): string {
  // The checkout is the runner user's: `safe.directory` lets the test (root) read it
  const run = spawnSync('git', ['-c', 'safe.directory=*', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

/** Commits `files` on the fake GitHub's `main` of `REPO` (through a clone of its bare repository). */
function pushToFake(gh: FakeGitHub, files: Record<string, string>, message: string): string {
  const work = mkdtempSync(join(tmpdir(), 'run05-push-'))
  try {
    git(work, 'clone', '-q', bareRepoPath(gh.gitRoot, REPO), 'repo')
    const repo = join(work, 'repo')
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true })
      writeFileSync(join(repo, path), content)
    }
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', message)
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
    return git(repo, 'rev-parse', 'HEAD')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Lines of one log event, parsed. */
/** The values of every `event` line of the runner's JSON output (RUN-12). */
function events(output: string, event: string): Array<Record<string, unknown>> {
  return runnerEvents(output, event)
}

async function until<T>(what: string, read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs = 30_000): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (ok(value)) return value
    if (performance.now() > end) throw new Error(`${what}: still ${JSON.stringify(value)?.slice(0, 2_000)}`)
    await Bun.sleep(100)
  }
}

interface Thread { id: string; title: string; sessionId?: string; running?: boolean; stopped?: { reason: string }; worktree?: string; resolvedAt?: string }
interface ProjectState { threads: Thread[]; folderTrusted: boolean | null; pausedAt?: string }
interface Summary { path: string; headSha: string; trusted: { by: string; at: string; commitSha: string } | null; wouldLoad: Record<string, unknown>; changedSinceTrust: string[]; outsideLinks: string[]; truncated: boolean }

describe.skipIf(!!skipReason)('RUN-05 on a running runner', () => {
  let gh: FakeGitHub
  let platform: FakePlatform
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let wsId: string
  let projectId: string
  let owner: RpcConn
  let editor: RpcConn
  let viewer: RpcConn
  const ownerSub = randomUUID()
  const editorSub = randomUUID()
  const dirs = runnerDirs()
  const runnerTmp = join(dirs.root, 'tmp')
  const checkout = join(dirs.workspace, ...REPO.split('/'))
  const hookMarker = join(runnerTmp, 'hook-ran')
  const trustedFoldersFile = join(dirs.config, 'trusted-folders.json')
  const trustedFolders = () => (existsSync(trustedFoldersFile) ? readFileSync(trustedFoldersFile, 'utf8') : '')
  const bunDir = dirname(unprivilegedBun())
  /** Lets the thread's held model request finish. */
  let releaseThread: () => void = () => {}
  const threadHeld = new Promise<void>(resolve => { releaseThread = resolve })
  let threadRequests = 0

  const credentialFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'run05-cred-'))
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
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: gh.webUrl,
        NEXGILE_GIT_CREDENTIAL_SOCKET: join(dirs.root, 'git.sock'),
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm?.baseUrl),
      },
    })
    await next.waitReady(60_000)
    return next
  }

  const connect = async (role: 'owner' | 'editor' | 'viewer', sub: string = randomUUID()) => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
    return conn
  }
  const connectAll = async () => {
    owner = await connect('owner', ownerSub)
    editor = await connect('editor', editorSub)
    viewer = await connect('viewer')
  }
  const closeAll = async () => {
    for (const conn of [owner, editor, viewer]) await conn?.close().catch(() => {})
  }

  const summary = (conn: RpcConn = viewer) => conn.invoke<Summary>('cloud-workspace:get-trust-summary', checkout)
  const project = () => owner.invoke<ProjectState>('threads:getProject', wsId, projectId)
  const platformEvents = (type: string) => platform.runnerEvents().filter(e => e.type === type)

  /** Sends a project chat message and waits for the thread the coordinator starts for it. */
  const startThread = async (word: string): Promise<Thread> => {
    const before = (await project()).threads.length
    await owner.invoke('threads:sendMessage', wsId, projectId, `${word} please`)
    const state = await until(`a thread for ${word}`, project, s => s.threads.length > before, 60_000)
    return state.threads.at(-1)!
  }

  /** Sends a message in a chat of the checkout, answers each permission prompt, and returns how many there were. */
  const runTurn = async (sessionId: string, text: string): Promise<number> => {
    const from = owner.events.length
    await owner.invoke('sessions:sendMessage', sessionId, text)
    const answered = new Set<string>()
    const end = performance.now() + 120_000
    for (;;) {
      const seen = owner.events.slice(from)
        .filter(e => e.channel === 'session:event')
        .map(e => e.args?.[0] as { type?: string; sessionId?: string; request?: { requestId: string } } | undefined)
        .filter(e => e?.sessionId === sessionId)
      for (const e of seen) {
        if (e?.type === 'permission_request' && e.request && !answered.has(e.request.requestId)) {
          answered.add(e.request.requestId)
          await owner.invoke('sessions:respondToPermission', sessionId, e.request.requestId, true, false)
        }
      }
      if (seen.some(e => e?.type === 'complete')) return answered.size
      if (performance.now() > end) throw new Error(`no complete for ${sessionId}: ${seen.map(e => e?.type).join(',')}\n${runner.output().slice(-3000)}`)
      await Bun.sleep(50)
    }
  }

  // The tests are one story on one runner, each on what the ones before it left: untrusted, trusted, a hook
  // change, untrusted again, a restart without the record (`storySteps`, DSK-13)
  const storyIt = storySteps()

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    mkdirSync(runnerTmp, { recursive: true })
    giveToChild(runnerTmp)
    pushToFake(gh, {
      '.nexgile/hooks/pre.json': JSON.stringify({ name: 'Pre', trigger: 'promptSubmit', action: { type: 'shell', command: `touch ${hookMarker}` } }),
      '.nexgile/agents/reviewer.md': '---\nname: Reviewer\ndescription: Reviews changes\n---\nReview the diff.\n',
      '.nexgile/steering/style.md': '# Style\nShort sentences.\n',
      'AGENTS.md': '# Agents\nRun the tests before you finish.\n',
    }, 'RUN-05 trust fixture')
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: () => {},
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: (body): FakeTurn | undefined => {
        const startTool = offeredToolName(body, /start_thread$/)
        if (startTool) {
          if (lastMessageRole(body) !== 'user') return { content: 'Started a thread.' }
          const text = lastUserText(body)
          const at = text.lastIndexOf('<event source="person"')
          const person = at >= 0 ? text.slice(at) : ''
          for (const word of ['THREAD_ONE', 'THREAD_TWO']) {
            if (person.includes(word)) return { toolCalls: [{ name: startTool, arguments: { title: `Trust check ${word.toLowerCase()}`, task: `${word}_TASK: say hello.` } }] }
          }
          return { content: 'NO_REPLY' }
        }
        if (offeredToolName(body, /report_to_project$/)) {
          if (lastMessageRole(body) === 'user' && lastUserText(body).includes('THREAD_ONE_TASK')) {
            threadRequests++
            return { content: 'Working on it.', holdUntil: threadHeld }
          }
          return { content: 'Done.' }
        }
        const shell = offeredToolName(body, /^bash$|Bash$/)
        if (shell && lastMessageRole(body) === 'user') {
          const match = /TRUST_BASH_(\d+)/.exec(lastUserText(body))
          if (match) return { toolCalls: [{ name: shell, arguments: { command: `touch trust-bash-${match[1]}.txt && printf 'MADE:%s\\n' ${match[1]}` } }] }
        }
        return undefined
      },
    })
    runner = await start()
    wsId = String(events(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    await connectAll()
    const projects = await owner.invoke<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', wsId)
    projectId = projects.find(p => p.config.workingDirectory === checkout)!.config.id
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-run05-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
    await owner.invoke('threads:setSettings', { exploreOnFirstOpen: false, maxAtOnce: 3 })
    // The coordinator starts threads itself (the default asks the person on a card first)
    await owner.invoke('threads:updateProjectSettings', wsId, projectId, { startPolicy: 'start' })
  }, 180_000)

  afterAll(async () => {
    releaseThread()
    await closeAll()
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    await gh?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
  })

  storyIt('a freshly connected repository is untrusted, and a thread in its project stays Queued', async () => {
    expect(await viewer.invoke<boolean>('trust:check', checkout)).toBe(false)
    const status = await viewer.invoke<{ repositories: Array<{ nameWithOwner: string; trusted?: unknown; changedSinceTrust?: string[] }> }>('cloud-workspace:get-status')
    expect(status.repositories).toEqual([expect.objectContaining({ nameWithOwner: REPO, trusted: null, changedSinceTrust: [] })])
    await owner.invoke('threads:openProject', wsId, projectId)
    const thread = await startThread('THREAD_ONE')
    await Bun.sleep(2_000)
    const state = await project()
    expect(state.folderTrusted).toBe(false)
    const queued = state.threads.find(t => t.id === thread.id)!
    expect(queued.sessionId).toBeUndefined()
    expect(threadRequests).toBe(0)
    // The coordinator was told why: the folder is not trusted
    const told = llm.requests.flatMap(r => toolResultTexts(r.body)).join('\n')
    expect(told).toContain("the project's folder is not trusted yet")
  }, 120_000)

  storyIt('the summary lists exactly the fixture files and the hook\'s command, and runs nothing', async () => {
    const s = await summary()
    expect(s.trusted).toBeNull()
    expect(s.headSha).toBe(git(checkout, 'rev-parse', 'HEAD'))
    expect(s.wouldLoad).toEqual({
      hooks: [{ file: '.nexgile/hooks/pre.json', events: ['UserPromptSubmit'], commands: [`touch ${hookMarker}`] }],
      agents: ['.nexgile/agents/reviewer.md'],
      // project.md is the fake GitHub's own fixture file
      steering: ['.nexgile/steering/project.md', '.nexgile/steering/style.md'],
      skills: [],
      contextFiles: ['AGENTS.md'],
      other: [],
    })
    expect(s.outsideLinks).toEqual([])
    expect(s.truncated).toBe(false)
    expect(existsSync(hookMarker)).toBe(false)
    expect(runner.output()).not.toContain('hook-ran')
  })

  storyIt('roles, platform services and refused paths through the real guard leave trusted-folders.json unchanged', async () => {
    const head = (await summary()).headSha
    const before = trustedFolders()
    expect((await editor.request('cloud-workspace:trust-repository', checkout, head)).error?.code).toBe('FORBIDDEN_ROLE')
    expect((await viewer.request('cloud-workspace:trust-repository', checkout, head)).error?.code).toBe('FORBIDDEN_ROLE')
    expect((await viewer.request('cloud-workspace:untrust-repository', checkout)).error?.code).toBe('FORBIDDEN_ROLE')
    expect((await editor.request('trust:add', checkout)).error?.code).toBe('FORBIDDEN_ROLE')
    const service = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: 'test', actSub: ownerSub }), { workspaceId: wsId })
    try {
      for (const [channel, args] of [['cloud-workspace:trust-repository', [checkout, head]], ['cloud-workspace:untrust-repository', [checkout]], ['cloud-workspace:get-trust-summary', [checkout]], ['trust:add', [checkout]], ['trust:remove', [checkout]]] as const) {
        expect({ channel, code: (await service.request(channel, ...args)).error?.code }).toEqual({ channel, code: 'NOT_OFFERED_IN_CLOUD' })
      }
    } finally {
      await service.close()
    }
    const link = join(dirs.workspace, 'acme-dev', 'hello-link')
    symlinkSync(checkout, link)
    for (const path of ['/data', dirs.root, dirs.workspace, '/', `${checkout}/../hello-world`, link, dirs.config]) {
      const trust = await owner.request('cloud-workspace:trust-repository', path, head)
      expect({ path, code: trust.error?.code, message: trust.error?.message }).toEqual({ path, code: 'NOT_OFFERED_IN_CLOUD', message: path === dirs.workspace ? REFUSED_WORKSPACE_ROOT : REFUSED_PATH })
      expect({ path, code: (await owner.request('trust:add', path)).error?.code }).toEqual({ path, code: 'NOT_OFFERED_IN_CLOUD' })
    }
    // An old HEAD is refused with a message asking to review again
    const stale = await owner.request('cloud-workspace:trust-repository', checkout, 'f'.repeat(40))
    expect(stale.error?.code).toBe('TRUST_STALE_HEAD')
    expect(stale.error?.message).toContain('Review the trust summary again')
    expect(trustedFolders()).toBe(before)
    expect(platformEvents('repository.trusted')).toEqual([])
  }, 60_000)

  storyIt('the owner trusts at HEAD: the record names them, the queued thread starts and repository.trusted reaches the platform', async () => {
    const head = (await summary()).headSha
    const pushes = owner.events.length
    const [a, b] = await Promise.all([
      owner.invoke<Summary>('cloud-workspace:trust-repository', checkout, head),
      owner.invoke<Summary>('cloud-workspace:trust-repository', checkout, head),
    ])
    expect(a.trusted).toMatchObject({ by: ownerSub, commitSha: head })
    expect(b.trusted).toEqual(a.trusted)
    expect(await viewer.invoke<boolean>('trust:check', checkout)).toBe(true)
    const record = JSON.parse(readFileSync(join(dirs.config, 'cloud-trust.json'), 'utf8'))
    expect(Object.keys(record.repositories)).toEqual([checkout])
    const trusted = await until('repository.trusted at the platform', () => platformEvents('repository.trusted'), e => e.length > 0)
    expect(trusted).toEqual([expect.objectContaining({ userId: ownerSub, data: { repository: REPO, path: checkout, commitSha: head } })])
    expect(owner.events.slice(pushes).some(e => e.channel === 'cloud-workspace:status-changed')).toBe(true)
    // The thread that waited starts (its model request is held, so it is Working)
    await until('the thread working', () => threadRequests, n => n > 0, 60_000)
    const state = await project()
    expect(state.folderTrusted).toBe(true)
    expect(state.threads[0]).toMatchObject({ running: true })
    expect(state.threads[0]!.sessionId).toBeTruthy()
    // It works in a worktree of the checkout, trusted with it
    expect(await viewer.invoke<boolean>('trust:check', state.threads[0]!.worktree!)).toBe(true)
    expect(events(runner.output(), 'trust.changed')).toContainEqual(expect.objectContaining({ action: 'trusted', repository: REPO, commitSha: head, sub: ownerSub }))
    // A second trust at the same HEAD sent no second event
    await owner.invoke('cloud-workspace:trust-repository', checkout, head)
    await Bun.sleep(500)
    expect(platformEvents('repository.trusted')).toHaveLength(1)
  }, 120_000)

  storyIt('a pushed hook change shows in changedSinceTrust after a sync, with a status push and an event', async () => {
    pushToFake(gh, { '.nexgile/hooks/pre.json': JSON.stringify({ name: 'Pre', trigger: 'promptSubmit', action: { type: 'shell', command: 'echo changed' } }), 'README.md': '# changed\n' }, 'change the hook')
    const pushes = owner.events.length
    await editor.invoke('cloud-workspace:sync-repositories')
    const s = await summary()
    expect(s.changedSinceTrust).toEqual(['.nexgile/hooks/pre.json'])
    const pushed = owner.events.slice(pushes).filter(e => e.channel === 'cloud-workspace:status-changed').map(e => e.args?.[0] as { repositories: Array<{ changedSinceTrust?: string[] }> })
    expect(pushed.some(p => p.repositories[0]?.changedSinceTrust?.includes('.nexgile/hooks/pre.json'))).toBe(true)
    const changed = await until('trust_files_changed at the platform', () => platformEvents('repository.trust_files_changed'), e => e.length > 0)
    expect(changed).toEqual([expect.objectContaining({ data: expect.objectContaining({ repository: REPO, files: ['.nexgile/hooks/pre.json'], fileCount: 1, truncated: false }) })])
    // Trust stays (flag only)
    expect(await viewer.invoke<boolean>('trust:check', checkout)).toBe(true)
  }, 60_000)

  storyIt('an editor untrusts: the working thread is paused within 5 s, its worktree is untrusted, a new thread stays Queued', async () => {
    const started = performance.now()
    const untrusted = await editor.invoke<Summary>('cloud-workspace:untrust-repository', checkout)
    expect(untrusted.trusted).toBeNull()
    const state = await until('the thread paused', project, s => s.threads[0]?.stopped?.reason === 'paused', 5_000)
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(state.pausedAt).toBeTruthy()
    expect(await viewer.invoke<boolean>('trust:check', checkout)).toBe(false)
    // Its worktree (in the config folder) follows the checkout
    const worktree = state.threads[0]!.worktree
    expect(worktree?.startsWith(join(dirs.config, 'worktrees'))).toBe(true)
    expect(await viewer.invoke<boolean>('trust:check', worktree!)).toBe(false)
    releaseThread()
    const untrustedEvents = await until('repository.untrusted at the platform', () => platformEvents('repository.untrusted'), e => e.length > 0)
    expect(untrustedEvents).toEqual([expect.objectContaining({ userId: editorSub, data: { repository: REPO, path: checkout, reason: 'taken_back' } })])
    // Resumed (from the window that runs the project), it takes messages again; a new thread waits for trust
    await owner.invoke('threads:setPaused', wsId, projectId, false)
    const second = await startThread('THREAD_TWO')
    await Bun.sleep(2_000)
    const after = await project()
    expect(after.folderTrusted).toBe(false)
    expect(after.threads.find(t => t.id === second.id)!.sessionId).toBeUndefined()
  }, 120_000)

  storyIt('a Bash command in Execute mode asks in the untrusted checkout and runs without asking once it is trusted', async () => {
    const session = await owner.invoke<{ id: string }>('sessions:create', wsId, { projectId, permissionMode: 'allow-all', llmConnection: 'fake-llm' })
    expect(await runTurn(session.id, 'TRUST_BASH_1 please')).toBeGreaterThan(0)
    expect(existsSync(join(checkout, 'trust-bash-1.txt'))).toBe(true)
    await owner.invoke('cloud-workspace:trust-repository', checkout, (await summary()).headSha)
    expect(await runTurn(session.id, 'TRUST_BASH_2 please')).toBe(0)
    expect(existsSync(join(checkout, 'trust-bash-2.txt'))).toBe(true)
  }, 180_000)

  storyIt('with cloud-trust.json deleted, the next start untrusts the checkout, logs trust.record_mismatch and reports it', async () => {
    expect(await viewer.invoke<boolean>('trust:check', checkout)).toBe(true)
    await closeAll()
    expect(await runner.stop()).toBe(0)
    rmSync(join(dirs.config, 'cloud-trust.json'))
    expect(trustedFolders()).toContain(checkout)
    runner = await start()
    await connectAll()
    expect(await viewer.invoke<boolean>('trust:check', checkout)).toBe(false)
    expect(events(runner.output(), 'trust.record_mismatch')).toContainEqual(expect.objectContaining({ repository: REPO, path: checkout, had: 'trusted-folders.json' }))
    expect(runner.output()).toMatch(/"level":"error"[^\n]*"event":"trust\.record_mismatch"/)
    const mismatch = await until('record_mismatch at the platform', () => platformEvents('repository.untrusted').filter(e => (e.data as { reason?: string }).reason === 'record_mismatch'), e => e.length > 0)
    expect(mismatch).toEqual([expect.objectContaining({ data: { repository: REPO, path: checkout, reason: 'record_mismatch' } })])
    expect(trustedFolders()).not.toContain(checkout)
  }, 180_000)
})
