/**
 * MCH-11 (#2336): runners without containers, on the system that this runs on and as whoever runs it: the same contracts as Docker's runners and snapshots, and what is
 * special here. The account of its own, the firewall and the service need a whole machine: `scripts/machine-walk.ts` tries them on Windows and macOS.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { contractSpec, runProviderContract } from '../../platform-api/src/modules/runners/provider-contract.ts'
import { runSnapshotContract } from '../../platform-api/src/modules/runners/volume-snapshots-contract.ts'
import { Doors } from '../src/doors.ts'
import type { Log } from '../src/log.ts'
import { REGION } from '../src/machine.ts'
import { Disks, DiskSnapshots } from '../src/native/disks.ts'
import { SameAccount } from '../src/native/account.ts'
import { LOG } from '../src/native/keeper.ts'
import { startKeeper } from '../src/native/native.ts'
import type { RunnerPackage } from '../src/native/packages.ts'
import { NativeRunners } from '../src/native/runners.ts'
import { foldersIn } from '../src/native/system.ts'
import { doorsIn, type Settings } from '../src/settings.ts'
import { RunnerCertificates } from '../src/tls.ts'

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'nm-')))
afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 20 }))
const quiet: Log = { info() {}, warn() {} }
const settings = { folder, file: '', server: 'https://app.example.test', labels: [], limits: {}, network: { reach: [] }, updates: { automatic: true, from: '02:00', to: '05:00', releaseKeys: [] }, system: 'macos' } as unknown as Settings

const REPO = resolve(import.meta.dir, '../../..')
const IMAGE = `sha256:${'1'.repeat(64)}`
/** The made-up runner behind the real gateway. */
function packageWith(id: string): RunnerPackage | null {
  if (id !== IMAGE) return null
  const app = join(folder, 'app')
  const source = join(app, 'apps/cloud-runner/src')
  if (!existsSync(source)) {
    mkdirSync(source, { recursive: true })
    copyFileSync(join(import.meta.dir, 'fixtures-runner.ts'), join(source, 'index.ts'))
    symlinkSync(join(REPO, 'apps/cloud-runner/src/egress-gateway.ts'), join(source, 'egress-gateway.ts'))
  }
  return { id, bun: process.execPath, app, node: null, helpers: join(REPO, 'infra/runner/bin'), resources: join(REPO, 'packages/agent-resources'), browsers: null, gh: null, programs: null }
}

const account = new SameAccount()
const disks = new Disks(folder, account)
const doors = new Doors(doorsIn(folder), { begin: () => null, log: quiet }, 'port')
const certificates = RunnerCertificates.in(join(folder, 'tls'))
const made = () => new NativeRunners({ folder, system: null, settings, proxy: null, trusted: null, account, disks, doors, certificates, packageOf: packageWith, startKeeper: (at) => startKeeper(at, account, [process.execPath, join(REPO, 'apps/own-machine/src/main.ts')]) })
const runners = made()
afterAll(async () => {
  for (const { providerRef } of await runners.listManaged()) await runners.delete(providerRef)
  doors.stop()
})

const diskOf = async (ref: string): Promise<string> => foldersIn(folder).disk((await runners.listManaged()).find((r) => r.providerRef === ref)!.workspaceId)
runProviderContract('native', async () => ({
  provider: runners,
  image: IMAGE,
  runningWithinMs: 20_000,
  volume: {
    write: async (ref, path, text) => void writeFileSync(join(await diskOf(ref), 'workspace', path), text),
    read: async (ref, path) => readFileSync(join(await diskOf(ref), 'workspace', path), 'utf8'),
  },
}), { timeoutMs: 60_000 })

const at = (volumeRef: string, path = '') => join(foldersIn(folder).disk(disks.workspaceOf(volumeRef)!), path)
const snapshots = new DiskSnapshots(folder, disks)
runSnapshotContract('native', async () => ({
  snapshots,
  createVolume: async (workspace) => ((await disks.ensure(workspace)), `nexgile-ws-${workspace.workspaceId}`),
  deleteVolume: async (ref) => disks.remove(disks.workspaceOf(ref)!),
  async writeFile(ref, path, bytes) {
    mkdirSync(dirname(at(ref, path)), { recursive: true })
    writeFileSync(at(ref, path), bytes)
  },
  readFile: async (ref, path) => (existsSync(at(ref, path)) ? new Uint8Array(readFileSync(at(ref, path))) : null),
  region: REGION,
  otherRegion: 'elsewhere',
  crossRegionCopy: 'never' as const,
}), { timeoutMs: 60_000 })

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function until(what: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  for (const end = performance.now() + ms; !(await what()); await Bun.sleep(50)) if (performance.now() > end) throw new Error('it did not come')
}

describe('a runner without a container', () => {
  const spec = contractSpec(IMAGE)
  spec.env.NEXGILE_ENV = 'production'
  let ref = ''
  const ask = async <T>(path: string): Promise<T> => (await fetch(new URL(path, (await runners.status(ref)).endpoint!.healthUrl))).json() as Promise<T>
  beforeAll(async () => {
    ref = (await runners.create(spec)).providerRef
    await runners.start(ref)
    await until(async () => {
      const url = (await runners.status(ref)).endpoint?.healthUrl
      return !!url && (await fetch(url).catch(() => null))?.status === 200
    })
  }, 40_000)

  test('works on its own disk, with nothing of this program in its environment', async () => {
    process.env.NEXGILE_SECRET_OF_THE_MACHINE = 'x'
    const { env, tokenLength } = await ask<{ env: Record<string, string>; tokenLength: number }>('/env')
    const disk = foldersIn(folder).disk(spec.workspaceId)
    expect(env).toMatchObject({ NEXGILE_RUNNER_DATA_DIR: disk, HOME: join(disk, 'home'), TMPDIR: join(disk, 'tmp'), NEXGILE_WORKSPACE_ROOT: join(disk, 'workspace'), NEXGILE_RUNNER_MODE: 'platform', NEXGILE_SANDBOX_REQUIRED: '1', NO_PROXY: 'localhost,127.0.0.1,::1' })
    expect(env.HTTPS_PROXY).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(env.NEXGILE_PLATFORM_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(Object.keys(env).filter((name) => /SECRET|PASSWORD|BROWSE/.test(name))).toEqual([])
    expect(tokenLength).toBe(spec.bootstrapToken.length)
    expect(JSON.stringify(env)).not.toContain(spec.bootstrapToken)
  })

  test('a socket in its home folder is short enough for macOS, also with the folder of an installed program', () => {
    const { disk } = foldersIn('/opt/nexgile-machine')
    expect(join(disk(spec.workspaceId), 'home/.nexgile/git.sock').length).toBeLessThan(100)
  })

  test('the network goes through its gateway, which refuses what nobody allowed', async () => {
    expect(await ask('/fetch?url=http://not-allowed.example.test/')).toMatchObject({ status: 403 })
  })

  test('the door leads to this program, and finds it again when the program starts anew', async () => {
    const { env } = await ask<{ env: Record<string, string> }>('/env')
    // nobody has the platform's side of it in this test: the door answers that by itself
    const before = await ask<{ status?: number }>(`/fetch?url=${encodeURIComponent(`${env.NEXGILE_PLATFORM_URL}/internal/v1/runner/x`)}`)
    expect(before.status).toBe(503)
    doors.close(spec.workspaceId)
    expect(await ask(`/fetch?url=${encodeURIComponent(`${env.NEXGILE_PLATFORM_URL}/x`)}`)).toHaveProperty('error')
    doors.open(spec.workspaceId)
    expect(await ask<{ status?: number }>(`/fetch?url=${encodeURIComponent(`${env.NEXGILE_PLATFORM_URL}/internal/v1/runner/x`)}`)).toMatchObject({ status: 503 })
  })

  test('another start of this program finds it, and its port speaks with the certificate of this machine', async () => {
    const again = made()
    expect(await again.listManaged()).toContainEqual({ providerRef: ref, workspaceId: spec.workspaceId, runnerInstanceId: spec.runnerInstanceId })
    const { phase, endpoint } = await again.status(ref)
    expect(phase).toBe('running')
    const res = await fetch(endpoint!.rpcUrl.replace(/^wss/, 'https'), { tls: { ca: certificates.trusted } } as RequestInit)
    expect(await res.text()).toBe('rpc')
    await expect(fetch(endpoint!.rpcUrl.replace(/^wss/, 'https'))).rejects.toThrow()
  })

  test('its token is gone once it works, and nobody else may read the folder of its keeper', async () => {
    await runners.onRunning(ref)
    expect(existsSync(foldersIn(folder).given(spec.runnerInstanceId))).toBe(false)
    if (process.platform !== 'win32') expect(statSync(foldersIn(folder).runners).mode & 0o777).toBe(0o700)
    expect(readFileSync(join(foldersIn(folder).runner(spec.runnerInstanceId), LOG), 'utf8')).toContain('the runner began')
    for (const name of readdirSync(foldersIn(folder).runner(spec.runnerInstanceId))) expect(readFileSync(join(foldersIn(folder).runner(spec.runnerInstanceId), name), 'utf8')).not.toContain(spec.bootstrapToken)
  })

  test('a stop ends what it started too, also when it does not listen', async () => {
    const { pid } = await ask<{ pid: number }>('/env')
    const { pid: child } = await ask<{ pid: number }>('/child')
    await fetch(new URL('/deaf', (await runners.status(ref)).endpoint!.healthUrl))
    expect([pid, child].map(isAlive)).toEqual([true, true])
    await runners.stop(ref, { graceSeconds: 1 })
    await until(() => ![pid, child].some(isAlive), 5_000)
    expect(await runners.status(ref)).toMatchObject({ phase: 'failed', exitCode: 137 })
  }, 30_000)

  test('a wake starts a new one on the same disk, and one that ends by itself says with which code', async () => {
    const next = { ...contractSpec(IMAGE, spec), env: spec.env }
    ref = (await runners.wake(ref, next)).providerRef
    await until(async () => (await fetch((await runners.status(ref)).endpoint?.healthUrl ?? 'http://127.0.0.1:1').catch(() => null))?.status === 200)
    expect((await runners.listManaged()).filter((r) => r.workspaceId === spec.workspaceId)).toHaveLength(1)
    await fetch(new URL('/die?code=75', (await runners.status(ref)).endpoint!.healthUrl))
    await until(async () => (await runners.status(ref)).phase === 'failed')
    expect(await runners.status(ref)).toMatchObject({ phase: 'failed', exitCode: 75 })
  }, 40_000)

  test('a keeper that is killed takes the runner with it, and the machine says that it failed', async () => {
    const next = { ...contractSpec(IMAGE, spec), env: spec.env }
    ref = (await runners.wake(ref, next)).providerRef
    await until(async () => (await fetch((await runners.status(ref)).endpoint?.healthUrl ?? 'http://127.0.0.1:1').catch(() => null))?.status === 200)
    const { pid } = await ask<{ pid: number }>('/env')
    const keeper = (JSON.parse(readFileSync(join(foldersIn(folder).runner(next.runnerInstanceId), 'keeper.json'), 'utf8')) as { pid: number }).pid
    process.kill(keeper, 'SIGKILL')
    await until(() => !isAlive(pid), 10_000)
    expect(await runners.status(ref)).toMatchObject({ phase: 'failed', exitCode: 137 })
  }, 40_000)
})

describe('disks', () => {
  const [a, orgId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  test('an id that is none is no path', async () => {
    for (const odd of ['../../etc', 'x', '', `${a}/..`]) expect(disks.workspaceOf(`nexgile-ws-${odd}`)).toBeNull()
    await expect(disks.ensure({ workspaceId: '../x', orgId })).rejects.toThrow('not an id')
  })
  test('two workspaces whose folder would have the same name do not get the same one', async () => {
    const twin = `${a.slice(0, 9)}0000-7000-8000-0000${a.slice(-8)}`
    expect(foldersIn(folder).disk(twin)).toBe(foldersIn(folder).disk(a))
    await disks.ensure({ workspaceId: a, orgId })
    await expect(disks.ensure({ workspaceId: twin, orgId })).rejects.toThrow('of another workspace')
    expect(() => disks.remove(twin)).toThrow('of another workspace')
    expect(existsSync(foldersIn(folder).disk(a))).toBe(true)
  })
  test('links, empty folders and the rights of files come back from a snapshot, and a link is not followed', async () => {
    const disk = foldersIn(folder).disk(a)
    mkdirSync(join(disk, 'empty'))
    writeFileSync(join(disk, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
    writeFileSync(join(folder, 'outside'), 'of the machine')
    if (process.platform !== 'win32') symlinkSync(join(folder, 'outside'), join(disk, 'link'))
    const s = await snapshots.snapshotVolume(`nexgile-ws-${a}`, 'manual', { 'nexgile:workspace-id': a, 'nexgile:org-id': orgId, 'nexgile:reason': 'manual' })
    const to = Bun.randomUUIDv7()
    await snapshots.restoreVolume(s, { workspaceId: to })
    const back = foldersIn(folder).disk(to)
    expect(statSync(join(back, 'empty')).isDirectory()).toBe(true)
    if (process.platform !== 'win32') {
      expect(statSync(join(back, 'run.sh')).mode & 0o777).toBe(0o755)
      expect(readdirSync(back, { withFileTypes: true }).find((e) => e.name === 'link')!.isSymbolicLink()).toBe(true)
    }
    // what a broken off one left is gone after the next start
    mkdirSync(join(foldersIn(folder).snapshots, 'snap-00000000-0000-0000-0000-000000000000', 'files'), { recursive: true })
    snapshots.sweep()
    expect(existsSync(join(foldersIn(folder).snapshots, 'snap-00000000-0000-0000-0000-000000000000'))).toBe(false)
    expect(await snapshots.listSnapshots(`nexgile-ws-${a}`)).toEqual([s])
  })
})
