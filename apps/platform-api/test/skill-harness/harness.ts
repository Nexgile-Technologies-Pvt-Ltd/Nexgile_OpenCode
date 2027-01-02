/**
 * SSK-3.2: the skill test harness. It plays an Ask the agent chat on a fixture project (fixtures.ts) with a scripted
 * model, in memory: no database, no runner, no model.
 *
 * - **The prompt** of each turn is made by the code a real turn uses (`agentChatTurnPrompts` and
 *   `agentChatTurnSkillLines` of `agent-chat/turn-prompt.ts`, `buildAgentChatInstructions`): the fixture's documents
 *   (the question's context first, text within the prompt's budget, as turns.ts `promptDocuments` reads them), its
 *   repository, its skills listed for `read_skill`, SSK-2.2's writing rules (listed, and carried whole for a question on
 *   a document of a kind with rules), the chosen skill in its `<skill>` section, and the conversation so far with each
 *   Questions card and the person's answers as the platform writes them (`renderAgentChatQuestions`,
 *   `renderAgentChatAnswers`).
 * - **The model** is a function the test writes (`scriptedSkillModel` plays a list of steps): each step is some text of
 *   the answer and the tool calls it makes; a step without calls ends the answer. It sees the prompt and what each
 *   call answered.
 * - **Each tool call** is checked as the Specs MCP server would: the tool is one the turn offers (the chat's client's
 *   tools, `allowedToolsOf`, less those a switch turns off), its input passes the tool's own schema, it names the
 *   fixture's project, documents, specs, skills and notes (else `not_found`), the person's role allows the change
 *   (`roleAllowsSpecs`, `knowledgeActionsIn`: `forbidden`), SSK-2.2's rules were read in this answer
 *   (`rules_not_read`, with the server's own message), a quote is in the document (`anchor_not_found`,
 *   `anchor_ambiguous`, against the editor's plain text and within one table cell, as the server quotes), each source it
 *   names has its words in a note or an attached file and its place in the text (TRC-1's `source_refused`), a Questions card passes GRN-2's `questionsCardOf` and is asked once an answer (the answer ends
 *   with it), a note's name passes `knowledgeNameProblem` and is free, proposed test cases pass TST-1's
 *   `checkTestCaseFields` and name criteria their spec has, and an answer holds at most
 *   `AGENT_CHAT_LIMITS.proposalsPerMessage` proposals.
 * - **What the reads answer** is made from the fixture and checked against the tool's output schema, so a skill's
 *   script reads what the server would send: `whoami`, `list_projects`, `list_spec_documents`, `read_spec_document`,
 *   `search_knowledge` (every word in a section of a note; two hits of a note and TRC-8's `moreHits` for the others),
 *   `read_knowledge_outline` (a note's headings with their length), `read_knowledge_file`, `list_skills`, `read_skill`,
 *   `list_test_cases`, `list_document_comments` (the fixture's threads, open or resolved: GRN-3.1, KB-4; then the
 *   agent's: an earlier chat's given as `openThreads` and this chat's, GRN-4.1, and those of the store's other chats,
 *   open or resolved, SYNC-2.1), `list_knowledge_folders`, GRN-1.2's
 *   `get_workflow_state` and `set_workflow_state` (the guided workflows' saved progress, refused to a role that may
 *   not suggest; BRN-2.2: where the documents a saved Reverse engineering run names are, `held`), BRN-1.2's
 *   `get_code_index_status` (the fixture's repository, ready or still indexing: `codeIndex`), BRN-2.1's
 *   `get_code_coverage` (the fixture's repository covered by the code links of the project's documents, as
 *   coverage.ts' `coverageOf` counts it),
 *   `read_chat_attachment` (a file of the fixture's `attachments/` a question attached, KB-4; an image answers its
 *   facts, shown unless it is larger than a model is shown, UX-2),
 *   `list_done_work_items` (the fixture's work items done in the range, with their pull requests, at the chat's
 *   `now`: KB-4), `get_push_changes` (a push of the fixture's `pushes.json`) and `list_linked_documents` (the
 *   documents' Markdown links into the repository, SYNC-1.2), `open_code_release` and `compare_code_releases` (RPO-10:
 *   the releases of the fixture, releases.ts). `comment_on_document` holds back a review finding an
 *   open thread already makes (GRN-4.1's `sameFinding`, as the server does) and answers that thread with `existing`;
 *   RVW-3: so does one that a person called not a problem (`notAProblem`), and `list_document_comments` lists those.
 *   A note's document (`read_knowledge_file`'s `documentId`) is read and suggested on like any document (KB-4's
 *   decision log, with `suggest_spec_change` `at: 'end'`), and a proposed note's links to proposed work items are
 *   checked as propose.ts does (`agentChatProposalLinkProblem`). `report_security_finding` (IMP-10) keeps a report on
 *   the store (`findings`), one that says what another said once (`sameFinding`), and answers each the same.
 *   `report_difference` (DFT-2) keeps a difference on the store too (`differences`), its words and its lines found as the
 *   platform finds them (differences.ts), and the same one once.
 *   `list_tracker_items` (JSY-1.2) reads the tickets of the fixture's `jira/` under the mapping of the store, with the
 *   platform's own rules (copied-tickets.ts), and a second work item for one of them is refused. `read_tracker_item` (JSY-3)
 *   gives one with its comments, `read_ticket_file` makes a knowledge note of an attached file, and the words of a comment
 *   that a source or a side of an open point names are looked for in it.
 *   `propose_open_point` (REG-1.2) keeps its points on the store too (`points`), each side's words found and the same
 *   passages once, as the platform does (RUL-4: a rule that looks wrong found in its feature document, and asked once;
 *   the harness's code never changes), and `list_open_points` lists them. A store with a `programme` (SGN-4.2) is a
 *   programme's: `read_programme_state` answers its numbers, and `write_programme_week` keeps the page on the store under
 *   the platform's own rules (`@nexgile/spec-model/programme-week`). The writes are recorded
 *   (`suggestions`, `comments`, `proposals`, the card); a note proposed and then applied with `chat.apply` is a
 *   knowledge note of the project from then on.
 * - **A project's state across chats** (GRN-1.2): a chat made with a `store` (`newSkillProjectStore`) shares it with
 *   every other chat made with it: the saved workflow progress, the documents `chat.create` made from a proposal (a
 *   spec's three documents, a feature, product or steering document, each starting with its title, its sections as
 *   the server suggests them), the phases marked approved (`approved`) and the comment threads its chats started
 *   (`threads`, SYNC-2.1: open until `resolveSkillThread`), so a second chat resumes what the first one saved and
 *   reads the first one's threads; BRN-2.2: the notes applied (`notes`) and the document proposals of the answers
 *   that stand (`proposals`: `chat.stop` stops the last answer, which then keeps none, as the platform does). Any other offered tool is checked against its schema
 *   and answered as accepted without being simulated (`simulated: false`).
 *
 * - **The code graph** (DBR-4.2): a chat made with a `codeGraph` offers the `nxgraph_*` tools too, which the runner adds to
 *   a session and not the Specs MCP server; code-graph.ts answers them with the packed engine from the fixture's files.
 *
 * - **A long recovery run** (RPO-7): a chat made with `recoveryArea` is the agent's work on one area. It gets the prompt of
 *   `agent-chat/recovery-turn.ts` (the skill, the places of the area and the run's common list) and an area's few tools,
 *   and what it proposes goes into the store's list (`recovery`), where a name or a title that another area has is refused.
 *
 * SRC-16: a note's text and an attached file's go through the platform's own `leaveOut` before the model gets them, and the
 * reads answer a note's level (`trust`) once a note of the fixture has one.
 *
 * The person answers a card with `chat.answer` (by question number and option number or label, checked by GRN-2's
 * `checkedAnswers`; `keepDefaults` keeps the defaults a card shows chosen, GRN-3.1), which sends the next turn. The harness's own tests are `harness.test.ts`; each built-in
 * skill's scripted run is `builtin-skills.test.ts` (docs/specs/skills.md, "Testing built-in skills").
 */
import { AGENT_CHAT_LIMITS, DEMAND_LIMITS, SECURITY_FINDING_LIMITS, checkQuoteFields, checkTestCaseFields, checkThemeFields, FEATURE_TREE_MAX_DEPTH, FEEDBACK_QUOTE_LIMITS, knowledgeNameProblem, normalizeExternalUrl, openQuestionKey, GOALS_LIMITS, THEME_CASE_TEXT_FIELDS, WORK_ITEM_STATUS_NAMES, type AgentChatAnswers, type AgentChatQuestion, type ConfigTableCandidates, FeatureFlagReads, type DemandListKind, type KnowledgeTrustLevel, type KnowledgeValidityMark, type OpenPointKind, type OpenPointState, type SecurityFindingEvidence, type SecurityFindingKind, type SecurityFindingSeverity, type SpecsRole, type ProgrammeWeekWriter, type RecoveryPath, type TrackerMapping, type Transition, type ClosingProposedPoint, type MergeSide } from '@nexgile/platform-client'
import { doneWorkItemsRange, SPECS_MCP_LIMITS, SPECS_MCP_TOOLS, testLinesOf, type SpecsMcpToolInput, type SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import {
  AGENT_CHAT_PROMPT_DOCUMENT_CHARS,
  AGENT_CHAT_WRITE_LIMITS,
  agentChatDocumentSections,
  agentChatProposalLinkProblem,
  agentChatReferenceLines,
  agentChatReferenceSummary,
  agentChatSkillSummary,
  markdownTextLevels,
  renderAgentChatAnswers,
  renderAgentChatQuestions,
  type AgentChatPromptContext,
  type AgentChatPromptDocument,
  type AgentChatPromptRuleSkill,
  type AgentChatTurnMessage,
  agentChatLanguageLines,
  agentChatOnePageLines,
} from '@nexgile/shared/specs/agent-chat-prompt'
import { manyUnknownTypes } from '@nexgile/shared/codebase-index'
import { switchedOff } from '@nexgile/shared/codebase-index/test-code'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { exportLanguageOf } from '@nexgile/shared/codebase-index/readers'
import { SPEC_AGENT_CHAT_PROMPT_MAX_CHARS } from '@nexgile/shared/specs/agent-chat-runner'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { changedPlaces, documentPassages, exactAnchorId, isAmbiguousAnchor, quoteIndex, resolveSourceAnchor, samePassages, sourceAnchorsOf, type Passage } from '@nexgile/spec-model'
import { codeLinesOf, withoutLineNumbers } from '@nexgile/spec-model/code-evidence'
import { repeatedRuleIds } from '@nexgile/spec-model/feature-rule-ids'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { phaseOrderProblems, phaseOrderProblemText } from '@nexgile/spec-model/phase-order'
import { NOT_YET, type PlaceCell } from '@nexgile/spec-model/places'
import { knownNumbers, unknownNumbers, unprovenSentences, weekText, type WeekNumbers } from '@nexgile/spec-model/programme-week'
import { countRules, isMarked, NO_RULES, ruleCountsText, rulesIn, type RuleCertaintyCounts } from '@nexgile/spec-model/rule-certainty'
import { SKILL_CATEGORIES, skillRuleActionOfKind, type SkillRuleAction } from '@nexgile/spec-model/skills'
import { criterionIdsOf } from '@nexgile/spec-model/skills/draft-test-cases'
import { proposedRules } from '@nexgile/spec-model/skills/proposed-rules'
import { FINDING_KINDS, kindOfLabel, sameFinding, withoutLabel, type FindingKind } from '@nexgile/spec-model/skills/review'
import type { SkillRun, SkillRunAnswer, SkillRunDemand, SkillRunDemandList, SkillRunDocument, SkillRunParityFeature, SkillRunProposal, SkillRunTopics } from '@nexgile/spec-model/skills/rubric-checks'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { knowledgeActionsIn } from '../../src/knowledge/authz.ts'
import { withoutUnseenMarks } from '@nexgile/file-readers/unseen-words'
import { leaveOut } from '../../src/knowledge/left-out/leave-out.ts'
import { readingNoteTexts } from '../../src/knowledge/reading-report.ts'
import { allowedToolsOf, SPECS_AGENT_CLIENT_ID } from '../../src/mcp/client-tools.ts'
import { upgradeNextStep } from '../../src/mcp/tools/check-platform-upgrade.ts'
import { noEvidenceAtAll, sourcesRefusedText, type NamedEvidence, type NamedRuleState } from '../../src/mcp/tools/named-sources.ts'
import type { FrameBeside } from '../../src/specs/frames/agent.ts'
import { placesRefusedText, sidesRefusedText, type NamedSide } from '../../src/specs/open-points/agent.ts'
import { isSamePlace } from '../../src/specs/open-points/oddities.ts'
import { pickRule } from '../../src/specs/open-points/behaviour.ts'
import { passageOf } from '../../src/specs/open-points/service.ts'
import { neededBy, neededText, rulesOfDrafts, type DraftableRule, type NamedRuleOfCase } from '../../src/testing/rule-drafts.ts'
import { wordingKey } from '../../src/specs/rule-certainty.ts'
import { changeLines, nearlySame } from '../../src/specs/agent-chat/new-change.ts'
import { quoteForms, type QuotedPassage } from '../../src/mcp/tools/quote-forms.ts'
import { nameTaken, PROTOTYPE_NOT_LIVE, refuseKeysOfPrototype, takenInRun, ticketTwice } from '../../src/mcp/tools/propose.ts'
import { turnHidesTool, type AgentTurnRef } from '../../src/mcp/agent-turn.ts'
import { skillWords } from '../../src/specs/agent-chat/skills.ts'
import { areaPromptLines, type ListedDocument } from '../../src/specs/recovery/prompt.ts'
import { skillWithCases, withCases } from '../../src/specs/requirement-cases/agent.ts'
import { casesGuide, casesOf } from '@nexgile/spec-model/requirement-cases'
import { RECOVERY_SKILL_SOURCE, recoveryTurnPrompts } from '../../src/specs/agent-chat/recovery-turn.ts'
import { WORKFLOW_SKILL_SOURCES } from '../../src/specs/agent-chat/workflow-caps.ts'
import { releaseNamed, repositoryOf, withLinks } from '../../src/mcp/tools/code-releases.ts'
import { checkWireframeHtml, WIREFRAMES_OFF } from '../../src/mcp/tools/propose-wireframe.ts'
import { demandsAnswer, FORBIDDEN as DEMANDS_FORBIDDEN, isDemandTool, linksAnswer, namedDemands, NO_LIST as NO_DEMAND_LIST, NO_LISTS as NO_DEMAND_LISTS, noListOf, proposedAnswer, sectionAnswer } from '../../src/mcp/tools/demands.ts'
import { measuredEntry, whatToMeasure } from '../../src/mcp/tools/list-measurements.ts'
import { QUALITY_WRONG_KIND } from '../../src/mcp/tools/quality-documents.ts'
import { matchFound, type FoundClause, type KnownDemand } from '../../src/specs/demands/finds.ts'
import { knownAnswer, proposedSetsAnswer, QUESTION_SETS_FORBIDDEN, setsToMake, type ProposedSet } from '../../src/mcp/tools/question-sets.ts'
import { leftOutOf, type KnownQuestions, type LeftOutQuestion } from '../../src/specs/question-sets/known.ts'
import { copyAnswer, writtenOf } from '../../src/mcp/tools/suggest-from-copy.ts'
import { variantNamed } from '../../src/mcp/tools/variants.ts'
import { copyDifferences, copyGroup, type SuggestedDifferences } from '../../src/specs/variants/copies.ts'
import { drawnText } from '../../src/specs/drawings/store.ts'
import { drawnPage, DRAWINGS_FORBIDDEN, DRAWINGS_OFF, missingIn } from '../../src/mcp/tools/drawings.ts'
import { summaryProblems } from '../../src/mcp/tools/propose-summary.ts'
import { goalLinksAnswer, GOALS_FORBIDDEN, NO_GOALS } from '../../src/mcp/tools/goal-links.ts'
import type { ProposedResult } from '../../src/specs/goals/agent.ts'
import { projectGoals } from '@nexgile/spec-model/goals'
import { isTopicTool, NO_SYSTEMS, recordedAnswer, topicsAnswer, TOPICS_FORBIDDEN } from '../../src/mcp/tools/topics.ts'
import { judgeTopics, TOPIC_DOCUMENT_KINDS, topicsLeft, topicsWithPassages, type FoundTopic, type TakenTopic } from '../../src/specs/topics/judge.ts'
import type { KnownTopic } from '../../src/specs/topics/own.ts'
import { PROJECT_TOPICS } from '@nexgile/spec-model/topic-catalogue'
import { requirementsOf, sentenceOf, type LinkResult } from '../../src/specs/demands/links.ts'
import { sha256, type SourceSection } from '../../src/specs/demands/source.ts'
import { missedPlaces, type DemandKind, type DemandSection } from '@nexgile/spec-model/demands'
import { MEASURED_TARGET_PROBLEM_WORDS, MEASURED_TARGETS_NOT_REQUIREMENTS } from '../../src/mcp/tools/suggest-measured-targets.ts'
import { issueText as qualityIssueText, WAITING as QUALITY_WAITING } from '../../src/mcp/tools/suggest-quality-targets.ts'
import { framesAnswer, FRAMES_OFF } from '../../src/mcp/tools/read-frames.ts'
import { CONFIG_TABLES_OFF, notFlagsText } from '../../src/mcp/tools/read-config-tables.ts'
import { rowsShown, tableFacts, tablesShown } from '../../src/specs/config-tables/agent.ts'
import { flagsShown, readsShown } from '../../src/specs/config-tables/flags-agent.ts'
import { flagsOfRows } from '../../src/specs/config-tables/flags.ts'
import { jobsShown } from '../../src/specs/config-tables/jobs-agent.ts'
import { cellIn } from '../../src/specs/config-tables/service.ts'
import { tablesNamed, type TableRow } from '../../src/specs/config-tables/store.ts'
import { ODDITIES_OFF, RULE_POINTS_OFF, RULE_PROBLEMS } from '../../src/mcp/tools/propose-open-point.ts'
import { WIREFRAME_READS_OFF } from '../../src/mcp/tools/read-wireframe.ts'
import { McpToolFailure } from '../../src/mcp/errors.ts'
import { groupAll, groupCovering } from '../../src/mcp/tools/list-linked-documents.ts'
import { CODE_READING_LIMITS, CODE_RELEASES_FOLDER } from '@nexgile/shared/protocol'
import { rulesNotRead } from '../../src/mcp/turn-rules.ts'
import { repositoryNamed } from '../../src/mcp/tools/open-repository.ts'
import { searchCodeAllResult } from '../../src/mcp/tools/search-code-all.ts'
import { readInWords } from '../../src/mcp/tools/read-code-file-as-rules.ts'
import { readingSplit } from '../../src/specs/agent-jobs/project-repositories.ts'
import { checkedAnswers, questionsCardOf } from '../../src/specs/agent-chat/questions.ts'
import { agentChatTurnPrompts, agentChatTurnSkillLines, chatWritingRules } from '../../src/specs/agent-chat/turn-prompt.ts'
import { roleAllowsSpecs, type SpecsAction } from '../../src/specs/authz.ts'
import { draftRefusal, knownRequirements, readContractDraft } from '../../src/specs/contracts/draft-reading.ts'
import { QUOTE_PROBLEMS, type NamedSource, type RefusedSource } from '../../src/specs/requirement-sources.ts'
import { checkQuote, CODE_PROBLEMS, refusedAtOnce } from '../../src/specs/rule-evidence/check.ts'
import { rulesInWords } from '../../src/specs/rule-evidence/in-words.ts'
import { titleKey } from '../../src/specs/work-items/extract.ts'
import { relativePhaseIds } from '../../src/specs/work-items/phase-filters.ts'
import { itemByRef, phaseByRef } from '../../src/specs/work-items/planning.ts'
import { firstDocumentKind, mergedFromNote, mergedIntoNote } from '../../src/specs/agent-chat/proposals.ts'
import { buildStarterDocument, starterTitleOnly } from '@nexgile/spec-model/starter-documents'
import { plannedJobs } from '@nexgile/spec-model/job-plan'
import type { MeasuredSeries } from '@nexgile/spec-model/measurements'
import { holdsQualityTargets } from '@nexgile/spec-model/quality-note'
import { QUALITY_SYSTEM_NAMES, type QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { answerQuestions, exampleOfBlank, organisationCatalogue, qualityEntryNamed, questionsFor, usualFor } from '@nexgile/spec-model/quality-entries'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { parseSpecMarkdown } from '@nexgile/spec-editor/codec'
import { writeTargets } from '../../src/specs/measurements/targets.ts'
import { checkProposals, featuresOfPage, folderPage, nextOf, type CheckedProposal, type NewFeature, type OldDetail, type OldFeature, type ProposedFeature } from '../../src/specs/parity/compare.ts'
import { checkPoints } from '../../src/specs/parity/closing/fill.ts'
import type { PointRow } from '../../src/specs/parity/closing/store.ts'
import { checkSaid, mergePage, type CheckedSaying, type ComparedRow, type SaidOfRow } from '../../src/specs/product-merges/compare.ts'
import { agentTransition } from '../../src/specs/parity/transition/agent.ts'
import { countsIn, type AgentRule } from '../../src/specs/places/agent.ts'
import { reportDifference, type NamedDifference, type SkillDifference } from './differences.ts'
import type { ParityShop } from './parity-shop.ts'
import { fixtureFacts, fixtureSummary, type SummarisedProject } from './one-page-summary.ts'
import { checkUpgrade, type SkillPlatformUpgrade } from './platform-upgrade.ts'
import { compareTexts, releaseCode, type FixtureRelease } from './releases.ts'
import { qualitySection } from '@nexgile/spec-editor/quality-section'
import { specSchema } from '@nexgile/spec-editor/schema'
import { writeCopyDifferences } from '@nexgile/spec-editor/variant-copies'
import { variantRules } from '@nexgile/spec-editor/variant-lines'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { EditorState } from '@tiptap/pm/state'
import { compareWords, meaningKey, terminologyEntries, termKey, termsPromptLines, termsUsedIn, type Term } from '@nexgile/spec-model/terms'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { normaliseRepoPath, type CoveringLink } from '../../src/specs/design-docs/linking.ts'
import { documentFilePath } from '../../src/specs/design-docs/export-path.ts'
import { itemMentionsOfLinks } from '../../src/specs/design-docs/mentions.ts'
import { registryBlocksOfMarkdown } from '../../src/specs/design-docs/registry.ts'
import { DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT } from '../../src/specs/store.ts'
import { changesHunks } from '../../src/specs/versions/changes.ts'
import { compareMarkdown } from '../../src/specs/versions/compare.ts'
import { caseThemeSource, checkCaseDraft, type CaseDraftInput, type CaseDraftNumber } from '@nexgile/spec-model/theme-case'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { arrangeFeatures, inTreeOrder } from '../../src/specs/feature-tree.ts'
import { coverageOf } from '../../src/specs/design-docs/coverage.ts'
import type { UnusedForAgent } from '../../src/specs/unused-code/agent.ts'
import { linksOfMarkdown, resolveLink } from '../../src/specs/design-docs/links.ts'
import { newUnconnectedNames, unconnectedSentence } from '../../src/specs/design-docs/proposal-links.ts'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { FIXTURE_PERSON, fixtureId, repositoryFileText, type FixtureAttachment, type FixtureDocument, type FixtureFeedbackItem, type FixtureNote, type FixtureRepository, type FixtureSkill, type FixtureSpec, type FixtureTheme, type SkillFixture } from './fixtures.ts'
import { ticketExportField, ticketExportOf } from '../../src/trackers/exports.ts'
import { ticketKeyOf, type LinkedTicket } from '../../src/trackers/groups.ts'
import type { z } from 'zod'
import { feedbackActionsOf } from '../../src/feedback/authz.ts'
import { copiedFile, copiedTicketAnswer, copiedTicketsAnswer, copiedWords, linkedWorkItems } from './copied-tickets.ts'
import { sameFinding as sameSecurityFinding } from '../../src/specs/finding-match.ts'
import { graphArguments, isGraphTool, SKILL_GRAPH_TOOLS, type SkillCodeGraph, type SkillGraphTool } from './code-graph.ts'

// ── what a test gives and gets ──────────────────────────────────────────────

/** The switches of a turn (each a kill switch of the platform, all on by default). */
export interface SkillChatSwitches {
  /** `specs.mcp`: the Specs tools at all. */
  tools: boolean
  /** `specs.knowledge`: the knowledge tools and notes. */
  knowledge: boolean
  /** `specs.agent_writes`: the turn's token may write (suggestions, comments, proposals). */
  writes: boolean
  /** `specs.agent_questions`: the Questions card. */
  questions: boolean
  /** `specs.agent_test_cases` with `specs.tests`. */
  testCases: boolean
  /** WI-2: `specs.agent_work_item_changes`, `propose_work_item_changes`. */
  itemChanges: boolean
  /**
   * `specs.full_depth`, off when it is not said. DPH-7: a feature has one page, and no spec is proposed beside a draft. DPH-4: that page has the
   * rules for requirements too, with their part for full depth and the list of cases.
   */
  fullDepth?: boolean
  /** UX-1: `specs.agent_wireframes`, `propose_wireframe` (UX-3: and `read_wireframe`, which answers `feature_disabled`). */
  wireframes?: boolean
  /** KNW-5: `specs.drawings`, `propose_drawing` and `read_drawing`, which answer `feature_disabled`. */
  drawings?: boolean
  /** PGE-7: `specs.one_page_summaries`, `propose_summary` (absent: on). */
  summaries?: boolean
  /** DSI-1: `specs.contracts`, `propose_contract`. */
  contracts?: boolean
  /** DSI-4: `specs.terms`, `list_terms`, `propose_terms` and the terms in the prompt. */
  terms?: boolean
  /** SCP-5: `specs.quality_targets`, `list_quality_questions` and `suggest_quality_targets`. */
  quality?: boolean
  /** IMP-8: `specs.measurements`, `list_measurements` and `suggest_measured_targets` (`SkillProjectStore.measured`). */
  measurements?: boolean
  /** SCP-1: `specs.demands`, `read_demand_section`, `propose_demands`, `list_demands` and `propose_demand_links`. */
  demands?: boolean
  /** SCP-12: `specs.missing_topics`, `list_topics` and `record_topics` (absent: on). */
  topics?: boolean
  /** SCP-6: `specs.question_sets`, `propose_question_sets` (absent: on). */
  questionSets?: boolean
  /** SCP-10: `specs.variants`, `suggest_from_copy` (in a project with variants: `SkillProjectStore.variants`; absent: on). */
  variants?: boolean
  /** SCP-14: `specs.goals`, `propose_goal_links` (absent: on; the prompt names it in a project whose goals have IDs). */
  goals?: boolean
  /** RPL-1.2: `specs.parity`, `read_parity_folder` and `propose_parity` (in a project with a parity plan: `SkillProjectStore.parity`). */
  parity?: boolean
  /** IMP-9: `specs.platform_upgrades`, `check_platform_upgrade`. Absent: off, as in a project without an upgrade (`SkillProjectStore.platformUpgrade`). */
  platformUpgrades?: boolean
  /** RPL-9: `specs.closing`, `propose_closing`. Absent: off, as in a project where nobody started the list (`SkillParityPlan.closing`). */
  closing?: boolean
  /** RPL-8: `specs.product_merge`, `propose_merge`. Absent: off, as in a project where no products become one (`SkillProjectStore.merge`). */
  merge?: boolean
  /** RUL-1: `specs.rule_evidence`: off, a call's evidence is neither checked nor kept. */
  evidence?: boolean
  /** REG-1: `specs.open_points`, `list_open_points` and `propose_open_point`. */
  points?: boolean
  /** RUL-4: `specs.rule_decisions`: off, `propose_open_point` refuses a rule that looks wrong. */
  ruleDecisions?: boolean
  /** IMP-7: the kill switch `specs.oddities` (on unless a test turns it off). */
  oddities?: boolean
  /** `specs.agent_chat_skills`: skills listed, chosen and read. */
  skills: boolean
  /** `specs.skill_rules`: SSK-2.2's writing rules. */
  rules: boolean
  /** `specs.agent_workflows`: GRN-1.1's `get_workflow_state` and `set_workflow_state`. */
  workflows: boolean
  /** FB-3's `specs.feedback_agent`: the feedback writes (`triage_feedback`, `update_feedback_theme`, `merge_feedback_themes`). */
  feedback: boolean
  /** IMP-10: `specs.security_findings`, `report_security_finding` (absent: on). */
  security?: boolean
  /** DFT-2: `specs.drift_differences`, `report_difference` (absent: on). */
  differences?: boolean
  /** JSY-1.2: `specs.agent_tracker_items`, `list_tracker_items` (absent: on). */
  trackerItems?: boolean
  /** JSY-3: `specs.tracker_comments`, `read_tracker_item` and `read_ticket_file` (absent: on). */
  ticketComments?: boolean
  /** DSI-5: `specs.figma_frames`, `read_frames` (absent: on). */
  frames?: boolean
  /** DBR-2: `specs.config_tables`, `read_config_tables` (absent: on). */
  configTables?: boolean
  /** RPO-10: `specs.code_releases`, `open_code_release` and `compare_code_releases` (absent: on). */
  codeReleases?: boolean
  /** SRC-16: `specs.knowledge_left_out` (absent: on): off, words of a note or an attached file that speak to an AI, or that its file does not show, stay in it. */
  leftOut?: boolean
}

/** DBR-2: a configuration table that somebody imported in the fixture's project. */
export interface SkillConfigTable {
  /** DBR-5: a list of feature flags, with the environments that customers use. */
  live?: string[]
  /** DBR-6: a plan of batch jobs, with the columns of `JOB_COLUMNS`. */
  jobs?: boolean
  name: string
  system?: string
  /** The day of its export. */
  takenOn: string
  key: string[]
  columns: string[]
  rows: string[][]
}

export const ALL_ON: SkillChatSwitches = { tools: true, knowledge: true, writes: true, questions: true, testCases: true, itemChanges: true, wireframes: true, contracts: true, terms: true, quality: true, measurements: true, parity: true, demands: true, evidence: true, points: true, ruleDecisions: true, skills: true, rules: true, workflows: true, feedback: true, security: true, trackerItems: true }

/**
 * GRN-1.2: what the project holds beyond the fixture, kept across the chats that share it: the progress of each guided
 * workflow (`set_workflow_state`), the documents people made from proposals (`chat.create`) and those they approved
 * (`approve`). A new chat on the same store is a later chat of the same project (resume).
 */
export interface SkillProjectStore {
  workflows: Map<string, { state: Record<string, unknown>; startedAt: string; updatedAt: string }>
  documents: FixtureDocument[]
  approved: Set<string>
  /**
   * SYNC-2.1: the comment threads the chats started (`comment_on_document`), open until a test resolves one
   * (`resolveSkillThread`), which `list_document_comments` lists after the fixture's own.
   */
  threads: SkillStoreThread[]
  /** BRN-2.2: the knowledge notes people made from a proposal (`chat.apply`), which every chat on the store reads. */
  notes: FixtureNote[]
  /**
   * BRN-2.2: the document proposals of the answers on the store that stand, by type and name (lower case), as
   * `get_workflow_state` finds a saved run's documents: an answer the person stopped (`chat.stop`) carries none.
   */
  proposals: SkillStoreProposal[]
  /** IMP-10: the security findings the agent reported, each once. */
  findings: SkillSecurityFinding[]
  /** DFT-2: the differences the agent wrote down, each once. */
  differences: SkillDifference[]
  /** RUL-2: how far the rules of the feature documents people created can be relied on, by document. */
  rules: Map<string, RuleCertaintyCounts>
  /** RPO-13: the repositories whose pushes Detect code drift checks, by full name (none until a person turns it on). */
  codeDriftOn?: readonly string[]
  /** SCP-1: the project's list of demands (`skillDemandList`); null: none. */
  demands: SkillDemandList | null
  /** SCP-12: how the project's topics stand (`skillTopics`); null: nobody checked them. */
  topics: SkillTopics | null
  /** SCP-6: what people were asked and what is open, and the sets the chats proposed with what was left out of them. */
  questionSets?: { known: KnownQuestions; proposed: ProposedSet[]; leftOut: LeftOutQuestion[] }
  /** SCP-10: the project's variants (a test sets them). */
  variants?: ProjectVariants
  /** SCP-14: which goals the requirements serve (a test sets those that people decided), and those the chats proposed. */
  goalLinks?: SkillGoalLink[]
  /** JSY-1.2: what a person kept on the mapping page of the copied Jira project (the fixture's `jira/`); null: Nexgile's proposal counts. */
  mapping: TrackerMapping | null
  /** RPL-1.2: the project's parity plan with the made-up shop, and what was proposed so far (a test sets it). */
  parity?: SkillParityPlan
  /** RPL-8: absent, no products become one here. */
  merge?: SkillMerge
  /** IMP-9: an upgrade of Salesforce or SAP that was compared by name. */
  platformUpgrade?: SkillPlatformUpgrade
  /** RPL-7: where its features are live, for questions such as "What can a customer in France do today?" (a test sets it). */
  places?: SkillPlaces
  /** IMP-8: what was measured of the system that runs today (a test sets it), as an import keeps it. */
  measured?: readonly MeasuredSeries[]
  /** REG-1.2: the project's open points: those the chats proposed, and what a person did with them since (`state`). */
  points: SkillOpenPoint[]
  /** SGN-4.2: the project is a programme, with these numbers (a test sets it); left out, it is a project. */
  programme?: SkillProgramme
  /** RPO-7: what the areas of a long recovery run proposed, in its order (`recoveryArea`). */
  recovery?: Array<Omit<ListedDocument, 'of'> & { area: string }>
  /** JSY-3: the knowledge file that each file attached to a ticket became, by the id it has in Jira. */
  ticketFiles: Map<string, string>
}

/** SCP-14: a goal of a requirement by its number: proposed by a chat, or what a person made of it. */
export interface SkillGoalLink {
  document: string
  place: string
  goal: number
  state: 'proposed' | 'serves' | 'declined'
  reason: string
}

/** SGN-4.2: what the projects of a programme publish today and did on the last page that was sent, and the page that waits. */
export interface SkillProgramme {
  now: WeekNumbers
  before: { numbers: WeekNumbers; day: string } | null
  waiting: { writtenBy: ProgrammeWeekWriter; markdown: string } | null
}
const PROGRAMME_TOOLS: readonly string[] = ['read_programme_state', 'write_programme_week']
const programmeHref = { projectHref: (id: string) => `../../programme#project-${id}`, releaseHref: (id: string) => `../releases/${id}` }

/** Lines of code as a tool names them. */
type NamedLines = Pick<NamedEvidence, 'repository' | 'path' | 'lineFrom' | 'lineTo' | 'quote'>

/** REG-1.2: an open point as `list_open_points` answers it, with the passages of its sides. */
export interface SkillOpenPoint {
  number: number
  /** REG-4: an assumption has what the agent goes on with in place of the sides. */
  kind: OpenPointKind
  state: OpenPointState
  title: string
  note: string | null
  assumed: string | null
  howToCheck: string | null
  ifWrong: string | null
  sides: Array<{ kind: 'knowledge' | 'attachment' | 'document' | 'ticket' | 'code'; name: string; fileId: string | null; documentId: string | null; section: string[]; quote: string; date: string | null; passage: Passage }>
  concerns: Array<{ title: string; spec: string | null; documentId: string | null; place: string | null }>
  /** RUL-4: the rule that looks wrong, as its feature document has it. */
  rule: { documentId: string; ref: string | null; text: string; key: string } | null
  /** IMP-7: who relies on it, and the lines of the fixture's repositories that show an oddity. */
  reliedOnBy: string | null
  code: Array<{ repository: string; path: string; lineFrom: number; lineTo: number; text: string }>
}

/** SCP-12: what a project keeps of its topics: the kinds of system, what the chats recorded, and what a person took out. */
export interface SkillTopics {
  systems: QualitySystem[]
  /** A person chose the kinds of system. */
  isChosen: boolean
  found: Map<string, TakenTopic>
  /** Topics a person called not relevant, with the reason. */
  excluded: Map<string, string>
}

export const skillTopics = (over: Partial<SkillTopics> = {}): SkillTopics => ({ systems: [], isChosen: false, found: new Map(), excluded: new Map(), ...over })

/** SCP-12: the topics as a run record names them (`SkillRun.topics`), beside what the fixture covers and leaves out. */
export const skillRunTopics = (topics: SkillTopics, wanted: Pick<SkillRunTopics, 'systems' | 'covered' | 'missing'>, known: readonly KnownTopic[] = KNOWN_TOPICS): SkillRunTopics => ({
  ...wanted,
  excluded: [...topics.excluded.keys()],
  found: Object.fromEntries([...topics.found].map(([id, t]) => [id, { state: t.finding, proofs: t.places.length }])),
  left: topicsLeft(known, topics.systems, new Set([...topics.found.keys(), ...topics.excluded.keys()])).map((t) => t.id),
})
const KNOWN_TOPICS: readonly KnownTopic[] = PROJECT_TOPICS.map((t) => ({ ...t, isOwn: false }))

/** SCP-1: a list of demands and what the chats found in the sections of its source. */
export interface SkillDemandList {
  id: string
  name: string
  kind: DemandListKind
  sections: Array<{ id: string; position: number; source: SourceSection; found: Array<KnownDemand & { kind: string; clause: FoundClause }>; isRead: boolean }>
  /** What the chats proposed, and how many of those were refused. */
  proposed: number
  refused: number
  /** Whether a person accepted what was found: only then `list_demands` shows it. */
  isAccepted?: boolean
  /** The requirements the chats proposed for demands. */
  links: SkillDemandLink[]
}

export interface SkillDemandLink {
  demand: string
  document: string
  place: string
  text: string
  reason: string
  quote: string | null
}

/** A list of demands as a person makes it from the sections of a file. */
export function skillDemandList(name: string, sections: readonly DemandSection[], kind: DemandListKind = 'tender'): SkillDemandList {
  const id = (what: string) => fixtureId('demands', name, what)
  return {
    id: id('list'),
    name,
    kind,
    sections: sections.map((s, i) => ({ id: id(`section ${i}`), position: i, source: { ...s, fileId: id('file'), fileVersion: 1, hash: sha256(s.text) }, found: [], isRead: false })),
    proposed: 0,
    refused: 0,
    links: [],
  }
}

/** SCP-1: the list as a run record names it (`SkillRun.demandList`), beside what its source asks for. */
export function skillRunDemandList(list: SkillDemandList, wanted: readonly SkillRunDemand[]): SkillRunDemandList {
  return {
    wanted: wanted.map((d) => ({ number: d.number, text: d.text, kind: d.kind })),
    found: list.sections.flatMap((s) => s.found.map((d) => ({ number: d.number, text: d.body, kind: d.kind }))),
    sections: list.sections.length,
    read: list.sections.filter((s) => s.isRead).length,
    proposed: list.proposed,
    refused: list.refused,
  }
}

/** RPL-7: the places of a project and its features, each with its rules, the old features it stands for, and its state by the name of the place. */
export interface SkillPlaces {
  word: string
  places: ReadonlyArray<{ id: string; name: string }>
  features: ReadonlyArray<{ name: string; title: string; rules: readonly AgentRule[]; old: ReadonlyArray<{ name: string; system: string; rules: readonly AgentRule[] }>; states: Readonly<Record<string, PlaceCell>> }>
}

/** RPL-1.2: a parity plan: both sides, and the proposals by the old feature's item, which wait for a person. */
export interface SkillParityPlan {
  id: string
  name: string
  oldProject: string
  shop: ParityShop
  proposals: Map<string, CheckedProposal>
  /** RPL-3: its transition steps, for questions such as "Who owns the address after step 2?". */
  transition?: Transition
  /** RPL-9: the list for closing the old system, and the points that wait for a person. */
  closing?: { points: PointRow[]; proposed: ClosingProposedPoint[] }
}

/** RPL-8: products that become one in the project, and what was proposed for their rows. */
export interface SkillMerge {
  id: string
  name: string
  products: Array<{ side: MergeSide; name: string }>
  rows: ComparedRow[]
  said: CheckedSaying[]
}

export const newSkillParityPlan = (shop: ParityShop): SkillParityPlan => ({ id: fixtureId('parity-plan', 'shop'), name: 'Old shop to new shop', oldProject: 'Old shop', shop, proposals: new Map() })

/** RPL-1.2: what is right for each old feature of a plan, for the rubric's checks. */
export function skillRunParity(plan: SkillParityPlan): SkillRunParityFeature[] {
  return plan.shop.old.map((f) => {
    const answer = plan.shop.answers.get(f.id)!
    return { item: f.id, name: f.name, with: answer.with, differ: answer.rules.filter((r) => r.result === 'different').map((r) => r.old) }
  })
}

/** IMP-10: a weakness reported with `report_security_finding`, which only the project's security contacts see. */
export interface SkillSecurityFinding {
  title: string
  description: string
  kind: SecurityFindingKind
  severity: SecurityFindingSeverity
  evidence: SecurityFindingEvidence[]
  /** How often it was reported. */
  reports: number
}

/** BRN-2.2: a document proposal of an answer on the store (a note by its title, a project document by its name). */
export interface SkillStoreProposal {
  turn: SkillTurn
  type: string
  name: string
  /** BRN-1: its title (lower case): a run may save a document by its title. */
  title?: string
}

/** A comment thread a chat started: the person's agent's comment (source `agent`), on a passage or the whole document. */
export interface SkillStoreThread {
  id: string
  documentId: string
  /** The passage, as the document's text holds it (no Markdown marks, GRN-4.1); null for the whole document. */
  quote: string | null
  body: string
  status: 'open' | 'resolved'
  /** RVW-1: what is wrong with the passage; null for a normal comment. */
  kind: FindingKind | null
  /** RVW-3: a person resolved it as not a problem, for this reason. */
  notAProblem: string | null
}

export function newSkillProjectStore(): SkillProjectStore {
  return { workflows: new Map(), documents: [], approved: new Set(), threads: [], notes: [], proposals: [], findings: [], differences: [], rules: new Map(), demands: null, topics: null, mapping: null, points: [], ticketFiles: new Map() }
}

/** RVW-1: how many open findings of each kind there are, as the platform counts them. */
const openFindingsOf = (kinds: ReadonlyArray<FindingKind | null>) => Object.fromEntries(FINDING_KINDS.map((k) => [k, kinds.filter((x) => x === k).length])) as Record<FindingKind, number>

/** A person resolves a thread a chat started (by its id, as `comment_on_document` answered it); RVW-3: with a reason, as not a problem. */
export function resolveSkillThread(store: SkillProjectStore, threadId: string, notAProblem: string | null = null): void {
  const thread = store.threads.find((t) => t.id === threadId)
  if (!thread) throw new Error(`no thread ${threadId} in the store`)
  thread.status = 'resolved'
  thread.notAProblem = notAProblem
}

/**
 * WI-1: a work item as `list_work_items` and the duplicate rule see it: the fixture's own (KB-4's `work-items/items.json`,
 * linked to no document), those given to the chat (`workItems`: an earlier chat's), and those its Create made.
 */
export interface ExtractedWorkItem {
  id: string
  /** `SHOP-1`. */
  key: string
  title: string
  status: keyof typeof WORK_ITEM_STATUS_NAMES
  /** Its spec's slug, or null for the backlog. */
  spec: string | null
  /** The documents its Context links (their ids). */
  documentIds: string[]
  purpose: string | null
  acceptance: string[]
  outOfScope: string | null
  /** WI-2: its phase (the phase's id; absent or null: none), the ids of the items it waits for, and its version. */
  phaseId?: string | null
  waitsFor?: string[]
  version?: number
  type?: 'feature' | 'bug' | 'chore' | 'test' | 'docs'
  /** WI-2: the comments of its discussion made in this chat (`add_comment`, and the notes of a merge), oldest first. */
  comments?: string[]
  /** BRN-6: the web address it links (WI-7), the ticket it was imported from, as the proposal stored it. */
  link?: { url: string; title: string | null }
}

export interface SkillChatOptions {
  fixture: SkillFixture
  /** The person's role in the project (default `editor`). */
  role?: SpecsRole
  switches?: Partial<SkillChatSwitches>
  /** The document the chat is on (the drawer's chip: a skill's page puts the skill there); default none. */
  contextDocumentId?: string | null
  /** GRN-1.2: the project's state shared with other chats (default: a new one for this chat). */
  store?: SkillProjectStore
  /** WI-1: work items the project has beyond the fixture's, such as those an earlier chat created (`chat.workItems`). */
  workItems?: readonly ExtractedWorkItem[]
  /**
   * BRN-1.2: the code index of the fixture's repository, as `get_code_index_status` answers (default `ready`);
   * `other_failed`: it is ready, and a second repository that cannot be checked out is connected too.
   */
  codeIndex?: 'ready' | 'indexing' | 'other_failed'
  /** RPL-4: the day each folder of the fixture's repository was last changed (`get_code_coverage` with `lastChanged`). */
  lastChanged?: Readonly<Record<string, string>>
  /** KB-4: the chat's moment now (`list_done_work_items` without `to`; today's date in the prompt); default `SKILL_CHAT_NOW`. */
  now?: string
  /**
   * GRN-4.1: comments an earlier chat left that are still open (its turns' `comments`): `list_document_comments` lists
   * them as the agent's threads, and `comment_on_document` holds a finding back against them.
   */
  openThreads?: readonly SkillComment[]
  /**
   * UX-3: wireframes and HTML prototypes of the project's documents that `read_wireframe` reads, beside those this chat
   * proposes: accepted when their document's text holds their embed.
   */
  wireframes?: readonly SkillDocumentWireframe[]
  /** KNW-5: the comments that people left in the chat's drawings, asked for at each `read_drawing`. */
  drawingComments?: () => readonly SkillDrawingComment[]
  /** DSI-5: the frames in Figma that places of the project's documents rest on, which `read_frames` reads; default none. */
  frames?: ReadonlyArray<FrameBeside & { documentId: string }>
  /** DBR-2: the project's configuration tables with their rows, and what the code graph says of the tables of its repository; default none. */
  configTables?: { imported?: readonly SkillConfigTable[]; candidates?: ConfigTableCandidates; /** DBR-5: where the code reads the flags of a list. */ reads?: FeatureFlagReads }
  /** DBR-8: what `get_code_coverage` with `unused` says of the fixture's repository; default: the answer has nothing of it. */
  unusedCode?: UnusedForAgent['repositories']
  /** DSI-4: the project's agreed terms (`spec_terms`); default none. */
  terms?: readonly Term[]
  /** DBR-4.2: the code graph of the fixture's repository; without one the turn has no `nxgraph_*` tool. */
  codeGraph?: SkillCodeGraph
  /** RPO-7: the chat works on this area of a long recovery run, whose list is on the store. */
  recoveryArea?: SkillRecoveryArea
}

/** RPO-7: an area of a long recovery run: its places in the fixture's repository. */
export interface SkillRecoveryArea {
  name: string
  paths: readonly RecoveryPath[]
}

/** UX-3: a wireframe or HTML prototype of a document (`read_wireframe`): its attachment, label and page. */
export interface SkillDocumentWireframe {
  attachment: string
  documentId: string
  label: string
  html: string
  /** An agent's wireframe: its id, this version and the latest; absent for a prototype a person added. */
  wireframe?: { id: string; version: number; latest: number }
}

/** UX-3: whether a document's text holds the embed of an attachment (read-wireframe.ts `embedsAttachment`). */
export const embedsWireframe = (markdown: string, attachment: string): boolean => markdown.includes(`/attachments/${attachment})`)

/** KB-4: the moment a chat of the harness runs at, unless it says another. */
export const SKILL_CHAT_NOW = '2026-12-19T12:00:00.000Z'

/** A call of the model: a tool's name and its arguments, as the model wrote them. */
export interface SkillModelCall {
  name: string
  arguments: unknown
}

/** One step of the model: text of its answer, then the calls it makes. A step without calls ends the answer. */
export interface SkillModelStep {
  text?: string
  calls?: SkillModelCall[]
}

/** What the model sees before each step. */
export interface SkillModelView {
  /** The turn's prompt as a new session gets it: with the tools, or without them while they are switched off. */
  prompt: string
  /** The answer (0 for the chat's first) and the model's step in it. */
  turn: number
  step: number
  /** The calls of this answer so far, with what each answered. */
  calls: readonly SkillToolCall[]
  /** The tools the turn offers. */
  tools: readonly string[]
}

export type SkillModel = (view: SkillModelView) => SkillModelStep | Promise<SkillModelStep>

/** A tool call of the model, checked and answered. */
export interface SkillToolCall {
  turn: number
  step: number
  name: string
  arguments: unknown
  accepted: boolean
  /** The code the platform answers for a refusal (`invalid_input`, `not_found`, `forbidden`, `rules_not_read`, …), or `not_offered`; null when accepted. */
  code: string | null
  /** What the tool said (a refusal's reason, or what its answer adds to its result). */
  message: string
  /** What an accepted call answered (null for one not simulated). */
  result: unknown
  /** Answered from the fixture (false: only its input was checked). */
  simulated: boolean
}

export interface SkillProposal {
  /** `p1`, `p2`, … in the answer. */
  id: string
  tool: 'propose_document' | 'propose_summary' | 'propose_work_items' | 'propose_rename' | 'propose_move' | 'propose_delete' | 'propose_test_cases' | 'propose_work_item_changes' | 'propose_contract' | FeedbackWriteTool
  input: Record<string, unknown>
  turn: number
}

export interface SkillSuggestion {
  id: string
  documentId: string
  input: Record<string, unknown>
  turn: number
}

export interface SkillComment {
  id: string
  documentId: string
  input: Record<string, unknown>
  turn: number
  /** GRN-4.1: the passage it is on, as the document's text holds it (no Markdown marks); null: the whole document. */
  quote: string | null
  /** RVW-3: its kind and its text as the platform keeps them: the kind given or read from the label, the text without a label beside a kind. */
  kind: FindingKind | null
  body: string
}

/** UX-1: a version of a wireframe a turn proposed (`propose_wireframe`): its wireframe, number, attachment and page. */
export interface SkillWireframe {
  wireframe: string
  version: number
  attachment: string
  documentId: string
  label: string
  html: string
  /** The quote it went after (a new embed), or null (a version in place of the earlier one's embed). */
  quote: string | null
  turn: number
}

/** KNW-5: a version of a clickable design or of slides (`propose_drawing`). */
export interface SkillDrawing {
  id: string
  version: number
  kind: 'clickable' | 'slides'
  title: string
  documentId: string | null
  requirement: string | null
  html: string
  note: string
}

/** KNW-5: a comment that people left in a drawing, which `read_drawing` answers. */
export interface SkillDrawingComment {
  drawing: string
  by: string
  text: string
  criterion?: string
}

/** WI-2: a comment in a work item's discussion (`add_comment`). */
export interface SkillItemComment {
  id: string
  /** The item's key. */
  item: string
  body: string
  turn: number
}

/** One answer of the chat. */
export interface SkillTurn {
  index: number
  /** The person's message (a question, or their answers as the platform writes them). */
  message: string
  /** The skill the question chose (its name), or null. */
  chosen: string | null
  prompt: string
  promptWithoutTools: string
  /** The prompt a session that holds the chat gets. */
  followUp: string
  tools: string[]
  calls: SkillToolCall[]
  /** The answer's text (every step's, joined). */
  answer: string
  /** Its Questions card, as stored. */
  card: AgentChatQuestion[] | null
  proposals: SkillProposal[]
  suggestions: SkillSuggestion[]
  comments: SkillComment[]
  /** WI-2: comments in work items' discussions. */
  itemComments: SkillItemComment[]
  /** UX-1: the wireframe versions it proposed (`propose_wireframe`), in order. */
  wireframes: SkillWireframe[]
  /** KNW-5: the versions of clickable designs and slides it proposed (`propose_drawing`), in order. */
  drawings: SkillDrawing[]
  /** IMP-10: the reports it made with `report_security_finding`, in order (a repeated one too). */
  findings: SkillSecurityFinding[]
  /** DFT-2: the differences it wrote down with `report_difference`, in order (not the known ones). */
  differences: SkillDifference[]
  /** DSI-4: the terms it proposed for the project's list (`propose_terms`), those a list already has left out. */
  terms: Record<string, unknown>[]
  /** The skills it held as read: carried whole in the prompt, then read with `read_skill` (names, in order). */
  reads: string[]
  /** `answer`: a step without calls; `questions`: the card ended it; `steps`: the step limit; `stopped`: the person stopped it (BRN-2.2). */
  endedBy: 'answer' | 'questions' | 'steps' | 'stopped'
}

/**
 * The person's answers to a card: by question number (from 1) and option number (from 1) or label, or their own text.
 * `keepDefaults` sends each default the card shows chosen (GRN-3.1's `preselected`) that `answers` does not change, as
 * the web card does when the person submits it.
 */
export interface SkillCardAnswers {
  skipped?: boolean
  note?: string
  answers?: Array<{ question: number; option?: number | string; text?: string }>
  keepDefaults?: boolean
}

export interface SkillAskOptions {
  /** A skill of the project, by name, that the question chooses (the "/" menu, or Ask on the skill's page). */
  chosen?: string | null
  /** HLP-2: the question is one of the page **New change**: before the person agreed to its card, or after. */
  newChange?: 'card' | 'draft'
  /** Steps of the model at most (default 40). */
  maxSteps?: number
  /**
   * KB-4: files of the fixture's `attachments/` the question attaches, by name; UX-2: or a file of the test's own (such
   * as an image larger than a model is shown, which the fixture does not hold).
   */
  attachments?: ReadonlyArray<string | FixtureAttachment>
}

export interface SkillChat {
  readonly fixture: SkillFixture
  readonly role: SpecsRole
  readonly switches: SkillChatSwitches
  readonly turns: SkillTurn[]
  /** Knowledge notes made in the chat (`apply`), after the fixture's. */
  readonly notes: FixtureNote[]
  /** The person asks; the model answers. */
  ask(question: string, model: SkillModel, options?: SkillAskOptions): Promise<SkillTurn>
  /** The person answers the last answer's card; the model answers. */
  answer(answers: SkillCardAnswers, model: SkillModel, options?: Omit<SkillAskOptions, 'chosen'>): Promise<SkillTurn>
  /** The person applies a proposal: a note proposed with `propose_document` becomes a knowledge note of the project. */
  apply(proposalId: string, turn?: number): FixtureNote
  /**
   * BRN-2.2: the person stops the last answer (AGT-2.2: an answer that did not finish carries no proposals): its
   * proposals are dropped, what it saved and wrote by then stays.
   */
  stop(): void
  /**
   * GRN-1.2: the person presses Create on a spec, feature, product, steering or system design proposal and accepts every
   * suggestion it brings: the documents it makes (a spec's three, the first holding the proposed text) are the
   * project's from then on, in every chat on the same store.
   */
  create(proposalId: string, turn?: number): FixtureDocument[]
  /** The project's state this chat shares. */
  readonly store: SkillProjectStore
  /** WI-1: work items made in the chat (`applyWorkItems`), after the fixture's. */
  readonly workItems: ExtractedWorkItem[]
  /**
   * WI-1: the person presses Create under a work items proposal: its items become items of the project (linked to its
   * `source`), less those an item linked to the source has the title of by now (their keys in `duplicates`).
   */
  applyWorkItems(proposalId: string, turn?: number): { created: ExtractedWorkItem[]; duplicates: string[] }
  /**
   * WI-2: the person presses Apply changes under a work item changes proposal: the phases are set, the items canceled,
   * each merge's two notes written (as applyItemChanges does), all or none. Answers the keys changed, or the refusal.
   */
  applyItemChanges(proposalId: string, turn?: number): { changed: string[] } | { refused: string }
  /** WI-2: the project's items as this chat sees them now (the fixture's, those given, those made). */
  items(): ExtractedWorkItem[]
}

/** A step of a script, or one made from what the answer's calls so far answered (BRN-2.2: a report from the coverage read). */
export type SkillScriptStep = SkillModelStep | ((view: SkillModelView) => SkillModelStep)

/**
 * A model that plays `turns[t][s]` at step `s` of its `t`-th answer (counted from the first answer it gives, so a chat
 * may use one model per answer), and fails the test when the script has no such step.
 */
export function scriptedSkillModel(turns: ReadonlyArray<ReadonlyArray<SkillScriptStep>>): SkillModel {
  let first: number | null = null
  return (view) => {
    first ??= view.turn
    const t = view.turn - first
    const step = turns[t]?.[view.step]
    if (!step) throw new Error(`the script has no step ${view.step + 1} of answer ${t + 1}`)
    return typeof step === 'function' ? step(view) : step
  }
}

/** The calls of a run that were refused, as `<tool>: <code> <message>` lines (for a failing test's message). */
export function refusedCalls(turns: readonly SkillTurn[]): string[] {
  return turns.flatMap((t) => t.calls.filter((c) => !c.accepted).map((c) => `answer ${t.index + 1} step ${c.step + 1} ${c.name}: ${c.code} ${c.message}`))
}

/** The answers of a run as the rubric checks read them (`@nexgile/spec-model/skills/rubric-checks`). */
export function skillRunAnswers(turns: readonly SkillTurn[]): SkillRunAnswer[] {
  return turns.map((t) => ({
    message: t.message,
    text: t.answer,
    calls: t.calls.map((c) => ({
      name: c.name,
      arguments: (c.arguments ?? {}) as Record<string, unknown>,
      accepted: c.accepted,
      code: c.code,
      // GRN-4.1: a comment an open thread already makes
      // RUL-2: the numbers of the rules, as the tool's text says them
      ...(c.name === 'get_code_coverage' && (c.result as { rules?: unknown } | null)?.rules ? { rules: ruleCountsText((c.result as { rules: { counts: RuleCertaintyCounts } }).rules.counts) } : {}),
      ...(c.name === 'comment_on_document' && (c.result as { existing?: boolean } | null)?.existing === true ? { existing: true } : {}),
      // DFT-2: a difference that is known
      ...(c.name === 'report_difference' && (c.result as { is?: string } | null)?.is === 'known' ? { existing: true } : {}),
      // REG-1.2: a point that was there already
      ...(c.name === 'propose_open_point' && (c.result as { result?: string } | null)?.result === 'exists' ? { existing: true } : {}),
      // KNW-5: the drawing and the version it made
      ...(c.name === 'propose_drawing' && c.result ? { drawing: { id: (c.result as { drawing: { id: string } }).drawing.id, version: (c.result as { drawing: { version: number } }).drawing.version } } : {}),
      // UX-1: the version a wireframe proposal stored
      ...(c.name === 'propose_wireframe' && c.result ? { wireframe: { version: (c.result as { wireframe: { version: number } }).wireframe.version, attachment: (c.result as { wireframe: { attachment: { id: string } } }).wireframe.attachment.id } } : {}),
    })),
    card: t.card
      ? t.card.map((q) => ({
          text: q.text,
          options: q.kind === 'choice' ? q.options.map((o) => o.label) : [],
          recommended: q.kind === 'choice' ? (q.options.find((o) => o.id === q.recommended)?.label ?? null) : null,
          preselected: q.kind === 'choice' && q.preselected === true,
          other: q.kind === 'choice' && q.other,
        }))
      : null,
    proposals: t.proposals.map((p): SkillRunProposal => {
      const text = (k: string) => (typeof p.input[k] === 'string' ? (p.input[k] as string) : null)
      const listed = Array.isArray(p.input.items) ? p.input.items : Array.isArray(p.input.cases) ? p.input.cases : []
      const items = (listed as Array<{ title?: unknown }>).map((i) => String(i.title ?? ''))
      // WI-1: work items with their description, and the document they come from
      const described =
        p.tool === 'propose_work_items'
          ? {
              workItems: (listed as Array<{ title?: unknown; purpose?: unknown; acceptance?: unknown; outOfScope?: unknown; status?: unknown; link?: { url?: unknown; title?: unknown } }>).map((i) => ({
                title: String(i.title ?? ''),
                purpose: typeof i.purpose === 'string' ? i.purpose : null,
                acceptance: Array.isArray(i.acceptance) ? i.acceptance.map(String) : [],
                outOfScope: typeof i.outOfScope === 'string' ? i.outOfScope : null,
                ...(typeof i.status === 'string' ? { status: i.status } : {}),
                // BRN-6: the ticket it links, as given
                ...(i.link && typeof i.link.url === 'string' ? { link: { url: i.link.url, title: typeof i.link.title === 'string' ? i.link.title : null } } : {}),
              })),
              source: text('source'),
            }
          : p.tool === 'propose_work_item_changes'
            ? {
                // WI-2: each change as the model gave it (the item's and the kept item's keys in capitals)
                changes: (Array.isArray(p.input.changes) ? (p.input.changes as Array<Record<string, unknown>>) : []).map((c) => ({
                  item: String(c.item ?? '').toUpperCase(),
                  ...(c.phase !== undefined ? { phase: typeof c.phase === 'string' ? c.phase : null } : {}),
                  cancel: c.cancel === true,
                  duplicateOf: typeof c.duplicateOf === 'string' ? c.duplicateOf.toUpperCase() : null,
                  reason: String(c.reason ?? ''),
                })),
              }
            : {}
      // FB-3: a feedback write is a `feedback` proposal, whichever tool made it
      const kind = p.tool === 'propose_document' || p.tool === 'propose_summary' ? 'document' : FEEDBACK_WRITE_TOOLS.includes(p.tool as FeedbackWriteTool) ? 'feedback' : p.tool.replace(/^propose_/, '')
      return { kind, documentType: p.tool === 'propose_document' ? text('type') : p.tool === 'propose_summary' ? 'product' : null, title: text('title'), markdown: text('markdown'), items, summary: text('summary') ?? '', ...described }
    }),
  }))
}

/**
 * WI-2: the fixture's work items and phases as a run record names them (`SkillRun.workItems` and `phases`), on `now`:
 * the current phases as list_work_items marks them, and those whose last date is before today as ended.
 */
export function skillRunPlan(fixture: SkillFixture, now: string = SKILL_CHAT_NOW): Pick<SkillRun, 'workItems' | 'phases'> {
  const today = now.slice(0, 10)
  const current = new Set(relativePhaseIds(fixture.phases.map((p) => ({ ...p, projectId: fixture.projectId })), today, ['current']))
  return {
    workItems: fixture.workItems.map((i) => ({ key: i.key, title: i.title, status: i.status === 'todo' ? 'ready' : i.status, phase: i.phase, waitsFor: [...i.waitsFor] })),
    phases: fixture.phases.map((p) => {
      const last = p.targetDate ?? p.startDate
      return { name: p.name, current: current.has(p.id), ended: last !== null && last < today }
    }),
  }
}

/** The fixture's documents as a run record names them (`SkillRun.documents`), with those made in the store's chats. */
export function skillRunDocuments(fixture: SkillFixture, store?: SkillProjectStore): Record<string, SkillRunDocument> {
  return Object.fromEntries([
    ...[...fixture.documents, ...(store?.documents ?? [])].map((d) => [d.id, { kind: d.kind, spec: d.spec?.slug ?? null, title: d.title, name: d.name, markdown: d.markdown, ...(d.kind === 'feature' ? { parent: d.parentId ?? null } : {}) }] as const),
    // KB-4: a note's document, by its document id
    ...fixture.knowledge.map((n) => [n.documentId, { kind: 'knowledge', spec: null, title: n.name, markdown: n.markdown }] as const),
  ])
}

// ── the chat ────────────────────────────────────────────────────────────────

const STAMP = '2026-12-01T00:00:00.000Z'
/** The commit a fixture repository's index answers from. */
export const FIXTURE_COMMIT = '0123456789abcdef0123456789abcdef01234567'
const KNOWLEDGE_TOOLS = ['search_knowledge', 'read_knowledge_outline', 'read_knowledge_file', 'view_knowledge_image']

/** FB-3's feedback writes: off with `specs.feedback_agent`; in a chat, each is a `feedback` proposal. */
const FEEDBACK_WRITE_TOOLS = ['triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'] as const
type FeedbackWriteTool = (typeof FEEDBACK_WRITE_TOOLS)[number]
const SKILL_TOOLS = ['list_skills', 'read_skill']

class Refusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** What a check of the server answers, or the tool's refusal that it throws. */
function asRefusal<T>(ask: () => T): T {
  try {
    return ask()
  } catch (error) {
    throw error instanceof McpToolFailure ? new Refusal(error.code, error.message) : error
  }
}

interface PersonMessage {
  role: 'person'
  text: string
  chosen: FixtureSkill | null
  attachments: FixtureAttachment[]
  newChange?: SkillAskOptions['newChange']
}

interface AgentMessage {
  role: 'agent'
  text: string
  card: AgentChatQuestion[] | null
}

export function startSkillChat(options: SkillChatOptions): SkillChat {
  const { fixture } = options
  const role: SpecsRole = options.role ?? 'editor'
  const switches: SkillChatSwitches = { ...ALL_ON, ...options.switches }
  const store = options.store ?? newSkillProjectStore()
  const docs = (): FixtureDocument[] => [...fixture.documents, ...store.documents]
  const now = new Date(options.now ?? SKILL_CHAT_NOW)
  const contextDocument = options.contextDocumentId ? docs().find((d) => d.id === options.contextDocumentId) : null
  if (options.contextDocumentId && !contextDocument) throw new Error(`no document ${options.contextDocumentId} in the fixture ${fixture.folder}`)
  const turns: SkillTurn[] = []
  const notes: FixtureNote[] = []
  const workItems: ExtractedWorkItem[] = []
  const messages: Array<PersonMessage | AgentMessage> = []

  const skillOf = (ref: string): FixtureSkill | undefined => fixture.skills.find((k) => k.name === ref || k.id === ref)
  const isProject = (ref: string) => ref === fixture.key || ref === fixture.projectId
  const isRepository = (ref: string) => fixture.repository !== null && (ref === fixture.repositoryId || ref.toLowerCase() === fixture.repository.toLowerCase())
  /** RPO-1: the project's repositories in the order they were connected. */
  const repositories: FixtureRepository[] = fixture.repository ? [{ id: fixture.repositoryId!, fullName: fixture.repository, files: fixture.repositoryFiles }, ...(fixture.otherRepositories ?? [])] : []
  /** RPO-5: five of them are kept open, as the platform keeps them; the others are open for this chat once it opened them. */
  const reading = readingSplit(repositories.map((r) => ({ ...r, agentReads: null }))).reading
  const onDemand = (r: FixtureRepository) => reading.some((x) => x.id === r.id)
  const opened: FixtureRepository[] = []
  const connectedNamed = (ref: string) => repositoryNamed(repositories.map((r) => ({ ...r, agentReads: null })), ref)
  /** RPO-10: the release `ref` names, as the platform finds it, in the repository named or its only one. */
  const releaseAt = (ref: string, repository: string | undefined) => {
    const releases = (fixture.releases ?? []).map((r) => ({ release: r, id: r.id, name: r.name, state: 'frozen' as const, code: [releaseCode(r)] }))
    const found = releases.find((r) => r.id === releaseNamed(releases, ref).id)!
    repositoryOf({ connected: repositories.map((r) => ({ ...r, agentReads: null })) } as unknown as Parameters<typeof repositoryOf>[0], [found], repository)
    return { release: found.release, code: found.code[0]! }
  }
  const releaseOut = (r: FixtureRelease, code: ReturnType<typeof releaseCode>) => ({ release: { id: r.id, name: r.name }, repository: { id: code.repositoryId, fullName: code.fullName }, ref: code.ref, name: code.name, state: 'open' as const, folder: `${CODE_RELEASES_FOLDER}/${code.name}`, commit: r.commit, error: null })
  /** SRC-16: a file's text as the platform keeps it for agents (knowledge/left-out/). */
  const kept = (text: string) => (switches.leftOut === false ? withoutUnseenMarks(text) : leaveOut(text).text)
  const keptNotes = new Map<string, string>()
  const keptNote = (note: FixtureNote): FixtureNote => {
    let markdown = keptNotes.get(note.markdown)
    if (markdown === undefined) keptNotes.set(note.markdown, (markdown = kept(note.markdown)))
    return markdown === note.markdown ? note : { ...note, markdown }
  }
  const allNotes = () => [...fixture.knowledge, ...store.notes].map(keptNote)
  /** SRC-16: levels are told once a note of the fixture has one; a note without is working material, as on the platform. */
  const hasTrust = () => allNotes().some((n) => n.trust)
  /** What an agent has to know of a file beside its text. */
  const besideOf = (note: FixtureNote | undefined): { trust?: KnowledgeTrustLevel; readingNotes?: string[] } => ({
    ...(hasTrust() ? { trust: note?.trust ?? 'working' } : {}),
    ...(note?.reading ? { readingNotes: readingNoteTexts(note.reading) } : {}),
  })
  const configTables = (options.configTables?.imported ?? []).map((t) => ({
    rows: t.rows,
    table: {
      id: fixtureId(fixture.folder, 'config-table', t.system ?? '', t.name), kind: t.jobs ? 'jobs' : t.live ? 'flags' : 'settings', live: t.live ?? [], name: t.name, system: t.system ?? null, key: t.key, version: 1, takenOn: t.takenOn, columns: t.columns, leftOut: [], kept: [], keepReason: null,
      rowCount: t.rows.length, importedAt: new Date(SKILL_CHAT_NOW), importedBy: FIXTURE_PERSON.id, importedByName: FIXTURE_PERSON.name, removedAt: null, documentId: null, sources: 0, toCheck: 0,
    } satisfies TableRow,
  }))
  /** BRN-7: a fixture's knowledge folder, by name (one level). */
  const noteFolderId = (name: string) => fixtureId(fixture.folder, 'knowledge-folder', name)
  // KB-4's fixture items (`todo` as Ready), then those given, then those made here; WI-2: with their plan
  const itemIdOf = new Map(fixture.workItems.map((i) => [i.key, i.id]))
  const fixtureItems: ExtractedWorkItem[] = fixture.workItems.map((i) => ({
    id: i.id,
    key: i.key,
    title: i.title,
    status: i.status === 'todo' ? 'ready' : i.status,
    spec: i.spec,
    documentIds: [],
    purpose: i.purpose,
    acceptance: [...i.acceptance],
    outOfScope: i.outOfScope,
    phaseId: i.phase === null ? null : (fixture.phases.find((p) => p.name === i.phase)?.id ?? null),
    waitsFor: i.waitsFor.map((k) => itemIdOf.get(k)!),
    version: 1,
    type: i.type,
    comments: [],
  }))
  const givenItems = [...(options.workItems ?? [])]
  const allItems = () => [...fixtureItems, ...givenItems, ...workItems]
  /** WI-1: the items not Canceled whose Context links the document, by `titleKey` (work-items/extract.ts). */
  const linkedTitlesOf = (documentId: string) => {
    const out = new Map<string, string>()
    for (const i of allItems()) if (i.status !== 'canceled' && i.documentIds.includes(documentId) && !out.has(titleKey(i.title))) out.set(titleKey(i.title), i.key)
    return out
  }
  /** JSY-1.2: as `ticketsAt`: which links are tickets of the copied Jira project, with the work item each has. */
  const ticketsLinked = (items: ReadonlyArray<{ link?: { url: string } }>): Map<string, LinkedTicket> => {
    const { tracker } = fixture
    if (!tracker) return new Map()
    const linked = linkedWorkItems(tracker, allItems())
    return new Map(
      items.flatMap(({ link }) => {
        const key = link && ticketKeyOf(tracker.address, link.url)
        return key ? [[link.url, { id: key, workItem: linked.get(key) ?? null }] as const] : []
      }),
    )
  }
  const projectTerms = options.terms ?? []
  const specOf = (ref: string) => docs().find((d) => d.spec && (d.spec.slug === ref || d.spec.id === ref))?.spec ?? null
  const may = (action: SpecsAction) => roleAllowsSpecs(role, action)
  /** SCP-14: the goals with an ID in the project's own documents. */
  const writtenGoals = () => projectGoals(docs().filter((d) => d.kind === 'product' || d.kind === 'steering'))
  const mayManageKnowledge = () => Boolean(knowledgeActionsIn({ kind: 'project', role })?.has('knowledge.manage'))
  // a chat's comment ids, apart from those of the earlier chats it is given (each chat after one that wrote has more)
  const generation = String(options.openThreads?.length ?? 0)
  type HarnessThread = { id: string; status: 'open' | 'resolved'; quote: string | null; source: 'person' | 'automation' | 'agent'; author: { id: string; name: string }; body: string; at: string; replies: Array<{ author: { id: string; name: string }; body: string; at: string }>; kind: FindingKind | null; notAProblem: string | null }
  /**
   * A document's threads: the fixture's (a person's, open or resolved, with their replies: GRN-3.1, KB-4), then the
   * agent's: an earlier chat's (`openThreads`, open: GRN-4.1), and those of this chat and of the store's other chats
   * (SYNC-2.1: open until `resolveSkillThread`).
   */
  const threadsOf = (documentId: string): HarnessThread[] => [
    ...fixture.comments.filter((c) => c.documentId === documentId).map((c) => ({ id: c.id, status: c.status, quote: c.quote, source: c.source, author: c.author, body: c.body, at: c.at, replies: c.replies, kind: c.kind ?? kindOfLabel(c.body), notAProblem: c.notAProblem ? c.replies.at(-1)!.body : null })),
    ...[...(options.openThreads ?? []).map((c) => ({ id: c.id, documentId: c.documentId, status: 'open' as const, quote: c.quote, body: c.body, kind: c.kind, notAProblem: null })), ...store.threads]
      .filter((c) => c.documentId === documentId)
      .map((c) => ({ id: c.id, status: c.status, quote: c.quote, source: 'agent' as const, author: { id: FIXTURE_PERSON.id, name: FIXTURE_PERSON.name }, body: c.body, at: STAMP, replies: [], kind: c.kind, notAProblem: c.notAProblem })),
  ]
  const rulesOn = switches.skills && switches.rules
  const deep = switches.fullDepth === true
  /** A skill as an agent reads it (skills.ts `skillWords`, rules-with-text.ts), with the usual list of cases under the rules for requirements. */
  const wordsOf = (k: FixtureSkill): string => {
    const guide = deep && skillWithCases(fixture.skills.map((f) => ({ id: f.id, source: f.skillSource, rules: f.rules })))?.id === k.id ? casesGuide(casesOf(null, fixture.language), fixture.language) : ''
    return withCases(skillWords({ markdown: k.markdown, source: k.skillSource }, deep), { text: guide, mark: 0 })
  }
  const asRule = (k: FixtureSkill): AgentChatPromptRuleSkill => ({ id: k.id, name: k.name, title: k.title, instructions: wordsOf(k) })

  /** RPO-7: the prompts and the tools of the work on an area, as recovery-turn.ts and agent-turn.ts give them. */
  function areaTurn(area: SkillRecoveryArea): { tools: string[]; prompts: ReturnType<typeof recoveryTurnPrompts> } {
    const work = { recovery: { kind: 'area', runState: 'running' } } as unknown as AgentTurnRef
    const skill = fixture.skills.find((k) => k.skillSource === RECOVERY_SKILL_SOURCE)!
    const made = store.recovery ?? []
    const item = (of: ListedDocument['of']) => ({ kind, name, title, parent }: Omit<ListedDocument, 'of'>): ListedDocument => ({ kind, name, title, parent, of })
    const lines = (continued: boolean) =>
      areaPromptLines(
        {
          area: { repositoryName: fixture.repository!, paths: area.paths, files: area.paths.reduce((n, p) => n + p.files, 0) },
          severalRepositories: repositories.length > 1,
          onDemand: false,
          questions: switches.questions,
          list: [
            ...made.filter((d) => d.area === area.name).map(item('this_area')),
            ...fixture.documents.filter((d) => d.kind === 'feature' && !d.spec).map((d) => item('project')({ kind: 'feature', name: d.name!, title: d.title, parent: null })),
            ...made.filter((d) => d.area !== area.name).map(item('another_area')),
          ],
        },
        { id: skill.id, name: skill.name, title: skill.title, instructions: wordsOf(skill) },
        { continued },
      )
    return {
      tools: offeredTools(switches).filter((t) => !turnHidesTool(work, t)),
      prompts: recoveryTurnPrompts({
        base: { project: { name: fixture.name, key: fixture.key, orgId: fixture.org.id, orgSlug: fixture.org.slug, projectId: fixture.projectId }, today: now.toISOString().slice(0, 10) },
        repositories: { repositories: [fixture.repository!] },
        language: fixture.language,
        messages: conversation(),
        writeLimits: AGENT_CHAT_WRITE_LIMITS,
        writes: switches.writes,
        questions: switches.questions,
        securityFindings: switches.security !== false,
        lines,
        rules: deep && rulesOn ? rulesFor(skillRuleActionOfKind('feature', deep)).map(asRule) : [],
        maxChars: SPEC_AGENT_CHAT_PROMPT_MAX_CHARS,
      }),
    }
  }

  /** RPO-7: an area proposes features and designs only, and none that another area has (propose.ts `keepInCommonList`). */
  function keepInRun(area: SkillRecoveryArea, input: Record<string, unknown>): void {
    const kind = input.type
    if (kind !== 'feature' && kind !== 'system_design') throw new Refusal('invalid_input', 'type: an area of a long recovery run proposes feature and system_design documents only.')
    const title = String(input.title)
    const name = String(input.name ?? docNameOf(title))
    const list = (store.recovery ??= [])
    const own = list.find((d) => d.area === area.name && d.kind === kind && d.name === name)
    const other = list.find((d) => d !== own && (d.name === name || (d.kind === kind && titleKey(d.title) === titleKey(title))))
    if (other) throw new Refusal('invalid_input', takenInRun(kind, other.name, other.area === area.name ? 'this area has' : 'another area of this run has'))
    const made = { kind, name, title, parent: typeof input.parent === 'string' ? input.parent : null, area: area.name } as const
    if (own) Object.assign(own, made)
    else list.push(made)
  }

  async function run(person: PersonMessage, model: SkillModel, maxSteps: number): Promise<SkillTurn> {
    const index = turns.length
    messages.push(person)
    const area = options.recoveryArea ? areaTurn(options.recoveryArea) : null
    const tools = area?.tools ?? [...offeredTools(switches).filter((t) => store.programme || !PROGRAMME_TOOLS.includes(t)), ...(options.codeGraph ? SKILL_GRAPH_TOOLS : [])]
    const contextRules = rulesOn && contextDocument ? rulesFor(skillRuleActionOfKind(contextDocument.kind, deep)) : []
    const skillInput = {
      rules: contextRules.map(asRule),
      documentKind: contextDocument && contextRules.length > 0 ? contextDocument.kind : (contextDocument?.kind ?? ''),
      chosen: switches.skills && person.chosen ? { id: person.chosen.id, name: person.chosen.name, title: person.chosen.title, instructions: wordsOf(person.chosen) } : null,
      chosenUnavailable: false,
    }
    const included = new Set(agentChatTurnSkillLines(skillInput, true).includedRules)
    const prompted = promptDocuments(docs(), contextDocument?.id ?? null)
    const context: AgentChatPromptContext | null = contextDocument ? { kind: 'document', document: prompted.context!, headingId: null, selection: null } : null
    // DSI-4: the agreed terms that occur in the document and the question (turns.ts)
    const termLines = switches.terms === false ? [] : termsPromptLines(termsUsedIn([person.text, contextDocument?.markdown ?? '', ...person.attachments.map((a) => a.text ?? '')], projectTerms))
    // LNG-3: the language of the project's documents and of this one, when one is not English (turns.ts)
    const languageLines = agentChatLanguageLines({
      project: fixture.language,
      document: contextDocument?.markdown ? writingLanguageOf({ kind: contextDocument.kind, markdown: contextDocument.markdown }, [], fixture.language) : null,
    })
    // HLP-2: how a new change is answered, from the project's copy of Get started (turns.ts)
    // DPH-7: of a fixture nothing is built that no spec was finished for, so each live feature is a draft (turns.ts)
    const features = docs().filter((d) => d.kind === 'feature' && !d.retired)
    const onePageLines = switches.fullDepth && switches.tools && switches.writes ? agentChatOnePageLines({ features: features.length, drafts: features.map((d) => ({ id: d.id, title: d.title })), testCases: switches.testCases }) : []
    const taskLines = person.newChange ? changeLines(fixture.skills.find((s) => s.skillSource === 'builtin/get-started')?.markdown ?? null, { agreed: person.newChange === 'draft', canAsk: switches.tools && switches.questions, onePage: switches.fullDepth === true }) : []
    const prompts = area?.prompts ?? agentChatTurnPrompts({
      base: {
        project: { name: fixture.name, key: fixture.key, orgId: fixture.org.id, orgSlug: fixture.org.slug, projectId: fixture.projectId },
        today: now.toISOString().slice(0, 10),
        context,
        documents: prompted.others,
        repositories: repositories.filter((r) => !onDemand(r)).map((r) => r.fullName),
        ...(reading.length > 0 ? { repositoriesOnDemand: reading.map((r) => r.fullName), searchesAllCode: true } : {}),
        knowledgeAvailable: switches.tools && switches.knowledge,
        outlineAvailable: switches.tools && switches.knowledge,
        ...(switches.tools && switches.knowledge && allNotes().some((n) => n.validity) ? { validityAvailable: true } : {}),
        ...(switches.tools && switches.knowledge && hasTrust() ? { trustAvailable: true } : {}),
        // TRC-1: a note the person may read (turns.ts)
        ...(switches.tools && switches.knowledge && allNotes().length > 0 ? { namedSourcesAvailable: true } : {}),
        // AGT-4.2: once a question of the chat attached a file (turns.ts)
        attachmentsAvailable: messages.some((m) => m.role === 'person' && m.attachments.length > 0),
        skills: switches.skills ? promptSkills(fixture.skills) : [],
        writingRules: rulesOn ? chatWritingRules(fixture.skills, deep) : [],
        // FB-3: the feedback writes, with the writes (turns.ts)
        feedbackAvailable: switches.tools && switches.writes && switches.feedback,
        // IMP-10: the tool only reads for the token's scopes, so a turn without writes has it too (turns.ts)
        securityFindingsAvailable: switches.tools && switches.security !== false,
        // RPL-1: a project with a parity plan (turns.ts)
        ...(switches.tools && switches.parity !== false && store.parity ? { parityAvailable: true } : {}),
        ...(switches.tools && switches.closing === true && store.parity?.closing ? { closingAvailable: true } : {}),
        ...(switches.tools && switches.platformUpgrades === true && store.platformUpgrade ? { platformUpgradeAvailable: true } : {}),
        ...(switches.tools && switches.merge === true && store.merge?.rows.some((r) => r.toLookAt) ? { mergeAvailable: true } : {}),
        // SCP-10: a project with variants (turns.ts)
        ...(switches.tools && switches.variants !== false && store.variants?.length ? { variantsAvailable: true } : {}),
        // SCP-14: a project whose goals have IDs (turns.ts)
        ...(switches.tools && switches.goals !== false && writtenGoals().length > 0 ? { goalsAvailable: true } : {}),
        // IMP-8: a project with measured values (turns.ts)
        ...(switches.tools && switches.measurements !== false && store.measured?.length ? { measurementsAvailable: true } : {}),
        // RPL-7: a project that says where its features are live (turns.ts)
        ...(switches.tools && store.places ? { placesAvailable: true } : {}),
        ...(switches.tools && store.programme ? { programmeAvailable: true } : {}),
        // KNW-5 (turns.ts)
        ...(switches.tools && switches.drawings !== false ? { drawingsAvailable: true } : {}),
        // PGE-7 (turns.ts)
        ...(switches.tools && switches.summaries !== false ? { summariesAvailable: true } : {}),
        // RPO-10: the releases whose code can be opened (turns.ts)
        ...(switches.codeReleases !== false && fixture.releases?.length ? { codeReleases: fixture.releases.map((r) => ({ name: r.name, repositories: [releaseCode(r).fullName] })) } : {}),
      },
      writes: switches.tools && switches.writes,
      writeLimits: AGENT_CHAT_WRITE_LIMITS,
      questions: switches.tools && switches.questions,
      testCases: switches.tools && switches.writes && switches.testCases,
      itemChanges: switches.tools && switches.writes && switches.itemChanges,
      wireframes: switches.tools && switches.writes && switches.wireframes !== false,
      contracts: switches.tools && switches.writes && switches.contracts !== false,
      terms: switches.tools && switches.terms !== false,
      quality: switches.tools && switches.quality !== false,
      demands: switches.tools && switches.demands !== false,
      topics: switches.tools && switches.topics !== false,
      questionSets: switches.tools && switches.questionSets !== false,
      openPoints: switches.tools && switches.points !== false,
      messages: conversation(),
      skill: (withTools) => [...languageLines, ...(withTools ? onePageLines : []), ...termLines, ...agentChatTurnSkillLines(skillInput, withTools).lines, ...(withTools ? taskLines : [])],
      followUpSkill: [...languageLines, ...onePageLines, ...termLines, ...agentChatTurnSkillLines(skillInput, true).lines, ...taskLines],
      references: (withTools, budget) =>
        agentChatReferenceLines(
          person.attachments.map((a) => ({ kind: 'attachment' as const, attachment: { id: a.id, name: a.name, contentType: a.contentType, sizeBytes: a.sizeBytes, width: a.width, height: a.height, text: a.text, ...ticketExportField(a.text) } })),
          { toolsAvailable: withTools, knowledgeAvailable: withTools && switches.knowledge, budget },
        ),
      contextNow: null,
      maxChars: SPEC_AGENT_CHAT_PROMPT_MAX_CHARS,
    })
    const turn: SkillTurn = {
      index,
      message: person.text,
      chosen: person.chosen?.name ?? null,
      ...prompts,
      tools,
      calls: [],
      answer: '',
      card: null,
      proposals: [],
      suggestions: [],
      comments: [],
      itemComments: [],
      wireframes: [],
      drawings: [],
      findings: [],
      differences: [],
      terms: [],
      // an area of a run has the rules in its prompt (recovery-turn.ts)
      reads: (area && deep && rulesOn ? rulesFor(skillRuleActionOfKind('feature', deep)) : contextRules.filter((k) => included.has(k.id))).map((k) => k.name),
      endedBy: 'steps',
    }
    turns.push(turn)
    const texts: string[] = []
    for (let step = 0; step < maxSteps; step++) {
      const next = await model({ prompt: switches.tools ? turn.prompt : turn.promptWithoutTools, turn: index, step, calls: turn.calls, tools })
      if (next.text?.trim()) texts.push(next.text.trim())
      const calls = next.calls ?? []
      if (calls.length === 0) {
        turn.endedBy = 'answer'
        break
      }
      for (const call of calls) {
        const outcome = isGraphTool(call.name) && options.codeGraph ? await askGraph(options.codeGraph, turn, step, call.name, call) : callTool(turn, step, call)
        turn.calls.push(outcome)
        if (outcome.accepted && call.name === 'ask_questions') {
          turn.endedBy = 'questions'
          break
        }
      }
      if (turn.endedBy === 'questions') break
    }
    turn.answer = texts.join('\n\n')
    messages.push({ role: 'agent', text: turn.answer, card: turn.card })
    return turn
  }

  /** KNW-5: every version of the chat's drawings, in order. */
  const drawings = (): SkillDrawing[] => turns.flatMap((t) => t.drawings)
  const drawingUrl = (id: string) => `https://app.test/knowledge/drawings/${id}`

  /** The conversation the prompt carries: every message before, then the question (turns.ts). */
  function conversation(): AgentChatTurnMessage[] {
    return messages.map((m, i) => {
      if (m.role === 'agent') return { role: 'agent' as const, text: m.card ? [m.text.trim(), renderAgentChatQuestions(m.card)].filter(Boolean).join('\n\n') : m.text }
      const last = i === messages.length - 1
      // an earlier question's files and skill go by name (a new session does not get their text again)
      const notes = last
        ? []
        : [
            ...(m.attachments.length > 0 ? [agentChatReferenceSummary(m.attachments.map((a) => ({ kind: 'attachment', id: a.id, label: a.name })))] : []),
            ...(m.chosen && switches.skills ? [agentChatSkillSummary(m.chosen)] : []),
          ]
      return { role: 'person' as const, text: m.text, ...(notes.length > 0 ? { references: notes.join('\n') } : {}) }
    })
  }

  function rulesFor(action: SkillRuleAction | null): FixtureSkill[] {
    if (!action) return []
    return fixture.skills.filter((k) => k.rules.includes(action)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  function requireRulesRead(turn: SkillTurn, action: SkillRuleAction | null): void {
    if (!rulesOn || !action) return
    const unread = rulesFor(action).filter((k) => !turn.reads.includes(k.name))
    if (unread.length > 0) throw new Refusal('rules_not_read', rulesNotRead(action, unread).message)
  }

  /** GRN-5.1: a feature document of the project, by its id (null: none). */
  function featureDocument(id: string): FixtureDocument | null {
    return docs().find((d) => d.id === id && d.kind === 'feature' && !d.spec) ?? null
  }

  /** GRN-5.1: the project's feature tree as it is (the fixture's, and the features a chat created), as feature-tree.ts arranges it. */
  function featureTree() {
    return arrangeFeatures(docs().filter((d) => d.kind === 'feature' && !d.spec).map((d) => ({ id: d.id, name: d.name ?? '', title: d.title, parentId: d.parentId ?? null, position: null, updatedAt: new Date(0) })))
  }

  /** SCP-12: the documents a check for missing topics reads (specs/topics/project.ts). */
  const topicDocuments = () => docs().filter((d) => (TOPIC_DOCUMENT_KINDS as readonly string[]).includes(d.kind)).map((d) => ({ id: d.id, kind: d.kind, markdown: d.markdown, title: d.title }))
  const topicsUrl = `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/topics`

  /** SCP-1: the project's list of demands, else the tool's own refusal. */
  function demandListOf(id: string | undefined): SkillDemandList {
    const list = store.demands
    if (!list || (id !== undefined && id !== list.id && id !== list.name)) throw new Refusal('not_found', id === undefined ? NO_DEMAND_LIST : `The list ${id} was not found in this chat's project.`)
    return list
  }
  const missedIn = (at: SkillDemandList['sections'][number]) => missedPlaces(at.source.places, at.found.map((d) => ({ number: d.number, text: d.body })))
  const demandProgressOf = (list: SkillDemandList) => ({ read: list.sections.filter((s) => s.isRead).length, total: list.sections.length, waiting: list.sections.reduce((n, s) => n + s.found.length, 0) })

  /** SCP-5: a document that holds quality targets, else the tool's own refusal. */
  function qualityDocumentOf(id: string): FixtureDocument {
    const doc = documentOf(id)
    if (!holdsQualityTargets(doc.kind, doc.name)) throw new Refusal('invalid_input', `document: ${QUALITY_WRONG_KIND}`)
    return doc
  }

  function documentOf(id: string): FixtureDocument {
    const d = docs().find((x) => x.id === id) ?? noteDocuments().find((x) => x.id === id)
    if (!d) throw new Refusal('not_found', `The document ${id} was not found, or you cannot open it.`)
    return d
  }

  /** RUL-4: the rule of a feature document that `propose_open_point` names, by its id or its words. */
  function ruleOfFeature(named: { documentId: string; rule: string }): SkillOpenPoint['rule'] {
    const refuse = (problem: keyof typeof RULE_PROBLEMS) => new Refusal('not_found', `Nothing was written: ${RULE_PROBLEMS[problem]}`)
    const feature = docs().find((d) => d.id === named.documentId && d.kind === 'feature')
    if (!feature) throw refuse('not_a_feature')
    const rules = rulesOf(feature)
    const found = pickRule(rules, named.rule)
    if ('problem' in found) throw refuse(found.problem)
    const rule = rules[Number(found.id)]!
    return { documentId: feature.id, ref: rule.ref, text: rule.text, key: rule.textKey }
  }

  const rulesOf = (feature: FixtureDocument): DraftableRule[] => parseFeatureRules(feature.markdown).map((r, i) => ({ id: String(i), ref: r.ref, text: r.text, textKey: wordingKey(r.text) }))

  /** RUL-8: a feature's rules without all their cases; every proposal of the chat waits for Create drafts. */
  function neededOf(feature: FixtureDocument) {
    const rules = rulesOf(feature)
    const waiting = turns.flatMap((t) => t.proposals).filter((p) => p.tool === 'propose_test_cases' && p.input.feature === feature.id)
    const drafted = rulesOfDrafts(rules, feature.title, waiting.flatMap((p) => p.input.cases as Array<{ rules?: NamedRuleOfCase[] }>))
    return { rules, needed: neededBy(rules, 'rules' in drafted ? drafted.rules.flat() : []) }
  }
  function featureNamed(id: string): FixtureDocument {
    const feature = docs().find((d) => d.id === id && d.kind === 'feature')
    if (!feature) throw new Refusal('not_found', `The feature document ${id} was not found in the project of this chat, or you cannot open it.`)
    return feature
  }

  /** SYNC-3: a document as `get_document_changes` and `list_backlinks` answer it. */
  function documentOut(d: FixtureDocument) {
    return { id: d.id, kind: d.kind, title: d.title, spec: d.spec ? { slug: d.spec.slug, title: d.spec.title } : null, url: `https://app.test/documents/${d.id}` }
  }

  /** KB-3: the notes' documents, which `read_spec_document` reads and `suggest_spec_change` suggests on. */
  function noteDocuments(): FixtureDocument[] {
    if (!switches.knowledge) return []
    return allNotes().map((n) => ({ id: n.documentId, kind: 'knowledge', title: n.name, name: n.name, spec: null, markdown: n.markdown, revision: 1, skillSource: null }))
  }

  function project(ref: string | undefined): void {
    if (ref !== undefined && !isProject(ref)) throw new Refusal('not_found', `The project ${ref} was not found, or you cannot open it.`)
  }

  /** What the answer of the call says beside its result (RUL-8: which rules still need cases). */
  let said = ''
  function callTool(turn: SkillTurn, step: number, call: SkillModelCall): SkillToolCall {
    const base = { turn: turn.index, step, name: call.name, arguments: call.arguments }
    if (!turn.tools.includes(call.name)) return { ...base, accepted: false, code: 'not_offered', message: `${call.name} is not a tool of this turn.`, result: null, simulated: false }
    const tool = SPECS_MCP_TOOLS[call.name as SpecsMcpToolName]
    const parsed = tool.input.safeParse(call.arguments ?? {})
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return { ...base, accepted: false, code: 'invalid_input', message: `${issue?.path.join('.') || 'input'}: ${issue?.message ?? 'is not valid'}`, result: null, simulated: false }
    }
    said = ''
    try {
      const answered = simulate(turn, call.name as SpecsMcpToolName, parsed.data as Record<string, unknown>)
      if (answered === NOT_SIMULATED) return { ...base, accepted: true, code: null, message: 'accepted (not simulated)', result: null, simulated: false }
      const out = tool.output.safeParse(answered)
      if (!out.success) throw new Error(`the harness's answer to ${call.name} does not pass its output schema: ${out.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
      return { ...base, accepted: true, code: null, message: said || 'accepted', result: out.data, simulated: true }
    } catch (err) {
      if (!(err instanceof Refusal || err instanceof McpToolFailure)) throw err
      return { ...base, accepted: false, code: err.code, message: err.message, result: null, simulated: true }
    }
  }

  function propose(turn: SkillTurn, tool: SkillProposal['tool'], input: Record<string, unknown>, kind: string): unknown {
    if (turn.proposals.length >= AGENT_CHAT_LIMITS.proposalsPerMessage) {
      throw new Refusal('limit_reached', `An answer carries at most ${AGENT_CHAT_LIMITS.proposalsPerMessage} proposals: say what else you would change in the answer instead.`)
    }
    const id = `p${turn.proposals.length + 1}`
    turn.proposals.push({ id, tool, input, turn: turn.index })
    // BRN-2.2: a document proposal, by the name the document or note would have (propose.ts, createProposedNote)
    if (tool === 'propose_document') {
      const type = String(input.type)
      const name = type === 'note' ? String(input.title) : type === 'spec' ? '' : String(input.name ?? docNameOf(String(input.title)) ?? '')
      if (name) store.proposals.push({ turn, type, name: name.toLowerCase(), title: String(input.title ?? '').toLowerCase() })
      // SCP-13: a spec by its address, for a run about a prototype
      if (type === 'spec') store.proposals.push({ turn, type, name: slugifySpecName(String(input.title)), title: String(input.title).toLowerCase() })
    }
    return { proposal: { id, kind } }
  }

  /** HLP-2: the one card of a new change (propose.ts `changeProposal`): it writes nothing, so it needs no writing rules. */
  function proposeChange(turn: SkillTurn, input: Record<string, unknown>): unknown {
    const { existing } = input.change as NonNullable<SpecsMcpToolInput<'propose_document'>['change']>
    if (input.type !== 'spec' && !(input.type === 'feature' && switches.fullDepth)) throw new Refusal('invalid_input', 'type: a new change is a spec.')
    if (String(input.markdown).trim()) throw new Refusal('invalid_input', 'markdown: leave it empty. The person agrees to the card first, and you write the draft after that.')
    // DPH-7: the features of a fixture are drafts, and each has one page
    const features = switches.fullDepth ? docs().flatMap((d) => (d.kind === 'feature' && !d.spec ? [{ id: d.id, slug: d.name ?? '', title: d.title }] : [])) : []
    const isFeature = input.type === 'feature'
    const specs = docs().flatMap((d) => (d.spec ? [{ id: d.spec.id, slug: d.spec.slug, title: d.spec.title }] : []))
    const drafted = features.find((f) => f.slug === input.parent)
    if (!isFeature && drafted && input.specType !== 'bugfix') throw new Refusal('invalid_input', `parent: "${drafted.title}" is a feature. Nothing of it is built yet, so offer its page: type "feature" and change.existing "${drafted.slug}".`)
    if (existing !== undefined && isFeature) {
      if (!may('document.suggest')) throw new Refusal('forbidden', "The person's role in this project does not allow them to suggest changes.")
      if (!features.some((f) => f.slug === existing || f.id === existing)) throw new Refusal('not_found', `change.existing: this project has no feature "${existing}".`)
      return propose(turn, 'propose_document', input, 'document')
    }
    if (existing !== undefined) {
      if (!may('document.suggest')) throw new Refusal('forbidden', "The person's role in this project does not allow them to suggest changes.")
      if (!specs.some((s) => s.slug === existing)) throw new Refusal('not_found', `change.existing: this project has no spec "${existing}".`)
      return propose(turn, 'propose_document', input, 'document')
    }
    if (!may('spec.create')) throw new Refusal('forbidden', "The person's role in this project does not allow them to create specs or project documents, so you cannot propose it. Tell them so in your answer.")
    const same = nearlySame([...specs, ...features], String(input.title))
    if (same) throw new Refusal('invalid_input', `title: the project has the ${features.includes(same) ? 'feature' : 'spec'} "${same.title}" (${same.slug}) already.`)
    return propose(turn, 'propose_document', input, 'document')
  }

  function simulate(turn: SkillTurn, name: SpecsMcpToolName, input: Record<string, unknown>): unknown {
    const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : undefined)
    switch (name) {
      case 'whoami':
        return { user: { id: FIXTURE_PERSON.id, email: FIXTURE_PERSON.email, name: FIXTURE_PERSON.name }, organisations: [{ ...fixture.org }], client: { name: 'Nexgile Specs agent' } }
      case 'list_projects':
        return { projects: [{ organisation: fixture.org.slug, id: fixture.projectId, key: fixture.key, name: fixture.name, myRole: role }] }
      case 'list_spec_documents': {
        project(str('project'))
        const specs = new Map<string, { spec: { slug: string; title: string; type: 'feature' | 'bugfix' }; documents: unknown[] }>()
        for (const d of docs()) {
          if (!d.spec) continue
          const want = str('spec')
          if (want !== undefined && want !== d.spec.slug && want !== d.spec.id) continue
          const entry = specs.get(d.spec.slug) ?? { spec: { slug: d.spec.slug, title: d.spec.title, type: d.spec.type }, documents: [] }
          entry.documents.push({ id: d.id, kind: d.kind, revision: d.revision, approved: store.approved.has(d.id), updatedAt: STAMP })
          specs.set(d.spec.slug, entry)
        }
        if (str('spec') !== undefined && specs.size === 0) throw new Refusal('not_found', `The spec ${str('spec')} was not found in the project.`)
        // the project's own documents after them, as the server names them (all on one page: a fixture is small)
        const kind = str('kind')
        const own = str('spec') !== undefined ? [] : docs().filter((d) => !d.spec && ['product', 'steering', 'system_design', 'feature'].includes(d.kind) && (kind === undefined || d.kind === kind))
        return {
          specs: kind === undefined ? [...specs.values()] : [...specs.values()].map((s) => ({ ...s, documents: s.documents.filter((d) => (d as { kind: string }).kind === kind) })).filter((s) => s.documents.length > 0),
          documents: own.map((d) => ({ id: d.id, kind: d.kind, name: d.name ?? '', title: d.title, parent: d.parentId ?? null, revision: d.revision, approved: store.approved.has(d.id), updatedAt: STAMP })),
        }
      }
      case 'read_spec_document': {
        let doc: FixtureDocument
        if (str('document')) doc = documentOf(str('document')!)
        else {
          project(str('project'))
          const found = docs().find((d) => d.spec && (d.spec.slug === str('spec') || d.spec.id === str('spec')) && d.kind === str('kind'))
          if (!found) throw new Refusal('not_found', `The ${str('kind')} document of the spec ${str('spec')} was not found.`)
          doc = found
        }
        const offset = typeof input.offset === 'number' ? input.offset : 0
        const limit = typeof input.limit === 'number' ? input.limit : SPECS_MCP_LIMITS.documentPageChars
        const markdown = doc.markdown.slice(offset, offset + limit)
        // DSI-5: that places of it rest on frames (specs/frames/agent.ts `framesNote`)
        const beside = switches.frames === false || offset > 0 ? [] : (options.frames ?? []).filter((f) => f.documentId === doc.id)
        const places = (of: typeof beside) => new Set(of.flatMap((f) => f.places)).size
        const frames = beside.length > 0 ? { places: places(beside), frames: beside.length, changed: places(beside.filter((f) => f.changed.length > 0 || f.state === 'gone')) } : null
        return { id: doc.id, kind: doc.kind, revision: doc.revision, markdown, offset, total: doc.markdown.length, truncated: offset + markdown.length < doc.markdown.length, ...(frames ? { frames } : {}), ...(doc.retired && offset === 0 ? { retirement: { state: 'retired', on: doc.retired } } : {}) }
      }
      case 'search_knowledge': {
        // without project: the chat's own
        project(str('project'))
        const hits = searchNotes(allNotes(), str('query')!, now.toISOString().slice(0, 10)).slice(0, typeof input.limit === 'number' ? input.limit : 8)
        // BRN-7: a note's folder path (KB-2; a fixture's notes are at the top or in a folder of one level)
        return { hits: hits.map((h) => ({ ...h, ...besideOf(allNotes().find((n) => n.id === h.fileId)), organisation: fixture.org.slug, projectId: fixture.projectId })) }
      }
      case 'read_knowledge_outline': {
        const note = allNotes().find((n) => n.id === str('fileId'))
        if (!note) throw new Refusal('not_found', `The knowledge file ${str('fileId')} was not found, or you cannot open it.`)
        const all = noteOutline(note.markdown)
        const under = str('section')
        const [first, last] = under === undefined ? [0, Infinity] : sectionRun(under)
        const inside = all.filter((e) => e.section !== under && sectionRun(e.section)[0] >= first && sectionRun(e.section)[1] <= last)
        const from = Number(str('cursor') ?? 0)
        const entries = inside.slice(from, from + SPECS_MCP_LIMITS.outlineEntries)
        const next = from + entries.length < inside.length ? String(from + entries.length) : null
        return { fileId: note.id, name: note.name, version: 1, chars: note.markdown.length, entries, next }
      }
      case 'read_knowledge_file': {
        const note = allNotes().find((n) => n.id === str('fileId'))
        if (!note) throw new Refusal('not_found', `The knowledge file ${str('fileId')} was not found, or you cannot open it.`)
        let text = note.markdown
        if (str('section')) {
          const sections = noteSections(note.markdown)
          const section = sections.find((s) => s.headingPath.at(-1) === str('section'))
          const run = str('section')!.startsWith('1:') ? sections.slice(sectionRun(str('section')!)[0], sectionRun(str('section')!)[1] + 1) : []
          if (!section && run.length === 0) throw new Refusal('not_found', `The file has no section "${str('section')}".`)
          text = section ? section.text : run.map((s) => s.text).join('')
        }
        const from = str('cursor') ? Number(str('cursor')) : 0
        const page = text.slice(from, from + SPECS_MCP_LIMITS.knowledgePageChars)
        const next = from + page.length < text.length ? String(from + page.length) : null
        return { fileId: note.id, name: note.name, folderPath: noteFolderPath(note), documentId: note.documentId, version: 1, status: 'ready', text: page, total: text.length, next, ...holdsOf(note, now.toISOString().slice(0, 10)), ...besideOf(note), ...(from === 0 && !str('section') ? exportSaid(note.markdown) : {}) }
      }
      case 'list_skills':
        project(str('project'))
        return { project: { id: fixture.projectId, key: fixture.key, name: fixture.name }, skills: promptSkills(fixture.skills) }
      case 'read_skill': {
        project(str('project'))
        const skill = skillOf(str('skill')!)
        if (!skill) throw new Refusal('not_found', `The skill ${str('skill')} was not found in the project.`)
        const instructions = wordsOf(skill)
        const from = str('cursor') ? Number(str('cursor')) : 0
        const page = instructions.slice(from, from + SPECS_MCP_LIMITS.skillPageChars)
        const next = from + page.length < instructions.length ? String(from + page.length) : null
        // the whole of it read: the answer holds it as read (SSK-2.2)
        if (next === null && !turn.reads.includes(skill.name)) turn.reads.push(skill.name)
        return { id: skill.id, name: skill.name, title: skill.title, description: skill.description, category: skill.category, instructions: page, total: instructions.length, next }
      }
      case 'list_terms': {
        // DSI-4 (mcp/tools/list-terms.ts): the agreed terms, then those this chat proposed
        project(str('project'))
        const proposed = turns.flatMap((t) => t.terms)
        const words = input.meanings
          ? (() => {
              const found = new Map<string, { word: string; meanings: Map<string, { meaning: string; documents: unknown[] }> }>()
              for (const d of docs()) {
                for (const e of terminologyEntries(d.markdown)) {
                  const word = found.get(termKey(e.term)) ?? { word: e.term, meanings: new Map() }
                  found.set(termKey(e.term), word)
                  const meaning = word.meanings.get(meaningKey(e.meaning)) ?? { meaning: e.meaning, documents: [] }
                  word.meanings.set(meaningKey(e.meaning), meaning)
                  meaning.documents.push({ documentId: d.id, kind: d.kind, title: d.title, specId: d.spec?.id ?? null, specTitle: d.spec?.title ?? null, line: e.line })
                }
              }
              const items = [...found.entries()].map(([key, w]) => ({ word: w.word, termId: projectTerms.find((t) => termKey(t.term) === key)?.id ?? null, differs: w.meanings.size > 1, meanings: [...w.meanings.values()].map((m) => ({ ...m, moreDocuments: 0 })) }))
              return { items: items.sort((a, b) => Number(b.differs) - Number(a.differs) || compareWords(a.word, b.word)), omitted: 0, documents: docs().filter((d) => terminologyEntries(d.markdown).length > 0).length, moreDocuments: false }
            })()
          : null
        const terms = [...projectTerms.map((t) => ({ ...t, state: 'agreed' })), ...proposed.map((t) => ({ ...t, state: 'proposed' }))].map((t) => ({ ...t, scope: 'project' }))
        return { project: { id: fixture.projectId, key: fixture.key, name: fixture.name }, terms, omitted: 0, ...(words ? { words } : {}) }
      }
      case 'propose_terms': {
        // DSI-4 (mcp/tools/propose-terms.ts): rows of the list that wait for a person; a word a list has is left alone
        if (!may('document.edit')) throw new Refusal('forbidden', 'Only people who may edit the documents of this project add terms to its list: put the words and their meanings in your answer instead.')
        const listed = new Set([...projectTerms.map((t) => termKey(t.term)), ...turns.flatMap((t) => t.terms.map((p) => termKey(String(p.term))))])
        const done = (input.terms as Record<string, unknown>[]).map((t) => {
          const word = String(t.term)
          if (listed.has(termKey(word))) return { term: word, result: 'exists', termId: null }
          listed.add(termKey(word))
          const id = fixtureId(fixture.folder, 'term', String(turn.index), String(turn.terms.length))
          turn.terms.push({ id, term: word, meaning: t.meaning, allowed: t.allowed ?? [], avoid: t.avoid ?? [], exceptions: t.exceptions ?? [], codeName: t.codeName ?? null, language: t.language ?? 'en' })
          return { term: word, result: 'added', termId: id }
        })
        return { terms: done, url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/settings/terms` }
      }
      case 'list_knowledge_folders': {
        // KB-2: a fixture's notes are at the top or (BRN-7) in a folder of one level; without project, the organisation's
        // own files, of which it has none
        project(str('project'))
        const notes = str('project') === undefined ? [] : allNotes()
        const names = [...new Set(notes.flatMap((n) => (n.folder ? [n.folder] : [])))].sort()
        const folders = names.map((name) => ({ id: noteFolderId(name), name, parentId: null, path: [name], fileCount: notes.filter((n) => n.folder === name).length, folderCount: 0 }))
        const files = notes.map((n) => ({ id: n.id, name: n.name, folderId: n.folder ? noteFolderId(n.folder) : null })).sort((a, b) => a.name.localeCompare(b.name))
        return { project: str('project') === undefined ? null : { id: fixture.projectId, key: fixture.key, name: fixture.name }, folders, files, moreFiles: false, organisationFiles: 0 }
      }
      case 'get_workflow_state':
      case 'set_workflow_state': {
        // GRN-1.1 (mcp/tools/workflow-state.ts): the project must be the fixture's, and the person one who may suggest
        project(str('project'))
        if (!may('document.suggest')) throw new Refusal('forbidden', WORKFLOW_NOT_SUGGESTER)
        const workflow = str('workflow')!
        if (name === 'set_workflow_state') {
          const was = store.workflows.get(workflow)
          store.workflows.set(workflow, { state: input.state as Record<string, unknown>, startedAt: was?.startedAt ?? STAMP, updatedAt: STAMP })
        }
        const run = store.workflows.get(workflow)
        const person = { id: FIXTURE_PERSON.id, name: FIXTURE_PERSON.name }
        return {
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          workflow,
          run: run ? { state: run.state, startedBy: person, startedAt: run.startedAt, updatedBy: person, updatedAt: run.updatedAt } : null,
          ...(name === 'get_workflow_state' && run && workflow === 'reverse_engineering' ? { held: heldOf(run.state) } : {}),
          // RPO-13: whether later pushes are checked, from the step report on
          ...(run && workflow === 'reverse_engineering' && (run.state.step === 'report' || run.state.step === 'done') && run.state.mode !== 'prototype' ? { codeDrift: codeDriftOf() } : {}),
          // RPL-4: where the folder of each area of Get started's run is
          ...(name === 'get_workflow_state' && run && workflow === 'get_started' && Array.isArray(run.state.areas)
            ? { held: heldOf({ features: (run.state.areas as Array<{ name: string; document?: string }>).map((a) => ({ name: a.name, featureDocument: a.document ?? docNameOf(a.name) ?? a.name })) }) }
            : {}),
        }
      }
      case 'ask_questions': {
        const made = questionsCardOf(input as never)
        if ('problem' in made) throw new Refusal('invalid_input', `${made.problem} Fix it and call ask_questions again.`)
        if (turn.card) throw new Refusal('forbidden', "You asked your questions in this answer already: a turn asks once. Stop here and wait for the person's answers.")
        turn.card = made.card
        return { asked: made.card.length }
      }
      case 'suggest_spec_change': {
        const doc = documentOf(str('document')!)
        if (!may('document.suggest')) throw new Refusal('forbidden', 'Your role in this project does not allow suggestions.')
        requireRulesRead(turn, skillRuleActionOfKind(doc.kind, deep))
        // SYNC-4: the thread it answers is an open thread of this document (suggestions.ts `checkAnsweredThread`, in the
        // words of mcp/tools/suggest-spec-change.ts)
        const answers = str('answersThread')
        if (answers !== undefined) {
          const thread = threadsOf(doc.id).find((t) => t.id === answers)
          const problem = !thread ? 'is not a comment thread of this document' : thread.status !== 'open' ? 'is a resolved thread: only an open thread can be answered' : null
          if (problem) throw new Refusal('invalid_input', `answersThread: ${problem}. Use the id of an open thread of this document from list_document_comments, or suggest the change without answersThread.`)
        }
        // RPO-1: a link names a repository the project connects
        const unconnected = newUnconnectedNames(str('text') ?? '', repositories.map((r) => r.fullName), doc.markdown)
        if (unconnected) throw new Refusal('invalid_input', `text: ${unconnectedSentence(unconnected)} Nothing was suggested. Name the repository as it is connected, or drop the link.`)
        // KB-4: `at: 'end'` adds blocks after the last one (no quote to anchor)
        if (input.at !== 'end') anchor(doc, input.quote as QuotedPassage, input.kind === 'replace' ? str('text') : undefined)
        const text = str('text') ?? ''
        const exact = (input.quote as QuotedPassage | undefined)?.exact
        // the document as it would be once the suggestion is accepted, near enough to find a place in it
        const accepted = exact !== undefined && doc.markdown.includes(exact) ? doc.markdown.replace(exact, () => (input.kind === 'insert' ? exact + text : text)) : `${doc.markdown}\n\n${text}`
        checkEvidence(input.evidence as NamedEvidence[] | undefined, doc.kind, accepted, doc.markdown)
        checkStates(input.states as NamedRuleState[] | undefined, doc.kind, accepted, doc.markdown)
        checkSources(input.sources as NamedSource[] | undefined, doc.kind, accepted, doc.markdown)
        const id = fixtureId(fixture.folder, 'suggestion', String(turn.index), String(turn.suggestions.length))
        turn.suggestions.push({ id, documentId: doc.id, input, turn: turn.index })
        return { suggestion: { id, status: 'pending', url: `https://app.test/suggestions/${id}` } }
      }
      case 'read_programme_state': {
        // SGN-4.2 (mcp/tools/programme-week.ts), with the platform's own page of the numbers
        const { now, before, waiting } = store.programme!
        const day = SKILL_CHAT_NOW.slice(0, 10)
        return {
          programme: { id: fixture.projectId, key: fixture.key, name: fixture.name, url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/programme` },
          day,
          since: before?.day ?? null,
          projects: now.projects.map((p) => ({ name: p.name, link: programmeHref.projectHref(p.id), now: p.numbers, before: before?.numbers.projects.find((b) => b.id === p.id)?.numbers ?? null })),
          silent: now.silent,
          releases: now.releases.map((r) => ({ name: r.name, link: programmeHref.releaseHref(r.id), date: r.date, ready: r.ready, projects: r.projects })),
          page: weekText({ now, before, ...programmeHref }),
          waiting: waiting && { writtenBy: waiting.writtenBy, day },
        }
      }
      case 'write_programme_week': {
        const { now, before, waiting } = store.programme!
        if (!may('project.manage')) throw new Refusal('forbidden', "Only the programme's Owners and Admins have its weekly page written: put the text in your answer instead.")
        if (waiting?.writtenBy === 'person') throw new Refusal('version_conflict', 'A person changed the page that waits to be sent: it stays as it is.')
        const markdown = str('markdown')!
        const unproven = unprovenSentences(markdown)
        if (unproven.length > 0) throw new Refusal('invalid_input', `Nothing was written. These sentences have neither a number nor a link: ${unproven.join(' | ')}`)
        const names = [...now.projects, ...now.releases, ...(before?.numbers.projects ?? []), ...(before?.numbers.releases ?? [])].map((x) => x.name)
        const unknown = unknownNumbers(markdown, knownNumbers(now, before?.numbers ?? null), [...names, fixture.name])
        if (unknown.length > 0) throw new Refusal('invalid_input', `Nothing was written. These numbers were counted neither now nor on the last page: ${unknown.join(', ')}`)
        store.programme!.waiting = { writtenBy: 'agent', markdown }
        return { day: SKILL_CHAT_NOW.slice(0, 10), url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/programme/weeks/${fixtureId(fixture.folder, 'week')}` }
      }
      case 'list_open_points': {
        // REG-1 (mcp/tools/list-open-points.ts): the points the chats proposed, in the state asked for
        project(str('project'))
        const state = str('state') ?? 'open'
        const key = (p: SkillOpenPoint) => `OP-${p.number}`
        const found = store.points.filter((p) => (str('point') !== undefined ? key(p) === str('point') : (state === 'all' || p.state === state) && (str('kind') === undefined || p.kind === str('kind')))).reverse()
        const base = `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/open-points`
        const points = found.map((p) => ({
          key: key(p),
          url: `${base}/${key(p)}`,
          kind: p.kind,
          state: p.state,
          title: p.title,
          note: p.note,
          assumed: p.assumed,
          howToCheck: p.howToCheck,
          ifWrong: p.ifWrong,
          owner: null,
          dueOn: null,
          rule: p.rule && { id: p.rule.ref, text: p.rule.text, inText: true, documentId: p.rule.documentId, code: [] },
          verdict: null,
          bug: null,
          reliedOnBy: p.reliedOnBy,
          code: p.code.map(({ text: _, ...at }) => at),
          sides: p.sides.map((s) => ({ kind: s.kind, readable: true, says: s.quote, source: s.name, fileId: s.fileId, fileVersion: s.kind === 'knowledge' ? 1 : null, documentId: s.documentId, url: null, section: s.section.join(' > ') || null, date: s.date })),
          decision: p.state === 'decided' || p.state === 'dismissed' ? { decision: p.state === 'decided' ? 'A person decided it.' : null, reason: 'A person said why.', by: 'Olivia Owner', at: STAMP } : null,
          concerns: p.concerns.map((c) => ({ ...c, url: `https://app.test/documents/${c.documentId ?? c.spec}` })),
        }))
        return { project: { id: fixture.projectId, key: fixture.key, name: fixture.name }, points: points.slice(0, SPECS_MCP_LIMITS.openPointsPage), total: points.length, nextCursor: null }
      }
      case 'propose_open_point': {
        // REG-1.2 (mcp/tools/propose-open-point.ts): each side's words looked for as the platform does; the same
        // passages once
        if (!may('document.comment')) throw new Refusal('forbidden', 'Your role in this project does not allow comments.')
        const kind = (str('kind') ?? 'contradiction') as OpenPointKind
        if (kind === 'behaviour' && switches.ruleDecisions === false) throw new Refusal('feature_disabled', RULE_POINTS_OFF)
        if ((kind === 'oddity' || input.reliedOnBy) && switches.oddities === false) throw new Refusal('feature_disabled', ODDITIES_OFF)
        const rule = kind === 'behaviour' ? ruleOfFeature(input.rule as { documentId: string; rule: string }) : null
        const named = (input.sides ?? []) as NamedSide[]
        const refused: RefusedSource[] = []
        const sides = named.flatMap((side, index): SkillOpenPoint['sides'] => {
          // DBR-7: lines of a test, compared with the file
          if (side.test !== undefined) {
            const why = linesRefused({ ...testLinesOf(side.test)!, quote: side.quote })
            if (why) refused.push({ index, ...why })
            return why ? [] : [{ kind: 'code', name: side.test, fileId: null, documentId: null, section: [], quote: side.quote, date: null, passage: passageOf(`code ${side.test}`, side.quote) }]
          }
          const note = side.fileId === undefined ? undefined : allNotes().find((n) => n.id === side.fileId)
          const file = side.fileId === undefined || note ? undefined : messages.flatMap((m) => (m.role === 'person' ? m.attachments : [])).find((a) => a.id === side.fileId)
          const doc = side.documentId === undefined ? undefined : docs().find((d) => d.id === side.documentId)
          const ticket = side.ticket === undefined || switches.ticketComments === false ? undefined : copiedWords(fixture, side.ticket, side.comment)
          const text = note?.markdown ?? file?.text ?? doc?.markdown ?? (ticket && '')
          if (text === undefined || text === null) {
            refused.push({ index, problem: file ? 'no_text' : 'not_found' })
            return []
          }
          const passages = ticket ? ticket.passages : doc ? documentPassages(text) : noteSections(text)
          const found = quoteIndex(passages).find(side.quote, side.section)
          if (typeof found === 'string') {
            refused.push({ index, problem: QUOTE_PROBLEMS[found] })
            return []
          }
          const kind = ticket ? ('ticket' as const) : note ? ('knowledge' as const) : file ? ('attachment' as const) : ('document' as const)
          const id = ticket?.name ?? side.fileId ?? side.documentId!
          const passage = passageOf(`${kind} ${id}`, found.exact, passages.slice(found.passage))
          return [{ kind, name: ticket?.name ?? note?.name ?? file?.name ?? doc!.title, fileId: side.fileId ?? null, documentId: side.documentId ?? null, section: [...found.headingPath], quote: found.exact, date: side.date ?? ticket?.day ?? null, passage }]
        })
        if (refused.length > 0) throw new Refusal('source_refused', sidesRefusedText(named, refused))
        const concerns = ((input.concerns ?? []) as Array<{ spec?: string; documentId?: string; place?: string }>).map((c) => {
          if (c.spec !== undefined) {
            const spec = specOf(c.spec)
            if (!spec) throw new Refusal('not_found', `concerns: this project has no spec ${c.spec}.`)
            return { title: spec.title, spec: spec.slug, documentId: null, place: null }
          }
          const d = documentOf(c.documentId!)
          if (c.place !== undefined && !resolveSourceAnchor(c.place, sourceAnchorsOf(d.markdown, d.kind))) throw new Refusal('source_refused', `Nothing was written: a place in concerns was refused.`)
          return { title: d.title, spec: d.spec?.slug ?? null, documentId: d.id, place: c.place ?? null }
        })
        // IMP-7 (specs/open-points/oddities.ts): the lines of an oddity, compared with their file
        const places = (input.code ?? []) as NamedLines[]
        const wrong = places.flatMap((c, index) => {
          const why = linesRefused(c)
          return why ? [{ index, ...why }] : []
        })
        if (wrong.length > 0) throw new Refusal('source_refused', `${placesRefusedText(places, wrong)}\nRead the file again and copy the lines as they are, or leave the place out; then call again.`)
        const code = places.map((c) => {
          const repository = connectedNamed(c.repository ?? repositories[0]!.fullName).fullName
          const lineTo = c.lineTo ?? c.lineFrom
          return { repository, path: c.path, lineFrom: c.lineFrom, lineTo, text: codeLinesOf(repositoryFileText(fixture, repository, c.path)!).slice(c.lineFrom - 1, lineTo).join('\n') }
        })
        const url = (n: number) => `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/open-points/OP-${n}`
        const sameTitle = (p: SkillOpenPoint) => openQuestionKey(p.title) === openQuestionKey(String(input.title))
        // REG-4: an assumption is the same when it asks the same question; IMP-7: an oddity also when it is in the same lines
        const there = store.points.findLast((p) => p.kind === kind && (kind === 'assumption' ? sameTitle(p) : kind === 'oddity' ? sameTitle(p) || p.code.some((x) => code.some((y) => isSamePlace(x, y))) : rule ? p.rule!.documentId === rule.documentId && p.rule!.ref === rule.ref && p.rule!.key === rule.key : samePassages(sides.map((s) => s.passage), p.sides.map((s) => s.passage))))
        if (there) return { result: 'exists', key: `OP-${there.number}`, url: url(there.number), state: there.state }
        const number = store.points.length + 1
        store.points.push({ number, kind, state: 'proposed', title: String(input.title), note: str('note') ?? null, assumed: str('assumed') ?? null, howToCheck: str('howToCheck') ?? null, ifWrong: str('ifWrong') ?? null, sides, concerns, rule, reliedOnBy: str('reliedOnBy') ?? null, code })
        return { result: 'proposed', key: `OP-${number}`, url: url(number), state: 'proposed' }
      }
      case 'read_demand_section': {
        // SCP-1 (mcp/tools/demands.ts): the next section nobody read, with the tool's own text
        const list = demandListOf(str('list'))
        const at = str('section') === undefined ? list.sections.find((s) => !s.isRead) : list.sections.find((s) => s.id === str('section'))
        const about = { id: list.id, name: list.name, kind: list.kind, edition: 1 }
        const progress = demandProgressOf(list)
        if (!at) return { list: about, section: null, progress }
        return { list: about, section: sectionAnswer({ listId: list.id, id: at.id, position: at.position, found: at.found.length }, at.source, missedIn(at), progress).section, progress }
      }
      case 'propose_demands': {
        // SCP-1: what is named is looked for in the section, as the platform does
        const list = demandListOf(str('list'))
        const at = list.sections.find((s) => s.id === str('section'))
        if (!at) throw new Refusal('not_found', `The section ${str('section')} is not one of this list, or of an earlier version of its source.`)
        if (!may('document.edit')) throw new Refusal('forbidden', DEMANDS_FORBIDDEN)
        const named = namedDemands(input.demands as Parameters<typeof namedDemands>[0], at.source)
        const known = named.filter((d) => d !== null)
        const { results, added } = matchFound(at.source, at.found, known, at.position, DEMAND_LIMITS.perList - list.sections.reduce((n, s) => n + s.found.length, 0))
        at.found.push(...added.map((d) => ({ id: d.id, number: d.number, numberKey: d.number_key, body: d.body, textKey: d.text_key, position: d.position, kind: d.kind, clause: d.clause })))
        at.isRead ||= known.length === named.length && results.every((r) => r.result === 'added' || r.result === 'exists')
        const { result } = proposedAnswer(named, results, at.source, missedIn(at), demandProgressOf(list))
        list.proposed += named.length
        list.refused += result.refused.length
        return result
      }
      case 'list_demands': {
        // SCP-1: the demands a person accepted, a page at a time, with the tool's own answer
        const list = store.demands
        const kind = str('kind') as DemandListKind | undefined
        if (str('list') === undefined && kind && list?.kind !== kind) throw new Refusal('not_found', noListOf(kind, false))
        if (!list || (str('list') !== undefined && str('list') !== list.id && str('list') !== list.name)) throw new Refusal('not_found', NO_DEMAND_LISTS)
        const words = (str('query') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        const listed = list.isAccepted ? list.sections.flatMap((s) => s.found) : []
        const requirementsOfDemand = (id: string) =>
          list.links.filter((l) => l.demand === id).map((l) => ({ id: l.place, documentId: l.document, documentKind: 'requirements' as const, title: documentOf(l.document).title, specSlug: null, documentName: null, anchor: l.place, text: l.text, status: 'proposed' as const, reason: l.reason, source: 'agent' as const, quote: l.quote, isGone: false }))
        const wanted = listed.filter((d) => (input.requirement === 'none' ? requirementsOfDemand(d.id).length === 0 : input.requirement === 'proposed' ? requirementsOfDemand(d.id).length > 0 : input.requirement !== 'linked') && words.every((w) => `${d.number} ${d.body} ${d.clause.deliverable ?? ''}`.toLowerCase().includes(w)))
        const from = Number(str('cursor') ?? 0)
        const to = from + SPECS_MCP_LIMITS.demandsRead
        const counts = { listed: listed.length, waiting: 0, open: listed.length, met: 0, partly_met: 0, refused: 0, not_a_demand: 0, linked: 0, proposed: list.links.length }
        const items = wanted.slice(from, to).map((d) => ({ id: d.id, number: d.number, text: d.body, kind: d.kind as DemandKind, state: 'open' as const, reason: '', dueOn: d.clause.dueOn, clause: list.kind === 'contract' ? { ...d.clause, delivery: 'not_started' as const, work: { total: 0, done: 0 }, accepted: null } : null, requirements: requirementsOfDemand(d.id) }))
        return demandsAnswer({ id: list.id, name: list.name, kind: list.kind, edition: 1, counts }, { items, total: wanted.length, nextCursor: to < wanted.length ? String(to) : null }, `https://app.test/demands?list=${list.id}`, { query: str('query'), progress: { ...demandProgressOf(list), waiting: list.isAccepted ? 0 : demandProgressOf(list).waiting } }).result
      }
      case 'propose_demand_links': {
        // SCP-1: each place is looked up in its document, as specs/demands/links.ts does
        const list = store.demands
        if (!list || str('list') !== list.id) throw new Refusal('not_found', `The list ${str('list')} was not found in this chat's project.`)
        if (!may('document.edit')) throw new Refusal('forbidden', DEMANDS_FORBIDDEN)
        const known = new Set(list.isAccepted ? list.sections.flatMap((s) => s.found.map((d) => d.id)) : [])
        const places = new Map<string, string[]>()
        const results = (input.links as Array<Omit<SkillDemandLink, 'quote'> & { quote?: string }>).map((l): LinkResult => {
          if (!known.has(l.demand)) return { result: 'refused', problem: 'demand_not_found' }
          const doc = docs().find((d) => d.id === l.document)
          if (!doc || (doc.kind !== 'requirements' && doc.kind !== 'bugfix' && doc.kind !== 'feature')) return { result: 'refused', problem: 'document_not_found' }
          const all = requirementsOf(doc.markdown, doc.kind)
          const place = resolveSourceAnchor(l.place, all)
          if (!place) {
            places.set(doc.id, all.map((a) => a.id))
            return { result: 'refused', problem: 'place_not_found' }
          }
          if (list.links.some((o) => o.demand === l.demand && o.document === l.document && o.place === place.id)) return { result: 'exists', problem: null }
          const sentence = sentenceOf(doc.markdown, doc.kind, place, l.quote)
          if ('problem' in sentence) return { result: 'refused', problem: sentence.problem }
          list.links.push({ demand: l.demand, document: l.document, place: place.id, text: place.text, reason: l.reason, quote: sentence.quote })
          return { result: 'added', problem: null }
        })
        return linksAnswer(results, places, list.links.length, `https://app.test/demands?list=${list.id}`).result
      }
      case 'list_topics': {
        // SCP-12 (mcp/tools/topics.ts): the product's topics with the passages of the fixture's documents, by the same functions
        const kept = store.topics
        const systems = kept?.isChosen || !Array.isArray(input.systems) ? (kept?.systems ?? []) : (input.systems as QualitySystem[])
        if (systems.length === 0) throw new Refusal('invalid_input', NO_SYSTEMS)
        const answer = topicsAnswer({ systems, isChosen: kept?.isChosen === true, ...topicsWithPassages(KNOWN_TOPICS, systems, kept?.excluded ?? new Map(), topicDocuments()), unread: 0 }, str('cursor'), topicsUrl)
        if (!answer) throw new Refusal('invalid_input', 'cursor: these topics changed meanwhile. Start again without a cursor.')
        return answer.result
      }
      case 'record_topics': {
        if (!may('document.edit')) throw new Refusal('forbidden', TOPICS_FORBIDDEN)
        const kept = (store.topics ??= skillTopics())
        if (!kept.isChosen && Array.isArray(input.systems)) kept.systems = input.systems as QualitySystem[]
        if (kept.systems.length === 0) throw new Refusal('invalid_input', NO_SYSTEMS)
        const found = (input.topics as Array<{ topic: string; state: FoundTopic['finding']; note?: string; proofs?: Array<{ document: string; quote: string }> }>).map(
          (t): FoundTopic => ({ topic: t.topic, finding: t.state, note: t.note, proofs: t.proofs?.map((p) => ({ documentId: p.document, quote: p.quote })) }),
        )
        const { problems, counts, taken } = judgeTopics(found, { known: KNOWN_TOPICS, systems: kept.systems, excluded: new Set(kept.excluded.keys()), documents: topicDocuments() })
        for (const t of taken) kept.found.set(t.topic, t)
        return recordedAnswer(found, { problems, counts, left: topicsLeft(KNOWN_TOPICS, kept.systems, new Set([...kept.found.keys(), ...kept.excluded.keys()])) }, topicsUrl).result
      }
      case 'list_quality_questions': {
        // SCP-5 (mcp/tools/list-quality-questions.ts): the product's catalogue, as no organisation changed it
        if (str('project') !== fixture.key && str('project') !== fixture.projectId) throw new Refusal('not_found', `The project ${str('project')} was not found, or you cannot open it.`)
        const doc = str('document') === undefined ? null : qualityDocumentOf(str('document')!)
        const system = input.system as QualitySystem
        const entries = organisationCatalogue([])
        const { entries: asked, leftOut } = questionsFor(entries, system, 'en')
        const says = doc ? qualityTargetsOf(doc.markdown) : null
        const named = (names: readonly { name: string }[]) => new Set(names.map((n) => qualityEntryNamed(entries, n.name)?.id))
        const targets = named(says?.targets ?? [])
        const excluded = named(says?.notRelevant ?? [])
        const questions = asked.map((e) => ({
          id: e.id,
          topic: e.topic,
          name: e.name.en!,
          question: e.question,
          sentence: e.sentence.en!,
          blanks: e.blanks.map((b) => ({ id: b.id, label: b.label, kind: b.kind, ...(b.min !== undefined ? { min: b.min } : {}), ...(b.max !== undefined ? { max: b.max } : {}), example: exampleOfBlank(b, 'en') })),
          usual: usualFor(e, system).map((u) => ({ text: u.text, source: u.source.title, url: u.source.url })),
          proof: e.proof,
          inDocument: targets.has(e.id) ? 'target' : excluded.has(e.id) ? 'not_relevant' : null,
        }))
        return {
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          system,
          language: 'en',
          questions,
          omitted: leftOut,
          ...(doc && says ? { document: { id: doc.id, system: says.system, targets: says.targets.map((t) => ({ id: t.criterionId, name: t.name, text: t.text, measuredBy: t.measuredBy })), notRelevant: says.notRelevant.map((n) => ({ name: n.name, reason: n.reason })) } } : {}),
        }
      }
      case 'suggest_quality_targets': {
        // SCP-5 (mcp/tools/suggest-quality-targets.ts): the answers checked, then the section as the editor writes it
        const doc = qualityDocumentOf(str('document')!)
        if (!may('document.suggest')) throw new Refusal('forbidden', 'Your role in this project does not allow suggestions.')
        requireRulesRead(turn, skillRuleActionOfKind(doc.kind, deep))
        const names = QUALITY_SYSTEM_NAMES[input.system as QualitySystem]
        const answered = answerQuestions(organisationCatalogue([]), {
          language: 'en',
          called: str('called') ?? names.called.en,
          targets: (input.targets as Array<{ question: string; answers: Record<string, string>; measuredBy?: string }>).map((t) => ({ entry: t.question, answers: t.answers, measuredBy: t.measuredBy ?? null })),
          notRelevant: (input.notRelevant as Array<{ question: string; reason: string }>).map((n) => ({ entry: n.question, reason: n.reason })),
        })
        if (answered.issues.length > 0) throw new Refusal('invalid_input', `Nothing was suggested. ${answered.issues.map(qualityIssueText).join('; ')}.`)
        if (turns.some((t) => t.suggestions.some((s) => s.documentId === doc.id && (s.input.targets as unknown[] | undefined)?.length))) throw new Refusal('needs_person', QUALITY_WAITING)
        const kind = doc.kind as 'requirements' | 'product'
        const made = qualitySection(specSchema(kind).nodeFromJSON(parseSpecMarkdown(doc.markdown, kind).doc), kind, { language: 'en', system: names.name.en, targets: answered.targets, notRelevant: answered.notRelevant })
        if ('pending' in made) throw new Refusal('needs_person', QUALITY_WAITING)
        const id = fixtureId(fixture.folder, 'suggestion', String(turn.index), String(turn.suggestions.length))
        turn.suggestions.push({ id, documentId: doc.id, input: { ...input, text: made.places.map((x) => x.markdown).join('\n') }, turn: turn.index })
        return {
          suggestions: [{ id, status: 'pending', url: `https://app.test/suggestions/${id}` }],
          criteria: answered.targets.map((t, i) => ({ id: made.criterionIds[i]!, text: t.text, measuredBy: t.measuredBy ?? null })),
        }
      }
      case 'list_measurements': {
        // IMP-8 (mcp/tools/list-measurements.ts): what the project's imports came to
        if (str('project') !== fixture.key && str('project') !== fixture.projectId) throw new Refusal('not_found', `The project ${str('project')} was not found, or you cannot open it.`)
        return {
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          url: 'https://app.test/measurements',
          measurements: (store.measured ?? []).map((series) => measuredEntry({ series, change: null, places: [] })),
          omitted: 0,
          ...(input.system === undefined ? {} : { toMeasure: whatToMeasure(input.system as QualitySystem) }),
        }
      }
      case 'suggest_measured_targets': {
        // IMP-8 (mcp/tools/suggest-measured-targets.ts): the sentences of the server, then the section as the editor writes it
        const doc = documentOf(str('document')!)
        if (!may('document.suggest')) throw new Refusal('forbidden', 'Your role in this project does not allow suggestions.')
        if (doc.kind !== 'requirements') throw new Refusal('invalid_input', MEASURED_TARGETS_NOT_REQUIREMENTS)
        const measured = store.measured ?? []
        const asked = input.targets as Array<{ measurement: string; margin: number; what?: string; measuredBy?: string }>
        const { targets, refused } = writeTargets({ language: 'en', called: str('called'), targets: asked, measured: (key) => measured.find((m) => m.key === key), around: measured })
        if (refused.length > 0) throw new Refusal('invalid_input', `Nothing was suggested. ${refused.map((r) => `${asked[r.index]!.measurement}: ${MEASURED_TARGET_PROBLEM_WORDS[r.problem]}${r.detail ? ` (${r.detail})` : ''}`).join('; ')}.`)
        requireRulesRead(turn, 'requirements.write')
        if (turns.some((t) => t.suggestions.some((s) => s.documentId === doc.id && (s.input.targets as unknown[] | undefined)?.length))) throw new Refusal('needs_person', QUALITY_WAITING)
        const made = qualitySection(specSchema('requirements').nodeFromJSON(parseSpecMarkdown(doc.markdown, 'requirements').doc), 'requirements', { language: 'en', system: null, targets, notRelevant: [] })
        if ('pending' in made) throw new Refusal('needs_person', QUALITY_WAITING)
        const id = fixtureId(fixture.folder, 'suggestion', String(turn.index), String(turn.suggestions.length))
        turn.suggestions.push({ id, documentId: doc.id, input: { ...input, text: made.places.map((x) => x.markdown).join('\n') }, turn: turn.index })
        return { suggestion: { id, status: 'pending', url: `https://app.test/suggestions/${id}` }, criteria: targets.map((t, i) => ({ id: made.criterionIds[i]!, measurement: t.series.name, text: t.text })) }
      }
      case 'suggest_from_copy': {
        // SCP-10 (mcp/tools/suggest-from-copy.ts): the comparison, the marks and the answer are the tool's own
        const doc = documentOf(str('document')!)
        const copy = documentOf(str('copy')!)
        if (!may('document.suggest')) throw new Refusal('forbidden', 'Your role in this project does not allow suggestions.')
        const variants = store.variants ?? []
        let named: ReturnType<typeof variantNamed>
        try {
          named = variantNamed(variants, str('variant')!)
        } catch (err) {
          if (err instanceof McpToolFailure) throw new Refusal(err.code, err.message)
          throw err
        }
        const code = named.codes[0]!
        const asked = (input.suggest ?? []) as Array<{ id: string; names?: string[] }>
        const what = { variants, code, kind: doc.kind, copy: copy.markdown, names: new Map(asked.flatMap((d) => (d.names ? [[d.id, d.names] as const] : []))) }
        const suggestions: Parameters<typeof copyAnswer>[0]['suggestions'] = []
        const not: SuggestedDifferences['not'] = []
        if (asked.length > 0) {
          requireRulesRead(turn, skillRuleActionOfKind(doc.kind, deep))
          const before = turns.flatMap((t) => t.suggestions).flatMap((s) => (s.documentId === doc.id && Array.isArray(s.input.differences) ? (s.input.differences as string[]) : []))
          const left = new Set(asked.map((d) => d.id))
          while (left.size > 0) {
            const [first = ''] = left
            const { tr } = EditorState.create({ doc: specSchema(doc.kind).nodeFromJSON(parseSpecMarkdown(doc.markdown, doc.kind).doc) })
            const rules = variantRules(tr.doc, doc.kind)!
            const group = before.includes(first) ? 'waiting' : copyGroup(rules, what, first, left)
            if (typeof group === 'string' || !writeCopyDifferences(tr, doc.kind, rules, group, { language: 'en' })) {
              left.delete(first)
              not.push({ difference: first, why: typeof group === 'string' ? group : 'blocked' })
              continue
            }
            const differences = group.map((d) => d.id)
            for (const d of differences) left.delete(d)
            const id = fixtureId(fixture.folder, 'suggestion', String(turn.index), String(turn.suggestions.length))
            turn.suggestions.push({ id, documentId: doc.id, input: { ...input, differences, text: variantRules(tr.doc, doc.kind)!.markdown }, turn: turn.index })
            suggestions.push({ id, status: 'pending', url: `https://app.test/suggestions/${id}`, differences, writes: group.map((d) => writtenOf(d, code, what.names.get(d.id))) })
          }
        }
        return copyAnswer({ document: doc.id, variant: { code, name: named.name }, found: copyDifferences(doc.markdown, what), asked: asked.length > 0, suggestions, not }).result
      }
      case 'propose_goal_links': {
        // SCP-14 (mcp/tools/goal-links.ts): the goals and the requirements are read from the documents, as specs/goals/agent.ts does
        if (!may('document.edit')) throw new Refusal('forbidden', GOALS_FORBIDDEN)
        const goals = writtenGoals()
        if (goals.length === 0) throw new Refusal('not_found', NO_GOALS)
        const kept = (store.goalLinks ??= [])
        const specs = docs().filter((d) => d.kind === 'requirements')
        const placesOf = (d: { markdown: string }) => sourceAnchorsOf(d.markdown, 'requirements').filter((a) => a.kind === 'requirement')
        const asked = input.links as Array<Omit<SkillGoalLink, 'state'>> | undefined
        const missed = new Map<string, string[]>()
        const results = asked?.map((l): ProposedResult => {
          if (!goals.some((g) => g.number === l.goal)) return 'goal_not_found'
          const spec = specs.find((d) => d.id === l.document)
          if (!spec) return 'document_not_found'
          const places = placesOf(spec)
          const place = resolveSourceAnchor(l.place, places)
          if (!place || isAmbiguousAnchor(l.place, place)) {
            missed.set(spec.id, places.map(exactAnchorId))
            return place ? 'place_repeated' : 'place_not_found'
          }
          const same = kept.find((k) => k.document === spec.id && k.place === place.id && k.goal === l.goal)
          if (same) return same.state === 'declined' ? 'declined' : 'exists'
          if (kept.filter((k) => k.document === spec.id && k.place === place.id && k.state !== 'declined').length >= GOALS_LIMITS.perRequirement) return 'full'
          kept.push({ document: spec.id, place: place.id, goal: l.goal, state: 'proposed', reason: l.reason })
          return 'proposed'
        })
        const all = specs.flatMap((d) => placesOf(d).map((a) => ({ a, d, key: `${d.id}|${a.id}`, links: kept.filter((k) => k.document === d.id && k.place === a.id) })))
        const without = all.filter((r) => r.links.every((l) => l.state === 'declined'))
        const cursor = str('cursor')
        const from = cursor === undefined ? 0 : all.findIndex((r) => r.key === cursor)
        if (from < 0) throw new Refusal('invalid_input', 'cursor: the requirements changed since. Call without cursor, from the first one again.')
        const isListed = !asked || cursor !== undefined
        const open = isListed ? all.slice(from).filter((r) => without.includes(r)) : []
        const requirements = open.slice(0, SPECS_MCP_LIMITS.goalRequirements).map(({ a, d, links }) => ({ documentId: d.id, specTitle: d.spec!.title, place: exactAnchorId(a), title: a.text, text: d.markdown.split('\n').slice(a.line - 1, a.endLine).join('\n').trim(), declined: links.map((l) => l.goal) }))
        const now = { goals: goals.map((g) => ({ id: fixtureId(fixture.folder, 'goal', String(g.number)), number: g.number, words: g.words, documentId: g.documentId, isGone: false })), requirements, without: without.length, total: all.length, waiting: all.filter((r) => r.links.some((l) => l.state === 'proposed')).length, nextCursor: open[SPECS_MCP_LIMITS.goalRequirements]?.key ?? null }
        return goalLinksAnswer(now, !asked && cursor === undefined, results ? { results, places: missed } : null, 'https://app.test/goals').result
      }
      case 'propose_wireframe': {
        // UX-1: as the tool checks it (mcp/tools/propose-wireframe.ts): the person may edit the document, the rules were
        // read, the page is self-contained; a change is the next version of a wireframe this chat proposed
        const doc = documentOf(str('document')!)
        if (!may('document.edit')) throw new Refusal('forbidden', 'Only people who may edit this document add a wireframe to it: describe the screens and their states in your answer instead.')
        requireRulesRead(turn, skillRuleActionOfKind(doc.kind, false))
        try {
          checkWireframeHtml(str('html')!)
        } catch (err) {
          if (err instanceof McpToolFailure) throw new Refusal(err.code, err.message)
          throw err
        }
        const all = turns.flatMap((t) => t.wireframes)
        const ref = str('wireframe')
        const earlier = ref ? all.find((w) => w.attachment === ref && w.documentId === doc.id) : undefined
        if (ref && !earlier) throw new Refusal('not_found', `wireframe: ${ref} is not a wireframe of this document; leave it out to propose a new one.`)
        const quote = input.quote as QuotedPassage | undefined
        if (!earlier) anchor(doc, quote!)
        const wireframe = earlier?.wireframe ?? fixtureId(fixture.folder, 'wireframe', String(turn.index), String(turn.wireframes.length))
        const version = earlier ? Math.max(...all.filter((w) => w.wireframe === wireframe).map((w) => w.version)) + 1 : 1
        const attachment = version === 1 ? wireframe : fixtureId(fixture.folder, 'wireframe', wireframe, String(version))
        turn.wireframes.push({ wireframe, version, attachment, documentId: doc.id, label: str('label')!, html: str('html')!, quote: earlier ? null : (quote?.exact ?? null), turn: turn.index })
        const id = fixtureId(fixture.folder, 'suggestion', String(turn.index), String(turn.suggestions.length))
        turn.suggestions.push({ id, documentId: doc.id, input, turn: turn.index })
        return { wireframe: { id: wireframe, version, attachment: { id: attachment, url: `/api/v1/orgs/${fixtureId(fixture.folder, 'org')}/attachments/${attachment}` } }, suggestion: { id, status: 'pending', url: `https://app.test/suggestions/${id}` } }
      }
      case 'propose_drawing': {
        // KNW-5 (mcp/tools/drawings.ts): a page of its own, checked as the tool does; with `drawing` the next version of one of this chat
        if (switches.drawings === false) throw new Refusal('feature_disabled', DRAWINGS_OFF)
        const all = drawings()
        const ref = str('drawing')
        const before = ref ? all.findLast((d) => d.id === ref) : undefined
        if (ref && !before) throw new Refusal('not_found', 'The drawing or the document was not found in this project, or the person cannot open it.')
        if (!ref && (!str('kind') || !str('title'))) throw new Refusal('invalid_input', 'A new one needs its kind (clickable or slides) and a title.')
        if (!may('document.edit')) throw new Refusal('forbidden', DRAWINGS_FORBIDDEN)
        if (before && input.version !== before.version) throw new Refusal('version_conflict', 'There is a newer version: read it with read_drawing, and make your change on that one.')
        const kind = before?.kind ?? (str('kind') as SkillDrawing['kind'])
        const [documentId, requirement] = before ? [before.documentId, before.requirement] : [str('document') ?? null, str('requirement') ?? null]
        const doc = documentId ? documentOf(documentId) : null
        const criteria = doc ? drawnText(doc.kind, doc.markdown, requirement).criteria.map((c) => c.id) : []
        const { marks, slides } = asRefusal(() => drawnPage(kind, str('html')!))
        const missing = asRefusal(() => missingIn({ kind, requirement }, criteria, marks))
        const id = before?.id ?? fixtureId(fixture.folder, 'drawing', String(turn.index), String(turn.drawings.length))
        const made: SkillDrawing = { id, version: (before?.version ?? 0) + 1, kind, title: before?.title ?? str('title')!, documentId, requirement, html: str('html')!, note: str('note') ?? '' }
        turn.drawings.push(made)
        return { drawing: { id, kind, title: made.title, version: made.version, url: drawingUrl(id) }, marked: marks, missing, slides }
      }
      case 'comment_on_document': {
        const doc = documentOf(str('document')!)
        if (!may('document.comment')) throw new Refusal('forbidden', 'Your role in this project does not allow comments.')
        let passage: { text: string; block: string } | null = null
        if (input.quote) {
          anchor(doc, input.quote as QuotedPassage)
          passage = foundPassage(doc.markdown, input.quote as QuotedPassage)
        }
        const kind = (str('kind') as FindingKind | undefined) ?? kindOfLabel(str('body')!)
        const body = str('kind') ? withoutLabel(str('body')!, kind!) : str('body')!
        if (input.offer && !passage) throw new Refusal('invalid_input', 'offer: needs a passage to change: this comment is on the whole document')
        if (input.other) checkOther(input.other as Record<string, unknown>)
        // GRN-4.1 (SYNC-2.2: and the disagreements of Requirements and design in step): the no-duplicate rule, as
        // comment_on_document applies it (comments.ts `sameOpenThread`); RVW-3: and what a person called not a problem,
        // of the same kind in the same paragraph (comment-kinds.ts `dismissedThatSays`; the texts of a fixture stay the same)
        const same = threadsOf(doc.id)
          .filter((t) => t.status === 'open' || (t.notAProblem !== null && kind !== 'differs'))
          .find((t) => sameFinding({ quote: passage?.text ?? null, block: passage?.block ?? null, body, kind }, { quote: t.quote === null ? null : markdownTextLevels(t.quote)[2], bodies: [t.body, ...t.replies.map((r) => r.body)], kind: t.kind }))
        if (same) return { thread: { id: same.id, url: `https://app.test/threads/${same.id}` }, existing: true, ...(same.status === 'resolved' ? { notAProblem: same.notAProblem! } : {}) }
        // SYNC-2.1: numbered in the store too, so that the threads of two chats on it never share an id
        const id = fixtureId(fixture.folder, 'comment', generation, String(turn.index), String(turn.comments.length), String(store.threads.length))
        turn.comments.push({ id, documentId: doc.id, input, turn: turn.index, quote: passage?.text ?? null, kind, body })
        store.threads.push({ id, documentId: doc.id, quote: passage?.text ?? null, body, status: 'open', kind, notAProblem: null })
        return { thread: { id, url: `https://app.test/threads/${id}` } }
      }
      case 'propose_summary': {
        // PGE-7 (mcp/tools/propose-summary.ts): of the whole product; the facts, or the statements held against the fixture's files
        if (str('folder') !== undefined || str('spec') !== undefined) return NOT_SIMULATED
        if (str('summary') !== undefined) throw new Refusal('not_found', `summary: ${str('summary')} is no one-page summary of this project. Leave it out to make one.`)
        if (!may('spec.create')) throw new Refusal('forbidden', "The person's role in this project does not allow them to create specs or project documents, so you cannot propose it. Tell them so in your answer.")
        const sums: SummarisedProject = { name: fixture.name, key: fixture.key, base: `/o/${fixture.org.slug}/specs/${fixture.key}`, language: fixture.language, docs: docs(), notes: allNotes(), phases: fixture.phases, points: store.points }
        if (!input.statements) return { facts: fixtureFacts(sums), words: null, proposal: null, suggestions: [], undecided: [] }
        const made = fixtureSummary(sums, input.statements as Parameters<typeof fixtureSummary>[1])
        if (made.problems.length > 0) throw new Refusal('invalid_input', summaryProblems(made.problems))
        return { facts: null, words: made.words, ...(propose(turn, 'propose_summary', { ...input, title: made.title, markdown: made.markdown }, 'document') as object), suggestions: [], undecided: made.undecided }
      }
      case 'propose_document': {
        const sections = agentChatDocumentSections(str('markdown')!)
        if (sections.length > SPECS_MCP_LIMITS.proposalSections) throw new Refusal('invalid_input', `The Markdown has ${sections.length} top-level sections; at most ${SPECS_MCP_LIMITS.proposalSections}.`)
        const type = str('type')!
        const title = str('title')!
        if (input.change) return proposeChange(turn, input)
        if (type === 'note') {
          const problem = knowledgeNameProblem(title)
          if (problem) throw new Refusal('invalid_input', `title: a note's title is its name, which ${problem}.`)
          if (!str('markdown')!.trim()) throw new Refusal('invalid_input', 'markdown: a note needs its text.')
          if (!switches.knowledge) throw new Refusal('forbidden', 'Knowledge files are turned off for this organisation.')
          if (!mayManageKnowledge()) throw new Refusal('forbidden', "The person's role in this project does not allow them to add knowledge files, so you cannot propose a note. Tell them so in your answer.")
          if (allNotes().some((n) => n.name === title)) throw new Refusal('invalid_input', `title: the project has a knowledge file or note named "${title}". Choose another title.`)
          // KB-4: its links to work items proposed in this answer (propose.ts)
          const earlier = turn.proposals.map((p) => ({ id: p.id, kind: p.tool === 'propose_work_items' ? 'work_items' : p.tool, ...(p.tool === 'propose_work_items' ? { items: (p.input.items as unknown[]).length } : {}) }))
          const links = agentChatProposalLinkProblem(str('markdown')!, earlier)
          if (links) throw new Refusal('invalid_input', links)
        } else {
          if (!may('spec.create')) throw new Refusal('forbidden', "The person's role in this project does not allow them to create specs or project documents, so you cannot propose it. Tell them so in your answer.")
          if (codeRunOfChat() === 'prototype') {
            if (type === 'feature' || type === 'system_design') throw new Refusal('invalid_input', PROTOTYPE_NOT_LIVE)
            try {
              refuseKeysOfPrototype(`${title}\n${str('summary')}\n${str('markdown')}`)
            } catch (err) {
              throw new Refusal('secret_found', (err as Error).message)
            }
          }
          if (type === 'spec') {
            const slug = slugifySpecName(title)
            if (!SPEC_NAME_REGEX.test(slug)) throw new Refusal('invalid_input', 'title: a spec needs a title with letters or digits.')
            if (docs().some((d) => d.spec?.slug === slug)) throw new Refusal('invalid_input', `title: the project has a spec named "${slug}". Choose another title.`)
            // DPH-7 (specs/one-page/agent.ts)
            const page = switches.fullDepth ? [...docs().filter((d) => d.kind === 'feature').map((d) => d.title), ...turns.flatMap((t) => t.proposals.flatMap((p) => (p.tool === 'propose_document' && p.input.type === 'feature' ? [String(p.input.title)] : [])))].find((t) => titleKey(t) === titleKey(title)) : undefined
            if (page) throw new Refusal('invalid_input', `title: "${page}" is the page of a feature, and a feature has one page.`)
            if (input.parent !== undefined) {
              if (!switches.fullDepth) throw new Refusal('invalid_input', 'parent: only a feature document goes under another feature.')
              const changed = docs().find((d) => d.kind === 'feature' && d.name === input.parent)
              if (!changed) throw new Refusal('invalid_input', `parent: the project has no feature named "${String(input.parent)}".`)
            }
          } else {
            const docName = str('name') ?? docNameOf(title)
            if (!docName) throw new Refusal('invalid_input', 'name: give the file name (lower-case letters, digits and dashes): the title has none to make it from.')
            // GRN-1.2: a feature's name is unique among the project's features only (propose.ts)
            if (type === 'feature' && docs().some((d) => d.kind === 'feature' && d.name === docName)) throw new Refusal('invalid_input', nameTaken('feature', docName, false))
            if (type !== 'feature' && docs().some((d) => !d.spec && d.name === docName)) throw new Refusal('invalid_input', nameTaken('document', docName, false))
            // BRN-1.2: a feature goes under another feature, by name
            if (input.parent !== undefined && type !== 'feature') throw new Refusal('invalid_input', 'parent: only a feature document goes under another feature.')
            if (input.parent === docName) throw new Refusal('invalid_input', 'parent: a feature cannot go under itself.')
          }
        }
        requireRulesRead(turn, DOCUMENT_TYPE_RULES[type] ?? skillRuleActionOfKind(type, deep))
        if (type === 'note' && input.evidence) throw new Refusal('invalid_input', 'evidence: a note has none. Name the files in its text.')
        const twice = type === 'feature' ? repeatedRuleIds(str('markdown')!) : []
        if (twice.length > 0) throw new Refusal('invalid_input', `markdown: ${twice.join(', ')} ${twice.length === 1 ? 'is the id' : 'are the ids'} of more than one rule. Give each rule an id of its own.`)
        checkEvidence(input.evidence as NamedEvidence[] | undefined, type === 'spec' ? firstDocumentKind(input as Parameters<typeof firstDocumentKind>[0]) : type, str('markdown')!)
        checkStates(input.states as NamedRuleState[] | undefined, type, str('markdown')!)
        if (type === 'feature' && !input.evidence && !input.states && !input.sources && (options.recoveryArea || codeRunOfChat() === 'code')) {
          const refusal = noEvidenceAtAll(str('markdown')!)
          if (refusal) throw new Refusal('invalid_input', refusal)
        }
        if (type === 'note' && input.sources) throw new Refusal('invalid_input', 'sources: a note has none. Leave them out, and say in the note where its facts come from.')
        checkSources(input.sources as NamedSource[] | undefined, type === 'spec' ? firstDocumentKind(input as Parameters<typeof firstDocumentKind>[0]) : type, str('markdown')!)
        if (options.recoveryArea) keepInRun(options.recoveryArea, input)
        return propose(turn, 'propose_document', input, 'document')
      }
      // GRN-5.1: a feature document renamed, moved in the feature tree or deleted, checked as propose.ts does (another
      // target is accepted without being simulated)
      case 'propose_rename':
      case 'propose_delete': {
        const target = str('document') !== undefined ? featureDocument(str('document')!) : null
        if (!target) return NOT_SIMULATED
        const action: SpecsAction = name === 'propose_rename' ? 'document.edit' : 'spec.delete'
        if (!may(action)) throw new Refusal('forbidden', `The person's role in this project does not allow them to ${action === 'document.edit' ? 'rename specs or documents' : 'delete specs or documents (a project Admin or Owner may)'}, so you cannot propose it. Tell them so in your answer.`)
        return propose(turn, name, input, name === 'propose_rename' ? 'rename' : 'delete')
      }
      case 'propose_move': {
        if (str('feature') === undefined) return NOT_SIMULATED
        const notFound = (what: string) => new Refusal('not_found', `${what} was not found in the project of this chat, or you cannot open it.`)
        const target = featureDocument(str('feature')!)
        if (!target) {
          if (docs().some((d) => d.id === str('feature') && !d.spec)) throw new Refusal('invalid_input', `feature: ${str('feature')} is not a feature document; only work items and feature documents move.`)
          throw notFound(`The feature document ${str('feature')}`)
        }
        if (!may('document.edit')) throw new Refusal('forbidden', "The person's role in this project does not allow them to rename specs or documents, so you cannot propose it. Tell them so in your answer.")
        const parent = input.parent === null ? null : featureDocument(str('parent')!)
        if (input.parent !== null && !parent) throw notFound(`parent: the feature document ${str('parent')}`)
        for (const k of ['before', 'after'] as const) if (str(k) !== undefined && !featureDocument(str(k)!)) throw notFound(`${k}: the feature document ${str(k)}`)
        // the tree as it is now (planFeatureMove): no cycle, at most 5 levels, before/after under the same parent
        const tree = featureTree()
        const parentOf = new Map(tree.map((f) => [f.id, f.treeParentId]))
        for (let at: string | null = parent?.id ?? null; at !== null; at = parentOf.get(at) ?? null) {
          if (at === target.id) throw new Refusal('invalid_input', `parent: ${str('parent')} is ${str('feature')} itself or one of its own sub-features; a feature cannot go under itself.`)
        }
        const heightOf = (id: string): number => 1 + Math.max(0, ...tree.filter((f) => f.treeParentId === id).map((f) => heightOf(f.id)))
        const parentLevel = parent ? tree.find((f) => f.id === parent.id)!.level : 0
        if (parentLevel + heightOf(target.id) > FEATURE_TREE_MAX_DEPTH) throw new Refusal('invalid_input', `parent: there the feature and its sub-features would be more than ${FEATURE_TREE_MAX_DEPTH} levels deep.`)
        const anchor = str('before') ?? str('after')
        if (anchor !== undefined && (anchor === target.id || (parentOf.get(anchor) ?? null) !== (parent?.id ?? null))) {
          throw new Refusal('invalid_input', `${str('before') !== undefined ? 'before' : 'after'}: ${anchor} is not under the same parent as where the feature goes.`)
        }
        return propose(turn, 'propose_move', input, 'move')
      }
      case 'propose_work_items': {
        if (!may('workItem.write')) throw new Refusal('forbidden', "The person's role in this project does not allow them to create or change work items, so you cannot propose it. Tell them so in your answer.")
        const spec = str('spec')
        if (spec !== undefined && !specOf(spec)) throw new Refusal('not_found', `The spec ${spec} was not found in the project of this chat, or you cannot open it.`)
        // WI-1, as propose.ts: one title once a proposal, the source a document items come from, no item linked to it with the title
        const items = input.items as Array<{ title: string; link?: { url: string } }>
        const seen = new Map<string, number>()
        for (const [n, item] of items.entries()) {
          const before = seen.get(titleKey(item.title))
          if (before !== undefined) throw new Refusal('invalid_input', `items[${n}].title: items[${before}] has the same title. Merge the two, or give each its own title.`)
          seen.set(titleKey(item.title), n)
        }
        const source = str('source')?.toLowerCase()
        if (source !== undefined) {
          const doc = docs().find((d) => d.id === source)
          if (!doc) throw new Refusal('not_found', `The document ${source} was not found in the project of this chat, or you cannot open it.`)
          // as extract.ts: a spec's design, a feature document (BRN-6's imports) or a system design document
          if (!(doc.kind === 'design' ? doc.spec : doc.kind === 'feature' || doc.kind === 'system_design')) throw new Refusal('invalid_input', "source: work items are extracted from a spec's design, a feature document or a system design document; this document is none of them.")
          if (spec !== undefined && doc.spec && specOf(spec)!.slug !== doc.spec.slug) throw new Refusal('invalid_input', 'spec: the source is the design of another spec; its items go in that spec, so leave spec out or name that spec.')
          const linked = linkedTitlesOf(source)
          const taken = items.flatMap((item, n) => {
            const key = linked.get(titleKey(item.title))
            return key ? [`items[${n}] (${key})`] : []
          })
          if (taken.length > 0) {
            throw new Refusal('invalid_input', `${taken.join(', ')}: an item linked to this document has this title already. Leave ${taken.length === 1 ? 'it' : 'them'} out and propose the rest, or give an item a title of its own if it is other work.`)
          }
        }
        // JSY-1.2: one work item for a ticket of the copied Jira project
        const twice = ticketTwice(items, ticketsLinked(items))
        if (twice) throw new Refusal('invalid_input', twice)
        requireRulesRead(turn, 'work_items.write')
        return propose(turn, 'propose_work_items', input, 'work_items')
      }
      case 'list_tracker_items': {
        project(str('project'))
        try {
          return copiedTicketsAnswer(fixture, store.mapping, allItems(), input as z.output<(typeof SPECS_MCP_TOOLS)['list_tracker_items']['input']>)
        } catch (err) {
          throw err instanceof McpToolFailure ? new Refusal(err.code, err.message) : err
        }
      }
      case 'read_tracker_item': {
        project(str('project'))
        try {
          return copiedTicketAnswer(fixture, store.mapping, allItems(), input as z.output<(typeof SPECS_MCP_TOOLS)['read_tracker_item']['input']>, store.ticketFiles)
        } catch (err) {
          throw err instanceof McpToolFailure ? new Refusal(err.code, err.message) : err
        }
      }
      case 'read_ticket_file': {
        // JSY-3: what is attached to a ticket becomes a knowledge file, once
        project(str('project'))
        if (!mayManageKnowledge()) throw new Refusal('forbidden', `Your role in ${fixture.key} does not allow adding knowledge, so the file was not fetched: an Editor, Admin or Owner can.`)
        const file = copiedFile(fixture, str('ticket')!, str('file')!)
        if (!file) throw new Refusal('not_found', 'The copy of this ticket has no such file, or Jira does not show it any more. Take the id from files of read_tracker_item.')
        const name = `${str('ticket')!.toUpperCase()} - ${file.name}`
        const before = store.ticketFiles.get(str('file')!)
        if (before) return { added: false, file: { fileId: before, name, status: 'ready' } }
        const id = crypto.randomUUID()
        store.notes.push({ id, name, markdown: file.text, documentId: crypto.randomUUID() })
        store.ticketFiles.set(str('file')!, id)
        return { added: true, file: { fileId: id, name, status: 'ready' } }
      }
      case 'get_push_changes': {
        // SYNC-1.2: a push of the fixture's `pushes.json`, by its repository (id or owner/name) and its two commits
        if (!isRepository(str('repository')!)) throw new Refusal('not_found', `The repository ${str('repository')} was not found, or you cannot open it.`)
        const push = fixture.pushes.find((p) => p.before === str('before')!.toLowerCase() && p.after === str('after')!.toLowerCase())
        if (!push) throw new Refusal('not_found', `GitHub knows no commit ${str('after')} after ${str('before')} in ${fixture.repository}.`)
        return {
          repository: { id: fixture.repositoryId, fullName: fixture.repository },
          before: push.before,
          after: push.after,
          status: 'ahead',
          commits: 1,
          files: push.files.map((f) => ({ path: f.path, previousPath: f.previousPath, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch, patchOmitted: null })),
          complete: true,
          diffBytes: push.files.reduce((n, f) => n + new TextEncoder().encode(f.patch).length, 0),
        }
      }
      case 'list_linked_documents': {
        // SYNC-1.2: the documents' Markdown links into the repository, grouped as the tool groups them
        project(str('project'))
        if (str('repository') !== undefined && !isRepository(str('repository')!)) {
          throw new Refusal('repository_not_connected', `The repository ${str('repository')} is not connected to ${fixture.key}: get_work_item lists the project's repositories.`)
        }
        const links = fixtureLinks(fixture.documents)
        const paths = Array.isArray(input.paths) ? (input.paths as string[]) : undefined
        const grouped = paths === undefined ? { ...groupAll(links), unlinkedPaths: [] as string[] } : groupCovering(links, paths)
        return {
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          repository: str('repository') !== undefined && fixture.repositoryId ? { id: fixture.repositoryId, fullName: fixture.repository } : null,
          documents: grouped.documents.map(({ link, links: out }) => ({
            id: link.documentId,
            kind: link.kind,
            title: link.title,
            spec: link.specSlug ? { slug: link.specSlug, title: link.specTitle ?? link.specSlug } : null,
            url: `https://app.test/documents/${link.documentId}`,
            links: out,
            // RUL-1.2: no fixture names the code behind a rule
            rules: [],
            ruleCount: 0,
          })),
          unlinkedPaths: grouped.unlinkedPaths,
          truncated: grouped.truncated,
        }
      }
      case 'get_document_changes': {
        // SYNC-3: the document now against a version of its history (the fixture's `versions/`), as changes.ts compares
        const doc = documentOf(str('document')!)
        const history = fixture.versions.filter((v) => v.documentId === doc.id)
        const since = str('sinceVersion')
        const from = since !== undefined ? history.find((v) => v.id === since) : history.filter((v) => v.markdown !== doc.markdown).at(-1)
        if (since !== undefined && !from) throw new Refusal('not_found', `The version ${since} is not a version of this document.`)
        const compared = from ? compareMarkdown(from.markdown, doc.markdown, doc.kind) : null
        const cut = compared ? changesHunks(compared) : { hunks: [], complete: true }
        return {
          document: { ...documentOut(doc), revision: doc.revision },
          from: from ? { versionId: from.id, kind: from.kind, name: from.name, revision: from.revision, createdAt: from.createdAt } : null,
          hunks: cut.hunks,
          stats: compared?.stats ?? { addedLines: 0, removedLines: 0, changedLines: 0, changedBlocks: 0 },
          complete: cut.complete,
        }
      }
      case 'list_backlinks': {
        // SYNC-3: the documents that link to it, mention its components or depend on them (dependants.ts), from the
        // fixture's text as SPC-09 and DOC-3 store it after each revision
        const doc = documentOf(str('document')!)
        const defined = registryBlocksOfMarkdown(doc.markdown)
        const nameOf = new Map(defined.map((b) => [b.nameKey, b.name]))
        const pathOf = (d: FixtureDocument) => documentFilePath({ specsRoot: DEFAULT_SPECS_ROOT, steeringRoot: DEFAULT_STEERING_ROOT }, { kind: d.kind, name: d.name, specSlug: d.spec?.slug ?? null, exportPath: null })
        const project = docs().filter((d) => d.kind !== 'skill')
        const files = new Map(project.flatMap((d) => (pathOf(d) ? [[pathOf(d)!, d.id] as const] : [])))
        const dependants = project
          .map((d, i) => ({ d, i }))
          .filter(({ d }) => d.id !== doc.id)
          .sort((a, b) => Number(a.d.spec !== null) - Number(b.d.spec !== null) || (a.d.spec?.slug ?? '').localeCompare(b.d.spec?.slug ?? '') || a.d.kind.localeCompare(b.d.kind) || (a.d.name ?? '').localeCompare(b.d.name ?? '') || a.i - b.i)
          .flatMap(({ d }) => {
            const found = linksOfMarkdown(d.markdown, d.kind)
            const path = pathOf(d)
            const links = path ? found.map((l) => resolveLink(l, path, files)).filter((r) => r !== null && r.targetDocumentId === doc.id) : []
            const mentions = [...new Set(itemMentionsOfLinks(found, new Set([fixture.org.slug]), fixture.key).filter((m) => m.kind === 'component' && nameOf.has(m.ref)).map((m) => nameOf.get(m.ref)!))]
            const dependsOn = registryBlocksOfMarkdown(d.markdown).flatMap((b) =>
              b.details.kind === 'component' ? b.details.dependsOn.filter((on) => nameOf.has(designBlockNameKey(on.trim()))).map((on) => ({ component: b.name, on: nameOf.get(designBlockNameKey(on.trim()))! })) : [],
            )
            if (links.length === 0 && mentions.length === 0 && dependsOn.length === 0) return []
            return [{ ...documentOut(d), links: links.map((l) => ({ href: l!.href, lines: l!.lineFrom === null ? null : { from: l!.lineFrom, to: l!.lineTo } })), mentions, dependsOn }]
          })
        return { document: documentOut(doc), components: defined.map((b) => ({ name: b.name, kind: b.kind })), documents: dependants, truncated: false }
      }
      case 'list_work_items': {
        // WI-1: the project's items (the fixture's and the chat's), as list-work-items.ts filters them; nobody is assigned
        project(str('project'))
        const statuses = Array.isArray(input.status) ? (input.status as string[]) : ['backlog', 'ready', 'blocked', 'in_progress', 'in_review']
        const spec = str('spec')
        const doc = str('document')?.toLowerCase()
        const listed = (str('assignee') ?? 'me') === 'me' ? [] : allItems().filter((i) => statuses.includes(i.status) && (spec === undefined || (i.spec !== null && i.spec === specOf(spec)?.slug)) && (doc === undefined || i.documentIds.includes(doc)))
        // WI-2: each item's phase and the keys it waits for, and with the project its phases, the current one by today
        const keyOfId = new Map(allItems().map((i) => [i.id, i.key]))
        const current = new Set(relativePhaseIds(fixture.phases.map((p) => ({ ...p, projectId: fixture.projectId })), now.toISOString().slice(0, 10), ['current']))
        const phases = str('project') !== undefined ? fixture.phases.map((p) => ({ id: p.id, name: p.name, startDate: p.startDate, targetDate: p.targetDate, current: current.has(p.id) })) : []
        return {
          items: listed.slice(0, typeof input.limit === 'number' ? input.limit : 50).map((i) => {
            const itemSpec = i.spec ? specOf(i.spec) : null
            const phase = i.phaseId ? fixture.phases.find((p) => p.id === i.phaseId) : undefined
            return {
              organisation: fixture.org.slug,
              key: i.key,
              title: i.title,
              status: i.status,
              statusName: WORK_ITEM_STATUS_NAMES[i.status],
              priority: 'none',
              type: i.type ?? 'feature',
              assignee: null,
              spec: itemSpec ? { slug: itemSpec.slug, title: itemSpec.title } : null,
              url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/items/${i.key}`,
              updatedAt: STAMP,
              ...(phase ? { phase: { id: phase.id, name: phase.name } } : {}),
              ...(i.waitsFor && i.waitsFor.length > 0 ? { waitsFor: i.waitsFor.map((id) => keyOfId.get(id)!) } : {}),
            }
          }),
          nextCursor: null,
          ...(phases.length > 0 ? { phases } : {}),
        }
      }
      case 'get_work_item': {
        // WI-2: an item of the project with its description's three parts and the items it waits for
        const item = itemByRef(allItems(), str('item')!)
        if (!item) throw new Refusal('not_found', `The work item ${str('item')} was not found, or you cannot open it.`)
        const byId = new Map(allItems().map((i) => [i.id, i]))
        const itemSpec = item.spec ? specOf(item.spec) : null
        const brief = [
          `# ${item.key}: ${item.title}`,
          item.purpose ? `## Purpose\n\n${item.purpose}` : null,
          item.acceptance.length > 0 ? `## Acceptance\n\n${item.acceptance.map((a) => `- ${a}`).join('\n')}` : null,
          item.outOfScope ? `## Out of scope\n\n${item.outOfScope}` : null,
        ]
          .filter(Boolean)
          .join('\n\n')
        return {
          organisation: fixture.org.slug,
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          id: item.id,
          key: item.key,
          title: item.title,
          status: item.status,
          statusName: WORK_ITEM_STATUS_NAMES[item.status],
          priority: 'none',
          type: item.type ?? 'feature',
          assignee: null,
          blockedReason: null,
          labels: [],
          startDate: null,
          dueDate: null,
          brief,
          acceptance: item.acceptance,
          dependencies: (item.waitsFor ?? []).map((id) => byId.get(id)!).map((d) => ({ key: d.key, title: d.title, status: d.status, statusName: WORK_ITEM_STATUS_NAMES[d.status] })),
          links: [],
          context: [],
          spec: itemSpec ? { slug: itemSpec.slug, title: itemSpec.title, repository: fixture.repository, documents: docs().filter((d) => d.spec?.slug === itemSpec.slug).map((d) => ({ id: d.id, kind: d.kind as never, revision: d.revision })) } : null,
          repositories: repositories.map((r) => ({ fullName: r.fullName, defaultBranch: 'main' })),
          url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/items/${item.key}`,
          version: item.version ?? 1,
        }
      }
      case 'add_comment': {
        // WI-2: a comment in an item's discussion, as add-comment.ts makes it: a Commenter or above, 20 an answer
        const item = itemByRef(allItems(), str('item')!)
        if (!item) throw new Refusal('not_found', `The work item ${str('item')} was not found, or you cannot open it.`)
        if (!may('document.comment')) throw new Refusal('forbidden', 'Your role in this project does not allow comments.')
        const made = turn.comments.length + turn.itemComments.length
        if (made >= AGENT_CHAT_WRITE_LIMITS.comments) throw new Refusal('limit_reached', `One answer writes at most ${AGENT_CHAT_WRITE_LIMITS.comments} comments.`)
        const id = fixtureId(fixture.folder, 'item-comment', String(turn.index), String(turn.itemComments.length))
        turn.itemComments.push({ id, item: item.key, body: str('body')!, turn: turn.index })
        item.comments = [...(item.comments ?? []), str('body')!]
        return { comment: { id, url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/items/${item.key}#comment-${id}` } }
      }
      case 'propose_work_item_changes': {
        // WI-2, as propose.ts: the right, each item once and live, a phase of the project, no change that changes nothing,
        // a duplicate merged into an item kept, and no phase before the phase of an item it waits for
        if (!may('workItem.write')) throw new Refusal('forbidden', "The person's role in this project does not allow them to create or change work items, so you cannot propose it. Tell them so in your answer.")
        const items = allItems()
        const changes = input.changes as Array<{ item: string; phase?: string | null; cancel?: boolean; duplicateOf?: string; reason: string }>
        const seen = new Map<string, number>()
        const planned: Array<{ itemId: string; phaseId?: string | null; cancel?: boolean; kept?: string }> = []
        const made = ((input.newPhases ?? []) as string[]).map((name, i) => ({ id: fixtureId(fixture.folder, 'new-phase', name), name, position: fixture.phases.length + i }))
        for (const [n, p] of made.entries()) if (phaseByRef(fixture.phases, p.name)) throw new Refusal('invalid_input', `newPhases[${n}]: the project has the phase ${p.name} already. Leave it out here, and name it in the changes.`)
        const phases = [...fixture.phases, ...made]
        for (const [n, c] of changes.entries()) {
          const cancel = c.cancel === true
          if (c.phase === undefined && !cancel) throw new Refusal('invalid_input', `changes[${n}]: give the phase it goes in, or cancel: true.`)
          if (c.phase !== undefined && cancel) throw new Refusal('invalid_input', `changes[${n}]: give phase or cancel, not both: a canceled item is in no plan.`)
          if (c.duplicateOf !== undefined && !cancel) throw new Refusal('invalid_input', `changes[${n}].duplicateOf: only with cancel: true (the duplicate is canceled and merged into the item kept).`)
          const item = itemByRef(items, c.item)
          if (!item) throw new Refusal('not_found', `changes[${n}]: the work item ${c.item} was not found in the project of this chat, or you cannot open it.`)
          const before = seen.get(item.id)
          if (before !== undefined) throw new Refusal('invalid_input', `changes[${n}].item: changes[${before}] changes ${item.key} already; give each item one change.`)
          seen.set(item.id, n)
          if (item.status === 'canceled') throw new Refusal('invalid_input', `changes[${n}]: ${item.key} is canceled; a person restores it before it is planned or canceled again.`)
          if (c.phase === null) {
            if (!item.phaseId) throw new Refusal('invalid_input', `changes[${n}]: ${item.key} is in no phase already.`)
            planned.push({ itemId: item.id, phaseId: null })
          } else if (c.phase !== undefined) {
            const phase = phaseByRef(phases, c.phase)
            if (!phase) throw new Refusal('invalid_input', `changes[${n}].phase: ${c.phase} is not a phase of this project (${fixture.phases.length === 0 ? 'it has no phases yet: name the ones to make in newPhases' : `its phases are ${fixture.phases.map((p) => p.name).join(', ')}`}).`)
            if (item.phaseId === phase.id) throw new Refusal('invalid_input', `changes[${n}]: ${item.key} is in ${phase.name} already; leave it out.`)
            planned.push({ itemId: item.id, phaseId: phase.id })
          } else {
            const kept = c.duplicateOf !== undefined ? itemByRef(items, c.duplicateOf) : null
            if (c.duplicateOf !== undefined) {
              if (!kept) throw new Refusal('not_found', `changes[${n}].duplicateOf: the work item ${c.duplicateOf} was not found in the project of this chat, or you cannot open it.`)
              if (kept.id === item.id) throw new Refusal('invalid_input', `changes[${n}].duplicateOf: an item is not a duplicate of itself; name the item that is kept.`)
              if (kept.status === 'canceled') throw new Refusal('invalid_input', `changes[${n}].duplicateOf: ${kept.key} is canceled; merge into an item that is kept.`)
            }
            planned.push({ itemId: item.id, cancel: true, ...(kept ? { kept: kept.id } : {}) })
          }
        }
        for (const [n, c] of planned.entries()) {
          const at = c.kept ? planned.findIndex((o) => o.cancel && o.itemId === c.kept) : -1
          if (at >= 0) throw new Refusal('invalid_input', `changes[${n}].duplicateOf: changes[${at}] cancels ${items.find((i) => i.id === c.kept)!.key}; merge into an item that is kept.`)
        }
        const problems = phaseOrderProblems(
          items.map((i) => ({ id: i.id, key: i.key, phaseId: i.phaseId ?? null, waitsFor: i.waitsFor ?? [], canceled: i.status === 'canceled' })),
          phases,
          planned,
          new Set(planned.filter((c) => c.phaseId !== undefined).map((c) => c.itemId)),
        )
        if (problems.length > 0) {
          throw new Refusal('invalid_input', `These phases put an item before an item it waits for: ${problems.map(phaseOrderProblemText).join('; ')}. An item goes in the phase of the last item it waits for, or a later one: correct them and propose again; nothing was proposed.`)
        }
        return propose(turn, 'propose_work_item_changes', input, 'work_item_changes')
      }
      case 'list_document_comments': {
        // GRN-3.1 and KB-4: the fixture's threads by a person, open (the default) or resolved, with their replies;
        // GRN-4.1: then the agent's, an earlier chat's (`openThreads`) and this chat's; SYNC-2.1: and those of the store's
        // other chats, open or resolved (`threadsOf`)
        const doc = documentOf(str('document')!)
        const status = str('status') ?? 'open'
        const threads = threadsOf(doc.id).filter((c) => (status === 'all' || c.status === status) && (!str('kind') || (c.kind ?? 'none') === str('kind')))
        const dismissed = str('kind') ? [] : threadsOf(doc.id).filter((c) => c.notAProblem !== null)
        return {
          threads: threads.slice(0, typeof input.limit === 'number' ? input.limit : 50).map((c) => ({
            id: c.id,
            status: c.status,
            quote: c.quote,
            orphaned: false,
            kind: c.kind,
            // the offered change and the other place of a comment are not carried here: the turn's `comments` have them
            offer: null,
            other: null,
            notAProblem: c.notAProblem,
            comments: [
              { id: fixtureId(fixture.folder, 'comment-body', c.id), author: { id: c.author.id, name: c.author.name }, source: c.source, body: c.body, createdAt: new Date(c.at).toISOString() },
              ...c.replies.map((r, i) => ({ id: fixtureId(fixture.folder, 'comment-body', c.id, String(i + 1)), author: { id: r.author.id, name: r.author.name }, source: 'person', body: r.body, createdAt: new Date(r.at).toISOString() })),
            ],
            url: `https://app.test/threads/${c.id}`,
          })),
          // RVW-3: what people called not a problem, with the open ones
          ...(status === 'open' && dismissed.length > 0
            ? { dismissed: dismissed.map((c) => ({ id: c.id, kind: c.kind, quote: c.quote, finding: c.body, reason: c.notAProblem!, textChanged: false, url: `https://app.test/threads/${c.id}` })) }
            : {}),
          openFindings: openFindingsOf(threadsOf(doc.id).flatMap((c) => (c.status === 'open' ? [c.kind] : []))),
          nextCursor: null,
        }
      }
      case 'read_wireframe': {
        // UX-3 (mcp/tools/read-wireframe.ts): a wireframe of a document the person reads, given or proposed in this chat;
        // accepted when the document's text holds its embed (a proposed one waits as a suggestion here)
        const doc = documentOf(str('document')!)
        if (!switches.wireframes) throw new Refusal('feature_disabled', WIREFRAME_READS_OFF)
        const id = str('wireframe')!
        const given = (options.wireframes ?? []).find((w) => w.attachment === id && w.documentId === doc.id)
        const proposed = turns.flatMap((t) => t.wireframes).find((w) => w.attachment === id && w.documentId === doc.id)
        if (!given && !proposed) throw new Refusal('not_found', `The wireframe ${id} of the document ${doc.id} was not found, or you cannot open it: give the document's id and the attachment id from the embed's address in read_spec_document.`)
        const html = given?.html ?? proposed!.html
        const wireframe = given ? (given.wireframe ?? null) : { id: proposed!.wireframe, version: proposed!.version, latest: Math.max(...turns.flatMap((t) => t.wireframes).filter((w) => w.wireframe === proposed!.wireframe).map((w) => w.version)) }
        const from = str('cursor') ? Number(str('cursor')) : 0
        const page = html.slice(from, from + SPECS_MCP_LIMITS.wireframePageChars)
        const next = from + page.length < html.length ? String(from + page.length) : null
        const name = `${(given?.label ?? proposed!.label).replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'wireframe'}.html`
        return { attachmentId: id, name, wireframe, accepted: embedsWireframe(doc.markdown, id), html: page, total: html.length, next }
      }
      case 'read_drawing': {
        // KNW-5 (mcp/tools/drawings.ts): the drawings of this chat, with the comments that people left
        if (switches.drawings === false) throw new Refusal('feature_disabled', DRAWINGS_OFF)
        const all = drawings()
        const commentsOn = (id: string) => (options.drawingComments?.() ?? []).filter((c) => c.drawing === id)
        const short = (d: SkillDrawing) => ({ id: d.id, kind: d.kind, title: d.title, document: d.documentId, requirement: d.requirement, version: d.version, draft: true, openComments: commentsOn(d.id).length, url: drawingUrl(d.id) })
        const ref = str('drawing')
        if (!ref) return { drawings: [...new Map(all.map((d) => [d.id, d])).values()].map(short), page: null }
        const latest = all.findLast((d) => d.id === ref)
        const asked = input.version === undefined ? latest : all.find((d) => d.id === ref && d.version === input.version)
        if (!latest || !asked) throw new Refusal('not_found', 'The drawing or the document was not found in this project, or the person cannot open it.')
        const doc = latest.documentId ? documentOf(latest.documentId) : null
        const { marks } = drawnPage(asked.kind, asked.html)
        const from = Number(str('cursor') ?? 0)
        const html = asked.html.slice(from, from + SPECS_MCP_LIMITS.wireframePageChars)
        const next = from + html.length < asked.html.length ? String(from + html.length) : null
        return {
          drawings: [short(latest)],
          page: {
            version: asked.version,
            latest: latest.version,
            criteria: (doc ? drawnText(doc.kind, doc.markdown, latest.requirement).criteria : []).map((c) => ({ ...c, marked: marks.includes(c.id) })),
            comments: commentsOn(latest.id).map((c) => ({ version: asked.version, by: c.by, text: c.text, on: null, criterion: c.criterion ?? null, slide: null })),
            html,
            total: asked.html.length,
            next,
          },
        }
      }
      case 'read_frames': {
        // DSI-5 (mcp/tools/read-frames.ts): what the frames beside the places of a document show
        const doc = documentOf(str('document')!)
        if (switches.frames === false) throw new Refusal('feature_disabled', FRAMES_OFF)
        return framesAnswer((options.frames ?? []).flatMap(({ documentId, ...f }) => (documentId === doc.id ? [f] : [])), { place: str('place'), cursor: str('cursor') }).result
      }
      case 'read_config_tables': {
        // DBR-2 (mcp/tools/read-config-tables.ts): the project's configuration tables, the rows of one, or what looks like one in the code
        project(str('project'))
        if (switches.configTables === false) throw new Refusal('feature_disabled', CONFIG_TABLES_OFF)
        const head = { project: fixture.key, url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/config-tables` }
        const from = Number(str('cursor') ?? 0)
        const named = () => {
          const [table, second] = tablesNamed(configTables.map((t) => t.table), str('table')!, str('system'))
          if (!table) throw new Refusal('not_found', `No table \`${str('table')}\` was imported in ${fixture.key}. What stands in it is not known: say so, never guess a value, and ask the person to export and import it (${head.url}).`)
          if (second) throw new Refusal('invalid_input', `Tables of several systems have the name \`${str('table')}\`.`)
          return table
        }
        if (input.candidates === true && str('table') !== undefined) {
          // DBR-5: where the code reads the flags of a list
          const table = named()
          if (table.kind !== 'flags') throw new Refusal('invalid_input', notFlagsText(`\`${table.name}\``, table.kind))
          const { reads, next } = readsShown(options.configTables?.reads ?? { state: 'no_graph' as const, reason: 'not_available' as const }, from)
          return { ...head, reads, total: table.rowCount, next }
        }
        if (input.candidates === true) {
          const candidates = options.configTables?.candidates ?? { state: 'no_graph' as const, reason: 'not_available' as const }
          return { ...head, candidates, total: candidates.state === 'answered' ? candidates.items.length + candidates.more : 0, next: null }
        }
        if (str('table') === undefined) return { ...head, ...tablesShown(configTables.map((t) => t.table), from), total: configTables.length }
        const table = named()
        const words = str('search')?.toLowerCase()
        if (table.kind === 'flags') {
          const all = flagsOfRows(table, configTables.find((t) => t.table === table)!.rows.map((cells) => ({ cells, since: null }))).filter((f) => words === undefined || f.name.toLowerCase().includes(words))
          return { ...head, ...flagsShown(all, from), total: all.length }
        }
        if (table.kind === 'jobs') {
          const { jobs, total, next } = jobsShown(plannedJobs(table.columns, configTables.find((t) => t.table === table)!.rows), from, str('search') ?? null)
          return { ...head, jobs, total, next }
        }
        const rows = configTables.find((t) => t.table === table)!.rows.filter((r) => words === undefined || r.some((c) => c.toLowerCase().includes(words)))
        const { page, next } = rowsShown(rows.slice(from), from, rows.length)
        return { ...head, table: { ...tableFacts(table), page }, total: rows.length, next }
      }
      case 'read_chat_attachment': {
        // AGT-4.2: a file a question of this chat attached
        const file = messages.flatMap((m) => (m.role === 'person' ? m.attachments : [])).find((a) => a.id === str('attachmentId'))
        if (!file) throw new Refusal('not_found', `The attachment ${str('attachmentId')} was not found in this chat.`)
        if (file.text === null) {
          // UX-2: an image is shown to the model in the answer's content (read-chat-attachment.ts), unless it is larger than a model is shown
          const fits = file.sizeBytes <= SPECS_MCP_LIMITS.imageModelBytes && (file.width ?? 0) <= SPECS_MCP_LIMITS.imageModelPixels && (file.height ?? 0) <= SPECS_MCP_LIMITS.imageModelPixels
          return { attachmentId: file.id, name: file.name, contentType: file.contentType, sizeBytes: file.sizeBytes, width: file.width, height: file.height, text: null, total: null, next: null, shown: fits, notShown: fits ? null : 'too_large' }
        }
        const from = str('cursor') ? Number(str('cursor')) : 0
        const page = file.text.slice(from, from + SPECS_MCP_LIMITS.knowledgePageChars)
        const next = from + page.length < file.text.length ? String(from + page.length) : null
        return { attachmentId: file.id, name: file.name, contentType: file.contentType, sizeBytes: file.sizeBytes, width: null, height: null, text: page, total: file.text.length, next, shown: false, notShown: null, ...(from === 0 ? exportSaid(file.text) : {}) }
      }
      case 'list_done_work_items': {
        // KB-4: the items whose status became Done in [from, to) and is Done now, oldest first, with their pull requests
        project(str('project'))
        const range = doneWorkItemsRange({ from: str('from')!, ...(str('to') !== undefined ? { to: str('to')! } : {}) }, now)
        if ('problem' in range) throw new Refusal('invalid_input', range.problem)
        const spec = str('spec')
        if (spec !== undefined && !docs().some((d) => d.spec && (d.spec.slug === spec || d.spec.id === spec))) throw new Refusal('not_found', `The spec ${spec} was not found in the project.`)
        const specOf = (slug: string | null) => (slug ? (docs().find((d) => d.spec?.slug === slug)?.spec ?? null) : null)
        const done = fixture.workItems
          .filter((w) => w.status === 'done' && w.doneAt !== null && new Date(w.doneAt) >= range.from && new Date(w.doneAt) < range.to)
          .filter((w) => spec === undefined || specOf(w.spec)?.slug === spec || specOf(w.spec)?.id === spec)
          .sort((a, b) => new Date(a.doneAt!).getTime() - new Date(b.doneAt!).getTime() || (a.id < b.id ? -1 : 1))
        const from = str('cursor') ? Number(str('cursor')) : 0
        const limit = typeof input.limit === 'number' ? input.limit : 50
        const page = done.slice(from, from + limit)
        return {
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          from: range.from.toISOString(),
          to: range.to.toISOString(),
          items: page.map((w) => {
            const s = specOf(w.spec)
            return {
              key: w.key,
              title: w.title,
              type: w.type,
              statusName: 'Done',
              doneAt: new Date(w.doneAt!).toISOString(),
              assignee: w.assignee ? { id: fixtureId('person', w.assignee), name: w.assignee } : null,
              spec: s ? { slug: s.slug, title: s.title } : null,
              url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/items/${w.key}`,
              pullRequests: w.pullRequests.map((p) => ({
                repository: fixture.repository!,
                number: p.number,
                url: `https://github.test/${fixture.repository}/pull/${p.number}`,
                title: p.title,
                state: p.state,
                mergedAt: p.mergedAt ? new Date(p.mergedAt).toISOString() : null,
              })),
            }
          }),
          nextCursor: from + page.length < done.length ? String(from + page.length) : null,
        }
      }
      case 'list_test_cases': {
        project(str('project'))
        const words = (str('query') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        const cases = fixture.testCases.filter(
          (c) =>
            (str('status') === undefined || c.status === str('status')) &&
            (str('criterion') === undefined || c.criteria.includes(str('criterion')!)) &&
            // the harness has no rules of features beside its cases
            (input.noRule !== true || c.criteria.length === 0) &&
            // no case of a fixture tests a rule of a feature
            str('feature') === undefined &&
            words.every((w) => c.title.toLowerCase().includes(w) || c.key.toLowerCase() === w),
        )
        const page = cases.slice(0, typeof input.limit === 'number' ? input.limit : 50)
        const of = str('feature') === undefined ? null : neededOf(featureNamed(str('feature')!))
        return {
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          ...(of
            ? {
                needed: {
                  rules: of.rules.length,
                  left: of.needed.length,
                  list: of.needed.slice(0, 40).map((n) => ({ id: n.rule.ref, text: n.rule.text, cases: n.cases, limits: n.limits, code: fixture.ruleCode?.[n.rule.ref ?? ''] ?? [] })),
                },
              }
            : {}),
          cases: page.map((c) => ({ id: c.id, key: c.key, title: c.title, status: c.status, defaultAssignee: null, labels: [], steps: c.steps.length, url: `https://app.test/tests/${c.key}`, origin: null })),
          total: cases.length,
          nextCursor: null,
        }
      }
      case 'propose_test_cases': {
        // TST-2's checks (mcp/tools/propose.ts): TST-1's fields, the spec, its criteria now, then the rules for test cases
        const cases = (input.cases as Array<{ title: string; description?: string; preconditions?: string; steps: Array<{ action: string; expected: string }>; criteria?: string[] }>).map((c) => ({
          ...c,
          title: c.title.trim(),
          steps: c.steps.map((st) => ({ action: st.action.trim(), expected: st.expected.trim() })),
          criteria: c.criteria ?? [],
        }))
        for (const [i, c] of cases.entries()) {
          const problem = checkTestCaseFields(c, `cases[${i}]`)[0]
          if (problem) throw new Refusal('invalid_input', `${problem.field.replace(/\.(\d+)\./g, '[$1].')}: ${problem.rule}`)
        }
        const spec = str('spec')
        if (str('feature') !== undefined) {
          const feature = featureNamed(str('feature')!)
          if (spec !== undefined) throw new Refusal('invalid_input', 'feature: give spec or feature, not both.')
          const named = rulesOfDrafts(rulesOf(feature), feature.title, input.cases as Array<{ rules?: NamedRuleOfCase[] }>)
          if ('problem' in named) throw new Refusal('invalid_input', named.problem)
          requireRulesRead(turn, 'tests.write')
          const proposed = propose(turn, 'propose_test_cases', input, 'test_cases')
          said = neededText(neededOf(feature).needed)
          return proposed
        }
        if (spec === undefined) {
          if (cases.some((c) => c.criteria.length > 0)) throw new Refusal('invalid_input', 'spec: name the spec whose acceptance criteria the cases check.')
        } else {
          const doc = docs().find((d) => d.spec && (d.spec.slug === spec || d.spec.id === spec) && (d.kind === 'requirements' || d.kind === 'bugfix'))
          if (!doc) throw new Refusal('not_found', `The spec ${spec} was not found in the project of this chat, or you cannot open it.`)
          const known = criterionIdsOf(doc.markdown, doc.kind === 'bugfix' ? 'bugfix' : 'requirements')
          const own = `${doc.spec!.slug}:`
          const unknown = cases.flatMap((c, i) => c.criteria.map((id) => (id.startsWith(own) ? id.slice(own.length) : id)).filter((id) => !known.includes(id)).map((id) => `${id} (cases[${i}])`))
          if (unknown.length > 0) throw new Refusal('invalid_input', `criteria: ${unknown.join(', ')} ${unknown.length === 1 ? 'is not a criterion' : 'are not criteria'} of the spec ${doc.spec!.slug} (its criteria are ${known.join(', ')}). Correct them and propose again: nothing was proposed.`)
        }
        requireRulesRead(turn, 'tests.write')
        return propose(turn, 'propose_test_cases', input, 'test_cases')
      }
      case 'propose_contract': {
        // DSI-1's checks of a drafted contract (mcp/tools/propose-contract.ts); a fixture has no file of a repository
        const doc = docs().find((d) => d.spec && (d.spec.slug === str('spec') || d.spec.id === str('spec')) && (d.kind === 'requirements' || d.kind === 'bugfix'))
        if (!doc) throw new Refusal('not_found', `The spec ${str('spec')} was not found in the project of this chat, or you cannot open it.`)
        if (!may('document.edit')) throw new Refusal('forbidden', "The person's role in this project does not allow them to add API contracts, so you cannot propose one. Describe the routes in your answer instead.")
        const text = str('text')
        if (text === undefined) throw new Refusal('not_found', 'path: the fixture has no such file.')
        const known = knownRequirements(criterionIdsOf(doc.markdown, doc.kind === 'bugfix' ? 'bugfix' : 'requirements'))
        const draft = readContractDraft({ path: contractPath(doc.spec!.slug, str('name')!), text, others: [] })
        const refused = draftRefusal(draft, known)
        if (refused) throw new Refusal(refused.code, refused.message)
        return { ...(propose(turn, 'propose_contract', input, 'contract') as object), routes: draft.routes.map((r) => ({ route: r.id, requirements: r.requirements })), routeCount: draft.routeCount }
      }
      case 'get_code_coverage': {
        // BRN-2.1's tool: the fixture's repository at FIXTURE_COMMIT, counted as coverage.ts counts it (`coverageOf`)
        // over its files, covered by the code links of the project's documents (those made from proposals too)
        project(str('project'))
        const paths = input.lastChanged as string[] | undefined
        return {
          project: projectOut(),
          ...coverage(),
          ...rulesOfFeatures(),
          url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/design?view=text`,
          ...(input.unused && options.unusedCode ? { unused: { url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/unused-code`, repositories: options.unusedCode } } : {}),
          // RPL-4: the day each folder was last changed (every file of a fixture has the same day, but those of `options.lastChanged`)
          ...(paths
            ? {
                lastChanges: paths.map((path) => {
                  const there = fixture.repositoryFiles.some((f) => f === path || f.startsWith(`${path}/`))
                  return { path, repository: there ? fixture.repository : null, changedAt: there ? `${options.lastChanged?.[path] ?? STAMP.slice(0, 10)}T10:00:00.000Z` : null }
                }),
              }
            : {}),
        }
      }
      case 'read_code_file_as_rules': {
        // CIX-8's tool: a file of the fixture's repository in words, its own text for the rest
        project(str('project'))
        const repository = connectedNamed(str('repository') ?? repositories[0]?.fullName ?? '')
        const text = repositoryFileText(fixture, repository.fullName, str('path')!)
        if (text === null) throw new Refusal('not_found', `GitHub has no file \`${str('path')}\` in ${repository.fullName}.`)
        const { id, fullName } = repository
        return { project: projectOut(), repository: { id, fullName }, commit: FIXTURE_COMMIT, path: str('path')!, ...readInWords(str('path')!, text, str('cursor')) }
      }
      case 'open_repository': {
        // RPO-5.1's tool, without its waits: at most five open at a time in the chat, the one used longest ago gives way
        const { id, fullName } = connectedNamed(str('repository')!)
        const repository = repositories.find((r) => r.id === id)!
        let closed: FixtureRepository | undefined
        if (onDemand(repository)) {
          if (opened.includes(repository)) opened.splice(opened.indexOf(repository), 1)
          else if (opened.length >= CODE_READING_LIMITS.openPerSession) closed = opened.shift()
          opened.push(repository)
        }
        return { repository: { id, fullName }, state: 'open', folder: fullName, commit: FIXTURE_COMMIT, files: repository.files.length, step: null, percent: null, closed: closed?.fullName ?? null, error: null }
      }
      case 'search_code_all': {
        // RPO-5.2's tool over the text of the fixture's files: a passage is a file, its line the first with the most words
        const named = input.repositories ? new Set((input.repositories as string[]).map((ref) => connectedNamed(ref).id)) : null
        const asked = repositories.filter((r) => named === null || named.has(r.id))
        const words = searchWords(str('query')!)
        const perRepository = named && named.size <= 3 ? CODE_READING_LIMITS.searchHitsFew : CODE_READING_LIMITS.searchHitsPerRepository
        const hits = asked.flatMap((r) => searchTexts(r.files.map((path) => [path, repositoryFileText(fixture, r.fullName, path) ?? '']), words).slice(0, perRepository).map((h) => ({ repositoryId: r.id, ...h })))
        const at = { state: 'searched' as const, commit: FIXTURE_COMMIT, indexedAt: new Date(STAMP), partly: false, reason: null }
        return searchCodeAllResult(asked, [], {
          words: words.length,
          hits: hits.sort((a, b) => b.matched - a.matched).slice(0, CODE_READING_LIMITS.searchHits),
          repositories: new Map(asked.map((r) => [r.id.toLowerCase(), { ...at, open: !onDemand(r) || opened.includes(r) }])),
        })
      }
      case 'open_code_release': {
        // RPO-10's tool, without its waits; the search is over the text of the release's files
        const { release, code } = releaseAt(str('release')!, str('repository'))
        const hits = str('query') === undefined ? null : searchTexts(Object.entries(release.texts), searchWords(str('query')!)).map(({ matched: _matched, ...h }) => h)
        return { ...releaseOut(release, code), files: Object.keys(release.texts).length, closed: null, hits }
      }
      case 'compare_code_releases': {
        const from = releaseAt(str('from')!, str('repository'))
        const to = str('to') === undefined ? null : releaseAt(str('to')!, str('repository'))
        if (to?.release === from.release) throw new Refusal('invalid_input', 'from and to are the same release.')
        const today = { commit: FIXTURE_COMMIT, texts: Object.fromEntries(fixture.repositoryFiles.map((f) => [f, repositoryFileText(fixture, fixture.repository!, f) ?? ''])) }
        const found = compareTexts(from.release, to?.release ?? today, str('area'), input.paths as string[] | undefined)
        const { folder: _folder, ...total } = found.total
        const links = withLinks({ provider: 'github', fullName: from.code.fullName, htmlUrl: `https://github.com/${from.code.fullName}`, defaultBranch: 'main' }, found.from, found)
        return { state: 'compared', from: releaseOut(from.release, from.code), to: to && releaseOut(to.release, to.code), toCommit: found.to, total, files: found.files.map((f) => ({ was: null, ...f })), areas: found.areas, hidden: 0, differences: links }
      }
      case 'get_code_index_status': {
        // BRN-1.1's tool: the fixture's repositories (ready, or still indexing), or none connected
        project(str('project'))
        const indexing = options.codeIndex === 'indexing'
        const indexed = repositories.map((r) => ({
          repositoryId: r.id,
          fullName: r.fullName,
          provider: 'github',
          removed: false,
          onDemand: onDemand(r),
          state: onDemand(r) && !opened.includes(r) ? 'on_demand' : indexing ? 'indexing' : 'ready',
          filesIndexed: indexing ? 0 : r.files.length,
          filesTotal: r.files.length,
          truncated: false,
          areas: [],
          leftOut: null,
          commit: indexing ? null : FIXTURE_COMMIT,
          pendingPushes: 0,
          lastError: null,
          indexedAt: indexing ? null : STAMP,
        }))
        const failed = options.codeIndex === 'other_failed' ? [{ ...indexed[0]!, repositoryId: fixtureId(fixture.folder, 'other-repository'), fullName: `${fixture.org.slug}/not-checked-out`, state: 'error' as const, filesIndexed: 0, filesTotal: 0, commit: null, lastError: { code: 'no_checkout', message: 'The repository is not checked out on the runner yet.' }, indexedAt: null }] : []
        return { project: projectOut(), ready: indexed.length > 0 && !indexing && failed.length === 0, paused: false, cached: false, repositories: [...indexed, ...failed] }
      }
      // FB-3: the fixture's feedback inbox (feedback/feedback.json), read as the server's tools answer it
      case 'list_feedback_themes': {
        project(str('project'))
        const status = str('status')
        const listed = fixture.themes.filter((t) => status === undefined || t.status === status)
        const from = Number(str('cursor') ?? 0)
        const page = listed.slice(from, from + SPECS_MCP_LIMITS.themes)
        const isMore = page.length > 0 && from + page.length < listed.length
        return { project: projectOut(), themes: page.map((t) => themeListed(t)), total: listed.length, nextCursor: isMore ? String(from + page.length) : null }
      }
      case 'get_feedback_item': {
        project(str('project'))
        const item = feedbackItemOf(str('item')!)
        const theme = item.theme ? themeOf(item.theme) : null
        return {
          project: projectOut(),
          item: {
            id: item.id,
            key: item.key,
            title: item.title,
            body: item.body,
            status: item.status,
            source: 'web_form',
            createdAt: new Date(item.createdAt).toISOString(),
            alarm: null,
            theme: theme ? { key: theme.key, title: theme.title, status: theme.status } : null,
            duplicateOf: null,
            quotes: item.quote && item.theme ? [{ theme: item.theme, text: item.quote }] : [],
            workItems: [],
            url: `${feedbackBase()}/${item.key}`,
          },
        }
      }
      case 'get_feedback_theme': {
        project(str('project'))
        const theme = themeOf(str('theme')!)
        const items = themeItems(theme)
        return {
          project: projectOut(),
          theme: {
            id: theme.id,
            ...themeFields(theme),
            brief: theme.brief,
            counts: countsOf(items),
            quoteCount: items.filter((i) => i.quote).length,
            lastItemAt: lastItemAt(items),
            quotes: newestQuotes(items, SPECS_MCP_LIMITS.themeQuotesRead),
            items: [...items].reverse().map((i) => ({ key: i.key, title: i.title, status: i.status })),
            workItems: [],
            case: null,
            verdict: null,
            url: `${feedbackBase()}/themes/${theme.key}`,
          },
        }
      }
      case 'triage_feedback': {
        project(str('project'))
        mayTriage()
        const item = feedbackItemOf(str('item')!, 'item')
        const theme = str('theme') !== undefined ? openTheme(str('theme')!, 'theme') : null
        const fresh = input.newTheme as { title: string; description?: string; feature?: string } | undefined
        if (fresh) {
          const problems = checkThemeFields({ title: fresh.title, ...(fresh.description !== undefined ? { description: fresh.description } : {}) }, 'input.newTheme')
          if (problems.length > 0) throw new Refusal('invalid_input', `${problems[0]!.field.replace(/^input\./, '')}: ${problems[0]!.rule.replace(/_/g, ' ')}.`)
          const same = fixture.themes.find((t) => t.status !== 'archived' && t.title.toLowerCase() === fresh.title.trim().toLowerCase())
          if (same) throw new Refusal('invalid_input', `${same.key} already has this title: pass theme ${same.key} instead of a new theme.`)
          if (fresh.feature !== undefined) featureOf(fresh.feature, 'newTheme.feature')
        }
        if (input.quote !== undefined) {
          const words = String(input.quote)
          const at = [words, words.trim()].map((w) => (w ? item.body.indexOf(w) : -1)).find((i) => i >= 0)
          const text = at === undefined ? '' : item.body.indexOf(words) >= 0 ? words : words.trim()
          if (at === undefined || checkQuoteFields({ text, start: at, end: at + text.length }, item.body, 'input')) {
            throw new Refusal('invalid_input', `quote: copy the words exactly from ${item.key}'s text (get_feedback_item gives it), one passage.`)
          }
        }
        if (str('coveredBy') !== undefined && !allItems().some((w) => w.key === str('coveredBy') || w.id === str('coveredBy'))) {
          throw new Refusal('invalid_input', `${str('coveredBy')} is not a work item of ${fixture.key}.`)
        }
        if (theme && item.theme === theme.key && (input.quote === undefined || String(input.quote).trim() === item.quote) && str('coveredBy') === undefined) {
          throw new Refusal('invalid_input', `${item.key} is in ${theme.key} already: nothing to change.`)
        }
        return feedbackProposal(turn, 'triage_feedback', input, {
          item: { key: item.key, status: item.status, url: `${feedbackBase()}/${item.key}` },
          theme: { key: theme?.key ?? null, title: theme?.title ?? fresh!.title, created: theme === null },
          quoted: input.quote !== undefined,
          // FDB-1: the further wishes of the message, each in its theme
          also: ((input.also ?? []) as Array<{ theme?: string; newTitle?: string }>).map((w) => {
            const of = w.theme !== undefined ? openTheme(w.theme, 'also.theme') : null
            return { key: of?.key ?? null, title: of?.title ?? w.newTitle!, created: of === null }
          }),
          coveredBy: str('coveredBy') ?? null,
        })
      }
      case 'update_feedback_theme': {
        project(str('project'))
        mayTriage()
        const theme = themeOf(str('theme')!, 'theme')
        const fields: string[] = []
        if (input.brief !== undefined && ((input.brief as string | null)?.trim() || null) !== theme.brief) fields.push('brief')
        if (input.feature !== undefined) {
          if (input.feature !== null) featureOf(String(input.feature), 'feature')
          if (input.feature !== theme.feature) fields.push('feature')
        }
        if (input.type !== undefined && input.type !== theme.type) fields.push('type')
        if (input.priority !== undefined && input.priority !== theme.priority) fields.push('priority')
        if (input.status !== undefined && input.status !== theme.status) fields.push('status')
        if (input.case !== undefined) {
          // SCP-8: the same check as the tool's (mcp/tools/feedback-writes.ts), on the fixture's items; no theme of a fixture has a case
          const problem = checkCaseDraft(caseDraftOf(input.case as Record<string, unknown>), caseSourcesOf(theme))
          if (problem) throw new Refusal('invalid_input', `case.${problem.message}`)
          fields.push('case')
        }
        if (fields.length === 0) throw new Refusal('invalid_input', `${theme.key} has these values already: nothing to change.`)
        return feedbackProposal(turn, 'update_feedback_theme', input, { theme: { key: theme.key, url: `${feedbackBase()}/themes/${theme.key}` }, fields })
      }
      case 'merge_feedback_themes': {
        project(str('project'))
        mayTriage()
        const into = openTheme(str('into')!, 'into')
        const themes = (input.themes as string[]).map((k) => openTheme(k, 'themes'))
        return feedbackProposal(turn, 'merge_feedback_themes', input, { into: { key: into.key, url: `${feedbackBase()}/themes/${into.key}` }, themes: themes.map((t) => t.key), items: 0, quotes: 0 })
      }
      case 'report_security_finding': {
        // IMP-10: anyone who may ask reports, a Viewer too; nothing in the answer says whether it was known
        project(str('project'))
        const report: SkillSecurityFinding = {
          title: str('title')!.trim(),
          description: str('description')!.trim(),
          kind: input.kind as SecurityFindingKind,
          severity: input.severity as SecurityFindingSeverity,
          evidence: (input.evidence as Array<Partial<SecurityFindingEvidence> & { path: string }>).map((e) => ({ repository: e.repository ?? null, path: e.path, startLine: e.startLine ?? e.endLine ?? null, endLine: e.endLine ?? e.startLine ?? null, place: e.place ?? null })),
          reports: 1,
        }
        const known = store.findings.find((f) => sameSecurityFinding(f, report))
        if (known) known.reports += 1
        else {
          if (turn.findings.filter((f) => store.findings.includes(f)).length >= SECURITY_FINDING_LIMITS.perTurn) throw new Refusal('limit_reached', `One answer reports at most ${SECURITY_FINDING_LIMITS.perTurn} findings.`)
          store.findings.push(report)
        }
        turn.findings.push(report)
        return { reported: true }
      }
      case 'report_difference': {
        project(str('project'))
        if (!may('document.comment')) throw new Refusal('forbidden', 'Your role in this project does not allow comments.')
        const answer = reportDifference({ fixture, documents: docs(), known: store.differences, inAnswer: turn.differences.length, indexed: FIXTURE_COMMIT }, input as unknown as NamedDifference)
        if (answer.is === 'refused') throw new Refusal(answer.code, answer.says)
        const { difference, is } = answer
        if (is === 'new') {
          store.differences.push(difference)
          turn.differences.push(difference)
        }
        return { difference: { number: difference.number, url: `https://app.test/specs/${fixture.key}/differences/${difference.number}`, state: 'open' }, is }
      }
      case 'list_parity': {
        // RPL-3 (mcp/tools/list-parity.ts): the transition steps of the plan, as specs/parity/transition/agent.ts tells them
        if (!store.parity) throw new Refusal('not_found', 'The project has no such parity plan.')
        if (input.steps !== true || !store.parity.transition) return NOT_SIMULATED
        const { transition, total, next } = agentTransition(store.parity.transition, { query: str('query'), offset: Number(str('cursor') ?? 0), limit: SPECS_MCP_LIMITS.parityItems })
        return {
          project: { id: fixture.projectId, key: fixture.key, name: fixture.name },
          plans: [],
          plan: store.parity.id,
          items: [],
          transition,
          total,
          nextCursor: next === null ? null : String(next),
          url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/parity?plan=${store.parity.id}&view=steps`,
        }
      }
      case 'list_live_features': {
        // RPL-7 (mcp/tools/list-live-features.ts): which system counts in a place, with its rules alone, as specs/places/agent.ts tells it
        const { word = null, places = [], features = [] } = store.places ?? {}
        const cellOf = (f: SkillPlaces['features'][number], place: string): PlaceCell => f.states[place] ?? NOT_YET
        const listed = places.map((p) => {
          const count = (state: PlaceCell['state']) => features.filter((f) => cellOf(f, p.name).state === state).length
          return { id: p.id, name: p.name, group: null, live: count('live'), pilot: count('pilot'), state: null, since: null }
        })
        const head = { project: { id: fixture.projectId, key: fixture.key, name: fixture.name }, word, named: true, variant: null, feature: null, featuresInAll: features.length, url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/places` }
        const wanted = str('place')
        if (!wanted) return { ...head, place: null, places: listed, features: [], total: 0, nextCursor: null }
        const place = listed.find((p) => p.name.toLowerCase() === wanted.trim().toLowerCase() || p.id === wanted)
        if (!place) throw new Refusal('not_found', `The project has no such place. It has: ${places.map((p) => p.name).join(', ')}.`)
        const words = (str('query') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        const found = features.filter((f) => {
          const text = [f.title, ...f.rules.map((r) => r.text), ...f.old.flatMap((o) => [o.name, ...o.rules.map((r) => r.text)])].join(' ').toLowerCase()
          return words.every((w) => text.includes(w))
        })
        return {
          ...head,
          place,
          places: [],
          features: found.slice(0, SPECS_MCP_LIMITS.placeFeatures).map((f) => {
            const cell = cellOf(f, place.name)
            const counts = countsIn(cell.state, f.old.length > 0)
            return {
              name: f.name, title: f.title, ...cell, counts,
              now: counts === 'new' || counts === 'both' ? { rules: [...f.rules], more: 0 } : null,
              old: counts === 'new' ? [] : f.old.map((o) => ({ name: o.name, system: o.system, variant: null, rules: [...o.rules], more: 0 })),
            }
          }),
          total: found.length,
          nextCursor: null,
        }
      }
      case 'read_parity_folder': {
        // RPL-1.2 (mcp/tools/propose-parity.ts): the page of the plan as specs/parity/compare.ts makes it
        const plan = parityPlan()
        const { old, details, side } = paritySides(plan)
        const named = ((input.with as string[] | undefined) ?? []).map((id) => id.toLowerCase())
        const found = featuresOfPage(old, { ...(input.folder === undefined ? {} : { folder: input.folder as string | null }), again: input.again === true, ...(str('after') ? { after: str('after')! } : {}) })
        const head = { id: plan.id, name: plan.name, oldProject: plan.oldProject }
        const url = `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/parity?plan=${plan.id}`
        if (!found) return { plan: head, folder: null, features: [], new: [], others: [], next: null, left: 0, url }
        const page = 'missing' in found ? found : folderPage(old, found, details, side, named)
        if ('missing' in page) throw new Refusal('not_found', `${page.missing}: is not in the plan.`)
        return { plan: head, ...page, url }
      }
      case 'propose_parity': {
        const plan = parityPlan()
        const { old, details, side } = paritySides(plan)
        const checked = checkProposals(old, new Map([...details].map(([id, d]) => [id, d.rules])), side, input.features as ProposedFeature[])
        if (checked.issues.length > 0) throw new Refusal('invalid_input', `Nothing was proposed. ${checked.issues.map((i) => `${i.at} ${i.what}`).join('; ')}.`)
        for (const p of checked.proposals) plan.proposals.set(p.itemId, p)
        const then = paritySides(plan).old
        return {
          plan: { id: plan.id, name: plan.name },
          proposed: checked.proposals.map((p) => {
            const count = (result: 'same' | 'different') => p.rules.filter((r) => r.result === result).length
            return { item: p.itemId, name: p.name, with: p.features.map((f) => f.name), same: count('same'), different: count('different'), onlyOld: p.onlyOld, onlyNew: p.onlyNew }
          }),
          skipped: [],
          numbers: checked.numbers.map(({ item: _item, ...n }) => n),
          left: then.filter((f) => f.left).length,
          next: nextOf(then),
          url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/parity?plan=${plan.id}`,
        }
      }
      case 'propose_closing': {
        // RPL-9 (mcp/tools/propose-closing.ts): the points are checked as the service checks them, and wait for a person
        const plan = parityPlan()
        const { closing } = plan
        if (!closing) throw new Refusal('not_found', 'Nobody has started the list for closing the old system of this plan.')
        const points = input.points as ClosingProposedPoint[] | undefined
        if (points) {
          const checked = checkPoints(points, closing.points, new Map(docs().map((d) => [d.id, d.markdown])))
          if (checked.issues.length > 0) throw new Refusal('invalid_input', `Nothing was proposed. ${checked.issues.slice(0, 10).join(' ')}`)
          closing.proposed = checked.points
        }
        return {
          plan: { id: plan.id, name: plan.name },
          points: closing.points.map((p) => ({ point: p.id, kind: p.kind, name: p.name, unknown: p.unknown, proved: p.proofKind !== null })),
          proposed: points?.length ?? null,
          url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/parity?plan=${plan.id}&view=closing`,
        }
      }
      case 'check_platform_upgrade': {
        // IMP-9 (mcp/tools/check-platform-upgrade.ts): the words of the notes are looked for as the tool does it
        if (!may('document.edit')) throw new Refusal('forbidden', 'Only a person who may edit the documents of this project checks its upgrades.')
        if (!store.platformUpgrade) throw new Refusal('not_found', 'The project has no such upgrade.')
        const answer = checkUpgrade(store.platformUpgrade, input as SpecsMcpToolInput<'check_platform_upgrade'>, `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}`)
        if ('refused' in answer) throw new Refusal('invalid_input', answer.refused)
        said = upgradeNextStep(input as SpecsMcpToolInput<'check_platform_upgrade'>, { notNamed: answer.result.counts.notNamed, found: answer.result.total }) ?? ''
        return answer.result
      }
      case 'propose_question_sets': {
        // SCP-6 (mcp/tools/question-sets.ts): what is known, what is left out and the answers are the tool's own
        if (!may('document.edit')) throw new Refusal('forbidden', QUESTION_SETS_FORBIDDEN)
        const url = `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/question-sets`
        const kept = (store.questionSets ??= { known: { questions: [], points: [], topics: [] }, proposed: [], leftOut: [] })
        const sets = input.sets as ProposedSet[] | undefined
        if (!sets) return knownAnswer(kept.known, url).result
        const leftOut = leftOutOf(sets, kept.known)
        const made = setsToMake(sets, leftOut)
        kept.leftOut.push(...leftOut)
        kept.proposed.push(...made)
        // another call of the chat finds them in a set that nobody sent
        kept.known.questions.push(...made.flatMap((s) => s.questions.map((q) => ({ text: q.text, state: 'not_sent' as const, set: s.title, answers: [], point: q.openPoint ?? null }))))
        return proposedSetsAnswer(sets, made.map((s, n) => ({ id: fixtureId('question-set', String(kept.proposed.length + n)), title: s.title, forRole: s.role, questions: s.questions.length })), leftOut, url).result
      }
      case 'propose_merge': {
        // RPL-8 (mcp/tools/propose-merge.ts): the pages and the checks are the service's own
        const { merge } = store
        if (!merge) throw new Refusal('not_found', 'No products become one in this project.')
        const said = input.rows as SaidOfRow[] | undefined
        if (said) {
          const checked = checkSaid(merge.rows, said)
          if (checked.issues.length > 0) throw new Refusal('invalid_input', `Nothing was proposed. ${checked.issues.slice(0, 10).join(' ')}`)
          merge.said.push(...checked.said)
          const by = new Set(checked.said.map((x) => x.row))
          merge.rows = merge.rows.map((r) => (by.has(r.id) ? { ...r, toLookAt: false } : r))
        }
        const page = mergePage(merge.rows, said || !input.after ? {} : { after: input.after as string })
        if (!page) throw new Refusal('not_found', 'after: there is no such row any more. Leave it out to begin with the first.')
        return {
          merge: { id: merge.id, name: merge.name, products: merge.products },
          rows: said ? [] : page.rows,
          next: said ? null : page.next,
          left: said ? page.left + page.rows.length : page.left,
          proposed: said?.length ?? null,
          url: `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/merge?merge=${merge.id}`,
        }
      }
      default:
        return NOT_SIMULATED
    }
  }

  // ── RPL-1.2: the parity plan ──

  function parityPlan(): SkillParityPlan {
    if (!store.parity) throw new Refusal('not_found', 'The project has no parity plan yet. A person starts one on its parity page.')
    if (!may('document.edit')) throw new Refusal('forbidden', 'Only a person who may edit the documents of this project and read those of the old one pairs its features: say so, and answer from what you may read.')
    return store.parity
  }

  function paritySides({ shop, proposals }: SkillParityPlan): { old: OldFeature[]; details: Map<string, OldDetail>; side: NewFeature[] } {
    return {
      old: shop.old.map((f) => ({ id: f.id, name: f.name, depth: f.depth, left: !proposals.has(f.id) })),
      details: new Map(shop.old.map((f): [string, OldDetail] => [f.id, { rules: f.rules, code: [], before: proposals.has(f.id) ? { state: 'waiting', with: proposals.get(f.id)!.features.map((x) => x.name) } : null }])),
      side: shop.new.map((f) => ({ id: f.id, name: f.name, rules: f.rules, code: [] })),
    }
  }

  // ── FB-3: the feedback inbox ──

  function feedbackBase(): string {
    return `https://app.test/o/${fixture.org.slug}/specs/${fixture.key}/feedback`
  }

  function feedbackItemOf(key: string, field?: string): FixtureFeedbackItem {
    const item = fixture.feedback.find((f) => f.key === key)
    if (!item) throw new Refusal(field ? 'invalid_input' : 'not_found', `${key} is not a feedback item of ${fixture.key}.`)
    return item
  }

  function themeOf(key: string, field?: string): FixtureTheme {
    const theme = fixture.themes.find((t) => t.key === key)
    if (!theme) throw new Refusal(field ? 'invalid_input' : 'not_found', `${key} is not a feedback theme of ${fixture.key}${field ? ': list_feedback_themes lists them' : ''}.`)
    return theme
  }

  function openTheme(key: string, field: string): FixtureTheme {
    const theme = themeOf(key, field)
    if (theme.status === 'archived') throw new Refusal('invalid_input', `${key} is archived: name a theme that is not, or a new theme.`)
    return theme
  }

  function featureOf(name: string, field: string): FixtureDocument {
    const doc = docs().find((d) => d.kind === 'feature' && d.name === name)
    if (!doc) throw new Refusal('invalid_input', `${name} is not a feature of ${fixture.key}: list_spec_documents lists them by name (${field}).`)
    return doc
  }

  /** feedback.triage (feedback/authz.ts): a project Editor or above. */
  function mayTriage(): void {
    if (!feedbackActionsOf(role)?.has('feedback.triage')) throw new Refusal('forbidden', `Your role in ${fixture.key} does not allow triaging feedback (an Editor, Admin or Owner can): say in your answer what you would change.`)
  }

  /** A theme's items, oldest first. */
  function themeItems(theme: FixtureTheme): FixtureFeedbackItem[] {
    return fixture.feedback.filter((f) => f.theme === theme.key)
  }

  /** SCP-8: a drafted case as `checkCaseDraft` takes it. */
  function caseDraftOf(raw: Record<string, unknown>): CaseDraftInput {
    const amount = (f: 'people' | 'valueAmount' | 'cost') => {
      const n = raw[f] as CaseDraftNumber | { size: string } | undefined
      return n && 'amount' in n ? [[f, n] as const] : []
    }
    return { texts: THEME_CASE_TEXT_FIELDS.flatMap((f) => (typeof raw[f] === 'string' ? [[f, raw[f] as string] as const] : [])), numbers: [...amount('people'), ...amount('valueAmount'), ...amount('cost')] }
  }

  /** The texts a drafted case's numbers may name: the theme's own and its items'. */
  function caseSourcesOf(theme: FixtureTheme): Map<string, string> {
    const items = themeItems(theme)
    return new Map([[theme.key, caseThemeSource({ ...theme, items: items.length })], ...items.map((i) => [i.key, `${i.title}\n${i.body}`] as const)])
  }

  function countsOf(items: readonly FixtureFeedbackItem[]) {
    const triaged = items.filter((i) => i.status === 'triaged').length
    return { total: items.length, new: items.length - triaged, triaged, planned: 0, done: 0, declined: 0, duplicate: 0 }
  }

  function lastItemAt(items: readonly FixtureFeedbackItem[]): string | null {
    const last = items.at(-1)
    return last ? new Date(last.createdAt).toISOString() : null
  }

  /** The newest quotes first, with their item's key. */
  function newestQuotes(items: readonly FixtureFeedbackItem[], max: number) {
    return items
      .filter((i) => i.quote)
      .reverse()
      .slice(0, max)
      .map((i) => ({ item: i.key, text: i.quote! }))
  }

  function themeFields(t: FixtureTheme) {
    const feature = t.feature ? docs().find((d) => d.kind === 'feature' && d.name === t.feature) : null
    return {
      key: t.key,
      title: t.title,
      description: t.description,
      status: t.status,
      type: t.type,
      priority: t.priority,
      feature: feature ? { name: feature.name!, title: feature.title } : null,
      assignee: null,
      labels: [],
    }
  }

  /** A theme as `list_feedback_themes` lists it (FB-1's three newest quotes, FB-2's first characters of its brief). */
  function themeListed(t: FixtureTheme) {
    const items = themeItems(t)
    const brief = t.brief === null ? null : t.brief.slice(0, SPECS_MCP_LIMITS.themeBriefChars)
    return {
      ...themeFields(t),
      counts: countsOf(items),
      quoteCount: items.filter((i) => i.quote).length,
      quotes: newestQuotes(items, FEEDBACK_QUOTE_LIMITS.perThemeInTools),
      brief,
      briefTruncated: t.brief !== null && t.brief.length > SPECS_MCP_LIMITS.themeBriefChars,
      lastItemAt: lastItemAt(items),
      url: `${feedbackBase()}/themes/${t.key}`,
      // FDB-1: nobody looked at a fixture's theme yet
      verdict: null,
    }
  }

  /** A feedback write in a chat: a `feedback` proposal of the answer (nothing changes until a person applies it). */
  function feedbackProposal(turn: SkillTurn, tool: FeedbackWriteTool, input: Record<string, unknown>, out: Record<string, unknown>): unknown {
    const made = propose(turn, tool, input, 'feedback') as { proposal: { id: string } }
    return { proposal: { id: made.proposal.id }, ...out }
  }

  function projectOut() {
    return { id: fixture.projectId, key: fixture.key, name: fixture.name }
  }

  /** RPO-13: whether pushes to each repository are checked against the documents (automations/code-drift-offer.ts; the fixtures' are all on GitHub). */
  function codeDriftOf() {
    const isOn = (r: FixtureRepository) => store.codeDriftOn?.includes(r.fullName) === true
    return { on: repositories.filter(isOn).map((r) => r.fullName), off: repositories.filter((r) => !isOn(r)).map((r) => r.fullName), cannot: [] }
  }

  /** `codeRunOfChat` (specs/agent-chat/workflow-caps.ts): what the run that this chat follows is about, while it is not done. */
  function codeRunOfChat(): 'prototype' | 'code' | null {
    const state = store.workflows.get('reverse_engineering')?.state
    const follows = (name: string) => WORKFLOW_SKILL_SOURCES[skillOf(name)?.skillSource ?? ''] === 'reverse_engineering'
    if (!state || state.step === 'done' || !turns.some((t) => [t.chosen, ...t.reads].some((n) => n !== null && follows(n)))) return null
    return state.mode === 'prototype' ? 'prototype' : 'code'
  }

  /**
   * BRN-2.2: where each document a saved Reverse engineering run names is now, as workflow-state.ts finds it: a project
   * document of that name (any case), else a proposal of an answer that stands, else missing; the report is a note.
   * BRN-1: a reference names a document by its name, its title, or the name its title gives.
   */
  function heldOf(state: Record<string, unknown>) {
    const features = Array.isArray(state.features) ? (state.features as Array<Record<string, unknown>>) : []
    // SCP-13: a run about a prototype writes a spec for each feature, whose name is the spec's address
    if (state.mode === 'prototype') {
      const isNamed = (slug: string | undefined, title: string, name: string) => slug === name || title.toLowerCase() === name
      const documents = features.map((f) => {
        const name = String(f.name).toLowerCase()
        const created = docs().some((d) => d.spec && isNamed(d.spec.slug, d.spec.title, name))
        const status: 'created' | 'proposed' | 'missing' = created ? 'created' : store.proposals.some((p) => p.type === 'spec' && isNamed(p.name, p.title ?? '', name)) ? 'proposed' : 'missing'
        return { name: String(f.name), status }
      })
      return { documents, report: null }
    }
    const names = (row: { name?: string | null; title?: string | null }, ref: string) => {
      const own = ref.toLowerCase()
      return [own, docNameOf(ref)].includes(row.name?.toLowerCase() ?? '') || row.title?.toLowerCase() === own
    }
    const has = (name: string, note: boolean) => store.proposals.some((p) => (note ? p.name === name.toLowerCase() : names(p, name)) && (p.type === 'note') === note && p.type !== 'spec')
    const seen = new Set<string>()
    const documents: Array<{ name: string; status: 'created' | 'proposed' | 'missing' }> = []
    for (const name of [...features.flatMap((f) => [f.featureDocument, f.designDocument]), state.overview].filter((n): n is string => typeof n === 'string')) {
      if (seen.has(name.toLowerCase())) continue
      seen.add(name.toLowerCase())
      const created = docs().some((d) => !d.spec && names(d, name))
      documents.push({ name, status: created ? 'created' : has(name, false) ? 'proposed' : 'missing' })
    }
    const report = typeof state.report === 'string' ? state.report : null
    const reportStatus = report === null ? null : allNotes().some((n) => n.name.toLowerCase() === report.toLowerCase()) ? 'created' : has(report, true) ? 'proposed' : 'missing'
    return { documents, report: reportStatus }
  }

  /** RUL-2: `rules` of `get_code_coverage`: the sum of the feature documents' numbers, once anybody said anything of a rule. */
  function rulesOfFeatures(): { rules?: { features: number; counts: RuleCertaintyCounts } } {
    const counts = { ...NO_RULES }
    for (const own of store.rules.values()) for (const key of Object.keys(counts) as Array<keyof RuleCertaintyCounts>) counts[key] += own[key]
    return isMarked(counts) ? { rules: { features: [...store.rules.values()].filter((c) => rulesIn(c) > 0).length, counts } } : {}
  }

  /**
   * BRN-2.1's code coverage of the fixture's repositories: each one's files as a tree, the code links of the project's
   * documents into it (`#[[file:…]]`, `#[[folder:…]]` and links from the repository's root; RPO-1: into the one a link
   * names, else the first), the project's own document folders not counted.
   */
  function coverage() {
    const links = docs()
      .filter((d) => d.kind !== 'skill')
      .flatMap((d) =>
        linksOfMarkdown(d.markdown, d.kind as SpecDocumentKind)
          .map((l) => resolveLink(l, '', new Map()))
          .filter((r) => r !== null && r.kind === 'code' && r.targetPath !== null)
          .map((r) => ({ documentId: d.id, targetPath: r!.targetPath!, repository: (r!.repository ?? fixture.repository ?? '').toLowerCase() })),
      )
    const documents = new Set<string>()
    const counted = repositories.map((repo) => {
      const files = new Map(repo.files.map((p) => [p, { sha: FIXTURE_COMMIT, size: null, type: 'blob' as const }]))
      const folders = new Set(repo.files.flatMap((p) => p.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))
      const own = links.filter((l) => l.repository === repo.fullName.toLowerCase())
      const n = coverageOf({ files, folders, truncated: false }, own, { folders: ['.nexgile/specs', '.nexgile/steering'], files: new Set(), tests: true })
      for (const d of n.documents) documents.add(d)
      return {
        repositoryId: repo.id,
        fullName: repo.fullName,
        defaultBranch: 'main',
        commitSha: FIXTURE_COMMIT,
        files: n.files,
        covered: n.covered,
        rootFiles: n.rootFiles,
        leftOut: { ...n.leftOut, asText: n.leftOut.asText ?? [], manyUnknown: manyUnknownTypes(n.files, n.leftOut) },
        newlyLeftOut: null,
        documents: n.documents.size,
        links: own.length,
        folders: n.folders,
        foldersTruncated: n.foldersTruncated,
        uncovered: n.uncovered,
        uncoveredTruncated: n.uncoveredTruncated,
        truncated: false,
        partlyIndexed: null,
        error: null,
      }
    })
    const sum = (of: 'files' | 'covered') => counted.reduce((n, r) => n + r[of], 0)
    return { repositories: counted, totals: { files: sum('files'), covered: sum('covered'), documents: documents.size }, paused: false }
  }

  /** RVW-1: the other place of a finding, as comment-kinds.ts looks it up: a document or a file the person opens, with the words and the criterion it names. */
  function checkOther(other: Record<string, unknown>): void {
    const { documentId, fileId, anchor: at, quote } = other as { documentId?: string; fileId?: string; anchor?: string; quote?: string }
    if (documentId) {
      const doc = docs().find((d) => d.id === documentId) ?? noteDocuments().find((d) => d.id === documentId)
      if (!doc) throw new Refusal('invalid_input', 'other.documentId: is not a document you can open')
      if (at && !resolveSourceAnchor(at, sourceAnchorsOf(doc.markdown, doc.kind))) throw new Refusal('invalid_input', 'other.anchor: is not a criterion, requirement or heading of that document')
      const problem = quote ? anchorProblem(doc.markdown, { exact: quote }) : null
      if (problem === 'anchor_not_found') throw new Refusal('invalid_input', 'other.quote: is not in that document')
      if (problem && other.offer) throw new Refusal('invalid_input', 'other.quote: stands more than once in that document: quote more of it, so that the change has one place')
    } else if (fileId) {
      const note = allNotes().find((n) => n.id === fileId)
      if (!note || anchorProblem(note.markdown, { exact: quote ?? '' }) === 'anchor_not_found') throw new Refusal('source_refused', 'other: the file was not found, or it does not hold these words.')
    }
  }

  function anchor(doc: FixtureDocument, quote: QuotedPassage, replacement?: string): void {
    const problem = anchorProblem(doc.markdown, quote, replacement)
    if (problem === 'anchor_not_found') throw new Refusal('anchor_not_found', `The quoted text was not found in ${doc.title}. Read the document again and quote it exactly.`)
    if (problem === 'anchor_ambiguous') throw new Refusal('anchor_ambiguous', `The quoted text occurs more than once in ${doc.title}: add a prefix or a suffix.`)
  }

  /**
   * TRC-1: a call's sources, as mcp/tools/named-sources.ts checks them: first each one's words in its note (or in a file
   * a question attached), then each one's place in the text (`kind`, `markdown`). With knowledge off they are not kept.
   */
  function checkSources(named: NamedSource[] | undefined, kind: string, markdown: string, before = ''): void {
    if (!named?.length || !switches.knowledge) return
    const texts = new Map([
      ...messages.flatMap((m) => (m.role === 'person' ? m.attachments.map((a) => [a.id, a.text] as const) : [])),
      ...allNotes().map((n) => [n.id, n.markdown] as const),
    ])
    const refusedAs = (problemOf: (s: NamedSource) => RefusedSource['problem'] | null) => {
      const refused = named.flatMap((s, index) => {
        const problem = problemOf(s)
        return problem ? [{ index, problem }] : []
      })
      if (refused.length > 0) throw new Refusal('source_refused', sourcesRefusedText({ sources: named, evidence: [], concluded: [] }, refused))
    }
    refusedAs((s) => {
      // REG-4: an assumption the agent proposed or read
      if (s.cell) {
        // DBR-2: a value of a configuration table
        const found = switches.configTables === false ? [] : tablesNamed(configTables.map((t) => t.table), s.cell.table, s.cell.system)
        const cell = found.length === 1 ? cellIn(found[0]!, configTables.find((t) => t.table === found[0])!.rows, s.cell) : { refused: 'config_table_not_found' as const }
        return 'refused' in cell ? cell.refused : null
      }
      if (s.point !== undefined) return store.points.some((p) => `OP-${p.number}` === s.point && p.state !== 'wrong' && p.state !== 'dismissed') ? null : 'not_found'
      if (s.ticket !== undefined) {
        const said = switches.ticketComments === false ? undefined : copiedWords(fixture, s.ticket, s.comment)
        const found = said && quoteIndex(said.passages).find(s.quote ?? '')
        return found === undefined ? 'not_found' : typeof found === 'string' ? QUOTE_PROBLEMS[found] : null
      }
      const text = texts.get(s.fileId ?? '')
      if (text === undefined) return 'not_found'
      if (text === null) return 'no_text'
      const found = quoteIndex(noteSections(text)).find(s.quote ?? '', s.section)
      return typeof found === 'string' ? QUOTE_PROBLEMS[found] : null
    })
    const places = sourceAnchorsOf(markdown, kind)
    refusedAs((s) => {
      const place = resolveSourceAnchor(s.anchor, places)
      if (!place) return 'anchor_not_found'
      if (isAmbiguousAnchor(s.anchor, place)) return 'anchor_repeated'
      return changedPlaces(before, markdown, kind, [place]).has(place.id) ? null : 'anchor_unchanged'
    })
  }

  /** Named lines compared with the file of the fixture's repository, as `specs/rule-evidence/check.ts` does; null when they are there. DBR-7: a test that is switched off is refused. */
  function linesRefused(e: NamedLines): Omit<RefusedSource, 'index'> | null {
    const range = { from: Math.min(e.lineFrom, e.lineTo ?? e.lineFrom), to: Math.max(e.lineFrom, e.lineTo ?? e.lineFrom) }
    const quote = withoutLineNumbers(e.quote)
    const atOnce = refusedAtOnce(range, quote)
    if (atOnce) return atOnce
    const repository = e.repository === undefined ? repositories[0] : repositories.find((r) => r.fullName.toLowerCase() === e.repository!.toLowerCase())
    if (!repository) return { problem: 'repository_not_connected' }
    const text = repositoryFileText(fixture, repository.fullName, e.path)
    if (text === null) return { problem: 'file_not_found' }
    const lines = codeLinesOf(text)
    const found = checkQuote({ lines, inWords: () => rulesInWords(e.path, text) }, range, quote)
    if (!found.ok) return { problem: CODE_PROBLEMS[found.problem], ...(found.places.length > 0 ? { places: found.places } : {}), lines: found.lines, ...(exportLanguageOf(text) === undefined ? {} : { export: true as const }) }
    const off = isTestPath(e.path) ? switchedOff(e.path, lines, range.from, range.to) : null
    return off ? { problem: 'test_off', places: [{ from: off.line, to: off.line }] } : null
  }

  /**
   * RUL-1.3: a call's evidence checked as `named-sources.ts` and `specs/rule-evidence/check.ts` do: the lines each piece
   * names compared with the file of the fixture's repository, then its rule with the text. One wrong piece refuses the call.
   */
  function checkEvidence(named: NamedEvidence[] | undefined, kind: string, markdown: string, before = ''): void {
    if (!named?.length || switches.evidence === false) return
    const refuse = (of: (e: NamedEvidence) => Omit<RefusedSource, 'index'> | null) => {
      const refused = named.flatMap((e, index) => {
        const why = of(e)
        return why ? [{ index, ...why }] : []
      })
      if (refused.length > 0) throw new Refusal('source_refused', sourcesRefusedText({ sources: [], evidence: named, concluded: [] }, refused))
    }
    refuse(linesRefused)
    const places = sourceAnchorsOf(markdown, kind)
    refuse((e) => {
      const place = resolveSourceAnchor(e.rule, places)
      if (!place) return { problem: 'anchor_not_found' }
      if (isAmbiguousAnchor(e.rule, place)) return { problem: 'anchor_repeated' }
      return changedPlaces(before, markdown, kind, [place]).has(place.id) ? null : { problem: 'anchor_unchanged' }
    })
  }

  /** RUL-2: the rules a call says it concluded, as `namedConclusions` and `placeSources` check them: only a feature's, each in the text. */
  function checkStates(states: NamedRuleState[] | undefined, kind: string, markdown: string, before = ''): void {
    if (!states?.length) return
    if (kind !== 'feature') throw new Refusal('invalid_input', 'states: only the rules of a feature document have one. Leave states out.')
    const concluded = states.flatMap((s, index) => (s.state === 'concluded' ? [{ rule: s.rule, reason: s.reason!, index }] : []))
    const places = sourceAnchorsOf(markdown, kind)
    const refused = concluded.flatMap((c, index): RefusedSource[] => {
      const place = resolveSourceAnchor(c.rule, places)
      if (!place) return [{ index, problem: 'anchor_not_found' }]
      if (isAmbiguousAnchor(c.rule, place)) return [{ index, problem: 'anchor_repeated' }]
      return changedPlaces(before, markdown, kind, [place]).has(place.id) ? [] : [{ index, problem: 'anchor_unchanged' }]
    })
    if (refused.length > 0) throw new Refusal('source_refused', sourcesRefusedText({ sources: [], evidence: [], concluded }, refused))
  }

  const chat: SkillChat = {
    fixture,
    role,
    switches,
    turns,
    notes,
    async ask(question, model, opts = {}) {
      const chosen = opts.chosen ? skillOf(opts.chosen) : null
      if (opts.chosen && !chosen) throw new Error(`no skill ${opts.chosen} in the fixture ${fixture.folder}`)
      const attachments = (opts.attachments ?? []).map((name) => {
        const a = typeof name === 'string' ? fixture.attachments.find((x) => x.name === name) : name
        if (!a) throw new Error(`no attachment ${name} in the fixture ${fixture.folder}`)
        return a.text === null ? a : { ...a, text: kept(a.text) }
      })
      return run({ role: 'person', text: question, chosen: chosen ?? null, attachments, newChange: opts.newChange }, model, opts.maxSteps ?? 40)
    },
    async answer(given, model, opts = {}) {
      const last = turns.at(-1)
      if (!last?.card) throw new Error('the last answer asked no questions')
      const card = last.card
      const named = new Set((given.answers ?? []).map((a) => a.question))
      const defaults: NonNullable<SkillCardAnswers['answers']> = given.keepDefaults
        ? card.flatMap((q, i) => (q.kind === 'choice' && q.preselected === true && q.recommended !== null && !named.has(i + 1) ? [{ question: i + 1, option: q.options.findIndex((o) => o.id === q.recommended) + 1 }] : []))
        : []
      const answers: AgentChatAnswers = {
        messageId: fixtureId(fixture.folder, 'answer', String(last.index)),
        skipped: given.skipped ?? false,
        answers: [...(given.answers ?? []), ...defaults].map((a) => {
          const q = card[a.question - 1]
          if (!q) throw new Error(`the card has no question ${a.question}`)
          if (a.option === undefined) return { questionId: q.id, text: a.text ?? '' }
          if (q.kind !== 'choice') throw new Error(`question ${a.question} has no options`)
          const option = typeof a.option === 'number' ? q.options[a.option - 1] : q.options.find((o) => o.label === a.option)
          if (!option) throw new Error(`question ${a.question} has no option ${String(a.option)}`)
          return { questionId: q.id, optionId: option.id }
        }),
        ...(given.note !== undefined ? { note: given.note } : {}),
      }
      const checked = checkedAnswers(card, answers)
      return run({ role: 'person', text: renderAgentChatAnswers(card, checked), chosen: null, attachments: [], newChange: opts.newChange }, model, opts.maxSteps ?? 40)
    },
    apply(proposalId, turnIndex) {
      const turn = turnIndex === undefined ? turns.at(-1) : turns[turnIndex]
      const proposal = turn?.proposals.find((p) => p.id === proposalId)
      if (!proposal) throw new Error(`no proposal ${proposalId}`)
      if (proposal.tool !== 'propose_document' || proposal.input.type !== 'note') throw new Error('the harness applies only a proposed note')
      const id = fixtureId(fixture.folder, 'applied-note', String(turn!.index), proposalId)
      const note: FixtureNote = { id, name: String(proposal.input.title), markdown: String(proposal.input.markdown), documentId: fixtureId(fixture.folder, 'applied-note-document', id) }
      notes.push(note)
      store.notes.push(note)
      return note
    },
    stop() {
      const turn = turns.at(-1)
      if (!turn) throw new Error('no answer to stop')
      turn.proposals = []
      turn.endedBy = 'stopped'
      store.proposals = store.proposals.filter((p) => p.turn !== turn)
    },
    store,
    create(proposalId, turnIndex) {
      const turn = turnIndex === undefined ? turns.at(-1) : turns[turnIndex]
      const proposal = turn?.proposals.find((p) => p.id === proposalId)
      if (!proposal) throw new Error(`no proposal ${proposalId}`)
      if (proposal.tool !== 'propose_document' || proposal.input.type === 'note') throw new Error('chat.create makes a proposed spec or project document (a note is chat.apply)')
      const made = createdDocuments(fixture, proposal, turn!.index)
      // GRN-5.1: a feature lands under the feature its proposal names (by name; one gone puts it at the top)
      const parentName = proposal.input.type === 'feature' && typeof proposal.input.parent === 'string' ? proposal.input.parent : null
      for (const d of made) if (parentName) d.parentId = docs().find((x) => x.kind === 'feature' && !x.spec && x.name === parentName)?.id ?? null
      store.documents.push(...made)
      if (proposal.input.type === 'feature') {
        // the platform compared each piece of evidence with its file when the call came: a rule with one is read
        const rules = proposedRules([{ message: '', text: '', card: null, proposals: [], calls: [{ name: 'propose_document', accepted: true, arguments: proposal.input }] }])
        store.rules.set(made[0]!.id, countRules(rules.map((r) => (r.evidence.length > 0 ? 'read' : r.concluded ? 'concluded' : 'without_evidence'))))
      }
      return made
    },
    workItems,
    items: allItems,
    applyItemChanges(proposalId, turnIndex) {
      const turn = turnIndex === undefined ? turns.at(-1) : turns[turnIndex]
      const proposal = turn?.proposals.find((p) => p.id === proposalId)
      if (!proposal) throw new Error(`no proposal ${proposalId}`)
      if (proposal.tool !== 'propose_work_item_changes') throw new Error(`${proposalId} is not a work item changes proposal`)
      if (!may('workItem.write')) return { refused: 'forbidden' }
      const items = allItems()
      const changes = (proposal.input.changes as Array<{ item: string; phase?: string | null; cancel?: boolean; duplicateOf?: string }>).map((c) => ({
        item: itemByRef(items, c.item)!,
        phaseId: c.phase === undefined ? undefined : c.phase === null ? null : phaseByRef(fixture.phases, c.phase)!.id,
        cancel: c.cancel === true,
        kept: c.duplicateOf !== undefined ? itemByRef(items, c.duplicateOf) : null,
      }))
      // as applyItemChanges: checked again against the items now, then all made
      const problems = phaseOrderProblems(
        items.map((i) => ({ id: i.id, key: i.key, phaseId: i.phaseId ?? null, waitsFor: i.waitsFor ?? [], canceled: i.status === 'canceled' })),
        fixture.phases,
        changes.map((c) => ({ itemId: c.item.id, ...(c.phaseId !== undefined ? { phaseId: c.phaseId } : {}), ...(c.cancel ? { cancel: true } : {}) })),
        new Set(changes.filter((c) => c.phaseId !== undefined).map((c) => c.item.id)),
      )
      if (problems.length > 0) return { refused: `phase_order: ${problems.map(phaseOrderProblemText).join('; ')}` }
      if (changes.some((c) => c.kept && c.kept.status === 'canceled')) return { refused: 'duplicate_canceled' }
      for (const c of changes) {
        if (c.phaseId !== undefined) c.item.phaseId = c.phaseId
        if (c.cancel) c.item.status = 'canceled'
        c.item.version = (c.item.version ?? 1) + 1
        if (c.kept) {
          c.item.comments = [...(c.item.comments ?? []), mergedIntoNote(c.kept.key)]
          c.kept.comments = [...(c.kept.comments ?? []), mergedFromNote(c.item.key)]
        }
      }
      return { changed: changes.map((c) => c.item.key) }
    },
    applyWorkItems(proposalId, turnIndex) {
      const turn = turnIndex === undefined ? turns.at(-1) : turns[turnIndex]
      const proposal = turn?.proposals.find((p) => p.id === proposalId)
      if (!proposal) throw new Error(`no proposal ${proposalId}`)
      if (proposal.tool !== 'propose_work_items') throw new Error(`${proposalId} is not a work items proposal`)
      const source = typeof proposal.input.source === 'string' ? proposal.input.source.toLowerCase() : null
      const doc = source ? docs().find((d) => d.id === source) : undefined
      const spec = doc?.spec?.slug ?? (typeof proposal.input.spec === 'string' ? (specOf(proposal.input.spec)?.slug ?? null) : null)
      const linked = source ? linkedTitlesOf(source) : new Map<string, string>()
      const created: ExtractedWorkItem[] = []
      const duplicates: string[] = []
      for (const given of proposal.input.items as Array<{ title: string; purpose?: string; acceptance?: string[]; outOfScope?: string; type?: ExtractedWorkItem['type']; status?: ExtractedWorkItem['status']; link?: { url: string; title?: string } }>) {
        const duplicate = linked.get(titleKey(given.title)) ?? (given.link && ticketsLinked([{ link: given.link }]).get(given.link.url)?.workItem)
        if (duplicate) {
          duplicates.push(duplicate)
          continue
        }
        const n = allItems().length + 1
        const item: ExtractedWorkItem = {
          id: fixtureId(fixture.folder, 'applied-item', String(turn!.index), proposalId, String(n)),
          key: `${fixture.key}-${n}`,
          title: given.title.trim(),
          status: given.status ?? 'backlog',
          ...(given.type ? { type: given.type } : {}),
          spec,
          documentIds: source ? [source] : [],
          purpose: given.purpose?.trim() || null,
          acceptance: given.acceptance ?? [],
          outOfScope: given.outOfScope?.trim() || null,
          // BRN-6: stored normalised, as the tool and WI-7 store it
          ...(given.link ? { link: { url: normalizeExternalUrl(given.link.url)!, title: given.link.title?.trim() || null } } : {}),
        }
        workItems.push(item)
        created.push(item)
        if (source) linked.set(titleKey(item.title), item.key)
      }
      return { created, duplicates }
    },
  }
  return chat
}

/**
 * SYNC-1.2: the code links of the fixture's documents as SPC-09 stores them: each Markdown link to a path of the
 * repository (`/src/a.ts`, `src/a.ts#L2-L4`), its line anchor apart, in the order `linksCovering` reads them (project
 * documents first, then by spec, kind and name). A fixture writes its links from the repository's root.
 */
export function fixtureLinks(documents: readonly FixtureDocument[]): CoveringLink[] {
  const links: CoveringLink[] = []
  const ordered = documents
    .filter((d) => d.kind !== 'skill')
    .map((d, i) => ({ d, i }))
    .sort((a, b) => Number(a.d.spec !== null) - Number(b.d.spec !== null) || (a.d.spec?.slug ?? '').localeCompare(b.d.spec?.slug ?? '') || a.d.kind.localeCompare(b.d.kind) || a.i - b.i)
  for (const { d } of ordered) {
    for (const m of d.markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
      const href = m[1]!
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) continue
      const [path, fragment] = href.split('#', 2) as [string, string | undefined]
      const target = normaliseRepoPath(decodeURIComponent(path))
      if (!target) continue
      const lines = /^L(\d+)(?:-L(\d+))?$/.exec(fragment ?? '')
      links.push({
        documentId: d.id,
        kind: d.kind,
        title: d.title,
        specSlug: d.spec?.slug ?? null,
        specTitle: d.spec?.title ?? null,
        target,
        lineFrom: lines ? Number(lines[1]) : null,
        lineTo: lines?.[2] ? Number(lines[2]) : null,
        status: 'unchecked',
        releaseId: null,
      })
    }
  }
  return links
}

const NOT_SIMULATED = Symbol('not simulated')

/** GRN-1.1's tools, off with `specs.agent_workflows`, and what they answer a person who may not suggest. */
const WORKFLOW_TOOLS = ['get_workflow_state', 'set_workflow_state']
const WORKFLOW_NOT_SUGGESTER = 'Only people who may suggest in this project (Commenters and above) can follow a guided workflow in it. A Commenter gets no new document from it either: tell the person to ask a project admin for the Editor role.'

/**
 * The documents a person makes with Create on a proposal, its suggestions accepted (agent-chat/proposals.ts): a spec's
 * requirements, design and tasks (the first of them starting with its title only, then the proposed text; the others
 * their starter text), or a project document with its title and the proposed text.
 */
function createdDocuments(fixture: SkillFixture, proposal: SkillProposal, turn: number): FixtureDocument[] {
  const input = proposal.input as { type: string; title: string; markdown: string; name?: string; specType?: 'feature' | 'bugfix'; flow?: string }
  const id = (...parts: string[]) => fixtureId(fixture.folder, 'created', String(turn), proposal.id, ...parts)
  const body = (heading: string) => `${heading}\n\n${agentChatDocumentSections(input.markdown).join('\n\n')}\n`
  if (input.type === 'spec') {
    const type = input.specType ?? 'feature'
    const slug = slugifySpecName(input.title)
    const spec: FixtureSpec = { id: id('spec'), slug, title: input.title, type }
    const first: SpecDocKind = type === 'bugfix' ? 'bugfix' : input.flow === 'design-first' ? 'design' : 'requirements'
    const kinds: SpecDocKind[] = type === 'bugfix' ? ['bugfix', 'design', 'tasks'] : ['requirements', 'design', 'tasks']
    return kinds.map((kind) => {
      const markdown = kind === first ? body(starterTitleOnly(kind, input.title, type, fixture.language).trimEnd()) : buildStarterDocument(kind, input.title, undefined, type, undefined, undefined, { language: fixture.language })
      return { id: id('spec', kind), kind, title: /^# +(.+?)\s*$/m.exec(markdown)?.[1] ?? kind, name: null, spec, markdown, revision: 1, skillSource: null }
    })
  }
  const name = input.name ?? docNameOf(input.title)!
  if (input.type !== 'feature' && input.type !== 'product' && input.type !== 'steering' && input.type !== 'system_design') throw new Error(`chat.create does not make a ${input.type} document yet`)
  return [{ id: id(input.type, name), kind: input.type, title: input.title, name, spec: null, markdown: body(`# ${input.title}`), revision: 1, skillSource: null }]
}

/** DBR-4.2: what the runner answers to a question of the graph: always a text, also when nothing is found. */
async function askGraph(graph: SkillCodeGraph, turn: SkillTurn, step: number, tool: SkillGraphTool, call: SkillModelCall): Promise<SkillToolCall> {
  const base = { turn: turn.index, step, name: call.name, arguments: call.arguments }
  const args = graphArguments(tool, call.arguments)
  if (!args.success) return { ...base, accepted: false, code: 'invalid_input', message: args.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), result: null, simulated: false }
  return { ...base, accepted: true, code: null, message: 'accepted', result: await graph.ask(tool, args.data), simulated: true }
}

/** SSK-2.2: the kind of writing each type of new document is (propose.ts). */
const DOCUMENT_TYPE_RULES: Record<string, SkillRuleAction | null> = { spec: 'requirements.write', system_design: 'design.write', note: 'knowledge.write', product: null, steering: null, feature: null }

const searchWords = (query: string): string[] => [...new Set(query.toLowerCase().match(/[\p{L}\p{N}._/-]*[\p{L}\p{N}][\p{L}\p{N}._/-]*/gu) ?? [])]

/** The files with one of `words`, those with the most first: a passage is a file, its line the first with the most words. */
function searchTexts(files: ReadonlyArray<readonly [path: string, text: string]>, words: readonly string[]) {
  const has = (text: string) => words.filter((w) => text.toLowerCase().includes(w)).length
  return files
    .flatMap(([path, text]) => {
      const lines = text.split('\n')
      const matched = has(text)
      if (matched === 0) return []
      const best = Math.max(...lines.map(has))
      const line = lines.findIndex((l) => has(l) === best) + 1
      return [{ path, startLine: 1, endLine: lines.length, line, symbols: [], matched, text: lines.slice(Math.max(0, line - 2), line + 3).join('\n') }]
    })
    .sort((x, y) => y.matched - x.matched)
}

/** The tools a turn offers with these switches: the chat's client's (writes with `specs:write`), less those switched off. */
export function offeredTools(switches: SkillChatSwitches): string[] {
  if (!switches.tools) return []
  const listed = allowedToolsOf(SPECS_AGENT_CLIENT_ID, switches.writes ? ['specs:read', 'specs:write'] : ['specs:read']) ?? []
  return listed.filter(
    (t) =>
      (switches.knowledge || !KNOWLEDGE_TOOLS.includes(t)) &&
      (switches.questions || t !== 'ask_questions') &&
      (switches.skills || !SKILL_TOOLS.includes(t)) &&
      (switches.testCases || t !== 'propose_test_cases') &&
      (switches.itemChanges || t !== 'propose_work_item_changes') &&
      (switches.differences !== false || t !== 'report_difference') &&
      (switches.wireframes !== false || t !== 'propose_wireframe') &&
      (switches.drawings !== false || t !== 'propose_drawing') &&
      (switches.summaries !== false || t !== 'propose_summary') &&
      (switches.contracts !== false || t !== 'propose_contract') &&
      (switches.terms !== false || (t !== 'list_terms' && t !== 'propose_terms')) &&
      (switches.quality !== false || (t !== 'list_quality_questions' && t !== 'suggest_quality_targets')) &&
      (switches.measurements !== false || (t !== 'list_measurements' && t !== 'suggest_measured_targets')) &&
      (switches.parity !== false || (t !== 'read_parity_folder' && t !== 'propose_parity')) &&
      // SCP-9: the harness's organisation has no Git connection, so no templates
      t !== 'list_repository_templates' &&
      // RPL-6: nor differences of compared runs
      t !== 'propose_difference_reasons' &&
      // LRN-3: nor runs of an automation
      t !== 'note_for_next_run' &&
      // SOU-1: nor a long recovery run
      t !== 'note_only_on_paper' &&
      // WHL-3: nor the branch of one
      t !== 'read_run_page' &&
      !['read_learning_places', 'note_learning_patterns', 'propose_improvement'].includes(t) &&
      // RPL-5: the harness's project has no plan for a switch-over
      t !== 'propose_cutover' &&
      (switches.closing === true || t !== 'propose_closing') &&
      (switches.platformUpgrades === true || t !== 'check_platform_upgrade') &&
      (switches.merge === true || t !== 'propose_merge') &&
      (switches.demands !== false || !isDemandTool(t)) &&
      (switches.topics !== false || !isTopicTool(t)) &&
      (switches.questionSets !== false || t !== 'propose_question_sets') &&
      (switches.variants !== false || t !== 'suggest_from_copy') &&
      (switches.goals !== false || t !== 'propose_goal_links') &&
      (switches.points !== false || (t !== 'list_open_points' && t !== 'propose_open_point')) &&
      (switches.workflows || !WORKFLOW_TOOLS.includes(t)) &&
      (switches.feedback || !(FEEDBACK_WRITE_TOOLS as readonly string[]).includes(t)) &&
      (switches.security !== false || t !== 'report_security_finding') &&
      (switches.trackerItems !== false || t !== 'list_tracker_items') &&
      ((switches.trackerItems !== false && switches.ticketComments !== false) || (t !== 'read_tracker_item' && t !== 'read_ticket_file')) &&
      (switches.frames !== false || t !== 'read_frames') &&
      (switches.configTables !== false || t !== 'read_config_tables') &&
      (switches.codeReleases !== false || (t !== 'open_code_release' && t !== 'compare_code_releases')),
  )
}


const CATEGORY_ORDER = new Map<string, number>(SKILL_CATEGORIES.map((c, i) => [c, i]))

/** The project's skills as the prompt and `list_skills` list them: by category, then title (agent-chat/skills.ts). */
function promptSkills(skills: readonly FixtureSkill[]) {
  return [...skills]
    .sort((a, b) => CATEGORY_ORDER.get(a.category)! - CATEGORY_ORDER.get(b.category)! || a.title.localeCompare(b.title, 'en') || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((k) => ({ id: k.id, name: k.name, title: k.title, description: k.description, category: k.category }))
}

/**
 * The documents of the prompt as turns.ts `promptDocuments` reads them: the context document first, then the project's
 * own documents, then the specs' (by spec title, kind, title), then the skills, with text for those within the budget.
 * GRN-5.1: the feature documents in the feature tree's order (`inTreeOrder`), each with its name and parent.
 * IMP-11: without the retired features, but for the one the chat is about.
 */
export function promptDocuments(documents: readonly FixtureDocument[], contextId: string | null): { context: AgentChatPromptDocument | null; others: AgentChatPromptDocument[] } {
  const sorted = documents.filter((d) => !d.retired || d.id === contextId).sort(
    (a, b) =>
      Number(b.id === contextId) - Number(a.id === contextId) ||
      Number(a.kind === 'skill') - Number(b.kind === 'skill') ||
      Number(a.spec !== null) - Number(b.spec !== null) ||
      (a.spec?.title ?? '').localeCompare(b.spec?.title ?? '', 'en') ||
      (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
      a.title.localeCompare(b.title, 'en') ||
      (a.id < b.id ? -1 : 1),
  )
  // a fixture's features have no order keys: siblings by title, as the tree shows features without one
  const arranged = inTreeOrder(sorted.map((d) => ({ ...d, name: d.name ?? '', parentId: d.parentId ?? null, position: null, updatedAt: new Date(0), doc: d })))
  const rows = [...arranged.filter((r) => r.id === contextId), ...arranged.filter((r) => r.id !== contextId)]
  let budget = AGENT_CHAT_PROMPT_DOCUMENT_CHARS
  const withText = new Set<string>()
  for (const r of rows) {
    if (budget <= 0) break
    withText.add(r.id)
    budget -= r.markdown.length
  }
  const docOf = ({ doc: r, treeParentId }: (typeof rows)[number]): AgentChatPromptDocument => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    specName: r.spec?.title ?? null,
    ...(r.kind === 'feature' ? { name: r.name, parent: treeParentId } : {}),
    ...(r.retired ? { retiredOn: r.retired } : {}),
    markdown: withText.has(r.id) ? r.markdown.slice(0, AGENT_CHAT_PROMPT_DOCUMENT_CHARS) : null,
  })
  const context = contextId ? rows.find((r) => r.id === contextId) : undefined
  return { context: context ? docOf(context) : null, others: rows.filter((r) => r !== context).map(docOf) }
}

interface NoteSection {
  headingPath: string[]
  text: string
}

/** A note's sections by heading (the text before the first heading is its own section). */
export function noteSections(markdown: string): NoteSection[] {
  const out: NoteSection[] = []
  const path: string[] = []
  let current: NoteSection = { headingPath: [], text: '' }
  for (const line of markdown.split('\n')) {
    const h = /^(#{1,6}) +(.+?)\s*$/.exec(line)
    if (h) {
      if (current.text.trim() || current.headingPath.length > 0) out.push(current)
      path.length = h[1]!.length - 1
      path[h[1]!.length - 1] = h[2]!
      current = { headingPath: path.filter(Boolean), text: `${line}\n` }
    } else current.text += `${line}\n`
  }
  if (current.text.trim()) out.push(current)
  return out
}

/** The words of a query, as `search_knowledge` takes them: "a phrase" whole, -word left out. */
function queryTerms(query: string): { need: string[]; not: string[] } {
  const need: string[] = []
  const not: string[] = []
  for (const m of query.toLowerCase().matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
    const neg = (m[1] ?? m[3]) === '-'
    const term = (m[2] ?? m[4] ?? '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    if (!term || term.toLowerCase() === 'or') continue
    ;(neg ? not : need).push(term)
  }
  return { need, not }
}

/** Sections of the notes holding every word of the query (with the note's name), most matches first. */
/** BRN-7: a note's folder path, as the knowledge tools give it (KB-2): its folder, or none at the top. */
const noteFolderPath = (note: FixtureNote): string[] => (note.folder ? [note.folder] : [])

/** TRC-4: a note's days with whether it holds today, as `knowledge/validity/store.ts` says them (UTC here); nothing for a note without days. */
function holdsOf({ validity }: FixtureNote, today: string): { validity?: KnowledgeValidityMark } {
  if (!validity) return {}
  const { from, to } = validity
  return { validity: { from, to, holds: to !== null && to < today ? 'ended' : from !== null && from > today ? 'not_yet' : 'now' } }
}

/** JSY-4: what the tools say of a list of tickets that ServiceNow or Rally exported. */
function exportSaid(text: string) {
  const ticketExport = ticketExportOf(text)
  return ticketExport ? { ticketExport } : {}
}

function searchNotes(notes: readonly FixtureNote[], query: string, today: string) {
  const { need, not } = queryTerms(query)
  type Hit = { fileId: string; name: string; folderPath: string[]; version: number; headingPath: string[]; snippet: string; score: number; at: number; validity?: KnowledgeValidityMark; moreHits?: { count: number; sections: Array<{ section: string; heading: string }>; sectionsLeftOut?: number } }
  const hits: Hit[] = []
  for (const note of notes) {
    for (const [at, s] of noteSections(note.markdown).entries()) {
      const hay = `${note.name}\n${s.text}`.toLowerCase()
      if (need.length === 0 || !need.every((w) => hay.includes(w)) || not.some((w) => hay.includes(w))) continue
      const score = need.reduce((n, w) => n + hay.split(w).length - 1, 0)
      hits.push({ fileId: note.id, name: note.name, folderPath: noteFolderPath(note), version: 1, headingPath: s.headingPath, snippet: s.text.trim().slice(0, 600), score, at, ...holdsOf(note, today) })
    }
  }
  // TRC-4: what holds today first, as search-knowledge.ts puts them
  const notToday = (h: Hit) => (h.validity && h.validity.holds !== 'now' ? 1 : 0)
  hits.sort((a, b) => notToday(a) - notToday(b) || b.score - a.score)
  // TRC-8: two passages of a file are shown; its first says where the others are
  const max = SPECS_MCP_LIMITS.knowledgeMoreSections
  const shown = hits.flatMap((h) => {
    const ofFile = hits.filter((x) => x.fileId === h.fileId)
    const place = ofFile.indexOf(h)
    if (place > 1) return []
    const more = place === 0 ? ofFile.slice(2).sort((a, b) => a.at - b.at) : []
    const sections = more.slice(0, max).map((x) => ({ section: `1:${x.at}-${x.at}`, heading: x.headingPath.join(' › ') }))
    return [{ ...h, ...(more.length > 0 ? { moreHits: { count: more.length, sections, ...(more.length > max ? { sectionsLeftOut: more.length - max } : {}) } } : {}) }]
  })
  return shown.map(({ at: _at, ...h }) => h)
}

/** TRC-8: the first and the last section (`noteSections`) that a section's id names. */
const sectionRun = (id: string): [number, number] => id.slice(2).split('-').map(Number) as [number, number]

/** TRC-8: a note's headings as `read_knowledge_outline` lists them; a section is named by the sections it goes over (`noteSections`). */
function noteOutline(markdown: string) {
  const sections = noteSections(markdown)
  return sections.flatMap((s, i) => {
    if (s.headingPath.length === 0) return []
    const next = sections.findIndex((x, k) => k > i && x.headingPath.length <= s.headingPath.length)
    const end = next < 0 ? sections.length : next
    return [{ section: `1:${i}-${end - 1}`, title: s.headingPath.at(-1)!, level: s.headingPath.length, page: null, chars: sections.slice(i, end).reduce((sum, x) => sum + x.text.length, 0) }]
  })
}

/**
 * GRN-4.1: where a quote that anchors is, as the document's text holds it (no Markdown marks): the passage, and the
 * block it is in (a paragraph, a list item, a heading), as the server reads them for the no-duplicate rule.
 */
export function foundPassage(markdown: string, quote: QuotedPassage): { text: string; block: string } | null {
  if (anchorProblem(markdown, quote) !== null) return null
  const blocks = markdown
    .split(/\n[ \t]*\n/)
    .flatMap((b) => b.split(/\n(?=[ \t]{0,3}(?:#{1,6}[ \t]|[-*+][ \t]|\d{1,9}[.)][ \t]))/))
    .map((b) => markdownTextLevels(b)[2])
  for (const form of quoteForms(quote)) {
    const text = markdownTextLevels(form.quote.exact)[2]
    const block = blocks.find((b) => b.includes(text)) ?? blocks.find((b) => b.replace(/\s+/g, ' ').includes(text.replace(/\s+/g, ' ')))
    if (block !== undefined) return { text, block }
  }
  return null
}

/** A table row's cells each on a line of its own: in the editor's text a quote never spans two cells (GRN-1.2). */
const cellLines = (text: string) =>
  text
    .split('\n')
    .map((line) => (/^\s*\|.*\|\s*$/.test(line) ? line.trim().slice(1, -1).split('|').map((c) => c.trim()).join('\n') : line))
    .join('\n')

/** A Markdown link as the editor's text holds it: its text only (BRN-3.3; an image stays as written). */
const linkTexts = (text: string) => text.replace(/(?<!!)\[([^\]\n]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, '$1')

/**
 * Whether a quote anchors in the document: the forms the server tries (quote-forms.ts), in its text. The text is the
 * Markdown without its marks (`markdownTextLevels`' last level, GRN-1.2: not the Markdown as written, whose `_italics_`
 * the server's text does not hold), a link by its text alone, a list item's continuation line without its indentation,
 * and a table cell by cell, as near as the harness gets to the editor's text without the editor.
 */
export function anchorProblem(markdown: string, quote: QuotedPassage, replacement?: string): 'anchor_not_found' | 'anchor_ambiguous' | null {
  // a line that continues a list item's sentence holds no indentation in the editor's text (quote-forms.ts)
  const levels = [cellLines(linkTexts(markdownTextLevels(markdown)[2]).replace(/\n[ \t]+/g, '\n'))]
  for (const form of quoteForms(quote, replacement)) {
    for (const text of levels) {
      const at: number[] = []
      for (let i = text.indexOf(form.quote.exact); i >= 0; i = text.indexOf(form.quote.exact, i + 1)) at.push(i)
      if (at.length === 0) continue
      const fits = at.filter((i) => {
        const before = text.slice(0, i).trimEnd()
        const after = text.slice(i + form.quote.exact.length).trimStart()
        return (!form.quote.prefix?.trim() || before.endsWith(form.quote.prefix.trim())) && (!form.quote.suffix?.trim() || after.startsWith(form.quote.suffix.trim()))
      })
      if (fits.length === 1) return null
      if (fits.length > 1) return 'anchor_ambiguous'
    }
  }
  return 'anchor_not_found'
}

/** A product or steering document's file name from its title (propose.ts). */
function docNameOf(title: string): string | null {
  const name = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '')
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(name) ? name : null
}
