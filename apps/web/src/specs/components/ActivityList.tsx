/**
 * Recent activity of a project (SPC-16 step 7): SPC-01's feed (`GET …/activity`, newest first), read again when
 * SPC-02's event stream says something changed. An entry holds ids and codes only, never names (SPC-01), so the
 * sentence names people from the project's members and specs from the loaded list; someone or something the page
 * does not know reads "Someone" or "a spec". Agents, automations, GitHub and the system are named as such. SPC-07's
 * approval entries name the phase's file and the spec (`data.specId`, `data.phase`).
 */
import { useEffect, useRef } from 'react'
import { SpecsIcon } from './SpecsIcon'
import { useTranslation } from 'react-i18next'
import { CHANGE_REQUEST_KEY_PATTERN, OPEN_POINT_KEY_PATTERN, type SpecActivityEntry, type SpecsRole } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import { History } from 'lucide-react'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { apart, shortName } from '../../shell/display'
import { documentFileName, type DocumentName } from '../phase'
import { specsProblem } from '../specs-errors'
import { type ActivityPlace, placeKey } from './activity-place'
import { ActivityPlaceLine } from './ActivityPlaceLine'
import { changesOfEntry } from './activity-changes'
import { ROLE_KEYS, SkeletonRows, SpecsProblemNotice } from './parts'
import { SPECS_CONTROL, SPECS_PANEL } from './SpecsScreen'

export interface ActivityLookup {
  person(userId: string): string | null
  /** The reader is a guest, who does not get the name of everybody: a person without one did not leave. */
  isGuest?: boolean
  spec(specId: string): string | null
  /** What a document of a spec is called; without it, its file. */
  document?: DocumentName
}

export interface ActivityWords {
  key: string
  values: Record<string, string>
}

/** The sentence of each verb the feed can hold; `__tests__/activity-verbs.test.ts` fails when one is missing. */
export const VERB_KEYS: Readonly<Record<string, string>> = {
  'specs.project.created': 'specs.project.activity.projectCreated',
  'specs.project.updated': 'specs.project.activity.projectUpdated',
  // SPJ-1: the project was made as a copy of another (which the entry does not name: the reader may not see it)
  'specs.project.copied': 'specs.project.activity.projectCopied',
  // RPL-4: the next step of an area of a product partly built, partly new (the entry holds no area's name)
  'specs.area_step.dismissed': 'specs.project.activity.areaStepDismissed',
  'specs.area_step.restored': 'specs.project.activity.areaStepRestored',
  // RPO-13: Not now on the offer to turn Detect code drift on
  'specs.code_drift_offer.hidden': 'specs.project.activity.codeDriftOfferHidden',
  'specs.automation.offer_answered': 'specs.project.activity.automationOfferAnswered',
  'specs.member.added': 'specs.project.activity.memberAdded',
  'specs.member.role_changed': 'specs.project.activity.memberRoleChanged',
  'specs.member.removed': 'specs.project.activity.memberRemoved',
  'specs.area_member.changed': 'specs.project.activity.partChanged',
  'specs.area_member.removed': 'specs.project.activity.partRemoved',
  'specs.repository.connected': 'specs.project.activity.repositoryConnected',
  // RPL-1: what the new system keeps from the old one
  'specs.parity_plan.created': 'specs.project.activity.parityPlanCreated',
  'specs.parity_plan.updated': 'specs.project.activity.parityPlanUpdated',
  'specs.parity_plan.deleted': 'specs.project.activity.parityPlanDeleted',
  'specs.parity.paired': 'specs.project.activity.parityPaired',
  'specs.parity.decided': 'specs.project.activity.parityDecided',
  'specs.parity.answered': 'specs.project.activity.parityAnswered',
  'specs.parity.proved': 'specs.project.activity.parityProved',
  'specs.parity.proposed': 'specs.project.activity.parityProposed',
  'specs.parity.proposals_answered': 'specs.project.activity.parityProposalsAnswered',
  'specs.parity.undone': 'specs.project.activity.parityUndone',
  'specs.parity.exported': 'specs.project.activity.parityExported',
  // RPL-3: the steps in which the old and the new system run side by side
  'specs.transition.changed': 'specs.project.activity.transitionChanged',
  // RPL-6: a run of differences, a decision on them, or an expected one
  'specs.parity_runs.changed': 'specs.project.activity.parityRunsChanged',
  // SGN-6: requirements that several projects use
  'specs.shared_requirement.published': 'specs.project.activity.sharedRequirementPublished',
  'specs.shared_requirement.withdrawn': 'specs.project.activity.sharedRequirementWithdrawn',
  'specs.source.different': 'specs.project.activity.sourceDifferent',
  // IMP-9: upgrades of SAP and Salesforce
  'specs.platform_upgrade.created': 'specs.project.activity.platformUpgradeCreated',
  'specs.platform_upgrade.changed': 'specs.project.activity.platformUpgradeChanged',
  'specs.platform_upgrade.deleted': 'specs.project.activity.platformUpgradeDeleted',
  'specs.platform_upgrade.checked': 'specs.project.activity.platformUpgradeChecked',
  'specs.platform_inventory.asked': 'specs.project.activity.platformInventoryAsked',
  'specs.platform_risk.changed': 'specs.project.activity.platformRiskChanged',
  // IMP-8: what was measured of the system that runs today
  'specs.measurement.imported': 'specs.project.activity.measurementsImported',
  'specs.measurement.deleted': 'specs.project.activity.measurementsDeleted',
  // DBR-10: a program whose source is lost
  'specs.lost_program.created': 'specs.project.activity.lostProgramCreated',
  'specs.lost_program.updated': 'specs.project.activity.lostProgramUpdated',
  'specs.lost_program.deleted': 'specs.project.activity.lostProgramDeleted',
  'specs.lost_program.screen_changed': 'specs.project.activity.lostProgramScreen',
  'specs.lost_program.note_changed': 'specs.project.activity.lostProgramNote',
  'specs.lost_program.session_started': 'specs.project.activity.lostProgramStarted',
  'specs.lost_program.session_ended': 'specs.project.activity.lostProgramEnded',
  'specs.lost_program.document_written': 'specs.project.activity.lostProgramDocument',
  // IMP-11: retiring a feature
  'specs.feature_retirement.changed': 'specs.project.activity.retirementChanged',
  'specs.feature_retirement.retired': 'specs.project.activity.retirementRetired',
  'specs.feature_retirement.brought_back': 'specs.project.activity.retirementBroughtBack',
  // RPL-9: closing the old system, on the plan's project and on the old system's
  'specs.closing.changed': 'specs.project.activity.closingChanged',
  'specs.closing.closed': 'specs.project.activity.closingClosed',
  'specs.closing.reopened': 'specs.project.activity.closingReopened',
  'specs.cutover.changed': 'specs.project.activity.cutoverChanged',
  'specs.cutover.run_started': 'specs.project.activity.cutoverRunStarted',
  'specs.cutover.entered': 'specs.project.activity.cutoverEntered',
  'specs.cutover.run_ended': 'specs.project.activity.cutoverRunEnded',
  // RPL-8: the products that become this one, their rows and the choices
  'specs.product_merge.changed': 'specs.project.activity.productMergeChanged',
  'specs.recovery_run.changed': 'specs.project.activity.recoveryRunChanged',
  // RUL-7: somebody looked what changed in the code, or had the agent read it
  'specs.feature_recheck.changed': 'specs.project.activity.featureRecheckChanged',
  // RUL-9: the old specs of a folder or a source are compared with the documents
  'specs.old_specs.changed': 'specs.project.activity.oldSpecsChanged',
  'specs.code_sort.changed': 'specs.project.activity.codeSortChanged',
  // PAS-1: the history of the code is read into phases and finished items
  'specs.past_work.changed': 'specs.project.activity.pastWorkChanged',
  'specs.rule_reasons.changed': 'specs.project.activity.ruleReasonsChanged',
  'specs.old_system.changed': 'specs.project.activity.oldSystemChanged',
  'specs.rule_sample.changed': 'specs.project.activity.ruleSampleChanged',
  'specs.word_change.changed': 'specs.project.activity.wordChangeChanged',
  'specs.value_change.changed': 'specs.project.activity.valueChangeChanged',
  // NXT-1: what to do in other systems (the entry holds kinds and counts, never a title or a sentence)
  'specs.outside_actions.changed': 'specs.project.activity.outsideChanged',
  'specs.old_system.published': 'specs.project.activity.oldSystemPublished',
  // RPO-15: the forks of the product were named, compared or read
  'specs.product_fork.changed': 'specs.project.activity.productForkChanged',
  // DOC-7: the folders of the specification (the entry names no folder)
  'specs.contents.changed': 'specs.project.activity.contentsChanged',
  // RPL-7: where the features are live (the entry names no place)
  'specs.places.changed': 'specs.project.activity.placesChanged',
  'specs.places.exported': 'specs.project.activity.placesExported',
  // DBR-1.2: a database's definitions as code (the entry names no database)
  'specs.code_import.version_added': 'specs.project.activity.databaseImported',
  'specs.code_import.deleted': 'specs.project.activity.databaseImportDeleted',
  // RPO-17: code as an archive (the entry names neither the code nor its file)
  'specs.code_upload.version_added': 'specs.project.activity.codeUploaded',
  'specs.code_upload.deleted': 'specs.project.activity.uploadedCodeDeleted',
  // DBR-2: a configuration table (the entry names no table)
  'specs.config_table.imported': 'specs.project.activity.configTableImported',
  'specs.config_table.removed': 'specs.project.activity.configTableRemoved',
  // DBR-8: lists of what production called, and the code that a person puts back (the entries name neither)
  'specs.usage_list.imported': 'specs.project.activity.usageListImported',
  'specs.usage_list.removed': 'specs.project.activity.usageListRemoved',
  'specs.unused_code.marked': 'specs.project.activity.unusedCodeMarked',
  'specs.config_table.map_written': 'specs.project.activity.jobMapWritten',
  // DBR-7: test cases of another tool (the entry holds counts, never a case or the name of a tool that somebody wrote)
  'specs.test_cases.imported': 'specs.project.activity.testCasesImported',
  'specs.ai_test_set.imported': 'specs.project.activity.aiTestSetImported',
  'specs.ai_test_set.renamed': 'specs.project.activity.aiTestSetRenamed',
  'specs.ai_test_set.deleted': 'specs.project.activity.aiTestSetDeleted',
  'specs.ai_test_set.exported': 'specs.project.activity.aiTestSetExported',
  'specs.ai_test_result.imported': 'specs.project.activity.aiTestResultImported',
  'specs.ai_test_result.counted': 'specs.project.activity.aiTestResultCounted',
  'specs.ai_test_result.deleted': 'specs.project.activity.aiTestResultDeleted',
  'specs.test_case.rule_linked': 'specs.project.activity.testCaseRuleLinked',
  'specs.test_case.rule_unlinked': 'specs.project.activity.testCaseRuleUnlinked',
  'specs.test_case_rules.proposed': 'specs.project.activity.testCaseRulesProposed',
  'specs.test_case_rules.decided': 'specs.project.activity.testCaseRulesDecided',
  // SCP-9: a repository a person makes on the host from one of the organisation's templates
  'specs.repository.creation_started': 'specs.project.activity.repositoryCreationStarted',
  'specs.repository.created_from_template': 'specs.project.activity.repositoryCreatedFromTemplate',
  'specs.repository.disconnected': 'specs.project.activity.repositoryDisconnected',
  // RPO-5.1: whether the agent keeps a repository open or opens it when a question needs it
  'specs.repository.reading_changed': 'specs.project.activity.repositoryReadingChanged',
  // CIX-5: a folder of a repository counts, is left out, or follows the rules again (the entry names no folder)
  'specs.repository.code_rules_changed': 'specs.project.activity.repositoryFoldersChanged',
  'specs.repository.code_areas_changed': 'specs.project.activity.repositoryAreasChanged',
  'specs.repository.code_page_changed': 'specs.project.activity.repositoryCodePageChanged',
  // RPO-12: who an owner in a CODEOWNERS file is (the entry names neither the owner nor the people)
  'specs.code_owner.people_changed': 'specs.project.activity.codeOwnerChanged',
  'specs.spec.created': 'specs.project.activity.specCreated',
  'specs.spec.updated': 'specs.project.activity.specUpdated',
  'specs.spec.deleted': 'specs.project.activity.specDeleted',
  'specs.spec.restored': 'specs.project.activity.specRestored',
  'specs.document.changed': 'specs.project.activity.documentChanged',
  // IMP-6: other open specs that change the same (the entry names no other spec)
  'specs.overlap.found': 'specs.project.activity.overlapFound',
  'specs.overlap.agreed': 'specs.project.activity.overlapAgreed',
  'specs.overlap.agreement_withdrawn': 'specs.project.activity.overlapAgreementWithdrawn',
  // IMP-1: what a spec touches (the entry holds counts, never a name or a file)
  'specs.impact.asked': 'specs.project.activity.impactAsked',
  'specs.impact.reported': 'specs.project.activity.impactReported',
  'specs.impact.outdated': 'specs.project.activity.impactOutdated',
  'specs.impact.marked': 'specs.project.activity.impactMarked',
  'specs.impact.held': 'specs.project.activity.impactHeld',
  // IMP-4: who calls an API (the entry holds counts, never a caller, a route or a file)
  'specs.api_callers.asked': 'specs.project.activity.apiCallersAsked',
  'specs.api_callers.found': 'specs.project.activity.apiCallersFound',
  'specs.api_callers.log_imported': 'specs.project.activity.apiCallersLogImported',
  'specs.api_callers.log_removed': 'specs.project.activity.apiCallersLogRemoved',
  'specs.api_callers.caller_added': 'specs.project.activity.apiCallersCallerAdded',
  'specs.api_callers.caller_changed': 'specs.project.activity.apiCallersCallerChanged',
  'specs.api_callers.caller_removed': 'specs.project.activity.apiCallersCallerRemoved',
  'specs.api_callers.plan_set': 'specs.project.activity.apiCallersPlanSet',
  'specs.api_callers.plan_removed': 'specs.project.activity.apiCallersPlanRemoved',
  // SPC-08: product and steering documents (named by kind; the entry holds no name)
  'specs.project_document.created': 'specs.project.activity.projectDocCreated',
  'specs.project_document.renamed': 'specs.project.activity.projectDocRenamed',
  'specs.project_document.deleted': 'specs.project.activity.projectDocDeleted',
  'specs.project_document.restored': 'specs.project.activity.projectDocRestored',
  // DOC-2.1: a feature moved in the feature tree
  'specs.project_document.moved': 'specs.project.activity.projectDocMoved',
  // DPH-7: a feature and its second page
  'specs.feature.joined': 'specs.project.activity.featureJoined',
  'specs.feature.join_taken_back': 'specs.project.activity.featureJoinTakenBack',
  // DGN-4: where a feature lives on the map
  'specs.feature.placed': 'specs.project.activity.featurePlaced',
  'specs.steering.front_matter_changed': 'specs.project.activity.frontMatterChanged',
  // SPC-07: approvals (named by the phase's file)
  // SGN-4.2: what a programme alone has
  'specs.programme_release.created': 'specs.project.activity.programmeReleasePlanned',
  'specs.programme_release.updated': 'specs.project.activity.programmeReleaseChanged',
  'specs.programme_release.deleted': 'specs.project.activity.programmeReleaseDeleted',
  'specs.programme_release.frozen': 'specs.project.activity.programmeReleaseFrozen',
  'specs.programme_week.written': 'specs.project.activity.programmeWeekWritten',
  'specs.programme_week.sent': 'specs.project.activity.programmeWeekSent',
  'specs.programme_week.deleted': 'specs.project.activity.programmeWeekDeleted',
  'specs.phase.approval_added': 'specs.project.activity.phaseApprovalAdded',
  'specs.phase.approved': 'specs.project.activity.phaseApproved',
  'specs.phase.approval_withdrawn': 'specs.project.activity.phaseApprovalWithdrawn',
  'specs.phase.reopened': 'specs.project.activity.phaseReopened',
  'specs.phase.sent_back': 'specs.project.activity.phaseSentBack',
  'specs.phase.review_requested': 'specs.project.activity.phaseReviewRequested',
  'specs.rehearsal.added': 'specs.project.activity.rehearsalAdded',
  'specs.rehearsal.deleted': 'specs.project.activity.rehearsalDeleted',
  'specs.approval_policy.changed': 'specs.project.activity.approvalPolicyChanged',
  // SPC-12: pull request settings and re-scans
  'specs.pr_sync.settings_changed': 'specs.project.activity.prSettingsChanged',
  'specs.pr_sync.rescanned': 'specs.project.activity.repositoryRescanned',
  // CWK-5: how long the videos of runs are kept
  'specs.run_videos.settings_changed': 'specs.project.activity.runVideosChanged',
  // USE-5: whether its guests read what a word of the company map means
  'specs.company_map.settings_changed': 'specs.project.activity.companyMapChanged',
  // DOC-5: templates (named by nothing: the entry holds the type's code only)
  'specs.template.updated': 'specs.project.activity.templateUpdated',
  'specs.template.reset': 'specs.project.activity.templateReset',
  'specs.approval_default.changed': 'specs.project.activity.approvalDefaultChanged',
  'specs.writing_standard.updated': 'specs.project.activity.writingStandardUpdated',
  'specs.template.copied': 'specs.project.activity.templatesCopied',
  // DSI-4: the project's terms (named by nothing: the entry holds no word)
  'specs.term.created': 'specs.project.activity.termCreated',
  'specs.term.updated': 'specs.project.activity.termUpdated',
  'specs.term.deleted': 'specs.project.activity.termDeleted',
  // SCP-1: lists of demands (the entry holds counts and states, never a demand or an answer)
  'specs.demand_list.created': 'specs.project.activity.demandListCreated',
  'specs.demand_list.updated': 'specs.project.activity.demandListUpdated',
  'specs.demand_list.deleted': 'specs.project.activity.demandListDeleted',
  'specs.demand_list.edition_started': 'specs.project.activity.demandListEdition',
  'specs.demands.found': 'specs.project.activity.demandsFound',
  'specs.demands.decided': 'specs.project.activity.demandsDecided',
  'specs.demand.created': 'specs.project.activity.demandCreated',
  'specs.demand.updated': 'specs.project.activity.demandUpdated',
  'specs.demand.requirement_linked': 'specs.project.activity.demandRequirementLinked',
  'specs.demand.requirement_unlinked': 'specs.project.activity.demandRequirementUnlinked',
  'specs.demands.requirements_proposed': 'specs.project.activity.demandRequirementsProposed',
  'specs.demands.requirements_decided': 'specs.project.activity.demandRequirementsDecided',
  'specs.demands.changed': 'specs.project.activity.demandsChanged',
  'specs.demands.reopened': 'specs.project.activity.demandsReopened',
  'specs.demand_list.exported': 'specs.project.activity.demandListExported',
  // SCP-2: who a list is for, and what stands outside the contract (the entry holds counts, never a name)
  'specs.demand_list.people_changed': 'specs.project.activity.demandListPeople',
  'specs.contract_scope.marked': 'specs.project.activity.contractScopeMarked',
  // SSK-2: the writing-rules skills, added by the system
  'specs.project.writing_rules_added': 'specs.project.activity.writingRulesAdded',
  // Bring skills up to date: updated copies, added ones, or both (`activityWords`)
  'specs.project.builtin_skills_updated': 'specs.project.activity.builtinSkillsBoth',
  'specs.skill.builtin_updated': 'specs.project.activity.skillBuiltinUpdated',
  'specs.skill.builtin_kept': 'specs.project.activity.skillBuiltinKept',
  // SSK-4: sharing a skill through the Skills Library
  'specs.skill.published': 'specs.project.activity.skillPublished',
  'specs.skill.library_updated': 'specs.project.activity.skillLibraryUpdated',
  'specs.skill.library_kept': 'specs.project.activity.skillLibraryKept',
  'specs.skill.library_merged': 'specs.project.activity.skillLibraryMerged',
  // SCP-11: the Scope board (which requirement is not in the entry)
  'specs.scope.changed': 'specs.project.activity.scopeChanged',
  // SCP-10: the list of a project's variants; the entry has counts, no names
  'specs.variants.changed': 'specs.project.activity.variantsChanged',
  'specs.scope.plan_set': 'specs.project.activity.scopePlanSet',
  'specs.scope.cut_taken': 'specs.project.activity.scopeCutTaken',
  'specs.scope.cut_undone': 'specs.project.activity.scopeCutUndone',
  'specs.scope.settings_changed': 'specs.project.activity.scopeSettingsChanged',
  // SCP-14: the goals of the project; the entry has counts, no goal and no requirement
  'specs.goals.changed': 'specs.project.activity.goalsChanged',
  'specs.goals.explained': 'specs.project.activity.goalsExplained',
  'specs.goals.proposed': 'specs.project.activity.goalsProposed',
  'specs.goals.decided': 'specs.project.activity.goalsDecided',
  'specs.goals.work_decided': 'specs.project.activity.goalsWorkDecided',
  // REG-1: open points, by their key
  // SCP-12: the topics of a project; the entry has the topic's id, not its name
  'specs.topics.systems_set': 'specs.project.activity.topicsSystemsSet',
  'specs.topics.checked': 'specs.project.activity.topicsChecked',
  'specs.requirement_cases.updated': 'specs.project.activity.casesUpdated',
  'specs.requirement_cases.reset': 'specs.project.activity.casesReset',
  'specs.requirement_case.said': 'specs.project.activity.caseSaid',
  'specs.requirement_case.checked': 'specs.project.activity.caseChecked',
  'specs.topic.excluded': 'specs.project.activity.topicExcluded',
  'specs.topic.included': 'specs.project.activity.topicIncluded',
  'specs.topic.point_set': 'specs.project.activity.topicPointSet',
  'specs.open_point.created': 'specs.project.activity.openPointCreated',
  'specs.open_point.updated': 'specs.project.activity.openPointUpdated',
  'specs.open_point.decided': 'specs.project.activity.openPointDecided',
  'specs.open_point.commented': 'specs.project.activity.openPointCommented',
  'specs.open_point.linked': 'specs.project.activity.openPointLinked',
  'specs.open_point.unlinked': 'specs.project.activity.openPointUnlinked',
  // RUL-3: rules sent to people to check (the entry holds counts, never a rule)
  'specs.rule_check.sent': 'specs.project.activity.ruleChecksSent',
  'specs.rule_check.answered': 'specs.project.activity.ruleCheckAnswered',
  'specs.rule_check.passed_on': 'specs.project.activity.ruleChecksPassedOn',
  'specs.rule_check.taken_back': 'specs.project.activity.ruleChecksTakenBack',
  // RUL-5: questions to people who know the work (the entry holds counts, never a question or an answer)
  'specs.expert_interview.started': 'specs.project.activity.expertInterviewStarted',
  'specs.expert_interview.sent': 'specs.project.activity.expertInterviewSent',
  'specs.expert_interview.stopped': 'specs.project.activity.expertInterviewStopped',
  'specs.expert_interview.answered': 'specs.project.activity.expertInterviewAnswered',
  'specs.expert_interview.passed_on': 'specs.project.activity.expertInterviewPassedOn',
  'specs.expert_interview.decided': 'specs.project.activity.expertInterviewDecided',
  'specs.expert_interview.left': 'specs.project.activity.expertInterviewLeft',
  'specs.expert_interview.done': 'specs.project.activity.expertInterviewDone',
  // SGN-3: a Word file made from documents; a PDF has a sentence of its own below
  'specs.document_file.made': 'specs.project.activity.documentFileMade',
  // JSY-5: the history a document had before Nexgile (the entry holds counts, never a name of it)
  'specs.past_version.taken_over': 'specs.project.activity.pastVersionTakenOver',
  'specs.past_version.removed': 'specs.project.activity.pastVersionRemoved',
  // EDT-7: one document shared with someone outside the project
  'specs.document.reviewed': 'specs.project.activity.documentReviewed',
  'specs.document.shared': 'specs.project.activity.documentShared',
  'specs.document.share_changed': 'specs.project.activity.documentShareChanged',
  'specs.document.unshared': 'specs.project.activity.documentUnshared',
  // DSI-1: API contracts (the entry names the spec, never the file)
  'specs.contract.created': 'specs.project.activity.contractCreated',
  'specs.contract.updated': 'specs.project.activity.contractUpdated',
  'specs.contract.deleted': 'specs.project.activity.contractDeleted',
  'specs.contract.restored': 'specs.project.activity.contractRestored',
  // SGN-5: requests between projects, by key; what the other project did has no person
  'specs.project_request.sent': 'specs.project.activity.requestSent',
  'specs.project_request.edited': 'specs.project.activity.requestEdited',
  'specs.project_request.withdrawn': 'specs.project.activity.requestWithdrawn',
  'specs.project_request.accepted': 'specs.project.activity.requestAccepted',
  'specs.project_request.refused': 'specs.project.activity.requestRefused',
  'specs.project_request.moved': 'specs.project.activity.requestMoved',
  'specs.project_request.done': 'specs.project.activity.requestDone',
  'specs.project_request.reopened': 'specs.project.activity.requestReopened',
  'specs.project_request.settings_changed': 'specs.project.activity.requestSettingsChanged',
  // SGN-2: guests (named by nothing: the entry holds no address)
  'specs.guest.invited': 'specs.project.activity.guestInvited',
  'specs.guest.invitation_resent': 'specs.project.activity.guestInvitationResent',
  'specs.guest.invitation_revoked': 'specs.project.activity.guestInvitationRevoked',
  'specs.guest.access_changed': 'specs.project.activity.guestAccessChanged',
  'specs.guest.access_ended': 'specs.project.activity.guestAccessEnded',
  'specs.guest.access_confirmed': 'specs.project.activity.guestAccessConfirmed',
  'specs.guest.access_paused': 'specs.project.activity.guestAccessPaused',
  // SGN-9: what somebody looked after, passed on in one step
  'specs.handover.passed_on': 'specs.project.activity.handoverPassedOn',
  // TRC-2: a new version of a file under requirements (named by nothing: the entry holds a count)
  'specs.source.changed': 'specs.project.activity.sourceChanged',
  // TRC-3: files that were withdrawn under them, or count again
  'specs.source.withdrawn': 'specs.project.activity.sourceWithdrawn',
  'specs.source.returned': 'specs.project.activity.sourceReturned',
  // TRC-4: what they say that ends within 30 days, or is over
  'specs.source.ending': 'specs.project.activity.sourceEnding',
  'specs.source.ended': 'specs.project.activity.sourceEnded',
  // IMP-5: urgent fixes (named by nothing: the entry holds no word of them)
  'specs.new_code.left_out': 'specs.project.activity.newCodeLeftOut',
  'specs.new_code.put_back': 'specs.project.activity.newCodePutBack',
  'specs.new_code.settings_changed': 'specs.project.activity.newCodeSettingsChanged',
  // DFT-1: differences between code and documents (named by nothing: the entry holds numbers and ids)
  'specs.difference.found': 'specs.project.activity.differenceFound',
  'specs.difference.merged': 'specs.project.activity.differenceMerged',
  'specs.difference.decided': 'specs.project.activity.differenceDecided',
  'specs.difference.asked': 'specs.project.activity.differenceAsked',
  'specs.difference.handed_over': 'specs.project.activity.differenceHandedOver',
  'specs.difference.asked_too': 'specs.project.activity.differenceAskedToo',
  'specs.looked_after.changed': 'specs.project.activity.lookedAfterChanged',
  'specs.difference.gone': 'specs.project.activity.differenceGone',
  'specs.difference.reopened': 'specs.project.activity.differenceReopened',
  // RPO-14: fixes on release branches (named by nothing: the entry holds ids)
  'specs.release_fixes.found': 'specs.project.activity.releaseFixFound',
  'specs.release_fixes.on_main': 'specs.project.activity.releaseFixOnMain',
  'specs.release_fixes.taken_back': 'specs.project.activity.releaseFixTakenBack',
  'specs.release_fixes.item_made': 'specs.project.activity.releaseFixItemMade',
  'specs.release_fixes.not_needed': 'specs.project.activity.releaseFixNotNeeded',
  'specs.release_fixes.opened': 'specs.project.activity.releaseFixOpened',
  'specs.urgent_fix.recorded': 'specs.project.activity.urgentFixRecorded',
  'specs.urgent_fix.updated': 'specs.project.activity.urgentFixUpdated',
  'specs.urgent_fix.draft_started': 'specs.project.activity.urgentFixDraftStarted',
  'specs.urgent_fix.closed': 'specs.project.activity.urgentFixClosed',
  'specs.urgent_fix.reopened': 'specs.project.activity.urgentFixReopened',
  'specs.urgent_fix.settings_changed': 'specs.project.activity.urgentFixSettingsChanged',
  'specs.urgent_fix.exported': 'specs.project.activity.urgentFixesExported',
  // SCP-3: change requests, by their key
  'specs.change_request.created': 'specs.project.activity.changeCreated',
  'specs.change_request.updated': 'specs.project.activity.changeUpdated',
  'specs.change_request.deleted': 'specs.project.activity.changeDeleted',
  'specs.change_request.sent': 'specs.project.activity.changeSent',
  'specs.change_request.taken_back': 'specs.project.activity.changeTakenBack',
  'specs.change_request.approval_given': 'specs.project.activity.changeApprovalGiven',
  'specs.change_request.decided': 'specs.project.activity.changeDecided',
  'specs.change_request.done': 'specs.project.activity.changeDone',
  'specs.change_request.exported': 'specs.project.activity.changesExported',
  'specs.change_request.settings_changed': 'specs.project.activity.changeSettingsChanged',
  // SCP-6: questions for people (named by nothing: the entry holds no word of them)
  'specs.question_set.created': 'specs.project.activity.questionSetCreated',
  'specs.question_set.deleted': 'specs.project.activity.questionSetDeleted',
  'specs.question_set.sent': 'specs.project.activity.questionSetSent',
  'specs.question_set.answered': 'specs.project.activity.questionSetAnswered',
  'specs.question_set.reminded': 'specs.project.activity.questionSetReminded',
  'specs.question_set.closed': 'specs.project.activity.questionSetClosed',
  'specs.question_set.until_changed': 'specs.project.activity.questionSetUntil',
  'specs.question_set.people_changed': 'specs.project.activity.questionSetPeople',
  'specs.question.settled': 'specs.project.activity.questionSettled',
  // DSI-2: the standards of the organisation in this project (named by nothing: the entry holds no rule and no reason)
  'specs.standards.exception_requested': 'specs.project.activity.standardExceptionAsked',
  'specs.standards.exception_decided': 'specs.project.activity.standardExceptionDecided',
  'specs.standards.exception_ended': 'specs.project.activity.standardExceptionEnded',
  'specs.standards.project_kinds_changed': 'specs.project.activity.standardKindsChanged',
  // what the agent writes
  'specs.agent_job.requested': 'specs.project.activity.agentAsked',
  'specs.agent_job.finished': 'specs.project.activity.agentFinished',
  'specs.agent_job.canceled': 'specs.project.activity.agentCanceled',
  // attached pictures and files
  'specs.attachment.added': 'specs.project.activity.attachmentAdded',
  'specs.attachment.deleted': 'specs.project.activity.attachmentDeleted',
  // comments of documents
  'specs.comment.thread_created': 'specs.project.activity.commentStarted',
  'specs.comment.replied': 'specs.project.activity.commentReplied',
  'specs.comment.edited': 'specs.project.activity.commentEdited',
  'specs.comment.deleted': 'specs.project.activity.commentDeleted',
  'specs.comment.resolved': 'specs.project.activity.commentResolved',
  'specs.comment.reopened': 'specs.project.activity.commentReopened',
  'specs.comment.audience_changed': 'specs.project.activity.commentAudienceChanged',
  'specs.comment.kind_changed': 'specs.project.activity.commentKindChanged',
  'specs.comment.orphaned': 'specs.project.activity.commentOrphaned',
  // PGE-6: an alert beside a page, for everybody
  'specs.alert.hidden': 'specs.project.activity.alertHidden',
  'specs.alert.shown': 'specs.project.activity.alertShown',
  // an API contract replaced by a file
  'specs.contract.replaced': 'specs.project.activity.contractReplaced',
  // the controls of a regulation (SCP-7)
  'specs.demand_list.taken_up': 'specs.project.activity.demandListTakenUp',
  'specs.demand_list.left': 'specs.project.activity.demandListLeft',
  'specs.control.checked': 'specs.project.activity.controlChecked',
  'specs.control_proof.added': 'specs.project.activity.controlProofAdded',
  'specs.control_proof.changed': 'specs.project.activity.controlProofChanged',
  'specs.control_proof.deleted': 'specs.project.activity.controlProofDeleted',
  // design documents and their categories
  'specs.design_category.created': 'specs.project.activity.designCategoryCreated',
  'specs.design_category.updated': 'specs.project.activity.designCategoryUpdated',
  'specs.design_category.deleted': 'specs.project.activity.designCategoryDeleted',
  'specs.design_document.created': 'specs.project.activity.designDocCreated',
  'specs.design_document.updated': 'specs.project.activity.designDocUpdated',
  'specs.design_document.deleted': 'specs.project.activity.designDocDeleted',
  'specs.design_document.restored': 'specs.project.activity.designDocRestored',
  'specs.design_document.export_path_changed': 'specs.project.activity.designDocPathChanged',
  // the release a document belongs to
  'specs.document.release_changed': 'specs.project.activity.documentReleaseChanged',
  // code compared with the specs (SPC-14)
  'specs.drift.check_completed': 'specs.project.activity.driftChecked',
  'specs.drift.retry_requested': 'specs.project.activity.driftRetried',
  'specs.drift.settings_changed': 'specs.project.activity.driftSettingsChanged',
  // feedback that came in
  'specs.feedback.created': 'specs.project.activity.feedbackCreated',
  'specs.feedback.verdict_changed': 'specs.project.activity.feedbackVerdictChanged',
  'specs.feedback.theme_answered': 'specs.project.activity.feedbackThemeAnswered',
  'specs.feedback.theme_answer_returned': 'specs.project.activity.feedbackThemeOpenAgain',
  'specs.feedback.theme_live': 'specs.project.activity.feedbackThemeLive',
  'specs.feedback.theme_not_live': 'specs.project.activity.feedbackThemeNotLive',
  'specs.feedback.theme_back': 'specs.project.activity.feedbackThemeBack',
  'specs.feedback.people_told': 'specs.project.activity.feedbackPeopleTold',
  'specs.feedback.item_updated': 'specs.project.activity.feedbackItemUpdated',
  'specs.feedback.theme_created': 'specs.project.activity.feedbackThemeCreated',
  'specs.feedback.theme_updated': 'specs.project.activity.feedbackThemeUpdated',
  'specs.feedback.theme_merged': 'specs.project.activity.feedbackThemeMerged',
  'specs.feedback.case_saved': 'specs.project.activity.feedbackCaseSaved',
  'specs.feedback.case_removed': 'specs.project.activity.feedbackCaseRemoved',
  'specs.feedback.case_decided': 'specs.project.activity.feedbackCaseDecided',
  'specs.feedback.case_returned': 'specs.project.activity.feedbackCaseReturned',
  'specs.feedback.case_result': 'specs.project.activity.feedbackCaseResult',
  'specs.feedback.form_changed': 'specs.project.activity.feedbackFormChanged',
  'specs.feedback.form_rotated': 'specs.project.activity.feedbackFormRotated',
  'specs.feedback.mail_address_made': 'specs.project.activity.feedbackMailMade',
  'specs.feedback.mail_address_removed': 'specs.project.activity.feedbackMailRemoved',
  'specs.feedback.alarm_address_made': 'specs.project.activity.feedbackAlarmsMade',
  'specs.feedback.alarm_address_changed': 'specs.project.activity.feedbackAlarmsChanged',
  'specs.feedback.alarm_address_removed': 'specs.project.activity.feedbackAlarmsRemoved',
  'specs.feedback.sender_added': 'specs.project.activity.feedbackSenderAdded',
  'specs.feedback.sender_changed': 'specs.project.activity.feedbackSenderChanged',
  'specs.feedback.sender_key_changed': 'specs.project.activity.feedbackSenderKey',
  'specs.feedback.sender_secret_made': 'specs.project.activity.feedbackSenderSecret',
  'specs.feedback.sender_secret_removed': 'specs.project.activity.feedbackSenderSecretRemoved',
  'specs.feedback.sender_removed': 'specs.project.activity.feedbackSenderRemoved',
  // files of Knowledge
  'specs.knowledge.file_added': 'specs.project.activity.knowledgeFileAdded',
  'specs.knowledge.file_changed': 'specs.project.activity.knowledgeFileChanged',
  'specs.knowledge.file_filed': 'specs.project.activity.knowledgeFileFiled',
  'specs.knowledge.file_renamed': 'specs.project.activity.knowledgeFileRenamed',
  'specs.knowledge.file_moved_out': 'specs.project.activity.knowledgeFileMovedOut',
  'specs.knowledge.file_moved_in': 'specs.project.activity.knowledgeFileMovedIn',
  'specs.knowledge.file_published': 'specs.project.activity.knowledgeFilePublished',
  'specs.knowledge.file_deleted': 'specs.project.activity.knowledgeFileDeleted',
  'specs.knowledge.file_removed': 'specs.project.activity.knowledgeFileRemoved',
  'specs.knowledge.file_language_set': 'specs.project.activity.knowledgeFileLanguage',
  'specs.knowledge.page_corrected': 'specs.project.activity.knowledgePageCorrected',
  'specs.knowledge.copies_decided': 'specs.project.activity.knowledgeCopiesDecided',
  'specs.knowledge.state_set': 'specs.project.activity.knowledgeFileState',
  'specs.knowledge.trust_set': 'specs.project.activity.knowledgeFileTrust',
  'specs.knowledge.label_set': 'specs.project.activity.knowledgeFileLabel',
  'specs.knowledge.label_contents_removed': 'specs.project.activity.knowledgeFileEmptied',
  'specs.knowledge.owner_set': 'specs.project.activity.knowledgeFileOwner',
  'specs.knowledge.validity_set': 'specs.project.activity.knowledgeFileValidity',
  'specs.knowledge.withdrawal_set': 'specs.project.activity.knowledgeFileWithdrawn',
  'specs.knowledge.thread_saved': 'specs.project.activity.knowledgeThreadSaved',
  'specs.knowledge.mail_address_made': 'specs.project.activity.knowledgeMailMade',
  'specs.knowledge.mail_address_removed': 'specs.project.activity.knowledgeMailRemoved',
  'specs.knowledge.folder_created': 'specs.project.activity.knowledgeFolderCreated',
  'specs.knowledge.folder_renamed': 'specs.project.activity.knowledgeFolderRenamed',
  'specs.knowledge.folder_moved': 'specs.project.activity.knowledgeFolderMoved',
  'specs.knowledge.folder_deleted': 'specs.project.activity.knowledgeFolderDeleted',
  'specs.knowledge.tree_deleted': 'specs.project.activity.knowledgeTreeDeleted',
  'specs.knowledge.tree_restored': 'specs.project.activity.knowledgeTreeRestored',
  'specs.knowledge.tree_copied': 'specs.project.activity.knowledgeTreeCopied',
  'specs.knowledge.tree_purged': 'specs.project.activity.knowledgeTreePurged',
  'specs.knowledge.source_created': 'specs.project.activity.knowledgeSourceCreated',
  'specs.knowledge.source_renamed': 'specs.project.activity.knowledgeSourceRenamed',
  'specs.knowledge.source_checked': 'specs.project.activity.knowledgeSourceChecked',
  'specs.knowledge.source_deleted': 'specs.project.activity.knowledgeSourceDeleted',
  'specs.knowledge.source_disconnected': 'specs.project.activity.knowledgeSourceDisconnected',
  'specs.knowledge.source_removed': 'specs.project.activity.knowledgeSourceRemoved',
  'specs.knowledge.source_sync_asked': 'specs.project.activity.knowledgeSourceAsked',
  'specs.knowledge.source_filters_changed': 'specs.project.activity.knowledgeSourceFilters',
  'specs.knowledge.source_sync_set': 'specs.project.activity.knowledgeSourceTimes',
  'specs.knowledge.source_deletion_set': 'specs.project.activity.knowledgeSourceDeletion',
  'specs.knowledge.source_trust_set': 'specs.project.activity.knowledgeSourceTrust',
  'specs.knowledge.source_synced': 'specs.project.activity.knowledgeSourceSynced',
  'specs.knowledge.source_withdrawal_asked': 'specs.project.activity.knowledgeSourceGone',
  'specs.knowledge.source_withdrawal_answered': 'specs.project.activity.knowledgeSourceGoneDecided',
  'specs.knowledge.source_readers_set': 'specs.project.activity.knowledgeSourceReaders',
  'specs.knowledge.source_originals_set': 'specs.project.activity.knowledgeSourceOriginals',
  'specs.restricted.mark_removed': 'specs.project.activity.restrictedMarkRemoved',
  // what is connected to the project, its automations and its skills
  'specs.figma.file_added': 'specs.project.activity.figmaAdded',
  'specs.figma.file_removed': 'specs.project.activity.figmaRemoved',
  'specs.figma.settings_changed': 'specs.project.activity.figmaSettings',
  'specs.systems.changed': 'specs.project.activity.systemOff',
  'specs.tracker.added': 'specs.project.activity.trackerAdded',
  'specs.tracker.updated': 'specs.project.activity.trackerUpdated',
  'specs.tracker.removed': 'specs.project.activity.trackerRemoved',
  'specs.tracker.mapped': 'specs.project.activity.trackerMapped',
  'specs.tracker.sync_changed': 'specs.project.activity.trackerSync',
  'specs.tracker.agent_starts_changed': 'specs.project.activity.trackerAgentStarts',
  'specs.tracker.sending_started': 'specs.project.activity.trackerSending',
  'specs.tracker.sending_stopped': 'specs.project.activity.trackerSendingStopped',
  'specs.tracker.ticket_made': 'specs.project.activity.trackerTicketMade',
  'specs.tracker.spec_tickets_made': 'specs.project.activity.trackerSpecTickets',
  'specs.publishing.project_changed': 'specs.project.activity.publishingChanged',
  'specs.publishing.asked': 'specs.project.activity.publishingAsked',
  'specs.publishing.stopped': 'specs.project.activity.publishingStopped',
  'specs.publishing.published': 'specs.project.activity.publishingDone',
  'specs.publishing.edits_found': 'specs.project.activity.publishingEdits',
  'specs.security_contacts.changed': 'specs.project.activity.securityContacts',
  'specs.skill_proposal.accepted': 'specs.project.activity.skillProposalAccepted',
  'specs.skill_proposal.rejected': 'specs.project.activity.skillProposalRejected',
  'specs.skill_proposal.taken_back': 'specs.project.activity.skillProposalTakenBack',
  'specs.automation.created': 'specs.project.activity.automationCreated',
  'specs.automation.updated': 'specs.project.activity.automationUpdated',
  'specs.automation.recommended_updated': 'specs.project.activity.automationNewer',
  'specs.automation.enabled': 'specs.project.activity.automationOn',
  'specs.automation.disabled': 'specs.project.activity.automationOff',
  'specs.automation.paused_itself': 'specs.project.activity.automationPaused',
  'specs.automation.deleted': 'specs.project.activity.automationDeleted',
  'specs.automation.run_as_accepted': 'specs.project.activity.automationTakenOver',
  // the phases of the work items
  'specs.phase.created': 'specs.project.activity.planPhaseCreated',
  'specs.phase.updated': 'specs.project.activity.planPhaseUpdated',
  'specs.phase.deleted': 'specs.project.activity.planPhaseDeleted',
  // the project itself
  'specs.project.archived': 'specs.project.activity.projectArchived',
  'specs.project.restored': 'specs.project.activity.projectRestored',
  // releases
  'specs.release.created': 'specs.project.activity.releaseCreated',
  'specs.release.updated': 'specs.project.activity.releaseUpdated',
  'specs.release.frozen': 'specs.project.activity.releaseFrozen',
  'specs.release.deleted': 'specs.project.activity.releaseDeleted',
  'specs.release.exported': 'specs.project.activity.releaseExported',
  'specs.release.controls_exported': 'specs.project.activity.releaseControlsExported',
  'specs.connections.evidence_made': 'specs.project.activity.evidenceMade',
  'specs.release_policy.changed': 'specs.project.activity.releasePolicyChanged',
  // the exchange with a repository, and downloads (SPC-13)
  'specs.repo.exported': 'specs.project.activity.repoExported',
  'specs.repo.export_failed': 'specs.project.activity.repoExportFailed',
  'specs.repo.import_previewed': 'specs.project.activity.repoImportPreviewed',
  'specs.repo.imported': 'specs.project.activity.repoImported',
  'specs.repo.import_failed': 'specs.project.activity.repoImportFailed',
  'specs.repo.downloaded': 'specs.project.activity.repoDownloaded',
  'specs.repo.combined_downloaded': 'specs.project.activity.repoCombinedDownloaded',
  // rules of features and what specs change about them
  'specs.rule.confirmed': 'specs.project.activity.ruleConfirmed',
  'specs.rule.unconfirmed': 'specs.project.activity.ruleUnconfirmed',
  'specs.rule_change.proposed': 'specs.project.activity.ruleChangeProposed',
  'specs.rule_change.created': 'specs.project.activity.ruleChangeCreated',
  'specs.rule_change.updated': 'specs.project.activity.ruleChangeUpdated',
  'specs.rule_change.deleted': 'specs.project.activity.ruleChangeDeleted',
  // where the documents come from (TRC-1)
  'specs.source.added': 'specs.project.activity.sourceAdded',
  'specs.source.removed': 'specs.project.activity.sourceRemoved',
  'specs.source.confirmed': 'specs.project.activity.sourceConfirmed',
  'specs.source.dated': 'specs.project.activity.sourceDated',
  'specs.source.meant': 'specs.project.activity.sourceMeant',
  // a spec as a whole
  'specs.spec.features_changed': 'specs.project.activity.specFeaturesChanged',
  'specs.spec.restored_to': 'specs.project.activity.specRestoredTo',
  // statuses the agent proposed for work items
  'specs.status_proposal.accepted': 'specs.project.activity.statusProposalAccepted',
  'specs.status_proposal.rejected': 'specs.project.activity.statusProposalRejected',
  'specs.status_proposals.accepted_all': 'specs.project.activity.statusProposalsAccepted',
  // suggested changes
  'specs.suggestion.created': 'specs.project.activity.suggestionCreated',
  'specs.suggestion.accepted': 'specs.project.activity.suggestionAccepted',
  'specs.suggestion.rejected': 'specs.project.activity.suggestionRejected',
  'specs.suggestion.withdrawn': 'specs.project.activity.suggestionWithdrawn',
  'specs.suggestion.taken_back': 'specs.project.activity.suggestionTakenBack',
  'specs.suggestion.reopened': 'specs.project.activity.suggestionReopened',
  'specs.suggestion.outdated': 'specs.project.activity.suggestionOutdated',
  // test cases, runs, bugs and accounts
  'specs.test_accounts.approved': 'specs.project.activity.testAccountsApproved',
  'specs.test_accounts.revoked': 'specs.project.activity.testAccountsRevoked',
  'specs.test_accounts.secret_set': 'specs.project.activity.testAccountsSecretSet',
  'specs.test_accounts.secret_deleted': 'specs.project.activity.testAccountsSecretDeleted',
  'specs.test_agent_run.started': 'specs.project.activity.testAgentStarted',
  'specs.test_agent_run.finished': 'specs.project.activity.testAgentFinished',
  'specs.test_agent_run.stopped': 'specs.project.activity.testAgentStopped',
  'specs.test_bug.created': 'specs.project.activity.testBugCreated',
  'specs.test_bug.updated': 'specs.project.activity.testBugUpdated',
  'specs.test_bug.commented': 'specs.project.activity.testBugCommented',
  'specs.test_bug.resolved': 'specs.project.activity.testBugResolved',
  'specs.test_bug.deleted': 'specs.project.activity.testBugDeleted',
  'specs.summary.confirmed': 'specs.project.activity.summaryConfirmed',
  'specs.summary.taken_back': 'specs.project.activity.summaryTakenBack',
  'specs.drawing.created': 'specs.project.activity.drawingCreated',
  'specs.drawing.changed': 'specs.project.activity.drawingChanged',
  'specs.drawing.deleted': 'specs.project.activity.drawingDeleted',
  'specs.drawing.commented': 'specs.project.activity.drawingCommented',
  'specs.test_data.created': 'specs.project.activity.testDataCreated',
  'specs.test_data.kept': 'specs.project.activity.testDataKept',
  'specs.test_data.updated': 'specs.project.activity.testDataUpdated',
  'specs.test_data.deleted': 'specs.project.activity.testDataDeleted',
  'specs.test_data.used': 'specs.project.activity.testDataUsed',
  'specs.test_case.created': 'specs.project.activity.testCaseCreated',
  'specs.test_case.updated': 'specs.project.activity.testCaseUpdated',
  'specs.test_case.commented': 'specs.project.activity.testCaseCommented',
  'specs.test_case.deleted': 'specs.project.activity.testCaseDeleted',
  'specs.test_cases.bulk_updated': 'specs.project.activity.testCasesUpdated',
  'specs.test_execution.recorded': 'specs.project.activity.testResultRecorded',
  'specs.test_executions.assigned': 'specs.project.activity.testCasesAssigned',
  'specs.test_run.created': 'specs.project.activity.testRunCreated',
  'specs.test_run.updated': 'specs.project.activity.testRunUpdated',
  'specs.test_run.started': 'specs.project.activity.testRunStarted',
  'specs.test_run.completed': 'specs.project.activity.testRunCompleted',
  'specs.test_run.deleted': 'specs.project.activity.testRunDeleted',
  // the history of documents
  'specs.version.named': 'specs.project.activity.versionNamed',
  'specs.version.renamed': 'specs.project.activity.versionRenamed',
  'specs.version.unnamed': 'specs.project.activity.versionUnnamed',
  'specs.version.restored': 'specs.project.activity.versionRestored',
  'specs.version.restore_failed': 'specs.project.activity.versionRestoreFailed',
  // saved views of work items
  'specs.view.created': 'specs.project.activity.viewCreated',
  'specs.view.shared': 'specs.project.activity.viewShared',
  'specs.view.deleted': 'specs.project.activity.viewDeleted',
  // work items: the entry names their key
  'specs.work_item.created': 'specs.project.activity.workItemCreated',
  'specs.work_item.updated': 'specs.project.activity.workItemUpdated',
  'specs.work_item.commented': 'specs.project.activity.workItemCommented',
  'specs.work_item.linked': 'specs.project.activity.workItemLinked',
  'specs.work_item.unlinked': 'specs.project.activity.workItemUnlinked',
  'specs.work_item.context_linked': 'specs.project.activity.workItemContextLinked',
  'specs.work_item.context_unlinked': 'specs.project.activity.workItemContextUnlinked',
  'specs.work_item.ticket_changed': 'specs.project.activity.workItemTicketChanged',
  'specs.work_item.canceled': 'specs.project.activity.workItemCanceled',
  'specs.work_item.restored': 'specs.project.activity.workItemRestored',
  'specs.work_item.deleted': 'specs.project.activity.workItemDeleted',
  'specs.work_items.bulk_updated': 'specs.project.activity.workItemsUpdated',
  'specs.work_items.taken_back': 'specs.project.activity.workItemsTakenBack',
  'specs.work_item_statuses.updated': 'specs.project.activity.workItemStatusesUpdated',
  'specs.work_item_statuses.reset': 'specs.project.activity.workItemStatusesReset',
}

/** The phases of the plan of work items; the other `specs.phase.` verbs are about the phases of a spec. */
const PLAN_PHASE_VERBS: ReadonlySet<string> = new Set(['specs.phase.created', 'specs.phase.updated', 'specs.phase.deleted'])

/** The verbs whose sentence names a work item (`CIV-12`), a bug (`BUG-3`) or a test case (`TC-7`) by its key. */
const ITEM_VERBS = /^specs\.(?:(?:work_item|test_bug|test_case|test_execution)\.(?!rule_)|tracker\.ticket_made$)/
/** Lines with the name of a spec in their sentence that are about something else, such as its published pages. */
const SPEC_VERBS: ReadonlySet<string> = new Set(['specs.publishing.asked', 'specs.publishing.published', 'specs.publishing.edits_found', 'specs.publishing.stopped', 'specs.tracker.spec_tickets_made'])
const ITEM_KEY = /^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}$/

const PROJECT_DOC_KEYS: Readonly<Record<string, string>> = {
  product: 'specs.project.activity.aProductDoc',
  steering: 'specs.project.activity.aSteeringDoc',
  feature: 'specs.project.activity.aFeatureDoc',
  skill: 'specs.project.activity.aSkill',
}

/** What happened to a run over the whole product (WHL-2). A change that is not here reads as "changed". */
const RECOVERY_KEYS: Readonly<Record<string, string>> = {
  created: 'specs.project.activity.recoveryRunCreated',
  planned: 'specs.project.activity.recoveryRunReady',
  plan_failed: 'specs.project.activity.recoveryRunFailed',
  paused: 'specs.project.activity.recoveryRunPaused',
  continued: 'specs.project.activity.recoveryRunGoesOn',
  stopped: 'specs.project.activity.recoveryRunStopped',
  done: 'specs.project.activity.recoveryRunDone',
  tree_changed: 'specs.project.activity.recoveryTreeChanged',
  tree_undone: 'specs.project.activity.recoveryTreeChanged',
  tree_asked: 'specs.project.activity.recoveryTreeChanged',
  tree_question_answered: 'specs.project.activity.recoveryTreeChanged',
  tree_approved: 'specs.project.activity.recoveryTreeApproved',
}

/** What the agent does by itself for such a run: a start and an end of each part are one line, not "an automation gave the agent something to write". */
const RECOVERY_JOB_KEYS: Readonly<Record<string, string>> = {
  read_product: 'specs.project.activity.recoveryReads',
  product_tree: 'specs.project.activity.recoveryReads',
  change_feature_tree: 'specs.project.activity.recoveryTreeChanged',
}
const JOB_VERBS: ReadonlySet<string> = new Set(['specs.agent_job.requested', 'specs.agent_job.finished'])

/** A suggestion on a document of a spec: the sentence that names the spec. */
const IN_SPEC_KEYS: Readonly<Record<string, string>> = {
  'specs.suggestion.created': 'specs.project.activity.suggestionCreatedInSpec',
  'specs.suggestion.accepted': 'specs.project.activity.suggestionAcceptedInSpec',
  'specs.suggestion.rejected': 'specs.project.activity.suggestionRejectedInSpec',
  'specs.suggestion.withdrawn': 'specs.project.activity.suggestionWithdrawnInSpec',
  'specs.suggestion.taken_back': 'specs.project.activity.suggestionTakenBackInSpec',
  'specs.suggestion.reopened': 'specs.project.activity.suggestionReopenedInSpec',
}

const SOURCE_KEYS: Readonly<Record<string, string>> = {
  agent: 'specs.project.activity.byAgent',
  automation: 'specs.project.activity.byAutomation',
  github: 'web.gitHost.github',
  gitlab: 'web.gitHost.gitlab',
  azure_devops: 'web.gitHost.azureDevOps',
  bitbucket: 'web.gitHost.bitbucket',
  system: 'specs.project.activity.bySystem',
}

function isRole(value: unknown): value is SpecsRole {
  return typeof value === 'string' && Object.hasOwn(ROLE_KEYS, value)
}

/**
 * SGN-4: what happened between a programme and a project, seen from one of them. Who did it is named in their own; the
 * other reads only what happened.
 */
function programmeKey(entry: SpecActivityEntry): string | undefined {
  const inProgramme = entry.data.side === 'programme'
  const own = entry.source !== 'system'
  switch (entry.verb) {
    case 'specs.programme.project_added':
      return inProgramme ? 'specs.project.activity.programmeAdded' : 'specs.project.activity.programmeJoined'
    case 'specs.programme.project_removed':
      if (inProgramme) return own ? 'specs.project.activity.programmeRemoved' : 'specs.project.activity.programmeOneLeft'
      return own ? 'specs.project.activity.programmeLeft' : 'specs.project.activity.programmeTakenOut'
    case 'specs.programme.publishing_changed':
      if (inProgramme) return entry.data.publishes === true ? 'specs.project.activity.programmeOnePublishes' : 'specs.project.activity.programmeOneStopped'
      return entry.data.publishes === true ? 'specs.project.activity.programmePublished' : 'specs.project.activity.programmeStopped'
    case 'specs.programme_release.left_out':
      if (inProgramme) return entry.data.left_out === true ? 'specs.project.activity.programmeReleaseLeftOut' : 'specs.project.activity.programmeReleaseTakenIn'
      return entry.data.left_out === true ? 'specs.project.activity.programmeReleaseOut' : 'specs.project.activity.programmeReleaseIn'
    case 'specs.programme_release.named':
      if (entry.data.readiness === 'none') return inProgramme ? 'specs.project.activity.programmeOneUnnamed' : 'specs.project.activity.programmeUnnamed'
      if (entry.data.readiness === 'named') return inProgramme ? 'specs.project.activity.programmeOneNamed' : 'specs.project.activity.programmeNamed'
      return inProgramme ? 'specs.project.activity.programmeOneReady' : 'specs.project.activity.programmeReady'
    default:
      return undefined
  }
}

/** BIG-2: a person took a page over that the agent wrote, with its text. */
const TAKEN_KEYS: Partial<Record<string, string>> = {
  'specs.design_document.created': 'specs.project.activity.designDocTaken',
  'specs.project_document.created': 'specs.project.activity.projectDocTaken',
  'specs.spec.created': 'specs.project.activity.specTaken',
}

/** NXT-1: what was done with the list of what to do in other systems, and what was done there. */
const OUTSIDE_KEYS: Readonly<Record<string, string>> = {
  looked: 'specs.project.activity.outsideLooked',
  found: 'specs.project.activity.outsideFound',
  changed: 'specs.project.activity.outsideEntry',
  approved: 'specs.project.activity.outsideApproved',
  left_out: 'specs.project.activity.outsideLeftOut',
  not_done: 'specs.project.activity.outsideNotDone',
  back: 'specs.project.activity.outsideBack',
}
const OUTSIDE_DONE_KEYS: Readonly<Record<string, string>> = {
  ticket_create: 'specs.project.activity.outsideTicketMade',
  ticket_change: 'specs.project.activity.outsideTicketChanged',
  ticket_comment: 'specs.project.activity.outsideTicketCommented',
  page_change: 'specs.project.activity.outsidePageChanged',
  feedback_answer: 'specs.project.activity.outsideAnswered',
}

/** PAS-2: what a person did with the work that is already done. */
const PAST_WORK_KEYS: Readonly<Record<string, string>> = {
  corrected: 'specs.project.activity.pastWorkCorrected',
  taken_over: 'specs.project.activity.pastWorkTakenOver',
  taken_back: 'specs.project.activity.pastWorkTakenBack',
}

/** SOU-5: what somebody did with the reasons of the requirements; without a person it is the service. */
const RULE_REASONS_KEYS: Readonly<Record<string, string>> = {
  started: 'specs.project.activity.ruleReasonsStarted',
  stopped: 'specs.project.activity.ruleReasonsStopped',
  done: 'specs.project.activity.ruleReasonsDone',
  kept: 'specs.project.activity.ruleReasonsKept',
  refused: 'specs.project.activity.ruleReasonsRefused',
  taken_back: 'specs.project.activity.ruleReasonsTakenBack',
}

/** The sentence of one entry: an i18n key and its values (names cut to 80 characters, or as `cutName` gives them). */
export function activityWords(entry: SpecActivityEntry, lookup: ActivityLookup, t: (key: string, values?: Record<string, string>) => string, cutName: (name: string) => string = shortName): ActivityWords {
  const cut = (name: string) => apart(cutName(name))
  const someone = t('specs.project.activity.someone')
  const sourceKey = SOURCE_KEYS[entry.source]
  // the organisation names its people only while they are in it
  const nameless = (id: string | undefined, atStart = false) => (id && !lookup.isGuest ? t(atStart ? 'specs.project.activity.formerMemberDid' : 'specs.project.activity.formerMember') : someone)
  const own = cut((entry.actorUserId && lookup.person(entry.actorUserId)) || entry.actorName || nameless(entry.actorUserId ?? undefined, true))
  // SGN-8: what a deputy approved, sent back or reopened reads with both names
  const forWhom = typeof entry.data.forUserId === 'string' ? entry.data.forUserId : null
  const name = forWhom ? t('specs.deputies.nameFor', { name: own, person: cut(lookup.person(forWhom) || nameless(forWhom)) }) : own
  // A guest by the name in the entry: `lookup` knows them as "Katja Brandt (example.org)", which would say the domain twice
  const guest = entry.guest && (entry.actorName ? t('specs.guests.nameWithMark', { name: cut(entry.actorName), domain: entry.guest.domain }) : t('specs.guests.from', { domain: entry.guest.domain }))
  // whose agent, which automation, and what a person sent through a program of theirs: an auditor asks for the person behind it
  const isKnown = Boolean((entry.actorUserId && lookup.person(entry.actorUserId)) || entry.actorName)
  const self = guest ?? name
  const actor =
    entry.source === 'agent' && isKnown ? t('specs.project.activity.byAgentOf', { name: self })
    : entry.source === 'automation' && entry.automationName ? t('specs.project.activity.byAutomationNamed', { name: cut(entry.automationName) })
    : entry.source === 'mcp' ? t('specs.project.activity.byMcpOf', { name: self })
    : entry.source === 'api' ? t('specs.project.activity.byApiOf', { name: self })
    : sourceKey ? t(sourceKey)
    : self
  const values: Record<string, string> = { actor }
  if (entry.objectType === 'user') values.person = cut(lookup.person(entry.objectId) || entry.personName || nameless(entry.objectId))
  const aboutPhase = entry.verb.startsWith('specs.phase.') && !PLAN_PHASE_VERBS.has(entry.verb)
  const aboutApproval = aboutPhase || entry.verb === 'specs.approval_policy.changed'
  if (entry.objectType === 'spec' || entry.verb === 'specs.document.changed' || entry.verb.startsWith('specs.contract.') || entry.verb.startsWith('specs.overlap.') || entry.verb.startsWith('specs.impact.') || entry.verb.startsWith('specs.rule_change.') || SPEC_VERBS.has(entry.verb) || aboutApproval) {
    const specId = entry.objectType === 'spec' ? entry.objectId : entry.specId ?? (typeof entry.data.spec_id === 'string' ? entry.data.spec_id : typeof entry.data.specId === 'string' ? entry.data.specId : null)
    // one that is deleted is in no list, and has the name that comes with the entry
    values.spec = cut((specId && lookup.spec(specId)) || (entry.objectType === 'spec' && entry.about?.name) || t('specs.project.activity.aSpec'))
  }
  const phase = entry.data.phase
  if (typeof phase === 'string' && Object.hasOwn(SPEC_DOC_FILE_NAMES, phase)) values.file = (lookup.document ?? documentFileName)(phase as SpecDocKind)
  // a product, steering or feature document (SPC-08, DOC-1), named by its kind
  const aboutDocument = entry.verb.startsWith('specs.project_document.') || entry.verb === 'specs.steering.front_matter_changed'
  const docKey = typeof entry.data.kind === 'string' && Object.hasOwn(PROJECT_DOC_KEYS, entry.data.kind) ? PROJECT_DOC_KEYS[entry.data.kind] : undefined
  if (aboutDocument && docKey) values.document = t(docKey)
  const role = entry.verb === 'specs.member.role_changed' || entry.verb === 'specs.document.share_changed' ? entry.data.to : entry.data.role
  if (isRole(role)) values.role = t(ROLE_KEYS[role])
  // REG-1: a point by its key, never its title
  const aboutPoint = entry.verb.startsWith('specs.open_point.')
  if (aboutPoint && typeof entry.data.point === 'string' && OPEN_POINT_KEY_PATTERN.test(entry.data.point)) values.point = entry.data.point
  // SCP-3: a change request by its key, never its title; an accepted one that is done may have nobody who did it
  const request = entry.verb.startsWith('specs.change_request.') && entry.objectType === 'change_request'
  if (request && typeof entry.data.request === 'string' && CHANGE_REQUEST_KEY_PATTERN.test(entry.data.request)) values.request = entry.data.request
  // a work item, a bug or a test case by its key, never its title
  const item = entry.data.item ?? entry.data.bug ?? entry.data.case
  const aboutItem = ITEM_VERBS.test(entry.verb)
  if (aboutItem && typeof item === 'string' && ITEM_KEY.test(item)) values.item = item
  const key = programmeKey(entry) ?? VERB_KEYS[entry.verb]
  if (!key || (request && !values.request) || (aboutPoint && !values.point) || (aboutItem && !values.item) || (aboutDocument && !values.document) || (aboutPhase && !values.file) || (key === VERB_KEYS['specs.member.added'] && !values.role) || (key === VERB_KEYS['specs.member.role_changed'] && !values.role) || ((entry.verb === 'specs.document.shared' || entry.verb === 'specs.document.share_changed') && !values.role)) {
    return { key: 'specs.project.activity.other', values }
  }
  // Whoever accepts an invitation to the project comes in by themselves: nobody "added" themselves
  if (entry.verb === 'specs.member.added' && entry.source === 'person' && entry.actorUserId === entry.objectId) return { key: 'specs.project.activity.memberJoined', values }
  if (entry.verb === 'specs.guest.access_ended' && entry.data.reason === 'expired') return { key: 'specs.project.activity.guestAccessOver', values }
  // SGN-10: an extension reads as one, with its new last day
  if (entry.verb === 'specs.guest.access_changed' && typeof entry.data.ends_on === 'string' && typeof entry.data.ended_on_before === 'string' && entry.data.ends_on > entry.data.ended_on_before) return { key: 'specs.project.activity.guestAccessExtended', values }
  if (entry.verb === 'specs.guest.invited' && entry.data.whole_project === true) return { key: 'specs.project.activity.guestInvitedToProject', values }
  if (entry.verb === 'specs.area_member.changed' && entry.data.added === true && values.role) return { key: 'specs.project.activity.partGiven', values }
  if (entry.verb === 'specs.handover.passed_on') {
    const from = typeof entry.data.from_user_id === 'string' ? lookup.person(entry.data.from_user_id) : null
    return from ? { key, values: { ...values, person: cut(from) } } : { key: 'specs.project.activity.handoverPassedOnLeft', values }
  }
  // a product, steering or design document, a skill or a feature: it is of no spec
  if (entry.verb === 'specs.document.changed' && !entry.specId) return { key: 'specs.project.activity.projectDocChanged', values }
  const inSpec = IN_SPEC_KEYS[entry.verb]
  if (inSpec && entry.specId) return { key: inSpec, values: { ...values, spec: cut(lookup.spec(entry.specId) || t('specs.project.activity.aSpec')) } }
  if (entry.verb === 'specs.knowledge.withdrawal_set' && entry.data.withdrawn === false) return { key: 'specs.project.activity.knowledgeFileWithdrawalBack', values }
  // #2408: what became of a copy that had stopped in the middle
  if (entry.verb === 'specs.project.copied' && entry.data.status === 'kept') return { key: 'specs.project.activity.projectCopyKept', values }
  if (entry.verb === 'specs.project.copied' && entry.data.rest === true) return { key: entry.data.status === 'failed' ? 'specs.project.activity.projectCopyRestStopped' : 'specs.project.activity.projectCopyRest', values }
  if (entry.verb === 'specs.project.builtin_skills_updated') {
    const [updated, added] = [Number(entry.data.updated) || 0, Number(entry.data.added) || 0]
    const counted = { ...values, updated: String(updated), added: String(added) }
    if (added === 0) return { key: 'specs.project.activity.builtinSkillsUpdated', values: counted }
    return { key: updated === 0 ? 'specs.project.activity.builtinSkillsAdded' : key, values: counted }
  }
  // BIG-2: a page that arrived with the agent's text
  const taken = entry.data.by_agent === true ? TAKEN_KEYS[entry.verb] : undefined
  if (taken) return { key: taken, values }
  // PAS-2: what a person did with the work that is already done, and how much of it
  if (entry.verb === 'specs.past_work.changed') {
    const said = typeof entry.data.change === 'string' && Object.hasOwn(PAST_WORK_KEYS, entry.data.change) ? PAST_WORK_KEYS[entry.data.change] : undefined
    return said ? { key: said, values: { ...values, items: formatNumber(Number(entry.data.items) || 0) } } : { key, values }
  }
  if (entry.verb === 'specs.recovery_run.changed') return { key: (typeof entry.data.change === 'string' && Object.hasOwn(RECOVERY_KEYS, entry.data.change) ? RECOVERY_KEYS[entry.data.change] : undefined) ?? key, values }
  if (JOB_VERBS.has(entry.verb) && typeof entry.data.kind === 'string' && Object.hasOwn(RECOVERY_JOB_KEYS, entry.data.kind)) return { key: RECOVERY_JOB_KEYS[entry.data.kind]!, values }
  if (entry.verb === 'specs.outside_actions.changed') {
    const { change, kind, reason } = entry.data
    const keys = change === 'done' ? OUTSIDE_DONE_KEYS : OUTSIDE_KEYS
    const said = change === 'done' ? kind : change
    const its = typeof said === 'string' && Object.hasOwn(keys, said) ? keys[said] : undefined
    return { key: change === 'found' && reason !== undefined ? 'specs.project.activity.outsideNotFound' : (its ?? key), values: { ...values, count: formatNumber(Number(entry.data.count) || 0) } }
  }
  if (entry.verb === 'specs.rule_reasons.changed') {
    const said = typeof entry.data.change === 'string' && Object.hasOwn(RULE_REASONS_KEYS, entry.data.change) ? RULE_REASONS_KEYS[entry.data.change] : undefined
    return { key: said ?? key, values: { ...values, rules: formatNumber(Number(entry.data.rules) || 0) } }
  }
  if (entry.verb === 'specs.systems.changed' && entry.data.on === true) return { key: 'specs.project.activity.systemOn', values }
  if (entry.verb === 'specs.document_file.made' && entry.data.format === 'pdf') return { key: 'specs.project.activity.documentPdfMade', values }
  return { key, values }
}

export interface ActivityRow {
  /** The newest entry of the row. */
  entry: SpecActivityEntry
  words: ActivityWords
  /** What it changed, in one line under the sentence. */
  changes: string | null
  /** How many entries say the same: ones that follow each other, or that alternate with others of the same work. */
  count: number
  /** How many more places the row stands for than the one of its newest entry (`placesTogether`). */
  others: number
}

/** Two kinds of entries that somebody makes in turn, a suggestion and its source, are one piece of work while they are no further apart. */
const SAME_WORK_MS = 10 * 60_000

/**
 * The rows of the list: entries that follow each other and say the same are one row with their number. So are entries that say the same with
 * others of the same person or agent between them, soon after each other: an agent writes a suggestion and its source, and again, and again.
 * `placeOf` is what a row names beside its sentence: entries about two places are two rows then, and so are two that changed something else.
 */
export function activityRows(entries: readonly SpecActivityEntry[], lookup: ActivityLookup, t: (key: string, values?: Record<string, string>) => string, placeOf: (entry: SpecActivityEntry) => string = () => ''): ActivityRow[] {
  const rows: Array<Omit<ActivityRow, 'others'> & { sentence: string; oldest: number }> = []
  for (const entry of entries) {
    const words = activityWords(entry, lookup, t)
    const changes = changesOfEntry(entry, t)
    const sentence = `${t(words.key, words.values)}\n${changes ?? ''}\n${placeOf(entry)}`
    const at = Date.parse(entry.at)
    let same = rows.length - 1
    while (same >= 0 && rows[same]!.sentence !== sentence) {
      const { entry: other, oldest } = rows[same]!
      const isSameWork = other.actorUserId === entry.actorUserId && other.source === entry.source && oldest - at <= SAME_WORK_MS
      same = isSameWork ? same - 1 : -1
    }
    const row = rows[same]
    if (row && (same === rows.length - 1 || row.oldest - at <= SAME_WORK_MS)) {
      row.count += 1
      row.oldest = at
    } else rows.push({ entry, words, changes, count: 1, sentence, oldest: at })
  }
  return rows.map(({ entry, words, changes, count }) => ({ entry, words, changes, count, others: 0 }))
}

/** Up to so many places of one piece of work have a row each. */
const PLACES_APART = 3

/**
 * The rows of a short list: where somebody did the same at many places in one go, ninety files that came in at once, one row says it for all of
 * them, with the newest place and how many more there are (EAS-4). A few places keep a row each.
 */
export function placesTogether(rows: readonly ActivityRow[], entries: readonly SpecActivityEntry[], t: (key: string, values?: Record<string, string>) => string): ActivityRow[] {
  const at = new Map(entries.map((entry, index) => [entry.id, index]))
  const works: Array<{ rows: ActivityRow[]; sentence: string; oldest: number }> = []
  for (const row of rows) {
    const { entry, words, changes } = row
    const sentence = `${t(words.key, words.values)}\n${changes ?? ''}\n${entry.actorUserId ?? ''}\n${entry.source}`
    const time = Date.parse(entry.at)
    const work = works.findLast((one) => one.sentence === sentence)
    if (work && work.oldest - time <= SAME_WORK_MS) {
      work.rows.push(row)
      work.oldest = time
    } else works.push({ rows: [row], sentence, oldest: time })
  }
  return works
    .flatMap(({ rows: same }) => (same.length > PLACES_APART ? [{ ...same[0]!, count: same.reduce((sum, { count }) => sum + count, 0), others: same.length - 1 }] : same))
    .toSorted((a, b) => at.get(a.entry.id)! - at.get(b.entry.id)!)
}

/** A list that puts places together reads on by itself until it has so many rows, or has read so many entries. */
const ROWS_WANTED = 6
const MOST_READ_BY_ITSELF = 300

interface ActivityListProps {
  snapshot: PagedListSnapshot<SpecActivityEntry>
  lookup: ActivityLookup
  now: number
  /** What an entry is about, under its sentence; without it, the sentences alone. */
  placeOf?: (entry: SpecActivityEntry) => ActivityPlace | null
  /** The same at many places in one go is one row (`placesTogether`). */
  together?: boolean
  onLoadMore(): void
  onRetry(): void
}

export function ActivityList({ snapshot, lookup, now, placeOf = () => null, together = false, onLoadMore, onRetry }: ActivityListProps) {
  const { t, i18n } = useTranslation()
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const words = (key: string, values?: Record<string, string>) => t(key, values)
  const apartRows = snapshot.status === 'ready' ? activityRows(snapshot.items, lookup, words, (entry) => placeKey(placeOf(entry))) : []
  const rows = together ? placesTogether(apartRows, snapshot.items, words) : apartRows
  // one row for a hundred files would leave the list with nothing else in it
  const isShort = together && snapshot.status === 'ready' && snapshot.hasMore && !snapshot.loadingMore && snapshot.error === null && rows.length < ROWS_WANTED && snapshot.items.length < MOST_READ_BY_ITSELF
  const loadMore = useRef(onLoadMore)
  useEffect(() => void (loadMore.current = onLoadMore))
  useEffect(() => {
    if (isShort) loadMore.current()
  }, [isShort, snapshot.items.length])
  return (
    <section aria-labelledby="specs-activity-heading" className={`${SPECS_PANEL} min-w-0`} data-activity-list="">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
        <SpecsIcon><History className="size-5" /></SpecsIcon>
        <h2 id="specs-activity-heading" className="text-xl font-semibold tracking-tight">{t('specs.project.activity.title')}</h2>
      </header>
      {snapshot.status === 'loading' && (
        <div className="p-4 sm:px-5">
          <SkeletonRows rows={2} label={t('specs.project.activity.loading')} />
        </div>
      )}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && (
        <p className="px-4 py-6 text-label-sm text-muted-foreground sm:px-5">{t('specs.project.activity.empty')}</p>
      )}
      {snapshot.status === 'ready' && snapshot.items.length > 0 && (
        <ol role="list" className="py-1">
          {rows.map(({ entry, words, changes, count, others }) => {
            const sentence = t(words.key, words.values)
            const whole = activityWords(entry, lookup, (key, values) => t(key, values), (name) => name)
            const wholeSentence = t(whole.key, whole.values)
            return (
              <li key={entry.id} className="group grid grid-cols-[0.75rem_minmax(0,1fr)] gap-3 px-4 sm:px-5" data-activity-verb={entry.verb}>
                <span aria-hidden="true" className="relative flex justify-center before:absolute before:inset-y-0 before:w-px before:bg-border group-first:before:top-6 group-last:before:bottom-auto group-last:before:h-6 group-only:before:hidden">
                  <span className="relative mt-5 size-2 rounded-full bg-accent" />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5 py-3 text-label-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 flex-col items-start gap-0.5">
                    <span id={`said-${entry.id}`} className="min-w-0 wrap-anywhere" title={wholeSentence === sentence ? undefined : wholeSentence}>
                      {sentence}
                      {count > 1 && <span className="text-muted-foreground tabular-nums">{' · '}{t('specs.project.activity.times', { count })}</span>}
                    </span>
                    {changes && <span className="min-w-0 text-muted-foreground wrap-anywhere" data-activity-changes="">{changes}</span>}
                    {others > 0 ? (
                      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5" data-activity-others={others}>
                        <ActivityPlaceLine place={placeOf(entry)} saidBy={`said-${entry.id}`} />
                        <span className="text-muted-foreground">{t('specs.project.activity.morePlaces', { count: others })}</span>
                      </span>
                    ) : <ActivityPlaceLine place={placeOf(entry)} saidBy={`said-${entry.id}`} />}
                  </div>
                  <time dateTime={entry.at} className="text-muted-foreground tabular-nums sm:shrink-0">
                    {relativeTime(entry.at, now, i18n.language || 'en') ?? ''}
                  </time>
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {(snapshot.status === 'error' || snapshot.status === 'ready') && problem && !problem.silent && (
        <div className="p-4 sm:px-5">
          <SpecsProblemNotice problem={problem} onRetry={onRetry} />
        </div>
      )}
      {snapshot.status === 'ready' && snapshot.hasMore && (
        <div className="border-t border-border px-4 py-3 sm:px-5">
          <SecondaryButton className={SPECS_CONTROL} onClick={onLoadMore} disabled={snapshot.loadingMore} aria-disabled={snapshot.loadingMore}>
            {snapshot.loadingMore ? t('specs.project.loading') : t('specs.project.activity.loadMore')}
          </SecondaryButton>
        </div>
      )}
    </section>
  )
}
