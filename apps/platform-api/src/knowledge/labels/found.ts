/**
 * SRC-15: the labels that sources and files name, as rows of the organisation. One that nobody saw before gets a row without a
 * rule, so the organisation's rule for such labels holds until an Admin decides.
 *
 * - **Microsoft.** A list of SharePoint names a label, a file carries its id, and an older file its name too. A label found by
 *   its id takes over the row that has its name alone only while nobody decided on that row: whoever can put a file here can
 *   write any name into it, and would hand a label they chose the rule that an Admin gave another.
 * - **Confluence.** Which labels of a page count is in names.ts.
 *
 * The caller's transaction holds the knowledge lock, or the file's.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_LABEL_NAME_MAX_CHARS, KNOWLEDGE_LABEL_OTHER, KNOWLEDGE_LABELS_FOUND_MAX } from '@nexgile/platform-client'
import type { SourceLabel } from '../connectors/connector.ts'
import { oneLine } from '../sync-rules.ts'
import type { InsideLabel } from './inside.ts'
import { asksByName, speaksOfConfidentiality } from './names.ts'
import { NO_COPY_LABELS, RULE_OF } from './read.ts'
import { labelsOn } from './switch.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** Labels of one original that are looked at. */
const LABELS_OF_ONE_MAX = 50

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** Which labels of Confluence count in the organisation. */
export interface Counting {
  on: boolean
  every: boolean
  /** Names an Admin added or decided on, in small letters. */
  named: ReadonlySet<string>
}

export async function countingOf(tx: OrgTx): Promise<Counting> {
  if (!labelsOn(tx.orgId)) return { on: false, every: false, named: new Set() }
  const [row] = await tx.named('knowledge.labels.counting')<{ every: boolean; named: string[] }>`
    select coalesce((select every_confluence_label from knowledge_label_settings where org_id = ${tx.orgId}), false) as every,
      coalesce((select array_agg(lower(name)) from knowledge_labels where org_id = ${tx.orgId} and origin = 'confluence' and (added or rule is not null)), '{}') as named`
  return { on: true, every: row!.every, named: new Set(row!.named) }
}

/** Whether a label of a Confluence page says how confidential it is. */
export const confluenceLabelCounts = (counting: Counting, name: string): boolean => counting.every || counting.named.has(name.toLowerCase()) || speaksOfConfidentiality(name)

/** The labels of an original that count, cleaned; undefined when the source does not say, or while the kill switch is off. */
export function countingLabels(counting: Counting, said: readonly SourceLabel[] | null | undefined): SourceLabel[] | undefined {
  if (!counting.on || !said) return undefined
  const out = new Map<string, SourceLabel>()
  for (const label of said) {
    const name = oneLine(label.name, KNOWLEDGE_LABEL_NAME_MAX_CHARS)
    if (name === '' || (label.origin === 'confluence' && !confluenceLabelCounts(counting, name))) continue
    out.set(`${label.origin}:${name.toLowerCase()}`, { origin: label.origin, name })
    if (out.size === LABELS_OF_ONE_MAX) break
  }
  return [...out.values()].sort((a, b) => compareNames(a.name, b.name))
}

/** The row of a label that is new here; the row for all others once there are too many. */
async function addFound(tx: OrgTx, origin: SourceLabel['origin'], externalId: string | null, name: string): Promise<string> {
  const [room] = await tx.named('knowledge.labels.found_count')<{ n: number }>`select count(*)::int as n from knowledge_labels where org_id = ${tx.orgId} and origin <> 'own' and not added`
  const isFull = room!.n >= KNOWLEDGE_LABELS_FOUND_MAX
  const [id, what] = isFull ? [null, KNOWLEDGE_LABEL_OTHER] : [externalId, name]
  await tx.named('knowledge.labels.found')`
    insert into knowledge_labels (id, org_id, name, origin, external_id, asks) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${what}, ${origin}, ${id}::text, ${asksByName(what)}) on conflict do nothing`
  const [row] = await tx.named('knowledge.labels.found_row')<{ id: string }>`
    select id from knowledge_labels where org_id = ${tx.orgId} and origin = ${origin} and case when ${id}::text is null then external_id is null and lower(name) = lower(${what}) else external_id = ${id} end`
  return row!.id
}

/** The rows of labels known by name: each one with the name, as two labels of Microsoft can have the same. */
async function idsByName(tx: OrgTx, labels: readonly SourceLabel[]): Promise<string[]> {
  const ids: string[] = []
  for (const { origin, name } of labels) {
    const rows = await tx.named('knowledge.labels.by_name')<{ id: string }>`
      select id from knowledge_labels where org_id = ${tx.orgId} and origin = ${origin} and lower(name) = lower(${name}) order by id limit ${LABELS_OF_ONE_MAX}`
    ids.push(...(rows.length > 0 ? rows.map((r) => r.id) : [await addFound(tx, origin, null, name)]))
  }
  return ids
}

async function idOfInside(tx: OrgTx, { id: externalId, name }: InsideLabel): Promise<string> {
  const [known] = await tx.named('knowledge.labels.by_id')<{ id: string; name: string }>`
    select id, name from knowledge_labels where org_id = ${tx.orgId} and origin = 'microsoft' and external_id = ${externalId}`
  if (known) {
    if (name !== null && known.name === externalId) await tx.named('knowledge.labels.learn_name')`update knowledge_labels set name = ${name} where org_id = ${tx.orgId} and id = ${known.id}`
    return known.id
  }
  if (name !== null) {
    const [same] = await tx.named('knowledge.labels.learn_id')<{ id: string }>`
      update knowledge_labels set external_id = ${externalId} where org_id = ${tx.orgId} and origin = 'microsoft' and external_id is null and rule is null and name <> ${KNOWLEDGE_LABEL_OTHER} and lower(name) = lower(${name})
      returning id`
    if (same) return same.id
  }
  return addFound(tx, 'microsoft', externalId, name ?? externalId)
}

/** What becomes of a file with the labels it has now. */
export interface Labelled {
  changed: boolean
  /** Its text and bytes must not be here. */
  noCopy: boolean
}

/** What the source says of the file's labels now; undefined: it does not say, and the file keeps what it has. */
export async function storeSourceLabels(tx: OrgTx, fileId: string, labels: readonly SourceLabel[] | undefined): Promise<Labelled> {
  if (labels === undefined || !labelsOn(tx.orgId)) return { changed: false, noCopy: await mustNotBeHere(tx, fileId) }
  const ids = uuids([...new Set(await idsByName(tx, labels))].sort())
  const rows = await tx.named('knowledge.labels.store_source')`
    update knowledge_files set source_label_ids = ${ids}::uuid[] where id = ${fileId} and org_id = ${tx.orgId} and source_label_ids <> ${ids}::uuid[] returning 1`
  return { changed: rows.length > 0, noCopy: await mustNotBeHere(tx, fileId) }
}

/** What the bytes of the file's current version say. `whileOthersHaveText`: the labels of the version before stay beside them as long as its text is here. */
export async function storeInsideLabels(tx: OrgTx, fileId: string, labels: readonly InsideLabel[], more: { whileOthersHaveText?: boolean } = {}): Promise<Labelled> {
  if (!labelsOn(tx.orgId)) return { changed: false, noCopy: await mustNotBeHere(tx, fileId) }
  const found = new Set<string>()
  for (const label of labels) found.add(await idOfInside(tx, label))
  const ids = uuids([...found].sort())
  const rows = await tx.named('knowledge.labels.store_inner')`
    with next as (
      select f.id, case when ${more.whileOthersHaveText ?? false} and exists (select 1 from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id)
        then array(select distinct i from unnest(f.inner_label_ids || ${ids}::uuid[]) i order by i) else ${ids}::uuid[] end as ids
      from knowledge_files f where f.id = ${fileId} and f.org_id = ${tx.orgId}
    )
    update knowledge_files f set inner_label_ids = next.ids from next where f.org_id = ${tx.orgId} and f.id = next.id and f.inner_label_ids <> next.ids returning 1`
  return { changed: rows.length > 0, noCopy: await mustNotBeHere(tx, fileId) }
}

/** Whether a label of the file, or of what it is attached to, says that nothing of it is kept here. A note that people write here is no copy. */
export async function mustNotBeHere(tx: OrgTx, fileId: string): Promise<boolean> {
  const rows = await tx.named('knowledge.labels.no_copy')`
    with recursive up as (
      select f.id, f.attached_to, f.label_id, f.source_label_ids, f.inner_label_ids, 0 as depth from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${fileId} and f.document_id is null
      union all
      select o.id, o.attached_to, o.label_id, o.source_label_ids, o.inner_label_ids, up.depth + 1 from up join knowledge_files o on o.org_id = ${tx.orgId} and o.id = up.attached_to and o.status <> 'deleted' where up.depth < 10
    )
    select 1 from up where labels_among(up.label_id, up.source_label_ids, up.inner_label_ids, ${NO_COPY_LABELS(tx)}) limit 1`
  return rows.length > 0
}

/**
 * Whether an original must not even be read: what its source says of it now, or a person said of its copy, or a label of the page
 * it is attached to, forbids to keep it. What only its bytes say is known once they are read.
 */
export async function mustNotBeRead(tx: OrgTx, labels: readonly SourceLabel[] | undefined, held: { fileId: string | null; attachedTo: string | null }): Promise<boolean> {
  const now = labels ? await idsByName(tx, labels) : null
  const rows = await tx.named('knowledge.labels.not_read')`
    select 1 from knowledge_labels l
    where l.org_id = ${tx.orgId} and ${RULE_OF(tx)} = 'no_copy' and (l.id = any(${uuids(now ?? [])}::uuid[])
      or l.id in (select f.label_id from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${held.fileId}::uuid)
      or (${now === null} and l.id in (select unnest(f.source_label_ids) from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${held.fileId}::uuid)))
    limit 1`
  return rows.length > 0 || (held.attachedTo !== null && (await mustNotBeHere(tx, held.attachedTo)))
}
