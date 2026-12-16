/**
 * `FakeKubernetesApi` (OPS-11 M2, tests only, like `mock-host.ts`): an in-process Kubernetes API server over HTTPS
 * (its own CA) that `kubernetes-host.ts` is tested against without a cluster. It answers as the real API server does
 * for the calls the binding makes, with real status codes and Status bodies:
 *
 * - core/v1 pods, configmaps, secrets, services and persistentvolumeclaims in one namespace, persistentvolumes,
 *   networking.k8s.io/v1 networkpolicies, and snapshot.storage.k8s.io/v1 volumesnapshots and volumesnapshotcontents
 *   (off with `snapshotApi: false`: a 404 page without a Status, as a cluster without the CRDs answers), and
 *   node.k8s.io/v1 runtimeclasses (read only: `runtimeClasses` names each class's handler);
 * - Services get a cluster address from 10.96.0.0/16 unless headless (`clusterIP: None`), as the API server gives one;
 * - 409 AlreadyExists, 404 NotFound, 409 Conflict for a failed uid precondition, 422 Invalid with causes (bad names,
 *   `procMount: Unmasked` without `hostUsers: false`, `dnsPolicy: None` without a nameserver, a host entry whose
 *   address or name is not one, `mountPropagation: Bidirectional` in a container that is not privileged, an immutable
 *   ConfigMap changed), 403 for a PodSecurity "restricted" violation in any container, init containers included
 *   (`guestKernelClasses` admits the guest kernel's init container as runner-hosts' admission policy does) and for an
 *   exceeded pod quota, 400 for a label selector it cannot parse, 401 for a token
 *   it does not know (`rotateToken` writes a new one and forgets the old, as a projected token expires), 409 Conflict
 *   for an update whose resourceVersion is not the object's;
 * - a kubelet: a pod is scheduled, then runs once its "image" is pulled, answering its readiness probe on its own
 *   loopback address (127.x.y.z, so several pods use the same health port; a pod without a `health` port, the egress
 *   gateway, gets the address and no server), and becomes Ready; a deleted pod goes after its grace (shortened by
 *   `maxGraceMs`); `crash` and `evict` end one as an OOM kill or an eviction would; `crashingContainers` back off, and
 *   an init container among them fails the pod before its containers start;
 * - claims bound at once to a PersistentVolume with the storage class's reclaim policy (Retain by default, as
 *   runner-hosts' class), protected while a pod uses them, released and kept (Retain) or removed (Delete) when deleted;
 *   snapshots cut at once into a VolumeSnapshotContent with the class's deletion policy (Retain by default) holding a
 *   copy of the files; a claim with a snapshot as its dataSource starts with those files. `writeFile` and `readFile`
 *   reach a claim's files, so the contract suites check real bytes;
 * - garbage collection of pods and services owned by a deleted ConfigMap, and of network policies owned by a claim
 *   once the claim is gone.
 *
 * `failNext` and `slow` break the next calls that match; `requests` records every call (method, path, query,
 * body, whether the token was right).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRunnerCa, issueLeaf, loadRunnerCa } from './runner-ca.ts'

type Json = Record<string, any>

interface Stored {
  kind: string
  obj: Json
}

interface Disk {
  files: Map<string, Uint8Array>
}

export interface FakeKubernetesApiOptions {
  namespace?: string
  /** The storage class's reclaim policy (default Retain). */
  reclaimPolicy?: 'Retain' | 'Delete'
  /** The snapshot class's deletion policy (default Retain). */
  snapshotDeletionPolicy?: 'Retain' | 'Delete'
  /** Serve the snapshot API (default true). */
  snapshotApi?: boolean
  /** Ms from create to scheduled and from scheduled to running (default 5 and 20). */
  scheduleMs?: number
  startMs?: number
  /** A deleted pod goes after min(grace, this) ms (default 150). */
  maxGraceMs?: number
  /** Pods that may exist at once, not counting ended ones (a ResourceQuota on pods). */
  maxPods?: number
  /** Enforce the PodSecurity "restricted" checks the binding's pods must pass (default true). */
  podSecurityRestricted?: boolean
  /** Images whose pull fails (ImagePullBackOff). */
  badImages?: string[]
  /** Pods stay unschedulable (no node has room). */
  unschedulable?: boolean
  /** Snapshots are not cut until `cutSnapshots()` (default false: at once). */
  holdSnapshots?: boolean
  /** Containers of these names exit at once and back off (CrashLoopBackOff), as a gateway refusing its configuration does. */
  crashingContainers?: string[]
  /** RuntimeClasses the cluster has, name → handler (default none). */
  runtimeClasses?: Record<string, string>
  /**
   * The namespace as runner-hosts makes it with `runtime.guest_user_namespaces` (runner-pod-security-guest.yaml.tftpl):
   * in a pod of one of these runtime classes, one init container may be the guest kernel's (privileged, its fixed
   * name, command, mount and the runner's own image), and the runner's container may then go without a seccomp
   * profile. Every other container, and every other pod, is held to "restricted" as before (default: none).
   */
  guestKernelClasses?: string[]
}

/** The guest kernel's init container as the admission policy pins it (kubernetes-host.ts writes the same; a test compares them). */
const GUEST_KERNEL = {
  name: 'guest-kernel',
  runner: 'runner',
  volume: 'guest-proc',
  mountPath: '/run/nexgile-guest',
  command: ['sh', '-c', 'echo 10000 > /proc/sys/user/max_user_namespaces && mkdir -p /run/nexgile-guest/proc && mount -t proc proc /run/nexgile-guest/proc'],
}

export interface RecordedRequest {
  method: string
  path: string
  query: string
  body: string
  authorized: boolean
}

interface Fault {
  method?: string
  path: RegExp
  status: number
  body?: Json | string
  times: number
}

interface Slow {
  method?: string
  path: RegExp
  ms: number
  times: number
}

const DNS_LABEL = /^(?=.{1,63}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const DNS_1035 = /^(?=.{1,63}$)[a-z]([-a-z0-9]*[a-z0-9])?$/
const DNS_SUBDOMAIN = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/
const LABEL_KEY = /^(([a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*)\/)?[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/
const LABEL_VALUE = /^([A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?)?$/

const now = () => new Date(Math.floor(Date.now() / 1000) * 1000).toISOString().replace('.000Z', 'Z')
const clone = <T>(v: T): T => structuredClone(v)

function status(code: number, reason: string, message: string, details: Json = {}): Response {
  return Response.json({ kind: 'Status', apiVersion: 'v1', metadata: {}, status: 'Failure', message, reason, details, code }, { status: code })
}

const notFound = (kind: string, name: string) => status(404, 'NotFound', `${kind} "${name}" not found`, { name, kind })

export class FakeKubernetesApi {
  readonly namespace: string
  readonly dir: string
  readonly tokenFile: string
  readonly caFile: string
  readonly caPem: string
  readonly requests: RecordedRequest[] = []
  /** Every object by `<kind>/<name>` (namespaced kinds in the one namespace; persistentvolumes and contents too). */
  readonly objects = new Map<string, Stored>()
  readonly disks = new Map<string, Disk>()
  /** Data of each VolumeSnapshotContent. */
  readonly snapshotData = new Map<string, Map<string, Uint8Array>>()
  private server: ReturnType<typeof Bun.serve> | null = null
  private token = ''
  private readonly faults: Fault[] = []
  private readonly slows: Slow[] = []
  private readonly kubelets = new Map<string, { timers: Array<ReturnType<typeof setTimeout>>; health?: ReturnType<typeof Bun.serve> }>()
  private resourceVersion = 1
  private serviceAddresses = 0
  private readonly o: Required<Omit<FakeKubernetesApiOptions, 'maxPods' | 'badImages' | 'crashingContainers'>> & Pick<FakeKubernetesApiOptions, 'maxPods' | 'badImages' | 'crashingContainers'>

  constructor(options: FakeKubernetesApiOptions = {}) {
    this.o = {
      namespace: 'nexgile-runners',
      reclaimPolicy: 'Retain',
      snapshotDeletionPolicy: 'Retain',
      snapshotApi: true,
      scheduleMs: 5,
      startMs: 20,
      maxGraceMs: 150,
      podSecurityRestricted: true,
      unschedulable: false,
      holdSnapshots: false,
      runtimeClasses: {},
      guestKernelClasses: [],
      ...options,
    }
    this.namespace = this.o.namespace
    this.dir = mkdtempSync(join(tmpdir(), 'fake-k8s-'))
    const ca = createRunnerCa({ commonName: 'fake kubernetes CA' })
    this.caPem = ca.certPem
    const leaf = issueLeaf(loadRunnerCa(ca.certPem, ca.keyPem), { dnsName: 'localhost', validHours: 24 }, Date.now())
    this.caFile = join(this.dir, 'ca.crt')
    this.tokenFile = join(this.dir, 'token')
    writeFileSync(this.caFile, ca.certPem)
    this.rotateToken()
    this.server = Bun.serve({ hostname: 'localhost', port: 0, tls: { cert: leaf.certPem, key: leaf.keyPem }, fetch: (req) => this.handle(req) })
  }

  get url(): string {
    return `https://localhost:${this.server?.port}`
  }

  /** The current token (tests check it never shows up in an error). */
  get currentToken(): string {
    return this.token
  }

  /** Writes a new token to the token file; the old one stops working at once. */
  rotateToken(): string {
    this.token = `fake-sa-token.${crypto.randomUUID()}.${crypto.randomUUID()}`
    writeFileSync(this.tokenFile, `${this.token}\n`)
    return this.token
  }

  /** Forget the token without writing a new one (a revoked service account). */
  revokeToken(): void {
    this.token = `revoked-${crypto.randomUUID()}`
  }

  failNext(match: { method?: string; path: RegExp | string }, response: { status: number; body?: Json | string }, times = 1): void {
    this.faults.push({ method: match.method, path: typeof match.path === 'string' ? new RegExp(match.path) : match.path, status: response.status, body: response.body, times })
  }

  slow(match: { method?: string; path: RegExp | string }, ms: number, times = 1): void {
    this.slows.push({ method: match.method, path: typeof match.path === 'string' ? new RegExp(match.path) : match.path, ms, times })
  }

  get(kind: string, name: string): Json | undefined {
    return this.objects.get(`${kind}/${name}`)?.obj
  }

  all(kind: string): Json[] {
    return [...this.objects.values()].filter((s) => s.kind === kind).map((s) => s.obj)
  }

  /** The disk of a claim (by claim name). */
  private diskOf(claim: string): Disk | undefined {
    const pvc = this.get('persistentvolumeclaims', claim)
    const pv = pvc?.spec?.volumeName
    return pv ? this.disks.get(pv) : undefined
  }

  writeFile(claim: string, path: string, bytes: Uint8Array): void {
    const disk = this.diskOf(claim)
    if (!disk) throw new Error(`fake kubernetes: claim ${claim} has no volume`)
    disk.files.set(path, bytes.slice())
  }

  readFile(claim: string, path: string): Uint8Array | null {
    return this.diskOf(claim)?.files.get(path)?.slice() ?? null
  }

  /** The claim a pod mounts at /data. */
  claimOf(pod: string): string | undefined {
    return this.get('pods', pod)?.spec?.volumes?.find((v: Json) => v.persistentVolumeClaim)?.persistentVolumeClaim.claimName
  }

  /** PersistentVolumes kept after their claim went (Released, Retain). */
  retainedVolumes(): Json[] {
    return this.all('persistentvolumes').filter((pv) => pv.status?.phase === 'Released')
  }

  /** VolumeSnapshotContents kept after their snapshot went. */
  retainedContents(): Json[] {
    return this.all('volumesnapshotcontents').filter((c) => !this.objects.has(`volumesnapshots/${c.spec.volumeSnapshotRef.name}`))
  }

  /** Ends a running pod as the kubelet reports an OOM kill (or another reason). */
  crash(pod: string, reason = 'OOMKilled', exitCode = 137): void {
    const p = this.get('pods', pod)
    if (!p) throw new Error(`fake kubernetes: no pod ${pod}`)
    this.stopKubelet(pod)
    const started = p.status?.containerStatuses?.[0]?.state?.running?.startedAt ?? now()
    p.status = { ...p.status, phase: 'Failed', conditions: [{ type: 'Ready', status: 'False' }], containerStatuses: [{ name: p.spec.containers[0].name, ready: false, state: { terminated: { reason, exitCode, startedAt: started, finishedAt: now() } } }] }
  }

  evict(pod: string): void {
    const p = this.get('pods', pod)
    if (!p) throw new Error(`fake kubernetes: no pod ${pod}`)
    this.stopKubelet(pod)
    p.status = { ...p.status, phase: 'Failed', reason: 'Evicted', message: 'The node was low on resource: memory.', conditions: [{ type: 'Ready', status: 'False' }] }
  }

  /** Cuts every snapshot not cut yet (with `holdSnapshots`). */
  cutSnapshots(): void {
    for (const vs of this.all('volumesnapshots')) if (!vs.status?.boundVolumeSnapshotContentName) this.cut(vs)
  }

  close(): void {
    for (const name of [...this.kubelets.keys()]) this.stopKubelet(name)
    this.server?.stop(true)
    this.server = null
    rmSync(this.dir, { recursive: true, force: true })
  }

  // ── HTTP ──

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const body = req.method === 'GET' ? '' : await req.text()
    const authorized = req.headers.get('authorization') === `Bearer ${this.token}`
    this.requests.push({ method: req.method, path: url.pathname, query: url.search, body, authorized })
    const slow = this.slows.find((s) => s.times > 0 && (!s.method || s.method === req.method) && s.path.test(url.pathname))
    if (slow) {
      slow.times--
      await Bun.sleep(slow.ms)
    }
    if (!authorized) return status(401, 'Unauthorized', 'Unauthorized')
    const fault = this.faults.find((f) => f.times > 0 && (!f.method || f.method === req.method) && f.path.test(url.pathname))
    if (fault) {
      fault.times--
      if (typeof fault.body === 'string') return new Response(fault.body, { status: fault.status, headers: { 'content-type': 'text/plain' } })
      return Response.json(fault.body ?? { kind: 'Status', apiVersion: 'v1', status: 'Failure', code: fault.status, reason: 'InternalError', message: 'injected' }, { status: fault.status })
    }
    let parsed: Json | Json[] | undefined
    if (body) {
      try {
        parsed = JSON.parse(body)
      } catch {
        return status(400, 'BadRequest', 'the body is not JSON')
      }
    }
    try {
      return this.route(req.method, url, parsed)
    } catch (err) {
      return status(500, 'InternalError', `fake kubernetes: ${(err as Error).message}`)
    }
  }

  private route(method: string, url: URL, body: Json | Json[] | undefined): Response {
    const ns = this.namespace
    const path = url.pathname
    let m = new RegExp(`^/api/v1/namespaces/${ns}/(pods|configmaps|secrets|services|persistentvolumeclaims)(?:/([^/]+))?$`).exec(path)
    if (m) return this.resource(method, m[1] as string, m[2] ? decodeURIComponent(m[2]) : undefined, url, body)
    m = new RegExp(`^/apis/networking.k8s.io/v1/namespaces/${ns}/networkpolicies(?:/([^/]+))?$`).exec(path)
    if (m) return this.resource(method, 'networkpolicies', m[1] ? decodeURIComponent(m[1]) : undefined, url, body)
    m = /^\/api\/v1\/persistentvolumes\/([^/]+)$/.exec(path)
    if (m) return this.cluster(method, 'persistentvolumes', decodeURIComponent(m[1] as string), body)
    m = /^\/apis\/node\.k8s\.io\/v1\/runtimeclasses\/([^/]+)$/.exec(path)
    if (m) {
      const name = decodeURIComponent(m[1] as string)
      if (method !== 'GET') return status(403, 'Forbidden', `runtimeclasses.node.k8s.io "${name}" is forbidden: User "system:serviceaccount:nexgile-platform-api:platform-api" cannot ${method.toLowerCase()} resource "runtimeclasses"`)
      const handler = Object.hasOwn(this.o.runtimeClasses, name) ? this.o.runtimeClasses[name] : undefined
      if (handler === undefined) return notFound('runtimeclasses.node.k8s.io', name)
      return Response.json({ apiVersion: 'node.k8s.io/v1', kind: 'RuntimeClass', metadata: { name, uid: `rc-${name}`, resourceVersion: '1', creationTimestamp: now() }, handler })
    }
    if (path.startsWith('/apis/snapshot.storage.k8s.io/')) {
      if (!this.o.snapshotApi) return new Response('404 page not found\n', { status: 404, headers: { 'content-type': 'text/plain' } })
      m = new RegExp(`^/apis/snapshot.storage.k8s.io/v1/namespaces/${ns}/volumesnapshots(?:/([^/]+))?$`).exec(path)
      if (m) return this.resource(method, 'volumesnapshots', m[1] ? decodeURIComponent(m[1]) : undefined, url, body)
      m = /^\/apis\/snapshot\.storage\.k8s\.io\/v1\/volumesnapshotcontents\/([^/]+)$/.exec(path)
      if (m) return this.cluster(method, 'volumesnapshotcontents', decodeURIComponent(m[1] as string), body)
    }
    if (/^\/api\/v1\/namespaces\/[^/]+\//.test(path)) return status(403, 'Forbidden', `${path.split('/')[5]} is forbidden: User "system:serviceaccount:nexgile-platform-api:platform-api" cannot get resource in the namespace "${path.split('/')[4]}"`)
    return new Response('404 page not found\n', { status: 404, headers: { 'content-type': 'text/plain' } })
  }

  private resource(method: string, kind: string, name: string | undefined, url: URL, body: Json | Json[] | undefined): Response {
    if (!name) {
      if (method === 'GET') return this.list(kind, url)
      if (method === 'POST') return this.create(kind, body as Json)
      return status(405, 'MethodNotAllowed', 'the server does not allow this method on the requested resource')
    }
    const stored = this.objects.get(`${kind}/${name}`)
    if (method === 'GET') return stored ? Response.json(stored.obj) : notFound(kind, name)
    if (method === 'DELETE') return this.remove(kind, name, (body as Json | undefined) ?? {})
    if (method === 'PUT') {
      if (!stored) return notFound(kind, name)
      if (kind === 'configmaps' && stored.obj.immutable) return status(422, 'Invalid', `ConfigMap "${name}" is invalid: data: Forbidden: field is immutable when \`immutable\` is set`, { name, kind: 'ConfigMap', causes: [{ reason: 'FieldValueForbidden', field: 'data' }] })
      const version = (body as Json)?.metadata?.resourceVersion
      if (version !== undefined && version !== stored.obj.metadata.resourceVersion) return status(409, 'Conflict', `Operation cannot be fulfilled on ${kind} "${name}": the object has been modified; please apply your changes to the latest version and try again`, { name, kind })
      const next = clone(body as Json)
      next.metadata = { ...next.metadata, uid: stored.obj.metadata.uid, creationTimestamp: stored.obj.metadata.creationTimestamp, resourceVersion: String(++this.resourceVersion) }
      stored.obj = next
      return Response.json(next)
    }
    return status(405, 'MethodNotAllowed', 'the server does not allow this method on the requested resource')
  }

  private cluster(method: string, kind: string, name: string, body: Json | Json[] | undefined): Response {
    const stored = this.objects.get(`${kind}/${name}`)
    if (!stored) return notFound(kind, name)
    if (method === 'GET') return Response.json(stored.obj)
    if (method === 'PATCH') {
      const next = clone(stored.obj)
      for (const op of body as Json[]) {
        const parts = String(op.path).split('/').slice(1)
        let target: Json = next
        for (const p of parts.slice(0, -1)) target = target?.[p]
        const last = parts[parts.length - 1] as string
        if (op.op === 'test' && target?.[last] !== op.value) return status(422, 'Invalid', 'the server rejected our request due to an error in our request')
        if (op.op === 'replace') {
          if (target === undefined) return status(422, 'Invalid', 'the server rejected our request due to an error in our request')
          target[last] = op.value
        }
      }
      next.metadata.resourceVersion = String(++this.resourceVersion)
      stored.obj = next
      return Response.json(next)
    }
    return status(405, 'MethodNotAllowed', 'the server does not allow this method on the requested resource')
  }

  private list(kind: string, url: URL): Response {
    const selector = url.searchParams.get('labelSelector') ?? ''
    const requirements: Array<{ key: string; op: '=' | '!=' | 'exists'; value?: string }> = []
    if (selector) {
      for (const part of selector.split(',')) {
        const eq = /^([^=!]+)(==|=|!=)(.*)$/.exec(part)
        if (eq) {
          const [, key, op, value] = eq as unknown as [string, string, string, string]
          if (!LABEL_KEY.test(key) || !LABEL_VALUE.test(value) || value.length > 63) return status(400, 'BadRequest', `unable to parse requirement: invalid label selector`)
          requirements.push({ key, op: op === '!=' ? '!=' : '=', value })
        } else if (LABEL_KEY.test(part)) requirements.push({ key: part, op: 'exists' })
        else return status(400, 'BadRequest', 'unable to parse requirement: invalid label selector')
      }
    }
    const matching = this.all(kind)
      .filter((o) => requirements.every((r) => (r.op === 'exists' ? r.key in (o.metadata.labels ?? {}) : r.op === '=' ? o.metadata.labels?.[r.key] === r.value : o.metadata.labels?.[r.key] !== r.value)))
      .sort((a, b) => String(a.metadata.name).localeCompare(String(b.metadata.name)))
    const limit = Number(url.searchParams.get('limit') ?? '0')
    const start = Number(url.searchParams.get('continue') ?? '0')
    const page = limit > 0 ? matching.slice(start, start + limit) : matching.slice(start)
    const next = limit > 0 && start + limit < matching.length ? String(start + limit) : undefined
    return Response.json({ kind: 'List', apiVersion: 'v1', metadata: { resourceVersion: String(this.resourceVersion), ...(next ? { continue: next } : {}) }, items: page })
  }

  private create(kind: string, body: Json): Response {
    const name = body?.metadata?.name
    const singular = kind.replace(/s$/, '')
    // Services are DNS-1035 labels (a letter first); the other kinds here are subdomains.
    if (typeof name !== 'string' || !(kind === 'services' ? DNS_1035 : DNS_SUBDOMAIN).test(name)) {
      return status(422, 'Invalid', `${singular} "${String(name)}" is invalid: metadata.name: Invalid value: "${String(name)}": a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters`, { name, kind: singular, causes: [{ reason: 'FieldValueInvalid', field: 'metadata.name' }] })
    }
    for (const [k, v] of Object.entries((body.metadata.labels ?? {}) as Record<string, string>)) {
      if (!LABEL_KEY.test(k) || !LABEL_VALUE.test(v) || v.length > 63) return status(422, 'Invalid', `${singular} "${name}" is invalid: metadata.labels: Invalid value: "${v}"`, { name, kind: singular, causes: [{ reason: 'FieldValueInvalid', field: 'metadata.labels' }] })
    }
    if (this.objects.has(`${kind}/${name}`)) return status(409, 'AlreadyExists', `${kind} "${name}" already exists`, { name, kind })
    if (kind === 'pods') {
      const refused = this.admitPod(body)
      if (refused) return refused
    }
    if (kind === 'services' && (body.spec?.type ?? 'ClusterIP') !== 'ClusterIP') return status(422, 'Invalid', `Service "${name}" is invalid: spec.type: the fake serves ClusterIP Services only`, { name, kind: 'Service', causes: [{ reason: 'FieldValueNotSupported', field: 'spec.type' }] })
    if (kind === 'services' && body.spec?.clusterIP !== undefined && body.spec.clusterIP !== 'None') return status(422, 'Invalid', `Service "${name}" is invalid: spec.clusterIP: the fake allocates cluster addresses itself`, { name, kind: 'Service', causes: [{ reason: 'FieldValueNotSupported', field: 'spec.clusterIP' }] })
    if (kind === 'networkpolicies') {
      const refused = this.admitPolicy(body)
      if (refused) return refused
    }
    if (kind === 'persistentvolumeclaims' && body.spec?.dataSource) {
      const source = this.get('volumesnapshots', body.spec.dataSource.name)
      if (!source) return status(422, 'Invalid', `PersistentVolumeClaim "${name}" is invalid: spec.dataSource: Not found`, { name, kind: 'PersistentVolumeClaim', causes: [{ reason: 'FieldValueNotFound', field: 'spec.dataSource' }] })
    }
    const obj = clone(body)
    obj.metadata = { ...obj.metadata, namespace: this.namespace, uid: crypto.randomUUID(), creationTimestamp: now(), resourceVersion: String(++this.resourceVersion) }
    if (kind === 'services') {
      const n = ++this.serviceAddresses
      const ip = obj.spec.clusterIP === 'None' ? 'None' : `10.96.${Math.floor(n / 250) % 250}.${(n % 250) + 1}`
      obj.spec = { ...obj.spec, type: 'ClusterIP', clusterIP: ip, clusterIPs: [ip], sessionAffinity: obj.spec.sessionAffinity ?? 'None' }
    }
    this.objects.set(`${kind}/${name}`, { kind, obj })
    if (kind === 'pods') {
      obj.status = { phase: 'Pending', conditions: [] }
      this.startKubelet(name)
    } else if (kind === 'persistentvolumeclaims') this.bind(obj)
    else if (kind === 'volumesnapshots' && !this.o.holdSnapshots) {
      const response = clone(obj)
      this.cut(obj)
      return Response.json(response, { status: 201 })
    }
    return Response.json(obj, { status: 201 })
  }

  /** What the API server's validation refuses of a NetworkPolicy (the fields the binding sets). */
  private admitPolicy(policy: Json): Response | null {
    const name = policy.metadata.name
    const invalid = (field: string) => status(422, 'Invalid', `NetworkPolicy.networking.k8s.io "${name}" is invalid: ${field}: Invalid value`, { name, kind: 'NetworkPolicy', causes: [{ reason: 'FieldValueInvalid', field }] })
    const spec = policy.spec ?? {}
    if (!spec.podSelector || typeof spec.podSelector !== 'object') return invalid('spec.podSelector')
    for (const t of spec.policyTypes ?? []) if (t !== 'Ingress' && t !== 'Egress') return invalid('spec.policyTypes')
    for (const rule of spec.ingress ?? []) for (const p of rule.ports ?? []) if (!['TCP', 'UDP', 'SCTP'].includes(p.protocol ?? 'TCP') || !(Number.isInteger(p.port) && p.port >= 1 && p.port <= 65535)) return invalid('spec.ingress.ports')
    return null
  }

  /** What the API server's validation and PodSecurity "restricted" admission refuse of the binding's pods. */
  private admitPod(pod: Json): Response | null {
    const name = pod.metadata.name
    const invalid = (field: string, why: string) => status(422, 'Invalid', `Pod "${name}" is invalid: ${field}: ${why}`, { name, kind: 'Pod', causes: [{ reason: 'FieldValueInvalid', message: why, field }] })
    const spec = pod.spec ?? {}
    const c = spec.containers?.[0]
    if (!c?.image) return invalid('spec.containers[0].image', 'Required value')
    if (spec.hostname !== undefined && !DNS_LABEL.test(spec.hostname)) return invalid('spec.hostname', 'Invalid value')
    if (spec.subdomain !== undefined && !DNS_LABEL.test(spec.subdomain)) return invalid('spec.subdomain', 'Invalid value')
    if (c.securityContext?.procMount === 'Unmasked' && spec.hostUsers !== false) return invalid('spec.containers[0].securityContext.procMount', 'Invalid value: "Unmasked": must be the default value when hostUsers is true or unset')
    if (spec.dnsPolicy === 'None' && !(spec.dnsConfig?.nameservers?.length > 0)) return invalid('spec.dnsConfig', 'Required value: must provide at least one DNS nameserver when `dnsPolicy` is None')
    if ((spec.dnsConfig?.nameservers ?? []).length > 3) return invalid('spec.dnsConfig.nameservers', 'Invalid value: must not have more than 3 nameservers')
    for (const ns of spec.dnsConfig?.nameservers ?? []) if (!isIP(ns)) return invalid('spec.dnsConfig.nameservers', 'Invalid value: must be a valid IP address')
    for (const a of spec.hostAliases ?? []) {
      if (!isIP(a.ip)) return invalid('spec.hostAliases.ip', 'Invalid value: must be a valid IP address')
      for (const h of a.hostnames ?? []) if (!DNS_SUBDOMAIN.test(h)) return invalid('spec.hostAliases.hostnames', 'Invalid value: a lowercase RFC 1123 subdomain')
    }
    for (const v of spec.volumes ?? []) {
      if (v.projected) for (const s of v.projected.sources ?? []) if (s.secret && s.secret.optional !== true && !this.objects.has(`secrets/${s.secret.name}`)) return invalid('spec.volumes', 'secret not found')
    }
    const inits: Json[] = spec.initContainers ?? []
    for (const [kind, list] of [
      ['initContainers', inits],
      ['containers', spec.containers as Json[]],
    ] as const) {
      for (const [i, each] of list.entries()) {
        const sc = each.securityContext ?? {}
        if (sc.privileged === true && sc.allowPrivilegeEscalation === false) return invalid(`spec.${kind}[${i}].securityContext`, 'Invalid value: cannot set `allowPrivilegeEscalation` to false and `privileged` to true')
        for (const m of each.volumeMounts ?? []) {
          if (m.mountPropagation === 'Bidirectional' && sc.privileged !== true) return invalid(`spec.${kind}[${i}].volumeMounts.mountPropagation`, 'Forbidden: Bidirectional mount propagation is available only to privileged containers')
          if (!(spec.volumes ?? []).some((v: Json) => v.name === m.name)) return invalid(`spec.${kind}[${i}].volumeMounts.name`, `Not found: "${m.name}"`)
        }
      }
    }
    if (this.o.podSecurityRestricted) {
      const psc = spec.securityContext ?? {}
      // runner-hosts' admission policy for a guest kernel: one init container, pinned, in a pod of a named class
      const guestClass = this.o.guestKernelClasses.includes(spec.runtimeClassName)
      const guestInit = guestClass && inits.length === 1 && this.isGuestKernelContainer(inits[0], spec) ? inits[0] : null
      const violations: string[] = []
      for (const each of [...inits, ...(spec.containers as Json[])]) {
        if (each === guestInit) continue
        const csc = each.securityContext ?? {}
        if (csc.allowPrivilegeEscalation !== false) violations.push('allowPrivilegeEscalation != false')
        if (!(csc.capabilities?.drop ?? []).includes('ALL')) violations.push('unrestricted capabilities')
        if (csc.runAsNonRoot === false || (psc.runAsNonRoot !== true && csc.runAsNonRoot !== true)) violations.push('runAsNonRoot != true')
        if (csc.runAsUser === 0) violations.push('runAsUser=0')
        const seccomp = csc.seccompProfile?.type ?? psc.seccompProfile?.type
        const unconfinedRunner = guestInit !== null && each.name === GUEST_KERNEL.runner && csc.seccompProfile?.type === 'Unconfined'
        if (seccomp !== 'RuntimeDefault' && seccomp !== 'Localhost' && !unconfinedRunner) violations.push('seccompProfile')
        if (csc.privileged) violations.push('privileged')
      }
      if (psc.seccompProfile !== undefined && psc.seccompProfile?.type !== 'RuntimeDefault' && psc.seccompProfile?.type !== 'Localhost') violations.push('seccompProfile')
      if (spec.hostNetwork || spec.hostPID || spec.hostIPC) violations.push('host namespaces')
      if (violations.length > 0) return status(403, 'Forbidden', `pods "${name}" is forbidden: violates PodSecurity "restricted:latest": ${[...new Set(violations)].join(', ')}`)
    }
    if (this.o.maxPods !== undefined) {
      const used = this.all('pods').filter((p) => p.status?.phase !== 'Succeeded' && p.status?.phase !== 'Failed').length
      if (used >= this.o.maxPods) return status(403, 'Forbidden', `pods "${name}" is forbidden: exceeded quota: runners, requested: pods=1, used: pods=${used}, limited: pods=${this.o.maxPods}`, { name, kind: 'pods' })
    }
    return null
  }

  /** The one privileged container runner-hosts' guest admission policy admits: its name, command, image, mount and nothing else. */
  private isGuestKernelContainer(c: Json, spec: Json): boolean {
    const sc = c.securityContext ?? {}
    const mounts: Json[] = c.volumeMounts ?? []
    const runner = (spec.containers as Json[]).find((each) => each.name === GUEST_KERNEL.runner)
    const volume = (spec.volumes ?? []).find((v: Json) => v.name === GUEST_KERNEL.volume)
    return (
      c.name === GUEST_KERNEL.name &&
      runner !== undefined &&
      c.image === runner.image &&
      JSON.stringify(c.command) === JSON.stringify(GUEST_KERNEL.command) &&
      c.args === undefined &&
      (c.env ?? []).length === 0 &&
      (c.envFrom ?? []).length === 0 &&
      sc.privileged === true &&
      sc.readOnlyRootFilesystem === true &&
      mounts.length === 1 &&
      mounts[0].name === GUEST_KERNEL.volume &&
      mounts[0].mountPath === GUEST_KERNEL.mountPath &&
      volume?.emptyDir?.medium === 'Memory'
    )
  }

  private remove(kind: string, name: string, options: Json): Response {
    const stored = this.objects.get(`${kind}/${name}`)
    if (!stored) return notFound(kind, name)
    const uid = options.preconditions?.uid
    if (uid && uid !== stored.obj.metadata.uid) return status(409, 'Conflict', `Operation cannot be fulfilled on ${kind} "${name}": Precondition failed: UID in precondition: ${uid}, UID in object meta: ${stored.obj.metadata.uid}`, { name, kind })
    const obj = stored.obj
    if (kind === 'pods') {
      const grace = options.gracePeriodSeconds ?? obj.spec?.terminationGracePeriodSeconds ?? 30
      if (!obj.metadata.deletionTimestamp) {
        obj.metadata.deletionTimestamp = now()
        obj.metadata.deletionGracePeriodSeconds = grace
        const ended = obj.status?.phase === 'Succeeded' || obj.status?.phase === 'Failed'
        const ms = ended ? 0 : Math.min(grace * 1000, this.o.maxGraceMs)
        setTimeout(() => {
          this.stopKubelet(name)
          this.objects.delete(`pods/${name}`)
          this.collect()
        }, ms)
      }
      return Response.json(obj)
    }
    if (kind === 'persistentvolumeclaims') {
      obj.metadata.deletionTimestamp ??= now()
      this.collect()
      return Response.json(obj)
    }
    if (kind === 'volumesnapshots') {
      this.objects.delete(`${kind}/${name}`)
      const contentName = obj.status?.boundVolumeSnapshotContentName
      const content = contentName ? this.get('volumesnapshotcontents', contentName) : undefined
      if (content && content.spec.deletionPolicy === 'Delete') {
        this.objects.delete(`volumesnapshotcontents/${contentName}`)
        this.snapshotData.delete(contentName)
      }
      return Response.json(obj)
    }
    this.objects.delete(`${kind}/${name}`)
    if (kind === 'configmaps') {
      // The garbage collector: pods and services owned by this ConfigMap go too.
      for (const owned of ['pods', 'services']) for (const o of this.all(owned)) if (this.owns(obj, o)) this.remove(owned, o.metadata.name, {})
    }
    return Response.json({ kind: 'Status', apiVersion: 'v1', status: 'Success', details: { name, kind } })
  }

  private owns(owner: Json, obj: Json): boolean {
    return (obj.metadata.ownerReferences ?? []).some((r: Json) => r.uid === owner.metadata.uid)
  }

  /** Claims whose deletion waits for their pods (the pvc-protection finalizer) go once no pod uses them, and what they own with them. */
  private collect(): void {
    for (const pvc of this.all('persistentvolumeclaims')) {
      if (!pvc.metadata.deletionTimestamp) continue
      if (this.all('pods').some((p) => p.spec?.volumes?.some((v: Json) => v.persistentVolumeClaim?.claimName === pvc.metadata.name))) continue
      this.objects.delete(`persistentvolumeclaims/${pvc.metadata.name}`)
      for (const np of this.all('networkpolicies')) if (this.owns(pvc, np)) this.objects.delete(`networkpolicies/${np.metadata.name}`)
      const pv = this.get('persistentvolumes', pvc.spec.volumeName)
      if (!pv) continue
      if (pv.spec.persistentVolumeReclaimPolicy === 'Delete') {
        this.objects.delete(`persistentvolumes/${pv.metadata.name}`)
        this.disks.delete(pv.metadata.name)
      } else pv.status = { phase: 'Released' }
    }
  }

  /** Immediate binding: a PersistentVolume of the class's reclaim policy, with the snapshot's files for a restore. */
  private bind(pvc: Json): void {
    const pvName = `pvc-${pvc.metadata.uid}`
    const files = new Map<string, Uint8Array>()
    const source = pvc.spec.dataSource?.name ? this.get('volumesnapshots', pvc.spec.dataSource.name) : undefined
    const contentName = source?.status?.boundVolumeSnapshotContentName
    if (contentName) for (const [p, b] of this.snapshotData.get(contentName) ?? []) files.set(p, b.slice())
    this.disks.set(pvName, { files })
    this.objects.set(`persistentvolumes/${pvName}`, {
      kind: 'persistentvolumes',
      obj: {
        apiVersion: 'v1',
        kind: 'PersistentVolume',
        metadata: { name: pvName, uid: crypto.randomUUID(), creationTimestamp: now(), resourceVersion: String(++this.resourceVersion) },
        spec: {
          capacity: { storage: pvc.spec.resources.requests.storage },
          accessModes: pvc.spec.accessModes,
          persistentVolumeReclaimPolicy: this.o.reclaimPolicy,
          storageClassName: pvc.spec.storageClassName,
          claimRef: { kind: 'PersistentVolumeClaim', namespace: this.namespace, name: pvc.metadata.name, uid: pvc.metadata.uid },
        },
        status: { phase: 'Bound' },
      },
    })
    pvc.spec.volumeName = pvName
    pvc.status = { phase: 'Bound', capacity: { storage: pvc.spec.resources.requests.storage }, accessModes: pvc.spec.accessModes }
  }

  private cut(vs: Json): void {
    const claim = vs.spec?.source?.persistentVolumeClaimName
    const pvc = this.get('persistentvolumeclaims', claim)
    if (!pvc) {
      vs.status = { readyToUse: false, error: { message: 'source claim not found', time: now() } }
      return
    }
    const contentName = `snapcontent-${vs.metadata.uid}`
    const data = new Map<string, Uint8Array>()
    for (const [p, b] of this.disks.get(pvc.spec.volumeName)?.files ?? []) data.set(p, b.slice())
    this.snapshotData.set(contentName, data)
    this.objects.set(`volumesnapshotcontents/${contentName}`, {
      kind: 'volumesnapshotcontents',
      obj: {
        apiVersion: 'snapshot.storage.k8s.io/v1',
        kind: 'VolumeSnapshotContent',
        metadata: { name: contentName, uid: crypto.randomUUID(), creationTimestamp: now(), resourceVersion: String(++this.resourceVersion) },
        spec: { deletionPolicy: this.o.snapshotDeletionPolicy, driver: 'fake.csi', volumeSnapshotClassName: vs.spec.volumeSnapshotClassName, source: { volumeHandle: pvc.spec.volumeName }, volumeSnapshotRef: { kind: 'VolumeSnapshot', namespace: this.namespace, name: vs.metadata.name, uid: vs.metadata.uid } },
        status: { readyToUse: true, restoreSize: 0 },
      },
    })
    vs.status = { boundVolumeSnapshotContentName: contentName, creationTime: now(), readyToUse: true, restoreSize: pvc.spec.resources.requests.storage }
  }

  // ── the kubelet ──

  private startKubelet(name: string): void {
    const kubelet: { timers: Array<ReturnType<typeof setTimeout>>; health?: ReturnType<typeof Bun.serve> } = { timers: [] }
    this.kubelets.set(name, kubelet)
    kubelet.timers.push(
      setTimeout(() => {
        const pod = this.get('pods', name)
        if (!pod || pod.metadata.deletionTimestamp) return
        if (this.o.unschedulable) {
          pod.status = { phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable', message: '0/3 nodes are available: 3 Insufficient memory.' }] }
          return
        }
        pod.spec.nodeName = 'fake-node-1'
        pod.status = { phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'True' }], containerStatuses: [{ name: pod.spec.containers[0].name, ready: false, state: { waiting: { reason: 'ContainerCreating' } } }] }
        kubelet.timers.push(setTimeout(() => this.run(name, kubelet), this.o.startMs))
      }, this.o.scheduleMs),
    )
  }

  private run(name: string, kubelet: { health?: ReturnType<typeof Bun.serve> }): void {
    const pod = this.get('pods', name)
    if (!pod || pod.metadata.deletionTimestamp) return
    const c = pod.spec.containers[0]
    if (this.o.badImages?.includes(c.image)) {
      pod.status.containerStatuses = [{ name: c.name, ready: false, state: { waiting: { reason: 'ImagePullBackOff', message: `Back-off pulling image "${c.image}"` } } }]
      return
    }
    // an init container that fails ends a pod that never restarts (restartPolicy Never) before its containers start
    const init = (pod.spec.initContainers ?? []).find((each: Json) => this.o.crashingContainers?.includes(each.name))
    if (init) {
      const at = now()
      pod.status = {
        ...pod.status,
        phase: 'Failed',
        startTime: at,
        initContainerStatuses: [{ name: init.name, ready: false, restartCount: 0, state: { terminated: { reason: 'Error', exitCode: 1, startedAt: at, finishedAt: at } } }],
        containerStatuses: [{ name: c.name, ready: false, state: { waiting: { reason: 'PodInitializing' } } }],
      }
      return
    }
    if ((pod.spec.initContainers ?? []).length > 0) pod.status.initContainerStatuses = pod.spec.initContainers.map((each: Json) => ({ name: each.name, ready: true, restartCount: 0, state: { terminated: { reason: 'Completed', exitCode: 0 } } }))
    if (this.o.crashingContainers?.includes(c.name)) {
      pod.status.containerStatuses = [{ name: c.name, ready: false, restartCount: 3, state: { waiting: { reason: 'CrashLoopBackOff', message: 'back-off restarting failed container' } }, lastState: { terminated: { reason: 'Error', exitCode: 78 } } }]
      return
    }
    const port = c.ports?.find((p: Json) => p.name === 'health')?.containerPort
    const address = () => `127.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`
    if (port === undefined) pod.status.podIP = address()
    for (let attempt = 0; port !== undefined && attempt < 20 && !kubelet.health; attempt++) {
      const ip = address()
      try {
        kubelet.health = Bun.serve({ hostname: ip, port, fetch: (req) => (new URL(req.url).pathname === '/health' ? Response.json({ status: 'ok' }) : new Response('not found', { status: 404 })) })
        pod.status.podIP = ip
      } catch {
        kubelet.health = undefined
      }
    }
    const startedAt = now()
    pod.status = { ...pod.status, phase: 'Running', startTime: startedAt, conditions: [{ type: 'PodScheduled', status: 'True' }, { type: 'Ready', status: 'True' }], containerStatuses: [{ name: c.name, ready: true, state: { running: { startedAt } } }] }
  }

  private stopKubelet(name: string): void {
    const kubelet = this.kubelets.get(name)
    if (!kubelet) return
    for (const t of kubelet.timers) clearTimeout(t)
    kubelet.health?.stop(true)
    this.kubelets.delete(name)
  }
}
