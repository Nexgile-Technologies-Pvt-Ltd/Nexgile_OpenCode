/**
 * The daily validation of GitLab and generic tokens (PLT-06 step 10), and of what Azure DevOps connections sign in with
 * (RPO-3.1), and of Bitbucket's tokens (RPO-4).
 *
 * - `git.token.validate` (every 24 hours) queues one `git.token.validate_one` per attached connection (dedupe key per
 *   connection and day) and sets the `git_connections{provider,state}` gauge.
 * - `git.token.validate_one` (payload `{ installation_id }`) validates the connection's token as on create (GitLab:
 *   the token self endpoint, user and target; generic: `info/refs` of each repository; Azure DevOps: the sign-in, the
 *   organisation, the access level and the repositories, `azure-devops/organisation.ts`;
 *   Bitbucket: the repositories of the place, `bitbucket/cloud.ts`):
 *   behind a relay: the relay, which has the credential (RPO-9, also right after it says that the server refused or took it):
 *   - the host accepts it: `state = 'valid'`, `validated_at` now, the scopes, push right and expiry it reports;
 *   - the host refuses it (401 or 403, a missing scope, a revoked or personal token): `state = 'invalid'`;
 *   - `token_expires_at` has passed: `state = 'expired'` without calling the host;
 *   - the host cannot be reached (timeout, 5xx, DNS, an address that may not be called, a repository gone): the state
 *     stays and `last_error` says why, because only the host's refusal proves a token bad.
 *   A move from `valid` to `invalid` or `expired` notifies the owners and admins (`git.token_invalid`, once a day at
 *   most) and is audited `git.connection.validation_failed` with operation `daily`. A valid token that expires within
 *   14 days, then 3, notifies them `git.token_expiring` (dedupe keys `git-token-expiring:<id>:14` and `…:3`).
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Gauge, MetricsRegistry } from '../../observability/metrics.ts'
import { SafeFetchError } from '../../http/safe-fetch.ts'
import { PATIENCE_JOB_MS } from './azure-devops/api.ts'
import { azureApi, azureProblem } from './azure-devops/connection.ts'
import { checkCredential, credentialOfStored } from './azure-devops/entra.ts'
import { inspectOrganisation } from './azure-devops/organisation.ts'
import { gitUsernameOf } from './bitbucket/api.ts'
import { bitbucketApi, bitbucketProblem, inspectPlace } from './bitbucket/connection.ts'
import { placeOfConnection } from './bitbucket/place.ts'
import { isTokenProvider, isTurnedOff, knownAtBitbucket, probeAll, rulesOf, TOKEN_PROVIDERS, type GitTokenDeps, type TokenProvider } from './connections.ts'
import { allAttachedInstallations, getInstallation } from './github/store.ts'
import { ConnectionInputError, HostUnavailableError, validateGitLabToken } from './gitlab.ts'
import { readRelayedServer } from './relay-connection.ts'
import { credentialOf, recordValidation, tokenOf, type CredentialState } from './token-store.ts'

export const TOKEN_VALIDATE_JOB = 'git.token.validate'
export const TOKEN_VALIDATE_ONE_JOB = 'git.token.validate_one'
const DAY_MS = 86_400_000
/** How long a relay has for the list of a server's repositories. */
const RELAY_MS = 60_000
/** Days before expiry at which owners and admins are told, latest last. */
export const EXPIRY_NOTICE_DAYS = [14, 3] as const

/** One connection's check, soon: `key` tells one reason from the next. */
export const enqueueTokenValidation = (queue: JobQueue, tx: OrgTx, installationId: string, key: string): Promise<string> =>
  queue.enqueue({ kind: TOKEN_VALIDATE_ONE_JOB, orgId: tx.orgId, payload: { installation_id: installationId }, dedupeKey: `${TOKEN_VALIDATE_ONE_JOB}:${installationId}:${key}` }, tx)

export type ValidationResult = 'valid' | 'invalid' | 'expired' | 'unreachable'

const gauges = new WeakMap<MetricsRegistry, Gauge>()
function connectionsGauge(registry: MetricsRegistry): Gauge {
  let g = gauges.get(registry)
  if (!g) {
    g = registry.gauge('git_connections', 'GitLab, generic, Azure DevOps and Bitbucket connections, by provider and credential state (set by the daily git.token.validate).', ['provider', 'state'])
    gauges.set(registry, g)
  }
  return g
}

async function ownersAndAdmins(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('git_tokens.managers')<{ user_id: string }>`
    select user_id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin') order by user_id`
  return rows.map((r) => r.user_id)
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10)

/** Validates one connection's token and records the verdict; null when there is no attached connection. */
export async function validateConnection(deps: GitTokenDeps, orgId: string, installationId: string): Promise<{ result: ValidationResult; state: CredentialState } | null> {
  const read = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const installation = await getInstallation(tx, installationId)
      if (!installation || installation.removedAt || !isTokenProvider(installation.provider)) return null
      const credential = await credentialOf(tx, installationId)
      if (!credential) return null
      const repos = await tx.named('git_tokens.repository_urls')<{ clone_url: string }>`select clone_url from repositories where installation_id = ${installationId} and removed_at is null order by clone_url`
      return { installation, credential, token: await tokenOf(tx, deps.decryptForOrg, installationId), cloneUrls: repos.map((r) => r.clone_url), atBitbucket: await knownAtBitbucket(tx, installation) }
    },
    { name: 'git_tokens.validate_read' },
  )
  if (!read || !read.token) return null
  const provider = read.installation.provider as TokenProvider
  if (isTurnedOff(deps, orgId, provider)) return null
  const { credential } = read
  // A connection made in the browser is labelled with its host, which two connections can have: the page shows the account
  const label = credential.label === credential.host ? read.installation.accountLogin : credential.label
  const now = new Date(deps.now())

  let verdict: { state: CredentialState; result: ValidationResult; lastError: string | null; scopes?: string[]; canPush?: boolean; tokenExpiresAt?: Date | null; username?: string; reason?: string }
  if (credential.tokenExpiresAt && credential.tokenExpiresAt.getTime() <= now.getTime()) {
    verdict = { state: 'expired', result: 'expired', lastError: `the token expired on ${credential.tokenExpiresAt.toISOString()}`, reason: 'token_expired' }
  } else {
    try {
      if (credential.relay) {
        if (!deps.relay?.enabled(orgId)) return null
        const { kind, source, connectionId } = credential.relay
        const { canPush, username } = await readRelayedServer(deps.relay, orgId, connectionId, { ref: source, kind, address: credential.baseUrl }, AbortSignal.timeout(RELAY_MS))
        verdict = { state: 'valid', result: 'valid', lastError: null, canPush, username }
      } else if (provider === 'gitlab') {
        const info = await validateGitLabToken(credential.baseUrl, read.token, rulesOf(deps))
        verdict = { state: 'valid', result: 'valid', lastError: null, scopes: info.scopes, canPush: info.canPush, tokenExpiresAt: info.expiresAt }
      } else if (provider === 'azure_devops') {
        const signIn = credentialOfStored(credential, read.token)
        checkCredential(signIn, now.getTime())
        const info = await inspectOrganisation(azureApi(deps, rulesOf(deps), credential.baseUrl, signIn, PATIENCE_JOB_MS), signIn)
        verdict = { state: 'valid', result: 'valid', lastError: null, scopes: info.scopes, canPush: info.canPush }
      } else if (provider === 'bitbucket') {
        const at = { baseUrl: credential.baseUrl, host: credential.host }
        const info = await inspectPlace(bitbucketApi(deps, rulesOf(deps), at, read.token, 'job'), placeOfConnection({ ...at, ...read.installation }), read.atBitbucket, now.getTime(), null)
        verdict = { state: 'valid', result: 'valid', lastError: null, scopes: info.scopes, canPush: info.canPush, username: gitUsernameOf(info.account) }
      } else {
        const probes = read.cloneUrls.length > 0 ? await probeAll(read.cloneUrls, { baseUrl: credential.baseUrl, host: credential.host }, { username: credential.username, token: read.token }, rulesOf(deps)) : []
        verdict = { state: 'valid', result: 'valid', lastError: null, ...(probes.length > 0 ? { canPush: probes.every((p) => p.probe.canPush) } : {}) }
      }
    } catch (err) {
      const problem = provider === 'azure_devops' ? azureProblem(err) : provider === 'bitbucket' ? bitbucketProblem(err) : null
      if (credential.relay && err instanceof ConnectionInputError) {
        const isRefused = err.reason === 'credential_refused'
        verdict = { state: isRefused ? 'invalid' : credential.state, result: isRefused ? 'invalid' : 'unreachable', lastError: err.message, reason: err.reason }
      } else if (problem?.refused) {
        const expired = problem.error.reason === 'credential_expired'
        verdict = { state: expired ? 'expired' : 'invalid', result: expired ? 'expired' : 'invalid', lastError: problem.error.message, reason: problem.error.reason }
      } else if (problem) {
        verdict = { state: credential.state, result: 'unreachable', lastError: problem.error.message, reason: problem.error.reason }
      } else if (err instanceof ConnectionInputError && err.path === 'token') {
        verdict = { state: 'invalid', result: 'invalid', lastError: err.message, reason: err.reason }
      } else if (err instanceof ConnectionInputError || err instanceof HostUnavailableError || err instanceof SafeFetchError) {
        // the host could not say: the state stays
        verdict = { state: credential.state, result: 'unreachable', lastError: err.message.slice(0, 2000), reason: err.reason }
      } else throw err
    }
  }
  deps.onValidation?.(provider, verdict.result === 'expired' ? 'invalid' : verdict.result)

  const became = credential.state === 'valid' && verdict.state !== 'valid'
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      // a rotation or a removal since the read wins
      const current = await credentialOf(tx, installationId, { lock: true })
      if (!current || current.rotatedAt?.getTime() !== credential.rotatedAt?.getTime()) return
      if (verdict.result === 'unreachable') {
        await tx.named('git_tokens.last_error')`update git_token_credentials set last_error = ${verdict.lastError} where installation_id = ${installationId}`
      } else {
        await recordValidation(tx, installationId, {
          state: verdict.state,
          validatedAt: now,
          lastError: verdict.lastError,
          ...(verdict.scopes ? { scopes: verdict.scopes } : {}),
          ...(verdict.canPush !== undefined ? { canPush: verdict.canPush } : {}),
          ...(verdict.tokenExpiresAt !== undefined ? { tokenExpiresAt: verdict.tokenExpiresAt } : {}),
          ...(verdict.username !== undefined ? { username: verdict.username } : {}),
        })
      }
      // a host that does not say when the credential ends (Azure DevOps, Bitbucket): the day that was given, or the certificate's
      const expiresAt = verdict.state === 'valid' ? (verdict.tokenExpiresAt === undefined ? credential.tokenExpiresAt : verdict.tokenExpiresAt) : null
      const recipients = became || expiresAt ? await ownersAndAdmins(tx) : []
      if (became) {
        await deps.auditSink.record(
          {
            action: 'git.connection.validation_failed',
            orgId: tx.orgId,
            actor: { type: 'system', id: null },
            target: { type: 'git_installation', id: installationId },
            outcome: 'failure',
            details: { provider, host: credential.host, reason: (verdict.reason ?? verdict.state).slice(0, 40), operation: 'daily' },
          },
          tx,
        )
        if (recipients.length > 0 && deps.notifier) {
          await deps.notifier.notify(tx, {
            type: 'git.token_invalid',
            orgId: tx.orgId,
            recipients,
            payload: { installationId, host: credential.host, label, expiresAt: credential.tokenExpiresAt ? credential.tokenExpiresAt.toISOString() : null, ...(credential.relay ? { relay: true } : {}) },
            // of each credential: one that was replaced today and stops working today is told as well
            dedupeKey: `git-token-invalid:${installationId}:${credential.rotatedAt?.getTime() ?? 'first'}:${dayOf(now)}`,
          })
        }
      }
      if (expiresAt && recipients.length > 0 && deps.notifier) {
        const daysLeft = (expiresAt.getTime() - now.getTime()) / DAY_MS
        // the latest threshold reached: 3 once there are 3 days or fewer left, else 14
        const due = [...EXPIRY_NOTICE_DAYS].reverse().find((d) => daysLeft <= d)
        if (due !== undefined) {
          await deps.notifier.notify(tx, {
            type: 'git.token_expiring',
            orgId: tx.orgId,
            recipients,
            payload: { installationId, host: credential.host, label, expiresAt: expiresAt.toISOString() },
            // of each end: a token that took the place of one which was about to end is told before its own end
            dedupeKey: `git-token-expiring:${installationId}:${due}:${dayOf(expiresAt)}`,
          })
        }
      }
    },
    { name: 'git_tokens.validate' },
  )
  deps.logger.info('Git connection revalidated', {
    event: 'git_connection_validated',
    result: verdict.result,
    provider,
    host: credential.host,
    installation_id: installationId,
    operation: 'daily',
    ...(verdict.reason ? { reason: verdict.reason } : {}),
  })
  return { result: verdict.result, state: verdict.state }
}

/** Connections by provider and state, across organisations (system task `git.sync`; counts only). */
async function countConnections(deps: GitTokenDeps): Promise<Array<{ provider: string; state: string; n: number }>> {
  return deps.db.system(
    'git.sync',
    (tx) => tx.named('git_tokens.count')<{ provider: string; state: string; n: number }>`
      select i.provider, c.state, count(*)::int as n
      from git_token_credentials c join git_installations i on i.id = c.installation_id
      where i.removed_at is null group by i.provider, c.state`,
    { name: 'git_tokens.count' },
  )
}

export function registerTokenValidateJobs(registry: JobRegistry, deps: () => GitTokenDeps, metrics?: MetricsRegistry): void {
  if (!registry.has(TOKEN_VALIDATE_ONE_JOB)) {
    registry.register(TOKEN_VALIDATE_ONE_JOB, {
      samplePayload: { installation_id: '01934f5e-7a1b-7c3d-8e9f-00000000000a' },
      maxAttempts: 3,
      async handler(payload, ctx) {
        const installationId = String(payload.installation_id ?? '')
        if (!ctx.orgId || !installationId) throw new Error('git.token.validate_one needs an organisation and installation_id')
        await validateConnection({ ...deps(), db: ctx.db }, ctx.orgId, installationId)
      },
    })
  }
  if (!registry.has(TOKEN_VALIDATE_JOB)) {
    registry.register(TOKEN_VALIDATE_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const day = dayOf(ctx.now())
        const all = await allAttachedInstallations(ctx.db, TOKEN_PROVIDERS)
        for (const { orgId, id } of all) {
          await ctx.queue.enqueue({ kind: TOKEN_VALIDATE_ONE_JOB, orgId, payload: { installation_id: id }, dedupeKey: `${TOKEN_VALIDATE_ONE_JOB}:${id}:${day}` })
        }
        if (metrics) {
          const gauge = connectionsGauge(metrics)
          for (const provider of TOKEN_PROVIDERS) for (const state of ['valid', 'invalid', 'expired']) gauge.set(0, { provider, state })
          for (const r of await countConnections({ ...deps(), db: ctx.db })) gauge.set(r.n, { provider: r.provider, state: r.state })
        }
        ctx.log.info('Git tokens queued for validation', { event: 'git_tokens_validate_queued', connections: all.length })
      },
    })
  }
}
