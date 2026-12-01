/**
 * RUN-09's profile for the Docker provider's runners (docker-security.ts): the exact arguments from this checkout's
 * profile.json, the refusal of anything weaker, the folder checks, `providerFor` and `runnerSpec` giving every runner
 * the profile, and the AppArmor error. No Docker daemon is needed. `infra/runner/security/__tests__/
 * docker-provider.test.ts` checks the arguments equal RUN-09's own `dockerRunArgs()` and starts a runner with them.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_RUNNER_DOCKER_SECURITY_DIR, loadConfig, TEST_MASTER_KEY } from '../../../config.ts'
import { runnerSpec } from '../env.ts'
import { providerFor } from '../index.ts'
import { FakeRunnerProvider } from './fake.ts'
import type { RunnerProvider } from '../provider.ts'
import type { WorkspaceRow } from '../store.ts'
import { APPARMOR_NOT_LOADED, containerName, DockerError, dockerCreateArgs, DockerRunnerProvider } from './docker.ts'
import { dockerSecurityFromProfile, loadDockerRunnerSecurity, tmpfsSize, type DockerProfileShape } from './docker-security.ts'

const dir = mkdtempSync(join(tmpdir(), 'docker-security-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const SECCOMP = join(DEFAULT_RUNNER_DOCKER_SECURITY_DIR, 'seccomp-runner.json')
const PROFILE = JSON.parse(readFileSync(join(DEFAULT_RUNNER_DOCKER_SECURITY_DIR, 'profile.json'), 'utf8')) as DockerProfileShape

/** What RUN-09's profile.json says today, as Docker arguments, written out. */
const EXPECTED = [
  '--user', '10001:10001',
  '--read-only',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--security-opt', `seccomp=${SECCOMP}`,
  '--security-opt', 'apparmor=nexgile-runner',
  '--security-opt', 'systempaths=unconfined',
  '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g',
  '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
  '--ipc', 'private',
]

const BASE = { DATABASE_URL: 'postgres://u:p@localhost:5432/db', PLATFORM_MASTER_KEY: TEST_MASTER_KEY }
const WS = '01970000-0000-7000-8000-000000000001'

function workspace(): WorkspaceRow {
  return { id: WS, orgId: '01970000-0000-7000-8000-0000000000aa', resourceClass: 'small', timeZone: 'UTC', idleStopMinutes: 30, kind: 'interactive', specProjectId: null } as unknown as WorkspaceRow
}
const ctx = () => ({ workspace: workspace(), orgSlug: 'acme', orgEgressHosts: [], workspaceEgressHosts: [], runnerInstanceId: '01970000-0000-7000-8000-0000000000cc' })

describe("RUN-09's profile as Docker arguments", () => {
  test("this checkout's folder gives exactly RUN-09's arguments, frozen", () => {
    const security = loadDockerRunnerSecurity(DEFAULT_RUNNER_DOCKER_SECURITY_DIR)
    expect(security).toEqual({ profile: 'runner', dockerArgs: EXPECTED })
    expect(Object.isFrozen(security.dockerArgs)).toBe(true)
  })

  test('a profile weaker than RUN-09 asks for is refused, naming each field', () => {
    const cases: Array<[string, Partial<DockerProfileShape>]> = [
      ['user', { user: { uid: 0, gid: 0, runAsNonRoot: false } }],
      ['user', { user: { uid: 10001, gid: 10001, runAsNonRoot: false } }],
      ['user', { user: { uid: 999, gid: 10001, runAsNonRoot: true } }],
      ['user', { user: { uid: 10001.5, gid: 10001, runAsNonRoot: true } }],
      ['rootFilesystem', { rootFilesystem: 'read-write' }],
      ['capabilities', { capabilities: { drop: ['NET_RAW'], add: [] } }],
      ['capabilities', { capabilities: { drop: ['ALL'], add: ['SYS_ADMIN'] } }],
      ['noNewPrivileges', { noNewPrivileges: false }],
      ['privileged', { privileged: true }],
      ['host namespaces', { hostNetwork: true }],
      ['host namespaces', { hostPID: true }],
      ['host namespaces', { hostIPC: true }],
      ['ipc', { ipc: 'host' }],
      ['ipc', { ipc: 'shareable' }],
      ['procMount', { procMount: 'default' }],
      ['seccomp', { seccomp: { file: '../../etc/seccomp.json' } }],
      ['seccomp', { seccomp: { file: 'unconfined' } }],
      ['apparmor', { apparmor: { profile: 'unconfined --privileged' } }],
      ['apparmor', { apparmor: { profile: '' } }],
    ]
    for (const [field, change] of cases) {
      let message = 'accepted'
      try {
        dockerSecurityFromProfile({ ...PROFILE, ...change }, SECCOMP)
      } catch (err) {
        message = (err as Error).message
      }
      expect([JSON.stringify(change), message]).toEqual([JSON.stringify(change), expect.stringContaining(`weaker than the Docker provider allows: ${field}`)])
    }
  })

  test('tmpfs mounts: only /tmp and /run/nexgile, always nosuid and nodev, a size, no other option', () => {
    const tmp = PROFILE.tmpfs[0]!
    for (const bad of [
      { ...tmp, path: '/data' },
      { ...tmp, path: '/etc' },
      { ...tmp, options: ['rw', 'exec', 'nodev'] },
      { ...tmp, options: ['rw', 'exec', 'nosuid'] },
      { ...tmp, options: ['rw', 'exec', 'nosuid', 'nodev', 'suid'] },
      { ...tmp, options: ['rw', 'nosuid', 'nodev', 'mode=1777,uid=0'] },
      { ...tmp, sizeBytes: 0 },
      { ...tmp, sizeBytes: 1.5 },
      { ...tmp, uid: -1 },
    ]) {
      expect(() => dockerSecurityFromProfile({ ...PROFILE, tmpfs: [bad] }, SECCOMP)).toThrow('weaker than the Docker provider allows: tmpfs')
    }
  })

  test('the seccomp file is an absolute path without a line break', () => {
    expect(() => dockerSecurityFromProfile(PROFILE, 'seccomp-runner.json')).toThrow('absolute path')
    expect(() => dockerSecurityFromProfile(PROFILE, '/x/seccomp.json\n--privileged')).toThrow('absolute path')
    // The folder's own path, whatever the OS writes it as (C:\… on Windows)
    expect(dockerSecurityFromProfile(PROFILE, SECCOMP)).toContain(`seccomp=${SECCOMP}`)
  })

  test("tmpfs sizes are written as Docker reads them (RUN-09's tmpfsSize)", () => {
    expect([1024 ** 3, 1024 ** 2, 512 * 1024, 1000, 3 * 1024 ** 3].map(tmpfsSize)).toEqual(['1g', '1m', '512k', '1000', '3g'])
  })
})

describe('loadDockerRunnerSecurity: the folder', () => {
  function folder(name: string, files: Record<string, string | null> = {}): string {
    const d = join(dir, name)
    mkdirSync(d)
    for (const f of ['profile.json', 'seccomp-runner.json']) if (!(f in files)) copyFileSync(join(DEFAULT_RUNNER_DOCKER_SECURITY_DIR, f), join(d, f))
    for (const [f, text] of Object.entries(files)) if (text !== null) writeFileSync(join(d, f), text)
    return d
  }

  test('a copy of the folder elsewhere works, and its own seccomp file is passed', () => {
    const d = folder('copy')
    expect(loadDockerRunnerSecurity(d).dockerArgs).toContain(`seccomp=${join(d, 'seccomp-runner.json')}`)
  })

  test('every problem names RUNNER_DOCKER_SECURITY_DIR and the folder', () => {
    const missing = join(dir, 'missing')
    expect(() => loadDockerRunnerSecurity(missing)).toThrow(`RUNNER_DOCKER_SECURITY_DIR (${missing}) has no profile.json`)
    expect(() => loadDockerRunnerSecurity(folder('no-seccomp', { 'seccomp-runner.json': null }))).toThrow('seccomp-runner.json cannot be read as JSON')
    expect(() => loadDockerRunnerSecurity(folder('bad-seccomp', { 'seccomp-runner.json': '{"defaultAction": "SCMP_ACT_ALLOW"}' }))).toThrow('seccomp-runner.json is not a seccomp profile')
    expect(() => loadDockerRunnerSecurity(folder('not-json', { 'profile.json': 'version: 1' }))).toThrow('profile.json is not JSON')
    expect(() => loadDockerRunnerSecurity(folder('no-file', { 'profile.json': JSON.stringify({ ...PROFILE, seccomp: {} }) }))).toThrow('profile.json names no seccomp file')
    expect(() => loadDockerRunnerSecurity(folder('empty-object', { 'profile.json': '{"seccomp": {"file": "seccomp-runner.json"}}' }))).toThrow(/RUNNER_DOCKER_SECURITY_DIR \(.*empty-object\): /)
    const weak = folder('weak', { 'profile.json': JSON.stringify({ ...PROFILE, privileged: true }) })
    expect(() => loadDockerRunnerSecurity(weak)).toThrow(`RUNNER_DOCKER_SECURITY_DIR (${weak}): the runner security profile is weaker than the Docker provider allows: privileged`)
  })
})

describe('every runner of the Docker provider gets the profile', () => {
  test("providerFor builds the Docker provider with RUN-09's profile, and runnerSpec puts it in each spec", () => {
    const config = loadConfig({ ...BASE, NEXGILE_ENV: 'development', RUNNER_PROVIDER: 'docker' })
    const provider = providerFor(config)
    expect(provider).toBeInstanceOf(DockerRunnerProvider)
    expect(provider!.runnerSecurity).toEqual({ profile: 'runner', dockerArgs: EXPECTED })
    const spec = runnerSpec(config, provider!, workspace(), { id: '01970000-0000-7000-8000-0000000000dd', image: 'nexgile/cloud-runner:dev' }, ctx())
    expect(spec.security).toEqual({ profile: 'runner', dockerArgs: EXPECTED })
    // In the create arguments as one run, with RUN-02's tmpfs mounts gone (RUN-09's carry exec on /tmp)
    const args = dockerCreateArgs(spec, { network: 'nexgile-runners', bootstrapFolder: '/b', devGhCaFile: null, hostPlatform: 'linux' })
    const at = args.indexOf('--user')
    expect(args.slice(at, at + EXPECTED.length)).toEqual(EXPECTED)
    expect(args.filter((a, i) => args[i - 1] === '--tmpfs')).toEqual(['/tmp:rw,exec,nosuid,nodev,size=1g', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001'])
  })

  test('a provider without runnerSecurity (the fake one) still gives none', () => {
    const config = loadConfig({ ...BASE, NEXGILE_ENV: 'test' })
    const fake = new FakeRunnerProvider({ runnerPlatformUrl: 'http://127.0.0.1:8081' })
    expect((fake as RunnerProvider).runnerSecurity).toBeUndefined()
    expect(runnerSpec(config, fake, workspace(), { id: '01970000-0000-7000-8000-0000000000dd', image: 'nexgile/cloud-runner:dev' }, ctx()).security).toEqual({ profile: 'none' })
  })

  test('the Docker provider refuses security arguments that set what it owns, when it is built', () => {
    const base = { env: 'test' as const, network: 'n', platformUrl: 'http://x', bootstrapDir: join(dir, 'b'), devGhCaFile: join(dir, 'none.pem') }
    expect(new DockerRunnerProvider(base).runnerSecurity).toEqual({ profile: 'none' })
    for (const bad of [['--privileged'], ['--network=host'], ['-v', '/:/data'], ['--memory', '1g']]) {
      expect(() => new DockerRunnerProvider({ ...base, security: { profile: 'runner', dockerArgs: bad } })).toThrow(TypeError)
    }
  })
})

describe('a host with AppArmor that has not loaded the profile', () => {
  test("runc's error becomes one that says to run load-apparmor.sh; other errors keep Docker's first line", async () => {
    const runc =
      'Error response from daemon: failed to create task for container: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: unable to apply apparmor profile: apparmor failed to apply profile: write /proc/self/attr/apparmor/exec: no such file or directory: unknown\n'
    const p = new DockerRunnerProvider({
      env: 'development',
      network: 'n',
      platformUrl: 'http://x',
      bootstrapDir: join(dir, 'b3'),
      devGhCaFile: join(dir, 'none.pem'),
      security: loadDockerRunnerSecurity(DEFAULT_RUNNER_DOCKER_SECURITY_DIR),
      exec: async (args) => (args[1] === 'start' ? { code: 1, stdout: '', stderr: runc } : args[1] === 'stop' ? { code: 1, stdout: '', stderr: 'Error response from daemon: cannot stop: permission denied\n' } : { code: 0, stdout: '', stderr: '' }),
    })
    const err = (await p.start(containerName('01970000-0000-7000-8000-0000000000cc')).catch((e: unknown) => e)) as DockerError
    expect(err).toBeInstanceOf(DockerError)
    expect(err.message).toBe(`docker container start failed (exit 1): ${APPARMOR_NOT_LOADED}`)
    expect(err.message).toContain('sudo infra/runner/security/load-apparmor.sh')
    const other = (await p.stop(containerName('01970000-0000-7000-8000-0000000000cc'), { graceSeconds: 1 }).catch((e: unknown) => e)) as Error
    expect(other.message).toBe('docker container stop failed (exit 1): Error response from daemon: cannot stop: permission denied')
  })
})
