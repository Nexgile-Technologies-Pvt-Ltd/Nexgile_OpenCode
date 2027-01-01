/**
 * CWK-6 (#1920): a label on a work item starts the coding agent on it (docs/specs/automations.md#build-it).
 *
 * An automation that builds the item its label is put on (`buildsLabeledItems`) does not simply start a run for the event, as
 * the others do. Each time somebody puts the label on, `labelAsked` writes one line (`work_item_label_starts`), and then:
 *
 * 1. **Who.** Only a person whose role, or name, the trigger allows, by the web app, the API or a linked account of the tracker.
 *    A program never: an agent would start agents.
 * 2. **What is missing** (checks.ts): everything at once. Nothing is guessed.
 * 3. **A place.** `runLine` starts the lines in their order while no limit is in the way; the others wait and say for what. What
 *    was checked is checked again then, since an item may wait for a day.
 *
 * A refusal is a comment on the item, and the label comes off. While the agent works the item has the label `agent works` in the
 * place of the one that started it; `labelRunEnded` takes that off with the end of the run and looks at the line again. An item
 * whose labels its ticket sets keeps them as they are: they are changed there.
 *
 * Locks, in this order: the automation, the line, the item. An event of the same automation waits for the one before.
 */
import { randomUUID } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { AGENT_WORKS_LABEL, buildsLabeledItems, labelWords, type LabelStart, type LabelStartRefusal, type TrackerConnectionKind } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { isArchived } from '../../specs/authz.ts'
import { readItem, type WorkItemRow } from '../../specs/work-items/records.ts'
import { addComment, setByTicket, updateWorkItem, type WorkItemActor } from '../../specs/work-items/service.ts'
import { startRun, type AutomationsEnv } from '../service.ts'
import { peopleNames, readAutomation, saveAutomation, type AutomationRow, type RunRow } from '../store.ts'
import type { EventActivity } from '../triggers/store.ts'
import { mayStart, mayStartWith, missingOf, startingLabels, waitOf, type LabelTrigger, type Missing } from './checks.ts'
import { enqueueLine, enqueueLineAt, LINE_LOOK_MS, LINE_STILL_MS } from './queue.ts'
import { activeStart, automationsWithLines, insertStart, labelNames, newestStart, saveStart, saveWait, startOfRun, waitingStarts, type LabelStartRow } from './store.ts'
import { refusalComment } from './words.ts'

/** One turn starts at most so many; the next turn goes on. */
const STARTS_AT_ONCE = 20

/** What the module writes on an item as: the automation, for the person it runs as. */
function actorOf(automation: AutomationRow): WorkItemActor | null {
  const userId = automation.runAsUserId ?? automation.updatedBy ?? automation.createdBy
  return userId ? { userId, source: 'automation', sourceRef: `automation:${automation.id}`, sourceDetails: { automationName: automation.name } } : null
}

/** The trigger that a label of the automation belongs to now; null: it starts nothing with it any more. */
function triggerOf(automation: Pick<AutomationRow, 'triggers'>, label: string): { trigger: LabelTrigger; index: number } | null {
  const index = automation.triggers.findIndex((t) => t.type === 'work_item_labeled' && startingLabels(t, [label]).length > 0)
  return index < 0 ? null : { trigger: automation.triggers[index] as LabelTrigger, index }
}

const hasLabel = (item: WorkItemRow, label: string): boolean => item.labels.some((l) => labelWords(l.name) === labelWords(label))

/** Takes `off` off the item and puts `on` on. Says nothing when that cannot be done: the item's page shows the line anyway. */
async function swapLabels(tx: OrgTx, env: AutomationsEnv, automation: AutomationRow, item: WorkItemRow, off: string, on: string | null): Promise<void> {
  const actor = actorOf(automation)
  if (!actor || !env.workItems || setByTicket(item).has('labels')) return
  const left = item.labels.map((l) => l.name).filter((name) => labelWords(name) !== labelWords(off))
  const tries = on && !left.some((name) => labelWords(name) === labelWords(on)) ? [[...left, on], left] : [left]
  for (const labels of tries) {
    if (labels.length === item.labels.length && labels.every((name, i) => name === item.labels[i]!.name)) return
    try {
      await updateWorkItem(tx, env.workItems, actor, item.id, { labels }, { ignoreVersion: true })
      return
    } catch (err) {
      // the project has all the labels it can have: without the new one then
      if (!(err instanceof ApiError)) throw err
      env.log.info('Label start: the labels stay as they are', { event: 'automations.label_not_changed', automation_id: automation.id, item_id: item.id, code: err.code })
    }
  }
}

/** Nothing starts: the line says why, the item gets the comment, and the label comes off. */
async function refuse(tx: OrgTx, env: AutomationsEnv, automation: AutomationRow, start: LabelStartRow, item: WorkItemRow, refusal: LabelStartRefusal, missing: Missing = []): Promise<void> {
  await saveStart(tx, start, { state: 'refused', reason: refusal, details: missing.length > 0 ? { missing } : {}, roomAt: null }, new Date(env.now()))
  env.log.info('A label started nothing', { event: 'automations.label_refused', automation_id: automation.id, item_id: item.id, reason: refusal, missing: missing.map((m) => m.what).join(',') || null })
  env.metrics?.labelStarts?.inc({ result: refusal === 'not_ready' ? (missing[0]?.what ?? refusal) : refusal })
  const actor = actorOf(automation)
  if (!actor || !env.workItems) return
  const { roles, people } = mayStartWith(triggerOf(automation, start.label)?.trigger ?? {})
  const names = await peopleNames(tx, people)
  const body = refusalComment({
    label: start.label,
    refusal,
    missing,
    mayStart: { roles, people: people.flatMap((id) => names.get(id)?.name ?? []) },
    askedIn: start.askedIn,
    stays: setByTicket(item).has('labels'),
  })
  try {
    // the limits of a person's comments are not the automation's: a label on 30 items is 30 answers
    const { rateLimits: _, ...work } = env.workItems
    await addComment(tx, work, actor, item.id, { body })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    env.log.info('Label start: the item takes no comment', { event: 'automations.label_not_said', automation_id: automation.id, item_id: item.id, code: err.code })
  }
  await swapLabels(tx, env, automation, (await readItem(tx, item.id)) ?? item, start.label, null)
}

/** Who put the label `index` of the event's new ones on, or why that is nobody who may start anything. */
function askerOf(e: Pick<EventActivity, 'source' | 'actorUserId' | 'data'>, index: number): { userId: string | null; askedIn: TrackerConnectionKind | null; refusal: LabelStartRefusal | null } {
  const there = e.data.labeledIn
  if (typeof there === 'string') {
    const who = Array.isArray(e.data.labeledBy) ? (e.data.labeledBy as unknown[])[index] : null
    const askedIn = there as TrackerConnectionKind
    if (typeof who !== 'string' || who === 'unknown') return { userId: null, askedIn, refusal: 'not_known' }
    return who === 'unlinked' ? { userId: null, askedIn, refusal: 'not_linked' } : { userId: who, askedIn, refusal: null }
  }
  return { userId: e.actorUserId, askedIn: null, refusal: (e.source === 'person' || e.source === 'api') && e.actorUserId ? null : 'not_a_person' }
}

/**
 * The event `e` put a label of the automation (locked by the caller) on an item. Once for each event; nothing when the label is
 * off again, when the automation has it on this item already, or when the item is gone.
 */
export async function labelAsked(tx: OrgTx, env: AutomationsEnv, automation: AutomationRow, e: EventActivity): Promise<'asked' | 'gone'> {
  if (!env.workItems) return 'gone'
  const added = Array.isArray(e.data.labelsAdded) ? (e.data.labelsAdded as unknown[]).filter((id): id is string => typeof id === 'string') : []
  const item = await readItem(tx, e.objectId, { forUpdate: true })
  if (!item || item.projectId !== automation.projectId) return 'gone'
  // the names as they are on the item now, in the order in which they were put on
  const on = added.flatMap((id, index) => item.labels.filter((l) => l.id === id).map((l) => ({ name: l.name, index })))
  const label = on.find((l) => triggerOf(automation, l.name) !== null)
  if (!label) return 'gone'
  const asker = askerOf(e, label.index)
  const line = { projectId: item.projectId, automationId: automation.id, itemId: item.id, activityId: e.id, label: label.name, askedBy: asker.userId, askedIn: asker.askedIn, askedAt: new Date(e.at) }
  const running = await activeStart(tx, item.id)
  // its label was taken off and put on again before anybody looked, or two automations have one label: the item waits already
  if (running?.state === 'waiting') return 'gone'
  const start = await insertStart(tx, line, running ? 'refused' : 'waiting')
  if (!start) return 'gone'
  if (running) await refuse(tx, env, automation, start, item, 'not_ready', [{ what: 'run_active', names: [] }])
  else if (asker.refusal) await refuse(tx, env, automation, start, item, asker.refusal)
  else if (!asker.userId || !(await mayStart(tx, triggerOf(automation, label.name)!.trigger, item, asker.userId))) await refuse(tx, env, automation, start, item, 'not_allowed')
  else {
    const missing = await missingOf(tx, item, automation.runAsUserId)
    if (missing.length > 0) await refuse(tx, env, automation, start, item, 'not_ready', missing)
    else await runLine(tx, env, automation)
  }
  return 'asked'
}

/** Labels were taken off the item: what waited for one of them does not start. */
export async function labelsTakenOff(tx: OrgTx, itemId: string, removed: readonly string[], now: Date): Promise<boolean> {
  const start = await activeStart(tx, itemId)
  if (start?.state !== 'waiting' || !(await labelNames(tx, removed)).some((name) => labelWords(name) === labelWords(start.label))) return false
  const item = await readItem(tx, itemId)
  if (!item || hasLabel(item, start.label)) return false
  await saveStart(tx, start, { state: 'withdrawn', reason: null, details: {}, roomAt: null }, now)
  // the ones behind it have moved up, which their pages say; none of them starts earlier for it
  return true
}

/** Starts what waits for the automation (locked by the caller), in the order it was asked for, until something is in the way. */
export async function runLine(tx: OrgTx, env: AutomationsEnv, row: AutomationRow): Promise<number> {
  // an archived project starts nothing: its items keep their places, and go on when it is restored
  if (await isArchived(tx, row.projectId)) {
    if ((await waitingStarts(tx, row.id, 1)).length > 0) await enqueueLineAt(tx, row.id, new Date(env.now() + LINE_STILL_MS))
    return 0
  }
  let automation = row
  let started = 0
  for (let turn = 0; ; turn++) {
    const now = new Date(env.now())
    const [start] = await waitingStarts(tx, automation.id, 1)
    if (!start) return started
    if (turn >= STARTS_AT_ONCE) {
      await enqueueLine(tx, automation.id, `more:${start.id}:${now.getTime()}`)
      return started
    }
    const wait = buildsLabeledItems(automation) ? await waitOf(tx, env, automation) : { reason: 'off' as const, details: {}, roomAt: null }
    if (wait) {
      await saveWait(tx, automation.id, wait, now)
      const still = wait.reason === 'off' || wait.reason === 'paused' || wait.reason === 'org_paused'
      const look = new Date(now.getTime() + (still ? LINE_STILL_MS : LINE_LOOK_MS))
      await enqueueLineAt(tx, automation.id, wait.roomAt && (wait.reason === 'hours' || wait.roomAt < look) ? wait.roomAt : look)
      return started
    }
    const item = await readItem(tx, start.itemId, { forUpdate: true })
    if (!item || !hasLabel(item, start.label)) {
      await saveStart(tx, start, { state: 'withdrawn', reason: null, details: {}, roomAt: null }, now)
      continue
    }
    const fired = triggerOf(automation, start.label)
    if (!fired || (start.askedBy ? !(await mayStart(tx, fired.trigger, item, start.askedBy)) : true)) {
      await refuse(tx, env, automation, start, item, 'not_allowed')
      continue
    }
    const missing = await missingOf(tx, item, automation.runAsUserId)
    if (missing.length > 0) {
      await refuse(tx, env, automation, start, item, 'not_ready', missing)
      continue
    }
    const { run, automation: after } = await startRun(tx, env, automation, {
      summary: {
        type: 'work_item_labeled',
        ...(automation.triggers.length > 1 ? { triggerIndex: fired.index } : {}),
        activityId: start.activityId,
        verb: 'specs.work_item.updated',
        objectType: 'work_item',
        objectId: item.id,
        labelStartId: start.id,
      },
      chainDepth: 0,
    })
    automation = after
    if (run.status === 'skipped') {
      // its person has no access any more: the automation is paused now, and says so on the item
      if (automation.pausedReason) continue
      await refuse(tx, env, automation, { ...start, runId: run.id }, item, 'not_started')
      continue
    }
    await saveStart(tx, start, { state: 'running', reason: null, details: {}, roomAt: null, runId: run.id }, now)
    await swapLabels(tx, env, automation, item, start.label, AGENT_WORKS_LABEL)
    env.metrics?.labelStarts?.inc({ result: 'started' })
    started++
  }
}

/** What a run that never got to work says of the item, by the code that refused it. */
const REFUSED_AS: Readonly<Record<string, Missing[number]['what']>> = { item_closed: 'closed', run_active: 'run_active', waits_for_open: 'waits_for', no_workspace: 'workspace' }

/**
 * A run of the automation ended (service.ts's `endRun`, Pause all). When a label started it: the item loses `agent works`. A run
 * that found no place goes back to the front of the line with its label; one that was refused before an agent began says why.
 */
export async function labelRunEnded(tx: OrgTx, env: AutomationsEnv, automation: AutomationRow, run: RunRow): Promise<void> {
  const start = env.workItems ? await startOfRun(tx, run.id) : null
  if (!start) return
  const now = new Date(env.now())
  const item = await readItem(tx, start.itemId, { forUpdate: true })
  const began = run.costUsd !== null || (await hasCloudRun(tx, run.id))
  if (!item || began || run.status === 'canceled') {
    await saveStart(tx, start, { state: 'ended' }, now)
    if (item) await swapLabels(tx, env, automation, item, AGENT_WORKS_LABEL, null)
  } else if (run.skippedReason === 'quota_exceeded') {
    // as many runs of the organisation wait as may: it was its turn, and it stays so
    await saveStart(tx, start, { state: 'waiting', reason: 'org_runs', runId: null, roomAt: null }, now)
    await swapLabels(tx, env, automation, item, AGENT_WORKS_LABEL, start.label)
    // that is no fault of the automation, which five in a row would pause
    if (automation.failureStreak > 0 && !automation.pausedReason) await saveAutomation(tx, automation, { failureStreak: automation.failureStreak - 1 })
    await enqueueLineAt(tx, automation.id, new Date(now.getTime() + LINE_LOOK_MS))
    return
  } else {
    const what = REFUSED_AS[run.errorCode ?? run.skippedReason ?? '']
    const missing = what ? await missingOf(tx, item, automation.runAsUserId) : []
    await swapLabels(tx, env, automation, item, AGENT_WORKS_LABEL, null)
    await refuse(tx, env, automation, start, (await readItem(tx, item.id)) ?? item, what ? 'not_ready' : 'not_started', what && missing.length === 0 ? [{ what, names: [] }] : missing)
  }
  await enqueueLine(tx, automation.id, `run:${run.id}`)
}

async function hasCloudRun(tx: OrgTx, runId: string): Promise<boolean> {
  const rows = await tx.named('label_starts.cloud_run')`select 1 from work_item_runs where org_id = ${tx.orgId} and automation_run_id = ${runId} limit 1`
  return rows.length > 0
}

/** Something about these automations changed that may let their items start, or say something else: their settings, a pause. */
export async function lineChanged(tx: OrgTx, automationIds?: readonly string[]): Promise<void> {
  for (const id of await automationsWithLines(tx, automationIds)) await enqueueLine(tx, id, `changed:${randomUUID()}`)
}

/** `automations.line`. */
export async function runLineJob(tx: OrgTx, env: AutomationsEnv, automationId: string): Promise<number> {
  const automation = await readAutomation(tx, automationId, { forUpdate: true })
  return automation && env.workItems ? runLine(tx, env, automation) : 0
}

/** What the item's page shows of the last label that asked for an agent on it, and who may do that. `seesCosts`: like a run's. */
export async function labelStartOf(tx: OrgTx, itemId: string, view: { seesCosts: boolean }): Promise<LabelStart | null> {
  const newest = await newestStart(tx, itemId)
  if (!newest) return null
  const { triggers, ...start } = newest
  const { roles, people } = mayStartWith(triggerOf({ triggers }, start.label)?.trigger ?? {})
  const names = await peopleNames(tx, people)
  const ofMoney = start.waitsFor === 'day_cost' || start.waitsFor === 'month_cost'
  return { ...start, limit: ofMoney && !view.seesCosts ? null : start.limit, mayStart: { roles, people: people.flatMap((id) => names.get(id)?.name?.slice(0, 200) ?? []) } }
}
