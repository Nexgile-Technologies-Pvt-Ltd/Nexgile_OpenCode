/**
 * PLT-07 step 4: the Docker provider's exact `docker` argument arrays (no shell), ports on 127.0.0.1 only, labels,
 * limits from the resource class, the bootstrap file, the development-only fake GitHub variables, the egress seam,
 * URL rewriting, and how each call treats Docker's answers. No Docker daemon is needed: `exec` records the calls.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig, TEST_MASTER_KEY } from '../../../config.ts'
import type { Logger } from '../../../observability/logger.ts'
import { runnerSpec } from '../env.ts'
import { runnerLabels, volumeSpec, type RunnerSpec } from '../provider.ts'
import type { WorkspaceRow } from '../store.ts'
import {
  containerName,
  DockerError,
  dockerCreateArgs,
  dockerReachable,
  DockerRunnerProvider,
  registerDockerEgress,
  createDockerExec,
  withDevGithubEgress,
  statusFromInspect,
  isWorkspaceOverlay,
  layerVolumeName,
  OVERLAY_MOUNT_FAILED,
  plainVolumeMessage,
  VOLUME_MOUNT_FLAGS,
  type DockerExecResult,
  type DockerRunnerProviderOptions,
} from './docker.ts'
import { NoKvm } from './docker-kvm.ts'

const dir = mkdtempSync(join(tmpdir(), 'plt07-docker-args-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const ORG = '01970000-0000-7000-8000-0000000000aa'
const WS = '01970000-0000-7000-8000-000000000001'
const INST = '01970000-0000-7000-8000-0000000000cc'
const TOKEN = 'bootstrap-token-0123456789abcdefghijklmnopqrstuvwxyz'

function spec(over: Partial<RunnerSpec> = {}): RunnerSpec {
  const runnerInstanceId = over.runnerInstanceId ?? INST
  return {
    orgId: ORG,
    workspaceId: WS,
    runnerInstanceId,
    image: 'nexgile/runner-stub:dev',
    resourceClass: 'small',
    volume: volumeSpec(over.resourceClass ?? 'small'),
    env: { TZ: 'UTC', NEXGILE_RUNNER_MODE: 'platform', NEXGILE_WORKSPACE_ID: WS, NEXGILE_RUNNER_ID: runnerInstanceId },
    bootstrapToken: TOKEN,
    security: { profile: 'none' },
    labels: runnerLabels({ orgId: ORG, workspaceId: WS, runnerInstanceId }),
    ...over,
  }
}

type Responder = (args: readonly string[]) => Partial<DockerExecResult> | undefined

const LAYERS = ['lower', 'upper', 'work'] as const
const layerPath = (layer: string) => `/var/lib/docker/volumes/${layerVolumeName(WS, layer as 'lower')}/_data`
const OVERLAY_OPTIONS = JSON.stringify({ device: 'overlay', o: `lowerdir=${layerPath('lower')},upperdir=${layerPath('upper')},workdir=${layerPath('work')},nosuid,nodev`, type: 'overlay' })
const isVolumeInspect = (args: readonly string[], format: string) => args[0] === 'volume' && args[1] === 'inspect' && args[3] === format

/** What a daemon answers for the workspace volume by default: it is the overlay, and the layers' folders. */
const daemonVolumes: Responder = (args) => {
  if (isVolumeInspect(args, '{{json .Options}}')) return { stdout: `${OVERLAY_OPTIONS}\n` }
  if (isVolumeInspect(args, '{{.Mountpoint}}')) return { stdout: args.slice(4).map((name) => `/var/lib/docker/volumes/${name}/_data\n`).join('') }
  return undefined
}

/** A provider whose `docker` calls are recorded and answered by `respond` (default: exit 0, no output). */
function provider(opts: { env?: 'development' | 'test'; respond?: Responder; caFile?: string; gitlabCaFile?: string; hostPlatform?: NodeJS.Platform; logger?: Logger; kvm?: DockerRunnerProviderOptions['kvm'] } = {}) {
  const calls: string[][] = []
  const bootstrapDir = join(mkdtempSync(join(dir, 'case-')), 'runner-bootstrap')
  const p = new DockerRunnerProvider({
    env: opts.env ?? 'development',
    network: 'nexgile-runners',
    platformUrl: 'http://host.docker.internal:8081',
    bootstrapDir,
    devGhCaFile: opts.caFile ?? join(dir, 'no-such-cert.pem'),
    ...(opts.gitlabCaFile ? { devGitLabCaFile: opts.gitlabCaFile } : {}),
    hostPlatform: opts.hostPlatform ?? 'linux',
    ...(opts.logger ? { logger: opts.logger } : {}),
    ...(opts.kvm ? { kvm: opts.kvm } : {}),
    exec: async (args) => {
      calls.push([...args])
      return { code: 0, stdout: '', stderr: '', ...(opts.respond?.(args) ?? daemonVolumes(args) ?? {}) }
    },
  })
  return { p, calls, bootstrapDir }
}

const createCall = (calls: string[][]) => calls.find((c) => c[0] === 'container' && c[1] === 'create') as string[]
const envOf = (args: string[]) => Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === '-e' ? [a.split(/=(.*)/s).slice(0, 2) as [string, string]] : [])))

function memoryLogger() {
  const lines: Array<{ level: string; msg: string; fields: Record<string, unknown> | undefined }> = []
  const log = (level: string) => (msg: string, fields?: Record<string, unknown>) => lines.push({ level, msg, fields })
  const logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), fatal: log('fatal'), child: () => logger, isLevelEnabled: () => true } as unknown as Logger
  return { logger, lines }
}

let unregister: (() => void) | null = null
afterEach(() => {
  unregister?.()
  unregister = null
})

describe('docker container create arguments', () => {
  test('the exact array: name, no pull, network, host-gateway, limits, labels, volume, bootstrap mount, tmpfs, loopback ports, sorted env, image', () => {
    const args = dockerCreateArgs(spec(), { network: 'nexgile-runners', bootstrapFolder: `/srv/boot/${INST}`, devGhCaFile: null, hostPlatform: 'linux' })
    expect(args).toEqual([
      'container',
      'create',
      '--name',
      `nexgile-runner-${INST}`,
      '--pull',
      'never',
      '--network',
      'nexgile-runners',
      '--add-host=host.docker.internal:host-gateway',
      '--cpus',
      '1',
      '--memory',
      '2048m',
      '--memory-swap',
      '2048m',
      '--pids-limit',
      '1024',
      '--label',
      'nexgile.instance=' + INST,
      '--label',
      'nexgile.managed=1',
      '--label',
      'nexgile.org=' + ORG,
      '--label',
      'nexgile.workspace=' + WS,
      '--mount',
      `type=volume,source=nexgile-ws-${WS},target=/data`,
      '--mount',
      `type=bind,source=/srv/boot/${INST},target=/run/nexgile-bootstrap,readonly`,
      '--tmpfs',
      '/tmp:rw,nosuid,nodev,size=1g',
      '--tmpfs',
      '/run/nexgile:rw,nosuid,nodev,noexec,size=1m,uid=10001,gid=10001',
      '-p',
      '127.0.0.1::9100',
      '-p',
      '127.0.0.1::9101',
      '-e',
      'NEXGILE_RUNNER_CREDENTIAL_FILE=/run/nexgile-bootstrap/runner-credential',
      '-e',
      `NEXGILE_RUNNER_ID=${INST}`,
      '-e',
      'NEXGILE_RUNNER_MODE=platform',
      '-e',
      `NEXGILE_WORKSPACE_ID=${WS}`,
      '-e',
      'TZ=UTC',
      'nexgile/runner-stub:dev',
    ])
  })

  test('ports are published on 127.0.0.1 only, and only the RPC and health ports', () => {
    const args = dockerCreateArgs(spec(), { network: 'n', bootstrapFolder: '/b', devGhCaFile: null, hostPlatform: 'linux' })
    const published = args.flatMap((a, i) => (['-p', '--publish'].includes(args[i - 1] as string) ? [a] : []))
    expect(published).toEqual(['127.0.0.1::9100', '127.0.0.1::9101'])
    expect(args).not.toContain('-P')
    expect(args).not.toContain('--publish-all')
  })

  test('limits always come from the resource class', () => {
    for (const [rc, cpus, mem, pids] of [
      ['small', '1', '2048m', '1024'],
      ['medium', '2', '4096m', '2048'],
      ['large', '4', '8192m', '4096'],
    ] as const) {
      const args = dockerCreateArgs(spec({ resourceClass: rc, volume: volumeSpec(rc) }), { network: 'n', bootstrapFolder: '/b', devGhCaFile: null, hostPlatform: 'linux' })
      const at = (flag: string) => args[args.indexOf(flag) + 1]
      expect([rc, at('--cpus'), at('--memory'), at('--memory-swap'), at('--pids-limit')]).toEqual([rc, cpus, mem, mem, pids])
    }
  })

  test("RUN-09's security arguments replace the tmpfs mounts; they may not set limits, the name, network, ports, privileges or /data", () => {
    const runner = spec({ security: { profile: 'runner', dockerArgs: ['--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--tmpfs', '/tmp:rw,size=512m'] } })
    const args = dockerCreateArgs(runner, { network: 'n', bootstrapFolder: '/b', devGhCaFile: null, hostPlatform: 'linux' })
    expect(args).toContain('--cap-drop=ALL')
    expect(args).not.toContain('/run/nexgile:rw,nosuid,nodev,noexec,size=1m,uid=10001,gid=10001')
    expect(args.slice(args.indexOf('--read-only'), args.indexOf('--read-only') + 5)).toEqual(['--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--tmpfs', '/tmp:rw,size=512m'])
    for (const bad of [['--memory', '64g'], ['--memory=64g'], ['-m', '1g'], ['--cpus=16'], ['--pids-limit', '-1'], ['--memory-swap', '-1'], ['--network', 'host'], ['--net=host'], ['--network-alias', 'nexgile-egress-x'], ['--network-alias=runner'], ['--name', 'x'], ['-p', '0.0.0.0::9100'], ['--publish=9100:9100'], ['-P'], ['--privileged'], ['--mount', 'type=volume,source=other,target=/data'], ['-v', 'other:/data']]) {
      expect(() => dockerCreateArgs(spec({ security: { profile: 'runner', dockerArgs: bad } }), { network: 'n', bootstrapFolder: '/b', devGhCaFile: null, hostPlatform: 'linux' })).toThrow(TypeError)
    }
  })

  test('--add-host only on Linux (Docker Desktop resolves host.docker.internal itself)', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const args = dockerCreateArgs(spec(), { network: 'n', bootstrapFolder: '/b', devGhCaFile: null, hostPlatform: platform })
      expect(args.some((a) => a.startsWith('--add-host'))).toBe(false)
    }
  })

  test('ids only: a bad id, label, image or env name is refused before Docker is called', () => {
    const inputs = { network: 'n', bootstrapFolder: '/b', devGhCaFile: null, hostPlatform: 'linux' as const }
    expect(() => dockerCreateArgs(spec({ runnerInstanceId: '../../etc' }), inputs)).toThrow('runnerInstanceId is not an id')
    expect(() => dockerCreateArgs(spec({ workspaceId: 'my workspace' }), inputs)).toThrow('workspaceId is not an id')
    expect(() => dockerCreateArgs(spec({ image: '--privileged' }), inputs)).toThrow('not an image reference')
    expect(() => dockerCreateArgs(spec({ labels: { 'nexgile.name': 'My "workspace"' } }), inputs)).toThrow('label')
    expect(() => dockerCreateArgs(spec({ env: { 'lower-case': 'x' } }), inputs)).toThrow('is not an environment variable name')
    expect(() => dockerCreateArgs(spec({ env: { '1ABC': 'x' } }), inputs)).toThrow('is not an environment variable name')
    expect(() => dockerCreateArgs(spec({ env: { 'A=B': 'x' } }), inputs)).toThrow('is not an environment variable name')
    // Lower case is a name: RUN-09's gateway sets http_proxy, the only form curl reads for plain HTTP (#394)
    expect(dockerCreateArgs(spec(), { ...inputs, extraEnv: { http_proxy: 'http://gw:3128' } })).toContain('http_proxy=http://gw:3128')
    expect(() => dockerCreateArgs(spec({ env: { A: 'one\ntwo' } }), inputs)).toThrow('line break')
    expect(() => dockerCreateArgs(spec({ env: { LEAK: `x${TOKEN}` } }), inputs)).toThrow('holds the bootstrap token')
    expect(() => dockerCreateArgs(spec(), { ...inputs, network: '--network=host' })).toThrow('network')
  })

  test('the runner environment through the provider: every RUN-01 variable, GitHub on loopback rewritten, github.com unchanged', async () => {
    const config = loadConfig({ DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', PLATFORM_MASTER_KEY: TEST_MASTER_KEY, GITHUB_WEB_URL: 'http://127.0.0.1:4110', GITHUB_API_URL: 'http://127.0.0.1:4110/api/v3' })
    const { p, calls } = provider()
    const ws = { id: WS, orgId: ORG, kind: 'interactive', timeZone: 'UTC', resourceClass: 'small', name: '"; rm -rf / #' } as WorkspaceRow
    const s = runnerSpec(config, p, ws, { id: INST, image: 'nexgile/runner-stub:dev' }, { workspace: ws, orgSlug: 'acme', orgEgressHosts: [], workspaceEgressHosts: [], runnerInstanceId: INST })
    await p.create(s)
    const env = envOf(createCall(calls))
    for (const name of ['NEXGILE_RUNNER_MODE', 'NEXGILE_ENV', 'NEXGILE_WORKSPACE_ID', 'NEXGILE_RUNNER_ID', 'NEXGILE_PLATFORM_URL', 'NEXGILE_RUNNER_TOKEN_ISSUER', 'NEXGILE_RUNNER_CREDENTIAL_FILE']) expect([name, typeof env[name]]).toEqual([name, 'string'])
    expect(env).toMatchObject({ NEXGILE_PLATFORM_URL: 'http://host.docker.internal:8081', GITHUB_WEB_URL: 'http://host.docker.internal:4110', GITHUB_API_URL: 'http://host.docker.internal:4110/api/v3', NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-bootstrap/runner-credential' })
    const real = loadConfig({ DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', PLATFORM_MASTER_KEY: TEST_MASTER_KEY })
    const s2 = runnerSpec(real, p, ws, { id: INST, image: 'nexgile/runner-stub:dev' }, { workspace: ws, orgSlug: 'acme', orgEgressHosts: [], workspaceEgressHosts: [], runnerInstanceId: INST })
    expect(s2.env.GITHUB_WEB_URL).toBe('https://github.com')
    // The person's workspace name and the bootstrap token are in no argument of any call.
    for (const call of calls) {
      for (const arg of call) {
        expect(arg).not.toContain('rm -rf')
        expect(arg).not.toContain(s.bootstrapToken)
      }
    }
  })
})

describe('fake GitHub over HTTPS (development only)', () => {
  const cert = join(dir, 'fake-github-cert.pem')
  writeFileSync(cert, '-----BEGIN CERTIFICATE-----\nTUlJQ3Rlc3Q=\n-----END CERTIFICATE-----\n')

  test('development with the certificate file: the host, the CA path and a read-only bind mount of the file', async () => {
    const { p, calls } = provider({ caFile: cert })
    await p.create(spec())
    const args = createCall(calls)
    expect(envOf(args)).toMatchObject({ NEXGILE_DEV_GH_HOST: 'host.docker.internal:4112', NEXGILE_DEV_GH_CA_FILE: '/etc/nexgile-dev/fake-github-ca.pem' })
    expect(args).toContain(`type=bind,source=${cert},target=/etc/nexgile-dev/fake-github-ca.pem,readonly`)
  })

  test("the fake's host:ports join the allow-list, as the runner reaches them, in the runner's and the gateway's copy", async () => {
    const env = { ...spec().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,api.github.com', GITHUB_WEB_URL: 'http://host.docker.internal:4110', GITHUB_API_URL: 'http://host.docker.internal:4110/api/v3' }
    expect(withDevGithubEgress(env).NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('github.com,api.github.com,host.docker.internal:4112,host.docker.internal:4110')
    // github.com (any GitHub not on host.docker.internal) adds only gh's listener; an entry already there is not repeated
    expect(withDevGithubEgress({ GITHUB_WEB_URL: 'https://github.com', GITHUB_API_URL: 'not a url', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4112' }).NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('host.docker.internal:4112')
    expect(withDevGithubEgress({}).NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('host.docker.internal:4112')

    const started: Array<{ env: Record<string, string> }> = []
    unregister = registerDockerEgress({ start: async (opts) => (started.push(opts), { network: 'gw', runnerEnv: {} }), stop: async () => {}, ports: async () => null })
    const { p, calls } = provider({ caFile: cert })
    await p.create(spec({ env }))
    const allowed = 'github.com,api.github.com,host.docker.internal:4112,host.docker.internal:4110'
    expect(envOf(createCall(calls)).NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe(allowed)
    expect(started[0]?.env.NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe(allowed)
  })

  test('without the file none of the three appears, and runner_dev_gh_ca_missing is logged once', async () => {
    const { logger, lines } = memoryLogger()
    const { p, calls } = provider({ logger })
    await p.create(spec())
    await p.create(spec({ runnerInstanceId: '01970000-0000-7000-8000-0000000000c2' }))
    for (const args of calls.filter((c) => c[1] === 'create' && c[0] === 'container')) {
      expect(args.join(' ')).not.toContain('NEXGILE_DEV_GH')
      expect(args.join(' ')).not.toContain('host.docker.internal:4112')
      expect(args.join(' ')).not.toContain('fake-github-ca.pem')
    }
    expect(lines.filter((l) => l.fields?.event === 'runner_dev_gh_ca_missing')).toHaveLength(1)
  })

  test('with NEXGILE_ENV test none appears even when the file exists; staging and production refuse the provider', async () => {
    const { p, calls } = provider({ env: 'test', caFile: cert })
    await p.create(spec({ env: { ...spec().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com', GITHUB_WEB_URL: 'http://host.docker.internal:4110' } }))
    expect(createCall(calls).join(' ')).not.toContain('NEXGILE_DEV_GH')
    expect(envOf(createCall(calls)).NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('github.com')
    for (const env of ['staging', 'production'] as const) {
      expect(() => new DockerRunnerProvider({ env, network: 'n', platformUrl: 'http://x', bootstrapDir: dir, devGhCaFile: cert })).toThrow('development and test only')
    }
  })
})

describe('fake GitLab over HTTPS (RUN-19, development only)', () => {
  const cert = join(dir, 'fake-gitlab-cert.pem')
  writeFileSync(cert, '-----BEGIN CERTIFICATE-----\nR0xURVNU\n-----END CERTIFICATE-----\n')

  test("development with the certificate file: the fake's address, the CA for Git and Node, and a read-only bind mount", async () => {
    const { logger, lines } = memoryLogger()
    const { p, calls } = provider({ gitlabCaFile: cert, logger })
    await p.create(spec())
    const args = createCall(calls)
    expect(envOf(args)).toMatchObject({
      NEXGILE_DEV_GITLAB_HOST: 'host.docker.internal:4111',
      NEXGILE_DEV_GITLAB_CA_FILE: '/etc/nexgile-dev/fake-gitlab-ca.pem',
      NODE_EXTRA_CA_CERTS: '/etc/nexgile-dev/fake-gitlab-ca.pem',
    })
    expect(args).toContain(`type=bind,source=${cert},target=/etc/nexgile-dev/fake-gitlab-ca.pem,readonly`)
    // the fake GitHub's file is missing in this case: its variables stay out, independently
    expect(args.join(' ')).not.toContain('NEXGILE_DEV_GH_')
    expect(lines.filter((l) => String(l.fields?.event ?? '').includes('gitlab'))).toEqual([])
  })

  test('with both fakes, each gets its own variables and mount', async () => {
    const gh = join(dir, 'fake-github-cert-2.pem')
    writeFileSync(gh, '-----BEGIN CERTIFICATE-----\nR0g=\n-----END CERTIFICATE-----\n')
    const { p, calls } = provider({ caFile: gh, gitlabCaFile: cert })
    await p.create(spec())
    const args = createCall(calls)
    expect(envOf(args)).toMatchObject({ NEXGILE_DEV_GH_CA_FILE: '/etc/nexgile-dev/fake-github-ca.pem', NEXGILE_DEV_GITLAB_CA_FILE: '/etc/nexgile-dev/fake-gitlab-ca.pem' })
    expect(args.filter((a) => a.startsWith('type=bind,source=') && a.includes('/etc/nexgile-dev/'))).toEqual([
      `type=bind,source=${gh},target=/etc/nexgile-dev/fake-github-ca.pem,readonly`,
      `type=bind,source=${cert},target=/etc/nexgile-dev/fake-gitlab-ca.pem,readonly`,
    ])
  })

  test('a missing file (no --gitlab=fake) adds nothing and logs nothing; NEXGILE_ENV test adds nothing even with the file', async () => {
    const { logger, lines } = memoryLogger()
    const missing = provider({ gitlabCaFile: join(dir, 'no-such-gitlab-cert.pem'), logger })
    await missing.p.create(spec())
    const test = provider({ env: 'test', gitlabCaFile: cert })
    await test.p.create(spec())
    for (const args of [createCall(missing.calls), createCall(test.calls)]) {
      expect(args.join(' ')).not.toContain('NEXGILE_DEV_GITLAB')
      expect(args.join(' ')).not.toContain('NODE_EXTRA_CA_CERTS')
      expect(args.join(' ')).not.toContain('fake-gitlab-ca.pem')
    }
    expect(lines.filter((l) => String(l.fields?.event ?? '').includes('gitlab'))).toEqual([])
  })

  test('the setting is an absolute path without a comma', () => {
    for (const bad of ['certs/gitlab.pem', '/tmp/a,readonly=false.pem']) {
      expect(() => new DockerRunnerProvider({ env: 'development', network: 'n', platformUrl: 'http://x', bootstrapDir: dir, devGhCaFile: cert, devGitLabCaFile: bad })).toThrow('RUNNER_DOCKER_DEV_GITLAB_CA_FILE must be an absolute path without a comma')
    }
  })
})

describe('the bootstrap file', () => {
  // POSIX modes; Windows has none to check.
  test.skipIf(process.platform === 'win32')('written with modes 0700 / 0755 / 0644, mounted read-only, never in an argument; emptied at onRunning, removed at stop and delete', async () => {
    const { p, calls, bootstrapDir } = provider()
    const s = spec()
    await p.create(s)
    const folder = join(bootstrapDir, INST)
    expect(readFileSync(join(folder, 'runner-credential'), 'utf8')).toBe(TOKEN)
    expect(statSync(bootstrapDir).mode & 0o777).toBe(0o700)
    expect(statSync(folder).mode & 0o777).toBe(0o755)
    expect(statSync(join(folder, 'runner-credential')).mode & 0o777).toBe(0o644)
    expect(createCall(calls)).toContain(`type=bind,source=${folder},target=/run/nexgile-bootstrap,readonly`)
    for (const arg of calls.flat()) expect(arg).not.toContain(TOKEN)
    // The folder stays mounted in the running container, so bubblewrap can still hide it: only what is in it goes
    await p.onRunning(containerName(INST))
    expect(existsSync(folder)).toBe(true)
    expect(readdirSync(folder)).toEqual([])

    await p.create(s)
    expect(existsSync(join(folder, 'runner-credential'))).toBe(true)
    await p.stop(containerName(INST), { graceSeconds: 1 })
    expect(existsSync(folder)).toBe(false)

    await p.create(s)
    await p.delete(containerName(INST))
    expect(existsSync(folder)).toBe(false)
  })

  test.skipIf(process.platform === 'win32')('a mode of the parent folder that drifted is set back to 0700', async () => {
    const { p, bootstrapDir } = provider()
    await p.create(spec())
    chmodSync(bootstrapDir, 0o755)
    await p.create(spec({ runnerInstanceId: '01970000-0000-7000-8000-0000000000c3' }))
    expect(statSync(bootstrapDir).mode & 0o777).toBe(0o700)
  })

  test("wake removes the old container and its folder, then creates and starts the new instance on the same volume", async () => {
    const { p, calls, bootstrapDir } = provider()
    await p.create(spec())
    calls.length = 0
    const next = '01970000-0000-7000-8000-0000000000c9'
    const woke = await p.wake(containerName(INST), spec({ runnerInstanceId: next, env: { TZ: 'UTC' } }))
    expect(woke.providerRef).toBe(`nexgile-runner-${next}`)
    // The network was checked by the first create; this process does not ask again.
    // RUN-09: the volume is checked (an overlay with nosuid,nodev) before the container is made.
    expect(calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['container rm', 'volume inspect', 'container create', 'container start'])
    expect(calls[0]).toEqual(['container', 'rm', '--force', containerName(INST)])
    expect(createCall(calls)).toContain(`type=volume,source=nexgile-ws-${WS},target=/data`)
    expect(existsSync(join(bootstrapDir, INST))).toBe(false)
    expect(existsSync(join(bootstrapDir, next, 'runner-credential'))).toBe(true)
  })
})

describe("Docker's answers", () => {
  test('a missing network is created once; a create race ("already exists") counts as created', async () => {
    let created = 0
    const { p, calls } = provider({
      respond: (args) => {
        if (args[0] === 'network' && args[1] === 'inspect') return { code: 1, stderr: 'Error response from daemon: network nexgile-runners not found\n' }
        if (args[0] === 'network' && args[1] === 'create') return created++ === 0 ? { code: 1, stderr: 'Error response from daemon: network with name nexgile-runners already exists' } : undefined
        return undefined
      },
    })
    await p.create(spec())
    await p.create(spec({ runnerInstanceId: '01970000-0000-7000-8000-0000000000c4' }))
    expect(calls.filter((c) => c[0] === 'network')).toEqual([
      ['network', 'inspect', '--format', '{{.Name}}', 'nexgile-runners'],
      ['network', 'create', '--label', 'nexgile.managed=1', 'nexgile-runners'],
    ])
  })

  test('idempotent: a name conflict returns the existing container; stop, delete and deleteVolume of missing objects succeed', async () => {
    const { p } = provider({
      respond: (args) => {
        if (args[1] === 'create' && args[0] === 'container') return { code: 125, stderr: `docker: Error response from daemon: Conflict. The container name "/nexgile-runner-${INST}" is already in use by container "abc". You have to remove (or rename) that container to be able to reuse that name.` }
        if (args[1] === 'stop' || args[1] === 'rm') return { code: 1, stderr: `Error response from daemon: No such container: nexgile-runner-${INST}` }
        if (args[0] === 'volume' && args[1] === 'rm') return { code: 1, stderr: 'Error response from daemon: get nexgile-ws-x: no such volume' }
        if (args[1] === 'inspect' && args[0] === 'container') return { code: 1, stderr: `Error: No such object: nexgile-runner-${INST}` }
        return undefined
      },
    })
    expect(await p.create(spec())).toEqual({ providerRef: containerName(INST) })
    await p.stop(containerName(INST), { graceSeconds: 2 })
    await p.delete(containerName(INST))
    await p.deleteVolume(`nexgile-ws-${WS}`)
    expect(await p.status(containerName(INST))).toEqual({ phase: 'absent' })
  })

  test('a removal already in progress is waited for until the container is gone', async () => {
    let inspects = 0
    const { p } = provider({
      respond: (args) => {
        if (args[1] === 'rm') return { code: 1, stderr: 'Error response from daemon: removal of container nexgile-runner-x is already in progress' }
        if (args[1] === 'inspect') return ++inspects < 3 ? { stdout: '{"Status":"removing"}\tnull\n' } : { code: 1, stderr: 'Error: No such object: x' }
        return undefined
      },
    })
    await p.delete(containerName(INST))
    expect(inspects).toBe(3)
  })

  test('other failures throw DockerError naming the command and Docker\'s first line, never an argument value', async () => {
    const { p } = provider({ respond: (args) => (args[0] === 'volume' && args[1] === 'rm' ? { code: 1, stderr: 'Error response from daemon: remove nexgile-ws-x: volume is in use - [abc]\n' } : args[1] === 'create' && args[0] === 'container' ? { code: 125, stderr: 'Unable to find image \'nexgile/runner-stub:dev\' locally\ndocker: Error response from daemon: No such image: nexgile/runner-stub:dev' } : undefined) })
    const inUse = await p.deleteVolume(`nexgile-ws-${WS}`).catch((e: unknown) => e)
    expect(inUse).toBeInstanceOf(DockerError)
    expect((inUse as Error).message).toBe('docker volume rm failed (exit 1): Error response from daemon: remove nexgile-ws-x: volume is in use - [abc]')
    const missingImage = (await p.create(spec()).catch((e: unknown) => e)) as Error
    expect(missingImage.message).toStartWith('docker container create failed (exit 125): ')
    expect(missingImage.message).not.toContain('NEXGILE_')
    expect(missingImage.message).not.toContain(TOKEN)
  })

  test('a ref that is not a Docker name never reaches docker (it could read as a flag)', async () => {
    const { p, calls } = provider()
    expect(await p.status('--all')).toEqual({ phase: 'absent' })
    await p.stop('-t', { graceSeconds: 1 })
    await p.delete('--force')
    await p.deleteVolume('-f')
    expect(calls).toEqual([])
    await expect(p.start('--help')).rejects.toBeInstanceOf(DockerError)
  })

  test("the machine's virtualisation reaches a container only where it was asked for, and a machine that lost it still starts workspaces (MCH-8)", async () => {
    const { logger, lines } = memoryLogger()
    const create = async (kvm?: DockerRunnerProviderOptions['kvm']) => {
      const { p, calls } = provider({ logger, ...(kvm && { kvm }) })
      await p.create(spec())
      return createCall(calls)
    }
    const plain = await create()
    expect(plain).not.toContain('/dev/kvm')
    const given = await create((size) => (expect(size).toBe(spec().resourceClass), ['--device', '/dev/kvm', '--group-add', '992']))
    expect(given[given.indexOf('--device') + 1]).toBe('/dev/kvm')
    expect(given[given.indexOf('--group-add') + 1]).toBe('992')
    expect(lines.filter((l) => l.level === 'warn' && l.fields?.event === 'runner_docker_no_kvm')).toEqual([])
    const lost = await create(() => {
      throw new NoKvm('This machine has no /dev/kvm.')
    })
    expect(lost.filter((a) => a !== lost.at(-1) && !a.includes('source='))).toEqual(plain.filter((a) => a !== plain.at(-1) && !a.includes('source=')))
    expect(lines.filter((l) => l.fields?.event === 'runner_docker_no_kvm').map((l) => l.msg)).toEqual(['No phones on this machine: This machine has no /dev/kvm.'])
  })

  test('stop passes the grace time and waits that long plus 30 s for Docker', async () => {
    const timeouts: Array<number | undefined> = []
    const p = new DockerRunnerProvider({ env: 'test', network: 'n', platformUrl: 'http://x', bootstrapDir: join(dir, 'b2'), devGhCaFile: join(dir, 'none.pem'), exec: async (args, o) => (timeouts.push(o?.timeoutMs), { code: 0, stdout: args.join(' '), stderr: '' }) })
    await p.stop(containerName(INST), { graceSeconds: 60.7 })
    expect(timeouts).toEqual([90_000])
  })

  test('listManaged: runner containers with both id labels, nothing else', async () => {
    const { p, calls } = provider({
      respond: () => ({
        stdout: [`nexgile-runner-${INST}\t${WS}\t${INST}`, `nexgile-egress-${WS}\t${WS}\t`, 'someone-else\tx\ty', `nexgile-runner-bad\t${WS}\t`, `nexgile-runner-${INST}2\tnot an id\t${INST}`, ''].join('\n'),
      }),
    })
    expect(await p.listManaged()).toEqual([{ providerRef: `nexgile-runner-${INST}`, workspaceId: WS, runnerInstanceId: INST }])
    expect(calls[0]).toEqual(['container', 'ls', '--all', '--no-trunc', '--filter', 'label=nexgile.managed=1', '--format', '{{.Names}}\t{{.Label "nexgile.workspace"}}\t{{.Label "nexgile.instance"}}'])
  })

  test('status from inspect: phases, exit codes, endpoints on the loopback ports', () => {
    const ports = { '9100/tcp': [{ HostIp: '127.0.0.1', HostPort: '49153' }], '9101/tcp': [{ HostIp: '127.0.0.1', HostPort: '49154' }] }
    expect(statusFromInspect({ Status: 'running', Running: true, StartedAt: '2026-11-29T10:00:00.123Z' }, ports)).toEqual({ phase: 'running', startedAt: '2026-11-29T10:00:00.123Z', endpoint: { rpcUrl: 'ws://127.0.0.1:49153', healthUrl: 'http://127.0.0.1:49154/health' } })
    expect(statusFromInspect({ Status: 'running', Running: true }, null)).toEqual({ phase: 'running' })
    expect(statusFromInspect({ Status: 'created', StartedAt: '0001-01-01T00:00:00Z' }, {})).toEqual({ phase: 'created' })
    expect(statusFromInspect({ Status: 'restarting', Restarting: true }, ports).phase).toBe('starting')
    expect(statusFromInspect({ Status: 'removing' }, ports).phase).toBe('stopping')
    expect(statusFromInspect({ Status: 'exited', ExitCode: 0 }, ports)).toEqual({ phase: 'stopped', exitCode: 0 })
    expect(statusFromInspect({ Status: 'exited', ExitCode: 137 }, ports)).toEqual({ phase: 'failed', exitCode: 137 })
    expect(statusFromInspect({ Status: 'exited', ExitCode: 137, OOMKilled: true }, ports)).toEqual({ phase: 'failed', exitCode: 137, message: 'oom_killed' })
    expect(statusFromInspect({ Status: 'dead', ExitCode: 1, Error: 'driver failed' }, ports)).toEqual({ phase: 'failed', exitCode: 1, message: 'driver failed' })
    expect(statusFromInspect({ Status: 'running' }, { '9100/tcp': [{ HostIp: '127.0.0.1', HostPort: 'x' }], '9101/tcp': [] }).endpoint).toBeUndefined()
  })

  test('status reads state and ports in one inspect call', async () => {
    const { p, calls } = provider({ respond: () => ({ stdout: '{"Status":"running","Running":true}\t{"9100/tcp":[{"HostIp":"127.0.0.1","HostPort":"40000"}],"9101/tcp":[{"HostIp":"127.0.0.1","HostPort":"40001"}]}\n' }) })
    expect((await p.status(containerName(INST))).endpoint).toEqual({ rpcUrl: 'ws://127.0.0.1:40000', healthUrl: 'http://127.0.0.1:40001/health' })
    expect(calls).toEqual([['container', 'inspect', '--format', '{{json .State}}\t{{json .NetworkSettings.Ports}}', containerName(INST)]])
  })

  test('volumes carry ids only', async () => {
    const { p, calls } = provider()
    expect(await p.ensureVolume(spec())).toEqual({ volumeRef: `nexgile-ws-${WS}` })
    expect(calls).toEqual([['volume', 'inspect', '--format', '{{json .Options}}', `nexgile-ws-${WS}`]])
  })
})

describe('the workspace volume: an overlay with nosuid,nodev (RUN-09 check 2)', () => {
  const NAME = `nexgile-ws-${WS}`
  const labels = ['--label', 'nexgile.managed=1', '--label', `nexgile.org=${ORG}`, '--label', `nexgile.workspace=${WS}`]
  /** A daemon without the volume until the overlay is created. */
  const missingUntilCreated = () => {
    let made = false
    return (args: readonly string[]): Partial<DockerExecResult> | undefined => {
      if (args[0] === 'volume' && args[1] === 'create' && args.at(-1) === NAME) made = true
      if (isVolumeInspect(args, '{{json .Options}}') && !made) return { code: 1, stderr: `Error response from daemon: get ${NAME}: no such volume\n` }
      return daemonVolumes(args)
    }
  }

  test("profile.json's volume options are the flags the provider mounts it with", () => {
    const profile = JSON.parse(readFileSync(join(import.meta.dir, '../../../../../../infra/runner/security/profile.json'), 'utf8')) as { volume: { path: string; options: string[]; setBy: string } }
    expect(profile.volume.path).toBe('/data')
    expect(profile.volume.setBy).toBe('provider')
    expect(['rw', ...VOLUME_MOUNT_FLAGS]).toEqual(profile.volume.options)
  })

  test('a missing volume: three plain layers, their folders read back, the overlay on them with nosuid,nodev, its options read back', async () => {
    const { p, calls } = provider({ respond: missingUntilCreated() })
    expect(await p.ensureVolume(spec())).toEqual({ volumeRef: NAME })
    expect(calls).toEqual([
      ['volume', 'inspect', '--format', '{{json .Options}}', NAME],
      ...LAYERS.map((layer) => ['volume', 'create', ...labels, '--label', `nexgile.volume-layer=${layer}`, `nexgile-layer-${WS}-${layer}`]),
      ['volume', 'inspect', '--format', '{{.Mountpoint}}', ...LAYERS.map((layer) => `nexgile-layer-${WS}-${layer}`)],
      ['volume', 'create', '--driver', 'local', '--opt', 'type=overlay', '--opt', 'device=overlay', '--opt', `o=lowerdir=${layerPath('lower')},upperdir=${layerPath('upper')},workdir=${layerPath('work')},nosuid,nodev`, ...labels, NAME],
      ['volume', 'inspect', '--format', '{{json .Options}}', NAME],
    ])
  })

  test('an existing overlay is used as it is (one inspect); create checks it before the container, so wake does too', async () => {
    const { p, calls } = provider()
    await p.create(spec())
    expect(calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['volume inspect', 'network inspect', 'container create'])
  })

  test("a plain volume of that name is refused, by ensureVolume and by create, before anything is made", async () => {
    for (const stdout of ['null\n', '{}\n', JSON.stringify({ type: 'overlay', device: 'overlay', o: `lowerdir=/a,upperdir=/b,workdir=/c,nodev` })]) {
      const { p, calls } = provider({ respond: (args) => (isVolumeInspect(args, '{{json .Options}}') ? { stdout } : undefined) })
      await expect(p.ensureVolume(spec())).rejects.toThrow(plainVolumeMessage(NAME))
      await expect(p.create(spec())).rejects.toThrow(plainVolumeMessage(NAME))
      expect(calls.filter((c) => c[0] !== 'volume' || c[1] !== 'inspect')).toEqual([])
    }
    expect(plainVolumeMessage(NAME)).toContain(`docker volume rm ${NAME}`)
  })

  test('a plain volume made at the same moment (Docker answers the existing name) is refused after the create', async () => {
    const { p } = provider({
      respond: (() => {
        let asked = 0
        return (args: readonly string[]) => (isVolumeInspect(args, '{{json .Options}}') ? (asked++ === 0 ? { code: 1, stderr: `Error response from daemon: get ${NAME}: no such volume` } : { stdout: 'null\n' }) : daemonVolumes(args))
      })(),
    })
    await expect(p.ensureVolume(spec())).rejects.toThrow(plainVolumeMessage(NAME))
  })

  test('a daemon folder overlayfs cannot name (comma, colon, space, relative) stops before the overlay is created', async () => {
    for (const bad of ['/var/lib/do,cker/v/_data', '/var/lib/docker:x/_data', '/var/lib/my docker/_data', 'volumes/x/_data']) {
      const respond = missingUntilCreated()
      const { p, calls } = provider({ respond: (args) => (isVolumeInspect(args, '{{.Mountpoint}}') ? { stdout: `${layerPath('lower')}\n${bad}\n${layerPath('work')}\n` } : respond(args)) })
      await expect(p.ensureVolume(spec())).rejects.toThrow('the daemon keeps volumes where overlayfs cannot name them')
      expect(calls.some((c) => c.includes('type=overlay'))).toBe(false)
    }
  })

  test('isWorkspaceOverlay: the overlay with both flags and three layers only', () => {
    expect(isWorkspaceOverlay(OVERLAY_OPTIONS)).toBe(true)
    for (const bad of ['', 'null', '{}', '[]', 'not json', JSON.stringify({ type: 'none', device: '/x', o: 'bind,nosuid,nodev' }), JSON.stringify({ type: 'overlay', device: 'overlay', o: 'lowerdir=/a,upperdir=/b,workdir=/c,nosuid' }), JSON.stringify({ type: 'overlay', device: 'overlay', o: 'lowerdir=/a,upperdir=/b,nosuid,nodev' }), JSON.stringify({ type: 'tmpfs', device: 'tmpfs', o: 'nosuid,nodev' })]) {
      expect(isWorkspaceOverlay(bad)).toBe(false)
    }
  })

  test('deleteVolume removes the overlay, then its three layers; a volume in use throws before any layer is touched', async () => {
    const { p, calls } = provider()
    await p.deleteVolume(NAME)
    expect(calls).toEqual([['volume', 'rm', NAME], ...LAYERS.map((layer) => ['volume', 'rm', `nexgile-layer-${WS}-${layer}`])])
    const busy = provider({ respond: (args) => (args[0] === 'volume' && args[1] === 'rm' && args[2] === NAME ? { code: 1, stderr: `Error response from daemon: remove ${NAME}: volume is in use - [abc]` } : undefined) })
    await expect(busy.p.deleteVolume(NAME)).rejects.toThrow('volume is in use')
    expect(busy.calls).toEqual([['volume', 'rm', NAME]])
    // A ref of another shape has no layers to remove.
    const other = provider()
    await other.p.deleteVolume('some-volume')
    expect(other.calls).toEqual([['volume', 'rm', 'some-volume']])
  })

  test("a daemon that cannot mount the overlay: OVERLAY_MOUNT_FAILED's message and the end of Docker's line, never a plain mount", async () => {
    const daemonLine = `Error response from daemon: failed to populate volume: error while mounting volume '/var/lib/docker/volumes/${NAME}/_data': failed to mount local volume: mount overlay:/var/lib/docker/volumes/${NAME}/_data, flags: 0x6, data: lowerdir=${layerPath('lower')},upperdir=${layerPath('upper')},workdir=${layerPath('work')},nosuid,nodev: invalid argument`
    const { p, calls } = provider({ respond: (args) => (args[0] === 'container' && args[1] === 'create' ? { code: 1, stderr: `${daemonLine}\n` } : undefined) })
    const err = (await p.create(spec()).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(DockerError)
    expect(err.message).toStartWith(`docker container create failed (exit 1): ${OVERLAY_MOUNT_FAILED}. Docker said: …`)
    expect(err.message).toEndWith('nosuid,nodev: invalid argument')
    expect(calls.filter((c) => c[1] === 'start')).toEqual([])
    // Another failure keeps Docker's first line as it was.
    const other = provider({ respond: (args) => (args[1] === 'start' ? { code: 1, stderr: 'Error response from daemon: something else\n' } : undefined) })
    await expect(other.p.start(containerName(INST))).rejects.toThrow('docker container start failed (exit 1): Error response from daemon: something else')
  })
})

describe('the egress gateway seam (RUN-09)', () => {
  test("with a registered gateway the runner gets only the gateway's network and its proxy variables; delete stops the gateway", async () => {
    const started: unknown[] = []
    const stopped: string[] = []
    unregister = registerDockerEgress({
      // RUN-09's runnerEnv, lower-case forms included
      start: async (opts) => (started.push(opts), { network: `nexgile-egress-${opts.workspaceId}`, runnerEnv: { HTTPS_PROXY: 'http://egress:3128', HTTP_PROXY: 'http://egress:3128', NO_PROXY: 'host.docker.internal', https_proxy: 'http://egress:3128', http_proxy: 'http://egress:3128', no_proxy: '' } }),
      stop: async (workspaceId) => void stopped.push(workspaceId),
      ports: async () => null,
    })
    const { p, calls } = provider({ respond: (args) => (args[1] === 'inspect' && args[0] === 'container' ? { stdout: `${WS}\n` } : undefined) })
    await p.create(spec())
    const args = createCall(calls)
    expect(started).toEqual([{ workspaceId: WS, image: 'nexgile/runner-stub:dev', externalNetwork: 'nexgile-runners', env: spec().env, platformUrl: 'http://host.docker.internal:8081', runnerHost: 'runner', runnerPorts: { rpc: 9100, health: 9101 } }])
    expect(args.filter((a, i) => args[i - 1] === '--network')).toEqual([`nexgile-egress-${WS}`])
    // #394 (dev12): the gateway relays to a fixed alias, and the runner publishes nothing (Docker would not on an internal network)
    expect(args.filter((a, i) => args[i - 1] === '--network-alias')).toEqual(['runner'])
    expect(args.filter((a, i) => args[i - 1] === '-p')).toEqual([])
    expect(args).not.toContain('nexgile-runners')
    expect(calls.some((c) => c[0] === 'network')).toBe(false)
    expect(envOf(args)).toMatchObject({ HTTPS_PROXY: 'http://egress:3128', HTTP_PROXY: 'http://egress:3128', NO_PROXY: 'host.docker.internal', https_proxy: 'http://egress:3128', http_proxy: 'http://egress:3128', no_proxy: '' })
    await p.delete(containerName(INST))
    expect(stopped).toEqual([WS])
    expect(calls.find((c) => c[0] === 'container' && c[1] === 'inspect')).toEqual(['container', 'inspect', '--format', '{{index .Config.Labels "nexgile.workspace"}}', containerName(INST)])
  })

  test('after the registration is removed, runners join RUNNER_DOCKER_NETWORK again', async () => {
    const remove = registerDockerEgress({ start: async () => ({ network: 'gw', runnerEnv: {} }), stop: async () => {}, ports: async () => null })
    remove()
    const { p, calls } = provider()
    await p.create(spec())
    const args = createCall(calls)
    expect(args.filter((a, i, all) => all[i - 1] === '--network')).toEqual(['nexgile-runners'])
    expect(args).not.toContain('--network-alias')
    expect(args.filter((a, i) => args[i - 1] === '-p')).toEqual(['127.0.0.1::9100', '127.0.0.1::9101'])
  })

  test("with a gateway, status takes the endpoint from the gateway's published ports, asked by the runner's workspace label", async () => {
    const asked: string[] = []
    let published: { rpc: number; health: number } | null = null
    unregister = registerDockerEgress({ start: async () => ({ network: 'gw', runnerEnv: {} }), stop: async () => {}, ports: async (ws) => (asked.push(ws), published) })
    let state = '{"Status":"running","Running":true}'
    // What Docker shows for a runner only on an internal network: the port keys with no binding
    const { p, calls } = provider({ respond: () => ({ stdout: `${state}\t{"9100/tcp":null,"9101/tcp":null}\t${WS}\n` }) })
    expect(await p.status(containerName(INST))).toEqual({ phase: 'running' }) // the gateway has no ports yet: no endpoint, the reconciler waits
    published = { rpc: 41000, health: 41001 }
    expect((await p.status(containerName(INST))).endpoint).toEqual({ rpcUrl: 'ws://127.0.0.1:41000', healthUrl: 'http://127.0.0.1:41001/health' })
    expect(asked).toEqual([WS, WS])
    expect(calls.at(-1)).toEqual(['container', 'inspect', '--format', '{{json .State}}\t{{json .NetworkSettings.Ports}}\t{{index .Config.Labels "nexgile.workspace"}}', containerName(INST)])
    // A runner that is not running is never given an endpoint, and the gateway is not asked
    state = '{"Status":"exited","ExitCode":0}'
    expect(await p.status(containerName(INST))).toEqual({ phase: 'stopped', exitCode: 0 })
    expect(asked).toHaveLength(2)
  })

  test("with a gateway, a runner's own published ports are never used (a stray binding cannot bypass the gateway)", async () => {
    unregister = registerDockerEgress({ start: async () => ({ network: 'gw', runnerEnv: {} }), stop: async () => {}, ports: async () => null })
    const { p } = provider({ respond: () => ({ stdout: `{"Status":"running","Running":true}\t{"9100/tcp":[{"HostIp":"127.0.0.1","HostPort":"40000"}],"9101/tcp":[{"HostIp":"127.0.0.1","HostPort":"40001"}]}\t${WS}\n` }) })
    expect((await p.status(containerName(INST))).endpoint).toBeUndefined()
  })
})

describe('reachableFromRunner', () => {
  test('loopback hosts become host.docker.internal, keeping scheme, user, port, path and query', () => {
    const cases: Array<[string, string]> = [
      ['http://127.0.0.1:4110', 'http://host.docker.internal:4110'],
      ['http://127.0.0.1:4110/api/v3?x=1#y', 'http://host.docker.internal:4110/api/v3?x=1#y'],
      ['https://localhost/', 'https://host.docker.internal/'],
      ['http://LOCALHOST:8081', 'http://host.docker.internal:8081'],
      ['http://[::1]:9000/p', 'http://host.docker.internal:9000/p'],
      ['http://127.0.0.2:80', 'http://host.docker.internal:80'],
      ['http://git:pw@127.0.0.1:4110/acme/repo.git', 'http://git:pw@host.docker.internal:4110/acme/repo.git'],
      ['ws://127.0.0.1:9100', 'ws://host.docker.internal:9100'],
    ]
    for (const [input, output] of cases) expect([input, dockerReachable(input)]).toEqual([input, output])
  })

  test('every other URL is unchanged', () => {
    for (const url of ['https://github.com', 'https://api.github.com/repos', 'http://localhost.example.com:80', 'http://127.0.0.1.nip.io/', 'http://10.0.0.1:8081', 'http://host.docker.internal:8081', 'not a url', '', 'http://example.com/?next=http://127.0.0.1']) {
      expect([url, dockerReachable(url)]).toEqual([url, url])
    }
  })
})

// The fake `docker` binaries are shell scripts.
describe.skipIf(process.platform === 'win32')('the docker exec', () => {
  test('runs the binary with the arguments as given: no shell reads them', async () => {
    const bin = mkdtempSync(join(dir, 'bin-'))
    const out = join(bin, 'argv')
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\nfor a in "$@"; do printf '%s\\0' "$a"; done > '${out}'\necho done\nexit 3\n`, { mode: 0o755 })
    const args = ['container', 'create', '--name', 'x; rm -rf / #', '-e', 'A=$(id)', '`uname`', '*']
    const r = await createDockerExec(join(bin, 'docker'))(args)
    expect(r).toEqual({ code: 3, stdout: 'done\n', stderr: '' })
    expect(readFileSync(out, 'utf8').split('\0').slice(0, -1)).toEqual(args)
  })

  test('a docker call that hangs is killed after its timeout', async () => {
    const bin = mkdtempSync(join(dir, 'bin-'))
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 })
    const started = Date.now()
    const r = await createDockerExec(join(bin, 'docker'))(['container', 'stop', 'x'], { timeoutMs: 300 })
    expect(r.code).toBe(124)
    expect(r.stderr).toContain('did not finish within 300 ms')
    expect(Date.now() - started).toBeLessThan(5000)
  })

  test('a binary that cannot be started is an exit code, not a throw', async () => {
    const r = await createDockerExec(join(dir, 'no-such-docker'))(['info'])
    expect(r.code).toBe(127)
    expect(r.stderr).toContain('docker CLI could not be started')
  })
})
