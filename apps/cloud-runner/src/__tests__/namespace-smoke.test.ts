/**
 * RUN-10 step 9: every area the cloud table offers on the runner answers (parity with the desktop).
 *
 * The static part checks `namespace-smoke-calls.ts` against the table: every namespace with an
 * available runner invoke has calls, each call is an offered channel of its namespace, there is a
 * viewer read where the namespace has one, and a write where it has writes (or a reason in
 * `NO_WRITE_SMOKE`). The running part starts the runner in `platform` mode against the fake platform,
 * with one connection per role that answers the web app's capabilities, and runs each namespace's
 * calls with the channel's `minRole`. Any error answer fails it, and so does `{ success: false }`,
 * except a `startsChromium` call answered "The browser did not start" where the sealed Chromium's sandbox
 * cannot start for the runner's user (printed; see `SmokeCall.startsChromium`), and a `startsPty` call answered
 * "The terminal is not available" where the pty host cannot start (printed; see `SmokeCall.startsPty`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEALED_BROWSER_DID_NOT_START } from '@nexgile/browser-host'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS, type CloudChannelEntry, type CloudRole } from '@nexgile/shared/protocol/cloud-availability'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, isRoot } from './helpers/run-as.ts'
import { runnerDirs, seedEngineWorkspace, spawnRunner, writeVolumeIdentity, type RunnerProcess } from './helpers/runner-process.ts'
import { NO_WRITE_SMOKE, SMOKE_CALLS, type SmokeFixture } from './namespace-smoke-calls.ts'

const CALLS_FILE = 'apps/cloud-runner/src/__tests__/namespace-smoke-calls.ts'
/** How the pty host's start failures begin (`terminal/pty-host-client.ts`). */
const TERMINAL_NOT_AVAILABLE = 'The terminal is not available'

/** The runner's available invoke channels of each `RPC_CHANNELS` namespace, with their entries. */
function offeredByNamespace(table: Readonly<Record<string, CloudChannelEntry>> = CLOUD_CHANNELS): Map<string, Map<string, CloudChannelEntry>> {
  const out = new Map<string, Map<string, CloudChannelEntry>>()
  for (const [namespace, channels] of Object.entries(RPC_CHANNELS as unknown as Record<string, Record<string, unknown>>)) {
    for (const channel of Object.values(channels)) {
      if (typeof channel !== 'string') continue
      const entry = table[channel]
      if (!entry || entry.host !== 'runner' || entry.status !== 'available' || entry.kind !== 'invoke' || !entry.minRole) continue
      if (!out.has(namespace)) out.set(namespace, new Map())
      out.get(namespace)!.set(channel, entry)
    }
  }
  return out
}

/** What is wrong with the smoke calls for this table, one line each (empty when nothing is). */
function smokeCallProblems(table: Readonly<Record<string, CloudChannelEntry>> = CLOUD_CHANNELS): string[] {
  const problems: string[] = []
  const offered = offeredByNamespace(table)
  for (const [namespace, channels] of offered) {
    const calls = SMOKE_CALLS[namespace] ?? []
    if (calls.length === 0) {
      problems.push(`Add a smoke call for ${namespace} in ${CALLS_FILE}`)
      continue
    }
    for (const call of calls) {
      if (!channels.has(call.channel)) problems.push(`${namespace}: ${call.channel} is not an available runner invoke of this namespace`)
    }
    const roles = calls.map(c => channels.get(c.channel)?.minRole).filter((r): r is CloudRole => !!r)
    const entries = [...channels.values()]
    if (entries.some(e => e.minRole === 'viewer') && !roles.includes('viewer')) problems.push(`${namespace}: add a read a viewer may make`)
    const hasWrites = entries.some(e => e.minRole !== 'viewer')
    const writes = roles.some(r => r !== 'viewer')
    if (hasWrites && !writes && !NO_WRITE_SMOKE[namespace]) problems.push(`${namespace}: add a write, or say why there is none in NO_WRITE_SMOKE`)
    if (writes && NO_WRITE_SMOKE[namespace]) problems.push(`${namespace}: has a write call, so take it out of NO_WRITE_SMOKE`)
    if (!hasWrites && NO_WRITE_SMOKE[namespace]) problems.push(`${namespace}: has no writes, so take it out of NO_WRITE_SMOKE`)
  }
  for (const namespace of new Set([...Object.keys(SMOKE_CALLS), ...Object.keys(NO_WRITE_SMOKE)])) {
    if (!offered.has(namespace)) problems.push(`${namespace}: no available runner invoke in the table, so it has no smoke calls`)
  }
  return problems
}

describe('the smoke calls cover every offered namespace', () => {
  it('has calls for each namespace with an available runner invoke, by the rules of the file', () => {
    expect(smokeCallProblems()).toEqual([])
  })

  it('fails for a namespace that gains an available entry and has no call', () => {
    // A namespace the table offers nothing of today: make one of its channels available
    const offered = offeredByNamespace()
    const [namespace, channels] = Object.entries(RPC_CHANNELS as unknown as Record<string, Record<string, unknown>>)
      .find(([ns, chs]) => !offered.has(ns) && Object.values(chs).some(c => typeof c === 'string' && CLOUD_CHANNELS[c]?.kind === 'invoke'))!
    const channel = Object.values(channels).find(c => typeof c === 'string' && CLOUD_CHANNELS[c]?.kind === 'invoke') as string
    const table = { ...CLOUD_CHANNELS, [channel]: { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'test' } as CloudChannelEntry }
    expect(smokeCallProblems(table)).toContain(`Add a smoke call for ${namespace} in ${CALLS_FILE}`)
  })

  it('fails for a namespace that gains a write and has neither a write call nor a reason', () => {
    // `server` has reads only; an editor channel there needs a write call or a reason
    const table = { ...CLOUD_CHANNELS, 'server:getHealth': { ...CLOUD_CHANNELS['server:getHealth']!, minRole: 'editor' } as CloudChannelEntry }
    expect(smokeCallProblems(table)).toEqual(['server: add a write, or say why there is none in NO_WRITE_SMOKE'])
  })

  it('fails for a call that is not an offered channel of its namespace', () => {
    const table = { ...CLOUD_CHANNELS, 'system:versions': { ...CLOUD_CHANNELS['system:versions']!, status: 'planned', issue: 'RUN-15' } as CloudChannelEntry }
    expect(smokeCallProblems(table)).toContain('system: system:versions is not an available runner invoke of this namespace')
  })

  it('counts', () => {
    const offered = offeredByNamespace()
    const calls = Object.values(SMOKE_CALLS).flat()
    expect(offered.size).toBe(Object.keys(SMOKE_CALLS).length)
    expect(offered.size).toBeGreaterThanOrEqual(58)
    expect(calls.length).toBeGreaterThan(offered.size)
  })
})

// Platform mode starts only where it can make itself non-dumpable (prctl): the Linux runner image
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

/** The web app's capabilities, answering as its host does. */
const WEB_CAPABILITIES: Record<string, (...args: unknown[]) => unknown> = {
  'client:openExternal': () => undefined,
  'client:openPath': () => ({}),
  'client:showItemInFolder': () => undefined,
  'client:confirmDialog': () => ({ response: 1 }),
  'client:openFileDialog': () => ({ canceled: true, filePaths: [] }),
}

function git(cwd: string, ...args: string[]): void {
  const out = Bun.spawnSync(['git', '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (out.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${out.stderr.toString()}`)
}

describe.skipIf(!platformModeRunnable)('each offered namespace answers on a running runner', () => {
  let platform: FakePlatform
  let runner: RunnerProcess
  const conns = new Map<CloudRole, RpcConn>()
  const fx = {} as SmokeFixture
  const dirs = runnerDirs()

  beforeAll(async () => {
    const ws = seedEngineWorkspace(dirs)
    fx.wsId = ws.id
    fx.root = ws.rootPath
    fx.repo = join(fx.root, 'repo')
    mkdirSync(fx.repo, { recursive: true })
    writeFileSync(join(fx.repo, 'README.md'), '# Smoke\n')
    git(fx.repo, 'init', '-q')
    git(fx.repo, 'add', '.')
    git(fx.repo, 'commit', '-q', '-m', 'First')
    writeFileSync(join(fx.root, 'notes.md'), 'Notes\n')
    // A design system of the folder's own, for designSystem:edit
    mkdirSync(join(fx.root, '.nexgile', 'design-system'), { recursive: true })
    writeFileSync(join(fx.root, '.nexgile', 'design-system', 'tokens.json'), JSON.stringify({ themes: { light: { primary: '#0F766E' } } }))
    writeFileSync(join(fx.root, '.nexgile', 'design-system', 'design-system.json'), '{}')
    fx.upload = join(fx.root, '.nexgile', 'uploads', 'u1', 'brief.txt')
    mkdirSync(join(fx.root, '.nexgile', 'uploads', 'u1'), { recursive: true })
    writeFileSync(fx.upload, 'An uploaded brief')
    mkdirSync(dirs.home, { recursive: true })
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
    for (const role of ['viewer', 'editor', 'owner'] as const) {
      const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role }), { workspaceId: fx.wsId, capabilities: WEB_CAPABILITIES })
      await conn.invoke<unknown>('window:switchWorkspace', fx.wsId)
      conns.set(role, conn)
    }
    const editor = conns.get('editor')!
    fx.sessionId = (await editor.invoke<{ id: string }>('sessions:create', fx.wsId, {})).id
    const project = await editor.invoke<{ id: string; slug: string }>('projects:create', fx.wsId, { name: 'Smoke project' })
    fx.projectId = project.id
    fx.projectSlug = project.slug
    fx.pageSlug = (await editor.invoke<{ slug: string }>('pages:create', fx.wsId, { name: 'Smoke page' })).slug
    const artifact = (type: string, content: string) =>
      editor.invoke<{ id: string }>('artifacts:create', fx.wsId, { type, name: `Smoke ${type}`, description: 'For the smoke test', icon: type === 'sheet' ? 'table' : 'doc', content })
    fx.docId = (await artifact('doc', '# Smoke\n\nA line.\n')).id
    fx.sheetId = (await artifact('sheet', JSON.stringify({ sheets: [{ name: 'Sheet1', cells: { A1: { v: 'Item' }, B1: { v: 3 } } }] }))).id
  }, 90_000)

  afterAll(async () => {
    for (const c of conns.values()) await c.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
  })

  for (const [namespace, calls] of Object.entries(SMOKE_CALLS)) {
    it(namespace, async () => {
      const earlier: unknown[] = []
      for (const call of calls) {
        const role = CLOUD_CHANNELS[call.channel]!.minRole!
        const answer = await conns.get(role)!.request(call.channel, ...(call.args?.(fx, earlier) ?? []))
        if (call.startsPty && answer.error?.message.startsWith(TERMINAL_NOT_AVAILABLE)) {
          console.log(`[cloud-runner] namespace smoke: ${call.channel} reached the runner's terminals, but their pty host did not start for the runner's user here (${answer.error.message.split('\n')[0]}); terminal.integration.test.ts and the image's terminal smoke open shells for real.`)
          earlier.push(null)
          continue
        }
        if (call.startsChromium && answer.error?.message.startsWith(SEALED_BROWSER_DID_NOT_START)) {
          console.log(`[cloud-runner] namespace smoke: ${call.channel} reached the runner's sealed pages, but their Chromium did not start for the runner's user here (${answer.error.message.split('\n')[0]}); artifacts.test.ts prints through the handler, and the image's artifacts smoke on the runner.`)
          earlier.push(null)
          continue
        }
        expect(answer.error ? `${call.channel} as ${role}: ${answer.error.code}: ${answer.error.message}` : null).toBeNull()
        // A handler that answers its failure as a value ({ success: false, error }) failed too
        const failed = (answer.result as { success?: unknown } | null)?.success === false
        expect(failed ? `${call.channel} as ${role}: ${JSON.stringify(answer.result)}` : null).toBeNull()
        // A print is a PDF ("%PDF-" is "JVBERi0" in base64)
        if (call.channel === RPC_CHANNELS.export.PRINT_HTML_TO_PDF) expect((answer.result as { base64: string }).base64.startsWith('JVBERi0')).toBe(true)
        // A shell opened in the session's folder
        if (call.channel === RPC_CHANNELS.terminal.OPEN) expect(answer.result).toMatchObject({ terminalId: fx.sessionId, kind: 'shell', running: true })
        earlier.push(answer.result)
      }
    }, 30_000)
  }
})
