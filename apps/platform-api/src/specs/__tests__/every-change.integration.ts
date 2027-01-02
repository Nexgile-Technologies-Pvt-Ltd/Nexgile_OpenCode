/**
 * Whatever a person changes in Specs leaves an entry in the audit log with their name, and the entry says what it is about (QAL, #2522; docs/cloud/audit-log.md, "What an
 * entry is about"), as studio/__tests__/every-change.integration.ts asks it of Studio. Every route of Specs that can change something is called here once, with the request of
 * the isolation suite. For those whose request here changes nothing, because something is missing or it is so already, the entry stands beside them. What writes none
 * says why at the route, or names the entry that comes later.
 *
 * A new route needs nothing here when its request in test/isolation-fixtures.ts does something: this test finds the entry, and that it names its thing. A new kind of
 * thing needs its name in audit/named-in-specs.ts, and its trigger `audit_name_keep_deleted` when it can be deleted for good.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AuditEventsPage, ROUTES, type AnyRouteDef, type AuditEventSummary } from '@nexgile/platform-client'
import { requestFor } from '../../../test/helpers/isolation.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from '../../../test/isolation-fixtures.ts'
import { AUDIT_ACTIONS, isAuditAction } from '../../audit/catalogue.ts'
import { KINDS_OF_SPECS } from '../../audit/named-in-specs.ts'
import { SPECS_ROUTE_IDS } from '../../flags/registry.ts'
import { createHandlers } from '../../handlers.ts'

setDefaultTimeout(900_000)

/** The request of the isolation suite meets something that is not there, or that is so already. This is the entry when there is something. */
const ENTRY_WHEN_THERE_IS_SOMETHING: Record<string, string> = {
  'specs.agentChats.decideChanges': 'specs.suggestion.accepted',
  'specs.agentJobs.create': 'specs.agent_job.requested',
  'specs.aiTestSets.import': 'specs.ai_test_set.imported',
  'specs.aiTestSets.importResult': 'specs.ai_test_result.imported',
  'specs.apiCallers.importLog': 'specs.api_callers.log_imported',
  'specs.approvalDefault.put': 'specs.approval_default.changed',
  'specs.approvalTemplates.update': 'specs.approval_template.updated',
  'specs.attachments.create': 'specs.attachment.added',
  'specs.automations.acceptRunAs': 'automations.run_as_accepted',
  'specs.automations.addRecommended': 'automations.created',
  'specs.automations.answerOffer': 'specs.automation.offer_answered',
  'specs.automations.approveCall': 'automations.call_approved',
  'specs.automations.enable': 'automations.enabled',
  'specs.automations.rejectCall': 'automations.call_rejected',
  'specs.automations.switchLine': 'automations.updated',
  'specs.automations.tryOffer': 'automations.run_requested',
  'specs.automations.turnOnCodeDrift': 'automations.created',
  'specs.automations.updateRecommended': 'automations.recommended_updated',
  'specs.caseStates.put': 'specs.requirement_case.said',
  'specs.closing.confirm': 'specs.closing.changed',
  'specs.closing.confirmDate': 'specs.closing.changed',
  'specs.closing.start': 'specs.closing.changed',
  'specs.codeOwners.setPeople': 'specs.code_owner.people_changed',
  'specs.codeRepositories.read': 'workspace.created',
  'specs.codeSorts.create': 'specs.code_sort.changed',
  'specs.codeSorts.start': 'specs.code_sort.changed',
  'specs.codeUses.start': 'workspace.created',
  'specs.commentChecks.ask': 'specs.agent_job.requested',
  'specs.comments.reopen': 'specs.comment.reopened',
  'specs.comparisons.answer': 'specs.feature_comparison.changed',
  'specs.comparisons.compare': 'specs.agent_job.requested',
  'specs.comparisons.removeFeature': 'specs.feature_comparison.changed',
  'specs.contractScope.mark': 'specs.contract_scope.marked',
  'specs.contracts.replace': 'specs.contract.replaced',
  'specs.controlLists.use': 'specs.demand_list.taken_up',
  'specs.controlProofs.create': 'specs.control_proof.added',
  'specs.controls.check': 'specs.control.checked',
  'specs.cutover.delete': 'specs.cutover.changed',
  'specs.cutover.startRun': 'specs.cutover.run_started',
  'specs.demandLists.create': 'specs.demand_list.created',
  'specs.demandLists.fillWorkbook': 'specs.demand_list.exported',
  'specs.demandLists.newEdition': 'specs.demand_list.edition_started',
  'specs.demandLists.setPeople': 'specs.demand_list.people_changed',
  'specs.demands.changeMany': 'specs.demands.changed',
  'specs.demands.update': 'specs.demand.updated',
  'specs.depthCheck.again': 'specs.agent_job.requested',
  'specs.depthCheck.start': 'specs.agent_job.requested',
  'specs.depthCheck.stop': 'specs.agent_job.canceled',
  'specs.deputies.change': 'specs.handover.passed_on',
  'specs.deputies.set': 'specs.handover.passed_on',
  'specs.designDocs.elsewhere': 'specs.design_document.created',
  'specs.designDocs.setRelease': 'specs.document.release_changed',
  'specs.designMap.change': 'specs.suggestion.created',
  'specs.designMap.fromCode': 'specs.agent_job.requested',
  'specs.differences.fromSource': 'specs.difference.found',
  'specs.differences.handOver': 'specs.difference.handed_over',
  'specs.differences.lookAfter': 'specs.looked_after.changed',
  'specs.differences.takeTest': 'specs.difference.decided',
  'specs.drawings.comment': 'specs.drawing.commented',
  'specs.expertInterviews.read': 'specs.expert_interview.decided',
  'specs.expertInterviews.start': 'specs.expert_interview.started',
  'specs.expertInterviews.write': 'specs.expert_interview.started',
  'specs.exports.create': 'specs.repo.exported',
  'specs.featureDesigns.write': 'specs.agent_job.requested',
  'specs.featurePairs.join': 'specs.feature.joined',
  'specs.featurePairs.takeBack': 'specs.feature.join_taken_back',
  'specs.featureRules.unconfirm': 'specs.rule.unconfirmed',
  'specs.features.move': 'specs.project_document.moved',
  'specs.features.setForSpec': 'specs.spec.features_changed',
  'specs.feedback.alarm': 'feedback.item_created',
  'specs.feedback.completeAttachment': 'feedback.attachment_added',
  'specs.feedback.publicSubmit': 'feedback.item_created',
  'specs.feedback.send': 'feedback.item_created',
  'specs.feedback.sendFile': 'feedback.attachment_added',
  'specs.feedback.suggestThemes': 'specs.agent_job.requested',
  'specs.feedbackAlarms.make': 'feedback.alarm_address_made',
  'specs.feedbackMail.make': 'feedback.mail_address_made',
  'specs.feedbackSenders.makeSecret': 'feedback.sender_secret_made',
  'specs.findings.removePerson': 'specs.finding.person_removed',
  'specs.flags.decide': 'specs.alert.hidden',
  'specs.forks.compare': 'specs.product_fork.changed',
  'specs.forks.start': 'specs.product_fork.changed',
  'specs.forks.suggest': 'specs.suggestion.created',
  'specs.goals.decide': 'specs.goals.decided',
  'specs.goals.decideWork': 'specs.goals.work_decided',
  'specs.impact.hold': 'specs.impact.held',
  'specs.imports.apply': 'specs.repo.imported',
  'specs.imports.create': 'specs.repo.import_previewed',
  'specs.knowledge.copies.decide': 'specs.knowledge.copies_decided',
  'specs.knowledge.document': 'specs.knowledge.note_document_created',
  'specs.knowledge.folders.delete': 'specs.knowledge.folder_deleted',
  'specs.knowledge.links.document.create': 'specs.knowledge.link_added',
  'specs.knowledge.links.workItem.create': 'specs.knowledge.link_added',
  'specs.knowledge.pages.correct': 'specs.knowledge.page_corrected',
  'specs.knowledge.personalData.decide': 'specs.knowledge.personal_data_decided',
  'specs.knowledge.pictures.confirm': 'specs.knowledge.picture_described',
  'specs.knowledge.pictures.describe': 'specs.agent_job.requested',
  'specs.knowledge.pictures.forget': 'specs.knowledge.picture_description_removed',
  'specs.knowledge.private.copy': 'specs.knowledge.private_copy_made',
  'specs.knowledge.private.keep': 'specs.knowledge.file_kept_private',
  'specs.knowledge.private.publish': 'specs.knowledge.file_published',
  'specs.knowledge.recording.delete': 'specs.knowledge.recording_deleted',
  'specs.knowledge.retry': 'specs.knowledge.ingest_retried',
  'specs.knowledge.speakers.name': 'specs.knowledge.speakers_named',
  'specs.knowledge.unlock': 'specs.knowledge.password_entered',
  'specs.knowledgeConnections.create': 'specs.knowledge.connection_created',
  'specs.knowledgeConnections.findPlace': 'specs.knowledge.connection_checked',
  'specs.knowledgeConnections.lookAfter': 'specs.knowledge.connection_owner_set',
  'specs.knowledgeConnections.resume': 'specs.knowledge.connection_resumed',
  'specs.knowledgeConnections.setCredential': 'specs.knowledge.connection_credential_changed',
  'specs.lineTests.change': 'specs.test_case.updated',
  'specs.lostPrograms.addTry': 'specs.lost_program.screen_changed',
  'specs.lostPrograms.startSession': 'specs.lost_program.session_started',
  'specs.lostPrograms.stopSession': 'specs.lost_program.session_ended',
  'specs.lostPrograms.writeDocument': 'specs.lost_program.document_written',
  'specs.mapFeatures.place': 'specs.feature.placed',
  'specs.measurements.import': 'specs.measurement.imported',
  'specs.measurements.suggest': 'specs.suggestion.created',
  'specs.meetings.cases': 'specs.agent_job.requested',
  'specs.meetings.read': 'specs.agent_job.requested',
  'specs.meetings.suggest': 'specs.suggestion.created',
  'specs.offers.take': 'specs.suggestion.created',
  'specs.offers.takeBack': 'specs.suggestion.withdrawn',
  'specs.oldSpecs.create': 'specs.old_specs.changed',
  'specs.oldSpecs.start': 'specs.old_specs.changed',
  'specs.oldSpecs.stop': 'specs.old_specs.changed',
  'specs.oldSystem.create': 'specs.old_system.changed',
  'specs.openPoints.changes': 'specs.open_point.updated',
  'specs.openPoints.fileBug': 'specs.test_bug.created',
  'specs.openPoints.followUp': 'specs.work_item.created',
  'specs.openPoints.holdTest': 'specs.open_point.linked',
  'specs.openPoints.keepQuestions': 'specs.open_point.created',
  'specs.openPoints.link': 'specs.open_point.linked',
  'specs.openPoints.log': 'specs.open_point.created',
  'specs.openPoints.suggestWording': 'specs.suggestion.created',
  'specs.outsideActions.again': 'specs.outside_actions.changed',
  'specs.outsideActions.approve': 'specs.outside_actions.approved',
  'specs.outsideActions.back': 'specs.outside_actions.taken_back',
  'specs.outsideActions.change': 'specs.outside_actions.changed',
  'specs.outsideActions.leaveOut': 'specs.outside_actions.changed',
  'specs.outsideActions.look': 'specs.outside_actions.changed',
  'specs.overlaps.agree': 'specs.overlap.agreed',
  'specs.pageTakes.again': 'specs.suggestion.accepted',
  'specs.pageTakes.create': 'specs.suggestion.accepted',
  'specs.pageTakes.undo': 'specs.suggestion.taken_back',
  'specs.parity.pair': 'specs.parity.paired',
  'specs.parity.proposals': 'specs.parity.proposals_answered',
  'specs.parity.prove': 'specs.parity.proved',
  'specs.parity.second': 'specs.parity.answered',
  'specs.pastVersions.read': 'specs.agent_job.requested',
  'specs.pastVersions.table': 'specs.past_version.taken_over',
  'specs.pastWork.start': 'specs.past_work.changed',
  'specs.pastWork.takeBack': 'specs.past_work.changed',
  'specs.phases.finish': 'specs.phase.approved',
  'specs.phases.reopen': 'specs.phase.reopened',
  'specs.phases.sendBack': 'specs.phase.sent_back',
  'specs.phases.withdrawApproval': 'specs.phase.approval_withdrawn',
  'specs.places.answerStep': 'specs.places.changed',
  'specs.productMerges.create': 'specs.product_merge.changed',
  'specs.programmeReleases.freeze': 'specs.programme_release.frozen',
  'specs.projectRequests.create': 'specs.project_request.sent',
  'specs.projectRequests.move': 'specs.project_request.moved',
  'specs.projects.areaStep': 'specs.area_step.dismissed',
  'specs.projects.copyRest': 'specs.project.copied',
  'specs.projects.keepCopy': 'specs.project.copied',
  'specs.questionAnswers.settle': 'specs.question.settled',
  'specs.rechecks.start': 'specs.feature_recheck.changed',
  'specs.rechecks.stop': 'specs.feature_recheck.changed',
  'specs.recovery.continue': 'specs.recovery_run.changed',
  'specs.recovery.create': 'specs.recovery_run.changed',
  'specs.recovery.pause': 'specs.recovery_run.changed',
  'specs.recovery.report.ask': 'specs.recovery_run.changed',
  'specs.recovery.report.change': 'specs.agent_job.requested',
  'specs.recovery.report.decide': 'specs.recovery_run.changed',
  'specs.recovery.report.weigh': 'specs.agent_job.requested',
  'specs.recovery.start': 'specs.recovery_run.changed',
  'specs.recovery.tree.answer': 'specs.recovery_run.changed',
  'specs.recovery.tree.approve': 'specs.recovery_run.changed',
  'specs.recovery.tree.ask': 'specs.agent_job.requested',
  'specs.recovery.tree.undo': 'specs.recovery_run.changed',
  'specs.rehearsals.create': 'specs.rehearsal.added',
  'specs.rehearsals.delete': 'specs.rehearsal.deleted',
  'specs.repositoryCreations.connect': 'specs.repository.created_from_template',
  'specs.repositoryCreations.create': 'specs.repository.creation_started',
  'specs.retirement.decide': 'specs.feature_retirement.changed',
  'specs.retirement.decideWork': 'specs.work_item.canceled',
  'specs.retirement.plan': 'specs.feature_retirement.changed',
  'specs.reviewWalk.answer': 'specs.suggestion.accepted',
  'specs.reviewWalk.ask': 'specs.comment.thread_created',
  'specs.reviewWalk.start': 'specs.phase.review_requested',
  'specs.ruleIds.create': 'specs.suggestion.created',
  'specs.ruleReasons.compare': 'specs.rule_reasons.changed',
  'specs.ruleSamples.create': 'specs.rule_sample.changed',
  'specs.ruleSamples.takeFile': 'specs.rule_sample.changed',
  'specs.ruleSamples.takeFileBack': 'specs.rule_sample.changed',
  'specs.ruleVerdicts.decide': 'specs.open_point.created',
  'specs.ruleWhy.ask': 'specs.agent_job.requested',
  'specs.ruleWhy.keep': 'specs.source.added',
  'specs.scope.cut': 'specs.scope.cut_taken',
  'specs.scope.set': 'specs.scope.changed',
  'specs.secondLook.start': 'specs.agent_job.requested',
  'specs.secondLook.take': 'specs.suggestion.created',
  'specs.securityContacts.set': 'specs.security_contacts.changed',
  'specs.sentPages.send': 'specs.agent_chat.pages_sent',
  'specs.sentPages.take': 'specs.project_document.created',
  'specs.severalAnswers.again': 'specs.agent_job.requested',
  'specs.shared.answer': 'specs.source.confirmed',
  'specs.shared.insert': 'specs.source.added',
  'specs.shared.publish': 'specs.shared_requirement.published',
  'specs.signing.sign': 'specs.phase.approval_added',
  'specs.skillProposals.goBack': 'specs.skill_proposal.taken_back',
  'specs.skillProposals.recommend': 'specs.skill_proposal.recommended',
  'specs.skillProposals.send': 'specs.skill_proposal.sent',
  'specs.skillProposals.try': 'specs.skill_proposal.tried',
  'specs.skills.addFromLibrary': 'specs.project_document.created',
  'specs.skills.keepBuiltin': 'specs.skill.builtin_kept',
  'specs.skills.keepLibrary': 'specs.skill.library_kept',
  'specs.skills.mergeLibrary': 'specs.skill.library_merged',
  'specs.skills.updateBuiltin': 'specs.skill.builtin_updated',
  'specs.skills.updateFromLibrary': 'specs.skill.library_updated',
  'specs.sourceQuestions.ask': 'specs.comment.thread_created',
  'specs.sourceQuestions.takeReply': 'specs.source.added',
  'specs.sources.confirm': 'specs.source.confirmed',
  'specs.sources.create': 'specs.source.added',
  'specs.sources.validity.set': 'specs.source.dated',
  'specs.specs.restore': 'specs.spec.restored',
  'specs.suggestions.accept': 'specs.suggestion.accepted',
  'specs.suggestions.create': 'specs.suggestion.created',
  'specs.suggestions.decide': 'specs.suggestion.accepted',
  'specs.suggestions.reject': 'specs.suggestion.rejected',
  'specs.suggestions.undo': 'specs.suggestion.taken_back',
  'specs.suggestions.withdraw': 'specs.suggestion.withdrawn',
  'specs.suggestions.write': 'specs.suggestion.created',
  'specs.summaries.confirm': 'specs.summary.confirmed',
  'specs.templates.reset': 'specs.template.reset',
  'specs.testAccounts.approve': 'specs.test_accounts.approved',
  'specs.testAccounts.deleteSecret': 'specs.test_accounts.secret_deleted',
  'specs.testCases.import': 'specs.test_cases.imported',
  'specs.testData.keep': 'specs.test_data.kept',
  'specs.testRuns.addCases': 'specs.test_run.updated',
  'specs.testRuns.agentRun': 'specs.test_agent_run.started',
  'specs.testRuns.agentRunStop': 'specs.test_agent_run.stopped',
  'specs.testRuns.importResults': 'specs.test_execution.recorded',
  'specs.testRuns.start': 'specs.test_run.started',
  'specs.themeAnswers.give': 'specs.feedback.theme_answered',
  'specs.themeCases.decide': 'feedback.case_decided',
  'specs.themeCases.remove': 'feedback.case_removed',
  'specs.themeCases.result': 'feedback.case_result',
  'specs.themeVerdicts.ask': 'specs.agent_job.requested',
  'specs.themes.live': 'specs.feedback.theme_live',
  'specs.themes.tell': 'specs.feedback.people_told',
  'specs.topics.include': 'specs.topic.included',
  'specs.topics.setPoint': 'specs.topic.point_set',
  'specs.trackerSending.start': 'specs.tracker.sending_started',
  'specs.trackerSending.stop': 'specs.tracker.sending_stopped',
  'specs.trackerSync.removeWebhook': 'specs.tracker.webhook_removed',
  'specs.trackers.add': 'specs.tracker.added',
  'specs.transition.makeSpec': 'specs.spec.created',
  'specs.versions.restore': 'specs.version.restored',
  'specs.wordChanges.create': 'specs.word_change.changed',
  'specs.wordTemplate.put': 'specs.word_template.changed',
  'specs.workItemStatuses.reset': 'specs.work_item_statuses.reset',
  'specs.workItems.addDependency': 'specs.work_item.linked',
  'specs.workItems.generate': 'specs.agent_job.requested',
  'specs.workItems.makePlanTickets': 'specs.tracker.spec_tickets_asked',
  'specs.workItems.makeTicket': 'specs.tracker.ticket_made',
  'specs.workItems.restore': 'specs.work_item.restored',
  'specs.workItems.stillFits': 'specs.work_item.updated',
  'specs.workItems.tick': 'specs.work_item.updated',
}

/** What an entry can be about that has neither a name of its own nor a place: why. */
const WITHOUT_A_NAME: Record<string, string> = {
  organization: 'there is one',
  object: 'a stored file; the entry of the thing that it belongs to stands beside it',
  guest: 'somebody from outside: only who invites guests may know who it was',
  feature_comparison: 'a comparison has no name, and it goes over several projects',
  saved_view: 'a view that only its maker sees',
}

/**
 * A file that is deleted for good is forgotten, with its name (migration 0854_audit_names_of_specs.sql): the entry says in which project it was. A repository that was
 * taken out of a project is still there, and so is the file of a standard: the details name them for those who may see them.
 */
const NOT_KEPT = new Set(['specs.knowledge.file_deleted', 'specs.knowledge.file_removed', 'specs.attachment.deleted', 'specs.repository.disconnected', 'specs.standards.file_added', 'specs.standards.file_removed', 'specs.standards.owner_changed', 'specs.standards.rule_changed'])

/** How the routes say that they write an entry by themselves, without saying which. */
const WRITES_ITS_OWN = /writes? (?:its|their) own audit rows \((?:specs|automations|feedback)\.\*\)/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
const fixtureOf = (id: string) => (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]
const CHANGING = SPECS_ROUTE_IDS.filter((id) => routeOf(id).method !== 'GET')
/** The ones without a request in the isolation suite are called by nobody who is signed in: a form, an address for a program, `git`. */
const CALLED = CHANGING.filter((id) => fixtureOf(id)?.setup)

/** What the reasons name beside entries: jobs of the platform, and a line in its log. */
const NO_ENTRIES = new Set(['storage.verify', 'objects.complete', 'specs.collab.upgrade'])

/** What the reason at a route says: nothing, or the entries that come later, as `specs.code_upload.version_added` or `specs.figma.*`. */
function saidAtRoute(audit: unknown): { owes: boolean; named: string[] } {
  if (audit === null || audit === undefined) return { owes: true, named: [] }
  const reason = typeof audit === 'string' ? audit : (audit as { none: string }).none
  const named = [...reason.matchAll(/\b[a-z_]+(?:\.[a-z_]+)*\.[a-z_]*(?:\*|[a-z])(?![\w/])/g)].map(([name]) => name).filter((name) => !name.endsWith('.ts') && !/^[a-z]+\.\*$/.test(name) && !NO_ENTRIES.has(name))
  return { owes: typeof audit === 'string' || (WRITES_ITS_OWN.test(reason) && named.length === 0), named }
}
const isKnown = (name: string): boolean => (name.endsWith('*') ? Object.keys(AUDIT_ACTIONS).some((action) => action.startsWith(name.slice(0, -1))) : isAuditAction(name))

interface Entry { id: string; action: string; type: string | null; target: string | null }
let w: OrgsWorld
let c: TwoOrgContext
let handlers: Record<string, { audit: unknown }>
const entriesOf = new Map<string, Entry[]>()
const listed = new Map<string, AuditEventSummary>()

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'every-change')
  handlers = createHandlers(w.deps) as unknown as typeof handlers
  const { owner, editor } = c.members.A
  for (const id of CALLED) {
    const { input } = await fixtureOf(id)!.setup!(c)
    entriesOf.set(id, [])
    for (const who of [owner, editor]) {
      const [{ last }] = (await w.t.admin`select coalesce(max(occurred_at), 'epoch')::text as last from audit_events`) as [{ last: string }]
      const { method, path, body } = requestFor(routeOf(id), input)
      w.clock.now += 1_000
      if ((await w.call(who, method, path, body)).status >= 300) continue
      entriesOf.set(id, (await w.t.admin`
        select id, action, target_type as type, target_id as target from audit_events
        where org_id = ${c.orgA.id} and occurred_at > ${last}::timestamptz and outcome = 'success' and actor_id = ${who.userId} order by occurred_at, id`) as Entry[])
      break
    }
  }
  for (let cursor: string | null = null; ; ) {
    const answer = await w.call(owner, 'GET', `/api/v1/orgs/${c.orgA.id}/audit-events?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    const page = AuditEventsPage.parse(answer.body)
    for (const one of page.items) listed.set(one.id, one)
    cursor = page.nextCursor
    if (cursor === null) break
  }
})
afterAll(() => w?.close())

describe('whatever a person changes in Specs', () => {
  test('most of the routes did something here', () => {
    expect(CHANGING.length - CALLED.length).toBeLessThan(10)
    expect([...entriesOf.values()].filter((entries) => entries.length > 0).length).toBeGreaterThan(450)
  })

  test('leaves an entry with their name; what leaves none has its reason, and what could do nothing here has its entry named', () => {
    const wrong = CHANGING.flatMap((id): unknown[] => {
      const { owes, named } = saidAtRoute(handlers[id]!.audit)
      if (named.some((name) => !isKnown(name))) return [{ id, unknown: named.filter((name) => !isKnown(name)) }]
      if ((entriesOf.get(id) ?? []).length > 0 || !owes || id in ENTRY_WHEN_THERE_IS_SOMETHING) return []
      return [{ id, needs: 'a request in test/isolation-fixtures.ts that does something, its reason at the route, or its entry in this test' }]
    })
    expect(wrong).toEqual([])
  })

  test('the entries that are named here are real ones, and are needed: known to the catalogue, and written somewhere in the source', () => {
    const source = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((one) => (one.name === '__tests__' ? [] : one.isDirectory() ? source(join(dir, one.name)) : one.name.endsWith('.ts') && one.name !== 'catalogue.ts' ? [readFileSync(join(dir, one.name), 'utf8')] : []))
    const written = source(join(import.meta.dir, '../..')).join('\n')
    const isWritten = (action: string) => written.includes(`'${action}'`) || written.includes(`'${action.slice(action.lastIndexOf('.') + 1)}'`)
    const wrong = Object.entries(ENTRY_WHEN_THERE_IS_SOMETHING).filter(([id, action]) => !CHANGING.includes(id as never) || !isAuditAction(action) || !isWritten(action) || (entriesOf.get(id) ?? []).length > 0)
    expect(wrong).toEqual([])
  })

  test('each entry says what it is about: the thing has its name in the list, also when this request deleted it, or else the document or the project that it belongs to', () => {
    const about = [...entriesOf].flatMap(([route, entries]) => entries.map((entry) => ({ route, ...entry, names: listed.get(entry.id)?.names ?? {} })))
    const without = about.filter(({ type, target, names }) => UUID.test(target ?? '') && !(type! in WITHOUT_A_NAME) && !names[target!])
    expect(about.filter(({ target, names }) => target !== null && names[target]).length).toBeGreaterThan(400)
    // a name is what people read, not how it is stored
    expect(about.flatMap(({ route, names }) => Object.values(names).filter(({ name }) => /^[[{]/.test(name)).map(({ name }) => ({ route, name })))).toEqual([])
    // what has a name of its own is found by it; a comment, a source or an approval says where it is
    expect(without.filter(({ action, type, names }) => (KINDS_OF_SPECS.includes(type!) && !NOT_KEPT.has(action)) || Object.keys(names).length === 0).map(({ route, action, type }) => ({ route, action, type }))).toEqual([])
  })
})
