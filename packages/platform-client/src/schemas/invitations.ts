/**
 * Invitations (PLT-04). An owner or admin invites an email address with a role; the answer holds `acceptUrl`
 * (`<PLATFORM_PUBLIC_URL>/invite#token=<token>`, the token after `#` so it never reaches a server log or a Referer).
 * The invited person signs in with that verified email, looks the invitation up and accepts it. Emails go out with
 * PLT-12; until then the inviter copies the link.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Email, Id, Page, PageQuery, Timestamp } from './common.ts'
import { InvitableRoleSchema } from './roles.ts'

/** 32 random bytes, base64url without padding. */
export const InvitationToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'is not an invitation token')

export const Invitation = z.strictObject({
  id: Id,
  email: z.string().max(320),
  role: InvitableRoleSchema,
  invitedBy: Id,
  createdAt: Timestamp,
  expiresAt: Timestamp,
  /** Past `expiresAt`: it can no longer be accepted (resend makes a new link). */
  expired: z.boolean(),
  /** In a list: its newest email did not go out, or came back. The link has to reach the person another way, or the address is wrong. */
  notArrived: z.literal(true).optional(),
})

export const InvitationParams = z.strictObject({ orgId: Id, invitationId: Id })

export const INVITATION_START_KINDS = ['spec', 'agent', 'document'] as const
export const INVITATION_START_LIMIT = { spec: 60, agent: 40, document: 20 } as const

/** A spec, an agent of Studio, or a document of a project that belongs to no spec, that the invited person sees first. */
export const InvitationStart = z.strictObject({ kind: z.enum(INVITATION_START_KINDS), id: Id })

export const CreateInvitationBody = z.strictObject({
  email: Email,
  role: InvitableRoleSchema,
  /** What they see first. With a spec or a document they get into its project too: to write there as an editor, to read as a viewer. In a browser session only. */
  start: InvitationStart.optional(),
  /** False: no email goes out, whoever invites sends the link. */
  sendEmail: z.boolean().optional(),
})

export const InvitationWithLink = z.strictObject({
  invitation: Invitation,
  /** Give it to the invited person; it is shown once (only the token's hash is stored). */
  acceptUrl: z.string().max(2600),
  /** Whether an email with the link goes out: not to an address that got three of them in a day, or whose mail came back. Absent from an older server. */
  emailed: z.boolean().optional(),
})

export const InvitationsPage = Page(Invitation)

/** What an invitation can start with: the specs and agents changed last. `place`: the name of the spec's or the document's project. `isPrivate`: only its members see that project. */
export const InvitationStarts = z.strictObject({
  items: z.array(z.strictObject({ ...InvitationStart.shape, name: z.string().max(200), place: z.string().max(200).nullable(), isPrivate: z.boolean() })).max(INVITATION_START_LIMIT.spec + INVITATION_START_LIMIT.agent + INVITATION_START_LIMIT.document + 1),
  /** What `document` of the query is among them: itself, or its spec; null when it cannot be shown to somebody new. Absent when it was not asked, and from an older server. */
  asked: InvitationStart.nullable().optional(),
})

/** An app of before knows no documents in the answer, so they are asked for. `document`: the one that was open when somebody pressed "Invite". */
export const InvitationStartsQuery = z.strictObject({ documents: z.literal('true').optional(), document: Id.optional() })

export const TokenBody = z.strictObject({ token: InvitationToken })

export const InvitationLookupResponse = z.strictObject({
  orgName: z.string().max(80),
  inviterName: z.string().max(200).nullable(),
  /** `owner`: the link of the first owner of an installation for one customer (CTL-10). Accepting it makes the organisation. */
  role: z.enum([...InvitableRoleSchema.options, 'owner']),
  expiresAt: Timestamp,
  /** The signed-in person's verified email is the invited one. */
  emailMatches: z.boolean(),
})

/** Who sent the link, as their email says it too: for whoever opens it before they sign in (QAL-1). Not to whom, nor what it opens. */
export const LinkSenderResponse = z.strictObject({
  orgName: z.string().max(80),
  inviterName: z.string().max(200).nullable(),
  /** CTL-10: the link makes whoever it is for the first owner of this installation. Absent for every other link. */
  isFirstOwner: z.literal(true).optional(),
})
export type LinkSender = z.infer<typeof LinkSenderResponse>

export const AcceptInvitationResponse = z.strictObject({
  orgId: Id,
  role: InvitationLookupResponse.shape.role,
})

export type InvitationSummary = z.infer<typeof Invitation>
export type InvitationStartRef = z.infer<typeof InvitationStart>
export type InvitationStartAnswer = z.infer<typeof InvitationStarts>
export type InvitationStartQuery = z.infer<typeof InvitationStartsQuery>
export type InvitationStartChoice = z.infer<typeof InvitationStarts>['items'][number]

const TOKEN_IN_ANSWER = 'the answer holds the invitation token, which is never stored'

export const INVITATION_ROUTES = {
  'orgs.invitations.create': defineRoute({
    id: 'orgs.invitations.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/invitations',
    params: z.strictObject({ orgId: Id }),
    body: CreateInvitationBody,
    response: InvitationWithLink,
    status: 201,
    auth: 'session_or_token',
    scopes: ['members:write'],
    scope: 'org',
    idempotency: { refuse: TOKEN_IN_ANSWER },
  }),
  'orgs.invitations.list': defineRoute({
    id: 'orgs.invitations.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/invitations',
    params: z.strictObject({ orgId: Id }),
    query: PageQuery,
    response: InvitationsPage,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.invitations.starts': defineRoute({
    id: 'orgs.invitations.starts',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/invitations/starts',
    params: z.strictObject({ orgId: Id }),
    query: InvitationStartsQuery,
    response: InvitationStarts,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.invitations.revoke': defineRoute({
    id: 'orgs.invitations.revoke',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/invitations/:invitationId',
    params: InvitationParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.invitations.resend': defineRoute({
    id: 'orgs.invitations.resend',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/invitations/:invitationId/resend',
    params: InvitationParams,
    response: InvitationWithLink,
    auth: 'session',
    scope: 'org',
    idempotency: { refuse: TOKEN_IN_ANSWER },
  }),
  'invitations.lookup': defineRoute({
    id: 'invitations.lookup',
    method: 'POST',
    path: '/api/v1/invitations/lookup',
    body: TokenBody,
    response: InvitationLookupResponse,
    auth: 'session',
    scope: 'user',
  }),
  /** Without a session: of an invitation, a guest's one, or a step of a setup that was handed over. 404 for any other token. */
  'invitations.sender': defineRoute({
    id: 'invitations.sender',
    method: 'POST',
    path: '/api/v1/invitations/sender',
    body: TokenBody,
    response: LinkSenderResponse,
    auth: 'public',
    scope: 'none',
  }),
  'invitations.accept': defineRoute({
    id: 'invitations.accept',
    method: 'POST',
    path: '/api/v1/invitations/accept',
    body: TokenBody,
    response: AcceptInvitationResponse,
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
} as const
