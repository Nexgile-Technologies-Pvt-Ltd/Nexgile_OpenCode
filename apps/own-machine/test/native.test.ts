/**
 * MCH-11 (#2336): runners without containers, on the system that this runs on and as whoever runs it: the same contracts as Docker's runners and snapshots, and what is
 * special here. With an account of its own where a whole computer is free for it (`NEXGILE_TEST_THIS_MACHINE=1`, as root, on Windows as the system itself: ../scripts/ci.ts). The service, the firewall and the real
 * runner: apps/platform-api/src/modules/own-machines/__tests__/native.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { NO_PROGRAM_OF_THE_FOLDER_ENV } from '@nexgile/shared/sandbox/own-system'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { MACHINE_PLATFORM_URL } from '../../platform-api/src/modules/own-machines/wire/messages.ts'
import { contractSpec, runProviderContract } from '../../platform-api/src/modules/runners/provider-contract.ts'
import { runSnapshotContract } from '../../platform-api/src/modules/runners/volume-snapshots-contract.ts'
import { Doors } from '../src/doors.ts'
import type { Log } from '../src/log.ts'
import { REGION } from '../src/machine.ts'
import { Disks, DiskSnapshots, hasEachFolder } from '../src/native/disks.ts'
import { familyOf, leftTo, straysOf } from '../src/native/tree.ts'
import { SameAccount } from '../src/native/account.ts'
import { LOG, startFileIn, worksBeside } from '../src/native/keeper.ts'
import { accountFor, closeFolder, removeNative, startKeeper } from '../src/native/native.ts'
import { packageIn } from '../src/native/packages.ts'
import { NativeRunners } from '../src/native/runners.ts'
import { foldersIn, systemHere, type NativeSystem } from '../src/native/system.ts'
import { doorsIn, type Settings } from '../src/settings.ts'
import { RunnerCertificates } from '../src/tls.ts'
import { isWindows, shortFolder, wordsOfRunners } from './folders.ts'
import { stubPackage } from './stub-package.ts'

const folder = shortFolder('nm-')
const quiet: Log = { info() {}, warn() {} }
const settings = { folder, file: '', server: 'https://app.example.test', labels: [], limits: {}, network: { reach: [], windows: [], macos: [] }, updates: { automatic: true, from: '02:00', to: '05:00', releaseKeys: [] }, system: 'macos' } as unknown as Settings

const REPO = resolve(import.meta.dir, '../../..')
const IMAGE = `sha256:${'1'.repeat(64)}`
/** Where a whole computer is free for it (`.github/workflows/machine-systems.yml`), the same with an account of its own, as an administrator. */
const isWhole = process.env.NEXGILE_TEST_THIS_MACHINE === '1' && systemHere() !== 'linux'
const account = isWhole ? await accountFor({ folder }, systemHere() as NativeSystem) : new SameAccount()
if (isWhole) {
  await closeFolder(folder, systemHere() as NativeSystem)
  await account.ready()
}
const PACKAGE = join(foldersIn(folder).packages, 'stub')
mkdirSync(PACKAGE, { recursive: true })
await stubPackage(PACKAGE, 'alone')
const packageWith = (id: string) => (id === IMAGE ? { ...packageIn(PACKAGE, id), node: null, browsers: null, gh: null } : null)

const disks = new Disks(folder, account)
const doors = new Doors(doorsIn(folder), { begin: () => null, log: quiet }, 'port')
const certificates = RunnerCertificates.in(join(folder, 'tls'))
const made = (system = isWhole ? (systemHere() as NativeSystem) : null) => new NativeRunners({ folder, system, settings, proxy: null, trusted: null, account, disks, doors, certificates, packageOf: packageWith, startKeeper: (at) => startKeeper(at, account, [process.execPath, join(REPO, 'apps/own-machine/src/main.ts')]) })
const runners = made()
/** What each runner and its keeper said, kept over the end of both: nobody can look at a computer of GitHub afterwards. */
const said = new Map<string, string>()
const listening = process.env.CI ? setInterval(() => wordsOfRunners(foldersIn(folder).runners).forEach((words, name) => said.set(name, words)), 500) : undefined
afterAll(async () => {
  clearInterval(listening)
  for (const [name, words] of said) console.log(`[native] ${name}\n${words}`)
  for (const { providerRef } of await runners.listManaged()) await runners.delete(providerRef)
  doors.stop()
  await removeFolder(folder, 20_000)
  if (isWhole) await removeNative({ folder }, systemHere() as NativeSystem)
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

/** Where everything that the account leaves behind ends with the last workspace: a Mac with the account. */
const endsAll = isWhole && systemHere() === 'macos'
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
    const { env: given, tokenLength } = await ask<{ env: Record<string, string>; tokenLength: number }>('/env')
    // On Windows HTTPS_PROXY and https_proxy are one variable, which has the name that came first.
    const env: Record<string, string> = isWindows ? { ...given, ...Object.fromEntries(Object.entries(given).map(([name, value]) => [name.toUpperCase(), value])) } : given
    const disk = foldersIn(folder).disk(spec.workspaceId)
    expect(env).toMatchObject({ NEXGILE_RUNNER_DATA_DIR: disk, HOME: join(disk, 'home'), TMPDIR: join(disk, 'tmp'), NEXGILE_WORKSPACE_ROOT: join(disk, 'workspace'), NEXGILE_RUNNER_MODE: 'platform', NEXGILE_SANDBOX_REQUIRED: '1', NO_PROXY: 'localhost,127.0.0.1,::1' })
    expect(env.HTTPS_PROXY).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    // as in a container: the address that the platform gives its keys, imported code and its Git server, which a runner takes for the platform's own
    expect(env.NEXGILE_PLATFORM_URL).toBe(MACHINE_PLATFORM_URL)
    // but for what the computer gives every program on it
    expect(Object.keys(env).filter((name) => /SECRET|PASSWORD|BROWSE/.test(name) && !(isWindows && process.env[name] !== undefined))).toEqual([])
    expect(tokenLength).toBe(spec.bootstrapToken.length)
    expect(JSON.stringify(env)).not.toContain(spec.bootstrapToken)
  })

  test('a socket in its home folder is short enough for macOS, also with the folder of an installed program', () => {
    const { disk } = foldersIn('/opt/nexgile-machine')
    expect(join(disk(spec.workspaceId), 'home/.nexgile/git.sock').length).toBeLessThan(100)
  })

  test('asks for a token of Git at a socket in its home folder, and on Windows, which has none in folders, at a pipe that it names itself', async () => {
    for (const system of ['windows', 'macos'] as const) {
      const other = contractSpec(IMAGE)
      const { providerRef } = await made(system).create(other)
      const { env } = startFileIn(foldersIn(folder).runner(other.runnerInstanceId))!.runner
      await runners.delete(providerRef)
      expect<unknown>([system, env.NEXGILE_GIT_CREDENTIAL_SOCKET]).toEqual([system, system === 'macos' ? join(env.HOME!, '.nexgile', 'git.sock') : undefined])
    }
  })

  test('the runner calls no program of a folder that it works in, which Windows would take before the one of PATH', async () => {
    for (const system of ['windows', 'macos'] as const) {
      const other = contractSpec(IMAGE)
      const { providerRef } = await made(system).create(other)
      const { env } = startFileIn(foldersIn(folder).runner(other.runnerInstanceId))!.runner
      await runners.delete(providerRef)
      expect<unknown>([system, env[NO_PROGRAM_OF_THE_FOLDER_ENV]]).toEqual([system, system === 'windows' ? '1' : undefined])
    }
    if (!isWindows) return
    // A repository with a git.exe of its own, which is another program: without the variable Windows takes that one
    const repository = join(folder, 'with-a-git')
    mkdirSync(repository)
    copyFileSync(`${process.env.SystemRoot}\\System32\\hostname.exe`, join(repository, 'git.exe'))
    const said = (more: Record<string, string>) => {
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== NO_PROGRAM_OF_THE_FOLDER_ENV.toLowerCase()))
      const asked = `const { spawnSync } = require('node:child_process'); console.log(Bun.spawnSync(['git', '--version'], { cwd: ${JSON.stringify(repository)} }).stdout + spawnSync('git', ['--version'], { cwd: ${JSON.stringify(repository)} }).stdout)`
      return Bun.spawnSync([process.execPath, '-e', asked], { env: { ...env, ...more } }).stdout.toString()
    }
    expect(said({})).not.toMatch(/git version/)
    expect(said({ [NO_PROGRAM_OF_THE_FOLDER_ENV]: '1' }).match(/git version/g)).toHaveLength(2)
  })

  test('the network goes through its gateway, which refuses what nobody allowed', async () => {
    expect(await ask('/fetch?url=http://not-allowed.example.test/')).toMatchObject({ status: 403 })
  })

  test('the door leads to this program, and finds it again when the program starts anew', async () => {
    const ofPlatform = (path: string) => ask<{ status: number; text: string }>(`/fetch?url=${encodeURIComponent(MACHINE_PLATFORM_URL + path)}`)
    // nobody has the platform's side of it in this test: the door answers that by itself
    const answered = { status: 503, text: expect.stringContaining('no connection to Nexgile') }
    for (const path of ['/internal/v1/runner/x', '/internal/v1/jwks.json', '/api/v1/git/x.git/info/refs']) expect<unknown>([path, await ofPlatform(path)]).toEqual([path, answered])
    // the name leads there and nowhere else
    expect(await ask(`/fetch?url=${encodeURIComponent(`http://${new URL(MACHINE_PLATFORM_URL).hostname}:80/`)}`)).toMatchObject({ status: 403 })
    doors.close(spec.workspaceId)
    expect(await ofPlatform('/internal/v1/runner/x')).toMatchObject({ status: 502 })
    doors.open(spec.workspaceId)
    expect(await ofPlatform('/internal/v1/runner/x')).toEqual(answered)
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

  test('while another workspace works, a program outside of the disk that macOS says nothing about stays; it ends when this one starts alone', async () => {
    const answers = async (of: string) => (await fetch((await runners.status(of)).endpoint?.healthUrl ?? 'http://127.0.0.1:1').catch(() => null))?.status === 200
    const mine = foldersIn(folder).runner(spec.runnerInstanceId)
    const beside = contractSpec(IMAGE)
    const other = (await runners.create(beside)).providerRef
    await runners.start(other)
    await until(() => answers(other))
    expect(await worksBeside(mine)).toBe(true)
    const left = endsAll ? [(await ask<{ pid: number }>('/stray')).pid] : []
    await runners.stop(ref, { graceSeconds: 5 })
    expect(left.every(isAlive)).toBe(true)
    // those of the tests before, too
    for (const r of await runners.listManaged()) if (r.providerRef !== ref) await runners.delete(r.providerRef)
    expect(await worksBeside(mine)).toBe(false)
    ref = (await runners.wake(ref, { ...contractSpec(IMAGE, spec), env: spec.env })).providerRef
    await until(() => answers(ref))
    expect(left.some(isAlive)).toBe(false)
  }, 60_000)

  test('a stop ends what it started too, also when it does not listen', async () => {
    const { pid } = await ask<{ pid: number }>('/env')
    const { pid: child } = await ask<{ pid: number }>('/child')
    const left = endsAll ? [(await ask<{ pid: number }>('/stray')).pid] : []
    await fetch(new URL('/deaf', (await runners.status(ref)).endpoint!.healthUrl))
    expect([pid, child, ...left].every(isAlive)).toBe(true)
    await runners.stop(ref, { graceSeconds: 1 })
    await until(() => ![pid, child, ...left].some(isAlive), 5_000)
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

  test('ten starts at once make one runner, and a keeper whose place another one took ends by itself', async () => {
    const next = { ...contractSpec(IMAGE, spec), env: spec.env }
    ref = (await runners.create(next)).providerRef
    await Promise.all(Array.from({ length: 10 }, () => runners.start(ref)))
    await until(async () => (await fetch((await runners.status(ref)).endpoint?.healthUrl ?? 'http://127.0.0.1:1').catch(() => null))?.status === 200)
    const { pid } = await ask<{ pid: number }>('/env')
    const at = join(foldersIn(folder).runner(next.runnerInstanceId), 'keeper.json')
    // as a program that was killed between the start of a keeper and its first word, and starts another
    const first = JSON.parse(readFileSync(at, 'utf8')) as { pid: number }
    rmSync(at)
    await runners.start(ref)
    await until(() => !isAlive(pid) && !isAlive(first.pid), 10_000)
    await until(async () => (await fetch((await runners.status(ref)).endpoint?.healthUrl ?? 'http://127.0.0.1:1').catch(() => null))?.status === 200)
    expect((JSON.parse(readFileSync(at, 'utf8')) as { pid: number }).pid).not.toBe(first.pid)
  }, 40_000)

  test('a keeper that is killed takes the runner with it, and the machine says that it failed; what was left behind ends when the runner is deleted', async () => {
    const next = { ...contractSpec(IMAGE, spec), env: spec.env }
    ref = (await runners.wake(ref, next)).providerRef
    await until(async () => (await fetch((await runners.status(ref)).endpoint?.healthUrl ?? 'http://127.0.0.1:1').catch(() => null))?.status === 200)
    const { pid } = await ask<{ pid: number }>('/env')
    const keeper = (JSON.parse(readFileSync(join(foldersIn(folder).runner(next.runnerInstanceId), 'keeper.json'), 'utf8')) as { pid: number }).pid
    const left = endsAll ? [(await ask<{ pid: number }>('/stray')).pid] : []
    process.kill(keeper, 'SIGKILL')
    await until(() => !isAlive(pid), 10_000)
    expect(await runners.status(ref)).toMatchObject({ phase: 'failed', exitCode: 137 })
    expect(left.every(isAlive)).toBe(true)
    await runners.delete(ref)
    expect(left.some(isAlive)).toBe(false)
    expect(await runners.status(ref)).toEqual({ phase: 'absent' })
  }, 40_000)
})

describe('disks', () => {
  test('what came back from a snapshot has each of its folders, and none of them is a link (`robocopy` does not say so)', async () => {
    const [from, to] = [join(folder, 'whole'), join(folder, 'came')]
    for (const at of [from, to]) mkdirSync(join(at, 'a', 'b', 'c'), { recursive: true })
    writeFileSync(join(from, 'a', 'file'), '')
    expect(await hasEachFolder(from, to)).toBe(true)
    mkdirSync(join(from, 'a', 'b', 'd'))
    expect(await hasEachFolder(from, to)).toBe(false)
    // a whole folder behind a link counts as little as one that is not there
    symlinkSync(from, join(to, 'a', 'b', 'd'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(await hasEachFolder(from, to)).toBe(false)
  })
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

describe('who belongs to a program', () => {
  test('its children, theirs, and everybody in their groups; whoever is gone is not ended', () => {
    const ps = '  10 1 10\n  11 10 10\n  12 11 12\n  13 1 12\n  20 1 20\n  21 20 20\nPID odd line\n'
    expect(familyOf(10, ps).sort()).toEqual([10, 11, 12, 13])
    expect(familyOf(99, ps)).toEqual([])
  })
  test('what it left behind stands in its disk, or was started with the folders of its workspace; that of another workspace is not its own', () => {
    const disk = '/opt/nexgile-machine/w/0199b1c2aabbccdd'
    const standing = `p100\nfcwd\nn${disk}/workspace/shop\np101\nfcwd\nn/\np102\nfcwd\nn${disk}x/workspace\np103\nfcwd\nn${disk}\n`
    const started = `  200 node server.js NEXGILE_RUNNER_DATA_DIR=${disk} LANG=C\n  201 node server.js NEXGILE_RUNNER_DATA_DIR=${disk}x LANG=C\n  202 npm start HOME=${disk}/home PATH=/bin\n  203 vi ${disk}/home/notes\n`
    expect(straysOf(disk, standing, started).sort()).toEqual([100, 103, 200, 202])
  })
  test('on a Mac with no other workspace: whose own parent ended, and what is below; not a runner under its keeper, not what the machine asks for, and nobody else', () => {
    const ps = [
      '    1     0     0', '  100     1     0', //  the machine
      '  200   100     0', '  201   200   561', '  202   201   561', //  a keeper, its runner and a command of it
      '  203   200     1', //  its gateway
      '  210   100   561', //  what the machine asks for as the account
      '  300     1   561', '  301   300   561', '  302   301   561', //  left behind, with two below
      '  303     1  5610', '  304     1     0', '  305   304   561', //  somebody else's, and a child of the system itself
      '  306     1   561', //  what macOS started for the account
      '  307   999   561', // its parent ended while the list was made
      `${process.pid}     1   561`, 'PID odd line',
    ].join('\n')
    expect(leftTo(561, ps)).toEqual([300, 301, 302, 306])
    expect(leftTo(562, ps)).toEqual([])
    // no list of a system has a circle; one would not hold this up
    expect(leftTo(561, '  400   401   561\n  401   400   561\n')).toEqual([])
  })
})
