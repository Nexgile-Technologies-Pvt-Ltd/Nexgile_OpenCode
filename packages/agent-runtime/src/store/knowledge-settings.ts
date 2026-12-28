/**
 * How a knowledge base is searched (KBS-4): the next version with other settings, the index that some of them need, and the money for drafted answers.
 *
 * Another length of the parts needs every document of the newest version once more, cut in the new way. Each one comes to the shelf beside the one that
 * answers, with `knowledge_rereads` saying which of the two belong together, and stands in no edition. Changes go on meanwhile: a document that comes or
 * goes is planned again, or its new one goes. When every document has its new one, `openRebuilt` makes the next version of them in one step.
 */
import type { Decimal } from '../contracts/index.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import { type AboutBaseDocument, addVersion, type BaseRow, cutOf, type MadeBy, type Moved, type SearchSettings, type VersionRow } from './knowledge-bases.ts'
import { aboutFrom } from './knowledge-rows.ts'
import { saveableJson } from './saveable.ts'
import { deleteDocuments } from './search.ts'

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

export interface RebuildRow {
  base: string
  settings: SearchSettings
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
  const rows = await sqlOf(tx)<Omit<RebuildRow, 'settings' | 'madeBy'> & { settings: string; madeAs: MadeBy['kind']; maker: string }>`
    select base_id as base, settings::text as settings, made_as as "madeAs", made_by as maker, made_at as "madeAt", answers from knowledge_rebuilds
    where area_id = ${tx.area} and (${base}::text is null or base_id = ${base}) order by made_at, base_id`
  return all(rows).map(({ settings, madeAs, maker, ...row }) => ({ ...row, settings: JSON.parse(settings) as SearchSettings, madeBy: { kind: madeAs, id: maker } }))
}

/** From now on the documents are read for these settings. What was read for others before stays when it is cut in the same way. The base has to be held. */
export async function setRebuild(tx: AreaTx, base: Pick<BaseRow, 'id'>, { settings, madeBy, answers }: Pick<RebuildRow, 'settings' | 'madeBy' | 'answers'>, at: Date): Promise<void> {
  const before = await getRebuild(tx, base.id)
  if (before && cutOf(before.settings) !== cutOf(settings)) await dropRebuild(tx, base.id)
  await sqlOf(tx)`
    insert into knowledge_rebuilds (area_id, base_id, settings, made_as, made_by, made_at, answers)
    values (${tx.area}, ${base.id}, ${saveableJson(settings)}::text::jsonb, ${madeBy.kind}, ${madeBy.id}, ${at}, ${answers})
    on conflict (area_id, base_id) do update set settings = excluded.settings, made_as = excluded.made_as, made_by = excluded.made_by, made_at = excluded.made_at, answers = excluded.answers`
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
export async function planRereads(tx: AreaTx, base: BaseRow, settings: SearchSettings, at: Date, most: number): Promise<number> {
  const sql = sqlOf(tx)
  const left = all(await sql<{ document: string | null }>`
    delete from knowledge_rereads r where r.area_id = ${tx.area} and r.base_id = ${base.id}
      and not exists (select 1 from search_documents d where d.area_id = r.area_id and d.id = r.of and d.editions @> ${base.latest}::int) returning r.document_id::text as document`)
  await deleteDocuments(tx, left.flatMap(({ document }) => (document === null ? [] : [document])))
  return (await sql`
    insert into knowledge_rereads (area_id, of, base_id, added_at)
    select d.area_id, d.id, ${base.id}, ${at} from search_documents d
    where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.editions @> ${base.latest}::int and d.cut <> ${cutOf(settings)}
      and not exists (select 1 from knowledge_rereads r where r.area_id = d.area_id and r.of = d.id)
    order by d.name limit ${most} on conflict do nothing returning of`).length
}

export interface RereadRow {
  /** The document that is read again. */
  of: string
  base: string
  name: string
  title: string
  about: AboutBaseDocument
  /** With this one. More than one: a program has ended while it read this document. */
  tries: number
}

/** The next document to read again, for `holder` until `until`. */
export async function takeReread(tx: AreaTx, holder: string, now: Date, until: Date): Promise<RereadRow | null> {
  const sql = sqlOf(tx)
  const next = one(await sql<{ of: string }>`
    select of::text as of from knowledge_rereads where area_id = ${tx.area} and document_id is null and (held_until is null or held_until <= ${now}) order by added_at, of limit 1 for update skip locked`)
  if (!next) return null
  const row = one(await sql<Omit<RereadRow, 'about'> & { about: string }>`
    update knowledge_rereads r set held_by = ${holder}, held_until = ${until}, tries = r.tries + 1 from search_documents d
    where r.area_id = ${tx.area} and r.of = ${next.of}::uuid and d.area_id = r.area_id and d.id = r.of
    returning r.of::text as of, r.base_id as base, d.name, d.title, d.about::text as about, r.tries`)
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

export interface RebuildProgress {
  /** Of the newest version. */
  documents: number
  /** Those that have the new parts. */
  read: number
  /** Those of them that wait for their vectors. */
  waiting: number
}

/** `model`: the one that makes the vectors of this area. Null: there is none, so nothing waits for them. */
export async function rebuildProgress(tx: AreaTx, { shelf, latest }: Pick<BaseRow, 'shelf' | 'latest'>, settings: SearchSettings, model: string | null): Promise<RebuildProgress> {
  return one(await sqlOf(tx)<RebuildProgress>`
    select count(*)::int as documents, count(*) filter (where d.cut = ${cutOf(settings)} or r.document_id is not null)::int as read,
      count(*) filter (where r.document_id is not null and exists (
        select 1 from search_work w where w.area_id = r.area_id and w.document_id = r.document_id and w.model = ${model} and not w.gave_up))::int as waiting
    from search_documents d left join knowledge_rereads r on r.area_id = d.area_id and r.of = d.id
    where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${latest}::int`)!
}

/** The next version, with the new parts of every document and the settings that they were made for. Every document has to have them, and the base has to be held. */
export async function openRebuilt(tx: AreaTx, base: BaseRow, { settings, madeBy }: RebuildRow, at: Date): Promise<VersionRow> {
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
  return addVersion(tx, { ...base, settings }, { what: 'settings', backTo: null, madeBy, at }, { closed, opened })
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
