/**
 * SRC-2 (#893): connections of an organisation to its document systems (Google Drive and Notion with SRC-12, #915), to its Jira (JSY-1,
 * #1086), Azure DevOps Boards (JSY-4, #1093), GitHub Issues, GitLab Issues or Linear (DOR-8, #2313), to Figma (DSI-5, #1099), to a relay in its own network (SRC-10, #913) and
 * to Slack or Microsoft Teams (SRC-13, #916), to where people have their meetings (KNW-6, #1945), or to any other system that has an MCP
 * server, for Owners and Admins (`knowledge.connect`):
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
 * GET    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/places           specs.knowledgeConnections.places
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/places           specs.knowledgeConnections.findPlace
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/sources          specs.knowledgeConnections.createSource (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/choice                   specs.knowledgeConnections.choice
 * GET    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/preview                  specs.knowledgeConnections.preview
 * POST   /api/v1/orgs/:orgId/knowledge-sources/:sourceId/preview                  specs.knowledgeConnections.recount
 * DELETE /api/v1/orgs/:orgId/knowledge-sources/:sourceId/preview                  specs.knowledgeConnections.discard
 * POST   /api/v1/orgs/:orgId/knowledge-sources/:sourceId/start                    specs.knowledgeConnections.start
 * GET    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/readers                  specs.knowledgeConnections.readers.get
 * PUT    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/readers                  specs.knowledgeConnections.readers.set
 * GET    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/closed-files             specs.knowledgeConnections.closedFiles
 * GET    /api/v1/orgs/:orgId/knowledge-unread-files                              specs.knowledgeConnections.unreadFiles
 * GET    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/states           specs.knowledgeConnections.states.get
 * PUT    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/states           specs.knowledgeConnections.states.set
 * PUT    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/validity         specs.knowledgeConnections.validity.set
 * PUT    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/owner            specs.knowledgeConnections.owner.set
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/pairing-code     specs.knowledgeConnections.pairingCode
 *
 * The customer registers the app or the service account and gives us its credential (docs/adr/0023). A credential goes
 * in and never comes out: no answer holds one. Creating a connection and changing its credential sign in first; what is
 * refused stores nothing and answers 400 `validation_failed` with `details: [{ path, message, reason }]`, `reason` a
 * word of `KNOWLEDGE_CONNECTION_PROBLEMS` (`rights` names what is missing). A credential that could do more than read is
 * stored only with `acceptExcessRights` (409 `conflict`, `reason: 'excess_rights'`).
 *
 * SRC-4.2 (#902): choosing what a source of a connection reads. `places` finds it, `createSource` counts what is there
 * without copying anything (the source is a `preview` until then, and gone after a day), `preview` tells the numbers, and
 * `start` begins the copying. The rollout flag `specs.knowledge_connected_sources` gates finding, counting and starting.
 * SRC-3.2 (#899): in SharePoint a person browses from the sites of the connection down to a library or a folder, and
 * `findPlace` adds a site by its address. They can leave files out (`filters`). `recount` counts a source that is copied
 * already with other filters; the ones it has stay in force until `start`.
 *
 * SRC-6 (#908): who may read what a source copies. `start` takes the rule (`source` when it says none), `readers.set` changes it
 * for the files that are here too, and `closedFiles` names the files that nobody may read, because their permissions are not
 * known: their names and nothing else of them.
 *
 * SRC-10 (#913): a connection of the kind `relay` has no address and no credential here. It is made with a name, `pairingCode` gives
 * the one-time code that the customer's administrator types on the relay, and `relay` of the connection says how it does. What the
 * relay and platform-api say to each other is `schemas/relay.ts`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, PageQuery, Timestamp } from './common.ts'
import { ENTRA_LIMITS, EntraClientId as ClientId, EntraPem as Pem, EntraSecret as Secret, EntraTenant as Tenant } from './entra.ts'
import {
  KNOWLEDGE_CONTENT_TYPES,
  KNOWLEDGE_EXTERNAL_ID_MAX_CHARS,
  KNOWLEDGE_NAME_MAX_CHARS,
  KNOWLEDGE_READERS_MAX_PEOPLE,
  KNOWLEDGE_ORIGINALS,
  KNOWLEDGE_READERS_RULES,
  KNOWLEDGE_SOURCE_NAME_MAX_CHARS,
  KNOWLEDGE_SOURCE_URL_MAX_CHARS,
  KnowledgeContentTypeSchema,
  KnowledgeReadersBody,
  KnowledgeSourceName,
  KnowledgeSourceResult,
} from './specs-knowledge.ts'
import { MEETING_CONNECTION_KINDS } from './knowledge-file-meeting.ts'
import { KNOWLEDGE_STATE_WORD_MAX_CHARS } from './knowledge-states.ts'
import { RELAY_CODE, RELAY_SOURCE_KINDS, RelayGitHost, RelaySourceRef, RelayTracker } from './relay.ts'

export const KNOWLEDGE_CONNECTION_KINDS = ['sharepoint', 'google_drive', 'confluence_cloud', 'confluence_datacenter', 'notion', 'relay', 'jira_cloud', 'jira_datacenter', 'azure_devops', 'github_issues', 'gitlab_issues', 'linear', 'figma', 'slack', 'teams', 'mcp', 'teams_meetings', 'zoom_meetings', 'google_meet'] as const
export type KnowledgeConnectionKind = (typeof KNOWLEDGE_CONNECTION_KINDS)[number]
/** The kinds whose tickets are read (`schemas/specs-trackers.ts`). `figma` holds designs (`schemas/specs-figma.ts`), the others documents. */
export const TRACKER_CONNECTION_KINDS = ['jira_cloud', 'jira_datacenter', 'azure_devops', 'github_issues', 'gitlab_issues', 'linear'] as const satisfies readonly KnowledgeConnectionKind[]
export type TrackerConnectionKind = (typeof TRACKER_CONNECTION_KINDS)[number]
export const isTrackerKind = (kind: KnowledgeConnectionKind): kind is TrackerConnectionKind => (TRACKER_CONNECTION_KINDS as readonly string[]).includes(kind)
/** SRC-13: the chats that people save a thread from (`schemas/knowledge-threads.ts`). Nothing in them is chosen here: a thread comes when somebody sends it. */
export const CHAT_CONNECTION_KINDS = ['slack', 'teams'] as const satisfies readonly KnowledgeConnectionKind[]
export type ChatConnectionKind = (typeof CHAT_CONNECTION_KINDS)[number]
export const isChatKind = (kind: string): kind is ChatConnectionKind => (CHAT_CONNECTION_KINDS as readonly string[]).includes(kind)

/**
 * `ok`: the last check signed in and could read; `failing`: it could not (`lastErrorCode` says why); `expired`: the
 * credential's end date has passed; `paused`: a person paused it, and nothing is called.
 */
export const KNOWLEDGE_CONNECTION_STATES = ['ok', 'failing', 'expired', 'paused'] as const
export type KnowledgeConnectionState = (typeof KNOWLEDGE_CONNECTION_STATES)[number]

/**
 * What our code asks a customer's administrator for, and nothing else: the one list that the check compares with, the
 * form explains and the guides (`docs/specs/connect-sharepoint.md`, `connect-google-drive.md`, `connect-confluence.md`,
 * `connect-notion.md`, `connect-jira.md`, `connect-azure-boards.md`, `connect-github-issues.md`,
 * `connect-gitlab-issues.md`, `connect-linear.md`, `connect-figma.md`, `connect-slack.md`, `connect-teams.md`, `connect-teams-meetings.md`,
 * `connect-zoom.md`, `connect-google-meet.md`) name. A call that needs another right adds it here, and the tests then ask for its
 * sentence in the form and its row in the guide.
 *
 * SharePoint: application permissions of Microsoft Graph. Google Drive: the scope that our sign-in asks for. Notion: a
 * capability of the connection, as its settings name it. Confluence Cloud, Jira Cloud and Figma: scopes of the account's token. A token of a Data Center has no scopes: it may do what its
 * account may. Azure DevOps: scopes of a personal access token; an app has none there and may do what it may in its projects. A relay
 * is asked for nothing: the customer's own file on it says what it reads, and with which account. Nor is an MCP server, whose rights
 * have no common names: what it offers are tools, and each says by itself whether it only reads.
 * GitHub: permissions of a fine-grained token, with the access that each needs, as GitHub's page names them. GitLab: a scope of an access token.
 * Linear: a scope of the app that the customer made there; of a person's own key nobody is told what it may do.
 * Slack: scopes of the app's bot token. Microsoft Teams: rights that each team gives the app when somebody adds it there.
 * The meetings of Teams, Zoom and Google Meet: what each person is asked for when they sign in; the app sees nothing of anybody else.
 */
export const KNOWLEDGE_CONNECTION_RIGHTS = {
  sharepoint: ['Sites.Selected'],
  google_drive: ['https://www.googleapis.com/auth/drive.readonly'],
  confluence_cloud: ['read:space:confluence', 'read:page:confluence', 'read:folder:confluence', 'read:label:confluence', 'read:attachment:confluence'],
  confluence_datacenter: [],
  notion: ['Read content'],
  relay: [],
  jira_cloud: ['read:jira-work', 'read:jira-user'],
  jira_datacenter: [],
  azure_devops: ['vso.project', 'vso.work'],
  github_issues: ['Metadata: Read-only', 'Issues: Read-only'],
  gitlab_issues: ['read_api'],
  linear: ['read'],
  figma: ['file_content:read', 'file_metadata:read'],
  slack: ['commands', 'channels:history', 'groups:history', 'users:read', 'users:read.email'],
  teams: ['ChannelMessage.Read.Group', 'ChannelMember.Read.Group', 'ChannelSettings.Read.Group'],
  mcp: [],
  teams_meetings: ['Calendars.ReadBasic', 'OnlineMeetings.Read', 'OnlineMeetingTranscript.Read.All', 'offline_access'],
  zoom_meetings: ['cloud_recording:read:list_user_recordings', 'meeting:read:list_past_participants'],
  google_meet: ['https://www.googleapis.com/auth/meetings.space.readonly', 'https://www.googleapis.com/auth/calendar.events.owned.readonly'],
} as const satisfies Record<KnowledgeConnectionKind, readonly string[]>
export type KnowledgeConnectionRight = (typeof KNOWLEDGE_CONNECTION_RIGHTS)[KnowledgeConnectionKind][number]
/** What the app or the account gets on each chosen place: a role on a site or a shared drive, a page's connection in Notion, a permission of a space, of a Jira project or of a file in Figma, a group of a project in Azure DevOps, the repositories that a token of GitHub was given, a role in a project of GitLab, the teams that an app of Linear may see, or the app in a channel of Slack or in a team. */
export const KNOWLEDGE_CONNECTION_PLACE_RIGHTS = { sharepoint: 'read', google_drive: 'Viewer', confluence_cloud: 'View', confluence_datacenter: 'View', notion: 'Connections', relay: null, jira_cloud: 'Browse projects', jira_datacenter: 'Browse Projects', azure_devops: 'Readers', github_issues: 'Repository access', gitlab_issues: 'Reporter', linear: 'Team access', figma: 'can view', slack: 'Agents & apps', teams: 'Apps', mcp: null, teams_meetings: null, zoom_meetings: null, google_meet: null } as const satisfies Record<KnowledgeConnectionKind, string | null>
export type KnowledgeConnectionPlaceRight = NonNullable<(typeof KNOWLEDGE_CONNECTION_PLACE_RIGHTS)[KnowledgeConnectionKind]>

/**
 * SRC-6.3: what is needed besides to copy who may open each file. A connection without it works: its files are closed until a
 * person says who reads them. SharePoint's `Sites.Selected` here is the one of the API "SharePoint", which has the same name.
 */
export const KNOWLEDGE_READER_RIGHTS = {
  sharepoint: ['GroupMember.ReadBasic.All', 'User.ReadBasic.All'],
  // an API that is turned on in the account's project, and an admin role of the account in Google Workspace
  google_drive: ['Admin SDK API', 'Groups Reader'],
  confluence_cloud: ['read:space.permission:confluence', 'read:group:confluence', 'read:user:confluence'],
  confluence_datacenter: [],
  // `KNOWLEDGE_KINDS_WITHOUT_READERS`
  notion: [],
  relay: [],
  jira_cloud: [],
  jira_datacenter: [],
  azure_devops: [],
  github_issues: [],
  gitlab_issues: [],
  linear: [],
  figma: [],
  slack: ['channels:read', 'groups:read'],
  // who saves a thread is looked up among the people of its channel, so nothing works without that right
  teams: [],
  mcp: [],
  // whoever is in the project reads a meeting there: its person chose the project, and said that everybody in it knows
  teams_meetings: [],
  zoom_meetings: [],
  google_meet: [],
} as const satisfies Record<KnowledgeConnectionKind, readonly string[]>
export type KnowledgeReaderRight = (typeof KNOWLEDGE_READER_RIGHTS)[KnowledgeConnectionKind][number]
/** In place of `KNOWLEDGE_CONNECTION_PLACE_RIGHTS`: a weaker role is not told who else may open a file. Null: the same is enough. */
export const KNOWLEDGE_READER_PLACE_RIGHTS = { sharepoint: 'fullcontrol', google_drive: 'Contributor', confluence_cloud: null, confluence_datacenter: 'Confluence Administrator', notion: null, relay: null, jira_cloud: null, jira_datacenter: null, azure_devops: null, github_issues: null, gitlab_issues: null, linear: null, figma: null, slack: null, teams: null, mcp: null, teams_meetings: null, zoom_meetings: null, google_meet: null } as const satisfies Record<KnowledgeConnectionKind, string | null>
export type KnowledgeReaderPlaceRight = NonNullable<(typeof KNOWLEDGE_READER_PLACE_RIGHTS)[KnowledgeConnectionKind]>

/**
 * SRC-7: what is needed besides those to read who all the people of a company are, for the files that are shared with all of them.
 * No check calls it missing: without it these files are read by those whom else they name.
 */
export const KNOWLEDGE_COMPANY_RIGHTS = {
  sharepoint: ['User.Read.All'],
  // a privilege of an admin role that the customer makes
  google_drive: ['Users > Read'],
  confluence_cloud: ['read:content-details:confluence'],
  // everybody with an account there is in a group
  confluence_datacenter: [],
  notion: [],
  relay: [],
  jira_cloud: [],
  jira_datacenter: [],
  azure_devops: [],
  github_issues: [],
  gitlab_issues: [],
  linear: [],
  figma: [],
  // `users:read` tells it
  slack: [],
  // a thread is for the people of its channel, and for no company
  teams: [],
  mcp: [],
  teams_meetings: [],
  zoom_meetings: [],
  google_meet: [],
} as const satisfies Record<KnowledgeConnectionKind, readonly string[]>
export type KnowledgeCompanyRight = (typeof KNOWLEDGE_COMPANY_RIGHTS)[KnowledgeConnectionKind][number]

export const KNOWLEDGE_CONNECTION_LIMITS = {
  perOrg: 20,
  /** Sites, spaces or projects of a tracker of one connection. Of shared drives and of Notion's pages, whose list is the account's, the first 50 are named. */
  places: 50,
  nameChars: 100,
  addressChars: 1000,
  accountChars: 254,
  /** The key file of a Google service account, which has about 2,400 characters. */
  keyFileChars: 16_384,
  /** Figma gives a personal access token at most this many days. */
  figmaTokenDays: 90,
  /** Tools of one MCP server; the first ones it names, when it has more. */
  tools: 100,
  toolNameChars: 128,
  toolTitleChars: 200,
  toolTextChars: 500,
  /** The id of an app in Linear; the one of Microsoft Entra ID is shorter. */
  clientIdChars: 100,
  ...ENTRA_LIMITS,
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
  /** Notion, Slack: the token is a person's own, and not the one of an internal connection or of an app. */
  'personal_token',
  /** Slack: the token is good, and belongs to another workspace than the connection. */
  'other_workspace',
  /** Google: the program interface of Drive is not turned on in the service account's own project. */
  'api_disabled',
  /** Linear: the app may not sign in by itself, which its settings there turn on (Client credentials tokens). */
  'client_credentials_off',
  /** Google: an administrator's rule keeps the account, or programs, out. */
  'policy_blocked',
  /** Meetings: the person's account there has no calendar, or no recordings in the cloud. */
  'account_lacks',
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
  /** Nothing at this address speaks MCP over HTTP. */
  'not_mcp',
  /** An MCP server where each person signs in: it does not say where, or not as MCP asks for it. */
  'sign_in_unknown',
  /** The same: the place where people sign in lets no program register itself, so an Admin enters the client that their IT registered. */
  'client_needed',
  'unreachable',
  'too_many_requests',
  // about a relay (SRC-10)
  /** No program was paired with the connection yet. */
  'relay_unpaired',
  /** One was, and it does not ask for work. */
  'relay_away',
  /** Its version is not served any more. */
  'relay_outdated',
  /** The relay's own file does not list the host of what it is to read, so it calls nothing there. */
  'host_not_listed',
  /** Of a Jira that a relay reaches, or a space that it publishes to: the relay's file does not name it any more, or lets nothing be changed in the project. */
  'not_on_relay',
  'relay_writes_off',
  /** The same: that system refuses what the relay signs in with, which is in the relay's file. */
  'relay_credential_refused',
] as const
export type KnowledgeConnectionProblem = (typeof KNOWLEDGE_CONNECTION_PROBLEMS)[number]

const noControls = (s: string) => !/\p{Cc}/u.test(s)
const ConnectionName = z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.nameChars).refine(noControls, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Address = z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.addressChars)
/** A site's address (SharePoint), the key or address of a space (Confluence) or a project (Jira), the name or address of a project (Azure DevOps), of a repository (GitHub), the path or address of a project (GitLab), or the key or address of a team (Linear), as a person gives it. */
const PlaceInput = z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.addressChars).refine(noControls, { message: 'must not contain control characters' })
const PlaceInputs = z.array(PlaceInput).max(KNOWLEDGE_CONNECTION_LIMITS.places)

/** Of an app of Microsoft Entra ID, which SharePoint and Microsoft Teams have: its secret, or its certificate with the private key (both PEM). */
export const SharePointCredential = z.union([z.strictObject({ secret: Secret }), z.strictObject({ certificate: Pem, privateKey: Pem })])
/** How Azure DevOps is signed in to: an app of Microsoft Entra ID, or a person's own token. */
export const AzureBoardsCredential = z.union([...SharePointCredential.options, z.strictObject({ token: Secret })])
/** The id that Linear gives an app. */
export const LinearClientId = z.string().trim().regex(/^[A-Za-z0-9_-]{8,100}$/, 'the client ID of an app in Linear')
/** How Linear is signed in to: an app of the customer's own workspace, which acts as itself, or a person's own key. */
export const LinearCredential = z.union([z.strictObject({ secret: Secret }), z.strictObject({ token: Secret })])
/** The service account's API token, for Confluence or Jira; with its email address, the token is sent as that account's password. */
export const ConfluenceCloudCredential = z.strictObject({ token: Secret, email: z.email().max(254).optional() })
/**
 * SRC-6.3, Confluence alone: also a key of the Atlassian organisation (`read:directories:admin`), which tells the email address of
 * a person who hides it. Without one, such a person is nobody we know, and reads no copy.
 */
const ConfluenceCloudCredentialWithKey = ConfluenceCloudCredential.extend({ organisationKey: Secret.optional() })
/** A personal access token of the reading account, for a Data Center, GitHub, GitLab or Figma; for Notion the API token of an internal connection. */
export const ConfluenceDataCenterCredential = z.strictObject({ token: Secret })
/** The key of a Google service account: the whole text of the JSON file that Google Cloud made. */
export const GoogleDriveCredential = z.strictObject({ serviceAccountKey: z.string().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.keyFileChars) })

/** SRC-13: the bot token of a Slack app, and the secret that Slack signs with what it sends us. */
export const SlackCredential = z.strictObject({ token: Secret, signingSecret: z.string().trim().regex(/^[0-9a-f]{32,64}$/i, 'the signing secret has 32 letters and digits') })

/** The name of a header that carries a token: none that a call has anyway. */
const TokenHeader = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/, 'the name of a header: letters, digits and -')
  .refine((name) => !/^(?:accept|connection|content-.*|cookie|host|mcp-.*|origin|proxy-.*|te|trailer|transfer-encoding|upgrade|user-agent|forwarded|x-forwarded-.*|last-event-id)$/i.test(name), { message: 'is a header that a call has anyway' })
/** Nexgile as the place where people sign in knows it, when it does not let a program register itself. */
const PeopleSignIn = z
  .strictObject({ clientId: z.string().trim().regex(/^[\x21-\x7e]{1,500}$/, 'a client ID has no spaces').optional(), clientSecret: Secret.optional() })
  .refine((given) => given.clientSecret === undefined || given.clientId !== undefined, { path: ['clientId'], message: 'is needed with a client secret' })
/**
 * How an MCP server is signed in to: with the token of one account that only reads, sent as `Authorization: Bearer` or in the header
 * that the server asks for; not at all, where anybody may read; or by each person themselves (`specs-systems.ts`), who then sees
 * there what they may see.
 */
export const McpCredential = z.union([
  z.strictObject({ token: Secret, header: TokenHeader.optional() }),
  z.strictObject({ open: z.literal(true) }),
  z.strictObject({ people: PeopleSignIn }),
])

/** KNW-6: the app that the customer registered at Microsoft, Zoom or Google; none of them lets a program register itself. With it alone nothing is read. */
export const MeetingsCredential = z.strictObject({ people: z.strictObject({ clientId: z.string().trim().regex(/^[\x21-\x7e]{1,500}$/, 'a client ID has no spaces'), clientSecret: Secret }) })

/** When the credential ends, where a person has to say it; a certificate says it itself. */
const ExpiresAt = Timestamp.nullable().optional()
/**
 * The person read what is too much and wants it all the same. Without it, a credential that could do more than read is
 * not stored: 409 `conflict` with `details: { reason: 'excess_rights', rights, places }`, the rights and the places it
 * could write to by name. A place where the same role tells us who may open a file (SRC-6.3) is none of them.
 */
const AcceptExcess = z.boolean().optional()

/** What a relay's file names, by the relay's connection and the file's own word for it. */
export const ThroughRelay = z.strictObject({ connectionId: Id, source: RelaySourceRef })
export type ThroughRelay = z.infer<typeof ThroughRelay>

export const KnowledgeConnectionCreateBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sharepoint'), name: ConnectionName, tenant: Tenant, clientId: ClientId, credential: SharePointCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** The service account's shared drives are the ones that can be chosen from, so none is named here. */
  z.strictObject({ kind: z.literal('google_drive'), name: ConnectionName, credential: GoogleDriveCredential, credentialExpiresAt: ExpiresAt, acceptExcessRights: AcceptExcess }),
  /** `https://<site>.atlassian.net`. */
  z.strictObject({ kind: z.literal('confluence_cloud'), name: ConnectionName, address: Address, credential: ConfluenceCloudCredentialWithKey, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** The base address of the customer's own Confluence; a path is kept. */
  z.strictObject({ kind: z.literal('confluence_datacenter'), name: ConnectionName, address: Address, credential: ConfluenceDataCenterCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** What was shared with the connection in Notion is what can be chosen from, so nothing is named here. */
  z.strictObject({ kind: z.literal('notion'), name: ConnectionName, credential: ConfluenceDataCenterCredential, credentialExpiresAt: ExpiresAt, acceptExcessRights: AcceptExcess }),
  /** `https://<site>.atlassian.net`. `places`: the only Jira projects that may be read; none: each one the account sees. */
  z.strictObject({ kind: z.literal('jira_cloud'), name: ConnectionName, address: Address, credential: ConfluenceCloudCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /**
   * The base address of the customer's own Jira; a path is kept. One inside their network, which we cannot call, is given by the relay
   * that reaches it instead (`relay`): the relay's file has its address and its token.
   */
  z
    .strictObject({ kind: z.literal('jira_datacenter'), name: ConnectionName, address: Address.optional(), credential: ConfluenceDataCenterCredential.optional(), relay: ThroughRelay.optional(), credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess })
    .superRefine(({ relay, ...given }, ctx) => {
      for (const path of ['address', 'credential'] as const) {
        if ((given[path] !== undefined) === (relay !== undefined)) ctx.addIssue({ code: 'custom', path: [path], message: relay ? "is in the relay's own file" : 'is needed' })
      }
      if (relay && given.credentialExpiresAt) ctx.addIssue({ code: 'custom', path: ['credentialExpiresAt'], message: "is that of a token, which is in the relay's own file" })
    }),
  /** `https://dev.azure.com/<organisation>`. The tenant and the app are given with a secret or a certificate, and only then. */
  z
    .strictObject({ kind: z.literal('azure_devops'), name: ConnectionName, address: Address, tenant: Tenant.optional(), clientId: ClientId.optional(), credential: AzureBoardsCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess })
    .superRefine(({ tenant, clientId, credential }, ctx) => {
      const app = !('token' in credential)
      for (const [path, value] of Object.entries({ tenant, clientId })) {
        if ((value !== undefined) !== app) ctx.addIssue({ code: 'custom', path: [path], message: app ? 'is needed with the credential of an app' : 'is only for an app' })
      }
    }),
  /** `https://github.com/<owner>`, an organisation or a person; also on a GitHub of the customer's own. */
  z.strictObject({ kind: z.literal('github_issues'), name: ConnectionName, address: Address, credential: ConfluenceDataCenterCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /** `https://gitlab.com`, or the base address of the customer's own GitLab; a path is kept. */
  z.strictObject({ kind: z.literal('gitlab_issues'), name: ConnectionName, address: Address, credential: ConfluenceDataCenterCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess }),
  /**
   * DOR-8: an app that the customer made in their Linear, by its id and its secret, or a person's own key. Either names its workspace,
   * so no address is given. `places`: the keys of the only teams that may be read; none: each one that the app or the person sees.
   */
  z
    .strictObject({ kind: z.literal('linear'), name: ConnectionName, clientId: LinearClientId.optional(), credential: LinearCredential, credentialExpiresAt: ExpiresAt, places: PlaceInputs, acceptExcessRights: AcceptExcess })
    .superRefine(({ clientId, credential }, ctx) => {
      const app = 'secret' in credential
      if ((clientId !== undefined) !== app) ctx.addIssue({ code: 'custom', path: ['clientId'], message: app ? 'is needed with the secret of an app' : 'is only for an app' })
    }),
  /** The relay's own file names what it reads, so there is nothing to give but a name. */
  z.strictObject({ kind: z.literal('relay'), name: ConnectionName }),
  /** Figma has one address, and each project chooses its files (`specs.figma.addFile`). */
  z.strictObject({ kind: z.literal('figma'), name: ConnectionName, credential: ConfluenceDataCenterCredential, credentialExpiresAt: ExpiresAt, acceptExcessRights: AcceptExcess }),
  /** The token names its workspace, and people choose the threads there (`webhooks.slack`). */
  z.strictObject({ kind: z.literal('slack'), name: ConnectionName, credential: SlackCredential, credentialExpiresAt: ExpiresAt, acceptExcessRights: AcceptExcess }),
  /** The app of the customer's bot, which names the tenant with what Teams sends (`webhooks.teams`). */
  z.strictObject({ kind: z.literal('teams'), name: ConnectionName, tenant: Tenant, clientId: ClientId, credential: SharePointCredential, credentialExpiresAt: ExpiresAt, acceptExcessRights: AcceptExcess }),
  /** The whole address of the MCP server (Streamable HTTP): `https://mcp.contoso.com/docs`. */
  z.strictObject({ kind: z.literal('mcp'), name: ConnectionName, address: Address, credential: McpCredential, credentialExpiresAt: ExpiresAt }),
  /** The app of the customer's tenant that people sign in with; what they are asked for is `KNOWLEDGE_CONNECTION_RIGHTS`. */
  z.strictObject({ kind: z.literal('teams_meetings'), name: ConnectionName, tenant: Tenant, credential: MeetingsCredential, credentialExpiresAt: ExpiresAt, acceptExcessRights: AcceptExcess }),
  /** The same of a Zoom account, and of a project in Google Cloud. */
  z.strictObject({ kind: z.literal('zoom_meetings'), name: ConnectionName, credential: MeetingsCredential, credentialExpiresAt: ExpiresAt }),
  z.strictObject({ kind: z.literal('google_meet'), name: ConnectionName, credential: MeetingsCredential, credentialExpiresAt: ExpiresAt }),
])
export type KnowledgeConnectionCreateBody = z.infer<typeof KnowledgeConnectionCreateBody>

const ToolName = z.string().regex(/^[\w./:-]{1,128}$/)
/** `places` replaces the whole list, which Google Drive, Notion, a relay, Figma, Slack, Teams, an MCP server and meetings do not have. `tools`, of an MCP server alone: the ones that are on, all others are off. The kind, the tenant and the address of a connection never change. */
export const KnowledgeConnectionUpdateBody = z
  .strictObject({
    name: ConnectionName.optional(),
    places: PlaceInputs.optional(),
    tools: z.array(ToolName).max(KNOWLEDGE_CONNECTION_LIMITS.tools).optional(),
    /** The places, or the tools that were on, that the change was made from. When somebody changed them since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
    expected: z.strictObject({ places: PlaceInputs.optional(), tools: z.array(ToolName).max(KNOWLEDGE_CONNECTION_LIMITS.tools).optional() }).optional(),
  })
  .refine((b) => b.name !== undefined || b.places !== undefined || b.tools !== undefined, { message: 'must change something' })
export type KnowledgeConnectionUpdateBody = z.infer<typeof KnowledgeConnectionUpdateBody>

/** The new credential, of the connection's kind (another kind's shape answers 400); it takes the place of the whole old one. In Azure DevOps and in Linear an app stays an app and a token a token. */
export const KnowledgeConnectionCredentialBody = z.strictObject({
  credential: z.union([SharePointCredential, GoogleDriveCredential, SlackCredential, ConfluenceCloudCredentialWithKey, ...McpCredential.options]),
  /** SharePoint, Azure DevOps and Linear, when the new credential is of another app. That of Teams stays: its bot has the same id. */
  clientId: LinearClientId.optional(),
  credentialExpiresAt: ExpiresAt,
  acceptExcessRights: AcceptExcess,
})
export type KnowledgeConnectionCredentialBody = z.infer<typeof KnowledgeConnectionCredentialBody>

export const KnowledgeConnectionPlace = z.strictObject({
  /** The address of the site, the shared drive or the page, the key of the space or the Jira project, the name of the project in Azure DevOps or of the repository in GitHub, the path of the project in GitLab, the key of the team in Linear, or the relay's own word for a source. */
  ref: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.addressChars),
  /** Its name there; null until it was read once. */
  name: z.string().max(255).nullable(),
  /** Whether the last check could read it; `unknown` before the first. */
  access: z.enum(['read', 'none', 'unknown']),
  /** The last check found that the app or the account could also write there. */
  writable: z.boolean(),
  /**
   * SRC-6.3: whether the last check was told who may open files there. `people`: without those who may by a group of the site,
   * which SharePoint tells only an app with a certificate. Absent: not looked at.
   */
  readers: z.enum(['all', 'people', 'none']).optional(),
  /** SRC-12: the role there may do more than a role that is told who may open files has to: a Manager of a shared drive. */
  tooStrong: z.boolean().optional(),
  /** SRC-10, of a relay: what kind of system the source is in, and why the relay cannot read it (`KNOWLEDGE_CONNECTION_PROBLEMS`; absent: it can). */
  system: z.enum(RELAY_SOURCE_KINDS).optional(),
  problem: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).max(60).optional(),
})
export type KnowledgeConnectionPlace = z.infer<typeof KnowledgeConnectionPlace>
/** The last check was told there who may open files, all of them or not those of a group. */
export const tellsReaders = (place: Pick<KnowledgeConnectionPlace, 'readers'>): boolean => place.readers === 'all' || place.readers === 'people'
/** It could be written to, and nothing needs that: who may open files is told only to a role that could write, but not to it alone. */
export const writesNeedlessly = (place: Pick<KnowledgeConnectionPlace, 'writable' | 'readers' | 'tooStrong'>): boolean => place.writable && (place.tooStrong === true || !tellsReaders(place))

/** A right as the document system names it. */
const RightNames = z.array(z.string().max(100)).max(50)

const Word = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).max(60)

/** The internal name of a column in SharePoint, as its address in the library's settings shows it: `Valid_x0020_until`. */
const ColumnName = z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, "a column's internal name: letters, digits and _")
/** TRC-4: the column with the first day, the one with the last day, or both. */
export const KnowledgeValidityColumns = z.strictObject({ from: ColumnName.nullable(), to: ColumnName.nullable() })
export type KnowledgeValidityColumns = z.infer<typeof KnowledgeValidityColumns>
/** `columns: null`: no column is read any more, and the days it gave go. A connection of another kind answers 409 `kind_not_supported`. */
export const KnowledgeConnectionValidityBody = z.strictObject({
  columns: KnowledgeValidityColumns.refine((c) => c.from !== null || c.to !== null, { message: 'must name a column' })
    .refine((c) => c.from === null || c.from.toLowerCase() !== c.to?.toLowerCase(), { message: 'must be two different columns', path: ['to'] })
    .nullable(),
  /** The columns the change was made from. When somebody changed them since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
  expected: KnowledgeValidityColumns.nullable().optional(),
})
export type KnowledgeConnectionValidityBody = z.infer<typeof KnowledgeConnectionValidityBody>

/** TRC-5: `column: null`: no column names the owners, and the team of the library's site keeps its files. A connection of another kind answers 409 `kind_not_supported`. */
export const KnowledgeConnectionOwnerBody = z.strictObject({ column: ColumnName.nullable() })
export type KnowledgeConnectionOwnerBody = z.infer<typeof KnowledgeConnectionOwnerBody>

/** SRC-10: how the relay of a connection does. */
export const KnowledgeRelay = z.strictObject({
  /** When a program was paired with the connection last; null: none was. */
  pairedAt: Timestamp.nullable(),
  /** Until when a code that was made can still be used; null: there is none. The code itself is told once, where it was made. */
  codeExpiresAt: Timestamp.nullable(),
  /** What the program said last, and when it did; null until it asked for work the first time. */
  version: z.string().max(20).nullable(),
  lastSeenAt: Timestamp.nullable(),
  /** The newest version there is, and until when the relay's own is served; null: for as long as nothing else is said. */
  newest: z.string().max(20),
  endsAt: Timestamp.nullable(),
  /** Orders that wait for the relay, or that it works on. */
  waiting: z.number().int().min(0),
  /** The last order that the relay turned down by its own file (`RELAY_REFUSALS`): which source it was for, by its name there. */
  refused: z.strictObject({ at: Timestamp, source: z.string().max(100), reason: z.string().max(60) }).nullable(),
  /** RPO-9: the Git servers that its file names, which are connected on the Git settings page. */
  gitServers: z.array(RelayGitHost.pick({ ref: true, kind: true, name: true, address: true, problem: true })).max(20).optional(),
  /** The Jiras that its file names; each is connected as a connection of its own (`through`). */
  trackers: z.array(RelayTracker).max(20).optional(),
})
export type KnowledgeRelay = z.infer<typeof KnowledgeRelay>
/** The code works once, and only until then. The one before does not work any more. */
export const KnowledgePairingCode = z.strictObject({ code: z.string().max(19).regex(RELAY_CODE), expiresAt: Timestamp })
export type KnowledgePairingCode = z.infer<typeof KnowledgePairingCode>

/**
 * What an MCP server says of a tool: that it only reads, that it writes, or nothing. One that writes is never on, and one that says
 * nothing is on when an Admin turned it on.
 */
export const CONNECTION_TOOL_KINDS = ['reads', 'writes', 'unsaid'] as const
export type ConnectionToolKind = (typeof CONNECTION_TOOL_KINDS)[number]
/** A person's own sign-in at an MCP server, or where their meetings are: `ended`: they were signed in, and the system lets them in no more. */
export const SYSTEM_SIGN_IN_STATES = ['needed', 'done', 'ended'] as const
export type SystemSignInState = (typeof SYSTEM_SIGN_IN_STATES)[number]
export const KnowledgeConnectionTool = z.strictObject({
  name: ToolName,
  /** For people, as the server words them; null when it does not. */
  title: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.toolTitleChars).nullable(),
  description: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.toolTextChars).nullable(),
  does: z.enum(CONNECTION_TOOL_KINDS),
  on: z.boolean(),
})
export type KnowledgeConnectionTool = z.infer<typeof KnowledgeConnectionTool>

export const KnowledgeConnection = z.strictObject({
  id: Id,
  kind: z.enum(KNOWLEDGE_CONNECTION_KINDS),
  name: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.nameChars),
  state: z.enum(KNOWLEDGE_CONNECTION_STATES),
  /** SharePoint and Teams, also of its meetings, and Azure DevOps with an app. */
  tenant: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.tenantChars).nullable(),
  clientId: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.clientIdChars).nullable(),
  /** Confluence, Jira, Azure DevOps, GitHub and GitLab: the base address. Slack and Linear: the address of the workspace. MCP: that of the server. */
  address: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.addressChars).nullable(),
  /** Google Drive: the address of the service account, which each shared drive has as a member. */
  account: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.accountChars).nullable(),
  /** What kind of credential is stored. Never the credential. `key`: of a service account; `relay`: none is, the relay keeps its own; `open`: none is, for anybody may read there; `people`: each person signs in. */
  credential: z.enum(['secret', 'certificate', 'token', 'key', 'relay', 'open', 'people']),
  credentialExpiresAt: Timestamp.nullable(),
  places: z.array(KnowledgeConnectionPlace).max(KNOWLEDGE_CONNECTION_LIMITS.places),
  /** What the last check found of `KNOWLEDGE_CONNECTION_RIGHTS` missing, and what the credential may do besides them. */
  missingRights: RightNames,
  excessRights: RightNames,
  /** SRC-6.3: of `KNOWLEDGE_READER_RIGHTS`, those that are missing; absent before a check looked. */
  missingReaderRights: RightNames.optional(),
  lastCheckedAt: Timestamp.nullable(),
  /** One of `KNOWLEDGE_CONNECTION_PROBLEMS`; null while the last check found nothing wrong with the connection itself. */
  lastErrorCode: Word.nullable(),
  /** The sources that read through it, and how many files they hold here; for a tracker, the projects and their tickets; for Figma, the files and their frames; for an MCP server, the projects whose agent may look there, and no files; for meetings, the projects they come to and the files there. */
  sourceCount: z.number().int().min(0),
  fileCount: z.number().int().min(0),
  /** TRC-4, SharePoint: the columns of its libraries that say from which and until which day a file holds. Absent: none are read. */
  validityColumns: KnowledgeValidityColumns.extend({ /** Files here that have a day from them. */ files: z.number().int().min(0) }).optional(),
  /** TRC-5, SharePoint: the column of its libraries that names who keeps a file. Absent: none is read. */
  ownerColumn: z.string().max(64).optional(),
  /** SRC-9: since when the system lets it in no more: its credential ended, or is refused. Absent while it does. */
  accessEndedAt: Timestamp.optional(),
  /** SRC-9: until when its files stay readable for whom the system named, once the access ended; in the past: they are closed. Absent when none are read so. */
  filesCloseAt: Timestamp.optional(),
  /** SRC-9: the credential belongs to a person's own account, and ends when they leave. Absent when nobody can say. */
  ownAccount: z.boolean().optional(),
  /** SRC-9: the member who is told before its access ends; null when nobody looks after it. `name` null: they have none. */
  responsible: z.strictObject({ userId: Id, name: z.string().max(200).nullable() }).nullable(),
  /** SRC-10: of a relay only. */
  relay: KnowledgeRelay.optional(),
  /** Of a Jira inside the customer's network: the relay that reaches it. */
  through: ThroughRelay.optional(),
  /** Of an MCP server only: what it can do, as the last check found it. */
  tools: z.array(KnowledgeConnectionTool).max(KNOWLEDGE_CONNECTION_LIMITS.tools).optional(),
  /** Of one where each person signs in: whether the reader did, and how many people are signed in now. */
  signIn: z.strictObject({ mine: z.enum(SYSTEM_SIGN_IN_STATES), people: z.number().int().min(0) }).optional(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type KnowledgeConnection = z.infer<typeof KnowledgeConnection>

export const KnowledgeConnectionList = z.strictObject({ connections: z.array(KnowledgeConnection).max(KNOWLEDGE_CONNECTION_LIMITS.perOrg) })
export type KnowledgeConnectionList = z.infer<typeof KnowledgeConnectionList>
export const KnowledgeConnectionResult = z.strictObject({ connection: KnowledgeConnection })
export type KnowledgeConnectionResult = z.infer<typeof KnowledgeConnectionResult>

/** REG-3: words of a connection's documents that one answer or one change holds. */
export const KNOWLEDGE_STATE_WORDS_MAX = 100
const StateWord = z.string().trim().min(1).max(KNOWLEDGE_STATE_WORD_MAX_CHARS).refine(noControls, { message: 'must not contain control characters' })
/** What a source's word means here; `none`: it says nothing about whether a document is a draft, valid or replaced. */
export const KNOWLEDGE_WORD_MEANINGS = ['draft', 'valid', 'replaced', 'none'] as const
export type KnowledgeWordMeaning = (typeof KNOWLEDGE_WORD_MEANINGS)[number]

/**
 * REG-3: the words the source uses for the state of its documents (SharePoint's approval states, Confluence's page
 * statuses and, on Data Center, its labels) and what each means here: those its files here carry, the most used first, and
 * those somebody mapped.
 */
export const KnowledgeConnectionStates = z.strictObject({
  words: z
    .array(
      z.strictObject({
        word: z.string().max(KNOWLEDGE_STATE_WORD_MAX_CHARS),
        meaning: z.enum(KNOWLEDGE_WORD_MEANINGS),
        /** An Admin said what it means; false: it is what the word means by itself. */
        mapped: z.boolean(),
        /** Files here that carry it. */
        files: z.number().int().min(0),
      }),
    )
    .max(2 * KNOWLEDGE_STATE_WORDS_MAX),
})
export type KnowledgeConnectionStates = z.infer<typeof KnowledgeConnectionStates>
const StateWords = z.array(z.strictObject({ word: StateWord, meaning: z.enum(KNOWLEDGE_WORD_MEANINGS) }))
/**
 * The whole map; a word that is left out means what it means by itself. Capitals make no difference. `expected`: the words that were
 * mapped when the change was made. When somebody mapped others since, nothing changes: 409 `conflict`,
 * `details: { reason: 'settings_changed', current }`.
 */
export const KnowledgeConnectionStatesBody = z.strictObject({ words: StateWords.max(KNOWLEDGE_STATE_WORDS_MAX), expected: z.strictObject({ words: StateWords.max(2 * KNOWLEDGE_STATE_WORDS_MAX) }).optional() })
export type KnowledgeConnectionStatesBody = z.infer<typeof KnowledgeConnectionStatesBody>

/** `keep`: the copied files stay, readable, without a connection; `delete`: they go, with their versions and bytes. */
export const KnowledgeConnectionDeleteQuery = z.strictObject({ copies: z.enum(['keep', 'delete']) })
export type KnowledgeConnectionDeleteQuery = z.infer<typeof KnowledgeConnectionDeleteQuery>

// ── SRC-4.2: choosing what a source reads ────────────────────────────────────

/** The kinds of connection whose places can be chosen: a connection of another kind answers 409 `kind_not_supported`. */
export const KNOWLEDGE_CHOOSABLE_KINDS: readonly KnowledgeConnectionKind[] = ['sharepoint', 'google_drive', 'confluence_cloud', 'confluence_datacenter', 'notion', 'relay']
/** The kinds whose interface tells nobody who may read a page there: of what they copy, an Admin says who reads it (`readers`). */
export const KNOWLEDGE_KINDS_WITHOUT_READERS: readonly KnowledgeConnectionKind[] = ['notion', ...MEETING_CONNECTION_KINDS]

export const KNOWLEDGE_PLACE_LIMITS = {
  /** What a person looks for: a name, a key, a title or an address. */
  queryChars: 2000,
  cursorChars: 8000,
  /** An id in SharePoint has the ids of its site and its library in it. */
  idChars: 1500,
  /** One answer; a longer list goes on with `nextCursor`. */
  perAnswer: 1500,
  /** A label's name in Confluence. */
  labelChars: 255,
  /** Folders left out of one source. */
  leaveOut: 100,
  /** A source that was counted and not started is deleted after this long; later its numbers may not be true any more. */
  previewHours: 24,
} as const

/**
 * Why a place cannot be chosen. `no_access`: it does not exist or the account may not read it, which the document system
 * does not tell apart; `other_place`: the address leads out of the space that is looked in, or to another system.
 */
export const KNOWLEDGE_PLACE_REASONS = ['personal', 'archived', 'no_access', 'other_place'] as const
export type KnowledgePlaceReason = (typeof KNOWLEDGE_PLACE_REASONS)[number]

/**
 * `space`: every space the account reads, without the personal ones; with `q`, the one space whose key or address it is,
 * also when it cannot be chosen. `page`: pages of the space `in`: the ones at its top, or with `q` the page with this
 * address or number and the ones with `q` in their title. `place`, in SharePoint, Google Drive and Notion: what is in the
 * site, library, shared drive, folder or page `in`; without it, the sites or the shared drives of the connection, or what was
 * shared with it. `q` finds pages and databases of Notion by their title.
 */
const PlaceName = z.string().max(1000)
const PlaceUrl = z.string().max(KNOWLEDGE_SOURCE_URL_MAX_CHARS).nullable()
const PlaceId = z.string().min(1).max(KNOWLEDGE_PLACE_LIMITS.idChars)
export const KnowledgePlacesQuery = z
  .strictObject({
    kind: z.enum(['space', 'page', 'place']),
    in: PlaceId.optional(),
    q: z.string().trim().max(KNOWLEDGE_PLACE_LIMITS.queryChars).optional(),
    cursor: z.string().min(1).max(KNOWLEDGE_PLACE_LIMITS.cursorChars).optional(),
  })
  .refine((q) => q.kind !== 'page' || q.in !== undefined, { message: 'names the space', path: ['in'] })
export type KnowledgePlacesQuery = z.infer<typeof KnowledgePlacesQuery>

/** What can be chosen by its id: of a SharePoint site a `library`, a `folder`, a `list` or its `pages`; of Google Drive a shared `drive` or a `folder` in one; of Notion a `page` with what is below it, or a `database`; of a relay a `source`, which its own file names. */
const CHOSEN_PLACES = ['library', 'drive', 'folder', 'list', 'pages', 'page', 'database', 'source'] as const

export const KnowledgePlace = z.strictObject({
  /** A `site` is only opened; a `library`, a `drive`, a `folder` or a `page` of Notion can be chosen or opened; a `list`, the `pages` of a site, or a `database` is only chosen. */
  kind: z.enum(['space', 'site', ...CHOSEN_PLACES]),
  /** What `in` and a choice take: a space's key, a page's number, an id in SharePoint, Google Drive or Notion. */
  id: PlaceId,
  name: PlaceName,
  url: PlaceUrl,
  /** Null: nothing is in its way. */
  reason: z.enum(KNOWLEDGE_PLACE_REASONS).nullable(),
  /** The rows of a `list`, or how many `pages` there are; `more`: at least so many. Absent: not counted. */
  holds: z.strictObject({ count: z.number().int().min(0), more: z.boolean() }).optional(),
})
export type KnowledgePlace = z.infer<typeof KnowledgePlace>

/** `more`: Notion has others that the list does not name; `q` finds them. `nextCursor` also when nothing was found so far: the list is read in parts, and a large one is not at its end. */
export const KnowledgePlaces = z.strictObject({ places: z.array(KnowledgePlace).max(KNOWLEDGE_PLACE_LIMITS.perAnswer), nextCursor: z.string().max(KNOWLEDGE_PLACE_LIMITS.cursorChars).nullable(), more: z.boolean().optional() })
export type KnowledgePlaces = z.infer<typeof KnowledgePlaces>

/** The address of a SharePoint site that is not in the list. One that can be read joins the connection's sites. */
export const KnowledgePlaceFindBody = z.strictObject({ address: PlaceInput })
export type KnowledgePlaceFindBody = z.infer<typeof KnowledgePlaceFindBody>
export const KnowledgePlaceFound = z.strictObject({
  place: KnowledgePlace,
  /** Of `KNOWLEDGE_CONNECTION_RIGHTS`: what the app lacks for every site. Empty with `no_access`: it lacks the role on this one. */
  missingRights: z.array(z.string().max(100)).max(50),
})
export type KnowledgePlaceFound = z.infer<typeof KnowledgePlaceFound>

/** A space, and of it all, one page with everything below it, or the pages with a label. */
export const ConfluenceChoice = z
  .strictObject({
    space: z.string().trim().min(1).max(255).refine(noControls, { message: 'must not contain control characters' }),
    page: z.string().regex(/^\d{1,30}$/).optional(),
    label: z.string().trim().min(1).max(KNOWLEDGE_PLACE_LIMITS.labelChars).regex(/^[^\s\p{Cc}]+$/u, 'a label has no spaces').optional(),
  })
  .refine((c) => c.page === undefined || c.label === undefined, { message: 'a page or a label', path: ['label'] })
export type ConfluenceChoice = z.infer<typeof ConfluenceChoice>

/** A library, a shared drive, a folder or a page of Notion with everything below it, a list, a database, or the pages of a site. */
export const PlaceChoice = z.strictObject({ place: PlaceId })
export type PlaceChoice = z.infer<typeof PlaceChoice>

const MaxBytes = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
/** What is left out, of a library, a shared drive or a folder only. Nothing in it: every file that can be read is copied. */
export const KnowledgeSourceFilters = z.strictObject({
  /** Only these types; absent: all. */
  types: z.array(KnowledgeContentTypeSchema).min(1).max(KNOWLEDGE_CONTENT_TYPES.length).optional(),
  maxBytes: MaxBytes.optional(),
  /** Only what changed then or later. */
  changedSince: Timestamp.optional(),
  /** Folders left out with everything in them, by the ids of their places. */
  leaveOut: z.array(PlaceId).min(1).max(KNOWLEDGE_PLACE_LIMITS.leaveOut).optional(),
})
export type KnowledgeSourceFilters = z.infer<typeof KnowledgeSourceFilters>

/** The same as they are stored: `leaveOut` with the names, null for a folder that is not there (any more). */
export const KnowledgeStoredFilters = z.strictObject({
  types: z.array(KnowledgeContentTypeSchema).max(KNOWLEDGE_CONTENT_TYPES.length).nullable(),
  maxBytes: MaxBytes.nullable(),
  changedSince: Timestamp.nullable(),
  leaveOut: z.array(z.strictObject({ id: PlaceId, name: PlaceName.nullable() })).max(KNOWLEDGE_PLACE_LIMITS.leaveOut),
})
export type KnowledgeStoredFilters = z.infer<typeof KnowledgeStoredFilters>

/** `projectId`: the project whose files the copies become; null for the organisation's own. */
export const KnowledgeSourceChoiceBody = z.strictObject({ projectId: Id.nullable(), choice: z.union([ConfluenceChoice, PlaceChoice]), filters: KnowledgeSourceFilters.optional() })
export type KnowledgeSourceChoiceBody = z.infer<typeof KnowledgeSourceChoiceBody>

const PreviewCount = z.number().int().min(0)
const Chosen = z.union([
  z.strictObject({
    space: z.strictObject({ key: z.string().max(255), name: PlaceName }),
    page: z.strictObject({ id: z.string().max(KNOWLEDGE_EXTERNAL_ID_MAX_CHARS), name: PlaceName }).nullable(),
    label: z.string().max(KNOWLEDGE_PLACE_LIMITS.labelChars).nullable(),
  }),
  /** `names`: from the site or the shared drive down. Only of a library, a drive or a folder something can be left out (`KnowledgeSourceFilters`). */
  z.strictObject({ place: z.strictObject({ id: PlaceId, kind: z.enum(CHOSEN_PLACES), names: z.array(PlaceName).min(1).max(50), url: PlaceUrl }) }),
])
export type KnowledgeChosen = z.infer<typeof Chosen>

/** What a source that is copied reads now. */
export const KnowledgeSourceChoice = z.strictObject({ sourceId: Id, connectionId: Id, kind: z.enum(KNOWLEDGE_CONNECTION_KINDS), name: z.string().max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS), choice: Chosen, filters: KnowledgeStoredFilters })
export type KnowledgeSourceChoice = z.infer<typeof KnowledgeSourceChoice>
export const KnowledgeSourceChoiceResult = z.strictObject({ choice: KnowledgeSourceChoice })
export type KnowledgeSourceChoiceResult = z.infer<typeof KnowledgeSourceChoiceResult>
/** Every filter it shall have; `{}`: none. */
export const KnowledgeSourceRecountBody = z.strictObject({ filters: KnowledgeSourceFilters })
export type KnowledgeSourceRecountBody = z.infer<typeof KnowledgeSourceRecountBody>

/**
 * What the next sync of the source would copy. Everything that was found is in `files` or in `leftOut`. Drafts, archived
 * pages and what the account may not read are not found at all.
 */
export const KnowledgeSourcePreview = z.strictObject({
  /** What `start` names: these numbers, and no later ones. */
  countId: Id,
  /** Nothing of the source is copied yet. False: a source that is copied, counted with other filters. */
  first: z.boolean(),
  sourceId: Id,
  projectId: Id.nullable(),
  connectionId: Id,
  kind: z.enum(KNOWLEDGE_CONNECTION_KINDS),
  /** The name the source gets; `start` can change it. */
  name: z.string().max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS),
  choice: Chosen,
  filters: KnowledgeStoredFilters,
  state: z.enum(['counting', 'counted', 'failed']),
  /** Why the counting failed, as a run's `errorCode`; null otherwise. */
  errorCode: Word.nullable(),
  /** What was found so far. */
  found: PreviewCount,
  /** Until when the document system asked for no further request; null when it did not. */
  waitUntil: Timestamp.nullable(),
  /** SRC-10: since when the relay that counts does not answer; not there while it does. */
  relayAwaySince: Timestamp.optional(),
  /** To be copied, by type; `attached`: files attached to a page. Empty until it is counted. `bytes`: of the ones whose size is known; a page has none. */
  files: z.array(z.strictObject({ attached: z.boolean(), contentType: z.string().max(255), files: PreviewCount, bytes: PreviewCount })).max(500),
  leftOut: z
    .array(
      z.strictObject({
        reason: Word,
        /** Of `unsupported_type`: what they are, `picture`, `video`, `sound` or `other`; null for another reason. */
        kind: Word.nullable(),
        /** Of `too_large` and `filter_size`: the most bytes a file can have; null for another reason. */
        maxBytes: PreviewCount.nullable(),
        files: PreviewCount,
        bytes: PreviewCount,
      }),
    )
    .max(100),
  /** Files to copy whose size the document system did not say: their bytes are in no number. */
  sizeUnknown: PreviewCount,
  /** Files that were copied before and that this choice has no more: they are marked as gone. */
  gone: PreviewCount,
  /** What the source has once it copied them, with what it has already. */
  wouldHold: z.strictObject({ files: PreviewCount, bytes: PreviewCount }),
  limits: z.strictObject({
    files: PreviewCount,
    bytes: PreviewCount,
    /** The limit this choice is over; it cannot start. `storage`: what the organisation's plan stores. */
    over: z.enum(['files', 'bytes', 'storage']).nullable(),
  }),
  /** SRC-11: whether the files are copied, or stay there and only their text is kept; of one that did not start yet: `copied`. */
  originals: z.enum(KNOWLEDGE_ORIGINALS),
  /** SRC-11: the source can start as one of which only the text is kept, which passes the limits `bytes` and `storage`. */
  textOnly: z.boolean(),
  /** When it is dropped if it is not started. */
  expiresAt: Timestamp,
})
export type KnowledgeSourcePreview = z.infer<typeof KnowledgeSourcePreview>
export const KnowledgeSourcePreviewResult = z.strictObject({ preview: KnowledgeSourcePreview })
export type KnowledgeSourcePreviewResult = z.infer<typeof KnowledgeSourcePreviewResult>

/**
 * `name`: of a new source. `countId`: the numbers the person read; 409 `count_changed` when others came meanwhile. `readers`: who
 * may read what is copied, of a new source; `source` when it is not said. Of `KNOWLEDGE_KINDS_WITHOUT_READERS` it has to be said, and
 * `source` is refused: 409 `conflict` with `reason: 'readers_not_told'`. `originals` (SRC-11), of a new source: `copied` when it is
 * not said; `at_source` answers 403 `feature_disabled` while `specs.knowledge_text_only` is off.
 */
export const KnowledgeSourceStartBody = z.strictObject({
  name: KnowledgeSourceName.optional(),
  countId: Id.optional(),
  readers: KnowledgeReadersBody.optional(),
  /** SRC-11: whether the files are copied, or their text alone; not said: they are copied. */
  originals: z.enum(KNOWLEDGE_ORIGINALS).optional(),
  /** SRC-8: a new source of the organisation's own files is shared with these projects alone, before its first file is here; not said: it is for everyone in the organisation. */
  projects: z.array(Id).max(200).optional(),
})
export type KnowledgeSourceStartBody = z.infer<typeof KnowledgeSourceStartBody>

/**
 * SRC-11: `at_source` deletes the stored copies, which happens in the background, and keeps the text and the address of each
 * file; `copied` reads every original once more, with the next sync. 422 `limit_reached` when the copies do not fit.
 */
export const KnowledgeOriginalsBody = z.strictObject({ originals: z.enum(KNOWLEDGE_ORIGINALS) })
export type KnowledgeOriginalsBody = z.infer<typeof KnowledgeOriginalsBody>

/** SRC-6: the rule of a source with the people an Admin chose (none for another rule, and none who left the organisation). */
export const KnowledgeReadersResult = z.strictObject({ rule: z.enum(KNOWLEDGE_READERS_RULES), people: z.array(Id).max(KNOWLEDGE_READERS_MAX_PEOPLE) })
export type KnowledgeReadersResult = z.infer<typeof KnowledgeReadersResult>
const changedFrom = { expected: KnowledgeReadersResult.optional() }
const [BySource, ByPeople, ByEveryone] = KnowledgeReadersBody.options
/** The rule of a source that is connected already. `expected`: the one the change was made from. When somebody changed it since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const KnowledgeSetReadersBody = z.discriminatedUnion('rule', [BySource.extend(changedFrom), ByPeople.extend(changedFrom), ByEveryone.extend(changedFrom)])
export type KnowledgeSetReadersBody = z.infer<typeof KnowledgeSetReadersBody>

/** SRC-6: files of a source that nobody may read, by name; `reason` is an open list (`not_read_yet`, `source_gone`). */
export const KnowledgeClosedFiles = z.strictObject({
  items: z.array(z.strictObject({ id: Id, name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS), reason: Word })).max(200),
  nextCursor: z.string().nullable(),
})
export type KnowledgeClosedFiles = z.infer<typeof KnowledgeClosedFiles>
/** `reason`: only the files with it. */
export const KnowledgeClosedFilesQuery = PageQuery.extend({ reason: Word.optional() })

/**
 * SRC-7: the files of the whole organisation that nobody here can read, by source and reason, those with the most first. A source
 * of the organisation's own files has no project. `sourceCount`: how many there are, of which `sources` has the first 100.
 */
export const KnowledgeUnreadFiles = z.strictObject({
  files: PreviewCount,
  sourceCount: PreviewCount,
  sources: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string(),
        kind: Word,
        project: z.strictObject({ id: Id, key: z.string(), name: z.string() }).nullable(),
        files: PreviewCount,
        reasons: z.array(z.strictObject({ reason: Word, files: PreviewCount })).max(50),
      }),
    )
    .max(100),
})
export type KnowledgeUnreadFiles = z.infer<typeof KnowledgeUnreadFiles>

const OrgParams = z.strictObject({ orgId: Id })
const SourceParams = z.strictObject({ orgId: Id, sourceId: Id })
const ConnectionParams = z.strictObject({ orgId: Id, connectionId: Id })
const BASE = '/api/v1/orgs/:orgId/knowledge-connections'
const PREVIEW = '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/preview'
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
  /** SRC-9: the person who asks looks after the connection from now on. */
  'specs.knowledgeConnections.lookAfter': defineRoute({
    id: 'specs.knowledgeConnections.lookAfter',
    method: 'POST',
    path: `${BASE}/:connectionId/look-after`,
    params: ConnectionParams,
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
  'specs.knowledgeConnections.places': defineRoute({
    id: 'specs.knowledgeConnections.places',
    method: 'GET',
    path: `${BASE}/:connectionId/places`,
    params: ConnectionParams,
    query: KnowledgePlacesQuery,
    response: KnowledgePlaces,
    ...session,
  }),
  'specs.knowledgeConnections.findPlace': defineRoute({
    id: 'specs.knowledgeConnections.findPlace',
    method: 'POST',
    path: `${BASE}/:connectionId/places`,
    params: ConnectionParams,
    body: KnowledgePlaceFindBody,
    response: KnowledgePlaceFound,
    ...session,
  }),
  'specs.knowledgeConnections.createSource': defineRoute({
    id: 'specs.knowledgeConnections.createSource',
    method: 'POST',
    path: `${BASE}/:connectionId/sources`,
    params: ConnectionParams,
    body: KnowledgeSourceChoiceBody,
    response: KnowledgeSourcePreviewResult,
    status: 201,
    idempotency: 'supported',
    ...session,
  }),
  'specs.knowledgeConnections.choice': defineRoute({
    id: 'specs.knowledgeConnections.choice',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/choice',
    params: SourceParams,
    response: KnowledgeSourceChoiceResult,
    ...session,
  }),
  'specs.knowledgeConnections.recount': defineRoute({
    id: 'specs.knowledgeConnections.recount',
    method: 'POST',
    path: PREVIEW,
    params: SourceParams,
    body: KnowledgeSourceRecountBody,
    response: KnowledgeSourcePreviewResult,
    ...session,
  }),
  'specs.knowledgeConnections.discard': defineRoute({ id: 'specs.knowledgeConnections.discard', method: 'DELETE', path: PREVIEW, params: SourceParams, response: z.undefined(), status: 204, ...session }),
  'specs.knowledgeConnections.preview': defineRoute({
    id: 'specs.knowledgeConnections.preview',
    method: 'GET',
    path: PREVIEW,
    params: SourceParams,
    response: KnowledgeSourcePreviewResult,
    ...session,
  }),
  'specs.knowledgeConnections.start': defineRoute({
    id: 'specs.knowledgeConnections.start',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/start',
    params: SourceParams,
    body: KnowledgeSourceStartBody,
    response: KnowledgeSourceResult,
    ...session,
  }),
  'specs.knowledgeConnections.readers.get': defineRoute({
    id: 'specs.knowledgeConnections.readers.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/readers',
    params: SourceParams,
    response: KnowledgeReadersResult,
    ...session,
  }),
  'specs.knowledgeConnections.readers.set': defineRoute({
    id: 'specs.knowledgeConnections.readers.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/readers',
    params: SourceParams,
    body: KnowledgeSetReadersBody,
    response: KnowledgeSourceResult,
    ...session,
  }),
  'specs.knowledgeConnections.originals.set': defineRoute({
    id: 'specs.knowledgeConnections.originals.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/originals',
    params: SourceParams,
    body: KnowledgeOriginalsBody,
    response: KnowledgeSourceResult,
    ...session,
  }),
  'specs.knowledgeConnections.closedFiles': defineRoute({
    id: 'specs.knowledgeConnections.closedFiles',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/closed-files',
    params: SourceParams,
    query: KnowledgeClosedFilesQuery,
    response: KnowledgeClosedFiles,
    ...session,
  }),
  'specs.knowledgeConnections.unreadFiles': defineRoute({
    id: 'specs.knowledgeConnections.unreadFiles',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-unread-files',
    params: OrgParams,
    response: KnowledgeUnreadFiles,
    ...session,
  }),
  'specs.knowledgeConnections.states.get': defineRoute({
    id: 'specs.knowledgeConnections.states.get',
    method: 'GET',
    path: `${BASE}/:connectionId/states`,
    params: ConnectionParams,
    response: KnowledgeConnectionStates,
    ...session,
  }),
  'specs.knowledgeConnections.states.set': defineRoute({
    id: 'specs.knowledgeConnections.states.set',
    method: 'PUT',
    path: `${BASE}/:connectionId/states`,
    params: ConnectionParams,
    body: KnowledgeConnectionStatesBody,
    response: KnowledgeConnectionStates,
    ...session,
  }),
  'specs.knowledgeConnections.validity.set': defineRoute({
    id: 'specs.knowledgeConnections.validity.set',
    method: 'PUT',
    path: `${BASE}/:connectionId/validity`,
    params: ConnectionParams,
    body: KnowledgeConnectionValidityBody,
    response: KnowledgeConnectionResult,
    ...session,
  }),
  'specs.knowledgeConnections.owner.set': defineRoute({
    id: 'specs.knowledgeConnections.owner.set',
    method: 'PUT',
    path: `${BASE}/:connectionId/owner`,
    params: ConnectionParams,
    body: KnowledgeConnectionOwnerBody,
    response: KnowledgeConnectionResult,
    ...session,
  }),
  /** A connection of another kind answers 409 `kind_not_supported`. A relay that was paired goes on until another program uses the code. */
  'specs.knowledgeConnections.pairingCode': defineRoute({
    id: 'specs.knowledgeConnections.pairingCode',
    method: 'POST',
    path: `${BASE}/:connectionId/pairing-code`,
    params: ConnectionParams,
    response: KnowledgePairingCode,
    ...session,
  }),
} as const
