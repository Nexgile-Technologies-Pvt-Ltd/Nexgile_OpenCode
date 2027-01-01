/**
 * OPS-01 step 1: the prerequisite check of the local cloud stack (version parsing, the WSL path
 * rule, the port check) with fake probes, plus the real port probe against a port this test holds.
 */
import { describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:net'
import { compareVersions, doctorNotes, doctorPassed, formatDoctor, parseVersion, portInUse, runDoctor, versionAtLeast, wslCheckoutProblem, type DoctorProbe } from '../doctor.ts'
import { STACK_PORTS } from '../ports.ts'

function probe(overrides: Partial<DoctorProbe> = {}): DoctorProbe {
  return {
    bunVersion: async () => '1.4.4',
    gitVersion: async () => 'git version 2.43.0',
    dockerServer: async () => ({ version: '27.3.1' }),
    composeVersion: async () => '2.29.7',
    dockerMemoryBytes: async () => 8 * 1024 ** 3,
    portInUse: async () => false,
    freeDiskBytes: () => 50 * 1000 ** 3,
    kernelRelease: () => '6.8.0-49-generic',
    imagePresent: async () => true,
    runnerImageAge: async () => null,
    runnerAppArmor: async () => 'none',
    ...overrides,
  }
}

const run = (p: Partial<DoctorProbe>, extra: { env?: Record<string, string>; repoRoot?: string; profiles?: string[]; ownPorts?: Set<number> } = {}) =>
  runDoctor({ repoRoot: extra.repoRoot ?? '/home/dev/src/Nexgile_OpenCode', env: extra.env ?? {}, profiles: extra.profiles, ownPorts: extra.ownPorts, probe: probe(p) })

const row = (results: Awaited<ReturnType<typeof run>>, check: string) => results.find(r => r.check === check)!

describe('version parsing', () => {
  it('reads the versions the tools print on each OS', () => {
    expect(parseVersion('1.3.10')).toEqual([1, 3, 10])
    expect(parseVersion('git version 2.39.5 (Apple Git-154)')).toEqual([2, 39, 5])
    expect(parseVersion('git version 2.43.0.windows.1')).toEqual([2, 43, 0])
    expect(parseVersion('v2.22.0')).toEqual([2, 22, 0])
    expect(parseVersion('2.29.1-desktop.1')).toEqual([2, 29, 1])
    expect(parseVersion('24.0')).toEqual([24, 0, 0])
    expect(parseVersion('')).toBeNull()
    expect(parseVersion('Cannot connect to the Docker daemon')).toBeNull()
    expect(parseVersion(null)).toBeNull()
  })

  it('compares numerically, not as text', () => {
    expect(compareVersions([1, 3, 10], [1, 3, 9])).toBeGreaterThan(0)
    expect(compareVersions([1, 10, 0], [1, 9, 99])).toBeGreaterThan(0)
    expect(compareVersions([2, 22, 0], [2, 22, 0])).toBe(0)
    expect(versionAtLeast('1.3.9', '1.3.10')).toBe(false)
    expect(versionAtLeast('1.4.0', '1.3.10')).toBe(true)
    expect(versionAtLeast('v2.21.0', '2.22.0')).toBe(false)
    expect(versionAtLeast(null, '2.22.0')).toBe(false)
  })
})

describe('the WSL path rule', () => {
  it('refuses a checkout on a Windows drive inside WSL 2 only', () => {
    expect(wslCheckoutProblem('5.15.167.4-microsoft-standard-WSL2', '/mnt/c/Users/dev/Nexgile_OpenCode')).toContain('/mnt/c')
    expect(wslCheckoutProblem('5.15.167.4-microsoft-standard-WSL2', '/home/dev/src/Nexgile_OpenCode')).toBeNull()
    expect(wslCheckoutProblem('6.8.0-49-generic', '/mnt/c/Users/dev/repo')).toBeNull()
    expect(wslCheckoutProblem('4.4.0-19041-Microsoft', '/mnt/d/work/repo')).toContain('/mnt/d')
  })
})

describe('runDoctor', () => {
  it('passes on a machine with the prerequisites', async () => {
    const results = await run({})
    expect(doctorPassed(results)).toBe(true)
    expect(results.map(r => r.check)).toEqual(['Bun', 'Git', 'Docker Engine', 'Docker Compose', 'Ports free on 127.0.0.1', 'Disk', 'Memory for Docker'])
  })

  it('fails and names the problem: Bun older than 1.4.4', async () => {
    const results = await run({ bunVersion: async () => '1.3.10' })
    expect(doctorPassed(results)).toBe(false)
    expect(row(results, 'Bun').status).toBe('fail')
    expect(formatDoctor(results)).toContain('Bun 1.3.10 is older than 1.4.4')
  })

  it('fails and names the problem: Docker not running (and skips what needs it)', async () => {
    const results = await run({ dockerServer: async () => ({ error: 'not-running' }) }, { env: { NEXGILE_DEV_RUNNERS: 'provider' } })
    expect(row(results, 'Docker Engine')).toMatchObject({ status: 'fail', found: 'not running' })
    expect(formatDoctor(results)).toContain('Docker is not running')
    expect(row(results, 'Memory for Docker').status).toBe('skip')
    expect(row(results, 'Runner image').status).toBe('skip')
  })

  it('fails and names the problem: Docker not installed', async () => {
    const results = await run({ dockerServer: async () => ({ error: 'missing' }), composeVersion: async () => null })
    expect(formatDoctor(results)).toContain('Docker is not installed')
    expect(row(results, 'Docker Compose').status).toBe('fail')
  })

  it('fails and names the problem: Compose older than v2.22, and Docker older than 24', async () => {
    const results = await run({ composeVersion: async () => 'v2.21.0', dockerServer: async () => ({ version: '23.0.6' }) })
    expect(row(results, 'Docker Compose').status).toBe('fail')
    expect(row(results, 'Docker Engine').status).toBe('fail')
    expect(formatDoctor(results)).toContain('Docker Compose 2.21.0 is older than 2.22.0')
  })

  it('fails and names the problem: a required port in use, with the variable that moves it', async () => {
    const results = await run({ portInUse: async p => p === 5442 || p === 4100 })
    const ports = row(results, 'Ports free on 127.0.0.1')
    expect(ports.status).toBe('fail')
    expect(ports.found).toContain('5442 (PostgreSQL)')
    expect(ports.found).toContain('4100 (platform-api)')
    expect(ports.hint).toContain('NEXGILE_DEV_PG_PORT=<port>')
  })

  it('does not count the ports the stack itself holds (a second start while it runs)', async () => {
    const results = await run({ portInUse: async p => p === 5442 }, { ownPorts: new Set([5442]) })
    expect(row(results, 'Ports free on 127.0.0.1').status).toBe('ok')
    expect(row(results, 'Ports free on 127.0.0.1').found).toContain('1 held by the stack')
  })

  it('checks every plan port, the otel ports only with --profile=otel, and honours overrides', async () => {
    const asked: number[] = []
    await run({ portInUse: async p => { asked.push(p); return false } })
    expect(asked.sort((a, b) => a - b)).toEqual([1025, 4100, 4101, 4110, 4111, 4112, 4120, 4130, 4140, 4141, 4142, 4143, 4145, 4146, 5180, 5181, 5442, 8025, 9100, 9101, 9400, 9500, 9501])
    const withOtel: number[] = []
    await run({ portInUse: async p => { withOtel.push(p); return false } }, { profiles: ['otel'] })
    expect(withOtel).toContain(4318)
    expect(withOtel).toContain(3300)
    const moved: number[] = []
    await run({ portInUse: async p => { moved.push(p); return false } }, { env: { NEXGILE_DEV_PG_PORT: '15442' } })
    expect(moved).toContain(15442)
    expect(moved).not.toContain(5442)
  })

  it('fails and names the problem: a WSL checkout under /mnt/c', async () => {
    const results = await run({ kernelRelease: () => '5.15.167.4-microsoft-standard-WSL2' }, { repoRoot: '/mnt/c/Users/dev/Nexgile_OpenCode' })
    expect(row(results, 'WSL 2 checkout').status).toBe('fail')
    expect(formatDoctor(results)).toContain('clone it inside the Linux file system')
    const inside = await run({ kernelRelease: () => '5.15.167.4-microsoft-standard-WSL2' })
    expect(row(inside, 'WSL 2 checkout').status).toBe('ok')
  })

  it('checks disk and Docker memory', async () => {
    const results = await run({ freeDiskBytes: () => 3 * 1000 ** 3, dockerMemoryBytes: async () => 2 * 1024 ** 3 })
    expect(row(results, 'Disk').status).toBe('fail')
    expect(row(results, 'Memory for Docker').status).toBe('fail')
    // Docker Desktop's "4 GB" reads a little lower.
    const desktop = await run({ dockerMemoryBytes: async () => 3.84 * 1024 ** 3 })
    expect(row(desktop, 'Memory for Docker').status).toBe('ok')
  })

  it('checks the runner image only in provider mode, with the hint to build it', async () => {
    expect((await run({})).some(r => r.check === 'Runner image')).toBe(false)
    const missing = await run({ imagePresent: async () => false }, { env: { NEXGILE_DEV_RUNNERS: 'provider' } })
    expect(row(missing, 'Runner image')).toMatchObject({ status: 'fail' })
    expect(row(missing, 'Runner image').hint).toContain('bun run runner:image')
    const wrong = await run({}, { env: { NEXGILE_DEV_RUNNERS: 'kubernetes' } })
    expect(row(wrong, 'NEXGILE_DEV_RUNNERS').status).toBe('fail')
  })

  it('says when the runner image is older than the code, which is no failure', async () => {
    const provider = { env: { NEXGILE_DEV_RUNNERS: 'provider' } }
    const commit = 'b0c1d2e3f4a5968778695a4b3c2d1e0f00112233'
    const old = await run({ runnerImageAge: async () => ({ commit, changed: 213 }) }, provider)
    expect(row(old, 'Runner image')).toMatchObject({ status: 'ok', found: 'built from b0c1d2e3f4' })
    expect(doctorPassed(old)).toBe(true)
    expect(formatDoctor(old)).toContain('! Runner image: workspaces run older code than this checkout: 213 files of the image changed since. Build it again with `bun run runner:image`')
    const right = await run({ runnerImageAge: async () => ({ commit, changed: 0 }) }, provider)
    expect(row(right, 'Runner image').hint).toBeUndefined()
    expect(doctorNotes(right)).toEqual([])
    // an image without its commit, or of a commit that this checkout does not have
    expect(row(await run({}, provider), 'Runner image')).toMatchObject({ status: 'ok', found: 'present', hint: undefined })
  })

  it("checks RUN-09's AppArmor profile in provider mode once the image is there, with the command that loads it", async () => {
    const asked: string[] = []
    const runnerAppArmor = (answer: 'none' | 'loaded' | 'not-loaded') => async (image: string) => (asked.push(image), answer)
    expect((await run({ runnerAppArmor: runnerAppArmor('not-loaded') })).some(r => r.check === 'Runner AppArmor profile')).toBe(false)
    expect((await run({ imagePresent: async () => false, runnerAppArmor: runnerAppArmor('not-loaded') }, { env: { NEXGILE_DEV_RUNNERS: 'provider' } })).some(r => r.check === 'Runner AppArmor profile')).toBe(false)
    expect(asked).toEqual([])
    const notLoaded = await run({ runnerAppArmor: runnerAppArmor('not-loaded') }, { env: { NEXGILE_DEV_RUNNERS: 'provider' } })
    expect(row(notLoaded, 'Runner AppArmor profile')).toMatchObject({ status: 'fail', found: 'nexgile-runner not loaded' })
    expect(row(notLoaded, 'Runner AppArmor profile').hint).toContain('sudo infra/runner/security/load-apparmor.sh')
    expect(doctorPassed(notLoaded)).toBe(false)
    expect(asked).toEqual(['nexgile/cloud-runner:dev'])
    expect(row(await run({ runnerAppArmor: runnerAppArmor('loaded') }, { env: { NEXGILE_DEV_RUNNERS: 'provider' } }), 'Runner AppArmor profile')).toMatchObject({ status: 'ok', found: 'nexgile-runner loaded' })
    expect(row(await run({ runnerAppArmor: runnerAppArmor('none') }, { env: { NEXGILE_DEV_RUNNERS: 'provider' } }), 'Runner AppArmor profile')).toMatchObject({ status: 'ok', found: 'the Docker host has no AppArmor' })
  })

  it('a port override that is not a number is an error, not a silent default', async () => {
    await expect(run({}, { env: { NEXGILE_DEV_WEB_PORT: 'eighty' } })).rejects.toThrow('NEXGILE_DEV_WEB_PORT=eighty is not a port number')
  })

  it('runs its checks in parallel (cloud:dev fast path under 2 s)', async () => {
    const slow = <T>(v: T) => () => new Promise<T>(r => setTimeout(() => r(v), 150))
    const started = performance.now()
    await run({ bunVersion: slow('1.4.4'), gitVersion: slow('2.43.0'), composeVersion: slow('2.29.0'), dockerServer: slow({ version: '27.0.0' }), portInUse: slow(false) })
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('portInUse (the real bind test)', () => {
  it('sees a port held on 127.0.0.1 and a free one', async () => {
    const server: Server = createServer()
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    const held = (server.address() as { port: number }).port
    try {
      expect(await portInUse(held)).toBe(true)
    } finally {
      await new Promise<void>(r => server.close(() => r()))
    }
    expect(await portInUse(held)).toBe(false)
  })

  it('every stack port has a NEXGILE_DEV_ variable and a unique number', () => {
    expect(new Set(STACK_PORTS.map(p => p.default)).size).toBe(STACK_PORTS.length)
    for (const p of STACK_PORTS) expect(p.env).toMatch(/^NEXGILE_DEV_[A-Z0-9_]+_PORT$/)
  })
})
