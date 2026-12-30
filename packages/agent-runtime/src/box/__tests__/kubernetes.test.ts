/**
 * Boxes as pods, against a made-up cluster that is strict: it takes a pod only when it keeps every rule of the standard "restricted" of
 * Kubernetes (https://kubernetes.io/docs/concepts/security/pod-security-standards/#restricted), and speaks `v4.channel.k8s.io`
 * (https://kubernetes.io/docs/reference/using-api/api-concepts/) at `pods/attach`.
 */
import type { ServerWebSocket } from 'bun'
import { afterEach, expect, test } from 'bun:test'
import { BoxKeeper } from '../keeper.ts'
import { KubernetesBoxes } from '../kubernetes.ts'
import type { OpenBox } from '../maker.ts'
import { callOf, LIMITS, MadeUpMaker, prints, until } from '../testing/index.ts'

const TOKEN = 'made-up-token'
interface PodSpec {
  runtimeClassName?: string
  volumes: Array<{ name: string; emptyDir?: { medium: string; sizeLimit: string } }>
  containers: Array<{ image: string; resources: { limits: Record<string, string>; requests: Record<string, string> }; securityContext: Record<string, unknown>; stdin: boolean }>
  securityContext: Record<string, unknown>
  [name: string]: unknown
}
interface MadeUpPod { metadata: { name: string; labels: Record<string, string>; ownerReferences?: unknown[] }; spec: PodSpec; status: { phase: string; containerStatuses?: unknown[]; conditions?: unknown[] }; box?: OpenBox; endedAt?: number }

/** Why the standard "restricted" refuses a pod. */
function whyRefused({ spec }: MadeUpPod): string | null {
  const { securityContext: of, containers, volumes } = spec
  if (spec.hostNetwork || spec.hostPID || spec.hostIPC) return 'host namespaces'
  if (volumes.some((volume) => !volume.emptyDir)) return 'restricted volume types'
  if (of.runAsNonRoot !== true || of.runAsUser === 0) return 'runAsNonRoot != true'
  if ((of.seccompProfile as { type?: string })?.type !== 'RuntimeDefault') return 'seccompProfile'
  for (const { securityContext: own } of containers) {
    if (own.allowPrivilegeEscalation !== false) return 'allowPrivilegeEscalation != false'
    if (JSON.stringify((own.capabilities as { drop?: string[] })?.drop) !== '["ALL"]') return 'unrestricted capabilities'
    if (own.privileged) return 'privileged'
  }
  return null
}

const open: Array<() => unknown> = []
afterEach(() => Promise.all(open.splice(0).map((close) => close())))

function clusterOf(maker: MadeUpMaker, network: MadeUpMaker['network'] = 'closed') {
  maker.network = network
  const pods = new Map<string, MadeUpPod>()
  const cluster = { pods, seen: [] as MadeUpPod[], phase: 'Running', waiting: null as null | { reason: string; message: string }, unschedulable: null as string | null, rights: true, token: TOKEN, asked: [] as string[], oom: false, lateMs: 0 }
  const refuse = (status: number, message: string) => Response.json({ kind: 'Status', status: 'Failure', message }, { status })
  const server = Bun.serve<{ name: string }, never>({
    hostname: '127.0.0.1', port: 0,
    async fetch(request, own) {
      const url = new URL(request.url)
      const [, pod, sub] = /^\/api\/v1\/namespaces\/boxes\/pods(?:\/([^/]+)(\/attach)?)?$/.exec(url.pathname) ?? []
      cluster.asked.push(`${request.method} ${url.pathname}`)
      if (!url.pathname.startsWith('/api/v1/namespaces/boxes/pods')) return refuse(403, 'pods is forbidden in this namespace')
      if (request.headers.get('authorization') !== `Bearer ${cluster.token}`) return refuse(401, 'Unauthorized')
      if (sub) {
        if (!cluster.rights) return refuse(403, 'cannot create resource "pods/attach"')
        if (request.headers.get('sec-websocket-protocol') !== 'v4.channel.k8s.io') return refuse(400, 'unable to upgrade: no protocol')
        return own.upgrade(request, { data: { name: pod! }, headers: { 'sec-websocket-protocol': 'v4.channel.k8s.io' } }) ? undefined : refuse(400, 'unable to upgrade')
      }
      if (request.method === 'POST') {
        const made = (await request.json()) as MadeUpPod & { metadata: { generateName: string } }
        const why = whyRefused(made)
        if (why) return refuse(403, `violates PodSecurity "restricted:latest": ${why}`)
        made.metadata.name = `${made.metadata.generateName}${pods.size + cluster.seen.length}x`
        made.status = { phase: 'Pending', ...(cluster.unschedulable && { conditions: [{ type: 'PodScheduled', status: 'False', message: cluster.unschedulable }] }) }
        pods.set(made.metadata.name, made)
        cluster.seen.push(made)
        setTimeout(() => (cluster.waiting ? (made.status.containerStatuses = [{ state: { waiting: cluster.waiting } }]) : cluster.unschedulable ? null : (made.status.phase = cluster.phase)), 30)
        return Response.json(made, { status: 201 })
      }
      if (pod === undefined) {
        const [, value] = (url.searchParams.get('labelSelector') ?? '').split('=')
        return Response.json({ items: [...pods.values()].filter(({ metadata }) => value === undefined || Object.values(metadata.labels).includes(value)) })
      }
      const there = pods.get(pod)
      if (!there) return refuse(404, `pods "${pod}" not found`)
      if (request.method === 'DELETE') {
        await there.box?.remove()
        pods.delete(pod)
      }
      // the machine of a pod tells the cluster of an end only after a while
      const isSaid = there.endedAt !== undefined && performance.now() - there.endedAt >= cluster.lateMs
      return Response.json({ ...there, box: undefined, ...(isSaid && { status: { ...there.status, containerStatuses: [{ state: { terminated: { reason: cluster.oom ? 'OOMKilled' : 'Error' } } }] } }) })
    },
    websocket: {
      async open(socket: ServerWebSocket<{ name: string }>) {
        const pod = pods.get(socket.data.name)!
        // the cluster first sends an empty message for each channel
        socket.send(Buffer.from([1]))
        pod.box = await maker.make()
        for await (const piece of pod.box.output) socket.send(Buffer.concat([Buffer.from([1]), piece]))
        pod.endedAt = performance.now()
        socket.send(Buffer.concat([Buffer.from([3]), Buffer.from('{"status":"Success"}')]))
        socket.close()
      },
      async message(socket, message) {
        const bytes = Buffer.from(message as Buffer)
        await until(() => pods.get(socket.data.name)?.box !== undefined)
        if (bytes[0] === 0) await pods.get(socket.data.name)!.box!.write(bytes.subarray(1))
      },
    },
  })
  open.push(() => server.stop(true))
  return { cluster, api: { address: `http://127.0.0.1:${server.port}`, token: async () => cluster.token } }
}

function keeperOf(maker: MadeUpMaker, more: Partial<ConstructorParameters<typeof KubernetesBoxes>[0]> = {}) {
  const { cluster, api } = clusterOf(maker)
  const pods = new KubernetesBoxes({ image: 'registry.example.com/agent-box@sha256:0', installation: 'agents-boxes-1', limits: LIMITS, processors: 0.5, namespace: 'boxes', runtimeClass: 'gvisor', api, ...more })
  const keeper = new BoxKeeper({ maker: pods, clock: { now: () => new Date() }, limits: LIMITS, most: 2, warm: 0, waitMs: 1000, againMs: 20, log: { info: () => {}, warn: () => {} } })
  open.push(() => keeper.stop())
  keeper.start()
  return { cluster, keeper }
}

test('a program runs in a pod of its own, which has no right and is gone afterwards', async () => {
  const { cluster, keeper } = keeperOf(new MadeUpMaker(), { nodeSelector: { boxes: 'yes' }, tolerations: [{ key: 'boxes', operator: 'Exists' }], pullSecrets: ['registry'], requests: { memory: 1e8, processors: 0.1 }, owner: { name: 'agents-boxes-1', uid: 'u-1' } })
  await until(() => keeper.state.way === 'gvisor')
  expect(await keeper.run(callOf('hello', { writtenBy: 'agent', files: [{ name: 'large', bytes: new Uint8Array(900_000) }] }))).toMatchObject({ kind: 'ended', code: 0, output: 'hello' })
  await until(() => cluster.pods.size === 0)
  const { metadata, spec } = cluster.seen.at(-1)!
  expect(metadata.ownerReferences).toEqual([{ apiVersion: 'v1', kind: 'Pod', name: 'agents-boxes-1', uid: 'u-1', blockOwnerDeletion: false, controller: false }])
  expect(spec).toMatchObject({
    runtimeClassName: 'gvisor', restartPolicy: 'Never', automountServiceAccountToken: false, enableServiceLinks: false, dnsPolicy: 'None', terminationGracePeriodSeconds: 0,
    nodeSelector: { boxes: 'yes' }, tolerations: [{ key: 'boxes', operator: 'Exists' }], imagePullSecrets: [{ name: 'registry' }],
  })
  const [container] = spec.containers
  // the folders count as memory
  expect(container!.resources).toEqual({ limits: { memory: String(LIMITS.memory + LIMITS.disk + 192 * 1024 * 1024), cpu: '0.5' }, requests: { memory: '100000000', cpu: '0.1' } })
  expect(container!.securityContext).toEqual({ allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } })
  expect(JSON.stringify(spec)).not.toMatch(/env|secretKeyRef|hostPath|configMap/)
})

test('it takes away what an earlier service of the same name has left, and nothing of another', async () => {
  const { cluster, api } = clusterOf(new MadeUpMaker())
  const pod = (name: string, installation: string): [string, MadeUpPod] => [name, { metadata: { name, labels: { 'agents.nexgile.com/boxes': installation } }, spec: {} as PodSpec, status: { phase: 'Running' } }]
  for (const [name, one] of [pod('box-1', 'mine'), pod('box-2', 'mine'), pod('box-3', 'other')]) cluster.pods.set(name, one)
  const pods = new KubernetesBoxes({ image: 'x', installation: 'mine', limits: LIMITS, processors: 1, namespace: 'boxes', runtimeClass: 'gvisor', api })
  expect(await pods.clear(new AbortController().signal)).toBe(2)
  expect([...cluster.pods.keys()]).toEqual(['box-3'])
})

test.each<[string, (cluster: ReturnType<typeof clusterOf>['cluster']) => void, RegExp]>([
  ['the image is not there', (cluster) => (cluster.waiting = { reason: 'ErrImagePull', message: 'not found' }), /^The cluster cannot start a box: ErrImagePull\. not found$/],
  ['the right to speak to a pod is missing', (cluster) => (cluster.rights = false), /"pods\/attach"/],
  ['the service has no rights at all', (cluster) => (cluster.token = 'another'), /^The cluster refused it \(401\)/],
  ['the pod ends at once', (cluster) => (cluster.phase = 'Failed'), /^A new box ended before it began/],
])('%s: no code runs, and the reason is said', async (_, make, why) => {
  const { cluster: own, api } = clusterOf(new MadeUpMaker())
  make(own)
  const pods = new KubernetesBoxes({ image: 'x', installation: 'mine', limits: LIMITS, processors: 1, namespace: 'boxes', runtimeClass: 'gvisor', api: { ...api, token: async () => TOKEN } })
  const second = new BoxKeeper({ maker: pods, clock: { now: () => new Date() }, limits: LIMITS, most: 2, warm: 0, waitMs: 1000, againMs: 20, log: { info: () => {}, warn: () => {} } })
  open.push(() => second.stop())
  second.start()
  await until(() => second.state.why !== 'The boxes are tried out just now.')
  expect(second.state).toMatchObject({ way: null, why: expect.stringMatching(why) })
  expect(await second.run(callOf('x'))).toMatchObject({ kind: 'refused', code: 'no_box' })
  await second.stop()
  expect(own.pods.size).toBe(0)
})

test.each([
  ['open', /^The walls of the box have a hole\. Its network was still open after 30 seconds/],
  [null, /^The box does not say whether its network is closed\. Its image is older than this service/],
] as const)('a pod that says of its network: %p. No program comes into it, and the reason is said', async (network, why) => {
  const ran: string[] = []
  const maker = new MadeUpMaker((call, box) => (ran.push(call.program), prints(call, box)))
  const { cluster, keeper } = keeperOf(maker)
  await until(() => keeper.state.way === 'gvisor')
  // the first trial is over, and its pod was closed. Those that come after it are not
  maker.network = network
  expect(await keeper.run(callOf('secret'))).toMatchObject({ kind: 'refused', code: 'no_box', message: expect.stringMatching(why) })
  expect(keeper.state).toMatchObject({ way: null, why: expect.stringMatching(why) })
  expect(ran).toEqual([])
  // and it goes on by itself when the network keeps its rules again
  maker.network = 'closed'
  await until(() => keeper.state.way === 'gvisor')
  expect(await keeper.run(callOf('hello'))).toMatchObject({ kind: 'ended', output: 'hello' })
  await until(() => cluster.pods.size === 0)
})

test('a program that needs too much memory, and a pod that goes away in the middle', async () => {
  const maker = new MadeUpMaker((_, { say, die }) => (say({ is: 'begun' }), die()))
  const { cluster, keeper } = keeperOf(maker)
  await until(() => keeper.state.way !== null)
  expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'lost' })
  cluster.oom = true
  expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'broke_off', limit: 'memory' })
  cluster.lateMs = 700
  expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'broke_off', limit: 'memory' })
  cluster.oom = false
  maker.behave = prints
  expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'ended' })
})

test('a cluster that never says why a pod went away: whoever asked hears after some seconds that it is lost, and all is taken away', async () => {
  const { cluster, keeper } = keeperOf(new MadeUpMaker((_, { say, die }) => (say({ is: 'begun' }), die())))
  await until(() => keeper.state.way !== null)
  cluster.lateMs = 60_000
  const from = performance.now()
  expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'lost' })
  expect(performance.now() - from).toBeLessThan(9_000)
  expect(cluster.pods.size).toBe(0)
}, 15_000)

test('a program that came to its end waits for no word of the cluster', async () => {
  const { cluster, keeper } = keeperOf(new MadeUpMaker(prints))
  await until(() => keeper.state.way !== null)
  cluster.lateMs = 60_000
  const from = performance.now()
  expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'ended' })
  expect(performance.now() - from).toBeLessThan(3_000)
})

test('outside of a cluster it says so', async () => {
  const pods = new KubernetesBoxes({ image: 'x', installation: 'mine', limits: LIMITS, processors: 1, namespace: null, runtimeClass: 'gvisor' })
  await expect(pods.check(new AbortController().signal)).rejects.toThrow('This service does not run in a Kubernetes cluster.')
})

test('who asked goes away while the cluster makes the pod: it is taken away, since the cluster makes it all the same', async () => {
  const { cluster, api } = clusterOf(new MadeUpMaker())
  const gone = new AbortController()
  const pods = new KubernetesBoxes({
    image: 'x', installation: 'mine', limits: LIMITS, processors: 1, namespace: 'boxes', runtimeClass: 'gvisor',
    // the request is on its way when the word comes
    api: { ...api, token: async () => { setTimeout(() => gone.abort(), 0); return cluster.token } },
  })
  expect(await pods.make(gone.signal).then(() => 'made', (error: Error) => error.name)).toBe('AbortError')
  expect(cluster.seen).toHaveLength(1)
  expect([...cluster.pods.keys()]).toEqual([])
})

test('a workbench is a pod of its own image and limits, which programs may write to and share memory in, within the same rules', async () => {
  const { cluster, api } = clusterOf(new MadeUpMaker())
  const pods = new KubernetesBoxes({ image: 'registry.example.com/general@sha256:0', installation: 'agents-boxes-1-workbench', limits: LIMITS, processors: 2, temporary: 1e9, startsFiles: true, namespace: 'boxes', runtimeClass: 'gvisor', api })
  const box = await pods.make(AbortSignal.timeout(5000), { image: 'registry.example.com/node@sha256:1', limits: { ...LIMITS, seconds: 86_400, memory: 3e8, disk: 2e8 }, processors: 0.5 })
  await box.remove()
  const usual = await pods.make(AbortSignal.timeout(5000))
  await usual.remove()
  const [own, other] = cluster.seen.map(({ spec }) => spec) as unknown as Array<{ activeDeadlineSeconds: number; volumes: Array<{ name: string; emptyDir: { sizeLimit: string } }>; containers: Array<{ image: string; resources: { limits: { memory: string; cpu: string } }; volumeMounts: Array<{ name: string; readOnly?: boolean }> }> }>
  expect([own!.containers[0]!.image, other!.containers[0]!.image]).toEqual(['registry.example.com/node@sha256:1', 'registry.example.com/general@sha256:0'])
  expect(own!.containers[0]!.resources.limits.cpu).toBe('0.5')
  expect(Number(own!.containers[0]!.resources.limits.memory)).toBeGreaterThan(3e8 + 2e8 + 1e9)
  // the cluster itself ends it some time after its day, when nobody is left who would
  expect(own!.activeDeadlineSeconds).toBe(86_400 + 3_600)
  const sizes = Object.fromEntries(own!.volumes.map(({ name, emptyDir }) => [name, emptyDir.sizeLimit]))
  expect(sizes).toMatchObject({ work: '200000000', tmp: '1000000000', shared: String(64 * 1024 * 1024) })
  expect(own!.containers[0]!.volumeMounts.find(({ name }) => name === 'shared')!.readOnly).toBe(false)
})
