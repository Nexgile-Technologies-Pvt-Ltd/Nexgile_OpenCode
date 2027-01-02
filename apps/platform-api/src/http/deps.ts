/**
 * Everything the HTTP layer depends on, passed in once so tests can swap any part (test/helpers/test-app.ts).
 */
import { Computers, COMPUTERS_FLAG } from '../modules/computers/index.ts'
import { Tunnels, TUNNELS_FLAG } from '../modules/tunnels/index.ts'
import { createHostedCodeSearch, type HostedCodeSearch } from '../code-index/hosted/search/index.ts'
import { createJobQueue, useOwnRolesSwitch, type Db } from '@nexgile/db'
import { SOURCE_CALLBACK_PATH, SYSTEM_CALLBACK_PATH } from '@nexgile/platform-client'
import type { PlatformConfig } from '../config.ts'
import { logAuditHook, type AuditHook } from '../audit.ts'
import { createAuditSink, type AuditSink } from '../audit/sink.ts'
import { dbAuthorizer, type Authorizer } from '../authz/authorize.ts'
import { OWN_ROLES_FLAG } from '../authz/own-roles.ts'
import { notConnectedDb } from '../database.ts'
import { FlagService } from '../flags/flags.ts'
import { hostedModelGate } from '../modules/ai-settings/hosted-model.ts'
import { dbFlagSource } from '../flags/store.ts'
import { SHARED_CHATS_CHANNEL } from '../cowork/shares/store.ts'
import { ThreadFollowers } from '../cowork/threads/api/follow.ts'
import { Lifecycle } from '../lifecycle.ts'
import { ReadinessRegistry } from '../modules/health/readiness.ts'
import type { Logger } from '../observability/logger.ts'
import { createHttpMetrics, type HttpMetrics } from '../observability/metrics.ts'
import { createTracer, type Tracer } from '../observability/tracing.ts'
import { createErrorReporter, NO_ERROR_REPORTER, type ErrorReporter } from '../observability/error-reporter.ts'
import { identityProviderFor, type IdentityProvider } from '../modules/identity/provider.ts'
import { createKeyServices, type KeyServices } from '../modules/keys/index.ts'
import { createGitServices, type GitServices } from '../modules/git/index.ts'
import { PersonGit } from '../modules/git/person/service.ts'
import { REPOSITORY_RIGHTS_FLAG, useRepositoryRightsSwitch } from '../modules/repository-rights/rule.ts'
import { RepositoryRights } from '../modules/repository-rights/service.ts'
import { CommitSigning } from '../modules/git/signing/service.ts'
import { inTheInternet, madeUpAt } from '../modules/person-sources/development.ts'
import { PersonSources } from '../modules/person-sources/service.ts'
import { BrowserSignIns } from '../modules/browser-sign-ins/service.ts'
import { builtInClients } from '../modules/person-sources/ways.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../modules/git/connections.ts'
import { enqueueTokenSync } from '../modules/git/token-jobs.ts'
import { enqueueTokenValidation } from '../modules/git/token-validate.ts'
import { OpenStreams } from '../modules/sso/open-streams.ts'
import { createSsoServices, type SsoServices } from '../modules/sso/service.ts'
import { withOAuthTokens } from '../modules/oauth/auth.ts'
import { withMcpApiTokens } from '../mcp/auth.ts'
import { mapScopesOpen } from '../mcp/company-map/scopes.ts'
import { createMcpMetrics } from '../mcp/metrics.ts'
import { scopesOf } from '../modules/oauth/metadata.ts'
import { createOAuthMetrics, type OAuthMetrics } from '../modules/oauth/metrics.ts'
import { createOAuthVerifier, type OAuthVerifier } from '../modules/oauth/verify.ts'
import { createRunnerControl, type RunnerControl } from '../modules/runners/control.ts'
import { createRunnerServices, type RunnerServices } from '../modules/runners/index.ts'
import { useAreasSwitch } from '../specs/areas/reach.ts'
import { guestVisits } from '../specs/guests/visits.ts'
import { memberDays, type MemberDays } from '../modules/orgs/people/days.ts'
import { ADDRESS_LISTS_FLAG, AddressLists, createAddressListMetrics } from '../modules/address-lists/address-lists.ts'
import { withAddresses } from '../modules/address-lists/came-from.ts'
import { Installation } from '../modules/installation/installation.ts'
import { createRunnerCalls, type RunnerCalls } from '../modules/runners/call-runner.ts'
import { ThreadCopies } from '../modules/runners/threads/copies.ts'
import { ThreadMachines } from '../modules/runners/threads/machines.ts'
import { unavailableStore } from '../modules/storage/index.ts'
import { createMemoryStore } from '../modules/storage/local-stores.ts'
import type { ObjectStore } from '../modules/storage/object-store.ts'
import type { KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { embedderFor } from '../knowledge/embed/service.ts'
import { transcriberFor, type KnowledgeTranscriber } from '../knowledge/recordings/transcriber.ts'
import { developmentRules, FAKE_SERVICE_FILE_HOSTS, WEAK_SHOP_HOSTS } from '../knowledge/connections/development.ts'
import { madeUpWebhooks } from '../incidents/development.ts'
import type { FetchRules } from '../knowledge/connections/session.ts'
import { AZURE_HOSTS } from '../modules/git/azure-devops/connection.ts'
import type { ConnectionDeps } from '../knowledge/connections/service.ts'
import { createRelayMetrics } from '../relay/metrics.ts'
import { GIT_RELAY_FLAG } from '../relay/git.ts'
import { OWN_MACHINES_FLAG, OwnMachineServices } from '../modules/own-machines/index.ts'
import { RELAY_FLAG, RelayService } from '../relay/service.ts'
import { PRIVATE_NETWORK_FLAG, takenHosts } from '../relay/systems/rules.ts'
import type { ServiceFileRules } from '../studio/ontology/service-file.ts'
import type { TargetReach } from '../security/attack-tests/env.ts'
import { createPackagePlaces, type PackagePlaces } from '../studio/reading/places.ts'
import { RELEASES } from '../studio/releases/list.ts'
import { classesKeeper } from '../studio/classes/measure.ts'
import { hostedHeard } from '../studio/hosted/real/heard.ts'
import type { JudgeEnv } from '../studio/judges/answers.ts'
import { measurementKeeper } from '../studio/judges/measure.ts'
import { judgesPrograms } from '../studio/judges/on.ts'
import { tryKeeper } from '../studio/judges/tries.ts'
import { newsTeller } from '../studio/improve/all/news.ts'
import { groupsKeeper, improveKeeper } from '../studio/improve/told.ts'
import { keepersWithTries } from '../studio/pick-model/keeper.ts'
import { roundKeeper } from '../studio/rounds/told.ts'
import { systemsKeeper } from '../studio/systems/service.ts'
import { tablesKeeper } from '../studio/tables/service.ts'
import { orgRulesHold, studioEnv } from '../studio/env.ts'
import { reportKeeper, runTestsFor } from '../studio/releases/test-runs.ts'
import { STUDIO_FLAG, StudioLinkService } from '../studio/runtimes/link-service.ts'
import { createStudioLinkMetrics } from '../studio/runtimes/metrics.ts'
import { contentRulesForRuntimes } from '../studio/content-rules/for-runtimes.ts'
import { mailDesignsForRuntimes } from '../studio/mail-designs/for-runtimes.ts'
import { rulesForRuntimes } from '../studio/units/for-runtimes.ts'
import { limitDesk } from '../studio/units/limit-desk.ts'
import type { ConnectorRegistry } from '../knowledge/connectors/connector.ts'
import { connectorsFor } from '../knowledge/connectors/registry.ts'
import type { MeaningFinder } from '@nexgile/agent-runtime/content-checks/alone'
import { extractorFor, type KnowledgeExtractor } from '../knowledge/extractor.ts'
import { fileLimit, longFilesOf } from '../knowledge/long-files.ts'
import { useCopiesSwitch } from '../knowledge/copies/switch.ts'
import { createOriginals, type Originals } from '../knowledge/originals.ts'
import { askingDb, type AskReaders } from '../knowledge/readers/fresh.ts'
import { readersAsker } from '../knowledge/readers/now.ts'
import { useRemovalsSwitch } from '../knowledge/removal/switch.ts'
import { useLeftOutSwitch } from '../knowledge/left-out/leave-out.ts'
import { useStatesSwitch } from '../knowledge/states/switch.ts'
import { useTrustSwitch } from '../knowledge/trust/switch.ts'
import { useLabelsSwitch } from '../knowledge/labels/switch.ts'
import { useOutlineSwitch } from '../knowledge/outline/switch.ts'
import { usePassagesSwitch } from '../knowledge/passages/switch.ts'
import { useCareSwitch } from '../knowledge/connections/access.ts'
import { useOwnersSwitch } from '../knowledge/owners/switch.ts'
import { useCompanyReadersSwitch } from '../knowledge/readers/switch.ts'
import { useValiditySwitch } from '../knowledge/validity/switch.ts'
import { useWithdrawalsSwitch } from '../knowledge/withdrawals/switch.ts'
import { FULL_DEPTH_FLAG, useFullDepthSwitch } from '../specs/full-depth.ts'
import { useShownSourcesSwitch, useSourceChangesSwitch } from '../specs/source-changes/switch.ts'
import { commentsOnOf } from '../trackers/comments.ts'
import { useTicketSourcesSwitch } from '../trackers/quotes.ts'
import { usePersonalDataSwitch } from '../knowledge/personal-data/policy.ts'
import { createObjectsService, type ObjectsService } from '../modules/storage/objects-service.ts'
import { FileLinks, FileSeals } from '../modules/storage/sealed.ts'
import { HeldCustomerKeys } from '../modules/customer-keys/held.ts'
import { CUSTOMER_KEYS_FLAG } from '../modules/customer-keys/switch.ts'
import type { MoveEnv } from '../modules/customer-keys/move.ts'
import { createDeletionHooks, type DeletionHooks } from '../modules/storage/deletion.ts'
import { createNotifier, type Notifier } from '../notifications/notify.ts'
import { createPushServices, type PushServices } from '../notifications/push/index.ts'
import { createEmailProvider, type EmailProvider } from '../notifications/email/provider.ts'
import { createNotificationMetrics, type NotificationMetrics } from '../notifications/metrics.ts'
import { Inbox } from '../notifications/inbox.ts'
import { OBJECT_CLASSES } from '../modules/storage/classes.ts'
import { olderFilesOff, withKnowledgeLimits } from '../knowledge/object-class.ts'
import { IDENTITY_FLAG, useIdentitySwitch } from '../modules/cloud-sign-ins/switch.ts'
import { PERSONAL_SECRETS_FLAG, usePersonalSecretsSwitch } from '../modules/personal-secrets/switch.ts'
import { MESSAGE_RULES_FLAG, useMessageRulesSwitch } from '../modules/message-rules/switch.ts'
import { PLUGIN_RULES_FLAG, usePluginRulesSwitch } from '../modules/org-plugins/switch.ts'
import { RULE_SETS_FLAG, useRuleSetsSwitch } from '../modules/rule-sets/switch.ts'
import { useBudgets } from '../modules/usage/budget-gate.ts'
import { BUDGETS_FLAG } from '../modules/usage/budgets.ts'
import { withBudgets } from '../modules/usage/runner-spending.ts'
import { createUsageServices, type UsageServices } from '../modules/usage/index.ts'
import { createLegalGate, type LegalGate } from '../legal/acceptance.ts'
import { createBillingServices, type BillingServices } from '../modules/billing/service.ts'
import { NotificationStreams } from '../notifications/stream.ts'
import { notifyWorkspaceFailed } from '../notifications/producers.ts'
import { createStorageMetrics, instrumentStore } from '../modules/storage/metrics.ts'
import { anonymousAuthenticator, type Authenticator } from './middleware/authenticate.ts'
import { createApiTokenAuth, createApiTokenMetrics, withApiTokens, type ApiTokenAuth } from '../modules/api-tokens/auth.ts'
import { cookieNames } from '../modules/identity/cookie.ts'
import { refuseAllCsrfVerifier, type CsrfVerifier } from './middleware/csrf.ts'
import { MemoryIdempotencyStore, type IdempotencyStore } from './middleware/idempotency.ts'
import { MemoryRateLimitStore, scaledRateLimitStore, type RateLimitStore } from './middleware/rate-limit.ts'
import { CHAT_PROGRAM_KINDS, type ChatProgramKind } from '../cowork/chat/kinds.ts'
import { DEV_RECOMMENDED_DIR, devRecommendedCatalogue } from '../automations/dev-recommended.ts'
import { SHIPPED_CATALOGUE, type RecommendedCatalogue } from '../automations/recommended-catalogue.ts'
import { containersOffer } from '../containers/index.ts'
import { phonesOffer } from '../phones/index.ts'
import { diskChooser } from '../environments/choose.ts'
import { ENVIRONMENTS_FLAG } from '../environments/env.ts'

export interface AppDeps {
  config: PlatformConfig
  logger: Logger
  metrics: HttpMetrics
  tracer: Tracer
  /** Unexpected exceptions to the error tracker (OPS-04 step 7); captures nothing without SENTRY_DSN. */
  errorReporter: ErrorReporter
  rateLimitStore: RateLimitStore
  /** Stored answers of create requests sent with an Idempotency-Key (PLT-13); PostgreSQL in main.ts. */
  idempotency: IdempotencyStore
  authenticator: Authenticator
  csrfVerifier: CsrfVerifier
  /** The binder's hook: `authz.denied` and route-level audit actions (`auditSinkHook` in main.ts; log-only by default). */
  audit: AuditHook
  /** PLT-10's `AuditSink`: every module writes its audit events through it, in its own transaction. */
  auditSink: AuditSink
  readiness: ReadinessRegistry
  lifecycle: Lifecycle
  /** The database (PLT-02). Tests without PostgreSQL pass the fake of test/helpers/fake-db.ts. */
  db: Db
  /** The clock of sessions, sign-in attempts and recent sign-in checks (a fake one in tests). Epoch milliseconds. */
  now: () => number
  /** Who people are (PLT-03); null when PLATFORM_OIDC_CLIENT_ID is not set (development and test only). */
  identityProvider: IdentityProvider | null
  /**
   * The permission check of organisation routes (PLT-04): `dbAuthorizer(db)`, which counts
   * `authz_decisions_total`. Unit tests without PostgreSQL pass one over an in-memory membership set.
   */
  authorizer: Authorizer
  /** SEE-5: on which days a member was here last (docs/agents/members.md). */
  memberDays: MemberDays
  /** CTL-4: from which addresses each organisation is reached. The authorizer asks it; whatever stays open asks it again (modules/address-lists). */
  addressLists: AddressLists
  /** CTL-10: an installation for one organisation: what may go out of it, and its versions (modules/installation). */
  installation: Installation
  /** CTL-9: the organisations' own keys, what looks after them and what changes an organisation over. */
  customerKeys: MoveEnv
  /** LST-3: the event streams that end once their caller has to sign in through the organisation (modules/sso/open-streams.ts). */
  openStreams: OpenStreams
  /**
   * Secrets and keys (PLT-09): the key provider, organisation data keys, the secrets service, runner protector keys
   * and the platform's signing keys, over `db` and `now`.
   */
  keys: KeyServices
  /**
   * Git hosting (PLT-05): the GitHub client, App JWT, installation tokens, bot identity, the Git event bus and the
   * job queue the module enqueues on.
   */
  git: GitServices
  /** PRQ-6: people's own accounts at Git servers, for commits in their name (modules/git/person/). */
  personGit: PersonGit
  /** CTL-5: which repositories a person may read (modules/repository-rights/). */
  rights: RepositoryRights
  /** PRQ-7: the keys that sign commits. */
  commitSigning: CommitSigning
  /** CTL-7: sources that people sign in to with their own account. */
  personSources: PersonSources
  /** SHW-9: sign-ins of the browser for the whole organisation. */
  browserSignIns: BrowserSignIns
  /**
   * Workspaces and runners (PLT-07): the runner provider of RUNNER_PROVIDER (none in staging and production until one
   * is set), the reconciler and `ensureRunning`.
   */
  runners: RunnerServices
  /**
   * The runner control channel (PLT-15): the authenticator of the `auth: 'runner'` routes, register, refresh,
   * heartbeats, and `runnerBusy` for PLT-07's idle stop.
   */
  runnerControl: RunnerControl
  /**
   * Platform services calling a workspace's runner (PLT-15 step 8): `callRunner` and `subscribeRunner`, refused
   * outside the service's `PLATFORM_SERVICES` entry, with a platform-call token per connection.
   */
  runnerCalls: RunnerCalls
  /** The machines of threads (MCH-1), and the copies of a workspace's disk that they begin with. */
  threadMachines: ThreadMachines
  threadCopies: ThreadCopies
  /**
   * Object storage (PLT-17): the store of `config.storage` in the process (`createObjectStore`); unit tests get an
   * in-memory store. Modules use it through `ObjectsService`, never directly.
   */
  objectStore: ObjectStore
  /** Stored objects (PLT-17): uploads, downloads, the quota, over `objectStore` and `db`. */
  objects: ObjectsService
  /** MCH-9: the machines that organisations connect themselves. */
  ownMachines: OwnMachineServices
  /** WIS-1: questions to the code of an organisation without a workspace. */
  hostedCode: HostedCodeSearch
  /** CLI-7: the computers of people that let the cloud use a folder, and the lines that they open to this copy. */
  computers: Computers
  /** CLI-4: SSH into workspaces, and their ports, from people's own computers. */
  tunnels: Tunnels
  /** SRC-10: the relays in the customers' networks. */
  relays: RelayService
  /** DOR-2: the calls that wait for the next change of a thread. */
  threadFollowers: ThreadFollowers
  /** The same for the pages of shared chats (SHW-4, cowork/shares/). */
  sharedChatFollowers: ThreadFollowers
  /** Studio's requests that read whole packages wait here, so that they never hold every connection to the database (#1544). */
  packagePlaces: PackagePlaces
  /** STU-12: the Runtimes in the customers' networks that are connected with Studio. */
  studioLink: StudioLinkService
  /** Instead of the configured converter, for what the routes read from a file themselves (DSI-6, DRD-8, DRD-13): tests. */
  knowledgeExtractor?: KnowledgeExtractor
  /** Instead of the small models of the content checks in a process of their own (SAF-2): tests. */
  meaningFinder?: MeaningFinder
  /** SRC-5: the connectors of document systems, which the sync jobs and JSY-5's lists of versions share. */
  knowledgeConnectors: ConnectorRegistry
  /** SRC-11: reads the files that stay at their source (knowledge/originals.ts). */
  originals: Originals
  /** DRD-14: where recorded meetings are written down; asked whether it can before one is taken. */
  knowledgeTranscriber: KnowledgeTranscriber
  /** LNG-1: vectors of passages and questions for the search by meaning; null where no model is configured. */
  embedder: KnowledgeEmbedder | null
  /**
   * Feature flags and kill switches (OPS-16): `isEnabled(key, { orgId, userId })` from rules read every 10 s
   * (`start()` in main.ts). Without a database the definitions' defaults apply.
   */
  flags: FlagService
  /** Notifications (PLT-12): what every product calls, in the transaction of its event. */
  notifier: Notifier
  /** EVR-1: messages on phones and computers while the app is closed. */
  push: PushServices
  /** Where the `email.send` job hands each email (PLT-12; `PLATFORM_EMAIL_PROVIDER`). */
  emailProvider: EmailProvider
  /** Notification and email metrics (PLT-12 step 16). */
  notificationMetrics: NotificationMetrics
  /** The open `me.notifications.stream` connections of this instance and their listener (PLT-12 step 12). */
  notificationStreams: NotificationStreams
  /** OPS-06's replica of the objects bucket, where deletions are repeated; null when none is configured. */
  objectReplica: ObjectStore | null
  /** What OPS-07 calls to delete an organisation's, a workspace's or a person's objects with every version. */
  storageDeletion: DeletionHooks
  /** Usage metering, plans and quotas (PLT-11). */
  usage: UsageServices
  /**
   * PLT-14's bearer tokens: `authenticateApiToken(token, { ip })` for callers outside the route binder (HND-04's
   * `/mcp`); every route already gets it, because `authenticator` is wrapped with it.
   */
  apiTokens: ApiTokenAuth
  /**
   * Billing (PLT-16): the provider of PLATFORM_BILLING_PROVIDER (`none` or `fake`), webhooks, the mapping of
   * subscriptions onto plans and the grace period.
   */
  billing: BillingServices
  /**
   * GitLab and generic connections (PLT-06): their tokens encrypted with the organisation's data key, validation
   * through `safeFetch` with PLATFORM_ALLOW_PRIVATE_GIT_HOSTS, `git_token_validations_total`.
   */
  gitTokens: GitTokenDeps
  /**
   * Connections to document systems (SRC-2): their credentials encrypted with the organisation's data key, their calls
   * through `safeFetch` with the hosts of each kind. Tests pass `fetchRules` of a fake network.
   */
  knowledgeConnections: ConnectionDeps
  /** How Studio reads the file of a service at an address (CNX-12), beside the rules of `safeFetch`. Tests have a network of their own. */
  serviceFiles: ServiceFileRules
  /** How the message about an incident reaches the address that a team gave (AUT-6), beside the rules of `safeFetch`. Tests have a network of their own. */
  incidentWebhooks: FetchRules
  /** How attack tests resolve and reach a target's network (SCN-6), beside the rules of `safeFetch`. Left unset for the real network; tests have a network of their own. */
  attackTestReach?: Partial<TargetReach>
  /** How an attack test calls its target (SCN-6), beside the rules of `safeFetch`: on a developer's machine the made-up shops answer. Left unset for the real network. */
  attackTestRules?: Pick<FetchRules, 'resolve' | 'fetch'>
  /**
   * Single sign-on (PLT-18): the DNS resolver of PLATFORM_SSO_DNS_RESOLVER that verifies domains (tests pass their
   * own), the `sso_*` metrics, and the organisation providers' clients and outbound rules (tests replace the latter).
   */
  sso: SsoServices
  /**
   * The OAuth authorization server (HND-06): its `oauth_*` metrics and `verifier.verifyAccessToken(raw, resource)`,
   * the only way other modules (HND-01's `/mcp`) read OAuth tokens; every route already gets `oauth` principals,
   * because `authenticator` is wrapped with it.
   */
  oauth: { metrics: OAuthMetrics; verifier: OAuthVerifier }
  /**
   * The legal documents (OPS-14): `requireLegalAcceptance` asks it on every route a person calls (the binder) and on
   * the gateway upgrade; legal.required and legal.accept answer with its versions. test/helpers/test-app.ts passes
   * `ALLOW_ALL_LEGAL_GATE` unless a test asks for the real one.
   */
  legal: LegalGate
  /**
   * AUTO-2: the Recommended automations the API offers (the entries the app ships, and which of their skills ship);
   * integration tests pass a catalogue of fixture entries. In development (AUTO-2.2) the entries of the JSON files in
   * `infra/.data/dev-recommended-automations/` are offered too (automations/dev-recommended.ts).
   */
  recommendedAutomations: RecommendedCatalogue
  /** DOR-4: the chat programs that can be connected; tests pass a made-up one. */
  chatProgramKinds: readonly ChatProgramKind[]
}

/** The error reporter SENTRY_DSN asks for; a DSN that cannot be used is logged, and nothing is reported then. */
function errorReporterFor(config: PlatformConfig, logger: Logger): ErrorReporter {
  const { reporter, problem } = createErrorReporter({
    serviceName: config.otelServiceName,
    version: config.version,
    env: config.env,
    onProblem: (reason, detail) => logger.warn('An error report was not sent', { event: 'error_report_failed', reason, ...(detail ? { detail } : {}) }),
  })
  if (problem) logger.error('Error reports are off: the error tracker is misconfigured', { event: 'error_tracking_misconfigured', reason: problem })
  else if (reporter !== NO_ERROR_REPORTER) logger.info('Unexpected exceptions go to the error tracker', { event: 'error_tracking_on' })
  return reporter
}

export function createDeps(config: PlatformConfig, logger: Logger, overrides: Partial<AppDeps> = {}): AppDeps {
  const metrics = overrides.metrics ?? createHttpMetrics()
  const ownDb = overrides.db ?? notConnectedDb()
  // SRC-6.3: a transaction that comes to a file whose source has to be asked first who may open it runs again after that
  let askReaders: AskReaders = async () => undefined
  const db = askingDb(ownDb, (...asked) => askReaders(...asked))
  const auditSink = overrides.auditSink ?? createAuditSink({ db, env: config.env, registry: metrics.registry, logger })
  const now = overrides.now ?? Date.now
  // CTL-9: an organisation's data keys can lie under a key of its own, in its own cloud account
  const ownKeysWith = (identity: KeyServices['identity']) => new HeldCustomerKeys({ config, identity, logger, now })
  const keys = overrides.keys ?? createKeyServices({ config, db, logger, metrics, now, audit: auditSink, customers: ownKeysWith })
  const flags =
    overrides.flags ??
    new FlagService({
      env: config.env,
      source: dbFlagSource(db),
      logger,
      evaluations: metrics.flagEvaluations,
      refreshFailures: metrics.flagRefreshFailures,
      killSwitchChanges: metrics.flagKillSwitchChanges,
      now,
    })
  // DSI-6: every way in asks this one switch whether to look for personal data
  usePersonalDataSwitch((orgId) => flags.isEnabled('specs.personal_data', { orgId }))
  useCopiesSwitch((orgId) => flags.isEnabled('specs.knowledge_copies', { orgId }))
  useRemovalsSwitch((orgId) => flags.isEnabled('specs.knowledge_removals', { orgId }))
  useStatesSwitch((orgId) => flags.isEnabled('specs.knowledge_states', { orgId }))
  useTrustSwitch((orgId) => flags.isEnabled('specs.knowledge_trust', { orgId }))
  useFullDepthSwitch((orgId) => flags.isEnabled(FULL_DEPTH_FLAG, { orgId }))
  useLabelsSwitch((orgId) => flags.isEnabled('specs.knowledge_labels', { orgId }))
  useLeftOutSwitch((orgId) => flags.isEnabled('specs.knowledge_left_out', { orgId }))
  useOutlineSwitch({ outlines: (orgId) => flags.isEnabled('specs.knowledge_outline', { orgId }), chapters: (orgId) => flags.isEnabled('specs.knowledge_chapters', { orgId }) })
  useRepositoryRightsSwitch((orgId) => flags.isEnabled(REPOSITORY_RIGHTS_FLAG, { orgId }))
  useOwnRolesSwitch((orgId) => flags.isEnabled(OWN_ROLES_FLAG, { orgId }))
  useRuleSetsSwitch((orgId) => flags.isEnabled(RULE_SETS_FLAG, { orgId }))
  useIdentitySwitch((orgId) => flags.isEnabled(IDENTITY_FLAG, { orgId }))
  usePersonalSecretsSwitch((orgId) => flags.isEnabled(PERSONAL_SECRETS_FLAG, { orgId }))
  useMessageRulesSwitch((orgId) => flags.isEnabled(MESSAGE_RULES_FLAG, { orgId }))
  usePluginRulesSwitch((orgId) => flags.isEnabled(PLUGIN_RULES_FLAG, { orgId }))
  useAreasSwitch((orgId, userId) => flags.isEnabled('specs.areas', { orgId, userId }))
  usePassagesSwitch((orgId) => flags.isEnabled('specs.knowledge_passages', { orgId }))
  useWithdrawalsSwitch((orgId) => flags.isEnabled('specs.knowledge_withdrawals', { orgId }))
  useValiditySwitch((orgId) => flags.isEnabled('specs.knowledge_validity', { orgId }), now)
  useOwnersSwitch((orgId) => flags.isEnabled('specs.knowledge_owners', { orgId }))
  useCompanyReadersSwitch((orgId) => flags.isEnabled('specs.knowledge_company_readers', { orgId }))
  useCareSwitch((orgId) => flags.isEnabled('specs.knowledge_connection_care', { orgId }))
  useSourceChangesSwitch((orgId) => flags.isEnabled('specs.source_changes', { orgId }))
  useTicketSourcesSwitch(commentsOnOf({ flags }))
  useShownSourcesSwitch((orgId) => ({
    sources: flags.isEnabled('specs.requirement_sources', { orgId }),
    code: flags.isEnabled('specs.rule_evidence', { orgId }),
    frames: flags.isEnabled('specs.figma_frames', { orgId }),
    configRows: flags.isEnabled('specs.config_tables', { orgId }),
    measurements: flags.isEnabled('specs.measurements', { orgId }),
    shared: flags.isEnabled('specs.shared_requirements', { orgId }),
    differences: flags.isEnabled('specs.drift_differences', { orgId }),
    twoWays: flags.isEnabled('specs.two_ways', { orgId }),
  }))
  // SEE-5: on which days a member was here last
  const days = overrides.memberDays ?? memberDays({ db, now, logger, isOn: (orgId, userId) => flags.isEnabled('studio.gaps.org', { orgId, userId }) })
  // CTL-4: from which addresses an organisation is reached. A list counts while an organisation that turned the part off itself has one
  const addressLists =
    overrides.addressLists ??
    new AddressLists({ db: ownDb, now, logger, isOn: (orgId) => flags.holds(ADDRESS_LISTS_FLAG, { orgId }), isSure: () => flags.state.loadedAt !== null, refusals: createAddressListMetrics(metrics.registry) })
  const authorizer =
    overrides.authorizer ??
    dbAuthorizer(db, {
      onDecision: (action, decision) => metrics.authzDecisions.inc({ action, allowed: String(decision.allow) }),
      ssoEnforcementOff: config.sso.enforcementOff,
      // SGN-2: whether guests are let in at all, and the audit row of what they read
      guestsOn: (orgId, userId) => flags.isEnabled('specs.guests', { orgId, userId }),
      // SGN-10: and with a role on a whole project
      projectGuestsOn: (orgId, userId) => flags.isEnabled('specs.project_guests', { orgId, userId }),
      onGuest: guestVisits({ db, now, audit: auditSink }),
      onMember: days.see,
      addresses: addressLists,
    })
  // PLT-12: every product notifies through this, in the transaction of its event.
  const notificationMetrics = overrides.notificationMetrics ?? createNotificationMetrics(metrics.registry)
  const push = overrides.push ?? createPushServices({ config, db, keys: keys.provider, authorizer, flags, addressLists, logger, registry: metrics.registry, now })
  const notifier =
    overrides.notifier ?? createNotifier({ authorizer, encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), now, created: notificationMetrics.created, push: push.queue })
  const rateLimitStore = scaledRateLimitStore(overrides.rateLimitStore ?? new MemoryRateLimitStore(), config.rateLimitFactor ?? 1)
  // PLT-14: bearer tokens on `session_or_token` routes, in front of whatever authenticates sessions (PLT-03).
  const apiTokenDeps = {
    db,
    now,
    log: logger,
    metrics: createApiTokenMetrics(metrics.registry),
    rateLimitStore,
    auditSink,
    sessionCookie: cookieNames(config).session,
  }
  const apiTokens = overrides.apiTokens ?? createApiTokenAuth(apiTokenDeps)
  // HND-06: OAuth access tokens on `oauth` and `session_or_token` routes, in front of API tokens.
  const oauthMetrics = overrides.oauth?.metrics ?? createOAuthMetrics(metrics.registry)
  const oauth = overrides.oauth ?? { metrics: oauthMetrics, verifier: createOAuthVerifier({ db, now, publicUrl: config.publicUrl, metrics: oauthMetrics, log: logger }) }
  const usage = overrides.usage ?? createUsageServices({ config, db, auditSink, rateLimitStore, registry: metrics.registry, logger, notifier, now, budgetsOn: (orgId) => flags.isEnabled(BUDGETS_FLAG, { orgId }) })
  useBudgets(usage.budgets)
  const billing = overrides.billing ?? createBillingServices({ config, db, auditSink, notifier, rateLimitStore, registry: metrics.registry, logger, now })
  // SRC-10: what the customers' relays read for us. They are asked with our own database: a sync waits for them, and no person
  const relays =
    overrides.relays ??
    new RelayService({
      db: ownDb,
      auditSink,
      logger,
      encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext),
      decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
      objects: () => objects,
      now,
      enabled: (orgId) => flags.isEnabled(RELAY_FLAG, { orgId }) && flags.isEnabled('specs.knowledge_connections', { orgId }),
      gitEnabled: (orgId) => flags.isEnabled(GIT_RELAY_FLAG, { orgId }),
      // the list of repositories, or whether the server takes the relay's credential, is another one now
      onGitServers: async (tx, installationIds) => {
        for (const id of installationIds) {
          await enqueueTokenSync(git.queue, tx, id, `relay:${now()}`)
          await enqueueTokenValidation(git.queue, tx, id, `relay:${now()}`)
        }
      },
      systems: {
        enabled: (orgId) => flags.isEnabled(PRIVATE_NETWORK_FLAG, { orgId }),
        isTaken: takenHosts(config),
        rateLimitStore,
        metrics: createRelayMetrics(metrics.registry).systems,
      },
      metrics: createRelayMetrics(metrics.registry),
    })
  const packagePlaces = overrides.packagePlaces ?? createPackagePlaces({ connections: config.database.poolMax })
  const rulesOfUnits = rulesForRuntimes(orgRulesHold(flags))
  const judgeEnv: JudgeEnv = {
    ...studioEnv({ auditSink, db: ownDb, flags, now }),
    encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
  }
  const studioLink =
    overrides.studioLink ??
    new StudioLinkService({
      db: ownDb,
      auditSink,
      logger,
      encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext),
      decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
      now,
      enabled: (orgId) => flags.isEnabled(STUDIO_FLAG, { orgId }),
      testsWanted: (orgId) => 
        flags.isEnabled('studio.gaps.cnx', { orgId })
          ? (tx, runtimeId, wanted) => runTestsFor({ audit: auditSink, now, encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value), triesPrograms: (org) => judgesPrograms(flags, { orgId: org }) }, tx, runtimeId, wanted)
          : null,
      takesCases: (orgId) => flags.isEnabled('studio.gaps.qua', { orgId }),
      takesSources: (orgId) => flags.isEnabled('cloud.company_map', { orgId }),
      releases: RELEASES,
      rules: rulesOfUnits, limits: limitDesk(rulesOfUnits),
      ...(config.hosted && { hosted: hostedHeard(createJobQueue(db)) }),
      contentRules: contentRulesForRuntimes({ decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value), isOn: (orgId) => flags.isEnabled('studio.gaps.saf', { orgId }) }),
      mailDesigns: mailDesignsForRuntimes({ isOn: (orgId) => flags.isEnabled('studio.gaps.flw', { orgId }) }),
      places: packagePlaces,
      objects: () => objects,
      keepers: {
        ...keepersWithTries({ now }, {
          tests: reportKeeper(judgeEnv),
          judge: tryKeeper(judgeEnv, measurementKeeper(judgeEnv)),
        }),
        simulate: roundKeeper,
        groups: groupsKeeper({
          now, encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
          tellNews: newsTeller({ notifier, enabled: (orgId) => flags.isEnabled('studio.enabled', { orgId }) && flags.isEnabled('studio.gaps.qua', { orgId }) }),
        }),
        improve: improveKeeper({ now, encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value) }),
        classify: classesKeeper({
          ...studioEnv({ auditSink, db: ownDb, flags, now }),
          encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
        }),
        fields: systemsKeeper({ decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value) }),
        tables: tablesKeeper({
          ...studioEnv({ auditSink, db: ownDb, flags, now }),
          encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
        }),
      },
      metrics: createStudioLinkMetrics(metrics.registry),
    })
  const knowledgeConnections: ConnectionDeps = overrides.knowledgeConnections ?? {
    relays,
    db,
    auditSink,
    logger,
    encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext),
    decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
    version: config.version,
    now,
    enabled: (orgId) => flags.isEnabled('specs.knowledge_connections', { orgId }),
    systems: (orgId) => flags.isEnabled('specs.connected_systems', { orgId }),
    linear: (orgId) => flags.isEnabled('cloud.ticket_agents', { orgId }),
    meetings: (orgId, kind) => (kind ? flags.isPlaceOn('specs.arriving_meetings', kind, { orgId }) : flags.isEnabled('specs.arriving_meetings', { orgId })),
    signIn: { redirect: `${config.publicUrl}${SYSTEM_CALLBACK_PATH}`, development: config.knowledge.connectionsFakeUrl ?? undefined },
    ...(config.knowledge.connectionsFakeUrl ? { fetchRules: developmentRules(config.knowledge.connectionsFakeUrl) } : {}),
    ...(config.gitHosts.azureDevOpsFakeUrl ? { azureFetchRules: developmentRules([{ url: config.gitHosts.azureDevOpsFakeUrl, hosts: AZURE_HOSTS }]) } : {}),
  }
  const knowledgeConnectors = overrides.knowledgeConnectors ?? connectorsFor(knowledgeConnections)
  askReaders = readersAsker({ db: ownDb, connectors: knowledgeConnectors, enabled: (orgId) => flags.isEnabled('specs.knowledge_source_permissions', { orgId }), now, logger })
  // MCH-9: a machine's connection, and what a person does with one. The rows of a connection are read with our own database: nobody is signed in there
  const ownMachines =
    overrides.ownMachines ??
    new OwnMachineServices({
      config,
      db: ownDb,
      auditSink,
      notifier,
      logger,
      keys,
      rateLimitStore,
      registry: metrics.registry,
      now,
      enabled: (orgId) => flags.isEnabled(OWN_MACHINES_FLAG, { orgId }),
    })
  const runners =
    overrides.runners ??
    createRunnerServices({
      quota: usage.runnerQuota,
      config,
      db,
      logger,
      metrics,
      auditSink,
      keys,
      now,
      inProcess: config.roles.has('worker'),
      flags,
      machines: ownMachines.runners,
      onWorkspaceFailed: (tx, ws, reason, at) => notifyWorkspaceFailed(notifier, tx, ws, reason, at).then(() => undefined),
      chooseDisk: diskChooser((orgId) => flags.isEnabled(ENVIRONMENTS_FLAG, { orgId })),
    })
  ownMachines.hasCloud = () => runners.provider !== null || !!config.runners.sharedFly
  ownMachines.cloudFor = async (tx) => (runners.provider ? { card: (await runners.quota.classes(tx)).includes('gpu') ? runners.cardOfCloud(tx.orgId) : null } : null)
  const git = overrides.git ?? createGitServices({ config, db, logger, metrics, auditSink, now: overrides.now ?? Date.now })
  // Unit tests in development and test get an in-memory store; elsewhere the process passes the real one. Every call
  // is timed and failures counted (storage_operation_seconds, storage_errors_total).
  const storageMetrics = createStorageMetrics(metrics.registry)
  let reader: KnowledgeExtractor | null = null
  const knowledgeReader = () => (reader ??= extractorFor(config.knowledge))
  const objectStore = instrumentStore(
    overrides.objectStore ?? (config.env === 'development' || config.env === 'test' ? createMemoryStore({ baseUrl: config.publicUrl, now }) : unavailableStore()),
    { metrics: storageMetrics, log: logger, bucketNames: config.storage.buckets },
  )
  const objectReplica = overrides.objectReplica !== undefined ? overrides.objectReplica : null
  const longFiles = longFilesOf({ config, flags })
  const objects =
    overrides.objects ??
    createObjectsService({
      db,
      store: objectStore,
      env: config.env,
      // SAG-02, DRD-12: the knowledge class takes its size limits from the configuration
      classes: withKnowledgeLimits(
        OBJECT_CLASSES,
        config.knowledge,
        // DRD-11: 415 for old Office files and saved emails while they are switched off, or LibreOffice is missing
        olderFilesOff({ enabled: (orgId) => flags.isEnabled('specs.knowledge_old_files', { orgId }), extractor: () => overrides.knowledgeExtractor ?? knowledgeReader() }),
        (orgId, contentType) => fileLimit({ config: config.knowledge, long: longFiles }, orgId, contentType),
      ),
      queue: createJobQueue(db),
      defaultBytesMax: config.storage.defaultBytesMax,
      // PLT-11: the plan's storage.bytes.max
      quota: usage.quotas.storagePolicy(OBJECT_CLASSES),
      mostLinkSeconds: (orgId) => addressLists.mostLinkSeconds(orgId),
      seals: { files: new FileSeals(keys.keyring), links: new FileLinks(keys, config.publicUrl, now) },
      auditSink,
      now,
      log: logger,
      metrics: storageMetrics,
    })
  const customerKeys: MoveEnv = overrides.customerKeys ?? {
    db, audit: auditSink, notifier, queue: createJobQueue(db), logger, now, runners, config, objects,
    isOffered: (orgId) => flags.isEnabled(CUSTOMER_KEYS_FLAG, { orgId }),
    keyring: keys.keyring,
    held: keys.keyring.customers instanceof HeldCustomerKeys ? keys.keyring.customers : ownKeysWith(keys.identity),
  }
  const gitTokens = overrides.gitTokens ?? createGitTokenDeps({ db, config, auditSink, logger, keys, registry: metrics.registry, notifier, now, azureEnabled: (orgId) => flags.isEnabled('cloud.azure_devops', { orgId }), bitbucketEnabled: (orgId) => flags.isEnabled('cloud.bitbucket', { orgId }), relay: relays.git })
  const embedder = overrides.embedder !== undefined ? overrides.embedder : embedderFor(config.knowledge)
  const storageDeletion = overrides.storageDeletion ?? createDeletionHooks({ db, store: objectStore, replica: objectReplica, classes: objects.classes, auditSink, log: logger })
  const originals =
    overrides.originals ??
    createOriginals({
      objects,
      connectors: knowledgeConnectors,
      extractor: () => overrides.knowledgeExtractor ?? knowledgeReader(),
      enabled: (orgId) => flags.isEnabled('specs.knowledge_sync', { orgId }),
      now,
      logger,
    })
  const personGit =
    overrides.personGit ??
    new PersonGit({ db, git, tokens: gitTokens, publicUrl: config.publicUrl, auditSink, flags, notifier, encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value), logger, now })
  const rights = overrides.rights ?? new RepositoryRights({ db, git, tokens: gitTokens, people: personGit, auditSink, logger, now })
  // whatever has the Git services asks the same place (repository-rights/person-access.ts)
  git.rights = rights
  const commitSigning =
    overrides.commitSigning ??
    new CommitSigning({ people: personGit, flags, auditSink, encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value), now })
  const personSources =
    overrides.personSources ??
    new PersonSources({
      db, auditSink, flags, publicUrl: config.publicUrl, callbackPath: SOURCE_CALLBACK_PATH, logger, now,
      encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext),
      decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
      builtIn: builtInClients(config.platformSecrets),
      rules: config.sourcesFakeUrl ? madeUpAt(config.sourcesFakeUrl) : inTheInternet,
    })
  const browserSignIns =
    overrides.browserSignIns ??
    new BrowserSignIns({
      db, auditSink, flags, logger, notifier, now,
      encryptForOrg: (tx, c, plaintext) => keys.encryptForOrg(tx, c, plaintext),
      decryptForOrg: (tx, c, value) => keys.decryptForOrg(tx, c, value),
    })
  const runnerCalls = withBudgets(
    overrides.runnerCalls ??
      createRunnerCalls({ runners, sign: (payload, opts) => keys.signWithPlatformKey(payload, opts), issuer: config.publicUrl, tlsCaFile: config.runners.tlsCaFile, dialProxy: config.runners.dialProxy, logger, metrics, now, clock: keys.runnerClock }),
    { db: ownDb, budgets: usage.budgets },
  )
  const lifecycle = overrides.lifecycle ?? new Lifecycle()
  const threadFollowers = overrides.threadFollowers ?? new ThreadFollowers({ db, logger, isDraining: () => lifecycle.draining })
  const sharedChatFollowers = overrides.sharedChatFollowers ?? new ThreadFollowers({ db, logger, isDraining: () => lifecycle.draining, channel: SHARED_CHATS_CHANNEL })
  const threadCopies = overrides.threadCopies ?? new ThreadCopies({ db, queue: runners.queue, runners, callRunner: runnerCalls.callRunner, logger, metrics, now })
  return {
    knowledgeConnectors,
    originals,
    config,
    logger,
    metrics,
    tracer:
      overrides.tracer ??
      createTracer({
        serviceName: config.otelServiceName,
        version: config.version,
        env: config.env,
        onError: (message) => logger.warn('Trace export failed', { event: 'otlp_export_failed', reason: message }),
      }),
    errorReporter: overrides.errorReporter ?? errorReporterFor(config, logger),
    rateLimitStore,
    idempotency: overrides.idempotency ?? new MemoryIdempotencyStore(),
    // HND-04: on /mcp, personal API tokens are checked before HND-06's OAuth tokens (src/mcp/auth.ts)
    // CTL-4: whoever is recognised, from where they came stands beside them
    authenticator: withAddresses(withMcpApiTokens(
      withOAuthTokens(withApiTokens(overrides.authenticator ?? anonymousAuthenticator, apiTokens, apiTokenDeps), oauth.verifier, {
        rateLimitStore,
        now,
        publicUrl: config.publicUrl,
        sessionCookie: apiTokenDeps.sessionCookie,
        scopesToAskFor: () => {
          const [cowork, map] = [flags.isOpenForAnybody('cloud.start_outside'), mapScopesOpen(flags)]
          return cowork || map.length > 0 ? scopesOf(cowork, map) : null
        },
      }),
      apiTokens,
      {
        rateLimitStore,
        now,
        publicUrl: config.publicUrl,
        sessionCookie: apiTokenDeps.sessionCookie,
        metrics: createMcpMetrics(metrics.registry),
        startsOutside: (orgId, userId) => flags.isEnabled('cloud.start_outside', { orgId, userId }),
        isMapThere: () => flags.isOpenForAnybody('cloud.company_map'),
        hasMap: (orgId, userId) => flags.isEnabled('cloud.company_map', { orgId, ...(userId !== undefined && { userId }) }),
        apiTokenMetrics: apiTokenDeps.metrics,
      },
    ), config.trustProxyHops),
    addressLists,
    installation: overrides.installation ?? new Installation({ config, db, auditSink, logger, now }),
    customerKeys,
    openStreams: overrides.openStreams ?? new OpenStreams({ db: ownDb, logger, ssoEnforcementOff: config.sso.enforcementOff }),
    csrfVerifier: overrides.csrfVerifier ?? refuseAllCsrfVerifier,
    audit: overrides.audit ?? logAuditHook(logger),
    auditSink,
    readiness: overrides.readiness ?? new ReadinessRegistry(),
    lifecycle,
    ...(overrides.knowledgeExtractor ? { knowledgeExtractor: overrides.knowledgeExtractor } : {}),
    db,
    now: overrides.now ?? Date.now,
    identityProvider: overrides.identityProvider !== undefined ? overrides.identityProvider : identityProviderFor(config.identity, { now: overrides.now ?? Date.now }),
    authorizer,
    memberDays: days,
    notifier,
    push,
    emailProvider: overrides.emailProvider ?? createEmailProvider(config.email, logger),
    notificationMetrics,
    notificationStreams:
      overrides.notificationStreams ?? new NotificationStreams({ db, inbox: new Inbox(db, push.queue), log: logger, metrics: notificationMetrics, max: config.notifications.sseMax }),
    keys,
    git,
    personGit,
    rights,
    commitSigning,
    personSources,
    browserSignIns,
    // A process with the worker role also reconciles the workspaces its API changes, right away.
    runners,
    runnerControl: overrides.runnerControl ?? createRunnerControl({ config, db, logger, metrics, auditSink, systems: () => relays.systems, personSources: () => personSources, browserSignIns: () => browserSignIns, containers: containersOffer(flags), phones: phonesOffer(flags), providerOf: (ws) => runners.providerOf(ws), keys, git: () => git, gitTokens: () => gitTokens, now, notifier, push: push.queue, usageSink: usage.runnerEventSink, budgets: usage.budgets, hostedModel: hostedModelGate({ config, flags }), importsEnabled: (orgId, kind) => flags.isEnabled(kind === 'database' ? 'specs.code_imports' : 'specs.code_uploads', { orgId }) }),
    runnerCalls,
    threadMachines: overrides.threadMachines ?? new ThreadMachines({ db, queue: runners.queue, runners, copies: threadCopies, callRunner: runnerCalls.callRunner, auditSink, logger, now }),
    threadCopies,
    objectStore,
    objects,
    embedder,
    knowledgeTranscriber: overrides.knowledgeTranscriber ?? transcriberFor(config.knowledge),
    flags,
    objectReplica,
    storageDeletion,
    usage,
    apiTokens,
    billing,
    gitTokens,
    knowledgeConnections,
    serviceFiles: overrides.serviceFiles ?? (config.knowledge.connectionsFakeUrl ? developmentRules([{ url: config.knowledge.connectionsFakeUrl, hosts: FAKE_SERVICE_FILE_HOSTS }]) : {}),
    incidentWebhooks: overrides.incidentWebhooks ?? (config.chatProgramsFakeUrl ? madeUpWebhooks(config.chatProgramsFakeUrl) : {}),
    ...(overrides.attackTestReach ? { attackTestReach: overrides.attackTestReach } : {}),
    ...(config.knowledge.connectionsFakeUrl ? { attackTestRules: developmentRules([{ url: config.knowledge.connectionsFakeUrl, hosts: WEAK_SHOP_HOSTS }]) } : {}),
    ...(overrides.attackTestRules ? { attackTestRules: overrides.attackTestRules } : {}),
    relays,
    threadFollowers,
    sharedChatFollowers,
    ownMachines,
    computers:
      overrides.computers ??
      new Computers({ config, db, auditSink, logger, keys, rateLimitStore, registry: metrics.registry, now, enabled: (orgId) => flags.isEnabled(COMPUTERS_FLAG, { orgId }), isOutside: (from, orgId) => addressLists.strangerOutside(from, orgId) }),
    tunnels:
      overrides.tunnels ??
      new Tunnels({ config, db, auditSink, logger, keys, rateLimitStore, runners, registry: metrics.registry, now, enabled: (orgId) => flags.isEnabled(TUNNELS_FLAG, { orgId }), isOutside: (principal, orgId) => addressLists.outside(principal, orgId) }),
    hostedCode: overrides.hostedCode ?? createHostedCodeSearch({ config, db, now, logger, metrics, objects, keys, flags, git }),
    packagePlaces,
    studioLink,
    sso: overrides.sso ?? createSsoServices({ config, registry: metrics.registry }),
    // AUTO-2.2: in development, also the entries of infra/.data/dev-recommended-automations/ (browser tests, trying an entry)
    chatProgramKinds: overrides.chatProgramKinds ?? CHAT_PROGRAM_KINDS,
    recommendedAutomations: overrides.recommendedAutomations ?? (config.env === 'development' ? devRecommendedCatalogue(DEV_RECOMMENDED_DIR, logger) : SHIPPED_CATALOGUE),
    oauth,
    legal: overrides.legal ?? createLegalGate({ db, now }),
  }
}
