/** Email templates (PLT-12 step 7): escaping, header values, link origin, thread links, i18n keys. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { AGENT_WORK_ENDS, AI_CONNECTION_STOP_REASONS, APP_LANGUAGE_CODES, BROWSER_SIGN_IN_STOPS, COMPANY_MAP_BECAME, COMPANY_NOTE_CHOICES, GUEST_PROJECT_ROLES, GUEST_ROLES, KNOWLEDGE_CONNECTION_KINDS, NUMBER_WATCH_IS, PAGE_ALERT_KINDS, PLUGIN_TROUBLES, RECOVERY_PAUSES, SETUP_HANDOVER_STEPS, SPECS_ROLES, SPECS_SHARE_ROLES, TASK_CHECK_PROBLEMS, TASK_FULL_BY, WORKSPACE_FAILURE_REASONS } from '@nexgile/platform-client'
import type { TranslateFn } from '@nexgile/shared/i18n/html'
import { ENDING_KINDS, NOTIFICATION_TYPES, notificationTypeSpec, type NotificationType } from '../../catalogue.ts'
import { mimeText } from '../providers/log.ts'
import { headerValue, html, link, safe, subjectLine, TemplateLinkError } from '../templates/html.ts'
import { EMAIL_TEMPLATES, renderDigest, renderEmail, renderLine, threadPath, type DigestItem } from '../templates/index.ts'
import { emailTranslator, inLanguage, type RenderContext, type RenderedEmail } from '../templates/layout.ts'
import { SAMPLE_ORG, SAMPLE_PAYLOADS, SAMPLE_PUBLIC_URL } from '../templates/samples.ts'

const EN = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
const TYPES = Object.keys(NOTIFICATION_TYPES) as NotificationType[]
/** SGN-2: what a guest of the organisation is sent too. */
const FOR_GUESTS = TYPES.filter((type) => notificationTypeSpec(type).guests !== undefined)
const WS = SAMPLE_PAYLOADS['thread.needs_you'].workspaceId

/** A context whose `t` records every key it is asked for. */
function ctxRecording(o: Partial<RenderContext> = {}): { ctx: RenderContext; keys: Set<string> } {
  const keys = new Set<string>()
  const base = emailTranslator()
  const t: TranslateFn = (key, options) => {
    keys.add(key)
    return base(key, options)
  }
  return {
    keys,
    ctx: { t, publicUrl: SAMPLE_PUBLIC_URL, orgName: SAMPLE_ORG.name, orgSlug: SAMPLE_ORG.slug, personal: false, detail: 'full', replyTo: null, preferencesPath: '/account/notifications', unsubscribeUrl: null, unsubscribeAllUrl: null, ...o },
  }
}

/** Every href and src of an HTML part. */
const urlsOf = (h: string) => [...h.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'))

/**
 * Every email the templates can write: each type with its sample, then each branch a payload or the organisation's
 * detail picks, and a digest of one and of many (its type here is `digest`).
 */
function renderEveryBranch(ctx: RenderContext): Array<{ type: string; email: RenderedEmail }> {
  const out: Array<{ type: string; email: RenderedEmail }> = []
  const one = <T extends NotificationType>(type: T, data: unknown, c: RenderContext) => out.push({ type, email: renderEmail(type, data, c) })
  const digest = (items: DigestItem[], c: RenderContext) => out.push({ type: 'digest', email: renderDigest(items, c) })
  for (const type of TYPES) one(type, SAMPLE_PAYLOADS[type], ctx)
  // a company that reads what somebody answers by email
  one('specs.comment.replied', SAMPLE_PAYLOADS['specs.comment.replied'], { ...ctx, replyTo: 'support@nexgile.example' })
  // CTL-10: a company that runs the installation itself; nobody has a personal space there
  if (!ctx.personal) for (const type of ['org.suspended', 'privacy.breach_notice'] as const) one(type, SAMPLE_PAYLOADS[type], { ...ctx, isSingleOrg: true })
  // QAL-1: each role, and nobody's name
  for (const role of SPECS_ROLES) one('specs.member.added', { ...SAMPLE_PAYLOADS['specs.member.added'], role, actorName: null }, ctx)
  for (const role of [null, ...SPECS_SHARE_ROLES]) one('specs.document.shared', { ...SAMPLE_PAYLOADS['specs.document.shared'], role, actorName: null }, ctx)
  one('specs.document.shared', SAMPLE_PAYLOADS['specs.document.shared'], { ...ctx, detail: 'minimal' })
  // DFT-5: one that waits has its own page; one where nobody knows who left, or only pages
  one('specs.drift.differences_waiting', { ...SAMPLE_PAYLOADS['specs.drift.differences_waiting'], differences: 1, number: 12 }, ctx)
  for (const some of [{ differences: 1, pages: 0 }, { differences: 0, pages: 1 }]) one('specs.drift.person_left', { ...SAMPLE_PAYLOADS['specs.drift.person_left'], personName: null, ...some }, ctx)
  // QAL-2: both reasons, of one and of many, for who may give the access again and for who asks
  for (const some of [{ why: 'suspended', repositories: 3, mayRepair: false }, { why: 'removed', repositories: 2, elsewhere: 1 }, { why: 'suspended', elsewhere: 4 }] as const) one('specs.repositories.unread', { ...SAMPLE_PAYLOADS['specs.repositories.unread'], ...some }, ctx)
  // CMP-8: what a change of a source means, for one entry and for several, and without any name
  for (const what of ['stopped', 'asked', 'back'] as const) for (const more of [0, 1, 12]) one('company_map.source_changed', { ...SAMPLE_PAYLOADS['company_map.source_changed'], what, more }, ctx)
  for (const actorName of [null, 'Olivia Owner']) for (const more of [0, 1, 12]) one('company_map.source_repaired', { ...SAMPLE_PAYLOADS['company_map.source_repaired'], actorName, more }, ctx)
  for (const type of ['company_map.source_changed', 'company_map.source_repaired'] as const) one(type, SAMPLE_PAYLOADS[type], { ...ctx, detail: 'minimal' })
  // DRF-3: the same of a document of Knowledge, with its name for who may open it and without one for who may not
  for (const [source, name] of [[null, 'Sales handbook.docx'], [null, null]] as const) {
    for (const what of ['stopped', 'asked', 'back'] as const) for (const more of [0, 3]) one('company_map.source_changed', { ...SAMPLE_PAYLOADS['company_map.source_changed'], source, name, what, more }, ctx)
    for (const more of [0, 3]) one('company_map.source_repaired', { ...SAMPLE_PAYLOADS['company_map.source_repaired'], source, name, more }, ctx)
  }
  // CTL-9: a key that was taken away, and one that does not answer
  one('customer_key.locked', { ...SAMPLE_PAYLOADS['customer_key.locked'], reason: 'no_answer' }, ctx)
  // MCH-10: one machine and several
  for (const type of ['machine.away', 'machine.disk_full', 'machine.outdated'] as const) for (const more of [undefined, 1, 3]) one(type, { ...SAMPLE_PAYLOADS[type], more }, ctx)
  one('environment.proposal_ended', { ...SAMPLE_PAYLOADS['environment.proposal_ended'], pullRequest: null }, ctx)
  one('environment.builds_failing', { ...SAMPLE_PAYLOADS['environment.builds_failing'], used: null }, ctx)
  for (const type of TYPES.filter((x) => x.startsWith('thread.'))) one(type, { ...SAMPLE_PAYLOADS['thread.needs_you'], title: null }, ctx)
  one('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], inviterName: null }, ctx)
  // docs/cloud/setup.md: each step that can be handed over, with and without the name of whoever did
  for (const step of SETUP_HANDOVER_STEPS) {
    for (const askedBy of ['Sam Rivera', null]) one('setup.step_received', { ...SAMPLE_PAYLOADS['setup.step_received'], step, askedBy }, ctx)
  }
  for (const step of SETUP_HANDOVER_STEPS) {
    for (const opened of [true, false]) one('setup.step_ending', { ...SAMPLE_PAYLOADS['setup.step_ending'], step, opened }, ctx)
    for (const personName of ['Kim Admin', null]) {
      one('setup.handover_finished', { ...SAMPLE_PAYLOADS['setup.handover_finished'], step, personName, hasNote: personName !== null }, ctx)
      one('setup.handover_ending', { ...SAMPLE_PAYLOADS['setup.handover_ending'], step, personName, opened: personName !== null }, ctx)
    }
  }
  // SHW-4: to write in it, and nobody's name
  for (const detail of ['full', 'minimal'] as const) for (const actorName of ['Mia Member', null]) one('chat.shared', { ...SAMPLE_PAYLOADS['chat.shared'], can: 'write', actorName }, { ...ctx, detail })
  one('join_request.made', { ...SAMPLE_PAYLOADS['join_request.made'], personName: null }, ctx)
  one('role_request.made', { ...SAMPLE_PAYLOADS['role_request.made'], personName: null }, ctx)
  one('member.joined', { ...SAMPLE_PAYLOADS['member.joined'], memberName: null }, ctx)
  one('specs.knowledge_source.asked', { ...SAMPLE_PAYLOADS['specs.knowledge_source.asked'], actorName: null }, ctx)
  one('specs.meeting.asked', { ...SAMPLE_PAYLOADS['specs.meeting.asked'], count: 1, actorName: null }, ctx)
  for (const kind of ['asked', 'outside'] as const) one('specs.meeting.waits', { ...SAMPLE_PAYLOADS['specs.meeting.waits'], kind }, ctx)
  one('specs.phase.approval_outdated', { ...SAMPLE_PAYLOADS['specs.phase.approval_outdated'], stepName: '' }, ctx)
  one('workspace.failed', { ...SAMPLE_PAYLOADS['workspace.failed'], reason: 'something_new' }, ctx)
  one('workspace.transferred', { ...SAMPLE_PAYLOADS['workspace.transferred'], byName: '' }, ctx)
  one('workspace.asked_for', { ...SAMPLE_PAYLOADS['workspace.asked_for'], byName: '', name: '' }, ctx)
  for (const reason of WORKSPACE_FAILURE_REASONS) one('workspace.failed', { ...SAMPLE_PAYLOADS['workspace.failed'], reason }, ctx)
  one('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], role: 'admin' }, ctx)
  one('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], role: 'viewer' }, ctx)
  for (const threshold of ['80', '100', 'grace'] as const) {
    for (const limitKey of ['runner.seconds.monthly', 'ai.cost_estimate_microusd.monthly'] as const) {
      one('quota.warning', { ...SAMPLE_PAYLOADS['quota.warning'], threshold, limitKey, stopsAt: threshold === 'grace' ? '2026-11-30T12:10:00.000Z' : null }, ctx)
    }
  }
  // CTL-1: a budget of each period, its warning and its end, for the organisation and for a person
  for (const type of ['budget.organization', 'budget.person'] as const) {
    for (const period of ['day', 'week', 'month'] as const) for (const mark of ['warning', 'end'] as const) one(type, { ...SAMPLE_PAYLOADS[type], period, mark }, ctx)
  }
  // CTL-2: the budget that a group shares, with and without its name; who asks for more, of which budget; and each answer
  for (const mark of ['warning', 'end'] as const) for (const isOwn of [true, false]) for (const detail of ['full', 'minimal'] as const) one('budget.group', { ...SAMPLE_PAYLOADS['budget.group'], mark, isOwn }, { ...ctx, detail })
  for (const about of [{ scope: 'person', group: null }, { scope: 'group', group: 'Mobile' }, { scope: 'organization', group: null }] as const) {
    for (const detail of ['full', 'minimal'] as const) {
      for (const isLate of [true, false]) one('budget.request', { ...SAMPLE_PAYLOADS['budget.request'], ...about, isLate, work: isLate ? 'thread' : 'all' }, { ...ctx, detail })
      for (const answer of ['yes', 'less', 'no'] as const) one('budget.request_answered', { ...SAMPLE_PAYLOADS['budget.request_answered'], ...about, answer, work: answer === 'no' ? 'chat' : 'all', grantedUsd: answer === 'no' ? null : 10 }, { ...ctx, detail })
    }
  }
  one('budget.request', { ...SAMPLE_PAYLOADS['budget.request'], name: '' }, ctx)
  // AUT-5: each limit of a task, one start and many, with minimal email detail (no name of the task), and both reasons why it switched itself off
  for (const by of TASK_FULL_BY) for (const count of [1, 47]) one('workspace.task_full', { ...SAMPLE_PAYLOADS['workspace.task_full'], by, count, ...(['hour', 'day', 'month'].includes(by) ? {} : { until: null }) }, ctx)
  for (const why of ['skipped', 'failed'] as const) for (const count of [1, 20]) one('workspace.task_off', { ...SAMPLE_PAYLOADS['workspace.task_off'], why, count, title: count === 1 ? null : 'Sort new alarms' }, ctx)
  // AUT-4: a question because the check was not sure, one because it failed, and each reason why it can fail
  for (const problem of [null, ...TASK_CHECK_PROBLEMS]) for (const count of [1, 12]) one('workspace.task_asks', { ...SAMPLE_PAYLOADS['workspace.task_asks'], problem, count }, ctx)
  // CTL-11: who switched on the list of single people, and a person whose account is gone
  one('benefit.people_shown', { ...SAMPLE_PAYLOADS['benefit.people_shown'], byName: null }, ctx)
  for (const problem of TASK_CHECK_PROBLEMS) for (const count of [1, 12]) one('workspace.task_check_failed', { ...SAMPLE_PAYLOADS['workspace.task_check_failed'], problem, count, title: count === 1 ? null : 'Sort new alarms' }, ctx)
  for (const type of ['workspace.task_full', 'workspace.task_off', 'workspace.task_asks', 'workspace.task_check_failed'] as const) one(type, SAMPLE_PAYLOADS[type], { ...ctx, detail: 'minimal' })
  one('api_token.expiring', { ...SAMPLE_PAYLOADS['api_token.expiring'], kind: 'service' }, ctx)
  one('api_token.expiring', { ...SAMPLE_PAYLOADS['api_token.expiring'], kind: 'service', directory: true }, ctx)
  one('billing.payment_failed', { ...SAMPLE_PAYLOADS['billing.payment_failed'], reminder: true }, ctx)
  one('specs.suggestion.decided', { ...SAMPLE_PAYLOADS['specs.suggestion.decided'], decision: 'rejected', count: 1, hasReason: true }, ctx)
  for (const decision of ['accepted', 'rejected', 'overtaken'] as const) {
    for (const count of [1, 3]) one('specs.suggestion.decided', { ...SAMPLE_PAYLOADS['specs.suggestion.decided'], decision, count, deciderName: null }, ctx)
  }
  for (const source of ['agent', 'automation', 'mcp', 'api'] as const) {
    for (const reason of ['proposed', 'paused'] as const) one('specs.suggestion.proposed', { ...SAMPLE_PAYLOADS['specs.suggestion.proposed'], source, reason }, ctx)
  }
  // SPC-05: a comment notice without the actor's name, and one on a steering document (no spec: no thread link)
  for (const type of ['specs.comment.mentioned', 'specs.comment.replied', 'specs.comment.resolved'] as const) {
    one(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
    one(type, { ...SAMPLE_PAYLOADS[type], specSlug: null }, ctx)
  }
  // SPC-07: a phase notice without the actor's name (an account that was deleted)
  for (const type of ['specs.review.requested', 'specs.phase.approved', 'specs.phase.reopened'] as const) one(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
  // SPC-10: a work item notice without the actor's name, and Blocked without its reason (minimal email detail)
  for (const type of ['specs.work_item.assigned', 'specs.work_item.unassigned', 'specs.work_item.blocked', 'specs.work_item.reworded'] as const) one(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
  one('specs.work_item.blocked', SAMPLE_PAYLOADS['specs.work_item.blocked'], { ...ctx, detail: 'minimal' })
  // FDB-2: a reason only where an email may hold the words of a project
  for (const type of ['specs.work_item.raised', 'specs.work_item.start_asked', 'specs.theme_answer.asked'] as const) one(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
  one('specs.work_item.raised', SAMPLE_PAYLOADS['specs.work_item.raised'], { ...ctx, detail: 'minimal' })
  // FDB-3: a message that goes out by itself, people who can only be answered in their tickets, and the versions of one that came back
  for (const data of [{ people: 1, byItself: true }, { people: 6, byItself: true }, { people: 0, byItself: false }]) one('specs.theme_live.ready', { ...SAMPLE_PAYLOADS['specs.theme_live.ready'], ...data }, ctx)
  one('specs.theme_live.back', { ...SAMPLE_PAYLOADS['specs.theme_live.back'], fixedIn: null }, ctx)
  for (const type of ['specs.theme_live.back', 'specs.feedback.live'] as const) one(type, SAMPLE_PAYLOADS[type], { ...ctx, detail: 'minimal' })
  // TST-1: a test case's notices without the actor's name
  one('specs.source.changed', { ...SAMPLE_PAYLOADS['specs.source.changed'], withdrawn: true }, ctx)
  for (const period of ['ending', 'ended'] as const) one('specs.source.changed', { ...SAMPLE_PAYLOADS['specs.source.changed'], period }, ctx)
  for (const type of ['specs.test_case.assigned', 'specs.test_case.mentioned'] as const) one(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
  // TST-3: a test run's notice without the actor's name
  one('specs.test_run.assigned', { ...SAMPLE_PAYLOADS['specs.test_run.assigned'], actorName: null }, ctx)
  // PGE-6: each kind of alert, about one thing and about several, by somebody whose account is gone, on a page of the project itself
  for (const kind of PAGE_ALERT_KINDS) for (const count of [1, 3]) one('specs.alert.told', { ...SAMPLE_PAYLOADS['specs.alert.told'], kind, count, ...(count === 1 ? { actorName: null } : { specSlug: null, documentKind: 'feature', docName: 'checkout' }) }, ctx)
  // RPL-1: asked by someone whose account is gone, about a rule
  one('specs.parity.asked', { ...SAMPLE_PAYLOADS['specs.parity.asked'], level: 'rule', actorName: null }, ctx)
  // RPO-7.3: one area by its name (not with minimal email detail), one thing each, every reason of a pause, and a run that was stopped
  const ready = SAMPLE_PAYLOADS['specs.recovery_run.areas_ready']
  one('specs.recovery_run.areas_ready', { ...ready, areas: 1, documents: 1, questions: 1, name: 'src/billing' }, ctx)
  one('specs.recovery_run.areas_ready', { ...ready, areas: 1, documents: 2, questions: 0, name: 'src/billing' }, { ...ctx, detail: 'minimal' })
  // WHL-3: families of features, by name and by number
  one('specs.recovery_run.areas_ready', { ...ready, areas: 1, documents: 6, questions: 0, name: 'Find a plant', way: 'tree' }, ctx)
  one('specs.recovery_run.areas_ready', { ...ready, areas: 1, documents: 6, questions: 0, name: 'Find a plant', way: 'tree' }, { ...ctx, detail: 'minimal' })
  one('specs.recovery_run.areas_ready', { ...ready, way: 'tree' }, ctx)
  for (const reason of RECOVERY_PAUSES) one('specs.recovery_run.paused', { ...SAMPLE_PAYLOADS['specs.recovery_run.paused'], reason }, ctx)
  one('specs.recovery_run.ended', { ...SAMPLE_PAYLOADS['specs.recovery_run.ended'], state: 'stopped', done: 1, failed: 1, documents: 1 }, ctx)
  one('specs.recovery_run.ended', { ...SAMPLE_PAYLOADS['specs.recovery_run.ended'], done: 2, failed: 0, documents: 0 }, ctx)
  // OLD-3: a run that wrote rules and checked them, and one that only checks them
  one('specs.recovery_run.ended', { ...SAMPLE_PAYLOADS['specs.recovery_run.ended'], rules: { agree: 40, person: 3 } }, ctx)
  // WHL-5: the report of a run, with one page, without a price, with nothing to decide, and of a run that was stopped
  const report = { pages: 42, requirements: 161, criteria: 1284, minutes: 52, costUsd: 7.8, differs: 9, nobody: 5 }
  for (const [state, more] of [['done', {}], ['stopped', {}], ['stopped', { differs: 0, nobody: 0 }], ['done', { differs: 1, nobody: 0, pages: 1, costUsd: null }], ['done', { differs: 0, nobody: 0, minutes: null }], ['done', { newProduct: true }], ['done', { newProduct: true, differs: 0, nobody: 0 }], ['done', { pages: 0, requirements: 0, criteria: 0 }], ['done', { pages: 0, requirements: 0, criteria: 0, costUsd: null }]] as const) one('specs.recovery_run.ended', { ...SAMPLE_PAYLOADS['specs.recovery_run.ended'], state, failed: 0, report: { ...report, ...more } }, ctx)
  one('specs.recovery_run.budget_low', { ...SAMPLE_PAYLOADS['specs.recovery_run.budget_low'], kind: 'check' }, ctx)
  one('specs.recovery_run.paused', { ...SAMPLE_PAYLOADS['specs.recovery_run.paused'], kind: 'check' }, ctx)
  for (const state of ['done', 'stopped'] as const) one('specs.recovery_run.ended', { ...SAMPLE_PAYLOADS['specs.recovery_run.ended'], kind: 'check', state, done: 0, failed: 0, documents: 0, rules: { agree: 1, person: 1 } }, ctx)
  one('specs.recovery_run.ended', { ...SAMPLE_PAYLOADS['specs.recovery_run.ended'], kind: 'check', done: 0, failed: 0, documents: 0, rules: { agree: 0, person: 0 } }, ctx)
  for (const toAccept of [1, 4]) one('specs.recovery_run.ended', { ...SAMPLE_PAYLOADS['specs.recovery_run.ended'], kind: 'check', done: 0, failed: 0, documents: 0, rules: { agree: 2, person: 0, toAccept } }, ctx)
  // TIM-1: longer work that was done with one page and with none, asked something, or stopped, for each reason
  for (const pages of [0, 1]) one('specs.agent_work.ended', { ...SAMPLE_PAYLOADS['specs.agent_work.ended'], pages, waiting: pages }, ctx)
  for (const why of ['asks', ...AGENT_WORK_ENDS] as const) one('specs.agent_work.ended', { ...SAMPLE_PAYLOADS['specs.agent_work.ended'], why, left: why === 'time' ? 1 : 5 }, ctx)
  // RPL-9: data to delete, and another date of a closed system
  // IMP-11: each step of a plan to retire a feature, and a deputy of its approver
  for (const what of ['approved', 'refused', 'retired'] as const) one('specs.feature_retirement.changed', { ...SAMPLE_PAYLOADS['specs.feature_retirement.changed'], what }, ctx)
  one('specs.feature_retirement.changed', { ...SAMPLE_PAYLOADS['specs.feature_retirement.changed'], standsInFor: null }, ctx)
  for (const kind of ['delete', 'other'] as const) one('specs.closing.due', { ...SAMPLE_PAYLOADS['specs.closing.due'], kind }, ctx)
  // REG-1: an open point's notices without the actor's name, and one that was dismissed
  one('specs.open_point.assigned', { ...SAMPLE_PAYLOADS['specs.open_point.assigned'], actorName: null }, ctx)
  one('specs.open_point.overdue', { ...SAMPLE_PAYLOADS['specs.open_point.overdue'], ownerName: null }, ctx)
  for (const outcome of ['decided', 'confirmed', 'wrong', 'dismissed'] as const) one('specs.open_point.decided', { ...SAMPLE_PAYLOADS['specs.open_point.decided'], actorName: null, outcome }, ctx)
  // RUL-3: one rule to check, from somebody whose account is gone
  one('specs.controls.went_back', { ...SAMPLE_PAYLOADS['specs.controls.went_back'], count: 1 }, ctx)
  // BIG-3: one page, from somebody whose account is gone
  one('specs.pages.sent', { ...SAMPLE_PAYLOADS['specs.pages.sent'], count: 1, actorName: null }, ctx)
  one('specs.rule_checks.sent', { ...SAMPLE_PAYLOADS['specs.rule_checks.sent'], count: 1, actorName: null }, ctx)
  // LRN-5: whoever sent the proposal has no name any more
  one('specs.skill_proposal.for_you', { ...SAMPLE_PAYLOADS['specs.skill_proposal.for_you'], actorName: null }, ctx)
  one('specs.rule_checks.reminder', { ...SAMPLE_PAYLOADS['specs.rule_checks.reminder'], count: 1 }, ctx)
  // RUL-5: one question, from somebody whose account is gone; answers that came to nothing
  one('specs.expert_interview.sent', { ...SAMPLE_PAYLOADS['specs.expert_interview.sent'], count: 1, actorName: null }, ctx)
  one('specs.expert_interview.done', { ...SAMPLE_PAYLOADS['specs.expert_interview.done'], count: 0, actorName: null }, ctx)
  one('specs.expert_interview.done', { ...SAMPLE_PAYLOADS['specs.expert_interview.done'], count: 1 }, ctx)
  // SCP-6: one question, from somebody whose account is gone, and a set that was closed with answers missing
  for (const type of ['specs.question_set.sent', 'specs.question_set.reminder'] as const) one(type, { ...SAMPLE_PAYLOADS[type], count: 1, actorName: null }, ctx)
  for (const missing of [1, 4]) one('specs.question_set.done', { ...SAMPLE_PAYLOADS['specs.question_set.done'], reason: 'closed', missing }, ctx)
  for (const kind of ['sent', 'reminder'] as const) for (const count of [1, 6]) for (const actorName of ['Sam Rivera', null]) one('guest.questions', { ...SAMPLE_PAYLOADS['guest.questions'], kind, count, actorName }, ctx)
  for (const questions of [1, 6]) for (const inviterName of ['Sam Rivera', null]) one('guest.invitation_received', { ...SAMPLE_PAYLOADS['guest.invitation_received'], role: 'viewer', questions, inviterName }, ctx)
  one('specs.source_questions.reminder', { ...SAMPLE_PAYLOADS['specs.source_questions.reminder'], count: 1 }, ctx)
  // SCP-3: a change request that waits, without the actor's name, and each decision on one
  one('specs.change_request.waiting', { ...SAMPLE_PAYLOADS['specs.change_request.waiting'], actorName: null }, ctx)
  for (const decision of ['accepted', 'refused', 'postponed'] as const) one('specs.change_request.done_for_you', { ...SAMPLE_PAYLOADS['specs.change_request.done_for_you'], actorName: null, decision }, ctx)
  // SGN-8: what the person's deputy did for them; and an item that somebody else, or nobody, has now
  for (const act of ['approved', 'sent_back', 'reopened'] as const) one('specs.phase.done_for_you', { ...SAMPLE_PAYLOADS['specs.phase.done_for_you'], act }, ctx)
  for (const to of [{ to: 'somebody', toName: 'Lea Example' }, { to: 'somebody', toName: null }, { to: 'nobody' }] as const) {
    for (const type of ['specs.work_item.unassigned', 'specs.open_point.unassigned', 'specs.test_bug.unassigned'] as const) one(type, { ...SAMPLE_PAYLOADS[type], ...to }, ctx)
    for (const more of [1, 13]) one('specs.work_item.unassigned', { ...SAMPLE_PAYLOADS['specs.work_item.unassigned'], ...to, more }, ctx)
  }
  // SPC-11, TST-1: several at once
  for (const more of [1, 13]) one('specs.test_case.assigned', { ...SAMPLE_PAYLOADS['specs.test_case.assigned'], more }, ctx)
  for (const more of [1, 13]) for (const type of ['specs.work_item.assigned', 'specs.work_item.unassigned', 'specs.work_item.blocked', 'specs.work_item.reworded'] as const) one(type, { ...SAMPLE_PAYLOADS[type], more }, ctx)
  one('specs.work_item.blocked', { ...SAMPLE_PAYLOADS['specs.work_item.blocked'], more: 2 }, { ...ctx, detail: 'minimal' })
  // SPC-12: a change that was taken back: one or several, open again or still Done, with the name of the pull request and without
  for (const more of [undefined, 1, 13]) for (const isStillDone of [false, true]) for (const detail of ['full', 'minimal'] as const) one('specs.work_item.taken_back', { ...SAMPLE_PAYLOADS['specs.work_item.taken_back'], ...(more ? { more } : {}), isStillDone }, { ...ctx, detail })
  for (const decision of ['accepted', 'refused', 'postponed'] as const) one('specs.change_request.decided', { ...SAMPLE_PAYLOADS['specs.change_request.decided'], actorName: null, decision }, ctx)
  // DSI-2: an exception that was rejected
  one('specs.standards.exception_decided', { ...SAMPLE_PAYLOADS['specs.standards.exception_decided'], decision: 'rejected' }, ctx)
  // SRC-5: a source's notices without its name (minimal email detail)
  for (const type of ['specs.knowledge_source.failing', 'specs.knowledge_source.withdrawal'] as const) one(type, SAMPLE_PAYLOADS[type], { ...ctx, detail: 'minimal' })
  // SGN-5: each change, answer and warning of a request between projects
  for (const kind of ['edited', 'withdrawn', 'asking_canceled'] as const) one('specs.project_request.changed', { ...SAMPLE_PAYLOADS['specs.project_request.changed'], kind }, ctx)
  for (const kind of ['accepted', 'refused', 'done'] as const) one('specs.project_request.answered', { ...SAMPLE_PAYLOADS['specs.project_request.answered'], kind }, ctx)
  for (const kind of ['late', 'moved', 'reopened', 'unanswered', 'item_canceled'] as const) one('specs.project_request.warning', { ...SAMPLE_PAYLOADS['specs.project_request.warning'], kind }, ctx)
  // SGN-9: what somebody left in one project, or in several, whose account may be gone; and each kind of passing on
  for (const project of [{}, { projectId: null, projectKey: null }]) {
    for (const count of [1, 3]) one('handover.left', { ...SAMPLE_PAYLOADS['handover.left'], ...project, count, personName: count === 1 ? null : 'Kim Lee' }, ctx)
  }
  for (const kind of ['passed', 'asked', 'declined'] as const) {
    for (const count of [1, 3]) one('handover.passed_on', { ...SAMPLE_PAYLOADS['handover.passed_on'], kind, count, actorName: count === 1 ? null : 'Sam Rivera' }, ctx)
  }
  one('handover.passed_on', { ...SAMPLE_PAYLOADS['handover.passed_on'], kind: 'declined', count: 1, connectionName: 'fabrikam & Söhne' }, ctx)
  // SRC-9: the access of a connection that ends or ended, to each kind of system, with files that close and without
  for (const system of KNOWLEDGE_CONNECTION_KINDS) {
    for (const kind of ['ends', 'ended'] as const) one('knowledge.connection_ending', { ...SAMPLE_PAYLOADS['knowledge.connection_ending'], system, kind, ...(system === 'figma' || system === 'mcp' ? { closesOn: null } : {}) }, ctx)
  }
  // END-5: each kind of thing that ends, before and afterwards
  for (const kind of ENDING_KINDS) {
    for (const over of [false, true]) one('ending.near', { ...SAMPLE_PAYLOADS['ending.near'], kind, over, sends: kind === 'tracker' ? { projectKey: 'PAY', trackerId: crypto.randomUUID() } : null }, ctx)
  }
  one('ending.near', { ...SAMPLE_PAYLOADS['ending.near'], kind: 'secret', workspaceId: crypto.randomUUID() }, ctx)
  // a Jira that a relay signs in to, and RPO-9: such a Git server: the new token goes into the relay's file
  one('knowledge.connection_ending', { ...SAMPLE_PAYLOADS['knowledge.connection_ending'], system: 'jira_datacenter', kind: 'ended', relay: true, closesOn: null }, ctx)
  one('git.token_invalid', { ...SAMPLE_PAYLOADS['git.token_invalid'], relay: true }, ctx)
  // PRQ-6: each reason why somebody links their account
  for (const o of [{ why: 'asked', several: true }, { why: 'ended' }, { why: 'sso' }] as const) {
    one('git.account_needed', { ...SAMPLE_PAYLOADS['git.account_needed'], ...o }, ctx)
    // CTL-5: and for what they may read
    one('git.account_needed', { ...SAMPLE_PAYLOADS['git.account_needed'], ...o, rights: true }, ctx)
  }
  one('git.account_needed', { ...SAMPLE_PAYLOADS['git.account_needed'], rights: true }, ctx)
  // QAL: each reason why an AI connection stopped
  // SCN-1: both reasons, of one and of many, with and without the repository (minimal email detail)
  for (const detail of ['full', 'minimal'] as const) {
    for (const why of ['taken', 'accepted_over'] as const) for (const count of [1, 3]) one('security.findings.new', { ...SAMPLE_PAYLOADS['security.findings.new'], why, count }, { ...ctx, detail })
    one('security.finding.assigned', SAMPLE_PAYLOADS['security.finding.assigned'], { ...ctx, detail })
    for (const count of [1, 3]) one('security.packages.hit', { weaknesses: count, repositories: count, worst: 'critical' }, { ...ctx, detail })
  }
  for (const why of BROWSER_SIGN_IN_STOPS) one('browser.sign_in_stopped', { ...SAMPLE_PAYLOADS['browser.sign_in_stopped'], why }, ctx)
  for (const stop of AI_CONNECTION_STOP_REASONS) one('ai.connection_failing', { ...SAMPLE_PAYLOADS['ai.connection_failing'], stop }, ctx)
  // SGN-2: an invitation and a new document for each role, with and without the name of who shares; and everything a guest
  // is sent, whose links and reason are a guest's (a personal space has none)
  for (const role of GUEST_ROLES) {
    for (const inviterName of ['Sam Rivera', null]) {
      one('guest.invitation_received', { ...SAMPLE_PAYLOADS['guest.invitation_received'], role, inviterName }, ctx)
      // SGN-7: a part of a project, which nobody approves as a whole
      if (role !== 'approver') one('guest.invitation_received', { ...SAMPLE_PAYLOADS['guest.invitation_received'], withArea: true, role, inviterName }, ctx)
      for (const documents of [1, 4]) one('guest.document_added', { ...SAMPLE_PAYLOADS['guest.document_added'], role, inviterName, documents }, { ...ctx, guest: true })
    }
  }
  one('guest.invitation_accepted', { ...SAMPLE_PAYLOADS['guest.invitation_accepted'], guestName: null }, ctx)
  // SGN-10: a role on a whole project, with and without the name of who gives it; and what is asked before an access ends
  for (const role of GUEST_PROJECT_ROLES) {
    for (const inviterName of ['Sam Rivera', null]) {
      one('guest.invitation_received', { ...SAMPLE_PAYLOADS['guest.invitation_received'], wholeProject: true, role, inviterName }, ctx)
      one('guest.project_added', { ...SAMPLE_PAYLOADS['guest.project_added'], role, inviterName }, { ...ctx, guest: true })
    }
  }
  for (const guests of [1, 4]) for (const type of ['guest.review_due', 'guest.access_paused'] as const) one(type, { ...SAMPLE_PAYLOADS[type], guests }, ctx)
  one('guest.access_ending', { ...SAMPLE_PAYLOADS['guest.access_ending'], guestName: null, days: 1 }, ctx)
  one('member.access_ending', { ...SAMPLE_PAYLOADS['member.access_ending'], memberName: null, days: 1 }, ctx)
  // SGN-8: what became of a deputy, to either of the two; and why a deputy hears of a request
  for (const you of ['deputy', 'person'] as const) for (const kind of ['set', 'changed', 'ended', 'left'] as const) one('specs.deputy.changed', { ...SAMPLE_PAYLOADS['specs.deputy.changed'], you, kind, actorName: null }, ctx)
  // #1308: a version of a library skill, with and without the names (minimal email detail)
  for (const detail of ['full', 'minimal'] as const) {
    one('skills.version.waits', { ...SAMPLE_PAYLOADS['skills.version.waits'], actorName: null }, { ...ctx, detail })
    for (const decision of ['approved', 'rejected'] as const) one('skills.version.decided', { ...SAMPLE_PAYLOADS['skills.version.decided'], decision }, { ...ctx, detail })
  }
  // CMP-7: what became of an entry of the company map, with and without the names (minimal email detail)
  for (const detail of ['full', 'minimal'] as const) {
    const changed = SAMPLE_PAYLOADS['company_map.changed']
    for (const became of COMPANY_MAP_BECAME) one('company_map.changed', { ...changed, became }, { ...ctx, detail })
    for (const payload of [{ ...changed, more: 0, morePlaces: 0, since: null }, { ...changed, more: 3, morePlaces: 1 }]) one('company_map.changed', payload, { ...ctx, detail })
  }
  // PRV-2: a new version of the company map, or a new model, that answers worse
  for (const what of ['found', 'unsure'] as const) one('company_map.wrong_found', { ...SAMPLE_PAYLOADS['company_map.wrong_found'], what }, ctx)
  for (const what of ['better', 'right', 'refused'] as const) one('company_map.wrong_answered', { ...SAMPLE_PAYLOADS['company_map.wrong_answered'], what }, ctx)
  for (const what of ['version', 'model'] as const) for (const worse of [1, 2]) one('company_map.worse', { what, worse }, ctx)
  // USE-6: each rule, for the first time and still; over everything there is; from somebody else; and for whoever may not ask for it
  const told = SAMPLE_PAYLOADS['company_map.number_told']
  for (const is of NUMBER_WATCH_IS) for (const isStill of [false, true]) one('company_map.number_told', { ...told, is, isStill, ...(is === 'no_value' && { value: null, limit: null }) }, ctx)
  one('company_map.number_told', { ...told, by: 'Olivia Owner', from: null, to: null, before: null, sources: [] }, ctx)
  one('company_map.number_told', { ...told, by: 'Olivia Owner', numberId: null, title: null, value: null, unit: null, limit: null, before: null, from: null, to: null, sources: [] }, ctx)
  one('company_map.number_told', told, { ...ctx, detail: 'minimal' })
  for (const from of ['2027-01-03', '2027-01-09']) one('company_map.number_told', { ...told, from, to: '2027-01-09' }, ctx)
  for (const why of ['no_right', 'not_there', 'meaning', 'own_rows', 'no_answer'] as const) for (const detail of ['full', 'minimal'] as const) one('company_map.watch_stopped', { ...SAMPLE_PAYLOADS['company_map.watch_stopped'], why, message: why === 'no_answer' ? 'The database did not answer.' : null }, { ...ctx, detail })
  // CMP-6: whoever wrote a note is asked about it, and both hear what was decided
  for (const detail of ['full', 'minimal'] as const) {
    const [asked, decided] = [SAMPLE_PAYLOADS['company_map.note_asked'], SAMPLE_PAYLOADS['company_map.note_decided']]
    for (const payload of [asked, { ...asked, entry: null, actorName: null }]) one('company_map.note_asked', payload, { ...ctx, detail })
    for (const right of COMPANY_NOTE_CHOICES) for (const isYours of [true, false]) one('company_map.note_decided', { ...decided, right, isYours }, { ...ctx, detail })
  }
  // CTL-14: plugins that wait, whose place cannot be read, and that a workspace cannot use, with and without the names (minimal email detail)
  for (const detail of ['full', 'minimal'] as const) {
    const waits = SAMPLE_PAYLOADS['plugins.version.waits']
    for (const payload of [waits, { ...waits, more: 1, marketplace: null }, { ...waits, more: 0 }, { ...waits, more: 0, version: null }]) one('plugins.version.waits', payload, { ...ctx, detail })
    for (const isMarketplace of [true, false]) for (const problem of ['not_read', 'gone', 'refused'] as const) one('plugins.place.problem', { ...SAMPLE_PAYLOADS['plugins.place.problem'], isMarketplace, problem }, { ...ctx, detail })
    for (const what of PLUGIN_TROUBLES) one('plugins.trouble', { ...SAMPLE_PAYLOADS['plugins.trouble'], what }, { ...ctx, detail })
  }
  // STU-8 (#1580): what became of a release, with and without the names (minimal email detail)
  for (const detail of ['full', 'minimal'] as const) {
    one('studio.release.waits', { ...SAMPLE_PAYLOADS['studio.release.waits'], actorName: null }, { ...ctx, detail })
    for (const what of ['approved', 'refused', 'signed', 'taken_back'] as const) one('studio.release.decided', { ...SAMPLE_PAYLOADS['studio.release.decided'], what }, { ...ctx, detail })
    // BLD-9: a branch that comes into another one. Without a name it happened at the host
    one('studio.promotion.waits', { ...SAMPLE_PAYLOADS['studio.promotion.waits'], actorName: null }, { ...ctx, detail })
    // #2215: what waits for a second person, and what became of it, of each kind; skills also several at once
    for (const decision of [null, 'approved', 'refused'] as const) {
      for (const what of ['skill', 'table', 'app'] as const) {
        for (const more of what === 'skill' ? [0, 1, 39] : [0]) {
          const said = { ...SAMPLE_PAYLOADS['studio.library.waits'], what, more, actorName: more === 1 ? null : 'Ada Admin' }
          if (decision === null) one('studio.library.waits', said, { ...ctx, detail })
          else one('studio.library.decided', { ...said, decision }, { ...ctx, detail })
        }
      }
      for (const what of ['set', 'judge'] as const) {
        const said = { ...SAMPLE_PAYLOADS['studio.proposal.waits'], what, at: what === 'set' ? SAMPLE_PAYLOADS['studio.proposal.waits'].at : 'polite-answer' }
        if (decision === null) one('studio.proposal.waits', said, { ...ctx, detail })
        else one('studio.proposal.decided', { ...said, decision }, { ...ctx, detail })
      }
    }
    for (const what of ['yes', 'no', 'came_in', 'closed', 'withdrawn', 'undone'] as const) for (const actorName of ['Ada Admin', null]) one('studio.promotion.decided', { ...SAMPLE_PAYLOADS['studio.promotion.decided'], what, actorName }, { ...ctx, detail })
    one('studio.rules.waits', { ...SAMPLE_PAYLOADS['studio.rules.waits'], actorName: null }, { ...ctx, detail })
    for (const what of ['approved', 'refused', 'signed'] as const) one('studio.rules.decided', { ...SAMPLE_PAYLOADS['studio.rules.decided'], what }, { ...ctx, detail })
    for (const what of ['number', 'time', 'rows'] as const) one('studio.answer.not_right', { ...SAMPLE_PAYLOADS['studio.answer.not_right'], what, actorName: what === 'rows' ? null : 'Eddie Editor' }, { ...ctx, detail })
    one('studio.note.named', { ...SAMPLE_PAYLOADS['studio.note.named'], actorName: null }, { ...ctx, detail })
    one('studio.agents.nobody', SAMPLE_PAYLOADS['studio.agents.nobody'], { ...ctx, detail })
    one('studio.trial.ends', SAMPLE_PAYLOADS['studio.trial.ends'], { ...ctx, detail })
    // RDY-6: each reason for which a hosted Runtime needs somebody
    for (const why of ['key_away', 'shut', 'settings', 'sign_in', 'certificate', 'export', 'bucket', 'no_room', 'away', 'broken', 'slow', 'lost'] as const) one('studio.hosted.needs_you', { ...SAMPLE_PAYLOADS['studio.hosted.needs_you'], why }, { ...ctx, detail })
    one('studio.hosted.export_ready', SAMPLE_PAYLOADS['studio.hosted.export_ready'], { ...ctx, detail })
    // RDY-8: a break with none, one and more minutes that count, what the customer's own address reads, each limit, and what became of a key for the support
    const broken = SAMPLE_PAYLOADS['studio.hosted.break']
    for (const minutes of [0, 1, 14]) one('studio.hosted.break', { ...broken, until: '2026-12-12T10:28:00.000Z', minutes }, { ...ctx, detail })
    for (const what of ['began', 'ended', 'planned', 'test'] as const) one('studio.hosted.elsewhere', { ...SAMPLE_PAYLOADS['studio.hosted.elsewhere'], what, until: what === 'ended' || what === 'planned' ? '2026-12-12T10:28:00.000Z' : null, minutes: 14 }, { ...ctx, detail })
    for (const what of ['runs', 'storage', 'people', 'calls'] as const) for (const level of [80, 100] as const) one('studio.hosted.limit', { ...SAMPLE_PAYLOADS['studio.hosted.limit'], what, level }, { ...ctx, detail })
    for (const what of ['open', 'refused', 'unanswered', 'ended'] as const) one('studio.hosted.help', { ...SAMPLE_PAYLOADS['studio.hosted.help'], what, until: what === 'open' ? '2027-01-12T17:00:00.000Z' : null }, { ...ctx, detail })
    for (const what of ['planned', 'security', 'done', 'kept'] as const) one('studio.hosted.update', { ...SAMPLE_PAYLOADS['studio.hosted.update'], what }, { ...ctx, detail })
    for (const what of ['asked', 'ready', 'used', 'failed', 'unanswered', 'came_back'] as const) for (const moment of [SAMPLE_PAYLOADS['studio.hosted.restore'].moment, null]) if (moment !== null || what === 'came_back' || what === 'failed') one('studio.hosted.restore', { ...SAMPLE_PAYLOADS['studio.hosted.restore'], what, moment }, { ...ctx, detail })
    one('studio.hosted.takeaway', SAMPLE_PAYLOADS['studio.hosted.takeaway'], { ...ctx, detail })
    for (const what of ['not_copied', 'no_whole_copy', 'not_whole', 'not_restored', 'lost', 'lost_for_good', 'falls_over', 'not_updated', 'work_lost'] as const) for (const problem of ['check', null]) one('studio.hosted.operators', { ...SAMPLE_PAYLOADS['studio.hosted.operators'], what, problem }, { ...ctx, detail })
    // LIB-4: a project that goes to other organisations
    for (const what of ['approved', 'refused', 'taken_down'] as const) one('studio.given.decided', { ...SAMPLE_PAYLOADS['studio.given.decided'], what }, { ...ctx, detail })
    for (const what of ['sent', 'reported'] as const) one('studio.given.waits', { ...SAMPLE_PAYLOADS['studio.given.waits'], what }, { ...ctx, detail })
    one('studio.given.ended', SAMPLE_PAYLOADS['studio.given.ended'], { ...ctx, detail })
    one('studio.given.answered', SAMPLE_PAYLOADS['studio.given.answered'], { ...ctx, detail })
    // OBS-5: a first week, one without a run, and numbers that no Runtime tells
    const week = SAMPLE_PAYLOADS['studio.all_runtimes.weekly']
    for (const more of [{ runsBefore: null, costBefore: null, notReached: 0, without: 1 }, { runs: 0, failed: 0, runtimes: 1, without: 2 }, { runs: null, failed: null, costUsd: null, nobody: 0, behind: 0 }]) one('studio.all_runtimes.weekly', { ...week, ...more }, { ...ctx, detail })
    for (const personName of ['Kim Example', null]) one('studio.unit.no_administrator', { ...SAMPLE_PAYLOADS['studio.unit.no_administrator'], personName }, { ...ctx, detail })
    for (const part of ['project', 'folder', 'file'] as const) {
      for (const type of ['studio.lock.asked', 'studio.lock.ended'] as const) one(type, { ...SAMPLE_PAYLOADS[type], part, actorName: part === 'folder' ? null : 'Ada Admin' }, { ...ctx, detail })
    }
    // EVA-8: a critical finding that is new or came back, one that is given to somebody with and without a day, and the summary of a day and a week
    for (const isBack of [false, true]) one('studio.finding.critical', { ...SAMPLE_PAYLOADS['studio.finding.critical'], isBack, agent: isBack ? null : 'Refund clerk', runs: isBack ? null : 400, more: isBack ? 0 : 2 }, { ...ctx, detail, fixed: isBack })
    one('studio.finding.back', SAMPLE_PAYLOADS['studio.finding.back'], { ...ctx, detail })
    for (const until of ['2027-01-29', null]) one('studio.finding.given', { ...SAMPLE_PAYLOADS['studio.finding.given'], until, actorName: until === null ? null : 'Ada Admin' }, { ...ctx, detail })
    for (const every of ['day', 'week'] as const) one('studio.findings.digest', { ...SAMPLE_PAYLOADS['studio.findings.digest'], every, ofAll: every === 'week' }, { ...ctx, detail })
    for (const may of ['look', 'change', 'release', 'manage'] as const) one('studio.access.let_in', { ...SAMPLE_PAYLOADS['studio.access.let_in'], may, actorName: may === 'look' ? null : 'Ada Admin' }, { ...ctx, detail })
  }
  // SCN-1: a security finding, with and without the repository (minimal email detail), and one whose time of being accepted is over
  for (const detail of ['full', 'minimal'] as const) {
    one('security.finding.assigned', SAMPLE_PAYLOADS['security.finding.assigned'], { ...ctx, detail })
    for (const why of ['taken', 'accepted_over'] as const) for (const count of [1, 2]) one('security.findings.new', { ...SAMPLE_PAYLOADS['security.findings.new'], why, count, findingId: count === 1 ? SAMPLE_PAYLOADS['security.finding.assigned'].findingId : null }, { ...ctx, detail })
  }
  for (const standsInFor of ['Kim Example', null]) {
    one('specs.review.requested', { ...SAMPLE_PAYLOADS['specs.review.requested'], standsInFor }, ctx)
    one('specs.open_point.due', { ...SAMPLE_PAYLOADS['specs.open_point.due'], standsInFor }, ctx)
    for (const why of ['date_over', 'code_changed', 'code_gone'] as const) one('specs.open_point.look_again', { ...SAMPLE_PAYLOADS['specs.open_point.look_again'], why, dueOn: why === 'date_over' ? '2027-01-31' : null, standsInFor }, ctx)
  }
  if (!ctx.personal) for (const type of FOR_GUESTS) one(type, SAMPLE_PAYLOADS[type], { ...ctx, guest: true, detail: 'minimal' })
  // SAG-04: both requests, with and without the requester's name and the automation's name (minimal email detail),
  // and each pause reason
  for (const reason of ['new_person', 'wider_restrictions'] as const) {
    for (const detail of ['full', 'minimal'] as const) one('automations.run_as_requested', { ...SAMPLE_PAYLOADS['automations.run_as_requested'], reason, requestedByName: null }, { ...ctx, detail })
  }
  for (const reason of ['run_as_no_access', 'run_as_left', 'failing'] as const) {
    for (const detail of ['full', 'minimal'] as const) one('automations.paused', { ...SAMPLE_PAYLOADS['automations.paused'], reason }, { ...ctx, detail })
  }
  for (const detail of ['full', 'minimal'] as const) {
    for (const kind of ['first', 'last_day'] as const) for (const count of [1, 2]) one('automations.run_waits', { ...SAMPLE_PAYLOADS['automations.run_waits'], kind, count }, { ...ctx, detail })
    one('automations.needs_look', SAMPLE_PAYLOADS['automations.needs_look'], { ...ctx, detail })
    for (const reason of ['month_limit', 'day_limit'] as const) one('automations.needs_look', { ...SAMPLE_PAYLOADS['automations.needs_look'], reason, date: '2027-01-01' }, { ...ctx, detail })
  }
  // WIS-5: an answer that is asked by the clock: one number or rows, counted in two ways or not, and each reason why there is none
  for (const detail of ['full', 'minimal'] as const) {
    const answer = SAMPLE_PAYLOADS['data.answer']
    for (const check of ['same', 'differs', 'none'] as const) for (const second of ['2850', null]) one('data.answer', { ...answer, check, second: check === 'differs' ? second : null, period: second }, { ...ctx, detail })
    one('data.answer', { ...answer, ownRows: true }, { ...ctx, detail })
    one('data.answer', { ...answer, check: 'none', isChecked: true }, { ...ctx, detail })
    for (const check of ['same', 'differs'] as const) one('data.answer', { ...answer, check, second: '2901', checkedIn: ['CRM'] }, { ...ctx, detail })
    for (const moreRows of [0, 1, 30]) one('data.answer', { ...answer, value: null, change: null, rows: [{ label: 'North', value: '12' }, { label: 'South', value: null }], moreRows }, { ...ctx, detail })
    for (const why of ['later', 'left_out', 'no_rows', 'no_value', 'failed', 'no_right', 'no_place'] as const) one('data.answer_missing', { ...SAMPLE_PAYLOADS['data.answer_missing'], why, message: why === 'failed' ? 'There is no table "orders" here.' : null }, { ...ctx, detail })
    for (const why of ['later', 'left_out'] as const) one('data.answer_missing', { ...SAMPLE_PAYLOADS['data.answer_missing'], why, source: 'ERP' }, { ...ctx, detail })
    for (const became of ['changed', 'gone', 'outdated']) for (const kind of ['number', 'thing']) for (const number of [32, null]) one('data.answer', { ...answer, ofMap: true, change: number === null ? null : answer.change, changes: [{ kind, title: 'Turnover', became, number, at: '2027-01-01T09:00:00.000Z', note: number === null ? null : 'Cancelled orders no longer count.' }], moreChanges: number ?? 1 }, { ...ctx, detail })
  }
  digest([{ type: 'thread.finished', data: SAMPLE_PAYLOADS['thread.finished'] }], ctx)
  digest(Array.from({ length: 25 }, () => ({ type: 'thread.finished' as const, data: SAMPLE_PAYLOADS['thread.finished'] })), ctx)
  digest([{ type: 'specs.comment.replied', data: SAMPLE_PAYLOADS['specs.comment.replied'] }], ctx)
  return out
}

test('a field that a later release put into a notification is left out, and the email, its line in a digest and its push say what they say without it', () => {
  const { ctx } = ctxRecording()
  for (const type of TYPES) {
    const kept = { ...SAMPLE_PAYLOADS[type], ofALaterRelease: { more: 'Secret words' } }
    expect([type, renderEmail(type, kept, ctx)]).toEqual([type, renderEmail(type, SAMPLE_PAYLOADS[type], ctx)])
    expect([type, renderLine(type, kept, ctx)]).toEqual([type, renderLine(type, SAMPLE_PAYLOADS[type], ctx)])
    // what is kept stays as it is, and one that says something else than its type is no email
    expect(kept).toHaveProperty('ofALaterRelease')
  }
  expect(JSON.stringify(TYPES.map((type) => renderEmail(type, { ...SAMPLE_PAYLOADS[type], content: 'Secret words' }, ctx)))).not.toContain('Secret words')
  expect(() => renderEmail('thread.needs_you', { ...SAMPLE_PAYLOADS['thread.needs_you'], workspaceId: 7, more: 1 }, ctx)).toThrow()
})

describe('what a guest of an organisation is sent (SGN-2)', () => {
  test('the footer of an email that is always sent does not say that a notification setting brought it', () => {
    const { ctx } = ctxRecording()
    const footer = (type: NotificationType) => renderEmail(type, SAMPLE_PAYLOADS[type], ctx).text.split('\n-- \n')[1]!
    expect(footer('workspace.failed')).toContain('because of your notification settings')
    for (const type of TYPES.filter((x) => notificationTypeSpec(x).mandatory)) expect(footer(type), type).not.toContain('because of your notification settings')
    expect(footer('api_token.expiring')).toContain(`This email from ${SAMPLE_ORG.name} is always sent, because your account needs it.`)
  })

  test('a guest who was given several documents reads "them", and one document stays "it"', () => {
    const { ctx } = ctxRecording()
    const text = (role: (typeof GUEST_ROLES)[number], documents: number) => renderEmail('guest.document_added', { ...SAMPLE_PAYLOADS['guest.document_added'], role, documents }, { ...ctx, guest: true }).text
    expect(text('approver', 3)).toContain('You can read them, comment on them and approve them now')
    expect(text('commenter', 2)).toContain('You can read them and comment on them now')
    expect(text('viewer', 2)).toContain('You can read them now')
    expect(text('viewer', 2)).toContain('Open the first document')
    expect(text('approver', 1)).toContain('You can read it, comment on it and approve it now')
    expect(text('approver', 1)).toContain('Open the document')
  })

  test('a signed approval of a phase without steps names no step', () => {
    const { ctx } = ctxRecording()
    const text = (stepName: string) => renderEmail('specs.phase.approval_outdated', { ...SAMPLE_PAYLOADS['specs.phase.approval_outdated'], stepName }, ctx).text
    expect(text('Legal')).toContain('Your approval in the step Legal was for an earlier text')
    expect(text('')).toContain('Your signed approval was for an earlier text')
    expect(text('')).not.toContain('in the step')
  })

  test('leads to their own page of it, and says neither the project, the spec nor a comment', () => {
    expect([...FOR_GUESTS].sort()).toEqual([
      'guest.document_added',
      'specs.change_request.waiting',
      'specs.comment.mentioned',
      'specs.comment.replied',
      'specs.comment.resolved',
      'specs.phase.approval_outdated',
      'specs.phase.approved',
      'specs.phase.reopened',
      'specs.phase.sent_back',
      'specs.phase.step_opened',
      'specs.phase.step_reminder',
      'specs.review.requested',
    ])
    const { ctx } = ctxRecording({ guest: true, detail: 'minimal' })
    for (const type of FOR_GUESTS) {
      const e = renderEmail(type, SAMPLE_PAYLOADS[type], ctx)
      const { documentId, requestId } = SAMPLE_PAYLOADS[type] as { documentId: string; requestId?: string }
      const link = new URL(urlsOf(e.html)[0]!)
      // SCP-3: a change request has a page of its own
      expect([type, `${link.origin}${link.pathname}`]).toEqual([type, `${SAMPLE_PUBLIC_URL}/shared/${SAMPLE_ORG.slug}/${requestId ? `changes/${requestId}` : documentId}`])
      const text = `${e.subject}\n${e.text}\n${e.html}`
      expect([type, text.includes('/o/')]).toEqual([type, false])
      for (const [field, value] of Object.entries(SAMPLE_PAYLOADS[type])) {
        if (['projectKey', 'specSlug', 'specTitle', 'documentTitle', 'excerpt', 'reason', 'title'].includes(field) && typeof value === 'string') expect([type, field, text.includes(value)]).toEqual([type, field, false])
      }
    }
    const digest = renderDigest(FOR_GUESTS.slice(0, 3).map((type) => ({ type, data: SAMPLE_PAYLOADS[type] })), ctx)
    expect(digest.text).toContain(`${SAMPLE_PUBLIC_URL}/shared/${SAMPLE_ORG.slug}`)
    expect(digest.text).not.toContain('/o/')
  })
})

test('an automation that nobody watches: the email names it, says what to do by when, and leads to the run or to the automation; a careful organisation reads no name (QAL-1)', () => {
  const { automationId, runId, automationName } = SAMPLE_PAYLOADS['automations.run_waits']
  const of = <T extends 'automations.run_waits' | 'automations.needs_look'>(type: T, more: object, detail: 'full' | 'minimal' = 'full') => renderEmail(type, { ...SAMPLE_PAYLOADS[type], ...more } as never, { ...ctxRecording().ctx, detail })
  const run = `/o/${SAMPLE_ORG.slug}/specs/NEX/automations/runs/${runId}`
  const page = `/o/${SAMPLE_ORG.slug}/specs/NEX/automations/${automationId}`
  const first = of('automations.run_waits', {})
  expect(first.subject).toBe('An automation in NEX waits for your approval')
  expect(first.text).toContain(`The agent of the automation “${automationName}” in NEX wants to do 2 things that it must ask about first.`)
  expect(first.text).toContain('If nobody does by 5 January 2027 (UTC), the run is cancelled.')
  expect(first.text).toContain(run)
  expect(of('automations.run_waits', { count: 1 }).text).toContain('wants to do 1 thing that it must ask about first')
  const last = of('automations.run_waits', { kind: 'last_day' })
  expect(last.subject).toBe('Last day to answer: an automation in NEX waits for approval')
  expect(last.text).toContain('The run is cancelled on 5 January 2027 (UTC), and nothing of it is done.')
  const failed = of('automations.needs_look', {})
  expect(failed.text).toContain(run)
  expect(failed.text).toContain('Open the run')
  for (const reason of ['month_limit', 'day_limit']) {
    const limit = of('automations.needs_look', { reason, date: '2027-01-01' })
    expect(limit.text).toContain('1 January 2027 (UTC)')
    expect(limit.text).toContain(page)
    expect(limit.text).not.toContain('/runs/')
  }
  for (const e of [of('automations.run_waits', {}, 'minimal'), of('automations.run_waits', { kind: 'last_day' }, 'minimal'), of('automations.needs_look', {}, 'minimal'), of('automations.needs_look', { reason: 'month_limit', date: '2027-01-01' }, 'minimal')]) {
    expect(`${e.subject}${e.text}${e.html}`).not.toContain(automationName)
  }
})

test('a finding whose kind is none of the others says no kind, because "something else" tells nobody anything (EVA-8)', () => {
  for (const type of ['studio.finding.critical', 'studio.finding.back', 'studio.finding.given'] as const) {
    const said = (kind: 'value' | 'other') => renderEmail(type, { ...SAMPLE_PAYLOADS[type], kind } as never, ctxRecording().ctx).text
    expect([type, said('value').includes('What is wrong: wrong value'), said('other').includes('What is wrong')]).toEqual([type, true, false])
  }
})

test('the email on Mondays says each number that is there, and none that no Runtime tells (OBS-5)', () => {
  const lines = (more: object) => renderEmail('studio.all_runtimes.weekly', { ...SAMPLE_PAYLOADS['studio.all_runtimes.weekly'], ...more }, ctxRecording().ctx).text.split('\n').filter((line) => /^\W*(Runs|Failed|Cost|Runtimes|\d+ )/.test(line)).map((line) => line.replace(/^\W+/, ''))
  expect(lines({})).toEqual([
    'Runs: 128,402 (the week before: 114,600)', 'Failed: 1,797 (1.4 of 100 runs)', 'Cost: $4,310.20 (the week before: $3,990.00)', 'Runtimes: 3, not reached now: 1',
    '2 agents that nobody answers for', '1 package that is not everywhere the newest',
  ])
  expect(lines({ runs: 0, runsBefore: null, failed: 0, costUsd: null, costBefore: null, runtimes: 1, notReached: 0, nobody: 0, behind: 0, without: 1 })).toEqual([
    'Runs: 0', 'Failed: 0', 'Runtimes: 1, and it is heard', '1 area does not tell all of these numbers, so they are without it',
  ])
})

test('an invitation to a whole project says project, one to a part of it says part, one to a document says document (SGN-10, SGN-7)', () => {
  const invited = (data: object) => renderEmail('guest.invitation_received', { ...SAMPLE_PAYLOADS['guest.invitation_received'], role: 'viewer', ...data }, ctxRecording().ctx)
  for (const inviterName of ['Sam Rivera', null]) {
    const project = invited({ wholeProject: true, inviterName })
    expect(project.subject).toBe(`${inviterName ?? SAMPLE_ORG.name} invited you to a project on Nexgile`)
    expect(project.text).toContain('Open the project')
    expect(project.text).not.toMatch(/a document|the document/)
    for (const role of ['viewer', 'commenter']) {
      const part = invited({ withArea: true, role, inviterName })
      expect(part.subject).toBe(`${inviterName ?? SAMPLE_ORG.name} shared part of a project with you on Nexgile`)
      expect(part.text).toContain('Open the documents')
      expect(part.text.includes('comment on them')).toBe(role === 'commenter')
      expect(part.text).not.toMatch(/a document|the document\b/)
    }
    const document = invited({ inviterName })
    expect(document.subject).toBe(`${inviterName ?? SAMPLE_ORG.name} shared a document with you on Nexgile`)
    expect(document.text).toContain('Open the document')
  }
})

describe('an answer from a database (WIS-5)', () => {
  const { ctx } = ctxRecording()
  const answer = SAMPLE_PAYLOADS['data.answer']
  const text = (type: 'data.answer' | 'data.answer_missing', payload: object, detail: 'full' | 'minimal' = 'full') => { const { subject, text: said, html } = renderEmail(type, payload as never, { ...ctx, detail }); return { subject, said, html } }
  test('says the number, the change, the time in the zone of the order and whether two ways agree, and links to the page', () => {
    const { subject, said } = text('data.answer', answer)
    expect(subject).toBe('Active customers last week: 2,847 customers')
    for (const words of ['2,847 customers, 11% less than W 52', '4 January 2027 at 08:00 (Europe/Berlin)', 'sales', `/o/${SAMPLE_ORG.slug}/agents/data/${answer.pageId}`]) expect(said).toContain(words)
    expect(text('data.answer', { ...answer, check: 'differs', second: '2850' }).said).toContain('2,850')
    expect([answer, { ...answer, ownRows: true as const }].map((one) => text('data.answer', one).said.includes('It counts only what you may see'))).toEqual([false, true])
    // counted in another system too (#2461)
    expect(text('data.answer', { ...answer, check: 'same', checkedIn: ['CRM', 'Support'] }).said).toContain('also in CRM and Support, and both say the same')
    expect(text('data.answer', { ...answer, check: 'differs', second: '2901', checkedIn: ['CRM'] }).said).toContain('the second one, in CRM, gives 2,901')
    // a number that the company map has approved is not one that was counted in one way
    expect([{}, { isChecked: true as const }].map((more) => ['counted in one way only', 'a checked number of the company map'].map((words) => text('data.answer', { ...answer, check: 'none', ...more }).said.includes(words)))).toEqual([[true, false], [false, true]])
    expect(text('data.answer', { ...answer, says: ['Amounts in USD were changed into EUR with the rates of "Rates <b>".'] }).html).toContain('Amounts in USD were changed into EUR with the rates of “Rates &lt;b&gt;”.')
    expect(text('data.answer', { ...answer, value: null, change: null, rows: [{ label: 'North <b>', value: '12' }], moreRows: 3 }).html).toContain('North &lt;b&gt;: 12 customers')
  })
  test('of an answer over the company map: no number in the subject, and what changed since the last one, with the day where the reader is', () => {
    const over = { ...answer, title: 'Turnover of the regions', connection: 'CRM and ERP', ofMap: true as const }
    const plain = text('data.answer', over)
    expect(plain.subject).toBe('Turnover of the regions: the answer is here')
    expect(plain.said).not.toContain('company map')
    // a list of emails and a locked phone show the subject and the first words, in both parts of the email
    expect(plain.html).toMatch(/<div style="display:none[^>]*>For W 1, asked of “CRM and ERP” on [^<]*(&#847;&zwnj;&nbsp;){150}<\/div>/)
    expect(plain.said.slice(0, 100)).not.toContain('2,847')
    expect(plain.said).toContain('2,847 customers, 11% less than W 52')
    // of one database they stay what they were
    expect(text('data.answer', answer).html).toContain('mso-hide:all;">2,847 customers')
    const change = { kind: 'number', title: 'Turnover <b>', became: 'changed', number: 32, at: '2026-12-31T23:30:00.000Z', note: 'Cancelled orders\n no longer count.' }
    const { said, html } = text('data.answer', { ...over, changes: [change], moreChanges: 2 })
    expect(said.replace(/\s+/g, ' ')).toContain('The number “Turnover <b>” changed in version 32 of the company map on 1 January 2027: Cancelled orders no longer count.')
    for (const words of ['2 more entries of the map that it goes by changed too.', 'Older values were worked out anew.']) expect(said).toContain(words)
    expect(html).toContain('Turnover &lt;b&gt;')
    expect(text('data.answer', { ...over, change: null, changes: [change] }).said).toContain('So this number can differ from those of before.')
    const short = text('data.answer', { ...over, changes: [change], moreChanges: 2 }, 'minimal')
    for (const secret of ['Turnover', 'Cancelled', '2,847', 'CRM']) expect(`${short.subject}${short.said}${short.html}`).not.toContain(secret)
  })
  test('of several sources, a mail about one that does not answer names it, except where names stay out of emails', () => {
    const missing = { ...SAMPLE_PAYLOADS['data.answer_missing'], source: 'ERP' }
    expect([text('data.answer_missing', missing).said, text('data.answer_missing', { ...missing, why: 'left_out' }).said].map((one) => one.includes('ERP'))).toEqual([true, true])
    expect(Object.values(text('data.answer_missing', missing, 'minimal')).join('')).not.toContain('ERP')
  })
  test('says no name where there is none to say', () => {
    for (const detail of ['full', 'minimal'] as const) for (const why of ['later', 'left_out', 'no_rows', 'no_value', 'failed', 'no_right', 'no_place'] as const) {
      const { subject, said } = text('data.answer_missing', { ...SAMPLE_PAYLOADS['data.answer_missing'], why, title: why === 'no_right' ? '' : 'Orders', message: why === 'failed' ? 'It says so.' : null }, detail)
      expect(`${subject} ${said}`).not.toMatch(/“”|\{\{/)
      expect(said.includes('says:')).toBe(why === 'failed' && detail === 'full')
    }
  })
  test('holds no number, no title and no table where an organisation keeps names out of emails', () => {
    for (const { subject, said, html } of [text('data.answer', answer, 'minimal'), text('data.answer', { ...answer, value: null, rows: [{ label: 'North', value: '2847' }] }, 'minimal'), text('data.answer_missing', { ...SAMPLE_PAYLOADS['data.answer_missing'], why: 'failed', message: 'There is no table "salaries" here.' }, 'minimal')]) {
      for (const secret of ['2,847', '2847', 'Active customers', 'salaries', 'sales', 'North']) expect([secret, `${subject}${said}${html}`.includes(secret)]).toEqual([secret, false])
    }
  })
})

describe('a note or a term beside the company map (CMP-6)', () => {
  const { ctx } = ctxRecording()
  const [asked, decided] = [SAMPLE_PAYLOADS['company_map.note_asked'], SAMPLE_PAYLOADS['company_map.note_decided']]
  test('its writer is asked by name, and comes to the entry, or to the list when that one is not for them', () => {
    const { subject, text } = renderEmail('company_map.note_asked', asked, { ...ctx, detail: 'full' })
    expect(subject).toBe('Olivia Owner asks whether what you wrote about “active customer” is still right')
    expect(text).toContain(`/o/${SAMPLE_ORG.slug}/map/entries?entry=word%2Factive-customer`)
    const without = renderEmail('company_map.note_asked', { ...asked, entry: null, actorName: null }, { ...ctx, detail: 'full' })
    expect([without.subject.startsWith('Someone asks'), without.text.includes(`/o/${SAMPLE_ORG.slug}/map/notes`), without.text.includes('active-customer')]).toEqual([true, true, false])
  })
  test('each of the two hears in words of their own what was decided', () => {
    const texts = COMPANY_NOTE_CHOICES.flatMap((right) => [true, false].map((isYours) => renderEmail('company_map.note_decided', { ...decided, right, isYours }, { ...ctx, detail: 'full' }).text))
    expect(new Set(texts).size).toBe(6)
    for (const text of texts) expect(text).toContain('active customer')
  })
  test('names neither the word nor a person where an organisation keeps names out of emails', () => {
    for (const { subject, text, html } of [renderEmail('company_map.note_asked', asked, { ...ctx, detail: 'minimal' }), ...COMPANY_NOTE_CHOICES.map((right) => renderEmail('company_map.note_decided', { ...decided, right }, { ...ctx, detail: 'minimal' }))]) {
      for (const secret of ['active customer', 'Olivia']) expect([secret, `${subject}${text}${html}`.includes(secret)]).toEqual([secret, false])
    }
  })
})

describe('a change of the company map (CMP-7)', () => {
  const { ctx } = ctxRecording()
  const changed = SAMPLE_PAYLOADS['company_map.changed']
  const mail = (over: Partial<typeof changed>, detail: 'full' | 'minimal' = 'full') => renderEmail('company_map.changed', { ...changed, ...over }, { ...ctx, detail })
  test('says what became of it, where the reader uses it, and links to both versions', () => {
    const { subject, text } = mail({})
    expect(subject).toBe('“Turnover” says something else now')
    for (const words of ['And one more entry changed.', 'You use it in:', 'Weekly turnover', 'Board numbers', 'And 2 more places.', `/o/${SAMPLE_ORG.slug}/map/versions?from=2026-12-22T09%3A00%3A00.000Z&to=2026-12-23T14%3A05%3A00.000Z`]) expect(text).toContain(words)
    const only = mail({ more: 0, morePlaces: 0, since: null }).text
    expect(['more entr', 'more place', 'from='].filter((words) => only.includes(words))).toEqual([])
    expect(new Set(COMPANY_MAP_BECAME.map((became) => mail({ became }).subject)).size).toBe(COMPANY_MAP_BECAME.length)
    expect(mail({ title: 'A <b>' }).html).not.toContain('<b>')
  })
  test('names neither the entry nor a place where an organisation keeps names out of emails', () => {
    for (const became of COMPANY_MAP_BECAME) {
      const { subject, text, html } = mail({ became }, 'minimal')
      for (const secret of ['Turnover', 'turnover', 'Weekly', 'Board']) expect([secret, `${subject}${text}${html}`.includes(secret)]).toEqual([secret, false])
    }
  })
})

describe('an answer that somebody called wrong (DRF-5)', () => {
  test('leads to what became of it, and says nothing of what anybody wrote', () => {
    const { ctx } = ctxRecording()
    for (const [type, whats] of [['company_map.wrong_found', ['found', 'unsure']], ['company_map.wrong_answered', ['better', 'right', 'refused']]] as const) {
      const texts = whats.map((what) => renderEmail(type, { ...SAMPLE_PAYLOADS[type], what } as never, { ...ctx, detail: 'full' }))
      expect(new Set(texts.map(({ subject }) => subject)).size).toBe(whats.length)
      for (const { text } of texts) expect(text).toContain(`/o/${SAMPLE_ORG.slug}/map/quality?wrong=${SAMPLE_PAYLOADS[type].wrongId}`)
    }
  })
})

describe('what answers worse than before (PRV-2)', () => {
  test('says how many questions, what answers until then, and where to decide', () => {
    const { ctx } = ctxRecording()
    const { subject, text } = renderEmail('company_map.worse', { what: 'version', worse: 2 }, { ...ctx, detail: 'full' })
    expect(subject).toBe('A new version of the company map answers worse than before')
    for (const words of ['2 questions that were right before', 'Answers go on coming out of the version before', `/o/${SAMPLE_ORG.slug}/map/quality?only=worse`]) expect(text).toContain(words)
    expect(renderEmail('company_map.worse', { what: 'model', worse: 1 }, { ...ctx, detail: 'minimal' }).text).toContain('The model of before goes on answering')
  })
})

describe('a number of the company map that somebody watches (USE-6)', () => {
  const { ctx } = ctxRecording()
  const told = SAMPLE_PAYLOADS['company_map.number_told']
  const mail = (over: Partial<typeof told>, detail: 'full' | 'minimal' = 'full') => renderEmail('company_map.number_told', { ...told, ...over }, { ...ctx, detail })
  test('says its value, its limit, its days and its sources, and leads to it', () => {
    const { subject, text } = mail({})
    expect(subject).toBe('“Deliveries on time” is 93.1%, under the limit of 95%')
    for (const words of ['It should not be under 95%.', 'At the look before, it was 95.6%.', ...told.sources, `/o/${SAMPLE_ORG.slug}/map/entries?entry=number%2Fdeliveries-on-time`]) expect(text).toContain(words)
    expect(text).not.toContain('watches this number')
    expect(new Set(NUMBER_WATCH_IS.flatMap((is) => [false, true].map((isStill) => mail({ is, isStill }).subject))).size).toBe(NUMBER_WATCH_IS.length * 2)
    expect(mail({ title: 'A <b>' }).html).not.toContain('<b>')
  })
  test('says right behind the value how many rows have no partner in the other source (#2461)', () => {
    const { text } = mail({ missing: [{ kind: 'lost', of: 'Delivery <b>', in: 'ERP', partner: 'Customer', partnerIn: 'CRM', rows: 100, without: 5, keys: 5, level: 'beside' }] })
    const at = ['93.1%', '5 of 100 rows of', 'At the look before'].map((words) => text.indexOf(words))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at).not.toContain(-1)
    expect(mail({}).text).not.toContain('5 of 100 rows')
  })
  test('says right behind the value up to when its table goes, and nothing of it in a short email (#2215)', () => {
    const says = ['The newest "Day" of the rows of "Delivery <b>" is 2026-12-27, so there is none of the last 3 days in this answer. Say so.']
    const { text, html } = mail({ value: '0', says })
    const at = ['under the limit', '27 Dec 2026', 'At the look before'].map((words) => text.indexOf(words))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at).not.toContain(-1)
    expect(html).not.toContain('<b>')
    expect(mail({ value: '0', says }, 'minimal').text).not.toContain('27 Dec')
  })
  test('a watch that has no rows any more says up to when its table goes', () => {
    const message = 'The newest "Day" of the rows of "Delivery" is 2026-12-27, so there is none of 2027-01-02, which was asked for. Say up to when the numbers go.'
    const { text } = renderEmail('company_map.watch_stopped', { ...SAMPLE_PAYLOADS['company_map.watch_stopped'], why: 'no_answer', message }, { ...ctx, detail: 'full' })
    expect(text).toContain('The newest “Day” in “Delivery” is 27 Dec 2026.')
    expect(text).not.toContain('Say up to when')
  })
  test('a value close to its limit is not written as if it were the limit, and one day is one day', () => {
    expect(mail({ value: '94.996', before: '95.004' }).subject).toBe('“Deliveries on time” is 94.996%, under the limit of 95%')
    expect(mail({ is: 'over', unit: 'JPY', value: '100.4', limit: '100' }).subject).toContain('¥100.4')
    expect(mail({ limit: '95.125', value: '94.6666666667' }).subject).toContain('is 94.67%, under the limit of 95.125%')
    expect(mail({ from: '2027-01-09', to: '2027-01-09' }).text).toContain('It is of 9 Jan 2027.')
    expect(mail({ from: '2027-01-03', to: '2027-01-09' }).text).toContain('It is over the days from 3 Jan 2027 to 9 Jan 2027.')
  })
  test('whoever may not ask for it hears who watches it, and neither its name nor a value', () => {
    const { subject, text, html } = mail({ by: 'Olivia Owner', numberId: null, title: null, value: null, unit: null, limit: null, before: null, from: null, to: null, sources: [] })
    expect(text).toContain('Olivia Owner watches this number')
    for (const secret of ['Deliveries', 'deliveries', '93', '95', ...told.sources]) expect([secret, `${subject}${text}${html}`.replaceAll(/#[\da-f]{3,8}/gi, '').includes(secret)]).toEqual([secret, false])
  })
  test('names neither the number nor a value where an organisation keeps names out of emails', () => {
    for (const is of NUMBER_WATCH_IS) {
      const { subject, text } = mail({ is, by: 'Olivia Owner' }, 'minimal')
      for (const secret of ['Deliveries', '93.1', '95.6', 'Olivia', ...told.sources]) expect([is, secret, `${subject}${text}`.includes(secret)]).toEqual([is, secret, false])
    }
    const stopped = renderEmail('company_map.watch_stopped', { ...SAMPLE_PAYLOADS['company_map.watch_stopped'], why: 'no_answer', message: 'relation "orders" does not exist' }, { ...ctx, detail: 'minimal' })
    for (const secret of ['Deliveries', 'orders']) expect([secret, `${stopped.subject}${stopped.text}`.includes(secret)]).toEqual([secret, false])
  })
})

describe('every type', () => {
  test('has a template; renders with sample data; every key it uses is in en.json (i18next plural forms included)', () => {
    expect(Object.keys(EMAIL_TEMPLATES).sort()).toEqual([...TYPES].sort())
    const { ctx, keys } = ctxRecording({ unsubscribeUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=abc`, unsubscribeAllUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=all` })
    for (const type of TYPES) {
      const e = renderEmail(type, SAMPLE_PAYLOADS[type], ctx)
      expect([type, e.subject.length > 0 && e.subject.length <= 120]).toEqual([type, true])
      expect(e.text).not.toMatch(/web\.notifications\./) // no key shown as text
      expect(e.html).not.toMatch(/web\.notifications\./)
    }
    renderEveryBranch(ctx)
    for (const key of keys) {
      const present = key in EN || `${key}_one` in EN || `${key}_other` in EN
      expect([key, present]).toEqual([key, true])
    }
    // and no email string in en.json is left unused (the wording for a personal space, and for an organisation without AI, goes with its sentence: see below)
    const unused = Object.keys(EN)
      .filter((k) => k.startsWith('web.notifications.email.'))
      .map((k) => k.replace(/_(one|other)$/, '').replace(/_(personalSpace|noAi)$/, ''))
      .filter((k) => !keys.has(k))
    expect(unused).toEqual([])
  })

  test('no email shows a placeholder that nobody filled in, or a day as a computer writes it', () => {
    const { ctx } = ctxRecording()
    for (const { type, email } of renderEveryBranch(ctx)) {
      const said = `${email.subject}\n${email.text}`.replace(/https?:\S+/g, '')
      expect([type, said.match(/\{\{.*?\}\}|(?<![\w-])\d{4}-\d{2}-\d{2}(?![\w-])/g)]).toEqual([type, null])
    }
  })

  test('a role stands in a sentence with its article: "You are an editor", not "the role an editor"', () => {
    const { ctx } = ctxRecording()
    expect(renderEmail('role_request.accepted', SAMPLE_PAYLOADS['role_request.accepted'], ctx).subject).toBe(`You are an editor in ${SAMPLE_ORG.name} now`)
    for (const { type, email } of renderEveryBranch(ctx)) expect([type, /\brole(?: is)? an? /i.exec(`${email.subject}\n${email.text}`)]).toEqual([type, null])
  })

  test('an email about a document says of which spec, and so does its line in a digest; a guest reads neither', () => {
    const { ctx } = ctxRecording()
    const types = TYPES.filter((type) => type.startsWith('specs.') && 'documentKind' in SAMPLE_PAYLOADS[type])
    expect(types.length).toBeGreaterThan(10)
    for (const type of types) {
      const data = SAMPLE_PAYLOADS[type]
      expect([type, /Requirements”? of the spec sign-in-links in NEX/.test(renderEmail(type, data, ctx).text)]).toEqual([type, true])
      expect([type, renderDigest([{ type, data }], ctx).text.includes('(Requirements of sign-in-links in NEX)')]).toEqual([type, true])
      for (const email of [renderEmail(type, data, { ...ctx, guest: true }), renderDigest([{ type, data }], { ...ctx, guest: true })]) expect([type, /sign-in-links|NEX/.test(email.text)]).toEqual([type, false])
    }
  })

  test('QAL-1: a document is called what its page is called, not by its file; a contract, which has a name of its own, by that', () => {
    const { ctx } = ctxRecording()
    const asked = (more: object) => renderEmail('specs.review.requested', { ...SAMPLE_PAYLOADS['specs.review.requested'], ...more }, ctx)
    const names = { requirements: 'Requirements', bugfix: 'Bugfix', design: 'Design', tasks: 'Tasks' }
    for (const [documentKind, name] of Object.entries(names)) {
      const email = asked({ documentKind })
      expect(email.subject).toEndWith(` asked you to review “${name}”`)
      expect(email.text).toContain(`Open “${name}” and read it.`)
      expect(email.text).toContain(`The document: ${name} of the spec sign-in-links in NEX.`)
    }
    for (const { type, email } of renderEveryBranch(ctx)) expect([type, /\b(?:requirements|bugfix|design|tasks)\.md\b/.exec(`${email.subject}\n${email.text}`)]).toEqual([type, null])
    expect(asked({ documentKind: 'contract', fileName: 'orders.yaml' }).text).toContain('Open “orders.yaml” and read it.')
  })

  test('no remote image, no tracking pixel; every link stays on PLATFORM_PUBLIC_URL; the text part has the main link', () => {
    const { ctx } = ctxRecording()
    for (const type of TYPES) {
      const e = renderEmail(type, SAMPLE_PAYLOADS[type], ctx)
      expect(e.html).not.toMatch(/<img|<script|<iframe|<link |url\(/i)
      for (const u of urlsOf(e.html)) expect([type, new URL(u).origin]).toEqual([type, SAMPLE_PUBLIC_URL])
      const main = urlsOf(e.html)[0]!
      expect(e.text).toContain(main)
    }
  })

  test('Outlook on Windows, which draws with Word, reads the width, the white ground and the button out of cells; a list of emails shows the first sentence beside the subject', () => {
    const { ctx } = ctxRecording()
    for (const type of TYPES) {
      const { html } = renderEmail(type, SAMPLE_PAYLOADS[type], ctx)
      const has = (part: string | RegExp) => expect([type, part, typeof part === 'string' ? html.includes(part) : part.test(html)]).toEqual([type, part, true])
      has('<!--[if mso]><table role="presentation" align="center" width="560"')
      has('<td bgcolor="#ffffff" style="background-color:#ffffff;')
      // a link with room around its words stands in a cell that has it for Outlook
      const withRoom = html.match(/<a [^>]*padding/g)?.length ?? 0
      expect([type, html.match(/<td class="nx-button"[^>]* bgcolor="#18181b" style="[^"]*mso-padding-alt:13px 22px"><a /g)?.length ?? 0]).toEqual([type, withRoom])
      const [, first] = /<div style="display:none;[^"]*">([^]*?)<\/div>/.exec(html) ?? []
      expect([type, first !== undefined && first !== '' && html.split(first).length]).toEqual([type, 3])
    }
  })
})

describe("a person's personal space (ADR 0014)", () => {
  // Nobody is invited to a personal space, joins it, leaves it on a day somebody set or is its guest, it has no single sign-on and it is not deleted by itself
  // (PERSONAL_SPACE_BLOCKED_ACTIONS), nobody shares a project of Studio there, no second person approves content rules, and who asks for documents would ask themselves, so these emails are never about one and keep the organisation's wording
  // `studio.given.waits` goes to the people at Nexgile who check, and never from a personal space: it gives nothing to others
  // a budget of a group, and asking somebody for more, need a second person
  // whoever switches on the list of single people is not told of it, and nobody else is there (CTL-11)
  const neverPersonal = (type: string) => type === 'benefit.people_shown' || type === 'budget.group' || type.startsWith('budget.request') || type === 'invitation.received' || type === 'studio.given.waits' || type.startsWith('join_request.') || type.startsWith('role_request.') || type.startsWith('setup.') || type === 'member.joined' || type === 'member.access_ending' || type === 'org.deletion_scheduled' || type === 'specs.knowledge_source.asked' || type === 'workspace.transferred' || type === 'workspace.asked_for' || type.startsWith('sso.') || type.startsWith('guest.') || type === 'studio.agents.nobody' || type === 'studio.unit.no_administrator' || type.startsWith('studio.access.') || type.startsWith('studio.rules.') || type === 'studio.given.decided'
  const STORED = 'Stored-Name-Of-The-Space'
  const VARIANT = /_personalSpace(_(?:one|other))?$/
  const personal = (o: Partial<RenderContext> = {}) => ctxRecording({ personal: true, orgName: STORED, orgSlug: 'personal-abcdefghijkl', ...o }).ctx

  test('no email about one calls it an organisation or shows its stored name', () => {
    const emails = renderEveryBranch(personal({ unsubscribeUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=abc`, unsubscribeAllUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=all` })).filter((e) => !neverPersonal(e.type))
    expect(emails.length).toBeGreaterThan(60)
    for (const { type, email } of emails) {
      for (const part of [email.subject, email.text, email.html]) {
        expect([type, /organi[sz]ation/i.test(part), part.includes(STORED)]).toEqual([type, false, false])
      }
    }
  })

  test('every second wording in en.json is the one an email about a personal space shows', () => {
    // A sentence is asked for by its key with the context; i18next answers with `<key>_personalSpace` (plural forms
    // after it). A wording under a name i18next does not look for (`subject_personalSpace_80`) would never be shown.
    const base = emailTranslator()
    const shown = new Set<string>()
    const t: TranslateFn = (key, options) => {
      const text = base(key, options)
      if (options?.context === 'personalSpace' && text !== base(key, { ...options, context: undefined })) shown.add(key)
      return text
    }
    renderEveryBranch({ ...personal(), t })
    const variants = Object.keys(EN).filter((k) => k.startsWith('web.notifications.email.') && VARIANT.test(k))
    expect(variants.length).toBeGreaterThan(30)
    for (const key of variants) expect([key, shown.has(key.replace(VARIANT, ''))]).toEqual([key, true])
    // and nothing is asked for with the context in an organisation
    const asked: unknown[] = []
    renderEveryBranch({ ...ctxRecording().ctx, t: (key, options) => (asked.push(options?.context), base(key, options)) })
    expect(asked.filter((c) => c !== undefined)).toEqual([])
  })

  test('in an installation that a company runs itself, its own people suspend and are asked, and not ours (CTL-10)', () => {
    for (const type of ['org.suspended', 'privacy.breach_notice'] as const) {
      const ours = renderEmail(type, SAMPLE_PAYLOADS[type], ctxRecording().ctx)
      const theirs = renderEmail(type, SAMPLE_PAYLOADS[type], { ...ctxRecording().ctx, isSingleOrg: true })
      expect([ours.text, ours.html].every((text) => text.includes('contact Nexgile support') || text.includes('Contact Nexgile support'))).toBe(true)
      for (const text of [theirs.text, theirs.html]) {
        expect(text).not.toMatch(/Nexgile (support|suspended|found)/)
        expect(text).toMatch(/whoever runs Nexgile in your company/i)
      }
    }
  })

  test('the sentences read: a limit, a thread without a title, the footer, a digest; an organisation is named as before', () => {
    const quota = renderEmail('quota.warning', SAMPLE_PAYLOADS['quota.warning'], personal())
    expect(quota.subject).toBe('Your personal space has used 80% of its monthly runner time')
    expect(quota.text).toContain('Your personal space has used 80% of its monthly runner time for this period.')
    expect(quota.text).toContain('You get this email because of your notification settings in your personal space.')
    expect(quota.html).toContain('You get this email because of your notification settings in your personal space.')
    // the link still opens the space by its slug
    expect(urlsOf(quota.html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/personal-abcdefghijkl/settings/usage`)

    const untitled = { ...SAMPLE_PAYLOADS['thread.failed'], title: null }
    expect(renderEmail('thread.failed', untitled, personal()).subject).toBe('The agent stopped with an error in your personal space')
    expect(renderEmail('org.suspended', SAMPLE_PAYLOADS['org.suspended'], personal()).subject).toBe('Your personal space was suspended')
    expect(renderEmail('workspace.failed', { ...SAMPLE_PAYLOADS['workspace.failed'], reason: 'quota' }, personal()).text).toContain('It reached a limit of your personal space.')

    const item: DigestItem = { type: 'thread.finished', data: SAMPLE_PAYLOADS['thread.finished'] }
    expect(renderDigest([item], personal()).subject).toBe('1 update in your personal space')
    expect(renderDigest([item, item, item], personal()).subject).toBe('3 updates in your personal space')

    const { ctx: org } = ctxRecording()
    expect(renderEmail('quota.warning', SAMPLE_PAYLOADS['quota.warning'], org).subject).toBe(`${SAMPLE_ORG.name} has used 80% of its monthly runner time`)
    expect(renderEmail('thread.failed', untitled, org).subject).toBe(`The agent stopped with an error in ${SAMPLE_ORG.name}`)
    expect(renderDigest([item, item, item], org).subject).toBe(`3 updates in ${SAMPLE_ORG.name}`)
    expect(renderEmail('quota.warning', SAMPLE_PAYLOADS['quota.warning'], org).text).toContain(`You get this email because of your notification settings in ${SAMPLE_ORG.name}.`)
  })
})

test('RPO-9: a Git server behind a relay: the new token goes into the file of the relay, and nobody is sent to a button that is not there', () => {
  const { ctx } = ctxRecording()
  const of = (relay: object) => renderEmail('git.token_invalid', { ...SAMPLE_PAYLOADS['git.token_invalid'], ...relay }, ctx).text
  expect(of({ relay: true })).toContain('Whoever looks after the relay gives it a new access token there')
  expect(of({ relay: true })).not.toContain('Replace sign-in')
  expect(of({})).toContain('enter it there with “Replace sign-in”')
})

describe('escaping and header values', () => {
  const evil = '<img src=x onerror=alert(1)>'

  test('a thread title that is an img tag with onerror is escaped in the HTML part and kept as text in the text part', () => {
    const { ctx } = ctxRecording()
    const e = renderEmail('thread.needs_you', { ...SAMPLE_PAYLOADS['thread.needs_you'], title: evil }, ctx)
    expect(e.html).not.toContain('<img')
    expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(e.text).toContain(evil)
    // quotes and ampersands in an organisation name too
    const o = renderEmail('member.joined', SAMPLE_PAYLOADS['member.joined'], { ...ctx, orgName: `Tom & "Jerry's" <b>` })
    expect(o.html).toContain('Tom &amp; &quot;Jerry&#39;s&quot; &lt;b&gt;')
    expect(o.html).not.toContain('<b>')
  })

  test('a title with CR LF adds no header: the subject is one line, and the written message has no injected header', () => {
    const { ctx } = ctxRecording()
    const e = renderEmail('thread.failed', { ...SAMPLE_PAYLOADS['thread.failed'], title: 'Build\r\nBcc: victim@example.test' }, ctx)
    expect(e.subject).not.toMatch(/[\r\n]/)
    expect(e.subject).toBe('The agent stopped with an error: Build Bcc: victim@example.test')
    const raw = mimeText({ to: 'a@example.test', from: 'n@nexgile.example', subject: e.subject, text: e.text, html: e.html, headers: {}, idempotencyKey: 'x' }, 'x@y', new Date(0))
    expect(raw.split('\r\n\r\n')[0]!.split('\r\n').filter((l) => /^bcc:/i.test(l))).toEqual([])
    expect(headerValue('a\u2028b\u0000c\td')).toBe('a b c d')
  })

  test('a name that somebody gave leads nowhere: no mail program finds an address in it, and no sign in it turns the text', () => {
    const { ctx } = ctxRecording({ preferencesPath: null })
    const names = { orgName: 'Claim at shop.example/pay', inviterName: 'www.evil.test \u202eadA' }
    const { subject, text, html: page } = renderEmail('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], ...names }, ctx)
    for (const words of [text, page.replace(/<title>.*<\/title>/, '')]) {
      expect(words).not.toMatch(/shop\.example|evil\.test|\u202e/)
      expect(words).toContain('shop\u200c.example/pay')
      expect(words).toContain('www\u200c.evil\u200c.test adA')
    }
    // nothing makes a link in a subject, and many filters for spam count such a sign there
    expect(subject).toContain('www.evil.test adA')
    // a domain that somebody has shown to be theirs is there to be copied
    const domains = TYPES.filter((type) => 'domain' in SAMPLE_PAYLOADS[type]).map((type) => renderEmail(type, SAMPLE_PAYLOADS[type], ctx).text)
    expect(domains.length).toBeGreaterThan(0)
    for (const words of domains) expect(words).not.toContain('\u200c')
  })

  test('a name in Arabic keeps its place beside a number in the subject, the text and the HTML part, and the email runs from the left in every mail program (#2509)', () => {
    const { ctx } = ctxRecording({ orgName: 'شركة' })
    const name = 'المبيعات "كل"'
    const sent = renderEmail('data.answer', { ...SAMPLE_PAYLOADS['data.answer'], title: name }, ctx)
    expect(sent.subject).toStartWith(`\u200e${name}\u200e: `)
    expect(sent.html).toContain('المبيعات &quot;كل&quot;\u200e')
    expect(sent.html).toContain('<table role="presentation" dir="ltr" width="100%"')
    // the name of the sender is no sentence, and a program that looks for spam reads it
    expect(renderEmail('guest.invitation_received', { ...SAMPLE_PAYLOADS['guest.invitation_received'], orgName: 'شركة' }, { ...ctx, guest: true }).from ?? '').not.toContain('\u200e')
    // in a list each line is a sentence within a sentence
    const digest = renderDigest([{ type: 'data.answer', data: { ...SAMPLE_PAYLOADS['data.answer'], title: name } }, { type: 'data.answer', data: SAMPLE_PAYLOADS['data.answer'] }], ctx).text
    expect(digest).toContain(`- \u200e${name}\u200e: `)
  })

  test('a subject is at most 120 characters', () => {
    const { ctx } = ctxRecording()
    const e = renderEmail('thread.needs_you', { ...SAMPLE_PAYLOADS['thread.needs_you'], title: 'x'.repeat(200) }, ctx)
    expect(e.subject.length).toBe(120)
    expect(e.subject.endsWith('…')).toBe(true)
    expect(subjectLine('short')).toBe('short')
  })

  test('html`` escapes values, keeps SafeHtml and joins arrays', () => {
    expect(html`<p>${'<a>'}${safe('<b>x</b>')}${['<c>', safe('<d>')]}${null}${3}</p>`.value).toBe('<p>&lt;a&gt;<b>x</b>&lt;c&gt;<d>3</p>')
  })
})

describe('links', () => {
  test('a link to another origin, another scheme or with credentials throws TemplateLinkError', () => {
    for (const bad of ['https://evil.example/x', 'javascript:alert(1)', '//evil.example/x', 'https://user:pw@app.nexgile.example/x', 'http://app.nexgile.example/x']) {
      expect(() => link(SAMPLE_PUBLIC_URL, bad)).toThrow(TemplateLinkError)
    }
    expect(link(SAMPLE_PUBLIC_URL, '/inbox')).toBe(`${SAMPLE_PUBLIC_URL}/inbox`)
    const { ctx } = ctxRecording()
    expect(() => renderEmail('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], acceptUrl: 'https://evil.example/invite#token=abc' }, ctx)).toThrow(TemplateLinkError)
  })

  test('the thread.* link opens the project route with the thread beside its chat, or the workspace page when projectSlug is null', () => {
    const { ctx } = ctxRecording()
    expect(threadPath(ctx, WS, 'web-app')).toBe(`/o/acme/agents/w/${WS}?route=projects%2Fproject%2Fweb-app`)
    expect(threadPath(ctx, WS, 'web-app', 'thr/1')).toBe(`/o/acme/agents/w/${WS}?route=projects%2Fproject%2Fweb-app&thread=thr%2F1`)
    expect(threadPath(ctx, WS, null, 'thr_1')).toBe(`/o/acme/agents/w/${WS}`)
    const withProject = renderEmail('thread.needs_you', SAMPLE_PAYLOADS['thread.needs_you'], ctx)
    expect(urlsOf(withProject.html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/agents/w/${WS}?route=projects%2Fproject%2Fweb-app&thread=thr_7f3a`)
    const without = renderEmail('thread.coordinator_posted', SAMPLE_PAYLOADS['thread.coordinator_posted'], ctx)
    expect(urlsOf(without.html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/agents/w/${WS}`)
    expect(urlsOf(renderEmail('member.joined', SAMPLE_PAYLOADS['member.joined'], ctx).html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/settings/members`)
    expect(urlsOf(renderEmail('workspace.failed', SAMPLE_PAYLOADS['workspace.failed'], ctx).html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/agents/w/${WS}`)
  })

  test('the footer links to the notification settings, and to the unsubscribe page when one is given; an invitation has neither', () => {
    const { ctx } = ctxRecording({ unsubscribeUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=tok`, unsubscribeAllUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=all` })
    const e = renderEmail('thread.finished', SAMPLE_PAYLOADS['thread.finished'], ctx)
    expect(urlsOf(e.html)).toContain(`${SAMPLE_PUBLIC_URL}/account/notifications`)
    expect(urlsOf(e.html)).toContain(`${SAMPLE_PUBLIC_URL}/unsubscribe#t=tok`)
    expect(urlsOf(e.html)).toContain(`${SAMPLE_PUBLIC_URL}/unsubscribe#t=all`)
    expect(e.text).toContain(`Unsubscribe from all emails: ${SAMPLE_PUBLIC_URL}/unsubscribe#t=all`)
    const inv = renderEmail('invitation.received', SAMPLE_PAYLOADS['invitation.received'], { ...ctx, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null })
    expect(urlsOf(inv.html)).toEqual([SAMPLE_PAYLOADS['invitation.received'].acceptUrl])
    // QAL-1: whoever may only look is told what they can see, not of work with agents
    const looks = renderEmail('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], role: 'viewer' }, ctx)
    expect([looks.text.includes('to see what they are working on'), looks.text.includes('agents'), inv.text.includes('to work with its agents and specs')]).toEqual([true, false, true])
  })
})

describe('an answer by email', () => {
  const { ctx } = ctxRecording()
  const last = (email: RenderedEmail) => email.text.split('-- \n')[1]!.split('\n')[0]
  test('every email says that nobody reads it, or where it goes, and that it is not the colleague of whom the email speaks', () => {
    const named = 'A reply to this email goes to support@nexgile.example, and not to the people it names.'
    const silent = renderEveryBranch(ctx).filter(({ email }) => last(email) !== named)
    expect(silent.length).toBeGreaterThan(TYPES.length)
    for (const { type, email } of silent) expect([type, last(email)]).toEqual([type, 'Nobody reads a reply to this email, not even the people it names.'])
    for (const replyTo of ['support@nexgile.example', 'Nexgile Support <support@nexgile.example>']) {
      const email = renderEmail('specs.comment.replied', SAMPLE_PAYLOADS['specs.comment.replied'], { ...ctx, replyTo })
      expect([last(email), email.html.includes(named)]).toEqual([named, true])
    }
  })

  test('in each language, with the address in it', () => {
    for (const language of APP_LANGUAGE_CODES) {
      const [nobody, somebody] = [null, 'support@nexgile.example'].map((replyTo) => last(renderEmail('thread.finished', SAMPLE_PAYLOADS['thread.finished'], { ...ctx, ...inLanguage(language), replyTo })))
      expect([language, somebody!.includes('support@nexgile.example'), nobody!.includes('{{'), somebody!.includes('{{')]).toEqual([language, true, false, false])
      if (language !== 'en') expect([nobody, somebody]).not.toEqual([last(renderEmail('thread.finished', SAMPLE_PAYLOADS['thread.finished'], ctx)), 'A reply to this email goes to support@nexgile.example, and not to the people it names.'])
    }
  })
})

describe('organisation detail', () => {
  test('minimal leaves thread titles out of the subject and the body', () => {
    const { ctx } = ctxRecording({ detail: 'minimal' })
    const e = renderEmail('thread.needs_you', SAMPLE_PAYLOADS['thread.needs_you'], ctx)
    expect(e.subject).toBe('The agent needs you in Acme Robotics')
    expect(e.html).not.toContain('Fix the flaky sign-in test')
    expect(e.text).not.toContain('Fix the flaky sign-in test')
  })

  test('FDB-2: a raised item says why only in a full email; being asked to start Cowork opens the item with what it costs; a theme that waits again opens the theme', () => {
    const data = SAMPLE_PAYLOADS['specs.work_item.raised'] as { reason: string; itemKey: string }
    const full = renderEmail('specs.work_item.raised', SAMPLE_PAYLOADS['specs.work_item.raised'], ctxRecording().ctx)
    expect(full.subject).toBe(`${data.itemKey} is urgent now`)
    expect(full.text).toContain(data.reason)
    for (const mail of [renderEmail('specs.work_item.raised', SAMPLE_PAYLOADS['specs.work_item.raised'], ctxRecording({ detail: 'minimal' }).ctx), renderEmail('specs.work_item.raised', { ...SAMPLE_PAYLOADS['specs.work_item.raised'], reason: null }, ctxRecording().ctx)]) {
      expect(mail.text).not.toContain(data.reason)
      expect(mail.text).toContain('THM-3')
    }
    const asked = renderEmail('specs.theme_answer.asked', SAMPLE_PAYLOADS['specs.theme_answer.asked'], ctxRecording().ctx)
    expect(asked.text).toContain(`/items/${data.itemKey}?runInCloud=1`)
    const start = renderEmail('specs.work_item.start_asked', SAMPLE_PAYLOADS['specs.work_item.start_asked'], ctxRecording().ctx)
    expect([start.subject, start.text.includes('/items/NEX-3?runInCloud=1')]).toEqual(['Ben Editor asks you to let Cowork build NEX-3', true])
    expect(renderEmail('specs.theme_answer.returned', SAMPLE_PAYLOADS['specs.theme_answer.returned'], ctxRecording().ctx).text).toMatch(/\/feedback\/themes\/THM-\d+\b/)
  })

  test('FDB-3: the message to somebody outside holds the words that were sent, why it came, and one link: to be forgotten', () => {
    const data = { ...SAMPLE_PAYLOADS['feedback.live'], subject: 'Fixed: <b>the basket</b> & more', words: 'Hello,\n\nit is <i>fixed</i>.\nThank you.\n' }
    const { ctx } = ctxRecording({ unsubscribeUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=forget`, unsubscribeAllUrl: null, preferencesPath: null })
    const mail = renderEmail('feedback.live', data, ctx)
    expect(mail.subject).toBe('Fixed: <b>the basket</b> & more')
    // each line is a paragraph, and nothing of it is markup
    expect(mail.html).toContain('it is &lt;i&gt;fixed&lt;/i&gt;.</p>')
    expect(mail.html).not.toMatch(/<i>|<b>/)
    expect(mail.text).toContain(`Hello,\n\nit is <i>fixed</i>.\n\nThank you.\n\n-- \nNobody reads a reply to this email, not even the people it names.\nYou get this one email because you wrote to ${SAMPLE_ORG.name} on 2 December 2026 and agreed that they may write back.`)
    expect(mail.text).toContain(`Do not write to me again, and delete my address: ${SAMPLE_PUBLIC_URL}/unsubscribe#t=forget`)
    expect(mail.html.match(/href="[^"]*"/g)).toEqual([`href="${SAMPLE_PUBLIC_URL}/unsubscribe#t=forget"`])
    // it comes from the organisation, as they know nobody of the name of this product; every other email keeps its sender
    const from = (more: Partial<RenderContext>) => renderEmail('feedback.live', data, { ...ctx, ...more }).from
    expect([from({}), from({ product: 'Nexgile Staging' })]).toEqual([`${SAMPLE_ORG.name} via Nexgile`, `${SAMPLE_ORG.name} via Nexgile Staging`])
    expect(renderEmail('feedback.live', data, { ...ctx, orgName: '<b>Rain</b> & Lamps' }).html).toContain('&lt;b&gt;Rain&lt;/b&gt; &amp; Lamps via Nexgile</p>')
    for (const none of [{ personal: true }, { orgName: 'https://rain.example' }]) expect(from(none)).toBeUndefined()
    expect(renderEmail('specs.feedback.live', SAMPLE_PAYLOADS['specs.feedback.live'], ctx).from).toBeUndefined()
    // in a personal space it names no organisation
    const own = renderEmail('feedback.live', data, { ...ctx, personal: true })
    expect(own.text).toContain('because you wrote to us on 2 December 2026')
    expect(own.text).not.toContain(SAMPLE_ORG.name)
  })

  test('FDB-3: the versions of a theme that came back, and the subject of a message, only in an email that may hold the words of a project', () => {
    const back = SAMPLE_PAYLOADS['specs.theme_live.back']
    const full = renderEmail('specs.theme_live.back', back, ctxRecording().ctx)
    expect(full.text).toContain('It was live with version 4.12, and somebody reports it again on version 4.13.')
    expect(full.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/feedback/themes/${back.themeKey}`)
    const minimal = renderEmail('specs.theme_live.back', back, ctxRecording({ detail: 'minimal' }).ctx)
    expect(minimal.text).not.toMatch(/4\.1[23]/)
    const told = SAMPLE_PAYLOADS['specs.feedback.live']
    expect(renderEmail('specs.feedback.live', told, ctxRecording().ctx).subject).toBe(`What you wrote about is live: ${told.subject}`)
    expect(renderEmail('specs.feedback.live', told, ctxRecording({ detail: 'minimal' }).ctx).html).not.toContain(told.subject)
  })

  test('NXT-1: a message that was answered: which one, and a link to it, never a word of the answer', () => {
    const mail = renderEmail('specs.feedback.answered', SAMPLE_PAYLOADS['specs.feedback.answered'], ctxRecording().ctx)
    expect(mail.subject).toBe('Your message FB-7 was answered')
    expect(mail.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/feedback/FB-7`)
  })

  test('SPC-12: a change that was taken back: which pull request did it with full detail, and whether the item still says Done', () => {
    const sample = SAMPLE_PAYLOADS['specs.work_item.taken_back']
    const said = (payload: Partial<typeof sample> & { more?: number }, detail: 'full' | 'minimal' = 'full') => renderEmail('specs.work_item.taken_back', { ...sample, ...payload }, ctxRecording({ detail }).ctx)
    const one = said({})
    expect(one.subject).toBe('The change of NEX-3 was taken back')
    expect(one.text).toContain("acme/shop#43 was merged and took the change of NEX-3 out of the code again.")
    expect(one.text).toContain("So the work item isn't done: it's open again.")
    expect(one.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/items/NEX-3`)
    expect(said({ isStillDone: true }).text).toContain('The work item still says Done.')
    expect(said({}, 'minimal').html).not.toContain('acme/shop')
    const several = said({ more: 2 })
    expect(several.subject).toBe('The changes of NEX-3 and 2 more work items were taken back')
    expect(several.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/items`)
  })

  test("SPC-10: Blocked says the setter's reason with full detail and leaves it out with minimal; the link opens the item", () => {
    const full = renderEmail('specs.work_item.blocked', SAMPLE_PAYLOADS['specs.work_item.blocked'], ctxRecording().ctx)
    expect(full.subject).toBe('NEX-3 is blocked')
    expect(full.text).toContain('Waiting for the payments sandbox account.')
    expect(full.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/items/NEX-3`)
    const minimal = renderEmail('specs.work_item.blocked', SAMPLE_PAYLOADS['specs.work_item.blocked'], ctxRecording({ detail: 'minimal' }).ctx)
    expect(minimal.html).not.toContain('payments sandbox')
    expect(minimal.text).not.toContain('payments sandbox')
    expect(renderEmail('specs.work_item.assigned', SAMPLE_PAYLOADS['specs.work_item.assigned'], ctxRecording().ctx).subject).toBe('Dana Owner assigned NEX-3 to you')
    // TST-1: the case's key and a link to its page, never a comment's text
    const assigned = renderEmail('specs.test_case.assigned', SAMPLE_PAYLOADS['specs.test_case.assigned'], ctxRecording().ctx)
    expect(assigned.subject).toBe('Dana Owner assigned TC-7 to you')
    expect(assigned.text).toContain('/o/acme/specs/NEX/tests/cases/7')
    expect(renderEmail('specs.test_case.mentioned', SAMPLE_PAYLOADS['specs.test_case.mentioned'], ctxRecording().ctx).subject).toBe('Ben Editor mentioned you on TC-7')
    // TST-5: a mention in a bug's discussion names the bug and links to its page, never the comment's text
    const mentionedOnBug = renderEmail('specs.test_bug.mentioned', SAMPLE_PAYLOADS['specs.test_bug.mentioned'], ctxRecording().ctx)
    expect(mentionedOnBug.subject).toBe('Ben Editor mentioned you on BUG-3 in NEX')
    expect(mentionedOnBug.text).toContain('/o/acme/specs/NEX/tests/bugs/3')
    // TST-3: the project's key and a link to the run's page (TST-3.3), never the run's name
    const run = renderEmail('specs.test_run.assigned', SAMPLE_PAYLOADS['specs.test_run.assigned'], ctxRecording().ctx)
    expect(run.subject).toBe('Dana Owner gave you tests to run in NEX')
    expect(run.text).toContain('/o/acme/specs/NEX/tests/runs/0195d8a4-6c1e-7a00-8000-0000000000e5')
    expect(renderEmail('specs.test_run.assigned', { ...SAMPLE_PAYLOADS['specs.test_run.assigned'], actorName: null }, ctxRecording().ctx).subject).toBe('Someone gave you tests to run in NEX')
  })

  test("SPC-05: a comment email names the spec's document (its name, spec, project) and links to the thread; a project document's names none", () => {
    for (const type of ['specs.comment.mentioned', 'specs.comment.replied', 'specs.comment.resolved'] as const) {
      const spec = renderEmail(type, SAMPLE_PAYLOADS[type], ctxRecording().ctx)
      for (const part of [spec.text, spec.html]) expect(part).toContain('“Requirements” of the spec sign-in-links in NEX')
      expect(spec.text).toContain('/o/acme/specs/NEX/s/sign-in-links/requirements?thread=')
      const project = renderEmail(type, { ...SAMPLE_PAYLOADS[type], specSlug: null, documentKind: 'steering' }, ctxRecording().ctx)
      expect(project.text).toContain('Open the document')
      expect(project.text).not.toContain('steering.md')
    }
  })

  test('a decided suggestion: who did what, that a reason was written, and the document with the suggestion', () => {
    const data = SAMPLE_PAYLOADS['specs.suggestion.decided']
    const email = (more: Partial<typeof data>) => renderEmail('specs.suggestion.decided', { ...data, count: 1, ...more }, ctxRecording().ctx)
    const at = `/o/acme/specs/NEX/s/sign-in-links/requirements?suggestion=${data.suggestionId}`
    expect(email({}).subject).toBe('Dana Owner accepted your suggestion')
    expect(email({}).text).toContain(at)
    expect(email({ decision: 'rejected' }).text).not.toContain('read why')
    const why = email({ decision: 'rejected', hasReason: true })
    expect(why.subject).toBe('Dana Owner rejected your suggestion and said why')
    for (const part of ['Open the document to read why.', at]) expect(why.text).toContain(part)
    expect(email({ decision: 'overtaken' }).subject).toBe('Dana Owner accepted another change of the same text, so your suggestion no longer applies')
    // a document that has no page: its project, without the suggestion
    expect(email({ specSlug: null, documentKind: 'feature' }).text).not.toContain('?suggestion=')
  })

  test('#1284: a comment on a document of the project itself opens its own page with the thread', () => {
    const { documentId: _, ...rest } = SAMPLE_PAYLOADS['specs.comment.mentioned']
    const data = { ...rest, documentId: _, specSlug: null }
    const text = (documentKind: string, docName?: string) => renderEmail('specs.comment.mentioned', { ...data, documentKind, ...(docName ? { docName } : {}) }, ctxRecording().ctx).text
    const home = `${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX`
    expect(text('feature', 'returns')).toContain(`${home}/features/returns?thread=${data.threadId}`)
    expect(text('system_design', 'returns')).toContain(`${home}/design/returns?thread=`)
    expect(text('skill', 'returns')).toContain(`${home}/skills/returns?thread=`)
    for (const kind of ['product', 'steering']) expect(text(kind, 'returns')).toContain(`${home}/product/returns?thread=`)
    // a payload from before names no document
    expect(text('feature')).toMatch(new RegExp(`${home}\\s`))
  })

  test('a later date of the list that closes a system does not say that the system is off: people add dates before that', () => {
    for (const kind of ['read_sample', 'delete', 'other'] as const) {
      const { text } = renderEmail('specs.closing.due', { ...SAMPLE_PAYLOADS['specs.closing.due'], kind }, ctxRecording().ctx)
      expect(text).toContain(SAMPLE_PAYLOADS['specs.closing.due'].system)
      expect(text).not.toContain('switched off')
    }
  })
})

describe('payloads', () => {
  test('QAL-1: with whom a document is shared reads who did it, what they can do and the way in; its title only with full detail', () => {
    const data = SAMPLE_PAYLOADS['specs.document.shared']
    const full = renderEmail('specs.document.shared', data, ctxRecording().ctx)
    expect(full.subject).toBe('Sam Rivera shared “Sign-in links: Requirements” with you')
    expect(full.text).toContain('You can read this document. Nothing else of the work it belongs to is open to you.')
    expect(full.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/shared/${data.documentId}`)
    // somebody with a role on the project opens the page itself
    const member = renderEmail('specs.document.shared', { ...data, role: null }, ctxRecording().ctx)
    expect(member.text).toContain('You already work there, so it opens in its usual place.')
    expect(member.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/s/sign-in-links/requirements`)
    const minimal = renderEmail('specs.document.shared', data, ctxRecording({ detail: 'minimal' }).ctx)
    expect(minimal.html + minimal.text + minimal.subject).not.toContain(data.title)
    expect(minimal.subject).toBe('Sam Rivera shared a document with you')
  })

  test('QAL-1: who was given a role reads who gave it, what they can do and the way in; the name of the project only with full detail', () => {
    const data = SAMPLE_PAYLOADS['specs.member.added']
    const full = renderEmail('specs.member.added', data, ctxRecording().ctx)
    expect(full.subject).toBe('Sam Rivera gave you a role in Northwind checkout')
    expect(full.text).toContain('You can now read, comment on and change the documents and work items of Northwind checkout.')
    expect(full.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/${data.projectKey}`)
    const minimal = renderEmail('specs.member.added', data, ctxRecording({ detail: 'minimal' }).ctx)
    expect(minimal.html + minimal.text + minimal.subject).not.toContain(data.projectName)
    expect(minimal.subject).toBe('Sam Rivera gave you a role in NEX')
  })

  test('SGN-4.2: the weekly state of a programme says its day and links to its page, and the programme by name only with full detail', () => {
    const data = SAMPLE_PAYLOADS['specs.programme.week_sent']
    const full = renderEmail('specs.programme.week_sent', data, ctxRecording().ctx)
    expect(full.text).toContain(data.programme)
    expect(full.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/${data.projectKey}/programme/weeks/${data.weekId}`)
    const minimal = renderEmail('specs.programme.week_sent', data, ctxRecording({ detail: 'minimal' }).ctx)
    expect(minimal.html + minimal.text).not.toContain(data.programme)
    expect(minimal.subject).toBe(full.subject)
  })

  test('DFT-5: one difference that waits opens its page, several the list of those that wait for the person, and how many wait elsewhere is said', () => {
    const { elsewhere: _, ...data } = SAMPLE_PAYLOADS['specs.drift.differences_waiting']
    const one = renderEmail('specs.drift.differences_waiting', { ...data, differences: 1, number: 12 }, ctxRecording().ctx)
    expect(one.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/differences/12`)
    expect(one.text).not.toContain('outside')
    const several = renderEmail('specs.drift.differences_waiting', { ...data, differences: 12, number: null, elsewhere: 1 }, ctxRecording().ctx)
    expect(several.subject).toBe('NEX: code and documents say different things in 12 places')
    expect(several.text).toContain('1 more place waits for you outside NEX.')
    expect(several.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/differences?show=mine`)
  })

  test('a payload that does not match its type is refused before rendering', () => {
    const { ctx } = ctxRecording()
    expect(() => renderEmail('thread.needs_you', { ...SAMPLE_PAYLOADS['thread.needs_you'], workspaceId: 7 }, ctx)).toThrow()
  })
})

test('one day, one file, one of anything is not written as several', () => {
  // a sentence counts one thing with `count`; any other number in it can be 1 too
  const ones = (value: unknown): unknown =>
    typeof value === 'number' ? 1 : Array.isArray(value) ? value.map(ones) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, part]) => [key, ones(part)])) : value
  // these are sent 30 and 7 days before a certificate ends, 60 and 83 days after a workspace was opened, and at 80 and 100 percent of a limit
  const never1 = ['sso.certificate_expiring', 'workspace.retention_warning', 'studio.hosted.limit']
  const wrong = TYPES.filter((type) => !never1.includes(type)).flatMap((type) => {
    const { subject, text } = renderEmail(type, ones(SAMPLE_PAYLOADS[type]), ctxRecording().ctx)
    return [subject, ...text.split('\n')].filter((line) => /(?<![\w.,:-])1 (?:days|hours|minutes|months|weeks|files|folders|people|documents|items|cases|rules|requirements|sources|places|versions|members|questions|workspaces|errors|findings|changes)\b/.test(line)).map((line) => `${type}: ${line}`)
  })
  expect(wrong).toEqual([])
})

describe('an organisation that uses no AI (docs/cloud/organisation-ai.md)', () => {
  /** Emails that say what an agent did or asks, or what its connection or budget does: none of it happens there, so none of them is written. */
  const OF_AGENTS = (type: string) =>
    ['thread.', 'studio.', 'automations.', 'budget.', 'specs.recovery_run.', 'specs.agent_work.'].some((group) => type.startsWith(group)) ||
    ['ai.connection_failing', 'benefit.people_shown', 'chat.shared', 'environment.proposal_ended', 'git.account_needed', 'specs.security_finding.reported', 'specs.skill_proposal.for_you', 'specs.urgent_fix.draft_ready', 'workspace.task_asks', 'workspace.task_check_failed'].includes(type)
  /** What the others may say, and why. */
  const STAYS: Readonly<Record<string, RegExp>> = {
    'privacy.breach_notice': /files or chats\.$/, // chats of before are kept, so they can be affected
    'quota.warning': /monthly AI spending/, // nothing is spent there
    'specs.suggestion.proposed': /spec agent/, // it made them before AI was turned off
    'setup.step_received': /which AI models/, // that step is not handed over there (setup-steps.ts of the web app)
    'setup.handover_finished': /what agents may use/, // the same step
    'specs.pages.sent': /of the agent|The agent wrote/, // it wrote them before AI was turned off, and they wait
    'company_map.wrong_found': /the agent proposes a change$|^The agent looked why/, // it did so before AI was turned off, and its change waits
    'company_map.wrong_answered': /^You said that an answer was wrong\. The agent looked at it/, // the same: somebody hears later what it found
    'knowledge.connection_ending': /the agent/, // a system that only an agent asks: nobody is told while none may (connections/care.ts)
    'ending.near': /agent/, // the contract for an agent elsewhere: nobody is told of it there, because Studio and its list are off (main.ts, `enabled`)
  }
  const VARIANT = /_noAi(_(?:one|other))?$/
  const without = (o: Partial<RenderContext> = {}) => ctxRecording({ usesAi: false, ...o }).ctx

  test('no email offers its people an agent', () => {
    const speaks: string[] = []
    for (const { type, email } of renderEveryBranch(without())) {
      if (type === 'digest' || OF_AGENTS(type)) continue
      const lines = `${email.subject}\n${email.text}`.replace(/https?:\S+/g, '').split('\n')
      for (const line of lines) if (/\b(agents?|AI|chats?)\b/i.test(line) && !STAYS[type]?.test(line)) speaks.push(`${type}: ${line}`)
    }
    expect([...new Set(speaks)]).toEqual([])
  })

  test('every such wording in en.json is the one its email shows, and nobody else reads it', () => {
    const variants = Object.keys(EN).filter((k) => k.startsWith('web.notifications.email.') && VARIANT.test(k))
    expect(variants.length).toBeGreaterThan(5)
    const base = emailTranslator()
    const shown = new Set<string>()
    const t: TranslateFn = (key, options) => {
      const text = base(key, options)
      if (options?.context === 'noAi' && text !== base(key, { ...options, context: undefined })) shown.add(`${key}_noAi`)
      return text
    }
    renderEveryBranch({ ...without(), t })
    expect([...shown].sort()).toEqual([...new Set(variants.map((k) => k.replace(/_(one|other)$/, '')))].sort())
    for (const usesAi of [true, undefined]) {
      expect(renderEmail('invitation.received', SAMPLE_PAYLOADS['invitation.received'], without({ usesAi })).text).toContain('to work with its agents and specs.')
    }
    const invited = renderEmail('invitation.received', SAMPLE_PAYLOADS['invitation.received'], without())
    for (const part of [invited.text, invited.html]) expect([part.includes('to work on its specs.'), part.includes('agents')]).toEqual([true, false])
  })

  test('a personal space without AI is still called one, also in a digest', () => {
    const personal = without({ personal: true, orgName: 'Stored', orgSlug: 'personal-abcdefghijkl' })
    expect(renderEmail('quota.warning', SAMPLE_PAYLOADS['quota.warning'], personal).subject).toBe('Your personal space has used 80% of its monthly runner time')
    const digest = renderDigest([{ type: 'specs.repositories.unread', data: SAMPLE_PAYLOADS['specs.repositories.unread'] }, { type: 'specs.work_item.assigned', data: SAMPLE_PAYLOADS['specs.work_item.assigned'] }], personal)
    expect(digest.subject).toBe(renderDigest([{ type: 'specs.repositories.unread', data: SAMPLE_PAYLOADS['specs.repositories.unread'] }, { type: 'specs.work_item.assigned', data: SAMPLE_PAYLOADS['specs.work_item.assigned'] }], { ...personal, usesAi: true }).subject)
    expect(digest.subject).not.toContain('Stored')
  })
})

describe('whoever works for several organisations', () => {
  const several = (o: Partial<RenderContext> = {}) => ctxRecording({ hasSeveralPlaces: true, product: 'Nexgile', ...o }).ctx

  test('reads in the name of the sender which one writes, of every kind and of a digest, and at the top of the email', () => {
    const written = renderEveryBranch(several())
    expect(written.length).toBeGreaterThan(200)
    for (const { type, email } of written) expect([type, email.from]).toEqual([type, `${SAMPLE_ORG.name} via Nexgile`])
    expect(written[0]!.email.html).toContain(`${SAMPLE_ORG.name} via Nexgile</p>`)
  })

  test('nothing else of the email changes, and nobody else gets another sender', () => {
    // one sample has another number each time
    const same = (text: string) => text.replace(/sync=[\w-]+/g, 'sync=')
    const top = (html: string, name: string) => same(html).replace(`>${name}</p>`, '></p>')
    const [theirs, others] = [renderEveryBranch(several()), renderEveryBranch(ctxRecording({ product: 'Nexgile' }).ctx)]
    for (const [i, { type, email }] of others.entries()) {
      if (type === 'feedback.live') continue
      expect([type, email.from]).toEqual([type, undefined])
      expect([type, theirs[i]!.email.subject, same(theirs[i]!.email.text)]).toEqual([type, email.subject, same(email.text)])
      expect(top(theirs[i]!.email.html, `${SAMPLE_ORG.name} via Nexgile`)).toBe(top(email.html, 'Nexgile'))
    }
  })

  test('their personal space has no such name, nor has an organisation whose name could be taken for an address', () => {
    const sent = (o: Partial<RenderContext>) => renderEmail('thread.needs_you', SAMPLE_PAYLOADS['thread.needs_you'], several(o)).from
    expect(sent({ orgName: 'Müller & Söhne' })).toBe('Müller & Söhne via Nexgile')
    for (const o of [{ personal: true }, { orgName: 'pay-now.example' }, { orgName: 'Call +49 30 1234567' }]) expect(sent(o)).toBeUndefined()
  })
})
