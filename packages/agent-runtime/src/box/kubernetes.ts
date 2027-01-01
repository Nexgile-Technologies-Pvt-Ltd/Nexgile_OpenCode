/**
 * Boxes as pods of a Kubernetes cluster whose nodes have gVisor (https://gvisor.dev/docs/user_guide/quick_start/kubernetes/). A cluster has no
 * other way: a pod shares the kernel of its node with everything else there, and that is not enough for code that nobody knows.
 *
 * A pod always has a network, and the rules of the chart close it. Whether the network of this cluster keeps such rules, the trial from the
 * inside shows (`probe.ts`). Some networks begin with it only when the pod is there already, so each box looks for itself before it says that it
 * is ready (`network` in infra/agent-runtime/box/inside.py). The service has the right to make, see and delete pods in its own name space, and
 * to speak to them, and no other.
 */
import { startOf, startOfMaybe } from '@nexgile/agent-spec/cut'
import { readFile } from 'node:fs/promises'
import { type BoxMaker, BOX_USER, type MadeFor, type MakerOptions, memoryOf, NoBox, type OpenBox, SHARED, TEMPORARY } from './maker.ts'

const LABEL = 'agents.nexgile.com/boxes'
/** Where a pod finds its own rights. */
const OWN_RIGHTS = '/var/run/secrets/kubernetes.io/serviceaccount'
const ANSWER_MS = 30_000
/** Until a pod runs: an image that the node does not have yet takes its time. */
const BEGIN_MS = 120_000
const LOOK_MS = 100
/** So long the cluster may take to say why a box went away in the middle of a program. */
const SAYS_WHY_MS = 5_000
/** The cluster ends a pod after this time, also when nobody is left who would: longer than a warm box waits, beside the time in which it works. */
const WAITS_MS = 3_600_000
/** The first byte of each message says whose it is (https://kubernetes.io/docs/reference/using-api/api-concepts/, `v4.channel.k8s.io`). */
const PROTOCOL = 'v4.channel.k8s.io'
const STANDARD_INPUT = 0
const STANDARD_OUTPUT = 1

export interface KubernetesOptions extends MakerOptions {
  /** Of the pods. Null: that of the service itself. */
  namespace: string | null
  /** The name of the RuntimeClass whose handler is gVisor. */
  runtimeClass: string
  nodeSelector?: Record<string, string>
  tolerations?: ReadonlyArray<Record<string, unknown>>
  pullSecrets?: readonly string[]
  /** What a box asks for, as a part of what it may have at most. A cluster gives a node to no more pods than ask for its memory. */
  requests?: { memory: number; processors: number }
  /** The pod of the service: when it goes, the cluster takes its boxes away, too. */
  owner?: { name: string; uid: string } | null
  /** For tests. */
  api?: { address: string; token: () => Promise<string>; ca?: string }
}

interface Pod {
  metadata: { name: string }
  status?: {
    phase?: string
    message?: string
    conditions?: Array<{ type: string; status: string; message?: string }>
    containerStatuses?: Array<{ state?: { waiting?: { reason?: string; message?: string }; terminated?: { reason?: string } } }>
  }
}

export class KubernetesBoxes implements BoxMaker {
  readonly way = 'gvisor'
  private known: Promise<{ address: string; token: () => Promise<string>; ca: string | undefined; namespace: string }> | null = null

  constructor(private readonly options: KubernetesOptions) {}

  async check(signal: AbortSignal): Promise<void> {
    await this.pods('GET', '?limit=1', { signal })
  }

  async clear(signal: AbortSignal): Promise<number> {
    const { items } = (await this.pods('GET', `?labelSelector=${encodeURIComponent(`${LABEL}=${this.options.installation}`)}`, { signal })) as { items: Pod[] }
    await Promise.all(items.map(({ metadata: { name } }) => this.delete(name)))
    return items.length
  }

  async make(signal: AbortSignal, made?: MadeFor): Promise<OpenBox> {
    signal.throwIfAborted()
    // Who asked may go away in the middle of it. The cluster makes it all the same, and only its answer says which one has to be taken away
    const { metadata: { name } } = (await this.pods('POST', '', { body: this.pod(made) })) as Pod
    try {
      signal.throwIfAborted()
      await this.untilItRuns(name, signal)
      const line = await this.attach(name, signal)
      return { name, hasNetwork: true, output: line.output(), write: line.write, remove: (isLost) => this.remove(name, line, isLost) }
    } catch (error) {
      await this.delete(name)
      throw error
    }
  }

  private pod(made?: MadeFor): object {
    const options = { ...this.options, ...made }
    const { image, installation, limits, processors, runtimeClass, nodeSelector, tolerations, pullSecrets, requests, owner, temporary = TEMPORARY, startsFiles } = options
    const memory = memoryOf(options)
    const folder = (name: string, size: number) => ({ name, emptyDir: { medium: 'Memory', sizeLimit: String(size) } })
    return {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: {
        generateName: 'box-',
        labels: { 'app.kubernetes.io/name': 'nexgile-agent-box', [LABEL]: installation },
        ...(owner ? { ownerReferences: [{ apiVersion: 'v1', kind: 'Pod', name: owner.name, uid: owner.uid, blockOwnerDeletion: false, controller: false }] } : {}),
      },
      spec: {
        runtimeClassName: runtimeClass,
        restartPolicy: 'Never',
        activeDeadlineSeconds: Math.ceil(limits.seconds + WAITS_MS / 1000),
        terminationGracePeriodSeconds: 0,
        // no right in the cluster, and no word about what else runs there
        automountServiceAccountToken: false,
        enableServiceLinks: false,
        dnsPolicy: 'None',
        dnsConfig: { nameservers: ['127.0.0.1'] },
        hostname: 'box',
        securityContext: { runAsNonRoot: true, runAsUser: BOX_USER, runAsGroup: BOX_USER, fsGroup: BOX_USER, seccompProfile: { type: 'RuntimeDefault' } },
        ...(nodeSelector ? { nodeSelector } : {}),
        ...(tolerations ? { tolerations } : {}),
        ...(pullSecrets ? { imagePullSecrets: pullSecrets.map((name) => ({ name })) } : {}),
        // the last one takes the place of the memory that programs share: every pod gets one that can be written, 64 MB beside its limits. Only a
        // workbench has it, within its limits
        volumes: [folder('work', limits.disk), folder('tmp', temporary), folder('run', 2 * 1024 * 1024), folder('shared', startsFiles ? SHARED : 4096)],
        containers: [
          {
            name: 'box',
            image,
            stdin: true, stdinOnce: true, tty: false,
            securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
            resources: {
              limits: { memory: String(memory), cpu: String(processors) },
              requests: { memory: String(requests?.memory ?? memory), cpu: String(requests?.processors ?? processors) },
            },
            volumeMounts: [{ name: 'work', mountPath: '/work' }, { name: 'tmp', mountPath: '/tmp' }, { name: 'run', mountPath: '/run/box' }, { name: 'shared', mountPath: '/dev/shm', readOnly: !startsFiles }],
          },
        ],
      },
    }
  }

  private async untilItRuns(name: string, signal: AbortSignal): Promise<void> {
    const end = performance.now() + BEGIN_MS
    let why = 'the cluster gives it no node in time'
    while (performance.now() < end) {
      const { status = {} } = (await this.pods('GET', `/${name}`, { signal })) as Pod
      if (status.phase === 'Running') return
      const waiting = status.containerStatuses?.[0]?.state?.waiting
      // the cluster tries these again and again, and they do not get better by themselves
      if (/^(?:ErrImagePull|ImagePullBackOff|InvalidImageName|CreateContainerConfigError|CreateContainerError)$/.test(waiting?.reason ?? '')) throw new NoBox(`The cluster cannot start a box: ${waiting!.reason}. ${startOfMaybe(waiting!.message, 300) ?? ''}`.trim())
      if (status.phase === 'Failed' || status.phase === 'Succeeded') throw new NoBox(`A new box ended before it began: ${status.message ?? status.containerStatuses?.[0]?.state?.terminated?.reason ?? 'without a reason'}.`)
      why = status.conditions?.find(({ type, status: is }) => type === 'PodScheduled' && is === 'False')?.message ?? waiting?.message ?? why
      await Bun.sleep(LOOK_MS)
    }
    throw new NoBox(`The cluster does not start a box: ${startOf(why, 300)}.`)
  }

  private async attach(name: string, signal: AbortSignal): Promise<PodLine> {
    const { address, token, ca, namespace } = await this.place()
    const url = `${address.replace(/^http/, 'ws')}/api/v1/namespaces/${namespace}/pods/${name}/attach?container=box&stdin=true&stdout=true&stderr=false&tty=false`
    // Bun takes headers and certificates here, which a browser does not
    const socket = new WebSocket(url, { protocols: [PROTOCOL], headers: { authorization: `Bearer ${await token()}` }, ...(ca ? { tls: { ca } } : {}) } as unknown as string[])
    const line = new PodLine(socket)
    if (await line.isOpen(signal)) return line
    signal.throwIfAborted()
    throw new NoBox('The cluster gives no line to a new box. Does the service have the right "pods/attach"?')
  }

  private async remove(name: string, line: PodLine, isLost = false): Promise<{ outOfMemory: boolean }> {
    const hasGone = line.hasGone
    line.end()
    const whyEnded = async () => {
      const pod = (await this.pods('GET', `/${name}`).catch(() => null)) as Pod | null
      return { reason: pod?.status?.containerStatuses?.[0]?.state?.terminated?.reason, mayCome: pod?.status?.phase === 'Running' }
    }
    let why = await whyEnded()
    // the line is closed at once, and the cluster hears of the end from the machine of the pod, a second later or so
    for (const from = performance.now(); isLost && hasGone && !why.reason && why.mayCome && performance.now() - from < SAYS_WHY_MS; why = await whyEnded()) await Bun.sleep(LOOK_MS)
    await this.delete(name)
    return { outOfMemory: why.reason === 'OOMKilled' }
  }

  private async delete(name: string): Promise<void> {
    for (let again = 0; again < 5; again++) {
      const isGone = await this.pods('DELETE', `/${name}?gracePeriodSeconds=0`).then(() => true, (error: unknown) => error instanceof Refused && error.status === 404)
      if (isGone) return
      await Bun.sleep(200 * 2 ** again)
    }
  }

  private async pods(method: string, path: string, { body, signal }: { body?: object; signal?: AbortSignal } = {}): Promise<unknown> {
    const { address, token, ca, namespace } = await this.place()
    const time = AbortSignal.timeout(ANSWER_MS)
    let response: Response
    let text: string
    try {
      response = await fetch(`${address}/api/v1/namespaces/${namespace}/pods${path}`, {
        method,
        signal: signal ? AbortSignal.any([signal, time]) : time,
        headers: { authorization: `Bearer ${await token()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        // the cluster is reached without the proxy of the company
        proxy: false,
        ...(ca ? { tls: { ca } } : {}),
      } as RequestInit)
      text = await response.text()
    } catch (error) {
      signal?.throwIfAborted()
      throw new NoBox(`The cluster does not answer (${(error as { code?: string }).code ?? (error as Error).name}).`)
    }
    if (!response.ok) throw new Refused(response.status, text)
    return JSON.parse(text)
  }

  private place() {
    return (this.known ??= this.lookUp().catch((error: unknown) => {
      this.known = null
      throw error
    }))
  }

  private async lookUp() {
    const { api, namespace } = this.options
    if (api) return { address: api.address, token: api.token, ca: api.ca, namespace: namespace ?? 'default' }
    const { KUBERNETES_SERVICE_HOST: host, KUBERNETES_SERVICE_PORT: port = '443' } = process.env
    if (!host) throw new NoBox('This service does not run in a Kubernetes cluster.')
    const read = (name: string) =>
      readFile(`${OWN_RIGHTS}/${name}`, 'utf8').catch(() => {
        throw new NoBox('This pod has no rights in the cluster: its service account is not there.')
      })
    return {
      address: `https://${host.includes(':') ? `[${host}]` : host}:${port}`,
      // the cluster changes it every hour
      token: async () => (await read('token')).trim(),
      ca: await read('ca.crt'),
      namespace: namespace ?? (await read('namespace')).trim(),
    }
  }
}

class Refused extends NoBox {
  constructor(readonly status: number, text: string) {
    let message = ''
    try {
      message = String((JSON.parse(text) as { message?: unknown }).message ?? '')
    } catch {
      // it said nothing that can be read
    }
    super(`The cluster refused it (${status}): ${startOf(message, 300)}`)
  }
}

/** The line to the first program of a pod, over a WebSocket. */
class PodLine {
  /** The other side closed it: the program has ended, or the way to it is broken. */
  hasGone = false
  private readonly pieces: Uint8Array[] = []
  private isOver = false
  private wake: (() => void) | null = null
  private readonly opened = Promise.withResolvers<boolean>()

  constructor(private readonly socket: WebSocket) {
    socket.binaryType = 'arraybuffer'
    socket.addEventListener('open', () => this.opened.resolve(true))
    socket.addEventListener('message', ({ data }: MessageEvent<ArrayBuffer | string>) => {
      const bytes = typeof data === 'string' ? Buffer.from(data) : new Uint8Array(data)
      if (bytes[0] !== STANDARD_OUTPUT || bytes.byteLength === 1) return
      this.pieces.push(bytes.subarray(1))
      this.wake?.()
    })
    const over = () => {
      this.opened.resolve(false)
      this.hasGone ||= !this.isOver
      this.isOver = true
      this.wake?.()
    }
    socket.addEventListener('close', over)
    socket.addEventListener('error', over)
  }

  async isOpen(signal: AbortSignal): Promise<boolean> {
    const stop = () => this.end()
    const time = setTimeout(stop, ANSWER_MS)
    signal.addEventListener('abort', stop, { once: true })
    try {
      return await this.opened.promise
    } finally {
      clearTimeout(time)
      signal.removeEventListener('abort', stop)
    }
  }

  async *output(): AsyncGenerator<Uint8Array> {
    for (;;) {
      for (let piece = this.pieces.shift(); piece; piece = this.pieces.shift()) yield piece
      if (this.isOver) return
      await new Promise<void>((resolve) => (this.wake = resolve))
      this.wake = null
    }
  }

  readonly write = async (bytes: Uint8Array): Promise<void> => {
    if (this.isOver) return
    // the cluster takes messages of at most 1 MB
    for (let at = 0; at < bytes.byteLength; at += 512 * 1024) {
      const part = bytes.subarray(at, at + 512 * 1024)
      const message = new Uint8Array(part.byteLength + 1)
      message[0] = STANDARD_INPUT
      message.set(part, 1)
      this.socket.send(message)
      while (!this.isOver && this.socket.bufferedAmount > 4 * 1024 * 1024) await Bun.sleep(5)
    }
  }

  end(): void {
    this.isOver = true
    this.opened.resolve(false)
    this.wake?.()
    this.socket.close()
  }
}
