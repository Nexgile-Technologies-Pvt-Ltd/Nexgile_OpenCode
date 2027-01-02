/**
 * IMP-9 (#1032): what a project has on SAP or Salesforce, and what an upgrade of the vendor does to it
 * (docs/specs/platform-upgrades.md).
 *
 * - **The inventory** has each component of the project's repositories once: standard, configured or custom, with the way it was
 *   made. A job makes it from the files of the default branches; it holds names, never a line of code.
 * - **The risk** goes by the way something was made. The project can change each with a reason.
 * - **An upgrade** compares the inventory with the vendor's notes, which are files of the knowledge. A component is `touched` when
 *   something it uses goes away, `maybe` when something it uses is spoken of, and else not named: that is no "safe". A person can
 *   say otherwise with a reason; the agent can only make it more, never less.
 * - Each upgrade keeps its inventory, so that the next one says what is new, changed and gone.
 *
 * Everyone who reads the project reads this; whoever edits its documents (an Editor and up) changes it. While the kill switch
 * `specs.platform_upgrades` is off, everything can be read and nothing changes.
 *
 * `@nexgile/shared/platform-inventory` sorts and compares; this package cannot import it, so a test of platform-api holds the
 * lists here against its.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, NAME_CURSOR_CHARS, noBidiControls, OpenedAt, Timestamp } from './common.ts'
import { PROJECT_REPOSITORIES_MAX } from './specs.ts'

export const PLATFORM_LIMITS = {
  /** Files of one repository whose text is read; what is beyond is named with the repository. */
  files: 10_000,
  /** Components of one inventory. */
  objects: 20_000,
  /** Upgrades of one project (422 `limit_reached`, `platform_upgrades`). */
  upgrades: 50,
  /** Files with the vendor's notes of one upgrade. */
  notes: 20,
  nameChars: 80,
  reasonChars: 500,
  /** Cases, rules and features that a test plan lists; the totals count all. */
  planned: 500,
  /** Files of a component that are named. */
  filesNamed: 40,
  /** How often one person has the repositories read in an hour. */
  readsPerHour: 20,
} as const

export const PLATFORMS = ['salesforce', 'sap'] as const
export type Platform = (typeof PLATFORMS)[number]
export const PLATFORM_CLASSES = ['standard', 'configured', 'custom'] as const
export type PlatformClass = (typeof PLATFORM_CLASSES)[number]
export const PLATFORM_RISKS = ['high', 'medium', 'low'] as const
export type PlatformRisk = (typeof PLATFORM_RISKS)[number]
export const SALESFORCE_WAY_NAMES = ['standard', 'package', 'settings', 'flow', 'old_automation', 'apex', 'trigger', 'page'] as const
export const SAP_WAY_NAMES = ['standard', 'settings', 'extension', 'exit', 'program', 'enhancement', 'modification', 'copy'] as const
export const PLATFORM_WAYS = [...new Set([...SALESFORCE_WAY_NAMES, ...SAP_WAY_NAMES])] as [PlatformWay, ...PlatformWay[]]
export type PlatformWay = (typeof SALESFORCE_WAY_NAMES)[number] | (typeof SAP_WAY_NAMES)[number]

/** What a version of Salesforce's API is worth: it does not answer any more, Salesforce has said until when it does, it does, or it is newer than the table. */
export const API_VERSION_STATES = ['retired', 'ending', 'supported', 'unknown'] as const
export type ApiVersionStateName = (typeof API_VERSION_STATES)[number]

/** `nothing_to_do` is only ever said by a person, with a reason. */
export const UPGRADE_VERDICTS = ['touched', 'maybe', 'nothing_to_do'] as const
export type UpgradeVerdict = (typeof UPGRADE_VERDICTS)[number]
export const UPGRADE_LISTS = [...UPGRADE_VERDICTS, 'not_named'] as const
export type UpgradeList = (typeof UPGRADE_LISTS)[number]
export const SINCE_BEFORE = ['new', 'changed', 'gone'] as const
export type SinceBeforeName = (typeof SINCE_BEFORE)[number]

/** Why a repository is not, or not whole, in an inventory. */
export const PLATFORM_READ_NOTES = ['not_read', 'part', 'too_many_files'] as const
export type PlatformReadNote = (typeof PLATFORM_READ_NOTES)[number]
export const PLATFORM_STATES = ['none', 'waiting', 'running', 'ready', 'failed'] as const
export type PlatformState = (typeof PLATFORM_STATES)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) => z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Count = z.number().int().min(0)
const Path = z.string().max(4_000)
const Name = z.string().max(400)
/** The number of a passage as `specs.knowledge.text` takes it; null once the file has another version than the one that was compared. */
const PassageNumber = z.string().regex(/^\d{1,18}$/).nullable()
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable()

export const PlatformRepository = z.strictObject({
  repositoryId: Id,
  fullName: z.string().max(512),
  /** The commit that was read; null when nothing was. */
  commitSha: z.string().max(64).nullable(),
  /** Files that belong to a component, and the others. */
  files: Count,
  others: Count,
  note: z.enum(PLATFORM_READ_NOTES).nullable(),
})
export type PlatformRepository = z.infer<typeof PlatformRepository>

/** One way something is made on a platform, how many are, and how much an upgrade puts them at risk. */
export const PlatformWayCount = z.strictObject({
  way: z.enum(PLATFORM_WAYS),
  class: z.enum(PLATFORM_CLASSES),
  count: Count,
  risk: z.enum(PLATFORM_RISKS),
  /** What it is unless the project says otherwise. */
  usualRisk: z.enum(PLATFORM_RISKS),
  /** Why the project says otherwise; null while it does not. */
  changed: z.strictObject({ reason: z.string().max(PLATFORM_LIMITS.reasonChars), by: Person, at: Timestamp }).nullable(),
})
export type PlatformWayCount = z.infer<typeof PlatformWayCount>

const ApiVersionCount = z.strictObject({ version: z.number(), state: z.enum(API_VERSION_STATES), since: z.string().max(40).nullable(), count: Count })

/** The versions of Salesforce's API in the project, held against Salesforce's own table. */
export const PlatformApiVersions = z.strictObject({
  /** Where the table is from, what Salesforce says of classes and flows, and the day somebody last compared the two. */
  source: z.url(),
  codeSource: z.url(),
  checkedOn: z.iso.date(),
  newest: z.number(),
  /** Components that call an address with a version: that call stops with the version. */
  calls: z.array(ApiVersionCount).max(200),
  /** Components by the version they were saved with: they go on running when it is retired. */
  saved: z.array(ApiVersionCount).max(200),
})
export type PlatformApiVersions = z.infer<typeof PlatformApiVersions>

export const PlatformCounts = z.strictObject({ touched: Count, maybe: Count, nothingToDo: Count, notNamed: Count })
export type PlatformCounts = z.infer<typeof PlatformCounts>

export const PlatformUpgradeSummary = z.strictObject({
  id: Id,
  platform: z.enum(PLATFORMS),
  name: z.string().max(PLATFORM_LIMITS.nameChars),
  plannedOn: z.iso.date().nullable(),
  state: z.enum(PLATFORM_STATES),
  /** Null until it was compared once. */
  counts: PlatformCounts.nullable(),
  /** False once a later upgrade of the platform is there: it stays as it was. */
  open: z.boolean(),
  createdAt: Timestamp,
  createdBy: Person,
})
export type PlatformUpgradeSummary = z.infer<typeof PlatformUpgradeSummary>

const Inventory = z.strictObject({
  takenAt: Timestamp,
  objects: Count,
  /** More components than an inventory holds: the first are kept. */
  cut: z.boolean(),
  repositories: z.array(PlatformRepository).max(PROJECT_REPOSITORIES_MAX),
  platforms: z.array(z.strictObject({ platform: z.enum(PLATFORMS), objects: Count, ways: z.array(PlatformWayCount).max(PLATFORM_WAYS.length) })).max(PLATFORMS.length),
  /** Null without a component of Salesforce. */
  apiVersions: PlatformApiVersions.nullable(),
})

export const PlatformOverview = z.strictObject({
  /** False while `specs.platform_upgrades` is off. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  /** What the newest reading is doing. `failed` with an `inventory`: that is the one before. */
  state: z.enum(PLATFORM_STATES),
  inventory: Inventory.nullable(),
  upgrades: z.array(PlatformUpgradeSummary).max(PLATFORM_LIMITS.upgrades),
})
export type PlatformOverview = z.infer<typeof PlatformOverview>

/** Where the notes speak of something a component uses. */
export const NotedName = z.strictObject({
  /** As the notes write it. */
  name: Name,
  /** The passage says that it goes away. */
  goes: z.boolean(),
  fileId: Id,
  passage: PassageNumber,
})
export type NotedName = z.infer<typeof NotedName>

export const PlatformFinding = z.strictObject({
  /** Null: said once, and since then the component or the notes changed, and nothing was found by name. */
  verdict: z.enum(UPGRADE_VERDICTS).nullable(),
  /** What was found without anybody saying so. */
  found: z.enum(['touched', 'maybe']).nullable(),
  /** The names, those that go away first. Without those of files the reader cannot open; `hiddenNames` counts these. */
  names: z.array(NotedName).max(20),
  hiddenNames: Count,
  said: z
    .strictObject({
      verdict: z.enum(UPGRADE_VERDICTS),
      reason: z.string().max(PLATFORM_LIMITS.reasonChars),
      by: Person,
      /** The agent wrote it for that person. */
      agent: z.boolean(),
      /** The passage of the notes that the agent says it from; null for what a person says, and without the right to open the file. */
      from: z.strictObject({ fileId: Id, passage: PassageNumber }).nullable(),
      at: Timestamp,
      /** The component changed since, or the notes say something else of it: it needs another look. */
      outdated: z.boolean(),
    })
    .nullable(),
})
export type PlatformFinding = z.infer<typeof PlatformFinding>

export const PlatformObjectJson = z.strictObject({
  id: Id,
  platform: z.enum(PLATFORMS),
  /** As the platform calls it: `ApexClass`, `CLAS`. */
  type: z.string().max(80),
  name: Name,
  class: z.enum(PLATFORM_CLASSES),
  way: z.enum(PLATFORM_WAYS),
  risk: z.enum(PLATFORM_RISKS),
  /** The standard program it is a copy of, or that it is put into. */
  of: Name.nullable(),
  /** The line that says how it was made. */
  at: z.strictObject({ path: Path, line: z.number().int().min(1) }).nullable(),
  repositoryId: Id.nullable(),
  repository: z.string().max(512),
  files: z.array(z.strictObject({ path: Path, url: z.string().max(8_000).nullable() })).max(PLATFORM_LIMITS.filesNamed),
  fileCount: Count,
  apiVersion: z.strictObject({ version: z.number(), state: z.enum(API_VERSION_STATES), since: z.string().max(40).nullable() }).nullable(),
  calls: z.array(z.strictObject({ version: z.number(), state: z.enum(API_VERSION_STATES), since: z.string().max(40).nullable(), path: Path, line: z.number().int().min(1), url: z.string().max(8_000).nullable() })).max(20),
  /** Of an upgrade: against the one before. Null: the same, or there is nothing to compare with. */
  since: z.enum(SINCE_BEFORE).nullable(),
  /** Of an upgrade: null is "not named", which is no "safe". */
  finding: PlatformFinding.nullable(),
})
export type PlatformObjectJson = z.infer<typeof PlatformObjectJson>

export const PlatformObjects = z.strictObject({
  items: z.array(PlatformObjectJson).max(100),
  /** How many match. */
  total: Count,
  nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(),
})
export type PlatformObjects = z.infer<typeof PlatformObjects>

export const PlatformUpgradeNote = z.strictObject({
  fileId: Id,
  /** Null: the reader cannot open the file. */
  name: z.string().max(400).nullable(),
  /** `not_read`: it had no text for whoever asked for the comparison. `changed`: it has a newer version than was compared. */
  state: z.enum(['waiting', 'read', 'not_read', 'changed']),
  passages: Count,
})
export type PlatformUpgradeNote = z.infer<typeof PlatformUpgradeNote>

export const PlatformUpgrade = PlatformUpgradeSummary.extend({
  enabled: z.boolean(),
  /** False also while it is not `open`. */
  mayEdit: z.boolean(),
  notes: z.array(PlatformUpgradeNote).max(PLATFORM_LIMITS.notes),
  comparedAt: Timestamp.nullable(),
  repositories: z.array(PlatformRepository).max(PROJECT_REPOSITORIES_MAX),
  /** Against the inventory of the upgrade before; null for the first one. */
  before: z
    .strictObject({
      id: Id,
      name: z.string().max(PLATFORM_LIMITS.nameChars),
      takenAt: Timestamp,
      new: Count,
      changed: Count,
      gone: Count,
      /** Repositories that were not read whole now or then: nothing is said of what is new or gone in them. */
      unknown: z.array(z.string().max(512)).max(50),
    })
    .nullable(),
  /** Components whose verdict somebody gave before they changed. */
  outdated: Count,
})
export type PlatformUpgrade = z.infer<typeof PlatformUpgrade>

/** `name`: as its address has it. */
const Feature = z.strictObject({ documentId: Id, name: z.string().max(200), title: z.string().max(300) })
/** The nearest of what is touched: `touched` before `maybe`, then by risk. */
const Nearest = { verdict: z.enum(['touched', 'maybe']), risk: z.enum(PLATFORM_RISKS) }

/** What to test before the upgrade: cases of the features that touched components belong to, and what no case checks. */
export const PlatformTestPlan = z.strictObject({
  cases: z.array(z.strictObject({ id: Id, key: z.string().max(40), title: z.string().max(500), active: z.boolean(), feature: Feature, ...Nearest })).max(PLATFORM_LIMITS.planned),
  casesInAll: Count,
  /** Rules of these features' code that no case checks. */
  rulesWithoutCase: z.array(z.strictObject({ ref: z.string().max(40).nullable(), text: z.string().max(400), feature: Feature, ...Nearest })).max(PLATFORM_LIMITS.planned),
  rulesWithoutCaseInAll: Count,
  /** Features that link the code of a touched component, without a case at all. */
  featuresWithoutCase: z.array(z.strictObject({ ...Feature.shape, ...Nearest })).max(PLATFORM_LIMITS.planned),
  featuresWithoutCaseInAll: Count,
  /** Touched components that no feature document knows. */
  objectsWithoutFeature: z.array(z.strictObject({ id: Id, type: z.string().max(80), name: Name, ...Nearest })).max(PLATFORM_LIMITS.planned),
  objectsWithoutFeatureInAll: Count,
})
export type PlatformTestPlan = z.infer<typeof PlatformTestPlan>

const PlannedOn = z.iso.date()
const FileIds = z.array(Id).min(1).max(PLATFORM_LIMITS.notes)

export const CreatePlatformUpgradeBody = z.strictObject({
  platform: z.enum(PLATFORMS),
  name: line(PLATFORM_LIMITS.nameChars),
  plannedOn: PlannedOn.nullable().default(null),
  /** The vendor's notes: files of the project's knowledge or the organisation's. */
  fileIds: FileIds,
})
export type CreatePlatformUpgradeBody = z.input<typeof CreatePlatformUpgradeBody>

export const UpdatePlatformUpgradeBody = z
  .strictObject({
    name: line(PLATFORM_LIMITS.nameChars).optional(),
    plannedOn: PlannedOn.nullable().optional(),
    fileIds: FileIds.optional(),
    /** What the person saw of what they change. When somebody else has written something else there since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. Of a list, both changes hold. */
    was: z.strictObject({ name: Name.optional(), plannedOn: PlannedOn.nullable().optional(), fileIds: z.array(Id).max(PLATFORM_LIMITS.notes).optional() }).optional(),
  })
  .refine((b) => Object.entries(b).some(([key, v]) => key !== 'was' && v !== undefined), { message: 'must change something' })
export type UpdatePlatformUpgradeBody = z.infer<typeof UpdatePlatformUpgradeBody>

export const SetPlatformRiskBody = z.strictObject({
  platform: z.enum(PLATFORMS),
  way: z.enum(PLATFORM_WAYS),
  /** Null: the usual risk again. */
  change: z.strictObject({ risk: z.enum(PLATFORM_RISKS), reason: line(PLATFORM_LIMITS.reasonChars) }).nullable(),
  /** The `at` of `changed` as the form was opened with it; null: the risk was the usual one. */
  expectedUpdatedAt: OpenedAt,
})
export type SetPlatformRiskBody = z.infer<typeof SetPlatformRiskBody>

export const SetPlatformFindingBody = z.strictObject({
  objectId: Id,
  /** Null: nobody says anything of it any more; what was found by name counts. */
  say: z.strictObject({ verdict: z.enum(UPGRADE_VERDICTS), reason: line(PLATFORM_LIMITS.reasonChars) }).nullable(),
  /** What the person saw of it, null for nothing: when another person said something else since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`. */
  was: z.strictObject({ verdict: z.enum(UPGRADE_VERDICTS), reason: z.string().max(10_000) }).nullable().optional(),
})
export type SetPlatformFindingBody = z.infer<typeof SetPlatformFindingBody>

export const PlatformObjectsQuery = z.strictObject({
  /** The components of that upgrade's inventory; without it those of the newest one. */
  upgradeId: Id.optional(),
  platform: z.enum(PLATFORMS).optional(),
  class: z.enum(PLATFORM_CLASSES).optional(),
  way: z.enum(PLATFORM_WAYS).optional(),
  risk: z.enum(PLATFORM_RISKS).optional(),
  /** Components that call a version of the API that does not answer any more, or not for long; or that were saved with one. */
  api: z.enum(['calls', 'saved']).optional(),
  /** A part of its name or its type. */
  query: z.string().trim().min(1).max(100).optional(),
  /** With `upgradeId` only. */
  list: z.enum(UPGRADE_LISTS).optional(),
  since: z.enum(SINCE_BEFORE).optional(),
  outdated: z.literal('true').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})
export type PlatformObjectsQuery = z.input<typeof PlatformObjectsQuery>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const UpgradeParams = ProjectParams.extend({ upgradeId: Id })
const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/platform'
const UPGRADE = `${BASE}/upgrades/:upgradeId` as const
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PLATFORM_ROUTES = {
  'specs.platform.get': defineRoute({ id: 'specs.platform.get', method: 'GET', path: BASE, params: ProjectParams, response: PlatformOverview, ...session }),
  'specs.platform.objects': defineRoute({ id: 'specs.platform.objects', method: 'GET', path: `${BASE}/objects`, params: ProjectParams, query: PlatformObjectsQuery, response: PlatformObjects, ...session }),
  'specs.platform.read': defineRoute({
    id: 'specs.platform.read',
    method: 'POST',
    path: `${BASE}/read`,
    params: ProjectParams,
    response: PlatformOverview,
    status: 202,
    idempotency: { refuse: 'asked again while a reading waits, it is the same one' },
    ...session,
  }),
  'specs.platform.risk': defineRoute({ id: 'specs.platform.risk', method: 'PUT', path: `${BASE}/risks`, params: ProjectParams, body: SetPlatformRiskBody, response: PlatformOverview, ...session }),
  'specs.platform.upgrades.create': defineRoute({
    id: 'specs.platform.upgrades.create',
    method: 'POST',
    path: `${BASE}/upgrades`,
    params: ProjectParams,
    body: CreatePlatformUpgradeBody,
    response: PlatformUpgrade,
    status: 201,
    idempotency: 'supported',
    ...session,
  }),
  'specs.platform.upgrades.get': defineRoute({ id: 'specs.platform.upgrades.get', method: 'GET', path: UPGRADE, params: UpgradeParams, response: PlatformUpgrade, ...session }),
  'specs.platform.upgrades.update': defineRoute({ id: 'specs.platform.upgrades.update', method: 'PATCH', path: UPGRADE, params: UpgradeParams, body: UpdatePlatformUpgradeBody, response: PlatformUpgrade, ...session }),
  'specs.platform.upgrades.delete': defineRoute({ id: 'specs.platform.upgrades.delete', method: 'DELETE', path: UPGRADE, params: UpgradeParams, response: PlatformOverview, ...session }),
  'specs.platform.upgrades.compare': defineRoute({
    id: 'specs.platform.upgrades.compare',
    method: 'POST',
    path: `${UPGRADE}/compare`,
    params: UpgradeParams,
    response: PlatformUpgrade,
    status: 202,
    idempotency: { refuse: 'asked again while a comparison waits, it is the same one' },
    ...session,
  }),
  'specs.platform.upgrades.say': defineRoute({ id: 'specs.platform.upgrades.say', method: 'PUT', path: `${UPGRADE}/findings`, params: UpgradeParams, body: SetPlatformFindingBody, response: PlatformObjectJson, ...session }),
  'specs.platform.upgrades.testPlan': defineRoute({ id: 'specs.platform.upgrades.testPlan', method: 'GET', path: `${UPGRADE}/test-plan`, params: UpgradeParams, response: PlatformTestPlan, ...session }),
} as const
