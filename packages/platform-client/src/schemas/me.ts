/**
 * The signed-in person (PLT-03): who they are, the CSRF token of cookie mode, and their sessions; their
 * organisations and the session's current organisation (PLT-04).
 */
import { AppLanguageSchema, MyLanguages } from './languages.ts'
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Slug, Timestamp } from './common.ts'
import { Org } from './orgs.ts'
import { GivenRights } from './own-roles.ts'
import { OrgRoleSchema } from './roles.ts'

/** So many of the URL names that an organisation had before are told. */
export const FORMER_SLUGS_MAX = 20

export const MembershipItem = z.strictObject({
  orgId: Id,
  slug: Slug,
  name: z.string().max(80),
  role: OrgRoleSchema,
  /** Present while an operator has suspended the organisation (OPS-13): its routes answer 403 `org_suspended`. */
  suspended: z.literal(true).optional(),
  /** Present on the person's personal space (ADR 0014): theirs alone, and they are its owner. */
  personal: z.literal(true).optional(),
  /** Present when an administrator lets the person approve in Studio, whatever their role (`STUDIO_APPROVER_ACTIONS`). */
  studioApprover: z.literal(true).optional(),
  /** Present when an administrator lets the person read the audit log, whatever their role (`AUDITOR_ACTIONS`). */
  auditor: z.literal(true).optional(),
  /** The rights that own roles of the organisation give the person on top of their role (CTL-3), by themselves or through a group. Absent: none. */
  rights: GivenRights.optional(),
  /** The URL names that the organisation had before, the last one first: a link with one of them leads to the same page. Absent: none. */
  formerSlugs: z.array(Slug).max(FORMER_SLUGS_MAX).optional(),
})

/** What a person mostly does. It decides what their home page shows first, and gives no rights. */
export const WORK_AREAS = ['product', 'engineering', 'operations', 'it'] as const
export const WorkAreaSchema = z.enum(WORK_AREAS)
export type WorkArea = z.infer<typeof WorkAreaSchema>

export const MeResponse = z.strictObject({
  user: z.strictObject({
    id: Id,
    email: z.string().max(320).nullable(),
    emailVerified: z.boolean(),
    displayName: z.string().max(200).nullable(),
    /** Null until they say. Older servers omit it. */
    workArea: WorkAreaSchema.nullable().optional(),
    /** RVW-4: their press on the change that a finding offers accepts it too, where they may. Older servers omit it. */
    acceptsAtOnce: z.boolean().optional(),
    /** CTL-12: the sign at the box where they write is there only near the end of their budget, not from the warning on. Older servers omit it. */
    quietUseSign: z.boolean().optional(),
  }),
  /** Send it as `X-CSRF-Token` on POST, PUT, PATCH and DELETE in cookie mode. New at every sign-in. */
  csrfToken: z.string().min(1).max(512),
  session: z.strictObject({
    id: Id,
    createdAt: Timestamp,
    /** When the session ends if it is not used before then (the idle limit, never past the absolute limit). */
    expiresAt: Timestamp,
  }),
  /** The person's organisations, by name (PLT-04), their personal space among them. */
  memberships: z.array(MembershipItem).max(1000),
  /** Navigation flags for the signed-in person's active memberships. Older servers omit these. */
  productFlags: z.record(Id, z.strictObject({
    'specs.enabled': z.boolean(),
    'studio.enabled': z.boolean(),
    'cloud.cowork.direct': z.boolean().optional(),
    'cloud.ai': z.boolean().optional(),
  })).optional(),
  /** EVR-5: the languages that count for them. Absent while `cloud.languages` is off for them, and from older servers. */
  languages: MyLanguages.optional(),
  /** The organisation this session last chose (`PUT /api/v1/me/current-org`), or null. */
  currentOrgId: Id.nullable(),
  /** They run the product (`PLATFORM_OPERATORS`): the menu has the page of the connections (specs-connection-tries.ts). Absent for everybody else. */
  operates: z.literal(true).optional(),
  /** This installation is for one organisation (CTL-10): nobody makes another one, or a personal space. Absent everywhere else. */
  isSingleOrg: z.literal(true).optional(),
})

/** The longest name a person may give themselves. */
export const DISPLAY_NAME_MAX_LENGTH = 80

/** A person's own name, as the people of their organisations see it: 1 to 80 characters after trimming, no control characters (bidirectional ones included). */
export const DisplayName = z
  .string()
  .max(200)
  .trim()
  .min(1)
  .max(DISPLAY_NAME_MAX_LENGTH)
  .regex(/^[^\p{Cc}]*$/u, 'must not contain control characters')
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** What to change: the name, the work area (null takes it back), whether offered changes are accepted at once, when the sign of the own use is there, the language of the app, or several of them. */
export const UpdateMeBody = z
  .strictObject({ displayName: DisplayName.optional(), workArea: WorkAreaSchema.nullable().optional(), acceptsAtOnce: z.boolean().optional(), quietUseSign: z.boolean().optional(), /** EVR-5: null takes the choice back. */ language: AppLanguageSchema.nullable().optional(), /** What the app takes from their browser. */ browserLanguage: AppLanguageSchema.optional() })
  .refine((body) => Object.values(body).some((value) => value !== undefined), { message: 'needs displayName, workArea, acceptsAtOnce, quietUseSign, language or browserLanguage' })
/** All of them as they are now. */
export const UpdateMeResponse = z.strictObject({ displayName: z.string().max(200).nullable(), workArea: WorkAreaSchema.nullable().optional(), acceptsAtOnce: z.boolean().optional(), quietUseSign: z.boolean().optional(), language: AppLanguageSchema.nullable().optional() })

export const CurrentOrgBody = z.strictObject({ orgId: Id })
export const CurrentOrgResponse = z.strictObject({ currentOrgId: Id })

export const PersonalSpaceResponse = z.strictObject({
  /** The person's personal space: the one they had, or the one this request made. */
  org: Org,
})

export const SessionItem = z.strictObject({
  id: Id,
  createdAt: Timestamp,
  lastSeenAt: Timestamp,
  userAgent: z.string().max(512).nullable(),
  /** The network the session was started from: a /24 for IPv4, a /48 for IPv6; never the full address. */
  ipPrefix: z.string().max(64).nullable(),
  /** The session of this request. */
  current: z.boolean(),
})

export const SessionsResponse = z.strictObject({
  /** The person's active sessions, most recently used first (at most 100). */
  items: z.array(SessionItem).max(100),
})

export const SessionParams = z.strictObject({ sessionId: Id })

export const RevokeOthersResponse = z.strictObject({
  /** How many other active sessions were ended. */
  revoked: z.number().int().min(0),
})

export const BrokenPageBody = z.strictObject({
  /** The page as the app calls it, such as `/o/:orgSlug/studio`. Never its address, which has names and ids in it. */
  page: z.string().regex(/^\/[A-Za-z0-9/:_*.-]{0,199}$/),
  /** The kind of the mistake, such as `TypeError`. Never its words: they can quote what stands on the page. */
  error: z.string().regex(/^[A-Za-z]{1,60}$/),
  /** The place in the files of the app, such as `StudioPage-BxK2.js:1:20345`, and up to two behind a `<` from where it was called. Null: the browser does not say it. */
  at: z.string().max(400).regex(/^[\w.-]+\.js:\d{1,7}:\d{1,9}(?: < [\w.-]+\.js:\d{1,7}:\d{1,9}){0,2}$/).nullable(),
  /** The version of the app that this browser has. */
  release: z.string().regex(/^[\w.+-]{1,80}$/).nullable(),
  /** False: the page still stands, and something in it did nothing. */
  isGone: z.boolean(),
})
/** Under which the log of the service has it. */
export const BrokenPageResponse = z.strictObject({ number: z.string().max(64) })

export type Me = z.infer<typeof MeResponse>
export type SessionListItem = z.infer<typeof SessionItem>
export type Membership = z.infer<typeof MembershipItem>

export const ME_ROUTES = {
  'me.get': defineRoute({
    id: 'me.get',
    method: 'GET',
    path: '/api/v1/me',
    response: MeResponse,
    auth: 'session',
    scope: 'user',
  }),
  /** The person's own name (ADR 0013: someone who signed up with their email address has none until they give it) and what they mostly do. */
  'me.update': defineRoute({
    id: 'me.update',
    method: 'PATCH',
    path: '/api/v1/me',
    body: UpdateMeBody,
    response: UpdateMeResponse,
    auth: 'session',
    scope: 'user',
  }),
  /** A page of the app broke in this person's browser: the log of the service gets a line without any words of the page. */
  'me.broken_page': defineRoute({
    id: 'me.broken_page',
    method: 'POST',
    path: '/api/v1/me/broken-page',
    body: BrokenPageBody,
    response: BrokenPageResponse,
    auth: 'session',
    scope: 'user',
  }),
  'me.sessions.list': defineRoute({
    id: 'me.sessions.list',
    method: 'GET',
    path: '/api/v1/me/sessions',
    response: SessionsResponse,
    auth: 'session',
    scope: 'user',
  }),
  'me.sessions.revoke': defineRoute({
    id: 'me.sessions.revoke',
    method: 'DELETE',
    path: '/api/v1/me/sessions/:sessionId',
    params: SessionParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'user',
  }),
  'me.sessions.revokeOthers': defineRoute({
    id: 'me.sessions.revokeOthers',
    method: 'POST',
    path: '/api/v1/me/sessions/revoke-others',
    response: RevokeOthersResponse,
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
  'me.currentOrg.set': defineRoute({
    id: 'me.currentOrg.set',
    method: 'PUT',
    path: '/api/v1/me/current-org',
    body: CurrentOrgBody,
    response: CurrentOrgResponse,
    auth: 'session',
    scope: 'user',
  }),
  /**
   * The person's personal space (ADR 0014): a space of their own, with nobody else in it. Answers the one they
   * have, and makes it when they have none, so asking twice makes one.
   */
  'me.personalSpace.create': defineRoute({
    id: 'me.personalSpace.create',
    method: 'POST',
    path: '/api/v1/me/personal-space',
    response: PersonalSpaceResponse,
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
} as const
