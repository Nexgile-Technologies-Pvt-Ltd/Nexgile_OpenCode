/** MCH-9 (#2334): what the program takes from the platform, what it says to Docker, its certificates and what it knows of the machine. */
import { afterAll, describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MachineLoad } from '@nexgile/platform-client/schemas/own-machines'
import { confinementOf, tryOut } from '../src/confinement.ts'
import { withoutValues } from '../src/docker.ts'
import { dockerInfo, Load, memoryUsed, mostWatchers, processorTimes, watchersNeeded, type DockerInfo } from '../src/facts.ts'
import { variablesFor } from '../src/machine.ts'
import { RunnerCertificates } from '../src/tls.ts'
import { factsOf } from '../src/linux.ts'

const dir = mkdtempSync(join(tmpdir(), 'machine-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('what the platform may say to a runner', () => {
  const given = {
    TZ: 'UTC', NEXGILE_ENV: 'production', NEXGILE_WORKSPACE_ID: 'w', NEXGILE_PLATFORM_URL: 'http://platform.machine.internal:4101', GITHUB_API_URL: 'https://api.github.test',
    NEXGILE_EGRESS_ALLOWED_DOMAINS: 'git.example.test', NEXGILE_EGRESS_ONLY_LISTED: '1', NEXGILE_EGRESS_BROWSE_SECRET: 's',
  }
  test('its own variables go through', () => expect(variablesFor(given, false)).toEqual(given))
  test('what opens more of the network, names files of this machine or makes programs do other things stays out', () => {
    const not = {
      LD_PRELOAD: '/data/x.so', PATH: '/data', NODE_OPTIONS: '--require /data/x', HTTPS_PROXY: 'http://else.test', NO_PROXY: '*', DOCKER_HOST: 'tcp://x', BUN_CONFIG_FILE: 'x', nexgile_env: 'x',
      NEXGILE_EGRESS_PRIVATE_ALLOW: '10.0.0.0/8', NEXGILE_EGRESS_MACHINE_NETWORKS: '10.0.0.0/8', NEXGILE_EGRESS_MACHINE_ONLY: '', NEXGILE_EGRESS_UPSTREAM: 'http://else.test', NEXGILE_EGRESS_RELAYS: '22=host:22', NEXGILE_EGRESS_LIST_URL: 'http://x', NEXGILE_EGRESS_HERE: 'x',
      NEXGILE_RPC_TLS_CERT: '/x', NEXGILE_RPC_TLS_KEY: '/x', NEXGILE_RUNNER_CREDENTIAL_FILE: '/x', NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://x', NEXGILE_DEV_GIT: '1',
    }
    expect(variablesFor({ ...given, ...not }, false)).toEqual(given)
  })
})

test('no value of ours is an argument of docker, which everybody on the machine may read', () => {
  const { args, env } = withoutValues(['run', '-e', 'NEXGILE_EGRESS_UPSTREAM=http://me:s3cret@p.test\nx', '-e', 'TZ=UTC', '-e', 'NEXGILE_EMPTY=', 'image', 'NEXGILE_X=1'])
  expect(args).toEqual(['run', '-e', 'NEXGILE_EGRESS_UPSTREAM', '-e', 'TZ=UTC', '-e', 'NEXGILE_EMPTY', 'image', 'NEXGILE_X=1'])
  expect(env).toEqual({ NEXGILE_EGRESS_UPSTREAM: 'http://me:s3cret@p.test\nx', NEXGILE_EMPTY: '' })
})

describe("the runners' certificates", () => {
  const folder = join(dir, 'tls')
  const day = 86_400_000
  test('are for this machine alone, and trusted by it alone', () => {
    const now = Date.now()
    const mine = RunnerCertificates.in(folder, () => now)
    const { certificate, key } = mine.issue('0199b1c2-0000-7000-8000-000000000001')
    const leaf = new X509Certificate(certificate)
    const [authority] = mine.trusted.match(/-----BEGIN[\s\S]+?-----END CERTIFICATE-----/g)!.map((pem) => new X509Certificate(pem))
    expect(leaf.checkIP('127.0.0.1')).toBe('127.0.0.1')
    expect(leaf.checkIP('10.0.0.1')).toBeUndefined()
    expect(leaf.checkIssued(authority!) && leaf.verify(authority!.publicKey)).toBe(true)
    expect(leaf.ca).toBe(false)
    expect(key).toContain('PRIVATE KEY')
    expect(new X509Certificate(RunnerCertificates.in(join(dir, 'other')).issue('x').certificate).verify(authority!.publicKey)).toBe(false)
    // on Windows the rights of the folder count, which native.integration.ts tries
    if (process.platform !== 'win32') expect(statSync(join(folder, 'runners-ca.key')).mode & 0o777).toBe(0o600)
  })
  test('the authority stays over a start, and a new one comes while the old one still counts', () => {
    const before = readFileSync(join(folder, 'runners-ca.pem'), 'utf8')
    expect(RunnerCertificates.in(folder).trusted).toBe(before)
    const later = Date.now() + (5 * 365 - 100) * day
    const old = RunnerCertificates.in(folder, () => Date.now()).issue('one').certificate
    const next = RunnerCertificates.in(folder, () => later)
    const known = next.trusted.match(/-----BEGIN[\s\S]+?-----END CERTIFICATE-----/g)!.map((pem) => new X509Certificate(pem))
    expect(known).toHaveLength(2)
    expect(known.some((c) => new X509Certificate(old).verify(c.publicKey))).toBe(true)
    expect(new X509Certificate(next.issue('two').certificate).verify(known[0]!.publicKey)).toBe(true)
  })
})

describe('what the machine has', () => {
  const info = { NCPU: 32, MemTotal: 128 * 1024 ** 3, OperatingSystem: 'Debian GNU/Linux 13 (trixie)', OSType: 'linux', Architecture: 'x86_64', KernelVersion: '6.12.0', DockerRootDir: '/var/lib/docker', ServerVersion: '29.1.0', SecurityOptions: ['name=apparmor', 'name=seccomp,profile=builtin', 'name=cgroupns'] }
  const asked = (value: unknown, code = 0, stderr = '') => dockerInfo(async () => ({ code, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr }))
  test('is what Docker says of it', async () => {
    expect(await asked(info)).toEqual({ processors: 32, memoryMiB: 131_072, system: 'Debian GNU/Linux 13 (trixie)', architecture: 'x64', kernel: '6.12.0', folder: '/var/lib/docker', version: '29.1.0', hasAppArmor: true, hasSeccomp: true, oddUsers: null })
    expect((await asked({ ...info, Architecture: 'aarch64', SecurityOptions: ['name=seccomp', 'name=rootless'] })).oddUsers).toBe('rootless')
    expect((await asked({ ...info, SecurityOptions: null })).hasSeccomp).toBe(false)
  })
  test('a Docker that is not there, is too old or runs something else is said in words', async () => {
    await expect(asked('', 127)).rejects.toThrow('Install Docker')
    await expect(asked('', 1, 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.')).rejects.toThrow('Cannot connect')
    await expect(asked({ ...info, ServerVersion: '' })).rejects.toThrow('does not answer')
    await expect(asked({ ...info, ServerVersion: '20.10.24' })).rejects.toThrow('too old')
    await expect(asked({ ...info, OSType: 'windows' })).rejects.toThrow('Linux on x86-64')
    await expect(asked({ ...info, Architecture: 'riscv64' })).rejects.toThrow('Linux on x86-64')
  })
  test('is all of it for workspaces, or as much as its administrator gives', async () => {
    const all = await asked(info)
    const given = async (limits: Parameters<typeof factsOf>[2]) => (({ processors, memoryMiB }) => ({ processors, memoryMiB }))(factsOf(all, dir, limits, []))
    expect(await given({})).toEqual({ processors: 32, memoryMiB: 131_072 })
    expect(await given({ processors: 24, memoryGiB: 96 })).toEqual({ processors: 24, memoryMiB: 98_304 })
    // more than there is stays what there is
    expect(await given({ processors: 64, memoryGiB: 1_024 })).toEqual({ processors: 32, memoryMiB: 131_072 })
  })
  test('how busy it is', () => {
    expect(processorTimes('cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 1 1 1')).toEqual({ busy: 150, all: 1_000 })
    expect(processorTimes('nothing')).toBeNull()
    expect(memoryUsed('MemTotal:       1000 kB\nMemFree: 1 kB\nMemAvailable:    250 kB\n')).toBe(75)
    const load = new Load(['/nowhere', dir]).now()
    expect(MachineLoad.parse(load)).toEqual(load)
    expect(load.disk).toBeGreaterThan(0)
  })

  test('a machine with room for many workspaces says when Linux lets too few programs watch files', () => {
    const most = 128
    // 1, 3 and 7 medium workspaces
    for (const gib of [8, 16, 32]) expect(watchersNeeded(gib * 1024, most)).toBeNull()
    expect(watchersNeeded(64 * 1024, most)).toBe(512)
    expect(watchersNeeded(64 * 1024, 512)).toBeNull()
    expect(watchersNeeded(512 * 1024, 512)).toBe(2048)
    expect(watchersNeeded(64 * 1024, mostWatchers('/nowhere'))).toBeNull()
    if (process.platform === 'linux') expect(mostWatchers()).toBeGreaterThan(0)
  })
})

describe('how a runner is confined', () => {
  const docker = { kernel: '6.12.0' } as DockerInfo
  const settings = { folder: dir, isolation: 'container', runtime: 'io.containerd.kata.v2' } as const
  test('with the profile that our own have, from files that this program writes', () => {
    const { dockerArgs, runtime } = confinementOf(settings)
    const args = dockerArgs.join(' ')
    for (const one of ['--cap-drop', 'no-new-privileges', '--read-only', `seccomp=${join(dir, 'security', 'seccomp-runner.json')}`, 'apparmor=nexgile-runner']) expect([one, args.includes(one)]).toEqual([one, true])
    expect(runtime).toEqual([])
    expect(confinementOf({ ...settings, isolation: 'microvm' }).runtime).toEqual(['--runtime', 'io.containerd.kata.v2'])
    expect(JSON.parse(readFileSync(join(dir, 'security', 'seccomp-runner.json'), 'utf8')).defaultAction).toBe('SCMP_ACT_ERRNO')
  })
  test('a machine where that does not hold gets no work, and its administrator reads why', async () => {
    const container = confinementOf(settings)
    const microvm = confinementOf({ ...settings, isolation: 'microvm' })
    const tried = (answer: { code: number; stdout?: string; stderr?: string }, confinement = container) => tryOut(async () => ({ stdout: '', stderr: '', ...answer }), 'image', confinement, docker, dir)
    await tried({ code: 0, stdout: '6.12.0\n' })
    await tried({ code: 0, stdout: '6.1.62\n' }, microvm)
    await expect(tried({ code: 0, stdout: '6.12.0\n' }, microvm)).rejects.toThrow("this machine's own kernel")
    await expect(tried({ code: 125, stderr: 'docker: Error response from daemon: unknown or invalid runtime name: io.containerd.kata.v2' }, microvm)).rejects.toThrow('has no runtime "io.containerd.kata.v2"')
    await expect(tried({ code: 126, stderr: 'unable to apply apparmor profile: apparmor failed to apply profile' })).rejects.toThrow('load-apparmor.sh')
    await expect(tried({ code: 1, stderr: 'bwrap: No permissions to create new namespace' })).rejects.toThrow('sandbox for commands')
    await expect(tried({ code: 137 })).rejects.toThrow('exit 137')
  })
})
