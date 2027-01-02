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
 * POST   /api/v1/orgs/:orgId/machines/:machineId/empty             machines.empty          stops what runs on it; nothing starts there until the pause ends
 * POST   /api/v1/orgs/:orgId/machine-pools                         machines.pools.create   MCH-10 (#2335): machines with a rule for who runs there
 * PUT    /api/v1/orgs/:orgId/machine-pools/:poolId                 machines.pools.update   its name, its rule, and what happens when it is full
 * DELETE /api/v1/orgs/:orgId/machine-pools/:poolId                 machines.pools.remove   its machines stay, without a pool
 * GET    /api/v1/orgs/:orgId/workspace-places                      workspaces.places       where a new workspace of the caller can run
 *
 * Owners and admins only, except the last one, which names no machine.
 *
 * A change after which workspaces could not start any more where they lie is refused once (409 `affects_workspaces`, with their names) and done when the
 * same call says `accepted: true`.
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
import { MACHINE_SYSTEMS, RESOURCE_CLASS_NAMES, WORKSPACE_REPOSITORIES_MAX } from './workspaces.ts'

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
  tools: 20,
  /** Kinds of them that a place names. */
  cardKinds: 20,
  pools: 100,
  poolRepositories: 500,
  poolPeople: 500,
  /** Workspaces that a refusal names; it says how many there are in all. */
  affectedNamed: 100,
  /** So long an administrator may let people push before a machine is emptied. */
  emptyMinutes: 24 * 60,
} as const

export const MACHINE_CONSENTS = ['screen', 'control'] as const
export type MachineConsent = (typeof MACHINE_CONSENTS)[number]

/** `NXM-` and 80 bits in four groups that a person can read out. */
export const MACHINE_KEY = /^NXM(?:-[0-9A-HJKMNP-TV-Z]{4}){4}$/

/** What keeps the workspaces of a machine apart: a container with our profile, a small virtual machine for each, or nothing. */
export const MACHINE_ISOLATIONS = ['container', 'microvm', 'none'] as const
export type MachineIsolation = (typeof MACHINE_ISOLATIONS)[number]

const line = (max: number) => z.string().trim().max(max).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
export const MachineName = line(MACHINE_LIMITS.nameChars).pipe(z.string().min(1))
export const MachineLabel = z.string().max(MACHINE_LIMITS.labelChars).regex(/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/, 'must be letters, digits, dots, dashes and underscores')

/** `memoryMiB`: 0 where nothing says how much it has. */
export const GraphicsCardKind = z.strictObject({ name: line(100), memoryMiB: z.number().int().min(0).max(16_777_216) })
export type GraphicsCardKind = z.infer<typeof GraphicsCardKind>
/** `problem`: why no workspace gets it, for an administrator; null: the program tried it out in a container. Absent: the program does not say, so none gets it. */
export const MachineGraphicsCard = GraphicsCardKind.extend({ problem: line(300).nullable().optional() })
export type MachineGraphicsCard = z.infer<typeof MachineGraphicsCard>
/** The cards that workspaces get, one each. */
export const readyCards = (cards: readonly MachineGraphicsCard[]): MachineGraphicsCard[] => cards.filter((c) => c.problem === null)
/** What a machine has. Never an address or the name of a network. */
export const MachineFacts = z.strictObject({
  architecture: z.enum(['x64', 'arm64']),
  processors: z.number().int().min(1).max(65_536),
  memoryMiB: z.number().int().min(1).max(1_073_741_824),
  /** The disk on which the workspaces lie. */
  diskGiB: z.number().int().min(0).max(1_073_741_824),
  graphicsCards: z.array(MachineGraphicsCard).max(MACHINE_LIMITS.graphicsCards),
  /** MCH-11, a machine with Windows or macOS: what it has to build with, such as "Xcode 26.1". */
  tools: z.array(line(60).pipe(z.string().min(1))).max(MACHINE_LIMITS.tools).optional(),
  /** MCH-11, macOS: what its user has not allowed the program yet, without which there is no screen: to see it, and to click and type there. */
  missingConsents: z.array(z.enum(MACHINE_CONSENTS)).max(2).optional(),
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
  /** An administrator stopped everything on it. Nothing starts there until the pause ends. */
  emptiedAt: Timestamp.nullable(),
  /** When an administrator lets everything on it stop. Whoever works there was told, and it takes no new workspace meanwhile; null: nobody planned it. */
  emptiesAt: Timestamp.nullable(),
  poolId: Id.nullable(),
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

/** What happens to a new workspace for which no machine of the pool has room. */
export const POOL_WHEN_FULL = ['wait', 'cloud'] as const
export type PoolWhenFull = (typeof POOL_WHEN_FULL)[number]

/**
 * MCH-10: which workspaces go to the machines of a pool. `listed`: those with one of its repositories, and those of its people; a list that became empty is for
 * nobody. `all`: every one. `asked`: those for which somebody chooses it.
 */
export const POOL_USED_BY = ['asked', 'listed', 'all'] as const
export type PoolUsedBy = (typeof POOL_USED_BY)[number]

/** Machines with a rule. `onlyHere`: the workspaces of the rule run nowhere else. */
export const MachinePool = z.strictObject({
  id: Id,
  name: z.string().max(MACHINE_LIMITS.nameChars),
  usedBy: z.enum(POOL_USED_BY),
  onlyHere: z.boolean(),
  whenFull: z.enum(POOL_WHEN_FULL),
  repositories: z.array(z.strictObject({ id: Id, fullName: z.string().max(512) })).max(MACHINE_LIMITS.poolRepositories),
  people: z.array(Person).max(MACHINE_LIMITS.poolPeople),
  machines: z.number().int().min(0),
  /** Workspaces that wait for a machine of it. */
  waiting: z.number().int().min(0),
  /** Counts the changes: `machines.pools.update` wants the one that was read. */
  version: z.number().int().min(1),
})
export type MachinePool = z.infer<typeof MachinePool>

export const MachineList = z.strictObject({
  items: z.array(Machine),
  pools: z.array(MachinePool).max(MACHINE_LIMITS.pools),
  keys: z.array(MachineKeyInfo),
  /** The keys that machines used in the last hour, so that the page on which one was made says when its machine is there. */
  pairings: z.array(z.strictObject({ keyId: Id, machineId: Id })).max(100),
  /** The newest version of the program; null: this installation serves none. */
  newestVersion: z.string().max(20).nullable(),
})
export type MachineList = z.infer<typeof MachineList>

export const MachineWorkspace = z.strictObject({ id: Id, name: z.string().max(80), state: z.string().max(32), owner: Person })
export const MachineAnswer = z.strictObject({ machine: Machine })
/** `stopped`: how many workspaces were told to stop; 0 where that is still to come (`machine.emptiesAt`). */
export const MachineEmptied = z.strictObject({ machine: Machine, stopped: z.number().int().min(0) })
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

/** The caller was told which workspaces the change concerns, and wants it. */
const Accepted = z.boolean().default(false)

export const UpdateMachineBody = z
  .strictObject({
    name: MachineName.optional(),
    /** `false` also ends that a machine was emptied, and calls off that it will be. */
    paused: z.boolean().optional(),
    trustedOnly: z.boolean().optional(),
    /** The pool that it belongs to; null: none. */
    poolId: Id.nullable().optional(),
    accepted: Accepted,
  })
  .refine(({ accepted: _, ...b }) => Object.values(b).some((v) => v !== undefined), { message: 'give name, paused, trustedOnly or poolId' })
export const EmptyMachineBody = z.strictObject({
  /** Everything stops in so many minutes, and whoever works there is told now so that they can push. 0: at once. */
  inMinutes: z.number().int().min(0).max(MACHINE_LIMITS.emptyMinutes).default(0),
})
export const RemoveMachineBody = z.strictObject({
  /** The machine's name, typed again (400 `confirm_mismatch` otherwise). */
  confirmName: z.string().min(1).max(400),
})

const ids = (max: number, what: string) =>
  z
    .array(Id)
    .max(max)
    .refine((all) => new Set(all.map((id) => id.toLowerCase())).size === all.length, { message: `must not repeat a ${what}` })
const PoolFields = z.strictObject({
  name: MachineName,
  usedBy: z.enum(POOL_USED_BY),
  /** With `listed`, and only then. */
  repositoryIds: ids(MACHINE_LIMITS.poolRepositories, 'repository').default([]),
  userIds: ids(MACHINE_LIMITS.poolPeople, 'person').default([]),
  onlyHere: z.boolean().default(false),
  whenFull: z.enum(POOL_WHEN_FULL).default('wait'),
  accepted: Accepted,
})
type PoolInput = z.output<typeof PoolFields>
const isAsRule = (b: PoolInput) => (b.usedBy === 'listed') === (b.repositoryIds.length + b.userIds.length > 0)
const AS_RULE = { path: ['usedBy'], message: 'must be listed when repositories or people are given, and only then' }
const isBinding = (b: PoolInput) => !b.onlyHere || b.usedBy !== 'asked'
const BINDING = { path: ['onlyHere'], message: 'must be false for a pool that somebody asks for: it binds nobody' }
const isAllowed = (b: PoolInput) => !b.onlyHere || b.whenFull === 'wait'
const ALLOWED = { path: ['whenFull'], message: 'must be wait when the workspaces run only here' }
export const CreateMachinePoolBody = PoolFields.refine(isAsRule, AS_RULE).refine(isBinding, BINDING).refine(isAllowed, ALLOWED)
/** The whole pool as it should be. `version`: the one that was read (409 `changed_meanwhile` when somebody changed it since). */
export const UpdateMachinePoolBody = PoolFields.extend({ version: z.number().int().min(1) }).refine(isAsRule, AS_RULE).refine(isBinding, BINDING).refine(isAllowed, ALLOWED)
export type MachinePoolInput = PoolInput
export const RemoveMachinePoolBody = z.strictObject({ accepted: Accepted })
export const MachinePoolAnswer = z.strictObject({ pool: MachinePool })

/** The `details` of a 409 that names the workspaces which a change concerns. */
export const AffectedWorkspaces = z.object({
  reason: z.literal('affects_workspaces'),
  /** How many there are in all. */
  count: z.number().int().min(1),
  workspaces: z
    .array(
      z.object({
        id: Id,
        name: z.string().max(80),
        owner: Person,
        isRunning: z.boolean(),
        /**
         * `cannot_start`: it lies in a place that the rule forbids from now on; it runs on until it stops. `waits_on`: it waits for a machine of a pool that has none
         * any more. `ends`: it waits for a pool that is gone, and never starts.
         */
        what: z.enum(['cannot_start', 'waits_on', 'ends']),
      }),
    )
    .max(MACHINE_LIMITS.affectedNamed),
})
export type AffectedWorkspaces = z.infer<typeof AffectedWorkspaces>

/**
 * Why a place takes no new workspace now. `full`: the workspaces that run there leave it no memory. `disk`: that would do, but less of the disk is free than the size
 * may take. `too_small`: no machine there is large enough, also when it is empty. `no_card`: the size needs a graphics card, and no machine
 * there has one that is ready. `other_system`: the workspace is for another system than every machine there has (MCH-11).
 */
export const PLACE_PROBLEMS = ['none', 'other_system', 'away', 'paused', 'full', 'disk', 'too_small', 'no_card', 'not_trusted', 'clock', 'outdated', 'not_ready'] as const
export type PlaceProblem = (typeof PLACE_PROBLEMS)[number]
/** What a pool that lets workspaces wait waits for. A workspace that no machine of it can ever take is refused at once. */
export const isWaitedFor = (problem: PlaceProblem): boolean => problem !== 'too_small' && problem !== 'no_card' && problem !== 'not_trusted' && problem !== 'other_system'
export const WORKSPACE_PLACES = ['cloud', 'own_machines', 'pool'] as const
export type WorkspacePlaceKind = (typeof WORKSPACE_PLACES)[number]
/** Whose rule says where the workspace has to run. */
export const PLACE_RULES = ['repository', 'person', 'everyone'] as const
export type PlaceRule = (typeof PLACE_RULES)[number]
export const WorkspacePlaces = z.strictObject({
  items: z
    .array(
      z.strictObject({
        /** `own_machines`: the machines of the organisation that are in no pool. */
        kind: z.enum(WORKSPACE_PLACES),
        problem: z.enum(PLACE_PROBLEMS).nullable(),
        /** Of a pool only. */
        pool: z.strictObject({ id: Id, name: z.string().max(MACHINE_LIMITS.nameChars), whenFull: z.enum(POOL_WHEN_FULL) }).optional(),
        /** Where it runs when nobody chooses. One of them at most. */
        isUsual: z.boolean(),
        /** The kinds of graphics cards that a workspace of the size `gpu` may get there, the one with the most memory first. None: no such size there. */
        cards: z.array(GraphicsCardKind).max(MACHINE_LIMITS.cardKinds),
      }),
    )
    .max(MACHINE_LIMITS.pools + 2),
  /** A pool has these workspaces for itself: the other places are not offered. */
  rule: z.enum(PLACE_RULES).nullable(),
  /** The rules of two pools want the workspace each for itself, so there is no place for it: which pools. */
  conflict: z.array(z.string().max(MACHINE_LIMITS.nameChars)).max(MACHINE_LIMITS.pools).nullable(),
  /** MCH-11: the systems that somebody can choose here: Linux, and those of the organisation's machines. Absent: Linux alone. */
  systems: z.array(z.enum(MACHINE_SYSTEMS)).max(MACHINE_SYSTEMS.length).optional(),
})
export type WorkspacePlaces = z.infer<typeof WorkspacePlaces>
/** Of the workspace that somebody is about to make, or with `workspaceId` of one that is there: then only the place where it runs. */
export const WorkspacePlacesQuery = z.strictObject({
  workspaceId: Id.optional(),
  /** Ids with commas between them. */
  repositoryIds: z
    .string()
    .max(WORKSPACE_REPOSITORIES_MAX * 37)
    .transform((v) => (v === '' ? [] : v.split(',')))
    .pipe(z.array(Id).max(WORKSPACE_REPOSITORIES_MAX))
    .optional(),
  size: z.enum(RESOURCE_CLASS_NAMES).default('small'),
  /** MCH-11: only the places for a workspace with this system. Our cloud has Linux alone. */
  system: z.enum(MACHINE_SYSTEMS).default('linux'),
})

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
const PoolParams = z.strictObject({ orgId: Id, poolId: Id })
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
  'machines.empty': defineRoute({
    id: 'machines.empty',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/machines/:machineId/empty',
    params: MachineParams,
    body: EmptyMachineBody.optional(),
    response: MachineEmptied,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
  }),
  'machines.pools.create': defineRoute({
    id: 'machines.pools.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/machine-pools',
    params: OrgParams,
    body: CreateMachinePoolBody,
    response: MachinePoolAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
    idempotency: 'supported',
  }),
  'machines.pools.update': defineRoute({
    id: 'machines.pools.update',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/machine-pools/:poolId',
    params: PoolParams,
    body: UpdateMachinePoolBody,
    response: MachinePoolAnswer,
    auth: 'session_or_token',
    scopes: WRITE,
    scope: 'org',
    idempotency: 'supported',
  }),
  'machines.pools.remove': defineRoute({
    id: 'machines.pools.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/machine-pools/:poolId',
    params: PoolParams,
    body: RemoveMachinePoolBody,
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
    query: WorkspacePlacesQuery,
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
