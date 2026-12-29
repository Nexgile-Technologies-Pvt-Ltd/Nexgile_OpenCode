/**
 * The company's standards for designs (DSI-2): numbered rules in knowledge files of the organisation, what each design
 * does with them, and the exceptions a rule's owner approved.
 *
 * GET    /api/v1/orgs/:orgId/standards                                        specs.standards.get          a member
 * PUT    /api/v1/orgs/:orgId/standards/settings                               specs.standards.settings     organisation Owner or Admin
 * POST   /api/v1/orgs/:orgId/standards                                        specs.standards.add          organisation Owner or Admin
 * PATCH  /api/v1/orgs/:orgId/standards/:standardId                            specs.standards.update       organisation Owner or Admin
 * DELETE /api/v1/orgs/:orgId/standards/:standardId                            specs.standards.remove       organisation Owner or Admin
 * PATCH  /api/v1/orgs/:orgId/standard-rules/:ruleId                           specs.standards.updateRule   organisation Owner or Admin
 * GET    /api/v1/orgs/:orgId/standards/overview                               specs.standards.overview     a member (what they own, else counts)
 * GET    /api/v1/orgs/:orgId/documents/:documentId/standards                  specs.standards.design       specs.document.read
 * POST   /api/v1/orgs/:orgId/documents/:documentId/standards/check            specs.standards.check        specs.document.comment on the project
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/standards               specs.standards.project      specs.project.view
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/standards/kinds         specs.standards.setKinds     specs.project.manage
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/standard-exceptions     specs.standards.ask          specs.document.edit
 * POST   /api/v1/orgs/:orgId/standard-exceptions/:exceptionId/decision        specs.standards.decide       the rule's owner (403 otherwise)
 * DELETE /api/v1/orgs/:orgId/standard-exceptions/:exceptionId                 specs.standards.withdraw     who asked, the project's Admins and Owners, the rule's owner
 *
 * A session only: no API token and no OAuth client reads or changes them.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const STANDARDS_API_LIMITS = {
  /** Knowledge files an organisation marks as Standards. */
  files: 10,
  /** Kinds of project an organisation names. */
  kinds: 20,
  kindChars: 40,
  /** What the checks of an organisation may cost in a UTC day, in USD. */
  dailyCostMin: 0.1,
  dailyCostMax: 1_000,
  reasonChars: 2_000,
  noteChars: 1_000,
  /** The latest end of an exception, in days from today. */
  exceptionDays: 730,
  /** Days before an exception's end the project is asked. */
  reminderDays: 30,
  /** Exceptions a project keeps, decided and ended ones too. */
  exceptionsPerProject: 500,
  /** Rows of each list of the overview. */
  overviewRows: 20,
  /** Checks one person starts in an hour. */
  checksPerHour: 30,
} as const

export const StandardLevelSchema = z.enum(['must', 'should'])
export const StandardVerdictSchema = z.enum(['keeps', 'breaks', 'unclear', 'not_applicable'])
export type StandardVerdictName = z.infer<typeof StandardVerdictSchema>

export const StandardPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
export type StandardPerson = z.infer<typeof StandardPerson>

/** A kind of project the organisation names, such as "Web app"; compared as written. */
export const StandardKind = z.string().trim().min(1).max(STANDARDS_API_LIMITS.kindChars)
const Kinds = z.array(StandardKind).max(STANDARDS_API_LIMITS.kinds)

/** A day in UTC, `2027-03-31`. */
export const StandardDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** What was wrong with a file's rules when it was read. */
export const StandardsFileProblem = z.strictObject({
  code: z.enum(['no_rules', 'duplicate_number', 'too_many_rules', 'too_long', 'heading_rules', 'no_text']),
  numbers: z.array(z.string().max(20)).max(20).optional(),
  count: z.number().int().min(0).optional(),
})
export type StandardsFileProblem = z.infer<typeof StandardsFileProblem>

/** A rule as every page names it. */
export const StandardRuleRef = z.strictObject({
  id: Id,
  /** The standards file's name. */
  standard: z.string().max(255),
  number: z.string().max(20),
  text: z.string().max(2_000),
  level: StandardLevelSchema,
  /** Who decides about its exceptions; null: the organisation's Owners and Admins. */
  owner: StandardPerson.nullable(),
})
export type StandardRuleRef = z.infer<typeof StandardRuleRef>

export const StandardRule = StandardRuleRef.extend({
  /** The kinds of project it is for; empty: every project. */
  kinds: Kinds,
  /** Whether it has an owner of its own (else the file's). */
  ownOwner: z.boolean(),
  changedAt: Timestamp,
  /** Designs that break it now, without an exception, in every project. */
  broken: z.number().int().min(0),
  /** Exceptions that count now. */
  exceptions: z.number().int().min(0),
})
export type StandardRule = z.infer<typeof StandardRule>

export const StandardsFile = z.strictObject({
  id: Id,
  fileId: Id,
  name: z.string().max(255),
  /** `reading`: its rules are read within a minute or so; `unreadable`: it has no text or no numbered rule. */
  status: z.enum(['reading', 'ready', 'unreadable']),
  owner: StandardPerson.nullable(),
  problems: z.array(StandardsFileProblem).max(10),
  readAt: Timestamp.nullable(),
  rules: z.array(StandardRule).max(200),
})
export type StandardsFile = z.infer<typeof StandardsFile>

export const Standards = z.strictObject({
  /** Changed designs of every project are checked. */
  enabled: z.boolean(),
  dailyCostUsd: z.number(),
  kinds: Kinds,
  version: z.number().int().min(0),
  /** Whether the caller may change them (the organisation's Owners and Admins). */
  mayManage: z.boolean(),
  files: z.array(StandardsFile).max(STANDARDS_API_LIMITS.files),
})
export type Standards = z.infer<typeof Standards>

export const StandardsSettingsBody = z.strictObject({
  /** The `version` the change was made from; 0 before the first. */
  version: z.number().int().min(0),
  enabled: z.boolean(),
  dailyCostUsd: z.number().min(STANDARDS_API_LIMITS.dailyCostMin).max(STANDARDS_API_LIMITS.dailyCostMax),
  kinds: Kinds.refine((k) => new Set(k.map((v) => v.toLowerCase())).size === k.length, { message: 'names a kind twice' }),
})
export type StandardsSettingsBody = z.infer<typeof StandardsSettingsBody>

export const AddStandardsBody = z.strictObject({
  /** A knowledge file or note of the organisation. */
  fileId: Id,
  /** Who owns its rules; the caller when absent. */
  ownerId: Id.optional(),
})
export type AddStandardsBody = z.infer<typeof AddStandardsBody>

export const UpdateStandardRuleBody = z
  .strictObject({
    level: StandardLevelSchema.optional(),
    kinds: Kinds.optional(),
    /** Null: the file's owner. */
    ownerId: Id.nullable().optional(),
    /** The kinds of project the change was made from. When somebody changed them since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
    expected: z.strictObject({ kinds: Kinds }).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'names nothing to change' })
export type UpdateStandardRuleBody = z.infer<typeof UpdateStandardRuleBody>

export const STANDARD_EXCEPTION_STATES = ['requested', 'approved', 'rejected', 'withdrawn', 'ended'] as const

export const StandardException = z.strictObject({
  id: Id,
  rule: StandardRuleRef,
  project: z.strictObject({ id: Id, key: z.string().max(6), name: z.string().max(120) }),
  /** Null: every design of the project. */
  document: z.strictObject({ id: Id, title: z.string().max(300), kind: z.enum(['design', 'system_design']), name: z.string().max(64).nullable(), specSlug: z.string().max(200).nullable() }).nullable(),
  reason: z.string().max(STANDARDS_API_LIMITS.reasonChars),
  /** The last day it counts. */
  until: StandardDay,
  state: z.enum(STANDARD_EXCEPTION_STATES),
  /** An approved one that ends within 30 days. */
  endsSoon: z.boolean(),
  requestedBy: StandardPerson.nullable(),
  requestedAt: Timestamp,
  decidedBy: StandardPerson.nullable(),
  decidedAt: Timestamp.nullable(),
  note: z.string().max(STANDARDS_API_LIMITS.noteChars).nullable(),
  version: z.number().int().min(1),
  mayDecide: z.boolean(),
  mayWithdraw: z.boolean(),
})
export type StandardException = z.infer<typeof StandardException>

/** A design whose rules changed since it was checked, or that waits for its check. */
export const StandardsDueDesign = z.strictObject({
  document: z.strictObject({ id: Id, title: z.string().max(300), kind: z.enum(['design', 'system_design']), name: z.string().max(64).nullable() }),
  project: z.strictObject({ key: z.string().max(6), name: z.string().max(120) }),
  specSlug: z.string().max(200).nullable(),
  rules: z.array(z.strictObject({ id: Id, standard: z.string().max(255), number: z.string().max(20) })).max(200),
  running: z.boolean(),
})
export type StandardsDueDesign = z.infer<typeof StandardsDueDesign>

export const StandardsOverview = z.strictObject({
  /** `all`: the caller manages the standards; `own`: they own rules; `none`: neither, so the lists are empty. */
  view: z.enum(['all', 'own', 'none']),
  mostBroken: z.array(z.strictObject({ rule: StandardRuleRef, designs: z.number().int().min(1), exceptions: z.number().int().min(0) })).max(STANDARDS_API_LIMITS.overviewRows),
  /** Exceptions that wait for a decision, oldest first. */
  requests: z.array(StandardException).max(STANDARDS_API_LIMITS.overviewRows),
  /** Exceptions that end within 30 days, soonest first. */
  ending: z.array(StandardException).max(STANDARDS_API_LIMITS.overviewRows),
  /** Designs to look at again because a rule is new or changed, in projects the caller may open. */
  again: z.array(StandardsDueDesign).max(STANDARDS_API_LIMITS.overviewRows),
  /** More of them than `again` lists: over its length, or in projects the caller may not open. */
  againMore: z.number().int().min(0),
  /** How many the other three lists leave out. Absent from an older server. */
  more: z.strictObject({ mostBroken: z.number().int().min(0), requests: z.number().int().min(0), ending: z.number().int().min(0) }).optional(),
  /** What today's checks cost so far, in USD (the running ones count with their limit); null for somebody who does not manage the standards. */
  spentTodayUsd: z.number().min(0).nullable(),
  /** Today's limit leaves no room for another check: the rest waits until midnight UTC. */
  limitReached: z.boolean(),
  /**
   * Nobody entered a price for the organisation's model: what the checks cost is not known, and the limit stops none. Only for those who
   * manage the standards. Absent otherwise, and from an older server.
   */
  withoutPrice: z.boolean().optional(),
})
export type StandardsOverview = z.infer<typeof StandardsOverview>

/** What a design does with one rule. */
export const DesignStandardRow = z.strictObject({
  rule: StandardRuleRef,
  /** Null: not checked yet. */
  verdict: StandardVerdictSchema.nullable(),
  /** The words of the design. */
  passage: z.string().max(600).nullable(),
  why: z.string().max(500).nullable(),
  /** The platform put it in doubt: the agent left the rule out, or quoted words the design does not have. */
  doubt: z.enum(['not_answered', 'passage_not_found']).nullable(),
  /** The design or the rule changed since. */
  outdated: z.boolean(),
  checkedAt: Timestamp.nullable(),
  threadId: Id.nullable(),
  /** The exception that counts today: the rule is not reported as broken until its end. */
  exception: z.strictObject({ id: Id, until: StandardDay, forProject: z.boolean() }).nullable(),
  /** An exception was asked for and waits. */
  requested: z.boolean(),
})
export type DesignStandardRow = z.infer<typeof DesignStandardRow>

export const DESIGN_STANDARDS_STATES = ['off', 'no_rules', 'unchecked', 'running', 'checked', 'outdated', 'failed'] as const

export const DesignStandards = z.strictObject({
  /**
   * `off`: the organisation does not check its designs; `no_rules`: no rule is for this project; `unchecked`: no check
   * yet; `outdated`: the design or a rule changed since the last one; `failed`: the last one ended without an answer.
   */
  state: z.enum(DESIGN_STANDARDS_STATES),
  /** Why the last check failed (an agent job's error code, or a limit's). */
  reason: z.string().max(80).nullable(),
  checkedAt: Timestamp.nullable(),
  mayCheck: z.boolean(),
  mayAsk: z.boolean(),
  rows: z.array(DesignStandardRow).max(2_000),
  /** `breaks` without the ones an exception covers. */
  counts: z.strictObject({ breaksMust: z.number().int(), breaksShould: z.number().int(), excepted: z.number().int(), unclear: z.number().int(), keeps: z.number().int(), notApplicable: z.number().int(), unchecked: z.number().int() }),
})
export type DesignStandards = z.infer<typeof DesignStandards>

export const ProjectStandards = z.strictObject({
  enabled: z.boolean(),
  /** The kinds the organisation names, and the ones this project is. */
  allKinds: Kinds,
  kinds: Kinds,
  mayChangeKinds: z.boolean(),
  mayAsk: z.boolean(),
  /** The rules that are for this project. */
  rules: z.array(StandardRuleRef).max(2_000),
  /** Newest first; the ones that wait or count before the others. */
  exceptions: z.array(StandardException).max(STANDARDS_API_LIMITS.exceptionsPerProject),
})
export type ProjectStandards = z.infer<typeof ProjectStandards>

export const AskStandardExceptionBody = z.strictObject({
  ruleId: Id,
  /** One design of the project; null or absent: all of them. */
  documentId: Id.nullable().optional(),
  reason: z.string().trim().min(1).max(STANDARDS_API_LIMITS.reasonChars),
  until: StandardDay,
})
export type AskStandardExceptionBody = z.infer<typeof AskStandardExceptionBody>

export const DecideStandardExceptionBody = z.strictObject({
  version: z.number().int().min(1),
  approve: z.boolean(),
  note: z.string().trim().min(1).max(STANDARDS_API_LIMITS.noteChars).optional(),
})
export type DecideStandardExceptionBody = z.infer<typeof DecideStandardExceptionBody>

const OrgParams = z.strictObject({ orgId: Id })
const StandardParams = z.strictObject({ orgId: Id, standardId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ExceptionParams = z.strictObject({ orgId: Id, exceptionId: Id })
const SESSION = { auth: 'session', scope: 'org' } as const

export const SPECS_STANDARDS_ROUTES = {
  'specs.standards.get': defineRoute({ id: 'specs.standards.get', method: 'GET', path: '/api/v1/orgs/:orgId/standards', params: OrgParams, response: Standards, ...SESSION }),
  'specs.standards.settings': defineRoute({
    id: 'specs.standards.settings',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/standards/settings',
    params: OrgParams,
    body: StandardsSettingsBody,
    response: Standards,
    ...SESSION,
  }),
  'specs.standards.add': defineRoute({
    id: 'specs.standards.add',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/standards',
    params: OrgParams,
    body: AddStandardsBody,
    response: Standards,
    status: 201,
    idempotency: 'supported',
    ...SESSION,
  }),
  'specs.standards.update': defineRoute({
    id: 'specs.standards.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/standards/:standardId',
    params: StandardParams,
    body: z.strictObject({ ownerId: Id }),
    response: Standards,
    ...SESSION,
  }),
  'specs.standards.remove': defineRoute({
    id: 'specs.standards.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/standards/:standardId',
    params: StandardParams,
    response: z.undefined(),
    status: 204,
    ...SESSION,
  }),
  'specs.standards.updateRule': defineRoute({
    id: 'specs.standards.updateRule',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/standard-rules/:ruleId',
    params: z.strictObject({ orgId: Id, ruleId: Id }),
    body: UpdateStandardRuleBody,
    response: Standards,
    ...SESSION,
  }),
  'specs.standards.overview': defineRoute({ id: 'specs.standards.overview', method: 'GET', path: '/api/v1/orgs/:orgId/standards/overview', params: OrgParams, response: StandardsOverview, ...SESSION }),
  'specs.standards.design': defineRoute({ id: 'specs.standards.design', method: 'GET', path: '/api/v1/orgs/:orgId/documents/:documentId/standards', params: DocumentParams, response: DesignStandards, ...SESSION }),
  'specs.standards.check': defineRoute({
    id: 'specs.standards.check',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/standards/check',
    params: DocumentParams,
    response: DesignStandards,
    status: 202,
    idempotency: 'supported',
    ...SESSION,
  }),
  'specs.standards.project': defineRoute({ id: 'specs.standards.project', method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/standards', params: ProjectParams, response: ProjectStandards, ...SESSION }),
  'specs.standards.setKinds': defineRoute({
    id: 'specs.standards.setKinds',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/standards/kinds',
    params: ProjectParams,
    /** `expected`: the kinds the page had read; when somebody else saved meanwhile, 409 `conflict` with `details: { reason: 'settings_changed', current }`. */
    body: z.strictObject({ kinds: Kinds, expected: Kinds.optional() }),
    response: ProjectStandards,
    ...SESSION,
  }),
  'specs.standards.ask': defineRoute({
    id: 'specs.standards.ask',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/standard-exceptions',
    params: ProjectParams,
    body: AskStandardExceptionBody,
    response: StandardException,
    status: 201,
    idempotency: 'supported',
    ...SESSION,
  }),
  'specs.standards.decide': defineRoute({
    id: 'specs.standards.decide',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/standard-exceptions/:exceptionId/decision',
    params: ExceptionParams,
    body: DecideStandardExceptionBody,
    response: StandardException,
    ...SESSION,
  }),
  'specs.standards.withdraw': defineRoute({
    id: 'specs.standards.withdraw',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/standard-exceptions/:exceptionId',
    params: ExceptionParams,
    response: z.undefined(),
    status: 204,
    ...SESSION,
  }),
} as const
