/**
 * The runner's environment and spec (PLT-07 step 5): the non-secret variables of `RunnerSpec.env`. Secrets come
 * through PLT-15 only, never through the environment, with one exception below (AGT-8's browse secret).
 *
 * - RUN-01's required variables in `platform` mode: `NEXGILE_RUNNER_MODE`, `NEXGILE_ENV`, `NEXGILE_WORKSPACE_ID`,
 *   `NEXGILE_RUNNER_ID`, `NEXGILE_PLATFORM_URL` and `NEXGILE_RUNNER_TOKEN_ISSUER`. The provider adds
 *   `NEXGILE_RUNNER_CREDENTIAL_FILE`, because only it knows where it puts the bootstrap file.
 * - `TZ`, `NEXGILE_SOURCE_OAUTH_CALLBACK_URL` (WEB-16), `NEXGILE_MANAGED_SETTINGS_FILE` (WEB-17), `GITHUB_API_URL` and
 *   `GITHUB_WEB_URL` (through the provider's `reachableFromRunner`, RUN-03), `NEXGILE_RUNNER_OTLP_ENDPOINT` (RUN-12,
 *   only when RUNNER_OTLP_ENDPOINT is set, and never on a customer's machine, MCH-9), `NEXGILE_RUNNER_MAX_TURN_MINUTES` (OPS-13, `RUNNER_MAX_TURN_MINUTES`).
 * - `NEXGILE_RUNNER_VOLUME_FROM` (MCH-3): the build, and the workspace that built it, whose disk this workspace's volume began as a copy of
 *   (disk-start.ts). The runner takes the disk over only then; at any other volume of another workspace it refuses to start.
 * - `NEXGILE_RUNNER_ENDED_IDS` (#591): the workspace's last runner instances that are known to have ended, so a runner
 *   that replaces a crashed one takes its volume lease at once instead of waiting until it expires (RUN-04).
 * - Egress (RUN-09): `NEXGILE_EGRESS_BROWSE_MODE=allowlist` (the only value until D12), `NEXGILE_EGRESS_ALLOWED_DOMAINS`
 *   (comma-separated: the starting list, the organisation's hosts from PLT-04's `settings/egress`, the hosts registered
 *   for the workspace's kind and the hosts of the workspace's sources, each as the runner reaches it: RUN-19, a
 *   connection to `localhost:4111` is `host.docker.internal:4111` in a Docker runner), and in staging only
 *   `NEXGILE_EGRESS_PRIVATE_ALLOW` for the test organisations.
 * - The Specs agent's web reader (AGT-8, ADR 0017), in a `specs_agent` workspace only: `NEXGILE_SPECS_WEB_SEARCH=on`,
 *   `NEXGILE_EGRESS_BROWSE_APPROVED=D12` (the reader reaches public pages through the gateway's `browse` listener; the
 *   agent's own browser keeps `allowlist`) and `NEXGILE_EGRESS_BROWSE_SECRET`, a random value made for each spec that
 *   only opens that listener to its own runner. It is the one secret in the environment, as RUN-06 designed it: the
 *   runner removes it from its environment before any agent command starts, the gateway reads it from its own
 *   (docker-egress.ts `gatewayEnv`), and neither logs it. Whether a person's question may search is decided here, by
 *   platform-api, before the runner is called (the organisation's setting and `specs.agent_web_search`).
 * - `NEXGILE_EGRESS_ONLY_LISTED`: that list is all that the gateway lets through. In a `search_agent` workspace (SCN-2, search-workspace.ts), and in every
 *   workspace of an installation for one organisation (CTL-10, modules/installation/workspaces.ts).
 * - `NEXGILE_RUNNER_COPY_OF` (MCH-1): the workspace whose disk the disk of a thread's machine is a copy of.
 *
 * `NEXGILE_RUNNER_ALLOWED_ORIGINS` stays unset (the gateway connects without an `Origin`); `NEXGILE_CONFIG_DIR`, `HOME`
 * and `NEXGILE_WORKSPACE_ROOT` keep the image's `/data/...` defaults (RUN-02 step 4). Only ids and settings: no value
 * a person typed (the workspace's or a repository's name) is ever part of the spec.
 */
import { randomBytes } from 'node:crypto'
import { SOURCE_CALLBACK_PATH } from '@nexgile/platform-client'
import { newRunnerToken } from './credentials.ts'
import { type DiskStart, diskStartOf, volumeOf } from './disk-start.ts'
import type { OrgTx } from '@nexgile/db'
import type { PlatformConfig } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import { isClosed } from '../installation/gate.ts'
import { isListWhole, usualHosts } from '../installation/workspaces.ts'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { RESOURCE_CLASSES, runnerLabels, type RunnerProvider, type RunnerSpec } from './provider.ts'
import { endedInstances, getWorkspace, type WorkspaceRow } from './store.ts'

/**
 * The starting allow-list of RUN-09 step 3: the desktop sandbox's `DEFAULT_ALLOWED_DOMAINS`
 * (`packages/shared/src/sandbox/settings.ts`; `env.test.ts` checks the copy) plus the GitHub API and Anthropic.
 * RUN-09 and RUN-11 add their hosts with `registerRunnerEgressHosts`.
 */
export const STARTING_EGRESS_HOSTS: readonly string[] = Object.freeze([
  'registry.npmjs.org',
  'registry.yarnpkg.com',
  'pypi.org',
  'files.pythonhosted.org',
  'crates.io',
  'static.crates.io',
  'index.crates.io',
  'proxy.golang.org',
  'sum.golang.org',
  'github.com',
  '*.githubusercontent.com',
  'api.github.com',
  'api.anthropic.com',
])

/** Organisations whose runners may reach OPS-08's fake model on a private address in staging (RUN-09 step 3). */
export function mayReachPrivateTestHosts(orgSlug: string): boolean {
  return orgSlug.startsWith('nexgile-load-') || orgSlug === 'nexgile-synthetic' || orgSlug === 'nexgile-iso-a' || orgSlug === 'nexgile-iso-b' || orgSlug.startsWith('e2e-')
}

export type WorkspaceKind = WorkspaceRow['kind']

const kindHosts = new Map<WorkspaceKind, Set<() => readonly string[]>>()
const workspaceSources = new Set<(orgId: string, workspaceId: string) => Promise<readonly string[]>>()

/**
 * Hosts every runner of `kind` may reach (SAG-09 registers `SPECS_AGENT_MCP_URL`'s `host:port` for `specs_agent`;
 * RUN-09 and RUN-11 add theirs). Read when a runner starts. Returns a function that removes the registration.
 */
export function registerRunnerEgressHosts(kind: WorkspaceKind, hosts: () => readonly string[]): () => void {
  const set = kindHosts.get(kind) ?? new Set()
  set.add(hosts)
  kindHosts.set(kind, set)
  return () => set.delete(hosts)
}

/**
 * Hosts one workspace may reach, such as its GitLab connections (PLT-06, RUN-19: `host`, or `host:port` for a port
 * other than 443). Asked when a runner starts, so a connection added later reaches a running workspace at its next
 * start. Returns a function that removes the registration.
 */
export function registerWorkspaceEgressHosts(source: (orgId: string, workspaceId: string) => Promise<readonly string[]>): () => void {
  workspaceSources.add(source)
  return () => workspaceSources.delete(source)
}

/** The host of `address` as the allow-list has it: `host`, or `host:port` for a port other than 443. Empty when it is no URL. */
export function egressHostsOf(address: string): string[] {
  try {
    const u = new URL(address)
    const port = u.port || (u.protocol === 'http:' ? '80' : '443')
    return [port === '443' ? u.hostname : `${u.hostname}:${port}`]
  } catch {
    return []
  }
}

/**
 * A fresh single-use bootstrap token (`nrb_…`, credentials.ts). Never logged; only its hash is stored, by the
 * reconciler's `issueBootstrapCredential` just before the provider gets the spec.
 */
export function newBootstrapToken(): string {
  return newRunnerToken('bootstrap')
}

/** What the environment needs to know about the workspace and its organisation. */
export interface RunnerEnvContext {
  workspace: Pick<WorkspaceRow, 'id' | 'orgId' | 'kind' | 'timeZone'> & Partial<Pick<WorkspaceRow, 'threadOf' | 'resourceClass'>>
  /** MCH-1: the disk that the machine of a thread is a copy of. */
  threadOf?: { diskGiB: number }
  orgSlug: string
  /** PLT-04's `settings/egress` hosts of the organisation. */
  orgEgressHosts: readonly string[]
  /** Hosts of the workspace's sources (registered with `registerWorkspaceEgressHosts`). */
  workspaceEgressHosts: readonly string[]
  runnerInstanceId: string
  /** Earlier instances of the workspace whose process ended (`endedInstances`). */
  endedInstanceIds?: readonly string[]
  /** MCH-3: the build that the workspace's disk began with. */
  diskStart?: DiskStart | null
}

/** A runner that reaches the hosts of its workspace and nothing else (search-workspace.ts). */
const reachesOnlyItsOwn = (kind: WorkspaceKind): boolean => kind === 'search_agent' || kind === 'code_index'

/**
 * The allow-list of one runner: starting list, organisation, kind and workspace hosts, de-duplicated in that order. Of a search: its workspace's alone.
 * `reached`: a host of its kind as the runner reaches it. It is this service, to which a thread pushes in a person's name.
 */
export function egressAllowList(
  ctx: Pick<RunnerEnvContext, 'workspace' | 'orgEgressHosts' | 'workspaceEgressHosts'>,
  starting: readonly string[] = STARTING_EGRESS_HOSTS,
  reached: (host: string) => string = (host) => host,
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (host: string) => {
    const h = host.trim().toLowerCase()
    if (!h || h.includes(',') || seen.has(h)) return
    seen.add(h)
    out.push(h)
  }
  if (!reachesOnlyItsOwn(ctx.workspace.kind)) for (const h of [...starting, ...ctx.orgEgressHosts]) add(h)
  // A thread's machine reaches what its workspace reaches.
  for (const hosts of kindHosts.get(ctx.workspace.kind === 'thread' ? 'interactive' : ctx.workspace.kind) ?? []) for (const h of hosts()) add(reached(h))
  for (const h of ctx.workspaceEgressHosts) add(h)
  return out
}

/**
 * RUN-19: a `host[:port]` as the runner reaches it, through the provider's `reachableFromRunner` (a loopback name
 * becomes `host.docker.internal` for a Docker runner); any other host is returned as it was, port and all.
 */
export function reachableHost(provider: Pick<RunnerProvider, 'reachableFromRunner'>, host: string): string {
  // a list names no protocol, and this service is plain on a developer's computer
  for (const address of [`http://${host}/`, `https://${host}/`]) {
    if (!URL.canParse(address)) return host
    const seen = new URL(provider.reachableFromRunner(address))
    // MCH-9: on a customer's machine the address of this service has another port too
    if (seen.hostname !== new URL(address).hostname) return seen.host
  }
  return host
}

export function runnerEnv(config: PlatformConfig, provider: RunnerProvider, ctx: RunnerEnvContext): Record<string, string> {
  const reached = (host: string) => reachableHost(provider, host)
  const env: Record<string, string> = {
    TZ: ctx.workspace.timeZone,
    NEXGILE_RUNNER_MODE: 'platform',
    NEXGILE_ENV: config.env,
    NEXGILE_WORKSPACE_ID: ctx.workspace.id,
    NEXGILE_RUNNER_ID: ctx.runnerInstanceId,
    NEXGILE_PLATFORM_URL: provider.runnerPlatformUrl,
    NEXGILE_RUNNER_TOKEN_ISSUER: config.publicUrl,
    NEXGILE_SOURCE_OAUTH_CALLBACK_URL: `${config.publicUrl.replace(/\/+$/, '')}${SOURCE_CALLBACK_PATH}`,
    NEXGILE_MANAGED_SETTINGS_FILE: '/run/nexgile/managed-settings.json',
    NEXGILE_EGRESS_BROWSE_MODE: 'allowlist',
    NEXGILE_EGRESS_ALLOWED_DOMAINS: egressAllowList({ ...ctx, workspaceEgressHosts: ctx.workspaceEgressHosts.map(reached) }, usualHosts(config).map(reached), reached).join(','),
    GITHUB_API_URL: provider.reachableFromRunner(config.github.apiUrl),
    GITHUB_WEB_URL: provider.reachableFromRunner(config.github.webUrl),
    NEXGILE_RUNNER_MAX_TURN_MINUTES: String(config.runners.maxTurnMinutes),
  }
  if (reachesOnlyItsOwn(ctx.workspace.kind) || isListWhole(config)) env.NEXGILE_EGRESS_ONLY_LISTED = '1'
  // CTL-10: a machine of the company's own says itself what its proxy is
  const { proxy } = config.installation.network
  if (proxy && provider.name !== 'own-machines') Object.assign(env, { NEXGILE_EGRESS_UPSTREAM: proxy.url, NEXGILE_EGRESS_UPSTREAM_DIRECT: proxy.direct })
  // MCH-10: what lies in /dev besides the usual is its graphics card, and commands and terminals see it (cloud-runner's graphics.ts)
  if (ctx.workspace.resourceClass === 'gpu') env.NEXGILE_GRAPHICS_CARD = '1'
  if (ctx.workspace.threadOf) env.NEXGILE_RUNNER_COPY_OF = ctx.workspace.threadOf
  if (ctx.endedInstanceIds?.length) env.NEXGILE_RUNNER_ENDED_IDS = ctx.endedInstanceIds.join(',')
  if (ctx.diskStart) env.NEXGILE_RUNNER_VOLUME_FROM = `${ctx.diskStart.buildId}/${ctx.diskStart.builderId}`
  if (config.runners.otlpEndpoint && !isClosed('telemetry') && (provider.sendsTelemetry ?? true)) env.NEXGILE_RUNNER_OTLP_ENDPOINT = config.runners.otlpEndpoint
  if (config.runners.layersUrl) env.NEXGILE_RUNNER_LAYERS_URL = config.runners.layersUrl
  if (config.runners.phonesOnTrial) env.NEXGILE_RUNNER_PHONES_ON_TRIAL = config.runners.phonesOnTrial
  if (config.runners.anthropicStandIn) env.NEXGILE_TEST_PROVIDER_STANDINS = `api.anthropic.com=${new URL(provider.reachableFromRunner(config.runners.anthropicStandIn)).host}`
  if (provider.sharesMachine) env.NEXGILE_RUNNER_SHARES_MACHINE = '1'
  if (config.runners.extensionStoreUrl) env.NEXGILE_RUNNER_EXTENSION_STORE_URL = config.runners.extensionStoreUrl
  if (ctx.workspace.kind === 'specs_agent' && !isClosed('web_search')) Object.assign(env, specsWebEnv())
  if (config.env === 'staging' && provider.name !== 'own-machines' && config.runners.egressPrivateAllow.length > 0 && mayReachPrivateTestHosts(ctx.orgSlug)) {
    env.NEXGILE_EGRESS_PRIVATE_ALLOW = config.runners.egressPrivateAllow.join(',')
  }
  return env
}

/** AGT-8: a Specs agent workspace's web reader (see the file comment); a new browse secret each time. */
export function specsWebEnv(): Record<string, string> {
  return {
    NEXGILE_SPECS_WEB_SEARCH: 'on',
    NEXGILE_EGRESS_BROWSE_APPROVED: 'D12',
    NEXGILE_EGRESS_BROWSE_SECRET: randomBytes(24).toString('hex'),
  }
}

/** The organisation's slug and egress hosts, and the workspace's source hosts (a failing source is logged and skipped). */
export async function runnerEnvContext(tx: OrgTx, ws: WorkspaceRow, runnerInstanceId: string, logger?: Logger): Promise<RunnerEnvContext> {
  const rows = await tx.named('runners.env_org')<{ slug: string; hosts: unknown }>`
    select slug, settings->'egress'->'allowedHosts' as hosts from organizations where id = ${ws.orgId}`
  const hosts = rows[0]?.hosts
  const workspaceEgressHosts: string[] = []
  for (const source of workspaceSources) {
    try {
      workspaceEgressHosts.push(...(await source(ws.orgId, ws.threadOf ?? ws.id)))
    } catch (err) {
      logger?.warn('A workspace egress source failed; the runner starts without its hosts', {
        event: 'runner_egress_source_failed',
        org_id: ws.orgId,
        workspace_id: ws.id,
        error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 300),
      })
    }
  }
  const parent = ws.threadOf ? await getWorkspace(tx, ws.threadOf) : null
  return {
    workspace: ws,
    ...(parent && { threadOf: { diskGiB: RESOURCE_CLASSES[parent.resourceClass].diskGiB } }),
    orgSlug: rows[0]?.slug ?? '',
    orgEgressHosts: Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string') : [],
    workspaceEgressHosts,
    runnerInstanceId,
    endedInstanceIds: await endedInstances(tx, ws.id),
    diskStart: await diskStartOf(tx, ws),
  }
}

/** The spec of one runner instance of `ws`, with a new bootstrap token. `copyRef`: what the disk of a thread's machine is made from, for the first time. */
export function runnerSpec(config: PlatformConfig, provider: RunnerProvider, ws: WorkspaceRow, instance: { id: string; image: string }, ctx: RunnerEnvContext, copyRef?: string): RunnerSpec {
  const volume = volumeOf(ws, ctx.diskStart ?? null)
  return {
    orgId: ws.orgId,
    workspaceId: ws.id,
    runnerInstanceId: instance.id,
    image: instance.image,
    resourceClass: ws.resourceClass,
    volume: { ...volume, sizeGiB: Math.max(volume.sizeGiB, ctx.threadOf?.diskGiB ?? 0), ...(copyRef && { from: { copyRef } }) },
    env: runnerEnv(config, provider, { ...ctx, runnerInstanceId: instance.id }),
    bootstrapToken: newBootstrapToken(),
    security: provider.runnerSecurity ?? { profile: 'none' },
    labels: runnerLabels({ orgId: ws.orgId, workspaceId: ws.id, runnerInstanceId: instance.id }),
  }
}
