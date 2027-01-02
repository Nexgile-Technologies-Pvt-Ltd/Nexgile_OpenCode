/**
 * SRC-2 (#893): connecting an organisation to its document systems, and keeping, checking, pausing and removing the
 * connection. For Owners and Admins; the routes check the right (`knowledge.connect`).
 *
 * - **Nothing is stored before the document system said yes.** `createConnection` and `changeCredential` sign in and read
 *   the chosen places first, outside a transaction. A refused sign-in, an address in a private network or a certificate
 *   that is none answers 400 `validation_failed` with the field, a sentence and the `reason`, and one audit row
 *   (`specs.knowledge.connection_refused`) with the reason only. A place that cannot be read yet is no refusal: the
 *   administrator often opens the sites after the app exists. The connection is stored and says which place is closed.
 * - **A credential that could do more than read is stored only when the person said yes** (`acceptExcessRights`), after a
 *   409 `conflict` with `reason: 'excess_rights'`, the rights and the places by name. The connection then says so until a
 *   check finds that it is over. A token of Confluence that lacks a scope is refused with the names of what is missing: its
 *   scopes never change. An app's permission can be added later, so that connection is stored and names it.
 * - **A new credential replaces the old one only when it reads what the old one read.** The tenant and the address never
 *   change, so a credential of another tenant cannot take a connection over.
 *   Google Drive (SRC-12) has no list of chosen places, so there it is the drives its sources copy from that must be open.
 * - **A check** stores what it found, unless the credential was changed while it ran. A place that was added meanwhile
 *   keeps saying that it was not looked at.
 * - **Paused**: the sources of the connection stop at once (state `connection_paused`), and neither the schedule nor a
 *   check calls anything. Resuming checks first and lets the sources go on where they were.
 *   A source that was only counted (`preview`, choose.ts) is not started any more.
 * - **Removed**: the credential is gone with the row, in the same transaction. The sources either stay with their files,
 *   without a connection (`disconnected`), or are taken away with them by a job (removal.ts).
 * - **Jira** (JSY-1): what is read through such a connection are projects and their tickets (../../trackers), which are
 *   paused, resumed, kept and deleted with it in the same way, and counted as its sources and files.
 * - **A relay** (SRC-10, ../../relay): nothing is called from here. Its connection is made with a name and waits for a program to
 *   be paired; a check says what the program said last.
 * - **A Jira behind a relay** (../../relay/tracker.ts): the relay's file has its address and its token, so there is no credential to
 *   change, and each check takes the address from there.
 * - **Slack and Microsoft Teams** (SRC-13): what is copied are the threads that people save there (../threads). Slack's token is of one
 *   workspace, which stays the connection's, and so does the app of a bot in Teams.
 * - **Figma** (DSI-5): what is read are the files that projects chose and the frames in them (../../specs/frames). A paused
 *   connection is not asked; removed, the files stay with what was read, or go with it.
 * - **Any system with an MCP server** (../systems): nothing is copied. A check says what the server can do, an Admin which of that is
 *   on, and the projects that it is on for are counted as its sources.
 * - **Meetings** of Teams, Zoom and Google Meet (KNW-6, ../meetings): the credential is that of an app, with which nothing is read. Each
 *   person signs in with it and chooses which of their meetings come to a project; those projects are its sources.
 *
 * The kill switch `specs.knowledge_connections` stops everything here that calls a document system; the routes that call
 * nothing (the list, pausing, removing) go on, so that an Admin can still take a credential away.
 */
import { sqlState, type Db, type OrgTx } from '@nexgile/db'
import {
  isMeetingKind,
  KNOWLEDGE_CONNECTION_LIMITS,
  type KnowledgeConnection,
  type KnowledgeConnectionCreateBody,
  type KnowledgeConnectionCredentialBody,
  type KnowledgeConnectionDeleteQuery,
  type FlagKey,
  type KnowledgeConnectionKind,
  type KnowledgeConnectionProblem,
  type KnowledgeConnectionStates,
  type KnowledgeConnectionStatesBody,
  type KnowledgeConnectionOwnerBody,
  type KnowledgeConnectionValidityBody,
  type KnowledgeValidityColumns,
  type KnowledgeConnectionUpdateBody,
  type MeetingConnectionKind,
  type ThroughRelay,
  writesNeedlessly,
} from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import type { RelayPort } from '../../relay/service.ts'
import { foundOf, insertRelay, RELAY_CONFIG, relayOfConnection } from '../../relay/store.ts'
import { systemThrough } from '../../relay/through.ts'
import { THROUGH_RELAY_MS, viaTracker } from '../../relay/tracker.ts'
import { letTrackersGo, pauseTrackersOf, resumeTrackersOf } from '../../trackers/of-connection.ts'
import { countFilesOf, filesDueOf, letFilesGo } from '../../specs/frames/of-connection.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { readSoon } from '../readers/reading.ts'
import { closeMirrored } from '../readers/store.ts'
import { recordSource } from '../sources.ts'
import { connectionStates, mapConnectionWords } from '../states/store.ts'
import { dropWithdrawals } from '../sync-withdrawal.ts'
import { SOURCE_PREVIEW } from '../sync-preview.ts'
import { stopOpenRuns } from '../sync.ts'
import { endFollowing, lookSoon } from '../meetings/store.ts'
import { forgetThreadsOf } from '../threads/store.ts'
import { putEntries } from '../../handover/store.ts'
import { meetingSignIn } from '../meetings/systems.ts'
import { findSignIn, type OAuthRules, registerThere, requireKnown } from '../systems/oauth.ts'
import { countProjectsOf, forgetPeople, setTools, storeTools } from '../systems/store.ts'
import { endedAfter, isAddressOfMember, isOwnAccount } from './access.ts'
import { checkConnection, closedDrivesOf, type CheckResult } from './check.ts'
import { baseAddressOf, ConnectionProblem, credentialKindOf, findsPlaces, githubOwnerAddressOf, gitlabAddressOf, isCloud, mcpAddressOf, organisationAddressOf, placesOf, serviceAccountOf, SOURCE_BEING_REMOVED, SOURCE_DISCONNECTED, SOURCE_PAUSED_BY_CONNECTION, type ConnectionConfig, type ConnectionCredential, type StoredPlace } from './kinds.ts'
import { goOnWith } from './go-on.ts'
import { enqueueSourceRemoval } from './removal.ts'
import { openSession, problemOf, readCertificate, type ConnectionSession, type FetchRules } from './session.ts'
import {
  connectionJson,
  credentialOf,
  deleteConnectionRow,
  drivesInUse,
  findConnection,
  insertConnection,
  isSameCredential,
  listConnections,
  lockConnection,
  lockSourcesOf,
  mergePlaces,
  stateOf,
  storeCheck,
  storeCredential,
  storeSettings,
  storeState,
  storeOwnerColumn,
  storeValidityColumns,
  type ConnectionRow,
} from './store.ts'

/** A check that takes longer is given up: the person waits for it. */
const CHECK_TIMEOUT_MS = 25_000
/** An organisation's checks started by hand; a credential or address that is tried counts in the smaller limit. */
export const CONNECTION_CHECKS_PER_ORG_HOUR = 60
export const CONNECTION_TRIES_PER_ORG_HOUR = 20

export interface ConnectionDeps {
  db: Db
  auditSink: AuditSink
  logger: Logger
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  /** The service's version, which the calls name. */
  version: string
  now(): number
  /** The kill switch `specs.knowledge_connections`. */
  enabled(orgId: string): boolean
  /** The kill switch `specs.connected_systems`, without which no MCP server is called; absent: on. */
  systems?(orgId: string): boolean
  /** The switch `cloud.ticket_agents` (DOR-8), without which no connection to Linear is made; absent: on. */
  linear?(orgId: string): boolean
  /** The flag `specs.arriving_meetings` (KNW-6), without which nobody signs in where their meetings are; absent: off. With a kind: whether that place is open, which each is by itself (SWI-2). */
  meetings?(orgId: string, kind?: MeetingConnectionKind): boolean
  /**
   * Where each person signs in at an MCP server (../systems/people.ts): the address that the browser comes back to, and in development
   * the one of the made-up systems, which is no HTTPS. Absent in a process where nobody can sign in.
   */
  signIn?: { redirect: string; development?: string | undefined }
  /** Tests and the local stack: where the made-up hosts are. */
  fetchRules?: FetchRules
  /** The same for the made-up Azure DevOps, which has a tenant of its own. */
  azureFetchRules?: FetchRules
  /** SRC-10: the relays; absent in a process that has none, where no relay can be made or asked. */
  relays?: RelayPort
}

export interface ConnectionCaller extends KnowledgeActor {
  orgId: string
}

type Verb =
  | 'specs.knowledge.connection_created'
  | 'specs.knowledge.connection_updated'
  | 'specs.knowledge.connection_checked'
  | 'specs.knowledge.connection_states_mapped'
  | 'specs.knowledge.connection_validity_set'
  | 'specs.knowledge.connection_owner_set'
  | 'specs.knowledge.connection_responsible_set'
  | 'specs.knowledge.connection_credential_changed'
  | 'specs.knowledge.connection_paused'
  | 'specs.knowledge.connection_resumed'
  | 'specs.knowledge.connection_removed'
  | 'specs.knowledge.connection_refused'

async function record<V extends Verb>(deps: Pick<ConnectionDeps, 'auditSink'>, caller: ConnectionCaller, action: V, connectionId: string | null, details: AuditDetailsOf<V>, tx?: OrgTx): Promise<void> {
  await deps.auditSink.record(
    {
      action,
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      ...(connectionId ? { target: { type: 'knowledge_connection', id: connectionId } } : {}),
      outcome: action === 'specs.knowledge.connection_refused' ? 'failure' : 'success',
      details: details as never,
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

// ── refusals ─────────────────────────────────────────────────────────────────

/** The field of the form a problem is about. `through`: a relay has the address and the token, so its form has neither. */
function fieldOf(kind: KnowledgeConnectionKind, problem: ConnectionProblem, through = false): string {
  if (through && problem.code !== 'place_invalid' && problem.code !== 'places_closed') return 'relay'
  // its form has a name and a key
  if (kind === 'google_drive') return 'credential.serviceAccountKey'
  if (kind === 'notion' || kind === 'slack') return 'credential'
  // its form asks for no address
  if (kind === 'linear' && problem.code !== 'place_invalid' && problem.code !== 'places_closed') return 'credential'
  if (isMeetingKind(kind)) return problem.code === 'tenant_unknown' ? 'tenant' : problem.code === 'app_unknown' ? 'credential.people.clientId' : 'credential.people.clientSecret'
  switch (problem.code) {
    case 'tenant_unknown':
      return 'tenant'
    case 'app_unknown':
      return 'clientId'
    case 'certificate_invalid':
      return 'credential.certificate'
    case 'key_invalid':
    case 'key_mismatch':
      return 'credential.privateKey'
    case 'place_invalid':
      return `places.${problem.detail ?? 0}`
    case 'places_closed':
      return 'places'
    case 'address_invalid':
    case 'address_private':
    case 'address_unknown':
    case 'not_confluence':
    case 'not_jira':
    case 'not_mcp':
      return kind === 'sharepoint' ? 'places' : 'address'
    case 'unreachable':
    case 'too_many_requests':
      return kind === 'sharepoint' || kind === 'teams' ? 'tenant' : kind === 'figma' ? 'credential' : 'address'
    default:
      return 'credential'
  }
}

export const refusal = (kind: KnowledgeConnectionKind, problem: ConnectionProblem, path = fieldOf(kind, problem)): ApiError =>
  new ApiError('validation_failed', 'The connection could not be made.', { details: [{ path, message: problem.message, reason: problem.code, ...(problem.rights.length > 0 ? { rights: problem.rights } : {}) }] })

/** What the credential may do besides reading, unless the person accepted it: nothing is stored, and the answer names it. */
function requireAccepted(found: Pick<CheckResult, 'excessRights' | 'places'>, accepted: boolean | undefined): void {
  const places = found.places.filter(writesNeedlessly).map((p) => p.name ?? p.ref)
  if (accepted || (found.excessRights.length === 0 && places.length === 0)) return
  throw new ApiError('conflict', 'This credential could do more than read. Use one that only reads, or accept what it could do.', { details: { reason: 'excess_rights', rights: found.excessRights, places } })
}

/** The scopes of a token cannot be changed: one that lacks some is refused, so that another is made while the person is there. */
function requireScopes(kind: KnowledgeConnectionKind, found: Checked): void {
  if (kind === 'sharepoint' || found.missingRights.length === 0) return
  throw new ConnectionProblem('rights_missing', `The token lacks a right that is needed: ${found.missingRights.join(', ')}.`, undefined, found.missingRights)
}

/** Runs `work`; what the document system or the input refuses is told, audited, and stored nowhere. */
async function orRefused<T>(deps: ConnectionDeps, caller: ConnectionCaller, about: { kind: KnowledgeConnectionKind; operation: 'create' | 'places' | 'credential'; connectionId?: string; through?: boolean }, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (!(err instanceof ConnectionProblem)) throw err
    deps.logger.info('Knowledge connection refused', { event: 'knowledge.connection_refused', org_id: caller.orgId, kind: about.kind, reason: err.code, operation: about.operation, ...(about.connectionId ? { connection_id: about.connectionId } : {}) })
    if (err.code === 'address_private') deps.logger.warn('Knowledge connection refused by the address rules', { event: 'knowledge.connection_ssrf_refused', org_id: caller.orgId, kind: about.kind, range: err.detail ?? 'unknown' })
    await record(deps, caller, 'specs.knowledge.connection_refused', about.connectionId ?? null, { kind: about.kind, reason: err.code, operation: about.operation })
    throw refusal(about.kind, err, fieldOf(about.kind, err, about.through))
  }
}

const nameTaken = () => new ApiError('name_taken', 'Another connection has this name.', { details: { field: 'name' } })
const isUnique = (err: unknown) => sqlState(err) === '23505' || sqlState((err as { cause?: unknown }).cause) === '23505'

async function requireConnection(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ConnectionRow> {
  const row = opts.lock ? await lockConnection(tx, id) : await findConnection(tx, id)
  if (!row) throw new ApiError('not_found')
  return row
}

// ── calls ────────────────────────────────────────────────────────────────────

const rulesFor = (deps: ConnectionDeps, kind: KnowledgeConnectionKind): { rules?: FetchRules } => {
  const rules = (kind === 'azure_devops' ? deps.azureFetchRules : undefined) ?? deps.fetchRules
  return rules ? { rules } : {}
}
const sessionOf = (deps: ConnectionDeps, orgId: string, kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential, signal?: AbortSignal): ConnectionSession =>
  openSession(kind, config, credential, {
    version: deps.version,
    now: deps.now,
    ...(signal ? { signal } : {}),
    ...(config.relay ? { rules: { via: viaTracker(deps.relays, orgId, 'jira', config.relay, config.address!), timeoutMs: THROUGH_RELAY_MS } } : rulesFor(deps, kind)),
  })

/** What a check found, and (SRC-9) whether the credential is of a person's own account; undefined when nobody can say. */
type Checked = Omit<CheckResult, 'accountAddress'> & { ownAccount?: boolean }

/** Signs in and reads the places; `config` then has what the check learned (`learnedBy`). */
async function check(deps: ConnectionDeps, orgId: string, kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential): Promise<Checked> {
  if (isMeetingKind(kind)) return checkMeetings(deps, orgId, kind, config, credential)
  // nobody's account is at hand: what it can do, each person's sign-in tells
  if ('people' in credential) {
    config.signIn = await findSignIn(config.address!, oauthOf(deps), AbortSignal.timeout(CHECK_TIMEOUT_MS)).catch((err: unknown) => {
      throw problemOf(err)
    })
    return { places: [], missingRights: [], excessRights: [], problem: null }
  }
  const { accountAddress, ...found } = await checkConnection(sessionOf(deps, orgId, kind, config, credential, AbortSignal.timeout(CHECK_TIMEOUT_MS))).catch((err: unknown) => {
    throw problemOf(err)
  })
  const own = isOwnAccount(kind, credential)
  // an address that nobody here has says nothing: it may be an account for programs, or a person's elsewhere
  const isMembers = own === null && accountAddress !== undefined && (await deps.db.withOrg(orgId, (tx) => isAddressOfMember(tx, accountAddress), { name: 'knowledge.connections.account' }))
  return { ...found, ...(isMembers ? { ownAccount: true } : own === null ? {} : { ownAccount: own }) }
}

/** KNW-6: nobody's meetings are at hand. What can be looked at is that the place knows the app; one of Microsoft that may read without a person may do more than it has to. */
async function checkMeetings(deps: ConnectionDeps, orgId: string, kind: MeetingConnectionKind, config: ConnectionConfig, credential: ConnectionCredential): Promise<Checked> {
  if (!('people' in credential) || !credential.people.clientId || !credential.people.clientSecret) throw new ConnectionProblem('credential_refused', 'This is not an app that people sign in with.')
  const { clientId, clientSecret } = credential.people
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS)
  const found = { places: [], missingRights: [], excessRights: [], problem: null, ownAccount: false }
  if (kind === 'teams_meetings') {
    const app = sessionOf(deps, orgId, 'teams', { ...config, clientId }, { secret: clientSecret }, signal)
    await app.signIn()
    return { ...found, excessRights: app.granted() ?? [] }
  }
  if (!deps.signIn) throw new ConnectionProblem('client_needed', 'Nobody can sign in from here.')
  await requireKnown(meetingSignIn(kind, config), { clientId, clientSecret }, deps.signIn.redirect, deps.now(), oauthOf(deps), signal)
  return found
}

const oauthOf = (deps: ConnectionDeps): OAuthRules => ({ ...rulesFor(deps, 'mcp'), development: deps.signIn?.development })

/** Where each person signs in, Nexgile has to be known: as the client that was entered, or as the one that it registers itself. */
async function madeKnown(deps: ConnectionDeps, config: ConnectionConfig, credential: ConnectionCredential): Promise<ConnectionCredential> {
  if (!('people' in credential) || credential.people.clientId) return credential
  if (!deps.signIn) throw new ConnectionProblem('client_needed', 'Nobody can sign in from here.')
  return { people: await registerThere(config.signIn!, deps.signIn.redirect, oauthOf(deps), AbortSignal.timeout(CHECK_TIMEOUT_MS)) }
}

/** The end of the credential: the certificate's own, or what the person said. One that has passed is refused, and one that no token of the kind reaches (`null`: a tracker's token for writing). */
export function endOf(kind: KnowledgeConnectionKind | null, credential: ConnectionCredential, given: string | null | undefined, now: number): Date | null {
  const end = 'certificate' in credential ? readCertificate(credential).expiresAt : given ? new Date(given) : null
  if (end && end.getTime() <= now) throw new ConnectionProblem('credential_expired', 'certificate' in credential ? 'The certificate has expired.' : 'The end date of the credential has passed.')
  // a day too late, and the warning before the end would come when the connection has stopped; one day more for the time zones
  if (kind === 'figma' && end && end.getTime() > now + (KNOWLEDGE_CONNECTION_LIMITS.figmaTokenDays + 1) * 86_400_000) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'credentialExpiresAt', message: `is at most ${KNOWLEDGE_CONNECTION_LIMITS.figmaTokenDays} days away, as long as a token of Figma lasts` }] })
  }
  return end
}

type GivenCredential = KnowledgeConnectionCredentialBody['credential']

/** Whether an app reads in a tracker that takes a token of an account too. */
const isApp = ({ kind, config }: Pick<ConnectionRow, 'kind' | 'config'>): boolean => (kind === 'azure_devops' || kind === 'linear') && config.clientId !== undefined

/** `credential` has the shape of the connection's kind (a union in the contract, so checked here). `app`: an app reads in Azure DevOps or in Linear, and no token. */
function requireCredentialOf({ kind, config }: Pick<ConnectionRow, 'kind' | 'config'>, credential: GivenCredential, app: boolean): void {
  const given = credential as Partial<Record<'token' | 'email' | 'organisationKey' | 'signingSecret' | 'header', string>>
  const token = kind === 'slack' ? given.signingSecret !== undefined : given.token !== undefined && given.signingSecret === undefined && given.header === undefined && (isCloud(kind) || given.email === undefined) && (kind === 'confluence_cloud' || given.organisationKey === undefined)
  // SRC-10: what a relay signs in with is on it, and never here; the same for a Jira that it reaches
  if (kind === 'relay' || config.relay) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential', message: 'is kept on the relay, in its own file' }] })
  const wanted = isMeetingKind(kind) ? 'people' in credential && credential.people.clientSecret !== undefined : kind === 'mcp' && ('open' in credential || 'people' in credential || 'header' in credential) ? true : kind === 'linear' && app ? 'secret' in credential : kind === 'sharepoint' || kind === 'teams' || app ? 'secret' in credential || 'certificate' in credential : kind === 'google_drive' ? 'serviceAccountKey' in credential : token
  if (!wanted) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential', message: 'is not a credential of this kind of connection' }] })
}

/** The credential as it is stored: of a key file only what signs in. Throws the problem of one that is none. */
const credentialFrom = (given: GivenCredential): ConnectionCredential => ('serviceAccountKey' in given ? serviceAccountOf(given.serviceAccountKey) : given)

const clientOf = (credential: ConnectionCredential): string | null => ('people' in credential ? (credential.people.clientId ?? null) : null)

/** What of a connection's settings the credential says itself. */
const saidBy = (credential: ConnectionCredential): Pick<ConnectionConfig, 'credential' | 'account'> => ({ credential: credentialKindOf(credential), ...('account' in credential ? { account: credential.account } : {}) })

/** One with an address and a credential of its own. */
type CalledCreateBody = Exclude<KnowledgeConnectionCreateBody, { kind: 'relay' }>
/** The relay that a new connection goes through; null: it is called from here. */
const throughOf = (body: CalledCreateBody): ThroughRelay | null => (body.kind === 'jira_datacenter' ? (body.relay ?? null) : null)

/** Where a new connection leads to. */
function targetOf(body: CalledCreateBody): Partial<ConnectionConfig> {
  if (body.kind === 'sharepoint' || body.kind === 'teams') return { tenant: body.tenant.toLowerCase(), clientId: body.clientId.toLowerCase() }
  if (body.kind === 'azure_devops') return { address: organisationAddressOf(body.address), ...(body.tenant && body.clientId ? { tenant: body.tenant.toLowerCase(), clientId: body.clientId.toLowerCase() } : {}) }
  if (body.kind === 'github_issues') return { address: githubOwnerAddressOf(body.address) }
  if (body.kind === 'gitlab_issues') return { address: gitlabAddressOf(body.address) }
  if (body.kind === 'linear') return body.clientId ? { clientId: body.clientId } : {}
  if (body.kind === 'mcp') return { address: mcpAddressOf(body.address) }
  if (body.kind === 'teams_meetings') return { tenant: body.tenant.toLowerCase() }
  if (body.kind === 'zoom_meetings' || body.kind === 'google_meet') return {}
  return body.kind === 'figma' || body.kind === 'google_drive' || body.kind === 'notion' || body.kind === 'slack' ? {} : { address: baseAddressOf(body.kind, body.address!) }
}

/** Where the connection leads to, as only a check can tell: Atlassian's id of the site, the workspace in Slack or Linear with its address, the tenant of Teams, where the people of an MCP server sign in, and the address that a relay's file says now. */
const learnedBy = ({ cloudId, workspaceId, address, signIn, relay }: ConnectionConfig): Partial<ConnectionConfig> => ({ ...(signIn ? { signIn } : {}), ...(cloudId ? { cloudId } : {}), ...(workspaceId ? { workspaceId, ...(address ? { address } : {}) } : {}), ...(relay && address ? { address } : {}) })

/** The places of the connection once a check found these. */
const placesAfter = (kind: KnowledgeConnectionKind, chosen: readonly StoredPlace[], found: readonly StoredPlace[]): StoredPlace[] => (findsPlaces(kind) ? [...found] : mergePlaces(chosen, found))

// ── the operations ───────────────────────────────────────────────────────────

export async function getConnections(tx: OrgTx, now: number): Promise<KnowledgeConnection[]> {
  return (await listConnections(tx)).map((row) => connectionJson(row, now))
}

export async function getConnection(tx: OrgTx, id: string, now: number): Promise<KnowledgeConnection> {
  return connectionJson(await requireConnection(tx, id), now)
}

async function requireRoom(tx: OrgTx, name: string, ctx: Pick<KnowledgeContext, 'onLimit'>): Promise<void> {
  const there = await listConnections(tx)
  if (there.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw nameTaken()
  if (there.length >= KNOWLEDGE_CONNECTION_LIMITS.perOrg) {
    ctx.onLimit?.('knowledge_connections')
    throw new ApiError('limit_reached', `The limit knowledge_connections (${KNOWLEDGE_CONNECTION_LIMITS.perOrg}) is reached.`, { details: { limit: 'knowledge_connections', max: KNOWLEDGE_CONNECTION_LIMITS.perOrg } })
  }
}

export async function createConnection(deps: ConnectionDeps, ctx: Pick<KnowledgeContext, 'onLimit'>, caller: ConnectionCaller, body: KnowledgeConnectionCreateBody): Promise<KnowledgeConnection> {
  // a name that is taken and a full list are told before anything is called
  await deps.db.withOrg(caller.orgId, (tx) => requireRoom(tx, body.name, ctx), { name: 'knowledge.connections.room' })
  if (body.kind === 'relay') return createRelay(deps, ctx, caller, body.name)
  requireSystems(deps, caller.orgId, body.kind, true)
  const relay = throughOf(body)
  if (relay) requireRelays(deps, caller.orgId)
  const made = await orRefused(deps, caller, { kind: body.kind, operation: 'create', through: relay !== null }, async () => {
    const entered: ConnectionCredential = relay ? { relay: true } : credentialFrom(body.credential!)
    const config: ConnectionConfig = { ...(relay ? { relay, address: (await systemThrough(deps, caller.orgId, 'jira', relay)).address } : targetOf(body)), ...saidBy(entered), places: 'places' in body ? placesOf(body.kind, body.places) : [] }
    const expiresAt = endOf(body.kind, entered, body.credentialExpiresAt, deps.now())
    const found = await check(deps, caller.orgId, body.kind, config, entered)
    requireScopes(body.kind, found)
    const credential = await madeKnown(deps, config, entered)
    return { credential, config: { ...config, ...rightsOf(found), places: found.places }, expiresAt, problem: found.problem, found }
  })
  requireAccepted(made.found, 'acceptExcessRights' in body ? body.acceptExcessRights : undefined)
  const id = Bun.randomUUIDv7()
  const row = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      await lockKnowledge(tx)
      await requireRoom(tx, body.name, ctx)
      await insertConnection(tx, deps.encryptForOrg, { id, kind: body.kind, name: body.name, config: made.config, expiresAt: made.expiresAt, problem: made.problem, credential: made.credential, checkedAt: new Date(deps.now()), createdBy: caller.userId })
      if (made.found.tools) await storeTools(tx, id, made.found.tools, true)
      await record(deps, caller, 'specs.knowledge.connection_created', id, { kind: body.kind, sign_in: made.config.credential, expires_at: made.expiresAt?.toISOString() ?? null, ...placeCounts(made.config.places), ...excessCounts(made.found) }, tx)
      return requireConnection(tx, id)
    },
    { name: 'knowledge.connections.create' },
  )
  deps.logger.info('Knowledge connection made', { event: 'knowledge.connection_created', org_id: caller.orgId, connection_id: id, kind: body.kind, ...placeCounts(made.config.places) })
  return connectionJson(row, deps.now())
}

function requireRelays(deps: ConnectionDeps, orgId: string): void {
  if (!deps.relays?.enabled(orgId)) throw new ApiError('feature_disabled', 'Relays are turned off for now.', { details: { flag: 'specs.knowledge_relay' } })
}

/** SRC-10: a connection that waits for the customer's relay. Nothing is called, and there is no credential to keep. */
async function createRelay(deps: ConnectionDeps, ctx: Pick<KnowledgeContext, 'onLimit'>, caller: ConnectionCaller, name: string): Promise<KnowledgeConnection> {
  requireRelays(deps, caller.orgId)
  const id = Bun.randomUUIDv7()
  const row = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      await lockKnowledge(tx)
      await requireRoom(tx, name, ctx)
      await insertConnection(tx, deps.encryptForOrg, { id, kind: 'relay', name, config: RELAY_CONFIG, expiresAt: null, problem: 'relay_unpaired', credential: { relay: true }, checkedAt: new Date(deps.now()), createdBy: caller.userId })
      await insertRelay(tx, id)
      await record(deps, caller, 'specs.knowledge.connection_created', id, { kind: 'relay', sign_in: 'relay', expires_at: null, ...placeCounts([]), excess_rights: [], writable: 0 }, tx)
      return requireConnection(tx, id)
    },
    { name: 'knowledge.connections.create' },
  )
  deps.logger.info('Knowledge connection made', { event: 'knowledge.connection_created', org_id: caller.orgId, connection_id: id, kind: 'relay', ...placeCounts([]) })
  return connectionJson(row, deps.now())
}

/** What the last check found, over what the one before did: `ownAccount` undefined takes away what it said of the credential of before. */
const rightsOf = ({ missingRights, excessRights, missingReaderRights, readsStates, makesWebhooks, ownAccount }: Checked) => ({ missingRights, excessRights, ownAccount, ...(missingReaderRights === undefined ? {} : { missingReaderRights }), ...(readsStates === undefined ? {} : { readsStates }), ...(makesWebhooks === undefined ? {} : { makesWebhooks }) })
/** What the credential could do besides reading, for the audit log: the permissions' own names, and how many places it could write to. */
const excessCounts = (found: Pick<CheckResult, 'excessRights' | 'places'>) => ({ excess_rights: found.excessRights, writable: found.places.filter((p) => p.writable).length })
const placeCounts = (places: readonly StoredPlace[]) => ({ places: places.length, closed: places.filter((p) => p.access === 'none').length })

/** The connection with its credential, read in one transaction, to call with outside of it. */
async function loaded(deps: ConnectionDeps, orgId: string, id: string): Promise<{ row: ConnectionRow; credential: ConnectionCredential; mark: string }> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const row = await requireConnection(tx, id)
      const stored = await credentialOf(tx, deps.decryptForOrg, id)
      if (!stored) throw new ApiError('not_found')
      return { row, ...stored }
    },
    { name: 'knowledge.connections.load' },
  )
}

/** What `row` was before somebody did something about it. */
const didNotWork = (row: ConnectionRow, now: number): boolean => row.state !== 'paused' && stateOf(row, now) !== 'ok'

/** Stores what a check found, unless the credential it was made with is not the stored one any more. */
async function keepCheck(deps: ConnectionDeps, caller: ConnectionCaller, tx: OrgTx, id: string, mark: string, found: Look): Promise<ConnectionRow> {
  const row = await requireConnection(tx, id, { lock: true })
  if (!(await isSameCredential(tx, id, mark))) return row
  const places = await storeLook(deps, tx, row, found)
  await record(deps, caller, 'specs.knowledge.connection_checked', id, { kind: row.kind, result: found.problem ?? 'ok', ...placeCounts(places), ...(found.places ? excessCounts({ ...found, places }) : {}) }, tx)
  // SRC-6.3: an Admin who just gave the app a right waits for the files that it opens
  if (found.problem === null) await readSoon(tx, { connectionId: id })
  if (found.problem === null && didNotWork(row, deps.now())) await goOnWith(tx, row, new Date(deps.now()))
  return requireConnection(tx, id)
}

async function storeLook(deps: Pick<ConnectionDeps, 'now'>, tx: OrgTx, row: ConnectionRow, found: Look): Promise<StoredPlace[]> {
  const places = found.places ? placesAfter(row.kind, row.config.places, found.places) : row.config.places
  await storeCheck(tx, row.id, { config: { ...row.config, places, ...(found.places ? rightsOf(found) : {}), ...learnedBy(found.config) }, problem: found.problem, at: new Date(deps.now()) })
  if (found.places && found.tools) await storeTools(tx, row.id, found.tools, false)
  // SRC-9: the files that closed when nobody could check them any more
  if (found.problem === null && row.accessEndedAt) await readSoon(tx, { connectionId: row.id })
  return places
}

/** `places` is null when the check did not get to them: what is known of them and of the rights then stays. */
type Look = { config: ConnectionConfig } & (Checked | { places: null; problem: KnowledgeConnectionProblem })

/** What a check of the stored connection finds; a problem of the connection is a finding here, not a refusal. */
async function look(deps: ConnectionDeps, orgId: string, row: ConnectionRow, credential: ConnectionCredential): Promise<Look> {
  const config = structuredClone(row.config)
  if (row.kind === 'relay') {
    const relay = await deps.db.withOrg(orgId, (tx) => relayOfConnection(tx, row.id), { name: 'knowledge.connections.relay' })
    return relay ? { config, ...foundOf(relay, deps.now()) } : { config, places: null, problem: 'relay_unpaired' }
  }
  try {
    if (row.credentialExpiresAt && row.credentialExpiresAt.getTime() <= deps.now()) return { config, places: null, problem: 'credential_expired' }
    if (config.relay) config.address = (await systemThrough(deps, orgId, 'jira', config.relay)).address
    const found = await check(deps, orgId, row.kind, config, credential)
    return { config, ...found }
  } catch (err) {
    if (err instanceof ConnectionProblem) return { config, places: null, problem: err.code }
    throw err
  }
}

/** An MCP server is called only while the systems are switched on, and a place of meetings while they arrive; whatever calls none goes on. A connection to Linear that is there goes on, and `creates`: none is made while it is off. */
function requireSystems(deps: ConnectionDeps, orgId: string, kind: KnowledgeConnectionKind, creates = false): void {
  if (isMeetingKind(kind) && deps.meetings?.(orgId, kind) !== true) throw new ApiError('feature_disabled', 'Meetings do not arrive by themselves for now.', { details: { flag: 'specs.arriving_meetings' satisfies FlagKey } })
  if (kind === 'linear' && creates && deps.linear?.(orgId) === false) throw new ApiError('feature_disabled', 'Linear cannot be connected for now.', { details: { flag: 'cloud.ticket_agents' satisfies FlagKey } })
  if (kind !== 'mcp' || deps.systems?.(orgId) !== false) return
  throw new ApiError('feature_disabled', 'Other systems over MCP are turned off for now.', { details: { flag: 'specs.connected_systems' satisfies FlagKey } })
}

const paused = () => new ApiError('conflict', 'This connection is paused. Resume it first.', { details: { reason: 'connection_paused' } })

export async function checkNow(deps: ConnectionDeps, caller: ConnectionCaller, id: string): Promise<KnowledgeConnection> {
  const { row, credential, mark } = await loaded(deps, caller.orgId, id)
  requireSystems(deps, caller.orgId, row.kind)
  if (row.state === 'paused') throw paused()
  const found = await look(deps, caller.orgId, row, credential)
  const after = await deps.db.withOrg(caller.orgId, (tx) => keepCheck(deps, caller, tx, id, mark, found), { name: 'knowledge.connections.check' })
  deps.logger.info('Knowledge connection checked', { event: 'knowledge.connection_checked', org_id: caller.orgId, connection_id: id, kind: row.kind, result: found.problem ?? 'ok', ...placeCounts(after.config.places) })
  return connectionJson(after, deps.now())
}

/** A new name, or other places: the ones that are new are read first, unless the connection is paused. */
export async function updateConnection(deps: ConnectionDeps, caller: ConnectionCaller, id: string, body: KnowledgeConnectionUpdateBody): Promise<KnowledgeConnection> {
  const { row, credential, mark } = await loaded(deps, caller.orgId, id)
  if (body.tools !== undefined && row.kind !== 'mcp') throw new ApiError('validation_failed', undefined, { details: [{ path: 'tools', message: 'are those of an MCP server' }] })
  if (body.places !== undefined && findsPlaces(row.kind)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'places', message: 'are those the account is a member of' }] })
  const chosen = body.places === undefined ? null : await orRefused(deps, caller, { kind: row.kind, operation: 'places', connectionId: id, through: row.config.relay !== undefined }, async () => mergePlaces(placesOf(row.kind, body.places!), row.config.places))
  const known = new Set(row.config.places.map((p) => p.ref.toLowerCase()))
  const isNew = chosen !== null && (chosen.length !== known.size || chosen.some((p) => !known.has(p.ref.toLowerCase())))
  const found = isNew && row.state !== 'paused' ? await look(deps, caller.orgId, { ...row, config: { ...row.config, places: chosen } }, credential) : null
  const after = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      await lockKnowledge(tx)
      const now = await requireConnection(tx, id, { lock: true })
      if (body.places) requireUnchanged(body.expected?.places && { places: body.expected.places }, { places: now.config.places.map((p) => p.ref) })
      if (body.tools) requireUnchanged(body.expected?.tools && { tools: body.expected.tools.toSorted() }, { tools: (now.tools ?? []).flatMap((t) => (t.on ? [t.name] : [])).toSorted() })
      const tools = body.tools ? await setTools(tx, id, body.tools) : 0
      const name = body.name ?? now.name
      const changed = [...(name === now.name ? [] : ['name' as const]), ...(isNew ? ['places' as const] : []), ...(tools > 0 ? ['tools' as const] : [])]
      if (changed.length === 0) return now
      await storeSettings(tx, id, { name, config: { ...now.config, places: isNew ? chosen : now.config.places } }).catch((err: unknown) => {
        throw isUnique(err) ? nameTaken() : err
      })
      await record(deps, caller, 'specs.knowledge.connection_updated', id, { kind: now.kind, changed, places: isNew ? chosen.length : now.config.places.length }, tx)
      return found ? keepCheck(deps, caller, tx, id, mark, found) : requireConnection(tx, id)
    },
    { name: 'knowledge.connections.update' },
  )
  return connectionJson(after, deps.now())
}

/** Two lists of the same words are the same in any order. */
const mappedWords = (words: KnowledgeConnectionStatesBody['words']): Pick<KnowledgeConnectionStatesBody, 'words'> => ({
  words: words.map(({ word, meaning }) => ({ word, meaning })).sort((a, b) => (a.word.toLowerCase() < b.word.toLowerCase() ? -1 : 1)),
})

/** REG-3: what the words of the documents there for their state mean here. */
export async function getConnectionStates(tx: OrgTx, id: string): Promise<KnowledgeConnectionStates> {
  await requireConnection(tx, id)
  return tx.readFilesAs('platform', () => connectionStates(tx, id))
}

export async function setConnectionStates(deps: ConnectionDeps, caller: ConnectionCaller, tx: OrgTx, id: string, body: KnowledgeConnectionStatesBody): Promise<KnowledgeConnectionStates> {
  await lockKnowledge(tx)
  const { kind } = await requireConnection(tx, id, { lock: true })
  // SRC-6: the words count for every file of the connection, whoever may read it
  const { changed, words, files } = await tx.readFilesAs('platform', async () => {
    if (body.expected) requireUnchanged(mappedWords(body.expected.words), mappedWords((await connectionStates(tx, id)).words.filter((w) => w.mapped)))
    return mapConnectionWords(tx, id, body)
  })
  if (changed) await record(deps, caller, 'specs.knowledge.connection_states_mapped', id, { kind, words, files }, tx)
  return tx.readFilesAs('platform', () => connectionStates(tx, id))
}

/**
 * TRC-4: the columns of SharePoint's libraries with the days a file holds from and until. Each source is listed again from the
 * start, because a listing only names what changed. Without columns the days they gave go at once.
 */
export async function setConnectionValidity(deps: ConnectionDeps, caller: ConnectionCaller, tx: OrgTx, id: string, { columns, expected }: KnowledgeConnectionValidityBody): Promise<KnowledgeConnection> {
  await lockKnowledge(tx)
  const row = await requireConnection(tx, id, { lock: true })
  if (row.kind !== 'sharepoint') throw new ApiError('conflict', 'Only the libraries of SharePoint have such columns.', { details: { reason: 'kind_not_supported' } })
  if (expected !== undefined) {
    const { from = null, to = null } = connectionJson(row, deps.now()).validityColumns ?? {}
    requireUnchanged<KnowledgeValidityColumns>(expected ?? { from: null, to: null }, { from, to })
  }
  const at = new Date(deps.now())
  if (await storeValidityColumns(tx, id, columns, at)) {
    await record(deps, caller, 'specs.knowledge.connection_validity_set', id, { kind: row.kind, from: Boolean(columns?.from), to: Boolean(columns?.to) }, tx)
  }
  return connectionJson(await requireConnection(tx, id), deps.now())
}

/** TRC-5: the column of SharePoint's libraries that names who keeps a file; without one, the team of the library's site does. */
export async function setConnectionOwner(deps: ConnectionDeps, caller: ConnectionCaller, tx: OrgTx, id: string, { column }: KnowledgeConnectionOwnerBody): Promise<KnowledgeConnection> {
  await lockKnowledge(tx)
  const row = await requireConnection(tx, id, { lock: true })
  if (row.kind !== 'sharepoint') throw new ApiError('conflict', 'Only the libraries of SharePoint have such a column.', { details: { reason: 'kind_not_supported' } })
  if (await storeOwnerColumn(tx, id, column, new Date(deps.now()))) await record(deps, caller, 'specs.knowledge.connection_owner_set', id, { kind: row.kind, column: column !== null }, tx)
  return connectionJson(await requireConnection(tx, id), deps.now())
}

/**
 * SRC-3.2: a place that is not in the connection's list, by its address. One that can be read joins the list; of another the
 * person is told what is missing, and the list stays as it is.
 */
export async function findPlace(deps: ConnectionDeps, caller: ConnectionCaller, id: string, address: string): Promise<{ place: StoredPlace; missingRights: string[] }> {
  const { row, credential, mark } = await loaded(deps, caller.orgId, id)
  if (row.kind !== 'sharepoint') throw new ApiError('conflict', 'Only a site of SharePoint is looked up by its address.', { details: { reason: 'kind_not_supported' } })
  if (row.state === 'paused') throw paused()
  const [wanted] = await orRefused(deps, caller, { kind: row.kind, operation: 'places', connectionId: id }, async () => placesOf(row.kind, [address]))
  const isWanted = (p: StoredPlace) => p.ref.toLowerCase() === wanted!.ref.toLowerCase()
  const found = await look(deps, caller.orgId, { ...row, config: { ...row.config, places: [wanted!] } }, credential)
  if (!found.places) throw new ApiError('conflict', 'The connection could not look for this place.', { details: { reason: 'connection_failed', problem: found.problem } })
  const place = found.places[0]!
  if (place.access === 'read' || row.config.places.some(isWanted)) {
    await deps.db.withOrg(
      caller.orgId,
      async (tx) => {
        const now = await requireConnection(tx, id, { lock: true })
        if (!(await isSameCredential(tx, id, mark))) return
        const known = now.config.places.some(isWanted)
        if (!known && now.config.places.length >= KNOWLEDGE_CONNECTION_LIMITS.places) {
          throw new ApiError('limit_reached', `The limit knowledge_connection_places (${KNOWLEDGE_CONNECTION_LIMITS.places}) is reached.`, { details: { limit: 'knowledge_connection_places', max: KNOWLEDGE_CONNECTION_LIMITS.places } })
        }
        const places = known ? mergePlaces(now.config.places, [place]) : [...now.config.places, place]
        await storeSettings(tx, id, { name: now.name, config: { ...now.config, places } })
        if (!known) await record(deps, caller, 'specs.knowledge.connection_updated', id, { kind: now.kind, changed: ['places'], places: places.length }, tx)
      },
      { name: 'knowledge.connections.find_place' },
    )
  }
  return { place, missingRights: found.missingRights }
}

/** The id of an app of Microsoft Entra ID; the contract takes one of Linear in the same field. */
const ENTRA_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
function entraId(given: string): string {
  const id = given.toLowerCase()
  if (!ENTRA_ID.test(id)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'clientId', message: 'the application (client) ID, such as 7d6f1c2e-3a4b-4c5d-8e9f-0a1b2c3d4e5f' }] })
  return id
}

/** The places that are read now and that another credential does not open: of Google Drive the drives that something is copied from. */
async function lostBy(deps: ConnectionDeps, orgId: string, row: ConnectionRow, session: ConnectionSession, found: readonly StoredPlace[]): Promise<Array<Pick<StoredPlace, 'name' | 'ref'>>> {
  const read = new Set(found.filter((p) => p.access === 'read').map((p) => p.ref.toLowerCase()))
  if (!findsPlaces(row.kind)) return row.config.places.filter((p) => p.access === 'read' && !read.has(p.ref.toLowerCase()))
  const drives = await deps.db.withOrg(orgId, (tx) => drivesInUse(tx, row.id), { name: 'knowledge.connections.drives_in_use' })
  return closedDrivesOf(session, drives.filter((d) => !read.has(d.ref.toLowerCase()))).catch((err: unknown) => {
    throw problemOf(err)
  })
}

export async function changeCredential(deps: ConnectionDeps, caller: ConnectionCaller, id: string, body: KnowledgeConnectionCredentialBody): Promise<KnowledgeConnection> {
  const { row, credential: before } = await loaded(deps, caller.orgId, id)
  const app = isApp(row)
  requireCredentialOf(row, body.credential, app)
  requireSystems(deps, caller.orgId, row.kind)
  if (body.clientId !== undefined && row.kind !== 'sharepoint' && !app) throw new ApiError('validation_failed', undefined, { details: [{ path: 'clientId', message: row.kind === 'teams' ? 'stays, because the app in Teams names it' : 'is only for an app' }] })
  const clientId = body.clientId === undefined ? undefined : row.kind === 'linear' ? body.clientId : entraId(body.clientId)
  const made = await orRefused(deps, caller, { kind: row.kind, operation: 'credential', connectionId: id }, async () => {
    const entered = credentialFrom(body.credential)
    const config: ConnectionConfig = { ...structuredClone(row.config), signIn: undefined, ...saidBy(entered), ...(clientId ? { clientId } : {}) }
    const expiresAt = endOf(row.kind, entered, body.credentialExpiresAt, deps.now())
    const found = await check(deps, caller.orgId, row.kind, config, entered)
    requireScopes(row.kind, found)
    const credential = await madeKnown(deps, config, entered)
    const lost = await lostBy(deps, caller.orgId, row, sessionOf(deps, caller.orgId, row.kind, config, credential, AbortSignal.timeout(CHECK_TIMEOUT_MS)), found.places)
    if (lost.length > 0) throw new ConnectionProblem('places_closed', `With this credential we could not read what is read now: ${lost.map((p) => p.name ?? p.ref).join(', ').slice(0, 500)}. Nothing was changed.`)
    return { credential, config, expiresAt, sameApp: clientOf(credential) === clientOf(before), ...found }
  })
  requireAccepted(made, body.acceptExcessRights)
  const after = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const now = await requireConnection(tx, id, { lock: true })
      const { config } = made
      await storeCredential(tx, deps.encryptForOrg, id, made.credential, made.expiresAt)
      await storeCheck(tx, id, {
        config: { ...now.config, signIn: undefined, ...saidBy(made.credential), ...(config.clientId ? { clientId: config.clientId } : {}), ...learnedBy(config), ...rightsOf(made), places: placesAfter(now.kind, now.config.places, made.places) },
        problem: made.problem,
        at: new Date(deps.now()),
      })
      await record(deps, caller, 'specs.knowledge.connection_credential_changed', id, { kind: now.kind, sign_in: config.credential, expires_at: made.expiresAt?.toISOString() ?? null, ...excessCounts(made) }, tx)
      if (made.tools) await storeTools(tx, id, made.tools, false)
      // KNW-6: a new secret of the same app is no other app, and nobody has to sign in again
      if (now.kind === 'mcp' || (isMeetingKind(now.kind) && !made.sameApp)) await forgetPeople(tx, id)
      await readSoon(tx, { connectionId: id })
      if (made.problem === null && didNotWork(now, deps.now())) await goOnWith(tx, now, new Date(deps.now()))
      return requireConnection(tx, id)
    },
    { name: 'knowledge.connections.credential' },
  )
  deps.logger.info('Knowledge connection has a new credential', { event: 'knowledge.connection_credential_changed', org_id: caller.orgId, connection_id: id, kind: row.kind })
  return connectionJson(after, deps.now())
}

/**
 * SRC-9: the person who asks looks after the connection from now on: they are told before its access ends. It was somebody
 * else's, or nobody's since that person left; whoever was asked to take it (SGN-9) is not asked any more.
 */
export async function lookAfterConnection(deps: ConnectionDeps, caller: ConnectionCaller, tx: OrgTx, id: string): Promise<KnowledgeConnection> {
  const row = await requireConnection(tx, id, { lock: true })
  if (row.responsibleId !== caller.userId) {
    const at = new Date(deps.now())
    await putEntries(tx, { kind: 'connection', things: [{ id: `knowledge:${id}`, projectId: null, title: row.name, ref: null }], state: 'kept', from: row.responsibleId, fromName: row.responsibleName, owner: caller.userId, changedBy: caller.userId, at })
    await record(deps, caller, 'specs.knowledge.connection_responsible_set', id, { kind: row.kind, from_user_id: row.responsibleId }, tx)
  }
  return connectionJson(await requireConnection(tx, id), deps.now())
}

export async function pauseConnection(tx: OrgTx, deps: ConnectionDeps, caller: ConnectionCaller, id: string): Promise<KnowledgeConnection> {
  await lockKnowledge(tx)
  const row = await requireConnection(tx, id, { lock: true })
  if (row.state === 'paused') return connectionJson(row, deps.now())
  const sources = await lockSourcesOf(tx, id)
  await tx.named('knowledge.connections.pause_sources')`
    update knowledge_sources set state = ${SOURCE_PAUSED_BY_CONNECTION}, updated_at = now() where org_id = ${tx.orgId} and connection_id = ${id} and state = 'active'`
  const counted = await tx.named('knowledge.connections.previews')<{ id: string }>`
    select id from knowledge_sources where org_id = ${tx.orgId} and connection_id = ${id} and state = ${SOURCE_PREVIEW} for update`
  await stopOpenRuns(tx, [...sources, ...counted].map((s) => s.id), new Date(deps.now()))
  const trackers = await pauseTrackersOf(tx, id, new Date(deps.now()))
  await storeState(tx, id, 'paused')
  await record(deps, caller, 'specs.knowledge.connection_paused', id, { kind: row.kind, sources: sources.length + trackers + (await countFilesOf(tx, id)) + (await countProjectsOf(tx, id)) }, tx)
  return connectionJson(await requireConnection(tx, id), deps.now())
}

export async function resumeConnection(deps: ConnectionDeps, caller: ConnectionCaller, id: string): Promise<KnowledgeConnection> {
  const { row, credential, mark } = await loaded(deps, caller.orgId, id)
  if (row.state !== 'paused') return connectionJson(row, deps.now())
  requireSystems(deps, caller.orgId, row.kind)
  const found = await look(deps, caller.orgId, row, credential)
  const after = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      await lockKnowledge(tx)
      const now = await requireConnection(tx, id, { lock: true })
      if (now.state !== 'paused') return now
      const sources = await lockSourcesOf(tx, id)
      await storeState(tx, id, found.problem ? 'failing' : 'ok')
      await tx.named('knowledge.connections.resume_sources')`
        update knowledge_sources set state = 'active', next_sync_at = ${new Date(deps.now())}, sync_began_at = ${new Date(deps.now())}, updated_at = now()
        where org_id = ${tx.orgId} and connection_id = ${id} and state = ${SOURCE_PAUSED_BY_CONNECTION}`
      const trackers = await resumeTrackersOf(tx, id, new Date(deps.now()))
      const files = await filesDueOf(tx, id, new Date(deps.now()))
      if (isMeetingKind(now.kind)) await lookSoon(tx, id, null, new Date(deps.now()))
      await record(deps, caller, 'specs.knowledge.connection_resumed', id, { kind: now.kind, sources: sources.length + trackers + files + (await countProjectsOf(tx, id)) }, tx)
      return keepCheck(deps, caller, tx, id, mark, found)
    },
    { name: 'knowledge.connections.resume' },
  )
  return connectionJson(after, deps.now())
}

/** Takes these sources off their connection: they stay with their files, without one, or a job deletes both (removal.ts). */
export async function letSourcesGo(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sources: ReadonlyArray<{ id: string; projectId: string | null; kind: string; name?: string; files: number }>, copies: KnowledgeConnectionDeleteQuery['copies'], now: Date): Promise<void> {
  if (sources.length === 0) return
  const ids = sources.map((s) => s.id)
  const list = `{${ids.join(',')}}`
  const state = copies === 'keep' ? SOURCE_DISCONNECTED : SOURCE_BEING_REMOVED
  await tx.named('knowledge.connections.let_go')`
    update knowledge_sources set state = ${state}, connection_id = null, change_marker = null, next_sync_at = null, updated_at = now()
    where org_id = ${tx.orgId} and id = any(${list}::uuid[])`
  // the titles of a whole space and the folders of a whole library, of which the source may have copied a few files only
  await tx.named('knowledge.connections.forget_nodes')`delete from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = any(${list}::uuid[])`
  await tx.named('knowledge.connections.forget_folders')`delete from knowledge_source_folders where org_id = ${tx.orgId} and source_id = any(${list}::uuid[])`
  await forgetThreadsOf(tx, ids)
  await endFollowing(tx, ids)
  await stopOpenRuns(tx, ids, now)
  await dropWithdrawals(tx, ids)
  // SRC-6: nobody can say any more who may open the originals
  if (copies === 'keep') await closeMirrored(tx, ids)
  for (const source of sources) {
    await recordSource(tx, ctx, actor, copies === 'keep' ? 'specs.knowledge.source_disconnected' : 'specs.knowledge.source_removed', source, { project_id: source.projectId, kind: source.kind, files: source.files }, copies === 'keep' ? undefined : source.name)
    if (copies === 'delete') await enqueueSourceRemoval(tx, source.id, 1)
  }
}

/** Takes the connection and its credential away at once; its sources and files as `copies` says. */
export async function removeConnection(tx: OrgTx, deps: ConnectionDeps, ctx: KnowledgeContext, caller: ConnectionCaller, id: string, copies: KnowledgeConnectionDeleteQuery['copies']): Promise<{ kind: KnowledgeConnectionKind; sources: number; files: number }> {
  await lockKnowledge(tx)
  const row = await requireConnection(tx, id, { lock: true })
  await tx.named('knowledge.connections.drop_previews')`delete from knowledge_sources where org_id = ${tx.orgId} and connection_id = ${id} and state = ${SOURCE_PREVIEW}`
  const sources = await lockSourcesOf(tx, id)
  await letSourcesGo(tx, ctx, caller, sources, copies, new Date(deps.now()))
  const trackers = await letTrackersGo(tx, id, copies, new Date(deps.now()))
  const figma = await letFilesGo(tx, id, copies, new Date(deps.now()))
  const projects = await countProjectsOf(tx, id)
  await deleteConnectionRow(tx, id)
  const counts = { sources: sources.length + trackers.projects + figma.files + projects, files: sources.reduce((n, s) => n + s.files, 0) + trackers.tickets + figma.frames }
  await record(deps, caller, 'specs.knowledge.connection_removed', id, { kind: row.kind, copies, ...counts }, tx)
  return { kind: row.kind, ...counts }
}

// ── for the connectors (SRC-3, SRC-4) ────────────────────────────────────────

const nullWhenGone = (err: unknown): null => {
  if (err instanceof ApiError && err.code === 'not_found') return null
  throw err
}

/**
 * The signed-in session of a source's connection, for its connector. A `ConnectionProblem` when the switch is off
 * (`unreachable`: try again later), the connection is gone or paused, or its credential has ended. `signal` ends every call
 * of the session; a call can have its own. `evenPaused`: to say in the system itself that the connection is paused, and for nothing else.
 */
export async function openConnection(deps: ConnectionDeps, orgId: string, connectionId: string, signal?: AbortSignal, evenPaused = false): Promise<ConnectionSession> {
  if (!deps.enabled(orgId)) throw new ConnectionProblem('unreachable', 'Connections are turned off for now.')
  const found = await loaded(deps, orgId, connectionId).catch(nullWhenGone)
  if (!found || (found.row.state === 'paused' && !evenPaused)) throw new ConnectionProblem('credential_refused', 'There is no connection to read with.')
  return sessionFor(deps, orgId, found, signal)
}

/**
 * A session at the connection's address that is signed with another credential than its own: the one that may write
 * (JSY-2.2), which is kept apart and handed over by whoever keeps it. The connection's own rules on addresses hold.
 */
export async function openConnectionWith(deps: ConnectionDeps, orgId: string, connectionId: string, given: { credential: ConnectionCredential; expiresAt: Date | null }, signal?: AbortSignal): Promise<ConnectionSession> {
  if (!deps.enabled(orgId)) throw new ConnectionProblem('unreachable', 'Connections are turned off for now.')
  const row = await deps.db.withOrg(orgId, (tx) => findConnection(tx, connectionId), { name: 'knowledge.connections.with' })
  if (!row || row.state === 'paused') throw new ConnectionProblem('credential_refused', 'There is no connection to write with.')
  return sessionFor(deps, orgId, { row: { ...row, credentialExpiresAt: given.expiresAt }, credential: given.credential }, signal)
}

function sessionFor(deps: ConnectionDeps, orgId: string, { row, credential }: { row: ConnectionRow; credential: ConnectionCredential }, signal?: AbortSignal): ConnectionSession {
  if (row.credentialExpiresAt && row.credentialExpiresAt.getTime() <= deps.now()) throw new ConnectionProblem('credential_expired', 'The credential of the connection has ended.')
  return sessionOf(deps, orgId, row.kind, row.config, credential, signal)
}

/** The same for a person who chooses in the document system (choose.ts): 404 without the connection, 409 while it is paused. */
export async function connectionToRead(deps: ConnectionDeps, orgId: string, connectionId: string, signal: AbortSignal): Promise<ConnectionSession> {
  if (!deps.enabled(orgId)) throw new ConnectionProblem('unreachable', 'Connections are turned off for now.')
  const found = await loaded(deps, orgId, connectionId)
  if (found.row.state === 'paused') throw paused()
  return sessionFor(deps, orgId, found, signal)
}

/**
 * Looks once more at what the connection reads, when a connector found a door closed (or open again), so that its page
 * names the place: Microsoft's 403 does not say which. It is no person's check, so the log has it and the audit log has
 * not. Answers the places as they are now; null when the connection is gone or paused.
 */
export async function lookAgain(deps: ConnectionDeps, orgId: string, connectionId: string): Promise<StoredPlace[] | null> {
  const now = await loaded(deps, orgId, connectionId).catch(nullWhenGone)
  if (!now || now.row.state === 'paused' || !deps.enabled(orgId)) return null
  const found = await look(deps, orgId, now.row, now.credential)
  const places = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const row = await requireConnection(tx, connectionId, { lock: true })
      if (!(await isSameCredential(tx, connectionId, now.mark))) return row.config.places
      return storeLook(deps, tx, row, found)
    },
    { name: 'knowledge.connections.look_again' },
  ).catch(nullWhenGone)
  if (!places) return null
  deps.logger.info('Knowledge connection looked at again', { event: 'knowledge.connection_looked_at', org_id: orgId, connection_id: connectionId, kind: now.row.kind, result: found.problem ?? 'ok', ...placeCounts(places) })
  return places
}

/**
 * What a run through the connection came to: `failing` with the reason, or `ok` again. Writes only what changes. A right
 * that a check found missing stays said until a check finds it: a run may not have needed it. `mended`: the reasons that a
 * good run shows to be over (all others too when it is left out); another one stays.
 */
export async function noteConnection(
  deps: Pick<ConnectionDeps, 'db' | 'logger'>,
  orgId: string,
  connectionId: string,
  problem: KnowledgeConnectionProblem | null,
  mended: readonly KnowledgeConnectionProblem[] | null = null,
): Promise<void> {
  const changed = await deps.db.withOrg(
    orgId,
    (tx) => tx.named('knowledge.connections.note')`
      update knowledge_connections set state = ${problem ? 'failing' : 'ok'}, last_error_code = ${problem}, access_ended_at = ${endedAfter(tx, problem, tx.fragment`now()`)}
      where id = ${connectionId} and org_id = ${orgId} and state <> 'paused' and (state, last_error_code) is distinct from (${problem ? 'failing' : 'ok'}, ${problem}::text)
        and (${problem}::text is not null or last_error_code is distinct from 'rights_missing')
        and (${problem !== null || mended === null} or last_error_code in (select jsonb_array_elements_text(${JSON.stringify(mended ?? [])}::text::jsonb)))
      returning id`,
    { name: 'knowledge.connections.note' },
  )
  if (changed.length > 0) deps.logger.info('Knowledge connection changed its state', { event: 'knowledge.connection_state', org_id: orgId, connection_id: connectionId, result: problem ?? 'ok' })
}
