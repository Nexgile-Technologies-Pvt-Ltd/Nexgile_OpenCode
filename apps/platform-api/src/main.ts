/**
 * Start platform-api: read the configuration, check and connect the database, start the roles of PLATFORM_ROLE
 * (`api` serves the route table; `worker` runs background jobs; a worker-only process still serves /healthz,
 * /readyz and /metrics), and stop cleanly.
 *
 * Startup with the database (PLT-02): in staging and production the role of DATABASE_URL is checked first (not a
 * superuser, no BYPASSRLS, owns no table); then the pools open, and the service refuses to serve when a migration of
 * this release is not applied ("run bun run db:migrate"). A database migrated by a newer release is accepted.
 * Then the keys (PLT-09): the service refuses to serve when rows use a master key it was not given (naming the key
 * id), creates the first signing key on an empty database, and listens for organisation key rotations.
 * Before all of that, with the Docker runner provider in development, RUN-09's egress gateway is registered
 * (`wireDockerEgress`, providers/docker-egress-wiring.ts); a gateway module that cannot be loaded stops the start.
 *
 * Shutdown (SIGTERM or SIGINT): /readyz answers 503 at once, the listeners stop accepting new connections, running
 * requests get PLATFORM_SHUTDOWN_GRACE_MS, the onShutdown hooks run (the worker finishes its running jobs), the
 * database pools close, then the process exits 0. A second signal exits 1.
 */
import { createObjectStore, createReplicaStore, ObjectStorageUnusableError, registerObjectStorageReadiness, storageState } from './modules/storage/index.ts'
import { checkAddresses, DatabaseAddressError, DbUnavailableError, isBehindPooler, isDbUnavailable, PostgresRateLimitStore, UnsafeDatabaseRoleError, type Db } from '@nexgile/db'
import { takeAwayLeft } from '@nexgile/file-readers/folders'
import { HEALTH_ROUTES, PERSONAL_SECRETS_FLAG, ROUTES, type FlagKey, type RouteTable } from '@nexgile/platform-client'
import { ConfigError, loadConfig, redactedConfig, type PlatformConfig } from './config.ts'
import {
  checkDatabaseRole,
  checkStartupMigrations,
  connectDatabase,
  createDbMetrics,
  createDbObserver,
  MigrationsMissingError,
  registerDatabaseReadiness,
  reportVectorSupport,
  startDbServerSampler,
} from './database.ts'
import { createHandlers } from './handlers.ts'
import { createInternalApp, createPublicApp } from './http/app.ts'
import { splitByListener } from './http/bind-routes.ts'
import { createDeps, type AppDeps } from './http/deps.ts'
import { PostgresIdempotencyStore, requestHashKeys } from './http/middleware/idempotency.ts'
import { registerPlatformJobs } from './jobs/platform-jobs.ts'
import { auditSinkHook } from './audit/route-hook.ts'
import { auditMetricsFor, createAuditSink } from './audit/sink.ts'
import { defaultJobRegistry, type JobRegistry } from './jobs/registry.ts'
import { startWorker, type WorkerHandle } from './jobs/worker.ts'
import { defaultLifecycle } from './lifecycle.ts'
import { defaultReadiness } from './modules/health/readiness.ts'
import { createSessionAuth, startActiveSessionSampler } from './modules/identity/wiring.ts'
import { KeyProviderProbeError, startKeyServices, UnknownMasterKeyError } from './modules/keys/index.ts'
import { registerKeyJobs } from './modules/keys/jobs.ts'
import { registerGitJobs, registerGitOrgHooks } from './modules/git/jobs.ts'
import { registerCommitsSink } from './modules/git/person/commits.ts'
import { registerPersonGitHooks, registerPersonGitJobs } from './modules/git/person/jobs.ts'
import { registerRepositoryRightsJobs } from './modules/repository-rights/jobs.ts'
import { registerCommitSigningJobs } from './modules/git/signing/jobs.ts'
import { registerBrowserSignInHooks } from './modules/browser-sign-ins/hooks.ts'
import { registerBrowserSignInJobs } from './modules/browser-sign-ins/jobs.ts'
import { registerPersonSourceHooks } from './modules/person-sources/hooks.ts'
import { registerSourceSignInsExportPart } from './modules/person-sources/privacy.ts'
import { registerPersonalSecretHooks } from './modules/personal-secrets/hooks.ts'
import { registerOwnSecretsExportPart } from './modules/personal-secrets/privacy.ts'
import { registerAddressListJobs } from './modules/address-lists/jobs.ts'
import { isClosed } from './modules/installation/gate.ts'
import { registerInstallationJobs } from './modules/installation/jobs.ts'
import { registerModelHosts } from './modules/installation/workspaces.ts'
import { registerAddressListsExportPart } from './modules/address-lists/privacy.ts'
import { registerMessageRuleHits } from './modules/message-rules/hits.ts'
import { registerCloudSignInJobs } from './modules/cloud-sign-ins/jobs.ts'
import { registerCustomerKeyJobs } from './modules/customer-keys/jobs.ts'
import { registerMessageRuleJobs } from './modules/message-rules/jobs.ts'
import { registerMessageRulesExportPart } from './modules/message-rules/privacy.ts'
import { orgPluginsEnv } from './modules/org-plugins/handlers.ts'
import { registerOrgPluginJobs } from './modules/org-plugins/jobs.ts'
import { pluginRulesOn } from './modules/org-plugins/switch.ts'
import { registerEditorSettingsExportPart } from './modules/web-editor/index.ts'
import { registerTokenJobs } from './modules/git/token-jobs.ts'
import { registerTokenValidateJobs } from './modules/git/token-validate.ts'
import { registerFlagJobs } from './flags/jobs.ts'
import { createGateway, type Gateway, type GatewayOptions } from './modules/gateway/index.ts'
import { registerInnerSystemsExportPart } from './relay/systems/privacy.ts'
import { relayTunnelRoute, runnerTunnelRoute } from './relay/systems/sockets.ts'
import { registerGatewayJobs } from './modules/gateway/jobs.ts'
import { countWorkspaceConnections } from './modules/gateway/registry.ts'
import { registerDisabledFeaturesSource } from './modules/runners/heartbeat.ts'
import { registerRunnerHooks } from './modules/runners/hooks.ts'
import { registerWorkspaceActivitySource } from './modules/runners/idle.ts'
import { registerRunnerJobs } from './modules/runners/jobs.ts'
import { readBlocklist } from './modules/abuse/blocklist.ts'
import { registerAbuseJobs } from './modules/abuse/jobs.ts'
import { createAbuseMetrics } from './modules/abuse/metrics.ts'
import { createAbuseSource, type AbuseSource } from './modules/abuse/source.ts'
import { DockerEgressWiringError, wireDockerEgress } from './modules/runners/providers/docker-egress-wiring.ts'
import { DockerVolumeSnapshots } from './modules/runners/providers/docker-snapshots.ts'
import type { VolumeSnapshots } from './modules/runners/volume-snapshots.ts'
import { createBackupMetrics, registerBackupJobs } from './backups/volume-snapshots.ts'
import { registerRunnerGitHubWakes } from './modules/runners/watches.ts'
import { registerApprovalReminderJob } from './specs/approval-reminders.ts'
import { caseRemindersEnv, registerThemeCasesJob } from './feedback/case-reminders.ts'
import { openPointsEnv } from './specs/open-points/routes.ts'
import { followOddityPushes, registerOddityPushJob } from './specs/open-points/oddity-follow.ts'
import { openPointRemindersEnv, registerOpenPointsJob } from './specs/open-points/reminders.ts'
import { deputiesNow } from './specs/deputies/store.ts'
import { ODDITIES_FLAG } from './specs/open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from './specs/open-points/service.ts'
import { closingRemindersEnv, registerClosingJob } from './specs/parity/closing/reminders.ts'
import { registerRetirementJob, retirementJobEnv } from './specs/retirement/job.ts'
import { registerStandardsJobs, standardsSweepEnv, startStandards } from './standards/sweep.ts'
import { approvalsEnv, startApprovals } from './specs/approvals.ts'
import { startProjectMembers } from './specs/members.ts'
import { registerSpecsResolvers, specsCheckOf } from './specs/authz.ts'
import { scopeOn } from './specs/scope/flag.ts'
import { registerFindingResolver } from './specs/finding-access.ts'
import { registerWorkItemResolver } from './specs/work-items/records.ts'
import { createAttachmentMetrics, registerAttachmentJobs, registerAttachmentResolver, specAttachmentHooks } from './specs/attachments.ts'
import { registerSpecAttachmentHooks } from './modules/storage/classes.ts'
import { registerSavedViewHooks } from './specs/work-items/views.ts'
import { startDesignDocs } from './specs/design-docs/index.ts'
import { registerLinkCheckJobs } from './specs/design-docs/jobs.ts'
import { codeImportsEnv, comparisonEnv, registerCodeImportJobs, registerComparisonPushes } from './specs/code-imports/routes.ts'
import { platformEnv, registerPlatformUpgradeJobs } from './specs/platform-upgrades/routes.ts'
import { registerCodeImportResolver } from './specs/code-imports/store.ts'
import { registerImportHosts } from './specs/code-imports/workspaces.ts'
import { CODE_RELEASES_FLAG } from './specs/releases/code.ts'
import { registerLinkRecheckJobs, registerLinkRecheckPushes } from './specs/design-docs/push-rechecks.ts'
import { linkCheckEnv, treeReadDeps } from './specs/design-docs/routes.ts'
import { registerTreeReadJobs } from './specs/design-docs/tree-store.ts'
import { registerFeatureRecheckJobs, startRechecks } from './specs/feature-rechecks/index.ts'
import { registerCodeSortsJobs, startCodeSorts } from './specs/code-sorts/index.ts'
import { registerPastWorkJobs, startPastWork } from './specs/past-work/index.ts'
import { registerRuleReasonsJobs, startRuleReasons } from './specs/rule-reasons/index.ts'
import { ruleSamplesEnv } from './specs/rule-samples/routes.ts'
import { registerVerdictFileJobs } from './specs/rule-samples/verdict-files/effects.ts'
import { ruleVerdictsEnv, startRuleVerdicts } from './specs/rule-verdicts/env.ts'
import { startReading } from './specs/recovery/reading.ts'
import { registerRuleVerdictJobs } from './specs/rule-verdicts/take-back.ts'
import { depthCheckEnv, startDepthChecks } from './specs/depth/check-env.ts'
import { registerDepthCheckResolver } from './specs/depth/check-routes.ts'
import { registerDepthCheckJobs } from './specs/depth/check-watch.ts'
import { severalEnvOf, startSeveralAnswers } from './specs/several-answers/env.ts'
import { registerSeveralAnswersJobs } from './specs/several-answers/kind.ts'
import { registerSeveralAnswersResolver } from './specs/several-answers/routes.ts'
import { oldSystemFilesEnv, registerOldSystemFilesJobs } from './specs/old-system-files/env.ts'
import { registerValueChangesJobs, startValueChanges } from './specs/value-changes/env.ts'
import { registerOutsideActionsJobs, startOutsideActions } from './specs/outside-actions/env.ts'
import { registerWordChangesJobs, startWordChanges } from './specs/word-changes/env.ts'
import { registerOldSystemJobs, watchOldSystems } from './specs/old-system/index.ts'
import { registerOldSpecsJobs, startOldSpecs } from './specs/old-specs/index.ts'
import { registerProductForkJobs, startProductForks } from './specs/product-forks/index.ts'
import { registerCompareFeaturesKind, registerComparisonJobs } from './specs/comparisons/index.ts'
import { registerRecoveryJobs } from './specs/recovery/jobs.ts'
import { registerRecoveryPushes } from './specs/recovery/pushes.ts'
import { recoveryPlanEnv, recoveryWorkEnv } from './specs/recovery/routes.ts'
import { registerRecoveryWork } from './specs/recovery/work.ts'
import { registerFlagsJob } from './specs/flags/job.ts'
import { registerSettledJob, startSettled } from './specs/flags/settled.ts'
import { pageTakesEnv } from './specs/page-takes/env.ts'
import { registerPageTakesJob } from './specs/page-takes/job.ts'
import { startWorkItemsGauge } from './specs/work-items/metrics.ts'
import { registerWorkItemJobs, startWorkItems, workItemsEnv } from './specs/work-items/sync.ts'
import { prSyncEnv, registerPrSyncJobs, repositoryIsBack, startPrSync } from './specs/github/pr-sync.ts'
import { startTestBugs } from './testing/bugs.ts'
import { testBugsEnvOf, testsJobEnv } from './testing/routes.ts'
import { registerLostProgramJobs } from './specs/lost-programs/session.ts'
import { configureTestAgent, registerTestAgentJobs, testAgentEnvOf } from './testing/agent-run.ts'
import { registerRulePointsJob } from './testing/rule-sightings.ts'
import { registerTestDataJobs } from './testing/test-data/routes.ts'
import { registerDrawingJobs, registerDrawingResolver } from './specs/drawings/routes.ts'
import { documentFilesEnv, registerDocumentFileJobs } from './specs/doc-files/routes.ts'
import { registerDifferences, registerDifferencesExportPart, startDifferencePushes, startDifferenceWork } from './drift/differences/index.ts'
import { commandsEnv, registerCommandJobs, subscribeCommandDeliveries, watchCommandThreads } from './cowork/commands/index.ts'
import { driftEnv, registerDriftJobs, registerDriftResolver, startDrift } from './drift/index.ts'
import { handOnReviews, registerReviewJobs, reviewEnv, subscribeApprovalDeliveries, subscribeReviewDeliveries, watchFixes } from './review/index.ts'
import { commentsEnv, registerCommentResolvers, startComments } from './specs/comments.ts'
import { registerCommentsExportPart } from './specs/comments-export.ts'
import { registerSpecsOrgExportPart } from './specs/org-export.ts'
import { registerSavedViewsExportPart } from './specs/work-items/views-export.ts'
import { registerAttachmentsExportPart } from './specs/attachments-personal-export.ts'
import { registerPrivateAreaExportPart } from './knowledge/private/export.ts'
import { registerSuggestionResolver, startSuggestions, suggestionsEnv } from './specs/suggestions.ts'
import { registerSpecsJobs } from './specs/jobs.ts'
import { codeCheckEnv } from './specs/rule-evidence/env.ts'
import { registerEvidenceJobs } from './specs/rule-evidence/jobs.ts'
import { registerSharedRequirementJobs } from './specs/shared-requirements/job.ts'
import { SHARED_REQUIREMENTS_FLAG } from './specs/shared-requirements/store.ts'
import { registerEvidencePushes, registerEvidencePushJobs } from './specs/rule-evidence/pushes.ts'
import { registerSourcesFromNotesJob } from './specs/sources-from-notes.ts'
import { registerKindsFromLabelsJob } from './specs/comment-kinds.ts'
import { registerWritingRulesJob } from './specs/writing-rules.ts'
import { registerDocumentFactsJob, startDocumentFacts } from './specs/document-facts.ts'
import { registerReleaseCriteriaJob } from './specs/results/release-criteria.ts'
import { startSearchIndex } from './specs/search/index.ts'
import { registerSearchJobs, startSearchChunksGauge } from './specs/search/jobs.ts'
import { handOnAgentJobs, registerAgentJobJobs } from './specs/agent-jobs/dispatcher.ts'
import { codeIndexEnvOf } from './code-index/env.ts'
import { registerCodeIndexPushes } from './code-index/push-events.ts'
import { registerCodeIndexJobs } from './code-index/refresh-job.ts'
import { registerContainersSink } from './containers/index.ts'
import { registerRefusedWorkSink } from './cowork/refused-work.ts'
import { hostedCodeEnvOf } from './code-index/hosted/env.ts'
import { registerHostedCodeJobs } from './code-index/hosted/jobs.ts'
import { followHostedPushes } from './code-index/hosted/pushes.ts'
import { environmentsEnvOf } from './environments/env.ts'
import { registerEnvironmentJobs } from './environments/jobs.ts'
import { proposalsEnvOf } from './environments/propose/env.ts'
import { registerEnvironmentsPrivacy } from './environments/privacy.ts'
import { followPushes } from './environments/pushes.ts'
import { registerDocumentJobKinds } from './specs/agent-jobs/document-kinds.ts'
import { agentJobsEnvOf } from './specs/agent-jobs/env.ts'
import { handoffEnvOf } from './handoff/env.ts'
import { registerHandoffJobs } from './handoff/dispatcher.ts'
import { registerFilmJobs } from './handoff/films/keep.ts'
import { taskStartsEnvOf } from './cowork/task-starts/env.ts'
import { registerTaskStartSink } from './cowork/task-starts/heard.ts'
import { registerSeenEventSink } from './cowork/task-checks/own-events.ts'
import { registerTaskStartJobs } from './cowork/task-starts/jobs.ts'
import { startWaitingGauge } from './cowork/waiting.ts'
import { registerTaskTriggerJobs, startTaskTriggers } from './cowork/task-triggers/index.ts'
import { registerTicketAgentJobs, ticketAgentsEnvOf } from './automations/ticket-starts/jobs.ts'
import { chatEnvOf, holdChatLines, registerCoworkChatJobs, watchChatThreads, watchWorkstreams } from './cowork/chat/jobs.ts'
import { endTicketRunsWithProject } from './automations/ticket-starts/with-project.ts'
import { watchTicketRuns } from './automations/ticket-starts/writing.ts'
import { registerTaskLimitSinks } from './cowork/task-starts/limit-notices.ts'
import { registerLookBackSink } from './cowork/look-back.ts'
import { registerWorkstreamGoalSink } from './cowork/workstream-goals.ts'
import { registerNumberGoalSink } from './company-map/watched-numbers/goals.ts'
import { registerCloudRunResolver } from './handoff/handlers.ts'
import { configureHandoff, registerHandoffClaimCheck } from './handoff/service.ts'
import { watchWaitingRuns } from './handoff/stories.ts'
import { registerHandoffEventSink } from './handoff/sync.ts'
import { endRunsWithProject } from './handoff/with-project.ts'
import { registerAgentChatResolver } from './specs/agent-chat/handlers.ts'
import { configureAgentChat, configuredAgentChatEnv, agentChatEnvOf } from './specs/agent-chat/env.ts'
import { registerAgentChatTurnJobs, stopAgentChatTurns, withAgentChatTurns } from './specs/agent-chat/turns.ts'
import { registerAgentChatWorkNoticeJob } from './specs/agent-chat/work-notice.ts'
import { registerAgentChatDeletionStep, registerAgentChatExportPart, registerAgentChatJobs } from './specs/agent-chat/privacy.ts'
import { createChatAttachmentMetrics, registerChatAttachmentJobs } from './specs/agent-chat/attachments.ts'
import { registerAgentJobResolver } from './specs/agent-jobs/handlers.ts'
import { configureAgentJobs, configuredAgentJobsEnv } from './specs/agent-jobs/service.ts'
import { personScopeCheck } from './specs/agent-jobs/person-scope.ts'
import { followControlsEnv, registerControlsJob } from './specs/controls/follow.ts'
import { registerQuestionSetsJob } from './specs/question-sets/daily.ts'
import { questionSetsEnv } from './specs/question-sets/env.ts'
import { RESTRICTED_FLAG } from './specs/restricted/switch.ts'
import { registerRuleChecksJob } from './specs/rule-checks/reminders.ts'
import { questionRemindersEnv, registerSourceQuestionsJob } from './specs/source-questions/reminders.ts'
import { ruleChecksEnv, startRuleChecks } from './specs/rule-checks/service.ts'
import { registerExplainRuleKind } from './specs/rule-why/kind.ts'
import { registerSkillTryKind } from './specs/skill-learning/tries.ts'
import { codeOwnersOn } from './specs/code-owners/files.ts'
import { readOwnersAfterPush } from './specs/code-owners/pushes.ts'
import { startCodeOwners } from './specs/code-owners/service.ts'
import { startCommentChecks } from './specs/comment-checks/env.ts'
import { startTreeAsks } from './specs/recovery/tree-ask.ts'
import { registerReportJobs, startReportJobKinds, weighEnv } from './specs/recovery/report-weigh.ts'
import { startFeatureDesigns } from './specs/feature-designs/env.ts'
import { registerDesignUpdateJobs } from './specs/feature-designs/updates.ts'
import { meetingsEnv, startMeetings } from './specs/meetings/env.ts'
import { readArrived } from './specs/meetings/service.ts'
import { startReviewWalks } from './specs/review-walk/env.ts'
import { startSecondLooks } from './specs/second-look/env.ts'
import { expertInterviewsEnv } from './specs/expert-interviews/env.ts'
import { startExpertInterviews } from './specs/expert-interviews/service.ts'
import { FEATURE_RULES_FLAG, startFeatureRules } from './specs/feature-rules.ts'
import { fullDepthOn } from './specs/full-depth.ts'
import { startRuleNumbers } from './specs/rule-numbers.ts'
import { featureUpdatesEnv, registerFeatureUpdateJobs, startFeatureUpdates } from './specs/feature-updates.ts'
import { apiLookEnv, registerApiCallerJobs } from './specs/api-callers/index.ts'
import { IMPACT_FLAG, impactEnv, registerImpactJobs, registerImpactPushes, registerImpactPushJobs } from './specs/impact/index.ts'
import { overlapsEnv, startOverlaps } from './specs/overlaps/index.ts'
import { registerRequestReminders, requestRemindersEnv } from './specs/project-requests/index.ts'
import { guestExpiryEnv, registerGuestJobs } from './specs/guests/index.ts'
import { registerNewCode, startNewCodePushes } from './specs/new-code/index.ts'
import { registerReleaseFixes, releaseBranchSwitches, startReleaseFixPushes } from './specs/release-fixes/index.ts'
import { registerUrgentFixJobs, registerUrgentFixResolver, startUrgentFixes, urgentFixesEnv } from './specs/urgent-fixes/index.ts'
import { closeSpecsChecks } from './specs/checks/handlers.ts'
import { closeSpecsContracts } from './specs/contracts/runner.ts'
import { closeTableTexts } from './specs/table-text/thread.ts'
import { registerStorageJobs } from './modules/storage/jobs.ts'
import { registerKnowledgeResolvers } from './knowledge/authz.ts'
import { registerFeedbackResolvers } from './feedback/authz.ts'
import { registerTestsResolvers } from './testing/authz.ts'
import { registerReleasesResolvers } from './specs/releases/authz.ts'
import { registerAutomationResolvers } from './automations/authz.ts'
import { registerFeedbackDeletionStep, registerFeedbackExportParts, registerFeedbackJobs } from './feedback/privacy.ts'
import { startAutomationAccessPauses } from './automations/access.ts'
import { registerHandoverJobs, startHandover } from './handover/index.ts'
import { registerHandoverRenameStep } from './handover/renamed.ts'
import { registerAutomationDeletionStep, registerAutomationExportParts } from './automations/privacy.ts'
import { registerRunChangesExportPart } from './handoff/privacy.ts'
import { registerCoworkThreadJobs } from './cowork/threads/dispatcher.ts'
import { configureCallbacks, registerCallbackJob } from './cowork/threads/api/callbacks.ts'
import { registerSharedChatHooks, registerSharedChatJobs } from './cowork/shares/jobs.ts'
import { callbacksEnvOf, coworkThreadsEnvOf, registerCoworkThreadHooks } from './cowork/threads/env.ts'
import { registerCoworkThreadsExportPart } from './cowork/threads/privacy.ts'
import { configureCoworkThreads } from './cowork/threads/service.ts'
import { registerChatAccountsExportPart } from './cowork/chat/privacy.ts'
import { registerTaskAddressesExportPart } from './cowork/task-starts/privacy.ts'
import { registerWorkspaceLineExportPart } from './modules/runners/line/privacy.ts'
import { registerThreadMachinesExportPart } from './modules/runners/threads/privacy.ts'
import { registerOwnUseExportPart } from './modules/usage/privacy.ts'
import { registerTestsExportPart } from './testing/privacy.ts'
import { registerQuestionAnswersExportPart } from './specs/question-sets/export.ts'
import { registerPlanWordsExportPart } from './specs/plan-words-export.ts'
import { registerArrivingMeetingsExportPart } from './knowledge/meetings/export.ts'
import { registerKnowledgeWordsExportPart } from './knowledge/own-words-export.ts'
import { registerSkillProposalsExportPart } from './specs/skill-learning/privacy.ts'
import { followFindings, followInFindings } from './security/findings/follow.ts'
import { findingsEnv, watchRepairs } from './security/findings/index.ts'
import { registerSecurityExportParts } from './security/findings/privacy.ts'
import { publicCodeEnv, registerPublicCodeJobs } from './security/public-code/index.ts'
import { registerPublicCodeExportPart } from './security/public-code/privacy.ts'
import { registerSearchExportParts } from './security/search/privacy.ts'
import { incidentsEnvOf, registerIncidentExportParts, registerIncidentJobs, watchIncidents } from './incidents/index.ts'
import { attackTestEnv, registerAttackTestJobs } from './security/attack-tests/index.ts'
import { handOnSearches, registerCodeSearchJobs, searchEnv, subscribeSearchPushes } from './security/search/index.ts'
import { registerSecurityFindingJobs } from './security/findings/tell.ts'
import { batchesEnv } from './security/batches/env.ts'
import { runPullRequests } from './handoff/pull-requests.ts'
import { followPackagePushes, registerPackageJobs } from './security/packages/jobs.ts'
import { packagesEnv } from './security/packages/env.ts'
import { registerSourceJobs } from './security/sources/jobs.ts'
import { sourcesEnv } from './security/sources/readers.ts'
import { automationsEnvOf } from './automations/routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from './automations/triggers/index.ts'
import { automationActionsOf } from './automations/actions/env.ts'
import { registerAutomationActionJobs, startAutomationRunWatch } from './automations/actions/index.ts'
import { createFeedbackAttachmentMetrics, registerFeedbackAttachmentJobs } from './feedback/attachments.ts'
import { registerGroupFeedbackKind } from './feedback/group-feedback-kind.ts'
import { alarmLookEnvOf, registerAlarmLookJob } from './feedback/alarms/look.ts'
import { registerThemeVerdictJob, startThemeVerdicts, verdictEnvOf } from './feedback/verdict-work.ts'
import { registerTellByItselfJob, TOLD_FLAG } from './feedback/live.ts'
import { registerForgetEmailsJob } from './feedback/told.ts'
import { registerFeedbackTestsJob } from './feedback/connect.ts'
import { extractUnisolated } from './knowledge/config.ts'
import { registerEmbedJob } from './knowledge/embed/fill.ts'
import { extractorFor } from './knowledge/extractor.ts'
import { conversionPlaces, registerKnowledgeJobs } from './knowledge/ingest.ts'
import { fileLimit, longFilesOf } from './knowledge/long-files.ts'
import { registerPersonalDataJobs } from './knowledge/personal-data/jobs.ts'
import { registerSourceRemovalJob } from './knowledge/connections/removal.ts'
import { registerRemoveGoneJobs } from './knowledge/removal/gone.ts'
import { registerRemovalJob } from './knowledge/removal/job.ts'
import { registerTrackerJobs, TRACKERS_FLAG } from './trackers/read.ts'
import { TRACKER_SENDING_FLAG } from './trackers/send/send.ts'
import { commentsOnOf } from './trackers/comments.ts'
import { registerTrackerRemovalJob } from './trackers/removal.ts'
import { registerTrackerResolver } from './trackers/routes.ts'
import { registerTrackerLevelsJobs } from './trackers/levels/jobs.ts'
import { registerTrackerSendingJobs } from './trackers/send/jobs.ts'
import { registerTrackerSyncJobs } from './trackers/sync/jobs.ts'
import { sendingEnabled, syncEnabled } from './trackers/sync/routes.ts'
import { registerAttachmentsJob } from './knowledge/attachments.ts'
import { registerPageTextsJob } from './knowledge/page-corrections.ts'
import { registerPicturesJob } from './knowledge/pictures/apply.ts'
import { registerDescribeChaptersKind } from './knowledge/outline/describe-kind.ts'
import { registerDescribeDrawingsKind } from './knowledge/pictures/describe-kind.ts'
import { registerRecogniseJobs } from './knowledge/recognise-job.ts'
import { registerTranscribeJobs } from './knowledge/recordings/job.ts'
import { registerReadPastVersionsKind } from './specs/past-versions/read-kind.ts'
import { registerReconvertJob } from './knowledge/reconvert.ts'
import { registerEndingJobs } from './endings/tell.ts'
import { registerConnectionCareJobs } from './knowledge/connections/care.ts'
import { registerMeetingJobs } from './knowledge/meetings/look.ts'
import { registerRelayJobs } from './relay/jobs.ts'
import { registerMachinesEmpty, registerMachinesWatch } from './modules/own-machines/watch.ts'
import { registerReadersJobs } from './knowledge/readers/daily.ts'
import { registerLabelContentsJob } from './knowledge/labels/contents.ts'
import { registerLetGoJob } from './knowledge/source-originals.ts'
import { registerSyncJobs } from './knowledge/sync.ts'
import { startSyncLateGauge } from './knowledge/sync-health.ts'
import { registerCompareJob } from './knowledge/copies/compare-job.ts'
import { registerStatesJob } from './knowledge/states/read.ts'
import { registerReadDaysJob } from './knowledge/validity/read.ts'
import { FIGMA_FRAMES_FLAG, registerFigmaJobs } from './specs/frames/read.ts'
import { startOpenAgain } from './specs/open-again.ts'
import { PUBLISHED_EDITS_FLAG, PUBLISHING_FLAG, registerPublishJobs, startPublishing } from './specs/publishing/job.ts'
import { registerValidityJob } from './specs/source-changes/ending.ts'
import { registerSourceChangesJob } from './specs/source-changes/job.ts'
import { createSpecsNotifier } from './notifications/producers.ts'
import { registerKnowledgeLanguageJob } from './knowledge/languages.ts'
import { registerSearchLanguagesJob } from './text-search/rebuild.ts'
import { registerDocumentIndexJob, startKnowledgeNotes } from './knowledge/documents.ts'
import { registerSkillsLibraryJobs } from './skills-library/jobs.ts'
import { registerStudioAssistantJobs } from './studio/assistant/jobs.ts'
import { assistantEnvOf } from './studio/assistant/routes.ts'
import { stopAssistantTurns } from './studio/assistant/turns.ts'
import { registerStudioDeletionStep, registerStudioExportPart } from './studio/privacy.ts'
import { registerStudioGitJobs } from './studio/git/jobs.ts'
import { registerPromotionJobs } from './studio/promotions/request.ts'
import { registerStudioGitPushes } from './studio/git/pushes.ts'
import { trialEnv, trialMachinesFor } from './studio/hosted/index.ts'
import { registerStudioGivenJobs } from './studio/given/jobs.ts'
import { registerStudioTrialJobs, registerTrialDeletionStep } from './studio/hosted/jobs.ts'
import { domainsEnv, hostedEnv, hostedPlaces, hostedWatchEnv } from './studio/hosted/real/index.ts'
import { registerHostedDeletionStep, registerStudioHostedJobs } from './studio/hosted/real/jobs.ts'
import { registerHostedWatchJobs } from './studio/hosted/watch/jobs.ts'
import { studioGitEnv } from './studio/git/routes.ts'
import { registerPartsFromStart } from './studio/parts/from-start.ts'
import { registerStudioJobs } from './studio/projects/jobs.ts'
import { closeTextChecks } from './studio/content-rules/text-checks.ts'
import { closePackageReading } from './studio/reading/index.ts'
import { registerAllRuntimesWeekly } from './studio/all-runtimes/weekly.ts'
import { registerFindingsTell } from './studio/improve/all/digest.ts'
import { registerFindingLeavers } from './studio/improve/all/leavers.ts'
import { registerLookAround } from './studio/improve/looking.ts'
import { improveEnv } from './studio/improve/routes.ts'
import { registerStudioRegistryJobs } from './studio/registry/jobs.ts'
import { registerStudioSkillSourceJobs } from './studio/skills/from/jobs.ts'
import { dataEnv } from './data-connections/env.ts'
import { startDataHealth } from './data-connections/health.ts'
import { registerDataJobs } from './data-connections/jobs.ts'
import { matchEnv } from './company-map/matches/env.ts'
import { draftEnv } from './company-map/drafting/env.ts'
import { registerDraftJobs } from './company-map/drafting/jobs.ts'
import { registerWatchedNumberJobs } from './company-map/watched-numbers/clock.ts'
import { registerWatchedNumberExportParts } from './company-map/watched-numbers/privacy.ts'
import { registerDraftExportParts } from './company-map/drafting/privacy.ts'
import { registerMatchJobs } from './company-map/matches/jobs.ts'
import { sourcesEnv as companySourcesEnv } from './company-map/sources/env.ts'
import { registerCompanySourceJobs } from './company-map/sources/jobs.ts'
import { registerSourcesExportParts } from './company-map/sources/privacy.ts'
import { registerDataExportParts } from './data-connections/privacy.ts'
import { registerMapWordsExportPart } from './company-map/across/words-privacy.ts'
import { registerMapAskExportParts } from './company-map/ask/privacy.ts'
import { qualityEnv } from './company-map/quality/env.ts'
import { registerQualityJobs } from './company-map/quality/jobs.ts'
import { registerQualityExportParts } from './company-map/quality/privacy.ts'
import { wrongEnv } from './company-map/wrong/env.ts'
import { registerWrongJobs } from './company-map/wrong/jobs.ts'
import { settleAll } from './company-map/wrong/work.ts'
import { registerWrongExportParts } from './company-map/wrong/privacy.ts'
import { registerMatchExportParts } from './company-map/matches/privacy.ts'
import { registerCompanyModelExportParts } from './company-map/models/privacy.ts'
import { notesEnv, registerCompanyNoteJobs } from './company-map/notes/jobs.ts'
import { mapReadsEnv, registerMapReadJobs } from './specs/map-words/jobs.ts'
import { registerCompanyNoteExportParts } from './company-map/notes/privacy.ts'
import { registerCompanyMapExportParts } from './company-map/privacy.ts'
import { registerCompanyMapTellJob, tellEnv } from './company-map/versions/tell.ts'
import { COMPANY_MAP_FLAG } from './company-map/flag.ts'
import { homeEnv } from './company-map/files/home/env.ts'
import { registerHomeJobs } from './company-map/files/home/jobs.ts'
import { registerHomePushes } from './company-map/files/home/pushes.ts'
import { MapFiles } from './company-map/files/thread.ts'
import { watchEnv as mapWatchEnv } from './company-map/watch/env.ts'
import { lookAfterRead, registerMapWatchJobs } from './company-map/watch/jobs.ts'
import { PULL_REQUESTS_FLAG } from './pull-requests/env.ts'
import { registerPullRequestEvents } from './pull-requests/events.ts'
import { registerAllPullRequestJobs } from './pull-requests/index.ts'
import { registerPullRequestExportPart } from './pull-requests/privacy.ts'
import { benefitEnv } from './benefit/env.ts'
import { registerBenefitJobs } from './benefit/jobs.ts'
import { registerBenefitExportParts } from './benefit/privacy.ts'
import { registerRepositoryRightsExportPart } from './modules/repository-rights/privacy.ts'
import { WIKI_FLAG, wikiEnv } from './wiki/env.ts'
import { registerWikiJobs } from './wiki/jobs.ts'
import { registerWikiExportParts } from './wiki/privacy.ts'
import { registerWikiGit } from './wiki/pushes.ts'
import { skillsEnv } from './studio/skills/env.ts'
import { registerStudioRegistryLeavers } from './studio/registry/leavers.ts'
import { registerStudioUnitLeavers } from './studio/units/alone.ts'
import { registerStudioRuntimeJobs } from './studio/runtimes/jobs.ts'
import { registerBuiltinSeedHook, registerSeedBuiltinJob } from './skills-library/seed.ts'
import { startKnowledgeChunksGauge } from './knowledge/metrics.ts'
import { registerChatMoveJobs } from './modules/chat-moves/index.ts'
import { registerComputerJobs, registerComputersExportPart } from './modules/computers/index.ts'
import { registerTalkExportPart } from './cowork/talk/privacy.ts'
import { registerPublicationJobs, registerPublishedPagesExportPart } from './modules/publications/index.ts'
import { registerFileTransferJobs } from './modules/file-transfers/jobs.ts'
import { previewsDoor, previewSocketRoute, registerPreviewJobs } from './modules/previews/index.ts'
import { registerSourceSignInJobs } from './modules/source-sign-ins/jobs.ts'
import { registerSsoJobs } from './modules/sso/jobs.ts'
import { ensureFirstPartyClient, FIRST_PARTY_SEED } from './modules/oauth/clients.ts'
import { COWORK_CLIENT_ID, ensureCoworkClient } from './modules/oauth/cowork.ts'
import { ensureInternalAgentClient, INTERNAL_AGENT_CLIENT_ID } from './modules/oauth/internal-agent.ts'
import { registerOAuthJobs } from './modules/oauth/jobs.ts'
import { registerOAuthExportPart } from './modules/oauth/export.ts'
import { registerOAuthDeletionStep } from './modules/oauth/deletion.ts'
import { registerPushJobs } from './notifications/push/jobs.ts'
import { registerNotificationJobs } from './notifications/jobs.ts'
import { registerNotificationsDeletionStep } from './notifications/privacy.ts'
import { registerRuleChecksDeletionStep } from './specs/rule-checks/privacy.ts'
import { registerCommentsDeletionStep } from './specs/comments-privacy.ts'
import { registerPageAlertsDeletionStep } from './specs/page-alerts/privacy.ts'
import { registerQuestionSetsDeletionStep } from './specs/question-sets/privacy.ts'
import { registerSubprocessorListJobs } from './legal/subprocessor-list.ts'
import { speaksFor } from './languages/index.ts'
import { registerAccountEmailJob } from './privacy/account-email.ts'
import { registerRenamedJob } from './privacy/renamed.ts'
import { registerUsageJobs } from './modules/usage/jobs.ts'
import { registerApiTokenHooks } from './modules/api-tokens/hooks.ts'
import { registerDirectoryHooks } from './modules/directory/service.ts'
import { registerSsoHooks } from './modules/sso/hooks.ts'
import { registerApiTokenJobs } from './modules/api-tokens/jobs.ts'
import { fakeBillingHandlers, fakeBillingRoutes } from './modules/billing/dev-pages.ts'
import { registerBillingJobs, registerBillingOrgHooks } from './modules/billing/jobs.ts'
import { registerSeatsHook } from './modules/orgs/hooks.ts'
import { registerStorageUsageSink } from './modules/storage/lifecycle.ts'
import { createStorageMetrics } from './modules/storage/metrics.ts'
import { registerCollabJobs, startRestoredCopies } from './specs/collab/jobs.ts'
import { registerReplacementWordsExportPart } from './specs/parity/own-words-export.ts'
import { registerCodeWordsExportPart } from './specs/code-words-export.ts'
import { registerProjectWordsExportPart } from './specs/project-words-export.ts'
import { registerParityRunJobs } from './specs/parity/runs/keep.ts'
import { registerVersionJobs } from './specs/versions/prune.ts'
import { registerRepoSyncJobs } from './specs/repo-sync/jobs.ts'
import { pushLookDeps, repoSyncHost, wholeCommitOf } from './specs/repo-sync/hosts.ts'
import { exportEnv } from './specs/repo-sync/routes.ts'
import { registerDocumentExportedCheck, registerExportResolver, registerImportResolver } from './specs/repo-sync/store.ts'
import { registerRepoSyncPushes } from './specs/repo-sync/pushes.ts'
import { registerRepoSyncPullRequests } from './specs/repo-sync/webhook.ts'
import { followUnread, registerUnreadNotice } from './specs/repo-sync/unread-notice.ts'
import { registerVersionResolver } from './specs/versions/store.ts'
import { providerSnapshots, registerPrivacyJobs } from './privacy/index.ts'
import { privacyMetricsFor } from './privacy/metrics.ts'
import { startCollab } from './specs/collab/index.ts'
import { registerCollabRightsHooks } from './specs/collab/rights.ts'
import { createLogger, type Logger } from './observability/logger.ts'
import { createHttpMetrics } from './observability/metrics.ts'
import { handleTheUnhandled } from './observability/unhandled.ts'
import { defaultWebSocketRoutes, ListenerError, startServers, WebSocketRouteRegistry, type RunningServers } from './server.ts'
import { workspaceTokenHosts } from './modules/git/token-credentials.ts'
import { egressHostsOf, registerRunnerEgressHosts, registerWorkspaceEgressHosts } from './modules/runners/env.ts'
import { registerSearchHosts } from './modules/runners/search-workspace.ts'
import { AZURE_DEVOPS_FLAG } from './modules/git/azure-devops/connection.ts'
import { registerAzureWebhookJob } from './modules/git/azure-devops/webhooks.ts'
import { BITBUCKET_FLAG } from './modules/git/bitbucket/connection.ts'
import { registerBitbucketWebhookJob } from './modules/git/bitbucket/webhooks.ts'
import { registerGitLabWebhookJob } from './modules/git/gitlab-webhooks.ts'
import { registerPushLook } from './modules/git/push-look.ts'
import { registerReadAgain } from './modules/git/read-again.ts'
import { followDeletedMainBranch, registerMainBranch } from './modules/git/main-branch.ts'
import { followInReviews } from './review/main-branch.ts'
import { followInAutomations } from './automations/triggers/main-branch.ts'
import { followInTaskStarts } from './cowork/task-triggers/main-branch.ts'
import { followInSearches } from './security/search/main-branch.ts'

export interface StartedPlatform {
  config: PlatformConfig
  deps: AppDeps
  servers: RunningServers
  /** The worker role, when PLATFORM_ROLE has it. */
  worker: WorkerHandle | null
  /** The runner gateway (PLT-08), when PLATFORM_ROLE has the api role. */
  gateway: Gateway | null
  /** Run the shutdown sequence; resolves with the exit code. */
  shutdown(signal: string): Promise<number>
}

function bootstrapLogger(env: Record<string, string | undefined>): Logger {
  const nexgileEnv = env.NEXGILE_ENV
  return createLogger({
    env: nexgileEnv === 'test' || nexgileEnv === 'staging' || nexgileEnv === 'production' ? nexgileEnv : 'development',
    version: /^[A-Za-z0-9._+-]{1,100}$/.test(env.NEXGILE_VERSION ?? '') ? (env.NEXGILE_VERSION as string) : 'dev',
    level: 'info',
    format: 'json',
  })
}

/** The runner provider's volume snapshots (OPS-11): the Docker daemon's for `docker`; for `kubernetes` the provider itself (`providerSnapshots`); none for the fake provider. */
export function volumeSnapshotsFor(config: PlatformConfig): VolumeSnapshots | null {
  return config.runners.provider === 'docker' ? new DockerVolumeSnapshots({ helperImage: config.runners.image }) : null
}

export interface StartOptions {
  /** Replace dependencies (tests). */
  deps?: Partial<AppDeps>
  /** Routes served next to the route table, with their handlers (test fixtures that run the real process). */
  extraRoutes?: RouteTable
  extraHandlers?(deps: AppDeps): Record<string, unknown>
  /** Refuse to start when a migration of this release is missing (default true; false with the unit tests' fake Db). */
  migrationCheck?: boolean
  /** The keys' startup (master key check, first signing key, rotation listener); default true, false with the fake Db. */
  keyStartup?: boolean
  /** Refuse to start when a bucket of object storage does not answer (PLT-17; default true). */
  storageCheck?: boolean
  /** The job kinds of the worker role (default: the process-wide registry, with the platform jobs added). */
  jobRegistry?: JobRegistry
  /** OPS-06's snapshot scheduler: the volume snapshots it uses when BACKUP_VOLUME_SNAPSHOTS is on (tests); by default the runner provider's. */
  volumeSnapshots?: VolumeSnapshots
  /** The runner gateway's timings and instance id (tests). */
  gateway?: GatewayOptions
  /** OPS-13: the abuse detector's source when PLATFORM_ABUSE_SOURCE names one (tests); by default the one it names. */
  abuseSource?: AbuseSource
}

/** Open the database of `config` after the staging and production role check. */
async function openDatabase(config: PlatformConfig, logger: Logger, metrics: ReturnType<typeof createHttpMetrics>): Promise<Db> {
  const isLax = config.env === 'development' || config.env === 'test'
  await checkAddresses({ url: config.database.url, systemUrl: config.database.systemUrl, isLax })
  if (!isLax) await checkDatabaseRole(config.database.url)
  return connectDatabase(config, createDbObserver(createDbMetrics(metrics.registry), logger))
}

/**
 * Start the service with an already validated configuration. Used by `main()` and by tests that run in-process.
 * Rejects with DatabaseAddressError, UnsafeDatabaseRoleError, DbUnavailableError or MigrationsMissingError before any port opens.
 */
export async function startPlatform(config: PlatformConfig, logger: Logger, options: StartOptions = {}): Promise<StartedPlatform> {
  const metrics = options.deps?.metrics ?? createHttpMetrics()
  const ownDb = !options.deps?.db
  const db = options.deps?.db ?? (await openDatabase(config, logger, metrics))
  /** LNG-1: the database can search by meaning. */
  let vectors = false
  try {
    if (options.migrationCheck !== false) {
      const { unknown } = await checkStartupMigrations(db)
      if (unknown.length > 0) logger.info('The database has migrations of a newer release', { event: 'migrations_newer', migration_ids: unknown })
      vectors = await reportVectorSupport(db, logger)
    }
  } catch (err) {
    if (ownDb) await db.close()
    throw err
  }

  const rateLimitStore = options.deps?.rateLimitStore ?? (config.rateLimitStore === 'postgres' ? new PostgresRateLimitStore(db) : undefined)
  // PLT-10: every audit row goes through one AuditSink (catalogue check, cleaned text, the caller's transaction).
  const auditSink = options.deps?.auditSink ?? createAuditSink({ db, env: config.env, registry: metrics.registry, logger })
  // The session cookie of every request (PLT-03): looked up in the database each time, never cached.
  const sessionAuth = createSessionAuth({ config, db, now: options.deps?.now ?? Date.now, logger, audit: auditSink })
  const deps = createDeps(config, logger, {
    lifecycle: defaultLifecycle,
    readiness: defaultReadiness,
    audit: auditSinkHook(auditSink, logger),
    auditSink,
    // Instances share the stored answers, so it is always the database (the table is global; see GLOBAL_TABLES.md).
    idempotency: new PostgresIdempotencyStore(db, { hashKeys: requestHashKeys(config.notifications) }),
    authenticator: sessionAuth.authenticator,
    csrfVerifier: sessionAuth.csrfVerifier,
    // PLT-17: the store of OBJECT_STORAGE_DRIVER; fs and memory sign URLs to the development route of PLATFORM_PUBLIC_URL.
    objectStore: createObjectStore(config.storage, { baseUrl: config.publicUrl }),
    objectReplica: createReplicaStore(config.storage),
    ...options.deps,
    ...(rateLimitStore ? { rateLimitStore } : {}),
    metrics,
    db,
  })
  registerDatabaseReadiness(deps.readiness, db)
  // LNG-1.2: the model's processes end with this one, and so does what waits for them
  if (deps.embedder) deps.lifecycle.onShutdown('knowledge.embedder', () => deps.embedder!.close())
  // PLT-17 step 2: both buckets answer before any port opens, and on every /readyz (`object_storage`).
  if (options.storageCheck !== false) {
    const { problems, isAway } = await storageState(deps.objectStore)
    // LST-4: a store that has trouble of its own comes back by itself. Whoever ended here for that stayed away longer than the store did
    if (isAway) logger.warn('Object storage is away; the instance starts and is ready once it answers', { event: 'object_storage_away', problems })
    else if (problems.length > 0) {
      if (ownDb) await db.close()
      throw new ObjectStorageUnusableError(problems)
    }
  }
  registerObjectStorageReadiness(deps.readiness, deps.objectStore)
  // OPS-16: the flag rules are read now, every 10 s and on every announced change; a store that cannot be read leaves
  // the definitions' defaults (kill switches on) until it can.
  await deps.flags.start()
  deps.lifecycle.onShutdown('flags.refresh', () => deps.flags.stop())
  const lookNoMore = takeAwayLeft()
  deps.lifecycle.onShutdown('left_folders', async () => lookNoMore())
  // CTL-10: what may go out of this installation is known before anything does
  await deps.installation.start()
  deps.lifecycle.onShutdown('installation', () => deps.installation.stop())
  // CTL-4: read before the first request is answered; without a database each question reads its list itself
  await deps.addressLists.start()
  deps.lifecycle.onShutdown('address_lists', () => deps.addressLists.stop())
  deps.lifecycle.onShutdown('sso.open_streams', () => deps.openStreams.stop())
  deps.lifecycle.onShutdown('orgs.member_days', () => deps.memberDays.settled())
  deps.lifecycle.onShutdown('relay.waiting', () => deps.relays.close())
  deps.lifecycle.onShutdown('cowork_threads.followers', () => deps.threadFollowers.close())
  deps.lifecycle.onShutdown('shared_chats.followers', () => deps.sharedChatFollowers.close())
  deps.lifecycle.onShutdown('studio_link.waiting', () => deps.studioLink.close())
  deps.lifecycle.onShutdown('own_machines.connections', () => deps.ownMachines.close())
  deps.lifecycle.onShutdown('computers.lines', () => deps.computers.close())
  deps.lifecycle.onShutdown('tunnels.lines', () => deps.tunnels.close())
  deps.lifecycle.onShutdown('code_index.search', () => deps.hostedCode.close())
  // LNG-1.3: the model that reads a question takes seconds to load; the first search would not wait for it
  if (vectors && config.roles.has('api') && deps.flags.isEnabled('specs.knowledge_meaning')) deps.embedder?.warm()
  // HND-06: the desktop app's OAuth client is seeded by migration 0039; it is put back if it went missing. A failed
  // check does not stop startup (the client's routes answer unknown_client until it is there).
  if (config.roles.has('api')) {
    try {
      if (await ensureFirstPartyClient(db)) logger.warn('The first-party OAuth client was missing and has been added again', { event: 'oauth_first_party_restored', client_id: FIRST_PARTY_SEED.id })
      // SAG-09: the Ask the agent chat's client (migration 0073)
      if (await ensureInternalAgentClient(db)) logger.warn('The first-party OAuth client was missing and has been added again', { event: 'oauth_first_party_restored', client_id: INTERNAL_AGENT_CLIENT_ID })
      // CWK-1: the client of a Cowork workspace's sessions (migration 0419)
      if (await ensureCoworkClient(db)) logger.warn('The first-party OAuth client was missing and has been added again', { event: 'oauth_first_party_restored', client_id: COWORK_CLIENT_ID })
    } catch (err) {
      logger.warn('The first-party OAuth client could not be checked', { event: 'oauth_first_party_check_failed', err })
    }
  }
  // OPS-16 and PLT-15: the runner hears of the flags that are off for its organisation in each heartbeat answer.
  const removeDisabledFeatures = registerDisabledFeaturesSource(async (orgId) => deps.flags.disabledKeys(orgId))
  deps.lifecycle.onShutdown('flags.heartbeat_source', async () => removeDisabledFeatures())
  // SPC-01: spec projects, specs and documents resolve to the person's project role (idempotent)
  registerSpecsResolvers()
  // SPC-04: a suggestion resolves to its document's project (idempotent)
  registerSuggestionResolver()
  // SAG-01: the spec_agent_job resolver
  registerAgentJobResolver()
  // SAG-09: an Ask the agent chat resolves to its project (its owner is checked by the routes)
  registerAgentChatResolver()
  // SAG-06: a drift check resolves to its project (idempotent)
  registerDriftResolver()
  // SPC-05: a comment thread and a comment resolve to their document's project (idempotent)
  registerCommentResolvers()
  // DPH-5: a check of depth resolves to its project (idempotent)
  registerDepthCheckResolver()
  // NXT-2: a question to several models resolves to its project; whose chat it is in, the routes ask (idempotent)
  registerSeveralAnswersResolver()
  // SPC-10: a work item (by key or id) resolves to its project, and SPC-11's phase too (idempotent)
  registerWorkItemResolver()
  // SPC-11: a person who leaves the organisation loses their personal saved views (idempotent)
  registerSavedViewHooks()
  // SPC-06: a document version resolves to its document's project (idempotent)
  registerVersionResolver()
  // SAG-02: knowledge files, a project's files and the organisation's files resolve to knowledge.read and knowledge.manage
  registerKnowledgeResolvers()
  // SAG-05: a project's feedback, an item, a theme and a link resolve to feedback.read, feedback.triage and feedback.submit
  registerFeedbackResolvers()
  // SAG-04: a project's automations, an automation and a run resolve to automations.read and automations.manage
  registerAutomationResolvers()
  // TST-1: a project's tests and a test case resolve to tests.read, tests.comment, tests.write and tests.manage
  registerTestsResolvers()
  // IMP-10: a security finding resolves for the people on its list only (idempotent)
  registerFindingResolver()
  // IMP-5: an urgent fix resolves to its project (idempotent)
  registerUrgentFixResolver()
  // JSY-1.1: a Jira project that is copied resolves to its Specs project (idempotent)
  registerTrackerResolver()
  // SCP-4: a project's releases and a release resolve to releases.read, releases.write and releases.delete
  registerReleasesResolvers()
  // SPC-13: an export resolves to its project (idempotent)
  registerExportResolver()
  // DBR-1.2, RPO-17: an import resolves to its project (idempotent)
  registerCodeImportResolver()
  registerImportResolver()
  // SPC-17: an attachment resolves to its project; its storage class reads, inspects and refuses through the specs rules
  registerAttachmentResolver()
  // KNW-5: a clickable design or slides, by the document it draws
  registerDrawingResolver()
  registerSpecAttachmentHooks(specAttachmentHooks(specsCheckOf(deps)))
  // SPC-13: an exported document keeps its file name (SPC-08's name_locked)
  const removeExportedCheck = registerDocumentExportedCheck()
  deps.lifecycle.onShutdown('specs.exported_check', async () => removeExportedCheck())
  // HND-02: a cloud run resolves to its item's project; SPC-10's claim check `handoff.run_active`; the runner's
  // `work_item_thread.changed` events move runs and their items (the sink needs `configureHandoff`, below)
  registerCloudRunResolver()
  registerHandoffClaimCheck()
  const removeHandoffSink = registerHandoffEventSink()
  deps.lifecycle.onShutdown('handoff.event_sink', async () => removeHandoffSink())
  // AUT-1: how the runs stand that a message started (`task_start.changed`)
  const removeTaskStartSink = registerTaskStartSink(() => taskStartsEnvOf(deps))
  deps.lifecycle.onShutdown('cowork.task_start_sink', async () => removeTaskStartSink())
  // AUT-4: what a task saw at GitHub from inside its workspace, for its check (`task_event.seen`)
  const removeSeenEventSink = registerSeenEventSink(() => taskStartsEnvOf(deps))
  deps.lifecycle.onShutdown('cowork.task_event_sink', async () => removeSeenEventSink())
  // PRQ-6: the commits that the workspaces tell of, with whose name stands on them (`session.committed`)
  const removeCommitsSink = registerCommitsSink(deps)
  deps.lifecycle.onShutdown('git.commits_sink', async () => removeCommitsSink())
  // AUT-5: that a task reached a limit, and what a person changed about its limits (`task_limits.reached`, `task_limits.changed`)
  const removeTaskLimitSinks = registerTaskLimitSinks(() => taskStartsEnvOf(deps))
  deps.lifecycle.onShutdown('cowork.task_limit_sinks', async () => removeTaskLimitSinks())
  // AUT-7: what people did with the goal of a workstream (`workstream_goal.changed`)
  const removeGoalSink = registerWorkstreamGoalSink(deps.auditSink)
  deps.lifecycle.onShutdown('cowork.workstream_goal_sink', async () => removeGoalSink())
  // USE-6: how the goals stand that numbers of the company map measure (`workstream_goal.number`)
  const removeNumberGoalSink = registerNumberGoalSink()
  deps.lifecycle.onShutdown('company_map.number_goal_sink', async () => removeNumberGoalSink())
  // WIS-6: what people decided about the proposals of a look back (`look_back.changed`)
  const removeLookBackSink = registerLookBackSink(deps.auditSink)
  deps.lifecycle.onShutdown('cowork.look_back_sink', async () => removeLookBackSink())
  // MCH-5: what Docker and the system packages of the workspaces used, and what people changed of them (`containers.used`, `containers.changed`)
  const removeContainersSink = registerContainersSink(deps)
  deps.lifecycle.onShutdown('containers.event_sink', async () => removeContainersSink())
  // LST-3: what the agents, terminals and schedules of a workspace were kept from (`work.refused`)
  const removeRefusedWorkSink = registerRefusedWorkSink(deps)
  deps.lifecycle.onShutdown('cowork.refused_work_sink', async () => removeRefusedWorkSink())
  // CTL-13: what the rules for messages found in a workspace
  const removeMessageRuleHits = registerMessageRuleHits({ encryptForOrg: (tx, c, plaintext) => deps.keys.encryptForOrg(tx, c, plaintext) })
  deps.lifecycle.onShutdown('message_rules.event_sink', async () => removeMessageRuleHits())
  // the run of a story starts when the work it waits for is done
  watchWaitingRuns()
  // nobody can stop a run in a project that is archived: it ends with it
  endRunsWithProject()
  // DOR-1: the runner's `outside_thread.changed` events move the threads from outside (the sink needs `configureCoworkThreads`,
  // below), and one stops as soon as the person whom it works for lost the workspace
  const removeCoworkThreadHooks = registerCoworkThreadHooks()
  deps.lifecycle.onShutdown('cowork_threads.hooks', async () => removeCoworkThreadHooks())
  // SHW-4: what somebody shared of a workspace ends when they lose it
  const removeSharedChatHooks = registerSharedChatHooks(deps)
  deps.lifecycle.onShutdown('shared_chats.hooks', async () => removeSharedChatHooks())
  // PRQ-1: what stands on the code host under a finding follows the thread that repairs it
  const stopWatchingFixes = watchFixes()
  deps.lifecycle.onShutdown('review.fixes', async () => stopWatchingFixes())
  // DOR-9: our answer below a comment follows the thread that its command started
  const stopWatchingCommands = watchCommandThreads()
  deps.lifecycle.onShutdown('comment_commands.threads', async () => stopWatchingCommands())
  // DOR-7: the comments in a ticket, and its work item, follow the thread that works on it
  const stopWatchingTickets = watchTicketRuns({ now: deps.now, logger, workItems: workItemsEnv(deps).work })
  deps.lifecycle.onShutdown('ticket_agents.runs', async () => stopWatchingTickets())
  // and the agents stop with the project that follows their tickets
  const stopEndingTickets = endTicketRunsWithProject({ db: deps.db, now: deps.now, logger })
  deps.lifecycle.onShutdown('ticket_agents.project', async () => stopEndingTickets())
  // DOR-4: the messages in a chat follow the thread of their conversation
  const stopWatchingChats = watchChatThreads(deps)
  deps.lifecycle.onShutdown('cowork_chat.threads', async () => stopWatchingChats())
  // AUT-8: what the workspaces tell of the workstreams that live in a channel
  const stopWatchingWorkstreams = watchWorkstreams(deps)
  deps.lifecycle.onShutdown('cowork_chat.workstreams', async () => stopWatchingWorkstreams())
  // SCN-1: security findings follow the thread that repairs them
  const stopWatchingRepairs = watchRepairs(deps.now)
  deps.lifecycle.onShutdown('security.repairs', async () => stopWatchingRepairs())
  // AUT-6: an incident follows the thread that looks into it, and the one that prepares its repair
  const stopWatchingIncidents = watchIncidents(incidentsEnvOf(deps))
  deps.lifecycle.onShutdown('incidents.threads', async () => stopWatchingIncidents())
  // SPC-02: a person removed from the organisation loses their open co-editing connections (idempotent)
  registerCollabRightsHooks()
  // PLT-06: a runner may reach the hosts of its workspace's GitLab and generic connections (read when it starts)
  const removeGitTokenHosts = registerWorkspaceEgressHosts(async (orgId, workspaceId) => (isClosed('git_host') ? [] : deps.db.withOrg(orgId, (tx) => workspaceTokenHosts(tx, workspaceId), { name: 'git_tokens.egress_hosts' })))
  deps.lifecycle.onShutdown('git_tokens.egress_hosts', async () => removeGitTokenHosts())
  // CTL-10: in an installation for one organisation a workspace reaches the AI providers of its organisation because they stand in its list
  const removeModelHosts = registerModelHosts(deps.db, config)
  deps.lifecycle.onShutdown('installation.model_hosts', async () => removeModelHosts())
  // SCN-2: the workspace of a search reaches its model and its Git host, and nothing else
  const removeSearchHosts = registerSearchHosts(deps.db, config)
  deps.lifecycle.onShutdown('runners.search_hosts', async () => removeSearchHosts())
  // RPO-17: and this service, when its workspace has code that was uploaded, which it fetches from here
  const removeImportHosts = registerImportHosts(deps.db, config)
  deps.lifecycle.onShutdown('code_imports.egress_hosts', async () => removeImportHosts())
  // Every role: a member is removed by an API request, an organisation deleted and repositories removed by jobs.
  registerRunnerHooks({ runners: deps.runners, auditSink: deps.auditSink, logger })
  // SGN-9: what a person who leaves looked after is written down before anything forgets them
  const stopHandover = startHandover(deps, logger)
  deps.lifecycle.onShutdown('handover.left', async () => stopHandover())
  // PLT-15: the runner's heartbeat is PLT-07's busy signal for the idle stop.
  const removeRunnerBusy = registerWorkspaceActivitySource({ runnerBusy: deps.runnerControl.runnerBusy })
  deps.lifecycle.onShutdown('runners.activity_source', async () => removeRunnerBusy())
  // PLT-08: open gateway connections of every instance (`gateway_connections`) keep a workspace from the idle stop.
  const removeOpenConnections = registerWorkspaceActivitySource({ openConnections: (workspaceId, orgId, tx) => countWorkspaceConnections(db, orgId, workspaceId, new Date(deps.now()), tx) })
  deps.lifecycle.onShutdown('gateway.activity_source', async () => removeOpenConnections())
  deps.lifecycle.onShutdown('runners.state_listener', () => deps.runners.close())
  // PLT-15: platform services' connections to runners end with the process.
  deps.lifecycle.onShutdown('runners.platform_calls', async () => deps.runnerCalls.close())
  if (options.keyStartup !== false) {
    try {
      const keys = await startKeyServices(deps.keys, db, logger)
      deps.lifecycle.onShutdown('keys.rotation_listener', () => keys.stop())
    } catch (err) {
      if (ownDb) await db.close()
      throw err
    }
  }
  logger.info('platform-api starting', { event: 'startup', config: redactedConfig(config) })
  if (config.notifications.unsubscribeKeyGenerated && config.roles.has('worker')) {
    logger.warn('PLATFORM_UNSUBSCRIBE_KEY is not set: unsubscribe links in emails stop working after a restart (development only)', { event: 'unsubscribe_key_generated' })
  }
  // PLT-12: open notification streams end with the process (clients reconnect to another instance).
  deps.lifecycle.onShutdown('notifications.streams', () => deps.notificationStreams.close())
  // PLT-11: the plan's members.max for PLT-04's invitations and accepts, and the storage.bytes meter from PLT-17's
  // daily storage.usage (both process-wide registrations, so once per process).
  // A second platform in the same process (tests) keeps the first one's registrations.
  const once = (register: () => () => void): (() => void) => {
    try {
      return register()
    } catch {
      return () => {}
    }
  }
  const removeSeats = once(() => registerSeatsHook(deps.usage.seatsHook))
  const removeStorageMeter = once(() => registerStorageUsageSink('usage', deps.usage.storageSink))
  deps.lifecycle.onShutdown('usage.hooks', async () => {
    removeSeats()
    removeStorageMeter()
  })
  // PLT-14: the tokens of a removed member, a deleted organisation or a disabled person are revoked.
  const removeTokenHooks = once(() => registerApiTokenHooks({ auditSink: deps.auditSink, logger }))
  deps.lifecycle.onShutdown('api_tokens.hooks', async () => removeTokenHooks())
  // PRQ-6: and the accounts at Git servers that they linked for commits in their name are given back
  const removePersonGit = once(() => registerPersonGitHooks(deps.personGit))
  deps.lifecycle.onShutdown('git.person_accounts.hooks', async () => {
    removePersonGit()
    await deps.rights.settled()
    await deps.personGit.settled()
  })
  // CTL-7: and so are the sign-ins that they had at sources with their own account
  const removePersonSources = once(() => registerPersonSourceHooks(deps.personSources))
  deps.lifecycle.onShutdown('person_sources.hooks', async () => {
    removePersonSources()
    await deps.personSources.told()
  })
  // CTL-8: the record says that their own secrets went with them, and what was for a workspace that they left is for nothing any more
  deps.lifecycle.onShutdown('personal_secrets.hooks', once(registerPersonalSecretHooks))
  // SHW-9: and a sign-in of the browser that was their own, and not one of a test account, holds for nobody any more
  const removeBrowserSignIns = once(() => registerBrowserSignInHooks(deps.browserSignIns))
  deps.lifecycle.onShutdown('browser_sign_ins.hooks', async () => removeBrowserSignIns())
  const studioRegistryOn = (orgId: string): boolean => deps.flags.isEnabled('studio.enabled', { orgId }) && deps.flags.isEnabled('studio.gaps.lib', { orgId })
  // LIB-1: nobody answers any more for the agents of somebody who is no member, and the Owners and Admins hear so
  const removeLeavers = once(() => registerStudioRegistryLeavers({ notifier: deps.notifier, enabled: studioRegistryOn }))
  deps.lifecycle.onShutdown('studio.registry.leavers', async () => removeLeavers())
  const studioQualityOn = (orgId: string): boolean => deps.flags.isEnabled('studio.enabled', { orgId }) && deps.flags.isEnabled('studio.gaps.qua', { orgId })
  // EVA-8: a finding that was given to somebody who is no member any more is for nobody
  const removeFindingLeavers = once(() => registerFindingLeavers())
  deps.lifecycle.onShutdown('studio.findings.leavers', async () => removeFindingLeavers())
  // ORG-3: nobody looks after a unit any more, and those of the unit above hear so
  const studioUnitsOn = (orgId: string): boolean => deps.flags.isEnabled('studio.enabled', { orgId }) && deps.flags.isEnabled('studio.gaps.org', { orgId })
  const removeUnitLeavers = once(() => registerStudioUnitLeavers({ notifier: deps.notifier, enabled: studioUnitsOn }))
  deps.lifecycle.onShutdown('studio.units.leavers', async () => removeUnitLeavers())
  // RDY-2: a new organisation begins with the parts of Studio that are on from the start
  const removePartsFromStart = once(() => registerPartsFromStart())
  deps.lifecycle.onShutdown('studio.parts.from_start', async () => removePartsFromStart())
  // CAG-2: a new organisation's Skills Library gets the skills Nexgile ships (the job runs where workers do)
  const removeSeedHook = once(() => registerBuiltinSeedHook())
  deps.lifecycle.onShutdown('skills_library.seed_hook', async () => removeSeedHook())
  // PLT-18: a deleted organisation's email domains are removed, so another organisation can verify them, and its
  // identity providers with the sessions they made.
  const removeSsoHooks = once(() =>
    registerSsoHooks({
      auditSink: deps.auditSink,
      revokeProviderSessions: (id) => sessionAuth.store.revokeProviderSessions(id, 'sso_provider_disabled', { userId: null, ip: null, userAgent: null, requestId: null }),
    }),
  )
  deps.lifecycle.onShutdown('sso.hooks', async () => removeSsoHooks())
  // The company's directory: whom an administrator removes here stays out, and a deleted organisation's people and groups are forgotten.
  const removeDirectoryHooks = once(() => registerDirectoryHooks())
  deps.lifecycle.onShutdown('directory.hooks', async () => removeDirectoryHooks())
  if (config.roles.has('api')) {
    if (!deps.identityProvider && !config.identity.emailSignIn) {
      logger.warn('Sign-in is off: PLATFORM_OIDC_CLIENT_ID is not set and PLATFORM_EMAIL_SIGNIN is off, so every sign-in ends at /sign-in?error=provider_unavailable (run bun apps/platform-api/scripts/dev-oidc.ts for the development identity)', {
        event: 'identity_provider_missing',
      })
    } else if (!deps.identityProvider) {
      // ADR 0013: the deployment signs people in by a code sent to their email address, without an account server
      logger.info('Sign-in is by email only: PLATFORM_OIDC_CLIENT_ID is not set', { event: 'identity_email_only', email_provider: deps.emailProvider.name })
    }
    startActiveSessionSampler({ store: sessionAuth.store, metrics, lifecycle: deps.lifecycle, logger })
    // OPS-04: connections, size, restarts and failovers of the database server (alerts/database.yaml)
    startDbServerSampler({ db, metrics: metrics.dbServer, storageLimitBytes: config.database.storageLimitBytes, lifecycle: deps.lifecycle, logger })
    // PLT-18's kill switch: single sign-on keeps working, but no organisation's enforcement applies.
    if (config.sso.enforcementOff) {
      logger.warn('Single sign-on enforcement is off for every organisation: PLATFORM_SSO_ENFORCEMENT_OFF=1 (members may sign in through the default provider)', {
        event: 'sso_enforcement_off',
      })
    }
    // CTL-10: an installation for one customer. No second organisation and no personal space; a first sign-in needs
    // an open invitation. The one organisation is set up when the installation is built.
    if (config.singleOrg) {
      logger.info('Single-organisation mode is on: PLATFORM_SINGLE_ORG=1 (no second organisation, no personal space, sign-in by invitation only)', {
        event: 'single_org_mode',
      })
      await sessionAuth.store.noteOwnSignIn().catch((err: unknown) => logger.warn('Nobody could write down from which sign-in the accounts are: it is tried again at the next start', { event: 'own_sign_in_not_noted', err }))
    }
  }

  // PLT-16: the fake billing provider's pages exist only with PLATFORM_BILLING_PROVIDER=fake (development and test).
  const routes: RouteTable = { ...(config.roles.has('api') ? { ...ROUTES, ...fakeBillingRoutes(deps) } : HEALTH_ROUTES), ...options.extraRoutes }
  const handlers: Record<string, unknown> = { ...(createHandlers(deps) as Record<string, unknown>), ...fakeBillingHandlers(deps), ...options.extraHandlers?.(deps) }
  const pick = (table: RouteTable) => Object.fromEntries(Object.keys(table).map((id) => [id, handlers[id]]))
  const split = splitByListener(routes)
  const publicApp = createPublicApp(deps, split.public, pick(split.public))
  const internalApp = createInternalApp(deps, split.internal, pick(split.internal))
  // The runner gateway (PLT-08) and the collaboration socket (SPC-02) are WebSocket routes of the public listener, next
  // to the process-wide ones.
  let gateway: Gateway | null = null
  let webSockets = defaultWebSocketRoutes
  const internalWebSockets = new WebSocketRouteRegistry()
  if (config.roles.has('api')) {
    const gw = createGateway(deps, options.gateway)
    webSockets = new WebSocketRouteRegistry(defaultWebSocketRoutes)
    webSockets.register(gw.route)
    // MCH-9: the connections that the machines of customers open
    webSockets.register(deps.ownMachines.doors.route)
    // CLI-7: the lines of people's own computers that let the cloud use a folder
    webSockets.register(deps.computers.lines.route)
    // CLI-4: SSH into workspaces, and their ports
    webSockets.register(deps.tunnels.lines.route)
    // SHW-1: the WebSockets of the apps that run in workspaces
    const previews = previewsDoor(deps)
    if (previews) {
      webSockets.register(previewSocketRoute(previews))
      void previews.listen()
      deps.lifecycle.onShutdown('previews.listener', () => previews.close())
    }
    await gw.start()
    // Closes every browser connection with 4108 and its runner connection with 1001, then marks the rows closed.
    deps.lifecycle.onShutdown('gateway.connections', () => gw.shutdown())
    // MCH-12: the line of a relay for a program's connection; the program's own comes from its runner, on the internal listener
    webSockets.register(relayTunnelRoute(deps))
    internalWebSockets.register(runnerTunnelRoute(deps))
    gateway = gw
  }
  // The worker role runs the service without the socket, so jobs can change live documents (applyServerChange).
  let collab: Awaited<ReturnType<typeof startCollab>> | null = null
  if (config.roles.has('api') || config.roles.has('worker')) {
    const started = await startCollab({
      db,
      config: config.specsCollab,
      logger,
      authenticator: deps.authenticator,
      addresses: { lists: deps.addressLists, trustProxyHops: config.trustProxyHops },
      audit: deps.auditSink,
      metrics,
      now: deps.now,
      flags: deps.flags,
      ssoEnforcementOff: config.sso.enforcementOff,
      ...(config.roles.has('api') ? { webSockets } : {}),
    })
    collab = started
    deps.lifecycle.onShutdown('specs.collab', () => started.close())
    // SPC-04: after each new revision, suggestions whose marks are gone become outdated (where the rooms are)
    const stopSuggestions = startSuggestions(suggestionsEnv(deps))
    deps.lifecycle.onShutdown('specs.suggestions', async () => stopSuggestions())
    // DGN-3: a design that says of a decided flag that it is open hears of the decision, also when its text came in later
    const stopSettled = startSettled(deps)
    deps.lifecycle.onShutdown('specs.flags.settled', async () => stopSettled())
    // SAG-01: agent jobs (created by the API; dispatched and waited for by the worker, which writes their suggestions)
    registerDocumentJobKinds()
    configureAgentJobs(agentJobsEnvOf(deps))
    // SAG-09: Ask the agent turns on the project's agent runner, held by the instance that stored them (turns.ts); the
    // runner reaches the Specs MCP address (SPECS_AGENT_MCP_URL) from specs_agent workspaces only
    configureAgentChat(
      withAgentChatTurns(agentChatEnvOf(deps), {
        runnerCalls: deps.runnerCalls,
        runners: deps.runners,
        toolFlag: (key, ctx) => deps.flags.isEnabled(key, ctx),
        mcpUrl: config.specsAgent.mcpUrl,
        // BRN-4: an organisation may limit the agent to the repositories the person can open on GitHub
        personScope: personScopeCheck({ db: deps.db, git: deps.git }),
      }),
    )
    deps.lifecycle.onShutdown('specs.agent_chat.turns', () => stopAgentChatTurns())
    deps.lifecycle.onShutdown('studio.assistant.turns', () => stopAssistantTurns())
    const removeChatEgress = registerRunnerEgressHosts('specs_agent', () => egressHostsOf(config.specsAgent.mcpUrl))
    // CWK-1: and so do the sessions of a Cowork workspace, with the access of the person who works there
    const removeCoworkEgress = registerRunnerEgressHosts('interactive', () => egressHostsOf(config.specsAgent.mcpUrl))
    // STU-3: Studio's assistant calls the same address for its tools
    const removeStudioEgress = registerRunnerEgressHosts('studio_agent', () => egressHostsOf(config.specsAgent.mcpUrl))
    deps.lifecycle.onShutdown('specs.agent_chat.egress_hosts', async () => {
      removeChatEgress()
      removeCoworkEgress()
      removeStudioEgress()
    })
    // TST-4.2: Run with agent (started by the API; each execution's turn is run and waited for by the worker)
    configureTestAgent(testAgentEnvOf({ ...deps, config, tests: () => testsJobEnv(deps) }))
    // HND-02: cloud runs (created by the API, dispatched by the worker, moved by the runner's events)
    configureHandoff(handoffEnvOf(deps))
    // DOR-1: threads that start outside the app (asked for by the API, taken to their runners by the worker)
    configureCoworkThreads(coworkThreadsEnvOf(deps))
    // DOR-2: the addresses that hear of each change of them
    configureCallbacks(callbacksEnvOf(deps))
    // SPC-05: after each new revision, comment threads whose text is gone are marked orphaned (where the rooms are)
    const stopComments = startComments(commentsEnv(deps))
    deps.lifecycle.onShutdown('specs.comments', async () => stopComments())
    // SPC-07: suggestions decided on an approved document reopen it (people who may reopen); an approver who leaves the
    // organisation loses their open approvals
    const stopApprovals = startApprovals(approvalsEnv(deps))
    deps.lifecycle.onShutdown('specs.approvals', async () => stopApprovals())
    // SPC-01: whoever leaves the organisation loses their roles on its projects
    const stopProjectMembers = startProjectMembers(() => approvalsEnv(deps).events)
    deps.lifecycle.onShutdown('specs.project_members', async () => stopProjectMembers())
    // DSI-2: a Design phase somebody asked to be reviewed is checked against the company's standards (both roles
    // enqueue the subscriber's job in the change's transaction)
    const stopStandards = startStandards(() => standardsSweepEnv(deps))
    deps.lifecycle.onShutdown('specs.standards', async () => stopStandards())
    // SPC-09: after each new revision, the document's links are stored again (where the rooms are)
    const stopDesignDocs = startDesignDocs({ db, logger, now: deps.now })
    deps.lifecycle.onShutdown('specs.design_docs', async () => stopDesignDocs())
    // DPH-1: the requirements of a feature get their numbers by themselves, before its rules are read
    const stopRuleNumbers = startRuleNumbers({ db, logger, now: deps.now, enabled: (orgId) => deps.flags.isEnabled(FEATURE_RULES_FLAG, { orgId }) && fullDepthOn(deps.flags, orgId) })
    deps.lifecycle.onShutdown('specs.rule_numbers', async () => stopRuleNumbers())
    // IMP-3: each new revision of a feature document reads its rules again (where the rooms are)
    const stopFeatureRules = startFeatureRules({ db, logger, now: deps.now, enabled: (orgId) => deps.flags.isEnabled(FEATURE_RULES_FLAG, { orgId }) })
    deps.lifecycle.onShutdown('specs.feature_rules', async () => stopFeatureRules())
    // RUL-3: an expert's correction that is the document's text now confirms its rule
    const stopRuleChecks = startRuleChecks(ruleChecksEnv(deps))
    deps.lifecycle.onShutdown('specs.rule_checks', async () => stopRuleChecks())
    // SHL-2: each new revision says again whether the document is written and which criteria it has, for the project's home
    const stopDocumentFacts = startDocumentFacts({ db, logger })
    deps.lifecycle.onShutdown('specs.document_facts', async () => stopDocumentFacts())
    // SPC-14: each new revision rewrites the document's search chunks (where the rooms are); comment and work item
    // activity is indexed by the subscriber's job (both roles enqueue it in the change's transaction)
    const stopSearchIndex = startSearchIndex({ db, logger, lag: metrics.specsSearchIndexLag, now: deps.now })
    deps.lifecycle.onShutdown('specs.search', async () => stopSearchIndex())
    // what was typed in the last seconds before a document was deleted stands in its Markdown copy when it is brought back (a job)
    const stopRestoredCopies = startRestoredCopies(db)
    deps.lifecycle.onShutdown('specs.collab.restored', async () => stopRestoredCopies())
    // KB-3: each new revision of a knowledge note's document queues its indexing for the knowledge search
    const stopKnowledgeNotes = startKnowledgeNotes({ db, logger })
    deps.lifecycle.onShutdown('knowledge.notes', async () => stopKnowledgeNotes())
    // SPC-10: each new revision of a tasks.md syncs its work items; an approved tasks phase generates them (a job)
    const stopWorkItems = startWorkItems(workItemsEnv(deps))
    deps.lifecycle.onShutdown('specs.work_items', async () => stopWorkItems())
    // SRC-17: an approval, and a phase that is reopened, make the spec due where its project publishes (a job)
    const stopPublishing = startPublishing({ db, now: deps.now })
    const stopOpenAgain = startOpenAgain({ db, now: deps.now })
    deps.lifecycle.onShutdown('specs.publishing', async () => stopPublishing())
    deps.lifecycle.onShutdown('specs.open_again', async () => stopOpenAgain())
    // SPC-12: links made on an item and repositories connected start reads (both roles enqueue them); GitHub deliveries
    // are taken where the github.webhook job runs (worker)
    const stopPrSync = startPrSync(prSyncEnv(deps), config.roles.has('worker') ? deps.git.bus : null)
    deps.lifecycle.onShutdown('specs.pr_sync', async () => stopPrSync())
    // SAG-06: pull request deliveries and re-runs of our check start drift checks (where the github.webhook job runs)
    const drift = driftEnv(deps)
    const stopDrift = startDrift(() => drift, config.roles.has('worker') ? deps.git.bus : null)
    deps.lifecycle.onShutdown('specs.drift', async () => stopDrift())
    // PRQ-1: the automatic review of pull requests starts from the same deliveries
    if (config.roles.has('worker')) {
      const review = reviewEnv(deps)
      const stopReviewDeliveries = subscribeReviewDeliveries(deps.git.bus, () => review)
      deps.lifecycle.onShutdown('review.deliveries', async () => stopReviewDeliveries())
      // DOR-9: a command in a comment on a pull request
      const commands = commandsEnv(deps)
      const stopCommands = subscribeCommandDeliveries(deps.git.bus, () => commands)
      deps.lifecycle.onShutdown('comment_commands.deliveries', async () => stopCommands())
      // PRQ-9: and what may change what a rule that approves says of one
      const stopApprovalDeliveries = subscribeApprovalDeliveries(deps.git.bus, () => review)
      deps.lifecycle.onShutdown('review.approval_deliveries', async () => stopApprovalDeliveries())
      // SCN-2: a push to a branch of a version is searched for weaknesses
      const stopSearchPushes = subscribeSearchPushes(deps.git.bus, searchEnv(deps))
      deps.lifecycle.onShutdown('code_search.pushes', async () => stopSearchPushes())
    }
    // DOC-1.2: a spec's activity that finishes it queues the update of each feature it changes (both roles enqueue
    // the subscriber's job in the change's transaction; the worker runs it and the updates)
    const stopFeatureUpdates = startFeatureUpdates({ db, logger, flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx), jobs: configuredAgentJobsEnv, now: deps.now })
    deps.lifecycle.onShutdown('specs.feature_updates', async () => stopFeatureUpdates())
    // MAP-4: the agent brings the designs of features, parts and pieces up to date with finished specs
    const stopFeatureDesigns = startFeatureDesigns()
    deps.lifecycle.onShutdown('specs.feature_designs', async () => stopFeatureDesigns())
    // FDB-1: what a feedback theme is, again when something it hangs on changes (both roles enqueue the subscriber's job in
    // the change's transaction)
    const verdicts = verdictEnvOf(deps)
    const stopThemeVerdicts = startThemeVerdicts(verdicts)
    deps.lifecycle.onShutdown('feedback.verdicts', async () => stopThemeVerdicts())
    // IMP-6: open specs that change the same (both roles enqueue the subscriber's job in the change's transaction)
    const stopOverlaps = startOverlaps(overlapsEnv(deps))
    deps.lifecycle.onShutdown('specs.overlaps', async () => stopOverlaps())
    // IMP-5: the draft of a merged urgent fix (both roles), and the pull requests that carry its label (where the
    // hosts' webhook jobs run)
    const stopUrgentFixes = startUrgentFixes(urgentFixesEnv(deps), config.roles.has('worker') ? deps.git.bus : null)
    deps.lifecycle.onShutdown('specs.urgent_fixes', async () => stopUrgentFixes())
    // RUL-7: the agent reads what changed in the code of a feature
    const stopRechecks = startRechecks(deps)
    deps.lifecycle.onShutdown('specs.feature_rechecks', async () => stopRechecks())
    const stopOldSpecs = startOldSpecs(deps)
    deps.lifecycle.onShutdown('specs.old_specs', async () => stopOldSpecs())
    // OLD-2: agents say which code is about the business
    const stopCodeSorts = startCodeSorts(deps)
    deps.lifecycle.onShutdown('specs.code_sorts', async () => stopCodeSorts())
    // PAS-1: agents say what the merged work of a project was
    const stopPastWork = startPastWork(deps)
    deps.lifecycle.onShutdown('specs.past_work', async () => stopPastWork())
    // SOU-5: agents say how well tickets and change requests fit the rules
    const stopRuleReasons = startRuleReasons(deps)
    deps.lifecycle.onShutdown('specs.rule_reasons', async () => stopRuleReasons())
    const stopRuleVerdicts = startRuleVerdicts(deps)
    const stopReading = startReading(deps)
    deps.lifecycle.onShutdown('specs.rule_verdicts', async () => stopRuleVerdicts())
    // DPH-5: a second agent looks whether a page is complete
    const stopDepthChecks = startDepthChecks(deps)
    deps.lifecycle.onShutdown('specs.depth_checks', async () => stopDepthChecks())
    // NXT-2: several models answer a question and judge each other
    const stopSeveralAnswers = startSeveralAnswers(deps)
    deps.lifecycle.onShutdown('specs.several_answers', async () => stopSeveralAnswers())
    deps.lifecycle.onShutdown('specs.recovery_reading', async () => stopReading())
    const stopWordChanges = startWordChanges(deps)
    deps.lifecycle.onShutdown('specs.word_changes', async () => stopWordChanges())
    // SOU-3: a page that says another value, name or rule than a moment ago, and an agent that says where else it is meant
    const stopValueChanges = startValueChanges(deps)
    deps.lifecycle.onShutdown('specs.value_changes', async () => stopValueChanges())
    // NXT-1: an agent that looks what follows in other systems
    const stopOutsideActions = startOutsideActions(deps)
    deps.lifecycle.onShutdown('specs.outside_actions', async () => stopOutsideActions())
    // DFT-4: what follows from the answer to a difference between code and documents, until it is carried out
    const stopDifferenceWork = startDifferenceWork(deps)
    deps.lifecycle.onShutdown('drift.differences.work', async () => stopDifferenceWork())
    // OLD-1: the steps of an old system that go on by themselves
    const stopOldSystems = watchOldSystems(deps)
    deps.lifecycle.onShutdown('specs.old_system', async () => stopOldSystems())
    // RPO-15: the agent reads what the fork of a customer does differently
    const stopProductForks = startProductForks(deps)
    deps.lifecycle.onShutdown('specs.product_forks', async () => stopProductForks())
    // RVW-5: the agent writes a question with answers for each finding of a review
    const stopReviewWalks = startReviewWalks(deps)
    deps.lifecycle.onShutdown('specs.review_walk', async () => stopReviewWalks())
    // KNW-4: the agent says what a meeting decided, one part of it after the other
    const stopMeetings = startMeetings(deps)
    deps.lifecycle.onShutdown('specs.meetings', async () => stopMeetings())
    // WHL-2: a person says in words what the tree of a product should be
    const stopTreeAsks = startTreeAsks(deps)
    const stopReportJobKinds = startReportJobKinds(deps)
    deps.lifecycle.onShutdown('specs.recovery_tree_asks', async () => stopTreeAsks())
    deps.lifecycle.onShutdown('specs.recovery_report_weighing', async () => stopReportJobKinds())
    // RVW-6: a person asks the agent whether a comment is right
    const stopCommentChecks = startCommentChecks(deps)
    deps.lifecycle.onShutdown('specs.comment_checks', async () => stopCommentChecks())
    // RUL-6: the agent reads the code of a feature again without seeing its rules
    const stopSecondLooks = startSecondLooks(deps)
    deps.lifecycle.onShutdown('specs.second_look', async () => stopSecondLooks())
    // RPO-12: whoever leaves the organisation is nobody's code owner in it any more
    const stopCodeOwners = startCodeOwners()
    deps.lifecycle.onShutdown('specs.code_owners', async () => stopCodeOwners())
    // RUL-5: the agent asks people who know the work, and reads what they answered
    const stopExpertInterviews = startExpertInterviews(() => expertInterviewsEnv(deps))
    deps.lifecycle.onShutdown('specs.expert_interviews', async () => stopExpertInterviews())
    // SAG-04: project events start automations (both roles enqueue the subscriber's job in the change's transaction);
    // GitHub pushes are taken where the github.webhook job runs (worker)
    const stopAutomations = startAutomationTriggers({ db, logger, bus: config.roles.has('worker') ? deps.git.bus : null, releaseBranches: releaseBranchSwitches(deps), offers: { on: (orgId) => deps.flags.isEnabled('specs.full_depth', { orgId }), now: deps.now } })
    deps.lifecycle.onShutdown('specs.automations', async () => stopAutomations())
    // AUT-2: what happens in projects of Specs, and pushes, start tasks of Cowork that wait for them (as the automations: both roles enqueue)
    const stopTaskTriggers = startTaskTriggers(deps, config.roles.has('worker') ? deps.git.bus : null)
    deps.lifecycle.onShutdown('cowork.task_triggers', async () => stopTaskTriggers())
    // TST-5: a work item done, canceled or deleted resolves the bugs planned in it (both roles enqueue the job)
    const stopTestBugs = startTestBugs(testBugsEnvOf(deps))
    deps.lifecycle.onShutdown('specs.test_bugs', async () => stopTestBugs())
    // SAG-04 M3: an automation's agent job that ends ends its run at once (the watchdog would within 30 seconds)
    const stopRunWatch = startAutomationRunWatch({ db, logger, env: () => automationsEnvOf(deps) })
    deps.lifecycle.onShutdown('specs.automations.runs', async () => stopRunWatch())
    // AUTO-1: an automation whose run-as person leaves the organisation or the project is paused then, with notices
    const stopAccessPauses = startAutomationAccessPauses({ db, logger, env: () => automationsEnvOf(deps) })
    deps.lifecycle.onShutdown('specs.automations.access', async () => stopAccessPauses())
  }
  // SPC-08: the checks' threads, started by the first checks call
  deps.lifecycle.onShutdown('specs.checks', () => closeSpecsChecks())
  deps.lifecycle.onShutdown('specs.contracts', () => closeSpecsContracts())
  deps.lifecycle.onShutdown('specs.table_texts', () => closeTableTexts())
  deps.lifecycle.onShutdown('studio.reading', () => closePackageReading())
  deps.lifecycle.onShutdown('studio.text_checks', () => closeTextChecks())
  const servers = startServers({ deps, publicApp, internalApp, webSockets, internalWebSockets })

  let worker: WorkerHandle | null = null
  if (config.roles.has('worker')) {
    const registry = options.jobRegistry ?? defaultJobRegistry
    registerPlatformJobs(registry, { auditRetentionDays: config.audit.retentionDays, activityRetentionDays: config.audit.activityRetentionDays, metrics: metrics.registry })
    registerKeyJobs(registry, deps.keys, metrics)
    registerGitJobs(registry, deps.git)
    registerPersonGitJobs(registry, deps)
    registerRepositoryRightsJobs(registry, deps.rights)
    registerCommitSigningJobs(registry, deps)
    registerTokenJobs(registry, () => deps.gitTokens)
    registerTokenValidateJobs(registry, () => deps.gitTokens, deps.metrics.registry)
    const gitlabPushes = (orgId: string) => deps.flags.isEnabled('specs.gitlab_pushes', { orgId })
    registerGitLabWebhookJob(registry, () => ({ ...deps.gitTokens, pushesEnabled: gitlabPushes }), () => deps.git.bus)
    registerAzureWebhookJob(registry, () => ({ ...deps.gitTokens, enabled: (orgId) => deps.flags.isEnabled(AZURE_DEVOPS_FLAG, { orgId }) }), () => deps.git.bus)
    registerBitbucketWebhookJob(registry, () => ({ ...deps.gitTokens, enabled: (orgId) => deps.flags.isEnabled(BITBUCKET_FLAG, { orgId }), wholeCommit: wholeCommitOf(deps) }), () => deps.git.bus)
    // RPO-2.2: the pushes of repositories of GitLab, Azure DevOps and Bitbucket without a webhook, looked for every 15 minutes
    registerPushLook(registry, () => pushLookDeps(deps))
    // QAL-1: a default branch that is another one now, and a repository that can be read again
    registerReadAgain(registry, () => pushLookDeps(deps), repositoryIsBack)
    // LST: a main branch that got another name: what names the earlier one follows
    registerMainBranch(registry, () => ({ ...pushLookDeps(deps), audit: deps.auditSink }), {
      reviews: followInReviews, automations: followInAutomations, task_starts: followInTaskStarts, searches: followInSearches, findings: followInFindings,
    })
    registerGitOrgHooks(deps.git)
    registerRunnerJobs(registry, { runners: deps.runners, keys: deps.keys, auditSink: deps.auditSink, metrics: deps.metrics, threads: { machines: deps.threadMachines, copies: deps.threadCopies } })
    // OPS-13: the abuse detector every 5 minutes; the blocklist is read now, so a deploy reloads it and a broken one stops the start
    const abuseMetrics = createAbuseMetrics(metrics.registry)
    if (config.abuse.source) {
      const source = options.abuseSource ?? createAbuseSource(config.abuse.source)
      registerAbuseJobs(registry, { source, blocklist: readBlocklist(), audit: deps.auditSink, metrics: abuseMetrics })
    } else if (config.env === 'staging' || config.env === 'production') {
      logger.warn('No abuse detector runs: PLATFORM_ABUSE_SOURCE names no source (the hosted one comes with OPS-11)', { event: 'abuse_detector_disabled' })
    }
    // OPS-06: workspace volume snapshots every 15 minutes, with their copies to the backup region
    if (config.backups.volumeSnapshots) {
      // The hosted provider (RUNNER_PROVIDER=kubernetes) takes its own snapshots (VolumeSnapshots of the runners' cluster).
      const snapshots = options.volumeSnapshots ?? volumeSnapshotsFor(config) ?? providerSnapshots(deps.runners.provider)
      if (snapshots) registerBackupJobs(registry, { snapshots, backupRegion: config.backups.region, metrics: createBackupMetrics(metrics.registry) })
      else logger.warn('BACKUP_VOLUME_SNAPSHOTS is on, but the runner provider has no volume snapshots: no snapshots are taken', { event: 'backup.snapshot.unavailable', runner_provider: config.runners.provider })
    }
    // PLT-08: closed gateway connections are deleted after 30 days, and stale ones closed
    registerGatewayJobs(registry)
    // PLT-15: a GitHub event a stopped workspace watches wakes it (the github.webhook job runs here).
    const removeGitHubWakes = registerRunnerGitHubWakes({ bus: deps.git.bus, db, runners: deps.runners, rateLimitStore: deps.rateLimitStore, logger, metrics })
    deps.lifecycle.onShutdown('runners.github_wakes', async () => removeGitHubWakes())
    // SPC-01: the onSpecsActivity subscribers' jobs and the daily purge of deleted specs and archived projects
    registerSpecsJobs(registry, { objects: deps.objects, runners: deps.runners })
    // SGN-1: the people of an open approval step, reminded after the days the spec's policy says
    registerApprovalReminderJob(registry, () => approvalsEnv(deps))
    // SCP-8: a theme's case decided Later comes back on its date, and a Yes that shipped is asked about once
    registerThemeCasesJob(registry, () => caseRemindersEnv(deps))
    // FDB-1: what a theme is, some seconds after a change
    registerThemeVerdictJob(registry, () => verdictEnvOf(deps))
    // FDB-3: the message to the people who wrote, where the project lets it go out by itself, and the copies of a deleted address
    registerTellByItselfJob(registry, () => verdictEnvOf(deps))
    registerForgetEmailsJob(registry)
    // BTN-4: what was merged before an alarm began, some seconds after it came
    registerAlarmLookJob(registry, () => alarmLookEnvOf(deps))
    // REG-1: the people whose open point is due in two days, hourly
    registerOpenPointsJob(registry, () => openPointRemindersEnv(deps))
    // RPL-9: the archives of closed systems, read once a year, and their data deleted at its end
    registerClosingJob(registry, () => closingRemindersEnv(deps))
    // IMP-11: features whose end was approved, on their day, hourly
    registerRetirementJob(registry, () => retirementJobEnv(deps))
    // SCP-7: the controls of a regulation that went back, every 15 minutes
    registerControlsJob(registry, () => followControlsEnv(deps))
    // RUL-3: the people for whom rules wait, after 5 and after 10 working days
    registerRuleChecksJob(registry, () => ruleChecksEnv(deps))
    // SCP-6: closes question sets with their last day, and reminds who still has questions
    registerQuestionSetsJob(registry, () => questionSetsEnv(deps))
    // TRC-5: whoever was asked about a source and did not answer, after 5 and after 10 working days
    registerSourceQuestionsJob(registry, () => questionRemindersEnv(deps))
    // DBR-3.2: the agent job behind "Why?" beside a rule, also where this process answers no request
    registerExplainRuleKind()
    // LRN-5: the agent job that tries a proposal for a skill on old questions, there too
    registerSkillTryKind()
    // RPO-16: the agent job that compares the same capability of several systems, there too
    registerCompareFeaturesKind()
    // DSI-2: the company's standards every minute: files read again, exceptions that ended, designs that are due
    registerStandardsJobs(registry, () => standardsSweepEnv(deps))
    // DBR-1.2: an upload read into a repository, its comparison with the project's other repositories (also after a push), and the sweep of lost ones
    registerCodeImportJobs(registry, () => codeImportsEnv(deps), () => comparisonEnv(deps))
    const removeComparisonPushes = registerComparisonPushes(deps.git.bus, comparisonEnv(deps))
    deps.lifecycle.onShutdown('specs.code_imports.pushes', async () => removeComparisonPushes())
    // OLD-8: uploaded test data looked at and made harmless, and the sweep of what its time deletes
    registerTestDataJobs(registry, () => deps)
    // KNW-5: the drafts of drawings that nobody kept
    registerDrawingJobs(registry, () => deps)
    // IMP-9: what a project has on SAP or Salesforce, read from its repositories, and each upgrade held against the vendor's notes
    registerPlatformUpgradeJobs(registry, () => platformEnv(deps))
    // SGN-3: the files people ask for, each made by a process of its own, and the daily sweep of the old ones
    registerDocumentFileJobs(registry, () => documentFilesEnv(deps))
    // SSK-2: the writing-rules skills of the projects made before them, hourly
    registerWritingRulesJob(registry, () => ({ audit: deps.auditSink, limits: deps.config.specs }))
    // TRC-1: the sources that notes of old suggestions name, daily
    registerSourcesFromNotesJob(registry, () => ({ events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }, flagEnabled: (orgId) => deps.flags.isEnabled('specs.requirement_sources', { orgId }) }))
    // RVW-1: the kinds that agents wrote into the text of a comment before a comment had one, daily for a month
    registerKindsFromLabelsJob(registry)
    // SPC-10: the write-back of a work item change to its spec's tasks.md, and specs_work_items every minute
    registerWorkItemJobs(registry)
    startWorkItemsGauge({ db, gauge: metrics.specsWorkItemsTotal, lifecycle: deps.lifecycle, logger })
    // SPC-12: reads of pull requests, the reconciliation, the backfill and the PR comment
    registerPrSyncJobs(registry)
    // SAG-06: drift.pull_request (one pull request head) and drift.github_write (one check run or comment write); SYNC-6: drift.command (a /nexgile drift comment)
    registerDriftJobs(registry, () => driftEnv(deps))
    // PRQ-1: review.pull_request, review.run, review.show, review.fix_command, review.fix_show and the daily review.retention; reviews that this instance works on go on in another one
    const review = reviewEnv(deps)
    registerReviewJobs(registry, () => review)
    // DOR-9: cowork.comment_command and cowork.comment_command_show
    const commands = commandsEnv(deps)
    registerCommandJobs(registry, () => commands)
    deps.lifecycle.onShutdown('review.runs', () => handOnReviews())
    // SCN-2: code_search.run, code_search.due every half a minute and the daily code_search.retention; searches that this instance works on go on in another one
    const search = searchEnv(deps)
    registerCodeSearchJobs(registry, () => search)
    deps.lifecycle.onShutdown('code_search.runs', () => handOnSearches())
    // SCN-7: public_code.retention, daily
    const publicCode = publicCodeEnv(deps)
    registerPublicCodeJobs(registry, () => publicCode)
    // SAG-01: agent job dispatch, the watchdog of a lost job, and the yearly retention of job rows
    registerAgentJobJobs(registry)
    // The jobs this instance waits for go on in their runners: another instance takes them over
    deps.lifecycle.onShutdown('specs.agent_jobs.waits', () => handOnAgentJobs())
    // TST-4.2: tests.agent_run.execution (one execution's turn of Run with agent) and its watchdog
    registerTestAgentJobs(registry)
    // DBR-10: specs.lost_programs.session (the agent goes through a program whose source is lost) and its watchdog
    registerLostProgramJobs(registry)
    // RUL-8: tests.rule_points (the open points of rules that the running system does not follow)
    registerRulePointsJob(registry, () => ({ db: deps.db, logger: deps.logger, points: openPointsEnv(deps), ruleTests: testsJobEnv(deps).ruleTests }))
    // DOC-1.2: specs.feature_update (one feature's update of one finish of a spec)
    registerFeatureUpdateJobs(registry)
    // MAP-4: specs.design_update (one design's update of one finish of a spec)
    registerDesignUpdateJobs(registry, featureUpdatesEnv)
    // IMP-5: an urgent fix's pull request and draft, the daily look at open ones, and the reminders of owed specs
    registerUrgentFixJobs(registry, () => urgentFixesEnv(deps))
    registerRequestReminders(registry, () => requestRemindersEnv(deps))
    // SGN-9: the owners are told of what somebody who left looked after
    registerHandoverJobs(registry, () => deps)
    // SGN-2: guests whose last day is over, every minute, and the daily tidying up
    registerGuestJobs(registry, () => guestExpiryEnv(deps))
    // HND-02: handoff.dispatch, handoff.watchdog and handoff.resync
    registerHandoffJobs(registry)
    // DOR-1: cowork_threads.work, .stop, .watchdog, .resync and .room
    registerCoworkThreadJobs(registry)
    // DOR-2: cowork_threads.tell
    registerCallbackJob(registry)
    // AUT-1: cowork.start_tasks (what came in for the tasks of a workspace goes to its runner), its sweep and the daily cleanup
    registerTaskStartJobs(registry, () => taskStartsEnvOf(deps))
    // AUT-2: cowork.task_edit, .task_push_files, .task_alarms, .task_tickets and .task_chats (what a trigger of a task waited for)
    registerTaskTriggerJobs(registry, () => deps)
    // CWK-5: the videos of the runs whose days are over, once a day
    registerFilmJobs(registry, () => deps)
    // SAG-04: automations.schedule, .event, .push and .debounce (the runs triggers start)
    registerAutomationJobs(registry, () => automationsEnvOf(deps))
    // SAG-04: automations.run, .run_watchdog, .stop, .webhook_retry and the daily .retention (the actions)
    registerAutomationActionJobs(registry, () => ({ ...automationsEnvOf(deps), actions: automationActionsOf(deps) }))
    // SAG-07: a push to a default branch refreshes the code index of each workspace that checks it out
    registerCodeIndexJobs(registry, () => codeIndexEnvOf(deps))
    const removeCodeIndexPushes = registerCodeIndexPushes({ bus: deps.git.bus, db, logger, enabled: (orgId) => deps.flags.isEnabled('specs.code_index', { orgId }) })
    deps.lifecycle.onShutdown('code_index.pushes', async () => removeCodeIndexPushes())
    // WIS-1: the code index of the platform: built after each push, and settled each minute
    const hostedCode = hostedCodeEnvOf({ ...deps, quotas: deps.usage.quotas })
    registerHostedCodeJobs(registry, { env: () => hostedCode })
    const removeHostedPushes = followHostedPushes(hostedCode, deps.git.bus)
    deps.lifecycle.onShutdown('code_index.hosted_pushes', async () => removeHostedPushes())
    // MCH-3: environments that are built ahead: their builds, the nights, the changes of their default branches, and what nobody needs any more
    const environments = environmentsEnvOf(deps)
    const proposals = proposalsEnvOf(deps, environments)
    registerEnvironmentJobs(registry, { env: () => environments, proposals: () => proposals, host: () => repoSyncHost(deps, 'spec_link_check') })
    const removeEnvironmentPushes = followPushes({ ...environments, bus: deps.git.bus })
    deps.lifecycle.onShutdown('environments.pushes', async () => removeEnvironmentPushes())
    registerStorageJobs(registry, deps.objects, {
      store: deps.objectStore,
      replica: deps.objectReplica,
      classes: deps.objects.classes,
      auditSink: deps.auditSink,
      metrics: createStorageMetrics(metrics.registry),
    })
    // WEB-14: unfinished transfers expire after a day; rows go after 30 days
    registerFileTransferJobs(registry, deps.objects)
    // CLI-5: a workspace makes the chat that a person sent; what never came to its end goes after a day
    registerChatMoveJobs(registry, () => deps)
    // SHW-1: preview addresses whose time is over
    registerPreviewJobs(registry, () => deps)
    registerPublicationJobs(registry, () => deps)
    registerComputerJobs(registry, () => deps)
    // SHW-4: shared chats whose day is over, or whose people are gone
    registerSharedChatJobs(registry, () => deps)
    // SAG-02: uploaded knowledge files are converted (in a child process or the extract service), checked and indexed
    const knowledgeExtractor = extractorFor(config.knowledge, { onResult: (result) => metrics.knowledgeExtractRequests.inc({ result }) })
    const knowledgeRefuses = async (orgId: string, contentType: string) => (await deps.objects.classes.knowledge?.refuses?.(orgId, contentType)) ?? false
    const knowledgePlaces = conversionPlaces(() => config.knowledge.ingestConcurrency)
    const knowledgeDeps = {
      objects: deps.objects,
      originals: deps.originals,
      extractor: knowledgeExtractor,
      config: config.knowledge,
      enabled: (orgId: string) => deps.flags.isEnabled('specs.knowledge', { orgId }),
      scans: { enabled: (orgId: string) => deps.flags.isEnabled('specs.knowledge_scans', { orgId }), maxPages: config.knowledge.ocrMaxPages },
      long: longFilesOf(deps),
      auditSink: deps.auditSink,
      onActivityJob: (subscriber: string) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    }
    registerKnowledgeJobs(registry, { ...knowledgeDeps, metrics: { ingest: metrics.knowledgeIngest, seconds: metrics.knowledgeIngestSeconds, notes: metrics.knowledgeReadingNotes } }, knowledgePlaces)
    // DRD-5: the scanned pages of the files above are read in the background, one run at a time, after everything else
    registerRecogniseJobs(registry, { ...knowledgeDeps, metrics: { pages: metrics.knowledgeRecognisedPages, seconds: metrics.knowledgeRecogniseSeconds } })
    // DRD-14: recorded meetings are written down, one at a time, and their transcripts take their place
    registerTranscribeJobs(registry, {
      objects: deps.objects,
      transcriber: deps.knowledgeTranscriber,
      enabled: (orgId) => deps.flags.isEnabled('specs.knowledge', { orgId }) && deps.flags.isEnabled('specs.knowledge_recordings', { orgId }),
      auditSink: deps.auditSink,
      metrics: { recordings: metrics.knowledgeRecordings, pace: metrics.knowledgeRecordingPace },
    })
    // DRD-5: a file's text with what a person corrected on its scanned pages
    registerPageTextsJob(registry, knowledgeDeps)
    // DSI-6: files that waited 7 days for a decision about their personal data go; files stored before it are checked once
    registerPersonalDataJobs(registry, knowledgeDeps, knowledgePlaces)
    const asksReaders = (orgId: string) => deps.flags.isEnabled('specs.knowledge_source_permissions', { orgId })
    // SRC-5: connected sources are listed and copied page by page, by the connectors registered in `deps.knowledgeConnectors` (SRC-3 and later)
    registerSyncJobs(registry, {
      connectors: deps.knowledgeConnectors,
      objects: deps.objects,
      originals: deps.originals,
      keys: deps.keys,
      config: config.knowledge,
      enabled: (orgId) => deps.flags.isEnabled('specs.knowledge_sync', { orgId }),
      asksReaders,
      refuses: knowledgeRefuses,
      limitOf: (orgId, contentType) => fileLimit(knowledgeDeps, orgId, contentType),
      audit: deps.auditSink,
      onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
      notifier: deps.notifier,
      metrics: { items: metrics.knowledgeSyncItems, bytes: metrics.knowledgeSyncBytes, waits: metrics.knowledgeSyncWaits, runs: metrics.knowledgeSyncRuns },
    })
    // SRC-6.3: who may read the copied files is read again at their sources within the day
    registerReadersJobs(registry, { db, connectors: deps.knowledgeConnectors, enabled: asksReaders, now: deps.now, logger })
    // SRC-9: each connection is checked once a day, and its people are told before its access ends
    registerConnectionCareJobs(registry, { connections: deps.knowledgeConnections, notifier: deps.notifier })
    // END-5: whoever looks after something that ends by itself is told in time, and once it is over
    registerEndingJobs(registry, {
      notifier: deps.notifier,
      logger,
      now: deps.now,
      enabled: (kind, orgId) => {
        const isOn = (flag: FlagKey) => deps.flags.isEnabled(flag, { orgId })
        if (kind === 'own_secret') return isOn(PERSONAL_SECRETS_FLAG)
        if (kind === 'publishing') return isOn('specs.enabled') && isOn(PUBLISHING_FLAG)
        if (kind === 'tracker') return isOn('specs.enabled') && isOn(TRACKERS_FLAG) && isOn(TRACKER_SENDING_FLAG)
        return kind !== 'outside_agent' || studioRegistryOn(orgId)
      },
    })
    // KNW-6: the meetings that people chose are looked for every 5 minutes, with the account of each
    const readsMeetings = meetingsEnv(deps)
    registerMeetingJobs(registry, {
      connections: deps.knowledgeConnections,
      objects: deps.objects,
      knowledge: { audit: deps.auditSink, config: config.knowledge, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }), onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }) },
      notifier: deps.notifier,
      haveRead: (asked) => readArrived(readsMeetings, asked),
    })
    // SRC-10: a relay that is not heard of any more
    registerRelayJobs(registry, { notifier: deps.notifier, logger, now: deps.now, enabled: (orgId) => deps.relays.enabled(orgId) })
    // MCH-10: a machine of an organisation that is away, whose disk fills up or whose program is too old
    registerMachinesWatch(registry, { notifier: deps.notifier, logger, now: deps.now, enabled: (orgId) => deps.ownMachines.isOn(orgId) })
    // MCH-11: one whose people had time to push stops now
    registerMachinesEmpty(registry, { service: deps.ownMachines.service, logger, now: deps.now })
    // DRD-11: the files attached to a saved email become files beside it
    registerAttachmentsJob(registry, { ...knowledgeDeps, refuses: knowledgeRefuses, audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }), onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }) }, knowledgePlaces)
    // SRC-5: knowledge_sync_late_seconds every minute
    startSyncLateGauge({ db, enabled: (orgId) => deps.flags.isEnabled('specs.knowledge_sync', { orgId }), gauge: metrics.knowledgeSyncLate, lifecycle: deps.lifecycle, logger })
    // DRD-8: a file's text with the descriptions of its pictures that a person confirmed
    registerPicturesJob(registry, knowledgeDeps, knowledgePlaces)
    // SRC-2: the copies of a removed connection, when the person asked for them to go too
    registerSourceRemovalJob(registry)
    // SRC-19: files that are gone at their source go when its rule says so, and what is left of a removed file with them
    registerRemoveGoneJobs(registry, { audit: deps.auditSink })
    registerRemovalJob(registry, { objects: deps.objects })
    // SRC-11: the copies of a source of which only the text is kept from now on
    registerLetGoJob(registry, { objects: deps.objects })
    registerLabelContentsJob(registry, { objects: deps.objects, auditSink: deps.auditSink })
    // JSY-1.1: tickets are read from the organisation's Jira page by page, and those of a removed project deleted
    const trackerMetrics = { tickets: metrics.trackerTickets, waits: metrics.trackerWaits, runs: metrics.trackerRuns }
    const trackerComments = commentsOnOf(deps)
    registerTrackerJobs(registry, { connections: deps.knowledgeConnections, enabled: (orgId) => deps.flags.isEnabled(TRACKERS_FLAG, { orgId }), comments: trackerComments, metrics: trackerMetrics })
    registerTrackerRemovalJob(registry)
    // JSY-2.1: what a ticket says is applied to its work item, the tickets that a webhook named are read, and the webhooks looked after
    registerTrackerSyncJobs(registry, {
      connections: deps.knowledgeConnections,
      auditSink: deps.auditSink,
      publicUrl: config.publicUrl,
      enabled: (orgId) => syncEnabled(deps, orgId),
      comments: trackerComments,
      onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
      metrics: trackerMetrics,
      syncMetrics: { changes: metrics.trackerChanges, checks: metrics.trackerWebhookChecks },
    })
    // JSY-2.2: what a person or an agent changed in a work item is sent to its ticket
    const trackerSending = {
      connections: deps.knowledgeConnections,
      auditSink: deps.auditSink,
      publicUrl: config.publicUrl,
      enabled: (orgId: string) => sendingEnabled(deps, orgId),
      onActivityJob: (subscriber: string) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
      sends: metrics.trackerSends,
    }
    registerTrackerSendingJobs(registry, trackerSending)
    // DOR-7: what happens in a ticket that an agent works on, or is asked to, and its comments there
    registerTicketAgentJobs(registry, ticketAgentsEnvOf(deps))
    // DOR-4: what people write to the bot of a chat program, and what it says there
    registerCoworkChatJobs(registry, chatEnvOf(deps))
    // DOR-5: the lines to chat programs that cannot reach us
    const endChatLines = holdChatLines(deps)
    deps.lifecycle.onShutdown('cowork_chat.lines', endChatLines)
    // the tickets of a whole spec: one for the spec, one for each requirement and one for each work item
    registerTrackerLevelsJobs(registry, { ...trackerSending, check: specsCheckOf(deps), scope: (orgId, userId) => scopeOn(deps.flags, orgId, userId) })
    // DSI-5: the files in Figma whose frames requirements show, asked for when they are due or their webhook says so
    registerFigmaJobs(registry, () => ({
      connections: deps.knowledgeConnections,
      objects: deps.objects,
      enabled: (orgId) => deps.flags.isEnabled(FIGMA_FRAMES_FLAG, { orgId }),
      publicUrl: config.publicUrl,
      tell: { events: { audit: deps.auditSink, onActivityJob: (subscriber) => metrics.specsActivityJobsEnqueued.inc({ subscriber }) }, notifier: createSpecsNotifier(deps.notifier) },
      metrics: { reads: metrics.figmaReads, frames: metrics.figmaFrames },
    }))
    // SRC-17: approved specs written to Confluence and SharePoint, when an approval or a person made them due
    registerPublishJobs(registry, () => ({
      targets: deps.knowledgeConnections,
      objects: deps.objects,
      enabled: (orgId) => deps.flags.isEnabled(PUBLISHING_FLAG, { orgId }),
      asksAboutMarks: (orgId) => deps.flags.isEnabled(RESTRICTED_FLAG, { orgId }),
      // SRC-18: what somebody changed there, as suggestions and comments
      edits: { suggestions: suggestionsEnv(deps), comments: commentsEnv(deps), enabled: (orgId) => deps.flags.isEnabled(PUBLISHED_EDITS_FLAG, { orgId }) },
      publicUrl: config.publicUrl,
      publications: metrics.specPublications,
    }))
    // DRD-1: files an older converter read, read again when an operator asks (bun run admin knowledge reconvert)
    registerReconvertJob(registry, { ...knowledgeDeps, metrics: { files: metrics.knowledgeReconvert, notes: metrics.knowledgeReadingNotes } }, knowledgePlaces)
    // LNG-1.2: each passage gets its vector for the search by meaning, from the model beside this service or in the extract service
    registerEmbedJob(registry, {
      embedder: deps.embedder,
      enabled: (orgId) => deps.flags.isEnabled('specs.knowledge_meaning', orgId ? { orgId } : undefined),
      fillPercent: config.knowledge.embedFillPercent,
      metrics: { passages: metrics.knowledgeEmbedPassages, seconds: metrics.knowledgeEmbedSeconds },
    })
    // REG-2: files whose texts say nearly the same, every 15 seconds
    registerCompareJob(registry)
    registerStatesJob(registry)
    // TRC-4: the days a text names for itself, every minute; and who is told of what ends, every hour
    registerReadDaysJob(registry)
    const tellOfSources = {
      events: { audit: deps.auditSink, onActivityJob: (subscriber: string) => metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
      notifier: createSpecsNotifier(deps.notifier),
    }
    registerSourceChangesJob(registry, tellOfSources)
    registerValidityJob(registry, tellOfSources)
    // KB-3: a note written in the editor is checked and indexed from its document
    registerDocumentIndexJob(registry, { enabled: (orgId) => deps.flags.isEnabled('specs.knowledge', { orgId }), auditSink: deps.auditSink })
    if (extractUnisolated(config.knowledge, config.env)) {
      logger.warn('Knowledge files are converted in a child process of platform-api, which shares its network: set KNOWLEDGE_EXTRACT_MODE=service with the extract service', {
        event: 'knowledge.extract_unisolated',
        mode: config.knowledge.extractMode,
      })
    }
    // SPC-17: each attachment's inspection, and the daily sweep of deleted, abandoned and refused attachments
    registerAttachmentJobs(registry, () => ({ objects: deps.objects, auditSink: deps.auditSink, metrics: createAttachmentMetrics(metrics.registry) }))
    // LST-4: work from outside that lies still, every minute
    startWaitingGauge({ db, gauge: metrics.coworkWaitingSeconds, lifecycle: deps.lifecycle, logger })
    // SAG-02: knowledge_chunks every minute
    startKnowledgeChunksGauge({ db, gauge: metrics.knowledgeChunks, waiting: deps.embedder ? metrics.knowledgePassagesWaiting : null, lifecycle: deps.lifecycle, logger })
    // WEB-16: source sign-in rows go a day after they expired
    registerSourceSignInJobs(registry)
    registerBrowserSignInJobs(registry, deps.browserSignIns)
    registerAddressListJobs(registry)
    registerInstallationJobs(registry, deps.installation, config.installation.updatesUrl !== null)
    registerCloudSignInJobs(registry)
    registerCustomerKeyJobs(registry, () => deps.customerKeys)
    registerMessageRuleJobs(registry)
    // PLT-18: verified domains are looked up again every day; 7 days without the record and they lapse
    registerSsoJobs(registry, () => ({ sso: deps.sso, keys: deps.keys, auditSink: deps.auditSink, notifier: deps.notifier, logger }))
    // HND-06: unused OAuth clients and long-expired requests, codes, tokens and revoked grants go daily; a person's
    // grants are part of their personal export, and are revoked and deleted with their account (`oauth.person`)
    registerOAuthJobs(registry)
    registerOAuthExportPart()
    registerOAuthDeletionStep()
    // SPC-13: an organisation's export holds the documents of its specs projects as files
    registerSpecsOrgExportPart()
    // SPC-05: a person's comments and read markers are part of their personal export
    registerCommentsExportPart()
    // SPC-11: a person's saved views are part of their personal export
    registerSavedViewsExportPart()
    // SPC-17: a person's attachments and their files are part of their personal export
    registerAttachmentsExportPart()
    // KNW-3: what the person keeps for themselves
    registerPrivateAreaExportPart()
    // DFT-1: what the person asked and decided about differences between code and documents
    registerDifferencesExportPart()
    // SAG-05: outsiders' names and emails leave feedback items after FEEDBACK_SUBMITTER_RETENTION_DAYS; feedback is part
    // of the organisation export and of the sender's personal export; a deleted person's items show "Deleted user"
    registerFeedbackJobs(registry, { retentionDays: config.feedback.submitterRetentionDays })
    // BTN-3: the test messages of feedback buttons, a day after they came
    registerFeedbackTestsJob(registry)
    // SAG-05: each feedback file's inspection, and the daily sweep of abandoned and refused ones
    registerFeedbackAttachmentJobs(registry, () => ({ objects: deps.objects, auditSink: deps.auditSink, metrics: createFeedbackAttachmentMetrics(metrics.registry) }))
    registerFeedbackExportParts()
    registerFeedbackDeletionStep()
    // QAL-1: the name of a deleted person in the notices of others, in what says who answered what, and in mentions
    registerNotificationsDeletionStep()
    registerRuleChecksDeletionStep()
    registerCommentsDeletionStep()
    registerQuestionSetsDeletionStep()
    registerPageAlertsDeletionStep()
    // END-5: and the name that somebody has from today, in the same places
    registerHandoverRenameStep()
    registerRenamedJob(registry, () => deps.db)
    // SAG-03: library changes reach running cloud workspaces (skills:syncLibrary); rejected versions go after 30 days
    registerSkillsLibraryJobs(registry, () => ({ runnerCalls: deps.runnerCalls, objects: deps.objects }))
    // STU-2: a project of Studio is gone 30 days after somebody deleted it
    registerStudioJobs(registry)
    // STU-3: old chats with Studio's assistant go, and an answer ends whose instance went away
    registerStudioAssistantJobs(registry, config.specsAgent.chatRetentionDays, () => assistantEnvOf(deps))
    registerStudioRuntimeJobs(registry)
    // LIB-1: the agents of other platforms are asked for their cards
    registerStudioRegistryJobs(registry, studioRegistryOn)
    // BLD-7: is there a newer version of a skill where it came from
    // WIS-4: the databases that a chat can ask: their checks, and what is over
    registerDataJobs(registry, () => dataEnv(deps), (orgId, connectionId) => lookAfterRead(mapWatchEnv(deps), orgId, connectionId))
    // USE-6: the numbers of the company map that somebody watches
    registerWatchedNumberJobs(registry, () => dataEnv(deps))
    // PRV-4: how the databases are, and whether answers by the clock and drafts come in time, every minute
    startDataHealth(deps)
    // CMP-3: the databases of Cowork come into the list of sources of the company map
    registerCompanySourceJobs(registry, () => companySourcesEnv(deps))
    // ONE-3: lists of the company map without a common number are matched, those that somebody keeps each night
    registerMatchJobs(registry, () => matchEnv(deps))
    // CMP-6: notes on databases and terms of Specs become entries of the company map
    registerCompanyNoteJobs(registry, () => notesEnv(deps))
    // USE-5: which words of the company map stand in the documents of Specs
    registerMapReadJobs(registry, () => mapReadsEnv(deps))
    // DRF-1: the agent that drafts the company map
    registerDraftJobs(registry, () => draftEnv(deps))
    // CMP-7: who uses an entry of the company map hears that it gives other numbers
    registerCompanyMapTellJob(registry, () => tellEnv(deps))
    // CMP-8: what changed in a source stops the entries of the map that rest on it
    registerMapWatchJobs(registry, () => mapWatchEnv(deps))
    // USE-9: a repository as the home of the company map
    const homeFiles = new MapFiles()
    registerHomeJobs(registry, () => homeEnv(deps, homeFiles))
    const removeHomePushes = registerHomePushes({ bus: deps.git.bus, db, queue: deps.git.queue, now: deps.now, isOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }) })
    deps.lifecycle.onShutdown('company_map.home', async () => { removeHomePushes(); homeFiles.close() })
    // PRV-2: questions with known answers
    registerQualityJobs(registry, () => qualityEnv(deps), (orgId) => settleAll(wrongEnv(deps), orgId))
    // DRF-5: why an answer that somebody called wrong is as it is
    registerWrongJobs(registry, () => wrongEnv(deps))
    // PRQ-4, PRQ-5: the list of pull requests is read from the Git hosts when somebody looks at it, and reviews of people go there; what happens there is noted
    registerAllPullRequestJobs(registry, () => deps)
    const removePullRequestEvents = registerPullRequestEvents({ bus: deps.git.bus, db, now: deps.now, isOn: (orgId) => deps.flags.isEnabled(PULL_REQUESTS_FLAG, { orgId }) })
    deps.lifecycle.onShutdown('pull_requests.events', async () => removePullRequestEvents())
    // CTL-11: the numbers that show whether it helps, once a day
    registerBenefitJobs(registry, () => benefitEnv(deps))
    // WIS-3: the wikis of repositories: a run, a few minutes at a time, and every half a minute what is due
    registerWikiJobs(registry, () => ({ ...wikiEnv(deps), audit: deps.auditSink }))
    const removeWikiGit = registerWikiGit({ bus: deps.git.bus, db, now: deps.now, isOn: (orgId) => deps.flags.isEnabled(WIKI_FLAG, { orgId }) })
    deps.lifecycle.onShutdown('wiki.git', async () => removeWikiGit())
    // CTL-14: marketplaces and plugins of organisations are read, and looked at once a day
    registerOrgPluginJobs(registry, { env: () => orgPluginsEnv(deps), isOn: pluginRulesOn })
    registerStudioSkillSourceJobs(registry, { env: () => skillsEnv(deps), enabled: studioRegistryOn })
    // SCN-1: who hears of new security findings, and accepted ones whose last day is over
    registerSecurityFindingJobs(registry, deps, findingsEnv(deps))
    // SCN-3: other scanners are read every hour and hear what people say here; the pull requests of a group begin one after the other
    registerSourceJobs(registry, sourcesEnv(deps), batchesEnv(deps), { db, pullRequests: runPullRequests(deps) })
    // SCN-4: the packages of every repository, read from its lock files after each push, and the open database of weaknesses, once a day
    const packages = packagesEnv(deps)
    registerPackageJobs(registry, packages, deps)
    const removePackagePushes = followPackagePushes(packages, deps.git.bus)
    deps.lifecycle.onShutdown('security.packages', async () => removePackagePushes())
    // AUT-6: alarms become incidents, an agent looks into each, and the channel of the team hears what it found
    registerIncidentJobs(registry, incidentsEnvOf(deps))
    // SCN-6: an attack-test run is carried out — the model probes the target through the run's gateway and writes the findings and the report
    registerAttackTestJobs(registry, () => attackTestEnv(deps))
    // EVA-7: looks at the work of agents, and changes for what they find, that begin by themselves
    registerLookAround(registry, () => ({ env: improveEnv(deps), logger: deps.logger, enabled: studioQualityOn }))
    // EVA-8: people and chats hear once a day or once a week what is new about the findings of their agents
    registerFindingsTell(registry, () => ({ ...improveEnv(deps), db, publicUrl: config.publicUrl, notifier: deps.notifier, logger: deps.logger, enabled: studioQualityOn }))
    // OBS-5: the email of each Monday about all Runtimes, for those who want it
    registerAllRuntimesWeekly(registry, () => ({
      db, now: deps.now, notifier: deps.notifier, logger: deps.logger, places: deps.packagePlaces, enabled: (orgId) => deps.flags.isEnabled('studio.enabled', { orgId }) && deps.flags.isEnabled('studio.gaps.obs', { orgId }),
    }))
    registerStudioExportPart((tx, c, value) => deps.keys.decryptForOrg(tx, c, value))
    // HST-1: the Runtimes for trials; before the rows of a deleted organisation go, its trial is taken away where it runs
    if (config.trials) {
      const machines = trialMachinesFor(config, config.trials, logger)
      deps.lifecycle.onShutdown('studio.trials', () => machines.close?.())
      const trials = trialEnv(deps, config.trials, machines)
      registerStudioTrialJobs(registry, () => trials)
      registerTrialDeletionStep()
    }
    // RDY-6: the Runtimes for real work, each made and followed in its region
    if (config.hosted) {
      const { hosted } = config
      const places = hostedPlaces(config, hosted, logger, deps.now)
      for (const [code, { machines }] of places) deps.lifecycle.onShutdown(`studio.hosted.${code}`, () => machines.close?.())
      const [env, domains] = [hostedEnv(deps, hosted, places), domainsEnv(deps, hosted)]
      registerStudioHostedJobs(registry, () => env, () => domains)
      // RDY-8: what is measured of them from outside, and who of ours may look inside
      const watch = hostedWatchEnv(deps, hosted)
      registerHostedWatchJobs(registry, () => watch)
      registerHostedDeletionStep()
    }
    registerStudioDeletionStep()
    // LIB-4: whoever has a copy of a project that was taken back is told
    registerStudioGivenJobs(registry, () => ({ notifier: deps.notifier, now: deps.now }))
    // STU-11: each version of a connected project is a commit, and a push that changes its folder is a version
    registerStudioGitJobs(registry, () => studioGitEnv(deps))
    // BLD-9: the pull requests with which one branch of a project is brought into another
    registerPromotionJobs(registry, () => studioGitEnv(deps))
    // CAG-2: nexgile-work-item, approved and For everyone, in each new organisation's library
    registerSeedBuiltinJob(registry, () => ({
      library: (log) => ({ db, objects: deps.objects, audit: deps.auditSink, notifier: deps.notifier, metrics: { publish: deps.metrics.skillsLibraryPublish, bundleBytes: deps.metrics.skillsLibraryBundleBytes }, log }),
      enabled: (orgId) => deps.flags.isEnabled('specs.skills_library', { orgId }),
    }))
    // SAG-09: Ask the agent chats go 24 hours after Delete chat and after SPECS_AGENT_CHAT_RETENTION_DAYS without use;
    // they are part of their owner's personal export only, and go with their owner's account (`agent_chat.person`)
    // (AGT-4.2: the files of their questions go with them)
    registerAgentChatJobs(registry, { retentionDays: config.specsAgent.chatRetentionDays, objects: deps.objects })
    // SAG-09: an answer still streaming two minutes after its turn's timeout ends `failed` / `lost`
    registerAgentChatTurnJobs(registry)
    // TIM-1: whoever closed the page while the agent wrote is told how it ended
    registerAgentChatWorkNoticeJob(registry, () => createSpecsNotifier(deps.notifier))
    registerAgentChatExportPart()
    registerAgentChatDeletionStep(deps.objects)
    // AGT-4.2: each file attached to a question is converted as a knowledge file is (the same extractor), and the daily
    // sweep removes abandoned, refused and unsent files and objects left without their row
    registerChatAttachmentJobs(registry, () => ({
      objects: deps.objects,
      extractor: knowledgeExtractor,
      concurrency: config.knowledge.ingestConcurrency,
      metrics: createChatAttachmentMetrics(metrics.registry),
    }))
    // SAG-05 M3: the dispatcher builds Suggest themes' prompt and turns its answer into theme proposals
    registerGroupFeedbackKind()
    registerDescribeDrawingsKind()
    // TRC-8: the chapters of a long file
    registerDescribeChaptersKind()
    // JSY-5: the approvals in an old file
    registerReadPastVersionsKind()
    registerAutomationExportParts()
    registerSkillProposalsExportPart()
    registerArrivingMeetingsExportPart()
    registerKnowledgeWordsExportPart()
    registerReplacementWordsExportPart()
    registerCodeWordsExportPart()
    registerProjectWordsExportPart()
    registerRunChangesExportPart()
    registerCoworkThreadsExportPart()
    // TIM-4: what a person asked for that needed a workspace
    registerWorkspaceLineExportPart()
    // AUT-1: the addresses that a person made for tasks
    registerTaskAddressesExportPart()
    registerChatAccountsExportPart()
    registerInnerSystemsExportPart()
    // CTL-7: where a person signed in with their own account
    registerSourceSignInsExportPart()
    // CTL-8: the names of the person's own secrets
    registerOwnSecretsExportPart()
    registerAddressListsExportPart()
    registerMessageRulesExportPart()
    registerEditorSettingsExportPart(deps.keys)
    // SHW-3: the creations that a person published, and what they wrote into published pages
    registerPublishedPagesExportPart()
    registerComputersExportPart()
    registerTalkExportPart()
    // MCH-1: the machines of threads that a person started or asked to keep
    registerThreadMachinesExportPart()
    registerOwnUseExportPart()
    registerTestsExportPart()
    // SCN-1: the list of findings, and what a person said about them
    registerSecurityExportParts(deps.git)
    // SCN-2: the searches of repositories, and those that a person started
    registerSearchExportParts(deps.git)
    // AUT-6: the incidents that agents looked into
    registerIncidentExportParts(deps.git)
    registerPublicCodeExportPart(deps.git)
    // MCH-3: the environments with their builds, what a person started of them, and the copies of disks when an organisation goes
    registerEnvironmentsPrivacy(deps.git, () => environments)
    // PRQ-4: the files of pull requests that a person marked as read
    registerPullRequestExportPart()
    // CTL-11: the numbers that show whether it helps
    registerBenefitExportParts()
    registerRepositoryRightsExportPart()
    // WIS-3: the wikis of repositories, and the parts of pages that a person wrote
    registerWikiExportParts(deps.git)
    // WIS-4: the databases that a chat can ask, and what a person asked them
    registerDataExportParts()
    registerMapAskExportParts()
    registerMapWordsExportPart()
    // CMP-3: the sources of the company map
    registerSourcesExportParts()
    registerMatchExportParts()
    registerQualityExportParts()
    registerWrongExportParts()
    registerDraftExportParts()
    registerWatchedNumberExportParts()
    // CMP-1: the company map, and what a person decided about it
    registerCompanyMapExportParts()
    registerCompanyModelExportParts()
    registerCompanyNoteExportParts()
    // SCP-6, QAL-4: what the person answered to questions, and what they said while a project was planned
    registerQuestionAnswersExportPart()
    registerPlanWordsExportPart()
    registerAutomationDeletionStep(() => ({ ...automationsEnvOf(deps), log: logger }))
    // OPS-16: flag changes are kept a year
    registerFlagJobs(registry)
    // PLT-12: the email outbox every 5 seconds, and the retention of notifications and emails
    registerNotificationJobs(registry, {
      provider: deps.emailProvider,
      authorizer: deps.authorizer,
      decryptForOrg: (tx, c, value) => deps.keys.decryptForOrg(tx, c, value),
      auditSink: deps.auditSink,
      metrics: deps.notificationMetrics,
      from: config.email.from,
      replyTo: config.email.replyTo,
      publicUrl: config.publicUrl,
      isSingleOrg: config.singleOrg,
      maxPerMinute: config.email.maxPerMinute,
      limits: { perRecipientPerHour: config.email.maxPerPersonHour },
      unsubscribeKey: config.notifications.unsubscribeKey,
      tellsPeople: (orgId) => deps.flags.isEnabled(TOLD_FLAG, { orgId }),
      speaks: speaksFor(deps.flags),
    })
    // EVR-1: messages on phones and computers
    registerPushJobs(registry, () => deps.push.sender(deps.runnerCalls))
    deps.lifecycle.onShutdown('email.provider', async () => deps.emailProvider.close?.())
    // OPS-14: the emails of the subprocessor-change list, and the daily deletion of entries left unconfirmed
    registerSubprocessorListJobs(registry, {
      provider: deps.emailProvider,
      auditSink: deps.auditSink,
      from: config.email.from,
      replyTo: config.email.replyTo,
      publicUrl: config.publicUrl,
      unsubscribeKey: config.notifications.unsubscribeKey,
    })
    // OPS-07: the email that tells a person their account was deleted
    registerAccountEmailJob(registry, {
      provider: deps.emailProvider,
      auditSink: deps.auditSink,
      from: config.email.from,
      replyTo: config.email.replyTo,
      publicUrl: config.publicUrl,
      speaks: speaksFor(deps.flags),
    })
    // PLT-11: runner time, members, quota warnings and stops, rollup reconciliation, retention
    registerUsageJobs(registry, deps.usage, deps.runners)
    // PLT-14: expiry notices and api_token.expired rows (hourly), ended tokens deleted after 30 days (daily)
    registerApiTokenJobs(registry, { db, notifier: deps.notifier, auditSink: deps.auditSink })
    // SPC-02: the hourly clean-up of collaboration tickets
    registerCollabJobs(registry)
    // SPC-06: the hourly retention of document versions
    // RPL-6: the differences of compared runs older than 90 days, daily
    registerParityRunJobs(registry)
    registerVersionJobs(registry, { config: config.specsVersions, auditSink: deps.auditSink, metrics: { pruned: metrics.specsVersionsPruned } })
    // SPC-13: exports to a repository (resumed from their last step) and the hourly sweep of abandoned ones
    registerRepoSyncJobs(registry, { env: () => exportEnv(deps), enabled: (orgId) => deps.flags.isEnabled('specs.repo_sync', { orgId }) })
    // SPC-09: checks of documents' links against their repository, off with the same kill switch
    // RUL-1: evidence from code that the host could not confirm when it was named
    registerEvidenceJobs(registry, { env: () => codeCheckEnv(deps), enabled: (orgId) => deps.flags.isEnabled('specs.rule_evidence', { orgId }) })
    // RUL-1.2: a push to a connected repository's default branch is followed by the evidence that rests on its lines
    registerEvidencePushJobs(registry, { env: () => codeCheckEnv(deps), enabled: (orgId) => deps.flags.isEnabled('specs.rule_evidence', { orgId }) })
    const removeEvidencePushes = registerEvidencePushes({ bus: deps.git.bus, db, enabled: (orgId) => deps.flags.isEnabled('specs.rule_evidence', { orgId }) })
    deps.lifecycle.onShutdown('specs.rule_evidence.pushes', async () => removeEvidencePushes())
    // MAP-5: the lines that must not be touched are followed by the same pushes; who looks after them hears when they are not what they were
    const odditiesOn = (orgId: string) => deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }) && deps.flags.isEnabled(ODDITIES_FLAG, { orgId })
    registerOddityPushJob(registry, { env: () => ({ ...codeCheckEnv(deps), notifier: createSpecsNotifier(deps.notifier), deputies: (orgId) => deputiesNow(deps, orgId) }), enabled: odditiesOn })
    const removeOddityPushes = followOddityPushes({ bus: deps.git.bus, db, enabled: odditiesOn })
    deps.lifecycle.onShutdown('specs.oddities.pushes', async () => removeOddityPushes())
    // SGN-6: a new version of a shared requirement is told of and suggested where it is used
    registerSharedRequirementJobs(registry, () => {
      const { notifier, ...suggestions } = suggestionsEnv(deps)
      return { suggestions, notifier, enabled: (orgId) => deps.flags.isEnabled(SHARED_REQUIREMENTS_FLAG, { orgId }) }
    })
    // IMP-1: what a spec touches, from the code graph and from Nexgile; a push makes the reports of its repository old
    registerImpactJobs(registry, () => impactEnv(deps))
    const impactOn = (orgId: string) => deps.flags.isEnabled(IMPACT_FLAG, { orgId })
    registerImpactPushJobs(registry, { env: () => ({ ...codeCheckEnv(deps), events: impactEnv(deps).events }), enabled: impactOn })
    const removeImpactPushes = registerImpactPushes({ bus: deps.git.bus, db, enabled: impactOn })
    deps.lifecycle.onShutdown('specs.impact.pushes', async () => removeImpactPushes())
    // IMP-4: who calls an API, looked for in the code of the project's repositories
    registerApiCallerJobs(registry, () => apiLookEnv(deps))
    registerLinkCheckJobs(registry, { env: () => linkCheckEnv(deps), enabled: (orgId) => deps.flags.isEnabled('specs.repo_sync', { orgId }) })
    // RPO-2.1: the lists of files of GitLab repositories, read page by page and kept
    registerTreeReadJobs(registry, treeReadDeps(deps))
    // RPO-7: the plan of a long recovery run, the work on its areas, and those compared with the code once it ended
    registerRecoveryJobs(registry, () => recoveryPlanEnv(deps))
    // WLK-2: and once more after a push
    const removeRecoveryPushes = registerRecoveryPushes({ bus: deps.git.bus, db: deps.db, enabled: (orgId) => recoveryPlanEnv(deps).recoveryEnabled(orgId) && deps.flags.isEnabled('specs.full_depth', { orgId }) })
    deps.lifecycle.onShutdown('specs.recovery.pushes', async () => removeRecoveryPushes())
    registerRecoveryWork(registry, () => recoveryWorkEnv(deps))
    registerReportJobs(registry, () => weighEnv(deps))
    // SOU-2: the flags of a page that Create could not finish
    registerFlagsJob(registry, () => configuredAgentChatEnv() ?? agentChatEnvOf(deps))
    // DGN-3: a flag that was decided is suggested in the design that calls it open
    registerSettledJob(registry, () => configuredAgentChatEnv() ?? agentChatEnvOf(deps))
    // BIG-3: many pages that one press took over, or takes back
    registerPageTakesJob(registry, () => pageTakesEnv(deps))
    registerRuleVerdictJobs(registry, () => ruleVerdictsEnv(deps))
    registerDepthCheckJobs(registry, () => depthCheckEnv(deps))
    registerSeveralAnswersJobs(registry, () => severalEnvOf(deps))
    // RUL-7: what changed in the code since the rules of the features were read, and the agent's reading of it
    registerFeatureRecheckJobs(registry, deps)
    registerOldSpecsJobs(registry, deps)
    // OLD-2: the code cut into pieces, again after each push, and the agents that sort them
    registerWordChangesJobs(registry, deps)
    registerValueChangesJobs(registry, deps)
    registerOutsideActionsJobs(registry, deps)
    const removeCodeSortPushes = registerCodeSortsJobs(registry, deps)
    deps.lifecycle.onShutdown('specs.code_sorts.pushes', async () => removeCodeSortPushes())
    // PAS-1: the history of the code, read without an agent, and the agents that say what it was
    registerPastWorkJobs(registry, deps)
    // SOU-5: what was asked for, compared with the rules of the features
    registerRuleReasonsJobs(registry, deps)
    registerVerdictFileJobs(registry, () => ruleSamplesEnv(deps))
    registerOldSystemJobs(registry, deps)
    registerOldSystemFilesJobs(registry, () => oldSystemFilesEnv(deps))
    registerProductForkJobs(registry, deps)
    // RPO-16: the look for features of several projects that are the same capability
    registerComparisonJobs(registry, deps)
    // BRN-3: a push to a connected repository's default branch re-checks the code links that point into it
    registerLinkRecheckJobs(registry, {
      enabled: (orgId) => deps.flags.isEnabled('specs.repo_sync', { orgId }),
      owners: async (orgId, p) => {
        if (codeOwnersOn(deps)(orgId)) await readOwnersAfterPush(linkCheckEnv(deps), orgId, p)
      },
    })
    const removeLinkRecheckPushes = registerLinkRecheckPushes({
      bus: deps.git.bus,
      db,
      logger,
      now: deps.now,
      enabled: (orgId) => deps.flags.isEnabled('specs.repo_sync', { orgId }),
      releases: (orgId) => deps.flags.isEnabled(CODE_RELEASES_FLAG, { orgId }),
    })
    deps.lifecycle.onShutdown('specs.links.pushes', async () => removeLinkRecheckPushes())
    // RPO-8: the files a push to the default branch added that no document links, and the notices about them
    registerNewCode(registry, deps)
    const removeNewCodePushes = startNewCodePushes(deps, deps.git.bus)
    deps.lifecycle.onShutdown('specs.new_code.pushes', async () => removeNewCodePushes())
    // DFT-1: the differences between code and documents follow the pushes, and the notice about those that wait
    registerDifferences(registry, deps)
    const removeDifferencePushes = startDifferencePushes(deps, deps.git.bus)
    deps.lifecycle.onShutdown('drift.differences.pushes', async () => removeDifferencePushes())
    // RPO-14: whether the fixes made on release branches are on the default branch too, and the notice about them
    registerReleaseFixes(registry, deps)
    const removeReleaseFixPushes = startReleaseFixPushes(deps, deps.git.bus)
    deps.lifecycle.onShutdown('specs.release_fixes.pushes', async () => removeReleaseFixPushes())
    // SHL-2: the facts of documents that no revision told yet, every 10 minutes
    registerDocumentFactsJob(registry)
    // SHL-5: how many criteria of a release had a passed test, for the releases that nobody asked about yet
    registerReleaseCriteriaJob(registry)
    // SPC-14: the 10-minute catch-up of the search index, and specs_search_chunks every hour
    registerSearchJobs(registry)
    // LNG-2: a knowledge file read again in the language a person chose, and the passages indexed before LNG-2
    registerKnowledgeLanguageJob(registry)
    registerSearchLanguagesJob(registry, { enabled: () => deps.flags.isEnabled('specs.search_languages') })
    startSearchChunksGauge({ db, gauge: metrics.specsSearchChunks, lifecycle: deps.lifecycle, logger })
    // SPC-13: a merged export pull request sets the sync state of its files (the github.webhook job runs here)
    const removeRepoSyncPulls = registerRepoSyncPullRequests({ bus: deps.git.bus, db, logger })
    deps.lifecycle.onShutdown('specs.repo_sync.pull_requests', async () => removeRepoSyncPulls())
    // SCN-1: the places of security findings follow merged pull requests and deleted branches
    const removeFindings = followFindings({ bus: deps.git.bus, db, now: deps.now, isOn: findingsEnv(deps).isOn })
    deps.lifecycle.onShutdown('security.findings', async () => removeFindings())
    // LST: a main branch with another name whose earlier one is deleted later, once every open pull request goes into the new one
    const removeMainBranch = followDeletedMainBranch({ bus: deps.git.bus, db, now: deps.now })
    deps.lifecycle.onShutdown('git.main_branch', async () => removeMainBranch())
    // SPC-13: which documents of specs a push to the default branch changed, for the status line of the spec's page
    const removeRepoSyncPushes = registerRepoSyncPushes({ bus: deps.git.bus, db, enabled: (orgId) => deps.flags.isEnabled('specs.repo_sync', { orgId }) })
    deps.lifecycle.onShutdown('specs.repo_sync.pushes', async () => removeRepoSyncPushes())
    // QAL-2: who looks after a project hears that a repository of it cannot be read any more
    registerUnreadNotice(registry, () => ({ db, notifier: createSpecsNotifier(deps.notifier), logger }))
    const removeUnread = followUnread({ bus: deps.git.bus, db, queue: deps.git.queue, now: deps.now })
    deps.lifecycle.onShutdown('specs.repositories.unread', async () => removeUnread())
    // STU-11: the same for the folders of Studio's projects, on every branch
    const removeStudioPushes = registerStudioGitPushes({
      bus: deps.git.bus, db, queue: deps.git.queue,
      enabled: (orgId) => deps.flags.isEnabled('studio.enabled', { orgId }), hasBranches: (orgId) => deps.flags.isEnabled('studio.gaps.lib', { orgId }),
    })
    deps.lifecycle.onShutdown('studio.git.pushes', async () => removeStudioPushes())
    // PLT-16: billing events applied, the grace period, usage reports, received events deleted after 90 days, and the
    // subscriptions of a deleted organisation cancelled
    registerBillingJobs(registry, deps.billing, logger)
    registerBillingOrgHooks(deps.billing)
    // OPS-07: deletion requests every 15 minutes (on the privacy clock), the hourly retention job, and data exports
    const privacyMetrics = privacyMetricsFor(metrics.registry)
    const privacySnapshots = options.volumeSnapshots ?? volumeSnapshotsFor(config) ?? providerSnapshots(deps.runners.provider)
    registerPrivacyJobs(registry, () => ({
      db,
      config,
      logger,
      auditSink: deps.auditSink,
      now: deps.now,
      runners: deps.runners,
      snapshots: privacySnapshots,
      storageDeletion: deps.storageDeletion,
      keys: deps.keys,
      git: deps.git,
      notifier: deps.notifier,
      metrics: privacyMetrics,
      objects: deps.objects,
      runnerCalls: deps.runnerCalls,
      auditMetrics: auditMetricsFor(metrics.registry),
    }))
    worker = startWorker({ logger, lifecycle: deps.lifecycle, db, jobs: config.jobs, registry, metrics: metrics.registry })
  }

  let shutdownRun: Promise<number> | null = null
  const shutdown = (signal: string): Promise<number> => {
    if (shutdownRun) return shutdownRun
    shutdownRun = (async () => {
      const started = Date.now()
      const deadline = started + config.shutdownGraceMs
      deps.lifecycle.draining = true
      logger.info('Shutting down: draining requests', {
        event: 'shutdown_started',
        reason: signal,
        grace_ms: config.shutdownGraceMs,
        in_flight: servers.inFlight(),
      })
      servers.stopAccepting()
      // SPC-02 step 14: the co-editing sockets do not wait for running requests; they store their rooms and close
      // with 4503 now (at most 8 s), so their clients reconnect to another instance (the hook awaits the same run)
      void collab?.close()
      // MCH-9: the machines of customers connect to another copy now, and the calls that run here end over the old connections
      deps.ownMachines.drain()
      // CLI-7: people's computers connect to another copy at once
      deps.computers.close()
      deps.tunnels.close()
      const idle = await servers.waitForIdle(deadline)
      if (!idle) logger.warn('Grace time ended with requests still running', { event: 'shutdown_grace_ended', in_flight: servers.inFlight() })
      await deps.lifecycle.runHooks(Math.max(500, deadline - Date.now()), logger)
      servers.forceClose()
      if (ownDb) await Promise.race([db.close().catch(() => {}), Bun.sleep(3000)])
      await Promise.race([deps.tracer.shutdown().catch(() => {}), Bun.sleep(2000)])
      await deps.errorReporter.flush(2000)
      logger.info('Shut down', { event: 'shutdown_done', duration_ms: Date.now() - started })
      return 0
    })()
    return shutdownRun
  }

  return { config, deps, servers, worker, gateway, shutdown }
}

/** The fatal line for a startup failure: what went wrong, never a connection string. */
function startupFailure(err: unknown): { msg: string; fields: Record<string, unknown> } {
  if (err instanceof DatabaseAddressError) {
    const code = (err.cause as { code?: unknown } | undefined)?.code
    return {
      msg: `${err.message} (see docs/cloud/database.md)`,
      fields: { event: err.event, setting: err.setting, ...(err.event === 'database_unavailable' && { reason: 'connection' }), ...(typeof code === 'string' && { code }) },
    }
  }
  if (err instanceof ListenerError) return { msg: err.message, fields: { event: 'listener_unusable', setting: err.setting } }
  if (err instanceof UnsafeDatabaseRoleError) return { msg: err.message, fields: { event: 'database_role_unsafe', reasons: err.reasons } }
  if (err instanceof MigrationsMissingError) return { msg: err.message, fields: { event: 'migrations_missing', pending: err.pending } }
  if (err instanceof UnknownMasterKeyError) return { msg: err.message, fields: { event: 'master_key_unknown', kek_ids: err.kekIds } }
  if (err instanceof KeyProviderProbeError) return { msg: err.message, fields: { event: 'key_provider_unusable', key_provider: err.provider, kek_id: err.kekId, reason: err.reason } }
  if (err instanceof ObjectStorageUnusableError) return { msg: err.message, fields: { event: 'object_storage_unusable', problems: err.problems } }
  if (err instanceof DockerEgressWiringError) return { msg: err.message, fields: { event: 'runner_docker_egress_unavailable' } }
  if (isBehindPooler(err)) {
    return {
      msg: 'DATABASE_URL or DATABASE_SYSTEM_URL leads to a pooler, such as PgBouncer. Give the address of the PostgreSQL server itself: the service has a pool of its own (see docs/cloud/database.md)',
      fields: { event: 'database_behind_pooler' },
    }
  }
  if (isDbUnavailable(err)) {
    const cause = (err as DbUnavailableError).cause as { code?: unknown; errno?: unknown } | undefined
    return {
      msg: 'Cannot reach the database of DATABASE_URL; check that PostgreSQL runs and the URL is right (see docs/cloud/database.md)',
      fields: { event: 'database_unavailable', reason: (err as DbUnavailableError).reason, code: typeof cause?.code === 'string' ? cause.code : undefined },
    }
  }
  return { msg: err instanceof Error ? err.message : 'Startup failed', fields: { event: 'startup_failed', err } }
}

/** The process entry: configuration errors and startup failures exit 1 with a `fatal` line. */
export async function main(env: Record<string, string | undefined> = process.env, options: StartOptions = {}): Promise<void> {
  let config: PlatformConfig
  try {
    config = loadConfig(env)
  } catch (err) {
    const log = bootstrapLogger(env)
    if (err instanceof ConfigError) {
      // `PLATFORM_EDGE_SECRET: must …` reads like a secret and its value, and the logger would mask the word after the colon
      const readable = new ConfigError(err.problems.map((problem) => problem.replace(/^([A-Z][A-Z0-9_]+): /, '$1 - ')))
      log.fatal(readable.message, { event: 'config_invalid', problems: readable.problems })
    }
    else log.fatal('Could not read the configuration', { event: 'config_invalid', err })
    process.exit(1)
  }

  const logger = createLogger({ env: config.env, version: config.version, level: config.logLevel, format: config.logFormat })

  // Signals are handled from the start: one that arrives while the database is checked stops the service as soon as
  // startup finishes (nothing serves before that).
  let platform: StartedPlatform | null = null
  handleTheUnhandled(logger, () => platform?.deps.metrics.unhandledRejections.inc())
  let pending: string | null = null
  let signals = 0
  const onSignal = (signal: string) => {
    signals += 1
    if (signals > 1) {
      logger.warn('Second signal: exiting now', { event: 'shutdown_forced', reason: signal })
      process.exit(1)
    }
    if (!platform) {
      pending = signal
      logger.info('Signal during startup: stopping once started', { event: 'shutdown_pending', reason: signal })
      return
    }
    void platform.shutdown(signal).then((code) => process.exit(code))
  }
  // The root @types/node 25 and bun-types 1.4 disagree on process.on's overloads; signals are plain events here.
  const signalSource = process as unknown as { on(event: 'SIGTERM' | 'SIGINT', listener: () => void): void }
  signalSource.on('SIGTERM', () => onSignal('SIGTERM'))
  signalSource.on('SIGINT', () => onSignal('SIGINT'))

  try {
    // RUN-09's egress gateway for the Docker provider in development, before the reconciler's first pass.
    await wireDockerEgress(config, logger)
    platform = await startPlatform(config, logger, options)
  } catch (err) {
    const { msg, fields } = startupFailure(err)
    logger.fatal(msg, fields)
    process.exit(1)
  }
  if (pending) {
    const started = platform
    void started.shutdown(pending).then((code) => process.exit(code))
  }
}
