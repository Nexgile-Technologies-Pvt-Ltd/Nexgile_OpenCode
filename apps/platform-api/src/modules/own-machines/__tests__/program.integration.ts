/**
 * MCH-9 (#2334): the program itself, as a customer runs it (`nexgile-machine pair`, `run`), with real containers of the runner image on this computer, and
 * platform-api on a database. Everything goes through the one connection that the program opened: the contract of runners and that of snapshots, a terminal's way,
 * what a runner asks the platform, the program's end and its return, and a machine that is removed.
 *
 * The runner that starts is the stand-in of the Docker provider's tests, put into the real image: the sandbox and the network gateway are the real ones, and it goes on
 * without a platform that knows it. With the real runner, from the web app's routes to a terminal: walk.integration.ts.
 *
 * Skipped with a printed reason without Docker or without the image (`RUNNER_TEST_IMAGE`, default `nexgile/cloud-runner:dev`; `bun run runner:image`).
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { contractSpec, runProviderContract } from '../../runners/provider-contract.ts'
import { spawnDocker, VOLUME_PREFIX, containerName } from '../../runners/providers/docker.ts'
import type { OwnMachineRunnerProvider } from '../../runners/providers/own-machines.ts'
import { volumeSpec, type RunnerSpec } from '../../runners/provider.ts'
import { runSnapshotContract } from '../../runners/volume-snapshots-contract.ts'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'

setDefaultTimeout(180_000)

const REAL = process.env.RUNNER_TEST_IMAGE?.trim() || 'nexgile/cloud-runner:dev'
const IMAGE = 'nexgile/own-machine-test:dev'
const STUB = resolve(import.meta.dir, '../../../../test/fixtures/runner-stub')
const MAIN = resolve(import.meta.dir, '../../../../../own-machine/src/main.ts')
const docker = (...args: string[]) => spawnDocker(args, { timeoutMs: 120_000 })

const skipReason: Promise<string | null> = (async () => {
  const info = await docker('info', '--format', '{{.ServerVersion}}')
  if (info.code !== 0 || !info.stdout.trim()) return 'docker info failed'
  if ((await docker('image', 'inspect', '--format', '{{.Id}}', REAL)).code !== 0) return `the image ${REAL} is not present (RUNNER_TEST_IMAGE)`
  const context = mkdtempSync('/tmp/nxm-image-')
  cpSync(join(STUB, 'stub.ts'), join(context, 'stub.ts'))
  // refused by a platform, it would end: it calls a port of the gateway on which nobody listens, and tries again
  writeFileSync(join(context, 'Dockerfile'), `FROM ${REAL}\nCOPY stub.ts /stub/stub.ts\nENTRYPOINT []\nCMD ["sh", "-c", "NEXGILE_PLATFORM_URL=http://platform.machine.internal:9 exec bun /stub/stub.ts"]\n`)
  const built = await docker('build', '--pull=false', '-t', IMAGE, context)
  rmSync(context, { recursive: true })
  return built.code === 0 ? null : `the image for the test could not be built: ${built.stderr.trim().split('\n').at(-1)}`
})()

class Program {
  readonly folder = mkdtempSync('/tmp/nxm-')
  readonly settings = join(this.folder, 'settings.json')
  machineId = ''
  private child: ReturnType<typeof Bun.spawn> | null = null
  readonly lines: Array<Record<string, unknown>> = []

  constructor(server: string, settings: object = {}) {
    writeFileSync(this.settings, JSON.stringify({ server, image: IMAGE, updates: { automatic: false }, ...settings }))
  }

  async run(...words: string[]): Promise<{ code: number; text: string }> {
    const ran = Bun.spawn([process.execPath, MAIN, ...words, '--settings', this.settings, '--folder', this.folder], { stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH, HOME: process.env.HOME } })
    const text = await new Response(ran.stdout).text()
    return { code: await ran.exited, text }
  }

  start(): void {
    this.child = Bun.spawn([process.execPath, MAIN, 'run', '--settings', this.settings, '--folder', this.folder], { stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH, HOME: process.env.HOME } })
    void (async () => {
      let rest = ''
      const words = new TextDecoder()
      for await (const part of this.child!.stdout as ReadableStream<Uint8Array> as unknown as AsyncIterable<Uint8Array>) {
        const all = (rest + words.decode(part, { stream: true })).split('\n')
        rest = all.pop()!
        for (const line of all) this.lines.push(JSON.parse(line))
      }
    })()
  }

  async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    this.child?.kill(signal)
    await this.child?.exited
    this.child = null
  }

  status = async () => (await this.run('status')).text
}

interface Real {
  m: MachinesWorld
  program: Program
  provider: OwnMachineRunnerProvider
}
let made: Real | null = null
/** One program and one database for all tests of this file. */
async function real(): Promise<Real | { skip: string }> {
  const skip = await skipReason
  if (skip) return { skip }
  if (made) return made
  const m = await machinesWorld('prog')
  const program = new Program(m.network.url)
  const { code, text } = await program.run('pair', (await m.key()).key, '--no-service')
  if (code !== 0) throw new Error(text)
  program.machineId = JSON.parse(readFileSync(join(program.folder, 'machine.json'), 'utf8')).machineId
  program.start()
  await until(async () => (await m.shown(program.machineId)).state === 'works', 30_000, 'the program is connected')
  const provider = m.copies[0]!.machines.runners.providerFor({ orgId: m.ctx.orgA.id, machineId: program.machineId })
  made = { m, program, provider }
  return made
}
/** What the program said last, when a test waited in vain. */
const heard = <T>(program: Program, waited: Promise<T>): Promise<T> =>
  waited.catch((err: unknown) => {
    console.log(program.lines.slice(-20).map((l) => JSON.stringify(l)).join('\n'))
    throw err
  })
async function mustReal(): Promise<Real | null> {
  const r = await real()
  return 'skip' in r ? null : r
}

afterAll(async () => {
  if (!made) return
  const { m, program } = made
  await program.stop()
  const removed = await program.run('remove', '--yes')
  if (removed.code !== 0) console.log(removed.text)
  rmSync(program.folder, { recursive: true, force: true })
  await m.close()
})

const imageId = async () => (await docker('image', 'inspect', '--format', '{{.Id}}', IMAGE)).stdout.trim()
const inside = async (ref: string, script: string, ...args: string[]) => docker('container', 'exec', ref, 'sh', '-c', script, 'sh', ...args)
const healthOf = async (provider: OwnMachineRunnerProvider, ref: string): Promise<number | null> => {
  const { endpoint } = await provider.status(ref)
  return endpoint ? fetch(endpoint.healthUrl, { signal: AbortSignal.timeout(3_000) }).then((r) => r.status).catch(() => null) : null
}

runProviderContract(
  'own-machines, the program with real containers',
  async () => {
    const r = await real()
    if ('skip' in r) return r
    return {
      provider: r.provider,
      image: await imageId(),
      runningWithinMs: 60_000,
      volume: {
        async write(ref, path, text) {
          const w = await inside(ref, 'mkdir -p /data/workspace && printf %s "$2" > "/data/workspace/$1"', path, text)
          if (w.code !== 0) throw new Error(w.stderr)
        },
        async read(ref, path) {
          await until(async () => (await healthOf(r.provider, ref)) === 200, 60_000, 'the runner answers')
          const w = await inside(ref, 'cat "/data/workspace/$1"', path)
          return w.code === 0 ? w.stdout : null
        },
      },
    }
  },
  { timeoutMs: 240_000 },
)

runSnapshotContract(
  'own-machines, the program with real volumes',
  async () => {
    const r = await real()
    if ('skip' in r) return r
    const image = await imageId()
    const inVolume = async (ref: string, script: string, args: string[], input?: Uint8Array) => {
      const ran = Bun.spawn(['docker', 'run', '--rm', '-i', '--network', 'none', '--user', '0', '-v', `${ref}:/v`, '--entrypoint', 'sh', image, '-c', script, 'sh', ...args], { stdin: input ?? 'ignore', stdout: 'pipe', stderr: 'pipe' })
      const [stdout, code] = [new Uint8Array(await new Response(ran.stdout).arrayBuffer()), await ran.exited]
      return { code, stdout, stderr: await new Response(ran.stderr).text() }
    }
    return {
      snapshots: r.provider,
      region: 'own-machine',
      otherRegion: 'elsewhere',
      crossRegionCopy: 'never',
      largeFileBytes: 8 * 1024 * 1024,
      createVolume: async (workspace) => (await r.provider.ensureVolume(contractSpec(image, workspace))).volumeRef,
      deleteVolume: (ref) => r.provider.deleteVolume(ref),
      async writeFile(ref, path, bytes) {
        const w = await inVolume(ref, 'mkdir -p "$(dirname "/v/$1")" && cat > "/v/$1"', [path], bytes)
        if (w.code !== 0) throw new Error(w.stderr)
      },
      async readFile(ref, path) {
        const w = await inVolume(ref, 'test -f "/v/$1" && cat "/v/$1"', [path])
        return w.code === 0 ? w.stdout : null
      },
    }
  },
  { timeoutMs: 240_000 },
)

describe('the program with a real container', () => {
  let spec: RunnerSpec
  let ref = ''
  test('its runner is confined as ours, on a network of its own, and asks the platform through the connection alone', async () => {
    const r = await mustReal()
    if (!r) return
    spec = { ...contractSpec(await imageId(), { orgId: r.m.ctx.orgA.id, workspaceId: Bun.randomUUIDv7() }), volume: volumeSpec('small') }
    spec.env = { ...spec.env, NEXGILE_ENV: 'development', NEXGILE_EGRESS_PRIVATE_ALLOW: '10.0.0.0/8', LD_PRELOAD: '/data/x.so' }
    await r.provider.ensureVolume(spec)
    ref = (await r.provider.create(spec)).providerRef
    await r.provider.start(ref)
    await until(async () => (await healthOf(r.provider, ref)) === 200, 60_000, 'the runner answers')
    const [seen] = JSON.parse((await docker('container', 'inspect', ref)).stdout)
    expect(seen.HostConfig).toMatchObject({ Privileged: false, ReadonlyRootfs: true, CapDrop: ['ALL'], NetworkMode: `nexgile-egress-${spec.workspaceId}` })
    expect(seen.HostConfig.SecurityOpt.join(' ')).toContain('no-new-privileges')
    expect(seen.HostConfig.SecurityOpt.join(' ')).toContain('seccomp=')
    expect(seen.HostConfig.PortBindings).toEqual({})
    expect(Object.keys(seen.NetworkSettings.Networks)).toEqual([`nexgile-egress-${spec.workspaceId}`])
    expect(seen.Config.Labels['nexgile.machine']).toBe(r.program.machineId)
    const env = (seen.Config.Env as string[]).map((e) => e.split('=')[0])
    expect(env).not.toContain('LD_PRELOAD')
    expect(env).not.toContain('NEXGILE_EGRESS_PRIVATE_ALLOW')
    expect(seen.Config.Env.join('\n')).not.toContain(spec.bootstrapToken)
    // the one address of the platform is there; the token of the contract is one that it does not know
    const register = await inside(ref, 'curl -s -o /dev/null -w "%{http_code}" -X POST -H "content-type: application/json" -d "{}" "$1"', `${r.provider.runnerPlatformUrl}/internal/v1/runner/register`)
    expect(register.stdout).toMatch(/^4\d\d$/)
    const other = await inside(ref, 'curl -s -w "%{http_code}" "$1"', `${r.provider.runnerPlatformUrl}/internal/v1/anything`)
    expect(other.stdout).toContain('404')
    const jwks = await inside(ref, 'curl -s "$1"', `${r.provider.runnerPlatformUrl}/internal/v1/jwks.json`)
    expect(JSON.parse(jwks.stdout).keys).toBeArray()
  })

  test('no way out of the workspace to the machine: not to its ports, not to Docker, not to another workspace, not past the lists', async () => {
    const r = await mustReal()
    if (!r) return
    const listener = Bun.serve({ hostname: '0.0.0.0', port: 0, fetch: () => new Response('the machine') })
    try {
      const network = JSON.parse((await docker('network', 'inspect', `nexgile-egress-${spec.workspaceId}`)).stdout)[0]
      expect(network.Internal).toBe(true)
      const [subnet] = network.IPAM.Config as Array<{ Subnet: string }>
      const first = subnet!.Subnet.replace(/\.0\/\d+$/, '.1')
      const outside = JSON.parse((await docker('network', 'inspect', 'nexgile-machine')).stdout)[0].IPAM.Config[0]
      const gate = outside.Gateway ?? outside.Subnet.replace(/\.0\/\d+$/, '.1')
      const own = Object.values((await import('node:os')).networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal).map((a) => a!.address)
      for (const address of new Set([first, gate, ...own, '127.0.0.1', '169.254.169.254'])) {
        for (const words of ['--noproxy "*"', '']) {
          const tried = await inside(ref, `curl -s -m 4 ${words} "$1" || true`, `http://${address}:${listener.port}/`)
          expect([address, words, tried.stdout.includes('the machine')]).toEqual([address, words, false])
        }
      }
      const named = await inside(ref, 'curl -s -m 4 "$1" || true; ls /var/run/docker.sock /run/docker.sock /run/nexgile-platform 2>&1 || true', `http://localhost.localdomain:${listener.port}/`)
      expect(named.stdout).not.toContain('the machine')
      expect(named.stdout).not.toMatch(/^\/(?:var\/)?run/m)
    } finally {
      await listener.stop(true)
    }
  })

  test('the program ends and comes back, also killed: the runner goes on, and is reached again', async () => {
    const r = await mustReal()
    if (!r) return
    const began = JSON.parse((await docker('container', 'inspect', ref)).stdout)[0].State.StartedAt
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      await r.program.stop(signal)
      r.program.start()
      await heard(r.program, until(async () => (await healthOf(r.provider, ref).catch(() => null)) === 200, 40_000, `the runner is reached after ${signal}`))
    }
    expect(JSON.parse((await docker('container', 'inspect', ref)).stdout)[0].State.StartedAt).toBe(began)
    const jwks = await until(async () => (await inside(ref, 'curl -s -m 5 "$1"', `${r.provider.runnerPlatformUrl}/internal/v1/jwks.json`)).stdout.includes('"keys"'), 20_000, 'the runner reaches the platform again')
    expect(jwks).toBe(true)
  })

  test('what is not of this machine is not touched, whatever the platform names', async () => {
    const r = await mustReal()
    if (!r) return
    const other = `customers-own-${Bun.randomUUIDv7()}`
    const image = await imageId()
    const run = await docker('run', '-d', '--name', other, '-v', `${other}:/v`, '--entrypoint', 'sleep', image, '600')
    expect(run.code).toBe(0)
    // one that looks like ours, of a person who tries something out with our image on the same computer
    const alike = containerName(Bun.randomUUIDv7())
    expect((await docker('run', '-d', '--name', alike, '--entrypoint', 'sleep', image, '600')).code).toBe(0)
    try {
      for (const name of [other, alike]) {
        expect((await r.provider.status(name)).phase).toBe('absent')
        await r.provider.stop(name, { graceSeconds: 1 })
        await r.provider.delete(name)
      }
      await r.provider.deleteVolume(other)
      expect((await docker('container', 'inspect', '--format', '{{.State.Running}}', other, alike)).stdout.trim()).toBe('true\ntrue')
      expect((await docker('volume', 'inspect', other)).code).toBe(0)
      expect((await r.provider.listManaged()).some((one) => one.providerRef === alike)).toBe(false)
    } finally {
      await docker('rm', '-f', other, alike)
      await docker('volume', 'rm', other)
    }
  })

  test('status and check say how it is; a second program with the folder does not start', async () => {
    const r = await mustReal()
    if (!r) return
    const status = await r.program.run('status')
    expect(status.text).toContain('✓ Connected to')
    expect(status.text).toContain('✓ The image of the workspaces is ready')
    expect(status.code).toBe(0)
    const check = await r.program.run('check')
    expect(check.text).toContain("✓ A workspace's sandbox starts")
    expect(check.text).toContain('✓ Nexgile answers')
    const second = await r.program.run('work')
    expect(JSON.parse(second.text)).toMatchObject({ event: 'program.cannot_work', message: expect.stringContaining('Another nexgile-machine runs') })
    expect(second.code).toBe(78)
  })

  test('a removed machine stops its runners, keeps the disks, and takes everything away when it is told to', async () => {
    const r = await mustReal()
    if (!r) return
    const gone = await r.m.copies[0]!.app.call(r.m.ctx.members.A.admin, 'DELETE', `/api/v1/orgs/${r.m.ctx.orgA.id}/machines/${r.program.machineId}`, { confirmName: (await r.m.shown(r.program.machineId)).name })
    expect(gone.status).toBeLessThan(300)
    await until(async () => (await docker('container', 'inspect', '--format', '{{.State.Running}}', ref)).stdout.trim() !== 'true', 60_000, 'the runner is stopped')
    const volume = `${VOLUME_PREFIX}${spec.workspaceId}`
    expect((await docker('volume', 'inspect', volume)).code).toBe(0)
    expect(await r.program.status()).toContain('This machine was removed from the organisation')
    expect((await r.program.run('remove', '--yes')).text).toContain('It runs. Stop it first')
    await r.program.stop()
    const removed = await r.program.run('remove', '--yes')
    expect([removed.code, removed.text]).toEqual([0, expect.stringContaining('Everything is gone')])
    const label = `label=nexgile.machine=${r.program.machineId}`
    for (const list of [['ps', '-aq'], ['volume', 'ls', '-q'], ['network', 'ls', '-q']]) expect([list, (await docker(...list, '--filter', label)).stdout.trim()]).toEqual([list, ''])
  })
})
