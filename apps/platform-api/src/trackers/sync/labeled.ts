/**
 * CWK-6 (#1920): who put a label on a ticket in its tracker. A label can start the coding agent on the ticket's work item, and
 * only for a member whose account of the tracker is linked (`tracker_people`), so it has to be known whose account it was. A
 * tracker says that in the message of its webhook and nowhere in the ticket: `labelsPutOn` reads it there, the ticket's pair
 * keeps it (`tracker_links.labeled_by`) until the label is taken over, and `whoLabeled` then answers the member. Without a
 * webhook nobody knows who it was.
 *
 * Azure DevOps signs no message, and the secret that it sends can be read by others there. So its message only says that labels were
 * put on, whoever's account it names, and the history of the work item is asked who did it (`TrackerClient.labelsPut`, hear.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_LIMITS, labelWords } from '@nexgile/platform-client'
import { isObject, lineOf, listOf, numberIdOf } from '../jira/fields.ts'
import { personOf } from './store.ts'

export interface LabelsPutOn {
  /** The account as `tracker_people` has it; null: the tracker has to be asked. */
  account: string | null
  labels: string[]
}

const labelsNow = (account: string | null, before: readonly string[], after: readonly string[]): (LabelsPutOn & { account: string }) | null => {
  const had = new Set(before.map(labelWords))
  const labels = after.filter((l) => l !== '' && !had.has(labelWords(l)))
  return account !== null && labels.length > 0 && labels.length <= WORK_ITEM_LIMITS.labelsPerItem ? { account, labels } : null
}
const words = (value: unknown, between: RegExp): string[] => (typeof value === 'string' ? value.slice(0, 20_000).split(between).map((l) => l.trim()).filter(Boolean) : [])
const titles = (value: unknown): string[] => listOf(value).slice(0, 1_000).flatMap((l) => lineOf(l.title) ?? [])

/** One update of a work item in Azure DevOps, in its history or in a message: `System.Tags`, `one; another`, before and after. */
export function azureLabelsPut(update: unknown): (LabelsPutOn & { account: string }) | null {
  if (!isObject(update) || !isObject(update.revisedBy) || !isObject(update.fields)) return null
  const tags = update.fields['System.Tags']
  return isObject(tags) ? labelsNow(lineOf(update.revisedBy.id), words(tags.oldValue, /;/), words(tags.newValue, /;/)) : null
}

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
  /** A webhook that was made before CWK-6 sends no details. */
  azure_devops(body: unknown): LabelsPutOn | null {
    const put = isObject(body) && body.eventType === 'workitem.updated' ? azureLabelsPut(body.resource) : null
    return put && { ...put, account: null }
  },
  /** The labels of now with their names, and the ids of those that it had. */
  linear(body: unknown): LabelsPutOn | null {
    if (!isObject(body) || body.type !== 'Issue' || !isObject(body.actor) || !isObject(body.data) || !isObject(body.updatedFrom) || !Array.isArray(body.updatedFrom.labelIds)) return null
    const had = new Set<unknown>(body.updatedFrom.labelIds)
    return labelsNow(lineOf(body.actor.id), [], listOf(body.data.labels).slice(0, 1_000).flatMap((l) => (had.has(l.id) ? [] : (lineOf(l.name) ?? []))))
  },
} as const

const keyOf = (label: string): string => labelWords(label).slice(0, 100)

/** Keeps who put the labels on, at the pair of the ticket; a ticket without a work item has none, and nothing to start. */
export async function keepLabeled(tx: OrgTx, trackerId: string, externalId: string, put: LabelsPutOn, now: Date): Promise<void> {
  const by = Object.fromEntries(put.labels.map((l) => [keyOf(l), { ...(put.account === null ? {} : { account: put.account.slice(0, 255) }), at: now.toISOString() }]))
  // more names than an item can have labels: what was kept before them is old
  await tx.named('trackers.labeled.keep')`
    update tracker_links set labeled_by = case when (select count(*) from jsonb_object_keys(labeled_by)) >= ${WORK_ITEM_LIMITS.labelsPerItem} then '{}'::jsonb else labeled_by end || ${JSON.stringify(by)}::text::jsonb
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and external_id = ${externalId}`
}

/** A label of a ticket of which the tracker has to say who put it on, and when a message told of it. */
export interface LabelToAsk {
  externalId: string
  label: string
  at: string
}

export async function labelsToAsk(tx: OrgTx, trackerId: string, externalIds: readonly string[]): Promise<LabelToAsk[]> {
  return tx.named('trackers.labeled.to_ask')<LabelToAsk>`
    select l.external_id::text as "externalId", b.key as label, b.value->>'at' as at from tracker_links l cross join lateral jsonb_each(l.labeled_by) b
    where l.org_id = ${tx.orgId} and l.tracker_id = ${trackerId} and l.external_id in (select jsonb_array_elements_text(${JSON.stringify(externalIds)}::text::jsonb)::bigint) and b.value->>'account' is null`
}

/** Keeps what the history of a ticket, oldest first, says of the labels that were asked. Nobody is heard of one that it does not name. */
export async function answerLabeled(tx: OrgTx, trackerId: string, externalId: string, asked: readonly LabelToAsk[], history: readonly LabelsPutOn[]): Promise<void> {
  const last = new Map(history.flatMap(({ account, labels }) => labels.map((label) => [keyOf(label), account] as const)))
  for (const { label, at } of asked) {
    const account = last.get(label)
    // a message that came since tells of another time: that one is asked next
    await tx.named('trackers.labeled.answer')`
      update tracker_links set labeled_by = labeled_by - ${label}::text || ${JSON.stringify(account ? { [label]: { account: account.slice(0, 255), at } } : {})}::text::jsonb
      where org_id = ${tx.orgId} and tracker_id = ${trackerId} and external_id = ${externalId} and labeled_by->${label}::text->>'at' = ${at}::text and labeled_by->${label}::text->>'account' is null`
  }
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
