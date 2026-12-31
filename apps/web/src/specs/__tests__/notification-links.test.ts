/**
 * SPC-16 step 9: where each `specs.*` inbox item leads. The types are those SPC-04, SPC-05, SPC-07 and SPC-10 add to
 * PLT-12's catalogue; the link is built only from ids in the payload, each checked, and a value that fails its check
 * gives the next shorter link. Through WEB-15's `linkFor` the link must also be a built page. SAG-04's `automations.*`
 * types open the automation (the page the email links to).
 */
import { describe, expect, test } from 'bun:test'
import { linkFor } from '../../notifications/links'
import type { InboxItem } from '../../notifications/inbox-store'
import { item } from '../../notifications/__tests__/fixtures'
import { automationsNotificationLink, handoverNotificationLink, registerSpecsNotificationLinks, skillVersionNotificationLink, specsNotificationLink } from '../notification-links'

const ORG = { slug: 'acme-dev' }
const FULL = { projectKey: 'NEX', specSlug: 'dark-mode-toggle', documentKind: 'requirements', threadId: 'c0ffee-1', itemKey: 'NEX-12' }

function link(type: string, payload: Record<string, unknown> | null): string {
  return specsNotificationLink({ type, payload } as Pick<InboxItem, 'type' | 'payload'>, ORG)
}

const COMMENT_TYPES = ['specs.comment.mentioned', 'specs.comment.replied', 'specs.comment.resolved', 'specs.comment.thread_created']
const DOCUMENT_TYPES = ['specs.suggestion.created', 'specs.suggestion.decided', 'specs.review.requested', 'specs.phase.approved', 'specs.phase.reopened', 'specs.phase.step_opened', 'specs.phase.step_reminder', 'specs.phase.sent_back', 'specs.phase.approval_outdated', 'specs.phase.done_for_you']
const ITEM_TYPES = ['specs.work_item.assigned', 'specs.work_item.unassigned', 'specs.work_item.blocked', 'specs.work_item.updated']

describe('specsNotificationLink', () => {
  test.each(COMMENT_TYPES)('%s opens the document with its thread', (type) => {
    expect(link(type, FULL)).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle/requirements?thread=c0ffee-1')
  })

  test.each(DOCUMENT_TYPES)('%s opens the document (no thread, even if the payload has one)', (type) => {
    expect(link(type, FULL)).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle/requirements')
  })

  test('a decided suggestion opens the document with it, which is not in the text any more; a wrong id, or one of another notice, the document', () => {
    const suggestionId = '0195D8A4-6c1e-7a00-8000-0000000000b2'
    const at = `?suggestion=${suggestionId.toLowerCase()}`
    const home = '/o/acme-dev/specs/NEX'
    expect(link('specs.suggestion.decided', { ...FULL, suggestionId })).toBe(`${home}/s/dark-mode-toggle/requirements${at}`)
    expect(link('specs.suggestion.decided', { ...FULL, specSlug: null, documentKind: 'feature', docName: 'returns', suggestionId })).toBe(`${home}/features/returns${at}`)
    const documentId = '0195d8a4-6c1e-7a00-8000-0000000000f9'
    expect(link('specs.suggestion.decided', { ...FULL, documentKind: 'contract', documentId, suggestionId })).toBe(`${home}/s/dark-mode-toggle/contract/${documentId}${at}`)
    expect(link('specs.suggestion.decided', { ...FULL, documentKind: 'knowledge', documentId, suggestionId })).toBe(`/o/acme-dev/specs/knowledge/${documentId}${at}`)
    // no document to open it in
    expect(link('specs.suggestion.decided', { ...FULL, specSlug: null, documentKind: 'feature', suggestionId })).toBe(home)
    for (const wrong of ['../x', '', null, 7]) expect(link('specs.suggestion.decided', { ...FULL, suggestionId: wrong })).toBe(`${home}/s/dark-mode-toggle/requirements`)
    // the first of those that came may be decided long ago: the page opens at one that waits
    expect(link('specs.suggestion.proposed', { ...FULL, suggestionId })).toBe(`${home}/s/dark-mode-toggle/requirements`)
  })

  test('#1284: a document of the project itself opens on its own page, a comment with its thread', () => {
    const doc = { ...FULL, specSlug: null, docName: 'returns' }
    expect(link('specs.comment.mentioned', { ...doc, documentKind: 'feature' })).toBe('/o/acme-dev/specs/NEX/features/returns?thread=c0ffee-1')
    expect(link('specs.comment.replied', { ...doc, documentKind: 'system_design' })).toBe('/o/acme-dev/specs/NEX/design/returns?thread=c0ffee-1')
    expect(link('specs.suggestion.decided', { ...doc, documentKind: 'steering' })).toBe('/o/acme-dev/specs/NEX/product/returns')
    expect(link('specs.comment.mentioned', { ...doc, documentKind: 'skill', threadId: '../x' })).toBe('/o/acme-dev/specs/NEX/skills/returns')
    for (const docName of ['../x', '', null]) expect(link('specs.comment.mentioned', { ...doc, documentKind: 'feature', docName })).toBe('/o/acme-dev/specs/NEX')
  })

  test.each(ITEM_TYPES)('%s opens the work item', (type) => {
    expect(link(type, FULL)).toBe('/o/acme-dev/specs/NEX/items/NEX-12')
  })

  test('the weekly state of a programme opens its page, or the list without a usable id (SGN-4.2)', () => {
    const weekId = '01a2273d-97a2-7000-9e62-918f72541c90'
    expect(link('specs.programme.week_sent', { projectKey: 'TAX', weekId: weekId.toUpperCase() })).toBe(`/o/acme-dev/specs/TAX/programme/weeks/${weekId}`)
    expect(link('specs.programme.week_sent', { projectKey: 'TAX', weekId: '../x' })).toBe('/o/acme-dev/specs/TAX/programme/weeks')
  })

  test('a document that somebody shared opens where it is, or on its own page for who sees nothing else of the project (QAL-1)', () => {
    const documentId = '0195d8a4-6c1e-7a00-8000-0000000000f9'
    const shared = { projectKey: 'NEX', specSlug: 'checkout', documentKind: 'requirements', documentId, title: 'Checkout: Requirements', actorName: 'Alex' }
    expect(link('specs.document.shared', { ...shared, role: null })).toBe('/o/acme-dev/specs/NEX/s/checkout/requirements')
    expect(link('specs.document.shared', { ...shared, specSlug: null, documentKind: 'product', docName: 'on-one-page', role: null })).toBe('/o/acme-dev/specs/NEX/product/on-one-page')
    expect(link('specs.document.shared', { ...shared, role: 'viewer' })).toBe(`/o/acme-dev/specs/shared/${documentId}`)
    expect(link('specs.document.shared', { ...shared, documentId: '../x', role: 'viewer' })).toBe('/o/acme-dev/specs')
  })
  test('a role that somebody gave opens the project (QAL-1)', () => {
    expect(link('specs.member.added', { projectKey: 'NEX', projectName: 'Shop', role: 'editor', actorName: 'Alex' })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.member.added', { projectKey: '../NEX' })).toBe('/o/acme-dev/specs')
  })

  test('a project taken into a programme opens where its people say what the programme may read (SGN-4)', () => {
    expect(link('specs.programme.joined', { projectKey: 'NEX', programmeId: 'x', programme: 'Tax' })).toBe('/o/acme-dev/specs/NEX/settings/programmes')
    expect(link('specs.programme.joined', { projectKey: '../NEX' })).toBe('/o/acme-dev/specs')
  })

  test('a request between projects opens on the side of the project it names; without a usable id, the list (SGN-5)', () => {
    const requestId = '00000000-0000-4000-8000-00000000ABCD'
    for (const type of ['received', 'changed', 'answered', 'warning'].map(k => `specs.project_request.${k}`)) {
      expect(link(type, { projectKey: 'NEX', requestId })).toBe(`/o/acme-dev/specs/NEX/requests/${requestId.toLowerCase()}`)
      expect(link(type, { projectKey: 'NEX', requestId: '../x' })).toBe('/o/acme-dev/specs/NEX/requests')
    }
    expect(link('specs.project_request.received', { projectKey: '../NEX', requestId })).toBe('/o/acme-dev/specs')
  })

  test('an urgent fix opens its page; the weekly notice, or a fix without a usable id, the overdue ones (IMP-5)', () => {
    const fixId = '00000000-0000-4000-8000-00000000ABCD'
    for (const type of ['specs.urgent_fix.assigned', 'specs.urgent_fix.draft_ready', 'specs.urgent_fix.due', 'specs.urgent_fix.overdue']) {
      expect(link(type, { projectKey: 'NEX', fixId })).toBe(`/o/acme-dev/specs/NEX/urgent-fixes/${fixId.toLowerCase()}`)
    }
    // RPO-8: new code without a document, on the Design page
    expect(link('specs.new_code.weekly', { projectKey: 'NEX', fresh: 2, folders: 5 })).toBe('/o/acme-dev/specs/NEX/design?view=text#new-code')
    expect(link('specs.new_code.waiting', { projectKey: 'NEX', folders: 1, files: 10, days: 14 })).toBe('/o/acme-dev/specs/NEX/design?view=text#new-code')
    expect(link('specs.new_code.waiting', { projectKey: 'NEX/..' })).toBe('/o/acme-dev/specs')
    // RPO-14: fixes on a release branch
    expect(link('specs.release_fixes.missing', { projectKey: 'NEX', fixes: 2, branch: 'release/5' })).toBe('/o/acme-dev/specs/NEX/releases#release-fixes')
    expect(link('specs.release_fixes.missing', { projectKey: 'NEX/..' })).toBe('/o/acme-dev/specs')
    // QAL-2: a repository that cannot be read any more: the Git settings for who may give the access again, else the project's repositories
    expect(link('specs.repositories.unread', { projectKey: 'NEX', repositories: 1, why: 'removed', mayRepair: true })).toBe('/o/acme-dev/settings/git')
    for (const mayRepair of [false, undefined, 'true']) expect(link('specs.repositories.unread', { projectKey: 'NEX', repositories: 1, why: 'removed', mayRepair })).toBe('/o/acme-dev/specs/NEX/settings/repositories')
    expect(link('specs.repositories.unread', { projectKey: '../NEX', mayRepair: false })).toBe('/o/acme-dev/specs')
    expect(link('specs.urgent_fix.weekly', { projectKey: 'NEX', open: 3, overdue: 2 })).toBe('/o/acme-dev/specs/NEX/urgent-fixes?show=overdue')
    expect(link('specs.urgent_fix.due', { projectKey: 'NEX', fixId: '../x' })).toBe('/o/acme-dev/specs/NEX/urgent-fixes?show=overdue')
    expect(link('specs.urgent_fix.due', { projectKey: '../NEX', fixId })).toBe('/o/acme-dev/specs')
  })

  test('TIM-1: the end of longer work opens its chat', () => {
    const chatId = '01A2273D-97A2-7000-9E62-918F72541CB0'
    expect(link('specs.agent_work.ended', { projectKey: 'NEX', chatId, why: 'done' })).toBe(`/o/acme-dev/specs/NEX/ask?chat=${chatId.toLowerCase()}`)
    expect(link('specs.agent_work.ended', { projectKey: 'NEX', chatId: '../x' })).toBe('/o/acme-dev/specs/NEX/ask')
    expect(link('specs.agent_work.ended', { projectKey: '../NEX', chatId })).toBe('/o/acme-dev/specs')
  })

  test('RPO-7.3: what a long recovery run says opens the run', () => {
    const runId = '01A2273D-97A2-7000-9E62-918F72541CB0'
    for (const type of ['areas_ready', 'budget_low', 'paused', 'ended']) expect(link(`specs.recovery_run.${type}`, { projectKey: 'NEX', runId })).toBe(`/o/acme-dev/specs/NEX/recovery?run=${runId.toLowerCase()}`)
    // WHL-5: the end of a run opens its report, when it has one
    expect(link('specs.recovery_run.ended', { projectKey: 'NEX', runId, report: { pages: 3 } })).toBe(`/o/acme-dev/specs/NEX/recovery/report?run=${runId.toLowerCase()}`)
    expect(link('specs.recovery_run.ended', { projectKey: 'NEX', runId: '../x', report: { pages: 3 } })).toBe('/o/acme-dev/specs/NEX/recovery')
    expect(link('specs.recovery_run.paused', { projectKey: 'NEX', runId, report: { pages: 3 } })).toBe(`/o/acme-dev/specs/NEX/recovery?run=${runId.toLowerCase()}`)
    expect(link('specs.recovery_run.ended', { projectKey: 'NEX', runId: '../x' })).toBe('/o/acme-dev/specs/NEX/recovery')
    expect(link('specs.recovery_run.ended', { projectKey: '../NEX', runId })).toBe('/o/acme-dev/specs')
  })

  test('TRC-2: sources that changed open the list of sources to check', () => {
    expect(link('specs.source.changed', { projectKey: 'NEX', count: 3 })).toBe('/o/acme-dev/specs/NEX/sources-to-check')
    expect(link('specs.source.changed', { projectKey: '../NEX', count: 3 })).toBe('/o/acme-dev/specs')
  })

  test('missing fields give the next shorter link', () => {
    expect(link('specs.comment.mentioned', { ...FULL, threadId: undefined })).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle/requirements')
    expect(link('specs.comment.mentioned', { ...FULL, documentKind: undefined })).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle')
    expect(link('specs.comment.mentioned', { projectKey: 'NEX' })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.comment.mentioned', {})).toBe('/o/acme-dev/specs')
    expect(link('specs.comment.mentioned', null)).toBe('/o/acme-dev/specs')
    expect(link('specs.work_item.assigned', { projectKey: 'NEX' })).toBe('/o/acme-dev/specs/NEX')
  })

  test('invalid fields give the next shorter link', () => {
    // An invalid spec slug opens the project home (the acceptance criterion)
    expect(link('specs.comment.mentioned', { ...FULL, specSlug: '../../evil' })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.comment.mentioned', { ...FULL, specSlug: 'Dark Mode' })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.phase.approved', { ...FULL, specSlug: 42 })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.comment.mentioned', { ...FULL, documentKind: 'steering' })).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle')
    expect(link('specs.comment.mentioned', { ...FULL, documentKind: '../x' })).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle')
    expect(link('specs.comment.mentioned', { ...FULL, threadId: 'x" onclick=1' })).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle/requirements')
    expect(link('specs.comment.mentioned', { ...FULL, threadId: 'a'.repeat(65) })).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle/requirements')
    expect(link('specs.comment.mentioned', { ...FULL, projectKey: 'nex' })).toBe('/o/acme-dev/specs')
    expect(link('specs.comment.mentioned', { ...FULL, projectKey: '../NEX' })).toBe('/o/acme-dev/specs')
    // A work item of another project, or a key that is not one, opens the project home
    expect(link('specs.work_item.assigned', { ...FULL, itemKey: 'NC-12' })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.work_item.assigned', { ...FULL, itemKey: 'NEX-1234567' })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.work_item.assigned', { ...FULL, itemKey: 'NEX-1/../x' })).toBe('/o/acme-dev/specs/NEX')
  })

  test('TST-1.2: a test case notification opens the case by its number; a key that is not one opens the project test cases', () => {
    const tc = { projectId: 'p', projectKey: 'NEX', caseId: 'c', caseKey: 'TC-12', actorName: 'Eddie' }
    for (const type of ['specs.test_case.assigned', 'specs.test_case.mentioned']) expect(link(type, tc)).toBe('/o/acme-dev/specs/NEX/tests/cases/12')
    for (const caseKey of ['TC-0', 'TC-1234567890', 'tc-12', 'TC-12/../x', 'NEX-12', '']) {
      expect({ caseKey, to: link('specs.test_case.assigned', { ...tc, caseKey }) }).toEqual({ caseKey, to: '/o/acme-dev/specs/NEX/tests' })
    }
    expect(link('specs.test_case.assigned', { ...tc, projectKey: '../NEX' })).toBe('/o/acme-dev/specs')
  })

  test('KB-3: a knowledge note opens its own page by its document id, a comment with its thread; without a usable id, Specs home', () => {
    const DOC = '0195d8a4-6c1e-7a00-8000-00000000ab01'
    // an organisation note's project key is that of a project nobody sees: never used
    const NOTE = { projectKey: 'KBX7Q2', specSlug: null, documentKind: 'knowledge', documentId: DOC, threadId: 'c0ffee-1' }
    for (const type of COMMENT_TYPES) expect(link(type, NOTE)).toBe(`/o/acme-dev/specs/knowledge/${DOC}?thread=c0ffee-1`)
    for (const type of DOCUMENT_TYPES) expect(link(type, NOTE)).toBe(`/o/acme-dev/specs/knowledge/${DOC}`)
    expect(link('specs.comment.mentioned', { ...NOTE, threadId: 'x" onclick=1' })).toBe(`/o/acme-dev/specs/knowledge/${DOC}`)
    expect(link('specs.comment.mentioned', { ...NOTE, threadId: undefined })).toBe(`/o/acme-dev/specs/knowledge/${DOC}`)
    expect(link('specs.comment.mentioned', { ...NOTE, documentId: undefined })).toBe('/o/acme-dev/specs')
    expect(link('specs.comment.mentioned', { ...NOTE, documentId: '../../evil' })).toBe('/o/acme-dev/specs')
    expect(link('specs.comment.mentioned', { ...NOTE, documentId: 42 })).toBe('/o/acme-dev/specs')
    registerSpecsNotificationLinks()
    expect(linkFor(item(1, { type: 'specs.comment.mentioned', payload: NOTE }), ORG)).toBe(`/o/acme-dev/specs/knowledge/${DOC}?thread=c0ffee-1`)
  })

  test("TST-3.3: a test run's notice opens the run, or the project's runs without a usable id; never a URL of the payload", () => {
    const run = { projectId: 'p', projectKey: 'NEX', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', actorName: 'Eddie' }
    expect(link('specs.test_run.assigned', run)).toBe('/o/acme-dev/specs/NEX/tests/runs/01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(link('specs.test_run.assigned', { ...run, runId: '01A2273D-97A2-7000-9E62-918F72541CB0' })).toBe('/o/acme-dev/specs/NEX/tests/runs/01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(link('specs.test_run.assigned', { ...run, runId: '../../evil' })).toBe('/o/acme-dev/specs/NEX/tests/runs')
    expect(link('specs.test_run.assigned', { ...run, runId: 42 })).toBe('/o/acme-dev/specs/NEX/tests/runs')
    expect(link('specs.test_run.assigned', { ...run, runId: undefined })).toBe('/o/acme-dev/specs/NEX/tests/runs')
    expect(link('specs.test_run.assigned', { ...run, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test("SGN-3: a Word file's notice opens the file's page, or the project without a usable id", () => {
    const file = { projectId: 'p', projectKey: 'NEX', fileId: '01A2273D-97a2-7000-9e62-918f72541cb0' }
    for (const type of ['specs.document_file.ready', 'specs.document_file.failed']) {
      expect(link(type, file)).toBe('/o/acme-dev/specs/NEX/files/01a2273d-97a2-7000-9e62-918f72541cb0')
      for (const fileId of ['1', '../x', 'https://evil.test', 12, undefined]) expect(link(type, { ...file, fileId })).toBe('/o/acme-dev/specs/NEX')
      expect(link(type, { ...file, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test("IMP-10: a security finding's notice opens the finding by its id, or the project's findings without a usable one; never a URL of the payload", () => {
    const finding = { projectId: 'p', projectKey: 'NEX', findingId: '01a2273d-97a2-7000-9e62-918f72541cb0' }
    for (const type of ['specs.security_finding.reported', 'specs.security_finding.shared']) {
      expect(link(type, finding)).toBe('/o/acme-dev/specs/NEX/security/01a2273d-97a2-7000-9e62-918f72541cb0')
      for (const findingId of ['1', '../x', 'https://evil.test', 12, undefined]) expect(link(type, { ...finding, findingId })).toBe('/o/acme-dev/specs/NEX/security')
      expect(link(type, { ...finding, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test("RPL-1: a drop to agree to opens the plan at what waits, or the project's plans without a usable id; never a URL of the payload", () => {
    const payload = { projectId: 'p', projectKey: 'NEX', planId: '01a2273d-97a2-7000-9e62-918f72541cb0', level: 'feature' }
    expect(link('specs.parity.asked', payload)).toBe('/o/acme-dev/specs/NEX/parity?plan=01a2273d-97a2-7000-9e62-918f72541cb0&show=waiting')
    expect(link('specs.parity.asked', { ...payload, level: 'rule' })).toBe('/o/acme-dev/specs/NEX/parity?plan=01a2273d-97a2-7000-9e62-918f72541cb0&level=rule&show=waiting')
    for (const planId of ['1', '../x', 'https://evil.test', 12, undefined]) expect(link('specs.parity.asked', { ...payload, planId })).toBe('/o/acme-dev/specs/NEX/parity')
    expect(link('specs.parity.asked', { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })
  test('PGE-6: an alert that somebody means opens its page and says which one', () => {
    const payload = { projectKey: 'NEX', specSlug: 'sign-in', documentKind: 'requirements', documentId: '01a2273d-97a2-7000-9e62-918f72541cb0', kind: 'untested', count: 2 }
    expect(link('specs.alert.told', payload)).toBe('/o/acme-dev/specs/NEX/s/sign-in/requirements?alert=untested')
    expect(link('specs.alert.told', { ...payload, specSlug: null, documentKind: 'feature', docName: 'checkout' })).toBe('/o/acme-dev/specs/NEX/features/checkout?alert=untested')
    for (const kind of ['other', 'untested&x=1', 7, undefined]) expect(link('specs.alert.told', { ...payload, kind })).toBe('/o/acme-dev/specs/NEX/s/sign-in/requirements')
    // no other item opens an alert
    expect(link('specs.review.requested', payload)).toBe('/o/acme-dev/specs/NEX/s/sign-in/requirements')
  })
  test('IMP-11: a plan to retire a feature opens the feature', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', documentId: 'd', name: 'fax-orders', title: 'Orders by fax', what: 'asked', day: '2027-03-31' }
    expect(link('specs.feature_retirement.changed', payload)).toBe('/o/acme-dev/specs/NEX/features/fax-orders')
    for (const name of ['../x', 'https://evil.test', 12, undefined]) expect(link('specs.feature_retirement.changed', { ...payload, name })).toBe('/o/acme-dev/specs/NEX')
  })
  test('a later date of a system that was switched off opens the list of its plan', () => {
    const payload = { projectId: '01a2273d-97a2-7000-9e62-918f72541cb1', projectKey: 'NEX', planId: '01A2273D-97a2-7000-9e62-918f72541cb0', kind: 'delete', dueOn: '2036-12-20', system: 'Old shop' }
    expect(link('specs.closing.due', payload)).toBe('/o/acme-dev/specs/NEX/parity?plan=01a2273d-97a2-7000-9e62-918f72541cb0&view=closing')
    for (const planId of ['1', '../x', 'https://evil.test', 12, undefined]) expect(link('specs.closing.due', { ...payload, planId })).toBe('/o/acme-dev/specs/NEX/parity')
    expect(link('specs.closing.due', { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test("SCP-7: controls that went back open their list, or the project's lists without a usable id; never a URL of the payload", () => {
    const payload = { projectId: 'p', projectKey: 'NEX', listId: '01a2273d-97a2-7000-9e62-918f72541cb0', count: 3 }
    expect(link('specs.controls.went_back', payload)).toBe('/o/acme-dev/specs/NEX/demands?list=01a2273d-97a2-7000-9e62-918f72541cb0&view=gaps')
    for (const listId of ['1', '../x', 'https://evil.test', 12, undefined]) expect(link('specs.controls.went_back', { ...payload, listId })).toBe('/o/acme-dev/specs/NEX/demands')
    expect(link('specs.controls.went_back', { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test('a proposed automation for the recipient opens beside the page of the automations (LRN-5)', () => {
    const link = (payload: Record<string, unknown>) => specsNotificationLink({ type: 'specs.skill_proposal.for_you', payload }, { slug: 'acme' })
    const proposalId = '01900000-0000-7000-8000-00000000000A'
    expect(link({ projectKey: 'PAY', proposalId })).toBe(`/o/acme/specs/PAY/automations?sheet=proposal:${proposalId.toLowerCase()}`)
    for (const wrong of [undefined, 'x', '../../settings']) expect(link({ projectKey: 'PAY', proposalId: wrong })).toBe('/o/acme/specs/PAY/automations')
    expect(link({ projectKey: '../x', proposalId })).toBe('/o/acme/specs')
  })

  test('RUL-3: rules to check open the queue of the person', () => {
    expect(link('specs.pages.sent', { projectId: 'p', projectKey: 'NEX', count: 4 })).toBe('/o/acme-dev/specs/NEX/take-over?sent=1')
    for (const type of ['specs.rule_checks.sent', 'specs.rule_checks.reminder']) {
      expect(link(type, { projectId: 'p', projectKey: 'NEX', count: 12 })).toBe('/o/acme-dev/specs/NEX/checks')
      expect(link(type, { projectId: 'p', projectKey: 'nex/../x', count: 12 })).toBe('/o/acme-dev/specs')
    }
  })

  test('OLD-5: rules to grade open the step Experts of their old system', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', systemId: '0198F1B0-0000-7000-8000-000000000001', count: 151, actorName: 'Olivia' }
    expect(link('specs.rule_samples.asked', payload)).toBe('/o/acme-dev/specs/NEX/old-system?system=0198f1b0-0000-7000-8000-000000000001&step=experts')
    expect(link('specs.rule_samples.asked', { ...payload, systemId: '1&step=read' })).toBe('/o/acme-dev/specs/NEX/old-system?step=experts')
    expect(link('specs.rule_samples.asked', { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test('OLD-7: the files of a published old system open the page that gives them', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', systemId: '0198F1B0-0000-7000-8000-000000000001', publicationId: '0198f1b0-0000-7000-8000-000000000002' }
    for (const type of ['specs.old_system_files.ready', 'specs.old_system_files.failed']) {
      expect(link(type, payload)).toBe('/o/acme-dev/specs/NEX/old-system?system=0198f1b0-0000-7000-8000-000000000001&step=publish')
      expect(link(type, { ...payload, systemId: '1&step=read' })).toBe('/o/acme-dev/specs/NEX/old-system?step=publish')
      expect(link(type, { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test('RUL-5: questions open where the person answers them, and what was answered the page of who asked', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', count: 3, interviewId: '0198F1B0-0000-7000-8000-000000000001' }
    expect(link('specs.expert_interview.sent', payload)).toBe('/o/acme-dev/specs/NEX/checks')
    expect(link('specs.expert_interview.done', payload)).toBe('/o/acme-dev/specs/NEX/checks/interviews/0198f1b0-0000-7000-8000-000000000001')
    expect(link('specs.expert_interview.done', { ...payload, interviewId: '../x' })).toBe('/o/acme-dev/specs/NEX/checks/progress')
    expect(link('specs.expert_interview.sent', { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test('TRC-5: questions about sources open what waits for the person', () => {
    expect(link('specs.source_questions.reminder', { projectId: 'p', projectKey: 'NEX', count: 2 })).toBe('/o/acme-dev/specs/NEX/questions?mine=1')
    expect(link('specs.source_questions.reminder', { projectId: 'p', projectKey: 'nex/../x', count: 2 })).toBe('/o/acme-dev/specs')
  })

  test("REG-1: an open point's notice opens the point by its key, or the project's open points without a usable one; never a URL of the payload", () => {
    const payload = { projectId: 'p', projectKey: 'NEX', pointKey: 'OP-12' }
    for (const type of ['specs.open_point.assigned', 'specs.open_point.unassigned', 'specs.open_point.decided', 'specs.open_point.due', 'specs.open_point.look_again']) {
      expect(link(type, payload)).toBe('/o/acme-dev/specs/NEX/open-points/OP-12')
      for (const pointKey of ['12', 'OP-0', '../x', 'https://evil.test', 12, undefined]) expect(link(type, { ...payload, pointKey })).toBe('/o/acme-dev/specs/NEX/open-points')
      expect(link(type, { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test("SCP-3: a change request's notice opens it by its key, or the project's requests without a usable one; never a URL of the payload", () => {
    const payload = { projectId: 'p', projectKey: 'NEX', requestKey: 'CR-12', requestId: 'x', documentId: null }
    for (const type of ['specs.change_request.waiting', 'specs.change_request.decided', 'specs.change_request.done_for_you']) {
      expect(link(type, payload)).toBe('/o/acme-dev/specs/NEX/changes/CR-12')
      for (const requestKey of ['12', 'CR-0', '../x', 'https://evil.test', 12, undefined]) expect(link(type, { ...payload, requestKey })).toBe('/o/acme-dev/specs/NEX/changes')
      expect(link(type, { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test("SCP-6: questions that wait open the person's own page of them, which needs no project; answered ones the answers", () => {
    const setId = '00000000-0000-4000-8000-0000000000AB'
    for (const type of ['specs.question_set.sent', 'specs.question_set.reminder']) {
      expect(link(type, { setId, count: 3 })).toBe('/answer/acme-dev/00000000-0000-4000-8000-0000000000ab')
      for (const bad of ['../x', 'https://evil.test', 12, undefined]) expect(link(type, { setId: bad })).toBe('/o/acme-dev/specs')
    }
    const done = { projectId: 'p', projectKey: 'NEX', setId, reason: 'answered', missing: 0 }
    expect(link('specs.question_set.done', done)).toBe('/o/acme-dev/specs/NEX/question-sets/answers?set=00000000-0000-4000-8000-0000000000ab')
    expect(link('specs.question_set.done', { ...done, setId: '../x' })).toBe('/o/acme-dev/specs/NEX/question-sets')
    expect(link('specs.question_set.done', { ...done, projectKey: '../x' })).toBe('/o/acme-dev/specs')
  })

  test('QAL-1: a requirement that changed after the work began opens the item, and of several the own work', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', itemKey: 'NEX-7', actorName: 'Eddie Editor' }
    expect(link('specs.work_item.reworded', payload)).toBe('/o/acme-dev/specs/NEX/items/NEX-7')
    expect(link('specs.work_item.reworded', { ...payload, more: 2 })).toBe('/o/acme-dev/specs/NEX/items?view=mine&assignee=me')
  })

  test('FDB-2: a theme that waits again opens the theme; asked to start Cowork the item with what that costs; never a URL of the payload', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', themeKey: 'THM-12', itemKey: 'NEX-7' }
    expect(link('specs.theme_answer.returned', payload)).toBe('/o/acme-dev/specs/NEX/feedback/themes/THM-12')
    expect(link('specs.theme_answer.returned', { ...payload, themeKey: 'THM-1/../x' })).toBe('/o/acme-dev/specs/NEX/feedback/themes')
    expect(link('specs.theme_answer.asked', payload)).toBe(`${link('specs.work_item.raised', payload)}?runInCloud=1`)
    expect(link('specs.work_item.start_asked', payload)).toBe(link('specs.theme_answer.asked', payload))
    expect(link('specs.work_item.raised', payload)).toBe(link('specs.work_item.assigned', payload))
    for (const itemKey of ['OTHER-1', 'NEX-1/../x', 12, undefined]) expect(link('specs.theme_answer.asked', { ...payload, itemKey })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.theme_answer.asked', { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test('FDB-3: a theme that is live or came back, and the word to a member who wrote about it, open the theme', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', themeKey: 'THM-12' }
    for (const type of ['specs.theme_live.ready', 'specs.theme_live.back', 'specs.feedback.live']) {
      expect(link(type, payload)).toBe('/o/acme-dev/specs/NEX/feedback/themes/THM-12')
      expect(link(type, { ...payload, themeKey: 'THM-1/../x' })).toBe('/o/acme-dev/specs/NEX/feedback/themes')
      expect(link(type, { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test('NXT-1: the word that a message was answered opens the message, or the project without a usable key', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', itemKey: 'FB-7' }
    expect(link('specs.feedback.answered', payload)).toBe('/o/acme-dev/specs/NEX/feedback/FB-7')
    for (const itemKey of ['NEX-7', 'FB-7/../x', 7, undefined]) expect(link('specs.feedback.answered', { ...payload, itemKey })).toBe('/o/acme-dev/specs/NEX')
    expect(link('specs.feedback.answered', { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test("SCP-8: a business case's notice opens it on its theme's page, or the project's themes without a usable key; never a URL of the payload", () => {
    const payload = { projectId: 'p', projectKey: 'NEX', themeKey: 'THM-12' }
    for (const type of ['specs.theme_case.returned', 'specs.theme_case.value_check']) {
      expect(link(type, payload)).toBe('/o/acme-dev/specs/NEX/feedback/themes/THM-12#case')
      for (const themeKey of ['THM-0', 'thm-1', 'THM-1/../x', 'FB-1', 12, undefined]) expect(link(type, { ...payload, themeKey })).toBe('/o/acme-dev/specs/NEX/feedback/themes')
      expect(link(type, { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test("DSI-2: an exception asked for opens the organisation's Standards page, where the rule's owner decides; a decided or ending one the project's Standards settings", () => {
    const exception = { projectId: 'p', projectKey: 'NEX', exceptionId: '01a2273d-97a2-7000-9e62-918f72541cb0', ruleNumber: '3', until: '2027-03-31' }
    expect(link('specs.standards.exception_requested', exception)).toBe('/o/acme-dev/specs/standards')
    for (const type of ['specs.standards.exception_decided', 'specs.standards.exception_ending']) {
      expect(link(type, exception)).toBe('/o/acme-dev/specs/NEX/settings/standards')
      expect(link(type, { ...exception, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
    }
  })

  test("SRC-5: a document source's notice opens the sources of its project's Knowledge page, or of the organisation's; never a URL of the payload", () => {
    const payload = { sourceId: '01a2273d-97a2-7000-9e62-918f72541cb0', sourceName: 'Team site', projectId: 'p', projectKey: 'NEX' }
    for (const type of ['specs.knowledge_source.failing', 'specs.knowledge_source.withdrawal']) {
      expect(link(type, payload)).toBe('/o/acme-dev/specs/NEX/knowledge#sources')
      expect(link(type, { ...payload, projectId: null, projectKey: null })).toBe('/o/acme-dev/settings/knowledge#sources')
      expect(link(type, { ...payload, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
      expect(link(type, { ...payload, sourceName: 'https://evil.test' })).toBe('/o/acme-dev/specs/NEX/knowledge#sources')
    }
  })

  test("SRC-8: what a project asks for is answered on the organisation's page, whatever project it names", () => {
    const payload = { projectId: 'p', projectKey: 'NEX', actorName: 'Adam' }
    expect(link('specs.knowledge_source.asked', payload)).toBe('/o/acme-dev/settings/knowledge#asked')
    expect(link('specs.knowledge_source.asked', { ...payload, projectKey: 'https://evil.test' })).toBe('/o/acme-dev/settings/knowledge#asked')
  })

  test('KNW-4: decisions of a meeting that wait for the recipient open beside its text, or the files without a usable id', () => {
    const payload = { projectId: 'p', projectKey: 'NEX', fileId: '01A2273D-97a2-7000-9e62-918f72541cb0', count: 2, actorName: 'Mia' }
    expect(link('specs.meeting.asked', payload)).toBe('/o/acme-dev/specs/NEX/knowledge/01a2273d-97a2-7000-9e62-918f72541cb0?panel=meeting')
    expect(link('specs.meeting.asked', { ...payload, fileId: '../x' })).toBe('/o/acme-dev/specs/NEX/knowledge')
    expect(link('specs.meeting.asked', { ...payload, projectKey: 'https://evil.test' })).toBe('/o/acme-dev/specs')
  })

  test("TST-5.2: a bug's notice opens the bug by its number, or the project's bugs without a usable key; never a URL of the payload", () => {
    const bug = { projectId: 'p', projectKey: 'NEX', bugId: '01a2273d-97a2-7000-9e62-918f72541cb0', bugKey: 'BUG-12', actorName: 'Eddie' }
    for (const type of ['specs.test_bug.assigned', 'specs.test_bug.unassigned', 'specs.test_bug.mentioned']) expect(link(type, bug)).toBe('/o/acme-dev/specs/NEX/tests/bugs/12')
    for (const bugKey of ['BUG-0', 'bug-12', 'BUG-12/../x', 'TC-12', 12, undefined, 'BUG-1234567890']) expect(link('specs.test_bug.assigned', { ...bug, bugKey })).toBe('/o/acme-dev/specs/NEX/tests/bugs')
    expect(link('specs.test_bug.assigned', { ...bug, projectKey: 'nex/../x' })).toBe('/o/acme-dev/specs')
  })

  test('a payload URL is never used', () => {
    expect(link('specs.comment.mentioned', { url: 'https://evil.example/x', href: '//evil.example' })).toBe('/o/acme-dev/specs')
  })

  test('the organisation slug is encoded', () => {
    expect(specsNotificationLink({ type: 'specs.comment.mentioned', payload: FULL }, { slug: 'a/b' })).toBe('/o/a%2Fb/specs/NEX/s/dark-mode-toggle/requirements?thread=c0ffee-1')
  })
})

const AUTOMATION = '00000000-0000-4000-8000-00000000a001'
const AUTOMATION_PAYLOAD = { automationId: AUTOMATION, projectId: '00000000-0000-4000-8000-000000000501', projectKey: 'NEX', automationName: 'Nightly refine' }

describe('automationsNotificationLink (SAG-04)', () => {
  const alink = (type: string, payload: Record<string, unknown> | null) => automationsNotificationLink({ type, payload } as Pick<InboxItem, 'type' | 'payload'>, ORG)

  test.each(['automations.run_as_requested', 'automations.paused'])('%s opens the automation', (type) => {
    expect(alink(type, { ...AUTOMATION_PAYLOAD, reason: 'failing' })).toBe(`/o/acme-dev/specs/NEX/automations/${AUTOMATION}`)
  })

  test('what waits for approval and what failed opens the page of the run, a limit the automation', () => {
    const RUN = '00000000-0000-4000-8000-000000000777'
    expect(alink('automations.run_waits', { ...AUTOMATION_PAYLOAD, runId: RUN, kind: 'first' })).toBe(`/o/acme-dev/specs/NEX/automations/runs/${RUN}`)
    expect(alink('automations.run_waits', { ...AUTOMATION_PAYLOAD, runId: RUN, kind: 'last_day' })).toBe(`/o/acme-dev/specs/NEX/automations/runs/${RUN}`)
    expect(alink('automations.needs_look', { ...AUTOMATION_PAYLOAD, runId: RUN, reason: 'failed' })).toBe(`/o/acme-dev/specs/NEX/automations/runs/${RUN}`)
    for (const reason of ['month_limit', 'day_limit']) expect(alink('automations.needs_look', { ...AUTOMATION_PAYLOAD, runId: RUN, reason })).toBe(`/o/acme-dev/specs/NEX/automations/${AUTOMATION}`)
    for (const runId of [undefined, '../x', `${RUN}/x`]) expect(alink('automations.run_waits', { ...AUTOMATION_PAYLOAD, runId })).toBe(`/o/acme-dev/specs/NEX/automations/${AUTOMATION}`)
  })

  test('a missing or invalid id gives the project automations; a missing or invalid key the Specs home', () => {
    expect(alink('automations.paused', { ...AUTOMATION_PAYLOAD, automationId: undefined })).toBe('/o/acme-dev/specs/NEX/automations')
    expect(alink('automations.paused', { ...AUTOMATION_PAYLOAD, automationId: '../x' })).toBe('/o/acme-dev/specs/NEX/automations')
    expect(alink('automations.paused', { ...AUTOMATION_PAYLOAD, automationId: `${AUTOMATION}/runs` })).toBe('/o/acme-dev/specs/NEX/automations')
    expect(alink('automations.paused', { ...AUTOMATION_PAYLOAD, projectKey: 'nex' })).toBe('/o/acme-dev/specs')
    expect(alink('automations.paused', null)).toBe('/o/acme-dev/specs')
  })
})

describe('a deputy (SGN-8)', () => {
  test('opens Deputies in the account, whatever the payload names', () => {
    for (const payload of [{ kind: 'set', you: 'deputy' }, null, { projectKey: 'NEX' }]) expect(specsNotificationLink({ type: 'specs.deputy.changed', payload } as Pick<InboxItem, 'type' | 'payload'>, ORG)).toBe('/account/deputies')
  })
})

describe('handoverNotificationLink (SGN-9)', () => {
  const hlink = (type: string, payload: Record<string, unknown> | null) => handoverNotificationLink({ type, payload } as Pick<InboxItem, 'type' | 'payload'>, ORG)

  test('one project: its home, which lists what nobody looks after; several or none: where the question is', () => {
    expect(hlink('handover.left', { projectKey: 'NEX', count: 3 })).toBe('/o/acme-dev/specs/NEX')
    expect(hlink('handover.left', { projectKey: null, count: 3 })).toBe('/o/acme-dev/settings/members')
    expect(hlink('handover.passed_on', { kind: 'passed', projectKey: 'NEX' })).toBe('/o/acme-dev/specs/NEX')
    expect(hlink('handover.passed_on', { kind: 'passed', projectKey: null })).toBe('/o/acme-dev/specs/my-work')
    for (const kind of ['asked', 'declined']) expect(hlink('handover.passed_on', { kind, projectKey: null })).toBe('/o/acme-dev/settings/members')
  })

  test('a payload that is not one leads to the Members page, never to an address of its own', () => {
    for (const payload of [null, { projectKey: '../x' }, { projectKey: 'nex' }, { projectKey: 7 }]) expect(hlink('handover.left', payload)).toBe('/o/acme-dev/settings/members')
  })
})

describe('differences between code and documents (DFT-1)', () => {
  test("the one that waits, or the list of those that wait for the person; without a key that is one, Specs home", () => {
    const at = (payload: Record<string, unknown> | null, type = 'specs.drift.differences_waiting') => specsNotificationLink({ type, payload } as Pick<InboxItem, 'type' | 'payload'>, ORG)
    expect(at({ projectKey: 'NEX', differences: 3, number: null })).toBe('/o/acme-dev/specs/NEX/differences?show=mine')
    expect(at({ projectKey: 'NEX', differences: 1, number: 12, specSlug: 'dark-mode', documentKind: 'design' })).toBe('/o/acme-dev/specs/NEX/differences/12')
    for (const number of ['12', 0, -1, 1.5, '../x']) expect(at({ projectKey: 'NEX', differences: 1, number })).toBe('/o/acme-dev/specs/NEX/differences?show=mine')
    // DFT-5: somebody who looked after some may not answer any more
    expect(at({ projectKey: 'NEX', personName: 'Dan', differences: 2, pages: 1 }, 'specs.drift.person_left')).toBe('/o/acme-dev/specs/NEX/differences')
    for (const payload of [null, {}, { projectKey: '../x' }]) expect(at(payload)).toBe('/o/acme-dev/specs')
  })
})

describe('skillVersionNotificationLink (#1308)', () => {
  test("the skill's page; without an id that is one, the library", () => {
    const at = (payload: Record<string, unknown> | null) => skillVersionNotificationLink({ payload } as Pick<InboxItem, 'payload'>, ORG)
    expect(at({ skillId: '0195d8a4-6c1e-7a00-8000-0000000000f9', name: 'release-notes', version: 3 })).toBe('/o/acme-dev/specs/skills-library/0195d8a4-6c1e-7a00-8000-0000000000f9')
    for (const payload of [null, {}, { skillId: '../x' }, { skillId: 7 }]) expect(at(payload)).toBe('/o/acme-dev/specs/skills-library')
  })
})

describe('through the inbox (WEB-15 linkFor)', () => {
  test('the specs. prefix is registered once, and each link is a built page', () => {
    registerSpecsNotificationLinks()
    registerSpecsNotificationLinks()
    expect(linkFor(item(1, { type: 'specs.comment.mentioned', payload: FULL }), ORG)).toBe('/o/acme-dev/specs/NEX/s/dark-mode-toggle/requirements?thread=c0ffee-1')
    expect(linkFor(item(1, { type: 'specs.work_item.assigned', payload: FULL }), ORG)).toBe('/o/acme-dev/specs/NEX/items/NEX-12')
    expect(linkFor(item(1, { type: 'specs.comment.mentioned', payload: { ...FULL, specSlug: '../x' } }), ORG)).toBe('/o/acme-dev/specs/NEX')
    expect(linkFor(item(1, { type: 'specs.comment.mentioned', payload: FULL }), null)).toBeNull()
  })

  test('the handover. prefix opens a built page', () => {
    registerSpecsNotificationLinks()
    expect(linkFor(item(1, { type: 'handover.left', payload: { projectKey: 'NEX' } }), ORG)).toBe('/o/acme-dev/specs/NEX')
    expect(linkFor(item(1, { type: 'handover.passed_on', payload: { kind: 'asked', projectKey: null } }), ORG)).toBe('/o/acme-dev/settings/members')
    expect(linkFor(item(1, { type: 'handover.passed_on', payload: { kind: 'passed', projectKey: null } }), ORG)).toBe('/o/acme-dev/specs/my-work')
  })

  test('the automations. prefix opens a built page', () => {
    registerSpecsNotificationLinks()
    expect(linkFor(item(1, { type: 'automations.run_as_requested', payload: AUTOMATION_PAYLOAD }), ORG)).toBe(`/o/acme-dev/specs/NEX/automations/${AUTOMATION}`)
    expect(linkFor(item(1, { type: 'automations.paused', payload: { ...AUTOMATION_PAYLOAD, automationId: 'x' } }), ORG)).toBe('/o/acme-dev/specs/NEX/automations')
  })
})
