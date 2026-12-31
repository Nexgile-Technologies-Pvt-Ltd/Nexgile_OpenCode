/**
 * How a knowledge base is searched (KBS-4): the next version with other settings, the index that some of them need, and the money for drafted answers.
 *
 * Another length of the parts needs every document of the newest version once more, cut in the new way. Each one comes to the shelf beside the one that
 * answers, with `knowledge_rereads` saying which of the two belong together, and stands in no edition. Changes go on meanwhile: a document that comes or
 * goes is planned again, or its new one goes. When every document has its new one, `openRebuilt` makes the next version of them in one step.
 *
 * What an older reading of the program has made of the files is made again in the same way (`read_again`), with the settings that hold.
 */
import type { Decimal } from '../contracts/index.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { type AboutBaseDocument, addVersion, type BaseRow, cutOf, getBase, type MadeBy, type Moved, type SearchSettings, type VersionRow } from './knowledge-bases.ts'
import { aboutFrom, words } from './knowledge-rows.ts'
import { saveableJson } from './saveable.ts'
import { deleteDocuments, partsAreOfNow, READING } from './search.ts'

/** For a base without a version there is nothing to compare: its first one has these settings. The base has to be held. */
export async function setFirstSettings(tx: AreaTx, base: string, settings: SearchSettings, at: Date): Promise<void> {
  await sqlOf(tx)`update knowledge_bases set settings = ${saveableJson(settings)}::text::jsonb, changed_at = ${at} where area_id = ${tx.area} and id = ${base}`
}

/** The next version: the same documents, searched in another way. The base has to be held. It answers only after `letAnswer`. */
export const makeSettingsVersion = (tx: AreaTx, base: BaseRow, settings: SearchSettings, { madeBy, at }: { madeBy: MadeBy; at: Date }): Promise<VersionRow> =>
  addVersion(tx, { ...base, settings }, { what: 'settings', backTo: null, madeBy, at }, { closed: [], opened: [] })

/** Whether documents of the newest version would have to be cut again for these settings. */
export async function needsRebuild(tx: AreaTx, { shelf, latest }: Pick<BaseRow, 'shelf' | 'latest'>, settings: SearchSettings): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 from search_documents where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and editions @> ${latest}::int and cut <> ${cutOf(settings)} limit 1`).length > 0
}

/** How many documents of the newest version of each base were read with an older reading than the one of this program, by the shelf of the base. */
export async function countReadBefore(tx: AreaTx, bases: ReadonlyArray<Pick<BaseRow, 'shelf' | 'latest'>>): Promise<Map<string, number>> {
  if (bases.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ shelf: string; count: number }>`
    select b.shelf::text as shelf, d.count from jsonb_to_recordset(${JSON.stringify(bases.map(({ shelf, latest }) => ({ shelf, latest })))}::text::jsonb) as b (shelf uuid, latest int)
    cross join lateral (select count(*)::int as count from search_documents d where d.area_id = ${tx.area} and d.shelf_id = b.shelf and d.reading < ${READING} and d.editions @> b.latest) d where d.count > 0`)
  return new Map(rows.map(({ shelf, count }) => [shelf, count]))
}

/** Below the reading of every program: somebody has read more on the pages of the document since, or wants more of them now. */
const MORE_ON_PAGES = -1

/**
 * The documents of a base that are made of this file are read again (`basesToReadAgain`), or with `file` null all of them that have pages that are pictures.
 * How many. The base has to be held: a document of which the text is written at this moment is there afterwards.
 */
export async function wantPagesAgain(tx: AreaTx, { shelf, latest }: Pick<BaseRow, 'shelf' | 'latest'>, file: string | null): Promise<number> {
  return (await sqlOf(tx)`
    update search_documents set reading = ${MORE_ON_PAGES} where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and reading >= 0 and (editions @> ${latest}::int or isempty(editions))
      and (about->>'file' = ${file} or (${file}::text is null and (about ? 'recognised' or about->'noticed' @> '[{"code": "pictures"}]'))) returning id`).length
}

/**
 * The pages that are pictures in the documents of the newest version: how many there are, and on how many of them nobody has looked for everything yet.
 * `documents`: those that `wantPagesAgain` would have read again.
 */
export async function countScans(tx: AreaTx, { shelf, latest }: Pick<BaseRow, 'shelf' | 'latest'>): Promise<{ documents: number; pages: number; next: number }> {
  return one(await sqlOf(tx)<{ documents: number; pages: number; next: number }>`
    with scans as materialized (
      select id, about->>'file' as file from search_documents
      where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and editions @> ${latest}::int and (about ? 'recognised' or about->'noticed' @> '[{"code": "pictures"}]'))
    select (select count(*) from scans)::int as documents, count(*)::int as pages, (count(*) filter (where p.state is distinct from 'read'))::int as next
    from (select distinct file from scans) s
    join read_pages r on r.area_id = ${tx.area} and r.file_id = s.file and (r.state = 'read' or (r.state = 'failed' and r.why <> 'broken'))
    left join page_pieces p on p.area_id = r.area_id and p.file_id = r.file_id and p.page = r.page`)!
}

/** The base of a file, held until the transaction ends, before anything about its pages is written. Null: it belongs to none. */
export async function holdBaseOfFile(tx: AreaTx, file: string): Promise<BaseRow | null> {
  const base = await baseOfFile(tx, file)
  return base === null ? null : getBase(tx, base, { holds: true })
}
/** Null: it belongs to none, or it is not there. */
export async function baseOfFile(tx: AreaTx, file: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ base: string | null }>`select base_id as base from files where area_id = ${tx.area} and id = ${file}`)?.base ?? null
}
/** This document was made of what stood on its pages before. */
export async function hasMorePages(tx: AreaTx, document: string): Promise<void> {
  await sqlOf(tx)`update search_documents set reading = ${MORE_ON_PAGES} where area_id = ${tx.area} and id = ${document}::uuid`
}
/** The bases with such documents in their newest version, once nobody reads any more of their pages, and how many there are. None of which the documents are read again already. */
export async function basesToReadAgain(tx: AreaTx, now: Date): Promise<Array<{ base: string; documents: number }>> {
  return all(await sqlOf(tx)<{ base: string; documents: number }>`
    select b.id as base, d.documents from knowledge_bases b cross join lateral (
      select count(*)::int as documents, coalesce(bool_or(exists (select 1 from page_pieces p where p.area_id = d.area_id and p.file_id = d.about->>'file' and (p.state = 'reading' or (p.state = 'waiting' and p.due_at <= ${now})))), false) as goes_on
      from search_documents d where d.area_id = b.area_id and d.shelf_id = b.shelf_id and d.reading < 0 and d.editions @> b.latest
    ) d where b.area_id = ${tx.area} and d.documents > 0 and not d.goes_on and not exists (select 1 from knowledge_rebuilds r where r.area_id = b.area_id and r.base_id = b.id) order by b.id`)
}

export interface RebuildRow {
  base: string
  /** `settings`: the documents are cut for other ones. `read_again`: only what was read with an older reading is read again, for the settings of the base. */
  what: 'settings' | 'read_again'
  /** Of the version that it makes. Null: those of a base from before there were settings, which stay so. */
  settings: SearchSettings | null
  /** For `read_again`: so many had to be read again when it began. */
  documents: number | null
  /** For `read_again`: only the documents on whose pages more was read since, or is wanted now (`wantPagesAgain`). */
  pages: boolean
  madeBy: MadeBy
  madeAt: Date
  /** Its version answers at once. */
  answers: boolean
}

export async function getRebuild(tx: AreaTx, base: string): Promise<RebuildRow | null> {
  return (await listRebuilds(tx, base))[0] ?? null
}

/** Of all bases, or of one. */
export async function listRebuilds(tx: AreaTx, base: string | null = null): Promise<RebuildRow[]> {
  // settings can change while documents are read again for the ones of the base
  const rows = await sqlOf(tx)<Omit<RebuildRow, 'settings' | 'madeBy'> & { settings: string | null; madeAs: MadeBy['kind']; maker: string }>`
    select r.base_id as base, r.what, (case when r.what = 'read_again' then b.settings else r.settings end)::text as settings, r.documents, r.pages, r.made_as as "madeAs", r.made_by as maker, r.made_at as "madeAt", r.answers
    from knowledge_rebuilds r join knowledge_bases b on b.area_id = r.area_id and b.id = r.base_id
    where r.area_id = ${tx.area} and (${base}::text is null or r.base_id = ${base}) order by r.made_at, r.base_id`
  return all(rows).map(({ settings, madeAs, maker, ...row }) => ({ ...row, settings: settings === null ? null : (JSON.parse(settings) as SearchSettings), madeBy: { kind: madeAs, id: maker } }))
}

/** From now on the documents are read for these settings. What was read for others before stays when it is cut in the same way. The base has to be held. */
export async function setRebuild(tx: AreaTx, base: Pick<BaseRow, 'id'>, { what, settings, documents, pages = false, madeBy, answers }: Pick<RebuildRow, 'what' | 'documents' | 'madeBy' | 'answers'> & { settings: SearchSettings; pages?: boolean }, at: Date): Promise<void> {
  const before = await getRebuild(tx, base.id)
  if (before && cutOf(before.settings) !== cutOf(settings)) await dropRebuild(tx, base.id)
  await sqlOf(tx)`
    insert into knowledge_rebuilds (area_id, base_id, what, settings, documents, pages, made_as, made_by, made_at, answers)
    values (${tx.area}, ${base.id}, ${what}, ${saveableJson(settings)}::text::jsonb, ${documents}, ${pages}, ${madeBy.kind}, ${madeBy.id}, ${at}, ${answers})
    on conflict (area_id, base_id) do update set what = excluded.what, settings = excluded.settings, documents = excluded.documents, pages = excluded.pages, made_as = excluded.made_as, made_by = excluded.made_by, made_at = excluded.made_at, answers = excluded.answers`
}

/** With every document that was read for it. False: there was none. The base has to be held. */
export async function dropRebuild(tx: AreaTx, base: string): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`
    delete from search_documents where area_id = ${tx.area} and isempty(editions) and id in (
      select document_id from knowledge_rereads where area_id = ${tx.area} and base_id = ${base} and document_id is not null)`
  return (await sql`delete from knowledge_rebuilds where area_id = ${tx.area} and base_id = ${base} returning base_id`).length > 0
}

/** Documents of the newest version that have to be read again, at most `most` new ones at a time, and none any more that has left it. How many are new. The base has to be held. */
export async function planRereads(tx: AreaTx, base: BaseRow, { settings, pages }: Pick<RebuildRow, 'settings' | 'pages'>, at: Date, most: number): Promise<number> {
  const sql = sqlOf(tx)
  const left = all(await sql<{ document: string | null }>`
    delete from knowledge_rereads r where r.area_id = ${tx.area} and r.base_id = ${base.id}
      and not exists (select 1 from search_documents d where d.area_id = r.area_id and d.id = r.of and d.editions @> ${base.latest}::int) returning r.document_id::text as document`)
  await deleteDocuments(tx, left.flatMap(({ document }) => (document === null ? [] : [document])))
  return (await sql`
    insert into knowledge_rereads (area_id, of, base_id, added_at)
    select d.area_id, d.id, ${base.id}, ${at} from search_documents d
    where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.editions @> ${base.latest}::int and (d.cut <> ${cutOf(settings)} or d.reading < ${pages ? 0 : READING})
      and not exists (select 1 from knowledge_rereads r where r.area_id = d.area_id and r.of = d.id)
    order by d.name limit ${most} on conflict do nothing returning of`).length
}

export interface RereadRow {
  /** The document that is read again. */
  of: string
  base: string
  name: string
  title: string
  digest: string
  about: AboutBaseDocument
  /** With this one. More than one: a program has ended while it read this document. */
  tries: number
}

/** The next document to read again, for `holder` until `until`. */
export async function takeReread(tx: AreaTx, holder: string, now: Date, until: Date, not: readonly string[] = []): Promise<RereadRow | null> {
  const sql = sqlOf(tx)
  const next = one(await sql<{ of: string }>`
    select of::text as of from knowledge_rereads where area_id = ${tx.area} and document_id is null and (held_until is null or held_until <= ${now}) ${not.length > 0 ? partOf(tx)`and not of = any(${words(tx, not)}::uuid[])` : partOf(tx)``} order by added_at, of limit 1 for update skip locked`)
  if (!next) return null
  const row = one(await sql<Omit<RereadRow, 'about'> & { about: string }>`
    update knowledge_rereads r set held_by = ${holder}, held_until = ${until}, tries = r.tries + 1 from search_documents d
    where r.area_id = ${tx.area} and r.of = ${next.of}::uuid and d.area_id = r.area_id and d.id = r.of
    returning r.of::text as of, r.base_id as base, d.name, d.title, d.digest, d.about::text as about, r.tries`)
  return row && { ...row, about: aboutFrom(row.about) }
}

/** False: another program has it now, or nobody wants it any more. Then nothing of what was read may be written. */
export async function holdReread(tx: AreaTx, of: string, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_rereads set held_until = ${until} where area_id = ${tx.area} and of = ${of}::uuid and held_by = ${holder} and document_id is null returning of`).length > 0
}

/** Gives back what this program holds, for it was no attempt: the program ends, or somebody pressed Stop. */
export async function letGoRereads(tx: AreaTx, holder: string, of: string | null = null, until: Date | null = null): Promise<void> {
  await sqlOf(tx)`
    update knowledge_rereads set held_by = null, held_until = ${until}, tries = greatest(0, tries - 1) where area_id = ${tx.area} and held_by = ${holder} and document_id is null and (${of}::uuid is null or of = ${of}::uuid)`
}

/** Its text stands on the shelf in the new parts, as this document. */
export async function rereadDone(tx: AreaTx, of: string, document: string): Promise<void> {
  await sqlOf(tx)`update knowledge_rereads set document_id = ${document}::uuid, held_by = null, held_until = null where area_id = ${tx.area} and of = ${of}::uuid`
}

/** Its file gives the same text in the same parts as before, so it stays as it is, and nobody has to pay for its vectors once more. */
export async function rereadIsSame(tx: AreaTx, of: string): Promise<void> {
  await partsAreOfNow(tx, [of])
  await sqlOf(tx)`delete from knowledge_rereads where area_id = ${tx.area} and of = ${of}::uuid`
}

export interface RebuildProgress {
  /** Of the newest version, or for `read_again` those that had to be read again when it began. */
  documents: number
  /** Those that have the new parts, or the same ones as before. */
  read: number
  /** Those of them that wait for their vectors. */
  waiting: number
}

/** `model`: the one that makes the vectors of this area. Null: there is none, so nothing waits for them. */
export async function rebuildProgress(tx: AreaTx, { shelf, latest }: Pick<BaseRow, 'shelf' | 'latest'>, { what, settings, documents, pages }: Pick<RebuildRow, 'what' | 'settings' | 'documents' | 'pages'>, model: string | null): Promise<RebuildProgress> {
  const now = one(await sqlOf(tx)<RebuildProgress>`
    select count(*)::int as documents, count(*) filter (where (d.cut = ${cutOf(settings)} and d.reading >= ${pages ? 0 : READING}) or r.document_id is not null)::int as read,
      count(*) filter (where r.document_id is not null and exists (
        select 1 from search_work w where w.area_id = r.area_id and w.document_id = r.document_id and w.model = ${model} and not w.gave_up))::int as waiting
    from search_documents d left join knowledge_rereads r on r.area_id = d.area_id and r.of = d.id
    where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${latest}::int`)!
  if (what === 'settings') return now
  const left = now.documents - now.read
  const total = Math.max(documents ?? 0, left)
  return { documents: total, read: total - left, waiting: now.waiting }
}

/**
 * The next version, with the new parts of every document and the settings that they were made for. Every document has to have them, and the base has to
 * be held. Null: they were only read again, and every file gave what it gave before, so nothing is different.
 */
export async function openRebuilt(tx: AreaTx, base: BaseRow, { what, settings, madeBy }: RebuildRow, at: Date): Promise<VersionRow | null> {
  const sql = sqlOf(tx)
  const next = base.latest + 1
  // who may read a document can have changed since it was read again
  const opened = all(await sql<Moved>`
    update search_documents n set editions = int4multirange(int4range(${next}::int, null)), readers = o.readers
    from knowledge_rereads r join search_documents o on o.area_id = r.area_id and o.id = r.of
    where r.area_id = ${tx.area} and r.base_id = ${base.id} and o.editions @> ${base.latest}::int and n.area_id = r.area_id and n.id = r.document_id returning n.name, n.title, n.parts, n.words`)
  const closed = all(await sql<Moved>`
    update search_documents o set editions = o.editions * int4multirange(int4range(null, ${next}::int))
    from knowledge_rereads r where r.area_id = ${tx.area} and r.base_id = ${base.id} and r.document_id is not null and o.area_id = r.area_id and o.id = r.of and o.editions @> ${base.latest}::int
    returning o.name, o.title, o.parts, o.words`)
  await sql`delete from knowledge_rebuilds where area_id = ${tx.area} and base_id = ${base.id}`
  if (what === 'read_again' && opened.length === 0) return null
  return addVersion(tx, { ...base, settings }, { what, backTo: null, madeBy, at }, { closed, opened })
}

// --- The money for drafted answers ------------------------------------------------------------------------------------------

/** Sets aside what one draft can cost at the most. False: with it, the drafts of this day would cost more than `most`. */
export async function holdDraftMoney(tx: AreaTx, base: string, day: string, usd: Decimal, most: Decimal): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`insert into knowledge_draft_costs (area_id, base_id, day) select area_id, id, ${day}::text::date from knowledge_bases where area_id = ${tx.area} and id = ${base} on conflict do nothing`
  return (await sql`
    update knowledge_draft_costs set usd = usd + ${usd}::numeric, drafts = drafts + 1
    where area_id = ${tx.area} and base_id = ${base} and day = ${day}::text::date and usd + ${usd}::numeric <= ${most}::numeric returning base_id`).length > 0
}

/** What it really cost takes the place of what was set aside. */
export async function settleDraftMoney(tx: AreaTx, base: string, day: string, held: Decimal, spent: Decimal): Promise<void> {
  await sqlOf(tx)`
    update knowledge_draft_costs set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric) where area_id = ${tx.area} and base_id = ${base} and day = ${day}::text::date`
}

export async function draftCostOf(tx: AreaTx, base: string, day: string): Promise<{ usd: Decimal; drafts: number }> {
  return one(await sqlOf(tx)<{ usd: Decimal; drafts: number }>`
    select trim_scale(usd)::text as usd, drafts from knowledge_draft_costs where area_id = ${tx.area} and base_id = ${base} and day = ${day}::text::date`) ?? { usd: '0', drafts: 0 }
}
