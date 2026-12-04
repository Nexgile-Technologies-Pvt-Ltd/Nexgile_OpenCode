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
 * | `work_item_status`     | `specs.work_item.updated`, `.canceled`, `.restored` with `statusFrom` and `statusTo` | `from`, `to`                  |
 * | `knowledge_file_added` | `specs.knowledge.file_added` of a project's file, its first version                | none                            |
 * | `feedback_created`     | `specs.feedback.created`                                                           | `themeId`                       |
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
import type { AutomationTrigger, AutomationTriggerType } from '@nexgile/platform-client'
import type { SpecsActivityEntry } from '../../specs/activity.ts'
import { loopGuardTrips } from '../rules.ts'
import { startRun, type AutomationsEnv } from '../service.ts'
import { readAutomation, recentChainDepth, runOfCloudRun, type AutomationRow } from '../store.ts'
import { DEBOUNCE_MIN_GAP_MS, enqueueDebounce, enqueueDebounceAfterRun, enqueueEvent } from './queue.ts'
import {
  automationsForEvent,
  documentFacts,
  feedbackThemeOf,
  markDebounceRun,
  noteEdit,
  readDebounce,
  readEventActivity,
  specDocumentKinds,
  workItemFacts,
  type EventActivity,
} from './store.ts'

export const AUTOMATIONS_ACTIVITY_SUBSCRIBER = 'automations'

/** The activity verbs each event trigger reads. */
export const AUTOMATION_ACTIVITY_EVENTS: Readonly<Record<string, AutomationTriggerType>> = {
  'specs.spec.created': 'document_created',
  'specs.project_document.created': 'document_created',
  'specs.design_document.created': 'document_created',
  'specs.document.changed': 'document_edited',
  'specs.work_item.created': 'work_item_created',
  'specs.work_item.updated': 'work_item_status',
  'specs.work_item.canceled': 'work_item_status',
  'specs.work_item.restored': 'work_item_status',
  'specs.knowledge.file_added': 'knowledge_file_added',
  'specs.feedback.created': 'feedback_created',
}
export const AUTOMATION_ACTIVITY_VERBS = Object.keys(AUTOMATION_ACTIVITY_EVENTS)

type Facts = Pick<EventActivity, 'verb' | 'objectType' | 'objectId' | 'data'>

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

/** Whether `trigger` fires for the event (its type is the event's; this checks its filters). */
export async function triggerMatches(tx: OrgTx, trigger: AutomationTrigger, e: Facts): Promise<boolean> {
  switch (trigger.type) {
    case 'document_created':
    case 'document_edited': {
      if (!trigger.kinds) return true
      const kinds = await eventDocumentKinds(tx, e)
      return kinds.some((k) => (trigger.kinds as readonly string[]).includes(k))
    }
    case 'work_item_created': {
      if (!trigger.specId && !trigger.labels?.length) return true
      const item = await workItemFacts(tx, e.objectId)
      if (!item) return false
      if (trigger.specId && item.specId !== trigger.specId) return false
      if (trigger.labels?.length && !trigger.labels.some((l) => item.labels.includes(l.toLowerCase()))) return false
      return true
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
    default:
      return false
  }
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

/** The document an edit event is about. */
const editedDocument = (e: Facts): string | null => (e.objectType === 'spec_document' ? e.objectId : null)

/**
 * The subscriber's handler: enqueue the runs one activity row starts (an `automations.event` job per matching
 * automation, or the quiet period of a document edit). Idempotent. Returns how many automations it matched.
 */
export async function onAutomationActivity(db: Db, entry: SpecsActivityEntry): Promise<number> {
  const type = AUTOMATION_ACTIVITY_EVENTS[entry.verb]
  if (!type) return 0
  return db.withOrg(
    entry.orgId,
    async (tx) => {
      let matched = 0
      let origin: { sourceRef: string | null; chainDepth: number } | null = null
      for (const automation of await automationsForEvent(tx, entry.projectId, [type])) {
        if (!(await triggerMatches(tx, automation.trigger, entry))) continue
        matched++
        origin ??= await eventOrigin(tx, entry)
        const documentId = automation.trigger.type === 'document_edited' ? editedDocument(entry) : null
        // An edit the loop guard refuses (the automation's own, or a chain at its depth) goes straight to the event
        // job, whose run the guard skips and shows; any other edit waits for the quiet period, keeping its depth.
        const guarded = loopGuardTrips(automation.id, origin)
        if (automation.trigger.type === 'document_edited' && documentId && !guarded) {
          const at = new Date(entry.at)
          await noteEdit(tx, automation.id, documentId, at, origin.chainDepth)
          await enqueueDebounce(tx, automation.id, documentId, new Date(at.getTime() + automation.trigger.quietMinutes * 60_000))
        } else {
          await enqueueEvent(tx, automation.id, entry.id)
        }
      }
      return matched
    },
    { name: 'automations.activity' },
  )
}

/** What a run fired by an activity row records: the verb and ids, a status change's statuses; never content. */
function eventSummary(automation: AutomationRow, e: EventActivity): Record<string, string | number | boolean | null> {
  return {
    type: automation.trigger.type,
    activityId: e.id,
    verb: e.verb,
    objectType: e.objectType,
    objectId: e.objectId,
    ...(str(e.data.statusFrom) ? { statusFrom: str(e.data.statusFrom) } : {}),
    ...(str(e.data.statusTo) ? { statusTo: str(e.data.statusTo) } : {}),
  }
}

/** `automations.event`: one run of an automation for one activity row. */
export async function runEventJob(env: AutomationsEnv, db: Db, orgId: string, payload: { automationId: string; activityId: string }): Promise<'started' | 'gone'> {
  return db.withOrg(
    orgId,
    async (tx) => {
      const automation = await readAutomation(tx, payload.automationId, { forUpdate: true })
      const activity = await readEventActivity(tx, payload.activityId)
      if (!automation || !activity) return 'gone'
      const origin = await eventOrigin(tx, activity)
      await startRun(tx, env, automation, { summary: eventSummary(automation, activity), chainDepth: origin.chainDepth, sourceRef: origin.sourceRef })
      return 'started'
    },
    { name: 'automations.event' },
  )
}

/**
 * `automations.debounce`: the quiet period of a document's edits ended. Runs when the last edit is at least
 * `quietMinutes` old and the last run for this document an hour ago or more; inside that hour, it enqueues one job at
 * the hour's end, so an edit made soon after a run is not lost. While the quiet period goes on (a later edit), it does
 * nothing: the later edit has its own job. The run keeps the deepest chain among the edits (the loop guard).
 */
export async function runDebounceJob(
  env: AutomationsEnv,
  db: Db,
  orgId: string,
  payload: { automationId: string; documentId: string },
): Promise<'started' | 'waiting' | 'later' | 'gone'> {
  return db.withOrg(
    orgId,
    async (tx) => {
      const automation = await readAutomation(tx, payload.automationId, { forUpdate: true })
      const debounce = await readDebounce(tx, payload.automationId, payload.documentId)
      if (!automation || !debounce || automation.trigger.type !== 'document_edited') return 'gone'
      const now = env.now()
      const quietUntil = debounce.lastEditAt.getTime() + automation.trigger.quietMinutes * 60_000
      if (quietUntil > now) return 'waiting'
      if (debounce.lastRunAt && debounce.lastRunAt.getTime() >= debounce.lastEditAt.getTime()) return 'gone'
      if (debounce.lastRunAt && now - debounce.lastRunAt.getTime() < DEBOUNCE_MIN_GAP_MS) {
        await enqueueDebounceAfterRun(tx, automation.id, payload.documentId, debounce.lastRunAt)
        return 'later'
      }
      await markDebounceRun(tx, automation.id, payload.documentId, new Date(now))
      await startRun(tx, env, automation, {
        summary: { type: 'document_edited', documentId: payload.documentId, lastEditAt: debounce.lastEditAt.toISOString() },
        chainDepth: debounce.chainDepth,
      })
      return 'started'
    },
    { name: 'automations.debounce' },
  )
}
