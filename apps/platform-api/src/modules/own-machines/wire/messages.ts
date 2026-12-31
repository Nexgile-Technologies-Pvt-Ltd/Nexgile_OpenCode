/**
 * MCH-9 (#2334): what platform-api and the program on a customer's machine (`nexgile-machine`, apps/own-machine) say to each
 * other over the one connection that the program opened (`GET /api/v1/machines/line`, a WebSocket). Both sides read what comes with
 * these shapes, and neither believes the other: the platform does not trust a machine that somebody else runs, and the program refuses
 * what it does not know.
 *
 * **To begin with**, three messages of text:
 *
 * 1. platform → program `hello`: a word that is new each time (`nonce`), our clock, and the protocols that we speak.
 * 2. program → platform `here`: its certificate's id, the start of the program (`run`), its clock, what it says of itself, and an Ed25519
 *    signature over `signedText`: only who has the private key can write it, and only for this connection and this platform.
 * 3. platform → program `welcome`, or `refused` with a code of `REFUSALS`, and the connection is closed with `CLOSED.refused`.
 *
 * **From then on** the connection carries streams (./mux.ts). The header of a stream says what it is for (`k`):
 *
 * | From | `k` | What it is |
 * | --- | --- | --- |
 * | platform | `call` | one piece of work: a `MachineCall`, then one `CallAnswer` |
 * | platform | `ws` | a WebSocket of the runner `ref`: `WS_OPENED` once it is open, then the messages go through as they are |
 * | platform | `preview` | a visitor of an app that runs in the workspace of the runner `ref` (docs/cloud/previews.md): a `PreviewAsk` and its body, then a `PreviewAnswer` and its body; for a WebSocket `openedWith`, then the messages as they are |
 * | platform | `health` | whether the runner `ref` is there: one `HealthAnswer` |
 * | platform | `moving` | this copy of platform-api stops: connect once more, and then leave this one |
 * | program | `http` | a request of a runner to the platform (its internal listener): `HttpAsk` in the header, the body, then `HttpAnswer` and its body |
 * | program | `report` | how the machine is, every `REPORT_MS`: a `MachineReport`, then one `ReportAnswer` |
 * | program | `renew` | a certificate for a new key: `RenewAsk`, then `RenewAnswer` |
 */
import { Id } from '@nexgile/platform-client/schemas/common'
import { MACHINE_KEY, MACHINE_PROTOCOL, MachineCertificate, MachineLoad, MachineSelf, MachineUpdate } from '@nexgile/platform-client/schemas/own-machines'
import { RESOURCE_CLASS_NAMES } from '@nexgile/platform-client/schemas/workspaces'
import { z } from 'zod'

/** The protocols that this version of the platform speaks. A program that is older than `min` connects, updates itself and gets no work. */
export const PROTOCOLS = { min: 1, max: MACHINE_PROTOCOL } as const

export const LINE_PATH = '/api/v1/machines/line'
/** The one address of the platform that runners on a machine know. Only their closed network has it; the program passes what comes there through its connection. */
export const MACHINE_PLATFORM_HOST = 'platform.machine.internal'
export const MACHINE_PLATFORM_PORT = 4101
export const MACHINE_PLATFORM_URL = `http://${MACHINE_PLATFORM_HOST}:${MACHINE_PLATFORM_PORT}`
/** Both must have said who they are by then. */
export const HANDSHAKE_MS = 10_000
/** A side that hears nothing for `SILENT_MS`, although it asks every `PING_MS`, gives the connection up. */
export const PING_MS = 5_000
export const SILENT_MS = 15_000
export const REPORT_MS = 15_000
/** The clocks may differ by this much. A machine whose clock is further away gets no new workspace: the tokens of a runner end by the clock. */
export const CLOCK_MS = 60_000

const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
const Time = z.number().int().min(0).max(8_640_000_000_000_000)
const Short = z.string().max(300)
/** The name of a container, a disk or a snapshot on the machine. */
export const Ref = z.string().max(200).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/)
const PublicKey = z.string().max(43).regex(/^[A-Za-z0-9_-]{43}$/)

// ---- to begin with ----

export const Hello = z.object({
  t: z.literal('hello'),
  nonce: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/),
  now: Time,
  protocols: z.object({ min: z.number().int().min(1), max: z.number().int().min(1) }),
})
export type Hello = z.infer<typeof Hello>

export const Here = z.strictObject({
  t: z.literal('here'),
  certificate: Id,
  /** Made anew at each start of the program: two programs with one certificate are told apart by it. */
  run: Uuid,
  now: Time,
  self: MachineSelf,
  signature: z.string().max(86).regex(/^[A-Za-z0-9_-]{86}$/),
})
export type Here = z.infer<typeof Here>

export const Welcome = z.object({
  t: z.literal('welcome'),
  machineId: Id,
  name: z.string().max(400),
  line: Uuid,
  /** True: the program is older than what the platform still gives work to. It has to update itself. */
  outdated: z.boolean(),
})
export type Welcome = z.infer<typeof Welcome>

/**
 * Why a program is refused. `another_copy`: a program with the same certificate is connected and answers. `busy`: too many knock at the
 * same time; come back. The others stay until somebody does something: the key was withdrawn, the machine was removed, the switch is off.
 */
export const REFUSALS = ['certificate_unknown', 'certificate_ended', 'signature_invalid', 'machine_removed', 'another_copy', 'feature_disabled', 'too_new', 'malformed', 'busy'] as const
export type Refusal = (typeof REFUSALS)[number]
export const Refused = z.object({ t: z.literal('refused'), code: z.enum(REFUSALS), message: Short })
export type Refused = z.infer<typeof Refused>

/** What the program signs. `platform`: the address that it dialled, so that a signature for one installation is none for another. */
export const signedText = (of: { platform: string; nonce: string; certificate: string; run: string; now: number }): string =>
  ['nexgile-machine line 1', new URL(of.platform).origin, of.nonce, of.certificate, of.run, String(of.now)].join('\n')

// ---- streams ----

/** Of a WebSocket, passed on to the runner. Everything else stays where it is. */
export const WS_HEADERS = ['authorization', 'sec-websocket-protocol', 'x-request-id', 'traceparent'] as const
/** The first message of the machine on a stream with a WebSocket: the runner opened it, and speaks the subprotocol behind the space. When it does not open, the stream is closed. */
export const WS_OPENED = 'open'
export const openedWith = (protocol: string): string => (protocol ? `${WS_OPENED} ${protocol}` : WS_OPENED)
/** The subprotocol of a WebSocket that is open ('' for none); null: this is another message. */
export function protocolOfOpened(message: string | Uint8Array): string | null {
  if (typeof message !== 'string') return null
  return message === WS_OPENED ? '' : (/^open ([!#$%&'*+.^_`|~0-9A-Za-z-]{1,200})$/.exec(message)?.[1] ?? null)
}
/** Of a request of a runner, passed on to the platform, and of its answer. */
export const HTTP_HEADERS = ['authorization', 'accept', 'content-type', 'content-length', 'idempotency-key', 'x-request-id', 'traceparent', 'user-agent', 'content-encoding', 'git-protocol', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'] as const
export const HTTP_ANSWER_HEADERS = ['content-type', 'content-length', 'cache-control', 'retry-after', 'content-encoding', 'www-authenticate', 'mcp-session-id', 'x-request-id', 'allow'] as const

const Headers_ = z.record(z.string().max(60), z.string().max(16_384))

export const StreamOpen = z.discriminatedUnion('k', [
  z.object({ k: z.literal('call') }),
  z.object({ k: z.literal('ws'), ref: Ref, headers: Headers_ }),
  z.object({ k: z.literal('preview'), ref: Ref }),
  z.object({ k: z.literal('health'), ref: Ref }),
  z.object({ k: z.literal('moving') }),
  z.object({ k: z.literal('http'), workspace: Uuid, method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']), path: z.string().max(4_096).regex(/^\/[\x21-\x7e]*$/), headers: Headers_ }),
  z.object({ k: z.literal('report') }),
  z.object({ k: z.literal('renew') }),
])
export type StreamOpen = z.infer<typeof StreamOpen>

export const HttpAnswer = z.object({ status: z.number().int().min(200).max(599), headers: Headers_ })
export type HttpAnswer = z.infer<typeof HttpAnswer>

// ---- apps that run in a workspace ----

/** As they came, in their order: an app may send `set-cookie` more than once. */
const HeaderList = z.array(z.tuple([z.string().max(200), z.string().max(65_536)])).max(500)
/** `path`: the visitor's own, with its query. The runner checks the token among the headers, which says for which app this is. */
export const PreviewAsk = z.object({ method: z.string().max(20).regex(/^[A-Z]+$/), path: z.string().max(65_536).regex(/^\/[\x21-\x7e]*$/), headers: HeaderList, isSocket: z.boolean() })
export type PreviewAsk = z.infer<typeof PreviewAsk>
export const PreviewAnswer = z.object({ status: z.number().int().min(200).max(599), headers: HeaderList })
export type PreviewAnswer = z.infer<typeof PreviewAnswer>
/** Of one connection, and what the client and the server of the next one write themselves. */
const OF_ONE_CONNECTION = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect', 'host', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'sec-websocket-accept'])
export const headersToPassOn = (headers: Headers): Array<[string, string]> => [...headers].filter(([name]) => !OF_ONE_CONNECTION.has(name))

/** `status`: what the runner's health answered; null: nobody answered. */
export const HealthAnswer = z.object({ status: z.number().int().min(100).max(599).nullable(), body: z.string().max(16_384) })
export type HealthAnswer = z.infer<typeof HealthAnswer>

// ---- work ----

/** What a runner is made of (`RunnerSpec`), without how it is confined: that is the machine's to say, and never less than our profile. */
export const MachineSpec = z.object({
  orgId: Id,
  workspaceId: Id,
  runnerInstanceId: Id,
  image: z.string().max(512).regex(/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/),
  resourceClass: z.enum(RESOURCE_CLASS_NAMES),
  sizeGiB: z.number().int().min(1).max(65_536),
  env: z.record(z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(65_536)),
  bootstrapToken: z.string().min(1).max(500),
})
export type MachineSpec = z.infer<typeof MachineSpec>

const SnapshotReasonShape = z.enum(['scheduled', 'stop', 'manual'])
export const MachineSnapshot = z.object({ id: Ref, volumeRef: Ref, takenAt: z.iso.datetime(), region: z.string().max(40), reason: SnapshotReasonShape })

/** One for each method of `RunnerProvider` and `VolumeSnapshots`. All of them may come twice and do their work once. */
export const MachineCall = z.discriminatedUnion('do', [
  z.object({ do: z.literal('ensureVolume'), spec: MachineSpec }),
  z.object({ do: z.literal('create'), spec: MachineSpec }),
  z.object({ do: z.literal('start'), ref: Ref }),
  z.object({ do: z.literal('wake'), ref: Ref, spec: MachineSpec }),
  z.object({ do: z.literal('stop'), ref: Ref, graceSeconds: z.number().min(0).max(3_600) }),
  z.object({ do: z.literal('delete'), ref: Ref }),
  z.object({ do: z.literal('deleteVolume'), ref: Ref }),
  z.object({ do: z.literal('status'), ref: Ref }),
  z.object({ do: z.literal('onRunning'), ref: Ref }),
  z.object({ do: z.literal('listManaged') }),
  z.object({ do: z.literal('listResources') }),
  z.object({ do: z.literal('deleteResources'), workspaceId: Id }),
  z.object({ do: z.literal('snapshot'), volumeRef: Ref, reason: SnapshotReasonShape, orgId: Id, workspaceId: Id }),
  z.object({ do: z.literal('restore'), snapshot: MachineSnapshot, workspaceId: Id, sizeGiB: z.number().int().min(1).max(65_536).nullable() }),
  z.object({ do: z.literal('listSnapshots'), volumeRef: Ref }),
  z.object({ do: z.literal('deleteSnapshot'), id: Ref }),
])
export type MachineCall = z.infer<typeof MachineCall>
export type MachineWork = MachineCall['do']

const Nothing = z.null()
/** What each piece of work answers. */
export const CALL_RESULTS = {
  ensureVolume: z.object({ volumeRef: Ref }),
  create: z.object({ ref: Ref }),
  start: Nothing,
  wake: z.object({ ref: Ref }),
  stop: Nothing,
  delete: Nothing,
  deleteVolume: Nothing,
  status: z.object({
    phase: z.enum(['absent', 'created', 'starting', 'running', 'stopping', 'stopped', 'failed']),
    startedAt: z.iso.datetime().nullable(),
    exitCode: z.number().int().nullable(),
    message: Short.nullable(),
    /** Whether its port can be reached on the machine. */
    isReachable: z.boolean(),
  }),
  onRunning: Nothing,
  listManaged: z.array(z.object({ ref: Ref, workspaceId: Id, runnerInstanceId: Id })).max(10_000),
  listResources: z.array(Id).max(10_000),
  deleteResources: Nothing,
  snapshot: MachineSnapshot,
  restore: z.object({ volumeRef: Ref }),
  listSnapshots: z.array(MachineSnapshot).max(10_000),
  deleteSnapshot: Nothing,
} as const satisfies Record<MachineWork, z.ZodType>
export type CallResult<K extends MachineWork> = z.infer<(typeof CALL_RESULTS)[K]>

/** `not_found`, `exists` and `invalid` are those of a snapshot (`SnapshotError`). `image_missing`: the machine does not have that image. */
export const CALL_FAILURES = ['failed', 'not_found', 'exists', 'invalid', 'refused', 'image_missing', 'no_space'] as const
export type CallFailure = (typeof CALL_FAILURES)[number]
export const CallAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: z.unknown() }),
  z.object({ ok: z.literal(false), code: z.enum(CALL_FAILURES), message: Short }),
])
export type CallAnswer = z.infer<typeof CallAnswer>

// ---- how the machine is ----

export const MachineReport = z.strictObject({
  self: MachineSelf,
  load: MachineLoad,
  /** The image that new runners start from here; null: none is ready yet. */
  image: z.string().max(512).regex(/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/).nullable(),
  update: MachineUpdate,
  now: Time,
})
export type MachineReport = z.infer<typeof MachineReport>
export const ReportAnswer = z.object({
  now: Time,
  name: z.string().max(400),
  isPaused: z.boolean(),
  /** The certificate that this connection began with ends soon: ask for another one. */
  renew: z.boolean(),
})
export type ReportAnswer = z.infer<typeof ReportAnswer>

export const RenewAsk = z.strictObject({ publicKey: PublicKey })
export const RenewAnswer = z.object({ certificate: z.object(MachineCertificate.shape) })
export type RenewAnswer = z.infer<typeof RenewAnswer>

export { MACHINE_KEY }

/** The JSON of a message in one of these shapes, or null. */
export function readAs<T extends z.ZodType>(shape: T, message: string | Uint8Array): z.infer<T> | null {
  if (typeof message !== 'string') return null
  let value: unknown
  try {
    value = JSON.parse(message)
  } catch {
    return null
  }
  const read = shape.safeParse(value)
  return read.success ? read.data : null
}
