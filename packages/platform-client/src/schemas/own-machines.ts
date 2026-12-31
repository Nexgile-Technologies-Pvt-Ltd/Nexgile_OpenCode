/**
 * MCH-9 (#2334): machines that an organisation connects itself, on which its workspaces can run (docs/cloud/own-machines.md). Everything
 * here is off without the switch `cloud.own_machines`.
 *
 * GET    /api/v1/orgs/:orgId/machines                              machines.list           the machines, and the keys that nobody used yet
 * POST   /api/v1/orgs/:orgId/machines/keys                         machines.keys.create    a key that pairs one machine; told once
 * DELETE /api/v1/orgs/:orgId/machines/keys/:keyId                  machines.keys.withdraw
 * GET    /api/v1/orgs/:orgId/machines/:machineId                   machines.get            one machine, its workspaces and its trusted people
 * PATCH  /api/v1/orgs/:orgId/machines/:machineId                   machines.update         its name, a pause, whether it is for trusted people only
 * DELETE /api/v1/orgs/:orgId/machines/:machineId                   machines.remove         its program is refused from then on
 * PUT    /api/v1/orgs/:orgId/machines/:machineId/people/:userId    machines.people.add     somebody who may have workspaces on it
 * DELETE /api/v1/orgs/:orgId/machines/:machineId/people/:userId    machines.people.remove
 * GET    /api/v1/orgs/:orgId/workspace-places                      workspaces.places       where a new workspace of the caller can run
 *
 * Owners and admins only, except the last one, which names no machine.
 *
 * The program on the machine (`nexgile-machine`, apps/own-machine) calls:
 *
 * POST /api/v1/machines/pair                 machines.pair      a key for a certificate; nobody is signed in
 * GET  /api/v1/machines/release              machines.release   the newest version, signed
 * GET  /api/v1/machines/programs/:name       machines.program   a file of that version: the program itself, or the image of the runners
 * GET  /api/v1/machines/line                 machines.line      a WebSocket: the one connection that it holds open, and through which everything goes
 *
 * What the two say to each other over that connection is apps/platform-api/src/modules/own-machines/wire.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'

/** The version of the program in this repository. */
export const MACHINE_VERSION = '1.0.0'

export const MACHINE_LIMITS = {
  /** Machines of an organisation that are not removed. */
  machines: 500,
  /** Keys that nobody used yet. */
  openKeys: 50,
  /** A key works for this long. */
  keyMinutes: 60,
  nameChars: 100,
  labels: 20,
  labelChars: 40,
  /** People who are trusted with one machine. */
  people: 500,
  graphicsCards: 16,
} as const

/** `NXM-` and 80 bits in four groups that a person can read out. */
export const MACHINE_KEY = /^NXM(?:-[0-9A-HJKMNP-TV-Z]{4}){4}$/

export const MACHINE_SYSTEMS = ['linux', 'windows', 'macos'] as const
export type MachineSystem = (typeof MACHINE_SYSTEMS)[number]
/** What keeps the workspaces of a machine apart: a container with our profile, a small virtual machine for each, or nothing. */
export const MACHINE_ISOLATIONS = ['container', 'microvm', 'none'] as const
export type MachineIsolation = (typeof MACHINE_ISOLATIONS)[number]

const line = (max: number) => z.string().trim().max(max).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
export const MachineName = line(MACHINE_LIMITS.nameChars).pipe(z.string().min(1))
export const MachineLabel = z.string().max(MACHINE_LIMITS.labelChars).regex(/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/, 'must be letters, digits, dots, dashes and underscores')

export const MachineGraphicsCard = z.strictObject({ name: line(100), memoryMiB: z.number().int().min(0).max(16_777_216) })
/** What a machine has. Never an address or the name of a network. */
export const MachineFacts = z.strictObject({
  architecture: z.enum(['x64', 'arm64']),
  processors: z.number().int().min(1).max(65_536),
  memoryMiB: z.number().int().min(1).max(1_073_741_824),
  /** The disk on which the workspaces lie. */
  diskGiB: z.number().int().min(0).max(1_073_741_824),
  graphicsCards: z.array(MachineGraphicsCard).max(MACHINE_LIMITS.graphicsCards),
})
export type MachineFacts = z.infer<typeof MachineFacts>

const Percent = z.number().int().min(0).max(100)
/** How busy it is, in percent of what it has. */
export const MachineLoad = z.strictObject({ processors: Percent, memory: Percent, disk: Percent, diskFreeGiB: z.number().int().min(0).max(1_073_741_824) })
export type MachineLoad = z.infer<typeof MachineLoad>

export const MACHINE_UPDATE_STATES = ['current', 'waiting', 'updating', 'went_back', 'off'] as const
/**
 * Where the program is with its updates. `waiting`: a new version is there and begins at the time that the company set. `went_back`: the
 * new one did not start, and the one before it works again. `off`: it does not update itself.
 */
export const MachineUpdate = z.strictObject({
  state: z.enum(MACHINE_UPDATE_STATES),
  /** The version that waits, begins, or did not start. */
  version: z.string().max(20).nullable(),
  /** When it begins, or when it went back. */
  at: Timestamp.nullable(),
  /** One line for an administrator, in English: why it went back, or why there is no image for workspaces yet. */
  problem: line(300).nullable(),
})
export type MachineUpdate = z.infer<typeof MachineUpdate>

export const MACHINE_NOTICES = ['copy', 'clock', 'full'] as const
/** What an administrator should look at: a second program with the certificate of this one, a clock that is wrong, a disk that is full. */
export const MachineNotice = z.strictObject({ kind: z.enum(MACHINE_NOTICES), at: Timestamp })
export type MachineNotice = z.infer<typeof MachineNotice>

/** `works`: its program is connected. `away`: it is not. `outdated`: its program is older than what is served, and gets no work. */
export const MACHINE_STATES = ['works', 'away', 'paused', 'outdated'] as const
export type MachineState = (typeof MACHINE_STATES)[number]

const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })

export const Machine = z.strictObject({
  id: Id,
  name: z.string().max(MACHINE_LIMITS.nameChars),
  system: z.enum(MACHINE_SYSTEMS),
  systemVersion: z.string().max(100),
  state: z.enum(MACHINE_STATES),
  /** It has an image that starts. A new machine fetches it first, which takes minutes; `update.problem` says what is in the way. */
  isReady: z.boolean(),
  /** Since when it is away; null while it is connected. */
  awaySince: Timestamp.nullable(),
  lastSeenAt: Timestamp.nullable(),
  facts: MachineFacts.nullable(),
  labels: z.array(z.string().max(MACHINE_LIMITS.labelChars)).max(MACHINE_LIMITS.labels),
  load: MachineLoad.nullable(),
  isolation: z.enum(MACHINE_ISOLATIONS),
  trustedOnly: z.boolean(),
  version: z.string().max(20),
  update: MachineUpdate.nullable(),
  notice: MachineNotice.nullable(),
  /** Workspaces that have their disk on it. */
  workspaces: z.number().int().min(0),
  running: z.number().int().min(0),
  pairedBy: Person.nullable(),
  pairedAt: Timestamp,
  pausedAt: Timestamp.nullable(),
})
export type Machine = z.infer<typeof Machine>

export const MachineKeyInfo = z.strictObject({
  id: Id,
  /** The machine that it pairs again; null: a new one. */
  machineId: Id.nullable(),
  madeBy: Person.nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
})
export type MachineKeyInfo = z.infer<typeof MachineKeyInfo>

export const MachineList = z.strictObject({
  items: z.array(Machine),
  keys: z.array(MachineKeyInfo),
  /** The keys that machines used in the last hour, so that the page on which one was made says when its machine is there. */
  pairings: z.array(z.strictObject({ keyId: Id, machineId: Id })).max(100),
  /** The newest version of the program; null: this installation serves none. */
  newestVersion: z.string().max(20).nullable(),
})
export type MachineList = z.infer<typeof MachineList>

export const MachineWorkspace = z.strictObject({ id: Id, name: z.string().max(80), state: z.string().max(32), owner: Person })
export const MachineAnswer = z.strictObject({ machine: Machine })
export const MachineDetails = z.strictObject({
  machine: Machine,
  /** The first 200. */
  workspaces: z.array(MachineWorkspace).max(200),
  people: z.array(Person).max(MACHINE_LIMITS.people),
})
export type MachineDetails = z.infer<typeof MachineDetails>

export const CreateMachineKeyBody = z.strictObject({
  /** Pair this machine again: its certificate ended, or it got a new disk. Without it, a new one. */
  machineId: Id.optional(),
})
/** The only answer that holds the key. */
export const CreatedMachineKey = z.strictObject({ key: z.string().max(23).regex(MACHINE_KEY), info: MachineKeyInfo })
export type CreatedMachineKey = z.infer<typeof CreatedMachineKey>

export const UpdateMachineBody = z
  .strictObject({ name: MachineName.optional(), paused: z.boolean().optional(), trustedOnly: z.boolean().optional() })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'give name, paused or trustedOnly' })
export const RemoveMachineBody = z.strictObject({
  /** The machine's name, typed again (400 `confirm_mismatch` otherwise). */
  confirmName: z.string().min(1).max(400),
})

/** Why a place takes no new workspace now. */
export const PLACE_PROBLEMS = ['none', 'away', 'paused', 'full', 'not_trusted', 'clock', 'outdated', 'not_ready'] as const
export type PlaceProblem = (typeof PLACE_PROBLEMS)[number]
export const WORKSPACE_PLACES = ['cloud', 'own_machines'] as const
export type WorkspacePlaceKind = (typeof WORKSPACE_PLACES)[number]
export const WorkspacePlaces = z.strictObject({
  items: z.array(z.strictObject({ kind: z.enum(WORKSPACE_PLACES), problem: z.enum(PLACE_PROBLEMS).nullable() })).max(20),
})
export type WorkspacePlaces = z.infer<typeof WorkspacePlaces>

// ---- the program ----

export const MACHINE_PROTOCOL = 1
const Version = z.string().max(20).regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)
/** An Ed25519 key, base64url. */
const PublicKey = z.string().max(43).regex(/^[A-Za-z0-9_-]{43}$/)

/** What a program says of the machine and of itself. */
export const MachineSelf = z.strictObject({
  system: z.enum(MACHINE_SYSTEMS),
  systemVersion: line(100),
  facts: MachineFacts,
  labels: z.array(MachineLabel).max(MACHINE_LIMITS.labels),
  isolation: z.enum(MACHINE_ISOLATIONS),
  version: Version,
  protocol: z.number().int().min(1).max(1000),
})
export type MachineSelf = z.infer<typeof MachineSelf>

export const PairMachineBody = z.strictObject({
  key: z.string().max(23).regex(MACHINE_KEY),
  /** Where the program found the platform. Each connection is signed for that address, so it has to be the platform's own. */
  platform: z.url().max(500),
  publicKey: PublicKey,
  /** Of a new machine. One that is paired again keeps its own. */
  name: MachineName,
  machine: MachineSelf,
})
export type PairMachineBody = z.input<typeof PairMachineBody>

/** The right of a machine to connect. The program signs with the private key, which never leaves the machine. */
export const MachineCertificate = z.strictObject({ id: Id, expiresAt: Timestamp })
export type MachineCertificate = z.infer<typeof MachineCertificate>
export const PairMachineResult = z.strictObject({ machineId: Id, name: z.string().max(MACHINE_LIMITS.nameChars), organisation: z.string().max(200), certificate: MachineCertificate })
export type PairMachineResult = z.infer<typeof PairMachineResult>

/** `release`: the text that was signed (apps/platform-api/src/modules/own-machines/wire/release.ts); `signature`: Ed25519, base64url. */
export const MachineReleaseAnswer = z.strictObject({ release: z.string().max(65_536), signature: z.string().max(86) })
/**
 * `nexgile-machine-linux-x64`, `nexgile-runner-linux-x64.tar.gz`: a name that stands in the release. Of a kind of processor also the name that the machine
 * itself says (`uname -m`: x86_64, aarch64), so that one command fetches the right program everywhere.
 */
export const MachineProgramParams = z.strictObject({ name: z.string().max(60).regex(/^nexgile-(?:machine|runner)(?:-[a-z0-9._-]+)?$/) })

/** `from`: so many bytes are there already, of a file that did not come whole. */
export const MachineProgramQuery = z.strictObject({ from: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() })

const OrgParams = z.strictObject({ orgId: Id })
const MachineParams = z.strictObject({ orgId: Id, machineId: Id })
const PersonParams = z.strictObject({ orgId: Id, machineId: Id, userId: Id })
const READ = ['machines:read', 'machines:write']
const WRITE = ['machines:write']

export const OWN_MACHINE_ROUTES = {
  'machines.list': defineRoute({
    id: 'machines.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/machines',
    params: OrgParams,
    response: MachineList,
    auth: 'session_or_token',
    scopes: READ,
    scope: 'org',
  }),
  'machines.keys.create': defineRoute({
    id: 'machines.keys.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/machines/keys',
    params: OrgParams,
    body: CreateMachineKeyBody,
    response: CreatedMachineKey,
    status: 201,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
    idempotency: { refuse: 'the answer holds the key, which is never stored' },
  }),
  'machines.keys.withdraw': defineRoute({
    id: 'machines.keys.withdraw',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/machines/keys/:keyId',
    params: z.strictObject({ orgId: Id, keyId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
  }),
  'machines.get': defineRoute({
    id: 'machines.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/machines/:machineId',
    params: MachineParams,
    response: MachineDetails,
    auth: 'session_or_token',
    scopes: READ,
    scope: 'org',
  }),
  'machines.update': defineRoute({
    id: 'machines.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/machines/:machineId',
    params: MachineParams,
    body: UpdateMachineBody,
    response: MachineAnswer,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
  }),
  'machines.remove': defineRoute({
    id: 'machines.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/machines/:machineId',
    params: MachineParams,
    body: RemoveMachineBody,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
  }),
  'machines.people.add': defineRoute({
    id: 'machines.people.add',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/machines/:machineId/people/:userId',
    params: PersonParams,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
  }),
  'machines.people.remove': defineRoute({
    id: 'machines.people.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/machines/:machineId/people/:userId',
    params: PersonParams,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
  }),
  'workspaces.places': defineRoute({
    id: 'workspaces.places',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspace-places',
    params: OrgParams,
    response: WorkspacePlaces,
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
  }),
  'machines.pair': defineRoute({
    id: 'machines.pair',
    method: 'POST',
    path: '/api/v1/machines/pair',
    body: PairMachineBody,
    response: PairMachineResult,
    maxBodyBytes: 32 * 1024,
    auth: 'public',
    scope: 'none',
  }),
  'machines.release': defineRoute({
    id: 'machines.release',
    method: 'GET',
    path: '/api/v1/machines/release',
    response: MachineReleaseAnswer,
    auth: 'public',
    scope: 'none',
  }),
  'machines.program': defineRoute({
    id: 'machines.program',
    method: 'GET',
    path: '/api/v1/machines/programs/:name',
    params: MachineProgramParams,
    query: MachineProgramQuery,
    response: { kind: 'stream', contentTypes: ['application/octet-stream'] },
    auth: 'public',
    scope: 'none',
  }),
  /** Answered by apps/platform-api/src/modules/own-machines/doors.ts, not by the route binder. The program signs in inside it. */
  'machines.line': defineRoute({
    id: 'machines.line',
    method: 'GET',
    path: '/api/v1/machines/line',
    response: { kind: 'websocket' },
    auth: 'public',
    scope: 'none',
  }),
} as const
