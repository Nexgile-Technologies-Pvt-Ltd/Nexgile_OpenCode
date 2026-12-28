/**
 * AUTO-3 without a browser: an automation's several triggers in the editor's draft (the body it sends, the problems it
 * names, the trigger a person adds), in words on the list and the run page, the Test section's records in words and
 * its failures; with TST-6's Tests triggers among them.
 */
import { describe, expect, test } from 'bun:test'
import { AUTOMATION_LIMITS, AUTOMATION_TEST_RECORD_TYPES, PlatformApiError, testRecordTypeOf, type Automation, type AutomationRun, type AutomationTrigger } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AutomationForm, type AutomationFormProps } from '../AutomationForm'
import {
  bodyOf,
  draftJobNeeds,
  draftOf,
  fieldKeyParts,
  fieldOfPath,
  firedTriggerNumber,
  firedWords,
  newTriggerDraft,
  TEST_RECORD_TYPE_KEYS,
  TEST_RECORDS_EMPTY_KEYS,
  testProblem,
  testRecordDetail,
  triggerDraftOf,
  triggersOf,
  triggersText,
  type AutomationDraft,
} from '../model'

const ANN = '00000000-0000-4000-8000-0000000000b1'
const SPEC = '00000000-0000-4000-8000-0000000000d1'
const REPO = '00000000-0000-4000-8000-0000000000c1'
const t = (key: string, values?: Record<string, string | number>) => {
  let s = en(key)
  for (const [k, v] of Object.entries(values ?? {})) s = s.replaceAll(`{{${k}}}`, String(v))
  return s
}

const automation = (trigger: AutomationTrigger, triggers?: AutomationTrigger[]): Automation =>
  ({ trigger, ...(triggers ? { triggers } : {}), action: { type: 'agent_job', kind: 'analyze_requirements', specId: SPEC } }) as unknown as Automation

/** A draft with `more` triggers after the first, named and with an agent job on SPEC. */
function draft(first: Partial<AutomationDraft>, ...more: AutomationTrigger[]): AutomationDraft {
  const d = draftOf(null, ANN, 'UTC')
  return { ...d, name: 'Several', jobKind: 'analyze_requirements', jobSpecId: SPEC, ...first, moreTriggers: more.map((m) => triggerDraftOf(m, 'UTC')) }
}

describe('several triggers in the draft', () => {
  test('an automation saved before AUTO-3 reads as its one trigger; one with several reads all of them, in order', () => {
    const doc: AutomationTrigger = { type: 'document_created' }
    expect(triggersOf(automation(doc))).toEqual([doc])
    expect(triggersOf(automation(doc, []))).toEqual([doc])
    const list: AutomationTrigger[] = [doc, { type: 'test_case_edited', quietMinutes: 15 }, { type: 'bug_reported' }]
    expect(triggersOf(automation(doc, list))).toEqual(list)
    const d = draftOf(automation(doc, list), ANN, 'UTC')
    expect([d.triggerType, d.moreTriggers.map((m) => m.triggerType), d.moreTriggers[0]!.quietMinutes]).toEqual(['document_created', ['test_case_edited', 'bug_reported'], '15'])
  })

  test('one trigger sends `trigger`; several send `triggers` in the form order, Tests triggers among them', () => {
    const one = bodyOf(draft({ triggerType: 'document_edited', quietMinutes: '10' }))
    expect(one.ok && [one.body.trigger, one.body.triggers]).toEqual([{ type: 'document_edited', quietMinutes: 10 }, undefined])
    const many = bodyOf(draft({ triggerType: 'document_edited', quietMinutes: '10' }, { type: 'test_case_created' }, { type: 'test_case_edited', quietMinutes: 30 }))
    expect(many.ok && [many.body.trigger, many.body.triggers]).toEqual([
      undefined,
      [{ type: 'document_edited', quietMinutes: 10 }, { type: 'test_case_created' }, { type: 'test_case_edited', quietMinutes: 30 }],
    ])
  })

  test("another trigger's problems are named by its number; the same trigger twice names the second", () => {
    const bad = draft({ triggerType: 'document_edited', quietMinutes: '10' }, { type: 'test_case_edited', quietMinutes: 30 })
    bad.moreTriggers[0]!.quietMinutes = '4'
    expect(bodyOf(bad)).toEqual({ ok: false, fields: ['triggers.1.quietMinutes'] })
    expect(fieldKeyParts('triggers.1.quietMinutes')).toEqual({ index: 1, field: 'quietMinutes' })
    expect(fieldKeyParts('quietMinutes')).toEqual({ index: 0, field: 'quietMinutes' })
    const twice = bodyOf(draft({ triggerType: 'bug_reported' }, { type: 'test_run_completed' }, { type: 'bug_reported' }))
    expect(twice.ok).toBe(false)
    expect(!twice.ok && twice.fields).toContain('triggers.2.triggerType')
    // the server's path of a trigger maps to the same field
    expect(fieldOfPath(['body', 'triggers', '2', 'quietMinutes'])).toBe('triggers.2.quietMinutes')
    expect(fieldOfPath(['body', 'triggers', '1'])).toBe('triggers.1.triggerType')
  })

  test('TST-6: an agent job needs its spec when any of the triggers is a Tests trigger; the document triggers alone do not', () => {
    const noSpec = { jobSpecId: '', triggerType: 'document_edited' as const, quietMinutes: '10' }
    expect(bodyOf(draft(noSpec, { type: 'document_created' })).ok).toBe(true)
    expect(draftJobNeeds(draft(noSpec, { type: 'document_created' }))).toEqual({ spec: false, document: false })
    expect(draftJobNeeds(draft(noSpec, { type: 'bug_reported' })).spec).toBe(true)
    expect(bodyOf(draft(noSpec, { type: 'bug_reported' }))).toEqual({ ok: false, fields: ['jobSpecId'] })
    expect(bodyOf(draft({ ...noSpec, jobSpecId: SPEC }, { type: 'bug_reported' })).ok).toBe(true)
  })

  test('a trigger the person adds is the first type the automation has none of yet; past five, none can be added', () => {
    const d = draft({ triggerType: 'schedule' }, { type: 'once', runAt: '2027-01-01T09:00:00.000Z' })
    expect(newTriggerDraft(d, 'UTC').triggerType).toBe('code_push')
    expect(AUTOMATION_LIMITS.triggers).toBe(5)
  })
})

describe('several triggers in words', () => {
  test('the list names every trigger as alternatives; a run names which of several fired it, if it is still that trigger', () => {
    const triggers: AutomationTrigger[] = [{ type: 'document_created' }, { type: 'bug_reported' }]
    expect(triggersText(triggers, 'en', t)).toBe(`${en('specs.automations.triggerType.documentCreated')} or ${en('specs.automations.triggerType.bugReported')}`)
    expect(triggersText([triggers[0]!], 'en', t)).toBe(en('specs.automations.triggerType.documentCreated'))
    const run = (summary: Record<string, unknown>) => ({ triggerSummary: summary }) as unknown as Pick<AutomationRun, 'triggerSummary'>
    expect(firedTriggerNumber(run({ type: 'bug_reported', triggerIndex: 1 }), triggers)).toBe(2)
    // one trigger, Run now, a trigger changed since, an index out of range: no number
    expect(firedTriggerNumber(run({ type: 'bug_reported', triggerIndex: 0 }), [{ type: 'bug_reported' }])).toBeNull()
    expect(firedTriggerNumber(run({ type: 'manual' }), triggers)).toBeNull()
    expect(firedTriggerNumber(run({ type: 'test_run_completed', triggerIndex: 1 }), triggers)).toBeNull()
    expect(firedTriggerNumber(run({ type: 'bug_reported', triggerIndex: 7 }), triggers)).toBeNull()
    expect(firedTriggerNumber(run({ type: 'bug_reported', triggerIndex: '1' }), triggers)).toBeNull()
  })
})

describe('Test on a real record', () => {
  test('every trigger has its record type (TST-6: a test case, a test run, a bug); a schedule and a once time have none', () => {
    expect(testRecordTypeOf({ type: 'test_case_created' })).toBe('test_case')
    expect(testRecordTypeOf({ type: 'test_case_edited' })).toBe('test_case')
    expect(testRecordTypeOf({ type: 'test_run_completed' })).toBe('test_run')
    expect(testRecordTypeOf({ type: 'bug_reported' })).toBe('test_bug')
    expect(testRecordTypeOf({ type: 'schedule' })).toBeNull()
    expect(testRecordTypeOf({ type: 'once' })).toBeNull()
    for (const type of AUTOMATION_TEST_RECORD_TYPES) {
      expect([type, en(TEST_RECORD_TYPE_KEYS[type]).length > 0, en(TEST_RECORDS_EMPTY_KEYS[type]).length > 0]).toEqual([type, true, true])
    }
  })

  test("a record's second line: its kind or status in words and its context; a code the app does not know shows as it is", () => {
    const tr = (key: string) => en(key)
    expect(testRecordDetail({ kind: 'active', context: null }, 'test_case', tr)).toBe(en('specs.tests.status.active'))
    expect(testRecordDetail({ kind: 'unresolved', context: null }, 'test_bug', tr)).toBe(en('specs.tests.bugs.status.unresolved'))
    expect(testRecordDetail({ kind: 'completed', context: 'Staging' }, 'test_run', tr)).toBe('Staging')
    expect(testRecordDetail({ kind: 'someday', context: null }, 'test_case', tr)).toBe('someday')
    expect(testRecordDetail({ kind: null, context: null }, 'test_bug', tr)).toBe('')
  })

  test('a Test run says who ran it on what; a failed Test says why, the record gone or not fitting asks for another', () => {
    const person = { userId: ANN, name: 'Ann Editor', email: null }
    const words = firedWords({ triggerSummary: { type: 'bug_reported', test: true, bug: 'BUG-3' }, requestedBy: person } as never, 'en', (k) => en(k), 'Deleted')
    expect(t(words.key, words.values)).toBe(t('specs.automations.run.firedTest', { person: 'Ann Editor', record: en('specs.automations.test.recordType.testBug') }))
    const none = firedWords({ triggerSummary: { type: 'schedule', test: true }, requestedBy: null } as never, 'en', (k) => en(k), 'Deleted')
    expect(t(none.key, none.values)).toBe(t('specs.automations.run.firedTestNoRecord', { person: 'Deleted' }))
    const err = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })
    expect(testProblem(err(404, 'not_found'))).toEqual({ key: 'specs.automations.test.errors.recordGone', recordGone: true })
    expect(testProblem(err(400, 'validation_failed', [{ path: 'body.recordId', message: 'is a test run this trigger does not fire for (it has not ended)' }]))).toEqual({ key: 'specs.automations.test.errors.recordNotFit', recordGone: true })
    // CWK-6: an item that a label could not start either
    expect(testProblem(err(400, 'validation_failed', [{ path: 'body.recordId', message: 'is a work item that cannot be built yet. Nothing says when it is done.' }]))).toEqual({ key: 'specs.automations.test.errors.cannotBuild' })
    expect(testProblem(err(400, 'validation_failed', [{ path: 'body.triggerIndex', message: 'x' }])).key).toBe('specs.automations.test.errors.trigger')
    expect(testProblem(err(403, 'feature_disabled')).key).toBe('specs.automations.errors.featureDisabled')
  })
})

describe('the editor with several triggers', () => {
  const form = (d: AutomationDraft, over: Partial<AutomationFormProps> = {}) => {
    const none = () => undefined
    return render(
      <AutomationForm
        draft={d}
        onChange={none}
        onAddTrigger={none}
        onRemoveTrigger={none}
        fields={[]}
        canManage
        canSetRisky
        runAsName={null}
        members={[{ userId: ANN, name: 'Ann Editor' }]}
        specs={[{ id: SPEC, title: 'Checkout' }]}
        repositories={[{ id: REPO, fullName: 'acme/api' }]}
        busy={false}
        isNew
        onSubmit={none}
        onCancel={none}
        {...over}
      />,
    )
  }

  test("TST-6: another trigger offers the Tests group too, and a case edit there asks for its quiet minutes in a case's words", () => {
    const html = form(draft({ triggerType: 'document_created' }, { type: 'test_case_edited', quietMinutes: 20 }))
    expect(html.match(/<optgroup label="Tests">/g)).toHaveLength(2)
    expect(html).toContain('data-automation-field="triggers.1.quietMinutes"')
    expect(textOf(html)).toContain(en('specs.automations.editor.quietMinutesHintCase'))
    expect(html).toContain('data-automation-trigger="1"')
    expect(textOf(html)).toContain(t('specs.automations.editor.triggerN', { n: 2 }))
  })

  test("TST-6: the job's spec says it is needed when a Tests trigger is among them, not only the first", () => {
    const text = textOf(form(draft({ triggerType: 'document_created', jobSpecId: '' }, { type: 'bug_reported' })))
    expect(text).toContain(en('specs.automations.editor.jobSpecHint'))
    expect(text).toContain(en('specs.automations.editor.jobSpecChoose'))
    const docs = textOf(form(draft({ triggerType: 'document_created', jobSpecId: '' }, { type: 'document_edited', quietMinutes: 10 })))
    expect(docs).not.toContain(en('specs.automations.editor.jobSpecHint'))
  })

  test('a set time that is over says so, also of trigger 2; an empty one says that it is empty', () => {
    const past = '2020-01-01T10:00'
    const first = textOf(form(draft({ triggerType: 'once', runAt: past }), { fields: ['runAt'] }))
    expect(first).toContain(en('specs.automations.editor.runAtPast'))
    const second = draft({ triggerType: 'document_created' }, { type: 'once', runAt: new Date(past).toISOString() })
    expect(textOf(form(second, { fields: ['triggers.1.runAt'] }))).toContain(en('specs.automations.editor.runAtPast'))
    const empty = textOf(form(draft({ triggerType: 'once', runAt: '' }), { fields: ['runAt'] }))
    expect(empty).toContain(en('specs.automations.editor.empty'))
    expect(empty).not.toContain(en('specs.automations.editor.runAtPast'))
  })

  test('a problem of trigger 2 is named with its number, under its field; five triggers offer no more', () => {
    const d = draft({ triggerType: 'document_created' }, { type: 'test_case_edited', quietMinutes: 20 })
    const html = form(d, { fields: ['triggers.1.quietMinutes'] })
    expect(textOf(html)).toContain(t('specs.automations.editor.invalidTrigger', { field: en('specs.automations.editor.quietMinutes'), n: 2 }))
    expect(html).toMatch(/aria-invalid="true"[^>]*data-automation-field="triggers.1.quietMinutes"|data-automation-field="triggers.1.quietMinutes"[^>]*aria-invalid="true"/)
    expect(html).toContain('data-automation-add-trigger=""')
    const full = form(draft({ triggerType: 'document_created' }, { type: 'document_edited', quietMinutes: 10 }, { type: 'test_case_created' }, { type: 'test_run_completed' }, { type: 'bug_reported' }))
    expect(full).not.toContain('data-automation-add-trigger=""')
    expect(full).toContain('data-automation-triggers-full=""')
  })
})
