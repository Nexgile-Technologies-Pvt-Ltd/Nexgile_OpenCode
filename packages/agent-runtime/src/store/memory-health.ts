/**
 * What is wrong in the memory of an area (REM-3, #2167, docs/agents/memory.md): how far the nightly look is, what it has found, and what a person has said
 * about it. `../agent-memory/health.ts` does the look. A finding is about versions: with a newer one of an entry it is over (migration `memory_health`).
 */
import type { Decimal } from '../contracts/index.ts'
import { holdMemories, type MemoryOrigin } from './agent-memory.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { ofKind } from './memory-search.ts'
import type { MemoryEntryKey } from './memory-seen.ts'
import { numbersOf } from './vectors.ts'

/** Two say the same, two contradict each other, old and never read, nobody keeps it up to date any more, and about a person who has left. */
export const MEMORY_FINDINGS = ['same', 'against', 'old', 'no_source', 'left'] as const
export type MemoryFindingKind = (typeof MEMORY_FINDINGS)[number]
export type PairFinding = 'same' | 'against'
export type SingleFinding = Exclude<MemoryFindingKind, PairFinding>

export type LookStep = 'compare' | 'single' | 'ask'
/** Why a model did not see every pair that is alike. */
export type NotAskedAll = 'no_money' | 'no_price' | 'no_model' | 'away'

export interface MemoryLook {
  number: number
  nextAt: Date
  saidBy: string
  beganAt: Date | null
  step: LookStep | null
  afterMemory: string | null
  comparedBy: string | null
  rests: number
  /** The model has not answered: it is asked again then. */
  restsUntil: Date | null
  usd: Decimal
  lastBeganAt: Date | null
  lastEndedAt: Date | null
  lastWhy: NotAskedAll | null
}
const lookColumns = (tx: AreaTx) => partOf(tx)`number, next_at as "nextAt", said_by as "saidBy", began_at as "beganAt", step, after_memory as "afterMemory", compared_by as "comparedBy", rests,
  case when began_at is not null and rests > 0 and held_by is null then held_until end as "restsUntil", usd::text as usd,
  last_began_at as "lastBeganAt", last_ended_at as "lastEndedAt", last_why as "lastWhy"`

/** Null: no night has been said yet for this area. */
export async function getMemoryLook(tx: AreaTx): Promise<MemoryLook | null> {
  return one(await sqlOf(tx)<MemoryLook>`select ${lookColumns(tx)} from agent_memory_looks where area_id = ${tx.area}`)
}

/** When the next look begins. `saidBy`: the time of day and the time zone by which it was found; while they are the same, what stands there stays. */
export async function planMemoryLook(tx: AreaTx, { nextAt, saidBy }: { nextAt: Date; saidBy: string }): Promise<void> {
  await sqlOf(tx)`
    insert into agent_memory_looks (area_id, next_at, said_by) values (${tx.area}, ${nextAt}, ${saidBy})
    on conflict (area_id) do update set next_at = excluded.next_at, said_by = excluded.said_by where agent_memory_looks.said_by <> excluded.said_by`
}

/** Somebody does not wait for the night, or until the model is asked again: then it also looks at what is new since it began. False: a look is under way. */
export async function askForMemoryLook(tx: AreaTx, { now, saidBy }: { now: Date; saidBy: string }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into agent_memory_looks as l (area_id, next_at, said_by) values (${tx.area}, ${now}, ${saidBy})
    on conflict (area_id) do update set next_at = case when l.began_at is null then least(l.next_at, excluded.next_at) else l.next_at end, said_by = case when l.began_at is null then excluded.said_by else l.said_by end,
      step = case when l.began_at is not null then 'compare' end, after_memory = null, rests = 0, held_until = null where l.began_at is null or (l.rests > 0 and l.held_by is null) returning number`).length > 0
}

/** The look of this area for this program: the one that is under way and that nobody holds, or a new one when its time has come. */
export async function takeMemoryLook(tx: AreaTx, holder: string, { now, until, nextAt }: { now: Date; until: Date; nextAt: Date }): Promise<MemoryLook | null> {
  return one(await sqlOf(tx)<MemoryLook>`
    update agent_memory_looks set held_by = ${holder}, held_until = ${until},
      number = case when began_at is null then number + 1 else number end, step = coalesce(step, 'compare'), after_memory = case when began_at is null then null else after_memory end,
      rests = case when began_at is null then 0 else rests end, usd = case when began_at is null then 0 else usd end, calls = case when began_at is null then 0 else calls end,
      input_tokens = case when began_at is null then 0 else input_tokens end, output_tokens = case when began_at is null then 0 else output_tokens end,
      next_at = case when began_at is null then ${nextAt} else next_at end, began_at = coalesce(began_at, ${now})
    where area_id = ${tx.area} and case when began_at is null then next_at <= ${now} else held_until is null or held_until <= ${now} end returning ${lookColumns(tx)}`)
}
const mine = (tx: AreaTx, { number }: Pick<MemoryLook, 'number'>, holder: string) => partOf(tx)`area_id = ${tx.area} and number = ${number} and held_by = ${holder} and began_at is not null`

/** It goes on. False: another program has it now. */
export async function holdMemoryLook(tx: AreaTx, look: Pick<MemoryLook, 'number'>, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update agent_memory_looks set held_until = ${until} where ${mine(tx, look, holder)} returning number`).length > 0
}
/** So far it is, in the same transaction as what was found on the way. False: another program has it now, and nothing of this one may stay. */
export async function noteMemoryLook(tx: AreaTx, look: Pick<MemoryLook, 'number'>, holder: string, { step, afterMemory = null, comparedBy = null }: { step: LookStep; afterMemory?: string | null; comparedBy?: string | null }): Promise<boolean> {
  return (await sqlOf(tx)`
    update agent_memory_looks set step = ${step}, after_memory = ${afterMemory}, compared_by = coalesce(${comparedBy}, compared_by) where ${mine(tx, look, holder)} returning number`).length > 0
}
/** Gives back what this program holds. `until`: nobody takes it before then. */
export async function letGoMemoryLook(tx: AreaTx, holder: string, until: Date | null = null): Promise<void> {
  await sqlOf(tx)`update agent_memory_looks set held_by = null, held_until = ${until} where area_id = ${tx.area} and held_by = ${holder}`
}
/** The model has not answered: nobody goes on before then. False: another program has it now. */
export async function restMemoryLook(tx: AreaTx, look: Pick<MemoryLook, 'number'>, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update agent_memory_looks set rests = rests + 1, held_by = null, held_until = ${until} where ${mine(tx, look, holder)} returning number`).length > 0
}
export async function endMemoryLook(tx: AreaTx, look: Pick<MemoryLook, 'number'>, holder: string, why: NotAskedAll | null, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update agent_memory_looks set last_began_at = began_at, last_ended_at = ${at}, last_why = ${why}, began_at = null, step = null, after_memory = null, held_by = null, held_until = null
    where ${mine(tx, look, holder)} returning number`).length > 0
}

/** Sets aside what a call can cost at the most. False: what a night may cost does not go so far, or another program has the look now. */
export async function holdLookMoney(tx: AreaTx, look: Pick<MemoryLook, 'number'>, holder: string, usd: Decimal, mostUsd: number): Promise<boolean> {
  return (await sqlOf(tx)`update agent_memory_looks set usd = usd + ${usd}::numeric where ${mine(tx, look, holder)} and usd + ${usd}::numeric <= ${String(mostUsd)}::numeric returning number`).length > 0
}
/** What the call really cost takes the place of what was set aside, whoever holds the look by now. */
export async function settleLookMoney(tx: AreaTx, { number }: Pick<MemoryLook, 'number'>, { held, spent, calls, inputTokens, outputTokens }: { held: Decimal; spent: Decimal; calls: number; inputTokens: number; outputTokens: number }): Promise<void> {
  await sqlOf(tx)`
    update agent_memory_looks set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric), calls = calls + ${calls}, input_tokens = input_tokens + ${inputTokens}, output_tokens = output_tokens + ${outputTokens}
    where area_id = ${tx.area} and number = ${number}`
}

// ── comparing ────────────────────────────────────────────────────────────────

/** There is another model, or other settings: every entry is compared again. */
export async function compareAllMemory(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`
    select id from agent_memories m where area_id = ${tx.area} and exists (select 1 from agent_memory_state s where s.area_id = m.area_id and s.memory_id = m.id and s.compared_at is not null) order by id for no key update`
  await sqlOf(tx)`update agent_memory_state set compared_at = null where area_id = ${tx.area} and compared_at is not null`
}

export interface MemoryToCompare {
  id: string
  package: string
  agent: string
  field: string | null
  subject: string
}
/** Memories in which something stands that nobody has compared yet, by their ids. */
export async function listMemoriesToCompare(tx: AreaTx, { after, most, now }: { after: string | null; most: number; now: Date }): Promise<MemoryToCompare[]> {
  return all(await sqlOf(tx)<MemoryToCompare>`
    select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject
    from (select distinct memory_id from agent_memory_state where area_id = ${tx.area} and compared_at is null and until > ${now} and deletion_id is null and (${after}::text is null or memory_id > ${after}) order by memory_id limit ${most}) s
      join agent_memories m on m.area_id = ${tx.area} and m.id = s.memory_id order by m.id`)
}

/** What agents remember for all cases of the area, and what programs have written about the area itself. */
export async function listMemoriesOfAll(tx: AreaTx, fields: readonly string[]): Promise<MemoryToCompare[]> {
  return all(await sqlOf(tx)<MemoryToCompare>`
    select id, package, agent, nullif(field, '') as field, subject from agent_memories
    where area_id = ${tx.area} and try_case = '' and changed_at is not null and field in (select jsonb_array_elements_text(${JSON.stringify(fields)}::text::jsonb)) order by id`)
}

export interface EntryToCompare extends MemoryEntryKey, Pick<MemoryOrigin, 'kind'> {
  version: number
  text: string
  isCompared: boolean
  /** Null: there is none by this model. */
  vector: Float32Array | null
  /** The model has looked at the text and gives no vector for it. */
  isWithoutVector: boolean
}
/** The entries that agents still read in these memories. `model`: null when the area has none, and then only words are compared. */
export async function readEntriesToCompare(tx: AreaTx, memories: readonly string[], model: string | null, now: Date): Promise<EntryToCompare[]> {
  if (memories.length === 0) return []
  const rows = await sqlOf(tx)<Omit<EntryToCompare, 'vector'> & { embedding: Uint8Array | null }>`
    select s.memory_id as memory, s.number, s.version, s.kind, e.text, s.compared_at is not null as "isCompared", array_send(v.embedding) as embedding, coalesce(s.read_by = ${model}, ${model}::text is null) as "isWithoutVector"
    from agent_memory_state s join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
      left join agent_memory_search v on v.area_id = s.area_id and v.memory_id = s.memory_id and v.number = s.number and v.version = s.version and v.model = ${model}
    where s.area_id = ${tx.area} and s.memory_id in (select jsonb_array_elements_text(${JSON.stringify(memories)}::text::jsonb)) and s.until > ${now} and s.deletion_id is null order by s.memory_id, s.number`
  return all(rows).map(({ embedding, isWithoutVector, ...row }) => ({ ...row, vector: embedding && numbersOf(embedding), isWithoutVector: embedding === null && isWithoutVector }))
}

/** These were compared with all others about the same subject. One that has another version by now is not. */
export async function noteMemoryCompared(tx: AreaTx, entries: ReadonlyArray<MemoryEntryKey & { version: number }>, at: Date): Promise<void> {
  if (entries.length === 0) return
  await holdMemories(tx, entries.map(({ memory }) => memory))
  await sqlOf(tx)`
    update agent_memory_state s set compared_at = ${at} from jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) as r (memory text, number int, version int)
    where s.area_id = ${tx.area} and s.memory_id = r.memory and s.number = r.number and s.version = r.version`
}

type Version = MemoryEntryKey & { version: number }
export interface MemoryPair {
  /** The one with the smaller id of its memory, or of one memory the older entry. */
  one: Version
  other: Version
  what: PairFinding
  /** `ask`: a model has to say it, and until then nobody sees the pair. */
  state: 'open' | 'ask'
  likeness: number | null
}
/** Writes down what was found. What a person or a model has said about the same versions stays. */
export async function putMemoryPairs(tx: AreaTx, look: number, pairs: readonly MemoryPair[], newId: () => string, at: Date): Promise<void> {
  if (pairs.length === 0) return
  const rows = JSON.stringify(pairs.map(({ one, other, ...pair }) => ({ ...pair, id: newId(), memory: one.memory, number: one.number, version: one.version, other: other.memory, otherNumber: other.number, otherVersion: other.version })))
  await sqlOf(tx)`
    insert into agent_memory_findings as f (area_id, id, what, memory_id, number, version, other_memory_id, other_number, other_version, likeness, state, look, found_at)
    select ${tx.area}, r.id, r.what, r.memory, r.number, r.version, r.other, r."otherNumber", r."otherVersion", r.likeness, r.state, ${look}, ${at}
    from jsonb_to_recordset(${rows}::text::jsonb) as r (id text, what text, memory text, number int, version int, other text, "otherNumber" int, "otherVersion" int, likeness real, state text)
      join agent_memory_state a on a.area_id = ${tx.area} and a.memory_id = r.memory and a.number = r.number and a.version = r.version
      join agent_memory_state b on b.area_id = ${tx.area} and b.memory_id = r.other and b.number = r."otherNumber" and b.version = r."otherVersion"
    on conflict (area_id, memory_id, number, other_memory_id, other_number) where other_memory_id is not null do update
      set id = excluded.id, what = excluded.what, version = excluded.version, other_version = excluded.other_version, likeness = excluded.likeness, state = excluded.state, by_model = false, look = excluded.look, found_at = excluded.found_at,
        decided_by = null, decided_at = null
      where (f.version, f.other_version) <> (excluded.version, excluded.other_version) or (f.state = 'ask' and excluded.state = 'open')`
}

export interface PairToAsk {
  id: string
  one: string
  other: string
  /** One agent reads both, so they can say the same thing twice. */
  isTogether: boolean
}
const stillSo = (tx: AreaTx, now: Date) => partOf(tx)`
  s.version = f.version and s.until > ${now} and s.deletion_id is null and (f.other_memory_id is null or exists (select from agent_memory_state o where o.area_id = f.area_id and o.memory_id = f.other_memory_id
    and o.number = f.other_number and o.version = f.other_version and o.until > ${now} and o.deletion_id is null))`
/** Pairs that a model has to look at, and that this look has not tried yet, those that are the most alike first. */
export async function listPairsToAsk(tx: AreaTx, { look, most, now }: { look: number; most: number; now: Date }): Promise<PairToAsk[]> {
  return all(await sqlOf(tx)<PairToAsk>`
    select f.id, e.text as one, x.text as other, f.what = 'same' as "isTogether"
    from agent_memory_findings f join agent_memory_state s on s.area_id = f.area_id and s.memory_id = f.memory_id and s.number = f.number
      join agent_memory_entries e on e.area_id = f.area_id and e.memory_id = f.memory_id and e.number = f.number and e.version = f.version
      join agent_memory_entries x on x.area_id = f.area_id and x.memory_id = f.other_memory_id and x.number = f.other_number and x.version = f.other_version
    where f.area_id = ${tx.area} and f.state = 'ask' and f.look <= ${look} and f.asked_in is distinct from ${look} and ${stillSo(tx, now)}
    order by f.likeness desc nulls last, f.id limit ${most}`)
}
/** What the model has said. Null: nothing is wrong with these two. `not`: nobody could say it in this look, so the next one asks again. */
export async function answerPairs(tx: AreaTx, look: number, answers: ReadonlyArray<{ id: string; what: PairFinding | 'not' | null }>, at: Date): Promise<void> {
  if (answers.length === 0) return
  await sqlOf(tx)`
    update agent_memory_findings f set asked_in = ${look}, by_model = r.what is distinct from 'not', what = case when r.what in ('same', 'against') then r.what else f.what end,
      state = case when r.what is null then 'nothing' when r.what = 'not' then 'ask' else 'open' end, found_at = case when r.what in ('same', 'against') then ${at} else f.found_at end
    from jsonb_to_recordset(${JSON.stringify(answers)}::text::jsonb) as r (id text, what text) where f.area_id = ${tx.area} and f.id = r.id and f.state = 'ask'`
}
/** So many entries were not compared, because the model that compares meanings has not read them yet. */
export async function countNotRead(tx: AreaTx, model: string, now: Date): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`
    select count(*)::int as count from agent_memory_state
    where area_id = ${tx.area} and compared_at is null and read_by is distinct from ${model} and until > ${now} and deletion_id is null`)!.count
}
/** So many pairs are alike, and nobody has said whether they say the same. */
export async function countPairsToAsk(tx: AreaTx, now: Date): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`
    select count(*)::int as count from agent_memory_findings f join agent_memory_state s on s.area_id = f.area_id and s.memory_id = f.memory_id and s.number = f.number
    where f.area_id = ${tx.area} and f.state = 'ask' and ${stillSo(tx, now)}`)!.count
}

// ── entries by themselves ────────────────────────────────────────────────────

/** Which entries are old, are about somebody, or have nobody any more who keeps them up to date. */
export type SinglesFound =
  /** Nobody has read or written them since then, and no agent ever has read them. */
  | { what: 'old'; idleBefore: Date }
  | { what: 'left'; memories: readonly string[] }
  /** Agents whose release is still there. What another agent remembers nobody reads any more, and what a program has sent is alone when its access key has ended and no other one sends from the same source. */
  | { what: 'no_source'; agents: ReadonlyArray<{ package: string; agent: string }> }

/** Writes these down. One that a person has left so stays so: an old one for as long again, the others until their next version. */
export async function putMemorySingles(tx: AreaTx, look: number, found: SinglesFound, now: Date): Promise<void> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const which = found.what === 'old' ? part`s.used_at is null and s.idle_since < ${found.idleBefore}`
    : found.what === 'left' ? part`s.memory_id in (select jsonb_array_elements_text(${JSON.stringify(found.memories)}::text::jsonb))`
    : part`(s.package <> '' and not exists (select from jsonb_to_recordset(${JSON.stringify(found.agents)}::text::jsonb) as a (package text, agent text) where a.package = s.package and a.agent = s.agent)
        or s.package = '' and exists (select from alone where alone.memory_id = s.memory_id and alone.number = s.number))`
  await sql`
    with keys as (select id, name, revoked_at is null and ends_at > ${now} as is_there from access_keys where area_id = ${tx.area}),
    sent as (
      select s.memory_id, s.number, e.source, k.name, coalesce(k.is_there, false) as is_there from agent_memory_state s
        join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
        left join lateral (select w.access_key from agent_memory_entries w where w.area_id = s.area_id and w.memory_id = s.memory_id and w.number = s.number and w.access_key is not null order by w.version desc limit 1) w on true
        left join keys k on k.id = w.access_key
      where ${found.what === 'no_source'} and s.area_id = ${tx.area} and s.package = '' and e.source is not null
    ),
    alone as (
      select memory_id, number from sent where not is_there and source not in (select source from sent where is_there) and not exists (select from keys where is_there and keys.name = sent.name)
    )
    insert into agent_memory_findings as f (area_id, id, what, memory_id, number, version, state, look, found_at)
    select s.area_id, 'finding-' || gen_random_uuid(), ${found.what}, s.memory_id, s.number, s.version, 'open', ${look}, ${now} from agent_memory_state s
      where s.area_id = ${tx.area} and s.until > ${now} and s.deletion_id is null and ${which}
    on conflict (area_id, what, memory_id, number) where other_memory_id is null do update set look = excluded.look, version = excluded.version,
      id = case when ${again(tx, found)} then excluded.id else f.id end, state = case when ${again(tx, found)} then 'open' else f.state end, found_at = case when ${again(tx, found)} then excluded.found_at else f.found_at end,
      decided_by = case when ${again(tx, found)} then null else f.decided_by end, decided_at = case when ${again(tx, found)} then null else f.decided_at end`
}
/** Whether what a person has left so is told once more. */
const again = (tx: AreaTx, found: SinglesFound) => partOf(tx)`(f.state = 'kept' and (f.version <> excluded.version ${found.what === 'old' ? partOf(tx)`or f.decided_at < ${found.idleBefore}` : partOf(tx)``}))`

/** Whatever is over by now goes: an entry with a newer version, or one that is not old any more. `singles`: those kinds of findings about one entry that this look has looked for. */
export async function dropMemoryFindings(tx: AreaTx, look: number, singles: readonly SingleFinding[], now: Date): Promise<void> {
  await sqlOf(tx)`
    delete from agent_memory_findings f using agent_memory_state s where f.area_id = ${tx.area} and s.area_id = f.area_id and s.memory_id = f.memory_id and s.number = f.number
      and (not (${stillSo(tx, now)}) or (f.look < ${look} and f.what in (select jsonb_array_elements_text(${JSON.stringify(singles)}::text::jsonb))))`
}

/** Whether a memory of this area is about somebody whose value the area hides. */
export async function hasHiddenOwners(tx: AreaTx): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from agent_memories where area_id = ${tx.area} and subject like 'hidden:%' limit 1`).length > 0
}

/**
 * People who have left, by their ids, with what a sign-in said about them last: the sign-in service has closed their account, or an administrator of this area
 * has said it and they have no role here since then. Somebody with an address that another person has now is not among them.
 */
export async function listPeopleWhoLeft(tx: AreaTx, { after, most }: { after: string | null; most: number }): Promise<Array<{ id: string; email: string | null; groups: string[] }>> {
  return all(await sqlOf(tx)<{ id: string; email: string | null; groups: string[] }>`
    with said as (
      select e.details ->> 'person' as id from area_events e where e.area_id = ${tx.area} and e.type = 'role.taken' and e.type in ('role.given', 'role.taken') and e.details ->> 'hasLeft' = 'true'
        and not exists (select from area_events g where g.area_id = e.area_id and g.type = 'role.given' and g.type in ('role.given', 'role.taken') and g.details ->> 'person' = e.details ->> 'person' and g.number > e.number)
        and not exists (select from area_events b where b.area_id = e.area_id and b.type = 'person.back' and b.details ->> 'person' = e.details ->> 'person' and b.number > e.number)
    )
    select p.id, p.email, coalesce((select array_to_json(i.groups) from sign_ins i where i.person_id = p.id order by i.checked_at desc limit 1), '[]'::json) as groups from people p
    where (p.deactivated_at is not null or (p.id in (select id from said) and not exists (select from area_roles r where r.area_id = ${tx.area} and r.person_id = p.id))) and (${after}::text is null or p.id > ${after}) and not exists (select from people o where o.id <> p.id and o.deactivated_at is null and lower(o.email) = lower(p.email))
    order by p.id limit ${most}`)
}

// ── what people see ──────────────────────────────────────────────────────────

export interface MemoryFinding {
  id: string
  what: MemoryFindingKind
  one: Version
  other: Version | null
  likeness: number | null
  byModel: boolean
  foundAt: Date
}
/** What a person may see of the list: nothing about an entry of one of these kinds. */
interface SeenBy {
  without?: readonly string[]
  now: Date
}
const seen = (tx: AreaTx, { without = [], now }: SeenBy) => partOf(tx)`${stillSo(tx, now)} and (f.what <> 'old' or s.used_at is null) ${ofKind(tx, { without })}
  ${without.length === 0 ? partOf(tx)`` : partOf(tx)`and not exists (select from agent_memory_state n where n.area_id = f.area_id and n.memory_id = f.other_memory_id and n.number = f.other_number and n.kind in (select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)))`}`
interface FindingRow extends Omit<MemoryFinding, 'one' | 'other'>, Version {
  otherMemory: string | null
  otherNumber: number
  otherVersion: number
}
const toFinding = ({ memory, number, version, otherMemory, otherNumber, otherVersion, ...row }: FindingRow): MemoryFinding => ({ ...row, one: { memory, number, version }, other: otherMemory === null ? null : { memory: otherMemory, number: otherNumber, version: otherVersion } })
const findingColumns = (tx: AreaTx) => partOf(tx)`f.id, f.what, f.memory_id as memory, f.number, f.version, f.other_memory_id as "otherMemory", f.other_number as "otherNumber", f.other_version as "otherVersion", f.likeness, f.by_model as "byModel", f.found_at as "foundAt"`

/** What waits for a person, by what it is. */
export async function countMemoryFindings(tx: AreaTx, by: SeenBy): Promise<Record<MemoryFindingKind, number>> {
  const rows = all(await sqlOf(tx)<{ what: MemoryFindingKind; count: number }>`
    select f.what, count(*)::int as count from agent_memory_findings f join agent_memory_state s on s.area_id = f.area_id and s.memory_id = f.memory_id and s.number = f.number
    where f.area_id = ${tx.area} and f.state = 'open' and ${seen(tx, by)} group by f.what`)
  return Object.fromEntries(MEMORY_FINDINGS.map((what) => [what, rows.find((row) => row.what === what)?.count ?? 0])) as Record<MemoryFindingKind, number>
}

/** What waits for a person, what was found last first. */
export async function listMemoryFindings(tx: AreaTx, { what, after = null, limit, ...by }: SeenBy & { what: MemoryFindingKind; after?: { at: Date; id: string } | null; limit: number }): Promise<MemoryFinding[]> {
  return all(await sqlOf(tx)<FindingRow>`
    select ${findingColumns(tx)} from agent_memory_findings f join agent_memory_state s on s.area_id = f.area_id and s.memory_id = f.memory_id and s.number = f.number
    where f.area_id = ${tx.area} and f.state = 'open' and f.what = ${what} and ${seen(tx, by)} and (${after?.id ?? null}::text is null or (f.found_at, f.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::text))
    order by f.found_at desc, f.id desc limit ${limit}`).map(toFinding)
}

/** Null: it is not there, is over, or somebody has answered it. Whoever changes something holds the memories first, as everybody who deletes entries, and looks once more. */
export async function getMemoryFinding(tx: AreaTx, id: string, by: SeenBy): Promise<MemoryFinding | null> {
  const row = one(await sqlOf(tx)<FindingRow>`
    select ${findingColumns(tx)} from agent_memory_findings f join agent_memory_state s on s.area_id = f.area_id and s.memory_id = f.memory_id and s.number = f.number
    where f.area_id = ${tx.area} and f.id = ${id} and f.state = 'open' and ${seen(tx, by)}`)
  return row && toFinding(row)
}

/** It stays so, and the next looks do not tell it again. */
export async function keepMemoryFinding(tx: AreaTx, id: string, by: { person: string; at: Date }): Promise<void> {
  await sqlOf(tx)`update agent_memory_findings set state = 'kept', decided_by = ${by.person}, decided_at = ${by.at} where area_id = ${tx.area} and id = ${id}`
}

/** What a person has said by hand about the entry that goes, and when it was read, is said about the one that stays where nobody has said anything else. Both memories have to be held. */
export async function joinMemoryEntry(tx: AreaTx, stays: MemoryEntryKey, goes: MemoryEntryKey): Promise<void> {
  await sqlOf(tx)`
    update agent_memory_state s set kind = coalesce(s.kind, g.kind), kind_by = case when s.kind is null and g.kind is not null then g.kind_by else s.kind_by end, importance = coalesce(s.importance, g.importance), fades = coalesce(s.fades, g.fades),
      first_at = least(s.first_at, g.first_at), used_at = greatest(s.used_at, g.used_at), idle_since = greatest(s.idle_since, g.idle_since)
    from agent_memory_state g where s.area_id = ${tx.area} and s.memory_id = ${stays.memory} and s.number = ${stays.number} and g.area_id = ${tx.area} and g.memory_id = ${goes.memory} and g.number = ${goes.number}`
}
