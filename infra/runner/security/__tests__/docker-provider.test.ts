/**
 * RUN-09 A5 with PLT-07's Docker provider (M2, apps/platform-api/src/modules/runners/providers/docker.ts): runner
 * specs whose security is `{ profile: 'runner', dockerArgs: dockerRunArgs({ seccompFile }) }`.
 *
 * - Always: the provider's `dockerCreateArgs` takes the arguments as they are (none is one of its own flags), and
 *   adds its network, limits, mounts and ports around them. The form with `--network` is refused there, which is
 *   why the provider gets the form without one.
 * - With Docker and the stub image (`docker build -t nexgile/runner-stub:dev apps/platform-api/test/fixtures/runner-stub`,
 *   or RUNNER_TEST_IMAGE): PLT-07's provider contract suite with every spec given the runner profile, and what one
 *   runner looks like from `docker inspect` and from inside. Without them it skips and says why; it does not build
 *   the image, so the unit job does not spend its time on it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RESOURCE_CLASSES, volumeSpec, type RunnerProvider, type RunnerSecuritySpec, type RunnerSpec } from '../../../../apps/platform-api/src/modules/runners/provider.ts'
import { contractSpec, runProviderContract } from '../../../../apps/platform-api/src/modules/runners/provider-contract.ts'
import { dockerCreateArgs, DockerRunnerProvider, RUNNER_TMPFS, spawnDocker } from '../../../../apps/platform-api/src/modules/runners/providers/docker.ts'
import { dockerSecurityFromProfile, loadDockerRunnerSecurity } from '../../../../apps/platform-api/src/modules/runners/providers/docker-security.ts'
import { DEFAULT_RUNNER_DOCKER_SECURITY_DIR } from '../../../../apps/platform-api/src/config.ts'
import { DEFAULT_SECCOMP_FILE, dockerRunArgs, SECURITY_DIR } from '../docker-run-args.ts'
import { loadRunnerSecurityProfile, type RunnerSecurityProfile } from '../profile.ts'

const SECURITY: RunnerSecuritySpec = { profile: 'runner', dockerArgs: dockerRunArgs({ seccompFile: DEFAULT_SECCOMP_FILE }) }
const RUN09_ARGS = SECURITY.profile === 'runner' ? SECURITY.dockerArgs : []

/** `spec` with RUN-09's profile in place of the contract's `none` */
function secured(spec: RunnerSpec): RunnerSpec {
  return { ...spec, security: SECURITY }
}

const INPUTS = { network: 'nexgile-runners', bootstrapFolder: '/var/lib/nexgile/bootstrap/x', devGhCaFile: null, hostPlatform: 'linux' as const }

function valuesOf(args: readonly string[], flag: string): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) if (args[i] === flag) out.push(args[i + 1] as string)
  return out
}

describe("PLT-07's dockerCreateArgs with RUN-09's arguments", () => {
  const spec = secured({ ...contractSpec('nexgile/cloud-runner:dev'), resourceClass: 'medium', volume: volumeSpec('medium') })
  const args = dockerCreateArgs(spec, INPUTS)

  it('takes them as they are, in one run', () => {
    const at = args.indexOf(RUN09_ARGS[0] as string)
    expect(at).toBeGreaterThan(0)
    expect(args.slice(at, at + RUN09_ARGS.length)).toEqual([...RUN09_ARGS])
  })

  it("has one network, the provider's, and RUN-09's tmpfs mounts instead of RUN-02's", () => {
    expect(valuesOf(args, '--network')).toEqual([INPUTS.network])
    const tmpfs = valuesOf(args, '--tmpfs')
    expect(tmpfs.map(t => t.split(':')[0])).toEqual(loadRunnerSecurityProfile().tmpfs.map(m => m.path))
    for (const runTwo of RUNNER_TMPFS) expect(tmpfs).not.toContain(runTwo)
  })

  it('gets the limits from the resource class, which RUN-09 never sets', () => {
    const medium = RESOURCE_CLASSES.medium
    expect(valuesOf(args, '--cpus')).toEqual([String(medium.cpus)])
    expect(valuesOf(args, '--memory')).toEqual([`${medium.memoryMiB}m`])
    expect(valuesOf(args, '--memory-swap')).toEqual([`${medium.memoryMiB}m`])
    expect(valuesOf(args, '--pids-limit')).toEqual([String(medium.pids)])
    for (const flag of ['--cpus', '--memory', '--memory-swap', '--pids-limit']) expect(RUN09_ARGS).not.toContain(flag)
  })

  it('keeps the user, read-only root, dropped capabilities and both profiles once each', () => {
    expect(valuesOf(args, '--user')).toEqual(['10001:10001'])
    expect(args.filter(a => a === '--read-only')).toHaveLength(1)
    expect(valuesOf(args, '--cap-drop')).toEqual(['ALL'])
    expect(valuesOf(args, '--security-opt')).toEqual(['no-new-privileges', `seccomp=${DEFAULT_SECCOMP_FILE}`, 'apparmor=nexgile-runner', 'systempaths=unconfined'])
    expect(args).not.toContain('--privileged')
    expect(args).not.toContain('--cap-add')
  })

  it('refuses the form with --network, so the provider gets the form without one', () => {
    const withNetwork: RunnerSpec = { ...spec, security: { profile: 'runner', dockerArgs: dockerRunArgs({ seccompFile: DEFAULT_SECCOMP_FILE, network: 'nexgile-egress-ws' }) } }
    expect(() => dockerCreateArgs(withNetwork, INPUTS)).toThrow('may not set --network')
  })
})

describe("platform-api's own reading of the profile (docker-security.ts, which does not import infra/)", () => {
  it("is RUN-09's dockerRunArgs(), from this folder by default", () => {
    expect(DEFAULT_RUNNER_DOCKER_SECURITY_DIR).toBe(SECURITY_DIR)
    expect(loadDockerRunnerSecurity(DEFAULT_RUNNER_DOCKER_SECURITY_DIR)).toEqual(SECURITY)
  })

  it('stays equal when the profile changes in what both read (user, tmpfs mounts, options, sizes)', () => {
    const base = loadRunnerSecurityProfile()
    const changed: RunnerSecurityProfile = {
      ...base,
      user: { ...base.user, uid: 20002, gid: 20003 },
      tmpfs: [
        { path: '/tmp', sizeBytes: 512 * 1024, options: ['rw', 'noexec', 'nosuid', 'nodev'] },
        { path: '/run/nexgile', sizeBytes: 3 * 1024 ** 3 + 1, options: ['rw', 'noexec', 'nosuid', 'nodev'], uid: 20002, gid: 20003 },
      ],
    }
    expect(dockerSecurityFromProfile(changed, '/etc/nexgile/seccomp.json')).toEqual(dockerRunArgs({ seccompFile: '/etc/nexgile/seccomp.json' }, changed))
  })
})

// ---------------------------------------------------------------------------------------------------------------
// On a Docker daemon

const STUB = 'nexgile/runner-stub:dev'
const IMAGE = process.env.RUNNER_TEST_IMAGE?.trim() || STUB
const NETWORK = 'nexgile-run09-provider-test'
const bootstrapRoot = mkdtempSync(join(tmpdir(), 'run09-provider-'))

const skipReason: Promise<string | null> = (async () => {
  const info = await spawnDocker(['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 30_000 })
  if (info.code !== 0) return `docker info failed: ${(info.stderr.trim().split('\n')[0] ?? '').slice(0, 200)}`
  if ((await spawnDocker(['image', 'inspect', '--format', '{{.Id}}', IMAGE])).code !== 0) {
    return `the image ${IMAGE} is not present (docker build -t ${STUB} apps/platform-api/test/fixtures/runner-stub, or set RUNNER_TEST_IMAGE)`
  }
  // On a host with AppArmor (GitHub's Ubuntu runners), Docker refuses to start a runner whose profile is not loaded
  const security = await spawnDocker(['info', '--format', '{{json .SecurityOptions}}'], { timeoutMs: 30_000 })
  if (security.stdout.includes('name=apparmor')) {
    const probe = await spawnDocker(['run', '--rm', '--security-opt', 'apparmor=nexgile-runner', '--entrypoint', 'true', IMAGE], { timeoutMs: 120_000 })
    if (probe.code !== 0) return 'the Docker host has AppArmor and the nexgile-runner profile is not loaded (sudo infra/runner/security/load-apparmor.sh)'
  }
  return null
})()

const inner = new DockerRunnerProvider({ env: 'test', network: NETWORK, platformUrl: 'http://host.docker.internal:8081', bootstrapDir: join(bootstrapRoot, 'runner-bootstrap'), devGhCaFile: join(bootstrapRoot, 'no-cert.pem') })

/**
 * The volumes this file's runners used (`ensureVolume`, and the workspace volume a create or wake mounts): the only
 * ones its clean-up may remove. The local stack's own `nexgile-ws-*` volumes, kept while a deleted workspace's
 * retention runs, are never touched (dev209, #501).
 */
const testVolumes = new Set<string>()
const recordVolume = (spec: RunnerSpec) => testVolumes.add(inner.volumeRefOf(spec.workspaceId))

/** PLT-07's provider with every new or woken spec given RUN-09's profile */
const provider: RunnerProvider = {
  name: inner.name,
  runnerPlatformUrl: inner.runnerPlatformUrl,
  reachableFromRunner: url => inner.reachableFromRunner(url),
  ensureVolume: async (spec) => {
    recordVolume(spec)
    const made = await inner.ensureVolume(secured(spec))
    testVolumes.add(made.volumeRef)
    return made
  },
  create: spec => (recordVolume(spec), inner.create(secured(spec))),
  start: ref => inner.start(ref),
  wake: (ref, spec) => (recordVolume(spec), inner.wake(ref, secured(spec))),
  stop: (ref, opts) => inner.stop(ref, opts),
  delete: ref => inner.delete(ref),
  deleteVolume: ref => inner.deleteVolume(ref),
  status: ref => inner.status(ref),
  listManaged: () => inner.listManaged(),
  onRunning: ref => inner.onRunning(ref),
}

async function docker(...args: string[]) {
  return spawnDocker(args, { timeoutMs: 120_000 })
}

async function until(fn: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await fn())) {
    if (Date.now() > deadline) throw new Error(`${what} within ${ms} ms`)
    await Bun.sleep(100)
  }
}

async function healthy(ref: string): Promise<boolean> {
  const s = await inner.status(ref)
  if (s.phase !== 'running' || !s.endpoint) return false
  try {
    const res = await fetch(s.endpoint.healthUrl, { signal: AbortSignal.timeout(1000) })
    await res.body?.cancel()
    return res.status === 200
  } catch {
    return false
  }
}

// Removes this file's containers and volumes only; Docker calls can be slow on a busy host, hence its own timeout.
afterAll(async () => {
  if (!(await skipReason)) {
    const left = await docker('container', 'ls', '-aq', '--filter', `network=${NETWORK}`)
    for (const id of left.stdout.split('\n').filter(Boolean)) await docker('container', 'rm', '-f', id)
    for (const v of testVolumes) {
      const users = await docker('container', 'ls', '-aq', '--filter', `volume=${v}`)
      // deleteVolume also removes the overlay's three layer volumes (RUN-09 check 2).
      if (!users.stdout.trim()) await inner.deleteVolume(v).catch(() => {})
    }
    await docker('network', 'rm', NETWORK)
  }
  rmSync(bootstrapRoot, { recursive: true, force: true })
}, 60_000)

runProviderContract(
  'docker with the RUN-09 profile',
  async () => {
    const reason = await skipReason
    if (reason) return { skip: reason }
    return {
      provider,
      image: IMAGE,
      runningWithinMs: 60_000,
      volume: {
        async write(ref, path, text) {
          // Waits for the stub to answer first: until its SIGTERM handler is in place, a stop is ignored by PID 1 and
          // ends in SIGKILL (exit 137, phase failed), which the contract's stop step would wait on in vain.
          await until(() => healthy(ref), 30_000, 'the runner answers its health URL')
          const r = await docker('container', 'exec', ref, 'sh', '-c', 'mkdir -p /data/workspace && printf %s "$2" > "/data/workspace/$1"', 'sh', path, text)
          if (r.code !== 0) throw new Error(`docker exec write failed: ${r.stderr}`)
        },
        async read(ref, path) {
          await until(() => healthy(ref), 30_000, 'the runner answers its health URL')
          const r = await docker('container', 'exec', ref, 'cat', `/data/workspace/${path}`)
          return r.code === 0 ? r.stdout : null
        },
      },
    }
  },
  { timeoutMs: 180_000 },
)

describe('a runner the provider started with the RUN-09 profile', () => {
  let reason: string | null = null
  beforeAll(async () => {
    reason = await skipReason
    if (reason) console.log(`[docker-provider] skipped: ${reason}`)
  })

  it(
    'is read-only, uid 10001, without capabilities, under both profiles, limited by its class, and healthy',
    async () => {
      if (reason) return
      const spec = contractSpec(IMAGE)
      const { volumeRef } = await provider.ensureVolume(spec)
      const { providerRef } = await provider.create(spec)
      try {
        await provider.start(providerRef)
        await until(() => healthy(providerRef), 60_000, 'the runner answers its health URL')
        const [c] = JSON.parse((await docker('container', 'inspect', providerRef)).stdout) as Array<Record<string, any>>
        expect(c?.Config?.User).toBe('10001:10001')
        expect(c?.HostConfig?.ReadonlyRootfs).toBe(true)
        expect(c?.HostConfig?.CapDrop).toEqual(['ALL'])
        expect(c?.HostConfig?.CapAdd ?? null).toBeNull()
        expect(c?.HostConfig?.Privileged).toBe(false)
        const opts = c?.HostConfig?.SecurityOpt as string[]
        expect(opts).toContain('no-new-privileges')
        expect(opts.some(o => o.startsWith('seccomp='))).toBe(true)
        expect(c?.HostConfig?.PidsLimit).toBe(RESOURCE_CLASSES.small.pids)
        expect(c?.HostConfig?.Memory).toBe(RESOURCE_CLASSES.small.memoryMiB * 1024 * 1024)
        expect(c?.HostConfig?.MemorySwap).toBe(RESOURCE_CLASSES.small.memoryMiB * 1024 * 1024)
        expect(Object.keys(c?.HostConfig?.Tmpfs ?? {}).sort()).toEqual(['/run/nexgile', '/tmp'])
        expect(c?.HostConfig?.NetworkMode).toBe(NETWORK)
        // From inside: not root, no capability, the root cannot be written, /data can
        const inside = await docker('container', 'exec', providerRef, 'sh', '-c', 'id -u; grep CapEff /proc/self/status | tr -s "\\t " " "; touch /root-write 2>&1 || echo root-read-only; touch /data/workspace/w && echo data-ok')
        expect(inside.stdout.split('\n')).toEqual(['10001', 'CapEff: 0000000000000000', expect.stringContaining('Read-only file system'), 'root-read-only', 'data-ok', ''])
      } finally {
        await provider.delete(providerRef)
        await provider.deleteVolume(volumeRef)
      }
    },
    120_000,
  )
})
