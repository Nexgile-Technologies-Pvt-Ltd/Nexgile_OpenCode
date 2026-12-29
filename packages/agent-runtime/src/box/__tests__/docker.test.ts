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

test('the engine, the cluster and the service are asked directly, also in a company whose requests go through a proxy', async () => {
  const asked: Record<'socket' | 'address' | 'cluster' | 'service' | 'proxy', string[]> = { socket: [], address: [], cluster: [], service: [], proxy: [] }
  const socket = join(folder, 'docker.sock')
  const at = (fetch: (request: Request) => Response) => {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch })
    open.push(server)
    return `http://127.0.0.1:${server.port}`
  }
  open.push(Bun.serve({ unix: socket, fetch: engine(asked.socket) }))
  const proxy = at(engine(asked.proxy))
  const places = { socket: `unix://${socket}`, address: at(engine(asked.address)), cluster: at(engine(asked.cluster)), service: at(engine(asked.service)) }
  // a program of its own: Bun reads the variables of a proxy when it starts
  const program = `import { DockerBoxes, KubernetesBoxes, RemoteBoxes } from ${JSON.stringify(join(import.meta.dir, '../index.ts'))}
const [options, places] = [${JSON.stringify(options)}, ${JSON.stringify(places)}]
for (const address of [places.socket, places.address]) await new DockerBoxes({ ...options, address }).check(AbortSignal.timeout(5000))
await new KubernetesBoxes({ ...options, namespace: 'boxes', runtimeClass: 'gvisor', api: { address: places.cluster, token: async () => 'made-up' } }).check(AbortSignal.timeout(5000))
await new RemoteBoxes({ address: places.service, key: 'made-up' }).state()
console.log('all')`
  const child = Bun.spawn(['bun', '-e', program], { cwd: tmpdir(), env: { PATH: process.env.PATH, HTTP_PROXY: proxy, http_proxy: proxy, HTTPS_PROXY: proxy, https_proxy: proxy }, stdout: 'pipe', stderr: 'pipe' })
  const [said, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  expect([wrong, said.trim()]).toEqual(['', 'all'])
  const both = ['GET /v1.44/info', 'GET /v1.44/images/registry.acme.test%2Fagent-box%3A1/json']
  expect(asked).toEqual({ socket: both, address: both, cluster: ['GET /api/v1/namespaces/boxes/pods'], service: ['GET /v1/state'], proxy: [] })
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
  await expect(new DockerBoxes({ ...options, address: `unix://${folder}/nowhere.sock` }).check(AbortSignal.timeout(5000))).rejects.toThrow(`Docker does not answer at unix://${folder}/nowhere.sock (`)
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
