/**
 * The handler of every route in ROUTES. A route without a handler fails `bun run typecheck:platform` (the type) and
 * startup (the binder). Each endpoint issue adds its module's handlers here.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { auditHandlers } from './audit/handlers.ts'
import { auditOverviewHandlers } from './audit/overview/handlers.ts'
import { containersHandlers } from './containers/handlers.ts'
import { phonesHandlers } from './phones/handlers.ts'
import { environmentHandlers } from './environments/handlers.ts'
import { codeIndexHandlers } from './code-index/handlers.ts'
import { codeIndexReportHandlers } from './code-index/report.ts'
import { agentLimitsHandlers } from './agent-limits/handlers.ts'
import { aiSettingsHandlers } from './modules/ai-settings/handlers.ts'
import { dictationHandlers } from './modules/dictation/handlers.ts'
import { flagHandlers } from './flags/handlers.ts'
import type { Handlers } from './http/bind-routes.ts'
import type { AppDeps } from './http/deps.ts'
import { gitHandlers } from './modules/git/handlers.ts'
import { gitIdentityHandlers } from './modules/git/identity-handlers.ts'
import { gitCommitHandlers } from './modules/git/person/commits.ts'
import { gitSignInHandlers } from './modules/git/person/sign-in-handlers.ts'
import { repositoryRightsHandlers } from './modules/repository-rights/handlers.ts'
import { gitSigningHandlers } from './modules/git/signing/handlers.ts'
import { commitSigningRunnerHandlers } from './modules/git/signing/runner-routes.ts'
import { reviewHandlers } from './review/handlers.ts'
import { commentCommandHandlers } from './cowork/commands/handlers.ts'
import { gitConnectionHandlers } from './modules/git/connection-handlers.ts'
import { companyHandlers } from './modules/company/handlers.ts'
import { homeHandlers } from './modules/home/handlers.ts'
import { joinRequestHandlers } from './modules/join-requests/handlers.ts'
import { roleRequestHandlers } from './modules/role-requests/handlers.ts'
import { setupHandoverHandlers } from './modules/setup-handovers/handlers.ts'
import { healthHandlers } from './modules/health/handlers.ts'
import { emailSignInHandlers } from './modules/identity/email-handlers.ts'
import { identityHandlers } from './modules/identity/handlers.ts'
import { keyHandlers } from './modules/keys/handlers.ts'
import { orgHandlers } from './modules/orgs/handlers.ts'
import { orgPeopleHandlers } from './modules/orgs/people/routes.ts'
import { runnerControlHandlers } from './modules/runners/control-handlers.ts'
import { workspaceHandlers } from './modules/runners/handlers.ts'
import { threadMachineHandlers } from './modules/runners/threads/handlers.ts'
import { threadLineHandlers } from './modules/runners/threads/line-routes.ts'
import { storageHandlers } from './modules/storage/handlers.ts'
import { webEditorHandlers } from './modules/web-editor/index.ts'
import { orgPreviewHandlers, previewHandlers, runnerPreviewHandlers } from './modules/previews/index.ts'
import { allWorkHandlers } from './cowork/all-work/handlers.ts'
import { mapAskHandlers } from './company-map/ask/handlers.ts'
import { draftRunHandlers } from './company-map/drafting/handlers.ts'
import { leadsHandlers } from './company-map/leads/handlers.ts'
import { matchHandlers } from './company-map/matches/handlers.ts'
import { companyModelHandlers } from './company-map/models/handlers.ts'
import { qualityHandlers } from './company-map/quality/handlers.ts'
import { wrongHandlers } from './company-map/wrong/handlers.ts'
import { companyNoteHandlers } from './company-map/notes/handlers.ts'
import { talkHandlers } from './cowork/talk/handlers.ts'
import { sharedChatHandlers } from './cowork/shares/handlers.ts'
import { chatMoveHandlers } from './modules/chat-moves/index.ts'
import { computerHandlers } from './modules/computers/index.ts'
import { tunnelHandlers, tunnelRunnerHandlers } from './modules/tunnels/index.ts'
import { publicationHandlers } from './modules/publications/index.ts'
import { fileTransferHandlers } from './modules/file-transfers/handlers.ts'
import { sourceSignInHandlers } from './modules/source-sign-ins/handlers.ts'
import { ssoAuthHandlers } from './modules/sso/auth-handlers.ts'
import { directoryHandlers } from './modules/directory/handlers.ts'
import { ssoHandlers } from './modules/sso/handlers.ts'
import { ssoProviderHandlers } from './modules/sso/provider-handlers.ts'
import { ssoSamlHandlers } from './modules/sso/saml-handlers.ts'
import { specsHandlers } from './specs/index.ts'
import { knowledgeHandlers } from './knowledge/routes.ts'
import { knowledgeConnectionHandlers } from './knowledge/connections/routes.ts'
import { specsSystemsHandlers } from './knowledge/systems/routes.ts'
import { knowledgeRemovalHandlers } from './knowledge/removal/routes.ts'
import { knowledgeLabelHandlers } from './knowledge/labels/routes.ts'
import { knowledgeMailHandlers } from './knowledge/mail/routes.ts'
import { knowledgeMeetingHandlers } from './knowledge/meetings/routes.ts'
import { knowledgeThreadHandlers } from './knowledge/threads/routes.ts'
import { knowledgeSharedHandlers } from './knowledge/shared/routes.ts'
import { configTableHandlers } from './specs/config-tables/routes.ts'
import { unusedCodeHandlers } from './specs/unused-code/routes.ts'
import { figmaHandlers } from './specs/frames/routes.ts'
import { ownMachineHandlers } from './modules/own-machines/handlers.ts'
import { ownRoleHandlers } from './modules/own-roles/handlers.ts'
import { messageRuleHandlers } from './modules/message-rules/handlers.ts'
import { orgPluginHandlers } from './modules/org-plugins/handlers.ts'
import { orgPluginRunnerHandlers } from './modules/org-plugins/runner.ts'
import { messageRuleRunnerHandlers } from './modules/message-rules/runner-routes.ts'
import { settingsApiHandlers } from './modules/settings-api/handlers.ts'
import { cloudSignInHandlers } from './modules/cloud-sign-ins/handlers.ts'
import { customerKeyHandlers } from './modules/customer-keys/handlers.ts'
import { ruleSetHandlers } from './modules/rule-sets/handlers.ts'
import { relayHandlers } from './relay/routes.ts'
import { networkHandlers } from './relay/systems/routes.ts'
import { publishingHandlers } from './specs/publishing/routes.ts'
import { trackerHandlers } from './trackers/routes.ts'
import { ticketFieldHandlers } from './trackers/field-routes.ts'
import { trackerLevelsHandlers } from './trackers/levels/routes.ts'
import { trackerSendingHandlers } from './trackers/send/routes.ts'
import { trackerSyncHandlers } from './trackers/sync/routes.ts'
import { searchHandlers } from './specs/search/routes.ts'
import { feedbackHandlers } from './feedback/routes.ts'
import { themeCaseHandlers } from './feedback/case-routes.ts'
import { themeVerdictHandlers } from './feedback/verdict-routes.ts'
import { themeAnswerHandlers } from './feedback/answer-routes.ts'
import { aiTestHandlers } from './testing/ai-sets/routes.ts'
import { lineTestHandlers } from './testing/line-tests-routes.ts'
import { drawingHandlers } from './specs/drawings/routes.ts'
import { summaryHandlers } from './specs/summaries/routes.ts'
import { ruleTestHandlers } from './testing/rule-tests-routes.ts'
import { testsHandlers } from './testing/routes.ts'
import { releasesHandlers } from './specs/releases/routes.ts'
import { skillsLibraryHandlers } from './skills-library/routes.ts'
import { skillsLibraryRunnerHandlers } from './skills-library/runner-routes.ts'
import { coworkRunnerHandlers } from './cowork/routes.ts'
import { personGitRunnerHandlers } from './modules/git/person/runner-routes.ts'
import { addressListHandlers } from './modules/address-lists/handlers.ts'
import { installationHandlers } from './modules/installation/handlers.ts'
import { browserSignInHandlers } from './modules/browser-sign-ins/handlers.ts'
import { personSourceHandlers } from './modules/person-sources/handlers.ts'
import { personalSecretHandlers } from './modules/personal-secrets/handlers.ts'
import { taskStartsEnvOf } from './cowork/task-starts/env.ts'
import { receiveHandler } from './cowork/task-starts/receive.ts'
import { taskStartHandlers } from './cowork/task-starts/routes.ts'
import { taskCheckHandlers } from './cowork/task-checks/routes.ts'
import { taskTriggerHandlers } from './cowork/task-triggers/routes.ts'
import { chatEnvOf } from './cowork/chat/jobs.ts'
import { chatProgramHandlers } from './cowork/chat/routes.ts'
import { ticketStartHandlers } from './automations/ticket-starts/routes.ts'
import { taskStartRunnerHandlers } from './cowork/task-starts/runner.ts'
import { filmRunnerHandlers } from './handoff/films/routes.ts'
import { automationNoteHandlers } from './automations/notes-routes.ts'
import { automationOfferHandlers, compareElsewhere } from './automations/offers/routes.ts'
import { automationOverviewHandlers } from './automations/overview-routes.ts'
import { skillProposalHandlers } from './specs/skill-learning/routes.ts'
import { automationHandlers } from './automations/routes.ts'
import { coworkThreadHandlers } from './cowork/threads/api/routes.ts'
import { handoffHandlers } from './handoff/handlers.ts'
import { handoverHandlers } from './handover/routes.ts'
import { pushHandlers } from './notifications/push/handlers.ts'
import { notificationHandlers } from './notifications/handlers.ts'
import { unsubscribeHandlers } from './notifications/unsubscribe.ts'
import { budgetGroupHandlers } from './modules/usage/budget-group-handlers.ts'
import { budgetHandlers, runnerSpendHandlers } from './modules/usage/budget-handlers.ts'
import { usageHandlers } from './modules/usage/handlers.ts'
import { apiTokenHandlers } from './modules/api-tokens/handlers.ts'
import { billingHandlers } from './modules/billing/handlers.ts'
import { openApiHandlers } from './http/openapi.ts'
import { privacyExportHandlers } from './privacy/export-handlers.ts'
import { privacyHandlers } from './privacy/handlers.ts'
import { oauthHandlers } from './modules/oauth/handlers.ts'
import { legalHandlers } from './legal/handlers.ts'
import { subprocessorListHandlers } from './legal/subprocessor-handlers.ts'
import { mcpHandlers } from './mcp/route.ts'
import { studioAccessHandlers } from './studio/access/routes.ts'
import { studioBranchHandlers } from './studio/branches/routes.ts'
import { studioPromotionHandlers } from './studio/promotions/routes.ts'
import { studioWayHandlers } from './studio/ways/routes.ts'
import { studioLockHandlers } from './studio/locks/routes.ts'
import { studioUnitHandlers } from './studio/units/routes.ts'
import { studioNoteHandlers } from './studio/notes/routes.ts'
import { studioAssistantHandlers } from './studio/assistant/routes.ts'
import { studioAgentHandlers } from './studio/agents/routes.ts'
import { studioStoreHandlers } from './studio/store/routes.ts'
import { studioContentRulesHandlers } from './studio/content-rules/routes.ts'
import { studioCaseTestHandlers } from './studio/case-tests/routes.ts'
import { studioTrendHandlers } from './studio/trend/routes.ts'
import { studioClassHandlers } from './studio/classes/routes.ts'
import { studioJudgeHandlers } from './studio/judges/routes.ts'
import { givenCheckerHandlers } from './studio/given/checkers.ts'
import { studioGivenHandlers } from './studio/given/routes.ts'
import { trialOperatorHandlers } from './studio/hosted/operators.ts'
import { connectionTryHandlers } from './specs/connection-tries/routes.ts'
import { hostedOperatorHandlers } from './studio/hosted/watch/operators.ts'
import { hostedWatchHandlers } from './studio/hosted/watch/routes.ts'
import { studioHostedCopiesHandlers } from './studio/hosted/real/copies/routes.ts'
import { studioHostedHandlers } from './studio/hosted/real/routes.ts'
import { studioTrialHandlers } from './studio/hosted/routes.ts'
import { studioAllFindingsHandlers } from './studio/improve/all/routes.ts'
import { studioImproveHandlers } from './studio/improve/routes.ts'
import { studioModelChoiceHandlers } from './studio/pick-model/routes.ts'
import { studioRoundHandlers } from './studio/rounds/routes.ts'
import { studioPackagesHandlers } from './studio/packages/routes.ts'
import { studioSystemsHandlers } from './studio/systems/routes.ts'
import { studioAnswersHandlers } from './studio/answers/routes.ts'
import { studioMailDesignHandlers } from './studio/mail-designs/routes.ts'
import { studioCompanyMapHandlers } from './studio/company-map/routes.ts'
import { studioDecisionTableHandlers } from './studio/decision-tables/routes.ts'
import { studioTablesHandlers } from './studio/tables/routes.ts'
import { studioPartHandlers } from './studio/parts/routes.ts'
import { studioTourHandlers } from './studio/tours/routes.ts'
import { studioAllRuntimesHandlers, studioUseHandlers } from './studio/all-runtimes/routes.ts'
import { studioBuildersHandlers } from './studio/builders/routes.ts'
import { studioRegistryHandlers } from './studio/registry/routes.ts'
import { codeFindingHandlers } from './security/findings/routes.ts'
import { codeSearchHandlers } from './security/search/index.ts'
import { attackTestHandlers } from './security/attack-tests/index.ts'
import { incidentHandlers } from './incidents/index.ts'
import { publicCodeHandlers, publicCodeRunnerHandlers } from './security/public-code/index.ts'
import { findingSourceHandlers } from './security/sources/routes.ts'
import { packageAnswerHandlers } from './security/packages/routes.ts'
import { studioTextHandlers } from './studio/texts/routes.ts'
import { studioSkillHandlers } from './studio/skills/routes.ts'
import { studioDocumentHandlers } from './studio/documents/routes.ts'
import { studioGitHandlers } from './studio/git/routes.ts'
import { studioMapHandlers } from './studio/ontology/routes.ts'
import { studioToolTextsHandlers } from './studio/tool-texts/routes.ts'
import { studioProgressHandlers } from './studio/progress/routes.ts'
import { studioProtectHandlers } from './studio/protect/routes.ts'
import { studioPipelineHandlers } from './studio/programs/routes.ts'
import { studioProjectHandlers } from './studio/projects/routes.ts'
import { withPlaces } from './studio/reading/places.ts'
import { studioLinkHandlers } from './studio/runtimes/link-routes.ts'
import { studioRuntimeHandlers } from './studio/runtimes/routes.ts'
import { studioHandlers } from './studio/routes.ts'
import { studioReleaseHandlers } from './studio/releases/routes.ts'
import { studioTestsHandlers } from './studio/tests/routes.ts'
import { studioTryPlaceHandlers } from './studio/tries/place.ts'
import { studioTriesHandlers } from './studio/tries/routes.ts'
import { opsHandlers } from './admin/ops-handlers.ts'
import { companyMapHandlers } from './company-map/routes.ts'
import { companyMapGraphHandlers } from './company-map/graph/handlers.ts'
import { companyMapTourHandlers } from './company-map/tours.ts'
import { companyMapHomeHandlers } from './company-map/files/home/routes.ts'
import { companyMapFileHandlers } from './company-map/files/routes.ts'
import { coworkTourHandlers } from './cowork/tours.ts'
import { companyMapNumberHandlers } from './company-map/numbers/routes.ts'
import { companyMapWatchedHandlers } from './company-map/watched-numbers/routes.ts'
import { companyMapValueHandlers, companyMapVersionHandlers } from './company-map/versions/routes.ts'
import { mapPaperChangeHandlers } from './company-map/papers/changes/handlers.ts'
import { mapChangeHandlers } from './company-map/watch/handlers.ts'
import { dataHandlers } from './data-connections/handlers.ts'
import { sourceHandlers } from './company-map/sources/handlers.ts'
import { allPullRequestHandlers } from './pull-requests/index.ts'
import { hostedCodeHandlers } from './code-index/hosted/handlers.ts'
import { wikiHandlers } from './wiki/handlers.ts'
import { benefitHandlers } from './benefit/handlers.ts'
import { wikiRunnerHandlers } from './wiki/runner-routes.ts'
import { dataRunnerHandlers } from './data-connections/runner-routes.ts'
import { acrossHandlers } from './company-map/across/handlers.ts'
import { companyMapWordHandlers } from './company-map/across/words-routes.ts'
import { acrossRunnerHandlers } from './company-map/across/runner-routes.ts'
import { goalRunnerHandlers } from './company-map/watched-numbers/goal-runner.ts'

export function createHandlers(deps: AppDeps): Handlers<typeof ROUTES> {
  const pages: Omit<Handlers<typeof ROUTES>, `settingsApi.${string}`> = {
    ...healthHandlers(deps),
    ...identityHandlers(deps),
    ...emailSignInHandlers(deps),
    ...orgHandlers(deps),
    ...orgPeopleHandlers(deps),
    ...companyHandlers(deps),
    ...joinRequestHandlers(deps),
    ...roleRequestHandlers(deps),
    ...homeHandlers(deps),
    ...setupHandoverHandlers(deps),
    ...keyHandlers(deps),
    ...auditHandlers(deps),
    ...auditOverviewHandlers(deps),
    ...gitHandlers(deps),
    ...gitIdentityHandlers(deps),
    ...gitCommitHandlers(deps),
    ...gitSignInHandlers(deps),
    ...repositoryRightsHandlers(deps),
    ...gitSigningHandlers(deps),
    ...gitConnectionHandlers(deps),
    ...reviewHandlers(deps),
    ...commentCommandHandlers(deps),
    ...workspaceHandlers(deps),
    ...threadMachineHandlers(deps),
    ...threadLineHandlers(deps),
    ...codeIndexHandlers(deps),
    ...environmentHandlers(deps),
    ...containersHandlers(deps),
    ...phonesHandlers(deps),
    ...codeIndexReportHandlers(deps),
    ...runnerControlHandlers(deps),
    ...specsHandlers(deps),
    ...knowledgeHandlers(deps),
    ...knowledgeConnectionHandlers(deps),
    ...relayHandlers(deps),
    ...ownMachineHandlers(deps),
    ...ownRoleHandlers(deps),
    ...cloudSignInHandlers(deps),
    ...customerKeyHandlers(deps),
    ...ruleSetHandlers(deps),
    ...messageRuleHandlers(deps),
    ...orgPluginHandlers(deps),
    ...messageRuleRunnerHandlers(deps),
    ...networkHandlers(deps),
    ...knowledgeRemovalHandlers(deps),
    ...knowledgeMailHandlers(deps),
    ...knowledgeThreadHandlers(deps),
    ...knowledgeMeetingHandlers(deps),
    ...knowledgeSharedHandlers(deps),
    ...knowledgeLabelHandlers(deps),
    ...trackerHandlers(deps),
    ...trackerSyncHandlers(deps),
    ...trackerSendingHandlers(deps),
    ...trackerLevelsHandlers(deps),
    ...ticketFieldHandlers(deps),
    ...figmaHandlers(deps),
    ...specsSystemsHandlers(deps),
    ...publishingHandlers(deps),
    ...configTableHandlers(deps),
    ...unusedCodeHandlers(deps),
    ...searchHandlers(deps),
    ...feedbackHandlers(deps),
    ...themeCaseHandlers(deps),
    ...themeVerdictHandlers(deps),
    ...themeAnswerHandlers(deps),
    ...testsHandlers(deps),
    ...ruleTestHandlers(deps),
    ...lineTestHandlers(deps),
    ...drawingHandlers(deps),
    ...summaryHandlers(deps),
    ...aiTestHandlers(deps),
    ...releasesHandlers(deps),
    ...skillsLibraryHandlers(deps),
    ...skillsLibraryRunnerHandlers(deps),
    ...orgPluginRunnerHandlers(deps),
    ...coworkRunnerHandlers(deps),
    ...personGitRunnerHandlers(deps),
    ...commitSigningRunnerHandlers(deps),
    ...publicCodeRunnerHandlers(deps),
    ...personSourceHandlers(deps),
    ...personalSecretHandlers(deps),
    ...browserSignInHandlers(deps),
    ...addressListHandlers(deps),
    ...installationHandlers(deps),
    ...taskStartHandlers(deps),
    ...taskTriggerHandlers(deps),
    ...taskCheckHandlers(deps),
    ...ticketStartHandlers(deps),
    ...chatProgramHandlers(deps, chatEnvOf(deps)),
    ...receiveHandler(deps, taskStartsEnvOf(deps)),
    ...taskStartRunnerHandlers(deps),
    ...wikiRunnerHandlers(deps),
    ...dataRunnerHandlers(deps),
    ...acrossRunnerHandlers(deps),
    ...goalRunnerHandlers(deps),
    ...filmRunnerHandlers(deps),
    ...automationHandlers(deps, compareElsewhere(deps)),
    ...automationNoteHandlers(deps),
    ...automationOverviewHandlers(deps),
    ...automationOfferHandlers(deps),
    ...skillProposalHandlers(deps),
    ...handoverHandlers(deps),
    ...handoffHandlers(deps),
    ...coworkThreadHandlers(deps),
    ...storageHandlers(deps),
    ...fileTransferHandlers(deps),
    ...previewHandlers(deps),
    ...webEditorHandlers(deps),
    ...chatMoveHandlers(deps),
    ...publicationHandlers(deps),
    ...allWorkHandlers(deps),
    ...talkHandlers(deps),
    ...mapAskHandlers(deps),
    ...draftRunHandlers(deps),
    ...leadsHandlers(deps),
    ...matchHandlers(deps),
    ...qualityHandlers(deps),
    ...wrongHandlers(deps),
    ...sharedChatHandlers(deps),
    ...orgPreviewHandlers(deps),
    ...runnerPreviewHandlers(deps),
    ...sourceSignInHandlers(deps),
    ...notificationHandlers(deps),
    ...pushHandlers(deps),
    ...unsubscribeHandlers(deps),
    ...usageHandlers(deps),
    ...budgetHandlers(deps),
    ...budgetGroupHandlers(deps),
    ...runnerSpendHandlers(deps),
    ...apiTokenHandlers(deps),
    ...billingHandlers(deps),
    ...openApiHandlers(deps.config),
    ...flagHandlers(deps),
    ...ssoHandlers(deps),
    ...ssoProviderHandlers(deps),
    ...directoryHandlers(deps),
    ...ssoAuthHandlers(deps),
    ...ssoSamlHandlers(deps),
    ...privacyHandlers(deps),
    ...privacyExportHandlers(deps),
    ...oauthHandlers(deps),
    ...mcpHandlers(deps),
    ...legalHandlers(deps),
    ...subprocessorListHandlers(deps),
    ...aiSettingsHandlers(deps),
    ...dictationHandlers(deps),
    ...agentLimitsHandlers(deps),
    ...wikiHandlers(deps),
    ...benefitHandlers(deps),
    ...hostedCodeHandlers(deps),
    ...computerHandlers(deps),
    ...tunnelHandlers(deps),
    ...tunnelRunnerHandlers(deps),
    ...dataHandlers(deps),
    ...acrossHandlers(deps),
    ...sourceHandlers(deps),
    ...companyMapHandlers(deps),
    ...companyMapGraphHandlers(deps),
    ...companyMapVersionHandlers(deps),
    ...companyMapTourHandlers(),
    ...companyMapWordHandlers(deps),
    ...coworkTourHandlers(),
    ...companyMapValueHandlers(deps),
    ...companyMapFileHandlers(deps),
    ...companyMapHomeHandlers(deps),
    ...companyMapNumberHandlers(deps),
    ...companyMapWatchedHandlers(deps),
    ...companyModelHandlers(deps),
    ...mapChangeHandlers(deps),
    ...mapPaperChangeHandlers(deps),
    ...companyNoteHandlers(deps),
    ...allPullRequestHandlers(deps),
    ...withPlaces(deps.packagePlaces, {
      ...studioHandlers(deps),
      ...studioAccessHandlers(deps),
      ...studioBranchHandlers(deps),
      ...studioPromotionHandlers(deps),
      ...studioWayHandlers(deps),
      ...studioLockHandlers(deps),
      ...studioUnitHandlers(deps),
      ...studioPipelineHandlers(deps),
      ...studioNoteHandlers(),
      ...studioAssistantHandlers(deps),
      ...studioDocumentHandlers(deps),
      ...studioStoreHandlers(deps),
      ...studioGivenHandlers(deps),
      ...givenCheckerHandlers(deps),
      ...studioCaseTestHandlers(deps),
      ...studioTrendHandlers(deps),
      ...studioJudgeHandlers(deps),
      ...studioRoundHandlers(deps),
      ...studioImproveHandlers(deps),
      ...studioAllFindingsHandlers(deps),
      ...studioModelChoiceHandlers(deps),
      ...studioClassHandlers(deps),
      ...studioTrialHandlers(deps),
      ...studioHostedHandlers(deps),
      ...studioHostedCopiesHandlers(deps),
      ...hostedWatchHandlers(deps),
      ...trialOperatorHandlers(deps),
      ...connectionTryHandlers(deps),
      ...hostedOperatorHandlers(deps),
      ...studioContentRulesHandlers(deps),
      ...studioPackagesHandlers(deps),
      ...studioSystemsHandlers(deps),
      ...studioTablesHandlers(deps),
      ...studioAnswersHandlers(deps),
      ...studioDecisionTableHandlers(deps),
      ...studioCompanyMapHandlers(deps),
      ...studioMailDesignHandlers(deps),
      ...studioTextHandlers(deps),
      ...studioSkillHandlers(deps),
      ...studioRegistryHandlers(deps),
      ...studioPartHandlers(deps),
      ...studioTourHandlers(),
      ...studioAllRuntimesHandlers(deps),
      ...studioUseHandlers(deps),
      ...studioBuildersHandlers(deps),
      ...studioAgentHandlers(deps),
      ...studioProgressHandlers(deps),
      ...studioProtectHandlers(deps),
      ...studioGitHandlers(deps),
      ...studioMapHandlers(deps),
      ...studioToolTextsHandlers(deps),
      ...studioTestsHandlers(deps),
      ...studioTriesHandlers(deps),
      ...studioTryPlaceHandlers(deps),
      ...studioReleaseHandlers(deps),
      ...studioProjectHandlers(deps),
      ...studioRuntimeHandlers(deps),
      ...studioLinkHandlers(deps),
    }),
    ...codeFindingHandlers(deps),
    ...codeSearchHandlers(deps),
    ...attackTestHandlers(deps),
    ...publicCodeHandlers(deps),
    ...findingSourceHandlers(deps),
    ...packageAnswerHandlers(deps),
    ...incidentHandlers(deps),
    ...opsHandlers(deps),
  }
  // CLI-10: the settings through the API are done by the routes of the pages, so they get all of them
  return { ...pages, ...settingsApiHandlers(deps, pages) }
}
