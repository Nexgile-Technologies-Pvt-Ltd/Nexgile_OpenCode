/**
 * What the tests of Git through a relay share (RPO-9, #983): the relay's world with the switch `cloud.git_relay` on, the connections to
 * Git servers going through it, and workspaces whose runner asks for its repositories and tokens as a real one does.
 */
import { randomUUID } from 'node:crypto'
import type { RelayGitHost, RelayRepository } from '@nexgile/platform-client'
import type { GitCredentialsResponse } from '@nexgile/platform-client/internal'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { testConfig, type PlatformConfig } from '../../config.ts'
import type { AppDeps } from '../../http/deps.ts'
import { A, log, P, w } from '../../knowledge/__tests__/sync-world.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../../modules/git/connections.ts'
import { enqueueTokenSync } from '../../modules/git/token-jobs.ts'
import { enqueueTokenValidation } from '../../modules/git/token-validate.ts'
import { runnerBusyFrom } from '../../modules/runners/heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { app, call, closeRelayWorld, flip, ok, openRelayWorld, paired, relays } from './relay-world.ts'
import type { RelayDeps } from '../service.ts'
import type { MadeUpRelay } from './made-up-relay.ts'

export let gitTokens: GitTokenDeps
let runners: RunnerServices
let provider: FakeRunnerProvider
let n = 0

/** `more`: of the relay's service (../systems/__tests__/systems-world.ts). */
export async function openGitWorld(slug: string, more: Partial<RelayDeps> = {}, others: () => Partial<AppDeps> = () => ({})): Promise<void> {
  const base = testConfig()
  const config: PlatformConfig = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  const now = () => w.clock.now
  await openRelayWorld(slug, {
    relay: {
      onGitServers: async (tx, installationIds) => {
        for (const id of installationIds) {
          await enqueueTokenSync(w.deps.git.queue, tx, id, `relay:${now()}`)
          await enqueueTokenValidation(w.deps.git.queue, tx, id, `relay:${now()}`)
        }
      },
      ...more,
    },
    deps: () => {
      const metrics = createHttpMetrics()
      provider = new FakeRunnerProvider({ registers: true })
      runners = createRunnerServices({ config, db: w.t.db, logger: log.logger, metrics, auditSink: w.deps.auditSink, keys: w.deps.keys, now, provider, inProcess: false, activity: { openConnections: async () => 0, runnerBusy: runnerBusyFrom(w.t.db, now) } })
      gitTokens = createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: w.deps.auditSink, logger: log.logger, keys: w.deps.keys, registry: metrics.registry, now, bitbucketEnabled: () => true, relay: relays.git })
      return { runners, metrics, gitTokens, ...others() }
    },
  })
  await flip('cloud.git_relay', true)
}
export async function closeGitWorld(): Promise<void> {
  provider?.close()
  await closeRelayWorld()
}
/** Before each test: no relay, no connection of a Git server and no workspace, and an hour later, so that no limit is near. */
export async function clearGit(): Promise<void> {
  w.clock.now += 3_600_000
  await w.t.admin`update workspaces set state = 'deleted', deleted_at = now() where state <> 'deleted'`
  await w.t.admin`delete from workspace_repositories`
  await w.t.admin`delete from git_installations where provider <> 'github'`
  await w.t.admin`delete from knowledge_connections`
  await flip('specs.knowledge_relay', true)
  await flip('cloud.git_relay', true)
}

// ── a server that a relay tells of ───────────────────────────────────────────

export const HOST: RelayGitHost = { ref: 'gitlab', name: 'GitLab of the plant', kind: 'gitlab', address: 'https://git.plant.internal', webhooks: true, list: 'a'.repeat(16), problem: null }
export const repository = (id: number, fullName: string, over: Partial<RelayRepository> = {}): RelayRepository => ({
  externalId: String(id), fullName, clonePath: `/${fullName}.git`, webPath: `/${fullName}`, defaultBranch: 'main', private: true, archived: false, pushedAt: '2026-12-01T10:00:00.000Z', push: true, ...over,
})
export const TWO = [repository(7, 'plant/control'), repository(8, 'plant/read-me', { push: false })]

/** A relay that tells of this server. */
export async function pairedWithGit(host: RelayGitHost = HOST): Promise<{ id: string; relay: MadeUpRelay }> {
  const made = await paired()
  made.relay.git = [host]
  await made.relay.work({ free: 0, freeGit: 0 })
  return made
}

export interface ConnectedServer {
  /** The connection of the relay. */
  id: string
  relay: MadeUpRelay
  installationId: string
  repositories: Array<{ id: string; fullName: string; canPush?: boolean | null }>
}
export const connectBody = (connectionId: string, source = 'gitlab', label = `Plant ${++n}`) => ({ provider: 'relay', connectionId, source, label })
export const create = (body: object, who: Person | null = P.owner, orgId = A) => app.call(who, 'POST', `/api/v1/orgs/${orgId}/git/connections`, body, { 'Idempotency-Key': randomUUID() })

/** Connects a server; the made-up relay answers for its repositories. */
export async function connectedServer(host: RelayGitHost = HOST, repositories: RelayRepository[] = TWO): Promise<ConnectedServer> {
  const { id, relay } = await pairedWithGit(host)
  const serving = relay.serve(async () => ({ repositories: { repositories, more: false, account: 'relay-bot' } }))
  const made = await create(connectBody(id, host.ref)).finally(() => serving.stop())
  const body = ok(made, 201) as { installation: { id: string }; repositories: ConnectedServer['repositories'] }
  return { id, relay, installationId: body.installation.id, repositories: body.repositories }
}

// ── a workspace ──────────────────────────────────────────────────────────────

export interface Running {
  id: string
  repositories: Array<{ provider?: string; fullName: string; mountPath: string; cloneUrl: string }>
  /** What the runner is told when it asks for its tokens. */
  credentials(): Promise<GitCredentialsResponse>
  /** The token that opens the relayed servers to it. */
  token(): Promise<string>
  /** The token of the runner's own session with the platform. */
  session: string
}

/** What a runner of this workspace begins with, before it has a session. */
export const bootstrapTokenOf = (workspaceId: string): string => provider.bootstrapTokenOf(workspaceId)

/** A workspace with these repositories, whose runner registered. */
export async function workspaceWith(repositoryIds: string[]): Promise<Running> {
  const { id } = (ok(await call('POST', '/workspaces', { name: `Relayed ${++n}`, repositoryIds }, P.owner), 201) as { workspace: { id: string } }).workspace
  for (let i = 0; i < 10 && provider.activeRunnerOf(id)?.phase !== 'running'; i++) {
    await runners.reconciler!.reconcileOne(A, id)
    w.clock.now += 1000
  }
  await runners.reconciler!.reconcileOne(A, id)
  const asks = async (method: string, route: string, token: string, body?: object) => {
    const res = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    if (res.status !== 200) throw new Error(`${route} answered ${res.status} ${await res.text()}`)
    return (await res.json()) as any
  }
  const { sessionToken } = await asks('POST', 'register', provider.bootstrapTokenOf(id), { runnerVersion: '1.4.0-test', protocolVersion: 1 })
  const { repositories } = await asks('GET', 'workspace', sessionToken)
  const credentials = () => asks('POST', 'git-credentials', sessionToken, {}) as Promise<GitCredentialsResponse>
  return { id, repositories, credentials, token: async () => (await credentials()).credentials[0]!.token, session: sessionToken }
}
