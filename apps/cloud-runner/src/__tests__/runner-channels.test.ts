/**
 * RUN-10 on a running runner: the real runner in `platform` mode against the fake platform, with
 * tokens for each role, through the real WsRpcServer and the real channel guard.
 *
 * Covers the acceptance criteria that need a runner: a normal result for an editor, CHANNEL_NOT_FOUND
 * for a channel the runner has no handler for, NOT_OFFERED_IN_CLOUD for a core channel the table does
 * not offer, FORBIDDEN_ROLE by the table's `minRole` (sessions:sendMessage, LLM_Connection:save and
 * the three settings of the issue), file:readUserAttachment's refusals, the path confinement, `#url`'s
 * address checks and the composer's editor role (follow-up), the
 * trash for `modes:delete`, each capability caller with and without the web app's capabilities, and a
 * flood of unknown channel names.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, isRoot } from './helpers/run-as.ts'
import { runnerDirs, seedEngineWorkspace, spawnRunner, writeVolumeIdentity, type RunnerProcess, runnerEvents } from './helpers/runner-process.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

/** Lines of one log event, parsed. */
/** The values of every `event` line of the runner's JSON output (RUN-12). */
function events(output: string, event: string): Array<Record<string, unknown>> {
  return runnerEvents(output, event)
}

/** The answer's error code, or null for a result. */
async function codeOf(conn: RpcConn, channel: string, ...args: unknown[]): Promise<string | null> {
  const answer = await conn.request(channel, ...args)
  return answer.error?.code ?? null
}

/** The web app's capabilities (CLOUD_CLIENT_CAPABILITIES with providedBy 'web'), answering as its host does. */
function webCapabilities(seen: Array<{ channel: string; args: unknown[] }>, pick: string[] = []) {
  const record = (channel: string, answer: unknown) => (...args: unknown[]) => {
    seen.push({ channel, args })
    return answer
  }
  return {
    'client:openExternal': record('client:openExternal', undefined),
    'client:openPath': record('client:openPath', {}),
    'client:showItemInFolder': record('client:showItemInFolder', undefined),
    'client:confirmDialog': record('client:confirmDialog', { response: 1 }),
    'client:openFileDialog': record('client:openFileDialog', pick.length ? { canceled: false, filePaths: pick } : { canceled: true, filePaths: [] }),
  }
}

describe.skipIf(!platformModeRunnable)('the channel table on a running runner', () => {
  let platform: FakePlatform
  let runner: RunnerProcess
  let wsId: string
  let wsRoot: string
  let owner: RpcConn
  let editor: RpcConn
  let viewer: RpcConn
  const dirs = runnerDirs()
  const uploads = () => join(wsRoot, '.nexgile', 'uploads')
  const today = () => new Date().toISOString().slice(0, 10)

  const connect = async (role: 'owner' | 'editor' | 'viewer', capabilities?: Record<string, (...a: unknown[]) => unknown>) => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role }), { workspaceId: wsId, ...(capabilities ? { capabilities } : {}) })
    await conn.invoke<unknown>('window:switchWorkspace', wsId)
    return conn
  }

  beforeAll(async () => {
    // The engine workspace exists before the runner starts, as RUN-03 will make it.
    const ws = seedEngineWorkspace(dirs)
    wsId = ws.id
    wsRoot = ws.rootPath
    // A mode defined by an agent file, for modes:delete
    mkdirSync(join(dirs.config, 'agents'), { recursive: true })
    writeFileSync(join(dirs.config, 'agents', 'helper.md'), '---\nslug: helper\nname: Helper\nroleDefinition: Helps.\ngroups: [read]\n---\nBody.\n')
    // An upload (as WEB-02's file:uploadToWorkspace will write it), and links out of the uploads folder
    mkdirSync(join(uploads(), 'u1'), { recursive: true })
    writeFileSync(join(uploads(), 'u1', 'notes.txt'), 'uploaded notes')
    symlinkSync(dirs.config, join(uploads(), 'config-link'))
    mkdirSync(dirs.home, { recursive: true })
    writeFileSync(join(dirs.home, '.gitconfig'), '[credential]\n\thelper = store\n')

    // The test folders are under the system's temporary folder, which the confinement allows; the
    // runner gets its own, as on a runner, where /tmp is not where /data is.
    const runnerTmp = join(dirs.root, 'tmp')
    mkdirSync(runnerTmp, { recursive: true })

    platform = await startFakePlatform()
    // The folders were filled before the first start, so the volume names its workspace as a first start would (RUN-04)
    writeVolumeIdentity(dirs, platform.workspaceId)
    const credential = join(dirs.root, 'secrets', 'runner-credential')
    platform.writeCredentialFile(credential)
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        NEXGILE_ENV: 'test',
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credential,
        TMPDIR: runnerTmp,
      },
    })
    await runner.waitReady(30_000)
    ;[owner, editor, viewer] = await Promise.all([connect('owner'), connect('editor'), connect('viewer')])
  }, 60_000)

  afterAll(async () => {
    for (const c of [owner, editor, viewer]) await c?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
  })

  it('sees the one engine workspace', async () => {
    const workspaces = await viewer.invoke<Array<{ id: string }>>('workspaces:get')
    expect(workspaces.map(w => w.id)).toEqual([wsId])
  })

  it('an editor gets the normal result of an offered channel; a viewer may read it', async () => {
    const session = await editor.invoke<{ id: string }>('sessions:create', wsId, {})
    expect(session.id).toBeTruthy()
    const sessions = await viewer.invoke<Array<{ id: string }>>('sessions:get', wsId)
    expect(sessions.map(s => s.id)).toContain(session.id)
  })

  it('sessions:sendMessage: a viewer gets FORBIDDEN_ROLE, an editor is accepted', async () => {
    const session = await editor.invoke<{ id: string }>('sessions:create', wsId, {})
    const refused = await viewer.request('sessions:sendMessage', session.id, 'hello')
    expect(refused.error).toEqual({ code: 'FORBIDDEN_ROLE', message: 'sessions:sendMessage needs the editor role in this workspace' })
    // No AI connection is set up here, so the turn itself fails later; the call is accepted
    expect(await codeOf(editor, 'sessions:sendMessage', session.id, 'hello')).not.toBe('FORBIDDEN_ROLE')
  })

  it('LLM_Connection:save: the owner succeeds, an editor gets FORBIDDEN_ROLE', async () => {
    const connection = { slug: 'run10-test', name: 'RUN-10 test', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() }
    expect(await codeOf(editor, 'LLM_Connection:save', connection)).toBe('FORBIDDEN_ROLE')
    const saved = await owner.invoke<{ success: boolean; error?: string }>('LLM_Connection:save', connection)
    expect(saved).toMatchObject({ success: true })
    expect((await viewer.invoke<Array<{ slug: string }>>('LLM_Connection:list')).map(c => c.slug)).toContain('run10-test')
    expect(await codeOf(editor, 'LLM_Connection:delete', 'run10-test')).toBe('FORBIDDEN_ROLE')
    // The owner's delete runs (the only connection cannot be deleted, as on the desktop)
    expect(await owner.invoke<unknown>('LLM_Connection:delete', 'run10-test')).toMatchObject({ success: false, code: 'cannotDeleteOnlyProfile' })
  })

  it('window:openWorkspace (no handler on the runner) answers CHANNEL_NOT_FOUND', async () => {
    expect((await owner.request('window:openWorkspace', wsId)).error?.code).toBe('CHANNEL_NOT_FOUND')
  })

  it('skills:openFinder (core handles it, the table says none) answers NOT_OFFERED_IN_CLOUD, even to the owner', async () => {
    expect((await owner.request('skills:openFinder', wsId, 'some-skill')).error).toEqual({ code: 'NOT_OFFERED_IN_CLOUD', message: 'skills:openFinder is not offered in the cloud' })
    // A planned channel core already handles is refused the same way
    expect(await codeOf(owner, 'workspaces:create', '/tmp/x', 'x')).toBe('NOT_OFFERED_IN_CLOUD')
    await runner.waitForEvent('rpc.refused', f => f.channel === 'skills:openFinder', 3_000)
  })

  it('owner and viewer get what the table\'s minRole gives for the three settings of the issue', async () => {
    expect(await codeOf(viewer, 'theme:setWorkspaceColorTheme', wsId, 'nord')).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(owner, 'theme:setWorkspaceColorTheme', wsId, null)).toBeNull()
    expect(await codeOf(viewer, 'appearance:setRichToolDescriptions', false)).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(owner, 'appearance:setRichToolDescriptions', false)).toBeNull()
    expect(await viewer.invoke<unknown>('appearance:getRichToolDescriptions')).toBe(false)
    expect(await codeOf(owner, 'appearance:setRichToolDescriptions', true)).toBeNull()
    // window:switchWorkspace is viewer: it binds the tab's pushes, it changes nothing for others
    expect(await codeOf(viewer, 'window:switchWorkspace', wsId)).toBeNull()
    expect(await codeOf(owner, 'window:switchWorkspace', wsId)).toBeNull()
  })

  it('logs each refusal once per client and channel, with code and sub, never the arguments', async () => {
    // The viewer is refused this channel once first: the settings test may have done it before this test, or
    // not yet (`bun test --randomize`, DSK-13)
    await codeOf(viewer, 'theme:setWorkspaceColorTheme', wsId, 'argument-text-123')
    await Bun.sleep(100)
    const before = events(runner.output(), 'rpc.refused').filter(e => e.channel === 'theme:setWorkspaceColorTheme').length
    await codeOf(viewer, 'theme:setWorkspaceColorTheme', wsId, 'argument-text-123')
    await codeOf(viewer, 'theme:setWorkspaceColorTheme', wsId, 'argument-text-123')
    await Bun.sleep(100)
    const lines = events(runner.output(), 'rpc.refused').filter(e => e.channel === 'theme:setWorkspaceColorTheme')
    expect(lines.length).toBe(before) // the viewer was refused this channel already above
    expect(lines[0]).toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(typeof lines[0]!.sub).toBe('string')
    expect(runner.output()).not.toContain('argument-text-123')
  })

  it('modes:delete moves the mode\'s agent file into <config>/.trash/<day>/', async () => {
    const listed = await viewer.invoke<{ customModes: Array<{ slug: string }> }>('modes:list', wsId)
    expect(listed.customModes.map(m => m.slug)).toContain('helper')
    expect(await codeOf(editor, 'modes:delete', wsId, undefined, 'helper')).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(owner, 'modes:delete', wsId, undefined, 'helper')).toBeNull()
    expect(existsSync(join(dirs.config, 'agents', 'helper.md'))).toBe(false)
    const day = join(dirs.config, '.trash', today())
    expect(readdirSync(day)).toEqual(['helper.md'])
    expect(readFileSync(join(day, 'helper.md'), 'utf8')).toContain('slug: helper')
    expect(events(runner.output(), 'runner.trash').at(-1)).toEqual({ name: 'helper.md', day: today() })
  })

  it('confines the path channels to the workspace\'s folders', async () => {
    const inside = join(wsRoot, 'inside.txt')
    writeFileSync(inside, 'inside')
    expect(await viewer.invoke<unknown>('file:read', inside)).toBe('inside')
    for (const [channel, path] of [
      ['file:read', join(dirs.home, '.gitconfig')],
      ['file:read', '~/.gitconfig'],
      ['file:exists', join(dirs.config, 'config.json')],
      ['fs:listDirectory', dirs.home],
      ['workbench:readTextFile', '/proc/self/environ'],
      ['shell:openFile', join(dirs.config, 'config.json')],
      ['git:getBranch', dirs.config],
      ['sourceControl:status', dirs.home],
      ['designSystem:get', dirs.home],
    ] as const) {
      const answer = await viewer.request(channel, path)
      expect(answer.error?.message ?? JSON.stringify(answer.result), `${channel} ${path}`).toContain('outside the workspace\'s folders')
    }
    // Git would show an untracked file's text; the composer's #folder reads a folder's files; a Library
    // copy would make a file readable; a settings folder outside: all refused with the same words
    for (const [conn, channel, ...args] of [
      [editor, 'sourceControl:init', dirs.config],
      [viewer, 'sourceControl:fileDiff', dirs.config, 'config.json', false],
      [editor, 'chatContext:resolve', { sessionId: 'none', provider: 'folder', argument: dirs.config }],
      [editor, 'chatContext:resolve', { sessionId: 'none', provider: 'folder', argument: '.' }],
      [editor, 'chatContext:suggest', { provider: 'folder', workingDirectory: dirs.home, query: '' }],
      [editor, 'projects:libraryAddFiles', wsId, 'any-project', [join(dirs.config, 'config.json')]],
      [editor, 'projects:libraryReplace', wsId, 'any-project', 'lib_any', join(dirs.config, 'config.json')],
      [editor, 'projects:uploadAsset', wsId, 'any-project', { filename: 'c.json', sourcePath: join(dirs.config, 'config.json') }],
      [editor, 'projects:create', wsId, { name: 'Copied settings', assets: [{ filename: 'c.json', sourcePath: join(dirs.config, 'config.json') }] }],
      [viewer, 'modes:list', wsId, dirs.home],
      [viewer, 'hooks:list', wsId, dirs.config],
      [editor, 'artifacts:export', wsId, { id: 'any', format: 'md', destination: 'folder', folder: dirs.home }],
      [editor, 'artifacts:importShared', wsId, { path: join(dirs.config, 'config.json') }],
    ] as Array<[RpcConn, string, ...unknown[]]>) {
      const answer = await conn.request(channel, ...args)
      expect(answer.error?.message ?? JSON.stringify(answer.result), channel).toContain('outside the workspace\'s folders')
    }
    expect(existsSync(join(dirs.config, '.git'))).toBe(false)
    // Inside the workspace these answer as on the desktop
    expect(await codeOf(editor, 'chatContext:resolve', { sessionId: 'none', provider: 'folder', argument: wsRoot })).toBeNull()
    expect(await codeOf(viewer, 'modes:list', wsId, wsRoot)).toBeNull()
    expect(await codeOf(viewer, 'sourceControl:status', wsRoot)).toBeNull()
    expect(events(runner.output(), 'rpc.path_refused').map(f => f.channel)).toContain('file:read')
    expect(runner.output()).not.toContain('.gitconfig')
  })

  it('the composer\'s context needs the editor role, and #url fetches public addresses only', async () => {
    // A viewer cannot send a message, so it has no use for the composer's #tokens (dev111's finding on RUN-10)
    expect(await codeOf(viewer, 'chatContext:resolve', { provider: 'url', argument: runner.healthUrl + '/ready' })).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(viewer, 'chatContext:suggest', { provider: 'folder', workingDirectory: wsRoot, query: '' })).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(viewer, 'chatContext:status', { provider: 'folder', workingDirectory: wsRoot })).toBeNull()
    expect(await codeOf(editor, 'chatContext:suggest', { provider: 'folder', workingDirectory: wsRoot, query: '' })).toBeNull()

    // A loopback service that redirects to another path of itself, as a metadata endpoint would answer
    const meta = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: req => new URL(req.url).pathname === '/r'
        ? new Response(null, { status: 302, headers: { location: '/meta' } })
        : Response.json({ AccessKeyId: 'FAKE-INTERNAL-ONLY' }),
    })
    try {
      const before = events(runner.output(), 'rpc.url_refused').length
      for (const argument of [
        `${runner.healthUrl}/ready`,
        platform.jwksUrl,
        `http://127.0.0.1:${meta.port}/r`,
        `http://localhost:${meta.port}/meta`,
        `http://[::1]:${meta.port}/meta`,
        `http://0x7f000001:${meta.port}/meta`,
        'http://169.254.169.254/latest/meta-data/',
      ]) {
        const answer = await editor.invoke<{ ok: boolean; error?: string; item?: unknown }>('chatContext:resolve', { provider: 'url', argument })
        expect(answer.ok, argument).toBe(false)
        expect(answer.error, argument).toContain('in the cloud, #url fetches public web pages only')
        expect(JSON.stringify(answer), argument).not.toContain('FAKE-INTERNAL-ONLY')
        expect(JSON.stringify(answer), argument).not.toContain('"keys"')
      }
      // The runner's log lines reach the test through a pipe: wait for all seven
      let refused: Array<Record<string, unknown>> = []
      for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(50)) {
        refused = events(runner.output(), 'rpc.url_refused').slice(before)
        if (refused.length >= 7) break
      }
      expect(refused).toHaveLength(7)
      // 127.0.0.1 is also the fake platform's host, so those are refused by name (direct_host) first
      for (const e of refused) expect(['private_address', 'local_name', 'direct_host']).toContain(e.reason as string)
      expect(refused.some(e => e.reason === 'local_name')).toBe(true)
      expect(refused.every(e => typeof e.sub === 'string')).toBe(true)
      expect(runner.output()).not.toContain('169.254.169.254')
    } finally {
      meta.stop(true)
    }
  })

  it('a client without the capabilities gets CAPABILITY_UNAVAILABLE from each caller of one', async () => {
    const file = join(wsRoot, 'inside.txt')
    for (const [channel, ...args] of [
      ['shell:openUrl', 'https://example.com/'],
      ['shell:openFile', file],
      ['shell:showInFolder', file],
      ['file:openDialog'],
      ['modes:import', wsId, undefined, 'global'],
      ['artifacts:openSharedFile', wsId],
      ['auth:showDeleteSessionConfirmation', 'A chat'],
    ] as Array<[string, ...unknown[]]>) {
      const answer = await owner.request(channel, ...args)
      expect(answer.error?.code, channel).toBe('CAPABILITY_UNAVAILABLE')
    }
  })

  it('a client with the web app\'s capabilities gets each caller\'s result', async () => {
    const seen: Array<{ channel: string; args: unknown[] }> = []
    const file = join(wsRoot, 'inside.txt')
    const tab = await connect('owner', webCapabilities(seen, [join(uploads(), 'u1', 'notes.txt')]))
    expect(await codeOf(tab, 'shell:openUrl', 'https://example.com/')).toBeNull()
    expect(await codeOf(tab, 'shell:openFile', file)).toBeNull()
    expect(await codeOf(tab, 'shell:showInFolder', file)).toBeNull()
    expect(await tab.invoke<unknown>('file:openDialog')).toEqual([join(uploads(), 'u1', 'notes.txt')])
    expect(await tab.invoke<unknown>('auth:showDeleteSessionConfirmation', 'A chat')).toBe(true)
    // The picked file is no shared artifact: the call answers, naming the file's problem
    const opened = await tab.invoke<Array<{ file: string; error?: string }>>('artifacts:openSharedFile', wsId)
    expect(opened).toHaveLength(1)
    expect(opened[0]!.error).toBeTruthy()
    expect(seen.map(s => s.channel)).toEqual(['client:openExternal', 'client:openPath', 'client:showItemInFolder', 'client:openFileDialog', 'client:confirmDialog', 'client:openFileDialog'])
    expect(seen[0]!.args).toEqual(['https://example.com/'])
    await tab.close()
  })

  it('a flood of unknown channel names answers CHANNEL_NOT_FOUND and leaves no refusal lines', async () => {
    const before = events(runner.output(), 'rpc.refused').length
    const flood = await connect('viewer')
    for (let batch = 0; batch < 20; batch++) {
      const answers = await Promise.all(Array.from({ length: 1_000 }, (_, i) => flood.request(`made-up:channel${batch}x${i}`)))
      expect(answers.every(a => a.error?.code === 'CHANNEL_NOT_FOUND')).toBe(true)
    }
    expect(events(runner.output(), 'rpc.refused').length).toBe(before)
    expect((await fetch(`${runner.healthUrl}/ready`)).status).toBe(200)
    await flood.close()
  }, 60_000)

  it('file:readUserAttachment reads an upload and answers null for everything else', async () => {
    const credentials = join(dirs.config, 'credentials.enc')
    // The store made as the owner makes it, with a key for the save test's connection: a file written here
    // locks the cloud store (RUN-04), and the runner stays not ready for the tests that run after this one
    // (`bun test --randomize`, DSK-13)
    if (!existsSync(credentials)) {
      expect(await owner.invoke<unknown>('LLM_Connection:save', { slug: 'run10-test', name: 'RUN-10 test', providerType: 'anthropic', authType: 'api_key', createdAt: Date.now() })).toMatchObject({ success: true })
      expect(await owner.invoke<unknown>('settings:setupLlmConnection', { slug: 'run10-test', credential: `run10-attachment-${randomUUID()}` })).toEqual({ success: true })
    }
    expect(existsSync(credentials)).toBe(true)
    const upload = await editor.invoke<{ name?: string } | null>('file:readUserAttachment', join(uploads(), 'u1', 'notes.txt'))
    expect(upload?.name).toBe('notes.txt')
    for (const path of ['/proc/self/environ', credentials, join(uploads(), 'config-link', 'credentials.enc'), join(dirs.home, '.gitconfig'), uploads()]) {
      expect(await editor.invoke<unknown>('file:readUserAttachment', path), path).toBeNull()
    }
    expect(await codeOf(viewer, 'file:readUserAttachment', join(uploads(), 'u1', 'notes.txt'))).toBe('FORBIDDEN_ROLE')
    const refusals = events(runner.output(), 'rpc.path_refused').filter(e => e.channel === 'file:readUserAttachment')
    expect(refusals).toHaveLength(5)
    expect(runner.output()).not.toContain('credentials.enc')
    expect(runner.output()).not.toContain('/proc/self/environ')
  })
})
