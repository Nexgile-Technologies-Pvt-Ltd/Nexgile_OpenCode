/**
 * CWK-6 (#1920): who put a label on a ticket in its tracker. A label can start the coding agent on the ticket's work item, and
 * only for a member whose account of the tracker is linked (`tracker_people`), so it has to be known whose account it was. A
 * tracker says that in the message of its webhook and nowhere in the ticket: `labelsPutOn` reads it there, the ticket's pair
 * keeps it (`tracker_links.labeled_by`) until the label is taken over, and `whoLabeled` then answers the member. Without a
 * webhook nobody knows who it was.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_LIMITS, labelWords } from '@nexgile/platform-client'
import { isObject, lineOf, listOf, numberIdOf } from '../jira/fields.ts'
import { personOf } from './store.ts'

export interface LabelsPutOn {
  /** The account as `tracker_people` has it. */
  account: string
  labels: string[]
}

const labelsNow = (account: string | null, before: readonly string[], after: readonly string[]): LabelsPutOn | null => {
  const had = new Set(before.map(labelWords))
  const labels = after.filter((l) => l !== '' && !had.has(labelWords(l)))
  return account !== null && labels.length > 0 && labels.length <= WORK_ITEM_LIMITS.labelsPerItem ? { account, labels } : null
}
const words = (value: unknown, between: RegExp): string[] => (typeof value === 'string' ? value.slice(0, 20_000).split(between).map((l) => l.trim()).filter(Boolean) : [])
const titles = (value: unknown): string[] => listOf(value).slice(0, 1_000).flatMap((l) => lineOf(l.title) ?? [])

/** The labels that a change put on, and whose account did it, out of the message of each tracker; null: it says nothing of that. */
export const labelsPutOn = {
  /** `user`, and a changelog with the labels before and after, which have a space between them. */
  jira(body: unknown): LabelsPutOn | null {
    if (!isObject(body) || !isObject(body.user) || !isObject(body.changelog)) return null
    const change = listOf(body.changelog.items).find((i) => i.field === 'labels')
    return change ? labelsNow(lineOf(body.user.accountId) ?? lineOf(body.user.key), words(change.fromString, /\s+/), words(change.toString, /\s+/)) : null
  },
  /** One message for each label. */
  github_issues(body: unknown): LabelsPutOn | null {
    if (!isObject(body) || body.action !== 'labeled' || !isObject(body.sender) || !isObject(body.label)) return null
    return labelsNow(numberIdOf(body.sender.id), [], [lineOf(body.label.name) ?? ''])
  },
  gitlab_issues(body: unknown): LabelsPutOn | null {
    if (!isObject(body) || !isObject(body.user) || !isObject(body.changes) || !isObject(body.changes.labels)) return null
    return labelsNow(numberIdOf(body.user.id), titles(body.changes.labels.previous), titles(body.changes.labels.current))
  },
  /** `System.Tags`, `one; another`. A webhook that was made before CWK-6 sends no details. */
  azure_devops(body: unknown): LabelsPutOn | null {
    if (!isObject(body) || body.eventType !== 'workitem.updated' || !isObject(body.resource) || !isObject(body.resource.revisedBy) || !isObject(body.resource.fields)) return null
    const tags = body.resource.fields['System.Tags']
    return isObject(tags) ? labelsNow(lineOf(body.resource.revisedBy.id), words(tags.oldValue, /;/), words(tags.newValue, /;/)) : null
  },
  /** The labels of now with their names, and the ids of those that it had. */
  linear(body: unknown): LabelsPutOn | null {
    if (!isObject(body) || body.type !== 'Issue' || !isObject(body.actor) || !isObject(body.data) || !isObject(body.updatedFrom) || !Array.isArray(body.updatedFrom.labelIds)) return null
    const had = new Set<unknown>(body.updatedFrom.labelIds)
    return labelsNow(lineOf(body.actor.id), [], listOf(body.data.labels).slice(0, 1_000).flatMap((l) => (had.has(l.id) ? [] : (lineOf(l.name) ?? []))))
  },
} as const

/** Keeps who put the labels on, at the pair of the ticket; a ticket without a work item has none, and nothing to start. */
export async function keepLabeled(tx: OrgTx, trackerId: string, externalId: string, put: LabelsPutOn, now: Date): Promise<void> {
  const by = Object.fromEntries(put.labels.map((l) => [labelWords(l).slice(0, 100), { account: put.account.slice(0, 255), at: now.toISOString() }]))
  // more names than an item can have labels: what was kept before them is old
  await tx.named('trackers.labeled.keep')`
    update tracker_links set labeled_by = case when (select count(*) from jsonb_object_keys(labeled_by)) >= ${WORK_ITEM_LIMITS.labelsPerItem} then '{}'::jsonb else labeled_by end || ${JSON.stringify(by)}::text::jsonb
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and external_id = ${externalId}`
}

/**
 * Whoever put each of these labels on the ticket of a pair. What was kept of them is forgotten: they are taken over now. `followed`:
 * the item followed the ticket's labels before; without it, a label of which nobody was heard is one that the ticket had (null).
 */
export async function whoLabeled(tx: OrgTx, pairId: string, address: string, labels: readonly string[], followed: boolean): Promise<Array<string | null>> {
  const unheard = followed ? 'unknown' : null
  const [row] = await tx.named('trackers.labeled.of')<{ by: Record<string, { account?: unknown } | undefined> }>`
    select labeled_by as by from tracker_links where org_id = ${tx.orgId} and id = ${pairId} for update`
  const by = row?.by ?? {}
  if (Object.keys(by).length === 0) return labels.map(() => unheard)
  await tx.named('trackers.labeled.forget')`
    update tracker_links set labeled_by = labeled_by - array(select value from jsonb_array_elements_text(${JSON.stringify(labels.map(labelWords))}::text::jsonb)) where org_id = ${tx.orgId} and id = ${pairId}`
  const out: Array<string | null> = []
  for (const label of labels) {
    const account = by[labelWords(label)]?.account
    out.push(typeof account !== 'string' ? unheard : ((await personOf(tx, address, account)) ?? 'unlinked'))
  }
  return out
}
