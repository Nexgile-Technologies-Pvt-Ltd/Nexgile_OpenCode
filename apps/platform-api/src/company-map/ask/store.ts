/** USE-10 (#2474): what people asked, in the database of the platform (migration 0776_company_map_asked.sql says what the columns mean). A question is its person's alone. */
import { createHash } from 'node:crypto'
import type { OrgTx, Tx } from '@nexgile/db'
import { type DataAnswerLook, MAP_ASK_LIMITS, type MapAnswer, type MapAskResult } from '@nexgile/platform-client'
import { wordsAsked } from '@nexgile/platform-client/ask-lines'
import { isPageOpen, type PageAsker } from '../../data-connections/pages.ts'

export const HOW_MANY = 'how many'
/** How a question was counted. Nothing in it says what came out. */
export interface Plan {
  statement: string
  checkStatement: string | null
  look: DataAnswerLook
  noteIds: string[]
  /** The statement is one SELECT over the names of the company map, and goes to as many sources as it needs: the question has no connection of its own. */
  isMap?: true
  /** With `isMap`: the days that the words of its time stood for ("last month"), as the program took them. What was said about the time holds only for these. */
  days?: string
  /** With `isMap`: the number is how many rows come back, such as the customers with more than one site. */
  isCount?: true
}
export interface AskedRow {
  id: string
  personId: string
  question: string
  questionKey: string
  follows: string | null
  state: 'running' | 'failed' | MapAskResult
  reasons: MapAnswer['reasons'] | null
  connectionId: string | null
  plan: Plan | null
  planNotes: string | null
  heldBy: string | null
  heldUntil: Date | null
  createdAt: Date
}

const json = (value: unknown): string => JSON.stringify(value)
const columns = (tx: OrgTx) => tx.fragment`
  a.id, a.person_id as "personId", a.question, a.question_key as "questionKey", a.follows, a.state, a.reasons, a.connection_id as "connectionId", a.plan, a.plan_notes as "planNotes", a.held_by as "heldBy", a.held_until as "heldUntil",
  a.created_at as "createdAt"`

/** The same words, however they were typed, asked after the same question. */
export const keyOf = (question: string, follows: string | null): string =>
  createHash('sha256').update(JSON.stringify([wordsAsked(question), follows])).digest('hex')

/** Whoever it belongs to: that an id is taken has to be known before it is written. */
export async function askedById(tx: OrgTx, id: string): Promise<AskedRow | null> {
  const [row] = await tx.named('map_ask.get')<AskedRow>`select ${columns(tx)} from company_map_asked a where a.org_id = ${tx.orgId} and a.id = ${id}`
  return row ? { ...row } : null
}

/** Somebody's question and those before it that it went on from, the oldest first. `personId` null: whoever asked them, for a place where everybody has read all of them. */
export async function chainOf(tx: OrgTx, personId: string | null, id: string): Promise<AskedRow[]> {
  const rows = await tx.named('map_ask.chain')<AskedRow>`
    with recursive up as (
      select a.*, 1 as n from company_map_asked a where a.org_id = ${tx.orgId} and a.id = ${id} and (${personId}::uuid is null or a.person_id = ${personId}::uuid)
      union all select b.*, up.n + 1 from company_map_asked b join up on b.org_id = up.org_id and b.id = up.follows where (${personId}::uuid is null or b.person_id = ${personId}::uuid) and up.n < ${MAP_ASK_LIMITS.follows}
    ) select ${columns(tx)} from up a order by a.n desc`
  return rows.map((row) => ({ ...row }))
}

/** False: there is one with this id. */
export async function beginAsked(tx: OrgTx, row: Pick<AskedRow, 'id' | 'personId' | 'question' | 'follows'> & { heldBy: string; heldUntil: Date; at: Date; /** It belongs to a measurement (quality/work.ts), and is in nobody's list. */ isMeasured?: boolean }): Promise<boolean> {
  const made = await tx.named('map_ask.begin')<{ id: string }>`
    insert into company_map_asked (org_id, id, person_id, question, question_key, follows, state, held_by, held_until, created_at, measured)
    values (${tx.orgId}, ${row.id}, ${row.personId}, ${row.question}, ${keyOf(row.question, row.follows)}, ${row.follows}, 'running', ${row.heldBy}, ${row.heldUntil}, ${row.at}, ${row.isMeasured === true}) on conflict do nothing returning id`
  if (made.length === 0) return false
  await tx.named('map_ask.most')`
    delete from company_map_asked where org_id = ${tx.orgId} and id in (
      select id from company_map_asked where org_id = ${tx.orgId} and person_id = ${row.personId} and state <> 'running' and not measured order by created_at desc, id desc offset ${MAP_ASK_LIMITS.kept - 1})`
  return true
}

/** One that nobody answers any more goes to `by`. */
export async function takeOver(tx: OrgTx, id: string, by: string, now: Date, until: Date): Promise<boolean> {
  const taken = await tx.named('map_ask.take')<{ id: string }>`
    update company_map_asked set held_by = ${by}, held_until = ${until} where org_id = ${tx.orgId} and id = ${id} and state = 'running' and held_until < ${now} returning id`
  return taken.length > 0
}

/** That this copy still answers it. False: another one does, or the person took the question away. */
export async function goOnHolding(tx: OrgTx, id: string, by: string, until: Date): Promise<boolean> {
  const held = await tx.named('map_ask.hold')<{ id: string }>`update company_map_asked set held_until = ${until} where org_id = ${tx.orgId} and id = ${id} and held_by = ${by} returning id`
  return held.length > 0
}

/** One that ended without a number that could be counted again is answered anew, by whoever asks for it first. */
export async function reopen(tx: OrgTx, id: string, by: string, until: Date): Promise<boolean> {
  const open = await tx.named('map_ask.reopen')<{ id: string }>`
    update company_map_asked set state = 'running', reasons = null, connection_id = null, plan = null, plan_notes = null, held_by = ${by}, held_until = ${until}, ended_at = null where org_id = ${tx.orgId} and id = ${id} and state <> 'running' returning id`
  return open.length > 0
}

export interface PlanOf {
  /** Null: it is one of the map. */
  connectionId: string | null
  plan: Plan
  notes: string
}
/** Written before the source is asked, so that whoever takes the question over goes on from here. */
export async function putPlan(tx: OrgTx, id: string, by: string, { connectionId, plan, notes }: PlanOf): Promise<void> {
  await tx.named('map_ask.plan')`update company_map_asked set connection_id = ${connectionId}, plan = ${json(plan)}::text::jsonb, plan_notes = ${notes} where org_id = ${tx.orgId} and id = ${id} and held_by = ${by}`
}

/** Ends it once. Without `card` no plan stays. */
export async function endAsked(tx: OrgTx, id: string, by: string, to: { state: Exclude<AskedRow['state'], 'running'>; reasons: MapAnswer['reasons']; model: string | null; rounds: number; usd: number | null; at: Date }): Promise<boolean> {
  const hasPlan = to.state === 'card' || to.state === 'no'
  const ended = await tx.named('map_ask.end')<{ id: string }>`
    update company_map_asked set state = ${to.state}, reasons = ${to.reasons.length > 0 ? json(to.reasons) : null}::text::jsonb, model = ${to.model}, rounds = ${to.rounds}, usd = ${to.usd}, held_by = null, held_until = null, ended_at = ${to.at},
      connection_id = case when ${hasPlan} then connection_id end, plan = case when ${hasPlan} then plan end, plan_notes = case when ${hasPlan} then plan_notes end
    where org_id = ${tx.orgId} and id = ${id} and held_by = ${by} returning id`
  return ended.length > 0
}

/** One that was held back before anything was asked leaves nothing. */
export const dropAsked = (tx: OrgTx, id: string, by: string) => tx.named('map_ask.drop')`delete from company_map_asked where org_id = ${tx.orgId} and id = ${id} and held_by = ${by}`

/** How this person's same question was counted the last times. */
export async function samePlans(tx: OrgTx, personId: string, key: string): Promise<AskedRow[]> {
  const rows = await tx.named('map_ask.same')<AskedRow>`
    select ${columns(tx)} from company_map_asked a where a.org_id = ${tx.orgId} and a.person_id = ${personId} and a.question_key = ${key} and a.state in ('card', 'no') and a.plan is not null and not a.measured order by a.created_at desc, a.id desc limit 1`
  return rows.map((row) => ({ ...row }))
}

export interface AskedEntry extends Pick<AskedRow, 'id' | 'question' | 'state' | 'createdAt'> {
  before: { id: string; question: string } | null
}
/** The same words asked more than once, such as each morning or in the terminal too, stand there once, with the last time. */
export async function pageOfAsked(tx: OrgTx, { personId, query, after, limit }: { personId: string; query?: string; after?: { at: string; id: string }; limit: number }): Promise<AskedEntry[]> {
  const like = query === undefined ? null : `%${query.replace(/[\\%_]/g, '\\$&')}%`
  const rows = await tx.named('map_ask.page')<AskedEntry>`
    select a.id, a.question, a.state, a.created_at as "createdAt", case when b.id is null then null else jsonb_build_object('id', b.id, 'question', b.question) end as before
    from company_map_asked a left join company_map_asked b on b.org_id = a.org_id and b.id = a.follows
    where a.org_id = ${tx.orgId} and a.person_id = ${personId} and not a.measured and (${like}::text is null or a.question ilike ${like}::text)
      and (${after?.at ?? null}::timestamptz is null or (a.created_at, a.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
      and not exists (select 1 from company_map_asked n where n.org_id = a.org_id and n.person_id = a.person_id and n.question_key = a.question_key and not n.measured and (n.created_at, n.id) > (a.created_at, a.id))
    order by a.created_at desc, a.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

/** Without `id`: all of them. With it, each time that these words were asked: their list shows them once. One that is being answered goes too, and its answer ends. */
export async function forgetAsked(tx: OrgTx, personId: string, id?: string): Promise<number> {
  const gone = await tx.named('map_ask.forget')<{ id: string }>`
    delete from company_map_asked a where a.org_id = ${tx.orgId} and a.person_id = ${personId} and not a.measured
      and (${id === undefined} or a.question_key = (select b.question_key from company_map_asked b where b.org_id = a.org_id and b.person_id = a.person_id and not b.measured and b.id = ${id ?? null}::uuid))
    returning a.id`
  return gone.length
}

export async function dropOldAsked(tx: Tx, before: Date, limit: number): Promise<number> {
  const gone = await tx.named('map_ask.old')<{ id: string }>`
    delete from company_map_asked where (org_id, id) in (select org_id, id from company_map_asked where created_at < ${before} limit ${limit}) returning id`
  return gone.length
}

/** A page that people keep under these words, in a source that is open for this person: it says how they want it counted. */
export async function pageFor(tx: OrgTx, asker: PageAsker, question: string): Promise<{ connectionId: string | null; plan: Plan } | null> {
  const [row] = await tx.named('map_ask.page_for')<Plan & { connectionId: string | null }>`
    select p.connection_id as "connectionId", p.statement, p.check_statement as "checkStatement", p.look, p.note_ids::text[] as "noteIds" from data_pages p
    where p.org_id = ${tx.orgId} and ${isPageOpen(tx, asker)} and lower(regexp_replace(${question}::text, '[?!.[:space:]]+$', '')) in (lower(regexp_replace(p.title, '[?!.[:space:]]+$', '')), lower(regexp_replace(p.look ->> 'question', '[?!.[:space:]]+$', '')))
    order by p.updated_at desc, p.id desc limit 1`
  if (!row) return null
  const { connectionId, statement, checkStatement, look, noteIds } = row
  // one over the company map (USE-3) keeps its question in the names of the map
  return { connectionId, plan: { statement, checkStatement, look, noteIds: [...noteIds], ...(connectionId === null && { isMap: true as const, ...(look.valueColumn === HOW_MANY && { isCount: true as const }) }) } }
}
