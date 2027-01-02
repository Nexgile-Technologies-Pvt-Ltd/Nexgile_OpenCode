/**
 * What the platform hands a runner (PLT-15 steps 3 and 4): Git credentials, the protector key of its credential
 * file, and the workspace's secrets. Each answer is for the credential's own workspace only, is never cached by
 * platform-api (beyond PLT-05's in-memory token cache), is sent with `Cache-Control: no-store`, and is audited:
 *
 * - `git-credentials`: one GitHub installation token per installation of the workspace's repositories (or of the
 *   subset asked for, which must be the workspace's: anything else is 403 before GitHub is called; one that is opened
 *   on demand, RPO-5.1, only when it is asked for), narrowed to
 *   those repositories and to PLT-05's `runner` permission set; and one entry per GitLab or generic connection of
 *   them (PLT-06's `tokenCredential`), or per Azure DevOps connection (RPO-3.3: an access token its service principal
 *   gets from Microsoft first). A connection whose token is not valid is listed in `unavailable` with PLT-06's
 *   message instead (RUN-19: before, the whole answer was a 409 `credential_invalid`, which stopped GitHub too).
 *   With several GitHub installations, one that gives no token (suspended, removed) is left out and logged; the answer
 *   is its refusal only when no installation gave one (RPO-5.1).
 *   `host` and `apiUrl` are `GITHUB_WEB_URL` and `GITHUB_API_URL` as the runner reaches them (the provider's
 *   `reachableFromRunner`), so the host always matches the `cloneUrl` of `register`; so are a GitLab or generic
 *   entry's `host` and `baseUrl`. Audited by PLT-05's token service: `git.token.issued` with purpose `runner` and the
 *   runner instance.
 * - `protector-key`: PLT-09's `workspaceProtectorKey` (the current key and the retired ones). Audited
 *   `runner.protector_key_delivered` with the key ids, never a key.
 * - `secrets`: PLT-09's resolved secrets of the workspace, with the built-in OAuth client values of
 *   `getPlatformSecret` under the names the engine reads (a workspace or shared organisation secret of the same name
 *   wins), and their `version` (the heartbeat's `secretsVersion`), read in one transaction. Audited
 *   `secret.delivered` (names only) once per runner instance and version (`runner_deliveries`).
 *
 * A value handed out here never reaches a log line, an audit row, a job payload or an error message.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CODE_IMPORT_FOLDERS, CODE_IMPORT_KINDS, type CodeImportKind } from '@nexgile/platform-client'
import type { GitCredential, GitCredentialsRequest, GitCredentialsResponse, GitCredentialUnavailable, GitTokenCredential, ProtectorKeyResponse, WorkspaceSecretsResponse } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { RunnerPrincipal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../git/github/tokens.ts'
import { githubUnavailable } from '../git/handlers.ts'
import type { GitServices } from '../git/index.ts'
import type { KeyServices } from '../keys/index.ts'
import { relayedServerUrl } from '../../relay/workspace-git.ts'
import { IMPORT_TOKEN_USER, importsBaseUrl, signImportToken } from '../../specs/code-imports/token.ts'
import { inWorkspace } from '../../specs/code-imports/workspaces.ts'
import { WorkspaceKeyMissingError } from '../keys/workspace-keys.ts'
import { secretsOf } from '../rule-sets/hold.ts'
import type { RunnerRequestMeta } from './control.ts'
import type { RunnerProvider } from './provider.ts'
import type { WorkspaceRow } from './store.ts'
import type { GitTokenDeps } from '../git/connections.ts'
import { azureRunnerTokens } from '../git/azure-devops/runner-token.ts'
import { GitTokenUnavailableError, hostProviderOf, tokenCredential } from '../git/token-credentials.ts'

/** The most installations one `git-credentials` answer holds (`GitCredentialsResponse`). */
export const MAX_GIT_CREDENTIALS = 20
/** The most secret names one `secret.delivered` row lists (`count` has them all). */
export const DELIVERED_NAMES_MAX = 200

export interface RunnerDeliveriesOptions {
  config: PlatformConfig
  db: Db
  auditSink: AuditSink
  /** PLT-05's services; null when the app was built without them (tests). */
  git: () => Pick<GitServices, 'tokens' | 'botIdentity' | 'now'> | null
  /** PLT-06's GitLab and generic connections; null: none (their repositories get no entry). */
  gitTokens?: () => GitTokenDeps | null
  keys: Pick<KeyServices, 'workspaceKeys' | 'secrets' | 'signWithPlatformKey'>
  /** DBR-1.2, RPO-17: whether runners may read the organisation's imports of this kind (`specs.code_imports`, `specs.code_uploads`; default yes). */
  importsEnabled?: (orgId: string, kind: CodeImportKind) => boolean
  /** What runs the runner's workspace: how it reaches an address. */
  providerOf: (ws: Pick<WorkspaceRow, 'orgId' | 'ownMachineId'>) => RunnerProvider | null
  now: () => number
}

export interface RunnerDeliveries {
  gitCredentials(p: RunnerPrincipal, body: GitCredentialsRequest, meta: RunnerRequestMeta): Promise<GitCredentialsResponse>
  protectorKey(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<ProtectorKeyResponse>
  secrets(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<WorkspaceSecretsResponse>
}

interface WorkspaceRepository {
  id: string
  fullName: string
  installationId: string | null
  provider: string
  cloneUrl: string
  /** RPO-5.1: opened on demand. */
  reading: boolean
  /** RPO-9: its server is behind a relay. */
  relayed: boolean
}

/** The workspace's connected repositories (not removed), with their installation. */
async function workspaceRepositories(tx: OrgTx, workspaceId: string): Promise<WorkspaceRepository[] | null> {
  const ws = await tx.named('runners.delivery_workspace')<{ id: string }>`
    select id from workspaces where org_id = ${tx.orgId} and id = ${workspaceId} and state <> 'deleted'`
  if (ws.length === 0) return null
  const rows = await tx.named('runners.delivery_repositories')<{ id: string; full_name: string; installation_id: string | null; provider: string; clone_url: string; reading: boolean; relayed: boolean }>`
    select r.id, r.full_name, r.installation_id, r.provider, r.clone_url, wr.reading, c.relay_source is not null as relayed
    from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
    join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
    left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and r.removed_at is null and ${inWorkspace(tx)}
    order by wr.position, r.id`
  return rows.map((r) => ({ id: r.id, fullName: r.full_name, installationId: r.installation_id, provider: r.provider, cloneUrl: r.clone_url, reading: r.reading, relayed: r.relayed }))
}

/** `host[:port]` of a URL as Git's credential protocol sends it (the port only when the URL has one). */
export function gitHostOf(url: string): string {
  return new URL(url).host
}

/**
 * A Git connection's entry as the runner reaches its server, like the repositories' `cloneUrl` (the made-up GitLab of the Docker dev
 * stack). The address people use stays beside it as `webUrl`: the server names its merge requests by that one, and without it a
 * thread's Merge it answered "Merge requests are not available for this Git host".
 */
export function asRunnerReaches(c: GitTokenCredential, reachable: (url: string) => string): GitTokenCredential {
  if (!c.baseUrl) return c
  const own = c.baseUrl.replace(/\/+$/, '')
  const baseUrl = reachable(c.baseUrl).replace(/\/+$/, '')
  return { ...c, host: gitHostOf(baseUrl), baseUrl, ...(baseUrl !== own && !c.webUrl ? { webUrl: own } : {}) }
}

export function createRunnerDeliveries(o: RunnerDeliveriesOptions): RunnerDeliveries {
  const actor = (p: RunnerPrincipal) => ({ type: 'runner' as const, id: p.runnerInstanceId })

  async function gitCredentials(p: RunnerPrincipal, body: GitCredentialsRequest, meta: RunnerRequestMeta): Promise<GitCredentialsResponse> {
    const provider = o.providerOf({ orgId: p.orgId, ownMachineId: p.ownMachineId ?? null })
    const reachable = (url: string) => provider?.reachableFromRunner(url) ?? url
    const repos = await o.db.withOrg(p.orgId, (tx) => workspaceRepositories(tx, p.homeWorkspaceId), { name: 'runners.git_credentials' })
    if (!repos) throw new ApiError('not_found')
    let chosen = repos.filter((r) => !r.reading)
    if (body.repositoryIds !== undefined) {
      const own = new Map(repos.map((r) => [r.id.toLowerCase(), r]))
      const asked = [...new Set(body.repositoryIds.map((id) => id.toLowerCase()))]
      if (asked.some((id) => !own.has(id))) {
        meta.log.warn('A runner asked for Git credentials of a repository that is not its workspace’s', {
          event: 'runner_git_credentials_refused',
          org_id: p.orgId,
          workspace_id: p.workspaceId,
          runner_instance_id: p.runnerInstanceId,
          asked: asked.length,
        })
        throw new ApiError('forbidden', 'A repository asked for is not one of this workspace.', { details: { reason: 'repository_not_in_workspace' } })
      }
      chosen = asked.map((id) => own.get(id)!)
      if (chosen.length === 0) return { credentials: [] }
    }
    if (body.use) chosen = chosen.filter((r) => r.provider === 'github')
    const byInstallation = new Map<string, WorkspaceRepository[]>()
    const byConnection = new Map<string, WorkspaceRepository[]>()
    const imports = chosen.filter((r) => r.provider === 'import')
    for (const r of chosen) {
      if (!r.installationId || r.provider === 'import') continue
      const into = r.provider === 'github' ? byInstallation : byConnection
      const list = into.get(r.installationId) ?? []
      list.push(r)
      into.set(r.installationId, list)
    }
    if (byInstallation.size === 0 && byConnection.size === 0 && imports.length === 0) return { credentials: [] }
    if (byInstallation.size + byConnection.size + (imports.length > 0 ? 1 : 0) > MAX_GIT_CREDENTIALS) {
      throw new ApiError('conflict', `The workspace's repositories come from more than ${MAX_GIT_CREDENTIALS} Git installations and connections.`, { details: { reason: 'too_many_installations' } })
    }
    const credentials: GitCredential[] = []
    const unavailable: GitCredentialUnavailable[] = []
    const ownToken = () => signImportToken(o.keys, o.config.publicUrl, { orgId: p.orgId, workspaceId: p.homeWorkspaceId }, o.now())
    // DBR-1.2, RPO-17: the imports of the workspace, read from this service with a token of its own (git-http.ts)
    if (imports.length > 0) {
      const baseUrl = reachable(importsBaseUrl(o.config))
      const host = gitHostOf(baseUrl)
      const names: string[] = []
      for (const kind of CODE_IMPORT_KINDS) {
        const mine = imports.map((r) => r.fullName).filter((name) => name.startsWith(`${CODE_IMPORT_FOLDERS[kind]}/`)).sort()
        if (mine.length === 0) continue
        if (o.importsEnabled?.(p.orgId, kind) ?? true) names.push(...mine)
        else unavailable.push({ provider: 'generic', host, repositories: mine, reason: 'credential_invalid', message: `${kind === 'database' ? 'Imported databases are' : 'Uploaded code is'} turned off for now.` })
      }
      if (names.length > 0) {
        const { token, expiresAt } = await ownToken()
        credentials.push({ provider: 'generic', host, username: IMPORT_TOKEN_USER, token, expiresAt, repositories: names, baseUrl, scopes: [] })
      }
    }
    // PLT-06: GitLab and generic connections first (no host is called: their tokens are stored), and Azure DevOps', whose
    // service principal signs in at Microsoft before the transaction (RPO-3.3)
    if (byConnection.size > 0) {
      const tokens = o.gitTokens?.() ?? null
      if (!tokens) throw new ApiError('unavailable', 'Git connections are not available on this service.', { details: { reason: 'git_connections_unavailable' } })
      const issued = await azureRunnerTokens(tokens, p.orgId, [...byConnection].filter(([, list]) => list[0]!.provider === 'azure_devops').map(([id]) => id))
      await o.db.withOrg(
        p.orgId,
        async (tx) => {
          for (const [installationId, list] of byConnection) {
            const names = list.map((r) => r.fullName)
            try {
              const c = await tokenCredential(tokens, tx, installationId, names, { runnerInstanceId: p.runnerInstanceId, requestId: meta.requestId }, issued.get(installationId), async (id) => ({ ...(await ownToken()), baseUrl: relayedServerUrl(o.config, id) }))
              credentials.push(asRunnerReaches(c, reachable))
            } catch (err) {
              if (!(err instanceof GitTokenUnavailableError)) throw err
              // RUN-19: this connection's repositories fail with PLT-06's message; the other entries are still handed out
              unavailable.push({ provider: hostProviderOf(list[0]!.provider), host: gitHostOf(reachable(list[0]!.relayed ? importsBaseUrl(o.config) : list[0]!.cloneUrl)), repositories: [...names].sort(), reason: err.reason, message: err.message })
            }
          }
        },
        { name: 'runners.git_token_credentials' },
      )
      if (unavailable.length > 0) {
        meta.log.warn('A runner got no token for a Git connection whose token is not valid', { event: 'runner_git_credentials_unavailable', org_id: p.orgId, workspace_id: p.workspaceId, runner_instance_id: p.runnerInstanceId, hosts: unavailable.map((u) => u.host) })
      }
    }
    const answer = (): GitCredentialsResponse => (unavailable.length > 0 ? { credentials, unavailable } : { credentials })
    if (byInstallation.size === 0) return answer()
    const git = o.git()
    if (!git?.tokens) throw new ApiError('unavailable', 'The GitHub App is not configured on this service.', { details: { reason: 'github_app_not_configured' } })
    const host = gitHostOf(reachable(o.config.github.webUrl))
    const apiUrl = reachable(o.config.github.apiUrl).replace(/\/+$/, '')
    // RPO-5.1: one GitHub account that suspended or removed the App does not stop the repositories of the others
    let refused: unknown = null
    let minted = 0
    for (const [installationId, list] of byInstallation) {
      let token
      try {
        token = await git.tokens.installationToken({
          orgId: p.orgId,
          installationId,
          repositoryIds: list.map((r) => r.id),
          permissionSet: body.use ? `runner_${body.use}` : 'runner',
          purpose: 'runner',
          runnerInstanceId: p.runnerInstanceId,
          requestId: meta.requestId,
        })
      } catch (err) {
        if (!(err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError)) githubUnavailable(err, git.now())
        refused = err
        meta.log.warn('A runner got no token for a GitHub installation', { event: 'runner_git_credentials_refused_by_github', org_id: p.orgId, workspace_id: p.workspaceId, runner_instance_id: p.runnerInstanceId, installation_id: installationId, reason: err.reason })
        continue
      }
      let bot
      try {
        bot = await git.botIdentity(token.token)
      } catch (err) {
        githubUnavailable(err, git.now())
      }
      minted++
      credentials.push({
        provider: 'github',
        host,
        apiUrl,
        username: 'x-access-token',
        token: token.token,
        expiresAt: token.expiresAt,
        repositories: token.repositories.length > 0 ? token.repositories : list.map((r) => r.fullName).sort(),
        botLogin: bot.login,
        commitIdentity: { name: bot.commitName, email: bot.commitEmail },
      })
    }
    if (minted === 0) githubUnavailable(refused, git.now())
    return answer()
  }

  async function protectorKey(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<ProtectorKeyResponse> {
    let keys
    try {
      keys = await o.keys.workspaceKeys.workspaceProtectorKey(p.orgId, p.workspaceId)
    } catch (err) {
      if (err instanceof WorkspaceKeyMissingError) {
        meta.log.error('A workspace with a runner has no protector key', { event: 'runner_protector_key_missing', org_id: p.orgId, workspace_id: p.workspaceId, runner_instance_id: p.runnerInstanceId })
        throw new ApiError('unavailable', 'The workspace has no protector key.', { details: { reason: 'protector_key_missing' } })
      }
      throw err
    }
    const encode = (key: Uint8Array) => {
      const text = Buffer.from(key).toString('base64')
      key.fill(0)
      return text
    }
    const answer: ProtectorKeyResponse = {
      keyId: keys.keyId,
      key: encode(keys.key),
      previous: keys.previous.slice(0, 100).map((k) => ({ keyId: k.keyId, key: encode(k.key) })),
    }
    await o.auditSink.record({
      action: 'runner.protector_key_delivered',
      orgId: p.orgId,
      actor: actor(p),
      target: { type: 'workspace', id: p.workspaceId },
      outcome: 'success',
      // Field names avoid "key", which the audit writer would replace with [REDACTED].
      details: { runner_instance_id: p.runnerInstanceId, current_id: answer.keyId, previous_ids: answer.previous.map((k) => k.keyId).slice(0, 20) },
      ip: meta.clientIp,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    })
    return answer
  }

  async function secrets(p: RunnerPrincipal, meta: RunnerRequestMeta): Promise<WorkspaceSecretsResponse> {
    const at = new Date(o.now())
    return o.db.withOrg(
      p.orgId,
      async (tx) => {
        const ws = await tx.named('runners.delivery_workspace')<{ id: string }>`
          select id from workspaces where org_id = ${tx.orgId} and id = ${p.homeWorkspaceId} and state <> 'deleted'`
        if (ws.length === 0) throw new ApiError('not_found')
        const { env, platformEnv, version } = await o.keys.secrets.resolveWithVersion(tx, p.homeWorkspaceId, await secretsOf(tx, p.homeWorkspaceId))
        const first = await tx.named('runners.delivery_record')<{ version: string }>`
          insert into runner_deliveries (org_id, runner_instance_id, kind, version, delivered_at)
          values (${tx.orgId}, ${p.runnerInstanceId}, 'secrets', ${version}, ${at})
          on conflict (runner_instance_id, kind, version) do nothing
          returning version`
        if (first.length > 0) {
          const names = Object.keys(env).sort()
          const platformNames = Object.keys(platformEnv).sort()
          await o.auditSink.record(
            {
              action: 'secret.delivered',
              orgId: p.orgId,
              actor: actor(p),
              target: { type: 'workspace', id: p.workspaceId },
              outcome: 'success',
              details: {
                runner_instance_id: p.runnerInstanceId,
                version,
                count: names.length,
                names: names.slice(0, DELIVERED_NAMES_MAX),
                ...(platformNames.length > 0 ? { platform_names: platformNames } : {}),
              },
              ip: meta.clientIp,
              userAgent: meta.userAgent,
              requestId: meta.requestId,
            },
            tx,
          )
        }
        return { env, platformEnv, version }
      },
      { name: 'runners.secrets' },
    )
  }

  return { gitCredentials, protectorKey, secrets }
}
