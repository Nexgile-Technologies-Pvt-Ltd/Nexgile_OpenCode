/** All routes of the Runtime. What is not here is not served. */
import type { Route } from '../http/routes.ts'
import { a2aRoutes } from './a2a.ts'
import { a2aVisitorRoutes } from './a2a-visitors.ts'
import { accessKeyRoutes } from './access-keys.ts'
import { actionRoutes } from './actions.ts'
import { agentRoutes } from './agents.ts'
import { alertRoutes } from './alerts.ts'
import { apiFileRoute } from './api-file.ts'
import { areaAccountRoutes } from './area-accounts.ts'
import { areaSettingRoutes } from './area-settings.ts'
import { changesOverviewRoutes } from './changes-overview.ts'
import { askedOftenRoutes } from './asked-often.ts'
import { askedRoutes } from './asked.ts'
import { billRoutes } from './bills.ts'
import { boxRoutes } from './box.ts'
import { brokenPageRoutes } from './broken-pages.ts'
import { calculationRoutes } from './calculations.ts'
import { budgetRoutes } from './budgets.ts'
import { channelSettingRoutes } from './channel-settings.ts'
import { channelRoutes } from './channels.ts'
import { checkRoutes } from './checks.ts'
import { connectRoutes } from './connect.ts'
import { connectionCheckRoutes } from './connection-checks.ts'
import { connectionProofRoutes } from './connection-proofs.ts'
import { connectionTableRoutes } from './connection-tables.ts'
import { connectionTryRoutes } from './connection-tries.ts'
import { connectionChoiceRoutes } from './connection-choices.ts'
import { connectionCallRoutes } from './connection-calls.ts'
import { connectionRoutes } from './connections.ts'
import { mcpServerRoutes } from './mcp-servers.ts'
import { otherAgentRoutes } from './other-agents.ts'
import { conversationRoutes } from './conversations.ts'
import { sheetRoutes } from './sheets.ts'
import { decisionRoutes } from './decision.ts'
import { doorRoutes } from './door.ts'
import { readyCodeRoutes } from './ready-code.ts'
import { filePageRoutes } from './file-pages.ts'
import { outsidePlaceRoutes } from './outside-places.ts'
import { pageReadingRoutes } from './page-reading.ts'
import { fileVersionRoutes } from './file-versions.ts'
import { areaFileRoutes } from './area-files.ts'
import { fileLinkRoutes } from './file-links.ts'
import { fileRoutes } from './files.ts'
import { findRunRoutes } from './find-runs.ts'
import { runFileRoutes } from './run-files.ts'
import { runRowRoutes } from './run-rows.ts'
import { healthRoutes } from './health.ts'
import { identityRoutes } from './identities.ts'
import { inboxRoutes } from './inbox.ts'
import { meRoutes } from './me.ts'
import { absenceRoutes } from './absences.ts'
import { knowledgeBaseRoutes } from './knowledge-bases.ts'
import { knowledgeGraphRoutes } from './knowledge-graph.ts'
import { knowledgeIndexRoutes } from './knowledge-index.ts'
import { knowledgeFactRoutes } from './knowledge-facts.ts'
import { wholeFactRoutes } from './knowledge-facts-whole.ts'
import { knowledgeGroupRoutes } from './knowledge-groups.ts'
import { knowledgeQuestionRoutes } from './knowledge-questions.ts'
import { knowledgeAroundRoutes } from './knowledge-around.ts'
import { knowledgeRecordRoutes } from './knowledge-records.ts'
import { knowledgeScanRoutes } from './knowledge-scans.ts'
import { wholeBaseRoutes } from './knowledge-whole.ts'
import { knowledgeSourceRoutes } from './knowledge-sources.ts'
import { keptValueRoutes } from './kept-values.ts'
import { libraryRoutes } from './libraries.ts'
import { memoryRoutes } from './memory.ts'
import { memoryEntryRoutes } from './memory-entries.ts'
import { memoryActivityRoutes } from './memory-activity.ts'
import { memoryHealthRoutes } from './memory-health.ts'
import { memoryOldKindsRoutes } from './memory-old-kinds.ts'
import { memoryProposalRoutes } from './memory-proposals.ts'
import { memoryServiceRoutes } from './memory-services.ts'
import { modelConnectionRoutes } from './model-connections.ts'
import { modelMakerRoutes } from './model-makers.ts'
import { modelRoutes } from './models.ts'
import { newPartRoutes } from './new-parts.ts'
import { noticeRoutes } from './notices.ts'
import { myConnectionRoutes } from './my-connections.ts'
import { mailDesignRoutes } from './mail-designs.ts'
import { outsideRoutes } from './outside.ts'
import { pageRoutes } from './pages.ts'
import { peopleRoutes } from './people.ts'
import { programRoutes } from './programs.ts'
import { publicAgentRoutes } from './public-agents.ts'
import { caseSetRoutes } from './case-sets.ts'
import { caseTestRoutes } from './case-tests.ts'
import { runClassRoutes } from './run-class.ts'
import { qualityRoutes } from './quality.ts'
import { qualityRoundRoutes } from './quality-rounds.ts'
import { recheckRoutes } from './rechecks.ts'
import { recoveryRoutes } from './recovery.ts'
import { releaseRoutes } from './releases.ts'
import { secretRoutes } from './secrets.ts'
import { repeatRunRoutes } from './repeat-runs.ts'
import { triesRoutes } from './tries.ts'
import { runQuestionRoutes } from './run-questions.ts'
import { ruleFindRoutes } from './rule-finds.ts'
import { ruleMeasureRoutes } from './rule-measures.ts'
import { runTroubleRoutes } from './run-troubles.ts'
import { keptOtherwiseRoutes } from './kept-otherwise.ts'
import { runLeftRoutes } from './run-left.ts'
import { broughtRoutes } from './brought.ts'
import { cameAgainRoutes } from './came-again.ts'
import { runPictureRoutes } from './run-picture.ts'
import { runComputerRoutes } from './run-computers.ts'
import { runWorkbenchRoutes } from './run-workbenches.ts'
import { runPlanRoutes } from './run-plans.ts'
import { runRoutes } from './runs.ts'
import { eventAddressRoutes } from './event-addresses.ts'
import { scheduleCallRoutes } from './schedule-calls.ts'
import { scheduleRoutes } from './schedules.ts'
import { signInRoutes } from './sign-in.ts'
import { sourceRoutes } from './sources.ts'
import { startListRoutes } from './start-lists.ts'
import { startRoutes } from './starts.ts'
import { helpDoorRoutes } from './help-doors.ts'
import { heldCaseRoutes } from './held-cases.ts'
import { stopRoutes } from './stops.ts'
import { evidenceRoutes } from './evidence.ts'
import { organizationRulesRoutes } from './organization-rules.ts'
import { dangerRoutes } from './danger.ts'
import { personRequestRoutes } from './person-requests.ts'
import { cameBackRoutes } from './came-back.ts'
import { promiseRoutes } from './promises.ts'
import { saidNoRoutes } from './said-no.ts'
import { studioRoutes } from './studio.ts'
import { studioPageRoutes } from './studio-page.ts'
import { telemetryRoutes } from './telemetry.ts'
import { toolRoutes } from './tools.ts'
import { troubleRoutes } from './troubles.ts'
import { timeRoutes } from './times.ts'
import { toursRoutes } from './tours.ts'
import { grpcRoutes } from './grpc.ts'
import { guardRoutes } from './guard.ts'
import { usageRoutes } from './usage.ts'
import { usePlannedRoutes } from './use-planned.ts'
import { useReportRoutes } from './use-report.ts'
import { workRoutes } from './work.ts'
import { nightRestRoutes } from './night-rest.ts'
import { telephonesRoutes } from './telephones.ts'
import { workingTimeRoutes } from './working-time.ts'
import { workerRoutes } from './worker.ts'
import { visitorRoutes } from './visitors.ts'

export const ROUTES: readonly Route[] = [
  ...healthRoutes,
  apiFileRoute(() => ROUTES),
  ...signInRoutes,
  ...meRoutes,
  ...absenceRoutes,
  ...connectionRoutes,
  ...connectionCallRoutes,
  ...connectionChoiceRoutes,
  ...secretRoutes,
  ...connectionTryRoutes,
  ...connectionCheckRoutes,
  ...connectionProofRoutes,
  ...connectionTableRoutes,
  ...mcpServerRoutes,
  ...otherAgentRoutes,
  ...askedRoutes,
  ...a2aRoutes,
  ...myConnectionRoutes,
  ...areaAccountRoutes,
  ...connectRoutes,
  ...channelRoutes,
  ...channelSettingRoutes,
  ...peopleRoutes,
  ...accessKeyRoutes,
  ...identityRoutes,
  ...agentRoutes,
  ...billRoutes,
  ...budgetRoutes,
  ...alertRoutes,
  ...usageRoutes,
  ...useReportRoutes,
  ...usePlannedRoutes,
  ...guardRoutes,
  ...qualityRoutes,
  ...qualityRoundRoutes,
  ...caseTestRoutes,
  ...runClassRoutes,
  ...caseSetRoutes,
  ...releaseRoutes,
  ...ruleFindRoutes, ...ruleMeasureRoutes, ...runTroubleRoutes,
  ...runComputerRoutes,
  ...runWorkbenchRoutes,
  ...runPlanRoutes,
  ...repeatRunRoutes,
  ...triesRoutes,
  ...troubleRoutes,
  ...stopRoutes,
  ...heldCaseRoutes,
  ...helpDoorRoutes,
  ...recoveryRoutes,
  ...organizationRulesRoutes,
  ...evidenceRoutes,
  ...dangerRoutes,
  ...personRequestRoutes,
  ...promiseRoutes,
  ...cameBackRoutes,
  ...saidNoRoutes,
  ...studioPageRoutes,
  ...studioRoutes,
  ...sourceRoutes,
  ...pageRoutes,
  ...knowledgeBaseRoutes,
  ...knowledgeRecordRoutes,
  ...knowledgeAroundRoutes,
  ...knowledgeScanRoutes,
  ...knowledgeIndexRoutes,
  ...knowledgeGraphRoutes,
  ...knowledgeGroupRoutes,
  ...knowledgeQuestionRoutes,
  ...wholeBaseRoutes,
  ...knowledgeFactRoutes,
  ...wholeFactRoutes,
  ...knowledgeSourceRoutes,
  ...noticeRoutes,
  ...memoryRoutes,
  ...memoryActivityRoutes,
  ...memoryHealthRoutes,
  ...memoryOldKindsRoutes,
  ...memoryEntryRoutes,
  ...memoryProposalRoutes,
  ...memoryServiceRoutes,
  ...keptValueRoutes,
  ...boxRoutes,
  ...calculationRoutes,
  ...areaSettingRoutes,
  ...changesOverviewRoutes,
  ...newPartRoutes,
  ...modelRoutes,
  ...modelConnectionRoutes,
  ...modelMakerRoutes,
  ...checkRoutes,
  ...toolRoutes,
  ...startRoutes,
  ...scheduleRoutes, ...scheduleCallRoutes,
  ...areaFileRoutes,
  ...eventAddressRoutes,
  ...fileRoutes,
  ...fileLinkRoutes,
  ...filePageRoutes,
  ...outsidePlaceRoutes,
  ...pageReadingRoutes,
  ...fileVersionRoutes,
  ...conversationRoutes,
  ...sheetRoutes,
  ...workRoutes,
  ...workingTimeRoutes,
  ...nightRestRoutes,
  ...telephonesRoutes,
  ...toursRoutes,
  ...brokenPageRoutes,
  ...runRoutes,
  ...findRunRoutes,
  ...recheckRoutes,
  ...startListRoutes,
  ...askedOftenRoutes,
  ...runRowRoutes, ...runFileRoutes,
  ...runQuestionRoutes,
  ...runPictureRoutes,
  ...keptOtherwiseRoutes,
  ...runLeftRoutes,
  ...broughtRoutes,
  ...cameAgainRoutes,
  ...timeRoutes,
  ...actionRoutes,
  ...decisionRoutes,
  ...inboxRoutes,
  ...outsideRoutes,
  ...mailDesignRoutes,
  ...programRoutes,
  ...publicAgentRoutes,
  ...visitorRoutes,
  ...a2aVisitorRoutes,
  ...libraryRoutes,
  ...grpcRoutes(() => ROUTES),
  ...telemetryRoutes,
  ...workerRoutes,
  ...doorRoutes,
  ...readyCodeRoutes,
]
