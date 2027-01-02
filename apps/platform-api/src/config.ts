/**
 * Configuration of platform-api, read once from the environment at startup.
 *
 * - Every value is validated; a bad value stops startup with a message naming the variable.
 * - An unknown `PLATFORM_*` variable stops startup too (typo guard).
 * - Each secret may also be given as `<NAME>_FILE`, a path read at startup (one trailing newline removed).
 * - `staging` and `production` refuse settings that are only safe on a developer machine.
 *
 * Later issues add their own sections here and document them in docs/cloud/platform-api.md:
 * `GITHUB_*` (PLT-05), `RUNNER_*` with `PLATFORM_DEFAULT_MAX_WORKSPACES`, `PLATFORM_DEFAULT_MAX_RUNNING` and
 * `WORKSPACE_VOLUME_RETENTION_DAYS` (PLT-07), `OBJECT_STORAGE_*` (PLT-17), `SPECS_MAX_*` (SPC-01), `GATEWAY_*` (PLT-08),
 * `BACKUP_*` (OPS-06), `PLATFORM_EMAIL_*` and `PLATFORM_SMTP_URL` (PLT-12), `SPECS_COLLAB_*` (SPC-02).
 * The database section (`DATABASE_*`, `PLATFORM_RATE_LIMIT_STORE`, `PLATFORM_JOBS_*`) is PLT-02's; the sign-in
 * section (`PLATFORM_OIDC_*`, `PLATFORM_SESSION_*`, `PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS`) is PLT-03's; the keys
 * section (`PLATFORM_KEY_PROVIDER`, `PLATFORM_MASTER_KEY*`, `PLATFORM_ALLOW_LOCAL_KEYS`, `PLATFORM_DEK_CACHE_SECONDS`)
 * and the platform secrets (`GOOGLE_OAUTH_*`, `MICROSOFT_OAUTH_CLIENT_ID`, `SLACK_OAUTH_*`) are PLT-09's, with the
 * cloud key providers' `PLATFORM_KMS_*` (PLT-20).
 */
import { createPrivateKey, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { isAbsolute, join as joinPath, resolve as resolvePath } from 'node:path'
import { z } from 'zod'
import { searchUrlProblem, SPEC_AGENT_WEB_SEARCH_URL_DEFAULT } from '@nexgile/shared/specs/agent-web'
import { PLAIN_RESOURCE_CLASS_NAMES, type PlainResourceClassName, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import { parseCidr } from './http/safe-fetch.ts'
import { KNOWLEDGE_ENV, knowledgeConfigOf, type KnowledgeConfig } from './knowledge/config.ts'
import { ABUSE_SOURCES, type AbuseSourceKind } from './modules/abuse/source.ts'
import { kekIdOf } from './modules/keys/kek-id.ts'
import { isKmsKeyId, KMS_KEY_ID_FORMS } from './modules/keys/kms-ids.ts'
import { loadDockerRunnerSecurity } from './modules/runners/providers/docker-security.ts'
import { loadRunnerPodSecurity } from './modules/runners/providers/hosted-security.ts'
import type { KubernetesGraphics } from './modules/runners/providers/kubernetes-host.ts'
import { loadRunnerCa } from './modules/runners/providers/runner-ca.ts'
import { SWITCHED } from './modules/installation/outgoing.ts'
import { INSTALLATION_VARIABLES, type InstallationConfig, parseInstallation } from './modules/installation/settings.ts'
import { type HostedConfig, parseHosted } from './studio/hosted/real/settings.ts'
import { parsePreviews, previewOrigin, type PreviewsConfig } from './modules/previews/settings.ts'
import { parseAttackTestDomains } from './security/attack-tests/settings.ts'
import type { MicrosoftMailSettings, MicrosoftProof } from './notifications/email/microsoft.ts'
import { parseTrials, TRIAL_SECRETS, type TrialsConfig } from './studio/hosted/settings.ts'
import { TELEMETRY_VARIABLES, telemetryProblems } from './observability/telemetry-settings.ts'
import { meantBy, slipIn, withoutLineEnd } from './config-slips.ts'

/** The runner image of RUN-02 (`bun run runner:image`), used when neither the setting nor RUNNER_IMAGE names one. */
export const DEFAULT_RUNNER_IMAGE = 'nexgile/cloud-runner:dev'

/** The Nexgile account server (docs/nexgile-account.md); the cloud product has its own client there. */
export const DEFAULT_OIDC_ISSUER = 'https://accounts.nexgile.com'

export const NEXGILE_ENVS = ['development', 'test', 'staging', 'production'] as const
export type NexgileEnv = (typeof NEXGILE_ENVS)[number]

/** The clouds of D2 (PLT-19), and `local` for development and test. */
export const NEXGILE_CLOUDS = ['aws', 'gcp', 'azure', 'oci', 'fly', 'local'] as const
export type NexgileCloud = (typeof NEXGILE_CLOUDS)[number]

/** What `NEXGILE_CLOUD` fills when a setting is not set. */
export interface CloudDefaults {
  /** RUNNER_PROVIDER */
  runnerProvider: string
  /** RUNNER_K8S_RUNTIME_CLASS (null: none) */
  runtimeClass: string | null
  /** OBJECT_STORAGE_DRIVER */
  storageDriver: string
  /** PLATFORM_KEY_PROVIDER */
  keyProvider: string
}

/**
 * D2's table (the owner's decision record of 2026-12-03 on #378; ADR 0002). OCI's storage is `s3` against OCI's S3
 * Compatibility API; GKE Sandbox's runtime class name is confirmed by OPS-11 when the GCP folder is applied.
 *
 * `fly` is Fly.io (ADR 0015, the owner's decision of 2026-12-17): storage is `s3` against Tigris, which needs
 * OBJECT_STORAGE_ENDPOINT; Fly.io has no key service, so the key provider is `local`, which production refuses;
 * runners are Fly Machines (`fly-machines`, `FLY_RUNNER_SETTINGS`).
 */
export const CLOUD_DEFAULTS: Readonly<Record<NexgileCloud, CloudDefaults>> = {
  aws: { runnerProvider: 'kubernetes', runtimeClass: 'isolated-sandbox', storageDriver: 's3', keyProvider: 'aws-kms' },
  gcp: { runnerProvider: 'kubernetes', runtimeClass: 'microvm', storageDriver: 'gcs', keyProvider: 'gcp-kms' },
  azure: { runnerProvider: 'kubernetes', runtimeClass: 'kata-vm-isolation', storageDriver: 'azure-blob', keyProvider: 'azure-key-vault' },
  oci: { runnerProvider: 'kubernetes', runtimeClass: 'kata', storageDriver: 's3', keyProvider: 'oci-vault' },
  fly: { runnerProvider: 'fly-machines', runtimeClass: null, storageDriver: 's3', keyProvider: 'local' },
  local: { runnerProvider: 'docker', runtimeClass: null, storageDriver: 's3', keyProvider: 'local' },
}

/** Providers the table names that are not built yet, with the issue that builds each (named in startup errors). */
export const PENDING_PROVIDERS: Readonly<Record<string, string>> = {}

/**
 * The `kubernetes` runner provider's own settings (OPS-11 M2). `NEXGILE_CLOUD`'s `kubernetes` default takes effect once
 * one of them is set; until then the provider stays unset and the startup line shows it as pending (not configured),
 * so a deployment without runner hosts yet keeps starting. `RUNNER_PROVIDER=kubernetes` asks for it in any case.
 */
export const KUBERNETES_RUNNER_SETTINGS = [
  'RUNNER_K8S_API',
  'RUNNER_K8S_API_TOKEN_FILE',
  'RUNNER_K8S_API_CA_FILE',
  'RUNNER_K8S_NAMESPACE',
  'RUNNER_K8S_SERVICE',
  'RUNNER_K8S_CLUSTER_DOMAIN',
  'RUNNER_K8S_STORAGE_CLASS',
  'RUNNER_K8S_SNAPSHOT_CLASS',
  'RUNNER_K8S_VOLUME_ACCESS_MODE',
  'RUNNER_K8S_RECLAIM',
  'RUNNER_K8S_REGION',
  'RUNNER_K8S_VOLUME_KEY_ID',
  'RUNNER_K8S_PLATFORM_URL',
  'RUNNER_K8S_IMAGE_REPOSITORY',
  'RUNNER_K8S_USER_NAMESPACES',
  'RUNNER_K8S_NODE_PROFILES',
  'RUNNER_K8S_GUEST_USER_NAMESPACES',
  'RUNNER_K8S_HOST_POOL',
  'RUNNER_K8S_GPU_CARD',
  'RUNNER_K8S_GPU_RESOURCE',
  'RUNNER_K8S_GPU_POOL',
  'RUNNER_K8S_GPU_RUNTIME_CLASS',
  'RUNNER_K8S_GPU_LIBRARIES_IMAGE',
  'RUNNER_K8S_GPU_LIBRARIES_FOLDER',
  'RUNNER_TLS_CA_KEY_FILE',
] as const

/** Runtime classes without a sandbox (the node's own kernel): a local cluster only. */
const UNSANDBOXED_RUNTIME_CLASSES = ['runc', 'crun']
/**
 * The `fly-machines` runner provider's own settings (ADR 0015). As with `kubernetes`, `NEXGILE_CLOUD=fly`'s default takes
 * effect once one of them is set: until then the provider stays unset, the startup line shows it as pending, and a
 * deployment without its runners' apps keeps starting. `RUNNER_PROVIDER=fly-machines` asks for it in any case.
 */
export const FLY_RUNNER_SETTINGS = [
  'RUNNER_FLY_API_URL',
  'RUNNER_FLY_API_TOKEN_FILE',
  'RUNNER_FLY_EGRESS_API_TOKEN_FILE',
  'RUNNER_FLY_APP',
  'RUNNER_FLY_EGRESS_APP',
  'RUNNER_FLY_REGION',
  'RUNNER_FLY_PLATFORM_URL',
  'RUNNER_FLY_PLATFORM_ADDRESSES',
  'RUNNER_FLY_SCOPE',
  'RUNNER_FLY_IMAGE_REPOSITORY',
  'RUNNER_FLY_EGRESS_IMAGE_REPOSITORY',
] as const

/**
 * The runtime classes RUNNER_K8S_GUEST_USER_NAMESPACES goes with: each pod has a guest kernel of its own there, and a
 * privileged container stays inside it (AWS's Nitro Sandbox). The binding also reads the class's handler from the
 * cluster before it writes such a pod (kubernetes-host.ts, GUEST_KERNEL_HANDLERS).
 */
export const GUEST_KERNEL_RUNTIME_CLASSES: readonly string[] = ['isolated-sandbox']

/** A Kubernetes object name (RFC 1123 label): lower-case letters, digits and `-`, at most 63. */
const K8S_NAME = /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

export const PLATFORM_ROLES = ['api', 'worker'] as const
export type PlatformRole = (typeof PLATFORM_ROLES)[number]

export const RATE_LIMIT_STORES = ['memory', 'postgres'] as const
export type RateLimitStoreKind = (typeof RATE_LIMIT_STORES)[number]

export interface DatabaseConfig {
  /** DATABASE_URL (a secret: never logged). */
  url: string
  /** DATABASE_SYSTEM_URL for `Db.system()`; null in development and test, where `url` serves it. */
  systemUrl: string | null
  poolMax: number
  statementTimeoutMs: number
  acquireTimeoutMs: number
  /**
   * DATABASE_STORAGE_LIMIT_BYTES: the storage the database server has (the managed database's allocated storage), for
   * OPS-04's storage alerts (`db_server_storage_limit_bytes`); null when unset (the storage rule then stays quiet).
   */
  storageLimitBytes: number | null
}

export interface JobsConfig {
  pollMs: number
  concurrency: number
  lockSeconds: number
}

/** Sign-in (PLT-03): the code by email (ADR 0013), the OpenID Connect provider (ADR 0004) and the session limits. */
export interface IdentityConfig {
  /**
   * PLATFORM_EMAIL_SIGNIN (default on; off and refused with PLATFORM_SINGLE_ORG=1 in staging and production): people sign in, and sign up, with an 8-digit code sent to their email address
   * (`POST /api/v1/auth/email/start` and `/verify`). Off: those routes answer 404 and only the account server signs
   * people in.
   */
  emailSignIn: boolean
  /** PLATFORM_OIDC_ISSUER, without a trailing slash. */
  issuer: string
  /**
   * PLATFORM_OIDC_CLIENT_ID; null when unset: the account server's sign-in (`GET /api/v1/auth/sign-in`) then ends at
   * provider_unavailable, and the sign-in page does not offer it.
   */
  clientId: string | null
  /** PLATFORM_OIDC_CLIENT_SECRET (a secret: never logged); null for a public client. */
  clientSecret: string | null
  sessionIdleDays: number
  sessionMaxDays: number
  /** PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS, lower case; empty allows every domain. */
  allowedEmailDomains: readonly string[]
  /** With PLATFORM_SINGLE_ORG=1 the sign-in is the company's own, and speaks for the addresses of its people (`modules/identity/own-sign-in.ts`). Absent: the account server of the product. */
  ownSignIn?: { issuer: string; clientId: string }
  /**
   * PLATFORM_STAFF_EMAIL_DOMAINS, lower case: the company's own email domains. OPS-10's launch status counts an
   * organisation whose owners all have an email on one of them as internal, not external, and people with such an
   * email as staff; empty counts every organisation and person as external.
   */
  staffEmailDomains: readonly string[]
}

export interface InternalTlsConfig {
  certFile: string
  keyFile: string
}

export interface PlatformConfig {
  env: NexgileEnv
  /**
   * NEXGILE_CLOUD (PLT-19, D2): the cloud this deployment runs on. It only fills defaults (`CLOUD_DEFAULTS`); a setting
   * that is set always wins. Required in staging and production, where `local` is refused; null when unset.
   */
  cloud: NexgileCloud | null
  /**
   * PLATFORM_EDGE_SECRET and PLATFORM_EDGE_SECRET_PREVIOUS (or `_FILE`): the values the edge in front of the public
   * listener sends in `X-Nexgile-Edge-Secret` (`http/middleware/edge-secret.ts`). Empty: no check. Required with
   * NEXGILE_CLOUD=fly in staging and production, where the service has a public address of its own that anyone could
   * call around the edge with a forged `X-Forwarded-For`. Never logged.
   */
  edgeSecrets: readonly string[]
  /** Git SHA from NEXGILE_VERSION, `dev` when unset. */
  version: string
  roles: ReadonlySet<PlatformRole>
  host: string
  port: number
  internalHost: string
  internalPort: number
  /**
   * PLATFORM_INTERNAL_TLS_CERT and PLATFORM_INTERNAL_TLS_KEY (PEM file paths, PLT-15 step 9): the internal listener
   * serves HTTPS with them; null serves plain HTTP. Production refuses plain HTTP unless PLATFORM_INTERNAL_PLAINTEXT_OK=1.
   */
  internalTls: InternalTlsConfig | null
  /** Bearer token of GET /metrics; null means no token (development and test only). */
  metricsToken: string | null
  /** Bearer token of operator routes; null means every operator route answers 404. */
  operatorToken: string | null
  publicUrl: string
  publicOrigin: string
  /**
   * PLATFORM_SINGLE_ORG=1 (CTL-10): the installation runs for one organisation only. A second organisation and a
   * personal space cannot be made (403 `single_org`), and a first sign-in makes an account only for someone with an
   * open invitation into an organisation (members join the one organisation by invitation) or the link of the first owner
   * (`bun run admin installation first-owner`), who makes the one organisation with it. In staging and production people
   * sign in with the company's own sign-in only (PLATFORM_OIDC_*). Off (default) is the hosted product, unchanged. Logged `single_org_mode`
   * at startup.
   */
  singleOrg: boolean
  /** What an installation for one organisation knows of itself: what may go out of it, and its version (CTL-10). */
  installation: InstallationConfig
  /** Exact origins allowed for cookie requests and CORS; always holds `publicOrigin`. */
  allowedOrigins: readonly string[]
  trustProxyHops: number
  maxBodyBytes: number
  logLevel: LogLevel
  logFormat: 'json' | 'pretty'
  shutdownGraceMs: number
  requestTimeoutMs: number
  /** Check every JSON response against its schema (development and test, or PLATFORM_VALIDATE_RESPONSES=1). */
  validateResponses: boolean
  otelServiceName: string
  database: DatabaseConfig
  /** PLATFORM_RATE_LIMIT_STORE: `memory` (one instance) or `postgres` (shared; required in staging and production). */
  rateLimitStore: RateLimitStoreKind
  /**
   * PLATFORM_RATE_LIMIT_FACTOR: every rate limit is multiplied by it (1 to 1000, default 1). The local stack sets it
   * for WEB-11's end-to-end suite, which signs in and creates organisations far more often than a person; any value
   * but 1 is refused in staging and production.
   */
  rateLimitFactor: number
  /**
   * PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS (OPS-07): the privacy jobs and the restore deadline see the clock this many days
   * ahead (0 to 400, default 0), to try a deletion's grace period and the retention rules without waiting. Refused in
   * staging and production.
   */
  privacyClockOffsetDays: number
  jobs: JobsConfig
  identity: IdentityConfig
  orgs: OrgsConfig
  fileTransfers: FileTransfersConfig
  audit: AuditConfig
  keys: KeysConfig
  /** The GitHub App (PLT-05): where GitHub is, and the App's settings (null until all of them are set). */
  github: GitHubConfig
  storage: StorageConfig
  /** Platform secrets from the environment (PLT-09 `getPlatformSecret`); null when unset. Never logged. */
  platformSecrets: Readonly<Record<PlatformSecretName, string | null>>
  /** ADVISORIES_URL (SCN-4): where the open database of weaknesses of packages lies as files, one folder for each system of packages (https://google.github.io/osv.dev/data/). Null: no weaknesses are read. */
  advisoriesUrl: string | null
  /** SOURCES_FAKE_URL (CTL-7): where the made-up sources of a developer's machine answer for people who sign in to them themselves (`infra/dev/fake-oauth-mcp.ts`). */
  sourcesFakeUrl: string | null
  /** CHAT_PROGRAMS_FAKE_URL (DOR-5): where the made-up chat programs of a developer's machine answer (`infra/dev/fake-apps.ts`). */
  chatProgramsFakeUrl: string | null
  /** CLOUDS_FAKE_URL (MCH-13): where the made-up clouds of a developer's machine answer (`infra/dev/fake-clouds.ts`). */
  cloudsFakeUrl: string | null
  /** PLATFORM_IDENTITY_ISSUER (MCH-13): the address that customers' clouds trust, where it is another one than PLATFORM_PUBLIC_URL. */
  identityIssuer: string | null
  /** Workspaces and their runners (PLT-07): the provider, the runner image, timings and the default limits. */
  runners: RunnersConfig
  ownMachines: OwnMachinesConfig
  codeIndex: CodeIndexConfig
  /** DICTATION_MODEL_DIR: a folder with the models that turn speech into text in the browser (EVR-3); null: they are copied from their publisher. */
  dictationModelDir: string | null
  /** The abuse detector (OPS-13 step 6, docs/runbooks/abuse.md). */
  abuse: AbuseConfig
  /** Workspace volume snapshots (OPS-06): whether the scheduler runs and where its daily copies go. */
  backups: BackupsConfig
  /** The limits of the specs module (SPC-01 step 6); PLT-11 may lower them per plan. */
  specs: SpecsConfig
  specsAgent: SpecsAgentConfig
  specsRecovery: SpecsRecoveryConfig
  /** What an organisation's owners and admins may set for its agents at most. */
  agentLimitsMax: AgentLimitsMaxConfig
  /** Run with agent (TST-4.2): the time and cost limits of the test agent's turns and runs. */
  specsTestAgent: SpecsTestAgentConfig
  drift: DriftConfig
  /** Feedback and themes (SAG-05 step 10). */
  feedback: FeedbackConfig
  /** Cloud automations (SAG-04): limits and the platform operator's switch. */
  automations: AutomationsConfig
  /** Run in cloud (HND-02 step 10): budgets and the organisation's limits of work item cloud runs. */
  handoff: HandoffConfig
  coworkThreads: CoworkThreadsConfig
  /** Retention of document versions (SPC-06 step 5). */
  specsVersions: SpecsVersionsConfig
  /** Knowledge files (SAG-02 steps 4 and 5): limits and where files are converted (src/knowledge/config.ts). */
  knowledge: KnowledgeConfig
  /** The runner gateway's limits (PLT-08, docs/cloud/runner-gateway.md). */
  gateway: GatewayConfig
  /** Email (PLT-12, docs/cloud/notifications.md): the provider, the sender and the sending limit. */
  email: EmailConfig
  /** Null: no email service hands anything in, and no project has an address. */
  inboundMail: InboundMailConfig | null
  /** Unsubscribe links and the live stream (PLT-12). */
  notifications: NotificationsConfig
  /** Usage and quotas (PLT-11, docs/cloud/usage-and-quotas.md). */
  usage: UsageConfig
  /** Live co-editing (SPC-02 steps 3, 5 and 13). */
  specsCollab: SpecsCollabConfig
  /** Billing (PLT-16, docs/cloud/billing.md). */
  billing: BillingConfig
  /**
   * ACC-5: Nexgile's own model for the Specs agent (docs/adr/0018-hosted-default-model.md); null without
   * PLATFORM_HOSTED_MODEL_API_KEY, and then nothing about it is shown or used.
   */
  hostedModel: HostedModelConfig | null
  /** Runtimes for trials that Nexgile runs (HST-1, STUDIO_TRIALS_*). Null: there are none, and nothing about them is shown. */
  trials: TrialsConfig | null
  /** Addresses for the apps that run in workspaces (SHW-1, PLATFORM_PREVIEWS_*). Null: there are none, whatever the switch says. */
  previews: PreviewsConfig | null
  /** Domains besides `.test` whose names may be the target of an attack test (SCN-6, PLATFORM_ATTACK_TEST_DOMAINS). None: only `.test`, whatever the switch says. */
  attackTestDomains: readonly string[]
  /** Runtimes for real work that Nexgile runs (RDY-6, STUDIO_HOSTED_*). Null: there are none, and nothing about them is shown. */
  hosted: HostedConfig | null
  /** Email addresses of the people at Nexgile who check projects before other organisations get them (LIB-4, STUDIO_GIVEN_CHECKERS). None: no organisation gives any, whatever the switch says. */
  givenCheckers: readonly string[]
  /** Email addresses of the people who run the product (SWI-2, PLATFORM_OPERATORS): they try connections with a real account and switch them on. Nobody: that page is 404 for everybody. */
  operators: readonly string[]
  /** GitLab and other Git hosts through access tokens (PLT-06, docs/cloud/git-hosts.md). */
  gitHosts: GitHostsConfig
  /** WIS-4: the databases that a chat can ask. */
  dataHosts: DataHostsConfig
  /**
   * PLATFORM_DIRECT_MODEL_FAKE_URL: development and test only, refused elsewhere: an OpenAI-compatible address (the local stack's
   * fake model) that is asked in place of the provider where this program asks a model by itself without a workspace: the wikis of
   * repositories (WIS-3).
   */
  directModelFakeUrl: string | null
  /** Single sign-on (PLT-18, docs/cloud/single-sign-on.md): how verified domains are looked up in DNS. */
  sso: SsoConfig
  /** The OAuth authorization server for MCP clients and the desktop app (HND-06, docs/cloud/oauth.md). */
  oauth: OAuthConfig
  /** The Specs MCP endpoint `/mcp` (HND-01, docs/specs/mcp.md). */
  mcp: McpConfig
}

export interface McpConfig {
  /**
   * MCP_ALLOWED_ORIGINS: browser origins besides PLATFORM_ALLOWED_ORIGINS that may call `/mcp` (a browser-based MCP
   * client such as the MCP Inspector's page). Empty by default; a request without `Origin` (command-line and desktop
   * clients) is always allowed.
   */
  allowedOrigins: readonly string[]
  /** MCP_CALLS_PER_HOUR_PER_GRANT: tool calls of one OAuth grant in an hour (600). */
  callsPerHourPerGrant: number
  /** MCP_WRITES_PER_HOUR_PER_GRANT: write tool calls of one OAuth grant in an hour (60). */
  writesPerHourPerGrant: number
  /** MCP_CALLS_PER_HOUR_PER_USER: requests of one person to `/mcp` in an hour, across clients (1200); without those of the product's own agents. */
  callsPerHourPerUser: number
  /**
   * MCP_AGENT_CALLS_PER_HOUR_PER_USER: requests of the product's own agents that work for one person, all answers together, in an hour (12000).
   * Up to six helpers write at the same time (WHL-3); each answer has the limit of a grant besides.
   */
  agentCallsPerHourPerUser: number
  /**
   * MCP_CONCURRENT_REQUESTS_PER_GRANT: requests of one OAuth grant, personal API token or Ask the agent answer that one
   * instance runs at once (4); the others wait their turn (mcp/inflight.ts).
   */
  concurrentRequestsPerGrant: number
}

export interface OAuthConfig {
  /** OAUTH_ACCESS_TOKEN_TTL_SECONDS: how long an access token works (3600; 60 to 86400). */
  accessTokenTtlSeconds: number
  /** OAUTH_REFRESH_IDLE_DAYS: a refresh token unused this long stops working (30; 1 to 365). */
  refreshIdleDays: number
  /** OAUTH_REFRESH_ABSOLUTE_DAYS: a token family ends this long after its code exchange, used or not (90; 1 to 365, at least the idle days). */
  refreshAbsoluteDays: number
  /**
   * OAUTH_EXTRA_REDIRECT_SCHEMES: private-use redirect URI schemes (RFC 8252 §7.1, reverse domain form such as
   * `com.example.app`) allowed besides https and loopback http, for a client whose HND-04 record shows it needs one.
   * Empty by default.
   */
  extraRedirectSchemes: readonly string[]
}

export const SSO_DNS_RESOLVERS = ['system', 'dev-test-tld'] as const
export type SsoDnsResolverKind = (typeof SSO_DNS_RESOLVERS)[number]

export interface SsoConfig {
  /**
   * PLATFORM_SSO_DNS_RESOLVER: `system` (DNS through `node:dns`) or `dev-test-tld` (development and test only: answers
   * the expected record for any domain under `.test` and nothing else, so `acme.test` verifies without DNS).
   */
  dnsResolver: SsoDnsResolverKind
  /** PLATFORM_SSO_DNS_SERVERS: the DNS servers of `system` (`1.1.1.1`, `[2606:4700::1111]:53`); empty: the system's. */
  dnsServers: readonly string[]
  /**
   * PLATFORM_SSO_ENFORCEMENT_OFF=1: the kill switch of single sign-on enforcement (an incident where enforcement locks
   * members out). No organisation's enforcement applies, `enforced` stays as the owners set it, and single sign-on
   * itself keeps working; logged `sso_enforcement_off` at `warn` at startup.
   */
  enforcementOff: boolean
}

export interface DataHostsConfig {
  /**
   * PLATFORM_ALLOW_PRIVATE_DATA_HOSTS (WIS-4): CIDRs whose addresses a database of an organisation may have although they are private, loopback or link-local, for
   * a company that runs the platform itself, and every other program that its people connect (CTL-10: documents, tickets, designs, findings). Only there a
   * connection to a database may go without encryption. Empty by default.
   */
  allowPrivateAddresses: readonly string[]
}

export interface GitHostsConfig {
  /**
   * PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: CIDRs whose addresses a customer-given Git host may resolve to although they are
   * private, loopback or link-local (single-tenant deployments with a GitLab on their own network). Empty by default.
   */
  allowPrivateAddresses: readonly string[]
  /**
   * AZURE_DEVOPS_FAKE_URL (RPO-3): where a made-up Azure DevOps answers for Microsoft's hosts on a developer's machine
   * (`infra/dev/fake-azure-devops.ts`). Absent: the real one is called. Refused outside development and test.
   */
  azureDevOpsFakeUrl?: string
  /** BITBUCKET_FAKE_URL (RPO-4): the same for Bitbucket Cloud and one Data Center server (`infra/dev/fake-bitbucket.ts`). */
  bitbucketFakeUrl?: string
  /** OPEN_GIT_FAKE_URL (BLD-7): where made-up repositories that are open to everybody answer for `FAKE_OPEN_GIT_HOSTS` (`infra/dev/fake-open-git.ts`). */
  openGitFakeUrl?: string
}

export const BILLING_PROVIDERS = ['none', 'fake'] as const
export type BillingProviderKind = (typeof BILLING_PROVIDERS)[number]

/**
 * ACC-5's hosted model (docs/adr/0018-hosted-default-model.md): an Anthropic API key Nexgile holds, handed only to the
 * runners of Specs agent workspaces of organisations that use it. Whether an organisation may use it is the rollout
 * flag `specs.hosted_model` (off by default) and its owners' switch.
 */
export interface HostedModelConfig {
  /** PLATFORM_HOSTED_MODEL_API_KEY (or `_FILE`): the provider key. Never logged, never in an answer or an audit row. */
  apiKey: string
  /** PLATFORM_HOSTED_MODEL_MODELS: the models offered, the first the default. Default `claude-opus-5-5`. */
  models: readonly string[]
  /** PLATFORM_HOSTED_MODEL_DAILY_COST_USD: an organisation's agent cost in a UTC day while it uses the model, never above SPECS_AGENT_ORG_DAILY_COST_USD (the lower one holds). Default 5.00. */
  dailyCostUsd: number
  /**
   * PLATFORM_HOSTED_MODEL_FAKE_URL: development and test only, refused elsewhere: an OpenAI-compatible address (the
   * local stack's fake model) used in place of Anthropic's API, so tests never call the provider.
   */
  fakeUrl: string | null
}

export interface BillingConfig {
  /** PLATFORM_BILLING_PROVIDER: `none` (default: billing off, plans by the operator script) or `fake` (development and test only). */
  provider: BillingProviderKind
  /** PLATFORM_BILLING_FAKE_SECRET (or `_FILE`): the key the fake provider signs its webhooks with; required with `fake`. Never logged. */
  fakeSecret: string | null
  /** PLATFORM_BILLING_GRACE_DAYS: 0 to 60 (default 7) days a `past_due` subscription keeps its plan. */
  graceDays: number
  /** PLATFORM_BILLING_ALLOWED_ORIGINS: the origins of the provider's checkout and portal pages the web app may go to. */
  allowedOrigins: readonly string[]
  /** PLATFORM_BILLING_APPLY_PAUSED=1: webhooks are verified, stored and acknowledged, but no plan changes until it is unset. */
  applyPaused: boolean
}

export interface UsageConfig {
  /**
   * PLATFORM_QUOTA_STOPS: `on` (default) stops running workspaces of an organisation past a monthly limit plus its
   * grace; `off` keeps the warnings and the start refusals but never stops a running workspace.
   */
  quotaStops: boolean
}

/** PLT-12 steps 10 and 12. */
export interface NotificationsConfig {
  /**
   * PLATFORM_UNSUBSCRIBE_KEY (or `_FILE`): base64 of 32 bytes that sign unsubscribe links, and seal the confirmed rules
   * of an export (RUL-2, specs/rule-confirmations.ts) and signatures (SGN-11, specs/signatures/record.ts). The keys under which
   * requests with an Idempotency-Key are compared are made of it (http/middleware/idempotency.ts). Required outside
   * development and test; there, when unset, a random key is made at each start (links stop working on restart).
   */
  unsubscribeKey: Uint8Array
  /** True when `unsubscribeKey` was made at start (development and test only). */
  unsubscribeKeyGenerated: boolean
  /** PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS (or `_FILE`): comma-separated earlier keys, still accepted for 90 days after a rotation, or for as long as there are signatures sealed with them. */
  previousUnsubscribeKeys: readonly Uint8Array[]
  /** PLATFORM_SSE_MAX: open notification streams one instance holds at most (default 10000). */
  sseMax: number
  /**
   * PLATFORM_PUSH_TEST_ORIGIN: development and test only, refused elsewhere: the made-up push service of the tests, such as
   * http://127.0.0.1:4190 (EVR-1). Messages for phones go to its addresses too, beside those of the browsers' own push services.
   */
  pushTestOrigin: string | null
}

/** Files between a person's browser and a workspace (WEB-14, SHW-8). */
export interface FileTransfersConfig {
  /** PLATFORM_FILE_UPLOAD_MAX_MB: the largest file that a person may put into a workspace, in MiB (default and most 1024). An organisation can choose less. */
  uploadMaxMb: number
}

export const EMAIL_PROVIDERS = ['log', 'memory', 'smtp', 'none'] as const
export type EmailProviderKind = (typeof EMAIL_PROVIDERS)[number]

/** Email (PLT-12 step 6). */
export interface EmailConfig {
  /**
   * PLATFORM_EMAIL_PROVIDER: `log` (files in `dir`; the default in development), `memory` (the default in test) or
   * `smtp` (the default in staging and production, which refuse the first two). `none`: an installation for one organisation that has no mail server
   * (docs/cloud/single-customer.md#without-a-mail-server).
   */
  provider: EmailProviderKind
  /** PLATFORM_SMTP_URL (or `_FILE`): `smtp://` or `smtps://`, with the user name and password in production. Never logged. */
  smtpUrl: string | null
  /** TLS is required for SMTP (staging and production): `smtps://`, or `smtp://` with `?requireTLS=true` (STARTTLS). */
  requireTls: boolean
  /**
   * PLATFORM_SMTP_MICROSOFT_TENANT, PLATFORM_SMTP_MICROSOFT_CLIENT_ID and one of PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET, PLATFORM_SMTP_MICROSOFT_CERTIFICATE (each or `_FILE`) and
   * PLATFORM_SMTP_MICROSOFT_TOKEN_FILE: the application that signs in to a mailbox of Microsoft 365 in place of a password. Never logged.
   */
  microsoft: MicrosoftMailSettings | null
  /** PLATFORM_EMAIL_FROM: the sender, `Name <address>` or an address (required in staging and production). */
  from: string
  /** PLATFORM_EMAIL_REPLY_TO. */
  replyTo: string | null
  /** PLATFORM_EMAIL_DIR: where the `log` provider writes, relative to the folder the service runs in. */
  dir: string
  /** PLATFORM_EMAIL_MAX_PER_MINUTE: emails this deployment sends a minute at most (default 600). */
  maxPerMinute: number
  /**
   * PLATFORM_EMAIL_MAX_PER_PERSON_HOUR: emails one person gets in an hour before the others wait for a digest (20; mandatory ones do not count).
   * Only a developer's stack has another number: its few test people get the emails of hundreds of tests.
   */
  maxPerPersonHour: number
}

/** Emails that people forward to a project (SRC-13, docs/adr/0029-incoming-mail.md). */
export interface InboundMailConfig {
  /** PLATFORM_INBOUND_MAIL_DOMAIN: what stands behind the @ of a project's address, in small letters. */
  domain: string
  /**
   * PLATFORM_INBOUND_MAIL_SECRET and PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS (or `_FILE`): what the mail service sends in
   * `X-Nexgile-Mail-Secret` with each email. Never logged.
   */
  secrets: readonly string[]
}

/** The sender of development and test. */
/** What one person gets in an hour, everywhere but on a developer's stack. */
export const EMAILS_PER_PERSON_HOUR = 20
export const DEV_EMAIL_FROM = 'Nexgile <no-reply@nexgile.localhost>'

/** Backups of workspace volumes (OPS-06 step 6, docs/cloud/backups.md). */
export interface BackupsConfig {
  /**
   * BACKUP_VOLUME_SNAPSHOTS: run the `backups.volume_snapshots` job (every 15 minutes) over the runner provider's volume
   * snapshots: a snapshot at each stop (last 3 kept), every 6 hours while running (last 4), and a daily copy to
   * BACKUP_REGION (last 7). Off by default; OPS-06 M2 turns it on in staging. Needs a runner provider with volume
   * snapshots (`docker`, and OPS-11's hosted provider).
   */
  volumeSnapshots: boolean
  /** BACKUP_REGION: the region daily snapshot copies go to (OPS-02's backup region); unset: no copies are made. */
  region: string | null
}

/**
 * Runner providers (PLT-07 step 3, docs/cloud/workspaces-and-runners.md). `fake` keeps runners in memory (tests, and
 * development without Docker); `docker` runs them on the local Docker daemon (development and test only);
 * `kubernetes` (OPS-11 M2, D2) runs them as pods of the runner hosts' cluster through `HostedRunnerProvider`, in
 * staging and production on EKS, GKE, AKS and OKE, and in development on a local cluster such as kind. `fly-machines`
 * (ADR 0015) runs them as Fly Machines through the same `HostedRunnerProvider`, where there is no cluster.
 */
export const RUNNER_PROVIDERS = ['fake', 'docker', 'kubernetes', 'fly-machines'] as const
/** `RUNNER_PROVIDER=none`: no provider, whatever the environment's default (the workspace routes answer 503). */
export const RUNNER_PROVIDER_NONE = 'none'
export type RunnerProviderKind = (typeof RUNNER_PROVIDERS)[number]

/** The abuse detector (OPS-13 step 6). */
export interface AbuseConfig {
  /**
   * PLATFORM_ABUSE_SOURCE: where the detector reads runner CPU and egress decisions. By default the source that fits
   * the runner provider in development and test (`docker` for Docker's runners, `fake` otherwise), and none in staging
   * and production until OPS-11's hosted source (D2) adds its name; `none` turns the detector off. `docker` and `fake`
   * are refused in staging and production, and any other name everywhere. Null: no `abuse.detect` job.
   */
  source: AbuseSourceKind | null
}

/** The code index on the platform (WIS-1, docs/cloud/code-index-on-the-platform.md): what a copy of platform-api keeps near to it to search it. */
export interface CodeIndexConfig {
  /** CODE_INDEX_DIR: the folder for the sealed files; a folder of the system for things that may go when it is left out. */
  dir: string
  /** CODE_INDEX_DISK_MB: what they may take there. */
  diskBytes: number
  /** CODE_INDEX_MEMORY_MB: what the open ones may hold in memory. */
  memoryBytes: number
}

/** Machines that organisations connect themselves (MCH-9, docs/cloud/own-machines.md). */
export interface OwnMachinesConfig {
  /** OWN_MACHINES_DIR: the folder with the signed release of `nexgile-machine` that this installation serves; null: none. */
  dir: string | null
  /**
   * OWN_MACHINES_PEER_URL: where the other copies of platform-api reach the internal listener of this one (`ws://10.0.3.7:4101`), because a machine's connection
   * is in one copy. Null: the address of this process in the network that it is in.
   */
  peerUrl: string | null
}

/** Workspaces and runners (PLT-07 step 5). */
export interface RunnersConfig {
  /** Local API only. The existing staging worker owns all Fly operations. */
  sharedFly?: boolean
  /**
   * RUNNER_PROVIDER: who runs the runners. `docker` by default in development, `fake` in test; null in staging and
   * production until one is set, and anywhere with `RUNNER_PROVIDER=none` (the workspace routes then answer 503
   * `unavailable` with `runner_provider_not_configured`). `fake` and `docker` are refused in staging and production.
   */
  provider: RunnerProviderKind | null
  /** RUNNER_IMAGE: the runner image when the `runner_image` platform setting is absent (default `nexgile/cloud-runner:dev`). */
  image: string
  /** RUNNER_START_TIMEOUT_SECONDS: a start that is not ready by then ends `failed` (`start_timeout` or `provider_error`); default 120. */
  startTimeoutSeconds: number
  /** RUNNER_STOP_GRACE_SECONDS: how long a stopping runner may take to flush before it is killed; default 60. */
  stopGraceSeconds: number
  /** RUNNER_RECONCILE_INTERVAL_SECONDS: how often the reconciler looks at every workspace; default 15. */
  reconcileIntervalSeconds: number
  /** RUNNER_MAX_RESTARTS: crash restarts allowed within 10 minutes before the workspace ends `failed` (`crash_loop`); default 3. */
  maxRestarts: number
  /**
   * RUNNER_ORPHAN_GRACE_SECONDS: a runner the provider still has without an active runner instance (or an egress
   * gateway of a workspace with none) is removed once the orphan clean-up has seen it for this long; default 3600.
   */
  orphanGraceSeconds: number
  /** PLATFORM_DEFAULT_MAX_WORKSPACES: workspaces of an organisation until PLT-11's plans; default 20. */
  maxWorkspaces: number
  /** PLATFORM_DEFAULT_MAX_RUNNING: workspaces of an organisation that may run at once until PLT-11; default 3. */
  maxRunning: number
  /**
   * PLATFORM_MAX_RUNNING_RUNNERS (OPS-13 step 3): runners the whole environment may run at once, on top of each
   * organisation's limit. Required in staging and production (OPS-08 measures the value, docs/cloud/capacity-and-cost.md);
   * 10 in development and test. Over it a start or wake answers 503 `capacity_full` with `Retry-After: 60`.
   */
  maxRunningRunners: number
  /**
   * RUNNER_MAX_TURN_MINUTES (OPS-13 step 4): passed to every runner as `NEXGILE_RUNNER_MAX_TURN_MINUTES`; an agent turn
   * that runs longer is stopped with the `cloud.task.durationLimit` message; default 240.
   */
  maxTurnMinutes: number
  /** WORKSPACE_VOLUME_RETENTION_DAYS: a deleted workspace's volume is kept this long, then deleted; default 7. */
  volumeRetentionDays: number
  /**
   * RUNNER_HOUR_PRICES_USD (MCH-1), such as `small:0.02,medium:0.04,large:0.08`: what an hour of a machine of each size costs, for the
   * cost of each thread on the card of the thread and on the usage page. Null (unset): they show the time only.
   */
  hourPrices: Readonly<Record<PlainResourceClassName, number>> | null
  /** RUNNER_OTLP_ENDPOINT: the collector runners send telemetry to (RUN-12, `NEXGILE_RUNNER_OTLP_ENDPOINT`); unset by default. */
  otlpEndpoint: string | null
  /** RUNNER_LAYERS_URL: a mirror of the programs that a workspace fetches when somebody asks for them (SHW-6, `NEXGILE_RUNNER_LAYERS_URL`); null: from their publishers. */
  layersUrl: string | null
  /** RUNNER_PHONES_ON_TRIAL (MCH-8, development and test only): what `NEXGILE_RUNNER_PHONES_ON_TRIAL` of each runner is; null: phones only where the machine can run them. */
  phonesOnTrial: string | null
  /** RUNNER_ANTHROPIC_STANDIN (development and test only): the made-up model that answers a runner in Anthropic's place (`NEXGILE_TEST_PROVIDER_STANDINS`), so that an organisation's connection to Anthropic can be tried; null: Anthropic. */
  anthropicStandIn: string | null
  /** RUNNER_EXTENSION_STORE_URL: the store that the editor in the browser takes its extensions from (SHW-6, `NEXGILE_RUNNER_EXTENSION_STORE_URL`), in the form of Open VSX; null: Open VSX. */
  extensionStoreUrl: string | null
  /**
   * RUNNER_TLS_CA_FILE: a PEM file of the certificate authorities a runner's wss:// RPC endpoint must chain to, for
   * PLT-15's `callRunner` (OPS-11 sets it with the runner certificates). Unset (development and test, where the
   * Docker provider gives ws://): the system's authorities. Never a way to turn the check off.
   */
  tlsCaFile: string | null
  /**
   * RUNNER_DIAL_PROXY: an HTTP proxy of this machine (`http://127.0.0.1:<port>`) through which platform-api opens its
   * connections to a runner (the gateway's and `callRunner`'s WebSockets, the health request). For a developer's
   * machine whose runners are Fly Machines, which it reaches through the developers' relay
   * (docs/cloud/local-stack.md, "Workspaces on Fly.io"). TLS and its check stay end to end: the proxy passes bytes.
   * Development and test only; null everywhere else.
   */
  dialProxy: string | null
  /**
   * RUNNER_K8S_RUNTIME_CLASS (PLT-19, D2): the Kubernetes runtime class of runner pods, for OPS-11's `kubernetes`
   * provider (a microVM per pod). `NEXGILE_CLOUD` fills it; null on `local` and when neither is set.
   */
  runtimeClass: string | null
  /**
   * A runner provider `NEXGILE_CLOUD` names that is not configured yet (`kubernetes` while none of its settings,
   * `KUBERNETES_RUNNER_SETTINGS`, is set): the provider stays null, as before PLT-19, and the startup line says what is
   * pending.
   */
  pendingProvider: string | null
  /** The `kubernetes` provider's settings; null with any other provider. */
  kubernetes: KubernetesRunnerConfig | null
  /** The `fly-machines` provider's settings; null with any other provider. */
  fly: FlyRunnerConfig | null
  /**
   * RUNNER_EGRESS_PRIVATE_ALLOW: staging only, comma-separated `host:port` of OPS-08's fake model, passed as
   * `NEXGILE_EGRESS_PRIVATE_ALLOW` to the test organisations' runners only (RUN-09 step 3); refused in production.
   */
  egressPrivateAllow: string[]
  /** The Docker provider's settings (`RUNNER_DOCKER_*`). */
  docker: DockerRunnerConfig
}

/** The `fly-machines` runner provider (ADR 0015, docs/cloud/fly.md "Runners"). */
export interface FlyRunnerConfig {
  /** RUNNER_FLY_API_URL: Fly.io's Machines API; default `https://api.machines.dev`. */
  apiUrl: string
  /** RUNNER_FLY_API_TOKEN_FILE: the file of the API token of the runners' app (read again when it changes). An absolute path. */
  tokenFile: string
  /** RUNNER_FLY_EGRESS_API_TOKEN_FILE: the same for the gateways' app; default the runners' file (one token for both apps). */
  egressTokenFile: string
  /** RUNNER_FLY_APP: the app of the runners' Machines and the workspaces' volumes. */
  runnersApp: string
  /** RUNNER_FLY_EGRESS_APP: the app of the egress gateways' Machines (never the runners' app: its network policy shuts gateways in). */
  egressApp: string
  /** RUNNER_FLY_REGION: Fly.io's region of every Machine and volume, such as `iad`. */
  region: string
  /** RUNNER_FLY_PLATFORM_URL: platform-api's internal listener as a runner's Machine reaches it (https in staging and production). */
  platformUrl: string
  /**
   * RUNNER_FLY_PLATFORM_ADDRESSES: the addresses of RUNNER_FLY_PLATFORM_URL's host as a runner's Machine reaches it,
   * separated by commas, in place of a DNS lookup; null looks the host up. Development and test only: for a
   * platform-api outside Fly.io's private network, whose runners reach it through the developers' relay.
   */
  platformAddresses: string[] | null
  /**
   * RUNNER_FLY_SCOPE: whose Machines these are where several platform-api share the two apps (each developer's
   * machine has its own). The provider writes it on every Machine it makes and sees only the runners that carry it;
   * null (staging, production) sees the runners that carry none.
   */
  scope: string | null
  /** No setting: `trialMachinesFor` says it for the Runtimes for trials (HST-1). Fly.io then takes no daily copy of a volume, which nobody could delete at the end. */
  withoutCopies?: true
  /** RUNNER_FLY_IMAGE_REPOSITORY: the only repository runner images come from; default RUNNER_IMAGE's repository. */
  imageRepository: string
  /** RUNNER_FLY_EGRESS_IMAGE_REPOSITORY: where the gateways' app pulls the same image from; default the runners' repository. */
  egressImageRepository: string | null
  /** RUNNER_TLS_CA_FILE and RUNNER_TLS_CA_KEY_FILE: the runner CA (required with this provider), as with `kubernetes`. */
  caCertFile: string
  caKeyFile: string
}

/** The `kubernetes` runner provider (OPS-11 M2, docs/cloud/runner-hosting.md). */
export interface KubernetesRunnerConfig {
  /** RUNNER_K8S_API: null for `in-cluster` (the default: the service account platform-api runs as), else an https URL. */
  apiUrl: string | null
  /** RUNNER_K8S_API_TOKEN_FILE: with a URL, the bearer token's file (read again when it changes). An absolute path. */
  apiTokenFile: string | null
  /** RUNNER_K8S_API_CA_FILE: with a URL, the API server's CA (PEM). An absolute path. */
  apiCaFile: string | null
  /** RUNNER_K8S_NAMESPACE: the runners' namespace (runner-hosts' `namespace`); default `nexgile-runners`. */
  namespace: string
  /** RUNNER_K8S_SERVICE: the runners' headless Service, each pod's DNS subdomain; default `nexgile-runners`. */
  service: string
  /** RUNNER_K8S_CLUSTER_DOMAIN: default `cluster.local`. */
  clusterDomain: string
  /** RUNNER_K8S_STORAGE_CLASS: workspace volumes' class (runner-hosts' `volume_storage_class`); default `nexgile-runner-volumes`. */
  storageClass: string
  /** RUNNER_K8S_SNAPSHOT_CLASS: their VolumeSnapshotClass; default `nexgile-runner-volumes`. */
  snapshotClass: string
  /** RUNNER_K8S_VOLUME_ACCESS_MODE: `ReadWriteOncePod` (default) or `ReadWriteOnce` (a CSI driver without it). */
  volumeAccessMode: 'ReadWriteOncePod' | 'ReadWriteOnce'
  /** RUNNER_K8S_RECLAIM: `retain` (default: the classes retain, the provider lets data go on purpose) or `delete`. */
  reclaim: 'retain' | 'delete'
  /** RUNNER_K8S_REGION: the cluster's region (snapshots are labelled with it); required in staging and production. */
  region: string
  /** RUNNER_K8S_VOLUME_KEY_ID: the key the storage class encrypts with (runner-hosts' `kms_key_id`); required in staging and production. */
  volumeKeyId: string
  /** RUNNER_K8S_PLATFORM_URL: platform-api's internal listener as a runner pod reaches it (https in staging and production). */
  platformUrl: string
  /** RUNNER_K8S_IMAGE_REPOSITORY: the only repository runner images come from; default RUNNER_IMAGE's repository. */
  imageRepository: string
  /** RUNNER_K8S_USER_NAMESPACES: pods get `hostUsers: false`; off by default on the four clouds' microVM runtimes. */
  userNamespaces: boolean
  /** RUNNER_K8S_NODE_PROFILES: `runtime-default` (default) or `localhost` (RUN-09's seccomp and AppArmor files on the nodes). */
  nodeProfiles: 'localhost' | 'runtime-default'
  /**
   * RUNNER_K8S_GUEST_USER_NAMESPACES (default off): every runner pod starts with a privileged init container that
   * raises `user.max_user_namespaces` in the pod's own guest kernel and shares one whole /proc with the runner's
   * container, which then runs without the runtime's default seccomp profile; bubblewrap and Chromium's sandbox get no
   * user namespace in AWS's Nitro Sandbox otherwise (#437). Only with RUNNER_K8S_RUNTIME_CLASS=isolated-sandbox and
   * RUNNER_K8S_USER_NAMESPACES off; runner-hosts' `runtime.guest_user_namespaces` sets the namespace's admission to match.
   */
  guestUserNamespaces: boolean
  /** RUNNER_K8S_HOST_POOL: the runner pool's label and taint, `key=value`; default `nexgile.com/host-pool=runners`; `none` in development and test. */
  hostPool: { key: string; value: string } | null
  /**
   * MCH-10, the nodes with graphics cards, for workspaces of the size `gpu`; null without RUNNER_K8S_GPU_CARD (what a card is: `NVIDIA L4, 24` with its memory in
   * GiB). RUNNER_K8S_GPU_RESOURCE: how the cluster counts them (default `nvidia.com/gpu`). RUNNER_K8S_GPU_POOL: their label and taint (default
   * `nexgile.com/host-pool=runners-gpu`; `none` in development and test). RUNNER_K8S_GPU_RUNTIME_CLASS: where the runners' own passes no card on.
   * RUNNER_K8S_GPU_LIBRARIES_IMAGE and _FOLDER: more libraries than those of the driver.
   */
  graphics: KubernetesGraphics | null
  /** RUNNER_TLS_CA_FILE: the runner CA's certificate (required with this provider). */
  caCertFile: string
  /** RUNNER_TLS_CA_KEY_FILE: the runner CA's private key (PEM); platform-api issues each runner's RPC certificate with it. */
  caKeyFile: string
  /** `<service>.<namespace>.svc.<cluster domain>`: the DNS suffix of every runner pod's name. */
  runnerDomain: string
}

/** The Docker provider (PLT-07 step 4): development and test only. */
export interface DockerRunnerConfig {
  /** RUNNER_DOCKER_NETWORK: the network runners join (created when missing); default `nexgile-runners`. */
  network: string
  /**
   * RUNNER_DOCKER_PLATFORM_URL: platform-api's internal listener as a runner container reaches it (`NEXGILE_PLATFORM_URL`);
   * default `http://host.docker.internal:<PLATFORM_INTERNAL_PORT>` (`http://host.docker.internal:8081`).
   */
  platformUrl: string
  /**
   * RUNNER_DOCKER_BOOTSTRAP_DIR: where the bootstrap token files are written before a runner starts (mode 0700);
   * default `.data/runner-bootstrap` under the folder platform-api runs from. An absolute path.
   */
  bootstrapDir: string
  /**
   * RUNNER_DOCKER_DEV_GH_CA_FILE: development only, the fake GitHub's public certificate for RUN-03's `gh` wrapper
   * (default `../../infra/.data/fake-github/tls/cert.pem` from the folder platform-api runs from). An absolute path.
   */
  devGhCaFile: string
  /**
   * RUNNER_DOCKER_DEV_GITLAB_CA_FILE: development only, RUN-19's fake GitLab's public certificate (`cloud:dev
   * --gitlab=fake`), which runner containers trust for `host.docker.internal:4111` (default
   * `../../infra/.data/fake-gitlab/tls/cert.pem` from the folder platform-api runs from). An absolute path.
   */
  devGitLabCaFile: string
  /**
   * RUNNER_DOCKER_SECURITY_DIR: RUN-09's folder (`profile.json`, `seccomp-runner.json`) whose profile every runner
   * container gets (providers/docker-security.ts); default this checkout's `infra/runner/security`. An absolute path.
   */
  securityDir: string
  /** RUNNER_DOCKER_KVM (MCH-8): containers of the larger sizes get this machine's `/dev/kvm`, for phones; default off. */
  passesKvm: boolean
}

/** ADVISORIES_URL's default: what the makers of the open database offer for this, without a key (https://google.github.io/osv.dev/data/#data-dumps). */
export const ADVISORIES_URL_DEFAULT = 'https://osv-vulnerabilities.storage.googleapis.com'
/** RUNNER_DOCKER_SECURITY_DIR's default: RUN-09's folder in this checkout. */
export const DEFAULT_RUNNER_DOCKER_SECURITY_DIR = resolvePath(import.meta.dir, '../../../infra/runner/security')

/** The audit log and activity feed (PLT-10). */
export interface AuditConfig {
  /** PLATFORM_AUDIT_RETENTION_DAYS: sealed audit rows older than this are deleted daily (default 400; at least 90). */
  retentionDays: number
  /** PLATFORM_ACTIVITY_RETENTION_DAYS: activity events older than this are deleted daily (default 90). */
  activityRetentionDays: number
  /** Most rows one export holds (1,000,000 when unset; not an environment variable, tests lower it). */
  exportMaxRows?: number
  /** Rows an export reads per page and transaction (1,000 when unset; tests lower it). */
  exportPageRows?: number
}

/**
 * Key providers (PLT-09, PLT-20; docs/cloud/secrets-and-keys.md): `local` (the master key in the environment;
 * development, test and staging) and one KMS per cloud of D2, which `NEXGILE_CLOUD` picks by default.
 */
export const KEY_PROVIDERS = ['local', 'aws-kms', 'gcp-kms', 'azure-key-vault', 'oci-vault'] as const
export type KeyProviderKind = (typeof KEY_PROVIDERS)[number]
export const KMS_KEY_PROVIDERS = ['aws-kms', 'gcp-kms', 'azure-key-vault', 'oci-vault'] as const
/** PLATFORM_KMS_OCI_AUTH: who signs OCI Vault's requests. */
export const OCI_KMS_AUTHS = ['workload-identity', 'config-file'] as const

/** A cloud key provider's settings (PLT-20). */
export interface KmsConfig {
  /** PLATFORM_KMS_KEY_ID: the key that wraps new keys, in the cloud's own form (an ARN, a crypto key name, a versionless Key Vault key id, an OCID). */
  keyId: string
  /** PLATFORM_KMS_KEY_IDS_PREVIOUS: older keys of the same provider, used only to unwrap during a rotation. */
  previousKeyIds: readonly string[]
  /** PLATFORM_KMS_ENDPOINT: the key service's address (OCI Vault's crypto endpoint; elsewhere a stand-in or a private endpoint). */
  endpoint: string | null
  /** gcp-kms: GCE_METADATA_HOST, where the metadata server is (Google's own variable). */
  gcpMetadataHost: string | null
  /** azure-key-vault: AKS workload identity's variables. */
  azure: { tenantId: string; clientId: string; federatedTokenFile: string; authorityHost: string | null } | null
  /** oci-vault: PLATFORM_KMS_OCI_AUTH and, for `config-file`, OCI_CLI_CONFIG_FILE and OCI_CLI_PROFILE. */
  oci: { auth: (typeof OCI_KMS_AUTHS)[number]; configFile: string; profile: string } | null
}

/** Secrets and keys (PLT-09). */
export interface KeysConfig {
  /** PLATFORM_KEY_PROVIDER (default `local`, or `NEXGILE_CLOUD`'s KMS). */
  provider: KeyProviderKind
  /**
   * PLATFORM_MASTER_KEY (or `_FILE`): 32 bytes that wrap every organisation key and signing key with `local`. Never
   * logged. Empty with a KMS provider, which keeps its key in the cloud's HSM.
   */
  masterKey: Uint8Array
  /**
   * PLATFORM_MASTER_KEYS_PREVIOUS (or `_FILE`): older local master keys, used only to unwrap during a rotation; with a
   * KMS provider, the local keys rows still use until `keys.ts rotate-master` moves them to the KMS.
   */
  previousKeys: readonly Uint8Array[]
  /**
   * PLATFORM_ALLOW_LOCAL_KEYS: no longer has an effect. It let production run `local` until a KMS provider existed;
   * since PLT-20 production refuses `local` whatever it says.
   */
  allowLocalKeys: boolean
  /** PLATFORM_DEK_CACHE_SECONDS: how long an unwrapped organisation key stays in memory (default 300, 0 = never). */
  dekCacheSeconds: number
  /** The KMS provider's settings; null with `local`. */
  kms: KmsConfig | null
}

/**
 * Platform secrets read from the environment for runners (PLT-15's `secrets` answer, WEB-16's hosted sign-in): the
 * built-in OAuth client values the engine reads (packages/shared/src/auth/google-oauth.ts, microsoft-oauth.ts,
 * slack-oauth.ts). Each may also be given as `<NAME>_FILE`.
 */
export const PLATFORM_SECRET_NAMES = [
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'MICROSOFT_OAUTH_CLIENT_ID',
  'SLACK_OAUTH_CLIENT_ID',
  'SLACK_OAUTH_CLIENT_SECRET',
] as const
export type PlatformSecretName = (typeof PLATFORM_SECRET_NAMES)[number]

/** The GitHub App's settings (PLT-05 step 2): one App per environment (docs/cloud/github-app.md). */
export interface GitHubAppConfig {
  /** GITHUB_APP_ID: the App's numeric id. */
  id: string
  /** GITHUB_APP_SLUG: the App's URL name (`https://github.com/apps/<slug>`). */
  slug: string
  /** GITHUB_APP_CLIENT_ID: the issuer of the App JWT and the client of the user authorization during installation. */
  clientId: string
  /** GITHUB_APP_CLIENT_SECRET (or `_FILE`). Never logged. */
  clientSecret: string
  /** GITHUB_APP_PRIVATE_KEY (or `_FILE`): the App's PEM private key, which signs the App JWT. Never logged. */
  privateKeyPem: string
  /** GITHUB_APP_WEBHOOK_SECRET (or `_FILE`): the HMAC key of `X-Hub-Signature-256`. Never logged. */
  webhookSecret: string
  /** GITHUB_APP_WEBHOOK_SECRET_PREVIOUS (or `_FILE`): also accepted while the webhook secret is rotated. */
  webhookSecretPrevious: string | null
}

export interface GitHubConfig {
  /** GITHUB_API_URL (default https://api.github.com), without a trailing slash. */
  apiUrl: string
  /** GITHUB_WEB_URL (default https://github.com), without a trailing slash. */
  webUrl: string
  /** Null when none of the App settings is set: the GitHub routes then answer 503 `github_app_not_configured`. */
  app: GitHubAppConfig | null
}

/** The App settings that come together: set all of them or none. */
export const GITHUB_APP_VARIABLES = [
  'GITHUB_APP_ID',
  'GITHUB_APP_SLUG',
  'GITHUB_APP_CLIENT_ID',
  'GITHUB_APP_CLIENT_SECRET',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_APP_WEBHOOK_SECRET',
] as const

/** Shortest webhook secret accepted in staging and production (GitHub's docs ask for a random one; 32 bytes here). */
export const MIN_WEBHOOK_SECRET_LENGTH = 32

/** The message of a missing master key (PLT-09 step 1); there is no built-in development key. */
export const MASTER_KEY_REQUIRED = 'PLATFORM_MASTER_KEY is required (base64 of 32 bytes; see docs/cloud/secrets-and-keys.md)'

/** Limits of spec projects (SPC-01 step 6). Over one: 422 `limit_reached` naming it. */
export interface SpecsConfig {
  /** SPECS_MAX_PROJECTS_PER_ORG: live (not archived) projects of an organisation; default 200. */
  maxProjectsPerOrg: number
  /** SPECS_MAX_MEMBERS_PER_PROJECT: default 500. */
  maxMembersPerProject: number
  /** SPECS_MAX_SPECS_PER_PROJECT: live (not deleted) specs of a project; default 500. */
  maxSpecsPerProject: number
  /** SPECS_MAX_DOCUMENTS_PER_PROJECT: default 5000. */
  maxDocumentsPerProject: number
  /** SPECS_MAX_DOCUMENT_BYTES: the Markdown of one document in UTF-8 bytes, at most 524288 (the database's check); default 524288. */
  maxDocumentBytes: number
  /** SPECS_MAX_TITLE_CHARS: spec titles, at most 200 (the database's check); default 200. */
  maxTitleChars: number
  /** SPECS_MAX_PENDING_SUGGESTIONS: pending suggestions of one document (SPC-04), at most 500; default 500 (also when unset here). */
  maxPendingSuggestions?: number
}

/**
 * Agent jobs (SAG-01 step 7): the defaults of every organisation; PLT-11 plans may lower them per organisation. The
 * per-person rate counts jobs people start (`source = 'person'`); the daily cost and the concurrency count every job.
 */
export interface SpecsAgentConfig {
  /** SPECS_AGENT_JOB_MAX_COST_USD: the cap of one job; the runner stops the turn at it. Default 1.00. */
  jobMaxCostUsd: number
  /** SPECS_AGENT_JOB_TIMEOUT_MS: the wall time of one job. Default 600000 (10 minutes). */
  jobTimeoutMs: number
  /** SPECS_AGENT_ORG_DAILY_COST_USD: what an organisation's jobs may cost in a UTC day (unfinished jobs reserve their cap). Default 25.00. */
  orgDailyCostUsd: number
  /** SPECS_AGENT_ORG_CONCURRENT_JOBS: jobs `dispatched` or `running` at once per organisation (others wait `queued`). Default 3. */
  orgConcurrentJobs: number
  /** SPECS_AGENT_PERSON_JOBS_PER_HOUR: jobs one person starts in an hour. Default 30. */
  personJobsPerHour: number
  /**
   * SPECS_AGENT_MCP_URL: the Specs MCP address an Ask the agent turn's runner session calls (SAG-09 step 4). Default
   * `${PLATFORM_PUBLIC_URL}/mcp`; in the local stack in provider mode `http://host.docker.internal:4100/mcp`. Its host is
   * added to the egress allow-list of `specs_agent` workspaces, and of those that have uploaded code (RPO-17).
   */
  mcpUrl: string
  /** SPECS_AGENT_CHAT_MAX_COST_USD: the cap of one Ask the agent turn (and what a streaming turn reserves). Default 0.50. */
  chatMaxCostUsd: number
  /** SPECS_AGENT_CHAT_TIMEOUT_MS: the wall time of one Ask the agent turn. Default 180000 (3 minutes). */
  chatTimeoutMs: number
  /**
   * SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD (BRN-1.1): the cap of a turn that runs a workflow skill (Reverse
   * engineering, Get started: agent-chat/workflow-caps.ts), when the organisation's daily agent cost leaves room for it;
   * at least SPECS_AGENT_CHAT_MAX_COST_USD. Default 5.
   */
  chatWorkflowMaxCostUsd: number
  /**
   * SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS (BRN-1.1): the wall time of such a turn and of an automation's, at most 15 minutes (the life of the
   * turn's token for the Specs tools); a value below SPECS_AGENT_CHAT_TIMEOUT_MS counts as that. Default 900000 (15
   * minutes).
   */
  chatWorkflowTimeoutMs: number
  /**
   * SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS (TIM-1): how long one request to write may go on, over all parts of its answer, each of at most
   * SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS. Only with the switch `specs.full_depth`. Default 3600000 (an hour).
   */
  chatRequestTimeoutMs: number
  /**
   * SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD (TIM-1): what such a request may cost, all parts together. An organisation can set its own
   * (`requestUsd` of its agent limits). At least SPECS_AGENT_CHAT_MAX_COST_USD. Default 10.
   */
  chatRequestMaxCostUsd: number
  /** SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY: Ask the agent turns one person starts in an organisation in a UTC day. Default 60. */
  chatTurnsPerPersonPerDay: number
  /** SPECS_AGENT_CHAT_RETENTION_DAYS: days a chat not updated is kept before `agent_chat.purge` removes it. Default 180. */
  chatRetentionDays: number
  /** SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN: suggestions one Ask the agent answer's turn may make (AGT-2.3). Default 200. */
  chatSuggestionsPerTurn: number
  /** SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN: documents one turn's suggestions and comments may be in (AGT-2.3). Default 30. */
  chatDocumentsPerTurn: number
  /** SPECS_AGENT_CHAT_COMMENTS_PER_TURN: comments (on documents and work items) one turn may write (AGT-2.3). Default 20. */
  chatCommentsPerTurn: number
  /**
   * SPECS_WEB_SEARCH_URL: the results page the agent's `search_web` opens in its workspace's browser (AGT-8, ADR 0017),
   * with `{query}` once in its query string; https (http only in development and test, for the test stack's fake
   * search page). Default DuckDuckGo's HTML page (`SPEC_AGENT_WEB_SEARCH_URL_DEFAULT`).
   */
  webSearchUrl: string
}

/**
 * The most that an organisation's owners and admins may set for its agents (agent-limits/limits.ts); the numbers of
 * `SpecsAgentConfig`, `SpecsRecoveryConfig` and `HandoffConfig` hold until they set something.
 */
export interface AgentLimitsMaxConfig {
  /** AGENT_LIMITS_MAX_SPECS_DAY_USD: the day's cost of the agents of Specs and Studio. Default 1000. */
  specsDayUsd: number
  /** AGENT_LIMITS_MAX_RECOVERY_DAY_USD: the day's cost of the long recovery runs. Default 1000. */
  recoveryDayUsd: number
  /** AGENT_LIMITS_MAX_RUNS_DAY_USD: the day's budget of the cloud runs. Default 5000. */
  runsDayUsd: number
  /** AGENT_LIMITS_MAX_RUN_USD: the budget of one cloud run. Default 500. */
  runUsd: number
  /** AGENT_LIMITS_MAX_REQUEST_USD: what one request to write in a chat may cost, all parts of its answer together. Default 200. */
  requestUsd: number
  /** AGENT_LIMITS_MAX_RUNS_AT_ONCE: cloud runs at work at once. Default 100. */
  runsAtOnce: number
  /** AGENT_LIMITS_MAX_JOBS_AT_ONCE: agent jobs at once. Default 10. */
  jobsAtOnce: number
  /** AGENT_LIMITS_MAX_ANSWERS_PER_PERSON: what one person asks the agents in a day. Default 500. */
  answersPerPerson: number
}

/** Long recovery runs (RPO-7.2, specs/recovery/work.ts): what the agent's work on them may cost, apart from its other work. */
export interface SpecsRecoveryConfig {
  /** SPECS_RECOVERY_ORG_DAILY_COST_USD: what the long runs of an organisation may cost in a UTC day (an area that is worked on reserves its limit). Default 25.00. */
  orgDailyCostUsd: number
  /** SPECS_RECOVERY_AREA_MAX_COST_USD: what one try of an area may cost; the runner stops at it. Default 5.00. */
  areaMaxCostUsd: number
}

/**
 * Run with agent (TST-4.2, testing/agent-run.ts): one turn per execution of a test run in the project's agent workspace.
 * The defaults are `TEST_AGENT_LIMITS` of `@nexgile/platform-client`.
 */
export interface SpecsTestAgentConfig {
  /**
   * SPECS_TEST_AGENT_EXECUTION_TIMEOUT_MS: the wall time of one execution's turn; the runner stops it there and the
   * execution is recorded Blocked ("stopped at the time limit"). 60000 to 840000 (the turn's token lives this plus a
   * minute, at most 15 minutes). Default 600000 (10 minutes).
   */
  executionTimeoutMs: number
  /** SPECS_TEST_AGENT_EXECUTION_MAX_COST_USD: the cap of one execution's turn; Blocked ("cost limit") at it. Default 1.00. */
  executionMaxCostUsd: number
  /** SPECS_TEST_AGENT_RUN_MAX_EXECUTIONS: executions one agent run takes (1 to 100). Default 100. */
  runMaxExecutions: number
  /** SPECS_TEST_AGENT_RUN_MAX_COST_USD: what one agent run may cost; no execution starts once it spent this. Default 20.00. */
  runMaxCostUsd: number
}

/** Drift checks on pull requests (SAG-06 step 6). */
export interface DriftConfig {
  /** DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR: drift checks one repository may start in an hour; more complete `skipped`. Default 20. */
  perRepositoryPerHour: number
}

/** Cloud automations (SAG-04 steps 4, 6 and 13). */
export interface AutomationsConfig {
  /** AUTOMATIONS_DISABLED: the platform operator's switch; true skips every new run (`feature_disabled`) in every organisation and cancels running ones. Default false. */
  disabled: boolean
  /** AUTOMATION_ORG_RUNS_PER_HOUR: runs one organisation's automations may start in an hour; more are `skipped` (`org_hourly_limit`). Default 120. */
  orgRunsPerHour: number
  /** AUTOMATION_PROJECT_MAX: automations in one spec project; the next one answers 409 `limit_reached`. Default 100. */
  projectMax: number
}

/** Feedback and themes (SAG-05 step 10). */
export interface FeedbackConfig {
  /** FEEDBACK_SUBMITTER_RETENTION_DAYS: days an outsider's name and email stay on a feedback item (`feedback.retention`). Default 365. */
  submitterRetentionDays: number
}

/**
 * Run in cloud (HND-02 step 10): the defaults of every organisation; PLT-11 plans may override each. The per-person
 * rate counts runs people start (`source = 'person'`); the active runs and the day's budget count every run (SAG-04's
 * automation runs too).
 */
export interface HandoffConfig {
  /** HND_CLOUD_RUN_DEFAULT_BUDGET_USD: a run's budget when the request names none. Default 5. */
  defaultBudgetUsd: number
  /** HND_CLOUD_RUN_MAX_BUDGET_USD: the largest budget of one run (422 `budget_invalid` above it). Default 50. */
  maxBudgetUsd: number
  /** HND_CLOUD_RUNS_PER_PERSON_PER_HOUR: runs one person starts in an hour (429 `rate_limited`). Default 20. */
  personRunsPerHour: number
  /** HND_CLOUD_RUNS_ACTIVE_PER_ORG: runs at work at once per organisation (a person's next one waits for its turn). Default 20. */
  activePerOrg: number
  /**
   * HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD (Proposed): what an organisation's runs may spend in a UTC day, counting what
   * finished runs spent and the budget of every run that started and is not final (a person's next one waits for its
   * turn). Default 200.
   */
  orgDailyBudgetUsd: number
}

/** Threads that a token of the API starts (DOR-2, docs/cloud/api-threads.md), besides the limits of a person and of the organisation above. */
export interface CoworkThreadsConfig {
  /** COWORK_THREADS_PER_TOKEN_PER_HOUR and COWORK_THREADS_PER_TOKEN_PER_DAY: 429 `rate_limited` beyond. Default 30 and 200. */
  tokenLimits: { perHour: number; perDay: number }
}

/**
 * Retention of document versions (SPC-06 step 5), applied by the hourly `specs.versions.prune` job. Only unnamed `auto`
 * versions are ever pruned; the newest version of a document and a version a restore copied are kept.
 */
export interface SpecsVersionsConfig {
  /** SPECS_VERSIONS_KEEP_ALL_DAYS: every version is kept this long. Default 30. */
  keepAllDays: number
  /** SPECS_VERSIONS_KEEP_HOURLY_DAYS: after that, the last unnamed `auto` version of each hour until this age, then of each day. Default 90. */
  keepHourlyDays: number
  /** SPECS_MAX_VERSIONS_PER_DOCUMENT: past it the oldest prunable versions go first, whatever their age. Default 5000. */
  maxPerDocument: number
}

/** The largest message Bun's WebSocket takes (`BUN_WS_MAX_MESSAGE_BYTES`), so the most GATEWAY_MAX_MESSAGE_BYTES may be. */
export const GATEWAY_MESSAGE_BYTES_LIMIT = 16 * 1024 * 1024

/**
 * The runner gateway's limits (PLT-08 steps 2 and 6). Connections are counted in `gateway_connections` across
 * instances; message rates per connection (and per person, per instance).
 */
export interface GatewayConfig {
  /** GATEWAY_MAX_CONNECTIONS_PER_USER: open connections of one person, across organisations; default 10. */
  maxConnectionsPerUser: number
  /** GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE: default 20. */
  maxConnectionsPerWorkspace: number
  /** GATEWAY_MAX_CONNECTIONS_PER_ORG: default 200. */
  maxConnectionsPerOrg: number
  /** GATEWAY_MAX_MESSAGE_BYTES: the largest message either way, at most 16 MiB (Bun's limit); default 16 MiB. */
  maxMessageBytes: number
  /** GATEWAY_MESSAGES_PER_SECOND: a browser's messages per connection (burst four times as many); default 50. */
  messagesPerSecond: number
  /** GATEWAY_BYTES_PER_SECOND: a browser's bytes per connection (burst the larger of this and one message); default 8 MiB. */
  bytesPerSecond: number
  /** GATEWAY_MAX_OUTBOUND_QUEUE_BYTES: bytes waiting for a browser that does not read before it is closed 4107; default 16 MiB. */
  maxOutboundQueueBytes: number
}
/** Object storage (PLT-17 step 2): where objects live and how platform-api reaches them. */
export interface StorageConfig {
  /**
   * OBJECT_STORAGE_DRIVER: `s3` (default), `gcs` (Google Cloud Storage, PLT-19; NEXGILE_CLOUD=gcp's default),
   * `azure-blob` (Azure Blob Storage, PLT-19; NEXGILE_CLOUD=azure's default), `fs` (default in test) or `memory`.
   * Staging and production take `s3`, `gcs` or `azure-blob`.
   */
  driver: StorageDriver
  /** OBJECT_STORAGE_ENDPOINT: the server-side endpoint; null for the provider's default. https outside development and test. */
  endpoint: string | null
  /** OBJECT_STORAGE_PUBLIC_ENDPOINT: the endpoint of signed URLs, reachable from browsers (default: `endpoint`). */
  publicEndpoint: string | null
  /** OBJECT_STORAGE_REGION (default us-east-1). */
  region: string
  /** OBJECT_STORAGE_BUCKET (lasting objects, versioned) and OBJECT_STORAGE_EXPORTS_BUCKET (short-lived objects). */
  buckets: { objects: string; exports: string }
  /** OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY (or `_FILE`); null for the provider's default chain. Never logged. */
  accessKeyId: string | null
  secretAccessKey: string | null
  /** OBJECT_STORAGE_FORCE_PATH_STYLE (default: true when an endpoint is set). */
  forcePathStyle: boolean
  /** OBJECT_STORAGE_FS_DIR: the folder of the `fs` driver, relative to where platform-api runs (default ./.data/objects). */
  fsDir: string
  /** OBJECT_STORAGE_REPLICA_*: OPS-06's replica of the objects bucket, where deletions are repeated; null when unset. */
  replica: { bucket: string; endpoint: string | null; region: string } | null
  /**
   * The `gcs` driver (workload identity, no static key): OBJECT_STORAGE_GCS_SERVICE_ACCOUNT, the account that signs URLs
   * (default: the metadata server's); OBJECT_STORAGE_GCS_IAM_ENDPOINT, where `signBlob` is called (default
   * https://iamcredentials.googleapis.com; a Private Service Connect endpoint, or a stand-in in development); and
   * GCE_METADATA_HOST, where the metadata server is (Google's own variable; default metadata.google.internal).
   */
  gcs: { serviceAccount: string | null; iamEndpoint: string | null; metadataHost: string | null }
  /**
   * The `azure-blob` driver (Entra Workload ID, no account key): OBJECT_STORAGE_AZURE_ACCOUNT, the storage account
   * (required); OBJECT_STORAGE_AZURE_RESOURCE_ID, its Azure Resource Manager id, which `storage.ts check` reads the
   * account's settings through; OBJECT_STORAGE_AZURE_ARM_ENDPOINT (default https://management.azure.com). The identity
   * comes from AKS workload identity's own variables: AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_FEDERATED_TOKEN_FILE
   * (required) and AZURE_AUTHORITY_HOST (default https://login.microsoftonline.com/). Null for the other drivers.
   */
  azure: {
    account: string
    resourceId: string | null
    armEndpoint: string | null
    tenantId: string
    clientId: string
    federatedTokenFile: string
    authorityHost: string | null
  } | null
  /** PLATFORM_DEFAULT_STORAGE_BYTES_MAX: bytes one organisation may store until PLT-11's plan limits (default 10 GiB). */
  defaultBytesMax: number
}

export const STORAGE_DRIVERS = ['s3', 'gcs', 'azure-blob', 'fs', 'memory'] as const
export type StorageDriver = (typeof STORAGE_DRIVERS)[number]

/** Every `OBJECT_STORAGE_*` variable this service reads. Anything else starting with `OBJECT_STORAGE_` stops startup. */
export const KNOWN_STORAGE_VARIABLES: readonly string[] = [
  'OBJECT_STORAGE_DRIVER',
  'OBJECT_STORAGE_ENDPOINT',
  'OBJECT_STORAGE_PUBLIC_ENDPOINT',
  'OBJECT_STORAGE_REGION',
  'OBJECT_STORAGE_BUCKET',
  'OBJECT_STORAGE_EXPORTS_BUCKET',
  'OBJECT_STORAGE_ACCESS_KEY_ID',
  'OBJECT_STORAGE_ACCESS_KEY_ID_FILE',
  'OBJECT_STORAGE_SECRET_ACCESS_KEY',
  'OBJECT_STORAGE_SECRET_ACCESS_KEY_FILE',
  'OBJECT_STORAGE_FORCE_PATH_STYLE',
  'OBJECT_STORAGE_FS_DIR',
  'OBJECT_STORAGE_REPLICA_BUCKET',
  'OBJECT_STORAGE_REPLICA_ENDPOINT',
  'OBJECT_STORAGE_REPLICA_REGION',
  'OBJECT_STORAGE_GCS_SERVICE_ACCOUNT',
  'OBJECT_STORAGE_GCS_IAM_ENDPOINT',
  'OBJECT_STORAGE_AZURE_ACCOUNT',
  'OBJECT_STORAGE_AZURE_RESOURCE_ID',
  'OBJECT_STORAGE_AZURE_ARM_ENDPOINT',
]

/** Live co-editing of spec documents (SPC-02, `src/specs/collab`). */
export interface SpecsCollabConfig {
  /** SPECS_COLLAB_ALLOWED_ORIGINS: origins that may open a collaboration socket; default PLATFORM_ALLOWED_ORIGINS. */
  allowedOrigins: readonly string[]
  /** SPECS_COLLAB_MAX_MESSAGE_BYTES: one message from a client; over it the socket closes with 4413. Default 1048576. */
  maxMessageBytes: number
  /** SPECS_COLLAB_MAX_STATE_BYTES: a document's CRDT state; an update past it closes with 4413. Default 8388608. */
  maxStateBytes: number
  /** SPECS_COLLAB_MAX_CONNECTIONS_PER_DOCUMENT: default 100 (the 101st upgrade answers 429). */
  maxConnectionsPerDocument: number
  /** SPECS_COLLAB_MAX_CONNECTIONS_PER_PERSON: default 20 (the 21st upgrade answers 429). */
  maxConnectionsPerPerson: number
  /** SPECS_COLLAB_MESSAGES_PER_SECOND: per connection, refilled continuously; default 60. */
  messagesPerSecond: number
  /** SPECS_COLLAB_MESSAGES_BURST: the bucket size; the message after it closes with 4429. Default 200. */
  messagesBurst: number
  /** SPECS_COLLAB_IDLE_CLOSE_SECONDS: without a message from the client the socket closes with 4408; default 1800. */
  idleCloseSeconds: number
  /** SPECS_COLLAB_MAX_BUFFERED_BYTES: unstored updates one instance keeps while the database cannot be written; default 16777216. */
  maxBufferedBytes: number
  /** SPECS_COLLAB_OFFLINE_MAX_DAYS: offline edits older than this wait for the person (the ticket's `offlineMaxDays`); default 14. */
  offlineMaxDays: number
  /** Group commit period of a room (50 ms). */
  groupCommitMs: number
  /** A room unloads this long after its last connection closed (60 s). */
  roomUnloadMs: number
  /** How long a room keeps unstored updates while the database cannot be written (60 s). */
  bufferMaxMs: number
  /** A ticket's life (60 s). */
  ticketTtlSeconds: number
  /** How often each room reads OPS-16's `specs.coediting` for its connections (10 s; step 2). */
  coeditingCheckMs: number
  /** Compaction: a new snapshot when the updates since the last one pass this count (500) or these bytes (1 MB). */
  compactAfterUpdates: number
  compactAfterBytes: number
  /** The Markdown copy (step 7): this long after the last stored update (2 s), and at most this often while typing goes on (10 s). */
  materializeDebounceMs: number
  materializeMaxMs: number
  /** SPECS_MAX_DOCUMENT_BYTES: past it the Markdown is not written and the room refuses growing updates (4413). */
  maxDocumentBytes: number
  /** SPECS_VERSIONS_AUTO_IDLE_SECONDS: an `auto` version after this long without a change following changes; default 120. */
  versionsAutoIdleSeconds: number
  /** SPECS_VERSIONS_AUTO_MAX_SECONDS: and at least this often while changes go on; default 1800. */
  versionsAutoMaxSeconds: number
}

/** Organisation limits (PLT-04). */
export interface OrgsConfig {
  /** PLATFORM_MAX_ORGS_PER_USER: organisations one person may create and still belong to (default 10). */
  maxOrgsPerUser: number
  /** PLATFORM_DEFAULT_MAX_MEMBERS: members plus open invitations of an organisation until PLT-11's plans (default 50). */
  defaultMaxMembers: number
}

/** Secrets that may be given as `<NAME>_FILE`. */
export const SECRET_VARIABLES = [
  'PLATFORM_METRICS_TOKEN',
  'PLATFORM_OPERATOR_TOKEN',
  'PLATFORM_EDGE_SECRET',
  'PLATFORM_EDGE_SECRET_PREVIOUS',
  'PLATFORM_INBOUND_MAIL_SECRET',
  'PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS',
  'DATABASE_URL',
  'DATABASE_SYSTEM_URL',
  'PLATFORM_OIDC_CLIENT_SECRET',
  'PLATFORM_MASTER_KEY',
  'PLATFORM_MASTER_KEYS_PREVIOUS',
  'OBJECT_STORAGE_ACCESS_KEY_ID',
  'OBJECT_STORAGE_SECRET_ACCESS_KEY',
  ...PLATFORM_SECRET_NAMES,
  'GITHUB_APP_CLIENT_SECRET',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_APP_WEBHOOK_SECRET',
  'GITHUB_APP_WEBHOOK_SECRET_PREVIOUS',
  'PLATFORM_SMTP_URL',
  'PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET',
  'PLATFORM_SMTP_MICROSOFT_CERTIFICATE',
  'PLATFORM_UNSUBSCRIBE_KEY',
  'PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS',
  'PLATFORM_BILLING_FAKE_SECRET',
  'PLATFORM_HOSTED_MODEL_API_KEY',
  ...TRIAL_SECRETS,
] as const

/** Every `PLATFORM_*` variable this service reads. Anything else starting with `PLATFORM_` stops startup. */
export const KNOWN_PLATFORM_VARIABLES: readonly string[] = [
  'PLATFORM_ROLE',
  'PLATFORM_HOST',
  'PLATFORM_PORT',
  'PLATFORM_INTERNAL_HOST',
  'PLATFORM_INTERNAL_PORT',
  'PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES',
  'PLATFORM_INTERNAL_PLAINTEXT_OK',
  'PLATFORM_INTERNAL_TLS_CERT',
  'PLATFORM_INTERNAL_TLS_KEY',
  'PLATFORM_METRICS_TOKEN',
  'PLATFORM_OPERATOR_TOKEN',
  'PLATFORM_PUBLIC_URL',
  'PLATFORM_IDENTITY_ISSUER',
  'PLATFORM_ALLOWED_ORIGINS',
  'PLATFORM_TRUST_PROXY_HOPS',
  'PLATFORM_EDGE_SECRET',
  'PLATFORM_EDGE_SECRET_PREVIOUS',
  'PLATFORM_INBOUND_MAIL_DOMAIN',
  'PLATFORM_INBOUND_MAIL_SECRET',
  'PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS',
  'PLATFORM_ATTACK_TEST_DOMAINS',
  'PLATFORM_PREVIEWS_ADDRESS',
  'PLATFORM_PREVIEWS_DAYS',
  'PLATFORM_MAX_BODY_BYTES',
  'PLATFORM_LOG_LEVEL',
  'PLATFORM_LOG_FORMAT',
  'PLATFORM_SHUTDOWN_GRACE_MS',
  'PLATFORM_REQUEST_TIMEOUT_MS',
  'PLATFORM_VALIDATE_RESPONSES',
  'PLATFORM_RATE_LIMIT_STORE',
  'PLATFORM_RATE_LIMIT_FACTOR',
  'PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS',
  'PLATFORM_JOBS_POLL_MS',
  'PLATFORM_JOBS_CONCURRENCY',
  'PLATFORM_JOBS_LOCK_SECONDS',
  'PLATFORM_EMAIL_SIGNIN',
  'PLATFORM_OIDC_ISSUER',
  'PLATFORM_OIDC_CLIENT_ID',
  'PLATFORM_OIDC_CLIENT_SECRET',
  'PLATFORM_SESSION_IDLE_DAYS',
  'PLATFORM_SESSION_MAX_DAYS',
  'PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS',
  'PLATFORM_STAFF_EMAIL_DOMAINS',
  'PLATFORM_MAX_ORGS_PER_USER',
  'PLATFORM_DEFAULT_MAX_MEMBERS',
  'PLATFORM_AUDIT_RETENTION_DAYS',
  'PLATFORM_ACTIVITY_RETENTION_DAYS',
  'PLATFORM_KEY_PROVIDER',
  'PLATFORM_MASTER_KEY',
  'PLATFORM_MASTER_KEYS_PREVIOUS',
  'PLATFORM_ALLOW_LOCAL_KEYS',
  'PLATFORM_DEK_CACHE_SECONDS',
  'PLATFORM_KMS_KEY_ID',
  'PLATFORM_KMS_KEY_IDS_PREVIOUS',
  'PLATFORM_KMS_ENDPOINT',
  'PLATFORM_KMS_OCI_AUTH',
  'PLATFORM_DEFAULT_MAX_WORKSPACES',
  'PLATFORM_DEFAULT_MAX_RUNNING',
  'PLATFORM_MAX_RUNNING_RUNNERS',
  'PLATFORM_ABUSE_SOURCE',
  'PLATFORM_DEFAULT_STORAGE_BYTES_MAX',
  'PLATFORM_EMAIL_PROVIDER',
  'PLATFORM_SMTP_URL',
  'PLATFORM_SMTP_MICROSOFT_TENANT',
  'PLATFORM_SMTP_MICROSOFT_CLIENT_ID',
  'PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET',
  'PLATFORM_SMTP_MICROSOFT_CERTIFICATE',
  'PLATFORM_SMTP_MICROSOFT_TOKEN_FILE',
  'PLATFORM_EMAIL_FROM',
  'PLATFORM_EMAIL_REPLY_TO',
  'PLATFORM_EMAIL_DIR',
  'PLATFORM_FILE_UPLOAD_MAX_MB',
  'PLATFORM_EMAIL_MAX_PER_MINUTE',
  'PLATFORM_EMAIL_MAX_PER_PERSON_HOUR',
  'PLATFORM_UNSUBSCRIBE_KEY',
  'PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS',
  'PLATFORM_SSE_MAX',
  'PLATFORM_PUSH_TEST_ORIGIN',
  'PLATFORM_QUOTA_STOPS',
  'PLATFORM_BILLING_PROVIDER',
  'PLATFORM_BILLING_FAKE_SECRET',
  'PLATFORM_BILLING_GRACE_DAYS',
  'PLATFORM_BILLING_ALLOWED_ORIGINS',
  'PLATFORM_BILLING_APPLY_PAUSED',
  'PLATFORM_HOSTED_MODEL_API_KEY',
  'PLATFORM_HOSTED_MODEL_MODELS',
  'PLATFORM_HOSTED_MODEL_DAILY_COST_USD',
  'PLATFORM_HOSTED_MODEL_FAKE_URL',
  'PLATFORM_DIRECT_MODEL_FAKE_URL',
  'CODE_INDEX_DIR',
  'CODE_INDEX_DISK_MB',
  'CODE_INDEX_MEMORY_MB',
  'DICTATION_MODEL_DIR',
  'PLATFORM_ALLOW_PRIVATE_GIT_HOSTS',
  'PLATFORM_ALLOW_PRIVATE_DATA_HOSTS',
  'AZURE_DEVOPS_FAKE_URL',
  'BITBUCKET_FAKE_URL',
  'OPEN_GIT_FAKE_URL',
  'SOURCES_FAKE_URL',
  'CHAT_PROGRAMS_FAKE_URL',
  'CLOUDS_FAKE_URL',
  'PLATFORM_SSO_DNS_RESOLVER',
  'PLATFORM_SSO_DNS_SERVERS',
  'PLATFORM_SSO_ENFORCEMENT_OFF',
  'PLATFORM_SINGLE_ORG',
  ...INSTALLATION_VARIABLES,
  'STUDIO_GIVEN_CHECKERS',
  'PLATFORM_OPERATORS',
  ...SECRET_VARIABLES.filter((name) => name.startsWith('PLATFORM_')).map((name) => `${name}_FILE`),
]

/** Minimum length of a bearer token in staging and production. */
export const MIN_PRODUCTION_TOKEN_LENGTH = 16
/** PLATFORM_EDGE_SECRET, in every environment: it is the only thing between the internet and a forged client address. */
export const MIN_EDGE_SECRET_LENGTH = 32

export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid platform-api configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    this.name = 'ConfigError'
  }
}

type Env = Record<string, string | undefined>

const int = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, 'must be a whole number')
    .transform((v) => Number(v))
    .pipe(z.number().int().min(min).max(max))

/** US dollars with up to 4 decimals (the `numeric(10, 4)` of SAG-01's costs), above 0 and at most `max`. */
const usd = (max: number) =>
  z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/, 'must be an amount in US dollars, such as 1.50')
    .transform((v) => Number(v))
    .pipe(z.number().positive().max(max))

const bool = z
  .enum(['1', '0', 'true', 'false', 'yes', 'no', 'on', 'off'])
  .transform((v) => v === '1' || v === 'true' || v === 'yes' || v === 'on')

const host = z.string().min(1).max(255).regex(/^[A-Za-z0-9.:[\]-]+$/, 'must be a host name or IP address')

/** An S3 bucket name: 3 to 63 lower-case letters, digits, dots and dashes, starting and ending with a letter or digit. */
const bucketName = z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be an S3 bucket name (3 to 63 of a-z 0-9 . -)')

const EnvSchema = z.object({
  NEXGILE_ENV: z.enum(NEXGILE_ENVS).default('development'),
  NEXGILE_CLOUD: z.string().max(40).optional(),
  NEXGILE_VERSION: z
    .string()
    .regex(/^[A-Za-z0-9._+-]{1,100}$/, 'must be 1 to 100 letters, digits or . _ + -')
    .default('dev'),
  PLATFORM_ROLE: z.string().max(100).default('api,worker'),
  PLATFORM_HOST: host.default('127.0.0.1'),
  PLATFORM_PORT: int(0, 65535).default(8080),
  PLATFORM_INTERNAL_HOST: host.default('127.0.0.1'),
  PLATFORM_INTERNAL_PORT: int(0, 65535).default(8081),
  PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES: bool.optional(),
  PLATFORM_INTERNAL_PLAINTEXT_OK: bool.optional(),
  PLATFORM_INTERNAL_TLS_CERT: z.string().max(4096).optional(),
  PLATFORM_INTERNAL_TLS_KEY: z.string().max(4096).optional(),
  PLATFORM_METRICS_TOKEN: z.string().max(4096).optional(),
  PLATFORM_OPERATOR_TOKEN: z.string().max(4096).optional(),
  PLATFORM_PUBLIC_URL: z.string().max(2048).default('http://localhost:8080'),
  PLATFORM_ALLOWED_ORIGINS: z.string().max(8192).optional(),
  PLATFORM_TRUST_PROXY_HOPS: int(0, 10).default(0),
  PLATFORM_EDGE_SECRET: z.string().max(4096).optional(),
  PLATFORM_EDGE_SECRET_PREVIOUS: z.string().max(4096).optional(),
  PLATFORM_INBOUND_MAIL_DOMAIN: z.string().max(253).optional(),
  PLATFORM_INBOUND_MAIL_SECRET: z.string().max(4096).optional(),
  PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS: z.string().max(4096).optional(),
  PLATFORM_MAX_BODY_BYTES: int(1, 1024 * 1024 * 1024).default(1048576),
  PLATFORM_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  PLATFORM_LOG_FORMAT: z.enum(['json', 'pretty']).default('json'),
  PLATFORM_SHUTDOWN_GRACE_MS: int(0, 600_000).default(25000),
  PLATFORM_REQUEST_TIMEOUT_MS: int(1, 600_000).default(30000),
  PLATFORM_VALIDATE_RESPONSES: bool.optional(),
  OTEL_SERVICE_NAME: z.string().min(1).max(255).default('nexgile-platform-api'),
  DATABASE_URL: z.string().max(4096).optional(),
  DATABASE_SYSTEM_URL: z.string().max(4096).optional(),
  DATABASE_POOL_MAX: int(1, 1000).default(20),
  DATABASE_STATEMENT_TIMEOUT_MS: int(100, 3_600_000).default(15000),
  DATABASE_ACQUIRE_TIMEOUT_MS: int(1, 600_000).default(5000),
  DATABASE_STORAGE_LIMIT_BYTES: int(1, 2 ** 52).optional(),
  PLATFORM_RATE_LIMIT_STORE: z.enum(RATE_LIMIT_STORES).optional(),
  PLATFORM_RATE_LIMIT_FACTOR: int(1, 1000).default(1),
  PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: int(0, 400).default(0),
  PLATFORM_JOBS_POLL_MS: int(10, 600_000).default(1000),
  PLATFORM_JOBS_CONCURRENCY: int(1, 256).default(8),
  PLATFORM_JOBS_LOCK_SECONDS: int(1, 86_400).default(60),
  PLATFORM_EMAIL_SIGNIN: bool.optional(),
  PLATFORM_OIDC_ISSUER: z.string().max(2048).default(DEFAULT_OIDC_ISSUER),
  PLATFORM_OIDC_CLIENT_ID: z
    .string()
    .max(255)
    .regex(/^[\x21-\x7e]+$/, 'must be visible ASCII characters without spaces')
    .optional(),
  PLATFORM_OIDC_CLIENT_SECRET: z.string().max(4096).optional(),
  PLATFORM_SESSION_IDLE_DAYS: int(1, 365).default(7),
  PLATFORM_SESSION_MAX_DAYS: int(1, 365).default(30),
  PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS: z.string().max(8192).optional(),
  PLATFORM_STAFF_EMAIL_DOMAINS: z.string().max(8192).optional(),
  PLATFORM_MAX_ORGS_PER_USER: int(1, 10_000).default(10),
  PLATFORM_DEFAULT_MAX_MEMBERS: int(1, 1_000_000).default(50),
  // The audit log's guard trigger refuses deleting anything younger than 90 days (PLT-10, migration 0006).
  PLATFORM_AUDIT_RETENTION_DAYS: int(90, 36_500).default(400),
  PLATFORM_ACTIVITY_RETENTION_DAYS: int(1, 36_500).default(90),
  // PLT-19: no default here, so NEXGILE_CLOUD's can apply when it is unset (`local` otherwise)
  PLATFORM_KEY_PROVIDER: z.string().max(100).optional(),
  PLATFORM_MASTER_KEY: z.string().max(4096).optional(),
  PLATFORM_MASTER_KEYS_PREVIOUS: z.string().max(65536).optional(),
  PLATFORM_ALLOW_LOCAL_KEYS: bool.optional(),
  PLATFORM_DEK_CACHE_SECONDS: int(0, 300).default(300),
  PLATFORM_KMS_KEY_ID: z.string().max(256).optional(),
  PLATFORM_KMS_KEY_IDS_PREVIOUS: z.string().max(4096).optional(),
  PLATFORM_KMS_ENDPOINT: z.string().max(2048).optional(),
  PLATFORM_KMS_OCI_AUTH: z.enum(OCI_KMS_AUTHS).optional(),
  OCI_CLI_CONFIG_FILE: z.string().min(1).max(1024).optional(),
  OCI_CLI_PROFILE: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/, 'must be a profile name').optional(),
  OBJECT_STORAGE_DRIVER: z.enum(STORAGE_DRIVERS).optional(),
  OBJECT_STORAGE_ENDPOINT: z.string().max(2048).optional(),
  OBJECT_STORAGE_PUBLIC_ENDPOINT: z.string().max(2048).optional(),
  OBJECT_STORAGE_REGION: z.string().regex(/^[a-z0-9-]{1,64}$/, 'must be a region name such as us-east-1').default('us-east-1'),
  OBJECT_STORAGE_BUCKET: bucketName.optional(),
  OBJECT_STORAGE_EXPORTS_BUCKET: bucketName.optional(),
  OBJECT_STORAGE_ACCESS_KEY_ID: z.string().max(256).optional(),
  OBJECT_STORAGE_SECRET_ACCESS_KEY: z.string().max(1024).optional(),
  OBJECT_STORAGE_FORCE_PATH_STYLE: bool.optional(),
  OBJECT_STORAGE_FS_DIR: z.string().min(1).max(1024).default('./.data/objects'),
  OBJECT_STORAGE_REPLICA_BUCKET: bucketName.optional(),
  OBJECT_STORAGE_REPLICA_ENDPOINT: z.string().max(2048).optional(),
  OBJECT_STORAGE_REPLICA_REGION: z.string().regex(/^[a-z0-9-]{1,64}$/, 'must be a region name such as us-east-1').optional(),
  OBJECT_STORAGE_GCS_SERVICE_ACCOUNT: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}@[a-z0-9][a-z0-9.-]{0,199}$/, 'must be a service account email').optional(),
  OBJECT_STORAGE_GCS_IAM_ENDPOINT: z.string().max(2048).optional(),
  GCE_METADATA_HOST: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}(:\d{1,5})?$/, 'must be a host or host:port').optional(),
  OBJECT_STORAGE_AZURE_ACCOUNT: z.string().regex(/^[a-z0-9]{3,24}$/, 'must be a storage account name (3 to 24 lower-case letters and digits)').optional(),
  OBJECT_STORAGE_AZURE_RESOURCE_ID: z
    .string()
    .regex(/^\/subscriptions\/[0-9a-fA-F-]{36}\/resourceGroups\/[-\w.()]{1,90}\/providers\/Microsoft\.Storage\/storageAccounts\/[a-z0-9]{3,24}$/, 'must be /subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.Storage/storageAccounts/<account>')
    .optional(),
  OBJECT_STORAGE_AZURE_ARM_ENDPOINT: z.string().max(2048).optional(),
  AZURE_TENANT_ID: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, 'must be a tenant id (a GUID)').optional(),
  AZURE_CLIENT_ID: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, 'must be a client id (a GUID)').optional(),
  AZURE_FEDERATED_TOKEN_FILE: z.string().min(1).max(1024).optional(),
  AZURE_AUTHORITY_HOST: z.string().max(2048).optional(),
  PLATFORM_DEFAULT_STORAGE_BYTES_MAX: int(1, Number.MAX_SAFE_INTEGER).default(10_737_418_240),
  GOOGLE_OAUTH_CLIENT_ID: z.string().max(4096).optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().max(4096).optional(),
  MICROSOFT_OAUTH_CLIENT_ID: z.string().max(4096).optional(),
  SLACK_OAUTH_CLIENT_ID: z.string().max(4096).optional(),
  SLACK_OAUTH_CLIENT_SECRET: z.string().max(4096).optional(),
  GITHUB_API_URL: z.string().max(2048).default('https://api.github.com'),
  GITHUB_WEB_URL: z.string().max(2048).default('https://github.com'),
  GITHUB_APP_ID: z.string().regex(/^\d{1,20}$/, 'must be the App\'s numeric id').optional(),
  GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, 'must be the App\'s URL name (lower-case letters, digits and -)').optional(),
  GITHUB_APP_CLIENT_ID: z
    .string()
    .max(255)
    .regex(/^[\x21-\x7e]+$/, 'must be visible ASCII characters without spaces')
    .optional(),
  GITHUB_APP_CLIENT_SECRET: z.string().max(4096).optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().max(16384).optional(),
  GITHUB_APP_WEBHOOK_SECRET: z.string().max(4096).optional(),
  GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: z.string().max(4096).optional(),
  RUNNER_PROVIDER: z.string().max(100).optional(),
  NEXGILE_DEV_SHARED_FLY: z.enum(['0', '1']).optional(),
  RUNNER_K8S_RUNTIME_CLASS: z.string().max(100).optional(),
  RUNNER_IMAGE: z.string().max(512).default(DEFAULT_RUNNER_IMAGE),
  RUNNER_START_TIMEOUT_SECONDS: int(1, 3600).default(120),
  RUNNER_STOP_GRACE_SECONDS: int(0, 600).default(60),
  RUNNER_RECONCILE_INTERVAL_SECONDS: int(1, 3600).default(15),
  RUNNER_MAX_RESTARTS: int(0, 100).default(3),
  RUNNER_ORPHAN_GRACE_SECONDS: int(60, 604_800).default(3600),
  PLATFORM_DEFAULT_MAX_WORKSPACES: int(1, 100_000).default(20),
  PLATFORM_DEFAULT_MAX_RUNNING: int(1, 100_000).default(3),
  PLATFORM_MAX_RUNNING_RUNNERS: int(1, 1_000_000).optional(),
  PLATFORM_ABUSE_SOURCE: z.string().max(100).optional(),
  RUNNER_MAX_TURN_MINUTES: int(1, 1440).default(240),
  WORKSPACE_VOLUME_RETENTION_DAYS: int(0, 3650).default(7),
  RUNNER_HOUR_PRICES_USD: z.string().max(200).optional(),
  SPECS_MAX_PROJECTS_PER_ORG: int(1, 100_000).default(200),
  SPECS_MAX_MEMBERS_PER_PROJECT: int(1, 100_000).default(500),
  SPECS_MAX_SPECS_PER_PROJECT: int(1, 100_000).default(500),
  SPECS_MAX_DOCUMENTS_PER_PROJECT: int(1, 1_000_000).default(5000),
  SPECS_MAX_DOCUMENT_BYTES: int(1024, 524_288).default(524_288),
  SPECS_MAX_TITLE_CHARS: int(1, 200).default(200),
  SPECS_MAX_PENDING_SUGGESTIONS: int(1, 500).default(500),
  SPECS_AGENT_JOB_MAX_COST_USD: usd(100).default(1),
  SPECS_AGENT_JOB_TIMEOUT_MS: int(10_000, 3_600_000).default(600_000),
  SPECS_AGENT_ORG_DAILY_COST_USD: usd(100_000).default(25),
  SPECS_AGENT_ORG_CONCURRENT_JOBS: int(1, 100).default(3),
  DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR: int(1, 10_000).default(20),
  FEEDBACK_SUBMITTER_RETENTION_DAYS: int(1, 3650).default(365),
  AUTOMATIONS_DISABLED: bool.default(false),
  AUTOMATION_ORG_RUNS_PER_HOUR: int(1, 100_000).default(120),
  AUTOMATION_PROJECT_MAX: int(1, 1000).default(100),
  SPECS_AGENT_PERSON_JOBS_PER_HOUR: int(1, 10_000).default(30),
  SPECS_AGENT_MCP_URL: z.string().max(2048).optional(),
  SPECS_AGENT_CHAT_MAX_COST_USD: usd(100).default(0.5),
  SPECS_AGENT_CHAT_TIMEOUT_MS: int(10_000, 3_600_000).default(180_000),
  SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD: usd(100).default(5),
  SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS: int(10_000, 900_000).default(900_000),
  SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS: int(60_000, 14_400_000).default(3_600_000),
  SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD: usd(1000).default(10),
  SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY: int(1, 100_000).default(60),
  SPECS_RECOVERY_ORG_DAILY_COST_USD: usd(100_000).default(25),
  AGENT_LIMITS_MAX_SPECS_DAY_USD: usd(1_000_000).default(1000),
  AGENT_LIMITS_MAX_RECOVERY_DAY_USD: usd(1_000_000).default(1000),
  AGENT_LIMITS_MAX_RUNS_DAY_USD: usd(1_000_000).default(5000),
  AGENT_LIMITS_MAX_RUN_USD: usd(10_000).default(500),
  AGENT_LIMITS_MAX_REQUEST_USD: usd(10_000).default(200),
  AGENT_LIMITS_MAX_RUNS_AT_ONCE: int(1, 10_000).default(100),
  AGENT_LIMITS_MAX_JOBS_AT_ONCE: int(1, 100).default(10),
  AGENT_LIMITS_MAX_ANSWERS_PER_PERSON: int(1, 100_000).default(500),
  SPECS_RECOVERY_AREA_MAX_COST_USD: usd(100).default(5),
  SPECS_AGENT_CHAT_RETENTION_DAYS: int(1, 3650).default(180),
  SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN: int(1, 2000).default(200),
  SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN: int(1, 500).default(30),
  SPECS_AGENT_CHAT_COMMENTS_PER_TURN: int(1, 500).default(20),
  SPECS_TEST_AGENT_EXECUTION_TIMEOUT_MS: int(60_000, 840_000).default(600_000),
  SPECS_TEST_AGENT_EXECUTION_MAX_COST_USD: usd(100).default(1),
  SPECS_TEST_AGENT_RUN_MAX_EXECUTIONS: int(1, 100).default(100),
  SPECS_TEST_AGENT_RUN_MAX_COST_USD: usd(10_000).default(20),
  SPECS_WEB_SEARCH_URL: z.string().max(2048).optional(),
  HND_CLOUD_RUN_DEFAULT_BUDGET_USD: usd(10_000).default(5),
  HND_CLOUD_RUN_MAX_BUDGET_USD: usd(10_000).default(50),
  HND_CLOUD_RUNS_PER_PERSON_PER_HOUR: int(1, 10_000).default(20),
  COWORK_THREADS_PER_TOKEN_PER_HOUR: int(1, 10_000).default(30),
  COWORK_THREADS_PER_TOKEN_PER_DAY: int(1, 100_000).default(200),
  HND_CLOUD_RUNS_ACTIVE_PER_ORG: int(1, 10_000).default(20),
  HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD: usd(1_000_000).default(200),
  GATEWAY_MAX_CONNECTIONS_PER_USER: int(1, 10_000).default(10),
  GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE: int(1, 100_000).default(20),
  GATEWAY_MAX_CONNECTIONS_PER_ORG: int(1, 1_000_000).default(200),
  GATEWAY_MAX_MESSAGE_BYTES: int(1024, 16 * 1024 * 1024).default(16 * 1024 * 1024),
  GATEWAY_MESSAGES_PER_SECOND: int(1, 100_000).default(50),
  GATEWAY_BYTES_PER_SECOND: int(1024, 1024 * 1024 * 1024).default(8 * 1024 * 1024),
  GATEWAY_MAX_OUTBOUND_QUEUE_BYTES: int(64 * 1024, 1024 * 1024 * 1024).default(16 * 1024 * 1024),
  SPECS_COLLAB_ALLOWED_ORIGINS: z.string().max(8192).optional(),
  SPECS_COLLAB_MAX_MESSAGE_BYTES: int(1024, 16_777_216).default(1_048_576),
  SPECS_COLLAB_MAX_STATE_BYTES: int(65_536, 16_777_216).default(8_388_608),
  SPECS_COLLAB_MAX_CONNECTIONS_PER_DOCUMENT: int(1, 10_000).default(100),
  SPECS_COLLAB_MAX_CONNECTIONS_PER_PERSON: int(1, 1000).default(20),
  SPECS_COLLAB_MESSAGES_PER_SECOND: int(1, 10_000).default(60),
  SPECS_COLLAB_MESSAGES_BURST: int(1, 100_000).default(200),
  SPECS_COLLAB_IDLE_CLOSE_SECONDS: int(10, 86_400).default(1800),
  SPECS_COLLAB_MAX_BUFFERED_BYTES: int(65_536, 1_073_741_824).default(16_777_216),
  SPECS_COLLAB_OFFLINE_MAX_DAYS: int(1, 365).default(14),
  SPECS_VERSIONS_AUTO_IDLE_SECONDS: int(1, 86_400).default(120),
  SPECS_VERSIONS_AUTO_MAX_SECONDS: int(1, 86_400).default(1800),
  SPECS_VERSIONS_KEEP_ALL_DAYS: int(1, 3650).default(30),
  SPECS_VERSIONS_KEEP_HOURLY_DAYS: int(1, 3650).default(90),
  SPECS_MAX_VERSIONS_PER_DOCUMENT: int(10, 1_000_000).default(5000),
  ...KNOWLEDGE_ENV,
  RUNNER_OTLP_ENDPOINT: z.string().max(2048).optional(),
  RUNNER_LAYERS_URL: z.string().max(2048).optional(),
  RUNNER_PHONES_ON_TRIAL: z.enum(['', 'made-up', 'without-kvm']).optional(),
  RUNNER_ANTHROPIC_STANDIN: z.union([z.literal(''), z.url({ protocol: /^http$/, hostname: /^(127\.0\.0\.1|localhost|host\.docker\.internal)$/ })]).optional(),
  RUNNER_EXTENSION_STORE_URL: z.string().max(2048).optional(),
  RUNNER_TLS_CA_FILE: z.string().max(4096).optional(),
  OWN_MACHINES_DIR: z.string().max(500).optional(),
  CODE_INDEX_DIR: z.string().max(500).optional(),
  CODE_INDEX_DISK_MB: int(100, 1_000_000).default(4096),
  CODE_INDEX_MEMORY_MB: int(64, 65_536).default(512),
  DICTATION_MODEL_DIR: z.string().max(500).optional(),
  OWN_MACHINES_PEER_URL: z.string().max(300).optional(),
  RUNNER_DIAL_PROXY: z.string().max(200).optional(),
  RUNNER_TLS_CA_KEY_FILE: z.string().max(4096).optional(),
  RUNNER_K8S_API: z.string().max(2048).optional(),
  RUNNER_K8S_API_TOKEN_FILE: z.string().max(4096).optional(),
  RUNNER_K8S_API_CA_FILE: z.string().max(4096).optional(),
  RUNNER_K8S_NAMESPACE: z.string().max(100).optional(),
  RUNNER_K8S_SERVICE: z.string().max(100).optional(),
  RUNNER_K8S_CLUSTER_DOMAIN: z.string().max(253).optional(),
  RUNNER_K8S_STORAGE_CLASS: z.string().max(253).optional(),
  RUNNER_K8S_SNAPSHOT_CLASS: z.string().max(253).optional(),
  RUNNER_K8S_VOLUME_ACCESS_MODE: z.string().max(40).optional(),
  RUNNER_K8S_RECLAIM: z.string().max(20).optional(),
  RUNNER_K8S_REGION: z.string().max(64).optional(),
  RUNNER_K8S_VOLUME_KEY_ID: z.string().max(2048).optional(),
  RUNNER_K8S_PLATFORM_URL: z.string().max(2048).optional(),
  RUNNER_K8S_IMAGE_REPOSITORY: z.string().max(512).optional(),
  RUNNER_K8S_USER_NAMESPACES: z.string().max(10).optional(),
  RUNNER_K8S_NODE_PROFILES: z.string().max(40).optional(),
  RUNNER_K8S_GUEST_USER_NAMESPACES: z.string().max(10).optional(),
  RUNNER_K8S_HOST_POOL: z.string().max(400).optional(),
  RUNNER_K8S_GPU_CARD: z.string().max(200).optional(),
  RUNNER_K8S_GPU_RESOURCE: z.string().max(400).optional(),
  RUNNER_K8S_GPU_POOL: z.string().max(400).optional(),
  RUNNER_K8S_GPU_RUNTIME_CLASS: z.string().max(100).optional(),
  RUNNER_K8S_GPU_LIBRARIES_IMAGE: z.string().max(512).optional(),
  RUNNER_K8S_GPU_LIBRARIES_FOLDER: z.string().max(400).optional(),
  RUNNER_FLY_API_URL: z.string().max(2048).optional(),
  RUNNER_FLY_API_TOKEN_FILE: z.string().max(4096).optional(),
  RUNNER_FLY_EGRESS_API_TOKEN_FILE: z.string().max(4096).optional(),
  RUNNER_FLY_APP: z.string().max(100).optional(),
  RUNNER_FLY_EGRESS_APP: z.string().max(100).optional(),
  RUNNER_FLY_REGION: z.string().max(16).optional(),
  RUNNER_FLY_PLATFORM_URL: z.string().max(2048).optional(),
  RUNNER_FLY_PLATFORM_ADDRESSES: z.string().max(600).optional(),
  RUNNER_FLY_SCOPE: z.string().max(40).optional(),
  RUNNER_FLY_IMAGE_REPOSITORY: z.string().max(512).optional(),
  RUNNER_FLY_EGRESS_IMAGE_REPOSITORY: z.string().max(512).optional(),
  KUBERNETES_SERVICE_HOST: z.string().max(255).optional(),
  KUBERNETES_SERVICE_PORT: z.string().max(10).optional(),
  BACKUP_VOLUME_SNAPSHOTS: bool.optional(),
  BACKUP_REGION: z.string().regex(/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/, 'must be a region name: 3 to 32 lower-case letters, digits or hyphens').optional(),
  RUNNER_EGRESS_PRIVATE_ALLOW: z.string().max(2048).optional(),
  RUNNER_DOCKER_NETWORK: z.string().max(200).default('nexgile-runners'),
  RUNNER_DOCKER_PLATFORM_URL: z.string().max(2048).optional(),
  RUNNER_DOCKER_BOOTSTRAP_DIR: z.string().max(4096).default('.data/runner-bootstrap'),
  RUNNER_DOCKER_DEV_GH_CA_FILE: z.string().max(4096).default('../../infra/.data/fake-github/tls/cert.pem'),
  RUNNER_DOCKER_DEV_GITLAB_CA_FILE: z.string().max(4096).default('../../infra/.data/fake-gitlab/tls/cert.pem'),
  RUNNER_DOCKER_SECURITY_DIR: z.string().max(4096).optional(),
  RUNNER_DOCKER_KVM: bool.default(false),
  PLATFORM_EMAIL_PROVIDER: z.enum(EMAIL_PROVIDERS).optional(),
  PLATFORM_SMTP_URL: z.string().max(2048).optional(),
  PLATFORM_SMTP_MICROSOFT_TENANT: z.string().max(200).optional(),
  PLATFORM_SMTP_MICROSOFT_CLIENT_ID: z.string().max(200).optional(),
  PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET: z.string().max(1000).optional(),
  PLATFORM_SMTP_MICROSOFT_CERTIFICATE: z.string().max(20_000).optional(),
  PLATFORM_SMTP_MICROSOFT_TOKEN_FILE: z.string().max(4096).optional(),
  PLATFORM_EMAIL_FROM: z.string().max(320).optional(),
  PLATFORM_EMAIL_REPLY_TO: z.string().max(320).optional(),
  PLATFORM_EMAIL_DIR: z.string().min(1).max(1024).default('./.data/emails'),
  PLATFORM_FILE_UPLOAD_MAX_MB: int(1, WORKSPACE_UPLOAD_MAX_BYTES / 1024 / 1024).default(WORKSPACE_UPLOAD_MAX_BYTES / 1024 / 1024),
  PLATFORM_EMAIL_MAX_PER_MINUTE: int(1, 100_000).default(600),
  PLATFORM_EMAIL_MAX_PER_PERSON_HOUR: int(1, 100_000).default(EMAILS_PER_PERSON_HOUR),
  PLATFORM_UNSUBSCRIBE_KEY: z.string().max(200).optional(),
  PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS: z.string().max(4000).optional(),
  PLATFORM_SSE_MAX: int(1, 1_000_000).default(10_000),
  PLATFORM_PUSH_TEST_ORIGIN: z.string().max(200).optional(),
  PLATFORM_QUOTA_STOPS: z.enum(['on', 'off'], { message: 'must be on or off' }).default('on'),
  PLATFORM_BILLING_PROVIDER: z.enum(BILLING_PROVIDERS, { message: `must be one of ${BILLING_PROVIDERS.join(', ')}` }).default('none'),
  PLATFORM_BILLING_FAKE_SECRET: z.string().min(1).max(512).optional(),
  PLATFORM_BILLING_GRACE_DAYS: int(0, 60).default(7),
  PLATFORM_BILLING_ALLOWED_ORIGINS: z.string().max(4096).optional(),
  PLATFORM_BILLING_APPLY_PAUSED: z.enum(['0', '1'], { message: 'must be 0 or 1' }).default('0'),
  PLATFORM_HOSTED_MODEL_API_KEY: z.string().max(4096).optional(),
  PLATFORM_HOSTED_MODEL_MODELS: z.string().max(2000).optional(),
  PLATFORM_HOSTED_MODEL_DAILY_COST_USD: usd(100_000).default(5),
  PLATFORM_HOSTED_MODEL_FAKE_URL: z.string().max(2048).optional(),
  PLATFORM_DIRECT_MODEL_FAKE_URL: z.string().max(2048).optional(),
  PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: z.string().max(4096).optional(),
  PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: z.string().max(4096).optional(),
  AZURE_DEVOPS_FAKE_URL: z.string().max(200).optional(),
  BITBUCKET_FAKE_URL: z.string().max(200).optional(),
  ADVISORIES_URL: z.string().max(2048).optional(),
  SOURCES_FAKE_URL: z.string().max(200).optional(),
  CHAT_PROGRAMS_FAKE_URL: z.string().max(200).optional(),
  CLOUDS_FAKE_URL: z.string().max(200).optional(),
  PLATFORM_IDENTITY_ISSUER: z.string().max(200).optional(),
  OPEN_GIT_FAKE_URL: z.string().max(200).optional(),
  PLATFORM_SSO_DNS_RESOLVER: z.enum(SSO_DNS_RESOLVERS, { message: `must be one of ${SSO_DNS_RESOLVERS.join(', ')}` }).default('system'),
  PLATFORM_SSO_DNS_SERVERS: z.string().max(4096).optional(),
  PLATFORM_ATTACK_TEST_DOMAINS: z.string().max(4096).optional(),
  STUDIO_GIVEN_CHECKERS: z.string().max(4096).optional(),
  PLATFORM_OPERATORS: z.string().max(4096).optional(),
  PLATFORM_SSO_ENFORCEMENT_OFF: z.enum(['0', '1'], { message: 'must be 0 or 1' }).default('0'),
  PLATFORM_SINGLE_ORG: z.enum(['0', '1'], { message: 'must be 0 or 1' }).default('0'),
  PLATFORM_OUTGOING_OFF: z.string().max(1000).optional(),
  PLATFORM_UPDATES_URL: z.string().max(2048).optional(),
  PLATFORM_INSTALLED_VERSION: z.string().max(40).optional(),
  PLATFORM_PROXY_RESOLVES: z.enum(['0', '1'], { message: 'must be 0 or 1' }).default('0'),
  OAUTH_ACCESS_TOKEN_TTL_SECONDS: int(60, 86_400).default(3600),
  OAUTH_REFRESH_IDLE_DAYS: int(1, 365).default(30),
  OAUTH_REFRESH_ABSOLUTE_DAYS: int(1, 365).default(90),
  OAUTH_EXTRA_REDIRECT_SCHEMES: z.string().max(1024).optional(),
  MCP_ALLOWED_ORIGINS: z.string().max(8192).optional(),
  MCP_CALLS_PER_HOUR_PER_GRANT: int(1, 1_000_000).default(600),
  MCP_WRITES_PER_HOUR_PER_GRANT: int(1, 1_000_000).default(60),
  MCP_CALLS_PER_HOUR_PER_USER: int(1, 1_000_000).default(1200),
  MCP_AGENT_CALLS_PER_HOUR_PER_USER: int(1, 1_000_000).default(12_000),
  MCP_CONCURRENT_REQUESTS_PER_GRANT: int(1, 100).default(4),
})

/** Every variable the configuration reads (OPS-13: the limits catalogue checks each limit-like one is listed). */
export const CONFIG_VARIABLES: readonly string[] = Object.keys(EnvSchema.shape)

const SECRETS: ReadonlySet<string> = new Set(SECRET_VARIABLES)
/** Not read here but by the telemetry, the error reports and Bun itself. Programs write those of the proxy in both ways. */
const READ_ELSEWHERE: readonly string[] = [
  ...TELEMETRY_VARIABLES, 'SENTRY_DSN', 'SENTRY_ENVIRONMENT', 'SENTRY_RELEASE', 'NODE_EXTRA_CA_CERTS', ...['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'].flatMap((name) => [name, name.toLowerCase()]),
]
/** Every setting that this service reads, each once: what somebody can have meant with a name that is none. */
export const KNOWN_VARIABLES: readonly string[] = [
  ...new Set([...CONFIG_VARIABLES, ...KNOWN_PLATFORM_VARIABLES, ...KNOWN_STORAGE_VARIABLES, ...SECRET_VARIABLES, ...SECRET_VARIABLES.map((name) => `${name}_FILE`), ...READ_ELSEWHERE]),
]

/**
 * A container image reference (`name[:tag][@sha256:<64 hex>]`, lower-case name parts). Pinned by digest outside
 * development and test (PLT-07 step 3), so every runner of one rollout runs the same bytes.
 */
export const RUNNER_IMAGE_REFERENCE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::\d{1,5})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9._-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/

/** A Docker network name, as `docker network create` accepts it. */
const DOCKER_NETWORK_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/
/** `host:port` (a DNS name or IPv4 address, port 1–65535). */
const HOST_PORT = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*:(\d{1,5})$/

/** PLATFORM_MAX_RUNNING_RUNNERS in development and test (OPS-13 step 3). */
export const DEV_MAX_RUNNING_RUNNERS = 10

/** The abuse detector's source (OPS-13 step 6): see `AbuseConfig.source`. */
function parseAbuse(e: z.infer<typeof EnvSchema>, strict: boolean, problems: string[], provider: RunnerProviderKind | null): AbuseConfig {
  if (e.PLATFORM_ABUSE_SOURCE === undefined) return { source: strict ? null : provider === 'docker' ? 'docker' : 'fake' }
  const name = e.PLATFORM_ABUSE_SOURCE.trim()
  if (name === 'none') return { source: null }
  if (!(ABUSE_SOURCES as readonly string[]).includes(name)) {
    problems.push(`PLATFORM_ABUSE_SOURCE: "${name.slice(0, 40)}" is not an abuse source (one of ${ABUSE_SOURCES.join(', ')} or none; the hosted source comes with OPS-11's adapter; see docs/runbooks/abuse.md)`)
    return { source: null }
  }
  if (strict) {
    problems.push(`PLATFORM_ABUSE_SOURCE: ${name} is for development and test only and is not allowed in ${e.NEXGILE_ENV}; OPS-11's hosted source runs staging and production`)
    return { source: null }
  }
  return { source: name as AbuseSourceKind }
}

/** RUNNER_HOUR_PRICES_USD: all sizes, so that no thread costs nothing only because its size was forgotten. */
function parseHourPrices(value: string | undefined, problems: string[]): RunnersConfig['hourPrices'] {
  if (!value?.trim()) return null
  const parts = value.split(',')
  const prices = new Map(parts.map((part) => part.split(':').map((text) => text.trim()) as [string, string | undefined]))
  const of = (name: PlainResourceClassName) => (/^\d{1,4}(\.\d{1,6})?$/.test(prices.get(name) ?? '') ? Number(prices.get(name)) : null)
  const [small, medium, large] = [of('small'), of('medium'), of('large')]
  if (small === null || medium === null || large === null || parts.length !== PLAIN_RESOURCE_CLASS_NAMES.length) {
    problems.push('RUNNER_HOUR_PRICES_USD must hold a price in US dollars for an hour of every size, such as small:0.02,medium:0.04,large:0.08')
    return null
  }
  return { small, medium, large }
}

/** The runner section (PLT-07 step 5); relative Docker paths resolve against `cwd`, the folder platform-api runs from. */
function parseRunners(e: z.infer<typeof EnvSchema>, strict: boolean, problems: string[], cwd: string, cloudDefaults: Pick<CloudDefaultsApplied, 'pendingRunnerProvider' | 'cloud'>): RunnersConfig {
  // a provider NEXGILE_CLOUD names that is not built yet leaves none, in every environment (never another one instead)
  let provider: RunnerProviderKind | null = strict || cloudDefaults.pendingRunnerProvider !== null ? null : e.NEXGILE_ENV === 'test' ? 'fake' : 'docker'
  let runtimeClass: string | null = null
  if (e.RUNNER_K8S_RUNTIME_CLASS !== undefined) {
    const name = e.RUNNER_K8S_RUNTIME_CLASS.trim()
    if (!K8S_NAME.test(name)) problems.push(`RUNNER_K8S_RUNTIME_CLASS: "${name.slice(0, 70)}" is not a Kubernetes runtime class name (lower-case letters, digits and -, at most 63)`)
    else runtimeClass = name
  }
  if (e.RUNNER_PROVIDER !== undefined) {
    const name = e.RUNNER_PROVIDER.trim()
    // `none`: this service runs no runner in any environment (`bun run local:dev`: a machine without Docker, or one
    // whose database is staging's, where staging's own service runs them)
    if (name === RUNNER_PROVIDER_NONE) provider = null
    else if (!(RUNNER_PROVIDERS as readonly string[]).includes(name)) {
      problems.push(`RUNNER_PROVIDER: "${name.slice(0, 40)}" is not a runner provider (one of ${RUNNER_PROVIDERS.join(', ')}, or ${RUNNER_PROVIDER_NONE} for none; see docs/cloud/workspaces-and-runners.md)`)
    } else if (strict && name === 'fake') {
      problems.push(`RUNNER_PROVIDER: fake runs no runner and is not allowed in ${e.NEXGILE_ENV}`)
    } else if (strict && name === 'docker') {
      problems.push(`RUNNER_PROVIDER: docker is for development and test only (no TLS to the runner, a bootstrap file on the host) and is not allowed in ${e.NEXGILE_ENV}; OPS-11's provider runs staging and production`)
    } else provider = name as RunnerProviderKind
  }
  // OPS-13: no default where real customers run; the value comes from OPS-08's measurements.
  if (strict && e.PLATFORM_MAX_RUNNING_RUNNERS === undefined) {
    problems.push(`PLATFORM_MAX_RUNNING_RUNNERS: must be set in ${e.NEXGILE_ENV} (the most runners the environment may run at once; docs/cloud/capacity-and-cost.md)`)
  }
  const maxRunningRunners = e.PLATFORM_MAX_RUNNING_RUNNERS ?? DEV_MAX_RUNNING_RUNNERS
  const image = e.RUNNER_IMAGE.trim()
  if (!RUNNER_IMAGE_REFERENCE.test(image)) problems.push('RUNNER_IMAGE: must be an image reference such as nexgile/cloud-runner:dev or registry.example.com/runner@sha256:<digest>')
  else if (strict && provider !== null && !image.includes('@sha256:')) problems.push(`RUNNER_IMAGE: must be pinned by digest (…@sha256:<64 hex>) in ${e.NEXGILE_ENV}`)
  else if (provider === 'fly-machines' && !image.includes('@sha256:')) problems.push('RUNNER_IMAGE: must be pinned by digest (…@sha256:<64 hex>) with RUNNER_PROVIDER=fly-machines, which runs images by digest only')
  else if (provider === 'kubernetes' && !image.includes('@sha256:')) problems.push('RUNNER_IMAGE: must be pinned by digest (…@sha256:<64 hex>) with RUNNER_PROVIDER=kubernetes, which runs images by digest only (on a local cluster, push it to the cluster\'s registry and use its digest)')

  let dialProxy: string | null = null
  if (e.RUNNER_DIAL_PROXY !== undefined && e.RUNNER_DIAL_PROXY.trim() !== '') {
    if (strict) problems.push(`RUNNER_DIAL_PROXY: not in ${e.NEXGILE_ENV} (for a developer's machine only)`)
    else {
      try {
        const url = new URL(e.RUNNER_DIAL_PROXY.trim())
        if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) problems.push('RUNNER_DIAL_PROXY: must be http://127.0.0.1:<port> (a proxy of this machine)')
        else dialProxy = url.origin
      } catch {
        problems.push('RUNNER_DIAL_PROXY: not a valid URL')
      }
    }
  }

  let tlsCaFile: string | null = null
  if (e.RUNNER_TLS_CA_FILE !== undefined) {
    const file = resolvePath(cwd, e.RUNNER_TLS_CA_FILE.trim())
    try {
      const pem = readFileSync(file, 'utf8')
      if (!pem.includes('-----BEGIN CERTIFICATE-----')) problems.push(`RUNNER_TLS_CA_FILE: ${file} holds no PEM certificate`)
      else tlsCaFile = file
    } catch {
      problems.push(`RUNNER_TLS_CA_FILE: cannot read ${file}`)
    }
  }
  let otlpEndpoint: string | null = null
  if (e.RUNNER_OTLP_ENDPOINT !== undefined) {
    try {
      const url = new URL(e.RUNNER_OTLP_ENDPOINT.trim())
      if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push('RUNNER_OTLP_ENDPOINT: must be an http or https URL')
      else if (url.username || url.password) problems.push('RUNNER_OTLP_ENDPOINT: must not contain a user name or password')
      else otlpEndpoint = url.href.replace(/\/+$/, '')
    } catch {
      problems.push('RUNNER_OTLP_ENDPOINT: not a valid URL')
    }
  }

  const placeOf = (key: 'RUNNER_LAYERS_URL' | 'RUNNER_EXTENSION_STORE_URL'): string | null => {
    const text = e[key]?.trim()
    if (!text) return null
    const url = URL.parse(text)
    if (!url || (url.protocol !== 'https:' && !(!strict && url.protocol === 'http:')) || url.search || url.hash) problems.push(`${key}: must be an https address without a query`)
    else if (url.username || url.password) problems.push(`${key}: must not contain a user name or password`)
    else return url.href.replace(/\/+$/, '')
    return null
  }
  const layersUrl = placeOf('RUNNER_LAYERS_URL')
  const extensionStoreUrl = placeOf('RUNNER_EXTENSION_STORE_URL')
  for (const key of ['RUNNER_PHONES_ON_TRIAL', 'RUNNER_ANTHROPIC_STANDIN'] as const) {
    if (e[key] && strict) problems.push(`${key}: refused when NEXGILE_ENV is ${e.NEXGILE_ENV}`)
  }

  const egressPrivateAllow = (e.RUNNER_EGRESS_PRIVATE_ALLOW ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.length > 0)
  if (egressPrivateAllow.length > 0 && e.NEXGILE_ENV === 'production') problems.push('RUNNER_EGRESS_PRIVATE_ALLOW: not allowed in production (it exempts private addresses from the egress check, RUN-09)')
  for (const entry of egressPrivateAllow) {
    const port = HOST_PORT.exec(entry)?.[1]
    if (!port || Number(port) < 1 || Number(port) > 65535) problems.push(`RUNNER_EGRESS_PRIVATE_ALLOW: "${entry.slice(0, 80)}" is not host:port`)
  }

  const network = e.RUNNER_DOCKER_NETWORK.trim()
  if (!DOCKER_NETWORK_NAME.test(network)) problems.push('RUNNER_DOCKER_NETWORK: must be a Docker network name (letters, digits, "_", "." and "-", starting with a letter or digit)')
  let platformUrl = `http://host.docker.internal:${e.PLATFORM_INTERNAL_PORT}`
  if (e.RUNNER_DOCKER_PLATFORM_URL !== undefined) {
    try {
      const url = new URL(e.RUNNER_DOCKER_PLATFORM_URL.trim())
      if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push('RUNNER_DOCKER_PLATFORM_URL: must be an http or https URL')
      else if (url.username || url.password || url.search || url.hash) problems.push('RUNNER_DOCKER_PLATFORM_URL: must not contain a user name, password, query or fragment')
      else platformUrl = url.href.replace(/\/+$/, '')
    } catch {
      problems.push('RUNNER_DOCKER_PLATFORM_URL: not a valid URL')
    }
  }

  const dockerPath = (name: 'RUNNER_DOCKER_BOOTSTRAP_DIR' | 'RUNNER_DOCKER_DEV_GH_CA_FILE' | 'RUNNER_DOCKER_DEV_GITLAB_CA_FILE'): string => {
    const value = resolvePath(cwd, e[name].trim())
    // `docker --mount` reads its value as comma-separated fields.
    if (value.includes(',')) problems.push(`${name}: must not contain a comma (Docker's --mount cannot take it)`)
    return value
  }
  const bootstrapDir = dockerPath('RUNNER_DOCKER_BOOTSTRAP_DIR')
  const devGhCaFile = dockerPath('RUNNER_DOCKER_DEV_GH_CA_FILE')
  const devGitLabCaFile = dockerPath('RUNNER_DOCKER_DEV_GITLAB_CA_FILE')
  // From this file, not the working folder: platform-api is not always started from apps/platform-api (tests, scripts).
  const securityDir = e.RUNNER_DOCKER_SECURITY_DIR?.trim() ? resolvePath(cwd, e.RUNNER_DOCKER_SECURITY_DIR.trim()) : DEFAULT_RUNNER_DOCKER_SECURITY_DIR
  if (provider === 'docker') {
    try {
      loadDockerRunnerSecurity(securityDir)
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err))
    }
  }
  const kubernetes = provider === 'kubernetes' ? parseKubernetesRunner(e, strict, problems, cwd, { cloud: cloudDefaults.cloud, image, tlsCaFile, runtimeClass, securityDir }) : null
  const fly = provider === 'fly-machines' ? parseFlyRunner(e, strict, problems, cwd, { image, tlsCaFile, securityDir }) : null

  return {
    provider,
    image,
    ...(e.NEXGILE_DEV_SHARED_FLY === '1' ? { sharedFly: true } : {}),
    startTimeoutSeconds: e.RUNNER_START_TIMEOUT_SECONDS,
    stopGraceSeconds: e.RUNNER_STOP_GRACE_SECONDS,
    reconcileIntervalSeconds: e.RUNNER_RECONCILE_INTERVAL_SECONDS,
    maxRestarts: e.RUNNER_MAX_RESTARTS,
    orphanGraceSeconds: e.RUNNER_ORPHAN_GRACE_SECONDS,
    maxWorkspaces: e.PLATFORM_DEFAULT_MAX_WORKSPACES,
    maxRunning: e.PLATFORM_DEFAULT_MAX_RUNNING,
    maxRunningRunners,
    maxTurnMinutes: e.RUNNER_MAX_TURN_MINUTES,
    volumeRetentionDays: e.WORKSPACE_VOLUME_RETENTION_DAYS,
    hourPrices: parseHourPrices(e.RUNNER_HOUR_PRICES_USD, problems),
    otlpEndpoint,
    layersUrl,
    phonesOnTrial: e.RUNNER_PHONES_ON_TRIAL || null,
    anthropicStandIn: e.RUNNER_ANTHROPIC_STANDIN || null,
    extensionStoreUrl,
    tlsCaFile,
    dialProxy,
    runtimeClass,
    pendingProvider: cloudDefaults.pendingRunnerProvider,
    kubernetes,
    fly,
    egressPrivateAllow,
    docker: {
      network,
      platformUrl,
      bootstrapDir,
      devGhCaFile,
      devGitLabCaFile,
      securityDir,
      passesKvm: e.RUNNER_DOCKER_KVM,
    },
  }
}

/** A file setting: resolved against `cwd`, readable; `check` may refuse its content. */
function readableFile(name: string, value: string, cwd: string, problems: string[], check?: (text: string) => string | null): string | null {
  const file = resolvePath(cwd, value.trim())
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    problems.push(`${name}: cannot read ${file}`)
    return null
  }
  const problem = check?.(text) ?? null
  if (problem) {
    problems.push(`${name}: ${file} ${problem}`)
    return null
  }
  return file
}

/** The repository of an image reference (no tag, no digest). */
function repositoryOf(image: string): string {
  const noDigest = image.split('@')[0] as string
  const slash = noDigest.lastIndexOf('/')
  const colon = noDigest.lastIndexOf(':')
  return colon > slash ? noDigest.slice(0, colon) : noDigest
}

const K8S_SUBDOMAIN = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/
const K8S_LABEL_PAIR = /^((?:[a-z0-9]([-a-z0-9]*[a-z0-9])?(?:\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*\/)?[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?)=([A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?)$/
const IMAGE_REPOSITORY = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(\/[a-z0-9]+([._-][a-z0-9]+)*)+$/

const FLY_APP = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/
const FLY_REGION = /^[a-z]{3}$/
const FLY_SCOPE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/

/**
 * The `fly-machines` provider's settings (ADR 0015; docs/cloud/fly.md "Runners" and platform-api.md). As with
 * `kubernetes`, everything the binding needs is checked here, so a mistake stops the start with its setting's name.
 */
function parseFlyRunner(e: z.infer<typeof EnvSchema>, strict: boolean, problems: string[], cwd: string, o: { image: string; tlsCaFile: string | null; securityDir: string }): FlyRunnerConfig | null {
  const before = problems.length
  const env = e.NEXGILE_ENV

  let apiUrl = 'https://api.machines.dev'
  if (e.RUNNER_FLY_API_URL !== undefined) {
    try {
      const url = new URL(e.RUNNER_FLY_API_URL.trim())
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !strict)) problems.push(`RUNNER_FLY_API_URL: must be an https URL${strict ? '' : ' (http in development and test)'}`)
      else if (url.username || url.password || url.search || url.hash) problems.push('RUNNER_FLY_API_URL: must not contain a user name, password, query or fragment')
      else apiUrl = url.href.replace(/\/+$/, '')
    } catch {
      problems.push('RUNNER_FLY_API_URL: not a valid URL')
    }
  }

  const tokenCheck = (text: string): string | null => (text.trim() === '' || /[\r\n]/.test(text.trim()) ? 'holds no token (one line)' : null)
  let tokenFile: string | null = null
  if (!e.RUNNER_FLY_API_TOKEN_FILE) problems.push("RUNNER_FLY_API_TOKEN_FILE: required with RUNNER_PROVIDER=fly-machines (the file of the API token of the runners' app)")
  else tokenFile = readableFile('RUNNER_FLY_API_TOKEN_FILE', e.RUNNER_FLY_API_TOKEN_FILE, cwd, problems, tokenCheck)
  let egressTokenFile = tokenFile
  if (e.RUNNER_FLY_EGRESS_API_TOKEN_FILE !== undefined) egressTokenFile = readableFile('RUNNER_FLY_EGRESS_API_TOKEN_FILE', e.RUNNER_FLY_EGRESS_API_TOKEN_FILE, cwd, problems, tokenCheck)

  const app = (name: 'RUNNER_FLY_APP' | 'RUNNER_FLY_EGRESS_APP', what: string): string => {
    const value = e[name]?.trim() ?? ''
    if (!value) problems.push(`${name}: required with RUNNER_PROVIDER=fly-machines (${what})`)
    else if (!FLY_APP.test(value)) problems.push(`${name}: "${value.slice(0, 70)}" is not a Fly.io app name (lower-case letters, digits and -)`)
    return value
  }
  const runnersApp = app('RUNNER_FLY_APP', "the app of the runners' Machines and the workspaces' volumes")
  const egressApp = app('RUNNER_FLY_EGRESS_APP', "the app of the egress gateways' Machines")
  if (runnersApp && runnersApp === egressApp) problems.push("RUNNER_FLY_EGRESS_APP: must not be RUNNER_FLY_APP (the runners app's network policy lets nothing out but the gateway's port; a gateway in it would reach nothing)")

  const region = e.RUNNER_FLY_REGION?.trim() ?? ''
  if (!region) problems.push('RUNNER_FLY_REGION: required with RUNNER_PROVIDER=fly-machines (the region of the Machines and volumes, such as iad)')
  else if (!FLY_REGION.test(region)) problems.push(`RUNNER_FLY_REGION: "${region.slice(0, 16)}" is not a Fly.io region code (three letters, such as iad)`)

  let platformUrl = ''
  const rawPlatform = e.RUNNER_FLY_PLATFORM_URL?.trim()
  if (!rawPlatform) problems.push("RUNNER_FLY_PLATFORM_URL: required with RUNNER_PROVIDER=fly-machines (platform-api's internal listener as a runner's Machine reaches it, such as https://<app>.internal:8081)")
  else {
    try {
      const url = new URL(rawPlatform)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') problems.push('RUNNER_FLY_PLATFORM_URL: must be an http or https URL')
      else if (strict && url.protocol !== 'https:') problems.push(`RUNNER_FLY_PLATFORM_URL: must be https in ${env} (the internal listener's TLS, D2)`)
      else if (url.username || url.password || url.search || url.hash) problems.push('RUNNER_FLY_PLATFORM_URL: must not contain a user name, password, query or fragment')
      else platformUrl = url.href.replace(/\/+$/, '')
    } catch {
      problems.push('RUNNER_FLY_PLATFORM_URL: not a valid URL')
    }
  }

  let platformAddresses: string[] | null = null
  if (e.RUNNER_FLY_PLATFORM_ADDRESSES !== undefined && e.RUNNER_FLY_PLATFORM_ADDRESSES.trim() !== '') {
    const list = e.RUNNER_FLY_PLATFORM_ADDRESSES.split(',').map((a) => a.trim()).filter((a) => a !== '')
    if (strict) problems.push(`RUNNER_FLY_PLATFORM_ADDRESSES: not in ${env} (there the provider looks RUNNER_FLY_PLATFORM_URL's host up, which is how it notices that platform-api moved)`)
    else if (list.length === 0 || list.length > 8 || !list.every((a) => isIP(a) !== 0)) problems.push('RUNNER_FLY_PLATFORM_ADDRESSES: one to eight IP addresses, separated by commas')
    else platformAddresses = list
  }
  let scope: string | null = null
  if (e.RUNNER_FLY_SCOPE !== undefined && e.RUNNER_FLY_SCOPE.trim() !== '') {
    if (!FLY_SCOPE.test(e.RUNNER_FLY_SCOPE.trim())) problems.push('RUNNER_FLY_SCOPE: 2 to 40 lower-case letters, digits and -')
    else scope = e.RUNNER_FLY_SCOPE.trim()
  }

  const imageRepository = e.RUNNER_FLY_IMAGE_REPOSITORY?.trim() || repositoryOf(o.image)
  if (!IMAGE_REPOSITORY.test(imageRepository)) problems.push(`RUNNER_FLY_IMAGE_REPOSITORY: "${imageRepository.slice(0, 80)}" is not a repository without a tag or digest (registry/path)`)
  else if (repositoryOf(o.image) !== imageRepository) problems.push('RUNNER_IMAGE: must be an image of RUNNER_FLY_IMAGE_REPOSITORY (the provider runs images of that repository only)')
  const egressImageRepository = e.RUNNER_FLY_EGRESS_IMAGE_REPOSITORY?.trim() || null
  if (egressImageRepository !== null && !IMAGE_REPOSITORY.test(egressImageRepository)) problems.push(`RUNNER_FLY_EGRESS_IMAGE_REPOSITORY: "${egressImageRepository.slice(0, 80)}" is not a repository without a tag or digest (registry/path)`)

  let caKeyFile: string | null = null
  if (o.tlsCaFile === null && e.RUNNER_TLS_CA_FILE === undefined) problems.push("RUNNER_TLS_CA_FILE: required with RUNNER_PROVIDER=fly-machines (the runner CA's certificate, PEM)")
  if (!e.RUNNER_TLS_CA_KEY_FILE) problems.push("RUNNER_TLS_CA_KEY_FILE: required with RUNNER_PROVIDER=fly-machines (the runner CA's private key, PEM, which issues each runner's RPC certificate)")
  else caKeyFile = readableFile('RUNNER_TLS_CA_KEY_FILE', e.RUNNER_TLS_CA_KEY_FILE, cwd, problems)
  if (o.tlsCaFile !== null && caKeyFile !== null) {
    try {
      loadRunnerCa(readFileSync(o.tlsCaFile, 'utf8'), readFileSync(caKeyFile, 'utf8'))
    } catch (err) {
      problems.push(`RUNNER_TLS_CA_FILE and RUNNER_TLS_CA_KEY_FILE: ${err instanceof Error ? err.message : 'not a usable CA'}`)
    }
  }
  try {
    loadRunnerPodSecurity(o.securityDir)
  } catch (err) {
    problems.push(err instanceof Error ? err.message : String(err))
  }

  if (problems.length > before || o.tlsCaFile === null || caKeyFile === null || tokenFile === null || egressTokenFile === null) return null
  return { apiUrl, tokenFile, egressTokenFile, runnersApp, egressApp, region, platformUrl, platformAddresses, scope, imageRepository, egressImageRepository, caCertFile: o.tlsCaFile, caKeyFile }
}

/**
 * The `kubernetes` provider's settings (OPS-11 M2; docs/cloud/runner-hosting.md and platform-api.md). Everything the
 * binding and `HostedRunnerProvider` would refuse at startup is refused here, with the variable's name.
 */
function parseKubernetesRunner(
  e: z.infer<typeof EnvSchema>,
  strict: boolean,
  problems: string[],
  cwd: string,
  o: { cloud: NexgileCloud | null; image: string; tlsCaFile: string | null; runtimeClass: string | null; securityDir: string },
): KubernetesRunnerConfig | null {
  const before = problems.length
  const env = e.NEXGILE_ENV
  const onCloud = o.cloud !== null && o.cloud !== 'local'
  const name = (setting: string, value: string | undefined, fallback: string, pattern: RegExp, what: string): string => {
    const v = value?.trim() ?? fallback
    if (!pattern.test(v)) problems.push(`${setting}: "${v.slice(0, 80)}" is not ${what}`)
    return v
  }
  const required = (setting: string, value: string | undefined, devDefault: string, why: string): string => {
    const v = value?.trim()
    if (v) return v
    if (strict) problems.push(`${setting}: required with RUNNER_PROVIDER=kubernetes in ${env} (${why})`)
    return devDefault
  }

  if (o.runtimeClass === null) problems.push('RUNNER_K8S_RUNTIME_CLASS: required with RUNNER_PROVIDER=kubernetes (the sandboxed runtime class of runner pods; NEXGILE_CLOUD fills it on the four clouds)')
  else if (strict && UNSANDBOXED_RUNTIME_CLASSES.includes(o.runtimeClass)) problems.push(`RUNNER_K8S_RUNTIME_CLASS: ${o.runtimeClass} runs a runner on the node's own kernel and is for a local cluster only, not ${env}; use the cloud's sandboxed class (runner-hosts' runtime_class_name)`)

  let apiUrl: string | null = null
  let apiTokenFile: string | null = null
  let apiCaFile: string | null = null
  const api = e.RUNNER_K8S_API?.trim() ?? 'in-cluster'
  if (api === 'in-cluster') {
    if (!e.KUBERNETES_SERVICE_HOST || !e.KUBERNETES_SERVICE_PORT) problems.push("RUNNER_K8S_API: in-cluster needs KUBERNETES_SERVICE_HOST and KUBERNETES_SERVICE_PORT, which Kubernetes sets in every pod; outside a cluster set RUNNER_K8S_API to the API server's https URL")
    if (e.RUNNER_K8S_API_TOKEN_FILE || e.RUNNER_K8S_API_CA_FILE) problems.push("RUNNER_K8S_API_TOKEN_FILE and RUNNER_K8S_API_CA_FILE: only with RUNNER_K8S_API set to a URL (in-cluster reads the service account's files)")
  } else {
    try {
      const url = new URL(api)
      if (url.protocol !== 'https:') problems.push('RUNNER_K8S_API: must be in-cluster or an https URL (TLS to the API server is always verified)')
      else if (url.username || url.password || url.search || url.hash) problems.push('RUNNER_K8S_API: must not contain a user name, password, query or fragment')
      else apiUrl = url.href.replace(/\/+$/, '')
    } catch {
      problems.push('RUNNER_K8S_API: must be in-cluster or an https URL')
    }
    if (!e.RUNNER_K8S_API_TOKEN_FILE) problems.push('RUNNER_K8S_API_TOKEN_FILE: required with RUNNER_K8S_API set to a URL (a file holding the bearer token)')
    else apiTokenFile = readableFile('RUNNER_K8S_API_TOKEN_FILE', e.RUNNER_K8S_API_TOKEN_FILE, cwd, problems, (t) => (t.trim() ? null : 'is empty'))
    if (!e.RUNNER_K8S_API_CA_FILE) problems.push("RUNNER_K8S_API_CA_FILE: required with RUNNER_K8S_API set to a URL (the API server's CA, PEM)")
    else apiCaFile = readableFile('RUNNER_K8S_API_CA_FILE', e.RUNNER_K8S_API_CA_FILE, cwd, problems, (t) => (t.includes('-----BEGIN CERTIFICATE-----') ? null : 'holds no PEM certificate'))
  }

  const namespace = name('RUNNER_K8S_NAMESPACE', e.RUNNER_K8S_NAMESPACE, 'nexgile-runners', K8S_NAME, 'a namespace name')
  const service = name('RUNNER_K8S_SERVICE', e.RUNNER_K8S_SERVICE, 'nexgile-runners', K8S_NAME, 'a Service name')
  const clusterDomain = name('RUNNER_K8S_CLUSTER_DOMAIN', e.RUNNER_K8S_CLUSTER_DOMAIN, 'cluster.local', K8S_SUBDOMAIN, 'a DNS domain')
  const storageClass = name('RUNNER_K8S_STORAGE_CLASS', e.RUNNER_K8S_STORAGE_CLASS, 'nexgile-runner-volumes', K8S_SUBDOMAIN, 'a StorageClass name')
  const snapshotClass = name('RUNNER_K8S_SNAPSHOT_CLASS', e.RUNNER_K8S_SNAPSHOT_CLASS, 'nexgile-runner-volumes', K8S_SUBDOMAIN, 'a VolumeSnapshotClass name')
  const volumeAccessMode = name('RUNNER_K8S_VOLUME_ACCESS_MODE', e.RUNNER_K8S_VOLUME_ACCESS_MODE, 'ReadWriteOncePod', /^(ReadWriteOncePod|ReadWriteOnce)$/, 'ReadWriteOncePod or ReadWriteOnce') as KubernetesRunnerConfig['volumeAccessMode']
  const reclaim = name('RUNNER_K8S_RECLAIM', e.RUNNER_K8S_RECLAIM, 'retain', /^(retain|delete)$/, 'retain or delete') as KubernetesRunnerConfig['reclaim']
  const nodeProfiles = name('RUNNER_K8S_NODE_PROFILES', e.RUNNER_K8S_NODE_PROFILES, 'runtime-default', /^(runtime-default|localhost)$/, 'runtime-default or localhost') as KubernetesRunnerConfig['nodeProfiles']
  const region = required('RUNNER_K8S_REGION', e.RUNNER_K8S_REGION, 'local', "the cluster's region, which snapshots are labelled with")
  if (!/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(region)) problems.push('RUNNER_K8S_REGION: must be a region name: 3 to 32 lower-case letters, digits or hyphens')
  const volumeKeyId = required('RUNNER_K8S_VOLUME_KEY_ID', e.RUNNER_K8S_VOLUME_KEY_ID, 'local-unencrypted', "the key runner-hosts' storage class encrypts workspace volumes with, its kms_key_id")
  if (!/^[\x21-\x7e]{1,2048}$/.test(volumeKeyId)) problems.push('RUNNER_K8S_VOLUME_KEY_ID: must be printable ASCII without spaces')
  else if (strict && onCloud && o.cloud !== null && !isKmsKeyId(CLOUD_DEFAULTS[o.cloud].keyProvider, volumeKeyId)) {
    const provider = CLOUD_DEFAULTS[o.cloud].keyProvider
    problems.push(`RUNNER_K8S_VOLUME_KEY_ID: not a ${provider} key id; it must be ${KMS_KEY_ID_FORMS[provider] ?? "the key service's key id"}`)
  }

  let userNamespaces = !onCloud
  if (e.RUNNER_K8S_USER_NAMESPACES !== undefined) {
    const parsed = bool.safeParse(e.RUNNER_K8S_USER_NAMESPACES.trim())
    if (parsed.success) userNamespaces = parsed.data
    else problems.push('RUNNER_K8S_USER_NAMESPACES: must be on or off')
  }
  let guestUserNamespaces = false
  if (e.RUNNER_K8S_GUEST_USER_NAMESPACES !== undefined) {
    const parsed = bool.safeParse(e.RUNNER_K8S_GUEST_USER_NAMESPACES.trim())
    if (parsed.success) guestUserNamespaces = parsed.data
    else problems.push('RUNNER_K8S_GUEST_USER_NAMESPACES: must be on or off')
  }
  if (guestUserNamespaces && nodeProfiles === 'localhost') problems.push("RUNNER_K8S_GUEST_USER_NAMESPACES: not with RUNNER_K8S_NODE_PROFILES=localhost; the runner's container runs without a seccomp profile in its guest kernel")
  if (guestUserNamespaces && userNamespaces) problems.push('RUNNER_K8S_GUEST_USER_NAMESPACES: not with RUNNER_K8S_USER_NAMESPACES=on; it is for a runtime that refuses pod user namespaces and gives each pod a guest kernel instead')
  if (guestUserNamespaces && (o.runtimeClass === null || !GUEST_KERNEL_RUNTIME_CLASSES.includes(o.runtimeClass))) {
    problems.push(`RUNNER_K8S_GUEST_USER_NAMESPACES: only with RUNNER_K8S_RUNTIME_CLASS=${GUEST_KERNEL_RUNTIME_CLASSES.join(' or ')}: its init container is privileged, which stays inside the pod only where each pod has a guest kernel of its own`)
  }

  let hostPool: KubernetesRunnerConfig['hostPool'] = { key: 'nexgile.com/host-pool', value: 'runners' }
  if (e.RUNNER_K8S_HOST_POOL !== undefined) {
    const v = e.RUNNER_K8S_HOST_POOL.trim()
    const m = K8S_LABEL_PAIR.exec(v)
    if (v === 'none') {
      if (strict) problems.push(`RUNNER_K8S_HOST_POOL: none is for development and test only; in ${env} runners run on their own node pool (runner-hosts' host_pool_label)`)
      hostPool = null
    } else if (!m) problems.push('RUNNER_K8S_HOST_POOL: must be key=value (a node label and its NoSchedule taint, such as nexgile.com/host-pool=runners) or none')
    else hostPool = { key: m[1] as string, value: m[5] as string }
  }

  let graphics: KubernetesRunnerConfig['graphics'] = null
  if (e.RUNNER_K8S_GPU_CARD === undefined) {
    const others = KUBERNETES_RUNNER_SETTINGS.filter((s) => s.startsWith('RUNNER_K8S_GPU_') && e[s] !== undefined)
    if (others.length > 0) problems.push(`${others.join(', ')}: only with RUNNER_K8S_GPU_CARD (which graphics card the nodes have, such as "NVIDIA L4, 24")`)
  } else {
    const card = /^([^\p{Cc}]{1,100}?)\s*,\s*([1-9]\d{0,4})$/u.exec(e.RUNNER_K8S_GPU_CARD.trim())
    if (!card) problems.push('RUNNER_K8S_GPU_CARD: must be the name of the card and its memory in GiB, such as "NVIDIA L4, 24"')
    const resource = e.RUNNER_K8S_GPU_RESOURCE?.trim() ?? 'nvidia.com/gpu'
    if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?\/[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?$/.test(resource)) problems.push('RUNNER_K8S_GPU_RESOURCE: must be the name of a resource, such as nvidia.com/gpu')
    const pair = K8S_LABEL_PAIR.exec(e.RUNNER_K8S_GPU_POOL?.trim() ?? 'nexgile.com/host-pool=runners-gpu')
    const isAnyNode = e.RUNNER_K8S_GPU_POOL?.trim() === 'none'
    if (isAnyNode && strict) problems.push(`RUNNER_K8S_GPU_POOL: none is for development and test only; in ${env} the nodes with graphics cards are a pool of their own`)
    if (!isAnyNode && !pair) problems.push('RUNNER_K8S_GPU_POOL: must be key=value (a node label and its NoSchedule taint, such as nexgile.com/host-pool=runners-gpu) or none')
    const runtime = e.RUNNER_K8S_GPU_RUNTIME_CLASS?.trim() ?? null
    if (runtime !== null && !K8S_NAME.test(runtime)) problems.push('RUNNER_K8S_GPU_RUNTIME_CLASS: is not a Kubernetes runtime class name (lower-case letters, digits and -, at most 63)')
    else if (strict && runtime !== null && UNSANDBOXED_RUNTIME_CLASSES.includes(runtime)) problems.push(`RUNNER_K8S_GPU_RUNTIME_CLASS: ${runtime} runs a runner on the node's own kernel and is for a local cluster only, not ${env}`)
    const image = e.RUNNER_K8S_GPU_LIBRARIES_IMAGE?.trim() ?? null
    if (image !== null && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(\/[a-z0-9]+([._-]+[a-z0-9]+)*)+@sha256:[0-9a-f]{64}$/.test(image)) problems.push('RUNNER_K8S_GPU_LIBRARIES_IMAGE: must be an image by its digest (registry/path@sha256:<64 hex>)')
    const folder = e.RUNNER_K8S_GPU_LIBRARIES_FOLDER?.trim().replace(/^\/+|\/+$/g, '') || null
    if (folder !== null && (image === null || !/^[\w.+-]+(\/[\w.+-]+)*$/.test(folder) || folder.split('/').includes('..'))) problems.push('RUNNER_K8S_GPU_LIBRARIES_FOLDER: must be a folder of RUNNER_K8S_GPU_LIBRARIES_IMAGE')
    graphics = {
      card: { name: card?.[1] ?? '', memoryMiB: Number(card?.[2]) * 1_024 },
      resource,
      pool: pair && { key: pair[1] as string, value: pair[5] as string },
      runtimeClass: runtime === o.runtimeClass ? null : runtime,
      libraries: image === null ? null : { image, folder },
    }
  }

  let platformUrl = ''
  const rawPlatform = e.RUNNER_K8S_PLATFORM_URL?.trim()
  if (!rawPlatform) problems.push("RUNNER_K8S_PLATFORM_URL: required with RUNNER_PROVIDER=kubernetes (platform-api's internal listener as a runner pod reaches it, such as https://platform-api.nexgile-platform-api.svc.cluster.local:8081)")
  else {
    try {
      const url = new URL(rawPlatform)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') problems.push('RUNNER_K8S_PLATFORM_URL: must be an http or https URL')
      else if (strict && url.protocol !== 'https:') problems.push(`RUNNER_K8S_PLATFORM_URL: must be https in ${env} (the internal listener's TLS, D2)`)
      else if (url.username || url.password || url.search || url.hash) problems.push('RUNNER_K8S_PLATFORM_URL: must not contain a user name, password, query or fragment')
      else platformUrl = url.href.replace(/\/+$/, '')
    } catch {
      problems.push('RUNNER_K8S_PLATFORM_URL: not a valid URL')
    }
  }

  const imageRepository = e.RUNNER_K8S_IMAGE_REPOSITORY?.trim() || repositoryOf(o.image)
  if (!IMAGE_REPOSITORY.test(imageRepository)) problems.push(`RUNNER_K8S_IMAGE_REPOSITORY: "${imageRepository.slice(0, 80)}" is not a repository without a tag or digest (registry/path)`)
  else if (repositoryOf(o.image) !== imageRepository) problems.push('RUNNER_IMAGE: must be an image of RUNNER_K8S_IMAGE_REPOSITORY (the provider runs images of that repository only)')

  let caKeyFile: string | null = null
  if (o.tlsCaFile === null && e.RUNNER_TLS_CA_FILE === undefined) problems.push("RUNNER_TLS_CA_FILE: required with RUNNER_PROVIDER=kubernetes (the runner CA's certificate, PEM)")
  if (!e.RUNNER_TLS_CA_KEY_FILE) problems.push("RUNNER_TLS_CA_KEY_FILE: required with RUNNER_PROVIDER=kubernetes (the runner CA's private key, PEM, which issues each runner's RPC certificate)")
  else caKeyFile = readableFile('RUNNER_TLS_CA_KEY_FILE', e.RUNNER_TLS_CA_KEY_FILE, cwd, problems)
  if (o.tlsCaFile !== null && caKeyFile !== null) {
    try {
      loadRunnerCa(readFileSync(o.tlsCaFile, 'utf8'), readFileSync(caKeyFile, 'utf8'))
    } catch (err) {
      problems.push(`RUNNER_TLS_CA_FILE and RUNNER_TLS_CA_KEY_FILE: ${err instanceof Error ? err.message : 'not a usable CA'}`)
    }
  }
  try {
    loadRunnerPodSecurity(o.securityDir)
  } catch (err) {
    problems.push(err instanceof Error ? err.message : String(err))
  }

  if (problems.length > before || o.tlsCaFile === null || caKeyFile === null) return null
  return {
    apiUrl,
    apiTokenFile,
    apiCaFile,
    namespace,
    service,
    clusterDomain,
    storageClass,
    snapshotClass,
    volumeAccessMode,
    reclaim,
    region,
    volumeKeyId,
    platformUrl,
    imageRepository,
    userNamespaces,
    nodeProfiles,
    guestUserNamespaces,
    hostPool,
    graphics,
    caCertFile: o.tlsCaFile,
    caKeyFile,
    runnerDomain: `${service}.${namespace}.svc.${clusterDomain}`,
  }
}

/** A GitHub base URL without its trailing slash, or a problem. https only in staging and production. */
function githubUrl(name: string, value: string, strict: boolean, problems: string[]): string {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') problems.push(`${name}: must be an http or https URL`)
    else if (strict && url.protocol !== 'https:') problems.push(`${name}: must be https in staging and production`)
    if (url.username || url.password || url.search || url.hash) problems.push(`${name}: must not contain a user name, password, query or fragment`)
    return url.href.replace(/\/+$/, '')
  } catch {
    problems.push(`${name}: not a valid URL`)
    return value
  }
}

/** The GitHub section (PLT-05 step 2): all App settings or none; the private key must be a PEM private key. */
function parseGitHub(e: z.infer<typeof EnvSchema>, strict: boolean, problems: string[]): GitHubConfig {
  const apiUrl = githubUrl('GITHUB_API_URL', e.GITHUB_API_URL, strict, problems)
  const webUrl = githubUrl('GITHUB_WEB_URL', e.GITHUB_WEB_URL, strict, problems)
  const set = GITHUB_APP_VARIABLES.filter((name) => e[name] !== undefined)
  if (set.length === 0) {
    if (e.GITHUB_APP_WEBHOOK_SECRET_PREVIOUS !== undefined) problems.push('GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: set only with the other GITHUB_APP_* settings')
    return { apiUrl, webUrl, app: null }
  }
  const missing = GITHUB_APP_VARIABLES.filter((name) => e[name] === undefined)
  if (missing.length > 0) {
    problems.push(`GitHub App: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing (set every GITHUB_APP_* setting, or none to run without GitHub; see docs/cloud/github-app.md)`)
    return { apiUrl, webUrl, app: null }
  }
  // A key pasted into one line keeps its line breaks as \n.
  const privateKeyPem = e.GITHUB_APP_PRIVATE_KEY!.includes('\\n') && !e.GITHUB_APP_PRIVATE_KEY!.includes('\n') ? e.GITHUB_APP_PRIVATE_KEY!.replace(/\\n/g, '\n') : e.GITHUB_APP_PRIVATE_KEY!
  try {
    const key = createPrivateKey(privateKeyPem)
    if (key.asymmetricKeyType !== 'rsa') problems.push('GITHUB_APP_PRIVATE_KEY: must be the App\'s RSA private key (GitHub hands out RSA keys)')
  } catch {
    problems.push('GITHUB_APP_PRIVATE_KEY: is not a PEM private key')
  }
  const webhookSecret = e.GITHUB_APP_WEBHOOK_SECRET!
  const previous = e.GITHUB_APP_WEBHOOK_SECRET_PREVIOUS ?? null
  if (strict) {
    if (webhookSecret.length < MIN_WEBHOOK_SECRET_LENGTH) problems.push(`GITHUB_APP_WEBHOOK_SECRET: must be at least ${MIN_WEBHOOK_SECRET_LENGTH} characters in staging and production`)
    if (previous !== null && previous.length < MIN_WEBHOOK_SECRET_LENGTH) problems.push(`GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: must be at least ${MIN_WEBHOOK_SECRET_LENGTH} characters in staging and production`)
  }
  if (previous !== null && previous === webhookSecret) problems.push('GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: is the same as GITHUB_APP_WEBHOOK_SECRET')
  return {
    apiUrl,
    webUrl,
    app: {
      id: e.GITHUB_APP_ID!,
      slug: e.GITHUB_APP_SLUG!,
      clientId: e.GITHUB_APP_CLIENT_ID!,
      clientSecret: e.GITHUB_APP_CLIENT_SECRET!,
      privateKeyPem,
      webhookSecret,
      webhookSecretPrevious: previous,
    },
  }
}

/** Bytes of a master key. */
export const MASTER_KEY_BYTES = 32

/**
 * A master key from its base64 text (standard or URL-safe alphabet, padding optional): the bytes, or a problem that
 * never repeats the value.
 */
export function parseMasterKey(text: string): { key: Uint8Array } | { problem: string } {
  const value = text.trim()
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return { problem: 'must be base64 of 32 bytes (it is not base64)' }
  const bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  if (bytes.length !== MASTER_KEY_BYTES) return { problem: `must be base64 of 32 bytes (it decodes to ${bytes.length} bytes)` }
  return { key: new Uint8Array(bytes) }
}

/** The default bucket names (OPS-01's local stack creates these), and those of `NEXGILE_ENV=test`. */
export const DEFAULT_BUCKETS = { objects: 'nexgile-dev-objects', exports: 'nexgile-dev-exports' } as const
export const TEST_BUCKETS = { objects: 'nexgile-test-objects', exports: 'nexgile-test-exports' } as const

/**
 * The object storage section (PLT-17 step 2). Staging and production accept the `s3`, `gcs` and `azure-blob` drivers
 * and https endpoints only; the access key id and secret come together or not at all (the provider's default
 * credential chain). `gcs` and `azure-blob` (PLT-19) take no static key and no replica bucket.
 */
function parseStorage(e: z.infer<typeof EnvSchema>, problems: string[]): StorageConfig {
  const strict = e.NEXGILE_ENV === 'staging' || e.NEXGILE_ENV === 'production'
  const driver: StorageDriver = e.OBJECT_STORAGE_DRIVER ?? (e.NEXGILE_ENV === 'test' ? 'fs' : 's3')
  if (strict && driver !== 's3' && driver !== 'gcs' && driver !== 'azure-blob') problems.push(`OBJECT_STORAGE_DRIVER: must be s3, gcs or azure-blob in ${e.NEXGILE_ENV} (${driver} keeps objects on one machine)`)
  const endpointOf = (name: string, value: string | undefined): string | null => {
    if (value === undefined) return null
    let url: URL
    try {
      url = new URL(value)
    } catch {
      problems.push(`${name}: not a valid URL`)
      return null
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') problems.push(`${name}: must be an http(s) URL`)
    else if (url.username || url.password || url.search || url.hash) problems.push(`${name}: must not contain a user name, password, query or fragment`)
    else if (url.protocol !== 'https:' && e.NEXGILE_ENV !== 'development' && e.NEXGILE_ENV !== 'test') problems.push(`${name}: must be https in ${e.NEXGILE_ENV}`)
    return url.origin + url.pathname.replace(/\/+$/, '')
  }
  const endpoint = endpointOf('OBJECT_STORAGE_ENDPOINT', e.OBJECT_STORAGE_ENDPOINT)
  const publicEndpoint = endpointOf('OBJECT_STORAGE_PUBLIC_ENDPOINT', e.OBJECT_STORAGE_PUBLIC_ENDPOINT) ?? endpoint
  const accessKeyId = e.OBJECT_STORAGE_ACCESS_KEY_ID ?? null
  const secretAccessKey = e.OBJECT_STORAGE_SECRET_ACCESS_KEY ?? null
  if (driver === 'gcs') {
    if (accessKeyId !== null || secretAccessKey !== null) {
      problems.push("OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY: the gcs driver uses workload identity (the metadata server's token), never a static key; unset them")
    }
    if (e.OBJECT_STORAGE_REPLICA_BUCKET !== undefined) problems.push('OBJECT_STORAGE_REPLICA_BUCKET: the gcs driver has no replica bucket (a dual-region bucket keeps the second copy); unset it')
  } else if (driver === 'azure-blob') {
    if (accessKeyId !== null || secretAccessKey !== null) {
      problems.push('OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY: the azure-blob driver uses Entra Workload ID, never an account key; unset them')
    }
    if (e.OBJECT_STORAGE_REPLICA_BUCKET !== undefined) problems.push('OBJECT_STORAGE_REPLICA_BUCKET: the azure-blob driver has no replica bucket (geo-redundant storage keeps the second copy); unset it')
  } else if ((accessKeyId === null) !== (secretAccessKey === null)) {
    problems.push('OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY: set both or neither (neither uses the provider\'s default credentials)')
  }
  if (driver !== 'gcs') {
    for (const name of ['OBJECT_STORAGE_GCS_SERVICE_ACCOUNT', 'OBJECT_STORAGE_GCS_IAM_ENDPOINT'] as const) {
      if (e[name] !== undefined) problems.push(`${name}: only the gcs driver reads it (OBJECT_STORAGE_DRIVER is ${driver})`)
    }
  }
  if (driver !== 'azure-blob') {
    for (const name of ['OBJECT_STORAGE_AZURE_ACCOUNT', 'OBJECT_STORAGE_AZURE_RESOURCE_ID', 'OBJECT_STORAGE_AZURE_ARM_ENDPOINT'] as const) {
      if (e[name] !== undefined) problems.push(`${name}: only the azure-blob driver reads it (OBJECT_STORAGE_DRIVER is ${driver})`)
    }
  }
  const iamEndpoint = driver === 'gcs' ? endpointOf('OBJECT_STORAGE_GCS_IAM_ENDPOINT', e.OBJECT_STORAGE_GCS_IAM_ENDPOINT) : null
  let azure: StorageConfig['azure'] = null
  if (driver === 'azure-blob') {
    // AKS workload identity sets the AZURE_* variables in a pod labelled azure.workload.identity/use=true.
    const missing = (['OBJECT_STORAGE_AZURE_ACCOUNT', 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_FEDERATED_TOKEN_FILE'] as const).filter((name) => e[name] === undefined)
    if (missing.length > 0) {
      problems.push(`${missing.join(', ')}: required by the azure-blob driver (the storage account, and the workload identity AKS sets in a pod labelled azure.workload.identity/use=true)`)
    }
    const resourceId = e.OBJECT_STORAGE_AZURE_RESOURCE_ID ?? null
    if (resourceId !== null && e.OBJECT_STORAGE_AZURE_ACCOUNT !== undefined && !resourceId.endsWith(`/storageAccounts/${e.OBJECT_STORAGE_AZURE_ACCOUNT}`)) {
      problems.push(`OBJECT_STORAGE_AZURE_RESOURCE_ID: must name the storage account OBJECT_STORAGE_AZURE_ACCOUNT names (${e.OBJECT_STORAGE_AZURE_ACCOUNT})`)
    }
    azure = {
      account: e.OBJECT_STORAGE_AZURE_ACCOUNT ?? '',
      resourceId,
      armEndpoint: endpointOf('OBJECT_STORAGE_AZURE_ARM_ENDPOINT', e.OBJECT_STORAGE_AZURE_ARM_ENDPOINT),
      tenantId: e.AZURE_TENANT_ID ?? '',
      clientId: e.AZURE_CLIENT_ID ?? '',
      federatedTokenFile: e.AZURE_FEDERATED_TOKEN_FILE ?? '',
      authorityHost: endpointOf('AZURE_AUTHORITY_HOST', e.AZURE_AUTHORITY_HOST),
    }
  }
  // In test the defaults are other names: the local database password (`nexgile-dev`) must never show in test output.
  const defaults = e.NEXGILE_ENV === 'test' ? TEST_BUCKETS : DEFAULT_BUCKETS
  const buckets = { objects: e.OBJECT_STORAGE_BUCKET ?? defaults.objects, exports: e.OBJECT_STORAGE_EXPORTS_BUCKET ?? defaults.exports }
  if (buckets.objects === buckets.exports) problems.push('OBJECT_STORAGE_EXPORTS_BUCKET: must not be the same bucket as OBJECT_STORAGE_BUCKET')
  let replica: StorageConfig['replica'] = null
  if (e.OBJECT_STORAGE_REPLICA_BUCKET !== undefined) {
    replica = {
      bucket: e.OBJECT_STORAGE_REPLICA_BUCKET,
      endpoint: endpointOf('OBJECT_STORAGE_REPLICA_ENDPOINT', e.OBJECT_STORAGE_REPLICA_ENDPOINT),
      region: e.OBJECT_STORAGE_REPLICA_REGION ?? e.OBJECT_STORAGE_REGION,
    }
    if (replica.bucket === buckets.objects && replica.endpoint === endpoint) problems.push('OBJECT_STORAGE_REPLICA_BUCKET: must not be the objects bucket itself')
  } else if (e.OBJECT_STORAGE_REPLICA_ENDPOINT !== undefined || e.OBJECT_STORAGE_REPLICA_REGION !== undefined) {
    problems.push('OBJECT_STORAGE_REPLICA_BUCKET: required when OBJECT_STORAGE_REPLICA_ENDPOINT or OBJECT_STORAGE_REPLICA_REGION is set')
  }
  return {
    driver,
    endpoint,
    publicEndpoint,
    region: e.OBJECT_STORAGE_REGION,
    buckets,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: e.OBJECT_STORAGE_FORCE_PATH_STYLE ?? endpoint !== null,
    fsDir: e.OBJECT_STORAGE_FS_DIR,
    replica,
    gcs: { serviceAccount: e.OBJECT_STORAGE_GCS_SERVICE_ACCOUNT ?? null, iamEndpoint, metadataHost: e.GCE_METADATA_HOST ?? null },
    azure,
    defaultBytesMax: e.PLATFORM_DEFAULT_STORAGE_BYTES_MAX,
  }
}

/** `user@domain` or `Name <user@domain>`, one line. */
const MAILBOX = /^(?:[^\x00-\x1f\x7f<>]{0,200} <[^\s<>@]{1,64}@[A-Za-z0-9.-]{1,253}>|[^\s<>@]{1,64}@[A-Za-z0-9.-]{1,253})$/

/** The email section (PLT-12 step 6). */
function parseEmail(e: z.infer<typeof EnvSchema>, problems: string[], cwd: string): EmailConfig {
  const isNone = e.PLATFORM_EMAIL_PROVIDER === 'none'
  const strict = e.NEXGILE_ENV === 'staging' || e.NEXGILE_ENV === 'production'
  const provider: EmailProviderKind = e.PLATFORM_EMAIL_PROVIDER ?? (e.NEXGILE_ENV === 'test' ? 'memory' : e.NEXGILE_ENV === 'development' ? 'log' : 'smtp')
  if (isNone) {
    if (e.PLATFORM_SINGLE_ORG !== '1') problems.push('PLATFORM_EMAIL_PROVIDER: only an installation for one organisation can do without email (PLATFORM_SINGLE_ORG=1)')
    if (signsInWithCodes(e)) problems.push('PLATFORM_EMAIL_PROVIDER: with none nobody gets a code to sign in with: set PLATFORM_EMAIL_SIGNIN=0')
    if (e.PLATFORM_SMTP_URL !== undefined) problems.push('PLATFORM_SMTP_URL: names a mail server, and PLATFORM_EMAIL_PROVIDER says that there is none')
  } else if (e.NEXGILE_ENV === 'production' && provider !== 'smtp') problems.push(`PLATFORM_EMAIL_PROVIDER: must be smtp in production (${provider} sends nothing)`)
  let smtpUrl: string | null = null
  if (e.PLATFORM_SMTP_URL !== undefined) {
    let url: URL | null = null
    try {
      url = new URL(e.PLATFORM_SMTP_URL)
    } catch {
      problems.push('PLATFORM_SMTP_URL: not a valid URL (smtp://host:port or smtps://host:port)')
    }
    if (url) {
      if (url.protocol !== 'smtp:' && url.protocol !== 'smtps:') problems.push('PLATFORM_SMTP_URL: must start with smtp:// or smtps://')
      else if (strict && url.protocol === 'smtp:' && url.searchParams.get('requireTLS') !== 'true') {
        problems.push(`PLATFORM_SMTP_URL: TLS is required in ${e.NEXGILE_ENV}: use smtps://, or smtp:// with ?requireTLS=true (STARTTLS)`)
      } else smtpUrl = e.PLATFORM_SMTP_URL
    }
  }
  const microsoft = parseMicrosoftMail(e, smtpUrl, problems)
  if (provider === 'smtp' && e.PLATFORM_SMTP_URL === undefined) problems.push('PLATFORM_SMTP_URL: required with PLATFORM_EMAIL_PROVIDER=smtp')
  if (strict && !isNone && e.PLATFORM_EMAIL_FROM === undefined) problems.push(`PLATFORM_EMAIL_FROM: required in ${e.NEXGILE_ENV} (the sender, such as Nexgile <no-reply@example.com>)`)
  const from = e.PLATFORM_EMAIL_FROM ?? DEV_EMAIL_FROM
  if (!MAILBOX.test(from)) problems.push('PLATFORM_EMAIL_FROM: must be an address or Name <address> on one line')
  const replyTo = e.PLATFORM_EMAIL_REPLY_TO ?? null
  if (replyTo !== null && !MAILBOX.test(replyTo)) problems.push('PLATFORM_EMAIL_REPLY_TO: must be an address or Name <address> on one line')
  if (strict && e.PLATFORM_EMAIL_MAX_PER_PERSON_HOUR !== EMAILS_PER_PERSON_HOUR) problems.push(`PLATFORM_EMAIL_MAX_PER_PERSON_HOUR: must be ${EMAILS_PER_PERSON_HOUR} in ${e.NEXGILE_ENV} (another number is for a developer's stack)`)
  return { provider, smtpUrl, microsoft, requireTls: strict, from, replyTo, dir: resolvePath(cwd, e.PLATFORM_EMAIL_DIR), maxPerMinute: e.PLATFORM_EMAIL_MAX_PER_MINUTE, maxPerPersonHour: e.PLATFORM_EMAIL_MAX_PER_PERSON_HOUR }
}

/** PLATFORM_SMTP_MICROSOFT_*: all of it or nothing, and then no password beside it. */
function parseMicrosoftMail(e: z.infer<typeof EnvSchema>, smtpUrl: string | null, problems: string[]): MicrosoftMailSettings | null {
  const said = (name: 'TENANT' | 'CLIENT_ID' | 'CLIENT_SECRET' | 'CERTIFICATE' | 'TOKEN_FILE') => e[`PLATFORM_SMTP_MICROSOFT_${name}`]?.trim() || null
  const [tenant, clientId, secret, certificate, tokenFile] = [said('TENANT'), said('CLIENT_ID'), said('CLIENT_SECRET'), said('CERTIFICATE'), said('TOKEN_FILE')]
  const proofs = [secret && { secret }, certificate && { certificate }, tokenFile && { tokenFile }].filter((proof) => proof !== null && proof !== '')
  if (tenant === null && clientId === null && proofs.length === 0) return null
  if (tenant === null) problems.push('PLATFORM_SMTP_MICROSOFT_TENANT: required with the other settings that begin with PLATFORM_SMTP_MICROSOFT_')
  if (clientId === null) problems.push('PLATFORM_SMTP_MICROSOFT_CLIENT_ID: required with the other settings that begin with PLATFORM_SMTP_MICROSOFT_')
  if (proofs.length !== 1) problems.push('PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET: give this, PLATFORM_SMTP_MICROSOFT_CERTIFICATE or PLATFORM_SMTP_MICROSOFT_TOKEN_FILE, and only one of them')
  if (tokenFile !== null && !isAbsolute(tokenFile)) problems.push('PLATFORM_SMTP_MICROSOFT_TOKEN_FILE: must be an absolute path')
  const url = smtpUrl === null ? null : new URL(smtpUrl)
  if (url && (url.username === '' || url.password !== '')) problems.push('PLATFORM_SMTP_URL: with PLATFORM_SMTP_MICROSOFT_TENANT it names the mailbox and no password: smtp://agents%40example.com@smtp.office365.com:587?requireTLS=true')
  return tenant === null || clientId === null || proofs.length !== 1 ? null : { tenant, clientId, proof: proofs[0] as MicrosoftProof }
}

const MAIL_DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** PLATFORM_INBOUND_MAIL_* (SRC-13): the domain and the secret come together. */
function parseInboundMail(e: z.infer<typeof EnvSchema>, problems: string[]): InboundMailConfig | null {
  const domain = e.PLATFORM_INBOUND_MAIL_DOMAIN?.trim().toLowerCase() || null
  const secret = e.PLATFORM_INBOUND_MAIL_SECRET || null
  const previous = e.PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS || null
  if (domain === null && secret === null && previous === null) return null
  if (domain === null) problems.push('PLATFORM_INBOUND_MAIL_DOMAIN: required with PLATFORM_INBOUND_MAIL_SECRET (the host part of the projects\' addresses)')
  else if (!MAIL_DOMAIN.test(domain)) problems.push('PLATFORM_INBOUND_MAIL_DOMAIN: must be a host name such as in.example.com')
  if (secret === null) problems.push('PLATFORM_INBOUND_MAIL_SECRET: required with PLATFORM_INBOUND_MAIL_DOMAIN (without it anyone could hand in an email)')
  if (previous !== null && previous === secret) problems.push('PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS: is the same as PLATFORM_INBOUND_MAIL_SECRET')
  for (const [name, value] of [['PLATFORM_INBOUND_MAIL_SECRET', secret], ['PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS', previous]] as const) {
    if (value === null) continue
    if (!/^[\x21-\x7e]+$/.test(value)) problems.push(`${name}: must be visible ASCII characters without spaces (it is sent as a header value)`)
    else if (value.length < MIN_EDGE_SECRET_LENGTH) problems.push(`${name}: must be at least ${MIN_EDGE_SECRET_LENGTH} characters`)
  }
  return domain === null || secret === null ? null : { domain, secrets: Object.freeze([secret, ...(previous === null ? [] : [previous])]) }
}

/** An empty text switches it off, and so do tests that say nothing. Over plain http only on a developer's machine, and never with a key in it. */
function advisoriesUrlOf(said: string | undefined, env: string, problems: string[]): string | null {
  const text = (said ?? (env === 'test' ? '' : ADVISORIES_URL_DEFAULT)).trim()
  if (text === '') return null
  const url = URL.parse(text)
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && (env === 'development' || env === 'test'))) || url.search || url.hash) problems.push('ADVISORIES_URL: must be an https address without a query (http only in development and test), or empty')
  else if (url.username || url.password) problems.push('ADVISORIES_URL: must not contain a user name or password')
  else return url.href.replace(/\/+$/, '')
  return null
}

/** The address of a made-up service, for development and tests only; null: the real ones are called. */
function fakeUrlOf(e: z.infer<typeof EnvSchema>, name: 'AZURE_DEVOPS_FAKE_URL' | 'BITBUCKET_FAKE_URL' | 'OPEN_GIT_FAKE_URL' | 'SOURCES_FAKE_URL' | 'CHAT_PROGRAMS_FAKE_URL' | 'CLOUDS_FAKE_URL', what: string, port: number, problems: string[]): string | null {
  const fake = e[name]?.trim() || null
  if (fake !== null && e.NEXGILE_ENV !== 'development' && e.NEXGILE_ENV !== 'test') problems.push(`${name}: refused in ${e.NEXGILE_ENV} (it is for development and tests: the made-up ${what})`)
  else if (fake !== null && !/^http:\/\/[^\s/@]+\/?$/.test(fake)) problems.push(`${name}: must be an http address without a path, such as http://127.0.0.1:${port}`)
  return fake
}

/** PLATFORM_IDENTITY_ISSUER (MCH-13). Clouds compare it letter for letter with what a token says, so it is written as they read it. */
function parseIdentityIssuer(e: z.infer<typeof EnvSchema>, problems: string[]): string | null {
  const issuer = e.PLATFORM_IDENTITY_ISSUER?.trim() || null
  if (issuer === null) return null
  const isDevelopment = e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test'
  if (!(isDevelopment ? /^https?:\/\/[a-z0-9.:-]+(?:\/[\w.-]+)*$/ : /^https:\/\/[a-z0-9.-]+(?:\/[\w.-]+)*$/).test(issuer)) problems.push('PLATFORM_IDENTITY_ISSUER: must be an https address in small letters, without a port and without a slash at its end, such as https://id.example.com')
  return issuer
}

/** A comma list of CIDRs, each checked: PLATFORM_ALLOW_PRIVATE_GIT_HOSTS (PLT-06), PLATFORM_ALLOW_PRIVATE_DATA_HOSTS (WIS-4). */
function rangesOf(e: z.infer<typeof EnvSchema>, name: 'PLATFORM_ALLOW_PRIVATE_GIT_HOSTS' | 'PLATFORM_ALLOW_PRIVATE_DATA_HOSTS', problems: string[]): readonly string[] {
  const out: string[] = []
  for (const raw of (e[name] ?? '').split(',').map((v) => v.trim()).filter(Boolean)) {
    const p = parseCidr(raw)
    if (!p) problems.push(`${name}: "${raw.slice(0, 60)}" is not a CIDR such as 10.0.0.0/8 or fd00::/8`)
    else out.push(`${p.network}/${p.prefix}`)
  }
  return Object.freeze(out)
}

/** PLATFORM_ALLOW_PRIVATE_GIT_HOSTS (PLT-06), AZURE_DEVOPS_FAKE_URL (RPO-3), BITBUCKET_FAKE_URL (RPO-4) and OPEN_GIT_FAKE_URL (BLD-7). */
function parseGitHosts(e: z.infer<typeof EnvSchema>, problems: string[]): GitHostsConfig {
  const allowed = rangesOf(e, 'PLATFORM_ALLOW_PRIVATE_GIT_HOSTS', problems)
  const azure = fakeUrlOf(e, 'AZURE_DEVOPS_FAKE_URL', 'Azure DevOps', 4141, problems)
  const bitbucket = fakeUrlOf(e, 'BITBUCKET_FAKE_URL', 'Bitbucket', 4142, problems)
  const openGit = fakeUrlOf(e, 'OPEN_GIT_FAKE_URL', 'open repositories', 4143, problems)
  return { allowPrivateAddresses: allowed, ...(azure === null ? {} : { azureDevOpsFakeUrl: azure }), ...(bitbucket === null ? {} : { bitbucketFakeUrl: bitbucket }), ...(openGit === null ? {} : { openGitFakeUrl: openGit }) }
}

/** OWN_MACHINES_DIR and OWN_MACHINES_PEER_URL (MCH-9). */
function parseOwnMachines(e: z.infer<typeof EnvSchema>, problems: string[], cwd: string): OwnMachinesConfig {
  const dir = e.OWN_MACHINES_DIR?.trim() || null
  const peerUrl = e.OWN_MACHINES_PEER_URL?.trim().replace(/\/+$/, '') || null
  if (peerUrl !== null && !/^wss?:\/\/[^\s/@?#]+$/.test(peerUrl)) problems.push('OWN_MACHINES_PEER_URL: must be ws://<host>:<port> or wss://<host>:<port>, the internal listener of this process as other copies of platform-api reach it')
  return { dir: dir && resolvePath(cwd, dir), peerUrl }
}

/** A DNS server as `Resolver.setServers` takes it: an IP address, `<IPv4>:<port>` or `[<IPv6>]:<port>`. */
export function isDnsServer(value: string): boolean {
  if (isIP(value) !== 0) return true
  const m = /^(?:\[([0-9A-Fa-f:.]+)\]|([0-9.]+)):(\d{1,5})$/.exec(value)
  if (!m) return false
  const port = Number(m[3])
  return port >= 1 && port <= 65_535 && (m[1] !== undefined ? isIP(m[1]) === 6 : isIP(m[2] ?? '') === 4)
}

/** PLATFORM_SSO_DNS_RESOLVER and PLATFORM_SSO_DNS_SERVERS (PLT-18 step 3), PLATFORM_SSO_ENFORCEMENT_OFF (step 7). */
function parseSso(e: z.infer<typeof EnvSchema>, problems: string[]): SsoConfig {
  const dnsResolver = e.PLATFORM_SSO_DNS_RESOLVER
  if (dnsResolver === 'dev-test-tld' && e.NEXGILE_ENV !== 'development' && e.NEXGILE_ENV !== 'test') {
    problems.push(`PLATFORM_SSO_DNS_RESOLVER: dev-test-tld is refused in ${e.NEXGILE_ENV} (it verifies any .test domain without DNS; for development and tests only)`)
  }
  const dnsServers: string[] = []
  for (const raw of (e.PLATFORM_SSO_DNS_SERVERS ?? '').split(',').map((v) => v.trim()).filter(Boolean)) {
    if (isDnsServer(raw)) dnsServers.push(raw)
    else problems.push(`PLATFORM_SSO_DNS_SERVERS: "${raw.slice(0, 60)}" is not an IP address, <IPv4>:<port> or [<IPv6>]:<port>`)
  }
  if (dnsServers.length > 0 && dnsResolver !== 'system') problems.push('PLATFORM_SSO_DNS_SERVERS: only used with PLATFORM_SSO_DNS_RESOLVER=system')
  return { dnsResolver, dnsServers: Object.freeze(dnsServers), enforcementOff: e.PLATFORM_SSO_ENFORCEMENT_OFF === '1' }
}

/** The OAuth section (HND-06): token lifetimes and the private-use redirect schemes allowed. */
function parseOAuth(e: z.infer<typeof EnvSchema>, problems: string[]): OAuthConfig {
  if (e.OAUTH_REFRESH_ABSOLUTE_DAYS < e.OAUTH_REFRESH_IDLE_DAYS) problems.push('OAUTH_REFRESH_ABSOLUTE_DAYS: must be at least OAUTH_REFRESH_IDLE_DAYS')
  const schemes: string[] = []
  for (const raw of (e.OAUTH_EXTRA_REDIRECT_SCHEMES ?? '').split(',').map((v) => v.trim()).filter(Boolean)) {
    const scheme = raw.toLowerCase()
    if (/^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+$/.test(scheme) && scheme.length <= 100) schemes.push(scheme)
    else problems.push(`OAUTH_EXTRA_REDIRECT_SCHEMES: "${raw.slice(0, 60)}" is not a private-use scheme in reverse domain form (for example com.example.app)`)
  }
  return {
    accessTokenTtlSeconds: e.OAUTH_ACCESS_TOKEN_TTL_SECONDS,
    refreshIdleDays: e.OAUTH_REFRESH_IDLE_DAYS,
    refreshAbsoluteDays: e.OAUTH_REFRESH_ABSOLUTE_DAYS,
    extraRedirectSchemes: Object.freeze(schemes),
  }
}

/** The MCP section (HND-01): the extra browser origins of `/mcp` and its hourly limits. */
function parseMcp(e: z.infer<typeof EnvSchema>, problems: string[]): McpConfig {
  const origins: string[] = []
  for (const raw of (e.MCP_ALLOWED_ORIGINS ?? '').split(',').map((v) => v.trim()).filter(Boolean)) {
    const origin = parseOrigin(raw)
    if (!origin) problems.push(`MCP_ALLOWED_ORIGINS: "${raw.slice(0, 100)}" is not an origin like https://inspector.example.com`)
    else if (e.NEXGILE_ENV === 'production' && !origin.startsWith('https:')) problems.push(`MCP_ALLOWED_ORIGINS: "${origin}" must be https in production`)
    else if (!origins.includes(origin)) origins.push(origin)
  }
  if (e.MCP_WRITES_PER_HOUR_PER_GRANT > e.MCP_CALLS_PER_HOUR_PER_GRANT) problems.push('MCP_WRITES_PER_HOUR_PER_GRANT: must be at most MCP_CALLS_PER_HOUR_PER_GRANT')
  if (e.HND_CLOUD_RUN_DEFAULT_BUDGET_USD > e.HND_CLOUD_RUN_MAX_BUDGET_USD) problems.push('HND_CLOUD_RUN_DEFAULT_BUDGET_USD: must be at most HND_CLOUD_RUN_MAX_BUDGET_USD')
  return {
    allowedOrigins: Object.freeze(origins),
    callsPerHourPerGrant: e.MCP_CALLS_PER_HOUR_PER_GRANT,
    writesPerHourPerGrant: e.MCP_WRITES_PER_HOUR_PER_GRANT,
    callsPerHourPerUser: e.MCP_CALLS_PER_HOUR_PER_USER,
    agentCallsPerHourPerUser: e.MCP_AGENT_CALLS_PER_HOUR_PER_USER,
    concurrentRequestsPerGrant: e.MCP_CONCURRENT_REQUESTS_PER_GRANT,
  }
}

/** The billing section (PLT-16 step 10). */
function parseBilling(e: z.infer<typeof EnvSchema>, problems: string[], publicOrigin: string): BillingConfig {
  const provider = e.PLATFORM_BILLING_PROVIDER
  if (provider === 'fake' && e.NEXGILE_ENV !== 'development' && e.NEXGILE_ENV !== 'test') {
    problems.push(`PLATFORM_BILLING_PROVIDER: fake is refused in ${e.NEXGILE_ENV} (it is for development and tests; it charges nothing)`)
  }
  if (provider === 'fake' && !e.PLATFORM_BILLING_FAKE_SECRET) problems.push('PLATFORM_BILLING_FAKE_SECRET: required with PLATFORM_BILLING_PROVIDER=fake (any string in development, for example dev-only)')
  const origins: string[] = []
  for (const raw of (e.PLATFORM_BILLING_ALLOWED_ORIGINS ?? '').split(',').map((v) => v.trim()).filter(Boolean)) {
    let url: URL | null = null
    try {
      url = new URL(raw)
    } catch {
      problems.push(`PLATFORM_BILLING_ALLOWED_ORIGINS: "${raw.slice(0, 80)}" is not an origin`)
      continue
    }
    if (url.origin !== raw.replace(/\/$/, '')) problems.push(`PLATFORM_BILLING_ALLOWED_ORIGINS: "${raw.slice(0, 80)}" must be an origin only (scheme, host and port)`)
    else if (url.protocol !== 'https:' && !(e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test')) problems.push(`PLATFORM_BILLING_ALLOWED_ORIGINS: "${raw.slice(0, 80)}" must be https in ${e.NEXGILE_ENV}`)
    else origins.push(url.origin)
  }
  // The fake provider's pages are platform-api's own.
  if (origins.length === 0 && provider === 'fake') origins.push(publicOrigin)
  return { provider, fakeSecret: e.PLATFORM_BILLING_FAKE_SECRET ?? null, graceDays: e.PLATFORM_BILLING_GRACE_DAYS, allowedOrigins: Object.freeze(origins), applyPaused: e.PLATFORM_BILLING_APPLY_PAUSED === '1' }
}

/** The models ACC-5's hosted model offers when PLATFORM_HOSTED_MODEL_MODELS is unset (ADR 0018). */
export const HOSTED_MODEL_DEFAULT_MODELS: readonly string[] = ['claude-opus-5-5']

/** The address of the fake model in one of its two variables; null without one, and outside development and tests. */
function fakeModelUrl(e: z.infer<typeof EnvSchema>, name: 'PLATFORM_HOSTED_MODEL_FAKE_URL' | 'PLATFORM_DIRECT_MODEL_FAKE_URL', problems: string[]): string | null {
  const fake = e[name]?.trim() || null
  if (fake === null) return null
  if (e.NEXGILE_ENV !== 'development' && e.NEXGILE_ENV !== 'test') {
    problems.push(`${name}: refused in ${e.NEXGILE_ENV} (it is for development and tests: the fake model)`)
    return null
  }
  if (!URL.canParse(fake) || !/^https?:$/.test(new URL(fake).protocol)) problems.push(`${name}: must be an http address, such as http://fake-llm:4120/v1`)
  return fake
}

/** ACC-5's hosted model (docs/adr/0018-hosted-default-model.md): null without a key. */
function parseHostedModel(e: z.infer<typeof EnvSchema>, problems: string[]): HostedModelConfig | null {
  const key = e.PLATFORM_HOSTED_MODEL_API_KEY?.trim() ?? ''
  const devOrTest = e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test'
  const fake = fakeModelUrl(e, 'PLATFORM_HOSTED_MODEL_FAKE_URL', problems)
  const models = [...new Set((e.PLATFORM_HOSTED_MODEL_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean))]
  for (const m of models) {
    if (m.length > 200 || !/^[^\s\u0000-\u001f\u007f]+$/.test(m)) problems.push(`PLATFORM_HOSTED_MODEL_MODELS: "${m.slice(0, 80)}" is not a model id`)
  }
  if (models.length > 10) problems.push('PLATFORM_HOSTED_MODEL_MODELS: at most 10 models')
  if (key === '') return null
  if (key.length < 8) problems.push('PLATFORM_HOSTED_MODEL_API_KEY: too short to be a provider key')
  return {
    apiKey: key,
    models: Object.freeze(models.length > 0 ? models : [...HOSTED_MODEL_DEFAULT_MODELS]),
    // never above the agent's own day: an operator who lowers SPECS_AGENT_ORG_DAILY_COST_USD lowers this one too
    dailyCostUsd: Math.min(e.PLATFORM_HOSTED_MODEL_DAILY_COST_USD, e.SPECS_AGENT_ORG_DAILY_COST_USD),
    fakeUrl: fake,
  }
}

/** 32 bytes from base64, or null. */
function key32(text: string): Uint8Array | null {
  const t = text.trim()
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(t)) return null
  const bytes = new Uint8Array(Buffer.from(t, 'base64'))
  return bytes.length === 32 ? bytes : null
}

/** Unsubscribe keys and the stream limit (PLT-12 steps 10 and 12). */
function parseNotifications(e: z.infer<typeof EnvSchema>, problems: string[]): NotificationsConfig {
  const lax = e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test'
  let unsubscribeKey: Uint8Array | null = null
  if (e.PLATFORM_UNSUBSCRIBE_KEY !== undefined) {
    unsubscribeKey = key32(e.PLATFORM_UNSUBSCRIBE_KEY)
    if (!unsubscribeKey) problems.push('PLATFORM_UNSUBSCRIBE_KEY: must be base64 of 32 bytes (openssl rand -base64 32)')
  } else if (!lax) problems.push(`PLATFORM_UNSUBSCRIBE_KEY: required in ${e.NEXGILE_ENV} (base64 of 32 bytes; it signs unsubscribe links)`)
  const previous: Uint8Array[] = []
  for (const [i, part] of (e.PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS ?? '').split(',').entries()) {
    if (part.trim() === '') continue
    const k = key32(part)
    if (k) previous.push(k)
    else problems.push(`PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS: entry ${i + 1} is not base64 of 32 bytes`)
  }
  const pushTest = e.PLATFORM_PUSH_TEST_ORIGIN?.trim() || null
  if (pushTest !== null && !lax) problems.push(`PLATFORM_PUSH_TEST_ORIGIN: refused in ${e.NEXGILE_ENV} (it is for development and tests: the made-up push service)`)
  else if (pushTest !== null && !/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(pushTest)) problems.push('PLATFORM_PUSH_TEST_ORIGIN: must be an origin, such as http://127.0.0.1:4190')
  return {
    unsubscribeKey: unsubscribeKey ?? new Uint8Array(randomBytes(32)),
    unsubscribeKeyGenerated: unsubscribeKey === null,
    previousUnsubscribeKeys: previous,
    sseMax: e.PLATFORM_SSE_MAX,
    pushTestOrigin: lax ? pushTest : null,
  }
}

/**
 * The keys section: provider, master key, previous keys, the KMS settings (PLT-20) and the production rule: production
 * refuses `local`, whatever PLATFORM_ALLOW_LOCAL_KEYS says (PLT-20 step 4).
 */
function parseKeys(e: z.infer<typeof EnvSchema>, problems: string[]): KeysConfig {
  const provider = (e.PLATFORM_KEY_PROVIDER ?? 'local').trim()
  const known = (KEY_PROVIDERS as readonly string[]).includes(provider)
  if (!known) {
    problems.push(`PLATFORM_KEY_PROVIDER: "${provider.slice(0, 40)}" is not a key provider (${KEY_PROVIDERS.join(', ')}; see docs/cloud/secrets-and-keys.md)`)
  }
  const kmsProvider = known && provider !== 'local'
  const allowLocalKeys = e.PLATFORM_ALLOW_LOCAL_KEYS ?? false
  if (e.NEXGILE_ENV === 'production' && provider === 'local') {
    problems.push(
      "PLATFORM_KEY_PROVIDER: production refuses local, which keeps the master key in the environment: use the cloud's key service (aws-kms, gcp-kms, azure-key-vault or oci-vault, which NEXGILE_CLOUD picks); PLATFORM_ALLOW_LOCAL_KEYS no longer changes this (see docs/cloud/secrets-and-keys.md)",
    )
  }
  let masterKey: Uint8Array = new Uint8Array(0)
  if (kmsProvider) {
    if (e.PLATFORM_MASTER_KEY !== undefined) {
      problems.push(
        `PLATFORM_MASTER_KEY: the ${provider} provider keeps its key in the cloud's key service; a local master key that rows still use goes in PLATFORM_MASTER_KEYS_PREVIOUS until keys.ts rotate-master has moved them (see docs/cloud/secrets-and-keys.md, "Moving from local to a KMS")`,
      )
    }
  } else if (e.PLATFORM_MASTER_KEY === undefined) problems.push(MASTER_KEY_REQUIRED)
  else {
    const parsed = parseMasterKey(e.PLATFORM_MASTER_KEY)
    if ('problem' in parsed) problems.push(`PLATFORM_MASTER_KEY: ${parsed.problem}`)
    else masterKey = parsed.key
  }
  const previousKeys: Uint8Array[] = []
  const seen = new Set<string>(masterKey.length > 0 ? [kekIdOf(masterKey)] : [])
  let index = 0
  for (const raw of (e.PLATFORM_MASTER_KEYS_PREVIOUS ?? '').split(',')) {
    if (raw.trim() === '') continue
    index += 1
    const parsed = parseMasterKey(raw)
    if ('problem' in parsed) {
      problems.push(`PLATFORM_MASTER_KEYS_PREVIOUS: entry ${index} ${parsed.problem}`)
      continue
    }
    const id = kekIdOf(parsed.key)
    if (seen.has(id)) continue
    seen.add(id)
    previousKeys.push(parsed.key)
  }
  let kms: KmsConfig | null = null
  if (kmsProvider) kms = parseKms(provider as Exclude<KeyProviderKind, 'local'>, e, problems)
  else if (known) {
    for (const name of ['PLATFORM_KMS_KEY_ID', 'PLATFORM_KMS_KEY_IDS_PREVIOUS', 'PLATFORM_KMS_ENDPOINT', 'PLATFORM_KMS_OCI_AUTH'] as const) {
      if (e[name] !== undefined) problems.push(`${name}: only for a KMS key provider; PLATFORM_KEY_PROVIDER is local (unset it, or set PLATFORM_KEY_PROVIDER)`)
    }
  }
  return { provider: provider as KeyProviderKind, masterKey, previousKeys, allowLocalKeys, dekCacheSeconds: e.PLATFORM_DEK_CACHE_SECONDS, kms }
}

/** PLATFORM_KMS_* for `provider` (PLT-20): the key ids in the provider's form, the endpoint and the identity. */
function parseKms(provider: Exclude<KeyProviderKind, 'local'>, e: z.infer<typeof EnvSchema>, problems: string[]): KmsConfig {
  const strict = e.NEXGILE_ENV === 'staging' || e.NEXGILE_ENV === 'production'
  const devHosts = e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test'
  const form = KMS_KEY_ID_FORMS[provider] ?? 'the key service\'s key id'
  const keyId = (e.PLATFORM_KMS_KEY_ID ?? '').trim()
  if (keyId === '') problems.push(`PLATFORM_KMS_KEY_ID: required with PLATFORM_KEY_PROVIDER=${provider} (${form})`)
  else if (!isKmsKeyId(provider, keyId, devHosts)) problems.push(`PLATFORM_KMS_KEY_ID: not a ${provider} key id; it must be ${form}`)
  const previousKeyIds: string[] = []
  let index = 0
  for (const raw of (e.PLATFORM_KMS_KEY_IDS_PREVIOUS ?? '').split(',')) {
    const id = raw.trim()
    if (id === '') continue
    index += 1
    if (!isKmsKeyId(provider, id, devHosts)) {
      problems.push(`PLATFORM_KMS_KEY_IDS_PREVIOUS: entry ${index} is not a ${provider} key id; it must be ${form}`)
      continue
    }
    if (id !== keyId && !previousKeyIds.includes(id)) previousKeyIds.push(id)
  }
  const urlOf = (name: string, value: string | undefined): string | null => {
    if (value === undefined) return null
    let url: URL
    try {
      url = new URL(value)
    } catch {
      problems.push(`${name}: not a valid URL`)
      return null
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') problems.push(`${name}: must be an http(s) URL`)
    else if (url.username || url.password || url.search || url.hash) problems.push(`${name}: must not contain a user name, password, query or fragment`)
    else if (url.protocol !== 'https:' && !devHosts) problems.push(`${name}: must be https in ${e.NEXGILE_ENV}`)
    return url.origin + url.pathname.replace(/\/+$/, '')
  }
  let endpoint = urlOf('PLATFORM_KMS_ENDPOINT', e.PLATFORM_KMS_ENDPOINT)
  if (provider === 'azure-key-vault' && e.PLATFORM_KMS_ENDPOINT !== undefined) {
    problems.push('PLATFORM_KMS_ENDPOINT: not for azure-key-vault, whose key id names the vault (unset it)')
    endpoint = null
  }
  if (provider === 'oci-vault' && e.PLATFORM_KMS_ENDPOINT === undefined) {
    problems.push("PLATFORM_KMS_ENDPOINT: required with oci-vault: the vault's crypto endpoint, https://<vault>-crypto.kms.<region>.oraclecloud.com")
  }
  let azure: KmsConfig['azure'] = null
  if (provider === 'azure-key-vault') {
    // AKS workload identity sets these in a pod labelled azure.workload.identity/use=true.
    const missing = (['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_FEDERATED_TOKEN_FILE'] as const).filter((name) => e[name] === undefined)
    if (missing.length > 0) problems.push(`${missing.join(', ')}: required with azure-key-vault (AKS workload identity's variables; see docs/cloud/secrets-and-keys.md)`)
    azure = {
      tenantId: e.AZURE_TENANT_ID ?? '',
      clientId: e.AZURE_CLIENT_ID ?? '',
      federatedTokenFile: e.AZURE_FEDERATED_TOKEN_FILE ?? '',
      authorityHost: urlOf('AZURE_AUTHORITY_HOST', e.AZURE_AUTHORITY_HOST),
    }
  }
  let oci: KmsConfig['oci'] = null
  if (provider === 'oci-vault') {
    const auth = e.PLATFORM_KMS_OCI_AUTH ?? 'workload-identity'
    if (auth === 'config-file' && e.NEXGILE_ENV === 'production') {
      problems.push('PLATFORM_KMS_OCI_AUTH: production signs with OKE workload identity (no long-lived key in the pod); config-file is for engineers and conformance runs')
    }
    oci = { auth, configFile: e.OCI_CLI_CONFIG_FILE ?? '~/.oci/config', profile: e.OCI_CLI_PROFILE ?? 'DEFAULT' }
  } else if (e.PLATFORM_KMS_OCI_AUTH !== undefined) problems.push(`PLATFORM_KMS_OCI_AUTH: only for oci-vault (PLATFORM_KEY_PROVIDER is ${provider})`)
  if (strict && endpoint !== null && /^https?:\/\/(localhost|127\.|\[::1\])/.test(endpoint)) problems.push(`PLATFORM_KMS_ENDPOINT: a key service on this machine is for development and test, not ${e.NEXGILE_ENV}`)
  return { keyId, previousKeyIds, endpoint, gcpMetadataHost: e.GCE_METADATA_HOST ?? null, azure, oci }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0', '[::]'])

/** True for `localhost`, `*.localhost`, 127.0.0.0/8, ::1, 0.0.0.0 and :: (and IPv4-mapped forms of 127.x). */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase()
  return LOOPBACK_HOSTS.has(h) || h.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/.test(h) || /^\[::ffff:(7f[0-9a-f]{2}:|127\.)/.test(h)
}

const EMAIL_DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

/** CTL-10: an installation for one customer has the company's own sign-in and no other way in. */
const hasOwnSignIn = (e: z.infer<typeof EnvSchema>) => (e.NEXGILE_ENV === 'staging' || e.NEXGILE_ENV === 'production') && e.PLATFORM_SINGLE_ORG === '1'
/** ADR 0013: the code by email is the built-in sign-in; the account server is one more way where it has a client. */
const signsInWithCodes = (e: z.infer<typeof EnvSchema>) => e.PLATFORM_EMAIL_SIGNIN ?? !hasOwnSignIn(e)

/** The sign-in section: issuer rules per environment, session limits and the email domain allow list. */
function parseIdentity(e: z.infer<typeof EnvSchema>, problems: string[]): IdentityConfig {
  const strict = e.NEXGILE_ENV === 'staging' || e.NEXGILE_ENV === 'production'
  let issuer = e.PLATFORM_OIDC_ISSUER.replace(/\/+$/, '')
  try {
    const url = new URL(e.PLATFORM_OIDC_ISSUER)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') problems.push('PLATFORM_OIDC_ISSUER: must be an https URL')
    else if (url.username || url.password || url.search || url.hash) problems.push('PLATFORM_OIDC_ISSUER: must not contain a user name, query or fragment')
    else if (strict && (url.protocol !== 'https:' || isLoopbackHost(url.hostname))) {
      problems.push(`PLATFORM_OIDC_ISSUER: must be an https URL that is not on this machine in ${e.NEXGILE_ENV} (the development sign-in never runs there)`)
    }
    issuer = url.href.replace(/\/+$/, '')
  } catch {
    problems.push('PLATFORM_OIDC_ISSUER: not a valid URL')
  }
  const clientId = e.PLATFORM_OIDC_CLIENT_ID ?? null
  const ownSignIn = hasOwnSignIn(e)
  const emailSignIn = signsInWithCodes(e)
  if (ownSignIn && emailSignIn) problems.push('PLATFORM_EMAIL_SIGNIN: must be off with PLATFORM_SINGLE_ORG=1: people sign in with the sign-in of their company')
  if (ownSignIn && issuer === DEFAULT_OIDC_ISSUER) problems.push("PLATFORM_OIDC_ISSUER: required with PLATFORM_SINGLE_ORG=1: the address of the company's own sign-in")
  if (strict && !emailSignIn && !clientId) {
    problems.push(`PLATFORM_OIDC_CLIENT_ID: required in ${e.NEXGILE_ENV} while PLATFORM_EMAIL_SIGNIN is off (the web app's client at the account server): nobody could sign in`)
  }
  if (e.PLATFORM_SESSION_IDLE_DAYS > e.PLATFORM_SESSION_MAX_DAYS) {
    problems.push('PLATFORM_SESSION_IDLE_DAYS: must not be more than PLATFORM_SESSION_MAX_DAYS')
  }
  return {
    emailSignIn,
    issuer,
    clientId,
    clientSecret: e.PLATFORM_OIDC_CLIENT_SECRET ?? null,
    sessionIdleDays: e.PLATFORM_SESSION_IDLE_DAYS,
    sessionMaxDays: e.PLATFORM_SESSION_MAX_DAYS,
    allowedEmailDomains: emailDomains('PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS', e.PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS, problems),
    staffEmailDomains: emailDomains('PLATFORM_STAFF_EMAIL_DOMAINS', e.PLATFORM_STAFF_EMAIL_DOMAINS, problems),
    ...(e.PLATFORM_SINGLE_ORG === '1' && clientId && { ownSignIn: { issuer, clientId } }),
  }
}

/** A comma-separated list of email domains: trimmed, lower case, without a leading `@`, each once; a bad entry is named. */
function emailDomains(name: string, value: string | undefined, problems: string[]): string[] {
  const domains: string[] = []
  for (const raw of (value ?? '').split(',')) {
    const domain = raw.trim().toLowerCase().replace(/^@/, '')
    if (domain === '') continue
    if (!EMAIL_DOMAIN.test(domain)) problems.push(`${name}: "${domain.slice(0, 100)}" is not a domain like example.com`)
    else if (!domains.includes(domain)) domains.push(domain)
  }
  return domains
}

/** A postgres:// or postgresql:// URL with a host. */
function databaseUrlProblem(value: string): string | null {
  if (!/^postgres(?:ql)?:\/\//i.test(value)) return 'must be a postgres:// URL'
  try {
    const u = new URL(value)
    // what the client reads from it; a % that stands for itself fails only there
    for (const part of [u.username, u.password, u.pathname]) decodeURIComponent(part)
    if (u.hostname !== '') return null
  } catch {}
  return 'cannot be read as an address; a sign such as / # ? % or @ in the password is written as in every address (%2F %23 %3F %25 %40)'
}

/** The sslmode values that encrypt the connection; staging and production need one of them. */
export const REQUIRED_SSL_MODES = ['require', 'verify-full'] as const

/**
 * The TLS rule of staging and production: each database URL given must carry `sslmode=require` or
 * `sslmode=verify-full`. Returns problems naming the variable, never its value. Exported for the startup test.
 */
export function checkDatabaseTls(env: NexgileEnv, urls: Record<string, string | null | undefined>): string[] {
  if (env !== 'staging' && env !== 'production') return []
  const problems: string[] = []
  for (const [name, value] of Object.entries(urls)) {
    if (!value) continue
    let mode: string | null = null
    try {
      mode = new URL(value).searchParams.get('sslmode')
    } catch {
      continue
    }
    if (!mode || !(REQUIRED_SSL_MODES as readonly string[]).includes(mode)) {
      problems.push(`${name}: must set sslmode=require or sslmode=verify-full in ${env}`)
    }
  }
  return problems
}

/** Read `<NAME>_FILE` secrets into `<NAME>`. Problems name the variable, never the file content. */
function resolveSecretFiles(env: Env, problems: string[]): Env {
  const out: Env = { ...env }
  for (const name of SECRET_VARIABLES) {
    const fileVar = `${name}_FILE`
    const path = env[fileVar]
    if (path === undefined) continue
    if (env[name] !== undefined) {
      problems.push(`${name} and ${fileVar} are both set; set only one of them`)
      continue
    }
    try {
      const content = readFileSync(path, 'utf8').replace(/\r?\n$/, '')
      if (content.length === 0) problems.push(`${fileVar}: the file is empty`)
      else out[name] = content
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? 'unreadable'
      problems.push(`${fileVar}: cannot read the file (${code})`)
    }
    delete out[fileVar]
  }
  return out
}

function parseRoles(value: string, problems: string[]): Set<PlatformRole> {
  const roles = new Set<PlatformRole>()
  for (const raw of value.split(',')) {
    const role = raw.trim()
    if (role === '') continue
    if ((PLATFORM_ROLES as readonly string[]).includes(role)) roles.add(role as PlatformRole)
    else problems.push(`PLATFORM_ROLE: unknown role "${role.slice(0, 40)}" (allowed: ${PLATFORM_ROLES.join(', ')})`)
  }
  if (roles.size === 0) problems.push('PLATFORM_ROLE: name at least one role (api, worker)')
  return roles
}

/** Parse an exact origin such as `https://app.example.com` or `http://localhost:5180` (no path, query or user). */
function parseOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    if (url.pathname !== '/' || url.search || url.hash || value.endsWith('/')) return null
    return url.origin
  } catch {
    return null
  }
}

/** Bun itself says nothing of a file that it cannot use, and each connection to a server of the company then fails. */
function authorityProblems(path: string): string[] {
  try {
    return readFileSync(path, 'utf8').includes('-----BEGIN ') ? [] : ['NODE_EXTRA_CA_CERTS: the file has no certificate in it (PEM, with the line -----BEGIN CERTIFICATE-----)']
  } catch (error) {
    return [`NODE_EXTRA_CA_CERTS: cannot read the file (${(error as NodeJS.ErrnoException).code ?? 'unreadable'})`]
  }
}

/** Hosts that listen on every interface. */
export const ALL_INTERFACES_HOSTS: ReadonlySet<string> = new Set(['0.0.0.0', '::', '[::]', '0:0:0:0:0:0:0:0', '[0:0:0:0:0:0:0:0]'])

/**
 * The internal listener's transport rules (PLT-15 step 9). The listener carries runner credentials and deliveries,
 * so in production it binds to a private address unless PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES=1 is set together with
 * a network policy (OPS-02), and it serves HTTPS unless PLATFORM_INTERNAL_PLAINTEXT_OK=1 says the private network is
 * encrypted by the provider (D2). The certificate and key are read when the listener starts; here they must both be
 * set (or neither) and name readable files.
 */
function parseInternalTransport(e: z.infer<typeof EnvSchema>, problems: string[], cwd: string): InternalTlsConfig | null {
  const cert = e.PLATFORM_INTERNAL_TLS_CERT ?? null
  const key = e.PLATFORM_INTERNAL_TLS_KEY ?? null
  let tls: InternalTlsConfig | null = null
  if ((cert === null) !== (key === null)) {
    problems.push(`${cert === null ? 'PLATFORM_INTERNAL_TLS_CERT' : 'PLATFORM_INTERNAL_TLS_KEY'}: required when ${cert === null ? 'PLATFORM_INTERNAL_TLS_KEY' : 'PLATFORM_INTERNAL_TLS_CERT'} is set (set both or neither)`)
  } else if (cert !== null && key !== null) {
    const certFile = resolvePath(cwd, cert)
    const keyFile = resolvePath(cwd, key)
    let ok = true
    for (const [name, file, marker] of [
      ['PLATFORM_INTERNAL_TLS_CERT', certFile, 'CERTIFICATE'],
      ['PLATFORM_INTERNAL_TLS_KEY', keyFile, 'PRIVATE KEY'],
    ] as const) {
      try {
        const pem = readFileSync(file, 'utf8')
        if (!pem.includes('-----BEGIN ') || !pem.includes(marker)) {
          problems.push(`${name}: ${file} is not a PEM ${marker === 'CERTIFICATE' ? 'certificate' : 'private key'}`)
          ok = false
        }
      } catch {
        problems.push(`${name}: cannot read ${file}`)
        ok = false
      }
    }
    if (ok) tls = { certFile, keyFile }
  }
  if (e.NEXGILE_ENV === 'production') {
    if (ALL_INTERFACES_HOSTS.has(e.PLATFORM_INTERNAL_HOST) && !e.PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES) {
      problems.push(
        `PLATFORM_INTERNAL_HOST: "${e.PLATFORM_INTERNAL_HOST}" listens on every interface; production refuses it unless PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES=1 is set together with a network policy that keeps the internal listener private (see docs/cloud/runner-control-channel.md)`,
      )
    }
    if (cert === null && key === null && !e.PLATFORM_INTERNAL_PLAINTEXT_OK) {
      problems.push(
        'PLATFORM_INTERNAL_TLS_CERT, PLATFORM_INTERNAL_TLS_KEY: the internal listener would serve plain HTTP; production needs both set, or PLATFORM_INTERNAL_PLAINTEXT_OK=1 on a private network the provider encrypts (see docs/cloud/runner-control-channel.md)',
      )
    }
  }
  return tls
}

/** Load and validate the configuration. Throws `ConfigError` listing every problem. */
/** The co-editing settings of SPECS_COLLAB_* and the fixed values (SPC-02); `origins` are those that may open a socket. */
function specsCollabOf(e: z.infer<typeof EnvSchema>, origins: readonly string[]): SpecsCollabConfig {
  return {
    allowedOrigins: Object.freeze([...origins]),
    maxMessageBytes: e.SPECS_COLLAB_MAX_MESSAGE_BYTES,
    maxStateBytes: e.SPECS_COLLAB_MAX_STATE_BYTES,
    maxConnectionsPerDocument: e.SPECS_COLLAB_MAX_CONNECTIONS_PER_DOCUMENT,
    maxConnectionsPerPerson: e.SPECS_COLLAB_MAX_CONNECTIONS_PER_PERSON,
    messagesPerSecond: e.SPECS_COLLAB_MESSAGES_PER_SECOND,
    messagesBurst: e.SPECS_COLLAB_MESSAGES_BURST,
    idleCloseSeconds: e.SPECS_COLLAB_IDLE_CLOSE_SECONDS,
    maxBufferedBytes: e.SPECS_COLLAB_MAX_BUFFERED_BYTES,
    offlineMaxDays: e.SPECS_COLLAB_OFFLINE_MAX_DAYS,
    groupCommitMs: 50,
    roomUnloadMs: 60_000,
    bufferMaxMs: 60_000,
    ticketTtlSeconds: 60,
    coeditingCheckMs: 10_000,
    compactAfterUpdates: 500,
    compactAfterBytes: 1_048_576,
    materializeDebounceMs: 2000,
    materializeMaxMs: 10_000,
    maxDocumentBytes: e.SPECS_MAX_DOCUMENT_BYTES,
    versionsAutoIdleSeconds: e.SPECS_VERSIONS_AUTO_IDLE_SECONDS,
    versionsAutoMaxSeconds: e.SPECS_VERSIONS_AUTO_MAX_SECONDS,
  }
}

/**
 * The co-editing settings with every SPECS_* variable at its default and no socket origin: for a process that only
 * changes live documents from the server, not one that serves sockets (SPC-10's `spec-work-items` seed and
 * `createWorkItemsFixture`). `overrides` replaces fields (a test's shorter Markdown debounce).
 */
export function defaultSpecsCollabConfig(overrides: Partial<SpecsCollabConfig> = {}): SpecsCollabConfig {
  return { ...specsCollabOf(EnvSchema.parse({}), []), ...overrides }
}

export interface CloudDefaultsApplied {
  cloud: NexgileCloud | null
  /** The parsed settings with the cloud's defaults filled in where a setting was not set. */
  env: z.infer<typeof EnvSchema>
  /** A runner provider the cloud names that is not built yet (the provider stays unset). */
  pendingRunnerProvider: string | null
}

/**
 * NEXGILE_CLOUD (PLT-19): checks it and fills `CLOUD_DEFAULTS` into every setting that is not set. A setting that is
 * set always wins. A default that is not built yet (`PENDING_PROVIDERS`) is never replaced by something else: a key
 * provider or storage driver stops startup naming the issue that builds it, and a runner provider stays unset (the
 * workspace routes answer 503, as before PLT-19) and is shown as pending on the startup line.
 */
export function applyCloudDefaults(parsed: z.infer<typeof EnvSchema>, problems: string[]): CloudDefaultsApplied {
  const strict = parsed.NEXGILE_ENV === 'staging' || parsed.NEXGILE_ENV === 'production'
  const raw = parsed.NEXGILE_CLOUD?.trim()
  let cloud: NexgileCloud | null = null
  if (raw === undefined) {
    if (strict) problems.push(`NEXGILE_CLOUD: required in ${parsed.NEXGILE_ENV} (aws, gcp, azure, oci or fly: the cloud it runs on, which fills that cloud's defaults; see docs/cloud/platform-api.md)`)
  } else if (!(NEXGILE_CLOUDS as readonly string[]).includes(raw)) {
    problems.push(`NEXGILE_CLOUD: "${raw.slice(0, 40)}" is not one of ${NEXGILE_CLOUDS.join(', ')}`)
  } else if (strict && raw === 'local') {
    problems.push(`NEXGILE_CLOUD: local is for development and test only, not ${parsed.NEXGILE_ENV}`)
  } else cloud = raw as NexgileCloud
  if (cloud === null) return { cloud, env: parsed, pendingRunnerProvider: null }

  const d = CLOUD_DEFAULTS[cloud]
  const env = { ...parsed }
  const pending = (setting: string, value: string, hint: string) =>
    problems.push(`${setting}: ${value}, the default of NEXGILE_CLOUD=${cloud}, is not available yet (${PENDING_PROVIDERS[value] ?? 'a later issue'} adds it); ${hint}`)
  let pendingRunnerProvider: string | null = null
  if (env.RUNNER_PROVIDER === undefined) {
    // kubernetes needs the runner hosts' settings, fly-machines its apps': until one is set the deployment has none, and the provider waits.
    const unconfigured =
      (d.runnerProvider === 'kubernetes' && !KUBERNETES_RUNNER_SETTINGS.some((name) => env[name] !== undefined)) ||
      (d.runnerProvider === 'fly-machines' && !FLY_RUNNER_SETTINGS.some((name) => env[name] !== undefined))
    if ((RUNNER_PROVIDERS as readonly string[]).includes(d.runnerProvider) && !unconfigured) env.RUNNER_PROVIDER = d.runnerProvider
    else pendingRunnerProvider = d.runnerProvider
  }
  if (env.RUNNER_K8S_RUNTIME_CLASS === undefined && d.runtimeClass !== null) env.RUNNER_K8S_RUNTIME_CLASS = d.runtimeClass
  if (env.OBJECT_STORAGE_DRIVER === undefined) {
    if ((STORAGE_DRIVERS as readonly string[]).includes(d.storageDriver)) env.OBJECT_STORAGE_DRIVER = d.storageDriver as StorageDriver
    else pending('OBJECT_STORAGE_DRIVER', d.storageDriver, 'set OBJECT_STORAGE_DRIVER until then')
  }
  if (env.PLATFORM_KEY_PROVIDER === undefined) {
    if ((KEY_PROVIDERS as readonly string[]).includes(d.keyProvider)) env.PLATFORM_KEY_PROVIDER = d.keyProvider
    else pending('PLATFORM_KEY_PROVIDER', d.keyProvider, 'set PLATFORM_KEY_PROVIDER until then')
  }
  return { cloud, env, pendingRunnerProvider }
}

export function loadConfig(rawEnv: Env = process.env): PlatformConfig {
  const problems: string[] = []

  // Empty values count as unset, so `PLATFORM_METRICS_TOKEN=` does not become an empty token.
  const env: Env = {}
  for (const [key, value] of Object.entries(rawEnv)) {
    if (value !== undefined && value !== '') env[key] = value
  }

  const unknown = Object.keys(env)
    .filter((key) => key.startsWith('PLATFORM_') && !KNOWN_PLATFORM_VARIABLES.includes(key))
    .sort()
  const inUse = new Set(Object.keys(env))
  const orWhat = (key: string) => {
    const meant = meantBy(key, KNOWN_VARIABLES, inUse)
    return meant ? `; do you mean ${meant}?` : ''
  }
  for (const key of unknown) problems.push(`${key} is not a platform-api setting (check the name${orWhat(key)})`)
  for (const key of Object.keys(env).filter((k) => k.startsWith('OBJECT_STORAGE_') && !KNOWN_STORAGE_VARIABLES.includes(k)).sort()) {
    problems.push(`${key} is not an object storage setting (check the name${orWhat(key)})`)
  }
  // the other names are of everybody, so one of those is only told when it is nearly one of ours, and ours is not there
  for (const key of Object.keys(env).filter((k) => !/^(?:PLATFORM|OBJECT_STORAGE|STUDIO_TRIALS|STUDIO_HOSTED)_/.test(k) && !KNOWN_VARIABLES.includes(k)).sort()) {
    const meant = meantBy(key, KNOWN_VARIABLES, inUse)
    if (meant) problems.push(`${key}: platform-api has no setting of this name; do you mean ${meant}?`)
  }

  const isFile = (name: string) => env[`${name}_FILE`] !== undefined
  const resolved = resolveSecretFiles(env, problems)
  // what nobody can have meant is told at once, and the setting then counts as not set: nothing else is said of it
  const wrong = new Set<string>()
  for (const name of KNOWN_VARIABLES) {
    const value = resolved[name]
    if (value === undefined) continue
    // a file has lost its line break already
    const text = isFile(name) ? value : withoutLineEnd(value, SECRETS.has(name))
    if (text.trim() === '') {
      // as an empty one, a secret of nothing but spaces counts as not set; what the others make of it is theirs
      if (!SECRETS.has(name)) continue
      if (isFile(name)) problems.push(`${name}_FILE: the file is empty`)
      delete resolved[name]
      continue
    }
    const slip = slipIn(name, text)
    if (slip === null) {
      resolved[name] = text
      continue
    }
    problems.push(isFile(name) ? `${name}_FILE: what the file holds ${slip}` : `${name}: ${slip}`)
    wrong.add(name)
    delete resolved[name]
  }
  let parsed = EnvSchema.safeParse(resolved)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join('.') || 'environment'}: ${issue.message}`)
      const name = String(issue.path[0] ?? '')
      wrong.add(name)
      delete resolved[name]
    }
    // the rest is looked at too, so that whoever sets this up hears everything at once
    parsed = EnvSchema.safeParse(resolved)
  }
  // without these two nobody can say what the others have to be
  if (!parsed.success || wrong.has('NEXGILE_ENV') || wrong.has('NEXGILE_CLOUD')) throw new ConfigError(problems)
  const toldBefore = problems.length
  /** All that is wrong, without what only follows from a setting that has been told already. */
  const allProblems = () => [...problems.slice(0, toldBefore), ...problems.slice(toldBefore).filter((problem) => ![...wrong].some((name) => new RegExp(`\\b${name}\\b`).test(problem)))]
  // PLT-19: NEXGILE_CLOUD fills the settings that are not set, before any section reads them
  const cloudDefaults = applyCloudDefaults(parsed.data, problems)
  const e = cloudDefaults.env

  const roles = parseRoles(e.PLATFORM_ROLE, problems)
  problems.push(...telemetryProblems(resolved))
  if (resolved.NODE_EXTRA_CA_CERTS) problems.push(...authorityProblems(resolved.NODE_EXTRA_CA_CERTS))

  let publicUrl = e.PLATFORM_PUBLIC_URL
  let publicOrigin = ''
  try {
    const url = new URL(e.PLATFORM_PUBLIC_URL)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push('PLATFORM_PUBLIC_URL: must be an http or https URL')
    if (url.username || url.password) problems.push('PLATFORM_PUBLIC_URL: must not contain a user name or password')
    if (url.search || url.hash) problems.push('PLATFORM_PUBLIC_URL: must not contain a query or fragment')
    publicOrigin = url.origin
    publicUrl = url.href.replace(/\/$/, '')
  } catch {
    problems.push('PLATFORM_PUBLIC_URL: not a valid URL')
  }

  // AGT-8: the results page of the agent's web search (https; http too for the test stack's fake search page)
  let webSearchUrl = SPEC_AGENT_WEB_SEARCH_URL_DEFAULT
  if (e.SPECS_WEB_SEARCH_URL !== undefined) {
    const problem = searchUrlProblem(e.SPECS_WEB_SEARCH_URL.trim(), { allowHttp: e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test' })
    if (problem) problems.push(`SPECS_WEB_SEARCH_URL: ${problem}`)
    else webSearchUrl = e.SPECS_WEB_SEARCH_URL.trim()
  }

  // SAG-09: where an Ask the agent turn's runner session reaches the Specs MCP server (the token's audience stays `/mcp`)
  let specsAgentMcpUrl = `${publicUrl}/mcp`
  if (e.SPECS_AGENT_MCP_URL !== undefined) {
    try {
      const url = new URL(e.SPECS_AGENT_MCP_URL.trim())
      if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push('SPECS_AGENT_MCP_URL: must be an http or https URL')
      else if (url.username || url.password || url.search || url.hash) problems.push('SPECS_AGENT_MCP_URL: must not contain a user name, password, query or fragment')
      else specsAgentMcpUrl = url.href.replace(/\/+$/, '')
    } catch {
      problems.push('SPECS_AGENT_MCP_URL: not a valid URL')
    }
  }

  const allowedOrigins: string[] = []
  if (e.PLATFORM_ALLOWED_ORIGINS !== undefined) {
    for (const raw of e.PLATFORM_ALLOWED_ORIGINS.split(',')) {
      const value = raw.trim()
      if (value === '') continue
      if (value === '*') {
        problems.push('PLATFORM_ALLOWED_ORIGINS: "*" is not allowed; list exact origins')
        continue
      }
      const origin = parseOrigin(value)
      if (!origin) problems.push(`PLATFORM_ALLOWED_ORIGINS: "${value.slice(0, 100)}" is not an origin like https://app.example.com`)
      else if (!allowedOrigins.includes(origin)) allowedOrigins.push(origin)
    }
  }
  if (publicOrigin && !allowedOrigins.includes(publicOrigin)) allowedOrigins.unshift(publicOrigin)

  // SPC-02: the origins that may open a collaboration socket (default: the API's own allowed origins).
  const collabOrigins: string[] = []
  const knowledge = knowledgeConfigOf(e, e.NEXGILE_ENV, problems)
  if (e.SPECS_VERSIONS_KEEP_HOURLY_DAYS < e.SPECS_VERSIONS_KEEP_ALL_DAYS) {
    problems.push(`SPECS_VERSIONS_KEEP_HOURLY_DAYS (${e.SPECS_VERSIONS_KEEP_HOURLY_DAYS}) is less than SPECS_VERSIONS_KEEP_ALL_DAYS (${e.SPECS_VERSIONS_KEEP_ALL_DAYS}); hourly versions are kept after every version is`)
  }
  if (e.SPECS_COLLAB_ALLOWED_ORIGINS !== undefined) {
    for (const raw of e.SPECS_COLLAB_ALLOWED_ORIGINS.split(',')) {
      const value = raw.trim()
      if (value === '') continue
      const origin = value === '*' ? null : parseOrigin(value)
      if (!origin) problems.push(`SPECS_COLLAB_ALLOWED_ORIGINS: "${value.slice(0, 100)}" is not an origin like https://app.example.com`)
      else if (!collabOrigins.includes(origin)) collabOrigins.push(origin)
    }
  }
  const specsCollab = specsCollabOf(e, collabOrigins.length > 0 ? collabOrigins : [...allowedOrigins])

  const metricsToken = e.PLATFORM_METRICS_TOKEN ?? null
  const operatorToken = e.PLATFORM_OPERATOR_TOKEN ?? null
  const strict = e.NEXGILE_ENV === 'staging' || e.NEXGILE_ENV === 'production'

  if (e.NEXGILE_ENV === 'production') {
    if (publicOrigin && !publicOrigin.startsWith('https:')) problems.push('PLATFORM_PUBLIC_URL: must be https in production')
    for (const origin of allowedOrigins) {
      if (!origin.startsWith('https:')) problems.push(`PLATFORM_ALLOWED_ORIGINS: "${origin}" must be https in production`)
    }
    if (e.PLATFORM_LOG_FORMAT === 'pretty') problems.push('PLATFORM_LOG_FORMAT: "pretty" is not allowed in production; use json')
  }
  // ADR 0015: the secret the edge sends, and the one it sent before a rotation
  const edgeSecret = e.PLATFORM_EDGE_SECRET ?? null
  const edgeSecretPrevious = e.PLATFORM_EDGE_SECRET_PREVIOUS ?? null
  if (edgeSecretPrevious !== null && edgeSecret === null) problems.push('PLATFORM_EDGE_SECRET_PREVIOUS: set only with PLATFORM_EDGE_SECRET')
  if (edgeSecretPrevious !== null && edgeSecretPrevious === edgeSecret) problems.push('PLATFORM_EDGE_SECRET_PREVIOUS: is the same as PLATFORM_EDGE_SECRET')
  for (const [name, value] of [
    ['PLATFORM_EDGE_SECRET', edgeSecret],
    ['PLATFORM_EDGE_SECRET_PREVIOUS', edgeSecretPrevious],
  ] as const) {
    if (value === null) continue
    // a header value: visible ASCII only, so no proxy on the way rewrites or drops it
    if (!/^[\x21-\x7e]+$/.test(value)) problems.push(`${name}: must be visible ASCII characters without spaces (it is sent as a header value)`)
    else if (value.length < MIN_EDGE_SECRET_LENGTH) problems.push(`${name}: must be at least ${MIN_EDGE_SECRET_LENGTH} characters`)
  }
  if (strict && cloudDefaults.cloud === 'fly' && edgeSecret === null) {
    problems.push(
      `PLATFORM_EDGE_SECRET: required in ${e.NEXGILE_ENV} with NEXGILE_CLOUD=fly (the service's own fly.dev address is public: without it anyone can call platform-api around the edge and forge X-Forwarded-For; see docs/cloud/fly.md)`,
    )
  }
  const edgeSecrets = [edgeSecret, edgeSecretPrevious].filter((value): value is string => value !== null)

  if (strict) {
    if (!metricsToken) problems.push(`PLATFORM_METRICS_TOKEN: required in ${e.NEXGILE_ENV} (runners can reach the internal listener)`)
    for (const [name, value] of [
      ['PLATFORM_METRICS_TOKEN', metricsToken],
      ['PLATFORM_OPERATOR_TOKEN', operatorToken],
    ] as const) {
      if (value && value.length < MIN_PRODUCTION_TOKEN_LENGTH) {
        problems.push(`${name}: must be at least ${MIN_PRODUCTION_TOKEN_LENGTH} characters in ${e.NEXGILE_ENV}`)
      }
    }
  }

  const databaseUrl = e.DATABASE_URL ?? null
  const systemUrl = e.DATABASE_SYSTEM_URL ?? null
  if (!databaseUrl) problems.push('DATABASE_URL: required (a postgres:// URL; see docs/cloud/database.md)')
  for (const [name, url] of [['DATABASE_URL', databaseUrl], ['DATABASE_SYSTEM_URL', systemUrl]] as const) {
    const problem = url && databaseUrlProblem(url)
    if (problem) problems.push(`${name}: ${problem}`)
  }
  if (strict && !systemUrl) problems.push(`DATABASE_SYSTEM_URL: required in ${e.NEXGILE_ENV} (the nexgile_system role, for Db.system())`)
  if (strict && databaseUrl && systemUrl && databaseUrl === systemUrl) problems.push('DATABASE_SYSTEM_URL: must not be the same as DATABASE_URL')
  problems.push(...checkDatabaseTls(e.NEXGILE_ENV, { DATABASE_URL: databaseUrl, DATABASE_SYSTEM_URL: systemUrl }))
  const rateLimitStore: RateLimitStoreKind = e.PLATFORM_RATE_LIMIT_STORE ?? (strict ? 'postgres' : 'memory')
  if (strict && rateLimitStore !== 'postgres') problems.push(`PLATFORM_RATE_LIMIT_STORE: must be postgres in ${e.NEXGILE_ENV} (instances share the limits)`)
  if (strict && e.PLATFORM_RATE_LIMIT_FACTOR !== 1) problems.push(`PLATFORM_RATE_LIMIT_FACTOR: must be 1 in ${e.NEXGILE_ENV} (it raises every rate limit, for the local stack's end-to-end tests only)`)
  if (strict && e.PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS !== 0) problems.push(`PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: must not be set in ${e.NEXGILE_ENV} (it moves the deletion and retention clock, for development and tests only)`)
  // both would open, and the system would give each request to one of the two
  const isOneHost = e.PLATFORM_HOST === e.PLATFORM_INTERNAL_HOST || ALL_INTERFACES_HOSTS.has(e.PLATFORM_HOST) || ALL_INTERFACES_HOSTS.has(e.PLATFORM_INTERNAL_HOST)
  if (e.PLATFORM_PORT !== 0 && e.PLATFORM_PORT === e.PLATFORM_INTERNAL_PORT && isOneHost) {
    problems.push('PLATFORM_INTERNAL_PORT: must not be the same as PLATFORM_PORT (requests from outside would reach the internal listener)')
  }
  const internalTls = parseInternalTransport(e, problems, process.cwd())
  const identity = parseIdentity(e, problems)
  const keys = parseKeys(e, problems)
  const github = parseGitHub(e, strict, problems)
  const runners = parseRunners(e, strict, problems, process.cwd(), cloudDefaults)
  if (runners.sharedFly && (e.NEXGILE_ENV !== 'development' || e.PLATFORM_HOST !== '127.0.0.1' ||
      roles.size !== 1 || !roles.has('api') || runners.provider !== null || !e.PLATFORM_MAX_RUNNING_RUNNERS)) {
    problems.push('NEXGILE_DEV_SHARED_FLY requires a loopback development API, the shared capacity limit and RUNNER_PROVIDER=none')
  }
  const abuse = parseAbuse(e, strict, problems, runners.provider)
  const storage = parseStorage(e, problems)
  const email = parseEmail(e, problems, process.cwd())
  const inboundMail = parseInboundMail(e, problems)
  const billing = parseBilling(e, problems, publicOrigin)
  const hostedModel = parseHostedModel(e, problems)
  const addressesOf = (name: 'STUDIO_GIVEN_CHECKERS' | 'PLATFORM_OPERATORS'): string[] => {
    const all = [...new Set((e[name] ?? '').split(',').map((one) => one.trim().toLowerCase()).filter(Boolean))]
    if (all.some((one) => !/^[^\s@]+@[^\s@]+$/.test(one))) problems.push(`${name}: has something that is not an email address`)
    return all
  }
  const givenCheckers = addressesOf('STUDIO_GIVEN_CHECKERS')
  const operators = addressesOf('PLATFORM_OPERATORS')
  // the machines of the trials have settings of their own, which are read as those of the workspaces are
  const trials = parseTrials({ env: resolved, nexgileEnv: e.NEXGILE_ENV, publicOrigin, runnersOf: (own) => loadConfig(own).runners }, problems)
  const hosted = parseHosted({ env: resolved, nexgileEnv: e.NEXGILE_ENV, publicOrigin, runnersOf: (own) => loadConfig(own).runners, readFile: (path) => readFileSync(path, 'utf8') }, problems)
  const previews = parsePreviews({ env: resolved, nexgileEnv: e.NEXGILE_ENV, publicOrigin }, problems)
  const attackTestDomains = parseAttackTestDomains(e.PLATFORM_ATTACK_TEST_DOMAINS, [publicOrigin, previews && previewOrigin(previews, 'x')].flatMap((one) => (one && URL.canParse(one) ? [new URL(one).hostname] : [])), problems)
  const gitHosts = parseGitHosts(e, problems)
  // before the problems are told: one that is found while the answer is put together would be told to nobody
  const installation = parseInstallation(e, rawEnv, SWITCHED, e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test', problems, e.PLATFORM_SINGLE_ORG === '1')
  if (installation.closed.includes('mail') && identity.emailSignIn && !identity.clientId) problems.push('PLATFORM_OUTGOING_OFF: with mail nobody gets a code to sign in with, and there is no other sign-in: set PLATFORM_OIDC_CLIENT_ID, or leave mail open')
  const advisoriesUrl = advisoriesUrlOf(e.ADVISORIES_URL, e.NEXGILE_ENV, problems)
  const sourcesFakeUrl = fakeUrlOf(e, 'SOURCES_FAKE_URL', 'sources', 4130, problems)
  const chatProgramsFakeUrl = fakeUrlOf(e, 'CHAT_PROGRAMS_FAKE_URL', 'chat programs', 4145, problems)
  const cloudsFakeUrl = fakeUrlOf(e, 'CLOUDS_FAKE_URL', 'clouds', 4146, problems)
  const identityIssuer = parseIdentityIssuer(e, problems)
  const dataHosts: DataHostsConfig = { allowPrivateAddresses: rangesOf(e, 'PLATFORM_ALLOW_PRIVATE_DATA_HOSTS', problems) }
  const ownMachines = parseOwnMachines(e, problems, process.cwd())
  const directModelFakeUrl = fakeModelUrl(e, 'PLATFORM_DIRECT_MODEL_FAKE_URL', problems)
  const sso = parseSso(e, problems)
  const oauth = parseOAuth(e, problems)
  const mcp = parseMcp(e, problems)
  const notifications = parseNotifications(e, problems)
  // BRN-1.1: a workflow skill's turn gets more than a turn, never less
  if (e.SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD < e.SPECS_AGENT_CHAT_MAX_COST_USD) problems.push('SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD: must be at least SPECS_AGENT_CHAT_MAX_COST_USD')
  if (e.SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD < e.SPECS_AGENT_CHAT_MAX_COST_USD) problems.push('SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD: must be at least SPECS_AGENT_CHAT_MAX_COST_USD')
  // RPO-7.2: else no area of a long recovery run would ever fit into a day
  if (e.SPECS_RECOVERY_ORG_DAILY_COST_USD < e.SPECS_RECOVERY_AREA_MAX_COST_USD) problems.push('SPECS_RECOVERY_ORG_DAILY_COST_USD: must be at least SPECS_RECOVERY_AREA_MAX_COST_USD')
  if (e.BACKUP_VOLUME_SNAPSHOTS && runners.provider === null) problems.push('BACKUP_VOLUME_SNAPSHOTS: needs a runner provider with volume snapshots (RUNNER_PROVIDER; OPS-11\'s hosted provider in staging and production)')
  if (e.BACKUP_VOLUME_SNAPSHOTS && runners.provider === 'fly-machines') {
    problems.push('BACKUP_VOLUME_SNAPSHOTS: the fly-machines provider has no named volume snapshots (Fly.io keeps its own daily snapshot of every volume for 5 days; docs/cloud/fly.md)')
  }
  if (e.BACKUP_VOLUME_SNAPSHOTS && e.BACKUP_REGION && runners.provider === 'kubernetes') {
    problems.push("BACKUP_REGION: a cluster's VolumeSnapshots stay in its region, so the kubernetes provider makes no cross-region copies (copying workspace volumes to the backup region is the cloud's own snapshot copy, not built yet); leave BACKUP_REGION unset")
  }

  if (problems.length > 0) throw new ConfigError(allProblems())

  return {
    env: e.NEXGILE_ENV,
    cloud: cloudDefaults.cloud,
    version: e.NEXGILE_VERSION,
    roles,
    host: e.PLATFORM_HOST,
    port: e.PLATFORM_PORT,
    internalHost: e.PLATFORM_INTERNAL_HOST,
    internalPort: e.PLATFORM_INTERNAL_PORT,
    internalTls,
    metricsToken,
    operatorToken,
    publicUrl,
    publicOrigin,
    singleOrg: e.PLATFORM_SINGLE_ORG === '1',
    installation,
    allowedOrigins,
    trustProxyHops: e.PLATFORM_TRUST_PROXY_HOPS,
    edgeSecrets,
    maxBodyBytes: e.PLATFORM_MAX_BODY_BYTES,
    logLevel: e.PLATFORM_LOG_LEVEL,
    logFormat: e.PLATFORM_LOG_FORMAT,
    shutdownGraceMs: e.PLATFORM_SHUTDOWN_GRACE_MS,
    requestTimeoutMs: e.PLATFORM_REQUEST_TIMEOUT_MS,
    validateResponses: e.PLATFORM_VALIDATE_RESPONSES ?? (e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test'),
    otelServiceName: e.OTEL_SERVICE_NAME,
    database: {
      url: databaseUrl as string,
      systemUrl,
      poolMax: e.DATABASE_POOL_MAX,
      statementTimeoutMs: e.DATABASE_STATEMENT_TIMEOUT_MS,
      acquireTimeoutMs: e.DATABASE_ACQUIRE_TIMEOUT_MS,
      storageLimitBytes: e.DATABASE_STORAGE_LIMIT_BYTES ?? null,
    },
    rateLimitStore,
    rateLimitFactor: e.PLATFORM_RATE_LIMIT_FACTOR,
    privacyClockOffsetDays: e.PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS,
    jobs: { pollMs: e.PLATFORM_JOBS_POLL_MS, concurrency: e.PLATFORM_JOBS_CONCURRENCY, lockSeconds: e.PLATFORM_JOBS_LOCK_SECONDS },
    identity,
    orgs: { maxOrgsPerUser: e.PLATFORM_MAX_ORGS_PER_USER, defaultMaxMembers: e.PLATFORM_DEFAULT_MAX_MEMBERS },
    fileTransfers: { uploadMaxMb: e.PLATFORM_FILE_UPLOAD_MAX_MB },
    audit: { retentionDays: e.PLATFORM_AUDIT_RETENTION_DAYS, activityRetentionDays: e.PLATFORM_ACTIVITY_RETENTION_DAYS },
    keys,
    github,
    storage,
    platformSecrets: Object.freeze(Object.fromEntries(PLATFORM_SECRET_NAMES.map((name) => [name, e[name] ?? null])) as Record<PlatformSecretName, string | null>),
    advisoriesUrl,
    sourcesFakeUrl,
    chatProgramsFakeUrl,
    cloudsFakeUrl,
    identityIssuer,
    runners,
    abuse,
    backups: { volumeSnapshots: e.BACKUP_VOLUME_SNAPSHOTS ?? false, region: e.BACKUP_REGION ?? null },
    specs: {
      maxProjectsPerOrg: e.SPECS_MAX_PROJECTS_PER_ORG,
      maxMembersPerProject: e.SPECS_MAX_MEMBERS_PER_PROJECT,
      maxSpecsPerProject: e.SPECS_MAX_SPECS_PER_PROJECT,
      maxDocumentsPerProject: e.SPECS_MAX_DOCUMENTS_PER_PROJECT,
      maxDocumentBytes: e.SPECS_MAX_DOCUMENT_BYTES,
      maxTitleChars: e.SPECS_MAX_TITLE_CHARS,
      maxPendingSuggestions: e.SPECS_MAX_PENDING_SUGGESTIONS,
    },
    specsAgent: {
      jobMaxCostUsd: e.SPECS_AGENT_JOB_MAX_COST_USD,
      jobTimeoutMs: e.SPECS_AGENT_JOB_TIMEOUT_MS,
      orgDailyCostUsd: e.SPECS_AGENT_ORG_DAILY_COST_USD,
      orgConcurrentJobs: e.SPECS_AGENT_ORG_CONCURRENT_JOBS,
      personJobsPerHour: e.SPECS_AGENT_PERSON_JOBS_PER_HOUR,
      mcpUrl: specsAgentMcpUrl,
      chatMaxCostUsd: e.SPECS_AGENT_CHAT_MAX_COST_USD,
      chatTimeoutMs: e.SPECS_AGENT_CHAT_TIMEOUT_MS,
      chatWorkflowMaxCostUsd: e.SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD,
      chatWorkflowTimeoutMs: e.SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS,
      chatRequestTimeoutMs: e.SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS,
      chatRequestMaxCostUsd: e.SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD,
      chatTurnsPerPersonPerDay: e.SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY,
      chatRetentionDays: e.SPECS_AGENT_CHAT_RETENTION_DAYS,
      chatSuggestionsPerTurn: e.SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN,
      chatDocumentsPerTurn: e.SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN,
      chatCommentsPerTurn: e.SPECS_AGENT_CHAT_COMMENTS_PER_TURN,
      webSearchUrl,
    },
    agentLimitsMax: {
      specsDayUsd: e.AGENT_LIMITS_MAX_SPECS_DAY_USD,
      recoveryDayUsd: e.AGENT_LIMITS_MAX_RECOVERY_DAY_USD,
      runsDayUsd: e.AGENT_LIMITS_MAX_RUNS_DAY_USD,
      runUsd: e.AGENT_LIMITS_MAX_RUN_USD,
      requestUsd: e.AGENT_LIMITS_MAX_REQUEST_USD,
      runsAtOnce: e.AGENT_LIMITS_MAX_RUNS_AT_ONCE,
      jobsAtOnce: e.AGENT_LIMITS_MAX_JOBS_AT_ONCE,
      answersPerPerson: e.AGENT_LIMITS_MAX_ANSWERS_PER_PERSON,
    },
    specsRecovery: { orgDailyCostUsd: e.SPECS_RECOVERY_ORG_DAILY_COST_USD, areaMaxCostUsd: e.SPECS_RECOVERY_AREA_MAX_COST_USD },
    specsTestAgent: {
      executionTimeoutMs: e.SPECS_TEST_AGENT_EXECUTION_TIMEOUT_MS,
      executionMaxCostUsd: e.SPECS_TEST_AGENT_EXECUTION_MAX_COST_USD,
      runMaxExecutions: e.SPECS_TEST_AGENT_RUN_MAX_EXECUTIONS,
      runMaxCostUsd: e.SPECS_TEST_AGENT_RUN_MAX_COST_USD,
    },
    drift: { perRepositoryPerHour: e.DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR },
    feedback: { submitterRetentionDays: e.FEEDBACK_SUBMITTER_RETENTION_DAYS },
    automations: { disabled: e.AUTOMATIONS_DISABLED, orgRunsPerHour: e.AUTOMATION_ORG_RUNS_PER_HOUR, projectMax: e.AUTOMATION_PROJECT_MAX },
    handoff: {
      defaultBudgetUsd: e.HND_CLOUD_RUN_DEFAULT_BUDGET_USD,
      maxBudgetUsd: e.HND_CLOUD_RUN_MAX_BUDGET_USD,
      personRunsPerHour: e.HND_CLOUD_RUNS_PER_PERSON_PER_HOUR,
      activePerOrg: e.HND_CLOUD_RUNS_ACTIVE_PER_ORG,
      orgDailyBudgetUsd: e.HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD,
    },
    coworkThreads: { tokenLimits: { perHour: e.COWORK_THREADS_PER_TOKEN_PER_HOUR, perDay: e.COWORK_THREADS_PER_TOKEN_PER_DAY } },
    knowledge,
    specsVersions: {
      keepAllDays: e.SPECS_VERSIONS_KEEP_ALL_DAYS,
      keepHourlyDays: e.SPECS_VERSIONS_KEEP_HOURLY_DAYS,
      maxPerDocument: e.SPECS_MAX_VERSIONS_PER_DOCUMENT,
    },
    gateway: {
      maxConnectionsPerUser: e.GATEWAY_MAX_CONNECTIONS_PER_USER,
      maxConnectionsPerWorkspace: e.GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE,
      maxConnectionsPerOrg: e.GATEWAY_MAX_CONNECTIONS_PER_ORG,
      maxMessageBytes: e.GATEWAY_MAX_MESSAGE_BYTES,
      messagesPerSecond: e.GATEWAY_MESSAGES_PER_SECOND,
      bytesPerSecond: e.GATEWAY_BYTES_PER_SECOND,
      maxOutboundQueueBytes: e.GATEWAY_MAX_OUTBOUND_QUEUE_BYTES,
    },
    email,
    inboundMail,
    notifications,
    usage: { quotaStops: e.PLATFORM_QUOTA_STOPS === 'on' },
    specsCollab,
    billing,
    hostedModel,
    trials,
    previews,
    attackTestDomains,
    hosted,
    givenCheckers,
    operators,
    gitHosts,
    dataHosts,
    ownMachines,
    codeIndex: {
      dir: resolvePath(process.cwd(), e.CODE_INDEX_DIR?.trim() || joinPath(tmpdir(), 'nexgile-code-index')),
      diskBytes: e.CODE_INDEX_DISK_MB * 1024 ** 2,
      memoryBytes: e.CODE_INDEX_MEMORY_MB * 1024 ** 2,
    },
    dictationModelDir: e.DICTATION_MODEL_DIR?.trim() ? resolvePath(process.cwd(), e.DICTATION_MODEL_DIR.trim()) : null,
    directModelFakeUrl,
    sso,
    oauth,
    mcp,
  }
}

/** The configuration as it may appear in the `startup` log line: secrets are replaced, never printed. */
export function redactedConfig(config: PlatformConfig): Record<string, unknown> {
  return {
    env: config.env,
    cloud: config.cloud,
    version: config.version,
    roles: [...config.roles],
    host: config.host,
    port: config.port,
    internal_host: config.internalHost,
    internal_port: config.internalPort,
    internal_tls: config.internalTls !== null,
    metrics_protected: config.metricsToken !== null,
    operator_routes_enabled: config.operatorToken !== null,
    public_url: config.publicUrl,
    allowed_origins: config.allowedOrigins,
    single_org: config.singleOrg,
    outgoing_closed: config.installation.closed,
    updates_url: config.installation.updatesUrl,
    installed_version: config.installation.version,
    trust_proxy_hops: config.trustProxyHops,
    edge_secret_required: config.edgeSecrets.length > 0,
    edge_secret_rotation: config.edgeSecrets.length > 1,
    inbound_mail_domain: config.inboundMail?.domain ?? null,
    max_body_bytes: config.maxBodyBytes,
    log_level: config.logLevel,
    log_format: config.logFormat,
    shutdown_grace_ms: config.shutdownGraceMs,
    request_timeout_ms: config.requestTimeoutMs,
    validate_responses: config.validateResponses,
    otel_service_name: config.otelServiceName,
    database_system_url_set: config.database.systemUrl !== null,
    database_pool_max: config.database.poolMax,
    database_statement_timeout_ms: config.database.statementTimeoutMs,
    database_acquire_timeout_ms: config.database.acquireTimeoutMs,
    database_storage_limit_bytes: config.database.storageLimitBytes,
    rate_limit_store: config.rateLimitStore,
    rate_limit_factor: config.rateLimitFactor,
    privacy_clock_offset_days: config.privacyClockOffsetDays,
    jobs_poll_ms: config.jobs.pollMs,
    jobs_concurrency: config.jobs.concurrency,
    jobs_lock_seconds: config.jobs.lockSeconds,
    email_signin: config.identity.emailSignIn,
    oidc_issuer: config.identity.issuer,
    oidc_client_id: config.identity.clientId,
    oidc_client_secret_set: config.identity.clientSecret !== null,
    session_idle_days: config.identity.sessionIdleDays,
    session_max_days: config.identity.sessionMaxDays,
    signin_allowed_email_domains: config.identity.allowedEmailDomains,
    staff_email_domains: config.identity.staffEmailDomains,
    max_orgs_per_user: config.orgs.maxOrgsPerUser,
    file_upload_max_mb: config.fileTransfers.uploadMaxMb,
    default_max_members: config.orgs.defaultMaxMembers,
    audit_retention_days: config.audit.retentionDays,
    activity_retention_days: config.audit.activityRetentionDays,
    // Key ids are the first 8 hex characters of each key's SHA-256: they name a key without revealing it. The field
    // names avoid "key" and "secret", which the logger's field heuristic would replace with [REDACTED].
    // A KMS key id (an ARN, a crypto key name, a Key Vault key id, an OCID) names a key in the cloud's HSM: it is not
    // secret and is what an operator needs to find it.
    kek_provider: config.keys.provider,
    master_kek_id: config.keys.kms ? config.keys.kms.keyId : kekIdOf(config.keys.masterKey),
    previous_master_kek_ids: [...(config.keys.kms?.previousKeyIds ?? []), ...config.keys.previousKeys.map((k) => kekIdOf(k))],
    kms_endpoint: config.keys.kms?.endpoint ?? null,
    dek_cache_seconds: config.keys.dekCacheSeconds,
    // Object storage: where, never the credentials (only whether static ones are set).
    object_storage_driver: config.storage.driver,
    object_storage_endpoint: config.storage.endpoint,
    object_storage_public_endpoint: config.storage.publicEndpoint,
    object_storage_region: config.storage.region,
    object_storage_buckets: [config.storage.buckets.objects, config.storage.buckets.exports],
    // Not a key name the log redaction matches ("key", "auth", "credential"): a value, never a credential.
    object_storage_access: config.storage.driver === 'gcs' || config.storage.driver === 'azure-blob' ? 'workload_identity' : config.storage.accessKeyId !== null ? 'static' : 'provider_default',
    object_storage_path_style: config.storage.forcePathStyle,
    object_storage_replica_bucket: config.storage.replica?.bucket ?? null,
    default_storage_bytes_max: config.storage.defaultBytesMax,
    platform_env_set: PLATFORM_SECRET_NAMES.filter((name) => config.platformSecrets[name] !== null),
    github_api_url: config.github.apiUrl,
    github_web_url: config.github.webUrl,
    github_app_id: config.github.app?.id ?? null,
    github_app_slug: config.github.app?.slug ?? null,
    github_app_client_id: config.github.app?.clientId ?? null,
    // "secret" in a field name would be masked by the logger: these say only whether a value is set.
    github_webhook_rotation: config.github.app ? config.github.app.webhookSecretPrevious !== null : false,
    runner_provider: config.runners.provider,
    runner_provider_pending: config.runners.pendingProvider,
    runner_runtime_class: config.runners.runtimeClass,
    abuse_source: config.abuse.source,
    runner_image: config.runners.image,
    runner_start_timeout_seconds: config.runners.startTimeoutSeconds,
    runner_stop_grace_seconds: config.runners.stopGraceSeconds,
    runner_reconcile_interval_seconds: config.runners.reconcileIntervalSeconds,
    runner_max_restarts: config.runners.maxRestarts,
    runner_orphan_grace_seconds: config.runners.orphanGraceSeconds,
    default_max_workspaces: config.runners.maxWorkspaces,
    default_max_running: config.runners.maxRunning,
    max_running_runners: config.runners.maxRunningRunners,
    runner_max_turn_minutes: config.runners.maxTurnMinutes,
    workspace_volume_retention_days: config.runners.volumeRetentionDays,
    runner_hour_prices_usd: config.runners.hourPrices,
    backup_volume_snapshots: config.backups.volumeSnapshots,
    backup_region: config.backups.region,
    specs_max_projects_per_org: config.specs.maxProjectsPerOrg,
    specs_max_members_per_project: config.specs.maxMembersPerProject,
    specs_max_specs_per_project: config.specs.maxSpecsPerProject,
    specs_max_documents_per_project: config.specs.maxDocumentsPerProject,
    specs_max_document_bytes: config.specs.maxDocumentBytes,
    specs_max_title_chars: config.specs.maxTitleChars,
    specs_max_pending_suggestions: config.specs.maxPendingSuggestions,
    specs_agent_job_max_cost_usd: config.specsAgent.jobMaxCostUsd,
    specs_agent_job_timeout_ms: config.specsAgent.jobTimeoutMs,
    specs_agent_org_daily_cost_usd: config.specsAgent.orgDailyCostUsd,
    specs_agent_org_concurrent_jobs: config.specsAgent.orgConcurrentJobs,
    specs_agent_person_jobs_per_hour: config.specsAgent.personJobsPerHour,
    specs_recovery_org_daily_cost_usd: config.specsRecovery.orgDailyCostUsd,
    agent_limits_max_specs_day_usd: config.agentLimitsMax.specsDayUsd,
    agent_limits_max_recovery_day_usd: config.agentLimitsMax.recoveryDayUsd,
    agent_limits_max_runs_day_usd: config.agentLimitsMax.runsDayUsd,
    agent_limits_max_run_usd: config.agentLimitsMax.runUsd,
    agent_limits_max_request_usd: config.agentLimitsMax.requestUsd,
    agent_limits_max_runs_at_once: config.agentLimitsMax.runsAtOnce,
    agent_limits_max_jobs_at_once: config.agentLimitsMax.jobsAtOnce,
    agent_limits_max_answers_per_person: config.agentLimitsMax.answersPerPerson,
    specs_recovery_area_max_cost_usd: config.specsRecovery.areaMaxCostUsd,
    specs_test_agent_execution_timeout_ms: config.specsTestAgent.executionTimeoutMs,
    specs_test_agent_execution_max_cost_usd: config.specsTestAgent.executionMaxCostUsd,
    specs_test_agent_run_max_executions: config.specsTestAgent.runMaxExecutions,
    specs_test_agent_run_max_cost_usd: config.specsTestAgent.runMaxCostUsd,
    hnd_cloud_run_default_budget_usd: config.handoff.defaultBudgetUsd,
    hnd_cloud_run_max_budget_usd: config.handoff.maxBudgetUsd,
    hnd_cloud_runs_per_person_per_hour: config.handoff.personRunsPerHour,
    hnd_cloud_runs_active_per_org: config.handoff.activePerOrg,
    hnd_cloud_run_org_daily_budget_usd: config.handoff.orgDailyBudgetUsd,
    cowork_threads_per_token_per_hour: config.coworkThreads.tokenLimits.perHour,
    cowork_threads_per_token_per_day: config.coworkThreads.tokenLimits.perDay,
    specs_versions_keep_all_days: config.specsVersions.keepAllDays,
    specs_versions_keep_hourly_days: config.specsVersions.keepHourlyDays,
    specs_max_versions_per_document: config.specsVersions.maxPerDocument,
    knowledge_file_max_bytes: config.knowledge.fileMaxBytes,
    knowledge_large_file_max_bytes: config.knowledge.largeFileMaxBytes,
    knowledge_large_file_max_chars: config.knowledge.largeFileMaxChars,
    knowledge_project_max_files: config.knowledge.projectMaxFiles,
    knowledge_org_max_bytes: config.knowledge.orgMaxBytes,
    knowledge_versions_kept: config.knowledge.versionsKept,
    knowledge_extract_mode: config.knowledge.extractMode,
    knowledge_extract_timeout_ms: config.knowledge.extractTimeoutMs,
    knowledge_ingest_concurrency: config.knowledge.ingestConcurrency,
    knowledge_embed: config.knowledge.extractMode === 'service' ? 'service' : config.knowledge.embedModelDir ? 'process' : 'off',
    knowledge_embed_fill_percent: config.knowledge.embedFillPercent,
    knowledge_ocr_max_pages: config.knowledge.ocrMaxPages,
    gateway_max_connections_per_user: config.gateway.maxConnectionsPerUser,
    gateway_max_connections_per_workspace: config.gateway.maxConnectionsPerWorkspace,
    gateway_max_connections_per_org: config.gateway.maxConnectionsPerOrg,
    gateway_max_message_bytes: config.gateway.maxMessageBytes,
    gateway_messages_per_second: config.gateway.messagesPerSecond,
    gateway_bytes_per_second: config.gateway.bytesPerSecond,
    gateway_max_outbound_queue_bytes: config.gateway.maxOutboundQueueBytes,
    specs_collab_allowed_origins: [...config.specsCollab.allowedOrigins],
    specs_collab_max_message_bytes: config.specsCollab.maxMessageBytes,
    specs_collab_max_state_bytes: config.specsCollab.maxStateBytes,
    specs_collab_max_connections_per_document: config.specsCollab.maxConnectionsPerDocument,
    specs_collab_max_connections_per_person: config.specsCollab.maxConnectionsPerPerson,
    specs_collab_messages_per_second: config.specsCollab.messagesPerSecond,
    specs_collab_messages_burst: config.specsCollab.messagesBurst,
    specs_collab_idle_close_seconds: config.specsCollab.idleCloseSeconds,
    specs_collab_max_buffered_bytes: config.specsCollab.maxBufferedBytes,
    specs_collab_offline_max_days: config.specsCollab.offlineMaxDays,
    specs_versions_auto_idle_seconds: config.specsCollab.versionsAutoIdleSeconds,
    specs_versions_auto_max_seconds: config.specsCollab.versionsAutoMaxSeconds,
    runner_otlp_endpoint_set: config.runners.otlpEndpoint !== null,
    runner_layers_url_set: config.runners.layersUrl !== null,
    runner_extension_store_url_set: config.runners.extensionStoreUrl !== null,
    runner_tls_ca_file_set: config.runners.tlsCaFile !== null,
    runner_egress_private_allow: config.runners.egressPrivateAllow,
    // Email: the provider and where it sends, never PLATFORM_SMTP_URL (it holds the password).
    email_provider: config.email.provider,
    email_signs_in_at_microsoft: config.email.microsoft !== null,
    email_smtp_host: config.email.smtpUrl ? smtpHostOf(config.email.smtpUrl) : null,
    email_from: config.email.from,
    email_dir: config.email.provider === 'log' ? config.email.dir : null,
    email_max_per_minute: config.email.maxPerMinute,
    email_max_per_person_hour: config.email.maxPerPersonHour,
    // Whether the unsubscribe links' signing value was given or made at start; never the value ("key" is masked).
    unsubscribe_signing: config.notifications.unsubscribeKeyGenerated ? 'generated' : 'configured',
    unsubscribe_previous_count: config.notifications.previousUnsubscribeKeys.length,
    sse_max: config.notifications.sseMax,
    push_test_origin: config.notifications.pushTestOrigin,
    quota_stops: config.usage.quotaStops,
    billing_provider: config.billing.provider,
    billing_fake_secret_set: config.billing.fakeSecret !== null,
    billing_grace_days: config.billing.graceDays,
    billing_allowed_origins: config.billing.allowedOrigins,
    billing_apply_paused: config.billing.applyPaused,
    // ACC-5: whether a hosted model key is set (never the key), its models and its daily cap
    hosted_model_set: config.hostedModel !== null,
    hosted_model_models: config.hostedModel?.models ?? [],
    hosted_model_daily_cost_usd: config.hostedModel?.dailyCostUsd ?? null,
    hosted_model_fake: config.hostedModel?.fakeUrl != null,
    direct_model_fake: config.directModelFakeUrl !== null,
    // HST-1: never the key of the models or the address of the database
    trials_provider: config.trials?.provider ?? null,
    trials_address: config.trials?.address.host ?? null,
    trials_most: config.trials?.most ?? null,
    // SHW-1
    previews_address: config.previews?.address.host ?? null,
    previews_days: config.previews?.days ?? null,
    // SCN-6
    attack_test_domains: config.attackTestDomains,
    // RDY-6: never a key of a region, or a login
    hosted_for: config.hosted?.for ?? null,
    hosted_regions: config.hosted?.regions.map(({ code, provider, address }) => `${code} ${provider} ${address.host}`) ?? [],
    hosted_doors: config.hosted?.doors ?? [],
    hosted_certificates: config.hosted?.certificates?.directory ?? null,
    hosted_own_keys: config.hosted?.ownKeys?.providers ?? [],
    git_allow_private_addresses: config.gitHosts.allowPrivateAddresses,
    data_allow_private_addresses: config.dataHosts.allowPrivateAddresses,
    sso_dns_resolver: config.sso.dnsResolver,
    sso_dns_servers: config.sso.dnsServers,
    sso_enforcement_off: config.sso.enforcementOff,
    oauth_access_token_ttl_seconds: config.oauth.accessTokenTtlSeconds,
    oauth_refresh_idle_days: config.oauth.refreshIdleDays,
    oauth_refresh_absolute_days: config.oauth.refreshAbsoluteDays,
    extra_redirect_schemes: config.oauth.extraRedirectSchemes,
    ...(config.runners.provider === 'docker'
      ? { runner_docker_network: config.runners.docker.network, runner_docker_platform_url: config.runners.docker.platformUrl, runner_docker_bootstrap_dir: config.runners.docker.bootstrapDir }
      : {}),
    ...(config.runners.fly
      ? {
          runner_fly_api: config.runners.fly.apiUrl,
          runner_fly_app: config.runners.fly.runnersApp,
          runner_fly_egress_app: config.runners.fly.egressApp,
          runner_fly_region: config.runners.fly.region,
          runner_fly_platform_url: config.runners.fly.platformUrl,
          ...(config.runners.fly.scope ? { runner_fly_scope: config.runners.fly.scope } : {}),
          runner_fly_image_repository: config.runners.fly.imageRepository,
        }
      : {}),
    ...(config.runners.kubernetes
      ? {
          runner_k8s_api: config.runners.kubernetes.apiUrl ?? 'in-cluster',
          runner_k8s_namespace: config.runners.kubernetes.namespace,
          runner_k8s_service: config.runners.kubernetes.service,
          runner_k8s_region: config.runners.kubernetes.region,
          runner_k8s_storage_class: config.runners.kubernetes.storageClass,
          runner_k8s_snapshot_class: config.runners.kubernetes.snapshotClass,
          runner_k8s_volume_access_mode: config.runners.kubernetes.volumeAccessMode,
          runner_k8s_reclaim: config.runners.kubernetes.reclaim,
          runner_k8s_user_namespaces: config.runners.kubernetes.userNamespaces,
          runner_k8s_node_profiles: config.runners.kubernetes.nodeProfiles,
          runner_k8s_guest_user_namespaces: config.runners.kubernetes.guestUserNamespaces,
          // the settings that give runners less than RUN-09's full profile, named so the startup line shows them
          runner_k8s_weaker_isolation: [
            ...(config.runners.kubernetes.userNamespaces ? [] : ['user namespaces off (RUNNER_K8S_USER_NAMESPACES)']),
            ...(config.runners.kubernetes.nodeProfiles === 'localhost'
              ? []
              : config.runners.kubernetes.guestUserNamespaces
                ? ["no seccomp profile on the runner's container in its guest kernel, not RUN-09's (RUNNER_K8S_GUEST_USER_NAMESPACES)"]
                : ["the runtime's default seccomp and AppArmor profiles, not RUN-09's (RUNNER_K8S_NODE_PROFILES)"]),
            ...(config.runners.kubernetes.guestUserNamespaces ? ["a privileged init container sets the pod's guest kernel (RUNNER_K8S_GUEST_USER_NAMESPACES)"] : []),
          ],
          runner_k8s_host_pool: config.runners.kubernetes.hostPool ? `${config.runners.kubernetes.hostPool.key}=${config.runners.kubernetes.hostPool.value}` : 'none',
          runner_k8s_gpu_card: config.runners.kubernetes.graphics?.card.name ?? 'none',
          runner_k8s_platform_url: config.runners.kubernetes.platformUrl,
          runner_k8s_image_repository: config.runners.kubernetes.imageRepository,
        }
      : {}),
  }
}

/** `host:port` of an SMTP URL, without its user name or password. */
function smtpHostOf(url: string): string {
  const u = new URL(url)
  return `${u.hostname}:${u.port || (u.protocol === 'smtps:' ? '465' : '25')}`
}

/** The DATABASE_URL of unit tests: nothing listens there (the test app uses a fake Db). */
export const TEST_DUMMY_DATABASE_URL = 'postgres://unit-test@127.0.0.1:1/unit_test'

/**
 * The master key of tests: 32 random bytes made once per test process (there is no built-in key). Processes a test
 * starts get it through test/helpers/process.ts `baseEnv`, so they read what the test wrote.
 */
export const TEST_MASTER_KEY = randomBytes(MASTER_KEY_BYTES).toString('base64')

/** A configuration for tests: defaults of `test` with overrides. */
export function testConfig(overrides: Partial<PlatformConfig> = {}): PlatformConfig {
  return { ...loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: TEST_DUMMY_DATABASE_URL, PLATFORM_MASTER_KEY: TEST_MASTER_KEY }), ...overrides }
}
