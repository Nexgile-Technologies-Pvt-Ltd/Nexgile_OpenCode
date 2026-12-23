/**
 * SRC-2 (#893): connections of an organisation to its document systems, and to its Jira (JSY-1, #1086), for Owners and
 * Admins (`knowledge.connect`):
 *
 * GET    /api/v1/orgs/:orgId/knowledge-connections                                specs.knowledgeConnections.list
 * POST   /api/v1/orgs/:orgId/knowledge-connections                                specs.knowledgeConnections.create
 * GET    /api/v1/orgs/:orgId/knowledge-connections/:connectionId                  specs.knowledgeConnections.get
 * PATCH  /api/v1/orgs/:orgId/knowledge-connections/:connectionId                  specs.knowledgeConnections.update
 * DELETE /api/v1/orgs/:orgId/knowledge-connections/:connectionId?copies=…         specs.knowledgeConnections.delete
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/check            specs.knowledgeConnections.check
 * PUT    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/credential       specs.knowledgeConnections.setCredential
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/pause            specs.knowledgeConnections.pause
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/resume           specs.knowledgeConnections.resume
 *
 * The customer registers the app or the service account and gives us its credential (docs/adr/0023). A credential goes
 * in and never comes out: no answer holds one. Creating a connection and changing its credential sign in first; what is
 * refused stores nothing and answers 400 `validation_failed` with `details: [{ path, message, reason }]`, `reason` a
 * word of `KNOWLEDGE_CONNECTION_PROBLEMS` (`rights` names what is missing). A credential that could do more than read is
 * stored only with `acceptExcessRights` (409 `conflict`, `reason: 'excess_rights'`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const KNOWLEDGE_CONNECTION_KINDS = ['sharepoint', 'confluence_cloud', 'confluence_datacenter', 'jira_cloud', 'jira_datacenter'] as const
export type KnowledgeConnectionKind = (typeof KNOWLEDGE_CONNECTION_KINDS)[number]
/** The kinds whose tickets are read (`schemas/trackers.ts`); the others hold documents. */
export const TRACKER_CONNECTION_KINDS = ['jira_cloud', 'jira_datacenter'] as const satisfies readonly KnowledgeConnectionKind[]
export type TrackerConnectionKind = (typeof TRACKER_CONNECTION_KINDS)[number]
export const isTrackerKind = (kind: KnowledgeConnectionKind): kind is TrackerConnectionKind => (TRACKER_CONNECTION_KINDS as readonly string[]).includes(kind)

/**
 * `ok`: the last check signed in and could read; `failing`: it could not (`lastErrorCode` says why); `expired`: the
 * credential's end date has passed; `paused`: a person paused it, and nothing is called.
 */
export const KNOWLEDGE_CONNECTION_STATES = ['ok', 'failing', 'expired', 'paused'] as const
export type KnowledgeConnectionState = (typeof KNOWLEDGE_CONNECTION_STATES)[number]

/**
 * What our code asks a customer's administrator for, and nothing else: the one list that the check compares with, the
 * form explains and the guides (`docs/specs/connect-sharepoint.md`, `connect-confluence.md`, `connect-jira.md`) name. A
 * call that needs another right adds it here, and the tests then ask for its sentence in the form and its row in the guide.
 *
 * SharePoint: application permissions of Microsoft Graph. Confluence Cloud and Jira Cloud: scopes of the service account's
 * token. A token of a Data Center has no scopes: it may do what its account may.
 */
export const KNOWLEDGE_CONNECTION_RIGHTS = {
  sharepoint: ['Sites.Selected'],
  confluence_cloud: ['read:space:confluence', 'read:page:confluence', 'read:folder:confluence', 'read:label:confluence', 'read:attachment:confluence'],
  confluence_datacenter: [],
  jira_cloud: ['read:jira-work', 'read:jira-user'],
  jira_datacenter: [],
} as const satisfies Record<KnowledgeConnectionKind, readonly string[]>
export type KnowledgeConnectionRight = (typeof KNOWLEDGE_CONNECTION_RIGHTS)[KnowledgeConnectionKind][number]
/** What the app or the account gets on each chosen place: a site's role, or a permission of a space or of a Jira project. */
export const KNOWLEDGE_CONNECTION_PLACE_RIGHTS = { sharepoint: 'read', confluence_cloud: 'View', confluence_datacenter: 'View', jira_cloud: 'Browse projects', jira_datacenter: 'Browse Projects' } as const satisfies Record<KnowledgeConnectionKind, string>
export type KnowledgeConnectionPlaceRight = (typeof KNOWLEDGE_CONNECTION_PLACE_RIGHTS)[KnowledgeConnectionKind]

export const KNOWLEDGE_CONNECTION_LIMITS = {
  perOrg: 20,
  /** Sites, spaces or Jira projects of one connection. */
  places: 50,
  nameChars: 100,
  addressChars: 1000,
  tenantChars: 253,
  secretChars: 2048,
  /** A certificate (with the ones that signed it) or a private key, PEM. */
  pemChars: 32_768,
} as const

/** Why a connection does not work, or why an input was refused. Open list: a client shows one it does not know in general words. */
export const KNOWLEDGE_CONNECTION_PROBLEMS = [
  // about the sign-in
  'tenant_unknown',
  'app_unknown',
  'credential_refused',
  'credential_expired',
  'certificate_unknown',
  'certificate_invalid',
  'key_invalid',
  'key_mismatch',
  'rights_missing',
  // about the chosen places
  'places_closed',
  'place_invalid',
  // about the address
  'address_invalid',
  'address_private',
  'address_unknown',
  'not_confluence',
  'version_too_old',
  'not_jira',
  'unreachable',
  'too_many_requests',
] as const
export type KnowledgeConnectionProblem = (typeof KNOWLEDGE_CONNECTION_PROBLEMS)[number]

const noControls = (s: string) => !/\p{Cc}/u.test(s)
const ConnectionName = z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.nameChars).refine(noControls, { message: 'must not contain control characters' })
const Printable = z.string().regex(/^[\x21-\x7e]+$/, 'printable characters without spaces')
const Secret = Printable.min(8).max(KNOWLEDGE_CONNECTION_LIMITS.secretChars)
const Pem = z.string().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.pemChars)
const Address = z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.addressChars)
/** A site's address (SharePoint), or the key or address of a space (Confluence) or a project (Jira), as a person gives it. */
const PlaceInput = z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.addressChars).refine(noControls, { message: 'must not contain control characters' })
const PlaceInputs = z.array(PlaceInput).max(KNOWLEDGE_CONNECTION_LIMITS.places)

/** The app's id in Entra ID. */
const ClientId = z.guid()
/** The tenant's id, or one of its domain names. */
const Tenant = z
  .string()
  .trim()
  .max(KNOWLEDGE_CONNECTION_LIMITS.tenantChars)
  .regex(/^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i, 'a tenant id or a domain name')

/** The app's secret, or its certificate with the private key (both PEM). */
export const SharePointCredential = z.union([z.strictObject({ secret: Secret }), z.strictObject({ certificate: Pem, privateKey: Pem })])
/** The service account's API token, for Confluence or Jira; with its email address, the token is sent as that account's password. */
export const ConfluenceCloudCredential = z.strictObject({ token: Secret, email: z.email().max(254).optional() })
/** A personal access token of the reading account. */
export const ConfluenceDataCenterCredential = z.strictObject({ token: Secret })

/** When the credential ends, where a person has to say it; a certificate says it itself. */
const ExpiresAt = Timestamp.nullable().optional()
/**
 * The person read what is too much and wants it all the same. Without it, a credential that could do more than read is
 * not stored: 409 `conflict` with `details: { reason: 'excess_rights', rights, places }`, the rights and the places it
 * could write to by name.
 */
const AcceptExcess = z.boolean().optional()

export const KnowledgeConnectionCreateBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sharepoint'), name: ConnectionName, tenant: Tenant, clientId: ClientId, credential: SharePointCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** `https://<site>.atlassian.net`. */
  z.strictObject({ kind: z.literal('confluence_cloud'), name: ConnectionName, address: Address, credential: ConfluenceCloudCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** The base address of the customer's own Confluence; a path is kept. */
  z.strictObject({ kind: z.literal('confluence_datacenter'), name: ConnectionName, address: Address, credential: ConfluenceDataCenterCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** `https://<site>.atlassian.net`. `places`: the only Jira projects that may be read; none: each one the account sees. */
  z.strictObject({ kind: z.literal('jira_cloud'), name: ConnectionName, address: Address, credential: ConfluenceCloudCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** The base address of the customer's own Jira; a path is kept. */
  z.strictObject({ kind: z.literal('jira_datacenter'), name: ConnectionName, address: Address, credential: ConfluenceDataCenterCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
])
export type KnowledgeConnectionCreateBody = z.infer<typeof KnowledgeConnectionCreateBody>

/** `places` replaces the whole list. The kind, the tenant and the address of a connection never change. */
export const KnowledgeConnectionUpdateBody = z
  .strictObject({ name: ConnectionName.optional(), places: PlaceInputs.optional() })
  .refine((b) => b.name !== undefined || b.places !== undefined, { message: 'must change something' })
export type KnowledgeConnectionUpdateBody = z.infer<typeof KnowledgeConnectionUpdateBody>

/** The new credential, of the connection's kind (another kind's shape answers 400). `clientId`: SharePoint, when the new credential is of another app. */
export const KnowledgeConnectionCredentialBody = z.strictObject({
  credential: z.union([SharePointCredential, ConfluenceCloudCredential]),
  clientId: ClientId.optional(),
  credentialExpiresAt: ExpiresAt,
  acceptExcessRights: AcceptExcess,
})
export type KnowledgeConnectionCredentialBody = z.infer<typeof KnowledgeConnectionCredentialBody>

export const KnowledgeConnectionPlace = z.strictObject({
  /** The site's address, or the key of the space or the Jira project. */
  ref: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.addressChars),
  /** Its name there; null until it was read once. */
  name: z.string().max(255).nullable(),
  /** Whether the last check could read it; `unknown` before the first. */
  access: z.enum(['read', 'none', 'unknown']),
  /** The last check found that the app or the account could also write there. */
  writable: z.boolean(),
})
export type KnowledgeConnectionPlace = z.infer<typeof KnowledgeConnectionPlace>

/** A right as the document system names it. */
const RightNames = z.array(z.string().max(100)).max(50)

const Word = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).max(60)

export const KnowledgeConnection = z.strictObject({
  id: Id,
  kind: z.enum(KNOWLEDGE_CONNECTION_KINDS),
  name: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.nameChars),
  state: z.enum(KNOWLEDGE_CONNECTION_STATES),
  /** SharePoint. */
  tenant: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.tenantChars).nullable(),
  clientId: z.string().max(36).nullable(),
  /** Confluence and Jira: the base address. */
  address: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.addressChars).nullable(),
  /** What kind of credential is stored. Never the credential. */
  credential: z.enum(['secret', 'certificate', 'token']),
  credentialExpiresAt: Timestamp.nullable(),
  places: z.array(KnowledgeConnectionPlace).max(KNOWLEDGE_CONNECTION_LIMITS.places),
  /** What the last check found of `KNOWLEDGE_CONNECTION_RIGHTS` missing, and what the credential may do besides them. */
  missingRights: RightNames,
  excessRights: RightNames,
  lastCheckedAt: Timestamp.nullable(),
  /** One of `KNOWLEDGE_CONNECTION_PROBLEMS`; null while the last check found nothing wrong with the connection itself. */
  lastErrorCode: Word.nullable(),
  /** The sources that read through it, and how many files they hold here; for Jira, the projects and their tickets. */
  sourceCount: z.number().int().min(0),
  fileCount: z.number().int().min(0),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type KnowledgeConnection = z.infer<typeof KnowledgeConnection>

export const KnowledgeConnectionList = z.strictObject({ connections: z.array(KnowledgeConnection).max(KNOWLEDGE_CONNECTION_LIMITS.perOrg) })
export type KnowledgeConnectionList = z.infer<typeof KnowledgeConnectionList>
export const KnowledgeConnectionResult = z.strictObject({ connection: KnowledgeConnection })
export type KnowledgeConnectionResult = z.infer<typeof KnowledgeConnectionResult>

/** `keep`: the copied files stay, readable, without a connection; `delete`: they go, with their versions and bytes. */
export const KnowledgeConnectionDeleteQuery = z.strictObject({ copies: z.enum(['keep', 'delete']) })
export type KnowledgeConnectionDeleteQuery = z.infer<typeof KnowledgeConnectionDeleteQuery>

const OrgParams = z.strictObject({ orgId: Id })
const ConnectionParams = z.strictObject({ orgId: Id, connectionId: Id })
const BASE = '/api/v1/orgs/:orgId/knowledge-connections'
const session = { auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_CONNECTION_ROUTES = {
  'specs.knowledgeConnections.list': defineRoute({ id: 'specs.knowledgeConnections.list', method: 'GET', path: BASE, params: OrgParams, response: KnowledgeConnectionList, ...session }),
  'specs.knowledgeConnections.create': defineRoute({
    id: 'specs.knowledgeConnections.create',
    method: 'POST',
    path: BASE,
    params: OrgParams,
    body: KnowledgeConnectionCreateBody,
    response: KnowledgeConnectionResult,
    status: 201,
    idempotency: 'supported',
    ...session,
  }),
  'specs.knowledgeConnections.get': defineRoute({ id: 'specs.knowledgeConnections.get', method: 'GET', path: `${BASE}/:connectionId`, params: ConnectionParams, response: KnowledgeConnectionResult, ...session }),
  'specs.knowledgeConnections.update': defineRoute({
    id: 'specs.knowledgeConnections.update',
    method: 'PATCH',
    path: `${BASE}/:connectionId`,
    params: ConnectionParams,
    body: KnowledgeConnectionUpdateBody,
    response: KnowledgeConnectionResult,
    ...session,
  }),
  'specs.knowledgeConnections.delete': defineRoute({
    id: 'specs.knowledgeConnections.delete',
    method: 'DELETE',
    path: `${BASE}/:connectionId`,
    params: ConnectionParams,
    query: KnowledgeConnectionDeleteQuery,
    response: z.undefined(),
    status: 204,
    ...session,
  }),
  'specs.knowledgeConnections.check': defineRoute({
    id: 'specs.knowledgeConnections.check',
    method: 'POST',
    path: `${BASE}/:connectionId/check`,
    params: ConnectionParams,
    response: KnowledgeConnectionResult,
    ...session,
  }),
  'specs.knowledgeConnections.setCredential': defineRoute({
    id: 'specs.knowledgeConnections.setCredential',
    method: 'PUT',
    path: `${BASE}/:connectionId/credential`,
    params: ConnectionParams,
    body: KnowledgeConnectionCredentialBody,
    response: KnowledgeConnectionResult,
    ...session,
  }),
  'specs.knowledgeConnections.pause': defineRoute({
    id: 'specs.knowledgeConnections.pause',
    method: 'POST',
    path: `${BASE}/:connectionId/pause`,
    params: ConnectionParams,
    response: KnowledgeConnectionResult,
    ...session,
  }),
  'specs.knowledgeConnections.resume': defineRoute({
    id: 'specs.knowledgeConnections.resume',
    method: 'POST',
    path: `${BASE}/:connectionId/resume`,
    params: ConnectionParams,
    response: KnowledgeConnectionResult,
    ...session,
  }),
} as const
