/**
 * Sample data of every email (`scripts/emails.ts preview` and the template tests): realistic values, fixed ids, no
 * real person. The invitation's link is on the sample public URL like PLT-04's `acceptUrl`.
 */
import type { NotificationPayload, NotificationType } from '../../catalogue.ts'

export const SAMPLE_PUBLIC_URL = 'https://app.nexgile.example'
export const SAMPLE_ORG = { name: 'Acme Robotics', slug: 'acme' } as const

const WORKSPACE = '0195d8a4-6c1e-7a00-8000-0000000000c1'
const thread = { workspaceId: WORKSPACE, projectSlug: 'web-app', threadId: 'thr_7f3a', title: 'Fix the flaky sign-in test' }
const WORK_ITEM = { projectId: '0195d8a4-6c1e-7a00-8000-0000000000e1', projectKey: 'NEX', itemKey: 'NEX-3' }
const THEME_CASE = { projectId: '0195d8a4-6c1e-7a00-8000-0000000000e1', projectKey: 'NEX', themeKey: 'THM-3' }
const KNOWLEDGE_SOURCE = { sourceId: '0195d8a4-6c1e-7a00-8000-0000000000f7', sourceName: 'Policies library', projectId: '0195d8a4-6c1e-7a00-8000-0000000000e1', projectKey: 'NEX' }
const CHANGE_REQUEST = { projectId: '01934f5e-7a1b-7c3d-8e9f-0000000000f1', projectKey: 'NEX', requestId: '01934f5e-7a1b-7c3d-8e9f-0000000000f9', requestKey: 'CR-4', actorName: 'Dana Owner' }
const OPEN_POINT = { projectId: '0195d8a4-6c1e-7a00-8000-0000000000e1', projectKey: 'NEX', pointKey: 'OP-12' }
const TEST_CASE = { projectId: '0195d8a4-6c1e-7a00-8000-0000000000e1', projectKey: 'NEX', caseId: '0195d8a4-6c1e-7a00-8000-0000000000e4', caseKey: 'TC-7' }
const SPEC_DOCUMENT = { projectKey: 'NEX', specSlug: 'sign-in-links', documentKind: 'requirements', documentId: '0195d8a4-6c1e-7a00-8000-0000000000b1' }

export const SAMPLE_PAYLOADS: { [T in NotificationType]: NotificationPayload<T> } = {
  'invitation.received': {
    invitationId: '0195d8a4-6c1e-7a00-8000-0000000000d1',
    orgName: SAMPLE_ORG.name,
    inviterName: 'Sam Rivera',
    role: 'editor',
    acceptUrl: `${SAMPLE_PUBLIC_URL}/invite#token=${'A'.repeat(43)}`,
    expiresAt: '2026-12-07T10:00:00.000Z',
  },
  'member.joined': { memberId: '0195d8a4-6c1e-7a00-8000-0000000000e1', memberName: 'Alex Kim', role: 'viewer' },
  'guest.invitation_received': {
    invitationId: '0195d8a4-6c1e-7a00-8000-0000000000d2',
    orgName: SAMPLE_ORG.name,
    inviterName: 'Sam Rivera',
    role: 'approver',
    endsOn: '2027-03-22',
    acceptUrl: `${SAMPLE_PUBLIC_URL}/guest-invite#token=${'A'.repeat(43)}`,
    expiresAt: '2026-12-30T10:00:00.000Z',
  },
  'guest.document_added': { documentId: '0195d8a4-6c1e-7a00-8000-0000000000d3', documents: 1, role: 'commenter', inviterName: 'Sam Rivera' },
  'guest.invitation_accepted': { guestId: '0195d8a4-6c1e-7a00-8000-0000000000d4', guestName: 'Kim Client', domain: 'client.test', projectId: '0195d8a4-6c1e-7a00-8000-0000000000d5', projectKey: 'NC' },
  'thread.needs_you': thread,
  'thread.failed': thread,
  'thread.finished': thread,
  'thread.turn_finished': thread,
  'thread.coordinator_posted': { ...thread, projectSlug: null },
  'thread.reminder': thread,
  'workspace.failed': { workspaceId: WORKSPACE, workspaceName: 'payments-service', reason: 'crash_loop' },
  'api_token.expiring': { id: '01a22d90-0000-7000-8000-000000000001', name: 'CI deploy', kind: 'personal', expiresAt: '2026-12-07T09:30:00.000Z' },
  'org.suspended': { suspendedAt: '2026-11-30T12:00:00.000Z' },
  'quota.warning': { limitKey: 'runner.seconds.monthly', threshold: '80', percent: 80, resetsAt: '2026-12-01T00:00:00.000Z', stopsAt: null },
  'billing.payment_failed': { subscriptionId: '01934f5e-7a1b-7c3d-8e9f-0000000000b1', planName: 'Team', graceEndsAt: '2026-12-07T09:30:00.000Z', reminder: false },
  'git.token_expiring': { installationId: '01934f5e-7a1b-7c3d-8e9f-0000000000c1', host: 'gitlab.com', label: 'Acme GitLab', expiresAt: '2026-12-14T23:59:59.999Z' },
  'git.token_invalid': { installationId: '01934f5e-7a1b-7c3d-8e9f-0000000000c1', host: 'gitlab.com', label: 'Acme GitLab', expiresAt: null },
  'sso.domain_lapsed': { domainId: '01934f5e-7a1b-7c3d-8e9f-0000000000d1', domain: 'acme.com', missingSince: '2026-11-24T03:00:00.000Z' },
  'sso.certificate_expiring': {
    providerId: '01934f5e-7a1b-7c3d-8e9f-0000000000e1',
    providerName: 'Acme SAML',
    fingerprint: '3A:7F:00:C2:9B:11:4D:E8:5A:60:2F:91:CC:08:7E:D4:12:B3:9A:44:6F:E0:71:5D:C8:2A:9E:03:B7:6C:58:F1',
    notAfter: '2026-12-08T00:00:00.000Z',
    days: 7,
  },
  'workspace.retention_warning': { workspaceId: WORKSPACE, workspaceName: 'payments-service', deleteAfter: '2027-01-29T09:30:00.000Z', days: 60 },
  'org.deletion_scheduled': { orgId: '0195d8a4-6c1e-7a00-8000-0000000000a1', hardDeleteAfter: '2026-12-08T09:30:00.000Z' },
  'privacy.breach_notice': { incident: 'INC-2026-12-01', detectedAt: '2026-12-01T08:15:00.000Z', data: ['personal', 'customer-content', 'credential'] },
  'sso.break_glass_used': {
    providerId: '01934f5e-7a1b-7c3d-8e9f-0000000000e1',
    providerName: 'Acme Okta',
    ownerId: '01934f5e-7a1b-7c3d-8e9f-0000000000f1',
    ownerName: 'Dana Owner',
    via: 'session',
    usedAt: '2026-12-01T09:30:00.000Z',
  },
  'specs.suggestion.decided': { ...SPEC_DOCUMENT, suggestionId: '0195d8a4-6c1e-7a00-8000-0000000000b2', decision: 'accepted', count: 3, deciderName: 'Dana Owner' },
  'specs.suggestion.proposed': { ...SPEC_DOCUMENT, suggestionId: '0195d8a4-6c1e-7a00-8000-0000000000b3', source: 'agent', reason: 'proposed' },
  'specs.comment.mentioned': { ...SPEC_DOCUMENT, threadId: '0195d8a4-6c1e-7a00-8000-0000000000b4', actorName: 'Dana Owner' },
  'specs.comment.replied': { ...SPEC_DOCUMENT, threadId: '0195d8a4-6c1e-7a00-8000-0000000000b4', actorName: 'Ben Editor' },
  'specs.comment.resolved': { ...SPEC_DOCUMENT, threadId: '0195d8a4-6c1e-7a00-8000-0000000000b4', actorName: 'Dana Owner' },
  'specs.review.requested': { ...SPEC_DOCUMENT, actorName: 'Ben Editor' },
  'specs.phase.approved': { ...SPEC_DOCUMENT, actorName: 'Dana Owner' },
  'specs.phase.reopened': { ...SPEC_DOCUMENT, actorName: 'Ada Admin' },
  'specs.phase.step_opened': { ...SPEC_DOCUMENT, actorName: 'Dana Owner', stepName: 'Security' },
  'specs.phase.step_reminder': { ...SPEC_DOCUMENT, actorName: null, stepName: 'Security' },
  'specs.phase.sent_back': { ...SPEC_DOCUMENT, actorName: 'Ada Admin', stepName: 'Security' },
  'specs.phase.approval_outdated': { ...SPEC_DOCUMENT, actorName: null, stepName: 'Legal' },
  'specs.parity.asked': { projectId: '0195d8a4-6c1e-7a00-8000-0000000000e1', projectKey: 'NEX', planId: '0195d8a4-6c1e-7a00-8000-0000000000f7', level: 'feature', actorName: 'Dana Owner' },
  'specs.open_point.assigned': { ...OPEN_POINT, actorName: 'Dana Owner' },
  'specs.open_point.due': { ...OPEN_POINT, dueOn: '2026-12-24' },
  'specs.open_point.decided': { ...OPEN_POINT, actorName: 'Dana Owner', outcome: 'decided' },
  'specs.change_request.waiting': { ...CHANGE_REQUEST, documentId: null },
  'specs.change_request.decided': { ...CHANGE_REQUEST, decision: 'accepted' },
  'specs.theme_case.returned': THEME_CASE,
  'specs.theme_case.value_check': THEME_CASE,
  'specs.knowledge_source.failing': KNOWLEDGE_SOURCE,
  'specs.knowledge_source.withdrawal': KNOWLEDGE_SOURCE,
  'specs.work_item.assigned': { ...WORK_ITEM, actorName: 'Dana Owner' },
  'specs.work_item.unassigned': { ...WORK_ITEM, actorName: 'Ben Editor' },
  'specs.work_item.blocked': { ...WORK_ITEM, actorName: 'Ben Editor', reason: 'Waiting for the payments sandbox account.' },
  'specs.test_case.assigned': { ...TEST_CASE, actorName: 'Dana Owner' },
  'specs.test_case.mentioned': { ...TEST_CASE, actorName: 'Ben Editor' },
  'specs.document_file.ready': { projectId: TEST_CASE.projectId, projectKey: 'NEX', fileId: '0195d8a4-6c1e-7a00-8000-0000000000f2' },
  'specs.document_file.failed': { projectId: TEST_CASE.projectId, projectKey: 'NEX', fileId: '0195d8a4-6c1e-7a00-8000-0000000000f2' },
  'specs.security_finding.reported': { projectId: TEST_CASE.projectId, projectKey: 'NEX', findingId: '0195d8a4-6c1e-7a00-8000-0000000000f1' },
  'specs.security_finding.shared': { projectId: TEST_CASE.projectId, projectKey: 'NEX', findingId: '0195d8a4-6c1e-7a00-8000-0000000000f1' },
  'specs.standards.exception_requested': { exceptionId: '0195d8a4-6c1e-7a00-8000-0000000000f2', projectId: TEST_CASE.projectId, projectKey: 'NEX', ruleNumber: '3', until: '2027-03-31' },
  'specs.standards.exception_decided': { exceptionId: '0195d8a4-6c1e-7a00-8000-0000000000f2', projectId: TEST_CASE.projectId, projectKey: 'NEX', ruleNumber: '3', until: '2027-03-31', decision: 'approved' },
  'specs.standards.exception_ending': { exceptionId: '0195d8a4-6c1e-7a00-8000-0000000000f2', projectId: TEST_CASE.projectId, projectKey: 'NEX', ruleNumber: '3', until: '2027-03-31' },
  'specs.urgent_fix.assigned': { projectId: TEST_CASE.projectId, projectKey: 'NEX', fixId: '0195d8a4-6c1e-7a00-8000-0000000000f2', itemKey: 'NEX-42', dueOn: '2027-03-12' },
  'specs.urgent_fix.draft_ready': { projectId: TEST_CASE.projectId, projectKey: 'NEX', fixId: '0195d8a4-6c1e-7a00-8000-0000000000f2', itemKey: 'NEX-42', dueOn: '2027-03-12' },
  'specs.urgent_fix.due': { projectId: TEST_CASE.projectId, projectKey: 'NEX', fixId: '0195d8a4-6c1e-7a00-8000-0000000000f2', itemKey: 'NEX-42', dueOn: '2027-03-12' },
  'specs.urgent_fix.overdue': { projectId: TEST_CASE.projectId, projectKey: 'NEX', fixId: '0195d8a4-6c1e-7a00-8000-0000000000f2', itemKey: 'NEX-42', dueOn: '2027-03-12' },
  'specs.project_request.received': { projectId: TEST_CASE.projectId, projectKey: 'NEX', requestId: '0195d8a4-6c1e-7a00-8000-0000000000f5', requestKey: 'NEX-R4', otherProject: 'Customers', neededBy: '2027-05-15' },
  'specs.project_request.changed': { projectId: TEST_CASE.projectId, projectKey: 'NEX', requestId: '0195d8a4-6c1e-7a00-8000-0000000000f5', requestKey: 'NEX-R4', otherProject: 'Customers', neededBy: '2027-05-15', kind: 'edited' },
  'specs.project_request.answered': { projectId: TEST_CASE.projectId, projectKey: 'NEX', requestId: '0195d8a4-6c1e-7a00-8000-0000000000f5', requestKey: 'NEX-R4', otherProject: 'Customers', neededBy: '2027-05-15', kind: 'accepted', date: '2027-05-12' },
  'specs.project_request.warning': { projectId: TEST_CASE.projectId, projectKey: 'NEX', requestId: '0195d8a4-6c1e-7a00-8000-0000000000f5', requestKey: 'NEX-R4', otherProject: 'Customers', neededBy: '2027-05-15', kind: 'late', date: '2027-05-20' },
  'specs.urgent_fix.weekly': { projectId: TEST_CASE.projectId, projectKey: 'NEX', overdue: 2, open: 4 },
  'specs.test_bug.assigned': { projectId: TEST_CASE.projectId, projectKey: 'NEX', bugId: '0195d8a4-6c1e-7a00-8000-0000000000e6', bugKey: 'BUG-3', actorName: 'Dana Owner' },
  'specs.test_run.assigned': { projectId: TEST_CASE.projectId, projectKey: 'NEX', runId: '0195d8a4-6c1e-7a00-8000-0000000000e5', actorName: 'Dana Owner' },
  'automations.run_as_requested': {
    automationId: '0195d8a4-6c1e-7a00-8000-0000000000f1',
    projectId: '0195d8a4-6c1e-7a00-8000-0000000000f2',
    projectKey: 'NEX',
    automationName: 'Refine the design when requirements change',
    requestedBy: '0195d8a4-6c1e-7a00-8000-0000000000f3',
    requestedByName: 'Ada Admin',
    reason: 'new_person',
  },
  'automations.paused': {
    automationId: '0195d8a4-6c1e-7a00-8000-0000000000f1',
    projectId: '0195d8a4-6c1e-7a00-8000-0000000000f2',
    projectKey: 'NEX',
    automationName: 'Refine the design when requirements change',
    reason: 'run_as_no_access',
  },
}
