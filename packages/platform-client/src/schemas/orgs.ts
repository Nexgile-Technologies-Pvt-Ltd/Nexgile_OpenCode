/**
 * Organisations (PLT-04): create, list, read, rename, the egress allow list, delete and ownership transfer.
 * Members are in `members.ts`, invitations in `invitations.ts`. docs/cloud/organisations-and-roles.md has the rules.
 *
 * A person's personal space (ADR 0014) is an organisation marked `personal: true`: theirs alone, made by
 * `me.personalSpace.create` (`me.ts`), never by `orgs.create`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Slug, Timestamp } from './common.ts'
import { PersonalDataSettings, PersonalDataSettingsBody } from './personal-data.ts'
import { OrgRoleSchema } from './roles.ts'
import { AgentHelpersSettings } from './specs-agent-chat-helpers.ts'
import { OrgLanguage, SetOrgLanguage } from './languages.ts'
import { TimeZone } from './workspaces.ts'

/** Slugs that are never given to an organisation (they name parts of the product). */
export const RESERVED_SLUGS = ['api', 'admin', 'www', 'app', 'auth', 'static', 'docs', 'status', 'nexgile'] as const

/** An organisation's name as people see it: 1 to 80 characters after trimming, no control characters (bidirectional ones included). */
export const OrgName = z
  .string()
  .max(200)
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]*$/u, 'must not contain control characters')
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** A slug a person may choose: PLT-13's `Slug`, and not one of `RESERVED_SLUGS`. */
export const OrgSlug = Slug.refine((s) => !(RESERVED_SLUGS as readonly string[]).includes(s), { message: 'this slug is reserved' })

/** The name a personal space is stored with. Clients show their own word for it in the person's language. */
export const PERSONAL_SPACE_NAME = 'Personal'

/** Present on a person's personal space (ADR 0014), absent on a team's organisation. */
const Personal = z.literal(true).optional()

export const Org = z.strictObject({
  id: Id,
  slug: Slug,
  name: z.string().max(80),
  createdAt: Timestamp,
  personal: Personal,
})

export const OrgParams = z.strictObject({ orgId: Id })

export const CreateOrgBody = z.strictObject({ name: OrgName, slug: OrgSlug })
export const OrgResponse = z.strictObject({ org: Org })

export const OrgListItem = z.strictObject({
  id: Id,
  slug: Slug,
  name: z.string().max(80),
  createdAt: Timestamp,
  /** The caller's role in it. */
  role: OrgRoleSchema,
  personal: Personal,
})
export const OrgListResponse = z.strictObject({
  /** The caller's organisations, by name (their personal space among them, marked `personal`). */
  items: z.array(OrgListItem).max(1000),
})

export const OrgDetailResponse = z.strictObject({
  org: Org,
  myRole: OrgRoleSchema,
  memberCount: z.number().int().min(1),
})

export const UpdateOrgBody = z
  .strictObject({ name: OrgName.optional(), slug: OrgSlug.optional() })
  .refine((b) => b.name !== undefined || b.slug !== undefined, { message: 'give name, slug or both' })

/** Hosts in the egress allow list: at most this many entries. */
export const EGRESS_MAX_HOSTS = 200

/**
 * One entry of the egress allow list: an exact lower-case host name (`api.example.com`) or `*.` followed by one
 * (`*.example.com`); at most 253 characters, no scheme, port, path or IP address.
 */
export const EgressHost = z
  .string()
  .max(253)
  .regex(/^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'must be a lower-case host name such as api.example.com, or *.example.com')

export const EgressSettings = z.strictObject({
  /** Extra hosts the organisation's workspaces may reach through the egress gateway (RUN-09), without duplicates. */
  allowedHosts: z.array(EgressHost).max(EGRESS_MAX_HOSTS),
})

/** A change of the list. */
export const EgressSettingsChange = EgressSettings.extend({
  /**
   * The list the change was made from. When it is no longer the stored one, nothing changes: 409 `conflict` with
   * `details: { reason: 'list_changed', allowedHosts }`, the list as it is now. Left out, the new list always replaces it.
   */
  expectedHosts: z.array(z.string().max(253)).max(EGRESS_MAX_HOSTS).optional(),
})

/**
 * AGT-8: whether the Specs agent of the organisation's Ask the agent chats may search the web (on in a new
 * organisation; owners and admins turn it off).
 */
export const SpecsWebSearchSettings = z.strictObject({ enabled: z.boolean() })
export type SpecsWebSearchSettings = z.infer<typeof SpecsWebSearchSettings>

/** CWK-1: whether Cowork workspaces know the spec projects of their repositories by themselves (on in a new organisation). */
export const CoworkSpecsSettings = z.strictObject({ enabled: z.boolean() })
export type CoworkSpecsSettings = z.infer<typeof CoworkSpecsSettings>

/** DRD-8: whether the organisation's agent may look at the pictures in knowledge files to describe them (off in a new organisation). */
export const DescribePicturesSettings = z.strictObject({ enabled: z.boolean() })
export type DescribePicturesSettings = z.infer<typeof DescribePicturesSettings>

/** TRC-4: the time zone whose calendar decides which day it is for the organisation; null: nobody chose one, and it is UTC. */
export const OrgTimeZone = z.strictObject({ timeZone: TimeZone.nullable() })
export type OrgTimeZone = z.infer<typeof OrgTimeZone>

/**
 * SHW-8: the largest file that a person of the organisation may put into a workspace from a browser, in MiB; `mb` null: what this installation allows
 * (`mostMb`), which is also the most that can be chosen. One that is larger, because the installation was made to allow less, counts as `mostMb`.
 */
export const OrgFileLimit = z.strictObject({ mb: z.int().min(1).nullable(), mostMb: z.int().min(1) })
export type OrgFileLimit = z.infer<typeof OrgFileLimit>
/** `was`: what the page showed when the person changed it; 409 `changed_elsewhere` when it is something else now. */
export const SetOrgFileLimitBody = z.strictObject({ mb: OrgFileLimit.shape.mb, was: OrgFileLimit.shape.mb })
export type SetOrgFileLimitBody = z.infer<typeof SetOrgFileLimitBody>
/** What counts now, in bytes. */
export const fileLimitBytes = ({ mb, mostMb }: OrgFileLimit): number => Math.min(mb ?? mostMb, mostMb) * 1024 * 1024

/** DRD-9: whether a knowledge file with a line that looks like a secret is refused, instead of read without that line (off in a new organisation). */
export const RefuseSecretFilesSettings = z.strictObject({ enabled: z.boolean() })
export type RefuseSecretFilesSettings = z.infer<typeof RefuseSecretFilesSettings>

/** DRD-14: whether the recording of a meeting is kept beside its transcript, instead of deleted once that is there (off in a new organisation). */
export const KeepRecordingsSettings = z.strictObject({ enabled: z.boolean() })
export type KeepRecordingsSettings = z.infer<typeof KeepRecordingsSettings>

/** BIG-3: whether the pages of a spec that the agent wrote are accepted one by one, and never many with one press (off in a new organisation). */
export const AcceptOneByOneSettings = z.strictObject({ enabled: z.boolean() })
export type AcceptOneByOneSettings = z.infer<typeof AcceptOneByOneSettings>

/** OLD-8: whether the owners may bring the data of real people into tests; no until one of them says so (docs/specs/test-data.md). */
export const RealTestDataSettings = z.strictObject({ enabled: z.boolean() })
export type RealTestDataSettings = z.infer<typeof RealTestDataSettings>

export const DeleteOrgBody = z.strictObject({
  /** The organisation's slug, typed again by the person to confirm. */
  confirmSlug: z.string().min(1).max(40),
})
export const DeleteOrgResponse = z.strictObject({
  deletedAt: Timestamp,
  /** The deletion request (OPS-07): its tombstone stays after the organisation's data is gone. */
  requestId: Id,
  /** Until then an owner can restore the organisation (`POST /api/v1/orgs/:orgId/restore`); after it, its data goes. */
  hardDeleteAfter: Timestamp,
})

export const TransferOrgBody = z.strictObject({ toUserId: Id })
export const TransferOrgResponse = z.strictObject({
  /** The new owner. */
  ownerUserId: Id,
  /** The previous owner, now an admin. */
  previousOwnerUserId: Id,
})

export type OrgSummary = z.infer<typeof Org>
export type OrgListEntry = z.infer<typeof OrgListItem>

export const ORG_ROUTES = {
  'orgs.create': defineRoute({
    id: 'orgs.create',
    method: 'POST',
    path: '/api/v1/orgs',
    body: CreateOrgBody,
    response: OrgResponse,
    status: 201,
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
  'orgs.list': defineRoute({
    id: 'orgs.list',
    method: 'GET',
    path: '/api/v1/orgs',
    response: OrgListResponse,
    auth: 'session_or_token',
    scopes: ['org:read'],
    scope: 'user',
  }),
  'orgs.get': defineRoute({
    id: 'orgs.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId',
    params: OrgParams,
    response: OrgDetailResponse,
    auth: 'session_or_token',
    scopes: ['org:read'],
    scope: 'org',
  }),
  'orgs.update': defineRoute({
    id: 'orgs.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId',
    params: OrgParams,
    body: UpdateOrgBody,
    response: OrgResponse,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.egress.get': defineRoute({
    id: 'orgs.egress.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/egress',
    params: OrgParams,
    response: EgressSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.egress.set': defineRoute({
    id: 'orgs.egress.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/egress',
    params: OrgParams,
    body: EgressSettingsChange,
    response: EgressSettings,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'orgs.specsWebSearch.get': defineRoute({
    id: 'orgs.specsWebSearch.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/specs-web-search',
    params: OrgParams,
    response: SpecsWebSearchSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.specsWebSearch.set': defineRoute({
    id: 'orgs.specsWebSearch.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/specs-web-search',
    params: OrgParams,
    body: SpecsWebSearchSettings,
    response: SpecsWebSearchSettings,
    auth: 'session',
    scope: 'org',
  }),
  /** LIV-3: how many helpers an answer of the Specs agent may have at work at the same time. */
  'orgs.agentHelpers.get': defineRoute({
    id: 'orgs.agentHelpers.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/agent-helpers',
    params: OrgParams,
    response: AgentHelpersSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.agentHelpers.set': defineRoute({
    id: 'orgs.agentHelpers.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/agent-helpers',
    params: OrgParams,
    body: AgentHelpersSettings,
    response: AgentHelpersSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.coworkSpecs.get': defineRoute({
    id: 'orgs.coworkSpecs.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/cowork-specs',
    params: OrgParams,
    response: CoworkSpecsSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.coworkSpecs.set': defineRoute({
    id: 'orgs.coworkSpecs.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/cowork-specs',
    params: OrgParams,
    body: CoworkSpecsSettings,
    response: CoworkSpecsSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.describePictures.get': defineRoute({
    id: 'orgs.describePictures.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/describe-pictures',
    params: OrgParams,
    response: DescribePicturesSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.describePictures.set': defineRoute({
    id: 'orgs.describePictures.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/describe-pictures',
    params: OrgParams,
    body: DescribePicturesSettings,
    response: DescribePicturesSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.timeZone.get': defineRoute({
    id: 'orgs.timeZone.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/time-zone',
    params: OrgParams,
    response: OrgTimeZone,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.timeZone.set': defineRoute({
    id: 'orgs.timeZone.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/time-zone',
    params: OrgParams,
    body: OrgTimeZone,
    response: OrgTimeZone,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.language.get': defineRoute({
    id: 'orgs.language.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/language',
    params: OrgParams,
    response: OrgLanguage,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.language.set': defineRoute({
    id: 'orgs.language.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/language',
    params: OrgParams,
    body: SetOrgLanguage,
    response: OrgLanguage,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'orgs.fileLimit.get': defineRoute({
    id: 'orgs.fileLimit.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/file-limit',
    params: OrgParams,
    response: OrgFileLimit,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.fileLimit.set': defineRoute({
    id: 'orgs.fileLimit.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/file-limit',
    params: OrgParams,
    body: SetOrgFileLimitBody,
    response: OrgFileLimit,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'orgs.refuseSecretFiles.get': defineRoute({
    id: 'orgs.refuseSecretFiles.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/refuse-secret-files',
    params: OrgParams,
    response: RefuseSecretFilesSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.refuseSecretFiles.set': defineRoute({
    id: 'orgs.refuseSecretFiles.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/refuse-secret-files',
    params: OrgParams,
    body: RefuseSecretFilesSettings,
    response: RefuseSecretFilesSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.acceptOneByOne.get': defineRoute({
    id: 'orgs.acceptOneByOne.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/accept-one-by-one',
    params: OrgParams,
    response: AcceptOneByOneSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.acceptOneByOne.set': defineRoute({
    id: 'orgs.acceptOneByOne.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/accept-one-by-one',
    params: OrgParams,
    body: AcceptOneByOneSettings,
    response: AcceptOneByOneSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.keepRecordings.get': defineRoute({
    id: 'orgs.keepRecordings.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/keep-recordings',
    params: OrgParams,
    response: KeepRecordingsSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.keepRecordings.set': defineRoute({
    id: 'orgs.keepRecordings.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/keep-recordings',
    params: OrgParams,
    body: KeepRecordingsSettings,
    response: KeepRecordingsSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.realTestData.get': defineRoute({
    id: 'orgs.realTestData.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/real-test-data',
    params: OrgParams,
    response: RealTestDataSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.realTestData.set': defineRoute({
    id: 'orgs.realTestData.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/real-test-data',
    params: OrgParams,
    body: RealTestDataSettings,
    response: RealTestDataSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.personalData.get': defineRoute({
    id: 'orgs.personalData.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/personal-data',
    params: OrgParams,
    response: PersonalDataSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.personalData.set': defineRoute({
    id: 'orgs.personalData.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/personal-data',
    params: OrgParams,
    body: PersonalDataSettingsBody,
    response: PersonalDataSettings,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'orgs.delete': defineRoute({
    id: 'orgs.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId',
    params: OrgParams,
    body: DeleteOrgBody,
    response: DeleteOrgResponse,
    status: 202,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.transfer': defineRoute({
    id: 'orgs.transfer',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/transfer',
    params: OrgParams,
    body: TransferOrgBody,
    response: TransferOrgResponse,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
