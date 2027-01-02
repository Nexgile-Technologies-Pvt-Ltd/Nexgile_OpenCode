/** The notification catalogue's rules (PLT-12 step 1) and the generated public list. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import { ACTIONS } from '../../authz/actions.ts'
import { GENERATED_PATH, generatedNotificationTypes } from '../../../scripts/notification-types.ts'
import { NOTIFICATION_TYPE_NAME, NOTIFICATION_TYPES, publicNotificationTypes, ThreadNotificationPayload, titleKey, type NotificationTypeSpec } from '../catalogue.ts'
import { NAMED_BY, PERSON_NAME_FIELDS } from '../privacy.ts'
import { packEncrypted, unpackEncrypted } from '../email-data.ts'

const EN = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
const ENTRIES = Object.entries(NOTIFICATION_TYPES) as Array<[string, NotificationTypeSpec]>
const FORBIDDEN_KEYS = /token|secret|password|content/i

/** Every key of an object schema, nested ones too. */
function keysOf(schema: z.ZodType, prefix = ''): string[] {
  const def = (schema as unknown as { def?: { type?: string; shape?: Record<string, z.ZodType>; innerType?: z.ZodType; element?: z.ZodType } }).def
  if (!def) return []
  if (def.type === 'object' && def.shape) return Object.entries(def.shape).flatMap(([k, v]) => [`${prefix}${k}`, ...keysOf(v, `${prefix}${k}.`)])
  if ((def.type === 'nullable' || def.type === 'optional') && def.innerType) return keysOf(def.innerType, prefix)
  if (def.type === 'array' && def.element) return keysOf(def.element, prefix)
  return []
}

describe('the catalogue', () => {
  test('names, categories, owners and an in-app title in en.json for every type', () => {
    expect(ENTRIES.length).toBeGreaterThanOrEqual(9)
    for (const [type, spec] of ENTRIES) {
      expect([type, NOTIFICATION_TYPE_NAME.test(type)]).toEqual([type, true])
      expect(['organization', 'agents', 'specs', 'account', 'billing', 'security']).toContain(spec.category)
      // an issue id: PLT-12, SAG-04; the Tests epic numbers its stories with one digit (TST-1)
      expect(spec.owner).toMatch(/^[A-Z]{2,4}-\d{1,2}$/)
      expect([type, typeof EN[titleKey(type)]]).toEqual([type, 'string'])
    }
  })

  test('payloads are strict objects whose keys never name a token, a secret, a password or content', () => {
    for (const [type, spec] of ENTRIES) {
      const def = (spec.payload as unknown as { def: { type: string; catchall?: { def?: { type?: string } } } }).def
      expect([type, def.type, def.catchall?.def?.type]).toEqual([type, 'object', 'never'])
      for (const key of keysOf(spec.payload)) expect([type, key, FORBIDDEN_KEYS.test(key)]).toEqual([type, key, false])
    }
  })

  test('each name in a payload is that of a person, and goes with their account, or that of a thing', () => {
    // the names of things: they stay as they were when somebody deletes their account
    const things = new Set(['automationName', 'connectionName', 'docName', 'fileName', 'orgName', 'planName', 'projectName', 'providerName', 'sourceName', 'stepName', 'workspaceName'])
    const named = new Set(ENTRIES.flatMap(([, spec]) => keysOf(spec.payload)).filter((key) => /Name$|^standsInFor$/.test(key)))
    const people = new Set<string>(PERSON_NAME_FIELDS)
    // a new field: write it into PERSON_NAME_FIELDS (privacy.ts) when a person is called by it, else into the list above
    expect([...named].filter((key) => !people.has(key) && !things.has(key))).toEqual([])
    expect([...people, ...things].filter((key) => !named.has(key))).toEqual([])
  })

  test('`by` is the name of a person, and goes with their account, or one of our own words', () => {
    // free text: whatever is none of our words is allowed there
    const takesNames = ENTRIES.filter(([, spec]) => {
      const by = (spec.payload as unknown as { shape: Record<string, { safeParse: (value: unknown) => { success: boolean } } | undefined> }).shape.by
      return by?.safeParse('Zacharias Quillfeather').success
    }).map(([type]) => type)
    // a new message with a person in `by`: write it into NAMED_BY (privacy.ts), or call the field `byName`
    expect(takesNames).toEqual([...NAMED_BY])
  })

  test('an address recipient only for a mandatory email type; sensitive data only for a type that sends email', () => {
    for (const [type, spec] of ENTRIES) {
      if (spec.allowExternalRecipient) expect([type, spec.mandatory, spec.defaults.email]).toEqual([type, true, true])
      if (spec.sensitive) expect([type, spec.defaults.email || spec.mandatory === true]).toEqual([type, true])
      if (spec.mandatory) expect([type, spec.defaults.email]).toEqual([type, true])
    }
  })

  test('a resource rule names an action of the catalogue of PLT-04 and points at the payload’s resource', () => {
    for (const [type, spec] of ENTRIES) {
      if (!spec.resource) continue
      expect((ACTIONS as readonly string[]).includes(spec.resource.action)).toBe(true)
      const workspaceId = Bun.randomUUIDv7()
      if (type.startsWith('specs.work_item.')) {
        // SPC-10: the project of the item
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', itemKey: 'NEX-1', actorName: null } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.test_case.')) {
        // TST-1: the case's project, read through the Tests rights
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', caseId: projectId, caseKey: 'TC-1', actorName: null } as never, 'org-1')).toEqual({ type: 'tests_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.test_run.')) {
        // TST-3: the run's project, read through the Tests rights
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', runId: Bun.randomUUIDv7(), actorName: null } as never, 'org-1')).toEqual({ type: 'tests_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.test_bug.')) {
        // TST-5: the bug's project, read through the Tests rights
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', bugId: Bun.randomUUIDv7(), bugKey: 'BUG-1', actorName: null } as never, 'org-1')).toEqual({ type: 'tests_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('automations.')) {
        // SAG-04: the project of the automation
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId } as never, 'org-1')).toEqual({ type: 'automation_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.security_finding.')) {
        // IMP-10: the finding itself, so that only the people on its list are told
        const findingId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId: Bun.randomUUIDv7(), projectKey: 'NEX', findingId } as never, 'org-1')).toEqual({ type: 'spec_security_finding', id: findingId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.knowledge_source.asked') {
        // SRC-8: the project that asks
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', actorName: null } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.knowledge_source.')) {
        // SRC-5: the source itself; who must answer is asked for with the right to answer
        const sourceId = Bun.randomUUIDv7()
        expect(spec.resource.of({ sourceId, sourceName: 'Policies', projectId: null, projectKey: null } as never, 'org-1')).toEqual({ type: 'knowledge_source', id: sourceId, orgId: 'org-1' })
        expect(spec.resource.action).toBe(type.endsWith('.withdrawal') ? 'knowledge.decide' : 'knowledge.read')
        continue
      }
      if (type === 'specs.meeting.asked') {
        // KNW-4: the project of the meeting
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', fileId: Bun.randomUUIDv7(), count: 1, actorName: null } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.meeting.waits' || type === 'specs.meeting.sign_in') {
        // KNW-6: the project that the person chose meetings for
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', on: '2027-01-02T10:00:00.000Z' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.source.changed') {
        // TRC-2: the project whose requirements quote the file
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', count: 2 } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.parity.')) {
        // RPL-1: the project of the plan
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', planId: Bun.randomUUIDv7(), level: 'feature', actorName: null } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.feature_retirement.changed') {
        // IMP-11: the feature
        const documentId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId: Bun.randomUUIDv7(), projectKey: 'NEX', documentId, name: 'fax-orders', title: 'Orders by fax', what: 'asked', day: '2027-03-31' } as never, 'org-1')).toEqual({ type: 'spec_document', id: documentId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.closing.due') {
        // RPL-9: the project of the plan
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', planId: Bun.randomUUIDv7(), kind: 'read_sample', dueOn: '2027-12-24', role: 'admin', system: 'Old shop' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.open_point.')) {
        // REG-1: the project of the point
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', pointKey: 'OP-1' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.controls.')) {
        // SCP-7: the project the controls went back in
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', listId: Bun.randomUUIDv7(), count: 2 } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.question_set.done') {
        // SCP-6: the project of the questions
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', setId: Bun.randomUUIDv7(), reason: 'closed', missing: 1 } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.pages.sent' || type.startsWith('specs.rule_checks.') || type.startsWith('specs.expert_interview.') || type.startsWith('specs.source_questions.')) {
        // RUL-3, TRC-5, BIG-3: the project of the rules, of the questions, or of the pages
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', count: 12 } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.change_request.')) {
        // SCP-3: the project of the request; a guest only with a document of theirs
        const projectId = Bun.randomUUIDv7()
        const documentId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', requestId: Bun.randomUUIDv7(), requestKey: 'CR-1', documentId } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        if (type === 'specs.change_request.waiting') {
          expect(spec.guests!({ documentId } as never)).toBe(documentId)
          expect(spec.guests!({ documentId: null } as never)).toBe('00000000-0000-0000-0000-000000000000')
        } else expect(spec.guests).toBeUndefined()
        continue
      }
      if (type.startsWith('specs.theme_case.') || type.startsWith('specs.theme_answer.') || type.startsWith('specs.theme_live.') || type === 'specs.feedback.live' || type === 'specs.feedback.answered') {
        // SCP-8, FDB-2, FDB-3: the project of the theme; NXT-1: of the message
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', themeKey: 'THM-1' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.standards.')) {
        // DSI-2: the project of the exception
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.old_system_files.')) {
        // OLD-7: the project of the old system
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', systemId: Bun.randomUUIDv7(), publicationId: Bun.randomUUIDv7(), number: 2 } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.document_file.')) {
        // SGN-3: the project of the file
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', fileId: Bun.randomUUIDv7() } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.urgent_fix.')) {
        // IMP-5: the project of the fix
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', fixId: Bun.randomUUIDv7() } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.new_code.') || type.startsWith('specs.release_fixes.') || type.startsWith('specs.drift.')) {
        // RPO-8: the project whose documents do not link the code; RPO-14: the one whose release branch has the fix; DFT-1: the one whose code and documents differ
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.project_request.')) {
        // SGN-5: the recipient's side of the request
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', requestId: Bun.randomUUIDv7() } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.document.shared') {
        // QAL-1: the document, with what a share of it gives
        const documentId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectKey: 'NEX', documentId } as never, 'org-1')).toEqual({ type: 'spec_document_shared', id: documentId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.member.added') {
        // QAL-1: what the person may open now
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.programme.joined') {
        // SGN-4: the project that is in the programme, not the programme
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', programmeId: Bun.randomUUIDv7(), programme: 'Bank' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.programme.week_sent') {
        // SGN-4.2: the programme
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'ONE', programme: 'Bank', weekId: Bun.randomUUIDv7(), day: '2027-01-11' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'guest.invitation_accepted' || type === 'guest.project_added' || type === 'guest.access_ending' || type === 'guest.review_due' || type === 'guest.access_paused') {
        // SGN-2: the project its inviter gave access to; SGN-10: the project of the guests it is about
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('studio.')) {
        // ORG-1: the project of Studio that it is about, so that it leaves the list of whoever does not see that project any more
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, name: 'Refunds', actorName: 'Ada', may: 'look' } as never, 'org-1')).toEqual({ type: 'studio_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.skill_proposal.for_you') {
        // LRN-5: the project of the proposal
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', proposalId: Bun.randomUUIDv7() } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.recovery_run.') || type === 'specs.agent_work.ended') {
        // RPO-7.3: the project of the run
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', runId: Bun.randomUUIDv7() } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type === 'specs.repositories.unread') {
        // QAL-2: the first of the projects that use the repositories
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', repositories: 1, why: 'removed', mayRepair: false } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.rule_samples.')) {
        // OLD-5: the project of the old system
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', systemId: Bun.randomUUIDv7(), count: 1, actorName: null } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.overlap.')) {
        // IMP-6: the project of the recipient's own spec
        const projectId = Bun.randomUUIDv7()
        expect(spec.resource.of({ projectId, projectKey: 'NEX', specSlug: 'demo' } as never, 'org-1')).toEqual({ type: 'spec_project', id: projectId, orgId: 'org-1' })
        continue
      }
      if (type.startsWith('specs.') || type === 'guest.document_added') {
        // SPC-04: the document the payload names
        const documentId = Bun.randomUUIDv7()
        expect(spec.resource.of({ documentId, projectKey: 'NEX', specSlug: null, documentKind: 'design' } as never, 'org-1')).toEqual({ type: 'spec_document', id: documentId, orgId: 'org-1' })
        continue
      }
      expect(type.startsWith('thread.')).toBe(true)
      expect(spec.resource.of({ workspaceId, projectSlug: null, threadId: 't', title: 'x' } as never, 'org-1')).toEqual({ type: 'workspace', id: workspaceId, orgId: 'org-1' })
    }
  })

  test('the six thread types share one payload and take what the runner sends', () => {
    const threads = ENTRIES.filter(([t]) => t.startsWith('thread.'))
    expect(threads.map(([t]) => t).sort()).toEqual(['thread.coordinator_posted', 'thread.failed', 'thread.finished', 'thread.needs_you', 'thread.reminder', 'thread.turn_finished'])
    for (const [, spec] of threads) expect(spec.payload).toBe(ThreadNotificationPayload)
    const ok = { workspaceId: Bun.randomUUIDv7(), projectSlug: 'web-app', threadId: 't-1', title: 'Fix it' }
    expect(ThreadNotificationPayload.parse(ok)).toEqual(ok)
    expect(ThreadNotificationPayload.safeParse({ ...ok, title: 'x'.repeat(201) }).success).toBe(false)
    expect(ThreadNotificationPayload.safeParse({ ...ok, content: 'what the agent said' }).success).toBe(false)
    expect(ThreadNotificationPayload.safeParse({ ...ok, projectSlug: '../x' }).success).toBe(false)
  })

  test('batched types are the quiet ones (no email by default, or digest-friendly)', () => {
    // SPC-04's suggestion notices come in bursts (a bulk decision, an agent's run), and SPC-05's replies: one digest email.
    // A release of Studio is often signed a minute after its approval (#1580), and so are content rules (SAF-1). Notes on a picture are written several at a time (FLW-8), and so are findings that somebody gives away (EVA-8)
    // Whoever looks at what waits in the library decides about one after the other (#2215)
    // One source that is away stops every watched number that is made with it (PRV-6)
    // Whoever goes through a list gives one thing after the other to somebody (QAL-1). Whoever looks at a run that waits decides within minutes: no email then
    expect(ENTRIES.filter(([, s]) => s.batch).map(([t]) => t).sort()).toEqual(['automations.run_waits', 'company_map.watch_stopped', 'join_request.made', 'member.joined', 'role_request.made', 'specs.comment.replied', 'specs.open_point.assigned', 'specs.suggestion.decided', 'specs.suggestion.proposed', 'specs.test_bug.assigned', 'specs.test_case.assigned', 'specs.work_item.assigned', 'studio.agents.nobody', 'studio.answer.not_right', 'studio.finding.given', 'studio.library.decided', 'studio.note.named', 'studio.promotion.decided', 'studio.proposal.decided', 'studio.release.decided', 'studio.rules.decided', 'studio.unit.no_administrator', 'thread.finished', 'thread.turn_finished'])
  })

  // Batched, or the reason why one thing that happens cannot send a hundred of them to one person (#2215)
  test('a kind of message of Studio says how it stays one when much happens at once', () => {
    const oneAt = new Map<string, string>([
      ['studio.release.waits', 'one release, which one person asks for and another reads before they say yes'],
      ['studio.promotion.waits', 'one project on its way to the next Runtime, each asked for by hand'],
      ['studio.access.let_in', 'an Owner lets themselves into one project'],
      ['studio.lock.asked', 'one file that somebody has locked, once from each person'],
      ['studio.lock.ended', 'one lock that somebody ended by hand'],
      ['studio.rules.waits', 'an organization has one set of rules for content'],
      ['studio.library.waits', 'one message for everything that one press puts in, and once a day for each thing'],
      ['studio.proposal.waits', 'one set of cases or one judge, once a day'],
      ['studio.part.opened', 'Studio has a handful of parts, and each opens once'],
      ['studio.trial.ends', 'an organization has one trial'],
      ['studio.hosted.needs_you', 'of one hosted Runtime of the organization'],
      ['studio.hosted.export_ready', 'an export that somebody asked for'],
      ['studio.hosted.break', 'of one hosted Runtime of the organization, once for each break'],
      ['studio.hosted.elsewhere', 'goes to another address while the Runtime is away, once for each break'],
      ['studio.hosted.planned', 'of one hosted Runtime of the organization, once for each planned break'],
      ['studio.hosted.limit', 'of one hosted Runtime of the organization, once for each month and limit'],
      ['studio.hosted.help', 'one door that the organization opened by hand'],
      ['studio.hosted.help_open', 'one door that an organization opened by hand'],
      ['studio.hosted.update', 'of one hosted Runtime of the organization, once for each version'],
      ['studio.hosted.restore', 'one restore that somebody asked for, or of one Runtime that was lost'],
      ['studio.hosted.takeaway', 'of one hosted Runtime of the organization'],
      ['studio.hosted.operators', 'to the operators of Nexgile, who look after each Runtime by itself: once a day for each and each trouble'],
      ['studio.given.decided', 'one project that somebody at Nexgile decided about by hand'],
      ['studio.given.ended', 'one project that was taken back by hand'],
      ['studio.given.answered', 'one report, answered by hand'],
      ['studio.given.waits', 'one project or report, to those at Nexgile who look at each'],
      ['studio.all_runtimes.weekly', 'one a week'],
      ['studio.finding.critical', 'one message for everything that one look finds'],
      ['studio.finding.back', 'one message for everything that one look finds'],
      ['studio.findings.digest', 'one a day or a week'],
    ])
    const ofStudio = ENTRIES.filter(([type]) => type.startsWith('studio.'))
    expect(ofStudio.filter(([type, { batch }]) => !batch && !oneAt.has(type)).map(([type]) => type), 'batched, or a reason here').toEqual([])
    expect([...oneAt.keys()].filter((type) => !ofStudio.some(([one, { batch }]) => one === type && !batch)), 'no such kind, or it is batched').toEqual([])
  })

  test('packages/platform-client’s NOTIFICATION_TYPES_PUBLIC is what scripts/notification-types.ts writes', () => {
    expect(readFileSync(GENERATED_PATH, 'utf8')).toBe(generatedNotificationTypes())
    expect(publicNotificationTypes().map((t) => t.type)).toEqual(ENTRIES.map(([t]) => t))
    expect(publicNotificationTypes().find((t) => t.type === 'invitation.received')).toEqual({
      type: 'invitation.received',
      category: 'organization',
      defaults: { inApp: false, email: true },
      mandatory: true,
      titleKey: 'web.notifications.types.invitation.received.title',
    })
  })
})

describe('sensitive email data in the outbox', () => {
  test('packs the key version, IV, tag and ciphertext into one value and back; refuses anything else', () => {
    const v = { keyVersion: 7, iv: new Uint8Array(12).fill(1), tag: new Uint8Array(16).fill(2), ciphertext: new Uint8Array([9, 8, 7]) }
    const packed = packEncrypted(v)
    expect(packed[0]).toBe(1)
    expect(unpackEncrypted(packed)).toEqual(v)
    expect(() => unpackEncrypted(new Uint8Array(10))).toThrow('not an encrypted email value')
    expect(() => packEncrypted({ ...v, iv: new Uint8Array(8) })).toThrow('unexpected IV or tag length')
  })
})
