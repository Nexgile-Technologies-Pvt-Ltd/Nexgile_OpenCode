/**
 * Questions of a knowledge base whose answer is known (KBS-5): what people ask, and which parts of the documents somebody has marked as the right or the
 * wrong ones for it. A mark names a part by its document and its text. The number of a part is another one as soon as somebody changes the document.
 */
import { createHash } from 'node:crypto'
import { comparable } from '@nexgile/agent-spec/documents'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { BaseDocumentRow, BaseRow, MadeBy } from './knowledge-bases.ts'
import { documentColumns, type RawDocument, toDocument, words } from './knowledge-rows.ts'
import { saveableJson } from './saveable.ts'

export interface Mark {
  /** Of the document. */
  name: string
  /** As it was called when somebody marked it. */
  title: string
  place: string
  /** The text that was marked. Null: any part of the document. */
  passage: string | null
  isRight: boolean
}

/** `search`: somebody has marked what a search found. `hand`: somebody has written it. `file`: it came with others in a table. `model`: a model has drafted it. */
export type QuestionFrom = 'search' | 'hand' | 'file' | 'model'

export interface KnownQuestionRow {
  id: string
  question: string
  /** `draft`: a model has written it, and no person has said yet that it is good. It is not measured. */
  state: 'known' | 'draft'
  from: QuestionFrom
  madeBy: MadeBy
  madeAt: Date
  /** Of its words or its marks. */
  changedAt: Date
  marks: Mark[]
  /** What a model has made up to search with, and how long that took. */
  draft: { text: string; ms: number } | null
}

interface RawQuestion extends Omit<KnownQuestionRow, 'madeBy' | 'marks' | 'draft'> {
  madeAs: MadeBy['kind']
  maker: string
  marks: string
  draftAnswer: string | null
  draftMs: number | null
}
const toQuestion = ({ madeAs, maker, marks, draftAnswer, draftMs, ...row }: RawQuestion): KnownQuestionRow => ({
  ...row, madeBy: { kind: madeAs, id: maker }, marks: JSON.parse(marks) as Mark[], draft: draftAnswer === null ? null : { text: draftAnswer, ms: draftMs ?? 0 },
})
const questionColumns = (tx: AreaTx) => partOf(tx)`
  q.id::text as id, q.question, q.state, q.come_from as "from", q.made_as as "madeAs", q.made_by as maker, q.made_at as "madeAt", q.changed_at as "changedAt", q.draft_answer as "draftAnswer", q.draft_ms as "draftMs",
  coalesce((select jsonb_agg(jsonb_build_object('name', m.name, 'title', m.title, 'place', m.place, 'passage', m.passage, 'isRight', m.is_right) order by m.number)
    from knowledge_marks m where m.area_id = q.area_id and m.question_id = q.id), '[]')::text as marks`

/** Two that differ only in capital letters or in spaces are the same question. */
const sameAs = (question: string): string => createHash('sha256').update(comparable(question)).digest('hex').slice(0, 32)

/** The number of the question. When the same one is in the base already, this is its number, and nothing of it changes. */
export async function addKnownQuestion(tx: AreaTx, base: string, { question, state, from, madeBy }: Pick<KnownQuestionRow, 'question' | 'state' | 'from' | 'madeBy'>, at: Date): Promise<{ id: string; isNew: boolean }> {
  const sql = sqlOf(tx)
  const made = one(await sql<{ id: string }>`
    insert into knowledge_questions (area_id, base_id, id, question, same_as, state, come_from, made_as, made_by, made_at, changed_at)
    values (${tx.area}, ${base}, ${Bun.randomUUIDv7()}::uuid, ${question}, ${sameAs(question)}, ${state}, ${from}, ${madeBy.kind}, ${madeBy.id}, ${at}, ${at})
    on conflict (area_id, base_id, same_as) do nothing returning id::text as id`)
  if (made) return { id: made.id, isNew: true }
  return { id: one(await sql<{ id: string }>`select id::text as id from knowledge_questions where area_id = ${tx.area} and base_id = ${base} and same_as = ${sameAs(question)}`)!.id, isNew: false }
}

/** `holds`: it stays as it is until the transaction ends. */
export async function getKnownQuestion(tx: AreaTx, base: string, id: string, { holds = false }: { holds?: boolean } = {}): Promise<KnownQuestionRow | null> {
  const part = partOf(tx)
  const row = one(await sqlOf(tx)<RawQuestion>`select ${questionColumns(tx)} from knowledge_questions q where q.area_id = ${tx.area} and q.base_id = ${base} and q.id = ${id}::uuid ${holds ? part`for update` : part``}`)
  return row && toQuestion(row)
}

export async function findKnownQuestion(tx: AreaTx, base: string, question: string): Promise<KnownQuestionRow | null> {
  const row = one(await sqlOf(tx)<RawQuestion>`select ${questionColumns(tx)} from knowledge_questions q where q.area_id = ${tx.area} and q.base_id = ${base} and q.same_as = ${sameAs(question)}`)
  return row && toQuestion(row)
}

/** Its marks are these from now on. The question has to be held. */
export async function setMarks(tx: AreaTx, base: string, id: string, marks: readonly Mark[], at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from knowledge_marks where area_id = ${tx.area} and question_id = ${id}::uuid`
  await sql`
    insert into knowledge_marks (area_id, question_id, number, base_id, name, title, place, passage, is_right)
    select ${tx.area}, ${id}::uuid, m.ordinality, ${base}, m.value->>'name', m.value->>'title', m.value->>'place', m.value->>'passage', (m.value->>'isRight')::boolean
    from jsonb_array_elements(${saveableJson(marks)}::text::jsonb) with ordinality m`
  await sql`update knowledge_questions set changed_at = ${at} where area_id = ${tx.area} and id = ${id}::uuid`
}

/** Other words, or a person has said that a draft is good. False: the base has the same question already. */
export async function setKnownQuestion(tx: AreaTx, base: string, id: string, { question, state }: Pick<KnownQuestionRow, 'question' | 'state'>, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  const key = sameAs(question)
  const other = await sql`select id from knowledge_questions where area_id = ${tx.area} and base_id = ${base} and same_as = ${key} and id <> ${id}::uuid`
  if (other.length > 0) return false
  await sql`
    update knowledge_questions set changed_at = case when question = ${question} then changed_at else ${at}::timestamptz end, draft_answer = case when question = ${question} then draft_answer end, draft_ms = case when question = ${question} then draft_ms end,
      question = ${question}, same_as = ${key}, state = ${state}
    where area_id = ${tx.area} and id = ${id}::uuid`
  return true
}

/** With everything that was measured of it. Null: all drafts of the base. How many. */
export async function removeKnownQuestions(tx: AreaTx, base: string, ids: readonly string[] | null): Promise<number> {
  const part = partOf(tx)
  const which = ids === null ? part`state = 'draft'` : part`id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)::uuid))`
  return (await sqlOf(tx)`delete from knowledge_questions where area_id = ${tx.area} and base_id = ${base} and ${which} returning id`).length
}

export async function keepDraftOfQuestion(tx: AreaTx, id: string, { text, ms }: { text: string; ms: number }): Promise<void> {
  await sqlOf(tx)`update knowledge_questions set draft_answer = ${text}, draft_ms = ${ms} where area_id = ${tx.area} and id = ${id}::uuid`
}

export interface QuestionFilter {
  state: KnownQuestionRow['state']
  /** A part of the question, or of the title of a document that is marked. */
  words?: string | null
  /** Documents whose titles find nothing: whoever asks does not see them. */
  unseen?: readonly string[]
}
const like = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&')}%`
const whichQuestions = (tx: AreaTx, base: string, { state, words: wanted = null, unseen = [] }: QuestionFilter) => {
  const part = partOf(tx)
  const marked = wanted === null ? part`` : part`and (q.question ilike ${like(wanted)} or exists (select 1 from knowledge_marks m where m.area_id = q.area_id and m.question_id = q.id and m.title ilike ${like(wanted)} and not (m.name = any(${words(tx, unseen)}))))`
  return part`q.area_id = ${tx.area} and q.base_id = ${base} and q.state = ${state} ${marked}`
}

/** The documents with this in their titles that a question of the base has marked. */
export async function documentsMarked(tx: AreaTx, base: string, wanted: string): Promise<string[]> {
  return all(await sqlOf(tx)<{ name: string }>`
    select distinct m.name from knowledge_questions q join knowledge_marks m on m.area_id = q.area_id and m.question_id = q.id where q.area_id = ${tx.area} and q.base_id = ${base} and m.title ilike ${like(wanted)} order by m.name`).map(({ name }) => name)
}

/** The newest first, those behind `after`. */
export async function listKnownQuestions(tx: AreaTx, base: string, { after = null, limit, ...filter }: QuestionFilter & { after?: string | null; limit?: number }): Promise<KnownQuestionRow[]> {
  return all(await sqlOf(tx)<RawQuestion>`
    select ${questionColumns(tx)} from knowledge_questions q where ${whichQuestions(tx, base, filter)} and (${after}::text is null or q.id < ${after}::uuid) order by q.id desc limit ${pageSize(limit, 1000, 50)}`).map(toQuestion)
}

export async function countKnownQuestions(tx: AreaTx, base: string, filter: QuestionFilter): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from knowledge_questions q where ${whichQuestions(tx, base, filter)}`)!.count
}

/** Those whose words or marks are other ones since then. */
export async function questionsChangedSince(tx: AreaTx, base: string, at: Date): Promise<Set<string>> {
  return new Set(all(await sqlOf(tx)<{ id: string }>`select id::text as id from knowledge_questions where area_id = ${tx.area} and base_id = ${base} and changed_at > ${at}`).map(({ id }) => id))
}

/** These, in no order. */
export async function getKnownQuestions(tx: AreaTx, base: string, ids: readonly string[]): Promise<KnownQuestionRow[]> {
  if (ids.length === 0) return []
  return all(await sqlOf(tx)<RawQuestion>`
    select ${questionColumns(tx)} from knowledge_questions q where q.area_id = ${tx.area} and q.base_id = ${base} and q.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)::uuid))`).map(toQuestion)
}

export interface QuestionCounts {
  known: number
  /** Of the known ones, those with a right part. Only they can be measured. */
  marked: number
  drafts: number
}
export async function questionCounts(tx: AreaTx, base: string): Promise<QuestionCounts> {
  return one(await sqlOf(tx)<QuestionCounts>`
    select count(*) filter (where q.state = 'known')::int as known, count(*) filter (where q.state = 'draft')::int as drafts,
      count(*) filter (where q.state = 'known' and exists (select 1 from knowledge_marks m where m.area_id = q.area_id and m.question_id = q.id and m.is_right))::int as marked
    from knowledge_questions q where q.area_id = ${tx.area} and q.base_id = ${base}`)!
}

/** Nothing names this document any more: somebody has deleted it for ever. */
export async function forgetMarksOf(tx: AreaTx, base: string, name: string, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update knowledge_questions q set changed_at = ${at} where q.area_id = ${tx.area} and q.base_id = ${base}
      and exists (select 1 from knowledge_marks m where m.area_id = q.area_id and m.question_id = q.id and m.name = ${name})`
  await sql`delete from knowledge_marks where area_id = ${tx.area} and base_id = ${base} and name = ${name}`
}

// --- Questions that a model drafts --------------------------------------------------------------------------------------------

/** Why it ended before it had written all of them. `no_text`: every text of the base was looked at. `stopped`: somebody ended it. The others as in `NotDrafted`. */
export type DraftingEnd = 'no_model' | 'no_price' | 'no_money' | 'away' | 'kept' | 'no_text' | 'stopped'

export interface DraftingRow {
  base: string
  id: string
  wanted: number
  /** Parts that were looked at. The next one is this one and one more. */
  looked: number
  written: number
  why: DraftingEnd | null
  madeBy: MadeBy
  madeAt: Date
  endedAt: Date | null
}
type RawDrafting = Omit<DraftingRow, 'madeBy'> & { madeAs: MadeBy['kind']; maker: string }
const toDrafting = ({ madeAs, maker, ...row }: RawDrafting): DraftingRow => ({ ...row, madeBy: { kind: madeAs, id: maker } })
const draftingColumns = (tx: AreaTx) => partOf(tx)`base_id as base, id::text as id, wanted, looked, written, why, made_as as "madeAs", made_by as maker, made_at as "madeAt", ended_at as "endedAt"`

export async function getDrafting(tx: AreaTx, base: string): Promise<DraftingRow | null> {
  const row = one(await sqlOf(tx)<RawDrafting>`select ${draftingColumns(tx)} from knowledge_drafting where area_id = ${tx.area} and base_id = ${base}`)
  return row && toDrafting(row)
}

/** False: one is being worked on. */
export async function beginDrafting(tx: AreaTx, base: string, { wanted, madeBy }: Pick<DraftingRow, 'wanted' | 'madeBy'>, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into knowledge_drafting (area_id, base_id, id, wanted, made_as, made_by, made_at) values (${tx.area}, ${base}, ${Bun.randomUUIDv7()}::uuid, ${wanted}, ${madeBy.kind}, ${madeBy.id}, ${at})
    on conflict (area_id, base_id) do update set id = excluded.id, wanted = excluded.wanted, looked = 0, written = 0, why = null, made_as = excluded.made_as, made_by = excluded.made_by, made_at = excluded.made_at, ended_at = null, held_by = null, held_until = null
    where knowledge_drafting.ended_at is not null returning base_id`).length > 0
}

export async function takeDrafting(tx: AreaTx, holder: string, now: Date, until: Date): Promise<DraftingRow | null> {
  const row = one(await sqlOf(tx)<RawDrafting>`
    update knowledge_drafting set held_by = ${holder}, held_until = ${until} where area_id = ${tx.area} and base_id = (
      select base_id from knowledge_drafting where area_id = ${tx.area} and ended_at is null and (held_until is null or held_until <= ${now} or held_by = ${holder}) order by made_at limit 1 for update skip locked)
    returning ${draftingColumns(tx)}`)
  return row && toDrafting(row)
}

/** One part was looked at. False: somebody has ended it, or another program has it. Then nothing of it is kept. */
export async function notePartLooked(tx: AreaTx, base: string, id: string, holder: string, { isWritten, until }: { isWritten: boolean; until: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_drafting set looked = looked + 1, written = written + ${isWritten ? 1 : 0}, held_until = ${until}
    where area_id = ${tx.area} and base_id = ${base} and id = ${id}::uuid and held_by = ${holder} and ended_at is null returning base_id`).length > 0
}

/** `id`: only when it is still this one. Null: whichever is open. */
export async function endDrafting(tx: AreaTx, base: string, id: string | null, why: DraftingEnd | null, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_drafting set ended_at = ${at}, why = ${why}, held_by = null, held_until = null where area_id = ${tx.area} and base_id = ${base} and ended_at is null and (${id}::text is null or id = ${id}::uuid) returning base_id`).length > 0
}

export async function letGoDrafting(tx: AreaTx, holder: string): Promise<void> {
  await sqlOf(tx)`update knowledge_drafting set held_by = null, held_until = null where area_id = ${tx.area} and held_by = ${holder} and ended_at is null`
}

export interface PartToAsk {
  document: string
  name: string
  title: string
  place: string
  text: string
}
/**
 * The part with this number, from 0, in an order that `seed` shuffles: one of each document first, and then the second ones. Only of documents that
 * everybody in the base may read. `end`: there are no more. `part` null: this one says too little for a question, or there is one about it already.
 */
export async function partToAsk(tx: AreaTx, { id, shelf, inUse }: Pick<BaseRow, 'id' | 'shelf' | 'inUse'>, seed: string, number: number, leastLetters: number): Promise<{ end: boolean; part: PartToAsk | null }> {
  const sql = sqlOf(tx)
  const there = one(await sql<{ documents: number; most: number }>`
    select count(*)::int as documents, coalesce(max(parts), 0)::int as most from search_documents where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and editions @> ${inUse}::int and readers is null`)!
  if (there.documents === 0 || number >= there.documents * there.most) return { end: true, part: null }
  const round = Math.floor(number / there.documents)
  const part = one(await sql<PartToAsk & { isTaken: boolean }>`
    select d.id::text as document, d.name, d.title, p.place, p.text, exists (select 1 from knowledge_marks m where m.area_id = ${tx.area} and m.base_id = ${id} and m.name = d.name and m.passage = p.text) as "isTaken"
    from (
      select id, name, title, parts, hashtext(id::text || ${seed}) as shuffled from search_documents
      where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and editions @> ${inUse}::int and readers is null order by md5(id::text || ${seed}) limit 1 offset ${number % there.documents}) d
    cross join lateral (
      select place, text from search_parts where area_id = ${tx.area} and document_id = d.id and ${round}::int < d.parts and number = 1 + (abs(d.shuffled::bigint) + ${round}::int) % d.parts limit 1) p`)
  if (!part || part.isTaken || part.text.length < leastLetters) return { end: false, part: null }
  return { end: false, part: { document: part.document, name: part.name, title: part.title, place: part.place, text: part.text } }
}

// --- Documents that a question names --------------------------------------------------------------------------------------------

/** The one document of this version with this title. Null: there is none, or more than one. */
export async function documentCalled(tx: AreaTx, shelf: string, title: string, edition: number): Promise<BaseDocumentRow | null> {
  const rows = all(await sqlOf(tx)<RawDocument>`
    select ${documentColumns(tx)} from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.title = ${title} and d.editions @> ${edition}::int limit 2`)
  return rows.length === 1 ? toDocument(rows[0]!) : null
}

/** Who may read the documents with these names: what holds for the newest text of each. One of which no text is there any more is not among them. */
export async function readersOf(tx: AreaTx, shelf: string, names: readonly string[]): Promise<Map<string, readonly string[] | null>> {
  if (names.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ name: string; readers: string | null }>`
    select k.name, d.readers from jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb) k (name) cross join lateral (
      select to_jsonb(readers)::text as readers from search_documents where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and name = k.name and not isempty(editions) order by id desc limit 1) d`)
  return new Map(rows.map(({ name, readers }) => [name, readers === null ? null : (JSON.parse(readers) as string[])]))
}
