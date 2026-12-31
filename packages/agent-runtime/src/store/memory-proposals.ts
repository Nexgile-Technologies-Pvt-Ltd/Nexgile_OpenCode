/**
 * What a model has found in a case that is worth keeping (#2081, docs/agents/memory.md): it waits until a person says yes or no. After the answer
 * the row stays without its words, so that the same sentence is not proposed again. A memory with a proposal stays, also when nothing stands in it.
 */
import type { MemoryRow } from './agent-memory.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface NewMemoryProposal {
  id: string
  /** The run in which it was found, and which call it was: the same one proposes once. */
  runId: string
  requestKey: string
  caseId: string
  /** What the package wants to keep. */
  kind: string
  /** What the entry will be, one of the kinds of the area. Null: nobody has said one. */
  entryKind?: string | null
  /** A word in the text has said it, and not the model. */
  isByRule?: boolean
  text: string
  sentence: string
  /** Where the sentence stands. Empty: in the message of a person. */
  place: string
  /** The digest of the sentence. */
  said: string
  keepMs: number
  /** From then on it is no longer right. */
  overAt: Date | null
  /** The entry that says something else. */
  against: { number: number; version: number } | null
  at: Date
  expiresAt: Date
}

/** Which entries a proposal became, or that somebody said no. */
export type MemoryDecision = 'kept' | 'replaced' | 'refused'

/** What waits for an answer in one memory, the oldest first, and the digests of the sentences to which somebody has said no. */
export async function readMemoryProposals(tx: AreaTx, memoryId: string, now: Date): Promise<{ waiting: Array<{ id: string; text: string }>; refused: Set<string> }> {
  const rows = all(await sqlOf(tx)<{ id: string; text: string | null; said: string; decision: MemoryDecision | null }>`
    select id, text, said, decision from agent_memory_proposals
    where area_id = ${tx.area} and memory_id = ${memoryId} and expires_at > ${now} and (decision is null or decision = 'refused') order by at, id`)
  return { waiting: rows.flatMap(({ id, text }) => (text === null ? [] : [{ id, text }])), refused: new Set(rows.flatMap(({ said, decision }) => (decision === null ? [] : [said]))) }
}

/** What this call has proposed before, when it comes again, by its key. */
export async function memoryProposalsOf(tx: AreaTx, runId: string, requestKeys: readonly string[]): Promise<Map<string, string>> {
  const rows = await sqlOf(tx)<{ id: string; requestKey: string }>`
    select id, request_key as "requestKey" from agent_memory_proposals
    where area_id = ${tx.area} and run_id = ${runId} and request_key in (select jsonb_array_elements_text(${JSON.stringify(requestKeys)}::text::jsonb))`
  return new Map(all(rows).map(({ id, requestKey }) => [requestKey, id]))
}

/** The memory has to be held. */
export async function addMemoryProposal(tx: AreaTx, memoryId: string, p: NewMemoryProposal): Promise<void> {
  await sqlOf(tx)`
    insert into agent_memory_proposals (area_id, id, memory_id, package, agent, run_id, request_key, case_id, kind, entry_kind, entry_kind_by_rule, text, sentence, place, said, keep_ms, over_at, against_number, against_version, at, expires_at)
    select area_id, ${p.id}, id, package, agent, ${p.runId}, ${p.requestKey}, ${p.caseId}, ${p.kind}, ${p.entryKind ?? null}, ${p.isByRule ?? false}, ${p.text}, ${p.sentence}, ${p.place}, ${p.said}, ${p.keepMs}::bigint, ${p.overAt}::timestamptz,
      ${p.against?.number ?? null}::int, ${p.against?.version ?? null}::int, ${p.at}::timestamptz, ${p.expiresAt}::timestamptz
    from agent_memories where area_id = ${tx.area} and id = ${memoryId}`
}

/** Of which entries: all of the area, or those of one agent, or of some memories. */
export interface ProposalsOf {
  package: string | null
  agent: string | null
  /** Null: of every one. */
  memories: readonly string[] | null
  /** None that will be of one of these kinds. */
  without?: readonly string[]
}

export interface MemoryProposalRow {
  id: string
  memory: MemoryRow
  /** Null: a program has sent it. */
  runId: string | null
  /** The key of the case, such as the number of a letter. Null: the record of the run is deleted. */
  caseKey: string | null
  kind: string
  /** What the entry will be, one of the kinds of the area. Null: nobody has said one. */
  entryKind: string | null
  text: string
  /** Null: a program has sent it. */
  sentence: string | null
  place: string
  /** Of a program: the name of its access key, where it has it from, and since when it is so. */
  program: { name: string | null; source: string; saidAt: Date } | null
  overAt: Date | null
  /** `now`: how the entry stands at this moment. Null: it is gone. */
  against: { number: number; version: number; now: { version: number; text: string } | null } | null
  at: Date
  expiresAt: Date
}

/** What waits for an answer, the newest first. */
export async function listMemoryProposals(tx: AreaTx, { package: name, agent, memories, without = [] }: ProposalsOf, { now, after = null, limit }: { now: Date; after?: { at: Date; id: string } | null; limit: number }): Promise<MemoryProposalRow[]> {
  const rows = all(await sqlOf(tx)<Omit<MemoryProposalRow, 'memory' | 'against' | 'program'> & { keyName: string | null; source: string | null; saidAt: Date | null; memoryId: string; package: string; agent: string; field: string | null; subject: string; number: number | null; version: number | null; newest: number | null; stands: string | null }>`
    select p.id, p.memory_id as "memoryId", p.package, p.agent, nullif(m.field, '') as field, m.subject, p.run_id as "runId", c.key as "caseKey", p.kind, case when p.access_key is null then p.entry_kind else p.kind end as "entryKind", p.text, p.sentence, p.place, p.over_at as "overAt",
      (select k.name from access_keys k where k.area_id = p.area_id and k.id = p.access_key) as "keyName", p.source, p.said_at as "saidAt",
      p.against_number as number, p.against_version as version, s.version as newest, e.text as stands, p.at, p.expires_at as "expiresAt"
    from agent_memory_proposals p join agent_memories m on m.area_id = p.area_id and m.id = p.memory_id
      left join runs r on r.area_id = p.area_id and r.id = p.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id
      left join agent_memory_state s on s.area_id = p.area_id and s.memory_id = p.memory_id and s.number = p.against_number and s.until > ${now} and s.deletion_id is null
      left join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
    where p.area_id = ${tx.area} and p.decision is null and p.expires_at > ${now}
      and (${name}::text is null or p.package = ${name}) and (${agent}::text is null or p.agent = ${agent})
      and (${memories === null}::boolean or p.memory_id in (select jsonb_array_elements_text(${JSON.stringify(memories ?? [])}::text::jsonb)))
      and coalesce(case when p.access_key is null then p.entry_kind else p.kind end not in (select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)), true)
      and (${after?.id ?? null}::text is null or (p.at, p.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::text))
    order by p.at desc, p.id desc limit ${limit}`)
  return rows.map(({ memoryId, package: of, agent: by, field, subject, number, version, newest, stands, keyName, source, saidAt, ...row }) => ({
    ...row, program: source === null || saidAt === null ? null : { name: keyName, source, saidAt }, memory: { id: memoryId, package: of, agent: by, field, subject },
    against: number === null || version === null ? null : { number, version, now: newest === null || stands === null ? null : { version: newest, text: stands } },
  }))
}

export async function countMemoryProposals(tx: AreaTx, { package: name, agent, memories, without = [] }: ProposalsOf, now: Date): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`
    select count(*)::int as count from agent_memory_proposals where area_id = ${tx.area} and decision is null and expires_at > ${now}
      and (${name}::text is null or package = ${name}) and (${agent}::text is null or agent = ${agent})
      and coalesce(case when access_key is null then entry_kind else kind end not in (select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)), true)
      and (${memories === null}::boolean or memory_id in (select jsonb_array_elements_text(${JSON.stringify(memories ?? [])}::text::jsonb)))`)!.count
}

/** The agents of which something waits for an answer. */
export async function listProposingAgents(tx: AreaTx, now: Date): Promise<Array<{ package: string; agent: string }>> {
  return all(await sqlOf(tx)<{ package: string; agent: string }>`
    select distinct package, agent from agent_memory_proposals where area_id = ${tx.area} and package <> '' and decision is null and expires_at > ${now} order by package, agent limit 200`)
}

export interface HeldProposal extends Pick<NewMemoryProposal, 'requestKey' | 'keepMs' | 'overAt' | 'against' | 'said'>, Required<Pick<NewMemoryProposal, 'entryKind' | 'isByRule'>> {
  /** One of the two: the run of the agent, or what a program has sent, whose key for it is `requestKey`. */
  runId: string | null
  program: { accessKey: string; source: string; saidAt: Date; kind: string | null; digest: string } | null
  memory: string
  expiresAt: Date
  /** Null after the answer. */
  text: string | null
  decision: MemoryDecision | null
  decidedBy: string | null
  isHeld: boolean
}

/** One proposal. Whoever answers it holds its memory first (`getMemory`), and reads it again then. */
export async function getMemoryProposal(tx: AreaTx, id: string): Promise<HeldProposal | null> {
  const row = one(await sqlOf(tx)<Omit<HeldProposal, 'against' | 'keepMs' | 'program'> & { number: number | null; version: number | null; keepMs: string; accessKey: string | null; source: string; saidAt: Date; kind: string | null; digest: string }>`
    select memory_id as memory, run_id as "runId", request_key as "requestKey", keep_ms::text as "keepMs", over_at as "overAt", expires_at as "expiresAt", text, decision, decided_by as "decidedBy", proposal_is_held(area_id, memory_id, case_id) as "isHeld", against_number as number, against_version as version,
      said, access_key as "accessKey", source, said_at as "saidAt", kind, entry_kind as "entryKind", coalesce(entry_kind_by_rule, false) as "isByRule", key_digest as digest
    from agent_memory_proposals where area_id = ${tx.area} and id = ${id}`)
  if (!row) return null
  const { number, version, keepMs, accessKey, source, saidAt, kind, digest, ...rest } = row
  return { ...rest, program: accessKey === null ? null : { accessKey, source, saidAt, kind, digest }, keepMs: Number(keepMs), against: number === null || version === null ? null : { number, version } }
}

/** The answer takes the words away. The rest stays as long as an entry would have. */
export async function decideMemoryProposal(tx: AreaTx, id: string, { decision, person, at }: { decision: MemoryDecision; person: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    update agent_memory_proposals set decision = ${decision}, decided_by = ${person}, decided_at = ${at}, kind = null, entry_kind = null, text = null, sentence = null, place = null, expires_at = ${at}::timestamptz + keep_ms * interval '1 millisecond'
    where area_id = ${tx.area} and id = ${id} and decision is null`
}

/** Everything that waits in these memories, and what was said before about them. What has to stay for a legal case stays. Gives how many were still waiting. */
export async function deleteMemoryProposals(tx: AreaTx, memoryIds: readonly string[]): Promise<number> {
  const rows = await sqlOf(tx)<{ waited: boolean }>`
    delete from agent_memory_proposals where area_id = ${tx.area} and memory_id in (select jsonb_array_elements_text(${JSON.stringify(memoryIds)}::text::jsonb))
      and not proposal_is_held(area_id, memory_id, case_id) returning (decision is null) as waited`
  return all(rows).filter(({ waited }) => waited).length
}
