/**
 * MCH-9 (#2334): what the platform asks this machine to do, done with the runners of this machine (`Machine.runners`, for Linux the Docker provider that
 * platform-api uses on a developer's computer, ./machine.ts): one piece of work for a stream, a WebSocket of a runner, or its health.
 *
 * - Everything may come twice: the platform asks again when the connection broke before the answer. So what concerns one workspace is done one after the other, and
 *   a `delete` that comes while its `wake` still works finds what that makes.
 * - Which image a runner starts from is this machine's to say (`mayUse`): the platform names the one that this machine reported.
 * - A WebSocket goes to the runner's own port on this machine, with the token that the platform signed, and so does a visitor of an app in the workspace. The
 *   runner checks both as everywhere.
 */
import { PREVIEW_CALL_PREFIX } from '@nexgile/platform-client/internal'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { answerThrough } from '../../platform-api/src/modules/own-machines/wire/http.ts'
import { CallAnswer, HealthAnswer, headersToPassOn, MachineCall, openedWith, PreviewAsk, readAs, WS_HEADERS, WS_OPENED, type CallFailure, type CallResult, type MachineSpec, type MachineWork, type PreviewAnswer } from '../../platform-api/src/modules/own-machines/wire/messages.ts'
import { CLOSED, type MuxStream } from '../../platform-api/src/modules/own-machines/wire/mux.ts'
import { firstOf, tieClient } from '../../platform-api/src/modules/own-machines/wire/sockets.ts'
import type { RunnerEndpoint, RunnerProvider, RunnerSpec } from '../../platform-api/src/modules/runners/provider.ts'
import { snapshotTags, SnapshotError, type VolumeSnapshots } from '../../platform-api/src/modules/runners/volume-snapshots.ts'
import type { Asked } from './line.ts'
import { errorWords, type Log } from './log.ts'

export interface Machine {
  runners: RunnerProvider
  snapshots: VolumeSnapshots
  /** How a runner is confined, where it is on the network, and with what beside it: this machine's own part of the spec. */
  specOf(spec: MachineSpec): RunnerSpec
  mayUse(image: string): boolean
  /** Signed the runners' own certificates; null: they speak without TLS (development). */
  ca: string | null
}

const OPEN_MS = 10_000
const HEALTH_MS = 5_000
/** An app hears that a visitor is still there, as from the platform's own runners (`modules/previews/socket.ts`). */
const PING_MS = 30_000

export class Refusal extends Error {
  constructor(
    readonly code: CallFailure,
    message: string,
  ) {
    super(message)
  }
}

export class Work {
  /** The last piece of work of each workspace. */
  private readonly last = new Map<string, Promise<unknown>>()
  /** Which workspace a runner is of, as far as this start of the program knows. */
  private readonly workspaceOf = new Map<string, string>()

  constructor(
    private readonly machine: Machine,
    private readonly log: Log,
  ) {}

  /** Pieces of work that are not finished. */
  get busy(): number {
    return this.last.size
  }

  asked(stream: MuxStream, header: Asked): void {
    switch (header.k) {
      case 'call':
        return void this.call(stream)
      case 'ws':
        return void this.webSocket(stream, header.ref, header.headers)
      case 'preview':
        return void this.preview(stream, header.ref)
      case 'health':
        return void this.health(stream, header.ref)
    }
  }

  private call(stream: MuxStream): void {
    stream.handle({
      onMessage: async (message) => {
        const answer = await this.answerTo(message)
        stream.send(JSON.stringify(answer))
        stream.end()
      },
    })
  }

  private async answerTo(message: string | Uint8Array): Promise<CallAnswer> {
    const call = readAs(MachineCall, message)
    if (!call) return { ok: false, code: 'invalid', message: 'this program does not know that work' }
    const began = performance.now()
    try {
      const result = await this.inTurn(this.keyOf(call), () => this.do(call))
      if (call.do !== 'status' && !call.do.startsWith('list')) this.log.info('work.done', { work: call.do, ...namesIn(call), ms: Math.round(performance.now() - began) })
      return { ok: true, result }
    } catch (err) {
      const { code, message: said } = failureOf(err)
      this.log.warn('work.failed', { work: call.do, ...namesIn(call), code, reason: said, ms: Math.round(performance.now() - began) })
      return { ok: false, code, message: said }
    }
  }

  /** What is done one after the other; null: at once. */
  private keyOf(call: MachineCall): string | null {
    switch (call.do) {
      case 'status':
      case 'listManaged':
      case 'listResources':
      case 'listSnapshots':
        return null
      case 'ensureVolume':
      case 'create':
      case 'wake':
        return call.spec.workspaceId
      case 'deleteResources':
      case 'restore':
        return call.workspaceId
      case 'snapshot':
        return call.volumeRef
      case 'deleteSnapshot':
        return call.id
      case 'deleteVolume':
        return workspaceIn(call.ref) ?? call.ref
      default:
        return this.workspaceOf.get(call.ref) ?? call.ref
    }
  }

  private async inTurn<T>(key: string | null, work: () => Promise<T>): Promise<T> {
    if (key === null) return work()
    const mine = (this.last.get(key) ?? Promise.resolve()).then(work, work)
    this.last.set(key, mine)
    try {
      return await mine
    } finally {
      if (this.last.get(key) === mine) this.last.delete(key)
    }
  }

  private spec(asked: MachineSpec): RunnerSpec {
    if (!this.machine.mayUse(asked.image)) throw new Refusal('image_missing', 'this machine does not have that image of the runner')
    return this.machine.specOf(asked)
  }

  private async do(call: MachineCall): Promise<CallResult<MachineWork>> {
    const { runners, snapshots } = this.machine
    switch (call.do) {
      case 'ensureVolume':
        return runners.ensureVolume(this.machine.specOf(call.spec))
      case 'create': {
        const { providerRef: ref } = await runners.create(this.spec(call.spec))
        this.workspaceOf.set(ref, call.spec.workspaceId)
        return { ref }
      }
      case 'start':
        return runners.start(call.ref).then(nothing)
      case 'wake': {
        const { providerRef: ref } = await runners.wake(call.ref, this.spec(call.spec))
        this.workspaceOf.delete(call.ref)
        this.workspaceOf.set(ref, call.spec.workspaceId)
        return { ref }
      }
      case 'stop':
        return runners.stop(call.ref, { graceSeconds: call.graceSeconds }).then(nothing)
      case 'delete':
        await runners.delete(call.ref)
        this.workspaceOf.delete(call.ref)
        return null
      case 'deleteVolume':
        return runners.deleteVolume(call.ref).then(nothing)
      case 'status': {
        const s = await runners.status(call.ref)
        return { phase: s.phase, startedAt: s.startedAt ? new Date(s.startedAt).toISOString() : null, exitCode: s.exitCode ?? null, message: s.message ? short(s.message) : null, isReachable: s.endpoint !== undefined }
      }
      case 'onRunning':
        await runners.onRunning?.(call.ref)
        return null
      case 'listManaged': {
        const all = await runners.listManaged()
        for (const r of all) this.workspaceOf.set(r.providerRef, r.workspaceId)
        return all.map((r) => ({ ref: r.providerRef, workspaceId: r.workspaceId, runnerInstanceId: r.runnerInstanceId }))
      }
      case 'listResources':
        return (await runners.listWorkspaceResources?.()) ?? []
      case 'deleteResources':
        await runners.deleteWorkspaceResources?.(call.workspaceId)
        return null
      case 'snapshot':
        return snapshots.snapshotVolume(call.volumeRef, call.reason, snapshotTags(call, call.reason))
      case 'restore':
        return snapshots.restoreVolume(call.snapshot, { workspaceId: call.workspaceId, ...(call.sizeGiB !== null && { sizeGiB: call.sizeGiB }) })
      case 'listSnapshots':
        return snapshots.listSnapshots(call.volumeRef)
      case 'deleteSnapshot':
        return snapshots.deleteSnapshot(call.id).then(nothing)
    }
  }

  private async endpointOf(ref: string): Promise<RunnerEndpoint | null> {
    const status = await this.machine.runners.status(ref)
    return status.phase === 'running' ? (status.endpoint ?? null) : null
  }

  private async health(stream: MuxStream, ref: string): Promise<void> {
    let answer: HealthAnswer = { status: null, body: '' }
    try {
      const endpoint = await this.endpointOf(ref)
      if (endpoint) {
        const res = await fetch(endpoint.healthUrl, { signal: AbortSignal.timeout(HEALTH_MS), redirect: 'error', ...this.tls(endpoint.healthUrl) } as RequestInit)
        answer = { status: res.status, body: (await res.text()).slice(0, 16_000) }
      }
    } catch {
      // nobody answers there
    }
    stream.send(JSON.stringify(answer))
    stream.end()
  }

  private tls(url: string): object {
    return /^(?:wss|https):/.test(url) ? { tls: { ...(this.machine.ca ? { ca: this.machine.ca } : {}), rejectUnauthorized: true } } : {}
  }

  /** The runner's port, or null when the stream has nobody to talk to; then it is closed. */
  private async portOf(stream: MuxStream, ref: string): Promise<string | null> {
    const endpoint = await this.endpointOf(ref).catch(() => null)
    if (stream.closed) return null
    if (!endpoint) stream.close(CLOSED.gone, 'the runner is not there')
    return endpoint?.rpcUrl ?? null
  }

  private async webSocket(stream: MuxStream, ref: string, given: Record<string, string>): Promise<void> {
    const url = await this.portOf(stream, ref)
    if (url === null) return
    const headers = Object.fromEntries(WS_HEADERS.flatMap((name) => (given[name] === undefined ? [] : [[name, given[name]]])))
    this.open(stream, ref, url, headers, () => WS_OPENED)
  }

  private open(stream: MuxStream, ref: string, url: string, { 'sec-websocket-protocol': asked, ...headers }: Record<string, string>, opened: (socket: WebSocket) => string, pingMs?: number): void {
    const protocols = asked?.split(',').map((p) => p.trim()).filter(Boolean)
    let socket: WebSocket
    try {
      socket = new (WebSocket as unknown as new (url: string, init: object) => WebSocket)(url, { headers, ...(protocols?.length ? { protocols } : {}), ...this.tls(url) })
    } catch (err) {
      this.log.warn('runner.unreachable', { ref, ...errorWords(err) })
      return stream.close(CLOSED.failed, 'the runner could not be reached')
    }
    tieClient(socket, stream, { openMs: OPEN_MS, opened, ...(pingMs && { pingMs }) })
  }

  /** A visitor of an app in the workspace, on the runner's own port. The runner checks for which app the platform signed this, and an address elsewhere cannot be named. */
  private async preview(stream: MuxStream, ref: string): Promise<void> {
    const first = await firstOf(stream)
    if (!first) return
    const ask = readAs(PreviewAsk, first.message)
    if (!ask) return stream.close(CLOSED.protocol, 'not in its shape')
    const port = await this.portOf(stream, ref)
    if (port === null) return
    const own = new URL(port).origin
    const { href: url, pathname } = new URL(PREVIEW_CALL_PREFIX + ask.path, ask.isSocket ? own : own.replace(/^ws/, 'http'))
    if (!pathname.startsWith(`${PREVIEW_CALL_PREFIX}/`)) return stream.close(CLOSED.protocol, 'not a path of an app')
    const headers = new Headers(ask.headers)
    if (ask.isSocket) {
      this.open(stream, ref, url, Object.fromEntries(headers), (socket) => openedWith(socket.protocol), PING_MS)
      return first.go()
    }
    const answered = answerThrough(stream, {
      hasBody: ask.method !== 'GET' && ask.method !== 'HEAD',
      ask: (body, signal) => fetch(url, { method: ask.method, headers, signal, redirect: 'manual', decompress: false, ...(body ? { body, duplex: 'half', keepalive: false } : {}), ...this.tls(url) } as RequestInit),
      headOf: (response) => JSON.stringify({ status: response.status, headers: headersToPassOn(response.headers) } satisfies PreviewAnswer),
    })
    first.go()
    await answered.catch((err: unknown) => {
      if (!stream.closed) this.log.info('preview.failed', { ref, ...errorWords(err) })
      stream.close(CLOSED.failed, 'the runner does not answer')
    })
  }
}

const nothing = () => null
const short = (text: string): string => redactSecretsInText(text).replace(/\s+/g, ' ').trim().slice(0, 300)
const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/
/** The disk of a workspace is named after it. */
const workspaceIn = (ref: string): string | undefined => UUID.exec(ref)?.[0]

function namesIn(call: MachineCall): Record<string, string> {
  if ('spec' in call) return { workspace: call.spec.workspaceId, instance: call.spec.runnerInstanceId }
  if ('workspaceId' in call) return { workspace: call.workspaceId }
  return 'ref' in call ? { ref: call.ref } : {}
}

export function failureOf(err: unknown): { code: CallFailure; message: string } {
  const message = short(err instanceof Error ? err.message : String(err)) || 'it failed'
  if (err instanceof Refusal || err instanceof SnapshotError) return { code: err.code, message }
  if (/no space left on device|disk quota exceeded/i.test(message)) return { code: 'no_space', message }
  if (/no such image/i.test(message)) return { code: 'image_missing', message }
  return { code: err instanceof TypeError ? 'invalid' : 'failed', message }
}
