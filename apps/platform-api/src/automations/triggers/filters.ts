/**
 * The filters of a trigger against an event of a project of Specs, one by one: which of them it meets, and what the event had there. Automations of
 * Specs ask only whether all of them do (`triggerMatches`); a task of Cowork (AUT-2, cowork/task-triggers/) says in its run and on **Try it** which
 * ones did. So a filter means the same in both.
 *
 * A filter that is not set is not asked, and reads nothing. The first one that the event misses ends it, unless `all` is wanted.
 */
import type { OrgTx } from '@nexgile/db'
import { AUTOMATION_DOCUMENT_KINDS, documentKindsOf, type AutomationAction, type AutomationTrigger } from '@nexgile/platform-client'
import { startingLabels } from '../label-starts/checks.ts'
import { labelNames } from '../label-starts/store.ts'
import { documentFacts, feedbackThemeOf, specDocumentKinds, workItemFacts, type EventActivity } from './store.ts'

export type Facts = Pick<EventActivity, 'verb' | 'objectType' | 'objectId' | 'data'>

export interface FilterCheck {
  /** The trigger's setting. */
  filter: string
  isMet: boolean
  /** What the event had there: words, or the id of a spec, a phase or a theme. */
  found: Array<string | null>
}

const stringsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)
const has = (wanted: readonly string[], value: string | null): boolean => value !== null && wanted.includes(value)
const amount = (v: unknown): number => (typeof v === 'number' && v > 0 ? v : 0)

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

type Asked = (() => Promise<FilterCheck> | FilterCheck) | false | undefined

/** The questions of a trigger to an event of its type; null: it is not one that it can start at, whatever its filters are. */
function questionsOf(tx: OrgTx, trigger: AutomationTrigger, action: AutomationAction | null, e: Facts): Asked[] | null {
  // read once, by the first filter that needs it
  let read: ReturnType<typeof workItemFacts> | undefined
  const item = () => (read ??= workItemFacts(tx, e.objectId))
  const ofSpec = (specId: string | undefined): Asked =>
    specId !== undefined && (async () => {
      const found = (await item())?.specId ?? null
      return { filter: 'specId', isMet: found === specId, found: [found] }
    })
  switch (trigger.type) {
    case 'document_created':
    case 'document_edited':
      return [
        async () => {
          // every kind is each kind the trigger offers: a skill, a note or an API contract is none of them. An agent job
          // on the document that fired it leaves out those it cannot work on
          const wanted: readonly string[] = action ? documentKindsOf(trigger, action) : trigger.kinds?.length ? trigger.kinds : AUTOMATION_DOCUMENT_KINDS
          const kinds = await eventDocumentKinds(tx, e)
          const met = kinds.filter((k) => wanted.includes(k))
          return { filter: 'kinds', isMet: met.length > 0, found: met.length > 0 ? met : kinds }
        },
      ]
    case 'work_item_created':
      return [
        ofSpec(trigger.specId),
        trigger.labels !== undefined && trigger.labels.length > 0 && (async () => {
          const labels = (await item())?.labels ?? []
          const met = labels.filter((l) => trigger.labels!.some((wanted) => wanted.toLowerCase() === l))
          return { filter: 'labels', isMet: met.length > 0, found: met.length > 0 ? met : labels }
        }),
      ]
    case 'work_item_labeled': {
      const added = stringsOf(e.data.labelsAdded)
      if (added.length === 0) return null
      return [
        async () => {
          const names = await labelNames(tx, added)
          const met = startingLabels(trigger, names)
          return { filter: 'labels', isMet: met.length > 0, found: met.length > 0 ? met : names }
        },
        ofSpec(trigger.specId),
        trigger.phaseId !== undefined && (async () => {
          const found = (await item())?.phaseId ?? null
          return { filter: 'phaseId', isMet: found === trigger.phaseId, found: [found] }
        }),
        trigger.itemTypes !== undefined && (async () => {
          const found = (await item())?.type ?? null
          return { filter: 'itemTypes', isMet: has(trigger.itemTypes!, found), found: [found] }
        }),
      ]
    }
    case 'work_item_status': {
      const to = str(e.data.statusTo)
      const from = str(e.data.statusFrom)
      if (!to || !from) return null
      return [() => ({ filter: 'to', isMet: has(trigger.to, to), found: [to] }), trigger.from !== undefined && (() => ({ filter: 'from', isMet: has(trigger.from!, from), found: [from] }))]
    }
    case 'knowledge_file_added':
      // a project's file or note, its first version (a new version of a file is not a new file)
      return e.data.version === 1 ? [] : null
    case 'feedback_created':
      return [
        trigger.themeId !== undefined && (async () => {
          const found = (await feedbackThemeOf(tx, e.objectId)) ?? null
          return { filter: 'themeId', isMet: found === trigger.themeId, found: [found] }
        }),
      ]
    case 'review_requested':
    case 'phase_approved':
    case 'phase_reopened':
      return [trigger.phases !== undefined && trigger.phases.length > 0 && (() => ({ filter: 'phases', isMet: has(trigger.phases!, String(e.data.phase)), found: [str(e.data.phase)] }))]
    case 'test_run_completed': {
      const [failed, blocked] = [amount(e.data.fail), amount(e.data.blocked)]
      return [trigger.failedOnly === true && (() => ({ filter: 'failedOnly', isMet: failed + blocked > 0, found: [String(failed + blocked)] }))]
    }
    // no filters: TRC-2's changed file, TST-6's, and a release
    case 'release_frozen':
    case 'knowledge_file_changed':
    case 'test_case_created':
    case 'test_case_edited':
    case 'bug_reported':
      return []
    default:
      return null
  }
}

/** The filters that the event was asked about; null: it is none that the trigger can start at. `action`: what an automation does then; null for a task. */
export async function filterChecks(tx: OrgTx, trigger: AutomationTrigger, action: AutomationAction | null, e: Facts, o: { all: boolean } = { all: true }): Promise<FilterCheck[] | null> {
  const questions = questionsOf(tx, trigger, action, e)
  if (!questions) return null
  const out: FilterCheck[] = []
  for (const ask of questions) {
    if (!ask) continue
    const check = await ask()
    out.push(check)
    if (!check.isMet && !o.all) break
  }
  return out
}

/** Whether `trigger` fires `action` for the event (its type is the event's; this checks its filters). */
export async function triggerMatches(tx: OrgTx, trigger: AutomationTrigger, action: AutomationAction, e: Facts): Promise<boolean> {
  return (await filterChecks(tx, trigger, action, e, { all: false }))?.every((check) => check.isMet) ?? false
}
