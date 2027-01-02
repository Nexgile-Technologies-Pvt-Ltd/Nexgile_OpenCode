/** The rounds of better texts in the database (TOL-3; migration 0676_studio_tool_texts.sql). Every function runs in the caller's organisation transaction. */
import type { Measured, TextProposal, CallTexts } from '@nexgile/agent-ontology/better-texts'
import type { OrgTx } from '@nexgile/db'
import type { StudioAnswerError, StudioPerson, StudioToolTextsKey, StudioToolTextsSource } from '@nexgile/platform-client'
import { uuidList } from '../lists.ts'
import { person } from '../projects/store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface RoundRow {
  id: string
  projectId: string
  source: StudioToolTextsSource
  language: 'en' | 'de'
  chatId: string | null
  work: 'propose' | 'measure'
  startedBy: StudioPerson | null
  startedAt: Date
  costUsd: number
  measure: Measured[] | null
  measuredAt: Date | null
  /** The answer of the assistant that does the work, or did it last. Null: it is gone since, long after its end. */
  answer: { id: string; status: 'streaming' | 'done' | 'failed' | 'canceled'; errorCode: StudioAnswerError | null; createdAt: Date } | null
}

type Stored = Omit<RoundRow, 'source' | 'startedBy' | 'measure' | 'answer'> & { userId: string | null; userName: string | null; kind: RoundRow['source']['kind']; ref: string; measure: string | null; answerId: string | null; status: NonNullable<RoundRow['answer']>['status']; errorCode: StudioAnswerError | null; answeredFrom: Date }

const fromRow = ({ kind, ref, userId, userName, measure, answerId, status, errorCode, answeredFrom, ...row }: Stored): RoundRow => ({
  ...row, source: { kind, ref }, startedBy: person(userId, userName), measure: measure === null ? null : (JSON.parse(measure) as Measured[]), answer: answerId === null ? null : { id: answerId, status, errorCode, createdAt: answeredFrom },
})

const roundsWith = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.source_kind as kind, r.source_ref as ref, r.language, r.chat_id as "chatId", r.work, u.id as "userId", u.display_name as "userName", r.started_at as "startedAt",
  r.cost_usd::float8 as "costUsd", r.measure::text as measure, r.measured_at as "measuredAt", a.id as "answerId", a.status, a.error_code as "errorCode", a.created_at as "answeredFrom"
  from studio_tool_text_rounds r left join users u on u.id = r.started_by
  left join lateral (
    select m.id, m.status, m.error_code, m.created_at from studio_chat_messages m where m.org_id = r.org_id and m.chat_id = r.chat_id and m.role = 'assistant' order by m.created_at desc, m.id desc limit 1) a on true`

export async function roundOf(tx: OrgTx, projectId: string, { kind, ref }: StudioToolTextsSource): Promise<RoundRow | null> {
  const [row] = await tx.named('studio.tool_texts.round')<Stored>`
    select ${roundsWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.source_kind = ${kind} and md5(r.source_ref) = md5(${ref}) and r.source_ref = ${ref}`
  return row ? fromRow(row) : null
}

export async function roundWithId(tx: OrgTx, projectId: string, id: string): Promise<RoundRow | null> {
  const [row] = await tx.named('studio.tool_texts.round_by_id')<Stored>`select ${roundsWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.id = ${id}`
  return row ? fromRow(row) : null
}

/** The round whose work this chat is. Null: another round took its place, or it goes on in another chat. */
export async function roundOfChat(tx: OrgTx, chatId: string): Promise<RoundRow | null> {
  const [row] = await tx.named('studio.tool_texts.round_of_chat')<Stored>`select ${roundsWith(tx)} where r.org_id = ${tx.orgId} and r.chat_id = ${chatId}`
  return row ? fromRow(row) : null
}

export async function deleteRound(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.tool_texts.round_delete')`delete from studio_tool_text_rounds where org_id = ${tx.orgId} and id = ${id}`
}

export async function insertRound(tx: OrgTx, r: Pick<RoundRow, 'id' | 'projectId' | 'source' | 'language'> & { chatId: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.tool_texts.round_insert')`
    insert into studio_tool_text_rounds (id, org_id, project_id, source_kind, source_ref, language, chat_id, work, started_by, started_at)
    values (${r.id}, ${tx.orgId}, ${r.projectId}, ${r.source.kind}, ${r.source.ref}, ${r.language}, ${r.chatId}, 'propose', ${r.userId}, ${r.at})`
}

/** The round goes on, in another answer. */
export async function setWork(tx: OrgTx, id: string, { work, chatId, userId, at }: { work: RoundRow['work']; chatId: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.tool_texts.round_goes_on')`
    update studio_tool_text_rounds set work = ${work}, chat_id = ${chatId}, started_by = ${userId}, started_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function addCost(tx: OrgTx, id: string, usd: number): Promise<void> {
  await tx.named('studio.tool_texts.cost')`update studio_tool_text_rounds set cost_usd = cost_usd + ${usd} where org_id = ${tx.orgId} and id = ${id}`
}

export async function setMeasure(tx: OrgTx, id: string, measure: readonly Measured[], at: Date): Promise<void> {
  await tx.named('studio.tool_texts.measure')`update studio_tool_text_rounds set measure = ${JSON.stringify(measure)}::text::json, measured_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** A text that came with a package can name somebody by other words than an id of this organisation: nobody here is that person. */
export async function peopleOf(tx: OrgTx, named: readonly string[]): Promise<StudioPerson[]> {
  const ids = named.filter((id) => UUID.test(id))
  if (ids.length === 0) return []
  const rows = await tx.named('studio.tool_texts.people')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${uuidList(tx, ids)}) order by display_name nulls last, id`
  return rows.map(({ id, name }) => person(id, name)!)
}

// ── proposals ────────────────────────────────────────────────────────────────

/** What a call was called and said when its round began. */
export interface Before { id: string; texts: CallTexts }
export interface ProposalRow {
  key: StudioToolTextsKey
  before: Before
  state: 'waiting' | 'none' | 'open' | 'taken' | 'left'
  proposal: TextProposal | null
}
export const nameOfKey = ({ kind, id }: StudioToolTextsKey): string => `${kind}/${id}`

export async function insertProposals(tx: OrgTx, roundId: string, calls: ReadonlyArray<Pick<ProposalRow, 'key' | 'before'>>): Promise<void> {
  const rows = calls.map(({ key, before }) => ({ ...key, before: JSON.stringify(before) }))
  await tx.named('studio.tool_texts.proposals_insert')`
    insert into studio_tool_text_proposals (org_id, round_id, kind, entry_id, before)
    select ${tx.orgId}, ${roundId}, r.kind, r.id, r.before::json from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(kind text, id text, before text)`
}

export async function proposalsOf(tx: OrgTx, roundId: string): Promise<ProposalRow[]> {
  const rows = await tx.named('studio.tool_texts.proposals')<StudioToolTextsKey & { before: string; state: ProposalRow['state']; proposal: string | null }>`
    select kind, entry_id as id, before::text as before, state, proposal::text as proposal from studio_tool_text_proposals where org_id = ${tx.orgId} and round_id = ${roundId} order by kind, entry_id`
  return rows.map(({ kind, id, before, state, proposal }) => ({ key: { kind, id }, before: JSON.parse(before) as Before, state, proposal: proposal === null ? null : (JSON.parse(proposal) as TextProposal) }))
}

/** What the model said, only for those that still wait for it. */
export async function saveAnswers(tx: OrgTx, roundId: string, said: ReadonlyArray<{ key: StudioToolTextsKey; proposal: TextProposal | null }>, model: string | null, at: Date): Promise<void> {
  const rows = said.map(({ key, proposal }) => ({ ...key, proposal: proposal && JSON.stringify(proposal) }))
  await tx.named('studio.tool_texts.answers')`
    update studio_tool_text_proposals p set state = case when r.proposal is null then 'none' else 'open' end, proposal = r.proposal::json, model = ${model}, answered_at = ${at}
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(kind text, id text, proposal text)
    where p.org_id = ${tx.orgId} and p.round_id = ${roundId} and p.kind = r.kind and p.entry_id = r.id and p.state = 'waiting'`
}

/** How many of them it changed. */
export async function decideProposals(tx: OrgTx, roundId: string, keys: readonly StudioToolTextsKey[], { from, to }: { from: ProposalRow['state']; to: 'open' | 'taken' | 'left' }, userId: string, at: Date): Promise<number> {
  const isOpen = to === 'open'
  const rows = await tx.named('studio.tool_texts.decide')`
    update studio_tool_text_proposals p set state = ${to}, decided_by = ${isOpen ? null : userId}, decided_at = ${isOpen ? null : at}
    from jsonb_to_recordset((${{ keys }}::jsonb)->'keys') as k(kind text, id text)
    where p.org_id = ${tx.orgId} and p.round_id = ${roundId} and p.kind = k.kind and p.entry_id = k.id and p.state = ${from} returning 1`
  return rows.length
}

/** After entries got other names. A proposal can name another call as the one to take instead, and so can the questions of the measure. */
export async function renameInRounds(tx: OrgTx, projectId: string, names: ReadonlyArray<StudioToolTextsKey & { to: string }>): Promise<void> {
  const to = new Map(names.map((one) => [nameOfKey(one), `${one.kind}/${one.to}`]))
  const newKey = <Key extends string | null>(key: Key): Key => ((key !== null && to.get(key)) || key) as Key
  const rounds = await tx.named('studio.tool_texts.rounds_of_project')<{ id: string; measure: string | null }>`
    select id, measure::text as measure from studio_tool_text_rounds where org_id = ${tx.orgId} and project_id = ${projectId} order by id for update`
  for (const { id, measure } of rounds) {
    await tx.named('studio.tool_texts.rename')`
      update studio_tool_text_proposals p set entry_id = n."to" from jsonb_to_recordset((${{ rows: names }}::jsonb)->'rows') as n(kind text, id text, "to" text)
      where p.org_id = ${tx.orgId} and p.round_id = ${id} and p.kind = n.kind and p.entry_id = n.id`
    const others = (await proposalsOf(tx, id)).flatMap(({ key, proposal }) => (proposal?.instead && to.has(proposal.instead) ? [{ ...key, proposal: JSON.stringify({ ...proposal, instead: newKey(proposal.instead) }) }] : []))
    if (others.length > 0) {
      await tx.named('studio.tool_texts.rename_instead')`
        update studio_tool_text_proposals p set proposal = r.proposal::json from jsonb_to_recordset((${{ rows: others }}::jsonb)->'rows') as r(kind text, id text, proposal text)
        where p.org_id = ${tx.orgId} and p.round_id = ${id} and p.kind = r.kind and p.entry_id = r.id`
    }
    if (measure === null) continue
    const next = JSON.stringify((JSON.parse(measure) as Measured[]).map((one) => ({ ...one, key: newKey(one.key), before: newKey(one.before), after: newKey(one.after) })))
    if (next !== measure) await tx.named('studio.tool_texts.rename_measure')`update studio_tool_text_rounds set measure = ${next}::text::json where org_id = ${tx.orgId} and id = ${id}`
  }
}
