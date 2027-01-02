/**
 * The development notification (WEB-15 step 12, `scripts/dev-notify.ts`): one notification of a catalogue type to one
 * person, through PLT-12's `Notifier` in the organisation's transaction, so it reaches the inbox, the live stream and
 * (when the person's switch is on) the email outbox exactly as a product's would. The script refuses to run outside
 * `development` and `test`; this function finds the organisation (id or slug) and the person (address) through the
 * system task `notifications.dev_script`, then works in the organisation's `withOrg`.
 *
 * The payload is the type's defaults below, built from the person's first workspace in the organisation where the
 * type needs one, with `data` on top; the catalogue's schema checks the result.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { NOTIFICATION_TYPES, type NotificationType } from './catalogue.ts'
import type { Notifier, NotifyResult } from './notify.ts'

/** Types the script cannot send: the invitation goes to an address with a link only PLT-04 makes. */
export const DEV_NOTIFY_REFUSED: Readonly<Partial<Record<NotificationType, string>>> = {
  'guest.invitation_received': 'it is sent to an email address with an invitation link; invite a guest from a document or a spec',
  'guest.questions': 'it is sent to the email address of a guest who is asked questions; ask one from a question set of a project',
  'invitation.received': 'it is sent to an email address with an invitation link; invite through the Members page or the invitations route',
  'setup.step_received': 'it is sent to an email address with a link to one step of the setup; hand a step over on the Setup page',
  'studio.hosted.elsewhere': 'it is sent to the address that a customer gave for a hosted Runtime; Studio, Runtimes, the state of the hosted one, "Try it"',
  'studio.hosted.help_open': 'it is sent to the people of the support whom STUDIO_HOSTED_SUPPORT names; let one of them look into a hosted Runtime',
  'studio.hosted.operators': 'it is sent to the operators whom STUDIO_HOSTED_OPERATORS names; stop the machine of a hosted Runtime on this computer and delete its volume to see one',
  'studio.given.waits': 'it is sent to the people at Nexgile whom STUDIO_GIVEN_CHECKERS names; send a project from the app store to other organisations',
  'setup.step_ending': 'it is sent to the email address that a step of the setup was handed to, two days before it ends',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The types the script sends, in catalogue order. */
export function devNotifyTypes(): NotificationType[] {
  return (Object.keys(NOTIFICATION_TYPES) as NotificationType[]).filter((t) => !DEV_NOTIFY_REFUSED[t])
}

const day = 86_400_000

/** The payload a type gets when `--data` does not say otherwise. */
export function defaultDevPayload(type: NotificationType, ctx: { workspace: { id: string; name: string } | null; userId: string; now: Date }): Record<string, unknown> {
  const at = (ms: number) => new Date(ctx.now.getTime() + ms).toISOString()
  // a spec project the person may view is needed for them to get these: pass its id with --data '{"projectId":"…"}'
  const requestOf = () => ({ projectId: crypto.randomUUID(), projectKey: 'NEX', requestId: crypto.randomUUID(), requestKey: 'NEX-R1', otherProject: 'Customers', neededBy: at(5 * day).slice(0, 10) })
  const workspaceId = ctx.workspace?.id
  switch (type) {
    case 'thread.needs_you':
    case 'thread.failed':
    case 'thread.finished':
    case 'thread.turn_finished':
    case 'thread.coordinator_posted':
    case 'thread.reminder':
      return { workspaceId, projectSlug: null, threadId: null, title: 'A development notification' }
    case 'workspace.failed':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', reason: 'dev_notify' }
    case 'workspace.transferred':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', byName: 'A development admin' }
    case 'workspace.machine_ending':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', endsAt: at(10 * 60_000) }
    case 'workspace.task_full':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', taskId: 'dev', title: 'A development task', by: 'hour', count: 12, until: at(60 * 60_000) }
    case 'workspace.task_off':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', taskId: 'dev', title: 'A development task', why: 'failed', count: 20 }
    case 'workspace.task_asks':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', taskId: 'dev', title: 'A development task', count: 2, problem: null }
    case 'workspace.task_check_failed':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', taskId: 'dev', title: 'A development task', count: 3, problem: 'no_script' }
    case 'workspace.asked_for':
      return { name: 'A development project', work: 'run', byName: 'A development colleague' }
    case 'benefit.people_shown':
      return { byName: 'A development administrator' }
    case 'chat.shared':
      return { sharedChatId: crypto.randomUUID(), title: 'A development chat', can: 'read', actorName: 'A development member' }
    case 'member.joined':
      return { memberId: crypto.randomUUID(), memberName: 'A development member', role: 'editor' }
    case 'setup.handover_finished':
      return { handoverId: crypto.randomUUID(), step: 'git', personName: 'A development colleague', hasNote: true }
    case 'setup.handover_ending':
      return { handoverId: crypto.randomUUID(), step: 'git', personName: 'A development colleague', opened: true, expiresAt: at(2 * day) }
    case 'join_request.made':
      return { requestId: crypto.randomUUID(), personName: 'A development colleague', domain: 'acme.test' }
    case 'join_request.accepted':
    case 'role_request.accepted':
      return { requestId: crypto.randomUUID(), role: 'editor' }
    case 'role_request.made':
      return { requestId: crypto.randomUUID(), personName: 'A development colleague' }
    case 'guest.document_added':
      return { documentId: crypto.randomUUID(), documents: 1, role: 'viewer', inviterName: 'A development member' }
    case 'guest.project_added':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', projectName: 'Nexgile', role: 'editor', inviterName: 'A development member', endsOn: at(90 * day).slice(0, 10) }
    case 'guest.access_ending':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', guestId: crypto.randomUUID(), guestName: 'A development guest', domain: 'client.test', endsOn: at(14 * day).slice(0, 10), days: 14 }
    case 'guest.review_due':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', guests: 2, confirmBy: at(14 * day).slice(0, 10) }
    case 'guest.access_paused':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', guests: 2 }
    case 'member.access_ending':
      return { memberId: crypto.randomUUID(), memberName: 'A development member', endsOn: at(14 * day).slice(0, 10), days: 14 }
    case 'guest.invitation_accepted':
      return { guestId: crypto.randomUUID(), guestName: 'A development guest', domain: 'client.test', projectId: crypto.randomUUID(), projectKey: 'NEX' }
    case 'quota.warning':
      return { limitKey: 'runner.seconds.monthly', threshold: '80', percent: 80, resetsAt: at(30 * day), stopsAt: null }
    case 'budget.organization':
      return { mark: 'warning', work: 'all', period: 'month', amountUsd: 2000, percent: 80, resetsAt: at(9 * day), timeZone: 'UTC' }
    case 'budget.person':
      return { mark: 'end', work: 'all', period: 'day', amountUsd: 25, percent: 100, resetsAt: at(day), timeZone: 'UTC' }
    case 'budget.group':
      return { mark: 'warning', work: 'all', period: 'month', amountUsd: 600, percent: 82, resetsAt: at(9 * day), timeZone: 'UTC', name: 'Development', isOwn: true }
    case 'budget.request':
      return { requestId: crypto.randomUUID(), name: 'A development member', scope: 'person', group: null, work: 'all', period: 'day', amountUsd: 20, until: at(day), timeZone: 'UTC', isLate: false }
    case 'budget.request_answered':
      return { requestId: crypto.randomUUID(), scope: 'person', group: null, work: 'all', period: 'day', until: at(day), timeZone: 'UTC', answer: 'less', askedUsd: 20, grantedUsd: 10 }
    case 'api_token.expiring':
      return { id: crypto.randomUUID(), name: 'development token', kind: 'personal', expiresAt: at(7 * day) }
    case 'customer_key.locked':
      return { reason: 'refused', since: at(-5 * 60_000), lockedAt: ctx.now.toISOString() }
    case 'org.suspended':
      return { suspendedAt: ctx.now.toISOString() }
    case 'billing.payment_failed':
      return { subscriptionId: crypto.randomUUID(), planName: 'Team', graceEndsAt: at(7 * day), reminder: false }
    case 'git.token_expiring':
      return { installationId: crypto.randomUUID(), host: 'gitlab.example.test', label: 'development', expiresAt: at(14 * day) }
    case 'knowledge.connection_ending':
      return { connectionId: crypto.randomUUID(), name: 'Company handbook', system: 'sharepoint', kind: 'ends', on: at(14 * day), closesOn: at(21 * day) }
    case 'ending.near':
      return { kind: 'sign_in', id: crypto.randomUUID(), name: 'Microsoft', lastDay: at(7 * day).slice(0, 10), over: false, workspaceId: null, sends: null }
    case 'browser.sign_in_stopped':
      return { signInId: crypto.randomUUID(), name: 'staging.shop.test', environment: 'staging', why: 'not_let_in' }
    case 'knowledge.relay_away':
      return { connectionId: crypto.randomUUID(), name: 'Company network', since: at(-3_600_000) }
    case 'data.answer':
      return { pageId: crypto.randomUUID(), title: 'Active customers last week', connection: 'sales', value: '2847', unit: 'customers', period: 'W 1', askedAt: at(0), timeZone: 'Europe/Berlin', change: { percent: -10.6, value: '3184', label: 'W 52' }, rows: [], moreRows: 0, check: 'same', second: null }
    case 'data.answer_missing':
      return { pageId: crypto.randomUUID(), title: 'Active customers last week', why: 'later', message: null }
    case 'company_map.changed':
      return { kind: 'number', id: 'turnover', title: 'Turnover', became: 'changed', more: 1, places: ['Weekly turnover', 'Board numbers'], morePlaces: 0, since: at(-86_400_000), at: at(-120_000) }
    case 'company_map.source_changed':
      return { source: 'erp', name: 'ERP', what: 'stopped', title: 'Customer', more: 3, reason: 'The column "LAND1" of the table "dbo.KNA1" is gone.' }
    case 'company_map.source_repaired':
      return { source: 'erp', name: 'ERP', title: 'Customer', more: 3, actorName: 'Adam Admin' }
    case 'company_map.note_asked':
      return { word: 'active customer', actorName: 'Olivia Owner', entry: { kind: 'word', id: 'active-customer' } }
    case 'company_map.note_decided':
      return { word: 'active customer', actorName: 'Olivia Owner', right: 'entry', isYours: true, entry: { kind: 'word', id: 'active-customer' } }
    case 'company_map.worse':
      return { what: 'version', worse: 2 }
    case 'company_map.wrong_found':
      return { wrongId: '0190a0a0-0000-7000-8000-000000000001', what: 'found' }
    case 'company_map.wrong_answered':
      return { wrongId: '0190a0a0-0000-7000-8000-000000000001', what: 'better' }
    case 'company_map.number_told':
      return { watchId: '01934f5e-7a1b-7c3d-8e9f-0000000000d4', numberId: 'deliveries-on-time', title: 'Deliveries on time', by: null, is: 'under', isStill: false, value: '93.1', unit: '%', limit: '95', before: '95.6', change: null, from: '2026-12-24', to: '2026-12-30', sources: ['ERP'], lookedAt: at(0), timeZone: 'Europe/Berlin' }
    case 'company_map.watch_stopped':
      return { watchId: '01934f5e-7a1b-7c3d-8e9f-0000000000d4', numberId: 'deliveries-on-time', title: 'Deliveries on time', why: 'meaning', message: null }
    case 'machine.away':
      return { machineId: crypto.randomUUID(), name: 'build-02', since: at(-720_000) }
    case 'machine.disk_full':
      return { machineId: crypto.randomUUID(), name: 'build-01', percent: 88, more: 1 }
    case 'machine.outdated':
      return { machineId: crypto.randomUUID(), name: 'gpu-01', version: '1.0.0' }
    case 'environment.proposal_ended':
      return { proposalId: crypto.randomUUID(), name: 'shop-demo', pullRequest: 41 }
    case 'environment.builds_failing':
      return { environmentId: crypto.randomUUID(), name: 'shop-demo', number: 9, used: 8 }
    case 'git.token_invalid':
      return { installationId: crypto.randomUUID(), host: 'gitlab.example.test', label: 'development', expiresAt: null }
    case 'git.account_needed':
      return { why: 'asked', host: 'github.com' }
    case 'ai.connection_failing':
      return { connectionId: crypto.randomUUID(), name: 'Anthropic', stop: 'key' }
    case 'security.findings.new':
      return { repositoryId: crypto.randomUUID(), repository: 'acme/shop', why: 'taken', count: 3, worst: 'high', findingId: null }
    case 'security.packages.hit':
      return { weaknesses: 1, repositories: 3, worst: 'critical' }
    case 'security.finding.assigned':
      return { findingId: crypto.randomUUID(), repository: 'acme/shop' }
    case 'sso.domain_lapsed':
      return { domainId: crypto.randomUUID(), domain: 'acme.test', missingSince: at(-7 * day) }
    case 'sso.certificate_expiring':
      return { providerId: crypto.randomUUID(), providerName: 'Acme SAML', fingerprint: 'AB:CD:EF', notAfter: at(7 * day), days: 7 }
    case 'workspace.retention_warning':
      return { workspaceId, workspaceName: ctx.workspace?.name ?? 'workspace', deleteAfter: at(30 * day), days: 60 }
    case 'org.deletion_scheduled':
      return { orgId: crypto.randomUUID(), hardDeleteAfter: at(7 * day) }
    case 'privacy.breach_notice':
      return { incident: 'INC-DEV-1', detectedAt: at(-2 * 60 * 60 * 1000), data: ['personal'] }
    case 'sso.break_glass_used':
      return { providerId: crypto.randomUUID(), providerName: 'Acme Okta', ownerId: crypto.randomUUID(), ownerName: 'A development owner', via: 'session', usedAt: ctx.now.toISOString() }
    // a document the person may read is needed for them to get these: pass its id with --data '{"documentId":"…"}'
    case 'specs.suggestion.decided':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), suggestionId: crypto.randomUUID(), decision: 'accepted', count: 1, deciderName: 'A development owner' }
    case 'specs.suggestion.proposed':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), suggestionId: crypto.randomUUID(), source: 'agent', reason: 'proposed' }
    case 'specs.comment.mentioned':
    case 'specs.comment.replied':
    case 'specs.comment.resolved':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), threadId: crypto.randomUUID(), actorName: 'A development owner' }
    case 'specs.review.requested':
    case 'specs.phase.approved':
    case 'specs.phase.reopened':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), actorName: 'A development owner' }
    case 'specs.phase.step_opened':
    case 'specs.phase.step_reminder':
    case 'specs.phase.sent_back':
    case 'specs.phase.approval_outdated':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), actorName: 'A development owner', stepName: 'Security' }
    case 'specs.phase.done_for_you':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), act: 'approved', actorName: 'A development owner', stepName: '' }
    case 'specs.alert.told':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), kind: 'untested', count: 2, actorName: 'A development owner' }
    // a spec project the person may view is needed for them to get these: pass its id with --data '{"projectId":"…"}'
    case 'specs.work_item.assigned':
    case 'specs.work_item.unassigned':
    case 'specs.work_item.reworded':
    case 'specs.work_item.start_asked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', itemKey: 'NEX-1', actorName: 'A development owner' }
    case 'specs.work_item.blocked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', itemKey: 'NEX-1', actorName: 'A development owner', reason: 'The mail provider needs MAIL_API_KEY, which is not set in this environment.' }
    case 'specs.work_item.raised':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', itemKey: 'NEX-1', actorName: 'A development owner', themeKey: 'THM-1', reason: 'Six people lost their basket this week.' }
    case 'specs.work_item.taken_back':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', itemKey: 'NEX-1', pullRequest: 'acme-dev/hello-world#7', isStillDone: false }
    case 'specs.theme_answer.asked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', itemKey: 'NEX-1', themeKey: 'THM-1', actorName: 'A development owner' }
    case 'specs.knowledge_source.failing':
    case 'specs.knowledge_source.withdrawal':
      return { sourceId: crypto.randomUUID(), sourceName: 'Policies library', projectId: crypto.randomUUID(), projectKey: 'NEX' }
    case 'specs.knowledge_source.asked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', actorName: 'A development owner' }
    case 'specs.meeting.asked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', fileId: crypto.randomUUID(), count: 3, actorName: 'A development owner' }
    case 'specs.meeting.waits':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', kind: 'asked', on: at(-3_600_000) }
    case 'specs.meeting.sign_in':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', system: 'teams_meetings', on: at(0) }
    case 'specs.source.changed':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', count: 3 }
    case 'specs.parity.asked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', planId: crypto.randomUUID(), level: 'feature', actorName: 'A development owner' }
    case 'specs.recovery_run.areas_ready':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', runId: crypto.randomUUID(), areas: 1, documents: 6, questions: 4, name: 'Billing' }
    case 'specs.recovery_run.budget_low':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', runId: crypto.randomUUID(), spentUsd: 81.4, budgetUsd: 100 }
    case 'specs.recovery_run.paused':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', runId: crypto.randomUUID(), reason: 'budget' }
    case 'specs.recovery_run.ended':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', runId: crypto.randomUUID(), state: 'done', done: 38, failed: 2, documents: 12, report: { pages: 42, requirements: 161, criteria: 1284, minutes: 52, costUsd: 7.8, differs: 9, nobody: 5 } }
    case 'specs.agent_work.ended':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', chatId: crypto.randomUUID(), why: 'done', pages: 1, written: 14, left: 0, waiting: 1 }
    case 'specs.feature_retirement.changed':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', documentId: crypto.randomUUID(), name: 'fax-orders', title: 'Orders by fax', what: 'asked', day: '2027-03-31' }
    case 'specs.closing.due':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', planId: crypto.randomUUID(), kind: 'read_sample', dueOn: '2027-12-24', system: 'The old shop' }
    case 'specs.open_point.assigned':
    case 'specs.open_point.unassigned':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', pointKey: 'OP-1', actorName: 'A development owner' }
    case 'specs.open_point.due':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', pointKey: 'OP-1', dueOn: '2026-12-24' }
    case 'specs.open_point.overdue':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', pointKey: 'OP-1', dueOn: '2026-12-15', ownerName: 'A development owner' }
    case 'specs.open_point.look_again':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', pointKey: 'OP-1', why: 'code_changed', dueOn: null }
    case 'specs.open_point.decided':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', pointKey: 'OP-1', actorName: 'A development owner', outcome: 'decided' }
    case 'specs.pages.sent':
    case 'specs.rule_checks.sent':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', count: 12, actorName: 'A development owner' }
    case 'specs.rule_samples.asked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', systemId: crypto.randomUUID(), count: 160, actorName: 'A development owner' }
    case 'specs.expert_interview.sent':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', count: 15, actorName: 'A development owner' }
    case 'specs.expert_interview.done':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', interviewId: crypto.randomUUID(), count: 12, actorName: 'A development expert' }
    case 'specs.rule_checks.reminder':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', count: 12 }
    case 'specs.skill_proposal.for_you':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', proposalId: crypto.randomUUID(), actorName: 'A development owner' }
    case 'specs.question_set.sent':
    case 'specs.question_set.reminder':
      return { setId: crypto.randomUUID(), count: 6, dueOn: '2027-01-15', actorName: 'A development owner' }
    case 'specs.question_set.done':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', setId: crypto.randomUUID(), reason: 'closed', missing: 2 }
    case 'specs.source_questions.reminder':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', count: 2 }
    case 'specs.controls.went_back':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', listId: crypto.randomUUID(), count: 3 }
    case 'specs.change_request.waiting':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', requestId: crypto.randomUUID(), requestKey: 'CR-1', actorName: 'A development owner', documentId: null }
    case 'specs.change_request.decided':
    case 'specs.change_request.done_for_you':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', requestId: crypto.randomUUID(), requestKey: 'CR-1', actorName: 'A development owner', decision: 'accepted' }
    case 'specs.theme_case.returned':
    case 'specs.theme_case.value_check':
    case 'specs.theme_answer.returned':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', themeKey: 'THM-1' }
    case 'specs.theme_live.ready':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', themeKey: 'THM-1', people: 6, byItself: false }
    case 'specs.theme_live.back':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', themeKey: 'THM-1', version: '4.13', fixedIn: '4.12' }
    case 'specs.feedback.live':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', themeKey: 'THM-1', subject: 'The basket no longer goes empty' }
    case 'specs.feedback.answered':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', itemKey: 'FB-7', itemId: crypto.randomUUID() }
    // the email itself needs the row of a message that was sent (feedback/told.ts)
    case 'feedback.live':
      return { toldId: crypto.randomUUID(), subject: 'The basket no longer goes empty', words: 'You told us that your basket was empty. It is fixed since today.', wroteAt: '2026-12-02T09:30:00.000Z' }
    // a spec project whose tests the person may read is needed for them to get these: pass its id with --data '{"projectId":"…"}'
    case 'specs.test_case.assigned':
    case 'specs.test_case.mentioned':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', caseId: crypto.randomUUID(), caseKey: 'TC-1', actorName: 'A development owner' }
    // a spec project whose tests the person may read is needed for them to get this: pass its id with --data '{"projectId":"…"}'
    case 'specs.test_run.assigned':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', runId: crypto.randomUUID(), actorName: 'A development owner' }
    // a spec project whose tests the person may read is needed for them to get these: pass its id with --data '{"projectId":"…"}'
    case 'specs.test_bug.assigned':
    case 'specs.test_bug.unassigned':
    case 'specs.test_bug.mentioned':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', bugId: crypto.randomUUID(), bugKey: 'BUG-1', actorName: 'A development owner' }
    // a spec project the person may read is needed for them to get this: pass its id with --data '{"projectId":"…"}'
    case 'specs.security_finding.reported':
    case 'specs.security_finding.shared':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', findingId: crypto.randomUUID() }
    // a spec project the person may view is needed for them to get the last two: pass its id with --data '{"projectId":"…"}'
    case 'specs.standards.exception_requested':
    case 'specs.standards.exception_ending':
      return { exceptionId: crypto.randomUUID(), projectId: crypto.randomUUID(), projectKey: 'NEX', ruleNumber: '3', until: '2027-03-31' }
    case 'specs.standards.exception_decided':
      return { exceptionId: crypto.randomUUID(), projectId: crypto.randomUUID(), projectKey: 'NEX', ruleNumber: '3', until: '2027-03-31', decision: 'approved' }
    // a spec project the person may read is needed for them to get this: pass its id with --data '{"projectId":"…"}'
    case 'specs.old_system_files.ready':
    case 'specs.old_system_files.failed':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', systemId: crypto.randomUUID(), publicationId: crypto.randomUUID(), number: 2 }
    // a spec project the person may read is needed for them to get this: pass its id with --data '{"projectId":"…"}'
    case 'specs.document_file.ready':
    case 'specs.document_file.failed':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', fileId: crypto.randomUUID() }
    // a spec project the person may view is needed for them to get these: pass its id with --data '{"projectId":"…"}'
    case 'specs.urgent_fix.assigned':
    case 'specs.urgent_fix.draft_ready':
    case 'specs.urgent_fix.due':
    case 'specs.urgent_fix.overdue':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', fixId: crypto.randomUUID(), itemKey: 'NEX-1', dueOn: at(0).slice(0, 10) }
    case 'specs.urgent_fix.weekly':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', overdue: 2, open: 4 }
    case 'specs.new_code.weekly':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', fresh: 2, folders: 5 }
    case 'specs.new_code.waiting':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', folders: 1, files: 10, days: 14 }
    case 'specs.drift.differences_waiting':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', differences: 3, number: null, elsewhere: 2 }
    case 'specs.drift.person_left':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', personName: 'Kim Example', differences: 3, pages: 2 }
    case 'specs.repositories.unread':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', repositories: 2, why: 'suspended', elsewhere: 1, mayRepair: true }
    case 'specs.release_fixes.missing':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', fixes: 2 }
    case 'specs.member.added':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', projectName: 'Nexgile', role: 'editor', actorName: 'A development member' }
    case 'specs.document.shared':
      return { projectKey: 'NEX', specSlug: 'demo', documentKind: 'requirements', documentId: crypto.randomUUID(), title: 'Demo: Requirements', role: 'viewer', actorName: 'A development member' }
    case 'specs.programme.joined':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', programmeId: crypto.randomUUID(), programme: 'Demo programme' }
    case 'specs.programme.week_sent':
      return { projectId: crypto.randomUUID(), projectKey: 'ONE', programme: 'Demo programme', weekId: crypto.randomUUID(), day: at(0).slice(0, 10) }
    case 'specs.project_request.received':
      return requestOf()
    case 'specs.project_request.changed':
      return { ...requestOf(), kind: 'edited' }
    case 'specs.project_request.answered':
      return { ...requestOf(), kind: 'accepted', date: at(2 * day).slice(0, 10) }
    case 'specs.project_request.warning':
      return { ...requestOf(), kind: 'late', date: at(9 * day).slice(0, 10) }
    case 'specs.overlap.conflict':
    case 'specs.overlap.reworded':
    case 'specs.overlap.area':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', specSlug: 'demo', others: 1 }
    case 'specs.overlap.asked':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', specSlug: 'demo', personName: 'A development owner' }
    case 'automations.run_as_requested':
      return { automationId: crypto.randomUUID(), projectId: crypto.randomUUID(), projectKey: 'NEX', automationName: 'Morning ping', requestedBy: crypto.randomUUID(), requestedByName: 'A development owner', reason: 'new_person' }
    case 'automations.run_waits':
      return { automationId: crypto.randomUUID(), projectId: crypto.randomUUID(), projectKey: 'NEX', automationName: 'Morning ping', runId: crypto.randomUUID(), kind: 'first', count: 2, date: at(7 * day).slice(0, 10) }
    case 'automations.needs_look':
      return { automationId: crypto.randomUUID(), projectId: crypto.randomUUID(), projectKey: 'NEX', automationName: 'Morning ping', runId: crypto.randomUUID(), reason: 'failed', date: null }
    case 'automations.paused':
      return { automationId: crypto.randomUUID(), projectId: crypto.randomUUID(), projectKey: 'NEX', automationName: 'Morning ping', reason: 'run_as_no_access' }
    case 'specs.deputy.changed':
      return { kind: 'set', you: 'deputy', personName: 'Kim Example', deputyName: 'A development editor', actorName: 'A development owner', from: '2027-01-05', until: '2027-01-23' }
    case 'handover.left':
      return { projectId: crypto.randomUUID(), projectKey: 'NEX', personName: 'Kim Example', count: 16 }
    case 'handover.passed_on':
      return { projectId: null, projectKey: null, personName: 'Kim Example', count: 3, kind: 'passed', actorName: 'A development owner' }
    case 'skills.version.waits':
    case 'skills.version.decided':
      return { skillId: crypto.randomUUID(), name: 'release-notes', version: 3, actorName: 'A development owner', ...(type === 'skills.version.decided' ? { decision: 'approved' } : {}) }
    case 'plugins.version.waits':
      return { pluginId: crypto.randomUUID(), name: 'ticket-helper', version: '1.2.0', more: 0, marketplace: null }
    case 'plugins.place.problem':
      return { name: 'acme-plugins', isMarketplace: true, problem: 'gone' }
    case 'plugins.trouble':
      return { pluginId: crypto.randomUUID(), name: 'ticket-helper', what: 'changed', workspaceId: crypto.randomUUID(), workspace: 'shop' }
    case 'studio.release.waits':
    case 'studio.release.decided':
      return { projectId: crypto.randomUUID(), releaseId: crypto.randomUUID(), name: 'Refunds', version: '1.4.0', actorName: 'A development owner', ...(type === 'studio.release.decided' ? { what: 'approved' } : {}) }
    case 'studio.promotion.waits':
    case 'studio.promotion.decided':
      return { projectId: crypto.randomUUID(), promotionId: crypto.randomUUID(), name: 'Refunds', from: 'new-form', into: 'main', actorName: 'A development owner', ...(type === 'studio.promotion.decided' ? { what: 'came_in' } : {}) }
    case 'studio.library.waits':
    case 'studio.library.decided':
      return { what: 'skill', id: crypto.randomUUID(), name: 'Answer a complaint', version: 3, more: 0, actorName: 'A development owner', ...(type === 'studio.library.decided' ? { decision: 'approved' } : {}) }
    case 'studio.proposal.waits':
    case 'studio.proposal.decided':
      return { projectId: crypto.randomUUID(), name: 'Refunds', what: 'set', at: crypto.randomUUID(), title: 'Runs of December', actorName: 'A development owner', ...(type === 'studio.proposal.decided' ? { decision: 'approved' } : {}) }
    case 'studio.rules.waits':
    case 'studio.rules.decided':
      return { number: 9, actorName: 'A development owner', ...(type === 'studio.rules.decided' ? { what: 'signed' } : {}) }
    case 'studio.agents.nobody':
      return { personName: 'Kim Example', count: 4 }
    case 'studio.unit.no_administrator':
      return { unitId: crypto.randomUUID(), name: 'Finance', personName: 'Kim Example' }
    case 'studio.part.opened':
      return { part: 'hst', name: 'Runtimes hosted by us' }
    case 'studio.trial.ends':
      return { trialId: crypto.randomUUID(), endsAt: new Date(Date.now() + 3 * 86_400_000).toISOString() }
    case 'studio.hosted.needs_you':
      return { hostedId: crypto.randomUUID(), why: 'key_away' }
    case 'studio.hosted.break':
      return { hostedId: crypto.randomUUID(), breakId: crypto.randomUUID(), from: new Date(Date.now() - 17 * 60_000).toISOString(), until: new Date(Date.now() - 3 * 60_000).toISOString(), minutes: 14 }
    case 'studio.hosted.planned':
      return { hostedId: crypto.randomUUID(), from: new Date(Date.now() + 4 * 86_400_000).toISOString(), until: new Date(Date.now() + 4 * 86_400_000 + 3_600_000).toISOString() }
    case 'studio.hosted.limit':
      return { hostedId: crypto.randomUUID(), what: 'storage', level: 80 }
    case 'studio.hosted.help':
      return { hostedId: crypto.randomUUID(), doorId: crypto.randomUUID(), name: 'Kim Example', what: 'open', until: new Date(Date.now() + 4 * 3_600_000).toISOString() }
    case 'studio.hosted.update':
      return { hostedId: crypto.randomUUID(), what: 'planned', version: '1.8.3', at: new Date(Date.now() + 4 * 86_400_000).toISOString() }
    case 'studio.hosted.restore':
      return { hostedId: crypto.randomUUID(), what: 'asked', name: 'Olivia Owner', moment: new Date(Date.now() - 3 * 3_600_000).toISOString() }
    case 'studio.hosted.takeaway':
      return { hostedId: crypto.randomUUID(), deletesAt: new Date(Date.now() + 7 * 86_400_000).toISOString() }
    case 'studio.hosted.export_ready':
      return { hostedId: crypto.randomUUID(), deletesAt: new Date(Date.now() + 30 * 86_400_000).toISOString() }
    case 'studio.given.decided':
      return { givenId: crypto.randomUUID(), name: 'Late delivery', number: 3, what: 'approved' }
    case 'studio.given.ended':
      return { projectId: crypto.randomUUID(), name: 'Late parcels', from: 'Late delivery' }
    case 'studio.given.answered':
      return { givenId: crypto.randomUUID(), name: 'Late delivery' }
    case 'studio.all_runtimes.weekly':
      return { from: '2026-12-21', to: '2026-12-27', runtimes: 3, notReached: 1, runs: 128402, runsBefore: 114600, failed: 1797, costUsd: '4310.2', costBefore: '3990', without: 0, nobody: 2, behind: 1 }
    case 'studio.finding.critical':
    case 'studio.finding.back':
      return { projectId: crypto.randomUUID(), name: 'Refunds', findingId: crypto.randomUUID(), agent: 'Reads messages', severity: type === 'studio.finding.back' ? 'high' : 'critical', kind: 'tool', cases: 14, runs: 412, more: 1, isBack: type === 'studio.finding.back' }
    case 'studio.finding.given':
      return { projectId: crypto.randomUUID(), name: 'Refunds', findingId: crypto.randomUUID(), agent: 'Reads messages', severity: 'high', kind: 'outdated', until: '2027-01-14', actorName: 'A development editor' }
    case 'studio.findings.digest':
      return { every: 'day', ofAll: false, fresh: 3, back: 1, proposals: 2, needs: 1, late: 1, moreAgents: 0, moreOpen: 0, agents: [{ name: 'Refunds', agent: 'Reads messages', open: 4, worst: 'critical' }] }
    case 'studio.lock.asked':
    case 'studio.lock.ended':
      return { projectId: crypto.randomUUID(), name: 'Refunds', actorName: 'A development editor', part: 'project' }
    case 'studio.note.named':
      return { projectId: crypto.randomUUID(), noteId: 'note-1', name: 'Refunds', actorName: 'A development editor' }
    case 'studio.answer.not_right':
      return { projectId: crypto.randomUUID(), name: 'Sales', actorName: 'A development editor', what: 'time', kind: 'number', entryId: 'turnover', entryTitle: 'Turnover' }
    case 'studio.access.let_in':
      return { projectId: crypto.randomUUID(), name: 'Payroll', actorName: 'A development owner', may: 'look' }
    default:
      return {}
  }
}

/** Whether the type's payload names a workspace (the default takes the person's first one). */
function needsWorkspace(type: NotificationType): boolean {
  return type.startsWith('thread.') || type.startsWith('workspace.')
}

export interface DevNotifyArgs {
  /** The organisation's id or slug. */
  org: string
  email: string
  type: NotificationType
  /** Payload fields over the defaults. */
  data: Record<string, unknown>
  now: Date
}

export async function devNotify(deps: { db: Db; notifier: Notifier }, args: DevNotifyArgs): Promise<(NotifyResult & { orgId: string; userId: string; payload: Record<string, unknown> }) | { problem: string }> {
  // The organisation and the person are not known yet (an id or slug, and an address).
  const found = await deps.db.system('notifications.dev_script', async (tx) => {
    const org = UUID.test(args.org)
      ? await tx.named('notifications.dev_org')<{ id: string }>`select id from organizations where id = ${args.org} and deleted_at is null`
      : await tx.named('notifications.dev_org_slug')<{ id: string }>`select id from organizations where slug = ${args.org} and deleted_at is null`
    const user = await tx.named('notifications.dev_user')<{ id: string }>`select id from users where lower(primary_email) = ${args.email.toLowerCase()} and deleted_at is null and disabled_at is null`
    return { orgId: org[0]?.id ?? null, userId: user[0]?.id ?? null }
  })
  if (!found.orgId) return { problem: `no organisation ${args.org}` }
  const { orgId, userId } = found
  return deps.db.withOrg(
    orgId,
    async (tx: OrgTx) => {
      const member = userId ? await tx.named('notifications.dev_member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId}` : []
      if (!userId || member.length === 0) return { problem: `${args.email} is not a member of ${args.org}` }
      let workspace: { id: string; name: string } | null = null
      if (needsWorkspace(args.type) && args.data.workspaceId === undefined) {
        const rows = await tx.named('notifications.dev_workspace')<{ id: string; name: string }>`
          select w.id, w.name from workspaces w
          where w.org_id = ${orgId} and w.deleted_at is null and w.kind not in ('environment_build', 'thread', 'code_index')
            and (w.owner_user_id = ${userId} or exists (select 1 from workspace_access a where a.workspace_id = w.id and a.user_id = ${userId}))
          order by w.created_at, w.id limit 1`
        workspace = rows[0] ?? null
        if (!workspace) return { problem: `${args.email} has no workspace in ${args.org}; pass --data '{"workspaceId":"<id>"}'` }
      }
      const payload = { ...defaultDevPayload(args.type, { workspace, userId, now: args.now }), ...args.data }
      const parsed = NOTIFICATION_TYPES[args.type].payload.safeParse(payload)
      if (!parsed.success) return { problem: `the payload is not a ${args.type} payload: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(payload)'} ${i.message}`).join('; ')}` }
      const result = await deps.notifier.notify(tx, { type: args.type, orgId, recipients: [userId], payload: parsed.data as never })
      return { ...result, orgId, userId, payload: parsed.data as Record<string, unknown> }
    },
    { name: 'notifications.dev_script' },
  )
}
