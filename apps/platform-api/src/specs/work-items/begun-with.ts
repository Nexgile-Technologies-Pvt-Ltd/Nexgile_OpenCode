/**
 * What the requirements of an item said when the work on it began (docs/specs/work-items.md#when-a-requirement-changes). A requirement
 * is agreed and somebody builds it; then 30 days become 14. The item is still about criterion 1.2, but not about what was built.
 *
 * - An item keeps the words of each criterion of its spec that it names, or has with a whole requirement, from when it got it. They are
 *   kept anew when somebody begins to work on it, or takes a finished one up again: they read what it says then.
 * - Each new text of the requirements says at once of which items the words are others (`followWordsInTx`, in the transaction that stores
 *   it), so that no list has to read a document. The words that come back take the mark away.
 * - The mark goes when somebody says that the item still fits (`sayItFits`), and nothing else changes: no status, no tick, no text.
 * - Rules of a feature that an item without a spec names are followed on the feature's page, and items of before migration 0556 say nothing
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
  /** What makes the words of a criterion others than those of before (`wordingKey`). */
  keys: ReadonlyMap<string, string>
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
  return { criteria, wholes, keys: new Map([...criteria].map(([id, text]) => [id, wordingKey(text)])) }
}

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

interface Kept extends Place {
  /** Null for a criterion that came to a whole requirement since. */
  words: string | null
}

/**
 * What an item was begun with beside what the document says now. Numbers are places and no names: a criterion that is written before others
 * gives them the next ones, and one that is deleted those before. What the item had already is no news under another number, as long as the
 * item has that number too.
 */
function compared(rows: readonly Kept[], said: Said) {
  const had = new Set(rows.map((r) => r.criterion))
  const ofWholes = [...new Set(rows.flatMap((r) => r.whole ?? []))].flatMap((whole) => (said.wholes.get(whole) ?? []).map((criterion) => ({ criterion, whole })))
  const own = [...had, ...ofWholes.map((p) => p.criterion)]
  const kept = new Set(rows.flatMap((r) => (r.words === null ? [] : wordingKey(r.words))))
  const isKept = (id: string) => kept.has(said.keys.get(id) ?? '')
  // the item's own numbers last: where the same words stand twice, its own place counts
  const places = new Map([...said.keys.keys(), ...own].flatMap((id) => (said.keys.has(id) ? [[said.keys.get(id)!, id] as const] : [])))
  const has = new Set(own)
  const placeOf = (r: Kept) => (r.words === null ? undefined : places.get(wordingKey(r.words)))
  return {
    /** A criterion that came to a whole requirement and is there no more, or is one that the item had. */
    isGone: (r: Kept) => r.words === null && (!said.keys.has(r.criterion) || isKept(r.criterion)),
    isOther(r: Kept): boolean {
      if (r.words === null) return true
      if (said.keys.get(r.criterion) === wordingKey(r.words)) return false
      const place = placeOf(r)
      return !(place !== undefined && has.has(place) && (!said.keys.has(r.criterion) || isKept(r.criterion)))
    },
    /** Where the words of then stand now, under another number. */
    movedTo: (r: Kept) => placeOf(r),
    /** What came to its whole requirements. */
    fresh: ofWholes.filter((p) => !had.has(p.criterion) && !isKept(p.criterion)),
  }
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

/** What each transaction has read, by spec, and the sums of those texts. A plan of 300 lines makes 300 items in one, and to read a long document takes longer than to make an item. */
const readIn = new WeakMap<OrgTx, Map<string, { sums: string; said: Said }>>()

async function saidBy(tx: OrgTx, specId: string): Promise<Said> {
  const known = readIn.get(tx)?.get(specId)
  if (known) {
    const [now] = await tx.named('specs.begun_with.sums')<{ sums: string | null }>`
      select string_agg(markdown_sha256, ' ' order by kind desc) as sums from spec_documents
      where org_id = ${tx.orgId} and spec_id = ${specId} and kind in ('requirements', 'bugfix') and deleted_at is null`
    if ((now?.sums ?? '') === known.sums) return known.said
  }
  const documents = await tx.named('specs.begun_with.documents')<{ kind: string; markdown: string; sum: string }>`
    select kind, markdown, markdown_sha256 as sum from spec_documents
    where org_id = ${tx.orgId} and spec_id = ${specId} and kind in ('requirements', 'bugfix') and deleted_at is null order by kind desc`
  const said = saidIn(documents)
  if (!readIn.has(tx)) readIn.set(tx, new Map())
  readIn.get(tx)!.set(specId, { sums: documents.map((d) => d.sum).join(' '), said })
  return said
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
async function keepAnew(tx: OrgTx, itemId: string, item: ItemNow, isBegun: boolean, at: Date, isMade = false): Promise<void> {
  if (!isMade) await tx.named('specs.begun_with.forget')`delete from work_item_requirement_words where org_id = ${tx.orgId} and work_item_id = ${itemId}`
  if (item.named.length === 0) return
  const said = await saidBy(tx, item.specId)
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
  if (isMade || (moved && isBegun && (BEGINS_ANEW.has(moved.old) || !item.hasBegun))) return await keepAnew(tx, itemId, item, isBegun, at, isMade)
  // nobody works on it any more, and whoever takes it reads it anew
  if (moved && !isBegun && BEGINS_ANEW.has(item.status))
    await tx.named('specs.begun_with.given_back')`update work_item_requirement_words set is_begun = false where org_id = ${tx.orgId} and work_item_id = ${itemId} and is_begun`
  if (!hasOthers) return
  await tx.named('specs.begun_with.not_named')`
    delete from work_item_requirement_words where org_id = ${tx.orgId} and work_item_id = ${itemId} and coalesce(whole, criterion_id) <> all(${textArray(item.named)}::text[])`
  const said = await saidBy(tx, item.specId)
  await keep(tx, itemId, item.specId, placesOf(item.named, said), said, isBegun, at)
  // with other numbers beside them, words that had moved may be the item's again
  await mark(tx, item.specId, said, itemId)
}

/** Whether items rest on what this document says: only then a new text of it has something to follow. `d` is `spec_documents`. */
export const hasKeptWords = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  (d.kind in ('requirements', 'bugfix') and exists (select 1 from work_item_requirement_words k where k.org_id = d.org_id and k.spec_id = d.spec_id))`

/**
 * The requirements of a spec have a new text: marks each criterion of an item that says something else by now or is gone, and takes the mark
 * off where the old words are back. A criterion that comes to a whole requirement is marked too: nobody built it. (An item that is begun in
 * the same moment keeps the text of before; the next text puts its marks right.)
 */
export const followWordsInTx = (tx: OrgTx, input: { specId: string; kind: string; markdown: string }): Promise<void> => mark(tx, input.specId, saidIn([input]))

/** Marks each criterion kept of the items of the spec (or of one of them) as it stands beside what is said now. */
async function mark(tx: OrgTx, specId: string, said: Said, itemId: string | null = null): Promise<void> {
  const rows = await tx.named('specs.begun_with.rows')<{ item: string; criterion: string; whole: string | null; words: string | null; isMarked: boolean; isBegun: boolean }>`
    select work_item_id as item, criterion_id as criterion, whole, words, changed_at is not null as "isMarked", is_begun as "isBegun"
    from work_item_requirement_words where org_id = ${tx.orgId} and spec_id = ${specId} and work_item_id = coalesce(${itemId}::uuid, work_item_id) order by work_item_id, criterion_id`
  if (rows.length === 0) return
  const turned: Array<{ item: string; criterion: string; marked: boolean }> = []
  const gone: Array<{ item: string; criterion: string }> = []
  const fresh: Array<{ item: string; criterion: string; whole: string; begun: boolean }> = []
  for (const [item, own] of Map.groupBy(rows, (r) => r.item)) {
    const now = compared(own, said)
    for (const r of own) {
      if (now.isGone(r)) gone.push({ item, criterion: r.criterion })
      else if (now.isOther(r) !== r.isMarked) turned.push({ item, criterion: r.criterion, marked: !r.isMarked })
    }
    const begun = own.some((r) => r.isBegun)
    fresh.push(...now.fresh.slice(0, Math.max(0, MOST - own.length)).map((p) => ({ item, ...p, begun })))
  }
  if (turned.length > 0)
    await tx.named('specs.begun_with.mark')`
      update work_item_requirement_words k set changed_at = case when t.marked then now() end
      from jsonb_to_recordset((${{ v: turned }}::jsonb) -> 'v') as t(item uuid, criterion text, marked boolean)
      where k.org_id = ${tx.orgId} and k.work_item_id = t.item and k.criterion_id = t.criterion`
  if (gone.length > 0)
    await tx.named('specs.begun_with.came_and_went')`
      delete from work_item_requirement_words k using jsonb_to_recordset((${{ v: gone }}::jsonb) -> 'v') as t(item uuid, criterion text)
      where k.org_id = ${tx.orgId} and k.work_item_id = t.item and k.criterion_id = t.criterion`
  if (fresh.length > 0)
    await tx.named('specs.begun_with.new_criteria')`
      insert into work_item_requirement_words (org_id, work_item_id, spec_id, criterion_id, whole, words, is_begun, changed_at)
      select ${tx.orgId}, f.item, ${specId}, f.criterion, f.whole, null, f.begun, now()
      from jsonb_to_recordset((${{ v: fresh }}::jsonb) -> 'v') as f(item uuid, criterion text, whole text, begun boolean)
      on conflict do nothing`
}

/** The criteria of `w`, a work item that somebody has begun, that say something else than they did then: as many as a list names. */
export const rewordedIds = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  select k.criterion_id from work_item_requirement_words k where k.org_id = w.org_id and k.work_item_id = w.id and k.is_begun and k.changed_at is not null
  order by nullif(regexp_replace(split_part(k.criterion_id, '.', 1), '[^0-9]', '', 'g'), '')::numeric, nullif(regexp_replace(split_part(k.criterion_id, '.', 2), '[^0-9]', '', 'g'), '')::numeric, k.criterion_id
  limit ${WORK_ITEM_LIMITS.rewordedNamed}`

/** How long a text that nobody ever approved is left alone before it counts as settled: who writes it is not done with every sentence. */
const QUIET_MS = 10 * 60_000

/**
 * The requirements of `w` are settled: approved, or, where nobody ever approved them, left alone for a while. While they are open again the
 * people who build are not called to words that are still being written; their items say already that something changed.
 */
export const wordsAreSettled = (tx: Pick<OrgTx, 'fragment'>, now: Date) => tx.fragment`exists (
  select 1 from spec_documents d where d.org_id = w.org_id and d.spec_id = w.spec_id and d.kind in ('requirements', 'bugfix') and d.deleted_at is null
    and (d.lock = 'approved' or (d.updated_at <= ${new Date(now.getTime() - QUIET_MS)}
      and not exists (select 1 from spec_phase_reopens o where o.org_id = d.org_id and o.spec_id = d.spec_id and o.phase = d.kind))))`

export interface RewordedItem {
  id: string
  projectId: string
  projectKey: string
  key: string
  assigneeId: string
  /** The same as long as its criteria say the same. */
  words: string
}

/**
 * The items of the spec that somebody builds now, whose requirements say something else than when they began, and who has not been told of
 * these words: they are kept as told with it, so that approving once more, for another sentence, says nothing twice.
 */
export async function rewordedToTell(tx: OrgTx, specId: string): Promise<RewordedItem[]> {
  const rows = await tx.named('specs.begun_with.to_tell')<Omit<RewordedItem, 'words'> & { criteria: Array<{ id: string; told: string | null }> }>`
    select w.id, w.project_id as "projectId", sp.key as "projectKey", sp.key || '-' || w.number::text as key, w.assignee_user_id as "assigneeId", k.criteria
    from work_items w join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
    cross join lateral (
      select json_agg(json_build_object('id', x.criterion_id, 'told', x.told) order by x.criterion_id) as criteria from work_item_requirement_words x
      where x.org_id = w.org_id and x.work_item_id = w.id and x.is_begun and x.changed_at is not null) k
    where w.org_id = ${tx.orgId} and w.spec_id = ${specId} and w.assignee_user_id is not null and w.status in ('in_progress', 'in_review', 'blocked') and k.criteria is not null
    order by w.number`
  if (rows.length === 0) return []
  const said = await saidBy(tx, specId)
  const keyOf = (id: string) => said.keys.get(id) ?? wordingKey('')
  const news = rows.filter((r) => r.criteria.some((c) => c.told !== keyOf(c.id)))
  if (news.length === 0) return []
  await tx.named('specs.begun_with.told')`
    update work_item_requirement_words k set told = t.words
    from jsonb_to_recordset((${{ v: news.flatMap((r) => r.criteria.map((c) => ({ item: r.id, criterion: c.id, words: keyOf(c.id) }))) }}::jsonb) -> 'v') as t(item uuid, criterion text, words text)
    where k.org_id = ${tx.orgId} and k.work_item_id = t.item and k.criterion_id = t.criterion`
  return news.map(({ criteria, ...r }) => ({ ...r, words: wordingKey(criteria.map((c) => `${c.id} ${keyOf(c.id)}`).join('\n')) }))
}

/** The criteria of the item that say something else than when the work on it began (or, before that, when the item got them); null when none does. */
export async function rewordedOf(tx: OrgTx, itemId: string): Promise<WorkItemReworded | null> {
  const rows = await tx.named('specs.begun_with.of_item')<Kept & { specId: string; since: Date | null; isBegun: boolean }>`
    select k.spec_id as "specId", k.criterion_id as criterion, k.whole, k.words, k.changed_at as since, k.is_begun as "isBegun"
    from work_item_requirement_words k join specs s on s.org_id = k.org_id and s.id = k.spec_id and s.deleted_at is null
    where k.org_id = ${tx.orgId} and k.work_item_id = ${itemId}
      and exists (select 1 from work_item_requirement_words c where c.org_id = k.org_id and c.work_item_id = k.work_item_id and c.changed_at is not null)
    order by k.criterion_id limit ${MOST}`
  if (rows.length === 0) return null
  const said = await saidBy(tx, rows[0]!.specId)
  const now = compared(rows, said)
  const lines = rows
    .flatMap((r) => {
      if (r.since === null || now.isGone(r) || !now.isOther(r)) return []
      const movedTo = now.movedTo(r)
      return [{ criterion: r.criterion, then: r.words, now: said.criteria.get(r.criterion) ?? null, since: r.since.toISOString(), ...(movedTo ? { movedTo } : {}) }]
    })
    .sort((a, b) => a.criterion.localeCompare(b.criterion, 'en', { numeric: true }))
  if (lines.length === 0) return null
  const key = wordingKey(lines.map((l) => `${l.criterion} ${l.now === null ? '' : wordingKey(l.now)}`).join('\n'))
  return { isBegun: rows.some((r) => r.isBegun), key, lines }
}

/**
 * Somebody read what changed and says that the item still fits: from now on it is about these words. `key` is of the words that they read:
 * 409 `conflict` (`reason: 'changed_again'`) when it says something else again by now. Answers the criteria that had others.
 */
export async function sayItFits(tx: OrgTx, itemId: string, key: string, at: Date): Promise<string[]> {
  const reworded = await rewordedOf(tx, itemId)
  const item = reworded ? await itemNow(tx, itemId) : null
  if (!reworded || !item) return []
  if (reworded.key !== key) throw new ApiError('conflict', 'The requirement was changed again. Read it, then try again.', { details: { reason: 'changed_again' } })
  await keepAnew(tx, itemId, item, reworded.isBegun, at)
  return reworded.lines.map((l) => l.criterion)
}
