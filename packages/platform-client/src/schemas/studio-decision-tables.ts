/**
 * The library of decision tables of Studio (FLW-4, docs/agents/decision-tables.md): a table that several projects use, written once. It comes
 * out of a project, somebody else than its writer approves each version, and a project that has it holds a copy, `ontology/rules/<name>.yaml`,
 * whose `version` says which version of the library it is. So nothing changes in a project, and in no release, before a person takes it there.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switch `studio.gaps.flw`:
 *
 * GET    /decision-tables                                               studio.decisionTables.list        studio.project.view
 * POST   /decision-tables                                               studio.decisionTables.create      studio.package.edit
 * GET    /decision-tables/:tableId                                      studio.decisionTables.get         studio.project.view
 * PATCH  /decision-tables/:tableId                                      studio.decisionTables.change      studio.package.edit
 * DELETE /decision-tables/:tableId                                      studio.decisionTables.delete      studio.package.edit
 * POST   /decision-tables/:tableId/versions                             studio.decisionTables.write       studio.package.edit
 * GET    /decision-tables/:tableId/versions/:version                    studio.decisionTables.version     studio.project.view
 * POST   /decision-tables/:tableId/versions/:version/decide             studio.decisionTables.decide      studio.entry.approve
 * GET    /projects/:projectId/decision-tables                           studio.decisionTables.ofProject   studio.project.view
 * GET    /projects/:projectId/decision-tables/:tableId/effect           studio.decisionTables.effect      studio.project.view
 * POST   /projects/:projectId/decision-tables/take                      studio.decisionTables.take        studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioFinding } from './studio-finding.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioMessage, StudioPerson, StudioSaved } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_DECISION_TABLE_LIMITS = {
  /** Tables in the library of an organisation. */
  tables: 1_000,
  /** Versions of a table that are kept, beside the newest approved one and those that a project has. */
  versions: 50,
  versionNumber: 10_000,
  role: 64,
  /** Why somebody approved or refused a version. */
  reason: 500,
  /** Steps, findings and tests that the effect in a project names. The rest is counted. */
  named: 100,
} as const
const L = STUDIO_DECISION_TABLE_LIMITS

/** `TABLE_FITS` of `@nexgile/agent-spec/schema`. */
export const STUDIO_DECISION_TABLE_FITS = ['one', 'any', 'first', 'priority', 'list', 'list_by_row', 'list_by_priority', 'sum', 'count', 'smallest', 'largest'] as const
export const STUDIO_DECISION_TABLE_STATES = ['waits', 'open', 'refused'] as const

const Count = z.number().int().min(0)
const line = (max: number) => z.string().trim().max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')
const TableVersion = z.number().int().min(1).max(L.versionNumber)
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
/** The id of the rule, and the name of its file in every project. */
export const StudioDecisionTableName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, 'is the id of a rule: small letters, digits and "-"')
/** A file of `ontology/rules/`, as `RuleSchema` of `@nexgile/agent-spec/schema` reads it. */
const TableFile = z.record(z.string().max(100), z.unknown())

/** A person, or everybody with a role of the company. */
export const StudioDecisionTableOwner = z.union([z.strictObject({ person: StudioPerson }), z.strictObject({ role: z.string() })])
export type StudioDecisionTableOwner = z.infer<typeof StudioDecisionTableOwner>

export const StudioDecisionTableInfo = z.strictObject({
  id: Id,
  name: StudioDecisionTableName,
  title: z.string(),
  about: z.string(),
  fits: z.enum(STUDIO_DECISION_TABLE_FITS),
  rows: Count,
  inputs: Count,
  outputs: Count,
  /** The newest version that projects can take. Null: nobody has approved one yet. The words above are of this version, else of the one that waits. */
  version: TableVersion.nullable(),
  /** The newest version, when nobody has decided about it yet. */
  waiting: TableVersion.nullable(),
  /** Of all versions, also of one that was refused. */
  newest: TableVersion,
  owner: StudioDecisionTableOwner.nullable(),
  /** Projects that have it, and how many of them have an older version than `version`. */
  projects: Count,
  older: Count,
  writtenBy: StudioPerson.nullable(),
  writtenAt: Timestamp,
})
export type StudioDecisionTableInfo = z.infer<typeof StudioDecisionTableInfo>

export const StudioDecisionTableList = z.strictObject({ tables: z.array(StudioDecisionTableInfo), limit: Count })
export type StudioDecisionTableList = z.infer<typeof StudioDecisionTableList>

export const StudioDecisionTableVersion = z.strictObject({
  version: TableVersion,
  state: z.enum(STUDIO_DECISION_TABLE_STATES),
  /** What is new in it. */
  note: z.string(),
  writtenBy: StudioPerson.nullable(),
  writtenAt: Timestamp,
  decidedBy: StudioPerson.nullable(),
  decidedAt: Timestamp.nullable(),
  reason: z.string(),
})
export type StudioDecisionTableVersion = z.infer<typeof StudioDecisionTableVersion>

export const StudioDecisionTableUse = z.strictObject({ project: z.strictObject({ id: Id, title: z.string() }), version: TableVersion })
export type StudioDecisionTableUse = z.infer<typeof StudioDecisionTableUse>

/** `overtaken`: a newer version is there. `own_work`: they wrote something in it that nobody has approved yet. */
export const STUDIO_DECISION_TABLE_DECISIONS = ['yes', 'decided', 'overtaken', 'no_right', 'own_work'] as const
export const StudioDecisionTableAt = z.strictObject({ ...StudioDecisionTableVersion.shape, rule: TableFile, mayDecide: z.enum(STUDIO_DECISION_TABLE_DECISIONS) })
export type StudioDecisionTableAt = z.infer<typeof StudioDecisionTableAt>

export const StudioDecisionTable = z.strictObject({
  table: StudioDecisionTableInfo,
  /** The version that waits for somebody to look at it, else the one that projects can take, else the newest. */
  shown: StudioDecisionTableAt,
  /** The newest one first. */
  versions: z.array(StudioDecisionTableVersion),
  /** Those with an older version first. Only projects that the person sees are named. */
  uses: z.array(StudioDecisionTableUse),
  /** More projects that have it and that the person does not see, because they are only for their own people. Only for who may delete it, else 0. */
  unseen: Count,
  /** The person may write versions, and change who answers for it. */
  mayChange: z.boolean(),
})
export type StudioDecisionTable = z.infer<typeof StudioDecisionTable>

const OwnerSaid = z.union([z.strictObject({ personId: Id }), z.strictObject({ role: line(L.role).min(1) })])
/** The table of a project as its newest version has it. 409 `newer_version` when the project has a newer one. */
const FromProject = { projectId: Id, rule: StudioDecisionTableName, base: ProjectVersion }

/** It keeps the id of the rule as its name: 409 `name_taken`. The copy in the project becomes version 1 of it, in the same step. */
export const StudioDecisionTableNew = z.strictObject({ ...FromProject, note: StudioMessage.default(''), /** Left out: the person themselves. */ owner: OwnerSaid.optional() })
export type StudioDecisionTableNew = z.input<typeof StudioDecisionTableNew>

export const StudioDecisionTableWrite = z.strictObject({ ...FromProject, /** The newest version of the table that the person saw. 409 `newer_table`. */ from: TableVersion, note: StudioMessage.default('') })
export type StudioDecisionTableWrite = z.input<typeof StudioDecisionTableWrite>

/** Null: nobody answers for it. */
export const StudioDecisionTableChange = z.strictObject({
  owner: OwnerSaid.nullable(),
  /** What the person saw of what they change. When somebody else has changed it since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
  was: z.strictObject({ owner: OwnerSaid.nullable() }).optional(),
})
export type StudioDecisionTableChange = z.input<typeof StudioDecisionTableChange>

export const StudioDecisionTableDecide = z.strictObject({ decision: z.enum(['approve', 'refuse']), reason: line(L.reason).default('') })
export type StudioDecisionTableDecide = z.input<typeof StudioDecisionTableDecide>

// ── in a project ─────────────────────────────────────────────────────────────

export const STUDIO_DECISION_TABLE_COPIES = ['copy', 'gone', 'other'] as const
export const StudioProjectDecisionTable = z.strictObject({
  /** The id of the rule in the project, and the name of the table in the library. */
  name: StudioDecisionTableName,
  /**
   * `copy`: of the table of the library, in this version. `gone`: it came from a library, and is not in this one any more: the project goes on
   * with what it has. `other`: the library has another table with the name of this rule.
   */
  is: z.enum(STUDIO_DECISION_TABLE_COPIES),
  /** What its file says. */
  version: TableVersion.nullable(),
  /** Null when it is gone. */
  table: StudioDecisionTableInfo.nullable(),
  /** The project has changed its copy. */
  changed: z.boolean(),
})
export type StudioProjectDecisionTable = z.infer<typeof StudioProjectDecisionTable>

export const StudioProjectDecisionTables = z.strictObject({
  /** Of the project. */
  version: ProjectVersion,
  /** What the project has from the library, by name. */
  tables: z.array(StudioProjectDecisionTable),
  /** What it could take: approved, and without a rule of the same name here. */
  others: z.array(StudioDecisionTableInfo),
})
export type StudioProjectDecisionTables = z.infer<typeof StudioProjectDecisionTables>

/** What would be different in a project with this version, before anybody takes it. Nothing is written. */
export const StudioDecisionTableEffect = z.strictObject({
  /** Of the table: the newest one that projects can take. */
  version: TableVersion,
  projectVersion: ProjectVersion,
  /** Its copy as it is, and as it would be. Null: it does not have it yet. */
  before: TableFile.nullable(),
  after: TableFile,
  /** The project has changed its copy. `conflict`: in a place that the new version changes too, so a person has to say what holds. */
  own: z.enum(['no', 'joined', 'conflict', 'other']),
  /** Whoever answers for the rule in the project approves it again. */
  approveAgain: z.boolean(),
  /** Steps of workflows, and what else uses the rule. */
  uses: z.array(z.strictObject({ file: z.string(), title: z.string(), step: z.string().nullable() })),
  /** Tests of the project about this table, and those of them that pass now and do not pass then. */
  tests: z.strictObject({ count: Count, fail: z.array(z.strictObject({ id: z.string(), title: z.string() })), failed: Count }),
  /** What the check finds then and does not find now. */
  findings: z.array(StudioFinding),
  more: Count,
})
export type StudioDecisionTableEffect = z.infer<typeof StudioDecisionTableEffect>

export const STUDIO_DECISION_TABLE_CONFLICTS = ['ask', 'keep', 'replace'] as const
export const StudioDecisionTableTake = z.strictObject({
  tableId: Id,
  /** The newest approved version that the person saw. 409 `newer_table`. */
  version: TableVersion,
  /** The newest version of the project that the person saw. */
  base: ProjectVersion,
  /**
   * Where the project has changed its copy, or has a rule of its own with this name. `ask` puts both changes together where they are in
   * different places, and else refuses: 409 `same_place_changed` (`StudioSaveConflict`) or `name_taken`. `keep`: where both changed the same
   * place, the table stays as it is here. `replace`: the table of the library takes the place of what stands here.
   */
  conflicts: z.enum(STUDIO_DECISION_TABLE_CONFLICTS).default('ask'),
  message: StudioMessage.default(''),
})
export type StudioDecisionTableTake = z.input<typeof StudioDecisionTableTake>

const TABLES = '/api/v1/orgs/:orgId/studio/decision-tables'
const TABLE = `${TABLES}/:tableId` as const
const VERSION = `${TABLE}/versions/:version` as const
const OF_PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId/decision-tables'
const ofOrg = z.strictObject({ orgId: Id })
const ofTable = z.strictObject({ orgId: Id, tableId: Id })
const ofVersion = z.strictObject({ orgId: Id, tableId: Id, version: z.coerce.number().int().min(1).max(L.versionNumber) })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })

export const STUDIO_DECISION_TABLE_ROUTES = {
  'studio.decisionTables.list': defineRoute({ ...studioRead, id: 'studio.decisionTables.list', method: 'GET', path: TABLES, params: ofOrg, response: StudioDecisionTableList }),
  'studio.decisionTables.create': defineRoute({ ...studioWrite, id: 'studio.decisionTables.create', ...STUDIO_PACKAGE_WORK, method: 'POST', path: TABLES, params: ofOrg, body: StudioDecisionTableNew, response: StudioDecisionTable, status: 201, idempotency: 'supported' }),
  'studio.decisionTables.get': defineRoute({ ...studioRead, id: 'studio.decisionTables.get', method: 'GET', path: TABLE, params: ofTable, response: StudioDecisionTable }),
  'studio.decisionTables.change': defineRoute({ ...studioWrite, id: 'studio.decisionTables.change', method: 'PATCH', repeatable: true, path: TABLE, params: ofTable, body: StudioDecisionTableChange, response: StudioDecisionTable }),
  'studio.decisionTables.delete': defineRoute({ ...studioWrite, id: 'studio.decisionTables.delete', method: 'DELETE', repeatable: true, path: TABLE, params: ofTable, response: z.undefined(), status: 204 }),
  'studio.decisionTables.write': defineRoute({ ...studioWrite, id: 'studio.decisionTables.write', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TABLE}/versions`, params: ofTable, body: StudioDecisionTableWrite, response: StudioDecisionTable, idempotency: 'supported' }),
  'studio.decisionTables.version': defineRoute({ ...studioRead, id: 'studio.decisionTables.version', method: 'GET', path: VERSION, params: ofVersion, response: StudioDecisionTableAt }),
  'studio.decisionTables.decide': defineRoute({ ...studioPeople('approve_rule'), id: 'studio.decisionTables.decide', method: 'POST', path: `${VERSION}/decide`, params: ofVersion, body: StudioDecisionTableDecide, response: StudioDecisionTable, idempotency: 'supported' }),
  'studio.decisionTables.ofProject': defineRoute({ ...studioRead, id: 'studio.decisionTables.ofProject', ...STUDIO_PACKAGE_WORK, method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioProjectDecisionTables }),
  'studio.decisionTables.effect': defineRoute({ ...studioRead, id: 'studio.decisionTables.effect', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${OF_PROJECT}/:tableId/effect`, params: z.strictObject({ orgId: Id, projectId: Id, tableId: Id }), response: StudioDecisionTableEffect }),
  'studio.decisionTables.take': defineRoute({ ...studioWrite, id: 'studio.decisionTables.take', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/take`, params: ofProject, body: StudioDecisionTableTake, response: StudioSaved, idempotency: 'supported' }),
} as const
