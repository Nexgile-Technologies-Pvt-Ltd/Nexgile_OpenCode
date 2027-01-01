/**
 * The tools of the Specs MCP server (HND-01 step 4). `registerSpecsMcpTools` registers every module of
 * `SPECS_MCP_TOOL_MODULES` that the client's allow-list keeps (client-tools.ts), then answers `tools/call` through them
 * (tools/define.ts). SAG-02 added its two read tools (`search_knowledge`, `read_knowledge_file`), SAG-05 its read tool
 * `list_feedback_themes` and its write tool `submit_feedback`, SPC-14 its read tool `search_specs`, KB-1 its read tool
 * `view_knowledge_image`; their names and schemas are in `SPECS_MCP_TOOLS` (`@nexgile/platform-client/mcp-tools`).
 * AGT-2 added `list_document_comments` and `comment_on_document`. TST-1 added `list_test_cases` and `get_test_case`.
 * AGT-2.2 added the five proposal tools of an Ask the agent turn, which are registered only for a call with a turn's
 * token (`chatOnly`). GRN-2 added the turn's `ask_questions` (chat-only too, and not listed while `specs.agent_questions`
 * is off). BRN-2 added the read tool `get_code_coverage`. AGT-4.2 added `read_chat_attachment`, registered only for the
 * chat's own client (`agentOnly`). SYNC-1.1 added `get_push_changes` and `list_linked_documents`, SYNC-3
 * `get_document_changes` and `list_backlinks`. AGT-3.1 added
 * `list_skills` and `read_skill`, agent-only like `read_chat_attachment`. GRN-1.1 added the chat's `get_workflow_state`
 * and `set_workflow_state` (agent-only too, and not listed while `specs.agent_workflows` is off). TST-2 added the turn's
 * `propose_test_cases` (chat-only, and not listed while `specs.agent_test_cases` is off); WI-2 the turn's
 * `propose_work_item_changes` (chat-only, and not listed while `specs.agent_work_item_changes` is off), and UX-1 the
 * turn's `propose_wireframe` (chat-only, and not listed while `specs.agent_wireframes` is off). TST-5 added the write tool
 * `file_bug`, agent-only too (TST-4's test agent files bugs with it). AGT-6 added the read tool `read_shared_chats`
 * (the chats shared on a work item), for every client. BRN-1.1 added the read tool `get_code_index_status`, for every
 * client. TST-4 added `record_test_result`, registered only for a test agent turn's token (`testOnly`), which lists
 * `get_test_case`, `record_test_result` and `file_bug` and nothing else. AGT-8 added the turn's `search_web` and `read_web_page`
 * (chat-only, and not listed while `specs.agent_web_search` is off; each call also checks the organisation's setting).
 * CAG-1 added five write tools for coding agents (`create_work_item`, `update_work_item`, `create_knowledge_note`,
 * `suggest_knowledge_change`, `create_feedback_theme`), for every client but the Ask the agent chat's, behind the kill
 * switch `specs.coding_agent_writes` (coding-agent-writes.ts).
 * WIS-3 added the read tool `read_repository_wiki` (the wiki of a repository), for every client but the product's own two chats.
 * CWK-8 added `get_next_work_item` (which item to build next, and why) and the write tool `start_next_work_item` (takes it).
 * KB-4 added the read tool `list_done_work_items` (the items done in a range of dates, with their pull requests), for
 * every client, not listed while `specs.done_work_items` is off.
 * FB-3 added the read tools `get_feedback_item` and `get_feedback_theme`, for every client, and the project agent's
 * feedback writes `triage_feedback`, `update_feedback_theme` and `merge_feedback_themes` (agent-only, and not listed
 * while `specs.feedback_agent` is off; feedback-writes.ts).
 * GRN-7: in a Plan first turn (its token reads only), a write tool the chat's client would have with `specs:write`
 * answers `insufficient_scope` with why, rather than `forbidden`.
 * DBR-2 added the read tool `read_config_tables` (configuration tables and their rows, and which tables look like such), for every client;
 * DSI-5 added the read tool `read_frames` (what the frames in Figma beside a document's places show), for every client;
 * UX-3 added the read tool `read_wireframe` (the page of a wireframe or HTML prototype of a document), for every client;
 * a call answers `feature_disabled` while `specs.agent_wireframes` is off.
 * DSI-1 added the turn's `propose_contract` (chat-only, and not listed while `specs.contracts` is off).
 * DSI-4 added the read tool `list_terms` (the project's word for each thing), for every client, and the turn's
 * `propose_terms` (chat-only); neither is listed while `specs.terms` is off.
 * SCP-5 added the read tool `list_quality_questions` (which numbers a system needs), for every client, and the turn's
 * `suggest_quality_targets` (chat-only); neither is listed while `specs.quality_targets` is off.
 * IMP-8 added the read tool `list_measurements` (what was measured of the system that runs today), for every client, and the
 * turn's `suggest_measured_targets` (chat-only); neither is listed while `specs.measurements` is off. SCP-10 adds the
 * turn's `suggest_from_copy` (chat-only), not listed while `specs.variants` is off.
 * RPL-1 added the read tool `list_parity` (what an old system did, and whether the new one does it), for every client, and
 * the turn's `read_parity_folder` and `propose_parity` (chat-only); neither of these is listed while `specs.parity` is off.
 * RPL-5 adds the turn's `propose_cutover` (chat-only), not listed while `specs.cutover` is off.
 * RPL-6 adds the turn's `propose_difference_reasons` (chat-only), not listed while `specs.parity_runs` is off.
 * RPL-9 adds the turn's `propose_closing` (chat-only), not listed while `specs.closing` is off.
 * IMP-9 adds the turn's `check_platform_upgrade` (chat-only), not listed while `specs.platform_upgrades` is off.
 * RPL-8 adds the turn's `propose_merge` (chat-only), not listed while `specs.product_merge` is off.
 * SCP-6 adds the turn's `propose_question_sets` (chat-only), not listed while `specs.question_sets` is off.
 * SCP-14 adds the turn's `propose_goal_links` (chat-only), not listed while `specs.goals` is off.
 * RPL-7 added the read tool `list_live_features` (what is live in one country, at one customer or site), for every client.
 * SGN-4.2 adds `read_programme_state` and `write_programme_week` (agent-only), not listed while `specs.programmes` is off.
 * SOU-1 adds `note_only_on_paper` (agent-only), listed only for an answer of a long recovery run that reads what people wrote.
 * WHL-3 adds `read_run_page` (agent-only), listed only for an answer of a long recovery run that writes a branch of its tree.
 * LRN-3 adds `note_for_next_run` (agent-only), listed only for a run of an automation that keeps notes and for its chat.
 * LRN-4 adds `read_learning_places`, `note_learning_patterns` and `propose_improvement` (agent-only), listed only for a run of **Improve our skills**.
 * JSY-1 added the read tool `list_tracker_items` (the tickets copied from a tracker, for an import), for every client, not
 * listed while `specs.agent_tracker_items` is off. JSY-3 added the read tool `read_tracker_item` (one of them with its
 * comments) and the write tool `read_ticket_file` (a file attached to one becomes a knowledge file), for every client,
 * neither listed while `specs.tracker_comments` or `specs.agent_tracker_items` is off.
 * SCP-9 added the read tool `list_repository_templates` (what a person can start a new repository from), for every
 * client, not listed while `specs.repository_templates` is off.
 * SCP-1 added the turn's `read_demand_section`, `propose_demands`, `list_demands` and `propose_demand_links` (chat-only);
 * none is listed while `specs.demands` is off.
 * SCP-12 added the turn's `list_topics` and `record_topics` (chat-only); neither is listed while `specs.missing_topics` is off.
 * DPH-6 added the turn's `record_requirement_cases` (chat-only), not listed while `specs.full_depth` is off.
 * LNK-1 added the read tool `get_connections` (everything connected to one thing), for every client.
 * IMP-1 added the read tool `get_spec_impact` (what a spec touches), for every client, not listed while `specs.impact` is
 * off.
 * REG-1 added the read tool `list_open_points` (what is not settled in a project), for every client, and the turn's
 * `propose_open_point` (chat-only); neither is listed while `specs.open_points` is off.
 * SCP-3 has the read tool `list_change_requests` (what people asked to change after a version was frozen), for every
 * client, not listed while `specs.change_requests` is off.
 * RPO-5.1 added the turn's `open_repository` (the chat's client's alone, and only for a turn), not listed while
 * `specs.open_repository` is off; RPO-5.2 the same with `search_code_all`, not listed while `specs.search_all_code` is off
 * either. RPO-10 the same with `open_code_release` and `compare_code_releases`, not listed while `specs.code_releases` is off.
 * CIX-8 added the read tool `read_code_file_as_rules` (a process or a decision table of a repository in words), for every
 * client, not listed while `specs.rule_files` is off.
 * DBR-10 added `read_program`, `record_screen`, `record_try` and `note_program` (program.ts), for the token of a session
 * that goes through a program whose source is lost and for nobody else.
 * DOC-7 added the read tool `read_spec_index` (the folders of the specification and what is in them, numbered), for every client, and
 * the turn's `propose_structure` (chat-only); neither is listed while `specs.folders` is off.
 * DBR-7 added the turn's `propose_test_links` (chat-only), not listed while `specs.test_case_rules` is off.
 * OLD-8 added the turn's `propose_test_data` (chat-only), not listed while `specs.test_data` is off.
 * KNW-5 added the turn's `propose_drawing` and `read_drawing` (chat-only), not listed while `specs.drawings` is off.
 * PGE-7 added the turn's `propose_summary` (chat-only), not listed while `specs.one_page_summaries` is off.
 * DFT-2 added `report_difference` (agent-only), not listed while `specs.drift_differences` is off.
 * NXT-1 added the write tool `look_what_follows` (starts the list of what to do in other systems; no tool approves an entry), for every
 * client, not listed while `specs.outside_actions` is off.
 *
 * DOR-3: the tools for threads of Cowork (mcp/cowork/tools.ts) are no Specs tools: they have a registry, scopes and a switch of their own, and
 * come after these for a caller whose sign-in has a scope of Cowork.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { isMapMcpToolName, MAP_MCP_TOOL_NAMES } from '@nexgile/platform-client/company-map-mcp-tools'
import { COWORK_MCP_TOOL_NAMES, isCoworkMcpToolName } from '@nexgile/platform-client/cowork-mcp-tools'
import { isSpecsMcpToolName, SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { isClosed } from '../../modules/installation/gate.ts'
import { opensOnDemand, searchesAllCode } from '../../specs/agent-jobs/project-repositories.ts'
import { CODE_RELEASES_FLAG } from '../../specs/releases/code.ts'
import { turnHidesArgument, turnHidesTool } from '../agent-turn.ts'
import { allowedToolsOf, clientMayCall, isChatOnlyTool, isTestOnlyTool, isWorkflowTool, keptForAgent, OPENED_FOR_A_TURN, REPORT_DIFFERENCE, REPORT_SECURITY_FINDING, SPECS_AGENT_CLIENT_ID, SPECS_PROGRAM_TOOLS, SPECS_STUDIO_TOOLS, SPECS_TEST_AGENT_TOOLS, SYSTEM_TOOL } from '../client-tools.ts'
import { mayUse } from '../company-map/scopes.ts'
import { mapOffWords, registerMapMcpTools } from '../company-map/tools.ts'
import { registerCoworkMcpTools } from '../cowork/tools.ts'
import { addCommentTool } from './add-comment.ts'
import { askQuestionsTool } from './ask-questions.ts'
import { commentOnDocumentTool } from './comment-on-document.ts'
import { createFeedbackThemeTool } from './create-feedback-theme.ts'
import { createKnowledgeNoteTool } from './create-knowledge-note.ts'
import { createWorkItemTool } from './create-work-item.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { installToolCalls, installToolList, type McpToolContext, type McpToolDeps, type SpecsMcpToolModule } from './define.ts'
import { FEEDBACK_AGENT_OFF, feedbackAgentOn, isFeedbackWriteTool, mergeFeedbackThemesTool, triageFeedbackTool, updateFeedbackThemeTool } from './feedback-writes.ts'
import { fileBugTool } from './file-bug.ts'
import { getCodeCoverageTool } from './get-code-coverage.ts'
import { getCodeIndexStatusTool } from './get-code-index-status.ts'
import { OPEN_REPOSITORY_OFF, openRepositoryTool } from './open-repository.ts'
import { getFeedbackItemTool } from './get-feedback-item.ts'
import { getFeedbackThemeTool } from './get-feedback-theme.ts'
import { getDocumentChangesTool } from './get-document-changes.ts'
import { getPushChangesTool } from './get-push-changes.ts'
import { getTestCaseTool } from './get-test-case.ts'
import { getWorkItemTool } from './get-work-item.ts'
import { lookWhatFollowsTool, OUTSIDE_ACTIONS_OFF, outsideActionsToolOn } from './look-what-follows.ts'
import { linkPullRequestTool } from './link-pull-request.ts'
import { listDocumentCommentsTool } from './list-document-comments.ts'
import { listFeedbackThemesTool } from './list-feedback-themes.ts'
import { getConnectionsTool } from './get-connections.ts'
import { listBacklinksTool } from './list-backlinks.ts'
import { listLinkedDocumentsTool } from './list-linked-documents.ts'
import { listProjectsTool } from './list-projects.ts'
import { listSkillsTool } from './list-skills.ts'
import { listLiveFeaturesTool } from './list-live-features.ts'
import { listParityTool } from './list-parity.ts'
import { isProgrammeTool, programmeToolsOn, PROGRAMMES_OFF, readProgrammeStateTool, writeProgrammeWeekTool } from './programme-week.ts'
import { noteForNextRunTool } from './note-for-next-run.ts'
import { noteOnlyOnPaperTool } from './note-only-on-paper.ts'
import { readRunPageTool } from './read-run-page.ts'
import { noteLearningPatternsTool, proposeImprovementTool, readLearningPlacesTool } from './skill-learning.ts'
import { noteProgramTool, readProgramTool, recordScreenTool, recordTryTool } from './program.ts'
import { proposePackageChangeTool, proposeSystemsTool, READY_CONNECTIONS_OFF, readBusinessMapTool, readDocumentsTool, readPackageFormatTool, readPackageTool, readReadyConnectionsTool, readTestReportTool } from './studio.ts'
import { checkPlatformUpgradeTool, PLATFORM_UPGRADES_OFF, platformUpgradeToolOn } from './check-platform-upgrade.ts'
import { CLOSING_OFF, closingToolOn, proposeClosingTool } from './propose-closing.ts'
import { MERGE_OFF, mergeToolOn, proposeMergeTool } from './propose-merge.ts'
import { CUTOVER_OFF, cutoverToolOn, proposeCutoverTool } from './propose-cutover.ts'
import { PARITY_RUNS_OFF, parityRunsToolOn, proposeDifferenceReasonsTool } from './propose-difference-reasons.ts'
import { PARITY_OFF, parityToolsOn, proposeParityTool, readParityFolderTool } from './propose-parity.ts'
import { READ_REPOSITORY_WIKI, readRepositoryWikiTool, WIKIS_OFF } from './read-repository-wiki.ts'
import { listRepositoryTemplatesTool, REPOSITORY_TEMPLATES_OFF, repositoryTemplatesOn } from './list-repository-templates.ts'
import { getSpecImpactTool, IMPACT_OFF, impactToolOn } from './get-spec-impact.ts'
import { knowledgeOutlineOn, knowledgeOutlineTool, OUTLINE_OFF } from './knowledge-outline.ts'
import { CHANGE_REQUESTS_OFF, changeRequestsToolOn, listChangeRequestsTool } from './list-change-requests.ts'
import { listOpenPointsTool, OPEN_POINTS_OFF, openPointsToolOn } from './list-open-points.ts'
import { listTermsTool, TERMS_OFF, termsOn } from './list-terms.ts'
import { proposeTestDataTool, TEST_DATA_OFF, testDataToolOn } from './propose-test-data.ts'
import { DRAWINGS_OFF, drawingsToolOn, proposeDrawingTool, readDrawingTool } from './drawings.ts'
import { proposeSummaryTool, SUMMARIES_OFF, summariesToolOn } from './propose-summary.ts'
import { proposeTestLinksTool, TEST_LINKS_OFF, testLinksToolOn } from './propose-test-links.ts'
import { listTrackerItemsTool, TRACKER_ITEMS_OFF, trackerItemsOn } from './list-tracker-items.ts'
import { readTicketFileTool } from './read-ticket-file.ts'
import { CASES_OFF, casesToolOn, recordRequirementCasesTool } from './requirement-cases.ts'
import { readTrackerItemTool, TICKET_COMMENTS_OFF, ticketToolsOn } from './read-tracker-item.ts'
import { listMeasurementsTool, MEASUREMENTS_OFF, measurementToolsOn } from './list-measurements.ts'
import { listQualityQuestionsTool } from './list-quality-questions.ts'
import { QUALITY_OFF, qualityToolsOn } from './quality-documents.ts'
import { suggestFromCopyTool } from './suggest-from-copy.ts'
import { suggestMeasuredTargetsTool } from './suggest-measured-targets.ts'
import { suggestQualityTargetsTool } from './suggest-quality-targets.ts'
import { proposeQuestionSetsTool, QUESTION_SETS_OFF, questionSetsToolOn } from './question-sets.ts'
import { GOALS_OFF, goalsToolOn, proposeGoalLinksTool } from './goal-links.ts'
import { isTopicTool, listTopicsTool, recordTopicsTool, TOPICS_OFF, topicToolsOn } from './topics.ts'
import { DEMANDS_OFF, demandToolsOn, isDemandTool, listDemandsTool, proposeDemandLinksTool, proposeDemandsTool, readDemandSectionTool } from './demands.ts'
import { listSpecDocumentsTool } from './list-spec-documents.ts'
import { listTestCasesTool } from './list-test-cases.ts'
import { listKnowledgeFoldersTool } from './list-knowledge-folders.ts'
import { listWorkItemsTool } from './list-work-items.ts'
import { DONE_WORK_ITEMS_OFF, doneWorkItemsOn, listDoneWorkItemsTool } from './list-done-work-items.ts'
import { proposeTermsTool } from './propose-terms.ts'
import { proposeStructureTool, STRUCTURE_OFF } from './propose-structure.ts'
import { proposeOpenPointTool } from './propose-open-point.ts'
import { proposeWireframeTool, WIREFRAMES_OFF } from './propose-wireframe.ts'
import { CONTRACTS_OFF, proposeContractTool } from './propose-contract.ts'
import { ITEM_CHANGES_OFF, proposeDeleteTool, proposeDocumentTool, proposeMoveTool, proposeRenameTool, proposeTestCasesTool, proposeWorkItemChangesTool, proposeWorkItemsTool, TEST_CASES_OFF } from './propose.ts'
import { readChatAttachmentTool } from './read-chat-attachment.ts'
import { readConnectedSystemTool, SYSTEMS_OFF, systemToolsOn } from './connected-systems.ts'
import { CONFIG_TABLES_OFF, configTablesToolOn, readConfigTablesTool } from './read-config-tables.ts'
import { FRAMES_OFF, framesToolOn, readFramesTool } from './read-frames.ts'
import { readCodeFileAsRulesTool, RULE_FILES_OFF, ruleFilesOn } from './read-code-file-as-rules.ts'
import { readKnowledgeFileTool } from './read-knowledge-file.ts'
import { readSharedChatsTool } from './read-shared-chats.ts'
import { readSkillTool } from './read-skill.ts'
import { FOLDERS_OFF, folderToolsOn, isFolderTool, readSpecIndexTool } from './read-spec-index.ts'
import { readSpecDocumentTool } from './read-spec-document.ts'
import { readWireframeTool } from './read-wireframe.ts'
import { recordTestResultTool } from './record-test-result.ts'
import { readWhatWaitsTool } from './read-what-waits.ts'
import { DIFFERENCES_OFF, differencesToolOn, reportDifferenceTool } from './report-difference.ts'
import { reportSecurityFindingTool, SECURITY_FINDINGS_OFF, securityFindingsOn } from './report-security-finding.ts'
import { SEARCH_CODE_ALL_OFF, searchCodeAllTool } from './search-code-all.ts'
import { CODE_RELEASES_OFF, compareCodeReleasesTool, openCodeReleaseTool } from './code-releases.ts'
import { searchKnowledgeTool } from './search-knowledge.ts'
import { searchSpecsTool } from './search-specs.ts'
import { submitFeedbackTool } from './submit-feedback.ts'
import { suggestKnowledgeChangeTool } from './suggest-knowledge-change.ts'
import { suggestSpecChangeTool } from './suggest-spec-change.ts'
import { updateWorkItemTool } from './update-work-item.ts'
import { getNextWorkItemTool, startNextWorkItemTool } from './next-work-item.ts'
import { updateWorkItemStatusTool } from './update-work-item-status.ts'
import { VARIANTS_OFF, variantsToolOn } from './variants.ts'
import { viewKnowledgeImageTool } from './view-knowledge-image.ts'
import { readWebPageTool, searchWebTool, WEB_OFF } from './web.ts'
import { AREA_TOOLS } from '../area-tools.ts'
import { whoamiTool } from './whoami.ts'
import { getWorkflowStateTool, setWorkflowStateTool, WORKFLOWS_OFF, workflowsOn } from './workflow-state.ts'

/**
 * The ten tools of step 4, KB-4's done items, SPC-14's search, SAG-02's two knowledge tools, KB-2's knowledge folders, KB-1's image tool, AGT-4.2's chat file tool,
 * AGT-3.1's two skill tools,
 * SAG-05's two feedback tools, AGT-2's two document comment tools, TST-1's two test case tools, BRN-2's coverage tool, BRN-1.1's code index status tool,
 * SYNC-1.1's two push tools, SYNC-3's two document change tools,
 * AGT-2.2's five proposal tools, TST-2's `propose_test_cases`, GRN-2's `ask_questions`, GRN-1.1's two workflow tools,
 * IMP-10's `report_security_finding` (after `ask_questions`), TST-5's `file_bug`, TST-4's `record_test_result`, CAG-1's five write tools, FB-3's two feedback reads (after
 * `list_feedback_themes`) and its three feedback writes, and UX-3's `read_wireframe` (after `view_knowledge_image`), in
 * the order `tools/list` names them.
 */
export const SPECS_MCP_TOOL_MODULES: readonly SpecsMcpToolModule[] = [
  whoamiTool,
  listProjectsTool,
  listWorkItemsTool,
  listDoneWorkItemsTool,
  getNextWorkItemTool,
  getWorkItemTool,
  listSpecDocumentsTool,
  readSpecIndexTool,
  readSpecDocumentTool,
  searchSpecsTool,
  searchKnowledgeTool,
  knowledgeOutlineTool,
  readKnowledgeFileTool,
  listKnowledgeFoldersTool,
  viewKnowledgeImageTool,
  readWireframeTool,
  readFramesTool,
  readConfigTablesTool,
  readConnectedSystemTool,
  readChatAttachmentTool,
  listSkillsTool,
  listTermsTool,
  listQualityQuestionsTool,
  listMeasurementsTool,
  listTopicsTool,
  listParityTool,
  listLiveFeaturesTool,
  listTrackerItemsTool,
  readTrackerItemTool,
  readTicketFileTool,
  readParityFolderTool,
  listRepositoryTemplatesTool,
  readDemandSectionTool,
  getSpecImpactTool,
  listOpenPointsTool,
  listChangeRequestsTool,
  readProgrammeStateTool,
  listDemandsTool,
  readSkillTool,
  readSharedChatsTool,
  searchWebTool,
  readWebPageTool,
  listFeedbackThemesTool,
  getFeedbackItemTool,
  getFeedbackThemeTool,
  listDocumentCommentsTool,
  listTestCasesTool,
  getTestCaseTool,
  getCodeCoverageTool,
  getCodeIndexStatusTool,
  readCodeFileAsRulesTool,
  openRepositoryTool,
  searchCodeAllTool,
  openCodeReleaseTool,
  compareCodeReleasesTool,
  getPushChangesTool,
  listLinkedDocumentsTool,
  getDocumentChangesTool,
  listBacklinksTool,
  getConnectionsTool,
  readRepositoryWikiTool,
  startNextWorkItemTool,
  lookWhatFollowsTool,
  updateWorkItemStatusTool,
  linkPullRequestTool,
  addCommentTool,
  suggestSpecChangeTool,
  commentOnDocumentTool,
  reportDifferenceTool,
  proposeDocumentTool,
  proposeStructureTool,
  proposeWorkItemsTool,
  proposeRenameTool,
  proposeMoveTool,
  proposeDeleteTool,
  proposeWorkItemChangesTool,
  proposeWireframeTool,
  proposeContractTool,
  proposeOpenPointTool,
  proposeTermsTool,
  proposeParityTool,
  proposeDifferenceReasonsTool,
  proposeCutoverTool,
  proposeClosingTool,
  checkPlatformUpgradeTool,
  proposeMergeTool,
  proposeQuestionSetsTool,
  proposeGoalLinksTool,
  suggestQualityTargetsTool,
  suggestFromCopyTool,
  suggestMeasuredTargetsTool,
  recordTopicsTool,
  recordRequirementCasesTool,
  proposeDemandsTool,
  proposeDemandLinksTool,
  proposeTestLinksTool,
  proposeTestDataTool,
  proposeDrawingTool,
  proposeSummaryTool,
  proposeTestCasesTool,
  askQuestionsTool,
  readDrawingTool,
  readWhatWaitsTool,
  reportSecurityFindingTool,
  getWorkflowStateTool,
  setWorkflowStateTool,
  fileBugTool,
  recordTestResultTool,
  readProgramTool,
  recordScreenTool,
  recordTryTool,
  noteProgramTool,
  readPackageTool,
  readPackageFormatTool,
  readBusinessMapTool,
  readDocumentsTool,
  readTestReportTool,
  readReadyConnectionsTool,
  proposeSystemsTool,
  proposePackageChangeTool,
  submitFeedbackTool,
  createWorkItemTool,
  updateWorkItemTool,
  createKnowledgeNoteTool,
  suggestKnowledgeChangeTool,
  createFeedbackThemeTool,
  writeProgrammeWeekTool,
  noteForNextRunTool,
  noteOnlyOnPaperTool,
  readRunPageTool,
  readLearningPlacesTool,
  noteLearningPatternsTool,
  proposeImprovementTool,
  triageFeedbackTool,
  updateFeedbackThemeTool,
  mergeFeedbackThemesTool,
]

const isCodeReleaseTool = (name: string) => name === 'open_code_release' || name === 'compare_code_releases'

export function registerSpecsMcpTools(server: McpServer, deps: McpToolDeps, ctx: McpToolContext, modules: readonly SpecsMcpToolModule[] = SPECS_MCP_TOOL_MODULES): void {
  // TST-4: a test agent turn's token gets its own three tools in place of its client's list
  // DBR-10: so does the token of a session through a program whose source is lost, and STU-3: that of an answer of Studio's assistant
  const ownTools = ctx.testTurn ? SPECS_TEST_AGENT_TOOLS : ctx.programTurn ? SPECS_PROGRAM_TOOLS : ctx.studioTurn ? SPECS_STUDIO_TOOLS : null
  const allowed = ownTools ?? allowedToolsOf(ctx.principal.clientId, ctx.principal.scopes)
  // AUTO-1: an automation's turn does not list the tools its run denies, nor an area of a long run (RPO-7.2) what its work
  // does not need; AGT-2.2: a chat-only tool is listed only for a
  // turn; AGT-4.2: an agent-only tool only for the chat's own client
  // GRN-2: the Questions card only while its kill switch is on (a call then answers `feature_disabled`)
  const questionsOff = (name: string) => name === 'ask_questions' && ctx.agentTurn != null && !deps.app.flags.isEnabled('specs.agent_questions', { orgId: ctx.agentTurn.orgId, userId: ctx.principal.userId })
  // GRN-1.1: the workflow tools only while their kill switch is on (for the turn's organisation when there is a turn)
  const workflowsOff = (name: string) => isWorkflowTool(name) && !workflowsOn(deps, ctx, ctx.agentTurn?.orgId)
  // TST-2: Draft test cases only while their kill switch is on
  const testCasesOff = (name: string) => name === 'propose_test_cases' && ctx.agentTurn != null && !deps.app.flags.isEnabled('specs.agent_test_cases', { orgId: ctx.agentTurn.orgId, userId: ctx.principal.userId })
  // WI-2: work item changes only while their kill switch is on
  const itemChangesOff = (name: string) =>
    name === 'propose_work_item_changes' && ctx.agentTurn != null && !deps.app.flags.isEnabled('specs.agent_work_item_changes', { orgId: ctx.agentTurn.orgId, userId: ctx.principal.userId })
  // UX-1: wireframes only while their kill switch is on
  const wireframesOff = (name: string) =>
    name === 'propose_wireframe' && ctx.agentTurn != null && !deps.app.flags.isEnabled('specs.agent_wireframes', { orgId: ctx.agentTurn.orgId, userId: ctx.principal.userId })
  // DSI-1: API contracts only while their kill switch is on
  const contractsOff = (name: string) => name === 'propose_contract' && ctx.agentTurn != null && !deps.app.flags.isEnabled('specs.contracts', { orgId: ctx.agentTurn.orgId, userId: ctx.principal.userId })
  // TST-4: a test agent turn lists its own tools only; its record_test_result is listed for no one else
  const testTurnTool = (name: string) => (ownTools ? (ownTools as readonly string[]).includes(name) : !isTestOnlyTool(name))
  // AGT-8: the web tools only while their kill switch is on (the organisation's own setting is checked by each call)
  const webOff = (name: string) => (name === 'search_web' || name === 'read_web_page') && ctx.agentTurn != null && (isClosed('web_search') || !deps.app.flags.isEnabled('specs.agent_web_search', { orgId: ctx.agentTurn.orgId, userId: ctx.principal.userId }))
  // RPO-5.1: opening a repository only for a turn (its answer is what the opening is for), and while its kill switch is on
  const openWithoutTurn = (name: string) => OPENED_FOR_A_TURN.has(name) && !ctx.agentTurn
  const openOff = (name: string) => name === 'open_repository' && ctx.agentTurn != null && !opensOnDemand((key, scope) => deps.app.flags.isEnabled(key, scope), ctx.agentTurn.orgId)
  // RPO-5.2: the search over all repositories only while its kill switch is on too
  const searchAllOff = (name: string) => name === 'search_code_all' && ctx.agentTurn != null && !searchesAllCode((key, scope) => deps.app.flags.isEnabled(key, scope), ctx.agentTurn.orgId)
  // RPO-10: the code of releases only while its kill switch is on
  const codeReleasesOff = (name: string) => isCodeReleaseTool(name) && ctx.agentTurn != null && !deps.app.flags.isEnabled(CODE_RELEASES_FLAG, { orgId: ctx.agentTurn.orgId })
  const listedWhenOn = (name: string) =>
    (allowed === null || allowed.includes(name)) &&
    testTurnTool(name) &&
    !(isChatOnlyTool(name) && !ctx.agentTurn && !ctx.studioTurn) &&
    !openWithoutTurn(name) &&
    !keptForAgent(ctx.principal.clientId, name) &&
    !turnHidesTool(ctx.agentTurn ?? null, name)
  // KB-4: the items done in a range of dates only while its kill switch is on (for the turn's organisation when there is a turn)
  const doneOff = (name: string) => name === 'list_done_work_items' && !doneWorkItemsOn(deps, ctx, ctx.agentTurn?.orgId)
  // FB-3: the agent's feedback writes only while their kill switch is on
  const feedbackOff = (name: string) => isFeedbackWriteTool(name) && !feedbackAgentOn(deps, ctx, ctx.agentTurn?.orgId)
  // IMP-10: the report of a security finding only while its kill switch is on
  const findingsOff = (name: string) => name === REPORT_SECURITY_FINDING && !securityFindingsOn(deps, ctx, ctx.agentTurn?.orgId)
  // DFT-2: differences between code and documents only while their kill switch is on
  const differencesOff = (name: string) => name === REPORT_DIFFERENCE && !differencesToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // DSI-4: the project's list of terms only while its kill switch is on
  const termsOff = (name: string) => (name === 'list_terms' || name === 'propose_terms') && !termsOn(deps, ctx, ctx.agentTurn?.orgId)
  // DBR-7: links between test cases and rules only while their kill switch is on
  const testDataOff = (name: string) => name === 'propose_test_data' && !testDataToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // KNW-5: clickable designs and slides only while their kill switch is on
  const drawingsOff = (name: string) => (name === 'propose_drawing' || name === 'read_drawing') && !drawingsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // PGE-7: one-page summaries only while their kill switch is on
  const summariesOff = (name: string) => name === 'propose_summary' && !summariesToolOn(deps, ctx, ctx.agentTurn?.orgId)
  const testLinksOff = (name: string) => name === 'propose_test_links' && !testLinksToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-5: the questions and the targets only while their kill switch is on
  const qualityOff = (name: string) => (name === 'list_quality_questions' || name === 'suggest_quality_targets') && !qualityToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-10: bringing a variant's copy into the common document only while the kill switch is on
  const variantsOff = (name: string) => name === 'suggest_from_copy' && !variantsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // IMP-8: what was measured, and targets out of it, only while their kill switch is on
  const measurementsOff = (name: string) => (name === 'list_measurements' || name === 'suggest_measured_targets') && !measurementToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-9: the repository templates only while their kill switch is on
  const templatesOff = (name: string) => name === 'list_repository_templates' && !repositoryTemplatesOn(deps, ctx, ctx.agentTurn?.orgId)
  // WIS-3: the wikis of repositories only for somebody with an organisation for which their switch is on (route.ts asks)
  const wikisOff = (name: string) => name === READ_REPOSITORY_WIKI && ctx.hasWikis !== true
  // JSY-1: the tickets copied from a tracker only while their kill switch is on
  const trackerItemsOff = (name: string) => name === 'list_tracker_items' && !trackerItemsOn(deps, ctx, ctx.agentTurn?.orgId)
  // JSY-3: a ticket with its comments and its files only while their kill switch is on too
  const ticketOff = (name: string) => (name === 'read_tracker_item' || name === 'read_ticket_file') && !ticketToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // DSI-5: the frames in Figma only while their kill switch is on
  const framesOff = (name: string) => name === 'read_frames' && !framesToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // the organisation's other systems (docs/specs/other-systems.md) only while their kill switch is on
  const systemsOff = (name: string) => name === SYSTEM_TOOL && !systemToolsOn(deps, ctx, ctx.agentTurn?.orgId ?? ctx.agentJob?.orgId)
  // DBR-2: configuration tables only while their kill switch is on
  const configTablesOff = (name: string) => name === 'read_config_tables' && !configTablesToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-1: the demands of a tender only while their kill switch is on
  const demandsOff = (name: string) => isDemandTool(name) && !demandToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-12: the topics to check only while their kill switch is on
  const topicsOff = (name: string) => isTopicTool(name) && !topicToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // DPH-6: how requirements stand with the list of cases only while the switch of that list is on
  const casesOff = (name: string) => name === 'record_requirement_cases' && !casesToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // NXT-1: the list of what to do in other systems only while its switch is on
  const actionsOff = (name: string) => name === 'look_what_follows' && !outsideActionsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // DOC-7: the folders of the specification only while their kill switch is on
  const foldersOff = (name: string) => isFolderTool(name) && !folderToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // IMP-1: what a spec touches only while its kill switch is on
  const impactOff = (name: string) => name === 'get_spec_impact' && !impactToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // REG-1: the project's open points only while their kill switch is on
  // TRC-8: the outline of knowledge files only while its kill switch is on
  const outlineOff = (name: string) => name === 'read_knowledge_outline' && !knowledgeOutlineOn(deps, ctx, ctx.agentTurn?.orgId ?? ctx.agentJob?.orgId)
  const pointsOff = (name: string) => (name === 'list_open_points' || name === 'propose_open_point') && !openPointsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-3: the project's change requests only while their kill switch is on
  const changeRequestsOff = (name: string) => name === 'list_change_requests' && !changeRequestsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // RPL-1: what the agent proposes for a parity plan only while its kill switch is on (list_parity goes on reading)
  const parityOff = (name: string) => (name === 'read_parity_folder' || name === 'propose_parity') && !parityToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // RPL-6: what the agent suggests for differences of compared runs only while their kill switch is on
  const runsOff = (name: string) => name === 'propose_difference_reasons' && !parityRunsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // RPL-5: what the agent proposes for a switch-over only while its kill switch is on
  const cutoverOff = (name: string) => name === 'propose_cutover' && !cutoverToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // RPL-9: what the agent proposes for closing an old system only while its kill switch is on
  const isClosingOff = (name: string) => name === 'propose_closing' && !closingToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // IMP-9: what the agent says of an upgrade only while its kill switch is on
  const platformUpgradesOff = (name: string) => name === 'check_platform_upgrade' && !platformUpgradeToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // RPL-8: what the agent says of products that become one only while the kill switch is on
  const mergeOff = (name: string) => name === 'propose_merge' && !mergeToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-6: the questions it proposes for people only while the kill switch is on
  const questionSetsOff = (name: string) => name === 'propose_question_sets' && !questionSetsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // SCP-14: the goals it proposes for requirements only while the kill switch is on
  const goalsOff = (name: string) => name === 'propose_goal_links' && !goalsToolOn(deps, ctx, ctx.agentTurn?.orgId)
  // SGN-4.2: a programme's numbers and its weekly page only while the kill switch is on
  const programmesOff = (name: string) => isProgrammeTool(name) && !programmeToolsOn(deps, ctx, ctx.agentTurn?.orgId)
  // SGN-7: a turn of somebody with a role on a part of the project lists what works for a part
  const outsidePart = (name: string) => ctx.agentTurn?.areas === true && !AREA_TOOLS.has(name)
  // CIX-8: processes and decision tables in words only while their kill switch is on
  const ruleFilesOff = (name: string) => name === 'read_code_file_as_rules' && !ruleFilesOn(deps, ctx, ctx.agentTurn?.orgId)
  // CNX-12: what the catalogue of ready connections has, only while its part of Studio is on
  const readyConnectionsOff = (name: string) =>
    (name === 'read_ready_connections' || name === 'propose_systems') && ctx.studioTurn != null && !deps.app.flags.isEnabled('studio.gaps.cnx', { orgId: ctx.studioTurn.orgId, userId: ctx.principal.userId })
  const listed = (name: string) => listedWhenOn(name) && !readyConnectionsOff(name) && !outsidePart(name) && !programmesOff(name) && !questionsOff(name) && !workflowsOff(name) && !testCasesOff(name) && !itemChangesOff(name) && !wireframesOff(name) && !drawingsOff(name) && !summariesOff(name) && !contractsOff(name) && !webOff(name) && !doneOff(name) && !feedbackOff(name) && !findingsOff(name) && !differencesOff(name) && !termsOff(name) && !testLinksOff(name) && !testDataOff(name) && !qualityOff(name) && !variantsOff(name) && !measurementsOff(name) && !templatesOff(name) && !wikisOff(name) && !demandsOff(name) && !topicsOff(name) && !casesOff(name) && !actionsOff(name) && !questionSetsOff(name) && !goalsOff(name) && !impactOff(name) && !foldersOff(name) && !pointsOff(name) && !changeRequestsOff(name) && !outlineOff(name) && !trackerItemsOff(name) && !ticketOff(name) && !framesOff(name) && !configTablesOff(name) && !systemsOff(name) && !parityOff(name) && !runsOff(name) && !cutoverOff(name) && !isClosingOff(name) && !platformUpgradesOff(name) && !mergeOff(name) && !openOff(name) && !searchAllOff(name) && !ruleFilesOff(name) && !codeReleasesOff(name)
  for (const m of modules) if (listed(m.name)) m.register(server, deps, ctx)
  // DOR-3: the tools for threads of Cowork come last, so that the list of a caller without them stays as it is
  registerCoworkMcpTools(server, deps, ctx)
  // USE-8: and so do those for the company map
  registerMapMcpTools(server, deps, ctx)
  const coworkOff = (name: string) => ctx.codeThreads !== undefined && isCoworkMcpToolName(name)
  const mapOff = (name: string) => ctx.companyMap !== undefined && isMapMcpToolName(name) && mayUse(ctx.principal, name)
  // GRN-1.1, TST-2, WI-2, UX-1, DSI-1, FB-3, IMP-10: a workflow tool, propose_test_cases, propose_work_item_changes,
  // propose_wireframe, propose_contract, a feedback write or report_security_finding the caller would have, while its switch is off, says so (`feature_disabled`)
  const switchedOff = (name: string) =>
    coworkOff(name)
      ? ctx.codeThreads!.without
      : mapOff(name)
      ? mapOffWords(ctx.companyMap!)
      : !listedWhenOn(name)
      ? null
      : workflowsOff(name)
        ? WORKFLOWS_OFF
        : testCasesOff(name)
          ? TEST_CASES_OFF
          : itemChangesOff(name)
            ? ITEM_CHANGES_OFF
            : wireframesOff(name)
              ? WIREFRAMES_OFF
              : contractsOff(name)
                ? CONTRACTS_OFF
                : webOff(name)
                  ? WEB_OFF
                  : doneOff(name)
                    ? DONE_WORK_ITEMS_OFF
                    : feedbackOff(name)
                      ? FEEDBACK_AGENT_OFF
                      : findingsOff(name)
                        ? SECURITY_FINDINGS_OFF
                        : differencesOff(name)
                          ? DIFFERENCES_OFF
                        : termsOff(name)
                          ? TERMS_OFF
                          : testLinksOff(name)
                            ? TEST_LINKS_OFF
                          : testDataOff(name)
                            ? TEST_DATA_OFF
                          : drawingsOff(name)
                            ? DRAWINGS_OFF
                          : summariesOff(name)
                            ? SUMMARIES_OFF
                          : qualityOff(name)
                            ? QUALITY_OFF
                            : variantsOff(name)
                              ? VARIANTS_OFF
                            : measurementsOff(name)
                              ? MEASUREMENTS_OFF
                            : templatesOff(name)
                              ? REPOSITORY_TEMPLATES_OFF
                            : wikisOff(name)
                              ? WIKIS_OFF
                            : demandsOff(name)
                              ? DEMANDS_OFF
                              : topicsOff(name)
                                ? TOPICS_OFF
                              : casesOff(name)
                                ? CASES_OFF
                              : actionsOff(name)
                                ? OUTSIDE_ACTIONS_OFF
                              : questionSetsOff(name)
                                ? QUESTION_SETS_OFF
                              : goalsOff(name)
                                ? GOALS_OFF
                              : impactOff(name)
                                ? IMPACT_OFF
                              : foldersOff(name)
                                ? (name === 'propose_structure' ? STRUCTURE_OFF : FOLDERS_OFF)
                              : pointsOff(name)
                                ? OPEN_POINTS_OFF
                              : changeRequestsOff(name)
                                ? CHANGE_REQUESTS_OFF
                                : outlineOff(name)
                                ? OUTLINE_OFF
                                : trackerItemsOff(name)
                                ? TRACKER_ITEMS_OFF
                                : ticketOff(name)
                                ? TICKET_COMMENTS_OFF
                                : framesOff(name)
                                ? FRAMES_OFF
                                : systemsOff(name)
                                ? SYSTEMS_OFF
                                : configTablesOff(name)
                                ? CONFIG_TABLES_OFF
                                : parityOff(name)
                                ? PARITY_OFF
                                : runsOff(name)
                                ? PARITY_RUNS_OFF
                                : cutoverOff(name)
                                ? CUTOVER_OFF
                                : isClosingOff(name)
                                ? CLOSING_OFF
                                : platformUpgradesOff(name)
                                ? PLATFORM_UPGRADES_OFF
                                : mergeOff(name)
                                ? MERGE_OFF
                                : programmesOff(name)
                                ? PROGRAMMES_OFF
                                : openOff(name)
                                  ? OPEN_REPOSITORY_OFF
                                  : searchAllOff(name)
                                  ? SEARCH_CODE_ALL_OFF
                                  : codeReleasesOff(name)
                                  ? CODE_RELEASES_OFF
                                  : ruleFilesOff(name)
                                  ? RULE_FILES_OFF
                                  : readyConnectionsOff(name)
                                  ? READY_CONNECTIONS_OFF
                                  : null
  // GRN-7: a write tool the chat's client has with specs:write, called in a Plan first turn (its token reads only)
  const turn = ctx.agentTurn
  const readsOnly = async (name: string) =>
    turn && !turn.automation && !ctx.principal.scopes.includes('specs:write') && isSpecsMcpToolName(name) && SPECS_MCP_TOOLS[name].access === 'write' && clientMayCall(ctx.principal.clientId, name) && (await deps.store.turnPlanOnly?.(turn)) === true
      ? PLAN_FIRST_READS_ONLY
      : null
  installToolCalls(
    server,
    [...modules.map((m) => m.name), ...(ctx.codeThreads ? COWORK_MCP_TOOL_NAMES : []), ...(ctx.companyMap ? MAP_MCP_TOOL_NAMES : [])],
    ctx,
    switchedOff,
    readsOnly,
  )
  // our own agent hears of the map where it works, and another program with the right to read it, where there is one (list-terms.ts)
  const hasMap = ctx.agentTurn ? deps.app.flags.isEnabled(COMPANY_MAP_FLAG, { orgId: ctx.agentTurn.orgId, userId: ctx.principal.userId }) : ctx.principal.scopes.includes('company_map:read') && (ctx.companyMap?.organisations.length ?? 0) > 0
  installToolList(server, ctx.agentTurn != null || ctx.cowork != null, (tool, argument) => turnHidesArgument(ctx.agentTurn ?? null, tool, argument), hasMap)
}

/** GRN-7: what a write tool called in a Plan first turn answers (`insufficient_scope`). */
export const PLAN_FIRST_READS_ONLY =
  'Plan first is on: this turn reads only, so nothing was changed. Do not write now: end your answer with the options and ask which one to carry out (ask_questions). The turn that carries out the option the person picks may write.'
