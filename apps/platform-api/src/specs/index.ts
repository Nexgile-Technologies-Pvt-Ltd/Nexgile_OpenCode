/**
 * The specs module (SPC-01, SPC-02's `collab/`, SPC-04's suggestions, TRC-1's `requirement-sources.ts`, SPC-06's `versions/`, SPC-13's `repo-sync/`, SPC-07's approvals, SPC-08's product documents and `checks/`, SPC-09's `design-docs/`, SSK-1's `skills.ts`, DOC-1's `features.ts`, DSI-1's `contracts/`, SAG-01's `agent-jobs/`, SAG-09's `agent-chat/`, SPC-10's `work-items/` with SPC-11's views and phases, SPC-12's `github/`, SAG-06's `drift/`, SPC-17's attachments, SGN-3's `doc-files/`, EDT-7's `shares.ts`, ACC-3's `project-home.ts`): the handlers of every `specs.*` route, for the handler map of `createHandlers`
 * (src/handlers.ts). The resolvers the routes' `authorize()` calls use are registered at startup by main.ts
 * (`registerSpecsResolvers`).
 */
import type {
  CODE_REPOSITORIES_ROUTES,
  MODEL_WORDS_ROUTES,
  SPECS_AGENT_CHAT_ROUTES,
  SPECS_PAGE_TAKE_ROUTES,
  SPECS_SENT_PAGE_ROUTES,
  SPECS_PAGES_TO_TAKE_ROUTES,
  SPECS_AGENT_JOB_ROUTES,
  SPECS_APPROVAL_ROUTES,
  SPECS_APPROVAL_TEMPLATE_ROUTES,
  SPECS_ATTACHMENT_ROUTES,
  SPECS_CHECKS_ROUTES,
  SPECS_COLLAB_ROUTES,
  SPECS_COMMENT_CHECK_ROUTES,
  SPECS_FEATURE_DESIGN_ROUTES,
  SPECS_ONE_PAGE_ROUTES,
  SPECS_COMMENTS_ROUTES,
  SPECS_CONTRACT_ROUTES,
  SPECS_DESIGN_DOCS_ROUTES,
  SPECS_CODE_IMPORT_ROUTES,
  SPECS_CODE_OWNER_ROUTES,
  SPECS_CODE_USES_ROUTES,
  SPECS_DOCUMENT_FILE_ROUTES,
  SPECS_RETURNED_FILE_ROUTES,
  SPECS_DRIFT_ROUTES,
  SPECS_DIFFERENCE_ROUTES,
  SPECS_CONNECTION_ROUTES,
  SPECS_DESIGN_MAP_ROUTES,
  SPECS_FEATURE_ROUTES,
  SPECS_RETIREMENT_ROUTES,
  SPECS_ROOM_ROUTES,
  SPECS_FINDING_ROUTES,
  SPECS_NEW_CODE_ROUTES,
  SPECS_OFFER_ROUTES,
  SPECS_MEETINGS_ROUTES,
  SPECS_PAGE_ALERT_ROUTES,
  SPECS_REVIEW_WALK_ROUTES,
  SPECS_FLAG_ROUTES,
  SPECS_RELEASE_FIXES_ROUTES,
  SPECS_URGENT_FIX_ROUTES,
  SPECS_DEPUTY_ROUTES,
  SPECS_PROJECT_REQUEST_ROUTES,
  SPECS_PROGRAMME_RELEASE_ROUTES,
  SPECS_PROGRAMME_ROUTES,
  GUEST_ROUTES,
  SPECS_API_CALLER_ROUTES,
  SPECS_IMPACT_ROUTES,
  SPECS_OVERLAP_ROUTES,
  SPECS_RESTRICTED_ROUTES,
  SPECS_FEATURE_RULE_ROUTES,
  SPECS_RULE_CHECK_ROUTES,
  SPECS_RULE_WHY_ROUTES,
  SPECS_SECOND_LOOK_ROUTES,
  SPECS_EXPERT_INTERVIEWS_ROUTES,
  SPECS_STANDARDS_ROUTES,
  SPECS_HOME_ROUTES,
  SPECS_WORKFLOW_ROUTES,
  SPECS_PROJECT_DOCS_ROUTES,
  SPECS_PRS_ROUTES,
  SPECS_REPO_ROUTES,
  SPECS_ROUTES,
  SPECS_AREA_ROUTES,
  SPECS_SHARE_ROUTES,
  SPECS_MIGRATION_ROUTES,
  SPECS_SKILLS_ROUTES,
  SPECS_RULE_ID_ROUTES,
  SPECS_SOURCE_QUESTIONS_ROUTES,
  SPECS_SOURCES_ROUTES,
  SPECS_OPEN_POINT_ROUTES,
  SPECS_CHANGE_REQUEST_ROUTES,
  SPECS_STATUS_PROPOSAL_ROUTES,
  SPECS_SUGGESTIONS_ROUTES,
  SPECS_TEMPLATE_ROUTES,
  SPECS_PARITY_ROUTES,
  SPECS_TRANSITION_ROUTES,
  SPECS_CUTOVER_ROUTES,
  SPECS_RECOVERY_ROUTES,
  SPECS_RECOVERY_TREE_ROUTES,
  SPECS_RECOVERY_REPORT_ROUTES,
  SPECS_RECOVERY_WORK_ROUTES,
  SPECS_PARITY_RUN_ROUTES,
  SPECS_LOST_PROGRAM_ROUTES,
  SPECS_MEASUREMENT_ROUTES,
  SPECS_RESULT_ROUTES,
  SPECS_SHARED_REQUIREMENT_ROUTES,
  SPECS_PLATFORM_ROUTES,
  SPECS_SIGNATURE_ROUTES,
  SPECS_CLOSING_ROUTES,
  SPECS_RECHECK_ROUTES,
  SPECS_OLD_SPECS_ROUTES,
  SPECS_CODE_SORTS_ROUTES,
  SPECS_PAST_WORK_ROUTES,
  SPECS_RULE_REASONS_ROUTES,
  SPECS_RULE_VERDICT_ROUTES,
  SPECS_DEPTH_ROUTES,
  SPECS_SEVERAL_ANSWERS_ROUTES,
  SPECS_RULE_SAMPLE_ROUTES,
  SPECS_VALUE_CHANGE_ROUTES,
  SPECS_OUTSIDE_ACTION_ROUTES,
  SPECS_WORD_CHANGE_ROUTES,
  SPECS_OLD_SYSTEM_FILE_ROUTES,
  SPECS_OLD_SYSTEM_ROUTES,
  SPECS_FORK_ROUTES,
  SPECS_PRODUCT_MERGE_ROUTES,
  SPECS_COMPARISON_ROUTES,
  SPECS_CONTENTS_ROUTES,
  SPECS_PLACE_ROUTES,
  SPECS_REPOSITORY_TEMPLATE_ROUTES,
  SPECS_TERM_ROUTES,
  SPECS_MAP_WORD_ROUTES,
  SPECS_QUALITY_ROUTES,
  SPECS_CONTROL_ROUTES,
  SPECS_DEMAND_ROUTES,
  SPECS_TOPIC_ROUTES,
  SPECS_REQUIREMENT_CASE_ROUTES,
  SPECS_PAGE_DEPTH_ROUTES,
  SPECS_MAP_FEATURE_ROUTES,
  SPECS_QUESTION_SET_ROUTES,
  SPECS_SCOPE_ROUTES,
  SPECS_GOALS_ROUTES,
  SPECS_VARIANT_ROUTES,
  SPECS_WORK_ITEM_ROUTES,
  SPECS_VERSIONS_ROUTES,
  SPECS_PAST_VERSION_ROUTES,
  SPECS_VIEW_ROUTES,
  SPECS_PROGRAM_WORK_ROUTES,
} from '@nexgile/platform-client'
import { driftHandlers } from '../drift/routes.ts'
import { differenceHandlers } from '../drift/differences/routes.ts'
import type { HandlerDef, Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { activityHandlers } from './activity.ts'
import { approvalTemplateHandlers } from './approval-templates.ts'
import { approvalHandlers } from './approvals.ts'
import { attachmentHandlers } from './attachments.ts'
import { agentChatHandlers } from './agent-chat/handlers.ts'
import { pagesToTakeHandlers } from './agent-chat/pages-to-take-routes.ts'
import { sentPageHandlers } from './page-sends/routes.ts'
import { pageTakeHandlers } from './page-takes/routes.ts'
import { agentJobHandlers } from './agent-jobs/handlers.ts'
import { statusProposalHandlers } from './agent-jobs/status-proposal-handlers.ts'
import { checksHandlers } from './checks/handlers.ts'
import { collabHandlers } from './collab/handlers.ts'
import { commentCheckHandlers } from './comment-checks/routes.ts'
import { featureDesignHandlers } from './feature-designs/routes.ts'
import { commentHandlers } from './comments.ts'
import { contractHandlers } from './contracts/routes.ts'
import { designDocHandlers } from './design-docs/routes.ts'
import { codeImportHandlers } from './code-imports/routes.ts'
import { codeOwnerHandlers } from './code-owners/routes.ts'
import { codeUsesHandlers } from './code-uses/routes.ts'
import { documentFileHandlers } from './doc-files/routes.ts'
import { returnedFileHandlers } from './doc-files/returned-routes.ts'
import { documentHandlers } from './documents.ts'
import { evidenceHandlers } from './connections/evidence/routes.ts'
import { connectionHandlers } from './connections/service.ts'
import { designMapHandlers } from './design-map/routes.ts'
import { mapFeatureHandlers } from './design-map/feature-routes.ts'
import { featureHandlers } from './features.ts'
import { offerHandlers } from './finding-offers.ts'
import { findingHandlers } from './findings.ts'
import { apiCallerHandlers } from './api-callers/routes.ts'
import { impactHandlers } from './impact/routes.ts'
import { overlapHandlers } from './overlaps/routes.ts'
import { deputyHandlers } from './deputies/routes.ts'
import { programmeReleaseHandlers } from './programmes/release-routes.ts'
import { programmeHandlers } from './programmes/routes.ts'
import { projectRequestHandlers } from './project-requests/routes.ts'
import { guestHandlers } from './guests/routes.ts'
import { restrictedHandlers } from './restricted/routes.ts'
import { newCodeHandlers } from './new-code/routes.ts'
import { releaseFixesHandlers } from './release-fixes/routes.ts'
import { urgentFixHandlers } from './urgent-fixes/routes.ts'
import { featureRuleHandlers } from './feature-rules.ts'
import { ruleConfirmationHandlers } from './rule-confirmations.ts'
import { standardsHandlers } from '../standards/routes.ts'
import { prSyncHandlers } from './github/routes.ts'
import { traceProject } from './http.ts'
import { areaHandlers } from './areas/routes.ts'
import { memberHandlers } from './members.ts'
import { projectDocHandlers } from './project-docs.ts'
import { deletedDocumentHandlers } from './deleted-documents.ts'
import { projectDocNameHandlers } from './name-in-text.ts'
import { projectHomeHandlers } from './project-home.ts'
import { workflowRunHandlers } from './workflow-runs.ts'
import { projectHandlers } from './projects.ts'
import { codeRepositoriesHandlers } from './code-repositories.ts'
import { repositoryHandlers } from './repositories.ts'
import { repoSyncHandlers } from './repo-sync/routes.ts'
import { rehearsalHandlers } from './rehearsals.ts'
import { requirementSourceHandlers } from './requirement-sources.ts'
import { sourcesToCheckHandlers } from './source-changes/to-check.ts'
import { sourceQuestionHandlers } from './source-questions/routes.ts'
import { changeRequestHandlers } from './change-requests/routes.ts'
import { sourceCoverageHandlers } from './source-coverage.ts'
import { openPointHandlers } from './open-points/routes.ts'
import { ruleIdHandlers } from './rule-ids.ts'
import { ruleCheckHandlers } from './rule-checks/routes.ts'
import { ruleWhyHandlers } from './rule-why/routes.ts'
import { meetingsHandlers } from './meetings/routes.ts'
import { pageAlertHandlers } from './page-alerts/routes.ts'
import { reviewWalkHandlers } from './review-walk/routes.ts'
import { flagHandlers } from './flags/routes.ts'
import { secondLookHandlers } from './second-look/routes.ts'
import { expertInterviewHandlers } from './expert-interviews/routes.ts'
import { shareHandlers } from './shares.ts'
import { skillHandlers } from './skills.ts'
import { specHandlers } from './specs.ts'
import { suggestionHandlers } from './suggestions.ts'
import { templateHandlers } from './templates.ts'
import { parityHandlers } from './parity/routes.ts'
import { transitionHandlers } from './parity/transition/routes.ts'
import { cutoverHandlers } from './cutover/routes.ts'
import { recheckHandlers } from './feature-rechecks/routes.ts'
import { codeSortsHandlers } from './code-sorts/routes.ts'
import { pastWorkHandlers } from './past-work/routes.ts'
import { ruleReasonsHandlers } from './rule-reasons/routes.ts'
import { ruleVerdictsHandlers } from './rule-verdicts/routes.ts'
import { depthCheckHandlers } from './depth/check-routes.ts'
import { severalAnswersHandlers } from './several-answers/routes.ts'
import { oldSystemFileHandlers } from './old-system-files/routes.ts'
import { valueChangesHandlers } from './value-changes/routes.ts'
import { outsideActionsHandlers } from './outside-actions/routes.ts'
import { wordChangesHandlers } from './word-changes/routes.ts'
import { ruleSampleHandlers } from './rule-samples/routes.ts'
import { oldSystemHandlers } from './old-system/routes.ts'
import { oldSpecsHandlers } from './old-specs/routes.ts'
import { productForkHandlers } from './product-forks/routes.ts'
import { comparisonHandlers } from './comparisons/routes.ts'
import { recoveryHandlers } from './recovery/routes.ts'
import { closingHandlers } from './parity/closing/routes.ts'
import { retirementHandlers } from './retirement/routes.ts'
import { roomHandlers } from './room-routes.ts'
import { productMergeHandlers } from './product-merges/routes.ts'
import { parityRunHandlers } from './parity/runs/routes.ts'
import { lostProgramHandlers } from './lost-programs/routes.ts'
import { measurementHandlers } from './measurements/routes.ts'
import { resultHandlers } from './results/routes.ts'
import { sharedRequirementHandlers } from './shared-requirements/routes.ts'
import { platformUpgradeHandlers } from './platform-upgrades/routes.ts'
import { signatureHandlers } from './signatures/routes.ts'
import { contentsHandlers } from './folders/routes.ts'
import { placeHandlers } from './places/routes.ts'
import { repositoryTemplateHandlers } from './repository-templates.ts'
import { termHandlers } from './terms.ts'
import { mapWordHandlers } from './map-words/handlers.ts'
import { qualityHandlers } from './quality.ts'
import { controlHandlers } from './controls/handlers.ts'
import { demandHandlers } from './demands/handlers.ts'
import { topicHandlers } from './topics/routes.ts'
import { onePageHandlers } from './one-page/routes.ts'
import { requirementCaseHandlers } from './requirement-cases/routes.ts'
import { pageDepthHandlers } from './depth/routes.ts'
import { variantHandlers } from './variants/routes.ts'
import { questionSetHandlers } from './question-sets/routes.ts'
import { scopeHandlers } from './scope/routes.ts'
import { goalHandlers } from './goals/routes.ts'
import { workItemHandlers } from './work-items/routes.ts'
import { programWorkHandlers } from './work-items/program-work-routes.ts'
import { savedViewHandlers } from './work-items/view-routes.ts'
import { versionHandlers } from './versions/routes.ts'
import { pastVersionHandlers } from './past-versions/routes.ts'

export function specsHandlers(
  deps: AppDeps,
): Handlers<
  typeof SPECS_ROUTES &
    typeof CODE_REPOSITORIES_ROUTES &
    typeof SPECS_HOME_ROUTES &
    typeof SPECS_WORKFLOW_ROUTES &
    typeof SPECS_COLLAB_ROUTES &
    typeof SPECS_SUGGESTIONS_ROUTES &
    typeof SPECS_OFFER_ROUTES &
    typeof SPECS_REVIEW_WALK_ROUTES &
    typeof SPECS_FLAG_ROUTES &
    typeof SPECS_MEETINGS_ROUTES &
    typeof SPECS_PAGE_ALERT_ROUTES &
    typeof SPECS_SOURCES_ROUTES &
    typeof SPECS_SOURCE_QUESTIONS_ROUTES &
    typeof SPECS_OPEN_POINT_ROUTES &
    typeof SPECS_CHANGE_REQUEST_ROUTES &
    typeof SPECS_COMMENTS_ROUTES &
    typeof SPECS_COMMENT_CHECK_ROUTES &
    typeof SPECS_FEATURE_DESIGN_ROUTES &
    typeof SPECS_ONE_PAGE_ROUTES &
    typeof SPECS_PROJECT_DOCS_ROUTES &
    typeof SPECS_DESIGN_DOCS_ROUTES &
    typeof SPECS_SKILLS_ROUTES &
    typeof SPECS_FEATURE_ROUTES &
    typeof SPECS_CONNECTION_ROUTES &
    typeof SPECS_DESIGN_MAP_ROUTES &
    typeof SPECS_RETIREMENT_ROUTES &
    typeof SPECS_ROOM_ROUTES &
    typeof SPECS_CONTRACT_ROUTES &
    typeof SPECS_FEATURE_RULE_ROUTES &
    typeof SPECS_RULE_ID_ROUTES &
    typeof SPECS_RULE_CHECK_ROUTES &
    typeof SPECS_RULE_WHY_ROUTES &
    typeof SPECS_SECOND_LOOK_ROUTES &
    typeof SPECS_EXPERT_INTERVIEWS_ROUTES &
    typeof SPECS_AGENT_JOB_ROUTES &
    typeof SPECS_STATUS_PROPOSAL_ROUTES &
    typeof SPECS_AGENT_CHAT_ROUTES &
    typeof SPECS_PAGES_TO_TAKE_ROUTES &
    typeof SPECS_PAGE_TAKE_ROUTES &
    typeof SPECS_SENT_PAGE_ROUTES &
    Pick<typeof MODEL_WORDS_ROUTES, 'specs.modelWords.get'> &
    typeof SPECS_CHECKS_ROUTES &
    typeof SPECS_APPROVAL_ROUTES &
    typeof SPECS_APPROVAL_TEMPLATE_ROUTES &
    typeof SPECS_WORK_ITEM_ROUTES &
    typeof SPECS_VERSIONS_ROUTES &
    typeof SPECS_PAST_VERSION_ROUTES &
    typeof SPECS_REPO_ROUTES &
    typeof SPECS_PRS_ROUTES &
    typeof SPECS_VIEW_ROUTES &
    typeof SPECS_PROGRAM_WORK_ROUTES &
    typeof SPECS_DRIFT_ROUTES & typeof SPECS_DIFFERENCE_ROUTES &
    typeof SPECS_ATTACHMENT_ROUTES &
    typeof SPECS_DOCUMENT_FILE_ROUTES &
    typeof SPECS_CODE_IMPORT_ROUTES &
    typeof SPECS_CODE_USES_ROUTES &
    typeof SPECS_CODE_OWNER_ROUTES &
    typeof SPECS_RETURNED_FILE_ROUTES &
    typeof SPECS_TEMPLATE_ROUTES &
    typeof SPECS_REPOSITORY_TEMPLATE_ROUTES &
    typeof SPECS_PARITY_ROUTES &
    typeof SPECS_TRANSITION_ROUTES &
    typeof SPECS_CUTOVER_ROUTES &
    typeof SPECS_RECOVERY_ROUTES &
    typeof SPECS_RECOVERY_TREE_ROUTES &
    typeof SPECS_RECOVERY_REPORT_ROUTES &
    typeof SPECS_RECOVERY_WORK_ROUTES &
    typeof SPECS_PARITY_RUN_ROUTES &
    typeof SPECS_MEASUREMENT_ROUTES &
    typeof SPECS_RESULT_ROUTES &
    typeof SPECS_SHARED_REQUIREMENT_ROUTES &
    typeof SPECS_LOST_PROGRAM_ROUTES &
    typeof SPECS_PLATFORM_ROUTES &
    typeof SPECS_SIGNATURE_ROUTES &
    typeof SPECS_CLOSING_ROUTES &
    typeof SPECS_RECHECK_ROUTES &
    typeof SPECS_OLD_SPECS_ROUTES &
    typeof SPECS_CODE_SORTS_ROUTES &
    typeof SPECS_PAST_WORK_ROUTES &
    typeof SPECS_RULE_REASONS_ROUTES &
    typeof SPECS_RULE_VERDICT_ROUTES &
    typeof SPECS_DEPTH_ROUTES &
    typeof SPECS_SEVERAL_ANSWERS_ROUTES &
    typeof SPECS_RULE_SAMPLE_ROUTES &
    typeof SPECS_WORD_CHANGE_ROUTES &
    typeof SPECS_VALUE_CHANGE_ROUTES &
    typeof SPECS_OUTSIDE_ACTION_ROUTES &
    typeof SPECS_OLD_SYSTEM_FILE_ROUTES &
    typeof SPECS_OLD_SYSTEM_ROUTES &
    typeof SPECS_FORK_ROUTES &
    typeof SPECS_PRODUCT_MERGE_ROUTES &
    typeof SPECS_COMPARISON_ROUTES &
    typeof SPECS_CONTENTS_ROUTES &
    typeof SPECS_PLACE_ROUTES &
    typeof SPECS_TERM_ROUTES &
    typeof SPECS_MAP_WORD_ROUTES &
    typeof SPECS_QUALITY_ROUTES &
    typeof SPECS_DEMAND_ROUTES &
    typeof SPECS_CONTROL_ROUTES &
    typeof SPECS_TOPIC_ROUTES &
    typeof SPECS_REQUIREMENT_CASE_ROUTES &
    typeof SPECS_PAGE_DEPTH_ROUTES &
    typeof SPECS_MAP_FEATURE_ROUTES &
    typeof SPECS_SCOPE_ROUTES &
    typeof SPECS_GOALS_ROUTES &
    typeof SPECS_VARIANT_ROUTES &
    typeof SPECS_QUESTION_SET_ROUTES &
    typeof SPECS_SHARE_ROUTES &
    typeof SPECS_AREA_ROUTES &
    typeof SPECS_MIGRATION_ROUTES &
    typeof SPECS_FINDING_ROUTES &
    typeof SPECS_STANDARDS_ROUTES &
    typeof SPECS_NEW_CODE_ROUTES &
    typeof SPECS_RELEASE_FIXES_ROUTES &
    typeof SPECS_URGENT_FIX_ROUTES &
    typeof SPECS_PROJECT_REQUEST_ROUTES &
    typeof SPECS_DEPUTY_ROUTES &
    typeof SPECS_PROGRAMME_ROUTES &
    typeof SPECS_PROGRAMME_RELEASE_ROUTES &
    typeof GUEST_ROUTES &
    typeof SPECS_OVERLAP_ROUTES &
    typeof SPECS_API_CALLER_ROUTES &
    typeof SPECS_RESTRICTED_ROUTES &
    typeof SPECS_IMPACT_ROUTES
> {
  return withProjectSpans({
    ...projectHandlers(deps),
    ...projectHomeHandlers(deps),
    ...workflowRunHandlers(deps),
    ...memberHandlers(deps),
    ...repositoryHandlers(deps),
    ...codeRepositoriesHandlers(deps),
    ...specHandlers(deps),
    ...documentHandlers(deps),
    ...activityHandlers(),
    ...collabHandlers(deps),
    ...suggestionHandlers(deps),
    ...offerHandlers(deps),
    ...requirementSourceHandlers(deps),
    ...sourcesToCheckHandlers(deps),
    ...sourceQuestionHandlers(deps),
    ...sourceCoverageHandlers(deps),
    ...openPointHandlers(deps),
    ...ruleCheckHandlers(deps),
    ...ruleWhyHandlers(deps),
    ...reviewWalkHandlers(deps),
    ...flagHandlers(deps),
    ...meetingsHandlers(deps),
    ...pageAlertHandlers(deps),
    ...secondLookHandlers(deps),
    ...expertInterviewHandlers(deps),
    ...changeRequestHandlers(deps),
    ...commentHandlers(deps),
    ...commentCheckHandlers(deps),
    ...featureDesignHandlers(deps),
    ...projectDocHandlers(deps),
    ...deletedDocumentHandlers(deps),
    ...projectDocNameHandlers(deps),
    ...designDocHandlers(deps),
    ...skillHandlers(deps),
    ...featureHandlers(deps),
    ...connectionHandlers(deps),
    ...evidenceHandlers(deps),
    ...designMapHandlers(deps),
    ...mapFeatureHandlers(deps),
    ...contractHandlers(deps),
    ...featureRuleHandlers(deps),
    ...ruleConfirmationHandlers(deps),
    ...ruleIdHandlers(deps),
    ...agentJobHandlers(deps),
    ...statusProposalHandlers(deps),
    ...agentChatHandlers(deps),
    ...pagesToTakeHandlers(deps),
    ...pageTakeHandlers(deps),
    ...sentPageHandlers(deps),
    ...checksHandlers(deps),
    ...approvalHandlers(deps),
    ...approvalTemplateHandlers(deps),
    ...workItemHandlers(deps),
    ...programWorkHandlers(deps),
    ...versionHandlers(deps),
    ...pastVersionHandlers(deps),
    ...repoSyncHandlers(deps),
    ...prSyncHandlers(deps),
    ...savedViewHandlers(deps),
    ...driftHandlers(deps),
    ...differenceHandlers(deps),
    ...attachmentHandlers(deps),
    ...documentFileHandlers(deps),
    ...codeImportHandlers(deps),
    ...codeUsesHandlers(deps),
    ...codeOwnerHandlers(deps),
    ...returnedFileHandlers(deps),
    ...templateHandlers(deps),
    ...repositoryTemplateHandlers(deps),
    ...parityHandlers(deps),
    ...transitionHandlers(deps),
    ...cutoverHandlers(deps),
    ...recoveryHandlers(deps),
    ...parityRunHandlers(deps),
    ...measurementHandlers(deps),
    ...resultHandlers(deps),
    ...sharedRequirementHandlers(deps),
    ...lostProgramHandlers(deps),
    ...platformUpgradeHandlers(deps),
    ...signatureHandlers(deps),
    ...closingHandlers(deps),
    ...retirementHandlers(deps),
    ...roomHandlers(deps),
    ...recheckHandlers(deps),
    ...oldSpecsHandlers(deps),
    ...codeSortsHandlers(deps),
    ...pastWorkHandlers(deps),
    ...ruleReasonsHandlers(deps),
    ...ruleVerdictsHandlers(deps),
    ...depthCheckHandlers(deps),
    ...severalAnswersHandlers(deps),
    ...wordChangesHandlers(deps),
    ...valueChangesHandlers(deps),
    ...outsideActionsHandlers(deps),
    ...oldSystemFileHandlers(deps),
    ...ruleSampleHandlers(deps),
    ...oldSystemHandlers(deps),
    ...productForkHandlers(deps),
    ...productMergeHandlers(deps),
    ...comparisonHandlers(deps),
    ...contentsHandlers(deps),
    ...placeHandlers(deps),
    ...termHandlers(deps),
    ...mapWordHandlers(deps),
    ...qualityHandlers(deps),
    ...demandHandlers(deps),
    ...controlHandlers(deps),
    ...topicHandlers(deps),
    ...onePageHandlers(deps),
    ...requirementCaseHandlers(deps),
    ...pageDepthHandlers(deps),
    ...scopeHandlers(deps),
    ...goalHandlers(deps),
    ...variantHandlers(deps),
    ...questionSetHandlers(deps),
    ...shareHandlers(deps),
    ...rehearsalHandlers(deps),
    ...findingHandlers(deps),
    ...standardsHandlers(deps),
    ...newCodeHandlers(deps),
    ...releaseFixesHandlers(deps),
    ...urgentFixHandlers(deps),
    ...projectRequestHandlers(deps),
    ...deputyHandlers(deps),
    ...programmeHandlers(deps),
    ...areaHandlers(deps),
    ...programmeReleaseHandlers(deps),
    ...guestHandlers(deps),
    ...restrictedHandlers(deps),
    ...overlapHandlers(deps),
    ...apiCallerHandlers(deps),
    ...impactHandlers(deps),
  })
}

/** Every handler of a route with `:projectId` puts the project's id on the request span first (`traceProject`). */
function withProjectSpans<T extends Record<string, HandlerDef<any>>>(handlers: T): T {
  const out: Record<string, HandlerDef<any>> = {}
  for (const [id, def] of Object.entries(handlers)) {
    out[id] = {
      ...def,
      handle(ctx, input) {
        const projectId = (input.params as { projectId?: unknown } | undefined)?.projectId
        if (typeof projectId === 'string') traceProject(ctx, projectId)
        return def.handle(ctx, input)
      },
    }
  }
  return out as T
}
