/**
 * Security findings that named people only can see (IMP-10), and a project's security contacts.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/security-contacts   specs.securityContacts.get    specs.project.view
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/security-contacts   specs.securityContacts.set    specs.members.manage, a project Owner (403 otherwise)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/security-findings   specs.findings.list           specs.project.view (the caller's findings only)
 * GET    /api/v1/orgs/:orgId/security-findings/:findingId                 specs.findings.get            the finding's people (404 for anyone else)
 * PATCH  /api/v1/orgs/:orgId/security-findings/:findingId                 specs.findings.update         the finding's people, Commenter or above
 * PUT    /api/v1/orgs/:orgId/security-findings/:findingId/people/:userId  specs.findings.addPerson      the finding's people, Commenter or above
 * DELETE /api/v1/orgs/:orgId/security-findings/:findingId/people/:userId  specs.findings.removePerson   the finding's people, Commenter or above
 * POST   /api/v1/orgs/:orgId/security-findings/:findingId/work-item       specs.findings.makeWorkItem   the finding's people, and specs.workItem.write
 *
 * A finding is a weakness of the project's code that the Specs agent came across (`report_security_finding`). Only the
 * people on its list see that it exists: the list route answers anyone else the same empty page whether the project has
 * findings or not, and every other route answers 404. A session only: no API token and no OAuth client reads one.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Page, PageQuery, Timestamp } from './common.ts'

/** What kind of weakness it is. Two reports of one kind at one place are one finding. */
export const SECURITY_FINDING_KINDS = [
  'access_check',
  'authentication',
  'injection',
  'cross_site',
  'input_check',
  'secret_in_code',
  'data_exposure',
  'file_access',
  'cryptography',
  'other',
] as const
export const SecurityFindingKindSchema = z.enum(SECURITY_FINDING_KINDS)
export type SecurityFindingKind = z.infer<typeof SecurityFindingKindSchema>

/** How bad it is, worst first. */
export const SECURITY_FINDING_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export const SecurityFindingSeveritySchema = z.enum(SECURITY_FINDING_SEVERITIES)
export type SecurityFindingSeverity = z.infer<typeof SecurityFindingSeveritySchema>

/** `open` until someone on its list says it is `fixed`, or `dismissed` (it is no weakness, or the risk is accepted). */
export const SECURITY_FINDING_STATES = ['open', 'fixed', 'dismissed'] as const
export const SecurityFindingStateSchema = z.enum(SECURITY_FINDING_STATES)
export type SecurityFindingState = z.infer<typeof SecurityFindingStateSchema>

export const SECURITY_FINDING_LIMITS = {
  /** Findings a project keeps. */
  perProject: 1_000,
  /** Findings the agent reports in one answer. */
  perTurn: 10,
  /** New findings the agent reports for one person in an hour. */
  perPersonHour: 30,
  titleChars: 200,
  descriptionChars: 8_000,
  /** Places in the code one finding names. */
  evidence: 20,
  pathChars: 400,
  placeChars: 200,
  /** People on one finding's list. */
  people: 50,
  /** Security contacts of a project. */
  contacts: 20,
} as const

/** A place in the code the finding rests on. */
export const SecurityFindingEvidence = z.strictObject({
  /** `<owner>/<name>`; null when the agent did not name it. */
  repository: z.string().max(200).nullable(),
  path: z.string().max(SECURITY_FINDING_LIMITS.pathChars),
  startLine: z.number().int().min(1).nullable(),
  endLine: z.number().int().min(1).nullable(),
  /** The function, route or class there (`updatePrice`). */
  place: z.string().max(SECURITY_FINDING_LIMITS.placeChars).nullable(),
})
export type SecurityFindingEvidence = z.infer<typeof SecurityFindingEvidence>

export const SecurityPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
export type SecurityPerson = z.infer<typeof SecurityPerson>

export const SecurityFindingPerson = SecurityPerson.extend({
  /** `contact`: a security contact when the finding was reported; `added`: someone on the list added them. */
  via: z.enum(['contact', 'added']),
  addedAt: Timestamp,
})
export type SecurityFindingPerson = z.infer<typeof SecurityFindingPerson>

/** The work item made from a finding. */
export const SecurityFindingWorkItem = z.strictObject({ id: Id, key: z.string().max(20), title: z.string().max(300), status: z.string().max(40) })

/** A finding in the list of the people who may see it. */
export const SecurityFindingSummary = z.strictObject({
  id: Id,
  projectId: Id,
  title: z.string().max(SECURITY_FINDING_LIMITS.titleChars),
  kind: SecurityFindingKindSchema,
  severity: SecurityFindingSeveritySchema,
  state: SecurityFindingStateSchema,
  workItem: SecurityFindingWorkItem.nullable(),
  /** How often the agent reported it. */
  reports: z.number().int().min(1),
  createdAt: Timestamp,
  lastReportedAt: Timestamp,
})
export type SecurityFindingSummary = z.infer<typeof SecurityFindingSummary>

export const SecurityFinding = SecurityFindingSummary.extend({
  description: z.string().max(SECURITY_FINDING_LIMITS.descriptionChars),
  evidence: z.array(SecurityFindingEvidence).max(SECURITY_FINDING_LIMITS.evidence),
  people: z.array(SecurityFindingPerson).max(SECURITY_FINDING_LIMITS.people),
  /** The person whose chat or automation the agent worked for; null once their account is gone. */
  reportedFor: SecurityPerson.nullable(),
  version: z.number().int().min(1),
  updatedAt: Timestamp,
  /** Whether the caller's role lets them make a work item in the project. */
  mayMakeWorkItem: z.boolean(),
  /** Whether the caller's role lets them change the finding and its people (Commenter or above); a Viewer reads it. */
  mayChange: z.boolean(),
  /** Whether anybody on its list has such a role; false: the finding stays as it is until one of them gets it. */
  someoneMayChange: z.boolean(),
})
export type SecurityFinding = z.infer<typeof SecurityFinding>

export const SecurityFindingsPage = Page(SecurityFindingSummary).extend({
  /** Whether the caller is one of the project's security contacts now. */
  contact: z.boolean(),
})
export type SecurityFindingsPage = z.infer<typeof SecurityFindingsPage>

export const SecurityContact = SecurityPerson.extend({
  /** Whether their role lets them change a finding and its people (Commenter or above); a Viewer only reads what is reported. */
  mayChangeFindings: z.boolean(),
})
export type SecurityContact = z.infer<typeof SecurityContact>

export const SecurityContacts = z.strictObject({
  /** The people new findings go to. */
  people: z.array(SecurityContact).max(1_000),
  /** `owners`: nobody is named, so the project's Owners are the contacts. */
  source: z.enum(['named', 'owners']),
  /** Whether the caller may change them (the project's Owners). */
  mayChange: z.boolean(),
})
export type SecurityContacts = z.infer<typeof SecurityContacts>

/**
 * The whole list; an empty one makes the project's Owners the contacts again. `expected`: the named people the page had
 * read; when somebody else saved meanwhile, nothing changes and the answer is 409 `conflict` with
 * `details: { reason: 'settings_changed', current }`.
 */
export const SetSecurityContactsBody = z.strictObject({ userIds: z.array(Id).max(SECURITY_FINDING_LIMITS.contacts), expected: z.array(Id).max(SECURITY_FINDING_LIMITS.contacts).optional() })
export type SetSecurityContactsBody = z.infer<typeof SetSecurityContactsBody>

export const UpdateSecurityFindingBody = z
  .strictObject({ version: z.number().int().min(1), state: SecurityFindingStateSchema.optional(), severity: SecurityFindingSeveritySchema.optional() })
  .refine((b) => b.state !== undefined || b.severity !== undefined, { message: 'names nothing to change' })
export type UpdateSecurityFindingBody = z.infer<typeof UpdateSecurityFindingBody>

/** Everyone in the project reads the work item, so its words must not say what the weakness is. */
export const MakeSecurityWorkItemBody = z.strictObject({
  title: z.string().trim().min(1).max(300).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).refine(isOneLine, { message: ONE_LINE_MESSAGE }),
  purpose: z.string().max(4_000).optional(),
})
export type MakeSecurityWorkItemBody = z.infer<typeof MakeSecurityWorkItemBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FindingParams = z.strictObject({ orgId: Id, findingId: Id })
const PersonParams = z.strictObject({ orgId: Id, findingId: Id, userId: Id })

export const SPECS_FINDING_ROUTES = {
  'specs.securityContacts.get': defineRoute({
    id: 'specs.securityContacts.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/security-contacts',
    params: ProjectParams,
    response: SecurityContacts,
    auth: 'session',
    scope: 'org',
  }),
  'specs.securityContacts.set': defineRoute({
    id: 'specs.securityContacts.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/security-contacts',
    params: ProjectParams,
    body: SetSecurityContactsBody,
    response: SecurityContacts,
    auth: 'session',
    scope: 'org',
  }),
  'specs.findings.list': defineRoute({
    id: 'specs.findings.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/security-findings',
    params: ProjectParams,
    query: PageQuery.extend({ state: SecurityFindingStateSchema.optional() }),
    response: SecurityFindingsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.findings.get': defineRoute({
    id: 'specs.findings.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/security-findings/:findingId',
    params: FindingParams,
    response: SecurityFinding,
    auth: 'session',
    scope: 'org',
  }),
  'specs.findings.update': defineRoute({
    id: 'specs.findings.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/security-findings/:findingId',
    params: FindingParams,
    body: UpdateSecurityFindingBody,
    response: SecurityFinding,
    auth: 'session',
    scope: 'org',
  }),
  'specs.findings.addPerson': defineRoute({
    id: 'specs.findings.addPerson',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/security-findings/:findingId/people/:userId',
    params: PersonParams,
    response: SecurityFinding,
    auth: 'session',
    scope: 'org',
  }),
  'specs.findings.removePerson': defineRoute({
    id: 'specs.findings.removePerson',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/security-findings/:findingId/people/:userId',
    params: PersonParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.findings.makeWorkItem': defineRoute({
    id: 'specs.findings.makeWorkItem',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/security-findings/:findingId/work-item',
    params: FindingParams,
    body: MakeSecurityWorkItemBody,
    response: SecurityFinding,
    status: 201,
    idempotency: { refuse: "The answer holds the finding's text, which is kept nowhere else." },
    auth: 'session',
    scope: 'org',
  }),
} as const
