/**
 * The runner control channel (PLT-15): who a runner is, and what it tells the platform. docs/cloud/runner-control-
 * channel.md has the credential lifecycle, every route and what a runner may and may not do.
 *
 * - `authenticator`: the binder's authenticator of every `auth: 'runner'` route (bind-routes.ts). `runner.register`
 *   takes the bootstrap token, every other runner route a session token; the credential gives the runner instance,
 *   workspace and organisation (`RunnerPrincipal`). A refusal answers 401 `unauthenticated` with `details.reason`
 *   (`RUNNER_AUTH_REFUSALS`), logs `runner_auth_refused` (route, reason, instance id when known; never the token)
 *   and counts `runner_credentials_refused_total{reason}`; on `register` it also writes `runner.register_refused`.
 *   MCH-9: a credential of a workspace on a customer's machine counts only through that machine's connection, and a cloud one never there.
 * - `register`: spends the bootstrap token and issues the first session token in one transaction (two registers
 *   with one token: the second waits for the first and gets `token_used`), and answers the workspace, the token
 *   settings RUN-01's verifier checks and the heartbeat interval. Audited `runner.registered`.
 * - `refresh`: a new session token; the one it replaces works 60 s more. Audited `runner.token_refreshed`.
 * - `workspace`: the workspace and its repositories (`repositoriesVersion` changes with them; RUN-03), each
 *   with the folders its projects chose to count or to leave out (CIX-5).
 * - `heartbeat`: heartbeat.ts, and watches.ts for its watched pull requests and GitHub triggers; the answer says
 *   whether the runner should run and which versions it should have (WEB-17's `aiSettingsVersion` among them).
 * - `gitCredentials`, `protectorKey`, `secrets`: deliveries.ts (Git tokens for the workspace's repositories, the key
 *   of the runner's credential file, the workspace's secrets), each audited.
 * - `events`: events.ts; each event is checked on its own, stored once by id and handed to the sinks of its type
 *   (event-sinks.ts). Every service gets PLT-10's audit and activity sinks; other issues register their own.
 *
 * The workspace always comes from the credential, so a runner can only ever see or change its own workspace.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import {
  RUNNER_PROTOCOL_VERSION,
  type RunnerAuthRefusal,
  type RunnerHeartbeat,
  type GitCredentialsRequest,
  type GitCredentialsResponse,
  type ProtectorKeyResponse,
  type RunnerEventsResponse,
  type RunnerContainers,
  type RunnerPhones,
  type RunnerHeartbeatResponse,
  type RunnerPeopleResponse,
  type RunnerRegisterRequest,
  type RunnerRegisterResponse,
  type RunnerRefreshResponse,
  type WorkspaceInfo,
  type WorkspaceSecretsResponse,
} from '@nexgile/platform-client/internal'
import { isAgentWorkspace, type MachineKind } from '@nexgile/platform-client'
import { isBitbucketFullName } from '@nexgile/shared/threads/bitbucket'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { codeAreasOfWorkspace } from '../../specs/design-docs/code-areas.ts'
import { codeFoldersOfWorkspace, codePagesOfWorkspace } from '../../specs/design-docs/code-rules.ts'
import { activityRunnerEventSink, ACTIVITY_RUNNER_EVENT_TYPES } from '../../audit/activity.ts'
import { AUDIT_RUNNER_EVENT_TYPES, auditRunnerEventSink } from '../../audit/runner-event-sink.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { RunnerPrincipal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { bearerToken, type Authenticator } from '../../http/middleware/authenticate.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import { relayedServerUrl } from '../../relay/workspace-git.ts'
import { importCloneUrl } from '../../specs/code-imports/token.ts'
import { inWorkspace } from '../../specs/code-imports/workspaces.ts'
import type { GitServices } from '../git/index.ts'
import type { KeyServices } from '../keys/index.ts'
import {
  credentialProblem,
  findCredential,
  insertCredential,
  lockCredential,
  markCredentialUsed,
  newRunnerToken,
  REFRESH_OVERLAP_MS,
  revokeCredentialAt,
  runnerTokenKind,
  type CredentialKind,
  type CredentialRow,
} from './credentials.ts'
import { secretsOf } from '../rule-sets/hold.ts'
import { cloudSignInsVersion } from '../cloud-sign-ins/tokens.ts'
import { personalSecretsVersion } from '../personal-secrets/delivery.ts'
import { forgetHeld } from '../rule-sets/older.ts'
import { rulesVersion } from '../rule-sets/runner.ts'
import { peopleForRunner } from './access.ts'
import { whoLeft } from './who-left.ts'
import { createRunnerDeliveries, type RunnerDeliveriesOptions } from './deliveries.ts'
import { RunnerEventSinks, type RunnerEventSink } from './event-sinks.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { NOTIFICATION_RUNNER_EVENT_TYPES, notificationRunnerSink } from '../../notifications/producers.ts'
import { PUSH_RUNNER_EVENT_TYPES, pushRunnerSink, type PushQueue } from '../../notifications/push/queue.ts'
import { USAGE_RUNNER_EVENT_TYPES } from '../usage/sinks.ts'
import { createRunnerEventIntake } from './events.ts'
import { featuresFor, heartbeatActive, heartbeatWorkspace, runnerBusyFrom, storeHeartbeat } from './heartbeat.ts'
import { lookAtLine } from './line/store.ts'
import { storeWatches, takeChanged } from './watches.ts'
import { AI_CONNECTION_ERROR_EVENT_TYPES, aiConnectionErrorSink } from '../ai-settings/errors.ts'
import { chatDeletedSink } from '../previews/jobs.ts'
import { syncHostedDelivery, type HostedModelGate } from '../ai-settings/hosted-model.ts'
import { aiSettingsVersion } from '../ai-settings/service.ts'
import type { BudgetService } from '../usage/budgets.ts'
import type { RunnerProvider } from './provider.ts'
import type { WorkspaceRow } from './store.ts'
import { machineOfRequest } from '../own-machines/origin.ts'
import type { GitTokenDeps } from '../git/connections.ts'
import { hostProviderOf } from '../git/token-credentials.ts'

/** The route that takes the bootstrap token; every other runner route takes a session token. */
export const REGISTER_ROUTE_ID = 'runner.register'
/** `settings.heartbeatSeconds` of the register answer. */
export const HEARTBEAT_SECONDS = 30
/** Where a runner finds its repositories (RUN-03 checks out `<mountPath>`). */
export const REPOSITORY_MOUNT_ROOT = '/data/workspace'
const SAFE_FULL_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
/** GitLab's `group/sub/project` (up to 20 levels of subgroups) and a generic server's path, at most 200 characters. */
const SAFE_PATH_NAME = /^[A-Za-z0-9_.-]{1,100}(?:\/[A-Za-z0-9_.-]{1,100}){0,21}$/
/** RPO-3.3: Azure DevOps' `organisation/project/repository`; a project's or repository's name may have spaces and letters of any script. */
const AZURE_FULL_NAME = /^[A-Za-z0-9-]{1,100}(?:\/[^/\\\u0000-\u001f\u007f]{1,100}){2}$/

/**
 * Whether a repository's name may reach a runner (RUN-03 checks it again): GitHub's `owner/name`; GitLab's and generic
 * servers' paths of one or more segments (RUN-19); Azure DevOps' three parts (RPO-3.3); Bitbucket's two (RPO-4). No segment is
 * `.` or `..`.
 */
export function runnerRepositoryName(provider: string, fullName: string): boolean {
  if (fullName.length > 200 || fullName.split('/').some((part) => part === '.' || part === '..')) return false
  if (provider === 'github') return SAFE_FULL_NAME.test(fullName)
  if (provider === 'azure_devops') return AZURE_FULL_NAME.test(fullName)
  if (provider === 'bitbucket') return isBitbucketFullName(fullName)
  return SAFE_PATH_NAME.test(fullName) && (provider === 'generic' || fullName.includes('/'))
}

/** A clone URL's host as one folder name (`git.example.com_8443`); `_` when the URL cannot be read. */
const hostFolder = (cloneUrl: string): string => {
  try {
    return new URL(cloneUrl).host.toLowerCase().replace(/[[\]:]/g, '_') || '_'
  } catch {
    return '_'
  }
}

/**
 * Where a runner checks each repository out: `/data/workspace/<full name>` (RUN-03; GitLab's and generic servers' paths
 * too, so the features that name `<REPOSITORY_MOUNT_ROOT>/<full name>` reach them). A GitLab or generic repository whose
 * folder would be, contain or sit inside another repository's (GitHub's `acme/api` and GitLab's `acme/api`, or GitLab's
 * `acme/platform/api` beside GitHub's `acme/platform`; Azure DevOps' and Bitbucket's likewise) goes to `/data/workspace/<host>/<path>` instead (RUN-19; GitHub's
 * owners have no dot, and a host's `:port` becomes `_port`). GitHub's repositories keep theirs.
 */
export function repositoryMountPaths(repos: ReadonlyArray<{ provider: string; fullName: string; cloneUrl: string }>): string[] {
  const claimed: string[] = []
  const clashes = (path: string) => claimed.some((c) => c === path || c.startsWith(`${path}/`) || path.startsWith(`${c}/`))
  const out: Array<string | null> = repos.map((r) => (r.provider === 'github' ? `${REPOSITORY_MOUNT_ROOT}/${r.fullName}` : null))
  for (const path of out) if (path) claimed.push(path.toLowerCase())
  repos.forEach((r, i) => {
    if (out[i]) return
    let path = `${REPOSITORY_MOUNT_ROOT}/${r.fullName}`
    // a host folder can clash too (a GitHub owner named like a host without a dot): then `<host>_2`, `<host>_3`...
    for (let n = 1; clashes(path.toLowerCase()); n++) path = `${REPOSITORY_MOUNT_ROOT}/${hostFolder(r.cloneUrl)}${n > 1 ? `_${n}` : ''}/${r.fullName}`
    claimed.push(path.toLowerCase())
    out[i] = path
  })
  return out as string[]
}

const SAFE_VERSION = /^[A-Za-z0-9._+-]{1,64}$/
const SAFE_DIGEST = /^[A-Za-z0-9:._@/+-]{1,100}$/

export interface RunnerControlOptions {
  config: PlatformConfig
  db: Db
  logger: Logger
  metrics: Pick<HttpMetrics, 'runnerRegister' | 'runnerCredentialsRefused' | 'runnerEvents' | 'runnerEventsRejected'>
  auditSink: AuditSink
  /** MCH-12: the systems in the company's network that the workspace reaches; none when left out. */
  systems?: () => { forRunner(tx: OrgTx, workspaceId: string): Promise<{ version: string; open: readonly unknown[]; closed: readonly unknown[] } | null> }
  /** MCH-5: Docker and system packages (containers/index.ts); undefined while the organisation has none. */
  containers?: (tx: OrgTx) => Promise<RunnerContainers | undefined>
  /** MCH-8: whether the organisation accepted the licence of the Android tools. Absent: no phones. */
  phones?: (tx: OrgTx) => Promise<RunnerPhones | undefined>
  /** CTL-7: what holds for the sources that people sign in to themselves; nothing does when left out. */
  personSources?: () => { forRunner(tx: OrgTx, workspaceId: string): Promise<{ version: string } | null> }
  /** SHW-9: the sign-ins of the browser that hold for the whole organisation; none when left out. */
  browserSignIns?: () => { forRunner(tx: OrgTx): Promise<string | null> }
  /** What runs the runner's workspace (`RunnerServices.providerOf`): the runner's view of the platform's URLs. */
  providerOf: (ws: Pick<WorkspaceRow, 'orgId' | 'ownMachineId'>) => RunnerProvider | null
  keys: Pick<KeyServices, 'workspaceKeys' | 'secrets' | 'signWithPlatformKey'>
  /** PLT-05's services, for `git-credentials` (null: none, `github_app_not_configured`). */
  git?: () => Pick<GitServices, 'tokens' | 'botIdentity' | 'now'> | null
  /** PLT-06's GitLab and generic connections, for `git-credentials`. */
  gitTokens?: () => GitTokenDeps | null
  /** DBR-1.2, RPO-17: whether runners may read the organisation's imports of this kind (default yes). */
  importsEnabled?: RunnerDeliveriesOptions['importsEnabled']
  /** The event sinks of this service (default: PLT-10's audit and activity sinks, WEB-17's AI connection errors, and PLT-12's), before the registered ones. */
  sinks?: RunnerEventSinks
  /** PLT-12: the thread notices become notifications of everyone with `workspace.connect`. */
  notifier?: Notifier
  /** EVR-1: a thread that waits for nobody any more takes the message about it off people's phones. */
  push?: Pick<PushQueue, 'over'>
  /** PLT-11's sink of `usage.ai_tokens` (with the default sinks). */
  usageSink?: RunnerEventSink
  /** CTL-1: whether the organisation has budgets in money, for the heartbeat answer. */
  budgets?: Pick<BudgetService, 'stateFor'>
  /** ACC-5: Nexgile's own model; a Specs agent workspace's heartbeat raises the AI settings version when it changed. */
  hostedModel?: HostedModelGate
  now: () => number
  /** `settings.heartbeatSeconds` (default 30; tests make it shorter). */
  heartbeatSeconds?: number
}

/** What a runner handler knows about its request (for the audit rows and log lines). */
export interface RunnerRequestMeta {
  requestId: string
  clientIp: string
  userAgent: string | null
  log: Logger
}

export interface RunnerControl {
  authenticator: Authenticator
  register(p: RunnerPrincipal, body: RunnerRegisterRequest, meta: RunnerRequestMeta): Promise<RunnerRegisterResponse>
  refresh(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<RunnerRefreshResponse>
  workspace(p: RunnerPrincipal): Promise<WorkspaceInfo>
  heartbeat(p: RunnerPrincipal, body: RunnerHeartbeat, meta: RunnerRequestMeta): Promise<RunnerHeartbeatResponse>
  /** CTL-3: who may do what in the workspace now, as the heartbeat says it every half minute. */
  people(p: RunnerPrincipal, doneFor?: readonly string[]): Promise<RunnerPeopleResponse>
  gitCredentials(p: RunnerPrincipal, body: GitCredentialsRequest, meta: RunnerRequestMeta): Promise<GitCredentialsResponse>
  protectorKey(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<ProtectorKeyResponse>
  secrets(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<WorkspaceSecretsResponse>
  events(p: RunnerPrincipal, events: readonly unknown[], meta: RunnerRequestMeta): Promise<RunnerEventsResponse>
  /** PLT-07's `WorkspaceActivitySource.runnerBusy` over this database (main.ts registers it). */
  runnerBusy(workspaceId: string, orgId: string, tx?: OrgTx): Promise<boolean | null>
  readonly heartbeatSeconds: number
}

interface WorkspaceRecord {
  info: WorkspaceInfo
  idleStopMinutes: number
}

/** `repositoriesVersion`: a hash of the repository list, so it changes whenever the list or an entry changes. */
export function repositoriesVersion(repositories: WorkspaceInfo['repositories'], reading: WorkspaceInfo['repositories'] = []): string {
  return `rv_${createHash('sha256').update(JSON.stringify(reading.length > 0 ? { repositories, reading } : repositories)).digest('base64url').slice(0, 22)}`
}

/**
 * The workspace as its runner sees it, or null when there is none. The machine of a thread (MCH-1) has the name, the repositories and
 * the code areas of the workspace that the thread belongs to, and an id of its own.
 */
export async function workspaceRecord(tx: OrgTx, workspaceId: string, provider: RunnerProvider | null, config: Pick<PlatformConfig, 'specsAgent'>, now: Date): Promise<WorkspaceRecord | null> {
  const rows = await tx.named('runners.control_workspace')<{ id: string; org_id: string; name: string; kind: MachineKind; idle_stop_minutes: number; home_id: string }>`
    select id, org_id, name, kind, idle_stop_minutes, coalesce(thread_of, id) as home_id from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
  const w = rows[0]
  if (!w) return null
  const homeId = w.home_id
  const repos = await tx.named('runners.control_repositories')<{ id: string; provider: string; full_name: string; default_branch: string | null; clone_url: string; copy?: boolean; reading: boolean; behind_relay: string | null }>`
    select r.id, r.provider, r.full_name, r.default_branch, r.clone_url, wr.reading,
      case when c.relay_source is not null then c.installation_id::text || substr(r.clone_url, length(c.base_url) + 1) end as behind_relay
    from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
    join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
    left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${homeId} and r.removed_at is null and ${inWorkspace(tx)}
    order by wr.position, r.id`
  const codeFolders = await codeFoldersOfWorkspace(tx, homeId)
  const codeAreas = await codeAreasOfWorkspace(tx, homeId, now)
  const codePages = await codePagesOfWorkspace(tx, homeId)
  const reachable = (url: string) => (provider ? provider.reachableFromRunner(url) : url)
  // DBR-1.2, RPO-17: an import is read from this service, at the address where runners reach it; to a runner it is a
  // generic server's repository
  for (const r of repos) if (r.provider === 'import') Object.assign(r, { provider: 'generic', clone_url: importCloneUrl(config, r.full_name), copy: true })
  const named = repos.filter((r) => runnerRepositoryName(r.provider, r.full_name))
  // RPO-5.1: the checked out ones first, so that a repository opened on demand never takes one's folder
  const main = named.filter((r) => !r.reading).slice(0, 100)
  const kept = [...main, ...named.filter((r) => r.reading).slice(0, 200)]
  const mountPaths = repositoryMountPaths(kept.map((r) => ({ provider: r.provider, fullName: r.full_name, cloneUrl: r.clone_url })))
  const all = kept
    .map((r, i) => ({
      id: r.id,
      // RUN-19: absent means github for runners before it, so GitHub entries stay as they were
      ...(r.provider === 'github' ? {} : { provider: hostProviderOf(r.provider) }),
      fullName: r.full_name,
      // RPO-9: a server behind a relay is cloned from here; its folder is named after the server's own address
      cloneUrl: reachable(r.behind_relay ? relayedServerUrl(config, r.behind_relay) : r.clone_url),
      // An empty repository has no default branch yet; RUN-03 creates `main` there.
      defaultBranch: r.default_branch ?? 'main',
      mountPath: mountPaths[i]!,
      ...(r.copy ? { readOnlyCopy: true } : {}),
      // CIX-5: absent without a choice, so that the version of the others stays as it was
      ...(codeFolders.has(r.id) ? { codeFolders: codeFolders.get(r.id)! } : {}),
      // RPO-6: the same
      ...(codeAreas.get(r.id)?.first.length ? { codeAreas: codeAreas.get(r.id)!.first } : {}),
      ...(codeAreas.get(r.id)?.open.length ? { openAreas: codeAreas.get(r.id)!.open } : {}),
      // CIX-9: the same
      ...(codePages.has(r.id) ? { codePage: codePages.get(r.id)! } : {}),
    }))
  const repositories = all.slice(0, main.length)
  const readingRepositories = all.slice(main.length)
  return {
    info: {
      id: w.id,
      orgId: w.org_id,
      name: w.name,
      // To a runner, Studio's assistant (STU-3), the automatic review (PRQ-1) and the code index (WIS-1) are platform agents like the project's: a workspace that nobody opens.
      kind: isAgentWorkspace(w.kind) || w.kind === 'code_index' ? 'specs_agent' : w.kind === 'thread' ? 'interactive' : w.kind,
      repositories,
      // absent without one, so that the version of every other workspace stays as it was
      ...(readingRepositories.length > 0 ? { readingRepositories } : {}),
      repositoriesVersion: repositoriesVersion(repositories, readingRepositories),
    },
    idleStopMinutes: Number(w.idle_stop_minutes),
  }
}

export function createRunnerControl(o: RunnerControlOptions): RunnerControl {
  const heartbeatSeconds = o.heartbeatSeconds ?? HEARTBEAT_SECONDS
  const runnerBusy = runnerBusyFrom(o.db, o.now)
  const deliveries = createRunnerDeliveries({ config: o.config, db: o.db, auditSink: o.auditSink, git: o.git ?? (() => null), gitTokens: o.gitTokens ?? (() => null), keys: o.keys, ...(o.importsEnabled ? { importsEnabled: o.importsEnabled } : {}), providerOf: o.providerOf, now: o.now })
  const providerOf = (p: RunnerPrincipal) => o.providerOf({ orgId: p.orgId, ownMachineId: p.ownMachineId ?? null })
  const sinks =
    o.sinks ??
    new RunnerEventSinks()
      .add(AUDIT_RUNNER_EVENT_TYPES, auditRunnerEventSink(o.auditSink))
      .add(ACTIVITY_RUNNER_EVENT_TYPES, activityRunnerEventSink())
      // WEB-17: a chat on a shared AI connection failed; its admins see the last error, and are told when it needs them
      .add(AI_CONNECTION_ERROR_EVENT_TYPES, aiConnectionErrorSink(o.now, o.notifier))
      // SHW-1: a chat was deleted whose app has an address
      .add(['session.deleted'], chatDeletedSink(o.auditSink, o.now))
  if (!o.sinks && o.notifier) sinks.add(NOTIFICATION_RUNNER_EVENT_TYPES, notificationRunnerSink(o.notifier))
  if (!o.sinks && o.push) sinks.add(PUSH_RUNNER_EVENT_TYPES, pushRunnerSink(o.push))
  if (!o.sinks && o.usageSink) sinks.add(USAGE_RUNNER_EVENT_TYPES, o.usageSink)
  const takeEvents = createRunnerEventIntake({ db: o.db, sinks, metrics: o.metrics, now: o.now })

  const refusalMessage = 'The runner credential was refused.'

  /** Logs, counts and (on `register`) audits a refusal, then throws the 401. */
  async function refuse(routeId: string, reason: RunnerAuthRefusal, row: Pick<CredentialRow, 'orgId' | 'workspaceId' | 'runnerInstanceId'> | null, meta: RunnerRequestMeta): Promise<never> {
    o.metrics.runnerCredentialsRefused.inc({ reason })
    meta.log.warn('A runner credential was refused', { event: 'runner_auth_refused', route: routeId, reason, runner_instance_id: row?.runnerInstanceId ?? null, workspace_id: row?.workspaceId ?? null })
    if (routeId === REGISTER_ROUTE_ID) {
      o.metrics.runnerRegister.inc({ outcome: reason })
      try {
        await o.auditSink.record({
          action: 'runner.register_refused',
          orgId: row?.orgId ?? null,
          actor: row ? { type: 'runner', id: row.runnerInstanceId } : { type: 'anonymous', id: null },
          ...(row ? { target: { type: 'workspace', id: row.workspaceId } } : {}),
          outcome: 'denied',
          details: row ? { reason, runner_instance_id: row.runnerInstanceId } : { reason },
          ip: meta.clientIp,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        })
      } catch (err) {
        meta.log.error('Audit event could not be written', { event: 'audit_failed', route: routeId, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 300) })
      }
    }
    throw new ApiError('unauthenticated', refusalMessage, { details: { reason }, headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"', 'Cache-Control': 'no-store' } })
  }

  const authenticator: Authenticator = {
    async authenticate({ request, route, requestId, clientIp, log }) {
      const want: CredentialKind = route.id === REGISTER_ROUTE_ID ? 'bootstrap' : 'session'
      const token = bearerToken(request.headers.get('authorization'))
      const row = token && runnerTokenKind(token) === want ? await findCredential(o.db, token) : null
      const problem = credentialProblem(row, want, new Date(o.now()))
      if (problem || !row) {
        return refuse(route.id, problem ?? 'token_invalid', problem === 'token_invalid' ? null : row, { requestId, clientIp, userAgent: request.headers.get('user-agent'), log })
      }
      // MCH-9: a runner on a customer's machine is heard only through that machine's connection, and nobody else is heard through it. A token that came
      // out of a machine opens nothing elsewhere, and a machine opens nothing with a token of another one.
      if (row.ownMachineId !== machineOfRequest(request)) return refuse(route.id, 'token_invalid', null, { requestId, clientIp, userAgent: request.headers.get('user-agent'), log })
      const principal: RunnerPrincipal = { kind: 'runner', runnerInstanceId: row.runnerInstanceId, orgId: row.orgId, workspaceId: row.workspaceId, homeWorkspaceId: row.homeWorkspaceId, credentialId: row.id, credential: want, ownMachineId: row.ownMachineId }
      return principal
    },
  }

  const actor = (p: RunnerPrincipal) => ({ type: 'runner' as const, id: p.runnerInstanceId })

  async function register(p: RunnerPrincipal, body: RunnerRegisterRequest, meta: RunnerRequestMeta): Promise<RunnerRegisterResponse> {
    const at = new Date(o.now())
    const provider = providerOf(p)
    const result = await o.db.withOrg(
      p.orgId,
      async (tx): Promise<{ refused: RunnerAuthRefusal; row: CredentialRow | null } | { answer: RunnerRegisterResponse }> => {
        // Locked: a second register with the same token waits here and then sees `used_at`.
        const row = await lockCredential(tx, p.credentialId)
        const problem = credentialProblem(row, 'bootstrap', at)
        if (problem || !row) return { refused: problem ?? 'token_invalid', row }
        const ws = await workspaceRecord(tx, row.workspaceId, provider, o.config, at)
        if (!ws) return { refused: 'instance_stopped', row }
        await markCredentialUsed(tx, row.id, at)
        await forgetHeld(tx, row.workspaceId)
        const sessionToken = newRunnerToken('session')
        const session = await insertCredential(tx, { workspaceId: row.workspaceId, runnerInstanceId: row.runnerInstanceId, kind: 'session', token: sessionToken, at })
        const runnerVersion = SAFE_VERSION.test(body.runnerVersion) ? body.runnerVersion : 'unknown'
        await o.auditSink.record(
          {
            action: 'runner.registered',
            orgId: p.orgId,
            actor: actor(p),
            target: { type: 'workspace', id: row.workspaceId },
            outcome: 'success',
            details: {
              runner_instance_id: row.runnerInstanceId,
              runner_version: runnerVersion,
              protocol_version: body.protocolVersion,
              ...(body.imageDigest && SAFE_DIGEST.test(body.imageDigest) ? { image_digest: body.imageDigest } : {}),
            },
            ip: meta.clientIp,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
          },
          tx,
        )
        const containers = await o.containers?.(tx)
        const phones = await o.phones?.(tx)
        const rules = await rulesVersion(tx, row.homeWorkspaceId)
        const cloudSignIns = await cloudSignInsVersion(tx, row.homeWorkspaceId)
        const personalSecrets = await personalSecretsVersion(tx, row.homeWorkspaceId, o.now())
        const platformUrl = (provider?.runnerPlatformUrl ?? `${o.config.internalTls ? 'https' : 'http'}://${o.config.internalHost}:${o.config.internalPort}`).replace(/\/+$/, '')
        return {
          answer: {
            sessionToken,
            expiresAt: session.expiresAt.toISOString(),
            runnerInstanceId: row.runnerInstanceId,
            workspace: ws.info,
            platform: { issuer: o.config.publicUrl, jwksUrl: `${platformUrl}/internal/v1/jwks.json`, audience: `nexgile-runner:${row.workspaceId}` },
            settings: { heartbeatSeconds, idleStopMinutes: ws.idleStopMinutes },
            ...(containers ? { containers } : {}),
            ...(phones ? { phones } : {}),
            ...(rules !== undefined ? { rulesVersion: rules } : {}),
            ...(cloudSignIns !== undefined ? { cloudSignInsVersion: cloudSignIns } : {}),
            ...(personalSecrets !== undefined ? { personalSecretsVersion: personalSecrets } : {}),
          },
        }
      },
      { name: 'runners.register' },
    )
    if ('refused' in result) return refuse(REGISTER_ROUTE_ID, result.refused, result.row, meta)
    o.metrics.runnerRegister.inc({ outcome: 'ok' })
    meta.log.info('A runner registered', {
      event: 'runner_registered',
      org_id: p.orgId,
      workspace_id: p.workspaceId,
      runner_instance_id: p.runnerInstanceId,
      runner_version: SAFE_VERSION.test(body.runnerVersion) ? body.runnerVersion : 'unknown',
      protocol_version: RUNNER_PROTOCOL_VERSION,
    })
    return result.answer
  }

  async function refresh(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<RunnerRefreshResponse> {
    const at = new Date(o.now())
    const result = await o.db.withOrg(
      p.orgId,
      async (tx): Promise<{ refused: RunnerAuthRefusal; row: CredentialRow | null } | { answer: RunnerRefreshResponse }> => {
        const row = await lockCredential(tx, p.credentialId)
        const problem = credentialProblem(row, 'session', at)
        if (problem || !row) return { refused: problem ?? 'token_invalid', row }
        const sessionToken = newRunnerToken('session')
        const session = await insertCredential(tx, { workspaceId: row.workspaceId, runnerInstanceId: row.runnerInstanceId, kind: 'session', token: sessionToken, at })
        // Calls already sent with the old token finish: it ends 60 s from now (or earlier, when it already ends).
        await revokeCredentialAt(tx, row.id, new Date(at.getTime() + REFRESH_OVERLAP_MS))
        await o.auditSink.record(
          {
            action: 'runner.token_refreshed',
            orgId: p.orgId,
            actor: actor(p),
            target: { type: 'workspace', id: row.workspaceId },
            outcome: 'success',
            details: { runner_instance_id: row.runnerInstanceId },
            ip: meta.clientIp,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
          },
          tx,
        )
        return { answer: { sessionToken, expiresAt: session.expiresAt.toISOString() } }
      },
      { name: 'runners.refresh' },
    )
    if ('refused' in result) return refuse('runner.refresh', result.refused, result.row, meta)
    return result.answer
  }

  async function workspace(p: RunnerPrincipal): Promise<WorkspaceInfo> {
    const ws = await o.db.withOrg(p.orgId, (tx) => workspaceRecord(tx, p.workspaceId, providerOf(p), o.config, new Date(o.now())), { name: 'runners.control_workspace' })
    if (!ws) throw new ApiError('not_found')
    return ws.info
  }

  /** Who works there, or where that is not limited, who of these people does not any more. The workspaces of agents have no people. */
  const workersIn = async (tx: OrgTx, isAgents: boolean | undefined, workspaceId: string, doneFor: readonly string[]): Promise<RunnerPeopleResponse> => {
    if (isAgents) return {}
    const people = await peopleForRunner(tx, workspaceId)
    return people ? { people } : { left: await whoLeft(tx, workspaceId, doneFor, new Date(o.now())) }
  }

  async function people(p: RunnerPrincipal, doneFor: readonly string[] = []): Promise<RunnerPeopleResponse> {
    const out = await o.db.withOrg(p.orgId, async (tx) => {
      const ws = await heartbeatWorkspace(tx, p.workspaceId)
      return ws && (await workersIn(tx, ws.agent, p.homeWorkspaceId, doneFor))
    }, { name: 'runners.people' })
    if (!out) throw new ApiError('not_found')
    return out
  }

  async function heartbeat(p: RunnerPrincipal, body: RunnerHeartbeat, meta: RunnerRequestMeta): Promise<RunnerHeartbeatResponse> {
    const at = new Date(o.now())
    const provider = providerOf(p)
    const featuresNow = featuresFor(p.orgId, p.homeWorkspaceId, meta.log)
    const out = await o.db.withOrg(
      p.orgId,
      async (tx) => {
        const ws = await heartbeatWorkspace(tx, p.workspaceId)
        if (!ws) return null
        const { diskWarning } = await storeHeartbeat(tx, { workspaceId: p.workspaceId, runnerInstanceId: p.runnerInstanceId, heartbeat: body, workspace: ws, at })
        // TIM-4: an agent's workspace that has nothing to do makes room for whoever waits
        if (ws.agent && !heartbeatActive(body)) await lookAtLine(tx, at)
        const record = await workspaceRecord(tx, p.workspaceId, provider, o.config, new Date(o.now()))
        // LST-6: before the watches are written again
        const changed = await takeChanged(tx, p.workspaceId, at)
        await storeWatches(tx, { workspaceId: p.workspaceId, runnerInstanceId: p.runnerInstanceId, heartbeat: body, repositories: record?.info.repositories ?? [] }, meta.log)
        const secretsVersion = await o.keys.secrets.secretsVersion(tx, p.homeWorkspaceId, await secretsOf(tx, p.homeWorkspaceId))
        const protectorKeyId = await o.keys.workspaceKeys.currentKeyId(tx, p.workspaceId)
        // ACC-5: a Specs agent workspace learns that Nexgile's own model came, went or changed (a new version)
        if (ws.specsAgent && o.hostedModel) await syncHostedDelivery(tx, o.hostedModel, at)
        // WEB-17: the organisation's AI settings version; the runner fetches `ai-settings` again when it differs.
        const aiVersion = await aiSettingsVersion(tx)
        const spend = (await o.budgets?.stateFor(tx)) ?? null
        // MCH-12: the same for what the workspace reaches in the company's network; nothing is said where nothing is offered. A machine of the
        // customer is in a network of theirs, and its own administrator says what workspaces there reach (MCH-9, `network.reach`): no relay leads around that
        const systems = p.ownMachineId ? undefined : await o.systems?.().forRunner(tx, p.homeWorkspaceId)
        const systemsVersion = systems && systems.open.length + systems.closed.length > 0 ? systems.version : undefined
        const browserSignInsVersion = (await o.browserSignIns?.().forRunner(tx)) ?? undefined
        const personSourcesVersion = (await o.personSources?.().forRunner(tx, p.homeWorkspaceId))?.version
        const containers = await o.containers?.(tx)
        const phones = await o.phones?.(tx)
        const workers = await workersIn(tx, ws.agent, p.homeWorkspaceId, body.doneFor ?? [])
        // CTL-6: the runner fetches the sets of rules again when it differs
        const rules = await rulesVersion(tx, p.homeWorkspaceId)
        // MCH-13: the runner takes its tokens for clouds away, or asks for them again, when it differs
        const cloudSignIns = await cloudSignInsVersion(tx, p.homeWorkspaceId)
        // CTL-8: the same for the own secrets of the people who work here
        const personalSecrets = await personalSecretsVersion(tx, p.homeWorkspaceId, o.now())
        return { ws, diskWarning, changed, systemsVersion, personSourcesVersion, browserSignInsVersion, rules, cloudSignIns, personalSecrets, containers, phones, workers, repositoriesVersion: record?.info.repositoriesVersion ?? repositoriesVersion([]), secretsVersion, protectorKeyId, aiVersion, spend }
      },
      { name: 'runners.heartbeat' },
    )
    const features = await featuresNow
    if (!out) throw new ApiError('not_found')
    if (out.diskWarning) {
      meta.log.warn("A runner's disk is full", { event: 'runner_disk_full', org_id: p.orgId, workspace_id: p.workspaceId, runner_instance_id: p.runnerInstanceId })
    }
    if (!out.protectorKeyId) {
      meta.log.error('A workspace with a runner has no protector key', { event: 'runner_protector_key_missing', org_id: p.orgId, workspace_id: p.workspaceId, runner_instance_id: p.runnerInstanceId })
      throw new ApiError('unavailable', 'The workspace has no protector key.', { details: { reason: 'protector_key_missing' } })
    }
    return {
      desiredState: out.ws.desiredState === 'running' ? 'running' : 'stopped',
      secretsVersion: out.secretsVersion,
      repositoriesVersion: out.repositoriesVersion,
      protectorKeyId: out.protectorKeyId,
      aiSettingsVersion: out.aiVersion,
      ...features,
      ...(out.spend ? { spend: out.spend } : {}),
      ...(out.systemsVersion !== undefined ? { systemsVersion: out.systemsVersion } : {}),
      ...(out.browserSignInsVersion !== undefined ? { browserSignInsVersion: out.browserSignInsVersion } : {}),
      ...(out.personSourcesVersion !== undefined ? { personSourcesVersion: out.personSourcesVersion } : {}),
      ...(out.rules !== undefined ? { rulesVersion: out.rules } : {}),
      ...(out.cloudSignIns !== undefined ? { cloudSignInsVersion: out.cloudSignIns } : {}),
      ...(out.personalSecrets !== undefined ? { personalSecretsVersion: out.personalSecrets } : {}),
      ...(out.containers ? { containers: out.containers } : {}),
      ...(out.phones ? { phones: out.phones } : {}),
      ...out.workers,
      ...(out.changed.length > 0 ? { changedPullRequests: out.changed } : {}),
    }
  }

  return {
    authenticator,
    register,
    refresh,
    workspace,
    heartbeat,
    people,
    gitCredentials: deliveries.gitCredentials,
    protectorKey: deliveries.protectorKey,
    secrets: deliveries.secrets,
    events: (p, events, meta) => takeEvents(p, events, meta.log),
    runnerBusy,
    heartbeatSeconds,
  }
}
