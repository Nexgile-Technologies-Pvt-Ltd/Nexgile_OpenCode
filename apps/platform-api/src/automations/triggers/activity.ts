/**
 * SAG-04's project event triggers (step 4): SPC-01's specs activity reaches automations through one subscriber,
 * `onSpecsActivity('automations', AUTOMATION_ACTIVITY_VERBS, …)`, so a rolled-back change starts nothing and a failing
 * automation never undoes the change.
 *
 * The subscriber's job (`specs.activity.automations`) finds the project's automations that are on and whose trigger
 * matches the event, and enqueues one `automations.event` job per automation (key `automation-event:<id>:<activityId>`,
 * so a handler that runs twice starts one run per automation). A document edit instead notes the edit in
 * `automation_debounce` and enqueues `automations.debounce` at the end of the quiet period.
 *
 * | Trigger                | Activity verbs                                                                     | Filters                         |
 * |------------------------|------------------------------------------------------------------------------------|---------------------------------|
 * | `document_created`     | `specs.spec.created` (its starter documents), `specs.project_document.created`, `specs.design_document.created` | `kinds` |
 * | `document_edited`      | `specs.document.changed` (each saved revision)                                     | `kinds`, `quietMinutes`         |
 * | `work_item_created`    | `specs.work_item.created`                                                          | `specId`, `labels` (any, case ignored) |
 * | `work_item_labeled`    | `specs.work_item.created`, `.updated`, `.canceled`, `.restored` with `labelsAdded` (CWK-6) | `labels` (any, `labelWords`), `specId`, `phaseId`, `itemTypes` |
 * | `work_item_status`     | `specs.work_item.updated`, `.canceled`, `.restored` with `statusFrom` and `statusTo` | `from`, `to`                  |
 * | `knowledge_file_added` | `specs.knowledge.file_added` of a project's file, its first version                | none                            |
 * | `knowledge_file_changed` | `specs.knowledge.file_changed`: the text of a later version of a project's file was read (TRC-2) | none             |
 * | `feedback_created`     | `specs.feedback.created`                                                           | `themeId`                       |
 * | `test_case_created`    | `specs.test_case.created` (TST-1)                                                  | none                            |
 * | `test_case_edited`     | `specs.test_case.updated` (each saved change, also one of a bulk change)           | `quietMinutes`                  |
 * | `test_run_completed`   | `specs.test_run.completed` (TST-3: the run ended)                                  | none                            |
 * | `bug_reported`         | `specs.test_bug.created` (TST-5: filed with a result, from an execution or a run, or on its own) | none   |
 * | `review_requested`     | `specs.phase.review_requested` (each request, whomever it asks)                    | `phases`                        |
 * | `phase_approved`       | `specs.phase.approved` (its last approval; not each one on the way)                | `phases`                        |
 * | `phase_reopened`       | `specs.phase.reopened` (an approved phase is open again)                           | `phases`                        |
 * | `release_frozen`       | `specs.release.frozen` (each project's own release, also one of a programme's)     | none                            |
 *
 * An approval trigger's summary names the phase, its spec and its document, which is what an agent works on and a link
 * leads to; the release trigger's names the release and what it was frozen with.
 *
 * TST-6: a Tests trigger's summary names its object by id and key, never by title: the case (`caseId`, `case` TC-n,
 * `caseNumber`), the run (`testRunId` and the result counts at its end; a run has no number) or the bug (`bugId`, `bug`
 * BUG-n, `bugNumber`, and where it was found: `testRunId`, `executionId`, `caseId`). `runId` is left to the automation
 * run's own id, which a webhook's `{{event.runId}}` names. A case's edits wait for the quiet period as a document's do,
 * in `automation_case_debounce`; a case deleted meanwhile starts nothing.
 *
 * AUTO-3: an automation has one to five triggers. It matches an event when any of its triggers of the event's type does,
 * and one event starts one run however many of them match (the job's key names the automation and the activity row);
 * the run's summary names the first that matched (`triggerIndex`). The quiet period of an edit is the shortest among
 * the `document_edited` triggers that match it. A quiet period whose edits a creation run of the same document already
 * saw (the automation also has a `document_created` trigger, and that run began after the last edit) starts no second
 * run: creating a document and its first save make one run, not two.
 *
 * CWK-6: a label trigger of an automation that builds the item (`buildsLabeledItems`) starts no run by itself: `labelAsked`
 * (label-starts/) looks who put the label on, what the item lacks and what the limits leave, and starts it then, or later.
 * An event that takes such a label off withdraws what still waits.
 *
 * A trigger whose module is not deployed simply never fires. The loop guard is the run's (`startRun`,
 * `loopGuardTrips`): an event whose `sourceRef` names the automation, or a chain 3 deep, gives a `skipped` run
 * `loop_guard`. Such an edit skips the quiet period, so the skip shows at once; any other edit keeps its chain depth in
 * `automation_debounce` (the deepest since the last run), so a chain cannot restart at 0 through a quiet period.
 * Work an automation's run did carries no depth of its own, so `eventOrigin` works it out (M3): SAG-01's agent jobs
 * record `automation:<id>` (one more than that automation's deepest run of the last day that did work), HND-02's
 * threads `cloud-run:<id>` (the automation run that started the cloud run, its automation and depth plus one).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { AUTOMATION_PHASES, buildsLabeledItems, documentKindsOf, testBugKey, testCaseKey, type AutomationAction, type AutomationTrigger, type AutomationTriggerType } from '@nexgile/platform-client'
import type { SpecsActivityEntry } from '../../specs/activity.ts'
import { startingLabels } from '../label-starts/checks.ts'
import { labelAsked, labelsTakenOff } from '../label-starts/service.ts'
import { labelNames } from '../label-starts/store.ts'
import { loopGuardTrips } from '../rules.ts'
import { startRun, type AutomationsEnv } from '../service.ts'
import { readAutomation, recentChainDepth, runOfCloudRun } from '../store.ts'
import { DEBOUNCE_MIN_GAP_MS, enqueueDebounce, enqueueDebounceAfterRun, enqueueEvent } from './queue.ts'
import {
  begunBySwitch,
  automationsForEvent,
  creationRunSince,
  documentFacts,
  feedbackThemeOf,
  markDebounceRun,
  noteEdit,
  readDebounce,
  readEventActivity,
  specDocumentKinds,
  testCaseFacts,
  workItemFacts,
  type DebounceSubject,
  type EventActivity,
} from './store.ts'

export const AUTOMATIONS_ACTIVITY_SUBSCRIBER = 'automations'

/** The activity verbs each event trigger reads. */
export const AUTOMATION_ACTIVITY_EVENTS: Readonly<Record<string, AutomationTriggerType | readonly AutomationTriggerType[]>> = {
  'specs.spec.created': 'document_created',
  'specs.project_document.created': 'document_created',
  'specs.design_document.created': 'document_created',
  'specs.document.changed': 'document_edited',
  // CWK-6: each of them may have put a label on too
  'specs.work_item.created': ['work_item_created', 'work_item_labeled'],
  'specs.work_item.updated': ['work_item_status', 'work_item_labeled'],
  'specs.work_item.canceled': ['work_item_status', 'work_item_labeled'],
  'specs.work_item.restored': ['work_item_status', 'work_item_labeled'],
  'specs.knowledge.file_added': 'knowledge_file_added',
  'specs.knowledge.file_changed': 'knowledge_file_changed',
  'specs.feedback.created': 'feedback_created',
  'specs.test_case.created': 'test_case_created',
  'specs.test_case.updated': 'test_case_edited',
  'specs.test_run.completed': 'test_run_completed',
  'specs.test_bug.created': 'bug_reported',
  'specs.phase.review_requested': 'review_requested',
  'specs.phase.approved': 'phase_approved',
  'specs.phase.reopened': 'phase_reopened',
  'specs.release.frozen': 'release_frozen',
}
export const AUTOMATION_ACTIVITY_VERBS = Object.keys(AUTOMATION_ACTIVITY_EVENTS)
const typesOf = (verb: string): readonly AutomationTriggerType[] => [AUTOMATION_ACTIVITY_EVENTS[verb] ?? []].flat()

type Facts = Pick<EventActivity, 'verb' | 'objectType' | 'objectId' | 'data'>

const stringsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)

/** The document kinds an event is about (one for a document, a spec's starter documents for a new spec). */
async function eventDocumentKinds(tx: OrgTx, e: Facts): Promise<string[]> {
  if (e.verb === 'specs.spec.created') return specDocumentKinds(tx, e.objectId)
  if (e.verb === 'specs.design_document.created') return ['system_design']
  if (e.verb === 'specs.project_document.created') {
    const kind = str(e.data.kind)
    if (kind) return [kind]
  }
  const doc = await documentFacts(tx, e.objectId)
  return doc ? [doc.kind] : []
}

/** Whether `trigger` fires `action` for the event (its type is the event's; this checks its filters). */
export async function triggerMatches(tx: OrgTx, trigger: AutomationTrigger, action: AutomationAction, e: Facts): Promise<boolean> {
  switch (trigger.type) {
    case 'document_created':
    case 'document_edited': {
      // every kind is each kind the trigger offers: a skill, a note or an API contract is none of them. An agent job
      // on the document that fired it leaves out those it cannot work on
      const wanted = documentKindsOf(trigger, action) as readonly string[]
      return (await eventDocumentKinds(tx, e)).some((k) => wanted.includes(k))
    }
    case 'work_item_created': {
      if (!trigger.specId && !trigger.labels?.length) return true
      const item = await workItemFacts(tx, e.objectId)
      if (!item) return false
      if (trigger.specId && item.specId !== trigger.specId) return false
      if (trigger.labels?.length && !trigger.labels.some((l) => item.labels.includes(l.toLowerCase()))) return false
      return true
    }
    case 'work_item_labeled': {
      const added = stringsOf(e.data.labelsAdded)
      if (added.length === 0 || startingLabels(trigger, await labelNames(tx, added)).length === 0) return false
      if (!trigger.specId && !trigger.phaseId && !trigger.itemTypes) return true
      const item = await workItemFacts(tx, e.objectId)
      return item !== null && (!trigger.specId || item.specId === trigger.specId) && (!trigger.phaseId || item.phaseId === trigger.phaseId) && (!trigger.itemTypes || (trigger.itemTypes as readonly string[]).includes(item.type))
    }
    case 'work_item_status': {
      const to = str(e.data.statusTo)
      const from = str(e.data.statusFrom)
      if (!to || !from) return false
      if (!(trigger.to as readonly string[]).includes(to)) return false
      return !trigger.from || (trigger.from as readonly string[]).includes(from)
    }
    case 'knowledge_file_added':
      // a project's file or note, its first version (a new version of a file is not a new file)
      return e.data.version === 1
    case 'feedback_created': {
      if (!trigger.themeId) return true
      return (await feedbackThemeOf(tx, e.objectId)) === trigger.themeId
    }
    case 'review_requested':
    case 'phase_approved':
    case 'phase_reopened':
      return !trigger.phases?.length || (trigger.phases as readonly string[]).includes(String(e.data.phase))
    // no filters: TRC-2's changed file, TST-6's, and a release
    case 'release_frozen':
    case 'knowledge_file_changed':
    case 'test_case_created':
    case 'test_case_edited':
    case 'test_run_completed':
    case 'bug_reported':
      return true
    default:
      return false
  }
}

/**
 * AUTO-3: the indexes of an automation's triggers that fire for the event (of one of its types, whose filters it meets), in
 * the automation's order.
 */
export async function matchingTriggers(tx: OrgTx, automation: { triggers: readonly AutomationTrigger[]; action: AutomationAction }, types: readonly AutomationTriggerType[], e: Facts): Promise<number[]> {
  const out: number[] = []
  for (const [i, t] of automation.triggers.entries()) {
    if (types.includes(t.type) && (await triggerMatches(tx, t, automation.action, e))) out.push(i)
  }
  return out
}

/** The shortest quiet period among an automation's edit triggers (`document_edited`, `test_case_edited`) at `indexes`. */
function quietMinutesOf(triggers: readonly AutomationTrigger[], indexes: readonly number[]): number {
  let quiet = Number.POSITIVE_INFINITY
  for (const i of indexes) {
    const t = triggers[i]
    if (t?.type === 'document_edited' || t?.type === 'test_case_edited') quiet = Math.min(quiet, t.quietMinutes)
  }
  return Number.isFinite(quiet) ? quiet : 0
}

/** How far back an automation's runs count for the depth of its agent jobs' work. */
const ORIGIN_WINDOW_MS = 86_400_000

/**
 * Where the work behind an event came from, for the loop guard: the automation it names (`automation:<id>`) and its
 * chain depth. An agent job of automation X records `automation:X` without a depth: its work is one deeper than X's
 * deepest run of the last day that did work. A cloud run's thread records `cloud-run:<id>`: when an automation run
 * started that cloud run, the event is that automation's, one deeper than the run. Never shallower than the event says.
 */
export async function eventOrigin(tx: OrgTx, e: { sourceRef?: string | null; chainDepth: number; at: Date | string }): Promise<{ sourceRef: string | null; chainDepth: number }> {
  const ref = e.sourceRef ?? null
  if (ref?.startsWith('automation:')) {
    const deepest = await recentChainDepth(tx, ref.slice('automation:'.length), new Date(new Date(e.at).getTime() - ORIGIN_WINDOW_MS))
    return { sourceRef: ref, chainDepth: Math.max(e.chainDepth, (deepest ?? 0) + 1) }
  }
  if (ref?.startsWith('cloud-run:')) {
    const run = await runOfCloudRun(tx, ref.slice('cloud-run:'.length))
    if (run) return { sourceRef: `automation:${run.automationId}`, chainDepth: Math.max(e.chainDepth, run.chainDepth + 1) }
  }
  return { sourceRef: ref, chainDepth: e.chainDepth }
}

/** What an edit event's quiet period is about: the document a `document_edited` trigger reads, the case a `test_case_edited` one does. */
function editedSubject(type: AutomationTriggerType, e: Facts): DebounceSubject | null {
  if (type === 'document_edited' && e.objectType === 'spec_document') return { kind: 'document', id: e.objectId }
  if (type === 'test_case_edited' && e.objectType === 'test_case') return { kind: 'test_case', id: e.objectId }
  return null
}

/** The edit trigger a quiet period's subject belongs to. */
const editTypeOf = (subject: DebounceSubject): AutomationTriggerType => (subject.kind === 'test_case' ? 'test_case_edited' : 'document_edited')

/** The facts of an edit of the subject, for `matchingTriggers` when its quiet period ends. */
const editFacts = (subject: DebounceSubject): Facts =>
  subject.kind === 'test_case'
    ? { verb: 'specs.test_case.updated', objectType: 'test_case', objectId: subject.id, data: {} }
    : { verb: 'specs.document.changed', objectType: 'spec_document', objectId: subject.id, data: {} }

/**
 * The subscriber's handler: enqueue the runs one activity row starts (an `automations.event` job per matching
 * automation, or the quiet period of a document edit). Idempotent. Returns how many automations it matched.
 */
export async function onAutomationActivity(db: Db, entry: SpecsActivityEntry): Promise<number> {
  const types = typesOf(entry.verb)
  if (types.length === 0) return 0
  return db.withOrg(
    entry.orgId,
    async (tx) => {
      let matched = 0
      let origin: { sourceRef: string | null; chainDepth: number } | null = null
      // CWK-6: before what the event starts: the label may have been taken off here and put on again there
      const removed = stringsOf(entry.data.labelsRemoved)
      if (removed.length > 0) await labelsTakenOff(tx, entry.objectId, removed, new Date(entry.at))
      for (const automation of await automationsForEvent(tx, entry.projectId, types)) {
        const matches = await matchingTriggers(tx, automation, types, entry)
        if (matches.length === 0) continue
        matched++
        origin ??= await eventOrigin(tx, entry)
        const subject = types.map((type) => editedSubject(type, entry)).find((s) => s !== null) ?? null
        // An edit the loop guard refuses (the automation's own, or a chain at its depth) goes straight to the event
        // job, whose run the guard skips and shows; any other edit waits for the quiet period, keeping its depth.
        const guarded = loopGuardTrips(automation.id, origin)
        if (subject && !guarded) {
          const at = new Date(entry.at)
          await noteEdit(tx, automation.id, subject, at, origin.chainDepth)
          await enqueueDebounce(tx, automation.id, subject, new Date(at.getTime() + quietMinutesOf(automation.triggers, matches) * 60_000))
        } else {
          await enqueueEvent(tx, automation.id, entry.id)
        }
      }
      return matched
    },
    { name: 'automations.activity' },
  )
}

type Summary = Record<string, string | number | boolean | null>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null)
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)

/** A key's number (`TC-12` → 12), or null. */
const numberOfKey = (key: unknown, prefix: string): number | null => {
  const m = typeof key === 'string' ? new RegExp(`^${prefix}-([1-9][0-9]{0,8})$`).exec(key) : null
  return m ? Number(m[1]) : null
}

/** A test case's ids for a summary: its id, key and number. */
export const caseSummary = (caseId: string, number: number): Summary => ({ caseId, case: testCaseKey(number), caseNumber: number })

/**
 * TST-6: what a Tests event adds to its run's summary (ids, keys, numbers and counts; never a title or text). A
 * test run's id is `testRunId`: `runId` is the automation run's own (a webhook's `{{event.runId}}`).
 */
export function testsSummary(e: Pick<EventActivity, 'verb' | 'objectId' | 'data'>): Summary {
  const d = e.data
  if (e.verb === 'specs.test_case.created' || e.verb === 'specs.test_case.updated') {
    const n = numberOfKey(d.case, 'TC')
    return n === null ? { caseId: e.objectId } : caseSummary(e.objectId, n)
  }
  if (e.verb === 'specs.test_run.completed') {
    const out: Summary = { testRunId: e.objectId }
    for (const k of ['untested', 'pass', 'fail', 'blocked', 'skipped', 'invalid'] as const) if (count(d[k]) !== null) out[k] = count(d[k])
    return out
  }
  if (e.verb === 'specs.test_bug.created') {
    const n = numberOfKey(d.bug, 'BUG')
    return {
      bugId: e.objectId,
      ...(n === null ? {} : { bug: testBugKey(n), bugNumber: n }),
      ...(uuid(d.runId) ? { testRunId: uuid(d.runId) } : {}),
      ...(uuid(d.executionId) ? { executionId: uuid(d.executionId) } : {}),
      ...(uuid(d.caseId) ? { caseId: uuid(d.caseId) } : {}),
    }
  }
  return {}
}

/**
 * AUTO-3: the summary's `triggerIndex`, which trigger fired, for an automation with several (with one, it is that one:
 * the summary stays as it was before AUTO-3).
 */
export const firedIndex = (triggers: readonly AutomationTrigger[], index: number): { triggerIndex?: number } => (triggers.length > 1 ? { triggerIndex: index } : {})

/** What a run fired by an activity row records: the trigger, the verb and ids, a status change's statuses; never content. */
function eventSummary(type: AutomationTriggerType, fired: { triggerIndex?: number }, e: EventActivity): Summary {
  return {
    type,
    ...fired,
    activityId: e.id,
    verb: e.verb,
    objectType: e.objectType,
    objectId: e.objectId,
    ...(str(e.data.statusFrom) ? { statusFrom: str(e.data.statusFrom) } : {}),
    ...(str(e.data.statusTo) ? { statusTo: str(e.data.statusTo) } : {}),
    ...testsSummary(e),
    ...feedbackSummary(e),
    ...approvalSummary(e),
  }
}

/** What an approval or a release adds to its run's summary: the phase with its spec and document, or the release's counts. */
export function approvalSummary(e: Pick<EventActivity, 'verb' | 'objectId' | 'documentId' | 'data'>): Summary {
  const d = e.data
  if (e.verb === 'specs.release.frozen') {
    const out: Summary = { releaseId: e.objectId }
    for (const k of ['documents', 'openPoints', 'unapprovedPhases'] as const) if (count(d[k]) !== null) out[k] = count(d[k])
    return out
  }
  if (!e.verb.startsWith('specs.phase.')) return {}
  return {
    phase: (AUTOMATION_PHASES as readonly unknown[]).includes(d.phase) ? (d.phase as string) : null,
    specId: uuid(d.specId),
    ...(uuid(e.documentId) ? { documentId: uuid(e.documentId) } : {}),
    // the version that was approved, which stays as it is
    ...(uuid(d.versionId) ? { versionId: uuid(d.versionId) } : {}),
  }
}

/**
 * FB-3: what a new feedback item adds to its run's summary: its key (`feedback` FB-n, what `get_feedback_item` and
 * `triage_feedback` take). An event recorded before FB-3 has no number, and adds nothing.
 */
export function feedbackSummary(e: Pick<EventActivity, 'verb' | 'data'>): Summary {
  if (e.verb !== 'specs.feedback.created') return {}
  const n = count(e.data.number)
  return n !== null && n >= 1 ? { feedback: `FB-${n}` } : {}
}

/** `automations.event`: one run of an automation for one activity row. */
export async function runEventJob(env: AutomationsEnv, db: Db, orgId: string, payload: { automationId: string; activityId: string }): Promise<'started' | 'gone'> {
  return db.withOrg(
    orgId,
    async (tx) => {
      const automation = await readAutomation(tx, payload.automationId, { forUpdate: true })
      const activity = await readEventActivity(tx, payload.activityId)
      const types = activity ? typesOf(activity.verb) : []
      if (!automation || !activity || types.length === 0) return 'gone'
      // the first trigger that matches now; one of the event's type when the filters changed since (it matched then). A label
      // that starts nothing now does not
      const index = (await matchingTriggers(tx, automation, types, activity))[0] ?? automation.triggers.findIndex((t) => t.type !== 'work_item_labeled' && types.includes(t.type))
      const fired = automation.triggers[index]
      if (!fired) return 'gone'
      if (fired.type === 'work_item_labeled' && buildsLabeledItems(automation)) return (await labelAsked(tx, env, automation, activity)) === 'asked' ? 'started' : 'gone'
      if (fired.type === 'feedback_created' && (await begunBySwitch(tx, automation.id, { objectId: activity.objectId }))) return 'gone'
      const origin = await eventOrigin(tx, activity)
      await startRun(tx, env, automation, { summary: eventSummary(fired.type, firedIndex(automation.triggers, index), activity), chainDepth: origin.chainDepth, sourceRef: origin.sourceRef })
      return 'started'
    },
    { name: 'automations.event' },
  )
}

/**
 * `automations.debounce`: the quiet period of a document's edits, or (TST-6) a test case's, ended. Runs when the last
 * edit is at least `quietMinutes` old and the last run for this document or case an hour ago or more; inside that
 * hour, it enqueues one job at the hour's end, so an edit made soon after a run is not lost. While the quiet period
 * goes on (a later edit), it does nothing: the later edit has its own job. The run keeps the deepest chain among the
 * edits (the loop guard). A case deleted meanwhile starts nothing.
 */
export async function runDebounceJob(
  env: AutomationsEnv,
  db: Db,
  orgId: string,
  payload: { automationId: string; subject: DebounceSubject },
): Promise<'started' | 'waiting' | 'later' | 'gone'> {
  const { subject } = payload
  return db.withOrg(
    orgId,
    async (tx) => {
      const automation = await readAutomation(tx, payload.automationId, { forUpdate: true })
      const debounce = await readDebounce(tx, payload.automationId, subject)
      if (!automation || !debounce) return 'gone'
      const matches = await matchingTriggers(tx, automation, [editTypeOf(subject)], editFacts(subject))
      if (matches.length === 0) return 'gone'
      const now = env.now()
      const quietUntil = debounce.lastEditAt.getTime() + quietMinutesOf(automation.triggers, matches) * 60_000
      if (quietUntil > now) return 'waiting'
      if (debounce.lastRunAt && debounce.lastRunAt.getTime() >= debounce.lastEditAt.getTime()) return 'gone'
      // AUTO-3: a creation run of this document or case that began after the last edit saw these edits already
      const created = await creationRunSince(tx, automation, subject, debounce.lastEditAt)
      if (created) {
        await markDebounceRun(tx, automation.id, subject, created)
        return 'gone'
      }
      if (debounce.lastRunAt && now - debounce.lastRunAt.getTime() < DEBOUNCE_MIN_GAP_MS) {
        await enqueueDebounceAfterRun(tx, automation.id, subject, debounce.lastRunAt)
        return 'later'
      }
      const fired = firedIndex(automation.triggers, matches[0] ?? 0)
      let summary: Summary
      if (subject.kind === 'test_case') {
        const facts = await testCaseFacts(tx, subject.id)
        if (!facts || facts.deleted) return 'gone'
        summary = { type: 'test_case_edited', ...fired, objectType: 'test_case', objectId: subject.id, ...caseSummary(subject.id, facts.number), lastEditAt: debounce.lastEditAt.toISOString() }
      } else {
        summary = { type: 'document_edited', ...fired, documentId: subject.id, lastEditAt: debounce.lastEditAt.toISOString() }
      }
      await markDebounceRun(tx, automation.id, subject, new Date(now))
      await startRun(tx, env, automation, { summary, chainDepth: debounce.chainDepth })
      return 'started'
    },
    { name: 'automations.debounce' },
  )
}
