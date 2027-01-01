/**
 * The entries from before an area had kinds get one, once, in the background (REM-3, #2167, docs/agents/memory.md, "Kinds for entries from before"). An
 * entry that nobody has looked at has neither a kind nor somebody who has said it (`kind_by`). `../agent-memory/old-kinds.ts` does the work.
 */
import type { Decimal } from '../contracts/index.ts'
import type { MemoryOrigin } from './agent-memory.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { MemoryEntryKey } from './memory-seen.ts'

/** Why it waits for a person. `away`: the model has not answered several times in a row. */
export const KIND_PAUSES = ['no_money', 'no_price', 'no_model', 'away'] as const
export type KindPause = (typeof KIND_PAUSES)[number]
export const KIND_JOB_STATES = ['open', 'paused', 'done', 'stopped'] as const

export interface KindJob {
  number: number
  state: (typeof KIND_JOB_STATES)[number]
  why: KindPause | null
  /** `words`: the words that the area has for its kinds, which cost nothing. `ask`: a model says the others. */
  step: 'words' | 'ask'
  after: MemoryEntryKey | null
  /** So many had no kind when it began. */
  entries: number
  byWords: number
  byModel: number
  /** The model has seen them, and no kind fits. */
  without: number
  mostUsd: Decimal
  usd: Decimal
  begunBy: string
  begunAt: Date
  endedAt: Date | null
  rests: number
  /** The model has not answered: it is asked again then. */
  restsUntil: Date | null
}
const jobColumns = (tx: AreaTx) => partOf(tx)`number, state, why, step, case when after_memory is not null then json_build_object('memory', after_memory, 'number', after_number) end as after, entries, by_words as "byWords",
  by_model as "byModel", without, most_usd::text as "mostUsd", usd::text as usd, begun_by as "begunBy", begun_at as "begunAt", ended_at as "endedAt", rests,
  case when state = 'open' and rests > 0 and held_by is null then held_until end as "restsUntil"`

/** The one that is under way, or the last one. */
export async function getKindJob(tx: AreaTx): Promise<KindJob | null> {
  return one(await sqlOf(tx)<KindJob>`select ${jobColumns(tx)} from agent_memory_kind_jobs where area_id = ${tx.area}`)
}

/** Null: one is under way, or waits for a person. */
export async function beginKindJob(tx: AreaTx, { entries, mostUsd, by, at }: { entries: number; mostUsd: number; by: string; at: Date }): Promise<KindJob | null> {
  return one(await sqlOf(tx)<KindJob>`
    insert into agent_memory_kind_jobs as j (area_id, number, state, step, entries, most_usd, begun_by, begun_at) values (${tx.area}, 1, 'open', 'words', ${entries}, ${String(mostUsd)}::numeric, ${by}, ${at})
    on conflict (area_id) do update set number = j.number + 1, state = 'open', why = null, step = 'words', after_memory = null, after_number = null, entries = excluded.entries, by_words = 0, by_model = 0, without = 0,
      most_usd = excluded.most_usd, usd = 0, calls = 0, input_tokens = 0, output_tokens = 0, begun_by = excluded.begun_by, begun_at = excluded.begun_at, ended_at = null, held_by = null, held_until = null, rests = 0
      where j.state in ('done', 'stopped')
    returning ${jobColumns(tx)}`)
}

/** A person says that it goes on, for up to so much. Null: it does not wait for anybody. */
export async function resumeKindJob(tx: AreaTx, mostUsd: number): Promise<KindJob | null> {
  return one(await sqlOf(tx)<KindJob>`
    update agent_memory_kind_jobs set state = 'open', why = null, most_usd = ${String(mostUsd)}::numeric, rests = 0, held_by = null, held_until = null
    where area_id = ${tx.area} and state = 'paused' returning ${jobColumns(tx)}`)
}

/** A person ends it, whoever is at it. What was said so far stays. Null: none is under way. */
export async function stopKindJob(tx: AreaTx, at: Date): Promise<KindJob | null> {
  return one(await sqlOf(tx)<KindJob>`
    update agent_memory_kind_jobs set state = 'stopped', why = null, ended_at = ${at}, held_by = null, held_until = null
    where area_id = ${tx.area} and state in ('open', 'paused') returning ${jobColumns(tx)}`)
}

/** The work of this area for this program, when nobody holds it. */
export async function takeKindJob(tx: AreaTx, holder: string, { now, until }: { now: Date; until: Date }): Promise<KindJob | null> {
  return one(await sqlOf(tx)<KindJob>`
    update agent_memory_kind_jobs set held_by = ${holder}, held_until = ${until} where area_id = ${tx.area} and state = 'open' and (held_until is null or held_until <= ${now}) returning ${jobColumns(tx)}`)
}
type Ours = Pick<KindJob, 'number'>
const mine = (tx: AreaTx, { number }: Ours, holder: string) => partOf(tx)`area_id = ${tx.area} and number = ${number} and held_by = ${holder} and state = 'open'`

/** It goes on. False: another program has it now, or a person has ended it. */
export async function holdKindJob(tx: AreaTx, job: Ours, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update agent_memory_kind_jobs set held_until = ${until} where ${mine(tx, job, holder)} returning number`).length > 0
}
/** Gives back what this program holds. `until`: nobody takes it before then. */
export async function letGoKindJob(tx: AreaTx, holder: string, until: Date | null = null): Promise<void> {
  await sqlOf(tx)`update agent_memory_kind_jobs set held_by = null, held_until = ${until} where area_id = ${tx.area} and held_by = ${holder}`
}
/** So far it is, in the same transaction as the kinds that were found. False: another program has it now, or a person has ended it, and nothing of this one may stay. */
export async function noteKindJob(tx: AreaTx, job: Ours, holder: string, { step, after = null, byWords = 0, byModel = 0, without = 0 }: Pick<KindJob, 'step'> & Partial<Pick<KindJob, 'after' | 'byWords' | 'byModel' | 'without'>>): Promise<boolean> {
  return (await sqlOf(tx)`
    update agent_memory_kind_jobs set step = ${step}, after_memory = ${after?.memory ?? null}, after_number = ${after?.number ?? null}, rests = 0,
      by_words = by_words + ${byWords}, by_model = by_model + ${byModel}, without = without + ${without}
    where ${mine(tx, job, holder)} returning number`).length > 0
}
/** The model has not answered: nobody goes on before then. False: another program has it now. */
export async function restKindJob(tx: AreaTx, job: Ours, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update agent_memory_kind_jobs set rests = rests + 1, held_by = null, held_until = ${until} where ${mine(tx, job, holder)} returning number`).length > 0
}
/** It waits until a person says that it goes on. */
export async function pauseKindJob(tx: AreaTx, job: Ours, holder: string, why: KindPause): Promise<boolean> {
  return (await sqlOf(tx)`update agent_memory_kind_jobs set state = 'paused', why = ${why}, held_by = null, held_until = null where ${mine(tx, job, holder)} returning number`).length > 0
}
export async function endKindJob(tx: AreaTx, job: Ours, holder: string, at: Date): Promise<KindJob | null> {
  return one(await sqlOf(tx)<KindJob>`update agent_memory_kind_jobs set state = 'done', ended_at = ${at}, held_by = null, held_until = null where ${mine(tx, job, holder)} returning ${jobColumns(tx)}`)
}

/** Sets aside what a call can cost at the most. False: the amount does not go so far, or another program has it now. */
export async function holdKindMoney(tx: AreaTx, job: Ours, holder: string, usd: Decimal): Promise<boolean> {
  return (await sqlOf(tx)`update agent_memory_kind_jobs set usd = usd + ${usd}::numeric where ${mine(tx, job, holder)} and usd + ${usd}::numeric <= most_usd returning number`).length > 0
}
/** What the call really cost takes the place of what was set aside, whoever holds it by now. */
export async function settleKindMoney(tx: AreaTx, { number }: Ours, { held, spent, calls, inputTokens, outputTokens }: { held: Decimal; spent: Decimal; calls: number; inputTokens: number; outputTokens: number }): Promise<void> {
  await sqlOf(tx)`
    update agent_memory_kind_jobs set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric), calls = calls + ${calls}, input_tokens = input_tokens + ${inputTokens}, output_tokens = output_tokens + ${outputTokens}
    where area_id = ${tx.area} and number = ${number}`
}

// ── the entries ──────────────────────────────────────────────────────────────

const notLooked = (tx: AreaTx, now: Date) => partOf(tx)`s.area_id = ${tx.area} and s.kind_by is null and s.until > ${now} and s.deletion_id is null`

/** So many have no kind, and nobody has looked at them. */
export async function countWithoutKind(tx: AreaTx, now: Date): Promise<number> {
  return one(await sqlOf(tx)<{ entries: number }>`select count(*)::int as entries from agent_memory_state s where ${notLooked(tx, now)}`)!.entries
}
/** So long their texts are together. */
export async function lettersWithoutKind(tx: AreaTx, now: Date): Promise<number> {
  return one(await sqlOf(tx)<{ letters: number }>`
    select coalesce(sum(length(e.text)), 0)::float8 as letters from agent_memory_state s
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version where ${notLooked(tx, now)}`)!.letters
}

export interface EntryWithoutKind extends MemoryEntryKey {
  version: number
  /** Whose memory it is. Both empty: programs have written it. */
  package: string
  agent: string
  text: string
}
/** Some of them, in one order. */
export async function listWithoutKind(tx: AreaTx, { after = null, most, now }: { after?: MemoryEntryKey | null; most: number; now: Date }): Promise<EntryWithoutKind[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<EntryWithoutKind>`
    select s.memory_id as memory, s.number, s.version, s.package, s.agent, e.text from agent_memory_state s
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
    where ${notLooked(tx, now)} ${after === null ? part`` : part`and (s.memory_id, s.number) > (${after.memory}, ${after.number})`} order by s.memory_id, s.number limit ${most}`)
}

export interface KindFound extends MemoryEntryKey {
  version: number
  /** Null: none fits, and nobody asks again. */
  kind: string | null
  by: Extract<MemoryOrigin['kindBy'], 'rule' | 'model'>
}
/** Gives back those that have it now: what somebody has said or written in the meantime holds. */
export async function giveKinds(tx: AreaTx, found: readonly KindFound[]): Promise<MemoryEntryKey[]> {
  if (found.length === 0) return []
  return all(await sqlOf(tx)<MemoryEntryKey>`
    update agent_memory_state s set kind = f.kind, kind_by = f.by from jsonb_to_recordset(${JSON.stringify(found)}::text::jsonb) as f(memory text, number int, version int, kind text, by text)
    where s.area_id = ${tx.area} and s.memory_id = f.memory and s.number = f.number and s.version = f.version and s.kind_by is null returning s.memory_id as memory, s.number`)
}
