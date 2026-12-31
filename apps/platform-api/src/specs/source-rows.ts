/**
 * TRC-1: what a change of a document, or a decision on a suggestion, does to the rows of its requirements' sources, in
 * the transaction of that change or decision. Apart from `requirement-sources.ts` (the service and its routes), so that
 * the co-editing service can use it without the routes.
 *
 * Locks, always in this order: the suggestion's row, the document's row, the sources' rows.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { followRememberedAnchors, kindOfAnchorId, placeAcceptedSource, sameAnchorWords, sourceAnchorsOf, splitSourceAnchors, type RememberedAnchor } from '@nexgile/spec-model'
import { NO_SOURCE_NAMED } from '@nexgile/spec-model/rule-certainty'
import { enqueueIfBehind } from './shared-requirements/queue.ts'
import { rememberTurnedDown } from './lost-programs/store.ts'
import { closeTakenOver } from './source-changes/rows.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A Postgres uuid[] literal (Bun binds a JS array as comma text). */
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('requirement_sources: not an id')
  return `{${ids.join(',')}}`
}

/**
 * Locks a document against another change of its sources or its Markdown copy, and answers the copy as it is then.
 * `no key update`, so that a transaction that wrote a suggestion of the document first (its foreign key) can take it
 * while another one did the same.
 */
export async function lockSourceDocument(tx: OrgTx, documentId: string): Promise<{ kind: SpecDocumentKind; markdown: string } | null> {
  const rows = await tx.named('specs.sources.lock_document')<{ kind: SpecDocumentKind; markdown: string }>`
    select kind, markdown from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for no key update`
  return rows[0] ?? null
}

/**
 * The document's sources follow their places from the text `previous` to `markdown` (`materializeInTx`, the document's
 * row locked): one whose place is gone keeps its last ID and words with `anchor_gone_at`, and comes back with its
 * words. A source that waits with a suggestion is placed when the suggestion is accepted: its place may not be in the
 * text yet. A criterion that was split in two has its sources at both (LNK-3), and once again when the two become one.
 */
export async function followSourcesInTx(tx: OrgTx, input: { documentId: string; kind: SpecDocumentKind; previous: string; markdown: string }): Promise<void> {
  const rows = await tx.named('specs.sources.places')<{ anchor: string; text: string; gone: boolean }>`
    select anchor, anchor_text as text, anchor_gone_at is not null as gone from requirement_sources
    where org_id = ${tx.orgId} and document_id = ${input.documentId} and removed_at is null and activated_at is not null
    group by 1, 2, 3`
  if (rows.length === 0) return
  const [before, after] = [sourceAnchorsOf(input.previous, input.kind), sourceAnchorsOf(input.markdown, input.kind)]
  const moved = followRememberedAnchors(rows, before, after)
  const changes = rows.flatMap((from, i) => {
    const to = moved[i]!
    return from.anchor === to.anchor && from.text === to.text && from.gone === to.gone ? [] : [{ from, to }]
  })
  if (changes.length === 0) return
  // before the rows move: the copies are of what stands at the old place
  if (changes.some(({ from, to }) => !from.gone && !to.gone && from.text !== to.text)) await splitSourcesInTx(tx, input.documentId, changes.map((c) => c.from), splitSourceAnchors(before, after))
  // all at once: 1.2 may become 1.3 while 1.3 becomes 1.4
  await tx.named('specs.sources.follow')`
    update requirement_sources r set anchor = c.anchor, anchor_text = c.text, anchor_gone_at = case when c.gone then coalesce(r.anchor_gone_at, now()) end
    from jsonb_to_recordset((${{ v: changes.map((c) => ({ was: c.from.anchor, was_text: c.from.text, was_gone: c.from.gone, ...c.to })) }}::jsonb) -> 'v')
      as c (was text, was_text text, was_gone boolean, anchor text, text text, gone boolean)
    where r.org_id = ${tx.orgId} and r.document_id = ${input.documentId} and r.removed_at is null and r.activated_at is not null
      and r.anchor = c.was and r.anchor_text = c.was_text and (r.anchor_gone_at is not null) = c.was_gone`
  if (changes.some(({ from, to }) => !from.gone && to.gone)) await joinSourcesInTx(tx, input.documentId, splitSourceAnchors(after, before))
}

/** Sources that speak of one place: a question that is open there, why the agent concluded it, and a text it shares with another project. */
const OF_ONE_PLACE = '{open_point,conclusion,shared}'

/**
 * The sources of a criterion that was split stand at each of its pieces too, with all that is known of them: named by the same person at
 * the same time, which is also what tells the copies of one source.
 */
async function splitSourcesInTx(tx: OrgTx, documentId: string, places: readonly RememberedAnchor[], split: ReturnType<typeof splitSourceAnchors>): Promise<void> {
  const pieces = places.flatMap((from) => (from.gone ? [] : (split.get(from.anchor) ?? []).map(({ id, text }) => ({ was: from.anchor, was_text: from.text, anchor: id, text }))))
  if (pieces.length === 0) return
  await tx.named('specs.sources.split')`
    with copies as materialized (
      select r.id as old, gen_random_uuid() as id, c.anchor, c.text
      from jsonb_to_recordset((${{ v: pieces }}::jsonb) -> 'v') as c (was text, was_text text, anchor text, text text)
      join requirement_sources r on r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.anchor = c.was and r.anchor_text = c.was_text
      where r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null and r.kind <> all(${OF_ONE_PLACE}::text[])
    ), sources as (
      insert into requirement_sources select (jsonb_populate_record(r, jsonb_build_object('id', c.id, 'anchor', c.anchor, 'anchor_text', c.text))).*
      from copies c join requirement_sources r on r.org_id = ${tx.orgId} and r.id = c.old
    ), files as (
      insert into requirement_source_files select (jsonb_populate_record(x, jsonb_build_object('source_id', c.id))).*
      from copies c join requirement_source_files x on x.org_id = ${tx.orgId} and x.source_id = c.old
    ), code as (
      insert into requirement_source_code select (jsonb_populate_record(x, jsonb_build_object('source_id', c.id))).*
      from copies c join requirement_source_code x on x.org_id = ${tx.orgId} and x.source_id = c.old
    ), frames as (
      insert into requirement_source_frames select (jsonb_populate_record(x, jsonb_build_object('source_id', c.id))).*
      from copies c join requirement_source_frames x on x.org_id = ${tx.orgId} and x.source_id = c.old
    ), config_rows as (
      insert into requirement_source_config_rows select (jsonb_populate_record(x, jsonb_build_object('source_id', c.id))).*
      from copies c join requirement_source_config_rows x on x.org_id = ${tx.orgId} and x.source_id = c.old
    )
    insert into requirement_source_measurements select (jsonb_populate_record(x, jsonb_build_object('source_id', c.id))).*
    from copies c join requirement_source_measurements x on x.org_id = ${tx.orgId} and x.source_id = c.old`
}

/** The other way: of a criterion that became one with its neighbour, a source that the neighbour has as well is not kept as one whose place is gone. */
async function joinSourcesInTx(tx: OrgTx, documentId: string, joined: ReturnType<typeof splitSourceAnchors>): Promise<void> {
  const pieces = [...joined].flatMap(([into, gone]) => gone.map(({ id, text }) => ({ was: id, was_text: text, into })))
  if (pieces.length === 0) return
  await tx.named('specs.sources.join')`
    update requirement_sources r set removed_at = now()
    from jsonb_to_recordset((${{ v: pieces }}::jsonb) -> 'v') as c (was text, was_text text, "into" text)
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.anchor = c.was and r.anchor_text = c.was_text
      and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is not null
      and exists (select 1 from requirement_sources o where o.org_id = r.org_id and o.document_id = r.document_id and o.anchor = c."into" and o.id <> r.id
        and o.removed_at is null and o.activated_at is not null and o.anchor_gone_at is null
        and (o.kind, o.created_at, o.activated_at) = (r.kind, r.created_at, r.activated_at)
        and (o.created_by, o.file_id, o.quote_sha256, o.url, o.ref_id, o.part) is not distinct from (r.created_by, r.file_id, r.quote_sha256, r.url, r.ref_id, r.part))`
}

/** The sources that count in a document now, as a version keeps them: `[{ id, a: the place }]`. `documentId`: an id, or a column of the caller's statement. */
export function activeSourcesOf(tx: OrgTx, documentId: string | ReturnType<OrgTx['fragment']>) {
  return tx.fragment`coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'a', r.anchor) order by r.id) from requirement_sources r
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null), '[]'::jsonb)`
}

// ── a suggestion's decision ─────────────────────────────────────────────────

/** Whether any source waits with one of these suggestions (its decision then reads the document's text before and after). */
export async function sourcesWaitWith(tx: OrgTx, suggestionIds: readonly string[]): Promise<boolean> {
  if (suggestionIds.length === 0) return false
  const rows = await tx.named('specs.sources.waiting')<{ waiting: boolean }>`
    select exists (select 1 from requirement_sources where org_id = ${tx.orgId} and suggestion_id = any(${uuidArray(suggestionIds)}::uuid[]) and activated_at is null) as waiting`
  return rows[0]?.waiting === true
}

export interface AcceptedSuggestions {
  documentId: string
  /** The suggestions accepted together; `changed`: its text is no longer the text it was made with. */
  suggestions: ReadonlyArray<{ id: string; changed: boolean }>
  /** The document's text before and after they were accepted. */
  before: string
  after: string
  /** Whether the document's stored copy has the change (false: it is written by the room's next copy). */
  stored: boolean
}

/**
 * The sources that waited with accepted suggestions count from now on, in the transaction of the decision. Each stands
 * at its place in the text as it is now (`placeAcceptedSource`): under another ID when the suggestion was placed or
 * numbered differently, and gone (`anchor_gone_at`) when the place was taken out of the suggestion before it was
 * accepted. `text_changed` when its words are no longer those the source was named for. One the place has already
 * (another suggestion named it too) is not kept twice. TRC-2: a source whose file changed gives way to one that names the
 * words of today at the same place. The outcome of an open point takes the point's own place (REG-4: what holds instead
 * of a wrong assumption, once the requirement says so).
 */
export async function activateSourcesInTx(tx: OrgTx, input: AcceptedSuggestions, now: Date): Promise<number> {
  const document = await lockSourceDocument(tx, input.documentId)
  if (!document) return 0
  const ids = uuidArray(input.suggestions.map((s) => s.id))
  const rows = await tx.named('specs.sources.proposed')<{ id: string; suggestionId: string; anchor: string; text: string; shared: boolean }>`
    select id, suggestion_id as "suggestionId", anchor, anchor_text as text, kind = 'shared' as shared from requirement_sources
    where org_id = ${tx.orgId} and document_id = ${input.documentId} and suggestion_id = any(${ids}::uuid[]) and activated_at is null
    order by id for update`
  if (rows.length === 0) return 0
  const changed = new Set(input.suggestions.filter((s) => s.changed).map((s) => s.id))
  const before = sourceAnchorsOf(input.before, document.kind)
  const after = sourceAnchorsOf(input.after, document.kind)
  const placed = rows.map((r) => {
    const place = placeAcceptedSource(r.anchor, r.text, before, after)
    // a heading's or a requirement's own words say nothing about the text under it
    const other = !place || !sameAnchorWords(place.text, r.text) || (changed.has(r.suggestionId) && kindOfAnchorId(place.id) !== 'criterion')
    return { anchor: place?.id ?? r.anchor, text: place?.text ?? r.text, gone: !place, other }
  })
  // someone typed between the change and this lock: from the accepted text to the text of now
  const at = input.stored && document.markdown !== input.after ? followRememberedAnchors(placed, after, sourceAnchorsOf(document.markdown, document.kind)) : placed
  await tx.named('specs.sources.activate')`
    update requirement_sources r set activated_at = ${now}, anchor = c.anchor, anchor_text = c.text, text_changed = c.other, anchor_gone_at = case when c.gone then ${now}::timestamptz end
    from jsonb_to_recordset((${{ v: rows.map((r, i) => ({ id: r.id, anchor: at[i]!.anchor, text: at[i]!.text, gone: at[i]!.gone, other: placed[i]!.other })) }}::jsonb) -> 'v')
      as c (id uuid, anchor text, text text, gone boolean, other boolean)
    where r.org_id = ${tx.orgId} and r.id = c.id`
  await tx.named('specs.sources.point_settled')`
    update requirement_sources p set removed_at = ${now} from requirement_sources r
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) and r.kind = 'statement' and r.ref_id is not null and r.anchor_gone_at is null
      and p.org_id = r.org_id and p.document_id = r.document_id and p.anchor = r.anchor and p.kind = 'open_point' and p.ref_id = r.ref_id and p.removed_at is null and p.activated_at is not null`
  const twice = await tx.named('specs.sources.activated_twice')<{ id: string }>`
    delete from requirement_sources r where r.org_id = ${tx.orgId} and r.document_id = ${input.documentId} and r.id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) and exists (
      select 1 from requirement_sources o where o.org_id = r.org_id and o.document_id = r.document_id and (o.activated_at, o.id) < (r.activated_at, r.id) and o.removed_at is null
        and o.anchor = r.anchor and (o.anchor_gone_at is null) = (r.anchor_gone_at is null) and o.kind = r.kind and o.file_id is not distinct from r.file_id and o.file_version is not distinct from r.file_version
        and o.missing_file_id is not distinct from r.missing_file_id and o.ref_id is not distinct from r.ref_id and o.url is not distinct from r.url and o.quote_sha256 is not distinct from r.quote_sha256
        and (o.wording_key is null or r.wording_key is null or o.wording_key = r.wording_key))
    returning r.id`
  const doubled = new Set(twice.map((r) => r.id))
  const kept = rows.flatMap((r) => (doubled.has(r.id) ? [] : [r.id]))
  await replaceSourcesInTx(tx, input.documentId, kept, now)
  await closeTakenOver(tx, input.documentId, kept, now)
  // SGN-6: the requirement may have a newer version than the one that waited here
  const shared = rows.flatMap((r) => (r.shared && !doubled.has(r.id) ? [r.id] : []))
  if (shared.length > 0) await enqueueIfBehind(tx, shared, now.getTime())
  return rows.length - twice.length
}

/**
 * RUL-2: what sources that count from now on (`ids`) take the place of, so that a rule never says two things: the same
 * lines of code named for earlier words of the rule (or what a push made of these lines), and an older conclusion once lines or
 * a new conclusion are named.
 * DPH-4: that no source was named for a rule is over with the first one of any kind.
 * SGN-6: and another version of the same shared requirement.
 * IMP-8: and earlier values of the same measurement, whose target this one is now.
 * DBR-2: and an earlier value of the same cell of a configuration table: accepting a change that names the value of now closes the entry of the old one.
 * Versions keep the ones they had.
 */
export async function replaceSourcesInTx(tx: OrgTx, documentId: string, ids: readonly string[], now: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.sources.replace')`
    update requirement_sources o set removed_at = ${now}
    where o.org_id = ${tx.orgId} and o.document_id = ${documentId} and o.kind in ('code', 'conclusion', 'shared', 'measurement', 'config_row') and o.removed_at is null and o.activated_at is not null and o.id <> all(${uuidArray(ids)}::uuid[])
      and exists (
        select 1 from requirement_sources r
        where r.org_id = o.org_id and r.id = any(${uuidArray(ids)}::uuid[]) and r.document_id = o.document_id and r.anchor = o.anchor and r.activated_at is not null and r.anchor_gone_at is null
          and case when o.kind = 'conclusion' and o.quote = any(string_to_array(${Object.values(NO_SOURCE_NAMED).join('\n')}, chr(10))) then r.kind <> 'open_point'
            when o.kind = 'shared' then r.kind = 'shared' and r.ref_id = o.ref_id
            when o.kind = 'measurement' then r.kind = 'measurement' and exists (
              select 1 from requirement_source_measurements was join requirement_source_measurements is_now on is_now.org_id = was.org_id and is_now.source_id = r.id
              where was.org_id = o.org_id and was.source_id = o.id and was.name_key = is_now.name_key)
            when o.kind = 'config_row' then r.kind = 'config_row' and exists (
              select 1 from requirement_source_config_rows was join requirement_source_config_rows is_now on is_now.org_id = was.org_id and is_now.source_id = r.id
              where was.org_id = o.org_id and was.source_id = o.id and was.table_id = is_now.table_id and was.key = is_now.key and was.column_name = is_now.column_name)
            else r.wording_key is not null and (o.kind = 'conclusion' or (r.kind = 'code' and o.wording_key is distinct from r.wording_key and (r.quote_sha256 = o.quote_sha256 or exists (
              select 1 from requirement_source_code was join requirement_source_code is_now on is_now.org_id = was.org_id and is_now.source_id = r.id
              where was.org_id = o.org_id and was.source_id = o.id and was.state = 'changed' and is_now.repository = was.repository and is_now.path = coalesce(was.now_path, was.path)
                and is_now.line_from <= was.now_line_to and is_now.line_to >= was.now_line_from)))) end)`
}

/**
 * The sources that waited with suggestions that were rejected, withdrawn or outdated go with them. DBR-10: a rejected rule of a
 * screen that somebody looked at is remembered at the screen, so that it is not suggested again.
 */
export async function dropSourcesInTx(tx: OrgTx, suggestionIds: readonly string[], { rejected = false }: { rejected?: boolean } = {}): Promise<void> {
  if (suggestionIds.length === 0) return
  const ids = uuidArray(suggestionIds)
  if (rejected) await rememberTurnedDown(tx, ids)
  await tx.named('specs.sources.drop')`
    delete from requirement_sources where org_id = ${tx.orgId} and suggestion_id = any(${ids}::uuid[]) and activated_at is null`
}
