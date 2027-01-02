/**
 * What the service asks of a Docker Engine, against a made-up one. Real boxes of a real one are in infra/tests/agent-box.test.ts.
 */
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DockerBoxes } from '../docker.ts'
import { NoBox } from '../maker.ts'
import { LIMITS } from '../testing/index.ts'

const folder = mkdtempSync(join(tmpdir(), 'made-up-docker-'))
const open: Array<{ stop(force?: boolean): unknown }> = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((server) => server.stop(true)))
  rmSync(folder, { recursive: true, force: true })
})

const options = { image: 'registry.acme.test/agent-box:1', installation: 'acme', limits: LIMITS, processors: 1, gvisor: 'runsc' }
const engine = (asked: string[], { runtimes = { runsc: {} }, system = 'linux', hasImage = true, refuses = '' } = {}) => (request: Request) => {
  const { pathname } = new URL(request.url)
  asked.push(`${request.method} ${pathname}`)
  if (pathname === '/v1.44/info') return Response.json({ Runtimes: runtimes, OSType: system })
  if (pathname.startsWith('/v1.44/images/') && pathname.endsWith('/json')) return hasImage ? Response.json({ Id: 'sha256:1' }) : Response.json({ message: 'No such image' }, { status: 404 })
  if (refuses) return Response.json({ message: refuses }, { status: 500 })
  return Response.json({}, { status: 200 })
}

/** Docker answers at a socket on Linux and on macOS, and over the network everywhere. */
const HAS_SOCKET = process.platform !== 'win32'

test('the engine, the cluster and the service are asked directly, also in a company whose requests go through a proxy', async () => {
  const asked: Record<'socket' | 'address' | 'cluster' | 'service' | 'proxy', string[]> = { socket: [], address: [], cluster: [], service: [], proxy: [] }
  const socket = join(folder, 'docker.sock')
  const at = (fetch: (request: Request) => Response) => {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch })
    open.push(server)
    return `http://127.0.0.1:${server.port}`
  }
  if (HAS_SOCKET) open.push(Bun.serve({ unix: socket, fetch: engine(asked.socket) }))
  const proxy = at(engine(asked.proxy))
  const places = { socket: `unix://${socket}`, address: at(engine(asked.address)), cluster: at(engine(asked.cluster)), service: at(engine(asked.service)) }
  // a program of its own: Bun reads the variables of a proxy when it starts
  const program = `import { DockerBoxes, KubernetesBoxes, RemoteBoxes } from ${JSON.stringify(join(import.meta.dir, '../index.ts'))}
const [options, places] = [${JSON.stringify(options)}, ${JSON.stringify(places)}]
for (const address of [${HAS_SOCKET ? 'places.socket, ' : ''}places.address]) await new DockerBoxes({ ...options, address }).check(AbortSignal.timeout(5000))
await new KubernetesBoxes({ ...options, namespace: 'boxes', runtimeClass: 'gvisor', api: { address: places.cluster, token: async () => 'made-up' } }).check(AbortSignal.timeout(5000))
await new RemoteBoxes({ address: places.service, key: 'made-up' }).state()
console.log('all')`
  const child = Bun.spawn(['bun', '-e', program], { cwd: tmpdir(), env: { PATH: process.env.PATH, HTTP_PROXY: proxy, http_proxy: proxy, HTTPS_PROXY: proxy, https_proxy: proxy }, stdout: 'pipe', stderr: 'pipe' })
  const [said, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  expect([wrong, said.trim()]).toEqual(['', 'all'])
  const both = ['GET /v1.44/info', 'GET /v1.44/images/registry.acme.test%2Fagent-box%3A1/json']
  expect(asked).toEqual({ socket: HAS_SOCKET ? both : [], address: both, cluster: ['GET /api/v1/namespaces/boxes/pods'], service: ['GET /v1/state'], proxy: [] })
})

const boxesOf = (settings: Parameters<typeof engine>[1]) => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: engine([], settings) })
  open.push(server)
  return new DockerBoxes({ ...options, address: `http://127.0.0.1:${server.port}` })
}

test('what is missing has a sentence', async () => {
  const at = (settings: Parameters<typeof engine>[1]) => boxesOf(settings).check(AbortSignal.timeout(5000))
  await expect(at({ runtimes: {} as never })).rejects.toThrow('Docker has no runtime "runsc". Install gVisor, or name another one.')
  await expect(at({ system: 'windows' })).rejects.toThrow('has no Linux containers')
  await expect(at({ hasImage: false })).rejects.toThrow('The image of the box is not there and cannot be loaded: registry.acme.test/agent-box:1')
  if (HAS_SOCKET) await expect(new DockerBoxes({ ...options, address: `unix://${folder}/nowhere.sock` }).check(AbortSignal.timeout(5000))).rejects.toThrow(`Docker does not answer at unix://${folder}/nowhere.sock (`)
})

test('a full disk is said without the place on the machine, and every other word of the engine is given on', async () => {
  const make = (refuses: string) => boxesOf({ refuses }).make(AbortSignal.timeout(5000))
  await expect(make('write /var/lib/docker/containers/9a74/hosts: no space left on device')).rejects.toThrow(new NoBox('The disk of Docker is full, so it makes no new box.'))
  await expect(make('unknown runtime specified')).rejects.toThrow('Docker refused it (500): unknown runtime specified')
})

test('who asked goes away while Docker makes the box: it is taken away, since Docker makes it all the same', async () => {
  const there = new Set<string>()
  const gone = new AbortController()
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname.endsWith('/containers/create')) {
        there.add('c1')
        gone.abort()
        await Bun.sleep(20)
        return Response.json({ Id: 'c1' }, { status: 201 })
      }
      if (request.method === 'DELETE') return new Response(null, { status: there.delete(pathname.split('/').at(-1)!) ? 204 : 404 })
      return Response.json({ message: 'nobody asks for that' }, { status: 500 })
    },
  })
  open.push(server)
  const boxes = new DockerBoxes({ ...options, address: `http://127.0.0.1:${server.port}` })
  expect(await boxes.make(gone.signal).then(() => 'made', (error: Error) => error.name)).toBe('AbortError')
  expect([...there]).toEqual([])
  // whoever is gone before that has none made
  expect(await boxes.make(gone.signal).then(() => 'made', (error: Error) => error.name)).toBe('AbortError')
  expect([...there]).toEqual([])
})

test('a workbench starts what is written to its folder, from the image and with the limits of its own call, and only gVisor lets it ask the kernel for more', async () => {
  const made: Array<{ Image: string; HostConfig: Record<string, unknown> }> = []
  const looked: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname.endsWith('/info')) return Response.json({ Runtimes: { runsc: {} }, OSType: 'linux' })
      if (pathname.includes('/images/')) {
        looked.push(decodeURIComponent(pathname.split('/')[3]!))
        return pathname.includes('missing') ? Response.json({ message: 'No such image' }, { status: 404 }) : Response.json({})
      }
      if (pathname.endsWith('/create')) made.push((await request.json()) as never)
      return Response.json({ message: 'enough' }, { status: 500 })
    },
  })
  open.push(server)
  const at = { ...options, address: `http://127.0.0.1:${server.port}` }
  const [node, java] = ['registry.acme.test/agent-workbench-node:1', 'registry.acme.test/agent-workbench-java:1']
  const signal = AbortSignal.timeout(5000)
  // every image has to be there before the first call
  await new DockerBoxes({ ...at, images: [options.image, node, java], startsFiles: true }).check(signal)
  expect(looked).toEqual([options.image, node, java])
  await expect(new DockerBoxes({ ...at, images: [node, 'missing:1'], startsFiles: true }).check(signal)).rejects.toThrow('cannot be loaded: missing:1')

  const own = { image: node, limits: { ...LIMITS, memory: 3e8, disk: 2e8, processes: 50 }, processors: 0.5 }
  for (const [maker, more] of [[new DockerBoxes({ ...at, startsFiles: true }), own], [new DockerBoxes({ ...at, gvisor: null, startsFiles: true })], [new DockerBoxes(at)]] as const) await maker.make(signal, more).catch(() => {})
  const [workbench, weak, box] = made.map(({ Image, HostConfig: { Tmpfs, SecurityOpt, Memory, NanoCpus, CpuShares, PidsLimit, IpcMode, ShmSize } }) => ({ Image, Tmpfs: Tmpfs as Record<string, string>, seccomp: (SecurityOpt as string[]).find((one) => one.startsWith('seccomp='))!, Memory, NanoCpus, CpuShares, PidsLimit, IpcMode, ShmSize }))
  expect(workbench).toMatchObject({ Image: node, NanoCpus: 5e8, CpuShares: 256, IpcMode: 'private', ShmSize: 64 * 1024 * 1024, Tmpfs: { '/work': expect.stringMatching(/^size=200000000,exec,/), '/run/box': expect.stringContaining('noexec') } })
  expect(workbench!.Memory as number).toBeGreaterThan(3e8 + 2e8 + 64 * 1024 * 1024)
  expect(box).toMatchObject({ Image: options.image, NanoCpus: 1e9, CpuShares: 256, IpcMode: 'none', Tmpfs: { '/work': expect.stringContaining(',noexec,') } })
  expect(box!.ShmSize).toBeUndefined()
  // the kernel of the machine itself is never asked for more
  expect(weak!.seccomp).toBe(box!.seccomp)
  expect(workbench!.seccomp).not.toBe(box!.seccomp)
  const names = (text: string) => new Set((JSON.parse(text.slice('seccomp='.length)) as { syscalls: Array<{ names: string[]; action: string }> }).syscalls.filter(({ action }) => action === 'SCMP_ACT_ALLOW').flatMap((one) => one.names))
  expect(names(box!.seccomp).has('fchownat')).toBe(false)
  expect(names(workbench!.seccomp).has('fchownat')).toBe(true)
  for (const never of ['mount', 'umount2', 'ptrace', 'bpf', 'unshare', 'setns', 'init_module', 'kexec_load', 'keyctl', 'perf_event_open']) expect(names(workbench!.seccomp).has(never)).toBe(false)
})
