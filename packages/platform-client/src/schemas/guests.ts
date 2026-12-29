/**
 * Guests (SGN-2, docs/specs/guests.md): people outside an organisation who read, comment on or approve chosen
 * documents. A guest is not a member: every route that does not say it admits guests answers them 404.
 *
 * For the Owners and Admins of a project (`specs.members.manage`):
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/guests                                  specs.guests.list
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/guests                                  specs.guests.invite
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/guest-invitations/:invitationId/resend  specs.guests.resend
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/guest-invitations/:invitationId         specs.guests.revoke
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/guest-grants/:grantId                   specs.guests.updateGrant
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/guest-grants/:grantId                   specs.guests.endGrant
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/guest-grants/confirm                    specs.guests.confirm
 *
 * For the organisation's owners and admins (`guest.manage`):
 *
 * GET    /api/v1/orgs/:orgId/guests             guests.list
 * POST   /api/v1/orgs/:orgId/guests/end         guests.end
 * GET    /api/v1/orgs/:orgId/guest-settings     guests.settings
 * PUT    /api/v1/orgs/:orgId/guest-settings     guests.updateSettings
 *
 * For the guest (a session):
 *
 * POST   /api/v1/guest-invitations/lookup                                    guest.invitations.lookup
 * POST   /api/v1/guest-invitations/accept                                    guest.invitations.accept
 * GET    /api/v1/me/guest-orgs                                               guest.orgs
 * GET    /api/v1/orgs/:orgId/guest/documents                                 guest.documents.list
 * GET    /api/v1/orgs/:orgId/guest/documents/:documentId                     guest.documents.get
 * POST   /api/v1/orgs/:orgId/guest/documents/:documentId/approve             guest.documents.approve
 * POST   /api/v1/orgs/:orgId/guest/documents/:documentId/withdraw-approval   guest.documents.withdrawApproval
 * POST   /api/v1/orgs/:orgId/guest/documents/:documentId/send-back           guest.documents.sendBack
 * GET    /api/v1/orgs/:orgId/guest/evidence/check?sha256=                    guest.evidence.check
 *
 * Beside these, a guest reaches the document itself, its live text, its comments and its images through the routes
 * members use (`authz.guests` in the handlers; docs/specs/guests.md lists them).
 *
 * A guest with a role on a whole project (SGN-10) works in it through the routes members use (`GUEST_PROJECT_ROUTES` of platform-api).
 *
 * An invitation link works like a member's: 32 random bytes after `#`, 7 days, one use, and only for the invited
 * address. Someone who is a guest already gets a new document at once, without another link.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { TokenBody } from './invitations.ts'
import { EvidenceCheck, EvidenceCheckQuery } from './specs-evidence.ts'
import { APPROVAL_LIMITS, ApprovalStepId, ApproveContract, EARLIER_APPROVALS, SpecPhaseSchema } from './specs-approvals.ts'
import { SignatureRule } from './specs-signature-parts.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema, SpecDocumentLockSchema, SpecsActionSchema } from './specs.ts'
import { AcceptRestricted } from './specs-restricted.ts'

/** What a guest may do on a document, highest first. An Approver also comments; everyone reads. */
export const GUEST_ROLES = ['approver', 'commenter', 'viewer'] as const
export type GuestRole = (typeof GUEST_ROLES)[number]
export const GuestRoleSchema = z.enum(GUEST_ROLES)

/** What a guest may do in a whole project (SGN-10), highest first. Its Owners and Admins are members, always. */
export const GUEST_PROJECT_ROLES = ['editor', 'commenter', 'viewer'] as const
export type GuestProjectRole = (typeof GUEST_PROJECT_ROLES)[number]

/** Every role an access of a guest can have: an Editor of a whole project, an Approver of a document or spec. */
export const GUEST_GRANT_ROLES = ['editor', ...GUEST_ROLES] as const
export type GuestGrantRole = (typeof GUEST_GRANT_ROLES)[number]
export const GuestGrantRoleSchema = z.enum(GUEST_GRANT_ROLES)

export const GUEST_LIMITS = {
  /** An access ends after this many days when nobody says otherwise, and at the latest after a year. */
  defaultDays: 90,
  maxDays: 366,
  /** The words of the person who invites, shown to the guest beside the invitation (never in the email). */
  messageChars: 500,
  /** Documents of one invitation. */
  documentsPerInvitation: 20,
  /** Guests and open invitations of one document or spec. */
  perTarget: 50,
  /** Guests and open invitations with a role on one whole project. */
  perProject: 50,
  /** Mail domains an organisation may list. */
  domains: 50,
  /** Guests one call ends by id. */
  endAtOnce: 200,
  /** Documents a guest's page lists. */
  documentsListed: 500,
  /** What a document's page names of each: the features above it, the documents beside it and what is under it. */
  placesListed: 200,
  /** Links in a document that lead to another one of the guest's. */
  linksListed: 500,
  /** Days before its end that the person who gave an access is asked: extend it, or let it end. */
  askDays: [14, 1],
  /** Months after which a project's Owners are asked whether its guests are still right (a setting; 0: never), and the most. */
  reviewMonths: 3,
  reviewMonthsMax: 12,
  /** Days they have for it; then the access is paused until one of them says yes. */
  reviewDays: 14,
  /** Answers of the agent each guest gets a month where the organisation allows it (a setting), and the most. */
  agentAnswers: 100,
  agentAnswersMax: 10_000,
} as const

/** A mail domain in lower case, without the @. */
export const MAIL_DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/
const MailDomain = z.string().trim().toLowerCase().max(253).regex(MAIL_DOMAIN_PATTERN, 'must be a mail domain such as example.com')

const Day = z.iso.date()
const Name = z.string().max(200).nullable()
const Line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const InvitationParams = ProjectParams.extend({ invitationId: Id })
const GrantParams = ProjectParams.extend({ grantId: Id })
const OrgParams = z.strictObject({ orgId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

/** What a guest may see: one document, one spec with its documents, a whole project, or the questions they are asked. */
export const GuestGrant = z.strictObject({
  id: Id,
  projectId: Id,
  projectName: z.string().max(200),
  /** One of `spec`, `document` and `questions`; none with `wholeProject`. */
  spec: z.strictObject({ id: Id, title: z.string().max(800) }).nullable(),
  document: z.strictObject({ id: Id, title: z.string().max(800), kind: SpecDocumentKindSchema, specTitle: z.string().max(800).nullable() }).nullable(),
  /** SGN-7: the document is a feature, given with the features under it and the documents of the specs that change one of them. */
  withArea: z.literal(true).optional(),
  /** SGN-10: a role on the project itself. */
  wholeProject: z.literal(true).optional(),
  /** SCP-6: the questions of a set (docs/specs/question-sets.md); they end with the last day of its answers. */
  questions: z.strictObject({ setId: Id, title: z.string().max(200) }).nullable(),
  role: GuestGrantRoleSchema,
  /** The last day of the access. */
  endsOn: Day,
  /** Its last day has passed. */
  over: z.boolean(),
  /** SGN-10: the project's Owners are asked whether it is still right, and by which day. */
  confirmBy: Day.optional(),
  /** SGN-10: nobody confirmed it in time, so it gives nothing until somebody does. */
  pausedAt: Timestamp.optional(),
  /** What it is to was deleted: it opens nothing. A restored spec makes it count again. */
  deleted: z.literal(true).optional(),
})
export type GuestGrant = z.infer<typeof GuestGrant>

export const GUEST_STATES = ['invited', 'invitation_over', 'active', 'ended'] as const

/**
 * A guest, or an invitation that is not accepted (`state` `invited`, or `invitation_over` once its 7 days are over).
 * `end`: how a stay ended: somebody ended it, its last access was over, or the person became a member.
 */
export const GuestEntry = z.strictObject({
  /** The guest's id, or the invitation's while nobody accepted it. */
  id: Id,
  state: z.enum(GUEST_STATES),
  userId: Id.nullable(),
  name: Name,
  /** They deleted their account: they cannot sign in, and are gone for good when support cannot bring it back any more. */
  accountDeleted: z.literal(true).optional(),
  /** The invited address; null for a guest whose account has none any more. */
  email: z.string().max(320).nullable(),
  domain: z.string().max(255),
  invitedBy: z.strictObject({ userId: Id, name: Name }).nullable(),
  since: Timestamp,
  /** An open invitation: until when its link works. */
  invitationExpiresAt: Timestamp.nullable(),
  lastSeenAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  end: z.enum(['ended', 'expired', 'member']).nullable(),
  grants: z.array(GuestGrant).max(200),
})
export type GuestEntry = z.infer<typeof GuestEntry>

/** Whether the organisation may have guests now, and why not. */
export const GUEST_BLOCKS = ['off', 'sso', 'personal_space'] as const

export const ProjectGuests = z.strictObject({
  items: z.array(GuestEntry).max(500),
  /** Why nobody can be invited: guests are off, or the organisation demands its own sign-in and did not allow guests beside it. */
  blocked: z.enum(GUEST_BLOCKS).nullable(),
  /** The mail domains the organisation allows; empty: every one. */
  allowedDomains: z.array(z.string().max(253)).max(GUEST_LIMITS.domains),
})
export type ProjectGuests = z.infer<typeof ProjectGuests>

export const ProjectGuestsQuery = z.strictObject({ specId: Id.optional(), documentId: Id.optional() })

export const InviteGuestBody = z
  .strictObject({
    email: z.email().max(320),
    /** A spec with its documents (those added later too), or chosen documents. */
    specId: Id.optional(),
    documentIds: z
      .array(Id)
      .min(1)
      .max(GUEST_LIMITS.documentsPerInvitation)
      .refine((a) => new Set(a).size === a.length, { message: 'must not repeat a document' })
      .optional(),
    /** SGN-7: the documents are features, each given with the features under it and the documents of the specs that change one of them. */
    withArea: z.literal(true).optional(),
    /** SGN-10: a role on the whole project, until a day that must be named. */
    wholeProject: z.literal(true).optional(),
    /** An Approver of chosen documents needs one among them that is approved: the requirements, the design or the tasks of a spec. */
    role: GuestGrantRoleSchema,
    /** The last day of the access (default, but for a whole project: `GUEST_LIMITS.defaultDays` from today). */
    endsOn: Day.optional(),
    message: Line(GUEST_LIMITS.messageChars).optional(),
    /**
     * The comments that are on these documents now become comments only members read, but for the threads a guest wrote in and those
     * of a document that a guest may open already.
     */
    keepComments: z.literal(true).optional(),
    /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
    acceptRestricted: AcceptRestricted,
  })
  .refine((b) => [b.specId, b.documentIds, b.wholeProject].filter((what) => what !== undefined).length === 1, { message: 'give a spec, documents or the whole project, and only one of them' })
  .refine((b) => (b.wholeProject ? b.role !== 'approver' : b.role !== 'editor'), { path: ['role'], message: 'is not one of what is given: an Editor has a whole project, an Approver a spec or documents' })
  .refine((b) => !b.wholeProject || b.endsOn !== undefined, { path: ['endsOn'], message: 'must be named for a whole project' })
  .refine((b) => !b.withArea || (b.documentIds !== undefined && b.role !== 'approver'), { path: ['withArea'], message: 'is for features, to read or to comment' })
export type InviteGuestBody = z.infer<typeof InviteGuestBody>

/** With `keepComments`: the number of comment threads that only members read from now on. */
const KeptThreads = z.number().int().min(0).optional()
/** `added`: the person is a guest already and sees it now. `invited`: `acceptUrl` is the link; `emailed` as with a member's invitation. */
export const InviteGuestResult = z.discriminatedUnion('result', [
  z.strictObject({ result: z.literal('added'), guest: GuestEntry, keptThreads: KeptThreads }),
  z.strictObject({ result: z.literal('invited'), guest: GuestEntry, acceptUrl: z.string().max(2048), emailed: z.boolean().optional(), keptThreads: KeptThreads }),
])
export type InviteGuestResult = z.infer<typeof InviteGuestResult>

export const UpdateGuestGrantBody = z
  .strictObject({ role: GuestGrantRoleSchema.optional(), endsOn: Day.optional() })
  .refine((b) => b.role !== undefined || b.endsOn !== undefined, { message: 'give a role or an end date' })

/** SGN-10: these accesses are still right. One that was paused gives what it gave before. */
export const ConfirmGuestGrantsBody = z.strictObject({ grantIds: z.array(Id).min(1).max(GUEST_LIMITS.endAtOnce).refine((a) => new Set(a).size === a.length, { message: 'must not repeat an access' }) })
export const ConfirmGuestGrantsResult = z.strictObject({ confirmed: z.number().int().min(0), resumed: z.number().int().min(0) })

export const GuestsQuery = PageQuery.extend({ state: z.enum(['current', 'ended']).default('current'), domain: z.string().max(253).optional() })
export const GuestsList = Page(GuestEntry).extend({
  /** Current guests and open invitations of the organisation, and what its plan allows (null: no limit). */
  used: z.number().int().min(0),
  limit: z.number().int().min(0).nullable(),
  /** The mail domains of the current guests and the open invitations, the most used first. */
  domains: z.array(z.strictObject({ domain: z.string().max(255), guests: z.number().int().min(1) })).max(100),
})
export type GuestsList = z.infer<typeof GuestsList>

export const EndGuestsBody = z
  .strictObject({ guestIds: z.array(Id).min(1).max(GUEST_LIMITS.endAtOnce).optional(), domain: z.string().min(1).max(253).toLowerCase().optional() })
  .refine((b) => (b.guestIds === undefined) !== (b.domain === undefined), { message: 'give guests or a mail domain, not both' })
/** `invitations`: open invitations withdrawn with them. */
export const EndGuestsResult = z.strictObject({ ended: z.number().int().min(0), invitations: z.number().int().min(0) })

export const GuestSettings = z.strictObject({
  enabled: z.boolean(),
  allowedDomains: z.array(z.string().max(253)).max(GUEST_LIMITS.domains),
  /** Guests may come in with an email code while members must use the organisation's own sign-in. */
  allowWithSso: z.boolean(),
  /** The organisation demands its own sign-in now. */
  ssoEnforced: z.boolean(),
  /** SGN-10: every how many months a project's Owners confirm its guests; 0: never. */
  reviewMonths: z.number().int().min(0).max(GUEST_LIMITS.reviewMonthsMax),
  /** SGN-10: guests with a role on a project may ask the agent, on the organisation's account, and how many answers each gets a month. */
  agent: z.boolean(),
  agentAnswers: z.number().int().min(1).max(GUEST_LIMITS.agentAnswersMax),
})
export type GuestSettings = z.infer<typeof GuestSettings>
/** What of the settings a person changes: `ssoEnforced` belongs to the sign-in. */
const GuestRules = GuestSettings.omit({ ssoEnforced: true })
export const UpdateGuestSettingsBody = z.strictObject({
  enabled: z.boolean(),
  allowedDomains: z.array(MailDomain).max(GUEST_LIMITS.domains).refine((a) => new Set(a).size === a.length, { message: 'must not repeat a domain' }),
  allowWithSso: z.boolean(),
  reviewMonths: z.number().int().min(0).max(GUEST_LIMITS.reviewMonthsMax).optional(),
  agent: z.boolean().optional(),
  agentAnswers: z.number().int().min(1).max(GUEST_LIMITS.agentAnswersMax).optional(),
  /**
   * The settings the change was made from. When somebody changed them since, nothing changes: 409 `conflict` with
   * `details: { reason: 'settings_changed', current }`. Left out, the new ones always replace them.
   */
  expected: GuestRules.optional(),
})
export type UpdateGuestSettingsBody = z.infer<typeof UpdateGuestSettingsBody>

/** What an invitation says before it is accepted. Titles only for the invited address. */
export const GuestInvitationLookup = z.strictObject({
  orgName: z.string().max(200),
  inviterName: Name,
  /** SGN-10: a role on the whole project; `titles` then has its name. */
  wholeProject: z.literal(true).optional(),
  /** SGN-7: features with everything under them; `titles` then has their names. */
  withArea: z.literal(true).optional(),
  role: GuestGrantRoleSchema,
  endsOn: Day,
  expiresAt: Timestamp,
  emailMatches: z.boolean(),
  message: z.string().max(GUEST_LIMITS.messageChars).nullable(),
  titles: z.array(z.string().max(800)).max(GUEST_LIMITS.documentsPerInvitation),
  /** SCP-6: how many questions the person is asked; null for documents. */
  questions: z.number().int().min(0).nullable(),
})
export type GuestInvitationLookup = z.infer<typeof GuestInvitationLookup>

/** Where the guest goes: the questions they are asked, straight to the one document, or their documents of the organisation. */
export const GuestInvitationAccepted = z.strictObject({ orgId: Id, orgSlug: z.string().max(100), documentId: Id.nullable(), /** SGN-10: the project they have a role on. */ projectKey: z.string().max(20).optional(), questionSetId: Id.nullable() })
export type GuestInvitationAccepted = z.infer<typeof GuestInvitationAccepted>

export const GuestOrgs = z.strictObject({ items: z.array(z.strictObject({ orgId: Id, slug: z.string().max(100), name: z.string().max(200), /** SGN-10: the projects they have a role on, by name. */ projects: z.array(z.strictObject({ id: Id, key: z.string().max(20), name: z.string().max(200), role: z.enum(GUEST_PROJECT_ROLES), endsOn: Day })).max(100).optional() })).max(100) })
export type GuestOrgs = z.infer<typeof GuestOrgs>

/**
 * Where the approval of a guest's document stands for them, for an Approver of a document that is the text of a phase:
 * `turn`: it waits for them; `waiting`: others come first (`waitingFor`, step names); `given`: they approved it;
 * `changed`: they approved an earlier text; `approved`: the phase is approved; `later`: an earlier phase comes first,
 * or nobody has written the document yet.
 */
export const GUEST_APPROVAL_STATES = ['turn', 'waiting', 'given', 'changed', 'approved', 'later'] as const
export type GuestApprovalState = (typeof GUEST_APPROVAL_STATES)[number]

export const GuestDocument = z.strictObject({
  documentId: Id,
  title: z.string().max(800),
  kind: SpecDocumentKindSchema,
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  specId: Id.nullable(),
  specTitle: z.string().max(800).nullable(),
  role: GuestRoleSchema,
  /** The last day of the access. */
  endsOn: Day,
  updatedAt: Timestamp,
  approval: z.enum(GUEST_APPROVAL_STATES).nullable(),
  /** The feature that it stands under, when the guest may open that too: the one above a feature, and the first one that a spec changes. */
  underId: Id.nullable(),
  /** False while something of the text that it began with is left to fill in: nobody has finished it yet. */
  written: z.boolean(),
})
export type GuestDocument = z.infer<typeof GuestDocument>

export const GuestDocuments = z.strictObject({
  org: z.strictObject({ id: Id, slug: z.string().max(100), name: z.string().max(200) }),
  /**
   * What waits for the guest first. Then in the order of the project: each feature, the specs that change it, the features under it; after
   * them what stands under no feature, the newest first. The documents of a spec stand together, in the order they are read.
   */
  items: z.array(GuestDocument).max(GUEST_LIMITS.documentsListed),
})
export type GuestDocuments = z.infer<typeof GuestDocuments>

/** An approval as a guest sees it: the name and the time, and whether a guest gave it. */
export const GuestSeenApproval = z.strictObject({
  id: Id,
  name: Name,
  guestDomain: z.string().max(255).nullable(),
  /** SGN-8: a deputy gave it, for this person (null when their account is gone). */
  standingInFor: z.strictObject({ name: Name }).optional(),
  stepName: z.string().max(APPROVAL_LIMITS.stepNameChars).nullable(),
  mine: z.boolean(),
  /** For an earlier text than the one shown. */
  outdated: z.boolean(),
  at: Timestamp,
})

/** Another document of the guest's, by name. */
export const GuestPlace = z.strictObject({
  documentId: Id,
  title: z.string().max(800),
  kind: SpecDocumentKindSchema,
  specTitle: z.string().max(800).nullable(),
  written: z.boolean(),
})
export type GuestPlace = z.infer<typeof GuestPlace>

export const GuestDocumentDetail = GuestDocument.extend({
  projectId: Id,
  /** What stands around it, of the guest's documents only. */
  around: z.strictObject({
    /** The features above it, from the top. */
    above: z.array(GuestPlace).max(GUEST_LIMITS.placesListed),
    /** The documents of its spec, itself among them. */
    beside: z.array(GuestPlace).max(GUEST_LIMITS.placesListed),
    /** Of a feature: the features right under it, and the specs that change it, each by its first document. */
    below: z.array(GuestPlace).max(GUEST_LIMITS.placesListed),
  }),
  /** The links in its text, as they are written there, that lead to another document of the guest's. */
  links: z.array(z.strictObject({ href: z.string().max(2048), documentId: Id })).max(GUEST_LIMITS.linksListed),
  lock: SpecDocumentLockSchema,
  /** PGE-7: it is a one-page summary: the links behind its statements are its sources. Absent for every other document. */
  onePage: z.literal(true).optional(),
  /** What the guest may do here: `document.read`, and `document.comment` for a Commenter or an Approver. */
  allowed: z.array(SpecsActionSchema),
  /** For an Approver of a phase's text. */
  signing: z
    .strictObject({
      phase: SpecPhaseSchema,
      state: z.enum(GUEST_APPROVAL_STATES),
      /** The revision an approval names (409 `stale_revision` when the text changed meanwhile). */
      revision: z.number().int().min(1),
      /** SGN-11: an approval is signed, with one of these meanings (`guest.documents.startSigning`). */
      signature: SignatureRule.optional(),
      /** The API contracts approved with the design; the guest sees each of them. */
      contracts: z.array(z.strictObject({ documentId: Id, name: z.string().max(SPEC_DOCUMENT_NAME_CHARS), revision: z.number().int().min(1) })).max(10),
      steps: z.array(z.strictObject({ id: ApprovalStepId, name: z.string().max(APPROVAL_LIMITS.stepNameChars) })).max(APPROVAL_LIMITS.steps),
      waitingFor: z.array(z.string().max(APPROVAL_LIMITS.stepNameChars)).max(APPROVAL_LIMITS.steps),
      maySendBack: z.boolean(),
      /** What sending back does to the approvals given before (absent: the policy's default, `again_if_changed`). */
      earlierApprovals: z.enum(EARLIER_APPROVALS).optional(),
      mayWithdraw: z.boolean(),
      /** SGN-1: a step sent the phase back, and nobody has asked for a review or approved since: it waits for its author. */
      sentBackAt: Timestamp.optional(),
      approvals: z.array(GuestSeenApproval).max(200),
      count: z.number().int().min(0),
      required: z.number().int().min(1),
      /** Open comments, those that only members read (`membersOnly`: their number; absent when there are none), pending suggestions, open points and sources that changed (TRC-2; absent when there are none), when the policy lets nobody approve before they are dealt with. `impact` (IMP-1): the organisation has not looked at everything the design touches. */
      blockedBy: z.strictObject({ comments: z.number().int().min(0), membersOnly: z.number().int().min(1).optional(), suggestions: z.number().int().min(0), openPoints: z.number().int().min(0), sources: z.number().int().min(1).optional(), impact: z.literal(true).optional() }),
    })
    .nullable(),
})
export type GuestDocumentDetail = z.infer<typeof GuestDocumentDetail>

export const GuestApproveBody = z.strictObject({
  revision: z.number().int().min(1),
  note: z.string().trim().min(1).max(APPROVAL_LIMITS.noteChars).optional(),
  stepId: ApprovalStepId.optional(),
  contracts: z.array(ApproveContract).max(10).optional(),
})
export const GuestSendBackBody = z.strictObject({ reason: Line(APPROVAL_LIMITS.noteChars) })

const LINK_IN_ANSWER = 'the answer holds the invitation link, whose token is never stored'
const session = { auth: 'session', scope: 'org' } as const
const PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId'
const DOCUMENT = '/api/v1/orgs/:orgId/guest/documents/:documentId'

export const GUEST_ROUTES = {
  'specs.guests.list': defineRoute({ id: 'specs.guests.list', method: 'GET', path: `${PROJECT}/guests`, params: ProjectParams, query: ProjectGuestsQuery, response: ProjectGuests, ...session }),
  'specs.guests.invite': defineRoute({ id: 'specs.guests.invite', method: 'POST', path: `${PROJECT}/guests`, params: ProjectParams, body: InviteGuestBody, response: InviteGuestResult, status: 201, idempotency: { refuse: LINK_IN_ANSWER }, ...session }),
  'specs.guests.resend': defineRoute({ id: 'specs.guests.resend', method: 'POST', path: `${PROJECT}/guest-invitations/:invitationId/resend`, params: InvitationParams, response: InviteGuestResult, idempotency: { refuse: LINK_IN_ANSWER }, ...session }),
  'specs.guests.revoke': defineRoute({ id: 'specs.guests.revoke', method: 'DELETE', path: `${PROJECT}/guest-invitations/:invitationId`, params: InvitationParams, response: z.undefined(), status: 204, ...session }),
  'specs.guests.updateGrant': defineRoute({ id: 'specs.guests.updateGrant', method: 'PATCH', path: `${PROJECT}/guest-grants/:grantId`, params: GrantParams, body: UpdateGuestGrantBody, response: GuestGrant, ...session }),
  'specs.guests.endGrant': defineRoute({ id: 'specs.guests.endGrant', method: 'DELETE', path: `${PROJECT}/guest-grants/:grantId`, params: GrantParams, response: z.undefined(), status: 204, ...session }),
  'specs.guests.confirm': defineRoute({ id: 'specs.guests.confirm', method: 'POST', path: `${PROJECT}/guest-grants/confirm`, params: ProjectParams, body: ConfirmGuestGrantsBody, response: ConfirmGuestGrantsResult, ...session }),
  'guests.list': defineRoute({ id: 'guests.list', method: 'GET', path: '/api/v1/orgs/:orgId/guests', params: OrgParams, query: GuestsQuery, response: GuestsList, ...session }),
  'guests.end': defineRoute({ id: 'guests.end', method: 'POST', path: '/api/v1/orgs/:orgId/guests/end', params: OrgParams, body: EndGuestsBody, response: EndGuestsResult, ...session }),
  'guests.settings': defineRoute({ id: 'guests.settings', method: 'GET', path: '/api/v1/orgs/:orgId/guest-settings', params: OrgParams, response: GuestSettings, ...session }),
  'guests.updateSettings': defineRoute({ id: 'guests.updateSettings', method: 'PUT', path: '/api/v1/orgs/:orgId/guest-settings', params: OrgParams, body: UpdateGuestSettingsBody, response: GuestSettings, ...session }),
  'guest.invitations.lookup': defineRoute({ id: 'guest.invitations.lookup', method: 'POST', path: '/api/v1/guest-invitations/lookup', body: TokenBody, response: GuestInvitationLookup, auth: 'session', scope: 'user' }),
  'guest.invitations.accept': defineRoute({ id: 'guest.invitations.accept', method: 'POST', path: '/api/v1/guest-invitations/accept', body: TokenBody, response: GuestInvitationAccepted, auth: 'session', scope: 'user' }),
  'guest.orgs': defineRoute({ id: 'guest.orgs', method: 'GET', path: '/api/v1/me/guest-orgs', response: GuestOrgs, auth: 'session', scope: 'user' }),
  'guest.documents.list': defineRoute({ id: 'guest.documents.list', method: 'GET', path: '/api/v1/orgs/:orgId/guest/documents', params: OrgParams, response: GuestDocuments, ...session }),
  'guest.documents.get': defineRoute({ id: 'guest.documents.get', method: 'GET', path: DOCUMENT, params: DocumentParams, response: GuestDocumentDetail, ...session }),
  'guest.documents.approve': defineRoute({ id: 'guest.documents.approve', method: 'POST', path: `${DOCUMENT}/approve`, params: DocumentParams, body: GuestApproveBody, response: GuestDocumentDetail, ...session }),
  'guest.documents.withdrawApproval': defineRoute({ id: 'guest.documents.withdrawApproval', method: 'POST', path: `${DOCUMENT}/withdraw-approval`, params: DocumentParams, response: GuestDocumentDetail, ...session }),
  /** The file of evidence (LNK-4) that somebody gave them: only whether it is one of a project they are a guest of, unchanged. */
  'guest.evidence.check': defineRoute({ id: 'guest.evidence.check', method: 'GET', path: '/api/v1/orgs/:orgId/guest/evidence/check', params: OrgParams, query: EvidenceCheckQuery, response: EvidenceCheck, ...session }),
  'guest.documents.sendBack': defineRoute({ id: 'guest.documents.sendBack', method: 'POST', path: `${DOCUMENT}/send-back`, params: DocumentParams, body: GuestSendBackBody, response: GuestDocumentDetail, ...session }),
} as const
