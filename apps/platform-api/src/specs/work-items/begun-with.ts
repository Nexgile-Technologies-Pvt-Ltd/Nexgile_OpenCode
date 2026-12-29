/**
 * What the requirements of an item said when the work on it began (docs/specs/work-items.md#when-a-requirement-changes). A requirement
 * is agreed and somebody builds it; then 30 days become 14. The item is still about criterion 1.2, but not about what was built.
 *
 * - An item keeps the words of each criterion of its spec that it names, or has with a whole requirement, from when it got it. They are
 *   kept anew when somebody begins to work on it, or takes a finished one up again: they read what it says then.
 * - Each new text of the requirements says at once of which items the words are others (`followWordsInTx`, in the transaction that stores
 *   it), so that no list has to read a document. The words that come back take the mark away.
 * - The mark goes when somebody says that the item still fits (`sayItFits`), and nothing else changes: no status, no tick, no text.
 * - Rules of a feature that an item without a spec names are followed on the feature's page, and items of before migration 0555 say nothing
 *   until somebody begins them again.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_LIMITS, type WorkItemReworded, type WorkItemStatus } from '@nexgile/platform-client'
import { parseBugfix, parseRequirements } from '@nexgile/spec-model/grammar'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../testing/store.ts'
import { wordingKey } from '../rule-certainty.ts'

/** The statuses in which somebody has built something for the words, or builds it now. */
const BEGUN: ReadonlySet<unknown> = new Set<WorkItemStatus>(['in_progress', 'in_review', 'done'])
/** Coming from these, somebody begins: with what it says now. From Blocked and Canceled an item goes back to where it was. */
const BEGINS_ANEW: ReadonlySet<unknown> = new Set<WorkItemStatus>(['backlog', 'ready', 'done'])
/** Criteria kept of one item. A longer list is of whole requirements that nobody builds as one item. */
const MOST = 500
const WORDS_MAX = 4000

/** What a requirements document or a bug report says: its criteria, and which of them each whole requirement has. */
interface Said {
  criteria: ReadonlyMap<string, string>
  wholes: ReadonlyMap<string, readonly string[]>
}

function saidIn(documents: ReadonlyArray<{ kind: string; markdown: string }>): Said {
  const criteria = new Map<string, string>()
  const wholes = new Map<string, string[]>()
  for (const d of documents) {
    const file = d.kind === 'requirements' ? parseRequirements(d.markdown) : d.kind === 'bugfix' ? parseBugfix(d.markdown) : null
    for (const c of file?.criteria ?? []) if (!criteria.has(c.id)) criteria.set(c.id, c.text.slice(0, WORDS_MAX))
    if (file?.kind === 'requirements') for (const r of file.requirements) if (!wholes.has(r.id)) wholes.set(r.id, [...new Set(r.criteria.map((c) => c.id))])
  }
  return { criteria, wholes }
}

const isOther = (then: string | null, now: string | null) => (then === null || now === null ? then !== now : wordingKey(then) !== wordingKey(now))

interface Place {
  criterion: string
  /** The whole requirement that the item names, when it does not name the criterion itself. */
  whole: string | null
}

/** The criteria that an item rests on: those that it names, and each one of a whole requirement. */
function placesOf(named: readonly string[], said: Said): Place[] {
  const places = new Map<string, Place>()
  for (const id of named) if (said.criteria.has(id)) places.set(id, { criterion: id, whole: null })
  for (const id of named) for (const criterion of said.criteria.has(id) ? [] : (said.wholes.get(id) ?? [])) if (!places.has(criterion)) places.set(criterion, { criterion, whole: id })
  return [...places.values()].slice(0, MOST)
}

interface ItemNow {
  specId: string
  status: WorkItemStatus
  named: string[]
  hasBegun: boolean
}

async function itemNow(tx: OrgTx, itemId: string): Promise<ItemNow | null> {
  const [row] = await tx.named('specs.begun_with.item')<{ specId: string; slug: string; status: WorkItemStatus; ids: string[]; hasBegun: boolean }>`
    select w.spec_id as "specId", s.slug, w.status, w.requirement_ids::text[] as ids,
           exists (select 1 from work_item_requirement_words k where k.org_id = w.org_id and k.work_item_id = w.id and k.is_begun) as "hasBegun"
    from work_items w join specs s on s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is null
    where w.org_id = ${tx.orgId} and w.id = ${itemId}`
  if (!row) return null
  // an item can name a criterion with the slug of its spec before it (`sign-in:1.2`)
  return { ...row, named: [...new Set(row.ids.map((id) => (id.startsWith(`${row.slug}:`) ? id.slice(row.slug.length + 1) : id)))] }
}

async function saidBy(tx: OrgTx, specId: string): Promise<Said> {
  return saidIn(
    await tx.named('specs.begun_with.documents')<{ kind: string; markdown: string }>`
      select kind, markdown from spec_documents
      where org_id = ${tx.orgId} and spec_id = ${specId} and kind in ('requirements', 'bugfix') and deleted_at is null order by kind desc`,
  )
}

/** Keeps what it says now of these places; a place that is kept already stays as it is. */
async function keep(tx: OrgTx, itemId: string, specId: string, places: readonly Place[], said: Said, isBegun: boolean, at: Date): Promise<void> {
  if (places.length === 0) return
  const rows = places.map((p) => ({ ...p, words: said.criteria.get(p.criterion)! }))
  await tx.named('specs.begun_with.keep')`
    insert into work_item_requirement_words (org_id, work_item_id, spec_id, criterion_id, whole, words, is_begun, kept_at)
    select ${tx.orgId}, ${itemId}, ${specId}, r.criterion, r.whole, r.words, ${isBegun}, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(criterion text, whole text, words text)
    on conflict do nothing`
}

/** Forgets what was kept, and keeps what it says now. */
async function keepAnew(tx: OrgTx, itemId: string, item: ItemNow, isBegun: boolean, at: Date): Promise<void> {
  const said = await saidBy(tx, item.specId)
  await tx.named('specs.begun_with.forget')`delete from work_item_requirement_words where org_id = ${tx.orgId} and work_item_id = ${itemId}`
  await keep(tx, itemId, item.specId, placesOf(item.named, said), said, isBegun, at)
}

/**
 * The item was made, moved to another status, or got other requirements. Called with each row of its history (`writeEvents`), after the
 * item was changed, so whoever changes it, a person, the tasks document, a pull request or a tracker, passes here.
 */
export async function keepWords(tx: OrgTx, itemId: string, changes: ReadonlyArray<{ field: string; old: unknown }>, at: Date): Promise<void> {
  const isMade = changes.some((c) => c.field === 'created')
  const moved = changes.find((c) => c.field === 'status')
  const hasOthers = changes.some((c) => c.field === 'requirementIds')
  if (!isMade && !moved && !hasOthers) return
  const item = await itemNow(tx, itemId)
  if (!item) return
  const isBegun = BEGUN.has(item.status)
  if (isMade || (moved && isBegun && (BEGINS_ANEW.has(moved.old) || !item.hasBegun))) return await keepAnew(tx, itemId, item, isBegun, at)
  // nobody works on it any more, and whoever takes it reads it anew
  if (moved && !isBegun && BEGINS_ANEW.has(item.status))
    await tx.named('specs.begun_with.given_back')`update work_item_requirement_words set is_begun = false where org_id = ${tx.orgId} and work_item_id = ${itemId} and is_begun`
  if (!hasOthers) return
  await tx.named('specs.begun_with.not_named')`
    delete from work_item_requirement_words where org_id = ${tx.orgId} and work_item_id = ${itemId} and coalesce(whole, criterion_id) <> all(${textArray(item.named)}::text[])`
  const said = await saidBy(tx, item.specId)
  await keep(tx, itemId, item.specId, placesOf(item.named, said), said, isBegun, at)
}

/** Whether items rest on what this document says: only then a new text of it has something to follow. `d` is `spec_documents`. */
export const hasKeptWords = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  (d.kind in ('requirements', 'bugfix') and exists (select 1 from work_item_requirement_words k where k.org_id = d.org_id and k.spec_id = d.spec_id))`

/**
 * The requirements of a spec have a new text: marks each criterion of an item that says something else by now or is gone, and takes the mark
 * off where the old words are back. A criterion that comes to a whole requirement is marked too: nobody built it. (An item that is begun in
 * the same moment keeps the text of before; the next text puts its marks right.)
 */
export async function followWordsInTx(tx: OrgTx, input: { specId: string; kind: string; markdown: string }): Promise<void> {
  const rows = await tx.named('specs.begun_with.rows')<{ item: string; criterion: string; whole: string | null; words: string | null; isMarked: boolean; isBegun: boolean }>`
    select work_item_id as item, criterion_id as criterion, whole, words, changed_at is not null as "isMarked", is_begun as "isBegun"
    from work_item_requirement_words where org_id = ${tx.orgId} and spec_id = ${input.specId} order by work_item_id, criterion_id`
  if (rows.length === 0) return
  const said = saidIn([input])
  const now = (r: { criterion: string }) => said.criteria.get(r.criterion) ?? null
  const isGone = (r: { criterion: string; words: string | null }) => r.words === null && now(r) === null
  const turned = rows.filter((r) => !isGone(r) && isOther(r.words, now(r)) !== r.isMarked).map((r) => ({ item: r.item, criterion: r.criterion, marked: !r.isMarked }))
  const gone = rows.filter(isGone).map(({ item, criterion }) => ({ item, criterion }))
  if (turned.length > 0)
    await tx.named('specs.begun_with.mark')`
      update work_item_requirement_words k set changed_at = case when t.marked then now() end
      from jsonb_to_recordset((${{ v: turned }}::jsonb) -> 'v') as t(item uuid, criterion text, marked boolean)
      where k.org_id = ${tx.orgId} and k.work_item_id = t.item and k.criterion_id = t.criterion`
  if (gone.length > 0)
    await tx.named('specs.begun_with.came_and_went')`
      delete from work_item_requirement_words k using jsonb_to_recordset((${{ v: gone }}::jsonb) -> 'v') as t(item uuid, criterion text)
      where k.org_id = ${tx.orgId} and k.work_item_id = t.item and k.criterion_id = t.criterion`
  const fresh = [...Map.groupBy(rows, (r) => r.item)].flatMap(([item, own]) => {
    const has = new Set(own.map((r) => r.criterion))
    return [...new Set(own.flatMap((r) => r.whole ?? []))]
      .flatMap((whole) => (said.wholes.get(whole) ?? []).filter((id) => !has.has(id)).map((criterion) => ({ item, criterion, whole, begun: own.some((r) => r.isBegun) })))
      .slice(0, Math.max(0, MOST - own.length))
  })
  if (fresh.length > 0)
    await tx.named('specs.begun_with.new_criteria')`
      insert into work_item_requirement_words (org_id, work_item_id, spec_id, criterion_id, whole, words, is_begun, changed_at)
      select ${tx.orgId}, f.item, ${input.specId}, f.criterion, f.whole, null, f.begun, now()
      from jsonb_to_recordset((${{ v: fresh }}::jsonb) -> 'v') as f(item uuid, criterion text, whole text, begun boolean)
      on conflict do nothing`
}

/** The criteria of `w`, a work item that somebody has begun, that say something else than they did then: as many as a list names. */
export const rewordedIds = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  select k.criterion_id from work_item_requirement_words k where k.org_id = w.org_id and k.work_item_id = w.id and k.is_begun and k.changed_at is not null
  order by nullif(regexp_replace(split_part(k.criterion_id, '.', 1), '[^0-9]', '', 'g'), '')::numeric, nullif(regexp_replace(split_part(k.criterion_id, '.', 2), '[^0-9]', '', 'g'), '')::numeric, k.criterion_id
  limit ${WORK_ITEM_LIMITS.rewordedNamed}`

/** The criteria of the item that say something else than when the work on it began (or, before that, when the item got them); null when none does. */
export async function rewordedOf(tx: OrgTx, itemId: string): Promise<WorkItemReworded | null> {
  const rows = await tx.named('specs.begun_with.of_item')<{ specId: string; criterion: string; words: string | null; since: Date; isBegun: boolean }>`
    select k.spec_id as "specId", k.criterion_id as criterion, k.words, k.changed_at as since, k.is_begun as "isBegun"
    from work_item_requirement_words k join specs s on s.org_id = k.org_id and s.id = k.spec_id and s.deleted_at is null
    where k.org_id = ${tx.orgId} and k.work_item_id = ${itemId} and k.changed_at is not null order by k.criterion_id limit ${MOST}`
  if (rows.length === 0) return null
  const said = await saidBy(tx, rows[0]!.specId)
  const lines = rows
    .map((r) => ({ criterion: r.criterion, then: r.words, now: said.criteria.get(r.criterion) ?? null, since: r.since.toISOString() }))
    .filter((l) => isOther(l.then, l.now))
    .sort((a, b) => a.criterion.localeCompare(b.criterion, 'en', { numeric: true }))
  if (lines.length === 0) return null
  const key = wordingKey(lines.map((l) => `${l.criterion} ${l.now === null ? '' : wordingKey(l.now)}`).join('\n'))
  return { isBegun: rows.some((r) => r.isBegun), key, lines }
}

/**
 * Somebody read what changed and says that the item still fits: from now on it is about these words. `key` is of the words that they read:
 * 409 `conflict` (`reason: 'reworded'`) when it says something else again by now. Answers the criteria that had others.
 */
export async function sayItFits(tx: OrgTx, itemId: string, key: string, at: Date): Promise<string[]> {
  const reworded = await rewordedOf(tx, itemId)
  const item = reworded ? await itemNow(tx, itemId) : null
  if (!reworded || !item) return []
  if (reworded.key !== key) throw new ApiError('conflict', 'The requirement was changed again. Read it, then try again.', { details: { reason: 'reworded' } })
  await keepAnew(tx, itemId, item, reworded.isBegun, at)
  return reworded.lines.map((l) => l.criterion)
}
